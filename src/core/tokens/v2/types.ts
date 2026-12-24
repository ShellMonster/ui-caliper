import type { CoordUnit, LayoutDirection, PlatformKind } from '../../types/base.js';
import type { LayoutScope, LayoutSpec, LayoutSpecRule } from '../../types/l2/spec.js';
import type {
  DesignTokenSet,
  LayoutSpecV2,
  PassedSpecProof,
  TokenMetric,
  TokenViolation,
} from '../../types/l2/tokens.js';

export type {
  DesignTokenSet,
  LayoutSpec,
  LayoutSpecRule,
  LayoutSpecV2,
  PassedSpecProof,
  TokenMetric,
  TokenViolation,
};

export const TOKEN_METRICS: readonly TokenMetric[] = [
  'spacing',
  'borderRadius',
  'fontSize',
  'controlHeight',
];

export const FORBIDDEN_OBJECT_KEYS: ReadonlySet<string> = new Set([
  '__proto__',
  'constructor',
  'prototype',
]);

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
  readonly width?: LayoutSpecRule['width'];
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
  readonly width?: LayoutSpecRule['width'];
  readonly layout?: Exclude<FormLabelLayoutKind, 'horizontal-neutral'>;
  readonly colon?: FormLabelColonPolicy;
}

export interface SiteConventionsSpec {
  readonly drawerActions?: ActionBarConventionRule;
  readonly modalActions?: ActionBarConventionRule;
  readonly formLabels?: FormLabelsConventionRule;
}

export interface LayoutSpecV2Document extends LayoutSpecV2 {
  readonly conventions?: SiteConventionsSpec;
}

export type InputSpecDocument = LayoutSpec | LayoutSpecV2Document;

export type ConventionKind = 'drawerActions' | 'modalActions' | 'formLabels';

export type ConventionMetric =
  | 'slot'
  | 'primarySide'
  | 'minGap'
  | 'maxGap'
  | 'labelLayout'
  | 'labelColon';

export interface ConventionViolation {
  readonly basis: 'project-convention-spec';
  readonly ruleId: string;
  readonly kind: ConventionKind;
  readonly metric: ConventionMetric;
  readonly scope: LayoutScope;
  readonly direction: LayoutDirection;
  readonly atomIds: readonly string[];
  readonly expected: string | number;
  readonly measured: string | number;
  readonly unit?: CoordUnit;
  readonly delta?: number;
  readonly tolerance?: number;
}

export type TokensV2Violation = TokenViolation | ConventionViolation;

export interface SpecSkipEntry {
  readonly ruleId: string;
  readonly metric: string;
  readonly reason: string;
}

export interface NumericTokenSample {
  readonly metric: TokenMetric;
  readonly value: number;
  readonly atomId: string;
  readonly scopeTokens?: readonly string[];
}

export interface BrandColorSample {
  readonly color: string;
  readonly atomId: string;
  readonly scopeTokens?: readonly string[];
}

export interface ActionBarObservation {
  readonly containerKind: 'drawer' | 'modal' | 'page-form';
  readonly containerId: string;
  readonly direction: LayoutDirection;
  readonly physicalSlot:
    | 'footer-right'
    | 'footer-left'
    | 'footer-center'
    | 'footer-stretch'
    | 'header-right'
    | 'header-left'
    | 'header-center'
    | 'header-stretch'
    | 'inline-form-left'
    | 'inline-form-right'
    | 'inline-form-center'
    | 'inline-form-stretch'
    | 'sticky-footer-right'
    | 'sticky-footer-left'
    | 'sticky-footer-center'
    | 'sticky-footer-stretch'
    | 'footer-between'
    | 'unknown';
  readonly primaryPhysicalSide: 'left' | 'right' | 'middle' | 'indistinguishable' | 'multi-or-none';
  readonly gapPx?: number;
  readonly isSplitBetween?: boolean;
  readonly atomIds: readonly string[];
  readonly scopeTokens?: readonly string[];
}

export interface FormLabelObservation {
  readonly containerId: string;
  readonly layout: FormLabelLayoutKind | 'mixed' | 'unknown';
  readonly colonRatio: number;
  readonly pairCount: number;
  readonly atomIds: readonly string[];
  readonly scopeTokens?: readonly string[];
}

export interface EvaluateTokensV2Input {
  readonly spec: LayoutSpecV2Document;
  readonly platform: PlatformKind;
  readonly unit: CoordUnit;
  readonly viewportWidth: number;
  readonly scheme?: 'light' | 'dark' | 'no-preference';
  readonly direction?: LayoutDirection;
  readonly viewKey: string;
  readonly scopeId: string;
  readonly samples?: readonly NumericTokenSample[];
  readonly brandColorSamples?: readonly BrandColorSample[];
  readonly actionBars?: readonly ActionBarObservation[];
  readonly formLabels?: readonly FormLabelObservation[];
  readonly truncated?: boolean;
  /** Optional channel-scoped truncation override for `designTokens` rules. */
  readonly tokenTruncated?: boolean;
  /** Optional channel-scoped truncation override for `conventions` (`drawerActions`/`modalActions`/`formLabels`). */
  readonly conventionsTruncated?: boolean;
}

export interface CoveredConventionProof {
  readonly viewKey: string;
  readonly scopeId: string;
  readonly ruleId: string;
  readonly kind: ConventionKind;
  readonly metric: ConventionMetric;
  readonly state: 'passed' | 'violated';
}

export interface EvaluateTokensV2Result {
  readonly violations: readonly TokensV2Violation[];
  readonly specSkips: readonly SpecSkipEntry[];
  readonly passedProofs: readonly PassedSpecProof[];
  readonly coveredConventions: readonly CoveredConventionProof[];
  readonly evaluatedSampleCount: number;
}

/**
 * Canonical mapping from physical action-bar slot (`*-left`/`*-right`) to writing-direction-aware
 * logical slot (`*-start`/`*-end`). Shared by `tokens/v2/evaluate.ts` and `wire/standards/decode.ts`.
 */
export function physicalToLogicalActionBarSlot(
  physical: ActionBarObservation['physicalSlot'],
  direction: LayoutDirection,
): string {
  const rtl = direction === 'rtl';
  if (physical.endsWith('-right')) {
    return `${physical.slice(0, -6)}-${rtl ? 'start' : 'end'}`;
  }
  if (physical.endsWith('-left')) {
    return `${physical.slice(0, -5)}-${rtl ? 'end' : 'start'}`;
  }
  return physical;
}
