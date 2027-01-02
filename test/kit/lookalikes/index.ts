import {
  buildHN01CalendarGrid,
  buildHN02CompoundInputShell,
  buildHN03SegmentedVsButtons,
  buildHN04CardCornerDismiss,
} from './grid-and-controls.js';
import {
  buildHN05HeroScrimWatermark,
  buildHN10ShadowDomSlot,
  buildHN11OverlayFlipStack,
  buildHN12GhostAndStratifiedCards,
} from './overlays-and-scrims.js';
import {
  buildHN06StickyTableVariablePills,
  buildHN07BentoMasonryCards,
  buildHN08RightToolbarAndModalFooter,
  buildHN13VirtualListPool,
} from './tables-cards-forms.js';
import {
  ALL_LOOKALIKE_IDS,
  type LookalikeFactory,
  type LookalikeId,
  type LookalikeOptions,
  type LookalikePair,
} from './types.js';
import {
  buildHN09MultiScriptTypography,
  buildHN14DarkCanvasWidgets,
  buildHN15NativeHitSlopAndNegDisplay,
  buildHN16EditorialAndBrandProof,
} from './typography-rtl-dark.js';

export * from './types.js';
export * from './grid-and-controls.js';
export * from './overlays-and-scrims.js';
export * from './tables-cards-forms.js';
export * from './typography-rtl-dark.js';

export const LOOKALIKE_REGISTRY: Readonly<Record<LookalikeId, LookalikeFactory>> = {
  'HN-01': buildHN01CalendarGrid,
  'HN-02': buildHN02CompoundInputShell,
  'HN-03': buildHN03SegmentedVsButtons,
  'HN-04': buildHN04CardCornerDismiss,
  'HN-05': buildHN05HeroScrimWatermark,
  'HN-06': buildHN06StickyTableVariablePills,
  'HN-07': buildHN07BentoMasonryCards,
  'HN-08': buildHN08RightToolbarAndModalFooter,
  'HN-09': buildHN09MultiScriptTypography,
  'HN-10': buildHN10ShadowDomSlot,
  'HN-11': buildHN11OverlayFlipStack,
  'HN-12': buildHN12GhostAndStratifiedCards,
  'HN-13': buildHN13VirtualListPool,
  'HN-14': buildHN14DarkCanvasWidgets,
  'HN-15': buildHN15NativeHitSlopAndNegDisplay,
  'HN-16': buildHN16EditorialAndBrandProof,
};

export function buildLookalikePair(id: LookalikeId, options?: LookalikeOptions): LookalikePair {
  return LOOKALIKE_REGISTRY[id](options);
}

export function buildAllLookalikePairs(options?: LookalikeOptions): readonly LookalikePair[] {
  return ALL_LOOKALIKE_IDS.map((id) => LOOKALIKE_REGISTRY[id](options));
}
