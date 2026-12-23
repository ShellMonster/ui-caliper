export interface DynamicRequestInput {
  readonly opticalV2?: unknown;
  readonly focusProbe?: unknown;
  readonly responsiveSweep?: unknown;
  readonly rootCause?: unknown;
  readonly folds?: unknown;
  readonly exploreLayers?: unknown;
  readonly cdpUrl?: unknown;
}

export interface ParsedDynamicRequestOptions {
  readonly opticalV2: boolean;
  readonly focusProbe: boolean;
  readonly responsiveSweep: boolean;
  readonly rootCause: boolean;
}

const ALLOWED_DYNAMIC_OPTION_KEYS = new Set<string>([
  'opticalV2',
  'focusProbe',
  'responsiveSweep',
  'rootCause',
]);

function parseOptionalBool(value: unknown, fieldName: string): boolean | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'boolean') {
    throw new TypeError(`${fieldName} must be a boolean`);
  }
  return value;
}

/**
 * Pure request-layer validator for Track B2 dynamic / optical v2 / root-cause options.
 * Enforces strict typing and contract §6.2/§6.3 mutual-exclusion guardrails
 * with zero filesystem or adapter imports.
 */
export function parseDynamicRequestOptions(
  input: DynamicRequestInput = {},
): ParsedDynamicRequestOptions {
  const opticalV2 = parseOptionalBool(input.opticalV2, 'opticalV2') ?? false;
  const focusProbe = parseOptionalBool(input.focusProbe, 'focusProbe') ?? false;
  const responsiveSweep = parseOptionalBool(input.responsiveSweep, 'responsiveSweep') ?? false;
  const rootCause = parseOptionalBool(input.rootCause, 'rootCause') ?? false;

  const hasCdpUrl = typeof input.cdpUrl === 'string' && input.cdpUrl.trim().length > 0;
  if (hasCdpUrl && (focusProbe || responsiveSweep)) {
    throw new RangeError(
      'focusProbe and responsiveSweep cannot be combined with cdpUrl',
    );
  }

  if (responsiveSweep) {
    if (typeof input.folds === 'number' && Number.isFinite(input.folds) && input.folds > 1) {
      throw new RangeError('responsiveSweep cannot be combined with folds > 1');
    }
    if (input.exploreLayers === true) {
      throw new RangeError('responsiveSweep cannot be combined with exploreLayers');
    }
  }

  return {
    opticalV2,
    focusProbe,
    responsiveSweep,
    rootCause,
  };
}

/** Strict key check for callers passing a dynamic options object directly. */
export function assertAllowedDynamicOptionKeys(raw: Record<string, unknown>): void {
  for (const key of Object.keys(raw)) {
    if (!ALLOWED_DYNAMIC_OPTION_KEYS.has(key)) {
      throw new RangeError(`Unknown dynamic option "${key}"`);
    }
  }
}
