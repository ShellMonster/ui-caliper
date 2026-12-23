import { RULE_CATALOG } from '../../core/rule-catalog.js';
import {
  ADDED_FINDING_RULES_083,
  type ExtendedFindingRule,
  type ExtendedLayoutFinding,
  type ProbeVerdict,
} from '../../core/types/l0/extensions.js';
import type { AtomDecision } from '../../core/types/l0/rail.js';
import type { ScanView, ViewProvenance } from '../../core/types/scan.js';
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

const EXTENDED_RULE_SET = new Set<string>(ADDED_FINDING_RULES_083);

function semanticTarget(atom: { readonly testId?: string; readonly selector: string }): string {
  return atom.testId ? `test:${atom.testId}` : `selector:${atom.selector}`;
}

function isStableSelector(atom: { readonly testId?: string; readonly selector: string }): boolean {
  return Boolean(atom.testId?.trim()) || /^#[^\s>+~:]+$/.test(atom.selector);
}

function sameTarget(before?: AtomDecision | null, after?: AtomDecision | null): boolean {
  if (!before || !after) return false;
  if (isStableSelector(before)) return true;
  if (typeof before.label !== 'string' || typeof after.label !== 'string') return false;
  const normalize = (label: string) => label.trim().replace(/\s+/g, ' ');
  const label = normalize(before.label);
  return (
    Boolean(before.kind) &&
    before.kind === after.kind &&
    Boolean(label) &&
    label === normalize(after.label)
  );
}

/**
 * Verifies cross-run identity for an extended/witness finding's subject or anchor.
 * - When decisions exist on either side, requires `sameTarget(before, after)` (matching kind
 *   and non-empty normalized label for any non-ID/non-testId selector).
 * - When atom-less on both sides (no decisions), ONLY a stable `#id` or `testId` selector
 *   can prove the element was not replaced (positional selectors like `a:nth-of-type(1)` fail).
 */
function verifyExtendedTargetIdentity(
  atom: { readonly testId?: string; readonly selector: string },
  beforeDecision: AtomDecision | null | undefined,
  afterDecision: AtomDecision | null | undefined,
): boolean {
  if (beforeDecision !== undefined || afterDecision !== undefined) {
    return sameTarget(beforeDecision, afterDecision);
  }
  return isStableSelector(atom);
}

function viewSlotKey(view: DiffableScanView): string {
  const { layer, analysis, provenance } = view;
  return JSON.stringify([
    view.url,
    view.platform ?? 'web',
    view.unit ?? 'px',
    view.scaleFactor ?? 1,
    analysis.viewport.width,
    analysis.viewport.height,
    provenance?.key?.profile ?? view.viewport.id,
    provenance?.key?.scheme ?? view.colorScheme ?? 'no-preference',
    provenance?.key?.step ?? 0,
    provenance?.key?.fold ?? view.foldIndex ?? 0,
    layer?.kind ?? 'base',
    layer?.label ?? '',
    layer?.anchor?.triggerSelector ?? '',
    provenance?.key?.layerPath ?? [layer?.kind ?? 'base'],
  ]);
}

function indexViews(views: readonly DiffableScanView[]): Map<string, DiffableScanView[]> {
  const groups = new Map<string, DiffableScanView[]>();
  for (const view of views) {
    const key = viewSlotKey(view);
    const list = groups.get(key) ?? [];
    list.push(view);
    groups.set(key, list);
  }
  return groups;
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

function verifyProvenancePair(
  lv: DiffableScanView,
  rv: DiffableScanView,
  beforeTotalViews: number,
  afterTotalViews: number,
  reasons: Set<string>,
): boolean {
  const lp = lv.provenance;
  const rp = rv.provenance;
  if (!lp || !rp) {
    reasons.add('missing-configuration-provenance');
    return false;
  }

  let ok = true;
  if ((lp.reportSchemaVersion as number) !== 2 || (rp.reportSchemaVersion as number) !== 2) {
    reasons.add('unsupported-report-schema-version');
    ok = false;
  }
  if (typeof lp.complete !== 'boolean' || typeof rp.complete !== 'boolean' || !lp.complete || !rp.complete) {
    reasons.add('incomplete-plan-provenance');
    ok = false;
  }
  if (
    !Number.isInteger(lp.ordinal) ||
    !Number.isInteger(rp.ordinal) ||
    lp.ordinal !== rp.ordinal
  ) {
    reasons.add('ordinal-mismatch');
    ok = false;
  }
  if (
    !Number.isInteger(lp.planned) ||
    !Number.isInteger(rp.planned) ||
    lp.planned !== rp.planned ||
    lp.planned !== beforeTotalViews ||
    rp.planned !== afterTotalViews
  ) {
    reasons.add('planned-count-mismatch');
    ok = false;
  }
  if (lp.configurationKey !== rp.configurationKey) {
    reasons.add('configuration-mismatch');
    ok = false;
  }
  if (lp.detectorVersion !== rp.detectorVersion) {
    reasons.add('detector-version-mismatch');
    ok = false;
  }
  if (lp.planKey !== rp.planKey) {
    reasons.add('plan-key-mismatch');
    ok = false;
  }
  if (lp.urlFingerprint !== rp.urlFingerprint) {
    reasons.add('url-fingerprint-mismatch');
    ok = false;
  }

  const lk = lp.key;
  const rk = rp.key;
  if (!lk || !rk || typeof lk !== 'object' || typeof rk !== 'object') {
    reasons.add('missing-observation-key');
    return false;
  }
  if (!Number.isInteger(lk.ordinal) || !Number.isInteger(rk.ordinal) || lk.ordinal !== rk.ordinal) {
    reasons.add('ordinal-mismatch');
    ok = false;
  }
  if (lk.requested !== rk.requested) {
    reasons.add('requested-url-mismatch');
    ok = false;
  }
  if (lk.effective !== rk.effective) {
    reasons.add('effective-url-mismatch');
    ok = false;
  }
  if (lk.platform !== rk.platform) {
    reasons.add('platform-mismatch');
    ok = false;
  }
  if (lk.profile !== rk.profile) {
    reasons.add('profile-mismatch');
    ok = false;
  }
  if (
    lk.width !== rk.width ||
    lk.height !== rk.height ||
    (lv.scaleFactor ?? 1) !== (rv.scaleFactor ?? 1)
  ) {
    reasons.add('viewport-or-dpr-mismatch');
    ok = false;
  }
  if (lk.scheme !== rk.scheme) {
    reasons.add('color-scheme-mismatch');
    ok = false;
  }
  if (lk.motion !== rk.motion) {
    reasons.add('motion-preference-mismatch');
    ok = false;
  }
  if (!Number.isInteger(lk.step) || !Number.isInteger(rk.step) || lk.step !== rk.step) {
    reasons.add('step-mismatch');
    ok = false;
  }
  if (!Number.isInteger(lk.fold) || !Number.isInteger(rk.fold) || lk.fold !== rk.fold) {
    reasons.add('fold-mismatch');
    ok = false;
  }
  if (
    typeof lk.scrollX !== 'number' ||
    !Number.isFinite(lk.scrollX) ||
    typeof rk.scrollX !== 'number' ||
    !Number.isFinite(rk.scrollX) ||
    typeof lk.scrollY !== 'number' ||
    !Number.isFinite(lk.scrollY) ||
    typeof rk.scrollY !== 'number' ||
    !Number.isFinite(rk.scrollY)
  ) {
    reasons.add('invalid-scroll-position');
    ok = false;
  } else if (Math.abs(lk.scrollX - rk.scrollX) > 4 || Math.abs(lk.scrollY - rk.scrollY) > 4) {
    reasons.add('scroll-position-mismatch');
    ok = false;
  }
  if (JSON.stringify(lk.layerPath) !== JSON.stringify(rk.layerPath)) {
    reasons.add('layer-path-mismatch');
    ok = false;
  }

  return ok;
}

function normalizeVerdictLabel(label?: string): string {
  return typeof label === 'string' ? label.trim().replace(/\s+/g, ' ').toLowerCase() : '';
}

type IndexedScopedVerdict = {
  readonly state: ProbeVerdict['state'] | 'ambiguous';
  readonly label?: string;
  readonly labelTruncated?: boolean;
};

function indexViewEvidence(views: readonly DiffableScanView[]) {
  const targets = new Map<string, AtomDecision | null>();
  const probed = new Set<string>();
  const contrastPassed = new Set<string>();
  /** Keyed by `${rule}|scope:${scope}|selector:${selector}` so cross-frame same selectors never collide! */
  const scopedVerdicts = new Map<string, IndexedScopedVerdict>();
  /** Maps `witnessId` -> `scope` for exact cross-frame disambiguation. */
  const witnessScopes = new Map<string, string>();
  /** Tracks all scopes observed per `${rule}|selector:${selector}` when witnessId is absent. */
  const scopesByRuleSelector = new Map<string, Set<string>>();
  const findings = new Map<string, ExtendedLayoutFinding[]>();

  for (const view of views) {
    const { analysis } = view;
    const optical = analysis.coverage?.optical;
    const probes = new Set(
      Array.isArray(optical?.probedOpticalAtomIds) ? optical.probedOpticalAtomIds : [],
    );
    const passed = new Set(
      Array.isArray(optical?.contrastPassedAtomIds) ? optical.contrastPassedAtomIds : [],
    );

    for (const decision of analysis.decisions) {
      const key = semanticTarget(decision);
      targets.set(key, targets.has(key) ? null : decision);
      if (optical?.executed && probes.has(decision.atomId)) {
        probed.add(key);
        if (passed.has(decision.atomId)) {
          contrastPassed.add(key);
        }
      }
    }

    if (Array.isArray(view.probeVerdicts)) {
      for (const verdict of view.probeVerdicts) {
        const rawScope = verdict?.subject?.scope;
        const scope = typeof rawScope === 'string' ? rawScope.trim() : '';
        if (!scope) continue;
        const scopedKey = `${verdict.rule}|scope:${scope}|selector:${verdict.subject.selector}`;
        const normLabel = normalizeVerdictLabel(verdict.subject.label);
        const isTruncated = verdict.subject.labelTruncated === true;
        scopedVerdicts.set(
          scopedKey,
          scopedVerdicts.has(scopedKey)
            ? { state: 'ambiguous' }
            : {
                state: verdict.state,
                ...(normLabel ? { label: normLabel } : {}),
                ...(isTruncated ? { labelTruncated: true } : {}),
              },
        );
        witnessScopes.set(verdict.subject.id, scope);
        const rsKey = `${verdict.rule}|selector:${verdict.subject.selector}`;
        const scopes = scopesByRuleSelector.get(rsKey) ?? new Set<string>();
        scopes.add(scope);
        scopesByRuleSelector.set(rsKey, scopes);
      }
    }

    for (const f of analysis.findings) {
      // Include frame/scope identity in finding key when witness/scope exists so
      // identical selectors in distinct frames never merge or cross-resolve.
      const resolvedScope =
        (f.witnessId ? witnessScopes.get(f.witnessId) : undefined) ??
        (() => {
          const scopes = scopesByRuleSelector.get(`${f.rule}|selector:${f.subject.selector}`);
          return scopes && scopes.size === 1 ? [...scopes][0] : undefined;
        })();
      const key = JSON.stringify([
        f.rule,
        f.axis,
        resolvedScope ?? '',
        semanticTarget(f.subject),
        semanticTarget(f.anchor),
      ]);
      const group = findings.get(key) ?? [];
      group.push(f);
      findings.set(key, group);
    }
  }

  return {
    targets,
    probed,
    contrastPassed,
    scopedVerdicts,
    witnessScopes,
    scopesByRuleSelector,
    findings,
  };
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

function isPixelRule(rule: ExtendedFindingRule, items: readonly ExtendedLayoutFinding[]): boolean {
  const catalogEntry = (RULE_CATALOG as Record<string, { defaultMeasurement?: string }>)[rule];
  if (catalogEntry?.defaultMeasurement === 'pixels') return true;
  if (rule === 'empty-chart-canvas') return true;
  return items.some(
    (item) =>
      Boolean(item.opticalMetrics) ||
      item.evidence?.measurement === 'pixels' ||
      item.evidence?.measurement === 'pixel-estimate',
  );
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

  const previous = indexViews(before);
  const current = indexViews(after);
  const allKeys = [...new Set([...previous.keys(), ...current.keys()])].sort();

  // Pass 1: Evaluate plan-level slot & provenance comparability across ALL slots first.
  // If any slot is missing or duplicated in before/after, the whole plan is incomparable
  // so no other slot can falsely emit `resolved`.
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

  // Pass 2: Diff findings within each slot using strict scoped identity and plan-level comparability
  for (const key of allKeys) {
    const left = previous.get(key) ?? [];
    const right = current.get(key) ?? [];
    const sampleView = right[0] ?? left[0];
    const { url, viewport, layer } = sampleView;
    const slotComparable = planComparable && slotComparableMap.get(key) === true;

    const a = indexViewEvidence(left);
    const b = indexViewEvidence(right);
    const findingKeys = [...new Set([...a.findings.keys(), ...b.findings.keys()])].sort();

    for (const fKey of findingKeys) {
      const old = a.findings.get(fKey) ?? [];
      const next = b.findings.get(fKey) ?? [];
      const f = old[0] ?? next[0];
      const subjectKey = semanticTarget(f.subject);
      const anchorKey = semanticTarget(f.anchor);
      const targets = [subjectKey, anchorKey];

      const ambiguous =
        left.length > 1 ||
        right.length > 1 ||
        old.length > 1 ||
        next.length > 1 ||
        targets.some((t) => a.targets.get(t) === null || b.targets.get(t) === null);

      if (ambiguous) {
        for (const item of old) {
          changes.push({ url, viewport, layer, status: 'ambiguous', before: item });
        }
        for (const item of next) {
          changes.push({ url, viewport, layer, status: 'ambiguous', after: item });
        }
        continue;
      }

      const isExtendedRule = EXTENDED_RULE_SET.has(f.rule);
      const isWitnessBacked = Boolean(f.witnessId);
      const needsPixels = isPixelRule(f.rule, [...old, ...next]);

      // Resolve exact frame/scope for scoped verdict lookup (prevents cross-frame false resolved!)
      const rsKey = `${f.rule}|selector:${f.subject.selector}`;
      const beforeScopes = a.scopesByRuleSelector.get(rsKey);
      const afterScopes = b.scopesByRuleSelector.get(rsKey);
      const targetScope =
        (f.witnessId ? a.witnessScopes.get(f.witnessId) ?? b.witnessScopes.get(f.witnessId) : undefined) ??
        (beforeScopes && beforeScopes.size === 1 ? [...beforeScopes][0] : undefined) ??
        (afterScopes && afterScopes.size === 1 ? [...afterScopes][0] : undefined);

      const beforeVerdict = targetScope
        ? a.scopedVerdicts.get(`${f.rule}|scope:${targetScope}|selector:${f.subject.selector}`)
        : undefined;
      const afterVerdict = targetScope
        ? b.scopedVerdicts.get(`${f.rule}|scope:${targetScope}|selector:${f.subject.selector}`)
        : undefined;

      let verified = slotComparable;
      let unverifiedReason: string | undefined;

      if (!verified) {
        unverifiedReason = [...globalReasons].sort()[0] ?? 'not-comparable';
      } else if (isExtendedRule || isWitnessBacked) {
        // Guard BOTH subject AND anchor against positional selector reuse (e.g. atom-less
        // `a:nth-of-type(1)` "Pay" -> "Cancel" OR `sibling-text-occluded` anchor "photo" -> "cancel").
        const subjectOk = verifyExtendedTargetIdentity(
          f.subject,
          a.targets.get(subjectKey),
          b.targets.get(subjectKey),
        );
        const anchorOk =
          anchorKey === subjectKey ||
          verifyExtendedTargetIdentity(
            f.anchor,
            a.targets.get(anchorKey),
            b.targets.get(anchorKey),
          );

        if (!subjectOk || !anchorOk) {
          verified = false;
          unverifiedReason = 'target-identity-mismatch';
        } else if (old.length > 0 && next.length === 0) {
          const anyLabelTruncated =
            beforeVerdict?.labelTruncated === true || afterVerdict?.labelTruncated === true;
          const beforeVLabel = beforeVerdict?.label ?? '';
          const afterVLabel = afterVerdict?.label ?? '';
          const beforeLabel =
            beforeVLabel ||
            normalizeVerdictLabel(f.subject.label) ||
            normalizeVerdictLabel(a.targets.get(subjectKey)?.label);
          const afterLabel =
            afterVLabel || normalizeVerdictLabel(b.targets.get(subjectKey)?.label);
          const labelMatches =
            !anyLabelTruncated &&
            (beforeVLabel || afterVLabel
              ? Boolean(beforeLabel) && beforeLabel === afterLabel
              : !beforeLabel || !afterLabel || beforeLabel === afterLabel);
          verified =
            Boolean(targetScope) &&
            beforeVerdict?.state === 'failed' &&
            afterVerdict?.state === 'passed' &&
            labelMatches;
          if (!verified) {
            unverifiedReason = !labelMatches
              ? 'target-label-mismatch'
              : 'missing-same-scope-pass-verdict';
          }
        } else if (old.length === 0 && next.length > 0) {
          verified = afterVerdict?.state === 'failed' || afterVerdict === undefined;
        }
      } else {
        const targetsMatch = targets.every((t) => sameTarget(a.targets.get(t), b.targets.get(t)));
        if (!targetsMatch) {
          verified = false;
          unverifiedReason = 'target-identity-mismatch';
        } else if (needsPixels) {
          const contrastFixedByAtom =
            f.rule === 'low-contrast-text' &&
            old.length > 0 &&
            next.length === 0 &&
            a.probed.has(subjectKey) &&
            b.contrastPassed.has(subjectKey);
          const anyLabelTruncated =
            beforeVerdict?.labelTruncated === true || afterVerdict?.labelTruncated === true;
          const beforeVLabel = beforeVerdict?.label ?? '';
          const afterVLabel = afterVerdict?.label ?? '';
          const beforeLabel =
            beforeVLabel ||
            normalizeVerdictLabel(f.subject.label) ||
            normalizeVerdictLabel(a.targets.get(subjectKey)?.label);
          const afterLabel =
            afterVLabel || normalizeVerdictLabel(b.targets.get(subjectKey)?.label);
          const labelMatches =
            !anyLabelTruncated &&
            (beforeVLabel || afterVLabel
              ? Boolean(beforeLabel) && beforeLabel === afterLabel
              : !beforeLabel || !afterLabel || beforeLabel === afterLabel);
          const contrastFixedByVerdict =
            f.rule === 'low-contrast-text' &&
            old.length > 0 &&
            next.length === 0 &&
            Boolean(targetScope) &&
            beforeVerdict?.state === 'failed' &&
            afterVerdict?.state === 'passed' &&
            labelMatches;
          const persistingWithOptical =
            old.length > 0 &&
            next.length > 0 &&
            right[0]?.analysis.coverage?.optical.executed === true;
          const newWithOptical =
            old.length === 0 &&
            next.length > 0 &&
            right[0]?.analysis.coverage?.optical.executed === true;
          verified =
            contrastFixedByAtom ||
            contrastFixedByVerdict ||
            persistingWithOptical ||
            newWithOptical;
          if (!verified) unverifiedReason = 'missing-pixel-pass-evidence';
        }
      }

      const status: DiffChangeStatus = !verified
        ? 'unverified'
        : old.length === 0
          ? 'new'
          : next.length > 0
            ? 'persisting'
            : 'resolved';

      changes.push({
        url,
        viewport,
        layer,
        status,
        before: old[0],
        after: next[0],
        ...(status === 'unverified' && unverifiedReason ? { reason: unverifiedReason } : {}),
      });
    }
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
