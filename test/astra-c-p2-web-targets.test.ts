import { chromium, type Browser } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  extractVisualAtomsInBrowser as extract, unpackExtractedVisualAtomsResult as unpack,
  type DomExtractResult,
} from '../src/adapters/web/dom-extractor.js';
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
      expect(result.coverage?.extractionConfidence).toBe('normal');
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
    const result = { viewport, atoms: [], stats, ...patch };
    return unpack(transport === 'object' ? result : JSON.stringify(result));
  };
  expect(check({ webTargets: targets.slice(0, 8) }).webTargets).toHaveLength(8);
  const bad: Partial<DomExtractResult>[] = [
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
