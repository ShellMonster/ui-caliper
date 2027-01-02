import type {
  FourStateSampleResult,
  GroundTruthManifestV2,
  MotherSampleManifest,
} from './types.js';

export type ClopperPearsonBoundStatus =
  | 'insufficient-sample-for-1pct-bound'
  | 'meets-1pct-bound'
  | 'exceeds-1pct-bound';

export interface ClopperPearsonUpperResult {
  readonly events: number;
  readonly independentTrials: number;
  readonly upperBound95: number | null;
  readonly status: ClopperPearsonBoundStatus;
}

export interface StratifiedRealCorpusMetrics {
  /** Distinct independent sourceClusterId count (NEVER inflated by 4-state replays). */
  readonly independentClusters: number;
  readonly motherSamples: number;
  /** Total four-state replay records evaluated (motherSamples * 4). */
  readonly totalReplayRecords: number;
  readonly passedMotherSamples: number;
  readonly passedReplayRecords: number;
  readonly requiredTargetAttempts: number;
  readonly capturedTargets: number;
  readonly captureRate: number | null;
  readonly forbiddenFpCount: number;
  readonly cleanIndependentClusters: number;
  readonly cleanZeroFpClusters: number;
  readonly cleanZeroFpRate: number | null;
  readonly injectionExpectedCount: number;
  readonly injectionMatchedCount: number;
  readonly injectionRecall: number | null;
  readonly negativeEquivalenceRate: number | null;
  readonly restoreEquivalenceRate: number | null;
  readonly grayZoneCount: number;
  readonly grayZoneRatio: number;
  readonly fpUpperBound95: ClopperPearsonUpperResult;
}

export interface RealCorpusMetricsReport {
  readonly corpusId: string;
  readonly overall: StratifiedRealCorpusMetrics;
  readonly byPlatform: Readonly<Record<string, StratifiedRealCorpusMetrics>>;
  readonly byFamily: Readonly<Record<string, StratifiedRealCorpusMetrics>>;
  readonly byRule: Readonly<Record<string, {
    readonly independentClusters: number;
    readonly expectedInjections: number;
    readonly matchedInjections: number;
    readonly injectionRecall: number | null;
    readonly falsePositives: number;
    readonly forbiddenFpCount: number;
  }>>;
}

const MIN_TRIALS_FOR_1PCT_AT_95 = 299; // 1 - 0.05^(1/298) = 0.010002 > 0.01

function round4(n: number): number {
  return Math.round(n * 10_000) / 10_000;
}

function logFactorial(n: number): number {
  let sum = 0;
  for (let i = 2; i <= n; i++) sum += Math.log(i);
  return sum;
}

function binomialCdf(k: number, n: number, p: number): number {
  if (p <= 0) return 1;
  if (p >= 1) return k >= n ? 1 : 0;
  const logN = logFactorial(n);
  const logP = Math.log(p);
  const logQ = Math.log(1 - p);
  let total = 0;
  for (let i = 0; i <= k; i++) {
    const logTerm = logN - logFactorial(i) - logFactorial(n - i) + i * logP + (n - i) * logQ;
    total += Math.exp(logTerm);
  }
  return total;
}

/**
 * Computes exact one-sided 95% Clopper-Pearson binomial upper confidence bound
 * for `events` failures in `independentTrials` independent source clusters.
 * Strictly refuses to claim `<= 1%` bound when `independentTrials < 299`.
 */
export function computeClopperPearsonUpper95(
  events: number,
  independentTrials: number,
): ClopperPearsonUpperResult {
  if (independentTrials <= 0) {
    return {
      events,
      independentTrials: 0,
      upperBound95: null,
      status: 'insufficient-sample-for-1pct-bound',
    };
  }
  const k = Math.max(0, Math.min(independentTrials, events));
  const alpha = 0.05;
  let upper: number;
  if (k === 0) {
    upper = 1 - Math.pow(alpha, 1 / independentTrials);
  } else if (k >= independentTrials) {
    upper = 1;
  } else {
    let lo = k / independentTrials;
    let hi = 1;
    for (let iter = 0; iter < 64; iter++) {
      const mid = (lo + hi) / 2;
      if (binomialCdf(k, independentTrials, mid) > alpha) {
        lo = mid;
      } else {
        hi = mid;
      }
    }
    upper = (lo + hi) / 2;
  }

  const rounded = round4(upper);
  const status: ClopperPearsonBoundStatus =
    independentTrials < MIN_TRIALS_FOR_1PCT_AT_95
      ? 'insufficient-sample-for-1pct-bound'
      : rounded <= 0.01
        ? 'meets-1pct-bound'
        : 'exceeds-1pct-bound';

  return {
    events: k,
    independentTrials,
    upperBound95: rounded,
    status,
  };
}

function summarizeSlice(
  samples: readonly MotherSampleManifest[],
  results: readonly FourStateSampleResult[],
): StratifiedRealCorpusMetrics {
  const sampleById = new Map(samples.map((s) => [s.sampleId, s] as const));
  const clusterSet = new Set<string>();
  const cleanClustersAll = new Set<string>();
  const cleanClustersWithFp = new Set<string>();

  let passedMotherSamples = 0;
  let passedReplayRecords = 0;
  let requiredTargetAttempts = 0;
  let capturedTargets = 0;
  let forbiddenFpCount = 0;
  let injectionExpectedCount = 0;
  let injectionMatchedCount = 0;
  let negPassed = 0;
  let restorePassed = 0;
  let grayZoneCount = 0;
  let zoneDenom = 0;

  for (const r of results) {
    const m = sampleById.get(r.sampleId);
    if (!m) continue;
    clusterSet.add(m.sourceClusterId);
    if (r.ok) passedMotherSamples++;

    const stateList = [r.states.A, r.states.N, r.states.B, r.states.A_prime];
    for (const st of stateList) {
      if (st.ok) passedReplayRecords++;
      const reqCount = m.requiredCapturedTargets.length;
      const missingOrDup = new Set([
        ...st.missingRequiredTargets,
        ...st.duplicateRequiredTargets,
      ]).size;
      requiredTargetAttempts += reqCount;
      capturedTargets += Math.max(0, reqCount - missingOrDup);
      forbiddenFpCount += st.match.forbiddenFpHits.length;
    }

    if (m.baselineExpectedTP.length === 0) {
      cleanClustersAll.add(m.sourceClusterId);
      if (
        r.states.A.match.falsePositives.length > 0 ||
        r.states.A.match.forbiddenFpHits.length > 0
      ) {
        cleanClustersWithFp.add(m.sourceClusterId);
      }
    }

    const removed = new Set(m.counterfactualInjection.removedBaselineDefectIds);
    const expectedBCount =
      m.baselineExpectedTP.filter((e) => !removed.has(e.id)).length +
      m.counterfactualInjection.injectedDirectDefects.length +
      m.counterfactualInjection.expectedConcomitantDefects.length;
    injectionExpectedCount += expectedBCount;
    injectionMatchedCount += r.states.B.match.matched.length;

    if (r.states.N.ok && r.states.N.equivalenceErrors.length === 0) negPassed++;
    if (r.states.A_prime.ok && r.states.A_prime.equivalenceErrors.length === 0) restorePassed++;

    grayZoneCount += m.monitoredGrayZone.length;
    zoneDenom +=
      m.baselineExpectedTP.length +
      m.forbiddenFP.length +
      m.counterfactualInjection.injectedDirectDefects.length +
      m.monitoredGrayZone.length;
  }

  const cleanIndependentClusters = cleanClustersAll.size;
  const cleanFpClusters = cleanClustersWithFp.size;
  const cleanZeroFpClusters = cleanIndependentClusters - cleanFpClusters;

  return {
    independentClusters: clusterSet.size,
    motherSamples: results.length,
    totalReplayRecords: results.length * 4,
    passedMotherSamples,
    passedReplayRecords,
    requiredTargetAttempts,
    capturedTargets,
    captureRate:
      requiredTargetAttempts > 0 ? round4(capturedTargets / requiredTargetAttempts) : null,
    forbiddenFpCount,
    cleanIndependentClusters,
    cleanZeroFpClusters,
    cleanZeroFpRate:
      cleanIndependentClusters > 0
        ? round4(cleanZeroFpClusters / cleanIndependentClusters)
        : null,
    injectionExpectedCount,
    injectionMatchedCount,
    injectionRecall:
      injectionExpectedCount > 0 ? round4(injectionMatchedCount / injectionExpectedCount) : null,
    negativeEquivalenceRate: results.length > 0 ? round4(negPassed / results.length) : null,
    restoreEquivalenceRate: results.length > 0 ? round4(restorePassed / results.length) : null,
    grayZoneCount,
    grayZoneRatio: zoneDenom > 0 ? round4(grayZoneCount / zoneDenom) : 0,
    fpUpperBound95: computeClopperPearsonUpper95(cleanFpClusters, cleanIndependentClusters),
  };
}

/**
 * Produces honest cluster-stratified metrics across platform, family, and rule.
 * Strictly separates `independentClusters` from `totalReplayRecords`.
 */
export function aggregateRealCorpusMetrics(
  manifest: GroundTruthManifestV2,
  results: readonly FourStateSampleResult[],
): RealCorpusMetricsReport {
  const sampleById = new Map(manifest.samples.map((s) => [s.sampleId, s] as const));
  const byPlatform: Record<string, StratifiedRealCorpusMetrics> = {};
  const byFamily: Record<string, StratifiedRealCorpusMetrics> = {};

  const platforms = [...new Set(results.map((r) => r.platform))].sort();
  for (const p of platforms) {
    const subRes = results.filter((r) => r.platform === p);
    const subMan = manifest.samples.filter((s) => s.platform === p);
    byPlatform[p] = summarizeSlice(subMan, subRes);
  }

  const families = [...new Set(results.map((r) => r.familyId))].sort();
  for (const fam of families) {
    const subRes = results.filter((r) => r.familyId === fam);
    const subMan = manifest.samples.filter((s) => s.familyId === fam);
    byFamily[fam] = summarizeSlice(subMan, subRes);
  }

  const ruleAcc = new Map<
    string,
    {
      clusters: Set<string>;
      expectedInjections: number;
      matchedInjections: number;
      falsePositives: number;
      forbiddenFpCount: number;
    }
  >();
  const ensureRule = (rule: string) => {
    let entry = ruleAcc.get(rule);
    if (!entry) {
      entry = {
        clusters: new Set(),
        expectedInjections: 0,
        matchedInjections: 0,
        falsePositives: 0,
        forbiddenFpCount: 0,
      };
      ruleAcc.set(rule, entry);
    }
    return entry;
  };

  for (const r of results) {
    const m = sampleById.get(r.sampleId);
    if (!m) continue;
    for (const exp of [
      ...m.counterfactualInjection.injectedDirectDefects,
      ...m.counterfactualInjection.expectedConcomitantDefects,
    ]) {
      const e = ensureRule(exp.rule);
      e.clusters.add(m.sourceClusterId);
      e.expectedInjections++;
    }
    for (const matched of r.states.B.match.matched) {
      const e = ensureRule(matched.rule);
      e.clusters.add(m.sourceClusterId);
      e.matchedInjections++;
    }
    for (const st of [r.states.A, r.states.N, r.states.B, r.states.A_prime]) {
      for (const fp of st.match.falsePositives) {
        ensureRule(fp.finding.rule).falsePositives++;
      }
      for (const hit of st.match.forbiddenFpHits) {
        ensureRule(hit.rule).forbiddenFpCount++;
      }
    }
  }

  const byRule: Record<
    string,
    {
      readonly independentClusters: number;
      readonly expectedInjections: number;
      readonly matchedInjections: number;
      readonly injectionRecall: number | null;
      readonly falsePositives: number;
      readonly forbiddenFpCount: number;
    }
  > = {};
  for (const rule of [...ruleAcc.keys()].sort()) {
    const a = ruleAcc.get(rule)!;
    byRule[rule] = {
      independentClusters: a.clusters.size,
      expectedInjections: a.expectedInjections,
      matchedInjections: a.matchedInjections,
      injectionRecall:
        a.expectedInjections > 0 ? round4(a.matchedInjections / a.expectedInjections) : null,
      falsePositives: a.falsePositives,
      forbiddenFpCount: a.forbiddenFpCount,
    };
  }

  return {
    corpusId: manifest.corpusId,
    overall: summarizeSlice(manifest.samples, results),
    byPlatform,
    byFamily,
    byRule,
  };
}
