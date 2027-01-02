import type { ElementReadCache } from '../../../src/adapters/web/page-shared/rect-style.js';

export function makeRect(left: number, top: number, width: number, height: number): DOMRect {
  return { x: left, y: top, left, top, width, height, right: left + width, bottom: top + height, toJSON() { return this; } } as DOMRect;
}
const DEFAULT_STYLE: Record<string, string> = {
  display: 'block', visibility: 'visible', opacity: '1', position: 'static', zIndex: 'auto', overflow: 'visible', overflowX: 'visible', overflowY: 'visible',
  color: 'rgb(17, 24, 39)', backgroundColor: 'rgba(0, 0, 0, 0)', backgroundImage: 'none', backgroundClip: 'border-box', boxShadow: 'none', borderRadius: '0px',
  borderImageSource: 'none', fontSize: '14px', fontWeight: '400', lineHeight: '20px', direction: 'ltr', writingMode: 'horizontal-tb', textAlign: 'start',
  justifyContent: 'normal', flexDirection: 'row', transform: 'none', translate: 'none', rotate: 'none', scale: 'none', perspective: 'none', filter: 'none',
  backdropFilter: 'none', clip: 'auto', clipPath: 'none', maskImage: 'none', mask: 'none', mixBlendMode: 'normal', isolation: 'auto', contain: 'none',
  willChange: 'auto', cursor: 'auto', pointerEvents: 'auto', textOverflow: 'clip', whiteSpace: 'normal', textIndent: '0px', textShadow: 'none', content: 'none',
  outlineStyle: 'none', outlineWidth: '0px', outlineColor: 'rgb(0, 0, 0)', objectFit: 'fill', left: 'auto', right: 'auto', top: 'auto', bottom: 'auto', width: 'auto', height: 'auto',
};
const SIDES = ['Top', 'Right', 'Bottom', 'Left'] as const;
const CORNERS = ['TopLeft', 'TopRight', 'BottomLeft', 'BottomRight'] as const;
for (const s of SIDES) {
  DEFAULT_STYLE[`border${s}Width`] = DEFAULT_STYLE[`padding${s}`] = DEFAULT_STYLE[`margin${s}`] = '0px';
  DEFAULT_STYLE[`border${s}Style`] = 'none'; DEFAULT_STYLE[`border${s}Color`] = 'rgb(0, 0, 0)';
}
for (const c of CORNERS) DEFAULT_STYLE[`border${c}Radius`] = '0px';
export function makeStyle(overrides: Record<string, string> = {}): CSSStyleDeclaration {
  const m: Record<string, unknown> = { ...DEFAULT_STYLE, ...overrides };
  if (overrides.borderRadius && !overrides.borderTopLeftRadius) for (const c of CORNERS) m[`border${c}Radius`] = overrides.borderRadius;
  if (overrides.overflow && !overrides.overflowX) m.overflowX = overrides.overflow;
  if (overrides.overflow && !overrides.overflowY) m.overflowY = overrides.overflow;
  m.getPropertyValue = (prop: string): string => {
    const v = m[prop] ?? m[prop.replace(/-([a-z])/g, (_, ch: string) => ch.toUpperCase())];
    return typeof v === 'string' ? v : '';
  };
  return m as unknown as CSSStyleDeclaration;
}
export class MockText {
  readonly nodeType = 3; nodeValue: string; parentNode: MockElement | MockShadowRoot | null = null;
  clientRects?: DOMRect[]; charRects?: (offset: number) => DOMRect;
  constructor(text: string, opts?: { clientRects?: DOMRect[]; charRects?: (offset: number) => DOMRect }) { this.nodeValue = text; this.clientRects = opts?.clientRects; this.charRects = opts?.charRects; }
  get textContent(): string { return this.nodeValue; }
  get parentElement(): MockElement | null { return this.parentNode instanceof MockElement ? this.parentNode : null; }
  get nextSibling(): MockNode | null { return siblingOf(this, 1); }
  get previousSibling(): MockNode | null { return siblingOf(this, -1); }
}
export class MockComment {
  readonly nodeType = 8; nodeValue: string; parentNode: MockElement | MockShadowRoot | null = null;
  constructor(text: string) { this.nodeValue = text; }
  get nextSibling(): MockNode | null { return siblingOf(this, 1); }
  get previousSibling(): MockNode | null { return siblingOf(this, -1); }
}
export type MockNode = MockElement | MockText | MockComment;
function siblingOf(node: MockNode, delta: -1 | 1): MockNode | null { const l = node.parentNode?.childNodes; const i = l ? l.indexOf(node) : -1; return i >= 0 ? (l![i + delta] ?? null) : null; }
function matchSimple(el: MockElement, sel: string): boolean {
  let rest = sel.trim();
  if (!rest || rest === '*') return true;
  for (const fn of [':not(', ':where(', ':is('] as const) {
    while (rest.includes(fn)) {
      const s = rest.indexOf(fn); let d = 0, e = -1;
      for (let i = s + fn.length; i < rest.length; i++) { if (rest[i] === '(') d++; else if (rest[i] === ')' && d-- === 0) { e = i; break; } }
      if (e < 0) break;
      const hit = rest.slice(s + fn.length, e).split(',').some((p) => matchSimple(el, p));
      if (fn === ':not(' ? hit : !hit) return false;
      rest = `${rest.slice(0, s)}${rest.slice(e + 1)}`.trim();
    }
  }
  const attrRe = /\[\s*([a-zA-Z0-9_-]+)(?:\s*=\s*(?:"((?:\\.|[^"])*)"|'((?:\\.|[^'])*)'|([^\]]+)))?\s*\]/g;
  let m: RegExpExecArray | null;
  while ((m = attrRe.exec(rest)) !== null) {
    const rawV = m[2] ?? m[3] ?? m[4];
    const v = rawV === undefined ? undefined : rawV.replace(/\\(.)/g, '$1');
    if (v === undefined ? !el.hasAttribute(m[1]) : el.getAttribute(m[1]) !== v) return false;
  }
  rest = rest.replace(attrRe, '');
  for (const pm of rest.matchAll(/:([a-zA-Z0-9_-]+)/g)) {
    const p = pm[1].toLowerCase();
    if (p === 'first-child' ? (!el.parentElement || el.parentElement.firstElementChild !== el) : p === 'disabled' ? !el.hasAttribute('disabled') : !el.pseudos.has(`:${p}`)) return false;
  }
  rest = rest.replace(/:[a-zA-Z0-9_-]+/g, '');
  for (const idM of rest.matchAll(/#([^\s.#]+)/g)) if (el.id !== idM[1].replace(/\\(.)/g, '$1')) return false;
  rest = rest.replace(/#[^\s.#]+/g, '');
  const cls = el.className ? el.className.split(/\s+/) : [];
  for (const cm of rest.matchAll(/\.([a-zA-Z0-9_-]+)/g)) if (!cls.includes(cm[1])) return false;
  rest = rest.replace(/\.[a-zA-Z0-9_-]+/g, '').trim();
  return !rest || el.tagName.toLowerCase() === rest.toLowerCase();
}
export function matchesSelector(el: MockElement, selector: string): boolean {
  for (const branch of selector.split(',')) {
    const parts = branch.trim().split(/\s*>\s*/); let ok = true, cur: MockElement | null = el;
    for (let i = parts.length - 1; i >= 0 && ok; i--) {
      const toks = parts[i].trim().match(/(?:\[[^\]]*\]|[^\s])+/g) ?? [];
      if (!cur || !matchSimple(cur, toks[toks.length - 1])) { ok = false; break; }
      for (let ti = toks.length - 2; ti >= 0; ti--) {
        let anc: MockElement | null = cur.parentElement;
        while (anc && !matchSimple(anc, toks[ti])) anc = anc.parentElement;
        if (!anc) { ok = false; break; }
        cur = anc;
      }
      if (i > 0) cur = cur.parentElement;
    }
    if (ok) return true;
  }
  return false;
}
function queryDesc(roots: readonly MockElement[], sel: string, out: MockElement[] = []): MockElement[] {
  for (const r of roots) { if (matchesSelector(r, sel)) out.push(r); queryDesc(r.children, sel, out); }
  return out;
}
export class MockShadowRoot {
  readonly nodeType = 11; readonly host: MockElement; readonly childNodes: MockNode[] = [];
  activeElement: MockElement | null = null; hitMap?: (x: number, y: number) => Element[];
  constructor(host: MockElement) { this.host = host; }
  get ownerDocument(): MockDocument | null { return this.host.ownerDocument; }
  get children(): MockElement[] { return this.childNodes.filter((n): n is MockElement => n instanceof MockElement); }
  append(...nodes: MockNode[]): this { for (const n of nodes) { n.parentNode = this; this.childNodes.push(n); } return this; }
  querySelector(sel: string): MockElement | null { return this.querySelectorAll(sel)[0] ?? null; }
  querySelectorAll(sel: string): MockElement[] { return queryDesc(this.children, sel); }
  getElementById(id: string): MockElement | null { return queryDesc(this.children, '*').find((e) => e.id === id) ?? null; }
  elementsFromPoint(x: number, y: number): Element[] { return this.hitMap ? this.hitMap(x, y) : []; }
}
export class MockElement {
  readonly nodeType = 1; readonly tagName: string; readonly localName: string;
  namespaceURI = 'http://www.w3.org/1999/xhtml'; ownerDocument: MockDocument | null = null;
  parentNode: MockElement | MockShadowRoot | null = null; readonly childNodes: MockNode[] = [];
  readonly attrs = new Map<string, string>(); readonly pseudos = new Set<string>();
  styleObj: CSSStyleDeclaration; pseudoStyles: Partial<Record<'::before' | '::after', CSSStyleDeclaration>> = {};
  rect: DOMRect; offsetWidth: number; offsetHeight: number; clientWidth: number; clientHeight: number;
  clientLeft = 0; clientTop = 0; scrollWidth: number; scrollHeight: number; scrollLeft = 0; scrollTop = 0;
  hidden = false; value = ''; isContentEditable = false; assignedSlot: MockElement | null = null;
  shadowRoot: MockShadowRoot | null = null; complete = true; naturalWidth = 0; naturalHeight = 0; currentSrc = '';
  contentDocument: MockDocument | null = null; contentWindow: MockWindow | null = null;
  constructor(tag: string, opts: {
    id?: string; className?: string; attrs?: Record<string, string>; style?: Record<string, string>;
    rect?: DOMRect; text?: string; pseudos?: string[]; doc?: MockDocument;
  } = {}) {
    this.tagName = tag.toUpperCase(); this.localName = tag.toLowerCase(); this.ownerDocument = opts.doc ?? null;
    if (opts.id) this.attrs.set('id', opts.id);
    if (opts.className) this.attrs.set('class', opts.className);
    if (opts.attrs) for (const [k, v] of Object.entries(opts.attrs)) this.attrs.set(k, v);
    if (opts.pseudos) for (const p of opts.pseudos) this.pseudos.add(p);
    this.styleObj = makeStyle(opts.style); this.rect = opts.rect ?? makeRect(0, 0, 100, 32);
    this.offsetWidth = this.clientWidth = this.scrollWidth = this.rect.width;
    this.offsetHeight = this.clientHeight = this.scrollHeight = this.rect.height;
    if (opts.text !== undefined) this.append(new MockText(opts.text));
  }
  get id(): string { return this.attrs.get('id') ?? ''; }
  get className(): string { return this.attrs.get('class') ?? ''; }
  get parentElement(): MockElement | null { return this.parentNode instanceof MockElement ? this.parentNode : null; }
  get children(): MockElement[] { return this.childNodes.filter((n): n is MockElement => n instanceof MockElement); }
  get childElementCount(): number { return this.children.length; }
  get firstChild(): MockNode | null { return this.childNodes[0] ?? null; }
  get lastChild(): MockNode | null { return this.childNodes[this.childNodes.length - 1] ?? null; }
  get firstElementChild(): MockElement | null { return this.children[0] ?? null; }
  get lastElementChild(): MockElement | null { const c = this.children; return c[c.length - 1] ?? null; }
  get nextSibling(): MockNode | null { return siblingOf(this, 1); }
  get previousSibling(): MockNode | null { return siblingOf(this, -1); }
  get nextElementSibling(): MockElement | null { const c = this.parentNode?.children; return c ? (c[c.indexOf(this) + 1] ?? null) : null; }
  get previousElementSibling(): MockElement | null { const c = this.parentNode?.children; const i = c ? c.indexOf(this) : -1; return i > 0 ? (c![i - 1] ?? null) : null; }
  get textContent(): string { return this.childNodes.map((n) => (n instanceof MockComment ? '' : n.textContent)).join(''); }
  get tHead(): { rows: MockElement[] } | null { const th = this.children.find((c) => c.tagName === 'THEAD'); return th ? { rows: th.children.filter((c) => c.tagName === 'TR') } : null; }
  get tBodies(): Array<{ rows: MockElement[] }> { return this.children.filter((c) => c.tagName === 'TBODY').map((tb) => ({ rows: tb.children.filter((c) => c.tagName === 'TR') })); }
  append(...nodes: MockNode[]): this { for (const n of nodes) { n.parentNode = this; if (n instanceof MockElement && this.ownerDocument && !n.ownerDocument) setDoc(n, this.ownerDocument); this.childNodes.push(n); } return this; }
  attachShadow(): MockShadowRoot { this.shadowRoot = new MockShadowRoot(this); return this.shadowRoot; }
  getAttribute(n: string): string | null { return this.attrs.get(n) ?? null; }
  hasAttribute(n: string): boolean { return this.attrs.has(n); }
  setAttribute(n: string, v: string): void { this.attrs.set(n, v); }
  getBoundingClientRect(): DOMRect { return this.rect; }
  matches(sel: string): boolean { return matchesSelector(this, sel); }
  closest(sel: string): MockElement | null { let cur: MockElement | null = this; while (cur) { if (cur.matches(sel)) return cur; cur = cur.parentElement; } return null; }
  contains(node: Node | null): boolean { let cur: unknown = node; while (cur) { if (cur === this) return true; cur = (cur as MockNode).parentNode; } return false; }
  getRootNode(): Node { let cur: MockElement | MockShadowRoot = this; while (cur instanceof MockElement && cur.parentNode) cur = cur.parentNode; return (cur instanceof MockShadowRoot ? cur : (this.ownerDocument ?? cur)) as unknown as Node; }
  querySelector(sel: string): MockElement | null { return this.querySelectorAll(sel)[0] ?? null; }
  querySelectorAll(sel: string): MockElement[] { return queryDesc(this.children, sel); }
  compareDocumentPosition(other: Element): number { const o = preOrder(this.getRootNode()); const a = o.indexOf(this), b = o.indexOf(other as unknown as MockElement); return a < 0 || b < 0 || a === b ? 0 : a < b ? 4 : 2; }
}
function setDoc(el: MockElement, doc: MockDocument): void { el.ownerDocument = doc; for (const c of el.children) setDoc(c, doc); }
function preOrder(root: unknown, out: MockElement[] = []): MockElement[] {
  const kids = root instanceof MockDocument ? [root.documentElement] : root instanceof MockShadowRoot ? root.children : root instanceof MockElement ? [root] : [];
  const walk = (el: MockElement) => { out.push(el); for (const c of el.children) walk(c); };
  for (const k of kids) walk(k); return out;
}
export interface MockWindow {
  innerWidth: number; innerHeight: number; scrollX: number; scrollY: number;
  location: { href: string; origin: string }; CSS: { escape: (s: string) => string };
  HTMLElement: typeof MockElement; getComputedStyle: (el: Element, pseudo?: '::before' | '::after') => CSSStyleDeclaration;
}
export class MockDocument {
  readonly nodeType = 9; readonly documentElement: MockElement; readonly body: MockElement;
  readonly defaultView: MockWindow; readonly location: { href: string; origin: string };
  baseURI: string; activeElement: MockElement | null = null;
  styleSheets: ArrayLike<CSSStyleSheet> = []; hitMap?: (x: number, y: number) => Element[]; createCanvasOverride?: () => unknown;
  constructor(opts: { vw?: number; vh?: number; url?: string } = {}) {
    const vw = opts.vw ?? 1280, vh = opts.vh ?? 800, url = opts.url ?? 'https://app.example.test/dashboard';
    this.location = { href: url, origin: new URL(url).origin }; this.baseURI = url;
    this.defaultView = {
      innerWidth: vw, innerHeight: vh, scrollX: 0, scrollY: 0, location: this.location,
      CSS: { escape: (s: string) => s.replace(/([^\w-])/g, '\\$1') }, HTMLElement: MockElement,
      getComputedStyle: (el, p) => { const m = el as unknown as MockElement; return (p && m.pseudoStyles?.[p]) || m.styleObj || makeStyle(); },
    };
    this.documentElement = new MockElement('html', { doc: this, rect: makeRect(0, 0, vw, vh) });
    this.body = new MockElement('body', { doc: this, rect: makeRect(0, 0, vw, vh) });
    this.documentElement.append(this.body);
  }
  el(tag: string, opts?: ConstructorParameters<typeof MockElement>[1]): MockElement { return new MockElement(tag, { ...opts, doc: this }); }
  createElement(tag: string): unknown { return tag.toLowerCase() === 'canvas' && this.createCanvasOverride ? this.createCanvasOverride() : this.el(tag); }
  querySelector(sel: string): MockElement | null { return this.querySelectorAll(sel)[0] ?? null; }
  querySelectorAll(sel: string): MockElement[] { return queryDesc([this.documentElement], sel); }
  getElementById(id: string): MockElement | null { return queryDesc([this.documentElement], '*').find((e) => e.id === id) ?? null; }
  elementsFromPoint(x: number, y: number): Element[] { return this.hitMap ? this.hitMap(x, y) : []; }
  createTreeWalker(root: Node, whatToShow = 1, filter?: { acceptNode: (n: Node) => number }) {
    const nodes: MockNode[] = [];
    const visit = (n: MockElement | MockShadowRoot) => {
      for (const c of n.childNodes) {
        const show = (c.nodeType === 1 && (whatToShow & 1)) || (c.nodeType === 3 && (whatToShow & 4));
        const v = show && filter ? filter.acceptNode(c as unknown as Node) : 1;
        if (v === 2) continue; if (show && v === 1) nodes.push(c); if (c instanceof MockElement) visit(c);
      }
    };
    visit(root as unknown as MockElement | MockShadowRoot); let idx = -1;
    return {
      nextNode: () => (++idx < nodes.length ? (nodes[idx] as unknown as Node) : null),
      nextSibling: () => { const ni = nodes[idx]?.nextSibling ? nodes.indexOf(nodes[idx].nextSibling!, idx + 1) : -1; return ni >= 0 ? (nodes[(idx = ni)] as unknown as Node) : null; },
      parentNode: () => (nodes[idx]?.parentNode as unknown as Node) ?? null,
    };
  }
  createRange() {
    let target: MockNode | null = null, startOff = 0, endOff = 0;
    const getClientRects = (): DOMRect[] => {
      if (target instanceof MockText) { const t = target; if (t.clientRects) return t.clientRects; if (t.charRects && endOff > startOff) return Array.from({ length: endOff - startOff }, (_, k) => t.charRects!(startOff + k)); return t.parentElement ? [t.parentElement.rect] : []; }
      return target instanceof MockElement ? [target.rect] : [];
    };
    return {
      selectNodeContents(n: Node) { target = n as unknown as MockNode; startOff = 0; endOff = (target instanceof MockComment ? '' : target.textContent).length; },
      setStart(n: Node, off: number) { target = n as unknown as MockNode; startOff = off; },
      setEnd(_n: Node, off: number) { endOff = off; },
      getClientRects,
      getBoundingClientRect: () => (target instanceof MockText && target.charRects ? target.charRects(startOff) : (getClientRects()[0] ?? makeRect(0, 0, 0, 0))),
    };
  }
  makeCache(): ElementReadCache { return { getRect: (e) => (e as unknown as MockElement).getBoundingClientRect(), getStyle: (e, p) => this.defaultView.getComputedStyle(e, p) }; }
}
export function withMockDom<T>(doc: MockDocument, fn: () => T): T {
  const g = globalThis as Record<string, unknown>;
  const keys = ['window', 'document', 'HTMLElement', 'Element', 'Text', 'Node', 'NodeFilter', 'SVGElement', 'SVGSVGElement', 'SVGForeignObjectElement', 'SVGGeometryElement', 'SVGTextContentElement', 'SVGUseElement', 'SVGSymbolElement', 'CSS'] as const;
  const prev = new Map<string, unknown>(keys.map((k) => [k, g[k]]));
  class FakeSvg {}
  class FakeNode { static ELEMENT_NODE = 1; static TEXT_NODE = 3; static COMMENT_NODE = 8; static DOCUMENT_FRAGMENT_NODE = 11; }
  Object.assign(g, { window: doc.defaultView, document: doc, HTMLElement: MockElement, Element: MockElement, Text: MockText, Node: FakeNode, NodeFilter: { SHOW_ELEMENT: 1, SHOW_TEXT: 4, FILTER_ACCEPT: 1, FILTER_REJECT: 2, FILTER_SKIP: 3 }, SVGElement: FakeSvg, SVGSVGElement: FakeSvg, SVGForeignObjectElement: FakeSvg, SVGGeometryElement: FakeSvg, SVGTextContentElement: FakeSvg, SVGUseElement: FakeSvg, SVGSymbolElement: FakeSvg, CSS: doc.defaultView.CSS });
  try { return fn(); } finally { for (const k of keys) { if (prev.get(k) === undefined) delete g[k]; else g[k] = prev.get(k); } }
}
