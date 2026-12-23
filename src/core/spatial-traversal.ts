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

/**
 * Shared visit-bounded STR R-Tree traversal core backing `queryBounded`,
 * `nearestBounded`, and legacy `queryRectWithStats`.
 */
export function runBoundedTraversal<T>(
  root: RTreeNode<T>,
  cfg: TraversalCallbacks<T>,
): TraversalSummary {
  const effMaxNodes = cfg.budget
    ? Math.min(cfg.maxNodes, Math.max(0, Math.floor(cfg.budget.nodesRemaining)))
    : cfg.maxNodes;
  const effMaxEntries = cfg.budget
    ? Math.min(cfg.maxEntries, Math.max(0, Math.floor(cfg.budget.entriesRemaining)))
    : cfg.maxEntries;
  const effMaxPredicateCalls = cfg.budget
    ? Math.min(cfg.maxPredicateCalls, Math.max(0, Math.floor(cfg.budget.predicateCallsRemaining)))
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
    cfg.budget.nodesRemaining = Math.max(0, cfg.budget.nodesRemaining - nodesVisited);
    cfg.budget.entriesRemaining = Math.max(0, cfg.budget.entriesRemaining - entriesVisited);
    cfg.budget.predicateCallsRemaining = Math.max(
      0,
      cfg.budget.predicateCallsRemaining - predicateCalls,
    );
  }

  return { reason, nodesVisited, entriesVisited, predicateCalls };
}
