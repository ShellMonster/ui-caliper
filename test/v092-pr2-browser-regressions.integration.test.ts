import { createServer, type Server } from 'node:http';
import { chromium, type Browser } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runFocusProbe } from '../src/adapters/web/dynamic/focus.js';
import { decodeDomExtractResult } from '../src/adapters/web/extractor/wire/decode.js';
import { extractVisualAtomsInBrowser } from '../src/adapters/web/programs/extractVisualAtomsInBrowser.js';
import { isolateWatermarkOverlaysInBrowser } from '../src/adapters/web/programs/isolateWatermarkOverlaysInBrowser.js';
import { restoreWatermarkOverlaysInBrowser } from '../src/adapters/web/programs/restoreWatermarkOverlaysInBrowser.js';
import { runWebScan } from '../src/adapters/web/scan/runner.js';
import { analyzeAtomsAndOptical } from '../src/core/pipeline.js';

describe('v0.9.2 PR 2 — Real Chromium Adapter, Hotspot, Lifecycle & Diff-Infra Regressions', () => {
  let browser: Browser;

  beforeAll(async () => {
    browser = await chromium.launch({ headless: true });
  });

  afterAll(async () => {
    await browser?.close();
  });

  it('[P1-1] 5,000 square buttons (80 cols) extract fast with 0 cull rays while preserving flush tabs and real backface culling', async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    try {
      await page.setContent(`<!doctype html><style>
        body { margin: 0; font-family: sans-serif; }
        .grid { display: grid; grid-template-columns: repeat(80, 14px); gap: 2px; padding: 4px; }
        .sq { width: 24px; height: 22px; border: 1px solid #333; border-radius: 0; background: #fff; font-size: 9px; padding: 0; }
      </style><div class="grid" id="g"></div>
      <script>
        const g = document.getElementById('g');
        const frag = document.createDocumentFragment();
        for (let i = 0; i < 5000; i++) {
          const b = document.createElement('button');
          b.className = 'sq';
          b.textContent = String(i % 10);
          frag.appendChild(b);
        }
        g.appendChild(frag);
      </script>`);

      const stats = await page.evaluate(
        (fnSrc) => {
          const orig = document.elementsFromPoint.bind(document);
          let rayCalls = 0;
          document.elementsFromPoint = ((x: number, y: number) => {
            rayCalls++;
            return orig(x, y);
          }) as typeof document.elementsFromPoint;
          const fn = new Function(`return (${fnSrc})`)() as typeof extractVisualAtomsInBrowser;
          const t0 = performance.now();
          const raw = fn({
            maxAtoms: 5000,
            maxDomNodesVisited: 20000,
            viewportOnly: false,
            returnJsonString: true,
          });
          const elapsedMs = performance.now() - t0;
          document.elementsFromPoint = orig;
          return { raw, elapsedMs, rayCalls };
        },
        extractVisualAtomsInBrowser.toString(),
      );

      const decoded = decodeDomExtractResult(stats.raw);
      expect(decoded.atoms.length).toBeGreaterThanOrEqual(4900);
      expect(stats.elapsedMs).toBeLessThan(2500);
      // Bounded rays: <= 1080 from optical masks (120*9) + <= 360 sparse discovery (vs 6000+ before P1-1 fix)
      expect(stats.rayCalls).toBeLessThanOrEqual(1500);

      // Positive check: real flush tab pair + real opaque blocker backface culling both still work
      await page.setContent(`<!doctype html><style>
        body { margin: 0; }
        .tabs { display: flex; margin: 20px; }
        .tab-l { width: 80px; height: 32px; border: 1px solid #333; border-radius: 6px 0 0 6px; background: #fff; }
        .tab-r { width: 80px; height: 32px; border: 1px solid #333; border-radius: 0 6px 6px 0; background: #eee; }
        #hidden-btn { position: absolute; left: 50px; top: 150px; width: 100px; height: 36px; z-index: 1; }
        #blocker { position: absolute; left: 20px; top: 100px; width: 300px; height: 200px; background: #ffffff; z-index: 5; }
      </style>
      <div class="tabs"><button id="t1" class="tab-l">One</button><button id="t2" class="tab-r">Two</button></div>
      <button id="hidden-btn">Behind</button>
      <div id="blocker"></div>`);

      const raw2 = await page.evaluate(extractVisualAtomsInBrowser<true>, { returnJsonString: true as const });
      const dec2 = decodeDomExtractResult(raw2);
      expect(dec2.atoms.find((a) => a.selector === '#t1')?.isFlushTabSegment).toBe(true);
      expect(dec2.atoms.find((a) => a.selector === '#t2')?.isFlushTabSegment).toBe(true);
      expect(dec2.atoms.some((a) => a.selector === '#hidden-btn')).toBe(false);
    } finally {
      await page.close();
    }
  });

  it('[P1-2] segment.ts respects maxDomNodesVisited on 1,600 aria-pressed=false buttons in role=group', async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    try {
      await page.setContent(`<!doctype html><style>
        body { margin: 0; }
        #grp { display: flex; flex-wrap: nowrap; width: 600px; height: 36px; border: 1px solid #ccc; overflow: hidden; }
        #grp button { width: 30px; height: 32px; flex-shrink: 0; }
      </style><div id="grp" role="group"></div>
      <script>
        const g = document.getElementById('grp');
        for (let i = 0; i < 1600; i++) {
          const b = document.createElement('button');
          b.setAttribute('aria-pressed', 'false');
          b.textContent = 'B';
          g.appendChild(b);
        }
      </script>`);

      const { rectCalls, raw } = await page.evaluate(
        (fnSrc) => {
          const orig = Element.prototype.getBoundingClientRect;
          let count = 0;
          Element.prototype.getBoundingClientRect = function (this: Element) {
            count++;
            return orig.call(this);
          };
          const fn = new Function(`return (${fnSrc})`)() as typeof extractVisualAtomsInBrowser;
          const res = fn({ maxDomNodesVisited: 100, returnJsonString: true });
          Element.prototype.getBoundingClientRect = orig;
          return { rectCalls: count, raw: res };
        },
        extractVisualAtomsInBrowser.toString(),
      );

      const decoded = decodeDomExtractResult(raw);
      expect(decoded.stats.stopReason).toBe('max-dom-nodes');
      // Previously called getBoundingClientRect() on all 1,600 children inside isSegmentedTrack
      expect(rectCalls).toBeLessThan(800);
    } finally {
      await page.close();
    }
  });

  it('[P1-3] dynamic probes run AFTER baseline capture so matchMedia mutation cannot pollute baseline score', async () => {
    const server: Server = createServer((_req, res) => {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.end(`<!doctype html><style>
        body { margin: 0; background: #ffffff; font-family: Arial, sans-serif; }
        #cta { position: absolute; left: 40px; top: 40px; width: 160px; height: 40px;
               background: #1d4ed8; color: #ffffff; border: none; border-radius: 6px; font-size: 15px; }
        #cta:focus-visible { outline: 3px solid #111111; outline-offset: 2px; }
        .polluted { background: #cccccc !important; color: #dddddd !important; }
      </style>
      <button id="cta">Continue</button>
      <script>
        // Hostile page listener that mutates button contrast if viewport is resized during sweep
        window.matchMedia('(max-width: 700px)').addEventListener('change', () => {
          document.getElementById('cta').classList.add('polluted');
        });
      </script>`);
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
    const port = (server.address() as { port: number }).port;
    try {
      const scan = await runWebScan({
        urls: [`http://127.0.0.1:${port}/`],
        viewports: [{ id: 'desk', label: 'Desk', width: 1024, height: 640 }],
        captureScreenshots: 'never',
        focusProbe: true,
        responsiveSweep: true,
        extendedChecks: true,
      });
      expect(scan.results).toHaveLength(1);
      const view = scan.results[0];
      expect(view.phase).toBe('complete');
      expect(view.analysis.findings.filter((f) => f.rule === 'low-contrast-text')).toHaveLength(0);
      expect(view.analysis.metrics.gridScore).toBe(100);
      expect(view.analysis.comparisons?.responsiveSweep?.widthsEvaluated.length).toBeGreaterThan(1);
      expect(view.analysis.comparisons?.focusProbes?.length).toBeGreaterThanOrEqual(1);
      expect(view.provenance?.effectiveConfig?.focusProbe).toBe(true);
      expect(view.provenance?.effectiveConfig?.responsiveSweep).toBe(true);
    } finally {
      await new Promise<void>((r) => server.close(() => r()));
    }
  });

  it('[P1-4] occlusion.ts respects z-index paint stack regardless of header/nav DOM order and protects pointer-events:none headings', async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    try {
      const makeHtml = (headerFirst: boolean) => {
        const hdr = `<header id="hdr" style="position:fixed;top:0;left:0;width:1280px;height:64px;background:#222;z-index:2;"></header>`;
        const nav = `<nav id="top-nav" style="position:fixed;top:0;left:0;width:1280px;height:64px;background:#111;z-index:3;"></nav>`;
        return `<!doctype html><style>body{margin:0}</style>
          ${headerFirst ? hdr + nav : nav + hdr}
          <button id="covered" style="position:absolute;left:40px;top:24px;width:120px;height:36px;z-index:1;">Hit</button>
          <h2 id="above-heading" style="position:fixed;left:300px;top:16px;z-index:10;pointer-events:none;color:#fff;">OnTop</h2>`;
      };

      const occluders: string[] = [];
      for (const headerFirst of [true, false]) {
        await page.setContent(makeHtml(headerFirst));
        const raw = await page.evaluate(extractVisualAtomsInBrowser<true>, { returnJsonString: true as const });
        const dec = decodeDomExtractResult(raw);
        const btnOcc = dec.pageMeta?.occludedControls?.find((o) => o.occludedSelector === '#covered');
        expect(btnOcc).toBeDefined();
        occluders.push(btnOcc!.occluderSelector);
        // pointer-events:none heading with z-index:10 above z=3 nav MUST NOT be falsely flagged
        expect(
          dec.pageMeta?.occludedControls?.some((o) => o.occludedSelector === '#above-heading'),
        ).toBe(false);
      }
      expect(occluders).toEqual(['#top-nav', '#top-nav']);
    } finally {
      await page.close();
    }
  });

  it('[P1-5] buttons scrolled completely out of overflow:auto/hidden containers do not emit element-crowded', async () => {
    const page = await browser.newPage({ viewport: { width: 1024, height: 640 } });
    try {
      for (const overflow of ['auto', 'hidden'] as const) {
        await page.setContent(`<!doctype html><style>
          body { margin: 0; }
          .box { width: 320px; height: 40px; overflow: ${overflow}; border: 1px solid #ccc; }
          .row { margin-top: 88px; display: flex; gap: 0; }
          .btn { width: 80px; height: 32px; border-radius: 6px; border: 1px solid #333; background: #fff; }
        </style>
        <div class="box"><div class="row"><button class="btn">A</button><button class="btn">B</button></div></div>`);

        const raw = await page.evaluate(extractVisualAtomsInBrowser<true>, {
          includeCoverage: true,
          returnJsonString: true as const,
        });
        const dec = decodeDomExtractResult(raw);
        expect(dec.atoms).toHaveLength(0);
        expect(dec.coverage?.buttonCorners ?? []).toHaveLength(0);

        const analysis = analyzeAtomsAndOptical({
          atoms: dec.atoms,
          viewport: dec.viewport,
          platform: 'web',
          unit: 'px',
          scaleFactor: 1,
          extendedChecks: true,
          buttonCorners: dec.coverage?.buttonCorners,
        });
        expect(analysis.findings.filter((f) => f.rule === 'element-crowded')).toHaveLength(0);
      }
    } finally {
      await page.close();
    }
  });

  it('[P1-6] 513px h1 succeeds under coverageMode=enhanced + advisories=all', async () => {
    const server: Server = createServer((_req, res) => {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.end(`<!doctype html><body style="margin:0"><h1 style="font-size:513px;margin:0">XL</h1><button>Go</button></body>`);
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
    const port = (server.address() as { port: number }).port;
    try {
      const scan = await runWebScan({
        urls: [`http://127.0.0.1:${port}/`],
        viewports: [{ id: 'desk', label: 'Desk', width: 1024, height: 640 }],
        captureScreenshots: 'never',
        coverageMode: 'enhanced',
        analyzerOptions: { advisories: 'all' },
      });
      expect(scan.results).toHaveLength(1);
      expect(scan.results[0].phase).toBe('complete');
      expect(scan.results[0].error).toBeUndefined();
    } finally {
      await new Promise<void>((r) => server.close(() => r()));
    }
  });

  it('[P2-1] sliding pixel-quota scheduler backfills fast URLs ahead of slow URLs while preserving slot order', async () => {
    const server: Server = createServer((req, res) => {
      const isSlow = req.url?.includes('slow');
      const delay = isSlow ? 320 : 15;
      setTimeout(() => {
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.end(`<!doctype html><body><button>${req.url}</button></body>`);
      }, delay);
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
    const port = (server.address() as { port: number }).port;
    const urls = [
      `http://127.0.0.1:${port}/slow-1`,
      `http://127.0.0.1:${port}/fast-1`,
      `http://127.0.0.1:${port}/slow-2`,
      `http://127.0.0.1:${port}/fast-2`,
      `http://127.0.0.1:${port}/slow-3`,
      `http://127.0.0.1:${port}/fast-3`,
      `http://127.0.0.1:${port}/slow-4`,
      `http://127.0.0.1:${port}/fast-4`,
    ];
    try {
      const t0 = performance.now();
      const scan = await runWebScan({
        urls,
        viewports: [{ id: 'sm', label: 'Small', width: 640, height: 480 }],
        concurrency: 2,
        captureScreenshots: 'never',
        checkPillOptical: false,
      });
      const elapsedMs = performance.now() - t0;
      expect(scan.results.map((r) => r.url)).toEqual(urls);
      // With sliding concurrency=2, 4 slow + 4 fast backfills across 2 slots (~2-3 slow waves),
      // confirming no stall/deadlock and deterministic URL ordering.
      expect(elapsedMs).toBeLessThan(15_000);
    } finally {
      await new Promise<void>((r) => server.close(() => r()));
    }
  }, 15_000);

  it('[P2-4] folds=1 records real window.scrollY set by beforeScan in provenance.key.scrollY', async () => {
    const server: Server = createServer((_req, res) => {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.end(`<!doctype html><body style="margin:0;height:2400px"><button style="margin-top:760px">Below</button></body>`);
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
    const port = (server.address() as { port: number }).port;
    try {
      const scan = await runWebScan({
        urls: [`http://127.0.0.1:${port}/`],
        viewports: [{ id: 'desk', label: 'Desk', width: 1024, height: 640 }],
        folds: 1,
        captureScreenshots: 'never',
        checkPillOptical: false,
        beforeScan: async (p) => {
          await p.evaluate(() => window.scrollTo(0, 700));
        },
      });
      expect(scan.results).toHaveLength(1);
      expect(scan.results[0].provenance?.key.scrollY).toBe(700);
    } finally {
      await new Promise<void>((r) => server.close(() => r()));
    }
  });

  it('[P2-5, P2-6, P2-7, P2-8] fixed-in-overflow, shadow slot clip, overflow-clip-margin, shadow menuitem dedup & segmented rejection', async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    try {
      await page.setContent(`<!doctype html><style>
        body { margin: 0; }
        .zero-ov { width: 0; height: 0; overflow: hidden; }
        .off-ov { position: absolute; left: 0; top: 1400px; width: 200px; height: 60px; overflow: auto; }
        #fixed-from-zero { position: fixed; left: 20px; top: 20px; width: 100px; height: 32px; }
        #fixed-from-off { position: fixed; left: 140px; top: 20px; width: 100px; height: 32px; }
        .clip-margin-box { position: absolute; left: 20px; top: 100px; width: 80px; height: 40px; overflow: clip; overflow-clip-margin: 40px; }
        #margin-btn { position: relative; left: 84px; top: 4px; width: 32px; height: 28px; }
        .wide-seg { position: absolute; left: 20px; top: 200px; width: 720px; height: 36px; display: flex; border: 1px solid #999; }
        .wide-seg button { width: 360px; height: 34px; border: 1px solid #666; }
      </style>
      <!-- P2-5 -->
      <div class="zero-ov"><button id="fixed-from-zero">ZeroFix</button></div>
      <div class="off-ov"><button id="fixed-from-off">OffFix</button></div>
      <!-- P2-6 (slot clip in shadow + overflow-clip-margin) -->
      <div id="slot-host" style="position:absolute;left:20px;top:300px;width:80px;height:40px;">
        <button id="slotted-clipped" style="position:absolute;left:200px;top:4px;width:80px;height:32px;">Out</button>
      </div>
      <div class="clip-margin-box"><button id="margin-btn">In</button></div>
      <!-- P2-8 -->
      <div class="wide-seg" data-segmented-control="true">
        <button id="wide-b1">Left</button><button id="wide-b2">Right</button>
      </div>
      <script>
        const sh = document.getElementById('slot-host').attachShadow({ mode: 'open' });
        sh.innerHTML = '<div style="position:relative;width:80px;height:40px;overflow:hidden;"><slot></slot></div>';
      </script>`);

      const raw = await page.evaluate(extractVisualAtomsInBrowser<true>, {
        includeWebTargets: true,
        returnJsonString: true as const,
      });
      const dec = decodeDomExtractResult(raw);

      // P2-5: both fixed buttons extracted in atoms AND webTargets
      expect(dec.atoms.some((a) => a.selector === '#fixed-from-zero')).toBe(true);
      expect(dec.atoms.some((a) => a.selector === '#fixed-from-off')).toBe(true);
      expect(dec.webTargets?.some((t) => t.selector === '#fixed-from-zero')).toBe(true);
      expect(dec.webTargets?.some((t) => t.selector === '#fixed-from-off')).toBe(true);

      // P2-6: slotted absolute button outside shadow overflow:hidden is clipped; button inside overflow-clip-margin is kept
      expect(dec.atoms.some((a) => a.selector === '#slotted-clipped')).toBe(false);
      expect(dec.atoms.some((a) => a.selector === '#margin-btn')).toBe(true);

      // P2-8: 720x36 data-segmented-control with 2 equal-width buttons without selection is NOT merged
      expect(dec.atoms.some((a) => a.subKind === 'segmented')).toBe(false);
      expect(dec.atoms.some((a) => a.selector === '#wide-b1')).toBe(true);
      expect(dec.atoms.some((a) => a.selector === '#wide-b2')).toBe(true);

      // P2-7: shadow menuitem deduplicates inner button just like light DOM
      await page.setContent(`<!doctype html><style>
        body { margin: 0; }
        x-item { display: block; width: 160px; height: 36px; }
      </style>
      <div role="menu" style="width:180px;">
        <x-item id="mi-1" role="menuitem"></x-item>
      </div>
      <script>
        const mi = document.getElementById('mi-1');
        const sr = mi.attachShadow({ mode: 'open' });
        sr.innerHTML = '<button style="width:160px;height:36px;">Copy</button>';
      </script>`);

      const rawMenu = await page.evaluate(extractVisualAtomsInBrowser<true>, {
        excludeOverlays: false,
        includeOverlayOptions: true,
        returnJsonString: true as const,
      });
      const decMenu = decodeDomExtractResult(rawMenu);
      const controls = decMenu.atoms.filter((a) => a.kind === 'control');
      expect(controls).toHaveLength(1);
      expect(controls[0].selector).toBe('#mi-1');
    } finally {
      await page.close();
    }
  });

  it('[P2-9, P2-10, P2-11, Diff-27] srcdoc shadow button, scaleX(-1) & fractional scale iframe mapping, transformed-clip fixed iframe skip & stable scope.id', async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    try {
      await page.setContent(`<!doctype html><style>
        body { margin: 0; }
        #f-shadow { position: absolute; left: 20px; top: 20px; width: 220px; height: 80px; border: 0; }
        #f-flip { position: absolute; left: 300px; top: 20px; width: 200px; height: 80px; border: 0; transform: scaleX(-1); }
        #f-scale { position: absolute; left: 20px; top: 140px; width: 300px; height: 90px; border: 0; transform: scale(0.66666667); transform-origin: 0 0; }
        .tf-clip { position: absolute; left: 600px; top: 20px; width: 40px; height: 40px; overflow: hidden; transform: translateX(0); }
        #f-tf-clipped { position: fixed; left: 200px; top: 0; width: 180px; height: 80px; border: 0; }
      </style>
      <iframe id="f-shadow" srcdoc='<!doctype html><body style="margin:0"><div id="sh"></div><script>
        const r = document.getElementById("sh").attachShadow({mode:"open"});
        r.innerHTML = "<button id=sbtn style=position:absolute;left:10px;top:10px;width:100px;height:32px>ShadowGo</button>";
      </script></body>'></iframe>
      <iframe id="f-flip" srcdoc='<!doctype html><body style="margin:0"><button id="flip-btn" style="position:absolute;left:20px;top:10px;width:60px;height:30px">Flip</button></body>'></iframe>
      <iframe id="f-scale" srcdoc='<!doctype html><body style="margin:0"><button id="scale-btn" style="position:absolute;left:150px;top:30px;width:90px;height:30px">Scale</button></body>'></iframe>
      <div class="tf-clip">
        <iframe id="f-tf-clipped" srcdoc='<!doctype html><body style="margin:0"><button id="clip-btn" style="width:100px;height:32px">Clip</button></body>'></iframe>
      </div>`);

      await page.frameLocator('#f-flip').locator('#flip-btn').waitFor({ state: 'visible' });
      await page.frameLocator('#f-scale').locator('#scale-btn').waitFor({ state: 'visible' });

      const raw = await page.evaluate(extractVisualAtomsInBrowser<true>, {
        includeCoverage: true,
        returnJsonString: true as const,
      });
      const dec = decodeDomExtractResult(raw);
      const actions = (dec.witnesses ?? []).filter((w) => w.kind === 'action');

      // P2-9: shadow button inside srcdoc iframe collected
      expect(actions.some((a) => a.subject.label === 'ShadowGo')).toBe(true);

      // P2-10: scaleX(-1) button at local x=[20..80] in iframe [300..500] flips to x=[420..480]
      const flipAct = actions.find((a) => a.subject.selector === '#flip-btn');
      expect(flipAct).toBeDefined();
      expect(Math.abs(flipAct!.subject.rect.left - 420)).toBeLessThanOrEqual(1);
      expect(Math.abs(flipAct!.subject.rect.right - 480)).toBeLessThanOrEqual(1);

      // P2-10: scale(0.66666667) at origin (20,140): local x=[150..240] maps to [120..180]
      const scaleAct = actions.find((a) => a.subject.selector === '#scale-btn');
      expect(scaleAct).toBeDefined();
      expect(Math.abs(scaleAct!.subject.rect.left - 120)).toBeLessThanOrEqual(1);
      expect(Math.abs(scaleAct!.subject.rect.right - 180)).toBeLessThanOrEqual(1);

      // P2-11: fixed iframe clipped by transformed overflow:hidden ancestor is skipped
      expect(
        (dec.coverage?.frameSkips ?? []).some(
          (s) => s.selector === '#f-tf-clipped' && s.reason === 'hidden',
        ),
      ).toBe(true);
      expect(actions.some((a) => a.subject.selector === '#clip-btn')).toBe(false);

      // Diff-27: deterministic stable scope IDs
      expect((dec.scopes ?? []).some((s) => s.id === 'doc:0/frame:id-f-shadow')).toBe(true);
      expect((dec.scopes ?? []).some((s) => s.id === 'doc:0/frame:id-f-flip')).toBe(true);
      expect((dec.scopes ?? []).some((s) => s.id === 'doc:0/frame:id-f-scale')).toBe(true);
    } finally {
      await page.close();
    }
  });

  it('[P2-13, P2-14, Diff-28, Diff-29] hidden duplicate aria-label focus probe, SVG pattern chart protection, label short-hash & healthyImages', async () => {
    const page = await browser.newPage({ viewport: { width: 1024, height: 640 } });
    try {
      const png1x1 =
        'data:image/svg+xml,' +
        encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80"><rect width="80" height="80" fill="#2563eb"/></svg>');
      await page.setContent(`<!doctype html><style>
        body { margin: 0; background: #fff; font-family: Arial, sans-serif; }
        button:focus-visible { outline: 3px solid #2563eb; outline-offset: 2px; }
        #chart-svg { position: fixed; inset: 0; width: 100vw; height: 100vh; pointer-events: none; z-index: 2; }
      </style>
      <!-- P2-13: hidden duplicate aria-label before visible target -->
      <button aria-label="Close" style="display:none">Hidden</button>
      <button aria-label="Close" style="position:absolute;left:40px;top:40px;width:90px;height:36px;background:#fff;border:1px solid #333;">Close</button>
      <!-- Diff-28: long label vs short label + img alt/src -->
      <button id="long-a" style="position:absolute;left:40px;top:100px;width:240px;height:36px;">Submit enterprise onboarding workflow alpha</button>
      <button id="long-b" style="position:absolute;left:300px;top:100px;width:240px;height:36px;">Submit enterprise onboarding workflow beta</button>
      <button id="short-btn" style="position:absolute;left:560px;top:100px;width:100px;height:36px;">Save</button>
      <img id="good-img" alt="Quarterly Chart" src="${png1x1}" style="position:absolute;left:40px;top:160px;width:80px;height:80px;" />
      <!-- P2-14: fullscreen pointer-events:none SVG chart with <pattern> gridlines + polyline + title -->
      <svg id="chart-svg" viewBox="0 0 1024 640">
        <defs><pattern id="grid" width="40" height="40" patternUnits="userSpaceOnUse"><path d="M 40 0 L 0 0 0 40" fill="none" stroke="#eee"/></pattern></defs>
        <rect width="1024" height="640" fill="url(#grid)" opacity="0.2" />
        <polyline points="40,500 200,420 400,460 600,320" fill="none" stroke="#2563eb" stroke-width="2" />
        <text x="40" y="300" fill="#111">Quarterly Revenue</text>
      </svg>`);

      const raw = await page.evaluate(extractVisualAtomsInBrowser<true>, { returnJsonString: true as const });
      const dec = decodeDomExtractResult(raw);

      // P2-13: visible Close button gets unambiguous selector AND runFocusProbe works even with non-unique selector!
      const closeAtom = dec.atoms.find((a) => a.label === 'button "Close"');
      expect(closeAtom).toBeDefined();
      expect(closeAtom!.selector).not.toBe('button[aria-label="Close"]');

      const focusRes = await runFocusProbe(page, {
        targets: [
          {
            selector: 'button[aria-label="Close"]',
            targetRect: closeAtom!.rect,
          },
        ],
        viewport: dec.viewport,
      });
      expect(focusRes.evaluations).toHaveLength(1);
      expect(focusRes.evaluations[0].state).not.toBe('unverified');
      expect(focusRes.evaluations[0].changedPixels).toBeGreaterThan(20);

      // P2-14: SVG chart with <pattern> gridlines is NOT isolated as watermark
      const wm = await page.evaluate(isolateWatermarkOverlaysInBrowser, { shieldId: 'pr2-test' });
      expect(wm.isolatedCount).toBe(0);
      await page.evaluate(restoreWatermarkOverlaysInBrowser, { shieldId: 'pr2-test' });

      // Diff-28: truncated labels get distinct …#<8hex> while short label stays unchanged
      const labelA = dec.atoms.find((a) => a.selector === '#long-a')?.label;
      const labelB = dec.atoms.find((a) => a.selector === '#long-b')?.label;
      const labelShort = dec.atoms.find((a) => a.selector === '#short-btn')?.label;
      expect(labelA).toMatch(/…#[0-9a-f]{8}"$/);
      expect(labelB).toMatch(/…#[0-9a-f]{8}"$/);
      expect(labelA).not.toBe(labelB);
      expect(labelShort).toBe('button "Save"');

      // Diff-29: healthyImages captures visible loaded non-distorted <img> with alt label
      expect(dec.pageMeta?.healthyImages).toContainEqual({
        selector: '#good-img',
        label: 'img "Quarterly Chart"',
      });
    } finally {
      await page.close();
    }
  });

  it('[Review R5] dense 214/300 buttons under 23/24/130-depth square & ellipse curtains never leak occluded buttons and honestly propagate truncation', async () => {
    const buildHtml = (btnCount: number, depth: number, rounded: boolean): string => {
      const openW = '<div style="position:static">'.repeat(depth);
      const closeW = '</div>'.repeat(depth);
      return `<!doctype html><style>
        body { margin: 0; position: relative; width: 1280px; height: 800px; }
        .grid { display: grid; grid-template-columns: repeat(20, 60px); grid-auto-rows: 42px; }
        button { width: 52px; height: 32px; margin: 0; }
        .outer { position: absolute; inset: 0; overflow: hidden; z-index: 10; ${rounded ? 'border-radius: 50%;' : ''} }
        .inner { position: absolute; inset: 0; background: #fff; border-radius: 0; }
      </style>
      <div class="grid" id="g"></div>
      <div class="outer">${openW}<div class="inner"></div>${closeW}</div>
      <script>(() => {
        const g = document.getElementById('g');
        for (let i = 0; i < ${btnCount}; i++) {
          const b = document.createElement('button');
          b.textContent = 'B' + i;
          g.appendChild(b);
        }
      })();</script>`;
    };

    const routes: Record<string, string> = {
      '/sq-23': buildHtml(300, 23, false),
      '/sq-24': buildHtml(300, 24, false),
      '/el-24': buildHtml(300, 24, true),
      '/sq-130': buildHtml(300, 130, false),
      '/sq-130-214': buildHtml(214, 130, false),
    };
    const server: Server = createServer((req, res) => {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.end(routes[req.url ?? '/'] ?? '<!doctype html><body></body>');
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
    const port = (server.address() as { port: number }).port;
    const scanOne = async (path: string) =>
      runWebScan({
        urls: [`http://127.0.0.1:${port}${path}`],
        viewports: [{ id: 'desk', label: 'Desktop', width: 1280, height: 800 }],
        captureScreenshots: 'never',
        checkPillOptical: false,
        colorScheme: 'light',
      });

    try {
      // ① 23 & 24 wrapper divs + square white curtain (<= 128 memoized cap): fast-cull 300/300 -> 0 buttons, 0 FP, complete=true
      for (const path of ['/sq-23', '/sq-24']) {
        const res = await scanOne(path);
        const view = res.results[0];
        expect(view.analysis.decisions.filter((d) => d.kind === 'control')).toHaveLength(0);
        expect(view.analysis.findings.filter((f) => f.rule === 'viewport-edge-flush')).toHaveLength(0);
        expect(view.analysis.coverage?.geometry.truncated).toBe(false);
        expect(view.provenance?.complete).toBe(true);
      }

      // ② 24 wrapper divs + border-radius:50% ellipse curtain + 300 buttons: ray budget exhausts ->
      //    0 leaked interior occluded buttons, truncated=true, provenance.complete=false
      const el24 = (await scanOne('/el-24')).results[0];
      const leakedInterior = el24.analysis.decisions.filter((d) => {
        if (d.kind !== 'control') return false;
        const cx = (d.rect.left + d.rect.right) / 2;
        const cy = (d.rect.top + d.rect.bottom) / 2;
        const nx = (cx - 640) / 640;
        const ny = (cy - 400) / 400;
        return nx * nx + ny * ny < 0.85;
      });
      expect(leakedInterior).toHaveLength(0);
      expect(el24.analysis.coverage?.geometry.truncated).toBe(true);
      expect(el24.provenance?.complete).toBe(false);

      // ③ 130 wrapper divs (> MAX_CULL_ANCESTOR_DEPTH=128) + square curtain + 214/300 buttons:
      //    falls back to rays -> exhausts budget -> 0 leaked buttons, 0 viewport-edge-flush FP, truncated=true, complete=false
      for (const path of ['/sq-130-214', '/sq-130']) {
        const deep = (await scanOne(path)).results[0];
        expect(deep.analysis.decisions.filter((d) => d.kind === 'control')).toHaveLength(0);
        expect(deep.analysis.findings.filter((f) => f.rule === 'viewport-edge-flush')).toHaveLength(0);
        expect(deep.analysis.coverage?.geometry.truncated).toBe(true);
        expect(deep.provenance?.complete).toBe(false);
      }
    } finally {
      await new Promise<void>((r) => server.close(() => r()));
    }
  }, 20_000);
});
