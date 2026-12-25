import type { BoxRect } from '../../../../../core/types/bounds.js';
import { intersectsViewport } from '../../../page-shared/clip.js';
import { createHitStackCache } from '../../../page-shared/hit.js';
import {
  hasFourVisibleBorders,
  parseCssRgba,
  resolveEffectiveOpaqueBg,
  rgbColorDist,
} from '../../../page-shared/paint.js';
import { toBoxRect } from '../../../page-shared/realm.js';
import type { ElementReadCache } from '../../../page-shared/rect-style.js';
import { parseStrictAriaHeadingLevel } from '../classify/heading.js';
import {
  buildRealmSelector,
  clampWireString,
  extractFourCornerRadii,
  getComposedParentInRealm,
  getEffectiveClipRectInRealm,
  getEffectiveOpacity,
  hasVisualChromeInRealm,
  intersectBoxRectsInRealm,
  isDisabledOrInertInRealm,
  MAX_BUTTON_CORNERS_GLOBAL,
  MAX_RECALL_FACTS_GLOBAL,
  safeIncludes,
  safeLower,
  safeTrim,
  type FourCornerRadii,
  type ScopeDomIndex,
  type SharedCoverageBudget,
} from './safe-proto.js';

export const MAX_RECALL_ITEMS = MAX_RECALL_FACTS_GLOBAL;
export const MAX_BUTTON_CORNER_FACTS = MAX_BUTTON_CORNERS_GLOBAL;

export type EnhancedRecallKind =
  | 'li-card'
  | 'full-card-link'
  | 'custom-element-host'
  | 'tall-cta-link'
  | 'multiline-textarea'
  | 'heading-h4-or-aria'
  | 'aria-table';

export interface EnhancedRecallFact {
  readonly id: string;
  readonly kind: EnhancedRecallKind;
  readonly selector: string;
  readonly rect: BoxRect;
  readonly headingLevel?: number;
  readonly multiline?: boolean;
  readonly role?: string;
}

export interface ButtonCornerFact {
  readonly scope: string;
  readonly selector: string;
  readonly rect: BoxRect;
  readonly radii: FourCornerRadii;
  readonly hasDistinctSurface: boolean;
  readonly hasFourVisibleBorders: boolean;
  readonly inTabOrRadioGroup: boolean;
  readonly isPaginationItem: boolean;
  readonly parentSelector: string;
}

export interface ModalScopeResult {
  readonly scopedToModal: boolean;
  readonly modalKind: 'centered-dialog' | 'side-drawer' | 'edge-sheet' | 'none';
  readonly selector?: string;
  readonly rect?: BoxRect;
  readonly hasBackdrop: boolean;
}

export interface ModalScopeDetection {
  readonly modalScope: ModalScopeResult;
  readonly modalElement?: Element;
}

export interface CollectRecallResult {
  readonly recallFacts: readonly EnhancedRecallFact[];
  readonly buttonCorners: readonly ButtonCornerFact[];
  readonly truncated: boolean;
}

/**
 * Enhanced blocking backdrop detector supporting both `position: fixed` backdrops AND
 * `position: absolute; inset: 0` backdrops hosted inside a fullscreen `position: fixed` overlay root.
 */
export function hasBlockingModalBackdropEnhanced(
  dialog: Element,
  doc: Document,
  vw: number,
  vh: number,
  cache: ElementReadCache,
): boolean {
  const getHitStack = createHitStackCache(vw, vh, doc);
  const dialogRect = cache.getRect(dialog);
  const probePoints: Array<[number, number]> = [];
  if (dialogRect.left > 20) probePoints.push([Math.max(4, dialogRect.left / 2), vh / 2]);
  if (vw - dialogRect.right > 20) probePoints.push([Math.min(vw - 4, (dialogRect.right + vw) / 2), vh / 2]);
  if (dialogRect.top > 20) probePoints.push([vw / 2, Math.max(4, dialogRect.top / 2)]);
  if (vh - dialogRect.bottom > 20) probePoints.push([vw / 2, Math.min(vh - 4, (dialogRect.bottom + vh) / 2)]);

  for (const [px, py] of probePoints) {
    const stack = getHitStack(px, py);
    for (const hit of stack) {
      if (hit === dialog || dialog.contains(hit)) continue;
      if (hit === doc.body || hit === doc.documentElement) break;
      const hs = cache.getStyle(hit);
      const hr = cache.getRect(hit);
      if (hr.width < vw * 0.78 || hr.height < vh * 0.78) continue;
      if (hit.querySelector('main, nav, [role="main"]')) continue;

      const isFixedSelf = hs.position === 'fixed';
      let isAbsoluteInFixedRoot = false;
      if (hs.position === 'absolute') {
        const parent = getComposedParentInRealm(hit);
        if (parent) {
          const ps = cache.getStyle(parent);
          const pr = cache.getRect(parent);
          if (ps.position === 'fixed' && pr.width >= vw * 0.78 && pr.height >= vh * 0.78) {
            isAbsoluteInFixedRoot = true;
          }
        }
      }
      if (!isFixedSelf && !isAbsoluteInFixedRoot) continue;

      const bg = parseCssRgba(hs.backgroundColor);
      const hasScrim = (bg !== null && bg[3] >= 0.08) || (hs.backdropFilter && hs.backdropFilter !== 'none');
      if (hasScrim) return true;
    }
  }
  return false;
}

/**
 * Detects active modal root overlay (centered dialogs, side-docked drawers, and edge sheets)
 * and returns the matched DOM element so callers strictly scope all extraction inside the modal.
 */
export function detectModalOverlayRoot(
  doc: Document,
  vw: number,
  vh: number,
  cache: ElementReadCache,
  budget?: SharedCoverageBudget,
): ModalScopeDetection {
  const candidates = doc.querySelectorAll('dialog[open], [role="dialog"], [role="alertdialog"]');
  for (let i = candidates.length - 1; i >= 0; i--) {
    const el = candidates[i];
    if (el.getAttribute('aria-modal') === 'false') continue;
    if (isDisabledOrInertInRealm(el)) continue;
    if (getEffectiveOpacity(el, cache.getStyle) < 0.05) continue;

    const style = cache.getStyle(el);
    const r = cache.getRect(el);
    if (r.width < 120 || r.height < 80) continue;
    if (!intersectsViewport(r.left, r.top, r.right, r.bottom, vw, vh)) continue;

    const visW = Math.min(r.right, vw) - Math.max(r.left, 0);
    const visH = Math.min(r.bottom, vh) - Math.max(r.top, 0);
    const hasBackdrop = hasBlockingModalBackdropEnhanced(el, doc, vw, vh, cache);

    const nearLeft = r.left <= 24;
    const nearRight = vw - r.right <= 24;
    const oppositeMarginX = nearLeft ? vw - r.right : nearRight ? r.left : 0;
    const isSideDrawer =
      nearLeft !== nearRight &&
      visH >= vh * 0.72 &&
      visW >= 240 &&
      visW <= vw * 0.92 &&
      oppositeMarginX >= Math.min(80, vw * 0.08);

    const nearTop = r.top <= 24;
    const nearBottom = vh - r.bottom <= 24;
    const isEdgeSheet =
      !isSideDrawer &&
      nearTop !== nearBottom &&
      visW >= vw * 0.72 &&
      visH >= 160 &&
      visH <= vh * 0.92;

    const midX = r.left + r.width / 2;
    const isCentered =
      !isSideDrawer &&
      !isEdgeSheet &&
      Math.abs(midX - vw / 2) <= vw * 0.2 &&
      visW >= 200 &&
      visH >= 100;

    let hasFixedOverlayShell = style.position === 'fixed';
    if (!hasFixedOverlayShell) {
      let cur = getComposedParentInRealm(el);
      let hops = 0;
      while (cur && hops < 3) {
        hops++;
        if (cache.getStyle(cur).position === 'fixed') {
          hasFixedOverlayShell = true;
          break;
        }
        cur = getComposedParentInRealm(cur);
      }
    }

    if (isSideDrawer && (hasBackdrop || hasFixedOverlayShell || el.getAttribute('aria-modal') === 'true')) {
      return {
        modalElement: el,
        modalScope: {
          scopedToModal: true,
          modalKind: 'side-drawer',
          selector: buildRealmSelector(el, budget),
          rect: toBoxRect(r),
          hasBackdrop,
        },
      };
    }
    if (isEdgeSheet && (hasBackdrop || hasFixedOverlayShell || el.getAttribute('aria-modal') === 'true')) {
      return {
        modalElement: el,
        modalScope: {
          scopedToModal: true,
          modalKind: 'edge-sheet',
          selector: buildRealmSelector(el, budget),
          rect: toBoxRect(r),
          hasBackdrop,
        },
      };
    }
    if (isCentered && (hasBackdrop || el.tagName === 'DIALOG' || el.getAttribute('aria-modal') === 'true')) {
      return {
        modalElement: el,
        modalScope: {
          scopedToModal: true,
          modalKind: 'centered-dialog',
          selector: buildRealmSelector(el, budget),
          rect: toBoxRect(r),
          hasBackdrop,
        },
      };
    }
  }
  return { modalScope: { scopedToModal: false, modalKind: 'none', hasBackdrop: false } };
}

export function shouldRejectSegmentedTrackForButtons(
  container: Element,
  buttons: readonly Element[],
  cache: ElementReadCache,
): boolean {
  const role = safeLower(container.getAttribute('role'));
  if (role === 'tablist' || role === 'radiogroup') return false;
  if (buttons.length < 2) return true;

  const containerBg = cache.getStyle(container).backgroundColor;
  let hasExplicitSelectionSemantics = false;
  let independentRoundedCount = 0;
  let hasSubmitBtn = false;

  for (const btn of buttons) {
    const bRole = safeLower(btn.getAttribute('role'));
    if (
      bRole === 'tab' ||
      bRole === 'radio' ||
      btn.hasAttribute('aria-selected') ||
      btn.hasAttribute('aria-checked') ||
      btn.hasAttribute('aria-pressed')
    ) {
      hasExplicitSelectionSemantics = true;
    }
    if (btn.tagName === 'BUTTON' && safeLower(btn.getAttribute('type')) === 'submit') {
      hasSubmitBtn = true;
    }
    const cs = cache.getStyle(btn);
    const rect = cache.getRect(btn);
    const radii = extractFourCornerRadii(cs, rect.width, rect.height);
    const hasOwnSurface =
      hasVisualChromeInRealm(btn, cache.getStyle) &&
      (cs.backgroundColor !== containerBg ||
        hasFourVisibleBorders(cs, 0.05) ||
        (Boolean(cs.boxShadow) && cs.boxShadow !== 'none' && cs.boxShadow.length > 4));
    if (hasOwnSurface && radii && Math.min(radii.tl, radii.tr, radii.br, radii.bl) >= 2) {
      independentRoundedCount++;
    }
  }

  if (hasExplicitSelectionSemantics) return false;
  if (buttons.length === 2 && (independentRoundedCount >= 2 || hasSubmitBtn)) {
    return true;
  }
  return false;
}

function isDistinctButtonSurface(el: Element, cache: ElementReadCache): boolean {
  if (!hasVisualChromeInRealm(el, cache.getStyle)) return false;
  const style = cache.getStyle(el);
  if (hasFourVisibleBorders(style, 0.05)) return true;
  const bg = parseCssRgba(style.backgroundColor);
  if (bg && bg[3] >= 0.15) {
    const parentBg = resolveEffectiveOpaqueBg(getComposedParentInRealm(el), cache.getStyle);
    const blended: [number, number, number] = [
      bg[0] * bg[3] + parentBg[0] * (1 - bg[3]),
      bg[1] * bg[3] + parentBg[1] * (1 - bg[3]),
      bg[2] * bg[3] + parentBg[2] * (1 - bg[3]),
    ];
    if (rgbColorDist(blended, parentBg) >= 12) return true;
  }
  if (style.boxShadow && style.boxShadow !== 'none' && style.boxShadow.length > 4) return true;
  return false;
}

/**
 * Collects enhanced DOM recall facts and per-corner button radii using the shared `ScopeDomIndex`
 * and `SharedCoverageBudget`.
 * - Uses cross-realm-safe `hasVisualChromeInRealm` (never parent-realm `instanceof HTMLElement`).
 * - Excludes `opacity: 0`, `[inert]`, and `<fieldset disabled>` buttons from `buttonCorners`.
 */
export function collectRecallFacts(options: {
  readonly scopeId: string;
  readonly vw: number;
  readonly vh: number;
  readonly cache: ElementReadCache;
  readonly domIndex: ScopeDomIndex;
  readonly budget: SharedCoverageBudget;
}): CollectRecallResult {
  const { scopeId, vw, vh, cache, domIndex, budget } = options;
  const recallFacts: EnhancedRecallFact[] = [];
  const buttonCorners: ButtonCornerFact[] = [];
  let truncated = false;

  for (let i = 0; i < domIndex.elements.length; i++) {
    const node = domIndex.elements[i];
    if (isDisabledOrInertInRealm(node)) continue;
    if (getEffectiveOpacity(node, cache.getStyle) < 0.05) continue;

    const style = cache.getStyle(node);
    const r = cache.getRect(node);
    if (r.width < 2 || r.height < 2 || !intersectsViewport(r.left, r.top, r.right, r.bottom, vw, vh)) {
      continue;
    }
    const rawBox = toBoxRect(r);
    const clipRect = getEffectiveClipRectInRealm(node, vw, vh, cache);
    const visibleBox = intersectBoxRectsInRealm(rawBox, clipRect);
    if (!visibleBox || visibleBox.width < 2 || visibleBox.height < 2) {
      continue;
    }

    const tag = node.tagName;
    const role = safeLower(node.getAttribute('role'));

    // 1. Per-corner button radii extraction for glued double-V button evaluation
    const isButtonCandidate =
      tag === 'BUTTON' ||
      role === 'button' ||
      (tag === 'A' && node.hasAttribute('href') && isDistinctButtonSurface(node, cache));
    if (isButtonCandidate) {
      if (budget.buttonCornerCount < MAX_BUTTON_CORNER_FACTS) {
        const radii = extractFourCornerRadii(style, r.width, r.height);
        if (radii) {
          const parent = getComposedParentInRealm(node);
          const inTabOrRadioGroup = Boolean(
            node.closest('[role="tablist"], [role="radiogroup"]') || role === 'tab' || role === 'radio',
          );
          const isPaginationItem = Boolean(
            node.closest('nav[aria-label*="pagination" i], [role="navigation"][aria-label*="pagination" i]') &&
              /^\d{1,4}$/.test(safeTrim(node.textContent)),
          );
          const beforeStrTrunc = budget.stringTruncated;
          const btnSel = buildRealmSelector(node, budget);
          const parentSel = parent ? buildRealmSelector(parent, budget) : 'root';
          if (budget.stringTruncated && !beforeStrTrunc) truncated = true;
          budget.buttonCornerCount++;
          buttonCorners.push({
            scope: scopeId,
            selector: btnSel,
            rect: toBoxRect(r),
            radii,
            hasDistinctSurface: isDistinctButtonSurface(node, cache),
            hasFourVisibleBorders: hasFourVisibleBorders(style, 0.05),
            inTabOrRadioGroup,
            isPaginationItem,
            parentSelector: parentSel,
          });
        }
      } else {
        truncated = true;
      }
    }

    // 2. Enhanced semantic recall helpers
    let recallKind: EnhancedRecallKind | null = null;
    let headingLevel: number | undefined;
    let multiline: boolean | undefined;

    if (tag === 'LI' && r.width >= 100 && r.height >= 64 && hasVisualChromeInRealm(node, cache.getStyle)) {
      recallKind = 'li-card';
    } else if (tag === 'A' && node.hasAttribute('href')) {
      if (r.width >= 120 && r.height >= 72 && node.querySelector('h1, h2, h3, h4, img, picture')) {
        recallKind = 'full-card-link';
      } else if (
        r.height >= 36 &&
        r.height <= 64 &&
        r.width >= 60 &&
        r.width <= 320 &&
        isDistinctButtonSurface(node, cache)
      ) {
        recallKind = 'tall-cta-link';
      }
    } else if (safeIncludes(tag, '-') && node.children.length !== 1) {
      recallKind = 'custom-element-host';
    } else if (tag === 'TEXTAREA') {
      recallKind = 'multiline-textarea';
      multiline = true;
    } else if (tag === 'H4') {
      headingLevel = 4;
      recallKind = 'heading-h4-or-aria';
    } else if (role === 'heading') {
      const rawAriaLevel = node.getAttribute('aria-level');
      const parsedAriaLevel = rawAriaLevel === null ? 2 : parseStrictAriaHeadingLevel(node);
      if (parsedAriaLevel !== undefined) {
        headingLevel = parsedAriaLevel;
        recallKind = 'heading-h4-or-aria';
      }
    } else if (role === 'table' || role === 'treegrid') {
      recallKind = 'aria-table';
    }

    if (recallKind) {
      if (budget.recallCount < MAX_RECALL_ITEMS) {
        const beforeStrTrunc = budget.stringTruncated;
        const rfSel = buildRealmSelector(node, budget);
        const clampedRole = role ? clampWireString(role, budget) : '';
        if (budget.stringTruncated && !beforeStrTrunc) truncated = true;
        budget.recallCount++;
        recallFacts.push({
          id: budget.nextRecallId(),
          kind: recallKind,
          selector: rfSel,
          rect: toBoxRect(r),
          ...(headingLevel !== undefined ? { headingLevel } : {}),
          ...(multiline !== undefined ? { multiline } : {}),
          ...(clampedRole ? { role: clampedRole } : {}),
        });
      } else {
        truncated = true;
      }
    }
  }

  return { recallFacts, buttonCorners, truncated };
}
