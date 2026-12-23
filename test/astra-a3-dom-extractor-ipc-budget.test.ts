import { execFileSync } from 'node:child_process';
import { chromium, type Browser, type Page } from 'playwright';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { extractVisualAtomsInBrowser as extract } from '../src/adapters/web/programs/extractVisualAtomsInBrowser.js';
import { unpackExtractedVisualAtomsResult as unpack } from '../src/adapters/web/extractor/wire/decode.js';
import type { DomExtractResult } from '../src/adapters/web/extractor/wire/types.js';
import { evalLayerProbe, validateLayerProbeResult } from '../src/adapters/web/layer-probe/invoke.js';
import { runLayerBrowserProbe } from '../src/adapters/web/programs/runLayerBrowserProbe.js';
import { analyzeLayerAnchorRules } from '../src/core/layer-rules.js';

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

  async function largeFixture() {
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
    return { structured, json };
  }

  it('round trips 5k nodes and 1,200 atoms including shadow, RTL, multiline and occlusion evidence', async () => {
    const { structured, json } = await largeFixture();
    const baseline = await structured();
    const decoded = await json();
    expect(decoded.atoms).toHaveLength(1200);
    expect(decoded.atoms[0]).toMatchObject({ isRtl: true, text: expect.stringContaining('你好') });
    expect(decoded.atoms[0].textLineRects).toHaveLength(2);
    expect(decoded.opticalOcclusions?.length).toBeGreaterThan(0);
    expect(withoutTiming(decoded)).toEqual(withoutTiming(baseline));
  }, 30_000);

  it('reports isolated IPC timings with an opt-in performance threshold', async () => {
    const { structured, json } = await largeFixture();
    await structured();
    await json();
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
    // Shared CI hosts can be busy. Require the speedup only for a dedicated benchmark run.
    if (process.env.CALIPER_BENCH_IPC === '1') {
      expect(median(jsonTimes)).toBeLessThan(median(objectTimes) * 0.9);
    }
  }, 60_000);

  it.each([
    ['hidden', '<main hidden>' + '<span>hidden</span>'.repeat(15000) + '</main>', 'complete'],
    ['visibility', '<main style="visibility:hidden">' + '<span>hidden</span>'.repeat(15000) + '</main>', 'max-visibility-nodes'],
    ['svg', '<svg>' + '<path/>'.repeat(15000) + '</svg>', 'complete'],
  ])('bounds 15k %s descendants and retains all 60 visible siblings', async (_, prefix, stopReason) => {
    await page.setContent(prefix + button.repeat(60));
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
    expect(result.stats).toMatchObject({
      domNodesVisited: stopReason === 'complete' ? 61 : 317,
      budgetReached: stopReason !== 'complete', stopReason,
    });
    expect(result.atoms.map(item => item.tag)).toEqual(Array(60).fill('button'));
  });

  it.each(['fixed', 'absolute'])('retains %s descendants escaping a zero-size box', async position => {
    await page.setContent(`<div style="width:0;height:0;overflow:visible">
      <div style="position:${position};left:150px;top:100px">${button}${clipped}
        <img src="data:image/png;base64,aaa" width="90" height="40">
      </div></div>`);
    const result = unpack(await page.evaluate(extract<true>, { returnJsonString: true as const }));
    expect(result.atoms.map(item => item.tag)).toContain('button');
    expect(result.pageMeta?.containerOverflows?.[0].kind).toBe('silent-clip');
    expect(result.pageMeta?.distortedImages?.[0].broken).toBe(true);
  });

  it('skips decorative boxes before charging the silent-clip budget', async () => {
    const decoration = '<span style="display:inline-block;overflow:hidden;width:10px;height:10px"></span>';
    await page.setContent(decoration.repeat(120) + clipped);
    const result = unpack(await page.evaluate(extract, {}));
    expect(result.stats.clipScanned).toBe(1);
    expect(result.pageMeta?.containerOverflows?.[0].kind).toBe('silent-clip');
  });

  it('does not charge the clip budget for text hidden by a collapsed ancestor', async () => {
    const span = '<span style="display:inline-block;width:32px;height:20px;overflow:hidden">ab</span>';
    await page.setContent(`<div style="height:0;overflow:hidden">${span.repeat(120)}</div>${clipped}`);
    const result = unpack(await page.evaluate(extract, {}));
    expect(result.stats.clipScanned).toBe(1);
    expect(result.pageMeta?.containerOverflows).toMatchObject([{ kind: 'silent-clip', offenderSelector: 'p' }]);
  });

  it('finds HTML in SVG foreignObject without visiting graphical siblings', async () => {
    const html = button + clipped + '<img src="data:image/png;base64,aaa" width="90" height="40">';
    await page.setContent(`<svg width="300" height="300">
      ${'<rect/>'.repeat(15000)}
      <g><foreignObject width="200" height="250">${html}<div style="margin-top:260px">${html}</div></foreignObject></g>
      <g aria-hidden="true"><foreignObject width="200" height="250">${button}</foreignObject></g>
    </svg>`);
    const result = unpack(await page.evaluate(extract<true>, { returnJsonString: true as const }));
    expect(result.stats.domNodesVisited).toBe(10); // SVG + two foreignObjects + seven HTML nodes.
    expect(result.stats.stopReason).toBe('complete');
    expect(result.atoms.filter(item => item.tag === 'button')).toHaveLength(1);
    expect(result.pageMeta?.containerOverflows).toMatchObject([{ kind: 'silent-clip' }]);
    expect(result.pageMeta?.distortedImages).toMatchObject([{ broken: true }]);
  });

  it.each(['svg', 'g', 'foreignObject'])('isolates an SVG dialog rooted at %s from the base layer', async tag => {
    const dialog = (node: string) => node === tag ? 'role="dialog"' : '';
    await page.setContent(`<svg width="300" height="300" ${dialog('svg')}>
      <g ${dialog('g')}><foreignObject width="200" height="250" ${dialog('foreignObject')}>
        <button id="inside">Inside</button>
      </foreignObject></g>
    </svg><button id="outside">Outside</button>`);
    const buttons = async (rootSelector?: string) => {
      const result = unpack(await page.evaluate(extract, { excludeOverlays: true, rootSelector }));
      return result.atoms.filter(atom => atom.tag === 'button').map(atom => atom.selector);
    };
    expect(await buttons()).toEqual(['#outside']);
    await page.evaluate(runLayerBrowserProbe, { op: 'discover-initial-overlays', maxOverlays: 4 } as const);
    const selector = '[data-lrp-initial-overlay-idx="0"]';
    expect(await page.locator(selector).evaluate(el => el.localName)).toBe(tag);
    expect(await buttons()).toEqual(['#outside']);
    expect(await buttons(selector)).toEqual(['#inside']);
    // The discovery marker must still isolate a surface whose role changes.
    await page.locator(selector).evaluate(el => el.removeAttribute('role'));
    expect(await buttons()).toEqual(['#outside']);
  });

  it('charges nested foreignObjects once and retains the last button at a 100-node limit', async () => {
    const wrap = (html: string) =>
      `<svg width="120" height="80"><foreignObject width="120" height="80">${html}</foreignObject></svg>`;
    await page.setContent('<span></span>'.repeat(88) + wrap(wrap(button)).repeat(2) + '<button id="last">Last</button>');
    for (const options of [{}, { maxDomNodesVisited: 100 }]) {
      const result = unpack(await page.evaluate(extract, options));
      expect(result.stats).toMatchObject({
        domNodesVisited: 99, supplementalNodesVisited: 0, stopReason: 'complete', budgetReached: false,
      });
      expect(result.atoms.filter(atom => atom.tag === 'button')).toHaveLength(3);
      expect(result.atoms.at(-1)?.selector).toBe('#last');
    }
  });

  it('defers hidden foreignObject content while preserving visible overrides', async () => {
    await page.setContent(`<svg width="300" height="300" style="visibility:hidden">
      <foreignObject width="200" height="250">${clipped}${'<span>hidden</span>'.repeat(15000)}</foreignObject>
    </svg>${button.repeat(60)}`);
    const result = unpack(await page.evaluate(extract, {}));
    expect(result.stats.stopReason).toBe('max-visibility-nodes');
    expect(result.atoms.filter(item => item.tag === 'button')).toHaveLength(60);
    expect(result.pageMeta?.containerOverflows).toMatchObject([{ kind: 'silent-clip' }]);
  });

  it('keeps visible overrides and type ordinals through zero-size shadow hosts', async () => {
    await page.setContent(`<main style="visibility:hidden"><div id="host" style="width:0;height:0;visibility:visible"></div></main>`);
    await page.evaluate(html => {
      const shadow = document.querySelector('#host')!.attachShadow({ mode: 'open' });
      shadow.innerHTML = '<button hidden>ignored</button>' + html.repeat(2);
      shadow.insertBefore(document.createElementNS('http://www.w3.org/2000/svg', 'button'), shadow.firstChild);
    }, button);
    const result = unpack(await page.evaluate(extract, {}));
    expect(result.atoms.map(item => item.selector.split('>>> ').at(-1))).toEqual([
      'button:nth-of-type(2)', 'button:nth-of-type(3)',
    ]);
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

  it('requires the explicit string overload when opting into JSON in evaluate', async () => {
    // Compile-time contract only. Playwright otherwise silently infers an object here.
    if (false) {
      // @ts-expect-error A literal JSON request must not resolve to the object overload.
      await page.evaluate(extract, { maxAtoms: 1, returnJsonString: true });
    }
    const raw: string = await page.evaluate(extract<true>, { maxAtoms: 1, returnJsonString: true as const });
    expect(typeof raw).toBe('string');
    expect((await page.evaluate(extract, { maxAtoms: 1 })).atoms).toEqual([]);
  });

  it('preserves unknown evidence on legacy objects and rejects partial sampling stats', async () => {
    await page.setContent(button);
    const result = await page.evaluate(extract, {});
    const { domNodesVisited, prunedSubtrees, tableRowsSampled, virtualItemsSampled, extractTimeMs } = result.stats;
    const stats = { domNodesVisited, prunedSubtrees, tableRowsSampled, virtualItemsSampled, extractTimeMs };
    const legacy: DomExtractResult = { ...result, stats };
    expect(unpack(legacy)).toBe(legacy);
    expect(unpack(JSON.stringify(legacy)).stats).toStrictEqual(stats);
    expect(unpack(legacy).stats.stopReason).toBeUndefined();
    expect(unpack(legacy).stats.probedOpticalAtomIds).toBeUndefined();
    for (const patch of [{ budgetReached: false }, { stopReason: 'complete' }, { probedOpticalAtomIds: [] },
      { extractTimeMs: null }, { domNodesVisited: '1' }]) {
      expect(() => unpack(JSON.stringify({ ...legacy, stats: { ...stats, ...patch } }))).toThrow(/stats/);
    }
  });

  it('rejects stop reasons unsupported by the sampling counters', async () => {
    const empty = await page.evaluate(extract, {});
    expect(empty.stats.domNodesVisited).toBe(0);
    const { stats } = empty;
    for (const stopReason of ['max-atoms', 'max-dom-nodes', 'max-visibility-nodes'] as const) {
      expect(() => unpack({ ...empty, stats: { ...stats, stopReason, budgetReached: true } }))
        .toThrow(/stopReason.*(candidatesSampled|domNodesVisited)/);
    }
    for (const [stopReason, domNodesVisited] of [['max-dom-nodes', 99], ['max-visibility-nodes', 256]] as const) {
      expect(() => unpack({ ...empty, stats: { ...stats, stopReason, domNodesVisited, budgetReached: true } }))
        .toThrow(/stopReason.*domNodesVisited/);
    }
    expect(() => unpack({ ...empty, stats: { ...stats, budgetReached: true } })).toThrow(/budgetReached/);
    await page.setContent('<span></span>'.repeat(100));
    const capped = await page.evaluate(extract, { maxDomNodesVisited: 100 });
    expect(unpack(capped).stats.stopReason).toBe('max-dom-nodes');
    expect(() => unpack({ ...capped, stats: { ...capped.stats, budgetReached: false } })).toThrow(/budgetReached/);
  });

  it('rejects inconsistent geometry, counters and oversized collections by field name', async () => {
    await page.setContent(button);
    const result = await page.evaluate(extract, {});
    const item = result.atoms[0];
    for (const [field, value] of Object.entries({ width: -2, midX: 50000, midY: 50000, height: 1 })) {
      const rect = { ...item.rect, [field]: value };
      expect(() => unpack({ ...result, atoms: [{ ...item, rect }] })).toThrow(new RegExp('rect.*' + field));
      expect(() => unpack({ ...result, opticalOcclusions: [rect] })).toThrow(/opticalOcclusions/);
    }
    expect(() => unpack({ ...result, viewport: { width: 0, height: 0 } })).toThrow(/viewport/);
    expect(() => unpack({ ...result, atoms: Array(5001).fill(item) })).toThrow(/atoms.length/);
    expect(() => unpack({ ...result, opticalOcclusions: Array(65).fill(item.rect) })).toThrow(/opticalOcclusions/);
    for (const [field, value] of Object.entries({
      candidatesSampled: 0, domNodesVisited: 100001, supplementalNodesVisited: 513, signalNodesIndexed: 100513,
      tableRowsSampled: 100001, virtualItemsSampled: 100001, prunedSubtrees: 100513,
      textNodesScanned: 181, clipScanned: 121, probedOpticalAtomIds: Array(121).fill(item.id),
    })) {
      expect(() => unpack({ ...result, stats: { ...result.stats, [field]: value } })).toThrow(new RegExp(field));
    }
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

  it('serializes tsx source and compiled linked output directly without a page shim', () => {
    execFileSync(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', `
      import { chromium } from 'playwright';
      import assert from 'node:assert/strict';
      import { execFileSync } from 'node:child_process';
      import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
      import { tmpdir } from 'node:os';
      import { join } from 'node:path';
      import { pathToFileURL } from 'node:url';
      const browser = await chromium.launch();
      // Build into a fresh isolated temp outDir even in a checkout with no dist/ directory.
      const root = mkdtempSync(join(tmpdir(), 'caliper-dom-'));
      const out = join(root, 'dist');
      try {
        execFileSync(process.execPath, ['scripts/build-linked.mjs', '--outDir', out]);
        writeFileSync(join(root, 'package.json'), '{"type":"module"}');
        const builtEntry = pathToFileURL(join(out, 'adapters/web/programs/extractVisualAtomsInBrowser.js')).href;
        const builtDecode = pathToFileURL(join(out, 'adapters/web/extractor/wire/decode.js')).href;
        for (const [entryPath, decodePath] of [
          ['./src/adapters/web/programs/extractVisualAtomsInBrowser.ts', './src/adapters/web/extractor/wire/decode.ts'],
          [builtEntry, builtDecode],
        ]) {
          const { extractVisualAtomsInBrowser } = await import(entryPath);
          const { unpackExtractedVisualAtomsResult } = await import(decodePath);
          const page = await browser.newPage();
          await page.setContent('<button>Button</button>');
          const raw = await page.evaluate(extractVisualAtomsInBrowser, { returnJsonString: true });
          assert.equal(typeof raw, 'string');
          assert.equal(unpackExtractedVisualAtomsResult(raw).atoms.length, 1);
          assert.equal(unpackExtractedVisualAtomsResult(raw).webTargets, undefined);
          const targets = await page.evaluate(extractVisualAtomsInBrowser, { includeWebTargets: true, returnJsonString: true });
          assert.equal(unpackExtractedVisualAtomsResult(targets).webTargets.length, 1);
        }
      } finally {
        rmSync(root, { recursive: true, force: true });
        await browser.close();
      }
    `]);
  }, 20_000);

  it('keeps stats.samplingTruncated explicitly boolean false on both object and JSON wire', async () => {
    await page.setContent(button);
    const objRes = await page.evaluate(extract, {});
    const jsonRaw = await page.evaluate(extract<true>, { returnJsonString: true as const });
    expect(typeof jsonRaw).toBe('string');
    const jsonParsed = JSON.parse(jsonRaw) as Record<string, unknown>;
    const objStats = objRes.stats as unknown as Record<string, unknown>;
    const jsonStats = jsonParsed.stats as Record<string, unknown>;

    expect(Object.hasOwn(objStats, 'samplingTruncated')).toBe(true);
    expect(objStats.samplingTruncated).toBe(false);
    expect(Object.hasOwn(jsonStats, 'samplingTruncated')).toBe(true);
    expect(jsonStats.samplingTruncated).toBe(false);
    expect(Object.keys(objStats).sort()).toEqual(Object.keys(jsonStats).sort());
    expect(unpack(objRes).stats.samplingTruncated).toBe(false);
    expect(unpack(jsonRaw).stats.samplingTruncated).toBe(false);
  });

  it('rejects own accessor descriptors and own Symbol keys on direct JS IPC objects without invoking getters', async () => {
    await page.setContent(button);
    const valid = await page.evaluate(extract, {});

    let statsGetterCalled = false;
    const withStatsGetter = {
      ...valid,
      stats: Object.defineProperty({ ...valid.stats }, 'extractTimeMs', {
        enumerable: true,
        configurable: true,
        get() {
          statsGetterCalled = true;
          return 0;
        },
      }),
    };
    expect(() => unpack(withStatsGetter as unknown as DomExtractResult)).toThrow(/Accessor property/);
    expect(statsGetterCalled).toBe(false);

    let rootGetterCalled = false;
    const withRootGetter = Object.defineProperty({ ...valid }, 'atoms', {
      enumerable: true,
      configurable: true,
      get() {
        rootGetterCalled = true;
        return valid.atoms;
      },
    });
    expect(() => unpack(withRootGetter as unknown as DomExtractResult)).toThrow(/Accessor property/);
    expect(rootGetterCalled).toBe(false);

    const sym = Symbol('x');
    const withRootSymbol = { ...valid, [sym]: 1 };
    expect(() => unpack(withRootSymbol as unknown as DomExtractResult)).toThrow(/symbol/i);

    const withStatsSymbol = { ...valid, stats: { ...valid.stats, [sym]: 1 } };
    expect(() => unpack(withStatsSymbol as unknown as DomExtractResult)).toThrow(/symbol/i);

    // Hardening: sparse holes, custom array prototypes with index-0 getters, and extra array properties
    // must be rejected without ever invoking any prototype or own getter.
    let protoGetterCalled = false;
    class EvilArray extends Array<unknown> {}
    Object.defineProperty(EvilArray.prototype, 0, {
      configurable: true,
      get() {
        protoGetterCalled = true;
        return valid.atoms[0];
      },
    });
    const evilAtoms = new EvilArray(1);
    expect(() =>
      unpack({ ...valid, atoms: evilAtoms } as unknown as DomExtractResult),
    ).toThrow(/Non-plain array prototype/);
    expect(protoGetterCalled).toBe(false);

    const sparseAtoms = new Array(1);
    expect(() =>
      unpack({ ...valid, atoms: sparseAtoms } as unknown as DomExtractResult),
    ).toThrow(/Sparse array hole/);

    const extraPropAtoms = Object.assign([...valid.atoms], { extra: 1 });
    expect(() =>
      unpack({ ...valid, atoms: extraPropAtoms } as unknown as DomExtractResult),
    ).toThrow(/Unexpected extra property/);

    const symAtoms = [...valid.atoms];
    (symAtoms as unknown as Record<symbol, unknown>)[sym] = 1;
    expect(() =>
      unpack({ ...valid, atoms: symAtoms } as unknown as DomExtractResult),
    ).toThrow(/symbol/i);
  });

  it('preserves 064fb1a trigger-shell anchor rect for transparent combobox next to a 40px button inside a 220x40 bordered shell', async () => {
    await page.setViewportSize({ width: 800, height: 600 });
    await page.setContent(`<!doctype html>
      <style>
        * { box-sizing: border-box; margin: 0; padding: 0; }
        body { padding: 8px; }
        .shell {
          display: flex;
          align-items: center;
          width: 220px;
          height: 40px;
          border: 1px solid #cbd5e1;
          padding: 7px;
          background: #fff;
        }
        input[role="combobox"] {
          width: 150px;
          height: 24px;
          border: none;
          background: transparent;
          outline: none;
        }
        .action {
          width: 40px;
          height: 24px;
          margin-left: auto;
        }
        [role="listbox"] {
          position: fixed;
          left: 16px;
          top: 44px;
          width: 150px;
          height: 80px;
          background: #fff;
          border: 1px solid #cbd5e1;
        }
      </style>
      <div class="shell">
        <input id="combo" role="combobox" aria-expanded="true" aria-controls="lb" />
        <button class="action" type="button">Go</button>
      </div>
      <div id="lb" role="listbox"><div role="option">Alpha</div></div>
    `);

    const located = await evalLayerProbe(page, {
      op: 'locate-surface',
      triggerSelector: '#combo',
      explicitSurfaceSelector: '#lb',
      expectedKind: 'dropdown',
      depth: 0,
    });
    expect(located.found).toBe(true);
    expect(located.triggerRect).toMatchObject({ left: 16, top: 16, width: 150, height: 24 });
    expect(located.surfaceRect).toMatchObject({ left: 16, top: 44, width: 150, height: 80 });

    const { findings } = analyzeLayerAnchorRules(
      {
        id: 'layer-1',
        kind: 'dropdown',
        label: 'combo',
        index: 1,
        anchor: {
          triggerRect: located.triggerRect,
          surfaceRect: located.surfaceRect!,
        },
      },
      { width: 800, height: 600 },
    );
    expect(findings.filter((f) => f.rule === 'popover-anchor-gap' || f.rule === 'popover-anchor-misalign')).toEqual([]);
  });

  it('preserves 064fb1a trigger-shell anchor rect for oklab(0% 0 0 / 0) combobox next to a 32px button inside a 220x40 bordered shell', async () => {
    await page.setViewportSize({ width: 800, height: 600 });
    await page.setContent(`<!doctype html>
      <style>
        * { box-sizing: border-box; margin: 0; padding: 0; }
        body { padding: 8px; }
        .shell {
          display: flex;
          align-items: center;
          width: 220px;
          height: 40px;
          border: 1px solid #cbd5e1;
          padding: 7px;
          background: #fff;
        }
        input[role="combobox"] {
          width: 150px;
          height: 24px;
          border: none;
          background: oklab(0% 0 0 / 0);
          outline: none;
        }
        .action {
          width: 32px;
          height: 24px;
          margin-left: auto;
        }
        [role="listbox"] {
          position: fixed;
          left: 16px;
          top: 44px;
          width: 150px;
          height: 80px;
          background: #fff;
          border: 1px solid #cbd5e1;
        }
      </style>
      <div class="shell">
        <input id="combo" role="combobox" aria-expanded="true" aria-controls="lb" />
        <button class="action" type="button">v</button>
      </div>
      <div id="lb" role="listbox"><div role="option">Alpha</div></div>
    `);

    const located = await evalLayerProbe(page, {
      op: 'locate-surface',
      triggerSelector: '#combo',
      explicitSurfaceSelector: '#lb',
      expectedKind: 'dropdown',
      depth: 0,
    });
    expect(located.found).toBe(true);
    expect(located.triggerRect).toMatchObject({ left: 16, top: 16, width: 150, height: 24 });
    expect(located.surfaceRect).toMatchObject({ left: 16, top: 44, width: 150, height: 80 });

    const { findings } = analyzeLayerAnchorRules(
      {
        id: 'layer-1',
        kind: 'dropdown',
        label: 'combo',
        index: 1,
        anchor: {
          triggerRect: located.triggerRect,
          surfaceRect: located.surfaceRect!,
        },
      },
      { width: 800, height: 600 },
    );
    expect(findings.filter((f) => f.rule === 'popover-anchor-gap' || f.rule === 'popover-anchor-misalign')).toEqual([]);
  });

  it('validates runLayerBrowserProbe results per op and rejects malformed payloads', () => {
    const validRect = { left: 16, top: 44, right: 166, bottom: 124, width: 150, height: 80, midX: 91, midY: 84 };
    expect(validateLayerProbeResult('is-surface-visible', true)).toBe(true);
    expect(() => validateLayerProbeResult('is-surface-visible', 'yes')).toThrow(TypeError);
    expect(validateLayerProbeResult('cleanup', undefined)).toBeUndefined();
    expect(() => validateLayerProbeResult('cleanup', {})).toThrow(TypeError);
    expect(validateLayerProbeResult('locate-surface', { found: false })).toEqual({ found: false });
    expect(
      validateLayerProbeResult('locate-surface', {
        found: true,
        surfaceSelector: '#lb',
        surfaceRect: validRect,
      }),
    ).toMatchObject({ found: true, surfaceSelector: '#lb', surfaceRect: validRect });
    expect(() => validateLayerProbeResult('locate-surface', { found: true })).toThrow(TypeError);
    expect(() =>
      validateLayerProbeResult('locate-surface', {
        found: true,
        surfaceSelector: '   ',
        surfaceRect: validRect,
      }),
    ).toThrow(TypeError);
    expect(() =>
      validateLayerProbeResult('locate-surface', {
        found: true,
        surfaceSelector: '#lb',
      }),
    ).toThrow(TypeError);
    expect(() => validateLayerProbeResult('locate-surface', { found: 'yes' })).toThrow(TypeError);
    expect(() => validateLayerProbeResult('read-state', { url: 'http://x' })).toThrow(TypeError);
    const sym = Symbol('probe');
    expect(() => validateLayerProbeResult('mark-preexisting', { [sym]: 1 })).toThrow(/symbol/i);
  });
});
