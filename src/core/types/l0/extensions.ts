import type { FindingRule } from '../../rule-catalog.js';
import type { PaintRef } from '../paint.js';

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

export interface ProbeVerdict {
  readonly subject: PaintRef;
  readonly rule: FindingRule;
  readonly state: 'passed' | 'failed' | 'unverified';
  readonly reason?: string;
}
