import type { VisualAtom } from './atom.js';
import type { CoordUnit, DeviceInfo, PlatformKind, ViewportPreset } from './base.js';
import type { BoxRect, LayoutMargins, SnapshotSafeArea } from './bounds.js';
import type { ExtendedLayoutFinding } from './l0/extensions.js';
import type { PerfStats } from './l0/metrics.js';
import type { RailGridResult } from './l0/rail.js';
import type { GuidelineAnalysis } from './l1/guideline.js';
import type { SpecViolation } from './l2/spec.js';
import type { AdvisoryResult } from './l3/advisory.js';
import type { LayerMeta } from './scope.js';
import type { PageDomMeta } from './signals.js';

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
  readonly rawScreenshotPng?: Buffer;
  readonly stats?: Partial<PerfStats>;
  readonly deviceInfo?: DeviceInfo;
}

export interface RailGridAnalysis extends RailGridResult {
  readonly guidelines?: GuidelineAnalysis;
  readonly specViolations?: readonly SpecViolation[];
  readonly specSkips?: readonly { readonly ruleId: string; readonly skipReason: string }[];
  /** Independent L3 design advisories (omitted when off; never scored, redlined, cropped, or gated). */
  readonly advisories?: AdvisoryResult;
}

/** Analysis result returned when `extendedChecks: true` enables 0.8.3 additive L0 rules (46 rules). */
export interface ExtendedRailGridAnalysis extends Omit<RailGridAnalysis, 'findings'> {
  readonly findings: readonly ExtendedLayoutFinding[];
}
