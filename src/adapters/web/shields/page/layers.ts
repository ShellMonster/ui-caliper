import type {
  IsolateOtherOverlaySurfacesArgs,
  IsolateOtherOverlaySurfacesResult,
  IsolateWatermarkArgs,
  ScrimCandidate,
} from '../types.js';

export async function isolateOtherOverlaySurfacesInBrowser(args: IsolateOtherOverlaySurfacesArgs): Promise<IsolateOtherOverlaySurfacesResult> {
  const currentSurface = args.currentSurfaceSelector
    ? document.querySelector<HTMLElement>(args.currentSurfaceSelector)
    : null;
  if (args.currentSurfaceSelector && !currentSurface) return 'layer-isolation-failed';
  const SKIP_TAGS = new Set(['HTML', 'HEAD', 'BODY']);

  const buildStructuralPath = (el: Element): string => {
    const parts: string[] = [];
    let current: Element | null = el;
    while (current && current !== document.documentElement) {
      const parent: Element | null = current.parentElement;
      const tag = current.tagName.toLowerCase();
      if (!parent) {
        parts.unshift(tag);
        break;
      }
      const siblings = Array.from(parent.children);
      const index = siblings.indexOf(current) + 1;
      parts.unshift(`${tag}:nth-child(${index})`);
      current = parent;
    }
    if (parts.length > 0 && parts[0] !== 'html') {
      parts.unshift('html');
    }
    return parts.join(' > ');
  };

  const targets = new Set<Element>();
  for (const selector of args.knownSurfaceSelectors) {
    if (!selector || typeof selector !== 'string') continue;
    let matched: NodeListOf<Element>;
    try {
      matched = document.querySelectorAll(selector);
    } catch {
      continue;
    }
    for (const element of matched) {
      if (SKIP_TAGS.has(element.tagName)) continue;
      if (currentSurface && (element === currentSurface || element.contains(currentSurface))) {
        continue;
      }
      if (element.getAttribute('data-lrp-overlay-shell') === 'backdrop') return 'backdrop';
      targets.add(element);
    }
  }

  const masks = (window as Window & { __lrpScrims?: ScrimCandidate[] }).__lrpScrims;
  if (masks?.length) {
    if (masks.length > 32) return 'backdrop';
    const remaining = masks
      .filter(({ mask, pseudo }) => {
        if (!mask.isConnected) return false;
        const style = getComputedStyle(mask, pseudo);
        if (style.visibility === 'hidden' || style.opacity === '0') return false;
        const shell = mask.closest('[data-lrp-overlay-shell]');
        return !shell || !targets.has(shell);
      })
      .map(({ mask, pseudo, bounds }) => ({
        mask,
        pseudo,
        bounds: bounds ?? mask.getBoundingClientRect(),
      }));
    if (remaining.length && args.probes.length > 64) return 'backdrop';
    const rules: string[] = [];
    const paintedHosts = new Set(remaining.filter((item) => !item.pseudo).map((item) => item.mask));
    for (const { mask, pseudo } of remaining) {
      if (!pseudo) continue;
      const path = buildStructuralPath(mask);
      const box = mask.getBoundingClientRect();
      const competingHost =
        !paintedHosts.has(mask) &&
        getComputedStyle(mask).pointerEvents !== 'none' &&
        args.probes.some(
          ({ rect }) =>
            rect.midX >= box.left &&
            rect.midX < box.right &&
            rect.midY >= box.top &&
            rect.midY < box.bottom,
        );
      if (competingHost) {
        rules.push(
          `${path} { pointer-events: none !important; }`,
          `${path} > * { pointer-events: auto !important; }`,
        );
      }
      if (competingHost || getComputedStyle(mask, pseudo).pointerEvents === 'none') {
        rules.push(`${path}${pseudo} { pointer-events: auto !important; }`);
      }
    }
    const probeStyle = rules.length ? document.createElement('style') : null;
    try {
      if (probeStyle) {
        probeStyle.textContent = rules.join('\n');
        (document.head ?? document.documentElement).appendChild(probeStyle);
        if (
          remaining.some(
            ({ mask, pseudo }) => pseudo && getComputedStyle(mask, pseudo).pointerEvents === 'none',
          )
        ) {
          return 'backdrop';
        }
      }
      const MAX_SHADOW_DEPTH = 6;
      const MAX_COMPOSED_HOPS = 48;
      const getComposedParent = (el: Element): Element | null => {
        const assignedSlot = (el as HTMLElement & { assignedSlot?: HTMLSlotElement | null })
          .assignedSlot;
        if (assignedSlot instanceof Element) return assignedSlot;
        if (el.parentElement) return el.parentElement;
        const root = el.getRootNode();
        if (root instanceof ShadowRoot) return root.host;
        return null;
      };
      const isComposedDescendantOrSame = (ancestor: Element, node: Element): boolean => {
        if (ancestor === node) return true;
        let cur: Element | null = node;
        let hops = 0;
        while (cur && hops < MAX_COMPOSED_HOPS) {
          if (cur === ancestor) return true;
          cur = getComposedParent(cur);
          hops++;
        }
        return cur ? ancestor.contains(cur) : false;
      };
      const getPiercedStackAt = (x: number, y: number): Element[] => {
        const raw = document.elementsFromPoint(x, y);
        const seen = new Set<Element>();
        const out: Element[] = [];
        const pushWithShadow = (el: Element, depth: number) => {
          if (
            el.shadowRoot &&
            typeof el.shadowRoot.elementsFromPoint === 'function' &&
            depth < MAX_SHADOW_DEPTH
          ) {
            const innerHits = el.shadowRoot.elementsFromPoint(x, y);
            for (const inner of innerHits) {
              if (inner !== el) pushWithShadow(inner, depth + 1);
            }
          }
          if (!seen.has(el)) {
            seen.add(el);
            out.push(el);
          }
        };
        for (const el of raw) {
          pushWithShadow(el, 0);
        }
        return out;
      };
      const safeMatches = (el: Element, cssSelector: string): boolean => {
        if (!cssSelector) return false;
        try {
          return el.matches(cssSelector);
        } catch {
          return false;
        }
      };
      const matchesPiercedSelector = (node: Element, rawSelector: string): boolean => {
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
      };
      for (const { selector, rect } of args.probes) {
        const overlapping = remaining.filter(
          ({ bounds: r }) =>
            r.right > rect.left &&
            r.left < rect.right &&
            r.bottom > rect.top &&
            r.top < rect.bottom,
        );
        if (!overlapping.length) continue;
        const stack = getPiercedStackAt(rect.midX, rect.midY);
        if (stack.length > 256) return 'backdrop';
        const hits = stack.filter((node) => matchesPiercedSelector(node, selector));
        if (hits.length !== 1) return 'backdrop';
        const controlIndex = stack.indexOf(hits[0]);
        for (const { mask, pseudo } of overlapping) {
          if (!pseudo && isComposedDescendantOrSame(mask, hits[0])) continue;
          if (stack.indexOf(mask) < controlIndex) return 'backdrop';
        }
      }
    } finally {
      probeStyle?.remove();
    }
  }

  if (targets.size === 0) return 'none';

  const selectors = Array.from(targets, buildStructuralPath).filter(Boolean);
  const win = window as unknown as {
    __lrpLayerPixelShields?: Record<string, HTMLStyleElement[]>;
  };
  const injectedStyles: HTMLStyleElement[] = [];
  try {
    if (!win.__lrpLayerPixelShields) win.__lrpLayerPixelShields = {};
    win.__lrpLayerPixelShields[args.shieldId] = injectedStyles;
    const styleEl = document.createElement('style');
    styleEl.setAttribute('data-lrp-layer-pixel-shield', args.shieldId);
    styleEl.textContent = `${selectors.join(',\n')} {
  visibility: hidden !important;
  opacity: 0 !important;
  pointer-events: none !important;
}`;
    (document.head ?? document.documentElement).appendChild(styleEl);
    injectedStyles.push(styleEl);
  } catch (err) {
    for (const styleEl of injectedStyles) {
      styleEl.remove();
    }
    if (win.__lrpLayerPixelShields) {
      delete win.__lrpLayerPixelShields[args.shieldId];
    }
    throw err;
  }

  await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  for (const target of targets) {
    const style = getComputedStyle(target);
    if (style.visibility !== 'hidden' || style.opacity !== '0') return 'layer-isolation-failed';
  }
  return 'isolated';
}

/**
 * Strictly self-contained browser helper: removes ONLY the temporary stylesheet registered for a layer pixel shield.
 */
export function restoreOtherOverlaySurfacesInBrowser(args: IsolateWatermarkArgs): void {
  const win = window as unknown as {
    __lrpLayerPixelShields?: Record<string, HTMLStyleElement[]>;
  };
  const styles = win.__lrpLayerPixelShields?.[args.shieldId];
  if (!Array.isArray(styles)) return;
  for (const styleEl of styles) {
    if (styleEl && styleEl.parentNode) {
      styleEl.remove();
    }
  }
  delete win.__lrpLayerPixelShields![args.shieldId];
}
