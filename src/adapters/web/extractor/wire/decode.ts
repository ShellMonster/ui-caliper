import { validateViewportDimensions } from '../../../../core/geometry.js';
import { atomCheck } from './atom.js';
import {
  HARD_MAX_ATOMS,
  MAX_OPTICAL_OCCLUSIONS_WEB,
  MAX_TARGET_ATTEMPTS,
  MAX_TARGET_PROBES,
  MAX_WIRE_V2_TOTAL_BYTES,
} from './limits.js';
import {
  array,
  assertWirePayloadByteBudget,
  boolean,
  boundedCount,
  box,
  count,
  record,
} from './record.js';
import { pageSignalsCheck } from './signals.js';
import { statsCheck, validateSamplingStatsInvariants } from './stats.js';
import type { ExtractedVisualAtomsResult } from './types.js';

const extractedResult = record(
  {
    viewport: record({ width: count, height: count }),
    stats: statsCheck,
    atoms: array(atomCheck, HARD_MAX_ATOMS),
  },
  {
    webTargets: array(atomCheck, MAX_TARGET_ATTEMPTS),
    webTargetsTruncated: boolean,
    webTargetBudget: record({
      attempted: boundedCount(MAX_TARGET_ATTEMPTS),
      probes: boundedCount(MAX_TARGET_PROBES),
    }),
    pageMeta: pageSignalsCheck,
    opticalOcclusions: array(box, MAX_OPTICAL_OCCLUSIONS_WEB),
  },
);

/** Node-side boundary for both structured and string evaluate results. */
export function unpackExtractedVisualAtomsResult(
  raw: ExtractedVisualAtomsResult | string,
): ExtractedVisualAtomsResult {
  const parsed =
    typeof raw === 'string'
      ? assertWirePayloadByteBudget(raw, MAX_WIRE_V2_TOTAL_BYTES, 'DOM extraction wire payload')
      : raw;
  const result = parsed as ExtractedVisualAtomsResult;
  if (!result || typeof result !== 'object' || Array.isArray(result)) {
    throw new TypeError('Invalid DOM extraction atoms');
  }
  if (!extractedResult(result, 'result')) {
    throw new TypeError('Invalid DOM extraction result');
  }
  if (typeof raw !== 'string') {
    assertWirePayloadByteBudget(result, MAX_WIRE_V2_TOTAL_BYTES, 'DOM extraction wire payload');
  }
  validateViewportDimensions(result.viewport);
  const stats = result.stats;
  if (stats.candidatesSampled !== undefined && stats.candidatesSampled < result.atoms.length) {
    throw new RangeError('stats.candidatesSampled is less than atoms.length');
  }
  const visited = stats.domNodesVisited + (stats.supplementalNodesVisited ?? 0);
  if (stats.prunedSubtrees > visited) {
    throw new RangeError('stats.prunedSubtrees exceeds visited nodes');
  }
  if (stats.tableRowsSampled + stats.virtualItemsSampled > stats.domNodesVisited) {
    throw new RangeError(
      'stats.tableRowsSampled + stats.virtualItemsSampled exceeds stats.domNodesVisited',
    );
  }
  const ids = new Set(result.atoms.map((item) => item.id));
  if (ids.size !== result.atoms.length) {
    throw new TypeError('Duplicate atoms[].id');
  }
  const targets = result.webTargets;
  if (targets || result.webTargetsTruncated || result.webTargetBudget) {
    // The T1 index shares the primary walk and maxAtoms, never supplemental visits.
    // A completed visual walk only puts a lower bound on the configured cap.
    // Truncation requires an additional indexed target beyond that cap.
    if (!targets) throw new TypeError('webTargetsTruncated requires webTargets');
    const indexed = Math.min(
      stats.signalNodesIndexed ?? stats.domNodesVisited,
      stats.domNodesVisited,
    );
    const limit = stats.stopReason === 'max-atoms' ? stats.candidatesSampled : HARD_MAX_ATOMS;
    if (targets.length > indexed || targets.length > limit) {
      throw new RangeError('webTargets.length exceeds indexed nodes or maxAtoms');
    }
    if (result.webTargetBudget) {
      const { attempted, probes } = result.webTargetBudget;
      // A miss consumes all five rays. The next target must exist and either
      // the attempt cap was reached or fewer than five probes remained.
      const minProbes = (attempted - targets.length) * 5 + targets.length;
      if (
        !result.webTargetsTruncated ||
        stats.stopReason === undefined ||
        attempted < targets.length ||
        attempted >= indexed ||
        targets.length >= limit ||
        probes < minProbes ||
        probes > attempted * 5 ||
        (attempted < MAX_TARGET_ATTEMPTS && probes + 5 <= MAX_TARGET_PROBES)
      ) {
        throw new TypeError('Inconsistent webTargetBudget and target sampling counts');
      }
    } else if (
      result.webTargetsTruncated &&
      (!targets.length ||
        targets.length >= indexed ||
        (stats.stopReason === 'max-atoms'
          ? targets.length !== limit
          : targets.length <= (stats.candidatesSampled ?? 0)))
    ) {
      throw new TypeError('Inconsistent webTargetsTruncated and target sampling counts');
    }
    const targetIds = new Set<string>();
    for (const target of targets) {
      if (!target.id.trim() || targetIds.has(target.id)) {
        throw new TypeError('Empty or duplicate webTargets[].id');
      }
      targetIds.add(target.id);
      // The wire box validator already checks finiteness and geometric consistency.
      for (const r of [target.rect, target.hitRect, target.visibleRect, target.visualRect]) {
        if (r && (r.width <= 0 || r.height <= 0 || r.left >= r.right || r.top >= r.bottom)) {
          throw new RangeError('webTargets[] bounds must have positive area');
        }
      }
    }
  }
  validateSamplingStatsInvariants(stats, ids, visited);
  return result;
}
