/** L3 design advisory profile (`'off'` default; comma-separated combinations normalize to `'all'`). */
export type AdvisoryProfile =
  | 'off'
  | 'ai-slop'
  | 'craft'
  | 'all'
  | 'ai-slop,craft'
  | 'craft,ai-slop';

export type SurfaceKind = 'marketing-landing' | 'app-workspace';

export type AiSlopSignalId = 'S1' | 'S2' | 'S3' | 'S4' | 'S5' | 'S6' | 'S7' | 'S8' | 'S9' | 'S10';

export type CraftAdvisoryId =
  | 'peer-filter-label-inconsistency'
  | 'kpi-orphan-last-row'
  | 'desktop-primary-nav-ellipsis'
  | 'type-scale-sprawl'
  | 'workspace-heading-body-scale-imbalance'
  | 'control-font-proportion-imbalance'
  | 'vertical-rhythm-gap-outlier'
  | 'mobile-list-row-boxed-control-bloat'
  | 'dark-icon-glare-patch';

export interface AiSlopSignal {
  readonly id: AiSlopSignalId;
  readonly dimension: 'color' | 'structure' | 'type';
  readonly actual: number;
  readonly threshold: number;
  readonly sampleSize: number;
  readonly atomIds: readonly string[];
}

export interface AdvisoryItemBase {
  readonly autoFix: false;
  readonly affectsScore: false;
  readonly affectsGate: false;
  readonly level: 'advisory';
  readonly action: 'design-taste-review';
  readonly message: string;
}

export type AdvisoryResult = Readonly<{
  version: 1;
  surface?: SurfaceKind;
  coverage: Readonly<{
    eligible: number;
    evaluated: number;
    skipped: number;
    truncated: number;
  }>;
  ruleSkips: readonly Readonly<{ id: AiSlopSignalId | CraftAdvisoryId; reason: string }>[];
  excludedBySpec: readonly Readonly<{ id: AiSlopSignalId; ruleId: string; count: number }>[];
}> &
  (
    | Readonly<{
        state: 'skipped';
        mode: 'ai-slop' | 'craft' | 'all';
        skipReason: string;
        items: readonly [];
      }>
    | Readonly<{
        state: 'measured';
        mode: 'ai-slop';
        items: readonly [] | readonly [AdvisoryItemBase & Readonly<{ signals: readonly AiSlopSignal[] }>];
      }>
    | Readonly<{
        state: 'measured';
        mode: 'craft';
        items: readonly (AdvisoryItemBase &
          Readonly<{ id: CraftAdvisoryId; atomIds: readonly string[] }>)[];
      }>
    | Readonly<{
        state: 'measured';
        mode: 'all';
        items: readonly (
          | (AdvisoryItemBase & Readonly<{ signals: readonly AiSlopSignal[] }>)
          | (AdvisoryItemBase & Readonly<{ id: CraftAdvisoryId; atomIds: readonly string[] }>)
        )[];
      }>
  );
