import { createServer, type RequestListener, type Server } from 'node:http';
import { runInNewContext } from 'node:vm';
import { chromium, type Browser } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  decodeDynamic,
  type DynamicCollectOptions,
  type DynamicCollectResult,
} from '../../../src/adapters/web/extractor/wire/dynamic/decode.js';
import { compileTestBrowserEntry } from '../../support/browser-test-compiler.js';

describe('Track 2 IPC — Browser Dynamic Collector (null-prototype VM + unshimmed Chromium)', () => {
  const compiled = compileTestBrowserEntry<DynamicCollectOptions | undefined, DynamicCollectResult>(
    'src/adapters/web/extractor/page/dynamic/index.ts',
    'collectDynamic',
  );

  let browser: Browser;

  beforeAll(async () => {
    browser = await chromium.launch({ headless: true });
  }, 30_000);

  afterAll(async () => {
    await browser?.close();
  });

  it('compiles to a single genuine strict-mode function that runs in a null-prototype VM without toString spoofing', () => {
    const fn = compiled.fn;
    const text = Function.prototype.toString.call(fn);
    expect(Object.hasOwn(fn, 'toString')).toBe(false);
    expect(String(fn)).toBe(text);
    expect(text.startsWith('function collectDynamic(')).toBe(true);
    expect(text).not.toMatch(/__name|__vite_ssr|__esModule|createRequire/);

    // Execute inside an empty null-prototype VM (no DOM globals)
    const vmFn = runInNewContext(`(${text})`, Object.create(null), {
      timeout: 1500,
      contextCodeGeneration: { strings: false, wasm: false },
    }) as (opts?: DynamicCollectOptions) => DynamicCollectResult;
    expect(typeof vmFn).toBe('function');

    const emptyRes = vmFn({ includeStyles: true, includeLandmarks: true, includeMediaQueries: true });
    const decoded = decodeDynamic(JSON.stringify(emptyRes));
    expect(decoded.wireVersion).toBe(2);
    expect(decoded.styles?.targets).toEqual([]);
    expect(decoded.landmarks?.landmarks).toEqual([]);
    expect(decoded.mediaQueries?.criticalWidths).toEqual([]);
  });

  it('collects styles (with authored 1fr/100vw), landmarks (excluding open dialog), and @media ±1px in unshimmed Chromium with zero DOM writes', async () => {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await context.newPage();
    try {
      await page.setContent(`<!doctype html>
        <html lang="en">
          <head>
            <meta http-equiv="Content-Security-Policy" content="script-src 'none'">
            <style>
              * { box-sizing: border-box; }
              body { margin: 0; font-size: 16px; }
              .grid-box { display: grid; grid-template-columns: 240px 1fr; width: 100vw; }
              .grid-item { min-width: auto; }
              @media (min-width: 768px) and (max-width: 1024px) {
                .grid-box { padding: 8px; }
              }
              @media (width >= 600px) {
                main { padding: 12px; }
              }
            </style>
          </head>
          <body>
            <header id="site-header" style="height: 60px;">Header</header>
            <main id="site-main" style="min-height: 400px;">
              <div class="grid-box" id="grid-wrap">
                <div class="grid-item" id="target-item">
                  <button id="target-btn" type="button">Action</button>
                </div>
              </div>
            </main>
            <dialog open id="active-modal" style="width: 300px; height: 200px;">
              <nav id="modal-nav" style="height: 40px;">Modal Nav</nav>
            </dialog>
          </body>
        </html>`);

      // Observe DOM mutations during collectDynamic (via Playwright evaluate on clean page)
      const beforeCount = await page.evaluate(() => document.querySelectorAll('*').length);
      const rawResult = await page.evaluate(compiled.fn, {
        includeStyles: true,
        includeLandmarks: true,
        includeMediaQueries: true,
        targetSelectors: ['#target-btn', '#target-item'],
      });
      const afterCount = await page.evaluate(() => document.querySelectorAll('*').length);
      expect(afterCount).toBe(beforeCount);

      // Strict wire decode on both object and JSON string forms
      const decoded = decodeDynamic(rawResult);
      const decodedJson = decodeDynamic(JSON.stringify(rawResult));
      expect(decodedJson).toEqual(decoded);

      // 1. Style targets & ancestor chain with authored 1fr / 100vw preserved
      expect(decoded.styles).toBeDefined();
      expect(decoded.styles!.targets.length).toBe(2);
      const gridNode = decoded.styles!.nodes.find((n) => n.selector === '#grid-wrap');
      expect(gridNode).toBeDefined();
      expect(gridNode!.display).toBe('grid');
      expect(gridNode!.authoredGridTemplateColumns).toContain('1fr');
      expect(gridNode!.authoredWidth).toContain('100vw');

      // 2. Base-layer landmarks exclude open <dialog open>
      expect(decoded.landmarks).toBeDefined();
      const landmarkSels = decoded.landmarks!.landmarks.map((l) => l.selector);
      expect(landmarkSels).toContain('#site-header');
      expect(landmarkSels).toContain('#site-main');
      expect(landmarkSels).not.toContain('#modal-nav');

      // 3. @media ±1px critical widths (768/767, 1024/1025, 600/599)
      expect(decoded.mediaQueries).toBeDefined();
      expect(decoded.mediaQueries!.criticalWidths).toEqual(
        expect.arrayContaining([1025, 1024, 768, 767, 600, 599]),
      );
      expect(decoded.mediaQueries!.sheetsScanned).toBeGreaterThanOrEqual(1);
    } finally {
      await context.close();
    }
  });

  it('rejects malformed, dangling, sparse, or unknown-key dynamic wire payloads', () => {
    expect(() => decodeDynamic({ wireVersion: 1 })).toThrow(TypeError);
    expect(() => decodeDynamic({ wireVersion: 2, extraKey: true })).toThrow(TypeError);
    expect(() => decodeDynamic('{invalid json')).toThrow(TypeError);
    expect(() =>
      decodeDynamic({
        wireVersion: 2,
        styles: {
          targets: [{ selector: '#missing', ancestorSelectors: [] }],
          nodes: [],
          truncated: false,
          viewportScrollbar: {
            innerWidth: 1280,
            clientWidth: 1280,
            scrollbarWidthPx: 0,
            rootScrollbarGutter: '',
            rootOverflowY: '',
            bodyOverflowY: '',
          },
        },
      }),
    ).toThrow(/Dangling style target selector/);
    expect(() =>
      decodeDynamic({
        wireVersion: 2,
        mediaQueries: {
          criticalWidths: [768, 768],
          sheetsScanned: 1,
          skippedCrossOriginSheets: 0,
          rulesScanned: 1,
          truncated: false,
        },
      }),
    ).toThrow(/Duplicate critical width/);

    // Self-ancestor cycle (A -> A) rejected
    const sampleNode = (selector: string) => ({
      selector,
      tag: 'div',
      display: 'block',
      position: 'static',
      minWidth: 'auto',
      overflow: 'visible',
      overflowX: 'visible',
      overflowY: 'visible',
      flexShrink: '1',
      flexWrap: 'nowrap',
      flexDirection: 'row',
      gridTemplateColumns: 'none',
      lineHeight: '20px',
      paddingTop: '0px',
      paddingBottom: '0px',
      width: '100px',
      height: '40px',
      objectFit: 'fill',
      scrollbarGutter: 'auto',
      fontSize: '14px',
      scrollWidth: 100,
      clientWidth: 100,
      scrollHeight: 40,
      clientHeight: 40,
    });
    const baseSb = {
      innerWidth: 1280,
      clientWidth: 1280,
      scrollbarWidthPx: 0,
      rootScrollbarGutter: '',
      rootOverflowY: '',
      bodyOverflowY: '',
    };
    expect(() =>
      decodeDynamic({
        wireVersion: 2,
        styles: {
          targets: [{ selector: '#self', ancestorSelectors: ['#self'] }],
          nodes: [sampleNode('#self')],
          truncated: false,
          viewportScrollbar: baseSb,
        },
      }),
    ).toThrow(/cannot list itself as an ancestor/);

    // 2-node ancestor cycle (A -> B and B -> A) rejected
    expect(() =>
      decodeDynamic({
        wireVersion: 2,
        styles: {
          targets: [
            { selector: '#a', ancestorSelectors: ['#b'] },
            { selector: '#b', ancestorSelectors: ['#a'] },
          ],
          nodes: [sampleNode('#a'), sampleNode('#b')],
          truncated: false,
          viewportScrollbar: baseSb,
        },
      }),
    ).toThrow(/Cyclic style ancestor/);

    // Oversized > 2 MiB object payload (e.g. ~2.45 MB) rejected with RangeError
    const bigStr = 'x'.repeat(500);
    const hugeNodes = Array.from({ length: 500 }, (_, i) => ({
      ...sampleNode(`#n-${i}-${'a'.repeat(450)}`),
      display: bigStr,
      position: bigStr,
      minWidth: bigStr,
      overflow: bigStr,
      overflowX: bigStr,
      overflowY: bigStr,
      gridTemplateColumns: bigStr,
      width: bigStr,
      height: bigStr,
      authoredGridTemplateColumns: bigStr,
    }));
    expect(() =>
      decodeDynamic({
        wireVersion: 2,
        styles: {
          targets: [],
          nodes: hugeNodes,
          truncated: false,
          viewportScrollbar: baseSb,
        },
      }),
    ).toThrow(RangeError);

    // Round 2 Blocker 5: rulesScanned > 2000 (e.g. 80000) and sheets > 32 rejected!
    expect(() =>
      decodeDynamic({
        wireVersion: 2,
        mediaQueries: {
          criticalWidths: [768],
          sheetsScanned: 1,
          skippedCrossOriginSheets: 0,
          rulesScanned: 80000,
          truncated: false,
        },
      }),
    ).toThrow(TypeError);
    expect(() =>
      decodeDynamic({
        wireVersion: 2,
        mediaQueries: {
          criticalWidths: [768],
          sheetsScanned: 20,
          skippedCrossOriginSheets: 20,
          rulesScanned: 10,
          truncated: false,
        },
      }),
    ).toThrow(RangeError);
  });

  it('enforces Blocker 5 regressions: 1501-div walk truncation, inactive @media (max-width:400px) exclusion, html 10px 50rem===800px, and CORS stylesheet exclusion', async () => {
    // Spin up two distinct local HTTP origins so one serves the page and the other serves a CORS-readable CSS sheet
    const listenServer = (handler: RequestListener): Promise<{ server: Server; port: number }> =>
      new Promise((resolvePromise) => {
        const srv = createServer(handler);
        srv.listen(0, '127.0.0.1', () => {
          const addr = srv.address();
          resolvePromise({ server: srv, port: typeof addr === 'object' && addr ? addr.port : 0 });
        });
      });

    const corsCss = await listenServer((_req, res) => {
      res.writeHead(200, {
        'Content-Type': 'text/css',
        'Access-Control-Allow-Origin': '*',
      });
      res.end('@media (min-width: 913px) { #col { grid-template-columns: 1fr; } }');
    });

    const pageSrv = await listenServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      const divs = '<div></div>'.repeat(1501);
      res.end(`<!doctype html>
        <html>
          <head>
            <link rel="stylesheet" crossorigin="anonymous" href="http://localhost:${corsCss.port}/cross.css">
            <style>
              html { font-size: 10px; }
              #col { display: grid; grid-template-columns: 200px 200px; width: 120px; }
              /* Lower-specificity later rule MUST NOT overwrite higher-specificity #col! */
              body > div { grid-template-columns: 1fr 1fr; width: 100vw; }
              @media (max-width: 400px) {
                #col { grid-template-columns: 1fr; }
              }
              @media (min-width: 50rem) {
                body { margin: 0; }
              }
            </style>
          </head>
          <body>
            <div id="col"><span id="cell">Item</span></div>
            ${divs}
            <button id="late-btn" type="button">Late Button</button>
          </body>
        </html>`);
    });

    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await context.newPage();
    try {
      await page.goto(`http://127.0.0.1:${pageSrv.port}/`, { waitUntil: 'load' });

      // 1. Default walk with 1501 divs before #late-btn must report truncated=true honestly
      const walkRes = decodeDynamic(
        await page.evaluate(compiled.fn, {
          includeStyles: true,
          includeLandmarks: false,
          includeMediaQueries: true,
        }),
      );
      expect(walkRes.styles?.truncated).toBe(true);

      // 2. html { font-size: 10px } + @media (min-width: 50rem) -> 800 / 799 (NEVER 500!)
      expect(walkRes.mediaQueries?.criticalWidths).toEqual(expect.arrayContaining([800, 799]));
      expect(walkRes.mediaQueries?.criticalWidths).not.toContain(500);

      // 3. Cross-origin CORS-readable stylesheet (localhost vs 127.0.0.1) MUST be skipped!
      expect(walkRes.mediaQueries?.skippedCrossOriginSheets).toBeGreaterThanOrEqual(1);
      expect(walkRes.mediaQueries?.criticalWidths).not.toContain(913);

      // 4. At 1280px viewport, inactive @media (max-width: 400px) must NOT attribute authored 1fr to #col!
      const targetedRes = decodeDynamic(
        await page.evaluate(compiled.fn, {
          includeStyles: true,
          includeLandmarks: false,
          includeMediaQueries: false,
          targetSelectors: ['#cell'],
        }),
      );
      const colNode = targetedRes.styles?.nodes.find((n) => n.selector === '#col');
      expect(colNode).toBeDefined();
      expect(colNode!.authoredGridTemplateColumns).toBe('200px 200px');
      expect(colNode!.authoredGridTemplateColumns).not.toContain('1fr');
      expect(colNode!.authoredWidth).toBe('120px');
      expect(colNode!.authoredWidth).not.toContain('100vw');
    } finally {
      await context.close();
      await new Promise<void>((r) => pageSrv.server.close(() => r()));
      await new Promise<void>((r) => corsCss.server.close(() => r()));
    }
  }, 30_000);

  it('Round 3 Blocker 4: enforces CSS Cascade Level 5 @layer precedence (unlayered beats @layer #id) and excludes unmatched @container rules', async () => {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await context.newPage();
    try {
      await page.setContent(`<!doctype html>
        <html>
          <head>
            <style>
              /* Unlayered lower-specificity rule MUST beat higher-specificity @layer base #grid! */
              body > div.grid-host {
                display: grid;
                grid-template-columns: 200px;
                width: 120px;
              }
              @layer base {
                #grid {
                  grid-template-columns: 1fr;
                  width: 100vw;
                }
              }
              .cq-parent {
                container-type: inline-size;
                width: 600px;
              }
              /* Unmatched @container (container is 600px, not <= 100px) MUST be excluded! */
              @container (max-width: 100px) {
                #grid {
                  grid-template-columns: 1fr 1fr;
                  width: 100vw;
                }
              }
            </style>
          </head>
          <body>
            <div class="grid-host" id="grid"><span id="inner">Item</span></div>
            <div class="cq-parent"><div id="cq-child">CQ</div></div>
          </body>
        </html>`);

      const decoded = decodeDynamic(
        await page.evaluate(compiled.fn, {
          includeStyles: true,
          includeLandmarks: false,
          includeMediaQueries: false,
          targetSelectors: ['#inner'],
        }),
      );
      const gridNode = decoded.styles?.nodes.find((n) => n.selector === '#grid');
      expect(gridNode).toBeDefined();
      expect(gridNode!.authoredGridTemplateColumns).toBe('200px');
      expect(gridNode!.authoredWidth).toBe('120px');
    } finally {
      await context.close();
    }
  }, 30_000);
});
