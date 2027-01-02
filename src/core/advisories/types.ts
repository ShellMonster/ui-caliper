import type { LayoutDirection, PlatformKind, ReportLang } from '../types/base.js';
import type { BoxRect } from '../types/bounds.js';
import type { DarkSurfaceGlareResult } from '../types/glare.js';
import type { PixelImage } from '../png-codec.js';
import type { VisualAtom } from '../types/atom.js';
import type { TextScriptKind, TypographySample, TypographySemanticRole, TypographyUnit } from '../types/typography.js';
import type {
  AdvisoryItemBase,
  AdvisoryProfile,
  AdvisoryResult,
  AiSlopSignal,
  AiSlopSignalId,
  CraftAdvisoryId,
  SurfaceKind,
} from '../types/l3/advisory.js';

export type {
  AdvisoryItemBase,
  AdvisoryProfile,
  AdvisoryResult,
  AiSlopSignal,
  AiSlopSignalId,
  CraftAdvisoryId,
  SurfaceKind,
};

/**
 * Structurally compatible with L2 `PassedSpecProof` without importing `core/types/l2/*`
 * (preserving strict Tier 2 / Tier 3 isolation).
 */
export interface SpecExemptionProof {
  readonly viewKey: string;
  readonly scopeId: string;
  readonly ruleId: string;
  readonly atomIds: readonly string[];
  readonly state: 'passed';
  readonly fact:
    | 'start'
    | 'end'
    | 'brandColor'
    | 'borderRadius'
    | 'fontSize'
    | 'controlHeight'
    | 'siblingSpacing'
    | 'maxTextLines'
    | 'edgeToEdgeSurface'
    | 'darkSurfaceSlot'
    | 'equalWidth';
  readonly value: number | string;
  /** Explicit scope kind; defaults to `'element'`. Only `'frame-backdrop'` may exempt raw frame pixels. */
  readonly scopeKind?: 'element' | 'frame-backdrop';
}

export interface NestedCardChainFact {
  readonly depth: number;
  readonly atomIds: readonly string[];
  readonly isWorkspaceCanvasShell: boolean;
}

export interface IconCardGroupFact {
  readonly groupId: string;
  readonly cardCount: number;
  readonly isMediaOrCatalog: boolean;
  readonly atomIds: readonly string[];
}

export interface HeroSlotPresenceFact {
  readonly detected: boolean;
  readonly centeredEyebrow: boolean;
  readonly centeredHeadline: boolean;
  readonly centeredSubtitle: boolean;
  readonly centeredCtaGroup: boolean;
  readonly centeredPreviewMedia: boolean;
  readonly atomIds: readonly string[];
}

export interface RadiusSampleFact {
  readonly atomId: string;
  readonly radiusPx: number;
  readonly scopeTokens?: readonly string[];
}

export interface ConcentricCornerPairFact {
  readonly outerAtomId: string;
  readonly innerAtomId: string;
  readonly outerRadiusPx: number;
  readonly innerRadiusPx: number;
  readonly paddingPx: number;
  readonly errorPx: number;
}

export interface ColorSurfaceSampleFact {
  readonly atomId: string;
  readonly hex: string;
  readonly weight: number;
  readonly scopeTokens?: readonly string[];
}

export interface StandardsStyleFacts {
  readonly gradientCount: number;
  readonly gradientSurfaceAtomIds: readonly string[];
  readonly gradientTextCount: number;
  readonly gradientTextAtomIds: readonly string[];
  readonly stackedGradientButtonCount: number;
  readonly stackedGradientButtonAtomIds: readonly string[];
  readonly blurOrbCount: number;
  readonly blurOrbAtomIds: readonly string[];
  readonly restingGlowCount: number;
  readonly restingGlowAtomIds: readonly string[];
  readonly restingGlowColors: readonly string[];
  readonly nestedCardChains: readonly NestedCardChainFact[];
  readonly iconCardGroups: readonly IconCardGroupFact[];
  readonly eyebrowPillCount: number;
  readonly eyebrowPillAtomIds: readonly string[];
  readonly infinitePingDotCount: number;
  readonly infinitePingDotAtomIds: readonly string[];
  readonly heroSlots: HeroSlotPresenceFact;
  readonly structuralEmojiCount: number;
  readonly structuralEmojiAtomIds: readonly string[];
  readonly h1FontSizePx?: number;
  readonly bodyFontSizePx?: number;
  readonly centeredLongProseCount: number;
  readonly centeredLongProseAtomIds: readonly string[];
  readonly radiusSamples: readonly RadiusSampleFact[];
  readonly concentricPairs: readonly ConcentricCornerPairFact[];
  readonly colorSamples?: readonly ColorSurfaceSampleFact[];
  readonly truncated: boolean;
  readonly nodesVisited: number;
}

export interface PeerFilterGroupFact {
  readonly containerId: string;
  readonly unlabeledCount: number;
  readonly bareLabelCount: number;
  readonly atomIds: readonly string[];
  readonly bareLabelAtomIds: readonly string[];
}

export interface KpiGridFact {
  readonly containerId: string;
  readonly columns: number;
  readonly totalItems: number;
  readonly lastRowItems: number;
  readonly uniformWidth: boolean;
  readonly isStaticGrid: boolean;
  readonly atomIds: readonly string[];
}

export interface PrimaryNavEllipsisFact {
  readonly navId: string;
  readonly isDockedPrimarySidebar: boolean;
  readonly viewportWidth: number;
  readonly itemAtomId: string;
  readonly label: string;
  readonly scrollWidth: number;
  readonly clientWidth: number;
  readonly rangeOverflowPx: number;
}

export type ContainerArchetype =
  | 'drawer-form'
  | 'modal-confirm'
  | 'modal-form'
  | 'detail-drawer'
  | 'picker-drawer'
  | 'page-form-footer'
  | 'filter-bar'
  | 'unknown';

export type ActionBarPhysicalSlot =
  | 'footer-right'
  | 'footer-left'
  | 'footer-center'
  | 'footer-stretch'
  | 'sticky-footer-right'
  | 'sticky-footer-left'
  | 'sticky-footer-center'
  | 'sticky-footer-stretch'
  | 'header-right'
  | 'header-left'
  | 'header-center'
  | 'header-stretch'
  | 'inline-form-left'
  | 'inline-form-right'
  | 'inline-form-center'
  | 'inline-form-stretch'
  | 'footer-between'
  | 'unknown';

export type ActionBarLogicalSlot =
  | 'footer-end'
  | 'footer-start'
  | 'footer-center'
  | 'footer-stretch'
  | 'sticky-footer-end'
  | 'sticky-footer-start'
  | 'sticky-footer-center'
  | 'sticky-footer-stretch'
  | 'header-end'
  | 'header-start'
  | 'header-center'
  | 'header-stretch'
  | 'inline-form-start'
  | 'inline-form-end'
  | 'inline-form-center'
  | 'inline-form-stretch'
  | 'footer-between'
  | 'unknown';

export interface ExtractedActionBarFact {
  readonly containerId: string;
  readonly containerKind: 'drawer' | 'modal' | 'page-form';
  readonly archetype: ContainerArchetype;
  readonly direction: LayoutDirection;
  readonly physicalSlot: ActionBarPhysicalSlot;
  readonly logicalSlot: ActionBarLogicalSlot;
  readonly primaryPhysicalSide: 'left' | 'right' | 'middle' | 'indistinguishable' | 'multi-or-none';
  readonly primaryLogicalSide: 'start' | 'end' | 'middle' | 'indistinguishable' | 'multi-or-none';
  readonly gapPx?: number;
  readonly isSplitBetween?: boolean;
  readonly buttonCount: number;
  readonly atomIds: readonly string[];
  readonly scopeTokens?: readonly string[];
}

export interface ExtractedFormLabelFact {
  readonly containerId: string;
  readonly archetype?: 'entry-form' | 'inline-filter-bar';
  readonly layout: 'horizontal-start' | 'horizontal-end' | 'horizontal-neutral' | 'vertical-top' | 'mixed' | 'unknown';
  readonly colonRatio: number;
  readonly pairCount: number;
  readonly atomIds: readonly string[];
  readonly scopeTokens?: readonly string[];
}

export interface StandardsWorkspaceFacts {
  readonly hasDockedPrimarySidebar: boolean;
  readonly measuredTableRowCount: number;
  readonly formControlRatio: number;
  readonly heroEvidenceScore: number;
  readonly totalInteractiveCount: number;
  readonly peerFilterGroups: readonly PeerFilterGroupFact[];
  readonly kpiGrids: readonly KpiGridFact[];
  readonly desktopPrimaryNavEllipsis: readonly PrimaryNavEllipsisFact[];
  readonly actionBars: readonly ExtractedActionBarFact[];
  readonly formLabelGroups: readonly ExtractedFormLabelFact[];
  readonly truncated: boolean;
  readonly nodesVisited: number;
}

export interface AnalyzeAdvisoriesInput {
  readonly mode: AdvisoryProfile;
  readonly surface?: SurfaceKind;
  readonly platform?: PlatformKind;
  readonly viewportWidth?: number;
  readonly lang?: ReportLang;
  readonly styles?: StandardsStyleFacts;
  readonly workspace?: StandardsWorkspaceFacts;
  readonly typographySamples?: readonly TypographySample[];
  readonly retainedAtoms?: readonly VisualAtom[];
  readonly separatorRects?: readonly BoxRect[];
  readonly l0SiblingGapPairKeys?: ReadonlySet<string>;
  readonly atomsTruncated?: boolean;
  /** Pre-computed bounded local-ROI dark surface glare result from Tier-0 optical helper. */
  readonly darkSurfaceGlare?: DarkSurfaceGlareResult;
  /** Already-decoded frame image (borrowed read-only; L3 never requests extra screenshots). */
  readonly pixels?: PixelImage;
  /** Verified passed L2 proofs used for narrow sample exemption before recomputing signals. */
  readonly passedProofs?: readonly SpecExemptionProof[];
  readonly viewKey?: string;
  readonly scopeId?: string;
}

export type BreakpointTier = 'compact' | 'medium' | 'expanded';

export type TypographyViewportBucket = 'xs' | 'sm' | 'md' | 'lg-tablet' | 'xl' | 'xxl';

export type ConsistencyColorScheme = 'light' | 'dark' | 'unknown';

export type ConsistencyLayerKind = 'base' | 'drawer' | 'modal' | 'popover';

export type ConsistencyControlState = 'default' | 'selected' | 'disabled';

export interface CrossViewActionBarObservation {
  readonly observationKind?: 'action-bar';
  readonly viewId: string;
  readonly pageKey: string;
  readonly surfaceKey: string;
  readonly templateKey?: string;
  readonly appKey?: string;
  readonly platform: PlatformKind;
  readonly viewportWidth: number;
  readonly scheme?: 'light' | 'dark' | 'no-preference';
  readonly colorScheme?: ConsistencyColorScheme;
  readonly direction: LayoutDirection;
  readonly archetype: ContainerArchetype;
  readonly logicalSlot: string;
  readonly primaryLogicalSide?: 'start' | 'end' | 'middle' | 'indistinguishable' | 'multi-or-none';
  readonly gapPx?: number;
  readonly complete?: boolean;
  readonly atomIds?: readonly string[];
}

/**
 * 11-dimensional stratified cross-view typography observation (capped at 256 per view).
 * Stratification dimensions:
 *   1. appKey  2. platform  3. unit  4. viewportBucket + containerWidthBucket
 *   5. colorScheme  6. fontScaleBucket  7. script  8. layer  9. role  10. slot  11. state
 */
export interface CrossViewTypographyObservation {
  readonly observationKind: 'typography';
  readonly viewId: string;
  readonly pageKey: string;
  readonly surfaceKey?: string;
  readonly templateKey?: string;
  readonly appKey: string;
  readonly platform: PlatformKind;
  readonly unit: TypographyUnit;
  readonly viewportWidth: number;
  readonly viewportBucket: TypographyViewportBucket;
  readonly containerWidth?: number;
  readonly containerWidthBucket: TypographyViewportBucket;
  readonly colorScheme: ConsistencyColorScheme;
  readonly fontScaleBucket: string;
  readonly script: TextScriptKind;
  readonly layer: ConsistencyLayerKind;
  readonly role: Exclude<TypographySemanticRole, 'excluded-decorative'>;
  readonly slot: string;
  readonly state: ConsistencyControlState;
  readonly dominantFontSize: number;
  readonly dominantShare: number;
  readonly sampleCount: number;
  readonly isSplit: boolean;
  readonly complete?: boolean;
  readonly truncated?: boolean;
  readonly sampleIds?: readonly string[];
  readonly atomIds?: readonly string[];
}

export type CrossViewObservation =
  | CrossViewActionBarObservation
  | CrossViewTypographyObservation;

export interface CrossViewConsistencyOptions {
  /** Conservative default: 10 independent templates for action bars. Callers may pass lower explicit values. */
  readonly minTemplates?: number;
  /** Conservative default: 0.90 (90% consensus). */
  readonly minConsensusRatio?: number;
  /** Significance level for two-tailed exact binomial tail + BH guard. Default: 0.05. */
  readonly alpha?: number;
  /** Enable Benjamini-Hochberg multiple-comparison adjustment across ALL tested buckets. Default: true. */
  readonly applyMultipleTestingGuard?: boolean;
  /** Cap on a single outlier cluster size to avoid flagging intentional bimodal sub-patterns. */
  readonly maxOutlierClusterCount?: number;
  /** Minimum distinct pageKey count for site-level outlier advisories. Default: 1 (action bar) / 5 (typography). */
  readonly minDistinctPages?: number;
  /** Minimum font-size delta in native units (`u`) for typography outliers. Default: 0.75. */
  readonly minTypographyDelta?: number;
  /** Explicit minTemplates override for typography buckets (default: 12). */
  readonly typographyMinTemplates?: number;
  /** Explicit minDistinctPages override for typography buckets (default: 5). */
  readonly typographyMinDistinctPages?: number;
  readonly lang?: ReportLang;
}

export interface ConsistencyOutlierAdvisory extends AdvisoryItemBase {
  readonly id: 'cross-view-action-bar-inconsistency';
  readonly bucketKey: string;
  readonly archetype: ContainerArchetype;
  readonly trait: 'slot' | 'primarySide';
  readonly consensusValue: string;
  readonly consensusCount: number;
  readonly totalTemplates: number;
  readonly consensusRatio: number;
  readonly pValue: number;
  readonly bhAdjustedPValue: number;
  readonly outlierValue: string;
  readonly outlierTemplates: readonly Readonly<{
    templateKey: string;
    pageKey: string;
    surfaceKey: string;
    viewIds: readonly string[];
    atomIds: readonly string[];
  }>[];
}

export interface CrossViewTypographyAdvisory extends AdvisoryItemBase {
  readonly id: 'cross-view-typography-inconsistency';
  readonly bucketKey: string;
  readonly dimensions: Readonly<{
    readonly appKey: string;
    readonly platform: PlatformKind;
    readonly unit: TypographyUnit;
    readonly viewportBucket: TypographyViewportBucket;
    readonly containerWidthBucket: TypographyViewportBucket;
    readonly colorScheme: ConsistencyColorScheme;
    readonly fontScaleBucket: string;
    readonly script: TextScriptKind;
    readonly layer: ConsistencyLayerKind;
    readonly role: Exclude<TypographySemanticRole, 'excluded-decorative'>;
    readonly slot: string;
    readonly state: ConsistencyControlState;
  }>;
  readonly unit: TypographyUnit;
  readonly consensusFontSize: number;
  readonly consensusCount: number;
  readonly totalTemplates: number;
  readonly consensusRatio: number;
  readonly delta: number;
  readonly pValue: number;
  readonly bhAdjustedPValue: number;
  readonly outlierFontSize: number;
  readonly outlierTemplates: readonly Readonly<{
    templateKey: string;
    pageKey: string;
    surfaceKey: string;
    fontSize: number;
    viewIds: readonly string[];
    sampleIds: readonly string[];
    atomIds: readonly string[];
  }>[];
}

export interface ConsistencyBucketSummary {
  readonly bucketKey: string;
  readonly platform: PlatformKind;
  readonly breakpointTier: BreakpointTier;
  readonly archetype: ContainerArchetype;
  readonly direction: LayoutDirection;
  readonly trait: 'slot' | 'primarySide';
  readonly rawObservationCount: number;
  readonly canonicalInstanceCount: number;
  readonly templateCount: number;
  readonly totalDenominator: number;
  readonly conflictCount: number;
  readonly unknownCount: number;
  readonly incompleteCount: number;
  readonly untemplatedCount: number;
  readonly distribution: Readonly<Record<string, number>>;
  readonly status: 'advisory-emitted' | 'consistent' | 'skipped';
  readonly skipReason?: string;
  readonly pValue?: number;
  readonly bhAdjustedPValue?: number;
}

export interface CrossViewTypographyBucketSummary {
  readonly bucketKey: string;
  readonly platform: PlatformKind;
  readonly unit: TypographyUnit;
  readonly viewportBucket: TypographyViewportBucket;
  readonly containerWidthBucket: TypographyViewportBucket;
  readonly colorScheme: ConsistencyColorScheme;
  readonly fontScaleBucket: string;
  readonly script: TextScriptKind;
  readonly layer: ConsistencyLayerKind;
  readonly role: Exclude<TypographySemanticRole, 'excluded-decorative'>;
  readonly slot: string;
  readonly state: ConsistencyControlState;
  readonly rawObservationCount: number;
  readonly canonicalInstanceCount: number;
  readonly templateCount: number;
  readonly totalDenominator: number;
  readonly conflictCount: number;
  readonly splitCount: number;
  readonly incompleteCount: number;
  readonly untemplatedCount: number;
  readonly distribution: Readonly<Record<string, number>>;
  readonly status: 'advisory-emitted' | 'consistent' | 'skipped';
  readonly skipReason?: string;
  readonly pValue?: number;
  readonly bhAdjustedPValue?: number;
}

export interface CrossViewConsistencyResult {
  readonly version: 1;
  readonly affectsScore: false;
  readonly affectsGate: false;
  readonly thresholdsUsed: Readonly<{
    minTemplates: number;
    minConsensusRatio: number;
    alpha: number;
    applyMultipleTestingGuard: boolean;
    maxOutlierClusterCount: number;
    minDistinctPages: number;
    typographyMinTemplates?: number;
    typographyMinDistinctPages?: number;
    minTypographyDelta?: number;
  }>;
  readonly totals: Readonly<{
    rawObservations: number;
    dedupedInstances: number;
    dedupedTemplates: number;
    untemplatedObservations: number;
    conflicts: number;
    bucketsEvaluated: number;
    bucketsSkipped: number;
    advisoriesEmitted: number;
    truncated?: boolean;
    truncatedCount?: number;
    typographyObservations?: number;
    typographyAdvisoriesEmitted?: number;
  }>;
  readonly buckets: readonly ConsistencyBucketSummary[];
  readonly typographyBuckets?: readonly CrossViewTypographyBucketSummary[];
  readonly conflicts: readonly Readonly<{
    canonicalKey: string;
    trait: 'slot' | 'primarySide' | 'templateKey' | 'fontSize';
    values: readonly string[];
    viewIds: readonly string[];
  }>[];
  readonly advisories: readonly ConsistencyOutlierAdvisory[];
  readonly typographyAdvisories?: readonly CrossViewTypographyAdvisory[];
}
