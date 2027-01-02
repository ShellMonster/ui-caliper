import { RULE_CATALOG, type FindingRule, type PlatformKind } from '../../src/index.js';
import {
  classifyConfidenceTier,
  clopperPearsonOneSidedUpper,
  clopperPearsonTwoSided,
  logGamma,
  regularizedIncompleteBeta,
  type ConfidenceTier,
  type ExactBinomialInterval,
  type ExactOneSidedUpperBound,
} from './clopper-pearson.js';
import type {
  EvaluatedDomain,
  FourStateSampleResult,
  GroundTruthManifestV2,
  HighRiskFamilyId,
  MotherSampleManifest,
} from './types.js';

export {
  classifyConfidenceTier,
  clopperPearsonOneSidedUpper,
  clopperPearsonTwoSided,
  logGamma,
  regularizedIncompleteBeta,
  type ConfidenceTier,
  type ExactBinomialInterval,
  type ExactOneSidedUpperBound,
};

export type SplitScope = 'dev' | 'holdout' | 'all';

export interface DimensionStatsEntry {
  readonly key: string;
  readonly eligibleClusters: number;
  readonly motherSamples: number;
  readonly totalReplayRecords: number;
  readonly passedMotherSamples: number;
  readonly captureRate: number | null;
  readonly tpCount: number;
  readonly fpCount: number;
  readonly fnCount: number;
  readonly forbiddenFpCount: number;
  readonly cleanClustersEligible: number;
  readonly cleanClustersWithZeroFp: number;
  readonly cleanZeroFpRate: number | null;
  readonly precision: ExactBinomialInterval;
  readonly injectionRecall: ExactBinomialInterval;
  readonly clusterFpRate: number | null;
  readonly fpUpperBound95: ExactOneSidedUpperBound;
  readonly confidenceTier: ConfidenceTier;
}

export interface SplitStatsSummary {
  readonly split: SplitScope;
  readonly overall: DimensionStatsEntry;
  readonly byPlatform: Readonly<Record<string, DimensionStatsEntry>>;
  readonly byFamily: Readonly<Record<string, DimensionStatsEntry>>;
  readonly byRule: Readonly<Record<string, DimensionStatsEntry>>;
}

export interface GeneralizationGapSummary {
  readonly devClusters: number;
  readonly holdoutClusters: number;
  readonly totalClusters: number;
  readonly devCaptureRate: number | null;
  readonly holdoutCaptureRate: number | null;
  readonly captureRateGap: number | null;
  readonly devForbiddenFpCount: number;
  readonly holdoutForbiddenFpCount: number;
  readonly devCleanZeroFpRate: number | null;
  readonly holdoutCleanZeroFpRate: number | null;
  readonly cleanZeroFpRateGap: number | null;
  readonly devPrecision: number | null;
  readonly holdoutPrecision: number | null;
  readonly precisionGap: number | null;
  readonly devInjectionRecall: number | null;
  readonly holdoutInjectionRecall: number | null;
  readonly injectionRecallGap: number | null;
  readonly gatePassed: boolean;
}

export interface ExactCorpusStatsReport {
  readonly splits: {
    readonly dev: SplitStatsSummary;
    readonly holdout: SplitStatsSummary;
    readonly all: SplitStatsSummary;
  };
  readonly generalizationGap: GeneralizationGapSummary;
}

function ruleDomain(rule: FindingRule): EvaluatedDomain {
  const meta = RULE_CATALOG[rule];
  if (meta.axis === 'optical') return 'optical';
  if (
    rule === 'peer-font-size-drift' ||
    rule === 'heading-size-inversion' ||
    rule === 'text-line-box-cramped'
  ) {
    return 'typography';
  }
  return 'geometry';
}

function isDomainMeasuredInViews(
  result: FourStateSampleResult,
  domain: EvaluatedDomain,
): boolean {
  const views = result.states.A.views;
  if (domain === 'geometry') {
    return views.some(
      (v) =>
        v.coverage.geometry.railsExecuted &&
        v.coverage.geometry.spacingExecuted &&
        !v.coverage.geometry.truncated,
    );
  }
  if (domain === 'optical') {
    return views.some(
      (v) =>
        v.coverage.optical.executed &&
        v.coverage.optical.evaluated >= 1 &&
        !v.coverage.optical.disabledReason &&
        v.coverage.optical.skippedTruncated === 0,
    );
  }
  return views.some(
    (v) => v.coverage.typography?.state === 'measured' && !v.coverage.typography.truncated,
  );
}

function buildDimensionStats(
  key: string,
  samples: readonly MotherSampleManifest[],
  results: readonly FourStateSampleResult[],
): DimensionStatsEntry {
  const byId = new Map(samples.map((s) => [s.sampleId, s] as const));
  const clusters = new Set<string>();
  const cleanClusters = new Set<string>();
  const cleanFpClusters = new Set<string>();
  const anyFpClusters = new Set<string>();

  let passedMotherSamples = 0;
  let reqAttempts = 0;
  let captured = 0;
  let tpCount = 0;
  let fpCount = 0;
  let fnCount = 0;
  let forbiddenFpCount = 0;

  for (const r of results) {
    const m = byId.get(r.sampleId);
    if (!m) continue;
    clusters.add(m.sourceClusterId);
    if (r.ok) passedMotherSamples++;

    for (const st of [r.states.A, r.states.N, r.states.B, r.states.A_prime]) {
      const reqCount = m.requiredCapturedTargets.length;
      const missingOrDup = new Set([
        ...st.missingRequiredTargets,
        ...st.duplicateRequiredTargets,
      ]).size;
      reqAttempts += reqCount;
      captured += Math.max(0, reqCount - missingOrDup);
      forbiddenFpCount += st.match.forbiddenFpHits.length;
      if (st.match.falsePositives.length > 0 || st.match.forbiddenFpHits.length > 0) {
        anyFpClusters.add(m.sourceClusterId);
      }
    }

    if (m.baselineExpectedTP.length === 0) {
      cleanClusters.add(m.sourceClusterId);
      if (
        r.states.A.match.falsePositives.length > 0 ||
        r.states.A.match.forbiddenFpHits.length > 0
      ) {
        cleanFpClusters.add(m.sourceClusterId);
      }
    }

    tpCount += r.states.B.match.matched.length;
    fnCount += r.states.B.match.falseNegatives.length;
    fpCount += r.states.A.match.falsePositives.length + r.states.B.match.falsePositives.length;
  }

  const nClusters = clusters.size;
  const cleanZero = cleanClusters.size - cleanFpClusters.size;
  const clusterFpCount = anyFpClusters.size;

  return {
    key,
    eligibleClusters: nClusters,
    motherSamples: results.length,
    totalReplayRecords: results.length * 4,
    passedMotherSamples,
    captureRate: reqAttempts > 0 ? captured / reqAttempts : null,
    tpCount,
    fpCount,
    fnCount,
    forbiddenFpCount,
    cleanClustersEligible: cleanClusters.size,
    cleanClustersWithZeroFp: cleanZero,
    cleanZeroFpRate: cleanClusters.size > 0 ? cleanZero / cleanClusters.size : null,
    precision: clopperPearsonTwoSided(tpCount, tpCount + fpCount),
    injectionRecall: clopperPearsonTwoSided(tpCount, tpCount + fnCount),
    clusterFpRate: nClusters > 0 ? clusterFpCount / nClusters : null,
    fpUpperBound95: clopperPearsonOneSidedUpper(clusterFpCount, nClusters),
    confidenceTier: classifyConfidenceTier(nClusters),
  };
}

function buildRuleStatsMap(
  samples: readonly MotherSampleManifest[],
  results: readonly FourStateSampleResult[],
): Readonly<Record<string, DimensionStatsEntry>> {
  const byId = new Map(samples.map((s) => [s.sampleId, s] as const));
  const activeRules = new Set<FindingRule>();

  for (const m of samples) {
    for (const e of [
      ...m.baselineExpectedTP,
      ...m.counterfactualInjection.injectedDirectDefects,
      ...m.counterfactualInjection.expectedConcomitantDefects,
    ]) {
      activeRules.add(e.rule);
    }
    for (const f of m.forbiddenFP) {
      for (const r of f.rules) {
        if (r !== '*') activeRules.add(r);
      }
    }
  }
  for (const res of results) {
    for (const st of [res.states.A, res.states.N, res.states.B, res.states.A_prime]) {
      for (const fp of st.match.falsePositives) activeRules.add(fp.finding.rule);
      for (const hit of st.match.forbiddenFpHits) activeRules.add(hit.rule);
    }
  }

  const out: Record<string, DimensionStatsEntry> = {};
  for (const rule of [...activeRules].sort()) {
    const meta = RULE_CATALOG[rule];
    const dom = ruleDomain(rule);
    const eligibleClusters = new Set<string>();
    const cleanEligible = new Set<string>();
    const cleanWithFp = new Set<string>();
    const fpClusters = new Set<string>();

    let motherSamples = 0;
    let passedMotherSamples = 0;
    let reqAttempts = 0;
    let captured = 0;
    let tpCount = 0;
    let fpCount = 0;
    let fnCount = 0;
    let forbiddenFpCount = 0;

    for (const r of results) {
      const m = byId.get(r.sampleId);
      if (!m) continue;
      if (!meta.applicablePlatforms.includes(m.platform)) continue;
      if (!isDomainMeasuredInViews(r, dom)) continue;

      eligibleClusters.add(m.sourceClusterId);
      motherSamples++;
      if (r.ok) passedMotherSamples++;

      for (const st of [r.states.A, r.states.N, r.states.B, r.states.A_prime]) {
        const reqCount = m.requiredCapturedTargets.length;
        const miss = new Set([...st.missingRequiredTargets, ...st.duplicateRequiredTargets]).size;
        reqAttempts += reqCount;
        captured += Math.max(0, reqCount - miss);
      }

      if (!m.baselineExpectedTP.some((e) => e.rule === rule)) {
        cleanEligible.add(m.sourceClusterId);
        const baseFp =
          r.states.A.match.falsePositives.some((fp) => fp.finding.rule === rule) ||
          r.states.A.match.forbiddenFpHits.some((h) => h.rule === rule);
        if (baseFp) cleanWithFp.add(m.sourceClusterId);
      }

      const bMatched = r.states.B.match.matched.filter((x) => x.rule === rule).length;
      const bFn = r.states.B.match.falseNegatives.filter((x) => x.rule === rule).length;
      const ruleFpA = r.states.A.match.falsePositives.filter((x) => x.finding.rule === rule).length;
      const ruleFpB = r.states.B.match.falsePositives.filter((x) => x.finding.rule === rule).length;
      const ruleForb = [r.states.A, r.states.N, r.states.B, r.states.A_prime].reduce(
        (sum, st) => sum + st.match.forbiddenFpHits.filter((h) => h.rule === rule).length,
        0,
      );

      tpCount += bMatched;
      fnCount += bFn;
      fpCount += ruleFpA + ruleFpB;
      forbiddenFpCount += ruleForb;
      if (ruleFpA + ruleFpB + ruleForb > 0) fpClusters.add(m.sourceClusterId);
    }

    const n = eligibleClusters.size;
    const kFp = fpClusters.size;
    const cleanZero = cleanEligible.size - cleanWithFp.size;

    out[rule] = {
      key: rule,
      eligibleClusters: n,
      motherSamples,
      totalReplayRecords: motherSamples * 4,
      passedMotherSamples,
      captureRate: reqAttempts > 0 ? captured / reqAttempts : null,
      tpCount,
      fpCount,
      fnCount,
      forbiddenFpCount,
      cleanClustersEligible: cleanEligible.size,
      cleanClustersWithZeroFp: cleanZero,
      cleanZeroFpRate: cleanEligible.size > 0 ? cleanZero / cleanEligible.size : null,
      precision: clopperPearsonTwoSided(tpCount, tpCount + fpCount),
      injectionRecall: clopperPearsonTwoSided(tpCount, tpCount + fnCount),
      clusterFpRate: n > 0 ? kFp / n : null,
      fpUpperBound95: clopperPearsonOneSidedUpper(kFp, n),
      confidenceTier: classifyConfidenceTier(n),
    };
  }
  return out;
}

function summarizeSplit(
  split: SplitScope,
  samples: readonly MotherSampleManifest[],
  results: readonly FourStateSampleResult[],
): SplitStatsSummary {
  const byPlatform: Record<string, DimensionStatsEntry> = {};
  for (const p of [...new Set(results.map((r) => r.platform))].sort() as PlatformKind[]) {
    byPlatform[p] = buildDimensionStats(
      p,
      samples.filter((s) => s.platform === p),
      results.filter((r) => r.platform === p),
    );
  }

  const byFamily: Record<string, DimensionStatsEntry> = {};
  for (const f of [...new Set(results.map((r) => r.familyId))].sort() as HighRiskFamilyId[]) {
    byFamily[f] = buildDimensionStats(
      f,
      samples.filter((s) => s.familyId === f),
      results.filter((r) => r.familyId === f),
    );
  }

  return {
    split,
    overall: buildDimensionStats(split, samples, results),
    byPlatform,
    byFamily,
    byRule: buildRuleStatsMap(samples, results),
  };
}

function diffOrNull(a: number | null, b: number | null): number | null {
  return a !== null && b !== null ? a - b : null;
}

/**
 * Produces exact Clopper-Pearson stratified statistics across dev, holdout, and combined splits,
 * strictly counting independent `sourceClusterId`s (never inflating N by 4x replay states).
 */
export function buildExactCorpusStatsReport(input: {
  readonly dev: {
    readonly manifest: GroundTruthManifestV2;
    readonly results: readonly FourStateSampleResult[];
  };
  readonly holdout: {
    readonly manifest: GroundTruthManifestV2;
    readonly results: readonly FourStateSampleResult[];
  };
}): ExactCorpusStatsReport {
  const devSummary = summarizeSplit('dev', input.dev.manifest.samples, input.dev.results);
  const holdoutSummary = summarizeSplit('holdout', input.holdout.manifest.samples, input.holdout.results);
  const allSummary = summarizeSplit(
    'all',
    [...input.dev.manifest.samples, ...input.holdout.manifest.samples],
    [...input.dev.results, ...input.holdout.results],
  );

  const d = devSummary.overall;
  const h = holdoutSummary.overall;
  const allDevPassed = input.dev.results.every((r) => r.ok);
  const allHoldoutPassed = input.holdout.results.every((r) => r.ok);

  return {
    splits: { dev: devSummary, holdout: holdoutSummary, all: allSummary },
    generalizationGap: {
      devClusters: d.eligibleClusters,
      holdoutClusters: h.eligibleClusters,
      totalClusters: allSummary.overall.eligibleClusters,
      devCaptureRate: d.captureRate,
      holdoutCaptureRate: h.captureRate,
      captureRateGap: diffOrNull(d.captureRate, h.captureRate),
      devForbiddenFpCount: d.forbiddenFpCount,
      holdoutForbiddenFpCount: h.forbiddenFpCount,
      devCleanZeroFpRate: d.cleanZeroFpRate,
      holdoutCleanZeroFpRate: h.cleanZeroFpRate,
      cleanZeroFpRateGap: diffOrNull(d.cleanZeroFpRate, h.cleanZeroFpRate),
      devPrecision: d.precision.pointEstimate,
      holdoutPrecision: h.precision.pointEstimate,
      precisionGap: diffOrNull(d.precision.pointEstimate, h.precision.pointEstimate),
      devInjectionRecall: d.injectionRecall.pointEstimate,
      holdoutInjectionRecall: h.injectionRecall.pointEstimate,
      injectionRecallGap: diffOrNull(d.injectionRecall.pointEstimate, h.injectionRecall.pointEstimate),
      gatePassed:
        allDevPassed &&
        allHoldoutPassed &&
        d.captureRate === 1 &&
        h.captureRate === 1 &&
        d.forbiddenFpCount === 0 &&
        h.forbiddenFpCount === 0,
    },
  };
}
