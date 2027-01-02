import type { FindingRule } from '../../../src/core/rule-catalog.js';
import type { VisualAtom } from '../../../src/core/types/atom.js';
import type { AtomKind, FindingAxis } from '../../../src/core/types/base.js';
import type { RailGridAnalysis } from '../../../src/core/types/analysis.js';
import type { LayoutFinding } from '../../../src/core/types/l0/finding.js';

export type AtomMatcher =
  | string
  | RegExp
  | {
      readonly id?: string | RegExp;
      readonly testId?: string | RegExp;
      readonly selector?: string | RegExp;
      readonly label?: string | RegExp;
      readonly kind?: AtomKind;
      readonly subKind?: VisualAtom['subKind'];
    };

export interface FindingContractItem {
  readonly rule: FindingRule;
  readonly subject: AtomMatcher;
  readonly anchor?: AtomMatcher;
  readonly axis?: FindingAxis;
  readonly severity?: 'error' | 'warn';
  /** Expected signed deltaPx (sign must match when |signedDelta| > tolerance). */
  readonly signedDelta: number;
  /** Allowed absolute delta tolerance in logical units (default: 0.5). */
  readonly tolerance?: number;
}

export interface FindingContractOptions {
  /** If true, additional unmatched findings are allowed (default: false — strict exact set). */
  readonly allowExtra?: boolean;
}

export interface CleanExecutionProofSpec {
  /** Targets that must be captured uniquely (exactly 1 match each) before asserting 0 FP. */
  readonly expectedTargets: readonly AtomMatcher[];
  /** Minimum total captured atoms (defaults to max(1, expectedTargets.length)). */
  readonly minAtoms?: number;
  /** Require `coverage` to be present on the analysis result (default: true). */
  readonly requireCoverage?: boolean;
  /** Require `coverage.geometry.railsExecuted === true` (default: true when coverage present). */
  readonly requireRailsExecuted?: boolean;
  /** Require `coverage.geometry.spacingExecuted === true` (default: true when coverage present). */
  readonly requireSpacingExecuted?: boolean;
  /** Require `coverage.optical.executed === true` and no `disabledReason` (default: false). */
  readonly requireOpticalExecuted?: boolean;
  /** Minimum `coverage.optical.evaluated` count when `requireOpticalExecuted` is true (default: 1). */
  readonly minOpticalEvaluated?: number;
  /** Reject truncated geometry/atom/optical runs (default: true). */
  readonly requireNoTruncation?: boolean;
  /** Restrict 0-finding assertion to specific rules (default: all L0 findings must be empty). */
  readonly forbidRules?: readonly FindingRule[];
}

export interface TierIsolationOptions {
  /** Assert that at least one of these non-L0 channels is populated on `extendedResult`. */
  readonly requirePopulatedChannels?: readonly (
    | 'guidelines'
    | 'specViolations'
    | 'advisories'
    | 'comparisons'
  )[];
}

export type AnalyzableResultInput =
  | RailGridAnalysis
  | {
      readonly analysis: RailGridAnalysis;
      readonly atoms?: readonly VisualAtom[];
    };

export type FindingInputList = readonly LayoutFinding[];
