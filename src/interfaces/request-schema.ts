import { VIEWPORT_PRESETS } from '../adapters/web/browser.js';
import type { ReportLang, ViewportPreset } from '../core/types.js';

export type CaptureScreenshots = 'always' | 'on-finding' | 'never';
export type MobilePlatform = 'ios' | 'android';

export interface ConfigFile {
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
  readonly routes?: string[];
  readonly devCommand?: string;
  readonly port?: number;
}

export interface ParsedScanRequest {
  readonly viewports: ViewportPreset[];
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
}

export interface ScanRequestInput {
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
}

const DEFAULT_VIEWPORTS = ['13inch', '27inch-1080p'];
const DEFAULT_MAX_CROPS_PER_PAGE = 12;
const DEFAULT_WAIT_AFTER_LOAD_MS = 300;
const DEFAULT_TIMEOUT_MS = 30_000;
const DEFAULT_MAX_LAYERS_PER_PAGE = 6;

const CONFIG_KEYS = new Set([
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

export function parseViewportSpec(raw: unknown, fieldName = 'viewports'): ViewportPreset[] {
  let tokens: string[];
  if (typeof raw === 'string') {
    tokens = raw
      .split(',')
      .map((token) => token.trim())
      .filter(Boolean);
  } else if (Array.isArray(raw)) {
    tokens = raw.map((item, index) => {
      if (typeof item !== 'string' || !item.trim()) {
        throw new TypeError(`${fieldName}[${index}] must be a non-empty string`);
      }
      return item.trim();
    });
  } else {
    throw new TypeError(`${fieldName} must be a comma-separated string or string array`);
  }

  if (tokens.length === 0) {
    throw new RangeError(`${fieldName} cannot be empty`);
  }

  return tokens.map((token) => {
    const preset = VIEWPORT_PRESETS[token];
    if (preset) return preset;

    const match = /^(\d+)x(\d+)$/i.exec(token);
    if (!match) {
      throw new RangeError(
        `Unknown viewport preset "${token}". Use presets (${Object.keys(VIEWPORT_PRESETS).join(', ')}) or WxH (e.g. 1280x800).`,
      );
    }

    const width = Number(match[1]);
    const height = Number(match[2]);
    if (width < 200 || width > 7680 || height < 200 || height > 4320) {
      throw new RangeError(
        `Viewport "${token}" out of supported bounds (width 200..7680, height 200..4320).`,
      );
    }
    return { id: `${width}x${height}`, label: `${width}×${height}`, width, height };
  });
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

  return {
    viewports,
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
        input.maxCropsPerPage ?? defaults.maxCropsPerPage ?? DEFAULT_MAX_CROPS_PER_PAGE,
        'maxCropsPerPage',
        1,
        50,
        true,
      )!,
    waitAfterLoadMs:
      parseBoundedNumber(
        input.waitAfterLoadMs ?? defaults.waitAfterLoadMs ?? DEFAULT_WAIT_AFTER_LOAD_MS,
        'waitAfterLoadMs',
        0,
        60_000,
      )!,
    timeoutMs:
      parseBoundedNumber(
        input.timeoutMs ?? defaults.timeoutMs ?? DEFAULT_TIMEOUT_MS,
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
        input.maxLayersPerPage ?? defaults.maxLayersPerPage ?? DEFAULT_MAX_LAYERS_PER_PAGE,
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
  };
}

export function parseCliNumber(raw: string): number {
  return Number(raw);
}
