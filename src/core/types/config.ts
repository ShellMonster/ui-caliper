import type { InputSpecDocument } from '../tokens/v2/types.js';
import type { LayoutMargins } from './bounds.js';
import type { L0AnalyzerOptions } from './l0/options.js';
import type { GuidelineProfile } from './l1/guideline.js';
import type { AdvisoryProfile, SurfaceKind } from './l3/advisory.js';

/** Legacy 0.8.3 L3 advisory profile subset (preserved for backwards-compatible SDK surface). */
export type AdvisoryMode083 = 'off' | 'craft';

/** Surface profile hint (`'auto'` uses automatic classification). */
export type SurfaceOption = 'auto' | SurfaceKind;

export interface AnalyzerOptions extends L0AnalyzerOptions {
  readonly layoutMargins?: LayoutMargins;
  readonly guidelines?: GuidelineProfile;
  readonly layoutSpec?: InputSpecDocument;
  /** Optional L3 design advisories (`'off'` default, `'craft'` or `'ai-slop'`). Never scored or gated. */
  readonly advisories?: AdvisoryProfile;
  /** Optional surface profile hint (`'auto'` default, `'app-workspace'`, or `'marketing-landing'`). */
  readonly surface?: SurfaceOption;
}
