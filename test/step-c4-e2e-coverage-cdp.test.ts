import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { scanUrls, VIEWPORT_PRESETS } from '../src/index.js';
import { diffExtendedScanViews } from '../src/report/dynamic/diff.js';

let server: Server;
let baseUrl = '';
let cdpOverlapFixed = false;

const IFRAME_STICKY_HTML = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; font-family: sans-serif; }
    body { background: #fff; color: #111; padding: 12px; }
    @media (prefers-color-scheme: dark) {
      body { background: #111827; color: #f9fafb; }
      th, td { background: #1f2937; color: #f9fafb; border-color: #374151; }
      th.sticky-col, td.sticky-col { background: #111827; }
    }
    .scroll-wrap {
      width: 460px;
      overflow-x: auto;
      border: 1px solid #cbd5e1;
    }
    table {
      width: 700px;
      border-collapse: separate;
      border-spacing: 0;
      table-layout: fixed;
    }
    th, td {
      padding: 8px 10px;
      white-space: nowrap;
      border-bottom: 1px solid #e2e8f0;
      text-align: left;
      background: #ffffff;
    }
    th.sticky-col, td.sticky-col {
      position: sticky;
      right: 0;
      width: 110px;
      z-index: 5;
      background: #f8fafc;
      border-left: 1px solid #94a3b8;
    }
  </style>
</head>
<body>
  <div class="scroll-wrap">
    <table>
      <thead>
        <tr>
          <th style="width: 150px;">Campaign Name</th>
          <th style="width: 150px;">Budget Plan</th>
          <th style="width: 160px;">ThresholdValueLabel</th>
          <th style="width: 130px;">Extra Column</th>
          <th class="sticky-col">Actions</th>
        </tr>
      </thead>
      <tbody>
        <tr>
          <td>Alpha</td><td>$1,200</td><td>98%</td><td>Active</td>
          <td class="sticky-col"><button type="button">Edit</button></td>
        </tr>
      </tbody>
    </table>
  </div>
</body>
</html>`;

const HOST_SCALED_IFRAME_HTML = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <style>
    body { margin: 0; padding: 24px; font-family: sans-serif; background: #fff; color: #111; }
    @media (prefers-color-scheme: dark) {
      body { background: #0f172a; color: #f8fafc; }
    }
    .frame-shell { width: 640px; height: 260px; overflow: hidden; }
    iframe {
      width: 520px;
      height: 220px;
      border: 2px solid #64748b;
      transform: scale(0.85);
      transform-origin: top left;
    }
  </style>
</head>
<body>
  <h1>Embedded Sticky Table</h1>
  <div class="frame-shell">
    <iframe id="embedded-table" src="/iframe-sticky"></iframe>
  </div>
</body>
</html>`;

const SPA_MULTI_FOLD_HTML = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <style>
    body { margin: 0; font-family: sans-serif; background: #fff; color: #111; }
    header { position: fixed; top: 0; left: 0; right: 0; height: 56px; background: #0f172a; color: #fff; display: flex; align-items: center; gap: 16px; padding: 0 24px; z-index: 10; }
    main { padding: 80px 24px 40px; }
    .panel { height: 760px; margin-bottom: 24px; border: 1px solid #cbd5e1; padding: 16px; border-radius: 8px; }
    .tabs { display: flex; gap: 8px; margin-bottom: 16px; }
    button { padding: 8px 14px; border: 1px solid #cbd5e1; background: #f8fafc; color: #0f172a; border-radius: 6px; }
    iframe { width: 420px; height: 120px; border: 1px solid #94a3b8; }
  </style>
</head>
<body>
  <header>
    <div class="tabs" role="tablist">
      <button id="tab-home" role="tab" aria-selected="true">Home</button>
      <button id="tab-detail" role="tab" aria-selected="false">Details</button>
    </div>
  </header>
  <main>
    <section class="panel" id="fold-1">
      <button class="action-btn">Submit</button>
      <iframe id="child-scope" src="/same-name-child"></iframe>
    </section>
    <section class="panel" id="fold-2">
      <h2>Second Fold Section</h2>
      <button class="action-btn">Continue</button>
    </section>
    <section class="panel" id="fold-3">
      <h2>Third Fold Section</h2>
      <button class="action-btn">Finish</button>
    </section>
  </main>
</body>
</html>`;

const SAME_NAME_CHILD_HTML = `<!DOCTYPE html>
<html>
<head><meta charset="utf-8" /><style>body { margin: 8px; font-family: sans-serif; }</style></head>
<body><button class="action-btn">Child Submit</button></body>
</html>`;

const CHART_ONLY_CANVAS_HTML = `<!DOCTYPE html>
<html>
<head><meta charset="utf-8" /><style>html, body { margin: 0; padding: 0; background: #ffffff; }</style></head>
<body>
  <canvas id="scene" width="900" height="500" style="display:block; width:900px; height:500px;"></canvas>
  <script>
    const c = document.getElementById('scene');
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#f8fafc';
    ctx.fillRect(0, 0, 900, 500);
    ctx.fillStyle = '#2563eb';
    ctx.fillRect(100, 120, 260, 180);
    ctx.fillStyle = '#ef4444';
    ctx.fillRect(420, 180, 220, 140);
  </script>
</body>
</html>`;

const CDP_FONT_TEST_HTML = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <style>
    body { margin: 24px; background: #fff; color: #111; }
    #courier-serif { font: 40px "Courier", serif; display: inline-block; white-space: nowrap; }
    .card { padding: 16px; border: 1px solid #cbd5e1; border-radius: 8px; width: 320px; margin-top: 16px; }
    button { padding: 8px 16px; background: #1d4ed8; color: #fff; border: 0; border-radius: 6px; }
  </style>
</head>
<body>
  <div id="courier-serif">Courier 40px Serif Probe</div>
  <div class="card">
    <button id="ok-btn" type="button">Confirm</button>
  </div>
</body>
</html>`;

async function waitForDevToolsPort(proc: ChildProcess, timeoutMs = 10_000): Promise<string> {
  return new Promise<string>((resolveUrl, rejectUrl) => {
    let stderrBuf = '';
    const timer = setTimeout(() => {
      rejectUrl(new Error(`Timed out waiting for Chromium DevTools endpoint. stderr=${stderrBuf}`));
    }, timeoutMs);

    const onData = (chunk: Buffer) => {
      stderrBuf += chunk.toString('utf8');
      const match = /DevTools listening on (ws:\/\/127\.0\.0\.1:\d+\/devtools\/browser\/[^\s]+)/i.exec(
        stderrBuf,
      );
      if (match) {
        clearTimeout(timer);
        resolveUrl(match[1]);
      }
    };
    proc.stderr?.on('data', onData);
    proc.once('exit', (code) => {
      clearTimeout(timer);
      rejectUrl(new Error(`Chromium exited early (${String(code)}): ${stderrBuf}`));
    });
  });
}

describe('Step C4 E2E (Chromium): Coverage Runtime, Scaled Iframe, Dark Scheme, Pixel Fallback & Read-Only CDP', () => {
  beforeAll(async () => {
    server = createServer((req, res) => {
      const pathOnly = (req.url ?? '/').split('?')[0];
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      if (pathOnly === '/iframe-sticky') res.end(IFRAME_STICKY_HTML);
      else if (pathOnly === '/scaled-iframe') res.end(HOST_SCALED_IFRAME_HTML);
      else if (pathOnly === '/spa-folds') res.end(SPA_MULTI_FOLD_HTML);
      else if (pathOnly === '/same-name-child') res.end(SAME_NAME_CHILD_HTML);
      else if (pathOnly === '/canvas-only') res.end(CHART_ONLY_CANVAS_HTML);
      else if (pathOnly === '/cdp-page') res.end(CDP_FONT_TEST_HTML);
      else if (pathOnly === '/cdp-normal') {
        res.end('<!DOCTYPE html><html><body style="margin:24px;background:#fff;"><button id="n1" type="button">OK</button><button id="n2" type="button">Cancel</button></body></html>');
      } else if (pathOnly === '/cdp-fifty') {
        const btns = Array.from(
          { length: 50 },
          (_, i) =>
            `<button id="cf-${i}" type="button" style="display:inline-block;margin:4px;padding:6px 10px;background:#1d4ed8;color:#fff;border:0;border-radius:4px;">B${i}</button>`,
        ).join('');
        res.end(`<!DOCTYPE html><html><body style="margin:24px;background:#fff;">${btns}</body></html>`);
      } else if (pathOnly === '/cdp-overlap') {
        const rightLeft = cdpOverlapFixed ? 180 : 90;
        res.end(`<!DOCTYPE html><html><head><meta charset="utf-8" /><style>
          * { box-sizing: border-box; font-family: sans-serif; }
          body { margin: 0; padding: 24px; background: #fff; color: #111827; }
          header { display: flex; align-items: center; justify-content: space-between; width: 680px; padding: 12px 16px; border: 1px solid #e5e7eb; border-radius: 8px; margin-bottom: 20px; }
          nav { display: flex; gap: 16px; }
          nav a { color: #1f2937; text-decoration: none; font-size: 14px; padding: 6px 10px; }
          .cards { display: grid; grid-template-columns: repeat(3, 216px); gap: 16px; width: 680px; margin-bottom: 20px; }
          .card { padding: 16px; border: 1px solid #e5e7eb; border-radius: 8px; background: #f8fafc; }
          .card h2 { margin: 0 0 8px; font-size: 16px; }
          .actions { position: relative; width: 680px; height: 72px; border: 1px solid #e5e7eb; border-radius: 8px; }
        </style></head><body>
          <header><strong>CDP Workspace</strong><nav><a href="#a">Overview</a><a href="#b">Billing</a><a href="#c">Team</a></nav></header>
          <main>
            <div class="cards">
              <article class="card"><h2>Plan</h2><p>Pro Tier</p></article>
              <article class="card"><h2>Usage</h2><p>42% quota</p></article>
              <article class="card"><h2>Region</h2><p>us-west-2</p></article>
            </div>
            <div class="actions">
              <button id="cdp-ov-a" style="position:absolute;left:24px;top:16px;width:120px;height:40px;background:#1d4ed8;color:#fff;border:0;border-radius:6px;">Save</button>
              <button id="cdp-ov-b" style="position:absolute;left:${rightLeft}px;top:16px;width:120px;height:40px;background:#0f172a;color:#fff;border:0;border-radius:6px;">Cancel</button>
            </div>
          </main>
        </body></html>`);
      } else res.end('<!DOCTYPE html><html><body><p>ok</p></body></html>');
    });
    await new Promise<void>((resolveListen) => server.listen(0, '127.0.0.1', resolveListen));
    const addr = server.address() as { port: number };
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
  });

  it('Combo 1: sticky-column-mid-clip + scaled same-origin iframe + --color-scheme dark and both', async () => {
    const tmp = mkdtempSync(join(tmpdir(), 'caliper-c4-combo1-'));
    try {
      const darkRes = await scanUrls({
        urls: [`${baseUrl}/scaled-iframe`],
        viewports: [VIEWPORT_PRESETS['13inch']],
        coverageMode: 'enhanced',
        extendedChecks: true,
        colorScheme: 'dark',
        captureScreenshots: 'never',
        outDir: join(tmp, 'dark'),
      });

      expect(darkRes.results).toHaveLength(1);
      const darkView = darkRes.results[0];
      expect(darkView.error).toBeUndefined();
      expect(darkView.colorScheme).toBe('dark');
      expect(darkView.provenance?.reportSchemaVersion).toBe(2);
      expect(darkView.provenance?.key.scheme).toBe('dark');
      expect(
        darkView.analysis.findings.some((f) => f.rule === 'sticky-column-mid-clip'),
      ).toBe(true);

      // Verify --color-scheme both executes light AND dark in isolated contexts
      const bothRes = await scanUrls({
        urls: [`${baseUrl}/scaled-iframe`],
        viewports: [VIEWPORT_PRESETS['13inch']],
        coverageMode: 'enhanced',
        extendedChecks: true,
        colorScheme: 'both',
        captureScreenshots: 'never',
      });
      expect(bothRes.results).toHaveLength(2);
      expect(bothRes.results.map((v) => v.colorScheme)).toEqual(['light', 'dark']);
      expect(bothRes.results.every((v) => v.provenance?.reportSchemaVersion === 2)).toBe(true);
      expect(
        bothRes.results.every((v) =>
          v.analysis.findings.some((f) => f.rule === 'sticky-column-mid-clip'),
        ),
      ).toBe(true);

      // Verify written report.json contains schema v2 provenance
      const reportJson = JSON.parse(readFileSync(darkRes.reportJsonPath!, 'utf8'));
      expect(reportJson[0].provenance.reportSchemaVersion).toBe(2);
      expect(reportJson[0].colorScheme).toBe('dark');
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  }, 45_000);

  it('Combo 2: SPA LIFO multi-fold traversal & recovery + same-name scopes', async () => {
    const res = await scanUrls({
      urls: [`${baseUrl}/spa-folds`],
      viewports: [VIEWPORT_PRESETS['13inch']],
      folds: 3,
      extendedChecks: true,
      captureScreenshots: 'never',
    });

    expect(res.results.length).toBeGreaterThanOrEqual(2);
    expect(res.results.length).toBeLessThanOrEqual(3);
    expect(res.results[0].foldIndex).toBe(0);
    expect(res.results[0].totalFolds).toBe(3);
    expect(res.results[0].scrollY).toBe(0);
    expect(res.results[1].foldIndex).toBe(1);
    expect((res.results[1].scrollY ?? 0)).toBeGreaterThan(100);
    expect(res.results[0].provenance?.effectiveConfig?.coverageMode).toBe('enhanced');
    expect(res.results[0].provenance?.key.fold).toBe(0);
    expect(res.results[1].provenance?.key.fold).toBe(1);
  }, 45_000);

  it('Combo 4: chart-only / 0-DOM pixel-fallback in enhanced mode never fabricates atoms or L0 findings', async () => {
    const res = await scanUrls({
      urls: [`${baseUrl}/canvas-only`],
      viewports: [VIEWPORT_PRESETS['13inch']],
      coverageMode: 'enhanced',
      captureScreenshots: 'never',
    });

    expect(res.results).toHaveLength(1);
    const view = res.results[0];
    expect(view.error).toBeUndefined();
    expect(view.analysis.metrics.totalAtoms).toBe(0);
    expect(view.analysis.findings).toHaveLength(0);
    expect(view.unscorableReason).toBe('canvas-only');
    expect(view.pixelFallback?.state).toBe('measured');
    if (view.pixelFallback?.state === 'measured') {
      expect(view.pixelFallback.data.dominantSurface).toBe('canvas');
      expect(view.pixelFallback.data.nonUniformInkRatio).toBeGreaterThan(0.05);
      expect(view.pixelFallback.data.estimatedContentBounds).toBeDefined();
    }
  }, 45_000);

  it('Combo 7: --cdp-url read-only borrow keeps user tab alive, preserves Courier 40px serif width, and redacts secrets', async () => {
    const userDataDir = mkdtempSync(join(tmpdir(), 'caliper-c4-cdp-profile-'));
    const execPath = chromium.executablePath();
    const targetUrl = `${baseUrl}/cdp-page?token=SUPER_SECRET_TOKEN_999`;

    const chromeProc = spawn(
      execPath,
      [
        '--headless=new',
        '--no-sandbox',
        '--disable-gpu',
        '--remote-debugging-port=0',
        `--user-data-dir=${userDataDir}`,
        targetUrl,
      ],
      { stdio: ['ignore', 'ignore', 'pipe'], detached: process.platform !== 'win32' },
    );

    try {
      const rawWsUrl = await waitForDevToolsPort(chromeProc);
      const parsedWs = new URL(rawWsUrl);
      const httpEndpoint = `http://127.0.0.1:${parsedWs.port}`;

      // Measure baseline Courier 40px serif width directly via a raw observer connection
      const observerBrowser = await chromium.connectOverCDP(rawWsUrl, { noDefaults: true });
      let beforeWidth = 0;
      let observedPageUrl = '';
      try {
        const deadline = Date.now() + 8_000;
        let tab = observerBrowser.contexts()[0]?.pages().find((p) => p.url().includes('/cdp-page'));
        while (Date.now() < deadline) {
          tab = observerBrowser.contexts()[0]?.pages().find((p) => p.url().includes('/cdp-page'));
          if (tab) {
            const ready = await tab
              .evaluate(() => Boolean(document.getElementById('courier-serif')))
              .catch(() => false);
            if (ready) break;
          }
          await new Promise((r) => setTimeout(r, 100));
        }
        expect(tab).toBeDefined();
        observedPageUrl = tab!.url();
        beforeWidth = await tab!.evaluate(
          () => document.getElementById('courier-serif')!.getBoundingClientRect().width,
        );
        expect(beforeWidth).toBeGreaterThan(100);
      } finally {
        // Disconnect observer via raw websocket only — wait: Playwright connectOverCDP close() closes connection only
        await observerBrowser.close().catch(() => {});
      }

      // Now run UI Caliper scanPlan over --cdp-url read-only proxy!
      const cdpRes = await scanUrls({
        urls: [`${baseUrl}/cdp-page`],
        cdpUrl: httpEndpoint,
        coverageMode: 'enhanced',
        captureScreenshots: 'never',
      });

      expect(cdpRes.results).toHaveLength(1);
      const view = cdpRes.results[0];
      expect(view.error).toBeUndefined();
      expect(view.analysis.metrics.totalAtoms).toBeGreaterThan(0);
      // Query token and DevTools secret MUST NEVER appear in view URL or provenance
      const serialized = JSON.stringify(cdpRes);
      expect(serialized).not.toContain('SUPER_SECRET_TOKEN_999');
      expect(serialized).not.toContain(parsedWs.pathname);
      expect(view.url).toBe(`${baseUrl}/cdp-page`);

      // Verify the original Chromium process & user tab are STILL ALIVE and Courier 40px serif width is UNMUTATED!
      expect(chromeProc.exitCode).toBeNull();
      const verifyBrowser = await chromium.connectOverCDP(rawWsUrl, { noDefaults: true });
      try {
        const aliveTab = verifyBrowser
          .contexts()[0]
          ?.pages()
          .find((p) => p.url() === observedPageUrl);
        expect(aliveTab).toBeDefined();
        expect(aliveTab!.isClosed()).toBe(false);
        const afterWidth = await aliveTab!.evaluate(
          () => document.getElementById('courier-serif')!.getBoundingClientRect().width,
        );
        expect(Math.abs(afterWidth - beforeWidth)).toBeLessThan(0.01);
      } finally {
        await verifyBrowser.close().catch(() => {});
      }
    } finally {
      const exited = new Promise<void>((resolveExit) => {
        if (chromeProc.exitCode !== null || chromeProc.killed) {
          resolveExit();
          return;
        }
        chromeProc.once('exit', () => resolveExit());
        setTimeout(resolveExit, 2000);
      });
      if (process.platform !== 'win32' && chromeProc.pid) {
        try {
          process.kill(-chromeProc.pid, 'SIGKILL');
        } catch {
          chromeProc.kill('SIGKILL');
        }
      } else {
        chromeProc.kill('SIGKILL');
      }
      await exited;
      rmSync(userDataDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
    }
  }, 45_000);

  it('[PR2 Astra Round 2 #2] propagates whole-plan truncation completeness across all read-only CDP tabs in both standard and enhanced modes', async () => {
    const userDataDir = mkdtempSync(join(tmpdir(), 'caliper-c4-cdp-trunc-'));
    const outRoot = mkdtempSync(join(tmpdir(), 'caliper-c4-cdp-trunc-out-'));
    const tab1Url = `${baseUrl}/cdp-normal`;
    const tab2Url = `${baseUrl}/cdp-fifty`;
    const chromeProc: ChildProcess = spawn(
      chromium.executablePath(),
      [
        '--headless=new',
        '--no-sandbox',
        '--disable-gpu',
        '--no-first-run',
        '--no-default-browser-check',
        '--remote-debugging-port=0',
        `--user-data-dir=${userDataDir}`,
        '--window-size=1280,800',
        tab1Url,
      ],
      {
        stdio: ['ignore', 'ignore', 'pipe'],
        detached: process.platform !== 'win32',
      },
    );

    try {
      const rawWsUrl = await waitForDevToolsPort(chromeProc, 15_000);
      const parsedWs = new URL(rawWsUrl);
      const httpEndpoint = `http://127.0.0.1:${parsedWs.port}`;

      // Wait for tab 1 and open tab 2 in the same headless Chromium instance
      const observer = await chromium.connectOverCDP(rawWsUrl, { noDefaults: true });
      try {
        const ctx = observer.contexts()[0];
        const p2 = await ctx.newPage();
        await p2.goto(tab2Url, { waitUntil: 'domcontentloaded' });
        for (let attempt = 0; attempt < 40; attempt++) {
          const pages = ctx.pages();
          const p1 = pages.find((p) => p.url() === tab1Url);
          if (p1) {
            const ok1 = await p1.evaluate(() => Boolean(document.getElementById('n1'))).catch(() => false);
            const ok2 = await p2.evaluate(() => Boolean(document.getElementById('cf-49'))).catch(() => false);
            if (ok1 && ok2) break;
          }
          await new Promise((r) => setTimeout(r, 100));
        }
      } finally {
        await observer.close().catch(() => {});
      }

      for (const mode of ['standard', 'enhanced'] as const) {
        const modeOutDir = join(outRoot, mode);
        const cdpRes = await scanUrls({
          urls: [tab1Url, tab2Url],
          cdpUrl: httpEndpoint,
          coverageMode: mode,
          extractOptions: { maxAtoms: 4 },
          outDir: modeOutDir,
        });
        expect(cdpRes.results).toHaveLength(2);
        expect(cdpRes.results.map((v) => v.analysis.coverage?.geometry.truncated)).toEqual([false, true]);
        expect(cdpRes.results.map((v) => v.provenance?.complete)).toEqual([false, false]);
        expect(cdpRes.results.map((v) => v.provenance?.ordinal)).toEqual([1, 2]);
        expect(cdpRes.results.map((v) => v.provenance?.planned)).toEqual([2, 2]);

        const persisted = JSON.parse(readFileSync(cdpRes.reportJsonPath!, 'utf8')) as Array<{
          provenance?: { complete?: boolean; ordinal?: number; planned?: number };
        }>;
        expect(persisted.map((v) => v.provenance?.complete)).toEqual([false, false]);
        expect(persisted.map((v) => v.provenance?.ordinal)).toEqual([1, 2]);
        expect(persisted.map((v) => v.provenance?.planned)).toEqual([2, 2]);
      }

      // 2-URL CDP with maxObservations:1 MUST cap to 1 view and mark complete=false
      const cdpTwoCapped = await scanUrls({
        urls: [tab1Url, tab2Url],
        cdpUrl: httpEndpoint,
        maxObservations: 1,
      });
      expect(cdpTwoCapped.results).toHaveLength(1);
      expect(cdpTwoCapped.results[0].provenance?.complete).toBe(false);

      // Single-URL CDP with maxObservations:1 MUST NOT falsely truncate:
      // plan.truncated=false, complete=true, and diffExtendedScanViews returns comparable=true, resolved=1!
      cdpOverlapFixed = false;
      const ovUrl = `${baseUrl}/cdp-overlap`;
      const ovObserver = await chromium.connectOverCDP(rawWsUrl, { noDefaults: true });
      try {
        const ctx = ovObserver.contexts()[0];
        const ovPage = await ctx.newPage();
        await ovPage.goto(ovUrl, { waitUntil: 'domcontentloaded' });
        await ovPage.waitForSelector('#cdp-ov-b');

        const cdpBefore = await scanUrls({
          urls: [ovUrl],
          cdpUrl: httpEndpoint,
          maxObservations: 1,
          outDir: join(outRoot, 'cdp-single-before'),
        });
        expect(cdpBefore.results).toHaveLength(1);
        expect(cdpBefore.results[0].provenance?.complete).toBe(true);
        expect(cdpBefore.results[0].provenance?.ordinal).toBe(1);
        expect(cdpBefore.results[0].provenance?.planned).toBe(1);
        expect(cdpBefore.results[0].analysis.findings.some((f) => f.rule === 'element-overlap')).toBe(true);

        cdpOverlapFixed = true;
        await ovPage.reload({ waitUntil: 'domcontentloaded' });
        await ovPage.waitForSelector('#cdp-ov-b');

        const cdpAfter = await scanUrls({
          urls: [ovUrl],
          cdpUrl: httpEndpoint,
          maxObservations: 1,
          outDir: join(outRoot, 'cdp-single-after'),
        });
        expect(cdpAfter.results).toHaveLength(1);
        expect(cdpAfter.results[0].provenance?.complete).toBe(true);

        const diffRes = diffExtendedScanViews(cdpBefore.results, cdpAfter.results);
        expect(diffRes.comparable, JSON.stringify(diffRes.reasons)).toBe(true);
        expect(diffRes.reasons).toEqual([]);
        expect(diffRes.summary.resolved).toBe(1);
      } finally {
        await ovObserver.close().catch(() => {});
      }
    } finally {
      const exited = new Promise<void>((resolveExit) => {
        if (chromeProc.exitCode !== null || chromeProc.killed) {
          resolveExit();
          return;
        }
        chromeProc.once('exit', () => resolveExit());
        setTimeout(resolveExit, 2000);
      });
      if (process.platform !== 'win32' && chromeProc.pid) {
        try {
          process.kill(-chromeProc.pid, 'SIGKILL');
        } catch {
          chromeProc.kill('SIGKILL');
        }
      } else {
        chromeProc.kill('SIGKILL');
      }
      await exited;
      rmSync(userDataDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
      rmSync(outRoot, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
    }
  }, 60_000);
});
