/**
 * Canonical, tier-neutral scan option defaults, enum allowlists, timing bounds,
 * and cross-option mutual-exclusion rules shared across CLI, Config, SDK, MCP,
 * Coverage Planner, and Dynamic Probe Dispatcher.
 *
 * Zero `node:*` imports and zero L1/L2/L3 imports.
 */

export type CanonicalCoverageMode = 'standard' | 'enhanced';
export type CanonicalColorScheme = 'light' | 'dark' | 'both';
export type CanonicalConsentMode = 'isolate' | 'dismiss';
export type CanonicalAdvisoryProfile = 'off' | 'craft' | 'ai-slop' | 'all';
export type CanonicalSurfaceOption = 'auto' | 'app-workspace' | 'marketing-landing';

export const MIN_FOLDS = 1;
export const MAX_FOLDS = 8;
export const FULL_PAGE_FOLD_CAP = 5;
export const MAX_OBSERVATIONS_PER_TARGET = 32;

export const DEFAULT_WEB_WAIT_AFTER_LOAD_MS = 300;
export const DEFAULT_WEB_NAV_TIMEOUT_MS = 25_000;
export const DEFAULT_DEV_TIMEOUT_MS = 30_000;

export const VALID_ADVISORY_PROFILES: ReadonlySet<string> = new Set([
  'off',
  'craft',
  'ai-slop',
  'all',
]);

export const VALID_SURFACE_OPTIONS: ReadonlySet<string> = new Set([
  'auto',
  'app-workspace',
  'marketing-landing',
]);

export const VALID_COVERAGE_MODES: ReadonlySet<string> = new Set(['standard', 'enhanced']);
export const VALID_COLOR_SCHEMES: ReadonlySet<string> = new Set(['light', 'dark', 'both']);
export const VALID_CONSENT_MODES: ReadonlySet<string> = new Set(['isolate', 'dismiss']);

function displayOptionValue(value: unknown): string {
  return typeof value === 'string' ? `"${value}"` : String(value);
}

export function validateAdvisoryProfileOption(
  value: unknown,
  fieldName = 'advisories',
): CanonicalAdvisoryProfile | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'string') {
    throw new RangeError(
      `${fieldName} must be "off", "craft", "ai-slop", "all", or comma-separated "ai-slop,craft", got ${displayOptionValue(value)}`,
    );
  }
  const trimmed = value.trim().toLowerCase();
  if (VALID_ADVISORY_PROFILES.has(trimmed)) {
    return trimmed as CanonicalAdvisoryProfile;
  }
  if (trimmed.includes(',')) {
    const rawParts = trimmed.split(',').map((p) => p.trim());
    if (rawParts.some((p) => p.length === 0)) {
      throw new RangeError(
        `${fieldName} must be "off", "craft", "ai-slop", "all", or comma-separated "ai-slop,craft", got ${displayOptionValue(value)}`,
      );
    }
    const parts = new Set(rawParts);
    if (parts.has('off')) {
      throw new RangeError(
        `${fieldName} cannot combine "off" with active advisory modes, got ${displayOptionValue(value)}`,
      );
    }
    for (const part of parts) {
      if (part !== 'craft' && part !== 'ai-slop' && part !== 'all') {
        throw new RangeError(
          `${fieldName} must be "off", "craft", "ai-slop", "all", or comma-separated "ai-slop,craft", got ${displayOptionValue(value)}`,
        );
      }
    }
    if (parts.has('all') || (parts.has('craft') && parts.has('ai-slop'))) {
      return 'all';
    }
    return parts.has('ai-slop') ? 'ai-slop' : 'craft';
  }
  throw new RangeError(
    `${fieldName} must be "off", "craft", "ai-slop", "all", or comma-separated "ai-slop,craft", got ${displayOptionValue(value)}`,
  );
}

export function validateSurfaceOption(
  value: unknown,
  fieldName = 'surface',
): CanonicalSurfaceOption | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || !VALID_SURFACE_OPTIONS.has(value)) {
    throw new RangeError(
      `${fieldName} must be "auto", "app-workspace", or "marketing-landing", got ${displayOptionValue(value)}`,
    );
  }
  return value as CanonicalSurfaceOption;
}

export function validateCoverageModeOption(value: unknown): CanonicalCoverageMode | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || !VALID_COVERAGE_MODES.has(value)) {
    throw new RangeError('coverageMode must be "standard" or "enhanced"');
  }
  return value as CanonicalCoverageMode;
}

export function validateColorSchemeOption(value: unknown): CanonicalColorScheme | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || !VALID_COLOR_SCHEMES.has(value)) {
    throw new RangeError('colorScheme must be "light", "dark", or "both"');
  }
  return value as CanonicalColorScheme;
}

export function validateConsentModeOption(value: unknown): CanonicalConsentMode | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || !VALID_CONSENT_MODES.has(value)) {
    throw new RangeError('consentMode must be "isolate" or "dismiss"');
  }
  return value as CanonicalConsentMode;
}

export function validateWebTimingBounds(options: {
  readonly waitAfterLoadMs?: unknown;
  readonly timeoutMs?: unknown;
  readonly budgetMs?: unknown;
}): void {
  if (options.waitAfterLoadMs !== undefined) {
    const v = options.waitAfterLoadMs;
    if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > 60_000) {
      throw new RangeError(
        `waitAfterLoadMs must be a finite number in [0, 60000], got ${String(v)}`,
      );
    }
  }
  if (options.timeoutMs !== undefined) {
    const v = options.timeoutMs;
    if (typeof v !== 'number' || !Number.isFinite(v) || v < 1_000 || v > 120_000) {
      throw new RangeError(
        `timeoutMs must be a finite number in [1000, 120000], got ${String(v)}`,
      );
    }
  }
  if (options.budgetMs !== undefined) {
    const v = options.budgetMs;
    if (typeof v !== 'number' || !Number.isFinite(v) || v < 1_000 || v > 120_000) {
      throw new RangeError(
        `budgetMs must be a finite number in [1000, 120000], got ${String(v)}`,
      );
    }
  }
}

export interface ReadOnlyCdpConflictInput {
  readonly cdpUrl?: string;
  readonly storageState?: string;
  readonly sharedSession?: unknown;
  readonly folds?: number;
  readonly fullPage?: boolean;
  readonly colorScheme?: unknown;
  readonly explicitViewports?: boolean;
  readonly consentMode?: unknown;
  readonly exploreLayers?: unknown;
  readonly focusProbe?: unknown;
  readonly responsiveSweep?: unknown;
  readonly themeSwitchProbe?: unknown;
  readonly beforeScan?: unknown;
  readonly allowServiceWorkers?: unknown;
  readonly localStorageInit?: Readonly<Record<string, string>>;
  readonly layerInteractions?: readonly unknown[];
}

/**
 * Enforces the complete read-only `--cdp-url` mutual-exclusion contract.
 */
export function validateReadOnlyCdpConflicts(input: ReadOnlyCdpConflictInput): void {
  if (!input.cdpUrl) return;
  const conflicts: string[] = [];
  if (input.storageState) conflicts.push('storageState');
  if (input.sharedSession === true) conflicts.push('sharedSession');
  if (input.allowServiceWorkers === true) conflicts.push('allowServiceWorkers');
  if ((input.folds !== undefined && input.folds > 1) || input.fullPage === true) {
    conflicts.push(input.fullPage === true ? 'fullPage' : 'folds > 1');
  }
  if (input.colorScheme !== undefined) {
    conflicts.push(`colorScheme="${String(input.colorScheme)}"`);
  }
  if (input.explicitViewports === true) conflicts.push('viewports');
  if (input.consentMode === 'dismiss') conflicts.push('consentMode="dismiss"');
  if (input.exploreLayers === true) conflicts.push('exploreLayers');
  if (input.focusProbe === true) conflicts.push('focusProbe');
  if (input.responsiveSweep === true) conflicts.push('responsiveSweep');
  if (input.themeSwitchProbe === true) conflicts.push('themeSwitchProbe');
  if (input.beforeScan) conflicts.push('beforeScan');
  if (input.localStorageInit && Object.keys(input.localStorageInit).length > 0) {
    conflicts.push('localStorageInit');
  }
  if (input.layerInteractions && input.layerInteractions.length > 0) {
    conflicts.push('layerInteractions');
  }
  if (conflicts.length > 0) {
    throw new RangeError(
      `cdpUrl cannot be combined with (read-only): ${conflicts.join(', ')}`,
    );
  }
}

/**
 * Shared fold normalization & mutual-exclusion check for `planCoverage` and `parseCoverageOptions`.
 */
export function normalizeCoverageFolds(
  folds: unknown,
  fullPage: unknown,
): { readonly folds: number; readonly fullPageApplied: boolean } {
  if (fullPage !== undefined && typeof fullPage !== 'boolean') {
    throw new TypeError(`fullPage must be a boolean, got ${typeof fullPage}`);
  }
  if (folds !== undefined && fullPage === true) {
    throw new RangeError('folds and fullPage are mutually exclusive');
  }
  if (folds !== undefined) {
    if (
      typeof folds !== 'number' ||
      !Number.isInteger(folds) ||
      folds < MIN_FOLDS ||
      folds > MAX_FOLDS
    ) {
      throw new RangeError(`folds must be an integer in ${MIN_FOLDS}..${MAX_FOLDS}`);
    }
    return { folds, fullPageApplied: false };
  }
  if (fullPage === true) {
    return { folds: FULL_PAGE_FOLD_CAP, fullPageApplied: true };
  }
  return { folds: 1, fullPageApplied: false };
}

export interface ExtendedWebRequestOptionInput {
  readonly coverageMode?: unknown;
  readonly colorScheme?: unknown;
  readonly consentMode?: unknown;
  readonly folds?: unknown;
  readonly fullPage?: unknown;
  readonly opticalV2?: unknown;
  readonly focusProbe?: unknown;
  readonly responsiveSweep?: unknown;
  readonly themeSwitchProbe?: unknown;
  readonly rootCause?: unknown;
  readonly extendedChecks?: unknown;
  readonly isolateWatermarks?: unknown;
  readonly allowHttpErrorStatus?: unknown;
  readonly allowServiceWorkers?: unknown;
  readonly waitForFonts?: unknown;
  readonly sharedSession?: unknown;
  readonly mobileEmulation?: unknown;
  readonly concurrency?: unknown;
  readonly waitAfterLoadMs?: unknown;
  readonly timeoutMs?: unknown;
  readonly budgetMs?: unknown;
  readonly advisories?: unknown;
  readonly surface?: unknown;
  readonly cdpUrl?: unknown;
  readonly readySelector?: unknown;
  readonly waitForReady?: unknown;
  readonly beforeScan?: unknown;
  readonly localStorageInit?: Readonly<Record<string, string>>;
  readonly layerInteractions?: readonly unknown[];
}

/**
 * Shared validation for `scanUrls` (`runner.ts`) and `analyzeOpenPage` so
 * invalid enums, non-boolean flags, `NaN` timing values, and read-only CDP conflicts are
 * always rejected regardless of which SDK entrypoint is called.
 */
export function validateExtendedWebRequestOptions(input: ExtendedWebRequestOptionInput): void {
  for (const key of [
    'fullPage',
    'opticalV2',
    'focusProbe',
    'responsiveSweep',
    'themeSwitchProbe',
    'rootCause',
    'extendedChecks',
    'isolateWatermarks',
    'allowHttpErrorStatus',
    'allowServiceWorkers',
    'waitForFonts',
    'sharedSession',
    'mobileEmulation',
  ] as const) {
    const v = input[key];
    if (v !== undefined && typeof v !== 'boolean') {
      throw new TypeError(`${key} must be a boolean, got ${typeof v}`);
    }
  }
  if (input.concurrency !== undefined) {
    const c = input.concurrency;
    if (typeof c !== 'number' || !Number.isInteger(c) || c < 1 || c > 4) {
      throw new RangeError('concurrency must be an integer in [1, 4]');
    }
  }
  if (input.cdpUrl !== undefined) {
    if (typeof input.cdpUrl !== 'string' || !input.cdpUrl.trim()) {
      throw new RangeError('cdpUrl must be a non-empty string');
    }
  }
  if (
    input.readySelector !== undefined &&
    (typeof input.readySelector !== 'string' || !input.readySelector.trim())
  ) {
    throw new TypeError('readySelector must be a non-empty string');
  }
  if (input.waitForReady !== undefined && typeof input.waitForReady !== 'function') {
    throw new TypeError('waitForReady must be a function');
  }
  validateCoverageModeOption(input.coverageMode);
  validateColorSchemeOption(input.colorScheme);
  validateConsentModeOption(input.consentMode);
  validateAdvisoryProfileOption(input.advisories, 'advisories');
  validateSurfaceOption(input.surface, 'surface');
  if (input.folds !== undefined || input.fullPage === true) {
    normalizeCoverageFolds(input.folds, input.fullPage);
  }
  validateWebTimingBounds({
    waitAfterLoadMs: input.waitAfterLoadMs,
    timeoutMs: input.timeoutMs,
    budgetMs: input.budgetMs,
  });
  validateReadOnlyCdpConflicts({
    cdpUrl: typeof input.cdpUrl === 'string' ? input.cdpUrl : undefined,
    beforeScan: input.beforeScan,
    allowServiceWorkers: input.allowServiceWorkers,
    localStorageInit: input.localStorageInit,
    layerInteractions: input.layerInteractions,
    focusProbe: input.focusProbe,
    responsiveSweep: input.responsiveSweep,
    themeSwitchProbe: input.themeSwitchProbe,
  });
}

export interface DynamicProbeConflictInput {
  readonly cdpUrl?: unknown;
  readonly focusProbe?: boolean;
  readonly responsiveSweep?: boolean;
  readonly themeSwitchProbe?: boolean;
  readonly lockShift?: boolean;
  readonly folds?: unknown;
  readonly exploreLayers?: unknown;
}

/**
 * Enforces Track B2 dynamic-probe mutual-exclusion guardrails (`cdpUrl`, `folds > 1`, `exploreLayers`).
 */
export function validateDynamicProbeConflicts(input: DynamicProbeConflictInput): void {
  const hasCdpUrl = typeof input.cdpUrl === 'string' && input.cdpUrl.trim().length > 0;
  if (
    hasCdpUrl &&
    (input.focusProbe || input.responsiveSweep || input.themeSwitchProbe || input.lockShift)
  ) {
    throw new RangeError(
      'Dynamic probes (focusProbe, responsiveSweep, themeSwitchProbe, lockShift) cannot be combined with cdpUrl',
    );
  }
  if (input.responsiveSweep) {
    if (typeof input.folds === 'number' && Number.isFinite(input.folds) && input.folds > 1) {
      throw new RangeError('responsiveSweep cannot be combined with folds > 1');
    }
    if (input.exploreLayers === true) {
      throw new RangeError('responsiveSweep cannot be combined with exploreLayers');
    }
  }
}

/**
 * Unimplemented or aliased option names explicitly rejected so callers never pass an option
 * that is silently ignored.
 */
export const UNSUPPORTED_DEFERRED_OPTIONS = [
  'reducedMotion',
  'scrollStepPx',
  'maxFolds',
  'aiSlop',
  'tokens',
  'designTokens',
  'consistency',
  'attribution',
  'includeStyles',
  'includeRootCause',
  'emulateMedia',
] as const;

const DEFERRED_OPTION_SET: ReadonlySet<string> = new Set(UNSUPPORTED_DEFERRED_OPTIONS);

export function assertNoUnsupportedDeferredOptions(value: unknown, context: string): void {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return;
  const record = value as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    if (DEFERRED_OPTION_SET.has(key) && record[key] !== undefined) {
      throw new RangeError(`Unsupported option "${key}" in ${context}: option is not accepted`);
    }
  }
}
