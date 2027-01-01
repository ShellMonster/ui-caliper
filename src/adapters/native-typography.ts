import { round2 } from '../core/geometry.js';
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

function readOwnProp(obj: Record<string, unknown>, key: string): unknown {
  if (!Object.hasOwn(obj, key)) return undefined;
  const desc = Object.getOwnPropertyDescriptor(obj, key);
  if (!desc || !('value' in desc)) return undefined;
  return desc.value;
}

function parseFiniteInRange(raw: unknown, minExclusive: number, maxInclusive: number): number | undefined {
  let n: number;
  if (typeof raw === 'number') n = raw;
  else if (typeof raw === 'string' && raw.trim().length > 0) n = Number.parseFloat(raw);
  else return undefined;
  if (!Number.isFinite(n)) return undefined;
  const r = round2(n);
  if (r <= minExclusive || r > maxInclusive) return undefined;
  return r;
}

function parseIntInRange(raw: unknown, minInclusive: number, maxInclusive: number): number | undefined {
  let n: number;
  if (typeof raw === 'number') n = raw;
  else if (typeof raw === 'string' && raw.trim().length > 0) n = Number.parseInt(raw, 10);
  else return undefined;
  if (!Number.isFinite(n) || !Number.isInteger(n) || n < minInclusive || n > maxInclusive) {
    return undefined;
  }
  return n;
}

/** Parses `#RGB`, `#RRGGBB`, `#AARRGGBB`, or `[r,g,b]` into opaque RGB tuple (skips transparent alpha === 0). */
export function parseNativeColorRgb(raw: unknown): readonly [number, number, number] | undefined {
  if (Array.isArray(raw) && raw.length >= 3) {
    const r = Number(raw[0]);
    const g = Number(raw[1]);
    const b = Number(raw[2]);
    if (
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
    // Android `#AARRGGBB`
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
    readOwnProp(obj, 'fontSize') ?? readOwnProp(obj, 'fontSizePt') ?? readOwnProp(obj, 'fontSizeDp'),
    0,
    MAX_NATIVE_TYPOGRAPHY_FONT_SIZE * scale,
  );
  if (rawFs === undefined) return undefined;
  const fontSize = round2(rawFs / scale);
  if (fontSize < 0.5 || fontSize > MAX_NATIVE_TYPOGRAPHY_FONT_SIZE) return undefined;

  const fontWeight = parseIntInRange(readOwnProp(obj, 'fontWeight'), 100, 1000);
  const rawLh = parseFiniteInRange(
    readOwnProp(obj, 'lineHeight') ?? readOwnProp(obj, 'lineHeightPt') ?? readOwnProp(obj, 'lineHeightDp'),
    0,
    MAX_NATIVE_TYPOGRAPHY_LINE_HEIGHT * scale,
  );
  const lineHeight =
    rawLh !== undefined && rawLh / scale > 0 && rawLh / scale <= MAX_NATIVE_TYPOGRAPHY_LINE_HEIGHT
      ? round2(rawLh / scale)
      : undefined;
  const textColorRgb =
    parseNativeColorRgb(readOwnProp(obj, 'textColorRgb')) ??
    parseNativeColorRgb(readOwnProp(obj, 'textColorHex')) ??
    parseNativeColorRgb(readOwnProp(obj, 'textColor'));
  const lineCount = parseIntInRange(readOwnProp(obj, 'lineCount'), 1, MAX_NATIVE_TYPOGRAPHY_LINE_COUNT);
  const rawBase = readOwnProp(obj, 'firstLineBaseline');
  const firstLineBaseline =
    typeof rawBase === 'number' && Number.isFinite(rawBase) ? round2(rawBase / scale) : undefined;
  const fontScale = parseFiniteInRange(readOwnProp(obj, 'fontScale'), 0, 10);
  const rawLocked = readOwnProp(obj, 'dynamicScaleLocked');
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
  const logicalFs = parseFiniteInRange(attrs['font-size'], 0, MAX_NATIVE_TYPOGRAPHY_FONT_SIZE);
  const pxFs = parseFiniteInRange(attrs['text-size-px'], 0, MAX_NATIVE_TYPOGRAPHY_FONT_SIZE * safeDensity);
  const fontSize = logicalFs ?? (pxFs !== undefined ? round2(pxFs / safeDensity) : undefined);
  if (fontSize === undefined || fontSize < 0.5 || fontSize > MAX_NATIVE_TYPOGRAPHY_FONT_SIZE) {
    return undefined;
  }

  const fontWeight = parseIntInRange(attrs['font-weight'], 100, 1000);
  const lineHeight = parseFiniteInRange(attrs['line-height'], 0, MAX_NATIVE_TYPOGRAPHY_LINE_HEIGHT);
  const textColorRgb = parseNativeColorRgb(attrs['text-color']);
  const lineCount = parseIntInRange(attrs['line-count'], 1, MAX_NATIVE_TYPOGRAPHY_LINE_COUNT);
  const rawBase = attrs['first-line-baseline'] !== undefined ? Number.parseFloat(attrs['first-line-baseline']) : NaN;
  const firstLineBaseline = Number.isFinite(rawBase) ? round2(rawBase) : undefined;
  const fontScale = parseFiniteInRange(attrs['font-scale'], 0, 10);
  const dynamicScaleLocked =
    attrs['dynamic-scale-locked'] === 'true'
      ? true
      : attrs['dynamic-scale-locked'] === 'false'
        ? false
        : undefined;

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
 */
export function parseNativeVisualBoundsObject(raw: unknown, divisor = 1): BoxRect | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const proto = Object.getPrototypeOf(raw);
  if (proto !== Object.prototype && proto !== null) return undefined;
  const obj = raw as Record<string, unknown>;
  const scale = Number.isFinite(divisor) && divisor > 0 ? divisor : 1;

  const rawL = readOwnProp(obj, 'left') ?? readOwnProp(obj, 'x');
  const rawT = readOwnProp(obj, 'top') ?? readOwnProp(obj, 'y');
  const rawR = readOwnProp(obj, 'right');
  const rawB = readOwnProp(obj, 'bottom');
  const rawW = readOwnProp(obj, 'width');
  const rawH = readOwnProp(obj, 'height');
  const l = typeof rawL === 'number' ? rawL : NaN;
  const t = typeof rawT === 'number' ? rawT : NaN;
  const r = typeof rawR === 'number' ? rawR : typeof rawW === 'number' ? l + rawW : NaN;
  const b = typeof rawB === 'number' ? rawB : typeof rawH === 'number' ? t + rawH : NaN;
  if (!Number.isFinite(l) || !Number.isFinite(t) || !Number.isFinite(r) || !Number.isFinite(b)) {
    return undefined;
  }
  if (r <= l || b <= t) return undefined;
  return makeLogicalBoxRect(l / scale, t / scale, r / scale, b / scale);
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
 * Returns `true` when `rect` is a thin visible divider/separator line (width <= 3u vertical or height <= 3u horizontal).
 */
export function isThinNativeSeparator(rect: BoxRect, hasText: boolean): boolean {
  if (hasText) return false;
  const isVertical = rect.width >= 0.5 && rect.width <= 3.5 && rect.height >= 8;
  const isHorizontal = rect.height >= 0.5 && rect.height <= 3.5 && rect.width >= 16;
  return isVertical || isHorizontal;
}

/**
 * Returns `true` when `target` is >= 95% covered by ANY later-drawn opaque sibling rect.
 * Generic draw-order occlusion pruning (zero component/class-name hardcoding).
 */
export function isOccludedByLaterOpaqueSibling(
  target: BoxRect,
  laterOpaqueSiblingRects: readonly BoxRect[],
): boolean {
  const area = target.width * target.height;
  if (area <= 0) return true;
  for (let i = 0; i < laterOpaqueSiblingRects.length; i++) {
    const s = laterOpaqueSiblingRects[i];
    const ox = Math.min(target.right, s.right) - Math.max(target.left, s.left);
    const oy = Math.min(target.bottom, s.bottom) - Math.max(target.top, s.top);
    if (ox > 0 && oy > 0 && (ox * oy) / area >= 0.95) {
      return true;
    }
  }
  return false;
}
