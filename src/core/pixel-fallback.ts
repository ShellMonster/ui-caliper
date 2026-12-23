import { clamp, round2 } from './geometry.js';
import type { PixelImage } from './png-codec.js';
import type { BoxRect } from './types/bounds.js';

export type DominantSurfaceKind = 'canvas' | 'webgl' | 'video' | 'raster' | 'blank';

export interface EdgeInkClipEvidence {
  readonly edge: 'top' | 'right' | 'bottom' | 'left';
  readonly highGradientRatio: number;
  readonly sampledPixels: number;
}

export interface PixelFallbackEvidence {
  readonly dominantSurface: DominantSurfaceKind;
  readonly nonUniformInkRatio: number;
  readonly estimatedContentBounds?: BoxRect;
  readonly edgeInkClips: readonly EdgeInkClipEvidence[];
  readonly dominantRgb: readonly [number, number, number];
  readonly sampledPixels: number;
}

export interface PixelFallbackHints {
  readonly hasCanvas?: boolean;
  readonly hasWebgl?: boolean;
  readonly hasVideo?: boolean;
  readonly scaleFactor?: number;
}

export interface ChartPlotPixelInspection {
  readonly validCount: number;
  readonly uniformCount: number;
  readonly uniformRatio: number;
  readonly dominantRgb: readonly [number, number, number];
  readonly hasCredibleDataInk: boolean;
  readonly maxComponentPixels: number;
  readonly maxComponentSpanPx: number;
  readonly truncated: boolean;
}

export const MAX_FALLBACK_SAMPLES = 4096;
const MAX_CHART_ROI_PIXELS = 400_000;
const CHANNEL_TOLERANCE = 14;
const DATA_INK_COLOR_DIST = 26;
const STRONG_SINGLE_DOT_DIST = 48;

function pixelLuma(r: number, g: number, b: number): number {
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function colorDistMaxChannel(
  r1: number,
  g1: number,
  b1: number,
  r2: number,
  g2: number,
  b2: number,
): number {
  return Math.max(Math.abs(r1 - r2), Math.abs(g1 - g2), Math.abs(b1 - b2));
}

function estimateDominantRgb(
  image: PixelImage,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  stepX: number,
  stepY: number,
): [number, number, number] {
  const buckets = new Uint32Array(32768);
  const sumR = new Map<number, number>();
  const sumG = new Map<number, number>();
  const sumB = new Map<number, number>();
  let bestKey = 0;
  let bestCount = 0;

  const { width, data } = image;
  for (let y = y0; y < y1; y += stepY) {
    const rowOff = y * width * 4;
    for (let x = x0; x < x1; x += stepX) {
      const idx = rowOff + x * 4;
      const a = data[idx + 3];
      if (a < 200) continue;
      const r = data[idx];
      const g = data[idx + 1];
      const b = data[idx + 2];
      const key = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
      const next = buckets[key] + 1;
      buckets[key] = next;
      sumR.set(key, (sumR.get(key) ?? 0) + r);
      sumG.set(key, (sumG.get(key) ?? 0) + g);
      sumB.set(key, (sumB.get(key) ?? 0) + b);
      if (next > bestCount) {
        bestCount = next;
        bestKey = key;
      }
    }
  }

  if (bestCount === 0) return [255, 255, 255];
  return [
    Math.round((sumR.get(bestKey) ?? 0) / bestCount),
    Math.round((sumG.get(bestKey) ?? 0) / bestCount),
    Math.round((sumB.get(bestKey) ?? 0) / bestCount),
  ];
}

function computeSobelGradientAt(image: PixelImage, x: number, y: number): number {
  const { width, height, data } = image;
  const cx = clamp(x, 1, width - 2);
  const cy = clamp(y, 1, height - 2);
  const lum = (px: number, py: number): number => {
    const i = (py * width + px) * 4;
    return pixelLuma(data[i], data[i + 1], data[i + 2]);
  };
  const tl = lum(cx - 1, cy - 1);
  const tc = lum(cx, cy - 1);
  const tr = lum(cx + 1, cy - 1);
  const ml = lum(cx - 1, cy);
  const mr = lum(cx + 1, cy);
  const bl = lum(cx - 1, cy + 1);
  const bc = lum(cx, cy + 1);
  const br = lum(cx + 1, cy + 1);

  const gx = -tl - 2 * ml - bl + tr + 2 * mr + br;
  const gy = -tl - 2 * tc - tr + bl + 2 * bc + br;
  return Math.hypot(gx, gy);
}

/**
 * Pure TS zero-dep 0-DOM pixel fallback analyzer.
 * Strictly guarantees `sampledPixels <= MAX_FALLBACK_SAMPLES` (4,096) for EVERY image dimension
 * (including `255×255`), and NEVER fabricates `VisualAtom`, L0 findings, or `gridScore`.
 */
export function analyzePixelFallback(
  image: PixelImage,
  hints: PixelFallbackHints = {},
): PixelFallbackEvidence {
  const { width, height, data } = image;
  const scale = hints.scaleFactor && hints.scaleFactor > 0 ? hints.scaleFactor : 1;

  // Choose integer strides with `Math.ceil` so `ceil(width/stepX) * ceil(height/stepY) <= 4096` ALWAYS!
  const aspect = width / Math.max(1, height);
  const targetCols = Math.max(1, Math.min(width, Math.floor(Math.sqrt(MAX_FALLBACK_SAMPLES * aspect))));
  const targetRows = Math.max(1, Math.min(height, Math.floor(MAX_FALLBACK_SAMPLES / targetCols)));
  let stepX = Math.max(1, Math.ceil(width / targetCols));
  let stepY = Math.max(1, Math.ceil(height / targetRows));
  while (Math.ceil(width / stepX) * Math.ceil(height / stepY) > MAX_FALLBACK_SAMPLES) {
    if (width / stepX >= height / stepY) stepX++;
    else stepY++;
  }

  const dominantRgb = estimateDominantRgb(image, 0, 0, width, height, stepX, stepY);

  let sampledPixels = 0;
  let nonUniformCount = 0;
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;

  const startX = Math.floor(stepX / 2);
  const startY = Math.floor(stepY / 2);

  for (let y = startY; y < height && sampledPixels < MAX_FALLBACK_SAMPLES; y += stepY) {
    for (let x = startX; x < width && sampledPixels < MAX_FALLBACK_SAMPLES; x += stepX) {
      sampledPixels++;
      const i = (y * width + x) * 4;
      const dist = colorDistMaxChannel(
        data[i],
        data[i + 1],
        data[i + 2],
        dominantRgb[0],
        dominantRgb[1],
        dominantRgb[2],
      );
      if (dist > CHANNEL_TOLERANCE) {
        nonUniformCount++;
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
      }
    }
  }

  const nonUniformInkRatio = sampledPixels > 0 ? round2(nonUniformCount / sampledPixels) : 0;

  let estimatedContentBounds: BoxRect | undefined;
  if (nonUniformCount >= 4 && maxX > minX && maxY > minY) {
    const l = round2(minX / scale);
    const t = round2(minY / scale);
    const r = round2((maxX + 1) / scale);
    const b = round2((maxY + 1) / scale);
    const w = round2(r - l);
    const h = round2(b - t);
    estimatedContentBounds = {
      left: l,
      top: t,
      right: r,
      bottom: b,
      width: w,
      height: h,
      midX: round2(l + w / 2),
      midY: round2(t + h / 2),
    };
  }

  // Sobel edge ink clip evidence along the 4 viewport borders (2px inset).
  const edgeInkClips: EdgeInkClipEvidence[] = [];
  if (width >= 6 && height >= 6) {
    const edges: Array<{
      edge: 'top' | 'right' | 'bottom' | 'left';
      count: number;
      high: number;
    }> = [
      { edge: 'top', count: 0, high: 0 },
      { edge: 'right', count: 0, high: 0 },
      { edge: 'bottom', count: 0, high: 0 },
      { edge: 'left', count: 0, high: 0 },
    ];
    const edgeStepX = Math.max(1, Math.ceil(width / 64));
    const edgeStepY = Math.max(1, Math.ceil(height / 64));

    const isClippedBorderPixel = (px: number, py: number): boolean => {
      if (computeSobelGradientAt(image, px, py) >= 60) return true;
      const idx = (py * width + px) * 4;
      return (
        colorDistMaxChannel(
          data[idx],
          data[idx + 1],
          data[idx + 2],
          dominantRgb[0],
          dominantRgb[1],
          dominantRgb[2],
        ) > DATA_INK_COLOR_DIST
      );
    };

    for (let x = 2; x < width - 2; x += edgeStepX) {
      edges[0].count++;
      if (isClippedBorderPixel(x, 2)) edges[0].high++;
      edges[2].count++;
      if (isClippedBorderPixel(x, height - 3)) edges[2].high++;
    }
    for (let y = 2; y < height - 2; y += edgeStepY) {
      edges[3].count++;
      if (isClippedBorderPixel(2, y)) edges[3].high++;
      edges[1].count++;
      if (isClippedBorderPixel(width - 3, y)) edges[1].high++;
    }

    for (const e of edges) {
      if (e.count > 0) {
        const ratio = round2(e.high / e.count);
        if (ratio >= 0.08) {
          edgeInkClips.push({
            edge: e.edge,
            highGradientRatio: ratio,
            sampledPixels: e.count,
          });
        }
      }
    }
  }

  let dominantSurface: DominantSurfaceKind;
  if (nonUniformInkRatio < 0.005) {
    dominantSurface = 'blank';
  } else if (hints.hasWebgl) {
    dominantSurface = 'webgl';
  } else if (hints.hasCanvas) {
    dominantSurface = 'canvas';
  } else if (hints.hasVideo) {
    dominantSurface = 'video';
  } else {
    dominantSurface = 'raster';
  }

  return {
    dominantSurface,
    nonUniformInkRatio,
    ...(estimatedContentBounds ? { estimatedContentBounds } : {}),
    edgeInkClips,
    dominantRgb,
    sampledPixels,
  };
}

/**
 * Bounded full-pixel ROI inspection for `empty-chart-canvas`.
 * - Inspects every pixel when `roiW * roiH <= MAX_CHART_ROI_PIXELS` (400,000 pixels).
 * - If the ROI exceeds budget, returns `truncated: true` so the rule withdraws/skips
 *   rather than risking skipping a 1px data line between strides!
 * - Honors single 1px high-contrast data dots (`dist >= 48`) as well as multi-pixel dots/lines.
 */
export function inspectChartPlotPixels(
  image: PixelImage,
  plotRect: BoxRect,
  excludeRects: readonly BoxRect[],
  scaleFactor = 1,
): ChartPlotPixelInspection {
  const scale = scaleFactor > 0 && Number.isFinite(scaleFactor) ? scaleFactor : 1;
  // Align ROI with Chromium/Blink subpixel box snapping (`[round(start), round(end))`),
  // so 1px CSS borders at fractional offsets (e.g. top: 200.25px) do not bleed into the
  // inset content box while y=0/y=1 canvas data rows remain inside the snapped bounds.
  const x0 = clamp(Math.round(plotRect.left * scale), 0, image.width);
  const y0 = clamp(Math.round(plotRect.top * scale), 0, image.height);
  const x1 = clamp(Math.round(plotRect.right * scale), x0, image.width);
  const y1 = clamp(Math.round(plotRect.bottom * scale), y0, image.height);

  const roiW = x1 - x0;
  const roiH = y1 - y0;
  if (roiW <= 0 || roiH <= 0) {
    return {
      validCount: 0,
      uniformCount: 0,
      uniformRatio: 0,
      dominantRgb: [255, 255, 255],
      hasCredibleDataInk: false,
      maxComponentPixels: 0,
      maxComponentSpanPx: 0,
      truncated: false,
    };
  }

  const exclBoxes = excludeRects.map((r) => ({
    x0: clamp(Math.floor(r.left * scale) - x0, 0, roiW),
    y0: clamp(Math.floor(r.top * scale) - y0, 0, roiH),
    x1: clamp(Math.ceil(r.right * scale) - x0, 0, roiW),
    y1: clamp(Math.ceil(r.bottom * scale) - y0, 0, roiH),
  }));

  const isExcluded = (lx: number, ly: number): boolean => {
    for (let i = 0; i < exclBoxes.length; i++) {
      const b = exclBoxes[i];
      if (lx >= b.x0 && lx < b.x1 && ly >= b.y0 && ly < b.y1) return true;
    }
    return false;
  };

  const preStep = Math.max(1, Math.ceil(Math.sqrt((roiW * roiH) / 2048)));
  const dominantRgb = estimateDominantRgb(image, x0, y0, x1, y1, preStep, preStep);

  const totalRoi = roiW * roiH;
  const step = totalRoi > MAX_CHART_ROI_PIXELS ? Math.ceil(Math.sqrt(totalRoi / MAX_CHART_ROI_PIXELS)) : 1;
  const truncated = step > 1;
  const gridW = Math.ceil(roiW / step);
  const gridH = Math.ceil(roiH / step);
  const inkMask = new Uint8Array(gridW * gridH);
  const nonUniformMask = !truncated ? new Uint8Array(gridW * gridH) : null;
  const validMask = !truncated ? new Uint8Array(gridW * gridH) : null;

  let validCount = 0;
  let uniformCount = 0;
  let strongInkPixels = 0;
  const { width, data } = image;

  for (let gy = 0; gy < gridH; gy++) {
    const ly = gy * step;
    const py = y0 + ly;
    const rowOff = py * width * 4;
    for (let gx = 0; gx < gridW; gx++) {
      const lx = gx * step;
      if (isExcluded(lx, ly)) continue;
      validCount++;
      const cellIdx = gy * gridW + gx;
      if (validMask) validMask[cellIdx] = 1;
      const idx = rowOff + (x0 + lx) * 4;
      const dist = colorDistMaxChannel(
        data[idx],
        data[idx + 1],
        data[idx + 2],
        dominantRgb[0],
        dominantRgb[1],
        dominantRgb[2],
      );
      if (dist <= CHANNEL_TOLERANCE) {
        uniformCount++;
      } else {
        if (nonUniformMask) nonUniformMask[cellIdx] = 1;
        if (dist >= DATA_INK_COLOR_DIST) {
          inkMask[cellIdx] = 1;
        }
        if (dist >= STRONG_SINGLE_DOT_DIST) {
          strongInkPixels++;
        }
      }
    }
  }

  // Geometric snapped 4-sided outer border frame detection (DPR-1 and DPR-2 aware):
  // 1) Locate snapped outer border edges within `[0..maxSnap]` physical px inward from each ROI
  //    boundary (handling subpixel rounding like `top: 200.25px` at DPR 1 & DPR 2), requiring every
  //    pixel strictly OUTSIDE the snapped rectangle to be uniform background (0 data ink).
  // 2) Require all 4 sides of `[leftEdge..rightEdge] x [topEdge..bottomEdge]` to have >= 85%
  //    non-uniform border coverage.
  // 3) Estimate the core border RGB `B` from the strongest uniform border line near each side.
  //    An inward physical ring (up to `maxPeel = Math.max(1, Math.ceil(scale)) + 1` px from the
  //    outer edge, covering 1 CSS px border + bilinear/subpixel AA fringe at DPR 2) may be peeled
  //    ONLY if >= 85% of the line is non-uniform AND EVERY non-uniform pixel on that line lies on
  //    the linear blend segment `BG -> B` (perpendicular RGB distance <= 28). A single 1x1 red dot
  //    or red line at `y = 1` sits far off `BG -> B` and immediately stops peeling so it is NEVER
  //    erased!
  // 4) Inspect strictly inside `[inLeft..inRight] x [inTop..inBottom]` for data ink.
  if (!truncated && nonUniformMask && validMask && roiW >= 16 && roiH >= 16 && uniformCount < validCount) {
    const [bgR, bgG, bgB] = dominantRgb;

    const onBlendSegment = (
      pr: number,
      pg: number,
      pb: number,
      br: number,
      bg: number,
      bb: number,
    ): boolean => {
      const dr = br - bgR;
      const dg = bg - bgG;
      const db = bb - bgB;
      const lenSq = dr * dr + dg * dg + db * db;
      if (lenSq < 1) return colorDistMaxChannel(pr, pg, pb, br, bg, bb) <= 28;
      const t = clamp(((pr - bgR) * dr + (pg - bgG) * dg + (pb - bgB) * db) / lenSq, 0, 1.15);
      const projR = bgR + t * dr;
      const projG = bgG + t * dg;
      const projB = bgB + t * db;
      return Math.max(Math.abs(pr - projR), Math.abs(pg - projG), Math.abs(pb - projB)) <= 28;
    };

    const rowCoreColor = (ly: number, lxStart: number, lxEnd: number): [number, number, number] | null => {
      const span = lxEnd - lxStart + 1;
      if (span < 8) return null;
      const rowBase = ly * roiW;
      let sumR = 0;
      let sumG = 0;
      let sumB = 0;
      let hits = 0;
      for (let lx = lxStart; lx <= lxEnd; lx++) {
        if (nonUniformMask[rowBase + lx] === 1) {
          const idx = ((y0 + ly) * width + (x0 + lx)) * 4;
          sumR += data[idx];
          sumG += data[idx + 1];
          sumB += data[idx + 2];
          hits++;
        }
      }
      if (hits < span * 0.85) return null;
      return [Math.round(sumR / hits), Math.round(sumG / hits), Math.round(sumB / hits)];
    };

    const colCoreColor = (lx: number, lyStart: number, lyEnd: number): [number, number, number] | null => {
      const span = lyEnd - lyStart + 1;
      if (span < 8) return null;
      let sumR = 0;
      let sumG = 0;
      let sumB = 0;
      let hits = 0;
      for (let ly = lyStart; ly <= lyEnd; ly++) {
        if (nonUniformMask[ly * roiW + lx] === 1) {
          const idx = ((y0 + ly) * width + (x0 + lx)) * 4;
          sumR += data[idx];
          sumG += data[idx + 1];
          sumB += data[idx + 2];
          hits++;
        }
      }
      if (hits < span * 0.85) return null;
      return [Math.round(sumR / hits), Math.round(sumG / hits), Math.round(sumB / hits)];
    };

    const isHorizontalBorderRow = (
      ly: number,
      lxStart: number,
      lxEnd: number,
      borderRgb?: readonly [number, number, number],
    ): boolean => {
      const span = lxEnd - lxStart + 1;
      if (span < 8) return false;
      const rowBase = ly * roiW;
      let hits = 0;
      for (let lx = lxStart; lx <= lxEnd; lx++) {
        if (nonUniformMask[rowBase + lx] === 1) {
          if (borderRgb) {
            const idx = ((y0 + ly) * width + (x0 + lx)) * 4;
            if (!onBlendSegment(data[idx], data[idx + 1], data[idx + 2], borderRgb[0], borderRgb[1], borderRgb[2])) {
              return false;
            }
          }
          hits++;
        }
      }
      return hits >= span * 0.85;
    };

    const isVerticalBorderCol = (
      lx: number,
      lyStart: number,
      lyEnd: number,
      borderRgb?: readonly [number, number, number],
    ): boolean => {
      const span = lyEnd - lyStart + 1;
      if (span < 8) return false;
      let hits = 0;
      for (let ly = lyStart; ly <= lyEnd; ly++) {
        if (nonUniformMask[ly * roiW + lx] === 1) {
          if (borderRgb) {
            const idx = ((y0 + ly) * width + (x0 + lx)) * 4;
            if (!onBlendSegment(data[idx], data[idx + 1], data[idx + 2], borderRgb[0], borderRgb[1], borderRgb[2])) {
              return false;
            }
          }
          hits++;
        }
      }
      return hits >= span * 0.85;
    };

    const maxSnap = Math.max(1, Math.ceil(scale));
    const cornerGuard = maxSnap + 2;

    const rowHasNoInk = (ly: number): boolean => {
      const rowBase = ly * roiW;
      const startX = roiW > cornerGuard * 2 + 8 ? cornerGuard : 0;
      const endX = roiW > cornerGuard * 2 + 8 ? roiW - 1 - cornerGuard : roiW - 1;
      for (let lx = startX; lx <= endX; lx++) {
        if (validMask[rowBase + lx] === 1 && inkMask[rowBase + lx] === 1) return false;
      }
      return true;
    };

    const colHasNoInk = (lx: number): boolean => {
      const startY = roiH > cornerGuard * 2 + 8 ? cornerGuard : 0;
      const endY = roiH > cornerGuard * 2 + 8 ? roiH - 1 - cornerGuard : roiH - 1;
      for (let ly = startY; ly <= endY; ly++) {
        const ci = ly * roiW + lx;
        if (validMask[ci] === 1 && inkMask[ci] === 1) return false;
      }
      return true;
    };

    let topEdge = -1;
    for (let d = 0; d <= maxSnap && d < roiH / 4; d++) {
      if (isHorizontalBorderRow(d, 0, roiW - 1)) {
        topEdge = d;
        break;
      }
      if (!rowHasNoInk(d)) break;
    }

    let bottomEdge = -1;
    for (let d = 0; d <= maxSnap && d < roiH / 4; d++) {
      const ly = roiH - 1 - d;
      if (isHorizontalBorderRow(ly, 0, roiW - 1)) {
        bottomEdge = ly;
        break;
      }
      if (!rowHasNoInk(ly)) break;
    }

    let leftEdge = -1;
    let rightEdge = -1;
    if (topEdge !== -1 && bottomEdge !== -1 && bottomEdge - topEdge >= 12) {
      for (let d = 0; d <= maxSnap && d < roiW / 4; d++) {
        if (isVerticalBorderCol(d, topEdge, bottomEdge)) {
          leftEdge = d;
          break;
        }
        if (!colHasNoInk(d)) break;
      }
      for (let d = 0; d <= maxSnap && d < roiW / 4; d++) {
        const lx = roiW - 1 - d;
        if (isVerticalBorderCol(lx, topEdge, bottomEdge)) {
          rightEdge = lx;
          break;
        }
        if (!colHasNoInk(lx)) break;
      }
    }

    const snappedClosed =
      topEdge !== -1 &&
      bottomEdge !== -1 &&
      leftEdge !== -1 &&
      rightEdge !== -1 &&
      rightEdge - leftEdge >= 12 &&
      bottomEdge - topEdge >= 12 &&
      isHorizontalBorderRow(topEdge, leftEdge, rightEdge) &&
      isHorizontalBorderRow(bottomEdge, leftEdge, rightEdge) &&
      isVerticalBorderCol(leftEdge, topEdge, bottomEdge) &&
      isVerticalBorderCol(rightEdge, topEdge, bottomEdge);

    const inspectCleanInterior = (
      inTop: number,
      inBottom: number,
      inLeft: number,
      inRight: number,
    ): ChartPlotPixelInspection | null => {
      let interiorValid = 0;
      let interiorUniform = 0;
      for (let ly = inTop; ly <= inBottom; ly++) {
        const rowBase = ly * roiW;
        for (let lx = inLeft; lx <= inRight; lx++) {
          const ci = rowBase + lx;
          if (validMask[ci] === 0) continue;
          interiorValid++;
          if (nonUniformMask[ci] === 0) interiorUniform++;
          else if (inkMask[ci] === 1) return null;
        }
      }
      if (interiorValid >= 100 && interiorUniform > 0.99 * interiorValid) {
        return {
          validCount: interiorValid,
          uniformCount: interiorUniform,
          uniformRatio: interiorUniform / interiorValid,
          dominantRgb,
          hasCredibleDataInk: false,
          maxComponentPixels: 0,
          maxComponentSpanPx: 0,
          truncated: false,
        };
      }
      return null;
    };

    if (snappedClosed) {
      const pickStrongestColor = (candidates: Array<[number, number, number] | null>) => {
        let best: [number, number, number] | null = null;
        let bestDist = -1;
        for (const c of candidates) {
          if (!c) continue;
          const d = colorDistMaxChannel(c[0], c[1], c[2], bgR, bgG, bgB);
          if (d > bestDist) { bestDist = d; best = c; }
        }
        return best;
      };
      const maxExtra = Math.max(1, Math.ceil(scale)) + 1;
      const topBorderRgb = pickStrongestColor(Array.from({ length: Math.min(maxExtra + 1, bottomEdge - topEdge - 4) }, (_, k) => rowCoreColor(topEdge + k, leftEdge, rightEdge)));
      const bottomBorderRgb = pickStrongestColor(Array.from({ length: Math.min(maxExtra + 1, bottomEdge - topEdge - 4) }, (_, k) => rowCoreColor(bottomEdge - k, leftEdge, rightEdge)));
      const leftBorderRgb = pickStrongestColor(Array.from({ length: Math.min(maxExtra + 1, rightEdge - leftEdge - 4) }, (_, k) => colCoreColor(leftEdge + k, topEdge, bottomEdge)));
      const rightBorderRgb = pickStrongestColor(Array.from({ length: Math.min(maxExtra + 1, rightEdge - leftEdge - 4) }, (_, k) => colCoreColor(rightEdge - k, topEdge, bottomEdge)));
      const frameBorderRgb = pickStrongestColor([topBorderRgb, bottomBorderRgb, leftBorderRgb, rightBorderRgb]);
      const effTopRgb = frameBorderRgb ?? topBorderRgb;
      const effBottomRgb = frameBorderRgb ?? bottomBorderRgb;
      const effLeftRgb = frameBorderRgb ?? leftBorderRgb;
      const effRightRgb = frameBorderRgb ?? rightBorderRgb;

      const outerEdgesClean =
        effTopRgb !== null &&
        effBottomRgb !== null &&
        effLeftRgb !== null &&
        effRightRgb !== null &&
        isHorizontalBorderRow(topEdge, leftEdge, rightEdge, effTopRgb) &&
        isHorizontalBorderRow(bottomEdge, leftEdge, rightEdge, effBottomRgb) &&
        isVerticalBorderCol(leftEdge, topEdge, bottomEdge, effLeftRgb) &&
        isVerticalBorderCol(rightEdge, topEdge, bottomEdge, effRightRgb);

      if (outerEdgesClean) {
        let inTop = topEdge + 1;
        let inBottom = bottomEdge - 1;
        let inLeft = leftEdge + 1;
        let inRight = rightEdge - 1;
        while (inTop - topEdge <= maxExtra && inTop < inBottom - 4 && isHorizontalBorderRow(inTop, inLeft, inRight, effTopRgb)) inTop++;
        while (bottomEdge - inBottom <= maxExtra && inTop < inBottom - 4 && isHorizontalBorderRow(inBottom, inLeft, inRight, effBottomRgb)) inBottom--;
        while (inLeft - leftEdge <= maxExtra && inLeft < inRight - 4 && isVerticalBorderCol(inLeft, inTop, inBottom, effLeftRgb)) inLeft++;
        while (rightEdge - inRight <= maxExtra && inLeft < inRight - 4 && isVerticalBorderCol(inRight, inTop, inBottom, effRightRgb)) inRight--;
        const cleanRes = inspectCleanInterior(inTop, inBottom, inLeft, inRight);
        if (cleanRes) return cleanRes;
      }
    } else {
      // Peel subpixel CSS border bleed (e.g. `border: 1px solid` at `top: 200.25px` at DPR 2) ONLY
      // when the outer ROI row/col color continues across >= 95% of the adjacent pixel OUTSIDE the ROI.
      const matchesOutsideRow = (outY: number, rgb: readonly [number, number, number]): boolean => {
        if (outY < 0 || outY >= image.height) return false;
        let hits = 0;
        for (let lx = 0; lx < roiW; lx++) {
          const i = (outY * width + (x0 + lx)) * 4;
          if (colorDistMaxChannel(data[i], data[i + 1], data[i + 2], rgb[0], rgb[1], rgb[2]) <= 24) hits++;
        }
        return hits >= roiW * 0.95;
      };
      const matchesOutsideCol = (outX: number, rgb: readonly [number, number, number]): boolean => {
        if (outX < 0 || outX >= width) return false;
        let hits = 0;
        for (let ly = 0; ly < roiH; ly++) {
          const i = ((y0 + ly) * width + outX) * 4;
          if (colorDistMaxChannel(data[i], data[i + 1], data[i + 2], rgb[0], rgb[1], rgb[2]) <= 24) hits++;
        }
        return hits >= roiH * 0.95;
      };
      let inTop = 0;
      let inBottom = roiH - 1;
      let inLeft = 0;
      let inRight = roiW - 1;
      const topRgb = rowCoreColor(0, 0, roiW - 1);
      if (topRgb && matchesOutsideRow(y0 - 1, topRgb)) {
        while (inTop < maxSnap && inTop < inBottom - 4 && isHorizontalBorderRow(inTop, inLeft, inRight, topRgb)) inTop++;
      }
      const botRgb = rowCoreColor(roiH - 1, 0, roiW - 1);
      if (botRgb && matchesOutsideRow(y1, botRgb)) {
        while (roiH - 1 - inBottom < maxSnap && inTop < inBottom - 4 && isHorizontalBorderRow(inBottom, inLeft, inRight, botRgb)) inBottom--;
      }
      const leftRgb = colCoreColor(0, inTop, inBottom);
      if (leftRgb && matchesOutsideCol(x0 - 1, leftRgb)) {
        while (inLeft < maxSnap && inLeft < inRight - 4 && isVerticalBorderCol(inLeft, inTop, inBottom, leftRgb)) inLeft++;
      }
      const rightRgb = colCoreColor(roiW - 1, inTop, inBottom);
      if (rightRgb && matchesOutsideCol(x1, rightRgb)) {
        while (roiW - 1 - inRight < maxSnap && inLeft < inRight - 4 && isVerticalBorderCol(inRight, inTop, inBottom, rightRgb)) inRight--;
      }
      if (inTop > 0 || inBottom < roiH - 1 || inLeft > 0 || inRight < roiW - 1) {
        const cleanRes = inspectCleanInterior(inTop, inBottom, inLeft, inRight);
        if (cleanRes) return cleanRes;
      }
    }
  }

  const visited = new Uint8Array(gridW * gridH);
  const queueX = new Int32Array(Math.min(gridW * gridH, 8192));
  const queueY = new Int32Array(Math.min(gridW * gridH, 8192));
  let maxComponentPixels = 0;
  let maxComponentSpanPx = 0;

  for (let gy = 0; gy < gridH; gy++) {
    for (let gx = 0; gx < gridW; gx++) {
      const start = gy * gridW + gx;
      if (inkMask[start] !== 1 || visited[start] === 1) continue;
      let head = 0;
      let tail = 0;
      visited[start] = 1;
      queueX[tail] = gx;
      queueY[tail] = gy;
      tail++;

      let count = 0;
      let minCx = gx;
      let maxCx = gx;
      let minCy = gy;
      let maxCy = gy;

      while (head < tail) {
        const cx = queueX[head];
        const cy = queueY[head];
        head++;
        count++;
        if (cx < minCx) minCx = cx;
        if (cx > maxCx) maxCx = cx;
        if (cy < minCy) minCy = cy;
        if (cy > maxCy) maxCy = cy;

        for (let dy = -1; dy <= 1; dy++) {
          const ny = cy + dy;
          if (ny < 0 || ny >= gridH) continue;
          for (let dx = -1; dx <= 1; dx++) {
            if (dx === 0 && dy === 0) continue;
            const nx = cx + dx;
            if (nx < 0 || nx >= gridW) continue;
            const nIdx = ny * gridW + nx;
            if (inkMask[nIdx] === 1 && visited[nIdx] === 0 && tail < queueX.length) {
              visited[nIdx] = 1;
              queueX[tail] = nx;
              queueY[tail] = ny;
              tail++;
            }
          }
        }
      }

      const spanW = ((maxCx - minCx + 1) * step) / scale;
      const spanH = ((maxCy - minCy + 1) * step) / scale;
      const span = Math.max(spanW, spanH);
      if (count > maxComponentPixels) maxComponentPixels = count;
      if (span > maxComponentSpanPx) maxComponentSpanPx = round2(span);
    }
  }

  // Honor single 1px high-contrast data dot (`strongInkPixels >= 1`) as well as multi-pixel marks/lines.
  const hasCredibleDataInk =
    strongInkPixels >= 1 || maxComponentPixels >= 3 || maxComponentSpanPx >= 5;
  const uniformRatio = validCount > 0 ? uniformCount / validCount : 0;

  return {
    validCount,
    uniformCount,
    uniformRatio,
    dominantRgb,
    hasCredibleDataInk,
    maxComponentPixels,
    maxComponentSpanPx,
    truncated,
  };
}
