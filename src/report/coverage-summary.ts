import {
  defaultUnitForPlatform,
  deriveExtractionConfidence,
  formatConfidenceScoreLabel,
} from '../core/evidence/confidence.js';
import { normalizeReportLang } from '../core/i18n.js';
import type { CoordUnit, ExtractionConfidence, PlatformKind, ReportLang } from '../core/types/base.js';
import type { GeometryEvidenceSource, SafeAreaEdgeCoverage, SafeAreaEvidenceSource } from '../core/types/bounds.js';
import type { AnalysisCoverage } from '../core/types/evidence.js';
import type { OpticalDisabledReason, OpticalOcclusionSkip } from '../core/types/paint.js';
import type { PageScanResult } from '../core/types/scan.js';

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
    readonly eligible: number | null;
    readonly evaluable: number | null;
    readonly evaluated: number | null;
    readonly skippedOccluded: number | null;
    readonly skippedTruncated: number | null;
    readonly insufficientEvidence: number | null;
    readonly occludedAtoms: readonly OpticalOcclusionSkip[];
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

const SAFE_AREA_STATUS_LABELS = {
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

function safeCount(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.floor(value) : 0;
}

function safeInset(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
    ? Math.round(value * 100) / 100
    : 0;
}

function normalizeSafeAreaStatus(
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

function normalizeSafeAreaEdge(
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
    ? lang === 'en' ? 'confirmed' : '已确认'
    : lang === 'en' ? 'inferred' : '推断默认';
  return {
    edge,
    inset,
    source,
    confirmed,
    label: `${EDGE_LABELS[edge][lang]} ${inset}${unit} (${sourceLabel} · ${stateLabel})`,
  };
}

function summarizeOptical(
  optical: AnalysisCoverage['optical'],
  lang: ReportLang,
): ViewCoverageSummary['optical'] {
  const en = lang === 'en';
  const eligible = safeCount(optical.eligible);

  if (optical.executed !== true) {
    const disabledReason: OpticalDisabledReason | undefined =
      optical.disabledReason === 'no-screenshot' ||
      optical.disabledReason === 'optical-disabled' ||
      optical.disabledReason === 'occlusion-limit-exceeded'
        ? optical.disabledReason
        : undefined;
    const occlusionCount =
      disabledReason === 'occlusion-limit-exceeded' &&
      typeof optical.occlusionCount === 'number' &&
      Number.isInteger(optical.occlusionCount) &&
      optical.occlusionCount > 0
        ? optical.occlusionCount
        : undefined;
    const occlusionLimit =
      disabledReason === 'occlusion-limit-exceeded' &&
      typeof optical.occlusionLimit === 'number' &&
      Number.isInteger(optical.occlusionLimit) &&
      optical.occlusionLimit > 0
        ? optical.occlusionLimit
        : undefined;
    const occlusionRatio =
      occlusionCount !== undefined && occlusionLimit !== undefined
        ? `${occlusionCount}/${occlusionLimit}`
        : undefined;
    const reasonText =
      disabledReason === 'no-screenshot'
        ? en ? 'no screenshot' : '无截图'
        : disabledReason === 'optical-disabled'
          ? en ? 'optical disabled' : '已关闭光学检测'
          : disabledReason === 'occlusion-limit-exceeded'
            ? occlusionRatio
              ? en
                ? `occlusion mask limit exceeded (${occlusionRatio})`
                : `遮挡掩码超上限（${occlusionRatio}）`
              : en
                ? 'occlusion mask limit exceeded'
                : '遮挡掩码超上限'
            : en ? 'reason unspecified' : '原因未知';
    const eligibleSuffix =
      eligible > 0 ? (en ? ` · ${eligible} eligible` : ` · 候选 ${eligible}`) : '';
    const label = en
      ? `Not run (${reasonText})${eligibleSuffix}`
      : `未执行（${reasonText}）${eligibleSuffix}`;
    return {
      state: 'not-run',
      executed: false,
      ...(disabledReason ? { disabledReason } : {}),
      ...(occlusionCount !== undefined ? { occlusionCount } : {}),
      ...(occlusionLimit !== undefined ? { occlusionLimit } : {}),
      eligible,
      evaluable: null,
      evaluated: null,
      skippedOccluded: null,
      skippedTruncated: null,
      insufficientEvidence: null,
      occludedAtoms: [],
      label,
    };
  }

  const skippedOccluded = safeCount(optical.skippedOccluded);
  const occludedAtoms: OpticalOcclusionSkip[] = Array.isArray(optical.occludedAtoms)
    ? optical.occludedAtoms.map((item) => ({
        atomId: String(item?.atomId ?? ''),
        label: String(item?.label ?? ''),
        reason: item?.reason === 'occluded-full' ? 'occluded-full' : 'occluded-partial',
        occludedRatio:
          typeof item?.occludedRatio === 'number' && Number.isFinite(item.occludedRatio)
            ? Math.max(0, Math.min(1, Math.round(item.occludedRatio * 10000) / 10000))
            : 0,
      }))
    : [];

  const evaluable = safeCount(optical.evaluable);
  const evaluated = safeCount(optical.evaluated);
  const skippedTruncated = safeCount(optical.skippedTruncated);
  const insufficientEvidence = safeCount(optical.insufficientEvidence);

  let label: string;
  if (eligible === 0) {
    label = en ? 'Executed · 0 eligible controls' : '已执行 · 0 个光学候选控件';
  } else {
    const details: string[] = [en ? `eligible ${eligible}` : `候选 ${eligible}`];
    if (skippedOccluded > 0) details.push(en ? `occluded ${skippedOccluded}` : `遮挡跳过 ${skippedOccluded}`);
    if (skippedTruncated > 0) details.push(en ? `truncated ${skippedTruncated}` : `截断跳过 ${skippedTruncated}`);
    if (insufficientEvidence > 0) {
      details.push(en ? `insufficient evidence ${insufficientEvidence}` : `证据不足 ${insufficientEvidence}`);
    }
    label = en
      ? `Executed · ${evaluated}/${evaluable} measured (${details.join(', ')})`
      : `已执行 · 实测 ${evaluated}/${evaluable}（${details.join('，')}）`;
  }

  return {
    state: 'measured',
    executed: true,
    eligible,
    evaluable,
    evaluated,
    skippedOccluded,
    skippedTruncated,
    insufficientEvidence,
    occludedAtoms,
    label,
  };
}

interface CoverageView extends Pick<PageScanResult, 'platform' | 'unit'> {
  readonly analysis: Pick<PageScanResult['analysis'], 'coverage' | 'perf'>;
}

export function summarizeViewCoverage(
  view: CoverageView,
  rawLang?: ReportLang,
): ViewCoverageSummary {
  const lang = normalizeReportLang(rawLang);
  const en = lang === 'en';
  const platformLabel = safePlatformLabel(view.platform);
  const unit = safeUnitLabel(view.unit, view.platform);
  const disclaimer = coverageDisclaimer(lang);
  const cov = view.analysis.coverage;

  if (!cov) {
    return {
      lang,
      platformLabel,
      unit,
      available: false,
      completeCoverageClaimed: false,
      extractionConfidence: 'unknown',
      disclaimer,
      atoms: {
        collected: null,
        retained: null,
        truncated: null,
        label: en ? 'Unknown (legacy result without coverage)' : '未知（旧版结果未提供覆盖率）',
      },
      bounds: {
        withVisualRect: null,
        withHitRect: null,
        withVisibleRect: null,
        label: en ? 'Unknown' : '未知',
      },
      geometry: {
        railsExecuted: null,
        spacingExecuted: null,
        domRulesExecuted: null,
        mobileRulesApplicable: null,
        truncated: null,
        label: en ? 'Execution metadata unavailable' : '执行状态未知',
      },
      safeArea: {
        applicable: null,
        status: 'unknown',
        hasInferredRisk: false,
        label: en ? 'Unknown (legacy result)' : '未知（旧版结果）',
        edges: [],
      },
      optical: {
        state: 'unknown',
        executed: null,
        eligible: null,
        evaluable: null,
        evaluated: null,
        skippedOccluded: null,
        skippedTruncated: null,
        insufficientEvidence: null,
        occludedAtoms: [],
        label: en ? 'Unknown (legacy result)' : '未知（旧版结果）',
      },
      hasLimitations: true,
      notes: [
        {
          kind: 'info',
          text: en
            ? 'Legacy scan result has no runtime coverage metadata; unrecorded checks are unknown rather than zero.'
            : '该旧版扫描结果未包含运行时覆盖率字段；未记录项为未知，不代表零问题或零元素。',
        },
      ],
    };
  }

  const collected = safeCount(cov.atoms?.collected);
  const retained = safeCount(cov.atoms?.retained);
  const truncated = safeCount(cov.atoms?.truncated);
  const domNodesVisited = safeCount(view.analysis.perf?.domNodesVisited);
  const extractionConfidence: ExtractionConfidence =
    cov.extractionConfidence === 'unscorable' ||
    cov.extractionConfidence === 'low-coverage' ||
    cov.extractionConfidence === 'normal'
      ? cov.extractionConfidence
      : deriveExtractionConfidence(retained, domNodesVisited);
  const atomsLabel = en
    ? `${retained}/${collected} retained${truncated > 0 ? ` (${truncated} truncated)` : ''}`
    : `保留 ${retained}/${collected}${truncated > 0 ? `（截断 ${truncated}）` : ''}`;

  const withVisualRect = safeCount(cov.bounds?.withVisualRect);
  const withHitRect = safeCount(cov.bounds?.withHitRect);
  const withVisibleRect = safeCount(cov.bounds?.withVisibleRect);
  const boundsLabel = en
    ? `visualRect ${withVisualRect}, hitRect ${withHitRect}, visibleRect ${withVisibleRect}`
    : `视觉框 ${withVisualRect}，热区框 ${withHitRect}，可见框 ${withVisibleRect}`;

  const railsExecuted = Boolean(cov.geometry?.railsExecuted);
  const spacingExecuted = Boolean(cov.geometry?.spacingExecuted);
  const domRulesExecuted = Boolean(cov.geometry?.domRulesExecuted);
  const mobileRulesApplicable = Boolean(cov.geometry?.mobileRulesApplicable);
  const geometryTruncated = Boolean(cov.geometry?.truncated) || truncated > 0;

  const geoParts: string[] = [
    en
      ? `rails ${railsExecuted ? 'executed' : 'not run'}`
      : `导轨 ${railsExecuted ? '已执行' : '未执行'}`,
    en
      ? `spacing ${spacingExecuted ? 'executed' : 'not run'}`
      : `间距 ${spacingExecuted ? '已执行' : '未执行'}`,
    en
      ? `DOM rules ${domRulesExecuted ? 'executed' : 'not run'}`
      : `DOM 规则 ${domRulesExecuted ? '已执行' : '未执行'}`,
    en
      ? `mobile rules ${mobileRulesApplicable ? 'applicable' : 'N/A'}`
      : `移动端规则 ${mobileRulesApplicable ? '适用' : '不适用'}`,
  ];
  if (geometryTruncated) {
    geoParts.push(en ? 'truncated' : '已截断');
  }

  const safeAreaApplicable = Boolean(cov.safeArea?.applicable);
  const safeAreaStatus = normalizeSafeAreaStatus(cov.safeArea?.status);
  const edges: SafeAreaEdgeSummary[] = [];
  for (const edge of ['top', 'bottom', 'left', 'right'] as const) {
    const normalized = normalizeSafeAreaEdge(edge, cov.safeArea?.[edge], unit, lang);
    if (normalized) edges.push(normalized);
  }
  const hasInferredRisk =
    safeAreaStatus === 'inferred-default' ||
    edges.some((edge) => !edge.confirmed || edge.source === 'heuristic-default');
  const safeAreaStatusText = SAFE_AREA_STATUS_LABELS[safeAreaStatus][lang];
  const safeAreaLabel =
    edges.length > 0
      ? `${safeAreaStatusText}${hasInferredRisk && safeAreaStatus === 'mixed' ? (en ? ' (contains inferred edge)' : '（含推断默认边）') : ''} · ${edges.map((e) => e.label).join(' | ')}`
      : safeAreaStatusText;

  const optical = summarizeOptical(cov.optical, lang);

  const notes: CoverageSummaryNote[] = [];
  if (extractionConfidence === 'unscorable') {
    notes.push({
      kind: 'warn',
      text: en
        ? `Unscorable view: 0 atoms retained from ${domNodesVisited} visited DOM nodes; layout score is not meaningful.`
        : `视图不可评分：遍历 ${domNodesVisited} 个 DOM 节点但仅保留 0 个原子，布局评分无实际意义。`,
    });
  } else if (extractionConfidence === 'low-coverage') {
    notes.push({
      kind: 'warn',
      text: en
        ? `Low extraction coverage (${retained} atom(s) retained); layout score is low-confidence.`
        : `提取覆盖率偏低（仅保留 ${retained} 个原子），布局评分仅供参考。`,
    });
  }
  if (truncated > 0 || geometryTruncated) {
    const trunc = view.analysis.perf.truncation;
    const extraParts: string[] = [];
    if (trunc?.atoms) {
      extraParts.push(
        en
          ? `atoms ${trunc.atoms.retained}/${trunc.atoms.total} (limit ${trunc.atoms.limit})`
          : `元素 ${trunc.atoms.retained}/${trunc.atoms.total}（上限 ${trunc.atoms.limit}）`,
      );
    }
    if (trunc?.candidates) {
      extraParts.push(
        en
          ? `${trunc.candidates.truncatedQueries} truncated candidate queries`
          : `候选查询截断 ${trunc.candidates.truncatedQueries} 次`,
      );
    }
    if (trunc?.findings) {
      extraParts.push(
        en
          ? `findings ${trunc.findings.retained}/${trunc.findings.attempted} (limit ${trunc.findings.limit})`
          : `告警 ${trunc.findings.retained}/${trunc.findings.attempted}（上限 ${trunc.findings.limit}）`,
      );
    }
    notes.push({
      kind: 'warn',
      text: en
        ? `Capture or analysis was truncated${extraParts.length > 0 ? ` (${extraParts.join('; ')})` : ''}; omitted items were not checked.`
        : `采集或分析触发了上限截断${extraParts.length > 0 ? `（${extraParts.join('；')}）` : ''}；被截断项未参与检测。`,
    });
  }
  if (!spacingExecuted) {
    notes.push({
      kind: 'warn',
      text: en
        ? 'Spacing and DOM layout rules were not executed; zero findings in those categories does not mean verified.'
        : '间距与 DOM 布局规则未执行；相关规则 0 告警不代表已验证通过。',
    });
  }
  if (optical.state === 'not-run') {
    const occlusionRatio =
      optical.disabledReason === 'occlusion-limit-exceeded' &&
      optical.occlusionCount !== undefined &&
      optical.occlusionLimit !== undefined
        ? `${optical.occlusionCount}/${optical.occlusionLimit}`
        : undefined;
    notes.push({
      kind: 'warn',
      text:
        optical.disabledReason === 'occlusion-limit-exceeded'
          ? en
            ? `Pixel optical measurement did not run (occlusion-limit-exceeded${occlusionRatio ? `: ${occlusionRatio}` : ''}); geometry checks were preserved while optical defects remain unverified.`
            : `像素光学检测未执行（遮挡掩码超上限${occlusionRatio ? `：${occlusionRatio}` : ''}）；几何检测已保留，光学缺陷未验证。`
          : en
            ? `Pixel optical measurement did not run (${optical.disabledReason ?? 'unspecified'}); optical defects remain unverified.`
            : `像素光学检测未执行（${optical.disabledReason === 'no-screenshot' ? '无截图' : optical.disabledReason === 'optical-disabled' ? '已关闭' : '原因未知'}）；光学缺陷未验证。`,
    });
  } else {
    if ((optical.skippedOccluded ?? 0) > 0) {
      notes.push({
        kind: 'warn',
        text: en
          ? `${optical.skippedOccluded} optical-eligible control(s) were occluded by foreground overlays and excluded from pixel measurement.`
          : `${optical.skippedOccluded} 个光学候选控件被前景浮层遮挡，已跳过像素光学测量。`,
      });
    }
    if ((optical.skippedTruncated ?? 0) > 0) {
      notes.push({
        kind: 'warn',
        text: en
          ? `${optical.skippedTruncated} optical-eligible control(s) were skipped due to the optical check cap.`
          : `${optical.skippedTruncated} 个光学候选控件因超出光学检测上限被截断跳过。`,
      });
    }
    if ((optical.insufficientEvidence ?? 0) > 0) {
      notes.push({
        kind: 'info',
        text: en
          ? `${optical.insufficientEvidence} evaluable control(s) had insufficient pixel evidence for optical centering.`
          : `${optical.insufficientEvidence} 个可评估控件因像素证据不足未能完成光学居中判定。`,
      });
    }
  }
  if (hasInferredRisk) {
    notes.push({
      kind: 'warn',
      text: en
        ? 'Safe-area checks relied on heuristic platform default insets rather than measured device insets.'
        : '安全区检测依赖启发式平台默认推断值而非设备实测安全区，存在推断风险。',
    });
  }

  return {
    lang,
    platformLabel,
    unit,
    available: true,
    completeCoverageClaimed: false,
    extractionConfidence,
    disclaimer,
    atoms: {
      collected,
      retained,
      truncated,
      label: atomsLabel,
    },
    bounds: {
      withVisualRect,
      withHitRect,
      withVisibleRect,
      label: boundsLabel,
    },
    geometry: {
      railsExecuted,
      spacingExecuted,
      domRulesExecuted,
      mobileRulesApplicable,
      truncated: geometryTruncated,
      label: geoParts.join(' · '),
    },
    safeArea: {
      applicable: safeAreaApplicable,
      status: safeAreaStatus,
      hasInferredRisk,
      label: safeAreaLabel,
      edges,
    },
    optical,
    hasLimitations: notes.length > 0,
    notes,
  };
}

export function summarizeReportCoverage(
  results: readonly CoverageView[],
  rawLang?: ReportLang,
): ReportCoverageSummary {
  const lang = normalizeReportLang(rawLang);
  const en = lang === 'en';
  const disclaimer = coverageDisclaimer(lang);
  const viewSummaries = results.map((res) => summarizeViewCoverage(res, lang));

  let viewsWithCoverage = 0;
  let viewsWithoutCoverage = 0;
  let atomsCollected = 0;
  let atomsRetained = 0;
  let atomsTruncated = 0;
  let truncatedViews = 0;
  let opticalExecutedViews = 0;
  let opticalNotRunViews = 0;
  let opticalUnknownViews = 0;
  let opticalEvaluated = 0;
  let opticalEvaluable = 0;
  let opticalSkippedOccluded = 0;
  let opticalSkippedTruncated = 0;
  let inferredSafeAreaViews = 0;
  let lowCoverageViews = 0;
  let unscorableViews = 0;

  for (const summary of viewSummaries) {
    if (!summary.available) {
      viewsWithoutCoverage++;
      opticalUnknownViews++;
      continue;
    }
    viewsWithCoverage++;
    if (summary.extractionConfidence === 'unscorable') unscorableViews++;
    else if (summary.extractionConfidence === 'low-coverage') lowCoverageViews++;
    atomsCollected += summary.atoms.collected ?? 0;
    atomsRetained += summary.atoms.retained ?? 0;
    atomsTruncated += summary.atoms.truncated ?? 0;
    if ((summary.atoms.truncated ?? 0) > 0 || summary.geometry.truncated) {
      truncatedViews++;
    }
    if (summary.safeArea.hasInferredRisk) {
      inferredSafeAreaViews++;
    }
    if (summary.optical.state === 'measured') {
      opticalExecutedViews++;
      opticalEvaluated += summary.optical.evaluated ?? 0;
      opticalEvaluable += summary.optical.evaluable ?? 0;
      opticalSkippedOccluded += summary.optical.skippedOccluded ?? 0;
      opticalSkippedTruncated += summary.optical.skippedTruncated ?? 0;
    } else if (summary.optical.state === 'not-run') {
      opticalNotRunViews++;
    } else {
      opticalUnknownViews++;
    }
  }

  if (viewsWithCoverage === 0) {
    return {
      lang,
      totalViews: results.length,
      viewsWithCoverage: 0,
      viewsWithoutCoverage,
      completeCoverageClaimed: false,
      disclaimer,
      atomsCollected: null,
      atomsRetained: null,
      atomsTruncated: null,
      truncatedViews: 0,
      opticalExecutedViews: 0,
      opticalNotRunViews: 0,
      opticalUnknownViews,
      opticalEvaluated: null,
      opticalEvaluable: null,
      opticalSkippedOccluded: null,
      opticalSkippedTruncated: null,
      inferredSafeAreaViews: 0,
      lowCoverageViews: 0,
      unscorableViews: 0,
      summaryLine: en
        ? results.length === 0
          ? 'Runtime coverage: no views scanned.'
          : `Runtime coverage: unavailable (${viewsWithoutCoverage} legacy view(s) without coverage metadata).`
        : results.length === 0
          ? '运行时覆盖率：未扫描任何视图。'
          : `运行时覆盖率：未知（${viewsWithoutCoverage} 个旧版视图未提供覆盖率数据）。`,
    };
  }

  const parts: string[] = [];
  if (viewsWithoutCoverage > 0) {
    parts.push(
      en
        ? `Coverage metadata: ${viewsWithCoverage}/${results.length} views (${viewsWithoutCoverage} unknown)`
        : `覆盖率视图：${viewsWithCoverage}/${results.length}（${viewsWithoutCoverage} 个未知）`,
    );
  }
  parts.push(
    en
      ? `Atoms retained: ${atomsRetained}/${atomsCollected}${atomsTruncated > 0 ? ` (${atomsTruncated} truncated)` : ''}`
      : `保留元素：${atomsRetained}/${atomsCollected}${atomsTruncated > 0 ? `（截断 ${atomsTruncated}）` : ''}`,
  );
  if (opticalExecutedViews > 0) {
    const optExtras: string[] = [];
    if (opticalNotRunViews > 0) optExtras.push(en ? `${opticalNotRunViews} view(s) not run` : `${opticalNotRunViews} 个视图未执行`);
    if (opticalSkippedOccluded > 0) optExtras.push(en ? `${opticalSkippedOccluded} occluded` : `遮挡跳过 ${opticalSkippedOccluded}`);
    if (opticalSkippedTruncated > 0) optExtras.push(en ? `${opticalSkippedTruncated} truncated` : `截断跳过 ${opticalSkippedTruncated}`);
    parts.push(
      en
        ? `Optical measured: ${opticalEvaluated}/${opticalEvaluable}${optExtras.length > 0 ? ` (${optExtras.join(', ')})` : ''}`
        : `光学实测：${opticalEvaluated}/${opticalEvaluable}${optExtras.length > 0 ? `（${optExtras.join('，')}）` : ''}`,
    );
  } else {
    parts.push(
      en
        ? `Optical: not run on ${opticalNotRunViews} view(s)`
        : `光学检测：${opticalNotRunViews} 个视图未执行`,
    );
  }
  if (inferredSafeAreaViews > 0) {
    parts.push(
      en
        ? `Inferred safe-area risk: ${inferredSafeAreaViews} view(s)`
        : `安全区默认推断风险：${inferredSafeAreaViews} 个视图`,
    );
  }
  if (unscorableViews > 0 || lowCoverageViews > 0) {
    const covParts: string[] = [];
    if (unscorableViews > 0) covParts.push(en ? `${unscorableViews} unscorable` : `${unscorableViews} 个不可评分`);
    if (lowCoverageViews > 0) covParts.push(en ? `${lowCoverageViews} low-coverage` : `${lowCoverageViews} 个低覆盖`);
    parts.push(
      en
        ? `Extraction confidence: ${covParts.join(', ')}`
        : `提取覆盖度：${covParts.join('，')}`,
    );
  }

  return {
    lang,
    totalViews: results.length,
    viewsWithCoverage,
    viewsWithoutCoverage,
    completeCoverageClaimed: false,
    disclaimer,
    atomsCollected,
    atomsRetained,
    atomsTruncated,
    truncatedViews,
    opticalExecutedViews,
    opticalNotRunViews,
    opticalUnknownViews,
    opticalEvaluated: opticalExecutedViews > 0 ? opticalEvaluated : null,
    opticalEvaluable: opticalExecutedViews > 0 ? opticalEvaluable : null,
    opticalSkippedOccluded: opticalExecutedViews > 0 ? opticalSkippedOccluded : null,
    opticalSkippedTruncated: opticalExecutedViews > 0 ? opticalSkippedTruncated : null,
    inferredSafeAreaViews,
    lowCoverageViews,
    unscorableViews,
    summaryLine: parts.join(' · '),
  };
}
