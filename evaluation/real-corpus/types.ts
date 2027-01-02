import type {
  AnalyzerOptions,
  CoordUnit,
  FindingAxis,
  FindingRule,
  LayoutFinding,
  PlatformKind,
  SpacingRuleOptions,
  VisualAtom,
  AnalysisCoverage,
} from '../../src/index.js';

export const HIGH_RISK_FAMILY_IDS = [
  'F01',
  'F02',
  'F03',
  'F04',
  'F05',
  'F06',
  'F07',
  'F08',
  'F09',
  'F10',
  'F11',
  'F12',
] as const;

export type HighRiskFamilyId = (typeof HIGH_RISK_FAMILY_IDS)[number];

export type SourceOriginKind =
  | 'anonymized-real-capture'
  | 'faithful-real-reconstruction';

export type WritingDirection = 'ltr' | 'rtl';
export type ColorTheme = 'light' | 'dark';
export type AnnotationScope = 'exhaustive-view' | 'scoped-roi';
export type EvaluatedDomain = 'geometry' | 'optical' | 'typography';
export type SnapshotFormat =
  | 'web-capture-json'
  | 'android-xml'
  | 'ios-wda-json'
  | 'macos-ax-json';
export type CorpusSplitKind = 'dev' | 'holdout';
export type FourStateKind = 'A' | 'N' | 'B' | 'A_prime';

export interface LogicalRectSpec {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface SideTableTargetBinding {
  readonly bindingId: string;
  readonly layerId?: string;
  /** CSS selector path (must NOT rely on synthetic data-testid) or native path pattern. */
  readonly selectorPattern?: string;
  /** Native tree node index / identifier hint (never pollutes DOM). */
  readonly nativeNodeIndex?: number;
  /** Expected semantic role/subKind/tag family (e.g. button, card, field, heading, pill, label, table). */
  readonly role: string;
  /** Substring or exact label/text fingerprint to disambiguate siblings without data-testid. */
  readonly labelFingerprint?: string;
  readonly expectedRect: LogicalRectSpec;
  readonly rectTolerance?: number;
}

export interface ExpectedFindingSpec {
  readonly id: string;
  readonly layerId: string;
  readonly rule: FindingRule;
  readonly subjectBindingId: string;
  readonly anchorBindingId: string;
  /** Optional alternate valid anchor bindings for group/peer rules. */
  readonly allowedAnchorBindingIds?: readonly string[];
  /** True when subject and anchor endpoints may swap geometrically. */
  readonly symmetricPair?: boolean;
  /** True when the rule emits subject === anchor (self-anchored). */
  readonly selfAnchor?: boolean;
  readonly axis: FindingAxis;
  readonly signedDelta: number;
  /** Optional explicit tolerance override (e.g. optical contrast ratio or luminance delta). */
  readonly deltaTolerance?: number;
  readonly severity: 'error' | 'warn';
  /** Quantization edge count k used in k * 0.5 / scaleFactor + 0.05 (defaults by rule). */
  readonly quantizationEdges?: number;
  readonly notes?: string;
}

export interface ForbiddenFpRule {
  readonly bindingId: string;
  readonly layerId?: string;
  readonly rules: readonly (FindingRule | '*')[];
  readonly reason: string;
}

export interface GrayZoneEntry {
  readonly id: string;
  readonly layerId: string;
  readonly rule: FindingRule;
  readonly subjectBindingId: string;
  readonly anchorBindingId?: string;
  readonly reason: string;
}

export type PerturbationOp =
  | {
      readonly kind: 'reorder-siblings';
      readonly containerKey?: string;
    }
  | {
      readonly kind: 'reorder-xml-attrs';
    }
  | {
      readonly kind: 'subtolerance-shift';
      readonly bindingId: string;
      readonly nodeRef: string;
      readonly dx: number;
      readonly dy: number;
    }
  | {
      readonly kind: 'harmless-metadata-tweak';
      readonly note: string;
    };

export type InjectionOp =
  | {
      readonly kind: 'shift-rect';
      readonly bindingId: string;
      readonly nodeRef: string;
      readonly dx: number;
      readonly dy: number;
      readonly dw?: number;
      readonly dh?: number;
      /** Also shift child nodes inside the container (e.g. moving a card with its children). */
      readonly shiftChildren?: boolean;
      /** Update window/clipping bounds on macOS nodes when shifting inside window. */
      readonly updateClipped?: boolean;
    }
  | {
      readonly kind: 'shift-content-bounds';
      readonly bindingId: string;
      readonly nodeRef: string;
      readonly dLeft: number;
      readonly dTop: number;
      readonly dRight: number;
      readonly dBottom: number;
      readonly childNodeRefs?: readonly string[];
    }
  | {
      readonly kind: 'mutate-typography';
      readonly bindingId: string;
      readonly nodeRef: string;
      readonly sampleId?: string;
      readonly fromFontSize?: number;
      readonly toFontSize?: number;
      readonly fromLineHeight?: number;
      readonly toLineHeight?: number;
      readonly fromWrappedLineCount?: number;
      readonly toWrappedLineCount?: number;
    }
  | {
      readonly kind: 'add-table-drift';
      readonly tableSelector: string;
      readonly tableLabel: string;
      readonly columnIndex: number;
      readonly headerLabel: string;
      readonly headerRect: LogicalRectSpec;
      readonly cellRect: LogicalRectSpec;
      readonly leftDeltaPx: number;
      readonly rightDeltaPx: number;
    }
  | {
      readonly kind: 'recolor-ink-box';
      readonly bindingId: string;
      readonly boxRect: LogicalRectSpec;
      readonly fromInkRgb: readonly [number, number, number];
      readonly toInkRgb: readonly [number, number, number];
      readonly bgRgb: readonly [number, number, number];
      /** Optional color match tolerance in RGB Euclidean distance (default 35). */
      readonly matchTolerance?: number;
    }
  | {
      readonly kind: 'recolor-card-surface';
      readonly bindingId: string;
      readonly boxRect: LogicalRectSpec;
      readonly borderRadiusPx?: number;
      readonly fromSurfaceRgb: readonly [number, number, number];
      readonly toSurfaceRgb: readonly [number, number, number];
      readonly fromBorderRgb?: readonly [number, number, number];
      readonly toBorderRgb?: readonly [number, number, number];
      readonly matchTolerance?: number;
    }
  | {
      readonly kind: 'paint-clipped-edge-ink';
      readonly bindingId: string;
      readonly boxRect: LogicalRectSpec;
      readonly edge: 'left' | 'right' | 'top' | 'bottom';
      readonly inkRgb: readonly [number, number, number];
      readonly bgRgb: readonly [number, number, number];
      readonly thicknessLogical?: number;
    };

export type PreCheckSpec =
  | {
      readonly kind: 'unique-target-shift';
      readonly nodeRef: string;
      readonly expectedRect: LogicalRectSpec;
      readonly tolerance?: number;
    }
  | {
      readonly kind: 'visible-gap-eq';
      readonly nodeRefA: string;
      readonly nodeRefB: string;
      readonly axis: 'horizontal' | 'vertical';
      readonly expectedGap: number;
      readonly tolerance?: number;
    }
  | {
      readonly kind: 'typography-eq';
      readonly nodeRef: string;
      readonly sampleId?: string;
      readonly expectedFontSize?: number;
      readonly expectedLineHeight?: number;
      readonly expectedWrappedLineCount?: number;
    }
  | {
      readonly kind: 'contrast-ratio-range';
      readonly boxRect: LogicalRectSpec;
      readonly bgRgb: readonly [number, number, number];
      readonly minRatio: number;
      readonly maxRatio: number;
    }
  | {
      readonly kind: 'clipped-edge-ink';
      readonly boxRect: LogicalRectSpec;
      readonly edge: 'left' | 'right' | 'top' | 'bottom';
      readonly bgRgb: readonly [number, number, number];
      readonly minInkPixels: number;
    }
  | {
      readonly kind: 'surface-luminance-delta-max';
      readonly boxRect: LogicalRectSpec;
      readonly maxLuminanceDelta: number;
    }
  | {
      readonly kind: 'content-bounds-eq';
      readonly nodeRef: string;
      readonly expectedContentBounds: {
        readonly left: number;
        readonly top: number;
        readonly right: number;
        readonly bottom: number;
      };
      readonly tolerance?: number;
    }
  | {
      readonly kind: 'table-drift-present';
      readonly tableSelector: string;
      readonly columnIndex: number;
      readonly expectedLeftDeltaPx: number;
    };

export interface CounterfactualInjectionPlan {
  readonly description: string;
  readonly ops: readonly InjectionOp[];
  readonly preChecks: readonly PreCheckSpec[];
  /** Direct injected defects D (pre-declared, never dynamically relaxed). */
  readonly injectedDirectDefects: readonly ExpectedFindingSpec[];
  /** Geometrically necessary concomitant defects C (explicitly pre-declared). */
  readonly expectedConcomitantDefects: readonly ExpectedFindingSpec[];
  /** Baseline defect IDs R eliminated by design in state B. */
  readonly removedBaselineDefectIds: readonly string[];
  /** Nearby benign target binding IDs that must remain 0 FP and captured. */
  readonly protectedBenignBindingIds: readonly string[];
}

export interface MotherSampleManifest {
  readonly sampleId: string;
  readonly split?: CorpusSplitKind;
  readonly familyId: HighRiskFamilyId;
  readonly sourceClusterId: string;
  readonly originKind: SourceOriginKind;
  readonly license: string;
  readonly platform: PlatformKind;
  readonly viewport: { readonly width: number; readonly height: number };
  readonly scaleFactor: number;
  readonly direction: WritingDirection;
  readonly theme: ColorTheme;
  readonly annotationScope: AnnotationScope;
  readonly snapshotFormat: SnapshotFormat;
  readonly snapshotPath: string;
  readonly screenshotPath?: string;
  readonly splitLayers?: boolean;
  readonly analyzerOptions?: AnalyzerOptions;
  readonly spacingOptions?: SpacingRuleOptions;
  readonly checkPillOptical?: boolean;
  readonly allowBudgetDegraded?: boolean;
  readonly targetBindings: readonly SideTableTargetBinding[];
  readonly requiredCapturedTargets: readonly string[];
  readonly requiredEvaluatedDomains: readonly EvaluatedDomain[];
  readonly baselineExpectedTP: readonly ExpectedFindingSpec[];
  readonly forbiddenFP: readonly ForbiddenFpRule[];
  readonly monitoredGrayZone: readonly GrayZoneEntry[];
  readonly negativePerturbation: {
    readonly description: string;
    readonly ops: readonly PerturbationOp[];
  };
  readonly counterfactualInjection: CounterfactualInjectionPlan;
}

export interface GroundTruthManifestV2 {
  readonly manifestVersion: 2;
  readonly corpusId: string;
  readonly split?: CorpusSplitKind;
  readonly description: string;
  readonly samples: readonly MotherSampleManifest[];
}

export interface ViewExecutionSnapshot {
  readonly layerId: string;
  readonly platform: PlatformKind;
  readonly unit: CoordUnit;
  readonly scaleFactor: number;
  readonly atoms: readonly VisualAtom[];
  readonly findings: readonly LayoutFinding[];
  readonly coverage: AnalysisCoverage;
}

export interface BoundAtomMap {
  readonly byBindingId: ReadonlyMap<string, readonly { readonly layerId: string; readonly atom: VisualAtom }[]>;
  readonly byAtomKey: ReadonlyMap<string, string>;
  readonly missingRequired: readonly string[];
  readonly duplicateRequired: readonly string[];
}

export interface MatchedPairDetail {
  readonly expectedId: string;
  readonly findingId: string;
  readonly rule: FindingRule;
  readonly layerId: string;
  readonly subjectBindingId: string;
  readonly anchorBindingId: string;
  readonly expectedDelta: number;
  readonly actualDelta: number;
  readonly absDeltaError: number;
  readonly tolerance: number;
  readonly normalizedError: number;
}

export interface BipartiteMatchResult {
  readonly matched: readonly MatchedPairDetail[];
  readonly falseNegatives: readonly ExpectedFindingSpec[];
  readonly falsePositives: readonly {
    readonly layerId: string;
    readonly finding: LayoutFinding;
    readonly subjectBindingId?: string;
    readonly anchorBindingId?: string;
  }[];
  readonly grayZoneMatches: readonly {
    readonly grayZoneId: string;
    readonly findingId: string;
  }[];
  readonly forbiddenFpHits: readonly {
    readonly bindingId: string;
    readonly rule: FindingRule;
    readonly findingId: string;
    readonly reason: string;
  }[];
  readonly totalNormalizedError: number;
}

export interface PreCheckResult {
  readonly ok: boolean;
  readonly checks: readonly {
    readonly kind: PreCheckSpec['kind'];
    readonly ok: boolean;
    readonly detail: string;
  }[];
}

export interface SingleStateEvaluation {
  readonly state: FourStateKind;
  readonly ok: boolean;
  readonly durationMs: number;
  readonly missingRequiredTargets: readonly string[];
  readonly duplicateRequiredTargets: readonly string[];
  readonly domainFailures: readonly string[];
  readonly preCheck?: PreCheckResult;
  readonly match: BipartiteMatchResult;
  readonly protectedBenignViolations: readonly string[];
  readonly equivalenceErrors: readonly string[];
  readonly views: readonly ViewExecutionSnapshot[];
}

export interface FourStateSampleResult {
  readonly sampleId: string;
  readonly familyId: HighRiskFamilyId;
  readonly sourceClusterId: string;
  readonly platform: PlatformKind;
  readonly ok: boolean;
  readonly durationMs: number;
  readonly states: {
    readonly A: SingleStateEvaluation;
    readonly N: SingleStateEvaluation;
    readonly B: SingleStateEvaluation;
    readonly A_prime: SingleStateEvaluation;
  };
}
