import type { MacOSScanOutcome } from '../../adapters/macos/scan.js';
import type { ReportLang } from '../../core/types/base.js';
import type { ScanView } from '../../core/types/scan.js';
import { formatConfidenceScoreLabel, safeUnitLabel } from '../../report/coverage/format.js';
import { summarizeViewCoverage } from '../../report/coverage/view.js';
import { describeFinding, toReportFinding } from '../../report/finding-evidence.js';
import {
  buildCliSummaryJson,
  formatCliReportCoverageLines,
  formatCliViewCoverageLines,
  scanStatus,
} from '../coverage-output.js';
import type { DoctorCheckResult } from '../mcp/doctor.js';

export function printDoctorSummary(diag: DoctorCheckResult, asJson: boolean): void {
  if (asJson) {
    console.log(JSON.stringify(diag, null, 2));
    return;
  }
  console.log(`[caliper doctor] Node: ${diag.nodeVersion}`);
  console.log(
    `[caliper doctor] Web Chromium binary: ${diag.chromiumExists ? 'OK' : 'MISSING'} (${diag.chromiumExecutable || 'none'})`,
  );
  console.log(`[caliper doctor] Web Chromium launch: ${diag.chromiumLaunchOk ? 'OK' : 'FAILED'}`);
  console.log(
    `[caliper doctor] Mobile toolchains: adb=${diag.mobile.adbAvailable ? 'OK' : 'MISSING'}, simctl=${diag.mobile.simctlAvailable ? 'OK' : 'MISSING'}, idb=${diag.mobile.idbAvailable ? 'OK' : 'MISSING'}, wda=${diag.mobile.wdaReachable ? 'ONLINE' : 'OFFLINE'}`,
  );
  const mac = diag.macos;
  const macPerms = mac.permissions
    ? `ax=${mac.permissions.accessibility ? 'OK' : 'DENIED'}, screenRecording=${mac.permissions.screenRecording ? 'OK' : 'DENIED'}`
    : 'permissions=UNKNOWN';
  console.log(
    `[caliper doctor] macOS capture: host=${mac.hostPlatform}, live=${mac.liveCaptureSupported ? 'SUPPORTED' : 'UNSUPPORTED'}, offline=OK, helper=${mac.helperAvailable ? `OK(${mac.helperVersion ?? 'unknown'})` : 'MISSING'}, ${macPerms}`,
  );
  if (diag.error) console.log(`[caliper doctor] Error: ${diag.error}`);
}

export function printScanSummary(
  results: readonly ScanView[],
  reportJsonPath: string | undefined,
  reportHtmlPath: string | undefined,
  reportWriteErrors: readonly string[] | undefined,
  asJson: boolean,
  lang: ReportLang = 'zh',
  macosOutcome?: MacOSScanOutcome,
): { totalFindings: number; totalErrors: number; hasReportWriteErrors: boolean } {
  let totalFindings = 0;
  let totalErrors = scanStatus(results).failures.length;

  for (const res of results) {
    if (!res.error) totalFindings += res.analysis.metrics.findingCount;
  }

  const effectiveWriteErrors = reportWriteErrors ?? macosOutcome?.reportWriteErrors ?? [];
  const hasReportWriteErrors = effectiveWriteErrors.length > 0;
  totalErrors += effectiveWriteErrors.length;

  if (asJson) {
    const payload = buildCliSummaryJson(results, {
      reportJsonPath,
      reportHtmlPath,
      reportWriteErrors: hasReportWriteErrors ? effectiveWriteErrors : undefined,
      lang,
      macosOutcome,
    });
    console.log(JSON.stringify(payload, null, 2));
    return {
      totalFindings: payload.totalFindings,
      totalErrors: payload.totalErrors,
      hasReportWriteErrors,
    };
  }

  for (const res of results) {
    if (res.error) {
      console.log(`  [${res.viewport.id}] ${res.url} -> ERROR: ${res.error}`);
      continue;
    }
    if (res.httpStatus !== undefined) console.log(`  [${res.viewport.id}] HTTP ${res.httpStatus}`);
    if (res.authRedirectWarning) {
      console.log(`  [${res.viewport.id}] ${lang === 'en' ? '[WARN]' : '[警告]'} ${res.authRedirectWarning}`);
    }
    if (res.extractionDiagnosticHint) {
      console.log(`  [${res.viewport.id}] ${lang === 'en' ? '[WARN]' : '[警告]'} ${res.extractionDiagnosticHint}`);
    }
    for (const step of res.layerAttempts ?? []) {
      if (step.error) console.log(`  [${res.viewport.id}] ${step.triggerSelector} -> ERROR: ${step.error}`);
    }
    if (res.opticalSkipReason) console.log(`  Optical skipped: ${res.opticalSkipReason}`);
    for (const error of res.imageErrors ?? []) console.log(`  ERROR: ${error}`);
    const { metrics, perf, findings } = res.analysis;
    const cropCount = res.crops?.length ?? 0;
    const unit = safeUnitLabel(res.unit, res.platform);
    const layerTag = res.layer
      ? ` [Layer ${res.layer.index} · ${res.layer.kind} · ${res.layer.label}]`
      : '';
    const viewCoverage = summarizeViewCoverage(res, lang);
    const scorePart = formatConfidenceScoreLabel(
      metrics.gridScore,
      viewCoverage.extractionConfidence,
      metrics.totalAtoms,
      lang,
      'cli',
    );
    console.log(
      `  [${res.viewport.id}]${layerTag} ${res.url} -> ${scorePart} | cov=${Math.round(metrics.railCoverageRatio * 100)}% | atoms=${metrics.totalAtoms} | X:${metrics.strongXRails} Y:${metrics.strongYRails} | findings=${metrics.findingCount} | crops=${cropCount} | extract=${perf.extractTimeMs ?? 0}ms, math=${perf.analysisTimeMs}ms`,
    );
    for (const covLine of formatCliViewCoverageLines(res, lang)) {
      console.log(covLine);
    }
    for (const f of findings) {
      const fUnit = f.opticalMetrics?.unit ?? f.spacingMetrics?.unit ?? unit;
      const { basis, assessment, delta } = describeFinding(toReportFinding(f, res), lang, fUnit);
      const cropNote = f.cropScreenshotPath ? ` [crop: ${f.cropScreenshotPath}]` : '';
      console.log(
        `     - [${f.severity.toUpperCase()}] ${f.id} ${f.rule} (${delta}) · ${basis} · ${assessment}\n       ${lang === 'en' ? 'Rule inference' : '规则推断'} · ${f.message}${cropNote}`,
      );
    }
  }

  for (const summaryLine of formatCliReportCoverageLines(results, lang)) {
    console.log(summaryLine);
  }

  if (macosOutcome) {
    const m = macosOutcome.macos;
    const truncNote = m.truncation.truncated
      ? `truncated(${m.truncation.reason ?? 'unknown'})`
      : 'complete';
    console.log(
      `[caliper macos] status=${m.status} | unit=pt | ax=${m.permissions.accessibility ? 'OK' : 'DENIED'} | screenRecording=${m.permissions.screenRecording ? 'OK' : 'DENIED'} | screenshot=${m.screenshot.status} | tree=${truncNote} | warnings=${m.warnings.length}`,
    );
  }

  if (reportJsonPath) console.log(`[caliper] JSON report: ${reportJsonPath}`);
  if (reportHtmlPath) console.log(`[caliper] HTML report: ${reportHtmlPath}`);
  const errPrefix = macosOutcome ? '[caliper macos]' : '[caliper]';
  for (const writeErr of effectiveWriteErrors) {
    console.error(`${errPrefix} report write error: ${writeErr}`);
  }
  return { totalFindings, totalErrors, hasReportWriteErrors };
}
