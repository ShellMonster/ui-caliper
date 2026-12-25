import { clamp } from '../geometry.js';
import { validateFiniteRange as validateCoreFiniteRange } from '../geometry.js';
import { normalizeReportLang } from '../i18n.js';
import type { PixelImage } from '../png-codec.js';
import type { VisualAtom } from '../types/atom.js';
import type { ReportLang } from '../types/base.js';
import type { LayoutFinding, OpticalTextMetrics } from '../types/l0/finding.js';

export type Rgb = readonly [number, number, number];

export interface PillOpticalOptions {
  /** Diagnostic message language (`'zh'` default or `'en'`). */
  readonly lang?: ReportLang;
  /** Enable real-pixel WCAG 2.2 text contrast checks (`low-contrast-text`). Default: true */
  readonly checkContrast?: boolean;
  /** Enable card surface-vs-background boundary visibility checks (`surface-boundary-invisible`). Default: true */
  readonly checkSurfaceBoundary?: boolean;
  /** Minimum |topGap - bottomGap| (in logical px/pt/dp) to flag a single pill. Default: 1.5 */
  readonly minAsymmetry?: number;
  /** Relaxed asymmetry threshold when the text contains Latin descenders (g, j, p, q, y). Default: 2.5 */
  readonly minAsymmetryWithDescender?: number;
  /** Minimum relative asymmetry ratio `|top-bottom| / max(top, bottom)` to avoid flagging tall buttons. Default: 0.32 */
  readonly minAsymmetryRatio?: number;
  /** Minimum |leftGap - rightGap| to flag pill horizontal asymmetry. Default: 2.5 */
  readonly minHorizAsymmetry?: number;
  /** Minimum relative horizontal asymmetry ratio `|left-right| / max(left, right)`. Default: 0.22 */
  readonly minHorizAsymmetryRatio?: number;
  /** Minimum |icon.midY - text.midY| to flag icon-text vertical misalignment. Default: 1.8 */
  readonly minIconTextMisalign?: number;
  /** Relaxed icon-text vertical misalignment threshold with descenders. Default: 2.6 */
  readonly minIconTextMisalignWithDescender?: number;
  /** Minimum icon-text gap drift from group median. Default: 2 */
  readonly iconGapDriftMin?: number;
  /** Minimum |topGap - bottomGap| to flag input field text vertical optical drift. Default: 2.0 */
  readonly minFieldAsymmetry?: number;
  /** Relaxed input field vertical optical drift threshold with descenders. Default: 2.8 */
  readonly minFieldAsymmetryWithDescender?: number;
  /** Minimum topGap/asymmetry delta between sibling pills in the same visual row. Default: 1.5 */
  readonly groupDriftMin?: number;
  /** RGB Euclidean threshold separating visual capsule fill/border from outer page background. Default: 16 */
  readonly bgDiffThreshold?: number;
  /** RGB Euclidean threshold separating rendered glyph ink from capsule fill color. Default: 28 */
  readonly inkDiffThreshold?: number;
  /** Hard cap on optical candidates inspected per frame to keep runtime bounded. Default: 120 */
  readonly maxPillsChecked?: number;
}

export interface PillOpticalMeasurement {
  readonly atom: VisualAtom;
  readonly metrics: OpticalTextMetrics;
  readonly measuredFgRgb?: Rgb;
  readonly measuredBgRgb?: Rgb;
}

export interface PillOpticalExecutionStats {
  readonly eligible: number;
  readonly evaluable: number;
  readonly evaluated: number;
  readonly insufficientEvidence: number;
  readonly skippedTruncated: number;
}

export interface PillOpticalResult {
  readonly measurements: readonly PillOpticalMeasurement[];
  readonly findings: readonly LayoutFinding[];
  readonly execution: PillOpticalExecutionStats;
  readonly contrastPassedAtomIds: readonly string[];
}

export interface NormalizedPillOpticalOptions {
  readonly lang: ReportLang;
  readonly checkContrast: boolean;
  readonly checkSurfaceBoundary: boolean;
  readonly minAsymmetry: number;
  readonly minAsymmetryWithDescender: number;
  readonly minAsymmetryRatio: number;
  readonly minHorizAsymmetry: number;
  readonly minHorizAsymmetryRatio: number;
  readonly minIconTextMisalign: number;
  readonly minIconTextMisalignWithDescender: number;
  readonly iconGapDriftMin: number;
  readonly minFieldAsymmetry: number;
  readonly minFieldAsymmetryWithDescender: number;
  readonly groupDriftMin: number;
  readonly bgDiffThreshold: number;
  readonly inkDiffThreshold: number;
  readonly maxPillsChecked: number;
}

export interface BadgeMask {
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
}

export interface OpticalRun {
  start: number;
  end: number;
  minY: number;
  maxY: number;
  inkPixels: number;
}

export function validateFiniteRange(
  name: string,
  value: number | undefined,
  fallback: number,
  min: number,
  max: number,
): number {
  return validateCoreFiniteRange('PillOpticalOptions', name, value, fallback, min, max);
}

export function normalizePillOpticalOptions(
  userOptions: PillOpticalOptions = {},
): NormalizedPillOpticalOptions {
  const lang: ReportLang = normalizeReportLang(userOptions.lang);
  const checkContrast = userOptions.checkContrast ?? true;
  const checkSurfaceBoundary = userOptions.checkSurfaceBoundary ?? true;

  const minAsymmetry = validateFiniteRange('minAsymmetry', userOptions.minAsymmetry, 1.5, 0.5, 16);
  const minAsymmetryWithDescender = validateFiniteRange(
    'minAsymmetryWithDescender',
    userOptions.minAsymmetryWithDescender,
    Math.max(2.5, minAsymmetry + 1),
    minAsymmetry,
    20,
  );
  const minAsymmetryRatio = validateFiniteRange(
    'minAsymmetryRatio',
    userOptions.minAsymmetryRatio,
    0.32,
    0.05,
    0.9,
  );
  const minHorizAsymmetry = validateFiniteRange(
    'minHorizAsymmetry',
    userOptions.minHorizAsymmetry,
    2.5,
    0.5,
    24,
  );
  const minHorizAsymmetryRatio = validateFiniteRange(
    'minHorizAsymmetryRatio',
    userOptions.minHorizAsymmetryRatio,
    0.22,
    0.05,
    0.9,
  );
  const minIconTextMisalign = validateFiniteRange(
    'minIconTextMisalign',
    userOptions.minIconTextMisalign,
    1.8,
    0.5,
    16,
  );
  const minIconTextMisalignWithDescender = validateFiniteRange(
    'minIconTextMisalignWithDescender',
    userOptions.minIconTextMisalignWithDescender,
    Math.max(2.6, minIconTextMisalign + 0.8),
    minIconTextMisalign,
    20,
  );
  const iconGapDriftMin = validateFiniteRange(
    'iconGapDriftMin',
    userOptions.iconGapDriftMin,
    2,
    0.5,
    16,
  );
  const minFieldAsymmetry = validateFiniteRange(
    'minFieldAsymmetry',
    userOptions.minFieldAsymmetry,
    2.0,
    0.5,
    16,
  );
  const minFieldAsymmetryWithDescender = validateFiniteRange(
    'minFieldAsymmetryWithDescender',
    userOptions.minFieldAsymmetryWithDescender,
    Math.max(2.8, minFieldAsymmetry + 0.8),
    minFieldAsymmetry,
    20,
  );
  const groupDriftMin = validateFiniteRange('groupDriftMin', userOptions.groupDriftMin, 1.5, 0.5, 16);
  const bgDiffThreshold = validateFiniteRange(
    'bgDiffThreshold',
    userOptions.bgDiffThreshold,
    16,
    4,
    120,
  );
  const inkDiffThreshold = validateFiniteRange(
    'inkDiffThreshold',
    userOptions.inkDiffThreshold,
    28,
    8,
    180,
  );
  const maxPillsChecked = Math.floor(
    validateFiniteRange('maxPillsChecked', userOptions.maxPillsChecked, 120, 1, 500),
  );

  return {
    lang,
    checkContrast,
    checkSurfaceBoundary,
    minAsymmetry,
    minAsymmetryWithDescender,
    minAsymmetryRatio,
    minHorizAsymmetry,
    minHorizAsymmetryRatio,
    minIconTextMisalign,
    minIconTextMisalignWithDescender,
    iconGapDriftMin,
    minFieldAsymmetry,
    minFieldAsymmetryWithDescender,
    groupDriftMin,
    bgDiffThreshold,
    inkDiffThreshold,
    maxPillsChecked,
  };
}

export function rgbAt(img: PixelImage, x: number, y: number): [number, number, number] {
  const cx = clamp(Math.floor(x), 0, img.width - 1);
  const cy = clamp(Math.floor(y), 0, img.height - 1);
  const idx = (cy * img.width + cx) * 4;
  return [img.data[idx], img.data[idx + 1], img.data[idx + 2]];
}

export function rgbDist(
  a: readonly [number, number, number],
  b: readonly [number, number, number],
): number {
  const dr = a[0] - b[0];
  const dg = a[1] - b[1];
  const db = a[2] - b[2];
  return Math.sqrt(dr * dr + dg * dg + db * db);
}

/**
 * Allocation-free squared RGB Euclidean distance for pre-clamped integer pixel coordinates.
 */
export function rgbDistSqAt(img: PixelImage, x: number, y: number, ref: Rgb): number {
  const idx = (y * img.width + x) * 4;
  const d = img.data;
  const dr = d[idx] - ref[0];
  const dg = d[idx + 1] - ref[1];
  const db = d[idx + 2] - ref[2];
  return dr * dr + dg * dg + db * db;
}

const MEDIAN_HIST_R = new Uint32Array(256);
const MEDIAN_HIST_G = new Uint32Array(256);
const MEDIAN_HIST_B = new Uint32Array(256);
const PACK_U8 = new Uint8Array(4);
const PACK_U32 = new Uint32Array(PACK_U8.buffer);

/**
 * Returns a zero-copy 32-bit RGBA view over `img.data` when 4-byte aligned.
 */
export function getRgba32View(img: PixelImage): Uint32Array | null {
  const d = img.data;
  if ((d.byteOffset & 3) !== 0 || (d.byteLength & 3) !== 0) return null;
  return new Uint32Array(d.buffer, d.byteOffset, d.byteLength >>> 2);
}

/**
 * Packs an opaque `[r, g, b, 255]` pixel in host endianness for fast exact-background skips.
 */
export function packRgbOpaque32(rgb: Rgb): number {
  PACK_U8[0] = rgb[0];
  PACK_U8[1] = rgb[1];
  PACK_U8[2] = rgb[2];
  PACK_U8[3] = 255;
  return PACK_U32[0];
}

function medianFromHist256(hist: Uint32Array, mid: number): number {
  let acc = 0;
  for (let v = 0; v < 256; v++) {
    acc += hist[v];
    if (acc > mid) return v;
  }
  return 255;
}

export function medianRgb(
  samples: readonly (readonly [number, number, number])[],
): [number, number, number] {
  const n = samples.length;
  if (n === 0) return [255, 255, 255];
  if (n === 1) return [samples[0][0], samples[0][1], samples[0][2]];

  const mid = n >>> 1;
  let mr = 0;
  let mg = 0;
  let mb = 0;
  let allByteInts = true;
  for (let i = 0; i < n; i++) {
    const s = samples[i];
    const r = s[0];
    const g = s[1];
    const b = s[2];
    if ((r | 0) !== r || r < 0 || r > 255 || (g | 0) !== g || g < 0 || g > 255 || (b | 0) !== b || b < 0 || b > 255) {
      allByteInts = false;
      break;
    }
  }
  if (allByteInts) {
    MEDIAN_HIST_R.fill(0);
    MEDIAN_HIST_G.fill(0);
    MEDIAN_HIST_B.fill(0);
    for (let i = 0; i < n; i++) {
      const s = samples[i];
      MEDIAN_HIST_R[s[0]]++;
      MEDIAN_HIST_G[s[1]]++;
      MEDIAN_HIST_B[s[2]]++;
    }
    mr = medianFromHist256(MEDIAN_HIST_R, mid);
    mg = medianFromHist256(MEDIAN_HIST_G, mid);
    mb = medianFromHist256(MEDIAN_HIST_B, mid);
  } else {
    const rs = samples.map((s) => s[0]).sort((a, b) => a - b);
    const gs = samples.map((s) => s[1]).sort((a, b) => a - b);
    const bs = samples.map((s) => s[2]).sort((a, b) => a - b);
    mr = rs[mid];
    mg = gs[mid];
    mb = bs[mid];
  }

  // Never synthesize a non-existent RGB tuple by combining independent channel medians.
  // Pick the real sampled pixel closest to the channel-wise median (breaking distance ties
  // deterministically by relative luminance median so multi-color samples never invert WCAG).
  let bestDistSq = Number.POSITIVE_INFINITY;
  let tied: (readonly [number, number, number])[] = [];
  for (let i = 0; i < samples.length; i++) {
    const s = samples[i];
    const dr = s[0] - mr;
    const dg = s[1] - mg;
    const db = s[2] - mb;
    const dSq = dr * dr + dg * dg + db * db;
    if (dSq === 0) return [s[0], s[1], s[2]];
    if (dSq < bestDistSq) {
      bestDistSq = dSq;
      tied = [s];
    } else if (dSq === bestDistSq) {
      tied.push(s);
    }
  }

  if (tied.length === 1) {
    return [tied[0][0], tied[0][1], tied[0][2]];
  }
  tied.sort(
    (a, b) =>
      0.2126 * a[0] + 0.7152 * a[1] + 0.0722 * a[2] -
        (0.2126 * b[0] + 0.7152 * b[1] + 0.0722 * b[2]) ||
      a[0] - b[0] ||
      a[1] - b[1] ||
      a[2] - b[2],
  );
  const chosen = tied[Math.floor((tied.length - 1) / 2)];
  return [chosen[0], chosen[1], chosen[2]];
}

export function extractRawText(atom: VisualAtom): string {
  if (typeof atom.text === 'string' && atom.text.trim().length > 0) {
    return atom.text.trim();
  }
  const quoted = /"([^"]+)"/.exec(atom.label);
  if (quoted) return quoted[1].trim();
  const bracketed = /\[([^\]]+)\]/.exec(atom.label);
  return bracketed ? bracketed[1].trim() : '';
}

export function isDecorativeSymbolOnly(rawText: string): boolean {
  return (
    rawText.length > 0 &&
    !/[\p{L}\p{N}]/u.test(rawText) &&
    /^[\s\u2500-\u25FF\u2600-\u27BF\u2B00-\u2BFF]+$/u.test(rawText)
  );
}

export function classifyTextDescenders(rawText: string): {
  readonly hasDescender: boolean;
  readonly hasArabicPersian: boolean;
  readonly isAllDescenderShort: boolean;
} {
  const hasArabicPersian = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]/.test(rawText);
  const alphaOnly = rawText.replace(/[^a-zA-Z]/g, '');
  const isAllDescenderShort =
    alphaOnly.length >= 2 && alphaOnly.length <= 8 && /^[gjpqy]+$/.test(alphaOnly);
  const hasDescender = /[gjpqy]/.test(rawText) || hasArabicPersian;
  return { hasDescender, hasArabicPersian, isAllDescenderShort };
}

export function buildBadgeMasks(atom: VisualAtom, scaleFactor: number): BadgeMask[] {
  const badgeMasks: BadgeMask[] = [];
  if (atom.floatingBadgeRects && atom.floatingBadgeRects.length > 0) {
    const padPx = Math.ceil(1 * scaleFactor);
    for (const b of atom.floatingBadgeRects) {
      if (b.width > 0 && b.height > 0) {
        badgeMasks.push({
          x0: Math.floor(b.left * scaleFactor) - padPx,
          y0: Math.floor(b.top * scaleFactor) - padPx,
          x1: Math.ceil(b.right * scaleFactor) + padPx,
          y1: Math.ceil(b.bottom * scaleFactor) + padPx,
        });
      }
    }
  }
  return badgeMasks;
}

export function isInBadgeMask(masks: readonly BadgeMask[], px: number, py: number): boolean {
  for (let i = 0; i < masks.length; i++) {
    const m = masks[i];
    if (px >= m.x0 && px < m.x1 && py >= m.y0 && py < m.y1) return true;
  }
  return false;
}
