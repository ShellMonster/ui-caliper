import { resolve } from 'node:path';
import { validateGuidelineProfile } from '../../core/guidelines.js';
import type { ReportLang, ViewportPreset } from '../../core/types/base.js';
import type { AnalyzerOptions } from '../../core/types/config.js';
import type { GuidelineProfile } from '../../core/types/l1/guideline.js';
import type { LayoutSpec } from '../../core/types/l2/spec.js';
import type { ProtectedInput } from '../../runtime/node-pipeline.js';
import {
  buildAnalyzerOptionsFromInput,
  DEFAULT_WEB_NAV_TIMEOUT_MS,
  DEFAULT_WEB_WAIT_AFTER_LOAD_MS,
  parseBoundedNumber,
  parseCliNumber,
  parseMobileDensity,
  parseScanRequest,
  type ConfigFile,
} from '../request-schema.js';
import { readProtectedLayoutSpec } from './files.js';

export type ScanSubcommand = 'scan' | 'dev' | 'mobile' | 'macos';

export interface ParsedCliWebOptions {
  readonly readySelector?: string;
  readonly waitForFonts?: boolean;
  readonly allowHttpErrorStatus?: boolean;
  readonly sharedSession?: boolean;
  readonly mobileEmulation?: boolean;
  readonly concurrency?: number;
  readonly extendedChecks?: boolean;
}

export interface ParsedCliInvocation {
  readonly positionals: readonly string[];
  readonly webOptions: ParsedCliWebOptions;
  readonly explicitWebOnly083FlagsUsed: boolean;
  readonly viewports: readonly ViewportPreset[];
  readonly outDir?: string;
  readonly screenshots: 'always' | 'on-finding' | 'never';
  readonly captureCrops: boolean;
  readonly checkPillOptical: boolean;
  readonly maxCropsPerPage: number;
  readonly waitAfterLoadMs: number;
  readonly timeoutMs: number;
  readonly rawTimeoutMs: number;
  readonly explicitTimeout: boolean;
  readonly exploreLayers: boolean;
  readonly maxLayersPerPage: number;
  readonly lang?: ReportLang;
  readonly asJson: boolean;
  readonly openReport: boolean;
  readonly failOnFinding: boolean;
  readonly analyzerOptions?: AnalyzerOptions;
  readonly protectedInputPaths: readonly ProtectedInput[];
  readonly port?: number;
  readonly validatedPort?: number;
  readonly routesRaw: string;
  readonly devCwd: string;
  readonly mobilePlatform?: 'ios' | 'android';
  readonly serial?: string;
  readonly udid?: string;
  readonly iosDriver: 'auto' | 'wda' | 'idb';
  readonly wdaUrl?: string;
  readonly treePath?: string;
  readonly screenshotPath?: string;
  readonly validatedDensity?: number;
  readonly explicitMobileFlagsUsed: boolean;
  readonly captureJsonPath?: string;
  readonly macosPid?: number;
  readonly macosBundleId?: string;
  readonly macosWindowId?: number;
  readonly macosWindowTitle?: string;
  readonly macosIncludeScreenshot?: boolean;
  readonly macosGeometryMode?: 'clipped' | 'unclipped';
  readonly macosMaxDepth?: number;
  readonly macosMaxNodes?: number;
  readonly macosRedactInputValues?: boolean;
}

export async function parseCliScanArgs(
  subcommand: ScanSubcommand,
  rest: readonly string[],
  fileCfg: ConfigFile,
): Promise<ParsedCliInvocation> {
  const positionals: string[] = [];
  let viewportsRaw = fileCfg.viewports?.join(',') ?? '13inch,27inch-1080p';
  let outDir = fileCfg.outDir ?? './reports/latest';
  let screenshots: unknown = fileCfg.screenshots ?? 'on-finding';
  let captureCrops = fileCfg.captureCrops ?? true;
  let checkPillOptical = fileCfg.checkPillOptical ?? true;
  let maxCropsPerPage = fileCfg.maxCropsPerPage ?? 12;
  let readySelector = fileCfg.readySelector;
  let waitForFonts = fileCfg.waitForFonts;
  let allowHttpErrorStatus = fileCfg.allowHttpErrorStatus;
  let sharedSession = fileCfg.sharedSession;
  let mobileEmulation = fileCfg.mobileEmulation;
  let concurrency = fileCfg.concurrency;
  let extendedChecks = fileCfg.extendedChecks;
  let advisories: unknown = fileCfg.advisories;
  let surface: unknown = fileCfg.surface;
  let waitMs = fileCfg.waitMs ?? DEFAULT_WEB_WAIT_AFTER_LOAD_MS;
  let exploreLayers = fileCfg.exploreLayers ?? false;
  let maxLayersPerPage = fileCfg.maxLayersPerPage ?? 6;
  let guidelines: GuidelineProfile | undefined;
  let layoutSpec: LayoutSpec | undefined;
  const protectedInputPaths: ProtectedInput[] = [];
  let gridStepPx: number | undefined = fileCfg.gridStepPx;
  let minTouchTargetPx: number | undefined = fileCfg.minTouchTargetPx;
  let safeAreaTop: number | undefined = fileCfg.safeAreaTop;
  let safeAreaBottom: number | undefined = fileCfg.safeAreaBottom;
  let lang: unknown = fileCfg.lang;
  let asJson = false;
  let openReport = false;
  let failOnFinding = false;

  // Dev-only flags
  let port = fileCfg.port;
  let routesRaw = fileCfg.routes?.join(',') ?? '/';
  let devCwd = process.cwd();
  let timeoutMs =
    fileCfg.timeoutMs ?? (subcommand === 'scan' ? DEFAULT_WEB_NAV_TIMEOUT_MS : 30_000);

  // Mobile-only flags
  let mobilePlatform: 'ios' | 'android' | undefined;
  let serial: string | undefined;
  let udid: string | undefined;
  let iosDriver: 'auto' | 'wda' | 'idb' = 'auto';
  let wdaUrl: string | undefined;
  let treePath: string | undefined;
  let screenshotPath: string | undefined;
  let density: number | undefined;

  // macOS-only flags
  let captureJsonPath: string | undefined;
  let macosPid: number | undefined;
  let macosBundleId: string | undefined;
  let macosWindowId: number | undefined;
  let macosWindowTitle: string | undefined;
  let macosIncludeScreenshot: boolean | undefined;
  let macosGeometryMode: 'clipped' | 'unclipped' | undefined;
  let macosMaxDepth: number | undefined;
  let macosMaxNodes: number | undefined;
  let macosRedactInputValues: boolean | undefined;
  let explicitTimeout = false;
  let explicitMobileFlagsUsed = false;
  let explicitWebOnly083FlagsUsed = false;
  let cliExtendedChecks: boolean | undefined;

  const setMacosIncludeScreenshot = (nextValue: boolean): void => {
    if (macosIncludeScreenshot !== undefined && macosIncludeScreenshot !== nextValue) {
      throw new RangeError(
        'Conflicting --include-screenshot flags: cannot specify both true and false',
      );
    }
    macosIncludeScreenshot = nextValue;
  };

  const parseIncludeScreenshotValue = (raw: string): boolean => {
    const lowered = raw.toLowerCase();
    if (lowered === 'true') return true;
    if (lowered === 'false') return false;
    throw new RangeError(`--include-screenshot must be true or false (got "${raw}")`);
  };

  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i];
    const consumeFlagValue = (flag: string): string => {
      const next = rest[i + 1];
      if (next === undefined || next.trim().length === 0 || next.startsWith('-')) {
        throw new RangeError(
          next === undefined
            ? `Missing value for ${flag}`
            : `Missing value for ${flag} (unexpected token "${next}")`,
        );
      }
      i++;
      return next;
    };

    if (arg === '--viewports') {
      viewportsRaw = consumeFlagValue(arg);
    } else if (arg === '--out') {
      outDir = consumeFlagValue(arg);
    } else if (arg === '--screenshots') {
      screenshots = consumeFlagValue(arg);
    } else if (arg === '--no-crops') {
      captureCrops = false;
    } else if (arg === '--no-pill-optical') {
      checkPillOptical = false;
    } else if (arg === '--extended-checks') {
      if (cliExtendedChecks === false) {
        throw new RangeError(
          'Conflicting flags: cannot specify both --extended-checks and --no-extended-checks',
        );
      }
      explicitWebOnly083FlagsUsed = true;
      cliExtendedChecks = true;
      extendedChecks = true;
    } else if (arg === '--no-extended-checks') {
      if (cliExtendedChecks === true) {
        throw new RangeError(
          'Conflicting flags: cannot specify both --extended-checks and --no-extended-checks',
        );
      }
      explicitWebOnly083FlagsUsed = true;
      cliExtendedChecks = false;
      extendedChecks = false;
    } else if (arg === '--advisories') {
      explicitWebOnly083FlagsUsed = true;
      advisories = consumeFlagValue(arg).toLowerCase();
    } else if (arg === '--surface') {
      explicitWebOnly083FlagsUsed = true;
      surface = consumeFlagValue(arg).toLowerCase();
    } else if (arg === '--explore-layers') {
      exploreLayers = true;
    } else if (arg === '--max-layers') {
      maxLayersPerPage = parseCliNumber(consumeFlagValue(arg));
    } else if (arg === '--guidelines') {
      const profile = consumeFlagValue(arg);
      validateGuidelineProfile(profile);
      guidelines = profile;
    } else if (arg === '--layout-spec') {
      const loaded = await readProtectedLayoutSpec(consumeFlagValue(arg));
      protectedInputPaths.push(loaded.protectedInput);
      layoutSpec = loaded.spec;
    } else if (arg === '--grid-step') {
      gridStepPx = parseCliNumber(consumeFlagValue(arg));
    } else if (arg === '--min-touch-target') {
      explicitMobileFlagsUsed = true;
      minTouchTargetPx = parseCliNumber(consumeFlagValue(arg));
    } else if (arg === '--safe-area-top') {
      explicitMobileFlagsUsed = true;
      safeAreaTop = parseCliNumber(consumeFlagValue(arg));
    } else if (arg === '--safe-area-bottom') {
      explicitMobileFlagsUsed = true;
      safeAreaBottom = parseCliNumber(consumeFlagValue(arg));
    } else if (arg === '--platform') {
      explicitMobileFlagsUsed = true;
      const val = consumeFlagValue(arg).toLowerCase();
      if (val === 'ios' || val === 'android') {
        mobilePlatform = val;
      } else {
        throw new Error('--platform must be ios | android');
      }
    } else if (arg === '--serial') {
      explicitMobileFlagsUsed = true;
      serial = consumeFlagValue(arg);
    } else if (arg === '--udid') {
      explicitMobileFlagsUsed = true;
      udid = consumeFlagValue(arg);
    } else if (arg === '--ios-driver') {
      explicitMobileFlagsUsed = true;
      const val = consumeFlagValue(arg).toLowerCase();
      if (val === 'auto' || val === 'wda' || val === 'idb') {
        iosDriver = val;
      } else {
        throw new Error('--ios-driver must be auto | wda | idb');
      }
    } else if (arg === '--wda-url') {
      explicitMobileFlagsUsed = true;
      wdaUrl = consumeFlagValue(arg);
    } else if (arg === '--tree') {
      explicitMobileFlagsUsed = true;
      treePath = consumeFlagValue(arg);
    } else if (arg === '--capture') {
      captureJsonPath = consumeFlagValue(arg);
    } else if (arg === '--pid') {
      macosPid = parseCliNumber(consumeFlagValue(arg));
    } else if (arg === '--bundle-id') {
      macosBundleId = consumeFlagValue(arg);
    } else if (arg === '--window-id') {
      macosWindowId = parseCliNumber(consumeFlagValue(arg));
    } else if (arg === '--window-title') {
      macosWindowTitle = consumeFlagValue(arg);
    } else if (arg === '--include-screenshot') {
      const next = rest[i + 1];
      if (next !== undefined && !next.startsWith('-')) {
        setMacosIncludeScreenshot(parseIncludeScreenshotValue(rest[++i]));
      } else {
        setMacosIncludeScreenshot(true);
      }
    } else if (arg.startsWith('--include-screenshot=')) {
      setMacosIncludeScreenshot(
        parseIncludeScreenshotValue(arg.slice('--include-screenshot='.length)),
      );
    } else if (arg === '--no-include-screenshot') {
      setMacosIncludeScreenshot(false);
    } else if (arg === '--geometry-mode') {
      const val = consumeFlagValue(arg).toLowerCase();
      if (val === 'clipped' || val === 'unclipped') {
        macosGeometryMode = val;
      } else {
        throw new Error('--geometry-mode must be clipped | unclipped');
      }
    } else if (arg === '--max-depth') {
      macosMaxDepth = parseCliNumber(consumeFlagValue(arg));
    } else if (arg === '--max-nodes') {
      macosMaxNodes = parseCliNumber(consumeFlagValue(arg));
    } else if (arg === '--no-redact-inputs') {
      macosRedactInputValues = false;
    } else if (arg === '--screenshot') {
      screenshotPath = consumeFlagValue(arg);
    } else if (arg === '--density' || arg === '--scale') {
      explicitMobileFlagsUsed = true;
      density = parseCliNumber(consumeFlagValue(arg));
    } else if (arg === '--max-crops') {
      maxCropsPerPage = parseCliNumber(consumeFlagValue(arg));
    } else if (arg === '--ready-selector') {
      readySelector = consumeFlagValue(arg);
    } else if (arg === '--wait-for-fonts') {
      waitForFonts = true;
    } else if (arg === '--allow-http-error-status') {
      allowHttpErrorStatus = true;
    } else if (arg === '--shared-session') {
      sharedSession = true;
    } else if (arg === '--mobile-emulation') {
      mobileEmulation = true;
    } else if (arg === '--concurrency') {
      concurrency = parseCliNumber(consumeFlagValue(arg));
    } else if (arg === '--wait') {
      waitMs = parseCliNumber(consumeFlagValue(arg));
    } else if (arg === '--port') {
      port = parseCliNumber(consumeFlagValue(arg));
    } else if (arg === '--routes') {
      routesRaw = consumeFlagValue(arg);
    } else if (arg === '--cwd') {
      devCwd = resolve(consumeFlagValue(arg));
    } else if (arg === '--timeout') {
      explicitTimeout = true;
      timeoutMs = parseCliNumber(consumeFlagValue(arg));
    } else if (arg === '--lang') {
      lang = consumeFlagValue(arg).toLowerCase();
    } else if (arg === '--json') {
      asJson = true;
    } else if (arg === '--open') {
      openReport = true;
    } else if (arg === '--fail-on-finding') {
      failOnFinding = true;
    } else if (!arg.startsWith('-')) {
      positionals.push(arg);
    } else {
      throw new Error(`Unknown flag: ${arg}`);
    }
  }

  const webOptions: ParsedCliWebOptions = {
    readySelector,
    waitForFonts,
    allowHttpErrorStatus,
    sharedSession,
    mobileEmulation,
    concurrency,
    extendedChecks,
  };
  const parsedRequest = parseScanRequest({
    ...webOptions,
    viewports: viewportsRaw,
    outDir,
    screenshots,
    captureCrops,
    checkPillOptical,
    maxCropsPerPage,
    waitAfterLoadMs: waitMs,
    timeoutMs: subcommand === 'macos' ? undefined : timeoutMs,
    exploreLayers,
    maxLayersPerPage,
    gridStepPx,
    minTouchTargetPx,
    safeAreaTop,
    safeAreaBottom,
    lang,
    advisories,
    surface,
  });
  const validatedPort = parseBoundedNumber(port, 'port', 1024, 65_535, true);
  const validatedDensity =
    mobilePlatform === 'android'
      ? parseMobileDensity(density, 'android')
      : mobilePlatform === 'ios'
        ? parseMobileDensity(density, 'ios')
        : parseBoundedNumber(density, 'density', Number.MIN_VALUE, 10);

  const baseOptions = buildAnalyzerOptionsFromInput(parsedRequest, {
    includeMobile: subcommand !== 'macos',
  });
  const analyzerOptions: AnalyzerOptions | undefined =
    guidelines || layoutSpec ? { ...baseOptions, guidelines, layoutSpec } : baseOptions;

  return {
    positionals,
    webOptions,
    explicitWebOnly083FlagsUsed,
    viewports: parsedRequest.viewports,
    outDir: parsedRequest.outDir,
    screenshots: parsedRequest.screenshots,
    captureCrops: parsedRequest.captureCrops,
    checkPillOptical: parsedRequest.checkPillOptical,
    maxCropsPerPage: parsedRequest.maxCropsPerPage,
    waitAfterLoadMs: parsedRequest.waitAfterLoadMs,
    timeoutMs: parsedRequest.timeoutMs,
    rawTimeoutMs: timeoutMs,
    explicitTimeout,
    exploreLayers: parsedRequest.exploreLayers,
    maxLayersPerPage: parsedRequest.maxLayersPerPage,
    lang: parsedRequest.lang,
    asJson,
    openReport,
    failOnFinding,
    analyzerOptions,
    protectedInputPaths,
    port,
    validatedPort,
    routesRaw,
    devCwd,
    mobilePlatform,
    serial,
    udid,
    iosDriver,
    wdaUrl,
    treePath,
    screenshotPath,
    validatedDensity,
    explicitMobileFlagsUsed,
    captureJsonPath,
    macosPid,
    macosBundleId,
    macosWindowId,
    macosWindowTitle,
    macosIncludeScreenshot,
    macosGeometryMode,
    macosMaxDepth,
    macosMaxNodes,
    macosRedactInputValues,
  };
}
