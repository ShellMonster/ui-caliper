import type { ViewportPreset } from './types/base.js';
import type { BoxRect } from './types/bounds.js';

export const MIN_VIEWPORT_WIDTH = 200;
export const MAX_VIEWPORT_WIDTH = 7680;
export const MIN_VIEWPORT_HEIGHT = 200;
export const MAX_VIEWPORT_HEIGHT = 4320;

const BOX_GEOMETRY_TOLERANCE = 0.25;

export const VIEWPORT_PRESETS: Record<string, ViewportPreset> = {
  '13inch': { id: '13inch', label: '13 寸笔记本', width: 1280, height: 800 },
  '14inch': { id: '14inch', label: '14 寸办公本', width: 1440, height: 900 },
  '27inch-1080p': { id: '27inch-1080p', label: '27 寸 1080p', width: 1920, height: 1080 },
  '27inch-2k': { id: '27inch-2k', label: '27 寸 2K', width: 2560, height: 1440 },
  'iphone-15': { id: 'iphone-15', label: 'iPhone 15 (Web)', width: 393, height: 852 },
  'pixel-8': { id: 'pixel-8', label: 'Pixel 8 (Web)', width: 412, height: 915 },
};

export function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export function validateFiniteRange(
  prefix: string,
  name: string,
  value: number | undefined,
  fallback: number,
  min: number,
  max: number,
): number {
  if (value === undefined) return fallback;
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) {
    throw new RangeError(
      `${prefix}.${name} must be a finite number in [${min}, ${max}], got ${String(value)}`,
    );
  }
  return value;
}

export function horizontalRectOverlap(a: BoxRect, b: BoxRect): number {
  return Math.min(a.right, b.right) - Math.max(a.left, b.left);
}

export function verticalRectOverlap(a: BoxRect, b: BoxRect): number {
  return Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
}

export function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export function median(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

export function makeBoxRect(left: number, top: number, right: number, bottom: number): BoxRect {
  const l = round2(left);
  const t = round2(top);
  const r = round2(Math.max(left, right));
  const b = round2(Math.max(top, bottom));
  const w = round2(r - l);
  const h = round2(b - t);
  return {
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

export function intersectBoxRects(a: BoxRect, b: BoxRect): BoxRect | null {
  const left = Math.max(a.left, b.left);
  const top = Math.max(a.top, b.top);
  const right = Math.min(a.right, b.right);
  const bottom = Math.min(a.bottom, b.bottom);
  if (right <= left || bottom <= top) return null;
  return makeBoxRect(left, top, right, bottom);
}

/**
 * Returns the tight axis-aligned bounding box of a non-empty list of rectangles,
 * or `null` when empty (or when `requirePositiveSize` filters out all entries).
 */
export function boundingBoxOfRects(
  rects: readonly Readonly<{
    readonly left: number;
    readonly top: number;
    readonly right: number;
    readonly bottom: number;
    readonly width?: number;
    readonly height?: number;
  }>[],
  requirePositiveSize = false,
): BoxRect | null {
  let left = Number.POSITIVE_INFINITY;
  let top = Number.POSITIVE_INFINITY;
  let right = Number.NEGATIVE_INFINITY;
  let bottom = Number.NEGATIVE_INFINITY;
  for (let i = 0; i < rects.length; i++) {
    const r = rects[i];
    if (requirePositiveSize) {
      const w = r.width ?? r.right - r.left;
      const h = r.height ?? r.bottom - r.top;
      if (w <= 0 || h <= 0) continue;
    }
    if (r.left < left) left = r.left;
    if (r.top < top) top = r.top;
    if (r.right > right) right = r.right;
    if (r.bottom > bottom) bottom = r.bottom;
  }
  if (!Number.isFinite(left) || !Number.isFinite(top) || !Number.isFinite(right) || !Number.isFinite(bottom)) {
    return null;
  }
  return makeBoxRect(left, top, right, bottom);
}

function lowerBoundSorted(arr: readonly number[], value: number): number {
  let lo = 0;
  let hi = arr.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (arr[mid] < value) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/**
 * Exact 2D axis-aligned union area of `masks` clipped to `target`.
 * - Ignores clipped intersections narrower/shorter than `minClipExtentPx` (strictly `<= 0` when 0).
 * - Uses O(M^2) zero-tree sweep for `<= 16` masks and O(M log M) coordinate-compressed segment-tree
 *   sweep for larger sets.
 */
export function computeClippedUnionArea(
  target: BoxRect,
  masks: readonly BoxRect[],
  minClipExtentPx = 0,
): number {
  const targetArea = target.width * target.height;
  if (targetArea <= 0 || masks.length === 0) return 0;

  const clipped: Array<{ left: number; top: number; right: number; bottom: number }> = [];
  for (let i = 0; i < masks.length; i++) {
    const m = masks[i];
    const left = Math.max(target.left, m.left);
    const top = Math.max(target.top, m.top);
    const right = Math.min(target.right, m.right);
    const bottom = Math.min(target.bottom, m.bottom);
    const w = right - left;
    const h = bottom - top;
    const passes = minClipExtentPx > 0 ? w >= minClipExtentPx && h >= minClipExtentPx : w > 0 && h > 0;
    if (!passes) continue;
    if (
      left <= target.left + 1e-6 &&
      right >= target.right - 1e-6 &&
      top <= target.top + 1e-6 &&
      bottom >= target.bottom - 1e-6
    ) {
      return targetArea;
    }
    clipped.push({ left, top, right, bottom });
  }

  if (clipped.length === 0) return 0;
  if (clipped.length === 1) {
    const r = clipped[0];
    return (r.right - r.left) * (r.bottom - r.top);
  }

  if (clipped.length <= 16) {
    const xs = new Set<number>();
    for (let i = 0; i < clipped.length; i++) {
      xs.add(clipped[i].left);
      xs.add(clipped[i].right);
    }
    const sortedX = [...xs].sort((a, b) => a - b);
    let unionArea = 0;
    for (let i = 0; i + 1 < sortedX.length; i++) {
      const x0 = sortedX[i];
      const x1 = sortedX[i + 1];
      if (x1 <= x0) continue;
      const intervals: Array<[number, number]> = [];
      for (let k = 0; k < clipped.length; k++) {
        const r = clipped[k];
        if (r.left <= x0 && r.right >= x1) intervals.push([r.top, r.bottom]);
      }
      if (intervals.length === 0) continue;
      intervals.sort((a, b) => a[0] - b[0]);
      let curStart = intervals[0][0];
      let curEnd = intervals[0][1];
      let coveredY = 0;
      for (let j = 1; j < intervals.length; j++) {
        if (intervals[j][0] <= curEnd) curEnd = Math.max(curEnd, intervals[j][1]);
        else {
          coveredY += curEnd - curStart;
          curStart = intervals[j][0];
          curEnd = intervals[j][1];
        }
      }
      coveredY += curEnd - curStart;
      unionArea += (x1 - x0) * coveredY;
    }
    return Math.min(targetArea, unionArea);
  }

  const rawYs = new Float64Array(clipped.length * 2);
  for (let i = 0; i < clipped.length; i++) {
    rawYs[i * 2] = clipped[i].top;
    rawYs[i * 2 + 1] = clipped[i].bottom;
  }
  rawYs.sort();
  const uniqueYs: number[] = [rawYs[0]];
  for (let i = 1; i < rawYs.length; i++) {
    if (rawYs[i] - uniqueYs[uniqueYs.length - 1] > 1e-9) uniqueYs.push(rawYs[i]);
  }
  const numSegs = uniqueYs.length - 1;
  if (numSegs <= 0) return 0;

  const events: Array<{ x: number; y0: number; y1: number; delta: number }> = [];
  for (let i = 0; i < clipped.length; i++) {
    const r = clipped[i];
    const y0 = lowerBoundSorted(uniqueYs, r.top - 1e-9);
    const y1 = lowerBoundSorted(uniqueYs, r.bottom - 1e-9);
    if (y0 < y1) {
      events.push({ x: r.left, y0, y1, delta: 1 });
      events.push({ x: r.right, y0, y1, delta: -1 });
    }
  }
  if (events.length === 0) return 0;
  events.sort((a, b) => a.x - b.x || b.delta - a.delta);

  const treeSize = Math.max(4, numSegs * 4);
  const coverCount = new Int32Array(treeSize);
  const coveredLen = new Float64Array(treeSize);
  const update = (node: number, start: number, end: number, l: number, r: number, delta: number): void => {
    if (l >= end || r <= start) return;
    if (l <= start && end <= r) {
      coverCount[node] += delta;
    } else {
      const mid = (start + end) >> 1;
      update(node * 2, start, mid, l, r, delta);
      update(node * 2 + 1, mid, end, l, r, delta);
    }
    if (coverCount[node] > 0) coveredLen[node] = uniqueYs[end] - uniqueYs[start];
    else if (end - start === 1) coveredLen[node] = 0;
    else coveredLen[node] = coveredLen[node * 2] + coveredLen[node * 2 + 1];
  };

  let unionArea = 0;
  let prevX = events[0].x;
  for (let i = 0; i < events.length; i++) {
    const ev = events[i];
    const dx = ev.x - prevX;
    if (dx > 1e-9) {
      unionArea += dx * coveredLen[1];
      prevX = ev.x;
    }
    update(1, 0, numSegs, ev.y0, ev.y1, ev.delta);
  }
  return Math.min(targetArea, unionArea);
}

/**
 * Validates that a `BoxRect` contains finite, geometrically consistent coordinates.
 */
export function validateBoxRect(name: string, rect: BoxRect): void {
  if (!rect || typeof rect !== 'object') {
    throw new RangeError(`${name} must be a valid BoxRect object`);
  }
  const fields: ReadonlyArray<keyof BoxRect> = [
    'left',
    'top',
    'right',
    'bottom',
    'width',
    'height',
    'midX',
    'midY',
  ];
  for (const key of fields) {
    const val = rect[key];
    if (typeof val !== 'number' || !Number.isFinite(val)) {
      throw new RangeError(`${name}.${key} must be a finite number, got ${String(val)}`);
    }
  }
  if (rect.width < 0 || rect.height < 0) {
    throw new RangeError(
      `${name} width and height must be non-negative, got ${rect.width}x${rect.height}`,
    );
  }
  if (rect.right < rect.left - 0.01 || rect.bottom < rect.top - 0.01) {
    throw new RangeError(
      `${name} has inverted bounds: left=${rect.left}, right=${rect.right}, top=${rect.top}, bottom=${rect.bottom}`,
    );
  }
  const expectedWidth = rect.right - rect.left;
  const expectedHeight = rect.bottom - rect.top;
  const expectedMidX = rect.left + rect.width / 2;
  const expectedMidY = rect.top + rect.height / 2;
  if (Math.abs(rect.width - expectedWidth) > BOX_GEOMETRY_TOLERANCE) {
    throw new RangeError(
      `${name} width (${rect.width}) is inconsistent with right - left (${round2(expectedWidth)})`,
    );
  }
  if (Math.abs(rect.height - expectedHeight) > BOX_GEOMETRY_TOLERANCE) {
    throw new RangeError(
      `${name} height (${rect.height}) is inconsistent with bottom - top (${round2(expectedHeight)})`,
    );
  }
  if (Math.abs(rect.midX - expectedMidX) > BOX_GEOMETRY_TOLERANCE) {
    throw new RangeError(
      `${name} midX (${rect.midX}) is inconsistent with left + width / 2 (${round2(expectedMidX)})`,
    );
  }
  if (Math.abs(rect.midY - expectedMidY) > BOX_GEOMETRY_TOLERANCE) {
    throw new RangeError(
      `${name} midY (${rect.midY}) is inconsistent with top + height / 2 (${round2(expectedMidY)})`,
    );
  }
}

/**
 * Shared viewport range validation enforced uniformly across all public analysis entrypoints.
 */
export function validateViewportDimensions(
  viewport: { readonly width: number; readonly height: number },
): void {
  if (
    !viewport ||
    typeof viewport.width !== 'number' ||
    typeof viewport.height !== 'number' ||
    !Number.isFinite(viewport.width) ||
    !Number.isFinite(viewport.height) ||
    viewport.width < MIN_VIEWPORT_WIDTH ||
    viewport.width > MAX_VIEWPORT_WIDTH ||
    viewport.height < MIN_VIEWPORT_HEIGHT ||
    viewport.height > MAX_VIEWPORT_HEIGHT
  ) {
    throw new RangeError(
      `viewport dimensions must be finite numbers in width [${MIN_VIEWPORT_WIDTH}, ${MAX_VIEWPORT_WIDTH}] and height [${MIN_VIEWPORT_HEIGHT}, ${MAX_VIEWPORT_HEIGHT}], got ${String(viewport?.width)}x${String(viewport?.height)}`,
    );
  }
}

export function parseViewportSpec(raw: unknown, fieldName = 'viewports'): ViewportPreset[] {
  let tokens: string[];
  if (typeof raw === 'string') {
    tokens = raw
      .split(',')
      .map((token) => token.trim())
      .filter(Boolean);
  } else if (Array.isArray(raw)) {
    tokens = [];
    for (let index = 0; index < raw.length; index++) {
      const desc = Object.getOwnPropertyDescriptor(raw, String(index));
      if (!desc) {
        throw new TypeError(`${fieldName}[${index}] must be an own array element`);
      }
      if (!('value' in desc) || desc.get !== undefined || desc.set !== undefined) {
        throw new TypeError(`Accessor element ${fieldName}[${index}] is not allowed`);
      }
      const item = desc.value;
      if (typeof item !== 'string' || !item.trim()) {
        throw new TypeError(`${fieldName}[${index}] must be a non-empty string`);
      }
      tokens.push(item.trim());
    }
  } else {
    throw new TypeError(`${fieldName} must be a comma-separated string or string array`);
  }

  if (tokens.length === 0) {
    throw new RangeError(`${fieldName} cannot be empty`);
  }

  return tokens.map((token) => {
    const preset = VIEWPORT_PRESETS[token];
    if (preset) return preset;

    const match = /^(\d+)x(\d+)$/i.exec(token);
    if (!match) {
      throw new RangeError(
        `Unknown viewport preset "${token}". Use presets (${Object.keys(VIEWPORT_PRESETS).join(', ')}) or WxH (e.g. 1280x800).`,
      );
    }

    const width = Number(match[1]);
    const height = Number(match[2]);
    try {
      validateViewportDimensions({ width, height });
    } catch {
      throw new RangeError(
        `Viewport "${token}" out of supported bounds (width ${MIN_VIEWPORT_WIDTH}..${MAX_VIEWPORT_WIDTH}, height ${MIN_VIEWPORT_HEIGHT}..${MAX_VIEWPORT_HEIGHT}).`,
      );
    }
    return { id: `${width}x${height}`, label: `${width}×${height}`, width, height };
  });
}

/**
 * WCAG 2.1 / IEC 61966-2-1 relative luminance for 8-bit sRGB channels [0..255].
 */
export function relativeLuminance(r: number, g: number, b: number): number {
  const linearize = (ch: number) => {
    const s = ch / 255;
    return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * linearize(r) + 0.7152 * linearize(g) + 0.0722 * linearize(b);
}

/**
 * Unrounded WCAG contrast ratio. Rounding before comparison can turn a failure into a pass.
 */
export function wcagContrastRatio(
  c1: readonly [number, number, number],
  c2: readonly [number, number, number],
): number {
  const l1 = relativeLuminance(c1[0], c1[1], c1[2]);
  const l2 = relativeLuminance(c2[0], c2[1], c2[2]);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}
