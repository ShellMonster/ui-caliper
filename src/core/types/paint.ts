export type OpticalDisabledReason =
  | 'no-screenshot'
  | 'optical-disabled'
  | 'occlusion-limit-exceeded';

export interface OpticalOcclusionOverflow {
  /** Actual number of occlusion masks generated for this layer (`> limit`). */
  readonly count: number;
  /** Enforced occlusion mask cap (`MAX_OPTICAL_OCCLUSIONS`). */
  readonly limit: number;
}

export interface OpticalOcclusionSkip {
  readonly atomId: string;
  readonly label: string;
  readonly reason: 'occluded-partial' | 'occluded-full';
  /** Fraction [0..1] of the atom's visible/visual box covered by `opticalOcclusions`. */
  readonly occludedRatio: number;
}
