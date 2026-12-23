export interface ElementReadCache {
  readonly getRect: (el: Element) => DOMRect;
  readonly getStyle: (el: Element, pseudo?: '::before' | '::after') => CSSStyleDeclaration;
}

export function createElementReadCache(win: Window = window): ElementReadCache {
  const rectCache = new WeakMap<Element, DOMRect>();
  const styleCache = new WeakMap<Element, CSSStyleDeclaration>();
  const beforeCache = new WeakMap<Element, CSSStyleDeclaration>();
  const afterCache = new WeakMap<Element, CSSStyleDeclaration>();

  const getRect = (el: Element): DOMRect => {
    let r = rectCache.get(el);
    if (!r) {
      r = el.getBoundingClientRect();
      rectCache.set(el, r);
    }
    return r;
  };

  const getStyle = (el: Element, pseudo?: '::before' | '::after'): CSSStyleDeclaration => {
    const cache =
      pseudo === '::before' ? beforeCache : pseudo === '::after' ? afterCache : styleCache;
    let style = cache.get(el);
    if (!style) {
      style = win.getComputedStyle(el, pseudo);
      cache.set(el, style);
    }
    return style;
  };

  return { getRect, getStyle };
}
