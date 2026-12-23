import { scanUrls } from '../../../adapters/web/browser.js';
import type { AnalyzerOptions } from '../../../core/types/config.js';
import { buildCompactMcpScanPayload } from '../../coverage-output.js';
import {
  buildAnalyzerOptionsFromInput,
  DEFAULT_WEB_NAV_TIMEOUT_MS,
  DEFAULT_WEB_WAIT_AFTER_LOAD_MS,
  parseScanRequest,
} from '../../request-schema.js';
import {
  McpInvalidParamsError,
  withInvalidParams,
  type McpPaginationParams,
  type McpStandardsParams,
} from '../protocol.js';
import { assertAllowedMcpKeys } from '../schemas.js';

export async function executeMcpWebScanTool(
  id: unknown,
  args: Record<string, unknown>,
  standards: McpStandardsParams,
  pagination: McpPaginationParams,
): Promise<Record<string, unknown>> {
  withInvalidParams(() => assertAllowedMcpKeys('layout_probe_scan', args));
  const urls = withInvalidParams(() => {
    if (!Array.isArray(args.urls) || args.urls.length === 0) {
      throw new McpInvalidParamsError('urls must be a non-empty string array');
    }
    return args.urls.map((url, index) => {
      if (typeof url !== 'string' || !url.trim()) {
        throw new McpInvalidParamsError(`urls[${index}] must be a non-empty string`);
      }
      return url;
    });
  });
  const common = withInvalidParams(() =>
    parseScanRequest(
      {
        viewports:
          Array.isArray(args.viewports) && args.viewports.length === 0
            ? undefined
            : args.viewports,
        outDir: args.outDir,
        captureCrops: args.captureCrops,
        checkPillOptical: args.checkPillOptical,
        maxLayersPerPage: args.maxLayersPerPage,
        readySelector: args.readySelector,
        waitForFonts: args.waitForFonts,
        allowHttpErrorStatus: args.allowHttpErrorStatus,
        sharedSession: args.sharedSession,
        mobileEmulation: args.mobileEmulation,
        concurrency: args.concurrency,
        waitAfterLoadMs: args.waitAfterLoadMs,
        timeoutMs: args.timeoutMs,
        exploreLayers: args.exploreLayers,
        extendedChecks: args.extendedChecks,
        coverageMode: args.coverageMode,
        folds: args.folds,
        fullPage: args.fullPage,
        colorScheme: args.colorScheme,
        maxObservations: args.maxObservations,
        budgetMs: args.budgetMs,
        opticalV2: args.opticalV2,
        focusProbe: args.focusProbe,
        responsiveSweep: args.responsiveSweep,
        rootCause: args.rootCause,
        advisories: args.advisories,
        surface: args.surface,
        gridStepPx: args.gridStep,
        lang: args.lang,
      },
      {
        waitAfterLoadMs: DEFAULT_WEB_WAIT_AFTER_LOAD_MS,
        timeoutMs: DEFAULT_WEB_NAV_TIMEOUT_MS,
      },
    ),
  );
  const analyzerOptions = {
    ...buildAnalyzerOptionsFromInput(common, { includeMobile: false }),
    ...standards,
  };

  const { results, reportJsonPath, reportHtmlPath, reportWriteErrors } = await scanUrls({
    urls,
    viewports: common.viewports,
    outDir: common.outDir,
    captureScreenshots: common.outDir ? common.screenshots : 'never',
    captureCrops: Boolean(common.outDir) && common.captureCrops,
    analyzerOptions: analyzerOptions as AnalyzerOptions,
    lang: common.lang,
    checkPillOptical: common.checkPillOptical,
    ...(common.extendedChecks !== undefined ? { extendedChecks: common.extendedChecks } : {}),
    ...(common.coverageMode !== undefined ? { coverageMode: common.coverageMode } : {}),
    ...(common.folds !== undefined ? { folds: common.folds } : {}),
    ...(common.fullPage !== undefined ? { fullPage: common.fullPage } : {}),
    ...(common.colorScheme !== undefined ? { colorScheme: common.colorScheme } : {}),
    ...(common.maxObservations !== undefined ? { maxObservations: common.maxObservations } : {}),
    ...(common.budgetMs !== undefined ? { budgetMs: common.budgetMs } : {}),
    ...(common.opticalV2 !== undefined ? { opticalV2: common.opticalV2 } : {}),
    ...(common.focusProbe !== undefined ? { focusProbe: common.focusProbe } : {}),
    ...(common.responsiveSweep !== undefined ? { responsiveSweep: common.responsiveSweep } : {}),
    ...(common.rootCause !== undefined ? { rootCause: common.rootCause } : {}),
    exploreLayers: common.exploreLayers,
    maxLayersPerPage: common.maxLayersPerPage,
    readySelector: common.readySelector,
    waitForFonts: common.waitForFonts,
    allowHttpErrorStatus: common.allowHttpErrorStatus,
    sharedSession: common.sharedSession,
    mobileEmulation: common.mobileEmulation,
    concurrency: common.concurrency,
    waitAfterLoadMs: common.waitAfterLoadMs,
    timeoutMs: common.timeoutMs,
  });

  const writeErrors = reportWriteErrors ?? [];
  const hasReportWriteErrors = writeErrors.length > 0;
  const compact = buildCompactMcpScanPayload(results, {
    fallbackPlatform: 'web',
    includeScreenshotPath: true,
    ...pagination,
    reportJsonPath,
    reportHtmlPath,
    lang: common.lang,
    includeLayer: true,
    ...(hasReportWriteErrors
      ? {
          extraFields: {
            reportWriteErrors: writeErrors,
            error: {
              code: 'report_write_failed',
              message: writeErrors.join('; '),
            },
          },
        }
      : {}),
  });

  return {
    jsonrpc: '2.0',
    id,
    result: {
      content: [{ type: 'text', text: JSON.stringify(compact) }],
      isError: hasReportWriteErrors || compact.allFailed === true,
    },
  };
}
