import type { BoxRect } from '../../../../../core/types/bounds.js';
import {
  getComposedClosest,
  getDeepActiveElement,
  isComposedDescendantOrSame,
  MAX_SHADOW_DEPTH,
} from '../../../page-shared/composed.js';
import { parseCssRgba } from '../../../page-shared/paint.js';
import { MAX_CULL_DISCOVERY_RAYS, MAX_VISIBILITY_CULL_RAYS } from '../../wire/limits.js';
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

interface BlockerEntry {
  readonly el: Element;
  readonly rect: DOMRect;
  readonly area: number;
}

const BLOCKER_GRID_DIM = 16;

function encodeRoundedHitKey(qx: number, qy: number): number {
  return (qx + 32768) * 65536 + (qy + 32768);
}

export function resolveVisibility(ctx: ExtractorContext, sample: SampleResult): VisibilityResult {
  const { vw, vh, hasExplicitRoot, rootScope, excludeOverlays, getRect, getStyle } = ctx;
  let candidateElements = sample.candidateElements;

  const roundedHitCache = new Map<number, Element[]>();
  const preciseHitCache = new Map<string, Element[]>();
  let cullRayCalls = 0;

  const getHitElementsAt: HitElementsQuery = (x: number, y: number, precise = false): Element[] => {
    if (typeof document.elementsFromPoint !== 'function') return [];
    const qx = precise ? x : Math.round(x);
    const qy = precise ? y : Math.round(y);
    if (!precise) {
      const numKey = encodeRoundedHitKey(qx, qy);
      const cached = roundedHitCache.get(numKey);
      if (cached) return cached;
      cullRayCalls++;
      const hits = collectHitsAtPoint(qx, qy, false);
      roundedHitCache.set(numKey, hits);
      return hits;
    }
    const strKey = `${qx},${qy}`;
    const cached = preciseHitCache.get(strKey);
    if (cached) return cached;
    cullRayCalls++;
    const hits = collectHitsAtPoint(qx, qy, true);
    if (preciseHitCache.size < 5000) preciseHitCache.set(strKey, hits);
    return hits;
  };

  function collectHitsAtPoint(qx: number, qy: number, precise: boolean): Element[] {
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
    return hits;
  }

  if (
    typeof document.elementsFromPoint === 'function' &&
    candidateElements.length > 0 &&
    vw > 0 &&
    vh > 0
  ) {
    const hasTranslucentAncestor = (el: Element): boolean => {
      let anc = el.parentElement;
      let depth = 0;
      while (anc && anc !== document.documentElement && depth < 6) {
        if (Number.parseFloat(getStyle(anc).opacity) < 0.9) return true;
        anc = anc.parentElement;
        depth++;
      }
      return false;
    };

    const qualifyBlocker = (h: Element): BlockerEntry | null => {
      if (h === document.body || h === document.documentElement || h === rootScope) return null;
      if (hasExplicitRoot && !isComposedDescendantOrSame(rootScope, h)) return null;
      if (excludeOverlays && getComposedClosest(h, OVERLAY_PRUNE_SELECTOR)) return null;
      const hs = getStyle(h);
      if (hs.display === 'none' || hs.visibility === 'hidden') return null;
      if (Number.parseFloat(hs.opacity) < 0.9) return null;
      if (hs.position === 'sticky' || hs.position === 'fixed') return null;
      const bg = parseCssRgba(hs.backgroundColor);
      const isOpaqueSurface = Boolean(
        (bg && bg[3] >= 0.9) ||
          h.tagName === 'IMG' ||
          h.tagName === 'VIDEO' ||
          h.tagName === 'CANVAS',
      );
      if (!isOpaqueSurface) return null;
      const hr = getRect(h);
      if (hr.width < 160 || hr.height < 120) return null;
      if (hr.right <= 0 || hr.left >= vw || hr.bottom <= 0 || hr.top >= vh) return null;
      if (hasTranslucentAncestor(h)) return null;
      return { el: h, rect: hr, area: hr.width * hr.height };
    };

    const blockerGrid: Array<BlockerEntry[] | undefined> = new Array(
      BLOCKER_GRID_DIM * BLOCKER_GRID_DIM,
    );
    const indexedBlockers = new Set<Element>();
    const cellW = vw / BLOCKER_GRID_DIM;
    const cellH = vh / BLOCKER_GRID_DIM;
    let totalBlockers = 0;

    const addBlockerToGrid = (entry: BlockerEntry): void => {
      if (indexedBlockers.has(entry.el)) return;
      indexedBlockers.add(entry.el);
      totalBlockers++;
      const c0 = Math.max(0, Math.min(BLOCKER_GRID_DIM - 1, Math.floor(entry.rect.left / cellW)));
      const c1 = Math.max(0, Math.min(BLOCKER_GRID_DIM - 1, Math.floor(entry.rect.right / cellW)));
      const r0 = Math.max(0, Math.min(BLOCKER_GRID_DIM - 1, Math.floor(entry.rect.top / cellH)));
      const r1 = Math.max(0, Math.min(BLOCKER_GRID_DIM - 1, Math.floor(entry.rect.bottom / cellH)));
      for (let row = r0; row <= r1; row++) {
        const rowOff = row * BLOCKER_GRID_DIM;
        for (let col = c0; col <= c1; col++) {
          const idx = rowOff + col;
          let bucket = blockerGrid[idx];
          if (!bucket) {
            bucket = [];
            blockerGrid[idx] = bucket;
          }
          bucket.push(entry);
        }
      }
    };

    for (let i = 0; i < sample.signalNodes.length; i++) {
      const b = qualifyBlocker(sample.signalNodes[i]);
      if (b) addBlockerToGrid(b);
    }
    for (let i = 0; i < sample.canvasNodes.length; i++) {
      const b = qualifyBlocker(sample.canvasNodes[i]);
      if (b) addBlockerToGrid(b);
    }

    // When DOM walk stopped early due to budget, sparsely probe candidate-occupied 64x48 cells
    // to discover any unvisited opaque blocker without falling back to O(N) rays.
    if (sample.stats.stopReason !== 'complete') {
      const probedCells = new Set<number>();
      let discoveryRays = 0;
      for (
        let ci = 0;
        ci < candidateElements.length && discoveryRays < MAX_CULL_DISCOVERY_RAYS;
        ci++
      ) {
        const cand = candidateElements[ci];
        const visL = Math.max(0, cand.rect.left);
        const visT = Math.max(0, cand.rect.top);
        const visR = Math.min(vw, cand.rect.right);
        const visB = Math.min(vh, cand.rect.bottom);
        if (visR - visL < 4 || visB - visT < 4) continue;
        const midX = Math.max(1, Math.min(vw - 1, (visL + visR) / 2));
        const midY = Math.max(1, Math.min(vh - 1, (visT + visB) / 2));
        const cellKey = Math.floor(midX / 64) * 1024 + Math.floor(midY / 48);
        if (probedCells.has(cellKey)) continue;
        probedCells.add(cellKey);
        const beforeCalls = cullRayCalls;
        const hits = getHitElementsAt(midX, midY);
        if (cullRayCalls > beforeCalls) discoveryRays++;
        for (let hi = 0; hi < hits.length; hi++) {
          const h = hits[hi];
          if (indexedBlockers.has(h)) continue;
          const b = qualifyBlocker(h);
          if (b) addBlockerToGrid(b);
        }
      }
    }

    const hasCoveringBlocker = (
      candEl: HTMLElement,
      candArea: number,
      visL: number,
      visT: number,
      visR: number,
      visB: number,
    ): boolean => {
      if (totalBlockers === 0) return false;
      const midX = (visL + visR) / 2;
      const midY = (visT + visB) / 2;
      const col = Math.max(0, Math.min(BLOCKER_GRID_DIM - 1, Math.floor(midX / cellW)));
      const row = Math.max(0, Math.min(BLOCKER_GRID_DIM - 1, Math.floor(midY / cellH)));
      const bucket = blockerGrid[row * BLOCKER_GRID_DIM + col];
      if (!bucket) return false;
      for (let bi = 0; bi < bucket.length; bi++) {
        const b = bucket[bi];
        if (
          b.rect.left > visL + 1 ||
          b.rect.right < visR - 1 ||
          b.rect.top > visT + 1 ||
          b.rect.bottom < visB - 1
        ) {
          continue;
        }
        if (b.area < candArea * 1.4 && !(b.rect.width >= vw * 0.5 && b.rect.height >= vh * 0.4)) {
          continue;
        }
        if (isComposedDescendantOrSame(candEl, b.el) || isComposedDescendantOrSame(b.el, candEl)) {
          continue;
        }
        return true;
      }
      return false;
    };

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
        if (hasTranslucentAncestor(h)) continue;
        return true;
      }
      return false;
    };

    const visibleCandidates: CandidateElement[] = [];
    let verifyRays = 0;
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
      if (
        verifyRays >= MAX_VISIBILITY_CULL_RAYS ||
        !hasCoveringBlocker(cand.el, candArea, visL, visT, visR, visB)
      ) {
        visibleCandidates.push(cand);
        continue;
      }
      const midX = Math.max(1, Math.min(vw - 1, (visL + visR) / 2));
      const midY = Math.max(1, Math.min(vh - 1, (visT + visB) / 2));
      const beforeMid = cullRayCalls;
      const midOccluded = isPointBackfaceOccluded(cand.el, candArea, visL, visT, visR, visB, midX, midY);
      verifyRays += cullRayCalls - beforeMid;
      if (!midOccluded) {
        visibleCandidates.push(cand);
        continue;
      }
      if (verifyRays >= MAX_VISIBILITY_CULL_RAYS) {
        visibleCandidates.push(cand);
        continue;
      }
      const leftX = Math.max(1, Math.min(vw - 1, visL + Math.min(8, visW * 0.2)));
      const rightX = Math.max(1, Math.min(vw - 1, visR - Math.min(8, visW * 0.2)));
      const beforeSides = cullRayCalls;
      let fullyOccluded =
        isPointBackfaceOccluded(cand.el, candArea, visL, visT, visR, visB, leftX, midY) &&
        isPointBackfaceOccluded(cand.el, candArea, visL, visT, visR, visB, rightX, midY);
      verifyRays += cullRayCalls - beforeSides;
      if (fullyOccluded && visH >= 48 && verifyRays < MAX_VISIBILITY_CULL_RAYS) {
        const topY = Math.max(1, Math.min(vh - 1, visT + Math.min(8, visH * 0.2)));
        const botY = Math.max(1, Math.min(vh - 1, visB - Math.min(8, visH * 0.2)));
        const beforeVert = cullRayCalls;
        fullyOccluded =
          isPointBackfaceOccluded(cand.el, candArea, visL, visT, visR, visB, midX, topY) &&
          isPointBackfaceOccluded(cand.el, candArea, visL, visT, visR, visB, midX, botY);
        verifyRays += cullRayCalls - beforeVert;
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
