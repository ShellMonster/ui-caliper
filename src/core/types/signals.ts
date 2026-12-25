import type { LayoutDirection } from './base.js';
import type { BoxRect } from './bounds.js';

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

export interface HealthyImageSample {
  readonly selector: string;
  readonly label: string;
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
  /** Bounded sample (<= 40) of visible, loaded, non-distorted `<img>` elements for diff resolution proofs. */
  readonly healthyImages?: readonly HealthyImageSample[];
  /** True when visible `<img>` elements exceeded the sampling cap. */
  readonly imagesTruncated?: boolean;
  /** Text, table row, or silently clipped content overflowing its enclosing card/table/cell container. */
  readonly containerOverflows?: readonly ContainerOverflowSignal[];
  /** Controls or headings visually occluded by a sticky/fixed bar or higher stacking-context element verified via 2D ray-casting (`elementsFromPoint`). */
  readonly occludedControls?: readonly OccludedControlSignal[];
  /** Number of fullscreen tiled watermark overlays temporarily isolated during optical screenshot capture. */
  readonly watermarksIsolated?: number;
  /** Visible visual separator/divider rects (`<hr>`, `[role="separator"]`, or thin 1-4px divider lines) used to split sibling gap groups. */
  readonly separatorRects?: readonly BoxRect[];
}
