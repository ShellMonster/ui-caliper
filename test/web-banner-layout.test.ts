import { chromium, type Browser } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { extractVisualAtomsInBrowser, type DomExtractOptions } from '../src/adapters/web/dom-extractor.js';
import { analyzeAtomsAndOptical } from '../src/core/pipeline.js';

const desktop = { width: 1440, height: 900 };
const mobile = { width: 390, height: 844 };

const layout = `<!doctype html>
  <style>
    * { box-sizing: border-box }
    body, h2 { margin: 0 }
    #notice { background: #eee; height: 325px; padding: 20px 15px 5px; border-bottom: 10px solid transparent }
    .inner { max-width: 960px; margin: auto; height: 100% }
    button { height: 38px; width: 150px }
    header { background: #164474; margin-top: -1px; border-top: 1px solid #164474 }
    nav { display: flex; justify-content: flex-end }
    nav button { background: transparent; border: 0; color: white; width: 80px; height: 61px }
    @media (max-width: 600px) {
      #notice { height: 464px; padding-bottom: 0; border-bottom-width: 5px }
    }
  </style>
  <div id="notice" role="region" aria-label="Preferences">
    <div class="inner">
      <h2 id="title">Preferences</h2>
      <p>Choose how we remember your settings.</p>
      <button id="accept">Accept</button>
      <button id="decline">Decline</button>
      <a href="/details">Details</a>
    </div>
  </div>
  <a href="#content" style="position:absolute;width:1px;height:1px;overflow:hidden">Skip navigation</a>
  <header>
    <nav class="inner"><button id="menu">Menu</button><button id="search">Search</button></nav>
  </header>
  <main id="content"><h2 id="outside">News</h2></main>`;

describe('page-wide notices and independent cards', () => {
  let browser: Browser;
  beforeAll(async () => { browser = await chromium.launch(); });
  afterAll(async () => { await browser.close(); });

  async function analyze(html: string, viewport = desktop, options: DomExtractOptions = {}) {
    const page = await browser.newPage({ viewport });
    try {
      await page.setContent(html);
      const result = await page.evaluate(extractVisualAtomsInBrowser, options);
      return { atoms: result.atoms, findings: analyzeAtomsAndOptical(result).findings };
    } finally {
      await page.close();
    }
  }

  it.each([desktop, mobile])('keeps notice contents without treating the header seam as a card gap at $width', async (viewport) => {
    const { atoms, findings } = await analyze(layout, viewport);
    const selectors = atoms.map(a => a.selector);
    expect(selectors).toEqual(expect.arrayContaining(['#title', '#accept', '#decline', '#menu', '#search', '#outside']));
    expect(selectors).not.toContain('#notice');
    expect(atoms.find(a => a.selector === '#title')!.regionId)
      .not.toBe(atoms.find(a => a.selector === '#outside')!.regionId);
    expect(findings.filter(f => f.rule === 'block-gap-collapsed' || f.rule === 'card-padding-vertical-asymmetry'))
      .toEqual([]);
  });

  it.each([
    '#notice { border-radius: 8px }',
    '#notice { border: 1px solid black }',
    '#notice { box-shadow: 0 2px 6px #555 }',
    '#notice { margin: 0 24px }',
    'header { margin-top: 16px }',
  ])('retains card classification with %s', async css => {
    const { atoms } = await analyze(layout + `<style>${css}</style>`);
    expect(atoms).toContainEqual(expect.objectContaining({ selector: '#notice', kind: 'card' }));
  });

  it('keeps a full-width content region followed by a local header inside an article', async () => {
    const nested = layout.replace('<div id="notice"', '<article><div id="notice"')
      .replace('</header>', '</header></article>');
    const { atoms } = await analyze(nested);
    expect(atoms).toContainEqual(expect.objectContaining({ selector: '#notice', kind: 'card' }));
  });

  it('honors explicit card selectors and still detects zero gaps to navigation controls', async () => {
    const { findings } = await analyze(layout, desktop, { cardSelectors: ['#notice'] });
    expect(findings.filter(f => f.rule === 'block-gap-collapsed' && f.anchor.selector === '#notice')
      .map(f => f.subject.selector)).toEqual(expect.arrayContaining(['#menu', '#search']));
  });

  it('reports touching rounded cards and asymmetric padding in a bordered card', async () => {
    const { findings } = await analyze(`<!doctype html>
      <style>
        body { margin: 0 }
        article { background: white; border: 1px solid; border-radius: 8px; padding: 20px 16px 5px }
        p { margin: 0; line-height: 40px }
      </style>
      <main>
        <article id="first"><p>First card</p></article>
        <article id="second"><p>Second card</p></article>
      </main>`);
    expect(findings.some(f => f.rule === 'block-gap-collapsed' &&
      f.anchor.selector === '#first' && f.subject.selector === '#second')).toBe(true);
    expect(findings.some(f => f.rule === 'card-padding-vertical-asymmetry' &&
      f.subject.selector === '#first' && f.deltaPx === 15)).toBe(true);
  });

  it('keeps persistent alert controls and detects real occlusion at the seam', async () => {
    const { atoms, findings } = await analyze(layout + `
      <div role="alert" id="error" style="position:fixed;top:325px;left:0;right:0;background:#fee;z-index:10">
        Could not save <button id="retry">Retry</button>
      </div>`);
    expect(atoms.some(a => a.selector === '#retry')).toBe(true);
    expect(findings.some(f => f.rule === 'element-overlap' &&
      f.anchor.selector === '#error' && f.subject.selector === '#menu')).toBe(true);
  });
});
