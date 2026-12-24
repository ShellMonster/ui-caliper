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
    expect(fragBeforeQ).not.toContain('FAKEFRAG');
    expect(fragBeforeQ).not.toContain('access_token');
    expect(fragBeforeQ).toContain('tab=ok');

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
      const okUrl = `${baseUrl}/ok?email=sample@example.test&key=SECRETKEY&tab=ok#access_token=FAKEFRAG?email=frag@example.test&view=2`;
      const failUrl = `${baseUrl}/fail-503?api_key=SECRET503&email=err@example.test&tab=err#access_token=FRAG503?email=errfrag@example.test&view=5`;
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
        'sample@example.test',
        'frag@example.test',
        'err@example.test',
        'errfrag@example.test',
        'SECRETKEY',
        'SECRET503',
        'FAKEFRAG',
        'FRAG503',
        'access_token',
        'api_key',
      ]) {
        expect(rawJson).not.toContain(forbidden);
      }
      expect(res.results[0].provenance?.key.requested).toContain('tab=ok');
      expect(res.results[0].provenance?.key.requested).toContain('view=2');
      expect(res.results[1].httpStatus).toBe(503);
      expect(res.results[1].provenance?.key.requested).toContain('tab=err');
      expect(res.results[1].provenance?.key.requested).toContain('view=5');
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
    } finally {
      await page.close();
    }
  }, 25_000);

  it('Item 5 (Real Chromium): timeoutMs=1300 + captureScreenshots=always honors <1500ms screenshot budget threshold cleanly', async () => {
    const outDir = mkdtempSync(join(tmpdir(), 'caliper-pr3-budget1300-'));
    try {
      const res = await scanUrls({
        urls: [baseUrl],
        viewports: [VIEWPORT_PRESETS['13inch']],
        outDir,
        timeoutMs: 1300,
        captureScreenshots: 'always',
        checkPillOptical: false,
      });
      const view = res.results[0];
      expect(view.phase).toBe('complete');
      expect(view.error).toBeUndefined();
      expect(view.screenshotPath).toBeUndefined();
      expect(view.analysis.metrics.totalAtoms).toBeGreaterThan(0);
      expect(
        view.imageErrors?.some((e) => /overview: skipped \(tight remaining budget .* < 1500ms\)/.test(e)),
      ).toBe(true);
    } finally {
      rmSync(outDir, { recursive: true, force: true });
    }
  }, 20_000);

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
