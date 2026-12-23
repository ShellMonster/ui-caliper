import type { ElementReadCache } from '../../../page-shared/rect-style.js';

export const WIRE_CAP_LIST = 64;
export const WIRE_CAP_ATOM_IDS = 32;
export const WIRE_CAP_RADIUS_SAMPLES = 256;
export const WIRE_CAP_COLOR_SAMPLES = 256;
export const WIRE_CAP_NESTED_CHAINS = 32;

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
 * Null-prototype VM safe read cache: never throws ReferenceError when global `window` is absent,
 * and enforces a strict budget on fresh `getBoundingClientRect()` calls.
 */
export function createSafeElementReadCache(
  root: Element | null,
  maxRectReads = Number.POSITIVE_INFINITY,
): ElementReadCache & { readonly getRectReadCount: () => number; readonly isBudgetExceeded: () => boolean } {
  const win = getSafeWindow(root);
  const rectCache = new WeakMap<Element, DOMRect>();
  const styleCache = new WeakMap<Element, CSSStyleDeclaration>();
  const beforeCache = new WeakMap<Element, CSSStyleDeclaration>();
  const afterCache = new WeakMap<Element, CSSStyleDeclaration>();
  let rectReads = 0;
  let budgetExceeded = false;

  const getRect = (el: Element): DOMRect => {
    let r = rectCache.get(el);
    if (!r) {
      if (rectReads >= maxRectReads) {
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
    isBudgetExceeded: () => budgetExceeded,
  };
}

/**
 * Single bounded preorder DOM traversal starting AT `root` itself (so `rootSelector`
 * matching a drawer/modal/form directly is ALWAYS included!).
 * Stops immediately once `maxNodes` elements have been visited and sets `truncated = true`.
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
    if (children && children.length > 0) {
      for (let i = children.length - 1; i >= 0; i--) {
        stack.push(children[i]);
      }
    }
  }

  return { elements, nodesVisited, truncated };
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
