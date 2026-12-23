import type { AdvisoryProfile, SurfaceKind } from '../../../core/types/l3/advisory.js';
import type { InputSpecDocument } from '../../../core/tokens/v2/types.js';
import { parseInputSpec } from '../../../core/tokens/v2/validate.js';

export interface StandardsRequestOptions {
  readonly advisories: AdvisoryProfile;
  readonly surface?: SurfaceKind;
  readonly layoutSpec?: InputSpecDocument;
}

export interface TokenImportCliOptions {
  readonly tokensPath: string;
  readonly mappingPath: string;
  readonly outPath: string;
}

const VALID_ADVISORY_PROFILES: ReadonlySet<string> = new Set(['off', 'ai-slop', 'craft']);
const VALID_SURFACES: ReadonlySet<string> = new Set(['marketing-landing', 'app-workspace']);

/**
 * Pure request-option validator for L2 layout specs & L3 advisories.
 * Zero filesystem, adapter, runtime, or Playwright imports.
 */
export function validateAdvisoryProfile(value: unknown): AdvisoryProfile {
  if (value === undefined) return 'off';
  if (typeof value !== 'string' || !VALID_ADVISORY_PROFILES.has(value)) {
    throw new RangeError(`advisories must be one of off, ai-slop, craft; got ${String(value)}`);
  }
  return value as AdvisoryProfile;
}

export function validateSurfaceKind(value: unknown): SurfaceKind | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || !VALID_SURFACES.has(value)) {
    throw new RangeError(
      `surface must be marketing-landing or app-workspace; got ${String(value)}`,
    );
  }
  return value as SurfaceKind;
}

export function normalizeStandardsRequestOptions(raw: {
  readonly advisories?: unknown;
  readonly surface?: unknown;
  readonly layoutSpec?: unknown;
}): StandardsRequestOptions {
  const advisories = validateAdvisoryProfile(raw.advisories);
  const surface = validateSurfaceKind(raw.surface);
  const layoutSpec =
    raw.layoutSpec !== undefined ? parseInputSpec(raw.layoutSpec) : undefined;
  return {
    advisories,
    ...(surface ? { surface } : {}),
    ...(layoutSpec ? { layoutSpec } : {}),
  };
}

export function validateTokenImportCliOptions(raw: unknown): TokenImportCliOptions {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new TypeError('token import options must be a plain object');
  }
  const obj = raw as Record<string, unknown>;
  for (const key of ['tokensPath', 'mappingPath', 'outPath'] as const) {
    const val = obj[key];
    if (typeof val !== 'string' || !val.trim() || val.length > 2048) {
      throw new TypeError(`token import option "${key}" must be a non-empty path string`);
    }
  }
  return {
    tokensPath: (obj.tokensPath as string).trim(),
    mappingPath: (obj.mappingPath as string).trim(),
    outPath: (obj.outPath as string).trim(),
  };
}
