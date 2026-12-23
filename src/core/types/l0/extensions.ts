import type { PaintRef } from '../paint.js';
import type { FindingRule, LayoutFinding, OpticalTextMetrics } from './finding.js';

/** Private Step B extended L0 rule IDs (not added to 0.8.1 FINDING_RULES until Step C). */
export const EXTENDED_FINDING_RULES = [
  'sibling-text-occluded',
  'empty-chart-canvas',
  'token-mid-break',
  'sticky-column-mid-clip',
] as const;

export type ExtendedFindingRule = FindingRule | (typeof EXTENDED_FINDING_RULES)[number];

/** Private Step B CSS root-cause vocabulary (not re-exported from root SDK until Step C). */
export const CSS_ROOT_CAUSE_PATTERNS = [
  'flex-min-width-auto-overflow',
  'grid-1fr-min-width-auto-overflow',
  'flex-shrink-crushing',
  'vw100-scrollbar-overflow',
  'fixed-height-content-clip',
  'non-portal-ancestor-overflow-clip',
  'line-height-padding-vertical-drift',
  'missing-scrollbar-gutter-shift',
  'missing-object-fit',
] as const;

export type CssRootCausePatternId = (typeof CSS_ROOT_CAUSE_PATTERNS)[number];

export type CssPropertyName =
  | 'display'
  | 'minWidth'
  | 'overflow'
  | 'flexShrink'
  | 'flexWrap'
  | 'gridTemplateColumns'
  | 'lineHeight'
  | 'paddingTop'
  | 'paddingBottom'
  | 'width'
  | 'height'
  | 'objectFit'
  | 'scrollbarGutter';

export interface CssRootCauseHint {
  readonly patternId: CssRootCausePatternId;
  readonly culpritSelector: string;
  readonly confidence: 'supported' | 'hypothesis';
  readonly properties: readonly Readonly<{
    selector: string;
    property: CssPropertyName;
    computedValue: string;
  }>[];
  readonly summary: string;
  readonly suggestedCssFix: string;
  readonly autoFix: false;
}

export type OpticalV2Metrics = OpticalTextMetrics &
  Readonly<{
    apcaLc?: number;
    haloContrastRatio?: number;
    iconVisualCentroid?: Readonly<{ x: number; y: number }>;
  }>;

export type ExtendedLayoutFinding = Omit<LayoutFinding, 'rule' | 'opticalMetrics'> &
  Readonly<{
    rule: ExtendedFindingRule;
    rootCause?: CssRootCauseHint;
    opticalMetrics?: OpticalV2Metrics;
    witnessId?: string;
  }>;

export interface ProbeVerdict {
  readonly subject: PaintRef;
  readonly rule: ExtendedFindingRule;
  readonly state: 'passed' | 'failed' | 'unverified';
  readonly reason?: string;
}
