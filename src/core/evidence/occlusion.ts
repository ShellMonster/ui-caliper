import { computeClippedUnionArea, validateBoxRect } from '../geometry.js';
import { buildBoundedSpatialIndex, type BoundedSpatialIndex } from '../spatial-index.js';
import type { VisualAtom } from '../types/atom.js';
import type { BoxRect } from '../types/bounds.js';
import type { OpticalOcclusionOverflow, OpticalOcclusionSkip } from '../types/paint.js';

/** Hard cap on same-layer optical occlusion masks to keep union evaluation strictly bounded. */
export const MAX_OPTICAL_OCCLUSIONS = 256;

function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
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
  if (
    overflow.scope !== undefined &&
    overflow.scope !== 'layer' &&
    overflow.scope !== 'sibling-propagation'
  ) {
    throw new TypeError(
      `opticalOcclusionOverflow.scope must be 'layer' or 'sibling-propagation', got ${String(overflow.scope)}`,
    );
  }
  if (occlusions !== undefined && occlusions.length > 0) {
    throw new RangeError(
      'opticalOcclusionOverflow cannot be combined with non-empty opticalOcclusions',
    );
  }
  return {
    count: overflow.count,
    limit: overflow.limit,
    ...(overflow.scope !== undefined ? { scope: overflow.scope } : {}),
  };
}

export interface OpticalOcclusionCheck {
  readonly occluded: boolean;
  readonly reason?: 'occluded-partial' | 'occluded-full';
  readonly occludedRatio: number;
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

  const unionArea = computeClippedUnionArea(targetRect, occlusions, 0.5);
  if (unionArea <= 0) {
    return { occluded: false, occludedRatio: 0 };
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
  let spatialIndex: BoundedSpatialIndex<BoxRect> | null = null;
  if (valid.length > 8) {
    spatialIndex = buildBoundedSpatialIndex(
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
      const hits = spatialIndex.queryBounded(
        targetRect.left,
        targetRect.top,
        targetRect.right,
        targetRect.bottom,
        {
          maxResults: valid.length,
          maxNodesVisited: Math.max(256, valid.length * 2),
          maxEntriesVisited: Math.max(384, valid.length),
          maxPredicateCalls: Math.max(384, valid.length),
        },
      ).items;
      if (hits.length === 0) {
        return { occluded: false, occludedRatio: 0 };
      }
      return evaluateOpticalOcclusionUnchecked(targetRect, hits);
    },
  };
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
