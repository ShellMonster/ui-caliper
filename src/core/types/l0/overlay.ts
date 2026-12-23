import type { FindingRule } from '../../rule-catalog.js';
import type { CoordUnit, ExtractionConfidence, FindingAxis, LayerKind } from '../base.js';
import type { BoxRect } from '../bounds.js';
import type { OpticalTextMetrics, SpacingAnnotation } from './finding.js';
import type { GridMetrics } from './metrics.js';

/**
 * Minimal serializable DTO passed into either the browser `<canvas>` or Node offscreen redline renderer
 * so IPC / rendering never clones full atom/decision graphs.
 */
export interface OverlayDto<R extends string = FindingRule> {
  readonly unit?: CoordUnit;
  /** Precomputed single-source telemetry HUD line shared by Web Canvas and Node offscreen renderers. */
  readonly hudTitle: string;
  readonly layer?: {
    readonly kind: LayerKind;
    readonly label: string;
    readonly surfaceRect?: BoxRect;
    readonly triggerRect?: BoxRect;
  };
  readonly metrics: Pick<
    GridMetrics,
    'gridScore' | 'strongXRails' | 'strongYRails' | 'findingCount'
  > & {
    readonly totalAtoms?: number;
    readonly extractionConfidence?: ExtractionConfidence;
  };
  readonly xRails: ReadonlyArray<{ readonly coord: number; readonly weight: number }>;
  readonly yRails: ReadonlyArray<{ readonly coord: number; readonly weight: number }>;
  readonly findings: ReadonlyArray<{
    readonly id: string;
    readonly rule: R;
    readonly axis: FindingAxis;
    readonly severity: 'error' | 'warn';
    readonly deltaPx: number;
    /** Precomputed single-source callout badge shared by Web Canvas and Node offscreen renderers. */
    readonly badgeText: string;
    readonly railCoord?: number;
    readonly anchorRect: BoxRect;
    readonly subjectRect: BoxRect;
    readonly opticalMetrics?: OpticalTextMetrics;
    readonly spacingMetrics?: SpacingAnnotation;
  }>;
}
