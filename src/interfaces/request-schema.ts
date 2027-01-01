import { parseViewportSpec, VIEWPORT_PRESETS } from '../core/geometry.js';
import {
  assertNoUnsupportedDeferredOptions,
  DEFAULT_DEV_TIMEOUT_MS,
  DEFAULT_WEB_NAV_TIMEOUT_MS,
  DEFAULT_WEB_WAIT_AFTER_LOAD_MS,
  validateAdvisoryProfileOption,
  validateSurfaceOption,
} from '../core/options-validation.js';
import type { ReportLang, ViewportPreset } from '../core/types/base.js';
import type { AnalyzerOptions, SurfaceOption } from '../core/types/config.js';
import type { AdvisoryProfile } from '../core/types/l3/advisory.js';
import {
  parseCoverageOptions,
  type CoverageColorScheme,
  type CoverageConsentMode,
  type CoverageMode,
} from './requests/coverage/options.js';
import { parseDynamicRequestOptions } from './requests/dynamic/options.js';

export { parseViewportSpec, VIEWPORT_PRESETS };

export type CaptureScreenshots = 'always' | 'on-finding' | 'never';
export type MobilePlatform = 'ios' | 'android';

export interface WebRequestOptions {
  readonly readySelector?: string;
  readonly waitForFonts?: boolean;
  readonly allowHttpErrorStatus?: boolean;
  readonly allowServiceWorkers?: boolean;
  readonly sharedSession?: boolean;
  readonly mobileEmulation?: boolean;
  readonly concurrency?: number;
  readonly extendedChecks?: boolean;
  readonly coverageMode?: CoverageMode;
  readonly folds?: number;
  readonly fullPage?: boolean;
  readonly colorScheme?: CoverageColorScheme;
  readonly cdpUrl?: string;
  readonly storageState?: string;
  readonly consentMode?: CoverageConsentMode;
  readonly maxObservations?: number;
  readonly budgetMs?: number;
  readonly opticalV2?: boolean;
  readonly focusProbe?: boolean;
  readonly responsiveSweep?: boolean;
  readonly themeSwitchProbe?: boolean;
  readonly rootCause?: boolean;
}

export interface ConfigFile extends WebRequestOptions {
  readonly viewports?: string[];
  readonly outDir?: string;
  readonly screenshots?: CaptureScreenshots;
  readonly captureCrops?: boolean;
  readonly checkPillOptical?: boolean;
  readonly maxCropsPerPage?: number;
  readonly waitMs?: number;
  readonly timeoutMs?: number;
  readonly exploreLayers?: boolean;
  readonly maxLayersPerPage?: number;
  readonly gridStepPx?: number;
  readonly minTouchTargetPx?: number;
  readonly safeAreaTop?: number;
  readonly safeAreaBottom?: number;
  readonly lang?: ReportLang;
  readonly advisories?: AdvisoryProfile;
  readonly surface?: SurfaceOption;
  readonly routes?: string[];
  readonly devCommand?: string;
  readonly port?: number;
}

export interface ParsedScanRequest extends WebRequestOptions {
  readonly viewports: ViewportPreset[];
  readonly explicitViewports: boolean;
  readonly outDir?: string;
  readonly screenshots: CaptureScreenshots;
  readonly captureCrops: boolean;
  readonly checkPillOptical: boolean;
  readonly maxCropsPerPage: number;
  readonly waitAfterLoadMs: number;
  readonly timeoutMs: number;
  readonly exploreLayers: boolean;
  readonly maxLayersPerPage: number;
  readonly gridStepPx?: number;
  readonly minTouchTargetPx?: number;
  readonly safeAreaTop?: number;
  readonly safeAreaBottom?: number;
  readonly lang?: ReportLang;
  readonly advisories?: AdvisoryProfile;
  readonly surface?: SurfaceOption;
}

export interface ScanRequestInput extends Partial<Record<keyof WebRequestOptions, unknown>> {
  readonly viewports?: unknown;
  readonly outDir?: unknown;
  readonly screenshots?: unknown;
  readonly captureCrops?: unknown;
  readonly checkPillOptical?: unknown;
  readonly maxCropsPerPage?: unknown;
  readonly waitAfterLoadMs?: unknown;
  readonly timeoutMs?: unknown;
  readonly exploreLayers?: unknown;
  readonly maxLayersPerPage?: unknown;
  readonly gridStepPx?: unknown;
  readonly minTouchTargetPx?: unknown;
  readonly safeAreaTop?: unknown;
  readonly safeAreaBottom?: unknown;
  readonly lang?: unknown;
  readonly advisories?: unknown;
  readonly surface?: unknown;
  readonly explicitViewports?: boolean;
}

export { DEFAULT_DEV_TIMEOUT_MS, DEFAULT_WEB_NAV_TIMEOUT_MS, DEFAULT_WEB_WAIT_AFTER_LOAD_MS };

const DEFAULT_VIEWPORTS = ['13inch', '27inch-1080p'];
const DEFAULT_MAX_CROPS_PER_PAGE = 12;
const DEFAULT_WAIT_AFTER_LOAD_MS = DEFAULT_WEB_WAIT_AFTER_LOAD_MS;
const DEFAULT_TIMEOUT_MS = DEFAULT_DEV_TIMEOUT_MS;
const DEFAULT_MAX_LAYERS_PER_PAGE = 6;

function parseWebOptions(
  raw: ScanRequestInput,
  opts: { readonly preserveExplicitCoverageModeOnly?: boolean } = {},
): WebRequestOptions {
  const hasCoverageFields =
    raw.coverageMode !== undefined ||
    raw.folds !== undefined ||
    raw.fullPage !== undefined ||
    raw.colorScheme !== undefined ||
    raw.cdpUrl !== undefined ||
    raw.storageState !== undefined ||
    raw.consentMode !== undefined ||
    raw.maxObservations !== undefined;

  const parsedCov = hasCoverageFields
    ? parseCoverageOptions({
        extendedChecks: raw.extendedChecks,
        coverageMode: raw.coverageMode,
        folds: raw.folds,
        fullPage: raw.fullPage,
        colorScheme: raw.colorScheme,
        cdpUrl: raw.cdpUrl,
        storageState: raw.storageState,
        consentMode: raw.consentMode,
        allowServiceWorkers: raw.allowServiceWorkers,
        mobileEmulation: raw.mobileEmulation,
        sharedSession: raw.sharedSession,
        exploreLayers: raw.exploreLayers,
        focusProbe: raw.focusProbe,
        responsiveSweep: raw.responsiveSweep,
        themeSwitchProbe: raw.themeSwitchProbe,
        maxObservations: raw.maxObservations,
        explicitViewports:
          raw.explicitViewports ?? (raw.viewports !== undefined && raw.cdpUrl !== undefined),
      })
    : undefined;

  const hasDynamicFields =
    raw.opticalV2 !== undefined ||
    raw.focusProbe !== undefined ||
    raw.responsiveSweep !== undefined ||
    raw.themeSwitchProbe !== undefined ||
    raw.rootCause !== undefined;

  const parsedDyn = hasDynamicFields
    ? parseDynamicRequestOptions({
        opticalV2: raw.opticalV2,
        focusProbe: raw.focusProbe,
        responsiveSweep: raw.responsiveSweep,
        themeSwitchProbe: raw.themeSwitchProbe,
        rootCause: raw.rootCause,
        folds: parsedCov?.folds ?? raw.folds,
        exploreLayers: raw.exploreLayers,
        cdpUrl: parsedCov?.cdpUrl ?? raw.cdpUrl,
      })
    : undefined;

  const budgetMs = parseBoundedNumber(raw.budgetMs, 'budgetMs', 1_000, 120_000);

  return {
    readySelector: parseOptionalString(raw.readySelector, 'readySelector'),
    waitForFonts: parseOptionalBoolean(raw.waitForFonts, 'waitForFonts'),
    allowHttpErrorStatus: parseOptionalBoolean(raw.allowHttpErrorStatus, 'allowHttpErrorStatus'),
    allowServiceWorkers: parseOptionalBoolean(raw.allowServiceWorkers, 'allowServiceWorkers'),
    sharedSession: parseOptionalBoolean(raw.sharedSession, 'sharedSession'),
    mobileEmulation: parseOptionalBoolean(raw.mobileEmulation, 'mobileEmulation'),
    concurrency: parseBoundedNumber(raw.concurrency, 'concurrency', 1, 4, true),
    extendedChecks: parseOptionalBoolean(raw.extendedChecks, 'extendedChecks'),
    ...(parsedCov
      ? {
          ...(opts.preserveExplicitCoverageModeOnly
            ? raw.coverageMode !== undefined
              ? { coverageMode: parsedCov.coverageMode }
              : {}
            : raw.coverageMode !== undefined || parsedCov.fullPageApplied || parsedCov.folds > 1
              ? { coverageMode: parsedCov.coverageMode }
              : {}),
          ...(raw.folds !== undefined ? { folds: parsedCov.folds } : {}),
          ...(raw.fullPage !== undefined ? { fullPage: parsedCov.fullPageApplied } : {}),
          ...(raw.colorScheme !== undefined ? { colorScheme: parsedCov.colorScheme } : {}),
          ...(parsedCov.cdpUrl ? { cdpUrl: parsedCov.cdpUrl } : {}),
          ...(parsedCov.storageState ? { storageState: parsedCov.storageState } : {}),
          ...(raw.consentMode !== undefined ? { consentMode: parsedCov.consentMode } : {}),
          ...(raw.maxObservations !== undefined ? { maxObservations: parsedCov.maxObservations } : {}),
        }
      : {}),
    ...(budgetMs !== undefined ? { budgetMs } : {}),
    ...(parsedDyn
      ? {
          ...(raw.opticalV2 !== undefined ? { opticalV2: parsedDyn.opticalV2 } : {}),
          ...(raw.focusProbe !== undefined ? { focusProbe: parsedDyn.focusProbe } : {}),
          ...(raw.responsiveSweep !== undefined ? { responsiveSweep: parsedDyn.responsiveSweep } : {}),
          ...(raw.themeSwitchProbe !== undefined
            ? { themeSwitchProbe: parsedDyn.themeSwitchProbe }
            : {}),
          ...(raw.rootCause !== undefined ? { rootCause: parsedDyn.rootCause } : {}),
        }
      : {}),
  };
}

const CONFIG_KEYS = new Set([
  'readySelector', 'waitForFonts', 'allowHttpErrorStatus', 'allowServiceWorkers', 'sharedSession', 'mobileEmulation', 'concurrency',
  'extendedChecks',
  'coverageMode',
  'folds',
  'fullPage',
  'colorScheme',
  'cdpUrl',
  'storageState',
  'consentMode',
  'maxObservations',
  'budgetMs',
  'opticalV2',
  'focusProbe',
  'responsiveSweep',
  'themeSwitchProbe',
  'rootCause',
  'viewports',
  'outDir',
  'screenshots',
  'captureCrops',
  'checkPillOptical',
  'maxCropsPerPage',
  'waitMs',
  'timeoutMs',
  'exploreLayers',
  'maxLayersPerPage',
  'gridStepPx',
  'minTouchTargetPx',
  'safeAreaTop',
  'safeAreaBottom',
  'lang',
  'advisories',
  'surface',
  'routes',
  'devCommand',
  'port',
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function displayValue(value: unknown): string {
  return typeof value === 'string' ? `"${value}"` : String(value);
}

function parseOptionalString(value: unknown, fieldName: string): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'string') {
    throw new TypeError(`${fieldName} must be a string`);
  }
  if (!value.trim()) {
    throw new RangeError(`${fieldName} must be a non-empty string`);
  }
  return value;
}

function parseOptionalStringArray(value: unknown, fieldName: string): string[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) {
    throw new TypeError(`${fieldName} must be an array of strings`);
  }
  return value.map((item, index) => {
    if (typeof item !== 'string' || !item.trim()) {
      throw new TypeError(`${fieldName}[${index}] must be a non-empty string`);
    }
    return item.trim();
  });
}

function parseOptionalBoolean(value: unknown, fieldName: string): boolean | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'boolean') {
    throw new TypeError(`${fieldName} must be a boolean`);
  }
  return value;
}

export function parseBoundedNumber(
  value: unknown,
  fieldName: string,
  min: number,
  max: number,
  integer = false,
): number | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new TypeError(`${fieldName} must be a finite number`);
  }
  if (integer && !Number.isInteger(value)) {
    throw new RangeError(`${fieldName} must be an integer in [${min}, ${max}]`);
  }
  if (value < min || value > max) {
    throw new RangeError(`${fieldName} must be in [${min}, ${max}], got ${displayValue(value)}`);
  }
  return value;
}

export function parseMobileDensity(
  value: unknown,
  platform: MobilePlatform,
  fieldName = 'density',
): number | undefined {
  return parseBoundedNumber(
    value,
    fieldName,
    platform === 'android' ? 0.25 : 0.5,
    platform === 'android' ? 20 : 10,
  );
}

export function parseLanguage(value: unknown, fieldName = 'lang'): ReportLang | undefined {
  if (value === undefined) return undefined;
  if (value !== 'zh' && value !== 'en') {
    throw new RangeError(`${fieldName} must be "zh" or "en", got ${displayValue(value)}`);
  }
  return value;
}

export function parseAdvisoriesMode(
  value: unknown,
  fieldName = 'advisories',
): AdvisoryProfile | undefined {
  return validateAdvisoryProfileOption(value, fieldName);
}

export function parseSurfaceOption(
  value: unknown,
  fieldName = 'surface',
): SurfaceOption | undefined {
  return validateSurfaceOption(value, fieldName);
}

export function buildAnalyzerOptionsFromInput(
  input: Pick<
    ParsedScanRequest,
    'gridStepPx' | 'minTouchTargetPx' | 'safeAreaTop' | 'safeAreaBottom' | 'lang' | 'advisories' | 'surface'
  >,
  options: { readonly includeMobile?: boolean } = {},
): AnalyzerOptions | undefined {
  const includeMobile = options.includeMobile ?? true;
  const gridStepPx = input.gridStepPx;
  const lang = input.lang;
  const advisories =
    input.advisories === 'craft' || input.advisories === 'ai-slop' || input.advisories === 'all'
      ? input.advisories
      : undefined;
  const surface = input.surface;
  const minTouchTargetPx = includeMobile ? input.minTouchTargetPx : undefined;
  const safeAreaTop = includeMobile ? input.safeAreaTop : undefined;
  const safeAreaBottom = includeMobile ? input.safeAreaBottom : undefined;
  if (
    gridStepPx === undefined &&
    minTouchTargetPx === undefined &&
    safeAreaTop === undefined &&
    safeAreaBottom === undefined &&
    lang === undefined &&
    advisories === undefined &&
    surface === undefined
  ) {
    return undefined;
  }
  return {
    ...(gridStepPx !== undefined ? { gridStepPx } : {}),
    ...(minTouchTargetPx !== undefined ? { minTouchTargetPx } : {}),
    ...(lang !== undefined ? { lang } : {}),
    ...(advisories !== undefined ? { advisories } : {}),
    ...(surface !== undefined ? { surface } : {}),
    ...(safeAreaTop !== undefined || safeAreaBottom !== undefined
      ? {
          safeAreaInsets: {
            ...(safeAreaTop !== undefined ? { top: safeAreaTop } : {}),
            ...(safeAreaBottom !== undefined ? { bottom: safeAreaBottom } : {}),
          },
        }
      : {}),
  };
}

export function parseConfigFile(raw: unknown): ConfigFile {
  if (!isRecord(raw)) {
    throw new TypeError('caliper.config.json must contain a JSON object');
  }

  for (const key of Object.keys(raw)) {
    if (!CONFIG_KEYS.has(key)) {
      throw new RangeError(`Unknown caliper.config.json field "${key}"`);
    }
  }

  const viewports = parseOptionalStringArray(raw.viewports, 'viewports');
  if (viewports) parseViewportSpec(viewports, 'viewports');

  const routes = parseOptionalStringArray(raw.routes, 'routes');
  const screenshots = raw.screenshots;
  if (
    screenshots !== undefined &&
    screenshots !== 'always' &&
    screenshots !== 'on-finding' &&
    screenshots !== 'never'
  ) {
    throw new RangeError(
      `screenshots must be "always", "on-finding", or "never", got ${displayValue(screenshots)}`,
    );
  }

  return {
    ...parseWebOptions(raw, { preserveExplicitCoverageModeOnly: true }),
    viewports,
    outDir: parseOptionalString(raw.outDir, 'outDir'),
    screenshots: screenshots as CaptureScreenshots | undefined,
    captureCrops: parseOptionalBoolean(raw.captureCrops, 'captureCrops'),
    checkPillOptical: parseOptionalBoolean(raw.checkPillOptical, 'checkPillOptical'),
    maxCropsPerPage: parseBoundedNumber(raw.maxCropsPerPage, 'maxCropsPerPage', 1, 50, true),
    waitMs: parseBoundedNumber(raw.waitMs, 'waitMs', 0, 60_000),
    timeoutMs: parseBoundedNumber(raw.timeoutMs, 'timeoutMs', 1_000, 120_000),
    exploreLayers: parseOptionalBoolean(raw.exploreLayers, 'exploreLayers'),
    maxLayersPerPage: parseBoundedNumber(raw.maxLayersPerPage, 'maxLayersPerPage', 1, 20, true),
    gridStepPx: parseBoundedNumber(raw.gridStepPx, 'gridStepPx', 2, 32),
    minTouchTargetPx: parseBoundedNumber(raw.minTouchTargetPx, 'minTouchTargetPx', 16, 96),
    safeAreaTop: parseBoundedNumber(raw.safeAreaTop, 'safeAreaTop', 0, 200),
    safeAreaBottom: parseBoundedNumber(raw.safeAreaBottom, 'safeAreaBottom', 0, 200),
    lang: parseLanguage(raw.lang),
    advisories: parseAdvisoriesMode(raw.advisories),
    surface: parseSurfaceOption(raw.surface),
    routes,
    devCommand: parseOptionalString(raw.devCommand, 'devCommand'),
    port: parseBoundedNumber(raw.port, 'port', 1024, 65_535, true),
  };
}

export function parseScanRequest(
  input: ScanRequestInput,
  defaults: Partial<{
    viewports: readonly string[];
    screenshots: CaptureScreenshots;
    captureCrops: boolean;
    checkPillOptical: boolean;
    maxCropsPerPage: number;
    waitAfterLoadMs: number;
    timeoutMs: number;
    exploreLayers: boolean;
    maxLayersPerPage: number;
  }> = {},
): ParsedScanRequest {
  assertNoUnsupportedDeferredOptions(input, 'parseScanRequest input');
  const explicitViewports = input.explicitViewports ?? input.viewports !== undefined;
  const viewports =
    input.viewports === undefined
      ? parseViewportSpec(defaults.viewports ?? DEFAULT_VIEWPORTS)
      : parseViewportSpec(input.viewports);
  const outDir =
    input.outDir === undefined ? undefined : parseOptionalString(input.outDir, 'outDir');
  const screenshots =
    input.screenshots === undefined
      ? (defaults.screenshots ?? 'on-finding')
      : (() => {
          if (
            input.screenshots !== 'always' &&
            input.screenshots !== 'on-finding' &&
            input.screenshots !== 'never'
          ) {
            throw new RangeError(
              `screenshots must be "always", "on-finding", or "never", got ${displayValue(input.screenshots)}`,
            );
          }
          return input.screenshots;
        })();

  const pickOrDefault = (raw: unknown, fallback: number): unknown =>
    raw === undefined ? fallback : raw;

  return {
    ...parseWebOptions(input),
    viewports,
    explicitViewports,
    outDir,
    screenshots,
    captureCrops:
      input.captureCrops === undefined
        ? (defaults.captureCrops ?? true)
        : parseOptionalBoolean(input.captureCrops, 'captureCrops')!,
    checkPillOptical:
      input.checkPillOptical === undefined
        ? (defaults.checkPillOptical ?? true)
        : parseOptionalBoolean(input.checkPillOptical, 'checkPillOptical')!,
    maxCropsPerPage:
      parseBoundedNumber(
        pickOrDefault(input.maxCropsPerPage, defaults.maxCropsPerPage ?? DEFAULT_MAX_CROPS_PER_PAGE),
        'maxCropsPerPage',
        1,
        50,
        true,
      )!,
    waitAfterLoadMs:
      parseBoundedNumber(
        pickOrDefault(input.waitAfterLoadMs, defaults.waitAfterLoadMs ?? DEFAULT_WAIT_AFTER_LOAD_MS),
        'waitAfterLoadMs',
        0,
        60_000,
      )!,
    timeoutMs:
      parseBoundedNumber(
        pickOrDefault(input.timeoutMs, defaults.timeoutMs ?? DEFAULT_TIMEOUT_MS),
        'timeoutMs',
        1_000,
        120_000,
      )!,
    exploreLayers:
      input.exploreLayers === undefined
        ? (defaults.exploreLayers ?? false)
        : parseOptionalBoolean(input.exploreLayers, 'exploreLayers')!,
    maxLayersPerPage:
      parseBoundedNumber(
        pickOrDefault(
          input.maxLayersPerPage,
          defaults.maxLayersPerPage ?? DEFAULT_MAX_LAYERS_PER_PAGE,
        ),
        'maxLayersPerPage',
        1,
        20,
        true,
      )!,
    gridStepPx: parseBoundedNumber(input.gridStepPx, 'gridStepPx', 2, 32),
    minTouchTargetPx: parseBoundedNumber(
      input.minTouchTargetPx,
      'minTouchTargetPx',
      16,
      96,
    ),
    safeAreaTop: parseBoundedNumber(input.safeAreaTop, 'safeAreaTop', 0, 200),
    safeAreaBottom: parseBoundedNumber(input.safeAreaBottom, 'safeAreaBottom', 0, 200),
    lang: parseLanguage(input.lang),
    advisories: parseAdvisoriesMode(input.advisories),
    surface: parseSurfaceOption(input.surface),
  };
}

export function parseCliNumber(raw: string): number {
  return Number(raw);
}
