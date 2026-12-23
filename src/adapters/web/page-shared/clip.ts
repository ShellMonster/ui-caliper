import type { BoxRect } from '../../../core/types/bounds.js';
import { getComposedParent } from './composed.js';
import { hasVisualChrome } from './paint.js';
import { round2, toBoxRect } from './realm.js';

export function inTopLayer(node: HTMLElement): boolean {
  return node.matches(':modal, :popover-open');
}

export function clippingParent(
  node: HTMLElement,
  getStyle: (el: Element) => CSSStyleDeclaration = (el) => window.getComputedStyle(el),
  useComposedParent = true,
): HTMLElement | null {
  if (inTopLayer(node)) return null;
  const pos = getStyle(node).position;
  if (pos !== 'fixed' && pos !== 'absolute') {
    return useComposedParent ? getComposedParent(node) : node.parentElement;
  }
  const op = node.offsetParent as HTMLElement | null;
  if (useComposedParent && op === document.body && getStyle(op).position === 'static') return null;
  return op;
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
