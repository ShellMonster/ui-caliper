import { round2 } from '../../geometry.js';
import { pickLang } from '../../i18n.js';
import type { VisualAtom } from '../../types/atom.js';
import type { BoxRect } from '../../types/bounds.js';
import {
  areAncestorRelated,
  type CardOwnershipState,
  type SpacingEvalSession,
} from './context.js';

const ROW_OVERLAP_MIN_PX = 4;
const COLUMN_LEFT_TOLERANCE_PX = 2;
const LABEL_LEFT_TOLERANCE_PX = 4;
const INTERVAL_LEAF_SIZE = 8;

/**
 * Scale-aware generous pruning slack so large coordinates (where 1 ULP > 1e-9)
 * can never cause the interval tree or column binary search to drop a valid
 * candidate before the exact legacy float inequality is evaluated.
 */
function pruneSlack(a: number, b = 0): number {
  return Math.max(1e-6, (Math.abs(a) + Math.abs(b)) * 1e-12);
}

export const MAX_CENTER_NODES_PER_QUERY = 256;
export const MAX_CENTER_ENTRIES_PER_QUERY = 384;
export const MAX_CENTER_PREDICATES_PER_QUERY = 384;
export const MAX_CENTER_RULE_NODES = 262_144;
export const MAX_CENTER_RULE_ENTRIES = 262_144;
export const MAX_CENTER_RULE_PREDICATES = 262_144;

export interface CenterDriftSearchStats {
  nodesVisited: number;
  entriesVisited: number;
  predicateCalls: number;
  truncatedQueries: number;
}

interface CardChildEntry {
  readonly atom: VisualAtom;
  readonly rect: BoxRect;
  readonly index: number;
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly midX: number;
  readonly isLabelEligible: boolean;
}

interface RowIntervalNode {
  readonly minTop: number;
  readonly maxBottom: number;
  readonly minLabelRight: number;
  readonly start: number;
  readonly end: number;
  readonly left?: RowIntervalNode;
  readonly right?: RowIntervalNode;
}

interface RuleBudget {
  nodesRemaining: number;
  entriesRemaining: number;
  predicatesRemaining: number;
  stats: CenterDriftSearchStats;
}

interface QueryOutcome {
  readonly found: boolean;
  readonly complete: boolean;
  readonly stopReason?: 'max-nodes' | 'max-entries' | 'max-predicate-calls';
  readonly examined: number;
}

function entryVerticalOverlap(a: CardChildEntry, b: CardChildEntry): number {
  return Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
}

function buildRowIntervalTree(items: readonly CardChildEntry[]): RowIntervalNode | null {
  if (items.length === 0) return null;

  function build(start: number, end: number): RowIntervalNode {
    if (end - start <= INTERVAL_LEAF_SIZE) {
      let maxBottom = Number.NEGATIVE_INFINITY;
      let minLabelRight = Number.POSITIVE_INFINITY;
      for (let i = start; i < end; i++) {
        const it = items[i];
        if (it.bottom > maxBottom) maxBottom = it.bottom;
        if (it.isLabelEligible && it.right < minLabelRight) minLabelRight = it.right;
      }
      return {
        minTop: items[start].top,
        maxBottom,
        minLabelRight,
        start,
        end,
      };
    }
    const mid = (start + end) >>> 1;
    const left = build(start, mid);
    const right = build(mid, end);
    return {
      minTop: left.minTop,
      maxBottom: Math.max(left.maxBottom, right.maxBottom),
      minLabelRight: Math.min(left.minLabelRight, right.minLabelRight),
      start,
      end,
      left,
      right,
    };
  }

  return build(0, items.length);
}

function queryRowPeerExists(
  root: RowIntervalNode | null,
  items: readonly CardChildEntry[],
  child: CardChildEntry,
  ancestorSets: ReadonlyMap<string, ReadonlySet<string>>,
  budget: RuleBudget,
): QueryOutcome {
  if (!root || child.bottom - child.top <= ROW_OVERLAP_MIN_PX) {
    return { found: false, complete: true, examined: 0 };
  }

  const slack = pruneSlack(child.top, child.bottom);
  const maxPeerTop = child.bottom - ROW_OVERLAP_MIN_PX + slack;
  const minPeerBottom = child.top + ROW_OVERLAP_MIN_PX - slack;

  let nodesVisited = 0;
  let entriesVisited = 0;
  let predicateCalls = 0;
  let stopReason: 'max-nodes' | 'max-entries' | 'max-predicate-calls' | undefined;
  const maxNodes = Math.min(MAX_CENTER_NODES_PER_QUERY, budget.nodesRemaining);
  const maxEntries = Math.min(MAX_CENTER_ENTRIES_PER_QUERY, budget.entriesRemaining);
  const maxPredicates = Math.min(MAX_CENTER_PREDICATES_PER_QUERY, budget.predicatesRemaining);

  const stack: RowIntervalNode[] = [root];
  while (stack.length > 0) {
    if (nodesVisited >= maxNodes) {
      stopReason = 'max-nodes';
      break;
    }
    const node = stack.pop()!;
    nodesVisited++;
    if (node.minTop > maxPeerTop || node.maxBottom < minPeerBottom) {
      continue;
    }
    if (!node.left) {
      for (let i = node.start; i < node.end; i++) {
        if (entriesVisited >= maxEntries) {
          stopReason = 'max-entries';
          break;
        }
        entriesVisited++;
        const peer = items[i];
        if (peer.top > maxPeerTop) break;
        if (entryVerticalOverlap(child, peer) <= ROW_OVERLAP_MIN_PX) continue;
        if (predicateCalls >= maxPredicates) {
          stopReason = 'max-predicate-calls';
          break;
        }
        predicateCalls++;
        if (peer.atom.id === child.atom.id) continue;
        if (areAncestorRelated(child.atom, peer.atom, ancestorSets)) continue;
        budget.nodesRemaining -= nodesVisited;
        budget.entriesRemaining -= entriesVisited;
        budget.predicatesRemaining -= predicateCalls;
        budget.stats.nodesVisited += nodesVisited;
        budget.stats.entriesVisited += entriesVisited;
        budget.stats.predicateCalls += predicateCalls;
        return { found: true, complete: true, examined: entriesVisited };
      }
      if (stopReason) break;
    } else {
      stack.push(node.right!);
      stack.push(node.left);
    }
  }

  budget.nodesRemaining -= nodesVisited;
  budget.entriesRemaining -= entriesVisited;
  budget.predicatesRemaining -= predicateCalls;
  budget.stats.nodesVisited += nodesVisited;
  budget.stats.entriesVisited += entriesVisited;
  budget.stats.predicateCalls += predicateCalls;
  return { found: false, complete: stopReason === undefined, stopReason, examined: entriesVisited };
}

function queryLeftLabelForPeer(
  root: RowIntervalNode | null,
  items: readonly CardChildEntry[],
  peer: CardChildEntry,
  excludedChildId: string,
  ancestorSets: ReadonlyMap<string, ReadonlySet<string>>,
  budget: RuleBudget,
): QueryOutcome {
  if (!root || peer.bottom - peer.top <= ROW_OVERLAP_MIN_PX) {
    return { found: false, complete: true, examined: 0 };
  }

  const ySlack = pruneSlack(peer.top, peer.bottom);
  const maxSibTop = peer.bottom - ROW_OVERLAP_MIN_PX + ySlack;
  const minSibBottom = peer.top + ROW_OVERLAP_MIN_PX - ySlack;
  const maxSibRight = peer.left + LABEL_LEFT_TOLERANCE_PX;
  const maxSibRightBound = maxSibRight + pruneSlack(peer.left, LABEL_LEFT_TOLERANCE_PX);

  let nodesVisited = 0;
  let entriesVisited = 0;
  let predicateCalls = 0;
  let stopReason: 'max-nodes' | 'max-entries' | 'max-predicate-calls' | undefined;
  const maxNodes = Math.min(MAX_CENTER_NODES_PER_QUERY, budget.nodesRemaining);
  const maxEntries = Math.min(MAX_CENTER_ENTRIES_PER_QUERY, budget.entriesRemaining);
  const maxPredicates = Math.min(MAX_CENTER_PREDICATES_PER_QUERY, budget.predicatesRemaining);

  const stack: RowIntervalNode[] = [root];
  while (stack.length > 0) {
    if (nodesVisited >= maxNodes) {
      stopReason = 'max-nodes';
      break;
    }
    const node = stack.pop()!;
    nodesVisited++;
    if (
      node.minTop > maxSibTop ||
      node.maxBottom < minSibBottom ||
      node.minLabelRight > maxSibRightBound
    ) {
      continue;
    }
    if (!node.left) {
      for (let i = node.start; i < node.end; i++) {
        if (entriesVisited >= maxEntries) {
          stopReason = 'max-entries';
          break;
        }
        entriesVisited++;
        const sib = items[i];
        if (sib.top > maxSibTop) break;
        if (!sib.isLabelEligible) continue;
        if (sib.right > maxSibRight) continue;
        if (entryVerticalOverlap(peer, sib) <= ROW_OVERLAP_MIN_PX) continue;
        if (predicateCalls >= maxPredicates) {
          stopReason = 'max-predicate-calls';
          break;
        }
        predicateCalls++;
        if (sib.atom.id === peer.atom.id || sib.atom.id === excludedChildId) continue;
        if (areAncestorRelated(peer.atom, sib.atom, ancestorSets)) continue;
        budget.nodesRemaining -= nodesVisited;
        budget.entriesRemaining -= entriesVisited;
        budget.predicatesRemaining -= predicateCalls;
        budget.stats.nodesVisited += nodesVisited;
        budget.stats.entriesVisited += entriesVisited;
        budget.stats.predicateCalls += predicateCalls;
        return { found: true, complete: true, examined: entriesVisited };
      }
      if (stopReason) break;
    } else {
      stack.push(node.right!);
      stack.push(node.left);
    }
  }

  budget.nodesRemaining -= nodesVisited;
  budget.entriesRemaining -= entriesVisited;
  budget.predicatesRemaining -= predicateCalls;
  budget.stats.nodesVisited += nodesVisited;
  budget.stats.entriesVisited += entriesVisited;
  budget.stats.predicateCalls += predicateCalls;
  return { found: false, complete: stopReason === undefined, stopReason, examined: entriesVisited };
}

function lowerBoundByLeft(arr: readonly CardChildEntry[], targetLeft: number): number {
  let lo = 0;
  let hi = arr.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (arr[mid].left < targetLeft) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

interface ColumnSearchOutcome {
  readonly peerCount: 0 | 1 | 2;
  readonly firstPeer: CardChildEntry | null;
  readonly complete: boolean;
  readonly stopReason?: 'max-entries' | 'max-predicate-calls';
  readonly examined: number;
}

function findColumnPeers(
  columnEntries: readonly CardChildEntry[],
  child: CardChildEntry,
  stopAtOne: boolean,
  ancestorSets: ReadonlyMap<string, ReadonlySet<string>>,
  budget: RuleBudget,
): ColumnSearchOutcome {
  const slack = pruneSlack(child.left, COLUMN_LEFT_TOLERANCE_PX);
  const minLeft = child.left - COLUMN_LEFT_TOLERANCE_PX - slack;
  const maxLeft = child.left + COLUMN_LEFT_TOLERANCE_PX + slack;
  const startIdx = lowerBoundByLeft(columnEntries, minLeft);

  let entriesVisited = 0;
  let predicateCalls = 0;
  let firstPeer: CardChildEntry | null = null;
  let stopReason: 'max-entries' | 'max-predicate-calls' | undefined;
  const maxEntries = Math.min(MAX_CENTER_ENTRIES_PER_QUERY, budget.entriesRemaining);
  const maxPredicates = Math.min(MAX_CENTER_PREDICATES_PER_QUERY, budget.predicatesRemaining);

  for (let i = startIdx; i < columnEntries.length; i++) {
    const peer = columnEntries[i];
    if (peer.left > maxLeft) break;
    if (entriesVisited >= maxEntries) {
      stopReason = 'max-entries';
      break;
    }
    entriesVisited++;
    if (Math.abs(peer.left - child.left) > COLUMN_LEFT_TOLERANCE_PX) continue;
    if (entryVerticalOverlap(child, peer) > ROW_OVERLAP_MIN_PX) continue;
    if (predicateCalls >= maxPredicates) {
      stopReason = 'max-predicate-calls';
      break;
    }
    predicateCalls++;
    if (peer.atom.id === child.atom.id) continue;
    if (areAncestorRelated(child.atom, peer.atom, ancestorSets)) continue;

    if (firstPeer === null) {
      firstPeer = peer;
      if (stopAtOne) {
        budget.entriesRemaining -= entriesVisited;
        budget.predicatesRemaining -= predicateCalls;
        budget.stats.entriesVisited += entriesVisited;
        budget.stats.predicateCalls += predicateCalls;
        return { peerCount: 1, firstPeer, complete: true, examined: entriesVisited };
      }
    } else {
      budget.entriesRemaining -= entriesVisited;
      budget.predicatesRemaining -= predicateCalls;
      budget.stats.entriesVisited += entriesVisited;
      budget.stats.predicateCalls += predicateCalls;
      return { peerCount: 2, firstPeer, complete: true, examined: entriesVisited };
    }
  }

  budget.entriesRemaining -= entriesVisited;
  budget.predicatesRemaining -= predicateCalls;
  budget.stats.entriesVisited += entriesVisited;
  budget.stats.predicateCalls += predicateCalls;
  return {
    peerCount: firstPeer ? 1 : 0,
    firstPeer,
    complete: stopReason === undefined,
    stopReason,
    examined: entriesVisited,
  };
}

/**
 * Rule 7e (P1): `container-center-drift`
 * Sole child on its visual row inside a parent card with >= 24px L/R margins
 * (visually meant to be centered) whose midX drifts 3..20px off parent midX.
 *
 * Uses per-card row interval trees + `(kind, left, canonicalIndex)` column indices
 * with explicit node/entry/predicate bounds to avoid O(n^3) blowup on dense cards.
 */
export function checkContainerCenterDrift(
  session: SpacingEvalSession,
  ownership: CardOwnershipState,
): CenterDriftSearchStats {
  const { atomById, ancestorSets, lang, unit } = session;
  const { cardChildren } = ownership;
  const budget: RuleBudget = {
    nodesRemaining: MAX_CENTER_RULE_NODES,
    entriesRemaining: MAX_CENTER_RULE_ENTRIES,
    predicatesRemaining: MAX_CENTER_RULE_PREDICATES,
    stats: {
      nodesVisited: 0,
      entriesVisited: 0,
      predicateCalls: 0,
      truncatedQueries: 0,
    },
  };

  for (const [cardId, children] of cardChildren) {
    if (session.isFindingsFull()) break;
    const parent = atomById.get(cardId);
    if (!parent) continue;
    const parentRect = parent.rect;
    if (parentRect.width < 200) continue;

    // Single pass per card: read each child's rect once and identify drifting candidates.
    const entries: CardChildEntry[] = new Array(children.length);
    const candidates: Array<{
      readonly entry: CardChildEntry;
      readonly leftMargin: number;
      readonly rightMargin: number;
      readonly drift: number;
      readonly absDrift: number;
    }> = [];

    for (let i = 0; i < children.length; i++) {
      const child = children[i];
      const r = child.rect;
      const entry: CardChildEntry = {
        atom: child,
        rect: r,
        index: i,
        left: r.left,
        top: r.top,
        right: r.right,
        bottom: r.bottom,
        midX: r.midX,
        isLabelEligible:
          child.subKind === 'label' || child.kind === 'heading' || child.kind === 'control',
      };
      entries[i] = entry;

      if (child.kind !== 'heading' && child.kind !== 'control') continue;
      if (child.subKind === 'label') continue;
      if (child.inTableCell) continue;
      const leftMargin = r.left - parentRect.left;
      const rightMargin = parentRect.right - r.right;
      if (leftMargin < 24 || rightMargin < 24) continue;
      const drift = round2(r.midX - parentRect.midX);
      const absDrift = Math.abs(drift);
      if (absDrift < 3 || absDrift > 20 || absDrift / parentRect.width > 0.08) continue;
      candidates.push({ entry, leftMargin, rightMargin, drift, absDrift });
    }

    if (candidates.length === 0) continue;

    // Build per-card row interval tree (only entries with height > 4 can ever have verticalOverlap > 4).
    const rowItems: CardChildEntry[] = [];
    const headingByLeft: CardChildEntry[] = [];
    const controlByLeft: CardChildEntry[] = [];
    for (let i = 0; i < entries.length; i++) {
      const entry = entries[i];
      if (entry.bottom - entry.top > ROW_OVERLAP_MIN_PX) {
        rowItems.push(entry);
      }
      if (entry.atom.kind === 'heading') {
        headingByLeft.push(entry);
      } else if (entry.atom.kind === 'control') {
        controlByLeft.push(entry);
      }
    }
    rowItems.sort((a, b) => a.top - b.top || a.bottom - b.bottom || a.index - b.index);
    const rowTree = buildRowIntervalTree(rowItems);

    const compareByLeft = (a: CardChildEntry, b: CardChildEntry) =>
      a.left - b.left || a.index - b.index;
    headingByLeft.sort(compareByLeft);
    controlByLeft.sort(compareByLeft);

    const parentIsFormOrList =
      parent.tag === 'form' ||
      parent.tag === 'fieldset' ||
      parent.tag === 'ul' ||
      parent.tag === 'ol';

    for (let c = 0; c < candidates.length; c++) {
      const { entry: child, leftMargin, rightMargin, drift, absDrift } = candidates[c];

      const rowQuery = queryRowPeerExists(rowTree, rowItems, child, ancestorSets, budget);
      if (!rowQuery.complete) {
        budget.stats.truncatedQueries++;
        session.consumeSpatialQueryStats(
          rowQuery.examined,
          rowQuery.stopReason ?? 'max-entries',
          MAX_CENTER_ENTRIES_PER_QUERY,
        );
        continue;
      }
      session.consumeSpatialQueryStats(rowQuery.examined, undefined, MAX_CENTER_ENTRIES_PER_QUERY);
      if (rowQuery.found) continue;

      const columnEntries = child.atom.kind === 'heading' ? headingByLeft : controlByLeft;
      const colQuery = findColumnPeers(
        columnEntries,
        child,
        parentIsFormOrList,
        ancestorSets,
        budget,
      );
      if (!colQuery.complete) {
        budget.stats.truncatedQueries++;
        session.consumeSpatialQueryStats(
          colQuery.examined,
          colQuery.stopReason ?? 'max-entries',
          MAX_CENTER_ENTRIES_PER_QUERY,
        );
        continue;
      }
      session.consumeSpatialQueryStats(colQuery.examined, undefined, MAX_CENTER_ENTRIES_PER_QUERY);

      if (colQuery.peerCount >= 2) continue;
      if (colQuery.peerCount === 1) {
        if (parentIsFormOrList) continue;
        const labelQuery = queryLeftLabelForPeer(
          rowTree,
          rowItems,
          colQuery.firstPeer!,
          child.atom.id,
          ancestorSets,
          budget,
        );
        if (!labelQuery.complete) {
          budget.stats.truncatedQueries++;
          session.consumeSpatialQueryStats(
            labelQuery.examined,
            labelQuery.stopReason ?? 'max-entries',
            MAX_CENTER_ENTRIES_PER_QUERY,
          );
          continue;
        }
        session.consumeSpatialQueryStats(
          labelQuery.examined,
          undefined,
          MAX_CENTER_ENTRIES_PER_QUERY,
        );
        if (labelQuery.found) continue;
      }

      session.pushFinding(
        'container-center-drift',
        'x',
        absDrift >= 6 ? 'error' : 'warn',
        child.atom,
        parent,
        drift,
        pickLang(
          lang,
          `居中元素视觉偏位：${child.atom.label} 相对父容器 ${parent.label} 水平中心偏移 ${drift > 0 ? `+${drift}` : drift}${unit}（左留白 ${round2(leftMargin)}${unit} vs 右留白 ${round2(rightMargin)}${unit}）`,
          `Centered element off-axis: ${child.atom.label} drifts ${drift > 0 ? `+${drift}` : drift}${unit} from ${parent.label} horizontal center (left ${round2(leftMargin)}${unit} vs right ${round2(rightMargin)}${unit})`,
        ),
        {
          kind: 'center',
          direction: 'horizontal',
          measuredPx: round2(leftMargin),
          expectedPx: round2(rightMargin),
          highlightRect: child.rect,
          secondaryRect: parentRect,
          unit,
        },
        'center-x',
      );
    }
  }

  return budget.stats;
}
