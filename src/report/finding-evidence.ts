import { visibleBounds } from '../core/crops.js';
import type { CoordUnit, FindingReview, LayoutFinding, PageScanResult, ReportLang } from '../core/types.js';
import { formatEvidenceSource } from './coverage-summary.js';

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
  'inferred-safe-area': {
    zh: '安全区阈值来自平台默认推断，未实测设备安全区',
    en: 'Safe-area threshold inferred from platform default, not measured from device insets',
  },
};

export interface FindingEvidence {
  readonly measurement: keyof typeof measurements;
  readonly limitations: readonly (keyof typeof limitations)[];
}

export type ReportFinding = Omit<LayoutFinding, 'deltaPx'> & {
  readonly deltaPx: number | null;
  readonly evidence: FindingEvidence;
  readonly reviewStatus: 'unreviewed' | 'reviewed';
};

/** Project a scan occurrence without changing the analyzer's numeric contract or ranking. */
export function toReportFinding(f: LayoutFinding, view: PageScanResult): ReportFinding {
  const { review, rule, spacingMetrics } = f;
  if (review !== undefined && (
    !review || typeof review.outcome !== 'string' || !Object.hasOwn(outcomes, review.outcome) ||
    typeof review.source !== 'string' || !review.source.trim()
  )) {
    throw new TypeError('Finding review requires a known outcome and a non-empty source');
  }

  const gaps: (keyof typeof limitations)[] = [];
  if (!visibleBounds(f.subject.rect, view.analysis.viewport)) gaps.push('offscreen-subject');
  else if (!view.screenshotPath && !f.cropScreenshotPath) gaps.push('no-saved-screenshot');

  // Other optical findings can share this same metrics object. Only contact uses the row gap.
  const contact = rule === 'icon-text-contact';
  const rowGap = contact ? f.opticalMetrics?.iconTextRowGap : undefined;
  const contactGap = typeof rowGap === 'number' && Number.isFinite(rowGap) ? rowGap : null;
  const estimatedOverlap = contactGap !== null && contactGap < 0;
  const unknownFocus = rule === 'focus-ring-clipped' && !Number.isFinite(spacingMetrics?.measuredPx);
  const unknownClearance = unknownFocus || (contact && contactGap === null);
  if (rule === 'focus-ring-clipped') gaps.push('static-focus');
  if (estimatedOverlap) gaps.push('unverified-icon-overlap');
  if (unknownClearance) gaps.push('unknown-clearance');
  if (rule === 'content-clipped-or-overflow' && !f.opticalMetrics) gaps.push('unverified-clipping');
  if (
    spacingMetrics?.isInferred === true ||
    (rule === 'safe-area-violation' && spacingMetrics?.evidenceSource === 'heuristic-default')
  ) {
    gaps.push('inferred-safe-area');
  }

  // Image aspect ratios come from dimensions. Surface luminance comes from pixels
  // but is stored as a spacing annotation, without text ink metrics.
  const pixels = !!f.opticalMetrics ||
    (rule === 'surface-boundary-invisible' && Number.isFinite(spacingMetrics?.measuredPx));
  const pixelMeasurement = estimatedOverlap ? 'pixel-estimate' : 'pixels';
  const missingDetails = unknownClearance || (!pixels && f.axis === 'optical' && rule !== 'image-aspect-distortion');
  // The focus sentinel survives omission of the entire spacing annotation.
  // Missing measurement details alone do not invalidate other deltas.
  const focusPlaceholder = unknownFocus && f.deltaPx === 0;
  return {
    ...f,
    deltaPx: contact ? contactGap : focusPlaceholder ? null : f.deltaPx,
    evidence: { measurement: missingDetails ? 'none' : pixels ? pixelMeasurement : 'geometry', limitations: gaps },
    reviewStatus: review ? 'reviewed' : 'unreviewed',
  };
}

/** Shared compact JSON projection for CLI and both MCP scan tools. */
export function summarizeFinding(finding: LayoutFinding, view: PageScanResult) {
  const { id, rule, severity, deltaPx, crossRegion, message, subject, anchor, opticalMetrics,
    spacingMetrics, cropScreenshotPath, evidence, reviewStatus, review } = toReportFinding(finding, view);
  return {
    id, rule, severity, deltaPx, crossRegion, message,
    subjectSelector: subject.selector, anchorSelector: anchor.selector,
    opticalMetrics, spacingMetrics, cropScreenshotPath, evidence, reviewStatus, review,
  };
}

export function describeFinding(f: ReportFinding, lang: ReportLang, unit: CoordUnit) {
  const { evidence, review, deltaPx } = f;
  const basis = [measurements[evidence.measurement][lang]];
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
  // Some historical deltaPx values are ratios or counts, not lengths.
  let suffix: string = unit;
  if (f.rule === 'low-contrast-text') suffix = '';
  if (f.rule === 'surface-boundary-invisible') suffix = ' (ΔL × 100)';
  if (f.rule === 'control-unexpected-wrap') {
    suffix = lang === 'zh' ? ' 行' : deltaPx === 1 || deltaPx === -1 ? ' line' : ' lines';
  }
  if (f.rule === 'image-aspect-distortion') suffix = '%';
  const delta = deltaPx === null ||
    (f.rule === 'image-aspect-distortion' && deltaPx === 0 && f.spacingMetrics?.measuredPx === 0)
    ? '—'
    : `${deltaPx > 0 ? '+' : ''}${deltaPx}${suffix}`;
  return { basis: basis.join(' · '), assessment, delta };
}
