import { round2 } from '../geometry.js';
import { compareCanonicalStrings } from '../order.js';
import type { LayoutDirection, PlatformKind, ReportLang } from '../types/base.js';
import {
  applyBenjaminiHochberg,
  boundConsistencyObservations,
  evaluateStratifiedConsensus,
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
  parseCrossViewObservation,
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

interface ActionBarStratumMeta {
  readonly platform: PlatformKind;
  readonly breakpointTier: BreakpointTier;
  readonly archetype: ContainerArchetype;
  readonly direction: LayoutDirection;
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

/**
 * Offline Multi-View Cross-Page / Cross-Drawer Consistency Engine (L3 Advisory).
 *
 * - Action bars stratify strictly by `(appKey, platform, breakpointTier, archetype, direction, colorScheme)`
 *   so different sites/apps or light/dark schemes are NEVER pooled together.
 * - Typography observations delegate to `consistency-typography.ts` with 11-dimensional stratification.
 * - Both share `bh-consensus.ts` (`evaluateStratifiedConsensus` + `applyBenjaminiHochberg`) as the
 *   sole authoritative SSOT for template deduplication, uncertainty denominators, consensus gating,
 *   and joint Benjamini-Hochberg (BH) FDR adjustment across ALL tested buckets.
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
  for (let i = 0; i < bounded.items.length; i++) {
    const parsed = parseCrossViewObservation(bounded.items[i]);
    if (!parsed) continue;
    if (parsed.observationKind === 'typography') typographyObs.push(parsed);
    else if (!NON_VOTABLE_ARCHETYPES.has(parsed.archetype)) actionBarObs.push(parsed);
  }

  const actionEval = evaluateStratifiedConsensus<
    CrossViewActionBarObservation,
    ActionBarStratumMeta,
    'slot' | 'primarySide',
    'slot' | 'primarySide'
  >(actionBarObs, {
    getStratum: (obs) => {
      const appKey = resolveConsistencyAppKey(obs.appKey, obs.pageKey);
      const colorScheme = resolveConsistencyColorScheme(obs.colorScheme, obs.scheme);
      const breakpointTier = classifyBreakpointTier(obs.viewportWidth);
      return {
        key: `${appKey}|${obs.platform}|${breakpointTier}|${obs.archetype}|${obs.direction}|${colorScheme}`,
        meta: {
          platform: obs.platform,
          breakpointTier,
          archetype: obs.archetype,
          direction: obs.direction,
        },
      };
    },
    getPageKey: (obs) => obs.pageKey,
    getSurfaceKey: (obs) => obs.surfaceKey,
    getTemplateKey: (obs) => obs.templateKey,
    getViewId: (obs) => obs.viewId,
    isIncomplete: (obs) => obs.complete === false,
    traits: ['slot', 'primarySide'] as const,
    primaryTemplateCountTrait: 'slot',
    getTraitBucketKey: (stratumKey, trait) => `${stratumKey}|${trait}`,
    getConflictTrait: (trait) => trait,
    extractTraitValue: (obs, trait) =>
      trait === 'slot'
        ? obs.logicalSlot && obs.logicalSlot !== 'unknown'
          ? normalizeSlotFamily(obs.logicalSlot)
          : undefined
        : obs.primaryLogicalSide &&
            obs.primaryLogicalSide !== 'indistinguishable' &&
            obs.primaryLogicalSide !== 'multi-or-none'
          ? obs.primaryLogicalSide
          : undefined,
    getAtomIds: (obs) => obs.atomIds,
    minTemplates: thresholds.minTemplates,
    minDistinctPages: thresholds.minDistinctPages,
    minConsensusRatio: thresholds.minConsensusRatio,
    explicitMaxOutlierCluster,
    maxOutlierClusterCount: thresholds.maxOutlierClusterCount,
  });

  const conflicts: {
    readonly canonicalKey: string;
    readonly trait: 'slot' | 'primarySide' | 'templateKey' | 'fontSize';
    readonly values: readonly string[];
    readonly viewIds: readonly string[];
  }[] = [...actionEval.conflicts];

  const bucketsOut: ConsistencyBucketSummary[] = [];
  const testedActionBuckets: TestedActionBarBucket[] = [];

  for (const evalBucket of actionEval.buckets) {
    const voteOutcome = evalBucket.outcome;
    const baseSummary: Omit<
      ConsistencyBucketSummary,
      'status' | 'skipReason' | 'pValue' | 'bhAdjustedPValue'
    > = {
      bucketKey: evalBucket.bucketKey,
      platform: evalBucket.meta.platform,
      breakpointTier: evalBucket.meta.breakpointTier,
      archetype: evalBucket.meta.archetype,
      direction: evalBucket.meta.direction,
      trait: evalBucket.trait,
      rawObservationCount: evalBucket.rawObservationCount,
      canonicalInstanceCount: evalBucket.canonicalInstanceCount,
      templateCount: voteOutcome.measuredTemplates,
      totalDenominator: voteOutcome.totalDenominator,
      conflictCount: evalBucket.conflictCount,
      unknownCount: evalBucket.unknownCount,
      incompleteCount: evalBucket.incompleteCount,
      untemplatedCount: evalBucket.untemplatedCount,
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
          bucketKey: evalBucket.bucketKey,
          archetype: evalBucket.meta.archetype,
          trait: evalBucket.trait,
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
        bucketKey: evalBucket.bucketKey,
        archetype: evalBucket.meta.archetype,
        trait: evalBucket.trait,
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
      bucketKey: evalBucket.bucketKey,
      archetype: evalBucket.meta.archetype,
      trait: evalBucket.trait,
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

  let totalDedupedInstances = actionEval.dedupedInstances;
  let totalDedupedTemplates = actionEval.dedupedTemplates;
  let totalUntemplatedObs = actionEval.untemplatedObservations;

  // Evaluate 11-dimensional typography buckets and run ONE joint BH correction across ALL tested buckets.
  const typoEval =
    typographyObs.length > 0 ? evaluateCrossViewTypographyBuckets(typographyObs, options) : undefined;
  if (typoEval) {
    for (let i = 0; i < typoEval.conflicts.length; i++) {
      conflicts.push(typoEval.conflicts[i]);
    }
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
