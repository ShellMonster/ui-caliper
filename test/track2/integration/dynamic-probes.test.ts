import { createServer, type RequestListener, type Server } from 'node:http';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, type Browser } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runFocusProbe } from '../../../src/adapters/web/dynamic/focus.js';
import { runOverlayScrollLockShiftProbe } from '../../../src/adapters/web/dynamic/lock-shift.js';
import { runResponsiveSweep } from '../../../src/adapters/web/dynamic/sweep.js';
import type {
  DynamicCollectOptions,
  DynamicCollectResult,
} from '../../../src/adapters/web/extractor/wire/dynamic/decode.js';
import { handleDiff } from '../../../src/interfaces/mcp/diff/handle.js';
import { McpInvalidParamsError } from '../../../src/interfaces/mcp/protocol.js';
import { compileTestBrowserEntry } from '../../support/browser-test-compiler.js';
import { makeBoxRect } from '../../support/step-b-fixtures.js';

describe('Track 2 Integration — Real Chromium Dynamic Probes', () => {
  const compiledDynamic = compileTestBrowserEntry<
    DynamicCollectOptions | undefined,
    DynamicCollectResult
  >('src/adapters/web/extractor/page/dynamic/index.ts', 'collectDynamic');

  let browser: Browser;

  beforeAll(async () => {
    browser = await chromium.launch({ headless: true });
  }, 30_000);

  afterAll(async () => {
    await browser?.close();
  });

  it('CDP :focus-visible A/B/A\' probe keeps inset outline-offset -2px 0-FP, catches real clipped outward ring, fires ZERO focus events, and cleans up in finally', async () => {
    const context = await browser.newContext({ viewport: { width: 800, height: 400 } });
    const page = await context.newPage();
    try {
      await page.setContent(`<!doctype html>
        <html>
          <head>
            <style>
              body { margin: 24px; background: #ffffff; font-family: sans-serif; }
              .clip-wrap {
                overflow: hidden;
                width: 140px;
                height: 40px;
                margin-bottom: 32px;
                background: #ffffff;
              }
              .btn {
                display: block;
                width: 140px;
                height: 40px;
                border: 1px solid #cbd5e1;
                background: #f8fafc;
                color: #0f172a;
                font-size: 14px;
                margin: 0;
                padding: 0;
              }
              /* Inset focus ring strictly inside target bounds -> 0 FP even flush with overflow:hidden */
              #btn-inset:focus-visible {
                outline: 3px solid #2563eb;
                outline-offset: -3px;
              }
              /* Outward focus ring clipped on bottom by flush overflow:hidden wrapper -> TP */
              .clip-wrap-outward {
                box-sizing: border-box;
                overflow: hidden;
                width: 160px;
                height: 50px;
                padding: 10px 10px 0 10px;
                background: #ffffff;
              }
              #btn-clipped {
                width: 140px;
                height: 40px;
              }
              #btn-clipped:focus-visible {
                outline: 4px solid #dc2626;
                outline-offset: 2px;
              }
            </style>
          </head>
          <body>
            <div class="clip-wrap" id="wrap-inset">
              <button class="btn" id="btn-inset" type="button">Inset Safe</button>
            </div>
            <div class="clip-wrap-outward" id="wrap-clipped">
              <button class="btn" id="btn-clipped" type="button">Clipped Bottom</button>
            </div>
            <script>
              window.__focusEvents = 0;
              document.addEventListener('focus', () => { window.__focusEvents++; }, true);
              document.addEventListener('focusin', () => { window.__focusEvents++; }, true);
            </script>
          </body>
        </html>`);

      const rects = await page.evaluate(() => {
        const read = (sel: string) => {
          const r = document.querySelector(sel)!.getBoundingClientRect();
          return { left: r.left, top: r.top, width: r.width, height: r.height };
        };
        return {
          insetBtn: read('#btn-inset'),
          insetWrap: read('#wrap-inset'),
          clippedBtn: read('#btn-clipped'),
          clippedWrap: read('#wrap-clipped'),
        };
      });

      const res = await runFocusProbe(page, {
        viewport: { width: 800, height: 400 },
        lang: 'en',
        targets: [
          {
            selector: '#btn-inset',
            targetRect: makeBoxRect(
              rects.insetBtn.left,
              rects.insetBtn.top,
              rects.insetBtn.width,
              rects.insetBtn.height,
            ),
            clipAncestorRect: makeBoxRect(
              rects.insetWrap.left,
              rects.insetWrap.top,
              rects.insetWrap.width,
              rects.insetWrap.height,
            ),
          },
          {
            selector: '#btn-clipped',
            targetRect: makeBoxRect(
              rects.clippedBtn.left,
              rects.clippedBtn.top,
              rects.clippedBtn.width,
              rects.clippedBtn.height,
            ),
            clipAncestorRect: makeBoxRect(
              rects.clippedWrap.left,
              rects.clippedWrap.top,
              rects.clippedWrap.width,
              rects.clippedWrap.height,
            ),
          },
        ],
      });

      expect(res.probedCount).toBe(2);

      const insetEval = res.evaluations.find((e) => e.selector === '#btn-inset')!;
      expect(insetEval.state).toBe('verified-clean');
      expect(insetEval.clipFinding).toBeUndefined();

      const clippedEval = res.evaluations.find((e) => e.selector === '#btn-clipped')!;
      expect(clippedEval.state).toBe('clipped');
      expect(clippedEval.clippedEdges).toContain('bottom');
      expect(clippedEval.clipFinding?.rule).toBe('focus-ring-clipped');
      expect(clippedEval.clipFinding?.axis).toBe('spacing');

      // Verify ZERO focus/focusin side effects and activeElement untouched
      const sideEffects = await page.evaluate(() => ({
        focusEvents: (window as unknown as { __focusEvents: number }).__focusEvents,
        activeTag: document.activeElement?.tagName ?? '',
        stillFocusedInset: document.querySelector('#btn-inset')!.matches(':focus-visible'),
        stillFocusedClipped: document.querySelector('#btn-clipped')!.matches(':focus-visible'),
      }));
      expect(sideEffects.focusEvents).toBe(0);
      expect(sideEffects.activeTag).toBe('BODY');
      expect(sideEffects.stillFocusedInset).toBe(false);
      expect(sideEffects.stillFocusedClipped).toBe(false);
    } finally {
      await context.close();
    }
  }, 30_000);

  it('single-page reload-free Responsive Sweep catches a 768px small-range fracture missed at 1280px and 375px', async () => {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await context.newPage();
    try {
      await page.setContent(`<!doctype html>
        <html>
          <head>
            <style>
              * { box-sizing: border-box; }
              body { margin: 0; font-family: sans-serif; background: #fff; }
              main { width: 100%; padding: 16px; }
              .card {
                width: 100%;
                padding: 16px;
                background: #f1f5f9;
                border: 1px solid #cbd5e1;
                border-radius: 8px;
              }
              /* Only fractures in the narrow tablet band around 768px! Clean at 1280px and 375px. */
              @media (min-width: 720px) and (max-width: 820px) {
                .card {
                  width: 920px;
                }
              }
            </style>
          </head>
          <body>
            <main>
              <section class="card" id="responsive-card">
                <h1>Responsive Sweep Fixture</h1>
                <p>Clean on desktop (1280px) and mobile (375px), overflows at 768px.</p>
              </section>
            </main>
            <script>
              window.__sweepSessionToken = 'no-reload-token-768';
            </script>
          </body>
        </html>`);

      const sweep = await runResponsiveSweep(page, {
        height: 800,
        baseWidths: [1280, 1024, 768, 430, 375],
        maxWidths: 10,
        settleMs: 30,
        lang: 'en',
        collectDynamicFn: compiledDynamic.fn,
      });

      // Zero reload confirmed: page JS token survived the entire sweep
      const tokenAfter = await page.evaluate(
        () => (window as unknown as { __sweepSessionToken: string }).__sweepSessionToken,
      );
      expect(tokenAfter).toBe('no-reload-token-768');

      // Viewport cleanly restored to original 1280x800 in finally
      expect(page.viewportSize()).toEqual({ width: 1280, height: 800 });

      // Sliding window keeps at most 3 adjacent bounded summaries (never all 9+ widths!)
      expect(sweep.trailingWindowSize).toBeLessThanOrEqual(3);
      expect(sweep.summaries.length).toBeLessThanOrEqual(3);
      expect(sweep.analysis.widthsEvaluated.length).toBeGreaterThanOrEqual(5);

      // @media ±1px breakpoints (720/719, 820/821) discovered
      expect(sweep.mediaWidthsDiscovered).toEqual(expect.arrayContaining([820, 720]));

      // Caught small-range fracture at 768px (clean at wider & narrower widths)
      expect(sweep.analysis.fractures.length).toBeGreaterThanOrEqual(1);
      const frac768 = sweep.analysis.fractures.find((f) => f.affectedWidth === 768);
      expect(frac768).toBeDefined();
      expect(frac768!.horizontalOverflowPx).toBeGreaterThan(100);
      expect(frac768!.widerCleanWidth).toBeGreaterThan(820);
      expect(frac768!.narrowerCleanWidth).toBeLessThan(720);
    } finally {
      await context.close();
    }
  }, 30_000);

  it('overlay-scroll-lock-shift detects horizontal shift on missing scrollbar-gutter and stays clean when scrollbar-gutter is stable', async () => {
    const context = await browser.newContext({ viewport: { width: 1000, height: 600 } });
    const page = await context.newPage();
    try {
      // Simulate classic scrollbar width via styled scrollbar & body overflow:hidden toggle
      await page.setContent(`<!doctype html>
        <html>
          <head>
            <style>
              ::-webkit-scrollbar { width: 16px; }
              ::-webkit-scrollbar-thumb { background: #94a3b8; }
              body { margin: 0; min-height: 1600px; }
              header, main {
                width: 720px;
                margin: 0 auto;
                background: #f1f5f9;
                padding: 16px;
              }
              main { min-height: 900px; margin-top: 12px; }
              body.locked { overflow: hidden; }
              dialog { width: 320px; padding: 16px; }
            </style>
          </head>
          <body>
            <header id="top-hdr">Header</header>
            <main id="main-pane">Main Content</main>
            <dialog id="modal">Modal Dialog</dialog>
          </body>
        </html>`);

      const resShift = await runOverlayScrollLockShiftProbe(page, {
        lang: 'en',
        collectDynamicFn: compiledDynamic.fn,
        openOverlay: async () => {
          await page.evaluate(() => {
            document.body.classList.add('locked');
            (document.querySelector('#modal') as HTMLDialogElement).showModal();
          });
        },
        closeOverlay: async () => {
          await page.evaluate(() => {
            document.body.classList.remove('locked');
            (document.querySelector('#modal') as HTMLDialogElement).close();
          });
        },
      });

      // On platforms/Chromium configs where classic 16px scrollbar renders, scrollbarDeltaPx > 0 and shift is detected
      if (resShift.before.scrollbarWidthPx >= 4) {
        expect(resShift.comparison.detected).toBe(true);
        expect(resShift.comparison.maxShiftPx).toBeGreaterThanOrEqual(4);
      } else {
        // Overlay scrollbars (0px gutter) produce 0 shift -> must NOT false-positive
        expect(resShift.comparison.detected).toBe(false);
      }

      // Now add scrollbar-gutter: stable -> MUST be 0 FP even with classic scrollbar
      await page.addStyleTag({ content: 'html { scrollbar-gutter: stable; }' });
      const resStable = await runOverlayScrollLockShiftProbe(page, {
        lang: 'en',
        collectDynamicFn: compiledDynamic.fn,
        openOverlay: async () => {
          await page.evaluate(() => {
            document.body.classList.add('locked');
            (document.querySelector('#modal') as HTMLDialogElement).showModal();
          });
        },
        closeOverlay: async () => {
          await page.evaluate(() => {
            document.body.classList.remove('locked');
            (document.querySelector('#modal') as HTMLDialogElement).close();
          });
        },
      });
      expect(resStable.comparison.detected).toBe(false);
    } finally {
      await context.close();
    }
  }, 30_000);

  it('enforces DPR 2 pixel budget without explicit scaleFactor and blocks symlink baseline overwrite in handleDiff', async () => {
    // 1. DPR 2 context with maxTotalPixels=25_000 must detect DPR 2 and NEVER capture 86,400 pixels!
    const context = await browser.newContext({
      viewport: { width: 400, height: 200 },
      deviceScaleFactor: 2,
    });
    const page = await context.newPage();
    try {
      await page.setContent(`<!doctype html>
        <html>
          <body style="margin:20px;background:#fff;">
            <button id="b1" style="width:100px;height:40px;">One</button>
          </body>
        </html>`);
      const rect = await page.evaluate(() => {
        const r = document.querySelector('#b1')!.getBoundingClientRect();
        return { left: r.left, top: r.top, width: r.width, height: r.height };
      });
      // At DPR 2, clip is 120x60 logical = 240x120 physical = 28,800 * 3 = 86,400 physical pixels > 25,000 cap!
      // Even when caller explicitly passes scaleFactor: 1, DPR 2 budget MUST still be enforced!
      const res = await runFocusProbe(page, {
        viewport: { width: 400, height: 200 },
        scaleFactor: 1,
        maxTotalPixels: 25_000,
        targets: [
          {
            selector: '#b1',
            targetRect: makeBoxRect(rect.left, rect.top, rect.width, rect.height),
          },
        ],
      });
      expect(res.effectiveScaleFactor).toBe(2);
      expect(res.totalPixelsCaptured).toBeLessThanOrEqual(25_000);
      expect(res.probedCount).toBe(0);
      expect(res.truncated).toBe(true);

      // Round 2 Blocker 4 in real DPR 2 Chromium:
      // 1px outer ring in 1px top / 2px other padding -> verified-clean (0 FP)
      // 3px outer ring in 2px padding all 4 sides -> clipped on all 4 sides!
      await page.setContent(`<!doctype html>
        <html>
          <head>
            <style>
              * { box-sizing: border-box; }
              body { margin: 20px; background: #fff; }
              #w1 { overflow: hidden; padding: 1px 2px 2px 2px; width: 104px; height: 43px; margin-bottom: 16px; }
              #w3 { overflow: hidden; padding: 2px; width: 104px; height: 44px; }
              button { display: block; width: 100px; height: 40px; margin: 0; border: 0; background: #e2e8f0; }
              #btn1:focus-visible { outline: 1px solid #2563eb; outline-offset: 0; }
              #btn3:focus-visible { outline: 3px solid #dc2626; outline-offset: 0; }
            </style>
          </head>
          <body>
            <div id="w1"><button id="btn1" type="button">1px</button></div>
            <div id="w3"><button id="btn3" type="button">3px</button></div>
          </body>
        </html>`);
      const r2 = await page.evaluate(() => {
        const read = (sel: string) => {
          const r = document.querySelector(sel)!.getBoundingClientRect();
          return { left: r.left, top: r.top, width: r.width, height: r.height };
        };
        return { w1: read('#w1'), b1: read('#btn1'), w3: read('#w3'), b3: read('#btn3') };
      });
      const focusR2 = await runFocusProbe(page, {
        viewport: { width: 400, height: 200 },
        targets: [
          {
            selector: '#btn1',
            targetRect: makeBoxRect(r2.b1.left, r2.b1.top, r2.b1.width, r2.b1.height),
            clipAncestorRect: makeBoxRect(r2.w1.left, r2.w1.top, r2.w1.width, r2.w1.height),
          },
          {
            selector: '#btn3',
            targetRect: makeBoxRect(r2.b3.left, r2.b3.top, r2.b3.width, r2.b3.height),
            clipAncestorRect: makeBoxRect(r2.w3.left, r2.w3.top, r2.w3.width, r2.w3.height),
          },
        ],
      });
      expect(focusR2.evaluations.find((e) => e.selector === '#btn1')?.state).toBe('verified-clean');
      const e3 = focusR2.evaluations.find((e) => e.selector === '#btn3')!;
      expect(e3.state).toBe('clipped');
      expect(e3.clippedEdges).toEqual(['top', 'bottom', 'left', 'right']);

      // Round 3 Blocker 3 in real DPR 2 Chromium:
      // 1. Permanent `box-shadow: 0 0 0 6px transparent` + intact 1px focus ring inside 2px padding -> verified-clean (0 FP!)
      // 2. One-sided focus `box-shadow: 0 4px 0 black` inside 2px padding -> clipped ONLY on ['bottom'] (NOT all 4 sides!)
      await page.setContent(`<!doctype html>
        <html>
          <head>
            <style>
              * { box-sizing: border-box; }
              body { margin: 20px; background: #fff; }
              .wrap2 { overflow: hidden; padding: 2px; width: 104px; height: 44px; margin-bottom: 16px; }
              button { display: block; width: 100px; height: 40px; margin: 0; border: 0; background: #e2e8f0; }
              #btn-trans { box-shadow: 0 0 0 6px transparent; }
              #btn-trans:focus-visible { outline: 1px solid #2563eb; outline-offset: 0; }
              #btn-bottom:focus-visible { outline: none; box-shadow: 0 4px 0 black; }
            </style>
          </head>
          <body>
            <div class="wrap2" id="wt"><button id="btn-trans" type="button">Trans</button></div>
            <div class="wrap2" id="wb"><button id="btn-bottom" type="button">Bottom</button></div>
          </body>
        </html>`);
      const r3 = await page.evaluate(() => {
        const read = (sel: string) => {
          const r = document.querySelector(sel)!.getBoundingClientRect();
          return { left: r.left, top: r.top, width: r.width, height: r.height };
        };
        return { wt: read('#wt'), bt: read('#btn-trans'), wb: read('#wb'), bb: read('#btn-bottom') };
      });
      const focusR3 = await runFocusProbe(page, {
        viewport: { width: 400, height: 200 },
        targets: [
          {
            selector: '#btn-trans',
            targetRect: makeBoxRect(r3.bt.left, r3.bt.top, r3.bt.width, r3.bt.height),
            clipAncestorRect: makeBoxRect(r3.wt.left, r3.wt.top, r3.wt.width, r3.wt.height),
          },
          {
            selector: '#btn-bottom',
            targetRect: makeBoxRect(r3.bb.left, r3.bb.top, r3.bb.width, r3.bb.height),
            clipAncestorRect: makeBoxRect(r3.wb.left, r3.wb.top, r3.wb.width, r3.wb.height),
          },
        ],
      });
      expect(focusR3.evaluations.find((e) => e.selector === '#btn-trans')?.state).toBe('verified-clean');
      const eBottom = focusR3.evaluations.find((e) => e.selector === '#btn-bottom')!;
      expect(eBottom.state).toBe('clipped');
      expect(eBottom.clippedEdges).toEqual(['bottom']);
    } finally {
      await context.close();
    }

    // 1b. Round 2 Blocker 5: uninjected default runResponsiveSweep excludes CORS stylesheet & evaluates 50rem===800px!
    const listen = (handler: RequestListener): Promise<{ server: Server; port: number }> =>
      new Promise((resolvePromise) => {
        const srv = createServer(handler);
        srv.listen(0, '127.0.0.1', () => {
          const addr = srv.address();
          resolvePromise({ server: srv, port: typeof addr === 'object' && addr ? addr.port : 0 });
        });
      });
    const corsSrv = await listen((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/css', 'Access-Control-Allow-Origin': '*' });
      res.end('@media (min-width: 1144px) { body { color: #111; } }');
    });
    const htmlSrv = await listen((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html><html><head>
        <link rel="stylesheet" crossorigin="anonymous" href="http://localhost:${corsSrv.port}/x.css">
        <style>html { font-size: 10px; } @media (min-width: 50rem) { main { padding: 8px; } }</style>
      </head><body><main><button>OK</button></main></body></html>`);
    });
    const ctxSweep = await browser.newContext({ viewport: { width: 1280, height: 700 } });
    const pageSweep = await ctxSweep.newPage();
    try {
      await pageSweep.goto(`http://127.0.0.1:${htmlSrv.port}/`, { waitUntil: 'load' });
      // Omit collectDynamicFn to exercise built-in defaultMediaExtractorInPage!
      const defaultSweep = await runResponsiveSweep(pageSweep, {
        height: 700,
        baseWidths: [1280, 768, 375],
        maxWidths: 5,
        settleMs: 10,
      });
      expect(defaultSweep.skippedCrossOriginSheets).toBeGreaterThanOrEqual(1);
      expect(defaultSweep.mediaWidthsDiscovered).not.toContain(1144);
      expect(defaultSweep.mediaWidthsDiscovered).toEqual(expect.arrayContaining([800, 799]));
      expect(defaultSweep.summaries.length).toBeLessThanOrEqual(3);
    } finally {
      await ctxSweep.close();
      await new Promise<void>((r) => htmlSrv.server.close(() => r()));
      await new Promise<void>((r) => corsSrv.server.close(() => r()));
    }

    // 2. Symlink out/report.json -> before.json must be rejected BEFORE any real scan executes, preserving before.json
    const dir = mkdtempSync(join(tmpdir(), 'caliper-b2-symlink-'));
    try {
      const beforePath = join(dir, 'before.json');
      const sentinelContent = JSON.stringify([
        {
          url: 'https://sentinel.test/',
          title: 'Sentinel',
          viewport: { id: '13inch', label: '13inch', width: 1280, height: 800 },
          scannedAt: '2026-12-23T00:00:00.000Z',
          analysis: {
            viewport: { width: 1280, height: 800 },
            xRails: [],
            yRails: [],
            decisions: [],
            findings: [],
            metrics: {
              totalAtoms: 0, totalXRails: 0, totalYRails: 0, strongXRails: 0, strongYRails: 0,
              alignedEdgeCount: 0, offRailEdgeCount: 0, newRailEdgeCount: 0,
              railCoverageRatio: 0, offRailRatio: 0, findingCount: 0,
              crossRegionFindingCount: 0, gridScore: 100,
            },
            perf: { atomsExtracted: 0, xRailCount: 0, yRailCount: 0, analysisTimeMs: 1 },
          },
        },
      ]);
      writeFileSync(beforePath, sentinelContent);
      const outDir = join(dir, 'out');
      mkdirSync(outDir);
      symlinkSync(beforePath, join(outDir, 'report.json'));

      await expect(
        handleDiff(
          1,
          {
            beforeReportJsonPath: beforePath,
            scan: { urls: ['http://127.0.0.1:1/'], outDir },
          },
          { readOptions: { allowedRootDir: dir } },
        ),
      ).rejects.toThrow(McpInvalidParamsError);

      expect(readFileSync(beforePath, 'utf8')).toBe(sentinelContent);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 30_000);
});
