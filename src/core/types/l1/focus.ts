import type { GuidelineAnalysis, GuidelineItem } from './guideline.js';

/** Private Step B L1 focus/readability reference item (not re-exported from root SDK until Step C). */
export interface FocusReadabilityReferenceItem {
  readonly autoFix: false;
  readonly affectsScore: false;
  readonly affectsGate: false;
  readonly id: 'focus-not-obscured' | 'focus-appearance' | 'apca-readability';
  readonly level: 'info';
  readonly basis: 'platform-recommendation';
  readonly action: 'review';
  readonly source: string;
  readonly message: string;
  readonly atomIds: readonly string[];
  readonly limitations: readonly string[];
  readonly measured: Readonly<{
    visibleFraction?: number;
    areaCssPx2?: number;
    requiredAreaCssPx2?: number;
    ratio?: number;
    lc?: number;
  }>;
}

export type GuidelineAnalysisV2 = Omit<GuidelineAnalysis, 'version' | 'items'> &
  Readonly<{
    version: 2;
    items: readonly (GuidelineItem | FocusReadabilityReferenceItem)[];
  }>;
