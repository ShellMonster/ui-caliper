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
    tokens = raw.map((item, index) => {
      if (typeof item !== 'string' || !item.trim()) {
        throw new TypeError(`${fieldName}[${index}] must be a non-empty string`);
      }
      return item.trim();
    });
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
