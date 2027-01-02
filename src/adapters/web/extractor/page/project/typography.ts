import type { VisualAtom } from '../../../../../core/types/atom.js';
import type { BoxRect } from '../../../../../core/types/bounds.js';
import type { TypographySample } from '../../../../../core/types/typography.js';
import {
  getComposedClosest,
  getComposedParent,
} from '../../../page-shared/composed.js';
import { round2, toBoxRect } from '../../../page-shared/realm.js';
import {
  MAX_TYPOGRAPHY_CONTAINER_WIDTH,
  MAX_TYPOGRAPHY_LABEL_LEN,
  MAX_TYPOGRAPHY_LINE_HEIGHT,
  MAX_TYPOGRAPHY_LINE_RECTS,
  MAX_TYPOGRAPHY_SAMPLES,
  MAX_TYPOGRAPHY_SELECTOR_LEN,
} from '../../wire/limits.js';
import type { ExtractorContext } from '../context.js';
import { parseStrictAriaHeadingLevel } from '../classify/heading.js';
import type { SampleResult } from '../sample.js';
import type { ResolvedScopeIndex } from '../scopes.js';
import type { VisibilityResult } from '../visibility/cull.js';
import {
  checkMixedFontSizes,
  classifyElementRole,
  classifyScript,
  collectDirectTextNodes,
  DECORATIVE_TAGS,
  GROUP_BOUNDARY_SELECTOR,
  hasOnlyVisuallyHiddenText,
  hasVisiblePaintSurface,
  isFootnoteElement,
  isSecondaryTableCellStackSample,
  isSelectedElement,
  isTextFullyTransparent,
  isUpperAscii,
  measureTextLineBoxes,
  NON_ATOM_TEXT_TAGS,
  parseLineHeightPx,
  parseRgb,
  promoteSoleMainH2PageTitleSamples,
  resolveRegion,
} from './typography-helpers.js';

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
  scopeIndex?: ResolvedScopeIndex,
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
  const subCardSampleIndices = new Set<number>();
  const len = Math.min(visibility.candidateElements.length, atoms.length);
  for (let i = 0; i < len; i++) {
    atomByEl.set(visibility.candidateElements[i].el, atoms[i]);
  }
  const isInsideSubCard = (el: Element): boolean => {
    let cur = getComposedParent(el);
    let hops = 0;
    while (cur && hops < 24) {
      hops++;
      if (ctx.detectedCardSet.has(cur as HTMLElement)) {
        const cardAtom = atomByEl.get(cur);
        if (!cardAtom?.isMainWorkspaceCanvas) return true;
      }
      cur = getComposedParent(cur);
    }
    return false;
  };

  const resolveTypographyGroupContainer = (el: Element): Element | null => {
    let cur = getComposedParent(el);
    let hops = 0;
    while (cur && hops < 32) {
      hops++;
      if (ctx.detectedCardSet.has(cur as HTMLElement)) return cur;
      if (typeof cur.matches === 'function' && cur.matches(GROUP_BOUNDARY_SELECTOR)) return cur;
      cur = getComposedParent(cur);
    }
    return getComposedParent(el);
  };

  const resolveSampleContainerWidth = (el: Element, elRect: BoxRect): number | undefined => {
    let cur = getComposedParent(el);
    let hops = 0;
    while (cur && hops < 16) {
      hops++;
      const tag = cur.tagName;
      if (tag === 'BODY' || tag === 'HTML') return undefined;
      const cs = getStyle(cur);
      if (cs.display === 'inline' || cs.display === 'contents') {
        cur = getComposedParent(cur);
        continue;
      }
      const cr = getRect(cur);
      const cw = round2(cr.width);
      if (!Number.isFinite(cw) || cw <= 0) {
        cur = getComposedParent(cur);
        continue;
      }
      // Skip single-child tight list-item / label wrappers (e.g. `<li><a>Nav</a></li>`) so nav items inherit their container width.
      if (
        (tag === 'LI' || tag === 'LABEL') &&
        cur.children.length <= 1 &&
        cw <= elRect.width + 24
      ) {
        cur = getComposedParent(cur);
        continue;
      }
      return Math.min(cw, MAX_TYPOGRAPHY_CONTAINER_WIDTH);
    }
    return undefined;
  };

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

  const cellBuckets = new Map<
    Element,
    Array<{ readonly index: number; readonly tag: string; readonly demotable: boolean }>
  >();
  const registerCellSample = (
    el: Element,
    index: number,
    tag: string,
    role: TypographySample['role'],
    isInteractiveFormControl: boolean,
  ): void => {
    const cellEl = getComposedClosest(el, 'td, [role="cell"], [role="gridcell"]');
    if (!cellEl) return;
    if (getComposedClosest(el, 'th, [role="columnheader"]')) return;
    const demotable =
      !isInteractiveFormControl && (role === 'field-value' || role === 'list-primary');
    const bucket = cellBuckets.get(cellEl);
    const entry = { index, tag, demotable };
    if (bucket) bucket.push(entry);
    else cellBuckets.set(cellEl, [entry]);
  };

  const listRowMetaCache = new WeakMap<Element, { primaryFs: number; count: number }>();
  const detectListRow = (
    el: Element,
    inTableCell: boolean,
  ): { inListRow: boolean; primaryFs?: number; slotIndex?: number } => {
    // Table cells are stratified independently of row count and handle in-cell vertical stacks
    // via the cell-level post-pass rather than `detectListRow`.
    if (inTableCell) return { inListRow: false };
    const row = getComposedClosest(el, 'li, [role="listitem"], [role="row"]');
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
      if (siblingRows < 2) {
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
    if (info.count < 2 || info.primaryFs <= 0) return { inListRow: false };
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
    const rawPrimarySt = cand.primaryControlEl ? getStyle(cand.primaryControlEl) : undefined;
    const isProxyCombobox =
      atom.controlTag === 'combobox' &&
      rawPrimarySt !== undefined &&
      Number.parseFloat(rawPrimarySt.opacity) < 0.05;
    const textEl = isProxyCombobox ? cand.el : (cand.primaryControlEl ?? cand.el);
    const rawText = (atom.text ?? '').trim();
    if (!rawText && atom.subKind !== 'field') continue;
    const st = getStyle(textEl);
    if (isTextFullyTransparent(st)) continue;
    if (
      textEl.tagName !== 'INPUT' &&
      textEl.tagName !== 'SELECT' &&
      textEl.tagName !== 'TEXTAREA' &&
      hasOnlyVisuallyHiddenText(textEl, getStyle, getRect)
    ) {
      continue;
    }
    const rawFs = atom.fontSizePx ?? Number.parseFloat(st.fontSize);
    const fs = round2(rawFs);
    if (!Number.isFinite(fs) || fs < 0.5 || fs > 512) continue;
    const rect = toBoxRect(getRect(cand.el));
    const visibleClip = isVisibleAndInViewport(cand.el, rect, st);
    if (!visibleClip) continue;

    sampledEls.add(cand.el);
    if (cand.primaryControlEl) sampledEls.add(cand.primaryControlEl);

    const mixed =
      !cand.primaryControlEl &&
      textEl.tagName !== 'INPUT' &&
      textEl.tagName !== 'SELECT' &&
      checkMixedFontSizes(textEl, getStyle);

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

    const rawLineHeight = atom.lineHeightPx ?? parseLineHeightPx(st);
    const roundedLineHeight =
      rawLineHeight !== undefined && Number.isFinite(rawLineHeight) ? round2(rawLineHeight) : undefined;
    const lineHeight =
      roundedLineHeight !== undefined &&
      roundedLineHeight > 0 &&
      roundedLineHeight <= MAX_TYPOGRAPHY_LINE_HEIGHT
        ? roundedLineHeight
        : undefined;
    const fontWeight = atom.fontWeight ?? Number.parseInt(st.fontWeight, 10);
    const headingLevel =
      typeof atom.headingLevel === 'number' && atom.headingLevel >= 1 && atom.headingLevel <= 6
        ? (atom.headingLevel as 1 | 2 | 3 | 4 | 5 | 6)
        : undefined;
    const ariaRole = (
      cand.primaryControlEl?.getAttribute('role') ??
      cand.el.getAttribute('role') ??
      ''
    )
      .trim()
      .toLowerCase();
    const inCard = Boolean(atom.ancestorAtomIds.length > 0 && cand.el.closest('article, [role="article"], [role="region"]'));
    const inOverlay = Boolean(atom.fixedOverlayGroupId);
    const groupEl = resolveTypographyGroupContainer(cand.el);
    const groupContainerId =
      headingLevel !== undefined
        ? (getGroupId(groupEl) ?? atom.directParentId)
        : (atom.controlGroupId ??
          atom.navGroupId ??
          getGroupId(groupEl) ??
          atom.formId ??
          atom.siblingContainerId ??
          atom.directParentId);
    const labelText = truncate(rawText || atom.label || cand.el.tagName.toLowerCase(), MAX_TYPOGRAPHY_LABEL_LEN);
    const hasSurface =
      atom.hasDistinctSurface === true ||
      (atom.hasDistinctSurface !== false &&
        (textEl.tagName === 'BUTTON' || ariaRole === 'button' || atom.subKind === 'button') &&
        hasVisiblePaintSurface(cand.el, getStyle(cand.el), getStyle));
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
      inTableCell: Boolean(
        atom.inTableCell ||
          getComposedClosest(cand.el, 'td, th, [role="cell"], [role="gridcell"], [role="columnheader"]'),
      ),
      inListRow: false,
      headingLevel,
      hasDistinctSurface: hasSurface,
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

    const containerWidth = resolveSampleContainerWidth(cand.el, rect);
    const scopeTokens = atom.scopeTokens ?? scopeIndex?.getScopeTokensForElement(cand.el);
    const sampleIdx = typographySamples.length;
    if (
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
        regionId: headingLevel !== undefined ? resolveRegion(cand.el) : atom.regionId,
        ...(scopeTokens && scopeTokens.length > 0 ? { scopeTokens } : {}),
        ...(atom.fixedOverlayGroupId ? { fixedOverlayGroupId: atom.fixedOverlayGroupId } : {}),
        ...(groupContainerId ? { groupContainerId: truncate(groupContainerId, 256) } : {}),
        ...(containerWidth !== undefined ? { containerWidth } : {}),
        role,
        script: classifyScript(labelText),
        ...(hasSurface || atom.hasDistinctSurface !== undefined ? { hasDistinctSurface: hasSurface } : {}),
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
      })
    ) {
      const isFormField =
        atom.subKind === 'field' ||
        textEl.tagName === 'INPUT' ||
        textEl.tagName === 'SELECT' ||
        textEl.tagName === 'TEXTAREA';
      if (headingLevel === 2 && isInsideSubCard(cand.el)) subCardSampleIndices.add(sampleIdx);
      registerCellSample(cand.el, sampleIdx, textEl.tagName, role, isFormField);
    }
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
    const { rawText, nodes: directTextNodes, truncated: directTruncated } = collectDirectTextNodes(el);
    if (!rawText) continue;
    // Skip if ancestor is a decorative tag
    if (getComposedClosest(el, 'code, kbd, pre, samp, svg, [aria-hidden="true"]')) continue;
    const st = getStyle(el);
    if (isTextFullyTransparent(st)) continue;
    if (hasOnlyVisuallyHiddenText(el, getStyle, getRect)) continue;
    const fs = round2(Number.parseFloat(st.fontSize));
    if (!Number.isFinite(fs) || fs < 0.5 || fs > 512) continue;
    const rect = toBoxRect(getRect(el));
    const visibleClip = isVisibleAndInViewport(el, rect, st);
    if (!visibleClip) continue;

    const mixed = directTruncated || checkMixedFontSizes(el, getStyle);
    const lineBoxes = measureTextLineBoxes(el, visibleClip, directTextNodes);
    const rawLineHeight = parseLineHeightPx(st);
    const lineHeight =
      rawLineHeight !== undefined &&
      rawLineHeight > 0 &&
      rawLineHeight <= MAX_TYPOGRAPHY_LINE_HEIGHT
        ? round2(rawLineHeight)
        : undefined;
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
    const inTableHeader =
      tag === 'TH' ||
      ariaRole === 'columnheader' ||
      Boolean(getComposedClosest(el, 'th, [role="columnheader"]'));
    const inTableCell =
      inTableHeader ||
      tag === 'TD' ||
      ariaRole === 'cell' ||
      ariaRole === 'gridcell' ||
      Boolean(getComposedClosest(el, 'td, [role="cell"], [role="gridcell"]'));
    const listInfo = detectListRow(el, inTableCell);
    const groupEl = resolveTypographyGroupContainer(el);
    const groupContainerId = getGroupId(groupEl);
    const labelText = truncate(rawText, MAX_TYPOGRAPHY_LABEL_LEN);
    const hasSurface =
      (tag === 'BUTTON' || ariaRole === 'button' || ariaRole === 'tab') &&
      hasVisiblePaintSurface(el, st, getStyle);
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
      inTableCell,
      inListRow: listInfo.inListRow,
      listRowPrimaryFs: listInfo.primaryFs,
      slotIndex: listInfo.slotIndex,
      headingLevel,
      hasDistinctSurface: hasSurface,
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

    const containerWidth = resolveSampleContainerWidth(el, rect);
    const scopeTokens = scopeIndex?.getScopeTokensForElement(el);
    const sampleIdx = typographySamples.length;
    if (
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
        ...(scopeTokens && scopeTokens.length > 0 ? { scopeTokens } : {}),
        ...(overlayEl ? { fixedOverlayGroupId: visibility.getFixedOverlayGroupId(overlayEl) } : {}),
        ...(groupContainerId ? { groupContainerId } : {}),
        ...(containerWidth !== undefined ? { containerWidth } : {}),
        role,
        ...(listInfo.slotIndex !== undefined ? { slotIndex: listInfo.slotIndex } : {}),
        script: classifyScript(labelText),
        ...(hasSurface ? { hasDistinctSurface: true } : {}),
        ...(isSelected ? { isSelected: true } : {}),
        ...(isFootnoteElement(el) ? { isFootnote: true } : {}),
        ...(headingLevel !== undefined ? { headingLevel } : {}),
        ...(isEyebrow ? { isEyebrowCandidate: true } : {}),
        ...(mixed ? { ambiguousMixedStyle: true, skipReason: 'mixed-font-sizes' } : {}),
      })
    ) {
      const isFormField = tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA';
      if (headingLevel === 2 && isInsideSubCard(el)) subCardSampleIndices.add(sampleIdx);
      registerCellSample(el, sampleIdx, tag, role, isFormField);
    }
  }

  // O(S) post-pass: demote subordinate vertical stack lines inside data cells to `caption-meta`
  for (const entries of cellBuckets.values()) {
    if (entries.length < 2) continue;
    entries.sort((a, b) => {
      const sa = typographySamples[a.index];
      const sb = typographySamples[b.index];
      return sa.rect.top - sb.rect.top || sa.rect.left - sb.rect.left;
    });
    const topSample = typographySamples[entries[0].index];
    // Pick the primary anchor from the top visual row (largest fontSize, breaking ties by fontWeight).
    let primarySample = topSample;
    for (let k = 1; k < entries.length; k++) {
      const cand = typographySamples[entries[k].index];
      const isBelowTop =
        cand.rect.top >= topSample.rect.bottom - 4 ||
        cand.rect.midY - topSample.rect.midY >=
          Math.min(topSample.rect.height, cand.rect.height) * 0.6;
      if (isBelowTop) break;
      if (
        cand.fontSize > primarySample.fontSize ||
        (cand.fontSize === primarySample.fontSize &&
          (cand.fontWeight ?? 400) > (primarySample.fontWeight ?? 400))
      ) {
        primarySample = cand;
      }
    }
    for (let k = 1; k < entries.length; k++) {
      const entry = entries[k];
      if (!entry.demotable) continue;
      const cand = typographySamples[entry.index];
      if (
        isSecondaryTableCellStackSample(primarySample, {
          rect: cand.rect,
          fontSize: cand.fontSize,
          fontWeight: cand.fontWeight,
          textColorRgb: cand.textColorRgb,
          tag: entry.tag,
        })
      ) {
        typographySamples[entry.index] = { ...cand, role: 'caption-meta' };
      }
    }
  }

  promoteSoleMainH2PageTitleSamples(typographySamples, subCardSampleIndices, vh);

  return { typographySamples, typographyTruncated };
}
