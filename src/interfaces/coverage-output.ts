import { formatGuidelineEvidence } from '../report/guideline-evidence.js';
import { normalizeReportLang } from '../core/i18n.js';
import type { PlatformKind, ReportLang } from '../core/types/base.js';
import type { MacOSScanOutcome } from '../adapters/macos/scan.js';
import { summarizeMacOSEvidence } from '../adapters/macos/scan.js';
import {
  safeUnitLabel,
  type ReportCoverageSummary,
  type ViewCoverageSummary,
} from '../report/coverage/format.js';
import { summarizeReportCoverage } from '../report/coverage/report.js';
import { summarizeViewCoverage } from '../report/coverage/view.js';
import type { ScanView } from '../core/types/scan.js';
import { summarizeFinding } from '../report/finding-evidence.js';

export function normalizeViewPlatformAndUnit(
  view: ScanView,
  fallbackPlatform: PlatformKind = 'web',
): ScanView {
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

function layoutResults({ analysis }: ScanView) {
  const { guidelines, specViolations, specSkips } = analysis;
  return {
    ...(guidelines && { guidelines }),
    ...(specViolations && { specViolations }),
    ...(specSkips && { specSkips }),
  };
}

function diagnostics(view: ScanView) {
  const { httpStatus, redirectedFrom, authRedirectWarning, phase, layerAttempts, opticalSkipReason, timings, imageErrors } = view;
  return {
    httpStatus,
    ...(redirectedFrom !== undefined ? { redirectedFrom } : {}),
    ...(authRedirectWarning !== undefined ? { authRedirectWarning } : {}),
    phase,
    layerAttempts,
    opticalSkipReason,
    timings,
    imageErrors,
  };
}

export function scanStatus(results: readonly ScanView[]) {
  const failures = results.flatMap(view => {
    const target = { url: view.url, viewport: view.viewport.id, phase: view.phase, httpStatus: view.httpStatus };
    return [
      ...(view.error ? [{ ...target, error: view.error }] : []),
      ...(view.imageErrors ?? []).map(error => ({ ...target, error })),
      ...(view.layerAttempts ?? []).filter(step => step.error).map(step => ({
        ...target, phase: 'layers', triggerSelector: step.triggerSelector, error: step.error,
      })),
    ];
  });
  const allFailed = results.every(view => !!view.error);
  return { allFailed, partial: !allFailed && failures.length > 0, failures };
}

export function buildCliSummaryJson(
  results: readonly ScanView[],
  options: {
    readonly reportJsonPath?: string;
    readonly reportHtmlPath?: string;
    readonly reportWriteErrors?: readonly string[];
    readonly lang?: ReportLang;
    readonly macosOutcome?: MacOSScanOutcome;
  } = {},
): {
  readonly ok?: boolean;
  readonly partial: boolean;
  readonly allFailed: boolean;
  readonly failures: ReturnType<typeof scanStatus>['failures'];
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
  const status = scanStatus(normalized);
  let totalErrors = status.failures.length;
  for (const res of normalized) {
    if (!res.error) totalFindings += res.analysis.metrics.findingCount;
  }

  const reportWriteErrors =
    options.reportWriteErrors ?? options.macosOutcome?.reportWriteErrors ?? [];
  const hasReportWriteErrors = reportWriteErrors.length > 0;
  totalErrors += reportWriteErrors.length;

  return {
    ...(options.macosOutcome ? { ok: !hasReportWriteErrors } : {}),
    totalFindings,
    totalErrors,
    ...status,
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
      ...diagnostics(r),
      ...layoutResults(r),
      error: r.error,
      ...(r.analysis.advisories ? { advisories: r.analysis.advisories } : {}),
      ...('comparisons' in r.analysis && r.analysis.comparisons
        ? { comparisons: r.analysis.comparisons }
        : {}),
      ...(r.provenance ? { provenance: r.provenance } : {}),
      ...(r.probeVerdicts ? { probeVerdicts: r.probeVerdicts } : {}),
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
  view: ScanView,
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

  const { guidelines, specViolations, specSkips, metrics } = view.analysis;
  if (guidelines || specViolations) {
    const counts = [en ? `Layout findings ${metrics.findingCount}` : `布局问题 ${metrics.findingCount}`];
    if (guidelines) {
      const count = guidelines.state === 'skipped'
        ? `${en ? 'skipped' : '已跳过'} (${guidelines.skipReason})` : guidelines.items.length;
      counts.push(en ? `Platform guidelines ${count} (unscored)` : `平台参考 ${count}（不计分）`);
    }
    if (specViolations) counts.push(en ? `Project deviations ${specViolations.length}` : `项目偏差 ${specViolations.length}`);
    lines.push('     ' + counts.join(' | '));
    for (const item of guidelines?.items ?? []) {
      lines.push('     ' + formatGuidelineEvidence(item, en));
    }
    for (const skip of guidelines?.ruleSkips ?? []) {
      lines.push(`     ${skip.ruleId} · ${en ? 'skipped' : '已跳过'} (${skip.skipReason})`);
    }
    if (guidelines?.coverage.truncated) lines.push(`     ${en ? 'Truncated' : '已截断'} · ${guidelines.coverage.truncated}`);
    for (const v of specViolations ?? []) {
      const violation = v as unknown as {
        readonly basis?: string;
        readonly ruleId: string;
        readonly kind?: string;
        readonly metric?: string;
        readonly measured?: { readonly start?: number; readonly end?: number } | string | number;
        readonly nearest?: number;
        readonly expected?: unknown;
        readonly unit?: string;
      };
      if (violation.basis === 'project-convention-spec') {
        const u = violation.unit ?? '';
        lines.push(
          `     ${violation.ruleId} · ${violation.kind}.${violation.metric} · ${String(violation.measured)}${u} vs ${String(violation.expected)}${u}`,
        );
      } else if (violation.basis === 'project-token-spec') {
        const detail =
          violation.metric === 'brandColor'
            ? `brandColor ${String(violation.measured)} vs ${JSON.stringify(violation.expected)}`
            : `${violation.metric} ${String(violation.measured)}${violation.unit ?? ''} (${en ? 'nearest' : '最近'} ${String(violation.nearest)}${violation.unit ?? ''})`;
        lines.push(`     ${violation.ruleId} · ${detail}`);
      } else {
        const m = violation.measured as { readonly start?: number; readonly end?: number } | undefined;
        lines.push(
          `     ${violation.ruleId} · ${m?.start ?? '—'}/${m?.end ?? '—'}${violation.unit ?? ''} · ${JSON.stringify(violation.expected)}`,
        );
      }
    }
    for (const skip of specSkips ?? []) lines.push(`     ${skip.ruleId} · ${en ? 'skipped' : '已跳过'} (${skip.skipReason})`);
  }
  const advisories = view.analysis.advisories;
  if (advisories) {
    if (advisories.state === 'skipped') {
      lines.push(
        en
          ? `     L3 advisories (${advisories.mode} · non-scoring/non-gating): skipped (${advisories.skipReason})`
          : `     L3 建议（${advisories.mode} · 不计分/不阻断）：已跳过（${advisories.skipReason}）`,
      );
    } else if (advisories.mode === 'craft') {
      lines.push(
        en
          ? `     L3 advisories (craft · non-scoring/non-gating): ${advisories.items.length} item(s)`
          : `     L3 建议（craft · 不计分/不阻断）：${advisories.items.length} 项`,
      );
      for (const item of advisories.items) {
        lines.push(`       · [${item.id}] ${item.message}`);
      }
    } else if (advisories.mode === 'ai-slop') {
      const surfaceTag = advisories.surface ? ` · ${advisories.surface}` : '';
      lines.push(
        en
          ? `     L3 advisories (ai-slop${surfaceTag} · non-scoring/non-gating): ${advisories.items.length} item(s)`
          : `     L3 建议（ai-slop${surfaceTag} · 不计分/不阻断）：${advisories.items.length} 项`,
      );
      for (const item of advisories.items) {
        const sigIds = item.signals.map((s) => s.id).join(', ');
        lines.push(`       · [${sigIds || 'ai-slop'}] ${item.message}`);
      }
    }
  }
  return lines;
}

export function formatCliReportCoverageLines(
  results: readonly ScanView[],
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
  readonly offset?: number;
  readonly maxFindings?: number;
  readonly includeDeviceMeta?: boolean;
  readonly includeLayer?: boolean;
  readonly includeScreenshotPath?: boolean;
}

export function buildCompactMcpView(
  view: ScanView,
  rawLang: ReportLang | undefined,
  options: CompactMcpViewOptions,
): Record<string, unknown> {
  const lang = normalizeReportLang(rawLang);
  const r = normalizeViewPlatformAndUnit(view, options.fallbackPlatform);
  return {
    ...diagnostics(r),
    ...layoutResults(r),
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
    findings: r.analysis.findings.slice(options.offset ?? 0, options.maxFindings === undefined
      ? undefined : (options.offset ?? 0) + options.maxFindings).map(f => summarizeFinding(f, r)),
  };
}

export function buildCompactMcpScanPayload(
  results: readonly ScanView[],
  options: {
    readonly fallbackPlatform: PlatformKind;
    readonly reportJsonPath?: string;
    readonly reportHtmlPath?: string;
    readonly lang?: ReportLang;
    readonly includeDeviceMeta?: boolean;
    readonly includeLayer?: boolean;
    readonly includeScreenshotPath?: boolean;
    readonly maxFindings?: number;
    readonly findingOffset?: number;
    readonly extraFields?: Record<string, unknown>;
  },
): Record<string, unknown> {
  const lang = normalizeReportLang(options.lang);
  const normalized = results.map((r) =>
    normalizeViewPlatformAndUnit(r, options.fallbackPlatform),
  );
  const totalFindings = normalized.reduce((sum, r) => sum + r.analysis.findings.length, 0);
  let offset = options.findingOffset ?? 0;
  let remaining = options.maxFindings ?? totalFindings;
  const end = offset + remaining;
  return {
    ...(options.extraFields ?? {}),
    ...scanStatus(normalized),
    totalFindings,
    truncated: end < totalFindings || offset > 0,
    ...(end < totalFindings ? { nextFindingOffset: end } : {}),
    reportJsonPath: options.reportJsonPath,
    reportHtmlPath: options.reportHtmlPath,
    coverageSummary: summarizeReportCoverage(normalized, lang),
    views: normalized.map((r) => {
      const count = r.analysis.findings.length;
      const skipped = Math.min(offset, count);
      const limit = Math.min(count - skipped, remaining);
      offset -= skipped;
      remaining -= limit;
      return buildCompactMcpView(r, lang, {
        offset: skipped, maxFindings: limit,
        fallbackPlatform: options.fallbackPlatform,
        includeDeviceMeta: options.includeDeviceMeta,
        includeLayer: options.includeLayer,
        includeScreenshotPath: options.includeScreenshotPath,
      });
    }),
  };
}
