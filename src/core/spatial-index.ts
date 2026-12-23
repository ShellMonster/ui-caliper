import { compareCanonicalStrings } from './finding-collector.js';
import type { BoxRect } from './types.js';

/**
 * 4-vertex 2D oriented bounding quad: `[x0, y0, x1, y1, x2, y2, x3, y3]` in clockwise or counter-clockwise order.
 */
export type OrientedQuad = readonly [
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
];

export interface SpatialItem<T> {
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
  readonly orderKey: string | number;
  readonly value: T;
}

export interface SpatialQueryResult<T> {
  readonly values: T[];
  readonly truncated: boolean;
  /** Leaf entries visited, including rejected entries. maxResults limits hits only. */
  readonly examined: number;
  readonly predicateCalls: number;
  readonly nodesVisited: number;
}

interface RTreeNode<T> {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  readonly leaf: boolean;
  readonly children?: readonly RTreeNode<T>[];
  readonly items?: readonly SpatialItem<T>[];
}

export interface SpatialIndex<T> {
  readonly size: number;
  queryRect(
    minX: number,
    minY: number,
    maxX: number,
    maxY: number,
    maxResults?: number,
    predicate?: (candidate: T) => boolean,
  ): T[];
  queryRectWithStats(
    minX: number,
    minY: number,
    maxX: number,
    maxY: number,
    maxResults?: number,
    predicate?: (candidate: T) => boolean,
  ): SpatialQueryResult<T>;
  queryNearestInDirection(
    origin: BoxRect,
    direction: 'left' | 'right' | 'top' | 'bottom',
    predicate: (candidate: T) => boolean,
    maxDistance?: number,
  ): { readonly item: T; readonly gap: number } | null;
}

const DEFAULT_NODE_CAPACITY = 16;

function spatialOrderKey<T>(item: SpatialItem<T>): string {
  return typeof item.orderKey === 'number' ? String(item.orderKey) : item.orderKey;
}

function computeNodeBounds<T>(
  nodes: readonly RTreeNode<T>[],
): { minX: number; minY: number; maxX: number; maxY: number } {
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i];
    if (n.minX < minX) minX = n.minX;
    if (n.minY < minY) minY = n.minY;
    if (n.maxX > maxX) maxX = n.maxX;
    if (n.maxY > maxY) maxY = n.maxY;
  }
  return { minX, minY, maxX, maxY };
}

function computeItemsBounds<T>(
  items: readonly SpatialItem<T>[],
): { minX: number; minY: number; maxX: number; maxY: number } {
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    if (it.minX < minX) minX = it.minX;
    if (it.minY < minY) minY = it.minY;
    if (it.maxX > maxX) maxX = it.maxX;
    if (it.maxY > maxY) maxY = it.maxY;
  }
  return { minX, minY, maxX, maxY };
}

/**
 * Builds a zero-dependency Sort-Tile-Recursive (STR) packed static R-Tree in O(N log N).
 * Handles extreme UI scale disparities (16px icons alongside 2560px full-bleed headers)
 * without any fixed grid bucket-width tuning, supporting both fast overlap broad-phase
 * queries and 4-way nearest visible neighbor lookups.
 */
export function buildSpatialIndex<T>(
  rawItems: readonly SpatialItem<T>[],
  nodeCapacity = DEFAULT_NODE_CAPACITY,
): SpatialIndex<T> {
  const cap = Math.max(4, Math.min(64, Math.floor(nodeCapacity)));
  const count = rawItems.length;

  const orderKeys = new Set<string>();
  for (let index = 0; index < rawItems.length; index++) {
    const orderKey = rawItems[index].orderKey;
    if (typeof orderKey === 'string') {
      if (orderKey.length === 0) {
        throw new RangeError(`SpatialItem at index ${index} has an empty orderKey`);
      }
    } else if (typeof orderKey !== 'number' || !Number.isFinite(orderKey)) {
      throw new TypeError(`SpatialItem at index ${index} must have a finite string or number orderKey`);
    }
    const normalizedOrderKey = spatialOrderKey(rawItems[index]);
    if (orderKeys.has(normalizedOrderKey)) {
      throw new RangeError(`SpatialItem orderKey must be unique: ${normalizedOrderKey}`);
    }
    orderKeys.add(normalizedOrderKey);
  }

  if (count === 0) {
    return {
      size: 0,
      queryRect: () => [],
      queryRectWithStats: () => ({ values: [], truncated: false, examined: 0, predicateCalls: 0, nodesVisited: 0 }),
      queryNearestInDirection: () => null,
    };
  }

  // Pack leaf nodes with STR (Sort by midX into sqrt(leafCount) vertical slices, then sort each slice by midY)
  const leafCount = Math.ceil(count / cap);
  const sliceCount = Math.max(1, Math.ceil(Math.sqrt(leafCount)));
  const sliceSize = Math.ceil(count / sliceCount);

  const compareSpatialItems = (a: SpatialItem<T>, b: SpatialItem<T>): number =>
    (a.minX + a.maxX) - (b.minX + b.maxX) ||
    (a.minY + a.maxY) - (b.minY + b.maxY) ||
    a.minX - b.minX ||
    a.minY - b.minY ||
    a.maxX - b.maxX ||
    a.maxY - b.maxY ||
    compareCanonicalStrings(spatialOrderKey(a), spatialOrderKey(b));

  const sortedByX = [...rawItems].sort(compareSpatialItems);

  let level: RTreeNode<T>[] = [];
  for (let s = 0; s < sortedByX.length; s += sliceSize) {
    const slice = sortedByX.slice(s, Math.min(s + sliceSize, sortedByX.length));
    slice.sort(
      (a, b) =>
        (a.minY + a.maxY) - (b.minY + b.maxY) ||
        compareCanonicalStrings(spatialOrderKey(a), spatialOrderKey(b)),
    );
    for (let i = 0; i < slice.length; i += cap) {
      const chunk = slice.slice(i, Math.min(i + cap, slice.length));
      const b = computeItemsBounds(chunk);
      level.push({
        minX: b.minX,
        minY: b.minY,
        maxX: b.maxX,
        maxY: b.maxY,
        leaf: true,
        items: chunk,
      });
    }
  }

  // Pack upper internal levels bottom-up with STR until a single root remains
  while (level.length > 1) {
    const parentCount = Math.ceil(level.length / cap);
    const parentSlices = Math.max(1, Math.ceil(Math.sqrt(parentCount)));
    const parentSliceSize = Math.ceil(level.length / parentSlices);
    level.sort((a, b) => (a.minX + a.maxX) - (b.minX + b.maxX));

    const nextLevel: RTreeNode<T>[] = [];
    for (let s = 0; s < level.length; s += parentSliceSize) {
      const slice = level.slice(s, Math.min(s + parentSliceSize, level.length));
      slice.sort((a, b) => (a.minY + a.maxY) - (b.minY + b.maxY));
      for (let i = 0; i < slice.length; i += cap) {
        const chunk = slice.slice(i, Math.min(i + cap, slice.length));
        const b = computeNodeBounds(chunk);
        nextLevel.push({
          minX: b.minX,
          minY: b.minY,
          maxX: b.maxX,
          maxY: b.maxY,
          leaf: false,
          children: chunk,
        });
      }
    }
    level = nextLevel;
  }

  const root = level[0];

  const queryRectWithStats = (
    minX: number,
    minY: number,
    maxX: number,
    maxY: number,
    maxResults = 128,
    predicate?: (candidate: T) => boolean,
  ): SpatialQueryResult<T> => {
    const results: T[] = [];
    const stack: RTreeNode<T>[] = [root];
    let examined = 0;
    let predicateCalls = 0;
    let nodesVisited = 0;
    let truncated = false;
    while (stack.length > 0 && results.length < maxResults) {
      const node = stack.pop()!;
      nodesVisited++;
      if (node.maxX < minX || node.minX > maxX || node.maxY < minY || node.minY > maxY) {
        continue;
      }
      if (node.leaf && node.items) {
        for (let i = 0; i < node.items.length; i++) {
          const it = node.items[i];
          examined++;
          if (it.maxX >= minX && it.minX <= maxX && it.maxY >= minY && it.minY <= maxY) {
            if (predicate) {
              predicateCalls++;
              if (!predicate(it.value)) continue;
            }
            results.push(it.value);
            if (results.length >= maxResults) {
              truncated = i + 1 < node.items.length || stack.length > 0;
              break;
            }
          }
        }
      } else if (node.children) {
        for (let i = node.children.length - 1; i >= 0; i--) {
          stack.push(node.children[i]);
        }
      }
    }
    return { values: results, truncated, examined, predicateCalls, nodesVisited };
  };

  const queryRect = (
    minX: number,
    minY: number,
    maxX: number,
    maxY: number,
    maxResults = 128,
    predicate?: (candidate: T) => boolean,
  ): T[] => queryRectWithStats(minX, minY, maxX, maxY, maxResults, predicate).values;

  const queryNearestInDirection = (
    origin: BoxRect,
    direction: 'left' | 'right' | 'top' | 'bottom',
    predicate: (candidate: T) => boolean,
    maxDistance = 160,
  ): { readonly item: T; readonly gap: number } | null => {
    let bestItem: T | null = null;
    let bestGap = maxDistance + 0.001;
    let bestOrderKey = '';

    const minX =
      direction === 'left'
        ? origin.left - maxDistance
        : direction === 'right'
          ? origin.right - 0.5
          : origin.left;
    const maxX =
      direction === 'right'
        ? origin.right + maxDistance
        : direction === 'left'
          ? origin.left + 0.5
          : origin.right;
    const minY =
      direction === 'top'
        ? origin.top - maxDistance
        : direction === 'bottom'
          ? origin.bottom - 0.5
          : origin.top;
    const maxY =
      direction === 'bottom'
        ? origin.bottom + maxDistance
        : direction === 'top'
          ? origin.top + 0.5
          : origin.bottom;

    const stack: RTreeNode<T>[] = [root];
    while (stack.length > 0) {
      const node = stack.pop()!;
      if (node.maxX < minX || node.minX > maxX || node.maxY < minY || node.minY > maxY) {
        continue;
      }
      // Best-so-far distance pruning on node bounds
      if (direction === 'right' && node.minX - origin.right > bestGap) continue;
      if (direction === 'left' && origin.left - node.maxX > bestGap) continue;
      if (direction === 'bottom' && node.minY - origin.bottom > bestGap) continue;
      if (direction === 'top' && origin.top - node.maxY > bestGap) continue;

      if (node.leaf && node.items) {
        for (let i = 0; i < node.items.length; i++) {
          const it = node.items[i];
          let gap: number;
          if (direction === 'right') {
            if (it.minX < origin.right - 0.5) continue;
            if (Math.min(it.maxY, origin.bottom) - Math.max(it.minY, origin.top) <= 0) continue;
            gap = Math.max(0, it.minX - origin.right);
          } else if (direction === 'left') {
            if (it.maxX > origin.left + 0.5) continue;
            if (Math.min(it.maxY, origin.bottom) - Math.max(it.minY, origin.top) <= 0) continue;
            gap = Math.max(0, origin.left - it.maxX);
          } else if (direction === 'bottom') {
            if (it.minY < origin.bottom - 0.5) continue;
            if (Math.min(it.maxX, origin.right) - Math.max(it.minX, origin.left) <= 0) continue;
            gap = Math.max(0, it.minY - origin.bottom);
          } else {
            if (it.maxY > origin.top + 0.5) continue;
            if (Math.min(it.maxX, origin.right) - Math.max(it.minX, origin.left) <= 0) continue;
            gap = Math.max(0, origin.top - it.maxY);
          }
          const orderKey = spatialOrderKey(it);
          if (
            (gap < bestGap || (gap === bestGap && (bestItem === null || compareCanonicalStrings(orderKey, bestOrderKey) < 0))) &&
            predicate(it.value)
          ) {
            bestGap = gap;
            bestItem = it.value;
            bestOrderKey = orderKey;
          }
        }
      } else if (node.children) {
        for (let i = node.children.length - 1; i >= 0; i--) {
          stack.push(node.children[i]);
        }
      }
    }

    return bestItem !== null ? { item: bestItem, gap: Math.round(bestGap * 100) / 100 } : null;
  };

  return {
    size: count,
    queryRect,
    queryRectWithStats,
    queryNearestInDirection,
  };
}

/**
 * Exact 2D Euclidean Signed Distance Field (Inigo Quilez `sdRoundedBox`) for a rounded rectangle.
 *
 * Returns:
 *  - `< 0` inside the rounded shape (`-d` is exact Euclidean distance to the nearest wall or corner arc)
 *  - `0` on the boundary
 *  - `> 0` outside the rounded shape (e.g. clipped rounded corner triangle)
 */
export function sdRoundedBox(
  px: number,
  py: number,
  cx: number,
  cy: number,
  hx: number,
  hy: number,
  radius: number,
): number {
  const rr = Math.max(0, Math.min(radius, hx, hy));
  const qx = Math.abs(px - cx) - hx + rr;
  const qy = Math.abs(py - cy) - hy + rr;
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - rr;
}

export function rectToOrientedQuad(rect: BoxRect): OrientedQuad {
  return [
    rect.left,
    rect.top,
    rect.right,
    rect.top,
    rect.right,
    rect.bottom,
    rect.left,
    rect.bottom,
  ];
}

export interface ObbIntersectionResult {
  readonly intersects: boolean;
  /** Minimum Translation Vector (MTV) penetration depth in logical px/pt/dp (0 when separated). */
  readonly penetrationDepth: number;
}

/**
 * Narrow-phase 2D Separating Axis Theorem (SAT) intersection test for convex 4-vertex quads (OBB / skewed boxes).
 *
 * When neither element carries a CSS rotation/skew (`orientedQuad`), falls back immediately to O(1) AABB overlap.
 * Eliminates false-positive collisions caused by inflated axis-aligned `getBoundingClientRect()` boxes on
 * CSS `transform: rotate(...)` / `skew(...)` elements (e.g. angled chart labels, corner ribbons, tilted badges).
 */
export function obbIntersects(
  rectA: BoxRect,
  quadA: OrientedQuad | undefined,
  rectB: BoxRect,
  quadB: OrientedQuad | undefined,
): ObbIntersectionResult {
  // Fast broad-phase AABB rejection
  const ox = Math.min(rectA.right, rectB.right) - Math.max(rectA.left, rectB.left);
  const oy = Math.min(rectA.bottom, rectB.bottom) - Math.max(rectA.top, rectB.top);
  if (ox <= 0 || oy <= 0) {
    return { intersects: false, penetrationDepth: 0 };
  }

  // Axis-aligned fast path (zero overhead when neither element is rotated/skewed)
  if (!quadA && !quadB) {
    return { intersects: true, penetrationDepth: Math.min(ox, oy) };
  }

  const qa = quadA ?? rectToOrientedQuad(rectA);
  const qb = quadB ?? rectToOrientedQuad(rectB);

  let minOverlap = Number.POSITIVE_INFINITY;

  const testQuadAxes = (q: OrientedQuad): boolean => {
    for (let i = 0; i < 4; i++) {
      const x1 = q[i * 2];
      const y1 = q[i * 2 + 1];
      const next = (i + 1) & 3;
      const x2 = q[next * 2];
      const y2 = q[next * 2 + 1];
      const ex = x2 - x1;
      const ey = y2 - y1;
      const len = Math.hypot(ex, ey);
      if (len < 1e-6) continue;
      // Unit normal perpendicular to edge
      const nx = -ey / len;
      const ny = ex / len;

      let minA = Number.POSITIVE_INFINITY;
      let maxA = Number.NEGATIVE_INFINITY;
      let minB = Number.POSITIVE_INFINITY;
      let maxB = Number.NEGATIVE_INFINITY;

      for (let v = 0; v < 4; v++) {
        const pA = qa[v * 2] * nx + qa[v * 2 + 1] * ny;
        if (pA < minA) minA = pA;
        if (pA > maxA) maxA = pA;
        const pB = qb[v * 2] * nx + qb[v * 2 + 1] * ny;
        if (pB < minB) minB = pB;
        if (pB > maxB) maxB = pB;
      }

      const overlap = Math.min(maxA, maxB) - Math.max(minA, minB);
      if (overlap <= 0) {
        return false; // Separating axis found -> guaranteed disjoint!
      }
      if (overlap < minOverlap) {
        minOverlap = overlap;
      }
    }
    return true;
  };

  if (!testQuadAxes(qa) || !testQuadAxes(qb)) {
    return { intersects: false, penetrationDepth: 0 };
  }

  return {
    intersects: true,
    penetrationDepth: Number.isFinite(minOverlap) ? Math.round(minOverlap * 100) / 100 : 0,
  };
}
