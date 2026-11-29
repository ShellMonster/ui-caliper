import type {
  AtomKind,
  BoxRect,
  ContainerOverflowSignal,
  DistortedImageSignal,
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

  const DEFAULT_CARD_SELECTOR = [
    '[data-slot="card"]',
    '.ant-card',
    '.MuiCard-root',
    '.MuiPaper-root',
    '.el-card',
    'article',
    'fieldset',
    '[role="region"]',
    ...customCardSelectors,
  ].join(', ');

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
    if (rect.width < 160 || rect.height < 60) return false;
    if (rect.width >= vw * 0.96 && rect.height >= vh * 0.9) return false;
    if (el.matches(DEFAULT_CARD_SELECTOR)) return true;
    if (el.tagName !== 'DIV' && el.tagName !== 'SECTION') return false;
    // Generic visual card heuristic for frameworks without semantic card attributes:
    // rounded box with visible border or elevation shadow and distinct surface background
    const radius = Number.parseFloat(style.borderTopLeftRadius) || 0;
    if (radius < 4) return false;
    const hasBorder =
      (Number.parseFloat(style.borderTopWidth) || 0) >= 1 &&
      (Number.parseFloat(style.borderBottomWidth) || 0) >= 1 &&
      style.borderTopStyle !== 'none';
    const hasShadow = style.boxShadow !== 'none' && style.boxShadow.length > 4;
    if (!hasBorder && !hasShadow) return false;
    if (isTransparentBg(style.backgroundColor)) return false;
    // Exclude small form control wrappers and buttons
    if (rect.height <= 56) return false;
    // Require at least 2 child elements or a heading/control inside so empty decorative boxes aren't treated as cards
    return el.children.length >= 2;
  };

  const looksLikeVisualPill = (
    el: HTMLElement,
    rect: DOMRect,
    style: CSSStyleDeclaration,
  ): boolean => {
    if (rect.height < 18 || rect.height > 44 || rect.width < 28 || rect.width > 260) return false;
    if (el.tagName !== 'SPAN' && el.tagName !== 'DIV' && el.tagName !== 'A' && el.tagName !== 'LABEL') {
      return false;
    }
    const radius = Number.parseFloat(style.borderTopLeftRadius) || 0;
    if (radius < Math.min(8, rect.height * 0.35)) return false;
    const hasBorder =
      (Number.parseFloat(style.borderTopWidth) || 0) >= 1 &&
      (Number.parseFloat(style.borderBottomWidth) || 0) >= 1 &&
      style.borderTopStyle !== 'none';
    const hasBg = !isTransparentBg(style.backgroundColor);
    if (!hasBorder && !hasBg) return false;
    const rawText = (el.textContent ?? '').replace(/\s+/g, ' ').trim();
    if (!rawText || rawText.length > 24) return false;
    // Exclude containers that wrap inputs or multiple nested controls
    if (el.querySelector('input, select, textarea, button')) return false;
    return true;
  };

  const isSegmentedTrack = (el: HTMLElement, rect: DOMRect): boolean => {
    if (rect.height < 24 || rect.height > 46 || rect.width < 48) return false;
    if (el.getAttribute('data-segmented-control') === 'true') return true;
    if (el.getAttribute('role') !== 'group') return false;
    const directBtns = Array.from(el.children).filter(
      (c) => c.tagName === 'BUTTON' && c.hasAttribute('aria-pressed'),
    );
    return directBtns.length >= 2 && directBtns.length === el.children.length;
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
      rootScope = document.querySelector<HTMLElement>('main') ?? document.body;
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

      rootScope =
        overlays.length > 0
          ? overlays[overlays.length - 1]
          : document.querySelector<HTMLElement>('main') ?? document.body;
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
    rect: BoxRect;
  }> = [];
  const seenAtomElements = new Set<HTMLElement>();

  // When isolating an explicit overlay container (dropdown/menu/popover/dialog/tab-panel),
  // record the container surface itself as a card so child overflow & padding rules work inside the layer.
  if (
    hasExplicitRoot &&
    rootScope !== document.body &&
    rootScope !== document.documentElement &&
    rootScope.tagName !== 'MAIN'
  ) {
    const rootRect = getRect(rootScope);
    const rootStyle = getStyle(rootScope);
    if (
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
      candidateElements.push({
        el,
        kind: 'control',
        subKind: 'button',
        isPillCandidate: isOptionPill || undefined,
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
        candidateElements.push({
          el,
          kind: 'control',
          subKind: 'pill',
          isPillCandidate: true,
          rect: toBoxRect(rect),
        });
        return;
      }
      // Form <label> elements (not wrapping an input/button, single-line height)
      if (
        el.tagName === 'LABEL' &&
        !seenAtomElements.has(el) &&
        rect.height >= 14 &&
        rect.height <= 42 &&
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

    // Climb from borderless inner <input> to its bordered visual wrapper (Combobox / DatePicker / NumberField / Icon Input)
    let visualEl: HTMLElement = el;
    let visualRect: DOMRect = rect;
    if (isInput) {
      const hasBorder =
        (Number.parseFloat(style.borderTopWidth) || 0) > 0 &&
        (Number.parseFloat(style.borderBottomWidth) || 0) > 0 &&
        style.borderTopStyle !== 'none';
      if (!hasBorder && el.parentElement) {
        const ps = getStyle(el.parentElement);
        const pr = getRect(el.parentElement);
        const parentHasBorder =
          (Number.parseFloat(ps.borderTopWidth) || 0) > 0 &&
          (Number.parseFloat(ps.borderBottomWidth) || 0) > 0 &&
          ps.borderTopStyle !== 'none';
        if (parentHasBorder && pr.height >= 24 && pr.height <= 46) {
          visualEl = el.parentElement;
          visualRect = pr;
        }
      }
    }

    if (visualRect.height < 20 || visualRect.height > 56 || visualRect.width < 24) return;
    if (seenAtomElements.has(visualEl)) return;

    const btnText = isButton ? (visualEl.textContent ?? '').replace(/\s+/g, ' ').trim() : '';
    const isButtonPill =
      isButton &&
      btnText.length > 0 &&
      btnText.length <= 32 &&
      visualRect.height <= 52 &&
      visualRect.width <= 320;

    seenAtomElements.add(visualEl);
    candidateElements.push({
      el: visualEl,
      kind: 'control',
      subKind: isButton ? 'button' : 'field',
      isPillCandidate: isButtonPill || undefined,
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

  // Measure rendered text lines inside short single-line controls via read-only Range.getClientRects()
  const countTextLines = (el: HTMLElement): number | undefined => {
    const raw = (el.textContent ?? '').replace(/\s+/g, ' ').trim();
    if (!raw || raw.length > 32) return undefined;
    try {
      const range = document.createRange();
      const lineTops: number[] = [];
      const tw = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      let node = tw.nextNode();
      let visited = 0;
      while (node && visited < 16) {
        visited++;
        if (node.nodeValue && node.nodeValue.trim().length > 0) {
          range.selectNodeContents(node);
          const rects = range.getClientRects();
          for (let i = 0; i < rects.length; i++) {
            const r = rects[i];
            if (r.width < 2 || r.height < 4) continue;
            if (!lineTops.some((t) => Math.abs(t - r.top) <= 4)) {
              lineTops.push(r.top);
            }
          }
        }
        node = tw.nextNode();
      }
      return lineTops.length > 1 ? lineTops.length : undefined;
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
        if (clipsY && padTop >= -0.5 && padTop <= 1.5 && pr.height < rect.height + 16) {
          return { edge: 'top', containerRect: toBoxRect(pr) };
        }
        if (clipsY && padBottom >= -0.5 && padBottom <= 1.5 && pr.height < rect.height + 16) {
          return { edge: 'bottom', containerRect: toBoxRect(pr) };
        }
        if (clipsX && padLeft >= -0.5 && padLeft <= 1.5 && pr.width < rect.width + 16) {
          return { edge: 'left', containerRect: toBoxRect(pr) };
        }
        if (clipsX && padRight >= -0.5 && padRight <= 1.5 && pr.width < rect.width + 16) {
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
      const ancId = elToAtomId.get(parent);
      if (ancId) {
        ancestorAtomIds.push(ancId);
        if (sawScrollBetween) insideScrollWrapper = true;
      } else {
        const ps = getStyle(parent);
        if (
          ps.overflowX === 'auto' ||
          ps.overflowX === 'scroll' ||
          ps.overflowY === 'auto' ||
          ps.overflowY === 'scroll'
        ) {
          sawScrollBetween = true;
        }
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
      inNavContainer: Boolean(item.el.closest('nav, [role="navigation"]')) || undefined,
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
    const tableColumnDrifts: TableColumnDriftSignal[] = [];
    const tables = Array.from(rootScope.querySelectorAll<HTMLTableElement>('table')).slice(0, 4);
    for (const tbl of tables) {
      const tr = getRect(tbl);
      if (tr.width < 120 || tr.height < 40 || !isVisibleWithinClippingAncestors(tbl)) continue;
      const headerRow = tbl.querySelector('thead tr') ?? tbl.querySelector('tr');
      const bodyRow = tbl.querySelector('tbody tr') ?? tbl.querySelectorAll('tr')[1];
      if (!headerRow || !bodyRow || headerRow === bodyRow) continue;
      const ths = Array.from(headerRow.children).filter(
        (c): c is HTMLTableCellElement => c.tagName === 'TH' || c.tagName === 'TD',
      );
      const tds = Array.from(bodyRow.children).filter(
        (c): c is HTMLTableCellElement => c.tagName === 'TD' || c.tagName === 'TH',
      );
      if (ths.length === 0 || ths.length !== tds.length || ths.length > 12) continue;
      if (ths.some((c) => c.colSpan > 1) || tds.some((c) => c.colSpan > 1)) continue;

      const tblSel = buildSelector(tbl);
      const tblLabel = buildLabel(tbl);
      for (let ci = 0; ci < ths.length; ci++) {
        const hr = getRect(ths[ci]);
        const cr = getRect(tds[ci]);
        if (hr.width < 8 || cr.width < 8) continue;
        const leftDeltaPx = round2(cr.left - hr.left);
        const rightDeltaPx = round2(cr.right - hr.right);
        if (Math.max(Math.abs(leftDeltaPx), Math.abs(rightDeltaPx)) >= 2) {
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

    if (
      horizontalOverflowPx !== undefined ||
      tableColumnDrifts.length > 0 ||
      distortedImages.length > 0
    ) {
      pageMeta = {
        horizontalOverflowPx,
        horizontalOverflowSelector,
        horizontalOverflowLabel,
        horizontalOverflowRect,
        tableColumnDrifts: tableColumnDrifts.length > 0 ? tableColumnDrifts : undefined,
        distortedImages: distortedImages.length > 0 ? distortedImages : undefined,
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
