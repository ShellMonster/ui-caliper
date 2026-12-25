import type { BoxRect } from '../../../../../core/types/bounds.js';
import type { ObservationScope } from '../../../../../core/types/scope.js';
import { intersectsViewport } from '../../../page-shared/clip.js';
import { fnv1a32Hex, fnv1a64Hex, sanitizeFrameUrlForHash } from '../../../page-shared/hash.js';
import { round2 } from '../../../page-shared/realm.js';
import type { ElementReadCache } from '../../../page-shared/rect-style.js';
import { MAX_VISIBLE_FRAMES, MAX_WIRE_ID_LEN } from '../../wire/limits.js';
import {
  buildRealmSelector,
  getComposedParentInRealm,
  getEffectiveClipRectInRealm,
  getEffectiveOpacity,
  intersectBoxRectsInRealm,
  parseCssPx,
  safeIncludes,
  safeStartsWith,
  type ScopeDomIndex,
  type SharedCoverageBudget,
} from './safe-proto.js';

export const MAX_FRAME_DEPTH = 2;
export { MAX_VISIBLE_FRAMES };

export type AffineMatrix = readonly [number, number, number, number, number, number];

export interface DiscoveredFrame {
  readonly scope: ObservationScope;
  readonly iframe: HTMLIFrameElement;
  readonly doc: Document;
  readonly win: Window;
  readonly depth: number;
  readonly selector: string;
}

export interface FrameSkipRecord {
  readonly selector: string;
  readonly reason: 'cross-origin' | 'rotated-or-perspective' | 'depth-limit' | 'frame-limit' | 'hidden';
}

export interface DiscoverFramesResult {
  readonly frames: readonly DiscoveredFrame[];
  readonly skips: readonly FrameSkipRecord[];
  readonly truncated: boolean;
}

function round6(n: number): number {
  return Number.isFinite(n) ? Math.round(n * 1e6) / 1e6 : 0;
}

export function composeAffine(parent: AffineMatrix, child: AffineMatrix): AffineMatrix {
  const [a1, b1, c1, d1, e1, f1] = parent;
  const [a2, b2, c2, d2, e2, f2] = child;
  return [
    round6(a1 * a2 + c1 * b2),
    round6(b1 * a2 + d1 * b2),
    round6(a1 * c2 + c1 * d2),
    round6(b1 * c2 + d1 * d2),
    round6(a1 * e2 + c1 * f2 + e1),
    round6(b1 * e2 + d1 * f2 + f1),
  ];
}

export function mapRectWithAffine(rect: BoxRect, matrix: AffineMatrix): BoxRect {
  const [sx, , , sy, tx, ty] = matrix;
  const x1 = tx + sx * rect.left;
  const x2 = tx + sx * rect.right;
  const y1 = ty + sy * rect.top;
  const y2 = ty + sy * rect.bottom;
  const left = round2(Math.min(x1, x2));
  const right = round2(Math.max(x1, x2));
  const top = round2(Math.min(y1, y2));
  const bottom = round2(Math.max(y1, y2));
  const width = round2(right - left);
  const height = round2(bottom - top);
  return {
    left,
    top,
    right,
    bottom,
    width,
    height,
    midX: round2(left + width / 2),
    midY: round2(top + height / 2),
  };
}

function hasNonAxisTransformOnElement(style: CSSStyleDeclaration): boolean {
  // Check standalone CSS `rotate` property (e.g. `rotate: 12deg`) in addition to `transform`!
  const rot = (style as CSSStyleDeclaration & { rotate?: string }).rotate;
  if (rot && rot !== 'none' && rot !== '0deg' && rot !== '0rad' && rot !== '0turn' && rot !== '0grad') {
    return true;
  }
  const tf = style.transform;
  if (!tf || tf === 'none') return false;
  if (safeStartsWith(tf, 'matrix3d(') || safeIncludes(tf, 'perspective')) return true;
  if (!safeStartsWith(tf, 'matrix(')) return false;
  const nums = tf
    .slice(7, -1)
    .split(',')
    .map((v) => Number.parseFloat(v.trim()));
  return (
    nums.length === 6 &&
    nums.every((n) => Number.isFinite(n)) &&
    (Math.abs(nums[1]) > 1e-3 || Math.abs(nums[2]) > 1e-3)
  );
}

/**
 * Inspects the `<iframe>` and every composed ancestor for rotation/skew/perspective transforms,
 * while also accumulating exact axis flip signs (`scaleX(-1)`, `scaleY(-1)`, standalone `scale`).
 */
function inspectTransformChain(
  el: Element,
  cache: ElementReadCache,
): { readonly nonAxis: boolean; readonly signX: 1 | -1; readonly signY: 1 | -1 } {
  let signX: 1 | -1 = 1;
  let signY: 1 | -1 = 1;
  let cur: Element | null = el;
  let hops = 0;
  while (cur && hops < 24) {
    hops++;
    const st = cache.getStyle(cur);
    if (hasNonAxisTransformOnElement(st)) {
      return { nonAxis: true, signX, signY };
    }
    const tf = st.transform;
    if (tf && safeStartsWith(tf, 'matrix(')) {
      const nums = tf
        .slice(7, -1)
        .split(',')
        .map((v) => Number.parseFloat(v.trim()));
      if (nums.length === 6 && nums.every((n) => Number.isFinite(n))) {
        if (nums[0] < 0) signX = signX === 1 ? -1 : 1;
        if (nums[3] < 0) signY = signY === 1 ? -1 : 1;
      }
    }
    const cssScale = (st as CSSStyleDeclaration & { scale?: string }).scale;
    if (cssScale && cssScale !== 'none') {
      const parts = cssScale.trim().split(/\s+/);
      const sxVal = Number.parseFloat(parts[0] ?? '');
      const syVal = Number.parseFloat(parts[1] ?? parts[0] ?? '');
      if (Number.isFinite(sxVal) && sxVal < 0) signX = signX === 1 ? -1 : 1;
      if (Number.isFinite(syVal) && syVal < 0) signY = signY === 1 ? -1 : 1;
    }
    if (cur === cur.ownerDocument?.documentElement) break;
    cur = getComposedParentInRealm(cur);
  }
  return { nonAxis: false, signX, signY };
}

const SIMPLE_SCOPE_TOKEN_RE = /^[a-zA-Z0-9_-]{1,32}$/;

/**
 * Formats an explicit frame attribute (`data-testid`, `id`, `name`) into a privacy-safe,
 * collision-free scope token:
 * - Short simple identifiers (`^[a-zA-Z0-9_-]{1,32}$`) remain readable (`id-f-depth1`).
 * - Long (>32) or URL/special-char values NEVER leak plaintext or collide on truncated prefixes:
 *   URL-like values are stripped of userinfo/query/non-route fragments first, then hashed with 64-bit FNV-1a.
 */
function formatAttrScopeToken(prefix: 'tid' | 'id' | 'name', rawValue: string | null): string | null {
  if (!rawValue) return null;
  const trimmed = rawValue.trim();
  if (!trimmed) return null;
  if (SIMPLE_SCOPE_TOKEN_RE.test(trimmed)) {
    return `${prefix}-${trimmed}`;
  }
  const looksUrlLike = /[?#/@=:]/.test(trimmed);
  const material = looksUrlLike ? sanitizeFrameUrlForHash(trimmed) : trimmed;
  return `${prefix}-h-${fnv1a64Hex(material || trimmed)}`;
}

const FINGERPRINT_SKIP_TEXT_TAGS = new Set(['script', 'style', 'noscript', 'template', 'svg']);

const FINGERPRINT_TEXT_TAGS = new Set([
  'button',
  'a',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'label',
  'legend',
  'summary',
  'option',
  'th',
  'caption',
]);

const FINGERPRINT_TEXT_ROLES = new Set([
  'button',
  'link',
  'heading',
  'tab',
  'menuitem',
  'option',
]);

const MAX_FINGERPRINT_LABEL_CHARS = 512;

/**
 * Strips URLs/queries/fragments, emails, key=value pairs, and high-entropy random tokens from
 * visible control/heading labels (bounded to `MAX_FINGERPRINT_LABEL_CHARS`) before hashing into
 * a frame fingerprint. Never emitted verbatim; only feeds `fnv1a64Hex`.
 */
function sanitizeFingerprintText(raw: string): string {
  const bounded = raw.slice(0, MAX_FINGERPRINT_LABEL_CHARS);
  const collapsed = bounded.replace(/\s+/g, ' ').trim();
  if (!collapsed) return '';
  const cleaned = collapsed
    .replace(/\bhttps?:\/\/[^\s"'<>]+/gi, (m) => sanitizeFrameUrlForHash(m) || '<url>')
    .replace(/\b[^\s@]+@[^\s@]+\.[^\s@]+\b/g, '<email>')
    .replace(/\b[A-Za-z_][A-Za-z0-9_.-]{0,24}=[^\s&;#]+/g, '<kv>')
    .replace(
      /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi,
      '<uuid>',
    )
    .replace(/\b(?=[A-Za-z0-9_-]{16,}\b)(?=[A-Za-z0-9_-]*\d)[A-Za-z0-9_-]+\b/g, '<tok>')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned;
}

/**
 * Builds an order-independent, secret-free structural skeleton of a parsed document
 * (title + first 32 element tags, safe/hashed ids/testids, roles, and up to 12 full-length
 * bounded sanitized control/heading label hashes). Deliberately excludes href/src URL query
 * strings, secret tokens, and positional `:nth-of-type` selectors.
 */
function buildDocumentStructureFingerprint(childDoc: Document): string {
  const title = sanitizeFingerprintText(childDoc.title ?? '');
  const parts: string[] = [`t:${title ? fnv1a64Hex(title) : ''}`];
  const body = childDoc.body ?? childDoc.documentElement;
  if (body) {
    const walker = childDoc.createTreeWalker(body, 1 /* SHOW_ELEMENT */);
    let node = walker.nextNode() as Element | null;
    let count = 0;
    let textCount = 0;
    while (node && count < 32) {
      count++;
      const tag = node.tagName.toLowerCase();
      const role = (node.getAttribute('role') ?? '').trim().toLowerCase().slice(0, 24);
      const id = (node.getAttribute('id') ?? '').trim();
      const testId = (node.getAttribute('data-testid') ?? '').trim();
      const idPart = id ? (SIMPLE_SCOPE_TOKEN_RE.test(id) ? id : fnv1a32Hex(id)) : '';
      const tidPart = testId ? (SIMPLE_SCOPE_TOKEN_RE.test(testId) ? testId : fnv1a32Hex(testId)) : '';
      let textPart = '';
      if (
        textCount < 12 &&
        !FINGERPRINT_SKIP_TEXT_TAGS.has(tag) &&
        (FINGERPRINT_TEXT_TAGS.has(tag) || FINGERPRINT_TEXT_ROLES.has(role) || !node.firstElementChild)
      ) {
        const rawText = node.getAttribute('aria-label') || node.textContent || '';
        const sanitized = sanitizeFingerprintText(rawText);
        if (sanitized) {
          textPart = `=${fnv1a64Hex(sanitized)}`;
          textCount++;
        }
      }
      parts.push(
        `${tag}${idPart ? `#${idPart}` : ''}${tidPart ? `@${tidPart}` : ''}${role ? `:${role}` : ''}${textPart}`,
      );
      node = walker.nextNode() as Element | null;
    }
  }
  return parts.join('|');
}

/**
 * 4-tier deterministic same-origin iframe identity ladder (independent of discovery/DOM order):
 * 1. Explicit `data-testid` / `id` / `name` (simple safe tokens verbatim; long/special/URL values 64-bit hashed)
 * 2. Sanitized `src` URL 64-bit hash (strips userinfo, query, non-route fragment)
 * 3. `srcdoc` parsed document structural skeleton 64-bit hash (immune to query-token churn)
 * 4. `about:blank` parsed document structural skeleton 64-bit hash (independent of DOM position)
 */
function resolveStableFrameToken(
  iframe: HTMLIFrameElement,
  childDoc: Document,
): string {
  const fromTestId = formatAttrScopeToken('tid', iframe.getAttribute('data-testid'));
  if (fromTestId) return fromTestId;
  const fromId = formatAttrScopeToken('id', iframe.getAttribute('id'));
  if (fromId) return fromId;
  const fromName = formatAttrScopeToken('name', iframe.getAttribute('name'));
  if (fromName) return fromName;

  const rawSrc = (iframe.getAttribute('src') ?? '').trim();
  if (rawSrc && !/^(about:blank|javascript:)/i.test(rawSrc)) {
    const normalized = sanitizeFrameUrlForHash(rawSrc);
    if (normalized) return `src-${fnv1a64Hex(normalized)}`;
  }
  const skeleton = buildDocumentStructureFingerprint(childDoc);
  if (iframe.hasAttribute('srcdoc')) {
    return `srcdoc-${fnv1a64Hex(skeleton)}`;
  }
  return `blank-${fnv1a64Hex(skeleton)}`;
}

/**
 * Discovers visible same-origin readable `<iframe>` scopes (depth <= 2, global max 4 frames).
 * - Checks BOTH the iframe AND all ancestor containers for rotation/skew/perspective transforms.
 * - Handles horizontal/vertical flips (`scaleX(-1)`) and fractional scales (`scale(0.66666667)`) without precision loss.
 * - Intersects content clip with ALL `overflow: hidden/auto/scroll/clip` ancestors (including fixed-CB transformed ancestors).
 * - Assigns deterministic 4-tier stable `scope.id` with clone disambiguation.
 */
export function discoverReadableFrames(options: {
  readonly parentScope: ObservationScope;
  readonly vw: number;
  readonly vh: number;
  readonly cache: ElementReadCache;
  readonly domIndex: ScopeDomIndex;
  readonly budget: SharedCoverageBudget;
  readonly depth?: number;
  readonly maxDepth?: number;
  readonly maxFrames?: number;
}): DiscoverFramesResult {
  const { parentScope, vw, vh, cache, domIndex, budget } = options;
  const depth = options.depth ?? 0;
  const maxDepth = Math.min(MAX_FRAME_DEPTH, Math.max(0, options.maxDepth ?? MAX_FRAME_DEPTH));
  const maxFrames = Math.min(MAX_VISIBLE_FRAMES, Math.max(0, options.maxFrames ?? MAX_VISIBLE_FRAMES));

  const frames: DiscoveredFrame[] = [];
  const skips: FrameSkipRecord[] = [];
  const usedTokens = new Map<string, number>();
  let truncated = false;

  for (let i = 0; i < domIndex.iframes.length; i++) {
    const iframe = domIndex.iframes[i];
    const beforeStrTrunc = budget.stringTruncated;
    const selector = buildRealmSelector(iframe, budget);
    if (budget.stringTruncated && !beforeStrTrunc) truncated = true;

    if (depth >= maxDepth) {
      skips.push({ selector, reason: 'depth-limit' });
      truncated = true;
      continue;
    }
    if (budget.framesVisited >= maxFrames) {
      skips.push({ selector, reason: 'frame-limit' });
      truncated = true;
      continue;
    }

    if (getEffectiveOpacity(iframe, cache.getStyle) < 0.05) {
      skips.push({ selector, reason: 'hidden' });
      continue;
    }
    const tfInfo = inspectTransformChain(iframe, cache);
    if (tfInfo.nonAxis) {
      skips.push({ selector, reason: 'rotated-or-perspective' });
      continue;
    }

    const rawRect = cache.getRect(iframe);
    if (rawRect.width < 16 || rawRect.height < 16) {
      skips.push({ selector, reason: 'hidden' });
      continue;
    }
    if (!intersectsViewport(rawRect.left, rawRect.top, rawRect.right, rawRect.bottom, vw, vh)) {
      skips.push({ selector, reason: 'hidden' });
      continue;
    }

    let childDoc: Document | null = null;
    let childWin: Window | null = null;
    try {
      childDoc = iframe.contentDocument;
      childWin = iframe.contentWindow;
      if (!childDoc || !childWin || !childDoc.documentElement) {
        skips.push({ selector, reason: 'cross-origin' });
        continue;
      }
    } catch {
      skips.push({ selector, reason: 'cross-origin' });
      continue;
    }

    const style = cache.getStyle(iframe);
    const ow = iframe.offsetWidth || rawRect.width || 1;
    const oh = iframe.offsetHeight || rawRect.height || 1;
    const magSx = rawRect.width / ow;
    const magSy = rawRect.height / oh;
    if (!Number.isFinite(magSx) || !Number.isFinite(magSy) || magSx <= 0 || magSy <= 0) {
      skips.push({ selector, reason: 'rotated-or-perspective' });
      continue;
    }
    const sx = tfInfo.signX * magSx;
    const sy = tfInfo.signY * magSy;

    const padLeft = parseCssPx(style.paddingLeft);
    const padTop = parseCssPx(style.paddingTop);
    const padRight = parseCssPx(style.paddingRight);
    const padBottom = parseCssPx(style.paddingBottom);
    const borderRight = parseCssPx(style.borderRightWidth);
    const borderBottom = parseCssPx(style.borderBottomWidth);

    const innerLocalW = Math.max(0, ow - iframe.clientLeft - borderRight - padLeft - padRight);
    const innerLocalH = Math.max(0, oh - iframe.clientTop - borderBottom - padTop - padBottom);
    const borderOriginX = sx >= 0 ? rawRect.left : rawRect.right;
    const borderOriginY = sy >= 0 ? rawRect.top : rawRect.bottom;
    const originX = borderOriginX + sx * (iframe.clientLeft + padLeft);
    const originY = borderOriginY + sy * (iframe.clientTop + padTop);
    const endX = originX + sx * innerLocalW;
    const endY = originY + sy * innerLocalH;

    const clipL = Math.min(originX, endX);
    const clipR = Math.max(originX, endX);
    const clipT = Math.min(originY, endY);
    const clipB = Math.max(originY, endY);
    const contentW = Math.max(0, clipR - clipL);
    const contentH = Math.max(0, clipB - clipT);

    const contentClipLocal: BoxRect = {
      left: round2(clipL),
      top: round2(clipT),
      right: round2(clipR),
      bottom: round2(clipB),
      width: round2(contentW),
      height: round2(contentH),
      midX: round2(clipL + contentW / 2),
      midY: round2(clipT + contentH / 2),
    };

    // Intersect with ALL ancestor overflow clipping containers in the iframe's own document first!
    const ancestorClipLocal = getEffectiveClipRectInRealm(iframe, vw, vh, cache);
    const clippedLocal = intersectBoxRectsInRealm(contentClipLocal, ancestorClipLocal);
    if (!clippedLocal) {
      skips.push({ selector, reason: 'hidden' });
      continue;
    }

    // Map the clipped local box into root viewport coordinates and intersect with parentScope.clip.
    const clippedInRoot = mapRectWithAffine(clippedLocal, parentScope.transform);
    const finalClip = intersectBoxRectsInRealm(parentScope.clip, clippedInRoot);
    if (!finalClip) {
      skips.push({ selector, reason: 'hidden' });
      continue;
    }

    const localMatrix: AffineMatrix = [
      round6(sx),
      0,
      0,
      round6(sy),
      round6(originX),
      round6(originY),
    ];
    const transform = composeAffine(parentScope.transform, localMatrix);
    budget.framesVisited++;

    const baseToken = resolveStableFrameToken(iframe, childDoc);
    const seenCount = (usedTokens.get(baseToken) ?? 0) + 1;
    usedTokens.set(baseToken, seenCount);
    const uniqueToken = seenCount === 1 ? baseToken : `${baseToken}~${seenCount}`;
    const rawScopeId = `${parentScope.id}/frame:${uniqueToken}`;
    const scopeId =
      rawScopeId.length <= MAX_WIRE_ID_LEN
        ? rawScopeId
        : `${rawScopeId.slice(0, MAX_WIRE_ID_LEN - 9)}-${fnv1a32Hex(rawScopeId)}`;

    const scope: ObservationScope = {
      id: scopeId,
      parent: parentScope.id,
      kind: 'frame',
      compareGroup: scopeId,
      transform,
      clip: finalClip,
    };

    frames.push({
      scope,
      iframe,
      doc: childDoc,
      win: childWin,
      depth: depth + 1,
      selector,
    });
  }

  return { frames, skips, truncated };
}
