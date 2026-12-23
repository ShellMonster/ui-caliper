import {
  HARD_MAX_ATOMS,
  HARD_MAX_DOM_NODES,
  MAX_CLIP_SCANNED,
  MAX_PROBED_OPTICAL_ATOMS,
  MAX_SIGNAL_NODES,
  MAX_SUPPLEMENTAL_NODES,
  MAX_TEXT_NODES_SCANNED,
  MIN_DOM_NODES,
  STOP_REASONS,
} from './limits.js';
import { array, boolean, boundedCount, oneOf, record, string, type Check } from './record.js';
import type { ExtractedVisualAtomsResult } from './types.js';

export const baseStats = {
  domNodesVisited: boundedCount(HARD_MAX_DOM_NODES),
  prunedSubtrees: boundedCount(MAX_SIGNAL_NODES),
  tableRowsSampled: boundedCount(HARD_MAX_DOM_NODES),
  virtualItemsSampled: boundedCount(HARD_MAX_DOM_NODES),
  extractTimeMs: (value: unknown) =>
    typeof value === 'number' && Number.isFinite(value) && value >= 0,
};

export const legacyStats = record(baseStats);

export const currentStats = record(
  {
    ...baseStats,
    budgetReached: boolean,
    stopReason: oneOf(...STOP_REASONS),
    candidatesSampled: boundedCount(HARD_MAX_ATOMS),
    supplementalNodesVisited: boundedCount(MAX_SUPPLEMENTAL_NODES),
    signalNodesIndexed: boundedCount(MAX_SIGNAL_NODES),
    textNodesScanned: boundedCount(MAX_TEXT_NODES_SCANNED),
    clipScanned: boundedCount(MAX_CLIP_SCANNED),
    supplementalBudgetReached: boolean,
    probedOpticalAtomIds: array(string, MAX_PROBED_OPTICAL_ATOMS),
  },
  { samplingTruncated: boolean },
);

export const statsCheck: Check = (value, path) => {
  // Only the complete five-field legacy shape lacks sampling evidence. Never
  // fill in a stop reason or infer which atoms were probed from an old view.
  const legacy =
    value &&
    typeof value === 'object' &&
    Object.keys(value).every((key) => Object.hasOwn(baseStats, key));
  return (legacy ? legacyStats : currentStats)(value, path);
};

export function validateSamplingStatsInvariants(
  stats: ExtractedVisualAtomsResult['stats'],
  atomIds: ReadonlySet<string>,
  visited: number,
): void {
  if (stats.stopReason === undefined) return;
  // An explicitly scoped root can contribute one atom outside the descendant index.
  if (
    stats.candidatesSampled > stats.signalNodesIndexed + 1 ||
    stats.candidatesSampled > stats.domNodesVisited + 1
  ) {
    throw new RangeError('stats.candidatesSampled exceeds indexed or visited nodes');
  }
  if (stats.signalNodesIndexed + stats.prunedSubtrees > visited) {
    throw new RangeError('stats.signalNodesIndexed + stats.prunedSubtrees exceeds visited nodes');
  }
  if (stats.clipScanned > stats.signalNodesIndexed) {
    throw new RangeError('stats.clipScanned exceeds stats.signalNodesIndexed');
  }
  if (
    stats.budgetReached !== (stats.stopReason !== 'complete') ||
    (!stats.budgetReached && stats.supplementalNodesVisited > 0)
  ) {
    throw new TypeError(
      'Inconsistent stats.budgetReached, stats.stopReason or stats.supplementalNodesVisited',
    );
  }
  // The caller's configured limits are not on the wire. Enforce the minimum
  // possible trigger for each reason and the priority of the hard limits.
  if (
    (stats.stopReason === 'max-atoms' && stats.candidatesSampled === 0) ||
    (stats.stopReason !== 'max-atoms' && stats.candidatesSampled === HARD_MAX_ATOMS)
  ) {
    throw new TypeError('Inconsistent stats.stopReason and stats.candidatesSampled');
  }
  if (
    (stats.stopReason === 'max-dom-nodes' && stats.domNodesVisited < MIN_DOM_NODES) ||
    (stats.domNodesVisited === HARD_MAX_DOM_NODES &&
      stats.stopReason !== 'max-dom-nodes' &&
      stats.stopReason !== 'max-atoms')
  ) {
    throw new TypeError('Inconsistent stats.stopReason and stats.domNodesVisited');
  }
  // At least one deferred parent and 256 descendant visits must have occurred
  // before the visibility cap can win over the main atom/node budgets.
  if (
    stats.stopReason === 'max-visibility-nodes' &&
    (stats.domNodesVisited < 257 || stats.supplementalNodesVisited !== 0)
  ) {
    throw new TypeError(
      'Inconsistent stats.stopReason, stats.domNodesVisited or stats.supplementalNodesVisited',
    );
  }
  if (stats.supplementalBudgetReached && stats.supplementalNodesVisited !== MAX_SUPPLEMENTAL_NODES) {
    throw new TypeError('Inconsistent stats.supplementalBudgetReached');
  }
  const probed = stats.probedOpticalAtomIds;
  if (new Set(probed).size !== probed.length || probed.some((id) => !atomIds.has(id))) {
    throw new TypeError('Invalid stats.probedOpticalAtomIds');
  }
}
