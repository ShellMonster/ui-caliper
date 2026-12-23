import { validateSafeAreaInsets } from '../core/evidence/safe-area.js';
import { round2, validateBoxRect } from '../core/geometry.js';
import type { VisualAtom } from '../core/types/atom.js';
import type { AtomBoundsEvidence, BoxRect, SafeAreaInsets, SnapshotSafeArea } from '../core/types/bounds.js';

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

export const MAX_NATIVE_ELEMENT_BOUNDS = 5_000;

const VALID_MEASUREMENT_SOURCES: ReadonlySet<NativeMeasurementSource> = new Set([
  'native-view',
  'pixel-refined',
]);

const CLIP_DIFF_EPSILON = 0.5;
const MIN_VISIBLE_SPAN = 0.5;
const LAYOUT_RECT_MATCH_TOLERANCE = 2;
const LAYOUT_BUCKET_SORT_THRESHOLD = 32;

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

  const units = measurements.units === undefined ? 'logical' : measurements.units;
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
      const unroundedScaled: SafeAreaInsets = {
        ...(raw.top !== undefined ? { top: raw.top / divisor } : {}),
        ...(raw.bottom !== undefined ? { bottom: raw.bottom / divisor } : {}),
        ...(raw.left !== undefined ? { left: raw.left / divisor } : {}),
        ...(raw.right !== undefined ? { right: raw.right / divisor } : {}),
      };
      validateSafeAreaInsets('nativeMeasurements.windowSafeAreaInsets', unroundedScaled);
      windowSafeAreaInsets = cleanSafeAreaInsets(unroundedScaled);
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
    if (measurements.elementBounds.length > MAX_NATIVE_ELEMENT_BOUNDS) {
      throw new RangeError(
        `nativeMeasurements.elementBounds length (${measurements.elementBounds.length}) exceeds limit ${MAX_NATIVE_ELEMENT_BOUNDS}`,
      );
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

      const rawSource = item.source === undefined ? 'native-view' : item.source;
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
 * Returns `true` when `rect` has no visible intersection (>= 0.5 logical units on both axes)
 * with `clipBounds`.
 */
export function isFullyClippedByBounds(
  rect: BoxRect,
  clipBounds: ClipBounds | null,
): boolean {
  if (!clipBounds) return true;
  const left = Math.max(rect.left, clipBounds.left);
  const top = Math.max(rect.top, clipBounds.top);
  const right = Math.min(rect.right, clipBounds.right);
  const bottom = Math.min(rect.bottom, clipBounds.bottom);
  return right - left < MIN_VISIBLE_SPAN || bottom - top < MIN_VISIBLE_SPAN;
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

/** Prefer window evidence per edge, including explicit zero insets. */
export function resolveNativeSafeArea(
  windowSafeAreaInsets?: SafeAreaInsets,
  treeSafeArea?: SnapshotSafeArea,
): SnapshotSafeArea | undefined {
  const window = windowSafeAreaInsets && cleanSafeAreaInsets(windowSafeAreaInsets);
  const tree = treeSafeArea && cleanSafeAreaInsets(treeSafeArea.insets);
  if (!window) return tree && treeSafeArea ? { ...treeSafeArea, insets: tree } : undefined;
  if (!tree || treeSafeArea?.source !== 'accessibility-tree') {
    return { source: 'window-insets', insets: window };
  }

  const insets = { ...tree, ...window };
  const edgeSources: Partial<Record<keyof SafeAreaInsets, 'window-insets' | 'accessibility-tree'>> = {};
  let mixed = false;
  for (const edge of ['top', 'bottom', 'left', 'right'] as const) {
    if (window[edge] !== undefined) edgeSources[edge] = 'window-insets';
    else if (tree[edge] !== undefined) {
      edgeSources[edge] = 'accessibility-tree';
      mixed = true;
    }
  }
  return { source: 'window-insets', insets, ...(mixed ? { edgeSources } : {}) };
}

function matchesLayoutRect(a: BoxRect, b: BoxRect): boolean {
  return (
    Math.abs(a.left - b.left) <= LAYOUT_RECT_MATCH_TOLERANCE &&
    Math.abs(a.top - b.top) <= LAYOUT_RECT_MATCH_TOLERANCE &&
    Math.abs(a.right - b.right) <= LAYOUT_RECT_MATCH_TOLERANCE &&
    Math.abs(a.bottom - b.bottom) <= LAYOUT_RECT_MATCH_TOLERANCE
  );
}

interface IndexedAtomRef {
  readonly layerIndex: number;
  readonly atomIndex: number;
  readonly atom: VisualAtom;
}

function addIndexedRef(map: Map<string, IndexedAtomRef[]>, key: string, ref: IndexedAtomRef): void {
  const existing = map.get(key);
  if (existing) {
    existing.push(ref);
  } else {
    map.set(key, [ref]);
  }
}

function lowerBoundByTop(sorted: readonly IndexedAtomRef[], minTop: number): number {
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (sorted[mid].atom.rect.top < minTop) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  return lo;
}

/**
 * Attaches caller-supplied per-element native view measurements (`visualRect`, `hitRect`, `visibleRect`)
 * onto uniquely matched atoms across all layers of the same capture frame.
 * Ambiguous matchers (including duplicates split across base and overlay layers) are skipped.
 */
export function applyNativeElementBoundsAcrossLayers(
  layerAtoms: readonly (readonly VisualAtom[])[],
  elementBounds: readonly NormalizedNativeElementBounds[] | undefined,
): VisualAtom[][] {
  const results = layerAtoms.map((atoms) => [...atoms]);
  if (!elementBounds || elementBounds.length === 0) {
    return results;
  }

  const byTestId = new Map<string, IndexedAtomRef[]>();
  const bySelector = new Map<string, IndexedAtomRef[]>();
  const byTestIdText = new Map<string, IndexedAtomRef[]>();
  const bySelectorText = new Map<string, IndexedAtomRef[]>();

  for (let layerIndex = 0; layerIndex < results.length; layerIndex++) {
    const atoms = results[layerIndex];
    for (let atomIndex = 0; atomIndex < atoms.length; atomIndex++) {
      const atom = atoms[atomIndex];
      const ref: IndexedAtomRef = { layerIndex, atomIndex, atom };
      if (atom.testId !== undefined) {
        addIndexedRef(byTestId, atom.testId, ref);
        if (atom.text !== undefined) {
          addIndexedRef(byTestIdText, `${atom.testId}\0${atom.text}`, ref);
        }
      }
      if (atom.selector) {
        addIndexedRef(bySelector, atom.selector, ref);
        if (atom.text !== undefined) {
          addIndexedRef(bySelectorText, `${atom.selector}\0${atom.text}`, ref);
        }
      }
    }
  }

  const sortedByTopCache = new WeakMap<IndexedAtomRef[], IndexedAtomRef[]>();

  for (const item of elementBounds) {
    const { testId, selector, text, layoutRect } = item.match;

    let candidates: IndexedAtomRef[] | undefined;
    let bucketMatchesAllKeyFields = false;

    if (testId !== undefined && selector !== undefined) {
      const testIdBucket =
        text !== undefined ? byTestIdText.get(`${testId}\0${text}`) : byTestId.get(testId);
      const selectorBucket =
        text !== undefined ? bySelectorText.get(`${selector}\0${text}`) : bySelector.get(selector);
      if (!testIdBucket || !selectorBucket) continue;
      candidates = testIdBucket.length <= selectorBucket.length ? testIdBucket : selectorBucket;
    } else if (testId !== undefined) {
      candidates =
        text !== undefined ? byTestIdText.get(`${testId}\0${text}`) : byTestId.get(testId);
      bucketMatchesAllKeyFields = true;
    } else if (selector !== undefined) {
      candidates =
        text !== undefined ? bySelectorText.get(`${selector}\0${text}`) : bySelector.get(selector);
      bucketMatchesAllKeyFields = true;
    }

    if (!candidates || candidates.length === 0) continue;

    let uniqueMatch: IndexedAtomRef | null = null;
    if (bucketMatchesAllKeyFields && !layoutRect) {
      if (candidates.length !== 1) continue;
      uniqueMatch = candidates[0];
    } else if (layoutRect && candidates.length > LAYOUT_BUCKET_SORT_THRESHOLD) {
      let sorted = sortedByTopCache.get(candidates);
      if (!sorted) {
        sorted = [...candidates].sort(
          (a, b) => a.atom.rect.top - b.atom.rect.top || a.atom.rect.left - b.atom.rect.left,
        );
        sortedByTopCache.set(candidates, sorted);
      }
      const minTop = layoutRect.top - LAYOUT_RECT_MATCH_TOLERANCE;
      const maxTop = layoutRect.top + LAYOUT_RECT_MATCH_TOLERANCE;
      let matchCount = 0;
      for (let i = lowerBoundByTop(sorted, minTop); i < sorted.length; i++) {
        const ref = sorted[i];
        if (ref.atom.rect.top > maxTop) break;
        if (testId !== undefined && ref.atom.testId !== testId) continue;
        if (selector !== undefined && ref.atom.selector !== selector) continue;
        if (text !== undefined && ref.atom.text !== text) continue;
        if (!matchesLayoutRect(ref.atom.rect, layoutRect)) continue;
        matchCount++;
        if (matchCount > 1) break;
        uniqueMatch = ref;
      }
      if (matchCount !== 1) uniqueMatch = null;
    } else {
      let matchCount = 0;
      for (let i = 0; i < candidates.length; i++) {
        const ref = candidates[i];
        if (testId !== undefined && ref.atom.testId !== testId) continue;
        if (selector !== undefined && ref.atom.selector !== selector) continue;
        if (text !== undefined && ref.atom.text !== text) continue;
        if (layoutRect && !matchesLayoutRect(ref.atom.rect, layoutRect)) continue;
        matchCount++;
        if (matchCount > 1) break;
        uniqueMatch = ref;
      }
      if (matchCount !== 1) uniqueMatch = null;
    }

    if (!uniqueMatch) continue;

    const currentAtom = results[uniqueMatch.layerIndex][uniqueMatch.atomIndex];
    const nextEvidence: AtomBoundsEvidence = {
      ...currentAtom.boundsEvidence,
      ...(item.visualRect ? { visual: item.source } : {}),
      ...(item.hitRect ? { hit: item.source } : {}),
      ...(item.visibleRect ? { visible: item.source } : {}),
    };

    results[uniqueMatch.layerIndex][uniqueMatch.atomIndex] = {
      ...currentAtom,
      ...(item.visualRect ? { visualRect: item.visualRect } : {}),
      ...(item.hitRect ? { hitRect: item.hitRect } : {}),
      ...(item.visibleRect ? { visibleRect: item.visibleRect } : {}),
      boundsEvidence: nextEvidence,
    };
  }

  return results;
}

/**
 * Attaches caller-supplied per-element native view measurements (`visualRect`, `hitRect`, `visibleRect`)
 * onto uniquely matched atoms without mutating the input array or guessing on ambiguous matches.
 */
export function applyNativeElementBounds(
  atoms: readonly VisualAtom[],
  elementBounds: readonly NormalizedNativeElementBounds[] | undefined,
): VisualAtom[] {
  return applyNativeElementBoundsAcrossLayers([atoms], elementBounds)[0] ?? [];
}
