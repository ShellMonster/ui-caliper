import { describe, expect, it } from 'vitest';
import {
  clippingParent,
  computeOverflowClipBounds,
  establishesFixedContainingBlock,
  intersectsViewport,
  inTopLayer,
  parseOverflowClipMargin,
  resolveVisibleSurface,
} from '../../../src/adapters/web/page-shared/clip.js';
import {
  getComposedClosest,
  getComposedParent,
  getComposedParentElement,
  getDeepActiveElement,
  isComposedDescendantOrSame,
  isHtmlElementInRealm,
  isShadowRootInRealm,
} from '../../../src/adapters/web/page-shared/composed.js';
import {
  extractSanitizedImageStem,
  fnv1a32Hex,
  fnv1a64Hex,
  formatTruncatedLabelText,
  sanitizeFrameUrlForHash,
} from '../../../src/adapters/web/page-shared/hash.js';
import { createHitStackCache, getPiercedStackAt } from '../../../src/adapters/web/page-shared/hit.js';
import { getRealmWindow, round2, toBoxRect } from '../../../src/adapters/web/page-shared/realm.js';
import { createElementReadCache } from '../../../src/adapters/web/page-shared/rect-style.js';
import {
  getEffectiveOpacity,
  isAncestorCollapsedOrHidden,
  isClipPathCollapsed,
  isDisabledControl,
  isDisabledOrInert,
  isInertOrAriaHidden,
  isSameOriginStylesheet,
  isTransformScaleCollapsed,
  isVisibleBox,
  parseFilterOpacity,
} from '../../../src/adapters/web/page-shared/state.js';
import { resolveVisualTriggerRect } from '../../../src/adapters/web/page-shared/trigger-shell.js';
import { makeRect, makeStyle, MockDocument, withMockDom } from './_helpers.js';

describe('page-shared/clip: containing blocks, overflow clip bounds, and popup shell resolution', () => {
  it('identifies fixed containing blocks, overflow-clip-margin, and viewport intersection', () => {
    expect(establishesFixedContainingBlock(makeStyle())).toBe(false);
    expect(establishesFixedContainingBlock(makeStyle({ contain: 'size' }))).toBe(false);
    expect(establishesFixedContainingBlock(makeStyle({ transform: 'translateX(1px)' }))).toBe(true);
    expect(establishesFixedContainingBlock(makeStyle({ translate: '2px' }))).toBe(true);
    expect(establishesFixedContainingBlock(makeStyle({ rotate: '45deg' }))).toBe(true);
    expect(establishesFixedContainingBlock(makeStyle({ scale: '0.9' }))).toBe(true);
    expect(establishesFixedContainingBlock(makeStyle({ perspective: '800px' }))).toBe(true);
    expect(establishesFixedContainingBlock(makeStyle({ filter: 'contrast(1.1)' }))).toBe(true);
    expect(establishesFixedContainingBlock(makeStyle({ backdropFilter: 'blur(8px)' }))).toBe(true);
    expect(establishesFixedContainingBlock(makeStyle({ contain: 'paint' }))).toBe(true);
    expect(establishesFixedContainingBlock(makeStyle({ willChange: 'filter' }))).toBe(true);

    expect(parseOverflowClipMargin(undefined)).toEqual({ box: 'padding-box', lengthPx: 0 });
    expect(parseOverflowClipMargin('border-box 12.5px')).toEqual({ box: 'border-box', lengthPx: 12.5 });
    expect(parseOverflowClipMargin('content-box 4px')).toEqual({ box: 'content-box', lengthPx: 4 });
    expect(parseOverflowClipMargin('padding-box 0px')).toEqual({ box: 'padding-box', lengthPx: 0 });

    expect(intersectsViewport(10, 10, 50, 50, 1280, 800)).toBe(true);
    expect(intersectsViewport(-20, 10, 0, 50, 1280, 800)).toBe(false);
    expect(intersectsViewport(1280, 10, 1320, 50, 1280, 800)).toBe(false);
  });

  it('computes scaled overflow clip bounds for border-box, padding-box, content-box, and clip margin', () => {
    const doc = new MockDocument();
    const box = doc.el('div', {
      rect: makeRect(100, 50, 400, 200),
      style: {
        overflowX: 'clip',
        overflowY: 'clip',
        overflowClipMargin: 'content-box 6px',
        paddingLeft: '10px',
        paddingRight: '10px',
        paddingTop: '5px',
        paddingBottom: '5px',
      },
    });
    // Simulate 2x CSS scale: offsetWidth=200 -> rect.width=400, clientLeft=2, clientWidth=196
    box.offsetWidth = 200;
    box.offsetHeight = 100;
    box.clientLeft = 2;
    box.clientTop = 2;
    box.clientWidth = 196;
    box.clientHeight = 96;

    const b = computeOverflowClipBounds(box as unknown as HTMLElement, box.styleObj, box.rect, false);
    expect(b.clipsX).toBe(true);
    expect(b.clipsY).toBe(true);
    // padBaseLeft = 100 + 2*2 = 104, + padL 10*2 = 124, - margin 6*2 = 112
    expect(b.clipLeft).toBe(112);
    // padBaseRight = 104 + 196*2 = 496, - padR 10*2 = 476, + margin 6*2 = 488
    expect(b.clipRight).toBe(488);
    expect(b.clipTop).toBe(52);
    expect(b.clipBottom).toBe(248);

    // SVG viewport uses raw DOMRect expanded by margin
    const svgB = computeOverflowClipBounds(box as unknown as HTMLElement, box.styleObj, box.rect, true);
    expect(svgB.clipLeft).toBe(94);
    expect(svgB.clipRight).toBe(506);
  });

  it('climbs clippingParent accurately for static, absolute, fixed, and Top Layer nodes', () => {
    const doc = new MockDocument();
    const cache = doc.makeCache();
    const fixedCb = doc.el('div', { style: { transform: 'scale(1)' } });
    const posAnc = doc.el('div', { style: { position: 'relative' } });
    const staticMid = doc.el('div');
    const fixedChild = doc.el('div', { style: { position: 'fixed' } });
    const absChild = doc.el('div', { style: { position: 'absolute' } });
    const flowChild = doc.el('div', { style: { position: 'static' } });
    const modalChild = doc.el('dialog', { pseudos: [':modal'], style: { position: 'fixed' } });
    doc.body.append(fixedCb);
    fixedCb.append(posAnc);
    posAnc.append(staticMid);
    staticMid.append(fixedChild, absChild, flowChild, modalChild);

    expect(inTopLayer(modalChild as unknown as Element)).toBe(true);
    expect(clippingParent(modalChild as unknown as HTMLElement, cache.getStyle)).toBeNull();
    expect(clippingParent(fixedChild as unknown as HTMLElement, cache.getStyle)).toBe(fixedCb);
    expect(clippingParent(absChild as unknown as HTMLElement, cache.getStyle)).toBe(posAnc);
    expect(clippingParent(flowChild as unknown as HTMLElement, cache.getStyle)).toBe(staticMid);
  });

  it('climbs popup shell in resolveVisibleSurface while stopping at landmarks and clipping to ancestors', () => {
    const doc = new MockDocument({ vw: 1280, vh: 800 });
    const clipParent = doc.el('div', {
      rect: makeRect(0, 0, 500, 300),
      style: { position: 'relative', overflowX: 'hidden', overflowY: 'hidden' },
    });
    const popupShell = doc.el('div', {
      rect: makeRect(400, 50, 180, 160),
      style: { position: 'absolute', backgroundColor: 'rgb(255, 255, 255)', boxShadow: '0 4px 12px rgba(0,0,0,0.2)' },
    });
    const innerList = doc.el('div', {
      rect: makeRect(400, 50, 180, 160),
      style: { backgroundColor: 'rgba(0, 0, 0, 0)' },
    });
    popupShell.append(innerList);
    clipParent.append(popupShell);

    // Offscreen popup returns null when requireViewportIntersection=true
    const offscreen = doc.el('div', { rect: makeRect(1400, 50, 120, 100), style: { position: 'fixed' } });
    doc.body.append(clipParent, offscreen);

    withMockDom(doc, () => {
      const res = resolveVisibleSurface(innerList as unknown as HTMLElement, true, {
        requireViewportIntersection: true,
        vw: 1280,
        vh: 800,
      });
      expect(res).not.toBeNull();
      expect(res!.surfaceEl).toBe(popupShell);
      // Clipped on right from 580 -> 500 by clipParent
      expect(res!.rect.right).toBe(500);
      expect(res!.rect.width).toBe(100);

      expect(
        resolveVisibleSurface(offscreen as unknown as HTMLElement, false, {
          requireViewportIntersection: true,
          vw: 1280,
          vh: 800,
        }),
      ).toBeNull();
    });
  });
});

describe('page-shared/state: opacity, collapse, inert, fieldset disabled, and same-origin sheets', () => {
  it('computes effective opacity through filter:opacity() and ancestor chain', () => {
    expect(parseFilterOpacity(null)).toBe(1);
    expect(parseFilterOpacity('none')).toBe(1);
    expect(parseFilterOpacity('blur(4px)')).toBe(1);
    expect(parseFilterOpacity('opacity(50%) blur(2px) opacity(0.5)')).toBeCloseTo(0.25, 6);

    const doc = new MockDocument();
    const cache = doc.makeCache();
    const outer = doc.el('div', { style: { opacity: '0.5' } });
    const inner = doc.el('div', { style: { filter: 'opacity(40%)' } });
    const hidden = doc.el('div', { style: { visibility: 'hidden' } });
    outer.append(inner, hidden);
    doc.body.append(outer);

    expect(getEffectiveOpacity(inner as unknown as Element, cache.getStyle)).toBeCloseTo(0.2, 6);
    expect(getEffectiveOpacity(hidden as unknown as Element, cache.getStyle)).toBe(0);
  });

  it('detects collapsed clip/clip-path and scale(0) transforms with exact thresholds', () => {
    // Legacy clip applies ONLY to absolute/fixed
    expect(isClipPathCollapsed(makeStyle({ position: 'static', clip: 'rect(0px, 0px, 0px, 0px)' }))).toBe(false);
    expect(isClipPathCollapsed(makeStyle({ position: 'absolute', clip: 'rect(0px, 0px, 0px, 0px)' }))).toBe(true);
    expect(isClipPathCollapsed(makeStyle({ position: 'fixed', clip: 'rect(0px, 20px, 20px, 0px)' }))).toBe(false);

    // inset(...) >= 99.5% sum collapses
    expect(isClipPathCollapsed(makeStyle({ clipPath: 'inset(50%)' }))).toBe(true);
    expect(isClipPathCollapsed(makeStyle({ clipPath: 'inset(0 0 99.5% 0)' }))).toBe(true);
    expect(isClipPathCollapsed(makeStyle({ clipPath: 'inset(0 0 99.4% 0)' }))).toBe(false);
    expect(isClipPathCollapsed(makeStyle({ clipPath: 'circle(0px)' }))).toBe(true);
    expect(isClipPathCollapsed(makeStyle({ clipPath: 'ellipse(0% 50%)' }))).toBe(true);
    expect(isClipPathCollapsed(makeStyle({ clipPath: 'polygon(0 0, 0 10px, 0 20px)' }))).toBe(true);
    expect(isClipPathCollapsed(makeStyle({ clipPath: 'polygon(0 0, 10px 0, 5px 10px)' }))).toBe(false);

    expect(isTransformScaleCollapsed(makeStyle({ transform: 'matrix(0.04, 0, 0, 1, 0, 0)' }))).toBe(true);
    expect(isTransformScaleCollapsed(makeStyle({ transform: 'matrix(0.06, 0, 0, 1, 0, 0)' }))).toBe(false);
    expect(isTransformScaleCollapsed(makeStyle({ transform: 'matrix3d(1,0,0,0, 0,0.01,0,0, 0,0,1,0, 0,0,0,1)' }))).toBe(true);
    expect(isTransformScaleCollapsed(makeStyle({ transform: 'matrix3d(1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1)' }))).toBe(false);

    const doc = new MockDocument();
    const cache = doc.makeCache();
    const wrap = doc.el('div', { style: { opacity: '0.04' } });
    const leaf = doc.el('span');
    wrap.append(leaf);
    doc.body.append(wrap);
    expect(isAncestorCollapsedOrHidden(leaf as unknown as Element, cache.getStyle)).toBe(true);
  });

  it('respects HTML <fieldset disabled> first-<legend> exception and Shadow inert/aria-hidden', () => {
    const doc = new MockDocument();
    const fs = doc.el('fieldset', { attrs: { disabled: '' } });
    const firstLegend = doc.el('legend');
    const inFirstLegend = doc.el('input');
    firstLegend.append(inFirstLegend);
    const secondLegend = doc.el('legend');
    const inSecondLegend = doc.el('input');
    secondLegend.append(inSecondLegend);
    const bodyInput = doc.el('input');
    fs.append(firstLegend, secondLegend, bodyInput);

    // Shadow DOM inside inert host
    const inertHost = doc.el('div', { attrs: { inert: '' } });
    const sr = inertHost.attachShadow();
    const shadowBtn = doc.el('button', { text: 'Blocked' });
    sr.append(shadowBtn);

    const ariaDisParent = doc.el('div', { attrs: { 'aria-disabled': 'true' } });
    const childBtn = doc.el('button', { text: 'Dim' });
    ariaDisParent.append(childBtn);

    doc.body.append(fs, inertHost, ariaDisParent);

    expect(isDisabledControl(inFirstLegend as unknown as Element)).toBe(false);
    expect(isDisabledOrInert(inFirstLegend as unknown as Element)).toBe(false);
    expect(isDisabledControl(inSecondLegend as unknown as Element)).toBe(true);
    expect(isDisabledControl(bodyInput as unknown as Element)).toBe(true);
    expect(isDisabledControl(childBtn as unknown as Element)).toBe(true);
    expect(isInertOrAriaHidden(shadowBtn as unknown as Element)).toBe(true);
    expect(isDisabledOrInert(shadowBtn as unknown as Element)).toBe(true);

    expect(isVisibleBox(makeRect(0, 0, 2, 2), makeStyle(), 1)).toBe(true);
    expect(isVisibleBox(makeRect(0, 0, 1, 2), makeStyle(), 1)).toBe(false);
    expect(isVisibleBox(makeRect(0, 0, 20, 20), makeStyle({ opacity: '0.04' }))).toBe(false);
  });

  it('validates same-origin stylesheets and rejects cross-origin or opaque-origin sheets', () => {
    const doc = new MockDocument({ url: 'https://app.example.test/page' });
    expect(isSameOriginStylesheet({ href: null } as unknown as CSSStyleSheet, doc as unknown as Document)).toBe(true);
    expect(isSameOriginStylesheet({ href: 'https://app.example.test/app.css' } as unknown as CSSStyleSheet, doc as unknown as Document)).toBe(true);
    expect(isSameOriginStylesheet({ href: '/static/main.css' } as unknown as CSSStyleSheet, doc as unknown as Document)).toBe(true);
    expect(isSameOriginStylesheet({ href: 'https://cdn.other.test/lib.css' } as unknown as CSSStyleSheet, doc as unknown as Document)).toBe(false);

    const opaqueDoc = { baseURI: 'about:blank', location: { href: 'about:blank', origin: 'null' } } as unknown as Document;
    expect(isSameOriginStylesheet({ href: 'https://app.example.test/a.css' } as unknown as CSSStyleSheet, opaqueDoc)).toBe(false);
  });
});

describe('page-shared/trigger-shell, composed, hash, hit, realm, and rect-style', () => {
  it('climbs visual trigger shells for borderless inputs and stops at landmarks or wide buttons', () => {
    const doc = new MockDocument({ vw: 1280, vh: 800 });
    const shell = doc.el('div', {
      rect: makeRect(20, 20, 240, 40),
      style: { borderTopWidth: '1px', borderTopStyle: 'solid', borderBottomWidth: '1px', borderBottomStyle: 'solid', borderLeftWidth: '1px', borderLeftStyle: 'solid', borderRightWidth: '1px', borderRightStyle: 'solid' },
    });
    const innerInput = doc.el('input', { rect: makeRect(30, 26, 180, 28) });
    shell.append(innerInput);

    // Landmark stop: <nav> with border must NOT be climbed into
    const nav = doc.el('nav', {
      rect: makeRect(20, 80, 240, 44),
      style: { borderTopWidth: '1px', borderTopStyle: 'solid', borderBottomWidth: '1px', borderBottomStyle: 'solid' },
    });
    const navInput = doc.el('input', { rect: makeRect(30, 88, 180, 28) });
    nav.append(navInput);

    // Multi-input range shell (2 borderless inputs on same row)
    const rangeShell = doc.el('div', {
      rect: makeRect(20, 140, 280, 38),
      style: { backgroundColor: 'rgb(245, 245, 245)' },
    });
    const startInp = doc.el('input', { rect: makeRect(28, 146, 110, 26) });
    const endInp = doc.el('input', { rect: makeRect(158, 146, 110, 26) });
    rangeShell.append(startInp, endInp);

    doc.body.append(shell, nav, rangeShell);

    withMockDom(doc, () => {
      expect(resolveVisualTriggerRect(innerInput as unknown as HTMLElement, 1280)).toEqual(shell.rect);
      expect(resolveVisualTriggerRect(navInput as unknown as HTMLElement, 1280)).toEqual(navInput.rect);
      expect(resolveVisualTriggerRect(startInp as unknown as HTMLElement, 1280)).toEqual(rangeShell.rect);
    });
  });

  it('traverses composed Shadow DOM parents, slots, deep activeElement, and hit-stack cache', () => {
    const doc = new MockDocument();
    const host = doc.el('div', { id: 'host-el' });
    const sr = host.attachShadow();
    const slot = doc.el('slot');
    const slotted = doc.el('button', { text: 'Slotted' });
    slotted.assignedSlot = slot;
    sr.append(slot);
    host.append(slotted);
    doc.body.append(host);
    doc.activeElement = host;
    sr.activeElement = slot;

    expect(isShadowRootInRealm(sr as unknown as Node)).toBe(true);
    expect(isHtmlElementInRealm(host as unknown as Node)).toBe(true);
    expect(getComposedParent(slotted as unknown as Element)).toBe(slot);
    expect(getComposedParentElement(slot as unknown as Element)).toBe(host);
    expect(getComposedClosest(slotted as unknown as Element, '#host-el')).toBe(host);
    expect(isComposedDescendantOrSame(host as unknown as Element, slotted as unknown as Element)).toBe(true);
    expect(getDeepActiveElement(doc as unknown as Document)).toBe(slot);

    let hitCalls = 0;
    doc.hitMap = () => { hitCalls++; return [host as unknown as Element]; };
    sr.hitMap = () => [slot as unknown as Element];
    const cache = createHitStackCache(1280, 800, doc as unknown as Document);
    expect(getPiercedStackAt(10, 10, doc as unknown as Document)).toEqual([slot, host]);
    const first = cache(-5, 900); // clamped to (0, 799)
    const second = cache(-2, 950); // same clamped cell -> cached!
    expect(first).toEqual([slot, host]);
    expect(second).toBe(first);
    expect(hitCalls).toBe(2); // 1 direct + 1 cached
  });

  it('computes deterministic hashes, sanitizes frame URLs/image stems, and caches element reads', () => {
    expect(fnv1a32Hex('hello')).toMatch(/^[0-9a-f]{8}$/);
    expect(fnv1a32Hex('你好世界')).toBe(fnv1a32Hex('你好世界'));
    expect(fnv1a64Hex('alpha-1')).toMatch(/^[0-9a-f]{16}$/);
    expect(fnv1a64Hex('alpha-1')).not.toBe(fnv1a64Hex('alpha-2'));

    expect(sanitizeFrameUrlForHash('https://user:pass@Example.COM/a/b?token=xyz#/route?secret=1')).toBe(
      'https://example.com/a/b#/route',
    );
    expect(sanitizeFrameUrlForHash('https://example.com/page#section-2')).toBe('https://example.com/page');
    expect(sanitizeFrameUrlForHash('   ')).toBe('');

    expect(formatTruncatedLabelText('short', 10)).toBe('short');
    const hashed = formatTruncatedLabelText('abcdefghijkl', 5, true);
    expect(hashed).toMatch(/^abcde…#[0-9a-f]{8}$/);
    expect(formatTruncatedLabelText('abcdefghijkl', 5, false)).toBe('abcde…#trunc');
    expect(formatTruncatedLabelText('x'.repeat(2049), 5, true)).toBe('xxxxx…#trunc');

    expect(extractSanitizedImageStem('https://cdn.test/img/Hero Banner@2x.png?v=1')).toBe('Hero-Banner-2x');
    expect(extractSanitizedImageStem('data:image/png;base64,abc')).toBe('');
    expect(extractSanitizedImageStem('blob:https://example.com/123')).toBe('');

    const doc = new MockDocument();
    const el = doc.el('div', { rect: makeRect(1.236, 2.344, 10.126, 20.555) });
    el.pseudoStyles['::before'] = makeStyle({ content: '"*"' });
    el.pseudoStyles['::after'] = makeStyle({ content: '"!"' });
    expect(round2(1.236)).toBe(1.24);
    expect(toBoxRect(el.rect)).toEqual({
      left: 1.24, top: 2.34, right: 11.36, bottom: 22.9, width: 10.13, height: 20.56, midX: 6.3, midY: 12.62,
    });
    expect(getRealmWindow(el as unknown as Node)).toBe(doc.defaultView);

    let rectReads = 0;
    const origRect = el.getBoundingClientRect.bind(el);
    el.getBoundingClientRect = () => { rectReads++; return origRect(); };
    const readCache = createElementReadCache(doc.defaultView as unknown as Window);
    expect(readCache.getRect(el as unknown as Element)).toEqual(el.rect);
    expect(readCache.getRect(el as unknown as Element)).toEqual(el.rect);
    expect(rectReads).toBe(1);
    expect(readCache.getStyle(el as unknown as Element, '::before').content).toBe('"*"');
    expect(readCache.getStyle(el as unknown as Element, '::after').content).toBe('"!"');
  });
});
