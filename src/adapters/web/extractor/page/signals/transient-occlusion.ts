import type { VisualAtom } from '../../../../../core/types/atom.js';
import type { BoxRect } from '../../../../../core/types/bounds.js';
import type {
  TransientBannerSidecar,
  TransientChromeOcclusion,
} from '../../../../../core/types/signals.js';
import { getComposedClosest, isComposedDescendantOrSame } from '../../../page-shared/composed.js';
import { isTransparentBg, parseCssRgba } from '../../../page-shared/paint.js';
import { round2, toBoxRect } from '../../../page-shared/realm.js';
import { comparePaintOrder } from '../../../page-shared/stacking.js';
import {
  MAX_TRANSIENT_BANNERS,
  MAX_TRANSIENT_CHROME_OCCLUSIONS,
} from '../../wire/limits.js';
import { OVERLAY_PRUNE_SELECTOR, type ExtractorContext } from '../context.js';
import type { SampledTransientBanner, SampleResult } from '../sample.js';
import type { VisibilityResult } from '../visibility/cull.js';

const MAX_CHROME_TARGETS = 64;
const MAX_TOTAL_RAYS = 80;
const MAX_RAYS_PER_PAIR = 5;

const MODAL_OR_MENU_SELECTOR =
  'dialog[open], [role="dialog"], [role="alertdialog"], [aria-modal="true"], [role="menu"], [role="listbox"]';

function isFullscreenFixedScrimElement(
  el: HTMLElement,
  vw: number,
  vh: number,
  getRect: ExtractorContext['getRect'],
  getStyle: ExtractorContext['getStyle'],
): boolean {
  const st = getStyle(el);
  if (st.position !== 'fixed') return false;
  if (st.display === 'none' || st.visibility === 'hidden') return false;
  const opacity = Number.parseFloat(st.opacity);
  if (!Number.isFinite(opacity) || opacity < 0.15) return false;
  const r = getRect(el);
  if (r.width < vw * 0.9 || r.height < vh * 0.9) return false;
  const bg = parseCssRgba(st.backgroundColor);
  if (bg && bg[3] * opacity >= 0.15) return true;
  const backdrop = (st as CSSStyleDeclaration & { backdropFilter?: string }).backdropFilter;
  return Boolean(backdrop && backdrop !== 'none');
}

function hasFullscreenModalScrim(
  ctx: ExtractorContext,
  sample: SampleResult,
  visibility: VisibilityResult,
  rayBudget: { used: number },
): boolean {
  const { vw, vh, getRect, getStyle } = ctx;
  const modalEls = sample.select(MODAL_OR_MENU_SELECTOR, 16);
  for (const el of modalEls) {
    if (el.hidden || el.getAttribute('aria-hidden') === 'true') continue;
    if (el.matches('[role="menu"], [role="listbox"]')) continue;
    const st = getStyle(el);
    if (st.display === 'none' || st.visibility === 'hidden' || Number.parseFloat(st.opacity) < 0.05) {
      continue;
    }
    const r = getRect(el);
    if (r.width >= 40 && r.height >= 40) return true;
  }

  // O(1) 5-point viewport piercing sharing the global MAX_TOTAL_RAYS (80) frame budget.
  if (typeof document.elementsFromPoint === 'function') {
    const probePoints: ReadonlyArray<readonly [number, number]> = [
      [vw * 0.5, vh * 0.5],
      [vw * 0.25, vh * 0.25],
      [vw * 0.75, vh * 0.25],
      [vw * 0.25, vh * 0.75],
      [vw * 0.75, vh * 0.75],
    ];
    const seen = new Set<Element>();
    for (const [px, py] of probePoints) {
      if (rayBudget.used >= MAX_TOTAL_RAYS) break;
      rayBudget.used++;
      const hits = visibility.getHitElementsAt(
        Math.max(1, Math.min(vw - 1, px)),
        Math.max(1, Math.min(vh - 1, py)),
      );
      for (let i = 0; i < hits.length; i++) {
        const hit = hits[i];
        if (seen.has(hit)) continue;
        seen.add(hit);
        if (
          hit instanceof HTMLElement &&
          isFullscreenFixedScrimElement(hit, vw, vh, getRect, getStyle)
        ) {
          return true;
        }
      }
    }
  }

  // Bounded head+tail fallback for pointer-events:none scrims (portals typically append near body end).
  const nodes = sample.signalNodes;
  const total = nodes.length;
  const headCap = Math.min(total, 100);
  for (let i = 0; i < headCap; i++) {
    if (isFullscreenFixedScrimElement(nodes[i], vw, vh, getRect, getStyle)) return true;
  }
  const tailStart = Math.max(headCap, total - 100);
  for (let i = tailStart; i < total; i++) {
    if (isFullscreenFixedScrimElement(nodes[i], vw, vh, getRect, getStyle)) return true;
  }
  return false;
}

function isCompactNonModalBanner(
  el: HTMLElement,
  rect: BoxRect,
  style: CSSStyleDeclaration,
  vw: number,
  vh: number,
): boolean {
  if (el.matches(MODAL_OR_MENU_SELECTOR) || el.matches(OVERLAY_PRUNE_SELECTOR)) return false;
  if (getComposedClosest(el, MODAL_OR_MENU_SELECTOR)) return false;
  const maxHeight = Math.min(120, vh * 0.22);
  if (rect.width < 24 || rect.height < 16 || rect.height > maxHeight) return false;
  const area = rect.width * rect.height;
  if (area > 0.25 * vw * vh) return false;
  if (rect.right <= 0 || rect.left >= vw || rect.bottom <= 0 || rect.top >= vh) return false;
  const opacity = Number.parseFloat(style.opacity);
  if (!Number.isFinite(opacity) || opacity < 0.2) return false;
  return true;
}

function hasVisibleBannerSurface(style: CSSStyleDeclaration): boolean {
  if (!isTransparentBg(style.backgroundColor)) return true;
  if (style.boxShadow && style.boxShadow !== 'none' && style.boxShadow.length > 4) return true;
  const bw =
    (Number.parseFloat(style.borderTopWidth) || 0) +
    (Number.parseFloat(style.borderBottomWidth) || 0) +
    (Number.parseFloat(style.borderLeftWidth) || 0) +
    (Number.parseFloat(style.borderRightWidth) || 0);
  return bw >= 1;
}

function isFixedOrStickySelfOrAncestor(
  el: HTMLElement,
  getStyle: ExtractorContext['getStyle'],
): boolean {
  let cur: HTMLElement | null = el;
  let depth = 0;
  while (cur && cur !== document.body && depth < 5) {
    const pos = getStyle(cur).position;
    if (pos === 'fixed' || pos === 'sticky') return true;
    cur = cur.parentElement;
    depth++;
  }
  return false;
}

function classifyPersistentChromeTarget(
  el: HTMLElement,
  atom: VisualAtom,
  vh: number,
  getStyle: ExtractorContext['getStyle'],
): 'bottom-bar' | 'top-bar' | 'fab' | null {
  if (atom.kind !== 'control' || atom.isDisabled) return null;
  if (atom.insideScrollWrapper) return null;
  if (getComposedClosest(el, MODAL_OR_MENU_SELECTOR)) return null;
  const r = atom.visibleRect ?? atom.rect;
  if (r.width < 12 || r.height < 12) return null;

  if (atom.isFloatingTool === true) {
    return 'fab';
  }
  const st = getStyle(el);
  if (
    st.position === 'fixed' &&
    r.bottom >= vh - 160 &&
    r.width <= 96 &&
    r.height <= 96
  ) {
    return 'fab';
  }
  const anchored = isFixedOrStickySelfOrAncestor(el, getStyle);
  if (atom.inPageHeader === true || (atom.inNavContainer === true && r.top <= 96)) {
    return 'top-bar';
  }
  if (
    (atom.inNavContainer === true && r.bottom >= vh - 120) ||
    (anchored && r.bottom >= vh - 104 && r.height <= 96)
  ) {
    return 'bottom-bar';
  }
  return null;
}

export interface TransientChromeCollectionResult {
  readonly transientBanners: readonly TransientBannerSidecar[];
  readonly transientChromeOcclusions: readonly TransientChromeOcclusion[];
}

/**
 * Same-frame bounded sidecar detector for non-modal transient banners (Snackbar/Toast/Notice)
 * occluding persistent bottom bar / top bar / FAB chrome.
 * - Keeps pruned toasts strictly OUT of `atoms[]`.
 * - Excludes modals, backdrop scrims, dropdown menus, listboxes, and normal scrolling prose.
 * - Caps candidates (`<= 16` banners, `<= 64` chrome targets, `<= 16` pairs, `<= 80` rays).
 */
export function collectTransientChromeOcclusions(
  ctx: ExtractorContext,
  sample: SampleResult,
  visibility: VisibilityResult,
  atoms: readonly VisualAtom[],
): TransientChromeCollectionResult {
  const { vw, vh, getRect, getStyle, buildSelector, buildLabel } = ctx;
  const banners: SampledTransientBanner[] = [];
  const seenBanner = new Set<HTMLElement>();

  // 1. Pruned toasts captured before FILTER_REJECT in `sample.ts`
  for (const b of sample.transientBanners) {
    if (banners.length >= MAX_TRANSIENT_BANNERS) break;
    if (!isCompactNonModalBanner(b.el, b.rect, b.style, vw, vh)) continue;
    seenBanner.add(b.el);
    banners.push(b);
  }

  // 2. Non-pruned compact fixed status/alert/live banners (e.g., interactive Undo snackbars)
  if (banners.length < MAX_TRANSIENT_BANNERS) {
    const statusEls = sample.select(
      '[role="status"], [role="alert"], [aria-live="polite"], [aria-live="assertive"]',
      MAX_TRANSIENT_BANNERS * 2,
    );
    for (const el of statusEls) {
      if (banners.length >= MAX_TRANSIENT_BANNERS) break;
      if (seenBanner.has(el)) continue;
      const st = getStyle(el);
      if (!isFixedOrStickySelfOrAncestor(el, getStyle)) continue;
      const r = toBoxRect(getRect(el));
      if (!isCompactNonModalBanner(el, r, st, vw, vh)) continue;
      seenBanner.add(el);
      banners.push({ el, rect: r, style: st });
    }
  }

  const transientBanners: TransientBannerSidecar[] = banners.map((b) => {
    const role = b.el.getAttribute('role')?.trim() || undefined;
    return {
      selector: buildSelector(b.el),
      label: buildLabel(b.el),
      rect: b.rect,
      ...(role ? { role } : {}),
      ...(b.style.pointerEvents === 'none' ? { pointerEventsNone: true } : {}),
    };
  });

  const rayBudget = { used: 0 };
  if (banners.length === 0 || hasFullscreenModalScrim(ctx, sample, visibility, rayBudget)) {
    return { transientBanners, transientChromeOcclusions: [] };
  }

  // 3. Collect up to 64 persistent chrome targets (bottom bar / top bar / FAB)
  const chromeTargets: Array<{
    readonly el: HTMLElement;
    readonly atom: VisualAtom;
    readonly kind: 'bottom-bar' | 'top-bar' | 'fab';
    readonly rect: BoxRect;
  }> = [];
  const count = Math.min(visibility.candidateElements.length, atoms.length);
  for (let i = 0; i < count && chromeTargets.length < MAX_CHROME_TARGETS; i++) {
    const cand = visibility.candidateElements[i];
    const atom = atoms[i];
    const kind = classifyPersistentChromeTarget(cand.el, atom, vh, getStyle);
    if (!kind) continue;
    chromeTargets.push({ el: cand.el, atom, kind, rect: atom.visibleRect ?? atom.rect });
  }

  if (chromeTargets.length === 0) {
    return { transientBanners, transientChromeOcclusions: [] };
  }

  // 4. Bounded narrow-phase intersection + multi-point hit ray verification (<= 16 pairs, <= 80 rays total incl. scrim)
  const occlusions: TransientChromeOcclusion[] = [];
  const canHitTest = typeof document.elementsFromPoint === 'function';

  for (let bi = 0; bi < banners.length && occlusions.length < MAX_TRANSIENT_CHROME_OCCLUSIONS; bi++) {
    const banner = banners[bi];
    const sidecar = transientBanners[bi];
    const bannerVisible = hasVisibleBannerSurface(banner.style);
    const bannerPointerNone = banner.style.pointerEvents === 'none';

    for (let ti = 0; ti < chromeTargets.length && occlusions.length < MAX_TRANSIENT_CHROME_OCCLUSIONS; ti++) {
      const target = chromeTargets[ti];
      if (
        isComposedDescendantOrSame(banner.el, target.el) ||
        isComposedDescendantOrSame(target.el, banner.el)
      ) {
        continue;
      }

      const interL = Math.max(banner.rect.left, target.rect.left);
      const interT = Math.max(banner.rect.top, target.rect.top);
      const interR = Math.min(banner.rect.right, target.rect.right);
      const interB = Math.min(banner.rect.bottom, target.rect.bottom);
      const ox = interR - interL;
      const oy = interB - interT;
      if (ox < 6 || oy < 6) continue;

      const targetArea = Math.max(1, target.rect.width * target.rect.height);
      const overlapRatio = (ox * oy) / targetArea;
      const overlapDepthPx = Math.min(ox, oy);
      if (overlapRatio < 0.15 && overlapDepthPx < 10) continue;

      const bannerAbove = comparePaintOrder(banner.el, target.el, getStyle) > 0;
      const visuallyOccluded = bannerVisible && bannerAbove;

      let hitRaysTested = 0;
      let hitRaysIntercepted = 0;
      if (canHitTest && !bannerPointerNone && rayBudget.used < MAX_TOTAL_RAYS) {
        const pts: ReadonlyArray<readonly [number, number]> = [
          [(interL + interR) / 2, (interT + interB) / 2],
          [interL + ox * 0.25, interT + oy * 0.25],
          [interL + ox * 0.75, interT + oy * 0.25],
          [interL + ox * 0.25, interT + oy * 0.75],
          [interL + ox * 0.75, interT + oy * 0.75],
        ];
        const limit = Math.min(MAX_RAYS_PER_PAIR, MAX_TOTAL_RAYS - rayBudget.used);
        for (let pi = 0; pi < limit; pi++) {
          const hx = Math.max(1, Math.min(vw - 1, pts[pi][0]));
          const hy = Math.max(1, Math.min(vh - 1, pts[pi][1]));
          rayBudget.used++;
          hitRaysTested++;
          const hits = visibility.getHitElementsAt(hx, hy);
          for (let hi = 0; hi < hits.length; hi++) {
            const hitEl = hits[hi];
            if (isComposedDescendantOrSame(target.el, hitEl)) break;
            if (isComposedDescendantOrSame(banner.el, hitEl)) {
              hitRaysIntercepted++;
              break;
            }
          }
        }
      }

      const hitIntercepted = hitRaysIntercepted > 0;
      if (!visuallyOccluded && !hitIntercepted) continue;

      occlusions.push({
        bannerSelector: sidecar.selector,
        bannerLabel: sidecar.label,
        bannerRect: banner.rect,
        chromeSelector: target.atom.selector,
        chromeLabel: target.atom.label,
        chromeAtomId: target.atom.id,
        chromeKind: target.kind,
        chromeRect: target.rect,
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
        overlapRatio: round2(overlapRatio),
        overlapDepthPx: round2(overlapDepthPx),
        visuallyOccluded,
        hitIntercepted,
        ...(hitRaysTested > 0 ? { hitRaysTested, hitRaysIntercepted } : {}),
        sameFrameVerified: true,
      });
    }
  }

  return { transientBanners, transientChromeOcclusions: occlusions };
}
