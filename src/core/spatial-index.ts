import { compareCanonicalStrings } from './order.js';
import {
  computeDirectionalCorridor,
  directionalItemGap,
  directionalNodeLowerBound,
  runBoundedTraversal,
  type RTreeNode,
  type SearchDirection,
  type SpatialItem,
  type SpatialQueryBudget,
  type SpatialStopReason,
} from './spatial-traversal.js';
import type { BoxRect } from './types/bounds.js';

export type { SpatialItem, SpatialQueryBudget, SpatialStopReason };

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

export interface SpatialQueryResult<T> {
  readonly values: T[];
  readonly truncated: boolean;
  /** Leaf entries visited, including rejected entries. maxResults limits hits only. */
  readonly examined: number;
  readonly predicateCalls: number;
  readonly nodesVisited: number;
}

export interface BoundedQueryOptions<T> {
  readonly maxResults?: number;
  readonly maxNodesVisited?: number;
  readonly maxEntriesVisited?: number;
  readonly maxPredicateCalls?: number;
  readonly predicate?: (candidate: T) => boolean;
  readonly budget?: SpatialQueryBudget;
}

export interface BoundedRectQueryResult<T> {
  readonly items: T[];
  readonly complete: boolean;
  readonly reason?: SpatialStopReason;
  readonly nodesVisited: number;
  readonly entriesVisited: number;
  readonly predicateCalls: number;
}

export interface BoundedNearestOptions {
  readonly maxDistance?: number;
  readonly maxNodesVisited?: number;
  readonly maxEntriesVisited?: number;
  readonly maxPredicateCalls?: number;
  readonly budget?: SpatialQueryBudget;
}

export interface BoundedNearestHit<T> {
  readonly item: T;
  readonly gap: number;
}

export interface BoundedNearestQueryResult<T> {
  readonly items: readonly BoundedNearestHit<T>[];
  readonly best: BoundedNearestHit<T> | null;
  readonly complete: boolean;
  readonly reason?: Exclude<SpatialStopReason, 'max-results'>;
  readonly nodesVisited: number;
  readonly entriesVisited: number;
  readonly predicateCalls: number;
}

export const DEFAULT_SPATIAL_MAX_RESULTS = 128;
export const DEFAULT_SPATIAL_MAX_NODES = 256;
export const DEFAULT_SPATIAL_MAX_ENTRIES = 384;
export const DEFAULT_SPATIAL_MAX_PREDICATE_CALLS = 384;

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
    direction: SearchDirection,
    predicate: (candidate: T) => boolean,
    maxDistance?: number,
  ): { readonly item: T; readonly gap: number } | null;
}

/**
 * Internal extended spatial index exposing visit-bounded rect and directional
 * nearest queries without altering the public `SpatialIndex<T>` SDK contract.
 */
export interface BoundedSpatialIndex<T> extends SpatialIndex<T> {
  queryBounded(
    minX: number,
    minY: number,
    maxX: number,
    maxY: number,
    options?: BoundedQueryOptions<T>,
  ): BoundedRectQueryResult<T>;
  nearestBounded(
    origin: BoxRect,
    direction: SearchDirection,
    predicate: (candidate: T) => boolean,
    options?: BoundedNearestOptions,
  ): BoundedNearestQueryResult<T>;
}

export function isBoundedSpatialIndex<T>(index: SpatialIndex<T>): index is BoundedSpatialIndex<T> {
  const candidate = index as Partial<BoundedSpatialIndex<T>>;
  return (
    typeof candidate.queryBounded === 'function' &&
    typeof candidate.nearestBounded === 'function'
  );
}

/**
 * Safely runs a visit-bounded rect query against any `SpatialIndex<T>`, using native
 * `queryBounded` when available and falling back to public `queryRectWithStats` for
 * external callers that pass a plain `SpatialIndex<T>`.
 */
export function querySpatialBounded<T>(
  index: SpatialIndex<T>,
  minX: number,
  minY: number,
  maxX: number,
  maxY: number,
  options: BoundedQueryOptions<T> = {},
): BoundedRectQueryResult<T> {
  if (isBoundedSpatialIndex(index)) {
    return index.queryBounded(minX, minY, maxX, maxY, options);
  }
  const res = index.queryRectWithStats(
    minX,
    minY,
    maxX,
    maxY,
    options.maxResults,
    options.predicate,
  );
  return {
    items: res.values,
    complete: !res.truncated,
    ...(res.truncated ? { reason: 'max-results' as const } : {}),
    nodesVisited: res.nodesVisited,
    entriesVisited: res.examined,
    predicateCalls: res.predicateCalls,
  };
}

/**
 * Safely runs a visit-bounded directional nearest query against any `SpatialIndex<T>`,
 * falling back to public `queryNearestInDirection` when given an external `SpatialIndex<T>`.
 */
export function nearestSpatialBounded<T>(
  index: SpatialIndex<T>,
  origin: BoxRect,
  direction: SearchDirection,
  predicate: (candidate: T) => boolean,
  options: BoundedNearestOptions = {},
): BoundedNearestQueryResult<T> {
  if (isBoundedSpatialIndex(index)) {
    return index.nearestBounded(origin, direction, predicate, options);
  }
  const hit = index.queryNearestInDirection(origin, direction, predicate, options.maxDistance);
  return {
    items: hit ? [hit] : [],
    best: hit,
    complete: true,
    nodesVisited: 0,
    entriesVisited: 0,
    predicateCalls: 0,
  };
}

const DEFAULT_NODE_CAPACITY = 16;

function spatialOrderKey<T>(item: SpatialItem<T>): string {
  return typeof item.orderKey === 'number' ? String(item.orderKey) : item.orderKey;
}

function normalizeCap(value: number | undefined, fallback: number): number {
  if (value === undefined) return fallback;
  if (value === Number.POSITIVE_INFINITY) return Number.POSITIVE_INFINITY;
  if (!Number.isFinite(value) || value <= 0) return 0;
  return Math.floor(value);
}

function computeNodeBounds<T>(
  nodes: readonly RTreeNode<T>[],
): { minX: number; minY: number; maxX: number; maxY: number; minOrderKey: string } {
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  let minOrderKey = nodes[0].minOrderKey;
  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i];
    if (n.minX < minX) minX = n.minX;
    if (n.minY < minY) minY = n.minY;
    if (n.maxX > maxX) maxX = n.maxX;
    if (n.maxY > maxY) maxY = n.maxY;
    if (compareCanonicalStrings(n.minOrderKey, minOrderKey) < 0) {
      minOrderKey = n.minOrderKey;
    }
  }
  return { minX, minY, maxX, maxY, minOrderKey };
}

function computeItemsBounds<T>(
  items: readonly SpatialItem<T>[],
): {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  orderKeys: string[];
  minOrderKey: string;
} {
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  const orderKeys: string[] = new Array(items.length);
  let minOrderKey = spatialOrderKey(items[0]);
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    if (it.minX < minX) minX = it.minX;
    if (it.minY < minY) minY = it.minY;
    if (it.maxX > maxX) maxX = it.maxX;
    if (it.maxY > maxY) maxY = it.maxY;
    const key = spatialOrderKey(it);
    orderKeys[i] = key;
    if (compareCanonicalStrings(key, minOrderKey) < 0) {
      minOrderKey = key;
    }
  }
  return { minX, minY, maxX, maxY, orderKeys, minOrderKey };
}

/**
 * Builds an internal visit-bounded Sort-Tile-Recursive (STR) packed static R-Tree in O(N log N).
 */
export function buildBoundedSpatialIndex<T>(
  rawItems: readonly SpatialItem<T>[],
  nodeCapacity = DEFAULT_NODE_CAPACITY,
): BoundedSpatialIndex<T> {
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
      queryBounded: () => ({
        items: [],
        complete: true,
        nodesVisited: 0,
        entriesVisited: 0,
        predicateCalls: 0,
      }),
      nearestBounded: () => ({
        items: [],
        best: null,
        complete: true,
        nodesVisited: 0,
        entriesVisited: 0,
        predicateCalls: 0,
      }),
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
        minOrderKey: b.minOrderKey,
        leaf: true,
        items: chunk,
        orderKeys: b.orderKeys,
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
          minOrderKey: b.minOrderKey,
          leaf: false,
          children: chunk,
        });
      }
    }
    level = nextLevel;
  }

  const root = level[0];

  const queryBounded = (
    minX: number,
    minY: number,
    maxX: number,
    maxY: number,
    options: BoundedQueryOptions<T> = {},
  ): BoundedRectQueryResult<T> => {
    const maxResults = normalizeCap(options.maxResults, DEFAULT_SPATIAL_MAX_RESULTS);
    if (maxResults <= 0) {
      return {
        items: [],
        complete: false,
        reason: 'max-results',
        nodesVisited: 0,
        entriesVisited: 0,
        predicateCalls: 0,
      };
    }
    const results: T[] = [];
    const summary = runBoundedTraversal(root, {
      frontierMode: 'stack',
      minX,
      minY,
      maxX,
      maxY,
      filterChildrenOnPush: true,
      maxNodes: normalizeCap(options.maxNodesVisited, DEFAULT_SPATIAL_MAX_NODES),
      maxEntries: normalizeCap(options.maxEntriesVisited, DEFAULT_SPATIAL_MAX_ENTRIES),
      maxPredicateCalls: normalizeCap(
        options.maxPredicateCalls,
        DEFAULT_SPATIAL_MAX_PREDICATE_CALLS,
      ),
      budget: options.budget,
      testGeometry: (it) =>
        it.maxX >= minX && it.minX <= maxX && it.maxY >= minY && it.minY <= maxY,
      predicate: options.predicate,
      onAccept: (it) => {
        results.push(it.value);
        return results.length >= maxResults;
      },
    });
    return {
      items: results,
      complete: summary.reason === undefined,
      ...(summary.reason ? { reason: summary.reason } : {}),
      nodesVisited: summary.nodesVisited,
      entriesVisited: summary.entriesVisited,
      predicateCalls: summary.predicateCalls,
    };
  };

  const nearestBounded = (
    origin: BoxRect,
    direction: SearchDirection,
    predicate: (candidate: T) => boolean,
    options: BoundedNearestOptions = {},
  ): BoundedNearestQueryResult<T> => {
    const maxDistance = options.maxDistance ?? 160;
    // Match legacy `queryNearestInDirection`'s `< maxDistance + 0.001` acceptance boundary
    // while keeping the corridor and node lower-bound pruning invariant to STR leaf packing.
    const effectiveMaxGap = maxDistance + 0.001;
    const { minX, minY, maxX, maxY } = computeDirectionalCorridor(
      origin,
      direction,
      effectiveMaxGap,
    );
    const nodeLowerBound = (node: RTreeNode<T>): number =>
      directionalNodeLowerBound(node, origin, direction);

    let hasBest = false;
    let bestItem!: T;
    let bestGap = effectiveMaxGap;
    let bestOrderKey = '';
    let pendingGap = 0;

    const summary = runBoundedTraversal(root, {
      frontierMode: 'min-heap',
      minX,
      minY,
      maxX,
      maxY,
      filterChildrenOnPush: true,
      maxNodes: normalizeCap(options.maxNodesVisited, DEFAULT_SPATIAL_MAX_NODES),
      maxEntries: normalizeCap(options.maxEntriesVisited, DEFAULT_SPATIAL_MAX_ENTRIES),
      maxPredicateCalls: normalizeCap(
        options.maxPredicateCalls,
        DEFAULT_SPATIAL_MAX_PREDICATE_CALLS,
      ),
      budget: options.budget,
      nodeLowerBound,
      canStopOptimally: (top) =>
        top.lb >= effectiveMaxGap ||
        (hasBest &&
          (top.lb > bestGap ||
            (top.lb === bestGap &&
              compareCanonicalStrings(top.node.minOrderKey, bestOrderKey) > 0))),
      shouldPushChild: (child, lb) =>
        lb < effectiveMaxGap &&
        (!hasBest ||
          lb < bestGap ||
          (lb === bestGap && compareCanonicalStrings(child.minOrderKey, bestOrderKey) <= 0)),
      testGeometry: (it, orderKey) => {
        const gap = directionalItemGap(it, origin, direction);
        if (gap < 0 || gap >= effectiveMaxGap) return false;
        if (
          hasBest &&
          (gap > bestGap ||
            (gap === bestGap && compareCanonicalStrings(orderKey, bestOrderKey) >= 0))
        ) {
          return false;
        }
        pendingGap = gap;
        return true;
      },
      predicate,
      onAccept: (it, orderKey) => {
        bestGap = pendingGap;
        bestItem = it.value;
        bestOrderKey = orderKey;
        hasBest = true;
        return false;
      },
    });

    const complete = summary.reason === undefined;
    const best =
      complete && hasBest ? { item: bestItem, gap: Math.round(bestGap * 100) / 100 } : null;
    return {
      items: best ? [best] : [],
      best,
      complete,
      ...(summary.reason && summary.reason !== 'max-results' ? { reason: summary.reason } : {}),
      nodesVisited: summary.nodesVisited,
      entriesVisited: summary.entriesVisited,
      predicateCalls: summary.predicateCalls,
    };
  };

  const queryRectWithStats = (
    minX: number,
    minY: number,
    maxX: number,
    maxY: number,
    maxResults = 128,
    predicate?: (candidate: T) => boolean,
  ): SpatialQueryResult<T> => {
    if (!(maxResults > 0)) {
      return { values: [], truncated: false, examined: 0, predicateCalls: 0, nodesVisited: 0 };
    }
    const results: T[] = [];
    const summary = runBoundedTraversal(root, {
      frontierMode: 'stack',
      minX,
      minY,
      maxX,
      maxY,
      filterChildrenOnPush: false,
      maxNodes: Number.POSITIVE_INFINITY,
      maxEntries: Number.POSITIVE_INFINITY,
      maxPredicateCalls: Number.POSITIVE_INFINITY,
      testGeometry: (it) =>
        it.maxX >= minX && it.minX <= maxX && it.maxY >= minY && it.minY <= maxY,
      predicate,
      onAccept: (it) => {
        results.push(it.value);
        return results.length >= maxResults;
      },
    });
    return {
      values: results,
      truncated: summary.reason === 'max-results',
      examined: summary.entriesVisited,
      predicateCalls: summary.predicateCalls,
      nodesVisited: summary.nodesVisited,
    };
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
    direction: SearchDirection,
    predicate: (candidate: T) => boolean,
    maxDistance = 160,
  ): { readonly item: T; readonly gap: number } | null => {
    let hasBest = false;
    let bestItem!: T;
    let bestGap = maxDistance + 0.001;
    let bestOrderKey = '';
    const { minX, minY, maxX, maxY } = computeDirectionalCorridor(origin, direction, maxDistance);

    const stack: RTreeNode<T>[] = [root];
    while (stack.length > 0) {
      const node = stack.pop()!;
      if (node.maxX < minX || node.minX > maxX || node.maxY < minY || node.minY > maxY) continue;
      if (directionalNodeLowerBound(node, origin, direction) > bestGap) continue;
      if (node.leaf && node.items) {
        const keys = node.orderKeys!;
        for (let i = 0; i < node.items.length; i++) {
          const it = node.items[i];
          const gap = directionalItemGap(it, origin, direction);
          if (gap < 0) continue;
          const orderKey = keys[i];
          if (
            (gap < bestGap ||
              (gap === bestGap &&
                (!hasBest || compareCanonicalStrings(orderKey, bestOrderKey) < 0))) &&
            predicate(it.value)
          ) {
            bestGap = gap;
            bestItem = it.value;
            bestOrderKey = orderKey;
            hasBest = true;
          }
        }
      } else if (node.children) {
        for (let i = node.children.length - 1; i >= 0; i--) stack.push(node.children[i]);
      }
    }

    return hasBest ? { item: bestItem, gap: Math.round(bestGap * 100) / 100 } : null;
  };

  return {
    size: count,
    queryRect,
    queryRectWithStats,
    queryNearestInDirection,
    queryBounded,
    nearestBounded,
  };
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
  const idx = buildBoundedSpatialIndex(rawItems, nodeCapacity);
  return {
    size: idx.size,
    queryRect: idx.queryRect,
    queryRectWithStats: idx.queryRectWithStats,
    queryNearestInDirection: idx.queryNearestInDirection,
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
