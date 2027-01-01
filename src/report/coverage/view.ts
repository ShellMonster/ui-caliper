import { deriveExtractionConfidence } from '../../core/evidence/confidence.js';
import { normalizeReportLang } from '../../core/i18n.js';
import { redactSecretsInText } from '../../core/url-sanitize.js';
import type { ExtractionConfidence, ReportLang } from '../../core/types/base.js';
import type { AnalysisCoverage } from '../../core/types/evidence.js';
import type { OpticalDisabledReason, OpticalOcclusionSkip } from '../../core/types/paint.js';
import type { PageScanResult } from '../../core/types/scan.js';
import {
  coverageDisclaimer,
  normalizeSafeAreaEdge,
  normalizeSafeAreaStatus,
  SAFE_AREA_STATUS_LABELS,
  safeCount,
  safePlatformLabel,
  safeUnitLabel,
  type CoverageSummaryNote,
  type SafeAreaEdgeSummary,
  type ViewCoverageSummary,
} from './format.js';

export interface CoverageView extends Pick<PageScanResult, 'platform' | 'unit'> {
  readonly analysis: Pick<PageScanResult['analysis'], 'coverage' | 'perf'>;
  readonly extractionDiagnosticHint?: string;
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
      optical.disabledReason === 'occlusion-limit-exceeded' ||
      optical.disabledReason === 'occlusion-propagation-budget-exceeded'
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
    const occlusionPropagationRefs =
      disabledReason === 'occlusion-propagation-budget-exceeded' &&
      typeof optical.occlusionPropagationRefs === 'number' &&
      Number.isInteger(optical.occlusionPropagationRefs) &&
      optical.occlusionPropagationRefs > 0
        ? optical.occlusionPropagationRefs
        : undefined;
    const occlusionPropagationBudget =
      disabledReason === 'occlusion-propagation-budget-exceeded' &&
      typeof optical.occlusionPropagationBudget === 'number' &&
      Number.isInteger(optical.occlusionPropagationBudget) &&
      optical.occlusionPropagationBudget > 0
        ? optical.occlusionPropagationBudget
        : undefined;
    const occlusionRatio =
      occlusionCount !== undefined && occlusionLimit !== undefined
        ? `${occlusionCount}/${occlusionLimit}`
        : undefined;
    const propagationRatio =
      occlusionPropagationRefs !== undefined && occlusionPropagationBudget !== undefined
        ? `${occlusionPropagationRefs}/${occlusionPropagationBudget}`
        : undefined;
    const reasonText =
      disabledReason === 'no-screenshot'
        ? en
          ? 'no screenshot'
          : '无截图'
        : disabledReason === 'optical-disabled'
          ? en
            ? 'optical disabled'
            : '已关闭光学检测'
          : disabledReason === 'occlusion-limit-exceeded'
            ? occlusionRatio
              ? en
                ? `occlusion mask limit exceeded (${occlusionRatio})`
                : `遮挡掩码超上限（${occlusionRatio}）`
              : en
                ? 'occlusion mask limit exceeded'
                : '遮挡掩码超上限'
            : disabledReason === 'occlusion-propagation-budget-exceeded'
              ? propagationRatio
                ? en
                  ? `sibling backdrop propagation budget exceeded (${propagationRatio})`
                  : `跨层遮罩传播预算超上限（${propagationRatio}）`
                : en
                  ? 'sibling backdrop propagation budget exceeded'
                  : '跨层遮罩传播预算超上限'
              : en
                ? 'reason unspecified'
                : '原因未知';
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
      ...(occlusionPropagationRefs !== undefined ? { occlusionPropagationRefs } : {}),
      ...(occlusionPropagationBudget !== undefined ? { occlusionPropagationBudget } : {}),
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
    if (skippedOccluded > 0) {
      details.push(en ? `occluded ${skippedOccluded}` : `遮挡跳过 ${skippedOccluded}`);
    }
    if (skippedTruncated > 0) {
      details.push(en ? `truncated ${skippedTruncated}` : `截断跳过 ${skippedTruncated}`);
    }
    if (insufficientEvidence > 0) {
      details.push(
        en ? `insufficient evidence ${insufficientEvidence}` : `证据不足 ${insufficientEvidence}`,
      );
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
      typography: {
        state: 'unknown',
        samplesCollected: null,
        samplesRetained: null,
        truncated: null,
        rolesCovered: [],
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
  const typoCov = cov.typography;
  const typography: ViewCoverageSummary['typography'] = !typoCov
    ? {
        state: 'unknown',
        samplesCollected: null,
        samplesRetained: null,
        truncated: null,
        rolesCovered: [],
        label: en ? 'Unknown (legacy result)' : '未知（旧版结果）',
      }
    : typoCov.state === 'measured'
      ? {
          state: 'measured',
          samplesCollected: safeCount(typoCov.samplesCollected),
          samplesRetained: safeCount(typoCov.samplesRetained),
          truncated: Boolean(typoCov.truncated),
          rolesCovered: Array.isArray(typoCov.rolesCovered) ? typoCov.rolesCovered : [],
          label: en
            ? `Measured (${safeCount(typoCov.samplesRetained)} sample(s)${typoCov.truncated ? ', truncated' : ''})`
            : `已实测（${safeCount(typoCov.samplesRetained)} 个样本${typoCov.truncated ? '，已截断' : ''}）`,
        }
      : {
          state: 'not-run',
          disabledReason: typoCov.disabledReason,
          samplesCollected: safeCount(typoCov.samplesCollected),
          samplesRetained: safeCount(typoCov.samplesRetained),
          truncated: Boolean(typoCov.truncated),
          rolesCovered: [],
          label:
            typoCov.disabledReason === 'no-visible-text'
              ? en
                ? 'Not run (no visible text)'
                : '未执行（无可见文本）'
              : en
                ? 'Not run (missing typography telemetry)'
                : '未执行（缺少字号遥测）',
        };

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
  if (retained === 0 && view.extractionDiagnosticHint) {
    notes.push({
      kind: 'warn',
      text: redactSecretsInText(view.extractionDiagnosticHint, { invalidUrlFallback: 'strip' }),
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
  const domRulesApplicable = cov.geometry?.domRulesApplicable ?? ((view.platform ?? 'web') === 'web');
  if (!spacingExecuted && domRulesApplicable && !domRulesExecuted) {
    notes.push({
      kind: 'warn',
      text: en
        ? 'Spacing and DOM layout rules were not executed; zero findings in those categories does not mean verified.'
        : '间距与 DOM 布局规则未执行；相关规则 0 告警不代表已验证通过。',
    });
  } else {
    if (!spacingExecuted) {
      notes.push({
        kind: 'warn',
        text: en
          ? 'Spacing layout rules were not executed; zero findings in spacing categories does not mean verified.'
          : '间距布局规则未执行；间距类规则 0 告警不代表已验证通过。',
      });
    }
    if (domRulesApplicable && !domRulesExecuted) {
      notes.push({
        kind: 'warn',
        text: en
          ? 'DOM layout rules were not executed; zero findings in DOM categories does not mean verified.'
          : 'DOM 布局规则未执行；DOM 类规则 0 告警不代表已验证通过。',
      });
    }
  }
  if (optical.state === 'not-run') {
    const occlusionRatio =
      optical.disabledReason === 'occlusion-limit-exceeded' &&
      optical.occlusionCount !== undefined &&
      optical.occlusionLimit !== undefined
        ? `${optical.occlusionCount}/${optical.occlusionLimit}`
        : undefined;
    const propagationRatio =
      optical.disabledReason === 'occlusion-propagation-budget-exceeded' &&
      optical.occlusionPropagationRefs !== undefined &&
      optical.occlusionPropagationBudget !== undefined
        ? `${optical.occlusionPropagationRefs}/${optical.occlusionPropagationBudget}`
        : undefined;
    notes.push({
      kind: 'warn',
      text:
        optical.disabledReason === 'occlusion-limit-exceeded'
          ? en
            ? `Pixel optical measurement did not run (occlusion-limit-exceeded${occlusionRatio ? `: ${occlusionRatio}` : ''}); geometry checks were preserved while optical defects remain unverified.`
            : `像素光学检测未执行（遮挡掩码超上限${occlusionRatio ? `：${occlusionRatio}` : ''}）；几何检测已保留，光学缺陷未验证。`
          : optical.disabledReason === 'occlusion-propagation-budget-exceeded'
            ? en
              ? `Pixel optical measurement did not run (occlusion-propagation-budget-exceeded${propagationRatio ? `: ${propagationRatio}` : ''}); geometry checks were preserved while optical defects remain unverified.`
              : `像素光学检测未执行（跨层遮罩传播预算超上限${propagationRatio ? `：${propagationRatio}` : ''}）；几何检测已保留，光学缺陷未验证。`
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
    typography,
    hasLimitations: notes.length > 0,
    notes,
  };
}
