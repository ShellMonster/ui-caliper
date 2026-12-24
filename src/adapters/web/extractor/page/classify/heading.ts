import { toBoxRect } from '../../../page-shared/realm.js';
import type { CandidateElement } from '../context.js';

/** Parses ARIA `aria-level` strictly as an integer `"1".."6"` (rejecting `"1.5"`, `"0"`, `"7"`). */
export function parseStrictAriaHeadingLevel(el: Element): number | undefined {
  const raw = el.getAttribute('aria-level');
  if (raw === null) return undefined;
  const trimmed = raw.trim();
  if (!/^[1-6]$/.test(trimmed)) return undefined;
  return Number(trimmed);
}

export function tryClassifyHeading(
  el: HTMLElement,
  rect: DOMRect,
  seenAtomElements: Set<HTMLElement>,
  candidateElements: CandidateElement[],
): boolean {
  const isNativeHeading = el.tagName === 'H1' || el.tagName === 'H2' || el.tagName === 'H3';
  const isAriaHeading =
    !isNativeHeading &&
    (el.getAttribute('role') ?? '').trim().toLowerCase() === 'heading' &&
    parseStrictAriaHeadingLevel(el) !== undefined;
  if (!isNativeHeading && !isAriaHeading) return false;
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
