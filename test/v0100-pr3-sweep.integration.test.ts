import { createServer, type Server } from 'node:http';
import { chromium, type Browser } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { scanUrls } from '../src/adapters/web/browser.js';
import { runResponsiveSweep } from '../src/adapters/web/dynamic/sweep.js';
import { probeSweepElementOverflowsInBrowser } from '../src/adapters/web/dynamic/sweep-overflow-probe.js';
import { analyzeCrossViewConsistency } from '../src/core/advisories/consistency.js';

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

  it('#1a/#1b Chromium: collapses /products/0..11 into one /products/:id template (0 FP) and records 250px container width as xs', async () => {
    const urls: string[] = [];
    for (let i = 0; i < 12; i++) {
      const path = `/products/${i}`;
      urls.push(`${baseUrl}${path}`);
      routes.set(
        path,
        `<!doctype html><html><body style="margin:0;padding:16px;font-family:Arial,sans-serif">
          <div style="width:250px;border:1px solid #cbd5e1;padding:8px;box-sizing:border-box">
            <button style="font-size:${i < 11 ? 14 : 16}px;padding:8px 12px;border:1px solid #94a3b8;background:#fff">Buy now</button>
          </div>
        </body></html>`,
      );
    }
    const scan = await scanUrls({
      urls,
      viewports: [{ id: 'desktop', label: 'Desktop', width: 1280, height: 800 }],
      captureScreenshots: 'never',
    });
    const allObs = scan.results.flatMap((r) => r.consistencyObservations ?? []);
    const btnObs = allObs.filter(
      (o) => o.observationKind === 'typography' && o.role === 'button-solid',
    );
    expect(btnObs).toHaveLength(12);
    // All 12 /products/0..11 collapse to ONE normalized templateKey while retaining full pageKey
    expect(new Set(btnObs.map((o) => o.templateKey)).size).toBe(1);
    expect(btnObs[0].templateKey).toBe(`${baseUrl}/products/:id#base`);
    expect(new Set(btnObs.map((o) => o.pageKey)).size).toBe(12);
    // 250px container recorded as 250 (xs), NOT viewport 1280 (xl)!
    expect(
      btnObs.every(
        (o) => o.observationKind === 'typography' && o.containerWidth === 250 && o.containerWidthBucket === 'xs',
      ),
    ).toBe(true);
    // One template cannot trigger 11/12 cross-view outlier!
    const consistency = analyzeCrossViewConsistency(allObs, { lang: 'en' });
    expect(consistency.typographyAdvisories ?? []).toHaveLength(0);
  }, 60_000);

  it('#8a/#8b Chromium: catches real ellipsis with 80px icon and has 0 FP on two 190px block texts + 365px empty child', async () => {
    const html = `<!doctype html><html><head><style>
      body { margin: 0; padding: 0; font-family: Arial, sans-serif; box-sizing: border-box; }
      #icon-ellip {
        display: block;
        width: 100%;
        max-width: 100%;
        height: 40px;
        line-height: 40px;
        font-size: 14px;
        padding: 0 8px;
        border: 1px solid #cbd5e1;
        background: #fff;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
        text-align: left;
        box-sizing: border-box;
      }
      #icon-ellip .icon-box {
        display: inline-block;
        width: 80px;
        height: 16px;
        background: #334155;
        vertical-align: middle;
        margin-right: 8px;
      }
      #two-block-fp {
        display: block;
        width: 100%;
        max-width: 100%;
        font-size: 14px;
        padding: 8px;
        border: 1px solid #cbd5e1;
        background: #fff;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
        text-align: left;
        box-sizing: border-box;
      }
      #two-block-fp .line { display: block; width: 190px; }
      #two-block-fp .spacer { display: block; width: 365px; height: 1px; }
    </style></head><body>
      <button id="icon-ellip"><span class="icon-box"></span>Workspace security and billing alerts</button>
      <button id="two-block-fp" style="margin-top:12px">
        <div class="line">Short first block line</div>
        <div class="line">Short second block line</div>
        <div class="spacer"></div>
      </button>
    </body></html>`;

    const page = await browser.newPage({ viewport: { width: 640, height: 600 } });
    try {
      await page.setContent(html);
      const res = await runResponsiveSweep(page, {
        baseWidths: [640, 320],
        maxWidths: 2,
        settleMs: 30,
        lang: 'en',
      });
      const degs = res.analysis.degradations ?? [];
      expect(
        degs.some((d) => d.kind === 'breakpoint-new-truncation' && d.selector.includes('#icon-ellip')),
      ).toBe(true);
      expect(
        degs.some((d) => d.kind === 'breakpoint-new-truncation' && d.selector.includes('#two-block-fp')),
      ).toBe(false);
    } finally {
      await page.close();
    }
  }, 30_000);

  it('#9a/#9b Chromium: catches inner 40px hard clip inside outer scrollable container and catches Shadow DOM truncation/hard clip', async () => {
    const html = `<!doctype html><html><head><style>
      body { margin: 0; padding: 12px; font-family: Arial, sans-serif; box-sizing: border-box; }
      .outer-scroll { width: 100%; overflow-x: auto; box-sizing: border-box; border: 1px solid #cbd5e1; }
      .scroll-inner { width: 520px; padding: 4px; box-sizing: border-box; }
      .inner-clip { width: 300px; overflow: hidden; box-sizing: border-box; border: 1px solid #94a3b8; }
      #nested-clip-btn { width: 280px; height: 36px; display: block; font-size: 14px; border: 1px solid #64748b; background: #fff; box-sizing: border-box; }
      @media (max-width: 360px) {
        .inner-clip { width: 240px; }
      }
    </style></head><body>
      <div class="outer-scroll">
        <div class="scroll-inner">
          <div class="inner-clip">
            <button id="nested-clip-btn">Nested hard clip</button>
          </div>
        </div>
      </div>
      <div id="shadow-host" style="margin-top:12px;width:100%"></div>
      <script>
        const host = document.getElementById('shadow-host');
        const root = host.attachShadow({ mode: 'open' });
        root.innerHTML = \`
          <style>
            .sh-wrap { width: 100%; overflow: hidden; box-sizing: border-box; }
            #sh-ellip { display: block; width: 100%; max-width: 100%; height: 36px; line-height: 36px; padding: 0 8px; font-size: 14px; border: 1px solid #cbd5e1; background: #fff; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; box-sizing: border-box; text-align: left; }
            #sh-clip { display: block; width: 340px; height: 36px; margin-top: 8px; font-size: 14px; border: 1px solid #cbd5e1; background: #fff; box-sizing: border-box; }
          </style>
          <div class="sh-wrap">
            <button id="sh-ellip">Shadow DOM workspace notification preferences text</button>
            <button id="sh-clip">Shadow DOM hard clipped button</button>
          </div>
        \`;
      </script>
    </body></html>`;

    const page = await browser.newPage({ viewport: { width: 640, height: 600 } });
    try {
      await page.setContent(html);
      const res = await runResponsiveSweep(page, {
        baseWidths: [640, 320],
        maxWidths: 2,
        settleMs: 30,
        lang: 'en',
      });
      const degs = res.analysis.degradations ?? [];
      expect(
        degs.some(
          (d) =>
            d.kind === 'breakpoint-right-edge-clip' &&
            d.selector.includes('#nested-clip-btn') &&
            d.overflowPx >= 35,
        ),
      ).toBe(true);
      expect(
        degs.some(
          (d) => d.kind === 'breakpoint-new-truncation' && d.selector.includes('#sh-ellip'),
        ),
      ).toBe(true);
      expect(
        degs.some(
          (d) => d.kind === 'breakpoint-right-edge-clip' && d.selector.includes('#sh-clip'),
        ),
      ).toBe(true);
    } finally {
      await page.close();
    }
  }, 30_000);

  it('#1 R2 Chromium: clamps 20,000px horizontal scroll rail containerWidth without dropping T0 findings', async () => {
    routes.set(
      '/wide-rail',
      `<!doctype html><html><body style="margin:0;padding:16px;font-family:Arial,sans-serif">
        <div style="width:100%;overflow-x:auto">
          <div style="width:20000px;padding:8px;box-sizing:border-box">
            <button id="rail-btn" style="font-size:14px;padding:8px 12px;border:1px solid #cbd5e1;background:#fff">Rail Action</button>
          </div>
        </div>
        <div style="position:relative;height:60px;margin-top:16px">
          <button id="ov-a" style="position:absolute;left:0;top:0;width:140px;height:36px;border:1px solid #94a3b8;background:#fff">Overlap A</button>
          <button id="ov-b" style="position:absolute;left:80px;top:0;width:140px;height:36px;border:1px solid #94a3b8;background:#fff">Overlap B</button>
        </div>
      </body></html>`,
    );
    const scan = await scanUrls({
      urls: [`${baseUrl}/wide-rail`],
      viewports: [{ id: 'desktop', label: 'Desktop', width: 1280, height: 800 }],
      captureScreenshots: 'never',
    });
    const view = scan.results[0];
    // Whole-page decode succeeds and T0 overlap finding is preserved!
    expect(view.analysis.findings.some((f) => f.rule === 'element-overlap')).toBe(true);
    const typoObs = (view.consistencyObservations ?? []).filter(
      (o) => o.observationKind === 'typography',
    );
    expect(typoObs.length).toBeGreaterThanOrEqual(1);
    expect(
      typoObs.every((o) => o.observationKind === 'typography' && (o.containerWidth ?? 0) <= 16_384),
    ).toBe(true);
  }, 30_000);

  it('#2/#3/#4 R2 Chromium: catches RTL-parent LTR-span ellipsis, ignores opacity:0 ancestor em, and catches Shadow DOM assignedSlot 280->240px clip', async () => {
    const html = `<!doctype html><html><head><style>
      body { margin: 0; padding: 12px; font-family: Arial, sans-serif; box-sizing: border-box; }
      #rtl-parent {
        direction: rtl;
        display: block;
        width: 100%;
        max-width: 100%;
        padding: 4px;
        border: 1px solid #cbd5e1;
        background: #fff;
        box-sizing: border-box;
      }
      #ltr-inner {
        direction: ltr;
        display: block;
        width: 100%;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
        font-size: 14px;
        text-align: left;
      }
      #opacity-zero-btn {
        display: block;
        width: 100%;
        max-width: 100%;
        height: 36px;
        line-height: 36px;
        padding: 0 8px;
        margin-top: 12px;
        font-size: 14px;
        border: 1px solid #cbd5e1;
        background: #fff;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
        text-align: left;
        box-sizing: border-box;
      }
      #opacity-zero-clip-btn {
        display: block;
        width: 100%;
        max-width: 100%;
        height: 36px;
        line-height: 36px;
        padding: 0 8px;
        margin-top: 12px;
        font-size: 14px;
        border: 1px solid #cbd5e1;
        background: #fff;
        white-space: nowrap;
        overflow: hidden;
        text-align: left;
        box-sizing: border-box;
      }
      #slotted-btn {
        display: block;
        width: 280px;
        height: 36px;
        font-size: 14px;
        border: 1px solid #64748b;
        background: #fff;
        box-sizing: border-box;
      }
    </style></head><body>
      <button id="rtl-parent">
        <span id="ltr-inner" dir="ltr">Workspace notification settings and billing alerts long text</span>
      </button>
      <button id="opacity-zero-btn">
        OK<span style="opacity:0;display:inline-block;width:420px"><em>Hidden forty-two-em ghost text extending 420px</em></span>
      </button>
      <button id="opacity-zero-clip-btn">
        OK<span style="opacity:0;display:inline-block;width:420px"><em>Hidden forty-two-em ghost text extending 420px</em></span>
      </button>
      <div id="slot-host" style="margin-top:12px">
        <button id="slotted-btn">Slotted 280px button</button>
      </div>
      <script>
        const host = document.getElementById('slot-host');
        const root = host.attachShadow({ mode: 'open' });
        root.innerHTML = \`
          <style>
            .narrow-frame { width: 320px; overflow: hidden; box-sizing: border-box; border: 1px solid #94a3b8; }
            @media (max-width: 360px) {
              .narrow-frame { width: 240px; }
            }
          </style>
          <div class="narrow-frame"><slot></slot></div>
        \`;
      </script>
    </body></html>`;

    const page = await browser.newPage({ viewport: { width: 640, height: 600 } });
    try {
      await page.setContent(html);
      const res = await runResponsiveSweep(page, {
        baseWidths: [640, 320],
        maxWidths: 2,
        settleMs: 30,
        lang: 'en',
      });
      const degs = res.analysis.degradations ?? [];
      // #2: RTL parent with explicit LTR inner span MUST detect real ellipsis truncation!
      expect(
        degs.some((d) => d.kind === 'breakpoint-new-truncation' && d.selector.includes('#rtl-parent')),
      ).toBe(true);
      // #3: opacity:0 ancestor containing <em> MUST produce 0 FP for both ellipsis and clip!
      expect(degs.some((d) => 'selector' in d && d.selector.includes('#opacity-zero-btn'))).toBe(false);
      expect(degs.some((d) => 'selector' in d && d.selector.includes('#opacity-zero-clip-btn'))).toBe(false);
      // #4: Shadow DOM assignedSlot projecting 280px button into 240px narrow shadow frame MUST catch ~40px clip!
      expect(
        degs.some(
          (d) =>
            d.kind === 'breakpoint-right-edge-clip' &&
            d.selector.includes('#slotted-btn') &&
            d.overflowPx >= 35,
        ),
      ).toBe(true);
    } finally {
      await page.close();
    }
  }, 30_000);

  it('#1 R3 Chromium: visibility:hidden ancestor with visibility:visible descendants catches ellipsis, self hard-clip, and 280->240 box clip', async () => {
    const html = `<!doctype html><html><head><style>
      body { margin: 0; padding: 12px; font-family: Arial, sans-serif; box-sizing: border-box; }
      .vis-hidden-anc { visibility: hidden; }
      #vis-ellip {
        visibility: visible;
        display: block;
        width: 100%;
        max-width: 100%;
        height: 36px;
        line-height: 36px;
        padding: 0 8px;
        font-size: 14px;
        border: 1px solid #cbd5e1;
        background: #fff;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
        text-align: left;
        box-sizing: border-box;
      }
      #vis-self-clip {
        visibility: visible;
        display: block;
        width: 100%;
        max-width: 100%;
        height: 36px;
        line-height: 36px;
        padding: 0 8px;
        margin-top: 8px;
        font-size: 14px;
        border: 1px solid #cbd5e1;
        background: #fff;
        white-space: nowrap;
        overflow: hidden;
        text-align: left;
        box-sizing: border-box;
      }
      .vis-frame {
        visibility: hidden;
        width: 320px;
        overflow: hidden;
        margin-top: 8px;
        border: 1px solid #94a3b8;
        box-sizing: border-box;
      }
      @media (max-width: 360px) {
        .vis-frame { width: 240px; }
      }
      #vis-box-clip {
        visibility: visible;
        display: block;
        width: 280px;
        height: 36px;
        font-size: 14px;
        border: 1px solid #64748b;
        background: #fff;
        box-sizing: border-box;
      }
    </style></head><body>
      <div class="vis-hidden-anc">
        <button id="vis-ellip"><span style="visibility:hidden"><em style="visibility:visible;font-style:normal">Workspace billing notification preferences long visible text</em></span></button>
        <button id="vis-self-clip"><span style="visibility:hidden"><em style="visibility:visible;font-style:normal">Workspace billing notification preferences hard clipped visible text</em></span></button>
      </div>
      <div class="vis-frame">
        <button id="vis-box-clip">Visible inside hidden frame</button>
      </div>
    </body></html>`;

    const page = await browser.newPage({ viewport: { width: 640, height: 600 } });
    try {
      await page.setContent(html);
      const res = await runResponsiveSweep(page, {
        baseWidths: [640, 320],
        maxWidths: 2,
        settleMs: 30,
        lang: 'en',
      });
      const degs = res.analysis.degradations ?? [];
      expect(
        degs.some((d) => d.kind === 'breakpoint-new-truncation' && d.selector.includes('#vis-ellip')),
      ).toBe(true);
      expect(
        degs.some(
          (d) => d.kind === 'breakpoint-right-edge-clip' && d.selector.includes('#vis-self-clip'),
        ),
      ).toBe(true);
      expect(
        degs.some(
          (d) =>
            d.kind === 'breakpoint-right-edge-clip' &&
            d.selector.includes('#vis-box-clip') &&
            d.overflowPx >= 35,
        ),
      ).toBe(true);
    } finally {
      await page.close();
    }
  }, 30_000);

  it('#2 R3 Chromium: two buttons with 8,192 transparent nodes each stay strictly constant-bounded in nextNode and getComputedStyle', async () => {
    const html = `<!doctype html><html><head><style>
      body { margin: 0; padding: 12px; font-family: Arial, sans-serif; }
      .heavy { display: block; width: 240px; height: 36px; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; border: 1px solid #cbd5e1; background: #fff; }
      .heavy-clip { display: block; width: 240px; height: 36px; overflow: hidden; white-space: nowrap; border: 1px solid #cbd5e1; background: #fff; margin-top: 8px; }
    </style></head><body>
      <button id="heavy-ellip" class="heavy"></button>
      <button id="heavy-clip" class="heavy-clip"></button>
      <script>
        for (const id of ['heavy-ellip', 'heavy-clip']) {
          const btn = document.getElementById(id);
          const frag = document.createDocumentFragment();
          for (let i = 0; i < 8192; i++) {
            const sp = document.createElement('span');
            sp.style.opacity = '0';
            sp.textContent = 'ghost ';
            frag.appendChild(sp);
          }
          btn.appendChild(frag);
        }
      </script>
    </body></html>`;

    const page = await browser.newPage({ viewport: { width: 320, height: 400 } });
    try {
      await page.setContent(html);
      const metrics = await page.evaluate((probeSrc: string) => {
        let nextNodeCalls = 0;
        let gcsCalls = 0;
        const origNext = TreeWalker.prototype.nextNode;
        const origGcs = window.getComputedStyle;
        TreeWalker.prototype.nextNode = function (...args) {
          nextNodeCalls++;
          return origNext.apply(this, args);
        };
        window.getComputedStyle = function (el, pseudo) {
          gcsCalls++;
          return origGcs.call(window, el, pseudo);
        } as typeof window.getComputedStyle;
        try {
          const fn = new Function(`return (${probeSrc});`)() as typeof probeSweepElementOverflowsInBrowser;
          const out = fn({
            sessionId: 'bench-8k',
            targets: [
              { selector: '#heavy-ellip', isRtl: false },
              { selector: '#heavy-clip', isRtl: false },
            ],
          });
          return { nextNodeCalls, gcsCalls, entries: out.entries };
        } finally {
          TreeWalker.prototype.nextNode = origNext;
          window.getComputedStyle = origGcs;
        }
      }, probeSweepElementOverflowsInBrowser.toString());

      // Strictly bounded per control (<= 64 nextNode steps per control -> <= 128 across 2 buttons, never 16,388!)
      expect(metrics.nextNodeCalls).toBeLessThanOrEqual(160);
      expect(metrics.gcsCalls).toBeLessThanOrEqual(320);
      expect(metrics.entries.every((e) => !e.isEllipsisTruncated && e.rightClipOverflowPx === 0)).toBe(true);
    } finally {
      await page.close();
    }
  }, 30_000);
});
