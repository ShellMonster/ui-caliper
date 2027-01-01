import { scanMobileTarget } from '../../../adapters/mobile.js';
import type { AnalyzerOptions } from '../../../core/types/config.js';
import { buildCompactMcpScanPayload } from '../../coverage-output.js';
import {
  buildAnalyzerOptionsFromInput,
  parseMobileDensity,
  parseScanRequest,
} from '../../request-schema.js';
import {
  McpInvalidParamsError,
  optionalMcpString,
  withInvalidParams,
  type McpPaginationParams,
  type McpStandardsParams,
} from '../protocol.js';
import { assertAllowedMcpKeys } from '../schemas.js';

export async function executeMcpMobileScanTool(
  id: unknown,
  args: Record<string, unknown>,
  standards: McpStandardsParams,
  pagination: McpPaginationParams,
): Promise<Record<string, unknown>> {
  withInvalidParams(() => assertAllowedMcpKeys('layout_probe_mobile_scan', args));
  const platform = withInvalidParams(() => {
    if (args.platform !== 'ios' && args.platform !== 'android') {
      throw new McpInvalidParamsError('platform must be "ios" or "android"');
    }
    return args.platform;
  });
  const advisories = withInvalidParams(() => {
    if (args.advisories === undefined) return undefined;
    if (args.advisories !== 'off' && args.advisories !== 'craft') {
      throw new McpInvalidParamsError('advisories for mobile scans must be "off" or "craft"');
    }
    return args.advisories;
  });
  const common = withInvalidParams(() =>
    parseScanRequest(
      {
        outDir: args.outDir,
        captureCrops: args.captureCrops,
        checkPillOptical: args.checkPillOptical,
        timeoutMs: args.timeoutMs,
        gridStepPx: args.gridStep,
        minTouchTargetPx: args.minTouchTarget,
        safeAreaTop: args.safeAreaTop,
        safeAreaBottom: args.safeAreaBottom,
        advisories,
        lang: args.lang,
      },
      { timeoutMs: 15_000 },
    ),
  );
  const iosDriver = withInvalidParams(() => {
    if (args.iosDriver === undefined) return 'auto' as const;
    if (args.iosDriver !== 'auto' && args.iosDriver !== 'wda' && args.iosDriver !== 'idb') {
      throw new McpInvalidParamsError('iosDriver must be "auto", "wda", or "idb"');
    }
    return args.iosDriver;
  });
  const density = withInvalidParams(() => parseMobileDensity(args.density, platform, 'density'));
  const mobileAnalyzerOptions = {
    ...buildAnalyzerOptionsFromInput(common, { includeMobile: true }),
    ...standards,
  };

  const { results, reportJsonPath, reportHtmlPath, reportWriteErrors } =
    await scanMobileTarget({
      platform,
      serial: optionalMcpString(args, 'serial'),
      udid: optionalMcpString(args, 'udid'),
      iosDriver,
      wdaUrl: optionalMcpString(args, 'wdaUrl'),
      treePath: optionalMcpString(args, 'treePath'),
      screenshotPath: optionalMcpString(args, 'screenshotPath'),
      density,
      scaleFactor: density,
      outDir: common.outDir,
      captureScreenshots: common.outDir ? common.screenshots : 'never',
      captureCrops: Boolean(common.outDir) && common.captureCrops,
      analyzerOptions: mobileAnalyzerOptions as AnalyzerOptions,
      lang: common.lang,
      checkPillOptical: common.checkPillOptical,
      cropOptions: { maxCropsPerPage: common.maxCropsPerPage },
      timeoutMs: common.timeoutMs,
    });

  const writeErrors = reportWriteErrors ?? [];
  const hasReportWriteErrors = writeErrors.length > 0;
  const compact = buildCompactMcpScanPayload(results, {
    fallbackPlatform: platform,
    ...pagination,
    reportJsonPath,
    reportHtmlPath,
    lang: common.lang,
    includeDeviceMeta: true,
    includeLayer: true,
    includeScreenshotPath: true,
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
