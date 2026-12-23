import type { Page } from 'playwright';
import type { VisualAtom } from '../../core/types/atom.js';

export interface ScrimCandidate {
  mask: Element;
  pseudo?: string;
  bounds?: DOMRect;
}

export interface LayerPixelIsolationPlan {
  readonly knownSurfaceSelectors: readonly string[];
  readonly currentSurfaceSelector?: string;
}

/**
 * Strictly self-contained browser helper (W1.2 / H5 / H6 / H7):
 * Detects fullscreen `pointer-events: none` tiled/rotated watermark overlays without mutating
 * any attribute or inline style on watermark DOM nodes (defeating anti-tamper `MutationObserver`s),
 * injects a structural-path `<style data-lrp-wm-shield="<shieldId>">` into `<head>` (and matching
 * open shadowRoots), and registers every injected `<style>` node reference under
 * `window.__lrpWmShields[args.shieldId]` for exact O(k) cleanup without a secondary DOM scan.
 */
export function isolateWatermarkOverlaysInBrowser(args: {
  readonly shieldId: string;
}): { readonly isolatedCount: number } {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  if (vw < 100 || vh < 100) return { isolatedCount: 0 };

  const SKIP_TAGS = new Set([
    'HTML',
    'HEAD',
    'BODY',
    'STYLE',
    'SCRIPT',
    'LINK',
    'META',
    'NOSCRIPT',
    'TEMPLATE',
    'TITLE',
  ]);

  const SKIP_LEAF_STYLE_TAGS = new Set([
    'PATH',
    'G',
    'CIRCLE',
    'ELLIPSE',
    'RECT',
    'LINE',
    'POLYLINE',
    'POLYGON',
    'DEFS',
    'CLIPPATH',
    'MASK',
    'USE',
    'SYMBOL',
    'LINEARGRADIENT',
    'RADIALGRADIENT',
    'STOP',
    'TEXT',
    'TSPAN',
    'OPTION',
    'OPTGROUP',
    'COL',
    'COLGROUP',
    'BR',
    'HR',
    'WBR',
    'INPUT',
    'BUTTON',
    'A',
    'IMG',
    'LABEL',
    'TH',
    'TD',
    'TR',
    'THEAD',
    'TBODY',
    'TFOOT',
    'P',
    'H1',
    'H2',
    'H3',
    'H4',
    'H5',
    'H6',
    'LI',
    'UL',
    'OL',
    'CODE',
    'PRE',
    'B',
    'I',
    'EM',
    'STRONG',
    'SMALL',
    'TEXTAREA',
    'SELECT',
  ]);

  const WM_SEMANTIC_RE = /(watermark|water[-_]?mark|\bwm[-_]|anti[-_]?leak|水印)/i;

  const isTransparentBg = (bg: string): boolean => {
    if (!bg || bg === 'transparent' || bg === 'rgba(0, 0, 0, 0)') return true;
    const m = bg.match(
      /rgba?\(\s*[\d.]+\s*[,\s]\s*[\d.]+\s*[,\s]\s*[\d.]+(?:\s*[,/]\s*([\d.]+%?))?\s*\)/i,
    );
    if (!m) return false;
    if (m[1] === undefined) return false;
    const a = m[1].endsWith('%') ? Number.parseFloat(m[1]) / 100 : Number.parseFloat(m[1]);
    return Number.isFinite(a) && a < 0.01;
  };

  const hasRotation = (tf: string): boolean => {
    if (!tf || tf === 'none' || !tf.startsWith('matrix(')) return false;
    const nums = tf
      .slice(7, -1)
      .split(',')
      .map((v) => Number.parseFloat(v.trim()));
    return (
      nums.length === 6 &&
      nums.every((n) => Number.isFinite(n)) &&
      (Math.abs(nums[1]) > 1e-3 || Math.abs(nums[2]) > 1e-3)
    );
  };

  const hasWatermarkSemanticClue = (el: Element): boolean => {
    const checkEl = (node: Element | null): boolean => {
      if (!node) return false;
      const cls =
        typeof (node as HTMLElement).className === 'string'
          ? (node as HTMLElement).className
          : node.getAttribute('class') ?? '';
      const id = node.id ?? '';
      const aria = node.getAttribute('aria-label') ?? '';
      if (WM_SEMANTIC_RE.test(`${id} ${cls} ${aria}`)) return true;
      const attrs = node.attributes;
      for (let ai = 0; ai < attrs.length; ai++) {
        const a = attrs[ai];
        if (a.name.startsWith('data-') && WM_SEMANTIC_RE.test(`${a.name} ${a.value}`)) {
          return true;
        }
      }
      return false;
    };
    return checkEl(el) || checkEl(el.parentElement);
  };

  const buildStructuralPath = (el: Element, root: Document | ShadowRoot): string => {
    const parts: string[] = [];
    let cur: Element | null = el;
    while (cur && cur !== document.documentElement) {
      const tag = cur.tagName.toLowerCase();
      const parent: Element | null = cur.parentElement;
      if (!parent) {
        if (cur.parentNode === root && root instanceof ShadowRoot) {
          const sibs = Array.from(root.children);
          const idx = sibs.indexOf(cur) + 1;
          parts.unshift(`:host > ${tag}:nth-child(${idx})`);
        } else {
          parts.unshift(tag);
        }
        break;
      }
      const sibs = Array.from(parent.children);
      const idx = sibs.indexOf(cur) + 1;
      parts.unshift(`${tag}:nth-child(${idx})`);
      cur = parent;
    }
    if (root === document && parts.length > 0 && parts[0] !== 'html') {
      parts.unshift('html');
    }
    return parts.join(' > ');
  };

  const selectorsByRoot = new Map<Document | ShadowRoot, string[]>();
  const matchedSet = new Set<Element>();
  let totalScanned = 0;
  const MAX_SCAN = 30000;

  const scanRoot = (root: Document | ShadowRoot) => {
    const all = root.querySelectorAll('*');
    for (let i = 0; i < all.length && totalScanned < MAX_SCAN; i++) {
      const el = all[i];
      const upperTag = el.tagName.toUpperCase();
      if (SKIP_TAGS.has(upperTag)) continue;
      if (el.hasAttribute('data-spatial-redline-layer')) continue;

      if (el instanceof HTMLElement && el.shadowRoot) {
        scanRoot(el.shadowRoot);
      }

      if (SKIP_LEAF_STYLE_TAGS.has(upperTag)) continue;
      totalScanned++;

      const style = window.getComputedStyle(el);
      if (
        style.display === 'none' ||
        style.visibility === 'hidden' ||
        Number.parseFloat(style.opacity) < 0.005
      ) {
        continue;
      }
      if (style.pointerEvents !== 'none') continue;
      if (style.position !== 'fixed' && style.position !== 'absolute') continue;
      const zVal = Number.parseInt(style.zIndex, 10);
      if (Number.isFinite(zVal) && zVal < 0) continue;
      const isForeground =
        (Number.isFinite(zVal) && zVal >= 1) ||
        ((style.zIndex === 'auto' || zVal === 0) &&
          (style.position === 'fixed' || el.previousElementSibling !== null));
      if (!isForeground) continue;

      const rect = el.getBoundingClientRect();
      if (rect.width < vw * 0.5 || rect.height < vh * 0.5) continue;

      if (!isTransparentBg(style.backgroundColor)) continue;
      if (
        el.querySelector(
          'a, button, input, select, textarea, table, h1, h2, h3, [role="button"], [role="dialog"]',
        ) !== null
      ) {
        continue;
      }

      const bgRepTokens = (style.backgroundRepeat || '').split(/[\s,]+/);
      const isTiledBg =
        Boolean(style.backgroundImage) &&
        style.backgroundImage !== 'none' &&
        bgRepTokens.some((tok) => tok === 'repeat' || tok === 'repeat-x' || tok === 'repeat-y');

      let isWatermarkSvg = false;
      if (!isTiledBg && upperTag === 'SVG') {
        if (el.querySelector('pattern') !== null) {
          isWatermarkSvg = true;
        } else {
          const svgTexts = el.querySelectorAll('text');
          if (svgTexts.length >= 6) {
            const svgOp = Number.parseFloat(style.opacity);
            const baseOp = Number.isFinite(svgOp) ? svgOp : 1;
            const textCounts = new Map<string, number>();
            let wmTextCount = 0;
            const cap = Math.min(svgTexts.length, 60);
            for (let ti = 0; ti < cap; ti++) {
              const tNode = svgTexts[ti];
              const ts = window.getComputedStyle(tNode);
              const tOp = Number.parseFloat(ts.opacity);
              const fillOp = Number.parseFloat(ts.fillOpacity);
              const effOp =
                baseOp *
                (Number.isFinite(tOp) ? tOp : 1) *
                (Number.isFinite(fillOp) ? fillOp : 1);
              const attrTf = tNode.getAttribute('transform') ?? '';
              const isRotated = hasRotation(ts.transform) || /rotate\s*\(/i.test(attrTf);
              if (effOp <= 0.35 || isRotated) {
                wmTextCount++;
                const txt = (tNode.textContent ?? '').replace(/\s+/g, ' ').trim();
                if (txt) {
                  textCounts.set(txt, (textCounts.get(txt) ?? 0) + 1);
                }
              }
            }
            let maxRepeat = 0;
            for (const c of textCounts.values()) {
              if (c > maxRepeat) maxRepeat = c;
            }
            if (wmTextCount >= 6 && maxRepeat >= 4) {
              isWatermarkSvg = true;
            }
          }
        }
      }

      const isWatermarkCanvas =
        !isTiledBg &&
        upperTag === 'CANVAS' &&
        Number.isFinite(zVal) &&
        zVal >= 10 &&
        hasWatermarkSemanticClue(el);

      let isRotatedTextGrid = false;
      if (
        !isTiledBg &&
        !isWatermarkSvg &&
        !isWatermarkCanvas &&
        upperTag !== 'SVG' &&
        el.childElementCount >= 4
      ) {
        const containerOp = Number.parseFloat(style.opacity);
        const candidates = el.querySelectorAll('*');
        let rotatedLowOpCount = 0;
        const textCounts = new Map<string, number>();
        const limit = Math.min(candidates.length, 60);
        for (let ci = 0; ci < limit; ci++) {
          const ch = candidates[ci];
          if (ch.namespaceURI === 'http://www.w3.org/2000/svg') continue;
          if (ch.childElementCount > 0) continue;
          const txt = (ch.textContent ?? '').replace(/\s+/g, ' ').trim();
          if (!txt) continue;
          const cs = window.getComputedStyle(ch);
          const chOp = Number.parseFloat(cs.opacity);
          const effOp =
            (Number.isFinite(containerOp) ? containerOp : 1) *
            (Number.isFinite(chOp) ? chOp : 1);
          if (cs.pointerEvents === 'none' && effOp <= 0.3 && hasRotation(cs.transform)) {
            rotatedLowOpCount++;
            const nextCnt = (textCounts.get(txt) ?? 0) + 1;
            textCounts.set(txt, nextCnt);
            if (rotatedLowOpCount >= 12 && nextCnt >= 4) {
              isRotatedTextGrid = true;
              break;
            }
          }
        }
      }

      if (!isTiledBg && !isWatermarkSvg && !isWatermarkCanvas && !isRotatedTextGrid) continue;
      if (matchedSet.has(el)) continue;

      const selector = buildStructuralPath(el, root);
      if (!selector) continue;
      matchedSet.add(el);
      const list = selectorsByRoot.get(root) ?? [];
      list.push(selector);
      selectorsByRoot.set(root, list);
    }
  };

  scanRoot(document);

  const injectedStyles: HTMLStyleElement[] = [];
  const win = window as unknown as {
    __lrpWmShields?: Record<string, HTMLStyleElement[]>;
  };
  let isolatedCount = 0;
  try {
    for (const [root, selectors] of selectorsByRoot) {
      if (selectors.length === 0) continue;
      if (!win.__lrpWmShields) win.__lrpWmShields = {};
      if (!win.__lrpWmShields[args.shieldId]) {
        win.__lrpWmShields[args.shieldId] = injectedStyles;
      }
      const styleEl = document.createElement('style');
      styleEl.setAttribute('data-lrp-wm-shield', args.shieldId);
      styleEl.textContent = `${selectors.join(',\n')} {\n  opacity: 0 !important;\n  visibility: hidden !important;\n  background-image: none !important;\n}`;
      if (root === document) {
        (document.head ?? document.documentElement).appendChild(styleEl);
      } else {
        root.appendChild(styleEl);
      }
      injectedStyles.push(styleEl);
      isolatedCount += selectors.length;
    }
  } catch (err) {
    for (const styleEl of injectedStyles) {
      if (styleEl && styleEl.parentNode) {
        styleEl.remove();
      }
    }
    if (win.__lrpWmShields) {
      delete win.__lrpWmShields[args.shieldId];
    }
    throw err;
  }

  return { isolatedCount };
}

/**
 * Strictly self-contained browser helper: removes ONLY the `<style>` nodes registered for `args.shieldId`.
 */
export function restoreWatermarkOverlaysInBrowser(args: { readonly shieldId: string }): void {
  const win = window as unknown as {
    __lrpWmShields?: Record<string, HTMLStyleElement[]>;
  };
  const styles = win.__lrpWmShields?.[args.shieldId];
  if (Array.isArray(styles)) {
    for (const styleEl of styles) {
      if (styleEl && styleEl.parentNode) {
        styleEl.remove();
      }
    }
    delete win.__lrpWmShields![args.shieldId];
  }
}

/**
 * Strictly self-contained browser helper:
 * hides only known overlay surfaces outside the current layer ancestry for optical screenshot capture.
 */
export async function isolateOtherOverlaySurfacesInBrowser(args: {
  readonly shieldId: string;
  readonly probes: readonly Pick<VisualAtom, 'selector' | 'rect'>[];
  readonly knownSurfaceSelectors: readonly string[];
  readonly currentSurfaceSelector?: string;
}): Promise<'none' | 'isolated' | 'backdrop' | 'layer-isolation-failed'> {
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
export function restoreOtherOverlaySurfacesInBrowser(args: { readonly shieldId: string }): void {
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

export async function restoreLayerPixelShieldBestEffort(
  page: Page,
  shieldId: string,
): Promise<void> {
  let primaryRestoreFailed = false;
  try {
    await page.evaluate(restoreOtherOverlaySurfacesInBrowser, { shieldId });
  } catch {
    primaryRestoreFailed = true;
  }

  if (primaryRestoreFailed) {
    await page
      .locator('style[data-lrp-layer-pixel-shield]')
      .evaluateAll((styles, targetShieldId) => {
        const win = window as unknown as {
          __lrpLayerPixelShields?: Record<string, HTMLStyleElement[]>;
        };
        for (const styleEl of styles) {
          if (styleEl.getAttribute('data-lrp-layer-pixel-shield') === targetShieldId) {
            styleEl.remove();
          }
        }
        if (win.__lrpLayerPixelShields) {
          delete win.__lrpLayerPixelShields[targetShieldId];
        }
      }, shieldId)
      .catch(() => {});
  }
}
