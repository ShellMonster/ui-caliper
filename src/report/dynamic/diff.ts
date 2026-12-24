import type {
  ExtendedLayoutFinding,
  ProbeVerdict,
} from '../../core/types/l0/extensions.js';
import type { ScanView, ViewProvenance } from '../../core/types/scan.js';
import {
  diffSlotFindings,
  evaluateV2PlanComparability,
  type AnyDiffView,
} from '../diff-core.js';
import type { FindingChange } from '../finding-evidence.js';

export type { ViewProvenance };

export type DiffChangeStatus = FindingChange['status'];

export const VALID_DIFF_STATUSES: readonly DiffChangeStatus[] = [
  'new',
  'persisting',
  'resolved',
  'unverified',
  'ambiguous',
];

export type DiffableScanView = Omit<ScanView, 'analysis'> & {
  readonly analysis: Omit<ScanView['analysis'], 'findings' | 'guidelines' | 'specViolations'> & {
    readonly findings: readonly ExtendedLayoutFinding[];
  };
  readonly colorScheme?: 'light' | 'dark';
  readonly foldIndex?: number;
  readonly scrollY?: number;
  readonly provenance?: ViewProvenance;
  readonly probeVerdicts?: readonly ProbeVerdict[];
};

export interface ExtendedFindingChange {
  readonly status: DiffChangeStatus;
  readonly before?: ExtendedLayoutFinding;
  readonly after?: ExtendedLayoutFinding;
  readonly url: string;
  readonly viewport: ScanView['viewport'];
  readonly layer?: ScanView['layer'];
  readonly reason?: string;
}

export interface DiffSummaryCounts {
  readonly total: number;
  readonly new: number;
  readonly persisting: number;
  readonly resolved: number;
  readonly unverified: number;
  readonly ambiguous: number;
}

export interface StrictDiffResult {
  readonly comparable: boolean;
  readonly reasons: readonly string[];
  readonly summary: DiffSummaryCounts;
  readonly changes: readonly ExtendedFindingChange[];
}

export interface PaginatedDiffResult {
  readonly comparable: boolean;
  readonly reasons: readonly string[];
  readonly summary: DiffSummaryCounts;
  readonly changes: readonly ExtendedFindingChange[];
  readonly truncated: boolean;
  readonly nextChangeOffset?: number;
}

function summarizeChanges(changes: readonly ExtendedFindingChange[]): DiffSummaryCounts {
  let nNew = 0;
  let nPersisting = 0;
  let nResolved = 0;
  let nUnverified = 0;
  let nAmbiguous = 0;
  for (const c of changes) {
    if (c.status === 'new') nNew++;
    else if (c.status === 'persisting') nPersisting++;
    else if (c.status === 'resolved') nResolved++;
    else if (c.status === 'unverified') nUnverified++;
    else if (c.status === 'ambiguous') nAmbiguous++;
  }
  return {
    total: changes.length,
    new: nNew,
    persisting: nPersisting,
    resolved: nResolved,
    unverified: nUnverified,
    ambiguous: nAmbiguous,
  };
}

/**
 * Full strict diff engine for `layout_probe_diff` and extended reports.
 *
 * Verifies server-side provenance (schema v2, configurationKey, detectorVersion, planKey,
 * planned count, effective/requested URL, viewport/DPR, motion, color-scheme, step, fold,
 * scroll, layerPath), complete slot alignment (any missing/duplicate slot invalidates
 * whole-plan comparability so no sibling slot leaks a false `resolved`), frame/scope
 * isolation for probe verdicts, and per-rule pixel/verdict proof.
 */
export function diffExtendedScanViews(
  before: readonly DiffableScanView[],
  after: readonly DiffableScanView[],
): StrictDiffResult {
  const changes: ExtendedFindingChange[] = [];
  const plan = evaluateV2PlanComparability(
    before as readonly AnyDiffView[],
    after as readonly AnyDiffView[],
  );
  const firstGlobalReason = plan.reasons[0];

  for (const key of plan.allKeys) {
    const left = plan.previous.get(key) ?? [];
    const right = plan.current.get(key) ?? [];
    const slotComparable = plan.planComparable && plan.slotComparableMap.get(key) === true;
    changes.push(
      ...diffSlotFindings<ExtendedLayoutFinding>({
        left,
        right,
        slotComparable,
        fallbackReason: firstGlobalReason,
        includeReason: true,
        sortFindingKeys: true,
      }),
    );
  }

  return {
    comparable: plan.reasons.length === 0,
    reasons: plan.reasons,
    summary: summarizeChanges(changes),
    changes,
  };
}

/**
 * Filters and paginates full strict diff changes (default maxChanges = 200, range 1..10000).
 * Summary always reflects the full diff before statusFilter/pagination.
 */
export function paginateDiffChanges(
  diff: StrictDiffResult,
  options: {
    readonly maxChanges?: number;
    readonly changeOffset?: number;
    readonly statusFilter?: readonly DiffChangeStatus[];
  } = {},
): PaginatedDiffResult {
  const maxChanges = options.maxChanges ?? 200;
  const changeOffset = options.changeOffset ?? 0;
  const filterSet =
    options.statusFilter && options.statusFilter.length > 0
      ? new Set<DiffChangeStatus>(options.statusFilter)
      : null;

  const filtered = filterSet
    ? diff.changes.filter((c) => filterSet.has(c.status))
    : diff.changes;

  const slice = filtered.slice(changeOffset, changeOffset + maxChanges);
  const nextIdx = changeOffset + slice.length;
  const truncated = nextIdx < filtered.length;

  return {
    comparable: diff.comparable,
    reasons: diff.reasons,
    summary: diff.summary,
    changes: slice,
    truncated,
    ...(truncated ? { nextChangeOffset: nextIdx } : {}),
  };
}
