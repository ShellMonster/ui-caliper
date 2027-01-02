import type {
  AnalysisCoverage,
  AnalyzerOptions,
  CoordUnit,
  FindingRule,
  LayoutFinding,
  SafeAreaInsets,
  VisualAtom,
} from '../src/index.js';

/**
 * Supported evaluation platforms.
 * `macos` can run offline via Protocol 1.0.0 AX capture parsing when explicitly enabled
 * (e.g. `preset: 'four-platform'`, `enableMacosOfflineDriver: true`, or custom `drivers`).
 */
export type EvaluationPlatform = 'web' | 'android' | 'ios' | 'macos';

export type ActiveEvaluationPlatform = 'web' | 'android' | 'ios';

export type EvaluationPreset =
  | 'default'
  | 'scaled'
  | 'four-platform'
  | 'four-platform-scaled'
  | 'custom';

export type FaultCategory = 'geometry' | 'spacing' | 'collision' | 'mobile-safe-area';

export type FaultDirection =
  | 'left'
  | 'right'
  | 'top'
  | 'bottom'
  | 'horizontal'
  | 'vertical'
  | 'size';

export type InvariantKind =
  | 'base'
  | 'translation'
  | 'enumeration-order'
  | 'density-scale'
  | 'mirror-x';

export type ElementRole =
  | 'card'
  | 'button'
  | 'field'
  | 'heading'
  | 'nav'
  | 'pill';

export interface LogicalRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/**
 * Platform-agnostic ground-truth UI element specification.
 * Constructed purely from the scene generator, never from engine outputs.
 */
export interface GroundTruthElement {
  readonly id: string;
  readonly role: ElementRole;
  readonly label: string;
  readonly rect: LogicalRect;
  /** Optional parent element id (e.g. a card or nav container). */
  readonly parentId?: string;
  /** Whether the element is expected to be extracted as a VisualAtom by platform adapters. */
  readonly expectCaptured?: boolean;
  /** Optional visual chrome styling hints for faithful platform emission. */
  readonly style?: {
    readonly borderRadiusPx?: number;
    readonly hasDistinctSurface?: boolean;
  };
}

/**
 * Single-variable injected ground-truth fault annotation.
 * Matching requires rule + exact subject/anchor identity + direction (never count-based).
 */
export interface GroundTruthFault {
  readonly id: string;
  readonly rule: FindingRule;
  readonly category: FaultCategory;
  /** Exact semantic id of the mutated/offending element. */
  readonly subjectId: string;
  /** Exact semantic id of the reference/anchor element when applicable. */
  readonly anchorId?: string;
  /**
   * Optional set of valid anchor ids for group rules where any adjacent peer in the same
   * group is a valid geometric reference (e.g. sibling-gap-inconsistent or rail peers).
   */
  readonly allowedAnchorIds?: readonly string[];
  /**
   * True when subject and anchor are geometrically interchangeable (e.g. element-overlap,
   * element-crowded, block-gap-collapsed, sibling-gap-inconsistent). Even when symmetric,
   * both endpoints MUST match exact ground-truth element ids.
   */
  readonly symmetricPair?: boolean;
  /** Required axis or edge direction of the injected defect. */
  readonly direction: FaultDirection;
  /** Exact mathematical magnitude of the injected defect in logical units. */
  readonly expectedDeltaPx: number;
  /** Ground-truth element ids that MUST be captured for this fault to be observable. */
  readonly requiredCapturedIds: readonly string[];
  readonly description: string;
}

export interface GroundTruthScene {
  readonly sceneId: string;
  readonly scenarioId: string;
  readonly category: FaultCategory;
  /** Primary target rule for this scenario (used so clean cases remain in `byRule` denominators). */
  readonly targetRule: FindingRule;
  readonly variant: 'clean' | 'fault';
  readonly invariant: InvariantKind;
  readonly seed: number;
  readonly viewport: { readonly width: number; readonly height: number };
  readonly scaleFactor: number;
  readonly safeAreaInsets?: SafeAreaInsets;
  readonly analyzerOptions?: AnalyzerOptions;
  /** Ordered list of ground-truth elements (root containers + leaf controls). */
  readonly elements: readonly GroundTruthElement[];
  /** Empty for clean scenes; contains exact injected fault(s) for fault scenes. */
  readonly expectedFaults: readonly GroundTruthFault[];
  /** Invariants mathematically valid for this scene. */
  readonly applicableInvariants: readonly InvariantKind[];
}

export interface ScenarioPairSpec {
  readonly scenarioId: string;
  readonly category: FaultCategory;
  readonly targetRule: FindingRule;
  readonly applicablePlatforms: readonly EvaluationPlatform[];
  readonly applicableInvariants: readonly InvariantKind[];
  readonly buildPair: (platform: EvaluationPlatform, seed: number) => {
    readonly clean: GroundTruthScene;
    readonly fault: GroundTruthScene;
  };
}

export type DriverExecutionStatus = 'ok' | 'skipped' | 'unknown' | 'error';

export type DriverEvidenceSource =
  | 'synthetic-dom-chromium'
  | 'synthetic-android-xml'
  | 'synthetic-ios-json'
  | 'synthetic-macos-ax-protocol'
  | 'custom';

export interface DriverEvidenceScope {
  readonly source: DriverEvidenceSource;
  readonly geometryOnly: boolean;
  readonly opticalChecked: boolean;
  readonly liveDeviceOrWindowCapture: boolean;
  readonly coordinateSpace?: 'viewport-local' | 'window-local-from-global';
  readonly globalOriginPt?: { readonly x: number; readonly y: number };
  readonly protocolSchemaVersion?: string;
  readonly coverage?: AnalysisCoverage;
}

export interface DriverExecutionResult {
  readonly status: DriverExecutionStatus;
  readonly platform: EvaluationPlatform;
  readonly unit: CoordUnit;
  readonly scaleFactor: number;
  readonly atoms: readonly VisualAtom[];
  readonly findings: readonly LayoutFinding[];
  readonly durationMs: number;
  readonly reason?: string;
  readonly evidenceScope?: DriverEvidenceScope;
}

export interface PlatformEvaluationDriver {
  readonly platform: EvaluationPlatform;
  readonly unit: CoordUnit;
  readonly defaultScaleFactor: number;
  readonly alternateScaleFactors: readonly number[];
  readonly supportedInvariants: readonly InvariantKind[];
  setup?(): Promise<void>;
  teardown?(): Promise<void>;
  execute(scene: GroundTruthScene): Promise<DriverExecutionResult>;
}

export type FaultOutcomeStatus =
  | 'matched'
  | 'missed'
  | 'wrong-object'
  | 'wrong-direction'
  | 'wrong-delta'
  | 'uncaptured'
  | 'undecidable';

export interface FaultMatchDetail {
  readonly expected: GroundTruthFault;
  readonly status: FaultOutcomeStatus;
  readonly unit: CoordUnit;
  readonly matchedFindingId?: string;
  readonly measuredDeltaPx?: number;
  readonly absDeviationPx?: number;
  readonly tolerancePx?: number;
  readonly toleranceReason?: string;
  readonly observedSubjectId?: string;
  readonly observedAnchorId?: string;
  readonly observedAxis?: string;
  readonly observedDirection?: string;
  readonly missingCapturedIds?: readonly string[];
  readonly note?: string;
}

export interface UnmatchedFindingDetail {
  readonly findingId: string;
  readonly rule: FindingRule;
  readonly subjectId?: string;
  readonly anchorId?: string;
  readonly deltaPx: number;
  readonly reason:
    | 'clean-false-positive'
    | 'extra-finding'
    | 'wrong-object'
    | 'wrong-direction'
    | 'wrong-delta';
}

export interface CaseEvaluationResult {
  readonly caseKey: string;
  readonly platform: EvaluationPlatform;
  readonly unit: CoordUnit;
  readonly expectedUnit: CoordUnit;
  readonly unitMismatch: boolean;
  readonly scenarioId: string;
  readonly category: FaultCategory;
  readonly targetRule: FindingRule;
  readonly variant: 'clean' | 'fault';
  readonly invariant: InvariantKind;
  readonly seed: number;
  readonly scaleFactor: number;
  readonly driverStatus: DriverExecutionStatus;
  readonly driverReason?: string;
  readonly durationMs: number;
  readonly expectedCaptureCount: number;
  readonly capturedExpectedCount: number;
  readonly missingExpectedIds: readonly string[];
  readonly duplicateCapturedIds: readonly string[];
  readonly geometryMismatchIds: readonly string[];
  readonly totalCapturedAtoms: number;
  readonly faultDetails: readonly FaultMatchDetail[];
  readonly unmatchedFindings: readonly UnmatchedFindingDetail[];
  readonly evidenceScope?: DriverEvidenceScope;
}

export interface UnitDeviationMetrics {
  readonly unit: CoordUnit;
  readonly sampleCount: number;
  readonly p95Deviation: number | null;
  readonly maxDeviation: number | null;
  readonly meanDeviation: number | null;
}

export interface AggregatedMetrics {
  readonly totalCases: number;
  readonly cleanCases: number;
  readonly faultCases: number;
  readonly driverErrorCases: number;
  readonly driverSkippedCases: number;
  readonly driverUnknownCases: number;
  /** Element-level capture ratio: capturedExpectedElements / totalExpectedElements. */
  readonly expectedElements: number;
  readonly capturedElements: number;
  readonly captureRate: number | null;
  readonly missingCaptureCases: number;
  readonly duplicateCaptureCases: number;
  readonly geometryMismatchCases: number;
  readonly unitMismatchCases: number;
  /** End-to-end positive accounting (uncaptured & undecidable positives stay in denominator). */
  readonly totalLabeledPositives: number;
  readonly capturedLabeledPositives: number;
  readonly truePositives: number;
  readonly falseNegatives: number;
  readonly uncapturedPositives: number;
  readonly undecidablePositives: number;
  readonly falsePositives: number;
  readonly cleanFalsePositiveCases: number;
  readonly cleanFalsePositiveRate: number | null;
  /** Precision = TP / (TP + FP), null when TP + FP === 0. */
  readonly precision: number | null;
  /** End-to-end Recall = TP / totalLabeledPositives (includes uncaptured & undecidable). */
  readonly endToEndRecall: number | null;
  /** Captured-only Recall = TP / capturedLabeledPositives (diagnostic only). */
  readonly capturedRecall: number | null;
  /** Object localization rate among findings that matched the expected rule. */
  readonly ruleMatchAttempts: number;
  readonly localizationErrors: number;
  readonly directionErrors: number;
  readonly deltaErrors: number;
  readonly objectLocalizationRate: number | null;
  /** Deviation statistics across matched True Positives (|measuredDeltaPx - expectedDeltaPx|). */
  readonly deviationSampleCount: number;
  readonly p95DeviationPx: number | null;
  readonly maxDeviationPx: number | null;
  readonly meanDeviationPx: number | null;
  /** Per-unit deviation statistics so px / dp / pt are never conflated. */
  readonly deviationByUnit: Record<string, UnitDeviationMetrics>;
}

export interface EvaluationEvidenceSummary {
  readonly syntheticOnly: boolean;
  readonly liveDeviceOrWindowCaptureCases: number;
  readonly geometryOnlyCases: number;
  readonly opticalCheckedCases: number;
  readonly negativeGlobalCoordCases: number;
  readonly sourcesByPlatform: Record<string, readonly string[]>;
  readonly excludedRulesByPlatform: Record<string, readonly FindingRule[]>;
  readonly uncapturedPositives: number;
  readonly falsePositives: number;
  readonly unknownCases: number;
  readonly skippedCases: number;
  readonly errorCases: number;
}

export interface EvaluationReport {
  readonly generatedAt: string;
  readonly preset: EvaluationPreset;
  readonly seeds: readonly number[];
  readonly platforms: readonly EvaluationPlatform[];
  readonly invariants: readonly InvariantKind[];
  readonly totalDurationMs: number;
  readonly overall: AggregatedMetrics;
  readonly byPlatform: Record<string, AggregatedMetrics>;
  readonly byUnit: Record<string, AggregatedMetrics>;
  readonly byScenario: Record<string, AggregatedMetrics>;
  readonly byRule: Record<string, AggregatedMetrics>;
  readonly byInvariant: Record<string, AggregatedMetrics>;
  readonly evidenceSummary?: EvaluationEvidenceSummary;
  readonly cases: readonly CaseEvaluationResult[];
}

export interface EvaluationRunOptions {
  readonly preset?: EvaluationPreset;
  readonly seeds?: readonly number[];
  readonly platforms?: readonly EvaluationPlatform[];
  readonly scenarioIds?: readonly string[];
  readonly invariants?: readonly InvariantKind[];
  /**
   * Explicitly enable the built-in offline macOS AX Protocol 1.0.0 driver.
   * Defaults to `false` for `default`/`scaled`/`custom` presets so the original 3-platform
   * gate and unregistered-extension-slot behavior remain unchanged unless explicitly opted in.
   * Automatically `true` for `four-platform` and `four-platform-scaled` presets.
   */
  readonly enableMacosOfflineDriver?: boolean;
  /** Custom driver overrides (e.g. registering a custom macos driver or test double). */
  readonly drivers?: readonly PlatformEvaluationDriver[];
}
