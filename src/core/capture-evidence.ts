import { validateBoxRect } from './layer-rules.js';
import type {
  AnalysisCoverage,
  BoxRect,
  CoordUnit,
  GeometryEvidenceSource,
  OpticalOcclusionSkip,
  PlatformKind,
  SafeAreaEdgeCoverage,
  SafeAreaEvidenceSource,
  SafeAreaInsets,
  SnapshotSafeArea,
  VisualAtom,
} from './types.js';

const VALID_PLATFORMS: ReadonlySet<PlatformKind> = new Set([
  'web',
  'ios',
  'android',
  'macos',
]);

const VALID_GEOMETRY_SOURCES: ReadonlySet<GeometryEvidenceSource> = new Set([
  'dom-layout',
  'dom-paint',
  'accessibility-tree',
  'native-view',
  'window-insets',
  'pixel-refined',
  'explicit-config',
  'heuristic-default',
]);

const VALID_SNAPSHOT_SAFE_AREA_SOURCES: ReadonlySet<
  Exclude<SafeAreaEvidenceSource, 'explicit-config'>
> = new Set(['window-insets', 'accessibility-tree', 'heuristic-default']);

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}

function makeBoxRect(left: number, top: number, right: number, bottom: number): BoxRect {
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

export function defaultUnitForPlatform(platform: PlatformKind): CoordUnit {
  if (platform === 'ios' || platform === 'macos') return 'pt';
  if (platform === 'android') return 'dp';
  return 'px';
}

export function isMobilePlatform(platform: PlatformKind): boolean {
  return platform === 'ios' || platform === 'android';
}

export function validatePlatformKind(platform: PlatformKind): void {
  if (typeof platform !== 'string' || !VALID_PLATFORMS.has(platform)) {
    throw new RangeError(
      `platform must be one of 'web' | 'ios' | 'android' | 'macos', got ${String(platform)}`,
    );
  }
}

function validateSafeAreaEdge(name: string, value: number | undefined): void {
  if (value === undefined) return;
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 200) {
    throw new RangeError(`${name} must be a finite number in [0, 200], got ${String(value)}`);
  }
}

export function validateSafeAreaInsets(
  name: string,
  insets: SafeAreaInsets | undefined,
): void {
  if (insets === undefined) return;
  if (!insets || typeof insets !== 'object' || Array.isArray(insets)) {
    throw new TypeError(`${name} must be an object`);
  }
  validateSafeAreaEdge(`${name}.top`, insets.top);
  validateSafeAreaEdge(`${name}.bottom`, insets.bottom);
  validateSafeAreaEdge(`${name}.left`, insets.left);
  validateSafeAreaEdge(`${name}.right`, insets.right);
}

export function validateSnapshotSafeArea(safeArea: SnapshotSafeArea | undefined): void {
  if (safeArea === undefined) return;
  if (!safeArea || typeof safeArea !== 'object' || Array.isArray(safeArea)) {
    throw new TypeError('snapshot.safeArea must be an object');
  }
  if (
    typeof safeArea.source !== 'string' ||
    !VALID_SNAPSHOT_SAFE_AREA_SOURCES.has(safeArea.source)
  ) {
    throw new RangeError(
      `snapshot.safeArea.source must be one of 'window-insets' | 'accessibility-tree' | 'heuristic-default', got ${String(safeArea.source)}`,
    );
  }
  if (!safeArea.insets || typeof safeArea.insets !== 'object' || Array.isArray(safeArea.insets)) {
    throw new TypeError('snapshot.safeArea.insets must be an object');
  }
  validateSafeAreaInsets('snapshot.safeArea.insets', safeArea.insets);
}

export function validateAtomBoundsEvidence(atom: VisualAtom): void {
  if (atom.visualRect !== undefined) {
    validateBoxRect(`atom(${atom.id}).visualRect`, atom.visualRect);
  }
  if (atom.hitRect !== undefined) {
    validateBoxRect(`atom(${atom.id}).hitRect`, atom.hitRect);
  }
  if (atom.visibleRect !== undefined) {
    validateBoxRect(`atom(${atom.id}).visibleRect`, atom.visibleRect);
  }
  if (atom.boundsEvidence !== undefined) {
    const ev = atom.boundsEvidence;
    if (!ev || typeof ev !== 'object' || Array.isArray(ev)) {
      throw new TypeError(`atom(${atom.id}).boundsEvidence must be an object`);
    }
    const keys: ReadonlyArray<keyof typeof ev> = ['layout', 'visual', 'hit', 'visible'];
    for (const key of keys) {
      const val = ev[key];
      if (val !== undefined && (typeof val !== 'string' || !VALID_GEOMETRY_SOURCES.has(val))) {
        throw new RangeError(
          `atom(${atom.id}).boundsEvidence.${key} must be a valid GeometryEvidenceSource, got ${String(val)}`,
        );
      }
    }
  }
}

export function validateOpticalOcclusions(
  occlusions: readonly BoxRect[] | undefined,
): readonly BoxRect[] {
  if (occlusions === undefined) return [];
  if (!Array.isArray(occlusions)) {
    throw new TypeError('opticalOcclusions must be an array of BoxRect');
  }
  for (let i = 0; i < occlusions.length; i++) {
    validateBoxRect(`opticalOcclusions[${i}]`, occlusions[i]);
  }
  return occlusions;
}

export interface ResolvedAtomBound {
  readonly rect: BoxRect;
  readonly source?: GeometryEvidenceSource;
  readonly isExplicit: boolean;
}

function intersectBoxRects(a: BoxRect, b: BoxRect): BoxRect | null {
  const left = Math.max(a.left, b.left);
  const top = Math.max(a.top, b.top);
  const right = Math.min(a.right, b.right);
  const bottom = Math.min(a.bottom, b.bottom);
  if (right <= left || bottom <= top) return null;
  return makeBoxRect(left, top, right, bottom);
}

/**
 * Resolves the effective visual bounds for visual spacing/crowding checks.
 * Precedence: `visualRect` (clipped by `visibleRect` when both exist and intersect) -> `visibleRect` -> `rect`.
 */
export function resolveVisualRect(atom: VisualAtom): ResolvedAtomBound {
  if (atom.visualRect) {
    if (atom.visibleRect) {
      const clipped = intersectBoxRects(atom.visualRect, atom.visibleRect);
      if (clipped) {
        return {
          rect: clipped,
          source: atom.boundsEvidence?.visual ?? atom.boundsEvidence?.visible,
          isExplicit: true,
        };
      }
    }
    return {
      rect: atom.visualRect,
      source: atom.boundsEvidence?.visual,
      isExplicit: true,
    };
  }
  if (atom.visibleRect) {
    return {
      rect: atom.visibleRect,
      source: atom.boundsEvidence?.visible,
      isExplicit: true,
    };
  }
  return {
    rect: atom.rect,
    source: atom.boundsEvidence?.layout,
    isExplicit: false,
  };
}

/**
 * Resolves the interactive hit/touch target bounds for touch-target size checks.
 * Precedence: `hitRect` -> `rect`.
 */
export function resolveHitRect(atom: VisualAtom): ResolvedAtomBound {
  if (atom.hitRect) {
    return {
      rect: atom.hitRect,
      source: atom.boundsEvidence?.hit,
      isExplicit: true,
    };
  }
  return {
    rect: atom.rect,
    source: atom.boundsEvidence?.layout,
    isExplicit: false,
  };
}

/**
 * Resolves the visible bounds used for pixel optical occlusion tests.
 * Precedence: `visibleRect` -> `visualRect` -> `rect`.
 */
export function resolveVisibleRect(atom: VisualAtom): ResolvedAtomBound {
  if (atom.visibleRect) {
    return {
      rect: atom.visibleRect,
      source: atom.boundsEvidence?.visible,
      isExplicit: true,
    };
  }
  if (atom.visualRect) {
    return {
      rect: atom.visualRect,
      source: atom.boundsEvidence?.visual,
      isExplicit: true,
    };
  }
  return {
    rect: atom.rect,
    source: atom.boundsEvidence?.layout,
    isExplicit: false,
  };
}

/**
 * Axis-aligned envelope of layout (`rect`) and visual bounds so spatial R-Tree coarse filtering
 * finds both layout overlaps and visual-crowding pairs without missing expanded visual chrome.
 */
export function resolveSpatialBounds(atom: VisualAtom): {
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
} {
  const vis = resolveVisualRect(atom).rect;
  return {
    minX: Math.min(atom.rect.left, vis.left),
    minY: Math.min(atom.rect.top, vis.top),
    maxX: Math.max(atom.rect.right, vis.right),
    maxY: Math.max(atom.rect.bottom, vis.bottom),
  };
}

export interface ResolvedSafeArea {
  readonly applicable: boolean;
  readonly status: AnalysisCoverage['safeArea']['status'];
  readonly top?: SafeAreaEdgeCoverage;
  readonly bottom?: SafeAreaEdgeCoverage;
  readonly left?: SafeAreaEdgeCoverage;
  readonly right?: SafeAreaEdgeCoverage;
}

/**
 * Resolves safe-area insets with explicit precedence:
 *   1. Explicit config override (`explicitInsets`: `spacingOptions.safeAreaInsets` > `analyzerOptions.safeAreaInsets`)
 *   2. Snapshot safe-area evidence (`snapshotSafeArea`)
 *   3. Platform heuristic default (iOS / Android only, marked `confirmed: false`)
 *
 * Non-mobile platforms (`'web'`, `'macos'`) return `applicable: false`.
 */
export function resolveSafeAreaInsets(
  platform: PlatformKind,
  viewport: { readonly width: number; readonly height: number },
  explicitInsets?: SafeAreaInsets,
  snapshotSafeArea?: SnapshotSafeArea,
): ResolvedSafeArea {
  if (!isMobilePlatform(platform)) {
    return {
      applicable: false,
      status: 'not-applicable',
    };
  }

  const defaultTop = platform === 'ios' ? (viewport.height >= 780 ? 47 : 20) : 24;
  const defaultBottom = platform === 'ios' ? (viewport.height >= 780 ? 34 : 0) : 16;

  const resolveEdge = (
    edge: 'top' | 'bottom' | 'left' | 'right',
    fallback?: number,
  ): SafeAreaEdgeCoverage | undefined => {
    const explicitVal = explicitInsets?.[edge];
    if (explicitVal !== undefined) {
      return {
        inset: explicitVal,
        source: 'explicit-config',
        confirmed: true,
      };
    }
    const snapVal = snapshotSafeArea?.insets[edge];
    if (snapVal !== undefined && snapshotSafeArea) {
      return {
        inset: snapVal,
        source: snapshotSafeArea.source,
        confirmed: snapshotSafeArea.source !== 'heuristic-default',
      };
    }
    if (fallback !== undefined) {
      return {
        inset: fallback,
        source: 'heuristic-default',
        confirmed: false,
      };
    }
    return undefined;
  };

  const top = resolveEdge('top', defaultTop);
  const bottom = resolveEdge('bottom', defaultBottom);
  const left = resolveEdge('left');
  const right = resolveEdge('right');

  const presentEdges = [top, bottom, left, right].filter(
    (e): e is SafeAreaEdgeCoverage => e !== undefined,
  );
  const allConfigured = presentEdges.every((e) => e.source === 'explicit-config');
  const allMeasured = presentEdges.every(
    (e) => e.source === 'window-insets' || e.source === 'accessibility-tree',
  );
  const allInferred = presentEdges.every((e) => e.source === 'heuristic-default');

  const status: AnalysisCoverage['safeArea']['status'] = allConfigured
    ? 'configured'
    : allMeasured
      ? 'measured'
      : allInferred
        ? 'inferred-default'
        : 'mixed';

  return {
    applicable: true,
    status,
    ...(top ? { top } : {}),
    ...(bottom ? { bottom } : {}),
    ...(left ? { left } : {}),
    ...(right ? { right } : {}),
  };
}

export interface OpticalOcclusionCheck {
  readonly occluded: boolean;
  readonly reason?: 'occluded-partial' | 'occluded-full';
  readonly occludedRatio: number;
}

/**
 * Computes exact union coverage of `targetRect` by axis-aligned `occlusions` using
 * a vertical-strip sweep over clipped intersections.
 */
export function evaluateOpticalOcclusion(
  targetRect: BoxRect,
  occlusions: readonly BoxRect[],
): OpticalOcclusionCheck {
  if (occlusions.length === 0) {
    return { occluded: false, occludedRatio: 0 };
  }
  const targetArea = targetRect.width * targetRect.height;
  if (targetArea <= 0) {
    return { occluded: false, occludedRatio: 0 };
  }

  const clipped: Array<{ left: number; top: number; right: number; bottom: number }> = [];
  const xs: number[] = [];
  for (const occ of occlusions) {
    const left = Math.max(targetRect.left, occ.left);
    const top = Math.max(targetRect.top, occ.top);
    const right = Math.min(targetRect.right, occ.right);
    const bottom = Math.min(targetRect.bottom, occ.bottom);
    if (right - left >= 0.5 && bottom - top >= 0.5) {
      clipped.push({ left, top, right, bottom });
      xs.push(left, right);
    }
  }

  if (clipped.length === 0) {
    return { occluded: false, occludedRatio: 0 };
  }

  xs.sort((a, b) => a - b);
  let unionArea = 0;
  for (let i = 0; i < xs.length - 1; i++) {
    const x0 = xs[i];
    const x1 = xs[i + 1];
    const dx = x1 - x0;
    if (dx <= 1e-6) continue;
    const midX = (x0 + x1) / 2;
    const intervals: Array<[number, number]> = [];
    for (const r of clipped) {
      if (r.left <= midX && r.right >= midX) {
        intervals.push([r.top, r.bottom]);
      }
    }
    if (intervals.length === 0) continue;
    intervals.sort((a, b) => a[0] - b[0]);
    let coveredY = 0;
    let curStart = intervals[0][0];
    let curEnd = intervals[0][1];
    for (let j = 1; j < intervals.length; j++) {
      const [s, e] = intervals[j];
      if (s <= curEnd) {
        if (e > curEnd) curEnd = e;
      } else {
        coveredY += curEnd - curStart;
        curStart = s;
        curEnd = e;
      }
    }
    coveredY += curEnd - curStart;
    unionArea += dx * coveredY;
  }

  const ratio = Math.min(1, Math.max(0, round4(unionArea / targetArea)));
  if (ratio <= 0) {
    return { occluded: false, occludedRatio: 0 };
  }
  return {
    occluded: true,
    reason: ratio >= 0.99 ? 'occluded-full' : 'occluded-partial',
    occludedRatio: ratio,
  };
}

/**
 * Mirrors pill-optical control eligibility so runtime coverage counts match the optical engine.
 */
export function isOpticalControlCandidate(atom: VisualAtom): boolean {
  if (
    atom.isWrappedActionLink ||
    atom.controlTag === 'switch' ||
    atom.controlTag === 'icon-button'
  ) {
    return false;
  }
  if (atom.isPillCandidate) {
    return (
      atom.rect.height >= 14 &&
      atom.rect.height <= 72 &&
      atom.rect.width >= 20 &&
      atom.rect.width <= 420
    );
  }
  if (atom.kind !== 'control') return false;
  if (atom.subKind === 'field') {
    return (
      atom.rect.height >= 18 &&
      atom.rect.height <= 64 &&
      atom.rect.width >= 40 &&
      atom.rect.width <= 960
    );
  }
  if (atom.subKind !== 'button' && atom.subKind !== 'pill') {
    return false;
  }
  return (
    atom.rect.height >= 16 &&
    atom.rect.height <= 64 &&
    atom.rect.width >= 28 &&
    atom.rect.width <= 360
  );
}

export function buildOpticalOcclusionSkip(
  atom: VisualAtom,
  check: OpticalOcclusionCheck,
): OpticalOcclusionSkip | null {
  if (!check.occluded || !check.reason) return null;
  return {
    atomId: atom.id,
    label: atom.label,
    reason: check.reason,
    occludedRatio: check.occludedRatio,
  };
}
