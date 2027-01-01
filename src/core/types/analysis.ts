import type { StateComparisonResult } from '../dynamic/compare.js';
import type { TokensV2Violation } from '../tokens/v2/types.js';
import type { VisualAtom } from './atom.js';
import type { CoordUnit, DeviceInfo, PlatformKind, ViewportPreset } from './base.js';
import type { BoxRect, LayoutMargins, SnapshotSafeArea } from './bounds.js';
import type { PerfStats } from './l0/metrics.js';
import type { RailGridResult } from './l0/rail.js';
import type { GuidelineAnalysis } from './l1/guideline.js';
import type { SpecViolation } from './l2/spec.js';
import type { AdvisoryResult } from './l3/advisory.js';
import type { LayerMeta } from './scope.js';
import type { OpticalOcclusionOverflow } from './paint.js';
import type { PageDomMeta } from './signals.js';
import type { TypographySample } from './typography.js';

/**
 * Platform-agnostic raw snapshot produced by any Web / iOS / Android / macOS capture adapter.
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
  /**
   * Conservative per-layer overflow marker emitted when native occlusion propagation exceeds
   * its bounded budget (`MAX_OPTICAL_OCCLUSIONS`): skips pixel optical checks for this layer
   * while preserving geometry checks.
   */
  readonly opticalOcclusionOverflow?: OpticalOcclusionOverflow;
  readonly rawScreenshotPng?: Buffer;
  readonly stats?: Partial<PerfStats>;
  readonly deviceInfo?: DeviceInfo;
  /** Native application identifier (Android package, iOS bundleId, macOS bundleId/appName). */
  readonly appId?: string;
  /** Sidecar typography samples collected in the same bounded traversal (never inflates VisualAtom[]). */
  readonly typographySamples?: readonly TypographySample[];
  /** True when typography sampling exceeded MAX_TYPOGRAPHY_SAMPLES or traversal budget. */
  readonly typographyTruncated?: boolean;
  /** Sidecar nameless clickable icon targets evaluated only by L1 `icon-control-accessible-name` (never enters VisualAtom[] / L0). */
  readonly unlabeledIconTargets?: readonly VisualAtom[];
  readonly unlabeledIconTargetsTruncated?: number;
}

export interface RailGridAnalysis extends RailGridResult {
  readonly guidelines?: GuidelineAnalysis;
  readonly specViolations?: readonly (SpecViolation | TokensV2Violation)[];
  readonly specSkips?: readonly { readonly ruleId: string; readonly skipReason: string }[];
  /** Independent L3 design advisories (omitted when off; never scored, redlined, cropped, or gated). */
  readonly advisories?: AdvisoryResult;
  /** Dedicated non-scoring dynamic & structural state comparison channel (never pollutes L0 findings or gridScore). */
  readonly comparisons?: StateComparisonResult;
}
