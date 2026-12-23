import type { LayerKind } from './base.js';
import type { BoxRect } from './bounds.js';

export interface LayerAnchorMeta {
  readonly surfaceRect: BoxRect;
  readonly triggerRect?: BoxRect;
  readonly triggerLabel?: string;
  readonly triggerSelector?: string;
  readonly zIndex?: number;
  /**
   * True when an anchored `dropdown` intentionally overlays its non-input Select trigger
   * with the active/selected option aligned directly over the trigger (`alignItemWithTrigger`,
   * e.g. Base UI Select, Radix `position="item-aligned"`, macOS `NSPopUpButton`).
   */
  readonly alignedWithTriggerItem?: boolean;
}

export interface LayerMeta {
  readonly id: string;
  readonly kind: LayerKind;
  readonly label: string;
  readonly index: number;
  readonly anchor?: LayerAnchorMeta;
}

/** Private Step B scope contract (not re-exported from root SDK until Step C). */
export type ObservationScopeKind =
  | 'document'
  | 'shadow'
  | 'frame'
  | 'layer'
  | 'portal'
  | 'native-window';

/** Private Step B scope contract (not re-exported from root SDK until Step C). */
export interface ObservationScope {
  readonly id: string;
  readonly parent?: string;
  readonly kind: ObservationScopeKind;
  readonly compareGroup: string;
  readonly transform: readonly [number, number, number, number, number, number];
  readonly clip: BoxRect;
  readonly trigger?: Readonly<{ scope: string; id: string }>;
}
