import { isTransparentBg } from '../../../page-shared/paint.js';
import { toBoxRect } from '../../../page-shared/realm.js';
import type { CandidateElement, ExtractorContext } from '../context.js';

export function tryClassifyFormLabel(
  el: HTMLElement,
  rect: DOMRect,
  seenAtomElements: Set<HTMLElement>,
  candidateElements: CandidateElement[],
): boolean {
  if (
    el.tagName !== 'LABEL' ||
    seenAtomElements.has(el) ||
    rect.height < 14 ||
    rect.height > 56 ||
    rect.width < 16 ||
    rect.width > 320 ||
    el.querySelector('input, select, textarea, button')
  ) {
    return false;
  }
  const lblText = (el.textContent ?? '').replace(/\s+/g, ' ').trim();
  if (lblText.length >= 1 && lblText.length <= 36) {
    seenAtomElements.add(el);
    candidateElements.push({
      el,
      kind: 'control',
      subKind: 'label',
      controlTag: 'label',
      rect: toBoxRect(rect),
    });
    return true;
  }
  return false;
}

/**
 * Climbs up to 3 ancestor levels from a borderless inner `<input>` to its visual
 * field wrapper (single-input or composite 2..4-input shell).
 */
export function resolveInputVisualShell(
  ctx: ExtractorContext,
  el: HTMLElement,
  rect: DOMRect,
  style: CSSStyleDeclaration,
): { visualEl: HTMLElement; visualRect: DOMRect } {
  const { rootScope, vw, isContentContainer, getRect, getStyle } = ctx;
  const hasBorder =
    (Number.parseFloat(style.borderTopWidth) || 0) > 0 &&
    (Number.parseFloat(style.borderBottomWidth) || 0) > 0 &&
    style.borderTopStyle !== 'none';
  const hasInputBg = !isTransparentBg(style.backgroundColor);
  if (hasBorder || hasInputBg) return { visualEl: el, visualRect: rect };

  let anc: HTMLElement | null = el.parentElement;
  let climbDepth = 0;
  while (
    anc &&
    anc !== rootScope &&
    anc !== document.body &&
    anc !== document.documentElement &&
    climbDepth < 3
  ) {
    climbDepth++;
    if (
      isContentContainer(anc) ||
      anc.tagName === 'FORM' ||
      anc.tagName === 'SECTION' ||
      anc.tagName === 'MAIN' ||
      anc.tagName === 'ARTICLE' ||
      anc.tagName === 'TD' ||
      anc.tagName === 'TH' ||
      anc.tagName === 'NAV'
    ) {
      break;
    }
    const ps = getStyle(anc);
    const pr = getRect(anc);
    const ancHasBorder =
      ((Number.parseFloat(ps.borderTopWidth) || 0) >= 0.5 && ps.borderTopStyle !== 'none') ||
      ((Number.parseFloat(ps.borderBottomWidth) || 0) >= 0.5 && ps.borderBottomStyle !== 'none');
    const ancHasBg = !isTransparentBg(ps.backgroundColor);
    const ancHasShadow = ps.boxShadow !== 'none' && ps.boxShadow.length > 4;
    if ((ancHasBorder || ancHasBg || ancHasShadow) && pr.height >= 24 && pr.height <= 72) {
      const visibleInputs = Array.from(
        anc.querySelectorAll<HTMLInputElement>('input:not([type="hidden"])'),
      ).filter((inp) => {
        if (inp.hidden || inp.getAttribute('aria-hidden') === 'true') return false;
        const is = getStyle(inp);
        return is.display !== 'none' && is.visibility !== 'hidden';
      });
      const hasBlockContent = Boolean(anc.querySelector('table, h1, h2, h3, nav, ul, ol'));
      const ancHasFourBorders =
        (Number.parseFloat(ps.borderTopWidth) || 0) >= 0.5 &&
        ps.borderTopStyle !== 'none' &&
        (Number.parseFloat(ps.borderBottomWidth) || 0) >= 0.5 &&
        ps.borderBottomStyle !== 'none' &&
        (Number.parseFloat(ps.borderLeftWidth) || 0) >= 0.5 &&
        ps.borderLeftStyle !== 'none' &&
        (Number.parseFloat(ps.borderRightWidth) || 0) >= 0.5 &&
        ps.borderRightStyle !== 'none';
      const nestedActionControls = Array.from(
        anc.querySelectorAll<HTMLElement>('button, a, [role="button"], [role="tab"]'),
      );
      const hasWideButton = nestedActionControls.some((b) => {
        if (b === el || b.hidden || b.getAttribute('aria-hidden') === 'true') return false;
        const bs = getStyle(b);
        if (bs.display === 'none' || bs.visibility === 'hidden') return false;
        return getRect(b).width > 32;
      });
      if (visibleInputs.length === 1 && !hasBlockContent && !hasWideButton) {
        const singleWidthOk =
          pr.width <= Math.max(rect.width * 2.5, rect.width + 160) ||
          (rect.width < 40 && ancHasFourBorders && pr.width <= Math.min(vw * 0.9, 960));
        if (singleWidthOk) {
          return { visualEl: anc, visualRect: pr };
        }
      } else if (
        visibleInputs.length >= 2 &&
        visibleInputs.length <= 4 &&
        !hasBlockContent &&
        !hasWideButton &&
        pr.width <= 520
      ) {
        let minInpTop = Number.POSITIVE_INFINITY;
        let maxInpTop = Number.NEGATIVE_INFINITY;
        let sumInputWidths = 0;
        let allInputsBorderless = true;
        for (const inp of visibleInputs) {
          const is = getStyle(inp);
          const ir = getRect(inp);
          const hasFourBorders =
            (Number.parseFloat(is.borderTopWidth) || 0) >= 0.5 &&
            is.borderTopStyle !== 'none' &&
            (Number.parseFloat(is.borderBottomWidth) || 0) >= 0.5 &&
            is.borderBottomStyle !== 'none' &&
            (Number.parseFloat(is.borderLeftWidth) || 0) >= 0.5 &&
            is.borderLeftStyle !== 'none' &&
            (Number.parseFloat(is.borderRightWidth) || 0) >= 0.5 &&
            is.borderRightStyle !== 'none';
          if (hasFourBorders) {
            allInputsBorderless = false;
            break;
          }
          if (ir.top < minInpTop) minInpTop = ir.top;
          if (ir.top > maxInpTop) maxInpTop = ir.top;
          sumInputWidths += ir.width;
        }
        if (
          allInputsBorderless &&
          maxInpTop - minInpTop <= 6 &&
          pr.width <= Math.max(sumInputWidths * 1.8, sumInputWidths + 160)
        ) {
          return { visualEl: anc, visualRect: pr };
        }
      }
    }
    anc = anc.parentElement;
  }
  return { visualEl: el, visualRect: rect };
}
