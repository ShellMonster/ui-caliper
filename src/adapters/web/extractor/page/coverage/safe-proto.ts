import type { BoxRect } from '../../../../../core/types/bounds.js';
import {
  computeOverflowClipBounds,
  establishesFixedContainingBlock,
} from '../../../page-shared/clip.js';
import {
  getComposedParentElement,
  isHtmlElementInRealm,
  isShadowRootInRealm,
  MAX_SHADOW_DEPTH,
} from '../../../page-shared/composed.js';
import { hasVisualChrome } from '../../../page-shared/paint.js';
import type { ElementReadCache } from '../../../page-shared/rect-style.js';
import { escapeCssId, selectorPosition } from '../../../page-shared/selectors.js';
import {
  getEffectiveOpacity,
  isAncestorCollapsedOrHidden,
  isClipPathCollapsed,
  isDisabledOrInert,
  parseFilterOpacity,
} from '../../../page-shared/state.js';
import {
  MAX_ACTION_WITNESSES,
  MAX_BREAK_WITNESSES,
  MAX_BUTTON_CORNERS,
  MAX_COVER_RAYS,
  MAX_COVER_WITNESSES,
  MAX_COVERAGE_DOM_NODES,
  MAX_PIN_WITNESSES,
  MAX_PLOT_WITNESSES,
  MAX_RECALL_FACTS,
  MAX_TOKEN_RANGE_PROBES,
  MAX_VISIBLE_FRAMES,
  MAX_WIRE_BREAK_LEN,
  MAX_WIRE_STRING_LEN,
} from '../../wire/limits.js';

/**
 * Prototype-pollution-safe and cross-realm-safe primitives for browser page coverage collectors.
 * Broken third-party polyfills (e.g. Plone `String.prototype.startsWith` on tu-dresden.de)
 * and cross-realm `<iframe>` elements must never crash or fail `instanceof` checks.
 */

export {
  MAX_ACTION_WITNESSES as MAX_ACTION_WITNESSES_GLOBAL,
  MAX_BREAK_WITNESSES as MAX_TOKEN_WITNESSES_GLOBAL,
  MAX_BUTTON_CORNERS as MAX_BUTTON_CORNERS_GLOBAL,
  MAX_COVER_RAYS as MAX_COVER_RAYS_GLOBAL,
  MAX_COVER_WITNESSES as MAX_COVER_CANDIDATES_GLOBAL,
  MAX_COVERAGE_DOM_NODES,
  MAX_PIN_WITNESSES as MAX_PIN_WITNESSES_GLOBAL,
  MAX_PLOT_WITNESSES as MAX_PLOT_WITNESSES_GLOBAL,
  MAX_RECALL_FACTS as MAX_RECALL_FACTS_GLOBAL,
  MAX_TOKEN_RANGE_PROBES as MAX_TOKEN_RANGE_PROBES_GLOBAL,
  MAX_VISIBLE_FRAMES as MAX_VISIBLE_FRAMES_GLOBAL,
  MAX_WIRE_BREAK_LEN,
  MAX_WIRE_STRING_LEN,
};
const MAX_SHORTCUT_ID_LEN = 256;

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

export interface ScopeDomIndex {
  readonly elements: readonly Element[];
  readonly textNodes: readonly Text[];
  readonly iframes: readonly HTMLIFrameElement[];
  readonly surfaces: readonly Element[];
  readonly tables: readonly Element[];
  readonly nodesVisited: number;
  readonly truncated: boolean;
}

export interface SharedCoverageBudget {
  domNodesVisited: number;
  coverCandidates: number;
  coverRays: number;
  actionCount: number;
  plotCount: number;
  tokenCount: number;
  tokenRangeProbes: number;
  pinCount: number;
  buttonCornerCount: number;
  recallCount: number;
  framesVisited: number;
  witnessSeq: number;
  recallSeq: number;
  stringTruncated: boolean;
  nextWitnessId(prefix: string): string;
  nextRecallId(): string;
}

export function createSharedCoverageBudget(): SharedCoverageBudget {
  const state: SharedCoverageBudget = {
    domNodesVisited: 0,
    coverCandidates: 0,
    coverRays: 0,
    actionCount: 0,
    plotCount: 0,
    tokenCount: 0,
    tokenRangeProbes: 0,
    pinCount: 0,
    buttonCornerCount: 0,
    recallCount: 0,
    framesVisited: 0,
    witnessSeq: 0,
    recallSeq: 0,
    stringTruncated: false,
    nextWitnessId(prefix: string): string {
      state.witnessSeq++;
      return `${prefix}-${state.witnessSeq}`;
    },
    nextRecallId(): string {
      state.recallSeq++;
      return `R-${state.recallSeq}`;
    },
  };
  return state;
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

export {
  getComposedParentElement as getComposedParentInRealm,
  getEffectiveOpacity,
  hasVisualChrome as hasVisualChromeInRealm,
  isAncestorCollapsedOrHidden,
  isClipPathCollapsed,
  isDisabledOrInert as isDisabledOrInertInRealm,
  isHtmlElementInRealm,
  isShadowRootInRealm,
  parseFilterOpacity,
};

export function intersectBoxRectsInRealm(a: BoxRect, b: BoxRect): BoxRect | null {
  const left = Math.max(a.left, b.left);
  const top = Math.max(a.top, b.top);
  const right = Math.min(a.right, b.right);
  const bottom = Math.min(a.bottom, b.bottom);
  if (right - left <= 0.25 || bottom - top <= 0.25) return null;
  const width = safeRound2(right - left);
  const height = safeRound2(bottom - top);
  return {
    left: safeRound2(left),
    top: safeRound2(top),
    right: safeRound2(right),
    bottom: safeRound2(bottom),
    width,
    height,
    midX: safeRound2(left + width / 2),
    midY: safeRound2(top + height / 2),
  };
}

/**
 * Realm-safe effective clipping rectangle intersecting the viewport and all ancestor
 * `overflow: auto|scroll|hidden|clip` containers along the containing-block chain.
 */
export function getEffectiveClipRectInRealm(
  el: Element,
  vw: number,
  vh: number,
  cache: ElementReadCache,
): BoxRect {
  let left = 0;
  let top = 0;
  let right = vw;
  let bottom = vh;
  const doc = el.ownerDocument;
  const docEl = doc?.documentElement;
  const rootDocStyle = docEl ? cache.getStyle(docEl) : undefined;
  const bodyOverflowPropagatesToViewport =
    rootDocStyle !== undefined &&
    rootDocStyle.overflowX === 'visible' &&
    rootDocStyle.overflowY === 'visible';

  const nextClipAncestor = (node: Element): Element | null => {
    const cs = cache.getStyle(node);
    const pos = cs.position;
    if (pos !== 'fixed' && pos !== 'absolute') {
      return getComposedParentElement(node);
    }
    let anc = getComposedParentElement(node);
    let innerHops = 0;
    while (anc && anc !== docEl && innerHops < 64) {
      innerHops++;
      const as = cache.getStyle(anc);
      if (pos === 'fixed') {
        if (establishesFixedContainingBlock(as)) return anc;
      } else if (as.position !== 'static' || establishesFixedContainingBlock(as)) {
        return anc;
      }
      anc = getComposedParentElement(anc);
    }
    return null;
  };

  let cur: Element | null = nextClipAncestor(el);
  let hops = 0;
  while (cur && cur !== docEl && hops < 64) {
    hops++;
    if (cur === doc?.body && bodyOverflowPropagatesToViewport) {
      cur = nextClipAncestor(cur);
      continue;
    }

    const ns = cache.getStyle(cur);
    const clipsX = /(auto|scroll|hidden|clip)/.test(ns.overflowX);
    const clipsY = /(auto|scroll|hidden|clip)/.test(ns.overflowY);
    if ((clipsX || clipsY) && ns.display !== 'contents' && ns.display !== 'inline') {
      const cr = cache.getRect(cur);
      if (isHtmlElementInRealm(cur)) {
        const bounds = computeOverflowClipBounds(cur, ns, cr, false);
        if (bounds.clipsX) {
          left = Math.max(left, bounds.clipLeft);
          right = Math.min(right, bounds.clipRight);
        }
        if (bounds.clipsY) {
          top = Math.max(top, bounds.clipTop);
          bottom = Math.min(bottom, bounds.clipBottom);
        }
      } else {
        if (clipsX) {
          left = Math.max(left, cr.left);
          right = Math.min(right, cr.right);
        }
        if (clipsY) {
          top = Math.max(top, cr.top);
          bottom = Math.min(bottom, cr.bottom);
        }
      }
    }
    cur = nextClipAncestor(cur);
  }
  const width = safeRound2(Math.max(0, right - left));
  const height = safeRound2(Math.max(0, bottom - top));
  return {
    left: safeRound2(left),
    top: safeRound2(top),
    right: safeRound2(Math.max(left, right)),
    bottom: safeRound2(Math.max(top, bottom)),
    width,
    height,
    midX: safeRound2(left + width / 2),
    midY: safeRound2(top + height / 2),
  };
}

/**
 * Single bounded read-only DOM walk per scope producing a shared `ScopeDomIndex`
 * consumed by all coverage collectors (paint, action, chart, token, sticky, frames, recall).
 * Traverses open shadow roots up to `MAX_SHADOW_DEPTH` and guarantees `truncated === true`
 * whenever unvisited nodes remain beyond `budget`.
 */
export function buildScopeDomIndex(
  root: Element,
  doc: Document,
  budget: SharedCoverageBudget,
  maxTotalNodes: number = MAX_COVERAGE_DOM_NODES,
): ScopeDomIndex {
  const elements: Element[] = [];
  const textNodes: Text[] = [];
  const iframes: HTMLIFrameElement[] = [];
  const surfaces: Element[] = [];
  const tables: Element[] = [];
  let nodesVisited = 0;
  let truncated = false;
  const visitedRoots = new WeakSet<Node>();

  const walkScope = (scopeNode: Node, shadowDepth: number): void => {
    if (visitedRoots.has(scopeNode)) return;
    visitedRoots.add(scopeNode);
    const walker = doc.createTreeWalker(scopeNode, 5 /* SHOW_ELEMENT | SHOW_TEXT */);
    let node = walker.nextNode();
    while (node) {
      if (budget.domNodesVisited >= maxTotalNodes) {
        truncated = true;
        break;
      }
      budget.domNodesVisited++;
      nodesVisited++;

      if (node.nodeType === 1) {
        const el = node as Element;
        const tag = el.tagName;
        if (tag !== 'SCRIPT' && tag !== 'STYLE' && tag !== 'NOSCRIPT') {
          elements.push(el);
          if (tag === 'IFRAME') {
            iframes.push(el as HTMLIFrameElement);
          } else if (tag === 'CANVAS' || tag === 'svg' || tag === 'SVG') {
            surfaces.push(el);
          } else if (tag === 'TABLE') {
            tables.push(el);
          } else {
            const role = safeLower(el.getAttribute('role'));
            if (role === 'table' || role === 'grid' || role === 'treegrid') {
              tables.push(el);
            }
          }
          if (shadowDepth < MAX_SHADOW_DEPTH && el.shadowRoot) {
            walkScope(el.shadowRoot, shadowDepth + 1);
            if (truncated) break;
          }
        }
      } else if (node.nodeType === 3) {
        const txt = node as Text;
        if (txt.nodeValue && txt.nodeValue.length >= 4) {
          textNodes.push(txt);
        }
      }
      node = walker.nextNode();
    }
  };

  if (root.shadowRoot) {
    walkScope(root.shadowRoot, 1);
  }
  if (!truncated) {
    walkScope(root, 0);
  }

  return { elements, textNodes, iframes, surfaces, tables, nodesVisited, truncated };
}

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

export function clampWireString(
  str: string,
  budget?: SharedCoverageBudget,
  maxLen: number = MAX_WIRE_STRING_LEN,
): string {
  if (str.length <= maxLen) return str;
  if (budget) budget.stringTruncated = true;
  return str.slice(0, maxLen);
}

export function buildRealmSelector(el: Element, budget?: SharedCoverageBudget): string {
  const doc = el.ownerDocument ?? document;
  const win = doc.defaultView ?? window;

  const buildLocal = (node: Element, boundary: Document | ShadowRoot): string => {
    if (node.id) {
      if (node.id.length > MAX_SHORTCUT_ID_LEN) {
        if (budget && node.id.length > MAX_WIRE_STRING_LEN - 1) {
          budget.stringTruncated = true;
        }
      } else {
        const esc = escapeCssId(node.id, win);
        if (esc.length + 1 <= MAX_SHORTCUT_ID_LEN) {
          try {
            const m = boundary.querySelectorAll(`#${esc}`);
            if (m.length === 1 && m[0] === node) return `#${esc}`;
          } catch {
            // fallback
          }
        } else if (budget && esc.length + 1 > MAX_WIRE_STRING_LEN) {
          budget.stringTruncated = true;
        }
      }
    }
    const testId = node.getAttribute('data-testid');
    if (testId) {
      if (testId.length > MAX_SHORTCUT_ID_LEN) {
        if (budget && testId.length > MAX_WIRE_STRING_LEN - 16) {
          budget.stringTruncated = true;
        }
      } else {
        const esc = testId.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
        if (esc.length + 16 <= MAX_SHORTCUT_ID_LEN) {
          try {
            const m = boundary.querySelectorAll(`[data-testid="${esc}"]`);
            if (m.length === 1 && m[0] === node) return `[data-testid="${esc}"]`;
          } catch {
            // fallback
          }
        }
      }
    }
    const parts: string[] = [];
    let cur: Element | null = node;
    let depth = 0;
    while (cur && cur !== doc.body && cur !== doc.documentElement && depth < 5) {
      const parent: Element | null = cur.parentElement;
      const tag = safeLower(cur.tagName);
      if (!parent) {
        parts.unshift(selectorPosition(cur, boundary, '', tag));
        break;
      }
      parts.unshift(selectorPosition(cur, parent, '', tag));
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
    const isShadow = isShadowRootInRealm(root);
    const boundary: Document | ShadowRoot = isShadow ? root : (cur.ownerDocument ?? doc);
    segments.unshift(buildLocal(cur, boundary));
    if (isShadow && root.host) {
      cur = root.host;
      hops++;
    } else {
      break;
    }
  }
  return clampWireString(segments.join(' >>> '), budget, MAX_WIRE_STRING_LEN);
}
