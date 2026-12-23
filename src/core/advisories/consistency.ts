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

const NON_VOTABLE_ARCHETYPES: ReadonlySet<ContainerArchetype> = new Set([
  'detail-drawer',
  'unknown',
]);

// Lanczos approximation coefficients (g = 7, n = 9) for full IEEE-754 double precision logGamma.
const LANCZOS_COEFFS = [
  0.99999999999980993,
  676.5203681218851,
  -1259.1392167224028,
  771.32342877765313,
  -176.61502916214059,
  12.507343278686905,
  -0.13857109526572012,
  9.9843695780195716e-6,
  1.5056327351493116e-7,
];

function logGamma(z: number): number {
  if (z < 0.5) {
    return Math.log(Math.PI / Math.sin(Math.PI * z)) - logGamma(1 - z);
  }
  const zm1 = z - 1;
  let x = LANCZOS_COEFFS[0];
  for (let i = 1; i < LANCZOS_COEFFS.length; i++) {
    x += LANCZOS_COEFFS[i] / (zm1 + i);
  }
  const t = zm1 + 7.5;
  return 0.5 * Math.log(2 * Math.PI) + (zm1 + 0.5) * Math.log(t) - t + Math.log(x);
}

function logChoose(n: number, k: number): number {
  if (k < 0 || k > n) return -Infinity;
  if (k === 0 || k === n) return 0;
  return logGamma(n + 1) - logGamma(k + 1) - logGamma(n - k + 1);
}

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

/**
 * High-precision log-space exact two-tailed binomial p-value under H0: p = 0.5:
 * `p2 = min(1, 2 * sum_{j=hi..n} C(n, j) * 2^(-n))`, where `hi = max(k, n - k)`.
 * - Preserves full IEEE-754 dynamic range down to ~1e-300 (e.g. `p(49, 50) ≈ 9.059419880941277e-14`,
 *   never underflowing prematurely to `0`).
 * - Handles large `n` (e.g. `p(4097, 8192) ≈ 0.9912`) accurately without artificial clamping!
 */
export function exactTwoTailedBinomialPValue(k: number, n: number): number {
  if (!Number.isInteger(n) || !Number.isInteger(k) || n <= 0 || k < 0 || k > n) {
    return 1;
  }
  const hi = Math.max(k, n - k);
  if (hi * 2 <= n) return 1;

  const nLn2 = n * Math.LN2;
  // Exact term log-probability at j = hi, then step upward using log(P(j+1)) = log(P(j)) + log((n-j)/(j+1)).
  // Because hi > n/2, terms decrease strictly monotonically for j >= hi.
  let logTerm = logChoose(n, hi) - nLn2;
  const maxLog = logTerm;
  let scaledSum = 1; // exp(logTerm - maxLog) for j = hi

  for (let j = hi; j < n; j++) {
    logTerm += Math.log(n - j) - Math.log(j + 1);
    const diff = logTerm - maxLog;
    if (diff < -42) break; // contribution < 5.7e-19 relative to leading term
    scaledSum += Math.exp(diff);
  }

  const logTwoTail = Math.LN2 + maxLog + Math.log(scaledSum);
  if (logTwoTail >= 0) return 1;
  return Math.exp(logTwoTail);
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
    compareCanonicalStrings(a.primaryLogicalSide ?? '', b.primaryLogicalSide ?? '')
  );
}

/**
 * Offline Multi-View Cross-Page / Cross-Drawer Consistency Engine (L3 Advisory).
 *
 * - Strictly stratifies by `(platform, breakpointTier, archetype, direction)` so desktop
 *   (`1440px`), tablet, and mobile (`393px`) or confirm modals vs edit drawers are NEVER mixed.
 * - Requires explicit non-empty `templateKey` values to count toward the distinct-template gate.
 * - 100% order-independent deterministic deduplication across canonical instances and templates;
 *   conflicting same-instance `templateKey` or trait values are deterministically isolated as
 *   conflicts and honestly counted in the denominator (`n + u`).
 * - Applies Benjamini-Hochberg (BH) multiplicity control across ALL tested buckets (never
 *   pre-filtering low-consensus tests before BH!) using log-space exact binomial tail p-values.
 * - Strictly L3 advisory (`affectsScore: false`, `affectsGate: false`).
 */
export function analyzeCrossViewConsistency(
  observations: readonly CrossViewObservation[],
  options?: CrossViewConsistencyOptions,
): CrossViewConsistencyResult {
  const thresholds = resolveThresholds(options);
  const lang: ReportLang = options?.lang ?? 'en';

  // Canonical sort guarantees 100% order independence regardless of caller input ordering.
  const sortedObs = [...observations]
    .filter((obs) => obs.complete !== false && !NON_VOTABLE_ARCHETYPES.has(obs.archetype))
    .sort(compareObservationsCanonical);

  interface StratumGroup {
    readonly platform: PlatformKind;
    readonly breakpointTier: BreakpointTier;
    readonly archetype: ContainerArchetype;
    readonly direction: LayoutDirection;
    readonly items: CrossViewObservation[];
  }

  // Strictly stratify by (platform, breakpointTier, archetype, direction) — NEVER mix 1440px and 393px!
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
    // Group observations within this stratum by canonical instance `(pageKey, surfaceKey)`
    const byInstance = new Map<string, CrossViewObservation[]>();
    for (const obs of stratum.items) {
      const instKey = `${stratumKey}|${obs.pageKey}|${obs.surfaceKey}`;
      const list = byInstance.get(instKey);
      if (list) list.push(obs);
      else byInstance.set(instKey, [obs]);
    }

    const sortedInstances = [...byInstance.entries()].sort(([a], [b]) => compareCanonicalStrings(a, b));
    totalDedupedInstances += sortedInstances.length;

    // Detect conflicting templateKeys on the same canonical instance deterministically (order-independent!)
    const instanceMeta = new Map<
      string,
      {
        readonly templateKey?: string;
        readonly templateConflict: boolean;
        readonly pageKey: string;
        readonly surfaceKey: string;
        readonly items: readonly CrossViewObservation[];
      }
    >();

    for (const [instKey, items] of sortedInstances) {
      const tplKeys = new Set<string>();
      for (const it of items) {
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
          pageKey: items[0].pageKey,
          surfaceKey: items[0].surfaceKey,
          items,
        });
      } else {
        const [onlyTpl] = [...tplKeys];
        instanceMeta.set(instKey, {
          templateKey: onlyTpl,
          templateConflict: false,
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
      let bucketUntemplatedCount = 0;

      // Track every distinct declared templateKey in this stratum so conflicting or unknown
      // templates are honestly counted in the denominator (`n + u`).
      interface TemplateBucketState {
        readonly pageKeys: Set<string>;
        readonly surfaceKeys: Set<string>;
        readonly values: Set<string>;
        readonly viewIds: Set<string>;
        readonly atomIds: Set<string>;
        hasConflict: boolean;
        hasUnknown: boolean;
      }

      const byTemplate = new Map<string, TemplateBucketState>();
      const ensureTpl = (tplKey: string): TemplateBucketState => {
        let st = byTemplate.get(tplKey);
        if (!st) {
          st = {
            pageKeys: new Set(),
            surfaceKeys: new Set(),
            values: new Set(),
            viewIds: new Set(),
            atomIds: new Set(),
            hasConflict: false,
            hasUnknown: false,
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
        tplState.pageKeys.add(meta.pageKey);
        tplState.surfaceKeys.add(meta.surfaceKey);
        for (const it of meta.items) {
          tplState.viewIds.add(it.viewId);
          if (it.atomIds) {
            for (const aid of it.atomIds) tplState.atomIds.add(aid);
          }
        }

        if (meta.templateConflict) {
          tplState.hasConflict = true;
          bucketConflictCount++;
          continue;
        }

        const measuredValues = new Set<string>();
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
        }
      }

      // Resolve template-level votes and count conflicted/unknown templates honestly in denominator.
      const templateVotes: TemplateVote[] = [];
      let nonMeasuredTemplateCount = 0;

      for (const [tplKey, st] of [...byTemplate.entries()].sort(([a], [b]) =>
        compareCanonicalStrings(a, b),
      )) {
        if (st.hasConflict || st.values.size > 1) {
          if (!st.hasConflict && st.values.size > 1) {
            bucketConflictCount++;
            conflicts.push({
              canonicalKey: `template:${tplKey}`,
              trait,
              values: [...st.values].sort(compareCanonicalStrings),
              viewIds: [...st.viewIds].sort(compareCanonicalStrings),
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
        const sortedPages = [...st.pageKeys].sort(compareCanonicalStrings);
        const sortedSurfaces = [...st.surfaceKeys].sort(compareCanonicalStrings);
        templateVotes.push({
          templateKey: tplKey,
          pageKey: sortedPages[0],
          surfaceKey: sortedSurfaces[0],
          value: onlyVal,
          viewIds: [...st.viewIds].sort(compareCanonicalStrings),
          atomIds: [...st.atomIds].sort(compareCanonicalStrings),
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
      const totalDenominator = measuredTemplates + nonMeasuredTemplateCount;
      const distinctPages = new Set(templateVotes.map((t) => t.pageKey)).size;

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

      // Every eligible bucket that reaches hypothesis testing MUST enter BH multiplicity adjustment
      // (NEVER pre-filter low-consensus 5/10 buckets before computing BH q-values!).
      const sortedCounts = [...templatesByValue.entries()].sort(
        (a, b) => b[1].length - a[1].length || compareCanonicalStrings(a[0], b[0]),
      );
      const [consensusValue, consensusTemplates] = sortedCounts[0];
      const consensusCount = consensusTemplates.length;
      const consensusRatio = consensusCount / totalDenominator;
      const pValue = exactTwoTailedBinomialPValue(consensusCount, totalDenominator);

      const bucketIndex = bucketsOut.length;

      if (sortedCounts.length === 1 && nonMeasuredTemplateCount === 0) {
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

      const clusterCap = Math.max(
        thresholds.maxOutlierClusterCount,
        Math.floor(totalDenominator * 0.1),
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
          skipReason: sortedCounts.length === 1 ? 'diluted-by-conflicts-or-unknowns' : 'bimodal-subpattern',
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

  // Compute Benjamini-Hochberg q-values over ALL `m = allTestedBuckets.length` tested families!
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

/**
 * Lightweight in-memory accumulator for E2E / multi-view sessions.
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
