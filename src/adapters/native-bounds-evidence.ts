import { validateSafeAreaInsets } from '../core/capture-evidence.js';
import { validateBoxRect } from '../core/layer-rules.js';
import type {
  AtomBoundsEvidence,
  BoxRect,
  SafeAreaInsets,
  SnapshotSafeArea,
  VisualAtom,
} from '../core/types.js';

export type NativeMeasurementSource = 'native-view' | 'pixel-refined';

export interface NativeElementBoundsMatch {
  /** Exact match against extracted `VisualAtom.testId` (Android `resource-id` or iOS `name`/`AXUniqueId`). */
  readonly testId?: string;
  /** Exact match against extracted `VisualAtom.selector`. */
  readonly selector?: string;
  /** Optional exact match against extracted `VisualAtom.text` to disambiguate repeated controls. */
  readonly text?: string;
  /** Optional layout rect disambiguator (in `NativeCaptureMeasurements.units`). */
  readonly layoutRect?: BoxRect;
}

export interface NativeElementBoundsMeasurement {
  /** Matcher identifying a single atom in the same capture frame. Requires `testId` or `selector`. */
  readonly match: NativeElementBoundsMatch;
  /** Independently measured painted/rendered visual bounds. */
  readonly visualRect?: BoxRect;
  /** Independently measured interactive hit/touch target bounds (e.g. TouchDelegate or expanded hitTest). */
  readonly hitRect?: BoxRect;
  /** Independently measured clipped visible bounds (e.g. Android `View.getGlobalVisibleRect`). */
  readonly visibleRect?: BoxRect;
  /** Provenance for the supplied native bounds. Default: `'native-view'`. */
  readonly source?: NativeMeasurementSource;
}

export interface NativeCaptureMeasurements {
  /**
   * Coordinate unit for supplied insets and rects.
   * - `'logical'` (default): Android `dp` or iOS `pt`.
   * - `'physical'`: physical pixels divided by Android `density` or iOS `scaleFactor`.
   */
  readonly units?: 'logical' | 'physical';
  /**
   * Measured window safe-area insets (e.g. Android `WindowInsets` / `DisplayCutout`
   * or iOS `UIWindow.safeAreaInsets`), emitted as `CaptureSnapshot.safeArea` with `source: 'window-insets'`.
   */
  readonly windowSafeAreaInsets?: SafeAreaInsets;
  /**
   * Independently measured per-element native view bounds (`visualRect`, `hitRect`, `visibleRect`)
   * matched onto atoms extracted from the same frame.
   */
  readonly elementBounds?: readonly NativeElementBoundsMeasurement[];
}

export interface ClipBounds {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

interface NormalizedNativeElementBounds {
  readonly match: NativeElementBoundsMatch;
  readonly visualRect?: BoxRect;
  readonly hitRect?: BoxRect;
  readonly visibleRect?: BoxRect;
  readonly source: NativeMeasurementSource;
}

export interface NormalizedNativeCaptureMeasurements {
  readonly windowSafeAreaInsets?: SafeAreaInsets;
  readonly elementBounds?: readonly NormalizedNativeElementBounds[];
}

const VALID_MEASUREMENT_SOURCES: ReadonlySet<NativeMeasurementSource> = new Set([
  'native-view',
  'pixel-refined',
]);

const CLIP_DIFF_EPSILON = 0.5;
const MIN_VISIBLE_SPAN = 0.5;
const LAYOUT_RECT_MATCH_TOLERANCE = 2;

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export function makeLogicalBoxRect(
  left: number,
  top: number,
  right: number,
  bottom: number,
): BoxRect {
  const l = round2(left);
  const t = round2(top);
  const r = round2(right);
  const b = round2(bottom);
  const width = round2(r - l);
  const height = round2(b - t);
  return {
    left: l,
    top: t,
    right: r,
    bottom: b,
    width,
    height,
    midX: round2(l + width / 2),
    midY: round2(t + height / 2),
  };
}

function scaleBoxRect(rect: BoxRect, scale: number): BoxRect {
  return makeLogicalBoxRect(
    rect.left / scale,
    rect.top / scale,
    rect.right / scale,
    rect.bottom / scale,
  );
}

function validatePhysicalInsetEdge(name: string, value: number | undefined): void {
  if (value === undefined) return;
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    throw new RangeError(`${name} must be a finite number >= 0, got ${String(value)}`);
  }
}

function cleanSafeAreaInsets(insets: SafeAreaInsets): SafeAreaInsets | undefined {
  const out: { top?: number; bottom?: number; left?: number; right?: number } = {};
  if (insets.top !== undefined) out.top = round2(insets.top);
  if (insets.bottom !== undefined) out.bottom = round2(insets.bottom);
  if (insets.left !== undefined) out.left = round2(insets.left);
  if (insets.right !== undefined) out.right = round2(insets.right);
  return Object.keys(out).length > 0 ? out : undefined;
}

/**
 * Validates and converts caller-supplied native measurements into logical units (`dp` / `pt`).
 */
export function normalizeNativeCaptureMeasurements(
  measurements: NativeCaptureMeasurements | undefined,
  scale: number,
): NormalizedNativeCaptureMeasurements | undefined {
  if (measurements === undefined) return undefined;
  if (!measurements || typeof measurements !== 'object' || Array.isArray(measurements)) {
    throw new TypeError('nativeMeasurements must be an object');
  }
  if (typeof scale !== 'number' || !Number.isFinite(scale) || scale <= 0) {
    throw new RangeError(`nativeMeasurements scale must be a finite number > 0, got ${String(scale)}`);
  }

  const units = measurements.units ?? 'logical';
  if (units !== 'logical' && units !== 'physical') {
    throw new RangeError(
      `nativeMeasurements.units must be 'logical' | 'physical', got ${String(units)}`,
    );
  }
  const divisor = units === 'physical' ? scale : 1;

  let windowSafeAreaInsets: SafeAreaInsets | undefined;
  if (measurements.windowSafeAreaInsets !== undefined) {
    const raw = measurements.windowSafeAreaInsets;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      throw new TypeError('nativeMeasurements.windowSafeAreaInsets must be an object');
    }
    if (units === 'physical') {
      validatePhysicalInsetEdge('nativeMeasurements.windowSafeAreaInsets.top', raw.top);
      validatePhysicalInsetEdge('nativeMeasurements.windowSafeAreaInsets.bottom', raw.bottom);
      validatePhysicalInsetEdge('nativeMeasurements.windowSafeAreaInsets.left', raw.left);
      validatePhysicalInsetEdge('nativeMeasurements.windowSafeAreaInsets.right', raw.right);
      const scaled: SafeAreaInsets = {
        ...(raw.top !== undefined ? { top: round2(raw.top / divisor) } : {}),
        ...(raw.bottom !== undefined ? { bottom: round2(raw.bottom / divisor) } : {}),
        ...(raw.left !== undefined ? { left: round2(raw.left / divisor) } : {}),
        ...(raw.right !== undefined ? { right: round2(raw.right / divisor) } : {}),
      };
      validateSafeAreaInsets('nativeMeasurements.windowSafeAreaInsets', scaled);
      windowSafeAreaInsets = cleanSafeAreaInsets(scaled);
    } else {
      validateSafeAreaInsets('nativeMeasurements.windowSafeAreaInsets', raw);
      windowSafeAreaInsets = cleanSafeAreaInsets(raw);
    }
  }

  let elementBounds: NormalizedNativeElementBounds[] | undefined;
  if (measurements.elementBounds !== undefined) {
    if (!Array.isArray(measurements.elementBounds)) {
      throw new TypeError('nativeMeasurements.elementBounds must be an array');
    }
    elementBounds = measurements.elementBounds.map((item, i) => {
      const prefix = `nativeMeasurements.elementBounds[${i}]`;
      if (!item || typeof item !== 'object' || Array.isArray(item)) {
        throw new TypeError(`${prefix} must be an object`);
      }
      if (!item.match || typeof item.match !== 'object' || Array.isArray(item.match)) {
        throw new TypeError(`${prefix}.match must be an object`);
      }
      if (item.match.testId !== undefined && typeof item.match.testId !== 'string') {
        throw new TypeError(`${prefix}.match.testId must be a string`);
      }
      if (item.match.selector !== undefined && typeof item.match.selector !== 'string') {
        throw new TypeError(`${prefix}.match.selector must be a string`);
      }
      const testId = item.match.testId !== undefined ? item.match.testId.trim() : undefined;
      const selector = item.match.selector !== undefined ? item.match.selector.trim() : undefined;
      if (!testId && !selector) {
        throw new RangeError(`${prefix}.match must specify a non-empty testId or selector`);
      }
      if (item.match.text !== undefined && typeof item.match.text !== 'string') {
        throw new TypeError(`${prefix}.match.text must be a string`);
      }

      let layoutRect: BoxRect | undefined;
      if (item.match.layoutRect !== undefined) {
        validateBoxRect(`${prefix}.match.layoutRect`, item.match.layoutRect);
        const normalizedLayout =
          divisor === 1 ? item.match.layoutRect : scaleBoxRect(item.match.layoutRect, divisor);
        if (divisor !== 1) validateBoxRect(`${prefix}.match.layoutRect`, normalizedLayout);
        layoutRect = normalizedLayout;
      }

      if (
        item.visualRect === undefined &&
        item.hitRect === undefined &&
        item.visibleRect === undefined
      ) {
        throw new RangeError(
          `${prefix} must supply at least one of visualRect, hitRect, or visibleRect`,
        );
      }

      const rawSource = item.source ?? 'native-view';
      if (
        typeof rawSource !== 'string' ||
        !VALID_MEASUREMENT_SOURCES.has(rawSource as NativeMeasurementSource)
      ) {
        throw new RangeError(
          `${prefix}.source must be 'native-view' | 'pixel-refined', got ${String(rawSource)}`,
        );
      }
      const source = rawSource as NativeMeasurementSource;

      const convertRect = (name: string, rect: BoxRect | undefined): BoxRect | undefined => {
        if (rect === undefined) return undefined;
        validateBoxRect(name, rect);
        if (divisor === 1) return rect;
        const scaled = scaleBoxRect(rect, divisor);
        validateBoxRect(name, scaled);
        return scaled;
      };

      return {
        match: {
          ...(testId ? { testId } : {}),
          ...(selector ? { selector } : {}),
          ...(item.match.text !== undefined ? { text: item.match.text } : {}),
          ...(layoutRect ? { layoutRect } : {}),
        },
        visualRect: convertRect(`${prefix}.visualRect`, item.visualRect),
        hitRect: convertRect(`${prefix}.hitRect`, item.hitRect),
        visibleRect: convertRect(`${prefix}.visibleRect`, item.visibleRect),
        source,
      };
    });
  }

  return {
    ...(windowSafeAreaInsets ? { windowSafeAreaInsets } : {}),
    ...(elementBounds && elementBounds.length > 0 ? { elementBounds } : {}),
  };
}

/**
 * Intersects two axis-aligned clip bounds. Returns `null` when disjoint.
 */
export function intersectClipBounds(a: ClipBounds, b: ClipBounds): ClipBounds | null {
  const left = Math.max(a.left, b.left);
  const top = Math.max(a.top, b.top);
  const right = Math.min(a.right, b.right);
  const bottom = Math.min(a.bottom, b.bottom);
  if (right <= left || bottom <= top) return null;
  return { left, top, right, bottom };
}

/**
 * Computes clipped `visibleRect` when `rect` extends beyond `clipBounds` by more than `0.5` logical units.
 * Returns `undefined` when unclipped (never copies `rect` into `visibleRect`) or when fully clipped out.
 */
export function computeClippedVisibleRect(
  rect: BoxRect,
  clipBounds: ClipBounds | null,
): BoxRect | undefined {
  if (!clipBounds) return undefined;
  const left = Math.max(rect.left, clipBounds.left);
  const top = Math.max(rect.top, clipBounds.top);
  const right = Math.min(rect.right, clipBounds.right);
  const bottom = Math.min(rect.bottom, clipBounds.bottom);
  if (right - left < MIN_VISIBLE_SPAN || bottom - top < MIN_VISIBLE_SPAN) {
    return undefined;
  }
  const isClipped =
    left > rect.left + CLIP_DIFF_EPSILON ||
    top > rect.top + CLIP_DIFF_EPSILON ||
    right < rect.right - CLIP_DIFF_EPSILON ||
    bottom < rect.bottom - CLIP_DIFF_EPSILON;
  if (!isClipped) return undefined;
  return makeLogicalBoxRect(left, top, right, bottom);
}

/**
 * Resolves `CaptureSnapshot.safeArea` from caller-measured window insets or accessibility-tree system bars.
 * Never mixes unmeasured or different-provenance edges into one `SnapshotSafeArea`.
 */
export function resolveNativeSafeArea(
  windowSafeAreaInsets?: SafeAreaInsets,
  treeSafeArea?: SnapshotSafeArea,
): SnapshotSafeArea | undefined {
  if (windowSafeAreaInsets) {
    const cleaned = cleanSafeAreaInsets(windowSafeAreaInsets);
    if (cleaned) {
      return {
        insets: cleaned,
        source: 'window-insets',
      };
    }
  }
  if (treeSafeArea) {
    const cleaned = cleanSafeAreaInsets(treeSafeArea.insets);
    if (cleaned) {
      return {
        insets: cleaned,
        source: treeSafeArea.source,
      };
    }
  }
  return undefined;
}

function matchesLayoutRect(a: BoxRect, b: BoxRect): boolean {
  return (
    Math.abs(a.left - b.left) <= LAYOUT_RECT_MATCH_TOLERANCE &&
    Math.abs(a.top - b.top) <= LAYOUT_RECT_MATCH_TOLERANCE &&
    Math.abs(a.right - b.right) <= LAYOUT_RECT_MATCH_TOLERANCE &&
    Math.abs(a.bottom - b.bottom) <= LAYOUT_RECT_MATCH_TOLERANCE
  );
}

/**
 * Attaches caller-supplied per-element native view measurements (`visualRect`, `hitRect`, `visibleRect`)
 * onto uniquely matched atoms without mutating the input array or guessing on ambiguous matches.
 */
export function applyNativeElementBounds(
  atoms: readonly VisualAtom[],
  elementBounds: readonly NormalizedNativeElementBounds[] | undefined,
): VisualAtom[] {
  if (!elementBounds || elementBounds.length === 0) {
    return [...atoms];
  }

  const result = [...atoms];
  for (const item of elementBounds) {
    const matchingIndices: number[] = [];
    for (let i = 0; i < result.length; i++) {
      const atom = result[i];
      if (item.match.testId !== undefined && atom.testId !== item.match.testId) continue;
      if (item.match.selector !== undefined && atom.selector !== item.match.selector) continue;
      if (item.match.text !== undefined && atom.text !== item.match.text) continue;
      if (item.match.layoutRect && !matchesLayoutRect(atom.rect, item.match.layoutRect)) continue;
      matchingIndices.push(i);
    }

    // Require an unambiguous unique match inside this frame.
    if (matchingIndices.length !== 1) continue;

    const idx = matchingIndices[0];
    const atom = result[idx];
    const nextEvidence: AtomBoundsEvidence = {
      ...atom.boundsEvidence,
      ...(item.visualRect ? { visual: item.source } : {}),
      ...(item.hitRect ? { hit: item.source } : {}),
      ...(item.visibleRect ? { visible: item.source } : {}),
    };

    result[idx] = {
      ...atom,
      ...(item.visualRect ? { visualRect: item.visualRect } : {}),
      ...(item.hitRect ? { hitRect: item.hitRect } : {}),
      ...(item.visibleRect ? { visibleRect: item.visibleRect } : {}),
      boundsEvidence: nextEvidence,
    };
  }

  return result;
}
