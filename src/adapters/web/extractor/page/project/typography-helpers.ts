import type { VisualAtom } from '../../../../../core/types/atom.js';
import type { BoxRect } from '../../../../../core/types/bounds.js';
import type {
  TextScriptKind,
  TypographySemanticRole,
} from '../../../../../core/types/typography.js';
import { getComposedClosest } from '../../../page-shared/composed.js';
import {
  hasPerceptibleControlSurface,
  parseCssRgba,
  rgbColorDist,
} from '../../../page-shared/paint.js';
import { round2, toBoxRect } from '../../../page-shared/realm.js';
import { isClipPathCollapsed } from '../../../page-shared/state.js';
import {
  MAX_TYPOGRAPHY_LABEL_LEN,
  MAX_TYPOGRAPHY_LINE_HEIGHT,
  MAX_TYPOGRAPHY_LINE_RECTS,
} from '../../wire/limits.js';

const CJK_RE =
  /[\u2E80-\u2EFF\u3000-\u303F\u3040-\u30FF\u31F0-\u31FF\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF\uAC00-\uD7AF]/;
const LATIN_LETTER_RE = /[A-Za-z\u00C0-\u024F]/;
const UPPERCASE_ASCII_RE = /^[A-Z0-9\s·•/:+-]+$/;
const PUNCT_ONLY_RE = /^[\p{P}\p{S}\s]+$/u;

export const DECORATIVE_TAGS = new Set([
  'CODE',
  'KBD',
  'PRE',
  'SAMP',
  'SVG',
  'SUP',
  'SUB',
  'SCRIPT',
  'STYLE',
  'NOSCRIPT',
]);

export const NON_ATOM_TEXT_TAGS = new Set([
  'P',
  'H1',
  'H2',
  'H3',
  'H4',
  'H5',
  'H6',
  'TH',
  'TD',
  'LI',
  'LABEL',
  'SMALL',
  'FIGCAPTION',
  'TIME',
  'BLOCKQUOTE',
  'DT',
  'DD',
  'A',
  'BUTTON',
  'SPAN',
  'DIV',
  'STRONG',
  'EM',
  'B',
  'I',
]);

export const GROUP_BOUNDARY_SELECTOR =
  'article, [role="article"], section, [role="region"], [role="dialog"], [role="alertdialog"], nav, [role="navigation"], [role="tablist"], [role="toolbar"], [role="menu"], [role="listbox"], aside, [role="complementary"], form, ul, ol, tbody, thead, table, [role="list"], [role="rowgroup"]';

export function classifyScript(text: string): TextScriptKind {
  const trimmed = text.trim();
  if (!trimmed) return 'other';
  let hasCjk = false;
  let hasLatin = false;
  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i];
    if (!hasCjk && CJK_RE.test(ch)) hasCjk = true;
    else if (!hasLatin && LATIN_LETTER_RE.test(ch)) hasLatin = true;
    if (hasCjk && hasLatin) return 'mixed';
  }
  if (hasCjk) return 'cjk';
  if (hasLatin) return 'latin';
  return 'other';
}

export function isUpperAscii(text: string): boolean {
  const t = text.trim();
  return t.length > 0 && /[A-Z]/.test(t) && UPPERCASE_ASCII_RE.test(t);
}

export function isPunctOnly(text: string): boolean {
  const t = text.trim();
  return t.length === 0 || PUNCT_ONLY_RE.test(t);
}

export function parseLineHeightPx(st: CSSStyleDeclaration): number | undefined {
  const raw = st.lineHeight;
  if (!raw || raw === 'normal') return undefined;
  const n = Number.parseFloat(raw);
  if (!Number.isFinite(n) || n <= 0) return undefined;
  const rounded = round2(n);
  if (!Number.isFinite(rounded) || rounded <= 0 || rounded > MAX_TYPOGRAPHY_LINE_HEIGHT) {
    return undefined;
  }
  return rounded;
}

export function parseRgb(st: CSSStyleDeclaration): readonly [number, number, number] | undefined {
  const fill = (st as CSSStyleDeclaration & { webkitTextFillColor?: string }).webkitTextFillColor;
  const rgba = parseCssRgba(fill && fill !== st.color ? fill : st.color);
  if (!rgba || rgba[3] < 0.99) return undefined;
  return [rgba[0], rgba[1], rgba[2]];
}

const MAX_DIRECT_SIBLING_STEPS = 64;

export function collectDirectTextNodes(
  el: Element,
): { readonly rawText: string; readonly nodes: readonly Text[]; readonly truncated: boolean } {
  const nodes: Text[] = [];
  let raw = '';
  let steps = 0;
  let truncated = false;
  for (let node = el.firstChild; node; node = node.nextSibling) {
    if (steps >= MAX_DIRECT_SIBLING_STEPS) {
      truncated = true;
      break;
    }
    steps++;
    if (node.nodeType === 3) {
      const val = node.nodeValue ?? '';
      if (val.trim().length > 0) {
        if (nodes.length < 8) nodes.push(node as Text);
        if (raw.length < MAX_TYPOGRAPHY_LABEL_LEN) raw += val;
      }
    }
  }
  return { rawText: raw.replace(/\s+/g, ' ').trim(), nodes, truncated };
}

export type DirectTextScanStatus = 'present' | 'absent' | 'truncated';

export function scanDirectTextStatus(el: Element): DirectTextScanStatus {
  let steps = 0;
  for (let node = el.firstChild; node; node = node.nextSibling) {
    if (steps >= MAX_DIRECT_SIBLING_STEPS) return 'truncated';
    steps++;
    if (node.nodeType === 3 && (node.nodeValue ?? '').trim().length > 0) {
      return 'present';
    }
  }
  return 'absent';
}

export function hasNonWhitespaceDirectText(el: Element): boolean {
  return scanDirectTextStatus(el) === 'present';
}

export function isTextFullyTransparent(st: CSSStyleDeclaration): boolean {
  const fill = (st as CSSStyleDeclaration & { webkitTextFillColor?: string }).webkitTextFillColor;
  const rgba = parseCssRgba(fill && fill !== st.color ? fill : st.color);
  return Boolean(rgba && rgba[3] <= 0.01);
}

/**
 * Detects irrecoverable box-level visual hiding (`display: none`, near-zero `opacity`,
 * CSS-spec zero-area `clip`/`clip-path` via `isClipPathCollapsed` SSOT, or `<= 1.5px`
 * clipped `sr-only` boxes). Does NOT include `visibility: hidden` (recoverable by a
 * `visibility: visible` descendant) or `text-indent` (recoverable by a child reset to `0`).
 */
export function isIrrecoverablyHiddenBox(
  st: CSSStyleDeclaration,
  rect: { readonly width: number; readonly height: number },
): boolean {
  if (st.display === 'none') return true;
  const opacity = Number.parseFloat(st.opacity);
  if (Number.isFinite(opacity) && opacity < 0.05) return true;
  if (isClipPathCollapsed(st)) return true;
  const overflowHidden =
    st.overflow === 'hidden' ||
    st.overflow === 'clip' ||
    st.overflowX === 'hidden' ||
    st.overflowX === 'clip' ||
    st.overflowY === 'hidden' ||
    st.overflowY === 'clip';
  if (overflowHidden && (rect.width <= 1.5 || rect.height <= 1.5)) {
    return true;
  }
  return false;
}

/**
 * Detects whether direct text owned by `el` itself is visually hidden according to CSS
 * inheritance rules (`visibility: hidden|collapse`, transparent fill, computed
 * `text-indent <= -999px` on the text-hosting element itself, or irrecoverable box collapse).
 */
export function isVisuallyHiddenStyle(
  st: CSSStyleDeclaration,
  rect: { readonly width: number; readonly height: number },
): boolean {
  if (isIrrecoverablyHiddenBox(st, rect)) return true;
  if (st.visibility === 'hidden' || st.visibility === 'collapse') return true;
  if (isTextFullyTransparent(st)) return true;
  const indent = Number.parseFloat(st.textIndent);
  if (Number.isFinite(indent) && indent <= -999) return true;
  return false;
}

const MAX_SR_ONLY_DESCENDANT_STEPS = 128;
const MAX_SR_ONLY_TOTAL_CURSOR_STEPS = 512;

export function hasOnlyVisuallyHiddenText(
  el: Element,
  getStyle: (e: Element) => CSSStyleDeclaration,
  getRect: (e: Element) => DOMRect,
): boolean {
  // 1. Check irrecoverable ancestor collapse (never blocks visibility:hidden or text-indent resets).
  let anc: Element | null = el.parentElement;
  for (let hops = 0; anc && hops < 4; hops++) {
    const tag = anc.tagName;
    if (tag === 'BODY' || tag === 'HTML') break;
    if (isIrrecoverablyHiddenBox(getStyle(anc), getRect(anc))) return true;
    anc = anc.parentElement;
  }

  const selfStyle = getStyle(el);
  const selfRect = getRect(el);
  if (isIrrecoverablyHiddenBox(selfStyle, selfRect)) return true;

  let sawHiddenText = false;
  const selfDirectText = scanDirectTextStatus(el);
  if (selfDirectText === 'truncated') {
    // Direct child scan hit the 64-step bound before exhausting siblings:
    // conservatively keep visible unless `el` itself hides all direct text.
    if (!isVisuallyHiddenStyle(selfStyle, selfRect)) return false;
    sawHiddenText = true;
  } else if (selfDirectText === 'present') {
    if (!isVisuallyHiddenStyle(selfStyle, selfRect)) return false;
    sawHiddenText = true;
  }

  let cur: Element | null = el.firstElementChild;
  if (!cur) return sawHiddenText;

  // Bounded lazy pre-order walk:
  // - Irrecoverably hidden subtrees are skipped in O(1) without descending or reading `.textContent`.
  // - `visibility: hidden` subtrees ARE descended so `visibility: visible` descendants are found.
  // - Empty leaf placeholders (`<i></i>`) do not starve budget; if either the direct-text scan
  //   (64 steps) or cursor budget is reached before exhausting the subtree, conservatively return
  //   `false` so unvisited visible text is never suppressed.
  let visited = 0;
  let totalSteps = 0;
  let truncated = false;
  while (cur) {
    if (totalSteps >= MAX_SR_ONLY_TOTAL_CURSOR_STEPS) {
      truncated = true;
      break;
    }
    totalSteps++;
    const hasChildren = cur.firstElementChild !== null;
    if (!hasChildren && cur.firstChild === null) {
      // Skip completely empty placeholder leaf nodes (`<i></i>`) without charging budget.
    } else {
      if (visited >= MAX_SR_ONLY_DESCENDANT_STEPS) {
        truncated = true;
        break;
      }
      visited++;
      const cs = getStyle(cur);
      const cr = getRect(cur);
      if (isIrrecoverablyHiddenBox(cs, cr)) {
        if (cur.firstChild !== null) {
          sawHiddenText = true;
        }
        // Skip the entire irrecoverable subtree in O(1) (never descend into 32k hidden descendants).
      } else {
        const curDirectText = scanDirectTextStatus(cur);
        const selfHidden = isVisuallyHiddenStyle(cs, cr);
        if (curDirectText === 'truncated') {
          if (!selfHidden) return false;
          sawHiddenText = true;
        } else if (curDirectText === 'present') {
          if (!selfHidden) return false;
          sawHiddenText = true;
        }
        if (hasChildren) {
          cur = cur.firstElementChild;
          continue;
        }
      }
    }

    while (cur && cur !== el) {
      const sib: Element | null = cur.nextElementSibling;
      if (sib) {
        cur = sib;
        break;
      }
      cur = cur.parentElement;
    }
    if (!cur || cur === el) break;
  }

  if (truncated) return false;
  return sawHiddenText;
}

export function hasVisiblePaintSurface(
  el: Element,
  st: CSSStyleDeclaration,
  getStyle?: (node: Element) => CSSStyleDeclaration,
): boolean {
  return hasPerceptibleControlSurface(el, st, getStyle);
}

/**
 * Mirror of `core/typography-roles.ts#isSecondaryTableCellStackEntry` for browser-linked
 * in-cell vertical primary/secondary hierarchy demotion.
 */
export function isSecondaryTableCellStackSample(
  primary: {
    readonly rect: BoxRect;
    readonly fontSize: number;
    readonly fontWeight?: number;
    readonly textColorRgb?: readonly [number, number, number];
  },
  candidate: {
    readonly rect: BoxRect;
    readonly fontSize: number;
    readonly fontWeight?: number;
    readonly textColorRgb?: readonly [number, number, number];
    readonly tag?: string;
  },
): boolean {
  const verticallyBelow =
    candidate.rect.top >= primary.rect.bottom - 4 ||
    candidate.rect.midY - primary.rect.midY >=
      Math.min(primary.rect.height, candidate.rect.height) * 0.6;
  if (!verticallyBelow) return false;
  if (primary.fontSize - candidate.fontSize >= 1.0 - 1e-6) return true;
  if (candidate.tag === 'SMALL' || candidate.tag === 'TIME') return true;
  if (Math.abs(primary.fontSize - candidate.fontSize) < 1.0) {
    if ((primary.fontWeight ?? 400) - (candidate.fontWeight ?? 400) >= 100) return true;
    if (primary.textColorRgb && candidate.textColorRgb) {
      const pRgb: [number, number, number] = [
        primary.textColorRgb[0],
        primary.textColorRgb[1],
        primary.textColorRgb[2],
      ];
      const cRgb: [number, number, number] = [
        candidate.textColorRgb[0],
        candidate.textColorRgb[1],
        candidate.textColorRgb[2],
      ];
      const chroma = Math.max(cRgb[0], cRgb[1], cRgb[2]) - Math.min(cRgb[0], cRgb[1], cRgb[2]);
      if (rgbColorDist(pRgb, cRgb) >= 48 && chroma <= 32) return true;
    }
  }
  return false;
}

const MAX_MIXED_CHECK_NODES = 64;

export function checkMixedFontSizes(
  el: Element,
  getStyle: (e: Element) => CSSStyleDeclaration,
): boolean {
  let cur: Element | null = el.firstElementChild;
  if (!cur) return false;
  let minFs = Number.POSITIVE_INFINITY;
  let maxFs = 0;
  let textHostCount = 0;
  if (hasNonWhitespaceDirectText(el)) {
    const hostFs = Number.parseFloat(getStyle(el).fontSize);
    if (Number.isFinite(hostFs) && hostFs >= 0.5) {
      minFs = hostFs;
      maxFs = hostFs;
      textHostCount = 1;
    }
  }
  // True lazy pre-order cursor: NEVER pre-pushes siblings, reads at most MAX_MIXED_CHECK_NODES
  // steps even inside a 10,000-span element, and conservatively returns true on budget cutoff.
  let visited = 0;
  while (cur) {
    if (visited >= MAX_MIXED_CHECK_NODES) {
      return true;
    }
    visited++;
    let descend = true;
    if (DECORATIVE_TAGS.has(cur.tagName)) {
      descend = false;
    } else {
      const cs = getStyle(cur);
      if (
        cs.display === 'none' ||
        cs.visibility === 'hidden' ||
        Number.parseFloat(cs.opacity) < 0.05 ||
        isTextFullyTransparent(cs)
      ) {
        descend = false;
      } else if (hasNonWhitespaceDirectText(cur)) {
        const cfs = Number.parseFloat(cs.fontSize);
        if (Number.isFinite(cfs) && cfs >= 0.5) {
          textHostCount++;
          if (cfs < minFs) minFs = cfs;
          if (cfs > maxFs) maxFs = cfs;
          if (textHostCount >= 2 && maxFs - minFs >= 0.5 - 1e-6) {
            return true;
          }
        }
      }
    }
    if (descend && cur.firstElementChild) {
      cur = cur.firstElementChild;
      continue;
    }
    while (cur && cur !== el) {
      const sib: Element | null = cur.nextElementSibling;
      if (sib) {
        cur = sib;
        break;
      }
      cur = cur.parentElement;
    }
    if (!cur || cur === el) break;
  }
  return false;
}

export function measureTextLineBoxes(
  el: Element,
  clip: BoxRect | undefined,
  prefetchedNodes?: readonly Text[],
): { readonly lineRects?: readonly BoxRect[]; readonly lineCount?: number; readonly firstLineBaseline?: number } {
  const doc = el.ownerDocument;
  if (!doc || typeof doc.createRange !== 'function') return {};
  const boxes: BoxRect[] = [];
  const nodes: readonly Text[] = prefetchedNodes ?? collectDirectTextNodes(el).nodes;
  for (let ni = 0; ni < nodes.length && boxes.length < MAX_TYPOGRAPHY_LINE_RECTS; ni++) {
    const node = nodes[ni];
    try {
      const range = doc.createRange();
      range.selectNodeContents(node);
      const rects = range.getClientRects();
      for (let i = 0; i < rects.length && boxes.length < MAX_TYPOGRAPHY_LINE_RECTS; i++) {
        const cr = rects[i];
        if (cr.width < 1 || cr.height < 1) continue;
        let box = toBoxRect(cr);
        if (clip) {
          const l = Math.max(box.left, clip.left);
          const t = Math.max(box.top, clip.top);
          const r = Math.min(box.right, clip.right);
          const b = Math.min(box.bottom, clip.bottom);
          if (r <= l || b <= t) continue;
          box = {
            left: round2(l),
            top: round2(t),
            right: round2(r),
            bottom: round2(b),
            width: round2(r - l),
            height: round2(b - t),
            midX: round2((l + r) / 2),
            midY: round2((t + b) / 2),
          };
        }
        const last = boxes[boxes.length - 1];
        if (last && Math.abs(box.midY - last.midY) < Math.min(box.height, last.height) * 0.5) {
          const l = Math.min(last.left, box.left);
          const t = Math.min(last.top, box.top);
          const r = Math.max(last.right, box.right);
          const b = Math.max(last.bottom, box.bottom);
          boxes[boxes.length - 1] = {
            left: round2(l),
            top: round2(t),
            right: round2(r),
            bottom: round2(b),
            width: round2(r - l),
            height: round2(b - t),
            midX: round2((l + r) / 2),
            midY: round2((t + b) / 2),
          };
        } else {
          boxes.push(box);
        }
      }
    } catch {
      // Ignore range errors in detached/edge nodes
    }
  }
  if (boxes.length === 0) return {};
  return {
    lineRects: boxes,
    lineCount: boxes.length,
    firstLineBaseline: boxes[0].bottom,
  };
}

export function classifyElementRole(params: {
  readonly tag: string;
  readonly ariaRole: string;
  readonly text: string;
  readonly lineCount?: number;
  readonly fontSize: number;
  readonly fontWeight?: number;
  readonly atom?: VisualAtom;
  readonly inNav: boolean;
  readonly inAside: boolean;
  readonly inCard: boolean;
  readonly inOverlay: boolean;
  readonly inTableHeader: boolean;
  readonly inTableCell?: boolean;
  readonly inListRow: boolean;
  readonly listRowPrimaryFs?: number;
  readonly slotIndex?: number;
  readonly headingLevel?: number;
  readonly hasDistinctSurface?: boolean;
  readonly isBrandLogo?: boolean;
  readonly isRatingBadge?: boolean;
  readonly isGraphicControl?: boolean;
  readonly ambiguousMixedStyle?: boolean;
}): TypographySemanticRole {
  const { tag, ariaRole, text, atom } = params;
  if (
    params.isBrandLogo ||
    params.isRatingBadge ||
    params.isGraphicControl ||
    params.ambiguousMixedStyle ||
    DECORATIVE_TAGS.has(tag) ||
    isPunctOnly(text)
  ) {
    return 'excluded-decorative';
  }
  if (params.inTableHeader || tag === 'TH' || ariaRole === 'columnheader') {
    return 'table-header';
  }
  if (
    ariaRole === 'option' ||
    ariaRole === 'menuitem' ||
    ariaRole === 'menuitemcheckbox' ||
    ariaRole === 'menuitemradio' ||
    ariaRole === 'treeitem'
  ) {
    return 'menu-option';
  }
  if (ariaRole === 'tab' || atom?.isFlushTabSegment || atom?.subKind === 'segmented') {
    return 'segmented-tab';
  }
  if (
    atom?.subKind === 'field' ||
    tag === 'INPUT' ||
    tag === 'TEXTAREA' ||
    tag === 'SELECT' ||
    ariaRole === 'textbox' ||
    ariaRole === 'searchbox' ||
    ariaRole === 'combobox'
  ) {
    return 'field-value';
  }
  if (atom?.subKind === 'label' || tag === 'LABEL') {
    return 'form-label';
  }
  if (params.headingLevel !== undefined) {
    if (params.inOverlay && params.headingLevel <= 3) return 'dialog-title';
    if (params.inCard && (atom?.inCardHeader || params.headingLevel >= 2)) return 'card-title';
    if (params.headingLevel === 1 && !params.inCard) return 'page-title';
    if (params.headingLevel <= 3 && !params.inCard) return 'section-heading';
    return params.inCard ? 'card-title' : 'section-heading';
  }
  if (params.inCard && atom?.inCardHeader) return 'card-title';
  if (
    (params.inNav || params.inAside) &&
    (atom?.subKind === 'nav-link' || tag === 'A' || tag === 'BUTTON' || ariaRole === 'link' || ariaRole === 'button')
  ) {
    return 'nav-item';
  }
  if (atom?.subKind === 'button' || tag === 'BUTTON' || ariaRole === 'button' || atom?.controlTag === 'button') {
    return params.hasDistinctSurface ? 'button-solid' : 'button-ghost';
  }
  if (params.inListRow) {
    if (
      typeof params.listRowPrimaryFs === 'number' &&
      params.listRowPrimaryFs - params.fontSize >= 1.0
    ) {
      return 'caption-meta';
    }
    if (params.slotIndex !== undefined && params.slotIndex > 0 && (params.fontWeight ?? 400) < 600) {
      return 'caption-meta';
    }
    return 'list-primary';
  }
  if (atom?.subKind === 'nav-link') return 'nav-item';
  if (atom?.subKind === 'pill') return params.hasDistinctSurface ? 'button-solid' : 'button-ghost';
  // Plain non-interactive text inside table cells never falls into `body-prose`.
  if (params.inTableCell || tag === 'TD' || ariaRole === 'cell' || ariaRole === 'gridcell') {
    return 'field-value';
  }
  const len = text.trim().length;
  if ((params.lineCount ?? 1) >= 2 || len >= 30 || tag === 'P' || tag === 'BLOCKQUOTE') {
    return 'body-prose';
  }
  if (tag === 'SMALL' || tag === 'FIGCAPTION' || tag === 'TIME') return 'caption-meta';
  if (params.inCard && (params.fontWeight ?? 400) >= 600 && len <= 60) return 'card-title';
  return len <= 28 ? 'caption-meta' : 'body-prose';
}

export function resolveRegion(el: Element): string {
  const landmark = getComposedClosest(
    el,
    'header, [role="banner"], nav, [role="navigation"], aside, [role="complementary"], footer, [role="contentinfo"], main, [role="main"]',
  );
  if (!landmark) return 'main';
  const role = (landmark.getAttribute('role') ?? '').toLowerCase();
  const tag = landmark.tagName;
  if (tag === 'HEADER' || role === 'banner') return 'header';
  if (tag === 'NAV' || role === 'navigation') return 'nav';
  if (tag === 'ASIDE' || role === 'complementary') return 'sidebar';
  if (tag === 'FOOTER' || role === 'contentinfo') return 'footer';
  return 'main';
}

export function isSelectedElement(el: Element, atom?: VisualAtom): boolean {
  const ariaSelected = el.getAttribute('aria-selected');
  const ariaCurrent = el.getAttribute('aria-current');
  if (ariaSelected === 'true') return true;
  if (ariaCurrent && ariaCurrent !== 'false') return true;
  if (ariaSelected === 'false' || ariaCurrent === 'false') return false;
  if (el.getAttribute('data-state') === 'active') return true;
  return atom?.isActiveElement === true;
}

export function isFootnoteElement(el: Element): boolean {
  if (el.tagName === 'SMALL') return true;
  return Boolean(getComposedClosest(el, 'footer, [role="contentinfo"]'));
}

/**
 * Mirror of `core/typography-roles.ts#promoteSoleMainH2PageTitle` for browser-linked typography
 * extraction. Excludes headings nested inside non-workspace sub-cards (`subCardIndices`).
 */
export function promoteSoleMainH2PageTitleSamples(
  samples: Array<{
    readonly headingLevel?: number;
    readonly role: TypographySemanticRole;
    readonly isDisabled?: boolean;
    readonly fixedOverlayGroupId?: string;
    readonly regionId?: string;
    readonly fontSize: number;
    readonly rect: BoxRect;
  }>,
  subCardIndices: ReadonlySet<number>,
  viewportHeight: number,
): void {
  const mainH2Indices: number[] = [];
  for (let i = 0; i < samples.length; i++) {
    const s = samples[i];
    if (s.isDisabled || s.fixedOverlayGroupId) continue;
    if ((s.regionId ?? 'main') !== 'main') continue;
    if (s.headingLevel === 1) return;
    if (s.headingLevel === 2 && s.role === 'section-heading' && !subCardIndices.has(i)) {
      mainH2Indices.push(i);
    }
  }
  if (mainH2Indices.length === 0) return;
  let maxFs = 0;
  for (const idx of mainH2Indices) {
    if (samples[idx].fontSize > maxFs) maxFs = samples[idx].fontSize;
  }
  if (maxFs < 15) return;
  const topSize = mainH2Indices.filter((idx) => Math.abs(samples[idx].fontSize - maxFs) < 0.5);
  if (topSize.length !== 1) return;
  const winnerIdx = topSize[0];
  const winner = samples[winnerIdx];
  if (winner.rect.top >= viewportHeight * 0.65) return;
  if (mainH2Indices.some((idx) => idx !== winnerIdx && samples[idx].rect.top < winner.rect.top - 4)) {
    return;
  }
  samples[winnerIdx] = { ...winner, role: 'page-title' };
}
