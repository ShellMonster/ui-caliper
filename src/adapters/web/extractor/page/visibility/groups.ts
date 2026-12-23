import { getComposedParent } from '../../../page-shared/composed.js';
import { parseCssRgba } from '../../../page-shared/paint.js';
import { OVERLAY_PRUNE_SELECTOR, SKIP_TAGS, type ExtractorContext } from '../context.js';
import type { SampleResult } from '../sample.js';

export interface FixedOverlayGrouping {
  readonly fixedOverlayRootSet: Set<HTMLElement>;
  readonly getFixedOverlayGroupId: (el: HTMLElement) => string | undefined;
}

export function createFixedOverlayGrouping(
  ctx: ExtractorContext,
  sample: SampleResult,
): FixedOverlayGrouping {
  const { hasExplicitRoot, rootScope, vw, vh, getRect, getStyle } = ctx;
  const fixedOverlayRootCache = new WeakMap<Element, HTMLElement | null>();
  const fixedOverlayGroupIds = new WeakMap<HTMLElement, string>();
  const fixedOverlayRootSet = new Set<HTMLElement>();
  let nextFixedOverlayNum = 1;
  let hasFullscreenFixedScrim = false;
  let minFullscreenScrimZ = Number.POSITIVE_INFINITY;

  if (!hasExplicitRoot && vw > 0 && vh > 0) {
    const scrimProbe = sample.select('body > div, body > section, body > aside, [style*="fixed"]', 64);
    for (const el of scrimProbe) {
      if (el.hidden || el.getAttribute('aria-hidden') === 'true') continue;
      if (el.matches('header, nav, main, [role="banner"], [role="navigation"], [role="main"]')) continue;
      const s = getStyle(el);
      if (s.position !== 'fixed' || s.display === 'none' || s.visibility === 'hidden') continue;
      if (Number.parseFloat(s.opacity) < 0.1) continue;
      const r = getRect(el);
      if (r.width >= vw * 0.85 && r.height >= vh * 0.85 && r.left <= vw * 0.08 && r.top <= vh * 0.08) {
        const bg = parseCssRgba(s.backgroundColor);
        const hasScrimPaint =
          (bg !== null && bg[3] >= 0.15) ||
          (s.backdropFilter !== 'none' && s.backdropFilter !== '');
        if (hasScrimPaint && !el.querySelector('main, [role="main"]')) {
          hasFullscreenFixedScrim = true;
          const z = Number.parseInt(s.zIndex, 10) || 0;
          if (z < minFullscreenScrimZ) minFullscreenScrimZ = z;
        }
      }
    }
  }

  const hasOpaqueSelfOrInnerSurface = (
    el: HTMLElement,
    rect: DOMRect,
    style: CSSStyleDeclaration,
  ): boolean => {
    const bg = parseCssRgba(style.backgroundColor);
    if (bg && bg[3] >= 0.7) return true;
    if (style.backgroundImage !== 'none' && style.backgroundImage.includes('gradient(')) return true;
    const kids = el.children;
    const limit = Math.min(kids.length, 4);
    for (let i = 0; i < limit; i++) {
      const ch = kids[i] as HTMLElement;
      if (SKIP_TAGS.has(ch.tagName) || ch.hidden) continue;
      const cs = getStyle(ch);
      const cbg = parseCssRgba(cs.backgroundColor);
      if (cbg && cbg[3] >= 0.7) {
        const cr = getRect(ch);
        if (cr.width >= rect.width * 0.8 && cr.height >= rect.height * 0.7) return true;
      }
    }
    return false;
  };

  const isNonDialogFixedOverlayRoot = (el: HTMLElement): boolean => {
    if (hasExplicitRoot || el === rootScope || el === document.body || el === document.documentElement) {
      return false;
    }
    if (
      el.matches(
        'header, nav, main, article, button, a, input, select, textarea, [role="banner"], [role="navigation"], [role="main"], [role="button"]',
      )
    ) {
      return false;
    }
    const s = getStyle(el);
    if (s.display === 'none' || s.visibility === 'hidden' || Number.parseFloat(s.opacity) < 0.1) {
      return false;
    }
    const z = Number.parseInt(s.zIndex, 10) || 0;
    const isFloatingPos = s.position === 'fixed' || s.position === 'absolute';
    let isOpenPopover = false;
    try {
      isOpenPopover = el.matches(':popover-open');
    } catch {
      isOpenPopover = false;
    }
    if (isOpenPopover) return true;
    if (el.matches('[role="dialog"]:not([data-toast-item]), [role="alertdialog"]:not([data-toast-item])')) {
      return isFloatingPos || z >= 10;
    }
    if (el.matches('[role="listbox"], [role="menu"]')) {
      if (isFloatingPos) return true;
      let anc = getComposedParent(el);
      for (let d = 0; anc && anc !== document.body && d < 6; d++, anc = getComposedParent(anc)) {
        if (
          anc.matches(
            'main, nav, header, footer, aside, [role="navigation"], [role="main"], [role="complementary"]',
          )
        ) {
          break;
        }
        const as = getStyle(anc);
        if (as.position === 'fixed' || as.position === 'absolute') return true;
      }
      return false;
    }
    if (
      s.position === 'absolute' &&
      z >= 10 &&
      !el.closest(
        'main, nav, header, footer, aside, [role="navigation"], [role="main"], [role="complementary"]',
      )
    ) {
      const rAbs = getRect(el);
      if (
        rAbs.width >= 60 &&
        rAbs.height >= 32 &&
        el.querySelector('[role="listbox"], [role="menu"], [role="option"], [role="menuitem"]') !== null
      ) {
        return true;
      }
      const isBodyLevelPortal =
        el.parentElement === document.body ||
        el.offsetParent === document.body ||
        el.offsetParent === document.documentElement;
      if (
        isBodyLevelPortal &&
        z >= 100 &&
        rAbs.width >= 140 &&
        rAbs.width <= Math.min(560, vw * 0.8) &&
        rAbs.height >= 48 &&
        rAbs.height <= vh * 0.7 &&
        hasOpaqueSelfOrInnerSurface(el, rAbs, s) &&
        el.querySelector('button, a[href], [role="button"], input') !== null
      ) {
        return true;
      }
    }
    if (el.matches(OVERLAY_PRUNE_SELECTOR)) return false;
    if (s.position !== 'fixed') return false;
    const r = getRect(el);
    if (r.width < 120 || r.height < 32) return false;
    const primaryNav = el.querySelector('nav, [role="navigation"]');
    if (primaryNav && primaryNav.querySelectorAll('a[href]').length >= 4) return false;
    const interactiveCount = el.querySelectorAll('button, a[href], [role="button"], input').length;
    if (interactiveCount === 0) return false;
    const textLen = (el.textContent ?? '').replace(/\s+/g, ' ').trim().length;

    const nearBottom = r.bottom >= vh - 48 && r.top >= vh * 0.45;
    const nearTop = r.top <= 48 && r.bottom <= vh * 0.45;
    const horizCenteredOrSpanning = Math.abs(r.left - (vw - r.right)) <= Math.max(48, vw * 0.12);
    if (
      !el.querySelector('main, [role="main"]') &&
      (nearBottom || nearTop) &&
      (z >= 10 || (nearBottom && z >= 1)) &&
      r.width >= vw * 0.6 &&
      r.width >= 280 &&
      horizCenteredOrSpanning &&
      r.height <= vh * 0.45 &&
      (interactiveCount >= 2 || textLen >= 24) &&
      hasOpaqueSelfOrInnerSurface(el, r, s)
    ) {
      return true;
    }

    const isFullscreenCover =
      r.width >= vw * 0.85 && r.height >= vh * 0.85 && r.left <= vw * 0.08 && r.top <= vh * 0.08;
    const isRealPageRootMain =
      Boolean(el.querySelector('main, [role="main"]')) &&
      !(z >= 10 && document.body.children.length >= 2 && document.documentElement.scrollHeight > vh * 1.2);
    if (isFullscreenCover && z >= 1 && !isRealPageRootMain) {
      const bg = parseCssRgba(s.backgroundColor);
      const hasBackdrop =
        (bg !== null && bg[3] >= 0.2) ||
        (s.backdropFilter !== 'none' && s.backdropFilter !== '') ||
        hasOpaqueSelfOrInnerSurface(el, r, s);
      if (hasBackdrop) return true;
    }

    if (
      !el.querySelector('main, [role="main"]') &&
      hasFullscreenFixedScrim &&
      z >= minFullscreenScrimZ &&
      r.width >= 200 &&
      r.height >= 120 &&
      r.width <= vw * 0.96 &&
      r.height <= vh * 0.92 &&
      Math.abs(r.left - (vw - r.right)) <= Math.max(48, vw * 0.15) &&
      hasOpaqueSelfOrInnerSurface(el, r, s)
    ) {
      return true;
    }

    return false;
  };

  const getFixedOverlayRoot = (el: HTMLElement): HTMLElement | null => {
    if (hasExplicitRoot) return null;
    const cached = fixedOverlayRootCache.get(el);
    if (cached !== undefined) return cached;
    let cur: HTMLElement | null = el;
    const chain: HTMLElement[] = [];
    let found: HTMLElement | null = null;
    let depth = 0;
    while (cur && cur !== document.body && cur !== document.documentElement && depth < 16) {
      const c = fixedOverlayRootCache.get(cur);
      if (c !== undefined) {
        found = c;
        break;
      }
      chain.push(cur);
      if (isNonDialogFixedOverlayRoot(cur)) {
        found = cur;
        fixedOverlayRootSet.add(cur);
        break;
      }
      cur = getComposedParent(cur);
      depth++;
    }
    for (const node of chain) {
      fixedOverlayRootCache.set(node, found);
    }
    return found;
  };

  const getFixedOverlayGroupId = (el: HTMLElement): string | undefined => {
    const root = getFixedOverlayRoot(el);
    if (!root) return undefined;
    let id = fixedOverlayGroupIds.get(root);
    if (!id) {
      id = `fov-${nextFixedOverlayNum++}`;
      fixedOverlayGroupIds.set(root, id);
    }
    return id;
  };

  return { fixedOverlayRootSet, getFixedOverlayGroupId };
}
