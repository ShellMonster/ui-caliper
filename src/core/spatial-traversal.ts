import { compareCanonicalStrings } from './order.js';
import type { BoxRect } from './types/bounds.js';

export interface SpatialItem<T> {
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
  readonly orderKey: string | number;
  readonly value: T;
}

export type SpatialStopReason =
  | 'max-results'
  | 'max-nodes'
  | 'max-entries'
  | 'max-predicate-calls';

export interface SpatialQueryBudget {
  nodesRemaining: number;
  entriesRemaining: number;
  predicateCallsRemaining: number;
}

export type SearchDirection = 'left' | 'right' | 'top' | 'bottom';

export interface RTreeNode<T> {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  readonly minOrderKey: string;
  readonly leaf: boolean;
  readonly children?: readonly RTreeNode<T>[];
  readonly items?: readonly SpatialItem<T>[];
  readonly orderKeys?: readonly string[];
}

export interface HeapEntry<T> {
  readonly node: RTreeNode<T>;
  readonly lb: number;
}

function heapPrecedes<T>(a: HeapEntry<T>, b: HeapEntry<T>): boolean {
  return (
    a.lb < b.lb ||
    (a.lb === b.lb && compareCanonicalStrings(a.node.minOrderKey, b.node.minOrderKey) < 0)
  );
}

function heapPush<T>(heap: HeapEntry<T>[], entry: HeapEntry<T>): void {
  let i = heap.length;
  heap.push(entry);
  while (i > 0) {
    const parent = (i - 1) >>> 1;
    if (!heapPrecedes(entry, heap[parent])) break;
    heap[i] = heap[parent];
    i = parent;
  }
  heap[i] = entry;
}

function heapPop<T>(heap: HeapEntry<T>[]): HeapEntry<T> {
  const top = heap[0];
  const last = heap.pop()!;
  if (heap.length > 0) {
    let i = 0;
    while (2 * i + 1 < heap.length) {
      let child = 2 * i + 1;
      if (child + 1 < heap.length && heapPrecedes(heap[child + 1], heap[child])) child++;
      if (!heapPrecedes(heap[child], last)) break;
      heap[i] = heap[child];
      i = child;
    }
    heap[i] = last;
  }
  return top;
}

export function computeDirectionalCorridor(
  origin: BoxRect,
  direction: SearchDirection,
  maxDistance: number,
): { minX: number; minY: number; maxX: number; maxY: number } {
  return {
    minX:
      direction === 'left'
        ? origin.left - maxDistance
        : direction === 'right'
          ? origin.right - 0.5
          : origin.left,
    maxX:
      direction === 'right'
        ? origin.right + maxDistance
        : direction === 'left'
          ? origin.left + 0.5
          : origin.right,
    minY:
      direction === 'top'
        ? origin.top - maxDistance
        : direction === 'bottom'
          ? origin.bottom - 0.5
          : origin.top,
    maxY:
      direction === 'bottom'
        ? origin.bottom + maxDistance
        : direction === 'top'
          ? origin.top + 0.5
          : origin.bottom,
  };
}

export function directionalNodeLowerBound<T>(
  node: RTreeNode<T>,
  origin: BoxRect,
  direction: SearchDirection,
): number {
  if (direction === 'right') return Math.max(0, node.minX - origin.right);
  if (direction === 'left') return Math.max(0, origin.left - node.maxX);
  if (direction === 'bottom') return Math.max(0, node.minY - origin.bottom);
  return Math.max(0, origin.top - node.maxY);
}

export function directionalItemGap<T>(
  it: SpatialItem<T>,
  origin: BoxRect,
  direction: SearchDirection,
): number {
  if (direction === 'right') {
    if (it.minX < origin.right - 0.5) return -1;
    if (Math.min(it.maxY, origin.bottom) - Math.max(it.minY, origin.top) <= 0) return -1;
    return Math.max(0, it.minX - origin.right);
  }
  if (direction === 'left') {
    if (it.maxX > origin.left + 0.5) return -1;
    if (Math.min(it.maxY, origin.bottom) - Math.max(it.minY, origin.top) <= 0) return -1;
    return Math.max(0, origin.left - it.maxX);
  }
  if (direction === 'bottom') {
    if (it.minY < origin.bottom - 0.5) return -1;
    if (Math.min(it.maxX, origin.right) - Math.max(it.minX, origin.left) <= 0) return -1;
    return Math.max(0, it.minY - origin.bottom);
  }
  if (it.maxY > origin.top + 0.5) return -1;
  if (Math.min(it.maxX, origin.right) - Math.max(it.minX, origin.left) <= 0) return -1;
  return Math.max(0, origin.top - it.maxY);
}

export interface TraversalCallbacks<T> {
  readonly frontierMode: 'stack' | 'min-heap';
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
  readonly filterChildrenOnPush: boolean;
  readonly maxNodes: number;
  readonly maxEntries: number;
  readonly maxPredicateCalls: number;
  readonly budget?: SpatialQueryBudget;
  readonly nodeLowerBound?: (node: RTreeNode<T>) => number;
  readonly canStopOptimally?: (top: HeapEntry<T>) => boolean;
  readonly shouldPushChild?: (child: RTreeNode<T>, lb: number) => boolean;
  readonly testGeometry: (item: SpatialItem<T>, orderKey: string) => boolean;
  readonly predicate?: (candidate: T) => boolean;
  readonly onAccept: (item: SpatialItem<T>, orderKey: string, hasRemainingWork: boolean) => boolean;
}

export interface TraversalSummary {
  readonly reason?: SpatialStopReason;
  readonly nodesVisited: number;
  readonly entriesVisited: number;
  readonly predicateCalls: number;
}

export function normalizeBudgetRemaining(value: number): number {
  if (value === Number.POSITIVE_INFINITY) return Number.POSITIVE_INFINITY;
  if (!Number.isFinite(value) || value <= 0) return 0;
  return Math.floor(value);
}

/**
 * Shared visit-bounded STR R-Tree traversal core backing `queryBounded`,
 * `nearestBounded`, and legacy `queryRectWithStats`.
 */
export function runBoundedTraversal<T>(
  root: RTreeNode<T>,
  cfg: TraversalCallbacks<T>,
): TraversalSummary {
  const effMaxNodes = cfg.budget
    ? Math.min(cfg.maxNodes, normalizeBudgetRemaining(cfg.budget.nodesRemaining))
    : cfg.maxNodes;
  const effMaxEntries = cfg.budget
    ? Math.min(cfg.maxEntries, normalizeBudgetRemaining(cfg.budget.entriesRemaining))
    : cfg.maxEntries;
  const effMaxPredicateCalls = cfg.budget
    ? Math.min(cfg.maxPredicateCalls, normalizeBudgetRemaining(cfg.budget.predicateCallsRemaining))
    : cfg.maxPredicateCalls;

  let nodesVisited = 0;
  let entriesVisited = 0;
  let predicateCalls = 0;
  let reason: SpatialStopReason | undefined;

  const stack: RTreeNode<T>[] = cfg.frontierMode === 'stack' ? [root] : [];
  const heap: HeapEntry<T>[] =
    cfg.frontierMode === 'min-heap' ? [{ node: root, lb: cfg.nodeLowerBound!(root) }] : [];

  const frontierHasWork = () =>
    cfg.frontierMode === 'stack' ? stack.length > 0 : heap.length > 0;

  while (frontierHasWork()) {
    if (cfg.frontierMode === 'min-heap' && cfg.canStopOptimally && cfg.canStopOptimally(heap[0])) {
      break;
    }
    if (nodesVisited >= effMaxNodes) {
      reason = 'max-nodes';
      break;
    }
    const node = cfg.frontierMode === 'stack' ? stack.pop()! : heapPop(heap).node;
    nodesVisited++;

    if (
      node.maxX < cfg.minX ||
      node.minX > cfg.maxX ||
      node.maxY < cfg.minY ||
      node.minY > cfg.maxY
    ) {
      continue;
    }

    if (node.leaf && node.items) {
      const items = node.items;
      const keys = node.orderKeys!;
      let stoppedEarly = false;
      for (let i = 0; i < items.length; i++) {
        if (entriesVisited >= effMaxEntries) {
          reason = 'max-entries';
          stoppedEarly = true;
          break;
        }
        entriesVisited++;
        const it = items[i];
        const key = keys[i];
        if (!cfg.testGeometry(it, key)) continue;
        if (cfg.predicate) {
          if (predicateCalls >= effMaxPredicateCalls) {
            reason = 'max-predicate-calls';
            stoppedEarly = true;
            break;
          }
          predicateCalls++;
          if (!cfg.predicate(it.value)) continue;
        }
        const hasRemainingWork = i + 1 < items.length || frontierHasWork();
        if (cfg.onAccept(it, key, hasRemainingWork)) {
          if (hasRemainingWork) reason = 'max-results';
          stoppedEarly = true;
          break;
        }
      }
      if (stoppedEarly) break;
    } else if (node.children) {
      const children = node.children;
      if (cfg.frontierMode === 'stack') {
        for (let i = children.length - 1; i >= 0; i--) {
          const child = children[i];
          if (
            cfg.filterChildrenOnPush &&
            (child.maxX < cfg.minX ||
              child.minX > cfg.maxX ||
              child.maxY < cfg.minY ||
              child.minY > cfg.maxY)
          ) {
            continue;
          }
          stack.push(child);
        }
      } else {
        for (let i = 0; i < children.length; i++) {
          const child = children[i];
          if (
            child.maxX < cfg.minX ||
            child.minX > cfg.maxX ||
            child.maxY < cfg.minY ||
            child.minY > cfg.maxY
          ) {
            continue;
          }
          const lb = cfg.nodeLowerBound!(child);
          if (cfg.shouldPushChild && !cfg.shouldPushChild(child, lb)) continue;
          heapPush(heap, { node: child, lb });
        }
      }
    }
  }

  if (cfg.budget) {
    cfg.budget.nodesRemaining = Math.max(
      0,
      normalizeBudgetRemaining(cfg.budget.nodesRemaining) - nodesVisited,
    );
    cfg.budget.entriesRemaining = Math.max(
      0,
      normalizeBudgetRemaining(cfg.budget.entriesRemaining) - entriesVisited,
    );
    cfg.budget.predicateCallsRemaining = Math.max(
      0,
      normalizeBudgetRemaining(cfg.budget.predicateCallsRemaining) - predicateCalls,
    );
  }

  return { reason, nodesVisited, entriesVisited, predicateCalls };
}

export const DEFAULT_SPATIAL_MAX_RESULTS = 128;
export const DEFAULT_SPATIAL_MAX_NODES = 256;
export const DEFAULT_SPATIAL_MAX_ENTRIES = 384;
export const DEFAULT_SPATIAL_MAX_PREDICATE_CALLS = 384;

export function normalizeSpatialCap(value: number | undefined, fallback: number): number {
  if (value === undefined) return fallback;
  if (value === Number.POSITIVE_INFINITY) return Number.POSITIVE_INFINITY;
  if (!Number.isFinite(value) || value <= 0) return 0;
  return Math.floor(value);
}

export function resolveEffectiveSpatialCaps(options: {
  readonly maxNodesVisited?: number;
  readonly maxEntriesVisited?: number;
  readonly maxPredicateCalls?: number;
  readonly budget?: SpatialQueryBudget;
}): { maxNodes: number; maxEntries: number; maxPred: number } {
  const baseNodes = normalizeSpatialCap(options.maxNodesVisited, DEFAULT_SPATIAL_MAX_NODES);
  const baseEntries = normalizeSpatialCap(options.maxEntriesVisited, DEFAULT_SPATIAL_MAX_ENTRIES);
  const basePred = normalizeSpatialCap(
    options.maxPredicateCalls,
    DEFAULT_SPATIAL_MAX_PREDICATE_CALLS,
  );
  const b = options.budget;
  if (!b) return { maxNodes: baseNodes, maxEntries: baseEntries, maxPred: basePred };
  return {
    maxNodes: Math.min(baseNodes, normalizeBudgetRemaining(b.nodesRemaining)),
    maxEntries: Math.min(baseEntries, normalizeBudgetRemaining(b.entriesRemaining)),
    maxPred: Math.min(basePred, normalizeBudgetRemaining(b.predicateCallsRemaining)),
  };
}

export interface ForeignSpatialQueryResult<T> {
  readonly values: T[];
  readonly truncated: boolean;
  readonly examined: number;
  readonly predicateCalls: number;
  readonly nodesVisited: number;
}

export interface ForeignSpatialIndexLike<T> {
  readonly size: number;
  queryRectWithStats(
    minX: number,
    minY: number,
    maxX: number,
    maxY: number,
    maxResults?: number,
    predicate?: (candidate: T) => boolean,
  ): ForeignSpatialQueryResult<T>;
  queryNearestInDirection(
    origin: BoxRect,
    direction: SearchDirection,
    predicate: (candidate: T) => boolean,
    maxDistance?: number,
  ): { readonly item: T; readonly gap: number } | null;
}

function checkOpaqueForeignSizeCap(
  size: number,
  maxNodes: number,
  maxEntries: number,
  maxPred: number,
  hasPredicate: boolean,
): Exclude<SpatialStopReason, 'max-results'> | undefined {
  if (!Number.isFinite(size) || size < 0 || size > maxEntries) {
    return 'max-entries';
  }
  if (hasPredicate && size > maxPred) {
    return 'max-predicate-calls';
  }
  if (Number.isFinite(maxNodes) && size > maxNodes) {
    return 'max-nodes';
  }
  return undefined;
}

export function runForeignRectBounded<T>(
  index: ForeignSpatialIndexLike<T>,
  minX: number,
  minY: number,
  maxX: number,
  maxY: number,
  options: {
    readonly maxResults?: number;
    readonly maxNodesVisited?: number;
    readonly maxEntriesVisited?: number;
    readonly maxPredicateCalls?: number;
    readonly predicate?: (candidate: T) => boolean;
    readonly budget?: SpatialQueryBudget;
  },
): {
  readonly items: T[];
  readonly complete: boolean;
  readonly reason?: SpatialStopReason;
  readonly nodesVisited: number;
  readonly entriesVisited: number;
  readonly predicateCalls: number;
} {
  const { maxNodes, maxEntries, maxPred } = resolveEffectiveSpatialCaps(options);
  const maxResults = normalizeSpatialCap(options.maxResults, DEFAULT_SPATIAL_MAX_RESULTS);
  const zeroReason: SpatialStopReason | undefined =
    maxResults <= 0
      ? 'max-results'
      : maxNodes <= 0
        ? 'max-nodes'
        : maxEntries <= 0
          ? 'max-entries'
          : options.predicate && maxPred <= 0
            ? 'max-predicate-calls'
            : undefined;
  const capReason =
    zeroReason ??
    checkOpaqueForeignSizeCap(index.size, maxNodes, maxEntries, maxPred, Boolean(options.predicate));
  if (capReason) {
    return {
      items: [],
      complete: false,
      reason: capReason,
      nodesVisited: 0,
      entriesVisited: 0,
      predicateCalls: 0,
    };
  }

  let entriesChecked = 0;
  let wrappedPredCalls = 0;
  let entriesBudgetExceeded = false;
  let predBudgetExceeded = false;
  const innerPred = options.predicate;
  const wrappedPredicate = (candidate: T): boolean => {
    if (entriesBudgetExceeded || predBudgetExceeded) return false;
    if (entriesChecked >= maxEntries) {
      entriesBudgetExceeded = true;
      return false;
    }
    entriesChecked++;
    if (!innerPred) return true;
    if (wrappedPredCalls >= maxPred) {
      predBudgetExceeded = true;
      return false;
    }
    wrappedPredCalls++;
    return innerPred(candidate);
  };

  const res = index.queryRectWithStats(minX, minY, maxX, maxY, maxResults, wrappedPredicate);
  const nodesVisited = Math.max(0, res.nodesVisited);
  const entriesVisited = Math.max(res.examined, entriesChecked);
  const predicateCalls = innerPred ? Math.max(res.predicateCalls, wrappedPredCalls) : 0;
  if (options.budget) {
    options.budget.nodesRemaining = Math.max(
      0,
      normalizeBudgetRemaining(options.budget.nodesRemaining) - nodesVisited,
    );
    options.budget.entriesRemaining = Math.max(
      0,
      normalizeBudgetRemaining(options.budget.entriesRemaining) - entriesVisited,
    );
    options.budget.predicateCallsRemaining = Math.max(
      0,
      normalizeBudgetRemaining(options.budget.predicateCallsRemaining) - predicateCalls,
    );
  }

  let reason: SpatialStopReason | undefined;
  if (entriesBudgetExceeded) reason = 'max-entries';
  else if (predBudgetExceeded) reason = 'max-predicate-calls';
  else if (nodesVisited > maxNodes) reason = 'max-nodes';
  else if (entriesVisited > maxEntries) reason = 'max-entries';
  else if (predicateCalls > maxPred) reason = 'max-predicate-calls';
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

export function runForeignNearestBounded<T>(
  index: ForeignSpatialIndexLike<T>,
  origin: BoxRect,
  direction: SearchDirection,
  predicate: (candidate: T) => boolean,
  options: {
    readonly maxDistance?: number;
    readonly maxNodesVisited?: number;
    readonly maxEntriesVisited?: number;
    readonly maxPredicateCalls?: number;
    readonly budget?: SpatialQueryBudget;
  },
): {
  readonly items: readonly { readonly item: T; readonly gap: number }[];
  readonly best: { readonly item: T; readonly gap: number } | null;
  readonly complete: boolean;
  readonly reason?: Exclude<SpatialStopReason, 'max-results'>;
  readonly nodesVisited: number;
  readonly entriesVisited: number;
  readonly predicateCalls: number;
} {
  const { maxNodes, maxEntries, maxPred } = resolveEffectiveSpatialCaps(options);
  const zeroReason: Exclude<SpatialStopReason, 'max-results'> | undefined =
    maxNodes <= 0
      ? 'max-nodes'
      : maxEntries <= 0
        ? 'max-entries'
        : maxPred <= 0
          ? 'max-predicate-calls'
          : undefined;
  const capReason =
    zeroReason ?? checkOpaqueForeignSizeCap(index.size, maxNodes, maxEntries, maxPred, true);
  if (capReason) {
    return {
      items: [],
      best: null,
      complete: false,
      reason: capReason,
      nodesVisited: 0,
      entriesVisited: 0,
      predicateCalls: 0,
    };
  }

  let entriesChecked = 0;
  let predCalls = 0;
  let predExceeded = false;
  let entriesExceeded = false;
  const wrappedPredicate = (candidate: T): boolean => {
    if (entriesExceeded || predExceeded) return false;
    if (entriesChecked >= maxEntries) {
      entriesExceeded = true;
      return false;
    }
    entriesChecked++;
    if (predCalls >= maxPred) {
      predExceeded = true;
      return false;
    }
    predCalls++;
    return predicate(candidate);
  };

  const hit = index.queryNearestInDirection(origin, direction, wrappedPredicate, options.maxDistance);
  const nodesAccounted = index.size > 0 ? 1 : 0;
  const entriesAccounted = Math.max(entriesChecked, index.size);
  if (options.budget) {
    options.budget.nodesRemaining = Math.max(
      0,
      normalizeBudgetRemaining(options.budget.nodesRemaining) - nodesAccounted,
    );
    options.budget.entriesRemaining = Math.max(
      0,
      normalizeBudgetRemaining(options.budget.entriesRemaining) - entriesAccounted,
    );
    options.budget.predicateCallsRemaining = Math.max(
      0,
      normalizeBudgetRemaining(options.budget.predicateCallsRemaining) - predCalls,
    );
  }

  if (entriesExceeded || predExceeded) {
    return {
      items: [],
      best: null,
      complete: false,
      reason: entriesExceeded ? 'max-entries' : 'max-predicate-calls',
      nodesVisited: nodesAccounted,
      entriesVisited: entriesChecked,
      predicateCalls: predCalls,
    };
  }

  return {
    items: hit ? [hit] : [],
    best: hit,
    complete: true,
    nodesVisited: nodesAccounted,
    entriesVisited: entriesAccounted,
    predicateCalls: predCalls,
  };
}
