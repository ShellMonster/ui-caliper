import {
  isOpticalCardCandidate,
  isOpticalControlCandidate,
  MAX_SURFACE_CARDS_CHECKED,
} from './capture-evidence.js';
import {
  clamp,
  makeBoxRect,
  median,
  relativeLuminance,
  round2,
  validateBoxRect,
  wcagContrastRatio,
} from './geometry.js';
import { normalizeReportLang, pickLang } from './i18n.js';
import type { PixelImage } from './png-codec.js';
import { sdRoundedBox } from './spatial-index.js';
import type { VisualAtom } from './types/atom.js';
import type { CoordUnit, ReportLang } from './types/base.js';
import type { BoxRect } from './types/bounds.js';
import type { LayoutFinding, OpticalTextMetrics } from './types/l0/finding.js';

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

function validateFiniteRange(
  name: string,
  value: number | undefined,
  fallback: number,
  min: number,
  max: number,
): number {
  if (value === undefined) return fallback;
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) {
    throw new RangeError(
      `PillOpticalOptions.${name} must be a finite number in [${min}, ${max}], got ${String(value)}`,
    );
  }
  return value;
}

function rgbAt(img: PixelImage, x: number, y: number): [number, number, number] {
  const cx = clamp(Math.floor(x), 0, img.width - 1);
  const cy = clamp(Math.floor(y), 0, img.height - 1);
  const idx = (cy * img.width + cx) * 4;
  return [img.data[idx], img.data[idx + 1], img.data[idx + 2]];
}

function rgbDist(
  a: readonly [number, number, number],
  b: readonly [number, number, number],
): number {
  const dr = a[0] - b[0];
  const dg = a[1] - b[1];
  const db = a[2] - b[2];
  return Math.hypot(dr, dg, db);
}

function medianRgb(samples: readonly (readonly [number, number, number])[]): [number, number, number] {
  if (samples.length === 0) return [255, 255, 255];
  const rs = samples.map((s) => s[0]).sort((a, b) => a - b);
  const gs = samples.map((s) => s[1]).sort((a, b) => a - b);
  const bs = samples.map((s) => s[2]).sort((a, b) => a - b);
  const mid = Math.floor(samples.length / 2);
  return [rs[mid], gs[mid], bs[mid]];
}

function extractRawText(atom: VisualAtom): string {
  if (typeof atom.text === 'string' && atom.text.trim().length > 0) {
    return atom.text.trim();
  }
  const quoted = /"([^"]+)"/.exec(atom.label);
  if (quoted) return quoted[1].trim();
  const bracketed = /\[([^\]]+)\]/.exec(atom.label);
  return bracketed ? bracketed[1].trim() : '';
}

function isDecorativeSymbolOnly(rawText: string): boolean {
  return (
    rawText.length > 0 &&
    !/[\p{L}\p{N}]/u.test(rawText) &&
    /^[\s\u2500-\u25FF\u2600-\u27BF\u2B00-\u2BFF]+$/u.test(rawText)
  );
}

function classifyTextDescenders(rawText: string): {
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

type Rgb = readonly [number, number, number];

export function validateIconTextHint(hint: VisualAtom['iconTextHint']): void {
  if (hint === undefined) return;
  if (!hint || typeof hint !== 'object') throw new TypeError('iconTextHint must be an object');
  validateBoxRect('iconTextHint.icon', hint.icon);
  validateBoxRect('iconTextHint.text', hint.text);
  const validateColor = (key: string, color: Rgb) => {
    if (!Array.isArray(color) || color.length !== 3 ||
        ![0, 1, 2].every(i => Number.isInteger(color[i]) && color[i] >= 0 && color[i] <= 255)) {
      throw new RangeError(`iconTextHint.${key} must contain three RGB bytes in [0, 255]`);
    }
  };
  validateColor('textColor', hint.textColor);
  if (hint.strokeColor !== undefined) validateColor('strokeColor', hint.strokeColor);
  const rect = hint.outlinedRect;
  if (rect !== undefined) {
    if (!rect || typeof rect !== 'object' || Array.isArray(rect) ||
        !hint.strokeColor || rgbDist(hint.strokeColor, hint.textColor) !== 0) {
      throw new TypeError('iconTextHint.outlinedRect requires a text-colored stroke');
    }
    validateColor('outlinedRect.fillColor', rect.fillColor);
    if (rgbDist(rect.fillColor, hint.textColor) < 80) {
      throw new RangeError('iconTextHint.outlinedRect.fillColor must be distinct from the stroke');
    }
    if (!Number.isFinite(rect.strokeWidthPx) || rect.strokeWidthPx <= 0 || rect.strokeWidthPx >= hint.icon.width) {
      throw new RangeError('iconTextHint.outlinedRect.strokeWidthPx must be positive and less than the icon width');
    }
  }
}

// Fraction of foreground in a pixel along a known color transition. Reject
// pixels off the segment (e.g. antialiasing against a different background).
function coverage(pixel: Rgb, base: Rgb, fg: Rgb): number | undefined {
  const dr = fg[0] - base[0], dg = fg[1] - base[1], db = fg[2] - base[2];
  const r = pixel[0] - base[0], g = pixel[1] - base[1], b = pixel[2] - base[2];
  const fraction = (r * dr + g * dg + b * db) / (dr * dr + dg * dg + db * db);
  if (fraction >= -0.02 && fraction <= 1.02 &&
      Math.max(Math.abs(r - fraction * dr), Math.abs(g - fraction * dg), Math.abs(b - fraction * db)) <= 6) {
    return fraction;
  }
}

type IconInkRow = { end: number; first: number; blended: boolean; inkUntil: number };

// Contact is already established. Return zero when its depth is ambiguous.
function estimateContactGap(rows: readonly IconInkRow[], observedGap: number): number {
  // Infer a hidden boundary only between the nearest exposed rows flanking
  // one continuous run of contact. Never bridge a recessed edge or empty row.
  let penetration = 0;
  for (let i = 0; i < rows.length;) {
    if (rows[i].first > rows[i].end) {
      i++;
      continue;
    }
    const begin = i;
    let first = Infinity;
    let blends = 0;
    let inkUntil = Infinity;
    while (i < rows.length && rows[i].first <= rows[i].end) {
      const row = rows[i++];
      first = Math.min(first, row.first);
      inkUntil = Math.min(inkUntil, row.inkUntil);
      if (row.blended) blends++;
    }
    const contour = rows[begin - 1]?.end;
    if (!blends) continue;
    if (contour === undefined || contour !== rows[i]?.end) return 0;
    if (blends >= 2 && inkUntil >= contour) {
      penetration = Math.max(penetration, contour - first);
    }
  }
  // A shallower estimate than a witnessed crossing is contradictory.
  return penetration >= 2 && penetration >= -observedGap ? -penetration : 0;
}

// Examine a small strip from the icon towards the label, mirrored for suffixes.
// The DOM supplies search windows only. Require both colors in exclusive areas
// before interpreting adjacent pixels in the shared rows.
function measureIconTextBoundary(
  hint: NonNullable<VisualAtom['iconTextHint']>, s: number, bg: Rgb,
  sample: (x: number, y: number) => Rgb | undefined,
): number | undefined {
  const { icon, text, textColor, strokeColor, outlinedRect } = hint;
  if (!(icon.width >= 4 && icon.width <= 32 && text.width >= 4) ||
      rgbDist(textColor, bg) < 80 || (!outlinedRect && strokeColor && rgbDist(strokeColor, textColor) < 80)) return;
  const leading = icon.midX < text.midX;
  const boundary = (leading ? icon.right : icon.left) * s;
  const edge = Math.round(boundary);
  const start = (leading ? text.left * s - edge : edge - text.right * s);
  const top = Math.floor(Math.max(icon.top, text.top) * s);
  const bottom = Math.ceil(Math.min(icon.bottom, text.bottom) * s);
  if (!Number.isSafeInteger(edge) || !Number.isSafeInteger(top) || !Number.isSafeInteger(bottom) ||
      !(bottom - top >= 2 && bottom - top <= 32 * s + 2 && start >= -8 * s && start <= 2 * s + 1)) return;
  const from = -Math.floor(Math.min(icon.width, 12) * s);
  const to = Math.min(Math.ceil(10 * s), Math.floor(start + text.width * s));
  const pixel = (i: number, y: number) => sample(leading ? edge + i : edge - 1 - i, y);
  // Reserve the full half-stroke plus half a logical pixel for layout snapping.
  // Only ink beyond that envelope can independently establish a label.
  const outside = outlinedRect
    ? Math.ceil((leading ? boundary - edge : edge - boundary) + (outlinedRect.strokeWidthPx + 1) * s / 2)
    : 1;
  const labelStart = Math.max(outside, Math.ceil(start));
  const paint = outlinedRect?.fillColor ?? strokeColor;
  const counts = new Map<number, number>();
  let iconColor: Rgb | undefined;
  let peak = 0;
  let labelPixels = 0;
  for (let y = top; y < bottom; y++) {
    for (let i = from; i < to; i++) {
      const p = pixel(i, y);
      if (!p) continue;
      if (i >= labelStart) {
        if (rgbDist(p, textColor) <= 12) labelPixels++;
      } else if (i < Math.min(-1, start - 1) && rgbDist(p, bg) >= 80 && rgbDist(p, textColor) >= 80 &&
                 (!paint || rgbDist(p, paint) <= 12)) {
        const key = (p[0] << 16) | (p[1] << 8) | p[2];
        const count = (counts.get(key) ?? 0) + 1;
        counts.set(key, count);
        if (count > peak) {
          peak = count;
          iconColor = p;
        }
      }
    }
  }
  // Collinear colors make antialiased icon edges indistinguishable from text.
  if (!iconColor || peak < 6 || labelPixels < 4 ||
      coverage(iconColor, bg, textColor) !== undefined || coverage(textColor, bg, iconColor) !== undefined ||
      coverage(bg, iconColor, textColor) !== undefined) return;

  if (outlinedRect) {
    // The stroke and glyph are indistinguishable. Require a continuous path
    // from solid fill to independent label ink on two consecutive rows.
    // Two weak antialiasing fringes (<64 per channel each) cannot span it.
    let previous = false;
    for (let y = top; y < bottom; y++) {
      let connected = false;
      for (let i = labelStart; i >= from; i--) {
        const p = pixel(i, y);
        if (!p || Math.max(Math.abs(p[0] - bg[0]), Math.abs(p[1] - bg[1]), Math.abs(p[2] - bg[2])) < 128) break;
        if (coverage(p, bg, textColor) === undefined &&
            (i === labelStart || coverage(p, iconColor, textColor) === undefined)) break;
        if (i < outside && rgbDist(p, iconColor) <= 12) {
          connected = true;
          break;
        }
      }
      if (connected && previous) return 0;
      previous = connected;
    }
    return;
  }

  // Pixel - background = textShare * glyph + iconShare * mark. A glyph
  // over an antialiased stroke need not lie on either two-color segment.
  const contrast = (p: Rgb) => Math.max(Math.abs(p[0] - bg[0]), Math.abs(p[1] - bg[1]), Math.abs(p[2] - bg[2]));
  const textContrast = contrast(textColor);
  const iconContrast = contrast(iconColor);
  const mark = iconColor.map((value, i) => value - bg[i]);
  const glyph = textColor.map((value, i) => value - bg[i]);
  // Solve on the best-separated channel pair. Check the third channel
  // independently and reject colors closer than twice the residual tolerance.
  let a = 0, b = 1, det = 0;
  for (let i = 0; i < 3; i++) {
    const j = (i + 1) % 3;
    const d = mark[i] * glyph[j] - mark[j] * glyph[i];
    if (Math.abs(d) > Math.abs(det)) { a = i; b = j; det = d; }
  }
  if (Math.abs(det) < 12 * Math.max(textContrast, iconContrast)) return;
  const c = 3 - a - b;
  const minInk = 64;
  // A pure glyph right at the cutoff can acquire a tiny apparent icon share
  // when its three channels round independently. Only accept that exact RGB
  // triplet. Rounding every solved share would also promote mixed fringes.
  const thresholdGlyph = glyph.map((delta, i) => Math.round(bg[i] + delta * minInk / textContrast));
  const textStart = Math.floor(start) - 1;
  // Allow half a logical pixel of layout snapping for unstroked shapes.
  const iconLimit = strokeColor ? to : Math.floor(s / 2);
  let gap = Infinity;
  let contacts = 0;
  let uncertainGap = false;
  const rows: IconInkRow[] = [];
  for (let y = top; y < bottom; y++) {
    let end = -Infinity;
    let first = Infinity;
    let blended = false;
    let inkUntil = Infinity;
    let unassigned = -Infinity;
    // A thin outline can reappear inside or beyond the first glyph.
    for (let i = from; i < to; i++) {
      const p = pixel(i, y);
      let label = false;
      let painted = false;
      if (p && contrast(p) >= minInk) {
        const u = p[a] - bg[a], v = p[b] - bg[b];
        const textShare = (mark[a] * v - mark[b] * u) / det;
        const iconShare = (u * glyph[b] - v * glyph[a]) / det;
        if (textShare >= -0.02 && iconShare >= -0.02 && textShare + iconShare <= 1.02 &&
            Math.abs(p[c] - bg[c] - textShare * glyph[c] - iconShare * mark[c]) <= 6) {
          const textInk = textShare * textContrast;
          label = i >= textStart && (textInk >= minInk ||
            (Math.round(textInk) === minInk && thresholdGlyph.every((value, k) => value === p[k])));
          // The glyph attenuates the icon by (1 - textShare). Require a
          // visible remainder and allow four channel levels for rounding.
          painted = i <= iconLimit && iconShare >= 0.1 &&
            iconShare * iconContrast >= (1 - textShare) * (minInk + 4);
        }
        if (!label && !painted && i < first) unassigned = i;
      }
      if (label) first = Math.min(first, i);
      if (painted) end = i + 1;
      if (label && painted) blended = true;
      if (!label && !painted && i > first) inkUntil = Math.min(inkUntil, i);
    }
    rows.push({ end, first, blended, inkUntil });
    if (first <= end && (blended || inkUntil >= end)) contacts++;
    // Unclassified foreground between the two inks cannot prove whitespace.
    if (Number.isFinite(first - end) && unassigned >= end) uncertainGap = true;
    gap = Math.min(gap, first - end);
  }
  if (!Number.isFinite(gap)) return;
  if (gap > 0) return uncertainGap ? undefined : round2(gap / s);
  if (contacts < 2) return;
  return round2(estimateContactGap(rows, gap) / s);
}

const LARGE_TEXT_CONTRAST = 3;
const NORMAL_TEXT_CONTRAST = 4.5;

function minimumContrastRatio(atom: VisualAtom, unit: CoordUnit): number {
  // SC 1.4.3 uses print points. Web font sizes are CSS px, independent of screenshot scale.
  const points = (atom.fontWeight ?? 400) >= 700 ? 14 : 18;
  const isLargeText = (atom.fontSizePx ?? 14) >= (unit === 'px' ? points * 96 / 72 : points);
  return isLargeText || atom.isGraphicControl === true ? LARGE_TEXT_CONTRAST : NORMAL_TEXT_CONTRAST;
}

function reportedContrastRatio(raw: number): number {
  const rounded = round2(raw);
  // Keep the usual two decimals without rounding a failure up to a WCAG threshold.
  if (raw < rounded && (rounded === LARGE_TEXT_CONTRAST || rounded === NORMAL_TEXT_CONTRAST)) {
    return Math.floor(raw * 100) / 100;
  }
  return rounded;
}

/**
 * Measures the actual rendered visual capsule/field bounds, tight text ink bounds,
 * horizontal/vertical padding gaps, and optional separated icon geometry using
 * high-resolution screenshot pixels. The measured contrast ratio retains full precision.
 *
 * Solves cross-platform pitfalls:
 *  1. Expanded touch hit-slop (e.g. iOS 44pt AX frame around a 26pt visual pill).
 *  2. Font em-box / Android `includeFontPadding` mismatch vs real glyph ink bounds.
 *  3. Pure-bordered white input fields (`subKind === 'field'`) on white/light backgrounds.
 *  4. Leading/trailing icon separation while preserving icon-text alignment & gap telemetry.
 */
export function measurePillOpticalInImage(
  atom: VisualAtom,
  img: PixelImage,
  scaleFactor: number,
  unit: CoordUnit,
  opts: { bgDiffThreshold: number; inkDiffThreshold: number },
): OpticalTextMetrics | null {
  if (
    typeof scaleFactor !== 'number' ||
    !Number.isFinite(scaleFactor) ||
    scaleFactor <= 0 ||
    scaleFactor > 10
  ) {
    throw new RangeError(
      `scaleFactor must be a finite number in (0, 10], got ${String(scaleFactor)}`,
    );
  }
  validateIconTextHint(atom.iconTextHint);
  if (atom.isWrappedActionLink) return null;
  // Skip CSS-rotated/skewed elements (diagonal edges inside AABB invalidate axis-aligned wall scans;
  // their geometry is handled via OBB+SAT in spacing-rules.ts).
  if (atom.orientedQuad !== undefined) {
    return null;
  }
  const s = scaleFactor;
  // Skip elements partially clipped by the viewport edge or a scroll/clip container so truncated edges never false-flag
  if (
    atom.rect.left < 0 ||
    atom.rect.top < 0 ||
    atom.rect.right * s > img.width + 0.5 ||
    atom.rect.bottom * s > img.height + 0.5
  ) {
    return null;
  }
  if (
    atom.visibleRect &&
    (atom.visibleRect.top > atom.rect.top + 1 ||
      atom.visibleRect.bottom < atom.rect.bottom - 1 ||
      atom.visibleRect.left > atom.rect.left + 1 ||
      atom.visibleRect.right < atom.rect.right - 1)
  ) {
    return null;
  }
  const rawX0 = clamp(Math.floor(atom.rect.left * s), 0, img.width - 1);
  const rawY0 = clamp(Math.floor(atom.rect.top * s), 0, img.height - 1);
  const rawX1 = clamp(Math.ceil(atom.rect.right * s), rawX0 + 1, img.width);
  const rawY1 = clamp(Math.ceil(atom.rect.bottom * s), rawY0 + 1, img.height);
  const rawW = rawX1 - rawX0;
  const rawH = rawY1 - rawY0;
  const isNavLink = atom.subKind === 'nav-link';
  const minBoxW = isNavLink ? Math.round(14 * s) : Math.round(20 * s);
  if (rawW < minBoxW || rawH < Math.round(12 * s)) return null;

  const isField = atom.subKind === 'field';

  // 1. Estimate page background just outside the candidate (or its 4 extreme outer corners)
  const outerSamples: [number, number, number][] = [];
  const stepX = Math.max(1, Math.floor(rawW / 8));
  const outTopY = rawY0 >= 2 ? rawY0 - 2 : rawY0;
  const outBotY = rawY1 + 1 < img.height ? rawY1 + 1 : rawY1 - 1;
  for (let x = rawX0; x < rawX1; x += stepX) {
    outerSamples.push(rgbAt(img, x, outTopY));
    outerSamples.push(rgbAt(img, x, outBotY));
  }
  outerSamples.push(rgbAt(img, rawX0, rawY0));
  outerSamples.push(rgbAt(img, rawX1 - 1, rawY0));
  outerSamples.push(rgbAt(img, rawX0, rawY1 - 1));
  outerSamples.push(rgbAt(img, rawX1 - 1, rawY1 - 1));
  const outerBg = medianRgb(outerSamples);

  // 2. Refine visual capsule/field vertical bounds along horizontal center band (avoids rounded corner arcs)
  const midXStart = rawX0 + Math.floor(rawW * 0.25);
  const midXEnd = Math.max(midXStart + 1, rawX1 - Math.floor(rawW * 0.25));
  const midBandW = midXEnd - midXStart;

  let pillTopPx = -1;
  let pillBottomPx = -1;
  for (let y = rawY0; y < rawY1; y++) {
    let diffCount = 0;
    for (let x = midXStart; x < midXEnd; x++) {
      if (rgbDist(rgbAt(img, x, y), outerBg) >= opts.bgDiffThreshold) {
        diffCount++;
      }
    }
    if (diffCount / midBandW >= 0.45) {
      if (pillTopPx === -1) pillTopPx = y;
      pillBottomPx = y + 1;
    }
  }

  let hasDistinctSurface = pillTopPx !== -1 && pillBottomPx - pillTopPx >= Math.round(12 * s);
  let pillLeftPx = rawX0;
  let pillRightPx = rawX1;

  if (hasDistinctSurface) {
    // Refine horizontal visual edges along vertical center band
    const midYStart = pillTopPx + Math.floor((pillBottomPx - pillTopPx) * 0.25);
    const midYEnd = Math.max(
      midYStart + 1,
      pillBottomPx - Math.floor((pillBottomPx - pillTopPx) * 0.25),
    );
    const midBandH = midYEnd - midYStart;
    let foundLeft = -1;
    let foundRight = -1;
    for (let x = rawX0; x < rawX1; x++) {
      let diffCount = 0;
      for (let y = midYStart; y < midYEnd; y++) {
        if (rgbDist(rgbAt(img, x, y), outerBg) >= opts.bgDiffThreshold) {
          diffCount++;
        }
      }
      if (diffCount / midBandH >= 0.45) {
        if (foundLeft === -1) foundLeft = x;
        foundRight = x + 1;
      }
    }
    if (foundLeft !== -1 && foundRight - foundLeft >= Math.round(18 * s)) {
      pillLeftPx = foundLeft;
      pillRightPx = foundRight;
    } else {
      hasDistinctSurface = false;
    }
  }

  // Guard against implausible refined-box collapse:
  //  - On transparent (`hasDistinctSurface === false`) controls, collapsing to < 35% area means we
  //    latched onto an inner SVG icon stroke rather than a container wall -> treat as surfaceless.
  //  - On DOM-confirmed surfaced controls (`hasDistinctSurface === true`, e.g. light-bordered white
  //    buttons on white background), collapsing width/height/area relative to the DOM box indicates
  //    a partial corner/shadow lock -> fall back to the exact DOM border-box.
  if (hasDistinctSurface) {
    const refinedW = pillRightPx - pillLeftPx;
    const refinedH = pillBottomPx - pillTopPx;
    const refinedArea = refinedW * refinedH;
    const rawArea = Math.max(1, rawW * rawH);
    if (atom.hasDistinctSurface === false) {
      if (refinedArea < rawArea * 0.35) {
        hasDistinctSurface = false;
      }
    } else if (
      atom.hasDistinctSurface === true &&
      (refinedArea < rawArea * 0.4 || refinedW < rawW * 0.65 || refinedH < rawH * 0.55)
    ) {
      pillTopPx = rawY0;
      pillBottomPx = rawY1;
      pillLeftPx = rawX0;
      pillRightPx = rawX1;
    }
  }

  // Require an actual visual container unless explicitly flagged as pill, input field, or nav-link
  if (!hasDistinctSurface) {
    if (!atom.isPillCandidate && !isField && !isNavLink) return null;
    // Never measure a surfaceless, text-less icon control as a text pill
    if (
      atom.hasDistinctSurface === false &&
      !isField &&
      atom.isGraphicControl !== true &&
      (!atom.text || atom.text.trim().length === 0)
    ) {
      return null;
    }
    pillTopPx = rawY0;
    pillBottomPx = rawY1;
    pillLeftPx = rawX0;
    pillRightPx = rawX1;
    // For tall full-height single-line header nav links (e.g. 65-84px tall navbar links with 14px text
    // vertically centered), focus background & ink sampling tightly around the vertical text band so
    // distant hero-banner pixels above/below the link text do not pollute local backdrop estimation.
    if (isNavLink) {
      const textHalfBand = Math.round(Math.max(12, (atom.fontSizePx ?? 14) * 1.15) * s);
      if (rawH > textHalfBand * 2 + Math.round(8 * s)) {
        const midY = Math.floor((rawY0 + rawY1) / 2);
        pillTopPx = Math.max(rawY0, midY - textHalfBand);
        pillBottomPx = Math.min(rawY1, midY + textHalfBand);
      }
    }
  }

  // W4-7: Deduct thick decorative bottom accent indicator bars (border-bottom >= 3px) before
  // sampling interior fill and scanning glyph ink so indicator thickness never biases vertical centering.
  if (
    typeof atom.bottomIndicatorPx === 'number' &&
    Number.isFinite(atom.bottomIndicatorPx) &&
    atom.bottomIndicatorPx >= 3
  ) {
    const cutPx = Math.round(atom.bottomIndicatorPx * s);
    if (pillBottomPx - cutPx - pillTopPx >= Math.round(12 * s)) {
      pillBottomPx -= cutPx;
    }
  }

  const pillW = pillRightPx - pillLeftPx;
  const pillH = pillBottomPx - pillTopPx;
  if (pillW < (isNavLink ? Math.round(14 * s) : Math.round(18 * s)) || pillH < Math.round(12 * s)) {
    return null;
  }

  // Build physical-pixel exclusion masks for floating corner badges/counters (expanded 1 logical unit
  // to absorb badge rings & AA halos) so corner counters never skew button fill or optical ink bounds.
  const badgeMasks: Array<{ x0: number; y0: number; x1: number; y1: number }> = [];
  if (atom.floatingBadgeRects && atom.floatingBadgeRects.length > 0) {
    const padPx = Math.ceil(1 * s);
    for (const b of atom.floatingBadgeRects) {
      if (b.width > 0 && b.height > 0) {
        badgeMasks.push({
          x0: Math.floor(b.left * s) - padPx,
          y0: Math.floor(b.top * s) - padPx,
          x1: Math.ceil(b.right * s) + padPx,
          y1: Math.ceil(b.bottom * s) + padPx,
        });
      }
    }
  }
  const hasBadgeMasks = badgeMasks.length > 0;
  const isInBadgeMask = (px: number, py: number): boolean => {
    for (let i = 0; i < badgeMasks.length; i++) {
      const m = badgeMasks[i];
      if (px >= m.x0 && px < m.x1 && py >= m.y0 && py < m.y1) return true;
    }
    return false;
  };

  // 3. Estimate interior fill color (`pillBg`) by median-sampling inner top/bottom/side margins
  // Sample past a 2px outline even at high DPR. Sampling the wall itself
  // makes blank interior columns look like a second foreground color.
  const borderInset = Math.max(1, Math.round(2 * s));
  const cornerInset = Math.max(
    borderInset + 1,
    Math.round(Math.min(pillH * 0.35, pillW * 0.2, 12 * s)),
  );
  const bgSamples: [number, number, number][] = [];
  const sampleYTop = clamp(pillTopPx + borderInset, pillTopPx, pillBottomPx - 1);
  const sampleYBot = clamp(pillBottomPx - 1 - borderInset, pillTopPx, pillBottomPx - 1);
  const bgX0 = clamp(pillLeftPx + cornerInset, pillLeftPx, pillRightPx - 1);
  const bgX1 = clamp(pillRightPx - cornerInset, bgX0 + 1, pillRightPx);
  const bgStepX = Math.max(1, Math.floor((bgX1 - bgX0) / 16));
  for (let x = bgX0; x < bgX1; x += bgStepX) {
    if (!hasBadgeMasks || !isInBadgeMask(x, sampleYTop)) bgSamples.push(rgbAt(img, x, sampleYTop));
    if (!hasBadgeMasks || !isInBadgeMask(x, sampleYBot)) bgSamples.push(rgbAt(img, x, sampleYBot));
  }
  const innerLeftX = clamp(
    pillLeftPx + Math.max(borderInset + 1, Math.round(pillH * 0.2)),
    pillLeftPx,
    pillRightPx - 1,
  );
  const innerRightX = clamp(
    pillRightPx - 1 - Math.max(borderInset + 1, Math.round(pillH * 0.2)),
    pillLeftPx,
    pillRightPx - 1,
  );
  for (let y = sampleYTop; y <= sampleYBot; y += Math.max(1, Math.floor(pillH / 6))) {
    if (!hasBadgeMasks || !isInBadgeMask(innerLeftX, y)) bgSamples.push(rgbAt(img, innerLeftX, y));
    if (!hasBadgeMasks || !isInBadgeMask(innerRightX, y)) bgSamples.push(rgbAt(img, innerRightX, y));
    if (isField) {
      // Fields are left-aligned; extra right-side interior samples protect median fill color
      const rightMidX = clamp(
        pillRightPx - 1 - Math.max(borderInset + 2, Math.round(pillW * 0.12)),
        pillLeftPx,
        pillRightPx - 1,
      );
      if (!hasBadgeMasks || !isInBadgeMask(rightMidX, y)) bgSamples.push(rgbAt(img, rightMidX, y));
    }
  }
  const pillBg = medianRgb(bgSamples);
  // Transparent nav links sitting directly over busy photographs / high-variance textures cannot
  // be evaluated reliably against a single median background RGB; skip non-uniform photo backdrops
  // while preserving uniform and smooth-gradient headers (e.g. white text on pale white/gray topbar).
  if (isNavLink && !hasDistinctSurface && bgSamples.length >= 6) {
    let outlierCount = 0;
    for (let bi = 0; bi < bgSamples.length; bi++) {
      if (rgbDist(bgSamples[bi], pillBg) >= 35) outlierCount++;
    }
    if (outlierCount / bgSamples.length >= 0.3) {
      return null;
    }
  }

  // Measure actual outer wall border thickness (up to 3 logical units) so both 0px solid fills
  // and 1px/2px pure-bordered white input fields are scanned accurately without false border ink.
  const midCenterX = Math.floor((pillLeftPx + pillRightPx) / 2);
  const midCenterY = Math.floor((pillTopPx + pillBottomPx) / 2);
  const maxBorderScan = Math.max(2, Math.round(3 * s));
  const measureWallBorder = (
    start: number,
    step: number,
    isHoriz: boolean,
    fixedCoord: number,
  ): number => {
    let thick = 0;
    for (let k = 0; k < maxBorderScan; k++) {
      const p = start + k * step;
      const px = isHoriz ? p : fixedCoord;
      const py = isHoriz ? fixedCoord : p;
      if (rgbDist(rgbAt(img, px, py), pillBg) >= opts.bgDiffThreshold) {
        thick = k + 1;
      } else {
        break;
      }
    }
    return thick;
  };
  const borderTopPx = measureWallBorder(pillTopPx, 1, false, midCenterX);
  const borderBotPx = measureWallBorder(pillBottomPx - 1, -1, false, midCenterX);
  const borderLeftPx = measureWallBorder(pillLeftPx, 1, true, midCenterY);
  const borderRightPx = measureWallBorder(pillRightPx - 1, -1, true, midCenterY);

  const minWallInset = Math.max(1, Math.round(0.5 * s));
  const aaPad = Math.max(1, Math.round(0.5 * s));
  const vInsetTop = borderTopPx > 0 ? borderTopPx + aaPad : minWallInset;
  const vInsetBot = borderBotPx > 0 ? borderBotPx + aaPad : minWallInset;
  const hInsetLeft = borderLeftPx > 0 ? borderLeftPx + aaPad : minWallInset;
  const hInsetRight = borderRightPx > 0 ? borderRightPx + aaPad : minWallInset;

  // 4. Scan interior pixels using per-row rounded-capsule contour bounds
  const scanTop = clamp(pillTopPx + vInsetTop, 0, img.height - 1);
  const scanBottom = clamp(pillBottomPx - vInsetBot, scanTop + 1, img.height);
  const scanLeft = clamp(pillLeftPx + hInsetLeft, 0, img.width - 1);
  const scanRight = clamp(pillRightPx - hInsetRight, scanLeft + 1, img.width);
  const scanW = scanRight - scanLeft;
  const scanH = scanBottom - scanTop;
  if (scanW < 4 || scanH < 4) return null;

  const rowSafeLeft = new Int32Array(scanH);
  const rowSafeRight = new Int32Array(scanH);
  const curvedEdgePad = Math.max(borderInset + 1, Math.round(2 * s));
  const cornerZonePx = Math.min(Math.floor(pillH * 0.35), Math.round(16 * s));
  const maxCornerWalkPx = Math.min(Math.floor(pillW * 0.25), Math.round(18 * s));
  const hasAnyHorizBorder = borderLeftPx > 0 || borderRightPx > 0 || borderTopPx > 0 || borderBotPx > 0;
  // Exact analytical rounded-box SDF (Inigo Quilez `sdRoundedBox`) when CSS border-radius is known
  // (handles bordered light pills on white bg, full-stadium dark pills, and corner Euclidean wall distance)
  const effectiveRadiusPx =
    typeof atom.borderRadiusPx === 'number' && Number.isFinite(atom.borderRadiusPx) && atom.borderRadiusPx > 0
      ? Math.min(atom.borderRadiusPx * s, pillH / 2, pillW / 2)
      : 0;
  const arcBorderPad = hasAnyHorizBorder
    ? Math.max(borderLeftPx, borderRightPx, borderTopPx, borderBotPx) + aaPad
    : Math.max(1, Math.round(1 * s));
  const pillCenterXPx = (pillLeftPx + pillRightPx) / 2;
  const pillCenterYPx = (pillTopPx + pillBottomPx) / 2;
  const pillHalfWPx = pillW / 2;
  const pillHalfHPx = pillH / 2;

  for (let row = 0; row < scanH; row++) {
    const y = scanTop + row;
    let rLeft = scanLeft;
    let rRight = scanRight;
    if (effectiveRadiusPx >= 2 * s) {
      // Advance left/right inward until Euclidean SDF inside the rounded capsule satisfies `-sd >= arcBorderPad`
      while (
        rLeft < rRight &&
        -sdRoundedBox(
          rLeft + 0.5,
          y + 0.5,
          pillCenterXPx,
          pillCenterYPx,
          pillHalfWPx,
          pillHalfHPx,
          effectiveRadiusPx,
        ) < arcBorderPad
      ) {
        rLeft++;
      }
      while (
        rRight > rLeft &&
        -sdRoundedBox(
          rRight - 0.5,
          y + 0.5,
          pillCenterXPx,
          pillCenterYPx,
          pillHalfWPx,
          pillHalfHPx,
          effectiveRadiusPx,
        ) < arcBorderPad
      ) {
        rRight--;
      }
    }
    if (hasDistinctSurface) {
      let foundL = -1;
      for (let x = pillLeftPx; x < pillRightPx; x++) {
        if (rgbDist(rgbAt(img, x, y), outerBg) >= opts.bgDiffThreshold) {
          foundL = x;
          break;
        }
      }
      let foundR = -1;
      for (let x = pillRightPx - 1; x >= pillLeftPx; x--) {
        if (rgbDist(rgbAt(img, x, y), outerBg) >= opts.bgDiffThreshold) {
          foundR = x + 1;
          break;
        }
      }
      if (foundL === -1 || foundR === -1 || foundR - foundL <= hInsetLeft + hInsetRight + 2) {
        rowSafeLeft[row] = 0;
        rowSafeRight[row] = 0;
        continue;
      }

      const inCornerZone =
        y - pillTopPx < cornerZonePx || pillBottomPx - 1 - y < cornerZonePx;

      if (hasAnyHorizBorder && inCornerZone) {
        // Walk inward past diagonal rounded-corner border strokes until reaching the true interior fill (`pillBg`).
        // Restricting this walk to the corner zone preserves straight-wall near-edge clipping detection!
        let innerL = foundL;
        const limitL = Math.min(foundR, foundL + maxCornerWalkPx);
        while (innerL < limitL && rgbDist(rgbAt(img, innerL, y), pillBg) >= opts.bgDiffThreshold) {
          innerL++;
        }
        let innerR = foundR;
        const limitR = Math.max(innerL, foundR - maxCornerWalkPx);
        while (innerR > limitR && rgbDist(rgbAt(img, innerR - 1, y), pillBg) >= opts.bgDiffThreshold) {
          innerR--;
        }
        if (innerL >= limitL || innerR <= limitR) {
          // Entire row was still horizontal border stroke
          rowSafeLeft[row] = 0;
          rowSafeRight[row] = 0;
          continue;
        }
        rLeft = Math.max(rLeft, innerL + aaPad);
        rRight = Math.min(rRight, innerR - aaPad);
      } else {
        const isCurvedLeft = foundL > pillLeftPx + Math.ceil(s);
        const isCurvedRight = foundR < pillRightPx - Math.ceil(s);
        const padL = isCurvedLeft ? curvedEdgePad : hInsetLeft;
        const padR = isCurvedRight ? curvedEdgePad : hInsetRight;
        rLeft = Math.max(rLeft, foundL + padL);
        rRight = Math.min(rRight, foundR - padR);
      }
    }
    if (rRight <= rLeft) {
      rowSafeLeft[row] = 0;
      rowSafeRight[row] = 0;
      continue;
    }
    rowSafeLeft[row] = rLeft;
    rowSafeRight[row] = rRight;
  }

  // Strip decorative 1..2.5 logical px inner specular lips / inset bevels / inset rings
  // (e.g. `box-shadow: inset 0 1px 0 oklch(1 0 0 / 0.22)` or `ring-1 ring-inset`) along the inner
  // walls of buttons/pills so thin uniform edge-to-edge highlight lines are never misread as clipped
  // glyph ink or low-contrast text, while real clipped glyphs (non-uniform, discontinuous, extending
  // deeper into the interior) remain 100% intact.
  if (pillW >= Math.round(24 * s) && pillH >= Math.round(14 * s)) {
    const edgeZoneY = Math.min(Math.floor(scanH * 0.25), Math.ceil(3.5 * s));
    const edgeZoneX = Math.min(Math.floor(scanW * 0.2), Math.ceil(3.5 * s));
    const maxStripThick = Math.max(2, Math.ceil(2.5 * s));

    // Estimate interior foreground p95 distance strictly away from the outer 3.5px rim
    const intHist = new Uint32Array(443);
    let intCount = 0;
    const intRowStart = Math.min(scanH, edgeZoneY);
    const intRowEnd = Math.max(intRowStart, scanH - edgeZoneY);
    for (let row = intRowStart; row < intRowEnd; row++) {
      const y = scanTop + row;
      const rL = rowSafeLeft[row] + edgeZoneX;
      const rR = rowSafeRight[row] - edgeZoneX;
      for (let x = rL; x < rR; x++) {
        if (hasBadgeMasks && isInBadgeMask(x, y)) continue;
        const d = rgbDist(rgbAt(img, x, y), pillBg);
        if (d >= opts.inkDiffThreshold) {
          intHist[Math.min(442, Math.round(d))]++;
          intCount++;
        }
      }
    }
    let interiorP95 = 0;
    if (intCount > 0) {
      const target = Math.max(1, Math.ceil(intCount * 0.95));
      let acc = 0;
      for (let b = 0; b <= 442; b++) {
        acc += intHist[b];
        if (acc >= target) {
          interiorP95 = b;
          break;
        }
      }
    }

    const inspectHorizRow = (row: number) => {
      if (row < 0 || row >= scanH) {
        return { safeW: 0, coverage: 0, uniform: false, stripDist: 0, stripContrast: 1 };
      }
      const rL = rowSafeLeft[row];
      const rR = rowSafeRight[row];
      const safeW = rR - rL;
      if (safeW < Math.round(10 * s)) {
        return { safeW, coverage: 0, uniform: false, stripDist: 0, stripContrast: 1 };
      }
      const y = scanTop + row;
      let validW = 0;
      let inkCount = 0;
      const samples: [number, number, number][] = [];
      const sampleStride = Math.max(1, Math.floor(safeW / 32));
      for (let x = rL; x < rR; x++) {
        if (hasBadgeMasks && isInBadgeMask(x, y)) continue;
        validW++;
        const rgb = rgbAt(img, x, y);
        const dist = rgbDist(rgb, pillBg);
        if (dist >= opts.inkDiffThreshold) {
          inkCount++;
          if (samples.length < 32 && (x - rL) % sampleStride === 0) {
            samples.push(rgb);
          }
        }
      }
      if (validW < Math.round(10 * s) || inkCount === 0) {
        return { safeW: validW, coverage: 0, uniform: false, stripDist: 0, stripContrast: 1 };
      }
      if (samples.length < 4) {
        // Fallback: collect up to 16 ink pixels directly
        for (let x = rL; x < rR && samples.length < 16; x++) {
          if (hasBadgeMasks && isInBadgeMask(x, y)) continue;
          const rgb = rgbAt(img, x, y);
          if (rgbDist(rgb, pillBg) >= opts.inkDiffThreshold) samples.push(rgb);
        }
      }
      const medRgb = medianRgb(samples);
      let nearMed = 0;
      for (const sr of samples) {
        if (rgbDist(sr, medRgb) <= 30) nearMed++;
      }
      return {
        safeW: validW,
        coverage: inkCount / validW,
        uniform: samples.length >= 4 && nearMed / samples.length >= 0.8,
        stripDist: rgbDist(medRgb, pillBg),
        stripContrast: wcagContrastRatio(medRgb, pillBg),
      };
    };

    const trimHorizEdge = (fromTop: boolean) => {
      const step = fromTop ? 1 : -1;
      const startRow = fromTop ? 0 : scanH - 1;
      let idx = 0;
      // Skip initial empty rows (e.g. transparent 1px outer border matching pillBg)
      while (idx < edgeZoneY) {
        const info = inspectHorizRow(startRow + idx * step);
        if (info.coverage >= 0.15) break;
        idx++;
      }
      if (idx >= edgeZoneY) return;
      const stripRows: number[] = [];
      let maxStripDist = 0;
      let maxStripContrast = 1;
      while (idx < edgeZoneY && stripRows.length <= maxStripThick) {
        const r = startRow + idx * step;
        const info = inspectHorizRow(r);
        if (info.coverage >= 0.72 && info.uniform) {
          stripRows.push(r);
          if (info.stripDist > maxStripDist) maxStripDist = info.stripDist;
          if (info.stripContrast > maxStripContrast) maxStripContrast = info.stripContrast;
          idx++;
        } else {
          break;
        }
      }
      if (stripRows.length === 0 || stripRows.length > maxStripThick) return;
      const nextRow1 = startRow + idx * step;
      const nextInfo1 = inspectHorizRow(nextRow1);
      const nextRow2 = startRow + (idx + 1) * step;
      const nextInfo2 = inspectHorizRow(nextRow2);
      const hasCleanGapAfter =
        nextInfo1.coverage < 0.15 ||
        (nextInfo1.coverage < 0.45 &&
          nextInfo1.stripDist < maxStripDist * 0.8 &&
          nextInfo2.coverage < 0.15);
      const isWeakLowContrastRim =
        maxStripContrast < 2.8 && interiorP95 > 0 && maxStripDist < interiorP95 * 0.65;
      if (hasCleanGapAfter || isWeakLowContrastRim) {
        for (const r of stripRows) {
          rowSafeLeft[r] = 0;
          rowSafeRight[r] = 0;
        }
        // Also strip 1-pixel AA fade fringe if immediately followed by a clean background row
        if (
          nextInfo1.coverage >= 0.15 &&
          nextInfo1.coverage < 0.45 &&
          nextInfo1.stripDist < maxStripDist * 0.8 &&
          nextInfo2.coverage < 0.15 &&
          nextRow1 >= 0 &&
          nextRow1 < scanH
        ) {
          rowSafeLeft[nextRow1] = 0;
          rowSafeRight[nextRow1] = 0;
        }
        // On rounded controls (`border-radius > 0`), `box-shadow: inset 0 ±1px 0` wraps downward/upward
        // around the two curved corner shoulders (`y` within `effectiveRadiusPx` of that edge).
        // Tighten the corner-zone SDF wall pad ONLY for rows inside that edge's corner arc so residual
        // curved specular shoulder pixels never stick out as false left/right ink at `gap ≈ 2..3px`.
        if (effectiveRadiusPx >= 2 * s) {
          const stripEdgeDepthPx = fromTop
            ? scanTop + stripRows[stripRows.length - 1] - pillTopPx + 1
            : pillBottomPx - (scanTop + stripRows[stripRows.length - 1]);
          const shoulderSdfPad = Math.max(arcBorderPad, stripEdgeDepthPx + Math.ceil(1.5 * s));
          const cornerArcLimitPx = effectiveRadiusPx + Math.ceil(2 * s);
          for (let row = 0; row < scanH; row++) {
            if (rowSafeRight[row] <= rowSafeLeft[row]) continue;
            const y = scanTop + row;
            const distFromEdge = fromTop ? y - pillTopPx : pillBottomPx - 1 - y;
            if (distFromEdge > cornerArcLimitPx) continue;
            let rl = rowSafeLeft[row];
            let rr = rowSafeRight[row];
            const leftCornerCap = Math.min(rr, pillLeftPx + cornerArcLimitPx);
            while (
              rl < leftCornerCap &&
              -sdRoundedBox(
                rl + 0.5,
                y + 0.5,
                pillCenterXPx,
                pillCenterYPx,
                pillHalfWPx,
                pillHalfHPx,
                effectiveRadiusPx,
              ) < shoulderSdfPad
            ) {
              rl++;
            }
            const rightCornerCap = Math.max(rl, pillRightPx - cornerArcLimitPx);
            while (
              rr > rightCornerCap &&
              -sdRoundedBox(
                rr - 0.5,
                y + 0.5,
                pillCenterXPx,
                pillCenterYPx,
                pillHalfWPx,
                pillHalfHPx,
                effectiveRadiusPx,
              ) < shoulderSdfPad
            ) {
              rr--;
            }
            if (rr <= rl) {
              rowSafeLeft[row] = 0;
              rowSafeRight[row] = 0;
            } else {
              rowSafeLeft[row] = rl;
              rowSafeRight[row] = rr;
            }
          }
        }
      }
    };

    trimHorizEdge(true);
    trimHorizEdge(false);

    // Symmetric check for thin uniform vertical inner inset rings (left/right edges)
    const inspectVertCol = (x: number) => {
      if (x < scanLeft || x >= scanRight) {
        return { validH: 0, coverage: 0, uniform: false, stripDist: 0, stripContrast: 1 };
      }
      let validH = 0;
      let inkCount = 0;
      const samples: [number, number, number][] = [];
      for (let row = 0; row < scanH; row++) {
        if (x < rowSafeLeft[row] || x >= rowSafeRight[row]) continue;
        const y = scanTop + row;
        if (hasBadgeMasks && isInBadgeMask(x, y)) continue;
        validH++;
        const rgb = rgbAt(img, x, y);
        if (rgbDist(rgb, pillBg) >= opts.inkDiffThreshold) {
          inkCount++;
          if (samples.length < 24) samples.push(rgb);
        }
      }
      if (validH < Math.round(8 * s) || inkCount === 0) {
        return { validH, coverage: 0, uniform: false, stripDist: 0, stripContrast: 1 };
      }
      const medRgb = medianRgb(samples);
      let nearMed = 0;
      for (const sr of samples) {
        if (rgbDist(sr, medRgb) <= 30) nearMed++;
      }
      return {
        validH,
        coverage: inkCount / validH,
        uniform: samples.length >= 4 && nearMed / samples.length >= 0.8,
        stripDist: rgbDist(medRgb, pillBg),
        stripContrast: wcagContrastRatio(medRgb, pillBg),
      };
    };

    const trimVertEdge = (fromLeft: boolean) => {
      const step = fromLeft ? 1 : -1;
      const startX = fromLeft ? scanLeft : scanRight - 1;
      let idx = 0;
      while (idx < edgeZoneX) {
        const info = inspectVertCol(startX + idx * step);
        if (info.coverage >= 0.15) break;
        idx++;
      }
      if (idx >= edgeZoneX) return;
      const stripCols: number[] = [];
      let maxStripDist = 0;
      let maxStripContrast = 1;
      while (idx < edgeZoneX && stripCols.length <= maxStripThick) {
        const cx = startX + idx * step;
        const info = inspectVertCol(cx);
        if (info.coverage >= 0.72 && info.uniform) {
          stripCols.push(cx);
          if (info.stripDist > maxStripDist) maxStripDist = info.stripDist;
          if (info.stripContrast > maxStripContrast) maxStripContrast = info.stripContrast;
          idx++;
        } else {
          break;
        }
      }
      if (stripCols.length === 0 || stripCols.length > maxStripThick) return;
      const nextInfo = inspectVertCol(startX + idx * step);
      const hasCleanGapAfter = nextInfo.coverage < 0.15;
      const isWeakLowContrastRim =
        maxStripContrast < 2.8 && interiorP95 > 0 && maxStripDist < interiorP95 * 0.65;
      if (hasCleanGapAfter || isWeakLowContrastRim) {
        const cutX = fromLeft ? stripCols[stripCols.length - 1] + 1 : stripCols[stripCols.length - 1];
        for (let row = 0; row < scanH; row++) {
          if (rowSafeRight[row] <= rowSafeLeft[row]) continue;
          if (fromLeft) {
            if (rowSafeLeft[row] < cutX) rowSafeLeft[row] = Math.min(cutX, rowSafeRight[row]);
          } else if (rowSafeRight[row] > cutX) {
            rowSafeRight[row] = Math.max(cutX, rowSafeLeft[row]);
          }
        }
      }
    };

    trimVertEdge(true);
    trimVertEdge(false);
  }

  // Dual-pass peak-adaptive ink threshold (W1.2 / M9):
  // Pass 1 computes the 95th percentile foreground RGB distance so faint diagonal watermark strokes
  // (e.g. 7% black on white -> dist ~31) are rejected, while per-zone re-estimation below ensures
  // a high-contrast dark icon never raises the threshold for adjacent low-contrast text (dist ~40).
  const computeZoneP95Dist = (
    colStart: number,
    colEnd: number,
    minDist = opts.inkDiffThreshold,
  ): { p95: number; count: number } => {
    const xMin = scanLeft + Math.max(0, colStart);
    const xMax = scanLeft + Math.min(scanW, colEnd);
    if (xMax <= xMin) return { p95: minDist, count: 0 };
    const hist = new Uint32Array(443);
    let count = 0;
    for (let row = 0; row < scanH; row++) {
      const y = scanTop + row;
      const rL = Math.max(xMin, rowSafeLeft[row]);
      const rR = Math.min(xMax, rowSafeRight[row]);
      for (let x = rL; x < rR; x++) {
        if (hasBadgeMasks && isInBadgeMask(x, y)) continue;
        const dist = rgbDist(rgbAt(img, x, y), pillBg);
        if (dist >= minDist) {
          hist[Math.min(442, Math.round(dist))]++;
          count++;
        }
      }
    }
    if (count === 0) return { p95: minDist, count: 0 };
    const target = Math.max(1, Math.ceil(count * 0.95));
    let acc = 0;
    let p95 = minDist;
    for (let b = 0; b <= 442; b++) {
      acc += hist[b];
      if (acc >= target) {
        p95 = b;
        break;
      }
    }
    return { p95, count };
  };

  let globalZone = computeZoneP95Dist(0, scanW);
  let effectiveMinInkDist = opts.inkDiffThreshold;
  // Ultra-low-contrast fallback: when a control has confirmed visible text (non-placeholder,
  // non-disabled) yet zero pixels reach the default `inkDiffThreshold` (e.g. `#fefefe` on `#f2f2f2`,
  // rgbDist ~20.8, contrast ~1.09:1), probe down to `minDist = 8` so catastrophic contrast bugs are caught.
  if (
    globalZone.count === 0 &&
    Boolean(atom.text && atom.text.trim().length > 0) &&
    !atom.isPlaceholder &&
    !atom.isDisabled
  ) {
    const lowFloor = Math.min(opts.inkDiffThreshold, 8);
    const lowZone = computeZoneP95Dist(0, scanW, lowFloor);
    if (lowZone.count >= Math.round(6 * s * s) && lowZone.p95 >= lowFloor) {
      globalZone = lowZone;
      effectiveMinInkDist = lowFloor;
    }
  }
  if (globalZone.count === 0) return null;
  const geomInkThreshold = Math.max(
    effectiveMinInkDist,
    Math.min(60, globalZone.p95 * 0.28),
  );

  interface Run {
    start: number;
    end: number;
    minY: number;
    maxY: number;
    inkPixels: number;
  }

  const tightGap = Math.max(1, Math.round(1.5 * s));
  const wordGap = Math.max(2, Math.round(2.8 * s));

  const extractRunsInZone = (
    colStart: number,
    colEnd: number,
    threshold: number,
  ): { tightRuns: Run[]; groups: Run[] } => {
    const cStart = Math.max(0, colStart);
    const cEnd = Math.min(scanW, colEnd);
    if (cEnd <= cStart) return { tightRuns: [], groups: [] };
    const xMin = scanLeft + cStart;
    const xMax = scanLeft + cEnd;
    const zoneW = cEnd - cStart;
    const colCounts = new Uint16Array(zoneW);
    const colMin = new Int32Array(zoneW).fill(-1);
    const colMax = new Int32Array(zoneW).fill(-1);
    for (let row = 0; row < scanH; row++) {
      const y = scanTop + row;
      const rL = Math.max(xMin, rowSafeLeft[row]);
      const rR = Math.min(xMax, rowSafeRight[row]);
      for (let x = rL; x < rR; x++) {
        if (hasBadgeMasks && isInBadgeMask(x, y)) continue;
        if (rgbDist(rgbAt(img, x, y), pillBg) >= threshold) {
          const idx = x - xMin;
          colCounts[idx]++;
          if (colMin[idx] === -1) colMin[idx] = y;
          colMax[idx] = y;
        }
      }
    }
    const tightRuns: Run[] = [];
    let start = -1;
    let lastCol = -1;
    let minY = Number.POSITIVE_INFINITY;
    let maxY = -1;
    let ink = 0;
    for (let i = 0; i < zoneW; i++) {
      if (colCounts[i] > 0) {
        if (start === -1) start = i;
        lastCol = i;
        if (colMin[i] >= 0 && colMin[i] < minY) minY = colMin[i];
        if (colMax[i] > maxY) maxY = colMax[i];
        ink += colCounts[i];
      } else if (start !== -1 && i - lastCol > tightGap) {
        tightRuns.push({
          start: cStart + start,
          end: cStart + lastCol + 1,
          minY,
          maxY,
          inkPixels: ink,
        });
        start = -1;
        minY = Number.POSITIVE_INFINITY;
        maxY = -1;
        ink = 0;
      }
    }
    if (start !== -1) {
      tightRuns.push({
        start: cStart + start,
        end: cStart + lastCol + 1,
        minY,
        maxY,
        inkPixels: ink,
      });
    }
    const groups: Run[] = [];
    for (const r of tightRuns) {
      const prev = groups[groups.length - 1];
      if (prev && r.start - prev.end <= wordGap) {
        prev.end = r.end;
        prev.minY = Math.min(prev.minY, r.minY);
        prev.maxY = Math.max(prev.maxY, r.maxY);
        prev.inkPixels += r.inkPixels;
      } else {
        groups.push({ ...r });
      }
    }
    return { tightRuns, groups };
  };

  // Pass 2 builds column ink projection with peak-adaptive threshold
  const { tightRuns, groups } = extractRunsInZone(0, scanW, geomInkThreshold);
  if (tightRuns.length === 0) return null;

  const isLikelyIconRun = (run: Run, peerRuns: readonly Run[], side?: 'left' | 'right'): boolean => {
    const rw = run.end - run.start;
    const rh = Math.max(1, run.maxY - run.minY + 1);
    const aspect = rw / rh;
    const fillDensity = run.inkPixels / Math.max(1, rw * rh);
    const maxIconWidth =
      (side === 'left' && atom.hasLeadingIcon === true) ||
      (side === 'right' && atom.hasTrailingIcon === true)
        ? pillH * 1.1
        : pillH * 0.95;
    const isSquareish = aspect >= 0.65 && aspect <= 1.45 && rw <= maxIconWidth;
    if (!isSquareish) return false;
    // Reject rounded-corner anti-aliasing / exterior corner bleed fragments hugging the outer corner
    // perimeter curve, without rejecting legitimate interior icons positioned inside the capsule.
    const runLeftPx = scanLeft + run.start;
    const runRightPx = scanLeft + run.end;
    const cornerWallTol = Math.ceil(2.5 * s);
    const touchesHorizWall =
      runLeftPx - pillLeftPx <= cornerWallTol || pillRightPx - runRightPx <= cornerWallTol;
    const touchesVertWall =
      run.minY - pillTopPx <= cornerWallTol || pillBottomPx - (run.maxY + 1) <= cornerWallTol;
    if (touchesHorizWall && touchesVertWall && rh < pillH * 0.55) {
      return false;
    }
    if (effectiveRadiusPx >= 4 * s && rh < pillH * 0.55) {
      const runCenterX = (runLeftPx + runRightPx) / 2;
      const runCenterY = (run.minY + run.maxY + 1) / 2;
      const inLeftQuad = runCenterX - pillLeftPx < effectiveRadiusPx;
      const inRightQuad = pillRightPx - runCenterX < effectiveRadiusPx;
      const inTopQuad = runCenterY - pillTopPx < effectiveRadiusPx;
      const inBottomQuad = pillBottomPx - runCenterY < effectiveRadiusPx;
      if ((inLeftQuad || inRightQuad) && (inTopQuad || inBottomQuad)) {
        const arcCx = inLeftQuad ? pillLeftPx + effectiveRadiusPx : pillRightPx - effectiveRadiusPx;
        const arcCy = inTopQuad ? pillTopPx + effectiveRadiusPx : pillBottomPx - effectiveRadiusPx;
        const distFromArcCenter = Math.hypot(runCenterX - arcCx, runCenterY - arcCy);
        const arcBandInner = effectiveRadiusPx - Math.max(3.5 * s, effectiveRadiusPx * 0.18);
        if (distFromArcCenter >= arcBandInner) {
          return false;
        }
      }
    }
    // When exact DOM icon geometry is available, require the candidate run to overlap the DOM icon band.
    if (atom.iconTextHint?.icon) {
      const hintL = atom.iconTextHint.icon.left * s - 4 * s;
      const hintR = atom.iconTextHint.icon.right * s + 4 * s;
      if (runRightPx < hintL || runLeftPx > hintR) {
        return false;
      }
    }
    const pillCenterY = (pillTopPx + pillBottomPx) / 2;
    const runCenterY = (run.minY + run.maxY + 1) / 2;
    const peers = peerRuns.filter((p) => p !== run);
    if (peers.length === 0) return false;
    const peerMinY = Math.min(...peers.map((p) => p.minY));
    const peerMaxY = Math.max(...peers.map((p) => p.maxY));
    const peerStart = Math.min(...peers.map((p) => p.start));
    const peerEnd = Math.max(...peers.map((p) => p.end));
    const peerCenterY = (peerMinY + peerMaxY + 1) / 2;
    const peerW = peerEnd - peerStart;
    const isHigherDensityBadgeOrIcon = fillDensity >= 0.55;
    const hasDistinctBaseline = Math.abs(runCenterY - peerCenterY) >= Math.max(1, 0.8 * s);
    const isCenteredIcon = Math.abs(runCenterY - pillCenterY) <= Math.max(1.5, 1.2 * s);
    return (
      peerW >= rw * 0.85 &&
      (hasDistinctBaseline ||
        (isCenteredIcon && (peerW >= rw * 1.25 || isHigherDensityBadgeOrIcon)))
    );
  };

  let textRuns = groups;
  let leadingIconRun: Run | null = null;
  let trailingIconRun: Run | null = null;
  let detectedIconRun: Run | null = null;
  let iconPosition: 'left' | 'right' | undefined;
  let textGeomThreshold = geomInkThreshold;
  const allowLeadingIconSplit = atom.hasLeadingIcon !== false;
  const allowTrailingIconSplit = atom.hasTrailingIcon !== false;

  if (groups.length >= 2) {
    const remaining = [...groups];
    if (allowLeadingIconSplit && remaining.length >= 2 && isLikelyIconRun(remaining[0], remaining, 'left')) {
      leadingIconRun = remaining.shift()!;
      detectedIconRun = leadingIconRun;
      iconPosition = 'left';
    }
    if (
      allowTrailingIconSplit &&
      remaining.length >= 2 &&
      isLikelyIconRun(remaining[remaining.length - 1], remaining, 'right')
    ) {
      trailingIconRun = remaining.pop()!;
      if (!detectedIconRun) {
        detectedIconRun = trailingIconRun;
        iconPosition = 'right';
      }
    }
    if (remaining.length > 0) {
      textRuns = remaining;
    }
  }

  // A narrow gap can merge the icon with the first word even when a later
  // space creates a second group. For multi-word labels without a positive
  // prior, require an oversized mark to avoid peeling off ordinary initials.
  const first = tightRuns[0];
  const firstHeight = first.maxY - first.minY + 1;
  if (
    !detectedIconRun &&
    allowLeadingIconSplit &&
    first.end < groups[0].end &&
    (groups.length === 1 ||
      atom.hasLeadingIcon ||
      (atom.fontSizePx !== undefined && firstHeight > atom.fontSizePx * s)) &&
    isLikelyIconRun(first, tightRuns, 'left')
  ) {
    leadingIconRun = first;
    detectedIconRun = first;
    iconPosition = 'left';
    textRuns = tightRuns.slice(1);
  }

  // M9: Per-zone adaptive ink threshold for mixed-contrast controls (e.g. dark icon dist~400 + low-contrast text dist~40).
  // 1) If global high threshold erased the low-contrast text completely leaving only a compact icon run,
  //    probe the remaining horizontal text band with its own local p95Dist.
  // 2) If an icon was already separated from text, re-estimate textGeomThreshold strictly outside the icon band
  //    so high-contrast icon pixels never raise the threshold for adjacent lower-contrast text.
  const isCompactIconCandidate = (run: Run): boolean => {
    const rw = run.end - run.start;
    const rh = Math.max(1, run.maxY - run.minY + 1);
    const aspect = rw / rh;
    return rw <= pillH * 1.15 && aspect >= 0.45 && aspect <= 1.8;
  };
  const tryRecoverLowContrastTextZone = (zoneStart: number, zoneEnd: number): {
    runs: Run[];
    threshold: number;
  } | null => {
    if (zoneEnd - zoneStart < Math.round(4 * s)) return null;
    const zStats = computeZoneP95Dist(zoneStart, zoneEnd);
    if (zStats.count < Math.round(6 * s * s)) return null;
    const zThresh = Math.max(opts.inkDiffThreshold, Math.min(60, zStats.p95 * 0.28));
    if (zThresh >= geomInkThreshold - 1) return null;
    const zExtracted = extractRunsInZone(zoneStart, zoneEnd, zThresh);
    if (zExtracted.groups.length === 0) return null;
    const zMinY = Math.min(...zExtracted.groups.map((r) => r.minY));
    const zMaxY = Math.max(...zExtracted.groups.map((r) => r.maxY));
    const zInkH = zMaxY - zMinY + 1;
    const zInkW = zExtracted.groups[zExtracted.groups.length - 1].end - zExtracted.groups[0].start;
    const zTotalInk = zExtracted.groups.reduce((sum, r) => sum + r.inkPixels, 0);
    // Reject sparse edge-to-edge full-height watermark noise spanning top-to-bottom of the scan band
    const zTopMargin = zMinY - scanTop;
    const zBotMargin = scanTop + scanH - 1 - zMaxY;
    if (zTopMargin <= Math.ceil(1.5 * s) && zBotMargin <= Math.ceil(1.5 * s) && zInkH >= scanH - Math.ceil(3 * s)) {
      return null;
    }
    if (
      zInkH / pillH < 0.16 ||
      zInkH / pillH > 0.92 ||
      zInkW < Math.round(4 * s) ||
      zTotalInk < Math.round(6 * s * s)
    ) {
      return null;
    }
    return { runs: zExtracted.groups, threshold: zThresh };
  };

  if (geomInkThreshold > opts.inkDiffThreshold + 1) {
    if (!detectedIconRun && groups.length === 1 && isCompactIconCandidate(groups[0])) {
      const onlyRun = groups[0];
      if (allowLeadingIconSplit && onlyRun.end <= scanW * 0.45) {
        const recovered = tryRecoverLowContrastTextZone(onlyRun.end + tightGap, scanW);
        if (recovered) {
          leadingIconRun = onlyRun;
          detectedIconRun = onlyRun;
          iconPosition = 'left';
          textRuns = recovered.runs;
          textGeomThreshold = recovered.threshold;
        }
      } else if (allowTrailingIconSplit && onlyRun.start >= scanW * 0.55) {
        const recovered = tryRecoverLowContrastTextZone(0, onlyRun.start - tightGap);
        if (recovered) {
          trailingIconRun = onlyRun;
          detectedIconRun = onlyRun;
          iconPosition = 'right';
          textRuns = recovered.runs;
          textGeomThreshold = recovered.threshold;
        }
      }
    } else if (
      groups.length === 2 &&
      allowLeadingIconSplit &&
      allowTrailingIconSplit &&
      isCompactIconCandidate(groups[0]) &&
      isCompactIconCandidate(groups[1]) &&
      groups[0].end <= scanW * 0.4 &&
      groups[1].start >= scanW * 0.6
    ) {
      const recovered = tryRecoverLowContrastTextZone(
        groups[0].end + tightGap,
        groups[1].start - tightGap,
      );
      if (recovered) {
        leadingIconRun = groups[0];
        trailingIconRun = groups[1];
        detectedIconRun = groups[0];
        iconPosition = 'left';
        textRuns = recovered.runs;
        textGeomThreshold = recovered.threshold;
      }
    } else if (detectedIconRun && iconPosition) {
      const zoneStart = leadingIconRun ? leadingIconRun.end + tightGap : 0;
      const zoneEnd = trailingIconRun ? trailingIconRun.start - tightGap : scanW;
      const zStats = computeZoneP95Dist(zoneStart, zoneEnd);
      if (zStats.count >= Math.round(6 * s * s)) {
        const zThresh = Math.max(opts.inkDiffThreshold, Math.min(60, zStats.p95 * 0.28));
        if (zThresh < geomInkThreshold - 1) {
          const refined = extractRunsInZone(zoneStart, zoneEnd, zThresh);
          if (refined.groups.length > 0) {
            textRuns = refined.groups;
            textGeomThreshold = zThresh;
          }
        }
      }
    }
  }

  const measureVerticalBounds = (
    xLeftPx: number,
    xRightPx: number,
    collectContrast = false,
    inkThreshold = geomInkThreshold,
  ) => {
    const minRowInkPixels = Math.max(1, Math.round(s));
    let topPx = -1;
    let botPx = -1;
    let totalInk = 0;
    let weightedSumY = 0;
    let maxRowInk = 0;
    let minSdfPx = Number.POSITIVE_INFINITY;
    const rowProfile = new Int32Array(scanH);
    const inkBins: Array<{ dist: number; rgb: Rgb }> = [];
    let sampleCount = 0;
    for (let row = 0; row < scanH; row++) {
      const y = scanTop + row;
      const xStart = Math.max(xLeftPx, rowSafeLeft[row]);
      const xEnd = Math.min(xRightPx, rowSafeRight[row]);
      if (xEnd <= xStart) continue;
      let rowCount = 0;
      let rowFirstX = -1;
      let rowLastX = -1;
      // Keep one peak per horizontal bin across all rows. A fixed stride can
      // alias monospace stems, and repeated rows of a dark counter must not
      // outvote the rest of the label. Keep bin positions fixed across SDF clips.
      let lastBin = -1;
      for (let x = xStart; x < xEnd; x++) {
        if (hasBadgeMasks && isInBadgeMask(x, y)) continue;
        const pxRgb = rgbAt(img, x, y);
        const dist = rgbDist(pxRgb, pillBg);
        if (dist >= inkThreshold) {
          rowCount++;
          if (rowFirstX === -1) rowFirstX = x;
          rowLastX = x;
          if (collectContrast) {
            const bin = Math.floor((x - xLeftPx) * 28 / (xRightPx - xLeftPx));
            if (bin !== lastBin) {
              sampleCount++;
              lastBin = bin;
            }
            if (!inkBins[bin] || dist > inkBins[bin].dist) inkBins[bin] = { dist, rgb: pxRgb };
          }
        }
      }
      if (rowCount >= minRowInkPixels) {
        if (topPx === -1) topPx = y;
        botPx = y + 1;
        totalInk += rowCount;
        weightedSumY += (y + 0.5) * rowCount;
        rowProfile[row] = rowCount;
        if (rowCount > maxRowInk) maxRowInk = rowCount;
        if (collectContrast && rowFirstX !== -1) {
          const dL = -sdRoundedBox(
            rowFirstX + 0.5,
            y + 0.5,
            pillCenterXPx,
            pillCenterYPx,
            pillHalfWPx,
            pillHalfHPx,
            effectiveRadiusPx,
          );
          const dR = -sdRoundedBox(
            rowLastX + 0.5,
            y + 0.5,
            pillCenterXPx,
            pillCenterYPx,
            pillHalfWPx,
            pillHalfHPx,
            effectiveRadiusPx,
          );
          if (dL < minSdfPx) minSdfPx = dL;
          if (dR < minSdfPx) minSdfPx = dR;
        }
      }
    }
    // Extract core glyph body band (x-height/cap-height FWHM where row ink >= 35% of peak)
    // and a tighter baseline lower bound (>= 45% of peak) so multi-descender words like "Sign up"
    // don't pull optical vertical center downward into the descender zone.
    let coreTopPx = topPx;
    let coreBotPx = botPx;
    let baselineBotPx = botPx;
    if (maxRowInk >= 2 && topPx !== -1) {
      const coreThresh = Math.max(minRowInkPixels, Math.ceil(maxRowInk * 0.35));
      const baseThresh = Math.max(minRowInkPixels, Math.ceil(maxRowInk * 0.45));
      let cTop = -1;
      let cBot = -1;
      let bBot = -1;
      for (let row = 0; row < scanH; row++) {
        const rc = rowProfile[row];
        if (rc >= coreThresh) {
          const y = scanTop + row;
          if (cTop === -1) cTop = y;
          cBot = y + 1;
        }
        if (rc >= baseThresh) {
          bBot = scanTop + row + 1;
        }
      }
      if (cTop !== -1 && cBot > cTop) {
        coreTopPx = cTop;
        coreBotPx = cBot;
      }
      if (bBot > topPx) {
        baselineBotPx = bBot;
      }
    }
    const centroidYPx = totalInk > 0 ? weightedSumY / totalInk : (topPx + botPx) / 2;
    let contrastRatio: number | undefined;
    if (collectContrast && sampleCount >= 6) {
      const peaks = inkBins.filter(Boolean);
      const fg = medianRgb(peaks.map(p => p.rgb));
      // Only a common foreground across at least two thirds of bins can prove a pass.
      const supported = peaks.filter(p => rgbDist(p.rgb, fg) <= 32);
      if (supported.length * 3 >= peaks.length * 2) {
        contrastRatio = wcagContrastRatio(medianRgb(supported.map(p => p.rgb)), pillBg);
      } else {
        // Thin antialiased strokes can lack color consensus. If even the
        // highest-contrast peak fails, report that conservative estimate.
        const bestRatio = Math.max(...peaks.map(p => wcagContrastRatio(p.rgb, pillBg)));
        if (bestRatio < minimumContrastRatio(atom, unit)) contrastRatio = bestRatio;
      }
    }
    return {
      topPx,
      botPx,
      coreTopPx,
      coreBotPx,
      baselineBotPx,
      centroidYPx,
      minSdfPx: Number.isFinite(minSdfPx) ? minSdfPx : undefined,
      totalInk,
      contrastRatio,
    };
  };

  const inkLeftPx = scanLeft + textRuns[0].start;
  const inkRightPx = scanLeft + textRuns[textRuns.length - 1].end;
  const textV = measureVerticalBounds(inkLeftPx, inkRightPx, true, textGeomThreshold);
  if (textV.topPx === -1 || textV.botPx <= textV.topPx) return null;

  const inkH = textV.botPx - textV.topPx;
  const inkW = inkRightPx - inkLeftPx;
  const heightFraction = inkH / pillH;
  if (
    heightFraction < 0.16 ||
    heightFraction > 0.96 ||
    inkW < Math.round(4 * s) ||
    textV.totalInk < Math.round(6 * s * s)
  ) {
    return null;
  }

  const pillRect = makeBoxRect(pillLeftPx / s, pillTopPx / s, pillRightPx / s, pillBottomPx / s);
  const inkRect = makeBoxRect(inkLeftPx / s, textV.topPx / s, inkRightPx / s, textV.botPx / s);
  const rawText = extractRawText(atom);
  const { hasDescender, hasArabicPersian } = classifyTextDescenders(rawText);
  const coreMidY = (textV.coreTopPx + textV.coreBotPx) / (2 * s);

  const measureIconBox = (run: Run | null): BoxRect | undefined => {
    if (!run) return undefined;
    const icLeftPx = scanLeft + run.start;
    const icRightPx = scanLeft + run.end;
    const icV = measureVerticalBounds(icLeftPx, icRightPx);
    if (icV.topPx === -1 || icV.botPx <= icV.topPx) return undefined;
    return makeBoxRect(icLeftPx / s, icV.topPx / s, icRightPx / s, icV.botPx / s);
  };
  const leadingIconRect = measureIconBox(leadingIconRun);
  const trailingIconRect = measureIconBox(trailingIconRun);
  const iconRect = leadingIconRect ?? trailingIconRect;
  const resolvedIconPosition: 'left' | 'right' | undefined = leadingIconRect
    ? 'left'
    : trailingIconRect
      ? 'right'
      : undefined;
  let iconTextGap: number | undefined;
  let iconTextMidYDelta: number | undefined;
  if (iconRect && resolvedIconPosition) {
    iconTextGap = round2(
      Math.max(
        0,
        resolvedIconPosition === 'left'
          ? inkRect.left - iconRect.right
          : iconRect.left - inkRect.right,
      ),
    );
    const rawIconDelta = round2(inkRect.midY - iconRect.midY);
    // W4-1: For Arabic/Persian script whose below-dots and deep descenders pull outer inkRect.midY
    // downward, prefer the dense core glyph band center when it sits closer to the icon center.
    if (hasArabicPersian && rawIconDelta > 0) {
      const coreIconDelta = round2(coreMidY - iconRect.midY);
      iconTextMidYDelta =
        Math.abs(coreIconDelta) < Math.abs(rawIconDelta) ? coreIconDelta : rawIconDelta;
    } else {
      iconTextMidYDelta = rawIconDelta;
    }
  }

  const topGap = round2(Math.max(0, inkRect.top - pillRect.top));
  const bottomGap = round2(Math.max(0, pillRect.bottom - inkRect.bottom));
  const asymmetry = round2(topGap - bottomGap);

  // Horizontal centering is measured against the combined content box (leading icon + text + trailing icon)
  const contentLeft = Math.min(
    inkRect.left,
    leadingIconRect?.left ?? Number.POSITIVE_INFINITY,
    trailingIconRect?.left ?? Number.POSITIVE_INFINITY,
  );
  const contentRight = Math.max(
    inkRect.right,
    leadingIconRect?.right ?? Number.NEGATIVE_INFINITY,
    trailingIconRect?.right ?? Number.NEGATIVE_INFINITY,
  );
  const leftGap = round2(Math.max(0, contentLeft - pillRect.left));
  const rightGap = round2(Math.max(0, pillRect.right - contentRight));
  const horizontalAsymmetry = round2(leftGap - rightGap);
  const textLeftInset = round2(Math.max(0, inkRect.left - pillRect.left));

  const centroidY = textV.centroidYPx / s;
  const coreOffsetY = coreMidY - pillRect.midY;
  const rawCentroidOffsetY = centroidY - pillRect.midY;
  // Optical vertical center uses the more centered of the dense x-height core band and ink center-of-mass.
  // For Latin descenders (g, j, p, q, y) biasing positive asymmetry (`topGap > bottomGap`), also check the
  // cap-to-baseline optical body `[topPx, baselineBotPx]` so a single capital + lowercase descenders (e.g. "Sign up")
  // centered by line-height is not falsely flagged while genuinely shifted text still triggers.
  let bestOffsetY =
    Math.abs(coreOffsetY) <= Math.abs(rawCentroidOffsetY) ? coreOffsetY : rawCentroidOffsetY;
  if (hasDescender && asymmetry > 0 && textV.baselineBotPx > textV.topPx) {
    const capToBaselineMidY = (textV.topPx + textV.baselineBotPx) / (2 * s);
    const capToBaselineOffsetY = capToBaselineMidY - pillRect.midY;
    if (Math.abs(capToBaselineOffsetY) < Math.abs(bestOffsetY)) {
      bestOffsetY = capToBaselineOffsetY;
    }
  }
  const inkCentroidOffsetY = round2(bestOffsetY);
  const minSdfWallDist =
    textV.minSdfPx !== undefined ? round2(Math.max(0, textV.minSdfPx / s)) : undefined;

  return {
    pillRect,
    inkRect,
    topGap,
    bottomGap,
    asymmetry,
    leftGap,
    rightGap,
    horizontalAsymmetry,
    textLeftInset,
    iconRect,
    iconPosition: resolvedIconPosition,
    iconTextGap,
    iconTextRowGap: atom.iconTextHint && !iconRect
      ? measureIconTextBoundary(atom.iconTextHint, s, pillBg, (x, y) => {
          const row = y - scanTop;
          if (row < 0 || row >= scanH || x < rowSafeLeft[row] || x >= rowSafeRight[row] ||
              (hasBadgeMasks && isInBadgeMask(x, y))) return;
          return rgbAt(img, x, y);
        })
      : undefined,
    iconTextMidYDelta,
    inkCentroidOffsetY,
    minSdfWallDist,
    hasDescender,
    contrastRatio: textV.contrastRatio,
    hasPixelSurface: hasDistinctSurface,
    unit,
  };
}

/**
 * Pure platform-agnostic optical centering, icon-text alignment, input field text drift,
 * and pixel-level text clipping/overflow analyzer for pills, chips, buttons, and input fields.
 *
 * Produces rules:
 *  - `pill-text-vertical-asymmetry`
 *  - `pill-group-text-padding-drift`
 *  - `pill-text-horizontal-asymmetry`
 *  - `icon-text-misalign`
 *  - `icon-text-gap-drift`
 *  - `field-text-optical-drift`
 *  - `field-group-text-inset-drift`
 *  - `content-clipped-or-overflow` (pixel-side near-wall collision)
 */
export function analyzePillOpticalAlignment(
  atoms: readonly VisualAtom[],
  screenshot: PixelImage,
  scaleFactor = 1,
  unit: CoordUnit = 'px',
  userOptions: PillOpticalOptions = {},
): PillOpticalResult {
  if (
    typeof scaleFactor !== 'number' ||
    !Number.isFinite(scaleFactor) ||
    scaleFactor <= 0 ||
    scaleFactor > 10
  ) {
    throw new RangeError(
      `scaleFactor must be a finite number in (0, 10], got ${String(scaleFactor)}`,
    );
  }

  const lang: ReportLang = normalizeReportLang(userOptions.lang);
  const checkContrast = userOptions.checkContrast ?? true;
  const checkSurfaceBoundary = userOptions.checkSurfaceBoundary ?? true;

  const minAsymmetry = validateFiniteRange(
    'minAsymmetry',
    userOptions.minAsymmetry,
    1.5,
    0.5,
    16,
  );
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
  const groupDriftMin = validateFiniteRange(
    'groupDriftMin',
    userOptions.groupDriftMin,
    1.5,
    0.5,
    16,
  );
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

  const FLAG_ELIGIBLE = 1;
  const FLAG_EVALUABLE = 2;
  const FLAG_EVALUATED = 4;
  const atomFlags = new Uint8Array(atoms.length);

  const candidates: Array<{ readonly atom: VisualAtom; readonly index: number }> = [];
  for (let i = 0; i < atoms.length; i++) {
    const atom = atoms[i];
    if (isOpticalControlCandidate(atom)) {
      atomFlags[i] |= FLAG_ELIGIBLE;
      if (candidates.length < maxPillsChecked) {
        atomFlags[i] |= FLAG_EVALUABLE;
        candidates.push({ atom, index: i });
      } else {
        validateIconTextHint(atom.iconTextHint);
      }
    } else {
      validateIconTextHint(atom.iconTextHint); // Measured candidates are validated at the direct entry point.
    }
  }
  const measurements: PillOpticalMeasurement[] = [];
  const contrastPassedAtomIds: string[] = [];
  const findings: LayoutFinding[] = [];
  const asymmetricAtomIds = new Set<string>();
  const clippedOverflowAtomIds = new Set<string>();

  for (const { atom, index } of candidates) {
    const measured = measurePillOpticalInImage(atom, screenshot, scaleFactor, unit, {
      bgDiffThreshold,
      inkDiffThreshold,
    });
    if (!measured) continue;
    const contrast = measured.contrastRatio === undefined ? undefined : {
      raw: measured.contrastRatio,
      reported: reportedContrastRatio(measured.contrastRatio),
    };
    const metrics = contrast ? { ...measured, contrastRatio: contrast.reported } : measured;
    atomFlags[index] |= FLAG_EVALUATED;
    measurements.push({ atom, metrics });

    const isField = atom.subKind === 'field';
    const textDescInfo = classifyTextDescenders(extractRawText(atom));
    // Transparent, borderless, shadowless ghost buttons (`hasDistinctSurface === false`),
    // borderless nav links, semi-transparent controls over `<canvas>`/map media (`isTranslucentOverMedia`),
    // or elements with no pixel-confirmed surface (`hasPixelSurface === false`)
    // have no reliable solid box wall; skip ink-to-wall centering/clipping checks while still enforcing
    // contrast & icon alignment.
    const hasVisibleWall =
      atom.hasDistinctSurface !== false &&
      metrics.hasPixelSurface !== false &&
      atom.isTranslucentOverMedia !== true &&
      atom.subKind !== 'nav-link' &&
      atom.isGraphicControl !== true;

    // -----------------------------------------------------------------------
    // Pixel-side Rule 8: `content-clipped-or-overflow`
    // Detect text ink touching / clipped against one wall while opposite side has ample space
    // -----------------------------------------------------------------------
    const hClippedRight =
      hasVisibleWall &&
      metrics.rightGap <= 1.2 &&
      metrics.leftGap >= 5 &&
      metrics.inkRect.width >= metrics.pillRect.width * 0.4;
    const hClippedLeft =
      hasVisibleWall &&
      metrics.leftGap <= 1.2 &&
      metrics.rightGap >= 5 &&
      metrics.inkRect.width >= metrics.pillRect.width * 0.4;
    const vClippedBottom =
      hasVisibleWall &&
      metrics.bottomGap <= 1.0 &&
      metrics.topGap >= 5 &&
      metrics.inkRect.height >= metrics.pillRect.height * 0.35;
    const vClippedTop =
      hasVisibleWall &&
      metrics.topGap <= 1.0 &&
      metrics.bottomGap >= 5 &&
      metrics.inkRect.height >= metrics.pillRect.height * 0.35;

    if (hClippedRight || hClippedLeft || vClippedBottom || vClippedTop) {
      clippedOverflowAtomIds.add(atom.id);
      const sideDesc = hClippedRight
        ? pickLang(
            lang,
            `右侧贴边裁切（右留白 ${metrics.rightGap}${unit} vs 左留白 ${metrics.leftGap}${unit}）`,
            `right edge flush/clipped (right gap ${metrics.rightGap}${unit} vs left gap ${metrics.leftGap}${unit})`,
          )
        : hClippedLeft
          ? pickLang(
              lang,
              `左侧贴边裁切（左留白 ${metrics.leftGap}${unit} vs 右留白 ${metrics.rightGap}${unit}）`,
              `left edge flush/clipped (left gap ${metrics.leftGap}${unit} vs right gap ${metrics.rightGap}${unit})`,
            )
          : vClippedBottom
            ? pickLang(
                lang,
                `底部贴边裁切（下留白 ${metrics.bottomGap}${unit} vs 上留白 ${metrics.topGap}${unit}）`,
                `bottom edge flush/clipped (bottom gap ${metrics.bottomGap}${unit} vs top gap ${metrics.topGap}${unit})`,
              )
            : pickLang(
                lang,
                `顶部贴边裁切（上留白 ${metrics.topGap}${unit} vs 下留白 ${metrics.bottomGap}${unit}）`,
                `top edge flush/clipped (top gap ${metrics.topGap}${unit} vs bottom gap ${metrics.bottomGap}${unit})`,
              );
      const minGap = hClippedRight
        ? metrics.rightGap
        : hClippedLeft
          ? metrics.leftGap
          : vClippedBottom
            ? metrics.bottomGap
            : metrics.topGap;
      findings.push({
        id: `OPT-${findings.length + 1}`,
        rule: 'content-clipped-or-overflow',
        axis: 'optical',
        severity: minGap <= 0.6 ? 'error' : 'warn',
        subject: atom,
        anchor: atom,
        deltaPx: round2(minGap),
        crossRegion: false,
        opticalMetrics: metrics,
        message: pickLang(
          lang,
          `${atom.label} 内部文字疑似被容器裁切或贴边溢出：${sideDesc}`,
          `Glyph ink clipped or flush against container wall in ${atom.label}: ${sideDesc}`,
        ),
      });
    }

    // -----------------------------------------------------------------------
    // P2: `low-contrast-text` (Real-pixel WCAG 2.2 contrast ratio check)
    // Skip muted placeholder hints on empty inputs, disabled controls (WCAG 1.4.3 inactive UI exemption),
    // top-bar pure-SVG brand logo links (WCAG 1.4.3 logotype exemption), and textless / decorative-symbol-only
    // controls that contain no readable text glyphs.
    // -----------------------------------------------------------------------
    const rawAtomText = extractRawText(atom);
    const hasVisibleTextForContrast =
      atom.isGraphicControl === true ||
      !(rawAtomText.length > 0 && isDecorativeSymbolOnly(rawAtomText));
    if (
      checkContrast &&
      hasVisibleTextForContrast &&
      !atom.isPlaceholder &&
      !atom.isDisabled &&
      !atom.isBrandLogo &&
      !atom.isRatingBadge &&
      contrast && contrast.raw > 1.05
    ) {
      const minWcag = minimumContrastRatio(atom, unit);
      if (contrast.raw >= minWcag) {
        contrastPassedAtomIds.push(atom.id);
      } else {
        findings.push({
          id: `OPT-${findings.length + 1}`,
          rule: 'low-contrast-text',
          axis: 'optical',
          severity: contrast.raw < LARGE_TEXT_CONTRAST ? 'error' : 'warn',
          subject: atom,
          anchor: atom,
          deltaPx: round2(contrast.reported - minWcag),
          crossRegion: false,
          opticalMetrics: metrics,
          message: pickLang(
            lang,
            `真实像素文字对比度不足：${atom.label} 实测 WCAG 对比度 ${metrics.contrastRatio}:1，低于 AA 标准 ${minWcag}:1`,
            `Low pixel text contrast: ${atom.label} measured WCAG ${metrics.contrastRatio}:1, below AA minimum ${minWcag}:1`,
          ),
        });
      }
    }

    // -----------------------------------------------------------------------
    // Vertical optical check: pills/buttons vs input fields
    // -----------------------------------------------------------------------
    const absAsym = Math.abs(metrics.asymmetry);
    const maxVGap = Math.max(metrics.topGap, metrics.bottomGap, 1);
    const vRatio = absAsym / maxVGap;

    if (isField && hasVisibleWall) {
      // Rule 6a: `field-text-optical-drift`
      // Require relative asymmetry ratio >= 0.35 so tall 36-44px inputs with normal system font
      // baseline offsets (e.g. 16px vs 12px -> ratio 0.25) never false-fire while genuine drift does.
      // W4-1: Account for all-descender short placeholders (e.g. "yyyy", "gggg", "pp") that lack
      // ascenders and naturally sit below vertical box center, plus Arabic/Persian deep descenders.
      const allDescenderFieldExtra =
        textDescInfo.isAllDescenderShort && metrics.asymmetry > 0 && metrics.bottomGap >= 2
          ? Math.min(7.5, Math.max(4.0, (atom.fontSizePx ?? 14) * 0.45))
          : 0;
      const arabicFieldExtra =
        textDescInfo.hasArabicPersian && metrics.asymmetry > 0 ? 1.2 : 0;
      const fieldThreshold =
        (metrics.hasDescender ? minFieldAsymmetryWithDescender : minFieldAsymmetry) +
        Math.max(allDescenderFieldExtra, arabicFieldExtra);
      if (absAsym >= fieldThreshold && vRatio >= 0.35 && !clippedOverflowAtomIds.has(atom.id)) {
        const direction = metrics.asymmetry > 0 ? '偏下' : '偏上';
        const dirEn = metrics.asymmetry > 0 ? 'text sits low' : 'text sits high';
        findings.push({
          id: `OPT-${findings.length + 1}`,
          rule: 'field-text-optical-drift',
          axis: 'optical',
          severity: absAsym >= 5 ? 'error' : 'warn',
          subject: atom,
          anchor: atom,
          deltaPx: metrics.asymmetry,
          crossRegion: false,
          opticalMetrics: metrics,
          message: pickLang(
            lang,
            `输入框内文字视觉上下偏位：${atom.label} 上留白 ${metrics.topGap}${unit} vs 下留白 ${metrics.bottomGap}${unit}（差 ${round2(absAsym)}${unit}，文字${direction}）`,
            `Input field text vertical optical drift: ${atom.label} top ${metrics.topGap}${unit} vs bottom ${metrics.bottomGap}${unit} (Δ ${round2(absAsym)}${unit}, ${dirEn})`,
          ),
        });
      }
    } else if (!atom.isVerticalStackControl && hasVisibleWall) {
      // Existing: `pill-text-vertical-asymmetry`
      // Confirm bounding-box shift via optical ink centroid / dense x-height core band so natural
      // system-font ascender/descender bounding-box offsets (where the core glyph body is still centered) never false-fire.
      const allDescenderPillExtra =
        textDescInfo.isAllDescenderShort && metrics.asymmetry > 0 && metrics.bottomGap >= 2
          ? Math.min(6.5, Math.max(3.5, (atom.fontSizePx ?? 14) * 0.4))
          : 0;
      const arabicPillExtra =
        textDescInfo.hasArabicPersian && metrics.asymmetry > 0 ? 1.2 : 0;
      const threshold =
        (metrics.hasDescender ? minAsymmetryWithDescender : minAsymmetry) +
        Math.max(allDescenderPillExtra, arabicPillExtra);
      const shortNumericBadge = atom.controlTag === 'pill' && atom.text &&
        /^(?=.*[0-9])[a-z0-9.]{2,5}$/i.test(atom.text) && Math.min(metrics.topGap, metrics.bottomGap) >= 3;
      const baseCentroidShift = metrics.hasDescender
        ? Math.max(1.25, threshold * 0.5)
        : Math.max(0.75, threshold * 0.45);
      const minCentroidShift = shortNumericBadge ? Math.max(baseCentroidShift, 1.5) : baseCentroidShift;
      const centroidConfirmed =
        metrics.inkCentroidOffsetY === undefined ||
        Math.abs(metrics.inkCentroidOffsetY) >= minCentroidShift;
      if (absAsym >= threshold && vRatio >= minAsymmetryRatio && centroidConfirmed) {
        asymmetricAtomIds.add(atom.id);
        const direction = metrics.asymmetry > 0 ? '偏下' : '偏上';
        const dirEn = metrics.asymmetry > 0 ? 'text sits low' : 'text sits high';
        const severity: 'error' | 'warn' = absAsym >= 3.5 ? 'error' : 'warn';
        findings.push({
          id: `OPT-${findings.length + 1}`,
          rule: 'pill-text-vertical-asymmetry',
          axis: 'optical',
          severity,
          subject: atom,
          anchor: atom,
          deltaPx: metrics.asymmetry,
          crossRegion: false,
          opticalMetrics: metrics,
          message: pickLang(
            lang,
            `${atom.label} 胶囊内文字视觉上下间距不均：上留白 ${metrics.topGap}${unit} vs 下留白 ${metrics.bottomGap}${unit}（差 ${round2(absAsym)}${unit}，文字${direction}）`,
            `Pill ${atom.label} vertical optical ink asymmetry: top ${metrics.topGap}${unit} vs bottom ${metrics.bottomGap}${unit} (Δ ${round2(absAsym)}${unit}, ${dirEn})`,
          ),
        });
      }

      // Rule 4: `pill-text-horizontal-asymmetry`
      // Exclude clipped-overflow cases, left-aligned menu/list option/treeitem rows, explicitly left/right-aligned controls (e.g. sidebar nav buttons), and wide left-aligned list-row buttons
      const isLeftAlignedRole =
        atom.isLeftAlignedContent !== false &&
        (atom.controlTag === 'option' ||
          atom.role === 'option' ||
          atom.role === 'menuitem' ||
          atom.role === 'menuitemradio' ||
          atom.role === 'menuitemcheckbox' ||
          atom.role === 'treeitem');
      const isLeftAlignedWideRowBtn =
        isLeftAlignedRole ||
        atom.isLeftAlignedContent === true ||
        (metrics.pillRect.width >= 180 &&
          metrics.rightGap > metrics.pillRect.width * 0.35 &&
          metrics.leftGap <= 24);
      if (!clippedOverflowAtomIds.has(atom.id) && !isLeftAlignedWideRowBtn && !atom.isRatingBadge) {
        const absH = Math.abs(metrics.horizontalAsymmetry);
        const maxHGap = Math.max(metrics.leftGap, metrics.rightGap, 1);
        const minHGap = Math.min(metrics.leftGap, metrics.rightGap);
        const hRatio = absH / maxHGap;
        // Single-sided icon chips/buttons (Material, AntD, Tailwind) intentionally tighten padding
        // on the icon side by ~3-5px for optical balance. Allow this optical compensation ONLY when
        // the shift is toward the icon side AND the icon-side gap remains healthy (>= 5px),
        // preserving severe jammed-edge defects (e.g. -18.5px with 2.5px left gap).
        const singleLeadingIcon =
          (atom.hasLeadingIcon === true && atom.hasTrailingIcon !== true) ||
          (atom.hasLeadingIcon === undefined &&
            atom.hasTrailingIcon === undefined &&
            metrics.iconPosition === 'left');
        const singleTrailingIcon =
          (atom.hasTrailingIcon === true && atom.hasLeadingIcon !== true) ||
          (atom.hasLeadingIcon === undefined &&
            atom.hasTrailingIcon === undefined &&
            metrics.iconPosition === 'right');
        const isIconSideOpticalCompensation =
          minHGap >= 5 &&
          ((singleLeadingIcon && metrics.horizontalAsymmetry < 0) ||
            (singleTrailingIcon && metrics.horizontalAsymmetry > 0));
        const effectiveMinHorizAsymmetry = isIconSideOpticalCompensation
          ? Math.max(minHorizAsymmetry + 2.5, 5.5)
          : minHorizAsymmetry;
        if (absH >= effectiveMinHorizAsymmetry && hRatio >= minHorizAsymmetryRatio) {
          const direction = metrics.horizontalAsymmetry > 0 ? '偏右' : '偏左';
          const dirEn = metrics.horizontalAsymmetry > 0 ? 'content shifts right' : 'content shifts left';
          findings.push({
            id: `OPT-${findings.length + 1}`,
            rule: 'pill-text-horizontal-asymmetry',
            axis: 'optical',
            severity: absH >= 5 ? 'error' : 'warn',
            subject: atom,
            anchor: atom,
            deltaPx: metrics.horizontalAsymmetry,
            crossRegion: false,
            opticalMetrics: metrics,
            message: pickLang(
              lang,
              `${atom.label} 胶囊/按钮左右内边距不对称：左留白 ${metrics.leftGap}${unit} vs 右留白 ${metrics.rightGap}${unit}（差 ${round2(absH)}${unit}，整体内容${direction}）`,
              `Pill/button ${atom.label} horizontal optical asymmetry: left ${metrics.leftGap}${unit} vs right ${metrics.rightGap}${unit} (Δ ${round2(absH)}${unit}, ${dirEn})`,
            ),
          });
        }
      }
    }

    // Keep contact separate from group gap drift: fused runs are not spacing anchors.
    const rowGap = metrics.iconTextRowGap;
    if (rowGap !== undefined && rowGap <= 0) {
      findings.push({
        id: `OPT-${findings.length + 1}`,
        rule: 'icon-text-contact',
        axis: 'optical',
        severity: 'warn',
        subject: atom,
        anchor: atom,
        deltaPx: rowGap,
        crossRegion: false,
        opticalMetrics: metrics,
        message: rowGap < 0
          ? pickLang(lang, `${atom.label} 图标与文字墨迹疑似重叠约 ${-rowGap}${unit}`,
              `Likely icon and text ink overlap in ${atom.label} by about ${-rowGap}${unit}`)
          : pickLang(lang, `${atom.label} 图标与文字墨迹紧贴，同一行未见空隙`,
              `Icon and text ink touch in ${atom.label} with no visible gap on the same row`),
      });
    }

    // Rule 5a: `icon-text-misalign` (icon vertical center vs text vertical center)
    // -----------------------------------------------------------------------
    if (metrics.iconRect && metrics.iconTextMidYDelta !== undefined) {
      const absIconDelta = Math.abs(metrics.iconTextMidYDelta);
      const arabicIconExtra =
        textDescInfo.hasArabicPersian && metrics.iconTextMidYDelta > 0 ? 1.4 : 0;
      const iconThreshold =
        (metrics.hasDescender ? minIconTextMisalignWithDescender : minIconTextMisalign) +
        arabicIconExtra;
      if (absIconDelta >= iconThreshold) {
        const dir = metrics.iconTextMidYDelta > 0 ? '文字偏低' : '文字偏高';
        const dirEn = metrics.iconTextMidYDelta > 0 ? 'text sits lower' : 'text sits higher';
        findings.push({
          id: `OPT-${findings.length + 1}`,
          rule: 'icon-text-misalign',
          axis: 'optical',
          severity: absIconDelta >= 3.5 ? 'error' : 'warn',
          subject: atom,
          anchor: atom,
          deltaPx: metrics.iconTextMidYDelta,
          crossRegion: false,
          opticalMetrics: metrics,
          message: pickLang(
            lang,
            `图标与文字视觉中心未垂直对齐：${atom.label} 图标中心 ${metrics.iconRect.midY}${unit} vs 文字中心 ${metrics.inkRect.midY}${unit}（差 ${round2(absIconDelta)}${unit}，${dir}）`,
            `Icon and text optical centers misaligned in ${atom.label}: icon midY ${metrics.iconRect.midY}${unit} vs text midY ${metrics.inkRect.midY}${unit} (Δ ${round2(absIconDelta)}${unit}, ${dirEn})`,
          ),
        });
      }
    }
  }

  // -------------------------------------------------------------------------
  // Existing: `pill-group-text-padding-drift` (sibling non-field pills in same visual row)
  // -------------------------------------------------------------------------
  const nonFieldByRegion = new Map<string, PillOpticalMeasurement[]>();
  for (const m of measurements) {
    if (
      m.atom.subKind === 'field' ||
      m.atom.isVerticalStackControl ||
      // Unseparated icon + label bounds cannot serve as a text baseline.
      ((m.atom.hasLeadingIcon || m.atom.hasTrailingIcon) && !m.metrics.iconRect) ||
      m.atom.hasDistinctSurface === false ||
      m.atom.isTranslucentOverMedia === true
    ) {
      continue;
    }
    const regionKey = `${m.atom.regionId}|${m.atom.fixedOverlayGroupId ?? ''}`;
    const list = nonFieldByRegion.get(regionKey) ?? [];
    list.push(m);
    nonFieldByRegion.set(regionKey, list);
  }

  for (const [, regionPills] of nonFieldByRegion) {
    if (regionPills.length < 2) continue;
    const sorted = [...regionPills].sort(
      (a, b) =>
        a.metrics.pillRect.top - b.metrics.pillRect.top ||
        a.metrics.pillRect.left - b.metrics.pillRect.left,
    );

    const rowGroups: PillOpticalMeasurement[][] = [];
    for (const item of sorted) {
      let placed = false;
      for (const group of rowGroups) {
        const refAtom = group[0].atom;
        const ref = group[0].metrics.pillRect;
        const cur = item.metrics.pillRect;
        const overlap = Math.min(ref.bottom, cur.bottom) - Math.max(ref.top, cur.top);
        const minH = Math.min(ref.height, cur.height);
        const wRatio =
          Math.max(ref.width, cur.width) / Math.max(1, Math.min(ref.width, cur.width));
        // Only compare peers of the same control subKind and comparable width (prevents comparing
        // a 44px `a "New"` chip against a 240px wide search trigger button in the same topbar).
        if (
          refAtom.subKind === item.atom.subKind &&
          refAtom.controlTag === item.atom.controlTag &&
          refAtom.controlGroupId === item.atom.controlGroupId &&
          wRatio <= 3.0 &&
          overlap >= minH * 0.5 &&
          Math.abs(ref.height - cur.height) <= 4
        ) {
          group.push(item);
          placed = true;
          break;
        }
      }
      if (!placed) rowGroups.push([item]);
    }

    for (const group of rowGroups) {
      if (group.length < 2) continue;
      const anchorItem = [...group].sort(
        (a, b) => Math.abs(a.metrics.asymmetry) - Math.abs(b.metrics.asymmetry),
      )[0];

      for (const cur of group) {
        if (cur.atom.id === anchorItem.atom.id) continue;
        if (asymmetricAtomIds.has(cur.atom.id)) continue;

        const topDelta = round2(cur.metrics.topGap - anchorItem.metrics.topGap);
        const asymDelta = round2(cur.metrics.asymmetry - anchorItem.metrics.asymmetry);
        // When glyph height contributes more than translation to the top gap,
        // require the dense ink center to confirm the shift in the same direction.
        const heightDelta = cur.metrics.inkRect.height - anchorItem.metrics.inkRect.height;
        const center = cur.metrics.inkCentroidOffsetY;
        const refCenter = anchorItem.metrics.inkCentroidOffsetY;
        if (
          Math.abs(heightDelta) > Math.abs(asymDelta) &&
          center !== undefined && refCenter !== undefined &&
          Math.sign(asymDelta) * (center - refCenter) < groupDriftMin
        ) {
          continue;
        }
        const effDelta = Math.abs(topDelta) >= Math.abs(asymDelta) ? topDelta : asymDelta;
        // W4-1: Arabic/Persian word shapes vary significantly in ascender/hamza/descender vertical span
        // across sibling labels at identical CSS padding; require a larger drift floor before flagging.
        const isArabicPair =
          classifyTextDescenders(extractRawText(cur.atom)).hasArabicPersian ||
          classifyTextDescenders(extractRawText(anchorItem.atom)).hasArabicPersian;
        const effGroupDriftMin = isArabicPair ? Math.max(groupDriftMin + 2.1, 3.6) : groupDriftMin;
        if (Math.abs(topDelta) >= effGroupDriftMin && Math.abs(asymDelta) >= effGroupDriftMin * 0.9) {
          findings.push({
            id: `OPT-${findings.length + 1}`,
            rule: 'pill-group-text-padding-drift',
            axis: 'optical',
            severity: Math.abs(effDelta) >= 3 ? 'error' : 'warn',
            subject: cur.atom,
            anchor: anchorItem.atom,
            deltaPx: effDelta,
            crossRegion: false,
            opticalMetrics: cur.metrics,
            message: pickLang(
              lang,
              `同行胶囊内文字上下间距不统一：${cur.atom.label}（上 ${cur.metrics.topGap}${unit} / 下 ${cur.metrics.bottomGap}${unit}）与基准 ${anchorItem.atom.label}（上 ${anchorItem.metrics.topGap}${unit} / 下 ${anchorItem.metrics.bottomGap}${unit}）不一致`,
              `Inconsistent pill vertical text padding in row: ${cur.atom.label} (T:${cur.metrics.topGap}/B:${cur.metrics.bottomGap}${unit}) vs ${anchorItem.atom.label} (T:${anchorItem.metrics.topGap}/B:${anchorItem.metrics.bottomGap}${unit})`,
            ),
          });
        }
      }
    }
  }

  // -------------------------------------------------------------------------
  // Rule 5b: `icon-text-gap-drift` (same region + subKind + iconPosition elements with icons)
  // Exempt right-docked suffix icons inside fields or left-aligned controls (elastic whitespace,
  // not a fixed icon-to-text gap) and cross-platform widely detached trailing icons.
  // -------------------------------------------------------------------------
  const iconGroups = new Map<string, PillOpticalMeasurement[]>();
  for (const m of measurements) {
    if (m.metrics.iconTextGap === undefined) continue;
    if (m.metrics.iconPosition === 'right') {
      if (m.atom.subKind === 'field' || m.atom.isLeftAlignedContent === true) continue;
      if (m.metrics.iconTextGap > Math.max(24, m.metrics.pillRect.height * 0.85)) continue;
    }
    // W3-6: Bucket by semantic/structural peer group container so heterogeneous icon styles
    // (e.g. boxed-icon filter chips vs bare-icon filter chips in adjacent sections) are never mixed.
    const groupScope =
      m.atom.controlGroupId ??
      m.atom.directParentId ??
      (m.atom.ancestorAtomIds.length > 0 ? m.atom.ancestorAtomIds[0] : undefined) ??
      m.atom.regionId;
    const key = `${m.atom.regionId}|${groupScope}|${m.atom.subKind ?? m.atom.kind}|${m.metrics.iconPosition ?? 'left'}|${m.atom.fixedOverlayGroupId ?? ''}`;
    const list = iconGroups.get(key) ?? [];
    list.push(m);
    iconGroups.set(key, list);
  }

  // Compare insets relative to each control, including peers on wrapped lines.
  // A narrower silhouette in a fixed slot increases the raw gap by half the
  // width difference. Keep that reading, but verify the center-to-text span.
  const sharesIconSlot = (a: PillOpticalMeasurement, b: PillOpticalMeasurement): boolean => {
    const x = a.metrics;
    const y = b.metrics;
    if (
      !x.iconRect || !y.iconRect ||
      x.iconRect.width === y.iconRect.width ||
      a.atom.fontSizePx === undefined ||
      a.atom.fontSizePx !== b.atom.fontSizePx ||
      Math.abs(x.pillRect.height - y.pillRect.height) > 1
    ) return false;
    const insetDelta = x.iconPosition === 'left'
      ? x.textLeftInset - y.textLeftInset
      : (x.pillRect.right - x.inkRect.right) - (y.pillRect.right - y.inkRect.right);
    const centerDelta = x.iconPosition === 'left'
      ? (x.iconRect.midX - x.pillRect.left) - (y.iconRect.midX - y.pillRect.left)
      : (x.pillRect.right - x.iconRect.midX) - (y.pillRect.right - y.iconRect.midX);
    const spanDrift = Math.abs(insetDelta - centerDelta);
    return (
      // Asymmetric SVG strokes can move the ink center by one pixel
      // while both labels and the outer icon edges stay fixed.
      (Math.abs(centerDelta) <= 0.5 ||
        (Math.abs(centerDelta) <= 1 && insetDelta === 0 &&
          Math.abs(centerDelta - (x.iconRect.width - y.iconRect.width) / 2) <= 0.25)) &&
      Math.abs(insetDelta) <= 1 &&
      spanDrift <= 1 && spanDrift < iconGapDriftMin
    );
  };

  for (const [, group] of iconGroups) {
    if (group.length < 2) continue;
    const gaps = group.map((m) => m.metrics.iconTextGap!);
    const medGap = round2(median(gaps));

    if (group.length === 2) {
      const [a, b] = group;
      const ga = a.metrics.iconTextGap!;
      const gb = b.metrics.iconTextGap!;
      const diffFromMed = Math.abs(gb - medGap);
      if (diffFromMed >= iconGapDriftMin && diffFromMed <= 16 && !sharesIconSlot(a, b)) {
        const delta = round2(gb - ga);
        findings.push({
          id: `OPT-${findings.length + 1}`,
          rule: 'icon-text-gap-drift',
          axis: 'optical',
          severity: Math.abs(delta) >= 4 ? 'error' : 'warn',
          subject: b.atom,
          anchor: a.atom,
          deltaPx: delta,
          crossRegion: false,
          opticalMetrics: b.metrics,
          message: pickLang(
            lang,
            `同组元素图文间距不统一：${b.atom.label} 图文间距 ${gb}${unit} vs ${a.atom.label} ${ga}${unit}（中位数 ${medGap}${unit}）`,
            `Inconsistent icon-text gap: ${b.atom.label} (${gb}${unit}) vs ${a.atom.label} (${ga}${unit}, median ${medGap}${unit})`,
          ),
        });
      }
      continue;
    }

    const anchorItem = [...group].sort(
      (a, b) => Math.abs(a.metrics.iconTextGap! - medGap) - Math.abs(b.metrics.iconTextGap! - medGap),
    )[0];

    for (const cur of group) {
      if (cur.atom.id === anchorItem.atom.id) continue;
      const curGap = cur.metrics.iconTextGap!;
      const delta = round2(curGap - medGap);
      const absDelta = Math.abs(delta);
      if (absDelta >= iconGapDriftMin && absDelta <= 16 && !sharesIconSlot(anchorItem, cur)) {
        findings.push({
          id: `OPT-${findings.length + 1}`,
          rule: 'icon-text-gap-drift',
          axis: 'optical',
          severity: absDelta >= 4 ? 'error' : 'warn',
          subject: cur.atom,
          anchor: anchorItem.atom,
          deltaPx: delta,
          crossRegion: false,
          opticalMetrics: cur.metrics,
          message: pickLang(
            lang,
            `同组元素图文间距不统一：${cur.atom.label} 图文间距 ${curGap}${unit}，偏离同组中位数 ${medGap}${unit}（${delta > 0 ? `+${delta}` : delta}${unit}）`,
            `Inconsistent icon-text gap: ${cur.atom.label} (${curGap}${unit}) drifts ${delta > 0 ? `+${delta}` : delta}${unit} from median ${medGap}${unit}`,
          ),
        });
      }
    }
  }

  // -------------------------------------------------------------------------
  // Rule 6b: `field-group-text-inset-drift`
  // Vertically stacked fields in the same region whose outer left edges align (<= 2)
  // but whose inner text left insets disagree by [2, 14].
  // -------------------------------------------------------------------------
  const fieldsByRegion = new Map<string, PillOpticalMeasurement[]>();
  for (const m of measurements) {
    if (m.atom.subKind !== 'field') continue;
    // W3-5: Exclude currently focused field (`document.activeElement`, e.g. HTML `autofocus`)
    // so browser/CSS inner focus rings (`box-shadow: inset`) are never misread as shifted text inset.
    if (m.atom.isActiveElement === true) continue;
    // Separate native <select> from text <input> because OS select chrome has different built-in text padding
    const tagFamily = m.atom.controlTag ?? 'field';
    const key = `${m.atom.regionId}|${tagFamily}|${m.atom.fixedOverlayGroupId ?? ''}`;
    const list = fieldsByRegion.get(key) ?? [];
    list.push(m);
    fieldsByRegion.set(key, list);
  }

  for (const [, regionFields] of fieldsByRegion) {
    if (regionFields.length < 2) continue;
    const sorted = [...regionFields].sort(
      (a, b) =>
        a.metrics.pillRect.left - b.metrics.pillRect.left ||
        a.metrics.pillRect.top - b.metrics.pillRect.top,
    );

    const colClusters: PillOpticalMeasurement[][] = [];
    for (const item of sorted) {
      let placed = false;
      for (const cluster of colClusters) {
        const ref = cluster[0];
        if (Math.abs(ref.metrics.pillRect.left - item.metrics.pillRect.left) <= 2) {
          // Ensure vertically stacked (no significant vertical overlap with existing cluster members)
          const overlapsVertically = cluster.some(
            (existing) =>
              Math.min(existing.metrics.pillRect.bottom, item.metrics.pillRect.bottom) -
                Math.max(existing.metrics.pillRect.top, item.metrics.pillRect.top) >
              4,
          );
          if (!overlapsVertically) {
            cluster.push(item);
            placed = true;
            break;
          }
        }
      }
      if (!placed) colClusters.push([item]);
    }

    for (const cluster of colClusters) {
      if (cluster.length < 2) continue;
      cluster.sort((a, b) => a.metrics.pillRect.top - b.metrics.pillRect.top);
      const insets = cluster.map((m) => m.metrics.textLeftInset);
      const medInset = round2(median(insets));

      if (cluster.length === 2) {
        const [a, b] = cluster;
        const ia = a.metrics.textLeftInset;
        const ib = b.metrics.textLeftInset;
        const diffFromMed = Math.abs(ib - medInset);
        const pairDiff = Math.abs(ib - ia);
        if ((diffFromMed >= 2 && diffFromMed <= 14) || (pairDiff >= 2.5 && pairDiff <= 14)) {
          const delta = round2(ib - ia);
          findings.push({
            id: `OPT-${findings.length + 1}`,
            rule: 'field-group-text-inset-drift',
            axis: 'optical',
            severity: Math.abs(delta) >= 4 ? 'error' : 'warn',
            subject: b.atom,
            anchor: a.atom,
            deltaPx: delta,
            crossRegion: false,
            opticalMetrics: b.metrics,
            message: pickLang(
              lang,
              `同列输入框外框对齐但内部文字左缘不齐：${b.atom.label} 文字左内边距 ${ib}${unit} vs ${a.atom.label} ${ia}${unit}（差 ${delta > 0 ? `+${delta}` : delta}${unit}）`,
              `Stacked inputs have misaligned inner text insets: ${b.atom.label} (${ib}${unit}) vs ${a.atom.label} (${ia}${unit}, Δ ${delta > 0 ? `+${delta}` : delta}${unit})`,
            ),
          });
        }
        continue;
      }

      const anchorField = [...cluster].sort(
        (a, b) =>
          Math.abs(a.metrics.textLeftInset - medInset) -
          Math.abs(b.metrics.textLeftInset - medInset),
      )[0];

      for (const cur of cluster) {
        if (cur.atom.id === anchorField.atom.id) continue;
        const curInset = cur.metrics.textLeftInset;
        const delta = round2(curInset - medInset);
        const absDelta = Math.abs(delta);
        if (absDelta >= 2 && absDelta <= 14) {
          findings.push({
            id: `OPT-${findings.length + 1}`,
            rule: 'field-group-text-inset-drift',
            axis: 'optical',
            severity: absDelta >= 4 ? 'error' : 'warn',
            subject: cur.atom,
            anchor: anchorField.atom,
            deltaPx: delta,
            crossRegion: false,
            opticalMetrics: cur.metrics,
            message: pickLang(
              lang,
              `同列输入框外框对齐但内部文字左缘不齐：${cur.atom.label} 文字左内边距 ${curInset}${unit}，偏离同列中位数 ${medInset}${unit}（${delta > 0 ? `+${delta}` : delta}${unit}）`,
              `Stacked inputs have misaligned inner text insets: ${cur.atom.label} (${curInset}${unit}) drifts ${delta > 0 ? `+${delta}` : delta}${unit} from median ${medInset}${unit}`,
            ),
          });
        }
      }
    }
  }

  // -------------------------------------------------------------------------
  // P2: `surface-boundary-invisible`
  // Detects card containers whose fill & border luminance melt into their
  // surrounding background across >= 3 of 4 edges (guarded to explicit cards
  // on non-uniform rendered screenshots to avoid blank-mock false positives).
  // -------------------------------------------------------------------------
  if (checkSurfaceBoundary) {
    const cardCandidates: Array<{ readonly atom: VisualAtom; readonly index: number }> = [];
    for (let i = 0; i < atoms.length; i++) {
      const atom = atoms[i];
      if (!isOpticalCardCandidate(atom)) continue;
      atomFlags[i] |= FLAG_ELIGIBLE;
      if (cardCandidates.length < MAX_SURFACE_CARDS_CHECKED) {
        atomFlags[i] |= FLAG_EVALUABLE;
        cardCandidates.push({ atom, index: i });
      }
    }
    if (cardCandidates.length > 0 && screenshot.width >= 40 && screenshot.height >= 40) {
      // Quick non-uniformity check on screenshot (skip synthetic 1-color blank test PNGs)
      const firstRgb = rgbAt(screenshot, 2, 2);
      let hasRenderedVariance = false;
      for (let sy = 1; sy <= 5 && !hasRenderedVariance; sy++) {
        for (let sx = 1; sx <= 5; sx++) {
          const px = Math.min(screenshot.width - 1, Math.floor((screenshot.width * sx) / 6));
          const py = Math.min(screenshot.height - 1, Math.floor((screenshot.height * sy) / 6));
          if (rgbDist(rgbAt(screenshot, px, py), firstRgb) >= 8) {
            hasRenderedVariance = true;
            break;
          }
        }
      }

      if (hasRenderedVariance) {
        const s = scaleFactor;
        const insetPx = Math.max(2, Math.round(4 * s));
        const outsetPx = Math.max(3, Math.round(5 * s));

        for (let ci = 0; ci < cardCandidates.length; ci++) {
          const { atom: card, index: cardIndex } = cardCandidates[ci];
          const lPx = Math.round(card.rect.left * s);
          const tPx = Math.round(card.rect.top * s);
          const rPx = Math.round(card.rect.right * s);
          const bPx = Math.round(card.rect.bottom * s);
          if (
            lPx < outsetPx + 1 ||
            tPx < outsetPx + 1 ||
            rPx >= screenshot.width - outsetPx - 1 ||
            bPx >= screenshot.height - outsetPx - 1
          ) {
            continue;
          }
          atomFlags[cardIndex] |= FLAG_EVALUATED;

          const bandOutMax = Math.max(2, Math.round(3 * s));
          const bandInMax = Math.max(1, Math.round(1 * s));
          const sampleEdge = (
            edge: 'top' | 'bottom' | 'left' | 'right',
          ): { fillDelta: number; borderDelta: number; fillRgbDelta: number; borderRgbDelta: number } => {
            const fillDeltas: number[] = [];
            const borderDeltas: number[] = [];
            const fillRgbDeltas: number[] = [];
            const borderRgbDeltas: number[] = [];
            for (let k = 1; k <= 5; k++) {
              const frac = 0.2 + (0.6 * k) / 6;
              let ix = 0;
              let iy = 0;
              let bx = 0;
              let by = 0;
              let ox = 0;
              let oy = 0;
              // Unit outward normal (nx, ny) pointing from card edge into surrounding background
              let nx = 0;
              let ny = 0;
              if (edge === 'top') {
                const x = clamp(Math.round(lPx + (rPx - lPx) * frac), 0, screenshot.width - 1);
                ix = x; iy = tPx + insetPx;
                bx = x; by = tPx;
                ox = x; oy = tPx - outsetPx;
                ny = -1;
              } else if (edge === 'bottom') {
                const x = clamp(Math.round(lPx + (rPx - lPx) * frac), 0, screenshot.width - 1);
                ix = x; iy = bPx - insetPx;
                bx = x; by = bPx - 1;
                ox = x; oy = bPx + outsetPx;
                ny = 1;
              } else if (edge === 'left') {
                const y = clamp(Math.round(tPx + (bPx - tPx) * frac), 0, screenshot.height - 1);
                ix = lPx + insetPx; iy = y;
                bx = lPx; by = y;
                ox = lPx - outsetPx; oy = y;
                nx = -1;
              } else {
                const y = clamp(Math.round(tPx + (bPx - tPx) * frac), 0, screenshot.height - 1);
                ix = rPx - insetPx; iy = y;
                bx = rPx - 1; by = y;
                ox = rPx + outsetPx; oy = y;
                nx = 1;
              }
              const rgbIn = rgbAt(screenshot, ix, iy);
              const rgbOut = rgbAt(screenshot, ox, oy);
              const lIn = relativeLuminance(rgbIn[0], rgbIn[1], rgbIn[2]);
              const lOut = relativeLuminance(rgbOut[0], rgbOut[1], rgbOut[2]);
              fillDeltas.push(Math.abs(lIn - lOut));
              fillRgbDeltas.push(rgbDist(rgbIn, rgbOut));

              // Scan a narrow [-1dp .. +3dp] boundary band across the edge to capture both inner
              // borders and outer CSS `ring-1` / soft `box-shadow` elevation boundaries.
              let maxBandLum = 0;
              let maxBandRgb = 0;
              for (let d = -bandInMax; d <= bandOutMax; d++) {
                const px = clamp(bx + nx * d, 0, screenshot.width - 1);
                const py = clamp(by + ny * d, 0, screenshot.height - 1);
                const rgbBand = rgbAt(screenshot, px, py);
                const lBand = relativeLuminance(rgbBand[0], rgbBand[1], rgbBand[2]);
                const lumDiff = Math.max(Math.abs(lBand - lOut), Math.abs(lBand - lIn));
                const rgbDiff = Math.max(rgbDist(rgbBand, rgbOut), rgbDist(rgbBand, rgbIn));
                if (lumDiff > maxBandLum) maxBandLum = lumDiff;
                if (rgbDiff > maxBandRgb) maxBandRgb = rgbDiff;
              }
              borderDeltas.push(maxBandLum);
              borderRgbDeltas.push(maxBandRgb);
            }
            return {
              fillDelta: median(fillDeltas),
              borderDelta: median(borderDeltas),
              fillRgbDelta: median(fillRgbDeltas),
              borderRgbDelta: median(borderRgbDeltas),
            };
          };

          const edges: Array<'top' | 'bottom' | 'left' | 'right'> = ['top', 'bottom', 'left', 'right'];
          let invisibleEdges = 0;
          let maxObservedDelta = 0;
          for (const edge of edges) {
            const { fillDelta, borderDelta, fillRgbDelta, borderRgbDelta } = sampleEdge(edge);
            maxObservedDelta = Math.max(maxObservedDelta, fillDelta, borderDelta);
            // Require BOTH low linear luminance contrast AND low perceptual sRGB distance so dark-mode
            // surfaces with clearly visible borders (e.g. #334155 on #1e293b) are never misclassified.
            if (fillDelta < 0.032 && borderDelta < 0.04 && fillRgbDelta < 18 && borderRgbDelta < 22) {
              invisibleEdges++;
            }
          }

          if (invisibleEdges >= 3) {
            const lumDelta = Math.round(maxObservedDelta * 1000) / 1000;
            findings.push({
              id: `OPT-${findings.length + 1}`,
              rule: 'surface-boundary-invisible',
              axis: 'optical',
              severity: 'warn',
              subject: card,
              anchor: card,
              deltaPx: round2(lumDelta * 100),
              crossRegion: false,
              message: pickLang(
                lang,
                `卡片边界与背景融化难以分辨：${card.label} 边缘内外亮度差仅 ${lumDelta}（${invisibleEdges}/4 边无可见边框或背景对比，建议增加边框、阴影或底色差）`,
                `Card boundary melts into background: ${card.label} luminance delta is only ${lumDelta} across ${invisibleEdges}/4 edges (add border, shadow, or surface contrast)`,
              ),
              spacingMetrics: {
                kind: 'padding',
                measuredPx: lumDelta,
                expectedPx: 0.03,
                highlightRect: card.rect,
                unit,
              },
            });
          }
        }
      }
    }
  }

  let eligible = 0;
  let evaluable = 0;
  let evaluated = 0;
  let insufficientEvidence = 0;
  let skippedTruncated = 0;
  for (let i = 0; i < atomFlags.length; i++) {
    const f = atomFlags[i];
    if ((f & FLAG_ELIGIBLE) === 0) continue;
    eligible++;
    if ((f & FLAG_EVALUATED) !== 0) {
      evaluable++;
      evaluated++;
    } else if ((f & FLAG_EVALUABLE) !== 0) {
      evaluable++;
      insufficientEvidence++;
    } else {
      skippedTruncated++;
    }
  }

  return {
    measurements,
    contrastPassedAtomIds,
    findings,
    execution: {
      eligible,
      evaluable,
      evaluated,
      insufficientEvidence,
      skippedTruncated,
    },
  };
}

/**
 * Pixel-perfect narrow-phase collision verifier (game-engine bitmask analogy).
 *
 * Samples pixels inside an overlapping intersection rectangle (`overlapRect`) against the local
 * surrounding background color to confirm whether real visible ink/border/fill pixels occupy
 * the overlap zone (distinguishing true visual collisions from empty transparent DOM padding boxes).
 */
export function hasVisualOverlapInk(
  screenshot: PixelImage,
  scaleFactor: number,
  overlapRect: BoxRect,
  inkDiffThreshold = 20,
): boolean {
  if (
    !Number.isFinite(scaleFactor) ||
    scaleFactor <= 0 ||
    screenshot.width < 8 ||
    screenshot.height < 8
  ) {
    return true;
  }
  const s = scaleFactor;
  const x0 = clamp(Math.floor(overlapRect.left * s), 0, screenshot.width - 1);
  const y0 = clamp(Math.floor(overlapRect.top * s), 0, screenshot.height - 1);
  const x1 = clamp(Math.ceil(overlapRect.right * s), x0 + 1, screenshot.width);
  const y1 = clamp(Math.ceil(overlapRect.bottom * s), y0 + 1, screenshot.height);
  const w = x1 - x0;
  const h = y1 - y0;
  if (w < 2 || h < 2) return true;

  // Estimate surrounding background from 2px outside the overlap perimeter
  const pad = Math.max(2, Math.round(3 * s));
  const bgSamples: [number, number, number][] = [];
  const ox0 = clamp(x0 - pad, 0, screenshot.width - 1);
  const oy0 = clamp(y0 - pad, 0, screenshot.height - 1);
  const ox1 = clamp(x1 + pad, 0, screenshot.width - 1);
  const oy1 = clamp(y1 + pad, 0, screenshot.height - 1);
  bgSamples.push(rgbAt(screenshot, ox0, oy0));
  bgSamples.push(rgbAt(screenshot, ox1, oy0));
  bgSamples.push(rgbAt(screenshot, ox0, oy1));
  bgSamples.push(rgbAt(screenshot, ox1, oy1));
  bgSamples.push(rgbAt(screenshot, Math.floor((x0 + x1) / 2), oy0));
  bgSamples.push(rgbAt(screenshot, Math.floor((x0 + x1) / 2), oy1));
  const localBg = medianRgb(bgSamples);

  // Full-resolution scan for icon/control ROIs (scaled for high-DPR up to 200x200 physical px)
  // so 1px SVG strokes are never skipped at DPR 1/2/3; bounded stride (~4096 samples) for huge overlaps.
  const area = w * h;
  const fullResLimit = Math.min(40_000, Math.round(16_384 * Math.max(1, scaleFactor * scaleFactor)));
  const stride = area <= fullResLimit ? 1 : Math.max(1, Math.floor(Math.sqrt(area / 4096)));
  let nonBg = 0;
  let total = 0;
  for (let y = y0; y < y1; y += stride) {
    for (let x = x0; x < x1; x += stride) {
      total++;
      if (rgbDist(rgbAt(screenshot, x, y), localBg) >= inkDiffThreshold) {
        nonBg++;
      }
    }
  }
  // Cap the minimum non-bg pixel threshold linearly with DPR so 12px 1px-stroke icons
  // inside larger transparent overlap boxes are never filtered out at DPR 1, 2, or 3.
  const minInkPixels =
    stride === 1
      ? Math.max(4, Math.min(Math.ceil(total * 0.03), Math.ceil(6 * scaleFactor)))
      : Math.max(2, Math.min(Math.ceil(total * 0.03), Math.ceil(6 * scaleFactor)));
  return total === 0 || nonBg >= minInkPixels;
}
