import type { CoordUnit, LayoutDirection, PlatformKind } from '../base.js';
import type { BodyMargins } from '../bounds.js';
import type {
  DesignTokenSet,
  LayoutScope,
  LayoutWidthRange,
  SiteConventionsSpec,
} from './tokens.js';

export type { LayoutScope, LayoutWidthRange };

export type LayoutReference = 'viewport' | 'contentPane' | 'safeContentPane';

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
  readonly width?: LayoutWidthRange;
  readonly pageMargin: PageMarginSpec;
  readonly excludeRoles?: readonly string[];
}

/** Canonical L2 layout, design-token, and convention specification (`version: 2`). */
export interface LayoutSpec {
  readonly version: 2;
  readonly rules?: readonly LayoutSpecRule[];
  readonly designTokens?: readonly DesignTokenSet[];
  readonly conventions?: SiteConventionsSpec;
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
