import type { BoxRect } from './bounds.js';

export type OpticalDisabledReason =
  | 'no-screenshot'
  | 'optical-disabled'
  | 'occlusion-limit-exceeded'
  | 'occlusion-propagation-budget-exceeded';

export interface OpticalOcclusionOverflow {
  /**
   * Actual count exceeding `limit`:
   * - when `scope` is `'layer'` (default): actual occlusion masks generated for this layer (`> limit`).
   * - when `scope` is `'sibling-propagation'`: cumulative propagated sibling backdrop rect references
   *   for the enclosing parent container when the per-parent propagation budget was exceeded (`> limit`).
   */
  readonly count: number;
  /** Enforced cap (`MAX_OPTICAL_OCCLUSIONS`). */
  readonly limit: number;
  /** Distinguishes single-layer mask overflow from cross-layer sibling propagation budget overflow. */
  readonly scope?: 'layer' | 'sibling-propagation';
}

export interface OpticalOcclusionSkip {
  readonly atomId: string;
  readonly label: string;
  readonly reason: 'occluded-partial' | 'occluded-full';
  /** Fraction [0..1] of the atom's visible/visual box covered by `opticalOcclusions`. */
  readonly occludedRatio: number;
}

/** Private Step B paint reference contract (not re-exported from root SDK until Step C). */
export interface PaintRef {
  readonly id: string;
  readonly scope: string;
  readonly container: string;
  readonly selector: string;
  readonly rect: BoxRect;
  readonly atomId?: string;
  readonly label?: string;
  readonly labelTruncated?: boolean;
}

/** Private Step B pre-cull / extraction witness union (not re-exported from root SDK until Step C). */
export type Witness = Readonly<{ subject: PaintRef; frameId: string }> &
  (
    | Readonly<{
        kind: 'cover';
        front: PaintRef;
        lines: readonly BoxRect[];
        overlap: BoxRect;
        rays: number;
        sameFront: number;
        opaque: 'solid' | 'decoded-alpha';
      }>
    | Readonly<{
        kind: 'action';
        lines: readonly BoxRect[];
        size: number;
        weight: number;
        wall: boolean;
        enabled: boolean;
        colorRgb?: readonly [number, number, number];
        cssBgRgb?: readonly [number, number, number];
      }>
    | Readonly<{
        kind: 'plot';
        plot: BoxRect;
        ticks: number;
        legend: boolean;
        axis: 'dom' | 'svg' | 'raster-confirmed' | 'explicit';
        empty: 'yes' | 'no' | 'unknown';
        exclude: readonly BoxRect[];
      }>
    | Readonly<{
        kind: 'break';
        token: 'date' | 'number' | 'currency' | 'semver' | 'unit-quantity';
        length: number;
        offset: number;
        lines: readonly BoxRect[];
      }>
    | Readonly<{
        kind: 'pin';
        pin: PaintRef;
        side: 'left' | 'right';
        run: BoxRect;
        cut: BoxRect;
        scroll: number;
        extent: number;
      }>
  );

/** Private Step B refined ink contract (not re-exported from root SDK until Step C). */
export interface MeasuredInk {
  readonly id: string;
  readonly scope: string;
  readonly frameId: string;
  readonly inkRect: BoxRect;
  readonly source: 'pixel-refined';
}

/** Private Step B pixel-demand channel declaration (not re-exported from root SDK until Step C). */
export interface PixelDemand {
  readonly pill: boolean;
  readonly action: boolean;
  readonly chart: boolean;
  readonly fallback: boolean;
  readonly focus: boolean;
  readonly artifacts: boolean;
}
