import type { VisualAtom } from '../../../../../core/types/atom.js';
import type { OccludedControlSignal } from '../../../../../core/types/signals.js';
import { getComposedParent, isComposedDescendantOrSame } from '../../../page-shared/composed.js';
import { isTransparentBg } from '../../../page-shared/paint.js';
import { round2, toBoxRect } from '../../../page-shared/realm.js';
import { MAX_OCCLUDED_CONTROLS } from '../../wire/limits.js';
import { OVERLAY_PRUNE_SELECTOR, type ExtractorContext } from '../context.js';
import type { SampleResult } from '../sample.js';
import type { VisibilityResult } from '../visibility/cull.js';

interface StickyFixedBar {
  readonly el: HTMLElement;
  readonly rect: DOMRect;
  readonly reason: 'sticky-header' | 'fixed-overlay';
}

interface OverlappingBar {
  readonly bar: StickyFixedBar;
  readonly interL: number;
  readonly interT: number;
  readonly interR: number;
  readonly interB: number;
  readonly ox: number;
  readonly oy: number;
}

/**
 * Guard for `pointer-events: none` headings: `elementsFromPoint` omits `pointer-events: none`
 * nodes, so a lower-z-index bar behind a higher-z-index heading would falsely match unless we
 * compare effective stacking-context z-index up to their lowest common ancestor.
 */
function isPaintedAboveByZIndex(
  candidateEl: Element,
  barEl: Element,
  getStyle: (el: Element) => CSSStyleDeclaration,
): boolean {
  const candChain: Element[] = [];
  let cur: Element | null = candidateEl;
  while (cur && candChain.length < 32) {
    candChain.push(cur);
    cur = getComposedParent(cur);
  }
  const candSet = new Set(candChain);
  let commonAncestor: Element | null = null;
  cur = barEl;
  let hops = 0;
  while (cur && hops < 32) {
    if (candSet.has(cur)) {
      commonAncestor = cur;
      break;
    }
    cur = getComposedParent(cur);
    hops++;
  }
  const resolveStackZ = (el: Element): number | null => {
    let z: number | null = null;
    let node: Element | null = el;
    let d = 0;
    while (node && node !== commonAncestor && d < 32) {
      const st = getStyle(node);
      if (st.position !== 'static' && st.zIndex !== 'auto') {
        const parsed = Number.parseInt(st.zIndex, 10);
        if (Number.isFinite(parsed)) z = parsed;
      }
      node = getComposedParent(node);
      d++;
    }
    return z;
  };
  const candZ = resolveStackZ(candidateEl);
  const barZ = resolveStackZ(barEl);
  return candZ !== null && barZ !== null && candZ > barZ;
}

export function collectOccludedControls(
  ctx: ExtractorContext,
  sample: SampleResult,
  visibility: VisibilityResult,
  atoms: readonly VisualAtom[],
): OccludedControlSignal[] {
  const { vw, vh, getRect, getStyle, buildSelector, buildLabel } = ctx;
  const { candidateElements, fixedOverlayRootSet, getFixedOverlayGroupId, getHitElementsAt } = visibility;

  const occludedControls: OccludedControlSignal[] = [];
  const allBars: StickyFixedBar[] = [];
  const barCandidates = sample.select('header, nav, [role="banner"], body > div, main > div', 64);
  for (const bc of barCandidates) {
    if (bc.hidden || bc.getAttribute('aria-hidden') === 'true') continue;
    if (bc.matches(OVERLAY_PRUNE_SELECTOR)) continue;
    if (fixedOverlayRootSet.has(bc) || getFixedOverlayGroupId(bc) !== undefined) continue;
    const bs = getStyle(bc);
    if (bs.position !== 'sticky' && bs.position !== 'fixed') continue;
    if (bs.display === 'none' || bs.visibility === 'hidden' || bs.pointerEvents === 'none') continue;
    if (Number.parseFloat(bs.opacity) < 0.2 || isTransparentBg(bs.backgroundColor)) continue;
    const br = getRect(bc);
    if (br.width < vw * 0.3 || br.height < 24 || br.height > vh * 0.25) continue;
    if (br.bottom <= 0 || br.top >= vh) continue;
    allBars.push({
      el: bc,
      rect: br,
      reason: bs.position === 'sticky' ? 'sticky-header' : 'fixed-overlay',
    });
  }
  const stickyFixedBars =
    allBars.length > 12
      ? [...allBars]
          .sort(
            (a, b) =>
              b.rect.width * b.rect.height - a.rect.width * a.rect.height ||
              a.rect.top - b.rect.top ||
              a.rect.left - b.rect.left,
          )
          .slice(0, 12)
      : allBars;

  if (stickyFixedBars.length > 0 && typeof document.elementsFromPoint === 'function') {
    let probed = 0;
    for (
      let i = 0;
      i < candidateElements.length && probed < 30 && occludedControls.length < MAX_OCCLUDED_CONTROLS;
      i++
    ) {
      const cand = candidateElements[i];
      if (cand.kind !== 'control' && cand.kind !== 'heading') continue;
      let r = cand.rect;
      const candAtomLines = cand.kind === 'heading' ? atoms[i]?.textLineRects : undefined;
      if (candAtomLines && candAtomLines.length > 0) {
        let tL = Number.POSITIVE_INFINITY;
        let tT = Number.POSITIVE_INFINITY;
        let tR = Number.NEGATIVE_INFINITY;
        let tB = Number.NEGATIVE_INFINITY;
        for (let li = 0; li < candAtomLines.length; li++) {
          const ln = candAtomLines[li];
          if (ln.left < tL) tL = ln.left;
          if (ln.top < tT) tT = ln.top;
          if (ln.right > tR) tR = ln.right;
          if (ln.bottom > tB) tB = ln.bottom;
        }
        if (tR > tL && tB > tT) {
          const w = round2(tR - tL);
          const h = round2(tB - tT);
          r = {
            left: round2(tL),
            top: round2(tT),
            right: round2(tR),
            bottom: round2(tB),
            width: w,
            height: h,
            midX: round2(tL + w / 2),
            midY: round2(tT + h / 2),
          };
        }
      }

      const overlappingBars: OverlappingBar[] = [];
      for (const bar of stickyFixedBars) {
        if (
          isComposedDescendantOrSame(bar.el, cand.el) ||
          isComposedDescendantOrSame(cand.el, bar.el)
        ) {
          continue;
        }
        const interL = Math.max(r.left, bar.rect.left);
        const interT = Math.max(r.top, bar.rect.top);
        const interR = Math.min(r.right, bar.rect.right);
        const interB = Math.min(r.bottom, bar.rect.bottom);
        const ox = interR - interL;
        const oy = interB - interT;
        if (ox < 4 || oy < 4) continue;
        overlappingBars.push({ bar, interL, interT, interR, interB, ox, oy });
      }
      if (overlappingBars.length === 0) continue;

      overlappingBars.sort(
        (a, b) =>
          b.ox * b.oy - a.ox * a.oy ||
          a.interT - b.interT ||
          a.interL - b.interL ||
          a.bar.rect.top - b.bar.rect.top ||
          a.bar.rect.left - b.bar.rect.left,
      );

      probed++;
      const isPointerNoneHeading =
        cand.kind === 'heading' && getStyle(cand.el).pointerEvents === 'none';
      let matched: OverlappingBar | undefined;
      for (let oi = 0; oi < overlappingBars.length && !matched; oi++) {
        const ov = overlappingBars[oi];
        const hitX = Math.max(1, Math.min(vw - 1, (ov.interL + ov.interR) / 2));
        const hitY = Math.max(1, Math.min(vh - 1, (ov.interT + ov.interB) / 2));
        const hits = getHitElementsAt(hitX, hitY);
        for (let hi = 0; hi < hits.length; hi++) {
          const hitEl = hits[hi];
          if (isComposedDescendantOrSame(cand.el, hitEl)) break;
          let hitBar: OverlappingBar | undefined;
          for (let bi = 0; bi < overlappingBars.length; bi++) {
            const candidateOv = overlappingBars[bi];
            if (isComposedDescendantOrSame(candidateOv.bar.el, hitEl)) {
              hitBar = candidateOv;
              break;
            }
          }
          if (hitBar) {
            if (isPointerNoneHeading && isPaintedAboveByZIndex(cand.el, hitBar.bar.el, getStyle)) {
              continue;
            }
            matched = hitBar;
            break;
          }
        }
      }

      if (matched) {
        occludedControls.push({
          occluderSelector: buildSelector(matched.bar.el),
          occluderLabel: buildLabel(matched.bar.el),
          occluderRect: toBoxRect(matched.bar.rect),
          occludedSelector: buildSelector(cand.el),
          occludedLabel: buildLabel(cand.el),
          occludedRect: r,
          overlapRect: {
            left: round2(matched.interL),
            top: round2(matched.interT),
            right: round2(matched.interR),
            bottom: round2(matched.interB),
            width: round2(matched.ox),
            height: round2(matched.oy),
            midX: round2((matched.interL + matched.interR) / 2),
            midY: round2((matched.interT + matched.interB) / 2),
          },
          overlapDepthPx: round2(Math.min(matched.ox, matched.oy)),
          reason: matched.bar.reason,
        });
      }
    }
  }
  return occludedControls;
}
