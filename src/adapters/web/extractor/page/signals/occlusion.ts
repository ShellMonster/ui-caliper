import type { VisualAtom } from '../../../../../core/types/atom.js';
import type { OccludedControlSignal } from '../../../../../core/types/signals.js';
import { isComposedDescendantOrSame } from '../../../page-shared/composed.js';
import { isTransparentBg } from '../../../page-shared/paint.js';
import { round2, toBoxRect } from '../../../page-shared/realm.js';
import { MAX_OCCLUDED_CONTROLS } from '../../wire/limits.js';
import { OVERLAY_PRUNE_SELECTOR, type ExtractorContext } from '../context.js';
import type { SampleResult } from '../sample.js';
import type { VisibilityResult } from '../visibility/cull.js';

export function collectOccludedControls(
  ctx: ExtractorContext,
  sample: SampleResult,
  visibility: VisibilityResult,
  atoms: readonly VisualAtom[],
): OccludedControlSignal[] {
  const { vw, vh, getRect, getStyle, buildSelector, buildLabel } = ctx;
  const { candidateElements, fixedOverlayRootSet, getFixedOverlayGroupId, getHitElementsAt } = visibility;

  const occludedControls: OccludedControlSignal[] = [];
  const stickyFixedBars: Array<{
    el: HTMLElement;
    rect: DOMRect;
    reason: 'sticky-header' | 'fixed-overlay';
  }> = [];
  const barCandidates = sample.select('header, nav, [role="banner"], body > div, main > div', 40);
  for (const bc of barCandidates) {
    if (stickyFixedBars.length >= 6) break;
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
    stickyFixedBars.push({
      el: bc,
      rect: br,
      reason: bs.position === 'sticky' ? 'sticky-header' : 'fixed-overlay',
    });
  }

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
      for (const bar of stickyFixedBars) {
        if (
          isComposedDescendantOrSame(bar.el, cand.el) ||
          isComposedDescendantOrSame(cand.el, bar.el)
        ) {
          continue;
        }
        const ox = Math.min(r.right, bar.rect.right) - Math.max(r.left, bar.rect.left);
        const oy = Math.min(r.bottom, bar.rect.bottom) - Math.max(r.top, bar.rect.top);
        if (ox < 4 || oy < 4) continue;
        probed++;
        const interL = Math.max(r.left, bar.rect.left);
        const interT = Math.max(r.top, bar.rect.top);
        const interR = Math.min(r.right, bar.rect.right);
        const interB = Math.min(r.bottom, bar.rect.bottom);
        const hitX = Math.max(1, Math.min(vw - 1, (interL + interR) / 2));
        const hitY = Math.max(1, Math.min(vh - 1, (interT + interB) / 2));
        const hits = getHitElementsAt(hitX, hitY);
        if (hits.length > 0) {
          const topHit = hits[0];
          if (
            isComposedDescendantOrSame(bar.el, topHit) &&
            !isComposedDescendantOrSame(cand.el, topHit)
          ) {
            occludedControls.push({
              occluderSelector: buildSelector(bar.el),
              occluderLabel: buildLabel(bar.el),
              occluderRect: toBoxRect(bar.rect),
              occludedSelector: buildSelector(cand.el),
              occludedLabel: buildLabel(cand.el),
              occludedRect: r,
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
              overlapDepthPx: round2(Math.min(ox, oy)),
              reason: bar.reason,
            });
          }
        }
        break;
      }
    }
  }
  return occludedControls;
}
