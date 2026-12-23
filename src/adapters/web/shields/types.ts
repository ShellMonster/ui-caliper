import type { VisualAtom } from '../../../core/types/atom.js';

export interface ScrimCandidate {
  mask: Element;
  pseudo?: string;
  bounds?: DOMRect;
}

export interface LayerPixelIsolationPlan {
  readonly knownSurfaceSelectors: readonly string[];
  readonly currentSurfaceSelector?: string;
}

export interface IsolateWatermarkArgs {
  readonly shieldId: string;
}

export interface IsolateWatermarkResult {
  readonly isolatedCount: number;
}

export interface IsolateOtherOverlaySurfacesArgs {
  readonly shieldId: string;
  readonly probes: readonly Pick<VisualAtom, 'selector' | 'rect'>[];
  readonly knownSurfaceSelectors: readonly string[];
  readonly currentSurfaceSelector?: string;
}

export type IsolateOtherOverlaySurfacesResult =
  | 'none'
  | 'isolated'
  | 'backdrop'
  | 'layer-isolation-failed';
