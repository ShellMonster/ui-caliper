import { compareCanonicalStrings } from '../order.js';
import {
  exactTwoTailedBinomialPValue,
  exactUpperTailConsensusPValue,
} from './binomial.js';

export { exactTwoTailedBinomialPValue, exactUpperTailConsensusPValue };

/** Hard offline input cap across all cross-view consistency engines (prevents OOM / stalls). */
export const MAX_CONSISTENCY_OBSERVATIONS = 100_000;

/**
 * Own data property descriptor reader for prototype-safe deserialization.
 * Rejects inherited prototype keys and getter accessors without invoking them.
 */
export function getOwnDataProp(obj: object, key: string): unknown {
  const desc = Object.getOwnPropertyDescriptor(obj, key);
  if (!desc || !('value' in desc)) return undefined;
  return desc.value;
}

export function isPlainDataObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

export interface BoundedObservationSlice<T> {
  readonly items: readonly T[];
  readonly totalInput: number;
  readonly truncated: boolean;
  readonly truncatedCount: number;
}

/**
 * Bounds an observation stream to `MAX_CONSISTENCY_OBSERVATIONS` deterministically without O(N log N)
 * work over unbounded adversarial inputs.
 */
export function boundConsistencyObservations<T>(
  observations: readonly T[],
  maxObservations: number = MAX_CONSISTENCY_OBSERVATIONS,
): BoundedObservationSlice<T> {
  const cap = Math.max(1, Math.min(MAX_CONSISTENCY_OBSERVATIONS, Math.floor(maxObservations)));
  const totalInput = observations.length;
  if (totalInput <= cap) {
    return {
      items: observations,
      totalInput,
      truncated: false,
      truncatedCount: 0,
    };
  }
  return {
    items: observations.slice(0, cap),
    totalInput,
    truncated: true,
    truncatedCount: totalInput - cap,
  };
}

export interface ConsensusVoteEntry {
  readonly templateKey: string;
  readonly pageKeys: readonly string[];
  readonly value: string;
}

export interface ConsensusEvaluationInput<T extends ConsensusVoteEntry> {
  readonly templateVotes: readonly T[];
  readonly uncertaintyCount: number;
  readonly untemplatedCount: number;
  readonly minTemplates: number;
  readonly minDistinctPages: number;
  readonly minConsensusRatio: number;
  readonly explicitMaxOutlierCluster: boolean;
  readonly maxOutlierClusterCount: number;
}

export type ConsensusEvaluationOutcome<T extends ConsensusVoteEntry> =
  | {
      readonly status: 'skipped';
      readonly skipReason:
        | 'missing-template-key'
        | 'insufficient-templates'
        | 'insufficient-distinct-pages'
        | 'below-consensus-ratio'
        | 'diluted-by-uncertainty'
        | 'bimodal-subpattern';
      readonly totalDenominator: number;
      readonly measuredTemplates: number;
      readonly distribution: Record<string, number>;
      readonly pValue?: number;
      readonly consensusValue?: string;
      readonly consensusCount?: number;
      readonly consensusRatio?: number;
    }
  | {
      readonly status: 'consistent';
      readonly totalDenominator: number;
      readonly measuredTemplates: number;
      readonly distribution: Record<string, number>;
      readonly pValue: number;
      readonly consensusValue: string;
      readonly consensusCount: number;
      readonly consensusRatio: number;
    }
  | {
      readonly status: 'candidate';
      readonly totalDenominator: number;
      readonly measuredTemplates: number;
      readonly distribution: Record<string, number>;
      readonly pValue: number;
      readonly consensusValue: string;
      readonly consensusCount: number;
      readonly consensusRatio: number;
      readonly outlierEntries: readonly { readonly value: string; readonly templates: readonly T[] }[];
    };

/**
 * Shared template-deduped consensus voting evaluator (one template = one vote).
 * Counts conflicted, unknown, incomplete, split, and untemplated observations honestly in the
 * denominator (`totalDenominator = measuredTemplates + uncertaintyCount`), and uses upper-tail
 * binomial consensus p-values (`exactUpperTailConsensusPValue`).
 */
export function evaluateConsensusVotes<T extends ConsensusVoteEntry>(
  input: ConsensusEvaluationInput<T>,
): ConsensusEvaluationOutcome<T> {
  const {
    templateVotes,
    uncertaintyCount,
    untemplatedCount,
    minTemplates,
    minDistinctPages,
    minConsensusRatio,
    explicitMaxOutlierCluster,
    maxOutlierClusterCount,
  } = input;

  const distribution: Record<string, number> = {};
  const templatesByValue = new Map<string, T[]>();
  const distinctPageSet = new Set<string>();

  for (const tv of templateVotes) {
    distribution[tv.value] = (distribution[tv.value] ?? 0) + 1;
    const list = templatesByValue.get(tv.value);
    if (list) list.push(tv);
    else templatesByValue.set(tv.value, [tv]);
    for (const pk of tv.pageKeys) distinctPageSet.add(pk);
  }

  const measuredTemplates = templateVotes.length;
  const totalDenominator = measuredTemplates + uncertaintyCount;

  if (measuredTemplates === 0 && untemplatedCount > 0) {
    return {
      status: 'skipped',
      skipReason: 'missing-template-key',
      totalDenominator,
      measuredTemplates,
      distribution,
    };
  }

  if (totalDenominator < minTemplates || measuredTemplates < 2) {
    return {
      status: 'skipped',
      skipReason: 'insufficient-templates',
      totalDenominator,
      measuredTemplates,
      distribution,
    };
  }

  if (distinctPageSet.size < minDistinctPages) {
    return {
      status: 'skipped',
      skipReason: 'insufficient-distinct-pages',
      totalDenominator,
      measuredTemplates,
      distribution,
    };
  }

  const sortedCounts = [...templatesByValue.entries()].sort(
    (a, b) => b[1].length - a[1].length || compareCanonicalStrings(a[0], b[0]),
  );
  const [consensusValue, consensusTemplates] = sortedCounts[0];
  const consensusCount = consensusTemplates.length;
  const consensusRatio = consensusCount / totalDenominator;
  const pValue = exactUpperTailConsensusPValue(consensusCount, totalDenominator);

  if (sortedCounts.length === 1 && uncertaintyCount === 0) {
    return {
      status: 'consistent',
      totalDenominator,
      measuredTemplates,
      distribution,
      pValue,
      consensusValue,
      consensusCount,
      consensusRatio,
    };
  }

  if (consensusRatio < minConsensusRatio) {
    return {
      status: 'skipped',
      skipReason: 'below-consensus-ratio',
      totalDenominator,
      measuredTemplates,
      distribution,
      pValue,
      consensusValue,
      consensusCount,
      consensusRatio,
    };
  }

  const clusterCap = explicitMaxOutlierCluster
    ? maxOutlierClusterCount
    : Math.max(maxOutlierClusterCount, Math.floor(totalDenominator * 0.1));

  const outlierEntries = sortedCounts
    .slice(1)
    .filter(([, list]) => list.length <= clusterCap)
    .map(([value, list]) => ({ value, templates: list }));

  if (outlierEntries.length === 0) {
    return {
      status: 'skipped',
      skipReason: sortedCounts.length === 1 ? 'diluted-by-uncertainty' : 'bimodal-subpattern',
      totalDenominator,
      measuredTemplates,
      distribution,
      pValue,
      consensusValue,
      consensusCount,
      consensusRatio,
    };
  }

  return {
    status: 'candidate',
    totalDenominator,
    measuredTemplates,
    distribution,
    pValue,
    consensusValue,
    consensusCount,
    consensusRatio,
    outlierEntries,
  };
}

export interface BhTestBucketInput {
  readonly bucketKey: string;
  readonly pValue: number;
}

export interface BhTestBucketResult {
  readonly bucketKey: string;
  readonly pValue: number;
  readonly bhAdjustedPValue: number;
  readonly significant: boolean;
}

/**
 * Benjamini-Hochberg (BH) step-up FDR multiplicity adjustment across ALL tested buckets.
 * Preserves deterministic canonical ordering on p-value ties and never pre-filters low-consensus tests.
 */
export function applyBenjaminiHochberg(
  buckets: readonly BhTestBucketInput[],
  alpha: number,
  applyMultipleTestingGuard = true,
): BhTestBucketResult[] {
  const m = buckets.length;
  if (m === 0) return [];

  const ranked = buckets
    .map((rec, originalIndex) => ({ rec, originalIndex }))
    .sort(
      (a, b) =>
        a.rec.pValue - b.rec.pValue ||
        compareCanonicalStrings(a.rec.bucketKey, b.rec.bucketKey),
    );

  const results = new Array<BhTestBucketResult>(m);
  let runningMin = 1;
  for (let rankIdx = m - 1; rankIdx >= 0; rankIdx--) {
    const rank = rankIdx + 1;
    const rawAdj = (ranked[rankIdx].rec.pValue * m) / rank;
    runningMin = Math.min(runningMin, Math.min(1, rawAdj));
    const bhAdjustedPValue = runningMin;
    const effectiveP = applyMultipleTestingGuard ? bhAdjustedPValue : ranked[rankIdx].rec.pValue;
    results[ranked[rankIdx].originalIndex] = {
      bucketKey: ranked[rankIdx].rec.bucketKey,
      pValue: ranked[rankIdx].rec.pValue,
      bhAdjustedPValue,
      significant: effectiveP <= alpha,
    };
  }

  return results;
}

/**
 * Extracts a normalized app/origin key for cross-view stratification:
 * explicit `appKey` wins; otherwise extracts HTTP(S) origin from `pageKey`; else `'default'`.
 */
export function resolveConsistencyAppKey(appKey: string | undefined, pageKey: string): string {
  const explicit = appKey?.trim();
  if (explicit) return explicit;
  const trimmedPage = pageKey.trim();
  const originMatch = /^([a-z][a-z0-9+.-]*:\/\/[^/?#]+)/i.exec(trimmedPage);
  if (originMatch) return originMatch[1].toLowerCase();
  return 'default';
}

/**
 * Normalizes color scheme into the closed 3-value stratification domain `'light' | 'dark' | 'unknown'`.
 */
export function resolveConsistencyColorScheme(
  colorScheme?: 'light' | 'dark' | 'unknown',
  scheme?: 'light' | 'dark' | 'no-preference',
): 'light' | 'dark' | 'unknown' {
  if (colorScheme === 'light' || colorScheme === 'dark') return colorScheme;
  if (scheme === 'light' || scheme === 'dark') return scheme;
  return 'unknown';
}
