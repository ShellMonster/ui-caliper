import type { TableColumnDriftSignal } from '../../../../../core/types/signals.js';
import { round2, toBoxRect } from '../../../page-shared/realm.js';
import type { ExtractorContext } from '../context.js';
import type { SampleResult } from '../sample.js';

function normAlign(align: string): 'left' | 'right' | 'center' {
  if (align === 'right' || align === 'end') return 'right';
  if (align === 'center') return 'center';
  return 'left';
}

function rowCells(row: Element): HTMLTableCellElement[] {
  const cells: HTMLTableCellElement[] = [];
  let child = row.firstElementChild;
  for (let i = 0; child && i < 64 && cells.length < 13; i++, child = child.nextElementSibling) {
    if (child instanceof HTMLTableCellElement) cells.push(child);
  }
  return cells;
}

function isHorizStickyCell(st: CSSStyleDeclaration): boolean {
  return (
    st.position === 'sticky' &&
    ((st.left !== 'auto' && Number.isFinite(Number.parseFloat(st.left))) ||
      (st.right !== 'auto' && Number.isFinite(Number.parseFloat(st.right))))
  );
}

export function collectTableColumnDrifts(
  ctx: ExtractorContext,
  sample: SampleResult,
): TableColumnDriftSignal[] {
  const { getRect, getStyle, isVisibleWithinClippingAncestors, buildSelector, buildLabel } = ctx;
  const { select } = sample;
  const tableColumnDrifts: TableColumnDriftSignal[] = [];
  const tables = select<HTMLTableElement>('table', 6);

  const findFirstVisibleDataRow = (
    tbl: HTMLTableElement,
    headerRow: Element | null,
  ): Element | null => {
    const headerCells = headerRow ? rowCells(headerRow) : [];
    const tbodyRows = select('tbody > tr', 10, tbl);
    const candidates = tbodyRows.length > 0 ? tbodyRows : select('tr', 10, tbl);
    for (const row of candidates) {
      if (row === headerRow) continue;
      const rowEl = row as HTMLElement;
      if (rowEl.hidden || rowEl.getAttribute('aria-hidden') === 'true') continue;
      const rs = getStyle(rowEl);
      if (
        rs.display === 'none' ||
        rs.visibility === 'hidden' ||
        Number.parseFloat(rs.opacity) < 0.05
      ) {
        continue;
      }
      if (getRect(rowEl).height < 8) continue;
      const cells = rowCells(rowEl);
      if (cells.length === 0) continue;
      if (cells.length === 1 && cells[0].colSpan > 1) continue;
      if (headerCells.length > 0 && cells.length !== headerCells.length) continue;
      return rowEl;
    }
    return null;
  };

  const findHorizScrollAncestor = (el: Element): Element | null => {
    let cur: Element | null = el;
    let depth = 0;
    while (cur && cur !== document.documentElement && depth < 6) {
      const cs = getStyle(cur);
      if (
        (cs.overflowX === 'auto' ||
          cs.overflowX === 'scroll' ||
          cs.overflowX === 'hidden' ||
          cs.overflowX === 'clip') &&
        cur.scrollWidth > cur.clientWidth + 2
      ) {
        return cur;
      }
      cur = cur.parentElement;
      depth++;
    }
    return null;
  };

  const compareTableRows = (tbl: HTMLTableElement, headerRow: Element, bodyRow: Element) => {
    const ths = rowCells(headerRow);
    const tds = rowCells(bodyRow);
    if (ths.length === 0 || ths.length !== tds.length || ths.length > 12) return;
    if (ths.some((c) => c.colSpan > 1) || tds.some((c) => c.colSpan > 1)) return;

    const headerScrollEl = findHorizScrollAncestor(headerRow);
    const bodyScrollEl = findHorizScrollAncestor(bodyRow);
    const hasHorizScroll = Boolean(headerScrollEl || bodyScrollEl || findHorizScrollAncestor(tbl));
    const hasSeparateScrollContainers = headerScrollEl !== bodyScrollEl;
    const expectedScrollShift = hasSeparateScrollContainers
      ? (headerScrollEl?.scrollLeft ?? 0) - (bodyScrollEl?.scrollLeft ?? 0)
      : 0;
    const tblSel = buildSelector(tbl);
    const tblLabel = buildLabel(tbl);
    const pendingPaddingDrifts: Array<{
      readonly signal: TableColumnDriftSignal;
      readonly signedDelta: number;
    }> = [];
    for (let ci = 0; ci < ths.length; ci++) {
      const hr = getRect(ths[ci]);
      const cr = getRect(tds[ci]);
      if (hr.width < 8 || cr.width < 8 || hr.height < 8 || cr.height < 8) continue;
      if (
        !isVisibleWithinClippingAncestors(ths[ci]) ||
        !isVisibleWithinClippingAncestors(tds[ci])
      ) {
        continue;
      }
      const hs = getStyle(ths[ci]);
      const cs = getStyle(tds[ci]);
      const hHorizSticky = isHorizStickyCell(hs);
      const cHorizSticky = isHorizStickyCell(cs);
      if (hHorizSticky !== cHorizSticky) continue;
      if (hasHorizScroll && hHorizSticky && cHorizSticky) continue;
      if (
        hasSeparateScrollContainers &&
        Math.abs(expectedScrollShift) > 0.5 &&
        Math.abs(cr.left - hr.left - expectedScrollShift) <= 2
      ) {
        continue;
      }

      const leftDeltaPx = round2(cr.left - hr.left);
      const rightDeltaPx = round2(cr.right - hr.right);
      const boxMaxDelta = Math.max(Math.abs(leftDeltaPx), Math.abs(rightDeltaPx));
      const headerLabel =
        (ths[ci].textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 24) || `col-${ci + 1}`;

      if (boxMaxDelta >= 2) {
        tableColumnDrifts.push({
          tableSelector: tblSel,
          tableLabel: tblLabel,
          columnIndex: ci,
          headerLabel,
          headerRect: toBoxRect(hr),
          cellRect: toBoxRect(cr),
          leftDeltaPx,
          rightDeltaPx,
        });
        continue;
      }

      if (Math.abs(leftDeltaPx) <= 1.5 && Math.abs(rightDeltaPx) <= 1.5) {
        if (tds[ci].querySelector('svg, canvas') !== null) continue;
        const hAlign = normAlign(hs.textAlign);
        const cAlign = normAlign(cs.textAlign);
        if (hAlign === cAlign && hAlign === 'left') {
          const hPadL =
            (Number.parseFloat(hs.paddingLeft) || 0) + (Number.parseFloat(hs.borderLeftWidth) || 0);
          const cPadL =
            (Number.parseFloat(cs.paddingLeft) || 0) + (Number.parseFloat(cs.borderLeftWidth) || 0);
          const innerLeftDelta = round2(cr.left + cPadL - (hr.left + hPadL));
          if (Math.abs(innerLeftDelta) >= 3) {
            pendingPaddingDrifts.push({
              signedDelta: innerLeftDelta,
              signal: {
                tableSelector: tblSel,
                tableLabel: tblLabel,
                columnIndex: ci,
                headerLabel,
                headerRect: toBoxRect(hr),
                cellRect: toBoxRect(cr),
                leftDeltaPx: innerLeftDelta,
                rightDeltaPx: 0,
              },
            });
          }
        } else if (hAlign === cAlign && hAlign === 'right') {
          const hPadR =
            (Number.parseFloat(hs.paddingRight) || 0) +
            (Number.parseFloat(hs.borderRightWidth) || 0);
          const cPadR =
            (Number.parseFloat(cs.paddingRight) || 0) +
            (Number.parseFloat(cs.borderRightWidth) || 0);
          const innerRightDelta = round2(cr.right - cPadR - (hr.right - hPadR));
          if (Math.abs(innerRightDelta) >= 3) {
            pendingPaddingDrifts.push({
              signedDelta: innerRightDelta,
              signal: {
                tableSelector: tblSel,
                tableLabel: tblLabel,
                columnIndex: ci,
                headerLabel,
                headerRect: toBoxRect(hr),
                cellRect: toBoxRect(cr),
                leftDeltaPx: 0,
                rightDeltaPx: innerRightDelta,
              },
            });
          }
        }
      }
    }

    if (pendingPaddingDrifts.length > 0) {
      for (let pi = 0; pi < pendingPaddingDrifts.length; pi++) {
        const item = pendingPaddingDrifts[pi];
        let matchingCols = 0;
        for (let pj = 0; pj < pendingPaddingDrifts.length; pj++) {
          if (Math.abs(pendingPaddingDrifts[pj].signedDelta - item.signedDelta) <= 1) {
            matchingCols++;
          }
        }
        if (matchingCols >= 2) continue;
        tableColumnDrifts.push(item.signal);
      }
    }
  };

  for (let ti = 0; ti < tables.length; ti++) {
    const tbl = tables[ti];
    const tr = getRect(tbl);
    if (tr.width < 120 || tr.height < 24 || !isVisibleWithinClippingAncestors(tbl)) continue;
    const headerRow = select('thead tr', 1, tbl)[0] ?? select('tr', 1, tbl)[0] ?? null;
    const bodyRow = findFirstVisibleDataRow(tbl, headerRow);
    if (headerRow && bodyRow && headerRow !== bodyRow) {
      compareTableRows(tbl, headerRow, bodyRow);
    } else if (headerRow && !bodyRow && ti + 1 < tables.length) {
      const nextTbl = tables[ti + 1];
      const nextRect = getRect(nextTbl);
      const nextBodyRow = findFirstVisibleDataRow(nextTbl, null);
      if (
        nextBodyRow &&
        !select('thead tr', 1, nextTbl).length &&
        nextRect.top >= tr.bottom - 2 &&
        nextRect.top <= tr.bottom + 8 &&
        isVisibleWithinClippingAncestors(nextTbl)
      ) {
        compareTableRows(nextTbl, headerRow, nextBodyRow);
      }
    }
  }

  return tableColumnDrifts;
}
