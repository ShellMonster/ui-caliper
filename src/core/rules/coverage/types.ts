import type { FindingRule } from '../../rule-catalog.js';
import type { CoordUnit, FindingAxis } from '../../types/base.js';
import type { BoxRect } from '../../types/bounds.js';
import type { ProbeVerdict } from '../../types/l0/extensions.js';
import type { SpacingAnnotation } from '../../types/l0/finding.js';
import type { PaintRef } from '../../types/paint.js';

export type CoverageDeltaKind = 'unit' | 'ratio' | 'line-count';

export interface CoverageFindingCandidate {
  readonly rule: FindingRule;
  readonly axis: FindingAxis;
  readonly severity: 'error' | 'warn';
  readonly subject: PaintRef;
  readonly anchor: PaintRef;
  readonly witnessId: string;
  readonly frameId: string;
  readonly deltaKind: CoverageDeltaKind;
  readonly deltaValue: number;
  readonly unit: CoordUnit;
  readonly message: string;
  readonly spacingMetrics?: SpacingAnnotation;
  readonly chartMetrics?: Readonly<{
    readonly plotRect: BoxRect;
    readonly uniformRatio: number;
    readonly validPixels: number;
    readonly ticks: number;
    readonly legend: boolean;
  }>;
}

export interface CoverageRuleSkip {
  readonly rule: FindingRule;
  readonly witnessId?: string;
  readonly reason: string;
}

export interface CoverageRuleOutput {
  readonly candidates: readonly CoverageFindingCandidate[];
  readonly verdicts: readonly ProbeVerdict[];
  readonly skips: readonly CoverageRuleSkip[];
}
