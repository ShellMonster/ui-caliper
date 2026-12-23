import { MAX_SHADOW_DEPTH } from './composed.js';

export function getPiercedStackAt(x: number, y: number, doc: Document = document): Element[] {
  const raw = doc.elementsFromPoint(x, y);
  const seen = new Set<Element>();
  const out: Element[] = [];
  const pushWithShadow = (el: Element, depth: number) => {
    if (
      el.shadowRoot &&
      typeof el.shadowRoot.elementsFromPoint === 'function' &&
      depth < MAX_SHADOW_DEPTH
    ) {
      const innerHits = el.shadowRoot.elementsFromPoint(x, y);
      for (const inner of innerHits) {
        if (inner !== el) pushWithShadow(inner, depth + 1);
      }
    }
    if (!seen.has(el)) {
      seen.add(el);
      out.push(el);
    }
  };
  for (const el of raw) {
    pushWithShadow(el, 0);
  }
  return out;
}

export function createHitStackCache(vw: number, vh: number, doc: Document = document) {
  const cache = new Map<string, Element[]>();
  return (x: number, y: number): Element[] => {
    const cx = Math.max(0, Math.min(vw - 1, Math.round(x)));
    const cy = Math.max(0, Math.min(vh - 1, Math.round(y)));
    const key = `${cx},${cy}`;
    let hits = cache.get(key);
    if (!hits) {
      hits = getPiercedStackAt(cx, cy, doc);
      cache.set(key, hits);
    }
    return hits;
  };
}
