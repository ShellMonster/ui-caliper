import { scanUrls } from '../../../adapters/web/browser.js';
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
    analyzerOptions,
    lang: common.lang,
    checkPillOptical: common.checkPillOptical,
    ...(common.extendedChecks !== undefined ? { extendedChecks: common.extendedChecks } : {}),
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
