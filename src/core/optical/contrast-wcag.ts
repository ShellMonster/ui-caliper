import { round2, wcagContrastRatio } from '../geometry.js';
import type { VisualAtom } from '../types/atom.js';
import type { CoordUnit } from '../types/base.js';
import { medianRgb, rgbDist, type Rgb } from './primitives.js';

export const LARGE_TEXT_CONTRAST = 3;
export const NORMAL_TEXT_CONTRAST = 4.5;

export function minimumContrastForFont(
  fontSizePx: number,
  fontWeight: number,
  unit: CoordUnit,
  isGraphicControl = false,
): number {
  // SC 1.4.3 uses print points. Web font sizes are CSS px, independent of screenshot scale.
  const points = fontWeight >= 700 ? 14 : 18;
  const isLargeText = fontSizePx >= (unit === 'px' ? (points * 96) / 72 : points);
  return isLargeText || isGraphicControl ? LARGE_TEXT_CONTRAST : NORMAL_TEXT_CONTRAST;
}

export function minimumContrastRatio(atom: VisualAtom, unit: CoordUnit): number {
  return minimumContrastForFont(
    atom.fontSizePx ?? 14,
    atom.fontWeight ?? 400,
    unit,
    atom.isGraphicControl === true,
  );
}

export function reportedContrastRatio(raw: number): number {
  const rounded = round2(raw);
  // Keep the usual two decimals without rounding a failure up to a WCAG threshold.
  if (raw < rounded && (rounded === LARGE_TEXT_CONTRAST || rounded === NORMAL_TEXT_CONTRAST)) {
    return Math.floor(raw * 100) / 100;
  }
  return rounded;
}

/**
 * Evaluates unrounded WCAG 2.2 contrast ratio from 28-bin horizontal peak samples.
 * Requires >= 2/3 of non-empty bins to agree on a common foreground color before
 * returning a passing contrast ratio; otherwise reports the best peak only if all fail.
 */
export function evaluateBinnedContrastRatio(
  inkBins: ReadonlyArray<{ dist: number; rgb: Rgb } | undefined>,
  sampleCount: number,
  pillBg: Rgb,
  atom: VisualAtom,
  unit: CoordUnit,
): number | undefined {
  if (sampleCount < 6) return undefined;
  const peaks = inkBins.filter((b): b is { dist: number; rgb: Rgb } => Boolean(b));
  if (peaks.length === 0) return undefined;
  const fg = medianRgb(peaks.map((p) => p.rgb));
  // Only a common foreground across at least two thirds of bins can prove a pass.
  const supported = peaks.filter((p) => rgbDist(p.rgb, fg) <= 32);
  if (supported.length * 3 >= peaks.length * 2) {
    return wcagContrastRatio(medianRgb(supported.map((p) => p.rgb)), pillBg);
  }
  // Thin antialiased strokes can lack color consensus. If even the
  // highest-contrast peak fails, report that conservative estimate.
  const bestRatio = Math.max(...peaks.map((p) => wcagContrastRatio(p.rgb, pillBg)));
  if (bestRatio < minimumContrastRatio(atom, unit)) return bestRatio;
  return undefined;
}
