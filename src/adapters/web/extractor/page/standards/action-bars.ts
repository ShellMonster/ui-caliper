import type {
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
import { buildSelector } from '../../../page-shared/selectors.js';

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
    tier = 3; // solid-primary
  } else if (fillContrast >= 1.12 || (fillDist >= 18 && !bordered)) {
    tier = 2; // tinted-tonal
  } else if (bordered) {
    tier = 1; // outlined-secondary
  }

  const isNativeSubmit =
    btn.tagName === 'BUTTON' &&
    (btn.getAttribute('type') ?? '').toLowerCase() === 'submit';
  const fgRgba = parseCssRgba(style.color) ?? [0, 0, 0, 1];
  const textChroma = Math.max(fgRgba[0], fgRgba[1], fgRgba[2]) - Math.min(fgRgba[0], fgRgba[1], fgRgba[2]);
  const fontWeight = Number.parseInt(style.fontWeight, 10) || 400;

  return { tier, isNativeSubmit, textChroma, fontWeight };
}

function toLogicalSlot(physical: ActionBarPhysicalSlot, dir: LayoutDirection): string {
  if (physical === 'unknown' || physical === 'footer-between') return physical;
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

export function extractActionBarsFromContainer(
  container: Element,
  containerKind: 'drawer' | 'modal' | 'page-form',
  cache: ElementReadCache,
): ExtractedActionBarFact | null {
  const cRect = cache.getRect(container);
  const cStyle = cache.getStyle(container);
  if (!isVisibleBox(cRect, cStyle) || cRect.width < 180 || cRect.height < 80) return null;

  const dir: LayoutDirection = cStyle.direction === 'rtl' ? 'rtl' : 'ltr';
  const fields = Array.from(
    container.querySelectorAll(
      'input:not([type="hidden"]):not([type="submit"]):not([type="button"]), select, textarea, [role="combobox"], [role="spinbutton"]',
    ),
  ).filter((el) => isVisibleBox(cache.getRect(el), cache.getStyle(el)));
  const tables = Array.from(container.querySelectorAll('table, [role="table"], [role="grid"]')).filter(
    (el) => isVisibleBox(cache.getRect(el), cache.getStyle(el)),
  );

  const rawButtons = Array.from(
    container.querySelectorAll('button, [role="button"], input[type="submit"], input[type="button"]'),
  ).filter((el) => {
    const r = cache.getRect(el);
    const s = cache.getStyle(el);
    if (!isVisibleBox(r, s)) return false;
    if (el.closest('td, th, [role="cell"], [role="gridcell"], [role="tablist"]')) return false;
    const text = (el.textContent ?? '').trim();
    const isTinyCornerClose =
      r.width <= 40 &&
      r.height <= 40 &&
      (text.length === 0 || text === '×' || text === '✕' || text === 'X') &&
      r.top <= cRect.top + 64;
    if (isTinyCornerClose) return false;
    return r.width >= 36 && r.height >= 22;
  });

  if (rawButtons.length === 0) return null;

  const sortedBtns = rawButtons
    .map((el) => ({ el, rect: cache.getRect(el), style: cache.getStyle(el) }))
    .sort((a, b) => a.rect.top - b.rect.top || a.rect.left - b.rect.left);

  const rows: (typeof sortedBtns)[] = [];
  for (const item of sortedBtns) {
    let placed = false;
    for (const row of rows) {
      const ref = row[0].rect;
      const overlap = Math.min(ref.bottom, item.rect.bottom) - Math.max(ref.top, item.rect.top);
      const minH = Math.min(ref.height, item.rect.height);
      if (overlap >= minH * 0.6 && Math.abs(ref.height - item.rect.height) <= 8) {
        row.push(item);
        placed = true;
        break;
      }
    }
    if (!placed) rows.push([item]);
  }

  let maxFieldBottom = -Infinity;
  for (const f of fields) {
    const fr = cache.getRect(f);
    if (fr.bottom > maxFieldBottom) maxFieldBottom = fr.bottom;
  }

  const candidateRows = rows
    .filter((row) => row.length >= 1 && row.length <= 4)
    .map((row) => {
      row.sort((a, b) => a.rect.left - b.rect.left);
      const left = row[0].rect.left;
      const right = row[row.length - 1].rect.right;
      const top = Math.min(...row.map((b) => b.rect.top));
      const bottom = Math.max(...row.map((b) => b.rect.bottom));
      const inHeader = bottom <= cRect.top + Math.min(96, cRect.height * 0.22);
      const belowFields = maxFieldBottom === -Infinity || top >= maxFieldBottom - 4;
      return { row, left, right, top, bottom, inHeader, belowFields };
    })
    .filter((r) => r.belowFields || r.inHeader);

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

  let physicalSlot: ActionBarPhysicalSlot = 'unknown';
  if (isSplitBetween && (zone === 'footer' || zone === 'sticky-footer')) {
    physicalSlot = 'footer-between';
  } else if (dRight <= edgeTol && dLeft >= dRight + 24) {
    physicalSlot =
      zone === 'header'
        ? 'header-right'
        : zone === 'sticky-footer'
          ? 'sticky-footer-right'
          : zone === 'inline-form'
            ? 'inline-form-right'
            : 'footer-right';
  } else if (dLeft <= edgeTol && dRight >= dLeft + 24) {
    physicalSlot =
      zone === 'header'
        ? 'header-left'
        : zone === 'sticky-footer'
          ? 'sticky-footer-left'
          : zone === 'inline-form'
            ? 'inline-form-left'
            : 'footer-left';
  } else if (clusterW > 0) {
    const closerRight = dRight < dLeft;
    physicalSlot =
      zone === 'header'
        ? closerRight ? 'header-right' : 'header-left'
        : zone === 'sticky-footer'
          ? closerRight ? 'sticky-footer-right' : 'sticky-footer-left'
          : zone === 'inline-form'
            ? closerRight ? 'inline-form-right' : 'inline-form-left'
            : closerRight ? 'footer-right' : 'footer-left';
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
    else if (fields.length >= 1) archetype = 'drawer-form';
    else archetype = 'detail-drawer';
  } else if (containerKind === 'modal') {
    if (
      role === 'alertdialog' ||
      (fields.length === 0 && tables.length === 0 && cRect.width <= 580 && cRect.height <= 360)
    ) {
      archetype = 'modal-confirm';
    } else if (fields.length >= 1) {
      archetype = 'modal-form';
    } else {
      archetype = 'modal-confirm';
    }
  } else {
    archetype = 'page-form-footer';
  }

  return {
    containerId: buildSelector(container),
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
    atomIds: chosen.row.map((b) => buildSelector(b.el)),
  };
}

export function collectFormLabelGroups(root: Element, cache: ElementReadCache): ExtractedFormLabelFact[] {
  const out: ExtractedFormLabelFact[] = [];
  const forms = Array.from(root.querySelectorAll('form'));
  for (const form of forms.slice(0, 16)) {
    const labels = Array.from(form.querySelectorAll('label')).filter((l) => {
      const r = cache.getRect(l);
      const s = cache.getStyle(l);
      return isVisibleBox(r, s) && !isSrOnlyBox(r, s);
    });
    if (labels.length < 2) continue;
    let horizontalCount = 0;
    let verticalCount = 0;
    let colonCount = 0;
    let rightAlignedCount = 0;
    let leftAlignedCount = 0;
    const widths: number[] = [];
    const atomIds: string[] = [];

    for (const label of labels) {
      const lr = cache.getRect(label);
      const ls = cache.getStyle(label);
      const text = (label.textContent ?? '').trim();
      if (!text) continue;
      if (/[:：]\s*$/.test(text)) colonCount++;
      widths.push(lr.width);
      atomIds.push(buildSelector(label));

      const forId = label.getAttribute('for');
      const ctrl =
        (forId && typeof document !== 'undefined' ? document.getElementById(forId) : null) ??
        label.querySelector('input, select, textarea') ??
        label.nextElementSibling?.querySelector('input, select, textarea') ??
        label.nextElementSibling;
      if (!ctrl) continue;
      const cr = cache.getRect(ctrl);
      if (cr.width <= 0 || cr.height <= 0) continue;

      if (cr.top >= lr.bottom - 2 && cr.top - lr.bottom <= 24) {
        verticalCount++;
      } else if (Math.abs((lr.top + lr.height / 2) - (cr.top + cr.height / 2)) <= 16) {
        horizontalCount++;
        const align = ls.textAlign;
        if (align === 'right' || align === 'end') rightAlignedCount++;
        else if (align === 'left' || align === 'start') leftAlignedCount++;
      }
    }

    const total = horizontalCount + verticalCount;
    if (total < 2) continue;

    let layout: ExtractedFormLabelFact['layout'] = 'unknown';
    if (verticalCount / total >= 0.8) {
      layout = 'vertical-top';
    } else if (horizontalCount / total >= 0.8) {
      const widthSpread = widths.length >= 2 ? Math.max(...widths) - Math.min(...widths) : 0;
      if (rightAlignedCount >= Math.ceil(horizontalCount * 0.8)) layout = 'horizontal-end';
      else if (leftAlignedCount >= Math.ceil(horizontalCount * 0.8) && widthSpread >= 12) {
        layout = 'horizontal-start';
      } else if (widthSpread < 12) {
        layout = 'horizontal-neutral';
      } else {
        layout = 'horizontal-start';
      }
    } else {
      layout = 'mixed';
    }

    out.push({
      containerId: buildSelector(form),
      layout,
      colonRatio: round2(colonCount / labels.length),
      pairCount: total,
      atomIds: atomIds.slice(0, 12),
    });
  }
  return out;
}
