import { clamp } from '../geometry.js';
import type { PixelImage } from '../png-codec.js';
import type { BoxRect } from '../types/bounds.js';
import { medianRgb, rgbAt, rgbDist } from './primitives.js';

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

  // Estimate surrounding background from outside the overlap perimeter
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
  const minInkPixels =
    stride === 1
      ? Math.max(4, Math.min(Math.ceil(total * 0.03), Math.ceil(6 * scaleFactor)))
      : Math.max(2, Math.min(Math.ceil(total * 0.03), Math.ceil(6 * scaleFactor)));
  return total === 0 || nonBg >= minInkPixels;
}
