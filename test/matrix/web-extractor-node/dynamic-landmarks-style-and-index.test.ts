import { describe, expect, it } from 'vitest';
import { collectDynamic } from '../../../src/adapters/web/extractor/page/dynamic/index.js';
import { collectLandmarksInBrowser } from '../../../src/adapters/web/extractor/page/dynamic/landmarks.js';
import { collectStyleFactsInBrowser } from '../../../src/adapters/web/extractor/page/dynamic/style.js';
import { makeRect, makeStyle, MockDocument, withMockDom } from './_helpers.js';

function makeStyleDecl(props: Record<string, string>, importantKeys: readonly string[] = []): CSSStyleDeclaration {
  const imp = new Set(importantKeys);
  return {
    getPropertyValue: (k: string) => props[k] ?? '',
    getPropertyPriority: (k: string) => (imp.has(k) ? 'important' : ''),
  } as unknown as CSSStyleDeclaration;
}

describe('dynamic/landmarks: base-layer landmark capture, overlay exclusion, scrollbar width, and fallback', () => {
  it('captures semantic landmarks, skips open dialogs/popovers/hidden elements, and computes scrollbar width', () => {
    const doc = new MockDocument({ vw: 1280, vh: 800 });
    doc.documentElement.clientWidth = 1265; // 15px scrollbar gutter
    doc.documentElement.styleObj = makeStyle({ direction: 'rtl', overflowY: 'scroll', 'scrollbar-gutter': 'stable' });
    doc.body.styleObj = makeStyle({ overflowY: 'visible' });
    doc.defaultView.scrollX = 12;
    doc.defaultView.scrollY = 48;

    const header = doc.el('header', { id: 'top-hdr', rect: makeRect(0, 0, 1265, 64), style: { position: 'sticky' } });
    const main = doc.el('main', { id: 'app-main', rect: makeRect(0, 64, 1265, 700) });
    const hiddenAside = doc.el('aside', { id: 'hid-aside', rect: makeRect(0, 64, 240, 700), style: { display: 'none' } });
    const tinyFooter = doc.el('footer', { id: 'tiny-foot', rect: makeRect(0, 764, 12, 12) });

    // Landmark inside open dialog MUST be excluded!
    const openDlg = doc.el('dialog', { attrs: { open: '' }, rect: makeRect(300, 100, 400, 300) });
    const dlgNav = doc.el('nav', { id: 'dlg-nav', rect: makeRect(310, 110, 380, 40) });
    openDlg.append(dlgNav);

    // Landmark inside :popover-open MUST be excluded!
    const pop = doc.el('div', { pseudos: [':popover-open'], rect: makeRect(100, 100, 200, 200) });
    const popAside = doc.el('aside', { id: 'pop-aside', rect: makeRect(100, 100, 200, 200) });
    pop.append(popAside);

    doc.body.append(header, main, hiddenAside, tinyFooter, openDlg, pop);

    withMockDom(doc, () => {
      const snap = collectLandmarksInBrowser(doc as unknown as Document);
      expect(snap.truncated).toBe(false);
      expect(snap.innerWidth).toBe(1280);
      expect(snap.clientWidth).toBe(1265);
      expect(snap.scrollbarWidthPx).toBe(15);
      expect(snap.scrollX).toBe(12);
      expect(snap.scrollY).toBe(48);
      expect(snap.direction).toBe('rtl');
      expect(snap.rootScrollbarGutter).toBe('stable');
      expect(snap.landmarks.map((l) => [l.selector, l.role, l.position])).toEqual([
        ['#top-hdr', 'banner', 'sticky'],
        ['#app-main', 'main', 'static'],
      ]);

      // maxLandmarks = 1 truncates cleanly
      const capped = collectLandmarksInBrowser(doc as unknown as Document, { maxLandmarks: 1 });
      expect(capped.truncated).toBe(true);
      expect(capped.landmarks).toHaveLength(1);
    });
  });

  it('falls back to direct visible children of body when fewer than 2 semantic landmarks exist', () => {
    const doc = new MockDocument({ vw: 1280, vh: 800 });
    const divA = doc.el('div', { id: 'sec-a', rect: makeRect(0, 0, 1280, 200) });
    const divB = doc.el('div', { id: 'sec-b', rect: makeRect(0, 200, 1280, 400) });
    doc.body.append(divA, divB);

    withMockDom(doc, () => {
      const snap = collectLandmarksInBrowser(doc as unknown as Document);
      expect(snap.landmarks.map((l) => [l.selector, l.role])).toEqual([
        ['#sec-a', 'region'],
        ['#sec-b', 'region'],
      ]);
    });
  });
});

describe('dynamic/style: CSS Cascade Level 5 (@layer, !important, inline, specificity) and ancestor chain deduplication', () => {
  it('resolves CSS Cascade Level 5 layers, sublayers, !important reversal, specificity, var(), and deduplicates ancestors', () => {
    const doc = new MockDocument({ vw: 1280, vh: 800, url: 'https://app.example.test/grid' });
    const wrapper = doc.el('section', { id: 'grid-shell', rect: makeRect(0, 0, 1200, 600) });
    const card = doc.el('article', {
      id: 'hero-grid',
      className: 'grid-box primary',
      attrs: { style: 'height: 240px; min-width: 120px !important' },
      rect: makeRect(20, 20, 600, 240),
      style: {
        display: 'grid',
        '--cols': 'repeat(3, 1fr)',
        gridTemplateColumns: '200px 200px 200px',
      },
    });
    const img = doc.el('img', { id: 'hero-img', rect: makeRect(20, 20, 300, 150) });
    img.naturalWidth = 600;
    img.naturalHeight = 300;
    wrapper.append(card, img);
    doc.body.append(wrapper);

    // Build CSS Cascade Level 5 stylesheet:
    // @layer base, theme;
    // @layer base { #hero-grid { width: 999px; grid-template-columns: 1fr !important; } }
    // @layer theme { .grid-box { width: 600px; grid-template-columns: 2fr !important; } }
    // Unlayered: :where(#hero-grid) { width: 500px; } -> unlayered beats @layer theme for normal width!
    // Unlayered normal grid-template-columns vs !important in earlier @layer base -> earlier @layer !important WINS!
    // Wait: let's also test var(--cols) resolution on grid-template-columns!
    const layerStmt = { nameList: ['base', 'theme'] };
    const baseLayerBlock = {
      name: 'base',
      cssRules: [
        { type: 1, selectorText: '#hero-grid', style: makeStyleDecl({ width: '999px', 'grid-template-columns': 'var(--cols, 1fr)' }, ['grid-template-columns']) },
      ],
    };
    const themeLayerBlock = {
      name: 'theme',
      cssRules: [
        { type: 1, selectorText: '.grid-box', style: makeStyleDecl({ width: '600px', 'grid-template-columns': '2fr' }, ['grid-template-columns']) },
      ],
    };
    const unlayeredRule = {
      type: 1,
      selectorText: ':where(#hero-grid)',
      style: makeStyleDecl({ width: '500px', 'min-width': '90px' }),
    };
    // Conditional @container rule MUST be skipped (never fabricate attribution!)
    const containerRule = {
      name: 'card',
      containerQuery: '(min-width: 100px)',
      cssRules: [{ type: 1, selectorText: '#hero-grid', style: makeStyleDecl({ width: '111px' }) }],
    };

    doc.styleSheets = [
      {
        href: 'https://app.example.test/app.css',
        disabled: false,
        cssRules: [layerStmt, baseLayerBlock, themeLayerBlock, unlayeredRule, containerRule],
      },
      // Cross-origin sheet MUST be ignored
      {
        href: 'https://cdn.other.test/bad.css',
        disabled: false,
        cssRules: [{ type: 1, selectorText: '#hero-grid', style: makeStyleDecl({ width: '1px' }, ['width']) }],
      },
    ] as unknown as ArrayLike<CSSStyleSheet>;

    withMockDom(doc, () => {
      const facts = collectStyleFactsInBrowser(doc as unknown as Document, {
        targetSelectors: ['#hero-grid', '#hero-img'],
        maxAncestors: 5,
      });

      expect(facts.truncated).toBe(false);
      expect(facts.targets).toHaveLength(2);
      // Shared ancestor #grid-shell is deduplicated across both targets
      const shellNodes = facts.nodes.filter((n) => n.selector === '#grid-shell');
      expect(shellNodes).toHaveLength(1);

      const gridNode = facts.nodes.find((n) => n.selector === '#hero-grid')!;
      // Unlayered :where(#hero-grid) normal width (500px) beats @layer theme (600px) and @layer base #id (999px)!
      expect(gridNode.authoredWidth).toBe('500px');
      // Inline normal height wins
      expect(gridNode.authoredHeight).toBe('240px');
      // Inline !important min-width wins
      expect(gridNode.authoredMinWidth).toBe('120px');
      // Earlier @layer base !important beats later @layer theme !important AND resolves var(--cols) -> 'repeat(3, 1fr)'!
      expect(gridNode.authoredGridTemplateColumns).toBe('repeat(3, 1fr)');

      const imgNode = facts.nodes.find((n) => n.selector === '#hero-img')!;
      expect(imgNode.naturalWidth).toBe(600);
      expect(imgNode.naturalHeight).toBe(300);
    });
  });

  it('orchestrates collectDynamic toggles and returns safe zeroed defaults when document is absent', () => {
    // Without global document, collectDynamic returns clean zeroed structures without throwing
    const noDoc = collectDynamic({ includeStyles: true, includeLandmarks: true, includeMediaQueries: true });
    expect(noDoc.styles?.nodes).toEqual([]);
    expect(noDoc.landmarks?.landmarks).toEqual([]);
    expect(noDoc.mediaQueries?.criticalWidths).toEqual([]);

    const doc = new MockDocument({ vw: 1280, vh: 800 });
    const main = doc.el('main', { id: 'm1', rect: makeRect(0, 0, 1280, 760) });
    const btn = doc.el('button', { id: 'b1', text: 'Go', rect: makeRect(20, 20, 100, 36) });
    main.append(btn);
    doc.body.append(main);
    doc.styleSheets = [
      { href: null, disabled: false, cssRules: [{ type: 4, conditionText: '(min-width: 768px)', cssRules: [] }] },
    ] as unknown as ArrayLike<CSSStyleSheet>;

    withMockDom(doc, () => {
      const full = collectDynamic({ targetSelectors: ['#b1'] });
      expect(full.styles?.targets).toHaveLength(1);
      expect(full.landmarks?.landmarks.some((l) => l.selector === '#m1')).toBe(true);
      expect(full.mediaQueries?.criticalWidths).toEqual([768, 767]);

      const onlyMedia = collectDynamic({ includeStyles: false, includeLandmarks: false, includeMediaQueries: true });
      expect(onlyMedia.styles).toBeUndefined();
      expect(onlyMedia.landmarks).toBeUndefined();
      expect(onlyMedia.mediaQueries?.criticalWidths).toEqual([768, 767]);
    });
  });
});
