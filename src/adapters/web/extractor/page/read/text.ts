import { getComposedParent } from '../../../page-shared/composed.js';
import { MIN_VISIBLE_OPACITY, type ExtractorContext } from '../context.js';

export type TextClip = Pick<DOMRect, 'left' | 'right' | 'top' | 'bottom'>;

const UNCLIPPED: TextClip = {
  left: -Infinity,
  right: Infinity,
  top: -Infinity,
  bottom: Infinity,
};

export function buttonClipMargin(style: CSSStyleDeclaration): string {
  return style.overflowX === 'clip' && style.overflowY === 'clip'
    ? style.overflowClipMargin
    : '0px';
}

export function isZeroClipRect(clipStr: string): boolean {
  if (!clipStr || clipStr === 'auto') return false;
  const m =
    /^rect\(\s*([\d.-]+)(?:px)?\s*,\s*([\d.-]+)(?:px)?\s*,\s*([\d.-]+)(?:px)?\s*,\s*([\d.-]+)(?:px)?\s*\)$/i.exec(
      clipStr.trim(),
    );
  if (!m) return false;
  const t = Number.parseFloat(m[1]);
  const r = Number.parseFloat(m[2]);
  const b = Number.parseFloat(m[3]);
  const l = Number.parseFloat(m[4]);
  return [t, r, b, l].every(Number.isFinite) && (r - l <= 2 || b - t <= 2);
}

export function isSrOnlyHidden(
  ctx: ExtractorContext,
  el: Element,
  style: CSSStyleDeclaration = ctx.getStyle(el),
  inInstance = false,
  effectiveOpacity?: string,
): boolean {
  if (style.display === 'contents') return false;
  const opStr = effectiveOpacity ?? style.opacity;
  if (
    (el instanceof HTMLElement && el.hidden) ||
    style.display === 'none' ||
    (style.contentVisibility === 'hidden' && style.display !== 'inline') ||
    Number.parseFloat(opStr) < MIN_VISIBLE_OPACITY ||
    /^inset\(\s*(?:50|100)%/.test(style.clipPath.trim()) ||
    ((style.position === 'absolute' || style.position === 'fixed') && isZeroClipRect(style.clip))
  ) {
    return true;
  }
  if (inInstance || !/hidden|clip/.test(`${style.overflowX} ${style.overflowY}`)) return false;
  const r = ctx.getRect(el);
  return r.width <= 1.5 && r.height <= 1.5 && buttonClipMargin(style) === '0px';
}

export function isHiddenOrInCollapsedAncestor(ctx: ExtractorContext, el: HTMLElement): boolean {
  let cur: HTMLElement | null = el;
  let depth = 0;
  while (cur && cur !== document.documentElement && depth < 16) {
    if (cur.hidden || cur.getAttribute('aria-hidden') === 'true' || cur.hasAttribute('inert')) {
      return true;
    }
    const cs = ctx.getStyle(cur);
    if (
      cs.display === 'none' ||
      (cur === el && cs.visibility === 'hidden') ||
      Number.parseFloat(cs.opacity) < MIN_VISIBLE_OPACITY ||
      isSrOnlyHidden(ctx, cur, cs)
    ) {
      return true;
    }
    if (cs.maxHeight && cs.maxHeight !== 'none' && cs.maxHeight.endsWith('px')) {
      const mh = Number.parseFloat(cs.maxHeight);
      if (Number.isFinite(mh) && mh <= 1) return true;
    }
    const tf = cs.transform;
    if (tf && tf !== 'none' && tf.startsWith('matrix(')) {
      const nums = tf
        .slice(7, -1)
        .split(',')
        .map((v: string) => Number.parseFloat(v.trim()));
      if (
        nums.length === 6 &&
        nums.every(Number.isFinite) &&
        ((Math.abs(nums[0]) < 1e-4 && Math.abs(nums[1]) < 1e-4) ||
          (Math.abs(nums[2]) < 1e-4 && Math.abs(nums[3]) < 1e-4))
      ) {
        return true;
      }
    }
    if (cur !== el && cs.display !== 'contents' && cs.display !== 'inline') {
      const cr = ctx.getRect(cur);
      if (
        (/(hidden|clip)/.test(cs.overflowY) && cr.height <= 2) ||
        (/(hidden|clip)/.test(cs.overflowX) && cr.width <= 2)
      ) {
        return true;
      }
    }
    if (cur === ctx.rootScope || cur === document.body) break;
    cur = getComposedParent(cur);
    depth++;
  }
  return false;
}

export function isTextNodeVisuallyHidden(
  ctx: ExtractorContext,
  node: Node,
  stopAt: Element,
): boolean {
  let cur = node.parentElement;
  if (!cur) return true;
  if (ctx.getStyle(cur).visibility === 'hidden') return true;
  while (cur && cur !== stopAt) {
    if (isSrOnlyHidden(ctx, cur)) return true;
    cur = cur.parentElement;
  }
  return false;
}

export function hidesButtonSubtree(
  ctx: ExtractorContext,
  el: Element,
  style: CSSStyleDeclaration,
  inInstance: boolean,
  opacity: string,
): boolean {
  if (style.display === 'contents') return false;
  if (Number(opacity) === 0) return true;
  return isSrOnlyHidden(ctx, el, style, inInstance, opacity);
}

export interface TextReader {
  readonly textClips: WeakMap<HTMLElement, TextClip>;
  readonly buttonTextRects: WeakMap<Node, DOMRectList>;
  readonly textClip: (el: HTMLElement, depth?: number) => TextClip;
  readonly countTextLines: (
    el: HTMLElement,
    buttonContent?: { text: string; textNodes: Text[] },
  ) => number | undefined;
}

export function createTextReader(ctx: ExtractorContext): TextReader {
  const textClips = new WeakMap<HTMLElement, TextClip>();
  const buttonTextRects = new WeakMap<Node, DOMRectList>();

  const textClip = (el: HTMLElement, depth = 0): TextClip => {
    const cached = textClips.get(el);
    if (cached) return cached;
    if (depth > 32 || el === document.documentElement) return UNCLIPPED;
    const style = ctx.getStyle(el);
    const parent =
      style.position === 'absolute' || style.position === 'fixed'
        ? el.offsetParent
        : el.parentElement;
    let clip = parent instanceof HTMLElement ? textClip(parent, depth + 1) : UNCLIPPED;
    const x = style.overflowX !== 'visible';
    const y = style.overflowY !== 'visible';
    if ((x || y) && style.display !== 'contents' && style.display !== 'inline') {
      const r = ctx.getRect(el);
      const { offsetWidth, offsetHeight } = el;
      const sx = offsetWidth ? r.width / offsetWidth : 1;
      const sy = offsetHeight ? r.height / offsetHeight : 1;
      let left: number;
      let right: number;
      let top: number;
      let bottom: number;
      const margin = buttonClipMargin(style);
      if (margin && margin !== '0px') {
        const [box, length] = margin.split(' ');
        const outset = Number.parseFloat(length ?? box) || 0;
        const inset = (side: 'Left' | 'Right' | 'Top' | 'Bottom') =>
          (box === 'border-box' ? 0 : Number.parseFloat(style[`border${side}Width`])) +
          (box === 'content-box' ? Number.parseFloat(style[`padding${side}`]) : 0) -
          outset;
        left = r.left + inset('Left') * sx;
        right = r.right - inset('Right') * sx;
        top = r.top + inset('Top') * sy;
        bottom = r.bottom - inset('Bottom') * sy;
      } else {
        left = r.left + el.clientLeft * sx;
        top = r.top + el.clientTop * sy;
        right = left + el.clientWidth * sx;
        bottom = top + el.clientHeight * sy;
      }
      clip = {
        left: x ? Math.max(clip.left, left) : clip.left,
        right: x ? Math.min(clip.right, right) : clip.right,
        top: y ? Math.max(clip.top, top) : clip.top,
        bottom: y ? Math.min(clip.bottom, bottom) : clip.bottom,
      };
    }
    textClips.set(el, clip);
    return clip;
  };

  const countTextLines = (
    el: HTMLElement,
    buttonContent?: { text: string; textNodes: Text[] },
  ): number | undefined => {
    const raw = buttonContent?.text ?? (el.textContent ?? '').replace(/\s+/g, ' ').trim();
    if (!raw || raw.length > 32) return undefined;
    try {
      const range = document.createRange();
      const lineTopsByBlock = new Map<Element, number[]>();
      const tw = buttonContent ? undefined : document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      for (let i = 0; i < 16; i++) {
        const node = buttonContent ? buttonContent.textNodes[i] : tw?.nextNode();
        if (!node) break;
        if (node.nodeValue?.trim()) {
          if (!buttonContent && isTextNodeVisuallyHidden(ctx, node, el)) continue;
          let blockOwner: Element = el;
          let cur = node.parentElement;
          while (cur && cur !== el) {
            const disp = ctx.getStyle(cur).display;
            if (disp !== 'inline' && disp !== 'contents') {
              blockOwner = cur;
              break;
            }
            cur = cur.parentElement;
          }
          const lineTops = lineTopsByBlock.get(blockOwner) ?? [];
          let rects = buttonContent ? buttonTextRects.get(node) : undefined;
          if (!rects) {
            range.selectNodeContents(node);
            rects = range.getClientRects();
          }
          for (let j = 0; j < rects.length; j++) {
            const r = rects[j];
            if (r.width < 2 || r.height < 4) continue;
            if (!lineTops.some((t) => Math.abs(t - r.top) <= 4)) {
              lineTops.push(r.top);
            }
          }
          lineTopsByBlock.set(blockOwner, lineTops);
        }
      }
      let maxLines = 1;
      for (const tops of lineTopsByBlock.values()) {
        if (tops.length > maxLines) maxLines = tops.length;
      }
      return maxLines > 1 ? maxLines : undefined;
    } catch {
      return undefined;
    }
  };

  return { textClips, buttonTextRects, textClip, countTextLines };
}
