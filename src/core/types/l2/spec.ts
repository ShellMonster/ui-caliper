import type { CoordUnit, LayoutDirection, PlatformKind } from '../base.js';
import type { BodyMargins } from '../bounds.js';

export type LayoutReference = 'viewport' | 'contentPane' | 'safeContentPane';

/** Exact metadata match only. Selectors are never executed. */
export type LayoutScope = string | { readonly testId: string } | { readonly regionId: string } | { readonly selector: string };

export interface PageMarginSpec {
  readonly unit: CoordUnit;
  readonly startMin?: number;
  readonly startMax?: number;
  readonly endMin?: number;
  readonly endMax?: number;
  readonly exact?: number;
  readonly tolerance?: number;
}

export interface LayoutSpecRule {
  readonly id: string;
  readonly platform: PlatformKind;
  readonly scope: LayoutScope;
  readonly reference: LayoutReference;
  readonly direction?: LayoutDirection;
  /** Window width in platform logical units. */
  readonly width?: { readonly min?: number; readonly maxExclusive?: number };
  readonly pageMargin: PageMarginSpec;
  readonly excludeRoles?: readonly string[];
}

export interface LayoutSpec {
  readonly version: 1;
  readonly rules: readonly LayoutSpecRule[];
}

export interface SpecViolation {
  readonly basis: 'project-spec';
  readonly ruleId: string;
  readonly scope: LayoutScope;
  readonly reference: LayoutReference;
  readonly direction: LayoutDirection;
  /** An unrequested side may lack safe-area evidence. */
  readonly measured: Partial<BodyMargins>;
  readonly expected: PageMarginSpec;
  /** Signed departure from the bound, before tolerance. Zero for in-range sides. */
  readonly delta: BodyMargins;
  readonly unit: CoordUnit;
  readonly atomIds: readonly string[];
}
