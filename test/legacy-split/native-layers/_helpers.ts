import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { createPixelImage, encodePng, type PixelImage } from '../../../src/core/png-codec.js';
import type { BoxRect } from '../../../src/core/types/bounds.js';

export function box(left: number, top: number, width: number, height: number): BoxRect {
  const right = Math.round((left + width) * 100) / 100;
  const bottom = Math.round((top + height) * 100) / 100;
  const w = Math.round((right - left) * 100) / 100;
  const h = Math.round((bottom - top) * 100) / 100;
  return {
    left,
    top,
    right,
    bottom,
    width: w,
    height: h,
    midX: Math.round((left + w / 2) * 100) / 100,
    midY: Math.round((top + h / 2) * 100) / 100,
  };
}

export function rectsIntersect(a: BoxRect, b: BoxRect): boolean {
  return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
}

export function rectContains(outer: BoxRect, inner: BoxRect): boolean {
  return (
    outer.left <= inner.left &&
    outer.top <= inner.top &&
    outer.right >= inner.right &&
    outer.bottom >= inner.bottom
  );
}

export function fillRectPx(
  img: PixelImage,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  rgba: readonly [number, number, number, number],
): void {
  const lx = Math.max(0, Math.floor(x0));
  const ly = Math.max(0, Math.floor(y0));
  const rx = Math.min(img.width, Math.ceil(x1));
  const ry = Math.min(img.height, Math.ceil(y1));
  for (let y = ly; y < ry; y++) {
    for (let x = lx; x < rx; x++) {
      const idx = (y * img.width + x) * 4;
      img.data[idx] = rgba[0];
      img.data[idx + 1] = rgba[1];
      img.data[idx + 2] = rgba[2];
      img.data[idx + 3] = rgba[3];
    }
  }
}

export function buildCompositedOverlayPng(params: {
  readonly widthPx: number;
  readonly heightPx: number;
  readonly scale: number;
  readonly overlayRect: BoxRect;
  readonly pillRect: BoxRect;
  readonly unoccludedPillRect?: BoxRect;
}): Buffer {
  const { widthPx, heightPx, scale, overlayRect, pillRect, unoccludedPillRect } = params;
  const img = createPixelImage(widthPx, heightPx, [245, 247, 250, 255]);

  if (unoccludedPillRect) {
    fillRectPx(
      img,
      unoccludedPillRect.left * scale,
      unoccludedPillRect.top * scale,
      unoccludedPillRect.right * scale,
      unoccludedPillRect.bottom * scale,
      [224, 232, 245, 255],
    );
    const inkTop = (unoccludedPillRect.top + 14) * scale;
    const inkBot = (unoccludedPillRect.bottom - 14) * scale;
    fillRectPx(
      img,
      (unoccludedPillRect.left + 16) * scale,
      inkTop,
      (unoccludedPillRect.right - 16) * scale,
      inkBot,
      [20, 28, 40, 255],
    );
  }

  fillRectPx(
    img,
    overlayRect.left * scale,
    overlayRect.top * scale,
    overlayRect.right * scale,
    overlayRect.bottom * scale,
    [255, 255, 255, 255],
  );

  fillRectPx(
    img,
    pillRect.left * scale,
    pillRect.top * scale,
    pillRect.right * scale,
    pillRect.bottom * scale,
    [30, 64, 175, 255],
  );
  fillRectPx(
    img,
    (pillRect.left + 14) * scale,
    (pillRect.bottom - 12) * scale,
    (pillRect.right - 14) * scale,
    (pillRect.bottom - 4) * scale,
    [255, 255, 255, 255],
  );

  return encodePng(img);
}

export async function withTempDir<T>(fn: (dir: string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(resolve(tmpdir(), 'lrp-native-evidence-'));
  try {
    return await fn(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
