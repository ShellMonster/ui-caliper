import { isTransparentBg } from '../../../page-shared/paint.js';
import { SKIP_TAGS, type ButtonContentResult, type ExtractorContext } from '../context.js';
import { buttonInkHint, ICON_SELECTOR, type ButtonShape } from './icon.js';
import type { SvgInstance, SvgPaint, SvgReader } from './svg.js';
import { hidesButtonSubtree, type TextReader } from './text.js';

export type { ButtonContentResult };

export function readButtonContent(
  ctx: ExtractorContext,
  svg: SvgReader,
  textReader: TextReader,
  button: HTMLElement,
  box: DOMRect,
  badges: readonly Element[],
): ButtonContentResult {
  const textNodes: Text[] = [];
  const icons: Element[] = [];
  let text = '';
  let remaining = 256;
  let runs = 0;
  let shape: ButtonShape | undefined;
  let shapes = 0;
  let range: Range | undefined;
  const references = new Set<Element>();

  const overlapsButton = (r: DOMRect) =>
    r.width > 0 &&
    r.height > 0 &&
    r.right > box.left &&
    r.left < box.right &&
    r.bottom > box.top &&
    r.top < box.bottom;

  const visibleSvgBox = (r: DOMRect, viewport: SVGSVGElement | null): boolean => {
    if (!overlapsButton(r)) return false;
    if (!viewport) return true;
    const clip = ctx.getRect(viewport);
    const style = ctx.getStyle(viewport);
    return (
      (style.overflowX === 'visible' || (r.right > clip.left && r.left < clip.right)) &&
      (style.overflowY === 'visible' || (r.bottom > clip.top && r.top < clip.bottom))
    );
  };

  const visibleSvgText = (el: SVGTextContentElement, instance?: SvgInstance): boolean => {
    if (!instance) return visibleSvgBox(ctx.getRect(el), el.ownerSVGElement);
    const source = svg.screenMatrix(el);
    if (!source || !instance.projection) return true;
    const m = instance.projection.multiply(source);
    if (!Number.isFinite(m.a)) return true;
    let localBox = svg.svgTextBoxes.get(el);
    if (!localBox) {
      localBox = el.getBBox();
      svg.svgTextBoxes.set(el, localBox);
    }
    if (!localBox.width || !localBox.height) return true;
    const { x, y, width, height } = localBox;
    const center = m.transformPoint({ x: x + width / 2, y: y + height / 2 });
    const w = Math.abs(m.a * width) + Math.abs(m.c * height);
    const h = Math.abs(m.b * width) + Math.abs(m.d * height);
    return visibleSvgBox(new DOMRect(center.x - w / 2, center.y - h / 2, w, h), instance.viewport);
  };

  const visit = (
    el: Element,
    depth: number,
    clippedBackground: boolean,
    positioned = false,
    inherited?: SvgPaint,
    instance?: SvgInstance,
  ): boolean => {
    if (depth > 32) return false;
    if (el instanceof SVGElement) {
      if (
        !(el instanceof SVGGeometryElement) &&
        !(el instanceof SVGTextContentElement) &&
        !el.matches('svg, g, a, switch, foreignObject, use') &&
        !(el instanceof SVGSymbolElement && references.has(el))
      ) {
        return true;
      }
    } else if (SKIP_TAGS.has(el.tagName)) {
      return true;
    }
    const style = ctx.getStyle(el);
    const paint = el instanceof SVGElement ? svg.svgPaint(el, style, inherited, !!instance) : style;
    if (hidesButtonSubtree(ctx, el, style, !!instance, paint.opacity)) return true;
    if (el instanceof SVGGeometryElement) {
      const { fill, stroke } = svg.svgInk(paint);
      if (paint.visibility === 'visible' && (fill || stroke)) {
        shape = { host: instance?.host ?? el, paint };
        shapes++;
      }
      return true;
    }
    if (el instanceof SVGUseElement) {
      if (!instance && !visibleSvgBox(ctx.getRect(el), el.ownerSVGElement)) return true;
      const href = el.href.animVal;
      if (!href.startsWith('#')) return false;
      const root = el.getRootNode();
      if (!(root instanceof Document || root instanceof ShadowRoot)) return false;
      const target = root.getElementById(href.slice(1));
      if (!(target instanceof SVGElement) || references.has(target)) return true;
      if (--remaining < 0) return false;
      references.add(target);
      const complete = visit(target, depth + 1, clippedBackground, false, paint, {
        host: instance?.host ?? el,
        projection: svg.useProjection(el, target, instance),
        viewport: instance ? instance.viewport : el.ownerSVGElement,
      });
      references.delete(target);
      return complete;
    }
    const visible = paint.visibility === 'visible';
    const runsBefore = runs;
    const checkPosition =
      positioned || (el !== button && (style.position === 'absolute' || style.position === 'fixed'));
    const clipped =
      clippedBackground ||
      (style.display !== 'contents' &&
        style.backgroundClip.includes('text') &&
        (style.backgroundImage !== 'none' || !isTransparentBg(style.backgroundColor)));
    for (let node = el.firstChild; node; node = node.nextSibling) {
      if (--remaining < 0) return false;
      if (node instanceof Element) {
        if (!badges.includes(node) && !visit(node, depth + 1, clipped, checkPosition, paint, instance)) {
          return false;
        }
      } else if (node instanceof Text && visible && svg.paintsGlyphs(el, style, clipped, paint)) {
        if (!node.data.trim()) {
          if (text) text += ' ';
          continue;
        }
        if (el instanceof SVGTextContentElement) {
          if (!visibleSvgText(el, instance)) continue;
        } else if (!instance && el instanceof HTMLElement) {
          const clip = textReader.textClip(el);
          range ??= document.createRange();
          range.selectNodeContents(node);
          const fragments = range.getClientRects();
          let seen = false;
          for (let i = 0; i < fragments.length; i++) {
            if (i >= 32) return false;
            const r = fragments[i];
            if (
              Math.max(box.left, clip.left, r.left) < Math.min(box.right, clip.right, r.right) &&
              Math.max(box.top, clip.top, r.top) < Math.min(box.bottom, clip.bottom, r.bottom)
            ) {
              seen = true;
              break;
            }
          }
          if (!seen) continue;
          if (runs < 16 && fragments.length <= 32) textReader.buttonTextRects.set(node, fragments);
        }
        if (++runs > 32) return false;
        if (!instance) textNodes.push(node);
        text += node.data;
      }
    }
    if (
      el !== button &&
      !instance &&
      visible &&
      icons.length < 8 &&
      el.matches(ICON_SELECTOR) &&
      (!checkPosition || overlapsButton(ctx.getRect(el))) &&
      (!(el instanceof SVGSVGElement) || runs === runsBefore)
    ) {
      icons.push(el);
    }
    return true;
  };

  const complete = visit(button, 0, false);
  const iconTextHint =
    complete && shapes === 1 && shape && runs === 1 && textNodes.length === 1
      ? buttonInkHint(ctx, svg, textReader, button, box, shape, textNodes[0])
      : undefined;
  return { text: text.replace(/\s+/g, ' ').trim(), textNodes, icons, complete, iconTextHint };
}
