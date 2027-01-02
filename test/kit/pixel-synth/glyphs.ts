import type { BaseGlyphTemplateId, GlyphTemplateId } from './types.js';

export interface GlyphTemplateDescriptor {
  readonly id: GlyphTemplateId;
  /** Whether the glyph template contains at least one fully enclosed background cavity (Halo risk). */
  readonly hasEnclosedCavityHalo: boolean;
  /** Whether the glyph template includes Latin descender strokes below the baseline. */
  readonly hasDescender: boolean;
  /** Returns true when normalized point (u, v) in [0, 1] x [0, 1] lies inside solid glyph ink. */
  readonly hitTest: (u: number, v: number) => boolean;
}

function inRect(u: number, v: number, x0: number, y0: number, x1: number, y1: number): boolean {
  return u >= x0 && u <= x1 && v >= y0 && v <= y1;
}

function inRing(
  u: number,
  v: number,
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  thickness: number,
): boolean {
  const dx = (u - cx) / rx;
  const dy = (v - cy) / ry;
  const dOuter = dx * dx + dy * dy;
  if (dOuter > 1) return false;
  const irx = Math.max(0.01, rx - thickness);
  const iry = Math.max(0.01, ry - thickness);
  const idx = (u - cx) / irx;
  const idy = (v - cy) / iry;
  return idx * idx + idy * idy >= 1;
}

function distToSegment(
  px: number,
  py: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
): number {
  const vx = x1 - x0;
  const vy = y1 - y0;
  const lenSq = vx * vx + vy * vy;
  if (lenSq <= 1e-12) return Math.hypot(px - x0, py - y0);
  const t = Math.max(0, Math.min(1, ((px - x0) * vx + (py - y0) * vy) / lenSq));
  return Math.hypot(px - (x0 + t * vx), py - (y0 + t * vy));
}

/** Uppercase flat-top 'HE': crisp symmetric cap-height strokes, no descenders, no enclosed cavity. */
function hitHE(u: number, v: number): boolean {
  // 'H' in u=[0.04, 0.44], v=[0.08, 0.92]
  if (inRect(u, v, 0.04, 0.08, 0.14, 0.92)) return true;
  if (inRect(u, v, 0.34, 0.08, 0.44, 0.92)) return true;
  if (inRect(u, v, 0.14, 0.45, 0.34, 0.55)) return true;
  // 'E' in u=[0.56, 0.96], v=[0.08, 0.92]
  if (inRect(u, v, 0.56, 0.08, 0.66, 0.92)) return true;
  if (inRect(u, v, 0.66, 0.08, 0.96, 0.18)) return true;
  if (inRect(u, v, 0.66, 0.45, 0.90, 0.55)) return true;
  if (inRect(u, v, 0.66, 0.82, 0.96, 0.92)) return true;
  return false;
}

/** Lowercase 'xoe': compact x-height core band with enclosed counter cavities in 'o' and 'e'. */
function hitXoe(u: number, v: number): boolean {
  // 'x' in u=[0.04, 0.28], v=[0.24, 0.80]
  if (distToSegment(u, v, 0.06, 0.26, 0.26, 0.78) <= 0.045) return true;
  if (distToSegment(u, v, 0.26, 0.26, 0.06, 0.78) <= 0.045) return true;
  // 'o' in u=[0.35, 0.63], v=[0.24, 0.80] — full enclosed ring cavity
  if (inRing(u, v, 0.49, 0.52, 0.14, 0.28, 0.048)) return true;
  // 'e' in u=[0.70, 0.96], v=[0.24, 0.80] — enclosed top counter + crossbar
  if (inRing(u, v, 0.83, 0.52, 0.13, 0.28, 0.046) && !(u > 0.83 && v > 0.54 && v < 0.68)) {
    return true;
  }
  if (inRect(u, v, 0.71, 0.47, 0.95, 0.55)) return true;
  return false;
}

/** Descender-heavy 'gjpqy': x-height core [0.16..0.64] + deep descender zone [0.64..0.98]. */
function hitGjpqy(u: number, v: number): boolean {
  // 'g' with enclosed bowl + descender hook
  if (inRing(u, v, 0.11, 0.40, 0.08, 0.22, 0.032)) return true;
  if (inRect(u, v, 0.16, 0.22, 0.195, 0.88)) return true;
  if (inRect(u, v, 0.05, 0.84, 0.195, 0.94)) return true;
  // 'j' with dot and descender
  if (inRect(u, v, 0.28, 0.08, 0.32, 0.16)) return true;
  if (inRect(u, v, 0.28, 0.24, 0.32, 0.88)) return true;
  if (inRect(u, v, 0.23, 0.86, 0.32, 0.95)) return true;
  // 'p' with stem + enclosed bowl
  if (inRect(u, v, 0.40, 0.20, 0.435, 0.96)) return true;
  if (inRing(u, v, 0.49, 0.40, 0.075, 0.20, 0.032)) return true;
  // 'q' with enclosed bowl + right descender stem
  if (inRing(u, v, 0.66, 0.40, 0.075, 0.20, 0.032)) return true;
  if (inRect(u, v, 0.715, 0.20, 0.75, 0.96)) return true;
  // 'y' diagonal strokes descending to bottom
  if (distToSegment(u, v, 0.82, 0.22, 0.89, 0.62) <= 0.025) return true;
  if (distToSegment(u, v, 0.96, 0.22, 0.84, 0.95) <= 0.025) return true;
  return false;
}

/** Short numeric '12': flat cap height, no descenders, no enclosed cavity. */
function hit12(u: number, v: number): boolean {
  // '1'
  if (inRect(u, v, 0.22, 0.12, 0.32, 0.88)) return true;
  if (inRect(u, v, 0.14, 0.18, 0.24, 0.28)) return true;
  if (inRect(u, v, 0.12, 0.78, 0.42, 0.88)) return true;
  // '2'
  if (inRect(u, v, 0.56, 0.12, 0.88, 0.22)) return true;
  if (inRect(u, v, 0.78, 0.12, 0.88, 0.50)) return true;
  if (inRect(u, v, 0.56, 0.45, 0.88, 0.55)) return true;
  if (inRect(u, v, 0.56, 0.45, 0.66, 0.88)) return true;
  if (inRect(u, v, 0.56, 0.78, 0.90, 0.88)) return true;
  return false;
}

/** Dense CJK ideograph pair ('田'+'口' structure): high fill density + enclosed cavities. */
function hitCjk(u: number, v: number): boolean {
  // Left ideograph '田' in u=[0.04, 0.46], v=[0.08, 0.92]
  if (inRect(u, v, 0.04, 0.08, 0.46, 0.18)) return true;
  if (inRect(u, v, 0.04, 0.82, 0.46, 0.92)) return true;
  if (inRect(u, v, 0.04, 0.08, 0.13, 0.92)) return true;
  if (inRect(u, v, 0.37, 0.08, 0.46, 0.92)) return true;
  if (inRect(u, v, 0.21, 0.18, 0.29, 0.82)) return true;
  if (inRect(u, v, 0.13, 0.46, 0.37, 0.54)) return true;
  // Right ideograph '回' in u=[0.54, 0.96], v=[0.08, 0.92]
  if (inRect(u, v, 0.54, 0.08, 0.96, 0.18)) return true;
  if (inRect(u, v, 0.54, 0.82, 0.96, 0.92)) return true;
  if (inRect(u, v, 0.54, 0.08, 0.63, 0.92)) return true;
  if (inRect(u, v, 0.87, 0.08, 0.96, 0.92)) return true;
  if (inRect(u, v, 0.68, 0.32, 0.82, 0.40)) return true;
  if (inRect(u, v, 0.68, 0.60, 0.82, 0.68)) return true;
  if (inRect(u, v, 0.68, 0.32, 0.74, 0.68)) return true;
  if (inRect(u, v, 0.76, 0.32, 0.82, 0.68)) return true;
  return false;
}

/** Eccentric right-pointing play triangle '▶': area centroid sits at u ≈ 0.37 (left of box center 0.5). */
function hitPlayIcon(u: number, v: number): boolean {
  const x0 = 0.12;
  const x1 = 0.92;
  const y0 = 0.08;
  const y1 = 0.92;
  if (u < x0 || u > x1 || v < y0 || v > y1) return false;
  const t = (u - x0) / (x1 - x0);
  const halfSpan = (1 - t) * ((y1 - y0) / 2);
  const midY = (y0 + y1) / 2;
  return Math.abs(v - midY) <= halfSpan;
}

export const GLYPH_TEMPLATES: Readonly<Record<BaseGlyphTemplateId, GlyphTemplateDescriptor>> = {
  HE: { id: 'HE', hasEnclosedCavityHalo: false, hasDescender: false, hitTest: hitHE },
  xoe: { id: 'xoe', hasEnclosedCavityHalo: true, hasDescender: false, hitTest: hitXoe },
  gjpqy: { id: 'gjpqy', hasEnclosedCavityHalo: true, hasDescender: true, hitTest: hitGjpqy },
  '12': { id: '12', hasEnclosedCavityHalo: false, hasDescender: false, hitTest: hit12 },
  cjk: { id: 'cjk', hasEnclosedCavityHalo: true, hasDescender: false, hitTest: hitCjk },
  'play-icon': { id: 'play-icon', hasEnclosedCavityHalo: false, hasDescender: false, hitTest: hitPlayIcon },
};
