export const MAX_SHADOW_DEPTH = 6;
export const MAX_COMPOSED_HOPS = 48;

export function isShadowRootInRealm(node: Node | null | undefined): node is ShadowRoot {
  return Boolean(node && node.nodeType === 11 && 'host' in node);
}

export function isHtmlElementInRealm(node: Node | null | undefined): node is HTMLElement {
  if (!node || node.nodeType !== 1) return false;
  const win = node.ownerDocument?.defaultView;
  if (win && typeof (win as Window & { HTMLElement?: unknown }).HTMLElement === 'function') {
    return node instanceof (win as Window & { HTMLElement: typeof HTMLElement }).HTMLElement;
  }
  return typeof (node as HTMLElement).offsetWidth === 'number';
}

export function getComposedParent(el: Element): HTMLElement | null {
  const assignedSlot = (el as HTMLElement & { assignedSlot?: HTMLSlotElement | null }).assignedSlot;
  if (isHtmlElementInRealm(assignedSlot)) return assignedSlot;
  if (el.parentElement) return el.parentElement;
  const root = el.getRootNode();
  if (isShadowRootInRealm(root) && isHtmlElementInRealm(root.host)) {
    return root.host;
  }
  return null;
}

export function getComposedParentElement(el: Element): Element | null {
  const assignedSlot = (el as HTMLElement & { assignedSlot?: Element | null }).assignedSlot;
  if (assignedSlot && assignedSlot.nodeType === 1) return assignedSlot;
  if (el.parentElement) return el.parentElement;
  const root = el.getRootNode();
  if (isShadowRootInRealm(root) && root.host && root.host.nodeType === 1) {
    return root.host;
  }
  return null;
}

export function getComposedClosest(el: Element, selector: string): HTMLElement | null {
  let cur: Element | null = el;
  let hops = 0;
  while (cur && hops < MAX_COMPOSED_HOPS) {
    if (isHtmlElementInRealm(cur) && cur.matches(selector)) return cur;
    cur = getComposedParent(cur);
    hops++;
  }
  if (cur) {
    const fallback = cur.closest(selector);
    if (isHtmlElementInRealm(fallback)) return fallback;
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
