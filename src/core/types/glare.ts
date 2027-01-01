import type { BoxRect } from './bounds.js';

export interface DarkSurfaceGlarePatch {
  readonly atomId: string;
  readonly selector: string;
  readonly label?: string;
  readonly rect: BoxRect;
  readonly roiPhysicalPixels: number;
  readonly erodedCoreAreaLogicalSq: number;
  readonly brightPixelRatio: number;
}

export type DarkSurfaceGlareSkipReason =
  | 'missing-screenshot'
  | 'invalid-scale-factor'
  | 'not-dark-canvas'
  | 'no-eligible-icon-slots';

export interface DarkSurfaceGlareResult {
  readonly state: 'measured' | 'skipped';
  readonly skipReason?: DarkSurfaceGlareSkipReason;
  readonly canvasDominantLuminance: number;
  readonly canvasDarkRatio: number;
  readonly roisEvaluated: number;
  readonly roisTruncated: number;
  readonly totalPixelsProcessed: number;
  readonly patches: readonly DarkSurfaceGlarePatch[];
}
