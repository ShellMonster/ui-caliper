import type {
  ActionBarLogicalSlot,
  ActionBarPhysicalSlot,
  ContainerArchetype,
  ExtractedActionBarFact,
  ExtractedFormLabelFact,
} from '../../../../../core/advisories/types.js';
import type { LayoutDirection } from '../../../../../core/types/base.js';
import {
  cssContrast,
  parseCssRgba,
  resolveEffectiveOpaqueBg,
  rgbColorDist,
} from '../../../page-shared/paint.js';
import type { ElementReadCache } from '../../../page-shared/rect-style.js';
import {
  getSafeDocument,
  getViewportSize,
  isElementInViewport,
  isInertOrAriaHidden,
  safeElementMatches,
  WIRE_CAP_FORM_PAIRS,
} from './bounds.js';

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export function isVisibleBox(rect: DOMRect, style: CSSStyleDeclaration): boolean {
  if (style.display === 'none' || style.visibility === 'hidden') return false;
  const op = Number.parseFloat(style.opacity);
  if (Number.isFinite(op) && op < 0.05) return false;
  return rect.width > 1 && rect.height > 1;
}

export function isSrOnlyBox(rect: DOMRect, style: CSSStyleDeclaration): boolean {
  return (
    (rect.width <= 2 && rect.height <= 2) ||
    (style.position === 'absolute' && style.overflow === 'hidden' && rect.width <= 4)
  );
}

function isEditableField(el: Element): boolean {
  if (safeElementMatches(el, ':disabled')) return false;
  if (el.hasAttribute('readonly') || el.hasAttribute('disabled')) return false;
  if (el.getAttribute('aria-readonly') === 'true') return false;
  if (el.getAttribute('aria-disabled') === 'true') return false;
  return true;
}

function isDisabledControl(el: Element): boolean {
  // `:disabled` natively handles `<fieldset disabled>` descendants (and the first `<legend>` exception).
  if (safeElementMatches(el, ':disabled')) return true;
  if (typeof el.hasAttribute === 'function' && el.hasAttribute('disabled')) return true;
  if (typeof el.getAttribute === 'function' && el.getAttribute('aria-disabled') === 'true') {
    return true;
  }
  return false;
}

function hasFourVisibleBorders(style: CSSStyleDeclaration): boolean {
  const edges = [
    [style.borderTopWidth, style.borderTopStyle, style.borderTopColor],
    [style.borderRightWidth, style.borderRightStyle, style.borderRightColor],
    [style.borderBottomWidth, style.borderBottomStyle, style.borderBottomColor],
    [style.borderLeftWidth, style.borderLeftStyle, style.borderLeftColor],
  ];
  return edges.every(([w, s, c]) => {
    const px = Number.parseFloat(w) || 0;
    const rgba = parseCssRgba(c);
    return px >= 0.5 && s !== 'none' && s !== 'hidden' && (!rgba || rgba[3] >= 0.15);
  });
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

function toLogicalSlot(physical: ActionBarPhysicalSlot, dir: LayoutDirection): ActionBarLogicalSlot {
  if (
    physical === 'unknown' ||
    physical === 'footer-between' ||
    physical === 'footer-center' ||
    physical === 'footer-stretch' ||
    physical === 'sticky-footer-center' ||
    physical === 'sticky-footer-stretch' ||
    physical === 'header-center' ||
    physical === 'header-stretch' ||
    physical === 'inline-form-center' ||
    physical === 'inline-form-stretch'
  ) {
    return physical;
  }
  const rtl = dir === 'rtl';
  switch (physical) {
    case 'footer-right':
      return rtl ? 'footer-start' : 'footer-end';
    case 'footer-left':
      return rtl ? 'footer-end' : 'footer-start';
    case 'sticky-footer-right':
      return rtl ? 'sticky-footer-start' : 'sticky-footer-end';
    case 'sticky-footer-left':
      return rtl ? 'sticky-footer-end' : 'sticky-footer-start';
    case 'header-right':
      return rtl ? 'header-start' : 'header-end';
    case 'header-left':
      return rtl ? 'header-end' : 'header-start';
    case 'inline-form-right':
      return rtl ? 'inline-form-start' : 'inline-form-end';
    case 'inline-form-left':
      return rtl ? 'inline-form-end' : 'inline-form-start';
  }
}

const FIELD_SEL =
  'input:not([type="hidden"]):not([type="submit"]):not([type="button"]), select, textarea, [role="combobox"], [role="spinbutton"]';
const TABLE_SEL = 'table, [role="table"], [role="grid"]';
const BTN_SEL = 'button, [role="button"], input[type="submit"], input[type="button"]';

export function extractActionBarsFromContainer(
  container: Element,
  containerKind: 'drawer' | 'modal' | 'page-form',
  boundedDescendants: readonly Element[],
  cache: ElementReadCache,
  getSelector: (el: Element) => string,
): ExtractedActionBarFact | null {
  // Never cast consensus votes from inert or aria-hidden containers/subtrees!
  if (isInertOrAriaHidden(container)) return null;

  const { vw, vh } = getViewportSize(container);
  const cRect = cache.getRect(container);
  const cStyle = cache.getStyle(container);
  if (!isVisibleBox(cRect, cStyle) || cRect.width < 180 || cRect.height < 80) return null;
  if (!isElementInViewport(cRect, vw, vh, 0.25)) return null;

  const dir: LayoutDirection = cStyle.direction === 'rtl' ? 'rtl' : 'ltr';

  const allFields: { el: Element; rect: DOMRect; editable: boolean }[] = [];
  const tables: Element[] = [];
  const rawButtons: { el: Element; rect: DOMRect; style: CSSStyleDeclaration; disabled: boolean }[] = [];

  for (const el of boundedDescendants) {
    if (el === container) continue;
    if (isInertOrAriaHidden(el)) continue;
    if (safeElementMatches(el, FIELD_SEL)) {
      const r = cache.getRect(el);
      const s = cache.getStyle(el);
      if (isVisibleBox(r, s)) {
        allFields.push({ el, rect: r, editable: isEditableField(el) });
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
        rawButtons.push({ el, rect: r, style: s, disabled: isDisabledControl(el) });
      }
    }
  }

  if (rawButtons.length === 0) return null;

  // O(n log n) sorted sweep row grouping
  rawButtons.sort((a, b) => a.rect.top - b.rect.top || a.rect.left - b.rect.left);
  const rows: (typeof rawButtons)[] = [];
  for (const item of rawButtons) {
    const tail = rows.length > 0 ? rows[rows.length - 1] : undefined;
    if (tail) {
      const ref = tail[0].rect;
      const overlap = Math.min(ref.bottom, item.rect.bottom) - Math.max(ref.top, item.rect.top);
      const minH = Math.min(ref.height, item.rect.height);
      if (overlap >= minH * 0.6 && Math.abs(ref.height - item.rect.height) <= 8) {
        tail.push(item);
        continue;
      }
    }
    rows.push([item]);
  }

  let maxFieldBottom = -Infinity;
  let editableFieldCount = 0;
  for (const f of allFields) {
    if (f.rect.bottom > maxFieldBottom) maxFieldBottom = f.rect.bottom;
    if (f.editable) editableFieldCount++;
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
      return { row, left, right, top, bottom, inHeader, belowFields, visibleInViewport };
    })
    .filter((r) => r.visibleInViewport && (r.belowFields || r.inHeader));

  if (candidateRows.length === 0) return null;

  candidateRows.sort((a, b) => {
    const aMulti = a.row.length >= 2 ? 1 : 0;
    const bMulti = b.row.length >= 2 ? 1 : 0;
    if (aMulti !== bMulti) return bMulti - aMulti;
    if (a.belowFields !== b.belowFields) return a.belowFields ? -1 : 1;
    return b.bottom - a.bottom;
  });

  const chosen = candidateRows[0];
  const clusterW = chosen.right - chosen.left;

  let hasStickyFooterAncestor = false;
  let hasFooterDivider = false;
  let anc: Element | null = chosen.row[0].el.parentElement;
  let hops = 0;
  while (anc && anc !== container && hops < 5) {
    const as = cache.getStyle(anc);
    const ar = cache.getRect(anc);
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
      as.borderTopStyle !== 'none'
    ) {
      hasFooterDivider = true;
    }
    anc = anc.parentElement;
    hops++;
  }

  let zone: 'header' | 'sticky-footer' | 'footer' | 'inline-form';
  const distToBottom = cRect.bottom - chosen.bottom;
  const distAfterFields = maxFieldBottom === -Infinity ? 0 : chosen.top - maxFieldBottom;

  if (chosen.inHeader && !chosen.belowFields) {
    zone = 'header';
  } else if (hasStickyFooterAncestor) {
    zone = 'sticky-footer';
  } else if (
    hasFooterDivider ||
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
    if (tables.length >= 1) archetype = 'picker-drawer';
    else if (editableFieldCount >= 1) archetype = 'drawer-form';
    else archetype = 'detail-drawer';
  } else if (containerKind === 'modal') {
    if (
      role === 'alertdialog' ||
      (editableFieldCount === 0 && tables.length === 0 && cRect.width <= 580 && cRect.height <= 360)
    ) {
      archetype = 'modal-confirm';
    } else if (editableFieldCount >= 1) {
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
    logicalSlot: toLogicalSlot(physicalSlot, dir),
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
      if (!ctrl) continue;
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
      if (/[:：]\s*$/.test(text)) colonCount++;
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
