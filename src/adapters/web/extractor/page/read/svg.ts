import { isTransparentBg, parseCssRgba } from '../../../page-shared/paint.js';
import type { ExtractorContext } from '../context.js';

export type SvgPaint = Pick<
  CSSStyleDeclaration,
  'color' | 'visibility' | 'opacity' | 'fill' | 'fillOpacity' | 'stroke' | 'strokeOpacity' | 'strokeWidth'
>;

export interface SvgRule {
  style: CSSStyleDeclaration;
  specificity: number | null;
}

export interface SvgInstance {
  projection: DOMMatrix | null;
  viewport: SVGSVGElement | null;
  host: SVGUseElement;
}

export interface SvgReader {
  readonly svgPaint: (
    el: SVGElement,
    style: CSSStyleDeclaration,
    inherited?: SvgPaint,
    inInstance?: boolean,
  ) => SvgPaint;
  readonly svgInk: (paint: SvgPaint) => { fill?: string; stroke?: string };
  readonly paintsGlyphs: (
    el: Element,
    style: CSSStyleDeclaration,
    clippedBackground: boolean,
    paint: SvgPaint,
  ) => boolean;
  readonly screenMatrix: (el: SVGGraphicsElement) => DOMMatrix | null;
  readonly useProjection: (
    use: SVGUseElement,
    target: SVGElement,
    outer?: SvgInstance,
  ) => DOMMatrix | null;
  readonly svgTextBoxes: WeakMap<SVGTextContentElement, DOMRect>;
}

function svgSpecificity(selector: string): number | null {
  if (
    selector.length > 256 ||
    !/^(?:\*|[\w-]+)?(?:[.#][\w-]+|\[[\w-]+(?:="[\w-]*")?\])*$/.test(selector)
  ) {
    return null;
  }
  const ids = selector.match(/#/g)?.length ?? 0;
  const classes = selector.match(/[.\[]/g)?.length ?? 0;
  return (ids * 256 + classes) * 256 + Number(/^[\w-]/.test(selector));
}

export function svgInk(paint: SvgPaint): { fill?: string; stroke?: string } {
  const visible = (value: string, opacity: string) => {
    const color = value === 'currentcolor' ? paint.color : value;
    return color !== 'none' && Number(opacity) > 0 && !isTransparentBg(color) ? color : undefined;
  };
  return {
    fill: visible(paint.fill, paint.fillOpacity),
    stroke:
      Number.parseFloat(paint.strokeWidth) > 0 ? visible(paint.stroke, paint.strokeOpacity) : undefined,
  };
}

export function paintsGlyphs(
  el: Element,
  style: CSSStyleDeclaration,
  clippedBackground: boolean,
  paint: SvgPaint,
): boolean {
  if (el instanceof SVGElement) {
    if (!(el instanceof SVGTextContentElement)) return false;
    const { fill, stroke } = svgInk(paint);
    return !!(fill || stroke);
  }
  return (
    clippedBackground ||
    parseCssRgba(style.webkitTextFillColor || style.color)?.[3] !== 0 ||
    (Number.parseFloat(style.webkitTextStrokeWidth) > 0 &&
      parseCssRgba(style.webkitTextStrokeColor)?.[3] !== 0) ||
    style.textShadow !== 'none'
  );
}

export function createSvgReader(ctx: ExtractorContext): SvgReader {
  const svgRuleCache = new WeakMap<SVGElement, SvgRule[]>();
  const svgMatrices = new WeakMap<SVGGraphicsElement, DOMMatrix | null>();
  const svgTextBoxes = new WeakMap<SVGTextContentElement, DOMRect>();

  const svgRules = (el: SVGElement): SvgRule[] => {
    const cached = svgRuleCache.get(el);
    if (cached) return cached;
    const matches: SvgRule[] = [];
    svgRuleCache.set(el, matches);
    const root = el.getRootNode();
    if (!(root instanceof Document || root instanceof ShadowRoot)) return matches;
    const sheets = root.styleSheets;
    let remaining = 128;
    for (let i = sheets.length - 1; i >= Math.max(0, sheets.length - 4) && remaining > 0; i--) {
      const sheet = sheets[i];
      if (sheet.disabled || (sheet.media.length && !matchMedia(sheet.media.mediaText).matches)) {
        continue;
      }
      try {
        if (sheet.href && new URL(sheet.href, document.baseURI).origin !== location.origin) {
          continue;
        }
        const rules = sheet.cssRules;
        for (let j = rules.length - 1; j >= 0 && remaining-- > 0; j--) {
          const rule = rules[j];
          if (!(rule instanceof CSSStyleRule)) continue;
          const s = rule.style;
          if (
            !(
              s.color ||
              s.fill ||
              s.stroke ||
              s.visibility ||
              s.opacity ||
              s.fillOpacity ||
              s.strokeOpacity ||
              s.strokeWidth
            )
          ) {
            continue;
          }
          const selector = rule.selectorText;
          if (el.matches(selector)) {
            matches.push({ style: s, specificity: svgSpecificity(selector) });
          }
        }
      } catch {
        // Cross-origin rules and namespaced selectors may be inaccessible.
      }
    }
    return matches;
  };

  const svgDeclaration = (el: SVGElement, key: keyof SvgPaint, attr: string): string => {
    const inline = el.style[key];
    if (el.style.getPropertyPriority(attr)) return inline;
    const rules = svgRules(el).filter((rule) => rule.style[key]);
    const important = rules.filter((rule) => rule.style.getPropertyPriority(attr));
    if (inline && !important.length) return inline;
    const candidates = important.length ? important : rules;
    if (!candidates.length) return el.getAttribute(attr) ?? '';
    const first = candidates[0].style[key];
    if (candidates.every((rule) => rule.style[key] === first)) return first;
    let best = -1;
    let value = first;
    for (const { style, specificity } of candidates) {
      if (specificity === null) return ctx.getStyle(el)[key];
      if (specificity > best) {
        best = specificity;
        value = style[key];
      }
    }
    return value;
  };

  const svgPaint = (
    el: SVGElement,
    style: CSSStyleDeclaration,
    inherited?: SvgPaint,
    inInstance = false,
  ): SvgPaint => {
    const parent = inInstance && el.parentElement ? ctx.getStyle(el.parentElement) : null;
    const value = (key: keyof SvgPaint, attr: string = key) => {
      const computed = style[key];
      const mayUseColor = (key === 'fill' || key === 'stroke') && computed === style.color;
      const mayInherit =
        inInstance && inherited && computed === parent?.[key] && computed !== inherited[key];
      if (!mayUseColor && !mayInherit) return computed;

      const declared =
        inInstance || el instanceof SVGUseElement
          ? svgDeclaration(el, key, attr)
          : el.style[key] || el.getAttribute(attr) || '';
      const variable = /^var\((--[\w-]+)\)$/.exec(declared);
      const specified = (variable ? style.getPropertyValue(variable[1]) : declared)
        .trim()
        .toLowerCase();
      if (mayUseColor && specified === 'currentcolor') return 'currentcolor';
      const inherits =
        specified === 'inherit' ||
        (key === 'color' && specified === 'currentcolor') ||
        (key !== 'opacity' && (!specified || specified === 'unset'));
      if (!inherits || !inherited) return computed;
      if (mayUseColor && inherited[key] === 'currentcolor') return 'currentcolor';
      return mayInherit ? inherited[key] : computed;
    };
    return {
      color: value('color'),
      opacity: value('opacity'),
      visibility: value('visibility'),
      fill: value('fill'),
      fillOpacity: value('fillOpacity', 'fill-opacity'),
      stroke: value('stroke'),
      strokeOpacity: value('strokeOpacity', 'stroke-opacity'),
      strokeWidth: value('strokeWidth', 'stroke-width'),
    };
  };

  const screenMatrix = (el: SVGGraphicsElement): DOMMatrix | null => {
    const cached = svgMatrices.get(el);
    if (cached !== undefined) return cached;
    const matrix = el.getScreenCTM();
    const result = matrix && DOMMatrix.fromMatrix(matrix);
    svgMatrices.set(el, result);
    return result;
  };

  const useProjection = (
    use: SVGUseElement,
    target: SVGElement,
    outer?: SvgInstance,
  ): DOMMatrix | null => {
    if (
      !(target.parentElement instanceof SVGGraphicsElement) ||
      (target.matches('symbol, svg') && target.hasAttribute('viewBox'))
    ) {
      return null;
    }
    const host = screenMatrix(use);
    const source = screenMatrix(target.parentElement);
    if (!host || !source || (outer && !outer.projection)) return null;
    const style = ctx.getStyle(use);
    const offset = (axis: 'x' | 'y') => {
      const length = style.getPropertyValue(axis);
      return length.endsWith('px') ? Number.parseFloat(length) : use[axis].animVal.value;
    };
    const matrix = outer?.projection ? outer.projection.multiply(host) : host;
    return matrix.translate(offset('x'), offset('y')).multiply(source.inverse());
  };

  return { svgPaint, svgInk, paintsGlyphs, screenMatrix, useProjection, svgTextBoxes };
}
