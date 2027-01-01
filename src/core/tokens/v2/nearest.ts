import { round2 } from '../../geometry.js';

export interface NearestTokenMatch {
  readonly nearest: number;
  readonly delta: number;
  readonly absDelta: number;
  readonly passed: boolean;
}

function roundTo(value: number, decimals: number): number {
  const factor = Math.pow(10, decimals);
  return Math.round(value * factor) / factor;
}

/**
 * Formats a numeric delta for violation reporting so that:
 * - Non-zero deltas never collapse to `0` (`8.004 - 8 -> 0.004`).
 * - Failing deltas (`|rawDelta| > tolerance`) NEVER round down to `<= tolerance`
 *   (e.g. `8.504 - 8 = 0.504` vs `tolerance = 0.5` prints `0.504`, NOT `0.5`).
 */
export function roundDeltaForTolerance(rawDelta: number, tolerance = 0): number {
  if (rawDelta === 0) return 0;
  const fails = Math.abs(rawDelta) > tolerance;
  for (const decimals of [2, 4, 6]) {
    const rounded = roundTo(rawDelta, decimals);
    if (rounded === 0) continue;
    if (!fails || Math.abs(rounded) > tolerance) return rounded;
  }
  return rawDelta;
}

/**
 * Backward-compatible helper preserving non-zero sub-cent precision.
 */
export function roundPreservingNonZero(value: number, tolerance = 0): number {
  return roundDeltaForTolerance(value, tolerance);
}

/**
 * Formats a measured value against `nearest` and `tolerance` so a failing measurement:
 * - NEVER rounds into the passing interval `[nearest - tolerance, nearest + tolerance]`
 *   (e.g. `8.504` vs `8 ± 0.5` prints `8.504`, NOT `8.5`).
 * - ALWAYS agrees in sign and magnitude with `delta = measured - nearest`
 *   (e.g. `8.0041` vs `8.004` tol `0` prints `8.0041`, NOT `8`).
 */
export function formatMeasuredAgainstNearest(
  measured: number,
  nearest: number,
  passed: boolean,
  tolerance = 0,
): number {
  if (passed) return round2(measured);
  const rawDelta = measured - nearest;
  const targetDelta = roundDeltaForTolerance(rawDelta, tolerance);
  const rawSign = Math.sign(rawDelta);
  for (const decimals of [2, 4, 6]) {
    const rounded = roundTo(measured, decimals);
    const diff = roundTo(rounded - nearest, 6);
    if (Math.sign(diff) !== rawSign) continue;
    if (Math.abs(diff) <= tolerance) continue;
    if (Math.abs(diff - targetDelta) <= Math.max(1e-9, Math.abs(targetDelta) * 1e-3)) {
      return rounded;
    }
  }
  return measured;
}

/**
 * Returns a deduplicated, ascending numeric array for O(log N) nearest-token lookup.
 */
export function prepareSortedScale(values: readonly number[]): readonly number[] {
  if (values.length === 0) return [];
  const copy: number[] = [];
  for (let i = 0; i < values.length; i++) {
    const desc = Object.getOwnPropertyDescriptor(values, String(i));
    if (!desc || !('value' in desc) || desc.get !== undefined || desc.set !== undefined) {
      throw new TypeError(`Invalid or accessor scale entry at index ${i}`);
    }
    copy.push(desc.value as number);
  }
  copy.sort((a, b) => a - b);
  const out: number[] = [copy[0]];
  for (let i = 1; i < copy.length; i++) {
    if (copy[i] !== copy[i - 1]) out.push(copy[i]);
  }
  return out;
}

/**
 * Binary-search nearest token on an ascending array.
 * Ties strictly select the smaller token value.
 * `delta = measured - nearest`.
 */
const FLOAT_NOISE_EPSILON = 1e-9;

function snapFloatDelta(rawDelta: number): number {
  return Math.abs(rawDelta) <= FLOAT_NOISE_EPSILON ? 0 : rawDelta;
}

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
    const rawDelta = snapFloatDelta(measured - nearest);
    return {
      nearest,
      delta: roundDeltaForTolerance(rawDelta, 0),
      absDelta: Math.abs(rawDelta),
    };
  }
  if (measured >= sortedValues[hi]) {
    const nearest = sortedValues[hi];
    const rawDelta = snapFloatDelta(measured - nearest);
    return {
      nearest,
      delta: roundDeltaForTolerance(rawDelta, 0),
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

  const lower = sortedValues[hi];
  const upper = sortedValues[lo];
  const distLower = measured - lower;
  const distUpper = upper - measured;
  const nearest = distLower <= distUpper + FLOAT_NOISE_EPSILON ? lower : upper;
  const rawDelta = snapFloatDelta(measured - nearest);
  return {
    nearest,
    delta: roundDeltaForTolerance(rawDelta, 0),
    absDelta: Math.abs(rawDelta),
  };
}

/**
 * Evaluates a measured numeric value against a pre-sorted token scale.
 * Violation occurs strictly iff `|measured - nearest| > tolerance` (unrounded comparison
 * after snapping IEEE-754 subtraction noise `<= 1e-9`), and reported `delta` preserves
 * sufficient precision to remain strictly `> tolerance`.
 */
export function matchTokenValue(
  sortedValues: readonly number[],
  measured: number,
  tolerance: number,
): NearestTokenMatch {
  if (!Number.isFinite(tolerance) || tolerance < 0) {
    throw new RangeError(`tolerance must be a finite non-negative number, got ${String(tolerance)}`);
  }
  const { nearest, absDelta } = findNearestToken(sortedValues, measured);
  const rawDelta = snapFloatDelta(measured - nearest);
  const passed = absDelta <= tolerance + FLOAT_NOISE_EPSILON;
  return {
    nearest,
    delta: passed ? round2(rawDelta) : roundDeltaForTolerance(rawDelta, tolerance),
    absDelta,
    passed,
  };
}
