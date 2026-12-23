import type { LayoutMargins } from './bounds.js';
import type { L0AnalyzerOptions } from './l0/options.js';
import type { GuidelineProfile } from './l1/guideline.js';
import type { LayoutSpec } from './l2/spec.js';
import type { SurfaceKind } from './l3/advisory.js';

/** Active 0.8.3 L3 advisory profile (`'ai-slop'` is gated until 0.8.4). */
export type AdvisoryMode083 = 'off' | 'craft';

/** Surface profile hint (`'auto'` uses automatic classification). */
export type SurfaceOption = 'auto' | SurfaceKind;

export interface AnalyzerOptions extends L0AnalyzerOptions {
  readonly layoutMargins?: LayoutMargins;
  readonly guidelines?: GuidelineProfile;
  readonly layoutSpec?: LayoutSpec;
  /** Optional L3 design advisories (`'off'` default, `'craft'` for workspace craft hints). Never scored or gated. */
  readonly advisories?: AdvisoryMode083;
  /** Optional surface profile hint (`'auto'` default, `'app-workspace'`, or `'marketing-landing'`). */
  readonly surface?: SurfaceOption;
}
