import { round2 } from '../geometry.js';
import { compareCanonicalStrings } from '../order.js';
import type { LayoutDirection, PlatformKind, ReportLang } from '../types/base.js';
import {
  exactTwoTailedBinomialPValue,
  exactUpperTailConsensusPValue,
} from './binomial.js';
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

interface TestedBucketRecord {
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

function compareObservationsCanonical(a: CrossViewObservation, b: CrossViewObservation): number {
  return (
    compareCanonicalStrings(a.platform, b.platform) ||
    compareCanonicalStrings(classifyBreakpointTier(a.viewportWidth), classifyBreakpointTier(b.viewportWidth)) ||
    compareCanonicalStrings(a.archetype, b.archetype) ||
    compareCanonicalStrings(a.direction, b.direction) ||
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
 * - Strictly stratifies by `(platform, breakpointTier, archetype, direction)` so desktop
 *   (`1440px`), tablet, and mobile (`393px`) or confirm modals vs edit drawers are NEVER mixed.
 * - Keeps `(pageKey, surfaceKey)` bound as atomic tuples so fabricated cross-observation pairs
 *   can never occur.
 * - Counts conflicting, unknown, incomplete (`complete: false`), and untemplated (missing
 *   `templateKey`) observations honestly in the stratum denominator (`totalDenominator = n + u`).
 * - Uses upper-tail consensus p-values (`exactUpperTailConsensusPValue`, NEVER reflecting
 *   `mode <= n/2` to `n - mode`!) with Benjamini-Hochberg multiplicity control across ALL tested
 *   buckets (never pre-filtering low-consensus tests before BH!).
 */
export function analyzeCrossViewConsistency(
  observations: readonly CrossViewObservation[],
  options?: CrossViewConsistencyOptions,
): CrossViewConsistencyResult {
  const explicitMaxOutlierCluster = options?.maxOutlierClusterCount !== undefined;
  const thresholds = resolveThresholds(options);
  const lang: ReportLang = options?.lang ?? 'en';

  // Keep complete===false observations in their stratum so incomplete coverage dilutes denominator!
  const sortedObs = [...observations]
    .filter((obs) => !NON_VOTABLE_ARCHETYPES.has(obs.archetype))
    .sort(compareObservationsCanonical);

  interface StratumGroup {
    readonly platform: PlatformKind;
    readonly breakpointTier: BreakpointTier;
    readonly archetype: ContainerArchetype;
    readonly direction: LayoutDirection;
    readonly items: CrossViewObservation[];
  }

  const strataMap = new Map<string, StratumGroup>();
  for (const obs of sortedObs) {
    const breakpointTier = classifyBreakpointTier(obs.viewportWidth);
    const key = `${obs.platform}|${breakpointTier}|${obs.archetype}|${obs.direction}`;
    const group = strataMap.get(key);
    if (group) group.items.push(obs);
    else {
      strataMap.set(key, {
        platform: obs.platform,
        breakpointTier,
        archetype: obs.archetype,
        direction: obs.direction,
        items: [obs],
      });
    }
  }

  const conflicts: {
    readonly canonicalKey: string;
    readonly trait: 'slot' | 'primarySide' | 'templateKey';
    readonly values: readonly string[];
    readonly viewIds: readonly string[];
  }[] = [];

  const bucketsOut: ConsistencyBucketSummary[] = [];
  const allTestedBuckets: TestedBucketRecord[] = [];
  const traits: readonly ('slot' | 'primarySide')[] = ['slot', 'primarySide'];

  let totalDedupedInstances = 0;
  let totalDedupedTemplates = 0;
  let totalUntemplatedObs = 0;

  const sortedStrata = [...strataMap.entries()].sort(([a], [b]) => compareCanonicalStrings(a, b));

  for (const [stratumKey, stratum] of sortedStrata) {
    const byInstance = new Map<string, CrossViewObservation[]>();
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
        readonly pageKey: string;
        readonly surfaceKey: string;
        readonly items: readonly CrossViewObservation[];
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
          pageKey: items[0].pageKey,
          surfaceKey: items[0].surfaceKey,
          items,
        });
      } else {
        const [onlyTpl] = [...tplKeys];
        instanceMeta.set(instKey, {
          templateKey: onlyTpl,
          templateConflict: false,
          hasIncomplete,
          pageKey: items[0].pageKey,
          surfaceKey: items[0].surfaceKey,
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

      // Keep (pageKey, surfaceKey) bound atomically PER measured value so:
      // 1) `(Alpha, Zed)` + `(Beta, Cool)` NEVER fabricate phantom `(Alpha, Cool)`, AND
      // 2) an `unknown` observation `(AAA, None)` is NEVER picked as representative of an outlier slot!
      interface TemplateBucketState {
        readonly pairsByValue: Map<
          string,
          Map<string, { readonly pageKey: string; readonly surfaceKey: string }>
        >;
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
          // Untemplated observation cannot inflate consensus votes, AND counts in denominator uncertainty!
          bucketUntemplatedCount++;
          continue;
        }
        const tplState = ensureTpl(meta.templateKey);
        for (const it of meta.items) {
          tplState.allViewIds.add(it.viewId);
        }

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
        const measuredItems: CrossViewObservation[] = [];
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
          if (!val) {
            sawUnknown = true;
          } else {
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
          if (!valPairs) {
            valPairs = new Map();
            tplState.pairsByValue.set(onlyVal, valPairs);
          }
          let valViews = tplState.viewIdsByValue.get(onlyVal);
          if (!valViews) {
            valViews = new Set();
            tplState.viewIdsByValue.set(onlyVal, valViews);
          }
          let valAtoms = tplState.atomIdsByValue.get(onlyVal);
          if (!valAtoms) {
            valAtoms = new Set();
            tplState.atomIdsByValue.set(onlyVal, valAtoms);
          }
          for (const it of measuredItems) {
            valPairs.set(JSON.stringify([it.pageKey, it.surfaceKey]), {
              pageKey: it.pageKey,
              surfaceKey: it.surfaceKey,
            });
            valViews.add(it.viewId);
            if (it.atomIds) {
              for (const aid of it.atomIds) valAtoms.add(aid);
            }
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
        const pageKeys = [...new Set(sortedPairs.map((p) => p.pageKey))];
        templateVotes.push({
          templateKey: tplKey,
          pageKey: rep.pageKey,
          pageKeys,
          surfaceKey: rep.surfaceKey,
          value: onlyVal,
          viewIds: [...(st.viewIdsByValue.get(onlyVal) ?? [])].sort(compareCanonicalStrings),
          atomIds: [...(st.atomIdsByValue.get(onlyVal) ?? [])].sort(compareCanonicalStrings),
        });
      }

      if (trait === 'slot') {
        totalDedupedTemplates += templateVotes.length;
      }

      const distributionObj: Record<string, number> = {};
      const templatesByValue = new Map<string, TemplateVote[]>();
      for (const tv of templateVotes) {
        distributionObj[tv.value] = (distributionObj[tv.value] ?? 0) + 1;
        const list = templatesByValue.get(tv.value);
        if (list) list.push(tv);
        else templatesByValue.set(tv.value, [tv]);
      }

      const measuredTemplates = templateVotes.length;
      // Honest uncertainty denominator: measured + conflicted/unknown/incomplete + untemplated instances!
      const uncertaintyCount = nonMeasuredTemplateCount + bucketUntemplatedCount;
      const totalDenominator = measuredTemplates + uncertaintyCount;
      const distinctPages = new Set(templateVotes.flatMap((t) => t.pageKeys)).size;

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
        templateCount: measuredTemplates,
        totalDenominator,
        conflictCount: bucketConflictCount,
        unknownCount: bucketUnknownCount,
        incompleteCount: bucketIncompleteCount,
        untemplatedCount: bucketUntemplatedCount,
        distribution: distributionObj,
      };

      if (measuredTemplates === 0 && bucketUntemplatedCount > 0) {
        bucketsOut.push({
          ...baseSummary,
          status: 'skipped',
          skipReason: 'missing-template-key',
        });
        continue;
      }

      if (totalDenominator < thresholds.minTemplates || measuredTemplates < 2) {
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

      const sortedCounts = [...templatesByValue.entries()].sort(
        (a, b) => b[1].length - a[1].length || compareCanonicalStrings(a[0], b[0]),
      );
      const [consensusValue, consensusTemplates] = sortedCounts[0];
      const consensusCount = consensusTemplates.length;
      const consensusRatio = consensusCount / totalDenominator;
      // Upper-tail consensus p-value: NEVER reflects mode <= n/2 (e.g. 1/10) into 9/10!
      const pValue = exactUpperTailConsensusPValue(consensusCount, totalDenominator);

      const bucketIndex = bucketsOut.length;

      if (sortedCounts.length === 1 && uncertaintyCount === 0) {
        bucketsOut.push({
          ...baseSummary,
          status: 'consistent',
          pValue,
        });
        allTestedBuckets.push({
          bucketIndex,
          bucketKey,
          archetype: stratum.archetype,
          trait,
          pValue,
        });
        continue;
      }

      if (consensusRatio < thresholds.minConsensusRatio) {
        bucketsOut.push({
          ...baseSummary,
          status: 'skipped',
          skipReason: 'below-consensus-ratio',
          pValue,
        });
        allTestedBuckets.push({
          bucketIndex,
          bucketKey,
          archetype: stratum.archetype,
          trait,
          pValue,
        });
        continue;
      }

      const clusterCap = explicitMaxOutlierCluster
        ? thresholds.maxOutlierClusterCount
        : Math.max(thresholds.maxOutlierClusterCount, Math.floor(totalDenominator * 0.1));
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
          skipReason:
            sortedCounts.length === 1 ? 'diluted-by-uncertainty' : 'bimodal-subpattern',
          pValue,
        });
        allTestedBuckets.push({
          bucketIndex,
          bucketKey,
          archetype: stratum.archetype,
          trait,
          pValue,
        });
        continue;
      }

      bucketsOut.push({
        ...baseSummary,
        status: 'skipped',
        skipReason: 'pending-bh-check',
        pValue,
      });
      allTestedBuckets.push({
        bucketIndex,
        bucketKey,
        archetype: stratum.archetype,
        trait,
        pValue,
        candidateAdvisory: {
          consensusValue,
          consensusCount,
          totalDenominator,
          consensusRatio,
          outlierEntries: eligibleOutliers,
        },
      });
    }
  }

  // Benjamini-Hochberg across ALL tested buckets (m = allTestedBuckets.length)
  const advisories: ConsistencyOutlierAdvisory[] = [];
  if (allTestedBuckets.length > 0) {
    const m = allTestedBuckets.length;
    const ranked = allTestedBuckets
      .map((rec, idx) => ({ rec, idx }))
      .sort(
        (a, b) =>
          a.rec.pValue - b.rec.pValue ||
          compareCanonicalStrings(a.rec.bucketKey, b.rec.bucketKey),
      );

    const bhAdjusted = new Array<number>(m);
    let runningMin = 1;
    for (let rankIdx = m - 1; rankIdx >= 0; rankIdx--) {
      const rank = rankIdx + 1;
      const rawAdj = (ranked[rankIdx].rec.pValue * m) / rank;
      runningMin = Math.min(runningMin, Math.min(1, rawAdj));
      bhAdjusted[rankIdx] = runningMin;
    }

    for (let rankIdx = 0; rankIdx < m; rankIdx++) {
      const { rec } = ranked[rankIdx];
      const bhP = bhAdjusted[rankIdx];
      const prevBucket = bucketsOut[rec.bucketIndex];

      if (!rec.candidateAdvisory) {
        bucketsOut[rec.bucketIndex] = {
          ...prevBucket,
          bhAdjustedPValue: bhP,
        };
        continue;
      }

      const effectiveP = thresholds.applyMultipleTestingGuard ? bhP : rec.pValue;
      const passedSignificance = effectiveP <= thresholds.alpha;
      if (!passedSignificance) {
        bucketsOut[rec.bucketIndex] = {
          ...prevBucket,
          status: 'skipped',
          skipReason: 'failed-statistical-gate',
          pValue: rec.pValue,
          bhAdjustedPValue: bhP,
        };
        continue;
      }

      bucketsOut[rec.bucketIndex] = {
        ...prevBucket,
        status: 'advisory-emitted',
        skipReason: undefined,
        pValue: rec.pValue,
        bhAdjustedPValue: bhP,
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
      dedupedInstances: totalDedupedInstances,
      dedupedTemplates: totalDedupedTemplates,
      untemplatedObservations: totalUntemplatedObs,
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
