import { clonePixelImage, decodePng, encodePng, type PixelImage } from '../../src/index.js';
import type { InjectionOp, LogicalRectSpec, PreCheckSpec } from './types.js';

export type RgbTriple = readonly [number, number, number];

function clamp255(n: number): number {
  return Math.max(0, Math.min(255, Math.round(n)));
}

function clampCoord(n: number, maxExclusive: number): number {
  return Math.max(0, Math.min(maxExclusive - 1, Math.round(n)));
}

/** Independent IEC 61966-2-1 sRGB channel linearization (zero coupling to src/core/optical). */
export function srgbToLinear(c255: number): number {
  const s = Math.max(0, Math.min(1, c255 / 255));
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

/** Independent WCAG 2.1 relative luminance for an 8-bit sRGB color. */
export function independentRelativeLuminance(rgb: RgbTriple): number {
  return (
    0.2126 * srgbToLinear(rgb[0]) +
    0.7152 * srgbToLinear(rgb[1]) +
    0.0722 * srgbToLinear(rgb[2])
  );
}

/** Independent exact unrounded WCAG 2.1 contrast ratio in [1, 21]. */
export function independentWcagContrast(fg: RgbTriple, bg: RgbTriple): number {
  const l1 = independentRelativeLuminance(fg);
  const l2 = independentRelativeLuminance(bg);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

function rgbDistance(a: RgbTriple, b: RgbTriple): number {
  const dr = a[0] - b[0];
  const dg = a[1] - b[1];
  const db = a[2] - b[2];
  return Math.hypot(dr, dg, db);
}

function readPixelRgb(img: PixelImage, x: number, y: number): RgbTriple {
  const idx = (y * img.width + x) * 4;
  return [img.data[idx]!, img.data[idx + 1]!, img.data[idx + 2]!];
}

function writePixelRgb(img: PixelImage, x: number, y: number, rgb: RgbTriple): void {
  const idx = (y * img.width + x) * 4;
  img.data[idx] = clamp255(rgb[0]);
  img.data[idx + 1] = clamp255(rgb[1]);
  img.data[idx + 2] = clamp255(rgb[2]);
  img.data[idx + 3] = 255;
}

function toPhysicalBox(
  rect: LogicalRectSpec,
  scaleFactor: number,
  width: number,
  height: number,
): { readonly x0: number; readonly y0: number; readonly x1: number; readonly y1: number } {
  const x0 = Math.max(0, Math.floor(rect.x * scaleFactor));
  const y0 = Math.max(0, Math.floor(rect.y * scaleFactor));
  const x1 = Math.min(width, Math.ceil((rect.x + rect.width) * scaleFactor));
  const y1 = Math.min(height, Math.ceil((rect.y + rect.height) * scaleFactor));
  return { x0, y0, x1, y1 };
}

/**
 * Projects a pixel onto the anti-aliased ramp between `bg` and `fromInk`.
 * Returns blend alpha `t in (0.04, 1]` when the pixel lies within `tol` of the ramp.
 */
function estimateRampAlpha(
  px: RgbTriple,
  bg: RgbTriple,
  fromInk: RgbTriple,
  tol: number,
): number | null {
  const vx = fromInk[0] - bg[0];
  const vy = fromInk[1] - bg[1];
  const vz = fromInk[2] - bg[2];
  const lenSq = vx * vx + vy * vy + vz * vz;
  if (lenSq < 1) return null;
  const dx = px[0] - bg[0];
  const dy = px[1] - bg[1];
  const dz = px[2] - bg[2];
  const tRaw = (dx * vx + dy * vy + dz * vz) / lenSq;
  if (tRaw < 0.05 || tRaw > 1.15) return null;
  const t = Math.max(0, Math.min(1, tRaw));
  const projR = bg[0] + vx * t;
  const projG = bg[1] + vy * t;
  const projB = bg[2] + vz * t;
  const perpDist = Math.hypot(px[0] - projR, px[1] - projG, px[2] - projB);
  return perpDist <= tol ? t : null;
}

function sdRoundedBoxLogical(
  px: number,
  py: number,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): number {
  const rad = Math.max(0, Math.min(r, w / 2, h / 2));
  const dx = Math.abs(px - (x + w / 2)) - (w / 2 - rad);
  const dy = Math.abs(py - (y + h / 2)) - (h / 2 - rad);
  return Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) + Math.min(Math.max(dx, dy), 0) - rad;
}

/**
 * Applies a single pixel-level injection op (or its exact algebraic inverse) onto a cloned PNG.
 * Designed as exact bijective maps within target geometry so `inverse(forward(A)) === A`
 * with zero background spillover and <= 1 LSB error (0 LSB for solid glyph/surface pixels).
 */
export function applyPixelInjectionOp(
  pngBuffer: Buffer,
  op: Extract<
    InjectionOp,
    { readonly kind: 'recolor-ink-box' | 'recolor-card-surface' | 'paint-clipped-edge-ink' }
  >,
  scaleFactor: number,
  inverse: boolean,
): Buffer {
  const decoded = clonePixelImage(decodePng(pngBuffer));

  if (op.kind === 'recolor-ink-box') {
    const fromRgb = inverse ? op.toInkRgb : op.fromInkRgb;
    const toRgb = inverse ? op.fromInkRgb : op.toInkRgb;
    const exactTol = op.matchTolerance ?? 0;
    const wallInset = Math.max(2, Math.round(2 * scaleFactor));
    const box = toPhysicalBox(op.boxRect, scaleFactor, decoded.width, decoded.height);
    const x0 = Math.min(box.x1, box.x0 + wallInset);
    const y0 = Math.min(box.y1, box.y0 + wallInset);
    const x1 = Math.max(x0, box.x1 - wallInset);
    const y1 = Math.max(y0, box.y1 - wallInset);
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const px = readPixelRgb(decoded, x, y);
        if (rgbDistance(px, fromRgb) <= exactTol) {
          writePixelRgb(decoded, x, y, toRgb);
        } else if (exactTol > 0) {
          const alpha = estimateRampAlpha(px, op.bgRgb, fromRgb, exactTol);
          if (alpha !== null) {
            const next: RgbTriple = [
              op.bgRgb[0] + (toRgb[0] - op.bgRgb[0]) * alpha,
              op.bgRgb[1] + (toRgb[1] - op.bgRgb[1]) * alpha,
              op.bgRgb[2] + (toRgb[2] - op.bgRgb[2]) * alpha,
            ];
            writePixelRgb(decoded, x, y, next);
          }
        }
      }
    }
    return encodePng(decoded);
  }

  if (op.kind === 'recolor-card-surface') {
    const fromSurf = inverse ? op.toSurfaceRgb : op.fromSurfaceRgb;
    const toSurf = inverse ? op.fromSurfaceRgb : op.toSurfaceRgb;
    const fromBorder = inverse ? op.toBorderRgb : op.fromBorderRgb;
    const toBorder = inverse ? op.fromBorderRgb : op.toBorderRgb;
    const tol = op.matchTolerance ?? 0;
    const box = toPhysicalBox(op.boxRect, scaleFactor, decoded.width, decoded.height);
    const rPx = (op.borderRadiusPx ?? 0) * scaleFactor;
    const rx = op.boxRect.x * scaleFactor;
    const ry = op.boxRect.y * scaleFactor;
    const rw = op.boxRect.width * scaleFactor;
    const rh = op.boxRect.height * scaleFactor;

    for (let y = box.y0; y < box.y1; y++) {
      for (let x = box.x0; x < box.x1; x++) {
        if (rPx > 0 && sdRoundedBoxLogical(x + 0.5, y + 0.5, rx, ry, rw, rh, rPx) > 0.5) {
          continue;
        }
        const px = readPixelRgb(decoded, x, y);
        if (rgbDistance(px, fromSurf) <= tol) {
          writePixelRgb(decoded, x, y, toSurf);
        } else if (fromBorder && toBorder && rgbDistance(px, fromBorder) <= tol) {
          writePixelRgb(decoded, x, y, toBorder);
        }
      }
    }
    return encodePng(decoded);
  }

  // paint-clipped-edge-ink (leaves 1px edge margin so solid wall edge isn't misread as border stroke)
  const thickness = Math.max(2, Math.round((op.thicknessLogical ?? 3) * scaleFactor));
  const edgeGap = Math.max(1, Math.round(1 * scaleFactor));
  const box = toPhysicalBox(op.boxRect, scaleFactor, decoded.width, decoded.height);
  const paintColor = inverse ? op.bgRgb : op.inkRgb;
  const insetY0 = Math.min(box.y1, box.y0 + Math.max(2, Math.floor((box.y1 - box.y0) * 0.3)));
  const insetY1 = Math.max(insetY0 + 1, box.y1 - Math.max(2, Math.floor((box.y1 - box.y0) * 0.3)));
  const insetX0 = Math.min(box.x1, box.x0 + Math.max(2, Math.floor((box.x1 - box.x0) * 0.3)));
  const insetX1 = Math.max(insetX0 + 1, box.x1 - Math.max(2, Math.floor((box.x1 - box.x0) * 0.3)));

  if (op.edge === 'right') {
    const xEnd = Math.max(box.x0, box.x1 - edgeGap);
    for (let y = insetY0; y < insetY1; y++) {
      for (let x = Math.max(box.x0, xEnd - thickness); x < xEnd; x++) {
        writePixelRgb(decoded, x, y, paintColor);
      }
    }
  } else if (op.edge === 'left') {
    const xStart = Math.min(box.x1, box.x0 + edgeGap);
    for (let y = insetY0; y < insetY1; y++) {
      for (let x = xStart; x < Math.min(box.x1, xStart + thickness); x++) {
        writePixelRgb(decoded, x, y, paintColor);
      }
    }
  } else if (op.edge === 'bottom') {
    const yEnd = Math.max(box.y0, box.y1 - edgeGap);
    for (let y = Math.max(box.y0, yEnd - thickness); y < yEnd; y++) {
      for (let x = insetX0; x < insetX1; x++) {
        writePixelRgb(decoded, x, y, paintColor);
      }
    }
  } else {
    const yStart = Math.min(box.y1, box.y0 + edgeGap);
    for (let y = yStart; y < Math.min(box.y1, yStart + thickness); y++) {
      for (let x = insetX0; x < insetX1; x++) {
        writePixelRgb(decoded, x, y, paintColor);
      }
    }
  }
  return encodePng(decoded);
}

/**
 * Independent pixel Pre-Check verifier run BEFORE invoking `ui-caliper`.
 */
export function runPixelPreCheck(
  pngBuffer: Buffer | undefined,
  check: Extract<
    PreCheckSpec,
    { readonly kind: 'contrast-ratio-range' | 'clipped-edge-ink' | 'surface-luminance-delta-max' }
  >,
  scaleFactor: number,
): { readonly ok: boolean; readonly detail: string } {
  if (!pngBuffer) {
    return { ok: false, detail: `Pixel pre-check ${check.kind} requires a screenshot PNG` };
  }
  const img = decodePng(pngBuffer);
  const box = toPhysicalBox(check.boxRect, scaleFactor, img.width, img.height);

  if (check.kind === 'contrast-ratio-range') {
    const padX = Math.max(1, Math.floor((box.x1 - box.x0) * 0.1));
    const padY = Math.max(1, Math.floor((box.y1 - box.y0) * 0.15));
    let maxDist = 0;
    let peakRgb: RgbTriple | null = null;
    let inkCount = 0;
    for (let y = box.y0 + padY; y < box.y1 - padY; y++) {
      for (let x = box.x0 + padX; x < box.x1 - padX; x++) {
        const px = readPixelRgb(img, x, y);
        const d = rgbDistance(px, check.bgRgb);
        if (d >= 10) {
          inkCount++;
          if (d > maxDist) {
            maxDist = d;
            peakRgb = px;
          }
        }
      }
    }
    if (!peakRgb || inkCount < 4) {
      return {
        ok: false,
        detail: `No distinct ink pixels found inside box (inkCount=${inkCount})`,
      };
    }
    const ratio = independentWcagContrast(peakRgb, check.bgRgb);
    const ok = ratio >= check.minRatio && ratio <= check.maxRatio;
    return {
      ok,
      detail: `Independent WCAG contrast=${ratio.toFixed(3)}:1 (expected [${check.minRatio}, ${check.maxRatio}], peakRgb=[${peakRgb.join(',')}], inkPixels=${inkCount})`,
    };
  }

  if (check.kind === 'clipped-edge-ink') {
    const strip = Math.max(3, Math.round(4 * scaleFactor));
    const wallInset = Math.max(2, Math.round(2 * scaleFactor));
    let inkCount = 0;
    const xStart = check.edge === 'right' ? Math.max(box.x0, box.x1 - wallInset - strip) : box.x0 + wallInset;
    const xEnd = check.edge === 'left' ? Math.min(box.x1, box.x0 + wallInset + strip) : box.x1 - wallInset;
    const yStart = check.edge === 'bottom' ? Math.max(box.y0, box.y1 - wallInset - strip) : box.y0 + wallInset;
    const yEnd = check.edge === 'top' ? Math.min(box.y1, box.y0 + wallInset + strip) : box.y1 - wallInset;
    for (let y = yStart; y < yEnd; y++) {
      for (let x = xStart; x < xEnd; x++) {
        if (rgbDistance(readPixelRgb(img, x, y), check.bgRgb) >= 24) {
          inkCount++;
        }
      }
    }
    return {
      ok: inkCount >= check.minInkPixels,
      detail: `Clipped edge (${check.edge}) non-bg ink pixels=${inkCount} (min=${check.minInkPixels})`,
    };
  }

  // surface-luminance-delta-max
  const inset = Math.max(2, Math.round(4 * scaleFactor));
  const outset = Math.max(3, Math.round(5 * scaleFactor));
  const midX = clampCoord((box.x0 + box.x1) / 2, img.width);
  const midY = clampCoord((box.y0 + box.y1) / 2, img.height);
  const pairs: readonly [RgbTriple, RgbTriple][] = [
    [
      readPixelRgb(img, midX, clampCoord(box.y0 + inset, img.height)),
      readPixelRgb(img, midX, clampCoord(box.y0 - outset, img.height)),
    ],
    [
      readPixelRgb(img, midX, clampCoord(box.y1 - inset, img.height)),
      readPixelRgb(img, midX, clampCoord(box.y1 + outset, img.height)),
    ],
    [
      readPixelRgb(img, clampCoord(box.x0 + inset, img.width), midY),
      readPixelRgb(img, clampCoord(box.x0 - outset, img.width), midY),
    ],
    [
      readPixelRgb(img, clampCoord(box.x1 - inset, img.width), midY),
      readPixelRgb(img, clampCoord(box.x1 + outset, img.width), midY),
    ],
  ];
  const deltas = pairs.map(([inRgb, outRgb]) =>
    Math.abs(independentRelativeLuminance(inRgb) - independentRelativeLuminance(outRgb)),
  );
  const maxDelta = Math.max(...deltas);
  return {
    ok: maxDelta <= check.maxLuminanceDelta,
    detail: `Independent card surface max luminance delta=${maxDelta.toFixed(4)} (max=${check.maxLuminanceDelta})`,
  };
}
