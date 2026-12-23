import type { ElementReadCache } from '../../../page-shared/rect-style.js';

export const WIRE_CAP_LIST = 64;
export const WIRE_CAP_ATOM_IDS = 32;
export const WIRE_CAP_RADIUS_SAMPLES = 256;
export const WIRE_CAP_COLOR_SAMPLES = 256;
export const WIRE_CAP_NESTED_CHAINS = 32;
export const WIRE_CAP_FORM_PAIRS = 256;

const SKIP_WALK_TAGS: ReadonlySet<string> = new Set([
  'SCRIPT',
  'STYLE',
  'NOSCRIPT',
  'TEMPLATE',
  'HEAD',
  'META',
  'LINK',
]);

export interface BoundedTreeSnapshot {
  readonly elements: readonly Element[];
  readonly nodesVisited: number;
  readonly truncated: boolean;
}

const ZERO_RECT = {
  left: 0,
  top: 0,
  right: 0,
  bottom: 0,
  width: 0,
  height: 0,
  x: 0,
  y: 0,
  toJSON() {
    return this;
  },
} as DOMRect;

export function getSafeWindow(root: Element | null): Window | undefined {
  const fromDoc = root?.ownerDocument?.defaultView;
  if (fromDoc) return fromDoc;
  if (typeof globalThis !== 'undefined') {
    const candidate = (globalThis as unknown as { window?: Window }).window;
    if (candidate) return candidate;
  }
  return undefined;
}

export function getSafeDocument(root: Element | null): Document | undefined {
  if (root?.ownerDocument) return root.ownerDocument;
  if (typeof globalThis !== 'undefined') {
    const candidate = (globalThis as unknown as { document?: Document }).document;
    if (candidate) return candidate;
  }
  return undefined;
}

export function getViewportSize(root: Element | null): { readonly vw: number; readonly vh: number } {
  const win = getSafeWindow(root);
  const vw = win && Number.isFinite(win.innerWidth) && win.innerWidth > 0 ? win.innerWidth : 1280;
  const vh = win && Number.isFinite(win.innerHeight) && win.innerHeight > 0 ? win.innerHeight : 800;
  return { vw, vh };
}

/**
 * Null-prototype VM safe read cache enforcing strict caps on BOTH `getBoundingClientRect()`
 * and `getComputedStyle()` calls.
 */
export function createSafeElementReadCache(
  root: Element | null,
  maxNodesBudget = Number.POSITIVE_INFINITY,
): ElementReadCache & {
  readonly getRectReadCount: () => number;
  readonly getStyleReadCount: () => number;
  readonly isBudgetExceeded: () => boolean;
} {
  const win = getSafeWindow(root);
  const rectCache = new WeakMap<Element, DOMRect>();
  const styleCache = new WeakMap<Element, CSSStyleDeclaration>();
  const beforeCache = new WeakMap<Element, CSSStyleDeclaration>();
  const afterCache = new WeakMap<Element, CSSStyleDeclaration>();
  let rectReads = 0;
  let styleReads = 0;
  let budgetExceeded = false;

  const getRect = (el: Element): DOMRect => {
    let r = rectCache.get(el);
    if (!r) {
      if (rectReads >= maxNodesBudget) {
        budgetExceeded = true;
        return ZERO_RECT;
      }
      rectReads++;
      r = typeof el.getBoundingClientRect === 'function' ? el.getBoundingClientRect() : ZERO_RECT;
      rectCache.set(el, r);
    }
    return r;
  };

  const getStyle = (el: Element, pseudo?: '::before' | '::after'): CSSStyleDeclaration => {
    const cache =
      pseudo === '::before' ? beforeCache : pseudo === '::after' ? afterCache : styleCache;
    let style = cache.get(el);
    if (!style) {
      if (styleReads >= maxNodesBudget) {
        budgetExceeded = true;
        return {} as CSSStyleDeclaration;
      }
      styleReads++;
      style =
        win && typeof win.getComputedStyle === 'function'
          ? win.getComputedStyle(el, pseudo)
          : ({} as CSSStyleDeclaration);
      cache.set(el, style);
    }
    return style;
  };

  return {
    getRect,
    getStyle,
    getRectReadCount: () => rectReads,
    getStyleReadCount: () => styleReads,
    isBudgetExceeded: () => budgetExceeded,
  };
}

/**
 * Single bounded preorder DOM traversal starting AT `root` itself.
 * Strictly bounds BOTH visited nodes AND queued children to the remaining budget so
 * `maxNodes=1` over 300 children pushes ZERO children and immediately marks `truncated=true`.
 */
export function collectBoundedTree(root: Element | null, maxNodes: number): BoundedTreeSnapshot {
  if (!root || typeof (root as Element).children === 'undefined') {
    return { elements: [], nodesVisited: 0, truncated: false };
  }

  const elements: Element[] = [];
  let nodesVisited = 0;
  let truncated = false;
  const stack: Element[] = [root];

  while (stack.length > 0) {
    const el = stack.pop()!;
    const tag = el.tagName;
    if (tag && SKIP_WALK_TAGS.has(tag)) continue;

    if (nodesVisited >= maxNodes) {
      truncated = true;
      break;
    }
    nodesVisited++;
    elements.push(el);

    const children = el.children;
    const childLen = children ? children.length : 0;
    if (childLen === 0) continue;

    const remaining = maxNodes - nodesVisited;
    if (remaining <= 0) {
      // At least one unvisited child exists beyond maxNodes -> mark truncated without queuing!
      for (let i = 0; i < childLen; i++) {
        const cTag = children[i].tagName;
        if (!cTag || !SKIP_WALK_TAGS.has(cTag)) {
          truncated = true;
          break;
        }
      }
      continue;
    }

    // Only collect up to `remaining` non-skipped children to keep queue strictly bounded by `maxNodes`.
    const toPush: Element[] = [];
    for (let i = 0; i < childLen; i++) {
      const ch = children[i];
      const cTag = ch.tagName;
      if (cTag && SKIP_WALK_TAGS.has(cTag)) continue;
      if (toPush.length >= remaining) {
        truncated = true;
        break;
      }
      toPush.push(ch);
    }
    for (let i = toPush.length - 1; i >= 0; i--) {
      stack.push(toPush[i]);
    }
  }

  if (stack.length > 0) {
    truncated = true;
  }

  return { elements, nodesVisited, truncated };
}

/**
 * O(N) pre-indexed selector builder over a bounded element list.
 * Avoids `O(N^2)` per-element `parent.children` sibling scans on pages with hundreds of
 * ID-less sibling controls/buttons (e.g. 400 sibling buttons -> O(N) total reads).
 */
export function createFastSelectorBuilder(
  elements: readonly Element[],
): (el: Element) => string {
  const perParentTagCounts = new Map<Element, Map<string, number>>();
  const elementTagIndex = new WeakMap<Element, number>();
  const elementTagTotals = new WeakMap<Element, Map<string, number>>();
  const memo = new WeakMap<Element, string>();

  // Single linear pass over visited elements to compute per-parent tag ordinals in O(1) each.
  for (const el of elements) {
    const parent = el.parentElement;
    if (!parent) continue;
    let tagCounts = perParentTagCounts.get(parent);
    if (!tagCounts) {
      tagCounts = new Map<string, number>();
      perParentTagCounts.set(parent, tagCounts);
      elementTagTotals.set(parent, tagCounts);
    }
    const tag = (el.tagName || 'el').toLowerCase();
    const nextIdx = (tagCounts.get(tag) ?? 0) + 1;
    tagCounts.set(tag, nextIdx);
    elementTagIndex.set(el, nextIdx);
  }

  const escapeId = (id: string): string =>
    typeof CSS !== 'undefined' && typeof CSS.escape === 'function' ? CSS.escape(id) : id;

  return (el: Element): string => {
    const cached = memo.get(el);
    if (cached !== undefined) return cached;

    if (el.id) {
      const sel = `#${escapeId(el.id)}`;
      memo.set(el, sel);
      return sel;
    }
    const testId = typeof el.getAttribute === 'function' ? el.getAttribute('data-testid') : null;
    if (testId) {
      const escaped = testId.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
      const sel = `[data-testid="${escaped}"]`;
      memo.set(el, sel);
      return sel;
    }

    const parts: string[] = [];
    let cur: Element | null = el;
    let depth = 0;
    while (cur && cur.tagName !== 'BODY' && cur.tagName !== 'HTML' && depth < 5) {
      if (depth > 0 && cur.id) {
        parts.unshift(`#${escapeId(cur.id)}`);
        break;
      }
      const tag = (cur.tagName || 'el').toLowerCase();
      const parent: Element | null = cur.parentElement;
      if (!parent) {
        parts.unshift(tag);
        break;
      }
      const idx = elementTagIndex.get(cur);
      const totals = elementTagTotals.get(parent);
      const total = totals?.get(tag) ?? 1;
      const suffix = idx !== undefined && total > 1 ? `:nth-of-type(${idx})` : '';
      parts.unshift(`${tag}${suffix}`);
      cur = parent;
      depth++;
    }

    const result = parts.join(' > ') || (el.tagName || 'el').toLowerCase();
    memo.set(el, result);
    return result;
  };
}

export function safeElementMatches(el: Element, selector: string): boolean {
  if (typeof el.matches !== 'function') return false;
  try {
    return el.matches(selector);
  } catch {
    return false;
  }
}

export function isElementInViewport(rect: DOMRect, vw: number, vh: number, minRatio = 0.5): boolean {
  if (rect.width <= 1 || rect.height <= 1) return false;
  const ix0 = Math.max(0, rect.left);
  const iy0 = Math.max(0, rect.top);
  const ix1 = Math.min(vw, rect.right);
  const iy1 = Math.min(vh, rect.bottom);
  if (ix1 <= ix0 || iy1 <= iy0) return false;
  const interArea = (ix1 - ix0) * (iy1 - iy0);
  const fullArea = rect.width * rect.height;
  return fullArea > 0 && interArea / fullArea >= minRatio;
}

export function isInertOrAriaHidden(el: Element): boolean {
  let cur: Element | null = el;
  let hops = 0;
  while (cur && hops < 16) {
    if (typeof cur.hasAttribute === 'function') {
      if (cur.hasAttribute('inert')) return true;
      if (cur.getAttribute('aria-hidden') === 'true') return true;
    }
    cur = cur.parentElement;
    hops++;
  }
  return false;
}
