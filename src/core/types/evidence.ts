import type { ExtractionConfidence } from './base.js';
import type { SafeAreaCoverageStatus, SafeAreaEdgeCoverage } from './bounds.js';
import type { ExtractionBudget, TruncationDiagnostics } from './l0/metrics.js';
import type { OpticalDisabledReason, OpticalOcclusionSkip } from './paint.js';
import type { TypographyCoverage } from './typography.js';

export interface AnalysisCoverage {
  /**
   * Runtime coverage reports executed checks only and never claims complete defect coverage
   * without human ground-truth annotations.
   */
  readonly completeCoverageClaimed: false;
  /** Confidence tier of atom extraction relative to page DOM density (`normal` | `low-coverage` | `unscorable`). */
  readonly extractionConfidence?: ExtractionConfidence;
  readonly atoms: ExtractionBudget & {
    readonly collected: number;
    readonly retained: number;
    readonly truncated: number;
  };
  readonly bounds: {
    readonly withVisualRect: number;
    readonly withHitRect: number;
    readonly withVisibleRect: number;
  };
  readonly geometry: {
    readonly railsExecuted: boolean;
    readonly spacingExecuted: boolean;
    readonly domRulesApplicable?: boolean;
    readonly domRulesExecuted: boolean;
    readonly mobileRulesApplicable: boolean;
    readonly truncated: boolean;
    /** Original stage counters before any subsequent merge or global cap. */
    readonly truncation?: {
      readonly rails?: TruncationDiagnostics;
      readonly spacing?: TruncationDiagnostics;
      readonly dom?: TruncationDiagnostics;
      readonly mergedFindingsDropped?: number;
    };
  };
  readonly safeArea: {
    readonly applicable: boolean;
    readonly status: SafeAreaCoverageStatus;
    readonly top?: SafeAreaEdgeCoverage;
    readonly bottom?: SafeAreaEdgeCoverage;
    readonly left?: SafeAreaEdgeCoverage;
    readonly right?: SafeAreaEdgeCoverage;
  };
  readonly optical: {
    readonly executed: boolean;
    readonly disabledReason?: OpticalDisabledReason;
    /** Actual occlusion mask count when `disabledReason === 'occlusion-limit-exceeded'`. */
    readonly occlusionCount?: number;
    /** Enforced occlusion mask cap when `disabledReason === 'occlusion-limit-exceeded'`. */
    readonly occlusionLimit?: number;
    /** Cumulative propagated sibling backdrop rect references when `disabledReason === 'occlusion-propagation-budget-exceeded'`. */
    readonly occlusionPropagationRefs?: number;
    /** Enforced per-parent sibling backdrop propagation budget when `disabledReason === 'occlusion-propagation-budget-exceeded'`. */
    readonly occlusionPropagationBudget?: number;
    readonly eligible: number;
    readonly skippedOccluded: number;
    readonly skippedTruncated: number;
    readonly evaluable: number;
    readonly evaluated: number;
    readonly insufficientEvidence: number;
    readonly occludedAtoms: readonly OpticalOcclusionSkip[];
    /** Browser visibility probes alone do not establish pixel contrast. */
    readonly probedOpticalAtomIds?: readonly string[];
    /** Controls that passed the pixel contrast rule, excluding exemptions and missing ink. */
    readonly contrastPassedAtomIds?: readonly string[];
  };
  /** Healthy visible image evidence for proving `image-aspect-distortion` resolution across diffs. */
  readonly media?: {
    readonly healthyImages?: readonly { readonly selector: string; readonly label: string }[];
    readonly imagesTruncated?: boolean;
  };
  /** Typography telemetry coverage status (`measured` vs `not-run`). */
  readonly typography?: TypographyCoverage;
  /** Extension-channel truncation status, decoupled from core `geometry.truncated`. */
  readonly extensions?: {
    readonly truncated: boolean;
    readonly truncatedChannels: readonly string[];
  };
}
