import { clamp, makeBoxRect, round2 } from '../../geometry.js';
import type { PixelImage } from '../../png-codec.js';
import type { BoxRect } from '../../types/bounds.js';
import { medianRgb, rgbAt, rgbDist, type Rgb } from '../primitives.js';

export interface IconCentroidOptions {
  /** Minimum RGB distance from background for a pixel to contribute weight. Default: 20 */
  readonly noiseFloor?: number;
  /** Minimum dual-confirmed horizontal offset (logical units) to flag misalignment. Default: 1.8 */
  readonly minOffsetX?: number;
  /** Minimum dual-confirmed vertical offset (logical units) to flag misalignment. Default: 1.8 */
  readonly minOffsetY?: number;
  /** Optional explicit container interior background RGB; estimated from container rim if omitted. */
  readonly backgroundRgb?: Rgb;
  /** Optional oriented quad (rotated/skewed controls are skipped per contract). */
  readonly orientedQuad?: readonly number[];
  /** Physical border inset to ignore container stroke/wall. Default: 2 * scaleFactor */
  readonly borderInsetPx?: number;
}

export interface IconCentroidMeasurement {
  /** Contrast-weighted 2D visual centroid in logical viewport coordinates. */
  readonly visualCentroid: Readonly<{ readonly x: number; readonly y: number }>;
  /** Geometric ink bounding box in logical viewport coordinates. */
  readonly inkBounds: BoxRect;
  /** Geometric ink bounding box center in logical viewport coordinates. */
  readonly geometricCenter: Readonly<{ readonly x: number; readonly y: number }>;
  /** Container geometric center in logical viewport coordinates. */
  readonly containerCenter: Readonly<{ readonly x: number; readonly y: number }>;
  /** Signed geometric offset from container center (`inkBounds.midX - container.midX`). */
  readonly geometricOffset: Readonly<{ readonly x: number; readonly y: number }>;
  /** Signed visual centroid offset from container center (`visualCentroid.x - container.midX`). */
  readonly visualOffset: Readonly<{ readonly x: number; readonly y: number }>;
  /** Sum of contrast weights across all contributing icon ink pixels. */
  readonly totalWeight: number;
  /** Number of contributing icon ink pixels. */
  readonly inkPixelCount: number;
  /** Dual-confirmation flags: true ONLY when geometric AND visual offsets deviate in the same direction >= threshold. */
  readonly misalignedX: boolean;
  readonly misalignedY: boolean;
  readonly misaligned: boolean;
  /** Contract invariant: standalone icon centroid never grants text contrast/readability pass. */
  readonly provesTextPass: false;
}

function estimateContainerBg(
  img: PixelImage,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  inset: number,
): Rgb {
  const samples: Rgb[] = [];
  const topY = clamp(y0 + inset, y0, y1 - 1);
  const botY = clamp(y1 - 1 - inset, y0, y1 - 1);
  const leftX = clamp(x0 + inset, x0, x1 - 1);
  const rightX = clamp(x1 - 1 - inset, x0, x1 - 1);
  const stepX = Math.max(1, Math.floor((rightX - leftX) / 10));
  const stepY = Math.max(1, Math.floor((botY - topY) / 10));

  for (let x = leftX; x <= rightX; x += stepX) {
    samples.push(rgbAt(img, x, topY));
    samples.push(rgbAt(img, x, botY));
  }
  for (let y = topY; y <= botY; y += stepY) {
    samples.push(rgbAt(img, leftX, y));
    samples.push(rgbAt(img, rightX, y));
  }
  return medianRgb(samples);
}

/**
 * Computes the 2D contrast-weighted ink first-moment centroid:
 *   x̄ = Σ w(x,y) * (x + 0.5) / Σ w(x,y)
 *   ȳ = Σ w(x,y) * (y + 0.5) / Σ w(x,y)
 * and evaluates icon centering using the dual-confirmation rule:
 * an axis is flagged ONLY when BOTH geometric bbox center AND visual centroid
 * deviate from container center in the same direction beyond threshold.
 *
 * This guarantees 0 false positives on optically compensated shapes such as
 * a right-pointing play triangle `▶` shifted slightly right so its visual
 * center of mass aligns with the container center.
 */
export function measureIconVisualCentroid(
  img: PixelImage,
  containerRect: BoxRect,
  scaleFactor = 1,
  options: IconCentroidOptions = {},
): IconCentroidMeasurement | null {
  if (!Number.isFinite(scaleFactor) || scaleFactor <= 0 || scaleFactor > 10) {
    throw new RangeError(`scaleFactor must be in (0, 10], got ${String(scaleFactor)}`);
  }
  // Rotated / skewed controls are excluded from axis-aligned centroid checks.
  if (options.orientedQuad !== undefined) {
    return null;
  }

  const s = scaleFactor;
  const x0 = clamp(Math.floor(containerRect.left * s), 0, img.width - 1);
  const y0 = clamp(Math.floor(containerRect.top * s), 0, img.height - 1);
  const x1 = clamp(Math.ceil(containerRect.right * s), x0 + 1, img.width);
  const y1 = clamp(Math.ceil(containerRect.bottom * s), y0 + 1, img.height);
  const w = x1 - x0;
  const h = y1 - y0;
  if (w < 6 || h < 6) return null;

  const borderInset = Math.max(
    1,
    Math.min(Math.floor(Math.min(w, h) * 0.2), Math.round(options.borderInsetPx ?? 2 * s)),
  );
  const scanX0 = clamp(x0 + borderInset, 0, img.width - 1);
  const scanY0 = clamp(y0 + borderInset, 0, img.height - 1);
  const scanX1 = clamp(x1 - borderInset, scanX0 + 1, img.width);
  const scanY1 = clamp(y1 - borderInset, scanY0 + 1, img.height);

  const bg = options.backgroundRgb ?? estimateContainerBg(img, x0, y0, x1, y1, borderInset);
  const noiseFloor = options.noiseFloor ?? 20;
  const minOffsetX = options.minOffsetX ?? 1.8;
  const minOffsetY = options.minOffsetY ?? 1.8;

  let sumW = 0;
  let sumWX = 0;
  let sumWY = 0;
  let inkMinX = Number.POSITIVE_INFINITY;
  let inkMaxX = Number.NEGATIVE_INFINITY;
  let inkMinY = Number.POSITIVE_INFINITY;
  let inkMaxY = Number.NEGATIVE_INFINITY;
  let inkPixelCount = 0;

  for (let y = scanY0; y < scanY1; y++) {
    for (let x = scanX0; x < scanX1; x++) {
      const dist = rgbDist(rgbAt(img, x, y), bg);
      if (dist < noiseFloor) continue;
      const weight = dist - noiseFloor + 1;
      sumW += weight;
      sumWX += weight * (x + 0.5);
      sumWY += weight * (y + 0.5);
      if (x < inkMinX) inkMinX = x;
      if (x + 1 > inkMaxX) inkMaxX = x + 1;
      if (y < inkMinY) inkMinY = y;
      if (y + 1 > inkMaxY) inkMaxY = y + 1;
      inkPixelCount++;
    }
  }

  if (sumW <= 0 || inkPixelCount < Math.max(4, Math.round(4 * s * s))) {
    return null;
  }

  const centroidX = sumWX / sumW / s;
  const centroidY = sumWY / sumW / s;
  const inkBounds = makeBoxRect(inkMinX / s, inkMinY / s, inkMaxX / s, inkMaxY / s);

  const containerMidX = containerRect.midX;
  const containerMidY = containerRect.midY;
  const geomOffX = inkBounds.midX - containerMidX;
  const geomOffY = inkBounds.midY - containerMidY;
  const visOffX = centroidX - containerMidX;
  const visOffY = centroidY - containerMidY;

  const sameDirX = Math.sign(geomOffX) !== 0 && Math.sign(geomOffX) === Math.sign(visOffX);
  const sameDirY = Math.sign(geomOffY) !== 0 && Math.sign(geomOffY) === Math.sign(visOffY);
  const misalignedX =
    sameDirX && Math.abs(geomOffX) >= minOffsetX && Math.abs(visOffX) >= minOffsetX;
  const misalignedY =
    sameDirY && Math.abs(geomOffY) >= minOffsetY && Math.abs(visOffY) >= minOffsetY;

  return {
    visualCentroid: { x: round2(centroidX), y: round2(centroidY) },
    inkBounds,
    geometricCenter: { x: inkBounds.midX, y: inkBounds.midY },
    containerCenter: { x: round2(containerMidX), y: round2(containerMidY) },
    geometricOffset: { x: round2(geomOffX), y: round2(geomOffY) },
    visualOffset: { x: round2(visOffX), y: round2(visOffY) },
    totalWeight: round2(sumW),
    inkPixelCount,
    misalignedX,
    misalignedY,
    misaligned: misalignedX || misalignedY,
    provesTextPass: false,
  };
}
