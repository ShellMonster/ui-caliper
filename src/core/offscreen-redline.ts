import {
  clonePixelImage,
  cropPixelImage,
  decodePng,
  encodePng,
  type PixelImage,
} from './png-codec.js';
import type { CropRect } from './types/bounds.js';
import type { OverlayDto } from './types/l0/overlay.js';

export interface OffscreenRedlineOptions {
  /** Logical-to-physical pixel scale factor (e.g. 2 for Retina/xxhdpi, 3 for iPhone Pro). */
  readonly scaleFactor?: number;
  /** Draw subtle blue dashed lines for global strong X/Y rails. Default: true */
  readonly showGlobalRails?: boolean;
  /** Minimum rail weight to draw as a global blue rail. Default: 2 */
  readonly minGlobalRailWeight?: number;
  /** Show bottom-right HUD telemetry strip. Default: true (set false for local crops) */
  readonly showHud?: boolean;
  /** Optional logical viewport clip rect when rendering a focused local crop. */
  readonly focusClip?: CropRect;
}

type RGBA = readonly [number, number, number, number];

// Compact crisp 5x7 ASCII bitmap font (uppercase/lowercase/digits/punctuation)
const FONT_5X7: Record<string, readonly string[]> = {
  ' ': ['00000', '00000', '00000', '00000', '00000', '00000', '00000'],
  '!': ['00100', '00100', '00100', '00100', '00100', '00000', '00100'],
  '%': ['11001', '11010', '00100', '00100', '01011', '10011', '00000'],
  '(': ['00010', '00100', '01000', '01000', '01000', '00100', '00010'],
  ')': ['01000', '00100', '00010', '00010', '00010', '00100', '01000'],
  '+': ['00000', '00100', '00100', '11111', '00100', '00100', '00000'],
  ',': ['00000', '00000', '00000', '00000', '00100', '00100', '01000'],
  '-': ['00000', '00000', '00000', '11111', '00000', '00000', '00000'],
  '.': ['00000', '00000', '00000', '00000', '00000', '01100', '01100'],
  '/': ['00001', '00010', '00100', '00100', '01000', '10000', '00000'],
  ':': ['00000', '01100', '01100', '00000', '01100', '01100', '00000'],
  '=': ['00000', '00000', '11111', '00000', '11111', '00000', '00000'],
  '|': ['00100', '00100', '00100', '00100', '00100', '00100', '00100'],
  '_': ['00000', '00000', '00000', '00000', '00000', '00000', '11111'],
  '[': ['01110', '01000', '01000', '01000', '01000', '01000', '01110'],
  ']': ['01110', '00010', '00010', '00010', '00010', '00010', '01110'],
  '0': ['01110', '10001', '10011', '10101', '11001', '10001', '01110'],
  '1': ['00100', '01100', '00100', '00100', '00100', '00100', '01110'],
  '2': ['01110', '10001', '00001', '00110', '01000', '10000', '11111'],
  '3': ['11110', '00001', '00001', '01110', '00001', '00001', '11110'],
  '4': ['00010', '00110', '01010', '10010', '11111', '00010', '00010'],
  '5': ['11111', '10000', '11110', '00001', '00001', '10001', '01110'],
  '6': ['01110', '10000', '11110', '10001', '10001', '10001', '01110'],
  '7': ['11111', '00001', '00010', '00100', '01000', '01000', '01000'],
  '8': ['01110', '10001', '10001', '01110', '10001', '10001', '01110'],
  '9': ['01110', '10001', '10001', '01111', '00001', '00010', '01100'],
  A: ['01110', '10001', '10001', '11111', '10001', '10001', '10001'],
  B: ['11110', '10001', '10001', '11110', '10001', '10001', '11110'],
  C: ['01110', '10001', '10000', '10000', '10000', '10001', '01110'],
  D: ['11100', '10010', '10001', '10001', '10001', '10010', '11100'],
  E: ['11111', '10000', '10000', '11110', '10000', '10000', '11111'],
  F: ['11111', '10000', '10000', '11110', '10000', '10000', '10000'],
  G: ['01110', '10001', '10000', '10111', '10001', '10001', '01110'],
  H: ['10001', '10001', '10001', '11111', '10001', '10001', '10001'],
  I: ['01110', '00100', '00100', '00100', '00100', '00100', '01110'],
  J: ['00111', '00010', '00010', '00010', '00010', '10010', '01100'],
  K: ['10001', '10010', '10100', '11000', '10100', '10010', '10001'],
  L: ['10000', '10000', '10000', '10000', '10000', '10000', '11111'],
  M: ['10001', '11011', '10101', '10101', '10001', '10001', '10001'],
  N: ['10001', '11001', '10101', '10011', '10001', '10001', '10001'],
  O: ['01110', '10001', '10001', '10001', '10001', '10001', '01110'],
  P: ['11110', '10001', '10001', '11110', '10000', '10000', '10000'],
  Q: ['01110', '10001', '10001', '10001', '10101', '10010', '01101'],
  R: ['11110', '10001', '10001', '11110', '10100', '10010', '10001'],
  S: ['01111', '10000', '10000', '01110', '00001', '00001', '11110'],
  T: ['11111', '00100', '00100', '00100', '00100', '00100', '00100'],
  U: ['10001', '10001', '10001', '10001', '10001', '10001', '01110'],
  V: ['10001', '10001', '10001', '10001', '10001', '01010', '00100'],
  W: ['10001', '10001', '10001', '10101', '10101', '11011', '10001'],
  X: ['10001', '10001', '01010', '00100', '01010', '10001', '10001'],
  Y: ['10001', '10001', '01010', '00100', '00100', '00100', '00100'],
  Z: ['11111', '00001', '00010', '00100', '01000', '10000', '11111'],
  a: ['00000', '00000', '01110', '00001', '01111', '10001', '01111'],
  b: ['10000', '10000', '11110', '10001', '10001', '10001', '11110'],
  c: ['00000', '00000', '01110', '10000', '10000', '10001', '01110'],
  d: ['00001', '00001', '01111', '10001', '10001', '10001', '01111'],
  e: ['00000', '00000', '01110', '10001', '11111', '10000', '01110'],
  f: ['00110', '01000', '11100', '01000', '01000', '01000', '01000'],
  g: ['00000', '01111', '10001', '10001', '01111', '00001', '01110'],
  h: ['10000', '10000', '11110', '10001', '10001', '10001', '10001'],
  i: ['00100', '00000', '01100', '00100', '00100', '00100', '01110'],
  j: ['00010', '00000', '00110', '00010', '00010', '10010', '01100'],
  k: ['10000', '10000', '10010', '10100', '11000', '10100', '10010'],
  l: ['01100', '00100', '00100', '00100', '00100', '00100', '01110'],
  m: ['00000', '00000', '11010', '10101', '10101', '10001', '10001'],
  n: ['00000', '00000', '11110', '10001', '10001', '10001', '10001'],
  o: ['00000', '00000', '01110', '10001', '10001', '10001', '01110'],
  p: ['00000', '11110', '10001', '10001', '11110', '10000', '10000'],
  q: ['00000', '01111', '10001', '10001', '01111', '00001', '00001'],
  r: ['00000', '00000', '10110', '11001', '10000', '10000', '10000'],
  s: ['00000', '00000', '01111', '10000', '01110', '00001', '11110'],
  t: ['01000', '01000', '11100', '01000', '01000', '01001', '00110'],
  u: ['00000', '00000', '10001', '10001', '10001', '10011', '01101'],
  v: ['00000', '00000', '10001', '10001', '10001', '01010', '00100'],
  w: ['00000', '00000', '10001', '10001', '10101', '10101', '01010'],
  x: ['00000', '00000', '10001', '01010', '00100', '01010', '10001'],
  y: ['00000', '10001', '10001', '10001', '01111', '00001', '01110'],
  z: ['00000', '00000', '11111', '00010', '00100', '01000', '11111'],
  Δ: ['00100', '00100', '01010', '01010', '10001', '10001', '11111'],
};

// Keep all geometry and dash origins in full-frame pixels. Translate only at
// rasterization, after rounding, so fractional scales cannot shift a stroke.
interface Raster extends PixelImage {
  readonly x: number;
  readonly y: number;
}

function blendPixel(img: Raster, x: number, y: number, color: RGBA): void {
  x -= img.x;
  y -= img.y;
  if (x < 0 || y < 0 || x >= img.width || y >= img.height) return;
  const idx = (y * img.width + x) * 4;
  const sa = color[3] / 255;
  if (sa <= 0) return;
  if (sa >= 0.999) {
    img.data[idx] = color[0];
    img.data[idx + 1] = color[1];
    img.data[idx + 2] = color[2];
    img.data[idx + 3] = 255;
    return;
  }
  const inv = 1 - sa;
  img.data[idx] = Math.round(color[0] * sa + img.data[idx] * inv);
  img.data[idx + 1] = Math.round(color[1] * sa + img.data[idx + 1] * inv);
  img.data[idx + 2] = Math.round(color[2] * sa + img.data[idx + 2] * inv);
  img.data[idx + 3] = 255;
}

function fillRectPx(
  img: Raster,
  x: number,
  y: number,
  w: number,
  h: number,
  color: RGBA,
): void {
  const x0 = Math.max(img.x, Math.round(x));
  const y0 = Math.max(img.y, Math.round(y));
  const x1 = Math.min(img.x + img.width, Math.round(x + w));
  const y1 = Math.min(img.y + img.height, Math.round(y + h));
  if (x1 <= x0 || y1 <= y0) return;
  for (let py = y0; py < y1; py++) {
    for (let px = x0; px < x1; px++) {
      blendPixel(img, px, py, color);
    }
  }
}

function strokeRectPx(
  img: Raster,
  x: number,
  y: number,
  w: number,
  h: number,
  thickness: number,
  color: RGBA,
): void {
  const t = Math.max(1, Math.round(thickness));
  fillRectPx(img, x, y, w, t, color);
  fillRectPx(img, x, y + h - t, w, t, color);
  fillRectPx(img, x, y + t, t, Math.max(0, h - t * 2), color);
  fillRectPx(img, x + w - t, y + t, t, Math.max(0, h - t * 2), color);
}

function drawDashedVLine(
  img: Raster,
  x: number,
  y1: number,
  y2: number,
  thickness: number,
  dashPx: number,
  gapPx: number,
  color: RGBA,
): void {
  const startY = Math.max(0, Math.round(Math.min(y1, y2)));
  const endY = Math.min(img.y + img.height, Math.round(Math.max(y1, y2)));
  const t = Math.max(1, Math.round(thickness));
  const rx = Math.round(x - t / 2);
  const period = Math.max(2, Math.round(dashPx + gapPx));
  const dash = Math.max(1, Math.round(dashPx));
  for (let py = Math.max(img.y, startY); py < endY; py++) {
    if ((py - startY) % period < dash) {
      for (let dx = 0; dx < t; dx++) {
        blendPixel(img, rx + dx, py, color);
      }
    }
  }
}

function drawDashedHLine(
  img: Raster,
  y: number,
  x1: number,
  x2: number,
  thickness: number,
  dashPx: number,
  gapPx: number,
  color: RGBA,
): void {
  const startX = Math.max(0, Math.round(Math.min(x1, x2)));
  const endX = Math.min(img.x + img.width, Math.round(Math.max(x1, x2)));
  const t = Math.max(1, Math.round(thickness));
  const ry = Math.round(y - t / 2);
  const period = Math.max(2, Math.round(dashPx + gapPx));
  const dash = Math.max(1, Math.round(dashPx));
  for (let px = Math.max(img.x, startX); px < endX; px++) {
    if ((px - startX) % period < dash) {
      for (let dy = 0; dy < t; dy++) {
        blendPixel(img, px, ry + dy, color);
      }
    }
  }
}

const FALLBACK_GLYPH: readonly string[] = [
  '11111',
  '10001',
  '10001',
  '10001',
  '10001',
  '10001',
  '11111',
];

function measureBitmapText(text: string, fontScale: number): { width: number; height: number } {
  const s = Math.max(1, Math.round(fontScale));
  const codePointCount = Array.from(text).length;
  const charAdvance = 6 * s;
  return {
    width: Math.max(0, codePointCount * charAdvance - s),
    height: 7 * s,
  };
}

function truncateBitmapText(text: string, maxWidthPx: number, fontScale: number): string {
  const s = Math.max(1, Math.round(fontScale));
  const charAdvance = 6 * s;
  const maxChars = Math.max(4, Math.floor((maxWidthPx + s) / charAdvance));
  const chars = Array.from(text);
  if (chars.length <= maxChars) return text;
  return `${chars.slice(0, Math.max(1, maxChars - 3)).join('')}...`;
}

function drawBitmapText(
  img: Raster,
  text: string,
  x: number,
  y: number,
  fontScale: number,
  color: RGBA,
): void {
  const s = Math.max(1, Math.round(fontScale));
  let cursorX = Math.round(x);
  const baseY = Math.round(y);
  for (const ch of text) {
    const glyph = FONT_5X7[ch] ?? FONT_5X7[ch.toUpperCase()] ?? FALLBACK_GLYPH;
    for (let row = 0; row < 7; row++) {
      const bits = glyph[row];
      for (let col = 0; col < 5; col++) {
        if (bits[col] === '1') {
          fillRectPx(img, cursorX + col * s, baseY + row * s, s, s, color);
        }
      }
    }
    cursorX += 6 * s;
  }
}

export interface PlacedBadgeRect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

/**
 * Deterministic collision-avoiding badge placement inside `[minX..maxX, minY..maxY]`.
 * Tries above anchor, below anchor, alternating vertical nudge steps, and horizontal
 * column shifts so >= 2 badges sharing a crop or overview never stack on top of each other.
 */
export function placeRedlineBadge(params: {
  readonly anchorX: number;
  readonly anchorTop: number;
  readonly anchorBottom: number;
  readonly badgeW: number;
  readonly badgeH: number;
  readonly minX: number;
  readonly maxX: number;
  readonly minY: number;
  readonly maxY: number;
  readonly gap: number;
  readonly placed: readonly PlacedBadgeRect[];
}): PlacedBadgeRect {
  const { anchorX, anchorTop, anchorBottom, badgeW, badgeH, minX, maxX, minY, maxY, gap, placed } =
    params;
  const clampX = (x: number) => Math.max(minX, Math.min(maxX, x));
  const clampY = (y: number) => Math.max(minY, Math.min(maxY, y));
  const baseBx = clampX(anchorX);
  const stepX = badgeW + gap;
  const pad = Math.max(1, Math.round(gap * 0.5));

  const overlapArea = (cx: number, cy: number, margin: number): number => {
    let total = 0;
    for (let i = 0; i < placed.length; i++) {
      const p = placed[i];
      const ox = Math.min(cx + badgeW + margin, p.x + p.w) - Math.max(cx - margin, p.x);
      const oy = Math.min(cy + badgeH + margin, p.y + p.h) - Math.max(cy - margin, p.y);
      if (ox > 0 && oy > 0) total += ox * oy;
    }
    return total;
  };
  const overlapsAnchor = (cy: number): boolean => cy < anchorBottom && cy + badgeH > anchorTop;

  const rawAbove = anchorTop - badgeH - gap;
  const rawBelow = anchorBottom + gap;
  const xCols: number[] = [];
  for (const dx of [0, stepX, -stepX, stepX * 2, -stepX * 2]) {
    const cx = clampX(baseBx + dx);
    if (!xCols.includes(cx)) xCols.push(cx);
  }

  // Exact 1D interval slot search per X column: every free vertical slot in [minY, maxY]
  // is witnessed by {rawAbove, rawBelow, minY, maxY} or an obstacle edge +/- {gap, pad, 0}.
  const candidates: Array<readonly [number, number]> = [];
  for (let xi = 0; xi < xCols.length; xi++) {
    const cx = xCols[xi];
    const seenY = new Set<number>();
    const ys: number[] = [];
    const addY = (y: number) => {
      const cy = clampY(y);
      if (!seenY.has(cy)) {
        seenY.add(cy);
        ys.push(cy);
      }
    };
    addY(rawAbove);
    addY(rawBelow);
    for (let pi = 0; pi < placed.length; pi++) {
      const p = placed[pi];
      if (cx + badgeW + pad <= p.x || cx - pad >= p.x + p.w) continue;
      addY(p.y - badgeH - gap);
      addY(p.y + p.h + gap);
      addY(p.y - badgeH - pad);
      addY(p.y + p.h + pad);
      addY(p.y - badgeH);
      addY(p.y + p.h);
    }
    addY(minY);
    addY(maxY);
    ys.sort((a, b) => {
      const oa = overlapsAnchor(a) ? 1 : 0;
      const ob = overlapsAnchor(b) ? 1 : 0;
      if (oa !== ob) return oa - ob;
      const da = Math.min(Math.abs(a - rawAbove), Math.abs(a - rawBelow));
      const db = Math.min(Math.abs(b - rawAbove), Math.abs(b - rawBelow));
      return da - db || a - b;
    });
    for (let yi = 0; yi < ys.length; yi++) candidates.push([cx, ys[yi]]);
  }

  for (let i = 0; i < candidates.length; i++) {
    const [cx, cy] = candidates[i];
    if (overlapArea(cx, cy, pad) === 0) return { x: cx, y: cy, w: badgeW, h: badgeH };
  }
  for (let i = 0; i < candidates.length; i++) {
    const [cx, cy] = candidates[i];
    if (overlapArea(cx, cy, 0) === 0) return { x: cx, y: cy, w: badgeW, h: badgeH };
  }
  let bestX = baseBx;
  let bestY = clampY(rawAbove);
  let bestArea = Number.POSITIVE_INFINITY;
  for (let i = 0; i < candidates.length; i++) {
    const [cx, cy] = candidates[i];
    const area = overlapArea(cx, cy, 0);
    if (area < bestArea) {
      bestArea = area;
      bestX = cx;
      bestY = cy;
    }
  }
  return { x: bestX, y: bestY, w: badgeW, h: badgeH };
}

/**
 * Draws dual-color blue/red alignment rails, optical pill ink bounds, and pixel-delta callouts
 * directly onto a cloned PixelImage without requiring a browser DOM or native addon.
 */
export function drawRedlineOnPixelImage(
  source: PixelImage,
  dto: OverlayDto,
  options: OffscreenRedlineOptions = {},
): PixelImage {
  const img = clonePixelImage(source);
  paintRedline({ ...img, x: 0, y: 0 }, source, dto, options);
  return img;
}

function paintRedline(
  img: Raster,
  frame: PixelImage,
  dto: OverlayDto,
  options: OffscreenRedlineOptions,
): void {
  const scale = Math.max(0.5, options.scaleFactor ?? 1);
  const showGlobalRails = options.showGlobalRails ?? true;
  const minWeight = options.minGlobalRailWeight ?? 2;
  const showHud = options.showHud ?? true;
  const focusClip = options.focusClip;

  const toPx = (logical: number) => logical * scale;
  const clipLeftPx = focusClip ? toPx(focusClip.x) : 0;
  const clipTopPx = focusClip ? toPx(focusClip.y) : 0;
  const clipRightPx = focusClip ? toPx(focusClip.x + focusClip.width) : frame.width;
  const clipBottomPx = focusClip ? toPx(focusClip.y + focusClip.height) : frame.height;

  // 1. Global subtle blue dashed rails
  if (showGlobalRails) {
    const railColor: RGBA = [37, 99, 235, 68];
    const dash = Math.max(3, Math.round(4 * scale));
    const drawnX = new Set<number>();
    for (const rail of dto.xRails) {
      if (rail.weight < minWeight) continue;
      const rx = Math.round(toPx(rail.coord));
      if (drawnX.has(rx)) continue;
      drawnX.add(rx);
      drawDashedVLine(img, rx, 0, frame.height, Math.max(1, scale * 0.8), dash, dash, railColor);
    }

    const drawnY = new Set<number>();
    for (const rail of dto.yRails) {
      if (rail.weight < minWeight) continue;
      const ry = Math.round(toPx(rail.coord));
      if (drawnY.has(ry)) continue;
      drawnY.add(ry);
      drawDashedHLine(img, ry, 0, frame.width, Math.max(1, scale * 0.8), dash, dash, railColor);
    }
  }

  // 1b. Subtle active-layer trigger & surface context bounds (overview mode)
  if (!focusClip && dto.layer) {
    const ctxDash = Math.max(3, Math.round(4 * scale));
    const ctxThick = Math.max(1, Math.round(1.5 * scale));
    if (dto.layer.triggerRect) {
      const tr = dto.layer.triggerRect;
      const trigBlue: RGBA = [37, 99, 235, 190];
      drawDashedHLine(img, toPx(tr.top), toPx(tr.left), toPx(tr.right), ctxThick, ctxDash, ctxDash, trigBlue);
      drawDashedHLine(img, toPx(tr.bottom), toPx(tr.left), toPx(tr.right), ctxThick, ctxDash, ctxDash, trigBlue);
      drawDashedVLine(img, toPx(tr.left), toPx(tr.top), toPx(tr.bottom), ctxThick, ctxDash, ctxDash, trigBlue);
      drawDashedVLine(img, toPx(tr.right), toPx(tr.top), toPx(tr.bottom), ctxThick, ctxDash, ctxDash, trigBlue);
    }
    if (dto.layer.surfaceRect) {
      const sr = dto.layer.surfaceRect;
      const surfAmber: RGBA = [217, 119, 6, 170];
      drawDashedHLine(img, toPx(sr.top), toPx(sr.left), toPx(sr.right), ctxThick, ctxDash, ctxDash, surfAmber);
      drawDashedHLine(img, toPx(sr.bottom), toPx(sr.left), toPx(sr.right), ctxThick, ctxDash, ctxDash, surfAmber);
      drawDashedVLine(img, toPx(sr.left), toPx(sr.top), toPx(sr.bottom), ctxThick, ctxDash, ctxDash, surfAmber);
      drawDashedVLine(img, toPx(sr.right), toPx(sr.top), toPx(sr.bottom), ctxThick, ctxDash, ctxDash, surfAmber);
    }
  }

  // 2. Per-finding highlights, rails & optical rulers (Pass 1); queue badges for topmost Pass 2
  const maxFindings = Math.min(dto.findings.length, 40);
  const strokeThick = Math.max(1, Math.round((focusClip ? 2 : 1.5) * scale));
  const fontScale = Math.max(1, Math.round(scale >= 2.5 ? 2 : scale >= 1.5 ? 2 : 1));
  const padX = Math.round(5 * scale);
  const padY = Math.round(3 * scale);
  const placedBadges: PlacedBadgeRect[] = [];
  const badgeQueue: Array<{
    readonly rect: PlacedBadgeRect;
    readonly label: string;
    readonly bgColor: RGBA;
  }> = [];

  for (let i = 0; i < maxFindings; i++) {
    const f = dto.findings[i];
    const isErr = f.severity === 'error';
    const strokeRgba: RGBA = isErr ? [220, 38, 38, 255] : [217, 119, 6, 255];
    const fillRgba: RGBA = isErr ? [220, 38, 38, 30] : [217, 119, 6, 30];
    const blueStroke: RGBA = [37, 99, 235, 235];
    const blueFill: RGBA = [37, 99, 235, 22];

    if (f.axis === 'optical' && f.opticalMetrics) {
      const om = f.opticalMetrics;
      const p = om.pillRect;
      const ink = om.inkRect;

      // Visual capsule/field outer bounds (blue)
      fillRectPx(img, toPx(p.left), toPx(p.top), toPx(p.width), toPx(p.height), blueFill);
      strokeRectPx(img, toPx(p.left), toPx(p.top), toPx(p.width), toPx(p.height), strokeThick, blueStroke);

      // Actual glyph ink bounds (vivid red/amber)
      fillRectPx(img, toPx(ink.left), toPx(ink.top), toPx(ink.width), toPx(ink.height), fillRgba);
      strokeRectPx(
        img,
        toPx(ink.left),
        toPx(ink.top),
        toPx(ink.width),
        toPx(ink.height),
        Math.max(1, Math.round(1.5 * scale)),
        strokeRgba,
      );

      const capHalf = Math.max(3, Math.round(4 * scale));
      const rulerThick = Math.max(1, Math.round(1.5 * scale));
      const cyanColor: RGBA = [14, 165, 233, 255];

      // Separated icon box + icon-text alignment centerlines & gap band
      if (om.iconRect) {
        const ic = om.iconRect;
        const purpleStroke: RGBA = [139, 92, 246, 255];
        const purpleFill: RGBA = [139, 92, 246, 36];
        fillRectPx(img, toPx(ic.left), toPx(ic.top), toPx(ic.width), toPx(ic.height), purpleFill);
        strokeRectPx(img, toPx(ic.left), toPx(ic.top), toPx(ic.width), toPx(ic.height), rulerThick, purpleStroke);

        if (f.rule === 'icon-text-misalign') {
          const x1 = toPx(Math.min(ic.left, ink.left) - 4);
          const x2 = toPx(Math.max(ic.right, ink.right) + 4);
          drawDashedHLine(img, toPx(ic.midY), x1, x2, rulerThick, Math.max(2, Math.round(3 * scale)), Math.max(2, Math.round(2 * scale)), purpleStroke);
          drawDashedHLine(img, toPx(ink.midY), x1, x2, rulerThick, Math.max(2, Math.round(3 * scale)), Math.max(2, Math.round(2 * scale)), strokeRgba);
        }
        if (f.rule === 'icon-text-gap-drift' && typeof om.iconTextGap === 'number' && om.iconTextGap > 0) {
          const gapL = om.iconPosition === 'right' ? ink.right : ic.right;
          const gapR = om.iconPosition === 'right' ? ic.left : ink.left;
          fillRectPx(img, toPx(gapL), toPx(Math.min(ic.top, ink.top)), toPx(Math.max(1, gapR - gapL)), toPx(Math.max(ic.bottom, ink.bottom) - Math.min(ic.top, ink.top)), [245, 158, 11, 80]);
        }
      }

      // Horizontal left/right gap rulers (for horizontal asymmetry, field inset, or overflow)
      const isHorizOptical =
        f.rule === 'pill-text-horizontal-asymmetry' ||
        f.rule === 'field-group-text-inset-drift' ||
        f.rule === 'content-clipped-or-overflow';
      if (isHorizOptical) {
        const rulerY = Math.round(toPx(ink.midY));
        const leftSpan = f.rule === 'field-group-text-inset-drift' ? om.textLeftInset : om.leftGap;
        fillRectPx(img, toPx(p.left), rulerY - Math.floor(rulerThick / 2), Math.max(1, toPx(leftSpan)), rulerThick, cyanColor);
        fillRectPx(img, toPx(p.left), rulerY - capHalf, rulerThick, capHalf * 2, cyanColor);
        if (f.rule !== 'field-group-text-inset-drift') {
          const rightStart = p.right - om.rightGap;
          fillRectPx(img, toPx(rightStart), rulerY - Math.floor(rulerThick / 2), Math.max(1, toPx(om.rightGap)), rulerThick, strokeRgba);
          fillRectPx(img, toPx(p.right) - rulerThick, rulerY - capHalf, rulerThick, capHalf * 2, strokeRgba);
        } else {
          const dash = Math.max(3, Math.round(4 * scale));
          drawDashedVLine(img, toPx(ink.left), focusClip ? clipTopPx : toPx(Math.min(f.anchorRect.top, p.top) - 8), focusClip ? clipBottomPx : toPx(Math.max(f.anchorRect.bottom, p.bottom) + 8), rulerThick, dash, dash, strokeRgba);
        }
      }

      // Top & bottom optical gap rulers inside the capsule at ink midX
      if (f.rule !== 'pill-text-horizontal-asymmetry' && f.rule !== 'icon-text-gap-drift' &&
          f.rule !== 'icon-text-contact' && f.rule !== 'field-group-text-inset-drift') {
        const rulerX = Math.round(toPx(ink.midX));
        fillRectPx(img, rulerX - Math.floor(rulerThick / 2), toPx(p.top), rulerThick, Math.max(1, toPx(om.topGap)), cyanColor);
        fillRectPx(img, rulerX - capHalf, toPx(p.top), capHalf * 2, rulerThick, cyanColor);
        fillRectPx(img, rulerX - Math.floor(rulerThick / 2), toPx(ink.bottom), rulerThick, Math.max(1, toPx(om.bottomGap)), strokeRgba);
        fillRectPx(img, rulerX - capHalf, toPx(p.bottom) - rulerThick, capHalf * 2, rulerThick, strokeRgba);
      }

      // Highlight anchor box in blue if distinct from subject
      const a = f.anchorRect;
      const isDistinctAnchor =
        Math.abs(a.left - f.subjectRect.left) > 1 ||
        Math.abs(a.top - f.subjectRect.top) > 1 ||
        Math.abs(a.width - f.subjectRect.width) > 1 ||
        Math.abs(a.height - f.subjectRect.height) > 1;
      if (isDistinctAnchor) {
        fillRectPx(img, toPx(a.left), toPx(a.top), toPx(a.width), toPx(a.height), blueFill);
        strokeRectPx(img, toPx(a.left), toPx(a.top), toPx(a.width), toPx(a.height), strokeThick, blueStroke);
      }
    } else if (f.spacingMetrics) {
      const sm = f.spacingMetrics;
      const a = f.anchorRect;
      const s = f.subjectRect;
      const dash = Math.max(4, Math.round(5 * scale));
      const gap = Math.max(2, Math.round(3 * scale));
      const guideThick = Math.max(1, Math.round(1.5 * scale));
      const cyanFill: RGBA = [14, 165, 233, 48];
      const cyanStroke: RGBA = [14, 165, 233, 235];
      const highlightFill: RGBA = isErr ? [220, 38, 38, 96] : [217, 119, 6, 84];

      if (sm.kind === 'safe-area') {
        if (sm.highlightRect) {
          const hr = sm.highlightRect;
          fillRectPx(img, toPx(hr.left), toPx(hr.top), toPx(hr.width), toPx(hr.height), [220, 38, 38, 42]);
        }
        if (typeof sm.safeAreaLineY === 'number') {
          drawDashedHLine(img, toPx(sm.safeAreaLineY), clipLeftPx, clipRightPx, Math.max(2, guideThick), dash, gap, strokeRgba);
        }
        if (typeof sm.safeAreaLineX === 'number') {
          drawDashedVLine(img, toPx(sm.safeAreaLineX), clipTopPx, clipBottomPx, Math.max(2, guideThick), dash, gap, strokeRgba);
        }
        fillRectPx(img, toPx(s.left), toPx(s.top), toPx(s.width), toPx(s.height), fillRgba);
        strokeRectPx(img, toPx(s.left), toPx(s.top), toPx(s.width), toPx(s.height), strokeThick, strokeRgba);
      } else if (sm.kind === 'touch-target') {
        const expected = sm.expectedPx ?? 44;
        const targetW = Math.max(s.width, expected);
        const targetH = Math.max(s.height, expected);
        const tx = s.midX - targetW / 2;
        const ty = s.midY - targetH / 2;
        drawDashedHLine(img, toPx(ty), toPx(tx), toPx(tx + targetW), guideThick, dash, gap, blueStroke);
        drawDashedHLine(img, toPx(ty + targetH), toPx(tx), toPx(tx + targetW), guideThick, dash, gap, blueStroke);
        drawDashedVLine(img, toPx(tx), toPx(ty), toPx(ty + targetH), guideThick, dash, gap, blueStroke);
        drawDashedVLine(img, toPx(tx + targetW), toPx(ty), toPx(ty + targetH), guideThick, dash, gap, blueStroke);
        fillRectPx(img, toPx(s.left), toPx(s.top), toPx(s.width), toPx(s.height), fillRgba);
        strokeRectPx(img, toPx(s.left), toPx(s.top), toPx(s.width), toPx(s.height), strokeThick, strokeRgba);
      } else if (f.rule === 'popover-viewport-overflow') {
        fillRectPx(img, toPx(s.left), toPx(s.top), toPx(s.width), toPx(s.height), fillRgba);
        strokeRectPx(img, toPx(s.left), toPx(s.top), toPx(s.width), toPx(s.height), strokeThick, strokeRgba);
        if (sm.highlightRect && sm.highlightRect.width > 0 && sm.highlightRect.height > 0) {
          const hr = sm.highlightRect;
          fillRectPx(img, toPx(hr.left), toPx(hr.top), toPx(hr.width), toPx(hr.height), [220, 38, 38, 128]);
          strokeRectPx(img, toPx(hr.left), toPx(hr.top), toPx(hr.width), toPx(hr.height), Math.max(2, guideThick), strokeRgba);
        }
        if (sm.direction === 'left' || sm.direction === 'right') {
          const edgeX = sm.direction === 'left' ? 1 : frame.width - 2;
          drawDashedVLine(img, edgeX, clipTopPx, clipBottomPx, Math.max(2, guideThick), dash, gap, strokeRgba);
        } else if (sm.direction === 'top' || sm.direction === 'bottom') {
          const edgeY = sm.direction === 'top' ? 1 : frame.height - 2;
          drawDashedHLine(img, edgeY, clipLeftPx, clipRightPx, Math.max(2, guideThick), dash, gap, strokeRgba);
        }
      } else {
        // Anchor (blue) & subject (red/amber)
        fillRectPx(img, toPx(a.left), toPx(a.top), toPx(a.width), toPx(a.height), blueFill);
        strokeRectPx(img, toPx(a.left), toPx(a.top), toPx(a.width), toPx(a.height), strokeThick, blueStroke);
        fillRectPx(img, toPx(s.left), toPx(s.top), toPx(s.width), toPx(s.height), fillRgba);
        strokeRectPx(img, toPx(s.left), toPx(s.top), toPx(s.width), toPx(s.height), strokeThick, strokeRgba);

        if (sm.secondaryRect && sm.secondaryRect.width > 0 && sm.secondaryRect.height > 0) {
          const sr = sm.secondaryRect;
          fillRectPx(img, toPx(sr.left), toPx(sr.top), toPx(sr.width), toPx(sr.height), cyanFill);
          strokeRectPx(img, toPx(sr.left), toPx(sr.top), toPx(sr.width), toPx(sr.height), Math.max(1, Math.round(scale)), cyanStroke);
        }
        if (sm.highlightRect && sm.highlightRect.width > 0 && sm.highlightRect.height > 0) {
          const hr = sm.highlightRect;
          fillRectPx(img, toPx(hr.left), toPx(hr.top), toPx(hr.width), toPx(hr.height), highlightFill);
          strokeRectPx(img, toPx(hr.left), toPx(hr.top), toPx(hr.width), toPx(hr.height), guideThick, strokeRgba);
          // Dimension line across gap/padding band
          const cap = Math.max(3, Math.round(4 * scale));
          if (sm.kind === 'gap' && sm.direction === 'horizontal') {
            const cy = Math.round(toPx(hr.midY));
            fillRectPx(img, toPx(hr.left), cy - Math.floor(guideThick / 2), Math.max(1, toPx(hr.width)), guideThick, strokeRgba);
            fillRectPx(img, toPx(hr.left), cy - cap, guideThick, cap * 2, strokeRgba);
            fillRectPx(img, toPx(hr.right) - guideThick, cy - cap, guideThick, cap * 2, strokeRgba);
          } else if (sm.kind === 'gap' && sm.direction === 'vertical') {
            const cx = Math.round(toPx(hr.midX));
            fillRectPx(img, cx - Math.floor(guideThick / 2), toPx(hr.top), guideThick, Math.max(1, toPx(hr.height)), strokeRgba);
            fillRectPx(img, cx - cap, toPx(hr.top), cap * 2, guideThick, strokeRgba);
            fillRectPx(img, cx - cap, toPx(hr.bottom) - guideThick, cap * 2, guideThick, strokeRgba);
          }
        }
      }
    } else {
      // Standard X / Y / Size rail finding
      const a = f.anchorRect;
      fillRectPx(img, toPx(a.left), toPx(a.top), toPx(a.width), toPx(a.height), blueFill);
      strokeRectPx(img, toPx(a.left), toPx(a.top), toPx(a.width), toPx(a.height), strokeThick, blueStroke);

      const s = f.subjectRect;
      fillRectPx(img, toPx(s.left), toPx(s.top), toPx(s.width), toPx(s.height), fillRgba);
      strokeRectPx(img, toPx(s.left), toPx(s.top), toPx(s.width), toPx(s.height), strokeThick, strokeRgba);

      const dash = Math.max(4, Math.round(5 * scale));
      const gap = Math.max(2, Math.round(3 * scale));
      const guideThick = Math.max(1, Math.round(1.5 * scale));
      if (typeof f.railCoord === 'number') {
        if (f.axis === 'x') {
          const rx = toPx(f.railCoord);
          const y1 = focusClip ? clipTopPx : Math.max(0, toPx(Math.min(a.top, s.top) - 16));
          const y2 = focusClip ? clipBottomPx : Math.min(frame.height, toPx(Math.max(a.bottom, s.bottom) + 16));
          drawDashedVLine(img, rx, y1, y2, guideThick, dash, gap, strokeRgba);
        } else {
          const ry = toPx(f.railCoord);
          const x1 = focusClip ? clipLeftPx : Math.max(0, toPx(Math.min(a.left, s.left) - 16));
          const x2 = focusClip ? clipRightPx : Math.min(frame.width, toPx(Math.max(a.right, s.right) + 16));
          drawDashedHLine(img, ry, x1, x2, guideThick, dash, gap, strokeRgba);
        }
      } else if (f.axis === 'size') {
        const x1 = focusClip ? clipLeftPx : Math.max(0, toPx(Math.min(a.left, s.left) - 12));
        const x2 = focusClip ? clipRightPx : Math.min(frame.width, toPx(Math.max(a.right, s.right) + 12));
        drawDashedHLine(img, toPx(a.top), x1, x2, guideThick, dash, gap, strokeRgba);
        drawDashedHLine(img, toPx(a.bottom), x1, x2, guideThick, dash, gap, strokeRgba);
      }
    }

    // Badge callout (strictly clamped inside focusClip; precomputed in buildOverlayDto)
    const label = f.badgeText;

    const margin = Math.round(6 * scale);
    const maxBadgeW = Math.max(48, Math.floor(clipRightPx - clipLeftPx - margin * 2));
    const fittedLabel = truncateBitmapText(label, Math.max(24, maxBadgeW - padX * 2), fontScale);
    const textDim = measureBitmapText(fittedLabel, fontScale);
    const badgeW = Math.min(maxBadgeW, textDim.width + padX * 2);
    const badgeH = textDim.height + padY * 2;
    const refBox = f.opticalMetrics ? f.opticalMetrics.pillRect : f.subjectRect;
    const placedBadge = placeRedlineBadge({
      anchorX: toPx(refBox.left),
      anchorTop: toPx(refBox.top),
      anchorBottom: toPx(refBox.bottom),
      badgeW,
      badgeH,
      minX: clipLeftPx + margin,
      maxX: Math.max(clipLeftPx + margin, clipRightPx - badgeW - margin),
      minY: clipTopPx + margin,
      maxY: Math.max(clipTopPx + margin, clipBottomPx - badgeH - margin),
      gap: Math.max(3, Math.round(4 * scale)),
      placed: placedBadges,
    });
    placedBadges.push(placedBadge);
    badgeQueue.push({ rect: placedBadge, label: fittedLabel, bgColor: strokeRgba });
  }

  // 2b. Dedicated topmost badge pass AFTER all highlight boxes/outlines so borders never strike through text
  for (let i = 0; i < badgeQueue.length; i++) {
    const b = badgeQueue[i];
    fillRectPx(img, b.rect.x, b.rect.y, b.rect.w, b.rect.h, b.bgColor);
    drawBitmapText(
      img,
      b.label,
      b.rect.x + padX,
      b.rect.y + padY,
      fontScale,
      [255, 255, 255, 255],
    );
  }

  // 3. Compact bottom-right telemetry HUD (full-page overview only; precomputed in buildOverlayDto)
  if (showHud) {
    const hud = dto.hudTitle;
    const dim = measureBitmapText(hud, fontScale);
    const hudW = dim.width + padX * 2;
    const hudH = dim.height + padY * 2;
    const margin = Math.round(10 * scale);
    const hx = Math.max(margin, frame.width - hudW - margin);
    const hy = Math.max(margin, frame.height - hudH - margin);
    fillRectPx(img, hx, hy, hudW, hudH, [15, 23, 42, 224]);
    drawBitmapText(img, hud, hx + padX, hy + padY, fontScale, [248, 250, 252, 255]);
  }
}

/**
 * Renders a full-screen redline overlay PNG directly from a raw PNG buffer.
 */
export function renderRedlinePngBuffer(
  rawPng: Buffer,
  dto: OverlayDto,
  options: OffscreenRedlineOptions = {},
): Buffer {
  const decoded = decodePng(rawPng);
  const painted = drawRedlineOnPixelImage(decoded, dto, options);
  return encodePng(painted);
}

/**
 * Renders a focused local crop PNG with redline annotations directly from an already-decoded PixelImage.
 */
export function renderFindingCropPngFromImage(
  source: PixelImage,
  dto: OverlayDto,
  clip: CropRect,
  scaleFactor = 1,
): Buffer {
  const x = Math.max(0, Math.min(source.width - 1, Math.round(clip.x * scaleFactor)));
  const y = Math.max(0, Math.min(source.height - 1, Math.round(clip.y * scaleFactor)));
  const width = Math.max(1, Math.min(source.width - x, Math.round(clip.width * scaleFactor)));
  const height = Math.max(1, Math.min(source.height - y, Math.round(clip.height * scaleFactor)));
  const margin = Math.ceil(2 * scaleFactor);
  const left = Math.max(0, x - margin);
  const top = Math.max(0, y - margin);
  const local = cropPixelImage(source, {
    x: left,
    y: top,
    width: x + width + margin - left,
    height: y + height + margin - top,
  });
  paintRedline({ ...local, x: left, y: top }, source, dto, {
    scaleFactor,
    showGlobalRails: false,
    showHud: false,
    focusClip: clip,
  });
  return encodePng(cropPixelImage(local, { x: x - left, y: y - top, width, height }));
}
