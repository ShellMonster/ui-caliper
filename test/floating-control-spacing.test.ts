import { chromium, type Browser, type Page } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { extractVisualAtomsInBrowser } from '../src/adapters/web/dom-extractor.js';
import { analyzeAtomsAndOptical } from '../src/core/pipeline.js';

describe('floating controls and block spacing in Chromium', () => {
  let browser: Browser;
  let page: Page;

  beforeAll(async () => {
    browser = await chromium.launch();
    page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  });
  afterAll(async () => { await browser?.close(); });

  async function measure(body: string) {
    await page.setContent(`<!doctype html><style>
      * { box-sizing: border-box }
      body { margin: 0 8px }
      .card { height: 214px; border: 1px solid #aaa; border-radius: 8px; background: white }
      button { display: block; width: 40px; height: 40px; background: blue }
    </style>${body}`);
    const extracted = await page.evaluate(extractVisualAtomsInBrowser, {});
    const { findings } = analyzeAtomsAndOptical(extracted);
    return { ...extracted, findings, gaps: findings.filter(f => f.rule === 'block-gap-collapsed') };
  }

  it('keeps a fixed tool and its 40×32 overlap without mistaking the 8px card gap for zero', async () => {
    const { atoms, findings, gaps } = await measure(`
      <article class="card" id="first" style="margin-top:606px">First</article>
      <article class="card" id="next" style="margin-top:8px">Next</article>
      <button id="tool" aria-label="Settings" style="position:fixed;bottom:16px;right:16px"></button>
    `);
    expect(atoms.find(a => a.selector === '#first')?.rect.bottom).toBe(820);
    expect(atoms.find(a => a.selector === '#next')?.rect.top).toBe(828);
    expect(atoms.find(a => a.selector === '#tool')).toMatchObject({
      kind: 'control', rect: { left: 334, top: 788, bottom: 828 },
    });
    expect(findings.find(f => f.rule === 'element-overlap')).toMatchObject({
      anchor: { selector: '#first' }, subject: { selector: '#tool' },
      spacingMetrics: { highlightRect: { width: 40, height: 32 } },
    });
    expect(gaps).toHaveLength(0);
  });

  it.each(['static', 'sticky'])('keeps zero gaps for a %s button and stacked cards', async position => {
    const { gaps } = await measure(`
      <button id="action" aria-label="Settings" style="position:${position};top:0"></button>
      <article class="card" id="first">First</article><article class="card" id="next">Next</article>
    `);
    expect(gaps.map(f => [f.anchor.selector, f.subject.selector, f.deltaPx])).toEqual(
      expect.arrayContaining([['#action', '#first', 0], ['#first', '#next', 0]]),
    );
  });

  it('retains page header spacing and ray-cast occlusion of a fixed tool', async () => {
    const { gaps, pageMeta, findings } = await measure(`
      <header id="bar" style="position:fixed;inset:0 0 auto;height:40px;background:black;z-index:2">
        <button id="menu" aria-label="Menu" style="position:fixed"></button>
      </header>
      <button id="tool" aria-label="Settings" style="position:fixed;right:16px;top:0"></button>
      <article class="card" id="first" style="margin-top:40px">First</article>
    `);
    expect(gaps.some(f => f.anchor.selector === '#menu' && f.subject.selector === '#first')).toBe(true);
    expect(pageMeta?.occludedControls).toContainEqual(expect.objectContaining({
      occluderSelector: '#bar', occludedSelector: '#tool', reason: 'fixed-overlay',
    }));
    expect(findings.some(f => f.rule === 'element-overlap' && f.subject.selector === '#tool')).toBe(true);
  });
});
