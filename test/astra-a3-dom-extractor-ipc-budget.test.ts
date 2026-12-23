import { execFileSync } from 'node:child_process';
import { chromium, type Browser, type Page } from 'playwright';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  extractVisualAtomsInBrowser as extract,
  unpackExtractedVisualAtomsResult as unpack,
  type DomExtractResult,
} from '../src/adapters/web/dom-extractor.js';

const button = '<button style="width:58px;height:36px;border-radius:18px">OK</button>';
const clipped = '<p style="margin:0;width:88px;height:24px;overflow:hidden;white-space:nowrap;visibility:visible">Long unbroken clipped text</p>';
const median = (times: number[]) => [...times].sort((a, b) => a - b)[Math.floor(times.length / 2)];
const withoutTiming = ({ stats, ...result }: DomExtractResult) =>
  ({ ...result, stats: { ...stats, extractTimeMs: 0 } });

describe('single-evaluate DOM transport and sampling', () => {
  let browser: Browser;
  let page: Page;
  beforeAll(async () => { browser = await chromium.launch(); });
  beforeEach(async () => { page = await browser.newPage({ viewport: { width: 2560, height: 1440 } }); });
  afterEach(async () => { await page.close(); });
  afterAll(async () => { await browser.close(); });

  it('round trips 5k nodes and 1,200 atoms including shadow, RTL, multiline and occlusion evidence', async () => {
    await page.setContent(`<body style="margin:0">
      <div id="host" style="display:contents"></div>
      <div style="position:fixed;top:0;left:63px;width:40px;height:24px;background:black;z-index:8"></div>
      ${'<span></span>'.repeat(3797)}
      ${Array.from({ length: 1199 }, (_, i) =>
        `<button style="position:absolute;left:${(i+1)%40*63}px;top:${Math.floor((i+1)/40)*43}px;width:58px;height:36px;border-radius:18px">${i}</button>`).join('')}`);
    await page.evaluate(async () => {
      document.querySelector('#host')!.attachShadow({ mode: 'open' }).innerHTML =
        '<h2 style="margin:0;width:60px;font:16px/18px sans-serif" dir="rtl">你好<br>שלום</h2>';
      await document.fonts.ready;
    });
    const structured = () => page.evaluate(extract, {});
    const json = async () => {
      const raw = await page.evaluate(extract<true>, { returnJsonString: true as const });
      if (typeof raw !== 'string') throw new Error('Expected string IPC');
      return unpack(raw);
    };
    const baseline = await structured();
    const decoded = await json();
    expect(decoded.atoms).toHaveLength(1200);
    expect(decoded.atoms[0]).toMatchObject({ isRtl: true, text: expect.stringContaining('你好') });
    expect(decoded.atoms[0].textLineRects).toHaveLength(2);
    expect(decoded.opticalOcclusions?.length).toBeGreaterThan(0);
    expect(withoutTiming(decoded)).toEqual(withoutTiming(baseline));
    const objectTimes: number[] = [];
    const jsonTimes: number[] = [];
    for (let i = 0; i < 3; i++) {
      const start = performance.now();
      await structured();
      const middle = performance.now();
      await json();
      objectTimes.push(middle - start);
      jsonTimes.push(performance.now() - middle);
    }
    console.info('IPC median ms (object / JSON + validate)', median(objectTimes), median(jsonTimes));
    expect(median(jsonTimes)).toBeLessThan(median(objectTimes) * 0.9);
  }, 60_000);

  it('prunes 15k hidden descendants before style reads and retains all 60 controls', async () => {
    await page.setContent('<main hidden>' + '<span>hidden</span>'.repeat(15000) + '</main>' + button.repeat(60));
    await page.evaluate(() => {
      const read = window.getComputedStyle;
      let calls = 0;
      window.getComputedStyle = (...args) => { calls++; return read(...args); };
      Object.defineProperty(window, 'styleReads', { get: () => calls });
    });
    const result = unpack(await page.evaluate(extract, {}));
    const calls = await page.evaluate(() => Reflect.get(window, 'styleReads'));
    console.info('Hidden fixture style reads', calls);
    expect(calls).toBeLessThan(500);
    expect(result.stats).toMatchObject({ domNodesVisited: 61, budgetReached: false, stopReason: 'complete' });
    expect(result.atoms.map(item => item.tag)).toEqual(Array(60).fill('button'));
  });

  it('keeps non-atom clipped text below reversible visibility in light and open shadow trees', async () => {
    await page.setContent(`<div style="display:none">${clipped.repeat(500)}</div>
      <div style="visibility:hidden">${clipped}<div id="host"></div></div>`);
    await page.evaluate(html => {
      document.querySelector('#host')!.attachShadow({ mode: 'open' }).innerHTML = html;
    }, clipped);
    const result = unpack(await page.evaluate(extract<true>, { returnJsonString: true as const }));
    expect(result.stats.clipScanned).toBe(2);
    expect(result.pageMeta?.containerOverflows?.filter(s => s.kind === 'silent-clip')).toHaveLength(2);
  });

  it('keeps real protrusions after display:none branches and preserves sibling ordinals', async () => {
    await page.setContent(`<section style="width:100px;height:36px;white-space:nowrap">
      <div style="display:none">${'<span>never probe</span>'.repeat(15000)}</div>
      <span hidden>ignored</span><span>Text extending well beyond the right edge</span>
    </section>`);
    const result = unpack(await page.evaluate(extract, {}));
    expect(result.stats.textNodesScanned).toBe(1);
    expect(result.pageMeta?.containerOverflows).toContainEqual(expect.objectContaining({
      kind: 'text-protrusion', offenderSelector: 'section > span:nth-of-type(2)',
    }));
  });

  it('records the pre-cull atom cap and accounts separately for bounded follow-up evidence', async () => {
    await page.setContent(button.repeat(100) + clipped + '<span></span>'.repeat(15000));
    const result = await page.evaluate(extract, { maxAtoms: 8 });
    expect(result.atoms).toHaveLength(8);
    expect(result.stats).toMatchObject({
      stopReason: 'max-atoms', budgetReached: true, candidatesSampled: 8,
      supplementalNodesVisited: 512, supplementalBudgetReached: true,
    });
    expect(result.pageMeta?.containerOverflows?.[0].kind).toBe('silent-clip');
    const capped = await page.evaluate(extract, { maxDomNodesVisited: 100 });
    expect(capped.stats).toMatchObject({ domNodesVisited: 100, stopReason: 'max-dom-nodes', budgetReached: true });
    expect(capped.atoms).toHaveLength(100);
  });

  it('binds probe IDs to actual rays, excluding offscreen, heading and over-budget controls', async () => {
    await page.setContent(`<body style="margin:0"><h2>Title</h2>
      <button style="position:absolute;left:-80px;width:58px;height:36px">OK</button>${button.repeat(130)}`);
    await page.evaluate(() => {
      const hit = document.elementsFromPoint.bind(document);
      const rays: number[][] = [];
      document.elementsFromPoint = (x, y) => { rays.push([x, y]); return hit(x, y); };
      Reflect.set(window, 'rays', rays);
    });
    const result = unpack(await page.evaluate(extract<true>, { returnJsonString: true as const }));
    const rays: number[][] = await page.evaluate(() => Reflect.get(window, 'rays'));
    // The center ray is shared with backface culling. The left ray is specific to the optical probe.
    const probed = result.atoms.filter(({ rect, tag }) => tag === 'button' && rays.some(([x, y]) =>
      x === Math.round(rect.left + 10) && y === Math.round(rect.midY)));
    expect(probed).toHaveLength(119);
    expect(result.stats.probedOpticalAtomIds).toEqual(probed.map(item => item.id));
  });

  it('validates both transports and rejects malformed optional geometry and probe metadata', async () => {
    await page.setContent(button);
    const result = await page.evaluate(extract, {});
    expect(unpack(result)).toBe(result);
    expect(() => unpack('{')).toThrow();
    for (const patch of [
      { fontSizePx: null }, { isRtl: 0 }, { textLineRects: [null] }, { rect: { ...result.atoms[0].rect, midY: null } },
      { orientedQuad: [0, 1, 2] }, { iconTextHint: { textColor: ['red'] } },
    ]) {
      expect(() => unpack(JSON.stringify({ ...result, atoms: [{ ...result.atoms[0], ...patch }] }))).toThrow();
    }
    expect(() => unpack({ ...result, viewport: { width: Infinity, height: 800 } })).toThrow();
    expect(() => unpack({ ...result, pageMeta: { horizontalOverflowPx: NaN } })).toThrow();
    expect(() => unpack({ ...result, stats: { ...result.stats, probedOpticalAtomIds: ['missing'] } })).toThrow();
    const missing = await page.evaluate(extract<true>, { rootSelector: '#missing', returnJsonString: true as const });
    expect(typeof missing).toBe('string');
    expect(unpack(missing).atoms).toEqual([]);
    await page.evaluate(() => { Object.defineProperty(window, 'innerWidth', { value: Infinity }); });
    await expect(page.evaluate(extract<true>, { rootSelector: '#missing', returnJsonString: true as const }))
      .rejects.toThrow(/Non-finite DOM measurement/);
  });

  it('serializes tsx source and compiled tsc output directly without a page shim', () => {
    execFileSync(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', `
      import { chromium } from 'playwright';
      import assert from 'node:assert/strict';
      import { execFileSync } from 'node:child_process';
      import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
      import { tmpdir } from 'node:os';
      import { join } from 'node:path';
      import { pathToFileURL } from 'node:url';
      const browser = await chromium.launch();
      // Compile the current source even in a fresh checkout with no dist/ directory.
      const out = mkdtempSync(join(tmpdir(), 'caliper-dom-'));
      try {
        execFileSync(process.execPath, ['node_modules/typescript/bin/tsc', '-p', 'tsconfig.json',
          '--outDir', out, '--declaration', 'false', '--sourceMap', 'false']);
        writeFileSync(join(out, 'package.json'), '{"type":"module"}');
        const built = pathToFileURL(join(out, 'adapters/web/dom-extractor.js')).href;
        for (const path of ['./src/adapters/web/dom-extractor.ts', built]) {
          const { extractVisualAtomsInBrowser, unpackExtractedVisualAtomsResult } = await import(path);
          const page = await browser.newPage();
          await page.setContent('<button>Button</button>');
          const raw = await page.evaluate(extractVisualAtomsInBrowser, { returnJsonString: true });
          assert.equal(typeof raw, 'string');
          assert.equal(unpackExtractedVisualAtomsResult(raw).atoms.length, 1);
        }
      } finally {
        rmSync(out, { recursive: true, force: true });
        await browser.close();
      }
    `]);
  }, 20_000);
});
