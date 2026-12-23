import { toBoxRect } from '../../../page-shared/realm.js';
import type { CandidateElement } from '../context.js';

export function tryClassifyTable(
  el: HTMLElement,
  rect: DOMRect,
  seenAtomElements: Set<HTMLElement>,
  candidateElements: CandidateElement[],
): boolean {
  if (el.tagName !== 'TABLE' && el.getAttribute('role') !== 'grid') return false;
  if (rect.width >= 160 && rect.height >= 48 && !seenAtomElements.has(el)) {
    seenAtomElements.add(el);
    candidateElements.push({
      el,
      kind: 'table',
      subKind: 'table',
      rect: toBoxRect(rect),
    });
  }
  return true;
}
