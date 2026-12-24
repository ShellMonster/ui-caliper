import { makeBoxRect, median, round2 } from '../geometry.js';
import { pickLang } from '../i18n.js';
import type { VisualAtom } from '../types/atom.js';
import type { ReportLang } from '../types/base.js';
import type { BoxRect } from '../types/bounds.js';

export interface GridUnexpectedHoleComparison {
  readonly kind: 'grid-unexpected-hole';
  readonly affectsScore: false;
  readonly affectsGate: false;
  readonly containerKey: string;
  readonly rowIndex: number;
  readonly colIndex: number;
  readonly rowCount: number;
  readonly colCount: number;
  readonly holeRect: BoxRect;
  readonly peerAtomIds: readonly string[];
  readonly message: string;
}

const ALIGN_TOL_PX = 8;
const MAX_HOLES_PER_CONTAINER = 4;
const MAX_TOTAL_HOLES = 32;
const MAX_GRID_ROWS = 64;
const MAX_GRID_COLS = 32;
const MAX_CELL_CHECKS_PER_CONTAINER = 256;

/**
 * O(n log n) coordinate clustering using O(1) median on contiguous sorted slices
 * (zero per-item re-sorting or inner allocations).
 */
function clusterCoords(coords: readonly number[], tolerance: number): number[] {
  if (coords.length === 0) return [];
  const sorted = [...coords].sort((a, b) => a - b);
  const centers: number[] = [];
  let start = 0;
  for (let i = 1; i <= sorted.length; i++) {
    const count = i - start;
    const mid = start + (count >> 1);
    const currentMedian =
      (count & 1) === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
    if (i === sorted.length || sorted[i] - currentMedian > tolerance) {
      centers.push(round2(currentMedian));
      start = i;
    }
  }
  return centers;
}

function nearestIndex(tracks: readonly number[], coord: number, tolerance: number): number {
  let bestIdx = -1;
  let bestDist = Number.POSITIVE_INFINITY;
  for (let i = 0; i < tracks.length; i++) {
    const d = Math.abs(tracks[i] - coord);
    if (d <= tolerance && d < bestDist) {
      bestDist = d;
      bestIdx = i;
    }
  }
  return bestIdx;
}

/**
 * Pure sparse, bounded structural comparison for `grid-unexpected-hole`:
 * Detects empty cell holes on **non-last rows** of a uniform multi-row grid
 * (`>= 2` rows, `>= 2` columns, same container parent).
 *
 * Excludes:
 * - Last-row trailing orphan slots (expected in paginated/odd-count lists).
 * - Multi-column / multi-row spanning items (`width > 1.35 * medianWidth` or `height > 1.35 * medianHeight`).
 * - Masonry / staggered multi-column layouts where distinct top tracks vertically overlap
 *   (`rowTracks[r] < rowTracks[r - 1] + medH - ALIGN_TOL_PX`) or have irregular row pitches.
 * - Virtualized / carousel / horizontal-scroll containers.
 * - Uses sparse occupancy keys and strict row/col/cell-check caps (no dense rows×cols blowup).
 *
 * Independent structural observation — never mutates T0 `gridScore` or `LayoutFinding`.
 */
export function analyzeGridUnexpectedHoles(
  atoms: readonly VisualAtom[],
  lang: ReportLang = 'zh',
): readonly GridUnexpectedHoleComparison[] {
  const byContainer = new Map<string, VisualAtom[]>();

  for (const atom of atoms) {
    if (atom.carousel || atom.horizontalScroll || atom.isFloatingTool || atom.isEdgeHandle) {
      continue;
    }
    const parentId = atom.siblingContainerId ?? atom.directParentId;
    if (!parentId) continue;
    if (atom.kind !== 'card' && atom.kind !== 'control') continue;
    const key = `${atom.regionId}|${parentId}|${atom.kind}`;
    const group = byContainer.get(key) ?? [];
    group.push(atom);
    byContainer.set(key, group);
  }

  const holes: GridUnexpectedHoleComparison[] = [];
  const sortedKeys = [...byContainer.keys()].sort();

  for (const containerKey of sortedKeys) {
    if (holes.length >= MAX_TOTAL_HOLES) break;
    const group = byContainer.get(containerKey)!;
    if (group.length < 3) continue;

    const widths = group.map((a) => a.rect.width);
    const heights = group.map((a) => a.rect.height);
    const medW = median(widths);
    const medH = median(heights);
    if (medW < 24 || medH < 20) continue;

    // Exclude grids containing spanning items or heterogeneous item sizes
    let hasSpanOrMasonry = false;
    for (const a of group) {
      if (
        a.rect.width > medW * 1.35 ||
        a.rect.width < medW * 0.65 ||
        a.rect.height > medH * 1.35 ||
        a.rect.height < medH * 0.65
      ) {
        hasSpanOrMasonry = true;
        break;
      }
    }
    if (hasSpanOrMasonry) continue;

    const colTracks = clusterCoords(
      group.map((a) => a.rect.left),
      ALIGN_TOL_PX,
    );
    const rowTracks = clusterCoords(
      group.map((a) => a.rect.top),
      ALIGN_TOL_PX,
    );

    if (
      colTracks.length < 2 ||
      rowTracks.length < 2 ||
      colTracks.length > MAX_GRID_COLS ||
      rowTracks.length > MAX_GRID_ROWS
    ) {
      continue;
    }

    // Reject staggered / masonry multi-column flows:
    // 1. In a uniform CSS Grid, consecutive row tracks CANNOT overlap vertically.
    //    For example, (0,0),(90,0),(0,60),(90,75) with height 50 has rowTracks [0, 60, 75]
    //    where 75 < 60 + 50 - 8 = 102 -> staggered masonry, NOT a grid hole!
    let staggeredRows = false;
    for (let r = 1; r < rowTracks.length; r++) {
      if (rowTracks[r] < rowTracks[r - 1] + medH - ALIGN_TOL_PX) {
        staggeredRows = true;
        break;
      }
    }
    if (staggeredRows) continue;

    // 1b. Reject staggered brick-layout horizontal tracks where adjacent column tracks overlap
    //     within a single card width (e.g. row 0 at [0, 120, 240] and row 1 at [60, 180, 300]).
    let overlappingCols = false;
    for (let c = 1; c < colTracks.length; c++) {
      if (colTracks[c] < colTracks[c - 1] + medW - ALIGN_TOL_PX) {
        overlappingCols = true;
        break;
      }
    }
    if (overlappingCols) continue;

    // 2. Reject irregular column pitches
    if (colTracks.length >= 3) {
      const colPitches: number[] = [];
      for (let c = 1; c < colTracks.length; c++) {
        colPitches.push(colTracks[c] - colTracks[c - 1]);
      }
      const medColPitch = median(colPitches);
      if (colPitches.some((p) => Math.abs(p - medColPitch) > Math.max(12, medColPitch * 0.15))) {
        continue;
      }
    }

    // 3. Reject irregular row pitches (staggered/section-broken stacks)
    if (rowTracks.length >= 3) {
      const rowPitches: number[] = [];
      for (let r = 1; r < rowTracks.length; r++) {
        rowPitches.push(rowTracks[r] - rowTracks[r - 1]);
      }
      const medRowPitch = median(rowPitches);
      if (rowPitches.some((p) => Math.abs(p - medRowPitch) > Math.max(12, medRowPitch * 0.2))) {
        continue;
      }
    }

    // Sparse occupancy indexing (avoids dense rows*cols matrix allocation)
    const colCount = colTracks.length;
    const rowCount = rowTracks.length;
    const occupiedCells = new Set<number>();
    const rowCounts = new Int32Array(rowCount);
    const colCounts = new Int32Array(colCount);
    let highestOccupiedRow = -1;
    let hasCollision = false;

    for (const a of group) {
      const r = nearestIndex(rowTracks, a.rect.top, ALIGN_TOL_PX);
      const c = nearestIndex(colTracks, a.rect.left, ALIGN_TOL_PX);
      if (r < 0 || c < 0) {
        hasCollision = true;
        break;
      }
      const cellKey = r * colCount + c;
      if (occupiedCells.has(cellKey)) {
        hasCollision = true;
        break;
      }
      occupiedCells.add(cellKey);
      rowCounts[r]++;
      colCounts[c]++;
      if (r > highestOccupiedRow) highestOccupiedRow = r;
    }
    if (hasCollision || occupiedCells.size !== group.length) continue;

    // Reject staggered/offset-row brick layouts with zero cross-row vertical column alignment
    // (every column populated by at most 1 row, or consecutive multi-item rows sharing 0 columns).
    let maxColOcc = 0;
    for (let c = 0; c < colCount; c++) {
      if (colCounts[c] > maxColOcc) maxColOcc = colCounts[c];
    }
    if (maxColOcc < 2) continue;

    let hasStaggeredDisjointRows = false;
    for (let r = 1; r < rowCount; r++) {
      if (rowCounts[r - 1] < 2 || rowCounts[r] < 2) continue;
      let sharedCols = 0;
      for (let c = 0; c < colCount; c++) {
        if (occupiedCells.has((r - 1) * colCount + c) && occupiedCells.has(r * colCount + c)) {
          sharedCols++;
          break;
        }
      }
      if (sharedCols === 0) {
        hasStaggeredDisjointRows = true;
        break;
      }
    }
    if (hasStaggeredDisjointRows) continue;

    // Inspect non-last rows strictly within bounded cell-check budget
    let containerHoleCount = 0;
    let cellChecks = 0;
    const peerAtomIds = group.map((a) => a.id).sort();

    for (
      let r = 0;
      r < rowCount - 1 &&
      containerHoleCount < MAX_HOLES_PER_CONTAINER &&
      holes.length < MAX_TOTAL_HOLES &&
      cellChecks < MAX_CELL_CHECKS_PER_CONTAINER;
      r++
    ) {
      if (rowCounts[r] === 0 || rowCounts[r] === colCount || highestOccupiedRow <= r) continue;

      for (
        let c = 0;
        c < colCount &&
        containerHoleCount < MAX_HOLES_PER_CONTAINER &&
        holes.length < MAX_TOTAL_HOLES &&
        cellChecks < MAX_CELL_CHECKS_PER_CONTAINER;
        c++
      ) {
        cellChecks++;
        if (occupiedCells.has(r * colCount + c)) continue;
        // Column must be populated in at least one other row
        if (colCounts[c] <= 0) continue;

        const holeRect = makeBoxRect(
          colTracks[c],
          rowTracks[r],
          colTracks[c] + medW,
          rowTracks[r] + medH,
        );
        containerHoleCount++;
        holes.push({
          kind: 'grid-unexpected-hole',
          affectsScore: false,
          affectsGate: false,
          containerKey,
          rowIndex: r,
          colIndex: c,
          rowCount,
          colCount,
          holeRect,
          peerAtomIds,
          message: pickLang(
            lang,
            `等宽多行网格的非末行存在意外空洞：第 ${r + 1} 行第 ${c + 1} 列为空（共 ${rowCount}×${colCount} 网格）`,
            `Unexpected hole in uniform multi-row grid on non-last row ${r + 1}, column ${c + 1} (${rowCount}x${colCount} grid)`,
          ),
        });
      }
    }
  }

  return holes;
}
