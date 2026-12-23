import type { BoxRect } from '../../../../../core/types/bounds.js';
import { intersectsViewport } from '../../../page-shared/clip.js';
import { getComposedParent } from '../../../page-shared/composed.js';
import { createHitStackCache } from '../../../page-shared/hit.js';
import { hasVisualChrome, parseCssRgba, resolveEffectiveOpaqueBg, rgbColorDist } from '../../../page-shared/paint.js';
import { round2, toBoxRect } from '../../../page-shared/realm.js';
import type { ElementReadCache } from '../../../page-shared/rect-style.js';
import {
  buildRealmSelector,
  extractFourCornerRadii,
  parseCssPx,
  safeIncludes,
  safeLower,
  safeTrim,
  type FourCornerRadii,
} from './safe-proto.js';

export const MAX_RECALL_ITEMS = 128;
export const MAX_BUTTON_CORNER_FACTS = 128;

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

export interface CollectRecallResult {
  readonly recallFacts: readonly EnhancedRecallFact[];
  readonly buttonCorners: readonly ButtonCornerFact[];
  readonly modalScope: ModalScopeResult;
  readonly truncated: boolean;
}

function hasFourVisibleBorders(style: CSSStyleDeclaration): boolean {
  const sides: Array<[string, string, string]> = [
    [style.borderTopWidth, style.borderTopStyle, style.borderTopColor],
    [style.borderRightWidth, style.borderRightStyle, style.borderRightColor],
    [style.borderBottomWidth, style.borderBottomStyle, style.borderBottomColor],
    [style.borderLeftWidth, style.borderLeftStyle, style.borderLeftColor],
  ];
  for (const [w, s, c] of sides) {
    if (parseCssPx(w) < 0.5) return false;
    if (!s || s === 'none' || s === 'hidden') return false;
    const rgba = parseCssRgba(c);
    if (rgba && rgba[3] < 0.05) return false;
  }
  return true;
}

/**
 * Enhanced blocking backdrop detector supporting both `position: fixed` backdrops AND
 * `position: absolute; inset: 0` backdrops hosted inside a fullscreen `position: fixed` overlay root
 * (e.g. Ant Design `rc-drawer` `.ant-drawer-mask`, Chakra, Headless UI).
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
  // Pick a probe point outside the dialog surface to hit the backdrop.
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
        const parent = getComposedParent(hit);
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
 * Detects active modal root overlay including centered dialogs, side-docked drawers
 * (width 240..0.92*vw, height >= 0.72*vh, docked within 24px of left/right viewport edge),
 * and top/bottom edge sheets.
 */
export function detectModalOverlayRoot(
  doc: Document,
  vw: number,
  vh: number,
  cache: ElementReadCache,
): ModalScopeResult {
  const candidates = doc.querySelectorAll('dialog[open], [role="dialog"], [role="alertdialog"]');
  for (let i = candidates.length - 1; i >= 0; i--) {
    const el = candidates[i];
    if (el.getAttribute('aria-modal') === 'false') continue;
    const style = cache.getStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden') continue;
    const r = cache.getRect(el);
    if (r.width < 120 || r.height < 80) continue;
    if (!intersectsViewport(r.left, r.top, r.right, r.bottom, vw, vh)) continue;

    const visW = Math.min(r.right, vw) - Math.max(r.left, 0);
    const visH = Math.min(r.bottom, vh) - Math.max(r.top, 0);
    const hasBackdrop = hasBlockingModalBackdropEnhanced(el, doc, vw, vh, cache);

    // Check side-docked drawer
    const nearLeft = r.left <= 24;
    const nearRight = vw - r.right <= 24;
    const oppositeMarginX = nearLeft ? vw - r.right : nearRight ? r.left : 0;
    const isSideDrawer =
      (nearLeft !== nearRight) &&
      visH >= vh * 0.72 &&
      visW >= 240 &&
      visW <= vw * 0.92 &&
      oppositeMarginX >= Math.min(80, vw * 0.08);

    // Check top/bottom edge sheet
    const nearTop = r.top <= 24;
    const nearBottom = vh - r.bottom <= 24;
    const isEdgeSheet =
      !isSideDrawer &&
      (nearTop !== nearBottom) &&
      visW >= vw * 0.72 &&
      visH >= 160 &&
      visH <= vh * 0.92;

    // Check centered modal dialog
    const midX = r.left + r.width / 2;
    const isCentered =
      !isSideDrawer &&
      !isEdgeSheet &&
      Math.abs(midX - vw / 2) <= vw * 0.2 &&
      visW >= 200 &&
      visH >= 100;

    // Check fixed shell ancestry for drawers without dimmed backdrop
    let hasFixedOverlayShell = style.position === 'fixed';
    if (!hasFixedOverlayShell) {
      let cur = getComposedParent(el);
      let hops = 0;
      while (cur && hops < 3) {
        hops++;
        if (cache.getStyle(cur).position === 'fixed') {
          hasFixedOverlayShell = true;
          break;
        }
        cur = getComposedParent(cur);
      }
    }

    if (isSideDrawer && (hasBackdrop || hasFixedOverlayShell || el.getAttribute('aria-modal') === 'true')) {
      return {
        scopedToModal: true,
        modalKind: 'side-drawer',
        selector: buildRealmSelector(el),
        rect: toBoxRect(r),
        hasBackdrop,
      };
    }
    if (isEdgeSheet && (hasBackdrop || hasFixedOverlayShell || el.getAttribute('aria-modal') === 'true')) {
      return {
        scopedToModal: true,
        modalKind: 'edge-sheet',
        selector: buildRealmSelector(el),
        rect: toBoxRect(r),
        hasBackdrop,
      };
    }
    if (isCentered && (hasBackdrop || el.tagName === 'DIALOG' || el.getAttribute('aria-modal') === 'true')) {
      return {
        scopedToModal: true,
        modalKind: 'centered-dialog',
        selector: buildRealmSelector(el),
        rect: toBoxRect(r),
        hasBackdrop,
      };
    }
  }
  return { scopedToModal: false, modalKind: 'none', hasBackdrop: false };
}

/**
 * Guard preventing `isSegmentedTrack` from falsely swallowing a 2-button styled action wrapper
 * (e.g. `[Cancel][Save]`) when children lack tab/radiogroup/exclusive-selection semantics
 * and have independent rounded borders.
 */
export function shouldRejectSegmentedTrackForButtons(
  container: Element,
  buttons: readonly Element[],
  cache: ElementReadCache,
): boolean {
  const role = safeLower(container.getAttribute('role'));
  if (role === 'tablist' || role === 'radiogroup') return false;
  if (buttons.length < 2) return true;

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
    if (radii && Math.min(radii.tl, radii.tr, radii.br, radii.bl) >= 2) {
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
  if (el instanceof HTMLElement && hasVisualChrome(el, cache.getStyle)) {
    const style = cache.getStyle(el);
    if (hasFourVisibleBorders(style)) return true;
    const bg = parseCssRgba(style.backgroundColor);
    if (bg && bg[3] >= 0.15) {
      const parentBg = resolveEffectiveOpaqueBg(getComposedParent(el), cache.getStyle);
      const blended: [number, number, number] = [
        bg[0] * bg[3] + parentBg[0] * (1 - bg[3]),
        bg[1] * bg[3] + parentBg[1] * (1 - bg[3]),
        bg[2] * bg[3] + parentBg[2] * (1 - bg[3]),
      ];
      if (rgbColorDist(blended, parentBg) >= 12) return true;
    }
    if (style.boxShadow && style.boxShadow !== 'none' && style.boxShadow.length > 4) return true;
  }
  return false;
}

/**
 * Collects enhanced DOM recall facts (LI cards, full-card links, CustomElement hosts,
 * tall/sharp-corner CTA links, multiline textareas, H4/ARIA headings, ARIA tables/treegrids),
 * side-drawer modal scope, and per-corner button radii for glued double-V button detection.
 */
export function collectRecallFacts(options: {
  readonly root: Element;
  readonly doc: Document;
  readonly vw: number;
  readonly vh: number;
  readonly cache: ElementReadCache;
}): CollectRecallResult {
  const { root, doc, vw, vh, cache } = options;
  const recallFacts: EnhancedRecallFact[] = [];
  const buttonCorners: ButtonCornerFact[] = [];
  let truncated = false;

  const modalScope = detectModalOverlayRoot(doc, vw, vh, cache);
  const walker = doc.createTreeWalker(root, 1 /* SHOW_ELEMENT */);
  let node = walker.nextNode() as Element | null;
  let visited = 0;

  while (node && visited < 4000) {
    visited++;
    const style = cache.getStyle(node);
    if (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse') {
      node = walker.nextNode() as Element | null;
      continue;
    }

    const r = cache.getRect(node);
    if (r.width < 2 || r.height < 2 || !intersectsViewport(r.left, r.top, r.right, r.bottom, vw, vh)) {
      node = walker.nextNode() as Element | null;
      continue;
    }

    const tag = node.tagName;
    const role = safeLower(node.getAttribute('role'));

    // 1. Per-corner button radii extraction for glued double-V button evaluation
    if (
      buttonCorners.length < MAX_BUTTON_CORNER_FACTS &&
      (tag === 'BUTTON' || role === 'button' || (tag === 'A' && node.hasAttribute('href') && isDistinctButtonSurface(node, cache)))
    ) {
      const radii = extractFourCornerRadii(style, r.width, r.height);
      if (radii) {
        const parent = getComposedParent(node);
        const inTabOrRadioGroup = Boolean(
          node.closest('[role="tablist"], [role="radiogroup"]') || role === 'tab' || role === 'radio',
        );
        const isPaginationItem = Boolean(
          node.closest('nav[aria-label*="pagination" i], [role="navigation"][aria-label*="pagination" i]') &&
            /^\d{1,4}$/.test(safeTrim(node.textContent)),
        );
        buttonCorners.push({
          selector: buildRealmSelector(node),
          rect: toBoxRect(r),
          radii,
          hasDistinctSurface: isDistinctButtonSurface(node, cache),
          hasFourVisibleBorders: hasFourVisibleBorders(style),
          inTabOrRadioGroup,
          isPaginationItem,
          parentSelector: parent ? buildRealmSelector(parent) : 'root',
        });
      }
    } else if (buttonCorners.length >= MAX_BUTTON_CORNER_FACTS) {
      truncated = true;
    }

    // 2. Enhanced semantic recall helpers
    if (recallFacts.length < MAX_RECALL_ITEMS) {
      let recallKind: EnhancedRecallKind | null = null;
      let headingLevel: number | undefined;
      let multiline: boolean | undefined;

      if (tag === 'LI' && r.width >= 100 && r.height >= 64 && node instanceof HTMLElement && hasVisualChrome(node, cache.getStyle)) {
        recallKind = 'li-card';
      } else if (tag === 'A' && node.hasAttribute('href')) {
        if (r.width >= 120 && r.height >= 72 && node.querySelector('h1, h2, h3, h4, img, picture')) {
          recallKind = 'full-card-link';
        } else if (r.height >= 36 && r.height <= 64 && r.width >= 60 && r.width <= 320 && isDistinctButtonSurface(node, cache)) {
          recallKind = 'tall-cta-link';
        }
      } else if (safeIncludes(tag, '-') && node.children.length !== 1) {
        recallKind = 'custom-element-host';
      } else if (tag === 'TEXTAREA') {
        recallKind = 'multiline-textarea';
        multiline = true;
      } else if (tag === 'H4' || role === 'heading') {
        const ariaLvl = Number.parseInt(node.getAttribute('aria-level') ?? '', 10);
        headingLevel = tag === 'H4' ? 4 : Number.isFinite(ariaLvl) && ariaLvl >= 1 && ariaLvl <= 6 ? ariaLvl : 2;
        recallKind = 'heading-h4-or-aria';
      } else if (role === 'table' || role === 'treegrid') {
        recallKind = 'aria-table';
      }

      if (recallKind) {
        recallFacts.push({
          id: `R-${recallFacts.length + 1}`,
          kind: recallKind,
          selector: buildRealmSelector(node),
          rect: toBoxRect(r),
          ...(headingLevel !== undefined ? { headingLevel } : {}),
          ...(multiline !== undefined ? { multiline } : {}),
          ...(role ? { role } : {}),
        });
      }
    } else {
      truncated = true;
    }

    node = walker.nextNode() as Element | null;
  }

  return { recallFacts, buttonCorners, modalScope, truncated };
}
