import type { VisualAtom } from '../../../../../core/types/atom.js';
import type { ContainerOverflowSignal } from '../../../../../core/types/signals.js';
import { isComposedDescendantOrSame } from '../../../page-shared/composed.js';
import { parseCssRgba } from '../../../page-shared/paint.js';
import { round2, toBoxRect } from '../../../page-shared/realm.js';
import { MAX_CLIP_SCANNED, MAX_CONTAINER_OVERFLOWS } from '../../wire/limits.js';
import { SKIP_TAGS, type ExtractorContext } from '../context.js';
import {
  isHiddenOrInCollapsedAncestor,
  isSrOnlyHidden,
  isTextNodeVisuallyHidden,
} from '../read/text.js';
import type { SampleResult } from '../sample.js';
import type { VisibilityResult } from '../visibility/cull.js';
import { createBoundedTextWalker, type RecordOverflowFn } from './overflow.js';

export function collectSilentClips(
  ctx: ExtractorContext,
  sample: SampleResult,
  visibility: VisibilityResult,
  atoms: readonly VisualAtom[],
  containerOverflows: ContainerOverflowSignal[],
  recordOverflow: RecordOverflowFn,
): { clipScanned: number } {
  const {
    vw,
    vh,
    viewportOnly,
    pageNotices,
    detectedCardSet,
    getRect,
    getStyle,
    isVisibleWithinClippingAncestors,
    buildSelector,
    buildLabel,
  } = ctx;
  const { signalNodes, traversable, noticeContent } = sample;
  const { candidateElements, getHitElementsAt } = visibility;

  let clipScanned = 0;
  for (const el of signalNodes) {
    if (
      containerOverflows.length >= MAX_CONTAINER_OVERFLOWS ||
      clipScanned >= MAX_CLIP_SCANNED
    ) {
      break;
    }
    const s = getStyle(el);
    const clipsX = s.overflowX === 'hidden' || s.overflowX === 'clip';
    const clipsY = s.overflowY === 'hidden' || s.overflowY === 'clip';
    if (!clipsX && !clipsY) continue;
    if (
      !el.matches(
        'td, th, [role="cell"], [role="columnheader"], p, span, div, section[role="region"], li, a, h1, h2, h3',
      )
    ) {
      continue;
    }
    if (el.tagName === 'SECTION' && !pageNotices.has(el)) continue;
    if (SKIP_TAGS.has(el.tagName)) continue;
    if (el.getAttribute('role') === 'list' || el.getAttribute('role') === 'listbox') continue;
    const r = getRect(el);
    if (r.width < 24 || r.height < 16) continue;
    if (viewportOnly && (r.bottom <= 0 || r.top >= vh || r.right <= 0 || r.left >= vw)) continue;
    const isCell = el.tagName === 'TD' || el.tagName === 'TH' || el.getAttribute('role') === 'cell';
    const isNotice = pageNotices.has(el);
    if (!isNotice) {
      const isCard = detectedCardSet.has(el);
      const isLeafText =
        el.children.length === 0 ||
        (el.children.length <= 3 &&
          !el.querySelector('div, section, article, table, ul, ol, button, input'));
      if (!isCell && !isCard && !isLeafText) continue;
      if (isCard && el.querySelector('[role="list"], [role="listbox"], table')) continue;
      if ((el.textContent ?? '').replace(/\s+/g, ' ').trim().length < 2) continue;
    }

    if (isHiddenOrInCollapsedAncestor(ctx, el)) continue;
    const selfTextIndent = Number.parseFloat(s.textIndent) || 0;
    if (
      Math.abs(selfTextIndent) >= Math.max(r.width * 2, 500) &&
      (s.overflowX === 'hidden' || s.overflowX === 'clip')
    ) {
      continue;
    }

    if (!isVisibleWithinClippingAncestors(el)) continue;
    if (el.tagName === 'A' && (s.position === 'absolute' || s.position === 'fixed')) {
      const z = Number.parseInt(s.zIndex, 10);
      if (Number.isFinite(z) && z < 0) continue;
      if (typeof document.elementsFromPoint === 'function') {
        const cx = Math.max(1, Math.min(vw - 1, r.left + r.width / 2));
        const cy = Math.max(1, Math.min(vh - 1, r.top + r.height / 2));
        const hits = getHitElementsAt(cx, cy);
        if (
          hits.length > 0 &&
          !isComposedDescendantOrSame(el, hits[0]) &&
          !isComposedDescendantOrSame(hits[0], el)
        ) {
          const topS = getStyle(hits[0]);
          const topBg = parseCssRgba(topS.backgroundColor);
          if (
            (topBg && topBg[3] >= 0.85) ||
            hits[0].tagName === 'IMG' ||
            hits[0].tagName === 'CANVAS' ||
            hits[0].closest('table, [role="grid"], header, nav') !== null
          ) {
            continue;
          }
        }
      }
    }

    clipScanned++;
    const styleRecord = s as unknown as Record<string, string>;
    const webkitLineClampVal = Number.parseInt(styleRecord.webkitLineClamp ?? '0', 10);
    const stdLineClampVal = Number.parseInt(styleRecord.lineClamp ?? '0', 10);
    const hasLineClamp =
      (Number.isFinite(webkitLineClampVal) && webkitLineClampVal > 0) ||
      (Number.isFinite(stdLineClampVal) && stdLineClampVal > 0);
    const hasEllipsis = s.textOverflow === 'ellipsis';
    const hasGradientMask = (stObj: CSSStyleDeclaration): boolean => {
      const rec = stObj as unknown as Record<string, string>;
      const mi = (stObj.maskImage ?? '').toLowerCase();
      const wmi = (rec.webkitMaskImage ?? '').toLowerCase();
      return mi.includes('gradient(') || wmi.includes('gradient(');
    };
    const hasFadePseudo = (pseudo: '::after' | '::before'): boolean => {
      const ps = getStyle(el, pseudo);
      return (
        ps.content !== 'none' &&
        ps.content !== 'normal' &&
        ps.position === 'absolute' &&
        (ps.backgroundImage.toLowerCase().includes('gradient(') || hasGradientMask(ps))
      );
    };
    const hasIntentionalFadeMask =
      hasGradientMask(s) ||
      (el.parentElement !== null && hasGradientMask(getStyle(el.parentElement))) ||
      hasFadePseudo('::after') ||
      hasFadePseudo('::before');

    if (hasLineClamp || hasIntentionalFadeMask) continue;
    const recordClip = (direction: ContainerOverflowSignal['direction'], overflowPx: number) => {
      const boxRect = toBoxRect(r);
      const sel = buildSelector(el);
      const lbl = buildLabel(el);
      recordOverflow({
        kind: 'silent-clip',
        containerSelector: sel,
        containerLabel: lbl,
        containerRect: boxRect,
        offenderSelector: sel,
        offenderLabel: lbl,
        offenderRect: boxRect,
        direction,
        overflowPx,
      });
    };
    const overW = round2(el.scrollWidth - el.clientWidth);
    const overH = round2(el.scrollHeight - el.clientHeight);
    if (isNotice) {
      const edges = noticeContent.get(el)?.edges;
      if (!edges) continue;
      const { controls, x, y } = edges;
      const controlRight = round2(controls.right - x.end);
      const controlBottom = round2(controls.bottom - y.end);
      const controlLeft = round2(x.start - controls.left);
      const controlTop = round2(y.start - controls.top);
      const textRight = round2(Math.min(overW * x.scale, edges.right - x.end));
      const textBottom = round2(Math.min(overH * y.scale, edges.bottom - y.end));
      if (clipsX && !hasEllipsis && (controlRight > 1.5 || textRight > 2.5)) {
        recordClip('right', Math.max(controlRight, textRight));
      }
      if (clipsY && (controlBottom > 1.5 || textBottom > 4.5)) {
        recordClip('bottom', Math.max(controlBottom, textBottom));
      }
      if (clipsX && controlLeft > 1.5) recordClip('left', controlLeft);
      if (clipsY && controlTop > 1.5) recordClip('top', controlTop);
      continue;
    }
    const checkRight = clipsX && overW > 2.5 && !hasEllipsis;
    const checkBottom = clipsY && overH > 4.5 && el.tagName !== 'SPAN';
    if (!checkRight && !checkBottom) continue;

    const hasDescendantEllipsisOrClamp = (
      node: HTMLElement,
      stopAt: HTMLElement,
      axis: 'x' | 'y',
      stopRect: DOMRect,
    ): boolean => {
      let cur: HTMLElement | null = node;
      for (let d = 0; cur && cur !== stopAt && d < 6; d++, cur = cur.parentElement) {
        const cs = getStyle(cur);
        const cr = getRect(cur);
        if (axis === 'x' && cr.right > stopRect.right + 1.5) continue;
        if (axis === 'y' && cr.bottom > stopRect.bottom + 1.5) continue;
        const rec = cs as unknown as Record<string, string>;
        const wlc = Number.parseInt(rec.webkitLineClamp ?? '0', 10);
        const slc = Number.parseInt(rec.lineClamp ?? '0', 10);
        if ((Number.isFinite(wlc) && wlc > 0) || (Number.isFinite(slc) && slc > 0)) return true;
        if (axis === 'x') {
          if (
            (cs.textOverflow === 'ellipsis' &&
              (cs.overflowX === 'hidden' || cs.overflowX === 'clip') &&
              cur.scrollWidth > cur.clientWidth + 1) ||
            cs.overflowX === 'auto' ||
            cs.overflowX === 'scroll'
          ) {
            return true;
          }
        } else if (cs.overflowY === 'auto' || cs.overflowY === 'scroll') {
          return true;
        }
      }
      return false;
    };

    const offscreenIndentFloor = Math.max(r.width * 2, 500);
    let maxContentRight = Number.NEGATIVE_INFINITY;
    let maxContentBottom = Number.NEGATIVE_INFINITY;
    let measuredRight = false;
    let measuredBottom = false;
    let skippedIntentionalClipRight = false;
    let skippedIntentionalClipBottom = false;
    try {
      const nextText = createBoundedTextWalker(traversable, el, 96);
      const rng = document.createRange();
      let tn = nextText();
      let tCount = 0;
      while (tn && tCount < 12) {
        if (tn.nodeValue && tn.nodeValue.trim().length > 0) {
          tCount++;
          const pEl = tn.parentElement;
          if (pEl && !SKIP_TAGS.has(pEl.tagName)) {
            const ps = getStyle(pEl);
            const isOffscreenIndent =
              Math.abs(Number.parseFloat(ps.textIndent) || 0) >= offscreenIndentFloor &&
              (clipsX || ps.overflowX === 'hidden' || ps.overflowX === 'clip');
            if (
              ps.display !== 'none' &&
              ps.visibility !== 'hidden' &&
              ps.pointerEvents !== 'none' &&
              !isTextNodeVisuallyHidden(ctx, tn, el) &&
              !isSrOnlyHidden(ctx, pEl, ps) &&
              !isOffscreenIndent
            ) {
              const rawVal = tn.nodeValue;
              const startTrim = rawVal.search(/\S/);
              let endTrim = rawVal.length;
              while (endTrim > startTrim && /\s/.test(rawVal[endTrim - 1])) endTrim--;
              if (startTrim < 0 || endTrim <= startTrim) {
                tn = nextText();
                continue;
              }
              rng.setStart(tn, startTrim);
              rng.setEnd(tn, endTrim);
              if (checkRight) {
                if (hasDescendantEllipsisOrClamp(pEl, el, 'x', r)) {
                  skippedIntentionalClipRight = true;
                } else {
                  const tr = rng.getBoundingClientRect();
                  if (tr.width >= 1 && tr.height >= 1) {
                    if (tr.right > maxContentRight) maxContentRight = tr.right;
                    measuredRight = true;
                  }
                }
              }
              if (checkBottom) {
                if (hasDescendantEllipsisOrClamp(pEl, el, 'y', r)) {
                  skippedIntentionalClipBottom = true;
                } else {
                  const rects = rng.getClientRects();
                  const maxRects = Math.min(rects.length, 24);
                  for (let ri = 0; ri < maxRects; ri++) {
                    const tr = rects[ri];
                    if (tr.width >= 1 && tr.height >= 1) {
                      if (tr.bottom > maxContentBottom) maxContentBottom = tr.bottom;
                      measuredBottom = true;
                    }
                  }
                }
              }
            } else {
              skippedIntentionalClipRight = true;
              skippedIntentionalClipBottom = true;
            }
          }
        }
        tn = nextText();
      }
    } catch {
      // Ignore range errors
    }

    const maxDirectCh = Math.min(el.children.length, 12);
    for (let ci = 0; ci < maxDirectCh; ci++) {
      const ch = el.children[ci] as HTMLElement;
      if (!traversable.has(ch)) continue;
      const cs = getStyle(ch);
      const isChildOffscreenIndent =
        Math.abs(Number.parseFloat(cs.textIndent) || 0) >= offscreenIndentFloor &&
        (clipsX || cs.overflowX === 'hidden' || cs.overflowX === 'clip');
      if (
        cs.display === 'none' ||
        cs.visibility === 'hidden' ||
        cs.pointerEvents === 'none' ||
        isSrOnlyHidden(ctx, ch, cs) ||
        isChildOffscreenIndent
      ) {
        continue;
      }
      const cr = getRect(ch);
      if (cr.width >= 1 && cr.height >= 1) {
        if (checkRight) {
          const childFitsWithinEl = cr.right <= r.right + 1.5;
          const childTruncatesOwnText =
            childFitsWithinEl &&
            ((cs.textOverflow === 'ellipsis' &&
              (cs.overflowX === 'hidden' || cs.overflowX === 'clip') &&
              ch.scrollWidth > ch.clientWidth + 1) ||
              cs.overflowX === 'auto' ||
              cs.overflowX === 'scroll' ||
              (skippedIntentionalClipRight && ch.scrollWidth > ch.clientWidth + 2));
          const chRight = childTruncatesOwnText
            ? cr.right
            : Math.max(cr.right, cr.left + ch.scrollWidth);
          if (chRight > maxContentRight) maxContentRight = chRight;
          measuredRight = true;
        }
        if (checkBottom && ch.matches('img, svg, canvas, video, button, input, select')) {
          if (cr.bottom > maxContentBottom) maxContentBottom = cr.bottom;
          measuredBottom = true;
        }
      }
    }

    const afterStyle = getStyle(el, '::after');
    const beforeStyle = getStyle(el, '::before');
    const hasDecorPseudo =
      (afterStyle.content !== 'none' &&
        afterStyle.content !== 'normal' &&
        afterStyle.content !== '' &&
        afterStyle.position === 'absolute' &&
        afterStyle.pointerEvents === 'none') ||
      (beforeStyle.content !== 'none' &&
        beforeStyle.content !== 'normal' &&
        beforeStyle.content !== '' &&
        beforeStyle.position === 'absolute' &&
        beforeStyle.pointerEvents === 'none');

    let recordedRightClip = false;
    if (checkRight) {
      const borderR = Number.parseFloat(s.borderRightWidth) || 0;
      const padR = Number.parseFloat(s.paddingRight) || 0;
      const innerRightLimit = r.right - borderR - padR;
      const realOverflow = measuredRight ? round2(maxContentRight - innerRightLimit) : overW;
      const isFalseClip =
        (!measuredRight && skippedIntentionalClipRight) ||
        (measuredRight && realOverflow <= 1.5) ||
        (hasDecorPseudo && (!measuredRight || realOverflow <= 1.5));

      if (!isFalseClip) {
        const reportedOver =
          hasDecorPseudo && measuredRight ? round2(Math.min(overW, realOverflow)) : overW;
        if (reportedOver > 2.5) {
          recordClip('right', reportedOver);
          recordedRightClip = true;
        }
      }
    }
    if (!recordedRightClip && checkBottom) {
      const borderB = Number.parseFloat(s.borderBottomWidth) || 0;
      const innerBottomLimit = r.bottom - borderB;
      const realOverflow = measuredBottom ? round2(maxContentBottom - innerBottomLimit) : overH;
      const isFalseClip =
        (!measuredBottom && skippedIntentionalClipBottom) ||
        (measuredBottom && realOverflow <= 2.5) ||
        (hasDecorPseudo && (!measuredBottom || realOverflow <= 2.5));

      if (!isFalseClip) {
        const reportedOver =
          hasDecorPseudo && measuredBottom ? round2(Math.min(overH, realOverflow)) : overH;
        if (reportedOver > 2.5) recordClip('bottom', reportedOver);
      }
    }
  }

  // Probe D: Top-bar navigation links partially clipped past their enclosing header/nav container
  for (let i = 0; i < candidateElements.length; i++) {
    if (containerOverflows.length >= MAX_CONTAINER_OVERFLOWS) break;
    const item = candidateElements[i];
    if (item.subKind !== 'nav-link') continue;
    const isScrollableNav = atoms[i]?.insideScrollWrapper === true;
    let anc = item.el.parentElement;
    let depth = 0;
    while (anc && anc !== document.documentElement && depth < 6) {
      depth++;
      const as = getStyle(anc);
      const isHardClip = as.overflowX === 'hidden' || as.overflowX === 'clip';
      const isTinyAccidentalAutoOverflow =
        (as.overflowX === 'auto' || as.overflowX === 'scroll') &&
        anc.scrollWidth > anc.clientWidth + 2 &&
        anc.scrollWidth - anc.clientWidth <= 24;
      if (isHardClip || isTinyAccidentalAutoOverflow) {
        const ar = getRect(anc);
        const scale = ar.width / (anc.offsetWidth || 1);
        const clipRight = ar.left + anc.clientLeft * scale + anc.clientWidth * scale;
        if (item.rect.left < clipRight - 4 && item.rect.right > clipRight + 2) {
          if (!isTinyAccidentalAutoOverflow && !isScrollableNav && clipRight >= vw - 1) {
            break;
          }
          recordOverflow({
            kind: 'silent-clip',
            containerSelector: buildSelector(anc),
            containerLabel: buildLabel(anc),
            containerRect: toBoxRect(ar),
            offenderSelector: buildSelector(item.el),
            offenderLabel: buildLabel(item.el),
            offenderRect: item.rect,
            direction: 'right',
            overflowPx: round2(item.rect.right - clipRight),
          });
          break;
        }
      }
      anc = anc.parentElement;
    }
  }

  return { clipScanned };
}
