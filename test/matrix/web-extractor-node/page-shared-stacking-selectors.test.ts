import { describe, expect, it } from 'vitest';
import {
  buildSelector,
  buildStructuralPath,
  createPreIndexedSelectorPosition,
  escapeCssId,
  matchesPiercedSelector,
  normalizeDynamicId,
  safeMatches,
  selectorPosition,
} from '../../../src/adapters/web/page-shared/selectors.js';
import {
  comparePaintOrder,
  isInTopLayer,
} from '../../../src/adapters/web/page-shared/stacking.js';
import { MockDocument, withMockDom } from './_helpers.js';

describe('page-shared/stacking: CSS Appendix E stacking contexts, Top Layer, and paint order', () => {
  it('promotes :popover-open, :modal, and :fullscreen into Top Layer above any z-index', () => {
    const doc = new MockDocument();
    const cache = doc.makeCache();
    const highZ = doc.el('div', { style: { position: 'fixed', zIndex: '999999' } });
    const modal = doc.el('dialog', { pseudos: [':modal'] });
    const modalChild = doc.el('button', { text: 'Confirm' });
    modal.append(modalChild);
    const popover = doc.el('div', { pseudos: [':popover-open'] });
    const fs = doc.el('div', { pseudos: [':fullscreen'] });
    doc.body.append(highZ, modal, popover, fs);

    expect(isInTopLayer(highZ as unknown as Element)).toBe(false);
    expect(isInTopLayer(modal as unknown as Element)).toBe(true);
    expect(isInTopLayer(modalChild as unknown as Element)).toBe(true);
    expect(isInTopLayer(popover as unknown as Element)).toBe(true);
    expect(isInTopLayer(fs as unknown as Element)).toBe(true);

    // Top Layer beats arbitrary fixed z-index
    expect(comparePaintOrder(modalChild as unknown as Element, highZ as unknown as Element, cache.getStyle)).toBe(1);
    expect(comparePaintOrder(highZ as unknown as Element, popover as unknown as Element, cache.getStyle)).toBe(-1);
    // Two distinct Top Layer roots have indeterminate runtime open order => 0
    expect(comparePaintOrder(modal as unknown as Element, popover as unknown as Element, cache.getStyle)).toBe(0);
    // Same element always returns 0
    expect(comparePaintOrder(modalChild as unknown as Element, modalChild as unknown as Element, cache.getStyle)).toBe(0);
  });

  it('orders negative z-index (rank 1) < in-flow (rank 2) < positioned/SC (rank 4) < positive z-index (rank 5)', () => {
    const doc = new MockDocument();
    const cache = doc.makeCache();
    const negZ = doc.el('div', { style: { position: 'relative', zIndex: '-2' } });
    const negZLower = doc.el('div', { style: { position: 'relative', zIndex: '-5' } });
    const inFlowA = doc.el('div');
    const inFlowB = doc.el('div');
    const posAuto = doc.el('div', { style: { position: 'relative', zIndex: 'auto' } });
    const posZero = doc.el('div', { style: { position: 'relative', zIndex: '0' } });
    const posOne = doc.el('div', { style: { position: 'relative', zIndex: '1' } });
    const posTen = doc.el('div', { style: { position: 'relative', zIndex: '10' } });
    doc.body.append(posTen, posOne, posZero, posAuto, inFlowA, inFlowB, negZ, negZLower);

    expect(comparePaintOrder(negZ as unknown as Element, negZLower as unknown as Element, cache.getStyle)).toBeGreaterThan(0);
    expect(comparePaintOrder(inFlowA as unknown as Element, negZ as unknown as Element, cache.getStyle)).toBeGreaterThan(0);
    expect(comparePaintOrder(inFlowB as unknown as Element, inFlowA as unknown as Element, cache.getStyle)).toBeGreaterThan(0);
    expect(comparePaintOrder(posAuto as unknown as Element, inFlowB as unknown as Element, cache.getStyle)).toBeGreaterThan(0);
    expect(comparePaintOrder(posZero as unknown as Element, inFlowB as unknown as Element, cache.getStyle)).toBeGreaterThan(0);
    expect(comparePaintOrder(posZero as unknown as Element, posAuto as unknown as Element, cache.getStyle)).toBeLessThan(0);
    expect(comparePaintOrder(posOne as unknown as Element, posZero as unknown as Element, cache.getStyle)).toBeGreaterThan(0);
    expect(comparePaintOrder(posTen as unknown as Element, posOne as unknown as Element, cache.getStyle)).toBeGreaterThan(0);

    // Positioned z-index: 1 traps child z-index: 9999 below sibling z-index: 2
    const relSc = doc.el('div', { style: { position: 'relative', zIndex: '1' } });
    const relTrap = doc.el('div', { style: { position: 'relative', zIndex: '9999' } });
    relSc.append(relTrap);
    const sibZ2 = doc.el('div', { style: { position: 'relative', zIndex: '2' } });
    doc.body.append(relSc, sibZ2);
    expect(comparePaintOrder(relTrap as unknown as Element, sibZ2 as unknown as Element, cache.getStyle)).toBeLessThan(0);

    // Flex child with static position + z-index: 1 traps child z-index: 9999 below sibling flex child z-index: 2
    const flexTrapParent = doc.el('div', { style: { display: 'flex' } });
    const flexItem1 = doc.el('div', { style: { position: 'static', zIndex: '1' } });
    const flexDeep = doc.el('div', { style: { position: 'relative', zIndex: '9999' } });
    flexItem1.append(flexDeep);
    const flexItem2 = doc.el('div', { style: { position: 'static', zIndex: '2' } });
    flexTrapParent.append(flexItem1, flexItem2);
    doc.body.append(flexTrapParent);
    expect(comparePaintOrder(flexDeep as unknown as Element, flexItem2 as unknown as Element, cache.getStyle)).toBeLessThan(0);

    // Disconnected elements across separate documents return 0; element without .matches returns false for isInTopLayer
    const otherDoc = new MockDocument();
    const foreign = otherDoc.el('div');
    otherDoc.body.append(foreign);
    expect(comparePaintOrder(inFlowA as unknown as Element, foreign as unknown as Element, cache.getStyle)).toBe(0);
    expect(isInTopLayer({ nodeType: 1, parentElement: null, getRootNode: () => doc } as unknown as Element)).toBe(false);

    // 255-level nested chain reaches html (shares common ancestor with body sibling), whereas 256-level chain hits hop cap
    const buildDeepNode = (extraDivs: number) => {
      const d = new MockDocument();
      const sib = d.el('div', { style: { position: 'relative', zIndex: '5' } });
      let cur = d.body;
      for (let i = 0; i < extraDivs; i++) {
        const next = d.el('div');
        cur.append(next);
        cur = next;
      }
      const leaf = d.el('span');
      cur.append(leaf);
      d.body.append(sib);
      return { d, sib, leaf };
    };
    // 253 extra divs + leaf + body + html = 256 nodes (fits hops < 256 -> reaches html -> sib z=5 > leaf rank 2)
    const d253 = buildDeepNode(253);
    expect(comparePaintOrder(d253.sib as unknown as Element, d253.leaf as unknown as Element, d253.d.makeCache().getStyle)).toBeGreaterThan(0);
    // 254 extra divs + leaf + body = 256 nodes, html would be 257th (hops=256 fails < 256 -> no html root -> 0)
    const d254 = buildDeepNode(254);
    expect(comparePaintOrder(d254.sib as unknown as Element, d254.leaf as unknown as Element, d254.d.makeCache().getStyle)).toBe(0);

    // Identical-element short-circuit never invokes getStyle; in-flow descendant paints above its in-flow ancestor
    const throwingStyle = () => { throw new Error('must not query style'); };
    expect(comparePaintOrder(inFlowA as unknown as Element, inFlowA as unknown as Element, throwingStyle)).toBe(0);
    const parentFlow = doc.el('div');
    const childFlow = doc.el('span');
    parentFlow.append(childFlow);
    doc.body.append(parentFlow);
    const strictGetStyle = (node: Element) => {
      if (!node) throw new TypeError('out-of-bounds undefined node');
      return cache.getStyle(node);
    };
    expect(comparePaintOrder(childFlow as unknown as Element, parentFlow as unknown as Element, strictGetStyle)).toBe(1);
    expect(comparePaintOrder(inFlowB as unknown as Element, inFlowA as unknown as Element, strictGetStyle)).toBe(1);
  });

  it('traps descendant z-index inside parent stacking contexts created by CSS properties', () => {
    const triggers: Array<[string, Record<string, string>]> = [
      ['opacity', { opacity: '0.99' }],
      ['transform', { transform: 'translateZ(0)' }],
      ['translate', { translate: '10px 0' }],
      ['rotate', { rotate: '1deg' }],
      ['scale', { scale: '1.01' }],
      ['perspective', { perspective: '500px' }],
      ['filter', { filter: 'blur(0px)' }],
      ['backdropFilter', { backdropFilter: 'blur(4px)' }],
      ['clipPath', { clipPath: 'inset(0px)' }],
      ['maskImage', { maskImage: 'linear-gradient(#000, #000)' }],
      ['mask', { mask: 'url(#m)' }],
      ['mixBlendMode', { mixBlendMode: 'screen' }],
      ['isolation', { isolation: 'isolate' }],
      ['contain:layout', { contain: 'layout' }],
      ['contain:paint', { contain: 'paint' }],
      ['willChange:transform', { willChange: 'transform' }],
      ['position:fixed', { position: 'fixed' }],
      ['position:sticky', { position: 'sticky' }],
    ];

    for (const [label, style] of triggers) {
      const doc = new MockDocument();
      const cache = doc.makeCache();
      const scA = doc.el('div', { id: `sc-${label}`, style });
      const deepHigh = doc.el('div', { style: { position: 'relative', zIndex: '9999' } });
      scA.append(deepHigh);
      const laterSibling = doc.el('div', { style: { position: 'relative', zIndex: '1' } });
      doc.body.append(scA, laterSibling);

      // Because scA creates a stacking context (rank 4, z=0), deepHigh (z=9999 inside scA)
      // still paints BELOW laterSibling (rank 5, z=1)!
      expect(comparePaintOrder(deepHigh as unknown as Element, laterSibling as unknown as Element, cache.getStyle)).toBeLessThan(0);
    }
  });

  it('distinguishes flex/grid static z-index stacking contexts from block static z-index (ignored)', () => {
    const doc = new MockDocument();
    const cache = doc.makeCache();

    const flexParent = doc.el('div', { style: { display: 'flex' } });
    const flexZ1 = doc.el('div', { style: { position: 'static', zIndex: '1' } });
    const flexZ2 = doc.el('div', { style: { position: 'static', zIndex: '2' } });
    flexParent.append(flexZ2, flexZ1);

    const gridParent = doc.el('div', { style: { display: 'inline-grid' } });
    const gridNeg = doc.el('div', { style: { position: 'static', zIndex: '-1' } });
    const gridFlow = doc.el('div', { style: { position: 'static' } });
    gridParent.append(gridFlow, gridNeg);

    const blockParent = doc.el('div', { style: { display: 'block' } });
    const blockFirst = doc.el('div', { style: { position: 'static', zIndex: '99' } });
    const blockSecond = doc.el('div', { style: { position: 'static', zIndex: 'auto' } });
    blockParent.append(blockFirst, blockSecond);

    doc.body.append(flexParent, gridParent, blockParent);

    expect(comparePaintOrder(flexZ2 as unknown as Element, flexZ1 as unknown as Element, cache.getStyle)).toBeGreaterThan(0);
    expect(comparePaintOrder(gridFlow as unknown as Element, gridNeg as unknown as Element, cache.getStyle)).toBeGreaterThan(0);
    // In block layout, static + z-index is ignored -> DOM order wins (blockSecond paints above blockFirst)
    expect(comparePaintOrder(blockFirst as unknown as Element, blockSecond as unknown as Element, cache.getStyle)).toBeLessThan(0);
  });

  it('applies Appendix E Step 8 for positioned z-index:auto ancestors and resolves cross-shadow order', () => {
    const doc = new MockDocument();
    const cache = doc.makeCache();

    // Positioned z-index:auto wrapper does NOT trap descendant stacking contexts,
    // but paints its non-positioned child at rank 4 (above sibling in-flow block at rank 2).
    const posWrapper = doc.el('div', { style: { position: 'relative', zIndex: 'auto' } });
    const nonPosChild = doc.el('span');
    const escapedChild = doc.el('div', { style: { position: 'relative', zIndex: '5' } });
    posWrapper.append(nonPosChild, escapedChild);
    const laterInFlow = doc.el('div');
    const laterZ2 = doc.el('div', { style: { position: 'relative', zIndex: '2' } });
    doc.body.append(posWrapper, laterInFlow, laterZ2);

    expect(comparePaintOrder(nonPosChild as unknown as Element, laterInFlow as unknown as Element, cache.getStyle)).toBeGreaterThan(0);
    expect(comparePaintOrder(escapedChild as unknown as Element, laterZ2 as unknown as Element, cache.getStyle)).toBeGreaterThan(0);

    // Cross-shadow tree order fallback compares hosts in light DOM
    const hostA = doc.el('div');
    const hostB = doc.el('div');
    const shadowA = hostA.attachShadow();
    const shadowB = hostB.attachShadow();
    const leafA = doc.el('span');
    const leafB = doc.el('span');
    shadowA.append(leafA);
    shadowB.append(leafB);
    doc.body.append(hostA, hostB);

    expect(comparePaintOrder(leafA as unknown as Element, leafB as unknown as Element, cache.getStyle)).toBe(-1);
    expect(comparePaintOrder(leafB as unknown as Element, leafA as unknown as Element, cache.getStyle)).toBe(1);

    // Non-positioned siblings under the same positioned z-index:auto wrapper resolve to identical participant -> 0
    const nonPosChild2 = doc.el('span');
    posWrapper.append(nonPosChild2);
    expect(comparePaintOrder(nonPosChild as unknown as Element, nonPosChild2 as unknown as Element, cache.getStyle)).toBe(0);

    // documentElement itself creates a stacking context (rank 4 vs non-positioned body rank 2)
    expect(comparePaintOrder(doc.documentElement as unknown as Element, doc.body as unknown as Element, cache.getStyle)).toBeGreaterThan(0);

    // :fullscreen on root <html> (chain[0]) promotes every descendant into Top Layer
    const fsDoc = new MockDocument();
    fsDoc.documentElement.pseudos.add(':fullscreen');
    const fsLeaf = fsDoc.el('div');
    fsDoc.body.append(fsLeaf);
    expect(isInTopLayer(fsLeaf as unknown as Element)).toBe(true);

    // Nested stacking context where deeper positioned ancestor is skipped for closer SC
    const outerSc = doc.el('div', { style: { isolation: 'isolate' } });
    const midPos = doc.el('div', { style: { position: 'relative', zIndex: 'auto' } });
    const innerLeaf = doc.el('span');
    const innerZ1 = doc.el('div', { style: { position: 'relative', zIndex: '1' } });
    midPos.append(innerLeaf);
    outerSc.append(midPos, innerZ1);
    doc.body.append(outerSc);
    expect(comparePaintOrder(innerZ1 as unknown as Element, innerLeaf as unknown as Element, cache.getStyle)).toBeGreaterThan(0);
    // Exact ancestor-descendant comparison inside shadow host
    expect(comparePaintOrder(hostA as unknown as Element, leafA as unknown as Element, cache.getStyle)).toBe(0);
  });
});

describe('page-shared/selectors: CSS escaping, dynamic IDs, O(1) sibling index, and Shadow selectors', () => {
  it('escapes CSS IDs with and without window.CSS.escape and normalizes ephemeral framework IDs', () => {
    expect(escapeCssId('field:1.a', null)).toBe('field\\:1\\.a');
    const customWin = { CSS: { escape: (s: string) => `ESC_${s}` } } as unknown as Window;
    expect(escapeCssId('a:b', customWin)).toBe('ESC_a:b');

    expect(normalizeDynamicId(null)).toBeNull();
    expect(normalizeDynamicId('')).toBe('');
    expect(normalizeDynamicId('radix-:r1a2:-trigger')).toBe('radix-:r<id>:-trigger');
    expect(normalizeDynamicId('menu-a8f3k92z-item')).toBe('menu-<dyn-id>-item');
    // >=8 lowercase consonant-cluster (>=4 consecutive consonants) random token
    expect(normalizeDynamicId('panel-xkrstqmn')).toBe('panel-<dyn-id>');
    // Exactly 7 lowercase letters without digits stays preserved (length >= 8 knife-edge)
    expect(normalizeDynamicId('panel-xkrstqm')).toBe('panel-xkrstqm');
    // Normal readable English identifiers remain untouched
    expect(normalizeDynamicId('account-settings-dialog')).toBe('account-settings-dialog');
  });

  it('caches O(1) sibling indices across 420 siblings and invalidates cleanly when children change', () => {
    const doc = new MockDocument();
    const list = doc.el('ul');
    doc.body.append(list);
    const items = [];
    for (let i = 0; i < 420; i++) {
      const li = doc.el('li', { text: `row-${i}` });
      list.append(li);
      items.push(li);
    }
    expect(selectorPosition(items[0] as unknown as Element, list as unknown as ParentNode, '', 'li')).toBe('li:nth-of-type(1)');
    expect(selectorPosition(items[419] as unknown as Element, list as unknown as ParentNode, '', 'li')).toBe('li:nth-of-type(420)');

    // Appending a new sibling invalidates cache (count/lastChild changed)
    const extra = doc.el('li', { text: 'row-420' });
    list.append(extra);
    expect(selectorPosition(extra as unknown as Element, list as unknown as ParentNode, '', 'li')).toBe('li:nth-of-type(421)');

    // Unique tag has no :nth-of-type suffix; exact pair (2 same-tag siblings) gets :nth-of-type(1)/(2)
    const header = doc.el('header');
    const pairA = doc.el('article');
    const pairB = doc.el('article');
    list.append(header, pairA, pairB);
    expect(selectorPosition(header as unknown as Element, list as unknown as ParentNode, '', 'header')).toBe('header');
    expect(selectorPosition(pairA as unknown as Element, list as unknown as ParentNode, '', 'article')).toBe('article:nth-of-type(1)');
    expect(selectorPosition(pairB as unknown as Element, list as unknown as ParentNode, '', 'article')).toBe('article:nth-of-type(2)');
    // Empty parent children never indexes out-of-bounds
    const emptyParent = {
      children: new Proxy([] as unknown as HTMLCollection, {
        get(target, prop) {
          if (prop === 'length') return 0;
          if (prop === '0' || prop === '-1') throw new RangeError('out-of-bounds access');
          return Reflect.get(target, prop);
        },
      }),
    } as unknown as ParentNode;
    expect(selectorPosition(header as unknown as Element, emptyParent, '', 'header')).toBe('header');
  });

  it('builds pre-indexed selector positions without touching parent.children', () => {
    const doc = new MockDocument();
    const box = doc.el('div');
    const b1 = doc.el('button', { text: 'One' });
    const b2 = doc.el('button', { text: 'Two' });
    const span = doc.el('span', { text: 'Solo' });
    box.append(b1, b2, span);
    doc.body.append(box);

    const lookup = createPreIndexedSelectorPosition([b1, b2, span] as unknown as Element[]);
    expect(lookup(b1 as unknown as Element, box as unknown as Element, 'button')).toBe('button:nth-of-type(1)');
    expect(lookup(b2 as unknown as Element, box as unknown as Element, 'button')).toBe('button:nth-of-type(2)');
    expect(lookup(span as unknown as Element, box as unknown as Element, 'span')).toBe('span');
  });

  it('builds unique #id, [data-testid], structural depth-5, and pierced >>> shadow selectors', () => {
    const doc = new MockDocument();
    const uniqId = doc.el('button', { id: 'save-btn' });
    const dupA = doc.el('button', { id: 'dup' });
    const dupB = doc.el('button', { id: 'dup' });
    const testIdBtn = doc.el('button', { attrs: { 'data-testid': 'cta"quote\\1' } });
    const dupTidA = doc.el('button', { attrs: { 'data-testid': 'same-tid' } });
    const dupTidB = doc.el('button', { attrs: { 'data-testid': 'same-tid' } });

    // Deep chain of 7 levels tests depth < 5 cap in page-shared buildSelector
    let deep = doc.el('section');
    const rootDeep = deep;
    for (let i = 0; i < 6; i++) {
      const child = doc.el('div');
      deep.append(child);
      deep = child;
    }

    // Shadow DOM host -> shadow button
    const host = doc.el('div', { id: 'my-widget' });
    const sr = host.attachShadow();
    const shadowInner = doc.el('button', { attrs: { 'data-testid': 'inner-go' } });
    sr.append(shadowInner);

    doc.body.append(uniqId, dupA, dupB, testIdBtn, dupTidA, dupTidB, rootDeep, host);

    withMockDom(doc, () => {
      expect(buildSelector(uniqId as unknown as Element)).toBe('#save-btn');
      // Duplicate ID falls back to structural selector
      expect(buildSelector(dupB as unknown as Element)).toBe('button:nth-of-type(3)');
      expect(buildSelector(testIdBtn as unknown as Element)).toBe('[data-testid="cta\\"quote\\\\1"]');
      expect(buildSelector(dupTidB as unknown as Element)).toBe('button:nth-of-type(6)');
      // 7 levels deep capped at 5 segments
      const deepSel = buildSelector(deep as unknown as Element);
      expect(deepSel.split(' > ')).toHaveLength(5);
      // Shadow DOM piercing
      expect(buildSelector(shadowInner as unknown as Element)).toBe('#my-widget >>> [data-testid="inner-go"]');
      // Structural paths for light, documentElement, & shadow DOM
      expect(buildStructuralPath(doc.documentElement as unknown as Element)).toBe('');
      expect(buildStructuralPath(dupA as unknown as Element)).toBe('html > body:nth-child(1) > button:nth-child(2)');
      expect(buildStructuralPath(shadowInner as unknown as Element, sr as unknown as ShadowRoot)).toBe(':host > button:nth-child(1)');

      // Exact MAX_SHADOW_DEPTH (6) nested shadow roots includes all 7 segments (6 hops <= 6)
      let curHost = doc.el('div', { id: 'sh-0' });
      doc.body.append(curHost);
      for (let d = 1; d <= 6; d++) {
        const s = curHost.attachShadow();
        const next = doc.el('div', { id: `sh-${d}` });
        s.append(next);
        curHost = next;
      }
      expect(buildSelector(curHost as unknown as Element).split(' >>> ')).toHaveLength(7);
    });
  });

  it('evaluates safeMatches and matchesPiercedSelector across nested shadow roots', () => {
    const doc = new MockDocument();
    const outerHost = doc.el('section', { id: 'outer-host' });
    const sr1 = outerHost.attachShadow();
    const innerHost = doc.el('div', { className: 'inner-host' });
    sr1.append(innerHost);
    const sr2 = innerHost.attachShadow();
    const btn = doc.el('button', { attrs: { 'data-role': 'go' } });
    sr2.append(btn);
    doc.body.append(outerHost);

    // Empty selector guard short-circuits before calling el.matches('')
    const alwaysMatch = { matches: () => true } as unknown as Element;
    expect(safeMatches(alwaysMatch, '')).toBe(false);
    expect(safeMatches(btn as unknown as Element, 'button[data-role="go"]')).toBe(true);
    expect(safeMatches(btn as unknown as Element, 'button[data-role="stop"]')).toBe(false);
    // Throwing .matches is swallowed safely
    const throwingEl = { matches: () => { throw new SyntaxError('bad'); } } as unknown as Element;
    expect(safeMatches(throwingEl, '[[invalid')).toBe(false);

    expect(matchesPiercedSelector(btn as unknown as Element, 'button[data-role="go"]')).toBe(true);
    expect(matchesPiercedSelector(btn as unknown as Element, '#outer-host >>> .inner-host >>> button[data-role="go"]')).toBe(true);
    expect(matchesPiercedSelector(btn as unknown as Element, '#outer-host >>> .inner-host >>> button[data-role="wrong"]')).toBe(false);
    expect(matchesPiercedSelector(btn as unknown as Element, '#outer-host >>> .inner-host >>> ')).toBe(false);
    expect(matchesPiercedSelector(btn as unknown as Element, '#wrong-host >>> .inner-host >>> button[data-role="go"]')).toBe(false);
    expect(matchesPiercedSelector(outerHost as unknown as Element, 'body >>> #outer-host')).toBe(false);
  });
});
