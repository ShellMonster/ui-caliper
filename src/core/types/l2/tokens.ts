import type { CoordUnit, LayoutDirection, PlatformKind } from '../base.js';
import type { TypographySemanticRole } from '../typography.js';

/** Exact metadata match only. Selectors are never executed. */
export type LayoutScope =
  | string
  | { readonly testId: string }
  | { readonly regionId: string }
  | { readonly selector: string };

/** Window width range in platform logical units. */
export interface LayoutWidthRange {
  readonly min?: number;
  readonly maxExclusive?: number;
}

export type TokenMetric = 'spacing' | 'borderRadius' | 'fontSize' | 'controlHeight';

export interface DesignTokenSet {
  readonly id: string;
  readonly platform: PlatformKind;
  readonly scope: LayoutScope;
  readonly width?: LayoutWidthRange;
  readonly scheme?: 'light' | 'dark';
  readonly unit: CoordUnit;
  readonly tolerance: number;
  readonly values: Readonly<Partial<Record<TokenMetric, readonly number[]>>>;
  readonly brandColors?: readonly string[];
}

export const ACTION_BAR_SLOTS = [
  'footer-right',
  'footer-left',
  'footer-center',
  'footer-stretch',
  'header-right',
  'header-left',
  'header-center',
  'header-stretch',
  'inline-form-left',
  'inline-form-right',
  'inline-form-center',
  'inline-form-stretch',
  'footer-end',
  'footer-start',
  'header-end',
  'header-start',
  'inline-form-start',
  'inline-form-end',
  'sticky-footer-end',
  'sticky-footer-start',
  'sticky-footer-center',
  'sticky-footer-stretch',
  'footer-between',
  'any-footer-end',
  'any-footer-start',
] as const;

export type ActionBarSlot = (typeof ACTION_BAR_SLOTS)[number];

export type ActionBarPrimarySide = 'left' | 'right' | 'start' | 'end';

export type FormLabelLayoutKind =
  | 'horizontal-start'
  | 'horizontal-end'
  | 'horizontal-neutral'
  | 'vertical-top';

export type FormLabelColonPolicy = 'required' | 'forbidden' | 'any';

export interface ActionBarConventionRule {
  readonly id?: string;
  readonly platform?: PlatformKind;
  readonly scope?: LayoutScope;
  readonly width?: LayoutWidthRange;
  readonly slot?: ActionBarSlot | readonly ActionBarSlot[];
  readonly primarySide?: ActionBarPrimarySide;
  readonly minGapPx?: number;
  readonly maxGapPx?: number;
  readonly tolerance?: number;
  readonly unit?: CoordUnit;
}

export interface FormLabelsConventionRule {
  readonly id?: string;
  readonly platform?: PlatformKind;
  readonly scope?: LayoutScope;
  readonly width?: LayoutWidthRange;
  readonly layout?: Exclude<FormLabelLayoutKind, 'horizontal-neutral'>;
  readonly colon?: FormLabelColonPolicy;
  /** When true, also evaluates compact horizontal inline filter bars; defaults to false (entry forms only). */
  readonly includeFilterBars?: boolean;
}

export interface TypographyRoleConventionRule {
  readonly id?: string;
  readonly platform?: PlatformKind;
  readonly scope?: LayoutScope;
  readonly width?: LayoutWidthRange;
  readonly role: TypographySemanticRole;
  readonly allowedFontSizes?: readonly number[];
  readonly minFontSize?: number;
  readonly maxFontSize?: number;
  readonly allowedFontWeights?: readonly number[];
  readonly minLineHeightRatio?: number;
  readonly maxLineHeightRatio?: number;
  readonly tolerance?: number;
  readonly unit?: CoordUnit;
}

export interface ControlHeightConventionRule {
  readonly id?: string;
  readonly platform?: PlatformKind;
  readonly scope?: LayoutScope;
  readonly width?: LayoutWidthRange;
  readonly role: string;
  readonly allowedVisualHeights?: readonly number[];
  readonly minVisualHeight?: number;
  readonly maxVisualHeight?: number;
  readonly tolerance?: number;
  readonly unit?: CoordUnit;
}

export interface SiblingSpacingConventionRule {
  readonly id?: string;
  readonly platform?: PlatformKind;
  readonly scope?: LayoutScope;
  readonly width?: LayoutWidthRange;
  readonly axis?: 'horizontal' | 'vertical';
  readonly allowedGaps?: readonly number[];
  readonly minGap?: number;
  readonly maxGap?: number;
  readonly minSeparatorClearance?: number;
  readonly tolerance?: number;
  readonly unit?: CoordUnit;
}

export interface MaxTextLinesConventionRule {
  readonly id?: string;
  readonly platform?: PlatformKind;
  readonly scope?: LayoutScope;
  readonly width?: LayoutWidthRange;
  readonly role?: TypographySemanticRole | string;
  readonly maxLines: number;
}

export type SafeAreaEdgeName = 'top' | 'bottom' | 'left' | 'right';

export interface EdgeToEdgeSurfaceConventionRule {
  readonly id?: string;
  readonly platform?: PlatformKind;
  readonly scope: LayoutScope;
  readonly width?: LayoutWidthRange;
  readonly edges: readonly SafeAreaEdgeName[];
  readonly tolerance?: number;
  readonly unit?: CoordUnit;
}

export interface DarkSurfaceSlotConventionRule {
  readonly id?: string;
  readonly platform?: PlatformKind;
  readonly scope: LayoutScope;
  readonly width?: LayoutWidthRange;
  readonly forbidLightBackground?: true;
  readonly maxLuminance?: number;
  readonly maxWhitePatchRatio?: number;
}

export interface EqualWidthGroupConventionRule {
  readonly id?: string;
  readonly platform?: PlatformKind;
  readonly scope?: LayoutScope;
  readonly width?: LayoutWidthRange;
  readonly role?: string;
  readonly minGroupSize?: number;
  readonly tolerance?: number;
  readonly unit?: CoordUnit;
}

export interface SiteConventionsSpec {
  readonly drawerActions?: ActionBarConventionRule;
  readonly modalActions?: ActionBarConventionRule;
  readonly formLabels?: FormLabelsConventionRule;
  readonly typographyRoles?: readonly TypographyRoleConventionRule[];
  readonly controlHeights?: readonly ControlHeightConventionRule[];
  readonly siblingSpacing?: readonly SiblingSpacingConventionRule[];
  readonly maxTextLines?: readonly MaxTextLinesConventionRule[];
  readonly edgeToEdgeSurfaces?: readonly EdgeToEdgeSurfaceConventionRule[];
  readonly darkSurfaceSlots?: readonly DarkSurfaceSlotConventionRule[];
  readonly equalWidthGroups?: readonly EqualWidthGroupConventionRule[];
}

export type TokenViolation = Readonly<{
  basis: 'project-token-spec';
  ruleId: string;
  scope: LayoutScope;
  atomIds: readonly string[];
}> &
  (
    | Readonly<{
        metric: TokenMetric;
        unit: CoordUnit;
        measured: number;
        nearest: number;
        delta: number;
        tolerance: number;
      }>
    | Readonly<{
        metric: 'brandColor';
        measured: string;
        expected: readonly string[];
      }>
  );

export interface PassedSpecProof {
  readonly viewKey: string;
  readonly scopeId: string;
  readonly ruleId: string;
  readonly atomIds: readonly string[];
  readonly state: 'passed';
  readonly fact:
    | 'start'
    | 'end'
    | 'brandColor'
    | 'borderRadius'
    | 'fontSize'
    | 'controlHeight'
    | 'siblingSpacing'
    | 'maxTextLines'
    | 'edgeToEdgeSurface'
    | 'darkSurfaceSlot'
    | 'equalWidth';
  readonly value: number | string;
}

export type { LayoutDirection };
