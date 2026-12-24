import type { BoxRect } from '../../../../../core/types/bounds.js';
import { getComposedParent } from '../../../page-shared/composed.js';
import { isTransparentBg, parseCssRgba } from '../../../page-shared/paint.js';
import { round2 } from '../../../page-shared/realm.js';
import { SKIP_TAGS, type ExtractorContext } from '../context.js';
import { hasVisibleBgImage } from '../read/icon.js';
import { isTextNodeVisuallyHidden } from '../read/text.js';
import type { CandidateElement } from '../sample.js';

const NON_VISUAL_SKIP = new Set([
  'SCRIPT',
  'STYLE',
  'NOSCRIPT',
  'TEMPLATE',
  'META',
  'LINK',
  'HEAD',
]);

export function resolveRightAlignedText(
  ctx: ExtractorContext,
  item: CandidateElement,
  st: CSSStyleDeclaration,
): { isRightAlignedText?: boolean; textRightPx?: number } {
  const { rootScope, getRect, getStyle, isContentContainer } = ctx;
  let isRightAlignedText: boolean | undefined;
  let textRightPx: number | undefined;
  if (
    item.subKind !== 'label' &&
    item.subKind !== 'pill' &&
    item.subKind !== 'button' &&
    item.kind !== 'heading'
  ) {
    return { isRightAlignedText, textRightPx };
  }

  const isSelfFlexRight =
    (st.display === 'flex' || st.display === 'inline-flex') &&
    (st.justifyContent === 'flex-end' ||
      st.justifyContent === 'end' ||
      st.justifyContent === 'right');
  const isSelfGridRight = st.justifySelf === 'end' || st.justifySelf === 'right';
  let isParentRightAligned = false;
  let overflowsParentRight = false;
  let p = item.el.parentElement;
  let pDepth = 0;
  while (p && p !== rootScope && p !== document.body && pDepth < 2) {
    pDepth++;
    if (p.tagName === 'TR' || p.getAttribute('role') === 'row' || isContentContainer(p)) {
      break;
    }
    const ps = getStyle(p);
    const pr = getRect(p);
    const padR =
      (Number.parseFloat(ps.paddingRight) || 0) + (Number.parseFloat(ps.borderRightWidth) || 0);
    const parentInnerRight = pr.right - padR;
    if (
      ps.display !== 'inline' &&
      ps.display !== 'contents' &&
      pr.width >= 8 &&
      item.rect.right > parentInnerRight + 0.5
    ) {
      overflowsParentRight = true;
      break;
    }
    const pIsFlexRow =
      (ps.display === 'flex' || ps.display === 'inline-flex') &&
      ps.flexDirection !== 'column' &&
      ps.flexDirection !== 'column-reverse';
    const pIsFlexCol =
      (ps.display === 'flex' || ps.display === 'inline-flex') &&
      (ps.flexDirection === 'column' || ps.flexDirection === 'column-reverse');
    const pIsGrid = ps.display === 'grid' || ps.display === 'inline-grid';
    if (
      (pIsFlexRow &&
        (ps.justifyContent === 'flex-end' ||
          ps.justifyContent === 'end' ||
          ps.justifyContent === 'right')) ||
      (pIsFlexCol && (ps.alignItems === 'flex-end' || ps.alignItems === 'end')) ||
      (pIsGrid && (ps.justifyItems === 'end' || ps.justifyItems === 'right')) ||
      ps.textAlign === 'right' ||
      ps.textAlign === 'end'
    ) {
      const rightGap = parentInnerRight - item.rect.right;
      if (rightGap >= -0.5 && rightGap <= 8) {
        isParentRightAligned = true;
        break;
      }
    }
    p = p.parentElement;
  }
  const hasExplicitTextAlignRight = st.textAlign === 'right' || st.textAlign === 'end';
  if (
    !overflowsParentRight &&
    (isSelfFlexRight ||
      isSelfGridRight ||
      isParentRightAligned ||
      ((item.subKind === 'label' || item.subKind === 'pill' || item.kind === 'heading') &&
        hasExplicitTextAlignRight))
  ) {
    isRightAlignedText = true;
  }
  if (item.subKind === 'label' && isRightAlignedText) {
    try {
      const rng = document.createRange();
      rng.selectNodeContents(item.el);
      const tr = rng.getBoundingClientRect();
      if (tr.width > 1 && tr.right <= item.rect.right + 1) {
        textRightPx = round2(tr.right);
      }
    } catch {
      // Ignore range errors
    }
  }
  return { isRightAlignedText, textRightPx };
}

export function measureHeadingVisualBelowGap(
  ctx: ExtractorContext,
  item: CandidateElement,
): number | undefined {
  if (item.kind !== 'heading') return undefined;
  const { rootScope, getRect, getStyle, isContentContainer } = ctx;
  let curNode: HTMLElement | null = item.el;
  let climb = 0;
  let bestGap = Number.POSITIVE_INFINITY;

  const hasPaintedChildStrip = (container: Element): boolean => {
    if (container.children.length < 2) return false;
    const scan = Math.min(container.children.length, 16);
    let paintedBars = 0;
    for (let bi = 0; bi < scan; bi++) {
      const ch = container.children[bi];
      const tagU = ch.tagName.toUpperCase();
      if (NON_VISUAL_SKIP.has(tagU)) continue;
      const cs = getStyle(ch);
      if (
        cs.display === 'none' ||
        cs.visibility === 'hidden' ||
        Number.parseFloat(cs.opacity) < 0.05
      ) {
        continue;
      }
      const cr = getRect(ch);
      if (
        cr.width >= 2 &&
        cr.height >= 6 &&
        (!isTransparentBg(cs.backgroundColor) || tagU === 'SVG' || tagU === 'CANVAS')
      ) {
        paintedBars++;
        if (paintedBars >= 2) return true;
      }
    }
    return false;
  };

  const checkCandidateBelow = (cand: Element): boolean => {
    const tagU = cand.tagName.toUpperCase();
    if (
      NON_VISUAL_SKIP.has(tagU) ||
      (cand instanceof HTMLElement && cand.hidden) ||
      cand.getAttribute('aria-hidden') === 'true'
    ) {
      return false;
    }
    const ss = getStyle(cand);
    if (
      ss.display === 'none' ||
      ss.visibility === 'hidden' ||
      Number.parseFloat(ss.opacity) < 0.05
    ) {
      return false;
    }
    const sr = getRect(cand);
    if (sr.width < 6 || sr.height < 6) return false;
    const hOv = Math.min(item.rect.right, sr.right) - Math.max(item.rect.left, sr.left);
    const minW = Math.min(item.rect.width, sr.width);
    const isGraphicStrip = tagU === 'SVG' || tagU === 'CANVAS' || tagU === 'IMG';
    const hasVisualSubstance =
      isGraphicStrip ||
      cand.matches(
        '[role="tablist"], nav, p, ul, ol, table, form, section, article, button, input, time, small, span',
      ) ||
      !isTransparentBg(ss.backgroundColor) ||
      (Number.parseFloat(ss.borderTopWidth) || 0) >= 1 ||
      (Number.parseFloat(ss.borderBottomWidth) || 0) >= 1 ||
      (cand.textContent ?? '').trim().length > 0 ||
      cand.querySelector('img, svg, canvas, input, button, [role="tab"]') !== null ||
      hasPaintedChildStrip(cand);
    if (hasVisualSubstance && minW > 0 && hOv >= minW * 0.25) {
      if (sr.top >= item.rect.bottom - 4) {
        const gap = round2(Math.max(0, sr.top - item.rect.bottom));
        if (gap < bestGap) bestGap = gap;
        return true;
      }
      if (sr.bottom > item.rect.bottom + 6 && cand.children.length > 0) {
        const cLimit = Math.min(cand.children.length, 6);
        for (let ci = 0; ci < cLimit; ci++) {
          const ch = cand.children[ci];
          const chTag = ch.tagName.toUpperCase();
          if (NON_VISUAL_SKIP.has(chTag) || (ch instanceof HTMLElement && ch.hidden)) continue;
          const cs = getStyle(ch);
          if (
            cs.display === 'none' ||
            cs.visibility === 'hidden' ||
            Number.parseFloat(cs.opacity) < 0.05
          ) {
            continue;
          }
          const cr = getRect(ch);
          const chOv = Math.min(item.rect.right, cr.right) - Math.max(item.rect.left, cr.left);
          const chMinW = Math.min(item.rect.width, cr.width);
          if (
            cr.width >= 6 &&
            cr.height >= 6 &&
            chMinW > 0 &&
            chOv >= chMinW * 0.25 &&
            cr.top >= item.rect.bottom - 4 &&
            (chTag === 'SVG' ||
              chTag === 'CANVAS' ||
              chTag === 'IMG' ||
              (ch.textContent ?? '').trim().length > 0 ||
              ch.querySelector('img, svg, canvas, button, input') !== null ||
              hasPaintedChildStrip(ch))
          ) {
            const gap = round2(Math.max(0, cr.top - item.rect.bottom));
            if (gap < bestGap) bestGap = gap;
            return true;
          }
        }
      }
    }
    return false;
  };

  while (curNode && curNode !== rootScope && curNode !== document.body && climb <= 3) {
    let sibNode: ChildNode | null = curNode.nextSibling;
    let scanned = 0;
    while (sibNode && scanned < 10) {
      scanned++;
      if (sibNode instanceof Element) {
        if (checkCandidateBelow(sibNode)) break;
      } else if (sibNode.nodeType === Node.TEXT_NODE && sibNode.nodeValue?.trim()) {
        try {
          const rng = document.createRange();
          rng.selectNodeContents(sibNode);
          const tr = rng.getBoundingClientRect();
          const hOv = Math.min(item.rect.right, tr.right) - Math.max(item.rect.left, tr.left);
          const minW = Math.min(item.rect.width, tr.width);
          if (
            tr.width >= 6 &&
            tr.height >= 6 &&
            minW > 0 &&
            hOv >= minW * 0.25 &&
            tr.top >= item.rect.bottom - 4
          ) {
            const gap = round2(Math.max(0, tr.top - item.rect.bottom));
            if (gap < bestGap) bestGap = gap;
            break;
          }
        } catch {
          // Ignore range errors
        }
      }
      sibNode = sibNode.nextSibling;
    }
    if (Number.isFinite(bestGap)) break;
    if (
      curNode.tagName === 'LI' ||
      curNode.tagName === 'TR' ||
      curNode.tagName === 'ARTICLE' ||
      isContentContainer(curNode)
    ) {
      break;
    }
    curNode = getComposedParent(curNode);
    climb++;
  }
  return Number.isFinite(bestGap) ? bestGap : undefined;
}

function isVisibleCssColor(rawColor: string): boolean {
  const c = rawColor.trim().toLowerCase();
  if (!c || c === 'none' || c === 'transparent') return false;
  const rgba = parseCssRgba(c);
  if (rgba !== null) return rgba[3] > 0.02;
  const slashAlpha = /\/\s*([+-]?(?:\d+\.?\d*|\.\d+))(%?)\s*\)$/.exec(c);
  if (slashAlpha) {
    const num = Number.parseFloat(slashAlpha[1]);
    const alpha = slashAlpha[2] === '%' ? num / 100 : num;
    return Number.isFinite(alpha) && alpha > 0.02;
  }
  if (/^#[0-9a-f]{4}$/.test(c)) {
    return parseInt(c[4] + c[4], 16) / 255 > 0.02;
  }
  if (/^#[0-9a-f]{8}$/.test(c)) {
    return parseInt(c.slice(7, 9), 16) / 255 > 0.02;
  }
  return true;
}

function splitTopLevelCommas(raw: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (ch === '(') depth++;
    else if (ch === ')' && depth > 0) depth--;
    else if (ch === ',' && depth === 0) {
      const seg = raw.slice(start, i).trim();
      if (seg) parts.push(seg);
      start = i + 1;
    }
  }
  const tail = raw.slice(start).trim();
  if (tail) parts.push(tail);
  return parts;
}

function isPaintedPseudo(ps: CSSStyleDeclaration): boolean {
  if (
    ps.content === 'none' ||
    ps.content === 'normal' ||
    ps.display === 'none' ||
    ps.visibility === 'hidden' ||
    Number.parseFloat(ps.opacity) < 0.05
  ) {
    return false;
  }
  if (ps.content !== '""' && ps.content !== "''" && ps.content !== '') return true;
  const hasSideBorder = (width: string, style: string, color: string): boolean => {
    if ((Number.parseFloat(width) || 0) < 0.5 || style === 'none' || style === 'hidden') {
      return false;
    }
    return isVisibleCssColor(color);
  };
  const hasPseudoBorder =
    hasSideBorder(ps.borderTopWidth, ps.borderTopStyle, ps.borderTopColor) ||
    hasSideBorder(ps.borderRightWidth, ps.borderRightStyle, ps.borderRightColor) ||
    hasSideBorder(ps.borderBottomWidth, ps.borderBottomStyle, ps.borderBottomColor) ||
    hasSideBorder(ps.borderLeftWidth, ps.borderLeftStyle, ps.borderLeftColor);
  const hasVisibleShadow = (shadow: string): boolean => {
    if (!shadow || shadow === 'none') return false;
    const layers = splitTopLevelCommas(shadow);
    for (let li = 0; li < layers.length; li++) {
      const layer = layers[li];
      let foundFunc = false;
      let funcVisible = false;
      const fnRe = /(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color(?:-mix)?)\(/gi;
      let m = fnRe.exec(layer);
      while (m) {
        foundFunc = true;
        let depth = 1;
        let end = m.index + m[0].length;
        while (end < layer.length && depth > 0) {
          if (layer[end] === '(') depth++;
          else if (layer[end] === ')') depth--;
          end++;
        }
        if (isVisibleCssColor(layer.slice(m.index, end))) {
          funcVisible = true;
          break;
        }
        fnRe.lastIndex = end;
        m = fnRe.exec(layer);
      }
      if (foundFunc) {
        if (funcVisible) return true;
        continue;
      }
      const tokens = layer.split(/\s+/).filter(
        (t) =>
          t.length > 0 &&
          t.toLowerCase() !== 'inset' &&
          !/^[+-]?(?:\d+\.?\d*|\.\d+)(?:px|em|rem|%)?$/i.test(t),
      );
      if (tokens.length === 0) {
        if (isVisibleCssColor(ps.color)) return true;
      } else if (tokens.some((t) => isVisibleCssColor(t))) {
        return true;
      }
    }
    return false;
  };
  return (
    isVisibleCssColor(ps.backgroundColor) ||
    hasVisibleBgImage(ps.backgroundImage) ||
    hasPseudoBorder ||
    hasVisibleShadow(ps.boxShadow)
  );
}

export function extractTextLineRects(
  ctx: ExtractorContext,
  item: CandidateElement,
  st: CSSStyleDeclaration,
): BoxRect[] | undefined {
  const { getRect, getStyle } = ctx;
  if (
    item.kind === 'heading' ||
    ((item.subKind === 'nav-link' || item.el.tagName === 'A') && item.hasDistinctSurface === false)
  ) {
    try {
      const lines: Array<{ left: number; top: number; right: number; bottom: number }> = [];
      const tw = document.createTreeWalker(item.el, NodeFilter.SHOW_TEXT);
      const rng = document.createRange();
      let tn = tw.nextNode();
      let tnCount = 0;
      while (tn && tnCount < 16) {
        if (tn.nodeValue && tn.nodeValue.trim().length > 0) {
          const pEl = tn.parentElement;
          if (pEl && !SKIP_TAGS.has(pEl.tagName) && !isTextNodeVisuallyHidden(ctx, tn, item.el)) {
            const ps = getStyle(pEl);
            if (ps.display !== 'none' && ps.visibility !== 'hidden') {
              tnCount++;
              rng.selectNodeContents(tn);
              const rects = rng.getClientRects();
              const maxRects = Math.min(rects.length, 24);
              for (let ri = 0; ri < maxRects; ri++) {
                const rr = rects[ri];
                if (rr.width < 1 || rr.height < 2) continue;
                const existing = lines.find(
                  (ln) => Math.abs(ln.top - rr.top) <= 4 && Math.abs(ln.bottom - rr.bottom) <= 6,
                );
                if (existing) {
                  if (rr.left < existing.left) existing.left = rr.left;
                  if (rr.top < existing.top) existing.top = rr.top;
                  if (rr.right > existing.right) existing.right = rr.right;
                  if (rr.bottom > existing.bottom) existing.bottom = rr.bottom;
                } else if (lines.length < 12) {
                  lines.push({ left: rr.left, top: rr.top, right: rr.right, bottom: rr.bottom });
                }
              }
            }
          }
        }
        tn = tw.nextNode();
      }
      if (lines.length > 0) {
        return lines.map((ln) => {
          const l = round2(ln.left);
          const t = round2(ln.top);
          const r = round2(ln.right);
          const b = round2(ln.bottom);
          const w = round2(Math.max(0, r - l));
          const h = round2(Math.max(0, b - t));
          return {
            left: l,
            top: t,
            right: r,
            bottom: b,
            width: w,
            height: h,
            midX: round2(l + w / 2),
            midY: round2(t + h / 2),
          };
        });
      }
    } catch {
      // Ignore range errors
    }
    return undefined;
  }

  if (
    item.kind === 'control' &&
    item.controlTag === 'icon-button' &&
    item.hasDistinctSurface === false &&
    !hasVisibleBgImage(st.backgroundImage)
  ) {
    const hasSelfPseudoPaint =
      isPaintedPseudo(getStyle(item.el, '::before')) ||
      isPaintedPseudo(getStyle(item.el, '::after'));
    if (!hasSelfPseudoPaint && item.el.children.length > 0 && item.el.children.length <= 6) {
      const childRects: BoxRect[] = [];
      let hasOpaqueInner = true;
      for (let ci = 0; ci < item.el.children.length; ci++) {
        const ch = item.el.children[ci] as Element;
        if (ch instanceof HTMLElement && ch.hidden) continue;
        const cs = getStyle(ch);
        if (
          cs.display === 'none' ||
          cs.visibility === 'hidden' ||
          Number.parseFloat(cs.opacity) < 0.05
        ) {
          continue;
        }
        const cr = getRect(ch);
        if (cr.width < 2 || cr.height < 2) continue;
        if (cr.width > item.rect.width + 2 || cr.height > item.rect.height + 2) {
          hasOpaqueInner = false;
          break;
        }
        const l = round2(cr.left);
        const t = round2(cr.top);
        const r = round2(cr.right);
        const b = round2(cr.bottom);
        const w = round2(Math.max(0, r - l));
        const h = round2(Math.max(0, b - t));
        if (w >= 2 && h >= 2) {
          childRects.push({
            left: l,
            top: t,
            right: r,
            bottom: b,
            width: w,
            height: h,
            midX: round2(l + w / 2),
            midY: round2(t + h / 2),
          });
        }
      }
      if (hasOpaqueInner && childRects.length > 0) {
        return childRects;
      }
    }
  }
  return undefined;
}

export function measurePrecedingFlowTextSpan(
  ctx: ExtractorContext,
  item: CandidateElement,
  st: CSSStyleDeclaration,
  elToAtomId: WeakMap<HTMLElement, string>,
  inTableCell: boolean | undefined,
  inNavContainer: boolean,
  inPageHeader: boolean | undefined,
): number | undefined {
  if (
    item.kind !== 'control' ||
    (item.subKind !== 'button' && item.subKind !== 'pill') ||
    inTableCell ||
    inNavContainer ||
    inPageHeader ||
    st.position === 'absolute' ||
    st.position === 'fixed'
  ) {
    return undefined;
  }
  const { rootScope, getRect, getStyle } = ctx;
  let rowItem: HTMLElement = item.el;
  let rowContainer = rowItem.parentElement;
  if (
    rowContainer &&
    rowContainer.tagName === 'LI' &&
    rowContainer.parentElement &&
    rowContainer.children.length <= 2
  ) {
    rowItem = rowContainer;
    rowContainer = rowContainer.parentElement;
  }
  if (!rowContainer || rowContainer === rootScope || rowContainer === document.body) {
    return undefined;
  }
  const rcs = getStyle(rowContainer);
  const isHorizRow =
    rcs.display === 'flex' ||
    rcs.display === 'inline-flex' ||
    rcs.display === 'block' ||
    rcs.display === 'inline-block';
  if (!isHorizRow || rcs.flexDirection === 'column' || rcs.flexDirection === 'column-reverse') {
    return undefined;
  }
  const rcRect = getRect(rowContainer);
  let maxPrevRight = Number.NEGATIVE_INFINITY;
  let prevEl = rowItem.previousElementSibling;
  let checked = 0;
  while (prevEl && checked < 6) {
    checked++;
    if (prevEl instanceof HTMLElement && !SKIP_TAGS.has(prevEl.tagName) && !prevEl.hidden) {
      const ps = getStyle(prevEl);
      if (
        ps.display !== 'none' &&
        ps.visibility !== 'hidden' &&
        ps.position !== 'absolute' &&
        ps.position !== 'fixed'
      ) {
        const pr = getRect(prevEl);
        const vOv = Math.min(pr.bottom, item.rect.bottom) - Math.max(pr.top, item.rect.top);
        const minH = Math.min(pr.height, item.rect.height);
        if (
          minH > 0 &&
          vOv >= minH * 0.45 &&
          pr.right <= item.rect.left + 2 &&
          pr.width >= 12 &&
          prevEl.tagName !== 'LABEL' &&
          !elToAtomId.has(prevEl) &&
          prevEl.querySelector('button, input, select, textarea') === null &&
          (prevEl.textContent ?? '').trim().length > 0
        ) {
          if (pr.right > maxPrevRight) maxPrevRight = pr.right;
        }
      }
    }
    prevEl = prevEl.previousElementSibling;
  }
  if (Number.isFinite(maxPrevRight) && maxPrevRight > rcRect.left) {
    return round2(maxPrevRight - rcRect.left);
  }
  return undefined;
}
