import {
  validateAdvisoryProfileOption,
  validateSurfaceOption,
} from '../../../core/options-validation.js';
import type { SurfaceOption } from '../../../core/types/config.js';
import type { AdvisoryProfile } from '../../../core/types/l3/advisory.js';
import type { InputSpecDocument } from '../../../core/tokens/v2/types.js';
import { parseInputSpec } from '../../../core/tokens/v2/validate.js';

export interface StandardsRequestOptions {
  readonly advisories: AdvisoryProfile;
  readonly surface?: SurfaceOption;
  readonly layoutSpec?: InputSpecDocument;
}

export interface TokenImportCliOptions {
  readonly tokensPath: string;
  readonly mappingPath: string;
  readonly outPath: string;
}

/**
 * Pure request-option validator for L2 layout specs & L3 advisories.
 * Zero filesystem, adapter, runtime, or Playwright imports.
 */
export function validateAdvisoryProfile(value: unknown): AdvisoryProfile {
  return validateAdvisoryProfileOption(value, 'advisories') ?? 'off';
}

export function validateSurfaceKind(value: unknown): SurfaceOption | undefined {
  return validateSurfaceOption(value, 'surface');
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
