import type {
  AtomKind,
  BoxRect,
  ContainerOverflowSignal,
  DistortedImageSignal,
  OccludedControlSignal,
  PageDomMeta,
  TableColumnDriftSignal,
  VisualAtom,
} from '../../core/types.js';

export interface DomExtractOptions {
  /** Only extract atoms visible within viewport & clipping scroll ancestors +/- overscanPx. Default: true */
  readonly viewportOnly?: boolean;
  /** Overscan margin around viewport (px). Default: 120 */
  readonly overscanPx?: number;
  /** Hard cap on atoms returned. Default: 1200 */
  readonly maxAtoms?: number;
  /** Hard cap on DOM nodes visited. Default: 15000 */
  readonly maxDomNodesVisited?: number;
  /** Maximum visible rows sampled per <tbody> / [role="rowgroup"] / virtual list container. Default: 20 */
  readonly maxRowsPerTable?: number;
  /** Optional custom CSS selectors recognized as cards (appended to built-in cross-framework heuristics). */
  readonly cardSelectors?: readonly string[];
  /** Optional custom CSS selectors recognized as card headers. */
  readonly headerSelectors?: readonly string[];
  /** Restrict DOM extraction strictly to this container subtree (isolates overlays/dropdowns/tab-panels from underlying page). */
  readonly rootSelector?: string;
  /** Exclude visible modal/drawer/listbox/menu overlays and force extraction from `<main>`/`<body>` (used for base layer isolation). Default: false */
  readonly excludeOverlays?: boolean;
  /** Extract dropdown/menu option items (`[role="option"]`, `[role="menuitem*"]`, clickable `li`) as controls with pill optical checks. Default: false */
  readonly includeOverlayOptions?: boolean;
}

export interface DomExtractResult {
  readonly viewport: { readonly width: number; readonly height: number };
  readonly atoms: VisualAtom[];
  readonly pageMeta?: PageDomMeta;
  readonly stats: {
    readonly domNodesVisited: number;
    readonly prunedSubtrees: number;
    readonly tableRowsSampled: number;
    readonly virtualItemsSampled: number;
    readonly extractTimeMs: number;
  };
}

/**
 * Self-contained, framework-agnostic browser Visual Atom Extractor.
 *
 * Performance & Virtual-List Guardrails:
 *   - Caches `getBoundingClientRect()` & `getComputedStyle()` per node via WeakMaps (no duplicate reads).
 *   - `TreeWalker` with `FILTER_REJECT` prunes hidden subtrees (`display:none`, `hidden`, `<svg>`, etc.) in O(1).
 *   - Computes true ancestor overflow-clipping intersection (`overflow: auto/scroll/hidden/clip`) so elements
 *     scrolled out of an inner scroll container are rejected even if inside window bounds.
 *   - Caps sampled visible rows in BOTH tables (`tr`, `[role="row"]`) AND div-based virtual lists
 *     (`[role="listitem"]`, `[role="option"]`, or `transform: translateY` virtualized rows).
 *   - Cross-framework card/region detection: works on React/AntD/MUI/Vue/shadcn/plain HTML without requiring `data-slot`.
 */
export function extractVisualAtomsInBrowser(options: DomExtractOptions = {}): DomExtractResult {
  const start = performance.now();
  const viewportOnly = options.viewportOnly ?? true;
  const overscanPx = options.overscanPx ?? 120;
  const maxAtoms = Math.min(5000, Math.max(1, options.maxAtoms ?? 1200));
  const maxDomNodesVisited = Math.min(100000, Math.max(100, options.maxDomNodesVisited ?? 15000));
  const maxRowsPerTable = Math.min(200, Math.max(1, options.maxRowsPerTable ?? 20));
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

  const round2 = (n: number) => Math.round(n * 100) / 100;

  const rectCache = new WeakMap<Element, DOMRect>();
  const styleCache = new WeakMap<Element, CSSStyleDeclaration>();

  const getRect = (el: Element): DOMRect => {
    let r = rectCache.get(el);
    if (!r) {
      r = el.getBoundingClientRect();
      rectCache.set(el, r);
    }
    return r;
  };

  const getStyle = (el: Element): CSSStyleDeclaration => {
    let s = styleCache.get(el);
    if (!s) {
      s = window.getComputedStyle(el);
      styleCache.set(el, s);
    }
    return s;
  };

  const toBoxRect = (r: DOMRect): BoxRect => ({
    left: round2(r.left),
    top: round2(r.top),
    right: round2(r.right),
    bottom: round2(r.bottom),
    width: round2(r.width),
    height: round2(r.height),
    midX: round2(r.left + r.width / 2),
    midY: round2(r.top + r.height / 2),
  });

  const SKIP_TAGS = new Set([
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

  const EXPLICIT_CARD_SELECTOR = [
    '[data-slot="card"]',
    '.ant-card',
    '.MuiCard-root',
    '.MuiPaper-root',
    '.el-card',
    ...customCardSelectors,
  ].join(', ');

  const SEMANTIC_CARD_SELECTOR = 'article, fieldset, [role="region"]';

  const DEFAULT_HEADER_SELECTOR = [
    '[data-slot="card-header"]',
    '.ant-card-head',
    '.MuiCardHeader-root',
    '.el-card__header',
    'header',
    ...customHeaderSelectors,
  ].join(', ');

  const isVisibleWithinClippingAncestors = (el: HTMLElement): boolean => {
    const r = getRect(el);
    let left = viewportOnly ? Math.max(minX, r.left) : r.left;
    let top = viewportOnly ? Math.max(minY, r.top) : r.top;
    let right = viewportOnly ? Math.min(maxX, r.right) : r.right;
    let bottom = viewportOnly ? Math.min(maxY, r.bottom) : r.bottom;
    if (right - left < 2 || bottom - top < 2) return false;

    let parent = el.parentElement;
    while (parent && parent !== document.documentElement) {
      const ps = getStyle(parent);
      if (/(hidden|clip|auto|scroll)/.test(`${ps.overflowX} ${ps.overflowY}`)) {
        const pr = getRect(parent);
        if (/(hidden|clip|auto|scroll)/.test(ps.overflowX)) {
          left = Math.max(left, pr.left);
          right = Math.min(right, pr.right);
        }
        if (/(hidden|clip|auto|scroll)/.test(ps.overflowY)) {
          top = Math.max(top, pr.top);
          bottom = Math.min(bottom, pr.bottom);
        }
        if (right - left < 2 || bottom - top < 2) return false;
      }
      parent = parent.parentElement;
    }
    return true;
  };

  const buildSelector = (el: HTMLElement): string => {
    const testId = el.getAttribute('data-testid');
    if (testId) return `[data-testid="${testId}"]`;
    if (el.id) return `#${el.id}`;
    const aria = el.getAttribute('aria-label');
    if (aria) return `${el.tagName.toLowerCase()}[aria-label="${aria.slice(0, 40)}"]`;
    const parts: string[] = [];
    let cur: HTMLElement | null = el;
    let depth = 0;
    while (cur && cur !== document.body && depth < 4) {
      const tag = cur.tagName.toLowerCase();
      const parent: HTMLElement | null = cur.parentElement;
      if (!parent) {
        parts.unshift(tag);
        break;
      }
      const sameTagSiblings = Array.from(parent.children).filter((c) => c.tagName === cur!.tagName);
      if (sameTagSiblings.length > 1) {
        const idx = sameTagSiblings.indexOf(cur) + 1;
        parts.unshift(`${tag}:nth-of-type(${idx})`);
      } else {
        parts.unshift(tag);
      }
      cur = parent;
      depth++;
    }
    return parts.join(' > ');
  };

  const buildLabel = (el: HTMLElement): string => {
    const tag = el.tagName.toLowerCase();
    const aria = el.getAttribute('aria-label');
    if (aria) return `${tag} "${aria.slice(0, 32)}"`;
    const placeholder = el.getAttribute('placeholder');
    if (placeholder) return `${tag} [${placeholder.slice(0, 28)}]`;
    const text = (el.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 28);
    return text ? `${tag} "${text}"` : tag;
  };

  const isTransparentBg = (bg: string): boolean =>
    !bg || bg === 'transparent' || bg === 'rgba(0, 0, 0, 0)';

  const looksLikeVisualCard = (el: HTMLElement, rect: DOMRect, style: CSSStyleDeclaration): boolean => {
    if (rect.width < 160 || rect.height < 40) return false;
    if (rect.width >= vw * 0.96 && rect.height >= vh * 0.9) return false;
    if (el.matches(EXPLICIT_CARD_SELECTOR)) return true;
    const hasBorder =
      (Number.parseFloat(style.borderTopWidth) || 0) >= 1 &&
      (Number.parseFloat(style.borderBottomWidth) || 0) >= 1 &&
      style.borderTopStyle !== 'none';
    const hasShadow = style.boxShadow !== 'none' && style.boxShadow.length > 4;
    const hasBg = !isTransparentBg(style.backgroundColor);
    // Semantic <article>/<fieldset>/[role="region"] must carry visible card chrome (bg, border, or shadow)
    // so transparent borderless list rows (e.g. `<ul><li><article class="item">`) aren't misclassified as cards.
    if (el.matches(SEMANTIC_CARD_SELECTOR)) {
      return hasBg || hasBorder || hasShadow;
    }
    if (
      el.tagName !== 'DIV' &&
      el.tagName !== 'SECTION' &&
      el.tagName !== 'MAIN'
    ) {
      return false;
    }
    // Generic visual card heuristic for frameworks without semantic card attributes:
    // rounded box with visible border or elevation shadow and distinct surface background
    const tlR = Number.parseFloat(style.borderTopLeftRadius) || 0;
    const trR = Number.parseFloat(style.borderTopRightRadius) || 0;
    const blR = Number.parseFloat(style.borderBottomLeftRadius) || 0;
    const brR = Number.parseFloat(style.borderBottomRightRadius) || 0;
    const maxRadius = Math.max(tlR, trR, blR, brR);
    if (maxRadius < 4) return false;
    if (!hasBorder && !hasShadow) return false;
    if (!hasBg) return false;
    // Exclude narrow short wrappers (keep wide single-line notice/alert cards >= 200x40)
    if (rect.height < 56 && rect.width < 200) return false;
    if (el.getAttribute('role') === 'group' || el.getAttribute('role') === 'tablist') return false;
    // Require at least 2 child elements (or 1 child for wide distinct bordered/shadowed cards)
    return el.children.length >= 2 || (el.children.length >= 1 && rect.width >= 220 && (hasBorder || hasShadow));
  };

  const looksLikeVisualPill = (
    el: HTMLElement,
    rect: DOMRect,
    style: CSSStyleDeclaration,
  ): boolean => {
    // When a badge/ribbon has a CSS rotation/skew transform, evaluate pill size bounds
    // using unrotated local dimensions (`offsetWidth × offsetHeight`) so AABB inflation
    // does not drop a rotated 140×28 corner ribbon.
    let effW = rect.width;
    let effH = rect.height;
    const tf = style.transform;
    if (tf && tf !== 'none' && tf.startsWith('matrix(')) {
      const nums = tf
        .slice(7, -1)
        .split(',')
        .map((v) => Number.parseFloat(v.trim()));
      if (
        nums.length === 6 &&
        nums.every((n) => Number.isFinite(n)) &&
        (Math.abs(nums[1]) > 1e-4 || Math.abs(nums[2]) > 1e-4)
      ) {
        if (el.offsetWidth >= 1 && el.offsetHeight >= 1) {
          effW = el.offsetWidth;
          effH = el.offsetHeight;
        }
      }
    }
    if (effH < 18 || effH > 44 || effW < 28 || effW > 260) return false;
    if (el.tagName !== 'SPAN' && el.tagName !== 'DIV' && el.tagName !== 'A' && el.tagName !== 'LABEL') {
      return false;
    }
    const radius = Number.parseFloat(style.borderTopLeftRadius) || 0;
    if (radius < Math.min(4, effH * 0.2)) return false;
    const hasBorder =
      (Number.parseFloat(style.borderTopWidth) || 0) >= 1 &&
      (Number.parseFloat(style.borderBottomWidth) || 0) >= 1 &&
      style.borderTopStyle !== 'none';
    const hasBg = !isTransparentBg(style.backgroundColor);
    if (!hasBorder && !hasBg) return false;
    const rawText = (el.textContent ?? '').replace(/\s+/g, ' ').trim();
    if (!rawText || rawText.length > 24) return false;
    // Exclude circular/square 1-2 char avatar or monogram badges (e.g. "AK", "N") from control/pill checks
    if (Math.abs(effW - effH) <= 2 && radius >= effH * 0.35 && rawText.length <= 2) {
      return false;
    }
    // Exclude containers that wrap inputs or multiple nested controls
    if (el.querySelector('input, select, textarea, button')) return false;
    return true;
  };

  const isSegmentedTrack = (el: HTMLElement, rect: DOMRect): boolean => {
    if (rect.height < 24 || rect.height > 46 || rect.width < 48) return false;
    if (el.getAttribute('data-segmented-control') === 'true') return true;
    const style = getStyle(el);
    const hasBorder =
      (Number.parseFloat(style.borderTopWidth) || 0) >= 1 &&
      (Number.parseFloat(style.borderBottomWidth) || 0) >= 1 &&
      style.borderTopStyle !== 'none';
    const hasBg = !isTransparentBg(style.backgroundColor);
    if (!hasBorder && !hasBg) return false;

    const children = Array.from(el.children) as HTMLElement[];
    if (children.length < 2) return false;

    // 1. Semantic role="group" with aria-pressed toggle buttons (gap <= 6px)
    if (el.getAttribute('role') === 'group') {
      const pressedBtns = children.filter(
        (c) => c.tagName === 'BUTTON' && c.hasAttribute('aria-pressed'),
      );
      if (pressedBtns.length >= 2 && pressedBtns.length === children.length) {
        const sortedRects = pressedBtns.map((c) => getRect(c)).sort((a, b) => a.left - b.left);
        let tight = true;
        for (let i = 1; i < sortedRects.length; i++) {
          if (sortedRects[i].left - sortedRects[i - 1].right > 6) {
            tight = false;
            break;
          }
        }
        if (tight) return true;
      }
    }

    // 2. Structural bordered/clipped horizontal button group (e.g. Week | Month | Year)
    const clips =
      style.overflowX === 'hidden' ||
      style.overflowX === 'clip' ||
      style.overflowY === 'hidden' ||
      style.overflowY === 'clip';
    const radius = Number.parseFloat(style.borderTopLeftRadius) || 0;
    if ((hasBorder || clips) && (clips || radius >= 4) && rect.width <= 480) {
      if (children.every((c) => c.tagName === 'BUTTON')) {
        const sortedRects = children.map((c) => getRect(c)).sort((a, b) => a.left - b.left);
        let allSameRowTight = true;
        for (let i = 1; i < sortedRects.length; i++) {
          const gapX = sortedRects[i].left - sortedRects[i - 1].right;
          const vDiff = Math.abs(sortedRects[i].top - sortedRects[0].top);
          if (gapX < -2 || gapX > 2 || vDiff > 4) {
            allSameRowTight = false;
            break;
          }
        }
        if (allSameRowTight) return true;
      }

      // 3. Compact bordered quantity stepper (`- 1 +`: button + short value + button inside bordered pill/box)
      if (
        hasBorder &&
        rect.width <= 180 &&
        rect.height <= 42 &&
        children.length === 3 &&
        children[0].tagName === 'BUTTON' &&
        children[2].tagName === 'BUTTON' &&
        children[1].tagName !== 'BUTTON' &&
        ((children[1].textContent ?? '').trim().length <= 6)
      ) {
        return true;
      }
    }

    return false;
  };

  // Resolve extraction root: explicit `rootSelector` isolates a single layer; otherwise pick topmost modal/drawer or <main>/<body>
  let rootScope: HTMLElement | null = null;
  let hasExplicitRoot = false;
  if (rootSelector) {
    hasExplicitRoot = true;
    try {
      rootScope = document.querySelector<HTMLElement>(rootSelector);
    } catch {
      rootScope = null;
    }
    if (!rootScope) {
      return {
        viewport: { width: vw, height: vh },
        atoms: [],
        stats: {
          domNodesVisited: 0,
          prunedSubtrees: 0,
          tableRowsSampled: 0,
          virtualItemsSampled: 0,
          extractTimeMs: round2(performance.now() - start),
        },
      };
    }
  }

  const OVERLAY_PRUNE_SELECTOR =
    '[role="dialog"]:not([data-toast-item]), [role="alertdialog"]:not([data-toast-item]), [data-drawer-stack-layer="true"], [role="listbox"], [role="menu"]';

  if (!rootScope) {
    if (excludeOverlays) {
      rootScope = document.body;
    } else {
      const overlays = Array.from(
        document.querySelectorAll<HTMLElement>(
          '[data-drawer-stack-layer="true"], [role="dialog"]:not([data-toast-item]), [role="alertdialog"]:not([data-toast-item])',
        ),
      )
        .filter((el) => {
          const r = getRect(el);
          if (r.width < 10 || r.height < 10) return false;
          const s = getStyle(el);
          return (
            s.display !== 'none' &&
            s.visibility !== 'hidden' &&
            s.pointerEvents !== 'none' &&
            Number.parseFloat(s.opacity) >= 0.05
          );
        })
        .sort((a, b) => {
          const za = Number.parseInt(getStyle(a).zIndex, 10) || 0;
          const zb = Number.parseInt(getStyle(b).zIndex, 10) || 0;
          return za - zb;
        });

      rootScope = overlays.length > 0 ? overlays[overlays.length - 1] : document.body;
    }
  }

  const detectedCardSet = new Set<HTMLElement>();
  const detectedSegmentedSet = new Set<HTMLElement>();
  const detectedOptionSet = new Set<HTMLElement>();

  let domNodesVisited = 0;
  let prunedSubtrees = 0;
  let tableRowsSampled = 0;
  let virtualItemsSampled = 0;
  const rowGroupCounts = new WeakMap<Element, number>();
  const virtualGroupCounts = new WeakMap<Element, number>();

  const candidateElements: Array<{
    el: HTMLElement;
    kind: AtomKind;
    subKind: VisualAtom['subKind'];
    isPillCandidate?: boolean;
    hasDistinctSurface?: boolean;
    borderRadiusPx?: number;
    isFlushJoined?: boolean;
    controlTag?: string;
    rect: BoxRect;
  }> = [];
  const seenAtomElements = new Set<HTMLElement>();

  // When isolating an explicit overlay container (dropdown/menu/popover/dialog/tab-panel),
  // record the container surface itself as a card ONLY if it has a visible surface (not a transparent layout tabpanel).
  if (
    hasExplicitRoot &&
    rootScope !== document.body &&
    rootScope !== document.documentElement &&
    rootScope.tagName !== 'MAIN'
  ) {
    const rootRect = getRect(rootScope);
    const rootStyle = getStyle(rootScope);
    const rootHasBorder =
      ((Number.parseFloat(rootStyle.borderTopWidth) || 0) >= 1 && rootStyle.borderTopStyle !== 'none') ||
      ((Number.parseFloat(rootStyle.borderBottomWidth) || 0) >= 1 && rootStyle.borderBottomStyle !== 'none');
    const rootHasShadow = rootStyle.boxShadow !== 'none' && rootStyle.boxShadow.length > 4;
    const rootHasDistinctSurface = !isTransparentBg(rootStyle.backgroundColor) || rootHasBorder || rootHasShadow;
    const isTransparentTabPanel =
      rootScope.getAttribute('role') === 'tabpanel' && !rootHasDistinctSurface;
    if (
      !isTransparentTabPanel &&
      rootStyle.display !== 'none' &&
      rootStyle.visibility !== 'hidden' &&
      Number.parseFloat(rootStyle.opacity) >= 0.05 &&
      rootRect.width >= 60 &&
      rootRect.height >= 24 &&
      !(rootRect.width >= vw * 0.96 && rootRect.height >= vh * 0.9)
    ) {
      detectedCardSet.add(rootScope);
      seenAtomElements.add(rootScope);
      candidateElements.push({
        el: rootScope,
        kind: 'card',
        subKind: 'card',
        hasDistinctSurface: rootHasDistinctSurface,
        rect: toBoxRect(rootRect),
      });
    }
  }

  const walker = document.createTreeWalker(rootScope, NodeFilter.SHOW_ELEMENT, {
    acceptNode(node) {
      if (domNodesVisited >= maxDomNodesVisited || candidateElements.length >= maxAtoms) {
        return NodeFilter.FILTER_REJECT;
      }
      domNodesVisited++;
      const el = node as HTMLElement;
      if (SKIP_TAGS.has(el.tagName)) {
        prunedSubtrees++;
        return NodeFilter.FILTER_REJECT;
      }
      if (el.hidden || el.getAttribute('aria-hidden') === 'true') {
        prunedSubtrees++;
        return NodeFilter.FILTER_REJECT;
      }
      if (el.hasAttribute('data-spatial-redline-layer') || el.hasAttribute('data-layout-ignore')) {
        prunedSubtrees++;
        return NodeFilter.FILTER_REJECT;
      }
      if (excludeOverlays && el !== rootScope && el.matches(OVERLAY_PRUNE_SELECTOR)) {
        prunedSubtrees++;
        return NodeFilter.FILTER_REJECT;
      }

      const rect = getRect(el);
      const style = getStyle(el);

      if (
        style.display === 'none' ||
        style.visibility === 'hidden' ||
        Number.parseFloat(style.opacity) < 0.05
      ) {
        prunedSubtrees++;
        return NodeFilter.FILTER_REJECT;
      }

      if (rect.width < 2 && rect.height < 2) {
        if (style.display === 'contents') return NodeFilter.FILTER_SKIP;
        prunedSubtrees++;
        return NodeFilter.FILTER_REJECT;
      }

      // Prune clipping containers completely outside viewport
      if (
        viewportOnly &&
        (rect.bottom < minY || rect.top > maxY || rect.right < minX || rect.left > maxX) &&
        /(hidden|clip|auto|scroll)/.test(`${style.overflowX} ${style.overflowY}`)
      ) {
        prunedSubtrees++;
        return NodeFilter.FILTER_REJECT;
      }

      // Cap sampled rows in tables (`tr`, `[role="row"]`)
      const role = el.getAttribute('role');
      if (el.tagName === 'TR' || role === 'row') {
        const group = el.parentElement;
        if (group) {
          if (!isVisibleWithinClippingAncestors(el)) {
            prunedSubtrees++;
            return NodeFilter.FILTER_REJECT;
          }
          const count = rowGroupCounts.get(group) ?? 0;
          if (count >= maxRowsPerTable) {
            prunedSubtrees++;
            return NodeFilter.FILTER_REJECT;
          }
          rowGroupCounts.set(group, count + 1);
          tableRowsSampled++;
        }
      } else if (
        role === 'listitem' ||
        role === 'option' ||
        (style.position === 'absolute' &&
          style.transform !== 'none' &&
          el.parentElement !== null &&
          el.parentElement.children.length > maxRowsPerTable)
      ) {
        // Cap div-based virtual list items (`@tanstack/react-virtual`, `react-window`, `[role="list"]`)
        const group = el.parentElement;
        if (group) {
          if (!isVisibleWithinClippingAncestors(el)) {
            prunedSubtrees++;
            return NodeFilter.FILTER_REJECT;
          }
          const count = virtualGroupCounts.get(group) ?? 0;
          if (count >= maxRowsPerTable) {
            prunedSubtrees++;
            return NodeFilter.FILTER_REJECT;
          }
          virtualGroupCounts.set(group, count + 1);
          virtualItemsSampled++;
        }
      }

      return NodeFilter.FILTER_ACCEPT;
    },
  });

  const classifyAndRecord = (el: HTMLElement) => {
    const rect = getRect(el);
    const style = getStyle(el);
    if (!isVisibleWithinClippingAncestors(el)) return;

    // 1. Segmented control outer track (generic role="group" with pressed buttons or data-segmented-control)
    if (isSegmentedTrack(el, rect)) {
      detectedSegmentedSet.add(el);
      if (!seenAtomElements.has(el)) {
        seenAtomElements.add(el);
        candidateElements.push({ el, kind: 'control', subKind: 'segmented', rect: toBoxRect(rect) });
      }
      return;
    }

    // 2. Cards (cross-framework semantic selectors + visual bordered/shadowed card heuristic)
    if (looksLikeVisualCard(el, rect, style)) {
      detectedCardSet.add(el);
      if (!seenAtomElements.has(el)) {
        seenAtomElements.add(el);
        const tlR = Number.parseFloat(style.borderTopLeftRadius) || 0;
        const trR = Number.parseFloat(style.borderTopRightRadius) || 0;
        const blR = Number.parseFloat(style.borderBottomLeftRadius) || 0;
        const brR = Number.parseFloat(style.borderBottomRightRadius) || 0;
        const maxRadius = round2(Math.max(tlR, trR, blR, brR));
        const hasVisibleBorder =
          ((Number.parseFloat(style.borderTopWidth) || 0) >= 1 && style.borderTopStyle !== 'none') ||
          ((Number.parseFloat(style.borderBottomWidth) || 0) >= 1 && style.borderBottomStyle !== 'none');
        const hasShadow = style.boxShadow !== 'none' && style.boxShadow.length > 4;
        const hasDistinctSurface = !isTransparentBg(style.backgroundColor) || hasVisibleBorder || hasShadow;
        const isFlushJoined =
          el.getAttribute('data-flush-joined') === 'true' ||
          ((tlR === 0 && trR === 0 && (blR > 0 || brR > 0)) ||
            (blR === 0 && brR === 0 && (tlR > 0 || trR > 0)));
        candidateElements.push({
          el,
          kind: 'card',
          subKind: 'card',
          hasDistinctSurface,
          borderRadiusPx: maxRadius,
          isFlushJoined: isFlushJoined || undefined,
          rect: toBoxRect(rect),
        });
      }
      return;
    }

    // 3. Headings
    if (el.tagName === 'H1' || el.tagName === 'H2' || el.tagName === 'H3') {
      if (rect.width >= 20 && rect.height >= 14 && rect.height <= 56 && !seenAtomElements.has(el)) {
        seenAtomElements.add(el);
        candidateElements.push({ el, kind: 'heading', subKind: 'heading', rect: toBoxRect(rect) });
      }
      return;
    }

    // 4. Tables
    if (el.tagName === 'TABLE' || el.getAttribute('role') === 'grid') {
      if (rect.width >= 160 && rect.height >= 48 && !seenAtomElements.has(el)) {
        seenAtomElements.add(el);
        candidateElements.push({ el, kind: 'table', subKind: 'table', rect: toBoxRect(rect) });
      }
      return;
    }

    // 5. Interactive single-line controls (native + ARIA role controls) & visual pill/badge chips
    // Skip any descendant already covered by a recognized overlay option/menuitem container
    // (prevents duplicate extraction for patterns like `[role="option"] > button` or `[role="menuitem"] > span`).
    if (detectedOptionSet.size > 0) {
      let optAncestor = el.parentElement;
      while (optAncestor && optAncestor !== rootScope) {
        if (detectedOptionSet.has(optAncestor)) return;
        optAncestor = optAncestor.parentElement;
      }
    }

    const role = el.getAttribute('role');
    const isOverlayOptionRole =
      includeOverlayOptions &&
      (role === 'option' ||
        role === 'menuitem' ||
        role === 'menuitemradio' ||
        role === 'menuitemcheckbox');
    const isOverlayMenuLi =
      includeOverlayOptions &&
      el.tagName === 'LI' &&
      !isOverlayOptionRole &&
      rect.height >= 18 &&
      rect.height <= 64 &&
      rect.width >= 24 &&
      !el.querySelector(
        'button, input, select, textarea, a, [role="option"], [role="menuitem"], [role="menuitemradio"], [role="menuitemcheckbox"]',
      ) &&
      (style.cursor === 'pointer' ||
        el.hasAttribute('tabindex') ||
        el.hasAttribute('data-value') ||
        Boolean(el.closest('[role="listbox"], [role="menu"], ul, ol')));

    if (isOverlayOptionRole || isOverlayMenuLi) {
      if ((el as HTMLButtonElement).disabled || el.getAttribute('aria-disabled') === 'true') {
        return;
      }
      if (rect.height < 18 || rect.height > 64 || rect.width < 24 || seenAtomElements.has(el)) {
        return;
      }
      const optText = (el.textContent ?? '').replace(/\s+/g, ' ').trim();
      const isOptionPill =
        optText.length > 0 && optText.length <= 36 && rect.height <= 56 && rect.width <= 420;
      detectedOptionSet.add(el);
      seenAtomElements.add(el);
      const optRadius = round2(Number.parseFloat(style.borderTopLeftRadius) || 0);
      candidateElements.push({
        el,
        kind: 'control',
        subKind: 'button',
        isPillCandidate: isOptionPill || undefined,
        borderRadiusPx: optRadius || undefined,
        controlTag: 'option',
        rect: toBoxRect(rect),
      });
      return;
    }

    const isButton = (el.tagName === 'BUTTON' || role === 'button') && role !== 'tab';
    const isInput =
      (el.tagName === 'INPUT' &&
        el.getAttribute('type') !== 'hidden' &&
        el.getAttribute('type') !== 'checkbox' &&
        el.getAttribute('type') !== 'radio') ||
      role === 'textbox' ||
      role === 'searchbox';
    const isSelectOrCombo = el.tagName === 'SELECT' || role === 'combobox';

    if (!isButton && !isInput && !isSelectOrCombo) {
      if (looksLikeVisualPill(el, rect, style) && !seenAtomElements.has(el)) {
        // Avoid duplicating a pill span inside an already-recorded button/segmented/overlay option control
        let p = el.parentElement;
        while (p && p !== rootScope) {
          const pRole = p.getAttribute('role');
          if (
            seenAtomElements.has(p) &&
            (p.tagName === 'BUTTON' ||
              p.tagName === 'LI' ||
              pRole === 'option' ||
              pRole === 'menuitem' ||
              pRole === 'menuitemradio' ||
              pRole === 'menuitemcheckbox' ||
              detectedSegmentedSet.has(p))
          ) {
            return;
          }
          p = p.parentElement;
        }
        seenAtomElements.add(el);
        const pillRadius = round2(Number.parseFloat(style.borderTopLeftRadius) || 0);
        candidateElements.push({
          el,
          kind: 'control',
          subKind: 'pill',
          isPillCandidate: true,
          hasDistinctSurface: true,
          borderRadiusPx: pillRadius || undefined,
          controlTag: 'pill',
          rect: toBoxRect(rect),
        });
        return;
      }
      // Form <label> elements (not wrapping an input/button, single-line height up to 56px)
      if (
        el.tagName === 'LABEL' &&
        !seenAtomElements.has(el) &&
        rect.height >= 14 &&
        rect.height <= 56 &&
        rect.width >= 16 &&
        rect.width <= 320 &&
        !el.querySelector('input, select, textarea, button')
      ) {
        const lblText = (el.textContent ?? '').replace(/\s+/g, ' ').trim();
        if (lblText.length >= 1 && lblText.length <= 36) {
          seenAtomElements.add(el);
          candidateElements.push({
            el,
            kind: 'control',
            subKind: 'label',
            controlTag: 'label',
            rect: toBoxRect(rect),
          });
        }
      }
      return;
    }
    if ((el as HTMLButtonElement | HTMLInputElement).disabled || el.getAttribute('aria-disabled') === 'true') {
      return;
    }

    // Skip inner buttons belonging to an already-recognized segmented track or embedded inside an input shell
    if (isButton) {
      let p = el.parentElement;
      while (p && p !== rootScope) {
        if (detectedSegmentedSet.has(p)) return;
        p = p.parentElement;
      }
      // Only skip small utility icon buttons (clear X, chevron, calendar trigger <= 32px wide)
      // embedded directly inside a bordered input shell (e.g. Combobox / DatePicker / NumberField).
      if (rect.width <= 32 && el.parentElement) {
        const shell = el.parentElement.closest('div, [role="group"]');
        if (shell && shell !== rootScope) {
          const ss = getStyle(shell);
          const sr = getRect(shell);
          const shellHasBorder =
            (Number.parseFloat(ss.borderTopWidth) || 0) > 0 &&
            (Number.parseFloat(ss.borderBottomWidth) || 0) > 0 &&
            ss.borderTopStyle !== 'none';
          if (shellHasBorder && sr.height <= 46 && shell.querySelector('input:not([type="hidden"])')) {
            return;
          }
        }
      }
    }

    // Climb from borderless inner <input> to its visual field wrapper (AntD affix-wrapper,
    // MUI OutlinedInput, Element Plus el-input__wrapper, Combobox, DatePicker, NumberField).
    // Supports up to 2 ancestor levels (e.g. `ant-select-selector > ant-select-selection-search > input`)
    // and recognizes border, filled background, or box-shadow chrome on the wrapper.
    let visualEl: HTMLElement = el;
    let visualRect: DOMRect = rect;
    if (isInput) {
      const hasBorder =
        (Number.parseFloat(style.borderTopWidth) || 0) > 0 &&
        (Number.parseFloat(style.borderBottomWidth) || 0) > 0 &&
        style.borderTopStyle !== 'none';
      const hasInputBg = !isTransparentBg(style.backgroundColor);
      if (!hasBorder && !hasInputBg) {
        let anc: HTMLElement | null = el.parentElement;
        let climbDepth = 0;
        while (
          anc &&
          anc !== rootScope &&
          anc !== document.body &&
          anc !== document.documentElement &&
          climbDepth < 2
        ) {
          climbDepth++;
          if (
            detectedCardSet.has(anc) ||
            anc.tagName === 'FORM' ||
            anc.tagName === 'SECTION' ||
            anc.tagName === 'MAIN' ||
            anc.tagName === 'ARTICLE' ||
            anc.tagName === 'TD' ||
            anc.tagName === 'TH' ||
            anc.tagName === 'NAV'
          ) {
            break;
          }
          const ps = getStyle(anc);
          const pr = getRect(anc);
          const ancHasBorder =
            ((Number.parseFloat(ps.borderTopWidth) || 0) >= 0.5 && ps.borderTopStyle !== 'none') ||
            ((Number.parseFloat(ps.borderBottomWidth) || 0) >= 0.5 && ps.borderBottomStyle !== 'none');
          const ancHasBg = !isTransparentBg(ps.backgroundColor);
          const ancHasShadow = ps.boxShadow !== 'none' && ps.boxShadow.length > 4;
          const ancHasChrome = ancHasBorder || ancHasBg || ancHasShadow;
          const fitsFieldSize =
            pr.height >= 24 &&
            pr.height <= 56 &&
            pr.width <= Math.max(rect.width * 2.5, rect.width + 140);
          if (ancHasChrome && fitsFieldSize) {
            const nestedInputs = anc.querySelectorAll('input:not([type="hidden"])');
            const hasBlockContent = Boolean(anc.querySelector('table, h1, h2, h3'));
            if (nestedInputs.length === 1 && !hasBlockContent) {
              visualEl = anc;
              visualRect = pr;
              break;
            }
          }
          anc = anc.parentElement;
        }
      }
    }

    if (visualRect.height < 20 || visualRect.height > (isButton ? 88 : 56) || visualRect.width < 24) return;
    if (seenAtomElements.has(visualEl)) return;

    const btnText = isButton ? (visualEl.textContent ?? '').replace(/\s+/g, ' ').trim() : '';
    const isSwitch = role === 'switch';
    const ctrlStyle = getStyle(visualEl);
    const ctrlHasBorder =
      ((Number.parseFloat(ctrlStyle.borderTopWidth) || 0) >= 0.5 && ctrlStyle.borderTopStyle !== 'none') ||
      ((Number.parseFloat(ctrlStyle.borderBottomWidth) || 0) >= 0.5 && ctrlStyle.borderBottomStyle !== 'none') ||
      ((Number.parseFloat(ctrlStyle.borderLeftWidth) || 0) >= 0.5 && ctrlStyle.borderLeftStyle !== 'none') ||
      ((Number.parseFloat(ctrlStyle.borderRightWidth) || 0) >= 0.5 && ctrlStyle.borderRightStyle !== 'none');
    const ctrlHasBg =
      !isTransparentBg(ctrlStyle.backgroundColor) ||
      (Boolean(ctrlStyle.backgroundImage) && ctrlStyle.backgroundImage !== 'none');
    const ctrlHasShadow = ctrlStyle.boxShadow !== 'none' && ctrlStyle.boxShadow.length > 4;
    const ctrlHasVisibleChrome = ctrlHasBorder || ctrlHasBg || ctrlHasShadow;

    const isButtonPill =
      isButton &&
      !isSwitch &&
      btnText.length > 0 &&
      btnText.length <= 32 &&
      visualRect.height <= 52 &&
      visualRect.width <= 320;
    const ctrlRadius = round2(Number.parseFloat(ctrlStyle.borderTopLeftRadius) || 0);
    const ctrlTag = isSwitch
      ? 'switch'
      : isButton
        ? btnText.length === 0
          ? 'icon-button'
          : 'button'
        : el.tagName === 'SELECT'
          ? 'select'
          : el.tagName === 'INPUT'
            ? 'input'
            : role === 'combobox'
              ? 'combobox'
              : 'field';

    seenAtomElements.add(visualEl);
    candidateElements.push({
      el: visualEl,
      kind: 'control',
      subKind: isButton ? 'button' : 'field',
      isPillCandidate: isButtonPill || undefined,
      hasDistinctSurface: ctrlHasVisibleChrome,
      borderRadiusPx: ctrlRadius || undefined,
      controlTag: ctrlTag,
      rect: toBoxRect(visualRect),
    });
  };

  let current = walker.nextNode();
  while (current && candidateElements.length < maxAtoms) {
    classifyAndRecord(current as HTMLElement);
    current = walker.nextNode();
  }

  // Assign regionIds using BOTH semantic landmarks and visually-detected cards
  const regionIds = new WeakMap<Element, string>();
  let nextRegionNum = 1;
  const getRegionId = (el: HTMLElement): string => {
    const tableRow = el.closest('tr, [role="row"]');
    let regionEl: Element | null = tableRow;
    if (!regionEl) {
      let cur = el.parentElement;
      while (cur && cur !== rootScope) {
        if (
          detectedCardSet.has(cur) ||
          cur.matches(
            '[role="dialog"]:not([data-toast-item]), [role="alertdialog"]:not([data-toast-item]), [data-drawer-stack-layer="true"], section, header, aside, nav',
          )
        ) {
          regionEl = cur;
          break;
        }
        cur = cur.parentElement;
      }
    }
    const resolved = regionEl ?? rootScope;
    let id = regionIds.get(resolved);
    if (!id) {
      id = `reg-${nextRegionNum++}`;
      regionIds.set(resolved, id);
    }
    return id;
  };

  // Assign stable IDs and resolve ancestor atom relationships (so rails.ts ignores container padding!)
  const elToAtomId = new WeakMap<HTMLElement, string>();
  candidateElements.forEach((item, idx) => {
    elToAtomId.set(item.el, `A-${idx + 1}`);
  });

  // Measure rendered text lines inside short single-line controls via read-only Range.getClientRects().
  // Groups text rects per nearest block-formatting container so intentional stacked title + subtitle
  // rich options (`<span style="display:block">Title</span><span style="display:block">Meta</span>`)
  // are NOT misclassified as unexpected text wrapping, while any single inline run wrapping onto 2+ lines IS caught.
  const countTextLines = (el: HTMLElement): number | undefined => {
    const raw = (el.textContent ?? '').replace(/\s+/g, ' ').trim();
    if (!raw || raw.length > 32) return undefined;
    try {
      const range = document.createRange();
      const lineTopsByBlock = new Map<Element, number[]>();
      const tw = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      let node = tw.nextNode();
      let visited = 0;
      while (node && visited < 16) {
        visited++;
        if (node.nodeValue && node.nodeValue.trim().length > 0) {
          let blockOwner: Element = el;
          let cur = node.parentElement;
          while (cur && cur !== el) {
            const disp = getStyle(cur).display;
            if (disp !== 'inline' && disp !== 'contents') {
              blockOwner = cur;
              break;
            }
            cur = cur.parentElement;
          }
          const lineTops = lineTopsByBlock.get(blockOwner) ?? [];
          range.selectNodeContents(node);
          const rects = range.getClientRects();
          for (let i = 0; i < rects.length; i++) {
            const r = rects[i];
            if (r.width < 2 || r.height < 4) continue;
            if (!lineTops.some((t) => Math.abs(t - r.top) <= 4)) {
              lineTops.push(r.top);
            }
          }
          lineTopsByBlock.set(blockOwner, lineTops);
        }
        node = tw.nextNode();
      }
      let maxLines = 1;
      for (const tops of lineTopsByBlock.values()) {
        if (tops.length > maxLines) maxLines = tops.length;
      }
      return maxLines > 1 ? maxLines : undefined;
    } catch {
      return undefined;
    }
  };

  // Read-only static check for interactive buttons/fields flush (<= 2px) against an overflow:hidden/clip ancestor
  const detectClippedFocus = (
    el: HTMLElement,
    rect: BoxRect,
  ): { edge: 'top' | 'bottom' | 'left' | 'right'; containerRect: BoxRect } | undefined => {
    if (el.closest('[role="listbox"], [role="menu"]')) return undefined;
    let cur = el.parentElement;
    let depth = 0;
    while (cur && cur !== document.body && cur !== document.documentElement && depth < 4) {
      depth++;
      const ps = getStyle(cur);
      const clipsX = ps.overflowX === 'hidden' || ps.overflowX === 'clip';
      const clipsY = ps.overflowY === 'hidden' || ps.overflowY === 'clip';
      if (clipsX || clipsY) {
        const pr = getRect(cur);
        const padTop = rect.top - pr.top;
        const padBottom = pr.bottom - rect.bottom;
        const padLeft = rect.left - pr.left;
        const padRight = pr.right - rect.right;
        if (clipsY && padTop >= -4 && padTop <= 1.5 && pr.height < rect.height + 16) {
          return { edge: 'top', containerRect: toBoxRect(pr) };
        }
        if (clipsY && padBottom >= -4 && padBottom <= 1.5 && pr.height < rect.height + 16) {
          return { edge: 'bottom', containerRect: toBoxRect(pr) };
        }
        if (clipsX && padLeft >= -4 && padLeft <= 1.5 && pr.width < rect.width + 16) {
          return { edge: 'left', containerRect: toBoxRect(pr) };
        }
        if (clipsX && padRight >= -4 && padRight <= 1.5 && pr.width < rect.width + 16) {
          return { edge: 'right', containerRect: toBoxRect(pr) };
        }
      }
      cur = cur.parentElement;
    }
    return undefined;
  };

  const atoms: VisualAtom[] = candidateElements.map((item, idx) => {
    const ancestorAtomIds: string[] = [];
    let insideScrollWrapper = false;
    let sawScrollBetween = false;
    let parent = item.el.parentElement;
    while (parent && parent !== document.documentElement) {
      const ps = getStyle(parent);
      const isScrollableParent =
        ps.overflowX === 'auto' ||
        ps.overflowX === 'scroll' ||
        ps.overflowY === 'auto' ||
        ps.overflowY === 'scroll';
      if (isScrollableParent) {
        sawScrollBetween = true;
      }
      const ancId = elToAtomId.get(parent);
      if (ancId) {
        ancestorAtomIds.push(ancId);
        if (sawScrollBetween) insideScrollWrapper = true;
      }
      parent = parent.parentElement;
    }
    const rawText = (item.el.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 48);
    const st = getStyle(item.el);
    const fontSizeNum = Number.parseFloat(st.fontSize);
    const fontWeightNum = Number.parseInt(st.fontWeight, 10);
    const checkWrap =
      item.kind === 'control' &&
      (item.subKind === 'button' || item.subKind === 'pill') &&
      item.el.tagName !== 'INPUT' &&
      item.el.tagName !== 'SELECT';
    const focusClip =
      item.kind === 'control' && (item.subKind === 'button' || item.subKind === 'field')
        ? detectClippedFocus(item.el, item.rect)
        : undefined;

    // Detect intentional non-centered alignment and vertical icon+text stacking on buttons/controls
    const inNavContainer = Boolean(item.el.closest('nav, [role="navigation"]'));
    const inAsideContainer = Boolean(item.el.closest('aside, [role="complementary"]'));
    let isLeftAlignedContent: boolean | undefined;
    let isVerticalStackControl: boolean | undefined;
    if (item.kind === 'control' && item.subKind === 'button') {
      const disp = st.display;
      const isFlex = disp === 'flex' || disp === 'inline-flex';
      if (isFlex && (st.flexDirection === 'column' || st.flexDirection === 'column-reverse')) {
        isVerticalStackControl = true;
      }
      if (
        isFlex &&
        !isVerticalStackControl &&
        (st.justifyContent === 'flex-start' ||
          st.justifyContent === 'start' ||
          st.justifyContent === 'left' ||
          st.justifyContent === 'space-between')
      ) {
        isLeftAlignedContent = true;
      }
      if (
        (!isFlex || st.justifyContent === 'normal') &&
        (st.textAlign === 'left' ||
          st.textAlign === 'start' ||
          st.textAlign === 'right' ||
          st.textAlign === 'end')
      ) {
        isLeftAlignedContent = true;
      }
    } else if (item.kind === 'control' && item.subKind === 'pill') {
      // Block/flex sidebar or navigation links (`<nav><a>`, `<aside><a>`) intentionally left-align
      // their label along the sidebar rail; keep inline badges/chips subject to horizontal centering checks.
      const disp = st.display;
      const isFlex = disp === 'flex' || disp === 'inline-flex';
      if (isFlex && st.justifyContent === 'space-between') {
        isLeftAlignedContent = true;
      } else if (
        (inNavContainer || inAsideContainer) &&
        (disp === 'block' || disp === 'flex') &&
        st.justifyContent !== 'center' &&
        st.textAlign !== 'center'
      ) {
        isLeftAlignedContent = true;
      }
    }

    // Detect table cells and multi-column horizontal row containers so column items aren't confused
    // with standalone centered blocks inside an enclosing card.
    let inTableCell: boolean | undefined;
    if (item.el.closest('td, th, [role="cell"], [role="gridcell"]')) {
      inTableCell = true;
    } else if ((item.kind === 'heading' || item.kind === 'control') && ancestorAtomIds.length > 0) {
      let curP = item.el.parentElement;
      let steps = 0;
      while (curP && curP !== rootScope && !detectedCardSet.has(curP) && steps < 3) {
        steps++;
        const ps = getStyle(curP);
        const isRowLayout =
          ps.display === 'grid' ||
          ps.display === 'inline-grid' ||
          ((ps.display === 'flex' || ps.display === 'inline-flex') &&
            ps.flexDirection !== 'column' &&
            ps.flexDirection !== 'column-reverse');
        if (isRowLayout && curP.children.length >= 2) {
          const sibRects: DOMRect[] = [];
          const maxSib = Math.min(curP.children.length, 8);
          for (let si = 0; si < maxSib; si++) {
            const sib = curP.children[si] as HTMLElement;
            if (SKIP_TAGS.has(sib.tagName) || sib.hidden) continue;
            const sr = getRect(sib);
            if (sr.width >= 4 && sr.height >= 4) sibRects.push(sr);
          }
          if (sibRects.length >= 2) {
            sibRects.sort((a, b) => a.left - b.left);
            // At least two children sit side-by-side horizontally on overlapping Y bands
            for (let si = 1; si < sibRects.length; si++) {
              const prevR = sibRects[si - 1];
              const nextR = sibRects[si];
              const yOv = Math.min(prevR.bottom, nextR.bottom) - Math.max(prevR.top, nextR.top);
              if (nextR.left >= prevR.right - 2 && yOv > 4) {
                inTableCell = true;
                break;
              }
            }
          }
        }
        if (inTableCell) break;
        curP = curP.parentElement;
      }
    }

    // Detect cards whose height is stretched by their flex/grid parent (e.g. `flex: 1` in a column
    // stack or `align-items: stretch` in a multi-item grid/flex row) so extra bottom slack isn't flagged as asymmetric padding.
    let isFlexStretched: boolean | undefined;
    if (item.kind === 'card' && item.el.parentElement) {
      const pEl = item.el.parentElement;
      const ps = getStyle(pEl);
      const isColFlex =
        (ps.display === 'flex' || ps.display === 'inline-flex') &&
        (ps.flexDirection === 'column' || ps.flexDirection === 'column-reverse');
      const isGridOrRowFlex =
        ps.display === 'grid' ||
        ps.display === 'inline-grid' ||
        ((ps.display === 'flex' || ps.display === 'inline-flex') && !isColFlex);
      if (isColFlex && (Number.parseFloat(st.flexGrow) || 0) > 0) {
        isFlexStretched = true;
      } else if (
        isGridOrRowFlex &&
        pEl.children.length >= 2 &&
        (st.alignSelf === 'stretch' ||
          (st.alignSelf === 'auto' &&
            (ps.alignItems === 'stretch' || ps.alignItems === 'normal')))
      ) {
        isFlexStretched = true;
      }
    }

    // Detect placeholder-only state on empty text inputs so WCAG contrast ignores intentionally muted hints
    let isPlaceholder: boolean | undefined;
    if (item.subKind === 'field') {
      const inputEl =
        item.el.tagName === 'INPUT'
          ? (item.el as HTMLInputElement)
          : item.el.querySelector<HTMLInputElement>('input:not([type="hidden"])');
      if (inputEl && (inputEl.value ?? '').trim() === '' && Boolean(inputEl.getAttribute('placeholder'))) {
        isPlaceholder = true;
      }
    }

    // Exact visual right edge of rendered text inside right-aligned <label> elements (handles padding-right gap changes)
    let textRightPx: number | undefined;
    if (item.subKind === 'label' && (st.textAlign === 'right' || st.textAlign === 'end')) {
      try {
        const rng = document.createRange();
        rng.selectNodeContents(item.el);
        const tr = rng.getBoundingClientRect();
        if (tr.width > 1 && tr.right <= item.rect.right + 1) {
          textRightPx = round2(tr.right);
        }
      } catch {
        // Ignore range errors
      }
    }

    // True inner content bounding box inside a card (includes non-atom paragraphs/rows/lists)
    // so card 4-side padding checks reflect real visual padding rather than only interactive atoms.
    let contentBounds:
      | { readonly left: number; readonly top: number; readonly right: number; readonly bottom: number }
      | undefined;
    if (item.kind === 'card' && item.el.children.length > 0) {
      let cMinL = Number.POSITIVE_INFINITY;
      let cMinT = Number.POSITIVE_INFINITY;
      let cMaxR = Number.NEGATIVE_INFINITY;
      let cMaxB = Number.NEGATIVE_INFINITY;
      let foundChild = false;
      const children = item.el.children;
      const maxDirect = Math.min(children.length, 40);
      for (let ci = 0; ci < maxDirect; ci++) {
        const ch = children[ci] as HTMLElement;
        if (SKIP_TAGS.has(ch.tagName) || ch.hidden) continue;
        const cs = getStyle(ch);
        if (cs.display === 'none' || cs.visibility === 'hidden' || cs.position === 'absolute' || cs.position === 'fixed') {
          continue;
        }
        const cr = getRect(ch);
        if (cr.width < 2 || cr.height < 2) continue;
        // Skip out-of-bounds overflowing children from padding calculation
        if (
          cr.left < item.rect.left - 2 ||
          cr.right > item.rect.right + 2 ||
          cr.top < item.rect.top - 2 ||
          cr.bottom > item.rect.bottom + 2
        ) {
          continue;
        }
        if (cr.left < cMinL) cMinL = cr.left;
        if (cr.top < cMinT) cMinT = cr.top;
        if (cr.right > cMaxR) cMaxR = cr.right;
        if (cr.bottom > cMaxB) cMaxB = cr.bottom;
        foundChild = true;
      }
      if (foundChild && cMaxR > cMinL && cMaxB > cMinT) {
        contentBounds = {
          left: round2(cMinL),
          top: round2(cMinT),
          right: round2(cMaxR),
          bottom: round2(cMaxB),
        };
      }
    }

    // Extract DOM icon presence prior for fields & buttons so pixel optical analysis never splits
    // a plain text control's first glyph into a fake leading icon (`field-group-text-inset-drift`).
    let hasLeadingIcon: boolean | undefined;
    let hasTrailingIcon: boolean | undefined;
    if (item.kind === 'control' && (item.subKind === 'field' || item.subKind === 'button')) {
      let foundLeftIcon = false;
      let foundRightIcon = false;
      const iconSearchRoot =
        item.subKind === 'field' &&
        item.el.tagName === 'INPUT' &&
        item.el.parentElement &&
        item.el.parentElement !== rootScope &&
        getRect(item.el.parentElement).width <= item.rect.width + 24 &&
        getRect(item.el.parentElement).height <= item.rect.height + 16
          ? item.el.parentElement
          : item.el;
      const iconNodes = iconSearchRoot.querySelectorAll<Element>('svg, img, i, [data-icon], span');
      const maxIconScan = Math.min(iconNodes.length, 8);
      for (let ii = 0; ii < maxIconScan; ii++) {
        const ic = iconNodes[ii];
        if (ic === item.el) continue;
        const tag = ic.tagName.toUpperCase();
        if (tag === 'SPAN') {
          const icText = (ic.textContent ?? '').trim();
          const icR = getRect(ic);
          const icS = getStyle(ic);
          // Only treat small empty/dot/single-symbol decorative spans as icons (not normal text spans)
          const isDecorSpan =
            icR.width >= 4 &&
            icR.width <= 24 &&
            icR.height >= 4 &&
            icR.height <= 24 &&
            (icText.length === 0 || (icText.length === 1 && !/[a-zA-Z0-9\u4e00-\u9fff]/.test(icText))) &&
            (!isTransparentBg(icS.backgroundColor) ||
              (Number.parseFloat(icS.borderTopWidth) || 0) >= 1 ||
              icText.length === 1);
          if (!isDecorSpan) continue;
        }
        const ir = getRect(ic);
        if (ir.width < 4 || ir.height < 4 || ir.width > 32 || ir.height > 32) continue;
        const icMidX = ir.left + ir.width / 2;
        if (icMidX <= item.rect.left + Math.min(44, item.rect.width * 0.35)) {
          foundLeftIcon = true;
        } else if (icMidX >= item.rect.right - Math.min(44, item.rect.width * 0.35)) {
          foundRightIcon = true;
        }
      }
      if (item.subKind === 'field') {
        const bgImg = st.backgroundImage;
        if (bgImg && bgImg !== 'none' && bgImg.includes('url(')) {
          const posX = st.backgroundPositionX ?? '';
          if (posX.includes('100%') || posX.includes('right') || (Number.parseFloat(posX) > item.rect.width * 0.5)) {
            foundRightIcon = true;
          } else {
            foundLeftIcon = true;
          }
        }
        if (item.controlTag === 'select') {
          foundRightIcon = true;
        }
      }
      hasLeadingIcon = foundLeftIcon;
      hasTrailingIcon = foundRightIcon;
    }

    // Extract exact 4-vertex oriented bounding quad when CSS `transform` introduces rotation or skew,
    // enabling narrow-phase OBB + SAT collision testing without AABB inflation false positives.
    let orientedQuad:
      | readonly [number, number, number, number, number, number, number, number]
      | undefined;
    const tf = st.transform;
    if (tf && tf !== 'none' && tf.startsWith('matrix(')) {
      const nums = tf
        .slice(7, -1)
        .split(',')
        .map((v) => Number.parseFloat(v.trim()));
      if (nums.length === 6 && nums.every((n) => Number.isFinite(n))) {
        const [a, b, c, d] = nums;
        if (Math.abs(b) > 1e-4 || Math.abs(c) > 1e-4) {
          const hw = (item.el.offsetWidth || item.rect.width) / 2;
          const hh = (item.el.offsetHeight || item.rect.height) / 2;
          if (hw >= 1 && hh >= 1) {
            const cx = item.rect.midX;
            const cy = item.rect.midY;
            orientedQuad = [
              round2(cx + a * -hw + c * -hh),
              round2(cy + b * -hw + d * -hh),
              round2(cx + a * hw + c * -hh),
              round2(cy + b * hw + d * -hh),
              round2(cx + a * hw + c * hh),
              round2(cy + b * hw + d * hh),
              round2(cx + a * -hw + c * hh),
              round2(cy + b * -hw + d * hh),
            ];
          }
        }
      }
    }

    return {
      id: `A-${idx + 1}`,
      kind: item.kind,
      subKind: item.subKind,
      tag: item.el.tagName.toLowerCase(),
      label: buildLabel(item.el),
      text: rawText || undefined,
      selector: buildSelector(item.el),
      testId: item.el.getAttribute('data-testid') ?? undefined,
      regionId: getRegionId(item.el),
      ancestorAtomIds,
      inCardHeader: Boolean(item.el.closest(DEFAULT_HEADER_SELECTOR)),
      inNavContainer: inNavContainer || undefined,
      inAsideContainer: inAsideContainer || undefined,
      isPillCandidate: item.isPillCandidate,
      hasDistinctSurface: item.hasDistinctSurface,
      borderRadiusPx: item.borderRadiusPx,
      isFlushJoined: item.isFlushJoined,
      wrappedLineCount: checkWrap ? countTextLines(item.el) : undefined,
      fontSizePx: Number.isFinite(fontSizeNum) ? round2(fontSizeNum) : undefined,
      fontWeight: Number.isFinite(fontWeightNum) ? fontWeightNum : undefined,
      clippedFocusEdge: focusClip?.edge,
      clippedFocusContainerRect: focusClip?.containerRect,
      insideScrollWrapper: insideScrollWrapper || undefined,
      controlTag: item.controlTag,
      isPlaceholder,
      isLeftAlignedContent,
      isVerticalStackControl,
      inTableCell,
      isFlexStretched,
      hasLeadingIcon,
      hasTrailingIcon,
      orientedQuad,
      textRightPx,
      contentBounds,
      rect: item.rect,
    };
  });

  // Collect read-only page-level DOM geometry signals (base page only)
  let pageMeta: PageDomMeta | undefined;
  if (!hasExplicitRoot) {
    const scrollW = document.documentElement.scrollWidth;
    const rawHorizOverflow = round2(Math.max(0, scrollW - vw));
    let horizontalOverflowPx: number | undefined;
    let horizontalOverflowSelector: string | undefined;
    let horizontalOverflowLabel: string | undefined;
    let horizontalOverflowRect: BoxRect | undefined;

    if (rawHorizOverflow > 1.5) {
      horizontalOverflowPx = rawHorizOverflow;
      let maxRight = vw + 1.5;
      const allEls = document.querySelectorAll<HTMLElement>('body *');
      const scanCap = Math.min(allEls.length, 250);
      for (let i = 0; i < scanCap; i++) {
        const el = allEls[i];
        if (SKIP_TAGS.has(el.tagName)) continue;
        const s = getStyle(el);
        if (s.display === 'none' || s.visibility === 'hidden') continue;
        const r = getRect(el);
        if (r.width < 4 || r.height < 4) continue;
        if (r.right > maxRight && r.top < vh && r.bottom > 0) {
          maxRight = r.right;
          horizontalOverflowSelector = buildSelector(el);
          horizontalOverflowLabel = buildLabel(el);
          horizontalOverflowRect = toBoxRect(r);
        }
      }
    }

    // Table <th> vs first visible <td> column alignment (up to 4 tables × 12 cols)
    // Checks BOTH outer cell boxes (split-header / colgroup drift) AND same-alignment inner content edges (th vs td padding drift).
    const tableColumnDrifts: TableColumnDriftSignal[] = [];
    const tables = Array.from(rootScope.querySelectorAll<HTMLTableElement>('table')).slice(0, 6);
    const normAlign = (align: string): 'left' | 'right' | 'center' => {
      if (align === 'right' || align === 'end') return 'right';
      if (align === 'center') return 'center';
      return 'left';
    };
    const compareTableRows = (
      tbl: HTMLTableElement,
      headerRow: Element,
      bodyRow: Element,
    ) => {
      const ths = Array.from(headerRow.children).filter(
        (c): c is HTMLTableCellElement => c.tagName === 'TH' || c.tagName === 'TD',
      );
      const tds = Array.from(bodyRow.children).filter(
        (c): c is HTMLTableCellElement => c.tagName === 'TD' || c.tagName === 'TH',
      );
      if (ths.length === 0 || ths.length !== tds.length || ths.length > 12) return;
      if (ths.some((c) => c.colSpan > 1) || tds.some((c) => c.colSpan > 1)) return;

      const tblSel = buildSelector(tbl);
      const tblLabel = buildLabel(tbl);
      for (let ci = 0; ci < ths.length; ci++) {
        const hr = getRect(ths[ci]);
        const cr = getRect(tds[ci]);
        if (hr.width < 8 || cr.width < 8) continue;
        let leftDeltaPx = round2(cr.left - hr.left);
        let rightDeltaPx = round2(cr.right - hr.right);
        let maxDelta = Math.max(Math.abs(leftDeltaPx), Math.abs(rightDeltaPx));

        // If cell boxes align, also compare inner content edges when th & td share the same text-align
        if (maxDelta < 2) {
          const hs = getStyle(ths[ci]);
          const cs = getStyle(tds[ci]);
          const hAlign = normAlign(hs.textAlign);
          const cAlign = normAlign(cs.textAlign);
          if (hAlign === cAlign && hAlign === 'left') {
            const hPadL = (Number.parseFloat(hs.paddingLeft) || 0) + (Number.parseFloat(hs.borderLeftWidth) || 0);
            const cPadL = (Number.parseFloat(cs.paddingLeft) || 0) + (Number.parseFloat(cs.borderLeftWidth) || 0);
            const innerLeftDelta = round2((cr.left + cPadL) - (hr.left + hPadL));
            if (Math.abs(innerLeftDelta) >= 3) {
              leftDeltaPx = innerLeftDelta;
              rightDeltaPx = 0;
              maxDelta = Math.abs(innerLeftDelta);
            }
          } else if (hAlign === cAlign && hAlign === 'right') {
            const hPadR = (Number.parseFloat(hs.paddingRight) || 0) + (Number.parseFloat(hs.borderRightWidth) || 0);
            const cPadR = (Number.parseFloat(cs.paddingRight) || 0) + (Number.parseFloat(cs.borderRightWidth) || 0);
            const innerRightDelta = round2((cr.right - cPadR) - (hr.right - hPadR));
            if (Math.abs(innerRightDelta) >= 3) {
              leftDeltaPx = 0;
              rightDeltaPx = innerRightDelta;
              maxDelta = Math.abs(innerRightDelta);
            }
          }
        }

        if (maxDelta >= 2) {
          tableColumnDrifts.push({
            tableSelector: tblSel,
            tableLabel: tblLabel,
            columnIndex: ci,
            headerLabel: (ths[ci].textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 24) || `col-${ci + 1}`,
            headerRect: toBoxRect(hr),
            cellRect: toBoxRect(cr),
            leftDeltaPx,
            rightDeltaPx,
          });
        }
      }
    };

    for (let ti = 0; ti < tables.length; ti++) {
      const tbl = tables[ti];
      const tr = getRect(tbl);
      if (tr.width < 120 || tr.height < 24 || !isVisibleWithinClippingAncestors(tbl)) continue;
      const headerRow = tbl.querySelector('thead tr') ?? tbl.querySelector('tr');
      const bodyRow = tbl.querySelector('tbody tr') ?? tbl.querySelectorAll('tr')[1];
      if (headerRow && bodyRow && headerRow !== bodyRow) {
        compareTableRows(tbl, headerRow, bodyRow);
      } else if (headerRow && !bodyRow && ti + 1 < tables.length) {
        // Split-header pattern: separate header-only <table> directly above body-only <table>
        const nextTbl = tables[ti + 1];
        const nextRect = getRect(nextTbl);
        const nextBodyRow = nextTbl.querySelector('tbody tr') ?? nextTbl.querySelector('tr');
        if (
          nextBodyRow &&
          !nextTbl.querySelector('thead tr') &&
          nextRect.top >= tr.bottom - 2 &&
          nextRect.top <= tr.bottom + 8 &&
          isVisibleWithinClippingAncestors(nextTbl)
        ) {
          compareTableRows(nextTbl, headerRow, nextBodyRow);
        }
      }
    }

    // Visible <img> broken / aspect-ratio distortion check (up to 40 images)
    const distortedImages: DistortedImageSignal[] = [];
    const imgs = Array.from(rootScope.querySelectorAll<HTMLImageElement>('img')).slice(0, 40);
    for (const imgEl of imgs) {
      const ir = getRect(imgEl);
      if (ir.width < 20 || ir.height < 20 || !isVisibleWithinClippingAncestors(imgEl)) continue;
      const isBroken = imgEl.complete && imgEl.naturalWidth === 0;
      if (isBroken) {
        distortedImages.push({
          selector: buildSelector(imgEl),
          label: buildLabel(imgEl),
          rect: toBoxRect(ir),
          naturalWidth: 0,
          naturalHeight: 0,
          renderedWidth: round2(ir.width),
          renderedHeight: round2(ir.height),
          broken: true,
          aspectRatioFactor: 0,
        });
        continue;
      }
      if (imgEl.naturalWidth > 0 && imgEl.naturalHeight > 0) {
        const is = getStyle(imgEl);
        const fit = is.objectFit;
        // object-fit: cover / contain / scale-down / none preserve aspect ratio
        if (fit === 'cover' || fit === 'contain' || fit === 'scale-down' || fit === 'none') {
          continue;
        }
        const natRatio = imgEl.naturalWidth / imgEl.naturalHeight;
        const renRatio = ir.width / ir.height;
        const factor = round2(Math.max(natRatio / renRatio, renRatio / natRatio));
        if (factor >= 1.18) {
          distortedImages.push({
            selector: buildSelector(imgEl),
            label: buildLabel(imgEl),
            rect: toBoxRect(ir),
            naturalWidth: imgEl.naturalWidth,
            naturalHeight: imgEl.naturalHeight,
            renderedWidth: round2(ir.width),
            renderedHeight: round2(ir.height),
            broken: false,
            aspectRatioFactor: factor,
          });
        }
      }
    }

    // Detect docked full-height left/right sidebar (`<aside>`/`<nav>`) so whole-viewport L/R margin
    // symmetry is not falsely enforced on asymmetric sidebar + main-content app shells.
    let hasDockedSidebar = false;
    const sidebarCandidates = Array.from(
      rootScope.querySelectorAll<HTMLElement>('aside, nav[aria-label], [role="navigation"]'),
    ).slice(0, 12);
    for (const sb of sidebarCandidates) {
      if (sb.hidden || sb.getAttribute('aria-hidden') === 'true') continue;
      const ss = getStyle(sb);
      if (ss.display === 'none' || ss.visibility === 'hidden' || Number.parseFloat(ss.opacity) < 0.05) continue;
      const sr = getRect(sb);
      if (
        sr.height >= vh * 0.6 &&
        sr.width >= 140 &&
        sr.width <= vw * 0.35 &&
        (sr.left <= 4 || sr.right >= vw - 4)
      ) {
        hasDockedSidebar = true;
        break;
      }
    }

    // 2D Ray-Casting Occlusion Probe (`document.elementsFromPoint`):
    // Detects visible controls/headings covered by a `position: sticky` or `position: fixed` bar.
    const occludedControls: OccludedControlSignal[] = [];
    const stickyFixedBars: Array<{ el: HTMLElement; rect: DOMRect; reason: 'sticky-header' | 'fixed-overlay' }> = [];
    const barCandidates = Array.from(
      rootScope.querySelectorAll<HTMLElement>('header, nav, [role="banner"], body > div, main > div'),
    ).slice(0, 40);
    for (const bc of barCandidates) {
      if (stickyFixedBars.length >= 6) break;
      if (bc.hidden || bc.getAttribute('aria-hidden') === 'true') continue;
      if (bc.matches(OVERLAY_PRUNE_SELECTOR)) continue;
      const bs = getStyle(bc);
      if (bs.position !== 'sticky' && bs.position !== 'fixed') continue;
      if (bs.display === 'none' || bs.visibility === 'hidden' || bs.pointerEvents === 'none') continue;
      if (Number.parseFloat(bs.opacity) < 0.2 || isTransparentBg(bs.backgroundColor)) continue;
      const br = getRect(bc);
      if (br.width < vw * 0.3 || br.height < 24 || br.height > vh * 0.25) continue;
      if (br.bottom <= 0 || br.top >= vh) continue;
      stickyFixedBars.push({
        el: bc,
        rect: br,
        reason: bs.position === 'sticky' ? 'sticky-header' : 'fixed-overlay',
      });
    }

    if (stickyFixedBars.length > 0 && typeof document.elementsFromPoint === 'function') {
      let probed = 0;
      for (let i = 0; i < candidateElements.length && probed < 30 && occludedControls.length < 12; i++) {
        const cand = candidateElements[i];
        if (cand.kind !== 'control' && cand.kind !== 'heading') continue;
        const r = cand.rect;
        for (const bar of stickyFixedBars) {
          if (bar.el === cand.el || bar.el.contains(cand.el) || cand.el.contains(bar.el)) continue;
          const ox = Math.min(r.right, bar.rect.right) - Math.max(r.left, bar.rect.left);
          const oy = Math.min(r.bottom, bar.rect.bottom) - Math.max(r.top, bar.rect.top);
          if (ox < 4 || oy < 4) continue;
          probed++;
          const interL = Math.max(r.left, bar.rect.left);
          const interT = Math.max(r.top, bar.rect.top);
          const interR = Math.min(r.right, bar.rect.right);
          const interB = Math.min(r.bottom, bar.rect.bottom);
          const hitX = Math.max(1, Math.min(vw - 1, (interL + interR) / 2));
          const hitY = Math.max(1, Math.min(vh - 1, (interT + interB) / 2));
          const hits = document.elementsFromPoint(hitX, hitY);
          if (hits.length > 0) {
            const topHit = hits[0];
            if (
              (topHit === bar.el || bar.el.contains(topHit)) &&
              !cand.el.contains(topHit) &&
              topHit !== cand.el
            ) {
              occludedControls.push({
                occluderSelector: buildSelector(bar.el),
                occluderLabel: buildLabel(bar.el),
                occluderRect: toBoxRect(bar.rect),
                occludedSelector: buildSelector(cand.el),
                occludedLabel: buildLabel(cand.el),
                occludedRect: r,
                overlapRect: {
                  left: round2(interL),
                  top: round2(interT),
                  right: round2(interR),
                  bottom: round2(interB),
                  width: round2(ox),
                  height: round2(oy),
                  midX: round2((interL + interR) / 2),
                  midY: round2((interT + interB) / 2),
                },
                overlapDepthPx: round2(Math.min(ox, oy)),
                reason: bar.reason,
              });
            }
          }
          break;
        }
      }
    }

    if (
      horizontalOverflowPx !== undefined ||
      hasDockedSidebar ||
      tableColumnDrifts.length > 0 ||
      distortedImages.length > 0 ||
      occludedControls.length > 0
    ) {
      pageMeta = {
        horizontalOverflowPx,
        horizontalOverflowSelector,
        horizontalOverflowLabel,
        horizontalOverflowRect,
        hasDockedSidebar: hasDockedSidebar || undefined,
        tableColumnDrifts: tableColumnDrifts.length > 0 ? tableColumnDrifts : undefined,
        distortedImages: distortedImages.length > 0 ? distortedImages : undefined,
        occludedControls: occludedControls.length > 0 ? occludedControls : undefined,
      };
    }
  }

  // Container text protrusion, table/list row protrusion, and silent hard-clipping (applies to BOTH base page & overlays)
  const containerOverflows: ContainerOverflowSignal[] = [];
  const MAX_CONTAINER_OVERFLOWS = 40;
  const seenOvPair = new Set<string>();

  const hasScrollableAncestorBetween = (
    el: HTMLElement,
    stopAt: HTMLElement,
    axis: 'x' | 'y',
  ): boolean => {
    let cur = el.parentElement;
    while (cur && cur !== stopAt && cur !== document.documentElement) {
      const s = getStyle(cur);
      const ov = axis === 'x' ? s.overflowX : s.overflowY;
      if (ov === 'auto' || ov === 'scroll' || ov === 'hidden' || ov === 'clip') {
        return true;
      }
      cur = cur.parentElement;
    }
    return false;
  };

  const findEnclosingCard = (el: HTMLElement): HTMLElement | null => {
    let cur = el.parentElement;
    while (cur && cur !== rootScope && cur !== document.documentElement) {
      if (detectedCardSet.has(cur)) return cur;
      cur = cur.parentElement;
    }
    return detectedCardSet.has(rootScope) ? rootScope : null;
  };

  const recordOverflow = (sig: ContainerOverflowSignal) => {
    if (containerOverflows.length >= MAX_CONTAINER_OVERFLOWS) return;
    const key = `${sig.kind}|${sig.containerSelector}|${sig.offenderSelector}|${sig.direction}`;
    if (seenOvPair.has(key)) return;
    seenOvPair.add(key);
    containerOverflows.push(sig);
  };

  // Probe A: Table / grid row protrusion past <table> or enclosing non-scrolling card
  const ovTables = Array.from(rootScope.querySelectorAll<HTMLElement>('table, [role="grid"]')).slice(0, 4);
  for (const tbl of ovTables) {
    if (containerOverflows.length >= MAX_CONTAINER_OVERFLOWS) break;
    if (!isVisibleWithinClippingAncestors(tbl)) continue;
    const tblRect = getRect(tbl);
    if (tblRect.width < 80 || tblRect.height < 24) continue;
    const tblStyle = getStyle(tbl);
    const tblSel = buildSelector(tbl);
    const tblLabel = buildLabel(tbl);

    const enclosingCard = findEnclosingCard(tbl);
    const cardScrollBlockedX = enclosingCard
      ? hasScrollableAncestorBetween(tbl, enclosingCard, 'x') ||
        getStyle(enclosingCard).overflowX === 'auto' ||
        getStyle(enclosingCard).overflowX === 'scroll'
      : true;
    const cardRect = enclosingCard && !cardScrollBlockedX ? getRect(enclosingCard) : null;
    const cardSel = enclosingCard && cardRect ? buildSelector(enclosingCard) : '';
    const cardLabel = enclosingCard && cardRect ? buildLabel(enclosingCard) : '';

    // Check if table itself extends beyond non-scrolling enclosing card
    if (enclosingCard && cardRect) {
      const tblOverCard = round2(tblRect.right - cardRect.right);
      if (tblOverCard > 2.5) {
        recordOverflow({
          kind: 'row-protrusion',
          containerSelector: cardSel,
          containerLabel: cardLabel,
          containerRect: toBoxRect(cardRect),
          offenderSelector: tblSel,
          offenderLabel: tblLabel,
          offenderRect: toBoxRect(tblRect),
          direction: 'right',
          overflowPx: tblOverCard,
        });
      }
    }

    const rows = Array.from(tbl.querySelectorAll<HTMLElement>('tr, [role="row"]')).slice(0, maxRowsPerTable);
    for (const row of rows) {
      if (containerOverflows.length >= MAX_CONTAINER_OVERFLOWS) break;
      const rr = getRect(row);
      if (rr.width < 10 || rr.height < 10) continue;
      if (tblStyle.overflowX !== 'auto' && tblStyle.overflowX !== 'scroll') {
        const rowOverTbl = round2(rr.right - tblRect.right);
        if (rowOverTbl > 2.5) {
          recordOverflow({
            kind: 'row-protrusion',
            containerSelector: tblSel,
            containerLabel: tblLabel,
            containerRect: toBoxRect(tblRect),
            offenderSelector: buildSelector(row),
            offenderLabel: buildLabel(row),
            offenderRect: toBoxRect(rr),
            direction: 'right',
            overflowPx: rowOverTbl,
          });
        }
      }
      if (enclosingCard && cardRect) {
        const rowOverCard = round2(rr.right - cardRect.right);
        if (rowOverCard > 2.5 && tblRect.right <= cardRect.right + 2.5) {
          recordOverflow({
            kind: 'row-protrusion',
            containerSelector: cardSel,
            containerLabel: cardLabel,
            containerRect: toBoxRect(cardRect),
            offenderSelector: buildSelector(row),
            offenderLabel: buildLabel(row),
            offenderRect: toBoxRect(rr),
            direction: 'right',
            overflowPx: rowOverCard,
          });
        }
      }
    }
  }

  // Probe B: Plain text nodes visibly protruding outside card, section, or table cell (`overflow: visible`)
  const textBoxes: HTMLElement[] = [];
  const textBoxSet = new Set<HTMLElement>();
  const addTextBox = (el: HTMLElement) => {
    if (textBoxes.length >= 90 || textBoxSet.has(el)) return;
    if (!isVisibleWithinClippingAncestors(el)) return;
    textBoxSet.add(el);
    textBoxes.push(el);
  };
  for (const card of detectedCardSet) {
    if (textBoxes.length >= 30) break;
    addTextBox(card);
  }
  const semanticBlocks = Array.from(
    rootScope.querySelectorAll<HTMLElement>(
      '[data-slot="card"], article, section, [role="region"], .ant-card, .MuiCard-root, .el-card',
    ),
  ).slice(0, 30);
  for (const blk of semanticBlocks) {
    if (textBoxes.length >= 50) break;
    const br = getRect(blk);
    if (br.width >= 80 && br.height >= 24 && br.width < vw * 0.96) {
      addTextBox(blk);
    }
  }
  for (const tbl of ovTables) {
    const cells = Array.from(tbl.querySelectorAll<HTMLElement>('td, th, [role="cell"], [role="columnheader"]')).slice(0, 24);
    for (const cell of cells) {
      addTextBox(cell);
    }
  }

  let totalTextNodesScanned = 0;
  for (const box of textBoxes) {
    if (containerOverflows.length >= MAX_CONTAINER_OVERFLOWS || totalTextNodesScanned >= 180) break;
    const bs = getStyle(box);
    const checkRight = bs.overflowX === 'visible';
    const checkBottom = bs.overflowY === 'visible';
    if (!checkRight && !checkBottom) continue;

    const br = getRect(box);
    if (br.width < 24 || br.height < 14) continue;
    const boxSel = buildSelector(box);
    const boxLabel = buildLabel(box);
    const boxRect = toBoxRect(br);

    const tw = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
    let tNode = tw.nextNode();
    let perBoxScanned = 0;
    const range = document.createRange();

    while (tNode && perBoxScanned < 32 && totalTextNodesScanned < 180) {
      const val = tNode.nodeValue?.trim() ?? '';
      if (val.length >= 2) {
        const parentEl = tNode.parentElement;
        if (parentEl && !SKIP_TAGS.has(parentEl.tagName)) {
          const ps = getStyle(parentEl);
          if (ps.display !== 'none' && ps.visibility !== 'hidden') {
            perBoxScanned++;
            totalTextNodesScanned++;
            try {
              range.selectNodeContents(tNode);
              const tr = range.getBoundingClientRect();
              if (tr.width >= 4 && tr.height >= 4) {
                const overR = round2(tr.right - br.right);
                const overB = round2(tr.bottom - br.bottom);
                if (checkRight && overR > 2.5 && !hasScrollableAncestorBetween(parentEl, box, 'x')) {
                  // Also check parentEl itself doesn't clip/scroll its own text
                  if (ps.overflowX === 'visible') {
                    recordOverflow({
                      kind: 'text-protrusion',
                      containerSelector: boxSel,
                      containerLabel: boxLabel,
                      containerRect: boxRect,
                      offenderSelector: buildSelector(parentEl),
                      offenderLabel: buildLabel(parentEl),
                      offenderRect: toBoxRect(tr),
                      direction: 'right',
                      overflowPx: overR,
                    });
                  }
                } else if (checkBottom && overB > 3 && !hasScrollableAncestorBetween(parentEl, box, 'y')) {
                  if (ps.overflowY === 'visible') {
                    recordOverflow({
                      kind: 'text-protrusion',
                      containerSelector: boxSel,
                      containerLabel: boxLabel,
                      containerRect: boxRect,
                      offenderSelector: buildSelector(parentEl),
                      offenderLabel: buildLabel(parentEl),
                      offenderRect: toBoxRect(tr),
                      direction: 'bottom',
                      overflowPx: overB,
                    });
                  }
                }
              }
            } catch {
              // Ignore range errors on detached/special text nodes
            }
          }
        }
      }
      tNode = tw.nextNode();
    }
  }

  // Probe C: Silent hard-clipping (`overflow: hidden|clip` WITHOUT `text-overflow: ellipsis` or `-webkit-line-clamp`)
  const clipCandidates = Array.from(
    rootScope.querySelectorAll<HTMLElement>(
      'td, th, [role="cell"], [role="columnheader"], p, span, div, li, a, h1, h2, h3',
    ),
  );
  let clipScanned = 0;
  for (const el of clipCandidates) {
    if (containerOverflows.length >= MAX_CONTAINER_OVERFLOWS || clipScanned >= 120) break;
    if (SKIP_TAGS.has(el.tagName)) continue;
    if (el.getAttribute('role') === 'list' || el.getAttribute('role') === 'listbox') continue;
    const s = getStyle(el);
    const clipsX = s.overflowX === 'hidden' || s.overflowX === 'clip';
    const clipsY = s.overflowY === 'hidden' || s.overflowY === 'clip';
    if (!clipsX && !clipsY) continue;
    if (s.display === 'none' || s.visibility === 'hidden') continue;

    const r = getRect(el);
    // Exempt sr-only / collapsed / tiny decorative boxes
    if (r.width < 24 || r.height < 16) continue;
    if (!isVisibleWithinClippingAncestors(el)) continue;

    // Only inspect leaf text elements, table cells, or explicit cards (avoids flagging virtual-list/carousel wrappers)
    const isCell = el.tagName === 'TD' || el.tagName === 'TH' || el.getAttribute('role') === 'cell';
    const isCard = detectedCardSet.has(el);
    const isLeafText =
      el.children.length === 0 ||
      (el.children.length <= 3 && !el.querySelector('div, section, article, table, ul, ol, button, input'));
    if (!isCell && !isCard && !isLeafText) continue;

    // Skip elements containing intentional scrollable/virtual list children
    if (isCard && el.querySelector('[role="list"], [role="listbox"], table')) continue;

    const text = (el.textContent ?? '').replace(/\s+/g, ' ').trim();
    if (text.length < 2) continue;

    clipScanned++;
    const lineClampVal = Number.parseInt(
      (s as unknown as Record<string, string>).webkitLineClamp ?? '0',
      10,
    );
    const hasLineClamp = Number.isFinite(lineClampVal) && lineClampVal > 0;
    const hasEllipsis = s.textOverflow === 'ellipsis';

    const overW = round2(el.scrollWidth - el.clientWidth);
    const overH = round2(el.scrollHeight - el.clientHeight);
    if (clipsX && overW > 2.5 && !hasEllipsis && !hasLineClamp) {
      const boxRect = toBoxRect(r);
      const sel = buildSelector(el);
      const lbl = buildLabel(el);
      recordOverflow({
        kind: 'silent-clip',
        containerSelector: sel,
        containerLabel: lbl,
        containerRect: boxRect,
        offenderSelector: sel,
        offenderLabel: lbl,
        offenderRect: boxRect,
        direction: 'right',
        overflowPx: overW,
      });
    } else if (clipsY && overH > 4.5 && !hasLineClamp && el.tagName !== 'SPAN') {
      const boxRect = toBoxRect(r);
      const sel = buildSelector(el);
      const lbl = buildLabel(el);
      recordOverflow({
        kind: 'silent-clip',
        containerSelector: sel,
        containerLabel: lbl,
        containerRect: boxRect,
        offenderSelector: sel,
        offenderLabel: lbl,
        offenderRect: boxRect,
        direction: 'bottom',
        overflowPx: overH,
      });
    }
  }

  if (containerOverflows.length > 0) {
    pageMeta = {
      ...pageMeta,
      containerOverflows,
    };
  }

  return {
    viewport: { width: vw, height: vh },
    atoms,
    pageMeta,
    stats: {
      domNodesVisited,
      prunedSubtrees,
      tableRowsSampled,
      virtualItemsSampled,
      extractTimeMs: round2(performance.now() - start),
    },
  };
}
