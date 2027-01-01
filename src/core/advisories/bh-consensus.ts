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

export type OwnPropReadResult =
  | { readonly ok: false }
  | { readonly ok: true; readonly present: false; readonly value: undefined }
  | { readonly ok: true; readonly present: true; readonly value: unknown };

/**
 * Strict own-data-property descriptor reader:
 * - Rejects own accessors (getters/setters) and inherited prototype properties WITHOUT invoking getters.
 * - Treats missing keys or own `{ value: undefined }` as cleanly absent (`present: false`).
 */
export function readOwnDataPropStrict(obj: object, key: string): OwnPropReadResult {
  const desc = Object.getOwnPropertyDescriptor(obj, key);
  if (!desc) {
    if (key in obj) return { ok: false };
    return { ok: true, present: false, value: undefined };
  }
  if (!('value' in desc)) return { ok: false };
  if (desc.value === undefined) return { ok: true, present: false, value: undefined };
  return { ok: true, present: true, value: desc.value };
}

/** Reads `arr[index]` strictly via own data property descriptor (rejects index getters & holes). */
export function readOwnArrayItem<T>(
  arr: readonly T[],
  index: number,
): { readonly ok: boolean; readonly value?: T } {
  const desc = Object.getOwnPropertyDescriptor(arr, String(index));
  if (!desc || !('value' in desc)) return { ok: false };
  return { ok: true, value: desc.value as T };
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
 * Bounds an observation stream to `MAX_CONSISTENCY_OBSERVATIONS` deterministically and
 * order-independently: when input exceeds the hard cap, unseen tail records could belong
 * to any bucket or change the BH multiplicity family `m`, so we conservatively abstain
 * (`items: []`, `truncated: true`) rather than slicing an order-dependent prefix.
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
    items: [],
    totalInput,
    truncated: true,
    truncatedCount: totalInput - cap,
  };
}

const DYNAMIC_INT_SEG_RE = /^\d+$/;
const DYNAMIC_UUID_SEG_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DYNAMIC_HEX_HASH_SEG_RE = /^(?:(?=.*\d)[0-9a-f]{8,}|[0-9a-f]{16,})$/i;
const DYNAMIC_OPAQUE_ID_SEG_RE = /^(?=.*\d)(?=.*[a-zA-Z])[A-Za-z0-9_]{16,}$/;

/**
 * Normalizes dynamic route path segments (integers, UUIDs, long hex/hash tokens, opaque IDs)
 * to `:id` so isomorphic detail pages like `/products/0`..`/products/11` collapse to one template
 * (`/products/:id`) under the one-template-one-vote rule while preserving full `pageKey`.
 */
export function normalizeRouteTemplatePathname(pathname: string): string {
  if (!pathname) return '/';
  const normalized = pathname
    .split('/')
    .map((seg) => {
      if (!seg) return seg;
      if (
        DYNAMIC_INT_SEG_RE.test(seg) ||
        DYNAMIC_UUID_SEG_RE.test(seg) ||
        DYNAMIC_HEX_HASH_SEG_RE.test(seg) ||
        DYNAMIC_OPAQUE_ID_SEG_RE.test(seg)
      ) {
        return ':id';
      }
      return seg;
    })
    .join('/');
  return normalized || '/';
}

/**
 * Derives a normalized template key from a full URL or path `pageKey` plus layer ID.
 */
export function buildNormalizedTemplateKey(pageKey: string, layerId = 'base'): string {
  const trimmed = pageKey.trim();
  const originMatch = /^([a-z][a-z0-9+.-]*:\/\/[^/?#]+)(\/[^?#]*)?/i.exec(trimmed);
  if (originMatch) {
    const origin = originMatch[1].toLowerCase();
    const path = normalizeRouteTemplatePathname(originMatch[2] ?? '/');
    return `${origin}${path}#${layerId}`;
  }
  const pathOnly = trimmed.split(/[?#]/, 1)[0] ?? trimmed;
  return `${normalizeRouteTemplatePathname(pathOnly)}#${layerId}`;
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
  if (!Number.isFinite(alpha) || alpha <= 0 || alpha > 1) {
    throw new RangeError('alpha must be a finite number in (0, 1]');
  }
  const m = buckets.length;
  if (m === 0) return [];

  const ranked: { readonly rec: BhTestBucketInput; readonly originalIndex: number }[] = [];
  for (let i = 0; i < m; i++) {
    const item = readOwnArrayItem(buckets, i);
    if (!item.ok || !item.value) {
      throw new TypeError(`buckets[${i}] must be an own data property`);
    }
    ranked.push({ rec: item.value, originalIndex: i });
  }
  ranked.sort(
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

export interface StratifiedTemplateVote extends ConsensusVoteEntry {
  readonly pageKey: string;
  readonly surfaceKey: string;
  readonly viewIds: readonly string[];
  readonly sampleIds: readonly string[];
  readonly atomIds: readonly string[];
}

export interface StratifiedConflictRecord<TConflictTrait extends string> {
  readonly canonicalKey: string;
  readonly trait: TConflictTrait | 'templateKey';
  readonly values: readonly string[];
  readonly viewIds: readonly string[];
}

export interface StratifiedConsensusAdapter<
  TObs,
  TMeta,
  TTrait extends string,
  TConflictTrait extends string,
> {
  readonly getStratum: (obs: TObs) => { readonly key: string; readonly meta: TMeta } | null;
  readonly getPageKey: (obs: TObs) => string;
  readonly getSurfaceKey: (obs: TObs) => string;
  readonly getTemplateKey: (obs: TObs) => string | undefined;
  readonly getViewId: (obs: TObs) => string;
  readonly isIncomplete: (obs: TObs) => boolean;
  readonly isSplit?: (obs: TObs) => boolean;
  readonly traits: readonly TTrait[];
  readonly primaryTemplateCountTrait: TTrait;
  readonly getTraitBucketKey: (stratumKey: string, trait: TTrait) => string;
  readonly getConflictTrait: (trait: TTrait) => TConflictTrait;
  readonly extractTraitValue: (obs: TObs, trait: TTrait) => string | undefined;
  readonly getSampleIds?: (obs: TObs) => readonly string[] | undefined;
  readonly getAtomIds?: (obs: TObs) => readonly string[] | undefined;
  readonly minTemplates: number;
  readonly minDistinctPages: number;
  readonly minConsensusRatio: number;
  readonly explicitMaxOutlierCluster: boolean;
  readonly maxOutlierClusterCount: number;
}

export interface StratifiedBucketEvaluation<TMeta, TTrait extends string> {
  readonly stratumKey: string;
  readonly bucketKey: string;
  readonly meta: TMeta;
  readonly trait: TTrait;
  readonly rawObservationCount: number;
  readonly canonicalInstanceCount: number;
  readonly conflictCount: number;
  readonly unknownCount: number;
  readonly splitCount: number;
  readonly incompleteCount: number;
  readonly untemplatedCount: number;
  readonly outcome: ConsensusEvaluationOutcome<StratifiedTemplateVote>;
}

export interface StratifiedConsensusResult<
  TMeta,
  TTrait extends string,
  TConflictTrait extends string,
> {
  readonly buckets: StratifiedBucketEvaluation<TMeta, TTrait>[];
  readonly conflicts: StratifiedConflictRecord<TConflictTrait>[];
  readonly dedupedInstances: number;
  readonly dedupedTemplates: number;
  readonly untemplatedObservations: number;
}

/**
 * Single authoritative stratified template-deduplication + consensus voting engine (SSOT)
 * shared by both action-bar (`consistency.ts`) and 11D typography (`consistency-typography.ts`):
 * - Stratifies strictly by domain stratum key (sorted canonically)
 * - Groups canonical `(pageKey, surfaceKey)` instances without cross-pair fabrication
 * - Enforces one-template-one-vote deduplication with honest uncertainty/split denominators
 * - Delegates consensus & cluster gating to `evaluateConsensusVotes`
 */
export function evaluateStratifiedConsensus<
  TObs,
  TMeta,
  TTrait extends string,
  TConflictTrait extends string,
>(
  observations: readonly TObs[],
  adapter: StratifiedConsensusAdapter<TObs, TMeta, TTrait, TConflictTrait>,
): StratifiedConsensusResult<TMeta, TTrait, TConflictTrait> {
  const strataMap = new Map<string, { readonly meta: TMeta; readonly items: TObs[] }>();
  for (let i = 0; i < observations.length; i++) {
    const obs = observations[i];
    const stratum = adapter.getStratum(obs);
    if (!stratum) continue;
    let grp = strataMap.get(stratum.key);
    if (!grp) {
      grp = { meta: stratum.meta, items: [] };
      strataMap.set(stratum.key, grp);
    }
    grp.items.push(obs);
  }

  const buckets: StratifiedBucketEvaluation<TMeta, TTrait>[] = [];
  const conflicts: StratifiedConflictRecord<TConflictTrait>[] = [];
  let dedupedInstances = 0;
  let dedupedTemplates = 0;
  let untemplatedObservations = 0;

  for (const stratumKey of [...strataMap.keys()].sort(compareCanonicalStrings)) {
    const stratum = strataMap.get(stratumKey)!;
    const byInstance = new Map<string, TObs[]>();
    for (let i = 0; i < stratum.items.length; i++) {
      const obs = stratum.items[i];
      const instKey = JSON.stringify([
        stratumKey,
        adapter.getPageKey(obs),
        adapter.getSurfaceKey(obs),
      ]);
      let list = byInstance.get(instKey);
      if (!list) {
        list = [];
        byInstance.set(instKey, list);
      }
      list.push(obs);
    }

    const sortedInstances = [...byInstance.entries()].sort(([a], [b]) =>
      compareCanonicalStrings(a, b),
    );
    dedupedInstances += sortedInstances.length;

    const instanceMeta: {
      readonly instKey: string;
      readonly templateKey?: string;
      readonly templateConflict: boolean;
      readonly hasIncomplete: boolean;
      readonly hasSplit: boolean;
      readonly items: readonly TObs[];
    }[] = [];

    for (const [instKey, items] of sortedInstances) {
      const tplKeys = new Set<string>();
      let hasIncomplete = false;
      let hasSplit = false;
      for (const it of items) {
        if (adapter.isIncomplete(it)) hasIncomplete = true;
        if (adapter.isSplit?.(it)) hasSplit = true;
        const trimmed = adapter.getTemplateKey(it)?.trim();
        if (trimmed) tplKeys.add(trimmed);
        else untemplatedObservations++;
      }
      if (tplKeys.size > 1) {
        const vals = [...tplKeys].sort(compareCanonicalStrings);
        conflicts.push({
          canonicalKey: instKey,
          trait: 'templateKey',
          values: vals,
          viewIds: [...new Set(items.map(adapter.getViewId))].sort(compareCanonicalStrings),
        });
        instanceMeta.push({
          instKey,
          templateKey: vals[0],
          templateConflict: true,
          hasIncomplete,
          hasSplit,
          items,
        });
      } else {
        instanceMeta.push({
          instKey,
          templateKey: [...tplKeys][0],
          templateConflict: false,
          hasIncomplete,
          hasSplit,
          items,
        });
      }
    }

    for (const trait of adapter.traits) {
      const bucketKey = adapter.getTraitBucketKey(stratumKey, trait);
      const conflictTrait = adapter.getConflictTrait(trait);
      let conflictCount = 0;
      let unknownCount = 0;
      let splitCount = 0;
      let incompleteCount = 0;
      let untemplatedCount = 0;

      interface TemplateState {
        readonly pairsByValue: Map<string, Map<string, { readonly pageKey: string; readonly surfaceKey: string }>>;
        readonly viewIdsByValue: Map<string, Set<string>>;
        readonly sampleIdsByValue: Map<string, Set<string>>;
        readonly atomIdsByValue: Map<string, Set<string>>;
        readonly values: Set<string>;
        readonly allViewIds: Set<string>;
        hasConflict: boolean;
        hasUnknown: boolean;
        hasSplit: boolean;
        hasIncomplete: boolean;
      }

      const byTemplate = new Map<string, TemplateState>();
      const ensureTpl = (tplKey: string): TemplateState => {
        let st = byTemplate.get(tplKey);
        if (!st) {
          st = {
            pairsByValue: new Map(),
            viewIdsByValue: new Map(),
            sampleIdsByValue: new Map(),
            atomIdsByValue: new Map(),
            values: new Set(),
            allViewIds: new Set(),
            hasConflict: false,
            hasUnknown: false,
            hasSplit: false,
            hasIncomplete: false,
          };
          byTemplate.set(tplKey, st);
        }
        return st;
      };

      for (const meta of instanceMeta) {
        if (!meta.templateKey) {
          untemplatedCount++;
          continue;
        }
        const tplState = ensureTpl(meta.templateKey);
        for (const it of meta.items) tplState.allViewIds.add(adapter.getViewId(it));
        if (meta.templateConflict) {
          tplState.hasConflict = true;
          conflictCount++;
          continue;
        }
        if (meta.hasIncomplete) {
          tplState.hasIncomplete = true;
          continue;
        }
        if (meta.hasSplit) {
          tplState.hasSplit = true;
          continue;
        }

        const measuredValues = new Set<string>();
        const measuredItems: TObs[] = [];
        let sawUnknown = false;
        for (const it of meta.items) {
          const val = adapter.extractTraitValue(it, trait);
          if (!val) sawUnknown = true;
          else {
            measuredValues.add(val);
            measuredItems.push(it);
          }
        }

        if (measuredValues.size > 1) {
          tplState.hasConflict = true;
          conflictCount++;
          conflicts.push({
            canonicalKey: meta.instKey,
            trait: conflictTrait,
            values: [...measuredValues].sort(compareCanonicalStrings),
            viewIds: [...new Set(meta.items.map(adapter.getViewId))].sort(compareCanonicalStrings),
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
          let valSamples = tplState.sampleIdsByValue.get(onlyVal);
          if (!valSamples) tplState.sampleIdsByValue.set(onlyVal, (valSamples = new Set()));
          let valAtoms = tplState.atomIdsByValue.get(onlyVal);
          if (!valAtoms) tplState.atomIdsByValue.set(onlyVal, (valAtoms = new Set()));
          for (const it of measuredItems) {
            const pk = adapter.getPageKey(it);
            const sk = adapter.getSurfaceKey(it);
            valPairs.set(JSON.stringify([pk, sk]), { pageKey: pk, surfaceKey: sk });
            valViews.add(adapter.getViewId(it));
            const sIds = adapter.getSampleIds?.(it);
            if (sIds) for (const sid of sIds) valSamples.add(sid);
            const aIds = adapter.getAtomIds?.(it);
            if (aIds) for (const aid of aIds) valAtoms.add(aid);
          }
        }
      }

      const templateVotes: StratifiedTemplateVote[] = [];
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
              trait: conflictTrait,
              values: [...st.values].sort(compareCanonicalStrings),
              viewIds: [...st.allViewIds].sort(compareCanonicalStrings),
            });
          }
          nonMeasuredCount++;
          continue;
        }
        if (st.values.size === 0) {
          if (st.hasUnknown) {
            unknownCount++;
            nonMeasuredCount++;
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
          sampleIds: [...(st.sampleIdsByValue.get(onlyVal) ?? [])].sort(compareCanonicalStrings),
          atomIds: [...(st.atomIdsByValue.get(onlyVal) ?? [])].sort(compareCanonicalStrings),
        });
      }

      if (trait === adapter.primaryTemplateCountTrait) {
        dedupedTemplates += templateVotes.length;
      }

      const outcome = evaluateConsensusVotes({
        templateVotes,
        uncertaintyCount: nonMeasuredCount + untemplatedCount,
        untemplatedCount,
        minTemplates: adapter.minTemplates,
        minDistinctPages: adapter.minDistinctPages,
        minConsensusRatio: adapter.minConsensusRatio,
        explicitMaxOutlierCluster: adapter.explicitMaxOutlierCluster,
        maxOutlierClusterCount: adapter.maxOutlierClusterCount,
      });

      buckets.push({
        stratumKey,
        bucketKey,
        meta: stratum.meta,
        trait,
        rawObservationCount: stratum.items.length,
        canonicalInstanceCount: sortedInstances.length,
        conflictCount,
        unknownCount,
        splitCount,
        incompleteCount,
        untemplatedCount,
        outcome,
      });
    }
  }

  return {
    buckets,
    conflicts,
    dedupedInstances,
    dedupedTemplates,
    untemplatedObservations,
  };
}
