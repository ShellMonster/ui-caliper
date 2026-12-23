import type { BoxRect } from '../types/bounds.js';
import type { ReadState, UnscorableReason } from '../types/observation.js';

export interface PixelFallbackProjection {
  readonly dominantSurface: 'canvas' | 'webgl' | 'video' | 'raster' | 'blank';
  readonly nonUniformInkRatio: number;
  readonly estimatedContentBounds?: BoxRect;
}

export interface CoverageRenderEvidence {
  readonly completeCoverageClaimed: false;
  readonly unscorableReason?: UnscorableReason;
  readonly pixelFallback: ReadState<PixelFallbackProjection>;
  readonly probeCounts: Readonly<{
    readonly passed: number;
    readonly failed: number;
    readonly unverified: number;
  }>;
}

export interface ProbeVerdictLike {
  readonly state: 'passed' | 'failed' | 'unverified';
}

export function createPixelFallbackState(
  measured: PixelFallbackProjection | undefined,
  notRunReason?: string,
): ReadState<PixelFallbackProjection> {
  if (measured) {
    return {
      state: 'measured',
      data: measured,
      truncated: false,
    };
  }
  if (notRunReason) {
    return {
      state: 'not-run',
      reason: notRunReason,
    };
  }
  return { state: 'unknown' };
}

export function buildCoverageRenderEvidence(params: {
  readonly unscorableReason?: UnscorableReason;
  readonly pixelFallback: ReadState<PixelFallbackProjection>;
  readonly verdicts?: readonly ProbeVerdictLike[];
}): CoverageRenderEvidence {
  let passed = 0;
  let failed = 0;
  let unverified = 0;
  for (const v of params.verdicts ?? []) {
    if (v.state === 'passed') passed++;
    else if (v.state === 'failed') failed++;
    else unverified++;
  }
  return {
    completeCoverageClaimed: false,
    ...(params.unscorableReason ? { unscorableReason: params.unscorableReason } : {}),
    pixelFallback: params.pixelFallback,
    probeCounts: { passed, failed, unverified },
  };
}
