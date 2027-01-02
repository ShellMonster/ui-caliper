import { round2, wcagContrastRatio } from '../geometry.js';
import type { PixelImage } from '../png-codec.js';
import type { VisualAtom } from '../types/atom.js';
import type { CoordUnit } from '../types/base.js';
import {
  isInBadgeMask,
  medianRgb,
  rgbAt,
  rgbDist,
  type BadgeMask,
  type Rgb,
} from './primitives.js';

export const LARGE_TEXT_CONTRAST = 3;
export const NORMAL_TEXT_CONTRAST = 4.5;
const CJK_CHAR_RE = /[\u4e00-\u9fff\u3400-\u4dbf\u3040-\u30ff\uac00-\ud7af]/;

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
 * (`optical/single.ts`) and extended optical action-text (`optical/v2/action-text.ts`).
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

export interface LineBackdropUniformity {
  readonly bgRgb: Rgb;
  readonly bgUniformSolid: boolean;
  readonly flatCount: number;
  readonly matchingFlatRatio: number;
  readonly foreignBgRatio: number;
}

/**
 * Estimates the local painted backdrop inside a text line ROI and verifies 4-neighbor
 * flat-pixel uniformity (`flatCount >= 8`, matching flat `>= 85%`, foreign bg `<= 5%`),
 * rejecting gradients, color patches, and photographic backdrops.
 */
export function measureLineBackdropUniformity(
  img: PixelImage,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  scaleFactor: number,
  excludeMasks?: readonly BadgeMask[],
  fgRef?: Rgb,
): LineBackdropUniformity | null {
  const samples: Rgb[] = [];
  const buckets = new Map<number, { count: number; samples: Rgb[] }>();
  const hasMasks = Boolean(excludeMasks && excludeMasks.length > 0);

  const addSample = (x: number, y: number) => {
    if (hasMasks && isInBadgeMask(excludeMasks!, x, y)) return;
    const rgb = rgbAt(img, x, y);
    samples.push(rgb);
    const key = ((rgb[0] >> 3) << 10) | ((rgb[1] >> 3) << 5) | (rgb[2] >> 3);
    const entry = buckets.get(key);
    if (entry) {
      entry.count++;
      entry.samples.push(rgb);
    } else {
      buckets.set(key, { count: 1, samples: [rgb] });
    }
  };

  const w = x1 - x0;
  const h = y1 - y0;
  const stepX = Math.max(1, Math.floor(w / 24));
  const stepY = Math.max(1, Math.floor(h / 12));

  for (let y = y0; y < y1; y += stepY) {
    for (let x = x0; x < x1; x += stepX) {
      addSample(x, y);
    }
  }
  for (let x = x0; x < x1; x += stepX) {
    addSample(x, y0);
    addSample(x, y1 - 1);
  }

  if (samples.length < 4) return null;

  let bestBucket: { count: number; samples: Rgb[] } | null = null;
  for (const bucket of buckets.values()) {
    if (!bestBucket || bucket.count > bestBucket.count) {
      bestBucket = bucket;
    }
  }
  if (!bestBucket) return null;
  const modeSeed = medianRgb(bestBucket.samples);
  const cluster = samples.filter((rgb) => rgbDist(rgb, modeSeed) <= 18);
  const bgRgb = medianRgb(cluster.length > 0 ? cluster : bestBucket.samples);

  const pad = Math.round(1 * scaleFactor);
  const px0 = Math.max(1, x0 - pad);
  const px1 = Math.min(img.width - 1, x1 + pad);
  const py0 = Math.max(1, y0 - pad);
  const py1 = Math.min(img.height - 1, y1 + pad);
  const step = Math.max(1, Math.floor(scaleFactor));
  const imgData = img.data;
  const imgW = img.width;
  const bgR = bgRgb[0];
  const bgG = bgRgb[1];
  const bgB = bgRgb[2];
  const fgR = fgRef ? fgRef[0] : 0;
  const fgG = fgRef ? fgRef[1] : 0;
  const fgB = fgRef ? fgRef[2] : 0;

  let flatCount = 0;
  let matchingFlat = 0;
  let foreignBgCount = 0;
  for (let y = py0; y < py1; y += step) {
    const rowOff = y * imgW;
    for (let x = px0; x < px1; x += step) {
      if (hasMasks && isInBadgeMask(excludeMasks!, x, y)) continue;
      const pIdx = (rowOff + x) * 4;
      const r = imgData[pIdx];
      const g = imgData[pIdx + 1];
      const b = imgData[pIdx + 2];
      const lIdx = pIdx - 4;
      const rIdx = pIdx + 4;
      const uIdx = pIdx - imgW * 4;
      const dIdx = pIdx + imgW * 4;
      const dL =
        (r - imgData[lIdx]) ** 2 + (g - imgData[lIdx + 1]) ** 2 + (b - imgData[lIdx + 2]) ** 2;
      if (dL > 100) continue;
      const dR =
        (r - imgData[rIdx]) ** 2 + (g - imgData[rIdx + 1]) ** 2 + (b - imgData[rIdx + 2]) ** 2;
      if (dR > 100) continue;
      const dU =
        (r - imgData[uIdx]) ** 2 + (g - imgData[uIdx + 1]) ** 2 + (b - imgData[uIdx + 2]) ** 2;
      if (dU > 100) continue;
      const dD =
        (r - imgData[dIdx]) ** 2 + (g - imgData[dIdx + 1]) ** 2 + (b - imgData[dIdx + 2]) ** 2;
      if (dD > 100) continue;
      flatCount++;
      const dBgSq = (r - bgR) ** 2 + (g - bgG) ** 2 + (b - bgB) ** 2;
      if (dBgSq <= 144) {
        matchingFlat++;
      } else if (
        dBgSq >= 576 &&
        (!fgRef || (r - fgR) ** 2 + (g - fgG) ** 2 + (b - fgB) ** 2 > 1296)
      ) {
        foreignBgCount++;
      }
    }
  }
  const matchingFlatRatio = flatCount > 0 ? matchingFlat / flatCount : 0;
  const foreignBgRatio = flatCount > 0 ? foreignBgCount / flatCount : 1;
  const bgUniformSolid =
    flatCount >= 8 && matchingFlatRatio >= 0.85 && foreignBgRatio <= 0.05;

  return {
    bgRgb,
    bgUniformSolid,
    flatCount,
    matchingFlatRatio,
    foreignBgRatio,
  };
}

export interface ThinStrokeCjkAaPassInput {
  readonly text: string;
  readonly labelTruncated?: boolean;
  readonly fontSizePx?: number;
  readonly fontWeight?: number;
  readonly colorRgb?: Rgb;
  readonly cssBgRgb?: Rgb;
  readonly measuredFgRgb?: Rgb;
  readonly measuredBgRgb?: Rgb;
  readonly bgUniformSolid?: boolean;
  readonly minWcag: number;
}

/**
 * 8-gate SSOT verifying whether a small thin-stroke CJK control's sub-threshold pixel contrast
 * is purely anti-aliasing attenuation over a verified uniform solid background.
 * Shared by both T0 (`optical/single.ts`) and extended action-text (`optical/v2/action-text.ts`).
 */
export function isThinStrokeCjkAaVerifiedPass(input: ThinStrokeCjkAaPassInput): boolean {
  if (input.labelTruncated === true) return false;
  const fontSize = input.fontSizePx ?? 14;
  const fontWeight = input.fontWeight ?? 400;
  if (fontSize > 14 || fontWeight > 500) return false;
  if (!CJK_CHAR_RE.test(input.text)) return false;

  if (!input.bgUniformSolid || !input.colorRgb || !input.measuredFgRgb || !input.measuredBgRgb) {
    return false;
  }

  if (input.cssBgRgb && rgbDist(input.cssBgRgb, input.measuredBgRgb) > 16) {
    return false;
  }

  if (wcagContrastRatio(input.colorRgb, input.measuredBgRgb) < input.minWcag) {
    return false;
  }

  const vr = input.colorRgb[0] - input.measuredBgRgb[0];
  const vg = input.colorRgb[1] - input.measuredBgRgb[1];
  const vb = input.colorRgb[2] - input.measuredBgRgb[2];
  const vLenSq = vr * vr + vg * vg + vb * vb;
  if (vLenSq < 400) return false;

  const ur = input.measuredFgRgb[0] - input.measuredBgRgb[0];
  const ug = input.measuredFgRgb[1] - input.measuredBgRgb[1];
  const ub = input.measuredFgRgb[2] - input.measuredBgRgb[2];
  const t = (ur * vr + ug * vg + ub * vb) / vLenSq;
  const minT = fontWeight >= 400 ? 0.45 : 0.22;
  if (t < minT || t > 1.08) return false;

  const tc = Math.max(0, Math.min(1, t));
  const projR = input.measuredBgRgb[0] + tc * vr;
  const projG = input.measuredBgRgb[1] + tc * vg;
  const projB = input.measuredBgRgb[2] + tc * vb;
  const perpDist = Math.hypot(
    input.measuredFgRgb[0] - projR,
    input.measuredFgRgb[1] - projG,
    input.measuredFgRgb[2] - projB,
  );
  return perpDist <= 28;
}

/**
 * Verifies that at least 2/3 of horizontal bin peaks lie along the single-foreground
 * anti-aliasing blend segment `bgRgb -> colorRgb` (`t in [0.05, 1.08]`, `perpDist <= 28`).
 * Used on FreeType/Linux 1x DPR where 14px CJK vertical stems hit full CSS color while
 * diagonal strokes anti-alias lighter, preserving the 2/3 single-foreground consensus
 * invariant while rejecting multi-color or patchy-backdrop text.
 */
export function arePeaksOnCjkAaBlendRay(
  peaks: ReadonlyArray<{ readonly rgb: Rgb }>,
  bgRgb: Rgb,
  colorRgb: Rgb | undefined,
): boolean {
  if (!colorRgb || peaks.length === 0) return false;
  const vr = colorRgb[0] - bgRgb[0];
  const vg = colorRgb[1] - bgRgb[1];
  const vb = colorRgb[2] - bgRgb[2];
  const vLenSq = vr * vr + vg * vg + vb * vb;
  if (vLenSq < 400) return false;

  let onRay = 0;
  for (let i = 0; i < peaks.length; i++) {
    const rgb = peaks[i].rgb;
    const ur = rgb[0] - bgRgb[0];
    const ug = rgb[1] - bgRgb[1];
    const ub = rgb[2] - bgRgb[2];
    const t = (ur * vr + ug * vg + ub * vb) / vLenSq;
    if (t < 0.05 || t > 1.08) continue;
    const tc = Math.max(0, Math.min(1, t));
    const perpDist = Math.hypot(
      rgb[0] - (bgRgb[0] + tc * vr),
      rgb[1] - (bgRgb[1] + tc * vg),
      rgb[2] - (bgRgb[2] + tc * vb),
    );
    if (perpDist <= 28) onRay++;
  }
  return onRay * 3 >= peaks.length * 2;
}
