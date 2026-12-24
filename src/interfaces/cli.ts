#!/usr/bin/env node
import { MacOSCaptureAdapterError } from '../adapters/macos/index.js';
import {
  formatMacOSCaptureErrorGuidance,
  scanMacOSWindow,
  summarizeMacOSCaptureError,
  type MacOSScanOutcome,
} from '../adapters/macos/scan.js';
import { scanMobileTarget } from '../adapters/mobile.js';
import { scanUrls, type ScanTargetOptions } from '../adapters/web/browser.js';
import { runDevAndScan, type DevScanOptions } from '../adapters/web/dev-runner.js';
import type { AnalyzerOptions } from '../core/types/config.js';
import type { MacOSAnalyzerOptions } from '../adapters/macos/scan.js';
import type { ScanView } from '../core/types/scan.js';
import { shouldFailCliRun } from './cli/exit.js';
import { runConsistencySubcommand } from './cli/consistency-cmd.js';
import { loadOptionalConfig, openFileInBrowser, writeDefaultConfigFile } from './cli/files.js';
import { printHelp } from './cli/help.js';
import { parseCliScanArgs, type ScanSubcommand } from './cli/parse-argv.js';
import { printDoctorSummary, printScanSummary } from './cli/summary.js';
import { runTokensSubcommand } from './cli/tokens-cmd.js';
import { runDoctor } from './mcp/doctor.js';
import { startStdioMcpServer } from './mcp/stdio.js';
import { parseBoundedNumber } from './request-schema.js';
import { readPackageVersion } from './version.js';

export { loadOptionalConfig };

async function main() {
  const argv = process.argv.slice(2);
  const isVersionFlag = (a: string) => a === '--version' || a === '-V';
  if (
    (argv.length === 1 && isVersionFlag(argv[0])) ||
    (argv.length === 2 &&
      ((isVersionFlag(argv[0]) && argv[1] === '--json') ||
        (argv[0] === '--json' && isVersionFlag(argv[1]))))
  ) {
    const version = readPackageVersion('0.0.0');
    console.log(argv.includes('--json') ? JSON.stringify({ version }, null, 2) : version);
    return;
  }
  if (argv.length === 0 || argv.includes('--help') || argv.includes('-h')) {
    printHelp();
    return;
  }

  const first = argv[0];
  const subcommand = [
    'scan',
    'dev',
    'mobile',
    'macos',
    'tokens',
    'consistency',
    'doctor',
    'init',
    'mcp',
  ].includes(first)
    ? first
    : 'scan';
  const rest = subcommand === first ? argv.slice(1) : argv;

  if (subcommand === 'mcp') {
    await startStdioMcpServer();
    return;
  }

  if (subcommand === 'tokens') {
    await runTokensSubcommand(rest);
    return;
  }

  if (subcommand === 'consistency') {
    await runConsistencySubcommand(rest);
    return;
  }

  if (subcommand === 'doctor') {
    const asJson = rest.includes('--json');
    const diag = await runDoctor();
    printDoctorSummary(diag, asJson);
    if (!diag.ok) process.exitCode = 1;
    return;
  }

  if (subcommand === 'init') {
    const unknownInitArgs = rest.filter((arg) => arg !== '--force');
    if (unknownInitArgs.length > 0) {
      throw new Error(`Unknown option for init: ${unknownInitArgs[0]}`);
    }
    const targetPath = await writeDefaultConfigFile(process.cwd(), rest.includes('--force'));
    console.log(`[caliper init] 已创建配置文件：${targetPath}`);
    console.log(`[caliper init] 接下来可直接运行：caliper dev "pnpm dev" --port 5173 --open`);
    return;
  }

  const fileCfg = await loadOptionalConfig(process.cwd());
  const parsed = await parseCliScanArgs(subcommand as ScanSubcommand, rest, fileCfg);

  let scanOutcome: {
    results: ScanView[];
    reportJsonPath?: string;
    reportHtmlPath?: string;
    reportWriteErrors?: readonly string[];
  };
  let macosOutcome: MacOSScanOutcome | undefined;

  if (subcommand === 'macos') {
    if (parsed.positionals.length > 0) {
      throw new RangeError(
        `caliper macos does not accept unexpected positional arguments: ${parsed.positionals.join(' ')}`,
      );
    }
    if (parsed.explicitMobileFlagsUsed) {
      throw new RangeError(
        'Mobile-only flags (--platform, --serial, --udid, --ios-driver, --wda-url, --tree, --density, --min-touch-target, --safe-area-top, --safe-area-bottom) are not supported by caliper macos',
      );
    }
    if (parsed.explicitWebOnly083FlagsUsed) {
      throw new RangeError(
        'Web-only flags (--extended-checks, --coverage-mode, --folds, --full-page, --color-scheme, --consent-mode, --storage-state, --cdp-url, --max-observations, --budget-ms, --optical-v2, --focus-probe, --responsive-sweep, --root-cause, --advisories, --surface) are not supported by caliper macos',
      );
    }
    const validatedPid = parseBoundedNumber(parsed.macosPid, 'pid', 1, 2_147_483_647, true);
    const validatedWindowId = parseBoundedNumber(
      parsed.macosWindowId,
      'windowId',
      1,
      4_294_967_295,
      true,
    );
    const validatedMaxDepth = parseBoundedNumber(parsed.macosMaxDepth, 'maxDepth', 1, 64, true);
    const validatedMaxNodes = parseBoundedNumber(parsed.macosMaxNodes, 'maxNodes', 1, 10_000, true);
    const macosTimeoutMs = parsed.explicitTimeout
      ? parseBoundedNumber(parsed.rawTimeoutMs, 'timeoutMs', 100, 60_000, true)
      : undefined;

    if (!parsed.asJson) {
      console.log(
        `[caliper macos] scanning (${parsed.captureJsonPath ? `offline capture: ${parsed.captureJsonPath}` : 'live window'})...`,
      );
    }
    try {
      macosOutcome = await scanMacOSWindow({
        captureJsonPath: parsed.captureJsonPath,
        screenshotPath: parsed.screenshotPath,
        pid: validatedPid,
        bundleId: parsed.macosBundleId,
        windowId: validatedWindowId,
        windowTitle: parsed.macosWindowTitle,
        includeScreenshot: parsed.macosIncludeScreenshot,
        geometryRectMode: parsed.macosGeometryMode,
        maxDepth: validatedMaxDepth,
        maxNodes: validatedMaxNodes,
        redactInputValues: parsed.macosRedactInputValues,
        timeoutMs: macosTimeoutMs,
        protectedInputPaths: parsed.protectedInputPaths,
        outDir: parsed.outDir,
        captureScreenshots: parsed.screenshots,
        captureCrops: parsed.captureCrops,
        cropOptions: { maxCropsPerPage: parsed.maxCropsPerPage },
        analyzerOptions: parsed.analyzerOptions as MacOSAnalyzerOptions | undefined,
        lang: parsed.lang,
        checkPillOptical: parsed.checkPillOptical,
      });
      scanOutcome = macosOutcome;
    } catch (err) {
      if (err instanceof MacOSCaptureAdapterError) {
        if (parsed.asJson) {
          console.log(JSON.stringify(summarizeMacOSCaptureError(err, parsed.lang), null, 2));
        } else {
          console.error(`[caliper macos] error (${err.code}): ${err.message}`);
          console.error(
            `[caliper macos] guidance: ${formatMacOSCaptureErrorGuidance(err, parsed.lang)}`,
          );
        }
        process.exitCode = 1;
        return;
      }
      throw err;
    }
  } else if (subcommand === 'mobile') {
    if (parsed.explicitWebOnly083FlagsUsed) {
      throw new RangeError(
        'Web-only flags (--extended-checks, --coverage-mode, --folds, --full-page, --color-scheme, --consent-mode, --storage-state, --cdp-url, --max-observations, --budget-ms, --optical-v2, --focus-probe, --responsive-sweep, --root-cause, --advisories, --surface) are not supported by caliper mobile',
      );
    }
    if (!parsed.mobilePlatform) {
      throw new Error('caliper mobile requires --platform ios | android');
    }
    if (!parsed.asJson) {
      console.log(
        `[caliper mobile] scanning ${parsed.mobilePlatform} (${parsed.treePath ? `offline dump: ${parsed.treePath}` : 'live device'})...`,
      );
    }
    scanOutcome = await scanMobileTarget({
      platform: parsed.mobilePlatform,
      serial: parsed.serial,
      udid: parsed.udid,
      iosDriver: parsed.iosDriver,
      wdaUrl: parsed.wdaUrl,
      treePath: parsed.treePath,
      screenshotPath: parsed.screenshotPath,
      density: parsed.validatedDensity,
      scaleFactor: parsed.validatedDensity,
      protectedInputPaths: parsed.protectedInputPaths,
      outDir: parsed.outDir,
      captureScreenshots: parsed.screenshots,
      captureCrops: parsed.captureCrops,
      cropOptions: { maxCropsPerPage: parsed.maxCropsPerPage },
      analyzerOptions: parsed.analyzerOptions as AnalyzerOptions | undefined,
      checkPillOptical: parsed.checkPillOptical,
      timeoutMs: parsed.timeoutMs,
    });
  } else if (subcommand === 'dev') {
    if (parsed.explicitMobileFlagsUsed) {
      throw new RangeError(
        'Mobile-only flags (--platform, --serial, --udid, --ios-driver, --wda-url, --tree, --density, --min-touch-target, --safe-area-top, --safe-area-bottom) are not supported by caliper dev (use `caliper mobile` instead)',
      );
    }
    if (parsed.explicitMacosFlagsUsed) {
      throw new RangeError(
        'macOS-only flags (--capture, --pid, --bundle-id, --window-id, --window-title, --include-screenshot, --geometry-mode, --max-depth, --max-nodes, --no-redact-inputs) are not supported by caliper dev (use `caliper macos` instead)',
      );
    }
    if (parsed.explicitNativeScreenshotFlagUsed) {
      throw new RangeError(
        'Native offline flag --screenshot <file> is not supported by caliper dev (use --screenshots always|on-finding|never for Web, or `caliper mobile` / `caliper macos` for offline native screenshots)',
      );
    }
    const devCommand = parsed.positionals[0] ?? fileCfg.devCommand;
    if (!devCommand) {
      throw new Error('caliper dev requires a server command, e.g. caliper dev "pnpm dev" --port 5173');
    }
    if (!parsed.validatedPort) {
      throw new Error('caliper dev requires --port <port> (or "port" in caliper.config.json)');
    }
    const routes = parsed.routesRaw
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (!parsed.asJson) {
      console.log(
        `[caliper dev] starting "${devCommand}" on port ${parsed.port} for ${routes.length} route(s)...`,
      );
    }
    scanOutcome = await runDevAndScan({
      ...parsed.webOptions,
      command: devCommand,
      port: parsed.validatedPort,
      cwd: parsed.devCwd,
      routes,
      timeoutMs: parsed.timeoutMs,
      viewports: parsed.webOptions.cdpUrl && !parsed.explicitViewports ? undefined : parsed.viewports,
      protectedInputPaths: parsed.protectedInputPaths,
      outDir: parsed.outDir,
      captureScreenshots: parsed.screenshots,
      captureCrops: parsed.captureCrops,
      analyzerOptions: parsed.analyzerOptions as DevScanOptions['analyzerOptions'],
      checkPillOptical: parsed.checkPillOptical,
      exploreLayers: parsed.exploreLayers,
      maxLayersPerPage: parsed.maxLayersPerPage,
      cropOptions: { maxCropsPerPage: parsed.maxCropsPerPage },
      waitAfterLoadMs: parsed.waitAfterLoadMs,
    });
  } else {
    if (parsed.explicitMobileFlagsUsed) {
      throw new RangeError(
        'Mobile-only flags (--platform, --serial, --udid, --ios-driver, --wda-url, --tree, --density, --min-touch-target, --safe-area-top, --safe-area-bottom) are not supported by caliper scan (use `caliper mobile` instead)',
      );
    }
    if (parsed.explicitMacosFlagsUsed) {
      throw new RangeError(
        'macOS-only flags (--capture, --pid, --bundle-id, --window-id, --window-title, --include-screenshot, --geometry-mode, --max-depth, --max-nodes, --no-redact-inputs) are not supported by caliper scan (use `caliper macos` instead)',
      );
    }
    if (parsed.explicitDevFlagsUsed) {
      throw new RangeError(
        'Dev-only flags (--port, --routes, --cwd) are not supported by caliper scan (use `caliper dev` instead)',
      );
    }
    if (parsed.explicitNativeScreenshotFlagUsed) {
      throw new RangeError(
        'Native offline flag --screenshot <file> is not supported by caliper scan (use --screenshots always|on-finding|never for Web, or `caliper mobile` / `caliper macos` for offline native screenshots)',
      );
    }
    if (parsed.positionals.length === 0) {
      throw new Error('At least one URL is required. Run with --help for usage.');
    }
    if (!parsed.asJson) {
      console.log(
        `[caliper scan] scanning ${parsed.positionals.length} URL(s) across ${parsed.viewports.map((v) => `${v.id}(${v.width}x${v.height})`).join(', ')}...`,
      );
    }
    scanOutcome = await scanUrls({
      ...parsed.webOptions,
      urls: parsed.positionals,
      viewports: parsed.webOptions.cdpUrl && !parsed.explicitViewports ? undefined : parsed.viewports,
      protectedInputPaths: parsed.protectedInputPaths,
      outDir: parsed.outDir,
      captureScreenshots: parsed.screenshots,
      captureCrops: parsed.captureCrops,
      analyzerOptions: parsed.analyzerOptions as ScanTargetOptions['analyzerOptions'],
      checkPillOptical: parsed.checkPillOptical,
      exploreLayers: parsed.exploreLayers,
      maxLayersPerPage: parsed.maxLayersPerPage,
      cropOptions: { maxCropsPerPage: parsed.maxCropsPerPage },
      waitAfterLoadMs: parsed.waitAfterLoadMs,
      timeoutMs: parsed.timeoutMs,
    });
  }

  const { totalFindings, totalErrors, hasReportWriteErrors } = printScanSummary(
    scanOutcome.results,
    scanOutcome.reportJsonPath,
    scanOutcome.reportHtmlPath,
    scanOutcome.reportWriteErrors,
    parsed.asJson,
    parsed.lang,
    macosOutcome,
  );

  if (parsed.openReport && scanOutcome.reportHtmlPath) {
    openFileInBrowser(scanOutcome.reportHtmlPath);
  }

  if (
    shouldFailCliRun({
      totalFindings,
      totalErrors,
      hasReportWriteErrors,
      failOnFinding: parsed.failOnFinding,
    })
  ) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error('[caliper] error:', err instanceof Error ? err.message : err);
  process.exitCode = 1;
});
