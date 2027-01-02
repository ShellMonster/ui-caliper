import type { VisualAtom } from '../../../../core/types/atom.js';
import type { AtomKind } from '../../../../core/types/base.js';
import type { BoxRect } from '../../../../core/types/bounds.js';
import {
  clippingParent as sharedClippingParent,
  computeOverflowClipBounds,
} from '../../page-shared/clip.js';
import { isShadowRootInRealm } from '../../page-shared/composed.js';
import { extractSanitizedImageStem, formatTruncatedLabelText } from '../../page-shared/hash.js';
import { isTransparentBg } from '../../page-shared/paint.js';
import { round2, toBoxRect } from '../../page-shared/realm.js';
import { createElementReadCache } from '../../page-shared/rect-style.js';
import { escapeCssId, selectorPosition as sharedSelectorPosition } from '../../page-shared/selectors.js';
import {
  DEFAULT_MAX_ATOMS,
  DEFAULT_MAX_DOM_NODES,
  DEFAULT_MAX_ROWS_PER_TABLE,
  HARD_MAX_ATOMS,
  HARD_MAX_DOM_NODES,
  HARD_MAX_ROWS_PER_TABLE,
  MAX_WIRE_ID_LEN,
  MIN_DOM_NODES,
} from '../wire/limits.js';
import type { DomExtractOptions, DomExtractResult } from '../wire/types.js';

export interface StickyPaneBounds {
  readonly leftMaxRight: number;
  readonly rightMinLeft: number;
  readonly hasSticky: boolean;
}

export interface ButtonContentResult {
  readonly text: string;
  readonly textNodes: Text[];
  readonly icons: Element[];
  readonly complete: boolean;
  readonly iconTextHint: VisualAtom['iconTextHint'];
}

export interface CandidateElement {
  readonly el: HTMLElement;
  /** Original wrapped `<input>`/`<select>`/`<textarea>` when hoisted to an outer visual wrapper shell. */
  readonly primaryControlEl?: HTMLElement;
  readonly kind: AtomKind;
  readonly subKind: VisualAtom['subKind'];
  readonly isPillCandidate?: boolean;
  readonly isWrappedActionLink?: boolean;
  readonly hasDistinctSurface?: boolean;
  readonly borderRadiusPx?: number;
  readonly topBorderRadiusPx?: number;
  readonly bottomBorderRadiusPx?: number;
  readonly isFlushJoined?: boolean;
  readonly isCircularControl?: boolean;
  readonly isGraphicControl?: boolean;
  readonly controlTag?: string;
  readonly inputBtnText?: string;
  readonly buttonContent?: ButtonContentResult;
  readonly backgroundIcon?: 'left' | 'right';
  readonly floatingBadgeRects?: readonly BoxRect[];
  readonly rect: BoxRect;
}

export const SKIP_TAGS = new Set([
  'SCRIPT',
  'STYLE',
  'NOSCRIPT',
  'TEMPLATE',
  'SVG',
  'PATH',
  'META',
  'LINK',
  'HEAD',
  'IFRAME',
  'CANVAS',
]);

export const MIN_VISIBLE_OPACITY = 0.05;

export const SEMANTIC_CARD_SELECTOR = 'article, fieldset, [role="region"]';

export const OVERLAY_PRUNE_SELECTOR =
  '[role="dialog"]:not([data-toast-item]), [role="alertdialog"]:not([data-toast-item]), [data-drawer-stack-layer="true"], [role="listbox"], [role="menu"]';

export type BrowserExtractOptions = DomExtractOptions & { readonly returnJsonString?: boolean };

export interface ExtractorContext {
  readonly options: BrowserExtractOptions;
  readonly frameId: string;
  readonly frameIdTruncated: boolean;
  readonly start: number;
  readonly viewportOnly: boolean;
  readonly overscanPx: number;
  readonly maxAtoms: number;
  readonly maxDomNodesVisited: number;
  readonly maxRowsPerTable: number;
  readonly customCardSelectors: readonly string[];
  readonly customHeaderSelectors: readonly string[];
  readonly rootSelector: string | undefined;
  readonly excludeOverlays: boolean;
  readonly includeOverlayOptions: boolean;
  readonly vw: number;
  readonly vh: number;
  readonly minX: number;
  readonly maxX: number;
  readonly minY: number;
  readonly maxY: number;
  readonly explicitCardSelector: string;
  readonly defaultHeaderSelector: string;
  readonly getRect: (el: Element) => DOMRect;
  readonly getStyle: (el: Element, pseudo?: '::before' | '::after') => CSSStyleDeclaration;
  readonly finish: (result: DomExtractResult) => DomExtractResult | string;
  readonly getTableStickyPaneBounds: (tbl: Element) => StickyPaneBounds;
  readonly clippingParent: (node: HTMLElement) => HTMLElement | null;
  readonly clipVisibleBox: (el: HTMLElement, exact: boolean, r?: DOMRect) => boolean | BoxRect;
  readonly isVisibleWithinClippingAncestors: (el: HTMLElement) => boolean;
  readonly isVisibleGridNode: (node: HTMLElement) => boolean;
  readonly indexSibling: (el: Element) => void;
  readonly buildSelector: (el: HTMLElement) => string;
  readonly buildLabel: (el: HTMLElement, buttonContent?: { text: string; complete: boolean }) => string;
  readonly detectedCardSet: Set<HTMLElement>;
  readonly pageNotices: Set<HTMLElement>;
  readonly pageWidth: number;
  readonly spansPage: (rect: DOMRect) => boolean;
  readonly isContentContainer: (el: HTMLElement) => boolean;
  rootScope: HTMLElement;
  hasExplicitRoot: boolean;
  scopedToModal: boolean;
}

function clampLimit(value: number | undefined, fallback: number, min: number, max: number): number {
  if (value === undefined) return fallback;
  if (!Number.isFinite(value)) throw new RangeError('DOM extraction limits must be finite');
  return Math.min(max, Math.max(min, Math.floor(value)));
}

export function createExtractorContext(options: BrowserExtractOptions = {}): ExtractorContext {
  const start = performance.now();
  const rawFrameId =
    typeof options.frameId === 'string' && options.frameId.length > 0 ? options.frameId : 'frame:0';
  const frameIdTruncated = rawFrameId.length > MAX_WIRE_ID_LEN;
  const frameId = frameIdTruncated ? rawFrameId.slice(0, MAX_WIRE_ID_LEN) : rawFrameId;
  const viewportOnly = options.viewportOnly ?? true;
  const overscanPx = options.overscanPx ?? 120;
  const maxAtoms = clampLimit(options.maxAtoms, DEFAULT_MAX_ATOMS, 1, HARD_MAX_ATOMS);
  const maxDomNodesVisited = clampLimit(
    options.maxDomNodesVisited,
    DEFAULT_MAX_DOM_NODES,
    MIN_DOM_NODES,
    HARD_MAX_DOM_NODES,
  );
  const maxRowsPerTable = clampLimit(
    options.maxRowsPerTable,
    DEFAULT_MAX_ROWS_PER_TABLE,
    1,
    HARD_MAX_ROWS_PER_TABLE,
  );
  const customCardSelectors = options.cardSelectors ?? [];
  const customHeaderSelectors = options.headerSelectors ?? [];
  const rootSelector = options.rootSelector;
  const excludeOverlays = options.excludeOverlays ?? false;
  const includeOverlayOptions = options.includeOverlayOptions ?? false;

  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const minY = -overscanPx;
  const maxY = vh + overscanPx;
  const minX = -overscanPx;
  const maxX = vw + overscanPx;

  const { getRect, getStyle } = createElementReadCache(window);

  const finish = (result: DomExtractResult): DomExtractResult | string => {
    if (options.returnJsonString !== true) return result;
    return JSON.stringify(result, (key, value) => {
      // Optional undefined properties are omitted. Reject bad measurements before
      // stringify can silently turn them into null (including values in tuples).
      if (typeof value === 'number' && !Number.isFinite(value)) {
        throw new RangeError(`Non-finite DOM measurement: ${key}`);
      }
      return value;
    });
  };

  const explicitCardSelector = [
    '[data-slot="card"]',
    '.ant-card',
    '.MuiCard-root',
    '.MuiPaper-root',
    '.el-card',
    ...customCardSelectors,
  ].join(', ');

  const defaultHeaderSelector = [
    '[data-slot="card-header"]',
    '.ant-card-head',
    '.MuiCardHeader-root',
    '.el-card__header',
    'header',
    ...customHeaderSelectors,
  ].join(', ');

  const stickyPaneCache = new WeakMap<Element, StickyPaneBounds>();
  const getTableStickyPaneBounds = (tbl: Element): StickyPaneBounds => {
    const cached = stickyPaneCache.get(tbl);
    if (cached) return cached;
    let scrollEl: Element | null = tbl;
    let hasHorizScroll = false;
    let depth = 0;
    while (scrollEl && scrollEl !== document.documentElement && depth < 5) {
      const ss = getStyle(scrollEl);
      if (
        (ss.overflowX === 'auto' ||
          ss.overflowX === 'scroll' ||
          ss.overflowX === 'hidden' ||
          ss.overflowX === 'clip') &&
        scrollEl.scrollWidth > scrollEl.clientWidth + 2
      ) {
        hasHorizScroll = true;
        break;
      }
      scrollEl = scrollEl.parentElement;
      depth++;
    }
    if (!hasHorizScroll || !scrollEl) {
      const empty: StickyPaneBounds = {
        leftMaxRight: Number.NEGATIVE_INFINITY,
        rightMinLeft: Number.POSITIVE_INFINITY,
        hasSticky: false,
      };
      stickyPaneCache.set(tbl, empty);
      return empty;
    }
    const scrollRect = getRect(scrollEl);
    const scrollMidX = (scrollRect.left + scrollRect.right) / 2;
    let leftMaxRight = Number.NEGATIVE_INFINITY;
    let rightMinLeft = Number.POSITIVE_INFINITY;
    let hasSticky = false;
    const probeRows: Element[] = [];
    // Bounded early-exit table row lookup (never materializes full 5,000-row NodeLists).
    let headRow: Element | null = null;
    if (tbl.tagName === 'TABLE') {
      const htmlTbl = tbl as HTMLTableElement;
      if (htmlTbl.tHead && htmlTbl.tHead.rows.length > 0) {
        headRow = htmlTbl.tHead.rows[0];
        probeRows.push(headRow);
      }
      // Cap total `tBodies` inspected in a single pass so 5,000 empty `<tbody>` elements
      // before a data body never trigger 10,000+ `.rows` DOM reads.
      const bodies = htmlTbl.tBodies;
      const bodyLimit = Math.min(bodies.length, 32);
      let inspectedBodyRows = 0;
      outerBodies: for (let bi = 0; bi < bodyLimit; bi++) {
        const rows = bodies[bi].rows;
        for (let ri = 0; ri < rows.length; ri++) {
          const br = rows[ri];
          if (!headRow) {
            headRow = br;
            probeRows.push(headRow);
            continue;
          }
          if (inspectedBodyRows >= 6) break outerBodies;
          inspectedBodyRows++;
          if (br === headRow) continue;
          if (getRect(br).height >= 8) {
            probeRows.push(br);
            break outerBodies;
          }
        }
      }
    } else {
      const walker = document.createTreeWalker(tbl, NodeFilter.SHOW_ELEMENT);
      let visited = 0;
      let inspectedBodyRows = 0;
      let cur = walker.nextNode() as Element | null;
      while (cur && visited < 256 && inspectedBodyRows < 6) {
        visited++;
        const tag = cur.tagName;
        if (tag === 'TR' || cur.getAttribute('role') === 'row') {
          if (!headRow) {
            headRow = cur;
            probeRows.push(cur);
          } else {
            inspectedBodyRows++;
            if (getRect(cur).height >= 8) {
              probeRows.push(cur);
              break;
            }
          }
          // Skip row descendants when searching for the next sibling row
          let next: Node | null = walker.nextSibling();
          while (!next) {
            const parent = walker.parentNode();
            if (!parent || parent === tbl) break;
            next = walker.nextSibling();
          }
          cur = next as Element | null;
          continue;
        }
        cur = walker.nextNode() as Element | null;
      }
    }
    for (const row of probeRows) {
      const cellLimit = Math.min(row.children.length, 32);
      for (let ci = 0; ci < cellLimit; ci++) {
        const cell = row.children[ci];
        const cs = getStyle(cell);
        if (cs.position !== 'sticky') continue;
        if (
          cs.display === 'none' ||
          cs.visibility === 'hidden' ||
          Number.parseFloat(cs.opacity) < 0.2
        ) {
          continue;
        }
        if (isTransparentBg(cs.backgroundColor)) continue;
        const cr = getRect(cell);
        if (cr.width < 8 || cr.height < 8) continue;
        const hasLeftPin = cs.left !== 'auto' && Number.isFinite(Number.parseFloat(cs.left));
        const hasRightPin = cs.right !== 'auto' && Number.isFinite(Number.parseFloat(cs.right));
        if (!hasLeftPin && !hasRightPin) continue;
        const isLeftSticky = hasLeftPin && (!hasRightPin || cr.left + cr.width / 2 < scrollMidX);
        const isRightSticky = hasRightPin && (!hasLeftPin || cr.left + cr.width / 2 >= scrollMidX);
        if (isLeftSticky && cr.right > leftMaxRight) {
          leftMaxRight = cr.right;
          hasSticky = true;
        } else if (isRightSticky && cr.left < rightMinLeft) {
          rightMinLeft = cr.left;
          hasSticky = true;
        }
      }
    }
    const bounds: StickyPaneBounds = { leftMaxRight, rightMinLeft, hasSticky };
    stickyPaneCache.set(tbl, bounds);
    return bounds;
  };

  const clippingParent = (node: HTMLElement): HTMLElement | null =>
    sharedClippingParent(node, getStyle, true);

  const rootDocStyle = getStyle(document.documentElement);
  const bodyOverflowPropagatesToViewport =
    rootDocStyle.overflowX === 'visible' && rootDocStyle.overflowY === 'visible';

  const clipVisibleBox = (el: HTMLElement, exact: boolean, r = getRect(el)): boolean | BoxRect => {
    let left = exact ? Math.max(0, r.left) : viewportOnly ? Math.max(minX, r.left) : r.left;
    let top = exact ? Math.max(0, r.top) : viewportOnly ? Math.max(minY, r.top) : r.top;
    let right = exact ? Math.min(vw, r.right) : viewportOnly ? Math.min(maxX, r.right) : r.right;
    let bottom = exact ? Math.min(vh, r.bottom) : viewportOnly ? Math.min(maxY, r.bottom) : r.bottom;
    const minSize = exact ? Number.MIN_VALUE : 2;
    if (right - left < minSize || bottom - top < minSize) return false;

    let parent = clippingParent(el);
    while (parent && parent !== document.documentElement) {
      if (parent === document.body && bodyOverflowPropagatesToViewport) {
        parent = clippingParent(parent);
        continue;
      }
      const ps = getStyle(parent);
      const svgViewport = parent instanceof SVGSVGElement || parent instanceof SVGForeignObjectElement;
      if (
        (svgViewport || (ps.display !== 'contents' && ps.display !== 'inline')) &&
        /(hidden|clip|auto|scroll)/.test(`${ps.overflowX} ${ps.overflowY}`)
      ) {
        const pr = getRect(parent);
        const bounds = computeOverflowClipBounds(parent, ps, pr, svgViewport);
        if (bounds.clipsX) {
          left = Math.max(left, bounds.clipLeft);
          right = Math.min(right, bounds.clipRight);
        }
        if (bounds.clipsY) {
          top = Math.max(top, bounds.clipTop);
          bottom = Math.min(bottom, bounds.clipBottom);
        }
        if (right - left < minSize || bottom - top < minSize) return false;
      }
      parent = clippingParent(parent);
    }

    const cellEl = el.closest('td, th, [role="cell"], [role="gridcell"]');
    if (cellEl && getStyle(cellEl).position !== 'sticky') {
      const tbl = cellEl.closest('table, [role="grid"]');
      if (tbl) {
        const pane = getTableStickyPaneBounds(tbl);
        if (pane.hasSticky) {
          if (pane.leftMaxRight > left) left = pane.leftMaxRight;
          if (pane.rightMinLeft < right) right = pane.rightMinLeft;
          if (right - left < minSize) return false;
        }
      }
    }
    if (!exact) return true;
    return {
      left,
      top,
      right,
      bottom,
      width: right - left,
      height: bottom - top,
      midX: (left + right) / 2,
      midY: (top + bottom) / 2,
    };
  };

  const isVisibleWithinClippingAncestors = (el: HTMLElement): boolean =>
    clipVisibleBox(el, false) === true;

  const isVisibleGridNode = (node: HTMLElement): boolean => {
    const style = getStyle(node);
    return (
      !node.hidden &&
      node.getAttribute('aria-hidden') !== 'true' &&
      style.display !== 'none' &&
      style.visibility === 'visible' &&
      Number.parseFloat(style.opacity) >= MIN_VISIBLE_OPACITY
    );
  };

  const siblingPosition = new WeakMap<Element, number>();
  const siblingCounts = new WeakMap<Node, Map<string, number>>();
  const indexSibling = (el: Element): void => {
    const parent = el.parentNode;
    if (!parent) return;
    let counts = siblingCounts.get(parent);
    if (!counts) {
      counts = new Map();
      siblingCounts.set(parent, counts);
    }
    const key = `${el.namespaceURI}|${el.localName}`;
    const position = (counts.get(key) ?? 0) + 1;
    counts.set(key, position);
    siblingPosition.set(el, position);
  };

  const emittedSelectors = new Map<string, HTMLElement>();
  const selectorCache = new WeakMap<HTMLElement, string>();
  const BASE_SELECTOR_DEPTH = 8;
  const MAX_DISAMBIGUATE_DEPTH = 24;
  const MAX_SELECTOR_LEN = 480;

  const buildSelector = (el: HTMLElement): string => {
    const cached = selectorCache.get(el);
    if (cached !== undefined) return cached;

    const record = (sel: string): string => {
      selectorCache.set(el, sel);
      if (!emittedSelectors.has(sel)) emittedSelectors.set(sel, el);
      return sel;
    };

    const testId = el.getAttribute('data-testid');
    if (testId) {
      const escTestId = testId.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
      return record(`[data-testid="${escTestId}"]`);
    }
    if (el.id) return record(`#${escapeCssId(el.id, el.ownerDocument?.defaultView)}`);
    const aria = el.getAttribute('aria-label');
    if (aria && aria.length <= 40) {
      const escAria = aria.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
      const ariaSel = `${el.tagName.toLowerCase()}[aria-label="${escAria}"]`;
      const root = el.getRootNode();
      const queryRoot =
        root === document || isShadowRootInRealm(root)
          ? (root as Document | ShadowRoot)
          : document;
      try {
        if (queryRoot.querySelector(ariaSel) === el) {
          return record(ariaSel);
        }
      } catch {
        // Fall back to structural selector when attribute contains unusual selector syntax
      }
    }
    const parts: string[] = [];
    let cur: HTMLElement | null = el;
    let depth = 0;

    const stepUp = (allowAnchorShortcut: boolean): boolean => {
      if (!cur || cur === document.body || cur === document.documentElement) return false;
      if (allowAnchorShortcut && depth >= BASE_SELECTOR_DEPTH) {
        const ancTestId = cur.getAttribute('data-testid');
        if (ancTestId && ancTestId.length <= 64) {
          const esc = ancTestId.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
          parts.unshift(`[data-testid="${esc}"]`);
          cur = null;
          depth++;
          return true;
        }
        if (cur.id && cur.id.length <= 64) {
          parts.unshift(`#${escapeCssId(cur.id, cur.ownerDocument?.defaultView)}`);
          cur = null;
          depth++;
          return true;
        }
      }
      const tag = cur.localName;
      const parent: HTMLElement | null = cur.parentElement;
      const indexed = siblingPosition.get(cur);
      const part =
        indexed !== undefined && indexed > 1
          ? `${tag}:nth-of-type(${indexed})`
          : parent
            ? sharedSelectorPosition(cur, parent, '', tag)
            : tag;
      if (!parent) {
        const root = cur.getRootNode();
        if (isShadowRootInRealm(root) && root.host instanceof HTMLElement) {
          parts.unshift(`>>> ${sharedSelectorPosition(cur, root, '', tag)}`);
          cur = root.host;
          depth++;
          return true;
        }
        parts.unshift(part);
        cur = null;
        depth++;
        return false;
      }
      parts.unshift(part);
      cur = parent;
      depth++;
      return true;
    };

    while (cur && cur !== document.body && depth < BASE_SELECTOR_DEPTH) {
      if (!stepUp(false)) break;
    }

    let sel = parts.join(' > ');
    while (
      cur &&
      cur !== document.body &&
      depth < MAX_DISAMBIGUATE_DEPTH &&
      sel.length < MAX_SELECTOR_LEN
    ) {
      const owner = emittedSelectors.get(sel);
      if (!owner || owner === el) break;
      const prevPartsLen = parts.length;
      if (!stepUp(true) && parts.length === prevPartsLen) break;
      const nextSel = parts.join(' > ');
      if (nextSel.length > MAX_SELECTOR_LEN) {
        parts.shift();
        break;
      }
      sel = nextSel;
    }

    return record(sel);
  };

  const buildLabel = (
    el: HTMLElement,
    buttonContent?: { text: string; complete: boolean },
  ): string => {
    const tag = el.tagName.toLowerCase();
    const aria = el.getAttribute('aria-label');
    if (aria) return `${tag} "${formatTruncatedLabelText(aria, 32, true)}"`;
    const placeholder = el.getAttribute('placeholder');
    if (placeholder) return `${tag} [${formatTruncatedLabelText(placeholder, 28, true)}]`;
    if (tag === 'img') {
      const alt = (el.getAttribute('alt') ?? '').replace(/\s+/g, ' ').trim();
      if (alt) return `${tag} "${formatTruncatedLabelText(alt, 28, true)}"`;
      const imgEl = el as HTMLImageElement;
      const stem = extractSanitizedImageStem(imgEl.currentSrc || el.getAttribute('src') || '');
      if (stem) return `${tag} "${formatTruncatedLabelText(stem, 28, true)}"`;
      return tag;
    }
    const name = buttonContent?.text || (buttonContent?.complete === false ? '' : el.textContent);
    const fullText = (name ?? '').replace(/\s+/g, ' ').trim();
    if (!fullText) return tag;
    const isComplete = buttonContent ? buttonContent.complete : true;
    return `${tag} "${formatTruncatedLabelText(fullText, 28, isComplete)}"`;
  };

  const detectedCardSet = new Set<HTMLElement>();
  const pageNotices = new Set<HTMLElement>();
  const pageWidth = document.documentElement.clientWidth;
  const spansPage = (rect: DOMRect): boolean =>
    Math.abs(rect.left) <= 1 &&
    (Math.abs(rect.right - pageWidth) <= 1 || Math.abs(rect.right - vw) <= 1);
  const isContentContainer = (el: HTMLElement): boolean =>
    detectedCardSet.has(el) || pageNotices.has(el);

  return {
    options,
    frameId,
    frameIdTruncated,
    start,
    viewportOnly,
    overscanPx,
    maxAtoms,
    maxDomNodesVisited,
    maxRowsPerTable,
    customCardSelectors,
    customHeaderSelectors,
    rootSelector,
    excludeOverlays,
    includeOverlayOptions,
    vw,
    vh,
    minX,
    maxX,
    minY,
    maxY,
    explicitCardSelector,
    defaultHeaderSelector,
    getRect,
    getStyle,
    finish,
    getTableStickyPaneBounds,
    clippingParent,
    clipVisibleBox,
    isVisibleWithinClippingAncestors,
    isVisibleGridNode,
    indexSibling,
    buildSelector,
    buildLabel,
    detectedCardSet,
    pageNotices,
    pageWidth,
    spansPage,
    isContentContainer,
    rootScope: document.body,
    hasExplicitRoot: false,
    scopedToModal: false,
  };
}

export { round2, toBoxRect };
