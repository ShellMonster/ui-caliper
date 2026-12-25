import type { BoxRect } from '../../../core/types/bounds.js';
import { getComposedParent } from './composed.js';
import { hasVisualChrome } from './paint.js';
import { round2, toBoxRect } from './realm.js';

export function inTopLayer(node: Element): boolean {
  return typeof node.matches === 'function' && node.matches(':modal, :popover-open');
}

export function establishesFixedContainingBlock(st: CSSStyleDeclaration): boolean {
  if (st.transform && st.transform !== 'none') return true;
  const ext = st as CSSStyleDeclaration & {
    translate?: string;
    rotate?: string;
    scale?: string;
  };
  // CSS Transforms Level 2: non-`none` individual transform properties establish a fixed containing block.
  if (ext.translate && ext.translate !== 'none') return true;
  if (ext.rotate && ext.rotate !== 'none') return true;
  if (ext.scale && ext.scale !== 'none') return true;
  if (st.perspective && st.perspective !== 'none') return true;
  if (st.filter && st.filter !== 'none') return true;
  if (st.backdropFilter && st.backdropFilter !== 'none') return true;
  // CSS Containment Level 3: layout/paint containment establishes a fixed containing block;
  // `container-type: inline-size` / `size` alone does NOT apply layout or paint containment.
  if (st.contain && /\b(paint|layout|strict|content)\b/.test(st.contain)) return true;
  if (
    st.willChange &&
    /\b(transform|translate|rotate|scale|perspective|filter|backdrop-filter)\b/.test(st.willChange)
  ) {
    return true;
  }
  return false;
}

export function parseOverflowClipMargin(raw: string | undefined): {
  readonly box: 'padding-box' | 'border-box' | 'content-box';
  readonly lengthPx: number;
} {
  if (!raw) return { box: 'padding-box', lengthPx: 0 };
  const trimmed = raw.trim().toLowerCase();
  let box: 'padding-box' | 'border-box' | 'content-box' = 'padding-box';
  if (trimmed.includes('border-box')) box = 'border-box';
  else if (trimmed.includes('content-box')) box = 'content-box';
  const match = /([0-9]+(?:\.[0-9]+)?)px/.exec(trimmed);
  const lengthPx = match ? Number.parseFloat(match[1]) : 0;
  return { box, lengthPx: Number.isFinite(lengthPx) && lengthPx > 0 ? lengthPx : 0 };
}

export function computeOverflowClipBounds(
  parent: HTMLElement,
  ps: CSSStyleDeclaration,
  pr: DOMRect,
  svgViewport: boolean,
): {
  readonly clipsX: boolean;
  readonly clipsY: boolean;
  readonly clipLeft: number;
  readonly clipRight: number;
  readonly clipTop: number;
  readonly clipBottom: number;
} {
  const clipsX = /(hidden|clip|auto|scroll)/.test(ps.overflowX);
  const clipsY = /(hidden|clip|auto|scroll)/.test(ps.overflowY);
  let clipLeft = pr.left;
  let clipRight = pr.right;
  let clipTop = pr.top;
  let clipBottom = pr.bottom;
  if (!clipsX && !clipsY) {
    return { clipsX, clipsY, clipLeft, clipRight, clipTop, clipBottom };
  }
  const isClipX = ps.overflowX === 'clip';
  const isClipY = ps.overflowY === 'clip';
  const clipMargin =
    isClipX || isClipY
      ? parseOverflowClipMargin((ps as CSSStyleDeclaration & { overflowClipMargin?: string }).overflowClipMargin)
      : null;

  if (clipsX) {
    const scaleX = pr.width / (parent.offsetWidth || 1);
    if (svgViewport) {
      clipLeft = pr.left;
      clipRight = pr.right;
    } else if (isClipX && clipMargin?.box === 'border-box') {
      clipLeft = pr.left;
      clipRight = pr.right;
    } else {
      const padBaseLeft = pr.left + parent.clientLeft * scaleX;
      const padBaseRight = padBaseLeft + parent.clientWidth * scaleX;
      if (isClipX && clipMargin?.box === 'content-box') {
        const padL = (Number.parseFloat(ps.paddingLeft) || 0) * scaleX;
        const padR = (Number.parseFloat(ps.paddingRight) || 0) * scaleX;
        clipLeft = padBaseLeft + padL;
        clipRight = padBaseRight - padR;
      } else {
        clipLeft = padBaseLeft;
        clipRight = padBaseRight;
      }
    }
    if (isClipX && clipMargin && clipMargin.lengthPx > 0) {
      const marginX = clipMargin.lengthPx * (svgViewport ? 1 : scaleX);
      clipLeft -= marginX;
      clipRight += marginX;
    }
  }

  if (clipsY) {
    const scaleY = pr.height / (parent.offsetHeight || 1);
    if (svgViewport) {
      clipTop = pr.top;
      clipBottom = pr.bottom;
    } else if (isClipY && clipMargin?.box === 'border-box') {
      clipTop = pr.top;
      clipBottom = pr.bottom;
    } else {
      const padBaseTop = pr.top + parent.clientTop * scaleY;
      const padBaseBottom = padBaseTop + parent.clientHeight * scaleY;
      if (isClipY && clipMargin?.box === 'content-box') {
        const padT = (Number.parseFloat(ps.paddingTop) || 0) * scaleY;
        const padB = (Number.parseFloat(ps.paddingBottom) || 0) * scaleY;
        clipTop = padBaseTop + padT;
        clipBottom = padBaseBottom - padB;
      } else {
        clipTop = padBaseTop;
        clipBottom = padBaseBottom;
      }
    }
    if (isClipY && clipMargin && clipMargin.lengthPx > 0) {
      const marginY = clipMargin.lengthPx * (svgViewport ? 1 : scaleY);
      clipTop -= marginY;
      clipBottom += marginY;
    }
  }

  return { clipsX, clipsY, clipLeft, clipRight, clipTop, clipBottom };
}

export function clippingParent(
  node: HTMLElement,
  getStyle: (el: Element) => CSSStyleDeclaration = (el) => window.getComputedStyle(el),
  useComposedParent = true,
): HTMLElement | null {
  if (inTopLayer(node)) return null;
  const pos = getStyle(node).position;
  const nextParent = (cur: HTMLElement): HTMLElement | null =>
    useComposedParent ? getComposedParent(cur) : cur.parentElement;
  if (pos !== 'fixed' && pos !== 'absolute') {
    return nextParent(node);
  }
  const doc = node.ownerDocument ?? document;
  const docEl = doc.documentElement;
  let cur = nextParent(node);
  let hops = 0;
  while (cur && cur !== docEl && hops < 64) {
    hops++;
    const cs = getStyle(cur);
    if (pos === 'fixed') {
      if (establishesFixedContainingBlock(cs)) return cur;
    } else if (cs.position !== 'static' || establishesFixedContainingBlock(cs)) {
      return cur;
    }
    cur = nextParent(cur);
  }
  return null;
}

export function intersectsViewport(
  left: number,
  top: number,
  right: number,
  bottom: number,
  vw: number,
  vh: number,
): boolean {
  return Math.min(right, vw) > Math.max(left, 0) && Math.min(bottom, vh) > Math.max(top, 0);
}

/**
 * Single-source visible popup surface climber + containing-block (offsetParent) clipper.
 * Prevents position:fixed / Portal popups from being mis-clipped by unrelated overflow:hidden DOM ancestors.
 */
export function resolveVisibleSurface(
  el: HTMLElement,
  findPopupShell: boolean,
  opts: {
    readonly requireViewportIntersection: boolean;
    readonly triggerEl?: HTMLElement | null;
    readonly vw: number;
    readonly vh: number;
  },
): { surfaceEl: HTMLElement; rect: BoxRect } | null {
  const { vw, vh } = opts;
  let surfaceEl = el;
  if (findPopupShell) {
    const STOP_TAGS = new Set([
      'BODY',
      'HTML',
      'MAIN',
      'SECTION',
      'ARTICLE',
      'FORM',
      'ASIDE',
      'NAV',
      'HEADER',
      'FOOTER',
      'TABLE',
      'UL',
      'OL',
    ]);
    let child = el;
    let anc = el.parentElement;
    let depth = 0;
    while (anc && depth < 4) {
      depth++;
      const pos = window.getComputedStyle(child).position;
      if (pos === 'fixed' || pos === 'absolute' || inTopLayer(child)) break;
      if (STOP_TAGS.has(anc.tagName)) break;
      if (anc.matches('[role="dialog"], [role="alertdialog"], dialog[open]')) break;
      if (opts.triggerEl && anc.contains(opts.triggerEl)) break;
      const pr = anc.getBoundingClientRect();
      if (pr.width < 16 || pr.height < 16) break;
      if (pr.width >= vw * 0.92 && pr.height >= vh * 0.92) break;
      if (anc.querySelector('main, nav, header, footer, table, [role="tablist"]')) break;
      const ps = window.getComputedStyle(anc);
      const curR = surfaceEl.getBoundingClientRect();
      const clipsY = /(auto|scroll|hidden|clip)/.test(ps.overflowY) && pr.height < curR.height - 2;
      const clipsX = /(auto|scroll|hidden|clip)/.test(ps.overflowX) && pr.width < curR.width - 2;
      const tightWidth = pr.width <= Math.max(curR.width + 64, curR.width * 1.35);
      if ((clipsY || clipsX) && tightWidth) {
        surfaceEl = anc;
        if (hasVisualChrome(anc)) break;
      } else if (
        !hasVisualChrome(surfaceEl) &&
        hasVisualChrome(anc) &&
        tightWidth &&
        pr.width >= curR.width - 2 &&
        pr.height <= curR.height + 100
      ) {
        const parentPos = anc.parentElement
          ? window.getComputedStyle(anc.parentElement).position
          : '';
        const isFloating =
          ps.position === 'fixed' ||
          ps.position === 'absolute' ||
          parentPos === 'fixed' ||
          parentPos === 'absolute' ||
          anc.hasAttribute('data-floating-popup') ||
          anc.hasAttribute('data-radix-popper-content-wrapper') ||
          anc.hasAttribute('data-popup-open') ||
          anc.hasAttribute('data-open');
        if (isFloating) {
          surfaceEl = anc;
          break;
        }
      }
      child = anc;
      anc = anc.parentElement;
    }
  }

  const baseR = surfaceEl.getBoundingClientRect();
  let visL = baseR.left;
  let visT = baseR.top;
  let visR = baseR.right;
  let visB = baseR.bottom;
  let clipAnc = clippingParent(surfaceEl, undefined, false);
  while (clipAnc && clipAnc !== document.body && clipAnc !== document.documentElement) {
    const cs = window.getComputedStyle(clipAnc);
    const clipsX = /(auto|scroll|hidden|clip)/.test(cs.overflowX);
    const clipsY = /(auto|scroll|hidden|clip)/.test(cs.overflowY);
    if ((clipsX || clipsY) && cs.display !== 'contents' && cs.display !== 'inline') {
      const cr = clipAnc.getBoundingClientRect();
      if (clipsX) {
        const scale = cr.width / (clipAnc.offsetWidth || 1);
        const left = cr.left + clipAnc.clientLeft * scale;
        visL = Math.max(visL, left);
        visR = Math.min(visR, left + clipAnc.clientWidth * scale);
      }
      if (clipsY) {
        const scale = cr.height / (clipAnc.offsetHeight || 1);
        const top = cr.top + clipAnc.clientTop * scale;
        visT = Math.max(visT, top);
        visB = Math.min(visB, top + clipAnc.clientHeight * scale);
      }
    }
    clipAnc = clippingParent(clipAnc, undefined, false);
  }

  if (opts.requireViewportIntersection) {
    if (!intersectsViewport(visL, visT, visR, visB, vw, vh)) return null;
    const w = visR - visL;
    const h = visB - visT;
    return {
      surfaceEl,
      rect: {
        left: round2(visL),
        top: round2(visT),
        right: round2(visR),
        bottom: round2(visB),
        width: round2(w),
        height: round2(h),
        midX: round2(visL + w / 2),
        midY: round2(visT + h / 2),
      },
    };
  }

  const rect: BoxRect =
    visR - visL >= 4 && visB - visT >= 4
      ? {
          left: round2(visL),
          top: round2(visT),
          right: round2(visR),
          bottom: round2(visB),
          width: round2(visR - visL),
          height: round2(visB - visT),
          midX: round2(visL + (visR - visL) / 2),
          midY: round2(visT + (visB - visT) / 2),
        }
      : toBoxRect(baseR);
  return { surfaceEl, rect };
}
