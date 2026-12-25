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
  const trimmed = hex.trim();
  const m6 = /^#([0-9a-fA-F]{6})$/.exec(trimmed);
  if (m6) {
    const num = Number.parseInt(m6[1], 16);
    return [(num >> 16) & 0xff, (num >> 8) & 0xff, num & 0xff];
  }
  const m8 = /^#([0-9a-fA-F]{6})([0-9a-fA-F]{2})$/.exec(trimmed);
  if (m8) {
    const alphaByte = Number.parseInt(m8[2], 16);
    if (alphaByte < 128) return null; // transparent brand color cannot exempt opaque ink
    const num = Number.parseInt(m8[1], 16);
    return [(num >> 16) & 0xff, (num >> 8) & 0xff, num & 0xff];
  }
  return null;
}

interface ScopedBrandProofEntry {
  readonly ruleId: string;
  readonly rgb: readonly [number, number, number];
  readonly atomIds: ReadonlySet<string>;
  readonly coversWholeFrame: boolean;
}

function rgbClose(
  a: readonly [number, number, number],
  b: readonly [number, number, number],
): boolean {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) <= BRAND_EXEMPTION_RGB_TOLERANCE;
}

function matchAtomScopedBrandProof(
  atomId: string | undefined,
  rgb: readonly [number, number, number],
  entries: readonly ScopedBrandProofEntry[],
): string | null {
  if (!atomId) return null;
  for (const entry of entries) {
    if (!entry.atomIds.has(atomId)) continue;
    if (rgbClose(rgb, entry.rgb)) return entry.ruleId;
  }
  return null;
}

function matchWholeFrameBrandProof(
  rgb: readonly [number, number, number],
  entries: readonly ScopedBrandProofEntry[],
): string | null {
  for (const entry of entries) {
    if (!entry.coversWholeFrame) continue;
    if (rgbClose(rgb, entry.rgb)) return entry.ruleId;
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
  readonly pixelReads: number;
}

function extractBrandProofEntries(
  proofs: readonly SpecExemptionProof[] | undefined,
  gradientSurfaceAtomIds: readonly string[],
  stylesTruncated: boolean,
): ScopedBrandProofEntry[] {
  if (!proofs || proofs.length === 0) return [];
  const out: ScopedBrandProofEntry[] = [];
  for (const proof of proofs) {
    if (proof.state !== 'passed' || proof.fact !== 'brandColor') continue;
    if (typeof proof.value !== 'string') continue;
    const rgb = parseHexRgb(proof.value);
    if (!rgb) continue;
    const atomIds = new Set(proof.atomIds);
    // NEVER treat bare atomId === 'page' as a full-frame wildcard (a 20x20 <page> custom element
    // produces selector/atomId 'page'!). Require explicit scopeKind === 'frame-backdrop' or full
    // non-truncated coverage of all observed gradient surfaces.
    const coversWholeFrame =
      proof.scopeKind === 'frame-backdrop' ||
      (!stylesTruncated &&
        gradientSurfaceAtomIds.length > 0 &&
        gradientSurfaceAtomIds.every((id) => atomIds.has(id)));
    out.push({ ruleId: proof.ruleId, rgb, atomIds, coversWholeFrame });
  }
  return out;
}

/**
 * Computes a deterministic stride guaranteeing `Math.ceil(w / step) * Math.ceil(h / step) <= MAX_PIXEL_SAMPLES`
 * for ANY aspect ratio (including extreme strips like 203x504).
 */
export function computeBoundedPixelStep(width: number, height: number): number {
  const totalPixels = width * height;
  if (totalPixels <= MAX_PIXEL_SAMPLES) return 1;
  let step = Math.max(1, Math.ceil(Math.sqrt(totalPixels / MAX_PIXEL_SAMPLES)));
  while (Math.ceil(width / step) * Math.ceil(height / step) > MAX_PIXEL_SAMPLES) {
    step++;
  }
  return step;
}

/**
 * Evaluates AI-slop color dimension signals (`S1`, `S2`, `S3`):
 * - `S1`: Deterministic bounded pixel grid sampling (STRICTLY `<= 4,096` total reads including
 *   transparent pixels) on already-decoded `PixelImage`, or fallback to `styles.colorSamples`.
 *   L2 `brandColor` proofs are strictly scoped by matched `atomId` (never exempting unrelated
 *   unproved elements or glows!).
 * - `S2`: Gradient-clipped headline paired with stacked gradient CTA button.
 * - `S3`: Repeated decorative blur orbs (`>= 2`) or resting colored glow shadows (`>= 2`),
 *   exempting ONLY glow elements explicitly named in a matching L2 `brandColor` proof.
 */
export function evaluateColorSignals(
  styles: StandardsStyleFacts,
  pixels?: PixelImage,
  passedProofs?: readonly SpecExemptionProof[],
): ColorSignalEvalResult {
  const signals: AiSlopSignal[] = [];
  const skips: { id: AiSlopSignalId; reason: string }[] = [];
  const excludedCounts = new Map<string, { id: AiSlopSignalId; ruleId: string; count: number }>();
  const brandEntries = extractBrandProofEntries(
    passedProofs,
    styles.gradientSurfaceAtomIds,
    styles.truncated,
  );
  let evaluatedCount = 0;
  let pixelReads = 0;

  const recordExclusion = (id: AiSlopSignalId, ruleId: string): void => {
    const k = `${id}:${ruleId}`;
    const existing = excludedCounts.get(k);
    if (existing) existing.count++;
    else excludedCounts.set(k, { id, ruleId, count: 1 });
  };

  // --- S1: OKLCH indigo-violet hue monopoly >= 0.72 + >= 2 gradients ---
  if (
    pixels &&
    pixels.width > 0 &&
    pixels.height > 0 &&
    pixels.data.length >= pixels.width * pixels.height * 4
  ) {
    const step = computeBoundedPixelStep(pixels.width, pixels.height);
    let chromaticCount = 0;
    let totalChromaEnergy = 0;
    let indigoChromaEnergy = 0;

    outer: for (let y = Math.floor(step / 2); y < pixels.height; y += step) {
      for (let x = Math.floor(step / 2); x < pixels.width; x += step) {
        if (pixelReads >= MAX_PIXEL_SAMPLES) break outer;
        pixelReads++;
        const idx = (y * pixels.width + x) * 4;
        const a = pixels.data[idx + 3];
        if (a < 128) continue;

        const rgb: readonly [number, number, number] = [
          pixels.data[idx],
          pixels.data[idx + 1],
          pixels.data[idx + 2],
        ];
        const oklch = srgbToOklch(rgb[0], rgb[1], rgb[2]);
        if (oklch.c < MIN_CHROMATIC_OKLCH_CHROMA) continue;

        const exemptRule = matchWholeFrameBrandProof(rgb, brandEntries);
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
      evaluatedCount++;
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
    let totalChromaEnergy = 0;
    let indigoChromaEnergy = 0;
    let chromaticCount = 0;
    const matchedAtoms: string[] = [];

    for (const sample of styles.colorSamples) {
      const rgb = parseHexRgb(sample.hex);
      if (!rgb) continue;
      const oklch = srgbToOklch(rgb[0], rgb[1], rgb[2]);
      if (oklch.c < MIN_CHROMATIC_OKLCH_CHROMA) continue;

      // Strict atom-scoped exemption: only exempt this exact proved element!
      const exemptRule = matchAtomScopedBrandProof(sample.atomId, rgb, brandEntries);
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
      evaluatedCount++;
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

  // --- S3: blur orbs >= 2 OR resting neon glow >= 2 (strict atom-scoped brand exemption!) ---
  evaluatedCount++;
  let remainingGlowCount = styles.restingGlowCount;
  const remainingGlowAtomIds: string[] = [];
  if (styles.restingGlowColors.length > 0 && brandEntries.length > 0) {
    let exemptedGlows = 0;
    const len = Math.min(styles.restingGlowColors.length, styles.restingGlowAtomIds.length);
    for (let i = 0; i < len; i++) {
      const hex = styles.restingGlowColors[i];
      const glowAtomId = styles.restingGlowAtomIds[i];
      const rgb = parseHexRgb(hex);
      const exemptRule = rgb ? matchAtomScopedBrandProof(glowAtomId, rgb, brandEntries) : null;
      if (exemptRule) {
        exemptedGlows++;
        recordExclusion('S3', exemptRule);
      } else {
        remainingGlowAtomIds.push(glowAtomId);
      }
    }
    for (let i = len; i < styles.restingGlowAtomIds.length; i++) {
      remainingGlowAtomIds.push(styles.restingGlowAtomIds[i]);
    }
    remainingGlowCount = Math.max(0, styles.restingGlowCount - exemptedGlows);
  } else {
    remainingGlowAtomIds.push(...styles.restingGlowAtomIds);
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
        ...remainingGlowAtomIds.slice(0, 4),
      ],
    });
  }

  return {
    signals,
    skips,
    excludedBySpec: [...excludedCounts.values()],
    evaluatedCount,
    pixelReads,
  };
}
