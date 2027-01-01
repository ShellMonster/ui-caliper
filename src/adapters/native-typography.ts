import { round2 } from '../core/geometry.js';
import { buildSpatialIndex, querySpatialBounded } from '../core/spatial-index.js';
import {
  classifyTextScript,
  classifyTypographyRole,
  MAX_TYPOGRAPHY_SAMPLES,
} from '../core/typography-roles.js';
import type { VisualAtom } from '../core/types/atom.js';
import type { BoxRect } from '../core/types/bounds.js';
import type {
  TypographySample,
  TypographySemanticRole,
  TypographySource,
  TypographyUnit,
} from '../core/types/typography.js';
import { makeLogicalBoxRect } from './native-bounds-evidence.js';

export const MAX_NATIVE_TYPOGRAPHY_FONT_SIZE = 512;
export const MAX_NATIVE_TYPOGRAPHY_LINE_HEIGHT = 1024;
export const MAX_NATIVE_TYPOGRAPHY_LINE_COUNT = 2000;
export const MAX_NATIVE_SEPARATOR_RECTS = 64;
export const MAX_NATIVE_LABEL_LEN = 128;
export const MAX_NATIVE_COORD = 1_000_000;

const STRICT_NUMBER_RE = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;
const STRICT_INT_RE = /^[+-]?\d+$/;

export interface ParsedNativeTypography {
  readonly fontSize: number;
  readonly fontWeight?: number;
  readonly lineHeight?: number;
  readonly textColorRgb?: readonly [number, number, number];
  readonly lineCount?: number;
  readonly firstLineBaseline?: number;
  readonly fontScale?: number;
  readonly dynamicScaleLocked?: boolean;
}

/**
 * Strictly reads an own data property (rejects inherited prototype properties and getters).
 */
export function readOwnDataProp(obj: Record<string, unknown>, key: string): unknown {
  if (!Object.hasOwn(obj, key)) return undefined;
  const desc = Object.getOwnPropertyDescriptor(obj, key);
  if (!desc || !('value' in desc)) return undefined;
  return desc.value;
}

export function ownStringAttr(attrs: Readonly<Record<string, string>>, key: string): string | undefined {
  const v = readOwnDataProp(attrs as Record<string, unknown>, key);
  return typeof v === 'string' ? v : undefined;
}

export function parseNativeAlpha(raw: string | undefined): number {
  if (raw === undefined) return 1;
  const t = raw.trim();
  if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(t)) return 0;
  const n = Number(t);
  return Number.isFinite(n) && n >= 0 && n <= 1 ? n : 0;
}

function parseStrictFinite(raw: unknown): number | undefined {
  let n: number;
  if (typeof raw === 'number') {
    n = raw;
  } else if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed || !STRICT_NUMBER_RE.test(trimmed)) return undefined;
    n = Number(trimmed);
  } else {
    return undefined;
  }
  return Number.isFinite(n) ? n : undefined;
}

function parseFiniteInRange(
  raw: unknown,
  minExclusive: number,
  maxInclusive: number,
): number | undefined {
  const n = parseStrictFinite(raw);
  if (n === undefined) return undefined;
  const r = round2(n);
  if (!Number.isFinite(r) || r <= minExclusive || r > maxInclusive) return undefined;
  return r;
}

function parseIntInRange(
  raw: unknown,
  minInclusive: number,
  maxInclusive: number,
): number | undefined {
  let n: number;
  if (typeof raw === 'number') {
    n = raw;
  } else if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed || !STRICT_INT_RE.test(trimmed)) return undefined;
    n = Number(trimmed);
  } else {
    return undefined;
  }
  if (!Number.isFinite(n) || !Number.isInteger(n) || n < minInclusive || n > maxInclusive) {
    return undefined;
  }
  return n;
}

/** Parses `#RGB`, `#RRGGBB`, `#AARRGGBB`, or `[r,g,b]` into RGB tuple (skips transparent alpha <= 2). */
export function parseNativeColorRgb(raw: unknown): readonly [number, number, number] | undefined {
  if (Array.isArray(raw) && raw.length >= 3) {
    const d0 = Object.getOwnPropertyDescriptor(raw, '0');
    const d1 = Object.getOwnPropertyDescriptor(raw, '1');
    const d2 = Object.getOwnPropertyDescriptor(raw, '2');
    if (!d0 || !('value' in d0) || !d1 || !('value' in d1) || !d2 || !('value' in d2)) {
      return undefined;
    }
    const r = d0.value;
    const g = d1.value;
    const b = d2.value;
    if (
      typeof r === 'number' && typeof g === 'number' && typeof b === 'number' &&
      Number.isInteger(r) && Number.isInteger(g) && Number.isInteger(b) &&
      r >= 0 && r <= 255 && g >= 0 && g <= 255 && b >= 0 && b <= 255
    ) {
      return [r, g, b];
    }
    return undefined;
  }
  if (typeof raw !== 'string') return undefined;
  const t = raw.trim();
  if (/^#[0-9a-fA-F]{6}$/.test(t)) {
    return [
      Number.parseInt(t.slice(1, 3), 16),
      Number.parseInt(t.slice(3, 5), 16),
      Number.parseInt(t.slice(5, 7), 16),
    ];
  }
  if (/^#[0-9a-fA-F]{8}$/.test(t)) {
    const a = Number.parseInt(t.slice(1, 3), 16);
    if (a <= 2) return undefined;
    return [
      Number.parseInt(t.slice(3, 5), 16),
      Number.parseInt(t.slice(5, 7), 16),
      Number.parseInt(t.slice(7, 9), 16),
    ];
  }
  if (/^#[0-9a-fA-F]{3}$/.test(t)) {
    return [
      Number.parseInt(t[1] + t[1], 16),
      Number.parseInt(t[2] + t[2], 16),
      Number.parseInt(t[3] + t[3], 16),
    ];
  }
  return undefined;
}

const RGB_COMMA_RE =
  /^rgba?\(\s*([+-]?(?:\d+(?:\.\d*)?|\.\d+)%?)\s*,\s*([+-]?(?:\d+(?:\.\d*)?|\.\d+)%?)\s*,\s*([+-]?(?:\d+(?:\.\d*)?|\.\d+)%?)(?:\s*,\s*([+-]?(?:\d+(?:\.\d*)?|\.\d+)%?))?\s*\)$/i;
const RGB_SPACE_RE =
  /^rgba?\(\s*([+-]?(?:\d+(?:\.\d*)?|\.\d+)%?)\s+([+-]?(?:\d+(?:\.\d*)?|\.\d+)%?)\s+([+-]?(?:\d+(?:\.\d*)?|\.\d+)%?)(?:\s*\/\s*([+-]?(?:\d+(?:\.\d*)?|\.\d+)%?))?\s*\)$/i;

function isValidRgbChannel(token: string): boolean {
  if (token.endsWith('%')) {
    const n = Number(token.slice(0, -1));
    return Number.isFinite(n) && n >= 0 && n <= 100;
  }
  const n = Number(token);
  return Number.isFinite(n) && n >= 0 && n <= 255;
}

function parseCssAlphaToken(token: string | undefined): number | undefined {
  if (token === undefined) return 1;
  if (token.endsWith('%')) {
    const n = Number(token.slice(0, -1));
    return Number.isFinite(n) && n >= 0 && n <= 100 ? n / 100 : undefined;
  }
  const n = Number(token);
  return Number.isFinite(n) && n >= 0 && n <= 1 ? n : undefined;
}

/**
 * Parses the alpha channel in `[0, 1]` from a native/CSS color string (`transparent`, `#RGB`,
 * `#RRGGBB`, 8-digit hex `#AARRGGBB` (Android `'argb'`) or `#RRGGBBAA` (CSS/iOS `'rgba'`),
 * legacy `rgb(r,g,b)` / `rgba(r,g,b,a)`, or CSS Color 4 `rgb(r g b / a)` / `rgba(r g b / a%)`).
 * Returns `undefined` when unparseable.
 */
export function parseNativeColorAlpha(
  raw: unknown,
  hex8Order: 'argb' | 'rgba' = 'argb',
): number | undefined {
  if (typeof raw !== 'string') return undefined;
  const t = raw.trim();
  if (t.length === 0) return undefined;
  if (t.toLowerCase() === 'transparent') return 0;
  if (/^#[0-9a-fA-F]{3}$/.test(t) || /^#[0-9a-fA-F]{6}$/.test(t)) return 1;
  if (/^#[0-9a-fA-F]{8}$/.test(t)) {
    const alphaHex = hex8Order === 'rgba' ? t.slice(7, 9) : t.slice(1, 3);
    return Number.parseInt(alphaHex, 16) / 255;
  }
  const match = RGB_COMMA_RE.exec(t) ?? RGB_SPACE_RE.exec(t);
  if (match) {
    if (
      !isValidRgbChannel(match[1]) ||
      !isValidRgbChannel(match[2]) ||
      !isValidRgbChannel(match[3])
    ) {
      return undefined;
    }
    return parseCssAlphaToken(match[4]);
  }
  return undefined;
}

/**
 * Returns `true` ONLY when a color string explicitly encodes alpha === 1 (`#RGB`, `#RRGGBB`,
 * opaque 8-digit hex, `rgb(...)`, or `rgba(..., 1)`).
 * Rejects translucent colors such as `#80222222` or `rgba(0,0,0,0.4)` so partially transparent
 * overlays never prune hidden siblings.
 */
export function isExplicitlyOpaqueNativeColor(
  raw: unknown,
  hex8Order: 'argb' | 'rgba' = 'argb',
): boolean {
  return parseNativeColorAlpha(raw, hex8Order) === 1;
}

/**
 * Prototype-safe parser for optional JSON `typography` objects shared by iOS and macOS adapters.
 * Never fabricates font-size from box height; returns `undefined` when missing or invalid.
 */
export function parseNativeTypographyObject(
  raw: unknown,
  divisor = 1,
): ParsedNativeTypography | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const proto = Object.getPrototypeOf(raw);
  if (proto !== Object.prototype && proto !== null) return undefined;
  const obj = raw as Record<string, unknown>;
  const scale = Number.isFinite(divisor) && divisor > 0 ? divisor : 1;

  const rawFs = parseFiniteInRange(
    readOwnDataProp(obj, 'fontSize') ??
      readOwnDataProp(obj, 'fontSizePt') ??
      readOwnDataProp(obj, 'fontSizeDp'),
    0,
    MAX_NATIVE_TYPOGRAPHY_FONT_SIZE * scale,
  );
  if (rawFs === undefined) return undefined;
  const fontSize = round2(rawFs / scale);
  if (!Number.isFinite(fontSize) || fontSize < 0.5 || fontSize > MAX_NATIVE_TYPOGRAPHY_FONT_SIZE) {
    return undefined;
  }

  const fontWeight = parseIntInRange(readOwnDataProp(obj, 'fontWeight'), 100, 1000);
  const rawLh = parseFiniteInRange(
    readOwnDataProp(obj, 'lineHeight') ??
      readOwnDataProp(obj, 'lineHeightPt') ??
      readOwnDataProp(obj, 'lineHeightDp'),
    0,
    MAX_NATIVE_TYPOGRAPHY_LINE_HEIGHT * scale,
  );
  const scaledLh = rawLh !== undefined ? round2(rawLh / scale) : undefined;
  const lineHeight =
    scaledLh !== undefined &&
    Number.isFinite(scaledLh) &&
    scaledLh > 0 &&
    scaledLh <= MAX_NATIVE_TYPOGRAPHY_LINE_HEIGHT
      ? scaledLh
      : undefined;
  const textColorRgb =
    parseNativeColorRgb(readOwnDataProp(obj, 'textColorRgb')) ??
    parseNativeColorRgb(readOwnDataProp(obj, 'textColorHex')) ??
    parseNativeColorRgb(readOwnDataProp(obj, 'textColor'));
  const lineCount = parseIntInRange(
    readOwnDataProp(obj, 'lineCount'),
    1,
    MAX_NATIVE_TYPOGRAPHY_LINE_COUNT,
  );
  const rawBase = parseStrictFinite(readOwnDataProp(obj, 'firstLineBaseline'));
  const scaledBase = rawBase !== undefined ? round2(rawBase / scale) : undefined;
  const firstLineBaseline =
    scaledBase !== undefined && Number.isFinite(scaledBase) && Math.abs(scaledBase) <= MAX_NATIVE_COORD
      ? scaledBase
      : undefined;
  const fontScale = parseFiniteInRange(readOwnDataProp(obj, 'fontScale'), 0, 10);
  const rawLocked = readOwnDataProp(obj, 'dynamicScaleLocked');
  const dynamicScaleLocked = typeof rawLocked === 'boolean' ? rawLocked : undefined;

  return {
    fontSize,
    ...(fontWeight !== undefined ? { fontWeight } : {}),
    ...(lineHeight !== undefined ? { lineHeight } : {}),
    ...(textColorRgb ? { textColorRgb } : {}),
    ...(lineCount !== undefined ? { lineCount } : {}),
    ...(firstLineBaseline !== undefined ? { firstLineBaseline } : {}),
    ...(fontScale !== undefined ? { fontScale } : {}),
    ...(dynamicScaleLocked !== undefined ? { dynamicScaleLocked } : {}),
  };
}

/**
 * Parses optional Android XML typography attributes (`font-size`, `text-size-px`, `font-weight`,
 * `line-height`, `text-color`, `line-count`, `first-line-baseline`, `font-scale`, `dynamic-scale-locked`).
 */
export function parseAndroidTypographyAttrs(
  attrs: Readonly<Record<string, string>>,
  density: number,
): ParsedNativeTypography | undefined {
  const safeDensity = Number.isFinite(density) && density > 0 ? density : 1;
  const logicalFs = parseFiniteInRange(
    readOwnDataProp(attrs as Record<string, unknown>, 'font-size'),
    0,
    MAX_NATIVE_TYPOGRAPHY_FONT_SIZE,
  );
  const pxFs = parseFiniteInRange(
    readOwnDataProp(attrs as Record<string, unknown>, 'text-size-px'),
    0,
    MAX_NATIVE_TYPOGRAPHY_FONT_SIZE * safeDensity,
  );
  const fontSize =
    logicalFs ?? (pxFs !== undefined ? round2(pxFs / safeDensity) : undefined);
  if (
    fontSize === undefined ||
    !Number.isFinite(fontSize) ||
    fontSize < 0.5 ||
    fontSize > MAX_NATIVE_TYPOGRAPHY_FONT_SIZE
  ) {
    return undefined;
  }

  const fontWeight = parseIntInRange(
    readOwnDataProp(attrs as Record<string, unknown>, 'font-weight'),
    100,
    1000,
  );
  const lineHeight = parseFiniteInRange(
    readOwnDataProp(attrs as Record<string, unknown>, 'line-height'),
    0,
    MAX_NATIVE_TYPOGRAPHY_LINE_HEIGHT,
  );
  const textColorRgb = parseNativeColorRgb(
    readOwnDataProp(attrs as Record<string, unknown>, 'text-color'),
  );
  const lineCount = parseIntInRange(
    readOwnDataProp(attrs as Record<string, unknown>, 'line-count'),
    1,
    MAX_NATIVE_TYPOGRAPHY_LINE_COUNT,
  );
  const rawBase = parseStrictFinite(
    readOwnDataProp(attrs as Record<string, unknown>, 'first-line-baseline'),
  );
  const firstLineBaseline =
    rawBase !== undefined && Number.isFinite(round2(rawBase)) && Math.abs(rawBase) <= MAX_NATIVE_COORD
      ? round2(rawBase)
      : undefined;
  const fontScale = parseFiniteInRange(
    readOwnDataProp(attrs as Record<string, unknown>, 'font-scale'),
    0,
    10,
  );
  const lockedRaw = readOwnDataProp(attrs as Record<string, unknown>, 'dynamic-scale-locked');
  const dynamicScaleLocked =
    lockedRaw === 'true' ? true : lockedRaw === 'false' ? false : undefined;

  return {
    fontSize,
    ...(fontWeight !== undefined ? { fontWeight } : {}),
    ...(lineHeight !== undefined ? { lineHeight } : {}),
    ...(textColorRgb ? { textColorRgb } : {}),
    ...(lineCount !== undefined ? { lineCount } : {}),
    ...(firstLineBaseline !== undefined ? { firstLineBaseline } : {}),
    ...(fontScale !== undefined ? { fontScale } : {}),
    ...(dynamicScaleLocked !== undefined ? { dynamicScaleLocked } : {}),
  };
}

/**
 * Prototype-safe parser for optional native visual bounds objects (`{left,top,right,bottom}` or `{x,y,width,height}`).
 * Rejects getters, inherited properties, non-numeric strings, and `Infinity`/overflow values.
 */
export function parseNativeVisualBoundsObject(raw: unknown, divisor = 1): BoxRect | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const proto = Object.getPrototypeOf(raw);
  if (proto !== Object.prototype && proto !== null) return undefined;
  const obj = raw as Record<string, unknown>;
  const scale = Number.isFinite(divisor) && divisor > 0 ? divisor : 1;

  const l = parseStrictFinite(readOwnDataProp(obj, 'left') ?? readOwnDataProp(obj, 'x'));
  const t = parseStrictFinite(readOwnDataProp(obj, 'top') ?? readOwnDataProp(obj, 'y'));
  if (l === undefined || t === undefined) return undefined;
  const rawR = parseStrictFinite(readOwnDataProp(obj, 'right'));
  const rawB = parseStrictFinite(readOwnDataProp(obj, 'bottom'));
  const rawW = parseStrictFinite(readOwnDataProp(obj, 'width'));
  const rawH = parseStrictFinite(readOwnDataProp(obj, 'height'));
  const r = rawR ?? (rawW !== undefined ? l + rawW : undefined);
  const b = rawB ?? (rawH !== undefined ? t + rawH : undefined);
  if (r === undefined || b === undefined || !Number.isFinite(r) || !Number.isFinite(b)) {
    return undefined;
  }
  if (
    Math.abs(l) > MAX_NATIVE_COORD ||
    Math.abs(t) > MAX_NATIVE_COORD ||
    Math.abs(r) > MAX_NATIVE_COORD ||
    Math.abs(b) > MAX_NATIVE_COORD
  ) {
    return undefined;
  }
  if (r <= l || b <= t) return undefined;
  const sl = l / scale;
  const st = t / scale;
  const sr = r / scale;
  const sb = b / scale;
  const box = makeLogicalBoxRect(sl, st, sr, sb);
  if (
    !Number.isFinite(box.left) ||
    !Number.isFinite(box.top) ||
    !Number.isFinite(box.right) ||
    !Number.isFinite(box.bottom) ||
    !Number.isFinite(box.width) ||
    !Number.isFinite(box.height) ||
    box.width <= 0 ||
    box.height <= 0
  ) {
    return undefined;
  }
  return box;
}

export class NativeTypographyCollector {
  readonly samples: TypographySample[] = [];
  truncated = false;

  push(params: {
    readonly typography: ParsedNativeTypography;
    readonly source: TypographySource;
    readonly unit: TypographyUnit;
    readonly atomId?: string;
    readonly rect: BoxRect;
    readonly visualRect?: BoxRect;
    readonly visibleRect?: BoxRect;
    readonly selector: string;
    readonly label: string;
    readonly tag: string;
    readonly ariaRole?: string;
    readonly regionId?: string;
    readonly fixedOverlayGroupId?: string;
    readonly groupContainerId?: string;
    readonly subKind?: VisualAtom['subKind'];
    readonly controlTag?: string;
    readonly inNavContainer?: boolean;
    readonly inAsideContainer?: boolean;
    readonly inOverlay?: boolean;
    readonly inCard?: boolean;
    readonly inCardHeader?: boolean;
    readonly inTableHeader?: boolean;
    readonly inListRow?: boolean;
    readonly listRowPrimaryFontSize?: number;
    readonly slotIndex?: number;
    readonly hasDistinctSurface?: boolean;
    readonly isSelected?: boolean;
    readonly isDisabled?: boolean;
    readonly isGraphicControl?: boolean;
    readonly roleOverride?: TypographySemanticRole;
  }): void {
    if (this.samples.length >= MAX_TYPOGRAPHY_SAMPLES) {
      this.truncated = true;
      return;
    }
    const label = params.label.trim().slice(0, MAX_NATIVE_LABEL_LEN);
    if (!label && params.subKind !== 'field') return;
    const role =
      params.roleOverride ??
      classifyTypographyRole({
        tag: params.tag,
        ariaRole: params.ariaRole,
        text: label,
        subKind: params.subKind,
        controlTag: params.controlTag,
        fontSize: params.typography.fontSize,
        fontWeight: params.typography.fontWeight,
        lineCount: params.typography.lineCount,
        inNavContainer: params.inNavContainer,
        inAsideContainer: params.inAsideContainer,
        inOverlay: params.inOverlay,
        inCard: params.inCard,
        inCardHeader: params.inCardHeader,
        inTableHeader: params.inTableHeader,
        inListRow: params.inListRow,
        listRowPrimaryFontSize: params.listRowPrimaryFontSize,
        slotIndex: params.slotIndex,
        hasDistinctSurface: params.hasDistinctSurface,
        isGraphicControl: params.isGraphicControl,
      });

    const t = params.typography;
    this.samples.push({
      sampleId: `NTS-${this.samples.length + 1}`,
      ...(params.atomId ? { atomId: params.atomId } : {}),
      source: params.source,
      unit: params.unit,
      fontSize: t.fontSize,
      ...(t.fontScale !== undefined ? { fontScale: t.fontScale } : {}),
      ...(t.fontWeight !== undefined ? { fontWeight: t.fontWeight } : {}),
      ...(t.lineHeight !== undefined ? { lineHeight: t.lineHeight } : {}),
      ...(t.textColorRgb ? { textColorRgb: t.textColorRgb } : {}),
      ...(t.lineCount !== undefined ? { lineCount: t.lineCount } : {}),
      ...(t.firstLineBaseline !== undefined ? { firstLineBaseline: t.firstLineBaseline } : {}),
      rect: params.rect,
      ...(params.visualRect ? { visualRect: params.visualRect } : {}),
      ...(params.visibleRect ? { visibleRect: params.visibleRect } : {}),
      selector: params.selector.slice(0, 512) || params.tag,
      label,
      ...(params.regionId ? { regionId: params.regionId } : {}),
      ...(params.fixedOverlayGroupId ? { fixedOverlayGroupId: params.fixedOverlayGroupId } : {}),
      ...(params.groupContainerId ? { groupContainerId: params.groupContainerId } : {}),
      role,
      ...(params.slotIndex !== undefined ? { slotIndex: params.slotIndex } : {}),
      script: classifyTextScript(label),
      ...(params.hasDistinctSurface !== undefined ? { hasDistinctSurface: params.hasDistinctSurface } : {}),
      ...(params.isSelected ? { isSelected: true } : {}),
      ...(params.isDisabled ? { isDisabled: true } : {}),
      ...(t.dynamicScaleLocked ? { dynamicScaleLocked: true } : {}),
    });
  }
}

/**
 * Returns `true` when `rect` is a thin visible divider/separator line (`> 0 && <= 3.5u`,
 * supporting `1px` physical hairlines at 3x density = `0.33dp`).
 */
export function isThinNativeSeparator(rect: BoxRect, hasText: boolean): boolean {
  if (hasText) return false;
  const isVertical = rect.width > 0 && rect.width <= 3.5 && rect.height >= 8;
  const isHorizontal = rect.height > 0 && rect.height <= 3.5 && rect.width >= 16;
  return isVertical || isHorizontal;
}

/**
 * Returns `true` when `target` is fully covered (>= 99% area / four-edge contained) by ANY
 * explicitly opaque later-drawn sibling rect. Rejects 96% partial overlap.
 */
export function isOccludedByLaterOpaqueSibling(
  target: BoxRect,
  laterOpaqueSiblingRects: readonly BoxRect[],
): boolean {
  const area = target.width * target.height;
  if (area <= 0) return true;
  for (let i = 0; i < laterOpaqueSiblingRects.length; i++) {
    const s = laterOpaqueSiblingRects[i];
    if (
      s.left <= target.left + 0.5 &&
      s.top <= target.top + 0.5 &&
      s.right >= target.right - 0.5 &&
      s.bottom >= target.bottom - 0.5
    ) {
      return true;
    }
    const ox = Math.min(target.right, s.right) - Math.max(target.left, s.left);
    const oy = Math.min(target.bottom, s.bottom) - Math.max(target.top, s.top);
    if (ox > 0 && oy > 0 && (ox * oy) / area >= 0.99) {
      return true;
    }
  }
  return false;
}

const MAX_OCCLUSION_CHECKS_PER_CHILD = 32;

export interface SiblingOcclusionEntry {
  readonly rect: BoxRect | undefined;
  readonly opaque: boolean;
  readonly visible: boolean;
  /** Optional platform draw order (e.g. Android `drawing-order`); defaults to array index. */
  readonly drawOrder?: number;
}

/**
 * O(N log N) STR R-Tree spatial-indexed occlusion check across siblings in a single container.
 * A sibling `occluder` can prune `target` ONLY when:
 * - `occluder` is explicitly visible AND fully opaque (`alpha === 1`, no translucent bg),
 * - `occluder` has strictly HIGHER draw order (`drawOrder > target.drawOrder`, or equal drawOrder with later index),
 * - `occluder` intersects `target` on BOTH X and Y axes (remote-X opaque siblings never consume quota),
 * - `occluder` covers >= 99% of `target` (never prunes partial 96% overlap).
 */
export function findOccludedSiblingIndices(siblings: readonly SiblingOcclusionEntry[]): Set<number> {
  const occluded = new Set<number>();
  interface IndexedSibling {
    readonly idx: number;
    readonly drawOrder: number;
    readonly rect: BoxRect;
  }
  const opaqueList: IndexedSibling[] = [];
  const targets: IndexedSibling[] = [];
  for (let i = 0; i < siblings.length; i++) {
    const s = siblings[i];
    if (!s.visible || !s.rect || s.rect.width <= 0 || s.rect.height <= 0) continue;
    const entry: IndexedSibling = { idx: i, drawOrder: s.drawOrder ?? i, rect: s.rect };
    targets.push(entry);
    if (s.opaque) opaqueList.push(entry);
  }
  if (opaqueList.length === 0) return occluded;

  const spatial = buildSpatialIndex(
    opaqueList.map((o) => ({
      minX: o.rect.left,
      minY: o.rect.top,
      maxX: o.rect.right,
      maxY: o.rect.bottom,
      orderKey: o.idx,
      value: o,
    })),
  );

  for (let ti = 0; ti < targets.length; ti++) {
    const target = targets[ti];
    const tRect = target.rect;
    const area = tRect.width * tRect.height;
    const q = querySpatialBounded(
      spatial,
      tRect.left - 0.5,
      tRect.top - 0.5,
      tRect.right + 0.5,
      tRect.bottom + 0.5,
      { maxResults: MAX_OCCLUSION_CHECKS_PER_CHILD },
    );
    for (let qi = 0; qi < q.items.length; qi++) {
      const occ = q.items[qi];
      if (occ.idx === target.idx) continue;
      const higherOrder =
        occ.drawOrder > target.drawOrder ||
        (occ.drawOrder === target.drawOrder && occ.idx > target.idx);
      if (!higherOrder) continue;
      const s = occ.rect;
      if (
        (s.left <= tRect.left + 0.5 &&
          s.top <= tRect.top + 0.5 &&
          s.right >= tRect.right - 0.5 &&
          s.bottom >= tRect.bottom - 0.5) ||
        (Math.max(0, Math.min(tRect.right, s.right) - Math.max(tRect.left, s.left)) *
          Math.max(0, Math.min(tRect.bottom, s.bottom) - Math.max(tRect.top, s.top))) /
          area >=
          0.99
      ) {
        occluded.add(target.idx);
        break;
      }
    }
  }
  return occluded;
}
