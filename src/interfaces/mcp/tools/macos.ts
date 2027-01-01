import { MacOSCaptureAdapterError } from '../../../adapters/macos/index.js';
import {
  scanMacOSWindow,
  summarizeMacOSCaptureError,
  summarizeMacOSEvidence,
  type MacOSAnalyzerOptions,
} from '../../../adapters/macos/scan.js';
import { buildCompactMcpScanPayload } from '../../coverage-output.js';
import {
  buildAnalyzerOptionsFromInput,
  parseBoundedNumber,
  parseScanRequest,
} from '../../request-schema.js';
import {
  McpInvalidParamsError,
  optionalMcpBoolean,
  optionalMcpString,
  withInvalidParams,
  type McpPaginationParams,
  type McpStandardsParams,
} from '../protocol.js';
import { assertAllowedMcpKeys } from '../schemas.js';

export async function executeMcpMacOSScanTool(
  id: unknown,
  args: Record<string, unknown>,
  standards: McpStandardsParams,
  pagination: McpPaginationParams,
): Promise<Record<string, unknown>> {
  const parsed = withInvalidParams(() => {
    assertAllowedMcpKeys('layout_probe_macos_scan', args);

    const captureJsonPath = optionalMcpString(args, 'captureJsonPath');
    const screenshotPath = optionalMcpString(args, 'screenshotPath');
    const pid = parseBoundedNumber(args.pid, 'pid', 1, 2_147_483_647, true);
    const bundleId = optionalMcpString(args, 'bundleId');
    const windowId = parseBoundedNumber(args.windowId, 'windowId', 1, 4_294_967_295, true);
    const windowTitle = optionalMcpString(args, 'windowTitle');
    const includeScreenshot = optionalMcpBoolean(args, 'includeScreenshot');
    const maxDepth = parseBoundedNumber(args.maxDepth, 'maxDepth', 1, 64, true);
    const maxNodes = parseBoundedNumber(args.maxNodes, 'maxNodes', 1, 10_000, true);
    const redactInputValues = optionalMcpBoolean(args, 'redactInputValues');
    const timeoutMs = parseBoundedNumber(args.timeoutMs, 'timeoutMs', 100, 60_000, true);

    const geometryRectMode = ((): 'clipped' | 'unclipped' | undefined => {
      if (args.geometryRectMode === undefined) return undefined;
      if (args.geometryRectMode !== 'clipped' && args.geometryRectMode !== 'unclipped') {
        throw new McpInvalidParamsError('geometryRectMode must be "clipped" or "unclipped"');
      }
      return args.geometryRectMode;
    })();

    const hasLiveTarget = pid !== undefined || bundleId !== undefined || windowId !== undefined;
    const hasLiveOnly =
      hasLiveTarget ||
      windowTitle !== undefined ||
      includeScreenshot !== undefined ||
      maxDepth !== undefined ||
      maxNodes !== undefined;

    if (captureJsonPath !== undefined && hasLiveOnly) {
      throw new McpInvalidParamsError(
        'Cannot combine offline captureJsonPath with live target options (pid, bundleId, windowId, windowTitle, includeScreenshot, maxDepth, maxNodes)',
      );
    }
    if (screenshotPath !== undefined && captureJsonPath === undefined) {
      throw new McpInvalidParamsError('screenshotPath requires captureJsonPath in offline mode');
    }
    if (captureJsonPath === undefined && !hasLiveTarget) {
      throw new McpInvalidParamsError(
        'Provide either captureJsonPath (offline) or an explicit live target (pid, bundleId, or windowId)',
      );
    }

    const advisories = ((): 'off' | 'craft' | undefined => {
      if (args.advisories === undefined) return undefined;
      if (args.advisories !== 'off' && args.advisories !== 'craft') {
        throw new McpInvalidParamsError('advisories for macOS scans must be "off" or "craft"');
      }
      return args.advisories;
    })();

    const common = parseScanRequest(
      {
        outDir: args.outDir,
        captureCrops: args.captureCrops,
        checkPillOptical: args.checkPillOptical,
        gridStepPx: args.gridStep,
        advisories,
        lang: args.lang,
      },
      {},
    );

    return {
      captureJsonPath,
      screenshotPath,
      pid,
      bundleId,
      windowId,
      windowTitle,
      includeScreenshot,
      geometryRectMode,
      maxDepth,
      maxNodes,
      redactInputValues,
      timeoutMs,
      common,
    };
  });

  const macosAnalyzerOptions = {
    ...buildAnalyzerOptionsFromInput(parsed.common, { includeMobile: false }),
    ...standards,
  };

  try {
    const outcome = await scanMacOSWindow({
      captureJsonPath: parsed.captureJsonPath,
      screenshotPath: parsed.screenshotPath,
      pid: parsed.pid,
      bundleId: parsed.bundleId,
      windowId: parsed.windowId,
      windowTitle: parsed.windowTitle,
      includeScreenshot: parsed.includeScreenshot,
      geometryRectMode: parsed.geometryRectMode,
      maxDepth: parsed.maxDepth,
      maxNodes: parsed.maxNodes,
      redactInputValues: parsed.redactInputValues,
      timeoutMs: parsed.timeoutMs,
      outDir: parsed.common.outDir,
      captureScreenshots: parsed.common.outDir ? parsed.common.screenshots : 'never',
      captureCrops: Boolean(parsed.common.outDir) && parsed.common.captureCrops,
      analyzerOptions: macosAnalyzerOptions as MacOSAnalyzerOptions,
      lang: parsed.common.lang,
      checkPillOptical: parsed.common.checkPillOptical,
      cropOptions: { maxCropsPerPage: parsed.common.maxCropsPerPage },
    });

    const reportWriteErrors = outcome.reportWriteErrors ?? [];
    const hasReportWriteErrors = reportWriteErrors.length > 0;
    const compact = buildCompactMcpScanPayload(outcome.results, {
      fallbackPlatform: 'macos',
      ...pagination,
      reportJsonPath: outcome.reportJsonPath,
      reportHtmlPath: outcome.reportHtmlPath,
      lang: parsed.common.lang,
      includeDeviceMeta: true,
      includeScreenshotPath: true,
      extraFields: {
        ok: !hasReportWriteErrors,
        platform: 'macos',
        unit: 'pt',
        degraded: outcome.degraded,
        macos: summarizeMacOSEvidence(outcome),
        ...(hasReportWriteErrors
          ? {
              reportWriteErrors,
              error: {
                code: 'report_write_failed',
                message: reportWriteErrors.join('; '),
              },
            }
          : {}),
      },
    });

    return {
      jsonrpc: '2.0',
      id,
      result: {
        content: [{ type: 'text', text: JSON.stringify(compact) }],
        isError: hasReportWriteErrors || compact.allFailed === true,
      },
    };
  } catch (err) {
    if (err instanceof MacOSCaptureAdapterError) {
      return {
        jsonrpc: '2.0',
        id,
        result: {
          content: [
            {
              type: 'text',
              text: JSON.stringify(summarizeMacOSCaptureError(err, parsed.common.lang)),
            },
          ],
          isError: true,
        },
      };
    }
    throw err;
  }
}
