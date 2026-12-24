import type { BoxRect } from '../../../../../core/types/bounds.js';
import {
  getComposedClosest,
  getComposedParent,
  isComposedDescendantOrSame,
} from '../../../page-shared/composed.js';
import { isTransparentBg } from '../../../page-shared/paint.js';
import { round2 } from '../../../page-shared/realm.js';
import { MAX_OPTICAL_OCCLUSIONS_WEB, MAX_PROBED_OPTICAL_ATOMS } from '../../wire/limits.js';
import { OVERLAY_PRUNE_SELECTOR, type ExtractorContext } from '../context.js';
import { hasVisibleBgImage } from '../read/icon.js';
import type { CandidateElement } from '../sample.js';

export type HitElementsQuery = (x: number, y: number, precise?: boolean) => Element[];

export function collectOpticalOcclusionMasks(
  ctx: ExtractorContext,
  candidateElements: readonly CandidateElement[],
  elToAtomId: WeakMap<HTMLElement, string>,
  getHitElementsAt: HitElementsQuery,
): {
  opticalOcclusions: BoxRect[];
  probedOpticalAtomIds: string[];
  opticalOccludedRatioByEl: WeakMap<HTMLElement, number>;
} {
  const { vw, vh, hasExplicitRoot, rootScope, excludeOverlays, getRect, getStyle } = ctx;
  const opticalOcclusions: BoxRect[] = [];
  const probedOpticalAtomIds: string[] = [];
  const opticalOccludedRatioByEl = new WeakMap<HTMLElement, number>();

  if (
    typeof document.elementsFromPoint !== 'function' ||
    candidateElements.length === 0 ||
    vw <= 0 ||
    vh <= 0
  ) {
    return { opticalOcclusions, probedOpticalAtomIds, opticalOccludedRatioByEl };
  }

  const isCandidateOpticalProbe = (c: CandidateElement): boolean => {
    if (c.kind === 'card') {
      return c.hasDistinctSurface === true && c.rect.width >= 120 && c.rect.height >= 60;
    }
    if (c.isWrappedActionLink || c.controlTag === 'switch' || c.controlTag === 'icon-button') {
      return false;
    }
    if (c.isPillCandidate) {
      return c.rect.height >= 14 && c.rect.height <= 72 && c.rect.width >= 20 && c.rect.width <= 420;
    }
    if (c.kind !== 'control') return false;
    if (c.subKind === 'field') {
      return c.rect.height >= 18 && c.rect.height <= 72 && c.rect.width >= 40 && c.rect.width <= 960;
    }
    if (c.subKind === 'nav-link') {
      return c.rect.height >= 12 && c.rect.height <= 90 && c.rect.width >= 16 && c.rect.width <= 260;
    }
    if (c.subKind !== 'button' && c.subKind !== 'pill') return false;
    return c.rect.height >= 16 && c.rect.height <= 64 && c.rect.width >= 28 && c.rect.width <= 360;
  };

  const opticalCandidates = candidateElements.filter(isCandidateOpticalProbe);
  const seenOccKeys = new Set<string>();
  const probeLimit = Math.min(opticalCandidates.length, MAX_PROBED_OPTICAL_ATOMS);

  const findForegroundOccluder = (
    candEl: HTMLElement,
    px: number,
    py: number,
  ): { el: HTMLElement; rect: DOMRect } | null => {
    const hits = getHitElementsAt(px, py);
    if (hits.length === 0) return null;
    for (let hi = 0; hi < hits.length; hi++) {
      const h = hits[hi];
      if (isComposedDescendantOrSame(candEl, h) || isComposedDescendantOrSame(h, candEl)) return null;
      if (hasExplicitRoot && !isComposedDescendantOrSame(rootScope, h)) continue;
      if (excludeOverlays && getComposedClosest(h, OVERLAY_PRUNE_SELECTOR)) continue;
      if (!(h instanceof HTMLElement)) continue;
      const hs = getStyle(h);
      if (hs.display === 'none' || hs.visibility === 'hidden' || hs.pointerEvents === 'none') continue;
      if (Number.parseFloat(hs.opacity) < 0.2) continue;
      let occ: HTMLElement | null = h;
      let depth = 0;
      let bestPanel: HTMLElement | null = null;
      while (occ && occ !== document.body && occ !== document.documentElement && depth < 10) {
        if (isComposedDescendantOrSame(occ, candEl) || isComposedDescendantOrSame(candEl, occ)) break;
        const os = getStyle(occ);
        const hasOpaquePaint =
          !isTransparentBg(os.backgroundColor) ||
          hasVisibleBgImage(os.backgroundImage) ||
          occ.tagName === 'IMG' ||
          occ.tagName === 'VIDEO' ||
          occ.tagName === 'CANVAS' ||
          occ.tagName === 'IFRAME';
        const isFloatingLayer = os.position === 'fixed' || os.position === 'sticky';
        if (isFloatingLayer && hasOpaquePaint && Number.parseFloat(os.opacity) >= 0.2) {
          bestPanel = occ;
          break;
        }
        const isAbsoluteOverlayPanel =
          os.position === 'absolute' &&
          occ.tagName !== 'BUTTON' &&
          occ.tagName !== 'A' &&
          occ.tagName !== 'INPUT' &&
          occ.tagName !== 'SELECT' &&
          occ.tagName !== 'TEXTAREA' &&
          occ.tagName !== 'LABEL' &&
          (() => {
            const or = getRect(occ);
            return or.width >= 80 && or.height >= 40;
          })();
        if (
          !bestPanel &&
          hasOpaquePaint &&
          Number.parseFloat(os.opacity) >= 0.2 &&
          (isAbsoluteOverlayPanel ||
            (os.zIndex !== 'auto' && (Number.parseInt(os.zIndex, 10) || 0) > 0))
        ) {
          bestPanel = occ;
        }
        occ = getComposedParent(occ);
        depth++;
      }
      if (bestPanel) {
        const br = getRect(bestPanel);
        if (br.width >= 32 && br.height >= 20) {
          return { el: bestPanel, rect: br };
        }
      }
    }
    return null;
  };

  for (let oi = 0; oi < probeLimit; oi++) {
    const cand = opticalCandidates[oi];
    const visL = Math.max(0, cand.rect.left);
    const visT = Math.max(0, cand.rect.top);
    const visR = Math.min(vw, cand.rect.right);
    const visB = Math.min(vh, cand.rect.bottom);
    const visW = visR - visL;
    const visH = visB - visT;
    if (visW < 4 || visH < 4) continue;
    const midX = Math.max(1, Math.min(vw - 1, (visL + visR) / 2));
    const midY = Math.max(1, Math.min(vh - 1, (visT + visB) / 2));
    const dx = Math.min(10, visW * 0.25);
    const dy = Math.min(4, Math.max(1, visH * 0.15));
    probedOpticalAtomIds.push(elToAtomId.get(cand.el)!);
    let hitOcc = findForegroundOccluder(cand.el, midX, midY);
    if (!hitOcc && visW >= 24) {
      hitOcc =
        findForegroundOccluder(cand.el, Math.max(1, Math.min(vw - 1, visL + dx)), midY) ??
        findForegroundOccluder(cand.el, Math.max(1, Math.min(vw - 1, visR - dx)), midY);
    }
    if (!hitOcc && visH >= 14) {
      hitOcc =
        findForegroundOccluder(cand.el, midX, Math.max(1, Math.min(vh - 1, visB - dy))) ??
        findForegroundOccluder(cand.el, midX, Math.max(1, Math.min(vh - 1, visT + dy)));
    }
    if (!hitOcc && visW >= 24 && visH >= 14) {
      const lx = Math.max(1, Math.min(vw - 1, visL + dx));
      const rx = Math.max(1, Math.min(vw - 1, visR - dx));
      const by = Math.max(1, Math.min(vh - 1, visB - dy));
      const ty = Math.max(1, Math.min(vh - 1, visT + dy));
      hitOcc =
        findForegroundOccluder(cand.el, lx, by) ??
        findForegroundOccluder(cand.el, rx, by) ??
        findForegroundOccluder(cand.el, lx, ty) ??
        findForegroundOccluder(cand.el, rx, ty);
    }
    if (!hitOcc) continue;

    const interL = Math.max(visL, hitOcc.rect.left);
    const interT = Math.max(visT, hitOcc.rect.top);
    const interR = Math.min(visR, hitOcc.rect.right);
    const interB = Math.min(visB, hitOcc.rect.bottom);
    const interW = interR - interL;
    const interH = interB - interT;
    if (interW < 2 || interH < 2) continue;
    const occRatio = (interW * interH) / Math.max(1, visW * visH);
    if (occRatio < 0.05) continue;

    const hasCollateralForeground = opticalCandidates.some((other) => {
      if (other === cand || !isComposedDescendantOrSame(hitOcc!.el, other.el)) return false;
      const ox = Math.min(other.rect.right, interR) - Math.max(other.rect.left, interL);
      const oy = Math.min(other.rect.bottom, interB) - Math.max(other.rect.top, interT);
      if (ox <= 0 || oy <= 0) return false;
      if (other.el === hitOcc!.el) {
        return (ox * oy) / Math.max(1, other.rect.width * other.rect.height) >= 0.05;
      }
      return true;
    });
    if (!hasCollateralForeground && opticalOcclusions.length < MAX_OPTICAL_OCCLUSIONS_WEB) {
      const key = `${Math.round(interL)}|${Math.round(interT)}|${Math.round(interR)}|${Math.round(interB)}`;
      if (!seenOccKeys.has(key)) {
        seenOccKeys.add(key);
        opticalOcclusions.push({
          left: round2(interL),
          top: round2(interT),
          right: round2(interR),
          bottom: round2(interB),
          width: round2(interW),
          height: round2(interH),
          midX: round2((interL + interR) / 2),
          midY: round2((interT + interB) / 2),
        });
      }
    } else {
      opticalOccludedRatioByEl.set(cand.el, Math.min(1, round2(occRatio)));
    }
  }

  return { opticalOcclusions, probedOpticalAtomIds, opticalOccludedRatioByEl };
}
