import type { RgbColor, RgbaColor } from './types.js';

/** Converts an 8-bit sRGB channel [0..255] to linear light [0..1] per IEC 61966-2-1. */
export function srgbChannelToLinear(c255: number): number {
  const s = Math.max(0, Math.min(1, c255 / 255));
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

/** Converts linear light [0..1] back to an 8-bit sRGB channel [0..255]. */
export function linearToSrgbChannel(lin: number): number {
  const c = Math.max(0, Math.min(1, lin));
  const s = c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055;
  return Math.max(0, Math.min(255, Math.round(s * 255)));
}

export interface LinearRgba {
  r: number;
  g: number;
  b: number;
  a: number;
}

export function rgbaToLinear(color: RgbaColor): LinearRgba {
  return {
    r: srgbChannelToLinear(color[0]),
    g: srgbChannelToLinear(color[1]),
    b: srgbChannelToLinear(color[2]),
    a: Math.max(0, Math.min(1, color[3])),
  };
}

export function linearToSrgb(lin: LinearRgba): RgbaColor {
  return [
    linearToSrgbChannel(lin.r),
    linearToSrgbChannel(lin.g),
    linearToSrgbChannel(lin.b),
    Math.max(0, Math.min(1, lin.a)),
  ];
}

/**
 * Porter-Duff source-over blending in linear light (un-premultiplied inputs/outputs).
 */
export function blendLinearOver(dst: LinearRgba, src: LinearRgba): LinearRgba {
  const sa = Math.max(0, Math.min(1, src.a));
  if (sa <= 0) return dst;
  const da = Math.max(0, Math.min(1, dst.a));
  const outA = sa + da * (1 - sa);
  if (outA <= 1e-12) return { r: 0, g: 0, b: 0, a: 0 };
  return {
    r: (src.r * sa + dst.r * da * (1 - sa)) / outA,
    g: (src.g * sa + dst.g * da * (1 - sa)) / outA,
    b: (src.b * sa + dst.b * da * (1 - sa)) / outA,
    a: outA,
  };
}

/** Interpolates two linear RGBA colors by t in [0, 1]. */
export function lerpLinearRgba(a: LinearRgba, b: LinearRgba, t: number): LinearRgba {
  const k = Math.max(0, Math.min(1, t));
  return {
    r: a.r + (b.r - a.r) * k,
    g: a.g + (b.g - a.g) * k,
    b: a.b + (b.b - a.b) * k,
    a: a.a + (b.a - a.a) * k,
  };
}

/** Exact WCAG 2.1 relative luminance for an 8-bit sRGB triple. */
export function relativeLuminance(rgb: RgbColor): number {
  const r = srgbChannelToLinear(rgb[0]);
  const g = srgbChannelToLinear(rgb[1]);
  const b = srgbChannelToLinear(rgb[2]);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** Exact unrounded WCAG 2.1 contrast ratio in [1, 21]. */
export function wcagContrastRatio(fg: RgbColor, bg: RgbColor): number {
  const l1 = relativeLuminance(fg);
  const l2 = relativeLuminance(bg);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

/**
 * Independent APCA-W3 0.0.98G-4g perceptual contrast Lc reference calculation.
 * Positive values indicate dark text on light background; negative values indicate light text on dark background.
 */
export function apcaContrastLc(textRgb: RgbColor, bgRgb: RgbColor): number {
  const mainTRC = 2.4;
  const sRco = 0.2126729;
  const sGco = 0.7151522;
  const sBco = 0.0721750;
  const blkThrs = 0.022;
  const blkClmp = 1.414;
  const scaleBoW = 1.14;
  const scaleWoB = 1.14;
  const loBoWoffset = 0.027;
  const loWoBoffset = 0.027;
  const deltaYmin = 0.0005;
  const loClip = 0.1;

  const toY = (rgb: RgbColor): number => {
    const y =
      sRco * (Math.max(0, Math.min(255, rgb[0])) / 255) ** mainTRC +
      sGco * (Math.max(0, Math.min(255, rgb[1])) / 255) ** mainTRC +
      sBco * (Math.max(0, Math.min(255, rgb[2])) / 255) ** mainTRC;
    return y > blkThrs ? y : y + (blkThrs - y) ** blkClmp;
  };

  const txtY = toY(textRgb);
  const bgY = toY(bgRgb);
  if (Math.abs(bgY - txtY) < deltaYmin) return 0;

  if (bgY > txtY) {
    const sapc = (bgY ** 0.56 - txtY ** 0.57) * scaleBoW;
    if (sapc < loClip) return 0;
    return (sapc - loBoWoffset) * 100;
  }
  const sapc = (bgY ** 0.65 - txtY ** 0.62) * scaleWoB;
  if (sapc > -loClip) return 0;
  return (sapc + loWoBoffset) * 100;
}
