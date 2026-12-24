import { parseCssRgba } from '../../page-shared/paint.js';
import { round2 } from '../../page-shared/realm.js';
import type { DomExtractResult } from '../wire/types.js';
import type { ExtractorContext } from './context.js';

const APP_LANDMARK_SEL =
  'main, header, nav, footer, aside, article, section, [role="main"], [role="navigation"], [role="banner"], [role="contentinfo"]';
const APP_INTERACTIVE_SEL =
  'a[href], button, input, select, textarea, [role="button"], [role="link"]';
const MODAL_OVERLAY_SEL =
  '[data-drawer-stack-layer="true"], dialog:modal:not([data-toast-item]), [role="dialog"]:not([data-toast-item]), [role="alertdialog"]:not([data-toast-item])';

function matchesNativeModal(el: HTMLElement): boolean {
  try {
    return el.matches(':modal');
  } catch {
    return false;
  }
}

function hasBlockingModalBackdrop(ctx: ExtractorContext, dialogEl: HTMLElement): boolean {
  const { vw, vh, getRect, getStyle } = ctx;
  const mainEl = document.querySelector<HTMLElement>('main, [role="main"]');
  if (mainEl && (mainEl.hasAttribute('inert') || mainEl.getAttribute('aria-hidden') === 'true')) {
    return true;
  }
  if (typeof document.elementsFromPoint !== 'function') return false;
  const dr = getRect(dialogEl);
  const probes: Array<[number, number]> = [
    [Math.max(4, Math.round(vw * 0.05)), Math.max(4, Math.round(vh * 0.05))],
    [Math.min(vw - 4, Math.round(vw * 0.95)), Math.min(vh - 4, Math.round(vh * 0.95))],
    [Math.max(4, Math.round(vw * 0.05)), Math.min(vh - 4, Math.round(vh * 0.95))],
    [Math.min(vw - 4, Math.round(vw * 0.95)), Math.max(4, Math.round(vh * 0.05))],
  ];
  for (const [px, py] of probes) {
    if (px >= dr.left && px <= dr.right && py >= dr.top && py <= dr.bottom) continue;
    const hits = document.elementsFromPoint(px, py);
    const maxWalk = Math.min(hits.length, 8);
    for (let hi = 0; hi < maxWalk; hi++) {
      const hit = hits[hi];
      if (!(hit instanceof HTMLElement)) continue;
      if (hit === document.body || hit === document.documentElement) break;
      if (hit.matches(APP_LANDMARK_SEL)) continue;
      const ts = getStyle(hit);
      const tr = getRect(hit);
      if (ts.position === 'fixed' && tr.width >= vw * 0.8 && tr.height >= vh * 0.8) {
        const bg = parseCssRgba(ts.backgroundColor);
        const hasScrimPaint =
          (bg !== null && bg[3] >= 0.08) ||
          (ts.backdropFilter !== 'none' && ts.backdropFilter !== '');
        if (hit.contains(dialogEl)) {
          const landmarks = hit.querySelectorAll(APP_LANDMARK_SEL);
          let hasForeignLandmark = false;
          for (let li = 0; li < Math.min(landmarks.length, 24); li++) {
            if (!dialogEl.contains(landmarks[li])) {
              hasForeignLandmark = true;
              break;
            }
          }
          if (hasForeignLandmark) continue;
          const interactives = hit.querySelectorAll(APP_INTERACTIVE_SEL);
          let hasForeignInteractive = false;
          for (let ii = 0; ii < Math.min(interactives.length, 24); ii++) {
            if (!dialogEl.contains(interactives[ii])) {
              hasForeignInteractive = true;
              break;
            }
          }
          if (!hasForeignInteractive && (hasScrimPaint || ts.pointerEvents !== 'none')) {
            return true;
          }
        } else if (hasScrimPaint) {
          if (
            (hit.textContent ?? '').trim().length === 0 &&
            hit.querySelector(APP_LANDMARK_SEL) === null &&
            hit.querySelector(APP_INTERACTIVE_SEL) === null
          ) {
            return true;
          }
        }
      }
    }
  }
  return false;
}

function isTopmostActiveModal(ctx: ExtractorContext, el: HTMLElement): boolean {
  if (typeof document.elementsFromPoint !== 'function') return true;
  const r = ctx.getRect(el);
  const vL = Math.max(0, r.left);
  const vT = Math.max(0, r.top);
  const vR = Math.min(ctx.vw, r.right);
  const vB = Math.min(ctx.vh, r.bottom);
  if (vR <= vL || vB <= vT) return false;
  const pts: Array<[number, number]> = [
    [(vL + vR) / 2, (vT + vB) / 2],
    [vL + (vR - vL) * 0.2, vT + (vB - vT) * 0.2],
    [vR - (vR - vL) * 0.2, vB - (vB - vT) * 0.2],
  ];
  for (const [px, py] of pts) {
    const hits = document.elementsFromPoint(px, py);
    for (let hi = 0; hi < hits.length; hi++) {
      const hitModal = hits[hi].closest('dialog:modal');
      if (hitModal) {
        if (hitModal === el) return true;
        break;
      }
    }
  }
  return false;
}

function isModalRootOverlay(ctx: ExtractorContext, el: HTMLElement): boolean {
  if (el.hasAttribute('data-drawer-stack-layer')) return true;
  if (matchesNativeModal(el)) {
    return isTopmostActiveModal(ctx, el);
  }
  const ariaModal = el.getAttribute('aria-modal');
  if (ariaModal === 'false') {
    return false;
  }
  const r = ctx.getRect(el);
  const visW = Math.min(ctx.vw, r.right) - Math.max(0, r.left);
  const visH = Math.min(ctx.vh, r.bottom) - Math.max(0, r.top);
  if (visW * visH >= ctx.vw * ctx.vh * 0.55) return true;
  const isEdgeBanner =
    (r.bottom >= ctx.vh - 40 && r.top >= ctx.vh * 0.45 && r.height <= ctx.vh * 0.5) ||
    (r.top <= 40 && r.bottom <= ctx.vh * 0.45 && r.height <= ctx.vh * 0.45);
  if (ariaModal !== 'true') {
    return false;
  }
  if (hasBlockingModalBackdrop(ctx, el)) return true;
  if (isEdgeBanner) return false;
  return (
    Math.abs((r.left + r.right) / 2 - ctx.vw / 2) <= ctx.vw * 0.18 &&
    Math.abs((r.top + r.bottom) / 2 - ctx.vh / 2) <= ctx.vh * 0.25 &&
    r.height >= 120
  );
}

/**
 * Resolves `ctx.rootScope`, `ctx.hasExplicitRoot`, and `ctx.scopedToModal`.
 * Returns an early empty result when an explicit `rootSelector` matches nothing.
 */
export function resolveExtractionRoot(ctx: ExtractorContext): DomExtractResult | null {
  let rootScope: HTMLElement | null = null;
  let hasExplicitRoot = false;
  if (ctx.rootSelector) {
    hasExplicitRoot = true;
    try {
      rootScope = document.querySelector<HTMLElement>(ctx.rootSelector);
    } catch {
      rootScope = null;
    }
    if (!rootScope) {
      return {
        frameId: ctx.frameId,
        viewport: { width: ctx.vw, height: ctx.vh },
        atoms: [],
        stats: {
          domNodesVisited: 0,
          prunedSubtrees: 0,
          tableRowsSampled: 0,
          virtualItemsSampled: 0,
          budgetReached: false,
          stopReason: 'complete',
          probedOpticalAtomIds: [],
          candidatesSampled: 0,
          supplementalNodesVisited: 0,
          supplementalBudgetReached: false,
          signalNodesIndexed: 0,
          textNodesScanned: 0,
          clipScanned: 0,
          extractTimeMs: round2(performance.now() - ctx.start),
        },
      };
    }
  }

  let scopedToModal = false;
  if (rootScope) {
    scopedToModal =
      rootScope !== document.body &&
      rootScope !== document.documentElement &&
      rootScope.matches(MODAL_OVERLAY_SEL) &&
      isModalRootOverlay(ctx, rootScope);
  } else if (ctx.excludeOverlays) {
    rootScope = document.body;
  } else {
    const overlays = Array.from(document.querySelectorAll<HTMLElement>(MODAL_OVERLAY_SEL))
      .filter((el) => {
        if (el.hidden || el.getAttribute('aria-hidden') === 'true' || el.hasAttribute('inert')) {
          return false;
        }
        const r = ctx.getRect(el);
        if (r.width < 10 || r.height < 10) return false;
        const visW = Math.min(ctx.vw, r.right) - Math.max(0, r.left);
        const visH = Math.min(ctx.vh, r.bottom) - Math.max(0, r.top);
        if (visW < 10 || visH < 10) return false;
        const s = ctx.getStyle(el);
        if (
          !(
            s.display !== 'none' &&
            s.visibility !== 'hidden' &&
            s.pointerEvents !== 'none' &&
            Number.parseFloat(s.opacity) >= 0.05 &&
            ctx.isVisibleWithinClippingAncestors(el)
          )
        ) {
          return false;
        }
        return isModalRootOverlay(ctx, el);
      })
      .sort((a, b) => {
        const ma = matchesNativeModal(a) ? 1 : 0;
        const mb = matchesNativeModal(b) ? 1 : 0;
        if (ma !== mb) return ma - mb;
        const za = Number.parseInt(ctx.getStyle(a).zIndex, 10) || 0;
        const zb = Number.parseInt(ctx.getStyle(b).zIndex, 10) || 0;
        return za - zb;
      });

    rootScope = overlays.length > 0 ? overlays[overlays.length - 1] : document.body;
    scopedToModal = overlays.length > 0;
  }

  ctx.rootScope = rootScope;
  ctx.hasExplicitRoot = hasExplicitRoot;
  ctx.scopedToModal = scopedToModal;
  return null;
}
