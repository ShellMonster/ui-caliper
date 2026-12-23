import type { BoxRect } from '../../../../core/types/bounds.js';
import { getComposedParent, MAX_COMPOSED_HOPS } from '../../page-shared/composed.js';
import { isTransparentBg } from '../../page-shared/paint.js';
import { round2, toBoxRect } from '../../page-shared/realm.js';
import { MAX_SEPARATOR_RECTS } from '../wire/limits.js';
import { MIN_VISIBLE_OPACITY, OVERLAY_PRUNE_SELECTOR, type ExtractorContext } from './context.js';

export interface NoticeScope {
  readonly edges: {
    readonly x: { readonly scale: number; readonly start: number; readonly end: number };
    readonly y: { readonly scale: number; readonly start: number; readonly end: number };
    right: number;
    bottom: number;
    readonly controls: { left: number; top: number; right: number; bottom: number };
    nodeBudget: number;
    textBudget: number;
  };
  readonly exposeX: boolean;
  readonly exposeY: boolean;
  readonly measureContent: boolean;
  readonly zoom: number;
  readonly transformY: number;
}

export function createSeparatorRecorder(ctx: ExtractorContext, separatorRects: BoxRect[]) {
  const { getRect, getStyle, viewportOnly, minX, maxX, minY, maxY, clipVisibleBox, isVisibleWithinClippingAncestors } = ctx;

  return (el: HTMLElement): boolean => {
    if (separatorRects.length >= MAX_SEPARATOR_RECTS) return false;
    const isSemanticSep = el.tagName === 'HR' || el.getAttribute('role') === 'separator';
    const rawTxt = (el.textContent ?? '').replace(/\s+/g, ' ').trim();
    const isInteractiveTag = el.matches(
      'a, button, input, select, textarea, label, h1, h2, h3, h4, h5, h6',
    );
    const isCandidateLabeledDivider =
      !isSemanticSep &&
      !isInteractiveTag &&
      rawTxt.length > 0 &&
      rawTxt.length <= 12 &&
      el.children.length <= 3 &&
      !el.querySelector('a, button, input, select, textarea');

    if (!isSemanticSep && !isInteractiveTag && el.children.length > 0) {
      const css = getStyle(el);
      const thickness = Number.parseFloat(css.borderBottomWidth);
      if (
        thickness >= 0.5 &&
        thickness <= 3 &&
        css.borderBottomStyle !== 'none' &&
        css.borderTopStyle === 'none' &&
        css.borderLeftStyle === 'none' &&
        css.borderRightStyle === 'none' &&
        !isTransparentBg(css.borderBottomColor) &&
        css.visibility === 'visible' &&
        Number(css.opacity) >= MIN_VISIBLE_OPACITY
      ) {
        const box = getRect(el);
        if (box.width >= 60) {
          let node: HTMLElement | null = el;
          for (let depth = 0; node && depth < MAX_COMPOSED_HOPS; depth++) {
            const cs = getStyle(node);
            if (cs.transform !== 'none' || cs.rotate !== 'none' || cs.scale !== 'none') return false;
            node = getComposedParent(node);
          }
          if (node) return false;
          const edge = new DOMRect(box.left, box.bottom - thickness, box.width, thickness);
          const visible = clipVisibleBox(el, true, edge);
          if (typeof visible === 'object') separatorRects.push(visible);
          return false;
        }
      }
    }
    if (!isSemanticSep && !isCandidateLabeledDivider) {
      if (el.children.length > 0 || rawTxt.length > 0) return false;
    }
    const style = getStyle(el);
    if (
      style.display === 'none' ||
      style.visibility === 'hidden' ||
      Number.parseFloat(style.opacity) < MIN_VISIBLE_OPACITY
    ) {
      return false;
    }
    const rect = getRect(el);
    if (
      viewportOnly &&
      (rect.bottom < minY || rect.top > maxY || rect.right < minX || rect.left > maxX)
    ) {
      return false;
    }
    const parentEl = getComposedParent(el);
    const parentVisible =
      !parentEl ||
      parentEl === document.documentElement ||
      parentEl === document.body ||
      isVisibleWithinClippingAncestors(parentEl);
    if (!parentVisible) return false;

    if (isCandidateLabeledDivider) {
      if (rect.width < 60 || rect.height < 8 || rect.height > 40) return false;
      const isHorizPseudoRule = (
        target: Element,
        pseudo: '::before' | '::after',
        minW = 12,
      ): boolean => {
        const ps = getStyle(target, pseudo);
        if (ps.content === 'none' || ps.content === 'normal') return false;
        const ph = Number.parseFloat(ps.height) || 0;
        const pw = Number.parseFloat(ps.width) || 0;
        const hasLineBorder =
          ((Number.parseFloat(ps.borderTopWidth) || 0) >= 0.5 &&
            ps.borderTopStyle !== 'none' &&
            !isTransparentBg(ps.borderTopColor)) ||
          ((Number.parseFloat(ps.borderBottomWidth) || 0) >= 0.5 &&
            ps.borderBottomStyle !== 'none' &&
            !isTransparentBg(ps.borderBottomColor));
        const hasLineBg = !isTransparentBg(ps.backgroundColor) && ph >= 0.5 && ph <= 4;
        return (
          (hasLineBg || (hasLineBorder && ph <= 4)) &&
          (pw >= minW || (minW <= 12 && (Number.parseFloat(ps.flexGrow) || 0) > 0))
        );
      };
      const fullSpanW = Math.max(48, rect.width * 0.7);
      const hasPseudoPair =
        (isHorizPseudoRule(el, '::before') && isHorizPseudoRule(el, '::after')) ||
        isHorizPseudoRule(el, '::before', fullSpanW) ||
        isHorizPseudoRule(el, '::after', fullSpanW) ||
        (el.children.length === 1 &&
          ((isHorizPseudoRule(el.children[0], '::before') &&
            isHorizPseudoRule(el.children[0], '::after')) ||
            isHorizPseudoRule(el.children[0], '::before', fullSpanW) ||
            isHorizPseudoRule(el.children[0], '::after', fullSpanW)));
      let childThinLines = 0;
      for (let ci = 0; ci < el.children.length; ci++) {
        const ch = el.children[ci] as HTMLElement;
        if (ch.tagName === 'HR' || ch.getAttribute('role') === 'separator') {
          childThinLines += 2;
          break;
        }
        const cs = getStyle(ch);
        const cr = getRect(ch);
        if (cr.height >= 0.5 && cr.height <= 4 && cr.width >= 16) {
          const chHasBg = !isTransparentBg(cs.backgroundColor);
          const chHasBorder =
            ((Number.parseFloat(cs.borderTopWidth) || 0) >= 0.5 &&
              cs.borderTopStyle !== 'none' &&
              !isTransparentBg(cs.borderTopColor)) ||
            ((Number.parseFloat(cs.borderBottomWidth) || 0) >= 0.5 &&
              cs.borderBottomStyle !== 'none' &&
              !isTransparentBg(cs.borderBottomColor));
          if (chHasBg || chHasBorder) childThinLines++;
        }
      }
      const hasSingleEdgeBorder =
        el.children.length <= 1 &&
        (style.textAlign === 'center' ||
          style.justifyContent === 'center' ||
          style.display === 'flex' ||
          style.display === 'inline-flex') &&
        ((Number.parseFloat(style.borderTopWidth) || 0) >= 0.5 &&
          style.borderTopStyle !== 'none' &&
          !isTransparentBg(style.borderTopColor)) !==
          ((Number.parseFloat(style.borderBottomWidth) || 0) >= 0.5 &&
            style.borderBottomStyle !== 'none' &&
            !isTransparentBg(style.borderBottomColor));
      if (hasPseudoPair || childThinLines >= 2 || hasSingleEdgeBorder) {
        separatorRects.push(toBoxRect(rect));
        return true;
      }
      return false;
    }

    const isHorizLine = rect.height >= 0.5 && rect.height <= 4 && rect.width >= 20;
    const isVertLine = rect.width >= 0.5 && rect.width <= 4 && rect.height >= 10 && rect.height <= 72;
    if (isSemanticSep) {
      if (
        rect.width >= 1 &&
        rect.height >= 0.5 &&
        (isHorizLine ||
          isVertLine ||
          (rect.width >= 20 && rect.height <= 16) ||
          (rect.height >= 10 && rect.width <= 16))
      ) {
        separatorRects.push(toBoxRect(rect));
        return true;
      }
      return false;
    }
    if (!isHorizLine && !isVertLine) return false;
    const hasBg = !isTransparentBg(style.backgroundColor);
    const hasBorder = (['Top', 'Bottom', 'Left', 'Right'] as const).some(
      (side) =>
        (Number.parseFloat(style[`border${side}Width`]) || 0) >= 0.5 &&
        style[`border${side}Style`] !== 'none' &&
        !isTransparentBg(style[`border${side}Color`]),
    );
    if (!hasBg && !hasBorder) return false;
    separatorRects.push(toBoxRect(rect));
    return true;
  };
}

export function createNoticeContentTracker(
  ctx: ExtractorContext,
  seenAtomElements: Set<HTMLElement>,
) {
  const { getRect, getStyle, clippingParent, pageNotices, maxDomNodesVisited } = ctx;
  const noticeAxis = (
    start: number,
    end: number,
    size: number,
    clientStart: number,
    clientSize: number,
    startBorder: string,
    endBorder: string,
  ) => {
    const scale = size > 0 ? (end - start) / size : 1;
    const before = Number.parseFloat(startBorder) || 0;
    const after = Number.parseFloat(endBorder) || 0;
    const gutter = size - clientSize > before + after + 1;
    return {
      scale,
      start: start + (gutter ? clientStart : before) * scale,
      end: end - (gutter ? size - clientStart - clientSize : after) * scale,
    };
  };

  const createNoticeScope = (el: HTMLElement): NoticeScope => {
    const r = getRect(el);
    const s = getStyle(el);
    const edges = {
      x: noticeAxis(r.left, r.right, el.offsetWidth, el.clientLeft, el.clientWidth, s.borderLeftWidth, s.borderRightWidth),
      y: noticeAxis(r.top, r.bottom, el.offsetHeight, el.clientTop, el.clientHeight, s.borderTopWidth, s.borderBottomWidth),
      right: -Infinity,
      bottom: -Infinity,
      controls: { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity },
      nodeBudget: maxDomNodesVisited,
      textBudget: 120,
    };
    const zoom = el.currentCSSZoom || 1;
    return { edges, exposeX: true, exposeY: true, measureContent: true, zoom, transformY: edges.y.scale / zoom };
  };

  const noticeContent = new WeakMap<HTMLElement, NoticeScope>();
  const parentNoticeScope = (el: HTMLElement): NoticeScope | undefined => {
    if (getStyle(el).position === 'fixed') return undefined;
    const parent = clippingParent(el);
    return parent ? noticeContent.get(parent) : undefined;
  };

  const trackNoticeContent = (el: HTMLElement): void => {
    const isNotice = pageNotices.has(el);
    const scope = isNotice ? createNoticeScope(el) : parentNoticeScope(el);
    if (!scope) return;
    const { edges } = scope;
    let { exposeX, exposeY } = scope;
    const style = getStyle(el);
    if (isNotice) {
      if (!/(hidden|clip)/.test(`${style.overflowX} ${style.overflowY}`)) return;
      if (el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight) edges.textBudget = 0;
    }
    const domParent = el.parentElement && noticeContent.get(el.parentElement);
    const measureContent =
      isNotice ||
      (domParent?.measureContent === true && !el.matches('table, [role="list"], [role="listbox"]'));
    if (!isNotice && style.display !== 'contents') {
      const visibleX = style.display === 'inline' || style.overflowX === 'visible';
      const visibleY = style.display === 'inline' || style.overflowY === 'visible';
      if (measureContent && (seenAtomElements.has(el) || !el.childElementCount || !visibleX || !visibleY)) {
        const rect = getRect(el);
        if (exposeX && style.pointerEvents !== 'none') edges.right = Math.max(edges.right, rect.right);
        if (exposeY) edges.bottom = Math.max(edges.bottom, rect.bottom);
      }
      exposeX &&= visibleX;
      exposeY &&= visibleY;
      if (!exposeX && !exposeY) return;
    }
    let { zoom, transformY } = scope;
    if (!isNotice && measureContent && exposeY && edges.textBudget > 0 && style.display !== 'contents') {
      zoom = el.currentCSSZoom || zoom;
      if (style.display !== 'inline') {
        if (style.transform !== 'none') transformY *= Math.abs(new DOMMatrixReadOnly(style.transform).m22);
        if (style.scale && style.scale !== 'none') {
          const [x, y = x] = style.scale.split(' ');
          transformY *= Math.abs(Number(y));
        }
      }
    }
    noticeContent.set(el, { edges, exposeX, exposeY, measureContent, zoom, transformY });
    if (!measureContent) return;
    let lineHeight: number | undefined;
    for (let node = el.firstChild; node && edges.nodeBudget > 0 && edges.textBudget > 0; node = node.nextSibling) {
      edges.nodeBudget--;
      if (node.nodeType !== Node.TEXT_NODE || !node.nodeValue?.trim()) continue;
      edges.textBudget--;
      const range = document.createRange();
      range.selectNodeContents(node);
      const lines = range.getClientRects();
      lineHeight ??= round2((Number.parseFloat(style.lineHeight) || 0) * zoom);
      for (let i = lines.length - 1; i >= 0 && edges.textBudget > 0; i--, edges.textBudget--) {
        const rect = lines[i];
        if (rect.width < 1 || rect.height < 1) continue;
        if (exposeX && style.pointerEvents !== 'none') edges.right = Math.max(edges.right, rect.right);
        if (exposeY && transformY > 0) {
          const leading = Math.max(0, lineHeight - Math.round(rect.height / transformY));
          edges.bottom = Math.max(
            edges.bottom,
            rect.bottom + (leading - Math.floor(leading / 2)) * transformY,
          );
        }
      }
    }
  };

  return { noticeContent, parentNoticeScope, trackNoticeContent };
}

export function isTransientFixedToast(
  ctx: ExtractorContext,
  el: HTMLElement,
  rect: DOMRect,
  style: CSSStyleDeclaration,
): boolean {
  const { rootScope, vw, vh, getStyle } = ctx;
  const ariaRole = el.getAttribute('role');
  const ariaLive = el.getAttribute('aria-live');
  if (
    el === rootScope ||
    !(ariaRole === 'status' || ariaRole === 'alert' || ariaLive === 'polite' || ariaLive === 'assertive') ||
    rect.height > 120 ||
    rect.width >= vw * 0.6 ||
    el.closest('form, main, [role="dialog"], [role="alertdialog"], article, fieldset') ||
    el.querySelector(
      'form, input, select, textarea, [data-error-summary], [class*="error-summary" i], [class*="form-error" i], [class*="validation-summary" i]',
    )
  ) {
    return false;
  }
  let fixedHost: HTMLElement | null = null;
  if (style.position === 'fixed') {
    fixedHost = el;
  } else if (el.parentElement && getStyle(el.parentElement).position === 'fixed') {
    fixedHost = el.parentElement;
  } else if (
    el.parentElement?.parentElement &&
    getStyle(el.parentElement.parentElement).position === 'fixed'
  ) {
    fixedHost = el.parentElement.parentElement;
  }
  if (
    !fixedHost ||
    fixedHost.closest('form, main, [role="dialog"], [role="alertdialog"], article, fieldset') ||
    fixedHost.querySelector(
      'form, input, select, textarea, [data-error-summary], [class*="error-summary" i], [class*="form-error" i], [class*="validation-summary" i]',
    )
  ) {
    return false;
  }
  const elCls = typeof el.className === 'string' ? el.className : '';
  const hostCls = typeof fixedHost.className === 'string' ? fixedHost.className : '';
  const semanticTokens = `${el.id} ${elCls} ${fixedHost.id} ${hostCls}`;
  const isErrorSummaryBanner =
    el.hasAttribute('data-error-summary') ||
    /(error[-_]?summary|form[-_]?error|permission[-_]?banner|alert[-_]?banner|validation[-_]?summary)/i.test(
      semanticTokens,
    );
  const hasToastSemantics =
    el.hasAttribute('data-toast-item') ||
    el.hasAttribute('data-sonner-toast') ||
    el.hasAttribute('data-radix-toast') ||
    fixedHost.hasAttribute('data-toast-container') ||
    /(toast|snackbar|notistack|ant-message|ant-notification|el-message|el-notification|MuiSnackbar|notification-notice|sonner)/i.test(
      semanticTokens,
    );
  const isAlertRole = ariaRole === 'alert' || ariaLive === 'assertive';
  const isViewportEdgeTransientStatus =
    !isAlertRole &&
    rect.height <= 80 &&
    rect.width <= Math.min(vw * 0.45, 420) &&
    (rect.top <= 80 || rect.bottom >= vh - 80) &&
    !el.querySelector('button, a[href], [role="button"]');
  return !isErrorSummaryBanner && (hasToastSemantics || isViewportEdgeTransientStatus);
}

export function shouldExcludeOverlayElement(
  ctx: ExtractorContext,
  el: Element,
  rootIsOuterPopupShell: boolean,
): boolean {
  if (!ctx.excludeOverlays || el === ctx.rootScope) return false;
  if (el.hasAttribute('data-lrp-overlay-shell') || el.hasAttribute('data-lrp-initial-overlay-idx')) {
    return true;
  }
  if (!el.matches(OVERLAY_PRUNE_SELECTOR) || el.hasAttribute('data-lrp-inline-list')) return false;
  if (!rootIsOuterPopupShell || !el.matches('[role="listbox"], [role="menu"]')) return true;
  const pos = ctx.getStyle(el).position;
  if (pos !== 'static' && pos !== 'relative') return true;
  let parent = getComposedParent(el);
  while (parent && parent !== ctx.rootScope) {
    if (parent.matches('[role="listbox"], [role="menu"]')) return true;
    parent = getComposedParent(parent);
  }
  return false;
}
