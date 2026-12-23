import {
  isTransparentBg,
  parseCssRgba,
  resolveEffectiveOpaqueBg,
  rgbColorDist,
} from '../../../page-shared/paint.js';
import { round2, toBoxRect } from '../../../page-shared/realm.js';
import type { CandidateElement, ExtractorContext } from '../context.js';
import { hasVisibleBgImage, matchesSolidBackdrop } from '../read/icon.js';
import type { TextReader } from '../read/text.js';

export function looksLikeVisualPill(
  ctx: ExtractorContext,
  el: HTMLElement,
  rect: DOMRect,
  style: CSSStyleDeclaration,
): boolean {
  let effW = rect.width;
  let effH = rect.height;
  const tf = style.transform;
  if (tf && tf !== 'none' && tf.startsWith('matrix(')) {
    const nums = tf
      .slice(7, -1)
      .split(',')
      .map((v) => Number.parseFloat(v.trim()));
    if (
      nums.length === 6 &&
      nums.every((n) => Number.isFinite(n)) &&
      (Math.abs(nums[1]) > 1e-4 || Math.abs(nums[2]) > 1e-4)
    ) {
      if (el.offsetWidth >= 1 && el.offsetHeight >= 1) {
        effW = el.offsetWidth;
        effH = el.offsetHeight;
      }
    }
  }
  if (effH < 18 || effH > 44 || effW < 28 || effW > 260) return false;
  if (el.tagName !== 'SPAN' && el.tagName !== 'DIV' && el.tagName !== 'A' && el.tagName !== 'LABEL') {
    return false;
  }
  const radius = Number.parseFloat(style.borderTopLeftRadius) || 0;
  if (radius < Math.min(4, effH * 0.2)) return false;
  const hasBorder =
    (Number.parseFloat(style.borderTopWidth) || 0) >= 1 &&
    (Number.parseFloat(style.borderBottomWidth) || 0) >= 1 &&
    style.borderTopStyle !== 'none' &&
    !isTransparentBg(style.borderTopColor);
  const hasBg =
    !isTransparentBg(style.backgroundColor) &&
    !matchesSolidBackdrop(ctx, el, rect, style.backgroundColor);
  const hasShadow = style.boxShadow !== 'none' && style.boxShadow.length > 4;
  if (!hasBorder && !hasBg && !hasShadow) return false;
  const rawText = (el.textContent ?? '').replace(/\s+/g, ' ').trim();
  if (!rawText || rawText.length > 24) return false;
  if (Math.abs(effW - effH) <= 2 && radius >= effH * 0.35 && rawText.length <= 2) {
    return false;
  }
  if (el.querySelector('input, select, textarea, button')) return false;
  if (el.querySelectorAll('a[href], [role="tab"], [role="radio"]').length >= 2) return false;
  return true;
}

export function isWrappedActionLink(
  ctx: ExtractorContext,
  textReader: TextReader,
  el: HTMLElement,
  rect: DOMRect,
  style: CSSStyleDeclaration,
): boolean {
  if (
    rect.height <= 44 ||
    rect.height > 88 ||
    rect.width < 56 ||
    rect.width > 320 ||
    !el.matches('a[href]:not([role]), [role="link"]') ||
    el.getAttribute('aria-disabled') === 'true' ||
    style.display === 'inline' ||
    style.textAlign !== 'center' ||
    Math.min(Number.parseFloat(style.paddingLeft), Number.parseFloat(style.paddingRight)) < 6 ||
    Math.min(Number.parseFloat(style.paddingTop), Number.parseFloat(style.paddingBottom)) < 3
  ) {
    return false;
  }

  const label = el.firstElementChild;
  if (
    el.childElementCount > 1 ||
    (label && (label.childElementCount > 0 || !label.matches('span, strong, em, b'))) ||
    el.parentElement?.closest('a[href], button, [role="button"], [role="link"]')
  ) {
    return false;
  }

  const backdrop = resolveEffectiveOpaqueBg(el.parentElement, ctx.getStyle);
  const visiblePaint = (color: string): boolean => {
    const rgba = parseCssRgba(color);
    return !!rgba && rgba[3] * rgbColorDist([rgba[0], rgba[1], rgba[2]], backdrop) >= 6;
  };
  const outlined =
    [style.borderTopWidth, style.borderRightWidth, style.borderBottomWidth, style.borderLeftWidth].every(
      (w) => Number.parseFloat(w) > 0,
    ) &&
    [style.borderTopColor, style.borderRightColor, style.borderBottomColor, style.borderLeftColor].every(
      visiblePaint,
    );
  return (outlined || visiblePaint(style.backgroundColor)) && textReader.countTextLines(el) === 2;
}

export function tryClassifyWrappedOrPill(
  ctx: ExtractorContext,
  textReader: TextReader,
  el: HTMLElement,
  rect: DOMRect,
  style: CSSStyleDeclaration,
  detectedSegmentedSet: Set<HTMLElement>,
  seenAtomElements: Set<HTMLElement>,
  candidateElements: CandidateElement[],
): boolean {
  if (isWrappedActionLink(ctx, textReader, el, rect, style) && !seenAtomElements.has(el)) {
    seenAtomElements.add(el);
    if (el.firstElementChild instanceof HTMLElement) seenAtomElements.add(el.firstElementChild);
    candidateElements.push({
      el,
      kind: 'control',
      subKind: 'pill',
      controlTag: 'link',
      isWrappedActionLink: true,
      hasDistinctSurface: true,
      rect: toBoxRect(rect),
    });
    return true;
  }
  if (looksLikeVisualPill(ctx, el, rect, style) && !seenAtomElements.has(el)) {
    let p = el.parentElement;
    while (p && p !== ctx.rootScope) {
      const pRole = p.getAttribute('role');
      if (
        seenAtomElements.has(p) &&
        (p.tagName === 'BUTTON' ||
          p.tagName === 'LI' ||
          pRole === 'option' ||
          pRole === 'menuitem' ||
          pRole === 'menuitemradio' ||
          pRole === 'menuitemcheckbox' ||
          detectedSegmentedSet.has(p))
      ) {
        return true;
      }
      p = p.parentElement;
    }
    seenAtomElements.add(el);
    const pillRadius = round2(Number.parseFloat(style.borderTopLeftRadius) || 0);
    const pillHasBorder =
      (Number.parseFloat(style.borderTopWidth) || 0) >= 1 &&
      (Number.parseFloat(style.borderBottomWidth) || 0) >= 1 &&
      style.borderTopStyle !== 'none' &&
      !isTransparentBg(style.borderTopColor);
    const pillHasBg =
      (!isTransparentBg(style.backgroundColor) &&
        !matchesSolidBackdrop(ctx, el, rect, style.backgroundColor)) ||
      hasVisibleBgImage(style.backgroundImage);
    const pillHasShadow = style.boxShadow !== 'none' && style.boxShadow.length > 4;
    candidateElements.push({
      el,
      kind: 'control',
      subKind: 'pill',
      isPillCandidate: true,
      hasDistinctSurface: pillHasBorder || pillHasBg || pillHasShadow,
      borderRadiusPx: pillRadius || undefined,
      controlTag: 'pill',
      rect: toBoxRect(rect),
    });
    return true;
  }
  return false;
}
