import { hasRotation, parseCssColorAlpha } from '../../page-shared/paint.js';
import { buildStructuralPath } from '../../page-shared/selectors.js';
import type { IsolateWatermarkArgs, IsolateWatermarkResult } from '../types.js';

export function isolateWatermarkOverlaysInBrowser(args: IsolateWatermarkArgs): IsolateWatermarkResult {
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

  const isTransparentBg = (bg: string): boolean => parseCssColorAlpha(bg) < 0.01;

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
          if (hasWatermarkSemanticClue(el)) {
            isWatermarkSvg = true;
          } else {
            // Distinguish tiled watermark overlays from SVG data charts that use `<pattern>`
            // for background gridlines alongside non-defs `<polyline>`/`<path>`/`<polygon>` or
            // opaque unrotated chart titles/axis `<text>`.
            let hasChartOrFigureContent = false;
            const figureNodes = el.querySelectorAll('polyline, polygon, path');
            const figCap = Math.min(figureNodes.length, 32);
            for (let fi = 0; fi < figCap; fi++) {
              if (figureNodes[fi].closest('defs, pattern') === null) {
                hasChartOrFigureContent = true;
                break;
              }
            }
            if (!hasChartOrFigureContent) {
              const svgOp = Number.parseFloat(style.opacity);
              const baseOp = Number.isFinite(svgOp) ? svgOp : 1;
              const topTexts = el.querySelectorAll('text');
              const tCap = Math.min(topTexts.length, 24);
              for (let ti = 0; ti < tCap; ti++) {
                const tn = topTexts[ti];
                if (tn.closest('defs, pattern') !== null) continue;
                const ts = window.getComputedStyle(tn);
                const tOp = Number.parseFloat(ts.opacity);
                const fillOp = Number.parseFloat(ts.fillOpacity);
                const effOp =
                  baseOp *
                  (Number.isFinite(tOp) ? tOp : 1) *
                  (Number.isFinite(fillOp) ? fillOp : 1);
                const attrTf = tn.getAttribute('transform') ?? '';
                const isRotated = hasRotation(ts.transform) || /rotate\s*\(/i.test(attrTf);
                if (effOp > 0.35 && !isRotated && (tn.textContent ?? '').trim().length > 0) {
                  hasChartOrFigureContent = true;
                  break;
                }
              }
            }
            if (!hasChartOrFigureContent) {
              isWatermarkSvg = true;
            }
          }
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
export function restoreWatermarkOverlaysInBrowser(args: IsolateWatermarkArgs): void {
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
