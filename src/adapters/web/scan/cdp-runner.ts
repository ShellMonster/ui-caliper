import type { Page } from 'playwright';
import { normalizeReportLang } from '../../../core/i18n.js';
import type { ViewportPreset } from '../../../core/types/base.js';
import type { ScanView } from '../../../core/types/scan.js';
import type { ProtectedInput } from '../../../runtime/report-writer.js';
import type { CoverageExecutionPlan } from '../coverage/plan.js';
import { acquireReadOnlyCdpLease } from '../coverage/session.js';
import {
  createTargetDeadline,
  newTimings,
  timed,
  type ScanTargetOptions,
} from './budget.js';
import { extractView, measureView } from './measure.js';
import {
  createProtectedOutputTracker,
  finalizePlanProvenance,
  persistWebScanReports,
} from './persist.js';

export async function runReadOnlyCdpPlan(
  options: ScanTargetOptions,
  plan: CoverageExecutionPlan,
  navTimeoutMs: number,
  outDir: string | undefined,
  protectedInputs: readonly ProtectedInput[],
): Promise<{
  readonly results: ScanView[];
  readonly reportJsonPath?: string;
  readonly reportHtmlPath?: string;
  readonly reportWriteErrors?: readonly string[];
}> {
  const resolvedLang = normalizeReportLang(options.lang ?? options.analyzerOptions?.lang);
  const results: ScanView[] = [];
  const tracker = await createProtectedOutputTracker(outDir, protectedInputs);

  const plannedObservations = plan.observations;
  let ordinal = 0;
  for (const obs of plannedObservations) {
    const url = obs.url;
    ordinal++;
    const timings = newTimings();
    const started = performance.now();
    const deadline = createTargetDeadline(navTimeoutMs, started);
    let lease: Awaited<ReturnType<typeof acquireReadOnlyCdpLease>> | undefined;
    try {
      lease = await acquireReadOnlyCdpLease({
        cdpUrl: plan.cdpUrl!,
        targetUrlMatch: url,
        timeoutMs: navTimeoutMs,
      });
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
          planned: plannedObservations.length,
          planKey: `web:cdp:${vp.width}x${vp.height}`,
          requestedUrl: url,
          enableComparisons: plan.coverageMode === 'enhanced',
          forceProvenance: true,
        },
      );
      timings.totalMs = performance.now() - started;
      results.push(view);
    } finally {
      deadline.dispose();
      await lease?.release();
    }
  }

  finalizePlanProvenance(results, plan.truncated);

  const { reportJsonPath, reportHtmlPath, reportWriteErrors } = await persistWebScanReports(
    results,
    outDir,
    resolvedLang,
    tracker,
  );

  return {
    results,
    reportJsonPath,
    reportHtmlPath,
    reportWriteErrors,
  };
}
