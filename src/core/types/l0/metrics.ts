import type { FindingRule } from '../../rule-catalog.js';

export interface ExtractionBudget {
  /** Adapter dropped rows or atoms before core analysis. Sample counts alone do not imply loss. */
  readonly samplingTruncated?: boolean;
  /** Adapter-reported stop condition. Absence means the adapter did not report it. */
  readonly stopReason?: string;
  /** Reaching a sampling cap alone does not establish how many atoms were omitted. */
  readonly budgetReached?: boolean;
}

export interface CandidateCounts {
  readonly limit: number;
  readonly truncatedQueries: number;
  readonly examined: number;
}

export interface TruncationDiagnostics {
  readonly atoms?: {
    readonly limit: number;
    readonly total: number;
    readonly retained: number;
  };
  /** Totals over reported stages. The aggregate limit is the largest cap that truncated. */
  readonly candidates?: CandidateCounts & {
    /** Bounded member scans, including visits before an early match. */
    readonly railMembers?: CandidateCounts;
    /** Candidate comparisons and capacity evictions, excluding geometric expiry. */
    readonly activeWindow?: CandidateCounts;
    readonly spacing?: CandidateCounts;
    /** Label searches stopped by either form budget. Examined counts field candidates only. */
    readonly form?: CandidateCounts;
    /** Index visits including pruned nodes. Its truncated queries are a subset of form.truncatedQueries. */
    readonly formNodes?: CandidateCounts;
    readonly gridSkipped?: number;
  };
  readonly findings?: {
    readonly limit: number;
    readonly attempted: number;
    /** Known discarded DOM findings by rule, excluding unexamined candidates. */
    readonly droppedByRule?: Partial<Record<FindingRule, number>>;
    readonly retained: number;
  };
}

export interface PerfStats extends ExtractionBudget {
  /** Run-local IDs checked by the adapter for foreground occlusion. */
  readonly probedOpticalAtomIds?: readonly string[];
  readonly domNodesVisited?: number;
  readonly prunedSubtrees?: number;
  readonly tableRowsSampled?: number;
  readonly virtualItemsSampled?: number;
  readonly atomsExtracted: number;
  readonly xRailCount: number;
  readonly yRailCount: number;
  readonly extractTimeMs?: number;
  readonly analysisTimeMs: number;
  /** Number of fullscreen tiled/rotated watermark overlays temporarily isolated during optical screenshot capture. */
  readonly watermarksIsolated?: number;
  readonly truncation?: TruncationDiagnostics;
  readonly gridCandidates?: number;
  readonly gridItemsChecked?: number;
}

export interface GridMetrics {
  readonly totalAtoms: number;
  readonly totalXRails: number;
  readonly totalYRails: number;
  readonly strongXRails: number;
  readonly strongYRails: number;
  readonly alignedEdgeCount: number;
  readonly offRailEdgeCount: number;
  readonly newRailEdgeCount: number;
  /** Fraction [0..1] of measured edges snapping onto shared multi-element rails. */
  readonly railCoverageRatio: number;
  /** Fraction [0..1] of measured edges in the near-miss off-rail drift band. */
  readonly offRailRatio: number;
  readonly findingCount: number;
  readonly crossRegionFindingCount: number;
  /** 0..100 layout cleanliness score combining off-rail penalty, finding severity, and rail cohesion. */
  readonly gridScore: number;
}
