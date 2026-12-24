import type { BoxRect } from '../../../../../core/types/bounds.js';
import type { Witness } from '../../../../../core/types/paint.js';
import { intersectsViewport } from '../../../page-shared/clip.js';
import {
  parseCssColorAlpha,
  parseCssRgba,
  resolveEffectiveOpaqueBg,
  rgbColorDist,
} from '../../../page-shared/paint.js';
import { round2, toBoxRect } from '../../../page-shared/realm.js';
import type { ElementReadCache } from '../../../page-shared/rect-style.js';
import {
  buildRealmSelector,
  clampWireString,
  getComposedParentInRealm,
  getEffectiveOpacity,
  hasVisualChromeInRealm,
  isDisabledOrInertInRealm,
  MAX_ACTION_WITNESSES_GLOBAL,
  safeLower,
  safeTrim,
  type ScopeDomIndex,
  type SharedCoverageBudget,
} from './safe-proto.js';

export const MAX_ACTION_WITNESSES = MAX_ACTION_WITNESSES_GLOBAL;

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

function isFullCardLink(el: Element, rect: DOMRect): boolean {
  if (el.tagName !== 'A') return false;
  if (rect.height > 64 || rect.width > 280) return true;
  if (el.querySelector('h1, h2, h3, h4, h5, h6, article, img, picture, figure')) return true;
  return false;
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
    if (cur === boundary) break;
    cur = getComposedParentInRealm(cur);
  }
  return false;
}

function extractActionTextLines(
  el: Element,
  doc: Document,
  cache: ElementReadCache,
): { text: string; lines: BoxRect[]; labelTruncated: boolean } {
  const lines: BoxRect[] = [];
  const parts: string[] = [];
  const walker = doc.createTreeWalker(el, 4 /* SHOW_TEXT */);
  let node = walker.nextNode();
  let steps = 0;
  let labelTruncated = false;

  while (node) {
    if (steps >= MAX_ACTION_TEXT_WALK_STEPS) {
      labelTruncated = true;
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
      break;
    }
    parts.push(text);
    if (lines.length < 4) {
      const range = doc.createRange();
      range.selectNodeContents(node);
      const rects = range.getClientRects();
      for (let i = 0; i < rects.length && lines.length < 4; i++) {
        const r = rects[i];
        if (r.width >= 1 && r.height >= 1) {
          lines.push(toBoxRect(r));
        }
      }
    }
    node = walker.nextNode();
  }
  const collapsed = parts.join(' ').replace(/\s+/g, ' ').trim();
  return { text: collapsed, lines, labelTruncated };
}

const FIELD_WRAPPER_CTRL_SEL =
  'input:not([type="hidden"]):not([type="submit"]):not([type="button"]), select, textarea, [role="combobox"], [role="searchbox"], [role="textbox"]';
const CLEAR_DISMISS_GLYPH_RE = /^[×✕✖✗✘⨯]$/;

function hasAllFourBorders(style: CSSStyleDeclaration): boolean {
  return (
    (Number.parseFloat(style.borderTopWidth) || 0) >= 0.5 &&
    style.borderTopStyle !== 'none' &&
    parseCssColorAlpha(style.borderTopColor) >= 0.15 &&
    (Number.parseFloat(style.borderRightWidth) || 0) >= 0.5 &&
    style.borderRightStyle !== 'none' &&
    parseCssColorAlpha(style.borderRightColor) >= 0.15 &&
    (Number.parseFloat(style.borderBottomWidth) || 0) >= 0.5 &&
    style.borderBottomStyle !== 'none' &&
    parseCssColorAlpha(style.borderBottomColor) >= 0.15 &&
    (Number.parseFloat(style.borderLeftWidth) || 0) >= 0.5 &&
    style.borderLeftStyle !== 'none' &&
    parseCssColorAlpha(style.borderLeftColor) >= 0.15
  );
}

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
  if (!hasVisualChromeInRealm(el, getStyle)) return false;
  if (hasAllFourBorders(style)) return true;
  const hasAnyPaintedBorder =
    ((Number.parseFloat(style.borderTopWidth) || 0) >= 0.5 && style.borderTopStyle !== 'none' && parseCssColorAlpha(style.borderTopColor) >= 0.05) ||
    ((Number.parseFloat(style.borderRightWidth) || 0) >= 0.5 && style.borderRightStyle !== 'none' && parseCssColorAlpha(style.borderRightColor) >= 0.05) ||
    ((Number.parseFloat(style.borderBottomWidth) || 0) >= 0.5 && style.borderBottomStyle !== 'none' && parseCssColorAlpha(style.borderBottomColor) >= 0.05) ||
    ((Number.parseFloat(style.borderLeftWidth) || 0) >= 0.5 && style.borderLeftStyle !== 'none' && parseCssColorAlpha(style.borderLeftColor) >= 0.05);
  if (hasAnyPaintedBorder) return true;
  const bg = parseCssRgba(style.backgroundColor);
  if (bg && bg[3] >= 0.02) {
    const parent = getComposedParentInRealm(el);
    const parentBg = resolveEffectiveOpaqueBg(parent, getStyle);
    const a = bg[3];
    const comp: [number, number, number] = [
      Math.round(bg[0] * a + parentBg[0] * (1 - a)),
      Math.round(bg[1] * a + parentBg[1] * (1 - a)),
      Math.round(bg[2] * a + parentBg[2] * (1 - a)),
    ];
    if (rgbColorDist(comp, parentBg) >= 8) return true;
  }
  // Remaining chrome comes only from opaque box-shadow (hasVisualChromeInRealm already excludes transparent shadows).
  const hasShadow = Boolean(style.boxShadow && style.boxShadow !== 'none' && style.boxShadow.length > 4);
  if (hasShadow) {
    // Only true when hasVisualChromeInRealm returned true without bg/border.
    if (!bg || bg[3] < 0.02) return true;
    const layers = style.boxShadow.split(/,(?![^(]*\))/);
    for (const layer of layers) {
      const m = /(?:rgba?|hsla?)\([^)]*\)/i.exec(layer);
      if (m) {
        const p = parseCssRgba(m[0]);
        if (!p || p[3] >= 0.05) return true;
      } else if (!/\btransparent\b/i.test(layer) && safeTrim(layer).length > 0) {
        return true;
      }
    }
  }
  return false;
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
  if (!hasAllFourBorders(style)) return false;
  const role = safeLower(el.getAttribute('role'));
  const hp = safeLower(el.getAttribute('aria-haspopup'));
  if (
    role === 'combobox' ||
    hp === 'dialog' ||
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

  const witnesses: ActionWitness[] = [];
  const parentProseCache = new WeakMap<Element, boolean>();
  let truncated = false;

  for (let i = 0; i < domIndex.elements.length; i++) {
    const node = domIndex.elements[i];
    if (!isActionCandidateElement(node)) continue;
    if (budget.actionCount >= maxWitnesses) {
      truncated = true;
      break;
    }

    if (isDisabledOrInertInRealm(node)) continue;
    if (getEffectiveOpacity(node, cache.getStyle) < 0.05) continue;

    const style = cache.getStyle(node);
    if (parseCssColorAlpha(style.color) < 0.05) continue;

    const rect = cache.getRect(node);
    if (rect.width < 8 || rect.height < 8) continue;
    if (!intersectsViewport(rect.left, rect.top, rect.right, rect.bottom, vw, vh)) continue;
    if (isFullCardLink(node, rect) || isInlineProseLink(node, cache, parentProseCache)) continue;

    const { text, lines, labelTruncated: walkTruncated } = extractActionTextLines(node, doc, cache);
    if (text.length === 0 || text.length > 40 || lines.length === 0) continue;
    if (isAuxiliaryClearOrDismissIcon(node, text, rect, cache)) continue;

    const fontSize = Number.parseFloat(style.fontSize);
    if (!Number.isFinite(fontSize) || fontSize < 8) continue;

    const wall = hasDistinctVisualWall(node, style, cache.getStyle);
    if (isBorderedFieldPlaceholderTrigger(node, style, rect, wall)) continue;
    const containerEl = getComposedParentInRealm(node);
    const beforeStrTrunc = budget.stringTruncated;
    const containerSel = containerEl ? buildRealmSelector(containerEl, budget) : 'root';
    const nodeSel = buildRealmSelector(node, budget);
    const labelCapped = text.length > 128;
    const normalizedLabel = clampWireString(text, budget, 128);
    const labelTruncated = walkTruncated || labelCapped;
    if (budget.stringTruncated && !beforeStrTrunc) truncated = true;

    budget.actionCount++;
    witnesses.push({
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
      weight: parseNumericWeight(style.fontWeight),
      wall,
      enabled: true,
    });
  }

  return { witnesses, truncated };
}
