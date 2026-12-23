/**
 * Pure request option validation for Track B1 coverage features.
 * Zero `node:fs` and zero `adapters` imports — safe for CLI, SDK, and MCP schema sharing.
 */

export type CoverageMode = 'legacy' | 'enhanced';
export type CoverageColorScheme = 'light' | 'dark' | 'both';
export type CoverageConsentMode = 'isolate' | 'dismiss';

export const MIN_FOLDS = 1;
export const MAX_FOLDS = 8;
export const FULL_PAGE_FOLD_CAP = 5;
export const DEFAULT_MAX_OBSERVATIONS = 32;
export const HARD_MAX_OBSERVATIONS = 32;

export interface CoverageOptionsInput {
  readonly extendedChecks?: unknown;
  readonly coverageMode?: unknown;
  readonly folds?: unknown;
  readonly fullPage?: unknown;
  readonly colorScheme?: unknown;
  readonly cdpUrl?: unknown;
  readonly storageState?: unknown;
  readonly consentMode?: unknown;
  readonly mobileEmulation?: unknown;
  readonly sharedSession?: unknown;
  readonly exploreLayers?: unknown;
  readonly focusProbe?: unknown;
  readonly responsiveSweep?: unknown;
  readonly maxObservations?: unknown;
  /** True when the caller explicitly supplied viewport overrides (incompatible with read-only cdpUrl). */
  readonly explicitViewports?: boolean;
}

export interface ParsedCoverageOptions {
  readonly extendedChecks: boolean;
  readonly coverageMode: CoverageMode;
  readonly folds: number;
  /** Records whether `--full-page` was requested without re-triggering mutual exclusion in `planCoverage`. */
  readonly fullPageApplied: boolean;
  readonly colorScheme: CoverageColorScheme;
  readonly cdpUrl?: string;
  readonly storageState?: string;
  readonly consentMode: CoverageConsentMode;
  readonly mobileEmulation?: boolean;
  readonly maxObservations: number;
}

const LOCAL_CDP_HOSTS = new Set(['127.0.0.1', 'localhost']);

function parseBool(value: unknown, field: string, fallback: boolean): boolean {
  if (value === undefined) return fallback;
  if (typeof value !== 'boolean') {
    throw new TypeError(`${field} must be a boolean`);
  }
  return value;
}

function parseOptionalBool(value: unknown, field: string): boolean | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'boolean') {
    throw new TypeError(`${field} must be a boolean`);
  }
  return value;
}

function parseOptionalNonEmptyString(value: unknown, field: string): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'string') {
    throw new TypeError(`${field} must be a string`);
  }
  const trimmed = value.trim();
  if (!trimmed) {
    throw new RangeError(`${field} must be a non-empty string`);
  }
  return trimmed;
}

function parseIntRange(value: unknown, field: string, min: number, max: number): number | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'number' || !Number.isFinite(value) || !Number.isInteger(value)) {
    throw new RangeError(`${field} must be an integer between ${min} and ${max}`);
  }
  if (value < min || value > max) {
    throw new RangeError(`${field} must be between ${min} and ${max}, got ${value}`);
  }
  return value;
}

/**
 * Validates that a `--cdp-url` points strictly to a local Chromium loopback endpoint
 * (`127.0.0.1` or `localhost`). Never embeds credentials or raw tokens in errors.
 */
export function validateLocalCdpUrl(rawUrl: string): string {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new RangeError('cdpUrl must be a valid local http:// or ws:// URL');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'ws:') {
    throw new RangeError('cdpUrl must use http: or ws: protocol on localhost');
  }
  if (parsed.username || parsed.password) {
    throw new RangeError('cdpUrl must not embed credentials');
  }
  if (!LOCAL_CDP_HOSTS.has(parsed.hostname.toLowerCase())) {
    throw new RangeError('cdpUrl must target a local loopback host (127.0.0.1 or localhost)');
  }
  return rawUrl;
}

/**
 * Parses and validates all Track B1 coverage options and enforces mutual-exclusion contracts:
 * - `--folds` and `--full-page` cannot be specified together.
 * - `--full-page` or `--folds > 1` enters `enhanced` coverageMode unless explicitly overridden.
 * - Normalized output omits raw `fullPage` (exposes `fullPageApplied`) so spreading it into
 *   `planCoverage` never triggers a false mutual-exclusion error.
 */
export function parseCoverageOptions(input: CoverageOptionsInput = {}): ParsedCoverageOptions {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new TypeError('Coverage options must be a plain object');
  }

  const extendedChecks = parseBool(input.extendedChecks, 'extendedChecks', false);

  const rawFolds = parseIntRange(input.folds, 'folds', MIN_FOLDS, MAX_FOLDS);
  const fullPage = parseBool(input.fullPage, 'fullPage', false);
  if (rawFolds !== undefined && fullPage) {
    throw new RangeError('folds and fullPage are mutually exclusive; specify only one');
  }
  const folds = fullPage ? FULL_PAGE_FOLD_CAP : (rawFolds ?? MIN_FOLDS);

  let coverageMode: CoverageMode = fullPage || folds > 1 ? 'enhanced' : 'legacy';
  if (input.coverageMode !== undefined) {
    if (input.coverageMode !== 'legacy' && input.coverageMode !== 'enhanced') {
      throw new RangeError('coverageMode must be "legacy" or "enhanced"');
    }
    coverageMode = input.coverageMode;
  }

  let colorScheme: CoverageColorScheme = 'light';
  if (input.colorScheme !== undefined) {
    if (input.colorScheme !== 'light' && input.colorScheme !== 'dark' && input.colorScheme !== 'both') {
      throw new RangeError('colorScheme must be "light", "dark", or "both"');
    }
    colorScheme = input.colorScheme;
  }

  let consentMode: CoverageConsentMode = 'isolate';
  if (input.consentMode !== undefined) {
    if (input.consentMode !== 'isolate' && input.consentMode !== 'dismiss') {
      throw new RangeError('consentMode must be "isolate" or "dismiss"');
    }
    consentMode = input.consentMode;
  }

  const rawCdpUrl = parseOptionalNonEmptyString(input.cdpUrl, 'cdpUrl');
  const cdpUrl = rawCdpUrl ? validateLocalCdpUrl(rawCdpUrl) : undefined;
  const storageState = parseOptionalNonEmptyString(input.storageState, 'storageState');
  const mobileEmulation = parseOptionalBool(input.mobileEmulation, 'mobileEmulation');
  const maxObservations =
    parseIntRange(input.maxObservations, 'maxObservations', 1, HARD_MAX_OBSERVATIONS) ??
    DEFAULT_MAX_OBSERVATIONS;

  if (cdpUrl) {
    const conflicts: string[] = [];
    if (storageState) conflicts.push('storageState');
    if (input.sharedSession === true) conflicts.push('sharedSession');
    if (folds > 1 || fullPage) conflicts.push(fullPage ? 'fullPage' : 'folds > 1');
    if (input.colorScheme !== undefined) conflicts.push(`colorScheme="${colorScheme}"`);
    if (input.explicitViewports === true) conflicts.push('viewports');
    if (consentMode === 'dismiss') conflicts.push('consentMode="dismiss"');
    if (input.exploreLayers === true) conflicts.push('exploreLayers');
    if (input.focusProbe === true) conflicts.push('focusProbe');
    if (input.responsiveSweep === true) conflicts.push('responsiveSweep');
    if (conflicts.length > 0) {
      throw new RangeError(
        `cdpUrl is read-only and cannot be combined with: ${conflicts.join(', ')}`,
      );
    }
  }

  return {
    extendedChecks,
    coverageMode,
    folds,
    fullPageApplied: fullPage,
    colorScheme,
    ...(cdpUrl ? { cdpUrl } : {}),
    ...(storageState ? { storageState } : {}),
    consentMode,
    ...(mobileEmulation !== undefined ? { mobileEmulation } : {}),
    maxObservations,
  };
}
