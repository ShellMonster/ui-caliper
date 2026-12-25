import { isTransparentBg } from '../../../page-shared/paint.js';
import { toBoxRect } from '../../../page-shared/realm.js';
import { MAX_SEGMENTED_CHILDREN } from '../../wire/limits.js';
import type { CandidateElement, ExtractorContext } from '../context.js';
import { shouldRejectSegmentedTrackForButtons } from '../coverage/recall.js';
import { matchesSolidBackdrop } from '../read/icon.js';

export function isSegmentedTrack(
  ctx: ExtractorContext,
  el: HTMLElement,
  rect: DOMRect,
  remainingDomBudget?: number,
): boolean {
  const { getRect, getStyle } = ctx;
  if (rect.height < 24 || rect.height > 46 || rect.width < 48) return false;
  if (el.matches('[role="toolbar"], [role="menubar"]')) return false;

  const childCount = el.childElementCount;
  const maxChildren =
    remainingDomBudget !== undefined
      ? Math.min(MAX_SEGMENTED_CHILDREN, Math.max(0, remainingDomBudget))
      : MAX_SEGMENTED_CHILDREN;
  if (childCount < 2 || childCount > maxChildren) return false;

  const children = Array.from(el.children) as HTMLElement[];
  const readCache = { getRect, getStyle };
  if (shouldRejectSegmentedTrackForButtons(el, children, readCache)) return false;

  const style = getStyle(el);

  const hasSelection = (rounded: boolean) => {
    if (el.matches('[role="tablist"], [role="radiogroup"]')) return true;
    if (children.every((c) => c.matches('[aria-pressed], [aria-selected], [aria-checked]'))) {
      return true;
    }
    let active = false;
    for (const child of children) {
      const cs = getStyle(child);
      if (isTransparentBg(cs.backgroundColor) || cs.backgroundColor === style.backgroundColor) {
        continue;
      }
      if (active || (rounded && Number.parseFloat(cs.borderTopLeftRadius) < 4)) return false;
      active = true;
    }
    return active;
  };

  if (el.getAttribute('data-segmented-control') === 'true') {
    if (rect.width > 480 && !hasSelection(false)) return false;
    return true;
  }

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

  if (el.getAttribute('role') === 'group') {
    const pressedBtns = children.filter(
      (c) => c.tagName === 'BUTTON' && c.hasAttribute('aria-pressed'),
    );
    if (pressedBtns.length >= 2 && pressedBtns.length === children.length) {
      const sortedRects = pressedBtns.map((c) => getRect(c)).sort((a, b) => a.left - b.left);
      let tight = true;
      for (let i = 1; i < sortedRects.length; i++) {
        if (sortedRects[i].left - sortedRects[i - 1].right > 6) {
          tight = false;
          break;
        }
      }
      if (tight) return true;
    }
  }

  const tilesTrack = () => {
    if (children.length > 12 || el.closest('header, nav, [role="navigation"]')) return false;
    const widths = children.map((c) => getRect(c).width);
    return widths.every((w) => w > 0) && widths.reduce((sum, w) => sum + w, 0) >= rect.width * 0.9;
  };

  const clips =
    style.overflowX === 'hidden' ||
    style.overflowX === 'clip' ||
    style.overflowY === 'hidden' ||
    style.overflowY === 'clip';
  const radius = Number.parseFloat(style.borderTopLeftRadius) || 0;
  if ((hasBorder || clips) && (clips || radius >= 4) && (rect.width <= 480 || tilesTrack())) {
    if (children.every((c) => c.tagName === 'BUTTON')) {
      const sortedRects = children.map((c) => getRect(c)).sort((a, b) => a.left - b.left);
      let allSameRowTight = true;
      for (let i = 1; i < sortedRects.length; i++) {
        const gapX = sortedRects[i].left - sortedRects[i - 1].right;
        const vDiff = Math.abs(sortedRects[i].top - sortedRects[0].top);
        if (gapX < -2 || gapX > 2 || vDiff > 4) {
          allSameRowTight = false;
          break;
        }
      }
      if (allSameRowTight && hasSelection(false)) return true;
    }

    if (
      hasBorder &&
      rect.width <= 180 &&
      rect.height <= 42 &&
      children.length === 3 &&
      children[0].tagName === 'BUTTON' &&
      children[2].tagName === 'BUTTON' &&
      children[1].tagName !== 'BUTTON' &&
      (children[1].textContent ?? '').trim().length <= 6
    ) {
      return true;
    }
  }

  if (
    (hasBorder || hasBg) &&
    radius >= 6 &&
    (rect.width <= 320 || tilesTrack()) &&
    children.length >= 2 &&
    children.length <= 5 &&
    !el.closest('header, nav, [role="navigation"]') &&
    children.every((c) => c.tagName === 'A' || c.tagName === 'BUTTON')
  ) {
    const sortedRects = children.map((c) => getRect(c)).sort((a, b) => a.left - b.left);
    let allTight = true;
    for (let i = 1; i < sortedRects.length; i++) {
      const gapX = sortedRects[i].left - sortedRects[i - 1].right;
      const vDiff = Math.abs(sortedRects[i].top - sortedRects[0].top);
      if (gapX < -2 || gapX > 12 || vDiff > 6) {
        allTight = false;
        break;
      }
    }
    if (allTight && hasSelection(true)) return true;
  }

  return false;
}

export function tryClassifySegmented(
  ctx: ExtractorContext,
  el: HTMLElement,
  rect: DOMRect,
  detectedSegmentedSet: Set<HTMLElement>,
  seenAtomElements: Set<HTMLElement>,
  candidateElements: CandidateElement[],
  remainingDomBudget?: number,
): boolean {
  if (!isSegmentedTrack(ctx, el, rect, remainingDomBudget)) return false;
  detectedSegmentedSet.add(el);
  if (!seenAtomElements.has(el)) {
    seenAtomElements.add(el);
    candidateElements.push({
      el,
      kind: 'control',
      subKind: 'segmented',
      rect: toBoxRect(rect),
    });
  }
  return true;
}
