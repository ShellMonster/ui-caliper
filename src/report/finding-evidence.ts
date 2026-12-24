import { HIT_BOUNDS_LABELS, hitBoundsKind, resolveFindingRect, resolveHitRect } from '../core/evidence/bounds.js';
import { visibleBounds } from '../core/crops.js';
import {
  EXTENDED_RULE_CATALOG,
  type ExtendedFindingRule,
  type RuleEvidenceMeasurement,
  type RuleLimitationKey,
} from '../core/rule-catalog.js';
import type { CoordUnit, ReportLang } from '../core/types/base.js';
import type { ExtendedLayoutFinding } from '../core/types/l0/extensions.js';
import type { FindingReview, FindingRule, LayoutFinding } from '../core/types/l0/finding.js';
import type { ExtendedScanView, ScanView } from '../core/types/scan.js';
import { formatEvidenceSource } from './coverage/format.js';
import {
  diffSlotFindings,
  evaluateV2PlanComparability,
  indexViewsBySlot,
  type AnyDiffView,
} from './diff-core.js';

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
  const anyProvenance =
    before.some((v) => v.provenance !== undefined) ||
    after.some((v) => v.provenance !== undefined);

  if (anyProvenance) {
    const evalCov = (view: AnyDiffView, side: 'before' | 'after', reasons: Set<string>) => {
      const sig = comparableCoverage(view as ScanView | ExtendedScanView);
      if (!sig) reasons.add(`${side}-non-comparable-coverage`);
      return sig;
    };
    const plan = evaluateV2PlanComparability(before, after, evalCov);
    const changes: FindingChange<ChangeFinding>[] = [];
    for (const key of plan.allKeys) {
      const left = plan.previous.get(key) ?? [];
      const right = plan.current.get(key) ?? [];
      const comparable =
        options.sameConfiguration === true &&
        plan.planComparable &&
        plan.slotComparableMap.get(key) === true;
      changes.push(
        ...diffSlotFindings<ChangeFinding>({
          left,
          right,
          slotComparable: comparable,
          includeReason: false,
        }),
      );
    }
    return changes;
  }

  const previous = indexViewsBySlot(before, false);
  const current = indexViewsBySlot(after, false);
  const changes: FindingChange<ChangeFinding>[] = [];
  for (const key of new Set([...previous.keys(), ...current.keys()])) {
    const left = previous.get(key) ?? [];
    const right = current.get(key) ?? [];
    const coverage = left.length === 1 && comparableCoverage(left[0]);
    const comparable =
      options.sameConfiguration === true &&
      Boolean(coverage) &&
      right.length === 1 &&
      coverage === comparableCoverage(right[0]);
    changes.push(
      ...diffSlotFindings<ChangeFinding>({
        left,
        right,
        slotComparable: comparable,
        includeReason: false,
      }),
    );
  }
  return changes;
}
