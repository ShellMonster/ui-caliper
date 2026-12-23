import {
  intersectBoxRects,
  makeBoxRect,
  round2,
  validateBoxRect,
  validateViewportDimensions,
} from './geometry.js';
import { buildSpatialIndex, type SpatialIndex } from './spatial-index.js';
import type { VisualAtom } from './types/atom.js';
import type { CoordUnit, ExtractionConfidence, PlatformKind, ReportLang } from './types/base.js';
import type {
  BoxRect,
  GeometryEvidenceSource,
  SafeAreaCoverageStatus,
  SafeAreaEdgeCoverage,
  SafeAreaEvidenceSource,
  SafeAreaInsets,
  SnapshotSafeArea,
} from './types/bounds.js';
import type { OpticalOcclusionOverflow, OpticalOcclusionSkip } from './types/paint.js';

/** Hard cap on same-layer optical occlusion masks to keep union evaluation strictly bounded. */
export const MAX_OPTICAL_OCCLUSIONS = 256;

/** Independent optical budget for `surface-boundary-invisible` card checks per frame. */
export const MAX_SURFACE_CARDS_CHECKED = 60;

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

function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}

export function defaultUnitForPlatform(platform: PlatformKind): CoordUnit {
  if (platform === 'ios' || platform === 'macos') return 'pt';
  if (platform === 'android') return 'dp';
  return 'px';
}

/**
 * Single source of truth for atom-extraction coverage confidence tiers across core and reporting.
 */
export function deriveExtractionConfidence(
  retainedAtoms: number,
  nodesVisited = 0,
): ExtractionConfidence {
  if (retainedAtoms === 0 && nodesVisited >= 40) return 'unscorable';
  if (retainedAtoms < 6) return 'low-coverage';
  return 'normal';
}

/**
 * Shared bilingual score/confidence formatter for CLI, HTML report badges, and redline HUDs.
 */
export function formatConfidenceScoreLabel(
  score: number,
  confidence: ExtractionConfidence | 'unknown' | undefined,
  totalAtoms: number | undefined,
  lang: ReportLang = 'en',
  style: 'badge' | 'hud' | 'cli' = 'cli',
): string {
  const atoms = totalAtoms ?? 0;
  const en = lang === 'en';
  if (confidence === 'unscorable') {
    return en ? `Unscorable (${atoms} atoms)` : `不可评分 (${atoms} 原子)`;
  }
  if (confidence === 'low-coverage') {
    if (style === 'badge') {
      return en ? `Low coverage (${atoms} atoms) · ${score}` : `低覆盖 (${atoms} 原子) · ${score}`;
    }
    if (style === 'hud') {
      return `Low coverage (${atoms} atoms) | Score ${score}/100`;
    }
    return en
      ? `Low coverage (${atoms} atoms, Score ${score}/100)`
      : `低覆盖 (${atoms} 原子，得分 ${score}/100)`;
  }
  if (style === 'badge') return `Score ${score}`;
  return en || style === 'hud' ? `Score ${score}/100` : `得分 ${score}/100`;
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
  const { edgeSources } = safeArea;
  if (edgeSources !== undefined) {
    if (!edgeSources || typeof edgeSources !== 'object' || Array.isArray(edgeSources)) {
      throw new TypeError('snapshot.safeArea.edgeSources must be an object');
    }
    for (const edge of ['top', 'bottom', 'left', 'right'] as const) {
      const source = edgeSources[edge];
      if (source !== undefined && source !== 'window-insets' && source !== 'accessibility-tree') {
        throw new RangeError(`Invalid snapshot.safeArea.edgeSources.${edge}`);
      }
    }
  }
}

export function validateAtomBoundsEvidence(atom: VisualAtom): void {
  if (!atom || typeof atom !== 'object' || Array.isArray(atom)) {
    throw new TypeError('atom must be a valid VisualAtom object');
  }
  validateBoxRect(`atom(${atom.id}).rect`, atom.rect);
  if (atom.visualRect !== undefined) {
    validateBoxRect(`atom(${atom.id}).visualRect`, atom.visualRect);
  }
  if (atom.hitRect !== undefined) {
    validateBoxRect(`atom(${atom.id}).hitRect`, atom.hitRect);
  }
  if (atom.visibleRect !== undefined) {
    validateBoxRect(`atom(${atom.id}).visibleRect`, atom.visibleRect);
  }
  if (atom.textLineRects !== undefined) {
    if (!Array.isArray(atom.textLineRects)) {
      throw new TypeError(`atom(${atom.id}).textLineRects must be an array of BoxRect`);
    }
    for (let i = 0; i < atom.textLineRects.length; i++) {
      validateBoxRect(`atom(${atom.id}).textLineRects[${i}]`, atom.textLineRects[i]);
    }
  }
  if (atom.floatingBadgeRects !== undefined) {
    if (!Array.isArray(atom.floatingBadgeRects)) {
      throw new TypeError(`atom(${atom.id}).floatingBadgeRects must be an array of BoxRect`);
    }
    for (let i = 0; i < atom.floatingBadgeRects.length; i++) {
      validateBoxRect(`atom(${atom.id}).floatingBadgeRects[${i}]`, atom.floatingBadgeRects[i]);
    }
  }
  if (atom.clippedFocusContainerRect !== undefined) {
    validateBoxRect(
      `atom(${atom.id}).clippedFocusContainerRect`,
      atom.clippedFocusContainerRect,
    );
  }
  if (atom.bottomIndicatorPx !== undefined) {
    if (
      typeof atom.bottomIndicatorPx !== 'number' ||
      !Number.isFinite(atom.bottomIndicatorPx) ||
      atom.bottomIndicatorPx < 0 ||
      atom.bottomIndicatorPx > 200
    ) {
      throw new RangeError(
        `atom(${atom.id}).bottomIndicatorPx must be a finite number in [0, 200], got ${String(atom.bottomIndicatorPx)}`,
      );
    }
  }
  if (atom.opticalOccludedRatio !== undefined) {
    if (
      typeof atom.opticalOccludedRatio !== 'number' ||
      !Number.isFinite(atom.opticalOccludedRatio) ||
      atom.opticalOccludedRatio < 0 ||
      atom.opticalOccludedRatio > 1
    ) {
      throw new RangeError(
        `atom(${atom.id}).opticalOccludedRatio must be a finite number in [0, 1], got ${String(atom.opticalOccludedRatio)}`,
      );
    }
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
  if (occlusions.length > MAX_OPTICAL_OCCLUSIONS) {
    throw new RangeError(
      `opticalOcclusions length must be <= ${MAX_OPTICAL_OCCLUSIONS}, got ${occlusions.length}`,
    );
  }
  for (let i = 0; i < occlusions.length; i++) {
    validateBoxRect(`opticalOcclusions[${i}]`, occlusions[i]);
  }
  return occlusions;
}

export function validateOpticalOcclusionOverflow(
  overflow: OpticalOcclusionOverflow | undefined,
  occlusions?: readonly BoxRect[],
): OpticalOcclusionOverflow | undefined {
  if (overflow === undefined) return undefined;
  if (!overflow || typeof overflow !== 'object' || Array.isArray(overflow)) {
    throw new TypeError('opticalOcclusionOverflow must be an object');
  }
  if (
    typeof overflow.limit !== 'number' ||
    !Number.isInteger(overflow.limit) ||
    overflow.limit < 1 ||
    overflow.limit > MAX_OPTICAL_OCCLUSIONS
  ) {
    throw new RangeError(
      `opticalOcclusionOverflow.limit must be an integer in [1, ${MAX_OPTICAL_OCCLUSIONS}], got ${String(overflow.limit)}`,
    );
  }
  if (
    typeof overflow.count !== 'number' ||
    !Number.isInteger(overflow.count) ||
    !Number.isSafeInteger(overflow.count) ||
    overflow.count <= overflow.limit
  ) {
    throw new RangeError(
      `opticalOcclusionOverflow.count must be a safe integer > limit (${overflow.limit}), got ${String(overflow.count)}`,
    );
  }
  if (occlusions !== undefined && occlusions.length > 0) {
    throw new RangeError(
      'opticalOcclusionOverflow cannot be combined with non-empty opticalOcclusions',
    );
  }
  return { count: overflow.count, limit: overflow.limit };
}

export interface ResolvedAtomBound {
  readonly rect: BoxRect;
  readonly source?: GeometryEvidenceSource;
  readonly isExplicit: boolean;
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

export const HIT_BOUNDS_LABELS = {
  layout: { zh: '布局框回退，未实测触控热区', en: 'Layout bounds fallback, actual hit bounds unknown' },
  estimated: { zh: '估算命中框', en: 'Estimated hit bounds' },
  measured: { zh: '实测命中框', en: 'Measured hit bounds' },
};

export function hitBoundsKind(hit: ResolvedAtomBound): keyof typeof HIT_BOUNDS_LABELS {
  if (!hit.isExplicit) return 'layout';
  return hit.source === 'heuristic-default' ? 'estimated' : 'measured';
}

/** Keep crop visibility, redline geometry and report coordinates on the same bounds. */
export function resolveFindingRect(rule: string, atom: VisualAtom): BoxRect {
  return rule === 'touch-target-too-small' ? resolveHitRect(atom).rect : atom.rect;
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
  readonly status: SafeAreaCoverageStatus;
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
  validatePlatformKind(platform);
  validateViewportDimensions(viewport);
  validateSafeAreaInsets('explicitInsets', explicitInsets);
  validateSnapshotSafeArea(snapshotSafeArea);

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
      const source = snapshotSafeArea.edgeSources?.[edge] ?? snapshotSafeArea.source;
      return { inset: snapVal, source, confirmed: source !== 'heuristic-default' };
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

  const status: SafeAreaCoverageStatus = allConfigured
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

function lowerBoundNum(arr: readonly number[], target: number): number {
  let lo = 0;
  let hi = arr.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (arr[mid] < target) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/**
 * Computes exact union coverage of `targetRect` by pre-validated axis-aligned `occlusions`
 * in O(M log M) time via coordinate-compressed sweep-line + segment tree.
 * Classification (`occluded` and `occluded-full` vs `occluded-partial`) is decided on the
 * unrounded ratio; only the reported `occludedRatio` is rounded to 4 decimals.
 */
function evaluateOpticalOcclusionUnchecked(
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
  for (let i = 0; i < occlusions.length; i++) {
    const occ = occlusions[i];
    const left = Math.max(targetRect.left, occ.left);
    const top = Math.max(targetRect.top, occ.top);
    const right = Math.min(targetRect.right, occ.right);
    const bottom = Math.min(targetRect.bottom, occ.bottom);
    if (right - left >= 0.5 && bottom - top >= 0.5) {
      if (
        left <= targetRect.left + 1e-6 &&
        right >= targetRect.right - 1e-6 &&
        top <= targetRect.top + 1e-6 &&
        bottom >= targetRect.bottom - 1e-6
      ) {
        return {
          occluded: true,
          reason: 'occluded-full',
          occludedRatio: 1,
        };
      }
      clipped.push({ left, top, right, bottom });
    }
  }

  if (clipped.length === 0) {
    return { occluded: false, occludedRatio: 0 };
  }

  let unionArea = 0;
  if (clipped.length === 1) {
    const r = clipped[0];
    unionArea = (r.right - r.left) * (r.bottom - r.top);
  } else {
    const rawYs = new Float64Array(clipped.length * 2);
    for (let i = 0; i < clipped.length; i++) {
      rawYs[i * 2] = clipped[i].top;
      rawYs[i * 2 + 1] = clipped[i].bottom;
    }
    rawYs.sort();
    const uniqueYs: number[] = [rawYs[0]];
    for (let i = 1; i < rawYs.length; i++) {
      if (rawYs[i] - uniqueYs[uniqueYs.length - 1] > 1e-9) {
        uniqueYs.push(rawYs[i]);
      }
    }

    const numSegs = uniqueYs.length - 1;
    if (numSegs > 0) {
      const events: Array<{ x: number; y0: number; y1: number; delta: number }> = [];
      for (let i = 0; i < clipped.length; i++) {
        const r = clipped[i];
        const y0 = lowerBoundNum(uniqueYs, r.top - 1e-9);
        const y1 = lowerBoundNum(uniqueYs, r.bottom - 1e-9);
        if (y0 < y1) {
          events.push({ x: r.left, y0, y1, delta: 1 });
          events.push({ x: r.right, y0, y1, delta: -1 });
        }
      }
      events.sort((a, b) => a.x - b.x || b.delta - a.delta);

      const treeSize = Math.max(4, numSegs * 4);
      const coverCount = new Int32Array(treeSize);
      const coveredLen = new Float64Array(treeSize);

      const update = (
        node: number,
        start: number,
        end: number,
        l: number,
        r: number,
        delta: number,
      ): void => {
        if (l >= end || r <= start) return;
        if (l <= start && end <= r) {
          coverCount[node] += delta;
        } else {
          const mid = (start + end) >> 1;
          update(node * 2, start, mid, l, r, delta);
          update(node * 2 + 1, mid, end, l, r, delta);
        }
        if (coverCount[node] > 0) {
          coveredLen[node] = uniqueYs[end] - uniqueYs[start];
        } else if (end - start === 1) {
          coveredLen[node] = 0;
        } else {
          coveredLen[node] = coveredLen[node * 2] + coveredLen[node * 2 + 1];
        }
      };

      if (events.length > 0) {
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
      }
    }
  }

  const rawRatio = Math.min(1, Math.max(0, unionArea / targetArea));
  if (rawRatio <= 0) {
    return { occluded: false, occludedRatio: 0 };
  }
  return {
    occluded: true,
    reason: rawRatio >= 0.99 ? 'occluded-full' : 'occluded-partial',
    occludedRatio: Math.min(1, Math.max(0, round4(rawRatio))),
  };
}

/**
 * Computes exact union coverage of `targetRect` by axis-aligned `occlusions` using
 * an O(M log M) sweep-line with Y-coordinate compression.
 */
export function evaluateOpticalOcclusion(
  targetRect: BoxRect,
  occlusions: readonly BoxRect[],
): OpticalOcclusionCheck {
  validateBoxRect('targetRect', targetRect);
  const validOcclusions = validateOpticalOcclusions(occlusions);
  return evaluateOpticalOcclusionUnchecked(targetRect, validOcclusions);
}

export interface OpticalOcclusionIndex {
  readonly count: number;
  evaluate(targetRect: BoxRect): OpticalOcclusionCheck;
}

/**
 * Pre-validates and indexes a set of same-layer optical occlusions once so multi-atom
 * pipelines avoid redundant validation and broad-phase linear scans.
 */
export function createOpticalOcclusionIndex(
  occlusions: readonly BoxRect[] | undefined,
): OpticalOcclusionIndex {
  const valid = validateOpticalOcclusions(occlusions);
  if (valid.length === 0) {
    return {
      count: 0,
      evaluate: () => ({ occluded: false, occludedRatio: 0 }),
    };
  }
  let spatialIndex: SpatialIndex<BoxRect> | null = null;
  if (valid.length > 8) {
    spatialIndex = buildSpatialIndex(
      valid.map((rect, idx) => ({
        minX: rect.left,
        minY: rect.top,
        maxX: rect.right,
        maxY: rect.bottom,
        orderKey: String(idx),
        value: rect,
      })),
    );
  }
  return {
    count: valid.length,
    evaluate(targetRect: BoxRect): OpticalOcclusionCheck {
      if (!spatialIndex) {
        return evaluateOpticalOcclusionUnchecked(targetRect, valid);
      }
      const hits = spatialIndex.queryRect(
        targetRect.left,
        targetRect.top,
        targetRect.right,
        targetRect.bottom,
        valid.length,
      );
      if (hits.length === 0) {
        return { occluded: false, occludedRatio: 0 };
      }
      return evaluateOpticalOcclusionUnchecked(targetRect, hits);
    },
  };
}

/**
 * Mirrors pill-optical card surface-boundary eligibility so runtime coverage counts
 * match the optical engine's independent 60-card budget.
 */
export function isOpticalCardCandidate(atom: VisualAtom): boolean {
  return (
    atom.kind === 'card' &&
    atom.hasDistinctSurface === true &&
    atom.rect.width >= 120 &&
    atom.rect.height >= 60
  );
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
      atom.rect.height <= 72 &&
      atom.rect.width >= 40 &&
      atom.rect.width <= 960
    );
  }
  if (atom.subKind === 'nav-link') {
    return (
      atom.rect.height >= 12 &&
      atom.rect.height <= 90 &&
      atom.rect.width >= 16 &&
      atom.rect.width <= 260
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
