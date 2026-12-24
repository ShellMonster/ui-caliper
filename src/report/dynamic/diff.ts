import type {
  ExtendedLayoutFinding,
  ProbeVerdict,
} from '../../core/types/l0/extensions.js';
import type { ScanView, ViewProvenance } from '../../core/types/scan.js';
import { diffSlotFindings, indexViewsBySlot, verifyProvenancePair } from '../diff-core.js';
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

function evaluateViewCoverageSignature(
  view: DiffableScanView,
  side: 'before' | 'after',
  reasons: Set<string>,
): string | undefined {
  const c = view.analysis.coverage;
  if (view.error) {
    reasons.add(`${side}-view-error`);
    return undefined;
  }
  if (view.opticalSkipReason) {
    reasons.add(`${side}-optical-skipped:${view.opticalSkipReason}`);
    return undefined;
  }
  if (view.imageErrors !== undefined) {
    if (!Array.isArray(view.imageErrors)) {
      reasons.add(`${side}-malformed-image-errors`);
      return undefined;
    }
    if (view.imageErrors.length > 0) {
      reasons.add(`${side}-image-errors`);
      return undefined;
    }
  }
  if (view.layerAttempts !== undefined) {
    if (!Array.isArray(view.layerAttempts)) {
      reasons.add(`${side}-malformed-layer-attempts`);
      return undefined;
    }
    if (view.layerAttempts.some((a) => !a || a.status !== 'succeeded')) {
      reasons.add(`${side}-incomplete-layers`);
      return undefined;
    }
  }
  if (view.probeVerdicts !== undefined) {
    if (
      !Array.isArray(view.probeVerdicts) ||
      view.probeVerdicts.some(
        (v) => !v?.subject || typeof v.subject.scope !== 'string' || !v.subject.scope.trim(),
      )
    ) {
      reasons.add(`${side}-malformed-probe-verdicts`);
      return undefined;
    }
  }
  if (!c || typeof c !== 'object') {
    reasons.add(`${side}-missing-coverage`);
    return undefined;
  }
  if (
    !c.atoms ||
    typeof c.atoms !== 'object' ||
    !c.geometry ||
    typeof c.geometry !== 'object' ||
    !c.safeArea ||
    typeof c.safeArea !== 'object' ||
    !c.optical ||
    typeof c.optical !== 'object' ||
    (c.optical.probedOpticalAtomIds !== undefined && !Array.isArray(c.optical.probedOpticalAtomIds)) ||
    (c.optical.contrastPassedAtomIds !== undefined && !Array.isArray(c.optical.contrastPassedAtomIds))
  ) {
    reasons.add(`${side}-malformed-coverage`);
    return undefined;
  }
  if (c.extractionConfidence !== 'normal') {
    reasons.add(`${side}-extraction-confidence:${c.extractionConfidence}`);
    return undefined;
  }
  if (
    c.geometry.truncated ||
    c.atoms.truncated ||
    c.optical.skippedOccluded ||
    c.optical.skippedTruncated ||
    c.optical.insufficientEvidence ||
    view.analysis.perf.truncation
  ) {
    reasons.add(`${side}-truncated-or-incomplete`);
    return undefined;
  }
  return JSON.stringify([
    view.httpStatus,
    c.geometry,
    c.safeArea,
    c.optical.executed,
    c.optical.disabledReason,
  ]);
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
  const globalReasons = new Set<string>();
  const changes: ExtendedFindingChange[] = [];

  if (before.length === 0) globalReasons.add('before-report-empty');
  if (after.length === 0) globalReasons.add('after-report-empty');

  const previous = indexViewsBySlot(before, true);
  const current = indexViewsBySlot(after, true);
  const allKeys = [...new Set([...previous.keys(), ...current.keys()])].sort();

  const slotComparableMap = new Map<string, boolean>();
  let allSlotsMatched = before.length > 0 && after.length > 0;

  for (const key of allKeys) {
    const left = previous.get(key) ?? [];
    const right = current.get(key) ?? [];

    if (left.length === 0) {
      globalReasons.add('slot-missing-in-before');
      allSlotsMatched = false;
    }
    if (right.length === 0) {
      globalReasons.add('slot-missing-in-after');
      allSlotsMatched = false;
    }
    if (left.length > 1) {
      globalReasons.add('duplicate-slot-in-before');
      allSlotsMatched = false;
    }
    if (right.length > 1) {
      globalReasons.add('duplicate-slot-in-after');
      allSlotsMatched = false;
    }

    let slotOk = left.length === 1 && right.length === 1;
    if (slotOk) {
      const lv = left[0];
      const rv = right[0];
      const provOk = verifyProvenancePair(lv, rv, before.length, after.length, globalReasons);
      const leftCov = evaluateViewCoverageSignature(lv, 'before', globalReasons);
      const rightCov = evaluateViewCoverageSignature(rv, 'after', globalReasons);
      if (!provOk || !leftCov || !rightCov) {
        slotOk = false;
      } else if (leftCov !== rightCov) {
        globalReasons.add('coverage-mismatch');
        slotOk = false;
      }
    }
    slotComparableMap.set(key, slotOk);
  }

  const planComparable = allSlotsMatched && globalReasons.size === 0;
  const firstGlobalReason = [...globalReasons].sort()[0];

  for (const key of allKeys) {
    const left = previous.get(key) ?? [];
    const right = current.get(key) ?? [];
    const slotComparable = planComparable && slotComparableMap.get(key) === true;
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

  const reasonList = [...globalReasons].sort();
  return {
    comparable: reasonList.length === 0,
    reasons: reasonList,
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
