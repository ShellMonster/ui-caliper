import { round2 } from '../geometry.js';
import { compareCanonicalStrings } from '../order.js';
import type { LayoutDirection, PlatformKind, ReportLang } from '../types/base.js';
import type {
  BreakpointTier,
  ConsistencyBucketSummary,
  ConsistencyOutlierAdvisory,
  ContainerArchetype,
  CrossViewConsistencyOptions,
  CrossViewConsistencyResult,
  CrossViewObservation,
  StandardsWorkspaceFacts,
} from './types.js';

export const DEFAULT_MIN_TEMPLATES = 10;
export const DEFAULT_MIN_CONSENSUS_RATIO = 0.9;
export const DEFAULT_ALPHA = 0.05;
export const DEFAULT_MAX_OUTLIER_CLUSTER = 2;
export const MAX_BINOMIAL_N = 4_096;

const NON_VOTABLE_ARCHETYPES: ReadonlySet<ContainerArchetype> = new Set([
  'detail-drawer',
  'unknown',
]);

export function classifyBreakpointTier(viewportWidth: number): BreakpointTier {
  if (viewportWidth < 600) return 'compact';
  if (viewportWidth < 1024) return 'medium';
  return 'expanded';
}

/**
 * Normalizes coarse footer slot family so `footer-end` and `sticky-footer-end`
 * vote together as `any-footer-end` (and similarly for `start`), while keeping
 * `inline-form-*`, `header-*`, and `footer-between` distinct.
 */
export function normalizeSlotFamily(logicalSlot: string): string {
  if (logicalSlot === 'footer-end' || logicalSlot === 'sticky-footer-end') {
    return 'any-footer-end';
  }
  if (logicalSlot === 'footer-start' || logicalSlot === 'sticky-footer-start') {
    return 'any-footer-start';
  }
  return logicalSlot;
}

/**
 * Exact two-tailed binomial p-value under H0: p = 0.5 using exact BigInt binomial
 * coefficients: `p2 = min(1, 2 * sum_{j=k..n} C(n, j) / 2^n)`.
 * Avoids floating-point underflow/drift on boundary thresholds (e.g. 9/10 -> 0.021484375).
 */
export function exactTwoTailedBinomialPValue(k: number, n: number): number {
  if (!Number.isInteger(n) || !Number.isInteger(k) || n <= 0 || k < 0 || k > n) {
    return 1;
  }
  const hi = Math.max(k, n - k);
  if (hi * 2 <= n) return 1;
  const boundedN = Math.min(n, MAX_BINOMIAL_N);
  const boundedK = Math.min(hi, boundedN);

  // Compute C(n, boundedK) iteratively, then sum upward to C(n, n).
  let comb = 1n;
  const startStep = Math.min(boundedK, boundedN - boundedK);
  for (let i = 1; i <= startStep; i++) {
    comb = (comb * BigInt(boundedN - i + 1)) / BigInt(i);
  }
  let tailSum = comb;
  for (let j = boundedK; j < boundedN; j++) {
    comb = (comb * BigInt(boundedN - j)) / BigInt(j + 1);
    tailSum += comb;
  }

  const twoTail = tailSum * 2n;
  const denom = 1n << BigInt(boundedN);
  if (twoTail >= denom) return 1;

  // Convert exact rational `twoTail / denom` to IEEE-754 number with 12-digit precision.
  const scale = 1_000_000_000_000n;
  const scaled = (twoTail * scale) / denom;
  return Number(scaled) / 1_000_000_000_000;
}

interface PendingBucketTest {
  readonly bucketIndex: number;
  readonly bucketKey: string;
  readonly archetype: ContainerArchetype;
  readonly trait: 'slot' | 'primarySide';
  readonly consensusValue: string;
  readonly consensusCount: number;
  readonly totalTemplates: number;
  readonly consensusRatio: number;
  readonly pValue: number;
  readonly distinctPages: number;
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
}

interface TemplateVote {
  readonly templateKey: string;
  readonly pageKey: string;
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

  return {
    minTemplates,
    minConsensusRatio,
    alpha,
    applyMultipleTestingGuard,
    maxOutlierClusterCount,
    minDistinctPages,
  };
}

/**
 * Offline Multi-View Cross-Page / Cross-Drawer Consistency Engine (L3 Advisory).
 *
 * - Strictly stratifies by `(platform, breakpointTier, archetype, direction)` so confirm modals,
 *   edit drawers, detail drawers, and filter bars are NEVER mixed.
 * - Double-deduplicates by:
 *   1. Canonical instance `(pageKey, archetype, surfaceKey)` across viewports/themes/replays
 *      (so the same drawer scanned at 1440px, 1024px, and 393px votes ONCE per eligible bucket,
 *      and same-band contradictions become `variant-conflict`).
 *   2. Implementation template `templateKey` (so a shared component reused on N routes votes ONCE).
 * - Applies conservative statistical gating (`minTemplates: 10`, `minConsensusRatio: 0.90`, exact
 *   binomial tail + Benjamini-Hochberg multiple-comparison adjustment, plus outlier cluster cap),
 *   while allowing callers to pass lower explicit thresholds with full sample-size transparency.
 * - Strictly L3 advisory (`affectsScore: false`, `affectsGate: false`).
 */
export function analyzeCrossViewConsistency(
  observations: readonly CrossViewObservation[],
  options?: CrossViewConsistencyOptions,
): CrossViewConsistencyResult {
  const thresholds = resolveThresholds(options);
  const lang: ReportLang = options?.lang ?? 'en';

  const eligibleObservations = observations.filter(
    (obs) => obs.complete !== false && !NON_VOTABLE_ARCHETYPES.has(obs.archetype),
  );

  // Deduplicate logical instances globally across viewports when checking site-level slot/order:
  // If the same canonical instance `(platform, archetype, pageKey, surfaceKey, direction)` is
  // scanned across multiple desktop/mobile viewports, it must only vote ONCE (preferring expanded
  // breakpoint when consistent, or flagging conflict if inconsistent within the same breakpoint).
  interface GroupedObs {
    readonly platform: PlatformKind;
    readonly archetype: ContainerArchetype;
    readonly direction: LayoutDirection;
    readonly bucketBreakpoint: BreakpointTier;
    readonly pageKey: string;
    readonly surfaceKey: string;
    readonly templateKey: string;
    readonly items: CrossViewObservation[];
  }

  const byInstance = new Map<string, GroupedObs>();
  for (const obs of eligibleObservations) {
    const canonicalKey = [
      obs.platform,
      obs.archetype,
      obs.direction,
      obs.pageKey,
      obs.surfaceKey,
    ].join('|');
    const existing = byInstance.get(canonicalKey);
    const tier = classifyBreakpointTier(obs.viewportWidth);
    if (!existing) {
      byInstance.set(canonicalKey, {
        platform: obs.platform,
        archetype: obs.archetype,
        direction: obs.direction,
        bucketBreakpoint: tier,
        pageKey: obs.pageKey,
        surfaceKey: obs.surfaceKey,
        templateKey: obs.templateKey ?? `${obs.pageKey}::${obs.surfaceKey}`,
        items: [obs],
      });
    } else {
      existing.items.push(obs);
    }
  }

  // Pick representative breakpoint tier per instance deterministically (expanded > medium > compact).
  const tierRank: Record<BreakpointTier, number> = { expanded: 3, medium: 2, compact: 1 };
  const resolvedInstances = [...byInstance.entries()]
    .sort(([a], [b]) => compareCanonicalStrings(a, b))
    .map(([canonicalKey, group]) => {
      let bestTier: BreakpointTier = group.bucketBreakpoint;
      for (const item of group.items) {
        const t = classifyBreakpointTier(item.viewportWidth);
        if (tierRank[t] > tierRank[bestTier]) bestTier = t;
      }
      return { canonicalKey, ...group, bucketBreakpoint: bestTier };
    });

  const conflicts: {
    readonly canonicalKey: string;
    readonly trait: 'slot' | 'primarySide';
    readonly values: readonly string[];
    readonly viewIds: readonly string[];
  }[] = [];

  const bucketsOut: ConsistencyBucketSummary[] = [];
  const pendingTests: PendingBucketTest[] = [];
  const traits: readonly ('slot' | 'primarySide')[] = ['slot', 'primarySide'];

  // Group resolved instances by stratum `(platform, archetype, direction)`
  // (Instances scanned across 1440px, 1024px, 393px are ALREADY collapsed to 1 vote per instance above!)
  const strataMap = new Map<string, typeof resolvedInstances>();
  for (const inst of resolvedInstances) {
    const stratumKey = `${inst.platform}|${inst.archetype}|${inst.direction}`;
    const list = strataMap.get(stratumKey);
    if (list) list.push(inst);
    else strataMap.set(stratumKey, [inst]);
  }

  const sortedStrata = [...strataMap.entries()].sort(([a], [b]) => compareCanonicalStrings(a, b));
  let totalTemplatesCount = 0;

  for (const [stratumKey, instances] of sortedStrata) {
    const firstInst = instances[0];
    for (const trait of traits) {
      const bucketKey = `${stratumKey}|${trait}`;
      let rawObservationCount = 0;
      let bucketConflictCount = 0;

      // Step 1: Canonical instance deduplication
      const instanceVotes: {
        readonly templateKey: string;
        readonly pageKey: string;
        readonly surfaceKey: string;
        readonly value: string;
        readonly viewIds: readonly string[];
        readonly atomIds: readonly string[];
      }[] = [];

      for (const inst of instances) {
        rawObservationCount += inst.items.length;
        const measuredValues = new Set<string>();
        const viewIds: string[] = [];
        const atomIds: string[] = [];

        for (const item of inst.items) {
          const val =
            trait === 'slot'
              ? item.logicalSlot && item.logicalSlot !== 'unknown'
                ? normalizeSlotFamily(item.logicalSlot)
                : undefined
              : item.primaryLogicalSide &&
                  item.primaryLogicalSide !== 'indistinguishable' &&
                  item.primaryLogicalSide !== 'multi-or-none'
                ? item.primaryLogicalSide
                : undefined;
          if (!val) continue;
          measuredValues.add(val);
          viewIds.push(item.viewId);
          if (item.atomIds) atomIds.push(...item.atomIds);
        }

        if (measuredValues.size === 0) continue;
        if (measuredValues.size > 1) {
          // Check if disagreement happens inside the same breakpoint band vs across breakpoints.
          const sameBandValues = new Set<string>();
          for (const item of inst.items) {
            if (classifyBreakpointTier(item.viewportWidth) !== inst.bucketBreakpoint) continue;
            const val =
              trait === 'slot'
                ? item.logicalSlot !== 'unknown'
                  ? normalizeSlotFamily(item.logicalSlot)
                  : undefined
                : item.primaryLogicalSide &&
                    item.primaryLogicalSide !== 'indistinguishable' &&
                    item.primaryLogicalSide !== 'multi-or-none'
                  ? item.primaryLogicalSide
                  : undefined;
            if (val) sameBandValues.add(val);
          }
          if (sameBandValues.size !== 1) {
            bucketConflictCount++;
            conflicts.push({
              canonicalKey: inst.canonicalKey,
              trait,
              values: [...measuredValues].sort(compareCanonicalStrings),
              viewIds: [...new Set(viewIds)].sort(compareCanonicalStrings),
            });
            continue;
          }
          const [primaryVal] = [...sameBandValues];
          instanceVotes.push({
            templateKey: inst.templateKey,
            pageKey: inst.pageKey,
            surfaceKey: inst.surfaceKey,
            value: primaryVal,
            viewIds: [...new Set(viewIds)].sort(compareCanonicalStrings),
            atomIds: [...new Set(atomIds)].sort(compareCanonicalStrings),
          });
          continue;
        }

        const [onlyVal] = [...measuredValues];
        instanceVotes.push({
          templateKey: inst.templateKey,
          pageKey: inst.pageKey,
          surfaceKey: inst.surfaceKey,
          value: onlyVal,
          viewIds: [...new Set(viewIds)].sort(compareCanonicalStrings),
          atomIds: [...new Set(atomIds)].sort(compareCanonicalStrings),
        });
      }

      // Step 2: Template-level deduplication (same shared template votes ONCE)
      const byTemplate = new Map<string, typeof instanceVotes>();
      for (const vote of instanceVotes) {
        const list = byTemplate.get(vote.templateKey);
        if (list) list.push(vote);
        else byTemplate.set(vote.templateKey, [vote]);
      }

      const templateVotes: TemplateVote[] = [];
      for (const [templateKey, votes] of [...byTemplate.entries()].sort(([a], [b]) =>
        compareCanonicalStrings(a, b),
      )) {
        const vals = new Set(votes.map((v) => v.value));
        if (vals.size > 1) {
          bucketConflictCount++;
          conflicts.push({
            canonicalKey: `template:${templateKey}`,
            trait,
            values: [...vals].sort(compareCanonicalStrings),
            viewIds: [...new Set(votes.flatMap((v) => v.viewIds))].sort(compareCanonicalStrings),
          });
          continue;
        }
        const [value] = [...vals];
        templateVotes.push({
          templateKey,
          pageKey: votes[0].pageKey,
          surfaceKey: votes[0].surfaceKey,
          value,
          viewIds: [...new Set(votes.flatMap((v) => v.viewIds))].sort(compareCanonicalStrings),
          atomIds: [...new Set(votes.flatMap((v) => v.atomIds))].sort(compareCanonicalStrings),
        });
      }

      if (trait === 'slot') {
        totalTemplatesCount += templateVotes.length;
      }

      // Tally distribution
      const distributionObj: Record<string, number> = {};
      const templatesByValue = new Map<string, TemplateVote[]>();
      for (const tv of templateVotes) {
        distributionObj[tv.value] = (distributionObj[tv.value] ?? 0) + 1;
        const list = templatesByValue.get(tv.value);
        if (list) list.push(tv);
        else templatesByValue.set(tv.value, [tv]);
      }

      const totalTemplates = templateVotes.length;
      const distinctPages = new Set(templateVotes.map((t) => t.pageKey)).size;
      const baseSummary: Omit<ConsistencyBucketSummary, 'status' | 'skipReason' | 'pValue' | 'bhAdjustedPValue'> = {
        bucketKey,
        platform: firstInst.platform,
        breakpointTier: firstInst.bucketBreakpoint,
        archetype: firstInst.archetype,
        direction: firstInst.direction,
        trait,
        rawObservationCount,
        canonicalInstanceCount: instanceVotes.length,
        templateCount: totalTemplates,
        conflictCount: bucketConflictCount,
        distribution: distributionObj,
      };

      if (totalTemplates < thresholds.minTemplates) {
        bucketsOut.push({
          ...baseSummary,
          status: 'skipped',
          skipReason: 'insufficient-templates',
        });
        continue;
      }

      if (distinctPages < thresholds.minDistinctPages) {
        bucketsOut.push({
          ...baseSummary,
          status: 'skipped',
          skipReason: 'insufficient-distinct-pages',
        });
        continue;
      }

      // Find dominant consensus value
      const sortedCounts = [...templatesByValue.entries()].sort(
        (a, b) => b[1].length - a[1].length || compareCanonicalStrings(a[0], b[0]),
      );
      const [consensusValue, consensusTemplates] = sortedCounts[0];
      const consensusCount = consensusTemplates.length;
      const consensusRatio = consensusCount / totalTemplates;

      if (sortedCounts.length === 1) {
        bucketsOut.push({
          ...baseSummary,
          status: 'consistent',
        });
        continue;
      }

      const pValue = exactTwoTailedBinomialPValue(consensusCount, totalTemplates);
      if (consensusRatio < thresholds.minConsensusRatio) {
        bucketsOut.push({
          ...baseSummary,
          status: 'skipped',
          skipReason: 'below-consensus-ratio',
          pValue,
        });
        continue;
      }

      // Check outlier cluster cap (prevent flagging intentional bimodal sub-patterns)
      const clusterCap = Math.max(
        thresholds.maxOutlierClusterCount,
        Math.floor(totalTemplates * 0.1),
      );
      const eligibleOutliers = sortedCounts
        .slice(1)
        .filter(([, list]) => list.length <= clusterCap)
        .map(([value, list]) => ({
          value,
          templates: list.map((tv) => ({
            templateKey: tv.templateKey,
            pageKey: tv.pageKey,
            surfaceKey: tv.surfaceKey,
            viewIds: tv.viewIds,
            atomIds: tv.atomIds,
          })),
        }));

      if (eligibleOutliers.length === 0) {
        bucketsOut.push({
          ...baseSummary,
          status: 'skipped',
          skipReason: 'bimodal-subpattern',
          pValue,
        });
        continue;
      }

      const bucketIndex = bucketsOut.length;
      bucketsOut.push({
        ...baseSummary,
        status: 'skipped',
        skipReason: 'pending-bh-check',
        pValue,
      });
      pendingTests.push({
        bucketIndex,
        bucketKey,
        archetype: firstInst.archetype,
        trait,
        consensusValue,
        consensusCount,
        totalTemplates,
        consensusRatio,
        pValue,
        distinctPages,
        outlierEntries: eligibleOutliers,
      });
    }
  }

  // Apply Benjamini-Hochberg (BH) multiple-comparison adjustment across tested candidate buckets.
  const advisories: ConsistencyOutlierAdvisory[] = [];
  if (pendingTests.length > 0) {
    const m = pendingTests.length;
    const ranked = pendingTests
      .map((test, idx) => ({ test, idx }))
      .sort((a, b) => a.test.pValue - b.test.pValue || compareCanonicalStrings(a.test.bucketKey, b.test.bucketKey));

    const bhAdjusted = new Array<number>(m);
    let runningMin = 1;
    for (let rankIdx = m - 1; rankIdx >= 0; rankIdx--) {
      const rank = rankIdx + 1;
      const rawAdj = (ranked[rankIdx].test.pValue * m) / rank;
      runningMin = Math.min(runningMin, Math.min(1, rawAdj));
      bhAdjusted[rankIdx] = runningMin;
    }

    for (let rankIdx = 0; rankIdx < m; rankIdx++) {
      const { test } = ranked[rankIdx];
      const bhP = bhAdjusted[rankIdx];
      const effectiveP = thresholds.applyMultipleTestingGuard ? bhP : test.pValue;
      const passedSignificance = effectiveP <= thresholds.alpha;
      const prevBucket = bucketsOut[test.bucketIndex];

      if (!passedSignificance) {
        bucketsOut[test.bucketIndex] = {
          ...prevBucket,
          status: 'skipped',
          skipReason: 'failed-statistical-gate',
          pValue: test.pValue,
          bhAdjustedPValue: bhP,
        };
        continue;
      }

      bucketsOut[test.bucketIndex] = {
        ...prevBucket,
        status: 'advisory-emitted',
        skipReason: undefined,
        pValue: test.pValue,
        bhAdjustedPValue: bhP,
      };

      for (const outlier of test.outlierEntries) {
        const pct = Math.round(test.consensusRatio * 100);
        const traitZh = test.trait === 'slot' ? '动作栏槽位' : '主次按钮顺序';
        const traitEn = test.trait === 'slot' ? 'action-bar slot' : 'primary-button side';
        const message =
          lang === 'zh'
            ? `在同类「${test.archetype}」中，${test.consensusCount}/${test.totalTemplates}（${pct}%）模板采用 ${traitZh}「${test.consensusValue}」，但 ${outlier.templates.length} 个模板偏离为「${outlier.value}」（L3 跨视图建议，不影响评分与门禁）。`
            : `Across "${test.archetype}" templates, ${test.consensusCount}/${test.totalTemplates} (${pct}%) use ${traitEn} "${test.consensusValue}", while ${outlier.templates.length} template(s) diverge with "${outlier.value}" (L3 cross-view advisory; does not affect score or gate).`;

        advisories.push({
          id: 'cross-view-action-bar-inconsistency',
          autoFix: false,
          affectsScore: false,
          affectsGate: false,
          level: 'advisory',
          action: 'design-taste-review',
          message,
          bucketKey: test.bucketKey,
          archetype: test.archetype,
          trait: test.trait,
          consensusValue: test.consensusValue,
          consensusCount: test.consensusCount,
          totalTemplates: test.totalTemplates,
          consensusRatio: round2(test.consensusRatio),
          pValue: test.pValue,
          bhAdjustedPValue: bhP,
          outlierValue: outlier.value,
          outlierTemplates: outlier.templates,
        });
      }
    }
  }

  advisories.sort(
    (a, b) =>
      compareCanonicalStrings(a.bucketKey, b.bucketKey) ||
      compareCanonicalStrings(a.outlierValue, b.outlierValue),
  );

  const bucketsEvaluated = bucketsOut.filter((b) => b.status !== 'skipped').length;
  const bucketsSkipped = bucketsOut.length - bucketsEvaluated;

  return {
    version: 1,
    affectsScore: false,
    affectsGate: false,
    thresholdsUsed: thresholds,
    totals: {
      rawObservations: observations.length,
      dedupedInstances: resolvedInstances.length,
      dedupedTemplates: totalTemplatesCount,
      conflicts: conflicts.length,
      bucketsEvaluated,
      bucketsSkipped,
      advisoriesEmitted: advisories.length,
    },
    buckets: bucketsOut,
    conflicts,
    advisories,
  };
}

export interface CaliperSessionRecordContext {
  readonly viewId: string;
  readonly pageKey: string;
  readonly platform: PlatformKind;
  readonly viewportWidth: number;
  readonly scheme?: 'light' | 'dark' | 'no-preference';
  readonly templateKey?: string;
  readonly complete?: boolean;
}

/**
 * Lightweight in-memory accumulator for E2E / multi-view sessions.
 * Collects bounded action-bar observations from multiple pages/drawers/viewports
 * and runs offline `analyzeCrossViewConsistency` without mutating any L0 state.
 */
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
        viewId: ctx.viewId,
        pageKey: ctx.pageKey,
        surfaceKey: bar.containerId,
        templateKey: ctx.templateKey,
        platform: ctx.platform,
        viewportWidth: ctx.viewportWidth,
        scheme: ctx.scheme,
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
