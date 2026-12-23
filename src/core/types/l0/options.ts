import type { LayoutDirection, ReportLang } from '../base.js';
import type { BoxRect, SafeAreaInsets } from '../bounds.js';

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

/** Internal L0 analyzer options subset (neutral of L1/L2 types so L0 modules stay tier-isolated). */
export interface L0AnalyzerOptions {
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
