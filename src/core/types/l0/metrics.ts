import type { FindingRule } from '../../rule-catalog.js';
import type {
  CandidateCounts,
  ExtractionBudget,
  ObservationStats,
} from '../observation.js';

export type { CandidateCounts, ExtractionBudget };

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
    /** Bounded candidate rail searches around an unaligned edge. */
    readonly candidateRails?: CandidateCounts;
    /** Candidate comparisons and capacity evictions, excluding geometric expiry. */
    readonly activeWindow?: CandidateCounts;
    readonly spacing?: CandidateCounts;
    /** Label searches stopped by either form budget. Examined counts field candidates only. */
    readonly form?: CandidateCounts;
    /** Index visits including pruned nodes. Its truncated queries are a subset of form.truncatedQueries. */
    readonly formNodes?: CandidateCounts;
    /** Spatial/index visit-budget stops (nodes/entries/predicates), distinct from hit-count caps. */
    readonly visitBudget?: CandidateCounts & {
      readonly reasons?: Partial<
        Record<'max-nodes' | 'max-entries' | 'max-predicate-calls', number>
      >;
    };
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

export interface PerfStats extends ObservationStats {
  readonly truncation?: TruncationDiagnostics;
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
