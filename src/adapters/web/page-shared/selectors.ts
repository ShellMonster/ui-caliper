import { isShadowRootInRealm, MAX_SHADOW_DEPTH } from './composed.js';

/** Cross-realm safe `CSS.escape` wrapper shared by DOM/coverage/standards selector builders. */
export function escapeCssId(id: string, win?: Window | null): string {
  const w = (win ?? (typeof window !== 'undefined' ? window : undefined)) as
    | (Window & { readonly CSS?: { escape?: (s: string) => string } })
    | undefined;
  if (w && typeof w.CSS !== 'undefined' && typeof w.CSS.escape === 'function') {
    return w.CSS.escape(id);
  }
  return id.replace(/([^\w-])/g, '\\$1');
}

/** Unified ephemeral framework ID normalizer shared by trigger discovery and layer state tracking. */
export function normalizeDynamicId(value: string | null): string | null {
  if (!value) return value;
  return value
    .replace(/:r[0-9a-z]+:/gi, ':r<id>:')
    .replace(/(^|[-_:#])([a-z0-9]{7,12})(?=$|[-_:.#[\]])/gi, (full, sep, token) =>
      (/[a-z]/i.test(token) && /\d/.test(token)) ||
      (token.length >= 8 && /^[a-z]+$/.test(token) && /[bcdfghjklmnpqrstvwxz]{4,}/.test(token))
        ? `${sep}<dyn-id>`
        : full,
    );
}

interface ParentSiblingIndex {
  readonly count: number;
  readonly firstChild: Element | null;
  readonly lastChild: Element | null;
  readonly sameTagIndex: WeakMap<Element, number>;
  readonly sameTagCount: Map<string, number>;
  readonly childIndex: WeakMap<Element, number>;
}

const parentSiblingIndexCache = new WeakMap<ParentNode, ParentSiblingIndex>();

function getParentSiblingIndex(parent: ParentNode, children: HTMLCollection): ParentSiblingIndex {
  const len = children.length;
  const first = len > 0 ? children[0] : null;
  const last = len > 0 ? children[len - 1] : null;
  const cached = parentSiblingIndexCache.get(parent);
  if (cached && cached.count === len && cached.firstChild === first && cached.lastChild === last) {
    return cached;
  }
  const sameTagIndex = new WeakMap<Element, number>();
  const sameTagCount = new Map<string, number>();
  const childIndex = new WeakMap<Element, number>();
  for (let i = 0; i < len; i++) {
    const child = children[i];
    childIndex.set(child, i + 1);
    const nextCount = (sameTagCount.get(child.tagName) ?? 0) + 1;
    sameTagCount.set(child.tagName, nextCount);
    sameTagIndex.set(child, nextCount);
  }
  const built: ParentSiblingIndex = {
    count: len,
    firstChild: first,
    lastChild: last,
    sameTagIndex,
    sameTagCount,
    childIndex,
  };
  parentSiblingIndexCache.set(parent, built);
  return built;
}

export function selectorPosition(
  el: Element,
  parent: ParentNode,
  selectorPrefix: string,
  tag: string,
): string {
  const children = parent.children;
  if (!children) return tag;
  const index = getParentSiblingIndex(parent, children);
  const sameTagCount = index.sameTagCount.get(el.tagName) ?? 0;
  const sameTagIndex = index.sameTagIndex.get(el) ?? 0;
  const childIndex = index.childIndex.get(el) ?? 0;
  const suffix = sameTagCount > 1 ? `:nth-of-type(${sameTagIndex})` : '';
  return `${selectorPrefix}${tag}${suffix}` || `${tag}:nth-child(${childIndex})`;
}

/**
 * Builds a zero-DOM-read (`O(N)`, zero `parent.children` getter reads) per-parent
 * `:nth-of-type(...)` lookup table from a pre-collected element list.
 * Shared by `standards/bounds.ts` so linear sibling scans never touch `parent.children`.
 */
export function createPreIndexedSelectorPosition(
  elements: readonly Element[],
): (el: Element, parent: Element, tag: string) => string {
  const perParentTagCounts = new WeakMap<Element, Map<string, number>>();
  const elementTagIndex = new WeakMap<Element, number>();
  for (const el of elements) {
    const parent = el.parentElement;
    if (!parent) continue;
    let tagCounts = perParentTagCounts.get(parent);
    if (!tagCounts) {
      tagCounts = new Map<string, number>();
      perParentTagCounts.set(parent, tagCounts);
    }
    const tag = (el.tagName || 'el').toLowerCase();
    const nextIdx = (tagCounts.get(tag) ?? 0) + 1;
    tagCounts.set(tag, nextIdx);
    elementTagIndex.set(el, nextIdx);
  }
  return (el: Element, parent: Element, tag: string): string => {
    const idx = elementTagIndex.get(el);
    const total = perParentTagCounts.get(parent)?.get(tag) ?? 1;
    const suffix = idx !== undefined && total > 1 ? `:nth-of-type(${idx})` : '';
    return `${tag}${suffix}`;
  };
}

export function buildSelector(el: Element): string {
  const buildLocalSelector = (node: Element, boundary: Document | ShadowRoot): string => {
    if (node.id) {
      const escaped = typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(node.id) : node.id;
      const matches = boundary.querySelectorAll(`#${escaped}`);
      if (matches.length === 1 && matches[0] === node) return `#${escaped}`;
    }
    const testId = node.getAttribute('data-testid');
    if (testId) {
      const escaped = testId.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
      const matches = boundary.querySelectorAll(`[data-testid="${escaped}"]`);
      if (matches.length === 1 && matches[0] === node) return `[data-testid="${escaped}"]`;
    }
    const parts: string[] = [];
    let cur: Element | null = node;
    let depth = 0;
    const ownerDoc = node.ownerDocument;
    while (cur && cur !== ownerDoc?.body && cur !== ownerDoc?.documentElement && depth < 5) {
      const tag = cur.tagName.toLowerCase();
      const parent: Element | null = cur.parentElement;
      if (!parent) {
        parts.unshift(selectorPosition(cur, boundary, '', tag));
        break;
      }
      parts.unshift(selectorPosition(cur, parent, '', tag));
      cur = parent;
      depth++;
    }
    return parts.join(' > ') || node.tagName.toLowerCase();
  };

  const segments: string[] = [];
  let cur: Element | null = el;
  let hops = 0;
  while (cur && hops <= MAX_SHADOW_DEPTH) {
    const root = cur.getRootNode();
    const isShadow = isShadowRootInRealm(root);
    const boundary: Document | ShadowRoot = isShadow ? root : (cur.ownerDocument ?? document);
    segments.unshift(buildLocalSelector(cur, boundary));
    if (isShadow && root.host && root.host.nodeType === 1) {
      cur = root.host;
      hops++;
    } else {
      break;
    }
  }
  return segments.join(' >>> ');
}

export function buildStructuralPath(el: Element, root?: Document | ShadowRoot): string {
  const parts: string[] = [];
  let current: Element | null = el;
  const ownerDoc = el.ownerDocument ?? document;
  while (current && current !== ownerDoc.documentElement) {
    const parent: Element | null = current.parentElement;
    const tag = current.tagName.toLowerCase();
    if (!parent) {
      if (root && current.parentNode === root && isShadowRootInRealm(root)) {
        const siblings = Array.from(root.children);
        const index = siblings.indexOf(current) + 1;
        parts.unshift(`:host > ${tag}:nth-child(${index})`);
      } else {
        parts.unshift(tag);
      }
      break;
    }
    const siblings = Array.from(parent.children);
    const index = siblings.indexOf(current) + 1;
    parts.unshift(`${tag}:nth-child(${index})`);
    current = parent;
  }
  if ((!root || root === ownerDoc) && parts.length > 0 && parts[0] !== 'html') {
    parts.unshift('html');
  }
  return parts.join(' > ');
}

export function safeMatches(el: Element, cssSelector: string): boolean {
  if (!cssSelector) return false;
  try {
    return el.matches(cssSelector);
  } catch {
    return false;
  }
}

export function matchesPiercedSelector(node: Element, rawSelector: string): boolean {
  if (!rawSelector.includes('>>>')) {
    return safeMatches(node, rawSelector);
  }
  const segments = rawSelector
    .split('>>>')
    .map((seg) => seg.trim().replace(/^>\s*/, '').replace(/\s*>$/, '').trim());
  const leafSelector = segments[segments.length - 1];
  if (!leafSelector || !safeMatches(node, leafSelector)) return false;
  let curRoot: Node = node.getRootNode();
  for (let i = segments.length - 2; i >= 0; i--) {
    if (!isShadowRootInRealm(curRoot)) return false;
    const host = curRoot.host;
    const seg = segments[i];
    if (seg && !safeMatches(host, seg)) return false;
    curRoot = host.getRootNode();
  }
  return true;
}
