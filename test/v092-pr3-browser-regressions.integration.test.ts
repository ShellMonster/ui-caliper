import { createServer, type Server } from 'node:http';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium, type Browser } from 'playwright';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { scanUrls } from '../src/adapters/web/browser.js';
import { decodeDomExtractResult } from '../src/adapters/web/extractor/wire/decode.js';
import { extractVisualAtomsInBrowser } from '../src/adapters/web/programs/extractVisualAtomsInBrowser.js';
import { renderRailCanvasOverlayInBrowser } from '../src/adapters/web/programs/renderRailCanvasOverlayInBrowser.js';
import { decodePng, encodePng } from '../src/core/png-codec.js';
import { buildOverlayDto } from '../src/core/rails/overlay-dto.js';
import type { LayoutFinding } from '../src/core/types/l0/finding.js';
import { handleDiff } from '../src/interfaces/mcp/diff/handle.js';
import { diffScanFindings } from '../src/report/finding-evidence.js';
import { buildHtmlReport } from '../src/report/html-report.js';
import { makeBoxRect, makeFrozenAtom } from './support/step-b-fixtures.js';

let server: Server;
let baseUrl = '';
let browser: Browser;
const routes = new Map<string, { contentType: string; body: string | Buffer }>();
const tempDirs: string[] = [];

const VP_640 = [{ id: '640x480', label: '640x480', width: 640, height: 480 }] as const;

function createTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'caliper-v092-pr3-browser-'));
  tempDirs.push(dir);
  return dir;
}

function makeSolidPng(width: number, height: number, r: number, g: number, b: number): Buffer {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = r;
    data[i + 1] = g;
    data[i + 2] = b;
    data[i + 3] = 255;
  }
  return Buffer.from(encodePng({ width, height, data }));
}

function countRedlineAccentPixels(
  pngBuf: Buffer,
  region?: { x0: number; y0: number; x1: number; y1: number },
): { amber: number; red: number } {
  const img = decodePng(pngBuf);
  const x0 = region ? Math.max(0, region.x0) : 0;
  const y0 = region ? Math.max(0, region.y0) : 0;
  const x1 = region ? Math.min(img.width, region.x1) : img.width;
  const y1 = region ? Math.min(img.height, region.y1) : img.height;
  let amber = 0;
  let red = 0;
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const idx = (y * img.width + x) * 4;
      const r = img.data[idx];
      const g = img.data[idx + 1];
      const b = img.data[idx + 2];
      if (r >= 190 && g >= 95 && g <= 165 && b <= 45) amber++;
      if (r >= 190 && g <= 75 && b <= 75) red++;
    }
  }
  return { amber, red };
}

beforeAll(async () => {
  server = createServer((req, res) => {
    const urlPath = (req.url ?? '/').split('?')[0];
    const entry = routes.get(urlPath);
    if (!entry) {
      res.writeHead(404, { 'content-type': 'text/plain' });
      res.end('Not found');
      return;
    }
    res.writeHead(200, { 'content-type': entry.contentType });
    res.end(entry.body);
  });
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (addr && typeof addr === 'object') baseUrl = `http://127.0.0.1:${addr.port}`;
      resolve();
    });
  });
  browser = await chromium.launch({ headless: true });
}, 30_000);

afterEach(() => {
  while (tempDirs.length > 0) rmSync(tempDirs.pop()!, { recursive: true, force: true });
});

afterAll(async () => {
  await browser?.close();
  await new Promise<void>((resolve) => server?.close(() => resolve()));
});

describe('v0.9.2 PR 3 Browser Regressions (Chromium)', () => {
  it('[P1-2] swapped #billing and #shipping same-origin srcdoc iframes diff as persisting (0 false resolved/new) across SDK and MCP', async () => {
    const billingSrcdoc = `<!doctype html><html><body style="margin:0;padding:12px;background:#fff;font-family:Arial,sans-serif">
      <a id="cta" href="#pay" style="display:inline-block;padding:8px 12px;color:#b4b4b4;background:#fff;text-decoration:none;font-size:15px">Pay invoice</a>
    </body></html>`;
    const shippingSrcdoc = `<!doctype html><html><body style="margin:0;padding:12px;background:#fff;font-family:Arial,sans-serif">
      <a id="cta" href="#ship" style="display:inline-block;padding:8px 12px;color:#111111;background:#fff;text-decoration:none;font-size:15px">Track parcel</a>
    </body></html>`;
    const esc = (s: string) => s.replace(/"/g, '&quot;');
    const fillerNav = `<nav style="display:flex;gap:12px;margin-bottom:16px">
      <a href="#a" style="color:#111;padding:6px 10px">Overview</a>
      <a href="#b" style="color:#111;padding:6px 10px">Billing</a>
      <a href="#c" style="color:#111;padding:6px 10px">Shipping</a>
      <a href="#d" style="color:#111;padding:6px 10px">Invoices</a>
      <a href="#e" style="color:#111;padding:6px 10px">Settings</a>
      <a href="#f" style="color:#111;padding:6px 10px">Help</a>
    </nav>`;
    const makePage = (swap: boolean) => {
      const f1 = `<iframe id="billing" srcdoc="${esc(billingSrcdoc)}" style="width:260px;height:80px;border:1px solid #ccc"></iframe>`;
      const f2 = `<iframe id="shipping" srcdoc="${esc(shippingSrcdoc)}" style="width:260px;height:80px;border:1px solid #ccc"></iframe>`;
      return `<!doctype html><html><body style="margin:0;padding:24px;background:#f8fafc">${fillerNav}<div style="display:flex;gap:16px">${swap ? f2 + f1 : f1 + f2}</div></body></html>`;
    };

    routes.set('/p1-2-iframes', { contentType: 'text/html; charset=utf-8', body: makePage(false) });
    const dir = createTempDir();

    const before = await scanUrls({
      urls: [`${baseUrl}/p1-2-iframes`],
      viewports: VP_640,
      extendedChecks: true,
      coverageMode: 'enhanced',
      captureScreenshots: 'never',
      outDir: join(dir, 'before'),
    });
    expect(before.results[0].analysis.findings.some((f) => f.rule === 'low-contrast-text')).toBe(true);

    routes.set('/p1-2-iframes', { contentType: 'text/html; charset=utf-8', body: makePage(true) });
    const after = await scanUrls({
      urls: [`${baseUrl}/p1-2-iframes`],
      viewports: VP_640,
      extendedChecks: true,
      coverageMode: 'enhanced',
      captureScreenshots: 'never',
    });

    const sdkDiff = diffScanFindings(before.results, after.results, { sameConfiguration: true });
    const contrastChanges = sdkDiff.filter((c) => (c.before?.rule ?? c.after?.rule) === 'low-contrast-text');
    expect(contrastChanges.length).toBeGreaterThanOrEqual(1);
    expect(contrastChanges.every((c) => c.status === 'persisting')).toBe(true);

    const mcpResp = await handleDiff(
      1,
      {
        beforeReportJsonPath: before.reportJsonPath!,
        scan: {
          urls: [`${baseUrl}/p1-2-iframes`],
          viewports: ['640x480'],
          extendedChecks: true,
          coverageMode: 'enhanced',
        },
      },
      { readOptions: { allowedRootDir: dir } },
    );
    const mcpDiff = JSON.parse(
      ((mcpResp.result as { content: Array<{ text: string }> }).content[0]).text,
    ) as { comparable: boolean; summary: { resolved: number; new: number; persisting: number } };
    expect(mcpDiff.comparable).toBe(true);
    expect(mcpDiff.summary.resolved).toBe(0);
    expect(mcpDiff.summary.new).toBe(0);
    expect(mcpDiff.summary.persisting).toBeGreaterThanOrEqual(1);
  }, 45_000);

  it('[P1-3] long-text button changing account 12345 -> 99999 never falsely resolves; fixing same text resolves', async () => {
    const makeHtml = (text: string, color: string) => `<!doctype html>
      <html><body style="margin:0;padding:24px;background:#ffffff;font-family:Arial,sans-serif">
        <nav style="display:flex;gap:12px;margin-bottom:20px">
          <a href="#1" style="color:#111;padding:6px 10px">Home</a>
          <a href="#2" style="color:#111;padding:6px 10px">Accounts</a>
          <a href="#3" style="color:#111;padding:6px 10px">Transfers</a>
          <a href="#4" style="color:#111;padding:6px 10px">Cards</a>
          <a href="#5" style="color:#111;padding:6px 10px">Support</a>
        </nav>
        <button style="background:#ffffff;color:${color};border:1px solid #333;padding:10px 16px;font-size:15px">${text}</button>
      </body></html>`;

    routes.set('/p1-3-btn', {
      contentType: 'text/html; charset=utf-8',
      body: makeHtml('Send confirmation to account 12345', '#aaaaaa'),
    });
    const before = await scanUrls({ urls: [`${baseUrl}/p1-3-btn`], viewports: VP_640, captureScreenshots: 'never' });
    expect(before.results[0].analysis.findings.some((f) => f.rule === 'low-contrast-text')).toBe(true);

    routes.set('/p1-3-btn', {
      contentType: 'text/html; charset=utf-8',
      body: makeHtml('Send confirmation to account 99999', '#111111'),
    });
    const replaced = await scanUrls({ urls: [`${baseUrl}/p1-3-btn`], viewports: VP_640, captureScreenshots: 'never' });
    const replacedDiff = diffScanFindings(before.results, replaced.results, { sameConfiguration: true }).filter(
      (c) => (c.before?.rule ?? c.after?.rule) === 'low-contrast-text',
    );
    expect(replacedDiff).toHaveLength(1);
    expect(replacedDiff[0].status).toBe('unverified');

    routes.set('/p1-3-btn', {
      contentType: 'text/html; charset=utf-8',
      body: makeHtml('Send confirmation to account 12345', '#111111'),
    });
    const fixed = await scanUrls({ urls: [`${baseUrl}/p1-3-btn`], viewports: VP_640, captureScreenshots: 'never' });
    const fixedDiff = diffScanFindings(before.results, fixed.results, { sameConfiguration: true }).filter(
      (c) => (c.before?.rule ?? c.after?.rule) === 'low-contrast-text',
    );
    expect(fixedDiff).toHaveLength(1);
    expect(fixedDiff[0].status).toBe('resolved');
  }, 45_000);

  it('[P1-4] redline overlay renders visibly above fullscreen <dialog>.showModal(), keeps popover="auto" open, and falls back offscreen when showPopover is absent', async () => {
    const makeDialogHtml = (mode: 'show' | 'showModal') => `<!doctype html>
      <html><head><style>
        ::backdrop { background: rgba(0,0,0,0.65); }
        #modal {
          position: fixed; inset: 0; width: 100vw; height: 100vh; max-width: none; max-height: none;
          margin: 0; padding: 32px; border: none; background: #ffffff; box-sizing: border-box;
        }
        #biz-pop { position: fixed; left: 400px; top: 32px; padding: 8px 12px; background: #e2e8f0; border: 1px solid #334155; }
      </style></head>
      <body>
        <dialog id="modal">
          <div style="display:flex;gap:12px;align-items:center">
            <button id="b1" style="height:36px;padding:0 16px;background:#fff;color:#111;border:1px solid #333">Save</button>
            <button id="b2" style="height:40px;padding:0 16px;background:#fff;color:#111;border:1px solid #333">Cancel</button>
          </div>
          <div id="biz-pop" popover="auto">Open Popover</div>
        </dialog>
        <script>
          document.getElementById('modal').${mode}();
          document.getElementById('biz-pop').showPopover();
        </script>
      </body></html>`;

    routes.set('/p1-4-show', { contentType: 'text/html; charset=utf-8', body: makeDialogHtml('show') });
    routes.set('/p1-4-modal', { contentType: 'text/html; charset=utf-8', body: makeDialogHtml('showModal') });
    const dir = createTempDir();

    const showRes = await scanUrls({
      urls: [`${baseUrl}/p1-4-show`],
      viewports: VP_640,
      captureScreenshots: 'always',
      captureCrops: true,
      outDir: join(dir, 'show'),
    });
    const modalRes = await scanUrls({
      urls: [`${baseUrl}/p1-4-modal`],
      viewports: VP_640,
      captureScreenshots: 'always',
      captureCrops: true,
      outDir: join(dir, 'modal'),
    });

    expect(modalRes.results[0].imageErrors ?? []).toEqual([]);
    expect(modalRes.results[0].screenshotPath).toBeTruthy();
    expect(modalRes.results[0].crops?.length ?? 0).toBeGreaterThan(0);

    const showOverviewPx = countRedlineAccentPixels(readFileSync(showRes.results[0].screenshotPath!));
    const modalOverviewPx = countRedlineAccentPixels(readFileSync(modalRes.results[0].screenshotPath!));
    const modalCropPx = countRedlineAccentPixels(readFileSync(modalRes.results[0].crops![0].screenshotPath));
    expect(showOverviewPx.amber + showOverviewPx.red).toBeGreaterThan(300);
    expect(modalOverviewPx.amber + modalOverviewPx.red).toBeGreaterThan(300);
    expect(modalCropPx.amber + modalCropPx.red).toBeGreaterThan(300);

    let bizPopoverStillOpen = false;
    const fallbackRes = await scanUrls({
      urls: [`${baseUrl}/p1-4-modal`],
      viewports: VP_640,
      captureScreenshots: 'always',
      captureCrops: true,
      outDir: join(dir, 'fallback'),
      beforeScan: async (page) => {
        bizPopoverStillOpen = await page.evaluate(() =>
          Boolean(document.getElementById('biz-pop')?.matches(':popover-open')),
        );
        await page.evaluate(() => {
          delete (HTMLCanvasElement.prototype as { showPopover?: unknown }).showPopover;
          delete (HTMLElement.prototype as { showPopover?: unknown }).showPopover;
        });
      },
    });
    expect(bizPopoverStillOpen).toBe(true);
    expect(fallbackRes.results[0].imageErrors ?? []).toEqual([]);
    const fallbackOverviewPx = countRedlineAccentPixels(readFileSync(fallbackRes.results[0].screenshotPath!));
    expect(fallbackOverviewPx.amber + fallbackOverviewPx.red).toBeGreaterThan(300);

    const page = await browser.newPage({ viewport: { width: 640, height: 480 } });
    try {
      await page.goto(`${baseUrl}/p1-4-modal`);
      const dto = buildOverlayDto(modalRes.results[0].analysis, undefined, 'px');
      await page.evaluate(renderRailCanvasOverlayInBrowser, {
        dto,
        options: { showGlobalRails: false, showHud: true },
      });
      const stillOpenAfterOverlay = await page.evaluate(() =>
        Boolean(document.getElementById('biz-pop')?.matches(':popover-open')),
      );
      expect(stillOpenAfterOverlay).toBe(true);
    } finally {
      await page.close();
    }
  }, 45_000);

  it('[P2-3] real Chromium horizontal-page-overflow and image-aspect-distortion self-diff as persisting and resolve after fix', async () => {
    routes.set('/good.png', { contentType: 'image/png', body: makeSolidPng(120, 80, 40, 120, 200) });
    const makeHtml = (widePx: number, imgSrc: string) => `<!doctype html>
      <html><body style="margin:0;padding:16px;background:#fff;font-family:Arial,sans-serif">
        <nav style="display:flex;gap:12px;margin-bottom:16px">
          <a href="#1" style="color:#111;padding:6px 10px">Home</a>
          <a href="#2" style="color:#111;padding:6px 10px">Docs</a>
          <a href="#3" style="color:#111;padding:6px 10px">Blog</a>
          <a href="#4" style="color:#111;padding:6px 10px">Pricing</a>
          <a href="#5" style="color:#111;padding:6px 10px">About</a>
        </nav>
        <div id="wide" style="width:${widePx}px;height:24px;background:#cbd5e1">Header</div>
        <img id="image" src="${imgSrc}" alt="Banner" style="width:120px;height:80px;display:block;margin-top:16px" />
        <button id="ok-btn" style="margin-top:16px;padding:8px 16px;background:#111;color:#fff;border:none">OK</button>
      </body></html>`;

    routes.set('/p2-3-dom', { contentType: 'text/html; charset=utf-8', body: makeHtml(800, '/bad.png') });
    const before = await scanUrls({ urls: [`${baseUrl}/p2-3-dom`], viewports: VP_640, captureScreenshots: 'never' });
    const beforeRules = before.results[0].analysis.findings.map((f) => f.rule);
    expect(beforeRules).toContain('horizontal-page-overflow');
    expect(beforeRules).toContain('image-aspect-distortion');

    const repeat = await scanUrls({ urls: [`${baseUrl}/p2-3-dom`], viewports: VP_640, captureScreenshots: 'never' });
    const selfDiff = diffScanFindings(before.results, repeat.results, { sameConfiguration: true });
    expect(selfDiff.find((c) => c.before?.rule === 'horizontal-page-overflow')?.status).toBe('persisting');
    expect(selfDiff.find((c) => c.before?.rule === 'image-aspect-distortion')?.status).toBe('persisting');

    routes.set('/p2-3-dom', { contentType: 'text/html; charset=utf-8', body: makeHtml(600, '/good.png') });
    const fixed = await scanUrls({ urls: [`${baseUrl}/p2-3-dom`], viewports: VP_640, captureScreenshots: 'never' });
    const fixedDiff = diffScanFindings(before.results, fixed.results, { sameConfiguration: true });
    expect(fixedDiff.find((c) => c.before?.rule === 'horizontal-page-overflow')?.status).toBe('resolved');
    expect(fixedDiff.find((c) => c.before?.rule === 'image-aspect-distortion')?.status).toBe('resolved');
  }, 45_000);

  it('[P2-10] HTML report with view#1.png loads overview, crop, and lightbox zoom images in real Chromium', async () => {
    const dir = createTempDir();
    const shotsDir = join(dir, 'screenshots');
    const cropsDir = join(shotsDir, 'crops');
    mkdirSync(cropsDir, { recursive: true });
    const png = makeSolidPng(80, 60, 20, 140, 220);
    const overviewPath = join(shotsDir, 'view#1.png');
    const cropPath = join(cropsDir, 'crop#1.png');
    writeFileSync(overviewPath, png);
    writeFileSync(cropPath, png);

    const atom = makeFrozenAtom('A-1', makeBoxRect(10, 10, 80, 32), { selector: '#btn' });
    const finding: LayoutFinding = {
      id: 'F-1',
      rule: 'low-contrast-text',
      axis: 'optical',
      severity: 'error',
      subject: atom,
      anchor: atom,
      deltaPx: 2,
      crossRegion: false,
      message: 'Low contrast',
      cropScreenshotPath: cropPath,
    };
    const html = buildHtmlReport(
      [
        {
          url: 'https://app.test/',
          title: 'Test',
          scannedAt: '2026-12-25T00:00:00.000Z',
          platform: 'web',
          unit: 'px',
          viewport: VP_640[0],
          screenshotPath: overviewPath,
          crops: [
            {
              id: 'CROP-1',
              findingIds: ['F-1'],
              rules: ['low-contrast-text'],
              severity: 'error',
              screenshotPath: cropPath,
              clip: { x: 0, y: 0, width: 80, height: 60 },
              summary: 'Crop #1',
            },
          ],
          analysis: {
            viewport: { width: 640, height: 480 },
            xRails: [], yRails: [],
            decisions: [],
            findings: [finding],
            metrics: {
              totalAtoms: 1,
              totalXRails: 0,
              totalYRails: 0,
              strongXRails: 0,
              strongYRails: 0,
              alignedEdgeCount: 0,
              offRailEdgeCount: 0,
              newRailEdgeCount: 0,
              railCoverageRatio: 1,
              offRailRatio: 0,
              findingCount: 1,
              crossRegionFindingCount: 0,
              gridScore: 95,
            },
            perf: { atomsExtracted: 1, analysisTimeMs: 1, xRailCount: 0, yRailCount: 0 },
          },
        },
      ],
      { lang: 'en' },
    );
    const reportPath = join(dir, 'report.html');
    writeFileSync(reportPath, html, 'utf8');

    const page = await browser.newPage({ viewport: { width: 960, height: 720 } });
    try {
      await page.goto(pathToFileURL(reportPath).href, { waitUntil: 'load' });
      // Open collapsed overview <details> so lazy-loaded overview <img> fetches
      await page.locator('details.full-shot summary').first().click();
      const widths = await page.evaluate(async () => {
        const imgs = Array.from(document.querySelectorAll('img')).filter((img) => img.id !== 'zoom-img');
        imgs.forEach((img) => {
          img.loading = 'eager';
        });
        await Promise.all(
          imgs.map((img) =>
            img.complete && img.naturalWidth > 0
              ? Promise.resolve()
              : new Promise<void>((res) => {
                  img.onload = () => res();
                  img.onerror = () => res();
                }),
          ),
        );
        return imgs.map((img) => ({ src: img.getAttribute('src'), w: img.naturalWidth }));
      });
      expect(widths.length).toBeGreaterThanOrEqual(2);
      for (const item of widths) expect(item.w, `Failed to load ${item.src}`).toBe(80);

      await page.locator('[data-zoom-src]').first().click();
      await page.waitForFunction(() => {
        const z = document.getElementById('zoom-img') as HTMLImageElement | null;
        return Boolean(z && z.complete && z.naturalWidth > 0);
      });
      const zoomWidth = await page.evaluate(
        () => (document.getElementById('zoom-img') as HTMLImageElement).naturalWidth,
      );
      expect(zoomWidth).toBe(80);
    } finally {
      await page.close();
    }
  }, 30_000);

  it('[P2-11 & P2-12] browser canvas redline avoids HUD on bottom-right subject and spreads 6 badges horizontally in shallow focusClip', async () => {
    const page = await browser.newPage({ viewport: { width: 640, height: 480 } });
    try {
      await page.setContent('<!doctype html><html><body style="margin:0;background:#ffffff"></body></html>');

      const brAtom = makeFrozenAtom('A-1', makeBoxRect(500, 472, 30, 8), { selector: '#br' });
      const brFinding: LayoutFinding = {
        id: 'R-1',
        rule: 'viewport-edge-flush',
        axis: 'spacing',
        severity: 'error',
        subject: brAtom,
        anchor: brAtom,
        deltaPx: 0,
        crossRegion: false,
        message: 'Flush edge',
      };
      const baseMetrics = {
        totalAtoms: 1,
        totalXRails: 0,
        totalYRails: 0,
        strongXRails: 0,
        strongYRails: 0,
        alignedEdgeCount: 0,
        offRailEdgeCount: 0,
        newRailEdgeCount: 0,
        railCoverageRatio: 1,
        offRailRatio: 0,
        crossRegionFindingCount: 0,
      };
      const brDto = buildOverlayDto(
        {
          viewport: { width: 640, height: 480 },
          xRails: [], yRails: [],
          decisions: [],
          findings: [brFinding],
          metrics: { ...baseMetrics, findingCount: 1, gridScore: 90 },
          perf: { atomsExtracted: 1, analysisTimeMs: 1, xRailCount: 0, yRailCount: 0 },
        },
        undefined,
        'px',
      );
      await page.evaluate(renderRailCanvasOverlayInBrowser, {
        dto: brDto,
        options: { showGlobalRails: false, showHud: true },
      });
      const brShot = await page.screenshot({ type: 'png' });
      const brPixels = countRedlineAccentPixels(brShot, { x0: 360, y0: 360, x1: 640, y1: 444 });
      expect(brPixels.red).toBeGreaterThan(200);

      const smallAtom = makeFrozenAtom('A-2', makeBoxRect(6, 15, 34, 10), { selector: '#s' });
      const sixFindings: LayoutFinding[] = Array.from({ length: 6 }, (_, i) => ({
        id: `F-${i + 1}`,
        rule: 'element-crowded',
        axis: 'spacing',
        severity: 'error',
        subject: smallAtom,
        anchor: smallAtom,
        deltaPx: 2,
        crossRegion: false,
        message: `Finding ${i + 1}`,
      }));
      const clipDto = buildOverlayDto(
        {
          viewport: { width: 640, height: 480 },
          xRails: [], yRails: [],
          decisions: [],
          findings: sixFindings,
          metrics: { ...baseMetrics, findingCount: 6, gridScore: 60 },
          perf: { atomsExtracted: 1, analysisTimeMs: 1, xRailCount: 0, yRailCount: 0 },
        },
        sixFindings,
        'px',
      );
      await page.evaluate(renderRailCanvasOverlayInBrowser, {
        dto: clipDto,
        options: { showGlobalRails: false, showHud: false, focusClip: { x: 0, y: 0, width: 640, height: 40 } },
      });
      const clipShot = await page.screenshot({
        type: 'png',
        clip: { x: 0, y: 0, width: 640, height: 40 },
      });
      const rightBand = countRedlineAccentPixels(clipShot, { x0: 200, y0: 0, x1: 640, y1: 40 });
      expect(rightBand.red).toBeGreaterThan(250);
    } finally {
      await page.close();
    }
  }, 30_000);

  it('[#18] cull.ts strictly caps occlusion verification rays at <= 640 (never 641)', async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    try {
      // 250 buttons placed strictly inside the center of the rounded curtain (0 visible corners,
      // 0 discovery rays since DOM walk completes, height=22 -> 3 rays each -> 213*3=639, #214 stops at 640).
      const buttons = Array.from({ length: 250 }, (_, i) => {
        const col = i % 16;
        const row = Math.floor(i / 16);
        return `<button style="position:absolute;left:${260 + col * 46}px;top:${160 + row * 28}px;width:40px;height:22px;background:#fff;border:1px solid #333">B${i}</button>`;
      }).join('');
      const openDivs = '<div>'.repeat(132);
      const closeDivs = '</div>'.repeat(132);
      await page.setContent(`<!doctype html><html><body style="margin:0;background:#fff;position:relative;width:1280px;height:800px">
        ${buttons}
        <div style="position:absolute;inset:0;overflow:hidden;border-radius:50%;z-index:10">
          ${openDivs}<div style="position:absolute;inset:0;background:#ffffff"></div>${closeDivs}
        </div>
      </body></html>`);

      await page.evaluate(() => {
        let calls = 0;
        const orig = document.elementsFromPoint.bind(document);
        document.elementsFromPoint = ((x: number, y: number) => {
          calls++;
          return orig(x, y);
        }) as typeof document.elementsFromPoint;
        (window as unknown as { __getEfpCalls: () => number }).__getEfpCalls = () => calls;
      });

      const raw = await page.evaluate(extractVisualAtomsInBrowser<true>, {
        returnJsonString: true as const,
      });
      const decoded = decodeDomExtractResult(raw);
      const totalCalls = await page.evaluate(
        () => (window as unknown as { __getEfpCalls: () => number }).__getEfpCalls(),
      );
      expect(decoded.atoms).toHaveLength(0);
      expect(decoded.stats.samplingTruncated).toBe(true);
      expect(totalCalls).toBe(640);
    } finally {
      await page.close();
    }
  }, 30_000);

  it('[R1-1] fullscreen <dialog>.showModal() (light DOM & 510-<i> open ShadowRoot) falls back offscreen when showPopover throws or beforetoggle cancels', async () => {
    const dialogStyle = `::backdrop{background:rgba(0,0,0,0.65)}#modal{position:fixed;inset:0;width:100vw;height:100vh;max-width:none;max-height:none;margin:0;padding:32px;border:none;background:#fff;box-sizing:border-box}`;
    const dialogMarkup = `<dialog id="modal"><div style="display:flex;gap:12px;align-items:center"><button id="b1" style="height:36px;padding:0 16px;background:#fff;color:#111;border:1px solid #333">Save</button><button id="b2" style="height:40px;padding:0 16px;background:#fff;color:#111;border:1px solid #333">Cancel</button></div></dialog>`;
    const lightHtml = `<!doctype html><html><head><style>${dialogStyle}</style></head><body>${dialogMarkup}<script>document.getElementById('modal').showModal();</script></body></html>`;
    const shadowHtml = `<!doctype html><html><body><div id="host"></div>${'<i></i>'.repeat(510)}<script>
      const sr = document.getElementById('host').attachShadow({ mode: 'open' });
      sr.innerHTML = ${JSON.stringify(`<style>${dialogStyle}</style>${dialogMarkup}`)};
      sr.getElementById('modal').showModal();
    </script></body></html>`;
    routes.set('/r1-1-modal', { contentType: 'text/html; charset=utf-8', body: lightHtml });
    routes.set('/r1-1-shadow-modal', { contentType: 'text/html; charset=utf-8', body: shadowHtml });
    const dir = createTempDir();

    const hooks: Array<readonly [string, (page: import('playwright').Page) => Promise<void>]> = [
      [
        'throw',
        async (page) => {
          await page.evaluate(() => {
            HTMLCanvasElement.prototype.showPopover = () => {
              throw new DOMException('blocked', 'NotAllowedError');
            };
          });
        },
      ],
      [
        'cancel',
        async (page) => {
          await page.evaluate(() => {
            document.addEventListener(
              'beforetoggle',
              (ev) => {
                if ((ev.target as Element | null)?.getAttribute('data-spatial-redline-layer') === 'true') {
                  ev.preventDefault();
                }
              },
              true,
            );
          });
        },
      ],
    ];

    for (const [routeKey, routePath] of [['light', '/r1-1-modal'], ['shadow510', '/r1-1-shadow-modal']] as const) {
      for (const [hookName, beforeScan] of hooks) {
        const res = await scanUrls({
          urls: [`${baseUrl}${routePath}`],
          viewports: VP_640,
          captureScreenshots: 'always',
          captureCrops: true,
          outDir: join(dir, `${routeKey}-${hookName}`),
          beforeScan,
        });
        expect(res.results[0].imageErrors ?? [], `${routeKey}-${hookName}`).toEqual([]);
        expect(countRedlineAccentPixels(readFileSync(res.results[0].screenshotPath!)).amber, `${routeKey}-${hookName} overview`).toBeGreaterThan(500);
        expect(countRedlineAccentPixels(readFileSync(res.results[0].crops![0].screenshotPath)).amber, `${routeKey}-${hookName} crop`).toBeGreaterThan(500);
      }
    }
  }, 60_000);

  it('[R1-2] real Chromium 2100-A placeholder alpha->beta on non-stable div > input stays unverified (never false resolved)', async () => {
    const makeHtml = (suffix: string, inputHeight: number) => `<!doctype html>
      <html><body style="margin:0;padding:24px;background:#fff;font-family:Arial,sans-serif">
        <nav style="display:flex;gap:12px;margin-bottom:16px">
          <a href="#1" style="color:#111;padding:6px 10px">Home</a>
          <a href="#2" style="color:#111;padding:6px 10px">Docs</a>
          <a href="#3" style="color:#111;padding:6px 10px">Pricing</a>
          <a href="#4" style="color:#111;padding:6px 10px">Blog</a>
          <a href="#5" style="color:#111;padding:6px 10px">About</a>
        </nav>
        <div style="display:flex;gap:12px;align-items:center">
          <input type="text" placeholder="${'A'.repeat(2100)}${suffix}" style="height:${inputHeight}px;width:220px;box-sizing:border-box;padding:0 10px;border:1px solid #333" />
          <button id="go" style="height:36px;padding:0 16px;background:#111;color:#fff;border:none">Go</button>
        </div>
      </body></html>`;

    routes.set('/r1-2-placeholder', { contentType: 'text/html; charset=utf-8', body: makeHtml('alpha', 40) });
    const before = await scanUrls({ urls: [`${baseUrl}/r1-2-placeholder`], viewports: VP_640, captureScreenshots: 'never' });
    expect(before.results[0].analysis.findings.some((f) => f.rule === 'row-height-inconsistent')).toBe(true);

    routes.set('/r1-2-placeholder', { contentType: 'text/html; charset=utf-8', body: makeHtml('beta', 36) });
    const after = await scanUrls({ urls: [`${baseUrl}/r1-2-placeholder`], viewports: VP_640, captureScreenshots: 'never' });
    const diff = diffScanFindings(before.results, after.results, { sameConfiguration: true }).filter(
      (c) => (c.before?.rule ?? c.after?.rule) === 'row-height-inconsistent',
    );
    expect(diff).toHaveLength(1);
    expect(diff[0].status).toBe('unverified');
  }, 45_000);

  it('[R1-4] real Chromium browser canvas renders 4/5/6/7 default buildOverlayDto element-crowded (+2px) badges in 640x40 clip with 0/0/0/0 overlaps', async () => {
    const page = await browser.newPage({ viewport: { width: 640, height: 480 } });
    try {
      await page.setContent('<!doctype html><html><body style="margin:0;background:#ffffff"></body></html>');
      const subj = makeFrozenAtom('A-1', makeBoxRect(6, 15, 34, 10), { selector: '#a' });
      const anchor = makeFrozenAtom('A-2', makeBoxRect(42, 15, 34, 10), { selector: '#b' });
      const baseMetrics = {
        totalAtoms: 2,
        totalXRails: 0,
        totalYRails: 0,
        strongXRails: 0,
        strongYRails: 0,
        alignedEdgeCount: 0,
        offRailEdgeCount: 0,
        newRailEdgeCount: 0,
        railCoverageRatio: 1,
        offRailRatio: 0,
        crossRegionFindingCount: 0,
      };

      for (const count of [4, 5, 6, 7]) {
        const findings: LayoutFinding[] = Array.from({ length: count }, (_, i) => ({
          id: `F-${i + 1}`,
          rule: 'element-crowded',
          axis: 'spacing',
          severity: 'error',
          subject: subj,
          anchor,
          deltaPx: 2,
          crossRegion: false,
          message: `Crowded ${i + 1}`,
        }));
        const dto = buildOverlayDto(
          {
            viewport: { width: 640, height: 480 },
            xRails: [],
            yRails: [],
            decisions: [],
            findings,
            metrics: { ...baseMetrics, findingCount: count, gridScore: 60 },
            perf: { atomsExtracted: 2, analysisTimeMs: 1, xRailCount: 0, yRailCount: 0 },
          },
          findings,
          'px',
        );
        expect(dto.findings[0].badgeText).toBe('F-1 element-crowded (+2px)');

        await page.evaluate(() => {
          const w = window as unknown as {
            __origFillRect?: CanvasRenderingContext2D['fillRect'];
            __badgeRects: Array<{ x: number; y: number; w: number; h: number }>;
          };
          if (!w.__origFillRect) w.__origFillRect = CanvasRenderingContext2D.prototype.fillRect;
          w.__badgeRects = [];
          const orig = w.__origFillRect;
          CanvasRenderingContext2D.prototype.fillRect = function (x, y, rw, rh) {
            if (typeof this.fillStyle === 'string' && this.fillStyle.toLowerCase() === '#dc2626') {
              w.__badgeRects.push({ x, y, w: rw, h: rh });
            }
            return orig.call(this, x, y, rw, rh);
          };
        });

        await page.evaluate(renderRailCanvasOverlayInBrowser, {
          dto,
          options: { showGlobalRails: false, showHud: false, focusClip: { x: 0, y: 0, width: 640, height: 40 } },
        });

        const rects = await page.evaluate(
          () => (window as unknown as { __badgeRects: Array<{ x: number; y: number; w: number; h: number }> }).__badgeRects,
        );
        expect(rects, `count=${count}`).toHaveLength(count);
        let overlaps = 0;
        for (let i = 0; i < rects.length; i++) {
          const a = rects[i];
          expect(a.x).toBeGreaterThanOrEqual(0);
          expect(a.x + a.w).toBeLessThanOrEqual(640);
          expect(a.y).toBeGreaterThanOrEqual(0);
          expect(a.y + a.h).toBeLessThanOrEqual(40);
          for (let j = i + 1; j < rects.length; j++) {
            const b = rects[j];
            if (a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y) overlaps++;
          }
        }
        expect(overlaps, `Browser overlap count for ${count} badges in 640x40`).toBe(0);
      }
    } finally {
      await page.close();
    }
  }, 30_000);
});
