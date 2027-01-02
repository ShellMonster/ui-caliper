import type { SceneDir, ScenePlatform, SceneSpec } from '../scene-dsl/types.js';

export type LookalikeId =
  | 'HN-01'
  | 'HN-02'
  | 'HN-03'
  | 'HN-04'
  | 'HN-05'
  | 'HN-06'
  | 'HN-07'
  | 'HN-08'
  | 'HN-09'
  | 'HN-10'
  | 'HN-11'
  | 'HN-12'
  | 'HN-13'
  | 'HN-14'
  | 'HN-15'
  | 'HN-16';

export const ALL_LOOKALIKE_IDS: readonly LookalikeId[] = [
  'HN-01',
  'HN-02',
  'HN-03',
  'HN-04',
  'HN-05',
  'HN-06',
  'HN-07',
  'HN-08',
  'HN-09',
  'HN-10',
  'HN-11',
  'HN-12',
  'HN-13',
  'HN-14',
  'HN-15',
  'HN-16',
] as const;

export type LookalikeFamily =
  | 'grid-and-controls'
  | 'overlays-and-scrims'
  | 'tables-cards-forms'
  | 'typography-rtl-dark';

export interface LookalikeOptions {
  readonly platform?: ScenePlatform;
  readonly offsetX?: number;
  readonly offsetY?: number;
  readonly faultDeltaPx?: number;
  readonly scaleFactor?: number;
  readonly viewportWidth?: number;
  readonly viewportHeight?: number;
  readonly dir?: SceneDir;
}

export interface LookalikeFaultMeta {
  readonly targetId: string;
  readonly expectedRuleFamily: string;
  readonly signedDeltaPx: number;
  readonly description: string;
}

export interface LookalikePair {
  readonly id: LookalikeId;
  readonly name: string;
  readonly family: LookalikeFamily;
  readonly clean: SceneSpec;
  readonly adjacentFault: SceneSpec;
  readonly faultMeta: LookalikeFaultMeta;
  readonly expectedCleanAtomIds: readonly string[];
}

export type LookalikeFactory = (options?: LookalikeOptions) => LookalikePair;

export function resolveBaseOpts(options: LookalikeOptions = {}) {
  const platform: ScenePlatform = options.platform ?? 'web';
  const defaultScale =
    platform === 'android' ? 2.625 : platform === 'ios' ? 3 : platform === 'macos' ? 2 : 1;
  return {
    platform,
    ox: options.offsetX ?? 0,
    oy: options.offsetY ?? 0,
    faultDelta: options.faultDeltaPx ?? 6,
    scaleFactor: options.scaleFactor ?? defaultScale,
    vw: options.viewportWidth ?? (platform === 'ios' || platform === 'android' ? 390 : 1280),
    vh: options.viewportHeight ?? (platform === 'ios' || platform === 'android' ? 844 : 800),
    dir: options.dir ?? 'ltr',
  };
}
