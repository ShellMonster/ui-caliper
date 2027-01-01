import type { VisualAtom } from '../../../../../core/types/atom.js';
import type { BoxRect } from '../../../../../core/types/bounds.js';
import type {
  TextScriptKind,
  TypographySample,
  TypographySemanticRole,
} from '../../../../../core/types/typography.js';
import {
  getComposedClosest,
  getComposedParent,
} from '../../../page-shared/composed.js';
import { parseCssRgba } from '../../../page-shared/paint.js';
import { round2, toBoxRect } from '../../../page-shared/realm.js';
import {
  MAX_TYPOGRAPHY_LABEL_LEN,
  MAX_TYPOGRAPHY_LINE_RECTS,
  MAX_TYPOGRAPHY_SAMPLES,
  MAX_TYPOGRAPHY_SELECTOR_LEN,
} from '../../wire/limits.js';
import type { ExtractorContext } from '../context.js';
import { parseStrictAriaHeadingLevel } from '../classify/heading.js';
import type { SampleResult } from '../sample.js';
import type { VisibilityResult } from '../visibility/cull.js';

const CJK_RE =
  /[\u2E80-\u2EFF\u3000-\u303F\u3040-\u30FF\u31F0-\u31FF\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF\uAC00-\uD7AF]/;
const LATIN_LETTER_RE = /[A-Za-z\u00C0-\u024F]/;
const UPPERCASE_ASCII_RE = /^[A-Z0-9\s·•/:+-]+$/;
const PUNCT_ONLY_RE = /^[\p{P}\p{S}\s]+$/u;
const DECORATIVE_TAGS = new Set([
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
const NON_ATOM_TEXT_TAGS = new Set([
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
const GROUP_CONTAINER_SELECTOR =
  'nav, [role="navigation"], [role="tablist"], [role="toolbar"], [role="menu"], [role="listbox"], form, ul, ol, tbody, thead, table, [role="list"], [role="rowgroup"]';

function classifyScript(text: string): TextScriptKind {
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

function isUpperAscii(text: string): boolean {
  const t = text.trim();
  return t.length > 0 && /[A-Z]/.test(t) && UPPERCASE_ASCII_RE.test(t);
}

function isPunctOnly(text: string): boolean {
  const t = text.trim();
  return t.length === 0 || PUNCT_ONLY_RE.test(t);
}

function parseLineHeightPx(st: CSSStyleDeclaration): number | undefined {
  const raw = st.lineHeight;
  if (!raw || raw === 'normal') return undefined;
  const n = Number.parseFloat(raw);
  if (!Number.isFinite(n) || n <= 0 || n > 1024) return undefined;
  return round2(n);
}

function parseRgb(st: CSSStyleDeclaration): readonly [number, number, number] | undefined {
  const fill = (st as CSSStyleDeclaration & { webkitTextFillColor?: string }).webkitTextFillColor;
  const rgba = parseCssRgba(fill && fill !== st.color ? fill : st.color);
  if (!rgba || rgba[3] < 0.99) return undefined;
  return [rgba[0], rgba[1], rgba[2]];
}

function collectDirectTextNodes(el: Element): { readonly rawText: string; readonly nodes: readonly Text[] } {
  const nodes: Text[] = [];
  let raw = '';
  for (let node = el.firstChild; node; node = node.nextSibling) {
    if (node.nodeType === 3) {
      const val = node.nodeValue ?? '';
      if (val.trim().length > 0) {
        if (nodes.length < 8) nodes.push(node as Text);
        if (raw.length < MAX_TYPOGRAPHY_LABEL_LEN) raw += val;
      }
    }
  }
  return { rawText: raw.replace(/\s+/g, ' ').trim(), nodes };
}

function hasNonWhitespaceDirectText(el: Element): boolean {
  for (let node = el.firstChild; node; node = node.nextSibling) {
    if (node.nodeType === 3 && (node.nodeValue ?? '').trim().length > 0) {
      return true;
    }
  }
  return false;
}

function checkMixedFontSizes(
  el: Element,
  baseFontSize: number,
  getStyle: (e: Element) => CSSStyleDeclaration,
): boolean {
  if (!el.firstElementChild) return false;
  let seen = 0;
  let cur: Element | null = el.firstElementChild;
  while (cur && seen < 12) {
    seen++;
    if (!DECORATIVE_TAGS.has(cur.tagName)) {
      const cs = getStyle(cur);
      if (cs.display !== 'none' && cs.visibility !== 'hidden') {
        const hasText = hasNonWhitespaceDirectText(cur);
        if (hasText) {
          const cfs = Number.parseFloat(cs.fontSize);
          if (Number.isFinite(cfs) && cfs > 0 && Math.abs(cfs - baseFontSize) > 0.5) {
            return true;
          }
        }
      }
    }
    cur = cur.nextElementSibling;
  }
  return false;
}

function measureTextLineBoxes(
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

function classifyElementRole(params: {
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
  const len = text.trim().length;
  if ((params.lineCount ?? 1) >= 2 || len >= 30 || tag === 'P' || tag === 'BLOCKQUOTE') {
    return 'body-prose';
  }
  if (tag === 'SMALL' || tag === 'FIGCAPTION' || tag === 'TIME') return 'caption-meta';
  if (params.inCard && (params.fontWeight ?? 400) >= 600 && len <= 60) return 'card-title';
  return len <= 28 ? 'caption-meta' : 'body-prose';
}

function resolveRegion(el: Element): string {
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

function isSelectedElement(el: Element, atom?: VisualAtom): boolean {
  if (el.getAttribute('aria-selected') === 'true') return true;
  const current = el.getAttribute('aria-current');
  if (current && current !== 'false') return true;
  if (el.getAttribute('data-state') === 'active') return true;
  return atom?.isActiveElement === true;
}

function isFootnoteElement(el: Element): boolean {
  if (el.tagName === 'SMALL') return true;
  return Boolean(getComposedClosest(el, 'footer, [role="contentinfo"]'));
}

export interface TypographyCollectResult {
  readonly typographySamples: TypographySample[];
  readonly typographyTruncated: boolean;
}

/**
 * Collects bounded sidecar `TypographySample[]` from the already-walked `sample.signalNodes`
 * and projected `VisualAtom[]` in the same extraction pass (zero extra DOM TreeWalker).
 */
export function collectTypographySamples(
  ctx: ExtractorContext,
  sample: SampleResult,
  visibility: VisibilityResult,
  atoms: readonly VisualAtom[],
): TypographyCollectResult {
  const { getRect, getStyle, clipVisibleBox, vw, vh } = ctx;
  const typographySamples: TypographySample[] = [];
  let typographyTruncated = false;

  const fastSiblingCounts = new WeakMap<Node, Map<string, number>>();
  const fastSiblingPos = new WeakMap<Element, number>();
  for (let i = 0; i < sample.signalNodes.length; i++) {
    const node = sample.signalNodes[i];
    const p = node.parentNode;
    if (!p) continue;
    let m = fastSiblingCounts.get(p);
    if (!m) {
      m = new Map<string, number>();
      fastSiblingCounts.set(p, m);
    }
    const tag = node.tagName.toLowerCase();
    const pos = (m.get(tag) ?? 0) + 1;
    m.set(tag, pos);
    fastSiblingPos.set(node, pos);
  }
  const buildFastSelector = (el: Element): string => {
    const testId = el.getAttribute('data-testid');
    if (testId) return `[data-testid="${testId.replace(/"/g, '\\"')}"]`;
    const id = el.getAttribute('id');
    if (id && /^[A-Za-z_][A-Za-z0-9_-]*$/.test(id)) return `#${id}`;
    const parts: string[] = [];
    let cur: Element | null = el;
    let hops = 0;
    while (cur && hops < 4) {
      hops++;
      const cId = cur.getAttribute('id');
      if (cId && /^[A-Za-z_][A-Za-z0-9_-]*$/.test(cId)) {
        parts.unshift(`#${cId}`);
        break;
      }
      const tag = cur.tagName.toLowerCase();
      if (tag === 'body' || tag === 'html') {
        parts.unshift(tag);
        break;
      }
      const pos = fastSiblingPos.get(cur);
      parts.unshift(pos !== undefined ? `${tag}:nth-of-type(${pos})` : tag);
      cur = cur.parentElement;
    }
    return parts.join(' > ');
  };

  const groupIds = new WeakMap<Element, string>();
  let nextGroupSeq = 0;
  const getGroupId = (el: Element | null): string | undefined => {
    if (!el) return undefined;
    let id = groupIds.get(el);
    if (!id) {
      nextGroupSeq++;
      id = `TG-${nextGroupSeq}`;
      groupIds.set(el, id);
    }
    return id;
  };

  const atomByEl = new WeakMap<Element, VisualAtom>();
  const sampledEls = new WeakSet<Element>();
  const len = Math.min(visibility.candidateElements.length, atoms.length);
  for (let i = 0; i < len; i++) {
    atomByEl.set(visibility.candidateElements[i].el, atoms[i]);
  }

  const pushSample = (s: TypographySample): boolean => {
    if (typographySamples.length >= MAX_TYPOGRAPHY_SAMPLES) {
      typographyTruncated = true;
      return false;
    }
    typographySamples.push(s);
    return true;
  };

  const truncate = (str: string, maxLen: number): string =>
    str.length > maxLen ? str.slice(0, maxLen) : str;

  const isVisibleAndInViewport = (el: HTMLElement, rect: BoxRect, st: CSSStyleDeclaration): BoxRect | null => {
    if (rect.width < 1 || rect.height < 1) return null;
    if (st.display === 'none' || st.visibility === 'hidden' || Number.parseFloat(st.opacity) < 0.05) {
      return null;
    }
    if (rect.right <= 0 || rect.left >= vw || rect.bottom <= 0 || rect.top >= vh) {
      return null;
    }
    const clipped = clipVisibleBox(el, true);
    if (clipped === false) return null;
    if (typeof clipped !== 'boolean') {
      if (clipped.width < 1 || clipped.height < 1) return null;
      return clipped;
    }
    return rect;
  };

  const listRowMetaCache = new WeakMap<Element, { primaryFs: number; count: number }>();
  const detectListRow = (el: Element): { inListRow: boolean; primaryFs?: number; slotIndex?: number } => {
    const row = getComposedClosest(el, 'li, tr, [role="listitem"], [role="row"]');
    if (!row || !row.parentElement) return { inListRow: false };
    const parent = row.parentElement;
    let info = listRowMetaCache.get(parent);
    if (!info) {
      let siblingRows = 0;
      let child = parent.firstElementChild;
      while (child && siblingRows < 4) {
        siblingRows++;
        child = child.nextElementSibling;
      }
      if (siblingRows < 3) {
        info = { primaryFs: -1, count: siblingRows };
      } else {
        let maxFs = 0;
        let p = row.firstElementChild;
        let scanned = 0;
        while (p && scanned < 8) {
          scanned++;
          const ps = getStyle(p);
          if (ps.display !== 'none' && ps.visibility !== 'hidden') {
            const fs = Number.parseFloat(ps.fontSize);
            if (Number.isFinite(fs) && fs > maxFs) maxFs = fs;
          }
          p = p.nextElementSibling;
        }
        info = { primaryFs: maxFs > 0 ? maxFs : Number.parseFloat(getStyle(row).fontSize), count: siblingRows };
      }
      listRowMetaCache.set(parent, info);
    }
    if (info.count < 3 || info.primaryFs <= 0) return { inListRow: false };
    let slotIndex = 0;
    let prev = el.previousElementSibling;
    while (prev && slotIndex < 8) {
      slotIndex++;
      prev = prev.previousElementSibling;
    }
    return { inListRow: true, primaryFs: info.primaryFs, slotIndex };
  };

  // Pass 1: text-bearing projected atoms
  for (let i = 0; i < len && !typographyTruncated; i++) {
    const cand = visibility.candidateElements[i];
    const atom = atoms[i];
    if (atom.kind === 'card' || atom.kind === 'table') continue;
    const textEl = cand.primaryControlEl ?? cand.el;
    const rawText = (atom.text ?? '').trim();
    if (!rawText && atom.subKind !== 'field') continue;
    const st = getStyle(textEl);
    const fs = atom.fontSizePx ?? Number.parseFloat(st.fontSize);
    if (!Number.isFinite(fs) || fs <= 0 || fs > 512) continue;
    const rect = toBoxRect(getRect(cand.el));
    const visibleClip = isVisibleAndInViewport(cand.el, rect, st);
    if (!visibleClip) continue;

    sampledEls.add(cand.el);
    if (cand.primaryControlEl) sampledEls.add(cand.primaryControlEl);

    const mixed =
      !cand.primaryControlEl &&
      textEl.tagName !== 'INPUT' &&
      textEl.tagName !== 'SELECT' &&
      checkMixedFontSizes(textEl, fs, getStyle);

    const lineBoxes =
      atom.textLineRects && atom.textLineRects.length > 0
        ? {
            lineRects: atom.textLineRects.slice(0, MAX_TYPOGRAPHY_LINE_RECTS),
            lineCount: atom.textLineRects.length,
            firstLineBaseline: atom.textLineRects[0].bottom,
          }
        : textEl.tagName === 'INPUT' || textEl.tagName === 'SELECT'
          ? { lineCount: 1 }
          : measureTextLineBoxes(textEl, visibleClip);

    const lineHeight = atom.lineHeightPx ?? parseLineHeightPx(st);
    const fontWeight = atom.fontWeight ?? Number.parseInt(st.fontWeight, 10);
    const headingLevel =
      typeof atom.headingLevel === 'number' && atom.headingLevel >= 1 && atom.headingLevel <= 6
        ? (atom.headingLevel as 1 | 2 | 3 | 4 | 5 | 6)
        : undefined;
    const ariaRole = (cand.el.getAttribute('role') ?? '').trim().toLowerCase();
    const inCard = Boolean(atom.ancestorAtomIds.length > 0 && cand.el.closest('article, [role="article"], [role="region"]'));
    const inOverlay = Boolean(atom.fixedOverlayGroupId);
    const groupEl = getComposedClosest(cand.el, GROUP_CONTAINER_SELECTOR) ?? getComposedParent(cand.el);
    const groupContainerId =
      atom.controlGroupId ??
      atom.navGroupId ??
      atom.formId ??
      atom.siblingContainerId ??
      atom.directParentId ??
      getGroupId(groupEl);
    const labelText = truncate(rawText || atom.label || cand.el.tagName.toLowerCase(), MAX_TYPOGRAPHY_LABEL_LEN);
    const role = classifyElementRole({
      tag: textEl.tagName,
      ariaRole,
      text: labelText,
      lineCount: lineBoxes.lineCount ?? atom.wrappedLineCount,
      fontSize: fs,
      fontWeight: Number.isFinite(fontWeight) ? fontWeight : undefined,
      atom,
      inNav: Boolean(atom.inNavContainer),
      inAside: Boolean(atom.inAsideContainer),
      inCard,
      inOverlay,
      inTableHeader: cand.el.tagName === 'TH' || ariaRole === 'columnheader',
      inListRow: false,
      headingLevel,
      hasDistinctSurface: atom.hasDistinctSurface,
      isBrandLogo: atom.isBrandLogo,
      isRatingBadge: atom.isRatingBadge,
      isGraphicControl: atom.isGraphicControl,
      ambiguousMixedStyle: mixed,
    });
    const textColorRgb = atom.textColorRgb ?? parseRgb(st);
    const isSelected = isSelectedElement(cand.el, atom);
    const isEyebrow =
      headingLevel !== undefined &&
      labelText.length <= 24 &&
      (lineBoxes.lineCount ?? 1) === 1 &&
      (isUpperAscii(labelText) || atom.isPillCandidate === true);

    pushSample({
      sampleId: `TS-${typographySamples.length + 1}`,
      atomId: atom.id,
      source: 'css-computed',
      unit: 'px',
      fontSize: round2(fs),
      ...(Number.isFinite(fontWeight) && fontWeight >= 100 && fontWeight <= 1000
        ? { fontWeight }
        : {}),
      ...(lineHeight !== undefined ? { lineHeight } : {}),
      ...(textColorRgb ? { textColorRgb } : {}),
      ...(lineBoxes.lineCount !== undefined ? { lineCount: lineBoxes.lineCount } : {}),
      ...(lineBoxes.firstLineBaseline !== undefined
        ? { firstLineBaseline: lineBoxes.firstLineBaseline }
        : {}),
      ...(lineBoxes.lineRects && lineBoxes.lineRects.length > 0
        ? { lineRects: lineBoxes.lineRects }
        : {}),
      rect,
      ...(atom.visualRect ? { visualRect: atom.visualRect } : {}),
      ...(visibleClip !== rect ? { visibleRect: visibleClip } : {}),
      selector: truncate(atom.selector, MAX_TYPOGRAPHY_SELECTOR_LEN),
      label: labelText,
      regionId: atom.regionId,
      ...(atom.fixedOverlayGroupId ? { fixedOverlayGroupId: atom.fixedOverlayGroupId } : {}),
      ...(groupContainerId ? { groupContainerId: truncate(groupContainerId, 256) } : {}),
      role,
      script: classifyScript(labelText),
      ...(atom.hasDistinctSurface !== undefined ? { hasDistinctSurface: atom.hasDistinctSurface } : {}),
      ...(isSelected ? { isSelected: true } : {}),
      ...(atom.isPlaceholder ? { isPlaceholder: true } : {}),
      ...(atom.isDisabled ? { isDisabled: true } : {}),
      ...(isFootnoteElement(cand.el) ? { isFootnote: true } : {}),
      ...(headingLevel !== undefined ? { headingLevel } : {}),
      ...(isEyebrow ? { isEyebrowCandidate: true } : {}),
      ...(mixed ? { ambiguousMixedStyle: true, skipReason: 'mixed-font-sizes' } : {}),
      ...(atom.iconTextHint?.icon.height !== undefined
        ? { leadingIconHeight: round2(atom.iconTextHint.icon.height) }
        : {}),
    });
  }

  // Pass 2: non-atom visible single-style text nodes (<p>, <h4>..<h6>, <th>, <li>, captions, etc.)
  for (let i = 0; i < sample.signalNodes.length && !typographyTruncated; i++) {
    const el = sample.signalNodes[i];
    if (sampledEls.has(el)) continue;
    const tag = el.tagName;
    if (!NON_ATOM_TEXT_TAGS.has(tag)) continue;
    if (DECORATIVE_TAGS.has(tag)) continue;
    // Skip if inside a button/link/label atom already captured (prevents duplicate samples & O(N^2) buildSelector reads)
    if (atomByEl.has(el)) continue;
    const parentInteractive = getComposedClosest(el, 'a, button, label');
    if (
      parentInteractive &&
      parentInteractive !== el &&
      (tag === 'SPAN' || sampledEls.has(parentInteractive) || atomByEl.has(parentInteractive))
    ) {
      continue;
    }
    const { rawText, nodes: directTextNodes } = collectDirectTextNodes(el);
    if (!rawText) continue;
    // Skip if ancestor is a decorative tag
    if (getComposedClosest(el, 'code, kbd, pre, samp, svg, [aria-hidden="true"]')) continue;
    const st = getStyle(el);
    const fs = Number.parseFloat(st.fontSize);
    if (!Number.isFinite(fs) || fs <= 0 || fs > 512) continue;
    const rect = toBoxRect(getRect(el));
    const visibleClip = isVisibleAndInViewport(el, rect, st);
    if (!visibleClip) continue;

    const mixed = checkMixedFontSizes(el, fs, getStyle);
    const lineBoxes = measureTextLineBoxes(el, visibleClip, directTextNodes);
    const lineHeight = parseLineHeightPx(st);
    const fontWeight = Number.parseInt(st.fontWeight, 10);
    const ariaRole = (el.getAttribute('role') ?? '').trim().toLowerCase();
    const hMatch = /^H([1-6])$/.exec(tag);
    const headingLevel = hMatch
      ? (Number(hMatch[1]) as 1 | 2 | 3 | 4 | 5 | 6)
      : ariaRole === 'heading'
        ? (parseStrictAriaHeadingLevel(el) as 1 | 2 | 3 | 4 | 5 | 6 | undefined)
        : undefined;
    const inNav = Boolean(getComposedClosest(el, 'nav, [role="navigation"], [role="toolbar"]'));
    const inAside = Boolean(getComposedClosest(el, 'aside, [role="complementary"]'));
    const inCard = Boolean(getComposedClosest(el, 'article, [role="article"]'));
    const overlayEl = getComposedClosest(el, '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]');
    const inOverlay = Boolean(overlayEl);
    const inTableHeader = tag === 'TH' || ariaRole === 'columnheader';
    const listInfo = detectListRow(el);
    const groupEl = getComposedClosest(el, GROUP_CONTAINER_SELECTOR) ?? getComposedParent(el);
    const groupContainerId = getGroupId(groupEl);
    const labelText = truncate(rawText, MAX_TYPOGRAPHY_LABEL_LEN);
    const role = classifyElementRole({
      tag,
      ariaRole,
      text: labelText,
      lineCount: lineBoxes.lineCount,
      fontSize: fs,
      fontWeight: Number.isFinite(fontWeight) ? fontWeight : undefined,
      inNav,
      inAside,
      inCard,
      inOverlay,
      inTableHeader,
      inListRow: listInfo.inListRow,
      listRowPrimaryFs: listInfo.primaryFs,
      slotIndex: listInfo.slotIndex,
      headingLevel,
      hasDistinctSurface: false,
      ambiguousMixedStyle: mixed,
    });
    if (role === 'excluded-decorative' && !mixed) continue;

    sampledEls.add(el);
    const textColorRgb = parseRgb(st);
    const isSelected = isSelectedElement(el);
    const isEyebrow =
      headingLevel !== undefined &&
      labelText.length <= 24 &&
      (lineBoxes.lineCount ?? 1) === 1 &&
      isUpperAscii(labelText);

    pushSample({
      sampleId: `TS-${typographySamples.length + 1}`,
      source: 'css-computed',
      unit: 'px',
      fontSize: round2(fs),
      ...(Number.isFinite(fontWeight) && fontWeight >= 100 && fontWeight <= 1000
        ? { fontWeight }
        : {}),
      ...(lineHeight !== undefined ? { lineHeight } : {}),
      ...(textColorRgb ? { textColorRgb } : {}),
      ...(lineBoxes.lineCount !== undefined ? { lineCount: lineBoxes.lineCount } : {}),
      ...(lineBoxes.firstLineBaseline !== undefined
        ? { firstLineBaseline: lineBoxes.firstLineBaseline }
        : {}),
      ...(lineBoxes.lineRects && lineBoxes.lineRects.length > 0
        ? { lineRects: lineBoxes.lineRects }
        : {}),
      rect,
      ...(visibleClip !== rect ? { visibleRect: visibleClip } : {}),
      selector: truncate(buildFastSelector(el), MAX_TYPOGRAPHY_SELECTOR_LEN),
      label: labelText,
      regionId: resolveRegion(el),
      ...(overlayEl ? { fixedOverlayGroupId: visibility.getFixedOverlayGroupId(overlayEl) } : {}),
      ...(groupContainerId ? { groupContainerId } : {}),
      role,
      ...(listInfo.slotIndex !== undefined ? { slotIndex: listInfo.slotIndex } : {}),
      script: classifyScript(labelText),
      ...(isSelected ? { isSelected: true } : {}),
      ...(isFootnoteElement(el) ? { isFootnote: true } : {}),
      ...(headingLevel !== undefined ? { headingLevel } : {}),
      ...(isEyebrow ? { isEyebrowCandidate: true } : {}),
      ...(mixed ? { ambiguousMixedStyle: true, skipReason: 'mixed-font-sizes' } : {}),
    });
  }

  return { typographySamples, typographyTruncated };
}
