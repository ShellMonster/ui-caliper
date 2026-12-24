import type { BoxRect } from '../../../../../core/types/bounds.js';
import { parseCssRgba } from '../../../page-shared/paint.js';
import type { ElementReadCache } from '../../../page-shared/rect-style.js';

/**
 * Prototype-pollution-safe and cross-realm-safe primitives for browser page coverage collectors.
 * Broken third-party polyfills (e.g. Plone `String.prototype.startsWith` on tu-dresden.de)
 * and cross-realm `<iframe>` elements must never crash or fail `instanceof` checks.
 */

export const MAX_COVERAGE_DOM_NODES = 4000;
export const MAX_COVER_CANDIDATES_GLOBAL = 64;
export const MAX_COVER_RAYS_GLOBAL = 320;
export const MAX_ACTION_WITNESSES_GLOBAL = 48;
export const MAX_PLOT_WITNESSES_GLOBAL = 8;
export const MAX_TOKEN_WITNESSES_GLOBAL = 128;
export const MAX_TOKEN_RANGE_PROBES_GLOBAL = 512;
export const MAX_PIN_WITNESSES_GLOBAL = 32;
export const MAX_BUTTON_CORNERS_GLOBAL = 128;
export const MAX_RECALL_FACTS_GLOBAL = 128;
export const MAX_VISIBLE_FRAMES_GLOBAL = 4;
export const MAX_WIRE_STRING_LEN = 2048;
export const MAX_WIRE_BREAK_LEN = 128;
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

export function isHtmlElementInRealm(node: Node | null | undefined): node is HTMLElement {
  if (!node || node.nodeType !== 1) return false;
  const win = node.ownerDocument?.defaultView;
  if (win && typeof (win as Window & { HTMLElement?: unknown }).HTMLElement === 'function') {
    return node instanceof (win as Window & { HTMLElement: typeof HTMLElement }).HTMLElement;
  }
  return typeof (node as HTMLElement).offsetWidth === 'number';
}

export function isShadowRootInRealm(node: Node | null | undefined): node is ShadowRoot {
  return Boolean(node && node.nodeType === 11 && 'host' in node);
}

export function getComposedParentInRealm(el: Element): Element | null {
  const assignedSlot = (el as HTMLElement & { assignedSlot?: Element | null }).assignedSlot;
  if (assignedSlot && assignedSlot.nodeType === 1) return assignedSlot;
  if (el.parentElement) return el.parentElement;
  const root = el.getRootNode();
  if (isShadowRootInRealm(root) && root.host && root.host.nodeType === 1) {
    return root.host;
  }
  return null;
}

function hasOpaqueBoxShadow(boxShadow: string | null | undefined): boolean {
  if (typeof boxShadow !== 'string') return false;
  const trimmed = safeTrim(boxShadow);
  if (trimmed.length <= 4 || trimmed === 'none') return false;
  const layers = trimmed.split(/,(?![^(]*\))/);
  for (let i = 0; i < layers.length; i++) {
    const layer = safeTrim(layers[i]);
    if (!layer) continue;
    const rgbaMatch = /(?:rgba?|hsla?)\([^)]*\)/i.exec(layer);
    if (rgbaMatch) {
      const parsed = parseCssRgba(rgbaMatch[0]);
      if (!parsed || parsed[3] >= 0.05) return true;
      continue;
    }
    if (/\btransparent\b/i.test(layer)) continue;
    const hexMatch = /#([0-9a-f]{3,8})\b/i.exec(layer);
    if (hexMatch) {
      const h = hexMatch[1];
      if (h.length === 4 && h[3] === '0') continue;
      if (h.length === 8 && h.slice(6, 8) === '00') continue;
      return true;
    }
    return true;
  }
  return false;
}

function hasPaintedBorderSide(
  width: string | null | undefined,
  style: string | null | undefined,
  color: string | null | undefined,
): boolean {
  if (parseCssPx(width) < 0.5 || style === 'none' || style === 'hidden') return false;
  const parsed = parseCssRgba(color ?? '');
  return !parsed || parsed[3] >= 0.05;
}

export function hasVisualChromeInRealm(
  el: Element,
  getStyle: ElementReadCache['getStyle'],
): boolean {
  const ns = getStyle(el);
  const hasBorder =
    hasPaintedBorderSide(ns.borderTopWidth, ns.borderTopStyle, ns.borderTopColor) ||
    hasPaintedBorderSide(ns.borderBottomWidth, ns.borderBottomStyle, ns.borderBottomColor) ||
    hasPaintedBorderSide(ns.borderLeftWidth, ns.borderLeftStyle, ns.borderLeftColor) ||
    hasPaintedBorderSide(ns.borderRightWidth, ns.borderRightStyle, ns.borderRightColor);
  const hasShadow = hasOpaqueBoxShadow(ns.boxShadow);
  const bg = parseCssRgba(ns.backgroundColor);
  const hasBg = bg !== null && bg[3] >= 0.02;
  return hasBg || hasBorder || hasShadow;
}

/**
 * Parses all `opacity(...)` functions inside a CSS `filter` string (e.g. `opacity(0.1)` or `opacity(10%)`)
 * and returns their product in `[0, 1]`.
 */
export function parseFilterOpacity(filterValue: string | null | undefined): number {
  if (typeof filterValue !== 'string' || filterValue.length === 0 || filterValue === 'none') {
    return 1;
  }
  if (!safeIncludes(safeLower(filterValue), 'opacity(')) return 1;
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

/**
 * Computes effective composited opacity along the composed ancestor chain,
 * multiplying BOTH `style.opacity` AND `filter: opacity(...)`.
 */
export function getEffectiveOpacity(
  el: Element,
  getStyle: ElementReadCache['getStyle'],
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
    cur = getComposedParentInRealm(cur);
  }
  return effective;
}

/**
 * Checks if an element is disabled, hidden, inside `[inert]`, or inside a disabled `<fieldset>`
 * (respecting the HTML spec exception for the fieldset's first `<legend>` child).
 */
export function isDisabledOrInertInRealm(el: Element): boolean {
  if (el.hasAttribute('disabled') || el.getAttribute('aria-disabled') === 'true') return true;
  let cur: Element | null = el;
  let prev: Element | null = null;
  let hops = 0;
  while (cur && hops < 24) {
    hops++;
    if (cur.hasAttribute('hidden') || cur.hasAttribute('inert') || cur.getAttribute('aria-hidden') === 'true') {
      return true;
    }
    if (cur.tagName === 'FIELDSET' && cur.hasAttribute('disabled') && prev !== null) {
      // Find first direct `<legend>` child of this `<fieldset>`.
      let firstLegend: Element | null = null;
      for (let c = cur.firstElementChild; c; c = c.nextElementSibling) {
        if (c.tagName === 'LEGEND') {
          firstLegend = c;
          break;
        }
      }
      if (!firstLegend || (prev !== firstLegend && !firstLegend.contains(el))) {
        return true;
      }
    }
    prev = cur;
    if (cur === cur.ownerDocument?.documentElement) break;
    cur = getComposedParentInRealm(cur);
  }
  return false;
}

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
  let cur: Element | null = el;
  let hops = 0;
  while (cur && hops < 24) {
    hops++;
    const cs = cache.getStyle(cur);
    const pos = cs.position;
    let next: Element | null;
    if (pos === 'fixed') {
      next = null;
    } else if (pos === 'absolute' && isHtmlElementInRealm(cur)) {
      const op: Element | null = cur.offsetParent;
      if (op && op === doc?.body && cache.getStyle(op).position === 'static') {
        next = null;
      } else {
        next = op;
      }
    } else {
      next = getComposedParentInRealm(cur);
    }
    if (!next || next === doc?.body || next === doc?.documentElement) break;

    const ns = cache.getStyle(next);
    const clipsX = /(auto|scroll|hidden|clip)/.test(ns.overflowX);
    const clipsY = /(auto|scroll|hidden|clip)/.test(ns.overflowY);
    if ((clipsX || clipsY) && ns.display !== 'contents' && ns.display !== 'inline') {
      const cr = cache.getRect(next);
      const ow = isHtmlElementInRealm(next) ? next.offsetWidth || cr.width || 1 : cr.width || 1;
      const oh = isHtmlElementInRealm(next) ? next.offsetHeight || cr.height || 1 : cr.height || 1;
      const cl = isHtmlElementInRealm(next) ? next.clientLeft : 0;
      const ct = isHtmlElementInRealm(next) ? next.clientTop : 0;
      const cw = isHtmlElementInRealm(next) ? next.clientWidth : cr.width;
      const ch = isHtmlElementInRealm(next) ? next.clientHeight : cr.height;
      if (clipsX) {
        const sx = cr.width / ow;
        const l = cr.left + cl * sx;
        left = Math.max(left, l);
        right = Math.min(right, l + cw * sx);
      }
      if (clipsY) {
        const sy = cr.height / oh;
        const t = cr.top + ct * sy;
        top = Math.max(top, t);
        bottom = Math.min(bottom, t + ch * sy);
      }
    }
    cur = next;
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
 * Guarantees `truncated === true` whenever unvisited nodes remain beyond `budget`.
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

  const walker = doc.createTreeWalker(root, 5 /* SHOW_ELEMENT | SHOW_TEXT */);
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
      }
    } else if (node.nodeType === 3) {
      const txt = node as Text;
      if (txt.nodeValue && txt.nodeValue.length >= 4) {
        textNodes.push(txt);
      }
    }
    node = walker.nextNode();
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
      if (node.id.length > MAX_SHORTCUT_ID_LEN) {
        if (budget && node.id.length > MAX_WIRE_STRING_LEN - 1) {
          budget.stringTruncated = true;
        }
      } else {
        const esc = cssEscape(node.id);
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
