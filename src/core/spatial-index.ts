import { compareCanonicalStrings } from './order.js';
import {
  obbIntersects,
  rectToOrientedQuad,
  sdRoundedBox,
  type ObbIntersectionResult,
  type OrientedQuad,
} from './spatial-geometry.js';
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

export { obbIntersects, rectToOrientedQuad, sdRoundedBox };
export type {
  ObbIntersectionResult,
  OrientedQuad,
  SpatialItem,
  SpatialQueryBudget,
  SpatialStopReason,
};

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

interface BoundedSpatialOps<T> {
  readonly queryBounded: BoundedSpatialIndex<T>['queryBounded'];
  readonly nearestBounded: BoundedSpatialIndex<T>['nearestBounded'];
}

// Module-private registry mapping every `buildSpatialIndex` return value to its
// visit-bounded traversal methods without adding properties to the public SDK object.
const BOUNDED_OPS_BY_INDEX = new WeakMap<object, BoundedSpatialOps<unknown>>();

function getBoundedOps<T>(index: SpatialIndex<T>): BoundedSpatialOps<T> | undefined {
  if (isBoundedSpatialIndex(index)) return index;
  return BOUNDED_OPS_BY_INDEX.get(index) as BoundedSpatialOps<T> | undefined;
}

export function isBoundedSpatialIndex<T>(index: SpatialIndex<T>): index is BoundedSpatialIndex<T> {
  const candidate = index as Partial<BoundedSpatialIndex<T>>;
  return (
    typeof candidate.queryBounded === 'function' &&
    typeof candidate.nearestBounded === 'function'
  );
}

/**
 * Safely runs a visit-bounded rect query against any `SpatialIndex<T>`.
 * Uses native visit-bounded traversal for both `buildBoundedSpatialIndex` and
 * public `buildSpatialIndex` instances (via WeakMap), and enforces wrapped
 * predicate/visit bounds on foreign/custom `SpatialIndex` mock objects.
 */
export function querySpatialBounded<T>(
  index: SpatialIndex<T>,
  minX: number,
  minY: number,
  maxX: number,
  maxY: number,
  options: BoundedQueryOptions<T> = {},
): BoundedRectQueryResult<T> {
  const ops = getBoundedOps(index);
  if (ops) {
    return ops.queryBounded(minX, minY, maxX, maxY, options);
  }
  const maxNodes = options.budget
    ? Math.min(
        normalizeCap(options.maxNodesVisited, DEFAULT_SPATIAL_MAX_NODES),
        Math.max(0, Math.floor(options.budget.nodesRemaining)),
      )
    : normalizeCap(options.maxNodesVisited, DEFAULT_SPATIAL_MAX_NODES);
  const maxEntries = options.budget
    ? Math.min(
        normalizeCap(options.maxEntriesVisited, DEFAULT_SPATIAL_MAX_ENTRIES),
        Math.max(0, Math.floor(options.budget.entriesRemaining)),
      )
    : normalizeCap(options.maxEntriesVisited, DEFAULT_SPATIAL_MAX_ENTRIES);
  const maxPred = options.budget
    ? Math.min(
        normalizeCap(options.maxPredicateCalls, DEFAULT_SPATIAL_MAX_PREDICATE_CALLS),
        Math.max(0, Math.floor(options.budget.predicateCallsRemaining)),
      )
    : normalizeCap(options.maxPredicateCalls, DEFAULT_SPATIAL_MAX_PREDICATE_CALLS);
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

  let wrappedPredCalls = 0;
  let predBudgetExceeded = false;
  const innerPred = options.predicate;
  const wrappedPredicate = innerPred
    ? (candidate: T): boolean => {
        if (wrappedPredCalls >= maxPred) {
          predBudgetExceeded = true;
          return false;
        }
        wrappedPredCalls++;
        return innerPred(candidate);
      }
    : undefined;

  const res = index.queryRectWithStats(minX, minY, maxX, maxY, maxResults, wrappedPredicate);
  const nodesVisited = Math.max(0, res.nodesVisited);
  const entriesVisited = Math.max(res.examined, wrappedPredCalls);
  const predicateCalls = Math.max(res.predicateCalls, wrappedPredCalls);
  if (options.budget) {
    options.budget.nodesRemaining = Math.max(0, options.budget.nodesRemaining - nodesVisited);
    options.budget.entriesRemaining = Math.max(0, options.budget.entriesRemaining - entriesVisited);
    options.budget.predicateCallsRemaining = Math.max(
      0,
      options.budget.predicateCallsRemaining - predicateCalls,
    );
  }

  let reason: SpatialStopReason | undefined;
  if (predBudgetExceeded || predicateCalls > maxPred) reason = 'max-predicate-calls';
  else if (nodesVisited > maxNodes) reason = 'max-nodes';
  else if (entriesVisited > maxEntries) reason = 'max-entries';
  else if (res.truncated) reason = 'max-results';

  return {
    items: res.values,
    complete: reason === undefined,
    ...(reason ? { reason } : {}),
    nodesVisited,
    entriesVisited,
    predicateCalls,
  };
}

/**
 * Safely runs a visit-bounded directional nearest query against any `SpatialIndex<T>`.
 * Uses native visit-bounded min-heap traversal for `buildSpatialIndex` /
 * `buildBoundedSpatialIndex`, and wraps predicates with visit-cap accounting
 * for foreign/custom `SpatialIndex` mock objects.
 */
export function nearestSpatialBounded<T>(
  index: SpatialIndex<T>,
  origin: BoxRect,
  direction: SearchDirection,
  predicate: (candidate: T) => boolean,
  options: BoundedNearestOptions = {},
): BoundedNearestQueryResult<T> {
  const ops = getBoundedOps(index);
  if (ops) {
    return ops.nearestBounded(origin, direction, predicate, options);
  }
  const maxNodes = options.budget
    ? Math.min(
        normalizeCap(options.maxNodesVisited, DEFAULT_SPATIAL_MAX_NODES),
        Math.max(0, Math.floor(options.budget.nodesRemaining)),
      )
    : normalizeCap(options.maxNodesVisited, DEFAULT_SPATIAL_MAX_NODES);
  const maxEntries = options.budget
    ? Math.min(
        normalizeCap(options.maxEntriesVisited, DEFAULT_SPATIAL_MAX_ENTRIES),
        Math.max(0, Math.floor(options.budget.entriesRemaining)),
      )
    : normalizeCap(options.maxEntriesVisited, DEFAULT_SPATIAL_MAX_ENTRIES);
  const maxPred = options.budget
    ? Math.min(
        normalizeCap(options.maxPredicateCalls, DEFAULT_SPATIAL_MAX_PREDICATE_CALLS),
        Math.max(0, Math.floor(options.budget.predicateCallsRemaining)),
      )
    : normalizeCap(options.maxPredicateCalls, DEFAULT_SPATIAL_MAX_PREDICATE_CALLS);

  if (maxNodes <= 0) {
    return {
      items: [],
      best: null,
      complete: false,
      reason: 'max-nodes',
      nodesVisited: 0,
      entriesVisited: 0,
      predicateCalls: 0,
    };
  }

  let predCalls = 0;
  let predExceeded = false;
  let entriesExceeded = false;
  const wrappedPredicate = (candidate: T): boolean => {
    if (predCalls >= maxEntries) {
      entriesExceeded = true;
      return false;
    }
    if (predCalls >= maxPred) {
      predExceeded = true;
      return false;
    }
    predCalls++;
    return predicate(candidate);
  };

  const hit = index.queryNearestInDirection(origin, direction, wrappedPredicate, options.maxDistance);
  if (options.budget) {
    options.budget.entriesRemaining = Math.max(0, options.budget.entriesRemaining - predCalls);
    options.budget.predicateCallsRemaining = Math.max(
      0,
      options.budget.predicateCallsRemaining - predCalls,
    );
  }

  if (predExceeded || entriesExceeded) {
    return {
      items: [],
      best: null,
      complete: false,
      reason: predExceeded ? 'max-predicate-calls' : 'max-entries',
      nodesVisited: 0,
      entriesVisited: predCalls,
      predicateCalls: predCalls,
    };
  }

  return {
    items: hit ? [hit] : [],
    best: hit,
    complete: true,
    nodesVisited: 0,
    entriesVisited: predCalls,
    predicateCalls: predCalls,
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
    // and pad the broad-phase corridor by float slack so STR leaf splits never alter results.
    const effectiveMaxGap = maxDistance + 0.001;
    const corridorDist = effectiveMaxGap + Math.max(1e-6, Math.abs(maxDistance) * 1e-12);
    const { minX, minY, maxX, maxY } = computeDirectionalCorridor(
      origin,
      direction,
      corridorDist,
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
    let bestItem: T | null = null;
    let bestGap = maxDistance + 0.001;
    let bestOrderKey = '';
    const corridorDist = bestGap + Math.max(1e-6, Math.abs(maxDistance) * 1e-12);
    const { minX, minY, maxX, maxY } = computeDirectionalCorridor(origin, direction, corridorDist);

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
                (bestItem === null || compareCanonicalStrings(orderKey, bestOrderKey) < 0))) &&
            predicate(it.value)
          ) {
            bestGap = gap;
            bestItem = it.value;
            bestOrderKey = orderKey;
          }
        }
      } else if (node.children) {
        for (let i = node.children.length - 1; i >= 0; i--) stack.push(node.children[i]);
      }
    }

    return bestItem !== null ? { item: bestItem, gap: Math.round(bestGap * 100) / 100 } : null;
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
  const pub: SpatialIndex<T> = {
    size: idx.size,
    queryRect: idx.queryRect,
    queryRectWithStats: idx.queryRectWithStats,
    queryNearestInDirection: idx.queryNearestInDirection,
  };
  BOUNDED_OPS_BY_INDEX.set(pub, {
    queryBounded: idx.queryBounded,
    nearestBounded: idx.nearestBounded,
  });
  return pub;
}
