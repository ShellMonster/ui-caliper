import type { LayoutMargins } from './bounds.js';
import type { L0AnalyzerOptions } from './l0/options.js';
import type { GuidelineProfile } from './l1/guideline.js';
import type { LayoutSpec } from './l2/spec.js';

export interface AnalyzerOptions extends L0AnalyzerOptions {
  readonly layoutMargins?: LayoutMargins;
  readonly guidelines?: GuidelineProfile;
  readonly layoutSpec?: LayoutSpec;
}
