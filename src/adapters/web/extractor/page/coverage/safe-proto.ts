/**
 * Prototype-pollution-safe primitives for browser page coverage collectors.
 * Broken third-party polyfills (e.g. Plone `String.prototype.startsWith` on tu-dresden.de)
 * must never crash extraction. Avoid `String.prototype.startsWith/endsWith/includes` here.
 */

export interface FourCornerRadii {
  readonly tl: number;
  readonly tr: number;
  readonly br: number;
  readonly bl: number;
}

export interface CornerAxisPair {
  readonly rx: number;
  readonly ry: number;
}

export function safeStartsWith(str: string, prefix: string): boolean {
  if (typeof str !== 'string' || typeof prefix !== 'string') return false;
  if (prefix.length > str.length) return false;
  return str.slice(0, prefix.length) === prefix;
}

export function safeEndsWith(str: string, suffix: string): boolean {
  if (typeof str !== 'string' || typeof suffix !== 'string') return false;
  if (suffix.length > str.length) return false;
  if (suffix.length === 0) return true;
  return str.slice(str.length - suffix.length) === suffix;
}

export function safeIncludes(str: string, needle: string): boolean {
  if (typeof str !== 'string' || typeof needle !== 'string') return false;
  return str.indexOf(needle) !== -1;
}

export function safeLower(str: unknown): string {
  return typeof str === 'string' ? str.toLowerCase() : '';
}

export function safeTrim(str: unknown): string {
  return typeof str === 'string' ? str.trim() : '';
}

export function safeHasOwn(obj: unknown, key: string): boolean {
  if (!obj || typeof obj !== 'object') return false;
  return Object.prototype.hasOwnProperty.call(obj, key);
}

export function safeRound2(n: number): number {
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : 0;
}

export function parseCssPx(value: string | null | undefined): number {
  if (typeof value !== 'string' || value.length === 0) return 0;
  const trimmed = safeTrim(value);
  if (!safeEndsWith(trimmed, 'px')) return 0;
  const num = Number.parseFloat(trimmed.slice(0, -2));
  return Number.isFinite(num) && num >= 0 ? num : 0;
}

/**
 * Parses a single CSS corner radius longhand (e.g. `"6px"`, `"50%"`, `"8px 4px"`)
 * into `[rx, ry]` in CSS pixels using element border-box width/height.
 * Returns `null` for unresolvable expressions (`calc(...)`, etc.) rather than guessing 0.
 */
export function parseCornerRadiusPair(
  raw: string | null | undefined,
  boxWidth: number,
  boxHeight: number,
): CornerAxisPair | null {
  if (typeof raw !== 'string') return null;
  const trimmed = safeTrim(raw);
  if (trimmed.length === 0) return { rx: 0, ry: 0 };
  if (safeIncludes(trimmed, 'calc(') || safeIncludes(trimmed, 'var(')) return null;

  const parts = trimmed.split(/\s+/);
  if (parts.length === 0 || parts.length > 2) return null;

  const parseToken = (token: string, refDim: number): number | null => {
    if (token === '0') return 0;
    if (safeEndsWith(token, 'px')) {
      const n = Number.parseFloat(token.slice(0, -2));
      return Number.isFinite(n) && n >= 0 ? n : null;
    }
    if (safeEndsWith(token, '%')) {
      const pct = Number.parseFloat(token.slice(0, -1));
      if (!Number.isFinite(pct) || pct < 0 || !Number.isFinite(refDim) || refDim < 0) return null;
      return (pct / 100) * refDim;
    }
    return null;
  };

  const rx = parseToken(parts[0], boxWidth);
  const ry = parseToken(parts.length === 2 ? parts[1] : parts[0], boxHeight);
  if (rx === null || ry === null) return null;
  return { rx, ry };
}

/**
 * Extracts and normalizes all four physical corner radii per CSS Backgrounds 3 §4.5
 * corner-overlap scaling: `f = min(1, W/(TLx+TRx), W/(BLx+BRx), H/(TLy+BLy), H/(TRy+BRy))`.
 * Returns `null` if any corner cannot be deterministically resolved.
 */
export function extractFourCornerRadii(
  style: CSSStyleDeclaration,
  boxWidth: number,
  boxHeight: number,
): FourCornerRadii | null {
  if (!Number.isFinite(boxWidth) || !Number.isFinite(boxHeight) || boxWidth <= 0 || boxHeight <= 0) {
    return null;
  }
  const tl = parseCornerRadiusPair(style.borderTopLeftRadius, boxWidth, boxHeight);
  const tr = parseCornerRadiusPair(style.borderTopRightRadius, boxWidth, boxHeight);
  const br = parseCornerRadiusPair(style.borderBottomRightRadius, boxWidth, boxHeight);
  const bl = parseCornerRadiusPair(style.borderBottomLeftRadius, boxWidth, boxHeight);
  if (!tl || !tr || !br || !bl) return null;

  let factor = 1;
  const topSum = tl.rx + tr.rx;
  const bottomSum = bl.rx + br.rx;
  const leftSum = tl.ry + bl.ry;
  const rightSum = tr.ry + br.ry;
  if (topSum > 0) factor = Math.min(factor, boxWidth / topSum);
  if (bottomSum > 0) factor = Math.min(factor, boxWidth / bottomSum);
  if (leftSum > 0) factor = Math.min(factor, boxHeight / leftSum);
  if (rightSum > 0) factor = Math.min(factor, boxHeight / rightSum);
  if (!Number.isFinite(factor) || factor <= 0) factor = 0;

  return {
    tl: safeRound2(Math.min(tl.rx * factor, tl.ry * factor)),
    tr: safeRound2(Math.min(tr.rx * factor, tr.ry * factor)),
    br: safeRound2(Math.min(br.rx * factor, br.ry * factor)),
    bl: safeRound2(Math.min(bl.rx * factor, bl.ry * factor)),
  };
}

/**
 * Realm-aware CSS selector builder that always queries `el.ownerDocument` (supporting
 * same-origin `<iframe>` documents and open `ShadowRoot`s) without relying on broken
 * `String.prototype` polyfills.
 */
export function buildRealmSelector(el: Element): string {
  const doc = el.ownerDocument ?? document;
  const win = doc.defaultView ?? window;
  const cssEscape =
    win && typeof win.CSS !== 'undefined' && typeof win.CSS.escape === 'function'
      ? (s: string) => win.CSS.escape(s)
      : (s: string) => s.replace(/([^\w-])/g, '\\$1');

  const localPos = (node: Element, parent: ParentNode): string => {
    const tag = safeLower(node.tagName);
    const children = parent.children;
    if (!children) return tag;
    let same = 0;
    let idx = 0;
    for (let i = 0; i < children.length; i++) {
      if (children[i].tagName === node.tagName) {
        same++;
        if (children[i] === node) idx = same;
      }
    }
    return same > 1 ? `${tag}:nth-of-type(${idx})` : tag;
  };

  const buildLocal = (node: Element, boundary: Document | ShadowRoot): string => {
    if (node.id) {
      const esc = cssEscape(node.id);
      try {
        const m = boundary.querySelectorAll(`#${esc}`);
        if (m.length === 1 && m[0] === node) return `#${esc}`;
      } catch {
        // fallback to path
      }
    }
    const testId = node.getAttribute('data-testid');
    if (testId) {
      const esc = testId.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
      try {
        const m = boundary.querySelectorAll(`[data-testid="${esc}"]`);
        if (m.length === 1 && m[0] === node) return `[data-testid="${esc}"]`;
      } catch {
        // fallback
      }
    }
    const parts: string[] = [];
    let cur: Element | null = node;
    let depth = 0;
    while (cur && cur !== doc.body && cur !== doc.documentElement && depth < 5) {
      const parent: Element | null = cur.parentElement;
      if (!parent) {
        parts.unshift(localPos(cur, boundary));
        break;
      }
      parts.unshift(localPos(cur, parent));
      cur = parent;
      depth++;
    }
    return parts.join(' > ') || safeLower(node.tagName);
  };

  const segments: string[] = [];
  let cur: Element | null = el;
  let hops = 0;
  while (cur && hops <= 6) {
    const root = cur.getRootNode();
    const isShadow = typeof ShadowRoot !== 'undefined' && root instanceof ShadowRoot;
    const boundary: Document | ShadowRoot = isShadow ? (root as ShadowRoot) : (cur.ownerDocument ?? doc);
    segments.unshift(buildLocal(cur, boundary));
    if (isShadow && (root as ShadowRoot).host) {
      cur = (root as ShadowRoot).host;
      hops++;
    } else {
      break;
    }
  }
  return segments.join(' >>> ');
}
