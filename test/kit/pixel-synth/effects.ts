import {
  lerpLinearRgba,
  linearToSrgbChannel,
  rgbaToLinear,
  type LinearRgba,
} from './color-math.js';
import type {
  GradientStop,
  LinearGradientSpec,
  OuterShadowSpec,
  RadialGradientSpec,
  SpecularLipSpec,
  WatermarkPatternSpec,
} from './types.js';

export interface CompiledGradientStop {
  readonly offset: number;
  readonly colorLin: LinearRgba;
}

export interface CompiledLinearGradient {
  readonly ux: number;
  readonly uy: number;
  readonly halfExtent: number;
  readonly stops: readonly CompiledGradientStop[];
}

export interface CompiledRadialGradient {
  readonly cx: number;
  readonly cy: number;
  readonly radius: number;
  readonly stops: readonly CompiledGradientStop[];
}

export interface CompiledOuterShadow {
  readonly offsetX: number;
  readonly offsetY: number;
  readonly blur: number;
  readonly spread: number;
  readonly colorLin: LinearRgba;
}

export interface CompiledSpecularLip {
  readonly heightPx: number;
  readonly side: 'top' | 'bottom' | 'left' | 'right';
  readonly colorLin: LinearRgba;
}

export interface CompiledWatermark {
  readonly ux: number;
  readonly uy: number;
  readonly periodPx: number;
  readonly stripeWidthPx: number;
  readonly colorLin: LinearRgba;
}

function compileStops(stops: readonly GradientStop[]): readonly CompiledGradientStop[] {
  return [...stops]
    .map((s) => ({
      offset: Math.max(0, Math.min(1, s.offset)),
      colorLin: rgbaToLinear(s.color),
    }))
    .sort((a, b) => a.offset - b.offset);
}

function sampleStops(stops: readonly CompiledGradientStop[], t: number): LinearRgba {
  const k = Math.max(0, Math.min(1, t));
  if (stops.length === 0) return { r: 0, g: 0, b: 0, a: 0 };
  if (stops.length === 1 || k <= stops[0].offset) return stops[0].colorLin;
  const last = stops[stops.length - 1];
  if (k >= last.offset) return last.colorLin;
  for (let i = 0; i < stops.length - 1; i++) {
    const a = stops[i];
    const b = stops[i + 1];
    if (k <= b.offset) {
      const span = b.offset - a.offset;
      const frac = span > 1e-9 ? (k - a.offset) / span : 0;
      return lerpLinearRgba(a.colorLin, b.colorLin, frac);
    }
  }
  return last.colorLin;
}

/** Compiles a 2-stop or multi-stop linear gradient into fast per-sample coefficients. */
export function compileLinearGradient(grad: LinearGradientSpec): CompiledLinearGradient {
  const rad = (grad.angleDeg * Math.PI) / 180;
  const ux = Math.cos(rad);
  const uy = Math.sin(rad);
  const halfExtent = Math.abs(ux) * 0.5 + Math.abs(uy) * 0.5;
  const rawStops: readonly GradientStop[] =
    grad.stops && grad.stops.length >= 2
      ? grad.stops
      : [
          { offset: 0, color: grad.from },
          { offset: 1, color: grad.to },
        ];
  return { ux, uy, halfExtent, stops: compileStops(rawStops) };
}

/** Evaluates a compiled linear gradient at canvas point `(px, py)` inside box `(x, y, w, h)`. */
export function evalCompiledLinearGradient(
  grad: CompiledLinearGradient,
  px: number,
  py: number,
  x: number,
  y: number,
  w: number,
  h: number,
): LinearRgba {
  const nx = w > 0 ? (px - x) / w - 0.5 : 0;
  const ny = h > 0 ? (py - y) / h - 0.5 : 0;
  const proj = nx * grad.ux + ny * grad.uy;
  const t = grad.halfExtent > 1e-9 ? (proj + grad.halfExtent) / (2 * grad.halfExtent) : 0.5;
  return sampleStops(grad.stops, t);
}

/** Compiles a radial gradient specified in box-normalized [0..1] coordinates. */
export function compileRadialGradient(grad: RadialGradientSpec): CompiledRadialGradient {
  return {
    cx: grad.cx,
    cy: grad.cy,
    radius: Math.max(1e-4, grad.radius),
    stops: compileStops(grad.stops),
  };
}

/** Evaluates a compiled radial gradient at canvas point `(px, py)` inside box `(x, y, w, h)`. */
export function evalCompiledRadialGradient(
  grad: CompiledRadialGradient,
  px: number,
  py: number,
  x: number,
  y: number,
  w: number,
  h: number,
): LinearRgba {
  const nx = w > 0 ? (px - x) / w : 0.5;
  const ny = h > 0 ? (py - y) / h : 0.5;
  const d = Math.hypot(nx - grad.cx, ny - grad.cy) / grad.radius;
  return sampleStops(grad.stops, d);
}

/** Compiles an outer box drop shadow with Gaussian-approximated soft falloff. */
export function compileOuterShadow(spec: OuterShadowSpec): CompiledOuterShadow {
  return {
    offsetX: spec.offsetX ?? 0,
    offsetY: spec.offsetY ?? 0,
    blur: Math.max(0.5, spec.blur),
    spread: spec.spread ?? 0,
    colorLin: rgbaToLinear(spec.color),
  };
}

/**
 * Evaluates analytical Gaussian-approximated shadow coverage outside a rounded-box SDF.
 * `signedDist` is the SDF distance to the shadow-shifted box minus `spread`.
 * Returns effective shadow alpha in [0, colorLin.a].
 */
export function evalOuterShadowAlpha(signedDist: number, blur: number, maxAlpha: number): number {
  const sigma = Math.max(0.5, blur * 0.5);
  if (signedDist <= -sigma * 2.5) return maxAlpha;
  if (signedDist >= sigma * 3.0) return 0;
  // Smooth erfc approximation: 0.5 * (1 - tanh(k * z)) closely matches 0.5 * erfc(z / sqrt(2))
  const z = signedDist / sigma;
  const cov = 0.5 * (1 - Math.tanh(0.79788456 * z * (1 + 0.044715 * z * z)));
  return maxAlpha * Math.max(0, Math.min(1, cov));
}

/** Compiles a decorative 1px/2px inner specular highlight lip (e.g. `inset 0 1px 0 rgba(...)`). */
export function compileSpecularLip(spec: SpecularLipSpec): CompiledSpecularLip {
  return {
    heightPx: Math.max(0.5, spec.heightPx ?? 1),
    side: spec.side ?? 'top',
    colorLin: rgbaToLinear(spec.color),
  };
}

/** Returns true when `(x, y)` inside box `(bx, by, bw, bh)` lies on the inner specular lip band. */
export function isInsideSpecularLip(
  lip: CompiledSpecularLip,
  x: number,
  y: number,
  bx: number,
  by: number,
  bw: number,
  bh: number,
  strokeW: number,
): boolean {
  const inset = Math.max(0, strokeW);
  const t = lip.heightPx;
  if (lip.side === 'top') {
    return y >= by + inset && y <= by + inset + t;
  }
  if (lip.side === 'bottom') {
    return y >= by + bh - inset - t && y <= by + bh - inset;
  }
  if (lip.side === 'left') {
    return x >= bx + inset && x <= bx + inset + t;
  }
  return x >= bx + bw - inset - t && x <= bx + bw - inset;
}

/** Compiles a diagonal low-opacity periodic watermark stripe pattern. */
export function compileWatermark(spec: WatermarkPatternSpec): CompiledWatermark {
  const rad = ((spec.angleDeg ?? 35) * Math.PI) / 180;
  return {
    ux: Math.cos(rad),
    uy: Math.sin(rad),
    periodPx: Math.max(4, spec.periodPx),
    stripeWidthPx: Math.max(1, spec.stripeWidthPx),
    colorLin: rgbaToLinear(spec.color),
  };
}

/** Returns true when canvas point `(x, y)` hits a watermark stripe. */
export function hitWatermarkStripe(wm: CompiledWatermark, x: number, y: number): boolean {
  const proj = x * wm.ux + y * wm.uy;
  const mod = ((proj % wm.periodPx) + wm.periodPx) % wm.periodPx;
  return mod < wm.stripeWidthPx;
}

/**
 * Applies cross-OS anti-aliasing gamma shaping to glyph coverage `alpha` in [0, 1]:
 * - `aaGamma = 2.2`: standard sRGB / FreeType linear-light grayscale AA (`alpha` unchanged).
 * - `aaGamma = 1.8`: macOS CoreText stroke-thickening AA curve (`alpha^(1.8 / 2.2)` > `alpha`
 *   on fractional edges, accurately modeling CoreText heavier dark-on-light anti-aliased fringes).
 */
export function shapeGlyphAaCoverage(coverage: number, aaGamma: number): number {
  const c = Math.max(0, Math.min(1, coverage));
  if (c <= 0 || c >= 1 || Math.abs(aaGamma - 2.2) < 1e-4) return c;
  const exponent = Math.max(0.5, Math.min(2.0, aaGamma / 2.2));
  return c ** exponent;
}

/**
 * Converts a linear-light pixel average to 8-bit sRGB with optional custom display/AA gamma.
 */
export function linearToDisplaySrgbChannel(lin: number, aaGamma = 2.2): number {
  if (Math.abs(aaGamma - 2.2) < 1e-4) {
    return linearToSrgbChannel(lin);
  }
  const c = Math.max(0, Math.min(1, lin));
  const invGamma = 1 / Math.max(1.2, Math.min(3.0, aaGamma));
  // Blend standard sRGB transfer with gentle CoreText gamma shift for fractional intensities
  const standard = linearToSrgbChannel(c) / 255;
  const shaped = c ** invGamma;
  const out = 0.65 * standard + 0.35 * shaped;
  return Math.max(0, Math.min(255, Math.round(out * 255)));
}
