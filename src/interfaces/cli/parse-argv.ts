import { resolve } from 'node:path';
import type { LayoutSpec } from '../../core/types/l2/spec.js';
import type { ReportLang, ViewportPreset } from '../../core/types/base.js';
import type { AnalyzerOptions } from '../../core/types/config.js';
import type { GuidelineProfile } from '../../core/types/l1/guideline.js';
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
  type WebRequestOptions,
} from '../request-schema.js';

export type ScanSubcommand = 'scan' | 'dev' | 'mobile' | 'macos';

export type ParsedCliWebOptions = WebRequestOptions;

export interface ParsedCliInvocation {
  readonly positionals: readonly string[];
  readonly webOptions: ParsedCliWebOptions;
  readonly explicitWebCliFlagsUsed: boolean;
  readonly explicitWebOnlyExtendedFlagsUsed: boolean;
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
  readonly explicitViewports: boolean;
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
  readonly explicitMacosFlagsUsed: boolean;
  readonly explicitDevFlagsUsed: boolean;
  readonly explicitNativeScreenshotFlagUsed: boolean;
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
  let explicitViewports = fileCfg.viewports !== undefined;
  let viewportsRaw = fileCfg.viewports?.join(',') ?? '13inch,27inch-1080p';
  let outDir = fileCfg.outDir ?? './reports/latest';
  let screenshots: unknown = fileCfg.screenshots ?? 'on-finding';
  let captureCrops = fileCfg.captureCrops ?? true;
  let checkPillOptical = fileCfg.checkPillOptical ?? true;
  let maxCropsPerPage = fileCfg.maxCropsPerPage ?? 12;
  let readySelector = fileCfg.readySelector;
  let waitForFonts = fileCfg.waitForFonts;
  let allowHttpErrorStatus = fileCfg.allowHttpErrorStatus;
  let allowServiceWorkers = fileCfg.allowServiceWorkers;
  let sharedSession = fileCfg.sharedSession;
  let mobileEmulation = fileCfg.mobileEmulation;
  let concurrency = fileCfg.concurrency;
  let extendedChecks = fileCfg.extendedChecks;
  let coverageMode: unknown = fileCfg.coverageMode;
  let folds: unknown = fileCfg.folds;
  let fullPage = fileCfg.fullPage;
  let colorScheme: unknown = fileCfg.colorScheme;
  let cdpUrl = fileCfg.cdpUrl;
  let storageState = fileCfg.storageState;
  let consentMode: unknown = fileCfg.consentMode;
  let maxObservations: unknown = fileCfg.maxObservations;
  let budgetMs: unknown = fileCfg.budgetMs;
  let opticalV2 = fileCfg.opticalV2;
  let focusProbe = fileCfg.focusProbe;
  let responsiveSweep = fileCfg.responsiveSweep;
  let themeSwitchProbe = fileCfg.themeSwitchProbe;
  let rootCause = fileCfg.rootCause;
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
  let explicitMacosFlagsUsed = false;
  let explicitDevFlagsUsed = false;
  let explicitNativeScreenshotFlagUsed = false;
  let explicitWebCliFlagsUsed = false;
  let explicitWebOnlyExtendedFlagsUsed = false;
  const cliBoolFlags = new Map<string, boolean>();
  const setCliBool = (name: string, nextValue: boolean, webOnly = false): boolean => {
    const prev = cliBoolFlags.get(name);
    if (prev !== undefined && prev !== nextValue) {
      throw new RangeError(
        `Conflicting flags: cannot specify both --${name} and --no-${name}`,
      );
    }
    cliBoolFlags.set(name, nextValue);
    if (webOnly) explicitWebOnlyExtendedFlagsUsed = true;
    return nextValue;
  };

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
      explicitViewports = true;
      explicitWebCliFlagsUsed = true;
      viewportsRaw = consumeFlagValue(arg);
    } else if (arg === '--out') {
      outDir = consumeFlagValue(arg);
    } else if (arg === '--screenshots') {
      screenshots = consumeFlagValue(arg);
    } else if (arg === '--crops') {
      captureCrops = setCliBool('crops', true);
    } else if (arg === '--no-crops') {
      captureCrops = setCliBool('crops', false);
    } else if (arg === '--pill-optical') {
      checkPillOptical = setCliBool('pill-optical', true);
    } else if (arg === '--no-pill-optical') {
      checkPillOptical = setCliBool('pill-optical', false);
    } else if (arg === '--extended-checks') {
      extendedChecks = setCliBool('extended-checks', true, true);
    } else if (arg === '--no-extended-checks') {
      extendedChecks = setCliBool('extended-checks', false, true);
    } else if (arg === '--coverage-mode') {
      explicitWebOnlyExtendedFlagsUsed = true;
      coverageMode = consumeFlagValue(arg).toLowerCase();
    } else if (arg === '--folds') {
      explicitWebOnlyExtendedFlagsUsed = true;
      folds = parseCliNumber(consumeFlagValue(arg));
    } else if (arg === '--full-page') {
      fullPage = setCliBool('full-page', true, true);
    } else if (arg === '--no-full-page') {
      fullPage = setCliBool('full-page', false, true);
    } else if (arg === '--color-scheme') {
      explicitWebOnlyExtendedFlagsUsed = true;
      colorScheme = consumeFlagValue(arg).toLowerCase();
    } else if (arg === '--consent-mode') {
      explicitWebOnlyExtendedFlagsUsed = true;
      consentMode = consumeFlagValue(arg).toLowerCase();
    } else if (arg === '--storage-state') {
      explicitWebOnlyExtendedFlagsUsed = true;
      storageState = consumeFlagValue(arg);
    } else if (arg === '--cdp-url') {
      explicitWebOnlyExtendedFlagsUsed = true;
      cdpUrl = consumeFlagValue(arg);
    } else if (arg === '--max-observations') {
      explicitWebOnlyExtendedFlagsUsed = true;
      maxObservations = parseCliNumber(consumeFlagValue(arg));
    } else if (arg === '--budget-ms') {
      explicitWebOnlyExtendedFlagsUsed = true;
      budgetMs = parseCliNumber(consumeFlagValue(arg));
    } else if (arg === '--optical-v2') {
      opticalV2 = setCliBool('optical-v2', true, true);
    } else if (arg === '--no-optical-v2') {
      opticalV2 = setCliBool('optical-v2', false, true);
    } else if (arg === '--focus-probe') {
      focusProbe = setCliBool('focus-probe', true, true);
    } else if (arg === '--no-focus-probe') {
      focusProbe = setCliBool('focus-probe', false, true);
    } else if (arg === '--responsive-sweep') {
      responsiveSweep = setCliBool('responsive-sweep', true, true);
    } else if (arg === '--no-responsive-sweep') {
      responsiveSweep = setCliBool('responsive-sweep', false, true);
    } else if (arg === '--theme-switch-probe') {
      themeSwitchProbe = setCliBool('theme-switch-probe', true, true);
    } else if (arg === '--no-theme-switch-probe') {
      themeSwitchProbe = setCliBool('theme-switch-probe', false, true);
    } else if (arg === '--root-cause') {
      rootCause = setCliBool('root-cause', true, true);
    } else if (arg === '--no-root-cause') {
      rootCause = setCliBool('root-cause', false, true);
    } else if (arg === '--advisories') {
      advisories = consumeFlagValue(arg).toLowerCase();
    } else if (arg === '--surface') {
      surface = consumeFlagValue(arg).toLowerCase();
    } else if (arg === '--explore-layers') {
      explicitWebCliFlagsUsed = true;
      exploreLayers = setCliBool('explore-layers', true);
    } else if (arg === '--no-explore-layers') {
      explicitWebCliFlagsUsed = true;
      exploreLayers = setCliBool('explore-layers', false);
    } else if (arg === '--max-layers') {
      explicitWebCliFlagsUsed = true;
      maxLayersPerPage = parseCliNumber(consumeFlagValue(arg));
    } else if (arg === '--guidelines') {
      const profile = consumeFlagValue(arg);
      const validateGuidelineProfile: (value: unknown) => asserts value is GuidelineProfile = (
        await import('../../core/guidelines.js')
      ).validateGuidelineProfile;
      validateGuidelineProfile(profile);
      guidelines = profile;
    } else if (arg === '--layout-spec') {
      const { readProtectedLayoutSpec } = await import('./files.js');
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
      explicitMacosFlagsUsed = true;
      captureJsonPath = consumeFlagValue(arg);
    } else if (arg === '--pid') {
      explicitMacosFlagsUsed = true;
      macosPid = parseCliNumber(consumeFlagValue(arg));
    } else if (arg === '--bundle-id') {
      explicitMacosFlagsUsed = true;
      macosBundleId = consumeFlagValue(arg);
    } else if (arg === '--window-id') {
      explicitMacosFlagsUsed = true;
      macosWindowId = parseCliNumber(consumeFlagValue(arg));
    } else if (arg === '--window-title') {
      explicitMacosFlagsUsed = true;
      macosWindowTitle = consumeFlagValue(arg);
    } else if (arg === '--include-screenshot') {
      explicitMacosFlagsUsed = true;
      const next = rest[i + 1];
      if (next !== undefined && !next.startsWith('-')) {
        setMacosIncludeScreenshot(parseIncludeScreenshotValue(rest[++i]));
      } else {
        setMacosIncludeScreenshot(true);
      }
    } else if (arg.startsWith('--include-screenshot=')) {
      explicitMacosFlagsUsed = true;
      setMacosIncludeScreenshot(
        parseIncludeScreenshotValue(arg.slice('--include-screenshot='.length)),
      );
    } else if (arg === '--no-include-screenshot') {
      explicitMacosFlagsUsed = true;
      setMacosIncludeScreenshot(false);
    } else if (arg === '--geometry-mode') {
      explicitMacosFlagsUsed = true;
      const val = consumeFlagValue(arg).toLowerCase();
      if (val === 'clipped' || val === 'unclipped') {
        macosGeometryMode = val;
      } else {
        throw new Error('--geometry-mode must be clipped | unclipped');
      }
    } else if (arg === '--max-depth') {
      explicitMacosFlagsUsed = true;
      macosMaxDepth = parseCliNumber(consumeFlagValue(arg));
    } else if (arg === '--max-nodes') {
      explicitMacosFlagsUsed = true;
      macosMaxNodes = parseCliNumber(consumeFlagValue(arg));
    } else if (arg === '--no-redact-inputs') {
      explicitMacosFlagsUsed = true;
      macosRedactInputValues = false;
    } else if (arg === '--screenshot') {
      explicitNativeScreenshotFlagUsed = true;
      screenshotPath = consumeFlagValue(arg);
    } else if (arg === '--density' || arg === '--scale') {
      explicitMobileFlagsUsed = true;
      density = parseCliNumber(consumeFlagValue(arg));
    } else if (arg === '--max-crops') {
      maxCropsPerPage = parseCliNumber(consumeFlagValue(arg));
    } else if (arg === '--ready-selector') {
      explicitWebCliFlagsUsed = true;
      readySelector = consumeFlagValue(arg);
    } else if (arg === '--wait-for-fonts') {
      explicitWebCliFlagsUsed = true;
      waitForFonts = setCliBool('wait-for-fonts', true);
    } else if (arg === '--no-wait-for-fonts') {
      explicitWebCliFlagsUsed = true;
      waitForFonts = setCliBool('wait-for-fonts', false);
    } else if (arg === '--allow-http-error-status') {
      explicitWebCliFlagsUsed = true;
      allowHttpErrorStatus = setCliBool('allow-http-error-status', true);
    } else if (arg === '--no-allow-http-error-status') {
      explicitWebCliFlagsUsed = true;
      allowHttpErrorStatus = setCliBool('allow-http-error-status', false);
    } else if (arg === '--allow-service-workers') {
      allowServiceWorkers = setCliBool('allow-service-workers', true, true);
    } else if (arg === '--no-allow-service-workers') {
      allowServiceWorkers = setCliBool('allow-service-workers', false, true);
    } else if (arg === '--shared-session') {
      explicitWebCliFlagsUsed = true;
      sharedSession = setCliBool('shared-session', true);
    } else if (arg === '--no-shared-session') {
      explicitWebCliFlagsUsed = true;
      sharedSession = setCliBool('shared-session', false);
    } else if (arg === '--mobile-emulation') {
      explicitWebCliFlagsUsed = true;
      mobileEmulation = setCliBool('mobile-emulation', true);
    } else if (arg === '--no-mobile-emulation') {
      explicitWebCliFlagsUsed = true;
      mobileEmulation = setCliBool('mobile-emulation', false);
    } else if (arg === '--concurrency') {
      explicitWebCliFlagsUsed = true;
      concurrency = parseCliNumber(consumeFlagValue(arg));
    } else if (arg === '--wait') {
      explicitWebCliFlagsUsed = true;
      waitMs = parseCliNumber(consumeFlagValue(arg));
    } else if (arg === '--port') {
      explicitDevFlagsUsed = true;
      port = parseCliNumber(consumeFlagValue(arg));
    } else if (arg === '--routes') {
      explicitDevFlagsUsed = true;
      routesRaw = consumeFlagValue(arg);
    } else if (arg === '--cwd') {
      explicitDevFlagsUsed = true;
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

  const rawWebInput = {
    readySelector,
    waitForFonts,
    allowHttpErrorStatus,
    allowServiceWorkers,
    sharedSession,
    mobileEmulation,
    concurrency,
    extendedChecks,
    coverageMode,
    folds,
    fullPage,
    colorScheme,
    cdpUrl,
    storageState,
    consentMode,
    maxObservations,
    budgetMs,
    opticalV2,
    focusProbe,
    responsiveSweep,
    themeSwitchProbe,
    rootCause,
  };
  const parsedRequest = parseScanRequest({
    ...rawWebInput,
    viewports: viewportsRaw,
    explicitViewports,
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
  const webOptions: ParsedCliWebOptions = {
    readySelector: parsedRequest.readySelector,
    waitForFonts: parsedRequest.waitForFonts,
    allowHttpErrorStatus: parsedRequest.allowHttpErrorStatus,
    allowServiceWorkers: parsedRequest.allowServiceWorkers,
    sharedSession: parsedRequest.sharedSession,
    mobileEmulation: parsedRequest.mobileEmulation,
    concurrency: parsedRequest.concurrency,
    extendedChecks: parsedRequest.extendedChecks,
    coverageMode: parsedRequest.coverageMode,
    folds: parsedRequest.folds,
    fullPage: parsedRequest.fullPage,
    colorScheme: parsedRequest.colorScheme,
    cdpUrl: parsedRequest.cdpUrl,
    storageState: parsedRequest.storageState,
    consentMode: parsedRequest.consentMode,
    maxObservations: parsedRequest.maxObservations,
    budgetMs: parsedRequest.budgetMs,
    opticalV2: parsedRequest.opticalV2,
    focusProbe: parsedRequest.focusProbe,
    responsiveSweep: parsedRequest.responsiveSweep,
    themeSwitchProbe: parsedRequest.themeSwitchProbe,
    rootCause: parsedRequest.rootCause,
  };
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
    explicitWebCliFlagsUsed,
    explicitWebOnlyExtendedFlagsUsed,
    explicitViewports,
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
    explicitMacosFlagsUsed,
    explicitDevFlagsUsed,
    explicitNativeScreenshotFlagUsed,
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
