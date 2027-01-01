import { normalizeReportLang } from '../../core/i18n.js';
import type { ReportLang } from '../../core/types/base.js';
import { coverageDisclaimer, type ReportCoverageSummary } from './format.js';
import { summarizeViewCoverage, type CoverageView } from './view.js';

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
  let typographyMeasuredViews = 0;
  let typographyNotRunViews = 0;
  let typographySamplesRetained = 0;

  for (const summary of viewSummaries) {
    if (!summary.available) {
      viewsWithoutCoverage++;
      opticalUnknownViews++;
      continue;
    }
    viewsWithCoverage++;
    if (summary.typography?.state === 'measured') {
      typographyMeasuredViews++;
      typographySamplesRetained += summary.typography.samplesRetained ?? 0;
    } else if (summary.typography?.state === 'not-run') {
      typographyNotRunViews++;
    }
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
    if (opticalNotRunViews > 0) {
      optExtras.push(
        en ? `${opticalNotRunViews} view(s) not run` : `${opticalNotRunViews} 个视图未执行`,
      );
    }
    if (opticalSkippedOccluded > 0) {
      optExtras.push(
        en ? `${opticalSkippedOccluded} occluded` : `遮挡跳过 ${opticalSkippedOccluded}`,
      );
    }
    if (opticalSkippedTruncated > 0) {
      optExtras.push(
        en ? `${opticalSkippedTruncated} truncated` : `截断跳过 ${opticalSkippedTruncated}`,
      );
    }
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
  if (typographyMeasuredViews > 0) {
    parts.push(
      en
        ? `Typography: measured (${typographySamplesRetained} samples across ${typographyMeasuredViews} view(s))`
        : `字号采集：已实测（${typographyMeasuredViews} 个视图，${typographySamplesRetained} 个样本）`,
    );
  } else if (typographyNotRunViews > 0) {
    parts.push(
      en
        ? `Typography: not run on ${typographyNotRunViews} view(s)`
        : `字号采集：${typographyNotRunViews} 个视图未执行`,
    );
  }
  if (unscorableViews > 0 || lowCoverageViews > 0) {
    const covParts: string[] = [];
    if (unscorableViews > 0) {
      covParts.push(en ? `${unscorableViews} unscorable` : `${unscorableViews} 个不可评分`);
    }
    if (lowCoverageViews > 0) {
      covParts.push(en ? `${lowCoverageViews} low-coverage` : `${lowCoverageViews} 个低覆盖`);
    }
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
