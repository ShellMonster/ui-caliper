import { isTransparentBg, parseCssRgba, resolveEffectiveOpaqueBg, rgbColorDist } from '../../../page-shared/paint.js';
import { round2, toBoxRect } from '../../../page-shared/realm.js';
import { SEMANTIC_CARD_SELECTOR, type CandidateElement, type ExtractorContext } from '../context.js';

export function isNarrowGridItem(ctx: ExtractorContext, el: HTMLElement, rect: DOMRect): boolean {
  const { vw, getRect, getStyle, detectedCardSet, isVisibleGridNode, isVisibleWithinClippingAncestors } = ctx;
  if (
    rect.width < Math.max(100, vw * 0.3) ||
    rect.width > vw * 0.5 ||
    rect.height < 96 ||
    el.childElementCount < 2 ||
    el.closest('nav, [role="navigation"]')
  ) {
    return false;
  }
  let column = el;
  const parent = el.parentElement;
  if (parent && parent.childElementCount === 1 && !detectedCardSet.has(parent)) {
    column = parent;
  }
  const row = column.parentElement;
  if (!row) return false;
  const layout = getStyle(row);
  if (
    layout.display !== 'grid' &&
    layout.display !== 'inline-grid' &&
    !((layout.display === 'flex' || layout.display === 'inline-flex') && layout.flexDirection.startsWith('row'))
  ) {
    return false;
  }
  return [column.previousElementSibling, column.nextElementSibling].some((sibling) => {
    if (!(sibling instanceof HTMLElement)) return false;
    const peer = column === el ? sibling : sibling.firstElementChild;
    if (!(peer instanceof HTMLElement) || peer.childElementCount < 2) return false;
    const other = getRect(peer);
    return (
      Math.abs(other.width - rect.width) <= 8 &&
      other.height >= 96 &&
      Math.abs(other.top - rect.top) <= 16 &&
      Math.abs(other.left - rect.left) >= rect.width * 0.75 &&
      isVisibleGridNode(peer) &&
      (peer === sibling || isVisibleGridNode(sibling)) &&
      isVisibleWithinClippingAncestors(peer)
    );
  });
}

export function isPageNotice(
  ctx: ExtractorContext,
  el: HTMLElement,
  rect: DOMRect,
  style: CSSStyleDeclaration,
): boolean {
  const { spansPage, detectedCardSet, getRect, getStyle } = ctx;
  if (
    !el.matches('div[role="region"], section[role="region"]') ||
    Math.abs(rect.top + window.scrollY) > 1 ||
    !spansPage(rect) ||
    (style.position !== 'static' && style.position !== 'relative') ||
    style.borderRadius !== '0px' ||
    (style.outlineStyle !== 'none' && Number.parseFloat(style.outlineWidth) > 0 && !isTransparentBg(style.outlineColor)) ||
    (Number.parseFloat(style.borderTopWidth) > 0 && !isTransparentBg(style.borderTopColor)) ||
    (Number.parseFloat(style.borderBottomWidth) > 0 && !isTransparentBg(style.borderBottomColor)) ||
    (Number.parseFloat(style.borderLeftWidth) > 0 && !isTransparentBg(style.borderLeftColor)) ||
    (Number.parseFloat(style.borderRightWidth) > 0 && !isTransparentBg(style.borderRightColor))
  ) {
    return false;
  }
  const parent = el.parentElement;
  if (
    parent !== document.body &&
    (!parent?.matches('body > div:not([role])') || detectedCardSet.has(parent))
  ) {
    return false;
  }
  let next = el.nextElementSibling;
  for (let i = 0; next && i < 4; i++, next = next.nextElementSibling) {
    const bar = getRect(next);
    if (bar.width <= 1 || bar.height <= 1) continue;
    if (!next.matches('header, [role="banner"]')) {
      if (!next.matches('nav, [role="navigation"]')) return false;
      if (parent !== document.body && !next.nextElementSibling?.matches('main, [role="main"]')) {
        return false;
      }
    }
    const barStyle = getStyle(next);
    return (
      spansPage(bar) &&
      Math.abs(bar.top - rect.bottom) <= 1 &&
      barStyle.visibility === 'visible' &&
      Number.parseFloat(barStyle.opacity) >= 0.2
    );
  }
  return false;
}

export function hasSimilarSiblingCard(ctx: ExtractorContext, el: HTMLElement, rect: DOMRect): boolean {
  const { vw, detectedCardSet, isVisibleGridNode, getRect, isVisibleWithinClippingAncestors } = ctx;
  if (rect.width >= vw * 0.85 || rect.height < 64) return false;
  let itemNode: HTMLElement = el;
  const directParent = el.parentElement;
  if (
    directParent &&
    directParent !== document.body &&
    directParent.childElementCount === 1 &&
    !detectedCardSet.has(directParent)
  ) {
    itemNode = directParent;
  }
  const listParent = itemNode.parentElement;
  if (!listParent || listParent === document.body || listParent.childElementCount < 2) return false;
  const children = listParent.children;
  const limit = Math.min(children.length, 24);
  let matches = 0;
  for (let i = 0; i < limit; i++) {
    const sib = children[i];
    if (!(sib instanceof HTMLElement) || sib === itemNode) continue;
    const peer = itemNode === el ? sib : sib.firstElementChild;
    if (!(peer instanceof HTMLElement) || peer === el) continue;
    if (!isVisibleGridNode(peer)) continue;
    if (peer !== sib && !isVisibleGridNode(sib)) continue;
    const pr = getRect(peer);
    if (pr.width < 120 || pr.height < 64) continue;
    if (
      Math.abs(pr.width - rect.width) <= Math.max(16, rect.width * 0.12) &&
      Math.max(pr.height, rect.height) / Math.min(pr.height, rect.height) <= 1.65 &&
      isVisibleWithinClippingAncestors(peer)
    ) {
      matches++;
      if (matches >= 1) return true;
    }
  }
  return false;
}

export function looksLikeVisualCard(
  ctx: ExtractorContext,
  el: HTMLElement,
  rect: DOMRect,
  style: CSSStyleDeclaration,
): boolean {
  const { vw, vh, explicitCardSelector, pageNotices, getStyle } = ctx;
  if (
    el.tagName === 'SELECT' ||
    el.tagName === 'INPUT' ||
    el.tagName === 'BUTTON' ||
    el.tagName === 'TEXTAREA'
  ) {
    return false;
  }
  const cardRole = el.getAttribute('role');
  if (
    cardRole === 'combobox' ||
    cardRole === 'listbox' ||
    cardRole === 'button' ||
    cardRole === 'searchbox' ||
    cardRole === 'textbox' ||
    cardRole === 'group' ||
    cardRole === 'tablist' ||
    cardRole === 'menu' ||
    cardRole === 'menubar' ||
    cardRole === 'option'
  ) {
    return false;
  }
  if (el.hasAttribute('aria-haspopup') || (el.hasAttribute('aria-expanded') && rect.height <= 64)) {
    return false;
  }

  if (rect.width < 160 && !isNarrowGridItem(ctx, el, rect)) return false;
  const short = rect.height < 40;
  if (short && (cardRole !== 'region' || el.offsetHeight < 40)) return false;
  if (rect.width >= vw * 0.96 && rect.height >= vh * 0.9) return false;
  if (el.matches(explicitCardSelector)) return !short;
  const hasSideVisibleBorder = (side: 'Top' | 'Bottom' | 'Left' | 'Right'): boolean =>
    (Number.parseFloat(style[`border${side}Width`]) || 0) >= 1 &&
    style[`border${side}Style`] !== 'none' &&
    !isTransparentBg(style[`border${side}Color`]);
  const hasBorder =
    (Number.parseFloat(style.borderTopWidth) || 0) >= 1 &&
    (Number.parseFloat(style.borderBottomWidth) || 0) >= 1 &&
    style.borderTopStyle !== 'none';
  const hasAllFourVisibleBorders =
    hasSideVisibleBorder('Top') &&
    hasSideVisibleBorder('Bottom') &&
    hasSideVisibleBorder('Left') &&
    hasSideVisibleBorder('Right');
  const hasShadow = style.boxShadow !== 'none' && style.boxShadow.length > 4;
  const hasBg = !isTransparentBg(style.backgroundColor);

  if (el.matches(SEMANTIC_CARD_SELECTOR)) {
    if (hasBg && !hasShadow && isPageNotice(ctx, el, rect, style)) {
      pageNotices.add(el);
      return false;
    }
    if (
      rect.height <= 56 &&
      rect.width < vw * 0.9 &&
      el.querySelector('select, input:not([type="hidden"]), [role="combobox"]')
    ) {
      return false;
    }
    return !short && (hasBg || hasBorder || hasAllFourVisibleBorders || hasShadow);
  }
  if (
    rect.height <= 56 &&
    rect.width < vw * 0.9 &&
    el.querySelector('select, input:not([type="hidden"]), [role="combobox"]')
  ) {
    return false;
  }
  if (el.tagName !== 'DIV' && el.tagName !== 'SECTION' && el.tagName !== 'MAIN') {
    return false;
  }
  const tlR = Number.parseFloat(style.borderTopLeftRadius) || 0;
  const trR = Number.parseFloat(style.borderTopRightRadius) || 0;
  const blR = Number.parseFloat(style.borderBottomLeftRadius) || 0;
  const brR = Number.parseFloat(style.borderBottomRightRadius) || 0;
  const maxRadius = Math.max(tlR, trR, blR, brR);
  if (maxRadius >= 4 && (hasBorder || hasShadow) && hasBg) {
    if (rect.height < 56 && rect.width < 200) return false;
    return (
      el.children.length >= 2 ||
      (el.children.length >= 1 && rect.width >= 220 && (hasBorder || hasShadow))
    );
  }
  if (
    hasBg &&
    rect.width >= 140 &&
    rect.height >= 64 &&
    el.children.length >= 1 &&
    !el.closest('header, nav, [role="navigation"]')
  ) {
    const bgRgba = parseCssRgba(style.backgroundColor);
    if (bgRgba && bgRgba[3] >= 0.85) {
      const parentBg = resolveEffectiveOpaqueBg(el.parentElement, getStyle);
      if (
        rgbColorDist([bgRgba[0], bgRgba[1], bgRgba[2]], parentBg) >= 10 &&
        hasSimilarSiblingCard(ctx, el, rect)
      ) {
        return true;
      }
    }
  }
  if (
    !hasBg &&
    hasAllFourVisibleBorders &&
    rect.height >= 48 &&
    rect.height <= 420 &&
    rect.width >= 180 &&
    rect.width < vw * 0.92 &&
    !el.closest('header, nav, [role="navigation"]') &&
    (el.children.length >= 1 || (el.textContent ?? '').trim().length >= 16)
  ) {
    return true;
  }
  return false;
}

export function tryClassifyCard(
  ctx: ExtractorContext,
  el: HTMLElement,
  rect: DOMRect,
  style: CSSStyleDeclaration,
  seenAtomElements: Set<HTMLElement>,
  candidateElements: CandidateElement[],
): boolean {
  if (!looksLikeVisualCard(ctx, el, rect, style)) return false;
  ctx.detectedCardSet.add(el);
  if (!seenAtomElements.has(el)) {
    seenAtomElements.add(el);
    const tlR = Number.parseFloat(style.borderTopLeftRadius) || 0;
    const trR = Number.parseFloat(style.borderTopRightRadius) || 0;
    const blR = Number.parseFloat(style.borderBottomLeftRadius) || 0;
    const brR = Number.parseFloat(style.borderBottomRightRadius) || 0;
    const maxRadius = round2(Math.max(tlR, trR, blR, brR));
    const topRadius = round2(Math.max(tlR, trR));
    const bottomRadius = round2(Math.max(blR, brR));
    const hasVisibleBorder =
      ((Number.parseFloat(style.borderTopWidth) || 0) >= 1 && style.borderTopStyle !== 'none') ||
      ((Number.parseFloat(style.borderBottomWidth) || 0) >= 1 && style.borderBottomStyle !== 'none');
    const hasShadow = style.boxShadow !== 'none' && style.boxShadow.length > 4;
    const hasDistinctSurface = !isTransparentBg(style.backgroundColor) || hasVisibleBorder || hasShadow;
    const isFlushJoined = el.getAttribute('data-flush-joined') === 'true';
    candidateElements.push({
      el,
      kind: 'card',
      subKind: 'card',
      hasDistinctSurface,
      borderRadiusPx: maxRadius,
      topBorderRadiusPx: topRadius,
      bottomBorderRadiusPx: bottomRadius,
      isFlushJoined: isFlushJoined || undefined,
      rect: toBoxRect(rect),
    });
  }
  return true;
}
