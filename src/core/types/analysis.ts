import type { AnalysisCoverage } from './evidence.js';
import type { LayoutFinding } from './l0/finding.js';
import type { GridMetrics, PerfStats } from './l0/metrics.js';
import type { AtomDecision, PixelRail } from './l0/rail.js';
import type { GuidelineAnalysis } from './l1/guideline.js';
import type { SpecViolation } from './l2/spec.js';

export interface RailGridAnalysis {
  readonly guidelines?: GuidelineAnalysis;
  readonly specViolations?: readonly SpecViolation[];
  readonly specSkips?: readonly { readonly ruleId: string; readonly skipReason: string }[];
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
