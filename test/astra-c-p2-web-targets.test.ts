import { chromium, type Browser } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { extractVisualAtomsInBrowser as extract } from '../src/adapters/web/programs/extractVisualAtomsInBrowser.js';
import { decodeDomExtractResult as unpack } from '../src/adapters/web/extractor/wire/decode.js';
import type { DomExtractResult } from '../src/adapters/web/extractor/wire/types.js';
import { analyzeAtomsAndOptical, type VisualAtom } from '../src/index.js';
import { makeBoxRect } from '../src/core/geometry.js';

const viewport = { width: 390, height: 844 };
const headings = '<h2>Heading</h2>'.repeat(6);
const first = '<button id="first"></button>';
const second = '<button id="second" style="left:70px"></button>';

describe('Web pointer targets use the clickable part of each layer', () => {
  let browser: Browser;
  beforeAll(async () => { browser = await chromium.launch(); });
  afterAll(async () => { await browser.close(); });

  async function measure(markup: string) {
    const page = await browser.newPage({ viewport });
    try {
      await page.setContent(`<style>
        body, dialog, button { margin:0; border:0; padding:0 }
        h2 { margin:20px; position:relative; top:100px }
        button { position:absolute; left:50px; top:30px; width:18px; height:18px }
        dialog { position:fixed; inset:0 auto auto 68px; width:90px; height:80px }
        dialog button { left:2px }
      </style>${headings}${markup}`);
      const off = unpack(await page.evaluate(extract, {}));
      const on = unpack(await page.evaluate(extract<true>, { includeWebTargets: true, returnJsonString: true as const }));
      expect(on.atoms).toEqual(off.atoms);
      const result = analyzeAtomsAndOptical({ ...on, platform: 'web', analyzerOptions: { guidelines: 'web-wcag' } });
      const offResult = analyzeAtomsAndOptical({ ...off, platform: 'web' });
      expect(result.coverage?.extractionConfidence).toBe(offResult.coverage?.extractionConfidence);
      expect(result.coverage?.extractionConfidence).toBe(on.pageMeta?.scopedToModal ? 'low-coverage' : 'normal');
      return { targets: on.webTargets!, guidelines: result.guidelines! };
    } finally { await page.close(); }
  }

  it('excludes inert background controls while retaining the active modal', async () => {
    const { targets, guidelines } = await measure(`${first}<dialog><button id="modal"></button></dialog>
      <script>document.querySelector('dialog').showModal()</script>`);
    expect(targets.map(t => t.selector)).toEqual(['#modal']);
    expect(guidelines).toMatchObject({ state: 'measured', items: [] });
  });

  it('keeps adjacent targets within the top modal and omits a previously opened modal', async () => {
    const { targets, guidelines } = await measure(`
      <dialog><button id="behind"></button></dialog>
      <dialog><button id="one"></button><button id="two" style="left:22px"></button></dialog>
      <script>for (const d of document.querySelectorAll('dialog')) d.showModal()</script>`);
    expect(targets.map(t => t.selector)).toEqual(['#one', '#two']);
    expect(guidelines.items).toHaveLength(2);
  });

  it('separates a non-modal top-layer popover from the still active page', async () => {
    const { targets, guidelines } = await measure(`${first}
      <div popover="manual" style="position:fixed;inset:0 auto auto 70px;margin:0;padding:0;border:0;width:40px;height:60px">
        <button id="popup" style="left:0"></button>
      </div><script>document.querySelector('[popover]').showPopover()</script>`);
    expect(targets.map(t => t.selector)).toEqual(['#first', '#popup']);
    expect(targets[0].fixedOverlayGroupId).not.toBe(targets[1].fixedOverlayGroupId);
    expect(guidelines).toMatchObject({ state: 'measured', items: [] });
  });

  it.each([
    ['menu', 'fixed'], ['listbox', 'absolute'], ['menu', 'wrapper'], ['listbox', 'wrapper'],
    ['menu', 'inline'], ['listbox', 'inline'],
  ])('groups %s targets by their nearest floating surface (%s)', async (role, mode) => {
    const position = mode === 'wrapper' || mode === 'inline' ? 'static' : mode;
    const item = role === 'menu' ? 'menuitem' : 'option';
    const { targets, guidelines } = await measure(`${first}<div style="position:${mode === 'wrapper' ? 'fixed' : 'static'};inset:0 auto auto 0">
      <div role="${role}" style="position:${position};inset:0 auto auto 0">
        <div id="item" role="${item}" style="position:absolute;left:70px;top:30px;width:18px;height:18px"></div>
      </div></div>`);
    expect(targets.map(t => t.selector)).toEqual(['#first', '#item']);
    if (mode === 'inline') {
      expect(targets[0].fixedOverlayGroupId).toBe(targets[1].fixedOverlayGroupId);
      expect(guidelines.items).toHaveLength(2);
    } else {
      expect(targets[0].fixedOverlayGroupId).not.toBe(targets[1].fixedOverlayGroupId);
      expect(guidelines).toMatchObject({ state: 'measured', items: [] });
    }
  });

  it('compares siblings inside a floating menu without pairing them with the trigger', async () => {
    const { targets, guidelines } = await measure(`${first}
      <div role="menu" style="position:fixed;left:70px;top:30px;display:flex;gap:2px">
        <div id="one" role="menuitem" style="width:18px;height:18px"></div>
        <div id="two" role="menuitem" style="width:18px;height:18px"></div>
      </div>`);
    expect(targets[1].fixedOverlayGroupId).toBe(targets[2].fixedOverlayGroupId);
    expect(guidelines.items).toMatchObject([{ selectors: ['#one', '#two'] }, { selectors: ['#two', '#one'] }]);
  });

  it('caps successful one-ray attempts independently of a larger configured output limit', async () => {
    const page = await browser.newPage({ viewport: { width: 900, height: 900 } });
    try {
      await page.setContent(`<style>body { display:grid; grid-template-columns:repeat(50,16px) }
        button { width:10px; height:10px; padding:0; border:0 }</style>${'<button></button>'.repeat(2050)}`);
      const raw = await page.evaluate(extract<false>, { includeWebTargets: true, maxAtoms: 5000, returnJsonString: false as const });
      const result = unpack(raw);
      expect(result.webTargets).toHaveLength(2048);
      expect(result.webTargetBudget).toEqual({ attempted: 2048, probes: 2048 });
      expect(result.webTargetsTruncated).toBe(true);
      expect(result.stats.budgetReached).toBe(false);
    } finally { await page.close(); }
  });

  it('bounds pointer rays before culling 8,000 covered targets', async () => {
    const page = await browser.newPage({ viewport: { width: 2020, height: 1700 } });
    try {
      await page.setContent(`<style>body { margin:0 } h2 { margin: 5px }
        button { width:10px;height:10px;padding:0;border:0 }
        section { display:grid; grid-template-columns:repeat(100, 20px); grid-auto-rows:16px }
        aside { position:fixed;inset:0;background:white;z-index:10 }
      </style>${headings}<section>${'<button></button>'.repeat(8000)}</section><aside></aside>
      <script>
        let rays = 0;
        const getHits = document.elementsFromPoint.bind(document);
        document.elementsFromPoint = (x,y) => { rays++; return getHits(x,y) };
      </script>`);
      const off = unpack(await page.evaluate(extract, {}));
      const initial = await page.evaluate<number>('rays');
      const raw = await page.evaluate(extract<true>, { includeWebTargets: true, returnJsonString: true as const });
      const calls = await page.evaluate<number>('rays') - initial;
      const on = unpack(raw);
      console.log('8k occluded targets', { calls, extractTimeMs: on.stats.extractTimeMs });
      expect(on.atoms).toEqual(off.atoms);
      expect(on.stats.budgetReached).toBe(false);
      expect(calls - initial).toBeLessThanOrEqual(2560);
      expect(on.stats.extractTimeMs).toBeLessThan(1800);
      expect(on.webTargetBudget).toEqual({ attempted: 512, probes: 2560 });
      expect(on.webTargets).toEqual([]);
      expect(on.webTargetsTruncated).toBe(true);
      const result = analyzeAtomsAndOptical({ ...on, platform: 'web', analyzerOptions: { guidelines: 'auto' } });
      expect(result.guidelines).toMatchObject({ state: 'skipped', skipReason: 'candidates-truncated', items: [] });
    } finally { await page.close(); }
  }, 20000);

  it('culls fully occluded buttons and keeps targets with uncovered edges', async () => {
    const cover = (width: number) => `<div style="position:absolute;left:50px;top:30px;
      width:${width}px;height:18px;background:black;z-index:2"></div>`;
    const hidden = await measure(first + second + cover(38));
    expect(hidden.targets).toEqual([]);
    expect(hidden.guidelines.items).toEqual([]);
    const partial = await measure(first + second + cover(10));
    expect(partial.guidelines.items).toHaveLength(2);
  });

  it.each(['hidden', 'clip', 'auto', 'scroll'])('clips to the effective overflow:%s target', async overflow => {
    const { targets, guidelines } = await measure(`<style>
      *::-webkit-scrollbar { display:none } button { width:40px; height:40px }
      .clip { position:absolute;left:50px;top:30px;width:16px;height:16px;overflow:${overflow} }
      .clip button { left:0; top:0 }
    </style><div class="clip">${first}<button style="left:20px"></button></div>
    <button id="neighbor" style="left:69px"></button>`);
    expect(targets.map(t => t.selector)).toEqual(['#first', '#neighbor']);
    expect(targets[0].rect).toEqual(makeBoxRect(50, 30, 66, 46));
    expect(guidelines.items).toMatchObject([{ measured: { width: 16, height: 16, rectangleDistance: 11 } }]);
  });

  it.each([18, 1])('retains 1×%i clickable targets independently of visual thresholds', async height => {
    const { targets, guidelines } = await measure(`<button style="width:1px;height:${height}px"></button>
      <button style="left:53px"></button>`);
    expect(targets).toHaveLength(2);
    expect(guidelines.items).toHaveLength(2);
  });

  it('clips the target to the viewport without using visual overscan', async () => {
    const { targets, guidelines } = await measure(`<button style="left:-24px;width:40px;height:40px"></button>
      <button style="left:19px;width:40px;height:40px"></button>`);
    expect(targets[0].rect).toEqual(makeBoxRect(0, 30, 16, 70));
    expect(guidelines.items).toMatchObject([{ measured: { width: 16, rectangleDistance: 11 } }]);
  });

  it('permits a target cap independent of the visual cap', async () => {
    const page = await browser.newPage({ viewport });
    try {
      await page.setContent('<style>button{width:18px;height:18px;border:none;padding:0}</style>' + '<button></button>'.repeat(8));
      const raw = await page.evaluate(extract<true>, { includeWebTargets: true, maxAtoms: 6, returnJsonString: true as const });
      const result = unpack(raw);
      expect(result.stats.budgetReached).toBe(false);
      expect(result.webTargetsTruncated).toBe(true);
      expect(result.webTargets).toHaveLength(6);
    } finally { await page.close(); }
  });
});

const targets: VisualAtom[] = Array.from({ length: 9 }, (_, i) => ({
  id: 'T-' + i, kind: 'control', tag: 'button', label: '', selector: 'button', regionId: '', ancestorAtomIds: [],
  rect: makeBoxRect(i * 20, 10, i * 20 + 18, 28),
}));
const stats = {
  domNodesVisited: 10, signalNodesIndexed: 8, prunedSubtrees: 0, tableRowsSampled: 0, virtualItemsSampled: 0,
  extractTimeMs: 1, budgetReached: false, stopReason: 'complete', candidatesSampled: 0, probedOpticalAtomIds: [],
  supplementalNodesVisited: 0, supplementalBudgetReached: false, textNodesScanned: 0, clipScanned: 0,
} as const;

it.each(['object', 'JSON'])('rejects impossible Web target evidence over %s IPC', transport => {
  const check = (patch: Partial<DomExtractResult>) => {
    const result = { frameId: 'frame:0', viewport, atoms: [], stats, ...patch };
    return unpack(transport === 'object' ? result : JSON.stringify(result));
  };
  expect(check({ webTargets: targets.slice(0, 8) }).webTargets).toHaveLength(8);
  const exhausted = { webTargets: [], webTargetsTruncated: true, webTargetBudget: { attempted: 512, probes: 2560 },
    stats: { ...stats, domNodesVisited: 600, signalNodesIndexed: 600 } };
  expect(check(exhausted).webTargets).toEqual([]);
  const bad: Partial<DomExtractResult>[] = [
    { ...exhausted, webTargetsTruncated: false }, { ...exhausted, stats },
    ...[[0, 0], [512, 0], [512, 2559], [511, 2555], [511, 2560], [513, 2560], [512, 2561], [512.5, 2560]]
      .map(([attempted, probes]) => ({ ...exhausted, webTargetBudget: { attempted, probes } })),
    { webTargets: targets },
    { webTargets: targets.slice(0, 7), stats: { ...stats, budgetReached: true, stopReason: 'max-atoms', candidatesSampled: 6 } },
    { webTargets: targets.slice(0, 7), stats: { ...stats, domNodesVisited: 6, supplementalNodesVisited: 2,
      budgetReached: true, stopReason: 'max-atoms', candidatesSampled: 6 } },
    { webTargets: [], webTargetsTruncated: true }, { webTargetsTruncated: true },
    { webTargets: [targets[0], targets[0]] },
    ...['', '   '].map(id => ({ webTargets: [{ ...targets[0], id }] })),
    ...[makeBoxRect(10, 10, 10, 20), makeBoxRect(10, 10, 20, 10), { ...targets[0].rect, midX: Infinity }]
      .map(rect => ({ webTargets: [{ ...targets[0], rect }] })),
  ];
  for (const [i, patch] of bad.entries()) expect.soft(() => check(patch), 'mutation ' + i).toThrow();
});

it('clips supplied Web hit bounds to visible evidence before the spacing query', () => {
  const a = { ...targets[0], rect: makeBoxRect(50, 30, 90, 70), hitRect: makeBoxRect(49, 30, 91, 70),
    visibleRect: makeBoxRect(50, 30, 66, 46) };
  const b = { ...targets[1], rect: makeBoxRect(69, 30, 109, 70) };
  const atoms = targets.slice(2).map(t => ({ ...t, tag: 'h2', kind: 'heading' as const }));
  const result = analyzeAtomsAndOptical({ viewport, atoms, platform: 'web', webTargets: [a, b],
    analyzerOptions: { guidelines: 'web-wcag' } });
  expect(result.guidelines?.items).toMatchObject([{ measured: { width: 16, height: 16, rectangleDistance: 11 } }]);
});
