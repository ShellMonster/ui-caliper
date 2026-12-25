import type {
  ActionBarPhysicalSlot,
  ContainerArchetype,
  ExtractedActionBarFact,
  ExtractedFormLabelFact,
} from '../../../../../core/advisories/types.js';
import type { LayoutDirection } from '../../../../../core/types/base.js';
import {
  cssContrast,
  hasFourVisibleBorders,
  parseCssRgba,
  resolveEffectiveOpaqueBg,
  rgbColorDist,
} from '../../../page-shared/paint.js';
import { round2 } from '../../../page-shared/realm.js';
import type { ElementReadCache } from '../../../page-shared/rect-style.js';
import { isDisabledControl, isVisibleBox } from '../../../page-shared/state.js';
import {
  getSafeDocument,
  getViewportSize,
  isElementInViewport,
  isInertOrAriaHidden,
  safeElementMatches,
  WIRE_CAP_FORM_PAIRS,
} from './bounds.js';

export { isVisibleBox };

export function isSrOnlyBox(rect: DOMRect, style: CSSStyleDeclaration): boolean {
  return (
    (rect.width <= 2 && rect.height <= 2) ||
    (style.position === 'absolute' && style.overflow === 'hidden' && rect.width <= 4)
  );
}

function isEditableField(el: Element): boolean {
  if (isDisabledControl(el)) return false;
  if (el.getAttribute('aria-readonly') === 'true') return false;
  // Non-searchable custom dropdowns (e.g. `<input role="combobox" readonly>`) use HTML `readonly`
  // only to block free-text typing while remaining editable selectors.
  const role = (el.getAttribute('role') ?? '').toLowerCase();
  if (el.hasAttribute('readonly') && role !== 'combobox') return false;
  return true;
}

function isRadioOrCheckboxControl(el: Element | null): boolean {
  if (!el) return false;
  const tag = (el.tagName || '').toUpperCase();
  if (tag === 'INPUT') {
    const t = (el.getAttribute('type') ?? 'text').toLowerCase();
    return t === 'radio' || t === 'checkbox';
  }
  const role = (el.getAttribute('role') ?? '').toLowerCase();
  return role === 'radio' || role === 'checkbox';
}

function isVisibleFieldControl(
  el: Element,
  rect: DOMRect,
  style: CSSStyleDeclaration,
  cache: ElementReadCache,
): { readonly visible: boolean; readonly rect: DOMRect } {
  if (isVisibleBox(rect, style)) return { visible: true, rect };
  if (style.display === 'none' || style.visibility === 'hidden') {
    return { visible: false, rect };
  }
  const role = (el.getAttribute('role') ?? '').toLowerCase();
  const isSkinnedControl = role === 'combobox' || isRadioOrCheckboxControl(el);
  if (isSkinnedControl && el.parentElement) {
    const pr = cache.getRect(el.parentElement);
    const ps = cache.getStyle(el.parentElement);
    if (isVisibleBox(pr, ps)) {
      return { visible: true, rect: rect.width > 1 && rect.height > 1 ? rect : pr };
    }
  }
  return { visible: false, rect };
}

function isClippingOverflowValue(v: string | undefined): boolean {
  return v === 'auto' || v === 'scroll' || v === 'hidden' || v === 'clip';
}

function effectiveFieldVisibleBottom(
  el: Element,
  rect: DOMRect,
  container: Element,
  cRect: DOMRect,
  cache: ElementReadCache,
): number {
  let clipBottom = cRect.bottom;
  let cur: Element | null = el.parentElement;
  let hops = 0;
  while (cur && cur !== container && hops < 32) {
    const cs = cache.getStyle(cur);
    if (isClippingOverflowValue(cs.overflowY)) {
      const cr = cache.getRect(cur);
      if (cr.bottom < clipBottom) clipBottom = cr.bottom;
    }
    cur = cur.parentElement;
    hops++;
  }
  if (rect.top >= clipBottom - 1) return -Infinity;
  return Math.min(rect.bottom, clipBottom);
}

/**
 * Intersects a candidate button rect against all clipping/scrolling ancestors inside
 * `container` (plus viewport bounds) and records its nearest vertical scroll container
 * so scrolled-out invisible body buttons are dropped and visible body buttons are never
 * merged into a sibling footer action row.
 */
function resolveVisibleButtonPlacement(
  el: Element,
  rect: DOMRect,
  container: Element,
  cRect: DOMRect,
  vw: number,
  vh: number,
  cache: ElementReadCache,
): { readonly visibleRect: DOMRect; readonly scrollBodyAncestor: Element | null } | null {
  let clipL = Math.max(0, cRect.left);
  let clipT = Math.max(0, cRect.top);
  let clipR = Math.min(vw, cRect.right);
  let clipB = Math.min(vh, cRect.bottom);
  let scrollBodyAncestor: Element | null = null;
  let cur: Element | null = el.parentElement;
  let hops = 0;
  while (cur && cur !== container && hops < 32) {
    const cs = cache.getStyle(cur);
    const clipsX = isClippingOverflowValue(cs.overflowX);
    const clipsY = isClippingOverflowValue(cs.overflowY);
    if (!scrollBodyAncestor && (cs.overflowY === 'auto' || cs.overflowY === 'scroll')) {
      scrollBodyAncestor = cur;
    }
    if (clipsX || clipsY) {
      const cr = cache.getRect(cur);
      if (clipsX) {
        if (cr.left > clipL) clipL = cr.left;
        if (cr.right < clipR) clipR = cr.right;
      }
      if (clipsY) {
        if (cr.top > clipT) clipT = cr.top;
        if (cr.bottom < clipB) clipB = cr.bottom;
      }
    }
    cur = cur.parentElement;
    hops++;
  }
  const visL = Math.max(rect.left, clipL);
  const visT = Math.max(rect.top, clipT);
  const visR = Math.min(rect.right, clipR);
  const visB = Math.min(rect.bottom, clipB);
  const visW = visR - visL;
  const visH = visB - visT;
  const fullArea = rect.width * rect.height;
  if (
    visW < Math.min(16, rect.width * 0.5) ||
    visH < Math.min(10, rect.height * 0.5) ||
    fullArea <= 0 ||
    (visW * visH) / fullArea < 0.5
  ) {
    return null;
  }
  const visibleRect = {
    left: visL,
    top: visT,
    right: visR,
    bottom: visB,
    width: visW,
    height: visH,
    x: visL,
    y: visT,
    toJSON() {
      return this;
    },
  } as DOMRect;
  return { visibleRect, scrollBodyAncestor };
}

function parseCssPseudoText(raw: string | undefined): string {
  if (!raw) return '';
  let s = raw.trim();
  if (!s || s === 'none' || s === 'normal' || s === '""' || s === "''") return '';
  s = s.replace(/\s*\/\s*(?:"(?:\\.|[^"])*"|'(?:\\.|[^'])*')\s*$/, '').trim();
  const parts: string[] = [];
  const re = /"((?:\\.|[^"])*)"|'((?:\\.|[^'])*)'/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(s)) !== null) {
    parts.push((m[1] ?? m[2] ?? '').replace(/\\(.)/g, '$1'));
  }
  return parts.join('').trim();
}

function compositeOverBg(
  fg: [number, number, number, number],
  bg: [number, number, number],
): [number, number, number] {
  const a = fg[3];
  return [
    Math.round(fg[0] * a + bg[0] * (1 - a)),
    Math.round(fg[1] * a + bg[1] * (1 - a)),
    Math.round(fg[2] * a + bg[2] * (1 - a)),
  ];
}

function buttonVisualTier(
  btn: Element,
  style: CSSStyleDeclaration,
  getStyle: (el: Element) => CSSStyleDeclaration,
): { readonly tier: number; readonly isNativeSubmit: boolean; readonly textChroma: number; readonly fontWeight: number } {
  const parentBg = resolveEffectiveOpaqueBg(btn.parentElement, getStyle);
  const bgRgba = parseCssRgba(style.backgroundColor) ?? [0, 0, 0, 0];
  const comp = compositeOverBg(bgRgba, parentBg);
  const fillContrast = cssContrast(comp, parentBg);
  const fillDist = rgbColorDist(comp, parentBg);
  const fillSpread = Math.max(comp[0], comp[1], comp[2]) - Math.min(comp[0], comp[1], comp[2]);
  const hasGradient = /gradient\(/i.test(style.backgroundImage || '');
  const bordered = hasFourVisibleBorders(style);

  let tier = 0;
  if (hasGradient || fillContrast >= 1.8 || (fillDist >= 48 && fillSpread >= 36)) {
    tier = 3;
  } else if (fillContrast >= 1.12 || (fillDist >= 18 && !bordered)) {
    tier = 2;
  } else if (bordered) {
    tier = 1;
  }

  const isNativeSubmit =
    (btn.tagName || '').toUpperCase() === 'BUTTON' &&
    (btn.getAttribute('type') ?? '').toLowerCase() === 'submit';
  const fgRgba = parseCssRgba(style.color) ?? [0, 0, 0, 1];
  const textChroma = Math.max(fgRgba[0], fgRgba[1], fgRgba[2]) - Math.min(fgRgba[0], fgRgba[1], fgRgba[2]);
  const fontWeight = Number.parseInt(style.fontWeight, 10) || 400;

  return { tier, isNativeSubmit, textChroma, fontWeight };
}

/** Wire-level action bar fact: `logicalSlot` is derived canonically on Node via `physicalToLogicalActionBarSlot`. */
export type ExtractedActionBarWireFact = Omit<ExtractedActionBarFact, 'logicalSlot'> & {
  readonly logicalSlot?: ExtractedActionBarFact['logicalSlot'];
};

const FIELD_SEL =
  'input:not([type="hidden"]):not([type="submit"]):not([type="button"]), select, textarea, [role="combobox"], [role="spinbutton"], [role="switch"], [role="textbox"], [role="searchbox"], [role="slider"], [role="checkbox"], [role="radio"]';
const TABLE_SEL = 'table, [role="table"], [role="grid"]';
const BTN_SEL =
  'button:not([role="switch"]):not([role="combobox"]):not([role="checkbox"]):not([role="radio"]), [role="button"], input[type="submit"], input[type="button"]';

export function extractActionBarsFromContainer(
  container: Element,
  containerKind: 'drawer' | 'modal' | 'page-form',
  boundedDescendants: readonly Element[],
  cache: ElementReadCache,
  getSelector: (el: Element) => string,
): ExtractedActionBarWireFact | null {
  // Never cast consensus votes from inert or aria-hidden containers/subtrees!
  if (isInertOrAriaHidden(container)) return null;

  const { vw, vh } = getViewportSize(container);
  const cRect = cache.getRect(container);
  const cStyle = cache.getStyle(container);
  if (!isVisibleBox(cRect, cStyle) || cRect.width < 180 || cRect.height < 80) return null;
  if (!isElementInViewport(cRect, vw, vh, 0.25)) return null;

  const dir: LayoutDirection = cStyle.direction === 'rtl' ? 'rtl' : 'ltr';

  const allFields: {
    el: Element;
    rect: DOMRect;
    editable: boolean;
    isTableSelection: boolean;
    isSearch: boolean;
  }[] = [];
  const tables: Element[] = [];
  const rawButtons: {
    el: Element;
    rect: DOMRect;
    style: CSSStyleDeclaration;
    disabled: boolean;
    scrollBodyAncestor: Element | null;
  }[] = [];

  for (const el of boundedDescendants) {
    if (el === container) continue;
    if (isInertOrAriaHidden(el)) continue;
    if (safeElementMatches(el, FIELD_SEL)) {
      const r = cache.getRect(el);
      const s = cache.getStyle(el);
      const vis = isVisibleFieldControl(el, r, s, cache);
      if (vis.visible) {
        const isTableSelection =
          isRadioOrCheckboxControl(el) &&
          typeof el.closest === 'function' &&
          el.closest('table, [role="table"], [role="grid"], [role="listbox"], [role="tree"]') !== null;
        const tag = (el.tagName || '').toUpperCase();
        const type = (el.getAttribute('type') ?? '').toLowerCase();
        const elRole = (el.getAttribute('role') ?? '').toLowerCase();
        const isSearch = (tag === 'INPUT' && type === 'search') || elRole === 'searchbox';
        allFields.push({
          el,
          rect: vis.rect,
          editable: isEditableField(el),
          isTableSelection,
          isSearch,
        });
      }
      continue;
    }
    if (safeElementMatches(el, TABLE_SEL)) {
      const r = cache.getRect(el);
      const s = cache.getStyle(el);
      if (isVisibleBox(r, s)) tables.push(el);
      continue;
    }
    if (safeElementMatches(el, BTN_SEL)) {
      const r = cache.getRect(el);
      const s = cache.getStyle(el);
      if (!isVisibleBox(r, s)) continue;
      if (typeof el.closest === 'function' && el.closest('td, th, [role="cell"], [role="gridcell"], [role="tablist"]')) {
        continue;
      }
      const text = (el.textContent ?? '').trim();
      const isTinyCornerClose =
        r.width <= 40 &&
        r.height <= 40 &&
        (text.length === 0 || text === '×' || text === '✕' || text === 'X') &&
        r.top <= cRect.top + 64;
      if (isTinyCornerClose) continue;
      if (r.width >= 32 && r.height >= 18) {
        const placement = resolveVisibleButtonPlacement(el, r, container, cRect, vw, vh, cache);
        if (!placement) continue;
        rawButtons.push({
          el,
          rect: placement.visibleRect,
          style: s,
          disabled: isDisabledControl(el),
          scrollBodyAncestor: placement.scrollBodyAncestor,
        });
      }
    }
  }

  if (rawButtons.length === 0) return null;

  // O(n log n) sorted sweep row grouping, strictly isolating scrolling-body buttons from
  // separate sibling footer containers so cross-container buttons never merge into one row.
  rawButtons.sort((a, b) => a.rect.top - b.rect.top || a.rect.left - b.rect.left);
  const rows: (typeof rawButtons)[] = [];
  for (const item of rawButtons) {
    let matchedRow: typeof rawButtons | undefined;
    for (let ri = rows.length - 1; ri >= 0; ri--) {
      const candidate = rows[ri];
      const ref = candidate[0].rect;
      if (item.rect.top > ref.bottom) break;
      if (candidate[0].scrollBodyAncestor !== item.scrollBodyAncestor) continue;
      const overlap = Math.min(ref.bottom, item.rect.bottom) - Math.max(ref.top, item.rect.top);
      const minH = Math.min(ref.height, item.rect.height);
      if (overlap >= minH * 0.6 && Math.abs(ref.height - item.rect.height) <= 8) {
        matchedRow = candidate;
        break;
      }
    }
    if (matchedRow) {
      matchedRow.push(item);
    } else {
      rows.push([item]);
    }
  }

  let maxFieldBottom = -Infinity;
  let editableFormFieldCount = 0;
  let editableNonSearchFieldCount = 0;
  let tableSelectionCount = 0;
  const firstTableTop =
    tables.length > 0 ? Math.min(...tables.map((t) => cache.getRect(t).top)) : Infinity;
  let hasPickerDisqualifyingControl = false;
  let allEditableNonSearchAboveTable = true;
  for (const f of allFields) {
    const effBottom = effectiveFieldVisibleBottom(f.el, f.rect, container, cRect, cache);
    if (effBottom > maxFieldBottom) maxFieldBottom = effBottom;
    if (f.isTableSelection) {
      tableSelectionCount++;
      continue;
    }
    if (f.editable) {
      editableFormFieldCount++;
      if (!f.isSearch) {
        editableNonSearchFieldCount++;
        const tag = (f.el.tagName || '').toUpperCase();
        const role = (f.el.getAttribute('role') ?? '').toLowerCase();
        if (
          tag === 'TEXTAREA' ||
          role === 'switch' ||
          isRadioOrCheckboxControl(f.el)
        ) {
          hasPickerDisqualifyingControl = true;
        }
        if (f.rect.bottom > firstTableTop + 12) {
          allEditableNonSearchAboveTable = false;
        }
      }
    }
  }

  const candidateRows = rows
    .filter((row) => row.length >= 1 && row.length <= 4)
    // Require at least ONE enabled interactive button (all-disabled bars do not cast votes!)
    .filter((row) => row.some((b) => !b.disabled))
    .map((row) => {
      row.sort((a, b) => a.rect.left - b.rect.left);
      const left = row[0].rect.left;
      const right = row[row.length - 1].rect.right;
      const top = Math.min(...row.map((b) => b.rect.top));
      const bottom = Math.max(...row.map((b) => b.rect.bottom));
      const unionRect = {
        left,
        top,
        right,
        bottom,
        width: right - left,
        height: bottom - top,
      } as DOMRect;
      const inHeader = bottom <= cRect.top + Math.min(96, cRect.height * 0.22);
      const belowFields = maxFieldBottom === -Infinity || top >= maxFieldBottom - 4;
      const visibleInViewport = isElementInViewport(unionRect, vw, vh, 0.5);

      let hasStickyFooterAncestor = false;
      let hasFooterDivider = false;
      let insideScrollBody = false;
      let footerSiblingCandidate: Element | null = null;
      let anc: Element | null = row[0].el.parentElement;
      let hops = 0;
      while (anc && anc !== container && hops < 5) {
        const as = cache.getStyle(anc);
        const ar = cache.getRect(anc);
        if (as.overflowY === 'auto' || as.overflowY === 'scroll') {
          insideScrollBody = true;
        }
        if (
          (as.position === 'sticky' || as.position === 'fixed') &&
          ar.width >= cRect.width * 0.7 &&
          cRect.bottom - ar.bottom <= 24
        ) {
          hasStickyFooterAncestor = true;
        }
        if (
          ar.width >= cRect.width * 0.78 &&
          (Number.parseFloat(as.borderTopWidth) || 0) >= 0.5 &&
          as.borderTopStyle !== 'none' &&
          cRect.bottom - bottom <= 64
        ) {
          hasFooterDivider = true;
        }
        if (
          !footerSiblingCandidate &&
          !insideScrollBody &&
          ar.width >= cRect.width * 0.7 &&
          cRect.bottom - bottom <= 56 &&
          ar.height <= 120 &&
          ar.top >= cRect.top + cRect.height * 0.5
        ) {
          footerSiblingCandidate = anc;
        }
        anc = anc.parentElement;
        hops++;
      }
      const inNonScrollingFooterSibling =
        footerSiblingCandidate !== null &&
        !insideScrollBody &&
        allFields.every(
          (f) =>
            typeof footerSiblingCandidate!.contains !== 'function' ||
            !footerSiblingCandidate!.contains(f.el),
        );
      const isDedicatedFooter =
        hasStickyFooterAncestor || hasFooterDivider || inNonScrollingFooterSibling;

      return {
        row,
        left,
        right,
        top,
        bottom,
        inHeader,
        belowFields,
        visibleInViewport,
        hasStickyFooterAncestor,
        hasFooterDivider,
        inNonScrollingFooterSibling,
        isDedicatedFooter,
      };
    })
    .filter((r) => r.visibleInViewport && (r.belowFields || r.inHeader || r.isDedicatedFooter));

  if (candidateRows.length === 0) return null;

  candidateRows.sort((a, b) => {
    const aMulti = a.row.length >= 2 ? 1 : 0;
    const bMulti = b.row.length >= 2 ? 1 : 0;
    if (aMulti !== bMulti) return bMulti - aMulti;
    const aFooterish = a.isDedicatedFooter || a.belowFields ? 1 : 0;
    const bFooterish = b.isDedicatedFooter || b.belowFields ? 1 : 0;
    if (aFooterish !== bFooterish) return bFooterish - aFooterish;
    return b.bottom - a.bottom;
  });

  const chosen = candidateRows[0];
  const clusterW = chosen.right - chosen.left;

  let zone: 'header' | 'sticky-footer' | 'footer' | 'inline-form';
  const distToBottom = cRect.bottom - chosen.bottom;
  const distAfterFields = maxFieldBottom === -Infinity ? 0 : chosen.top - maxFieldBottom;

  if (chosen.inHeader && !chosen.belowFields && !chosen.isDedicatedFooter) {
    zone = 'header';
  } else if (chosen.hasStickyFooterAncestor) {
    zone = 'sticky-footer';
  } else if (
    chosen.hasFooterDivider ||
    chosen.inNonScrollingFooterSibling ||
    (distToBottom <= 44 && (maxFieldBottom === -Infinity || distAfterFields >= 60 || cRect.height <= 460))
  ) {
    zone = 'footer';
  } else if (maxFieldBottom !== -Infinity && distAfterFields >= 0 && distAfterFields <= 64 && distToBottom > 48) {
    zone = 'inline-form';
  } else if (chosen.inHeader) {
    zone = 'header';
  } else {
    zone = 'footer';
  }

  const dLeft = chosen.left - cRect.left;
  const dRight = cRect.right - chosen.right;
  const edgeTol = Math.max(48, cRect.width * 0.12);
  const centerTol = Math.max(24, cRect.width * 0.08);
  let maxInternalGap = 0;
  let minInternalGap = Infinity;
  for (let i = 1; i < chosen.row.length; i++) {
    const g = chosen.row[i].rect.left - chosen.row[i - 1].rect.right;
    if (g > maxInternalGap) maxInternalGap = g;
    if (g < minInternalGap) minInternalGap = g;
  }

  const isSplitBetween =
    chosen.row.length >= 2 &&
    maxInternalGap >= Math.max(64, cRect.width * 0.25) &&
    dLeft <= edgeTol &&
    dRight <= edgeTol;

  // 50/50 full-width side-by-side buttons filling the container content band -> `*-stretch`, NOT `footer-left`!
  const cPadL = Number.parseFloat(cStyle.paddingLeft) || 0;
  const cPadR = Number.parseFloat(cStyle.paddingRight) || 0;
  const innerWidth = Math.max(1, cRect.width - cPadL - cPadR);
  const isFullWidthStretch =
    !isSplitBetween &&
    (clusterW >= innerWidth * 0.85 || (dLeft <= edgeTol && dRight <= edgeTol && clusterW >= cRect.width * 0.72));

  const isCentered =
    !isFullWidthStretch &&
    Math.abs(dLeft - dRight) <= centerTol &&
    dLeft > 24 &&
    dRight > 24;

  const slotForZone = (align: 'left' | 'center' | 'right' | 'stretch'): ActionBarPhysicalSlot => {
    if (zone === 'header') return `header-${align}`;
    if (zone === 'sticky-footer') return `sticky-footer-${align}`;
    if (zone === 'inline-form') return `inline-form-${align}`;
    return `footer-${align}`;
  };

  let physicalSlot: ActionBarPhysicalSlot = 'unknown';
  if (isSplitBetween && (zone === 'footer' || zone === 'sticky-footer')) {
    physicalSlot = 'footer-between';
  } else if (isFullWidthStretch) {
    physicalSlot = slotForZone('stretch');
  } else if (isCentered) {
    physicalSlot = slotForZone('center');
  } else if (dRight <= edgeTol && dLeft >= dRight + 24) {
    physicalSlot = slotForZone('right');
  } else if (dLeft <= edgeTol && dRight >= dLeft + 24) {
    physicalSlot = slotForZone('left');
  } else if (clusterW > 0) {
    physicalSlot = slotForZone(dRight < dLeft ? 'right' : 'left');
  }

  let primaryPhysicalSide: ExtractedActionBarFact['primaryPhysicalSide'] = 'indistinguishable';
  if (chosen.row.length >= 2) {
    const scored = chosen.row.map((item, idx) => ({
      idx,
      ...buttonVisualTier(item.el, item.style, cache.getStyle),
    }));
    const maxTier = Math.max(...scored.map((s) => s.tier));
    let winners = scored.filter((s) => s.tier === maxTier);
    if (winners.length > 1) {
      const submits = winners.filter((s) => s.isNativeSubmit);
      if (submits.length === 1) winners = submits;
      else if (maxTier === 0) {
        const maxChroma = Math.max(...winners.map((w) => w.textChroma));
        const chromaticWinners = winners.filter((w) => maxChroma - w.textChroma < 20);
        if (chromaticWinners.length === 1) winners = chromaticWinners;
        else {
          const maxFw = Math.max(...winners.map((w) => w.fontWeight));
          const boldWinners = winners.filter((w) => w.fontWeight === maxFw);
          if (boldWinners.length === 1) winners = boldWinners;
        }
      }
    }
    if (winners.length === 1) {
      const wIdx = winners[0].idx;
      if (wIdx === 0) primaryPhysicalSide = 'left';
      else if (wIdx === chosen.row.length - 1) primaryPhysicalSide = 'right';
      else primaryPhysicalSide = 'middle';
    } else if (maxTier >= 2 && winners.length > 1) {
      primaryPhysicalSide = 'multi-or-none';
    }
  }

  const primaryLogicalSide: ExtractedActionBarFact['primaryLogicalSide'] =
    primaryPhysicalSide === 'left'
      ? dir === 'rtl' ? 'end' : 'start'
      : primaryPhysicalSide === 'right'
        ? dir === 'rtl' ? 'start' : 'end'
        : primaryPhysicalSide;

  let archetype: ContainerArchetype = 'unknown';
  const role = (container.getAttribute('role') ?? '').toLowerCase();
  if (containerKind === 'drawer') {
    const isFilterBarAboveSelectionTable =
      tables.length >= 1 &&
      tableSelectionCount >= 1 &&
      !hasPickerDisqualifyingControl &&
      allEditableNonSearchAboveTable &&
      editableNonSearchFieldCount <= 3;
    if (
      tables.length >= 1 &&
      (editableNonSearchFieldCount === 0 || isFilterBarAboveSelectionTable)
    ) {
      archetype = 'picker-drawer';
    } else if (editableFormFieldCount >= 1) {
      archetype = 'drawer-form';
    } else {
      archetype = 'detail-drawer';
    }
  } else if (containerKind === 'modal') {
    if (role === 'alertdialog') {
      archetype = 'modal-confirm';
    } else if (editableFormFieldCount >= 1) {
      archetype = 'modal-form';
    } else {
      archetype = 'modal-confirm';
    }
  } else {
    archetype = 'page-form-footer';
  }

  return {
    containerId: getSelector(container),
    containerKind,
    archetype,
    direction: dir,
    physicalSlot,
    primaryPhysicalSide,
    primaryLogicalSide,
    ...(chosen.row.length >= 2 && Number.isFinite(minInternalGap) ? { gapPx: round2(minInternalGap) } : {}),
    ...(isSplitBetween ? { isSplitBetween: true } : {}),
    buttonCount: chosen.row.length,
    atomIds: chosen.row.map((b) => getSelector(b.el)),
  };
}

export function collectFormLabelGroups(
  forms: readonly Element[],
  descendantsByForm: ReadonlyMap<Element, readonly Element[]>,
  cache: ElementReadCache,
  getSelector: (el: Element) => string,
): { readonly groups: ExtractedFormLabelFact[]; readonly truncated: boolean } {
  const out: ExtractedFormLabelFact[] = [];
  let truncated = false;

  if (forms.length > 16) truncated = true;
  for (const form of forms.slice(0, 16)) {
    if (isInertOrAriaHidden(form)) continue;
    const doc = getSafeDocument(form);
    const formDir: LayoutDirection = cache.getStyle(form).direction === 'rtl' ? 'rtl' : 'ltr';
    const members = descendantsByForm.get(form) ?? [];
    const labels = members.filter((el) => {
      if ((el.tagName || '').toUpperCase() !== 'LABEL') return false;
      // Exclude option-wrapper <label> elements wrapping radio or checkbox controls
      if (
        typeof el.querySelector === 'function' &&
        el.querySelector('input[type="radio"], input[type="checkbox"], [role="radio"], [role="checkbox"]')
      ) {
        return false;
      }
      const r = cache.getRect(el);
      const s = cache.getStyle(el);
      return isVisibleBox(r, s) && !isSrOnlyBox(r, s);
    });
    if (labels.length < 2) continue;

    let horizontalCount = 0;
    let verticalCount = 0;
    let colonCount = 0;
    let logicalEndAlignedCount = 0;
    let logicalStartAlignedCount = 0;
    const widths: number[] = [];
    const atomIds: string[] = [];
    let countedPairs = 0;

    for (const label of labels) {
      if (countedPairs >= WIRE_CAP_FORM_PAIRS) {
        truncated = true;
        break;
      }
      const lr = cache.getRect(label);
      const ls = cache.getStyle(label);
      const labelDir: LayoutDirection =
        ls.direction === 'rtl' ? 'rtl' : ls.direction === 'ltr' ? 'ltr' : formDir;
      const isRtl = labelDir === 'rtl';
      const text = (label.textContent ?? '').trim();
      if (!text) continue;

      const forId = label.getAttribute('for');
      const ctrl =
        (forId && doc && typeof doc.getElementById === 'function' ? doc.getElementById(forId) : null) ??
        (typeof label.querySelector === 'function' ? label.querySelector('input, select, textarea') : null) ??
        label.nextElementSibling?.querySelector?.('input, select, textarea') ??
        label.nextElementSibling;
      if (!ctrl || isRadioOrCheckboxControl(ctrl)) continue;
      const cr = cache.getRect(ctrl);
      if (cr.width <= 0 || cr.height <= 0) continue;

      let matched = false;
      if (cr.top >= lr.bottom - 2 && cr.top - lr.bottom <= 24) {
        verticalCount++;
        matched = true;
      } else if (Math.abs(lr.top + lr.height / 2 - (cr.top + cr.height / 2)) <= 16) {
        horizontalCount++;
        matched = true;
        const align = ls.textAlign;
        if (align === 'end' || (!isRtl && align === 'right') || (isRtl && align === 'left')) {
          logicalEndAlignedCount++;
        } else if (align === 'start' || (!isRtl && align === 'left') || (isRtl && align === 'right')) {
          logicalStartAlignedCount++;
        }
      }
      if (!matched) continue;

      countedPairs++;
      let hasColon = /[:：]\s*$/.test(text);
      if (!hasColon) {
        const afterStyle = cache.getStyle(label, '::after');
        const afterOp = Number.parseFloat(afterStyle.opacity);
        if (
          afterStyle.display !== 'none' &&
          afterStyle.visibility !== 'hidden' &&
          (!Number.isFinite(afterOp) || afterOp >= 0.05) &&
          /[:：]\s*$/.test(parseCssPseudoText(afterStyle.content))
        ) {
          hasColon = true;
        }
      }
      if (hasColon) colonCount++;
      widths.push(lr.width);
      if (atomIds.length < 12) atomIds.push(getSelector(label));
    }

    const total = horizontalCount + verticalCount;
    if (total < 2) continue;

    let layout: ExtractedFormLabelFact['layout'] = 'unknown';
    if (verticalCount / total >= 0.8) {
      layout = 'vertical-top';
    } else if (horizontalCount / total >= 0.8) {
      const widthSpread = widths.length >= 2 ? Math.max(...widths) - Math.min(...widths) : 0;
      if (logicalEndAlignedCount >= Math.ceil(horizontalCount * 0.8)) {
        layout = 'horizontal-end';
      } else if (logicalStartAlignedCount >= Math.ceil(horizontalCount * 0.8)) {
        layout = widthSpread >= 12 || formDir === 'rtl' ? 'horizontal-start' : 'horizontal-neutral';
      } else if (widthSpread < 12) {
        layout = 'horizontal-neutral';
      } else {
        layout = 'horizontal-start';
      }
    } else {
      layout = 'mixed';
    }

    out.push({
      containerId: getSelector(form),
      layout,
      colonRatio: round2(colonCount / countedPairs),
      pairCount: Math.min(total, WIRE_CAP_FORM_PAIRS),
      atomIds,
    });
  }
  return { groups: out, truncated };
}
