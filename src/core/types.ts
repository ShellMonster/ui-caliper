export type PlatformKind = 'web' | 'ios' | 'android';

export type CoordUnit = 'px' | 'pt' | 'dp';

export type LayerKind =
  | 'base'
  | 'dropdown'
  | 'menu'
  | 'popover'
  | 'dialog'
  | 'drawer'
  | 'sheet'
  | 'tab-panel';

export type AtomKind = 'control' | 'card' | 'heading' | 'table';

export type Axis = 'x' | 'y';

export type EdgeType = 'left' | 'right' | 'top' | 'bottom' | 'midY';

export interface BoxRect {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly width: number;
  readonly height: number;
  readonly midX: number;
  readonly midY: number;
}

export interface LayerAnchorMeta {
  readonly surfaceRect: BoxRect;
  readonly triggerRect?: BoxRect;
  readonly triggerLabel?: string;
  readonly triggerSelector?: string;
  readonly zIndex?: number;
}

export interface LayerMeta {
  readonly id: string;
  readonly kind: LayerKind;
  readonly label: string;
  readonly index: number;
  readonly anchor?: LayerAnchorMeta;
}

export interface PopoverLayerRuleOptions {
  /** Edges within this tolerance (logical units) count as aligned with the trigger. Default: 1.5 */
  readonly alignTolerancePx?: number;
  /** Minimum deviation to flag a near-miss popover-anchor alignment drift. Default: 2 */
  readonly nearMissMinPx?: number;
  /** Maximum deviation to flag as near-miss alignment drift (larger offsets are intentional). Default: 16 */
  readonly maxAlignDriftPx?: number;
  /** Minimum expected breathing gap between trigger and anchored popover. Default: 1 */
  readonly minAnchorGapPx?: number;
  /** Maximum expected breathing gap between trigger and anchored popover (up to 80). Default: 24 */
  readonly maxAnchorGapPx?: number;
  /** Tolerance before flagging popover edges extending past viewport bounds. Default: 1.5 */
  readonly overflowTolerancePx?: number;
}

/**
 * A single visible UI visual primitive extracted from the rendered viewport (Web / iOS / Android),
 * decoupled from intermediate wrapper nesting and UI framework classes.
 */
export interface VisualAtom {
  readonly id: string;
  readonly kind: AtomKind;
  readonly subKind?: 'button' | 'field' | 'segmented' | 'pill' | 'card' | 'heading' | 'table';
  readonly tag: string;
  readonly label: string;
  /** Raw visible text content (without tag prefix), used for optical descender-aware pill checks. */
  readonly text?: string;
  readonly selector: string;
  readonly testId?: string;
  readonly regionId: string;
  readonly ancestorAtomIds: readonly string[];
  readonly inCardHeader?: boolean;
  /** True when the atom sits inside a native/web navigation container (NavigationBar, TabBar, Toolbar, BottomNavigationView, TabLayout, <nav>). */
  readonly inNavContainer?: boolean;
  /** True when the extractor recognized a rounded pill / chip / badge / capsule container. */
  readonly isPillCandidate?: boolean;
  readonly rect: BoxRect;
}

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
  readonly rect: BoxRect;
  readonly edges: {
    readonly left?: EdgeEvaluation;
    readonly right?: EdgeEvaluation;
    readonly top?: EdgeEvaluation;
    readonly bottom?: EdgeEvaluation;
    readonly midY?: EdgeEvaluation;
  };
}

export type FindingRule =
  | 'x-rail-left-drift'
  | 'x-rail-right-drift'
  | 'y-rail-row-misalign'
  | 'y-rail-card-top-drift'
  | 'y-rail-card-bottom-drift'
  | 'row-height-inconsistent'
  | 'pill-text-vertical-asymmetry'
  | 'pill-group-text-padding-drift'
  | 'sibling-gap-inconsistent'
  | 'card-padding-asymmetry'
  | 'card-padding-inconsistent'
  | 'viewport-margin-asymmetry'
  | 'pill-text-horizontal-asymmetry'
  | 'icon-text-misalign'
  | 'icon-text-gap-drift'
  | 'field-text-optical-drift'
  | 'field-group-text-inset-drift'
  | 'element-overlap'
  | 'element-crowded'
  | 'content-clipped-or-overflow'
  | 'safe-area-violation'
  | 'touch-target-too-small'
  | 'spacing-off-grid'
  | 'popover-anchor-misalign'
  | 'popover-anchor-gap'
  | 'popover-viewport-overflow';

export type FindingAxis = Axis | 'size' | 'optical' | 'spacing';

/**
 * Pixel-verified optical centering telemetry inside a pill / chip / badge / button / input field.
 * All geometry is expressed in logical viewport coordinates (`px` / `pt` / `dp`).
 */
export interface OpticalTextMetrics {
  /** Refined visual capsule/field bounds detected from rendered pixels (eliminates expanded touch hit-slop). */
  readonly pillRect: BoxRect;
  /** Tight rendered ink bounding box of the visible text glyphs inside the capsule/field. */
  readonly inkRect: BoxRect;
  /** Visual distance from capsule/field top edge to text ink top edge. */
  readonly topGap: number;
  /** Visual distance from text ink bottom edge to capsule/field bottom edge. */
  readonly bottomGap: number;
  /** Signed optical vertical shift: `topGap - bottomGap` (+ means text sits too low, - means too high). */
  readonly asymmetry: number;
  /** Visual distance from capsule/field left edge to overall content (icon + text) left edge. */
  readonly leftGap: number;
  /** Visual distance from overall content (icon + text) right edge to capsule/field right edge. */
  readonly rightGap: number;
  /** Signed optical horizontal shift: `leftGap - rightGap` (+ means content sits too right, - means too left). */
  readonly horizontalAsymmetry: number;
  /** Horizontal distance from capsule/field left edge to text ink left edge (`inkRect.left - pillRect.left`). */
  readonly textLeftInset: number;
  /** Separated leading or trailing icon bounding box, when an icon was detected beside text. */
  readonly iconRect?: BoxRect;
  /** Position of the separated icon relative to text. */
  readonly iconPosition?: 'left' | 'right';
  /** Horizontal gap between the separated icon and text ink. */
  readonly iconTextGap?: number;
  /** Signed vertical center offset between text and icon (`inkRect.midY - iconRect.midY`). */
  readonly iconTextMidYDelta?: number;
  /** Whether the text contains Latin descender characters (`g, j, p, q, y`). */
  readonly hasDescender: boolean;
  readonly unit: CoordUnit;
}

/**
 * Structured geometric annotation for spacing, padding, margin, overlap, overflow,
 * mobile safe-area, and touch-target findings (used by redline renderers & HTML reports).
 */
export interface SpacingAnnotation {
  readonly kind:
    | 'gap'
    | 'padding'
    | 'margin'
    | 'overlap'
    | 'safe-area'
    | 'touch-target'
    | 'overflow';
  readonly direction?: 'horizontal' | 'vertical' | 'top' | 'bottom' | 'left' | 'right';
  readonly measuredPx?: number;
  readonly expectedPx?: number;
  /** Primary highlight band/intersection rect in logical coordinates. */
  readonly highlightRect?: BoxRect;
  /** Optional secondary reference band (e.g., opposite padding or viewport margin). */
  readonly secondaryRect?: BoxRect;
  /** Logical Y coordinate of the mobile safe-area boundary line. */
  readonly safeAreaLineY?: number;
  readonly unit?: CoordUnit;
}

export interface LayoutFinding {
  readonly id: string;
  readonly rule: FindingRule;
  readonly axis: FindingAxis;
  readonly severity: 'error' | 'warn';
  readonly subject: VisualAtom;
  readonly anchor: VisualAtom;
  readonly railId?: string;
  readonly railCoord?: number;
  readonly deltaPx: number;
  readonly crossRegion: boolean;
  readonly message: string;
  /** Optical ink-bounds measurements populated for pill/button/field optical findings. */
  readonly opticalMetrics?: OpticalTextMetrics;
  /** Geometric spacing/padding/overlap/safe-area metadata for redline rendering & reporting. */
  readonly spacingMetrics?: SpacingAnnotation;
  /** Local cropped redline screenshot path populated during capture (when available). */
  readonly cropScreenshotPath?: string;
}

export interface SafeAreaInsets {
  /** Top safe-area inset in logical units (0..200). */
  readonly top?: number;
  /** Bottom safe-area inset in logical units (0..200). */
  readonly bottom?: number;
}

export interface CropRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface FindingCropArtifact {
  readonly id: string;
  readonly findingIds: readonly string[];
  readonly rules: readonly FindingRule[];
  readonly severity: 'error' | 'warn';
  readonly clip: CropRect;
  readonly screenshotPath: string;
  readonly summary: string;
}

export interface AnalyzerOptions {
  /** Edges within this tolerance (px) merge onto the same invisible pixel rail. Default: 1.5 */
  readonly alignTolerancePx?: number;
  /** Minimum pixel deviation to consider a near-miss misalignment. Default: 2 */
  readonly nearMissMinPx?: number;
  /** Maximum pixel deviation for same-region X-rail capture radius. Default: 10 */
  readonly xCaptureRadiusPx?: number;
  /** Tighter capture radius for cross-region X-rail drift (avoids false positives on standard 12px/16px padding steps). Default: 8 */
  readonly crossRegionXCaptureRadiusPx?: number;
  /** Maximum pixel deviation for Y-rail capture radius. Default: 14 */
  readonly yCaptureRadiusPx?: number;
  /** Maximum vertical gap (px) when associating two elements along an X-rail. Default: 420 */
  readonly maxVerticalLinkGapPx?: number;
  /** Maximum horizontal gap (px) when comparing same-row heights for non-pair controls. Default: 140 */
  readonly maxHeightCompareGapPx?: number;
  /** Minimum/maximum height delta (px) for near-miss size inconsistency. Default: 2.5..10 */
  readonly heightNearMissMinPx?: number;
  readonly heightNearMissMaxPx?: number;
  /** Hard cap on atoms processed per viewport slice (clamped to [1, 5000]). Default: 1200 */
  readonly maxAtoms?: number;
  /** Optional strict spacing grid step in logical units (2..32, e.g. 4 or 8). Disabled when omitted. */
  readonly gridStepPx?: number;
  /** Optional mobile minimum touch-target size override (16..96). Default: iOS 44pt, Android 48dp. */
  readonly minTouchTargetPx?: number;
  /** Optional mobile safe-area inset overrides (top/bottom in 0..200). */
  readonly safeAreaInsets?: SafeAreaInsets;
  /** Enable cross-platform spacing, padding, margin, overlap, overflow & mobile rules. Default: true */
  readonly enableSpacingRules?: boolean;
  /** Threshold overrides for cross-layer popover / dropdown anchor & viewport overflow checks. */
  readonly popoverRules?: PopoverLayerRuleOptions;
}

export interface PerfStats {
  readonly domNodesVisited?: number;
  readonly prunedSubtrees?: number;
  readonly tableRowsSampled?: number;
  readonly virtualItemsSampled?: number;
  readonly atomsExtracted: number;
  readonly xRailCount: number;
  readonly yRailCount: number;
  readonly extractTimeMs?: number;
  readonly analysisTimeMs: number;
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

export interface RailGridAnalysis {
  readonly viewport: { readonly width: number; readonly height: number };
  readonly xRails: readonly PixelRail[];
  readonly yRails: readonly PixelRail[];
  readonly decisions: readonly AtomDecision[];
  readonly findings: readonly LayoutFinding[];
  readonly metrics: GridMetrics;
  readonly perf: PerfStats;
}

/**
 * Minimal serializable DTO passed into either the browser `<canvas>` or Node offscreen redline renderer
 * so IPC / rendering never clones full atom/decision graphs.
 */
export interface OverlayDto {
  readonly unit?: CoordUnit;
  readonly layer?: {
    readonly kind: LayerKind;
    readonly label: string;
    readonly surfaceRect?: BoxRect;
    readonly triggerRect?: BoxRect;
  };
  readonly metrics: Pick<
    GridMetrics,
    'gridScore' | 'strongXRails' | 'strongYRails' | 'findingCount'
  >;
  readonly xRails: ReadonlyArray<{ readonly coord: number; readonly weight: number }>;
  readonly yRails: ReadonlyArray<{ readonly coord: number; readonly weight: number }>;
  readonly findings: ReadonlyArray<{
    readonly id: string;
    readonly rule: FindingRule;
    readonly axis: FindingAxis;
    readonly severity: 'error' | 'warn';
    readonly deltaPx: number;
    readonly railCoord?: number;
    readonly anchorRect: BoxRect;
    readonly subjectRect: BoxRect;
    readonly opticalMetrics?: OpticalTextMetrics;
    readonly spacingMetrics?: SpacingAnnotation;
  }>;
}

export interface ViewportPreset {
  readonly id: string;
  readonly label: string;
  readonly width: number;
  readonly height: number;
}

export interface DeviceInfo {
  readonly id?: string;
  readonly name?: string;
  readonly osVersion?: string;
  readonly driver?: string;
  readonly screenshotError?: string;
}

/**
 * Platform-agnostic raw snapshot produced by any Web / iOS / Android capture adapter.
 */
export interface CaptureSnapshot {
  readonly platform: PlatformKind;
  readonly unit: CoordUnit;
  readonly scaleFactor: number;
  readonly target: string;
  readonly title: string;
  readonly viewport: ViewportPreset;
  readonly atoms: readonly VisualAtom[];
  readonly layer?: LayerMeta;
  readonly rawScreenshotPng?: Buffer;
  readonly stats?: Partial<PerfStats>;
  readonly deviceInfo?: DeviceInfo;
}

export interface PageScanResult {
  readonly url: string;
  readonly title: string;
  readonly platform?: PlatformKind;
  readonly unit?: CoordUnit;
  readonly scaleFactor?: number;
  readonly deviceInfo?: DeviceInfo;
  readonly layer?: LayerMeta;
  readonly viewport: ViewportPreset;
  readonly analysis: RailGridAnalysis;
  readonly screenshotPath?: string;
  readonly crops?: readonly FindingCropArtifact[];
  readonly error?: string;
  readonly scannedAt: string;
}
