import type { Page } from 'playwright';
import { normalizeReportLang } from '../../../core/i18n.js';
import type { ViewportPreset } from '../../../core/types/base.js';
import type { ExtendedScanView, ScanView } from '../../../core/types/scan.js';
import {
  protectNativeInputs,
  writeNativeReports,
  writeScanReportFiles,
  type ProtectedInput,
} from '../../../runtime/report-writer.js';
import type { CoverageExecutionPlan } from '../coverage/plan.js';
import { acquireReadOnlyCdpLease, redactEndpointUrl } from '../coverage/session.js';
import {
  createTargetDeadline,
  newTimings,
  timed,
  type ExtendedScanRequest,
  type ScanPlanResult,
} from './budget.js';
import { extractView, measureView } from './measure.js';

export async function runReadOnlyCdpPlan(
  options: ExtendedScanRequest,
  plan: CoverageExecutionPlan,
  navTimeoutMs: number,
  outDir: string | undefined,
  protectedInputs: readonly ProtectedInput[],
): Promise<ScanPlanResult> {
  const resolvedLang = normalizeReportLang(options.lang ?? options.analyzerOptions?.lang);
  const results: ScanView[] = [];
  const protectedErrors: string[] = [];
  const protect =
    outDir && protectedInputs.length > 0
      ? await protectNativeInputs(protectedInputs)
      : undefined;

  let ordinal = 0;
  for (const url of options.urls) {
    ordinal++;
    const timings = newTimings();
    const started = performance.now();
    const deadline = createTargetDeadline(navTimeoutMs, started);
    const lease = await acquireReadOnlyCdpLease({
      cdpUrl: plan.cdpUrl!,
      targetUrlMatch: url,
      timeoutMs: navTimeoutMs,
    });
    try {
      const page: Page = lease.page;
      const pageInfo = await page.evaluate(() => ({
        width: Math.max(200, Math.round(window.innerWidth || 1280)),
        height: Math.max(200, Math.round(window.innerHeight || 800)),
        dpr:
          Number.isFinite(window.devicePixelRatio) && window.devicePixelRatio > 0
            ? window.devicePixelRatio
            : 1,
      }));
      const vp: ViewportPreset = {
        id: `${pageInfo.width}x${pageInfo.height}`,
        label: `CDP ${pageInfo.width}×${pageInfo.height}`,
        width: pageInfo.width,
        height: pageInfo.height,
      };
      const extracted = await timed(timings, 'extractionMs', () =>
        extractView(page, options.extractOptions, options.analyzerOptions?.guidelines, {
          extendedChecks: options.extendedChecks,
          coverageMode: plan.coverageMode,
          advisories: options.analyzerOptions?.advisories,
          layoutSpecVersion: options.analyzerOptions?.layoutSpec?.version,
          rootCause: options.rootCause,
          opticalV2: options.opticalV2,
        }),
      );
      const view = await measureView(
        page,
        vp,
        extracted,
        {
          ...options,
          coverageMode: plan.coverageMode,
          isolateWatermarks: false,
          captureScreenshots: 'never',
        },
        timings,
        pageInfo.dpr,
        undefined,
        undefined,
        deadline.budget,
        {
          coverageMode: plan.coverageMode,
          readOnlyCdp: true,
          ordinal,
          planned: options.urls.length,
          planKey: `web:cdp:${vp.width}x${vp.height}`,
          requestedUrl: redactEndpointUrl(url),
          enableComparisons: plan.coverageMode === 'enhanced',
          forceProvenance: true,
        },
      );
      timings.totalMs = performance.now() - started;
      results.push(view);
    } finally {
      deadline.dispose();
      await lease.release();
    }
  }

  let reportJsonPath: string | undefined;
  let reportHtmlPath: string | undefined;
  let reportWriteErrors: readonly string[] | undefined;
  if (outDir && results.length > 0) {
    if (protect) {
      ({ reportJsonPath, reportHtmlPath, reportWriteErrors } = await writeNativeReports(
        results,
        outDir,
        resolvedLang,
        protect,
        protectedErrors,
      ));
    } else {
      const written = await writeScanReportFiles(results, outDir, { lang: resolvedLang });
      reportJsonPath = written.reportJsonPath;
      reportHtmlPath = written.reportHtmlPath;
      if (written.errors.length > 0) reportWriteErrors = written.errors;
    }
  }

  return {
    results: results as unknown as readonly ExtendedScanView[],
    reportJsonPath,
    reportHtmlPath,
    reportWriteErrors,
  };
}
