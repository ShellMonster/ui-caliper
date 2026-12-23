import type { BoxRect } from '../../../../../core/types/bounds.js';
import {
  getComposedClosest,
  getDeepActiveElement,
  isComposedDescendantOrSame,
  MAX_SHADOW_DEPTH,
} from '../../../page-shared/composed.js';
import { parseCssRgba } from '../../../page-shared/paint.js';
import { OVERLAY_PRUNE_SELECTOR, type ExtractorContext } from '../context.js';
import type { CandidateElement, SampleResult } from '../sample.js';
import { createFixedOverlayGrouping } from './groups.js';
import { collectOpticalOcclusionMasks, type HitElementsQuery } from './masks.js';

export interface VisibilityResult {
  readonly candidateElements: CandidateElement[];
  readonly elToAtomId: WeakMap<HTMLElement, string>;
  readonly getHitElementsAt: HitElementsQuery;
  readonly opticalOcclusions: BoxRect[];
  readonly probedOpticalAtomIds: string[];
  readonly opticalOccludedRatioByEl: WeakMap<HTMLElement, number>;
  readonly deepActiveEl: Element | null;
  readonly fixedOverlayRootSet: Set<HTMLElement>;
  readonly getFixedOverlayGroupId: (el: HTMLElement) => string | undefined;
}

export function resolveVisibility(ctx: ExtractorContext, sample: SampleResult): VisibilityResult {
  const { vw, vh, hasExplicitRoot, rootScope, excludeOverlays, getRect, getStyle } = ctx;
  let candidateElements = sample.candidateElements;

  const hitElementsCache = new Map<string, Element[]>();
  const getHitElementsAt: HitElementsQuery = (x: number, y: number, precise = false): Element[] => {
    if (typeof document.elementsFromPoint !== 'function') return [];
    const qx = precise ? x : Math.round(x);
    const qy = precise ? y : Math.round(y);
    const key = `${qx},${qy}`;
    const cached = hitElementsCache.get(key);
    if (cached) return cached;
    const rawHits = document.elementsFromPoint(qx, qy);
    const hits: Element[] = [];
    const seenHits = new Set<Element>();
    const appendHits = (list: readonly Element[], depth: number) => {
      for (let i = 0; i < list.length; i++) {
        if (precise && hits.length >= 32) break;
        const h = list[i];
        if (seenHits.has(h)) continue;
        seenHits.add(h);
        if (
          depth < MAX_SHADOW_DEPTH &&
          h.shadowRoot &&
          typeof h.shadowRoot.elementsFromPoint === 'function'
        ) {
          const innerHits = h.shadowRoot.elementsFromPoint(qx, qy);
          appendHits(innerHits, depth + 1);
        }
        hits.push(h);
      }
    };
    appendHits(rawHits, 0);
    if (!precise || hitElementsCache.size < 5000) hitElementsCache.set(key, hits);
    return hits;
  };

  if (
    typeof document.elementsFromPoint === 'function' &&
    candidateElements.length > 0 &&
    vw > 0 &&
    vh > 0
  ) {
    const isPointBackfaceOccluded = (
      candEl: HTMLElement,
      candArea: number,
      visL: number,
      visT: number,
      visR: number,
      visB: number,
      px: number,
      py: number,
    ): boolean => {
      const hits = getHitElementsAt(px, py);
      if (hits.length === 0) return false;
      for (let hi = 0; hi < hits.length; hi++) {
        const h = hits[hi];
        if (isComposedDescendantOrSame(candEl, h) || isComposedDescendantOrSame(h, candEl)) {
          return false;
        }
        if (hasExplicitRoot && !isComposedDescendantOrSame(rootScope, h)) continue;
        if (excludeOverlays && getComposedClosest(h, OVERLAY_PRUNE_SELECTOR)) continue;
        const hs = getStyle(h);
        if (hs.display === 'none' || hs.visibility === 'hidden') continue;
        if (Number.parseFloat(hs.opacity) < 0.9) continue;
        const bg = parseCssRgba(hs.backgroundColor);
        const isOpaqueSurface = Boolean(
          (bg && bg[3] >= 0.9) ||
            h.tagName === 'IMG' ||
            h.tagName === 'VIDEO' ||
            h.tagName === 'CANVAS',
        );
        if (!isOpaqueSurface) continue;
        const hr = getRect(h);
        if (hs.position === 'sticky' || hs.position === 'fixed') continue;
        if (hr.width < 160 || hr.height < 120) continue;
        const coversVisibleBox =
          hr.left <= visL + 1 &&
          hr.right >= visR - 1 &&
          hr.top <= visT + 1 &&
          hr.bottom >= visB - 1;
        if (!coversVisibleBox) continue;
        const hitArea = hr.width * hr.height;
        if (hitArea < candArea * 1.4 && !(hr.width >= vw * 0.5 && hr.height >= vh * 0.4)) {
          continue;
        }
        let translucentAnc = false;
        let anc = h.parentElement;
        let depth = 0;
        while (anc && anc !== document.documentElement && depth < 6) {
          if (Number.parseFloat(getStyle(anc).opacity) < 0.9) {
            translucentAnc = true;
            break;
          }
          anc = anc.parentElement;
          depth++;
        }
        if (translucentAnc) continue;
        return true;
      }
      return false;
    };

    const visibleCandidates: CandidateElement[] = [];
    for (let ci = 0; ci < candidateElements.length; ci++) {
      const cand = candidateElements[ci];
      const visL = Math.max(0, cand.rect.left);
      const visT = Math.max(0, cand.rect.top);
      const visR = Math.min(vw, cand.rect.right);
      const visB = Math.min(vh, cand.rect.bottom);
      const visW = visR - visL;
      const visH = visB - visT;
      if (visW < 4 || visH < 4) {
        visibleCandidates.push(cand);
        continue;
      }
      const candArea = Math.max(1, cand.rect.width * cand.rect.height);
      const midX = Math.max(1, Math.min(vw - 1, (visL + visR) / 2));
      const midY = Math.max(1, Math.min(vh - 1, (visT + visB) / 2));
      if (!isPointBackfaceOccluded(cand.el, candArea, visL, visT, visR, visB, midX, midY)) {
        visibleCandidates.push(cand);
        continue;
      }
      const leftX = Math.max(1, Math.min(vw - 1, visL + Math.min(8, visW * 0.2)));
      const rightX = Math.max(1, Math.min(vw - 1, visR - Math.min(8, visW * 0.2)));
      let fullyOccluded =
        isPointBackfaceOccluded(cand.el, candArea, visL, visT, visR, visB, leftX, midY) &&
        isPointBackfaceOccluded(cand.el, candArea, visL, visT, visR, visB, rightX, midY);
      if (fullyOccluded && visH >= 48) {
        const topY = Math.max(1, Math.min(vh - 1, visT + Math.min(8, visH * 0.2)));
        const botY = Math.max(1, Math.min(vh - 1, visB - Math.min(8, visH * 0.2)));
        fullyOccluded =
          isPointBackfaceOccluded(cand.el, candArea, visL, visT, visR, visB, midX, topY) &&
          isPointBackfaceOccluded(cand.el, candArea, visL, visT, visR, visB, midX, botY);
      }
      if (!fullyOccluded) {
        visibleCandidates.push(cand);
      }
    }
    candidateElements = visibleCandidates;
  }

  const elToAtomId = new WeakMap<HTMLElement, string>();
  candidateElements.forEach((item, idx) => elToAtomId.set(item.el, `A-${idx + 1}`));

  const { opticalOcclusions, probedOpticalAtomIds, opticalOccludedRatioByEl } =
    collectOpticalOcclusionMasks(ctx, candidateElements, elToAtomId, getHitElementsAt);

  const deepActiveEl = getDeepActiveElement();
  const { fixedOverlayRootSet, getFixedOverlayGroupId } = createFixedOverlayGrouping(ctx, sample);

  return {
    candidateElements,
    elToAtomId,
    getHitElementsAt,
    opticalOcclusions,
    probedOpticalAtomIds,
    opticalOccludedRatioByEl,
    deepActiveEl,
    fixedOverlayRootSet,
    getFixedOverlayGroupId,
  };
}
