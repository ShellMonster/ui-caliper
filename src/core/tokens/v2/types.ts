import type { CoordUnit, LayoutDirection, PlatformKind } from '../../types/base.js';
import type { LayoutScope, LayoutSpec, LayoutSpecRule } from '../../types/l2/spec.js';
import {
  ACTION_BAR_SLOTS,
  type ActionBarConventionRule,
  type ActionBarPrimarySide,
  type ActionBarSlot,
  type ControlHeightConventionRule,
  type DarkSurfaceSlotConventionRule,
  type DesignTokenSet,
  type EdgeToEdgeSurfaceConventionRule,
  type EqualWidthGroupConventionRule,
  type FormLabelColonPolicy,
  type FormLabelLayoutKind,
  type FormLabelsConventionRule,
  type MaxTextLinesConventionRule,
  type PassedSpecProof,
  type SafeAreaEdgeName,
  type SiblingSpacingConventionRule,
  type SiteConventionsSpec,
  type TokenMetric,
  type TokenViolation,
  type TypographyRoleConventionRule,
} from '../../types/l2/tokens.js';
import type { ResolvedSafeArea } from '../../evidence/safe-area.js';
import type { PixelImage } from '../../png-codec.js';
import type { VisualAtom } from '../../types/atom.js';
import type { BoxRect } from '../../types/bounds.js';
import type { TypographySample } from '../../types/typography.js';

export { ACTION_BAR_SLOTS };
export type {
  ActionBarConventionRule,
  ActionBarPrimarySide,
  ActionBarSlot,
  ControlHeightConventionRule,
  DarkSurfaceSlotConventionRule,
  DesignTokenSet,
  EdgeToEdgeSurfaceConventionRule,
  EqualWidthGroupConventionRule,
  FormLabelColonPolicy,
  FormLabelLayoutKind,
  FormLabelsConventionRule,
  LayoutScope,
  LayoutSpec,
  LayoutSpecRule,
  MaxTextLinesConventionRule,
  PassedSpecProof,
  SafeAreaEdgeName,
  SiblingSpacingConventionRule,
  SiteConventionsSpec,
  TokenMetric,
  TokenViolation,
  TypographyRoleConventionRule,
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

export type ConventionKind =
  | 'drawerActions'
  | 'modalActions'
  | 'formLabels'
  | 'typographyRoles'
  | 'controlHeights'
  | 'siblingSpacing'
  | 'maxTextLines'
  | 'edgeToEdgeSurfaces'
  | 'darkSurfaceSlots'
  | 'equalWidthGroups';

export type ConventionMetric =
  | 'slot'
  | 'primarySide'
  | 'minGap'
  | 'maxGap'
  | 'labelLayout'
  | 'labelColon'
  | 'fontSize'
  | 'fontWeight'
  | 'lineHeightRatio'
  | 'controlHeight'
  | 'siblingSpacing'
  | 'separatorClearance'
  | 'maxTextLines'
  | 'safeAreaCoverage'
  | 'darkSurfaceLuminance'
  | 'darkSurfaceWhitePatch'
  | 'equalWidth';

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
  readonly archetype?: 'entry-form' | 'inline-filter-bar';
  readonly layout: FormLabelLayoutKind | 'mixed' | 'unknown';
  readonly colonRatio: number;
  readonly pairCount: number;
  readonly atomIds: readonly string[];
  readonly scopeTokens?: readonly string[];
}

export interface EvaluateTokensV2Input {
  readonly spec: LayoutSpec;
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
  readonly typographySamples?: readonly TypographySample[];
  readonly typographyTruncated?: boolean;
  readonly retainedAtoms?: readonly VisualAtom[];
  readonly viewportHeight?: number;
  readonly scaleFactor?: number;
  readonly separatorRects?: readonly BoxRect[];
  readonly resolvedSafeArea?: ResolvedSafeArea;
  readonly decodedScreenshot?: PixelImage;
  /** Atom IDs already flagged by L0 `x-rail-right-drift` to avoid duplicate equalWidthGroups alerts. */
  readonly xRailRightDriftAtomIds?: ReadonlySet<string>;
  readonly truncated?: boolean;
  /** Optional channel-scoped truncation override for `designTokens` rules. */
  readonly tokenTruncated?: boolean;
  /** Optional channel-scoped truncation override for `conventions` (`drawerActions`/`modalActions`/`formLabels`). */
  readonly conventionsTruncated?: boolean;
  /** Internal fast path when the caller already validated `spec` with `parseLayoutSpec`. */
  readonly specAlreadyValidated?: boolean;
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
