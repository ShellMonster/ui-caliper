import { round2 } from '../../geometry.js';

export interface NearestTokenMatch {
  readonly nearest: number;
  readonly delta: number;
  readonly absDelta: number;
  readonly passed: boolean;
}

/**
 * Formats a non-zero numeric delta or measured value without collapsing small
 * violations (e.g. `8.004 - 8 = 0.004`) to `0` under 2-decimal rounding.
 */
export function roundPreservingNonZero(value: number): number {
  if (value === 0) return 0;
  const r2 = round2(value);
  if (r2 !== 0) return r2;
  const r4 = Math.round(value * 10_000) / 10_000;
  if (r4 !== 0) return r4;
  return value;
}

/**
 * Rounds a measured value for reporting, keeping extra precision whenever 2-decimal
 * rounding would make a failing measurement appear equal to `nearest`.
 */
export function formatMeasuredAgainstNearest(
  measured: number,
  nearest: number,
  passed: boolean,
): number {
  const r2 = round2(measured);
  if (passed || r2 !== nearest) return r2;
  const r4 = Math.round(measured * 10_000) / 10_000;
  if (r4 !== nearest) return r4;
  return measured;
}

/**
 * Returns a deduplicated, ascending numeric array for O(log N) nearest-token lookup.
 */
export function prepareSortedScale(values: readonly number[]): readonly number[] {
  if (values.length === 0) return [];
  const copy = [...values].sort((a, b) => a - b);
  const out: number[] = [copy[0]];
  for (let i = 1; i < copy.length; i++) {
    if (copy[i] !== copy[i - 1]) out.push(copy[i]);
  }
  return out;
}

/**
 * Binary-search nearest token on an ascending array.
 * Ties strictly select the smaller token value.
 * `delta = measured - nearest`, preserving non-zero precision on sub-cent violations.
 */
export function findNearestToken(
  sortedValues: readonly number[],
  measured: number,
): { readonly nearest: number; readonly delta: number; readonly absDelta: number } {
  if (sortedValues.length === 0) {
    throw new RangeError('Token scale must contain at least one value');
  }
  if (!Number.isFinite(measured)) {
    throw new RangeError(`Measured token value must be finite, got ${String(measured)}`);
  }

  let lo = 0;
  let hi = sortedValues.length - 1;
  if (measured <= sortedValues[0]) {
    const nearest = sortedValues[0];
    const rawDelta = measured - nearest;
    return {
      nearest,
      delta: roundPreservingNonZero(rawDelta),
      absDelta: Math.abs(rawDelta),
    };
  }
  if (measured >= sortedValues[hi]) {
    const nearest = sortedValues[hi];
    const rawDelta = measured - nearest;
    return {
      nearest,
      delta: roundPreservingNonZero(rawDelta),
      absDelta: Math.abs(rawDelta),
    };
  }

  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    const val = sortedValues[mid];
    if (val === measured) {
      return { nearest: val, delta: 0, absDelta: 0 };
    }
    if (val < measured) {
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }

  // hi is the greatest index with sortedValues[hi] < measured; lo === hi + 1.
  const lower = sortedValues[hi];
  const upper = sortedValues[lo];
  const distLower = measured - lower;
  const distUpper = upper - measured;
  // Tie-break: smaller value wins when equidistant.
  const nearest = distLower <= distUpper ? lower : upper;
  const rawDelta = measured - nearest;
  return {
    nearest,
    delta: roundPreservingNonZero(rawDelta),
    absDelta: Math.abs(rawDelta),
  };
}

/**
 * Evaluates a measured numeric value against a pre-sorted token scale.
 * Violation occurs strictly iff `|measured - nearest| > tolerance` (unrounded comparison).
 */
export function matchTokenValue(
  sortedValues: readonly number[],
  measured: number,
  tolerance: number,
): NearestTokenMatch {
  if (!Number.isFinite(tolerance) || tolerance < 0) {
    throw new RangeError(`tolerance must be a finite non-negative number, got ${String(tolerance)}`);
  }
  const { nearest, delta, absDelta } = findNearestToken(sortedValues, measured);
  return {
    nearest,
    delta,
    absDelta,
    passed: absDelta <= tolerance,
  };
}
