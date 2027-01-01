import type {
  FindingRule,
  RuleEvidenceMeasurement,
  RuleLimitationKey,
} from '../../rule-catalog.js';
import type { VisualAtom } from '../atom.js';
import type { CoordUnit, FindingAxis } from '../base.js';
import type {
  BoxRect,
  CropRect,
  GeometryEvidenceSource,
  SafeAreaEvidenceSource,
} from '../bounds.js';
import type { CssRootCauseHint } from './extensions.js';
import type { TypographySemanticRole, TypographyUnit } from '../typography.js';

export type { FindingRule };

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

export type OpticalV2Metrics = OpticalTextMetrics &
  Readonly<{
    apcaLc?: number;
    haloContrastRatio?: number;
    iconVisualCentroid?: Readonly<{ x: number; y: number }>;
  }>;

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

export interface TypographyFindingMetrics {
  readonly measuredFontSize: number;
  readonly expectedFontSize?: number;
  readonly measuredHeightOrLineHeight?: number;
  readonly expectedMinHeightOrLineHeight?: number;
  readonly role?: TypographySemanticRole;
  readonly sampleId?: string;
  readonly unit: TypographyUnit;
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
  /** Optical ink-bounds measurements populated for pill/button/field optical findings (with optional Optical v2 fields). */
  readonly opticalMetrics?: OpticalV2Metrics;
  /** Geometric spacing/padding/overlap/safe-area metadata for redline rendering & reporting. */
  readonly spacingMetrics?: SpacingAnnotation;
  /** Measured font-size / line-box metrics for typography L0 findings. */
  readonly typographyMetrics?: TypographyFindingMetrics;
  /** Deterministic CSS root-cause hint attached when `rootCause: true`. */
  readonly rootCause?: CssRootCauseHint;
  /** Coverage/action witness ID linking this finding to its `ProbeVerdict`. */
  readonly witnessId?: string;
  /** Local cropped redline screenshot path populated during capture (when available). */
  readonly cropScreenshotPath?: string;
  /** Supplied by the report author after review. */
  readonly review?: FindingReview;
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
