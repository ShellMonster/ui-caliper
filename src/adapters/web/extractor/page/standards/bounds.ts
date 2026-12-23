import type { ElementReadCache } from '../../../page-shared/rect-style.js';

export const WIRE_CAP_LIST = 64;
export const WIRE_CAP_ATOM_IDS = 32;
export const WIRE_CAP_RADIUS_SAMPLES = 256;
export const WIRE_CAP_COLOR_SAMPLES = 256;
export const WIRE_CAP_NESTED_CHAINS = 32;
export const WIRE_CAP_FORM_PAIRS = 256;
export const WIRE_MAX_STRING_LEN = 512;

export interface FastSelectorBuilder {
  (el: Element): string;
  readonly wasTruncated: () => boolean;
}

export interface ScanBudget {
  readonly maxSteps: number;
  readonly remaining: () => number;
  readonly tryConsume: () => boolean;
  readonly markTruncated: () => void;
  readonly isTruncated: () => boolean;
}

export function createScanBudget(maxSteps: number): ScanBudget {
  const cap = Math.max(1, Math.floor(maxSteps));
  let used = 0;
  let truncated = false;
  return {
    maxSteps: cap,
    remaining: () => Math.max(0, cap - used),
    tryConsume: () => {
      if (used >= cap) {
        truncated = true;
        return false;
      }
      used++;
      return true;
    },
    markTruncated: () => {
      truncated = true;
    },
    isTruncated: () => truncated,
  };
}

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
  // Bound TOTAL scanned children (including skipped tags like <template>/<script>/<style>)
  // so 1,000 <template> siblings with maxNodes=2 stops in O(maxNodes) reads and marks truncated=true.
  const maxChildScans = Math.max(2, Math.floor(maxNodes) * 2);
  let childScans = 0;
  const stack: Element[] = [root];

  while (stack.length > 0) {
    const el = stack.pop()!;
    const tag = (el.tagName || '').toUpperCase();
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

    // Subtract ALREADY-QUEUED siblings from headroom so staircase trees (N levels x N-1 siblings)
    // stay strictly O(maxNodes) instead of O(maxNodes^2) on `children[i]` reads.
    const headroom = maxNodes - nodesVisited - stack.length;
    if (headroom <= 0) {
      for (let i = 0; i < childLen; i++) {
        if (childScans >= maxChildScans) {
          truncated = true;
          break;
        }
        childScans++;
        const cTag = (children[i].tagName || '').toUpperCase();
        if (!cTag || !SKIP_WALK_TAGS.has(cTag)) {
          truncated = true;
          break;
        }
      }
      continue;
    }

    // Only collect up to `headroom` non-skipped children AND cap total scanned children (incl. skipped tags).
    const toPush: Element[] = [];
    for (let i = 0; i < childLen; i++) {
      if (childScans >= maxChildScans) {
        truncated = true;
        break;
      }
      childScans++;
      const ch = children[i];
      const cTag = (ch.tagName || '').toUpperCase();
      if (cTag && SKIP_WALK_TAGS.has(cTag)) continue;
      if (toPush.length >= headroom) {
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
 * - Avoids `O(N^2)` per-element `parent.children` sibling scans.
 * - Disambiguates duplicate `id` / `data-testid` attributes so distinct elements NEVER collide
 *   onto the same `atomId` (preventing cross-element T2->T3 over-exemption).
 * - Caps emitted strings strictly to `WIRE_MAX_STRING_LEN` (512 chars) and tracks truncation.
 */
export function createFastSelectorBuilder(elements: readonly Element[]): FastSelectorBuilder {
  const perParentTagCounts = new Map<Element, Map<string, number>>();
  const elementTagIndex = new WeakMap<Element, number>();
  const elementTagTotals = new WeakMap<Element, Map<string, number>>();
  const elementOrdinal = new WeakMap<Element, number>();
  const idCounts = new Map<string, number>();
  const testIdCounts = new Map<string, number>();
  const emittedOwner = new Map<string, Element>();
  const memo = new WeakMap<Element, string>();
  let selectorTruncated = false;
  let nextOrdinal = 1;

  // Single linear pass over visited elements to compute per-parent tag ordinals and id/testid uniqueness.
  for (const el of elements) {
    elementOrdinal.set(el, nextOrdinal++);
    if (el.id) {
      idCounts.set(el.id, (idCounts.get(el.id) ?? 0) + 1);
    }
    const testId = typeof el.getAttribute === 'function' ? el.getAttribute('data-testid') : null;
    if (testId) {
      testIdCounts.set(testId, (testIdCounts.get(testId) ?? 0) + 1);
    }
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

  const buildStructuralPath = (target: Element): string => {
    const parts: string[] = [];
    let cur: Element | null = target;
    let depth = 0;
    while (cur && depth < 5) {
      const upper = (cur.tagName || '').toUpperCase();
      if (upper === 'BODY' || upper === 'HTML') break;
      if (depth > 0 && cur.id && (idCounts.get(cur.id) ?? 0) === 1) {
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
    return parts.join(' > ') || (target.tagName || 'el').toLowerCase();
  };

  const finalizeSelector = (el: Element, raw: string): string => {
    const ord = elementOrdinal.get(el) ?? nextOrdinal++;
    let sel = raw;
    if (sel.length > WIRE_MAX_STRING_LEN) {
      selectorTruncated = true;
      const tagSuffix = `~${ord}`;
      sel = `${sel.slice(0, WIRE_MAX_STRING_LEN - tagSuffix.length)}${tagSuffix}`;
    }
    const owner = emittedOwner.get(sel);
    if (owner && owner !== el) {
      const disambig = `#${ord}`;
      if (sel.length + disambig.length > WIRE_MAX_STRING_LEN) {
        selectorTruncated = true;
        sel = `${sel.slice(0, WIRE_MAX_STRING_LEN - disambig.length)}${disambig}`;
      } else {
        sel = `${sel}${disambig}`;
      }
    }
    emittedOwner.set(sel, el);
    memo.set(el, sel);
    return sel;
  };

  const builder = ((el: Element): string => {
    const cached = memo.get(el);
    if (cached !== undefined) return cached;

    if (el.id) {
      if ((idCounts.get(el.id) ?? 0) <= 1) {
        return finalizeSelector(el, `#${escapeId(el.id)}`);
      }
      return finalizeSelector(el, `${buildStructuralPath(el)}#${escapeId(el.id)}`);
    }
    const testId = typeof el.getAttribute === 'function' ? el.getAttribute('data-testid') : null;
    if (testId && testId.length <= 256) {
      const escaped = testId.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
      if (escaped.length + 16 <= 256) {
        if ((testIdCounts.get(testId) ?? 0) <= 1) {
          return finalizeSelector(el, `[data-testid="${escaped}"]`);
        }
        return finalizeSelector(el, `${buildStructuralPath(el)}[data-testid="${escaped}"]`);
      }
    }

    return finalizeSelector(el, buildStructuralPath(el));
  }) as FastSelectorBuilder;

  Object.defineProperty(builder, 'wasTruncated', {
    value: () => selectorTruncated,
    enumerable: false,
  });

  return builder;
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
  // Prefer native `Element.prototype.closest` so deep (> 16-level) [inert] / [aria-hidden="true"]
  // ancestors are always detected without an artificial hop ceiling.
  if (typeof el.closest === 'function') {
    try {
      return el.closest('[inert], [aria-hidden="true"]') !== null;
    } catch {
      // Fallback to bounded parent walk for minimal non-DOM mocks
    }
  }
  let cur: Element | null = el;
  let hops = 0;
  while (cur && hops < 256) {
    if (typeof cur.hasAttribute === 'function') {
      if (cur.hasAttribute('inert')) return true;
      if (cur.getAttribute('aria-hidden') === 'true') return true;
    }
    cur = cur.parentElement;
    hops++;
  }
  return false;
}
