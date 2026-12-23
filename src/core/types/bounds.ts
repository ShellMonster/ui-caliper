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

export type SafeAreaCoverageStatus =
  | 'measured'
  | 'configured'
  | 'inferred-default'
  | 'mixed'
  | 'not-applicable';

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

export interface SafeAreaEdgeCoverage {
  readonly inset: number;
  readonly source: SafeAreaEvidenceSource;
  /** True only for explicit config or measured platform evidence; false for heuristic defaults. */
  readonly confirmed: boolean;
}

export interface SnapshotSafeArea {
  readonly insets: SafeAreaInsets;
  /** Measured provenance for each present edge when a frame combines sources. */
  readonly edgeSources?: Readonly<Partial<Record<keyof SafeAreaInsets, 'window-insets' | 'accessibility-tree'>>>;
  readonly source: Exclude<SafeAreaEvidenceSource, 'explicit-config'>;
}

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

export interface CropRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface BodyMargins {
  readonly start: number;
  readonly end: number;
}

/** Physical UIKit insets in pt relative to the content pane. */
export interface LayoutMargins {
  readonly top?: number;
  readonly right?: number;
  readonly bottom?: number;
  readonly left?: number;
  readonly source?: 'layout-margins-guide' | 'readable-content-guide' | 'explicit';
}
