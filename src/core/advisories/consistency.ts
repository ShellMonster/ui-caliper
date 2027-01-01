import { round2 } from '../geometry.js';
import { compareCanonicalStrings } from '../order.js';
import type { LayoutDirection, PlatformKind, ReportLang } from '../types/base.js';
import {
  applyBenjaminiHochberg,
  boundConsistencyObservations,
  evaluateConsensusVotes,
  exactTwoTailedBinomialPValue,
  exactUpperTailConsensusPValue,
  resolveConsistencyAppKey,
  resolveConsistencyColorScheme,
} from './bh-consensus.js';
import {
  DEFAULT_TYPOGRAPHY_MIN_DELTA,
  DEFAULT_TYPOGRAPHY_MIN_DISTINCT_PAGES,
  DEFAULT_TYPOGRAPHY_MIN_TEMPLATES,
  evaluateCrossViewTypographyBuckets,
  finalizeTypographyAdvisories,
} from './consistency-typography.js';
import type {
  BreakpointTier,
  ConsistencyBucketSummary,
  ConsistencyColorScheme,
  ConsistencyOutlierAdvisory,
  ContainerArchetype,
  CrossViewActionBarObservation,
  CrossViewConsistencyOptions,
  CrossViewConsistencyResult,
  CrossViewObservation,
  CrossViewTypographyAdvisory,
  CrossViewTypographyObservation,
  StandardsWorkspaceFacts,
} from './types.js';

export { exactTwoTailedBinomialPValue, exactUpperTailConsensusPValue };

export const DEFAULT_MIN_TEMPLATES = 10;
export const DEFAULT_MIN_CONSENSUS_RATIO = 0.9;
export const DEFAULT_ALPHA = 0.05;
export const DEFAULT_MAX_OUTLIER_CLUSTER = 2;

const NON_VOTABLE_ARCHETYPES: ReadonlySet<ContainerArchetype> = new Set([
  'detail-drawer',
  'unknown',
]);

export function classifyBreakpointTier(viewportWidth: number): BreakpointTier {
  if (viewportWidth < 600) return 'compact';
  if (viewportWidth < 1024) return 'medium';
  return 'expanded';
}

export function normalizeSlotFamily(logicalSlot: string): string {
  if (logicalSlot === 'footer-end' || logicalSlot === 'sticky-footer-end') {
    return 'any-footer-end';
  }
  if (logicalSlot === 'footer-start' || logicalSlot === 'sticky-footer-start') {
    return 'any-footer-start';
  }
  return logicalSlot;
}

interface TestedActionBarBucket {
  readonly bucketIndex: number;
  readonly bucketKey: string;
  readonly archetype: ContainerArchetype;
  readonly trait: 'slot' | 'primarySide';
  readonly pValue: number;
  readonly candidateAdvisory?: {
    readonly consensusValue: string;
    readonly consensusCount: number;
    readonly totalDenominator: number;
    readonly consensusRatio: number;
    readonly outlierEntries: readonly {
      readonly value: string;
      readonly templates: readonly {
        readonly templateKey: string;
        readonly pageKey: string;
        readonly surfaceKey: string;
        readonly viewIds: readonly string[];
        readonly atomIds: readonly string[];
      }[];
    }[];
  };
}

interface TemplateVote {
  readonly templateKey: string;
  readonly pageKey: string;
  readonly pageKeys: readonly string[];
  readonly surfaceKey: string;
  readonly value: string;
  readonly viewIds: readonly string[];
  readonly atomIds: readonly string[];
}

function resolveThresholds(options: CrossViewConsistencyOptions | undefined) {
  const minTemplates = options?.minTemplates ?? DEFAULT_MIN_TEMPLATES;
  const minConsensusRatio = options?.minConsensusRatio ?? DEFAULT_MIN_CONSENSUS_RATIO;
  const alpha = options?.alpha ?? DEFAULT_ALPHA;
  const applyMultipleTestingGuard = options?.applyMultipleTestingGuard ?? true;
  const maxOutlierClusterCount = options?.maxOutlierClusterCount ?? DEFAULT_MAX_OUTLIER_CLUSTER;
  const minDistinctPages = options?.minDistinctPages ?? 1;
  const typographyMinTemplates = options?.typographyMinTemplates ?? DEFAULT_TYPOGRAPHY_MIN_TEMPLATES;
  const typographyMinDistinctPages =
    options?.typographyMinDistinctPages ?? DEFAULT_TYPOGRAPHY_MIN_DISTINCT_PAGES;
  const minTypographyDelta = options?.minTypographyDelta ?? DEFAULT_TYPOGRAPHY_MIN_DELTA;

  if (!Number.isInteger(minTemplates) || minTemplates < 2 || minTemplates > 1000) {
    throw new RangeError('minTemplates must be an integer in [2, 1000]');
  }
  if (!Number.isFinite(minConsensusRatio) || minConsensusRatio <= 0.5 || minConsensusRatio >= 1) {
    throw new RangeError('minConsensusRatio must be a finite number in (0.5, 1)');
  }
  if (!Number.isFinite(alpha) || alpha <= 0 || alpha > 1) {
    throw new RangeError('alpha must be a finite number in (0, 1]');
  }
  if (!Number.isInteger(maxOutlierClusterCount) || maxOutlierClusterCount < 1) {
    throw new RangeError('maxOutlierClusterCount must be a positive integer');
  }
  if (!Number.isInteger(minDistinctPages) || minDistinctPages < 1) {
    throw new RangeError('minDistinctPages must be a positive integer');
  }
  if (!Number.isInteger(typographyMinTemplates) || typographyMinTemplates < 2 || typographyMinTemplates > 1000) {
    throw new RangeError('typographyMinTemplates must be an integer in [2, 1000]');
  }
  if (!Number.isInteger(typographyMinDistinctPages) || typographyMinDistinctPages < 1) {
    throw new RangeError('typographyMinDistinctPages must be a positive integer');
  }
  if (!Number.isFinite(minTypographyDelta) || minTypographyDelta <= 0) {
    throw new RangeError('minTypographyDelta must be a positive finite number');
  }

  return {
    minTemplates,
    minConsensusRatio,
    alpha,
    applyMultipleTestingGuard,
    maxOutlierClusterCount,
    minDistinctPages,
    typographyMinTemplates,
    typographyMinDistinctPages,
    minTypographyDelta,
  };
}

function compareActionBarObs(a: CrossViewActionBarObservation, b: CrossViewActionBarObservation): number {
  const aApp = resolveConsistencyAppKey(a.appKey, a.pageKey);
  const bApp = resolveConsistencyAppKey(b.appKey, b.pageKey);
  const aScheme = resolveConsistencyColorScheme(a.colorScheme, a.scheme);
  const bScheme = resolveConsistencyColorScheme(b.colorScheme, b.scheme);
  return (
    compareCanonicalStrings(aApp, bApp) ||
    compareCanonicalStrings(a.platform, b.platform) ||
    compareCanonicalStrings(classifyBreakpointTier(a.viewportWidth), classifyBreakpointTier(b.viewportWidth)) ||
    compareCanonicalStrings(a.archetype, b.archetype) ||
    compareCanonicalStrings(a.direction, b.direction) ||
    compareCanonicalStrings(aScheme, bScheme) ||
    compareCanonicalStrings(a.pageKey, b.pageKey) ||
    compareCanonicalStrings(a.surfaceKey, b.surfaceKey) ||
    compareCanonicalStrings(a.templateKey ?? '', b.templateKey ?? '') ||
    compareCanonicalStrings(a.viewId, b.viewId) ||
    compareCanonicalStrings(a.logicalSlot, b.logicalSlot) ||
    compareCanonicalStrings(a.primaryLogicalSide ?? '', b.primaryLogicalSide ?? '') ||
    Number(a.complete !== false) - Number(b.complete !== false)
  );
}

/**
 * Offline Multi-View Cross-Page / Cross-Drawer Consistency Engine (L3 Advisory).
 *
 * - Action bars stratify strictly by `(appKey, platform, breakpointTier, archetype, direction, colorScheme)`
 *   so different sites/apps or light/dark schemes are NEVER pooled together (eliminates cross-site 9:1 FP).
 * - Typography observations delegate to `consistency-typography.ts` with 11-dimensional stratification.
 * - Both share `bh-consensus.ts` for template-deduped voting, uncertainty denominators, upper-tail
 *   binomial tests, and joint Benjamini-Hochberg (BH) FDR adjustment across ALL tested buckets.
 */
export function analyzeCrossViewConsistency(
  observations: readonly CrossViewObservation[],
  options?: CrossViewConsistencyOptions,
): CrossViewConsistencyResult {
  const explicitMaxOutlierCluster = options?.maxOutlierClusterCount !== undefined;
  const thresholds = resolveThresholds(options);
  const lang: ReportLang = options?.lang ?? 'en';

  const bounded = boundConsistencyObservations(observations);
  const actionBarObs: CrossViewActionBarObservation[] = [];
  const typographyObs: CrossViewTypographyObservation[] = [];
  for (const obs of bounded.items) {
    if (obs.observationKind === 'typography') typographyObs.push(obs);
    else if (!NON_VOTABLE_ARCHETYPES.has(obs.archetype)) actionBarObs.push(obs);
  }
  actionBarObs.sort(compareActionBarObs);

  interface StratumGroup {
    readonly appKey: string;
    readonly platform: PlatformKind;
    readonly breakpointTier: BreakpointTier;
    readonly archetype: ContainerArchetype;
    readonly direction: LayoutDirection;
    readonly colorScheme: ConsistencyColorScheme;
    readonly items: CrossViewActionBarObservation[];
  }

  const strataMap = new Map<string, StratumGroup>();
  for (const obs of actionBarObs) {
    const appKey = resolveConsistencyAppKey(obs.appKey, obs.pageKey);
    const colorScheme = resolveConsistencyColorScheme(obs.colorScheme, obs.scheme);
    const breakpointTier = classifyBreakpointTier(obs.viewportWidth);
    const key = `${appKey}|${obs.platform}|${breakpointTier}|${obs.archetype}|${obs.direction}|${colorScheme}`;
    const group = strataMap.get(key);
    if (group) group.items.push(obs);
    else {
      strataMap.set(key, {
        appKey,
        platform: obs.platform,
        breakpointTier,
        archetype: obs.archetype,
        direction: obs.direction,
        colorScheme,
        items: [obs],
      });
    }
  }

  const conflicts: {
    readonly canonicalKey: string;
    readonly trait: 'slot' | 'primarySide' | 'templateKey' | 'fontSize';
    readonly values: readonly string[];
    readonly viewIds: readonly string[];
  }[] = [];

  const bucketsOut: ConsistencyBucketSummary[] = [];
  const testedActionBuckets: TestedActionBarBucket[] = [];
  const traits: readonly ('slot' | 'primarySide')[] = ['slot', 'primarySide'];

  let totalDedupedInstances = 0;
  let totalDedupedTemplates = 0;
  let totalUntemplatedObs = 0;

  for (const [stratumKey, stratum] of [...strataMap.entries()].sort(([a], [b]) =>
    compareCanonicalStrings(a, b),
  )) {
    const byInstance = new Map<string, CrossViewActionBarObservation[]>();
    for (const obs of stratum.items) {
      const instKey = JSON.stringify([stratumKey, obs.pageKey, obs.surfaceKey]);
      const list = byInstance.get(instKey);
      if (list) list.push(obs);
      else byInstance.set(instKey, [obs]);
    }

    const sortedInstances = [...byInstance.entries()].sort(([a], [b]) => compareCanonicalStrings(a, b));
    totalDedupedInstances += sortedInstances.length;

    const instanceMeta = new Map<
      string,
      {
        readonly templateKey?: string;
        readonly templateConflict: boolean;
        readonly hasIncomplete: boolean;
        readonly items: readonly CrossViewActionBarObservation[];
      }
    >();

    for (const [instKey, items] of sortedInstances) {
      const tplKeys = new Set<string>();
      let hasIncomplete = false;
      for (const it of items) {
        if (it.complete === false) hasIncomplete = true;
        const trimmed = it.templateKey?.trim();
        if (trimmed) tplKeys.add(trimmed);
        else totalUntemplatedObs++;
      }
      if (tplKeys.size > 1) {
        const vals = [...tplKeys].sort(compareCanonicalStrings);
        conflicts.push({
          canonicalKey: instKey,
          trait: 'templateKey',
          values: vals,
          viewIds: [...new Set(items.map((i) => i.viewId))].sort(compareCanonicalStrings),
        });
        instanceMeta.set(instKey, {
          templateKey: vals[0],
          templateConflict: true,
          hasIncomplete,
          items,
        });
      } else {
        instanceMeta.set(instKey, {
          templateKey: [...tplKeys][0],
          templateConflict: false,
          hasIncomplete,
          items,
        });
      }
    }

    for (const trait of traits) {
      const bucketKey = `${stratumKey}|${trait}`;
      let bucketConflictCount = 0;
      let bucketUnknownCount = 0;
      let bucketIncompleteCount = 0;
      let bucketUntemplatedCount = 0;

      interface TemplateBucketState {
        readonly pairsByValue: Map<string, Map<string, { readonly pageKey: string; readonly surfaceKey: string }>>;
        readonly viewIdsByValue: Map<string, Set<string>>;
        readonly atomIdsByValue: Map<string, Set<string>>;
        readonly values: Set<string>;
        readonly allViewIds: Set<string>;
        hasConflict: boolean;
        hasUnknown: boolean;
        hasIncomplete: boolean;
      }

      const byTemplate = new Map<string, TemplateBucketState>();
      const ensureTpl = (tplKey: string): TemplateBucketState => {
        let st = byTemplate.get(tplKey);
        if (!st) {
          st = {
            pairsByValue: new Map(),
            viewIdsByValue: new Map(),
            atomIdsByValue: new Map(),
            values: new Set(),
            allViewIds: new Set(),
            hasConflict: false,
            hasUnknown: false,
            hasIncomplete: false,
          };
          byTemplate.set(tplKey, st);
        }
        return st;
      };

      for (const [instKey, meta] of instanceMeta.entries()) {
        if (!meta.templateKey) {
          bucketUntemplatedCount++;
          continue;
        }
        const tplState = ensureTpl(meta.templateKey);
        for (const it of meta.items) tplState.allViewIds.add(it.viewId);
        if (meta.hasIncomplete) {
          tplState.hasIncomplete = true;
          continue;
        }
        if (meta.templateConflict) {
          tplState.hasConflict = true;
          bucketConflictCount++;
          continue;
        }

        const measuredValues = new Set<string>();
        const measuredItems: CrossViewActionBarObservation[] = [];
        let sawUnknown = false;
        for (const it of meta.items) {
          const val =
            trait === 'slot'
              ? it.logicalSlot && it.logicalSlot !== 'unknown'
                ? normalizeSlotFamily(it.logicalSlot)
                : undefined
              : it.primaryLogicalSide &&
                  it.primaryLogicalSide !== 'indistinguishable' &&
                  it.primaryLogicalSide !== 'multi-or-none'
                ? it.primaryLogicalSide
                : undefined;
          if (!val) sawUnknown = true;
          else {
            measuredValues.add(val);
            measuredItems.push(it);
          }
        }

        if (measuredValues.size > 1) {
          tplState.hasConflict = true;
          bucketConflictCount++;
          conflicts.push({
            canonicalKey: instKey,
            trait,
            values: [...measuredValues].sort(compareCanonicalStrings),
            viewIds: [...new Set(meta.items.map((i) => i.viewId))].sort(compareCanonicalStrings),
          });
        } else if (measuredValues.size === 0) {
          if (sawUnknown) tplState.hasUnknown = true;
        } else {
          const [onlyVal] = [...measuredValues];
          tplState.values.add(onlyVal);
          let valPairs = tplState.pairsByValue.get(onlyVal);
          if (!valPairs) tplState.pairsByValue.set(onlyVal, (valPairs = new Map()));
          let valViews = tplState.viewIdsByValue.get(onlyVal);
          if (!valViews) tplState.viewIdsByValue.set(onlyVal, (valViews = new Set()));
          let valAtoms = tplState.atomIdsByValue.get(onlyVal);
          if (!valAtoms) tplState.atomIdsByValue.set(onlyVal, (valAtoms = new Set()));
          for (const it of measuredItems) {
            valPairs.set(JSON.stringify([it.pageKey, it.surfaceKey]), {
              pageKey: it.pageKey,
              surfaceKey: it.surfaceKey,
            });
            valViews.add(it.viewId);
            if (it.atomIds) for (const aid of it.atomIds) valAtoms.add(aid);
          }
        }
      }

      const templateVotes: TemplateVote[] = [];
      let nonMeasuredTemplateCount = 0;

      for (const [tplKey, st] of [...byTemplate.entries()].sort(([a], [b]) =>
        compareCanonicalStrings(a, b),
      )) {
        if (st.hasIncomplete) {
          bucketIncompleteCount++;
          nonMeasuredTemplateCount++;
          continue;
        }
        if (st.hasConflict || st.values.size > 1) {
          if (!st.hasConflict && st.values.size > 1) {
            bucketConflictCount++;
            conflicts.push({
              canonicalKey: `template:${tplKey}`,
              trait,
              values: [...st.values].sort(compareCanonicalStrings),
              viewIds: [...st.allViewIds].sort(compareCanonicalStrings),
            });
          }
          nonMeasuredTemplateCount++;
          continue;
        }
        if (st.values.size === 0) {
          if (st.hasUnknown) {
            bucketUnknownCount++;
            nonMeasuredTemplateCount++;
          }
          continue;
        }

        const [onlyVal] = [...st.values];
        const measuredPairs = st.pairsByValue.get(onlyVal);
        if (!measuredPairs || measuredPairs.size === 0) continue;
        const sortedPairs = [...measuredPairs.values()].sort(
          (a, b) =>
            compareCanonicalStrings(a.pageKey, b.pageKey) ||
            compareCanonicalStrings(a.surfaceKey, b.surfaceKey),
        );
        const rep = sortedPairs[0];
        templateVotes.push({
          templateKey: tplKey,
          pageKey: rep.pageKey,
          pageKeys: [...new Set(sortedPairs.map((p) => p.pageKey))],
          surfaceKey: rep.surfaceKey,
          value: onlyVal,
          viewIds: [...(st.viewIdsByValue.get(onlyVal) ?? [])].sort(compareCanonicalStrings),
          atomIds: [...(st.atomIdsByValue.get(onlyVal) ?? [])].sort(compareCanonicalStrings),
        });
      }

      if (trait === 'slot') totalDedupedTemplates += templateVotes.length;

      const uncertaintyCount = nonMeasuredTemplateCount + bucketUntemplatedCount;
      const voteOutcome = evaluateConsensusVotes({
        templateVotes,
        uncertaintyCount,
        untemplatedCount: bucketUntemplatedCount,
        minTemplates: thresholds.minTemplates,
        minDistinctPages: thresholds.minDistinctPages,
        minConsensusRatio: thresholds.minConsensusRatio,
        explicitMaxOutlierCluster,
        maxOutlierClusterCount: thresholds.maxOutlierClusterCount,
      });

      const baseSummary: Omit<
        ConsistencyBucketSummary,
        'status' | 'skipReason' | 'pValue' | 'bhAdjustedPValue'
      > = {
        bucketKey,
        platform: stratum.platform,
        breakpointTier: stratum.breakpointTier,
        archetype: stratum.archetype,
        direction: stratum.direction,
        trait,
        rawObservationCount: stratum.items.length,
        canonicalInstanceCount: sortedInstances.length,
        templateCount: voteOutcome.measuredTemplates,
        totalDenominator: voteOutcome.totalDenominator,
        conflictCount: bucketConflictCount,
        unknownCount: bucketUnknownCount,
        incompleteCount: bucketIncompleteCount,
        untemplatedCount: bucketUntemplatedCount,
        distribution: voteOutcome.distribution,
      };

      if (voteOutcome.status === 'skipped') {
        bucketsOut.push({
          ...baseSummary,
          status: 'skipped',
          skipReason: voteOutcome.skipReason,
          ...(voteOutcome.pValue !== undefined ? { pValue: voteOutcome.pValue } : {}),
        });
        if (voteOutcome.pValue !== undefined) {
          testedActionBuckets.push({
            bucketIndex: bucketsOut.length - 1,
            bucketKey,
            archetype: stratum.archetype,
            trait,
            pValue: voteOutcome.pValue,
          });
        }
        continue;
      }

      if (voteOutcome.status === 'consistent') {
        bucketsOut.push({
          ...baseSummary,
          status: 'consistent',
          pValue: voteOutcome.pValue,
        });
        testedActionBuckets.push({
          bucketIndex: bucketsOut.length - 1,
          bucketKey,
          archetype: stratum.archetype,
          trait,
          pValue: voteOutcome.pValue,
        });
        continue;
      }

      const bucketIndex = bucketsOut.length;
      bucketsOut.push({
        ...baseSummary,
        status: 'skipped',
        skipReason: 'pending-bh-check',
        pValue: voteOutcome.pValue,
      });
      testedActionBuckets.push({
        bucketIndex,
        bucketKey,
        archetype: stratum.archetype,
        trait,
        pValue: voteOutcome.pValue,
        candidateAdvisory: {
          consensusValue: voteOutcome.consensusValue,
          consensusCount: voteOutcome.consensusCount,
          totalDenominator: voteOutcome.totalDenominator,
          consensusRatio: voteOutcome.consensusRatio,
          outlierEntries: voteOutcome.outlierEntries.map((o) => ({
            value: o.value,
            templates: o.templates.map((tv) => ({
              templateKey: tv.templateKey,
              pageKey: tv.pageKey,
              surfaceKey: tv.surfaceKey,
              viewIds: tv.viewIds,
              atomIds: tv.atomIds,
            })),
          })),
        },
      });
    }
  }

  // Evaluate 11-dimensional typography buckets and run ONE joint BH correction across ALL tested buckets.
  const typoEval =
    typographyObs.length > 0 ? evaluateCrossViewTypographyBuckets(typographyObs, options) : undefined;
  if (typoEval) {
    conflicts.push(...typoEval.conflicts);
    totalDedupedInstances += typoEval.dedupedInstances;
    totalDedupedTemplates += typoEval.dedupedTemplates;
    totalUntemplatedObs += typoEval.untemplatedObservations;
  }

  const jointBhInputs = [
    ...testedActionBuckets.map((b) => ({ bucketKey: b.bucketKey, pValue: b.pValue })),
    ...(typoEval ? typoEval.tested.map((b) => ({ bucketKey: b.bucketKey, pValue: b.pValue })) : []),
  ];
  const jointBhResults = applyBenjaminiHochberg(
    jointBhInputs,
    thresholds.alpha,
    thresholds.applyMultipleTestingGuard,
  );

  const advisories: ConsistencyOutlierAdvisory[] = [];
  for (let i = 0; i < testedActionBuckets.length; i++) {
    const rec = testedActionBuckets[i];
    const bh = jointBhResults[i];
    const prevBucket = bucketsOut[rec.bucketIndex];
    if (!rec.candidateAdvisory) {
      bucketsOut[rec.bucketIndex] = { ...prevBucket, bhAdjustedPValue: bh.bhAdjustedPValue };
      continue;
    }
    if (!bh.significant) {
      bucketsOut[rec.bucketIndex] = {
        ...prevBucket,
        status: 'skipped',
        skipReason: 'failed-statistical-gate',
        pValue: rec.pValue,
        bhAdjustedPValue: bh.bhAdjustedPValue,
      };
      continue;
    }
    bucketsOut[rec.bucketIndex] = {
      ...prevBucket,
      status: 'advisory-emitted',
      skipReason: undefined,
      pValue: rec.pValue,
      bhAdjustedPValue: bh.bhAdjustedPValue,
    };

    const cand = rec.candidateAdvisory;
    for (const outlier of cand.outlierEntries) {
      const pct = Math.round(cand.consensusRatio * 100);
      const traitZh = rec.trait === 'slot' ? '动作栏槽位' : '主次按钮顺序';
      const traitEn = rec.trait === 'slot' ? 'action-bar slot' : 'primary-button side';
      const message =
        lang === 'zh'
          ? `在同类「${rec.archetype}」中，${cand.consensusCount}/${cand.totalDenominator}（${pct}%）模板采用 ${traitZh}「${cand.consensusValue}」，但 ${outlier.templates.length} 个模板偏离为「${outlier.value}」（L3 跨视图建议，不影响评分与门禁）。`
          : `Across "${rec.archetype}" templates, ${cand.consensusCount}/${cand.totalDenominator} (${pct}%) use ${traitEn} "${cand.consensusValue}", while ${outlier.templates.length} template(s) diverge with "${outlier.value}" (L3 cross-view advisory; does not affect score or gate).`;
      advisories.push({
        id: 'cross-view-action-bar-inconsistency',
        autoFix: false,
        affectsScore: false,
        affectsGate: false,
        level: 'advisory',
        action: 'design-taste-review',
        message,
        bucketKey: rec.bucketKey,
        archetype: rec.archetype,
        trait: rec.trait,
        consensusValue: cand.consensusValue,
        consensusCount: cand.consensusCount,
        totalTemplates: cand.totalDenominator,
        consensusRatio: round2(cand.consensusRatio),
        pValue: rec.pValue,
        bhAdjustedPValue: bh.bhAdjustedPValue,
        outlierValue: outlier.value,
        outlierTemplates: outlier.templates,
      });
    }
  }

  advisories.sort(
    (a, b) =>
      compareCanonicalStrings(a.bucketKey, b.bucketKey) ||
      compareCanonicalStrings(a.outlierValue, b.outlierValue),
  );

  const typographyAdvisories: CrossViewTypographyAdvisory[] = typoEval
    ? finalizeTypographyAdvisories(typoEval, jointBhResults, testedActionBuckets.length, lang)
    : [];

  const allEvaluated =
    bucketsOut.filter((b) => b.status !== 'skipped').length +
    (typoEval ? typoEval.buckets.filter((b) => b.status !== 'skipped').length : 0);
  const allSkipped =
    bucketsOut.length + (typoEval ? typoEval.buckets.length : 0) - allEvaluated;

  return {
    version: 1,
    affectsScore: false,
    affectsGate: false,
    thresholdsUsed: thresholds,
    totals: {
      rawObservations: bounded.totalInput,
      dedupedInstances: totalDedupedInstances,
      dedupedTemplates: totalDedupedTemplates,
      untemplatedObservations: totalUntemplatedObs,
      conflicts: conflicts.length,
      bucketsEvaluated: allEvaluated,
      bucketsSkipped: allSkipped,
      advisoriesEmitted: advisories.length + typographyAdvisories.length,
      ...(bounded.truncated ? { truncated: true, truncatedCount: bounded.truncatedCount } : {}),
      ...(typographyObs.length > 0
        ? {
            typographyObservations: typographyObs.length,
            typographyAdvisoriesEmitted: typographyAdvisories.length,
          }
        : {}),
    },
    buckets: bucketsOut,
    ...(typoEval ? { typographyBuckets: typoEval.buckets } : {}),
    conflicts,
    advisories,
    ...(typoEval ? { typographyAdvisories } : {}),
  };
}

export interface CaliperSessionRecordContext {
  readonly viewId: string;
  readonly pageKey: string;
  readonly appKey?: string;
  readonly platform: PlatformKind;
  readonly viewportWidth: number;
  readonly scheme?: 'light' | 'dark' | 'no-preference';
  readonly colorScheme?: ConsistencyColorScheme;
  readonly templateKey?: string;
  readonly complete?: boolean;
}

export class CaliperSession {
  private readonly observations: CrossViewObservation[] = [];

  recordObservation(observation: CrossViewObservation): void {
    this.observations.push({
      ...observation,
      atomIds: observation.atomIds ? [...observation.atomIds] : undefined,
    });
  }

  recordFromWorkspaceFacts(
    ctx: CaliperSessionRecordContext,
    workspace: StandardsWorkspaceFacts,
  ): number {
    let added = 0;
    for (const bar of workspace.actionBars) {
      this.observations.push({
        observationKind: 'action-bar',
        viewId: ctx.viewId,
        pageKey: ctx.pageKey,
        surfaceKey: bar.containerId,
        ...(ctx.templateKey ? { templateKey: ctx.templateKey } : {}),
        ...(ctx.appKey ? { appKey: ctx.appKey } : {}),
        platform: ctx.platform,
        viewportWidth: ctx.viewportWidth,
        ...(ctx.scheme ? { scheme: ctx.scheme } : {}),
        ...(ctx.colorScheme ? { colorScheme: ctx.colorScheme } : {}),
        direction: bar.direction,
        archetype: bar.archetype,
        logicalSlot: bar.logicalSlot,
        primaryLogicalSide: bar.primaryLogicalSide,
        gapPx: bar.gapPx,
        complete: ctx.complete ?? !workspace.truncated,
        atomIds: [...bar.atomIds],
      });
      added++;
    }
    return added;
  }

  getObservations(): readonly CrossViewObservation[] {
    return [...this.observations];
  }

  analyze(options?: CrossViewConsistencyOptions): CrossViewConsistencyResult {
    return analyzeCrossViewConsistency(this.observations, options);
  }
}

export function createCaliperSession(): CaliperSession {
  return new CaliperSession();
}
