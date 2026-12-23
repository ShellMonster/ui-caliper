import type { RailGridResult } from './l0/rail.js';
import type { GuidelineAnalysis } from './l1/guideline.js';
import type { SpecViolation } from './l2/spec.js';

export interface RailGridAnalysis extends RailGridResult {
  readonly guidelines?: GuidelineAnalysis;
  readonly specViolations?: readonly SpecViolation[];
  readonly specSkips?: readonly { readonly ruleId: string; readonly skipReason: string }[];
}
