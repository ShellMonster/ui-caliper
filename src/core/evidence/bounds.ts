import { intersectBoxRects, validateBoxRect } from '../geometry.js';
import type { VisualAtom } from '../types/atom.js';
import type { BoxRect, GeometryEvidenceSource } from '../types/bounds.js';

export const MAX_TEXT_LINE_RECTS_PER_ATOM = 64;

export interface BoundedTextLineRectsResult {
  readonly rects: readonly BoxRect[];
  readonly truncated: boolean;
  readonly examined: number;
}

function isUsableBoxRect(rect: unknown): rect is BoxRect {
  if (!rect || typeof rect !== 'object') return false;
  const r = rect as Partial<BoxRect>;
  return (
    typeof r.left === 'number' &&
    typeof r.top === 'number' &&
    typeof r.right === 'number' &&
    typeof r.bottom === 'number' &&
    Number.isFinite(r.left) &&
    Number.isFinite(r.top) &&
    Number.isFinite(r.right) &&
    Number.isFinite(r.bottom) &&
    r.right >= r.left &&
    r.bottom >= r.top
  );
}

/**
 * Shared SSOT bounded reader for `textLineRects`: reads at most `MAX_TEXT_LINE_RECTS_PER_ATOM`
 * (64) entries, never accesses tail indices beyond the cap, filters out invalid/null entries,
 * and reports whether the array exceeded the cap.
 */
export function sliceBoundedTextLineRects(
  raw: readonly BoxRect[] | undefined,
): BoundedTextLineRectsResult {
  if (!raw || !Array.isArray(raw) || raw.length === 0) {
    return { rects: [], truncated: false, examined: 0 };
  }
  const truncated = raw.length > MAX_TEXT_LINE_RECTS_PER_ATOM;
  const limit = truncated ? MAX_TEXT_LINE_RECTS_PER_ATOM : raw.length;
  const rects: BoxRect[] = [];
  for (let i = 0; i < limit; i++) {
    const entry = raw[i];
    if (isUsableBoxRect(entry)) {
      rects.push(entry);
    }
  }
  return { rects, truncated, examined: limit };
}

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
  const textLineRects = atom.textLineRects;
  if (textLineRects !== undefined) {
    if (!Array.isArray(textLineRects)) {
      throw new TypeError(`atom(${atom.id}).textLineRects must be an array of BoxRect`);
    }
    const lineCheckLimit = Math.min(textLineRects.length, MAX_TEXT_LINE_RECTS_PER_ATOM);
    for (let i = 0; i < lineCheckLimit; i++) {
      validateBoxRect(`atom(${atom.id}).textLineRects[${i}]`, textLineRects[i]);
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

export interface ResolvedAtomBound {
  readonly rect: BoxRect;
  readonly source?: GeometryEvidenceSource;
  readonly isExplicit: boolean;
}

/**
 * Resolves the intrinsic visual bounds for control height and proportion measurement.
 * Precedence: `visualRect` -> `rect` (preserves optical/native painted chrome bounds while
 * never truncating a control's intrinsic height by viewport or scroll-container `visibleRect` clipping).
 */
export function resolveIntrinsicVisualRect(atom: VisualAtom): ResolvedAtomBound {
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
      // Disjoint visualRect and visibleRect: fall back to visibleRect (never unclipped off-screen visualRect).
      return {
        rect: atom.visibleRect,
        source: atom.boundsEvidence?.visible,
        isExplicit: true,
      };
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
