import {
  getComposedClosest,
  getComposedParent,
  isComposedDescendantOrSame,
} from '../../../page-shared/composed.js';
import { isTransparentBg, parseCssColorAlpha, parseCssRgba } from '../../../page-shared/paint.js';
import { round2 } from '../../../page-shared/realm.js';
import { OVERLAY_PRUNE_SELECTOR, SKIP_TAGS, type ExtractorContext } from '../context.js';
import { ICON_SELECTOR } from '../read/icon.js';
import { isTextNodeVisuallyHidden } from '../read/text.js';
import type { CandidateElement } from '../sample.js';
import type { VisibilityResult } from '../visibility/cull.js';

export function resolveControlAlignment(
  ctx: ExtractorContext,
  item: CandidateElement,
  st: CSSStyleDeclaration,
  rawText: string,
  inNavContainer: boolean,
  inAsideContainer: boolean,
  getHasVisibleKbd: () => boolean,
): { isLeftAlignedContent?: boolean; isVerticalStackControl?: boolean } {
  const { getRect, getStyle } = ctx;
  let isLeftAlignedContent: boolean | undefined;
  let isVerticalStackControl: boolean | undefined;

  if (item.kind === 'control' && item.subKind === 'button') {
    const disp = st.display;
    const isFlex = disp === 'flex' || disp === 'inline-flex';
    if (isFlex && (st.flexDirection === 'column' || st.flexDirection === 'column-reverse')) {
      isVerticalStackControl = true;
    }
    if (
      isFlex &&
      !isVerticalStackControl &&
      (st.justifyContent === 'flex-start' ||
        st.justifyContent === 'start' ||
        st.justifyContent === 'left' ||
        st.justifyContent === 'space-between')
    ) {
      isLeftAlignedContent = true;
    }
    if (
      (!isFlex || st.justifyContent === 'normal') &&
      (st.textAlign === 'left' ||
        st.textAlign === 'start' ||
        st.textAlign === 'right' ||
        st.textAlign === 'end')
    ) {
      isLeftAlignedContent = true;
    }
    if (!isLeftAlignedContent && isFlex && !isVerticalStackControl) {
      const padL = Number.parseFloat(st.paddingLeft) || 0;
      const padR = Number.parseFloat(st.paddingRight) || 0;
      const innerW = item.rect.width - padL - padR;
      let checked = 0;
      for (let ci = 0; ci < item.el.children.length && checked < 4; ci++) {
        const ch = item.el.children[ci] as HTMLElement;
        if (SKIP_TAGS.has(ch.tagName) || ch.hidden) continue;
        const cs = getStyle(ch);
        if (cs.display === 'none' || cs.visibility === 'hidden') continue;
        checked++;
        const chText = (ch.textContent ?? '').replace(/\s+/g, ' ').trim();
        if (!chText) continue;
        const chRect = getRect(ch);
        const isStretched =
          (Number.parseFloat(cs.flexGrow) || 0) > 0 || (innerW > 0 && chRect.width >= innerW - 4);
        if (
          isStretched &&
          (cs.textAlign === 'left' ||
            cs.textAlign === 'start' ||
            cs.textAlign === 'right' ||
            cs.textAlign === 'end')
        ) {
          isLeftAlignedContent = true;
          break;
        }
      }
    }
    if (
      !isLeftAlignedContent &&
      !isVerticalStackControl &&
      (item.el.hasAttribute('aria-haspopup') ||
        item.el.hasAttribute('aria-expanded') ||
        item.el.getAttribute('role') === 'combobox') &&
      (st.textAlign === 'left' ||
        st.textAlign === 'start' ||
        (isFlex && st.justifyContent === 'normal'))
    ) {
      const padL = Number.parseFloat(st.paddingLeft) || 0;
      const padR = Number.parseFloat(st.paddingRight) || 0;
      try {
        const tw = document.createTreeWalker(item.el, NodeFilter.SHOW_TEXT);
        const rng = document.createRange();
        let tLeft = Number.POSITIVE_INFINITY;
        let tRight = Number.NEGATIVE_INFINITY;
        let tn = tw.nextNode();
        let visited = 0;
        while (tn && visited < 8) {
          visited++;
          if (
            tn.nodeValue &&
            tn.nodeValue.trim().length > 0 &&
            !isTextNodeVisuallyHidden(ctx, tn, item.el)
          ) {
            rng.selectNodeContents(tn);
            const tr = rng.getBoundingClientRect();
            if (tr.width > 0 && tr.height > 0) {
              if (tr.left < tLeft) tLeft = tr.left;
              if (tr.right > tRight) tRight = tr.right;
            }
          }
          tn = tw.nextNode();
        }
        if (
          Number.isFinite(tLeft) &&
          Number.isFinite(tRight) &&
          tLeft - item.rect.left <= padL + 28 &&
          item.rect.right - tRight >= padR + 16
        ) {
          isLeftAlignedContent = true;
        }
      } catch {
        // Ignore range errors
      }
    }
    if (!isLeftAlignedContent && !isVerticalStackControl && getHasVisibleKbd()) {
      isLeftAlignedContent = true;
    }
    if (!isLeftAlignedContent && !isVerticalStackControl) {
      const splitHosts: HTMLElement[] = [item.el];
      if (item.el.children.length === 1) {
        const onlyChild = item.el.children[0] as HTMLElement;
        if (!SKIP_TAGS.has(onlyChild.tagName) && !onlyChild.hidden) {
          splitHosts.push(onlyChild);
          if (onlyChild.children.length === 1) {
            const grand = onlyChild.children[0] as HTMLElement;
            if (!SKIP_TAGS.has(grand.tagName) && !grand.hidden) {
              splitHosts.push(grand);
            }
          }
        }
      }
      for (const host of splitHosts) {
        const hs = getStyle(host);
        const hostFlex = hs.display === 'flex' || hs.display === 'inline-flex';
        if (hostFlex && hs.justifyContent === 'space-between') {
          isLeftAlignedContent = true;
          break;
        }
        if (host.children.length >= 2) {
          let prevRight = Number.NEGATIVE_INFINITY;
          for (let ci = 0; ci < Math.min(host.children.length, 6); ci++) {
            const ch = host.children[ci] as HTMLElement;
            if (SKIP_TAGS.has(ch.tagName) || ch.hidden) continue;
            const cs = getStyle(ch);
            if (cs.display === 'none' || cs.visibility === 'hidden') continue;
            const cr = getRect(ch);
            if (cr.width < 2 || cr.height < 2) continue;
            if (
              Number.isFinite(prevRight) &&
              cr.left - prevRight >= 16 &&
              cr.right >= item.rect.right - 20
            ) {
              isLeftAlignedContent = true;
              break;
            }
            prevRight = Math.max(prevRight, cr.right);
          }
          if (isLeftAlignedContent) break;
        }
      }
      if (
        !isLeftAlignedContent &&
        item.hasDistinctSurface === true &&
        item.rect.width >= 140 &&
        item.rect.height <= 48 &&
        /^(search|quick search|open search|find|搜索|查找)/i.test(
          `${rawText} ${item.el.getAttribute('aria-label') ?? ''}`.trim(),
        )
      ) {
        isLeftAlignedContent = true;
      }
    }
    if (
      isLeftAlignedContent === undefined &&
      !isVerticalStackControl &&
      st.textAlign === 'center' &&
      (!isFlex || st.justifyContent === 'center') &&
      item.el.matches(
        '[role="option"], [role="menuitem"], [role="menuitemradio"], [role="menuitemcheckbox"], [role="treeitem"]',
      )
    ) {
      isLeftAlignedContent = false;
    }
  } else if (item.kind === 'control' && item.subKind === 'pill') {
    const disp = st.display;
    const isFlex = disp === 'flex' || disp === 'inline-flex';
    const inMenuOrOptionRole =
      item.el.matches(
        '[role="option"], [role="menuitem"], [role="menuitemradio"], [role="menuitemcheckbox"], [role="treeitem"]',
      ) ||
      Boolean(
        getComposedClosest(
          item.el,
          '[role="listbox"], [role="menu"], [role="menubar"], [role="tree"], [role="option"], [role="menuitem"], [role="treeitem"]',
        ),
      );
    const explicitlyCentered =
      st.textAlign === 'center' && (!isFlex || st.justifyContent === 'center');
    const isFlexLeft =
      isFlex && /^(space-between|flex-start|start|left)$/.test(st.justifyContent);
    const isWideLeftBlock =
      (!isFlex || st.justifyContent === 'normal') &&
      (disp === 'block' || disp === 'list-item') &&
      /^(left|start|right|end)$/.test(st.textAlign) &&
      item.rect.width >= 100;
    const isNavBlock =
      (inNavContainer || inAsideContainer) &&
      (disp === 'block' || disp === 'flex') &&
      st.justifyContent !== 'center' &&
      st.textAlign !== 'center';
    if (isFlexLeft || getHasVisibleKbd() || isWideLeftBlock || isNavBlock) {
      isLeftAlignedContent = true;
    } else if (inMenuOrOptionRole) {
      isLeftAlignedContent = !explicitlyCentered;
    }
  } else if (
    item.kind === 'card' &&
    item.el.matches('[role="menu"], [role="tree"]') &&
    Boolean(item.el.parentElement?.closest('[role="menu"], [role="menubar"], [role="tree"]'))
  ) {
    isLeftAlignedContent = true;
  }

  return { isLeftAlignedContent, isVerticalStackControl };
}

export function resolveControlIcons(
  ctx: ExtractorContext,
  item: CandidateElement,
  st: CSSStyleDeclaration,
  isVerticalStackControl: boolean | undefined,
): { hasLeadingIcon?: boolean; hasTrailingIcon?: boolean; forceLeftAligned?: boolean } {
  if (
    item.kind !== 'control' ||
    (item.subKind !== 'field' &&
      item.subKind !== 'button' &&
      item.subKind !== 'pill' &&
      item.subKind !== 'nav-link')
  ) {
    return {};
  }
  const { rootScope, getRect, getStyle } = ctx;
  let foundLeftIcon = item.backgroundIcon === 'left';
  let foundRightIcon = item.backgroundIcon === 'right';
  let forceLeftAligned = false;

  if (item.buttonContent?.text && !isVerticalStackControl) {
    for (const pseudo of ['::before', '::after'] as const) {
      const ps = getStyle(item.el, pseudo);
      if (
        ps.content !== '""' ||
        ps.display === 'none' ||
        ps.visibility === 'hidden' ||
        Number(ps.opacity) === 0 ||
        (ps.backgroundImage === 'none' && ps.maskImage === 'none')
      ) {
        continue;
      }
      const w = Number.parseFloat(ps.width);
      const h = Number.parseFloat(ps.height);
      if (!(w >= 4 && w <= 32 && h >= 4 && h <= 32)) continue;
      const reversed = (st.direction === 'rtl') !== (st.flexDirection === 'row-reverse');
      const left =
        ps.position === 'absolute'
          ? Number.parseFloat(ps.left) + w / 2 < item.rect.width / 2
          : (pseudo === '::before') !== reversed;
      if (left) foundLeftIcon = true;
      else foundRightIcon = true;
    }
  }

  const iconSearchRoot =
    item.subKind === 'field' &&
    item.el.tagName === 'INPUT' &&
    item.el.parentElement &&
    item.el.parentElement !== rootScope &&
    getRect(item.el.parentElement).width <= item.rect.width + 24 &&
    getRect(item.el.parentElement).height <= item.rect.height + 16
      ? item.el.parentElement
      : item.el;
  const iconNodes =
    item.buttonContent?.icons ?? iconSearchRoot.querySelectorAll<Element>(ICON_SELECTOR);
  const maxIconScan = Math.min(iconNodes.length, 8);
  for (let ii = 0; ii < maxIconScan; ii++) {
    const ic = iconNodes[ii];
    if (ic === item.el) continue;
    const icStyle = getStyle(ic);
    if (
      (icStyle.position === 'absolute' || icStyle.position === 'fixed') &&
      item.floatingBadgeRects &&
      item.floatingBadgeRects.length > 0
    ) {
      continue;
    }
    const tag = ic.tagName.toUpperCase();
    if (tag === 'SPAN') {
      const icText = (ic.textContent ?? '').trim();
      const icR = getRect(ic);
      const icS = icStyle;
      const isDecorSpan =
        icR.width >= 4 &&
        icR.width <= 24 &&
        icR.height >= 4 &&
        icR.height <= 24 &&
        (icText.length === 0 ||
          (icText.length === 1 && !/[a-zA-Z0-9\u4e00-\u9fff]/.test(icText))) &&
        (!isTransparentBg(icS.backgroundColor) ||
          (Number.parseFloat(icS.borderTopWidth) || 0) >= 1 ||
          icText.length === 1);
      if (!isDecorSpan) continue;
    }
    const ir = getRect(ic);
    if (ir.width < 4 || ir.height < 4 || ir.width > 32 || ir.height > 32) continue;
    const icMidX = ir.left + ir.width / 2;
    if (icMidX <= item.rect.left + Math.min(44, item.rect.width * 0.35)) {
      foundLeftIcon = true;
    } else if (icMidX >= item.rect.right - Math.min(44, item.rect.width * 0.35)) {
      foundRightIcon = true;
    }
  }

  if (item.subKind === 'field') {
    const bgImg = st.backgroundImage;
    if (bgImg && bgImg !== 'none' && bgImg.includes('url(')) {
      const posX = st.backgroundPositionX ?? '';
      if (
        posX.includes('100%') ||
        posX.includes('right') ||
        Number.parseFloat(posX) > item.rect.width * 0.5
      ) {
        foundRightIcon = true;
      } else {
        foundLeftIcon = true;
      }
    }
    if (item.controlTag === 'select') {
      foundRightIcon = true;
    }
  }

  if (
    (item.subKind === 'pill' || item.subKind === 'button') &&
    item.el.children.length >= 1 &&
    item.rect.width >= 60
  ) {
    const checkLimit = Math.min(item.el.children.length, 4);
    for (let bi = 0; bi < checkLimit; bi++) {
      const bEl = item.el.children[bi] as HTMLElement;
      if (SKIP_TAGS.has(bEl.tagName) || bEl.hidden) continue;
      const bs = getStyle(bEl);
      if (bs.display === 'none' || bs.visibility === 'hidden') continue;
      const br = getRect(bEl);
      if (br.width < 12 || br.height < 10) continue;
      const bRadius = Number.parseFloat(bs.borderTopLeftRadius) || 0;
      const bHasDistinctBg =
        !isTransparentBg(bs.backgroundColor) && bs.backgroundColor !== st.backgroundColor;
      if (
        bHasDistinctBg &&
        bRadius >= 4 &&
        br.left - item.rect.left <= 14 &&
        br.right < item.rect.right - 20 &&
        br.width <= item.rect.width * 0.45 &&
        br.height < item.rect.height - 1
      ) {
        foundLeftIcon = true;
        forceLeftAligned = true;
        break;
      }
    }
  }

  return { hasLeadingIcon: foundLeftIcon, hasTrailingIcon: foundRightIcon, forceLeftAligned };
}

export function resolveFloatingAndEdgeHandle(
  ctx: ExtractorContext,
  item: CandidateElement,
  st: CSSStyleDeclaration,
  closestPageHeader: HTMLElement | null,
  inPageHeader: boolean | undefined,
  inNavContainer: boolean,
  asideEl: HTMLElement | null,
  isUnpaintedOverlay: boolean,
  isCornerDismissButton?: boolean,
): { isFloatingTool?: boolean; isEdgeHandle?: boolean } {
  const { rootScope, vw, vh, getRect, getStyle } = ctx;
  let isFloatingTool: boolean | undefined;
  let isEdgeHandle: boolean | undefined;
  if (
    isCornerDismissButton ||
    item.kind !== 'control' ||
    closestPageHeader ||
    inPageHeader ||
    inNavContainer ||
    item.rect.width > 200 ||
    item.rect.height > 88
  ) {
    return { isFloatingTool, isEdgeHandle };
  }
  if (
    st.position === 'absolute' &&
    item.subKind === 'button' &&
    item.controlTag === 'icon-button' &&
    !isUnpaintedOverlay &&
    item.hasDistinctSurface === true &&
    asideEl !== null &&
    item.rect.width <= 40 &&
    item.rect.height <= 40 &&
    !item.el.closest('form, table, [role="grid"], [role="toolbar"]')
  ) {
    const asideRect = getRect(asideEl);
    const straddlesRightBoundary =
      item.rect.right >= asideRect.right - 6 && item.rect.left <= asideRect.right + 6;
    const straddlesLeftBoundary =
      item.rect.left <= asideRect.left + 6 && item.rect.right >= asideRect.left - 6;
    if (straddlesRightBoundary || straddlesLeftBoundary) {
      isEdgeHandle = true;
    }
  }
  let curFixed: HTMLElement | null = item.el;
  let fixedDepth = 0;
  while (
    !isFloatingTool &&
    curFixed &&
    curFixed !== rootScope &&
    curFixed !== document.body &&
    curFixed !== document.documentElement &&
    fixedDepth <= 4
  ) {
    const fs = getStyle(curFixed);
    if (fs.position === 'fixed') {
      if (
        !curFixed.matches(OVERLAY_PRUNE_SELECTOR) &&
        !curFixed.matches(
          'header, nav, footer, aside, [role="banner"], [role="navigation"], [role="contentinfo"]',
        )
      ) {
        const fr = getRect(curFixed);
        if (fr.width <= Math.min(260, vw * 0.45) && fr.height <= Math.min(260, vh * 0.45)) {
          isFloatingTool = true;
        }
      }
      break;
    }
    curFixed = curFixed.parentElement;
    fixedDepth++;
  }
  return { isFloatingTool, isEdgeHandle };
}

export function resolveBrandLogo(
  ctx: ExtractorContext,
  item: CandidateElement,
  inNavContainer: boolean,
  inPageHeader: boolean | undefined,
): boolean | undefined {
  if (
    item.el.tagName !== 'A' ||
    !(
      inNavContainer ||
      inPageHeader ||
      Boolean(getComposedClosest(item.el, 'header, nav, [role="banner"], [role="navigation"]'))
    ) ||
    item.el.querySelector('svg') === null
  ) {
    return undefined;
  }
  let hasVisibleHtmlText = false;
  const tw = document.createTreeWalker(item.el, NodeFilter.SHOW_TEXT);
  let tn = tw.nextNode();
  let scanned = 0;
  while (tn && scanned < 16) {
    if (tn.nodeValue && tn.nodeValue.trim().length > 0) {
      const pEl = tn.parentElement;
      if (
        pEl &&
        !(pEl instanceof SVGElement) &&
        !pEl.closest('svg') &&
        !isTextNodeVisuallyHidden(ctx, tn, item.el)
      ) {
        hasVisibleHtmlText = true;
        break;
      }
    }
    scanned++;
    tn = tw.nextNode();
  }
  return !hasVisibleHtmlText ? true : undefined;
}

export function resolveFlushTabAndIndicator(
  ctx: ExtractorContext,
  item: CandidateElement,
  st: CSSStyleDeclaration,
  candidateElements: readonly CandidateElement[],
): { isFlushTabSegment?: boolean; bottomIndicatorPx?: number } {
  if (item.kind !== 'control' || (item.subKind !== 'button' && item.subKind !== 'pill')) {
    return {};
  }
  const { getRect, getStyle } = ctx;
  let isFlushTabSegment: boolean | undefined;
  let bottomIndicatorPx: number | undefined;
  const elRole = item.el.getAttribute('role');
  if (elRole === 'tab' || Boolean(item.el.closest('[role="tablist"], [role="radiogroup"]'))) {
    isFlushTabSegment = true;
  } else {
    const tlR = Number.parseFloat(st.borderTopLeftRadius) || 0;
    const trR = Number.parseFloat(st.borderTopRightRadius) || 0;
    const blR = Number.parseFloat(st.borderBottomLeftRadius) || 0;
    const brR = Number.parseFloat(st.borderBottomRightRadius) || 0;
    const leftSquared = tlR < 1 && blR < 1;
    const rightSquared = trR < 1 && brR < 1;
    if (leftSquared || rightSquared) {
      let touchCount = 0;
      let joinedOuterRounded = false;
      let hasActiveHint =
        item.el.hasAttribute('aria-pressed') ||
        item.el.hasAttribute('aria-selected') ||
        item.el.hasAttribute('aria-current');
      for (let pi = 0; pi < candidateElements.length; pi++) {
        const peer = candidateElements[pi];
        if (peer.el === item.el || peer.kind !== 'control') continue;
        if (peer.subKind !== 'button' && peer.subKind !== 'pill') continue;
        if (
          Math.abs(peer.rect.top - item.rect.top) > 2 ||
          Math.abs(peer.rect.height - item.rect.height) > 2
        ) {
          continue;
        }
        const gapRight = peer.rect.left - item.rect.right;
        const gapLeft = item.rect.left - peer.rect.right;
        const touchesOnRight = rightSquared && gapRight >= -1.5 && gapRight <= 0.5;
        const touchesOnLeft = leftSquared && gapLeft >= -1.5 && gapLeft <= 0.5;
        if (!touchesOnRight && !touchesOnLeft) continue;
        const ps = getStyle(peer.el);
        const pTl = Number.parseFloat(ps.borderTopLeftRadius) || 0;
        const pTr = Number.parseFloat(ps.borderTopRightRadius) || 0;
        const pBl = Number.parseFloat(ps.borderBottomLeftRadius) || 0;
        const pBr = Number.parseFloat(ps.borderBottomRightRadius) || 0;
        const peerMeetingSquared = touchesOnRight ? pTl < 1 && pBl < 1 : pTr < 1 && pBr < 1;
        if (!peerMeetingSquared) continue;
        const p1 = getComposedParent(item.el);
        const p2 = getComposedParent(peer.el);
        const gp1 = p1 ? getComposedParent(p1) : null;
        const gp2 = p2 ? getComposedParent(p2) : null;
        if (p1 !== p2 && gp1 !== gp2 && p1 !== gp2 && gp1 !== p2) continue;
        touchCount++;
        if (
          (touchesOnRight && (tlR >= 2 || blR >= 2 || pTr >= 2 || pBr >= 2)) ||
          (touchesOnLeft && (trR >= 2 || brR >= 2 || pTl >= 2 || pBl >= 2))
        ) {
          joinedOuterRounded = true;
        }
        if (
          peer.el.hasAttribute('aria-pressed') ||
          peer.el.hasAttribute('aria-selected') ||
          peer.el.hasAttribute('aria-current')
        ) {
          hasActiveHint = true;
        }
      }
      if (touchCount >= 2 || joinedOuterRounded || (touchCount >= 1 && hasActiveHint)) {
        isFlushTabSegment = true;
      } else if (touchCount === 1 && leftSquared && rightSquared) {
        const rowPeers = candidateElements
          .filter(
            (peer) =>
              peer.kind === 'control' &&
              (peer.subKind === 'button' || peer.subKind === 'pill') &&
              Math.abs(peer.rect.top - item.rect.top) <= 2 &&
              Math.abs(peer.rect.height - item.rect.height) <= 2,
          )
          .sort((a, b) => a.rect.left - b.rect.left);
        if (rowPeers.length >= 3) {
          let flushLinks = 0;
          for (let ri = 1; ri < rowPeers.length; ri++) {
            const g = rowPeers[ri].rect.left - rowPeers[ri - 1].rect.right;
            if (g >= -1.5 && g <= 0.5) flushLinks++;
          }
          if (flushLinks >= 2) isFlushTabSegment = true;
        }
      }
    }
  }

  const bbw = Number.parseFloat(st.borderBottomWidth) || 0;
  const btw = Number.parseFloat(st.borderTopWidth) || 0;
  if (
    bbw >= 3 &&
    bbw <= 10 &&
    st.borderBottomStyle !== 'none' &&
    !isTransparentBg(st.borderBottomColor) &&
    bbw - btw >= 2
  ) {
    bottomIndicatorPx = round2(bbw);
  } else {
    for (const pseudo of ['::after', '::before'] as const) {
      const ps = getStyle(item.el, pseudo);
      if (ps.content === 'none' || ps.content === 'normal') continue;
      const ph = Number.parseFloat(ps.height) || 0;
      const pw = Number.parseFloat(ps.width) || 0;
      if (
        ps.position === 'absolute' &&
        ph >= 3 &&
        ph <= 8 &&
        (pw >= item.rect.width * 0.65 || (ps.left === '0px' && ps.right === '0px')) &&
        ps.bottom === '0px' &&
        !isTransparentBg(ps.backgroundColor)
      ) {
        bottomIndicatorPx = round2(ph);
        break;
      }
    }
    if (bottomIndicatorPx === undefined && item.el.lastElementChild instanceof HTMLElement) {
      const lc = item.el.lastElementChild;
      const lcs = getStyle(lc);
      const lcr = getRect(lc);
      if (
        lcr.height >= 3 &&
        lcr.height <= 8 &&
        lcr.width >= item.rect.width * 0.65 &&
        Math.abs(lcr.bottom - item.rect.bottom) <= 2 &&
        (lc.textContent ?? '').trim().length === 0 &&
        !isTransparentBg(lcs.backgroundColor)
      ) {
        bottomIndicatorPx = round2(lcr.height);
      }
    }
  }

  return { isFlushTabSegment, bottomIndicatorPx };
}

function skipSubtree(walker: TreeWalker, stopRoot: Node): Node | null {
  let next: Node | null = walker.nextSibling();
  while (!next) {
    const parent = walker.parentNode();
    if (!parent || parent === stopRoot) break;
    next = walker.nextSibling();
  }
  return next;
}

export function resolveRatingBadge(
  ctx: ExtractorContext,
  item: CandidateElement,
): boolean | undefined {
  if (item.kind !== 'control' || (item.subKind !== 'button' && item.subKind !== 'pill')) {
    return undefined;
  }
  // Bounded early-exit DOM walk: never materializes full NodeLists or full `.textContent`,
  // while still scanning whitespace-padded stars and `<svg><text>★★★</text></svg>`.
  const svgs: Element[] = [];
  let starGlyphCount = 0;
  let nonWsCharsScanned = 0;
  let rawCharsScanned = 0;
  let nodesVisited = 0;
  const scanTextForStars = (data: string): boolean => {
    for (let ci = 0; ci < data.length && rawCharsScanned < 8192 && nonWsCharsScanned < 256; ci++) {
      rawCharsScanned++;
      const ch = data.charCodeAt(ci);
      if (ch === 32 || ch === 9 || ch === 10 || ch === 13 || ch === 12 || ch === 160) continue;
      nonWsCharsScanned++;
      if (ch === 0x2605 || ch === 0x2606 || ch === 0x2b50 || (ch >= 0x272d && ch <= 0x2730)) {
        if (++starGlyphCount >= 3) return true;
      }
    }
    return false;
  };

  const walker = document.createTreeWalker(
    item.el,
    NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT,
  );
  for (let node = walker.nextNode(); node && nodesVisited < 128; ) {
    nodesVisited++;
    if (node.nodeType === 3) {
      if (scanTextForStars(node.nodeValue ?? '')) return true;
      node = walker.nextNode();
      continue;
    }
    const el = node as Element;
    if (el.tagName.toLowerCase() === 'svg') {
      if (svgs.length < 12) {
        svgs.push(el);
        const svgTextWalker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        for (let tn = svgTextWalker.nextNode(), t = 0; tn && t < 16; t++, tn = svgTextWalker.nextNode()) {
          if (scanTextForStars(tn.nodeValue ?? '')) return true;
        }
      }
      node = skipSubtree(walker, item.el);
      if (svgs.length >= 12 && nonWsCharsScanned >= 256) break;
      continue;
    }
    node = walker.nextNode();
  }

  const compactSvgs: DOMRect[] = [];
  for (let si = 0; si < svgs.length; si++) {
    const svg = svgs[si];
    const sr = ctx.getRect(svg);
    if (sr.width >= 6 && sr.width <= 28 && sr.height >= 6 && sr.height <= 28) {
      compactSvgs.push(sr);
    } else if (sr.height >= 8 && sr.height <= 28 && sr.width >= sr.height * 2.5) {
      const svgWalker = document.createTreeWalker(svg, NodeFilter.SHOW_ELEMENT);
      let shapeCount = 0;
      for (let sh = svgWalker.nextNode() as Element | null, n = 0; sh && n < 64; n++, sh = svgWalker.nextNode() as Element | null) {
        const tag = sh.tagName.toLowerCase();
        if (tag !== 'path' && tag !== 'polygon' && tag !== 'use') continue;
        if (++shapeCount >= 3) return true;
        const d = sh.getAttribute('d');
        if (d) {
          let mCount = 0;
          for (let di = 0, dLimit = Math.min(d.length, 512); di < dLimit; di++) {
            const cc = d.charCodeAt(di);
            if ((cc === 77 || cc === 109) && ++mCount >= 3) return true;
          }
        }
      }
    }
  }
  if (compactSvgs.length >= 3) {
    let minW = Number.POSITIVE_INFINITY;
    let maxW = 0;
    let minH = Number.POSITIVE_INFINITY;
    let maxH = 0;
    let minT = Number.POSITIVE_INFINITY;
    let maxT = 0;
    for (const sr of compactSvgs) {
      if (sr.width < minW) minW = sr.width;
      if (sr.width > maxW) maxW = sr.width;
      if (sr.height < minH) minH = sr.height;
      if (sr.height > maxH) maxH = sr.height;
      if (sr.top < minT) minT = sr.top;
      if (sr.top > maxT) maxT = sr.top;
    }
    if (maxW - minW <= 3 && maxH - minH <= 3 && maxT - minT <= 4) {
      return true;
    }
  }
  return undefined;
}

export function resolveTranslucentOverMedia(
  ctx: ExtractorContext,
  item: CandidateElement,
  st: CSSStyleDeclaration,
  getHitElementsAt: VisibilityResult['getHitElementsAt'],
): boolean | undefined {
  if (
    item.kind !== 'control' ||
    (item.subKind !== 'button' && item.subKind !== 'pill' && item.subKind !== 'field') ||
    typeof document.elementsFromPoint !== 'function'
  ) {
    return undefined;
  }
  const alpha = parseCssColorAlpha(st.backgroundColor);
  const selfOp = Number.parseFloat(st.opacity);
  const isSemiTransparent = alpha < 0.85 || (Number.isFinite(selfOp) && selfOp < 0.85);
  if (!isSemiTransparent) return undefined;
  const { vw, vh, getRect, getStyle } = ctx;
  const hitX = Math.max(1, Math.min(vw - 1, item.rect.midX));
  const hitY = Math.max(1, Math.min(vh - 1, item.rect.midY));
  const hits = getHitElementsAt(hitX, hitY);
  let passedSelf = false;
  for (let hi = 0; hi < hits.length; hi++) {
    const h = hits[hi];
    if (isComposedDescendantOrSame(item.el, h)) {
      passedSelf = true;
      continue;
    }
    if (!passedSelf) continue;
    if (h === document.body || h === document.documentElement) break;
    const tagU = h.tagName.toUpperCase();
    if (tagU === 'CANVAS' || tagU === 'VIDEO') return true;
    const hr = getRect(h);
    if (tagU === 'IMG' && hr.width >= 120 && hr.height >= 120) return true;
    const hs = getStyle(h);
    if (hr.width >= 160 && hr.height >= 160 && hs.backgroundImage.includes('url(')) return true;
    const hbg = parseCssRgba(hs.backgroundColor);
    if (hbg && hbg[3] >= 0.85 && !hs.backgroundImage.includes('url(')) break;
  }
  return undefined;
}
