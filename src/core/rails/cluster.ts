import { round2 } from '../geometry.js';
import { compareCanonicalStrings } from '../order.js';
import type { Axis, EdgeType } from '../types/base.js';
import type { EdgeBinding, PixelRail } from '../types/l0/rail.js';

/**
 * Binary search: first index i where rails[i].coord >= target. O(log R).
 */
export function lowerBoundRail(rails: readonly PixelRail[], target: number): number {
  let lo = 0;
  let hi = rails.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (rails[mid].coord < target) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  return lo;
}

/**
 * Binary search: first index i where rails[i].coord > target. O(log R).
 */
export function upperBoundRail(rails: readonly PixelRail[], target: number): number {
  let lo = 0;
  let hi = rails.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (rails[mid].coord <= target) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  return lo;
}

/**
 * Deterministic complete-linkage sparse 1D coordinate rail builder.
 *
 * Every member in a rail is guaranteed to be within `maxSpan = alignTolerancePx * 2`
 * of every other member in the same rail (bounded diameter, preventing drift chains
 * like 0, 1.4, 2.8, 4.2 from smearing into a single mega-rail), with median coordinate
 * as a robust center.
 */
export function buildSparseRails(
  bindings: readonly EdgeBinding[],
  axis: Axis,
  edge: EdgeType,
  alignTolerancePx: number,
  idPrefix: string,
): PixelRail[] {
  if (bindings.length === 0) return [];
  const sorted = [...bindings].sort(
    (a, b) => a.coord - b.coord || compareCanonicalStrings(a.atomId, b.atomId),
  );
  const maxDiameter = alignTolerancePx * 2;
  const rails: PixelRail[] = [];

  let cluster: EdgeBinding[] = [sorted[0]];
  let clusterMin = sorted[0].coord;

  const flush = () => {
    const distinctAtoms = new Set(cluster.map((m) => m.atomId));
    const distinctRegions = new Set(cluster.map((m) => m.regionId));
    const midIdx = Math.floor(cluster.length / 2);
    const medianCoord =
      cluster.length % 2 === 1
        ? cluster[midIdx].coord
        : (cluster[midIdx - 1].coord + cluster[midIdx].coord) / 2;

    rails.push({
      id: `${idPrefix}-${rails.length + 1}`,
      axis,
      edge,
      coord: round2(medianCoord),
      minCoord: round2(clusterMin),
      maxCoord: round2(cluster[cluster.length - 1].coord),
      weight: distinctAtoms.size,
      distinctRegionCount: distinctRegions.size,
      members: cluster,
    });
  };

  for (let i = 1; i < sorted.length; i++) {
    const item = sorted[i];
    if (item.coord - clusterMin <= maxDiameter) {
      cluster.push(item);
    } else {
      flush();
      cluster = [item];
      clusterMin = item.coord;
    }
  }
  flush();

  return rails;
}

/**
 * Index each edge separately so every lookup can reuse the original atom ID.
 */
export function indexRails(rails: readonly PixelRail[]): Map<string, PixelRail> {
  const byId = new Map<string, PixelRail>();
  for (const rail of rails) {
    for (const member of rail.members) byId.set(member.atomId, rail);
  }
  return byId;
}
