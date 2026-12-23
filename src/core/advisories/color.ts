import { round2 } from '../geometry.js';
import type { PixelImage } from '../png-codec.js';
import type { AiSlopSignal, AiSlopSignalId } from '../types/l3/advisory.js';
import type { SpecExemptionProof, StandardsStyleFacts } from './types.js';

export const MAX_PIXEL_SAMPLES = 4_096;
export const INDIGO_VIOLET_HUE_MIN = 240;
export const INDIGO_VIOLET_HUE_MAX = 305;
export const MIN_CHROMATIC_OKLCH_CHROMA = 0.06;
export const S1_INDIGO_ENERGY_THRESHOLD = 0.72;
export const S1_MIN_GRADIENTS = 2;
export const S1_MIN_CHROMATIC_SAMPLES = 24;
const BRAND_EXEMPTION_RGB_TOLERANCE = 18;

export interface OklchColor {
  readonly l: number;
  readonly c: number;
  readonly h: number;
}

/**
 * Pure TypeScript sRGB [0..255] -> OKLCh conversion (Bjorn Ottosson OKLab matrix).
 */
export function srgbToOklch(r8: number, g8: number, b8: number): OklchColor {
  const lin = (v: number): number => {
    const s = Math.max(0, Math.min(255, v)) / 255;
    return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  const r = lin(r8);
  const g = lin(g8);
  const b = lin(b8);

  const l = 0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b;
  const m = 0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b;
  const s = 0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b;

  const l_ = Math.cbrt(l);
  const m_ = Math.cbrt(m);
  const s_ = Math.cbrt(s);

  const L = 0.2104542553 * l_ + 0.7936177850 * m_ - 0.0040720468 * s_;
  const a = 1.9779984951 * l_ - 2.4285922050 * m_ + 0.4505937099 * s_;
  const bOk = 0.0259040371 * l_ + 0.7827717662 * m_ - 0.8086757660 * s_;

  const C = Math.hypot(a, bOk);
  let H = (Math.atan2(bOk, a) * 180) / Math.PI;
  if (H < 0) H += 360;
  return { l: L, c: C, h: H };
}

function parseHexRgb(hex: string): readonly [number, number, number] | null {
  const m = /^#([0-9a-fA-F]{6})$/.exec(hex.trim());
  if (!m) return null;
  const num = Number.parseInt(m[1], 16);
  return [(num >> 16) & 0xff, (num >> 8) & 0xff, num & 0xff];
}

function matchesBrandRgb(
  rgb: readonly [number, number, number],
  brandEntries: readonly { readonly ruleId: string; readonly rgb: readonly [number, number, number] }[],
): string | null {
  for (const entry of brandEntries) {
    const dist = Math.hypot(
      rgb[0] - entry.rgb[0],
      rgb[1] - entry.rgb[1],
      rgb[2] - entry.rgb[2],
    );
    if (dist <= BRAND_EXEMPTION_RGB_TOLERANCE) return entry.ruleId;
  }
  return null;
}

function isIndigoVioletHue(h: number): boolean {
  return h >= INDIGO_VIOLET_HUE_MIN && h <= INDIGO_VIOLET_HUE_MAX;
}

export interface ColorSignalEvalResult {
  readonly signals: readonly AiSlopSignal[];
  readonly skips: readonly Readonly<{ id: AiSlopSignalId; reason: string }>[];
  readonly excludedBySpec: readonly Readonly<{ id: AiSlopSignalId; ruleId: string; count: number }>[];
  readonly evaluatedCount: number;
}

function extractBrandProofEntries(
  proofs: readonly SpecExemptionProof[] | undefined,
): { readonly ruleId: string; readonly rgb: readonly [number, number, number] }[] {
  if (!proofs || proofs.length === 0) return [];
  const out: { readonly ruleId: string; readonly rgb: readonly [number, number, number] }[] = [];
  for (const proof of proofs) {
    if (proof.state !== 'passed' || proof.fact !== 'brandColor') continue;
    if (typeof proof.value !== 'string') continue;
    const rgb = parseHexRgb(proof.value);
    if (rgb) out.push({ ruleId: proof.ruleId, rgb });
  }
  return out;
}

/**
 * Evaluates AI-slop color dimension signals (`S1`, `S2`, `S3`).
 * - `S1`: Deterministic bounded grid sampling (`<= 4,096` pixels) on already-decoded `PixelImage`
 *   (or fallback to bounded `styles.colorSamples`), exempting only pixels matching verified L2
 *   `brandColor` proofs before recomputing OKLCH indigo-violet energy ratio.
 * - `S2`: Gradient-clipped headline paired with stacked gradient CTA button.
 * - `S3`: Repeated decorative blur orbs (`>= 2`) or resting colored glow shadows (`>= 2`).
 */
export function evaluateColorSignals(
  styles: StandardsStyleFacts,
  pixels?: PixelImage,
  passedProofs?: readonly SpecExemptionProof[],
): ColorSignalEvalResult {
  const signals: AiSlopSignal[] = [];
  const skips: { id: AiSlopSignalId; reason: string }[] = [];
  const excludedCounts = new Map<string, { id: AiSlopSignalId; ruleId: string; count: number }>();
  const brandEntries = extractBrandProofEntries(passedProofs);
  let evaluatedCount = 0;

  const recordExclusion = (id: AiSlopSignalId, ruleId: string): void => {
    const k = `${id}:${ruleId}`;
    const existing = excludedCounts.get(k);
    if (existing) existing.count++;
    else excludedCounts.set(k, { id, ruleId, count: 1 });
  };

  // --- S1: OKLCH indigo-violet hue monopoly >= 0.72 + >= 2 gradients ---
  if (pixels && pixels.width > 0 && pixels.height > 0 && pixels.data.length >= pixels.width * pixels.height * 4) {
    evaluatedCount++;
    const totalPixels = pixels.width * pixels.height;
    const step = Math.max(1, Math.ceil(Math.sqrt(totalPixels / MAX_PIXEL_SAMPLES)));
    let sampled = 0;
    let chromaticCount = 0;
    let totalChromaEnergy = 0;
    let indigoChromaEnergy = 0;

    for (let y = Math.floor(step / 2); y < pixels.height && sampled < MAX_PIXEL_SAMPLES; y += step) {
      for (let x = Math.floor(step / 2); x < pixels.width && sampled < MAX_PIXEL_SAMPLES; x += step) {
        const idx = (y * pixels.width + x) * 4;
        const a = pixels.data[idx + 3];
        if (a < 128) continue;
        sampled++;
        const rgb: readonly [number, number, number] = [
          pixels.data[idx],
          pixels.data[idx + 1],
          pixels.data[idx + 2],
        ];
        const oklch = srgbToOklch(rgb[0], rgb[1], rgb[2]);
        if (oklch.c < MIN_CHROMATIC_OKLCH_CHROMA) continue;

        const exemptRule = matchesBrandRgb(rgb, brandEntries);
        if (exemptRule) {
          recordExclusion('S1', exemptRule);
          continue;
        }
        chromaticCount++;
        totalChromaEnergy += oklch.c;
        if (isIndigoVioletHue(oklch.h)) {
          indigoChromaEnergy += oklch.c;
        }
      }
    }

    if (chromaticCount < S1_MIN_CHROMATIC_SAMPLES) {
      skips.push({ id: 'S1', reason: 'insufficient-chromatic-samples' });
    } else {
      const ratio = totalChromaEnergy > 0 ? indigoChromaEnergy / totalChromaEnergy : 0;
      if (ratio >= S1_INDIGO_ENERGY_THRESHOLD && styles.gradientCount >= S1_MIN_GRADIENTS) {
        signals.push({
          id: 'S1',
          dimension: 'color',
          actual: round2(ratio),
          threshold: S1_INDIGO_ENERGY_THRESHOLD,
          sampleSize: chromaticCount,
          atomIds: styles.gradientSurfaceAtomIds.slice(0, 8),
        });
      }
    }
  } else if (styles.colorSamples && styles.colorSamples.length > 0) {
    evaluatedCount++;
    let totalChromaEnergy = 0;
    let indigoChromaEnergy = 0;
    let chromaticCount = 0;
    const matchedAtoms: string[] = [];

    for (const sample of styles.colorSamples) {
      const rgb = parseHexRgb(sample.hex);
      if (!rgb) continue;
      const oklch = srgbToOklch(rgb[0], rgb[1], rgb[2]);
      if (oklch.c < MIN_CHROMATIC_OKLCH_CHROMA) continue;
      const exemptRule = matchesBrandRgb(rgb, brandEntries);
      if (exemptRule) {
        recordExclusion('S1', exemptRule);
        continue;
      }
      const w = Math.max(1, sample.weight);
      chromaticCount++;
      totalChromaEnergy += oklch.c * w;
      if (isIndigoVioletHue(oklch.h)) {
        indigoChromaEnergy += oklch.c * w;
        if (matchedAtoms.length < 8) matchedAtoms.push(sample.atomId);
      }
    }

    if (chromaticCount < 3) {
      skips.push({ id: 'S1', reason: 'insufficient-chromatic-samples' });
    } else {
      const ratio = totalChromaEnergy > 0 ? indigoChromaEnergy / totalChromaEnergy : 0;
      if (ratio >= S1_INDIGO_ENERGY_THRESHOLD && styles.gradientCount >= S1_MIN_GRADIENTS) {
        signals.push({
          id: 'S1',
          dimension: 'color',
          actual: round2(ratio),
          threshold: S1_INDIGO_ENERGY_THRESHOLD,
          sampleSize: chromaticCount,
          atomIds: matchedAtoms.length > 0 ? matchedAtoms : styles.gradientSurfaceAtomIds.slice(0, 8),
        });
      }
    }
  } else {
    skips.push({ id: 'S1', reason: 'missing-pixel-frame' });
  }

  // --- S2: gradient-clip headline + stacked gradient button ---
  evaluatedCount++;
  if (styles.gradientTextCount >= 1 && styles.stackedGradientButtonCount >= 1) {
    signals.push({
      id: 'S2',
      dimension: 'color',
      actual: styles.gradientTextCount + styles.stackedGradientButtonCount,
      threshold: 2,
      sampleSize: styles.gradientTextCount + styles.stackedGradientButtonCount,
      atomIds: [
        ...styles.gradientTextAtomIds.slice(0, 4),
        ...styles.stackedGradientButtonAtomIds.slice(0, 4),
      ],
    });
  }

  // --- S3: blur orbs >= 2 OR resting neon glow >= 2 (after brand exemption) ---
  evaluatedCount++;
  let remainingGlowCount = styles.restingGlowCount;
  if (styles.restingGlowColors.length > 0 && brandEntries.length > 0) {
    let exemptedGlows = 0;
    for (const hex of styles.restingGlowColors) {
      const rgb = parseHexRgb(hex);
      if (!rgb) continue;
      const exemptRule = matchesBrandRgb(rgb, brandEntries);
      if (exemptRule) {
        exemptedGlows++;
        recordExclusion('S3', exemptRule);
      }
    }
    remainingGlowCount = Math.max(0, styles.restingGlowCount - exemptedGlows);
  }

  if (styles.blurOrbCount >= 2 || remainingGlowCount >= 2) {
    const actual = Math.max(styles.blurOrbCount, remainingGlowCount);
    signals.push({
      id: 'S3',
      dimension: 'color',
      actual,
      threshold: 2,
      sampleSize: styles.blurOrbCount + remainingGlowCount,
      atomIds: [
        ...styles.blurOrbAtomIds.slice(0, 4),
        ...styles.restingGlowAtomIds.slice(0, 4),
      ],
    });
  }

  return {
    signals,
    skips,
    excludedBySpec: [...excludedCounts.values()],
    evaluatedCount,
  };
}
