import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, type Browser } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  scanUrls,
  VIEWPORT_PRESETS,
  type AdvisoryMode,
  type AdvisoryProfile,
  type ExtendedScanView,
} from '../../../src/index.js';
import { runResponsiveSweep } from '../../../src/adapters/web/dynamic/sweep.js';
import { decodeDomExtractResult } from '../../../src/adapters/web/extractor/wire/decode.js';
import { extractVisualAtomsInBrowser } from '../../../src/adapters/web/programs/extractVisualAtomsInBrowser.js';
import { analyzeAdvisories } from '../../../src/core/advisories/run.js';
import { placeRedlineBadge, type PlacedBadgeRect } from '../../../src/core/offscreen-redline.js';
import { analyzeAtomsAndOptical084 } from '../../../src/core/pipeline.js';
import { sanitizeRouteUrlForProvenance } from '../../../src/core/url-sanitize.js';

describe('PR 3 Codex blind-review root-cause regressions (Items 1–7)', () => {
  let browser: Browser;
  let server: Server;
  let baseUrl = '';

  beforeAll(async () => {
    browser = await chromium.launch({ headless: true });
    server = createServer((req, res) => {
      const pathname = (req.url ?? '/').split('?')[0];
      if (pathname === '/fail-503') {
        res.writeHead(503, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end('<html><body><h1>Service Unavailable</h1></body></html>');
        return;
      }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(
        '<!doctype html><html><body style="margin:24px;font-family:sans-serif"><main><button style="padding:8px 16px">OK</button></main></body></html>',
      );
    });
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => {
        const addr = server.address();
        if (addr && typeof addr === 'object') {
          baseUrl = `http://127.0.0.1:${addr.port}`;
        }
        resolve();
      });
    });
  }, 30_000);

  afterAll(async () => {
    await browser?.close();
    await new Promise<void>((resolve) => server?.close(() => resolve()));
  });

  it('Item 1 (P0 Privacy — Node + Real Chromium 200 & 503): redacts sensitive keys and email values across query strings and fragments before/after ?', async () => {
    const querySanitized = sanitizeRouteUrlForProvenance(
      'https://app.example.test/search?email=sample@example.test&key=K1&api_key=K2&apikey=K3&token=T1&access_token=T2&secret=S1&code=C1&auth=A1&password=P1&session=SE1&jwt=J1&sig=SG1&signature=SG2&tab=ok',
    );
    expect(querySanitized).toBe('https://app.example.test/search?tab=ok');

    const fragBeforeQ = sanitizeRouteUrlForProvenance(
      'https://app.example.test/app#access_token=FAKEFRAG?tab=ok',
    );
    expect(fragBeforeQ).toBe('https://app.example.test/app');

    const bareOpaqueFrag = sanitizeRouteUrlForProvenance(
      'https://app.example.test/app#longOpaqueFragmentToken1234567890',
    );
    expect(bareOpaqueFrag).toBe('https://app.example.test/app');

    const smsResetCodes = sanitizeRouteUrlForProvenance(
      'https://app.example.test/search?q=http&verificationCode=FAKESMS&resetCode=FAKERESET',
    );
    expect(smsResetCodes).toBe('https://app.example.test/search?q=http');

    const nestedRedirects = sanitizeRouteUrlForProvenance(
      'https://app.example.test/app?next=%2Fcb%3Faccess_token%3DFAKENESTED#/route?returnTo=%2Fcb%3Fcode%3DFAKECODE',
    );
    expect(nestedRedirects).toBe('https://app.example.test/app#/route');

    const cleanSpaRoute = sanitizeRouteUrlForProvenance(
      'https://app.example.test/app?q=http#/en-US/form',
    );
    expect(cleanSpaRoute).toBe('https://app.example.test/app?q=http#/en-US/form');

    const fragAfterQ = sanitizeRouteUrlForProvenance(
      'https://app.example.test/app#/route?email=sample@example.test&tab=ok',
    );
    expect(fragAfterQ).toBe('https://app.example.test/app#/route?tab=ok');

    const encodedEmail = sanitizeRouteUrlForProvenance(
      'https://app.example.test/app?user=sample%40example.test&q=http#/users/alice@example.test/profile?code=XYZ&view=2',
    );
    expect(encodedEmail).not.toContain('sample');
    expect(encodedEmail).not.toContain('alice@example.test');
    expect(encodedEmail).not.toContain('XYZ');
    expect(encodedEmail).toContain('q=http');
    expect(encodedEmail).toContain('view=2');

    // Real Chromium end-to-end 200 + 503 report.json verification
    const outDir = mkdtempSync(join(tmpdir(), 'caliper-pr3-privacy-'));
    try {
      const okUrl = `${baseUrl}/ok?q=http&verificationCode=FAKESMS&resetCode=FAKERESET&next=%2Fcb%3Faccess_token%3DFAKENESTED#/en-US/form?returnTo=%2Fcb%3Fcode%3DFAKECODE&view=2`;
      const failUrl = `${baseUrl}/fail-503?api_key=SECRET503&email=err@example.test&tab=err#longOpaqueFragmentToken1234567890`;
      const res = await scanUrls({
        urls: [okUrl, failUrl],
        viewports: [VIEWPORT_PRESETS['13inch']],
        outDir,
        captureScreenshots: 'never',
        checkPillOptical: false,
      });
      expect(res.reportJsonPath).toBeTruthy();
      const rawJson = readFileSync(res.reportJsonPath!, 'utf8');
      for (const forbidden of [
        'FAKESMS',
        'FAKERESET',
        'FAKENESTED',
        'FAKECODE',
        'err@example.test',
        'SECRET503',
        'longOpaqueFragmentToken1234567890',
        'verificationCode',
        'resetCode',
        'returnTo',
        'access_token',
        'api_key',
      ]) {
        expect(rawJson).not.toContain(forbidden);
      }
      expect(res.results[0].provenance?.key.requested).toContain('?q=http#/en-US/form?view=2');
      expect(res.results[1].httpStatus).toBe(503);
      expect(res.results[1].provenance?.key.requested).toBe(`${baseUrl}/fail-503?tab=err`);
    } finally {
      rmSync(outDir, { recursive: true, force: true });
    }
  }, 25_000);

  it('Item 2 (Real Chromium): action.ts font-size:0 parent, static CSS clip, composite img+text links, and O(maxDomNodesVisited) media budget', async () => {
    const page = await browser.newPage({ viewport: { width: 1024, height: 768 } });
    try {
      await page.setContent(`
        <!doctype html>
        <html>
          <body style="margin:24px;background:#fff;font-family:sans-serif">
            <div style="display:flex;gap:16px;align-items:center">
              <a id="zero-a" href="#z1" style="font-size:0;text-decoration:none;display:inline-block">
                <span style="font-size:16px;color:#333">Buy Now</span>
              </a>
              <a id="nested-zero" href="#z2" style="text-decoration:none;display:inline-block">
                <span style="font-size:0"><span style="font-size:16px;color:#333">Order Now</span></span>
              </a>
              <a id="static-clip" href="#c1" style="position:static;clip:rect(0px,0px,0px,0px);font-size:16px;color:#333;text-decoration:none">
                Static Clip
              </a>
              <a id="abs-clip" href="#c2" style="position:absolute;left:400px;top:24px;clip:rect(0px,0px,0px,0px);font-size:16px;color:#333;text-decoration:none">
                Abs Clip
              </a>
              <a id="img-link" href="#img" style="display:inline-flex;align-items:center;gap:8px;padding:4px 8px;text-decoration:none;font-size:16px;color:#333">
                <img id="link-icon" src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='16' height='16'%3E%3Crect width='16' height='16' fill='%23000'/%3E%3C/svg%3E" width="16" height="16" alt="" />
                <span>Settings</span>
              </a>
            </div>
          </body>
        </html>
      `);
      const ext = decodeDomExtractResult(
        await page.evaluate(extractVisualAtomsInBrowser<true>, {
          returnJsonString: true as const,
          includeCoverage: true,
        }),
      );
      const actionWitnesses = (ext.witnesses ?? []).filter((w) => w.kind === 'action');
      const bySel = new Map(actionWitnesses.map((w) => [w.subject.selector, w]));
      expect(bySel.get('#zero-a')?.size).toBe(16);
      expect(bySel.get('#nested-zero')?.size).toBe(16);
      expect(bySel.has('#static-clip')).toBe(true);
      expect(bySel.has('#abs-clip')).toBe(false);

      const imgLinkW = bySel.get('#img-link');
      expect(imgLinkW).toBeDefined();
      expect(imgLinkW?.subject.label).toBe('Settings');
      const iconBox = await page.locator('#link-icon').boundingBox();
      expect(iconBox).not.toBeNull();
      // Sampled text line rect must NOT overlap the child <img> icon box
      for (const line of imgLinkW!.lines) {
        const overlapX = Math.min(line.right, iconBox!.x + iconBox!.width) - Math.max(line.left, iconBox!.x);
        const overlapY = Math.min(line.bottom, iconBox!.y + iconBox!.height) - Math.max(line.top, iconBox!.y);
        expect(overlapX > 1 && overlapY > 1).toBe(false);
      }

      // (2d) 5,000 display:none <img> children under maxDomNodesVisited: 100 stay O(maxDomNodesVisited)
      await page.setContent(`
        <!doctype html>
        <html>
          <body style="margin:24px">
            <a id="heavy-link" href="#heavy" style="font-size:16px;color:#333"><span>Heavy Action</span></a>
          </body>
        </html>
      `);
      const styleCalls = await page.evaluate(
        ({ fnSrc }) => {
          const link = document.getElementById('heavy-link')!;
          const frag = document.createDocumentFragment();
          for (let i = 0; i < 5000; i++) {
            const img = document.createElement('img');
            img.style.display = 'none';
            frag.appendChild(img);
          }
          link.appendChild(frag);
          let calls = 0;
          const orig = window.getComputedStyle.bind(window);
          window.getComputedStyle = ((el: Element, pseudo?: string | null) => {
            calls++;
            return orig(el, pseudo);
          }) as typeof window.getComputedStyle;
          try {
            const fn = (0, eval)(`(${fnSrc})`);
            fn({ includeCoverage: true, maxDomNodesVisited: 100 });
          } finally {
            window.getComputedStyle = orig;
          }
          return calls;
        },
        { fnSrc: extractVisualAtomsInBrowser.toString() },
      );
      // 100 main + <=512 supplemental nodes, strictly independent of 5,000 hidden <img> children
      expect(styleCalls).toBeLessThan(800);
    } finally {
      await page.close();
    }
  }, 25_000);

  it('Item 3 (Strict TS + Runtime): AdvisoryProfile/AdvisoryMode includes all, ai-slop,craft, craft,ai-slop and scanUrls compiles cleanly', async () => {
    const p1: AdvisoryProfile = 'all';
    const p2: AdvisoryMode = 'ai-slop,craft';
    const p3: AdvisoryMode = 'craft,ai-slop';
    const comboUnion: 'all' | 'ai-slop,craft' | 'craft,ai-slop' = p2;
    expect([p1, p2, p3, comboUnion]).toHaveLength(4);

    // Compile-time + runtime check on scanUrls with strict TS union values
    const res1: { results: ExtendedScanView[] } = await scanUrls({
      urls: [baseUrl],
      viewports: [VIEWPORT_PRESETS['13inch']],
      captureScreenshots: 'never',
      checkPillOptical: false,
      analyzerOptions: { advisories: comboUnion },
    });
    expect(res1.results).toHaveLength(1);
    expect(res1.results[0].provenance?.effectiveConfig?.advisories).toBe('all');

    const adv = analyzeAdvisories({
      mode: 'craft,ai-slop',
      lang: 'en',
    });
    expect(adv?.mode).toBe('all');
  }, 20_000);

  it('Item 4 (Real Chromium): responsive sweep uses persistent DOM Element identity so alternating same-selector Save buttons never collide, while real single-button crush fires', async () => {
    const page = await browser.newPage({ viewport: { width: 1024, height: 768 } });
    try {
      // Negative FP: two distinct Save buttons sharing identical `div > div > div > button` path
      // that alternate visibility across 1024 (btn A: 140px), 768 (btn B: 56px), 430 (btn A: 140px)
      await page.setContent(`
        <!doctype html>
        <html>
          <head>
            <style>
              body { margin: 24px; font-family: sans-serif; }
              .desktop-wrap { display: block; }
              .tablet-wrap { display: none; }
              .desktop-wrap button { width: 140px; height: 36px; }
              .tablet-wrap button { width: 56px; height: 36px; }
              @media (max-width: 900px) and (min-width: 600px) {
                .desktop-wrap { display: none; }
                .tablet-wrap { display: block; }
              }
            </style>
          </head>
          <body>
            <main>
              <div class="desktop-wrap"><div><div><div><button type="button">Save</button></div></div></div></div>
              <div class="tablet-wrap"><div><div><div><button type="button">Save</button></div></div></div></div>
            </main>
          </body>
        </html>
      `);
      const fpSweep = await runResponsiveSweep(page, {
        baseWidths: [1024, 768, 430],
        maxWidths: 3,
        settleMs: 10,
        lang: 'en',
      });
      expect(fpSweep.analysis.crushes).toEqual([]);

      // Positive TP: ONE live Save button actually crushes 140px -> 56px -> 140px
      await page.setContent(`
        <!doctype html>
        <html>
          <head>
            <style>
              body { margin: 24px; font-family: sans-serif; }
              button { width: 140px; height: 36px; }
              @media (max-width: 900px) and (min-width: 600px) {
                button { width: 56px; }
              }
            </style>
          </head>
          <body>
            <main>
              <div><div><div><div><button type="button">Save</button></div></div></div></div>
            </main>
          </body>
        </html>
      `);
      const tpSweep = await runResponsiveSweep(page, {
        baseWidths: [1024, 768, 430],
        maxWidths: 3,
        settleMs: 10,
        lang: 'en',
      });
      expect(tpSweep.analysis.crushes.length).toBe(1);
      expect(tpSweep.analysis.crushes[0].crushedAtWidth).toBe(768);

      // Positive TP with cloneNode(true) replacement of unique #save across 1024/768/430 (340 -> 140 -> 320)
      await page.setContent(`
        <!doctype html>
        <html>
          <head>
            <style>
              body { margin: 24px; font-family: sans-serif; }
              #save { width: 340px; height: 36px; }
              @media (max-width: 900px) and (min-width: 600px) {
                #save { width: 140px; }
              }
              @media (max-width: 599px) {
                #save { width: 320px; }
              }
            </style>
          </head>
          <body>
            <main>
              <div id="host"><button id="save" data-testid="save" type="button">Save</button></div>
            </main>
            <script>
              window.addEventListener('resize', () => {
                const oldBtn = document.getElementById('save');
                if (oldBtn && oldBtn.parentNode) {
                  oldBtn.parentNode.replaceChild(oldBtn.cloneNode(true), oldBtn);
                }
              });
            </script>
          </body>
        </html>
      `);
      const clonedSweep = await runResponsiveSweep(page, {
        baseWidths: [1024, 768, 430],
        maxWidths: 3,
        settleMs: 10,
        lang: 'en',
      });
      expect(clonedSweep.analysis.crushes.length).toBe(1);
      expect(clonedSweep.analysis.crushes[0].crushedAtWidth).toBe(768);

      // Positive TP: cloneNode(true) replacement of unique data-testid="save" (no id) across 1024/768/430
      await page.setContent(`
        <!doctype html>
        <html>
          <head>
            <style>
              body { margin: 24px; font-family: sans-serif; }
              [data-testid="save"] { width: 340px; height: 36px; }
              @media (max-width: 900px) and (min-width: 600px) {
                [data-testid="save"] { width: 140px; }
              }
              @media (max-width: 599px) {
                [data-testid="save"] { width: 320px; }
              }
            </style>
          </head>
          <body>
            <main>
              <div id="host"><button data-testid="save" type="button">Save</button></div>
            </main>
            <script>
              window.addEventListener('resize', () => {
                const oldBtn = document.querySelector('[data-testid="save"]');
                if (oldBtn && oldBtn.parentNode) {
                  oldBtn.parentNode.replaceChild(oldBtn.cloneNode(true), oldBtn);
                }
              });
            </script>
          </body>
        </html>
      `);
      const clonedTestIdSweep = await runResponsiveSweep(page, {
        baseWidths: [1024, 768, 430],
        maxWidths: 3,
        settleMs: 10,
        lang: 'en',
      });
      expect(clonedTestIdSweep.analysis.crushes.length).toBe(1);
      expect(clonedTestIdSweep.analysis.crushes[0].crushedAtWidth).toBe(768);

      // Negative FP: two alternating visible/hidden Save buttons BOTH with data-testid="save" (NO id)
      await page.setContent(`
        <!doctype html>
        <html>
          <head>
            <style>
              body { margin: 24px; font-family: sans-serif; }
              .desktop-wrap { display: block; }
              .tablet-wrap { display: none; }
              .desktop-wrap button { width: 340px; height: 36px; }
              .tablet-wrap button { width: 140px; height: 36px; }
              @media (max-width: 900px) and (min-width: 600px) {
                .desktop-wrap { display: none; }
                .tablet-wrap { display: block; }
              }
            </style>
          </head>
          <body>
            <main>
              <div class="desktop-wrap"><button data-testid="save" type="button">Save</button></div>
              <div class="tablet-wrap"><button data-testid="save" type="button">Save</button></div>
            </main>
          </body>
        </html>
      `);
      const altDupTestIdNoId = await runResponsiveSweep(page, {
        baseWidths: [1024, 768, 430],
        maxWidths: 3,
        settleMs: 10,
        lang: 'en',
      });
      expect(altDupTestIdNoId.analysis.crushes).toEqual([]);

      // Negative FP: two alternating visible/hidden Save buttons BOTH with data-testid="save" AND distinct id="save-1"/"save-2"
      await page.setContent(`
        <!doctype html>
        <html>
          <head>
            <style>
              body { margin: 24px; font-family: sans-serif; }
              .desktop-wrap { display: block; }
              .tablet-wrap { display: none; }
              .desktop-wrap button { width: 340px; height: 36px; }
              .tablet-wrap button { width: 140px; height: 36px; }
              @media (max-width: 900px) and (min-width: 600px) {
                .desktop-wrap { display: none; }
                .tablet-wrap { display: block; }
              }
            </style>
          </head>
          <body>
            <main>
              <div class="desktop-wrap"><button id="save-1" data-testid="save" type="button">Save</button></div>
              <div class="tablet-wrap"><button id="save-2" data-testid="save" type="button">Save</button></div>
            </main>
          </body>
        </html>
      `);
      const altDupTestIdWithIds = await runResponsiveSweep(page, {
        baseWidths: [1024, 768, 430],
        maxWidths: 3,
        settleMs: 10,
        lang: 'en',
      });
      expect(altDupTestIdWithIds.analysis.crushes).toEqual([]);

      // Bounded complexity check: 1,024 unique data-testid buttons + 80,000 display:none data-testid="hidden" spans
      // must execute with 0 per-value document.querySelectorAll calls and stay fast (WeakMap fallback when root > 4096).
      await page.setViewportSize({ width: 1024, height: 900 });
      await page.setContent('<!doctype html><html><body style="margin:8px"><main id="grid"></main><div id="hidden-pool" style="display:none"></div></body></html>');
      const complexity = await page.evaluate(
        ({ fnSrc }) => {
          const grid = document.getElementById('grid')!;
          const hiddenPool = document.getElementById('hidden-pool')!;
          const btnFrag = document.createDocumentFragment();
          for (let i = 0; i < 1024; i++) {
            const b = document.createElement('button');
            b.setAttribute('data-testid', `btn-${i}`);
            b.textContent = `B${i}`;
            b.style.cssText = 'display:inline-block;width:30px;height:22px;font-size:10px;padding:0;margin:1px';
            btnFrag.appendChild(b);
          }
          grid.appendChild(btnFrag);
          const spanFrag = document.createDocumentFragment();
          for (let i = 0; i < 80000; i++) {
            const s = document.createElement('span');
            s.setAttribute('data-testid', 'hidden');
            s.style.display = 'none';
            spanFrag.appendChild(s);
          }
          hiddenPool.appendChild(spanFrag);

          const fn = (0, eval)(`(${fnSrc})`);
          const t0Base = performance.now();
          fn({ includeWebTargets: false });
          const baseMs = performance.now() - t0Base;

          let idOrTestIdQsaCalls = 0;
          const origQsa = Document.prototype.querySelectorAll;
          Document.prototype.querySelectorAll = function (sel: string) {
            if (sel.includes('data-testid=') || sel.includes('[id=')) {
              idOrTestIdQsaCalls++;
            }
            return origQsa.call(this, sel);
          };
          let sweepMs = 0;
          let fallbackWeakCount = 0;
          try {
            const t0Sweep = performance.now();
            const res = fn({ includeWebTargets: false, sweepSessionId: 'bench-sweep' });
            sweepMs = performance.now() - t0Sweep;
            for (const a of res.atoms) {
              if (typeof a.domNodeId === 'string' && a.domNodeId.startsWith('el:EL-')) {
                fallbackWeakCount++;
              }
            }
          } finally {
            Document.prototype.querySelectorAll = origQsa;
          }
          return { baseMs, sweepMs, idOrTestIdQsaCalls, fallbackWeakCount };
        },
        { fnSrc: extractVisualAtomsInBrowser.toString() },
      );
      expect(complexity.idOrTestIdQsaCalls).toBe(0);
      expect(complexity.fallbackWeakCount).toBeGreaterThan(0);
      // Bounded single pass (<=4096 nodes) adds only a few ms over baseline (never 200ms+ O(K*N))
      expect(complexity.sweepMs).toBeLessThan(Math.max(120, complexity.baseMs * 2.5));
    } finally {
      await page.close();
    }
  }, 30_000);

  it('Item 5 (Real Chromium): timeoutMs=1300 (with default optical enabled!) and stalled optical screenshot both degrade gracefully into imageErrors + phase:complete', async () => {
    const outDir = mkdtempSync(join(tmpdir(), 'caliper-pr3-budget1300-'));
    try {
      // (a) timeoutMs=1300 with default checkPillOptical=true + captureScreenshots='always'
      const res = await scanUrls({
        urls: [baseUrl],
        viewports: [VIEWPORT_PRESETS['13inch']],
        outDir,
        timeoutMs: 1300,
        captureScreenshots: 'always',
      });
      const view = res.results[0];
      expect(view.phase).toBe('complete');
      expect(view.error).toBeUndefined();
      expect(view.screenshotPath).toBeUndefined();
      expect(view.opticalSkipReason).toBe('screenshot-failed');
      expect(view.analysis.metrics.totalAtoms).toBeGreaterThan(0);
      expect(
        view.imageErrors?.some((e) => /optical: skipped \(tight remaining budget .* < 1500ms\)/.test(e)),
      ).toBe(true);
      expect(
        view.imageErrors?.some((e) => /overview: skipped \(tight remaining budget .* < 1500ms\)/.test(e)),
      ).toBe(true);

      // (b) Stalled optical screenshot at timeoutMs=2500 with default optical enabled degrades via soft reserve
      const stalledRes = await scanUrls({
        urls: [baseUrl],
        viewports: [VIEWPORT_PRESETS['13inch']],
        timeoutMs: 2500,
        captureScreenshots: 'never',
        beforeScan: async (p) => {
          p.screenshot = () => new Promise<Buffer>(() => {});
        },
      });
      const stalledView = stalledRes.results[0];
      expect(stalledView.phase).toBe('complete');
      expect(stalledView.error).toBeUndefined();
      expect(stalledView.opticalSkipReason).toBe('screenshot-failed');
      expect(stalledView.analysis.metrics.totalAtoms).toBeGreaterThan(0);
      expect(stalledView.imageErrors?.some((e) => /optical:.*timed out/i.test(e))).toBe(true);
    } finally {
      rmSync(outDir, { recursive: true, force: true });
    }
  }, 25_000);

  it('Item 6 (Real Chromium): hidden-ancestor <canvas> inside KPI card never sets isMediaOrCodeCard or suppresses card-padding-inconsistent', async () => {
    const page = await browser.newPage({ viewport: { width: 1024, height: 768 } });
    try {
      await page.setContent(`
        <!doctype html>
        <html>
          <body style="margin:24px;background:#f5f5f5;font-family:sans-serif">
            <main style="display:flex;gap:16px">
              <div id="kpi-1" style="width:240px;padding:20px;background:#fff;border:1px solid #ddd;border-radius:8px">
                <div style="font-size:14px;color:#333">Active Users</div>
                <div style="font-size:24px;font-weight:700;color:#111">12,340</div>
              </div>
              <div id="kpi-2" style="width:240px;padding:20px;background:#fff;border:1px solid #ddd;border-radius:8px">
                <div style="font-size:14px;color:#333">Conversion</div>
                <div style="font-size:24px;font-weight:700;color:#111">4.8%</div>
              </div>
              <div id="kpi-bad" style="position:relative;width:240px;padding:4px;background:#fff;border:1px solid #ddd;border-radius:8px">
                <div style="position:absolute;inset:0;opacity:0;pointer-events:none">
                  <canvas width="200" height="60" style="width:200px;height:60px"></canvas>
                </div>
                <div style="font-size:14px;color:#333">Revenue</div>
                <div style="font-size:24px;font-weight:700;color:#111">$98,200</div>
              </div>
              <div id="chart-real" style="width:240px;padding:4px;background:#fff;border:1px solid #ddd;border-radius:8px">
                <div style="font-size:14px;color:#333">Sparkline</div>
                <canvas width="200" height="60" style="display:block;width:200px;height:60px"></canvas>
              </div>
            </main>
          </body>
        </html>
      `);
      const ext = decodeDomExtractResult(
        await page.evaluate(extractVisualAtomsInBrowser<true>, { returnJsonString: true as const }),
      );
      const kpiBad = ext.atoms.find((a) => a.selector === '#kpi-bad');
      const chartReal = ext.atoms.find((a) => a.selector === '#chart-real');
      expect(kpiBad).toBeDefined();
      expect(kpiBad?.isMediaOrCodeCard).toBeUndefined();
      expect(chartReal?.isMediaOrCodeCard).toBe(true);

      const analysis = analyzeAtomsAndOptical084({
        atoms: ext.atoms,
        viewport: ext.viewport,
        platform: 'web',
        unit: 'px',
        scaleFactor: 1,
        lang: 'en',
        checkPillOptical: false,
      });
      expect(
        analysis.findings.some(
          (f) => f.rule === 'card-padding-inconsistent' && f.subject.selector === '#kpi-bad',
        ),
      ).toBe(true);
    } finally {
      await page.close();
    }
  }, 20_000);

  it('Item 7 (Node): exact 1D vertical badge slot search places 4 same-anchor badges in [6..100] with zero 1px overlap', () => {
    const placed: PlacedBadgeRect[] = [];
    for (let i = 0; i < 4; i++) {
      const box = placeRedlineBadge({
        anchorX: 6,
        anchorTop: 33,
        anchorBottom: 58,
        badgeW: 110,
        badgeH: 18,
        minX: 6,
        maxX: 6,
        minY: 6,
        maxY: 100,
        gap: 4,
        placed,
      });
      expect(box.y).toBeGreaterThanOrEqual(6);
      expect(box.y).toBeLessThanOrEqual(100);
      placed.push(box);
    }

    // Verify 4th badge found the free interior slot around y=33..35
    expect(placed[3].y).toBeGreaterThanOrEqual(31);
    expect(placed[3].y).toBeLessThanOrEqual(40);

    // Strictly zero pairwise overlap across all 4 badges (not even 1px)
    for (let i = 0; i < placed.length; i++) {
      for (let j = i + 1; j < placed.length; j++) {
        const a = placed[i];
        const b = placed[j];
        const ox = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
        const oy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
        expect(ox > 0 && oy > 0).toBe(false);
      }
    }
  });
});
