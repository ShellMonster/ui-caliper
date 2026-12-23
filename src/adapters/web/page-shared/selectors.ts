import { MAX_SHADOW_DEPTH } from './composed.js';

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

export function selectorPosition(
  el: Element,
  parent: ParentNode,
  selectorPrefix: string,
  tag: string,
): string {
  const children = parent.children;
  if (!children) return tag;
  let sameTagIndex = 0;
  let sameTagCount = 0;
  let childIndex = 0;
  for (let i = 0; i < children.length; i++) {
    const child = children[i];
    if (child === el) childIndex = i + 1;
    if (child.tagName === el.tagName) {
      sameTagCount++;
      if (child === el) sameTagIndex = sameTagCount;
    }
  }
  const suffix = sameTagCount > 1 ? `:nth-of-type(${sameTagIndex})` : '';
  return `${selectorPrefix}${tag}${suffix}` || `${tag}:nth-child(${childIndex})`;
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
    while (cur && cur !== document.body && cur !== document.documentElement && depth < 5) {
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
    const boundary: Document | ShadowRoot = root instanceof ShadowRoot ? root : document;
    segments.unshift(buildLocalSelector(cur, boundary));
    if (root instanceof ShadowRoot && root.host instanceof Element) {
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
  while (current && current !== document.documentElement) {
    const parent: Element | null = current.parentElement;
    const tag = current.tagName.toLowerCase();
    if (!parent) {
      if (root && current.parentNode === root && root instanceof ShadowRoot) {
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
  if ((!root || root === document) && parts.length > 0 && parts[0] !== 'html') {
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
    if (!(curRoot instanceof ShadowRoot)) return false;
    const host = curRoot.host;
    const seg = segments[i];
    if (seg && !safeMatches(host, seg)) return false;
    curRoot = host.getRootNode();
  }
  return true;
}
