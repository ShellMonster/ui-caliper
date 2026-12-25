import type { BoxRect } from '../../../../../core/types/bounds.js';
import {
  getComposedClosest,
  getComposedParent,
  getDeepActiveElement,
  isComposedDescendantOrSame,
  MAX_SHADOW_DEPTH,
} from '../../../page-shared/composed.js';
import { parseCssRgba } from '../../../page-shared/paint.js';
import { comparePaintOrder } from '../../../page-shared/stacking.js';
import {
  MAX_CULL_ANCESTOR_DEPTH,
  MAX_CULL_DISCOVERY_RAYS,
  MAX_VISIBILITY_CULL_RAYS,
} from '../../wire/limits.js';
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
  readonly cullTruncated: boolean;
}

interface BlockerEntry {
  readonly el: Element;
  readonly rect: DOMRect;
  readonly effectiveRect: {
    readonly left: number;
    readonly top: number;
    readonly right: number;
    readonly bottom: number;
  };
  readonly area: number;
  readonly isSolidUnmasked: boolean;
}

const BLOCKER_GRID_DIM = 16;

function encodeRoundedHitKey(qx: number, qy: number): number {
  return (qx + 32768) * 65536 + (qy + 32768);
}

function parseCornerRadiusComponent(token: string, refSize: number): number | null {
  const trimmed = token.trim();
  if (!trimmed) return 0;
  if (trimmed === '0') return 0;
  if (trimmed.endsWith('%')) {
    const pct = Number.parseFloat(trimmed.slice(0, -1));
    if (!Number.isFinite(pct) || pct < 0) return null;
    return (pct / 100) * refSize;
  }
  if (trimmed.endsWith('px')) {
    const px = Number.parseFloat(trimmed.slice(0, -2));
    if (!Number.isFinite(px) || px < 0) return null;
    return px;
  }
  return null;
}

function parseCornerRadiusPx(
  raw: string | undefined,
  width: number,
  height: number,
): { readonly rx: number; readonly ry: number } | null {
  const trimmed = (raw ?? '').trim();
  if (!trimmed || trimmed === '0px' || trimmed === '0') return { rx: 0, ry: 0 };
  const parts = trimmed.split(/\s+/);
  if (parts.length > 2) return null;
  const rx = parseCornerRadiusComponent(parts[0], width);
  const ry = parseCornerRadiusComponent(parts[1] ?? parts[0], height);
  if (rx === null || ry === null) return null;
  return {
    rx: Math.min(rx, width / 2),
    ry: Math.min(ry, height / 2),
  };
}

function hasNonRectClipOrMask(st: CSSStyleDeclaration): boolean {
  if (st.clipPath && st.clipPath !== 'none') return true;
  if (st.maskImage && st.maskImage !== 'none') return true;
  const ext = st as CSSStyleDeclaration & {
    mask?: string;
    webkitMask?: string;
    webkitMaskImage?: string;
    rotate?: string;
  };
  if (ext.mask && ext.mask !== 'none') return true;
  if (ext.webkitMask && ext.webkitMask !== 'none') return true;
  if (ext.webkitMaskImage && ext.webkitMaskImage !== 'none') return true;
  if (ext.rotate && ext.rotate !== 'none' && ext.rotate !== '0deg') return true;
  if (st.transform && st.transform !== 'none') {
    if (!st.transform.startsWith('matrix(')) return true;
    const nums = st.transform
      .slice(7, -1)
      .split(',')
      .map((v) => Number.parseFloat(v.trim()));
    if (nums.length !== 6 || Math.abs(nums[1]) > 1e-3 || Math.abs(nums[2]) > 1e-3) return true;
  }
  return false;
}

function solidCoreInsetAxes(
  st: CSSStyleDeclaration,
  width: number,
  height: number,
): { readonly insetX: number; readonly insetY: number } | null {
  if (st.pointerEvents === 'none') return null;
  if (hasNonRectClipOrMask(st)) return null;
  const tl = parseCornerRadiusPx(st.borderTopLeftRadius, width, height);
  const tr = parseCornerRadiusPx(st.borderTopRightRadius, width, height);
  const br = parseCornerRadiusPx(st.borderBottomRightRadius, width, height);
  const bl = parseCornerRadiusPx(st.borderBottomLeftRadius, width, height);
  if (!tl || !tr || !br || !bl) return null;
  const maxRx = Math.max(tl.rx, tr.rx, br.rx, bl.rx);
  const maxRy = Math.max(tl.ry, tr.ry, br.ry, bl.ry);
  if (maxRx <= 1 && maxRy <= 1) return { insetX: 0, insetY: 0 };
  // Ellipses / capsules (e.g. `border-radius: 50%`) have no safe inscribed unrounded core covering
  // corners — return null so candidates fall back to exact `elementsFromPoint` hit-testing.
  if (maxRx >= width / 2 - 1 || maxRy >= height / 2 - 1) return null;
  return { insetX: Math.ceil(maxRx), insetY: Math.ceil(maxRy) };
}

export function resolveVisibility(ctx: ExtractorContext, sample: SampleResult): VisibilityResult {
  const { vw, vh, hasExplicitRoot, rootScope, excludeOverlays, getRect, getStyle, clipVisibleBox } = ctx;
  let candidateElements = sample.candidateElements;

  const roundedHitCache = new Map<number, Element[]>();
  const preciseHitCache = new Map<string, Element[]>();
  let cullRayCalls = 0;
  let cullTruncated = false;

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

    type AncestorClip =
      | null
      | { readonly bounded: false }
      | {
          readonly bounded: true;
          readonly left: number;
          readonly top: number;
          readonly right: number;
          readonly bottom: number;
        };
    interface CachedAncestorClip {
      readonly clip: AncestorClip;
      readonly depthToRoot: number;
    }
    const ancestorClipCache = new WeakMap<Element, CachedAncestorClip>();

    const intersectClip = (
      a: AncestorClip,
      b: AncestorClip,
    ): AncestorClip => {
      if (a === null || b === null) return null;
      if (!a.bounded) return b;
      if (!b.bounded) return a;
      const left = Math.max(a.left, b.left);
      const top = Math.max(a.top, b.top);
      const right = Math.min(a.right, b.right);
      const bottom = Math.min(a.bottom, b.bottom);
      if (right <= left || bottom <= top) return null;
      return { bounded: true, left, top, right, bottom };
    };

    const computeSingleAncestorClip = (anc: Element): AncestorClip => {
      const as = getStyle(anc);
      if (hasNonRectClipOrMask(as)) return null;
      if (as.overflowX === 'visible' && as.overflowY === 'visible') {
        return { bounded: false };
      }
      const ar = getRect(anc);
      const tl = parseCornerRadiusPx(as.borderTopLeftRadius, ar.width, ar.height);
      const tr = parseCornerRadiusPx(as.borderTopRightRadius, ar.width, ar.height);
      const br = parseCornerRadiusPx(as.borderBottomRightRadius, ar.width, ar.height);
      const bl = parseCornerRadiusPx(as.borderBottomLeftRadius, ar.width, ar.height);
      if (!tl || !tr || !br || !bl) return null;
      const maxRx = Math.max(tl.rx, tr.rx, br.rx, bl.rx);
      const maxRy = Math.max(tl.ry, tr.ry, br.ry, bl.ry);
      if (maxRx <= 1 && maxRy <= 1) return { bounded: false };
      if (maxRx >= ar.width / 2 - 1 || maxRy >= ar.height / 2 - 1) return null;
      const left = ar.left + Math.ceil(maxRx);
      const top = ar.top + Math.ceil(maxRy);
      const right = ar.right - Math.ceil(maxRx);
      const bottom = ar.bottom - Math.ceil(maxRy);
      if (right <= left || bottom <= top) return null;
      return { bounded: true, left, top, right, bottom };
    };

    const resolveAncestorChainClip = (startAnc: Element | null): AncestorClip => {
      if (!startAnc || startAnc === document.documentElement) return { bounded: false };
      const cachedStart = ancestorClipCache.get(startAnc);
      if (cachedStart) {
        return cachedStart.depthToRoot <= MAX_CULL_ANCESTOR_DEPTH ? cachedStart.clip : null;
      }
      const path: Element[] = [];
      let cur: Element | null = startAnc;
      let baseClip: AncestorClip = { bounded: false };
      let baseDepth = 0;
      let hitCachedOrRoot = false;
      while (cur && cur !== document.documentElement && path.length < MAX_CULL_ANCESTOR_DEPTH) {
        const cached = ancestorClipCache.get(cur);
        if (cached) {
          baseClip = cached.clip;
          baseDepth = cached.depthToRoot;
          hitCachedOrRoot = true;
          break;
        }
        path.push(cur);
        cur = getComposedParent(cur);
      }
      if (!hitCachedOrRoot) {
        if (cur && cur !== document.documentElement) {
          // Exceeded MAX_CULL_ANCESTOR_DEPTH without reaching documentElement: do NOT assume
          // unchecked outer ancestors are unclipped — fail-safe to exact ray hit-testing.
          ancestorClipCache.set(startAnc, { clip: null, depthToRoot: MAX_CULL_ANCESTOR_DEPTH + 1 });
          return null;
        }
      }
      let runningClip: AncestorClip = baseClip;
      let runningDepth = baseDepth;
      for (let i = path.length - 1; i >= 0; i--) {
        runningDepth++;
        const node = path[i];
        if (runningDepth > MAX_CULL_ANCESTOR_DEPTH) {
          runningClip = null;
        } else if (runningClip !== null) {
          runningClip = intersectClip(runningClip, computeSingleAncestorClip(node));
        }
        ancestorClipCache.set(node, { clip: runningClip, depthToRoot: runningDepth });
      }
      return runningDepth <= MAX_CULL_ANCESTOR_DEPTH ? runningClip : null;
    };

    const constrainSolidCoreByAncestors = (
      el: Element,
      core: { left: number; top: number; right: number; bottom: number },
    ): { left: number; top: number; right: number; bottom: number } | null => {
      const ancClip = resolveAncestorChainClip(getComposedParent(el));
      if (ancClip === null) return null;
      if (!ancClip.bounded) return core;
      const left = Math.max(core.left, ancClip.left);
      const top = Math.max(core.top, ancClip.top);
      const right = Math.min(core.right, ancClip.right);
      const bottom = Math.min(core.bottom, ancClip.bottom);
      if (right <= left || bottom <= top) return null;
      return { left, top, right, bottom };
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
      let effectiveRect: { left: number; top: number; right: number; bottom: number } = {
        left: Math.max(0, hr.left),
        top: Math.max(0, hr.top),
        right: Math.min(vw, hr.right),
        bottom: Math.min(vh, hr.bottom),
      };
      if (h instanceof HTMLElement) {
        const clipped = clipVisibleBox(h, true, hr);
        if (clipped === false) return null;
        if (typeof clipped !== 'boolean') {
          effectiveRect = clipped;
        }
      }
      const coreInset = solidCoreInsetAxes(hs, hr.width, hr.height);
      let isSolidUnmasked = false;
      if (coreInset !== null) {
        const coreL = Math.max(effectiveRect.left, hr.left + coreInset.insetX);
        const coreT = Math.max(effectiveRect.top, hr.top + coreInset.insetY);
        const coreR = Math.min(effectiveRect.right, hr.right - coreInset.insetX);
        const coreB = Math.min(effectiveRect.bottom, hr.bottom - coreInset.insetY);
        if (coreR > coreL && coreB > coreT) {
          const constrained = constrainSolidCoreByAncestors(h, {
            left: coreL,
            top: coreT,
            right: coreR,
            bottom: coreB,
          });
          if (constrained) {
            effectiveRect = constrained;
            isSolidUnmasked = true;
          }
        }
      }
      return {
        el: h,
        rect: hr,
        effectiveRect,
        area: hr.width * hr.height,
        isSolidUnmasked,
      };
    };

    const blockerGrid: Array<BlockerEntry[] | undefined> = new Array(
      BLOCKER_GRID_DIM * BLOCKER_GRID_DIM,
    );
    const blockerByEl = new Map<Element, BlockerEntry>();
    const cellW = vw / BLOCKER_GRID_DIM;
    const cellH = vh / BLOCKER_GRID_DIM;
    let totalBlockers = 0;

    const addBlockerToGrid = (entry: BlockerEntry): void => {
      if (blockerByEl.has(entry.el)) return;
      blockerByEl.set(entry.el, entry);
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
          if (blockerByEl.has(h)) continue;
          const b = qualifyBlocker(h);
          if (b) addBlockerToGrid(b);
        }
      }
    }

    const verifiedSolidBlockers = new Set<Element>();

    const inspectCoveringBlockers = (
      candEl: HTMLElement,
      candArea: number,
      visL: number,
      visT: number,
      visR: number,
      visB: number,
    ): 'none' | 'verified-occluded' | 'needs-ray' => {
      if (totalBlockers === 0) return 'none';
      const midX = (visL + visR) / 2;
      const midY = (visT + visB) / 2;
      const col = Math.max(0, Math.min(BLOCKER_GRID_DIM - 1, Math.floor(midX / cellW)));
      const row = Math.max(0, Math.min(BLOCKER_GRID_DIM - 1, Math.floor(midY / cellH)));
      const bucket = blockerGrid[row * BLOCKER_GRID_DIM + col];
      if (!bucket) return 'none';
      let hasCandidateBlocker = false;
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
        const paintOrder = comparePaintOrder(b.el, candEl, getStyle);
        // Blocker provably painted BELOW candidate (e.g. lower z-index or non-Top-Layer under
        // Top Layer) cannot occlude `candEl` — skip without spending verification rays.
        if (paintOrder < 0) {
          continue;
        }
        hasCandidateBlocker = true;
        // Fast O(1) cull for candidates strictly covered by a previously ray-verified solid unmasked
        // blocker whose CSS Appendix E stacking order places it strictly above `candEl`.
        if (
          paintOrder > 0 &&
          b.isSolidUnmasked &&
          verifiedSolidBlockers.has(b.el) &&
          b.effectiveRect.left <= visL + 1 &&
          b.effectiveRect.right >= visR - 1 &&
          b.effectiveRect.top <= visT + 1 &&
          b.effectiveRect.bottom >= visB - 1
        ) {
          return 'verified-occluded';
        }
      }
      return hasCandidateBlocker ? 'needs-ray' : 'none';
    };

    const findPointBackfaceOccluder = (
      candEl: HTMLElement,
      candArea: number,
      visL: number,
      visT: number,
      visR: number,
      visB: number,
      px: number,
      py: number,
    ): Element | null => {
      const hits = getHitElementsAt(px, py);
      if (hits.length === 0) return null;
      for (let hi = 0; hi < hits.length; hi++) {
        const h = hits[hi];
        if (isComposedDescendantOrSame(candEl, h) || isComposedDescendantOrSame(h, candEl)) {
          return null;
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
        return h;
      }
      return null;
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
      const coverCheck = inspectCoveringBlockers(cand.el, candArea, visL, visT, visR, visB);
      if (coverCheck === 'none') {
        visibleCandidates.push(cand);
        continue;
      }
      if (coverCheck === 'verified-occluded') {
        continue;
      }
      if (verifyRays >= MAX_VISIBILITY_CULL_RAYS) {
        // Never leak unverified candidates that lie strictly under a covering potential blocker
        // as visible; mark cullTruncated so coverage.geometry.truncated & provenance.complete stay honest.
        cullTruncated = true;
        continue;
      }
      const midX = Math.max(1, Math.min(vw - 1, (visL + visR) / 2));
      const midY = Math.max(1, Math.min(vh - 1, (visT + visB) / 2));
      const beforeMid = cullRayCalls;
      const midOcc = findPointBackfaceOccluder(cand.el, candArea, visL, visT, visR, visB, midX, midY);
      verifyRays += cullRayCalls - beforeMid;
      if (!midOcc) {
        visibleCandidates.push(cand);
        continue;
      }
      if (verifyRays >= MAX_VISIBILITY_CULL_RAYS) {
        cullTruncated = true;
        continue;
      }
      const leftX = Math.max(1, Math.min(vw - 1, visL + Math.min(8, visW * 0.2)));
      const rightX = Math.max(1, Math.min(vw - 1, visR - Math.min(8, visW * 0.2)));
      const beforeLeft = cullRayCalls;
      const leftOcc = findPointBackfaceOccluder(cand.el, candArea, visL, visT, visR, visB, leftX, midY);
      verifyRays += cullRayCalls - beforeLeft;
      let rightOcc: Element | null = null;
      if (leftOcc) {
        if (verifyRays >= MAX_VISIBILITY_CULL_RAYS) {
          cullTruncated = true;
          continue;
        }
        const beforeRight = cullRayCalls;
        rightOcc = findPointBackfaceOccluder(cand.el, candArea, visL, visT, visR, visB, rightX, midY);
        verifyRays += cullRayCalls - beforeRight;
      }
      let fullyOccluded = Boolean(leftOcc && rightOcc);
      let uniformOcc: Element | null =
        leftOcc === midOcc && rightOcc === midOcc ? midOcc : null;
      if (fullyOccluded && visH >= 48) {
        if (verifyRays >= MAX_VISIBILITY_CULL_RAYS) {
          cullTruncated = true;
          continue;
        }
        const topY = Math.max(1, Math.min(vh - 1, visT + Math.min(8, visH * 0.2)));
        const botY = Math.max(1, Math.min(vh - 1, visB - Math.min(8, visH * 0.2)));
        const beforeTop = cullRayCalls;
        const topOcc = findPointBackfaceOccluder(cand.el, candArea, visL, visT, visR, visB, midX, topY);
        verifyRays += cullRayCalls - beforeTop;
        let botOcc: Element | null = null;
        if (topOcc) {
          if (verifyRays >= MAX_VISIBILITY_CULL_RAYS) {
            cullTruncated = true;
            continue;
          }
          const beforeBot = cullRayCalls;
          botOcc = findPointBackfaceOccluder(cand.el, candArea, visL, visT, visR, visB, midX, botY);
          verifyRays += cullRayCalls - beforeBot;
        }
        fullyOccluded = Boolean(topOcc && botOcc);
        if (topOcc !== uniformOcc || botOcc !== uniformOcc) uniformOcc = null;
      }
      if (fullyOccluded) {
        if (uniformOcc) {
          const entry = blockerByEl.get(uniformOcc);
          if (entry && entry.isSolidUnmasked) {
            verifiedSolidBlockers.add(uniformOcc);
          }
        }
      } else {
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
    cullTruncated,
  };
}
