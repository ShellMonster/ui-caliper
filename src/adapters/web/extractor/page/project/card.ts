import { getComposedParentElement } from '../../../page-shared/composed.js';
import { parseCssRgba, rgbColorDist } from '../../../page-shared/paint.js';
import { round2 } from '../../../page-shared/realm.js';
import {
  getEffectiveOpacity,
  isClipPathCollapsed,
  isTransformScaleCollapsed,
} from '../../../page-shared/state.js';
import { MIN_VISIBLE_OPACITY, SKIP_TAGS, type ExtractorContext } from '../context.js';
import type { CandidateElement } from '../sample.js';

export interface CardContentMeasurement {
  readonly contentBounds?: {
    readonly left: number;
    readonly top: number;
    readonly right: number;
    readonly bottom: number;
  };
  readonly hasFlushTopMedia: boolean;
}

export function resolveMainWorkspaceCanvas(
  ctx: ExtractorContext,
  item: CandidateElement,
  inPageHeader: boolean | undefined,
  inAsideContainer: boolean,
): boolean | undefined {
  if (item.kind !== 'card' || inPageHeader || inAsideContainer) return undefined;
  const isMainEl = item.el.tagName === 'MAIN' || item.el.getAttribute('role') === 'main';
  const insideOrWrapsMain =
    isMainEl ||
    Boolean(item.el.closest('main, [role="main"]')) ||
    Boolean(item.el.querySelector(':scope > main, :scope > [role="main"]'));
  if (
    isMainEl ||
    (insideOrWrapsMain && item.rect.height >= ctx.vh * 0.55 && item.rect.width >= ctx.vw * 0.5)
  ) {
    return true;
  }
  return undefined;
}

function isVisibleFlowElement(
  ctx: ExtractorContext,
  el: HTMLElement,
): { readonly rect: DOMRect; readonly style: CSSStyleDeclaration } | null {
  if (SKIP_TAGS.has(el.tagName) || el.hidden) return null;
  const style = ctx.getStyle(el);
  if (
    style.display === 'none' ||
    style.visibility === 'hidden' ||
    style.position === 'absolute' ||
    style.position === 'fixed'
  ) {
    return null;
  }
  const rect = ctx.getRect(el);
  return rect.width >= 2 && rect.height >= 2 ? { rect, style } : null;
}

function classifyFlexStretch(containerStyle: CSSStyleDeclaration, childStyle: CSSStyleDeclaration) {
  const isFlex = containerStyle.display === 'flex' || containerStyle.display === 'inline-flex';
  const isColFlex =
    isFlex &&
    (containerStyle.flexDirection === 'column' || containerStyle.flexDirection === 'column-reverse');
  const isGridOrRowFlex =
    containerStyle.display === 'grid' || containerStyle.display === 'inline-grid' || (isFlex && !isColFlex);
  const stretched =
    childStyle.alignSelf === 'stretch' ||
    (childStyle.alignSelf === 'auto' &&
      (containerStyle.alignItems === 'stretch' || containerStyle.alignItems === 'normal'));
  return { isColFlex, isGridOrRowFlex, stretched };
}

export function resolveFlexStretched(
  ctx: ExtractorContext,
  item: CandidateElement,
  st: CSSStyleDeclaration,
): boolean | undefined {
  if (item.kind !== 'card' || !item.el.parentElement) return undefined;
  const pEl = item.el.parentElement;
  const ps = ctx.getStyle(pEl);
  const direct = classifyFlexStretch(ps, st);
  if (direct.isColFlex && (Number.parseFloat(st.flexGrow) || 0) > 0) return true;
  if (direct.isGridOrRowFlex && pEl.children.length >= 2 && direct.stretched) return true;

  // Single-child column wrapper pass-through (1 level up to a stretching row/grid with equal-height peer).
  const outer = pEl.parentElement;
  if (!outer || outer.children.length < 2) return undefined;
  const pRect = ctx.getRect(pEl);
  if (Math.abs(pRect.height - item.rect.height) > 2) return undefined;

  let visibleInWrapper = 0;
  for (let wi = 0, wMax = Math.min(pEl.children.length, 16); wi < wMax; wi++) {
    if (isVisibleFlowElement(ctx, pEl.children[wi] as HTMLElement) && ++visibleInWrapper > 1) {
      return undefined;
    }
  }
  if (visibleInWrapper !== 1) return undefined;

  const outerStretch = classifyFlexStretch(ctx.getStyle(outer), ps);
  if (!outerStretch.isGridOrRowFlex || !outerStretch.stretched) return undefined;

  for (let oi = 0, oMax = Math.min(outer.children.length, 32); oi < oMax; oi++) {
    const sib = outer.children[oi] as HTMLElement;
    if (sib === pEl) continue;
    const vis = isVisibleFlowElement(ctx, sib);
    if (!vis) continue;
    const hOverlap = Math.min(vis.rect.right, pRect.right) - Math.max(vis.rect.left, pRect.left);
    if (
      hOverlap <= 2 &&
      Math.abs(vis.rect.top - pRect.top) <= 2 &&
      Math.abs(vis.rect.bottom - pRect.bottom) <= 2
    ) {
      return true;
    }
  }
  return undefined;
}

export function measureCardContentBounds(
  ctx: ExtractorContext,
  item: CandidateElement,
  st: CSSStyleDeclaration,
): CardContentMeasurement {
  const { getRect, getStyle, defaultHeaderSelector } = ctx;
  let hasFlushTopMedia = false;
  if (
    item.kind !== 'card' ||
    (item.el.children.length === 0 && (item.el.textContent ?? '').trim().length === 0)
  ) {
    return { contentBounds: undefined, hasFlushTopMedia };
  }

  const cardBorderL = Number.parseFloat(st.borderLeftWidth) || 0;
  const cardBorderR = Number.parseFloat(st.borderRightWidth) || 0;
  const cardBorderT = Number.parseFloat(st.borderTopWidth) || 0;
  const cardBorderB = Number.parseFloat(st.borderBottomWidth) || 0;
  const cardBgRgba = parseCssRgba(st.backgroundColor);

  const validDirectChildren: Array<{ el: HTMLElement; rect: DOMRect; style: CSSStyleDeclaration }> = [];
  for (let ci = 0, maxDirect = Math.min(item.el.children.length, 40); ci < maxDirect; ci++) {
    const ch = item.el.children[ci] as HTMLElement;
    const vis = isVisibleFlowElement(ctx, ch);
    if (!vis) continue;
    const { rect: cr, style: cs } = vis;
    if (
      cr.left < item.rect.left - 2 ||
      cr.right > item.rect.right + 2 ||
      cr.top < item.rect.top - 2 ||
      cr.bottom > item.rect.bottom + 2
    ) {
      continue;
    }
    validDirectChildren.push({ el: ch, rect: cr, style: cs });
  }

  type BoundsAcc = { minL: number; minT: number; maxR: number; maxB: number; found: boolean };
  const makeBoundsAcc = (): BoundsAcc => ({
    minL: Number.POSITIVE_INFINITY,
    minT: Number.POSITIVE_INFINITY,
    maxR: Number.NEGATIVE_INFINITY,
    maxB: Number.NEGATIVE_INFINITY,
    found: false,
  });
  const expandBounds = (acc: BoundsAcc, l: number, t: number, r: number, b: number) => {
    if (l < acc.minL) acc.minL = l;
    if (t < acc.minT) acc.minT = t;
    if (r > acc.maxR) acc.maxR = r;
    if (b > acc.maxB) acc.maxB = b;
    acc.found = true;
  };

  let sharedTextRange: Range | undefined;
  const includeDirectTextBounds = (
    hostEl: HTMLElement,
    clip: { readonly left: number; readonly top: number; readonly right: number; readonly bottom: number },
    acc: BoundsAcc,
  ) => {
    try {
      let tScanned = 0;
      for (let node = hostEl.firstChild; node && tScanned < 16; node = node.nextSibling) {
        if (node.nodeType !== Node.TEXT_NODE || !node.nodeValue || node.nodeValue.trim().length === 0) {
          continue;
        }
        tScanned++;
        sharedTextRange ??= document.createRange();
        sharedTextRange.selectNodeContents(node);
        const rects = sharedTextRange.getClientRects();
        for (let ri = 0, maxRects = Math.min(rects.length, 16); ri < maxRects; ri++) {
          const tr = rects[ri];
          if (
            tr.width < 2 || tr.height < 4 ||
            tr.left < clip.left - 2 || tr.right > clip.right + 2 ||
            tr.top < clip.top - 2 || tr.bottom > clip.bottom + 2
          ) {
            continue;
          }
          expandBounds(acc, tr.left, tr.top, tr.right, tr.bottom);
        }
      }
    } catch {
      // Ignore range errors
    }
  };

  const measureBarInnerBounds = (barEl: HTMLElement, barRect: DOMRect): BoundsAcc => {
    const acc = makeBoundsAcc();
    for (let bi = 0, bMax = Math.min(barEl.children.length, 16); bi < bMax; bi++) {
      const inner = barEl.children[bi] as HTMLElement;
      if (SKIP_TAGS.has(inner.tagName) || inner.hidden) continue;
      const is = getStyle(inner);
      if (is.display === 'none' || is.visibility === 'hidden') continue;
      const ir = getRect(inner);
      if (ir.width < 2 || ir.height < 2) continue;
      expandBounds(acc, ir.left, ir.top, ir.right, ir.bottom);
    }
    includeDirectTextBounds(barEl, barRect, acc);
    return acc;
  };

  const cardBounds = makeBoundsAcc();

  let rawMinT = Number.POSITIVE_INFINITY;
  let rawMaxB = Number.NEGATIVE_INFINITY;
  for (const vc of validDirectChildren) {
    if (vc.rect.top < rawMinT) rawMinT = vc.rect.top;
    if (vc.rect.bottom > rawMaxB) rawMaxB = vc.rect.bottom;
  }
  const rawPadTop = Number.isFinite(rawMinT) ? rawMinT - item.rect.top : 0;
  const rawPadBottom = Number.isFinite(rawMaxB) ? item.rect.bottom - rawMaxB : 0;

  const topMediaCandidates = item.el.querySelectorAll<HTMLElement>('img, picture, video');
  const maxMediaProbe = Math.min(topMediaCandidates.length, 4);
  for (let mi = 0; mi < maxMediaProbe; mi++) {
    const med = topMediaCandidates[mi];
    if (med.hidden) continue;
    const ms = getStyle(med);
    if (
      ms.display === 'none' ||
      ms.visibility === 'hidden' ||
      Number.parseFloat(ms.opacity) < MIN_VISIBLE_OPACITY
    ) {
      continue;
    }
    const mr = getRect(med);
    if (
      mr.height >= 36 &&
      mr.width >= item.rect.width * 0.85 &&
      mr.top - item.rect.top >= -2 &&
      mr.top - item.rect.top <= cardBorderT + 2
    ) {
      hasFlushTopMedia = true;
      break;
    }
  }

  for (let vi = 0; vi < validDirectChildren.length; vi++) {
    const { el: ch, rect: cr, style: cs } = validDirectChildren[vi];
    let effL = cr.left;
    let effT = cr.top;
    let effR = cr.right;
    let effB = cr.bottom;

    let listEl: HTMLElement | null = ch;
    for (
      let uw = 0;
      uw < 3 && listEl && listEl.tagName !== 'UL' && listEl.tagName !== 'OL';
      uw++
    ) {
      listEl =
        listEl.children.length === 1 && listEl.firstElementChild instanceof HTMLElement
          ? listEl.firstElementChild
          : null;
    }
    if (listEl && listEl.tagName !== 'UL' && listEl.tagName !== 'OL') {
      listEl = null;
    }
    if (listEl) {
      const firstLi = listEl.querySelector<HTMLElement>(':scope > li');
      if (firstLi && !firstLi.hidden) {
        const liStyle = getStyle(firstLi);
        if (
          liStyle.display !== 'none' &&
          liStyle.visibility !== 'hidden' &&
          liStyle.listStyleType !== 'none' &&
          liStyle.listStylePosition === 'outside'
        ) {
          const liRect = getRect(firstLi);
          if (liRect.width >= 4 && liRect.height >= 4) {
            const liFont = Number.parseFloat(liStyle.fontSize) || 14;
            const markerSlot = Math.min(20, Math.max(12, liFont * 1.15));
            if (liStyle.direction === 'rtl') {
              const rawStartPad = item.rect.right - cardBorderR - effR;
              const rawEndPad = effL - (item.rect.left + cardBorderL);
              const excess = Math.max(0, rawStartPad - rawEndPad);
              const shift = Math.min(excess, markerSlot);
              effR = Math.min(
                item.rect.right - cardBorderR,
                Math.max(effR + shift, liRect.right + markerSlot),
              );
            } else {
              const rawStartPad = effL - (item.rect.left + cardBorderL);
              const rawEndPad = item.rect.right - cardBorderR - effR;
              const excess = Math.max(0, rawStartPad - rawEndPad);
              const shift = Math.min(excess, markerSlot);
              effL = Math.max(
                item.rect.left + cardBorderL,
                Math.min(effL - shift, liRect.left - markerSlot),
              );
            }
          }
        }
      }
    }

    const isFullWidthBar =
      cr.left <= item.rect.left + cardBorderL + 2 &&
      cr.right >= item.rect.right - cardBorderR - 2;
    const chBgRgba = parseCssRgba(cs.backgroundColor);
    const hasDistinctBarBg =
      chBgRgba !== null &&
      chBgRgba[3] >= 0.05 &&
      (!cardBgRgba ||
        cardBgRgba[3] < 0.05 ||
        rgbColorDist(
          [chBgRgba[0], chBgRgba[1], chBgRgba[2]],
          [cardBgRgba[0], cardBgRgba[1], cardBgRgba[2]],
        ) >= 6);

    if (
      vi === 0 &&
      rawPadBottom >= 8 &&
      (isFullWidthBar || cr.width >= item.rect.width * 0.85) &&
      cr.top - item.rect.top <= cardBorderT + 2
    ) {
      const isTopCoverMedia =
        (ch.tagName === 'IMG' ||
          ch.tagName === 'PICTURE' ||
          ch.tagName === 'VIDEO' ||
          ch.tagName === 'FIGURE' ||
          cs.backgroundImage.includes('url(') ||
          (ch.querySelector('img, picture, video') !== null &&
            (ch.textContent ?? '').replace(/\s+/g, ' ').trim().length === 0)) &&
        cr.height >= 36;
      if (isTopCoverMedia) {
        hasFlushTopMedia = true;
      }
      const hasBottomDivider =
        (Number.parseFloat(cs.borderBottomWidth) || 0) >= 1 && cs.borderBottomStyle !== 'none';
      const isFlushHeader =
        isFullWidthBar && (ch.matches(defaultHeaderSelector) || hasDistinctBarBg || hasBottomDivider);
      if (isFlushHeader) {
        const padT = Number.parseFloat(cs.paddingTop) || 0;
        const padL = Number.parseFloat(cs.paddingLeft) || 0;
        const padR = Number.parseFloat(cs.paddingRight) || 0;
        const inner = measureBarInnerBounds(ch, cr);
        effT = Math.max(cr.top + padT, Number.isFinite(inner.minT) ? inner.minT : cr.top + padT);
        effL = Math.max(cr.left + padL, Number.isFinite(inner.minL) ? inner.minL : cr.left + padL);
        effR = Math.min(cr.right - padR, Number.isFinite(inner.maxR) ? inner.maxR : cr.right - padR);
      }
    }

    if (
      vi === validDirectChildren.length - 1 &&
      validDirectChildren.length >= 2 &&
      rawPadTop >= 8 &&
      isFullWidthBar &&
      item.rect.bottom - cr.bottom <= cardBorderB + 2
    ) {
      const padB = Number.parseFloat(cs.paddingBottom) || 0;
      const hasTopDivider =
        (Number.parseFloat(cs.borderTopWidth) || 0) >= 1 && cs.borderTopStyle !== 'none';
      const isFlushFooter = ch.tagName === 'FOOTER' || hasDistinctBarBg || hasTopDivider;
      if (isFlushFooter) {
        const padL = Number.parseFloat(cs.paddingLeft) || 0;
        const padR = Number.parseFloat(cs.paddingRight) || 0;
        const inner = measureBarInnerBounds(ch, cr);
        effB = Math.min(cr.bottom - padB, Number.isFinite(inner.maxB) ? inner.maxB : cr.bottom - padB);
        effL = Math.max(cr.left + padL, Number.isFinite(inner.minL) ? inner.minL : cr.left + padL);
        effR = Math.min(cr.right - padR, Number.isFinite(inner.maxR) ? inner.maxR : cr.right - padR);
      }
    }

    expandBounds(cardBounds, effL, effT, effR, effB);
  }

  includeDirectTextBounds(item.el, item.rect, cardBounds);

  const contentBounds =
    cardBounds.found && cardBounds.maxR > cardBounds.minL && cardBounds.maxB > cardBounds.minT
      ? {
          left: round2(cardBounds.minL),
          top: round2(cardBounds.minT),
          right: round2(cardBounds.maxR),
          bottom: round2(cardBounds.maxB),
        }
      : undefined;

  return { contentBounds, hasFlushTopMedia };
}

const DIALOG_CONTAINER_SEL = '[role="dialog"], [role="alertdialog"], dialog, [aria-modal="true"]';
const EXPLICIT_DISMISS_LABEL_RE =
  /(?:^|[\s\-_/()[\]])(close|dismiss|cancel|fermer|schlie(?:ß|ss)en|cerrar|fechar|chiudi|sluiten|stäng|lukk|zamknij|kapat|sulje|zavřít|bezár|luk|stänga)(?=$|[\s\-_/()[\]])|(?:关闭|關閉|閉じる|닫기|закрыть)/i;
const NON_DISMISS_LABEL_RE =
  /(?:^|[\s\-_/()[\]])(help|info|information|more|menu|settings|options|edit|share|expand|collapse|pin|minimize|maximize|refresh|reload|search|filter|sort|delete|remove|trash|add|new|plus|faq|back|previous|next)(?=$|[\s\-_/()[\]])|\?/i;

function classifyDiagonalStroke(dx: number, dy: number): 1 | -1 | 0 {
  const adx = Math.abs(dx);
  const ady = Math.abs(dy);
  if (adx < 1e-3 || ady < 1e-3) return 0;
  const ratio = adx > ady ? adx / ady : ady / adx;
  if (ratio > 2.5) return 0;
  return dx * dy > 0 ? 1 : -1;
}

interface DiagSegment {
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
  readonly dir: 1 | -1;
}

/**
 * Returns true ONLY when two opposite-slope segments strictly cross in their interior
 * (`t, u` strictly inside `(0.15, 0.85)`), rejecting endpoint-touching chevrons/arrows
 * like `M5 2L11 8M11 8L5 14` where `t = 1, u = 0`.
 */
function segmentsIntersectInterior(a: DiagSegment, b: DiagSegment): boolean {
  if (a.dir === b.dir) return false;
  const dxa = a.x2 - a.x1;
  const dya = a.y2 - a.y1;
  const dxb = b.x2 - b.x1;
  const dyb = b.y2 - b.y1;
  const denom = dxa * dyb - dya * dxb;
  if (Math.abs(denom) < 1e-6) return false;
  const t = ((b.x1 - a.x1) * dyb - (b.y1 - a.y1) * dxb) / denom;
  const u = ((b.x1 - a.x1) * dya - (b.y1 - a.y1) * dxa) / denom;
  return t > 0.15 && t < 0.85 && u > 0.15 && u < 0.85;
}

/**
 * Language-independent geometric check for an X-shaped close icon inside an `<svg>`:
 * - Rejects SVGs containing `<circle>`, `<ellipse>`, `<text>`, `<rect>`, or `<polygon>`.
 * - For 2-stroke `<line>` or `<path>` icons, requires strict interior intersection (`t, u ∈ (0.15, 0.85)`)
 *   between a positive-slope and negative-slope diagonal segment (rejecting chevrons/arrows!).
 * - For closed single-path X silhouettes (Material/AntD Close icon), requires `>= 2` positive and
 *   `>= 2` negative diagonal segments spanning all 4 quadrants around the shape centroid.
 */
function hasCloseSvgGeometry(el: HTMLElement): boolean {
  const svg = el.querySelector('svg');
  if (!svg) return false;
  if (svg.querySelector('circle, ellipse, text, rect, polygon') !== null) return false;

  const lines = svg.querySelectorAll('line');
  const paths = svg.querySelectorAll('path');
  if (lines.length === 2 && paths.length === 0) {
    const segs: DiagSegment[] = [];
    for (let i = 0; i < 2; i++) {
      const ln = lines[i];
      const x1 = Number(ln.getAttribute('x1'));
      const y1 = Number(ln.getAttribute('y1'));
      const x2 = Number(ln.getAttribute('x2'));
      const y2 = Number(ln.getAttribute('y2'));
      if (!Number.isFinite(x1) || !Number.isFinite(y1) || !Number.isFinite(x2) || !Number.isFinite(y2)) {
        return false;
      }
      const dir = classifyDiagonalStroke(x2 - x1, y2 - y1);
      if (dir === 0) return false;
      segs.push({ x1, y1, x2, y2, dir });
    }
    return segmentsIntersectInterior(segs[0], segs[1]);
  }

  if (paths.length >= 1 && paths.length <= 2 && lines.length === 0) {
    const diagSegs: DiagSegment[] = [];
    let axisAligned = 0;
    let moveCount = 0;
    let hasCloseZ = false;
    const tokenRe = /([MmLlHhVvZzCcSsQqTtAa])|(-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?)/g;
    for (let p = 0; p < paths.length; p++) {
      const d = paths[p].getAttribute('d') ?? '';
      if (!d || d.length > 2048) return false;
      let cmd = '';
      let cx = 0;
      let cy = 0;
      let sx = 0;
      let sy = 0;
      const nums: number[] = [];
      const flush = () => {
        if (!cmd) return;
        const up = cmd.toUpperCase();
        const rel = cmd !== up;
        if (up === 'Z') {
          hasCloseZ = true;
          const dir = classifyDiagonalStroke(sx - cx, sy - cy);
          if (dir !== 0) diagSegs.push({ x1: cx, y1: cy, x2: sx, y2: sy, dir });
          cx = sx;
          cy = sy;
          return;
        }
        if (up === 'H') {
          for (const v of nums) {
            const nx = rel ? cx + v : v;
            if (Math.abs(nx - cx) > 1e-3) axisAligned++;
            cx = nx;
          }
          return;
        }
        if (up === 'V') {
          for (const v of nums) {
            const ny = rel ? cy + v : v;
            if (Math.abs(ny - cy) > 1e-3) axisAligned++;
            cy = ny;
          }
          return;
        }
        if (up === 'M' || up === 'L') {
          for (let i = 0; i + 1 < nums.length; i += 2) {
            const nx = rel ? cx + nums[i] : nums[i];
            const ny = rel ? cy + nums[i + 1] : nums[i + 1];
            if (up === 'M' && i === 0) {
              moveCount++;
              sx = nx;
              sy = ny;
            } else {
              const dx = nx - cx;
              const dy = ny - cy;
              const dir = classifyDiagonalStroke(dx, dy);
              if (dir !== 0) diagSegs.push({ x1: cx, y1: cy, x2: nx, y2: ny, dir });
              else if (Math.abs(dx) > 1e-3 || Math.abs(dy) > 1e-3) axisAligned++;
            }
            cx = nx;
            cy = ny;
          }
        }
      };
      let m: RegExpExecArray | null;
      while ((m = tokenRe.exec(d)) !== null) {
        if (m[1]) {
          flush();
          cmd = m[1];
          nums.length = 0;
          if (cmd === 'Z' || cmd === 'z') {
            flush();
            cmd = '';
          }
        } else if (m[2]) {
          nums.push(Number(m[2]));
        }
      }
      flush();
    }
    if (axisAligned > 2) return false;
    const posSegs = diagSegs.filter((s) => s.dir === 1);
    const negSegs = diagSegs.filter((s) => s.dir === -1);
    if (posSegs.length === 0 || negSegs.length === 0) return false;
    // Two crossing diagonal strokes: require strict interior segment intersection (0.15 < t, u < 0.85)
    if (moveCount >= 2) {
      for (let i = 0; i < posSegs.length; i++) {
        for (let j = 0; j < negSegs.length; j++) {
          if (segmentsIntersectInterior(posSegs[i], negSegs[j])) return true;
        }
      }
    }
    // Single closed X silhouette path (e.g. Material/AntD Close icon): require >= 2 positive &
    // >= 2 negative diagonals with arm midpoints spanning all 4 quadrants around the bounding center
    // (rejecting closed chevron arrows whose diagonals stay on one side of the centroid).
    if (hasCloseZ && posSegs.length >= 2 && negSegs.length >= 2) {
      let minX = Infinity;
      let maxX = -Infinity;
      let minY = Infinity;
      let maxY = -Infinity;
      for (const s of diagSegs) {
        if (s.x1 < minX) minX = s.x1;
        if (s.x2 < minX) minX = s.x2;
        if (s.x1 > maxX) maxX = s.x1;
        if (s.x2 > maxX) maxX = s.x2;
        if (s.y1 < minY) minY = s.y1;
        if (s.y2 < minY) minY = s.y2;
        if (s.y1 > maxY) maxY = s.y1;
        if (s.y2 > maxY) maxY = s.y2;
      }
      const w = maxX - minX;
      const h = maxY - minY;
      if (w > 1e-3 && h > 1e-3 && Math.max(w / h, h / w) <= 1.4) {
        const midX = (minX + maxX) / 2;
        const midY = (minY + maxY) / 2;
        const epsX = w * 0.1;
        const epsY = h * 0.1;
        let qMask = 0;
        for (const s of diagSegs) {
          const sx = (s.x1 + s.x2) / 2;
          const sy = (s.y1 + s.y2) / 2;
          if (sx < midX - epsX && sy < midY - epsY) qMask |= 1;
          else if (sx > midX + epsX && sy < midY - epsY) qMask |= 2;
          else if (sx < midX - epsX && sy > midY + epsY) qMask |= 4;
          else if (sx > midX + epsX && sy > midY + epsY) qMask |= 8;
        }
        if (qMask === 15) return true;
      }
    }
  }
  return false;
}

function collectDescendantIconLabels(el: HTMLElement): string[] {
  const out: string[] = [];
  const svgs = el.querySelectorAll('svg');
  const limit = Math.min(svgs.length, 4);
  for (let i = 0; i < limit; i++) {
    const svg = svgs[i];
    const aria = (svg.getAttribute('aria-label') ?? '').trim();
    if (aria) out.push(aria);
    const titleAttr = (svg.getAttribute('title') ?? '').trim();
    if (titleAttr) out.push(titleAttr);
    const titleEl = svg.querySelector('title');
    const titleText = (titleEl?.textContent ?? '').trim();
    if (titleText) out.push(titleText);
  }
  const labeledIcons = el.querySelectorAll('[aria-label], [title]');
  const iconLimit = Math.min(labeledIcons.length, 4);
  for (let i = 0; i < iconLimit; i++) {
    const node = labeledIcons[i];
    if (node.tagName.toLowerCase() === 'svg') continue;
    const aria = (node.getAttribute('aria-label') ?? '').trim();
    if (aria) out.push(aria);
    const titleAttr = (node.getAttribute('title') ?? '').trim();
    if (titleAttr) out.push(titleAttr);
  }
  return out;
}

/**
 * Detects an out-of-flow (`position: absolute|fixed`) small corner-anchored dismiss/close
 * icon button inside a dialog/modal/card container so it does not skew card padding symmetry.
 */
export function resolveCornerDismissButton(
  ctx: ExtractorContext,
  item: CandidateElement,
  st: CSSStyleDeclaration,
  rawText: string,
): boolean | undefined {
  if (item.kind !== 'control' || item.subKind !== 'button') return undefined;
  if (st.pointerEvents === 'none') return undefined;
  if (item.rect.width > 48 || item.rect.height > 48) return undefined;

  const trimmed = rawText.trim();
  const isCloseGlyph = trimmed.length === 0 || /^[×✕✖✗✘⨯xX]$/.test(trimmed);
  if (item.controlTag !== 'icon-button' && !isCloseGlyph) return undefined;

  // Walk up at most 6 ancestors to verify out-of-flow positioning and find the enclosing card/dialog.
  let isOutOfFlow = st.position === 'absolute' || st.position === 'fixed';
  let cardEl: HTMLElement | null = null;
  let cur: HTMLElement | null = item.el.parentElement;
  for (let hops = 0; cur && hops < 6; hops++, cur = cur.parentElement) {
    if (ctx.detectedCardSet.has(cur) || cur.matches(DIALOG_CONTAINER_SEL)) {
      cardEl = cur;
      break;
    }
    if (!isOutOfFlow) {
      const cs = ctx.getStyle(cur);
      if (cs.position === 'absolute' || cs.position === 'fixed') {
        const cr = ctx.getRect(cur);
        if (cr.width <= 56 && cr.height <= 56) isOutOfFlow = true;
      }
    }
  }
  if (!isOutOfFlow || !cardEl) return undefined;

  const cardRect = ctx.getRect(cardEl);
  if (cardRect.width < 160 || cardRect.height < 64) return undefined;

  const topInset = item.rect.top - cardRect.top;
  if (topInset < -4 || topInset > 28) return undefined;

  const isRtl = ctx.getStyle(cardEl).direction === 'rtl';
  const endInset = isRtl
    ? item.rect.left - cardRect.left
    : cardRect.right - item.rect.right;
  const inEndHalf = isRtl
    ? item.rect.right <= cardRect.left + cardRect.width * 0.5
    : item.rect.left >= cardRect.left + cardRect.width * 0.5;
  if (endInset < -4 || endInset > 28 || !inEndHalf) return undefined;

  const inDialog = Boolean(cardEl.closest(DIALOG_CONTAINER_SEL));
  const aria = (item.el.getAttribute('aria-label') ?? '').trim();
  const title = (item.el.getAttribute('title') ?? '').trim();
  const iconLabels = collectDescendantIconLabels(item.el);
  const labelText = [aria, title, ...iconLabels].filter(Boolean).join(' ').trim();
  const hasExplicitDismissLabel = EXPLICIT_DISMISS_LABEL_RE.test(labelText);
  const hasExplicitNonDismissLabel = NON_DISMISS_LABEL_RE.test(labelText);
  const isUnicodeDismissGlyph = /^[×✕✖✗✘⨯]$/.test(trimmed);
  const isAsciiCloseGlyph = /^[xX]$/.test(trimmed) && hasExplicitDismissLabel;
  const hasNonDismissText = trimmed.length > 0 && !isUnicodeDismissGlyph && !isAsciiCloseGlyph;
  if (hasNonDismissText) {
    return undefined;
  }
  // An explicit dismiss verb (e.g. "Close settings", "Dismiss menu") takes precedence over
  // object nouns like "settings" or "menu" that appear in NON_DISMISS_LABEL_RE.
  if (hasExplicitDismissLabel) {
    return true;
  }
  if (hasExplicitNonDismissLabel) {
    return undefined;
  }
  // Language-independent structural/geometric close icon cues:
  // 1) Strict Unicode close glyph (`×`/`✕`/`✖`) in any language.
  if (isUnicodeDismissGlyph) {
    return true;
  }
  // 2) Pure icon button with X-cross SVG geometry (or unlabeled icon button in a dialog corner).
  if (trimmed.length === 0) {
    if (hasCloseSvgGeometry(item.el)) {
      return true;
    }
    if (inDialog && labelText.length === 0) {
      return true;
    }
  }
  return undefined;
}

function hasHiddenMediaAncestor(
  node: Element,
  cardEl: Element,
  ctx: ExtractorContext,
): boolean {
  if (getEffectiveOpacity(node, ctx.getStyle) < MIN_VISIBLE_OPACITY) return true;
  let cur: Element | null = node;
  let hops = 0;
  while (cur && hops < 24) {
    hops++;
    if (cur.hasAttribute('hidden')) return true;
    const cs = ctx.getStyle(cur);
    if (
      cs.display === 'none' ||
      cs.visibility === 'hidden' ||
      cs.visibility === 'collapse' ||
      Number.parseFloat(cs.opacity) < MIN_VISIBLE_OPACITY ||
      isClipPathCollapsed(cs) ||
      isTransformScaleCollapsed(cs)
    ) {
      return true;
    }
    if (cur !== cardEl && /(hidden|clip)/.test(`${cs.overflowX} ${cs.overflowY}`)) {
      const cr = ctx.getRect(cur);
      if (cr.width <= 1 || cr.height <= 1) return true;
    }
    if (cur === cardEl) break;
    cur = getComposedParentElement(cur);
  }
  return false;
}

/**
 * Classifies cards hosting visible chart surfaces (`<canvas>`, sparkline `<svg>`) or
 * code-demo blocks (`<pre><code>` / `<pre>`) so `card-padding-inconsistent` stratifies
 * edge-to-edge chart/code cards separately from plain text KPI cards.
 */
export function resolveMediaOrCodeCard(
  ctx: ExtractorContext,
  item: CandidateElement,
): boolean | undefined {
  if (item.kind !== 'card') return undefined;
  const nodes = item.el.querySelectorAll('canvas, svg, pre');
  const limit = Math.min(nodes.length, 8);
  for (let i = 0; i < limit; i++) {
    const node = nodes[i];
    if (hasHiddenMediaAncestor(node, item.el, ctx)) continue;
    const r = ctx.getRect(node);
    if (
      r.right <= item.rect.left + 1 ||
      r.left >= item.rect.right - 1 ||
      r.bottom <= item.rect.top + 1 ||
      r.top >= item.rect.bottom - 1
    ) {
      continue;
    }
    const tag = node.tagName.toUpperCase();
    if (tag === 'CANVAS' && r.width >= 48 && r.height >= 24) return true;
    if (tag === 'SVG' && r.width >= 60 && r.height >= 24) return true;
    if (tag === 'PRE' && r.width >= 80 && r.height >= 36) return true;
  }
  return undefined;
}
