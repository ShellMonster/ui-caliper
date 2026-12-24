import { HIT_BOUNDS_LABELS, hitBoundsKind, resolveFindingRect, resolveHitRect } from '../core/evidence/bounds.js';
import { visibleBounds } from '../core/crops.js';
import {
  ADDED_FINDING_RULES_083,
  EXTENDED_RULE_CATALOG,
  type ExtendedFindingRule,
  type RuleEvidenceMeasurement,
  type RuleLimitationKey,
} from '../core/rule-catalog.js';
import type { CoordUnit, ReportLang } from '../core/types/base.js';
import type { ExtendedLayoutFinding } from '../core/types/l0/extensions.js';
import type { FindingReview, FindingRule, LayoutFinding } from '../core/types/l0/finding.js';
import type { AtomDecision } from '../core/types/l0/rail.js';
import type { ExtendedScanView, ScanView } from '../core/types/scan.js';
import { formatEvidenceSource } from './coverage/format.js';

const ADDED_RULE_SET = new Set<string>(ADDED_FINDING_RULES_083);

const outcomes = {
  'confirmed-defect': { zh: '真实缺陷', en: 'Confirmed defect' },
  'design-tradeoff': { zh: '设计取舍', en: 'Design tradeoff' },
  'false-positive': { zh: '误报', en: 'False positive' },
  'capture-error': { zh: '采集错误', en: 'Capture error' },
  'insufficient-evidence': { zh: '证据不足', en: 'Insufficient evidence' },
} satisfies Record<FindingReview['outcome'], Record<ReportLang, string>>;

const measurements = {
  geometry: { zh: '几何实测', en: 'Geometry measured' },
  pixels: { zh: '像素实测', en: 'Pixels measured' },
  'pixel-estimate': { zh: '单帧像素估计', en: 'Single-frame pixel estimate' },
  none: { zh: '缺少实测明细', en: 'Measurement details unavailable' },
};

const limitations = {
  'offscreen-subject': {
    zh: '主体位于视口外，无法通过本次截图核实该告警。',
    en: 'Subject outside the viewport. The screenshot cannot confirm this finding.',
  },
  'no-saved-screenshot': { zh: '未保存对应截图', en: 'No screenshot saved for this finding' },
  'static-focus': { zh: '静态风险，未验证聚焦效果', en: 'Static risk, focus rendering unverified' },
  'unknown-clearance': { zh: '净距未知', en: 'Clearance unknown' },
  'unverified-icon-overlap': {
    zh: '单帧无法还原被遮挡的墨迹，图文实际重叠深度未知',
    en: 'A single frame cannot reveal hidden ink. The actual icon and text overlap depth is unknown.',
  },
  'unverified-clipping': { zh: '溢出量不能证明可见内容被裁切', en: 'Overflow alone does not prove visible clipping' },
  'layout-rect-fallback': HIT_BOUNDS_LABELS.layout,
  'inferred-safe-area': {
    zh: '安全区阈值来自平台默认推断。估算安全区，请结合真机实测 inset 复核',
    en: 'Safe-area threshold inferred from platform default. Verify the estimated safe area against actual device insets.',
  },
};

export interface FindingEvidence {
  readonly measurement: RuleEvidenceMeasurement;
  readonly limitations: readonly RuleLimitationKey[];
}

export type ReportFinding<R extends FindingRule | ExtendedFindingRule = FindingRule> = Omit<
  LayoutFinding,
  'rule' | 'deltaPx' | 'evidence'
> & {
  readonly rule: R;
  readonly deltaPx: number | null;
  readonly evidence: FindingEvidence;
  readonly reviewStatus: 'unreviewed' | 'reviewed';
};

export function formatSpacingMeasuredUnit(
  rule: FindingRule | ExtendedFindingRule,
  unit: CoordUnit,
): string {
  const descriptor = EXTENDED_RULE_CATALOG[rule as ExtendedFindingRule];
  return descriptor?.spacingMeasuredUnitKind === 'area-unit' ? `${unit}²` : unit;
}

export function formatFindingDelta(
  f: Pick<ReportFinding, 'deltaPx' | 'spacingMetrics'> & { readonly rule: FindingRule | ExtendedFindingRule },
  lang: ReportLang,
  unit: CoordUnit,
): string {
  const { deltaPx } = f;
  if (
    deltaPx === null ||
    (f.rule === 'image-aspect-distortion' && deltaPx === 0 && f.spacingMetrics?.measuredPx === 0)
  ) {
    return '—';
  }
  const deltaKind = EXTENDED_RULE_CATALOG[f.rule as ExtendedFindingRule]?.deltaKind ?? 'unit';
  if (deltaKind === 'ratio') {
    const pct = Math.round(deltaPx * 10_000) / 100;
    return `${pct > 0 ? '+' : ''}${pct}%`;
  }
  let suffix: string = unit;
  if (deltaKind === 'area-unit') suffix = `${unit}²`;
  else if (deltaKind === 'contrast-ratio') suffix = '';
  else if (deltaKind === 'surface-luminance') suffix = ' (ΔL × 100)';
  else if (deltaKind === 'line-count') {
    suffix = lang === 'zh' ? ' 行' : deltaPx === 1 || deltaPx === -1 ? ' line' : ' lines';
  } else if (deltaKind === 'aspect-ratio') {
    suffix = '%';
  }
  return `${deltaPx > 0 ? '+' : ''}${deltaPx}${suffix}`;
}

/** Project a scan occurrence without changing the analyzer's numeric contract or ranking. */
export function toReportFinding<F extends LayoutFinding | ExtendedLayoutFinding = LayoutFinding>(
  f: F,
  view: ScanView | ExtendedScanView,
): ReportFinding<F['rule']> {
  const { review, rule, spacingMetrics } = f;
  if (review !== undefined && (
    !review || typeof review.outcome !== 'string' || !Object.hasOwn(outcomes, review.outcome) ||
    typeof review.source !== 'string' || !review.source.trim()
  )) {
    throw new TypeError('Finding review requires a known outcome and a non-empty source');
  }

  const descriptor = EXTENDED_RULE_CATALOG[rule as ExtendedFindingRule];
  const gaps: RuleLimitationKey[] = [];
  const pushGap = (gap: RuleLimitationKey) => {
    if (!gaps.includes(gap)) gaps.push(gap);
  };
  if (!visibleBounds(resolveFindingRect(rule, f.subject), view.analysis.viewport)) pushGap('offscreen-subject');
  else if (!view.screenshotPath && !f.cropScreenshotPath) pushGap('no-saved-screenshot');

  // Other optical findings can share this same metrics object. Only contact uses the row gap.
  const contact = rule === 'icon-text-contact';
  const rowGap = contact ? f.opticalMetrics?.iconTextRowGap : undefined;
  const contactGap = typeof rowGap === 'number' && Number.isFinite(rowGap) ? rowGap : null;
  const estimatedOverlap = contactGap !== null && contactGap < 0;
  const unknownFocus = rule === 'focus-ring-clipped' && !Number.isFinite(spacingMetrics?.measuredPx);
  const unknownClearance = unknownFocus || (contact && contactGap === null);

  if (f.evidence?.limitations) {
    for (const lim of f.evidence.limitations) pushGap(lim);
  } else if (descriptor) {
    for (const lim of descriptor.defaultLimitations) {
      // Pixel-verified optical wall-clip findings do not carry geometric unverified-clipping caveats.
      if (lim === 'unverified-clipping' && f.opticalMetrics) continue;
      pushGap(lim);
    }
  }
  if (estimatedOverlap) pushGap('unverified-icon-overlap');
  if (unknownClearance) pushGap('unknown-clearance');
  const hitKind = rule === 'touch-target-too-small' ? hitBoundsKind(resolveHitRect(f.subject)) : undefined;
  if (hitKind === 'layout') pushGap('layout-rect-fallback');
  if (rule === 'safe-area-violation' &&
      (spacingMetrics?.isInferred === true || spacingMetrics?.evidenceSource === 'heuristic-default')) {
    pushGap('inferred-safe-area');
  }

  // Image aspect ratios come from dimensions. Surface luminance comes from pixels
  // but is stored as a spacing annotation, without text ink metrics.
  const pixels =
    !!f.opticalMetrics ||
    (rule === 'surface-boundary-invisible' && Number.isFinite(spacingMetrics?.measuredPx)) ||
    ((rule as string) === 'empty-chart-canvas' && f.evidence?.measurement === 'pixels');
  const pixelMeasurement: RuleEvidenceMeasurement = estimatedOverlap ? 'pixel-estimate' : 'pixels';
  const missingDetails = hitKind === 'estimated' || unknownClearance ||
    (!pixels && f.axis === 'optical' && rule !== 'image-aspect-distortion');
  const measurement: RuleEvidenceMeasurement = missingDetails
    ? 'none'
    : f.evidence?.measurement ?? (pixels ? pixelMeasurement : descriptor?.defaultMeasurement === 'pixels' ? 'none' : 'geometry');
  // The focus sentinel survives omission of the entire spacing annotation.
  // Missing measurement details alone do not invalidate other deltas.
  const focusPlaceholder = unknownFocus && f.deltaPx === 0;
  return {
    ...(f as LayoutFinding),
    rule: f.rule as F['rule'],
    deltaPx: contact ? contactGap : focusPlaceholder ? null : f.deltaPx,
    evidence: { measurement, limitations: gaps },
    reviewStatus: review ? 'reviewed' : 'unreviewed',
  };
}

/** Shared compact JSON projection for CLI and both MCP scan tools. */
export function summarizeFinding(
  finding: LayoutFinding | ExtendedLayoutFinding,
  view: ScanView | ExtendedScanView,
) {
  const { id, rule, severity, deltaPx, crossRegion, message, subject, anchor, opticalMetrics,
    spacingMetrics, cropScreenshotPath, evidence, reviewStatus, review } = toReportFinding(finding, view);
  return {
    id, rule, severity, deltaPx, crossRegion, message,
    axis: finding.axis, deltaKind: EXTENDED_RULE_CATALOG[rule as ExtendedFindingRule]?.deltaKind,
    testId: subject.testId, anchorTestId: anchor.testId, subjectRect: resolveFindingRect(rule, subject),
    subjectSelector: subject.selector, anchorSelector: anchor.selector,
    opticalMetrics, spacingMetrics, cropScreenshotPath, evidence, reviewStatus, review,
  };
}

export function describeFinding<R extends FindingRule | ExtendedFindingRule = FindingRule>(
  f: ReportFinding<R>,
  lang: ReportLang,
  unit: CoordUnit,
) {
  const { evidence, review } = f;
  const basis = [measurements[evidence.measurement][lang]];
  if (f.rule === 'touch-target-too-small' && f.subject.hitRect) {
    basis.push(HIT_BOUNDS_LABELS[hitBoundsKind(resolveHitRect(f.subject))][lang]);
  }
  const sourceLabel = formatEvidenceSource(f.spacingMetrics?.evidenceSource, lang);
  if (sourceLabel) {
    basis.push(lang === 'en' ? `Source: ${sourceLabel}` : `证据来源：${sourceLabel}`);
  }
  if (f.rule === 'icon-text-contact' && evidence.measurement !== 'none') {
    const label = lang === 'en' ? 'Same-row icon and text gap' : '图文同行净距';
    basis.push(`${label} ${f.opticalMetrics?.iconTextRowGap}${unit}`);
  }
  for (const key of evidence.limitations) basis.push(limitations[key][lang]);
  const assessment = review
    ? `${lang === 'en' ? 'Human review' : '人工复核'} · ${outcomes[review.outcome][lang]} · ${review.source}`
    : lang === 'en' ? 'Needs human review' : '待人工复核';
  const delta = formatFindingDelta(f, lang, unit);
  return { basis: basis.join(' · '), assessment, delta };
}

export interface ScanDiffOptions {
  /** The caller must confirm equal detector settings. Historical views omit this information. */
  readonly sameConfiguration: boolean;
}

export interface FindingChange<
  F extends LayoutFinding | ExtendedLayoutFinding = LayoutFinding,
> {
  readonly status: 'new' | 'persisting' | 'resolved' | 'unverified' | 'ambiguous';
  readonly before?: F;
  readonly after?: F;
  readonly url: string;
  readonly viewport: ScanView['viewport'];
  readonly layer?: ScanView['layer'];
}

function semanticTarget(atom: { testId?: string; selector: string }): string {
  return atom.testId ? `test:${atom.testId}` : `selector:${atom.selector}`;
}

function isStableIdOrTestId(atom: { readonly testId?: string; readonly selector: string }): boolean {
  return Boolean(atom.testId?.trim()) || /^#[^\s>+~:]+$/.test(atom.selector);
}

function normalizeTargetLabel(label?: string): string {
  return typeof label === 'string' ? label.trim().replace(/\s+/g, ' ').toLowerCase() : '';
}

function sameTarget(before?: AtomDecision | null, after?: AtomDecision | null): boolean {
  if (!before || !after) return false;
  // A selector path can be reused by a different control after insertion or reordering.
  if (isStableIdOrTestId(before)) return true;
  const normalize = (label: string) => label?.trim().replace(/\s+/g, ' ');
  const label = normalize(before.label);
  return !!before.kind && before.kind === after.kind && !!label && label === normalize(after.label);
}

function sameExtendedTarget(
  atom: { readonly testId?: string; readonly selector: string },
  before?: AtomDecision | null,
  after?: AtomDecision | null,
): boolean {
  if (before || after) return sameTarget(before, after);
  return isStableIdOrTestId(atom);
}

type IndexedVerdict = {
  readonly state: 'passed' | 'failed' | 'unverified' | 'ambiguous';
  readonly label?: string;
  readonly labelTruncated?: boolean;
};

function indexViews(views: readonly (ScanView | ExtendedScanView)[]) {
  const groups = new Map<string, (ScanView | ExtendedScanView)[]>();
  for (const view of views) {
    const { layer, analysis, provenance } = view;
    const key = JSON.stringify([
      view.url,
      provenance?.urlFingerprint ?? '',
      view.platform ?? 'web',
      view.unit,
      view.scaleFactor,
      analysis.viewport.width,
      analysis.viewport.height,
      provenance?.key?.scheme ?? view.colorScheme ?? 'no-preference',
      provenance?.key?.fold ?? view.foldIndex ?? 0,
      layer?.kind ?? 'base',
      layer?.label,
      layer?.anchor?.triggerSelector,
    ]);
    const group = groups.get(key) ?? [];
    group.push(view);
    groups.set(key, group);
  }
  return groups;
}

function indexFindings(views: readonly (ScanView | ExtendedScanView)[]) {
  // A missing key is unverified, a repeated key is ambiguous.
  const targets = new Map<string, AtomDecision | null>();
  const probed = new Set<string>();
  const contrastPassed = new Set<string>();
  const findings = new Map<string, LayoutFinding[]>();
  const scopedVerdicts = new Map<string, IndexedVerdict>();
  const witnessScopes = new Map<string, string>();
  const scopesByRuleSelector = new Map<string, Set<string>>();

  for (const view of views) {
    const { analysis } = view;
    const optical = analysis.coverage?.optical;
    const probes = new Set(optical?.probedOpticalAtomIds);
    const passed = new Set(optical?.contrastPassedAtomIds);
    for (const decision of analysis.decisions) {
      const key = semanticTarget(decision);
      targets.set(key, targets.has(key) ? null : decision);
      if (optical?.executed && probes.has(decision.atomId)) {
        probed.add(key);
        if (passed.has(decision.atomId)) contrastPassed.add(key);
      }
    }
    for (const v of view.probeVerdicts ?? []) {
      witnessScopes.set(v.subject.id, v.subject.scope);
      const rsKey = `${v.rule}|selector:${v.subject.selector}`;
      let scopes = scopesByRuleSelector.get(rsKey);
      if (!scopes) {
        scopes = new Set();
        scopesByRuleSelector.set(rsKey, scopes);
      }
      scopes.add(v.subject.scope);
      const svKey = `${v.rule}|scope:${v.subject.scope}|selector:${v.subject.selector}`;
      const normLabel = normalizeTargetLabel(v.subject.label);
      const isTruncated = v.subject.labelTruncated === true;
      const prev = scopedVerdicts.get(svKey);
      if (prev) {
        const labelConflict = Boolean(prev.label && normLabel && prev.label !== normLabel);
        scopedVerdicts.set(
          svKey,
          prev.state !== v.state || labelConflict
            ? { state: 'ambiguous' }
            : {
                state: prev.state,
                label: prev.label || normLabel || undefined,
                ...(prev.labelTruncated || isTruncated ? { labelTruncated: true } : {}),
              },
        );
      } else {
        scopedVerdicts.set(svKey, {
          state: v.state,
          ...(normLabel ? { label: normLabel } : {}),
          ...(isTruncated ? { labelTruncated: true } : {}),
        });
      }
    }
    for (const f of analysis.findings) {
      const key = JSON.stringify([f.rule, f.axis, semanticTarget(f.subject), semanticTarget(f.anchor)]);
      const group = findings.get(key) ?? [];
      group.push(f as LayoutFinding);
      findings.set(key, group);
    }
  }
  return { targets, findings, probed, contrastPassed, scopedVerdicts, witnessScopes, scopesByRuleSelector };
}

function comparableCoverage(view: ScanView | ExtendedScanView) {
  const c = view.analysis.coverage;
  if (!c || view.error || view.opticalSkipReason || view.imageErrors?.length ||
      view.layerAttempts?.some(a => a.status !== 'succeeded') ||
      c.extractionConfidence !== 'normal' || c.geometry.truncated || c.atoms.truncated ||
      c.optical.skippedOccluded || c.optical.skippedTruncated || c.optical.insufficientEvidence ||
      view.analysis.perf.truncation) return undefined;
  return JSON.stringify([
    view.httpStatus,
    c.geometry,
    c.safeArea,
    c.optical.executed,
    c.optical.disabledReason,
    view.provenance?.detectorVersion,
    view.provenance?.configurationKey,
    view.provenance?.urlFingerprint,
    view.provenance?.sessionFingerprint,
  ]);
}

/** Compare full scans, retaining original reviews. Occurrence IDs and layer ordinals are run-local. */
export function diffScanFindings<
  B extends ScanView | ExtendedScanView = ScanView,
  A extends ScanView | ExtendedScanView = B,
>(
  before: readonly B[],
  after: readonly A[],
  options: ScanDiffOptions,
): FindingChange<B['analysis']['findings'][number] | A['analysis']['findings'][number]>[] {
  type ChangeFinding = B['analysis']['findings'][number] | A['analysis']['findings'][number];
  const previous = indexViews(before);
  const current = indexViews(after);
  const changes: FindingChange<ChangeFinding>[] = [];
  for (const key of new Set([...previous.keys(), ...current.keys()])) {
    const left = previous.get(key) ?? [];
    const right = current.get(key) ?? [];
    const { url, viewport, layer } = right[0] ?? left[0];
    const a = indexFindings(left);
    const b = indexFindings(right);
    const coverage = left.length === 1 && comparableCoverage(left[0]);
    const comparable = options.sameConfiguration === true && coverage && right.length === 1 &&
      coverage === comparableCoverage(right[0]);
    for (const id of new Set([...a.findings.keys(), ...b.findings.keys()])) {
      const old = a.findings.get(id) ?? [];
      const next = b.findings.get(id) ?? [];
      const f = old[0] ?? next[0];
      const targets = [semanticTarget(f.subject), semanticTarget(f.anchor)];
      const ambiguous = left.length > 1 || right.length > 1 || old.length > 1 || next.length > 1 ||
        targets.some(t => a.targets.get(t) === null || b.targets.get(t) === null);
      if (ambiguous) {
        for (const before of old) changes.push({ url, viewport, layer, status: 'ambiguous', before });
        for (const after of next) changes.push({ url, viewport, layer, status: 'ambiguous', after });
        continue;
      }
      const witnessId = (f as { readonly witnessId?: string }).witnessId;
      const isWitnessBacked = Boolean(witnessId) || ADDED_RULE_SET.has(f.rule);
      if (isWitnessBacked) {
        const subjectOk = sameExtendedTarget(f.subject, a.targets.get(targets[0]), b.targets.get(targets[0]));
        const anchorOk =
          targets[1] === targets[0] ||
          sameExtendedTarget(f.anchor, a.targets.get(targets[1]), b.targets.get(targets[1]));
        const rsKey = `${f.rule}|selector:${f.subject.selector}`;
        const beforeScopes = a.scopesByRuleSelector.get(rsKey);
        const afterScopes = b.scopesByRuleSelector.get(rsKey);
        const scope =
          (witnessId ? a.witnessScopes.get(witnessId) ?? b.witnessScopes.get(witnessId) : undefined) ??
          (beforeScopes && beforeScopes.size === 1 ? [...beforeScopes][0] : undefined) ??
          (afterScopes && afterScopes.size === 1 ? [...afterScopes][0] : undefined);
        const beforeVerdict = scope ? a.scopedVerdicts.get(`${f.rule}|scope:${scope}|selector:${f.subject.selector}`) : undefined;
        const afterVerdict = scope ? b.scopedVerdicts.get(`${f.rule}|scope:${scope}|selector:${f.subject.selector}`) : undefined;

        let verified = Boolean(comparable) && subjectOk && anchorOk;
        if (verified && old.length > 0 && next.length === 0) {
          const anyLabelTruncated =
            beforeVerdict?.labelTruncated === true || afterVerdict?.labelTruncated === true;
          const beforeVLabel = beforeVerdict?.label ?? '';
          const afterVLabel = afterVerdict?.label ?? '';
          const beforeLabel =
            beforeVLabel ||
            normalizeTargetLabel(f.subject.label) ||
            normalizeTargetLabel(a.targets.get(targets[0])?.label);
          const afterLabel =
            afterVLabel || normalizeTargetLabel(b.targets.get(targets[0])?.label);
          const labelMatches =
            !anyLabelTruncated &&
            (beforeVLabel || afterVLabel
              ? Boolean(beforeLabel) && beforeLabel === afterLabel
              : !beforeLabel || !afterLabel || beforeLabel === afterLabel);
          verified =
            Boolean(scope) &&
            beforeVerdict?.state === 'failed' &&
            afterVerdict?.state === 'passed' &&
            labelMatches;
        } else if (verified && old.length === 0 && next.length > 0) {
          verified = afterVerdict?.state === 'failed' || afterVerdict === undefined;
        }
        const status = !verified ? 'unverified' : !old.length ? 'new' : next.length ? 'persisting' : 'resolved';
        changes.push({ url, viewport, layer, status, before: old[0], after: next[0] });
        continue;
      }

      // Match each run's local probe IDs through its own decisions. A visibility
      // probe alone cannot distinguish passing contrast from an exempt control.
      const contrastFixed = f.rule === 'low-contrast-text' && old.length && !next.length &&
        a.probed.has(targets[0]) && b.contrastPassed.has(targets[0]);
      const needsPixels = EXTENDED_RULE_CATALOG[f.rule as ExtendedFindingRule]?.defaultMeasurement === 'pixels' ||
        [...old, ...next].some(item => item.opticalMetrics || item.evidence?.measurement === 'pixels' ||
          item.evidence?.measurement === 'pixel-estimate');
      const verified = comparable && targets.every(t => sameTarget(a.targets.get(t), b.targets.get(t))) &&
        (!needsPixels || contrastFixed || (old.length && next.length && right[0].analysis.coverage?.optical.executed));
      const status = !verified ? 'unverified' : !old.length ? 'new' : next.length ? 'persisting' : 'resolved';
      changes.push({ url, viewport, layer, status, before: old[0], after: next[0] });
    }
  }
  return changes;
}
