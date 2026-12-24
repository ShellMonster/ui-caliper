import { getComposedParentElement } from './composed.js';

/**
 * Canonical browser DOM state helpers shared by all linked browser programs:
 * prototype-pollution safe, cross-realm safe, Shadow DOM aware.
 */

export function parseFilterOpacity(filterValue: string | null | undefined): number {
  if (typeof filterValue !== 'string' || filterValue.length === 0 || filterValue === 'none') {
    return 1;
  }
  if (filterValue.toLowerCase().indexOf('opacity(') === -1) return 1;
  const re = /opacity\(\s*([\d.]+)(%?)\s*\)/gi;
  let product = 1;
  let m: RegExpExecArray | null;
  while ((m = re.exec(filterValue)) !== null) {
    const raw = Number.parseFloat(m[1]);
    if (!Number.isFinite(raw)) continue;
    const val = m[2] === '%' ? raw / 100 : raw;
    product *= Math.max(0, Math.min(1, val));
  }
  return product;
}

export function getEffectiveOpacity(
  el: Element,
  getStyle: (node: Element) => CSSStyleDeclaration,
): number {
  let effective = 1;
  let cur: Element | null = el;
  let hops = 0;
  while (cur && hops < 24) {
    hops++;
    const cs = getStyle(cur);
    if (cs.display === 'none' || cs.visibility === 'hidden' || cs.visibility === 'collapse') {
      return 0;
    }
    const op = Number.parseFloat(cs.opacity);
    if (Number.isFinite(op)) effective *= Math.max(0, Math.min(1, op));
    effective *= parseFilterOpacity(cs.filter);
    if (effective <= 0.001) return 0;
    if (cur === cur.ownerDocument?.documentElement) break;
    cur = getComposedParentElement(cur);
  }
  return effective;
}

const firstLegendByFieldset = new WeakMap<Element, Element | null>();

function getFirstLegendChild(fieldset: Element): Element | null {
  if (firstLegendByFieldset.has(fieldset)) {
    return firstLegendByFieldset.get(fieldset) ?? null;
  }
  let firstLegend: Element | null = null;
  for (let c = fieldset.firstElementChild; c; c = c.nextElementSibling) {
    if (c.tagName === 'LEGEND') {
      firstLegend = c;
      break;
    }
  }
  firstLegendByFieldset.set(fieldset, firstLegend);
  return firstLegend;
}

function isDisabledByFieldset(el: Element, fieldset: Element, directChildOnPath: Element | null): boolean {
  if (fieldset.tagName !== 'FIELDSET' || !fieldset.hasAttribute('disabled') || !directChildOnPath) {
    return false;
  }
  const firstLegend = getFirstLegendChild(fieldset);
  return !firstLegend || (directChildOnPath !== firstLegend && !firstLegend.contains(el));
}

export function isInertOrAriaHidden(el: Element): boolean {
  let cur: Element | null = el;
  let hops = 0;
  while (cur && hops < 256) {
    if (typeof cur.closest === 'function') {
      try {
        if (cur.closest('[inert], [aria-hidden="true"]') !== null) return true;
      } catch {
        // Fallback to attribute check below for minimal DOM mocks
      }
    }
    if (typeof cur.hasAttribute === 'function') {
      if (cur.hasAttribute('inert') || cur.getAttribute('aria-hidden') === 'true') {
        return true;
      }
    }
    if (cur === cur.ownerDocument?.documentElement) break;
    // Climb to shadow host boundary if in Shadow DOM; otherwise `closest` already walked light ancestors.
    const root: Node | null = typeof cur.getRootNode === 'function' ? cur.getRootNode() : null;
    if (root && root.nodeType === 11 && 'host' in root) {
      cur = (root as ShadowRoot).host;
      hops++;
      continue;
    }
    if (typeof cur.closest === 'function') break;
    cur = cur.parentElement;
    hops++;
  }
  return false;
}

export function isDisabledControl(el: Element): boolean {
  if (typeof el.matches === 'function') {
    try {
      if (el.matches(':disabled')) return true;
    } catch {
      // Ignore unsupported pseudo-selector
    }
  }
  if (typeof el.hasAttribute === 'function' && el.hasAttribute('disabled')) return true;
  if (typeof el.getAttribute === 'function' && el.getAttribute('aria-disabled') === 'true') {
    return true;
  }
  let cur: Element | null = el;
  let prev: Element | null = null;
  let hops = 0;
  while (cur && hops < 24) {
    hops++;
    if (cur !== el && typeof cur.getAttribute === 'function' && cur.getAttribute('aria-disabled') === 'true') {
      return true;
    }
    if (isDisabledByFieldset(el, cur, prev)) return true;
    prev = cur;
    if (cur === cur.ownerDocument?.documentElement) break;
    cur = getComposedParentElement(cur);
  }
  return false;
}

/**
 * Checks if an element is disabled (including ancestor `aria-disabled="true"`), hidden,
 * inside `[inert]` / `[aria-hidden="true"]`, or inside a disabled `<fieldset>`
 * (respecting the HTML spec first-`<legend>` exception with O(1) cached legend lookup).
 */
export function isDisabledOrInert(el: Element): boolean {
  if (el.hasAttribute('disabled') || el.getAttribute('aria-disabled') === 'true') return true;
  let cur: Element | null = el;
  let prev: Element | null = null;
  let hops = 0;
  while (cur && hops < 24) {
    hops++;
    if (
      cur.hasAttribute('hidden') ||
      cur.hasAttribute('inert') ||
      cur.getAttribute('aria-hidden') === 'true' ||
      cur.getAttribute('aria-disabled') === 'true'
    ) {
      return true;
    }
    if (isDisabledByFieldset(el, cur, prev)) return true;
    prev = cur;
    if (cur === cur.ownerDocument?.documentElement) break;
    cur = getComposedParentElement(cur);
  }
  return false;
}

export function isVisibleBox(
  rect: DOMRect,
  style: CSSStyleDeclaration,
  minDim = 1,
): boolean {
  if (style.display === 'none' || style.visibility === 'hidden') return false;
  const op = Number.parseFloat(style.opacity);
  if (Number.isFinite(op) && op < 0.05) return false;
  return rect.width > minDim && rect.height > minDim;
}

/**
 * Canonical same-origin stylesheet check shared by `@media` breakpoint extraction
 * and authored CSS cascade inspection. Rejects cross-origin sheets and opaque origins.
 */
export function isSameOriginStylesheet(sheet: CSSStyleSheet, doc: Document): boolean {
  const href = sheet.href;
  if (!href) return true;
  try {
    const base = doc.baseURI || doc.location?.href || 'about:blank';
    const parsed = new URL(href, base);
    const docOrigin = doc.location?.origin;
    if (!docOrigin || docOrigin === 'null') {
      return false;
    }
    return parsed.origin === docOrigin;
  } catch {
    return false;
  }
}
