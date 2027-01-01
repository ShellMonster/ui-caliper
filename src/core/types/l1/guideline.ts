import type { CoordUnit, LayoutDirection } from '../base.js';
import type { BodyMargins, LayoutMargins } from '../bounds.js';
import type { FocusReadabilityReferenceItem } from './focus.js';

export type GuidelineProfile = 'off' | 'auto' | 'material3' | 'ios-hig' | 'web-wcag' | 'macos-hig';

interface GuidelineBase {
  readonly id: string;
  readonly level: 'info';
  readonly basis: 'platform-recommendation';
  readonly action: 'review';
  readonly autoFix: false;
  readonly affectsScore: false;
  readonly affectsGate: false;
  readonly scope: string;
  readonly unit: CoordUnit;
  readonly source: string;
  readonly message: string;
  readonly exceptions: string;
  readonly atomIds: readonly string[];
}

export type GuidelineItem = GuidelineBase & ({
  readonly reference: 'contentPane';
  readonly direction: LayoutDirection;
  readonly measured: BodyMargins;
  readonly reviewSides: readonly ('start' | 'end')[];
  readonly referenceValue: number | Partial<BodyMargins>;
  readonly guideSource?: LayoutMargins['source'];
} | {
  readonly reference: 'target' | 'hitRect';
  readonly referenceValue: number;
  readonly reviewSides?: never;
  readonly measured: {
    readonly width: number;
    readonly height: number;
    readonly bounds: 'measured' | 'estimated' | 'layout';
    readonly gap?: number;
    readonly centerDistance?: number;
    readonly rectangleDistance?: number;
  };
  readonly selectors: readonly string[];
} | {
  readonly reference: 'typography';
  readonly referenceValue: number;
  readonly reviewSides?: never;
  readonly measured: {
    readonly fontSize: number;
    readonly lineHeight?: number;
    readonly lineHeightRatio?: number;
    readonly script: 'cjk' | 'latin' | 'mixed' | 'other';
  };
  readonly selectors: readonly string[];
} | {
  readonly reference: 'controlHeight';
  readonly referenceValue: number;
  readonly reviewSides?: never;
  readonly measured: {
    readonly visualHeight: number;
    readonly hitHeight: number;
    readonly fontSize?: number;
    readonly ratio?: number;
  };
  readonly selectors: readonly string[];
} | {
  readonly reference: 'accessibleName';
  readonly referenceValue: number;
  readonly reviewSides?: never;
  readonly measured: {
    readonly accessibleNameState: 'empty';
  };
  readonly selectors: readonly string[];
});

export interface GuidelineAnalysis {
  readonly version: 1 | 2;
  readonly profile: Exclude<GuidelineProfile, 'off' | 'auto'>;
  readonly state: 'measured' | 'skipped';
  readonly skipReason?: string;
  readonly items: readonly (GuidelineItem | FocusReadabilityReferenceItem)[];
  readonly ruleSkips?: readonly { readonly ruleId: string; readonly skipReason: string }[];
  readonly coverage: {
    readonly eligible: number;
    readonly evaluated: number;
    readonly skipped: number;
    readonly truncated: number;
  };
}
