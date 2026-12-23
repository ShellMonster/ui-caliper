import { toBoxRect } from '../../../page-shared/realm.js';
import type { CandidateElement } from '../context.js';

export function tryClassifyHeading(
  el: HTMLElement,
  rect: DOMRect,
  seenAtomElements: Set<HTMLElement>,
  candidateElements: CandidateElement[],
): boolean {
  if (el.tagName !== 'H1' && el.tagName !== 'H2' && el.tagName !== 'H3') return false;
  if (
    rect.width >= 20 &&
    rect.height >= 14 &&
    rect.height <= 220 &&
    !seenAtomElements.has(el) &&
    !el.querySelector('article, section, table, form, ul, ol, nav')
  ) {
    const hText = (el.textContent ?? '').replace(/\s+/g, ' ').trim();
    if (hText.length >= 1 && hText.length <= 120) {
      seenAtomElements.add(el);
      candidateElements.push({
        el,
        kind: 'heading',
        subKind: 'heading',
        rect: toBoxRect(rect),
      });
    }
  }
  return true;
}
