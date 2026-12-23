import { round2, toBoxRect } from '../../../page-shared/realm.js';
import type { CandidateElement, ExtractorContext } from '../context.js';
import type { TextReader } from '../read/text.js';

export function tryClassifyTopNavLink(
  ctx: ExtractorContext,
  textReader: TextReader,
  el: HTMLElement,
  rect: DOMRect,
  style: CSSStyleDeclaration,
  detectedSegmentedSet: Set<HTMLElement>,
  seenAtomElements: Set<HTMLElement>,
  candidateElements: CandidateElement[],
): boolean {
  const { vh, rootScope, getRect, getStyle } = ctx;
  const isStructuralTopNavLink = (): boolean => {
    if (rect.top < -4 || rect.top > 140) return false;
    if (el.closest('main, article, section, aside')) return false;
    const container =
      el.parentElement?.tagName === 'LI' && el.parentElement.parentElement
        ? el.parentElement.parentElement
        : el.parentElement;
    if (!container || container === document.body || container === document.documentElement) {
      return false;
    }
    const kids = container.children;
    if (kids.length < 4 || kids.length > 32) return false;
    let alignedShortLinks = 0;
    for (let ki = 0; ki < kids.length; ki++) {
      const ch = kids[ki];
      const link =
        ch.tagName === 'A'
          ? (ch as HTMLElement)
          : ch.tagName === 'LI' && ch.firstElementChild?.tagName === 'A'
            ? (ch.firstElementChild as HTMLElement)
            : null;
      if (!link || !link.hasAttribute('href')) continue;
      const lr = getRect(link);
      if (lr.width < 14 || lr.width > 180 || lr.height < 12 || lr.height > 90) continue;
      if (Math.abs(lr.top - rect.top) > 8) continue;
      const lt = (link.textContent ?? '').replace(/\s+/g, ' ').trim();
      if (lt.length >= 1 && lt.length <= 20) alignedShortLinks++;
    }
    return alignedShortLinks >= 4;
  };

  if (
    el.tagName !== 'A' ||
    !el.hasAttribute('href') ||
    seenAtomElements.has(el) ||
    rect.height < 12 ||
    rect.height > 90 ||
    rect.width < 16 ||
    rect.width > 220 ||
    rect.top < -4 ||
    rect.top > Math.min(240, vh * 0.35) ||
    el.closest(
      'h1, h2, h3, footer, [role="contentinfo"], [role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], article, table, p',
    ) ||
    (!el.closest('header, nav, [role="navigation"]') && !isStructuralTopNavLink()) ||
    el.querySelector('section, article, ul, ol, table, h1, h2, h3, p, button, input, select')
  ) {
    return false;
  }

  const navLinkText = (el.textContent ?? '').replace(/\s+/g, ' ').trim();
  if (navLinkText.length < 1 || navLinkText.length > 24) return false;

  let insideRecordedCtrl = false;
  let anc = el.parentElement;
  while (anc && anc !== rootScope) {
    if (seenAtomElements.has(anc)) {
      const ancRole = anc.getAttribute('role');
      if (
        anc.tagName === 'BUTTON' ||
        anc.tagName === 'A' ||
        ancRole === 'button' ||
        ancRole === 'option' ||
        ancRole === 'menuitem' ||
        detectedSegmentedSet.has(anc)
      ) {
        insideRecordedCtrl = true;
        break;
      }
    }
    anc = anc.parentElement;
  }
  if (insideRecordedCtrl || (textReader.countTextLines(el) ?? 1) > 1) return false;

  let navRadius = round2(Number.parseFloat(style.borderTopLeftRadius) || 0);
  if (navRadius === 0) {
    const pseudoBefore = getStyle(el, '::before');
    if (pseudoBefore.content !== 'none' && pseudoBefore.content !== 'normal') {
      navRadius = round2(Number.parseFloat(pseudoBefore.borderTopLeftRadius) || 0);
    }
    if (navRadius === 0 && el.children.length === 1) {
      const onlyCh = el.children[0] as HTMLElement;
      const chR = getRect(onlyCh);
      if (chR.width >= rect.width * 0.8 && chR.height >= rect.height * 0.8) {
        navRadius = round2(Number.parseFloat(getStyle(onlyCh).borderTopLeftRadius) || 0);
      }
    }
  }
  seenAtomElements.add(el);
  candidateElements.push({
    el,
    kind: 'control',
    subKind: 'nav-link',
    hasDistinctSurface: false,
    borderRadiusPx: navRadius || undefined,
    controlTag: 'nav-link',
    rect: toBoxRect(rect),
  });
  return true;
}
