import { chromium, type Browser, type Page } from 'playwright';
import { afterAll, assert, beforeAll, describe, expect, it } from 'vitest';
import {
  analyzeAtomsAndOptical, analyzePillOpticalAlignment, decodePng, extractVisualAtomsInBrowser,
  type BoxRect,
} from '../src/index.js';
import {
  contrast, desktop, mobile, neighbor, overflow, pagination, products, search, wordsDown, type Edges,
} from './fixtures/real-sites/cases.js';
import { paint } from './fixtures/real-sites/paint.js';

function expectBounds(rect: BoxRect, edges: Edges, tolerance = 0.02) {
  const actual = [rect.left, rect.top, rect.right, rect.bottom];
  edges.forEach((value, i) => expect(Math.abs(actual[i] - value), `edge ${i}: ${actual} vs ${edges}`)
    .toBeLessThanOrEqual(tolerance));
}

describe('reviewed site measurements at 2x', () => {
  it('retains the seven confirmed targets across both captures', () => {
    expect([...contrast.map(c => c.id), overflow.id].sort()).toEqual([
      'admin-area-small', 'admin-area-wide', 'admin-nav-wide',
      'table-chooser-small', 'table-chooser-wide', 'table-scroll-small', 'tabler-report-wide',
    ]);
  });

  it.each(contrast)('$id · $source', ({ viewport, input, expected }) => {
    const result = analyzeAtomsAndOptical(paint(viewport, [neighbor, input]));
    const warnings = result.findings.filter(f => f.rule === 'low-contrast-text');
    expect(warnings).toHaveLength(1);
    const [finding] = warnings;
    expect(finding).toMatchObject({
      severity: 'warn', axis: 'optical', subject: { id: input.id }, anchor: { id: input.id },
      deltaPx: expected.delta, opticalMetrics: { contrastRatio: expected.ratio },
    });
    expectBounds(finding.subject.rect, input.bounds);
    assert.isDefined(finding.opticalMetrics);
    expectBounds(finding.opticalMetrics.inkRect, expected.ink, 0);
  });

  it('table-pagination-wide · DataTables F-2/F-3: shorter glyphs still have measured ink', () => {
    const { atoms, decodedScreenshot } = paint(desktop, pagination);
    const { measurements, findings } = analyzePillOpticalAlignment(atoms, decodedScreenshot, 2);
    expect(measurements.map(({ atom, metrics: m }) =>
      [atom.id, m.inkRect.left, m.inkRect.height, m.topGap, m.bottomGap])).toEqual([
      ['number', 1021.5, 11.5, 11.5, 11.5],
      ['next', 1195, 6.5, 15, 13],
      ['last', 1235.5, 6.5, 15, 13],
    ]);
    expect(findings.filter(f => f.rule === 'pill-group-text-padding-drift')).toEqual([]);
  });

  it('probe-words-down · synthetic displacement belongs to the first label', () => {
    const { atoms, decodedScreenshot } = paint({ width: 650, height: 200 }, wordsDown);
    const { measurements, findings } = analyzePillOpticalAlignment(atoms, decodedScreenshot, 2);
    expect(findings.filter(f => f.rule === 'pill-text-vertical-asymmetry')
      .map(f => [f.subject.id, f.deltaPx])).toEqual([['moved', 7.5]]);
    expect(measurements.map(({ atom, metrics: m }) => [atom.id, m.iconTextGap]))
      .toEqual([['moved', 2.5], ['peer', 2]]);
    expect(findings.filter(f => f.rule === 'pill-group-text-padding-drift')).toEqual([]);
  });
});

describe('offline site geometry in Chromium', () => {
  let browser: Browser;
  let page: Page;
  beforeAll(async () => {
    browser = await chromium.launch();
    page = await browser.newPage({ offline: true, deviceScaleFactor: 2 });
  });
  afterAll(async () => { await browser?.close(); });

  async function extract(viewport: typeof mobile, html: string) {
    await page.setViewportSize(viewport);
    await page.setContent(`<!doctype html><style>* { box-sizing: border-box } body { margin: 0 }</style>${html}`);
    return page.evaluate(extractVisualAtomsInBrowser, {});
  }

  it(`${overflow.id} · ${overflow.source}`, async () => {
    const { viewport, expected } = overflow;
    const extracted = await extract(viewport, `
      <table id="sheet" style="margin:522.17px 0 0 15px;width:509.2px;height:879px">
        <tr><td>Cell</td></tr>
      </table>`);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(expected.rootWidth);
    const table = extracted.atoms.find(a => a.kind === 'table' && a.selector === '#sheet');
    assert.isDefined(table, 'missing table atom');
    expectBounds(table.rect, expected.bounds);
    const { findings } = analyzeAtomsAndOptical(extracted);
    const hits = findings.filter(f => f.rule === 'horizontal-page-overflow');
    expect(hits).toHaveLength(1);
    expect(hits[0]).toMatchObject({
      severity: 'error', subject: { selector: '#sheet', rect: table.rect },
      anchor: { selector: 'viewport', rect: viewport }, deltaPx: expected.delta,
      spacingMetrics: { direction: 'right', measuredPx: expected.delta, expectedPx: 0, highlightRect: table.rect },
    });
  });

  it.each(search)('$id · GOV.UK F-4: keep the icon and check only painted text', async ({ viewport, bounds }) => {
    const [x, y] = bounds;
    const extracted = await extract(viewport, `
      <style>
        button { position: absolute; top: ${y}px; width: 50px; height: 50px; padding: 0; border: 0;
          color: #1d70b8; background: #d2e2f1; overflow: hidden; font: bold 13px Arial }
        #icon { left: ${x}px; text-indent: -5000px }
        svg { position: absolute; inset: 15px }
      </style>
      <button id="icon">Lookup<svg width="20" height="20"><circle cx="10" cy="10" r="9" fill="currentColor"/></svg></button>
      <button id="text" style="left:${x - 80}px">HH</button>`);
    const icon = extracted.atoms.find(a => a.selector === '#icon');
    assert.isDefined(icon, 'missing search control');
    expect(icon).toMatchObject({ controlTag: 'icon-button', label: expect.stringContaining('Lookup') });
    expect(icon.text).toBeFalsy();
    expectBounds(icon.rect, bounds);
    const decodedScreenshot = decodePng(await page.screenshot());
    const { findings } = analyzeAtomsAndOptical({ ...extracted, decodedScreenshot, scaleFactor: 2 });
    expect(findings.filter(f => f.rule === 'low-contrast-text')
      .map(f => [f.subject.selector, f.opticalMetrics?.contrastRatio])).toEqual([['#text', 3.91]]);
  });

  it('shop-row-small · Start Bootstrap: both cards and both actions have the right owner', async () => {
    const { atoms } = await extract(mobile, `
      <style>
        main { margin: 422.94px 24px 0; display: grid; grid-template-columns: 1fr 1fr; gap: 24px }
        article { display: grid; justify-items: center; align-content: space-between; height: 344.65px;
          border: 1px solid #ccc; padding-bottom: 24px }
        a { text-align: center; padding: 6px 12px; border: 1px solid; border-radius: 6px;
          color: black; font: 16px/24px monospace; white-space: pre-line }
        #more { width: 109px } #buy { width: 106.54px }
      </style>
      <main>
        <article id="one"><span>A</span><a id="more" href="#">More\nitems</a></article>
        <article id="two"><span>B</span><a id="buy" href="#">Buy</a></article>
      </main>`);
    expect(atoms.filter(a => a.kind === 'card').map(a => a.selector)).toEqual(['#one', '#two']);
    expect(atoms.filter(a => a.tag === 'a').map(a => a.selector)).toEqual(['#more', '#buy']);
    for (const item of products) {
      const card = atoms.find(a => a.selector === item.card && a.kind === 'card');
      const link = atoms.find(a => a.selector === item.action && a.kind === 'control');
      assert.isDefined(card, item.card);
      assert.isDefined(link, item.action);
      expect(link.ancestorAtomIds).toEqual([card.id]);
      expectBounds(card.rect, item.bounds);
      expectBounds(link.rect, item.link);
    }
  });
});
