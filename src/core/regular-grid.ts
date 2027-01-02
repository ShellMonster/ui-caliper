import { horizontalRectOverlap, makeBoxRect, median, round2, verticalRectOverlap } from './geometry.js';
import { compareCanonicalStrings } from './order.js';
import type { VisualAtom } from './types/atom.js';
import type { BoxRect } from './types/bounds.js';

export interface RegularGridPartition {
  readonly id: string;
  readonly bounds: BoxRect;
  readonly bodyBounds: BoxRect;
  readonly originX: number;
  readonly stepX: number;
  readonly colCount: number;
  readonly cellWidth: number;
  readonly cellHeight: number;
  readonly horizontalGapPx: number;
  readonly verticalGapPx: number;
  readonly isFlushHorizontal: boolean;
  readonly isFlushVertical: boolean;
  readonly headerAtomIds: ReadonlySet<string>;
  readonly bodyAtomIds: ReadonlySet<string>;
}

export interface RegularGridMembership {
  readonly grid: RegularGridPartition;
  readonly role: 'header' | 'body';
  readonly rowIndex: number;
  readonly colIndex: number;
}

export interface RegularGridDetectionResult {
  readonly grids: readonly RegularGridPartition[];
  readonly membershipByAtomId: ReadonlyMap<string, RegularGridMembership>;
}

interface VisualRow {
  readonly index: number;
  readonly top: number;
  readonly bottom: number;
  readonly height: number;
  readonly items: VisualAtom[];
  readonly allItems: VisualAtom[];
}

interface AnchorRowSpec {
  readonly row: VisualRow;
  readonly cellWidth: number;
  readonly cellHeight: number;
  readonly stepX: number;
  readonly colGap: number;
}

const MAX_GRID_TEMPLATES_PER_SHARD = 32;
const MAX_ACTIVE_ROW_SCAN = 64;
const WIDTH_TOL_PX = 4;
const HEIGHT_TOL_PX = 2;
const SLOT_TOL_PX = 2;
const STEP_TOL_PX = 2;
const MIN_CELL_WIDTH_PX = 16;
const MIN_CELL_HEIGHT_PX = 14;
const MAX_CELL_GAP_PX = 16;
const MAX_BODY_ROW_LINK_GAP_PX = 24;
const MAX_HEADER_GAP_PX = 24;

function areAncestorRelated(
  a: VisualAtom,
  b: VisualAtom,
  ancestorSets: ReadonlyMap<string, ReadonlySet<string>>,
): boolean {
  if (a.id === b.id) return true;
  if (ancestorSets.size === 0) return false;
  return (
    (ancestorSets.get(a.id)?.has(b.id) ?? false) ||
    (ancestorSets.get(b.id)?.has(a.id) ?? false)
  );
}

function resolveNearestCardId(
  atom: VisualAtom,
  atomById: ReadonlyMap<string, VisualAtom>,
): string {
  let bestId = '';
  let bestArea = Number.POSITIVE_INFINITY;
  for (let i = 0; i < atom.ancestorAtomIds.length; i++) {
    const aid = atom.ancestorAtomIds[i];
    const anc = atomById.get(aid);
    if (anc && anc.kind === 'card') {
      const area = anc.rect.width * anc.rect.height;
      if (area < bestArea) {
        bestArea = area;
        bestId = aid;
      }
    }
  }
  return bestId;
}

function compareAtomsCanonical(a: VisualAtom, b: VisualAtom): number {
  return (
    a.rect.top - b.rect.top ||
    a.rect.left - b.rect.left ||
    a.rect.height - b.rect.height ||
    a.rect.width - b.rect.width ||
    compareCanonicalStrings(a.id, b.id)
  );
}

function compareRowItemsCanonical(a: VisualAtom, b: VisualAtom): number {
  return (
    a.rect.left - b.rect.left ||
    a.rect.top - b.rect.top ||
    a.rect.width - b.rect.width ||
    a.rect.height - b.rect.height ||
    compareCanonicalStrings(a.id, b.id)
  );
}

function buildVisualRows(
  items: readonly VisualAtom[],
  ancestorSets: ReadonlyMap<string, ReadonlySet<string>>,
): VisualRow[] {
  const sorted = [...items].sort(compareAtomsCanonical);
  const rawRows: VisualAtom[][] = [];
  for (let i = 0; i < sorted.length; i++) {
    const atom = sorted[i];
    let placed = false;
    const scanStop = Math.max(0, rawRows.length - MAX_ACTIVE_ROW_SCAN);
    for (let r = rawRows.length - 1; r >= scanStop; r--) {
      const row = rawRows[r];
      const ref = row[0];
      if (atom.rect.top > ref.rect.bottom + 2) break;
      const minH = Math.min(ref.rect.height, atom.rect.height);
      if (
        minH > 0 &&
        Math.abs(ref.rect.top - atom.rect.top) <= HEIGHT_TOL_PX &&
        Math.abs(ref.rect.height - atom.rect.height) <= HEIGHT_TOL_PX &&
        verticalRectOverlap(ref.rect, atom.rect) >= minH * 0.5 &&
        !areAncestorRelated(ref, atom, ancestorSets)
      ) {
        row.push(atom);
        placed = true;
        break;
      }
    }
    if (!placed) {
      rawRows.push([atom]);
    }
  }

  const rows: VisualRow[] = [];
  for (let r = 0; r < rawRows.length; r++) {
    const allItems = [...rawRows[r]].sort(compareRowItemsCanonical);
    // Select deterministic non-overlapping items, preferring widths matching the row's
    // dominant width cluster when two controls are stacked at the same (left, top).
    // Pre-bucket widths in O(M) lazily so 5,000 coincident controls resolve in O(M) instead of O(M^2).
    const maxWidthBucketDelta = Math.ceil(WIDTH_TOL_PX * 2);
    const maxSafeWidthBucket = Number.MAX_SAFE_INTEGER - maxWidthBucketDelta - 1;
    let widthBuckets: Map<number, number> | null = null;
    const widthClusterCount = (targetW: number): number => {
      if (!Number.isFinite(targetW)) return 0;
      if (!widthBuckets) {
        widthBuckets = new Map<number, number>();
        for (let j = 0; j < allItems.length; j++) {
          const w = allItems[j].rect.width;
          if (!Number.isFinite(w)) continue;
          const b = Math.round(w * 2);
          widthBuckets.set(b, (widthBuckets.get(b) ?? 0) + 1);
        }
      }
      const center = Math.round(targetW * 2);
      if (!Number.isSafeInteger(center) || Math.abs(center) > maxSafeWidthBucket) {
        return widthBuckets.get(center) ?? 0;
      }
      const lo = Math.ceil((targetW - WIDTH_TOL_PX) * 2);
      const hi = Math.floor((targetW + WIDTH_TOL_PX) * 2);
      let cnt = 0;
      for (let d = -maxWidthBucketDelta; d <= maxWidthBucketDelta; d++) {
        const b = center + d;
        if (b >= lo && b <= hi) {
          cnt += widthBuckets.get(b) ?? 0;
        }
      }
      return cnt;
    };
    const clean: VisualAtom[] = [allItems[0]];
    for (let i = 1; i < allItems.length; i++) {
      const prev = clean[clean.length - 1];
      const cur = allItems[i];
      if (areAncestorRelated(prev, cur, ancestorSets)) continue;
      if (cur.rect.left - prev.rect.right >= -0.5) {
        clean.push(cur);
      } else if (
        Math.abs(cur.rect.left - prev.rect.left) <= SLOT_TOL_PX &&
        Math.abs(cur.rect.width - prev.rect.width) > 1e-6
      ) {
        const curScore = widthClusterCount(cur.rect.width);
        const prevScore = widthClusterCount(prev.rect.width);
        if (
          curScore > prevScore ||
          (curScore === prevScore && cur.rect.width < prev.rect.width)
        ) {
          clean[clean.length - 1] = cur;
        }
      }
    }
    let minTop = Number.POSITIVE_INFINITY;
    let maxBottom = Number.NEGATIVE_INFINITY;
    const heights: number[] = [];
    for (let i = 0; i < clean.length; i++) {
      const rect = clean[i].rect;
      if (rect.top < minTop) minTop = rect.top;
      if (rect.bottom > maxBottom) maxBottom = rect.bottom;
      heights.push(rect.height);
    }
    rows.push({
      index: r,
      top: minTop,
      bottom: maxBottom,
      height: round2(median(heights)),
      items: clean,
      allItems,
    });
  }
  return rows;
}

function extractAnchorRowSpec(row: VisualRow): AnchorRowSpec | null {
  if (row.items.length < 3) return null;
  const widths: number[] = [];
  const heights: number[] = [];
  const gaps: number[] = [];
  const steps: number[] = [];
  for (let i = 0; i < row.items.length; i++) {
    const r = row.items[i].rect;
    if (r.width < MIN_CELL_WIDTH_PX || r.height < MIN_CELL_HEIGHT_PX) return null;
    widths.push(r.width);
    heights.push(r.height);
    if (i > 0) {
      const prev = row.items[i - 1].rect;
      const gap = r.left - prev.right;
      const step = r.left - prev.left;
      if (gap < -0.5 || gap > MAX_CELL_GAP_PX || step < MIN_CELL_WIDTH_PX) return null;
      gaps.push(gap);
      steps.push(step);
    }
  }
  const medW = round2(median(widths));
  const medH = round2(median(heights));
  const medGap = round2(median(gaps));
  const medStep = round2(median(steps));
  for (let i = 0; i < widths.length; i++) {
    if (Math.abs(widths[i] - medW) > WIDTH_TOL_PX) return null;
    if (Math.abs(heights[i] - medH) > HEIGHT_TOL_PX) return null;
  }
  for (let i = 0; i < steps.length; i++) {
    if (Math.abs(steps[i] - medStep) > STEP_TOL_PX) return null;
    if (Math.abs(gaps[i] - medGap) > STEP_TOL_PX) return null;
  }
  return {
    row,
    cellWidth: medW,
    cellHeight: medH,
    stepX: medStep,
    colGap: medGap,
  };
}

interface MatchedRowCells {
  readonly row: VisualRow;
  readonly cells: Array<{ readonly atom: VisualAtom; readonly col: number }>;
  readonly isAnchor: boolean;
}

function matchRowToTemplate(
  row: VisualRow,
  originX: number,
  stepX: number,
  cellWidth: number,
  cellHeight: number,
  requireSameHeight: boolean,
  maxAllowedCols: number,
  claimedAtomIds: ReadonlySet<string>,
): Array<{ readonly atom: VisualAtom; readonly col: number }> | null {
  if (row.allItems.length === 0) return null;
  if (requireSameHeight && Math.abs(row.height - cellHeight) > HEIGHT_TOL_PX) return null;
  const matched: Array<{ readonly atom: VisualAtom; readonly col: number }> = [];
  const usedCols = new Set<number>();
  const unmatchedItems: VisualAtom[] = [];
  for (let i = 0; i < row.allItems.length; i++) {
    const atom = row.allItems[i];
    if (claimedAtomIds.has(atom.id)) return null;
    const wOk = Math.abs(atom.rect.width - cellWidth) <= WIDTH_TOL_PX;
    const hOk = !requireSameHeight || Math.abs(atom.rect.height - cellHeight) <= HEIGHT_TOL_PX;
    const rawCol = (atom.rect.left - originX) / stepX;
    const col = Math.round(rawCol);
    const aligned =
      wOk &&
      hOk &&
      col >= 0 &&
      col < maxAllowedCols &&
      Math.abs(atom.rect.left - (originX + col * stepX)) <= SLOT_TOL_PX &&
      !usedCols.has(col);
    if (aligned) {
      usedCols.add(col);
      matched.push({ atom, col });
    } else {
      unmatchedItems.push(atom);
    }
  }
  if (matched.length === 0) return null;
  // Ignore superimposed non-matching controls that overlap an already matched slot;
  // only count independent non-overlapping unmatched items toward the single-outlier guard.
  let independentUnmatched = 0;
  for (let i = 0; i < unmatchedItems.length; i++) {
    const u = unmatchedItems[i];
    const overlapsMatched = matched.some(
      (m) => horizontalRectOverlap(u.rect, m.atom.rect) > 1,
    );
    if (!overlapsMatched) independentUnmatched++;
  }
  if (independentUnmatched > 0 && !(independentUnmatched === 1 && matched.length >= 3)) {
    return null;
  }
  return matched;
}

function computeAtomsBounds(atoms: readonly VisualAtom[]): BoxRect {
  let minL = Number.POSITIVE_INFINITY;
  let minT = Number.POSITIVE_INFINITY;
  let maxR = Number.NEGATIVE_INFINITY;
  let maxB = Number.NEGATIVE_INFINITY;
  for (let i = 0; i < atoms.length; i++) {
    const r = atoms[i].rect;
    if (r.left < minL) minL = r.left;
    if (r.top < minT) minT = r.top;
    if (r.right > maxR) maxR = r.right;
    if (r.bottom > maxB) maxB = r.bottom;
  }
  return makeBoxRect(minL, minT, maxR, maxB);
}

/**
 * Single Source of Truth (SSOT) for detecting regular 2D control matrices/grids
 * (e.g. calendar grids, color swatches, keypads, icon pickers — including sparse first/last rows
 * and optional aligned column header rows) independent of whether each row has its own parent container.
 *
 * Shared by `collision.ts` (`element-crowded`), `gaps.ts` (`sibling-gap-inconsistent`),
 * and `rails/x.ts` (`x-rail-left/right-drift`).
 */
export function detectRegularGrids(
  atoms: readonly VisualAtom[],
  ancestorSets: ReadonlyMap<string, ReadonlySet<string>>,
): RegularGridDetectionResult {
  if (atoms.length < 6) {
    return { grids: [], membershipByAtomId: new Map() };
  }

  const cardById = new Map<string, VisualAtom>();
  for (let i = 0; i < atoms.length; i++) {
    if (atoms[i].kind === 'card') {
      cardById.set(atoms[i].id, atoms[i]);
    }
  }
  const hasCards = cardById.size > 0;

  const shards = new Map<string, VisualAtom[]>();
  for (let i = 0; i < atoms.length; i++) {
    const atom = atoms[i];
    if (atom.kind !== 'control') continue;
    if (atom.subKind !== 'button' && atom.subKind !== 'pill') continue;
    if (atom.isFloatingTool === true || atom.isEdgeHandle === true) continue;
    const cardId = hasCards && atom.ancestorAtomIds.length > 0 ? resolveNearestCardId(atom, cardById) : '';
    const key = `${atom.regionId}|${atom.fixedOverlayGroupId ?? ''}|${cardId}`;
    const list = shards.get(key);
    if (list) list.push(atom);
    else shards.set(key, [atom]);
  }

  interface PendingGrid {
    readonly bounds: BoxRect;
    readonly bodyBounds: BoxRect;
    readonly originX: number;
    readonly stepX: number;
    readonly colCount: number;
    readonly cellWidth: number;
    readonly cellHeight: number;
    readonly horizontalGapPx: number;
    readonly verticalGapPx: number;
    readonly isFlushHorizontal: boolean;
    readonly isFlushVertical: boolean;
    readonly headerAtomIds: ReadonlySet<string>;
    readonly bodyAtomIds: ReadonlySet<string>;
    readonly members: Array<{
      readonly atomId: string;
      readonly role: 'header' | 'body';
      readonly rowIndex: number;
      readonly colIndex: number;
    }>;
  }
  const pendingGrids: PendingGrid[] = [];
  const claimedAtomIds = new Set<string>();
  const orderedShardKeys = Array.from(shards.keys()).sort(compareCanonicalStrings);

  for (let si = 0; si < orderedShardKeys.length; si++) {
    const shardAtoms = shards.get(orderedShardKeys[si])!;
    if (shardAtoms.length < 6) continue;
    let minTop = Infinity;
    let maxTop = -Infinity;
    for (let i = 0; i < shardAtoms.length; i++) {
      const t = shardAtoms[i].rect.top;
      if (t < minTop) minTop = t;
      if (t > maxTop) maxTop = t;
    }
    if (maxTop - minTop <= HEIGHT_TOL_PX) continue;
    const rows = buildVisualRows(shardAtoms, ancestorSets);
    if (rows.length < 2) continue;

    // Collect candidate anchor rows (>= 3 equal-step cells)
    const anchors: AnchorRowSpec[] = [];
    for (let r = 0; r < rows.length; r++) {
      const spec = extractAnchorRowSpec(rows[r]);
      if (spec) anchors.push(spec);
    }
    if (anchors.length < 2) continue;

    // Cluster compatible anchor rows into template groups
    const templateClusters: Array<{
      readonly cellWidth: number;
      readonly cellHeight: number;
      readonly stepX: number;
      readonly colGap: number;
      readonly anchors: AnchorRowSpec[];
    }> = [];

    for (let i = 0; i < anchors.length; i++) {
      const a = anchors[i];
      let placed = false;
      for (let c = 0; c < templateClusters.length; c++) {
        const cl = templateClusters[c];
        if (
          Math.abs(a.cellWidth - cl.cellWidth) <= WIDTH_TOL_PX &&
          Math.abs(a.cellHeight - cl.cellHeight) <= HEIGHT_TOL_PX &&
          Math.abs(a.stepX - cl.stepX) <= STEP_TOL_PX &&
          Math.abs(a.colGap - cl.colGap) <= STEP_TOL_PX
        ) {
          // Verify phase alignment on X modulo stepX
          const refOrigin = cl.anchors[0].row.items[0].rect.left;
          const aOrigin = a.row.items[0].rect.left;
          const colDelta = (aOrigin - refOrigin) / cl.stepX;
          if (Math.abs(colDelta - Math.round(colDelta)) * cl.stepX <= SLOT_TOL_PX) {
            cl.anchors.push(a);
            placed = true;
            break;
          }
        }
      }
      if (!placed && templateClusters.length < MAX_GRID_TEMPLATES_PER_SHARD) {
        templateClusters.push({
          cellWidth: a.cellWidth,
          cellHeight: a.cellHeight,
          stepX: a.stepX,
          colGap: a.colGap,
          anchors: [a],
        });
      }
    }

    for (let c = 0; c < templateClusters.length; c++) {
      const cl = templateClusters[c];
      if (cl.anchors.length < 2) continue;

      let minLeft = Number.POSITIVE_INFINITY;
      let maxRight = Number.NEGATIVE_INFINITY;
      const anchorRowIndices = new Set<number>();
      for (let i = 0; i < cl.anchors.length; i++) {
        const items = cl.anchors[i].row.items;
        anchorRowIndices.add(cl.anchors[i].row.index);
        if (items[0].rect.left < minLeft) minLeft = items[0].rect.left;
        const lastR = items[items.length - 1].rect.right;
        if (lastR > maxRight) maxRight = lastR;
      }

      const maxCols = Math.max(3, Math.round((maxRight - cl.cellWidth - minLeft) / cl.stepX) + 1);
      if (maxCols < 3 || maxCols > 32) continue;

      // Match all rows in this shard (including sparse first/last rows) to the template
      const matchedByRowIdx = new Map<number, MatchedRowCells>();
      for (let r = 0; r < rows.length; r++) {
        const cells = matchRowToTemplate(
          rows[r],
          minLeft,
          cl.stepX,
          cl.cellWidth,
          cl.cellHeight,
          true,
          maxCols,
          claimedAtomIds,
        );
        if (cells) {
          matchedByRowIdx.set(r, {
            row: rows[r],
            cells,
            isAnchor: anchorRowIndices.has(r),
          });
        }
      }

      // Split matched rows into vertically contiguous blocks (no intervening unrelated row, gap <= 24)
      const matchedIndices = Array.from(matchedByRowIdx.keys()).sort((a, b) => a - b);
      const blocks: MatchedRowCells[][] = [];
      let currentBlock: MatchedRowCells[] = [];
      for (let i = 0; i < matchedIndices.length; i++) {
        const rIdx = matchedIndices[i];
        const entry = matchedByRowIdx.get(rIdx)!;
        if (currentBlock.length === 0) {
          currentBlock.push(entry);
          continue;
        }
        const prev = currentBlock[currentBlock.length - 1];
        const gapY = entry.row.top - prev.row.bottom;
        const hasInterveningRow = rIdx - prev.row.index > 1;
        if (!hasInterveningRow && gapY >= -0.5 && gapY <= MAX_BODY_ROW_LINK_GAP_PX) {
          currentBlock.push(entry);
        } else {
          blocks.push(currentBlock);
          currentBlock = [entry];
        }
      }
      if (currentBlock.length > 0) blocks.push(currentBlock);

      for (let bi = 0; bi < blocks.length; bi++) {
        let bodyRows = blocks[bi];
        let headerRowEntry: MatchedRowCells | null = null;

        // If the topmost row is all-disabled while subsequent body rows contain enabled controls,
        // and the gap after row 0 is noticeably larger than the rest, promote row 0 to column header.
        if (bodyRows.length >= 3) {
          const topAllDisabled = bodyRows[0].cells.every((x) => x.atom.isDisabled === true);
          const restHasEnabled = bodyRows
            .slice(1)
            .some((r) => r.cells.some((x) => x.atom.isDisabled !== true));
          if (topAllDisabled && restHasEnabled) {
            const gap0 = bodyRows[1].row.top - bodyRows[0].row.bottom;
            const restGaps: number[] = [];
            for (let ri = 2; ri < bodyRows.length; ri++) {
              restGaps.push(bodyRows[ri].row.top - bodyRows[ri - 1].row.bottom);
            }
            const medRest = median(restGaps);
            if (gap0 - medRest >= 3) {
              headerRowEntry = bodyRows[0];
              bodyRows = bodyRows.slice(1);
            }
          }
        }

        // Validate 2D grid cardinality and column coverage
        let anchorCount = 0;
        let totalBodyCells = 0;
        let minCol = Number.POSITIVE_INFINITY;
        let maxCol = Number.NEGATIVE_INFINITY;
        const colCounts = new Map<number, number>();
        for (let ri = 0; ri < bodyRows.length; ri++) {
          if (bodyRows[ri].isAnchor) anchorCount++;
          for (let ci = 0; ci < bodyRows[ri].cells.length; ci++) {
            const col = bodyRows[ri].cells[ci].col;
            totalBodyCells++;
            if (col < minCol) minCol = col;
            if (col > maxCol) maxCol = col;
            colCounts.set(col, (colCounts.get(col) ?? 0) + 1);
          }
        }
        const colSpan = maxCol - minCol + 1;
        const minRequiredRows = colSpan <= 3 ? 3 : 2;
        if (bodyRows.length < minRequiredRows || totalBodyCells < 6 || colSpan < 3) continue;
        if (anchorCount < 2) continue;

        let multiRowCols = 0;
        for (const cnt of colCounts.values()) {
          if (cnt >= 2) multiRowCols++;
        }
        if (multiRowCols < 2) continue;

        const rowGaps: number[] = [];
        for (let ri = 1; ri < bodyRows.length; ri++) {
          rowGaps.push(round2(Math.max(0, bodyRows[ri].row.top - bodyRows[ri - 1].row.bottom)));
        }
        const medRowGap = round2(median(rowGaps));
        if (medRowGap > MAX_CELL_GAP_PX) continue;
        let consistentRowGaps = 0;
        for (let i = 0; i < rowGaps.length; i++) {
          if (Math.abs(rowGaps[i] - medRowGap) <= STEP_TOL_PX) consistentRowGaps++;
        }
        if (consistentRowGaps < Math.max(1, Math.floor(rowGaps.length / 2))) continue;

        // Detect an optional directly-above column header row (e.g. shorter weekday labels S..S)
        const firstBodyRowIdx = bodyRows[0].row.index;
        if (!headerRowEntry && firstBodyRowIdx > 0) {
          const prevRow = rows[firstBodyRowIdx - 1];
          const gapToBody = bodyRows[0].row.top - prevRow.bottom;
          if (gapToBody >= -0.5 && gapToBody <= MAX_HEADER_GAP_PX) {
            const headerCells = matchRowToTemplate(
              prevRow,
              minLeft,
              cl.stepX,
              cl.cellWidth,
              cl.cellHeight,
              false,
              maxCols,
              claimedAtomIds,
            );
            if (headerCells && headerCells.length >= Math.max(3, colSpan - 1)) {
              const allInColSpan = headerCells.every(
                (hc) => hc.col >= minCol && hc.col <= maxCol,
              );
              const distinctHeightOrDisabled =
                Math.abs(prevRow.height - cl.cellHeight) > HEIGHT_TOL_PX ||
                (headerCells.every((hc) => hc.atom.isDisabled === true) &&
                  bodyRows.some((r) => r.cells.some((x) => x.atom.isDisabled !== true)));
              // Verify horizontal overlap with body columns
              const hGapMatches = (() => {
                for (let hi = 1; hi < headerCells.length; hi++) {
                  const prevCell = headerCells[hi - 1];
                  const curCell = headerCells[hi];
                  if (curCell.col === prevCell.col + 1) {
                    const g = curCell.atom.rect.left - prevCell.atom.rect.right;
                    if (Math.abs(g - cl.colGap) > STEP_TOL_PX) return false;
                  }
                }
                return true;
              })();
              const headerBounds = computeAtomsBounds(headerCells.map((hc) => hc.atom));
              const bodyBoundsCheck = computeAtomsBounds(
                bodyRows.flatMap((r) => r.cells.map((x) => x.atom)),
              );
              const alignsHorizontally =
                horizontalRectOverlap(headerBounds, bodyBoundsCheck) >=
                Math.min(headerBounds.width, bodyBoundsCheck.width) * 0.75;
              if (allInColSpan && distinctHeightOrDisabled && hGapMatches && alignsHorizontally) {
                headerRowEntry = {
                  row: prevRow,
                  cells: headerCells,
                  isAnchor: false,
                };
              }
            }
          }
        }

        const bodyAtomIds = new Set<string>();
        const headerAtomIds = new Set<string>();
        const bodyAtoms: VisualAtom[] = [];
        const allAtoms: VisualAtom[] = [];

        if (headerRowEntry) {
          for (let ci = 0; ci < headerRowEntry.cells.length; ci++) {
            const a = headerRowEntry.cells[ci].atom;
            headerAtomIds.add(a.id);
            allAtoms.push(a);
            claimedAtomIds.add(a.id);
          }
        }
        for (let ri = 0; ri < bodyRows.length; ri++) {
          for (let ci = 0; ci < bodyRows[ri].cells.length; ci++) {
            const a = bodyRows[ri].cells[ci].atom;
            bodyAtomIds.add(a.id);
            bodyAtoms.push(a);
            allAtoms.push(a);
            claimedAtomIds.add(a.id);
          }
        }

        const bodyBounds = computeAtomsBounds(bodyAtoms);
        const bounds = computeAtomsBounds(allAtoms);
        const members: PendingGrid['members'] = [];
        if (headerRowEntry) {
          for (let ci = 0; ci < headerRowEntry.cells.length; ci++) {
            const cell = headerRowEntry.cells[ci];
            members.push({
              atomId: cell.atom.id,
              role: 'header',
              rowIndex: -1,
              colIndex: cell.col - minCol,
            });
          }
        }
        for (let ri = 0; ri < bodyRows.length; ri++) {
          for (let ci = 0; ci < bodyRows[ri].cells.length; ci++) {
            const cell = bodyRows[ri].cells[ci];
            members.push({
              atomId: cell.atom.id,
              role: 'body',
              rowIndex: ri,
              colIndex: cell.col - minCol,
            });
          }
        }
        pendingGrids.push({
          bounds,
          bodyBounds,
          originX: round2(minLeft + minCol * cl.stepX),
          stepX: cl.stepX,
          colCount: colSpan,
          cellWidth: cl.cellWidth,
          cellHeight: cl.cellHeight,
          horizontalGapPx: cl.colGap,
          verticalGapPx: medRowGap,
          isFlushHorizontal: cl.colGap >= -0.5 && cl.colGap <= 1.5,
          isFlushVertical: medRowGap >= -0.5 && medRowGap <= 1.5,
          headerAtomIds,
          bodyAtomIds,
          members,
        });
      }
    }
  }

  pendingGrids.sort(
    (a, b) =>
      a.bodyBounds.top - b.bodyBounds.top ||
      a.bodyBounds.left - b.bodyBounds.left ||
      a.bodyBounds.width - b.bodyBounds.width ||
      a.bodyBounds.height - b.bodyBounds.height ||
      a.bounds.top - b.bounds.top ||
      a.bounds.left - b.bounds.left,
  );

  const grids: RegularGridPartition[] = [];
  const membershipByAtomId = new Map<string, RegularGridMembership>();
  for (let gi = 0; gi < pendingGrids.length; gi++) {
    const p = pendingGrids[gi];
    const partition: RegularGridPartition = {
      id: `RG-${gi + 1}`,
      bounds: p.bounds,
      bodyBounds: p.bodyBounds,
      originX: p.originX,
      stepX: p.stepX,
      colCount: p.colCount,
      cellWidth: p.cellWidth,
      cellHeight: p.cellHeight,
      horizontalGapPx: p.horizontalGapPx,
      verticalGapPx: p.verticalGapPx,
      isFlushHorizontal: p.isFlushHorizontal,
      isFlushVertical: p.isFlushVertical,
      headerAtomIds: p.headerAtomIds,
      bodyAtomIds: p.bodyAtomIds,
    };
    grids.push(partition);
    for (let mi = 0; mi < p.members.length; mi++) {
      const m = p.members[mi];
      membershipByAtomId.set(m.atomId, {
        grid: partition,
        role: m.role,
        rowIndex: m.rowIndex,
        colIndex: m.colIndex,
      });
    }
  }

  return { grids, membershipByAtomId };
}
