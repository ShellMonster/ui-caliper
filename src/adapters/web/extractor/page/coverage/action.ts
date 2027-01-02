import type { BoxRect } from '../../../../../core/types/bounds.js';
import type { Witness } from '../../../../../core/types/paint.js';
import { intersectsViewport } from '../../../page-shared/clip.js';
import { isComposedDescendantOrSame } from '../../../page-shared/composed.js';
import {
  hasFourVisibleBorders,
  hasPerceptibleControlSurface,
  parseCssColorAlpha,
  parseCssRgba,
  resolveUniformOpaqueTextStyle,
} from '../../../page-shared/paint.js';
import { round2, toBoxRect } from '../../../page-shared/realm.js';
import type { ElementReadCache } from '../../../page-shared/rect-style.js';
import {
  MAX_ACTION_LINES,
  MAX_ACTION_WITNESSES,
  MAX_COVERAGE_DOM_NODES,
  MAX_WIRE_LABEL_LEN,
} from '../../wire/limits.js';
import {
  buildRealmSelector,
  clampWireString,
  getComposedParentInRealm,
  getEffectiveClipRectInRealm,
  hasVisualChromeInRealm,
  intersectBoxRectsInRealm,
  isAncestorCollapsedOrHidden,
  isClipPathCollapsed,
  isDisabledOrInertInRealm,
  safeLower,
  safeTrim,
  type ScopeDomIndex,
  type SharedCoverageBudget,
} from './safe-proto.js';

export { MAX_ACTION_WITNESSES };

export type ActionWitness = Extract<Witness, { readonly kind: 'action' }>;

export interface CollectActionOptions {
  readonly doc: Document;
  readonly vw: number;
  readonly vh: number;
  readonly scopeId: string;
  readonly frameId: string;
  readonly cache: ElementReadCache;
  readonly domIndex: ScopeDomIndex;
  readonly budget: SharedCoverageBudget;
  readonly maxWitnesses?: number;
  readonly maxDomNodes?: number;
}

export interface CollectActionResult {
  readonly witnesses: readonly ActionWitness[];
  readonly truncated: boolean;
}

const PROSE_CONTAINER_TAGS = new Set([
  'P',
  'DIV',
  'LI',
  'SPAN',
  'TD',
  'SECTION',
  'ARTICLE',
  'BLOCKQUOTE',
  'FIGCAPTION',
  'DD',
]);

function isActionCandidateElement(el: Element): boolean {
  const tag = el.tagName;
  if (tag === 'BUTTON') return true;
  if (tag === 'A' && el.hasAttribute('href')) return true;
  const role = safeLower(el.getAttribute('role'));
  return role === 'button' || role === 'link';
}

const MAX_PROSE_SIBLING_CHECKS = 256;
const MAX_PROSE_RAW_SIBLINGS = 4096;
const MAX_ACTION_TEXT_WALK_STEPS = 128;
const MAX_ACTION_TEXT_PARTS = 16;
const HIDDEN_TEXT_TAGS = new Set(['SVG', 'svg', 'SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE']);

/**
 * Excludes inline prose links embedded inside running text (including `<div>`, `<p>`, `<li>`, `<span>`
 * containers with surrounding sentence text). Keeps standalone compact action links/buttons.
 * Memoized per parent container (`WeakMap<Element, boolean>`) so N sibling links stay O(N).
 * Comment nodes (`nodeType === 8`) do not consume sibling checks; hitting either bound fails CLOSED
 * (conservatively treats as prose so comment flooding never causes false `low-contrast-text`).
 */
function isInlineProseLink(
  el: Element,
  cache: ElementReadCache,
  parentProseCache: WeakMap<Element, boolean>,
): boolean {
  if (el.tagName !== 'A' && safeLower(el.getAttribute('role')) !== 'link') return false;
  // Links with a distinct button-like wall (border/bg/shadow) are CTA buttons, not inline prose.
  if (hasVisualChromeInRealm(el, cache.getStyle)) return false;

  const parent = getComposedParentInRealm(el);
  if (!parent || !PROSE_CONTAINER_TAGS.has(parent.tagName)) return false;

  const cached = parentProseCache.get(parent);
  if (cached !== undefined) return cached;

  let siblingTextChars = 0;
  let nonCommentVisited = 0;
  let rawVisited = 0;
  let c: Node | null = parent.firstChild;
  while (c && nonCommentVisited < MAX_PROSE_SIBLING_CHECKS && rawVisited < MAX_PROSE_RAW_SIBLINGS) {
    rawVisited++;
    if (c.nodeType !== 8) {
      nonCommentVisited++;
      if (c.nodeType === 3) {
        const cleaned = safeTrim(c.nodeValue).replace(/[|·•/\\-]/g, '');
        siblingTextChars += cleaned.length;
        if (siblingTextChars >= 10) break;
      }
    }
    c = c.nextSibling;
  }
  const hitCapWithoutProof = siblingTextChars < 10 && c !== null;
  const hasProse = siblingTextChars >= 10 || hitCapWithoutProof;
  parentProseCache.set(parent, hasProse);
  return hasProse;
}

const FULL_CARD_DESCENDANT_TAGS = new Set([
  'H1',
  'H2',
  'H3',
  'H4',
  'H5',
  'H6',
  'ARTICLE',
  'FIGURE',
]);
const MEDIA_ICON_TAGS = new Set(['IMG', 'SVG', 'PICTURE', 'VIDEO', 'CANVAS']);
const HAS_ALPHANUMERIC_RE = /[\p{L}\p{N}]/u;

function isFullCardLinkSize(el: Element, rect: DOMRect): boolean {
  if (el.tagName !== 'A') return false;
  return rect.height > 64 || rect.width > 280;
}

function isHiddenTextAncestor(
  start: Element | null,
  boundary: Element,
  cache: ElementReadCache,
): boolean {
  let cur: Element | null = start;
  let hops = 0;
  while (cur && hops < 16) {
    hops++;
    if (HIDDEN_TEXT_TAGS.has(cur.tagName)) return true;
    if (cur.hasAttribute('hidden') || cur.getAttribute('aria-hidden') === 'true') return true;
    const cs = cache.getStyle(cur);
    if (cs.display === 'none' || cs.visibility === 'hidden' || cs.visibility === 'collapse') {
      return true;
    }
    const op = Number.parseFloat(cs.opacity);
    if (Number.isFinite(op) && op < 0.05) return true;
    if (isClipPathCollapsed(cs)) return true;
    // Only check `fontSize < 8` on the text node's direct parent (`cur === start`) so a visible
    // 16px child span inside a `font-size: 0` whitespace-collapsing wrapper is never skipped.
    if (cur === start) {
      const fs = Number.parseFloat(cs.fontSize);
      if (Number.isFinite(fs) && fs < 8) return true;
    }
    if (cur !== boundary && /(hidden|clip)/.test(`${cs.overflowX} ${cs.overflowY}`)) {
      const cr = cache.getRect(cur);
      if (cr.width <= 2 || cr.height <= 2) return true;
    }
    if (cur === boundary) break;
    cur = getComposedParentInRealm(cur);
  }
  return false;
}

function inspectActionChildSubtree(
  el: Element,
  doc: Document,
  cache: ElementReadCache,
  budget: SharedCoverageBudget,
  maxDomNodes: number,
): { mediaBoxes: BoxRect[]; hasCardDescendant: boolean; truncated: boolean } {
  const mediaBoxes: BoxRect[] = [];
  if (el.childElementCount === 0) {
    return { mediaBoxes, hasCardDescendant: false, truncated: false };
  }
  const checkCardTag = el.tagName === 'A';
  let hasCardDescendant = false;
  let truncated = false;
  const walker = doc.createTreeWalker(el, 1 /* SHOW_ELEMENT */);
  let child = walker.nextNode() as Element | null;
  let localSteps = 0;
  while (child) {
    if (budget.domNodesVisited >= maxDomNodes || localSteps >= MAX_ACTION_TEXT_WALK_STEPS) {
      truncated = true;
      break;
    }
    budget.domNodesVisited++;
    localSteps++;
    const tag = child.tagName.toUpperCase();
    if (checkCardTag && FULL_CARD_DESCENDANT_TAGS.has(tag)) {
      hasCardDescendant = true;
      break;
    }
    if (MEDIA_ICON_TAGS.has(tag) && mediaBoxes.length < 12) {
      const ms = cache.getStyle(child);
      if (ms.display !== 'none' && ms.visibility !== 'hidden' && ms.visibility !== 'collapse') {
        const mr = cache.getRect(child);
        if (mr.width >= 4 && mr.height >= 4) {
          mediaBoxes.push(toBoxRect(mr));
        }
      }
    }
    child = walker.nextNode() as Element | null;
  }
  return { mediaBoxes, hasCardDescendant, truncated };
}

function trimLineRectOutsideMedia(line: BoxRect, mediaBoxes: readonly BoxRect[]): BoxRect | null {
  let cur: BoxRect = line;
  for (let i = 0; i < mediaBoxes.length; i++) {
    const m = mediaBoxes[i];
    const inter = intersectBoxRectsInRealm(cur, m);
    if (!inter) continue;
    const curArea = cur.width * cur.height;
    const interArea = inter.width * inter.height;
    if (curArea <= 0 || interArea >= curArea * 0.5) return null;
    // Trim left or right edge if icon overlaps only one side of the line rect
    if (inter.left <= cur.left + 1 && inter.right < cur.right - 3) {
      const nl = round2(inter.right);
      const nw = round2(cur.right - nl);
      if (nw < 4) return null;
      cur = { ...cur, left: nl, width: nw, midX: round2(nl + nw / 2) };
    } else if (inter.right >= cur.right - 1 && inter.left > cur.left + 3) {
      const nr = round2(inter.left);
      const nw = round2(nr - cur.left);
      if (nw < 4) return null;
      cur = { ...cur, right: nr, width: nw, midX: round2(cur.left + nw / 2) };
    } else {
      return null;
    }
  }
  return cur.width >= 4 && cur.height >= 4 ? cur : null;
}

function extractActionTextLines(
  el: Element,
  doc: Document,
  cache: ElementReadCache,
  visibleElBox: BoxRect,
  mediaBoxes: readonly BoxRect[],
): {
  text: string;
  lines: BoxRect[];
  textNodes: Text[];
  textNodesTruncated: boolean;
  labelTruncated: boolean;
  minFontSize?: number;
  maxFontSize?: number;
  minFontWeight?: number;
  maxFontWeight?: number;
} {
  const lines: BoxRect[] = [];
  const parts: string[] = [];
  const textNodes: Text[] = [];
  const walker = doc.createTreeWalker(el, 4 /* SHOW_TEXT */);
  let node = walker.nextNode();
  let steps = 0;
  let labelTruncated = false;
  let textNodesTruncated = false;
  let minFontSize: number | undefined;
  let maxFontSize: number | undefined;
  let minFontWeight: number | undefined;
  let maxFontWeight: number | undefined;

  while (node) {
    if (steps >= MAX_ACTION_TEXT_WALK_STEPS) {
      labelTruncated = true;
      textNodesTruncated = true;
      break;
    }
    steps++;
    const text = safeTrim(node.nodeValue);
    if (text.length === 0) {
      node = walker.nextNode();
      continue;
    }
    if (isHiddenTextAncestor(node.parentElement, el, cache)) {
      node = walker.nextNode();
      continue;
    }
    if (parts.length >= MAX_ACTION_TEXT_PARTS) {
      labelTruncated = true;
      textNodesTruncated = true;
      break;
    }
    const nodeLines: BoxRect[] = [];
    if (lines.length < MAX_ACTION_LINES) {
      const range = doc.createRange();
      range.selectNodeContents(node);
      const rects = range.getClientRects();
      for (let i = 0; i < rects.length && lines.length + nodeLines.length < MAX_ACTION_LINES; i++) {
        const r = rects[i];
        if (r.width < 2 || r.height < 4) continue;
        const rawBox = toBoxRect(r);
        const clipped = intersectBoxRectsInRealm(rawBox, visibleElBox);
        if (!clipped || clipped.width < 3 || clipped.height < 4) continue;
        if (clipped.width * clipped.height < rawBox.width * rawBox.height * 0.3) continue;
        const trimmed = mediaBoxes.length > 0 ? trimLineRectOutsideMedia(clipped, mediaBoxes) : clipped;
        if (trimmed) {
          nodeLines.push(trimmed);
        }
      }
    }
    if (nodeLines.length > 0) {
      parts.push(text);
      if (textNodes.length < 32) textNodes.push(node as Text);
      else textNodesTruncated = true;
      for (let i = 0; i < nodeLines.length; i++) lines.push(nodeLines[i]);
      if (node.parentElement) {
        const ps = cache.getStyle(node.parentElement);
        const pfs = Number.parseFloat(ps.fontSize);
        if (Number.isFinite(pfs) && pfs >= 8) {
          minFontSize = minFontSize === undefined ? pfs : Math.min(minFontSize, pfs);
          maxFontSize = maxFontSize === undefined ? pfs : Math.max(maxFontSize, pfs);
          const pfw = parseNumericWeight(ps.fontWeight);
          minFontWeight = minFontWeight === undefined ? pfw : Math.min(minFontWeight, pfw);
          maxFontWeight = maxFontWeight === undefined ? pfw : Math.max(maxFontWeight, pfw);
        }
      }
    }
    node = walker.nextNode();
  }
  const collapsed = parts.join(' ').replace(/\s+/g, ' ').trim();
  return {
    text: collapsed,
    lines,
    textNodes,
    textNodesTruncated,
    labelTruncated,
    minFontSize,
    maxFontSize,
    minFontWeight,
    maxFontWeight,
  };
}

function isHiddenBehindNonOverlaySurface(
  node: Element,
  line: BoxRect,
  doc: Document,
  vw: number,
  vh: number,
  cache: ElementReadCache,
): boolean {
  if (typeof doc.elementsFromPoint !== 'function') return false;
  const cx = Math.max(1, Math.min(vw - 1, line.midX));
  const cy = Math.max(1, Math.min(vh - 1, line.midY));
  let hits: Element[];
  try {
    hits = doc.elementsFromPoint(cx, cy);
  } catch {
    return false;
  }
  if (!hits || hits.length === 0) return false;
  for (let i = 0; i < hits.length; i++) {
    const h = hits[i];
    if (isComposedDescendantOrSame(node, h) || isComposedDescendantOrSame(h, node)) return false;
    const hs = cache.getStyle(h);
    if (hs.display === 'none' || hs.visibility === 'hidden') continue;
    const op = Number.parseFloat(hs.opacity);
    if (Number.isFinite(op) && op < 0.85) continue;
    // Leave fixed/sticky/dialog overlays to `occlusionMasks` so genuine overlays emit `unverified: occluded`
    if (hs.position === 'fixed' || hs.position === 'sticky') return false;
    const role = safeLower(h.getAttribute('role'));
    if (role === 'dialog' || role === 'alertdialog' || h.tagName === 'DIALOG') return false;
    const bg = parseCssRgba(hs.backgroundColor);
    const hasPaintedBg = Boolean(
      (bg && bg[3] >= 0.85) ||
        (hs.backgroundImage && hs.backgroundImage !== 'none') ||
        h.tagName === 'IMG' ||
        h.tagName === 'VIDEO' ||
        h.tagName === 'CANVAS',
    );
    if (hasPaintedBg) return true;
  }
  return false;
}

const FIELD_WRAPPER_CTRL_SEL =
  'input:not([type="hidden"]):not([type="submit"]):not([type="button"]), select, textarea, [role="combobox"], [role="searchbox"], [role="textbox"]';
const CLEAR_DISMISS_GLYPH_RE = /^[×✕✖✗✘⨯]$/;

function isNeutralColor(raw: string): boolean {
  const rgba = parseCssRgba(raw);
  if (!rgba) return true;
  return Math.max(rgba[0], rgba[1], rgba[2]) - Math.min(rgba[0], rgba[1], rgba[2]) <= 28;
}

function hasDistinctVisualWall(
  el: Element,
  style: CSSStyleDeclaration,
  getStyle: ElementReadCache['getStyle'],
): boolean {
  return hasPerceptibleControlSurface(el, style, getStyle);
}

/**
 * Excludes ONLY bordered input-like placeholder/combobox trigger buttons (neutral field
 * border + placeholder/combobox cues), NEVER dropping real bordered CTA/danger buttons.
 */
function isBorderedFieldPlaceholderTrigger(
  el: Element,
  style: CSSStyleDeclaration,
  rect: DOMRect,
  wall: boolean,
): boolean {
  if (!wall) return false;
  if (rect.height < 24 || rect.height > 48 || rect.width < 80) return false;
  if (!hasFourVisibleBorders(style, 0.15)) return false;
  const role = safeLower(el.getAttribute('role'));
  const hp = safeLower(el.getAttribute('aria-haspopup'));
  if (
    role === 'combobox' ||
    hp === 'listbox' ||
    hp === 'tree' ||
    hp === 'grid' ||
    el.hasAttribute('data-placeholder') ||
    el.querySelector('[data-placeholder]') !== null
  ) {
    return true;
  }
  // Neutral field-like border + left/space-between layout (never excludes chromatic danger/CTA buttons).
  if (
    !isNeutralColor(style.borderTopColor) ||
    !isNeutralColor(style.backgroundColor) ||
    !isNeutralColor(style.color)
  ) {
    return false;
  }
  return (
    style.justifyContent === 'space-between' ||
    style.justifyContent === 'flex-start' ||
    style.justifyContent === 'start' ||
    style.textAlign === 'left' ||
    style.textAlign === 'start'
  );
}

/**
 * Excludes auxiliary single-glyph clear/dismiss icon buttons (e.g. `×`, `✕`, or input-interior
 * clear icons nested inside an input/select wrapper) from 4.5:1 text-contrast checks.
 */
function isAuxiliaryClearOrDismissIcon(
  el: Element,
  text: string,
  rect: DOMRect,
  cache: ElementReadCache,
): boolean {
  if (CLEAR_DISMISS_GLYPH_RE.test(text)) return true;
  if (rect.width > 36 || rect.height > 36) return false;
  const isSingleClearGlyph = /^[×✕✖✗✘⨯xX]$/.test(text);
  const meta = `${el.getAttribute('aria-label') ?? ''} ${el.getAttribute('title') ?? ''}`;
  const hasClearMeta = /\b(clear|close|dismiss|remove|reset)\b/i.test(meta);
  if (!isSingleClearGlyph && !(text.length <= 2 && hasClearMeta)) return false;

  let anc = getComposedParentInRealm(el);
  for (let hops = 0; anc && hops < 4; hops++, anc = getComposedParentInRealm(anc)) {
    const ar = cache.getRect(anc);
    if (ar.height > 72) break;
    const peerCtrl = anc.querySelector(FIELD_WRAPPER_CTRL_SEL);
    if (peerCtrl && peerCtrl !== el) return true;
  }
  return false;
}

function parseNumericWeight(raw: string): number {
  const n = Number.parseInt(raw, 10);
  if (Number.isFinite(n) && n >= 100 && n <= 1000) return n;
  if (safeLower(raw) === 'bold') return 700;
  return 400;
}

/**
 * Collects bounded `action` witnesses using the shared `ScopeDomIndex` and `SharedCoverageBudget`.
 * Respects ancestor `opacity`, `filter: opacity(...)`, `[inert]`, `<fieldset disabled>`,
 * inline prose links inside `<div>`/`<p>`, and cross-realm `<iframe>` elements.
 */
export function collectActionWitnesses(options: CollectActionOptions): CollectActionResult {
  const { doc, vw, vh, scopeId, frameId, cache, domIndex, budget } = options;
  const maxWitnesses = Math.min(MAX_ACTION_WITNESSES, Math.max(1, options.maxWitnesses ?? MAX_ACTION_WITNESSES));
  const maxDomNodes = Math.max(1, Math.floor(options.maxDomNodes ?? MAX_COVERAGE_DOM_NODES));

  const collected: Array<{ readonly domIdx: number; readonly witness: ActionWitness }> = [];
  const parentProseCache = new WeakMap<Element, boolean>();
  let truncated = false;

  // Partition visible action candidates into two priority queues so borderless action links/buttons
  // and non-<button> action text (not covered by T0 pill wall checks) claim quota first.
  interface ActionCandidate {
    readonly domIdx: number;
    readonly node: Element;
    readonly style: CSSStyleDeclaration;
    readonly rect: DOMRect;
    readonly visibleElBox: BoxRect;
    readonly wall: boolean;
  }
  const highPriority: ActionCandidate[] = [];
  const lowPriority: ActionCandidate[] = [];

  for (let i = 0; i < domIndex.elements.length; i++) {
    const node = domIndex.elements[i];
    if (!isActionCandidateElement(node)) continue;
    if (isDisabledOrInertInRealm(node)) continue;
    if (isAncestorCollapsedOrHidden(node, cache.getStyle)) continue;

    const style = cache.getStyle(node);
    if (parseCssColorAlpha(style.color) < 0.05) continue;

    const rect = cache.getRect(node);
    if (rect.width < 8 || rect.height < 8) continue;
    if (!intersectsViewport(rect.left, rect.top, rect.right, rect.bottom, vw, vh)) continue;

    const clipRect = getEffectiveClipRectInRealm(node, vw, vh, cache);
    const visibleElBox = intersectBoxRectsInRealm(toBoxRect(rect), clipRect);
    if (!visibleElBox || visibleElBox.width < 6 || visibleElBox.height < 6) continue;
    if (visibleElBox.width * visibleElBox.height < rect.width * rect.height * 0.25) continue;

    if (isFullCardLinkSize(node, rect) || isInlineProseLink(node, cache, parentProseCache)) continue;

    const wall = hasDistinctVisualWall(node, style, cache.getStyle);
    if (isBorderedFieldPlaceholderTrigger(node, style, rect, wall)) continue;

    const candidate: ActionCandidate = { domIdx: i, node, style, rect, visibleElBox, wall };
    if (!wall || node.tagName !== 'BUTTON') {
      highPriority.push(candidate);
    } else {
      lowPriority.push(candidate);
    }
  }

  const orderedCandidates =
    highPriority.length > 0 && lowPriority.length > 0
      ? [...highPriority, ...lowPriority]
      : highPriority.length > 0
        ? highPriority
        : lowPriority;

  for (let ci = 0; ci < orderedCandidates.length; ci++) {
    const { domIdx, node, style, rect, visibleElBox, wall } = orderedCandidates[ci];
    if (budget.actionCount >= maxWitnesses) {
      truncated = true;
      break;
    }

    const subtree = inspectActionChildSubtree(node, doc, cache, budget, maxDomNodes);
    if (subtree.truncated) truncated = true;
    if (subtree.hasCardDescendant) continue;

    const {
      text,
      lines,
      textNodes,
      textNodesTruncated,
      labelTruncated: walkTruncated,
      minFontSize,
      maxFontSize,
      minFontWeight,
      maxFontWeight,
    } = extractActionTextLines(node, doc, cache, visibleElBox, subtree.mediaBoxes);
    if (text.length === 0 || text.length > 40 || lines.length === 0) continue;
    if (!HAS_ALPHANUMERIC_RE.test(text)) continue;
    if (isAuxiliaryClearOrDismissIcon(node, text, rect, cache)) continue;
    if (isHiddenBehindNonOverlaySurface(node, lines[0], doc, vw, vh, cache)) continue;

    const elFontSize = Number.parseFloat(style.fontSize);
    const elFontWeight = parseNumericWeight(style.fontWeight);
    const mixedCrossesLargeWcag =
      minFontSize !== undefined &&
      maxFontSize !== undefined &&
      ((minFontSize < 24 && maxFontSize >= 24) ||
        (minFontWeight !== undefined &&
          maxFontWeight !== undefined &&
          minFontWeight < 700 &&
          maxFontWeight >= 700 &&
          maxFontSize >= 18.5));
    const fontSize = mixedCrossesLargeWcag
      ? minFontSize!
      : (maxFontSize ?? elFontSize);
    if (!Number.isFinite(fontSize) || fontSize < 8) continue;
    const fontWeight = mixedCrossesLargeWcag
      ? (minFontWeight ?? elFontWeight)
      : (maxFontWeight ?? elFontWeight);

    const containerEl = getComposedParentInRealm(node);
    const beforeStrTrunc = budget.stringTruncated;
    const containerSel = containerEl ? buildRealmSelector(containerEl, budget) : 'root';
    const nodeSel = buildRealmSelector(node, budget);
    const labelCapped = text.length > MAX_WIRE_LABEL_LEN;
    const normalizedLabel = clampWireString(text, budget, MAX_WIRE_LABEL_LEN);
    const labelTruncated = walkTruncated || labelCapped;
    if (budget.stringTruncated && !beforeStrTrunc) truncated = true;

    const uniformStyle =
      !labelTruncated && !textNodesTruncated && !mixedCrossesLargeWcag && textNodes.length > 0
        ? resolveUniformOpaqueTextStyle(node, style, cache.getStyle, { textNodes })
        : {};
    const verifiedColorRgb =
      uniformStyle.textColorRgb &&
      !(uniformStyle.maxFontSizePx !== undefined && uniformStyle.maxFontSizePx > 14 && fontSize <= 14) &&
      !(uniformStyle.maxFontWeight !== undefined && uniformStyle.maxFontWeight > 500 && fontWeight <= 500)
        ? uniformStyle.textColorRgb
        : undefined;

    budget.actionCount++;
    collected.push({
      domIdx,
      witness: {
        kind: 'action',
        frameId,
        subject: {
          id: budget.nextWitnessId('W-action'),
          scope: scopeId,
          container: containerSel,
          selector: nodeSel,
          rect: toBoxRect(rect),
          ...(normalizedLabel ? { label: normalizedLabel } : {}),
          ...(labelTruncated ? { labelTruncated: true } : {}),
        },
        lines,
        size: round2(fontSize),
        weight: fontWeight,
        wall,
        enabled: true,
        ...(verifiedColorRgb ? { colorRgb: verifiedColorRgb } : {}),
        ...(verifiedColorRgb && uniformStyle.cssBgRgb ? { cssBgRgb: uniformStyle.cssBgRgb } : {}),
      },
    });
  }

  collected.sort((a, b) => a.domIdx - b.domIdx);
  return { witnesses: collected.map((entry) => entry.witness), truncated };
}
