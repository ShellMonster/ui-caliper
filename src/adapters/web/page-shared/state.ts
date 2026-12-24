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
  while (cur && hops < 64) {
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

function strStartsWith(s: string, prefix: string): boolean {
  return s.length >= prefix.length && s.slice(0, prefix.length) === prefix;
}

function strEndsWith(s: string, suffix: string): boolean {
  return s.length >= suffix.length && s.slice(s.length - suffix.length) === suffix;
}

/**
 * Detects zero-area `clip-path` (`inset(50%)`, `inset(0 0 100% 0)`, `circle(0)`,
 * `ellipse(0)`, degenerate `polygon`) and legacy `clip: rect(0px, 0px, 0px, 0px)`
 * commonly used to hide hover dropdowns and sr-only labels.
 * Prototype-pollution safe (never calls `String.prototype.startsWith/endsWith`).
 */
export function isClipPathCollapsed(style: CSSStyleDeclaration): boolean {
  const legacyClip = typeof style.clip === 'string' ? style.clip.trim().toLowerCase() : '';
  const pos = typeof style.position === 'string' ? style.position.trim().toLowerCase() : '';
  // CSS 2.1 §11.1.2: `clip` applies ONLY to `position: absolute` or `position: fixed`.
  if (
    (pos === 'absolute' || pos === 'fixed') &&
    strStartsWith(legacyClip, 'rect(') &&
    strEndsWith(legacyClip, ')')
  ) {
    const nums = legacyClip
      .slice(5, -1)
      .split(/[\s,]+/)
      .map((t) => Number.parseFloat(t));
    if (nums.length === 4 && nums.every(Number.isFinite)) {
      if (nums[1] <= nums[3] || nums[2] <= nums[0]) return true;
    }
  }
  const cp = typeof style.clipPath === 'string' ? style.clipPath.trim().toLowerCase() : '';
  if (!cp || cp === 'none') return false;
  if (strStartsWith(cp, 'inset(')) {
    const body = cp.slice(6).split('round')[0]?.replace(/\)$/, '').trim() ?? '';
    const tokens = body.split(/\s+/).filter(Boolean);
    if (tokens.length >= 1 && tokens.length <= 4) {
      const pct = (tok: string): number | null => {
        if (tok === '0' || tok === '0px') return 0;
        if (strEndsWith(tok, '%')) {
          const v = Number.parseFloat(tok.slice(0, -1));
          return Number.isFinite(v) ? v : null;
        }
        return null;
      };
      const t = pct(tokens[0]);
      const r = pct(tokens[1] ?? tokens[0]);
      const b = pct(tokens[2] ?? tokens[0]);
      const l = pct(tokens[3] ?? tokens[1] ?? tokens[0]);
      if ((t !== null && b !== null && t + b >= 99.5) || (l !== null && r !== null && l + r >= 99.5)) {
        return true;
      }
    }
    return false;
  }
  if (/^(?:circle|ellipse)\(\s*0(?:px|%|em|rem|vw|vh)?(?:\s|,|\))/.test(cp)) {
    return true;
  }
  if (strStartsWith(cp, 'polygon(') && strEndsWith(cp, ')')) {
    const pts = cp
      .slice(8, -1)
      .split(',')
      .map((pair) => pair.trim().split(/\s+/))
      .filter((p) => p.length >= 2);
    if (pts.length >= 3) {
      const xs = new Set(pts.map((p) => p[0]));
      const ys = new Set(pts.map((p) => p[1]));
      if (xs.size <= 1 || ys.size <= 1) return true;
    }
  }
  return false;
}

/**
 * Detects near-zero 2D/3D scale transforms (`scale(0)`, `scaleY(0)`, `scaleX(0)`)
 * used by collapsed CSS dropdown menus and animated drawers.
 */
export function isTransformScaleCollapsed(style: CSSStyleDeclaration): boolean {
  const tf = typeof style.transform === 'string' ? style.transform.trim().toLowerCase() : '';
  if (!tf || tf === 'none') return false;
  if (strStartsWith(tf, 'matrix(') && strEndsWith(tf, ')')) {
    const vals = tf
      .slice(7, -1)
      .split(',')
      .map((v) => Number.parseFloat(v.trim()));
    if (vals.length === 6 && vals.every(Number.isFinite)) {
      const sx = Math.hypot(vals[0], vals[1]);
      const sy = Math.hypot(vals[2], vals[3]);
      if (sx < 0.05 || sy < 0.05) return true;
    }
  } else if (strStartsWith(tf, 'matrix3d(') && strEndsWith(tf, ')')) {
    const vals = tf
      .slice(9, -1)
      .split(',')
      .map((v) => Number.parseFloat(v.trim()));
    if (vals.length === 16 && vals.every(Number.isFinite)) {
      const sx = Math.hypot(vals[0], vals[1], vals[2]);
      const sy = Math.hypot(vals[4], vals[5], vals[6]);
      if (sx < 0.05 || sy < 0.05) return true;
    }
  }
  return false;
}

/**
 * Walks composed ancestors (up to 64 hops) to detect hidden or collapsed subtrees:
 * `display: none`, `visibility: hidden/collapse`, `opacity < 0.05`, zero-area
 * `clip-path` / legacy `clip`, or collapsed `scale(0)` / `scaleY(0)` transforms.
 */
export function isAncestorCollapsedOrHidden(
  el: Element,
  getStyle: (node: Element) => CSSStyleDeclaration,
): boolean {
  let effectiveOpacity = 1;
  let cur: Element | null = el;
  let hops = 0;
  while (cur && hops < 64) {
    hops++;
    const cs = getStyle(cur);
    if (cs.display === 'none' || cs.visibility === 'hidden' || cs.visibility === 'collapse') {
      return true;
    }
    const op = Number.parseFloat(cs.opacity);
    if (Number.isFinite(op)) effectiveOpacity *= Math.max(0, Math.min(1, op));
    effectiveOpacity *= parseFilterOpacity(cs.filter);
    if (effectiveOpacity < 0.05) return true;
    if (isClipPathCollapsed(cs) || isTransformScaleCollapsed(cs)) return true;
    if (cur === cur.ownerDocument?.documentElement) break;
    cur = getComposedParentElement(cur);
  }
  return false;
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
