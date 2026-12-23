import type { BoxRect } from '../../../../../core/types/bounds.js';
import type { ObservationScope } from '../../../../../core/types/scope.js';
import { intersectsViewport } from '../../../page-shared/clip.js';
import { round2 } from '../../../page-shared/realm.js';
import type { ElementReadCache } from '../../../page-shared/rect-style.js';
import {
  buildRealmSelector,
  getComposedParentInRealm,
  getEffectiveClipRectInRealm,
  getEffectiveOpacity,
  intersectBoxRectsInRealm,
  MAX_VISIBLE_FRAMES_GLOBAL,
  parseCssPx,
  safeIncludes,
  safeStartsWith,
  type ScopeDomIndex,
  type SharedCoverageBudget,
} from './safe-proto.js';

export const MAX_FRAME_DEPTH = 2;
export const MAX_VISIBLE_FRAMES = MAX_VISIBLE_FRAMES_GLOBAL;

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

export function composeAffine(parent: AffineMatrix, child: AffineMatrix): AffineMatrix {
  const [a1, b1, c1, d1, e1, f1] = parent;
  const [a2, b2, c2, d2, e2, f2] = child;
  return [
    round2(a1 * a2 + c1 * b2),
    round2(b1 * a2 + d1 * b2),
    round2(a1 * c2 + c1 * d2),
    round2(b1 * c2 + d1 * d2),
    round2(a1 * e2 + c1 * f2 + e1),
    round2(b1 * e2 + d1 * f2 + f1),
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

/** Checks the `<iframe>` AND every composed ancestor for rotation, skew, or perspective transforms. */
function hasNonAxisTransformInChain(el: Element, cache: ElementReadCache): boolean {
  let cur: Element | null = el;
  let hops = 0;
  while (cur && hops < 24) {
    hops++;
    if (hasNonAxisTransformOnElement(cache.getStyle(cur))) return true;
    if (cur === cur.ownerDocument?.documentElement) break;
    cur = getComposedParentInRealm(cur);
  }
  return false;
}

/**
 * Discovers visible same-origin readable `<iframe>` scopes (depth <= 2, global max 4 frames).
 * - Checks BOTH the iframe AND all ancestor containers for rotation/skew/perspective transforms.
 * - Intersects content clip with ALL `overflow: hidden/auto/scroll/clip` ancestors and parent scope clip.
 * - Uses shared `ScopeDomIndex.iframes` and `SharedCoverageBudget.framesVisited`.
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
    if (hasNonAxisTransformInChain(iframe, cache)) {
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
    const sx = rawRect.width / ow;
    const sy = rawRect.height / oh;
    if (!Number.isFinite(sx) || !Number.isFinite(sy) || sx <= 0 || sy <= 0) {
      skips.push({ selector, reason: 'rotated-or-perspective' });
      continue;
    }

    const padLeft = parseCssPx(style.paddingLeft);
    const padTop = parseCssPx(style.paddingTop);
    const padRight = parseCssPx(style.paddingRight);
    const padBottom = parseCssPx(style.paddingBottom);
    const borderRight = parseCssPx(style.borderRightWidth);
    const borderBottom = parseCssPx(style.borderBottomWidth);

    const originX = rawRect.left + sx * (iframe.clientLeft + padLeft);
    const originY = rawRect.top + sy * (iframe.clientTop + padTop);
    const contentW = Math.max(0, rawRect.width - sx * (iframe.clientLeft + borderRight + padLeft + padRight));
    const contentH = Math.max(0, rawRect.height - sy * (iframe.clientTop + borderBottom + padTop + padBottom));

    const contentClipLocal: BoxRect = {
      left: round2(originX),
      top: round2(originY),
      right: round2(originX + contentW),
      bottom: round2(originY + contentH),
      width: round2(contentW),
      height: round2(contentH),
      midX: round2(originX + contentW / 2),
      midY: round2(originY + contentH / 2),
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

    const localMatrix: AffineMatrix = [round2(sx), 0, 0, round2(sy), round2(originX), round2(originY)];
    const transform = composeAffine(parentScope.transform, localMatrix);
    budget.framesVisited++;
    const scopeId = `${parentScope.id}/frame:${budget.framesVisited}`;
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
