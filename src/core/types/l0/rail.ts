import type { VisualAtom } from '../atom.js';
import type { AtomKind, Axis, EdgeType } from '../base.js';
import type { BoxRect } from '../bounds.js';
import type { AnalysisCoverage } from '../evidence.js';
import type { LayoutFinding } from './finding.js';
import type { GridMetrics, PerfStats } from './metrics.js';

export interface EdgeBinding {
  readonly atomId: string;
  readonly atomLabel: string;
  readonly atomKind: AtomKind;
  readonly atomSubKind?: VisualAtom['subKind'];
  readonly edge: EdgeType;
  readonly coord: number;
  readonly regionId: string;
}

/**
 * An invisible screen-wide horizontal (Y) or vertical (X) pixel grid rail
 * formed by complete-linkage clustering of edges within `alignTolerancePx`.
 */
export interface PixelRail {
  readonly id: string;
  readonly axis: Axis;
  readonly edge: EdgeType;
  readonly coord: number;
  readonly minCoord: number;
  readonly maxCoord: number;
  readonly weight: number;
  readonly distinctRegionCount: number;
  readonly members: readonly EdgeBinding[];
}

export type AlignmentStatus = 'aligned' | 'off_rail' | 'new_rail';

export interface EdgeEvaluation {
  readonly edge: EdgeType;
  readonly coord: number;
  readonly status: AlignmentStatus;
  readonly railId: string;
  readonly targetRailId?: string;
  readonly targetCoord?: number;
  readonly deltaPx: number;
  readonly anchorAtomIds?: readonly string[];
}

export interface AtomDecision {
  readonly atomId: string;
  readonly label: string;
  readonly kind: AtomKind;
  readonly selector: string;
  readonly testId?: string;
  readonly rect: BoxRect;
  readonly edges: {
    readonly left?: EdgeEvaluation;
    readonly right?: EdgeEvaluation;
    readonly top?: EdgeEvaluation;
    readonly bottom?: EdgeEvaluation;
    readonly midY?: EdgeEvaluation;
  };
}

export interface RailGridResult {
  readonly viewport: { readonly width: number; readonly height: number };
  readonly xRails: readonly PixelRail[];
  readonly yRails: readonly PixelRail[];
  readonly decisions: readonly AtomDecision[];
  readonly findings: readonly LayoutFinding[];
  readonly metrics: GridMetrics;
  readonly perf: PerfStats;
  /** Runtime execution, evidence-source, occlusion-skip, and truncation coverage summary. */
  readonly coverage?: AnalysisCoverage;
}
