import type { GlyphTemplateDescriptor } from './glyphs.js';

export type ExtendedGlyphTemplateId =
  | 'O80B'
  | 'v2.4'
  | '99+'
  | 'Ágjp'
  | 'cjk-dense'
  | 'cjk-sparse'
  | 'arabic-rtl'
  | 'play-triangle'
  | 'search-magnifier'
  | 'bell-dot';

export interface NormalizedPoint {
  readonly u: number;
  readonly v: number;
}

export interface ExtendedGlyphTemplateDescriptor extends GlyphTemplateDescriptor {
  readonly isShortNumericBadge: boolean;
  /** Normalized centers of enclosed background cavities inside glyph strokes, if any. */
  readonly enclosedCavityCenters?: readonly NormalizedPoint[];
}

function inRect(u: number, v: number, x0: number, y0: number, x1: number, y1: number): boolean {
  return u >= x0 && u <= x1 && v >= y0 && v <= y1;
}

function inEllipse(u: number, v: number, cx: number, cy: number, rx: number, ry: number): boolean {
  const dx = (u - cx) / rx;
  const dy = (v - cy) / ry;
  return dx * dx + dy * dy <= 1;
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
  if (!inEllipse(u, v, cx, cy, rx, ry)) return false;
  const irx = Math.max(0.01, rx - thickness);
  const iry = Math.max(0.01, ry - thickness);
  return !inEllipse(u, v, cx, cy, irx, iry);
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

/** 'O80B': 4 bold glyphs with explicit enclosed counters for Halo P15 closed-cavity tests. */
function hitO80B(u: number, v: number): boolean {
  // 'O' in u=[0.02, 0.22], v=[0.08, 0.92]
  if (inRing(u, v, 0.12, 0.5, 0.1, 0.42, 0.038)) return true;
  // '8' in u=[0.27, 0.47]: upper & lower closed loops
  if (inRing(u, v, 0.37, 0.31, 0.095, 0.23, 0.036)) return true;
  if (inRing(u, v, 0.37, 0.69, 0.1, 0.23, 0.036)) return true;
  // '0' in u=[0.52, 0.72]: narrow oval ring
  if (inRing(u, v, 0.62, 0.5, 0.095, 0.42, 0.036)) return true;
  // 'B' in u=[0.77, 0.98]: stem + two closed D-counters
  if (inRect(u, v, 0.77, 0.08, 0.83, 0.92)) return true;
  if (u >= 0.81 && inRing(u, v, 0.86, 0.3, 0.11, 0.22, 0.036)) return true;
  if (u >= 0.81 && inRing(u, v, 0.86, 0.7, 0.115, 0.22, 0.036)) return true;
  return false;
}

/** Short numeric badge 'v2.4': compact x-height 'v', cap digits '2' & '4', decimal dot. */
function hitV24(u: number, v: number): boolean {
  // 'v' in u=[0.03, 0.23], v=[0.28, 0.86]
  if (distToSegment(u, v, 0.05, 0.3, 0.13, 0.84) <= 0.034) return true;
  if (distToSegment(u, v, 0.21, 0.3, 0.13, 0.84) <= 0.034) return true;
  // '2' in u=[0.28, 0.52], v=[0.12, 0.86]
  if (inRect(u, v, 0.28, 0.12, 0.52, 0.22)) return true;
  if (inRect(u, v, 0.44, 0.12, 0.52, 0.5)) return true;
  if (inRect(u, v, 0.28, 0.44, 0.52, 0.54)) return true;
  if (inRect(u, v, 0.28, 0.44, 0.36, 0.86)) return true;
  if (inRect(u, v, 0.28, 0.76, 0.52, 0.86)) return true;
  // '.' in u=[0.57, 0.64], v=[0.74, 0.86]
  if (inRect(u, v, 0.57, 0.74, 0.64, 0.86)) return true;
  // '4' in u=[0.69, 0.96], v=[0.12, 0.86]
  if (inRect(u, v, 0.69, 0.12, 0.77, 0.56)) return true;
  if (inRect(u, v, 0.69, 0.48, 0.96, 0.58)) return true;
  if (inRect(u, v, 0.87, 0.12, 0.95, 0.86)) return true;
  return false;
}

/** Short numeric badge '99+': two closed-bowl '9' digits and centered '+' symbol. */
function hit99Plus(u: number, v: number): boolean {
  const hitNine = (xOff: number): boolean => {
    if (inRing(u, v, xOff + 0.13, 0.34, 0.11, 0.22, 0.038)) return true;
    if (inRect(u, v, xOff + 0.19, 0.24, xOff + 0.245, 0.86)) return true;
    if (inRect(u, v, xOff + 0.05, 0.76, xOff + 0.245, 0.86)) return true;
    return false;
  };
  if (hitNine(0.03)) return true;
  if (hitNine(0.34)) return true;
  // '+' in u=[0.69, 0.95], v=[0.28, 0.74]
  if (inRect(u, v, 0.785, 0.28, 0.855, 0.74)) return true;
  if (inRect(u, v, 0.69, 0.46, 0.95, 0.56)) return true;
  return false;
}

/** Extreme two-sided vertical excursion 'Ágjp': top acute accent + deep descenders. */
function hitAgjp(u: number, v: number): boolean {
  // Acute accent over 'A' in v=[0.02, 0.14]
  if (distToSegment(u, v, 0.11, 0.12, 0.18, 0.03) <= 0.024) return true;
  // 'A' in u=[0.03, 0.24], v=[0.18, 0.72]
  if (distToSegment(u, v, 0.135, 0.2, 0.05, 0.7) <= 0.028) return true;
  if (distToSegment(u, v, 0.135, 0.2, 0.22, 0.7) <= 0.028) return true;
  if (inRect(u, v, 0.075, 0.48, 0.195, 0.55)) return true;
  // 'g' in u=[0.29, 0.49], bowl + deep descender
  if (inRing(u, v, 0.39, 0.46, 0.09, 0.18, 0.032)) return true;
  if (inRect(u, v, 0.45, 0.3, 0.488, 0.92)) return true;
  if (inRect(u, v, 0.31, 0.86, 0.488, 0.95)) return true;
  // 'j' in u=[0.55, 0.69], dot + descender
  if (inRect(u, v, 0.61, 0.18, 0.655, 0.26)) return true;
  if (inRect(u, v, 0.61, 0.3, 0.655, 0.92)) return true;
  if (inRect(u, v, 0.55, 0.87, 0.655, 0.96)) return true;
  // 'p' in u=[0.74, 0.96], stem + bowl
  if (inRect(u, v, 0.74, 0.3, 0.785, 0.96)) return true;
  if (inRing(u, v, 0.86, 0.48, 0.09, 0.18, 0.032)) return true;
  return false;
}

/** High-density CJK '田日': dense horizontal/vertical grid strokes with enclosed cells. */
function hitCjkDense(u: number, v: number): boolean {
  // '田' in u=[0.04, 0.46], v=[0.08, 0.92]
  if (inRect(u, v, 0.04, 0.08, 0.46, 0.18)) return true;
  if (inRect(u, v, 0.04, 0.82, 0.46, 0.92)) return true;
  if (inRect(u, v, 0.04, 0.08, 0.13, 0.92)) return true;
  if (inRect(u, v, 0.37, 0.08, 0.46, 0.92)) return true;
  if (inRect(u, v, 0.21, 0.18, 0.29, 0.82)) return true;
  if (inRect(u, v, 0.13, 0.45, 0.37, 0.55)) return true;
  // '日' in u=[0.54, 0.96], v=[0.08, 0.92]
  if (inRect(u, v, 0.54, 0.08, 0.96, 0.18)) return true;
  if (inRect(u, v, 0.54, 0.82, 0.96, 0.92)) return true;
  if (inRect(u, v, 0.54, 0.08, 0.63, 0.92)) return true;
  if (inRect(u, v, 0.87, 0.08, 0.96, 0.92)) return true;
  if (inRect(u, v, 0.63, 0.45, 0.87, 0.55)) return true;
  return false;
}

/** Low-density CJK '一二': sparse horizontal strokes only (no enclosed cavity). */
function hitCjkSparse(u: number, v: number): boolean {
  // '一' in u=[0.06, 0.44], centered bar
  if (inRect(u, v, 0.06, 0.44, 0.44, 0.56)) return true;
  // '二' in u=[0.56, 0.94], upper shorter bar + lower wider bar
  if (inRect(u, v, 0.62, 0.24, 0.88, 0.35)) return true;
  if (inRect(u, v, 0.56, 0.65, 0.94, 0.76)) return true;
  return false;
}

/** Arabic RTL cursive ligature baseline + upper/lower nuqta dots + descending tail. */
function hitArabicRtl(u: number, v: number): boolean {
  // Right-to-left connected baseline in u=[0.14, 0.94], v=[0.46, 0.58]
  if (inRect(u, v, 0.14, 0.46, 0.94, 0.58)) return true;
  // Tall right-side Alef/Lam stem (RTL starts on right)
  if (inRect(u, v, 0.84, 0.1, 0.93, 0.58)) return true;
  // Mid-word vertical tooth + upper double dots (nuqta)
  if (inRect(u, v, 0.62, 0.3, 0.7, 0.58)) return true;
  if (inEllipse(u, v, 0.61, 0.18, 0.035, 0.06)) return true;
  if (inEllipse(u, v, 0.7, 0.18, 0.035, 0.06)) return true;
  // Mid-left bowl loop + lower dot
  if (inRing(u, v, 0.42, 0.46, 0.085, 0.14, 0.034)) return true;
  if (inEllipse(u, v, 0.42, 0.74, 0.04, 0.065)) return true;
  // Left-side RTL final descending hook (Nun / Ya tail)
  if (inRect(u, v, 0.14, 0.46, 0.22, 0.86)) return true;
  if (inRect(u, v, 0.05, 0.78, 0.22, 0.9)) return true;
  if (inEllipse(u, v, 0.13, 0.32, 0.038, 0.06)) return true;
  return false;
}

/** Right-pointing play triangle '▶': area centroid sits at u = 1/3 along span (left of bbox center). */
function hitPlayTriangle(u: number, v: number): boolean {
  const x0 = 0.1;
  const x1 = 0.9;
  const y0 = 0.08;
  const y1 = 0.92;
  if (u < x0 || u > x1 || v < y0 || v > y1) return false;
  const t = (u - x0) / (x1 - x0);
  const halfSpan = (1 - t) * ((y1 - y0) / 2);
  const midY = (y0 + y1) / 2;
  return Math.abs(v - midY) <= halfSpan;
}

/** Magnifying glass '🔍': thick lens ring at upper-left + diagonal handle extending bottom-right. */
function hitSearchMagnifier(u: number, v: number): boolean {
  // Lens ring centered at (0.38, 0.38), radius 0.28, thick stroke 0.09
  if (inRing(u, v, 0.38, 0.38, 0.28, 0.28, 0.095)) return true;
  // Diagonal handle from (0.58, 0.58) to (0.90, 0.90)
  if (distToSegment(u, v, 0.57, 0.57, 0.9, 0.9) <= 0.065) return true;
  return false;
}

/** Notification bell with top-right solid dot: visual mass pulled slightly upper-right. */
function hitBellDot(u: number, v: number): boolean {
  // Bell dome centered at (0.44, 0.54)
  if (v <= 0.64 && inEllipse(u, v, 0.44, 0.56, 0.24, 0.32)) return true;
  // Bell flared skirt
  if (inRect(u, v, 0.16, 0.62, 0.72, 0.74)) return true;
  // Clapper at bottom
  if (inEllipse(u, v, 0.44, 0.82, 0.09, 0.08)) return true;
  // Prominent top-right badge dot at (0.78, 0.22)
  if (inEllipse(u, v, 0.78, 0.22, 0.15, 0.15)) return true;
  return false;
}

export const EXTENDED_GLYPH_TEMPLATES: Readonly<
  Record<ExtendedGlyphTemplateId, ExtendedGlyphTemplateDescriptor>
> = {
  O80B: {
    id: 'O80B',
    hasEnclosedCavityHalo: true,
    hasDescender: false,
    isShortNumericBadge: false,
    enclosedCavityCenters: [
      { u: 0.12, v: 0.5 },
      { u: 0.37, v: 0.31 },
      { u: 0.37, v: 0.69 },
      { u: 0.62, v: 0.5 },
      { u: 0.88, v: 0.3 },
      { u: 0.88, v: 0.7 },
    ],
    hitTest: hitO80B,
  },
  'v2.4': {
    id: 'v2.4',
    hasEnclosedCavityHalo: false,
    hasDescender: false,
    isShortNumericBadge: true,
    hitTest: hitV24,
  },
  '99+': {
    id: '99+',
    hasEnclosedCavityHalo: true,
    hasDescender: false,
    isShortNumericBadge: true,
    enclosedCavityCenters: [
      { u: 0.16, v: 0.34 },
      { u: 0.47, v: 0.34 },
    ],
    hitTest: hit99Plus,
  },
  'Ágjp': {
    id: 'Ágjp',
    hasEnclosedCavityHalo: true,
    hasDescender: true,
    isShortNumericBadge: false,
    enclosedCavityCenters: [
      { u: 0.39, v: 0.46 },
      { u: 0.86, v: 0.48 },
    ],
    hitTest: hitAgjp,
  },
  'cjk-dense': {
    id: 'cjk-dense',
    hasEnclosedCavityHalo: true,
    hasDescender: false,
    isShortNumericBadge: false,
    enclosedCavityCenters: [
      { u: 0.17, v: 0.31 },
      { u: 0.33, v: 0.31 },
      { u: 0.17, v: 0.68 },
      { u: 0.33, v: 0.68 },
      { u: 0.75, v: 0.31 },
      { u: 0.75, v: 0.68 },
    ],
    hitTest: hitCjkDense,
  },
  'cjk-sparse': {
    id: 'cjk-sparse',
    hasEnclosedCavityHalo: false,
    hasDescender: false,
    isShortNumericBadge: false,
    hitTest: hitCjkSparse,
  },
  'arabic-rtl': {
    id: 'arabic-rtl',
    hasEnclosedCavityHalo: true,
    hasDescender: true,
    isShortNumericBadge: false,
    enclosedCavityCenters: [{ u: 0.42, v: 0.46 }],
    hitTest: hitArabicRtl,
  },
  'play-triangle': {
    id: 'play-triangle',
    hasEnclosedCavityHalo: false,
    hasDescender: false,
    isShortNumericBadge: false,
    hitTest: hitPlayTriangle,
  },
  'search-magnifier': {
    id: 'search-magnifier',
    hasEnclosedCavityHalo: true,
    hasDescender: false,
    isShortNumericBadge: false,
    enclosedCavityCenters: [{ u: 0.38, v: 0.38 }],
    hitTest: hitSearchMagnifier,
  },
  'bell-dot': {
    id: 'bell-dot',
    hasEnclosedCavityHalo: false,
    hasDescender: false,
    isShortNumericBadge: false,
    hitTest: hitBellDot,
  },
};
