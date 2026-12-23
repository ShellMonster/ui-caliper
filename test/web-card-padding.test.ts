import { chromium, type Browser, type Page } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { extractVisualAtomsInBrowser } from '../src/adapters/web/programs/extractVisualAtomsInBrowser.js';
import { analyzeAtomsAndOptical } from '../src/core/pipeline.js';

describe('visual card padding around positioned controls', () => {
  let browser: Browser;
  let page: Page;
  beforeAll(async () => {
    browser = await chromium.launch();
    page = await browser.newPage();
  });
  afterAll(async () => { await browser?.close(); });

  async function measure(content = '', css = '') {
    await page.setContent(`<!doctype html><style>
      body { margin: 0 }
      #card { position: relative; display: flex; justify-content: center; width: 778px;
        box-sizing: border-box; border: 1px solid #aaa; border-radius: 12px; padding: 24px; background: white }
      button { display: block; background: transparent; border: 0; width: 102px; height: 36.5px }
      #corner { position: absolute; top: 0; left: 0; width: 32px; height: 32px; pointer-events: none }
      ${css}
    </style>
    <div id="card">
      <button id="corner" tabindex="-1" aria-label="Focus target">${content}</button>
      <div><button id="action">Options</button></div>
    </div>`);
    const capture = await page.evaluate(extractVisualAtomsInBrowser, {});
    const { findings } = analyzeAtomsAndOptical({ ...capture, analyzerOptions: { gridStepPx: 10 } });
    const padding = findings.filter(f => f.subject.selector === '#card' && f.rule === 'card-padding-vertical-asymmetry');
    return { atoms: capture.atoms, findings, padding };
  }

  it('keeps the empty focus target without changing the 25px top and bottom insets', async () => {
    const { atoms, findings, padding } = await measure();
    const card = atoms.find(a => a.selector === '#card');
    expect(card).toMatchObject({ kind: 'card', contentBounds: { top: 25, bottom: 61.5 } });
    expect(atoms.find(a => a.selector === '#corner')).toMatchObject({
      kind: 'control', isUnpaintedOverlay: true, ancestorAtomIds: [card!.id],
      rect: { left: 1, top: 1, width: 32, height: 32 },
    });
    expect(padding).toEqual([]);
    const insets = findings.filter(f => f.rule === 'spacing-off-grid' && f.subject.selector === '#card');
    expect(Object.fromEntries(insets.map(f => [f.spacingMetrics?.direction, f.spacingMetrics?.measuredPx])))
      .toEqual({ top: 25, bottom: 25 });
  });

  it.each([
    ['native', ''],
    ['styled', '#corner::-webkit-resizer { background: red }'],
  ])('counts a %s resize handle in bottom padding', async (_, decoration) => {
    const { atoms, padding } = await measure('', `
      #corner { top: auto; bottom: 0; left: 40px; resize: both; overflow: hidden; pointer-events: auto }
      ${decoration}
    `);
    const corner = atoms.find(a => a.selector === '#corner');
    expect(corner?.kind).toBe('control');
    expect(corner?.isUnpaintedOverlay).toBeUndefined();
    expect(padding).toMatchObject([{ deltaPx: 24, spacingMetrics: { expectedPx: 25, measuredPx: 1 } }]);
  });

  it.each([
    ['text', 'X', ''],
    ['icon', '<svg width="12" height="12"><circle cx="6" cy="6" r="5"/></svg>', ''],
    ['generated text', '', '#corner::before { content: "X" }'],
    ['decoration', '', '#corner::after { content: ""; display: block; height: 10px; background: red }'],
    ['border', '', '#corner { border: 1px solid }'],
    ['fill', '', '#corner { background: red }'],
    ['background image', '', '#corner { background-image: linear-gradient(red, blue) }'],
    ['outline', '', '#corner { outline: 1px solid }'],
    ['shadow', '', '#corner { box-shadow: 0 1px 3px black }'],
  ])('counts a positioned button with %s', async (_, content, css) => {
    const { padding } = await measure(content, css);
    expect(padding).toMatchObject([{ deltaPx: -24, spacingMetrics: { expectedPx: 1, measuredPx: 25 } }]);
  });

  it('keeps an empty in-flow box in the layout measurement', async () => {
    const { atoms, padding } = await measure('', '#corner { position: relative; top: -24px }');
    expect(atoms.find(a => a.selector === '#corner')?.isUnpaintedOverlay).toBeUndefined();
    expect(padding).toMatchObject([{ deltaPx: -24 }]);
  });

  it('does not infer padding from a fixed target alone', async () => {
    const { atoms, findings } = await measure('', `
      #card { height: 64px }
      #card > div { display: none }
      #corner { position: fixed; top: 1px; left: 1px }
    `);
    expect(atoms.map(a => a.selector)).toEqual(['#card', '#corner']);
    expect(findings.some(f => f.spacingMetrics?.kind === 'padding')).toBe(false);
  });

  it('still reports asymmetric normal content and collisions with the empty target', async () => {
    const { findings, padding } = await measure('', '#card { justify-content: flex-start; padding-top: 12px }');
    expect(padding).toMatchObject([{ deltaPx: -12, spacingMetrics: { expectedPx: 13, measuredPx: 25 } }]);
    expect(findings.find(f => f.rule === 'element-overlap')).toMatchObject({
      anchor: { selector: '#corner' }, subject: { selector: '#action' },
      spacingMetrics: { highlightRect: { width: 8, height: 20 } },
    });
  });
});
