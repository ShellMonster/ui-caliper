/**
 * SSOT for cross-scan view slot grouping, target identity, scoped verdict indexing, and finding diffing.
 */
import { EXTENDED_ONLY_FINDING_RULES, RULE_CATALOG, type FindingRule } from '../core/rule-catalog.js';
import { isCompleteTypographyCoverage } from '../core/typography-roles.js';
import type { ProbeVerdict } from '../core/types/l0/extensions.js';
import type { LayoutFinding } from '../core/types/l0/finding.js';
import type { AtomDecision } from '../core/types/l0/rail.js';
import type { ScanView } from '../core/types/scan.js';
import {
  canonicalJson, extractChangeSlotMeta, hasHealthyImageResolutionProof, isPopoverLayerRule,
  isSingletonViewRule, isSyntheticDomFinding, isTruncatedLabelSuffix, ruleSelectorKey,
  sameSyntheticAtom, scopedVerdictKey, verifyHeadingPairAnchorProof, verifySameColumnGroupProof,
} from './diff-helpers.js';

export type DiffStatus = 'new' | 'persisting' | 'resolved' | 'unverified' | 'ambiguous';

export interface FindingChange {
  readonly status: DiffStatus;
  readonly before?: LayoutFinding;
  readonly after?: LayoutFinding;
  readonly url: string;
  readonly viewport: ScanView['viewport'];
  readonly layer?: ScanView['layer'];
  readonly colorScheme?: 'light' | 'dark';
  readonly foldIndex?: number;
  readonly reason?: string;
}

export interface IndexedScopedVerdict {
  readonly state: ProbeVerdict['state'] | 'ambiguous';
  readonly label?: string;
  readonly labelTruncated?: boolean;
  readonly container?: string;
}

export interface IndexedViewEvidence {
  readonly targets: Map<string, AtomDecision | null>;
  readonly probed: Set<string>;
  readonly contrastPassed: Set<string>;
  readonly scopedVerdicts: Map<string, IndexedScopedVerdict>;
  readonly witnessScopes: Map<string, string>;
  readonly scopesByRuleSelector: Map<string, Set<string>>;
  readonly findings: Map<string, LayoutFinding[]>;
}

const EXTENDED_ONLY_RULE_SET = new Set<string>(EXTENDED_ONLY_FINDING_RULES);
const TYPOGRAPHY_L0_RULE_SET = new Set<string>(['peer-font-size-drift', 'heading-size-inversion', 'text-line-box-cramped']);
const CORE_WITNESS_RULE_SET = new Set<string>([...TYPOGRAPHY_L0_RULE_SET, 'column-control-height-inconsistent']);
const GLOBAL_EXTENSION_CHANNELS = new Set<string>(['dom-walk', 'frames', 'witnesses', 'masks']);
const RULE_EXTENSION_CHANNELS: Readonly<Record<string, readonly string[]>> = {
  'sibling-text-occluded': ['paint', 'coverage-candidates'],
  'empty-chart-canvas': ['chart', 'coverage-candidates'],
  'token-mid-break': ['token', 'coverage-candidates'],
  'sticky-column-mid-clip': ['sticky', 'coverage-candidates'],
  'element-crowded': ['recall', 'coverage-candidates'],
  'low-contrast-text': ['action', 'optical-v2'],
};

function isExtensionChannelTruncatedForFinding(rule: string, views: readonly ScanView[]): boolean {
  if (CORE_WITNESS_RULE_SET.has(rule)) return false;
  const specific = RULE_EXTENSION_CHANNELS[rule];
  for (const v of views) {
    const ext = v.analysis.coverage?.extensions;
    if (!ext?.truncated) continue;
    const channels = ext.truncatedChannels;
    if (!Array.isArray(channels) || channels.length === 0) return true;
    for (const ch of channels) {
      if (GLOBAL_EXTENSION_CHANNELS.has(ch) || (specific && specific.includes(ch))) return true;
    }
  }
  return false;
}

function targetGroupKeyForView(view: ScanView): string {
  const p = view.provenance;
  if (!p?.key) {
    return JSON.stringify([view.url, view.platform ?? 'web', view.viewport.id, view.analysis.viewport.width, view.analysis.viewport.height, view.colorScheme ?? 'no-preference']);
  }
  const k = p.key;
  return JSON.stringify([k.requested || p.urlFingerprint || view.url, k.platform, k.profile, k.width, k.height, k.scheme]);
}

function hasCompleteTypographyCoverage(views: readonly ScanView[]): boolean {
  if (views.length === 0) return false;
  return views.every((v) => isCompleteTypographyCoverage(v.analysis.coverage?.typography));
}

export function semanticTarget(atom: { readonly testId?: string; readonly selector: string }): string {
  return atom.testId ? `test:${atom.testId}` : `selector:${atom.selector}`;
}

export function isStableSelector(atom: { readonly testId?: string; readonly selector: string }): boolean {
  return Boolean(atom.testId?.trim()) || /^#[^\s>+~:]+$/.test(atom.selector);
}

export function normalizeTargetLabel(label?: string): string {
  return typeof label === 'string' ? label.trim().replace(/\s+/g, ' ').toLowerCase() : '';
}

export function sameTarget(before?: AtomDecision | null, after?: AtomDecision | null): boolean {
  if (!before || !after) return false;
  if (isStableSelector(before)) return true;
  if (typeof before.label !== 'string' || typeof after.label !== 'string') return false;
  const normalize = (label: string) => label.trim().replace(/\s+/g, ' ');
  const label = normalize(before.label);
  const afterLabel = normalize(after.label);
  if (isTruncatedLabelSuffix(label) || isTruncatedLabelSuffix(afterLabel)) return false;
  return (
    Boolean(before.kind) &&
    before.kind === after.kind &&
    Boolean(label) &&
    label === afterLabel
  );
}

/**
 * Verifies cross-run identity for an extended/witness finding's subject or anchor.
 * - When decisions exist on either side, requires `sameTarget(before, after)` (matching kind
 *   and non-empty normalized label for any non-ID/non-testId selector).
 * - When atom-less on both sides (no decisions), ONLY a stable `#id` or `testId` selector
 *   can prove the element was not replaced (positional selectors like `a:nth-of-type(1)` fail).
 */
export function verifyExtendedTargetIdentity(
  atom: { readonly testId?: string; readonly selector: string },
  beforeDecision: AtomDecision | null | undefined,
  afterDecision: AtomDecision | null | undefined,
): boolean {
  if (beforeDecision !== undefined || afterDecision !== undefined) {
    return sameTarget(beforeDecision, afterDecision);
  }
  return isStableSelector(atom);
}

/**
 * Canonical provenance pair verifier shared by `diffExtendedScanViews` (MCP `layout_probe_diff`)
 * and `diffScanFindings` (SDK) whenever views carry v2 `provenance`.
 */
export function verifyProvenancePair(
  lv: ScanView,
  rv: ScanView,
  beforeTotalViews: number,
  afterTotalViews: number,
  reasons: Set<string>,
  checkPlannedTotals = true,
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
  const checkEq = (a: unknown, b: unknown, reason: string): void => {
    if (a !== b) {
      reasons.add(reason);
      ok = false;
    }
  };
  if (!Number.isInteger(lp.ordinal) || !Number.isInteger(rp.ordinal) || lp.ordinal !== rp.ordinal) {
    reasons.add('ordinal-mismatch');
    ok = false;
  }
  if (
    !Number.isInteger(lp.planned) ||
    !Number.isInteger(rp.planned) ||
    lp.planned !== rp.planned ||
    (checkPlannedTotals && (lp.planned !== beforeTotalViews || rp.planned !== afterTotalViews))
  ) {
    reasons.add('planned-count-mismatch');
    ok = false;
  }
  checkEq(lp.configurationKey, rp.configurationKey, 'configuration-mismatch');
  checkEq(lp.detectorVersion, rp.detectorVersion, 'detector-version-mismatch');
  checkEq(lp.planKey, rp.planKey, 'plan-key-mismatch');
  checkEq(lp.urlFingerprint, rp.urlFingerprint, 'url-fingerprint-mismatch');
  checkEq(lp.sessionFingerprint, rp.sessionFingerprint, 'session-state-mismatch');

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
  checkEq(lk.requested, rk.requested, 'requested-url-mismatch');
  checkEq(lk.effective, rk.effective, 'effective-url-mismatch');
  checkEq(lk.platform, rk.platform, 'platform-mismatch');
  checkEq(lk.profile, rk.profile, 'profile-mismatch');
  if (
    lk.width !== rk.width ||
    lk.height !== rk.height ||
    (lv.scaleFactor ?? 1) !== (rv.scaleFactor ?? 1)
  ) {
    reasons.add('viewport-or-dpr-mismatch');
    ok = false;
  }
  checkEq(lk.scheme, rk.scheme, 'color-scheme-mismatch');
  checkEq(lk.motion, rk.motion, 'motion-preference-mismatch');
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

/**
 * Canonical view slot key shared by both `diffScanFindings` and `diffExtendedScanViews`.
 * Preserves multi-scheme, multi-fold, URL fingerprint, and layer isolation while
 * supporting native/historical views that omit `provenance`.
 */
export function viewSlotKey(view: ScanView, includeProfileAndLayerPath = false): string {
  const { layer, analysis, provenance } = view;
  return JSON.stringify([
    view.url,
    provenance?.urlFingerprint ?? '',
    view.platform ?? 'web',
    view.unit ?? 'px',
    view.scaleFactor ?? 1,
    analysis.viewport.width,
    analysis.viewport.height,
    includeProfileAndLayerPath ? (provenance?.key?.profile ?? view.viewport.id) : '',
    provenance?.key?.scheme ?? view.colorScheme ?? 'no-preference',
    provenance?.key?.step ?? 0,
    provenance?.key?.fold ?? view.foldIndex ?? 0,
    layer?.kind ?? 'base',
    layer?.label ?? '',
    layer?.anchor?.triggerSelector ?? '',
    includeProfileAndLayerPath ? (provenance?.key?.layerPath ?? [layer?.kind ?? 'base']) : '',
  ]);
}

export function indexViewsBySlot<V extends ScanView>(
  views: readonly V[],
  includeProfileAndLayerPath = false,
): Map<string, V[]> {
  const groups = new Map<string, V[]>();
  for (const view of views) {
    const key = viewSlotKey(view, includeProfileAndLayerPath);
    const list = groups.get(key) ?? [];
    list.push(view);
    groups.set(key, list);
  }
  return groups;
}

export function isPixelRule(
  rule: string,
  items: readonly LayoutFinding[],
): boolean {
  const catalogEntry = RULE_CATALOG[rule as FindingRule];
  if (catalogEntry?.defaultMeasurement === 'pixels') return true;
  return items.some(
    (item) =>
      Boolean(item.opticalMetrics) ||
      item.evidence?.measurement === 'pixels' ||
      item.evidence?.measurement === 'pixel-estimate',
  );
}

export function indexViewEvidence(
  views: readonly ScanView[],
): IndexedViewEvidence {
  const targets = new Map<string, AtomDecision | null>();
  const probed = new Set<string>();
  const contrastPassed = new Set<string>();
  const scopedVerdicts = new Map<string, IndexedScopedVerdict>();
  const witnessScopes = new Map<string, string>();
  const scopesByRuleSelector = new Map<string, Set<string>>();
  const findings = new Map<string, LayoutFinding[]>();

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
        if (passed.has(decision.atomId)) contrastPassed.add(key);
      }
    }

    if (Array.isArray(view.probeVerdicts)) {
      for (const verdict of view.probeVerdicts) {
        const rawScope = verdict?.subject?.scope;
        const scope = typeof rawScope === 'string' ? rawScope.trim() : '';
        if (!scope) continue;
        const scopedKey = scopedVerdictKey(verdict.rule, scope, verdict.subject.selector);
        const normLabel = normalizeTargetLabel(verdict.subject.label);
        const isTruncated = verdict.subject.labelTruncated === true;
        const container =
          typeof verdict.subject.container === 'string' && verdict.subject.container.trim()
            ? verdict.subject.container.trim()
            : undefined;
        // Conservative conflict handling: any duplicate scoped verdict for the same
        // (rule, scope, selector) becomes ambiguous rather than guessing which entry wins.
        scopedVerdicts.set(
          scopedKey,
          scopedVerdicts.has(scopedKey)
            ? { state: 'ambiguous' }
            : {
                state: verdict.state,
                ...(normLabel ? { label: normLabel } : {}),
                ...(isTruncated ? { labelTruncated: true } : {}),
                ...(container ? { container } : {}),
              },
        );
        witnessScopes.set(verdict.subject.id, scope);
        const rsKey = ruleSelectorKey(verdict.rule, verdict.subject.selector);
        const scopes = scopesByRuleSelector.get(rsKey) ?? new Set<string>();
        scopes.add(scope);
        scopesByRuleSelector.set(rsKey, scopes);
      }
    }

    for (const f of analysis.findings) {
      const witnessId = (f as { readonly witnessId?: string }).witnessId;
      const resolvedScope =
        (witnessId ? witnessScopes.get(witnessId) : undefined) ??
        (() => {
          const scopes = scopesByRuleSelector.get(ruleSelectorKey(f.rule, f.subject.selector));
          return scopes && scopes.size === 1 ? [...scopes][0] : undefined;
        })();
      const key = isSingletonViewRule(f.rule)
        ? JSON.stringify([f.rule, f.axis, '', 'singleton:document', 'singleton:viewport'])
        : JSON.stringify([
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

function checkVerdictLabelMatch(
  f: LayoutFinding,
  subjectKey: string,
  beforeVerdict: IndexedScopedVerdict | undefined,
  afterVerdict: IndexedScopedVerdict | undefined,
  a: IndexedViewEvidence,
  b: IndexedViewEvidence,
): boolean {
  const anyLabelTruncated =
    beforeVerdict?.labelTruncated === true ||
    afterVerdict?.labelTruncated === true ||
    isTruncatedLabelSuffix(beforeVerdict?.label) ||
    isTruncatedLabelSuffix(afterVerdict?.label) ||
    isTruncatedLabelSuffix(f.subject.label) ||
    isTruncatedLabelSuffix(a.targets.get(subjectKey)?.label) ||
    isTruncatedLabelSuffix(b.targets.get(subjectKey)?.label);
  if (anyLabelTruncated) return false;
  const beforeVLabel = beforeVerdict?.label ?? '';
  const afterVLabel = afterVerdict?.label ?? '';
  const beforeLabel =
    beforeVLabel ||
    normalizeTargetLabel(f.subject.label) ||
    normalizeTargetLabel(a.targets.get(subjectKey)?.label);
  const afterLabel =
    afterVLabel || normalizeTargetLabel(b.targets.get(subjectKey)?.label);
  return beforeVLabel || afterVLabel
    ? Boolean(beforeLabel) && beforeLabel === afterLabel
    : !beforeLabel || !afterLabel || beforeLabel === afterLabel;
}

export interface PlanComparabilityResult {
  readonly allKeys: readonly string[];
  readonly previous: Map<string, ScanView[]>;
  readonly current: Map<string, ScanView[]>;
  readonly slotComparableMap: Map<string, boolean>;
  readonly planComparable: boolean;
  readonly reasons: readonly string[];
}

export function evaluateViewCoverageSignature(
  view: ScanView,
  side: 'before' | 'after',
  reasons: Set<string>,
): string | undefined {
  const c = view.analysis.coverage;
  if (view.error) { reasons.add(`${side}-view-error`); return undefined; }
  if (view.opticalSkipReason) { reasons.add(`${side}-optical-skipped:${view.opticalSkipReason}`); return undefined; }
  if (view.imageErrors !== undefined) {
    if (!Array.isArray(view.imageErrors)) { reasons.add(`${side}-malformed-image-errors`); return undefined; }
    if (view.imageErrors.length > 0) { reasons.add(`${side}-image-errors`); return undefined; }
  }
  if (view.layerAttempts !== undefined) {
    if (!Array.isArray(view.layerAttempts)) { reasons.add(`${side}-malformed-layer-attempts`); return undefined; }
    if (view.layerAttempts.some((a) => !a || a.status !== 'succeeded')) { reasons.add(`${side}-incomplete-layers`); return undefined; }
  }
  if (view.probeVerdicts !== undefined) {
    if (!Array.isArray(view.probeVerdicts) || view.probeVerdicts.some((v) => !v?.subject || typeof v.subject.scope !== 'string' || !v.subject.scope.trim())) {
      reasons.add(`${side}-malformed-probe-verdicts`);
      return undefined;
    }
  }
  if (!c || typeof c !== 'object') { reasons.add(`${side}-missing-coverage`); return undefined; }
  if (
    !c.atoms || typeof c.atoms !== 'object' || !c.geometry || typeof c.geometry !== 'object' ||
    !c.safeArea || typeof c.safeArea !== 'object' || !c.optical || typeof c.optical !== 'object' ||
    (c.optical.probedOpticalAtomIds !== undefined && !Array.isArray(c.optical.probedOpticalAtomIds)) ||
    (c.optical.contrastPassedAtomIds !== undefined && !Array.isArray(c.optical.contrastPassedAtomIds))
  ) {
    reasons.add(`${side}-malformed-coverage`);
    return undefined;
  }
  if (c.extractionConfidence !== 'normal') { reasons.add(`${side}-extraction-confidence:${c.extractionConfidence}`); return undefined; }
  if (c.geometry.truncated || c.atoms.truncated || c.optical.skippedTruncated || view.analysis.perf.truncation) {
    reasons.add(`${side}-truncated-or-incomplete`);
    return undefined;
  }
  return canonicalJson([view.httpStatus, c.geometry, c.safeArea, c.optical.executed, c.optical.disabledReason]);
}

export function evaluateV2PlanComparability(
  before: readonly ScanView[],
  after: readonly ScanView[],
): PlanComparabilityResult {
  const globalReasons = new Set<string>();
  if (before.length === 0) globalReasons.add('before-report-empty');
  if (after.length === 0) globalReasons.add('after-report-empty');
  if (before.some((v) => !v.provenance) || after.some((v) => !v.provenance)) {
    globalReasons.add('missing-configuration-provenance');
  }

  const previous = indexViewsBySlot(before, true);
  const current = indexViewsBySlot(after, true);
  const allKeys = [...new Set([...previous.keys(), ...current.keys()])].sort();

  const slotComparableMap = new Map<string, boolean>();
  const slotToTargetGroup = new Map<string, string>();
  const failedTargetGroups = new Set<string>();
  let allSlotsMatched = before.length > 0 && after.length > 0;

  for (const key of allKeys) {
    const left = previous.get(key) ?? [];
    const right = current.get(key) ?? [];
    const sample = left[0] ?? right[0];
    const groupKey = sample ? targetGroupKeyForView(sample) : key;
    slotToTargetGroup.set(key, groupKey);

    if (left.length === 0) { globalReasons.add('slot-missing-in-before'); allSlotsMatched = false; }
    if (right.length === 0) { globalReasons.add('slot-missing-in-after'); allSlotsMatched = false; }
    if (left.length > 1) { globalReasons.add('duplicate-slot-in-before'); allSlotsMatched = false; }
    if (right.length > 1) { globalReasons.add('duplicate-slot-in-after'); allSlotsMatched = false; }

    let slotOk = left.length === 1 && right.length === 1;
    if (slotOk) {
      const lv = left[0];
      const rv = right[0];
      const provOk = verifyProvenancePair(lv, rv, before.length, after.length, globalReasons, true);
      const leftCov = evaluateViewCoverageSignature(lv, 'before', globalReasons);
      const rightCov = evaluateViewCoverageSignature(rv, 'after', globalReasons);
      if (!provOk || !leftCov || !rightCov) {
        slotOk = false;
      } else if (leftCov !== rightCov) {
        globalReasons.add('coverage-mismatch');
        slotOk = false;
      }
    }
    if (!slotOk) failedTargetGroups.add(groupKey);
    slotComparableMap.set(key, slotOk);
  }

  for (const key of allKeys) {
    const groupKey = slotToTargetGroup.get(key);
    if (groupKey && failedTargetGroups.has(groupKey)) slotComparableMap.set(key, false);
  }

  const reasons = [...globalReasons].sort();
  return {
    allKeys,
    previous,
    current,
    slotComparableMap,
    planComparable: allSlotsMatched && reasons.length === 0,
    reasons,
  };
}

/**
 * Evaluates all finding transitions within a single matched `(left, right)` view slot.
 */
export function diffSlotFindings(params: {
  readonly left: readonly ScanView[];
  readonly right: readonly ScanView[];
  readonly slotComparable: boolean;
  readonly fallbackReason?: string;
  readonly includeReason: boolean;
  readonly sortFindingKeys?: boolean;
}): FindingChange[] {
  const { left, right, slotComparable, fallbackReason, includeReason, sortFindingKeys } = params;
  const sampleView = right[0] ?? left[0];
  const { url, viewport, layer } = sampleView;
  const slotMeta = extractChangeSlotMeta(sampleView);
  const a = indexViewEvidence(left);
  const b = indexViewEvidence(right);
  const rawKeys = [...new Set([...a.findings.keys(), ...b.findings.keys()])];
  const findingKeys = sortFindingKeys ? rawKeys.sort() : rawKeys;
  const changes: FindingChange[] = [];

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
      for (const item of old) changes.push({ url, viewport, layer, ...slotMeta, status: 'ambiguous', before: item });
      for (const item of next) changes.push({ url, viewport, layer, ...slotMeta, status: 'ambiguous', after: item });
      continue;
    }

    const witnessId = f.witnessId;
    const isWitnessBacked = Boolean(witnessId) || EXTENDED_ONLY_RULE_SET.has(f.rule);
    const needsPixels = isPixelRule(f.rule, [...old, ...next]);

    const rsKey = ruleSelectorKey(f.rule, f.subject.selector);
    const beforeScopes = a.scopesByRuleSelector.get(rsKey);
    const afterScopes = b.scopesByRuleSelector.get(rsKey);
    const targetScope =
      (witnessId ? a.witnessScopes.get(witnessId) ?? b.witnessScopes.get(witnessId) : undefined) ??
      (beforeScopes && beforeScopes.size === 1 ? [...beforeScopes][0] : undefined) ??
      (afterScopes && afterScopes.size === 1 ? [...afterScopes][0] : undefined);

    const beforeVerdict = targetScope
      ? a.scopedVerdicts.get(scopedVerdictKey(f.rule, targetScope, f.subject.selector))
      : undefined;
    const afterVerdict = targetScope
      ? b.scopedVerdicts.get(scopedVerdictKey(f.rule, targetScope, f.subject.selector))
      : undefined;

    let verified = slotComparable;
    let unverifiedReason: string | undefined;

    if (!verified) {
      unverifiedReason = fallbackReason ?? 'not-comparable';
    } else if (isSingletonViewRule(f.rule)) {
      const domOk = right[0]?.analysis.coverage?.geometry.domRulesExecuted === true;
      verified = domOk;
      if (!verified) unverifiedReason = 'dom-rules-not-executed';
    } else if (isPopoverLayerRule(f.rule)) {
      verified = true;
    } else if (isSyntheticDomFinding(f) && !isWitnessBacked) {
      const domOk = right[0]?.analysis.coverage?.geometry.domRulesExecuted === true;
      if (!domOk) {
        verified = false;
        unverifiedReason = 'dom-rules-not-executed';
      } else if (old.length === 0 && next.length > 0) {
        verified = true;
      } else if (old.length > 0 && next.length > 0) {
        const subjOk = sameSyntheticAtom(old[0].subject, next[0].subject);
        const anchOk =
          anchorKey === subjectKey || sameSyntheticAtom(old[0].anchor, next[0].anchor);
        verified = subjOk && anchOk;
        if (!verified) unverifiedReason = 'target-identity-mismatch';
      } else if (f.rule === 'image-aspect-distortion') {
        verified = hasHealthyImageResolutionProof(old[0].subject, right);
        if (!verified) unverifiedReason = 'missing-healthy-image-proof';
      } else {
        verified = false;
        unverifiedReason = 'target-identity-mismatch';
      }
    } else if (isWitnessBacked) {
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
        if (isExtensionChannelTruncatedForFinding(f.rule, [...left, ...right])) {
          verified = false;
          unverifiedReason = 'extension-channel-truncated';
        } else if (
          TYPOGRAPHY_L0_RULE_SET.has(f.rule) &&
          (!hasCompleteTypographyCoverage(left) || !hasCompleteTypographyCoverage(right))
        ) {
          verified = false;
          unverifiedReason = 'missing-typography-telemetry';
        } else {
          const labelMatches = checkVerdictLabelMatch(f, subjectKey, beforeVerdict, afterVerdict, a, b);
          const afterAnchorVerdict = targetScope
            ? b.scopedVerdicts.get(scopedVerdictKey(f.rule, targetScope, f.anchor.selector))
            : undefined;
          const sameGroupOk =
            (f.rule !== 'column-control-height-inconsistent' &&
              (f.rule !== 'peer-font-size-drift' ||
                (!beforeVerdict?.container && !afterVerdict?.container))) ||
            verifySameColumnGroupProof({
              beforeContainer: beforeVerdict?.container,
              afterContainer: afterVerdict?.container,
              afterAnchorContainer: afterAnchorVerdict?.container,
            });
          const pairAnchorProofOk =
            f.rule !== 'heading-size-inversion' ||
            anchorKey === subjectKey ||
            verifyHeadingPairAnchorProof({
              afterVerdict,
              afterAnchorVerdict,
              beforeAnchorLabel: f.anchor.label,
            });
          verified =
            Boolean(targetScope) &&
            beforeVerdict?.state === 'failed' &&
            afterVerdict?.state === 'passed' &&
            labelMatches &&
            sameGroupOk &&
            pairAnchorProofOk;
          if (!verified) {
            unverifiedReason = !labelMatches
              ? 'target-label-mismatch'
              : !sameGroupOk
                ? 'target-group-mismatch'
                : !pairAnchorProofOk
                  ? 'missing-pair-anchor-proof'
                  : 'missing-same-scope-pass-verdict';
          }
        }
      } else if (old.length === 0 && next.length > 0) {
        if (isExtensionChannelTruncatedForFinding(f.rule, left)) {
          verified = false;
          unverifiedReason = 'extension-channel-truncated';
        } else {
          verified = afterVerdict?.state === 'failed' || afterVerdict === undefined;
        }
      }
    } else {
      const targetsMatch = targets.every((t) => sameTarget(a.targets.get(t), b.targets.get(t)));
      if (!targetsMatch) {
        verified = false;
        unverifiedReason = 'target-identity-mismatch';
      } else if (needsPixels) {
        // Atom-backed T0 optical findings require atom-level pixel evidence:
        // - Disappearing `low-contrast-text` requires `a.probed.has(subjectKey)` and
        //   `b.contrastPassed.has(subjectKey)` (atom-less `probeVerdicts` apply only to witness-backed rules).
        // - Persisting/new control pixel findings require `b.probed.has(subjectKey)` regardless of
        //   whether `probedOpticalAtomIds` is `[]` or omitted, so unprobed after-views stay `unverified`.
        const contrastFixedByAtom =
          f.rule === 'low-contrast-text' &&
          old.length > 0 &&
          next.length === 0 &&
          a.probed.has(subjectKey) &&
          b.contrastPassed.has(subjectKey);
        const rightOptical = right[0]?.analysis.coverage?.optical;
        const opticalExecuted = rightOptical?.executed === true;
        const needsAfterProbe = f.subject.kind === 'control';
        const afterProbedSatisfied = !needsAfterProbe || b.probed.has(subjectKey);
        const persistingWithOptical =
          old.length > 0 && next.length > 0 && opticalExecuted && afterProbedSatisfied;
        const newWithOptical =
          old.length === 0 && next.length > 0 && opticalExecuted && afterProbedSatisfied;
        verified = contrastFixedByAtom || persistingWithOptical || newWithOptical;
        if (!verified) unverifiedReason = 'missing-pixel-pass-evidence';
      }
    }

    const status: DiffStatus = !verified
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
      ...slotMeta,
      status,
      before: old[0],
      after: next[0],
      ...(includeReason && status === 'unverified' && unverifiedReason
        ? { reason: unverifiedReason }
        : {}),
    });
  }

  return changes;
}
