import type {
  FindingRule,
  RuleEvidenceMeasurement,
  RuleLimitationKey,
} from './rule-catalog.js';

export type { FindingRule };

export type PlatformKind = 'web' | 'ios' | 'android' | 'macos';

export type ReportLang = 'zh' | 'en';

export type CoordUnit = 'px' | 'pt' | 'dp';

export const LAYER_KINDS = [
  'base',
  'dropdown',
  'menu',
  'popover',
  'dialog',
  'drawer',
  'sheet',
  'tab-panel',
] as const;

export type LayerKind = (typeof LAYER_KINDS)[number];

export const VALID_LAYER_KINDS: ReadonlySet<LayerKind> = new Set(LAYER_KINDS);

export type AtomKind = 'control' | 'card' | 'heading' | 'table';

export type ExtractionConfidence = 'normal' | 'low-coverage' | 'unscorable';

export type GeometryEvidenceSource =
  | 'dom-layout'
  | 'dom-paint'
  | 'accessibility-tree'
  | 'native-view'
  | 'window-insets'
  | 'pixel-refined'
  | 'explicit-config'
  | 'heuristic-default';

export type SafeAreaEvidenceSource =
  | 'explicit-config'
  | 'window-insets'
  | 'accessibility-tree'
  | 'heuristic-default';

export interface AtomBoundsEvidence {
  /** Source of `atom.rect` (canonical layout bounds). */
  readonly layout?: GeometryEvidenceSource;
  /** Source of `atom.visualRect` (painted/rendered visual bounds). */
  readonly visual?: GeometryEvidenceSource;
  /** Source of `atom.hitRect` (interactive hit/touch target bounds). */
  readonly hit?: GeometryEvidenceSource;
  /** Source of `atom.visibleRect` (clipped visible bounds within viewport/scroll ancestors). */
  readonly visible?: GeometryEvidenceSource;
}

export interface SnapshotSafeArea {
  readonly insets: SafeAreaInsets;
  /** Measured provenance for each present edge when a frame combines sources. */
  readonly edgeSources?: Readonly<Partial<Record<keyof SafeAreaInsets, 'window-insets' | 'accessibility-tree'>>>;
  readonly source: Exclude<SafeAreaEvidenceSource, 'explicit-config'>;
}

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
  /**
   * True when an anchored `dropdown` intentionally overlays its non-input Select trigger
   * with the active/selected option aligned directly over the trigger (`alignItemWithTrigger`,
   * e.g. Base UI Select, Radix `position="item-aligned"`, macOS `NSPopUpButton`).
   */
  readonly alignedWithTriggerItem?: boolean;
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
  readonly role?: string;
  readonly fullBleed?: boolean;
  readonly carousel?: boolean;
  readonly horizontalScroll?: boolean;
  readonly id: string;
  readonly kind: AtomKind;
  readonly subKind?:
    | 'button'
    | 'field'
    | 'segmented'
    | 'pill'
    | 'card'
    | 'heading'
    | 'table'
    | 'label'
    | 'nav-link';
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
  /** Identity of a horizontal navigation group, split at visible items missing from the capture. */
  readonly navGroupId?: string;
  /** True when the atom sits inside a docked sidebar / complementary landmark (`<aside>`, `[role="complementary"]`). */
  readonly inAsideContainer?: boolean;
  /** True when the atom is a top-level page/app header or titlebar (`<header>`, `[role="banner"]` outside `<main>`/cards) or sits inside one. */
  readonly inPageHeader?: boolean;
  /** An independently positioned tool outside the normal flow of stacked content. */
  readonly isFloatingTool?: boolean;
  /** An out-of-flow sidebar boundary collapse handle excluded from flow Y-rails (never suppresses overlap). */
  readonly isEdgeHandle?: boolean;
  /** True when this container/control clips overflow via overflow:hidden|clip. */
  readonly clipsOverflow?: boolean;
  /** An out-of-flow hit box with no paint. It contributes no visual card padding bounds. */
  readonly isUnpaintedOverlay?: boolean;
  /** True when a card container represents the primary `<main>` / inset app workspace canvas shell. */
  readonly isMainWorkspaceCanvas?: boolean;
  /** Absolute-positioned floating corner badges/counters inside a button/pill (excluded from optical ink-centering bounds). */
  readonly floatingBadgeRects?: readonly BoxRect[];
  /** True when the extractor recognized a rounded pill / chip / badge / capsule container. */
  readonly isPillCandidate?: boolean;
  /** A two-line action link shares pill geometry but is ineligible for single-line checks. */
  readonly isWrappedActionLink?: boolean;
  /** True when a card/section has distinct visual chrome (border, elevation shadow, rounded corners, or distinct fill). */
  readonly hasDistinctSurface?: boolean;
  /** Maximum corner radius (logical units) detected on this element, used to distinguish standalone cards from flush dividers. */
  readonly borderRadiusPx?: number;
  /** Maximum top corner radius (`max(tl, tr)`) on cards, used to verify complementary flush-joined borders. */
  readonly topBorderRadiusPx?: number;
  /** Maximum bottom corner radius (`max(bl, br)`) on cards, used to verify complementary flush-joined borders. */
  readonly bottomBorderRadiusPx?: number;
  /** Identifier of the element's direct parent container, used to verify sibling flush-joined blocks share the same parent. */
  readonly directParentId?: string;
  /** Effective shared list/container parent ID for cards after climbing single-child transparent wrappers (e.g. `<li><article>`). */
  readonly siblingContainerId?: string;
  /** Semantic/structural peer group container ID for controls (e.g. a shared filter list, nav `<ul>`, or toolbar group). */
  readonly controlGroupId?: string;
  /** Cross axis of a wrapping flex parent. Items on separate lines are not a stack. */
  readonly wrapAxis?: 'horizontal' | 'vertical';
  /** Horizontal span (logical units) occupied by preceding non-atom text/metadata siblings on the same flow row. */
  readonly precedingFlowTextSpanPx?: number;
  /** Independent multi-column layout branch ID for controls inside side-by-side vertical flex/grid columns. */
  readonly columnGroupId?: string;
  /** Identifier of the enclosing `<form>` container, used to identify compound input-prefix/suffix search groups. */
  readonly formId?: string;
  /** Atom ID of the `<input>`/`searchbox` whose reserved padding zone embeds this compact icon submit/clear button. */
  readonly embeddedInFieldId?: string;
  /** Atom ID of the dismissible banner/pill control that embeds this trailing close/dismiss icon button. */
  readonly embeddedInControlId?: string;
  /** Atom ID of the form control explicitly bound to this `<label>` via `for`/wrapping or floating-label notch. */
  readonly associatedControlId?: string;
  /** Atom IDs of peer form controls bridged by a compound seam button (e.g. origin/destination `⇄` swap trigger). */
  readonly compoundExemptIds?: readonly string[];
  /** Computed writing direction is RTL (`direction: rtl`), enabling right-anchored mirror X-rail semantics. */
  readonly isRtl?: boolean;
  /** Identifier of a non-`<dialog>` fixed overlay banner or fullscreen onboarding backdrop isolating its subtree from base page flow. */
  readonly fixedOverlayGroupId?: string;
  /** True when the atom sits inside a tall viewport-edge-docked app-shell sidebar pane with inner edge padding >= 8px. */
  readonly inDockedSidePanel?: boolean;
  /** True when a non-field control sits inside a `position: fixed`/`sticky` side-edge vertical quick-tab dock. */
  readonly isSideFixedEdgeTab?: boolean;
  /** True when a control belongs to a flush zero-gap horizontal tab or segmented button bar with squared meeting seams. */
  readonly isFlushTabSegment?: boolean;
  /** Thickness (logical units) of a decorative bottom accent indicator bar (`>= 3px`) deducted from optical vertical centering. */
  readonly bottomIndicatorPx?: number;
  /** True when a badge/pill renders repeated decorative rating icons (e.g. `>= 3` star SVGs) exempt from 4.5:1 text contrast. */
  readonly isRatingBadge?: boolean;
  /** True when a semi-transparent (`alpha < 0.85`) control overlays a `<canvas>`/map/media backdrop whose lines can bleed into pixel wall scans. */
  readonly isTranslucentOverMedia?: boolean;
  /** Tight rendered visible text line rectangles (e.g. from `Range.getClientRects()`) for narrow-phase heading/nav-link overlap/crowding checks. */
  readonly textLineRects?: readonly BoxRect[];
  /** True when a button/submit control renders only an icon/background-image graphic with no visible text (3.0:1 UI graphics contrast floor). */
  readonly isGraphicControl?: boolean;
  /** True when a top-bar `<header>`/`<nav>` link renders only a pure `<svg>` brand logo (exempt from WCAG 4.5:1 body text contrast per SC 1.4.3). */
  readonly isBrandLogo?: boolean;
  /** True when the element (or its inner `<input>`) is currently focused (`document.activeElement`, e.g. HTML `autofocus`). */
  readonly isActiveElement?: boolean;
  /** Per-atom foreground occlusion ratio fallback when an overlay covers this atom while also hosting foreground controls in the same area. */
  readonly opticalOccludedRatio?: number;
  /** True when a card's topmost child is a full-bleed flush media/cover image (`topPadding <= 2px`), exempting top-vs-bottom vertical padding asymmetry. */
  readonly hasFlushTopMedia?: boolean;
  /** True when a card/block is explicitly marked flush-joined (`data-flush-joined="true"`). */
  readonly isFlushJoined?: boolean;
  /** Number of rendered text lines measured inside a single-line control (Web Range.getClientRects). > 1 indicates unexpected wrap. */
  readonly wrappedLineCount?: number;
  /** Computed font size in logical units (used for WCAG large-text contrast thresholds). */
  readonly fontSizePx?: number;
  /** Computed numeric font weight (e.g., 400, 600, 700). */
  readonly fontWeight?: number;
  /** Edge on which an interactive control sits <= 2px from an overflow:hidden/clip ancestor, clipping outward focus rings. */
  readonly clippedFocusEdge?: 'top' | 'bottom' | 'left' | 'right';
  /** Rect of the clipping ancestor when `clippedFocusEdge` is present. */
  readonly clippedFocusContainerRect?: BoxRect;
  /** True when the atom sits inside an intermediate `overflow: auto|scroll` wrapper inside its enclosing card/container (exempts intentional scroll-wrapped tables from geometric parent overflow). */
  readonly insideScrollWrapper?: boolean;
  /** Semantic element tag/role family (e.g., `'input'`, `'select'`, `'button'`, `'option'`) for grouping comparable controls without false cross-type drift. */
  readonly controlTag?: string;
  /** True when an input field has no value and is displaying muted placeholder text. */
  readonly isPlaceholder?: boolean;
  /** True when a control is disabled (`disabled`, `aria-disabled="true"`, or disabled fieldset), exempting it from WCAG 1.4.3 contrast checks. */
  readonly isDisabled?: boolean;
  /** Inline text constrained by surrounding prose (WCAG 2.5.8). */
  readonly isInlineLink?: boolean;
  /** True when a button/control intentionally left- or right-aligns its inner content (e.g. sidebar nav item) rather than centering it. */
  readonly isLeftAlignedContent?: boolean;
  /** True when a button/control arranges icon and text in a vertical column stack (`flex-direction: column`). */
  readonly isVerticalStackControl?: boolean;
  /** True when the atom sits inside a table cell or multi-column horizontal row container (not a standalone centered block). */
  readonly inTableCell?: boolean;
  /** True when the control is circular/round (e.g. avatar or circular icon trigger: |w - h| <= 3 && r >= 0.45 * min(w, h)). */
  readonly isCircularControl?: boolean;
  /** True when strictly inside a real table body/grid cell (`<td>`, `[role="cell"]`, `[role="gridcell"]`), distinct from flex/grid rows. */
  readonly inTableBodyCell?: boolean;
  /** True when inside a `position: sticky` pinned table header or column cell. */
  readonly inStickyTableCell?: boolean;
  /** Identifier of the enclosing real table cell (`td`/`th`/`[role="cell"]`/`[role="gridcell"]`) to separate sibling runs across columns. */
  readonly tableCellId?: string;
  /** True when inside a table body cell that stacks additional text/content vertically overlapping this control (e.g. Name + ID stack). */
  readonly isVerticallyStackedInCell?: boolean;
  /** Distance (px) from a heading bottom edge to the nearest real visible visual block below (e.g. tablist, subtitle, content). */
  readonly visualBelowGapPx?: number;
  /** True when a text element (e.g. right-aligned form `<label>`) is right-aligned so variable-length left edge drift is exempted. */
  readonly isRightAlignedText?: boolean;
  /** True when a card's height is stretched by its flex/grid parent (`flex-grow > 0` or `align-items: stretch`), so extra bottom slack is container-driven. */
  readonly isFlexStretched?: boolean;
  /** Explicit DOM/platform hint indicating whether a control contains a visual leading icon before its text (avoids pixel-heuristic splitting first glyphs). */
  readonly hasLeadingIcon?: boolean;
  /** Explicit DOM/platform hint indicating whether a control contains a visual trailing icon after its text. */
  readonly hasTrailingIcon?: boolean;
  /** Visible shape and single label run in viewport coordinates. Bounds alone do not imply contact. */
  readonly iconTextHint?: {
    readonly icon: BoxRect;
    readonly text: BoxRect;
    readonly textColor: readonly [number, number, number];
    /** Visible SVG stroke, which can extend beyond the shape's geometric bounds. */
    readonly strokeColor?: readonly [number, number, number];
    /** Axis-aligned filled rectangle with a solid, text-colored stroke in viewport units. */
    readonly outlinedRect?: {
      readonly strokeWidthPx: number;
      readonly fillColor: readonly [number, number, number];
    };
  };
  /** Exact 4-vertex 2D oriented quad `[x0,y0, x1,y1, x2,y2, x3,y3]` when an element has CSS rotation/skew (`transform`), enabling narrow-phase OBB+SAT collision tests. */
  readonly orientedQuad?: readonly [
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
  ];
  /** Exact visual right coordinate of rendered label text (Range bounds), used when a fixed-width right-aligned label uses padding-right. */
  readonly textRightPx?: number;
  /** Union bounding box of all visible inner content (including plain text/rows) inside a card container, used for accurate 4-side padding measurement. */
  readonly contentBounds?: {
    readonly left: number;
    readonly top: number;
    readonly right: number;
    readonly bottom: number;
  };
  /** Canonical layout bounds in viewport logical coordinates (`px` / `pt` / `dp`). */
  readonly rect: BoxRect;
  /** Optional painted/rendered visual bounds when distinct from layout bounds (e.g. visual pill inside expanded hit-slop). */
  readonly visualRect?: BoxRect;
  /** Optional interactive hit/touch target bounds when distinct from layout bounds (e.g. iOS 44pt expanded hit target or Android TouchDelegate). */
  readonly hitRect?: BoxRect;
  /** Optional clipped visible bounds within viewport or scroll/clip ancestors. */
  readonly visibleRect?: BoxRect;
  /** Provenance of supplied bounds rects so downstream rules and reports distinguish measured bounds from defaults. */
  readonly boundsEvidence?: AtomBoundsEvidence;
}

/**
 * Optional read-only DOM/page-level geometry signals collected in a single pass on Web
 * and evaluated purely inside `src/core/dom-rules.ts`.
 */
export interface TableColumnDriftSignal {
  readonly tableSelector: string;
  readonly tableLabel: string;
  readonly columnIndex: number;
  readonly headerLabel: string;
  readonly headerRect: BoxRect;
  readonly cellRect: BoxRect;
  readonly leftDeltaPx: number;
  readonly rightDeltaPx: number;
}

export interface DistortedImageSignal {
  readonly selector: string;
  readonly label: string;
  readonly rect: BoxRect;
  readonly naturalWidth: number;
  readonly naturalHeight: number;
  readonly renderedWidth: number;
  readonly renderedHeight: number;
  readonly broken: boolean;
  readonly aspectRatioFactor: number;
}

export interface ContainerOverflowSignal {
  readonly kind: 'text-protrusion' | 'row-protrusion' | 'silent-clip';
  readonly containerSelector: string;
  readonly containerLabel: string;
  readonly containerRect: BoxRect;
  readonly offenderSelector: string;
  readonly offenderLabel: string;
  readonly offenderRect: BoxRect;
  readonly direction: 'right' | 'bottom' | 'left' | 'top';
  readonly overflowPx: number;
}

export interface OccludedControlSignal {
  readonly occluderSelector: string;
  readonly occluderLabel: string;
  readonly occluderRect: BoxRect;
  readonly occludedSelector: string;
  readonly occludedLabel: string;
  readonly occludedRect: BoxRect;
  readonly overlapRect: BoxRect;
  readonly overlapDepthPx: number;
  readonly reason: 'sticky-header' | 'fixed-overlay' | 'stacking-context';
}

export interface PageDomMeta {
  readonly direction?: LayoutDirection;
  readonly contentPane?: BoxRect;
  /** Excess horizontal scroll width (`documentElement.scrollWidth - window.innerWidth`) when > 0. */
  readonly horizontalOverflowPx?: number;
  /** Offending element selector that protrudes furthest past `window.innerWidth`, when identified. */
  readonly horizontalOverflowSelector?: string;
  readonly horizontalOverflowLabel?: string;
  readonly horizontalOverflowRect?: BoxRect;
  /** True when the page has a docked full-height left or right navigation sidebar (`<aside>`/`<nav>`), making whole-viewport L/R margin symmetry inapplicable. */
  readonly hasDockedSidebar?: boolean;
  /** True when extraction intentionally narrowed its scope to a topmost active modal dialog overlay. */
  readonly scopedToModal?: boolean;
  /** Table header-to-cell column alignment drifts observed in visible tables. */
  readonly tableColumnDrifts?: readonly TableColumnDriftSignal[];
  /** Broken or aspect-ratio-distorted `<img>` elements observed in viewport. */
  readonly distortedImages?: readonly DistortedImageSignal[];
  /** Text, table row, or silently clipped content overflowing its enclosing card/table/cell container. */
  readonly containerOverflows?: readonly ContainerOverflowSignal[];
  /** Controls or headings visually occluded by a sticky/fixed bar or higher stacking-context element verified via 2D ray-casting (`elementsFromPoint`). */
  readonly occludedControls?: readonly OccludedControlSignal[];
  /** Number of fullscreen tiled watermark overlays temporarily isolated during optical screenshot capture. */
  readonly watermarksIsolated?: number;
  /** Visible visual separator/divider rects (`<hr>`, `[role="separator"]`, or thin 1-4px divider lines) used to split sibling gap groups. */
  readonly separatorRects?: readonly BoxRect[];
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
  /** Same-row ink clearance near a fused boundary. Zero means contact, negative estimates penetration. */
  readonly iconTextRowGap?: number;
  /** Signed vertical center offset between text and icon (`inkRect.midY - iconRect.midY`). */
  readonly iconTextMidYDelta?: number;
  /** Signed vertical offset (`inkCentroidY - pillMidY`) of the rendered ink center of mass relative to capsule center. */
  readonly inkCentroidOffsetY?: number;
  /** Minimum Euclidean signed distance (`-sdRoundedBox`) from rendered ink to the rounded capsule boundary. */
  readonly minSdfWallDist?: number;
  /** Whether the text contains Latin descender characters (`g, j, p, q, y`). */
  readonly hasDescender: boolean;
  /** Measured WCAG 2.1 contrast ratio between rendered glyph ink and local background (when computed). */
  readonly contrastRatio?: number;
  /** Measured surface-vs-exterior relative luminance delta for card boundary visibility checks. */
  readonly surfaceLuminanceDelta?: number;
  /** True when pixel boundary refinement confirmed a distinct painted container surface against outer background. */
  readonly hasPixelSurface?: boolean;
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
    | 'overflow'
    | 'center'
    | 'width'
    | 'wrap'
    | 'media'
    | 'focus-clip';
  readonly direction?: 'horizontal' | 'vertical' | 'top' | 'bottom' | 'left' | 'right';
  readonly measuredPx?: number;
  readonly expectedPx?: number;
  /** Primary highlight band/intersection rect in logical coordinates. */
  readonly highlightRect?: BoxRect;
  /** Optional secondary reference band (e.g., opposite padding or viewport margin). */
  readonly secondaryRect?: BoxRect;
  /** Logical Y coordinate of the mobile safe-area boundary line (top/bottom). */
  readonly safeAreaLineY?: number;
  /** Logical X coordinate of the mobile safe-area boundary line (left/right). */
  readonly safeAreaLineX?: number;
  /** Provenance of the geometry or safe-area bound used for this finding. */
  readonly evidenceSource?: GeometryEvidenceSource | SafeAreaEvidenceSource;
  /** True when the threshold or bound was inferred from a heuristic default rather than measured or explicitly configured. */
  readonly isInferred?: boolean;
  readonly unit?: CoordUnit;
}

/** A human assessment of one occurrence. Never inferred from rule severity or measurements. */
export interface FindingReview {
  readonly outcome: 'confirmed-defect' | 'design-tradeoff' | 'false-positive' | 'capture-error' | 'insufficient-evidence';
  /** Non-empty attribution, e.g. a review record or reviewer and evidence reference. */
  readonly source: string;
}

export interface FindingEvidenceHint {
  readonly measurement?: RuleEvidenceMeasurement;
  readonly limitations?: readonly RuleLimitationKey[];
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
  /** Optional explicit measurement/limitation evidence emitted directly by a detector. */
  readonly evidence?: FindingEvidenceHint;
  /** Optical ink-bounds measurements populated for pill/button/field optical findings. */
  readonly opticalMetrics?: OpticalTextMetrics;
  /** Geometric spacing/padding/overlap/safe-area metadata for redline rendering & reporting. */
  readonly spacingMetrics?: SpacingAnnotation;
  /** Local cropped redline screenshot path populated during capture (when available). */
  readonly cropScreenshotPath?: string;
  /** Supplied by the report author after review. */
  readonly review?: FindingReview;
}

export interface SafeAreaInsets {
  /** Top safe-area inset in logical units (0..200). */
  readonly top?: number;
  /** Bottom safe-area inset in logical units (0..200). */
  readonly bottom?: number;
  /** Optional left safe-area inset in logical units (0..200). */
  readonly left?: number;
  /** Optional right safe-area inset in logical units (0..200). */
  readonly right?: number;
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

export type GuidelineProfile = 'off' | 'auto' | 'material3' | 'ios-hig' | 'web-wcag' | 'macos-hig';
export type LayoutDirection = 'ltr' | 'rtl';
export type LayoutReference = 'viewport' | 'contentPane' | 'safeContentPane';
/** Exact metadata match only. Selectors are never executed. */
export type LayoutScope = string | { readonly testId: string } | { readonly regionId: string } | { readonly selector: string };

export interface PageMarginSpec {
  readonly unit: CoordUnit;
  readonly startMin?: number;
  readonly startMax?: number;
  readonly endMin?: number;
  readonly endMax?: number;
  readonly exact?: number;
  readonly tolerance?: number;
}

export interface LayoutSpecRule {
  readonly id: string;
  readonly platform: PlatformKind;
  readonly scope: LayoutScope;
  readonly reference: LayoutReference;
  readonly direction?: LayoutDirection;
  /** Window width in platform logical units. */
  readonly width?: { readonly min?: number; readonly maxExclusive?: number };
  readonly pageMargin: PageMarginSpec;
  readonly excludeRoles?: readonly string[];
}

export interface LayoutSpec {
  readonly version: 1;
  readonly rules: readonly LayoutSpecRule[];
}

export interface BodyMargins {
  readonly start: number;
  readonly end: number;
}

export interface SpecViolation {
  readonly basis: 'project-spec';
  readonly ruleId: string;
  readonly scope: LayoutScope;
  readonly reference: LayoutReference;
  readonly direction: LayoutDirection;
  /** An unrequested side may lack safe-area evidence. */
  readonly measured: Partial<BodyMargins>;
  readonly expected: PageMarginSpec;
  /** Signed departure from the bound, before tolerance. Zero for in-range sides. */
  readonly delta: BodyMargins;
  readonly unit: CoordUnit;
  readonly atomIds: readonly string[];
}

/** Physical UIKit insets in pt relative to the content pane. */
export interface LayoutMargins {
  readonly top?: number;
  readonly right?: number;
  readonly bottom?: number;
  readonly left?: number;
  readonly source?: 'layout-margins-guide' | 'readable-content-guide' | 'explicit';
}

interface GuidelineBase {
  readonly id: string;
  readonly level: 'info';
  readonly basis: 'platform-recommendation';
  readonly action: 'review';
  readonly autoFix: false;
  readonly affectsScore: false;
  readonly affectsGate: false;
  readonly scope: string;
  readonly unit: CoordUnit;
  readonly source: string;
  readonly message: string;
  readonly exceptions: string;
  readonly atomIds: readonly string[];
}

export type GuidelineItem = GuidelineBase & ({
  readonly reference: 'contentPane';
  readonly direction: LayoutDirection;
  readonly measured: BodyMargins;
  readonly reviewSides: readonly ('start' | 'end')[];
  readonly referenceValue: number | Partial<BodyMargins>;
  readonly guideSource?: LayoutMargins['source'];
} | {
  readonly reference: 'target' | 'hitRect';
  readonly referenceValue: number;
  readonly reviewSides?: never;
  readonly measured: {
    readonly width: number;
    readonly height: number;
    readonly bounds: 'measured' | 'estimated' | 'layout';
    readonly gap?: number;
    readonly centerDistance?: number;
    readonly rectangleDistance?: number;
  };
  readonly selectors: readonly string[];
});

export interface GuidelineAnalysis {
  readonly version: 1;
  readonly profile: Exclude<GuidelineProfile, 'off' | 'auto'>;
  readonly state: 'measured' | 'skipped';
  readonly skipReason?: string;
  readonly items: readonly GuidelineItem[];
  readonly ruleSkips?: readonly { readonly ruleId: string; readonly skipReason: string }[];
  readonly coverage: {
    readonly eligible: number;
    readonly evaluated: number;
    readonly skipped: number;
    readonly truncated: number;
  };
}

export interface AnalyzerOptions {
  readonly layoutMargins?: LayoutMargins;
  readonly guidelines?: GuidelineProfile;
  readonly layoutSpec?: LayoutSpec;
  readonly direction?: LayoutDirection;
  /** Explicit logical pane in the same coordinate space as atom.rect. */
  readonly contentPane?: BoxRect;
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
  /** Optional mobile safe-area inset overrides (top/bottom/left/right in 0..200). */
  readonly safeAreaInsets?: SafeAreaInsets;
  /** Enable cross-platform spacing, padding, margin, overlap, overflow & mobile rules. Default: true */
  readonly enableSpacingRules?: boolean;
  /** Evaluate Web DOM signals independently of spacing rules. Default: true on Web. */
  readonly enableDomRules?: boolean;
  /** Threshold overrides for cross-layer popover / dropdown anchor & viewport overflow checks. */
  readonly popoverRules?: PopoverLayerRuleOptions;
  /** Diagnostic message language (`'zh'` default for backwards compatibility, or `'en'`). */
  readonly lang?: ReportLang;
}

interface ExtractionBudget {
  /** Adapter dropped rows or atoms before core analysis. Sample counts alone do not imply loss. */
  readonly samplingTruncated?: boolean;
  /** Adapter-reported stop condition. Absence means the adapter did not report it. */
  readonly stopReason?: string;
  /** Reaching a sampling cap alone does not establish how many atoms were omitted. */
  readonly budgetReached?: boolean;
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

interface CandidateCounts {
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

export type OpticalDisabledReason =
  | 'no-screenshot'
  | 'optical-disabled'
  | 'occlusion-limit-exceeded';

export interface OpticalOcclusionOverflow {
  /** Actual number of occlusion masks generated for this layer (`> limit`). */
  readonly count: number;
  /** Enforced occlusion mask cap (`MAX_OPTICAL_OCCLUSIONS`). */
  readonly limit: number;
}

export interface OpticalOcclusionSkip {
  readonly atomId: string;
  readonly label: string;
  readonly reason: 'occluded-partial' | 'occluded-full';
  /** Fraction [0..1] of the atom's visible/visual box covered by `opticalOcclusions`. */
  readonly occludedRatio: number;
}

export interface SafeAreaEdgeCoverage {
  readonly inset: number;
  readonly source: SafeAreaEvidenceSource;
  /** True only for explicit config or measured platform evidence; false for heuristic defaults. */
  readonly confirmed: boolean;
}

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
    readonly status: 'measured' | 'configured' | 'inferred-default' | 'mixed' | 'not-applicable';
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
}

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

/**
 * Minimal serializable DTO passed into either the browser `<canvas>` or Node offscreen redline renderer
 * so IPC / rendering never clones full atom/decision graphs.
 */
export interface OverlayDto {
  readonly unit?: CoordUnit;
  /** Precomputed single-source telemetry HUD line shared by Web Canvas and Node offscreen renderers. */
  readonly hudTitle: string;
  readonly layer?: {
    readonly kind: LayerKind;
    readonly label: string;
    readonly surfaceRect?: BoxRect;
    readonly triggerRect?: BoxRect;
  };
  readonly metrics: Pick<
    GridMetrics,
    'gridScore' | 'strongXRails' | 'strongYRails' | 'findingCount'
  > & {
    readonly totalAtoms?: number;
    readonly extractionConfidence?: ExtractionConfidence;
  };
  readonly xRails: ReadonlyArray<{ readonly coord: number; readonly weight: number }>;
  readonly yRails: ReadonlyArray<{ readonly coord: number; readonly weight: number }>;
  readonly findings: ReadonlyArray<{
    readonly id: string;
    readonly rule: FindingRule;
    readonly axis: FindingAxis;
    readonly severity: 'error' | 'warn';
    readonly deltaPx: number;
    /** Precomputed single-source callout badge shared by Web Canvas and Node offscreen renderers. */
    readonly badgeText: string;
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
  readonly layoutMargins?: LayoutMargins;
  readonly platform: PlatformKind;
  readonly unit: CoordUnit;
  readonly scaleFactor: number;
  /** Physical display bounds before rounding the logical viewport for reporting. */
  readonly screenSizePx?: { readonly width: number; readonly height: number };
  readonly target: string;
  readonly title: string;
  readonly viewport: ViewportPreset;
  readonly atoms: readonly VisualAtom[];
  readonly layer?: LayerMeta;
  readonly pageMeta?: PageDomMeta;
  /** Measured or adapter-supplied safe-area insets in logical units with explicit provenance. */
  readonly safeArea?: SnapshotSafeArea;
  /**
   * Same-layer viewport logical rectangles of foreground overlays/sheets/popovers that occlude
   * this layer's screenshot pixels. Controls intersecting these rectangles skip untrustworthy
   * optical judgments while preserving geometry and collision checks.
   */
  readonly opticalOcclusions?: readonly BoxRect[];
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
  /** Geometry is available, but reliable pixel sampling was unavailable. */
  readonly opticalSkipReason?: 'backdrop' | 'layer-isolation-failed' | 'pixel-limit-exceeded' | 'screenshot-failed';
  readonly screenshotPath?: string;
  readonly crops?: readonly FindingCropArtifact[];
  readonly error?: string;
  readonly scannedAt: string;
}
