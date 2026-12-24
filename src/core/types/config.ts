import type { LayoutMargins } from './bounds.js';
import type { L0AnalyzerOptions } from './l0/options.js';
import type { GuidelineProfile } from './l1/guideline.js';
import type { LayoutSpec } from './l2/spec.js';
import type { AdvisoryProfile, SurfaceKind } from './l3/advisory.js';

/** Surface profile hint (`'auto'` uses automatic classification). */
export type SurfaceOption = 'auto' | SurfaceKind;

/** Canonical analyzer options across L0, L1 (`guidelines`), L2 (`layoutSpec`), and L3 (`advisories`). */
export interface AnalyzerOptions extends L0AnalyzerOptions {
  readonly layoutMargins?: LayoutMargins;
  readonly guidelines?: GuidelineProfile;
  readonly layoutSpec?: LayoutSpec;
  /** Optional L3 design advisories (`'off'` default, `'craft'`, `'ai-slop'`, `'all'`, or comma-separated). Never scored or gated. */
  readonly advisories?: AdvisoryProfile;
  /** Optional surface profile hint (`'auto'` default, `'app-workspace'`, or `'marketing-landing'`). */
  readonly surface?: SurfaceOption;
}
