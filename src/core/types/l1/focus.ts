/** L1 focus & readability reference item (WCAG 2.2 SC 2.4.11 / 2.4.13 & APCA experimental ref). */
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
