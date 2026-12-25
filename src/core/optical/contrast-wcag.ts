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

export interface BinnedContrastOutcome {
  readonly ratio: number;
  readonly fgRgb: Rgb;
}

/**
 * Shared 2/3-bin foreground consensus WCAG contrast evaluator used by both T0
 * (`evaluateBinnedContrastRatio`) and extended optical action-text (`optical/v2/action-text.ts`).
 */
export function resolveBinnedContrastOutcome(
  peaks: ReadonlyArray<{ readonly rgb: Rgb }>,
  bgRgb: Rgb,
  minThreshold: number,
): BinnedContrastOutcome | undefined {
  if (peaks.length === 0) return undefined;
  const fgSeed = medianRgb(peaks.map((p) => p.rgb));
  // Only a common foreground across at least two thirds of bins can prove a pass.
  const supported = peaks.filter((p) => rgbDist(p.rgb, fgSeed) <= 32);
  if (supported.length * 3 >= peaks.length * 2) {
    // Select a real sampled foreground pixel ordered by actual contrast ratio against bgRgb
    // (never synthesizing an artificial RGB color from independent channel medians).
    const ranked = supported
      .map((p) => ({ rgb: p.rgb, ratio: wcagContrastRatio(p.rgb, bgRgb) }))
      .sort(
        (a, b) =>
          a.ratio - b.ratio ||
          a.rgb[0] - b.rgb[0] ||
          a.rgb[1] - b.rgb[1] ||
          a.rgb[2] - b.rgb[2],
      );
    const chosen = ranked[Math.floor((ranked.length - 1) / 2)];
    return { ratio: chosen.ratio, fgRgb: chosen.rgb };
  }
  // Thin antialiased strokes can lack color consensus. If even the
  // highest-contrast peak fails, report that conservative estimate.
  let bestRatio = 0;
  let bestRgb: Rgb = fgSeed;
  for (const p of peaks) {
    const r = wcagContrastRatio(p.rgb, bgRgb);
    if (r > bestRatio) {
      bestRatio = r;
      bestRgb = p.rgb;
    }
  }
  if (bestRatio < minThreshold) {
    return { ratio: bestRatio, fgRgb: bestRgb };
  }
  return undefined;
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
  return resolveBinnedContrastOutcome(peaks, pillBg, minimumContrastRatio(atom, unit))?.ratio;
}
