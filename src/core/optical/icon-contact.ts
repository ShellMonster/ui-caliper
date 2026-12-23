import { round2, validateBoxRect } from '../geometry.js';
import type { VisualAtom } from '../types/atom.js';
import { rgbDist, type Rgb } from './primitives.js';

export function validateIconTextHint(hint: VisualAtom['iconTextHint']): void {
  if (hint === undefined) return;
  if (!hint || typeof hint !== 'object') throw new TypeError('iconTextHint must be an object');
  validateBoxRect('iconTextHint.icon', hint.icon);
  validateBoxRect('iconTextHint.text', hint.text);
  const validateColor = (key: string, color: Rgb) => {
    if (
      !Array.isArray(color) ||
      color.length !== 3 ||
      ![0, 1, 2].every((i) => Number.isInteger(color[i]) && color[i] >= 0 && color[i] <= 255)
    ) {
      throw new RangeError(`iconTextHint.${key} must contain three RGB bytes in [0, 255]`);
    }
  };
  validateColor('textColor', hint.textColor);
  if (hint.strokeColor !== undefined) validateColor('strokeColor', hint.strokeColor);
  const rect = hint.outlinedRect;
  if (rect !== undefined) {
    if (
      !rect ||
      typeof rect !== 'object' ||
      Array.isArray(rect) ||
      !hint.strokeColor ||
      rgbDist(hint.strokeColor, hint.textColor) !== 0
    ) {
      throw new TypeError('iconTextHint.outlinedRect requires a text-colored stroke');
    }
    validateColor('outlinedRect.fillColor', rect.fillColor);
    if (rgbDist(rect.fillColor, hint.textColor) < 80) {
      throw new RangeError('iconTextHint.outlinedRect.fillColor must be distinct from the stroke');
    }
    if (
      !Number.isFinite(rect.strokeWidthPx) ||
      rect.strokeWidthPx <= 0 ||
      rect.strokeWidthPx >= hint.icon.width
    ) {
      throw new RangeError(
        'iconTextHint.outlinedRect.strokeWidthPx must be positive and less than the icon width',
      );
    }
  }
}

// Fraction of foreground in a pixel along a known color transition. Reject
// pixels off the segment (e.g. antialiasing against a different background).
function coverage(pixel: Rgb, base: Rgb, fg: Rgb): number | undefined {
  const dr = fg[0] - base[0],
    dg = fg[1] - base[1],
    db = fg[2] - base[2];
  const r = pixel[0] - base[0],
    g = pixel[1] - base[1],
    b = pixel[2] - base[2];
  const fraction = (r * dr + g * dg + b * db) / (dr * dr + dg * dg + db * db);
  if (
    fraction >= -0.02 &&
    fraction <= 1.02 &&
    Math.max(
      Math.abs(r - fraction * dr),
      Math.abs(g - fraction * dg),
      Math.abs(b - fraction * db),
    ) <= 6
  ) {
    return fraction;
  }
}

type IconInkRow = { end: number; first: number; blended: boolean; inkUntil: number };

// Contact is already established. Return zero when its depth is ambiguous.
function estimateContactGap(rows: readonly IconInkRow[], observedGap: number): number {
  let penetration = 0;
  for (let i = 0; i < rows.length; ) {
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
  return penetration >= 2 && penetration >= -observedGap ? -penetration : 0;
}

// Examine a small strip from the icon towards the label, mirrored for suffixes.
// The DOM supplies search windows only. Require both colors in exclusive areas
// before interpreting adjacent pixels in the shared rows.
export function measureIconTextBoundary(
  hint: NonNullable<VisualAtom['iconTextHint']>,
  s: number,
  bg: Rgb,
  sample: (x: number, y: number) => Rgb | undefined,
): number | undefined {
  const { icon, text, textColor, strokeColor, outlinedRect } = hint;
  if (
    !(icon.width >= 4 && icon.width <= 32 && text.width >= 4) ||
    rgbDist(textColor, bg) < 80 ||
    (!outlinedRect && strokeColor && rgbDist(strokeColor, textColor) < 80)
  ) {
    return;
  }
  const leading = icon.midX < text.midX;
  const boundary = (leading ? icon.right : icon.left) * s;
  const edge = Math.round(boundary);
  const start = leading ? text.left * s - edge : edge - text.right * s;
  const top = Math.floor(Math.max(icon.top, text.top) * s);
  const bottom = Math.ceil(Math.min(icon.bottom, text.bottom) * s);
  if (
    !Number.isSafeInteger(edge) ||
    !Number.isSafeInteger(top) ||
    !Number.isSafeInteger(bottom) ||
    !(bottom - top >= 2 && bottom - top <= 32 * s + 2 && start >= -8 * s && start <= 2 * s + 1)
  ) {
    return;
  }
  const from = -Math.floor(Math.min(icon.width, 12) * s);
  const to = Math.min(Math.ceil(10 * s), Math.floor(start + text.width * s));
  const pixel = (i: number, y: number) => sample(leading ? edge + i : edge - 1 - i, y);
  const outside = outlinedRect
    ? Math.ceil(
        (leading ? boundary - edge : edge - boundary) + ((outlinedRect.strokeWidthPx + 1) * s) / 2,
      )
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
      } else if (
        i < Math.min(-1, start - 1) &&
        rgbDist(p, bg) >= 80 &&
        rgbDist(p, textColor) >= 80 &&
        (!paint || rgbDist(p, paint) <= 12)
      ) {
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
  if (
    !iconColor ||
    peak < 6 ||
    labelPixels < 4 ||
    coverage(iconColor, bg, textColor) !== undefined ||
    coverage(textColor, bg, iconColor) !== undefined ||
    coverage(bg, iconColor, textColor) !== undefined
  ) {
    return;
  }

  if (outlinedRect) {
    let previous = false;
    for (let y = top; y < bottom; y++) {
      let connected = false;
      for (let i = labelStart; i >= from; i--) {
        const p = pixel(i, y);
        if (
          !p ||
          Math.max(Math.abs(p[0] - bg[0]), Math.abs(p[1] - bg[1]), Math.abs(p[2] - bg[2])) < 128
        ) {
          break;
        }
        if (
          coverage(p, bg, textColor) === undefined &&
          (i === labelStart || coverage(p, iconColor, textColor) === undefined)
        ) {
          break;
        }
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

  const contrast = (p: Rgb) =>
    Math.max(Math.abs(p[0] - bg[0]), Math.abs(p[1] - bg[1]), Math.abs(p[2] - bg[2]));
  const textContrast = contrast(textColor);
  const iconContrast = contrast(iconColor);
  const mark = iconColor.map((value, i) => value - bg[i]);
  const glyph = textColor.map((value, i) => value - bg[i]);
  let a = 0,
    b = 1,
    det = 0;
  for (let i = 0; i < 3; i++) {
    const j = (i + 1) % 3;
    const d = mark[i] * glyph[j] - mark[j] * glyph[i];
    if (Math.abs(d) > Math.abs(det)) {
      a = i;
      b = j;
      det = d;
    }
  }
  if (Math.abs(det) < 12 * Math.max(textContrast, iconContrast)) return;
  const c = 3 - a - b;
  const minInk = 64;
  const thresholdGlyph = glyph.map((delta, i) =>
    Math.round(bg[i] + (delta * minInk) / textContrast),
  );
  const textStart = Math.floor(start) - 1;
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
    for (let i = from; i < to; i++) {
      const p = pixel(i, y);
      let label = false;
      let painted = false;
      if (p && contrast(p) >= minInk) {
        const u = p[a] - bg[a],
          v = p[b] - bg[b];
        const textShare = (mark[a] * v - mark[b] * u) / det;
        const iconShare = (u * glyph[b] - v * glyph[a]) / det;
        if (
          textShare >= -0.02 &&
          iconShare >= -0.02 &&
          textShare + iconShare <= 1.02 &&
          Math.abs(p[c] - bg[c] - textShare * glyph[c] - iconShare * mark[c]) <= 6
        ) {
          const textInk = textShare * textContrast;
          label =
            i >= textStart &&
            (textInk >= minInk ||
              (Math.round(textInk) === minInk &&
                thresholdGlyph.every((value, k) => value === p[k])));
          painted =
            i <= iconLimit &&
            iconShare >= 0.1 &&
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
    if (Number.isFinite(first - end) && unassigned >= end) uncertainGap = true;
    gap = Math.min(gap, first - end);
  }
  if (!Number.isFinite(gap)) return;
  if (gap > 0) return uncertainGap ? undefined : round2(gap / s);
  if (contacts < 2) return;
  return round2(estimateContactGap(rows, gap) / s);
}
