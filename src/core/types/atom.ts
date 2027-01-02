import type { AtomKind } from './base.js';
import type { AtomBoundsEvidence, BoxRect } from './bounds.js';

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
  /** Canonical ancestor/self scope tokens resolved from declared `LayoutSpec` scopes (e.g. `selector:#app-main`, `testId:shell-body`). */
  readonly scopeTokens?: readonly string[];
  /** Persistent in-page live DOM Element identity assigned across responsive sweep widths (never mutates DOM). */
  readonly domNodeId?: string;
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
  /** An out-of-flow corner-anchored dismiss/close icon button inside a dialog/modal/card (exempt from card-padding bounds only, never overlap/crowding). */
  readonly isCornerDismissButton?: boolean;
  /** Semantic heading level (`1..6`) derived from `h1..h6` or `[role="heading"][aria-level]`. */
  readonly headingLevel?: number;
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
  /** Tri-state computed accessible-name presence for icon controls (never exports raw accessible name text). */
  readonly accessibleNameState?: 'present' | 'empty' | 'unknown';
  /** True when a top-bar `<header>`/`<nav>` link renders only a pure `<svg>` brand logo (exempt from WCAG 4.5:1 body text contrast per SC 1.4.3). */
  readonly isBrandLogo?: boolean;
  /** True when the element (or its inner `<input>`) is currently focused (`document.activeElement`, e.g. HTML `autofocus`). */
  readonly isActiveElement?: boolean;
  /** Per-atom foreground occlusion ratio fallback when an overlay covers this atom while also hosting foreground controls in the same area. */
  readonly opticalOccludedRatio?: number;
  /** True when a card's topmost child is a full-bleed flush media/cover image (`topPadding <= 2px`), exempting top-vs-bottom vertical padding asymmetry. */
  readonly hasFlushTopMedia?: boolean;
  /** True when a card hosts an edge-to-edge chart (`<canvas>`, sparkline `<svg>`) or code-demo (`<pre><code>`), stratified separately from plain text KPI cards in `card-padding-inconsistent`. */
  readonly isMediaOrCodeCard?: boolean;
  /** True when a card/block is explicitly marked flush-joined (`data-flush-joined="true"`). */
  readonly isFlushJoined?: boolean;
  /** Number of rendered text lines measured inside a single-line control (Web Range.getClientRects). > 1 indicates unexpected wrap. */
  readonly wrappedLineCount?: number;
  /** Computed font size in logical units (used for WCAG large-text contrast thresholds). */
  readonly fontSizePx?: number;
  /** Computed numeric font weight (e.g., 400, 600, 700). */
  readonly fontWeight?: number;
  /** Computed line height in logical units (when explicit or resolved numerically). */
  readonly lineHeightPx?: number;
  /** Rendered line count measured from client text rects when available. */
  readonly lineCount?: number;
  /** Uniform opaque computed CSS text color `[r, g, b]` when unblended, unfiltered, and effective ancestor opacity >= 0.99. */
  readonly textColorRgb?: readonly [number, number, number];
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
