import { sliceBoundedTextLineRects } from '../../evidence/bounds.js';
import { intersectBoxRects, makeBoxRect } from '../../geometry.js';
import { clippedObbIntersects } from '../../spatial-index.js';
import type { VisualAtom } from '../../types/atom.js';
import type { BoxRect } from '../../types/bounds.js';

/**
 * Returns the effective visible bounds for `element-overlap` collision checks:
 * when an element is clipped by a scroll/overflow ancestor (`visibleRect`),
 * only its visible region can visibly overlap another element.
 */
export function resolveOverlapRect(atom: VisualAtom): BoxRect {
  return atom.visibleRect ?? atom.rect;
}

export interface LineRectProvider {
  getBoundedTextLineRects(atom: VisualAtom): readonly BoxRect[];
}

export interface AtomOverlapMatch {
  readonly hitOx: number;
  readonly hitOy: number;
  readonly penetrationDepth: number;
  readonly overlapRect: BoxRect;
}

/**
 * Shared exact overlap resolver (line-box + visible-clipped OBB/SAT + scroll-clipped bounds)
 * used by both `collision.ts` and `blocks.ts`.
 */
export function resolveExactAtomOverlap(
  cur: VisualAtom,
  peer: VisualAtom,
  curHasLines: boolean,
  peerHasLines: boolean,
  ox: number,
  oy: number,
  minDim: number,
  minArea: number,
  session?: LineRectProvider,
): AtomOverlapMatch | null {
  const curEff = resolveOverlapRect(cur);
  const peerEff = resolveOverlapRect(peer);
  if (curHasLines || peerHasLines) {
    const getLines = (atom: VisualAtom): readonly BoxRect[] => {
      if (session) return session.getBoundedTextLineRects(atom);
      const bounded = sliceBoundedTextLineRects(atom.textLineRects);
      if (bounded.rects.length === 0) return [];
      const out: BoxRect[] = [];
      for (let i = 0; i < bounded.rects.length; i++) {
        const inter = atom.visibleRect
          ? intersectBoxRects(bounded.rects[i], atom.visibleRect)
          : bounded.rects[i];
        if (inter) out.push(inter);
      }
      out.sort((a, b) => a.top - b.top || a.left - b.left);
      return out;
    };
    const curRects = curHasLines ? getLines(cur) : [curEff];
    const peerRects = peerHasLines ? getLines(peer) : [peerEff];
    if (curRects.length === 0 || peerRects.length === 0) return null;

    // Prefix max-bottom enables monotonic Y-interval sweep pruning (eliminates O(L^2)).
    const peerPrefixMaxBottom = new Float64Array(peerRects.length);
    let runMaxBot = Number.NEGATIVE_INFINITY;
    for (let bi = 0; bi < peerRects.length; bi++) {
      if (peerRects[bi].bottom > runMaxBot) runMaxBot = peerRects[bi].bottom;
      peerPrefixMaxBottom[bi] = runMaxBot;
    }

    let bestArea = 0;
    let best: AtomOverlapMatch | null = null;
    let bStart = 0;
    for (let ai = 0; ai < curRects.length; ai++) {
      const ra = curRects[ai];
      while (bStart < peerRects.length && peerPrefixMaxBottom[bStart] <= ra.top) {
        bStart++;
      }
      for (let bi = bStart; bi < peerRects.length; bi++) {
        const rb = peerRects[bi];
        if (rb.top >= ra.bottom) break;
        const lOx = Math.min(ra.right, rb.right) - Math.max(ra.left, rb.left);
        const lOy = Math.min(ra.bottom, rb.bottom) - Math.max(ra.top, rb.top);
        if (lOx >= minDim && lOy >= minDim && lOx * lOy >= minArea) {
          const sat = clippedObbIntersects(
            ra,
            curHasLines ? undefined : cur.orientedQuad,
            curHasLines ? undefined : cur.visibleRect,
            rb,
            peerHasLines ? undefined : peer.orientedQuad,
            peerHasLines ? undefined : peer.visibleRect,
          );
          if (!sat.intersects || sat.penetrationDepth < minDim) continue;
          const hitRect =
            sat.overlapRect ??
            makeBoxRect(
              Math.max(ra.left, rb.left),
              Math.max(ra.top, rb.top),
              Math.min(ra.right, rb.right),
              Math.min(ra.bottom, rb.bottom),
            );
          const hitW = hitRect.width;
          const hitH = hitRect.height;
          if (hitW >= minDim && hitH >= minDim && hitW * hitH >= minArea && hitW * hitH > bestArea) {
            bestArea = hitW * hitH;
            best = {
              hitOx: hitW,
              hitOy: hitH,
              penetrationDepth: Math.min(sat.penetrationDepth, hitW, hitH),
              overlapRect: hitRect,
            };
          }
        }
      }
    }
    return best;
  }

  const sat = clippedObbIntersects(
    cur.rect,
    cur.orientedQuad,
    cur.visibleRect,
    peer.rect,
    peer.orientedQuad,
    peer.visibleRect,
  );
  if (!sat.intersects || sat.penetrationDepth < minDim) return null;
  const hitRect =
    sat.overlapRect ??
    makeBoxRect(
      Math.max(curEff.left, peerEff.left),
      Math.max(curEff.top, peerEff.top),
      Math.min(curEff.right, peerEff.right),
      Math.min(curEff.bottom, peerEff.bottom),
    );
  const hitOx = Math.min(ox, hitRect.width);
  const hitOy = Math.min(oy, hitRect.height);
  if (hitOx < minDim || hitOy < minDim || hitOx * hitOy < minArea) return null;
  const effPenetration = Math.min(sat.penetrationDepth, hitOx, hitOy);
  if (effPenetration < minDim) return null;
  return {
    hitOx,
    hitOy,
    penetrationDepth: effPenetration,
    overlapRect: hitRect,
  };
}
