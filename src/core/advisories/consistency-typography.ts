import { round2 } from '../geometry.js';
import { compareCanonicalStrings } from '../order.js';
import type { ReportLang } from '../types/base.js';
import {
  applyBenjaminiHochberg,
  boundConsistencyObservations,
  evaluateConsensusVotes,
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

  const strata = new Map<
    string,
    { readonly dimensions: CrossViewTypographyAdvisory['dimensions']; readonly items: CrossViewTypographyObservation[] }
  >();

  for (const obs of observations) {
    if ((obs.role as string) === 'excluded-decorative') continue;
    const key = makeTypographyBucketKey(obs);
    let grp = strata.get(key);
    if (!grp) {
      grp = {
        dimensions: {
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
        items: [],
      };
      strata.set(key, grp);
    }
    grp.items.push(obs);
  }

  const buckets: CrossViewTypographyBucketSummary[] = [];
  const tested: TypographyConsistencyEvaluation['tested'] = [];
  const conflicts: TypographyConflictRecord[] = [];
  let dedupedInstances = 0;
  let dedupedTemplates = 0;
  let untemplatedObservations = 0;

  for (const bucketKey of [...strata.keys()].sort(compareCanonicalStrings)) {
    const stratum = strata.get(bucketKey)!;
    const d = stratum.dimensions;
    const byInstance = new Map<string, CrossViewTypographyObservation[]>();
    for (const obs of stratum.items) {
      const surface = obs.surfaceKey ?? obs.layer;
      const instKey = JSON.stringify([bucketKey, obs.pageKey, surface]);
      const list = byInstance.get(instKey);
      if (list) list.push(obs);
      else byInstance.set(instKey, [obs]);
    }
    dedupedInstances += byInstance.size;

    let conflictCount = 0;
    let splitCount = 0;
    let incompleteCount = 0;
    let untemplatedCount = 0;

    interface TplState {
      readonly values: Set<string>;
      readonly numericByVal: Map<string, number>;
      readonly pairsByVal: Map<string, Map<string, { pageKey: string; surfaceKey: string }>>;
      readonly viewsByVal: Map<string, Set<string>>;
      readonly samplesByVal: Map<string, Set<string>>;
      readonly atomsByVal: Map<string, Set<string>>;
      readonly allViews: Set<string>;
      hasConflict: boolean;
      hasSplit: boolean;
      hasIncomplete: boolean;
    }

    const byTemplate = new Map<string, TplState>();
    const ensureTpl = (tpl: string): TplState => {
      let st = byTemplate.get(tpl);
      if (!st) {
        st = {
          values: new Set(),
          numericByVal: new Map(),
          pairsByVal: new Map(),
          viewsByVal: new Map(),
          samplesByVal: new Map(),
          atomsByVal: new Map(),
          allViews: new Set(),
          hasConflict: false,
          hasSplit: false,
          hasIncomplete: false,
        };
        byTemplate.set(tpl, st);
      }
      return st;
    };

    for (const instKey of [...byInstance.keys()].sort(compareCanonicalStrings)) {
      const items = byInstance.get(instKey)!;
      const tplKeys = new Set<string>();
      let hasIncomplete = false;
      let hasSplit = false;
      const measuredVals = new Set<string>();
      for (const it of items) {
        if (it.complete === false) hasIncomplete = true;
        if (it.isSplit || it.dominantShare < DEFAULT_TYPOGRAPHY_SPLIT_SHARE - 1e-9) hasSplit = true;
        const tpl = it.templateKey?.trim();
        if (tpl) tplKeys.add(tpl);
        else untemplatedObservations++;
        measuredVals.add(round2(it.dominantFontSize).toFixed(2));
      }

      if (tplKeys.size === 0) {
        untemplatedCount++;
        continue;
      }
      if (tplKeys.size > 1) {
        const vals = [...tplKeys].sort(compareCanonicalStrings);
        conflicts.push({
          canonicalKey: instKey,
          trait: 'templateKey',
          values: vals,
          viewIds: [...new Set(items.map((i) => i.viewId))].sort(compareCanonicalStrings),
        });
        ensureTpl(vals[0]).hasConflict = true;
        conflictCount++;
        continue;
      }

      const [tplKey] = [...tplKeys];
      const st = ensureTpl(tplKey);
      for (const it of items) st.allViews.add(it.viewId);
      if (hasIncomplete) {
        st.hasIncomplete = true;
        continue;
      }
      if (hasSplit) {
        st.hasSplit = true;
        continue;
      }
      if (measuredVals.size > 1) {
        st.hasConflict = true;
        conflictCount++;
        conflicts.push({
          canonicalKey: instKey,
          trait: 'fontSize',
          values: [...measuredVals].sort(compareCanonicalStrings),
          viewIds: [...new Set(items.map((i) => i.viewId))].sort(compareCanonicalStrings),
        });
        continue;
      }

      const [onlyVal] = [...measuredVals];
      st.values.add(onlyVal);
      st.numericByVal.set(onlyVal, round2(items[0].dominantFontSize));
      let pairs = st.pairsByVal.get(onlyVal);
      if (!pairs) st.pairsByVal.set(onlyVal, (pairs = new Map()));
      let views = st.viewsByVal.get(onlyVal);
      if (!views) st.viewsByVal.set(onlyVal, (views = new Set()));
      let sIds = st.samplesByVal.get(onlyVal);
      if (!sIds) st.samplesByVal.set(onlyVal, (sIds = new Set()));
      let aIds = st.atomsByVal.get(onlyVal);
      if (!aIds) st.atomsByVal.set(onlyVal, (aIds = new Set()));
      for (const it of items) {
        const surf = it.surfaceKey ?? it.layer;
        pairs.set(JSON.stringify([it.pageKey, surf]), { pageKey: it.pageKey, surfaceKey: surf });
        views.add(it.viewId);
        if (it.sampleIds) for (const sid of it.sampleIds) sIds.add(sid);
        if (it.atomIds) for (const aid of it.atomIds) aIds.add(aid);
      }
    }

    const templateVotes: {
      templateKey: string;
      pageKey: string;
      pageKeys: string[];
      surfaceKey: string;
      value: string;
      fontSize: number;
      viewIds: string[];
      sampleIds: string[];
      atomIds: string[];
    }[] = [];
    let nonMeasuredCount = 0;

    for (const tplKey of [...byTemplate.keys()].sort(compareCanonicalStrings)) {
      const st = byTemplate.get(tplKey)!;
      if (st.hasIncomplete) {
        incompleteCount++;
        nonMeasuredCount++;
        continue;
      }
      if (st.hasSplit) {
        splitCount++;
        nonMeasuredCount++;
        continue;
      }
      if (st.hasConflict || st.values.size > 1) {
        if (!st.hasConflict && st.values.size > 1) {
          conflictCount++;
          conflicts.push({
            canonicalKey: `template:${tplKey}`,
            trait: 'fontSize',
            values: [...st.values].sort(compareCanonicalStrings),
            viewIds: [...st.allViews].sort(compareCanonicalStrings),
          });
        }
        nonMeasuredCount++;
        continue;
      }
      if (st.values.size === 0) continue;
      const [onlyVal] = [...st.values];
      const sortedPairs = [...st.pairsByVal.get(onlyVal)!.values()].sort(
        (a, b) => compareCanonicalStrings(a.pageKey, b.pageKey) || compareCanonicalStrings(a.surfaceKey, b.surfaceKey),
      );
      templateVotes.push({
        templateKey: tplKey,
        pageKey: sortedPairs[0].pageKey,
        pageKeys: [...new Set(sortedPairs.map((p) => p.pageKey))],
        surfaceKey: sortedPairs[0].surfaceKey,
        value: onlyVal,
        fontSize: st.numericByVal.get(onlyVal)!,
        viewIds: [...(st.viewsByVal.get(onlyVal) ?? [])].sort(compareCanonicalStrings),
        sampleIds: [...(st.samplesByVal.get(onlyVal) ?? [])].sort(compareCanonicalStrings),
        atomIds: [...(st.atomsByVal.get(onlyVal) ?? [])].sort(compareCanonicalStrings),
      });
    }

    dedupedTemplates += templateVotes.length;
    const voteOutcome = evaluateConsensusVotes({
      templateVotes,
      uncertaintyCount: nonMeasuredCount + untemplatedCount,
      untemplatedCount,
      minTemplates,
      minDistinctPages,
      minConsensusRatio,
      explicitMaxOutlierCluster: explicitMaxOutlier,
      maxOutlierClusterCount,
    });

    const baseSummary: Omit<CrossViewTypographyBucketSummary, 'status' | 'skipReason' | 'pValue' | 'bhAdjustedPValue'> = {
      bucketKey,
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
      rawObservationCount: stratum.items.length,
      canonicalInstanceCount: byInstance.size,
      templateCount: voteOutcome.measuredTemplates,
      totalDenominator: voteOutcome.totalDenominator,
      conflictCount,
      splitCount,
      incompleteCount,
      untemplatedCount,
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
        tested.push({ bucketIndex: buckets.length - 1, bucketKey, pValue: voteOutcome.pValue });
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
              return { value: e.value, fontSize, delta: round2(fontSize - consensusFontSize), templates: e.templates };
            })
            .filter((e) => Math.abs(e.delta) >= minDelta - 1e-6)
        : [];

    if (qualifiedOutliers.length === 0) {
      buckets.push({
        ...baseSummary,
        status: 'skipped',
        skipReason: totalOutliers > maxOutlierClusterCount ? 'too-many-outliers' : 'below-font-size-delta',
        pValue: voteOutcome.pValue,
      });
      tested.push({ bucketIndex: buckets.length - 1, bucketKey, pValue: voteOutcome.pValue });
      continue;
    }

    const bucketIndex = buckets.length;
    buckets.push({ ...baseSummary, status: 'skipped', skipReason: 'pending-bh-check', pValue: voteOutcome.pValue });
    tested.push({
      bucketIndex,
      bucketKey,
      pValue: voteOutcome.pValue,
      candidate: {
        bucketIndex,
        bucketKey,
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
            fontSize: tv.fontSize,
            viewIds: tv.viewIds,
            sampleIds: tv.sampleIds,
            atomIds: tv.atomIds,
          })),
        })),
      },
    });
  }

  return { buckets, tested, conflicts, dedupedInstances, dedupedTemplates, untemplatedObservations };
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
 */
export function analyzeCrossViewTypographyConsistency(
  observations: readonly CrossViewTypographyObservation[],
  options?: CrossViewConsistencyOptions,
) {
  const bounded = boundConsistencyObservations(observations);
  const evalRes = evaluateCrossViewTypographyBuckets(bounded.items, options);
  const bh = applyBenjaminiHochberg(evalRes.tested, options?.alpha ?? 0.05, options?.applyMultipleTestingGuard ?? true);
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
