import {
  defaultUnitForPlatform,
  formatConfidenceScoreLabel,
} from '../../core/evidence/confidence.js';
import type {
  CoordUnit,
  ExtractionConfidence,
  PlatformKind,
  ReportLang,
} from '../../core/types/base.js';
import type {
  GeometryEvidenceSource,
  SafeAreaEdgeCoverage,
  SafeAreaEvidenceSource,
} from '../../core/types/bounds.js';
import type { OpticalDisabledReason, OpticalOcclusionSkip } from '../../core/types/paint.js';
import type { TypographyDisabledReason } from '../../core/types/typography.js';

export { formatConfidenceScoreLabel };

export type PlatformDisplayLabel = 'Web' | 'iOS' | 'Android' | 'macOS';

export interface CoverageSummaryNote {
  readonly kind: 'info' | 'warn';
  readonly text: string;
}

export interface SafeAreaEdgeSummary {
  readonly edge: 'top' | 'bottom' | 'left' | 'right';
  readonly inset: number;
  readonly source: SafeAreaEvidenceSource;
  readonly confirmed: boolean;
  readonly label: string;
}

export interface ViewCoverageSummary {
  readonly lang: ReportLang;
  readonly platformLabel: PlatformDisplayLabel;
  readonly unit: CoordUnit;
  readonly available: boolean;
  readonly completeCoverageClaimed: false;
  readonly extractionConfidence: ExtractionConfidence | 'unknown';
  readonly disclaimer: string;
  readonly atoms: {
    readonly collected: number | null;
    readonly retained: number | null;
    readonly truncated: number | null;
    readonly label: string;
  };
  readonly bounds: {
    readonly withVisualRect: number | null;
    readonly withHitRect: number | null;
    readonly withVisibleRect: number | null;
    readonly label: string;
  };
  readonly geometry: {
    readonly railsExecuted: boolean | null;
    readonly spacingExecuted: boolean | null;
    readonly domRulesExecuted: boolean | null;
    readonly mobileRulesApplicable: boolean | null;
    readonly truncated: boolean | null;
    readonly label: string;
  };
  readonly safeArea: {
    readonly applicable: boolean | null;
    readonly status:
      | 'measured'
      | 'configured'
      | 'inferred-default'
      | 'mixed'
      | 'not-applicable'
      | 'unknown';
    readonly hasInferredRisk: boolean;
    readonly label: string;
    readonly edges: readonly SafeAreaEdgeSummary[];
  };
  readonly optical: {
    readonly state: 'measured' | 'not-run' | 'unknown';
    readonly executed: boolean | null;
    readonly disabledReason?: OpticalDisabledReason;
    readonly occlusionCount?: number;
    readonly occlusionLimit?: number;
    readonly occlusionPropagationRefs?: number;
    readonly occlusionPropagationBudget?: number;
    readonly eligible: number | null;
    readonly evaluable: number | null;
    readonly evaluated: number | null;
    readonly skippedOccluded: number | null;
    readonly skippedTruncated: number | null;
    readonly insufficientEvidence: number | null;
    readonly occludedAtoms: readonly OpticalOcclusionSkip[];
    readonly label: string;
  };
  readonly typography?: {
    readonly state: 'measured' | 'not-run' | 'unknown';
    readonly disabledReason?: TypographyDisabledReason;
    readonly samplesCollected: number | null;
    readonly samplesRetained: number | null;
    readonly truncated: boolean | null;
    readonly rolesCovered: readonly string[];
    readonly label: string;
  };
  readonly hasLimitations: boolean;
  readonly notes: readonly CoverageSummaryNote[];
}

export interface ReportCoverageSummary {
  readonly lang: ReportLang;
  readonly totalViews: number;
  readonly viewsWithCoverage: number;
  readonly viewsWithoutCoverage: number;
  readonly completeCoverageClaimed: false;
  readonly disclaimer: string;
  readonly atomsCollected: number | null;
  readonly atomsRetained: number | null;
  readonly atomsTruncated: number | null;
  readonly truncatedViews: number;
  readonly opticalExecutedViews: number;
  readonly opticalNotRunViews: number;
  readonly opticalUnknownViews: number;
  readonly opticalEvaluated: number | null;
  readonly opticalEvaluable: number | null;
  readonly opticalSkippedOccluded: number | null;
  readonly opticalSkippedTruncated: number | null;
  readonly inferredSafeAreaViews: number;
  readonly lowCoverageViews: number;
  readonly unscorableViews: number;
  readonly summaryLine: string;
}

export const SAFE_AREA_STATUS_LABELS = {
  measured: { zh: '实测设备安全区', en: 'Measured device insets' },
  configured: { zh: '显式配置安全区', en: 'Explicitly configured' },
  'inferred-default': { zh: '平台默认推断（未实测）', en: 'Inferred platform default (unmeasured)' },
  mixed: { zh: '混合来源', en: 'Mixed sources' },
  'not-applicable': { zh: '不适用', en: 'Not applicable' },
  unknown: { zh: '未知', en: 'Unknown' },
} as const;

export const EVIDENCE_SOURCE_LABELS = {
  'dom-layout': { zh: 'DOM 布局边界', en: 'DOM layout bounds' },
  'dom-paint': { zh: 'DOM 绘制边界', en: 'DOM paint bounds' },
  'accessibility-tree': { zh: '无障碍树', en: 'Accessibility tree' },
  'native-view': { zh: '原生视图', en: 'Native view' },
  'window-insets': { zh: '系统窗口安全区实测', en: 'Measured window insets' },
  'pixel-refined': { zh: '像素精修边界', en: 'Pixel-refined bounds' },
  'explicit-config': { zh: '显式配置', en: 'Explicit config' },
  'heuristic-default': { zh: '平台默认推断', en: 'Heuristic default' },
} satisfies Record<GeometryEvidenceSource | SafeAreaEvidenceSource, Record<ReportLang, string>>;

const EDGE_LABELS = {
  top: { zh: '顶边', en: 'top' },
  bottom: { zh: '底边', en: 'bottom' },
  left: { zh: '左边', en: 'left' },
  right: { zh: '右边', en: 'right' },
} as const;

const SAFE_AREA_SOURCES: ReadonlySet<SafeAreaEvidenceSource> = new Set([
  'explicit-config',
  'window-insets',
  'accessibility-tree',
  'heuristic-default',
]);

export function safePlatformLabel(platform: unknown): PlatformDisplayLabel {
  if (platform === 'ios') return 'iOS';
  if (platform === 'android') return 'Android';
  if (platform === 'macos') return 'macOS';
  return 'Web';
}

export function safeUnitLabel(unit: unknown, platform?: unknown): CoordUnit {
  if (unit === 'px' || unit === 'pt' || unit === 'dp') return unit;
  const plat: PlatformKind =
    platform === 'ios' || platform === 'android' || platform === 'macos' ? platform : 'web';
  return defaultUnitForPlatform(plat);
}

export function formatEvidenceSource(source: unknown, lang: ReportLang): string | undefined {
  if (typeof source !== 'string' || !Object.hasOwn(EVIDENCE_SOURCE_LABELS, source)) {
    return undefined;
  }
  return EVIDENCE_SOURCE_LABELS[source as keyof typeof EVIDENCE_SOURCE_LABELS][lang];
}

export function coverageDisclaimer(lang: ReportLang): string {
  return lang === 'en'
    ? 'Runtime coverage reflects executed checks only and does not claim complete defect coverage or accuracy.'
    : '运行时覆盖率仅反映已执行检测，不宣称完整缺陷覆盖或准确率。';
}

export function safeCount(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.floor(value) : 0;
}

export function safeInset(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
    ? Math.round(value * 100) / 100
    : 0;
}

export function normalizeSafeAreaStatus(
  status: unknown,
): ViewCoverageSummary['safeArea']['status'] {
  if (
    status === 'measured' ||
    status === 'configured' ||
    status === 'inferred-default' ||
    status === 'mixed' ||
    status === 'not-applicable'
  ) {
    return status;
  }
  return 'unknown';
}

export function normalizeSafeAreaEdge(
  edge: 'top' | 'bottom' | 'left' | 'right',
  raw: SafeAreaEdgeCoverage | undefined,
  unit: CoordUnit,
  lang: ReportLang,
): SafeAreaEdgeSummary | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const source: SafeAreaEvidenceSource =
    typeof raw.source === 'string' && SAFE_AREA_SOURCES.has(raw.source as SafeAreaEvidenceSource)
      ? (raw.source as SafeAreaEvidenceSource)
      : 'heuristic-default';
  const inset = safeInset(raw.inset);
  const confirmed = raw.confirmed === true && source !== 'heuristic-default';
  const sourceLabel = EVIDENCE_SOURCE_LABELS[source][lang];
  const stateLabel = confirmed
    ? lang === 'en'
      ? 'confirmed'
      : '已确认'
    : lang === 'en'
      ? 'inferred'
      : '推断默认';
  return {
    edge,
    inset,
    source,
    confirmed,
    label: `${EDGE_LABELS[edge][lang]} ${inset}${unit} (${sourceLabel} · ${stateLabel})`,
  };
}
