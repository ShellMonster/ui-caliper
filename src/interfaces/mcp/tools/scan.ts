import { scanUrls, type ScanTargetOptions } from '../../../adapters/web/browser.js';
import type { ReportLang } from '../../../core/types/base.js';
import type { AnalyzerOptions } from '../../../core/types/config.js';
import { buildCompactMcpScanPayload } from '../../coverage-output.js';
import {
  buildAnalyzerOptionsFromInput,
  DEFAULT_WEB_NAV_TIMEOUT_MS,
  DEFAULT_WEB_WAIT_AFTER_LOAD_MS,
  parseScanRequest,
  type ParsedScanRequest,
} from '../../request-schema.js';
import {
  McpInvalidParamsError,
  withInvalidParams,
  type McpPaginationParams,
  type McpStandardsParams,
} from '../protocol.js';
import { assertAllowedMcpKeys } from '../schemas.js';

/**
 * Canonical MCP safe Web scan parameter parser shared by `layout_probe_scan` and `layout_probe_diff`.
 */
export function parseMcpSafeWebScanInput(
  rawArgs: Record<string, unknown>,
  fallbackLang?: ReportLang,
): ParsedScanRequest {
  if (rawArgs.viewports !== undefined && !Array.isArray(rawArgs.viewports)) {
    throw new McpInvalidParamsError(
      'viewports must be an array of viewport preset strings (e.g. ["13inch", "640x480"])',
    );
  }
  return withInvalidParams(() =>
    parseScanRequest(
      {
        viewports:
          Array.isArray(rawArgs.viewports) && rawArgs.viewports.length === 0
            ? undefined
            : rawArgs.viewports,
        outDir: rawArgs.outDir,
        captureCrops: rawArgs.captureCrops,
        checkPillOptical: rawArgs.checkPillOptical,
        maxLayersPerPage: rawArgs.maxLayersPerPage,
        readySelector: rawArgs.readySelector,
        waitForFonts: rawArgs.waitForFonts,
        allowHttpErrorStatus: rawArgs.allowHttpErrorStatus,
        allowServiceWorkers: rawArgs.allowServiceWorkers,
        sharedSession: rawArgs.sharedSession,
        mobileEmulation: rawArgs.mobileEmulation,
        concurrency: rawArgs.concurrency,
        waitAfterLoadMs: rawArgs.waitAfterLoadMs,
        timeoutMs: rawArgs.timeoutMs,
        exploreLayers: rawArgs.exploreLayers,
        extendedChecks: rawArgs.extendedChecks,
        coverageMode: rawArgs.coverageMode,
        folds: rawArgs.folds,
        fullPage: rawArgs.fullPage,
        colorScheme: rawArgs.colorScheme,
        maxObservations: rawArgs.maxObservations,
        budgetMs: rawArgs.budgetMs,
        opticalV2: rawArgs.opticalV2,
        focusProbe: rawArgs.focusProbe,
        responsiveSweep: rawArgs.responsiveSweep,
        themeSwitchProbe: rawArgs.themeSwitchProbe,
        rootCause: rawArgs.rootCause,
        advisories: rawArgs.advisories,
        surface: rawArgs.surface,
        gridStepPx: rawArgs.gridStep,
        lang: rawArgs.lang !== undefined ? rawArgs.lang : fallbackLang,
      },
      {
        waitAfterLoadMs: DEFAULT_WEB_WAIT_AFTER_LOAD_MS,
        timeoutMs: DEFAULT_WEB_NAV_TIMEOUT_MS,
      },
    ),
  );
}

/**
 * Canonical MCP safe Web `scanUrls` request builder shared by `layout_probe_scan` and `layout_probe_diff`.
 */
export function buildMcpWebScanUrlsRequest(
  urls: readonly string[],
  parsed: ParsedScanRequest,
  standards: McpStandardsParams,
  extra?: Partial<Pick<ScanTargetOptions, 'protectedInputPaths' | 'lang'>>,
): ScanTargetOptions {
  const baseAnalyzerOptions = buildAnalyzerOptionsFromInput(parsed, { includeMobile: false });
  const analyzerOptions =
    baseAnalyzerOptions || standards.guidelines !== undefined || standards.layoutSpec !== undefined
      ? ({
          ...(baseAnalyzerOptions ?? {}),
          ...(standards.guidelines !== undefined ? { guidelines: standards.guidelines } : {}),
          ...(standards.layoutSpec !== undefined ? { layoutSpec: standards.layoutSpec } : {}),
        } as AnalyzerOptions)
      : undefined;

  return {
    urls: [...urls],
    ...(parsed.explicitViewports ? { viewports: parsed.viewports } : {}),
    outDir: parsed.outDir,
    ...(extra?.protectedInputPaths ? { protectedInputPaths: extra.protectedInputPaths } : {}),
    captureScreenshots: parsed.outDir ? parsed.screenshots : 'never',
    captureCrops: Boolean(parsed.outDir) && parsed.captureCrops,
    analyzerOptions,
    lang: extra?.lang ?? parsed.lang,
    checkPillOptical: parsed.checkPillOptical,
    ...(parsed.extendedChecks !== undefined ? { extendedChecks: parsed.extendedChecks } : {}),
    ...(parsed.coverageMode !== undefined ? { coverageMode: parsed.coverageMode } : {}),
    ...(parsed.folds !== undefined ? { folds: parsed.folds } : {}),
    ...(parsed.fullPage !== undefined ? { fullPage: parsed.fullPage } : {}),
    ...(parsed.colorScheme !== undefined ? { colorScheme: parsed.colorScheme } : {}),
    ...(parsed.maxObservations !== undefined ? { maxObservations: parsed.maxObservations } : {}),
    ...(parsed.budgetMs !== undefined ? { budgetMs: parsed.budgetMs } : {}),
    ...(parsed.opticalV2 !== undefined ? { opticalV2: parsed.opticalV2 } : {}),
    ...(parsed.focusProbe !== undefined ? { focusProbe: parsed.focusProbe } : {}),
    ...(parsed.responsiveSweep !== undefined ? { responsiveSweep: parsed.responsiveSweep } : {}),
    ...(parsed.themeSwitchProbe !== undefined
      ? { themeSwitchProbe: parsed.themeSwitchProbe }
      : {}),
    ...(parsed.rootCause !== undefined ? { rootCause: parsed.rootCause } : {}),
    exploreLayers: parsed.exploreLayers,
    maxLayersPerPage: parsed.maxLayersPerPage,
    readySelector: parsed.readySelector,
    waitForFonts: parsed.waitForFonts,
    allowHttpErrorStatus: parsed.allowHttpErrorStatus,
    ...(parsed.allowServiceWorkers !== undefined
      ? { allowServiceWorkers: parsed.allowServiceWorkers }
      : {}),
    sharedSession: parsed.sharedSession,
    mobileEmulation: parsed.mobileEmulation,
    concurrency: parsed.concurrency,
    waitAfterLoadMs: parsed.waitAfterLoadMs,
    timeoutMs: parsed.timeoutMs,
  };
}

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
  const common = parseMcpSafeWebScanInput(args);
  const request = buildMcpWebScanUrlsRequest(urls, common, standards);

  const { results, reportJsonPath, reportHtmlPath, reportWriteErrors } = await scanUrls(
    request as ScanTargetOptions,
  );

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
