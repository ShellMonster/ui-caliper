import { normalizeReportLang } from '../core/i18n.js';
import type { ExtendedFindingRule } from '../core/rule-catalog.js';
import type { ReportLang } from '../core/types/base.js';
import type { ExtendedScanView, ScanView } from '../core/types/scan.js';
import type { ViewCoverageSummary } from './coverage/format.js';
import { summarizeViewCoverage } from './coverage/view.js';
import { toReportFinding, type ReportFinding } from './finding-evidence.js';

export type ProjectedReportView = Omit<ScanView, 'analysis'> & {
  readonly analysis: Omit<ScanView['analysis'], 'findings'> & {
    readonly findings: readonly ReportFinding<ExtendedFindingRule>[];
  };
  readonly coverageSummary: ViewCoverageSummary;
};

export function projectReportView(
  view: ScanView | ExtendedScanView,
  lang?: ReportLang,
): ProjectedReportView {
  const resolvedLang = normalizeReportLang(lang);
  return {
    ...(view as ScanView),
    analysis: {
      ...(view.analysis as ScanView['analysis']),
      findings: view.analysis.findings.map((finding) => toReportFinding(finding, view)),
    },
    coverageSummary: summarizeViewCoverage(view, resolvedLang),
  };
}

export function projectReportJsonViews(
  results: readonly (ScanView | ExtendedScanView)[],
  lang?: ReportLang,
): ProjectedReportView[] {
  const resolvedLang = normalizeReportLang(lang);
  return results.map((view) => projectReportView(view, resolvedLang));
}

export function serializeReportJson(
  results: readonly (ScanView | ExtendedScanView)[],
  lang?: ReportLang,
): string {
  return `${JSON.stringify(projectReportJsonViews(results, lang), null, 2)}\n`;
}
