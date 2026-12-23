export const MAX_SHADOW_DEPTH = 6;
export const MAX_COMPOSED_HOPS = 48;

export function getComposedParent(el: Element): HTMLElement | null {
  const assignedSlot = (el as HTMLElement & { assignedSlot?: HTMLSlotElement | null }).assignedSlot;
  if (assignedSlot instanceof HTMLElement) return assignedSlot;
  if (el.parentElement) return el.parentElement;
  const root = el.getRootNode();
  if (root instanceof ShadowRoot && root.host instanceof HTMLElement) {
    return root.host;
  }
  return null;
}

export function getComposedParentElement(el: Element): Element | null {
  const assignedSlot = (el as HTMLElement & { assignedSlot?: HTMLSlotElement | null }).assignedSlot;
  if (assignedSlot instanceof Element) return assignedSlot;
  if (el.parentElement) return el.parentElement;
  const root = el.getRootNode();
  if (root instanceof ShadowRoot) return root.host;
  return null;
}

export function getComposedClosest(el: Element, selector: string): HTMLElement | null {
  let cur: Element | null = el;
  let hops = 0;
  while (cur && hops < MAX_COMPOSED_HOPS) {
    if (cur instanceof HTMLElement && cur.matches(selector)) return cur;
    cur = getComposedParent(cur);
    hops++;
  }
  if (cur) {
    const fallback = cur.closest(selector);
    if (fallback instanceof HTMLElement) return fallback;
  }
  return null;
}

export function isComposedDescendantOrSame(ancestor: Element, node: Element): boolean {
  if (ancestor === node) return true;
  let cur: Element | null = node;
  let hops = 0;
  while (cur && hops < MAX_COMPOSED_HOPS) {
    if (cur === ancestor) return true;
    cur = getComposedParentElement(cur);
    hops++;
  }
  return cur ? ancestor.contains(cur) : false;
}

export function getDeepActiveElement(doc: Document = document): Element | null {
  let active: Element | null = doc.activeElement;
  let depth = 0;
  while (
    active &&
    active.shadowRoot &&
    active.shadowRoot.activeElement &&
    depth < MAX_SHADOW_DEPTH
  ) {
    active = active.shadowRoot.activeElement;
    depth++;
  }
  return active;
}
