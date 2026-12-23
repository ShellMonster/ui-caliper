import type { VisualAtom } from '../../../../../core/types/atom.js';
import { isTransparentBg, parseCssRgba, rgbColorDist } from '../../../page-shared/paint.js';
import { toBoxRect } from '../../../page-shared/realm.js';
import type { ExtractorContext } from '../context.js';
import type { SvgPaint, SvgReader } from './svg.js';
import type { TextClip, TextReader } from './text.js';

export const ICON_SELECTOR = 'svg, img, i, [data-icon], span';

export interface ButtonShape {
  host: SVGGraphicsElement;
  paint: SvgPaint;
}

export function matchesSolidBackdrop(
  ctx: ExtractorContext,
  el: Element,
  box: DOMRect,
  color: string,
): boolean {
  if (parseCssRgba(color)?.[3] !== 1) return false;
  let parent = el.parentElement;
  for (let depth = 0; parent && depth < 12; depth++, parent = parent.parentElement) {
    const style = ctx.getStyle(parent);
    if (style.display === 'contents') continue;
    if (style.backgroundImage !== 'none') return false;
    if (isTransparentBg(style.backgroundColor)) continue;
    if (
      style.backgroundColor !== color ||
      style.visibility !== 'visible' ||
      !['border-box', 'padding-box', 'content-box'].includes(style.backgroundClip) ||
      style.clip !== 'auto' ||
      style.clipPath !== 'none' ||
      style.maskImage !== 'none' ||
      style.transform !== 'none' ||
      style.rotate !== 'none' ||
      style.scale !== 'none' ||
      style.display === 'inline'
    ) {
      return false;
    }

    const r = ctx.getRect(parent);
    const inset = (side: 'Left' | 'Right' | 'Top' | 'Bottom') =>
      Number.parseFloat(style[`border${side}Width`]) +
      (style.backgroundClip === 'content-box' ? Number.parseFloat(style[`padding${side}`]) : 0);
    const innerL = r.left + inset('Left');
    const innerR = r.right - inset('Right');
    const innerT = r.top + inset('Top');
    const innerB = r.bottom - inset('Bottom');
    if (innerL > box.left || innerR < box.right || innerT > box.top || innerB < box.bottom) {
      return false;
    }
    if (style.borderRadius !== '0px') {
      const tlR = Number.parseFloat(style.borderTopLeftRadius) || 0;
      const trR = Number.parseFloat(style.borderTopRightRadius) || 0;
      const blR = Number.parseFloat(style.borderBottomLeftRadius) || 0;
      const brR = Number.parseFloat(style.borderBottomRightRadius) || 0;
      if (
        (tlR > 0 && box.left < innerL + tlR && box.top < innerT + tlR) ||
        (trR > 0 && box.right > innerR - trR && box.top < innerT + trR) ||
        (blR > 0 && box.left < innerL + blR && box.bottom > innerB - blR) ||
        (brR > 0 && box.right > innerR - brR && box.bottom > innerB - brR)
      ) {
        return false;
      }
    }
    return true;
  }
  return false;
}

export function hasVisibleBgImage(bgImg: string): boolean {
  if (!bgImg || bgImg === 'none') return false;
  if (/^(\s*none\s*)(,\s*none\s*)*$/i.test(bgImg)) return false;
  if (bgImg.includes('url(')) return true;
  if (bgImg.includes('gradient(')) {
    const colorMatches = bgImg.match(/rgba?\([^)]+\)/gi);
    if (!colorMatches || colorMatches.length === 0) return true;
    return colorMatches.some((c) => {
      const rgba = parseCssRgba(c);
      return rgba !== null && rgba[3] >= 0.05;
    });
  }
  return true;
}

export function buttonBackgroundIcon(
  style: CSSStyleDeclaration,
  rect: DOMRect,
): 'left' | 'right' | undefined {
  if (!style.backgroundImage.startsWith('url(') || style.backgroundRepeat !== 'no-repeat') return;
  const size = /^(\d+(?:\.\d+)?)px (\d+(?:\.\d+)?)px$/.exec(style.backgroundSize);
  if (!size) return;
  const w = Number(size[1]);
  const h = Number(size[2]);
  if (
    w < 4 ||
    h < 4 ||
    w > Math.min(32, rect.width * 0.5) ||
    h > Math.min(32, rect.height * 0.8)
  ) {
    return;
  }
  const pos = style.backgroundPositionX;
  if (pos === '100%') return 'right';
  if (pos === '0%') return 'left';
  const rightOffset = /^calc\(100% - ([\d.]+)px\)$/.exec(pos);
  const inset = Number.parseFloat(rightOffset?.[1] ?? pos);
  if ((rightOffset || pos.endsWith('px')) && inset >= 0 && inset + w / 2 <= rect.width * 0.35) {
    return rightOffset ? 'right' : 'left';
  }
  return undefined;
}

export function buttonInkHint(
  ctx: ExtractorContext,
  svg: SvgReader,
  textReader: TextReader,
  button: HTMLElement,
  box: DOMRect,
  { host: shape, paint }: ButtonShape,
  node: Text,
): VisualAtom['iconTextHint'] {
  const owner = node.parentElement;
  const fragments = textReader.buttonTextRects.get(node);
  if (!(owner instanceof HTMLElement) || fragments?.length !== 1) return;
  const label = fragments[0];
  const mark = ctx.getRect(shape);
  if (
    mark.width < 4 ||
    mark.width > 32 ||
    mark.height < 4 ||
    mark.height > 32 ||
    label.width < 4 ||
    label.bottom <= mark.top ||
    label.top >= mark.bottom ||
    label.left > mark.right + 2 ||
    mark.left > label.right + 2
  ) {
    return;
  }
  const style = ctx.getStyle(owner);
  const color = parseCssRgba(style.webkitTextFillColor || style.color);
  if (
    !color ||
    color[3] !== 1 ||
    style.textShadow !== 'none' ||
    Number.parseFloat(style.webkitTextStrokeWidth) > 0
  ) {
    return;
  }

  const intact = (el: Element, r: DOMRect) => {
    const inside = (c: TextClip) =>
      r.left >= c.left && r.right <= c.right && r.top >= c.top && r.bottom <= c.bottom;
    if (!inside(box)) return false;
    let parent: Element | null = el;
    let checkedClip = false;
    for (let depth = 0; parent && depth <= 32; depth++, parent = parent.parentElement) {
      const s = ctx.getStyle(parent);
      if (
        s.opacity !== '1' ||
        s.clipPath !== 'none' ||
        s.clip !== 'auto' ||
        s.maskImage !== 'none' ||
        s.filter !== 'none' ||
        s.mixBlendMode !== 'normal'
      ) {
        return false;
      }
      if (
        parent instanceof SVGSVGElement &&
        s.overflow !== 'visible' &&
        !inside(ctx.getRect(parent))
      ) {
        return false;
      }
      if (!checkedClip && parent instanceof HTMLElement) {
        if (!inside(textReader.textClip(parent))) return false;
        checkedClip = true;
      }
      if (parent === button) return true;
    }
    return false;
  };
  if (paint.opacity !== '1' || !intact(shape, mark) || !intact(owner, label)) return;
  const { fill, stroke } = svg.svgInk(paint);
  const textColor: [number, number, number] = [color[0], color[1], color[2]];
  const hint = { icon: toBoxRect(mark), text: toBoxRect(label), textColor };
  if (fill && paint.fillOpacity !== '1') return;
  if (!stroke) return hint;
  const outline = parseCssRgba(stroke);
  if (!outline || outline[3] !== 1 || paint.strokeOpacity !== '1') return;
  const strokeColor: [number, number, number] = [outline[0], outline[1], outline[2]];
  const distance = rgbColorDist(strokeColor, textColor);
  if (fill) {
    const interior = parseCssRgba(fill);
    if (!interior || interior[3] !== 1) return;
    const fillColor: [number, number, number] = [interior[0], interior[1], interior[2]];
    if (rgbColorDist(fillColor, textColor) < 80) return;
    if (distance === 0 && shape instanceof SVGRectElement) {
      const matrix = svg.screenMatrix(shape);
      const s = ctx.getStyle(shape);
      if (
        !matrix?.is2D ||
        matrix.b ||
        matrix.c ||
        !paint.strokeWidth.endsWith('px') ||
        s.vectorEffect !== 'none' ||
        s.strokeDasharray !== 'none' ||
        s.markerStart !== 'none' ||
        s.markerMid !== 'none' ||
        s.markerEnd !== 'none'
      ) {
        return;
      }
      const strokeWidthPx = Number.parseFloat(paint.strokeWidth) * Math.abs(matrix.a);
      if (!(strokeWidthPx > 0 && strokeWidthPx < hint.icon.width)) return;
      return { ...hint, strokeColor, outlinedRect: { strokeWidthPx, fillColor } };
    }
  }
  if (distance < 80) return;
  return { ...hint, strokeColor };
}
