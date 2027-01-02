import type { BoxRect } from '../../../../../core/types/bounds.js';
import type { Witness } from '../../../../../core/types/paint.js';
import { intersectsViewport } from '../../../page-shared/clip.js';
import { parseCssRgba } from '../../../page-shared/paint.js';
import { round2, toBoxRect } from '../../../page-shared/realm.js';
import type { ElementReadCache } from '../../../page-shared/rect-style.js';
import { MAX_PIN_WITNESSES } from '../../wire/limits.js';
import {
  buildRealmSelector,
  getComposedParentInRealm,
  getEffectiveOpacity,
  isHtmlElementInRealm,
  safeLower,
  type ScopeDomIndex,
  type SharedCoverageBudget,
} from './safe-proto.js';

export { MAX_PIN_WITNESSES };
const INITIAL_SCROLL_EPSILON_PX = 0.5;

export type PinWitness = Extract<Witness, { readonly kind: 'pin' }>;

export interface CollectStickyOptions {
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

export interface CollectStickyResult {
  readonly witnesses: readonly PinWitness[];
  readonly truncated: boolean;
}

function findHorizontalScrollContainer(table: Element, cache: ElementReadCache): HTMLElement | null {
  let cur: Element | null = table;
  let hops = 0;
  while (cur && hops < 8) {
    hops++;
    if (isHtmlElementInRealm(cur)) {
      const style = cache.getStyle(cur);
      const scrollsX = /(auto|scroll)/.test(style.overflowX);
      if (scrollsX && cur.scrollWidth > cur.clientWidth + 2) {
        return cur;
      }
    }
    cur = getComposedParentInRealm(cur);
  }
  return null;
}

function findHorizontalClipContainer(table: Element, cache: ElementReadCache): HTMLElement | null {
  let cur: Element | null = table;
  let hops = 0;
  while (cur && hops < 8) {
    hops++;
    if (isHtmlElementInRealm(cur)) {
      const style = cache.getStyle(cur);
      const clipsX = /(hidden|clip)/.test(style.overflowX);
      if (clipsX && cur.scrollWidth > cur.clientWidth + 2) {
        return cur;
      }
    }
    cur = getComposedParentInRealm(cur);
  }
  return null;
}

interface ResolvedStickyTable {
  readonly scroller: HTMLElement;
  readonly bodyTable: Element;
  readonly logicalScroll: number;
  readonly extent: number;
  readonly isSplitPair: boolean;
}

function resolveStickyTableScroller(
  table: Element,
  tableIdx: number,
  tables: readonly Element[],
  cache: ElementReadCache,
): ResolvedStickyTable | null {
  const directScroller = findHorizontalScrollContainer(table, cache);
  if (directScroller) {
    const scrollerStyle = cache.getStyle(directScroller);
    const logicalScroll = round2(getLogicalScrollOffset(directScroller, scrollerStyle));
    const extent = round2(directScroller.scrollWidth - directScroller.clientWidth);
    return {
      scroller: directScroller,
      bodyTable: table,
      logicalScroll,
      extent,
      isSplitPair: false,
    };
  }

  // Split-header data grid pairing (aligned with signals/table.ts SSOT):
  // header table lives inside an `overflow-x: hidden|clip` wrapper synchronized
  // with an immediately following `overflow-x: auto|scroll` body table.
  const headerClip = findHorizontalClipContainer(table, cache);
  if (!headerClip) return null;
  const headerTableRect = cache.getRect(table);
  if (headerTableRect.width < 40 || headerTableRect.height < 4) return null;
  const headerClipRect = cache.getRect(headerClip);
  const headerStyle = cache.getStyle(headerClip);
  const headerScroll = round2(getLogicalScrollOffset(headerClip, headerStyle));

  const maxCandidate = Math.min(tables.length - 1, tableIdx + 2);
  for (let nextIdx = tableIdx + 1; nextIdx <= maxCandidate; nextIdx++) {
    const bodyTable = tables[nextIdx];
    if (bodyTable === table || table.contains(bodyTable) || bodyTable.contains(table)) continue;
    if (headerClip.contains(bodyTable)) continue;

    const bodyTableRect = cache.getRect(bodyTable);
    if (bodyTableRect.width < 40 || bodyTableRect.height < 4) continue;
    if (
      bodyTableRect.top < headerTableRect.bottom - 2 ||
      bodyTableRect.top > headerTableRect.bottom + 12
    ) {
      continue;
    }

    const bodyScroller = findHorizontalScrollContainer(bodyTable, cache);
    if (!bodyScroller || bodyScroller === headerClip || bodyScroller.contains(table)) continue;

    const bodyScrollerRect = cache.getRect(bodyScroller);
    if (
      Math.abs(bodyScrollerRect.left - headerClipRect.left) > 4 ||
      Math.abs(bodyScrollerRect.width - headerClipRect.width) > 24
    ) {
      continue;
    }

    const bodyStyle = cache.getStyle(bodyScroller);
    const bodyScroll = round2(getLogicalScrollOffset(bodyScroller, bodyStyle));
    if (Math.abs(headerScroll - bodyScroll) > 1) continue;

    const extent = round2(bodyScroller.scrollWidth - bodyScroller.clientWidth);
    return {
      scroller: bodyScroller,
      bodyTable,
      logicalScroll: bodyScroll,
      extent,
      isSplitPair: true,
    };
  }

  return null;
}

function getLogicalScrollOffset(scroller: HTMLElement, style: CSSStyleDeclaration): number {
  const dir = safeLower(style.direction);
  if (dir === 'rtl') {
    return Math.abs(scroller.scrollLeft);
  }
  return scroller.scrollLeft;
}

/**
 * Extracts individual non-whitespace glyph run bounding boxes inside a table cell.
 * Never unions separated text spans (e.g. `A` ... 60px blank gap ... `B`) into a single box,
 * so a sticky edge passing through blank whitespace between `A` and `B` NEVER false-positives.
 */
function getCellGlyphRunRects(cell: Element, doc: Document, cache: ElementReadCache): BoxRect[] {
  const runs: BoxRect[] = [];
  const walker = doc.createTreeWalker(cell, 4 /* SHOW_TEXT */);
  let node = walker.nextNode() as Text | null;
  let scanned = 0;
  while (node && scanned < 16 && runs.length < 16) {
    scanned++;
    const parent = node.parentElement;
    if (parent && getEffectiveOpacity(parent, cache.getStyle) < 0.05) {
      node = walker.nextNode() as Text | null;
      continue;
    }
    const raw = node.nodeValue ?? '';
    // Split contiguous non-whitespace glyph runs inside this text node.
    const re = /\S+/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(raw)) !== null && runs.length < 16) {
      const range = doc.createRange();
      range.setStart(node, m.index);
      range.setEnd(node, m.index + m[0].length);
      const rects = range.getClientRects();
      for (let i = 0; i < rects.length && runs.length < 16; i++) {
        const r = rects[i];
        if (r.width >= 2 && r.height >= 2) {
          runs.push(toBoxRect(r));
        }
      }
    }
    node = walker.nextNode() as Text | null;
  }
  return runs;
}

function hasVisibleOpaquePinSurface(el: Element, cache: ElementReadCache): boolean {
  const effOp = getEffectiveOpacity(el, cache.getStyle);
  if (effOp < 0.5) return false;
  const style = cache.getStyle(el);
  const rgba = parseCssRgba(style.backgroundColor);
  if (!rgba) return false;
  return effOp * rgba[3] >= 0.5;
}

interface PartitionedStickyCells {
  readonly stickyPins: Array<{ readonly el: Element; readonly side: 'left' | 'right'; readonly rect: BoxRect }>;
  readonly regularCells: Array<{ readonly el: Element; readonly rect: BoxRect }>;
}

function partitionStickyAndRegularCells(
  cells: ArrayLike<Element>,
  vw: number,
  vh: number,
  cache: ElementReadCache,
): PartitionedStickyCells {
  const stickyPins: Array<{ el: Element; side: 'left' | 'right'; rect: BoxRect }> = [];
  const regularCells: Array<{ el: Element; rect: BoxRect }> = [];

  for (let i = 0; i < cells.length && i < 64; i++) {
    const cell = cells[i];
    if (getEffectiveOpacity(cell, cache.getStyle) < 0.05) continue;
    const cs = cache.getStyle(cell);
    const r = cache.getRect(cell);
    if (r.width < 4 || r.height < 4) continue;
    if (!intersectsViewport(r.left, r.top, r.right, r.bottom, vw, vh)) continue;

    const box = toBoxRect(r);
    if (cs.position === 'sticky') {
      const hasLeft = cs.left !== 'auto' && cs.left !== '';
      const hasRight = cs.right !== 'auto' && cs.right !== '';
      if ((hasLeft || hasRight) && hasVisibleOpaquePinSurface(cell, cache)) {
        stickyPins.push({
          el: cell,
          side: hasRight && !hasLeft ? 'right' : 'left',
          rect: box,
        });
      }
    } else {
      regularCells.push({ el: cell, rect: box });
    }
  }
  return { stickyPins, regularCells };
}

function collectFirstVisibleBodyRowCells(
  bodyTable: Element,
  vw: number,
  vh: number,
  cache: ElementReadCache,
): Element[] {
  const tbodyRows = bodyTable.querySelectorAll('tbody > tr');
  const candidates = tbodyRows.length > 0 ? tbodyRows : bodyTable.querySelectorAll('tr');
  const maxRows = Math.min(candidates.length, 16);
  for (let ri = 0; ri < maxRows; ri++) {
    const row = candidates[ri];
    if (row.getAttribute('aria-hidden') === 'true') continue;
    if (isHtmlElementInRealm(row) && row.hidden) continue;
    const parentTag = row.parentElement ? safeLower(row.parentElement.tagName) : '';
    if (parentTag === 'thead') continue;
    const rs = cache.getStyle(row);
    if (
      rs.display === 'none' ||
      rs.visibility === 'hidden' ||
      getEffectiveOpacity(row, cache.getStyle) < 0.05
    ) {
      continue;
    }
    const rr = cache.getRect(row);
    if (rr.height < 8 || !intersectsViewport(rr.left, rr.top, rr.right, rr.bottom, vw, vh)) {
      continue;
    }
    const cells: Element[] = [];
    let child = row.firstElementChild;
    for (let ci = 0; child && ci < 64; ci++, child = child.nextElementSibling) {
      const tag = safeLower(child.tagName);
      const role = safeLower(child.getAttribute('role'));
      if (tag === 'td' || role === 'cell' || role === 'gridcell') {
        cells.push(child);
      }
    }
    if (cells.length < 2) continue;
    return cells;
  }
  return [];
}

function hasHorizontalSpanOverlap(a: BoxRect, b: BoxRect): boolean {
  const minW = Math.min(a.width, b.width);
  if (minW <= 0) return false;
  const ov = Math.min(a.right, b.right) - Math.max(a.left, b.left);
  return ov >= minW * 0.6;
}

/**
 * Collects bounded `pin` witnesses for `sticky-column-mid-clip` using the shared `ScopeDomIndex`.
 * - Supports both single-table scrollers and split-header (`overflow: hidden` header + adjacent
 *   `overflow-x: auto|scroll` body) table architectures.
 * - Rejects invisible (`opacity: 0`) sticky columns.
 * - Requires the sticky column boundary to strictly bisect an actual non-whitespace glyph run
 *   (NEVER blank whitespace between separate text nodes).
 * - Checks header `<th>` cells first, and falls back to the first visible data row `<td>` for
 *   columns whose short header text did not cross the pin boundary (e.g. right-aligned numbers).
 */
export function collectStickyPinWitnesses(options: CollectStickyOptions): CollectStickyResult {
  const { doc, vw, vh, scopeId, frameId, cache, domIndex, budget } = options;
  const maxWitnesses = Math.min(MAX_PIN_WITNESSES, Math.max(1, options.maxWitnesses ?? MAX_PIN_WITNESSES));

  const witnesses: PinWitness[] = [];
  const pairedBodyTables = new WeakSet<Element>();
  let truncated = false;

  const collectRowPinWitnesses = (
    containerSel: string,
    stickyPins: PartitionedStickyCells['stickyPins'],
    regularCells: PartitionedStickyCells['regularCells'],
    logicalScroll: number,
    extent: number,
    coveredByHeader: Array<{ readonly side: 'left' | 'right'; readonly rect: BoxRect }>,
    recordCoverage: boolean,
  ): void => {
    for (const pin of stickyPins) {
      if (budget.pinCount >= maxWitnesses) {
        truncated = true;
        break;
      }
      for (const reg of regularCells) {
        if (budget.pinCount >= maxWitnesses) {
          truncated = true;
          break;
        }
        if (
          !recordCoverage &&
          coveredByHeader.some((c) => c.side === pin.side && hasHorizontalSpanOverlap(c.rect, reg.rect))
        ) {
          continue;
        }
        const vOverlap = Math.min(pin.rect.bottom, reg.rect.bottom) - Math.max(pin.rect.top, reg.rect.top);
        if (vOverlap < Math.min(pin.rect.height, reg.rect.height) * 0.5) continue;

        const regStyle = cache.getStyle(reg.el);
        if (regStyle.textOverflow === 'ellipsis' && regStyle.overflow === 'hidden' && isHtmlElementInRealm(reg.el)) {
          if (reg.el.scrollWidth > reg.el.clientWidth + 2) continue;
        }

        const glyphRuns = getCellGlyphRunRects(reg.el, doc, cache);
        if (glyphRuns.length === 0) continue;

        // Find an actual non-whitespace glyph run strictly bisected by pinEdge.
        let matchedRun: BoxRect | null = null;
        let cutLeft = 0;
        let cutRight = 0;

        for (const run of glyphRuns) {
          if (run.width < 4) continue;
          if (pin.side === 'right') {
            const pinEdge = pin.rect.left;
            if (run.left + 1 < pinEdge && run.right - 1 > pinEdge) {
              matchedRun = run;
              cutLeft = pinEdge;
              cutRight = Math.min(run.right, pin.rect.right);
              break;
            }
          } else {
            const pinEdge = pin.rect.right;
            if (run.left + 1 < pinEdge && run.right - 1 > pinEdge) {
              matchedRun = run;
              cutLeft = Math.max(run.left, pin.rect.left);
              cutRight = pinEdge;
              break;
            }
          }
        }

        if (!matchedRun || cutRight - cutLeft <= 1) continue;

        const cutW = round2(cutRight - cutLeft);
        const cutRect: BoxRect = {
          left: round2(cutLeft),
          top: matchedRun.top,
          right: round2(cutRight),
          bottom: matchedRun.bottom,
          width: cutW,
          height: matchedRun.height,
          midX: round2((cutLeft + cutRight) / 2),
          midY: matchedRun.midY,
        };

        const beforeCellTrunc = budget.stringTruncated;
        const regSel = buildRealmSelector(reg.el, budget);
        const pinSel = buildRealmSelector(pin.el, budget);
        if (budget.stringTruncated && !beforeCellTrunc) truncated = true;
        budget.pinCount++;
        if (recordCoverage) {
          coveredByHeader.push({ side: pin.side, rect: reg.rect });
        }
        witnesses.push({
          kind: 'pin',
          frameId,
          subject: {
            id: budget.nextWitnessId('W-pin-h'),
            scope: scopeId,
            container: containerSel,
            selector: regSel,
            rect: reg.rect,
          },
          pin: {
            id: budget.nextWitnessId('W-pin-p'),
            scope: scopeId,
            container: containerSel,
            selector: pinSel,
            rect: pin.rect,
          },
          side: pin.side,
          run: matchedRun,
          cut: cutRect,
          scroll: logicalScroll,
          extent,
        });
      }
    }
  };

  for (let t = 0; t < domIndex.tables.length; t++) {
    if (budget.pinCount >= maxWitnesses) {
      truncated = true;
      break;
    }
    const table = domIndex.tables[t];
    if (pairedBodyTables.has(table)) continue;

    const resolved = resolveStickyTableScroller(table, t, domIndex.tables, cache);
    if (!resolved) continue;

    const { bodyTable, logicalScroll, extent, isSplitPair } = resolved;
    if (isSplitPair) pairedBodyTables.add(bodyTable);
    if (Math.abs(logicalScroll) > INITIAL_SCROLL_EPSILON_PX) continue;
    if (extent <= 2) continue;

    const headerCells = table.querySelectorAll('thead th, tr:first-child th, [role="columnheader"]');
    if (headerCells.length < 2) continue;

    const headerPartition = partitionStickyAndRegularCells(headerCells, vw, vh, cache);
    if (headerPartition.stickyPins.length === 0 || headerPartition.regularCells.length === 0) {
      continue;
    }
    const beforeTableTrunc = budget.stringTruncated;
    const tableSel = buildRealmSelector(table, budget);
    if (budget.stringTruncated && !beforeTableTrunc) truncated = true;

    const coveredByHeader: Array<{ readonly side: 'left' | 'right'; readonly rect: BoxRect }> = [];
    collectRowPinWitnesses(
      tableSel,
      headerPartition.stickyPins,
      headerPartition.regularCells,
      logicalScroll,
      extent,
      coveredByHeader,
      true,
    );

    if (budget.pinCount < maxWitnesses) {
      const bodyCells = collectFirstVisibleBodyRowCells(bodyTable, vw, vh, cache);
      if (bodyCells.length >= 2) {
        const bodyPartition = partitionStickyAndRegularCells(bodyCells, vw, vh, cache);
        if (bodyPartition.stickyPins.length > 0 && bodyPartition.regularCells.length > 0) {
          const beforeBodyTrunc = budget.stringTruncated;
          const bodyTableSel =
            bodyTable === table ? tableSel : buildRealmSelector(bodyTable, budget);
          if (budget.stringTruncated && !beforeBodyTrunc) truncated = true;
          collectRowPinWitnesses(
            bodyTableSel,
            bodyPartition.stickyPins,
            bodyPartition.regularCells,
            logicalScroll,
            extent,
            coveredByHeader,
            false,
          );
        }
      }
    }
  }

  return { witnesses, truncated };
}
