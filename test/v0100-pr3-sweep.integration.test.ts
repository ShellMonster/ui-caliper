import { createServer, type Server } from 'node:http';
import { chromium, type Browser } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { scanUrls } from '../src/adapters/web/browser.js';
import { runResponsiveSweep } from '../src/adapters/web/dynamic/sweep.js';

describe('PR 3 Chromium Integration: responsive sweep degradations, typography scaling, and 11D consistencyObservations', () => {
  let browser: Browser;
  let server: Server;
  let baseUrl: string;
  const routes = new Map<string, string>();

  beforeAll(async () => {
    browser = await chromium.launch({ headless: true });
    server = createServer((req, res) => {
      const html = routes.get(req.url ?? '/') ?? '<!doctype html><html><body></body></html>';
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(html);
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    if (!addr || typeof addr === 'string') throw new Error('Failed to bind server');
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterAll(async () => {
    await browser?.close();
    await new Promise<void>((resolve) => server?.close(() => resolve()));
  });

  it('catches 320px-only ellipsis truncation, hard right-edge clip, and inline collision with zero FP on literal ellipsis or horizontal scroll', async () => {
    const html = `<!doctype html><html><head><style>
      body { margin: 0; padding: 12px; font-family: Arial, sans-serif; box-sizing: border-box; }
      .ellip { display: block; width: 100%; max-width: 100%; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; height: 36px; line-height: 36px; font-size: 14px; border: 1px solid #cbd5e1; background: #fff; box-sizing: border-box; padding: 0 8px; }
      .clip-box { width: 100%; overflow: hidden; box-sizing: border-box; border: 1px solid #e2e8f0; padding: 4px; }
      .clip-btn { width: 320px; height: 36px; font-size: 14px; border: 1px solid #cbd5e1; background: #fff; display: block; box-sizing: border-box; }
      .scroll-box { width: 100%; overflow-x: auto; box-sizing: border-box; }
      .scroll-btn { width: 420px; height: 36px; font-size: 14px; border: 1px solid #cbd5e1; background: #fff; display: block; box-sizing: border-box; }
      .pair { position: relative; height: 48px; margin-top: 12px; }
      #col-a { position: absolute; left: 0; top: 0; width: 140px; height: 36px; border: 1px solid #cbd5e1; background: #fff; }
      #col-b { position: absolute; left: 180px; top: 0; width: 140px; height: 36px; border: 1px solid #cbd5e1; background: #fff; }
      @media (max-width: 340px) {
        #col-b { left: 90px; }
      }
    </style></head><body>
      <button id="real-trunc" class="ellip">Manage workspace notification preferences ok</button>
      <button id="literal-ellip" class="ellip" style="margin-top:8px">More…</button>
      <div class="clip-box" style="margin-top:8px">
        <button id="hard-clip" class="clip-btn">Hard clipped button</button>
      </div>
      <div class="scroll-box" style="margin-top:8px">
        <button id="scroll-ok" class="scroll-btn">Horizontally scrollable button</button>
      </div>
      <div class="pair">
        <button id="col-a">Left</button>
        <button id="col-b">Right</button>
      </div>
    </body></html>`;

    const page = await browser.newPage({ viewport: { width: 834, height: 800 } });
    try {
      await page.setContent(html);
      const res = await runResponsiveSweep(page, {
        baseWidths: [834, 393, 320],
        maxWidths: 3,
        settleMs: 30,
        lang: 'en',
      });
      const degs = res.analysis.degradations ?? [];
      expect(degs.some((d) => d.kind === 'breakpoint-new-truncation' && d.selector.includes('#real-trunc') && d.narrowerWidth === 320)).toBe(true);
      expect(degs.some((d) => d.kind === 'breakpoint-new-truncation' && d.selector.includes('#literal-ellip'))).toBe(false);
      expect(degs.some((d) => d.kind === 'breakpoint-right-edge-clip' && d.selector.includes('#hard-clip') && d.narrowerWidth === 320)).toBe(true);
      expect(degs.some((d) => d.kind === 'breakpoint-right-edge-clip' && d.selector.includes('#scroll-ok'))).toBe(false);
      expect(degs.some((d) => d.kind === 'breakpoint-inline-collision' && d.narrowerWidth === 320)).toBe(true);
      expect(res.analysis.affectsScore).toBe(false);
    } finally {
      await page.close();
    }
  }, 30_000);

  it('catches 393->320 missed downscale and 834px tablet overscale in real Chromium', async () => {
    const html = `<!doctype html><html><head><style>
      body { margin: 0; padding: 16px; font-family: Arial, sans-serif; }
      #hero { font-size: 28px; margin: 0 0 12px; }
      #sec { font-size: 22px; margin: 0 0 12px; }
      #btn-tablet { font-size: 15px; padding: 8px 12px; border: 1px solid #cbd5e1; background: #fff; }
      #btn-frozen { font-size: 16px; padding: 8px 12px; border: 1px solid #cbd5e1; background: #fff; margin-left: 8px; }
      @media (max-width: 1024px) and (min-width: 768px) {
        #btn-tablet { font-size: 19px; }
      }
      @media (max-width: 480px) {
        #hero { font-size: 24px; }
        #sec { font-size: 20px; }
        #btn-tablet { font-size: 14px; }
      }
      @media (max-width: 340px) {
        #hero { font-size: 20px; }
        #sec { font-size: 17px; }
        #btn-tablet { font-size: 12px; }
      }
    </style></head><body>
      <h1 id="hero">Workspace</h1>
      <h2 id="sec">Overview</h2>
      <div style="display:flex;align-items:center">
        <button id="btn-tablet">Open</button>
        <button id="btn-frozen">Save</button>
      </div>
    </body></html>`;

    const page = await browser.newPage({ viewport: { width: 1440, height: 800 } });
    try {
      await page.setContent(html);
      const res = await runResponsiveSweep(page, {
        baseWidths: [1440, 834, 393, 320],
        maxWidths: 4,
        settleMs: 30,
        lang: 'en',
      });
      const scaling = res.analysis.typographyScaling ?? [];
      expect(scaling.some((s) => s.reason === 'tablet-overscale' && s.selector?.includes('#btn-tablet'))).toBe(true);
      expect(scaling.some((s) => s.reason === 'missed-downscale' && s.selector?.includes('#btn-frozen'))).toBe(true);
    } finally {
      await page.close();
    }
  }, 30_000);

  it('emits 11D typography consistencyObservations from scanUrls', async () => {
    routes.set(
      '/typo',
      `<!doctype html><html><body style="margin:0;padding:24px;font-family:Arial,sans-serif">
        <h1 style="font-size:24px">Hello</h1>
        <button style="font-size:14px;padding:8px 12px;border:1px solid #cbd5e1;background:#fff">Action</button>
      </body></html>`,
    );
    const scan = await scanUrls({
      urls: [`${baseUrl}/typo`],
      viewports: [{ id: 'desktop', label: 'Desktop', width: 1280, height: 800 }],
      captureScreenshots: 'never',
    });
    const typoObs = (scan.results[0].consistencyObservations ?? []).filter(
      (o) => o.observationKind === 'typography',
    );
    expect(typoObs.length).toBeGreaterThanOrEqual(1);
    expect(typoObs[0].observationKind === 'typography' && typoObs[0].viewportBucket).toBe('xl');
  }, 30_000);
});
