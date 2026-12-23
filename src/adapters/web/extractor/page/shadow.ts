import { MAX_SHADOW_DEPTH } from '../../page-shared/composed.js';

export function shouldPruneUnassignedLightDomChild(el: HTMLElement, rootScope: HTMLElement): boolean {
  return (
    el !== rootScope &&
    Boolean(el.parentElement?.shadowRoot) &&
    !(el as HTMLElement & { assignedSlot?: HTMLSlotElement | null }).assignedSlot
  );
}

export function canDescendShadow(el: HTMLElement, shadowDepth: number): el is HTMLElement & { shadowRoot: ShadowRoot } {
  return Boolean(el.shadowRoot && shadowDepth < MAX_SHADOW_DEPTH);
}
