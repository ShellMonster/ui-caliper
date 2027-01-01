import { round2 } from '../geometry.js';
import { compareCanonicalStrings } from '../order.js';
import type { ReportLang } from '../types/base.js';
import {
  applyBenjaminiHochberg,
  boundConsistencyObservations,
  evaluateStratifiedConsensus,
  type BhTestBucketResult,
} from './bh-consensus.js';
import {
  buildCrossViewTypographyObservations,
  classifyTypographyViewportBucket,
  clusterDominantFontSize,
  DEFAULT_TYPOGRAPHY_SPLIT_SHARE,
  formatFontScaleBucket,
  MAX_TYPOGRAPHY_CROSS_VIEW_OBSERVATIONS,
  parseCrossViewObservation,
} from './consistency-typography-parse.js';
import type {
  CrossViewConsistencyOptions,
  CrossViewTypographyAdvisory,
  CrossViewTypographyBucketSummary,
  CrossViewTypographyObservation,
} from './types.js';

export {
  buildCrossViewTypographyObservations,
  classifyTypographyViewportBucket,
  clusterDominantFontSize,
  formatFontScaleBucket,
  MAX_TYPOGRAPHY_CROSS_VIEW_OBSERVATIONS,
  parseCrossViewObservation,
};

export const DEFAULT_TYPOGRAPHY_MIN_TEMPLATES = 12;
export const DEFAULT_TYPOGRAPHY_MIN_DISTINCT_PAGES = 5;
export const DEFAULT_TYPOGRAPHY_MIN_DELTA = 0.75;

export interface TypographyConflictRecord {
  readonly canonicalKey: string;
  readonly trait: 'templateKey' | 'fontSize';
  readonly values: readonly string[];
  readonly viewIds: readonly string[];
}

export interface EvaluatedTypographyBucketCandidate {
  readonly bucketIndex: number;
  readonly bucketKey: string;
  readonly pValue: number;
  readonly dimensions: CrossViewTypographyAdvisory['dimensions'];
  readonly consensusFontSize: number;
  readonly consensusCount: number;
  readonly totalDenominator: number;
  readonly consensusRatio: number;
  readonly outlierEntries: readonly {
    readonly value: string;
    readonly fontSize: number;
    readonly delta: number;
    readonly templates: readonly {
      readonly templateKey: string;
      readonly pageKey: string;
      readonly surfaceKey: string;
      readonly fontSize: number;
      readonly viewIds: readonly string[];
      readonly sampleIds: readonly string[];
      readonly atomIds: readonly string[];
    }[];
  }[];
}

export interface TypographyConsistencyEvaluation {
  readonly buckets: CrossViewTypographyBucketSummary[];
  readonly tested: {
    readonly bucketIndex: number;
    readonly bucketKey: string;
    readonly pValue: number;
    readonly candidate?: EvaluatedTypographyBucketCandidate;
  }[];
  readonly conflicts: TypographyConflictRecord[];
  readonly dedupedInstances: number;
  readonly dedupedTemplates: number;
  readonly untemplatedObservations: number;
}

function makeTypographyBucketKey(obs: CrossViewTypographyObservation): string {
  return [
    obs.appKey,
    obs.platform,
    obs.unit,
    obs.viewportBucket,
    `cw:${obs.containerWidthBucket}`,
    obs.colorScheme,
    `fs:${obs.fontScaleBucket}`,
    obs.script,
    obs.layer,
    obs.role,
    `slot:${obs.slot}`,
    obs.state,
  ].join('|');
}

export function evaluateCrossViewTypographyBuckets(
  observations: readonly CrossViewTypographyObservation[],
  options: CrossViewConsistencyOptions | undefined,
): TypographyConsistencyEvaluation {
  const minTemplates = options?.typographyMinTemplates ?? DEFAULT_TYPOGRAPHY_MIN_TEMPLATES;
  const minDistinctPages = options?.typographyMinDistinctPages ?? DEFAULT_TYPOGRAPHY_MIN_DISTINCT_PAGES;
  const minConsensusRatio = options?.minConsensusRatio ?? 0.9;
  const explicitMaxOutlier = options?.maxOutlierClusterCount !== undefined;
  const maxOutlierClusterCount = options?.maxOutlierClusterCount ?? 2;
  const minDelta = options?.minTypographyDelta ?? DEFAULT_TYPOGRAPHY_MIN_DELTA;

  const stratified = evaluateStratifiedConsensus<
    CrossViewTypographyObservation,
    CrossViewTypographyAdvisory['dimensions'],
    'fontSize',
    'fontSize'
  >(observations, {
    getStratum: (obs) => {
      if ((obs.role as string) === 'excluded-decorative') return null;
      return {
        key: makeTypographyBucketKey(obs),
        meta: {
          appKey: obs.appKey,
          platform: obs.platform,
          unit: obs.unit,
          viewportBucket: obs.viewportBucket,
          containerWidthBucket: obs.containerWidthBucket,
          colorScheme: obs.colorScheme,
          fontScaleBucket: obs.fontScaleBucket,
          script: obs.script,
          layer: obs.layer,
          role: obs.role,
          slot: obs.slot,
          state: obs.state,
        },
      };
    },
    getPageKey: (obs) => obs.pageKey,
    getSurfaceKey: (obs) => obs.surfaceKey ?? obs.layer,
    getTemplateKey: (obs) => obs.templateKey,
    getViewId: (obs) => obs.viewId,
    isIncomplete: (obs) => obs.complete === false || obs.truncated === true,
    isSplit: (obs) => obs.isSplit || obs.dominantShare < DEFAULT_TYPOGRAPHY_SPLIT_SHARE - 1e-9,
    traits: ['fontSize'] as const,
    primaryTemplateCountTrait: 'fontSize',
    getTraitBucketKey: (stratumKey) => stratumKey,
    getConflictTrait: () => 'fontSize',
    extractTraitValue: (obs) => round2(obs.dominantFontSize).toFixed(2),
    getSampleIds: (obs) => obs.sampleIds,
    getAtomIds: (obs) => obs.atomIds,
    minTemplates,
    minDistinctPages,
    minConsensusRatio,
    explicitMaxOutlierCluster: explicitMaxOutlier,
    maxOutlierClusterCount,
  });

  const buckets: CrossViewTypographyBucketSummary[] = [];
  const tested: TypographyConsistencyEvaluation['tested'] = [];

  for (const evalBucket of stratified.buckets) {
    const d = evalBucket.meta;
    const voteOutcome = evalBucket.outcome;
    const baseSummary: Omit<
      CrossViewTypographyBucketSummary,
      'status' | 'skipReason' | 'pValue' | 'bhAdjustedPValue'
    > = {
      bucketKey: evalBucket.bucketKey,
      platform: d.platform,
      unit: d.unit,
      viewportBucket: d.viewportBucket,
      containerWidthBucket: d.containerWidthBucket,
      colorScheme: d.colorScheme,
      fontScaleBucket: d.fontScaleBucket,
      script: d.script,
      layer: d.layer,
      role: d.role,
      slot: d.slot,
      state: d.state,
      rawObservationCount: evalBucket.rawObservationCount,
      canonicalInstanceCount: evalBucket.canonicalInstanceCount,
      templateCount: voteOutcome.measuredTemplates,
      totalDenominator: voteOutcome.totalDenominator,
      conflictCount: evalBucket.conflictCount,
      splitCount: evalBucket.splitCount,
      incompleteCount: evalBucket.incompleteCount,
      untemplatedCount: evalBucket.untemplatedCount,
      distribution: voteOutcome.distribution,
    };

    if (voteOutcome.status !== 'candidate') {
      buckets.push(
        voteOutcome.status === 'consistent'
          ? { ...baseSummary, status: 'consistent', pValue: voteOutcome.pValue }
          : {
              ...baseSummary,
              status: 'skipped',
              skipReason: voteOutcome.skipReason,
              ...(voteOutcome.pValue !== undefined ? { pValue: voteOutcome.pValue } : {}),
            },
      );
      if (voteOutcome.pValue !== undefined) {
        tested.push({
          bucketIndex: buckets.length - 1,
          bucketKey: evalBucket.bucketKey,
          pValue: voteOutcome.pValue,
        });
      }
      continue;
    }

    const consensusFontSize = Number.parseFloat(voteOutcome.consensusValue);
    const totalOutliers = voteOutcome.outlierEntries.reduce((acc, e) => acc + e.templates.length, 0);
    const qualifiedOutliers =
      totalOutliers <= maxOutlierClusterCount
        ? voteOutcome.outlierEntries
            .map((e) => {
              const fontSize = Number.parseFloat(e.value);
              return {
                value: e.value,
                fontSize,
                delta: round2(fontSize - consensusFontSize),
                templates: e.templates,
              };
            })
            .filter((e) => Math.abs(e.delta) >= minDelta - 1e-6)
        : [];

    if (qualifiedOutliers.length === 0) {
      buckets.push({
        ...baseSummary,
        status: 'skipped',
        skipReason:
          totalOutliers > maxOutlierClusterCount ? 'too-many-outliers' : 'below-font-size-delta',
        pValue: voteOutcome.pValue,
      });
      tested.push({
        bucketIndex: buckets.length - 1,
        bucketKey: evalBucket.bucketKey,
        pValue: voteOutcome.pValue,
      });
      continue;
    }

    const bucketIndex = buckets.length;
    buckets.push({
      ...baseSummary,
      status: 'skipped',
      skipReason: 'pending-bh-check',
      pValue: voteOutcome.pValue,
    });
    tested.push({
      bucketIndex,
      bucketKey: evalBucket.bucketKey,
      pValue: voteOutcome.pValue,
      candidate: {
        bucketIndex,
        bucketKey: evalBucket.bucketKey,
        pValue: voteOutcome.pValue,
        dimensions: d,
        consensusFontSize,
        consensusCount: voteOutcome.consensusCount,
        totalDenominator: voteOutcome.totalDenominator,
        consensusRatio: voteOutcome.consensusRatio,
        outlierEntries: qualifiedOutliers.map((o) => ({
          value: o.value,
          fontSize: o.fontSize,
          delta: o.delta,
          templates: o.templates.map((tv) => ({
            templateKey: tv.templateKey,
            pageKey: tv.pageKey,
            surfaceKey: tv.surfaceKey,
            fontSize: Number.parseFloat(tv.value),
            viewIds: tv.viewIds,
            sampleIds: tv.sampleIds,
            atomIds: tv.atomIds,
          })),
        })),
      },
    });
  }

  return {
    buckets,
    tested,
    conflicts: stratified.conflicts,
    dedupedInstances: stratified.dedupedInstances,
    dedupedTemplates: stratified.dedupedTemplates,
    untemplatedObservations: stratified.untemplatedObservations,
  };
}

export function buildTypographyAdvisoryMessage(
  cand: EvaluatedTypographyBucketCandidate,
  outlier: EvaluatedTypographyBucketCandidate['outlierEntries'][number],
  lang: ReportLang,
): string {
  const pct = Math.round(cand.consensusRatio * 100);
  const d = cand.dimensions;
  const pages = outlier.templates.map((t) => t.pageKey).join(', ');
  const deltaText = outlier.delta > 0 ? `+${outlier.delta}` : `${outlier.delta}`;
  if (lang === 'zh') {
    return `跨界面字号不一致（${d.appKey} / ${d.platform} / ${d.viewportBucket} / ${d.colorScheme} / ${d.script} / ${d.layer} / ${d.role} / ${d.slot} / ${d.state}）：${cand.consensusCount}/${cand.totalDenominator}（${pct}%）模板使用 ${cand.consensusFontSize}${d.unit}，但 ${outlier.templates.length} 个模板（${pages}）使用 ${outlier.fontSize}${d.unit}（${deltaText}${d.unit}；L3 建议，不影响评分与门禁）。`;
  }
  return `Cross-view typography inconsistency (${d.appKey} / ${d.platform} / ${d.viewportBucket} / ${d.colorScheme} / ${d.script} / ${d.layer} / ${d.role} / ${d.slot} / ${d.state}): ${cand.consensusCount}/${cand.totalDenominator} (${pct}%) templates use ${cand.consensusFontSize}${d.unit}, while ${outlier.templates.length} template(s) (${pages}) use ${outlier.fontSize}${d.unit} (${deltaText}${d.unit}; L3 advisory; does not affect score or gate).`;
}

export function finalizeTypographyAdvisories(
  evalRes: TypographyConsistencyEvaluation,
  bhResults: readonly BhTestBucketResult[],
  offset: number,
  lang: ReportLang,
): CrossViewTypographyAdvisory[] {
  const advisories: CrossViewTypographyAdvisory[] = [];
  for (let i = 0; i < evalRes.tested.length; i++) {
    const rec = evalRes.tested[i];
    const adj = bhResults[offset + i];
    const prev = evalRes.buckets[rec.bucketIndex];
    if (!rec.candidate) {
      evalRes.buckets[rec.bucketIndex] = { ...prev, bhAdjustedPValue: adj.bhAdjustedPValue };
      continue;
    }
    if (!adj.significant) {
      evalRes.buckets[rec.bucketIndex] = {
        ...prev,
        status: 'skipped',
        skipReason: 'failed-statistical-gate',
        pValue: rec.pValue,
        bhAdjustedPValue: adj.bhAdjustedPValue,
      };
      continue;
    }
    evalRes.buckets[rec.bucketIndex] = {
      ...prev,
      status: 'advisory-emitted',
      skipReason: undefined,
      pValue: rec.pValue,
      bhAdjustedPValue: adj.bhAdjustedPValue,
    };
    const c = rec.candidate;
    for (const outlier of c.outlierEntries) {
      advisories.push({
        id: 'cross-view-typography-inconsistency',
        autoFix: false,
        affectsScore: false,
        affectsGate: false,
        level: 'advisory',
        action: 'design-taste-review',
        message: buildTypographyAdvisoryMessage(c, outlier, lang),
        bucketKey: c.bucketKey,
        dimensions: c.dimensions,
        unit: c.dimensions.unit,
        consensusFontSize: c.consensusFontSize,
        consensusCount: c.consensusCount,
        totalTemplates: c.totalDenominator,
        consensusRatio: round2(c.consensusRatio),
        delta: outlier.delta,
        pValue: rec.pValue,
        bhAdjustedPValue: adj.bhAdjustedPValue,
        outlierFontSize: outlier.fontSize,
        outlierTemplates: outlier.templates,
      });
    }
  }
  advisories.sort(
    (a, b) => compareCanonicalStrings(a.bucketKey, b.bucketKey) || a.outlierFontSize - b.outlierFontSize,
  );
  return advisories;
}

/**
 * Standalone entry point for 11-dimensional cross-view typography consistency analysis.
 * Uses prototype-safe single-read validation (`parseCrossViewObservation`) and order-independent
 * abstention when input exceeds `MAX_CONSISTENCY_OBSERVATIONS`.
 */
export function analyzeCrossViewTypographyConsistency(
  observations: readonly CrossViewTypographyObservation[],
  options?: CrossViewConsistencyOptions,
) {
  const bounded = boundConsistencyObservations(observations);
  const sanitized: CrossViewTypographyObservation[] = [];
  for (let i = 0; i < bounded.items.length; i++) {
    const parsed = parseCrossViewObservation(bounded.items[i]);
    if (parsed && parsed.observationKind === 'typography') sanitized.push(parsed);
  }
  const evalRes = evaluateCrossViewTypographyBuckets(sanitized, options);
  const bh = applyBenjaminiHochberg(
    evalRes.tested,
    options?.alpha ?? 0.05,
    options?.applyMultipleTestingGuard ?? true,
  );
  const advisories = finalizeTypographyAdvisories(evalRes, bh, 0, options?.lang ?? 'en');
  return {
    version: 1 as const,
    affectsScore: false as const,
    affectsGate: false as const,
    truncated: bounded.truncated,
    truncatedCount: bounded.truncatedCount,
    buckets: evalRes.buckets,
    advisories,
    conflicts: evalRes.conflicts,
  };
}
