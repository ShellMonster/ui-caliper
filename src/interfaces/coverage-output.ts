import { normalizeReportLang } from '../core/i18n.js';
import type { PageScanResult, PlatformKind, ReportLang } from '../core/types.js';
import type { MacOSScanOutcome } from '../adapters/macos/scan.js';
import { summarizeMacOSEvidence } from '../adapters/macos/scan.js';
import {
  safeUnitLabel,
  summarizeReportCoverage,
  summarizeViewCoverage,
  type ReportCoverageSummary,
  type ViewCoverageSummary,
} from '../report/coverage-summary.js';
import { summarizeFinding } from '../report/finding-evidence.js';

export function normalizeViewPlatformAndUnit(
  view: PageScanResult,
  fallbackPlatform: PlatformKind = 'web',
): PageScanResult {
  const platform = view.platform ?? fallbackPlatform;
  const unit = safeUnitLabel(view.unit, platform);
  if (view.platform === platform && view.unit === unit) {
    return view;
  }
  return {
    ...view,
    platform,
    unit,
  };
}

export function buildCliSummaryJson(
  results: readonly PageScanResult[],
  options: {
    readonly reportJsonPath?: string;
    readonly reportHtmlPath?: string;
    readonly reportWriteErrors?: readonly string[];
    readonly lang?: ReportLang;
    readonly macosOutcome?: MacOSScanOutcome;
  } = {},
): {
  readonly ok?: boolean;
  readonly totalFindings: number;
  readonly totalErrors: number;
  readonly reportJsonPath?: string;
  readonly reportHtmlPath?: string;
  readonly reportWriteErrors?: readonly string[];
  readonly coverageSummary: ReportCoverageSummary;
  readonly macos?: ReturnType<typeof summarizeMacOSEvidence>;
  readonly views: readonly Record<string, unknown>[];
} {
  const lang = normalizeReportLang(options.lang);
  const normalized = results.map((r) => normalizeViewPlatformAndUnit(r, 'web'));

  let totalFindings = 0;
  let totalErrors = 0;
  for (const res of normalized) {
    if (res.error) totalErrors++;
    else totalFindings += res.analysis.metrics.findingCount;
  }

  const reportWriteErrors =
    options.reportWriteErrors ?? options.macosOutcome?.reportWriteErrors ?? [];
  const hasReportWriteErrors = reportWriteErrors.length > 0;
  totalErrors += reportWriteErrors.length;

  return {
    ...(options.macosOutcome ? { ok: !hasReportWriteErrors } : {}),
    totalFindings,
    totalErrors,
    reportJsonPath: options.reportJsonPath,
    reportHtmlPath: options.reportHtmlPath,
    ...(hasReportWriteErrors ? { reportWriteErrors } : {}),
    coverageSummary: summarizeReportCoverage(normalized, lang),
    ...(options.macosOutcome ? { macos: summarizeMacOSEvidence(options.macosOutcome) } : {}),
    views: normalized.map((r) => ({
      url: r.url,
      platform: r.platform,
      unit: r.unit,
      scaleFactor: r.scaleFactor,
      deviceInfo: r.deviceInfo,
      viewport: r.viewport.id,
      layer: r.layer,
      error: r.error,
      metrics: r.analysis.metrics,
      perf: r.analysis.perf,
      coverage: r.analysis.coverage,
      coverageSummary: summarizeViewCoverage(r, lang),
      screenshotPath: r.screenshotPath,
      crops: r.crops,
      findings: r.analysis.findings.map((f) => summarizeFinding(f, r)),
    })),
  };
}

export function formatCliViewCoverageLines(
  view: PageScanResult,
  rawLang?: ReportLang,
): string[] {
  const lang = normalizeReportLang(rawLang);
  const en = lang === 'en';
  const normalized = normalizeViewPlatformAndUnit(view, 'web');
  const cov: ViewCoverageSummary = summarizeViewCoverage(normalized, lang);
  const lines: string[] = [];

  if (!cov.available) {
    lines.push(
      en
        ? `     Coverage [${cov.platformLabel} · ${cov.unit}]: ${cov.atoms.label} | optical=${cov.optical.label}`
        : `     覆盖率 [${cov.platformLabel} · ${cov.unit}]: ${cov.atoms.label} | 光学=${cov.optical.label}`,
    );
  } else {
    lines.push(
      en
        ? `     Coverage [${cov.platformLabel} · ${cov.unit}]: atoms=${cov.atoms.label} | bounds=${cov.bounds.label} | geometry=${cov.geometry.label} | safeArea=${cov.safeArea.label} | optical=${cov.optical.label}`
        : `     覆盖率 [${cov.platformLabel} · ${cov.unit}]: 元素=${cov.atoms.label} | 边界=${cov.bounds.label} | 几何=${cov.geometry.label} | 安全区=${cov.safeArea.label} | 光学=${cov.optical.label}`,
    );
  }

  for (const note of cov.notes) {
    const tag = note.kind === 'warn' ? (en ? '[WARN]' : '[警告]') : (en ? '[NOTE]' : '[说明]');
    lines.push(`     ${tag} ${note.text}`);
  }

  return lines;
}

export function formatCliReportCoverageLines(
  results: readonly PageScanResult[],
  rawLang?: ReportLang,
): string[] {
  if (results.length === 0) return [];
  const lang = normalizeReportLang(rawLang);
  const normalized = results.map((r) => normalizeViewPlatformAndUnit(r, 'web'));
  const summary = summarizeReportCoverage(normalized, lang);
  return [`[caliper] ${summary.summaryLine}`, `[caliper] ${summary.disclaimer}`];
}

export interface CompactMcpViewOptions {
  readonly fallbackPlatform: PlatformKind;
  readonly includeDeviceMeta?: boolean;
  readonly includeLayer?: boolean;
  readonly includeScreenshotPath?: boolean;
}

export function buildCompactMcpView(
  view: PageScanResult,
  rawLang: ReportLang | undefined,
  options: CompactMcpViewOptions,
): Record<string, unknown> {
  const lang = normalizeReportLang(rawLang);
  const r = normalizeViewPlatformAndUnit(view, options.fallbackPlatform);
  return {
    url: r.url,
    platform: r.platform,
    unit: r.unit,
    ...(options.includeDeviceMeta
      ? {
          scaleFactor: r.scaleFactor,
          deviceInfo: r.deviceInfo,
        }
      : {}),
    viewport: `${r.viewport.id} (${r.viewport.width}x${r.viewport.height})`,
    ...(options.includeLayer ? { layer: r.layer } : {}),
    error: r.error,
    metrics: r.analysis.metrics,
    perf: r.analysis.perf,
    coverage: r.analysis.coverage,
    coverageSummary: summarizeViewCoverage(r, lang),
    ...(options.includeScreenshotPath ? { screenshotPath: r.screenshotPath } : {}),
    crops: r.crops?.map((c) => ({
      id: c.id,
      findingIds: c.findingIds,
      severity: c.severity,
      screenshotPath: c.screenshotPath,
      clip: c.clip,
    })),
    findings: r.analysis.findings.map((f) => summarizeFinding(f, r)),
  };
}

export function buildCompactMcpScanPayload(
  results: readonly PageScanResult[],
  options: {
    readonly fallbackPlatform: PlatformKind;
    readonly reportJsonPath?: string;
    readonly reportHtmlPath?: string;
    readonly lang?: ReportLang;
    readonly includeDeviceMeta?: boolean;
    readonly includeLayer?: boolean;
    readonly includeScreenshotPath?: boolean;
    readonly extraFields?: Record<string, unknown>;
  },
): Record<string, unknown> {
  const lang = normalizeReportLang(options.lang);
  const normalized = results.map((r) =>
    normalizeViewPlatformAndUnit(r, options.fallbackPlatform),
  );
  return {
    ...(options.extraFields ?? {}),
    reportJsonPath: options.reportJsonPath,
    reportHtmlPath: options.reportHtmlPath,
    coverageSummary: summarizeReportCoverage(normalized, lang),
    views: normalized.map((r) =>
      buildCompactMcpView(r, lang, {
        fallbackPlatform: options.fallbackPlatform,
        includeDeviceMeta: options.includeDeviceMeta,
        includeLayer: options.includeLayer,
        includeScreenshotPath: options.includeScreenshotPath,
      }),
    ),
  };
}
