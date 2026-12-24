import { execFile } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { chromium } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  analyzeOpenPage,
  diffScanFindings,
  extractVisualAtomsInBrowser,
  scanUrls,
  type ViewportPreset,
} from '../src/index.js';

const execFileAsync = promisify(execFile);
const REPO_ROOT = resolve(__dirname, '..');
const CLI_ENTRY = join(REPO_ROOT, 'dist/interfaces/cli.js');

const DESKTOP_VP: ViewportPreset = {
  id: '13inch',
  label: '13-inch Laptop',
  width: 1280,
  height: 800,
};

const LONG_TEST_ID_508 = 'x'.repeat(508);

function buildChartHtml(params: {
  readonly topPx: number;
  readonly strokeBorder?: boolean;
  readonly cssBorder?: boolean;
  readonly redData?: 'line-y1' | 'line-y0' | 'dot-y1';
}): string {
  const { topPx, strokeBorder = false, cssBorder = false, redData } = params;
  const drawLines: string[] = [
    'const c = document.getElementById("chart");',
    'const ctx = c.getContext("2d");',
    'ctx.fillStyle = "#ffffff";',
    'ctx.fillRect(0, 0, 320, 160);',
  ];
  if (strokeBorder) {
    drawLines.push('ctx.strokeStyle = "#000000"; ctx.lineWidth = 1; ctx.strokeRect(0.5, 0.5, 319, 159);');
  }
  if (redData === 'line-y1') {
    drawLines.push('ctx.fillStyle = "#dc2626"; ctx.fillRect(40, 1, 200, 1);');
  } else if (redData === 'line-y0') {
    drawLines.push('ctx.fillStyle = "#dc2626"; ctx.fillRect(40, 0, 200, 1);');
  } else if (redData === 'dot-y1') {
    drawLines.push('ctx.fillStyle = "#dc2626"; ctx.fillRect(100, 1, 1, 1);');
  }
  return `<!doctype html><html><head><meta charset="utf-8"><style>
    body { margin: 0; font: 12px/1.2 sans-serif; background: #ffffff; }
    .chart-wrap { position: absolute; left: 48px; top: ${topPx}px; display: flex; align-items: stretch; gap: 6px; }
    .ticks { display: flex; flex-direction: column; justify-content: space-between; text-align: right; color: #334155; }
    canvas { display: block; width: 320px; height: 160px; ${cssBorder ? 'border: 1px solid #000000; box-sizing: border-box;' : ''} }
  </style></head><body>
    <section class="chart-wrap">
      <div class="ticks"><span>100</span><span>50</span><span>0</span></div>
      <canvas id="chart" width="320" height="160"></canvas>
    </section>
    <script>${drawLines.join('\n')}</script>
  </body></html>`;
}

const FIXTURES: Record<string, string> = {
  '/prose-800-links': `<!doctype html><html><head><meta charset="utf-8"><style>
    body { margin: 24px; font: 14px/1.4 sans-serif; background: #fff; }
    #prose-box { position: relative; width: 900px; height: 400px; }
    #prose-box a { position: absolute; left: 20px; top: 40px; text-decoration: none; color: #1d4ed8; }
  </style></head><body>
    <div id="prose-box">Words in prose paragraph explaining context</div>
    <script>
      const box = document.getElementById('prose-box');
      const frag = document.createDocumentFragment();
      for (let i = 0; i < 800; i++) {
        const a = document.createElement('a');
        a.href = '#item-' + i;
        a.textContent = 'Link ' + i;
        a.style.left = ((i % 10) * 80) + 'px';
        a.style.top = (40 + Math.floor(i / 10) * 24) + 'px';
        frag.appendChild(a);
      }
      box.appendChild(frag);
    </script>
  </body></html>`,

  '/spans-15000': `<!doctype html><html><head><meta charset="utf-8"><style>
    body { margin: 16px; font: 12px/1.2 sans-serif; background: #fff; }
  </style></head><body>
    <main id="host"></main>
    <script>
      const host = document.getElementById('host');
      const frag = document.createDocumentFragment();
      for (let i = 0; i < 15000; i++) {
        const s = document.createElement('span');
        s.textContent = 's';
        frag.appendChild(s);
      }
      host.appendChild(frag);
    </script>
  </body></html>`,

  '/craft-long-testid': `<!doctype html><html><head><meta charset="utf-8"><style>
    body { margin: 24px; font: 14px/1.4 sans-serif; background: #fff; color: #0f172a; }
    .grid { display: grid; grid-template-columns: repeat(6, 160px); gap: 16px; }
    .btn { height: 36px; border: 1px solid #0f172a; border-radius: 6px; background: #0f172a; color: #ffffff; font-size: 14px; }
  </style></head><body>
    <div class="grid">
      <button class="btn" data-testid="${LONG_TEST_ID_508}">Item 1</button>
      ${Array.from({ length: 17 }, (_, i) => `<button class="btn">Item ${i + 2}</button>`).join('')}
    </div>
  </body></html>`,

  '/pay-before': `<!doctype html><html><head><meta charset="utf-8"><style>
    body { margin: 24px; font: 14px/1.4 sans-serif; background: #ffffff; color: #0f172a; }
    .nav { display: flex; gap: 16px; margin-bottom: 24px; }
    .nav button { height: 36px; padding: 0 16px; background: #0f172a; color: #ffffff; border: 0; border-radius: 6px; }
    .action-link { display: inline-flex; align-items: center; padding: 4px 6px; text-decoration: none; background: transparent; border: 0; font-size: 14px; color: #bbbbbb; }
  </style></head><body>
    <div class="nav">
      <button id="b1">Dashboard</button><button id="b2">Orders</button><button id="b3">Reports</button>
      <button id="b4">Billing</button><button id="b5">Alerts</button><button id="b6">Settings</button>
    </div>
    <div><a id="pay-link" class="action-link" href="#pay">Pay now</a></div>
  </body></html>`,

  '/pay-after-swapped': `<!doctype html><html><head><meta charset="utf-8"><style>
    body { margin: 24px; font: 14px/1.4 sans-serif; background: #ffffff; color: #0f172a; }
    .nav { display: flex; gap: 16px; margin-bottom: 24px; }
    .nav button { height: 36px; padding: 0 16px; background: #0f172a; color: #ffffff; border: 0; border-radius: 6px; }
    .action-link { display: inline-flex; align-items: center; padding: 4px 6px; text-decoration: none; background: transparent; border: 0; font-size: 14px; color: #111111; }
  </style></head><body>
    <div class="nav">
      <button id="b1">Dashboard</button><button id="b2">Orders</button><button id="b3">Reports</button>
      <button id="b4">Billing</button><button id="b5">Alerts</button><button id="b6">Settings</button>
    </div>
    <div><a id="pay-link" class="action-link" href="#cancel">Cancel</a></div>
  </body></html>`,

  '/pay-after-fixed': `<!doctype html><html><head><meta charset="utf-8"><style>
    body { margin: 24px; font: 14px/1.4 sans-serif; background: #ffffff; color: #0f172a; }
    .nav { display: flex; gap: 16px; margin-bottom: 24px; }
    .nav button { height: 36px; padding: 0 16px; background: #0f172a; color: #ffffff; border: 0; border-radius: 6px; }
    .action-link { display: inline-flex; align-items: center; padding: 4px 6px; text-decoration: none; background: transparent; border: 0; font-size: 14px; color: #111111; }
  </style></head><body>
    <div class="nav">
      <button id="b1">Dashboard</button><button id="b2">Orders</button><button id="b3">Reports</button>
      <button id="b4">Billing</button><button id="b5">Alerts</button><button id="b6">Settings</button>
    </div>
    <div><a id="pay-link" class="action-link" href="#pay">Pay now</a></div>
  </body></html>`,

  '/token-break': `<!doctype html><html><head><meta charset="utf-8"><style>
    body { margin: 24px; font: 14px/1.4 sans-serif; background: #fff; color: #0f172a; }
    .narrow { width: 54px; border: 1px solid #cbd5e1; padding: 6px; overflow-wrap: anywhere; }
  </style></head><body>
    <div id="date-cell" class="narrow">2026-10-31</div>
  </body></html>`,

  '/chart-stroke-200': buildChartHtml({ topPx: 200, strokeBorder: true }),
  '/chart-stroke-200-25': buildChartHtml({ topPx: 200.25, strokeBorder: true }),
  '/chart-css-200-25': buildChartHtml({ topPx: 200.25, cssBorder: true }),
  '/chart-stroke-red-line': buildChartHtml({ topPx: 200.25, strokeBorder: true, redData: 'line-y1' }),
  '/chart-stroke-red-dot': buildChartHtml({ topPx: 200.25, strokeBorder: true, redData: 'dot-y1' }),
  '/chart-noborder-red-y1': buildChartHtml({ topPx: 200.25, redData: 'line-y1' }),
  '/chart-noborder-red-y0': buildChartHtml({ topPx: 200.25, redData: 'line-y0' }),

  // Round 2 #1: Craft workspace page with all 3 craft advisories AND 508-char data-testid on first filter input
  '/craft-all3-long-testid': `<!doctype html><html><head><meta charset="utf-8"><style>
    * { box-sizing: border-box; }
    body { margin: 0; font: 14px/1.4 sans-serif; background: #f8fafc; color: #0f172a; display: flex; min-height: 800px; }
    aside.sidebar { width: 168px; min-height: 800px; background: #0f172a; color: #f8fafc; padding: 16px 12px; flex-shrink: 0; }
    aside.sidebar nav a { display: block; width: 140px; padding: 8px 10px; margin-bottom: 6px; color: #f8fafc; text-decoration: none; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    main { flex: 1; padding: 24px; }
    .filters { display: flex; align-items: center; gap: 10px; flex-wrap: nowrap; margin-bottom: 24px; }
    .filters input { width: 88px; height: 34px; padding: 0 8px; border: 1px solid #94a3b8; border-radius: 6px; background: #fff; color: #0f172a; }
    .filters label { font-size: 13px; color: #334155; }
    .kpi-grid { display: grid; grid-template-columns: repeat(4, 220px); gap: 16px; }
    .kpi { height: 96px; padding: 14px; background: #fff; border: 1px solid #cbd5e1; border-radius: 8px; }
    .kpi h3 { margin: 0 0 6px; font-size: 13px; color: #475569; }
    .kpi strong { font-size: 22px; color: #0f172a; }
  </style></head><body>
    <aside class="sidebar"><nav>
      <a href="#a">Overview</a>
      <a href="#b">Analytics</a>
      <a href="#c">Enterprise Revenue Forecasting Console</a>
      <a href="#d">Settings</a>
    </nav></aside>
    <main>
      <div class="filters">
        <input data-testid="${LONG_TEST_ID_508}" placeholder="F1" />
        <input placeholder="F2" /><input placeholder="F3" /><input placeholder="F4" />
        <input placeholder="F5" /><input placeholder="F6" /><input placeholder="F7" />
        <input placeholder="F8" /><input placeholder="F9" />
        <label for="f10">Status</label><input id="f10" placeholder="All" />
      </div>
      <div class="kpi-grid">
        <div class="kpi"><h3>Revenue</h3><strong>$12,400</strong></div>
        <div class="kpi"><h3>Orders</h3><strong>348</strong></div>
        <div class="kpi"><h3>Conversion</h3><strong>4.2%</strong></div>
        <div class="kpi"><h3>Retention</h3><strong>91%</strong></div>
        <div class="kpi"><h3>Orphan KPI</h3><strong>19</strong></div>
      </div>
    </main>
  </body></html>`,

  // Round 2 #2: 6-button #pay-link with <span>Order:</span> + 11 hidden whitespace spans before Pay now / Cancel
  '/pay-hidden-before': `<!doctype html><html><head><meta charset="utf-8"><style>
    body { margin: 24px; font: 14px/1.4 sans-serif; background: #ffffff; color: #0f172a; }
    .nav { display: flex; gap: 16px; margin-bottom: 24px; }
    .nav button { height: 36px; padding: 0 16px; background: #0f172a; color: #ffffff; border: 0; border-radius: 6px; }
    .action-link { display: inline-flex; align-items: center; padding: 4px 6px; text-decoration: none; background: transparent; border: 0; font-size: 14px; color: #bbbbbb; }
    .h { display: none; }
  </style></head><body>
    <div class="nav">
      <button id="b1">Dashboard</button><button id="b2">Orders</button><button id="b3">Reports</button>
      <button id="b4">Billing</button><button id="b5">Alerts</button><button id="b6">Settings</button>
    </div>
    <div><a id="pay-link" class="action-link" href="#pay"><span>Order:</span>${'<span class="h"> </span>'.repeat(11)}<span>Pay now</span></a></div>
  </body></html>`,

  '/pay-hidden-after-swapped': `<!doctype html><html><head><meta charset="utf-8"><style>
    body { margin: 24px; font: 14px/1.4 sans-serif; background: #ffffff; color: #0f172a; }
    .nav { display: flex; gap: 16px; margin-bottom: 24px; }
    .nav button { height: 36px; padding: 0 16px; background: #0f172a; color: #ffffff; border: 0; border-radius: 6px; }
    .action-link { display: inline-flex; align-items: center; padding: 4px 6px; text-decoration: none; background: transparent; border: 0; font-size: 14px; color: #111111; }
    .h { display: none; }
  </style></head><body>
    <div class="nav">
      <button id="b1">Dashboard</button><button id="b2">Orders</button><button id="b3">Reports</button>
      <button id="b4">Billing</button><button id="b5">Alerts</button><button id="b6">Settings</button>
    </div>
    <div><a id="pay-link" class="action-link" href="#cancel"><span>Order:</span>${'<span class="h"> </span>'.repeat(11)}<span>Cancel</span></a></div>
  </body></html>`,

  '/pay-hidden-after-fixed': `<!doctype html><html><head><meta charset="utf-8"><style>
    body { margin: 24px; font: 14px/1.4 sans-serif; background: #ffffff; color: #0f172a; }
    .nav { display: flex; gap: 16px; margin-bottom: 24px; }
    .nav button { height: 36px; padding: 0 16px; background: #0f172a; color: #ffffff; border: 0; border-radius: 6px; }
    .action-link { display: inline-flex; align-items: center; padding: 4px 6px; text-decoration: none; background: transparent; border: 0; font-size: 14px; color: #111111; }
    .h { display: none; }
  </style></head><body>
    <div class="nav">
      <button id="b1">Dashboard</button><button id="b2">Orders</button><button id="b3">Reports</button>
      <button id="b4">Billing</button><button id="b5">Alerts</button><button id="b6">Settings</button>
    </div>
    <div><a id="pay-link" class="action-link" href="#pay"><span>Order:</span>${'<span class="h"> </span>'.repeat(11)}<span>Pay now</span></a></div>
  </body></html>`,

  // Round 2 #3: 255 comment nodes inside prose <div> before grey inline link
  '/prose-255-comments': `<!doctype html><html><head><meta charset="utf-8"><style>
    body { margin: 24px; font: 14px/1.5 sans-serif; background: #ffffff; color: #0f172a; }
    #prose-div a { color: #bbbbbb; text-decoration: none; }
  </style></head><body>
    <div id="prose-div">${'<!-- c -->'.repeat(255)}Read the full documentation paragraph before clicking <a id="inline-grey" href="#docs">details</a> here.</div>
  </body></html>`,

  // Round 2 #4: Same-origin iframe containing 200 spans before a grey link
  '/iframe-child-200': `<!doctype html><html><head><meta charset="utf-8"><style>
    body { margin: 8px; font: 14px/1.4 sans-serif; background: #fff; }
    #late-link { display: inline-block; color: #bbbbbb; text-decoration: none; }
  </style></head><body>
    <div id="wrap">${'<span></span>'.repeat(200)}<a id="late-link" href="#late">Late link</a></div>
  </body></html>`,

  '/iframe-host-200': `<!doctype html><html><head><meta charset="utf-8"><style>
    body { margin: 16px; background: #fff; }
    iframe { width: 600px; height: 300px; border: 1px solid #cbd5e1; }
  </style></head><body>
    <iframe id="child" src="/iframe-child-200"></iframe>
  </body></html>`,
};

describe('Step C-Part1 Blind-Review P1 Regressions (Real Chromium & CLI)', () => {
  let server: Server;
  let baseUrl: string;
  const tempDirs: string[] = [];

  beforeAll(async () => {
    server = createServer((req, res) => {
      const path = (req.url ?? '/').split('?')[0];
      const html = FIXTURES[path];
      if (!html) {
        res.writeHead(404);
        res.end('Not Found');
        return;
      }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(html);
    });
    await new Promise<void>((resolveReady) => {
      server.listen(0, '127.0.0.1', () => resolveReady());
    });
    const addr = server.address();
    if (!addr || typeof addr === 'string') throw new Error('Failed to bind server');
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterAll(async () => {
    await new Promise<void>((done) => server.close(() => done()));
    for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
  });

  it('[#1, #2a, #3] enforces O(N) prose scan, bounded 15k-span walk, and wireVersion: 3 rejection in real Chromium', async () => {
    const browser = await chromium.launch({ headless: true });
    try {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
      const page = await ctx.newPage();

      // #1: 800 links inside prose <div> must stay O(N) on nextSibling reads
      await page.goto(`${baseUrl}/prose-800-links`, { waitUntil: 'load' });
      await page.evaluate(() => {
        const desc = Object.getOwnPropertyDescriptor(Node.prototype, 'nextSibling')!;
        let count = 0;
        (window as unknown as { __nsCount: () => number }).__nsCount = () => count;
        Object.defineProperty(Node.prototype, 'nextSibling', {
          configurable: true,
          get() {
            count++;
            return desc.get!.call(this);
          },
        });
      });
      const v2Prose = await page.evaluate(
        (fnSrc) => {
          const fn = new Function(`return (${fnSrc})`)();
          const res = fn({ wireVersion: 2, includeCoverage: true, returnJsonString: false });
          return {
            wireVersion: res.wireVersion,
            nextSiblingReads: (window as unknown as { __nsCount: () => number }).__nsCount(),
          };
        },
        extractVisualAtomsInBrowser.toString(),
      );
      expect(v2Prose.wireVersion).toBe(2);
      expect(v2Prose.nextSiblingReads).toBeLessThan(10_000);

      // #2a: 15,000 spans with maxDomNodesVisited: 100 must bound the walk & flag truncated
      await page.goto(`${baseUrl}/spans-15000`, { waitUntil: 'load' });
      const v2Spans = await page.evaluate(
        (fnSrc) => {
          const fn = new Function(`return (${fnSrc})`)();
          const t0 = performance.now();
          const res = fn({
            wireVersion: 2,
            includeCoverage: true,
            maxDomNodesVisited: 100,
            returnJsonString: false,
          });
          return {
            elapsedMs: performance.now() - t0,
            domNodesVisited: res.capture.stats.domNodesVisited,
            coverRays: res.budgets.coverRays,
            budgetsTruncated: res.budgets.truncated,
          };
        },
        extractVisualAtomsInBrowser.toString(),
      );
      expect(v2Spans.domNodesVisited).toBeLessThanOrEqual(150);
      expect(v2Spans.coverRays).toBeLessThanOrEqual(5);
      expect(v2Spans.budgetsTruncated).toBe(true);
      expect(v2Spans.elapsedMs).toBeLessThan(process.env.CI ? 6000 : 2000);

      // #3: wireVersion: 3 must throw (never silently fall back to v1)
      await expect(
        page.evaluate(
          (fnSrc) => {
            const fn = new Function(`return (${fnSrc})`)();
            return fn({ wireVersion: 3, returnJsonString: false });
          },
          extractVisualAtomsInBrowser.toString(),
        ),
      ).rejects.toThrow(/Unsupported wireVersion/i);

      await ctx.close();
    } finally {
      await browser.close();
    }
  }, 30_000);

  it('[#2b] handles 508-char data-testid on craft-only page without crashing CLI or dropping atoms', async () => {
    const outDir = mkdtempSync(join(tmpdir(), 'caliper-c1-longtestid-'));
    tempDirs.push(outDir);
    const { stdout } = await execFileAsync(
      process.execPath,
      [
        CLI_ENTRY,
        'scan',
        `${baseUrl}/craft-long-testid`,
        '--viewports',
        '13inch',
        '--advisories',
        'craft',
        '--screenshots',
        'never',
        '--out',
        outDir,
        '--json',
        '--fail-on-finding',
      ],
      { cwd: REPO_ROOT, timeout: 60_000 },
    );
    const parsed = JSON.parse(stdout) as {
      views: Array<{ error?: string; metrics?: { totalAtoms?: number }; findings: unknown[] }>;
    };
    expect(parsed.views).toHaveLength(1);
    expect(parsed.views[0].error).toBeUndefined();
    expect(parsed.views[0].metrics?.totalAtoms ?? 0).toBeGreaterThanOrEqual(10);
  }, 30_000);

  it('[#4] real Chromium E2E: #pay-link "Pay now" -> "Cancel" is unverified, "Pay now" -> "Pay now" is resolved', async () => {
    const before = await scanUrls({
      urls: [`${baseUrl}/pay-before`],
      viewports: [DESKTOP_VP],
      captureScreenshots: 'never',
      extendedChecks: true,
    });
    const afterSwapped = await scanUrls({
      urls: [`${baseUrl}/pay-after-swapped`],
      viewports: [DESKTOP_VP],
      captureScreenshots: 'never',
      extendedChecks: true,
    });
    const afterFixed = await scanUrls({
      urls: [`${baseUrl}/pay-after-fixed`],
      viewports: [DESKTOP_VP],
      captureScreenshots: 'never',
      extendedChecks: true,
    });

    const beforeView = before.results[0];
    expect(beforeView.analysis.findings.some((f) => f.rule === 'low-contrast-text')).toBe(true);

    // Align URL + provenance route identity to simulate before/after scans of the same route
    const alignRoute = (v: typeof beforeView) => ({
      ...v,
      url: beforeView.url,
      ...(v.provenance && beforeView.provenance
        ? {
            provenance: {
              ...v.provenance,
              urlFingerprint: beforeView.provenance.urlFingerprint,
              key: {
                ...v.provenance.key,
                requested: beforeView.provenance.key.requested,
                effective: beforeView.provenance.key.effective,
              },
            },
          }
        : {}),
    });
    const swappedView = alignRoute(afterSwapped.results[0]);
    const fixedView = alignRoute(afterFixed.results[0]);

    const swappedChanges = diffScanFindings([beforeView], [swappedView], {
      sameConfiguration: true,
    });
    const paySwapped = swappedChanges.find(
      (c) => c.before?.rule === 'low-contrast-text' && c.before.subject.selector === '#pay-link',
    );
    expect(paySwapped?.status).toBe('unverified');

    const fixedChanges = diffScanFindings([beforeView], [fixedView], {
      sameConfiguration: true,
    });
    const payFixed = fixedChanges.find(
      (c) => c.before?.rule === 'low-contrast-text' && c.before.subject.selector === '#pay-link',
    );
    expect(payFixed?.status).toBe('resolved');
  }, 30_000);

  it('[#5] real Chromium DPR 1 & DPR 2: detects empty-chart-canvas with 1px borders at top 200 & 200.25 and preserves red y=0/y=1 data', async () => {
    const browser = await chromium.launch({ headless: true });
    try {
      for (const dpr of [1, 2] as const) {
        const ctx = await browser.newContext({
          viewport: { width: 1280, height: 800 },
          deviceScaleFactor: dpr,
        });
        const page = await ctx.newPage();

        const expectChart = async (route: string, wantEmpty: boolean) => {
          await page.goto(`${baseUrl}${route}`, { waitUntil: 'load' });
          const view = await analyzeOpenPage(page, DESKTOP_VP, {
            extendedChecks: true,
            captureScreenshots: 'never',
          });
          const hasEmpty = view.analysis.findings.some((f) => f.rule === 'empty-chart-canvas');
          expect(hasEmpty, `dpr=${dpr} route=${route}`).toBe(wantEmpty);
        };

        await expectChart('/chart-stroke-200', true);
        await expectChart('/chart-stroke-200-25', true);
        await expectChart('/chart-css-200-25', true);
        await expectChart('/chart-stroke-red-line', false);
        await expectChart('/chart-stroke-red-dot', false);
        await expectChart('/chart-noborder-red-y1', false);
        await expectChart('/chart-noborder-red-y0', false);

        await ctx.close();
      }
    } finally {
      await browser.close();
    }
  }, 30_000);

  it('[#8] CLI --no-extended-checks overrides caliper.config.json extendedChecks: true', async () => {
    const workDir = mkdtempSync(join(tmpdir(), 'caliper-c1-noext-'));
    tempDirs.push(workDir);
    writeFileSync(
      join(workDir, 'caliper.config.json'),
      JSON.stringify({ extendedChecks: true }),
      'utf8',
    );

    const runCli = async (extraFlags: string[]) => {
      const { stdout } = await execFileAsync(
        process.execPath,
        [
          CLI_ENTRY,
          'scan',
          `${baseUrl}/token-break`,
          '--viewports',
          '13inch',
          '--screenshots',
          'never',
          '--out',
          join(workDir, extraFlags.length ? 'out-off' : 'out-on'),
          '--json',
          ...extraFlags,
        ],
        { cwd: workDir, timeout: 60_000 },
      );
      return JSON.parse(stdout) as { views: Array<{ findings: Array<{ rule: string }> }> };
    };

    const withConfigTrue = await runCli([]);
    expect(
      withConfigTrue.views[0].findings.some((f) => f.rule === 'token-mid-break'),
    ).toBe(true);

    const overriddenOff = await runCli(['--no-extended-checks']);
    expect(
      overriddenOff.views[0].findings.some((f) => f.rule === 'token-mid-break'),
    ).toBe(false);
  }, 30_000);

  it('[R2 #1] 508-char data-testid succeeds under BOTH --extended-checks --fail-on-finding AND --advisories craft (all 3 craft advisories kept)', async () => {
    const outExt = mkdtempSync(join(tmpdir(), 'caliper-r2-ext508-'));
    const outCraft = mkdtempSync(join(tmpdir(), 'caliper-r2-craft508-'));
    tempDirs.push(outExt, outCraft);

    // (a) --extended-checks --fail-on-finding on clean page with 508-char data-testid -> exit 0, full atoms
    const extRun = await execFileAsync(
      process.execPath,
      [
        CLI_ENTRY,
        'scan',
        `${baseUrl}/craft-long-testid`,
        '--viewports',
        '13inch',
        '--extended-checks',
        '--screenshots',
        'never',
        '--out',
        outExt,
        '--json',
        '--fail-on-finding',
      ],
      { cwd: REPO_ROOT, timeout: 60_000 },
    );
    const extParsed = JSON.parse(extRun.stdout) as {
      views: Array<{ error?: string; metrics?: { totalAtoms?: number }; findings: unknown[] }>;
    };
    expect(extParsed.views[0].error).toBeUndefined();
    expect(extParsed.views[0].metrics?.totalAtoms ?? 0).toBeGreaterThanOrEqual(18);
    expect(extParsed.views[0].findings).toHaveLength(0);

    // (b) --advisories craft on full craft page whose first <input> has 508-char data-testid -> all 3 advisories!
    const craftRun = await execFileAsync(
      process.execPath,
      [
        CLI_ENTRY,
        'scan',
        `${baseUrl}/craft-all3-long-testid`,
        '--viewports',
        '13inch',
        '--advisories',
        'craft',
        '--screenshots',
        'never',
        '--out',
        outCraft,
        '--json',
      ],
      { cwd: REPO_ROOT, timeout: 60_000 },
    );
    const craftParsed = JSON.parse(craftRun.stdout) as {
      views: Array<{
        error?: string;
        metrics?: { totalAtoms?: number };
        advisories?: { items: Array<{ id: string }> };
      }>;
    };
    expect(craftParsed.views[0].error).toBeUndefined();
    expect(craftParsed.views[0].metrics?.totalAtoms ?? 0).toBeGreaterThanOrEqual(15);
    const ids = (craftParsed.views[0].advisories?.items ?? []).map((i) => i.id).sort();
    expect(ids).toEqual([
      'desktop-primary-nav-ellipsis',
      'kpi-orphan-last-row',
      'peer-filter-label-inconsistency',
    ]);
  }, 30_000);

  it('[R2 #2] hidden whitespace spans inside #pay-link do not defeat "Pay now" -> "Cancel" diff guard', async () => {
    const before = await scanUrls({
      urls: [`${baseUrl}/pay-hidden-before`],
      viewports: [DESKTOP_VP],
      captureScreenshots: 'never',
      extendedChecks: true,
    });
    const afterSwapped = await scanUrls({
      urls: [`${baseUrl}/pay-hidden-after-swapped`],
      viewports: [DESKTOP_VP],
      captureScreenshots: 'never',
      extendedChecks: true,
    });
    const afterFixed = await scanUrls({
      urls: [`${baseUrl}/pay-hidden-after-fixed`],
      viewports: [DESKTOP_VP],
      captureScreenshots: 'never',
      extendedChecks: true,
    });

    const beforeView = before.results[0];
    expect(beforeView.analysis.findings.some((f) => f.rule === 'low-contrast-text')).toBe(true);

    const alignRoute = (v: typeof beforeView) => ({
      ...v,
      url: beforeView.url,
      ...(v.provenance && beforeView.provenance
        ? {
            provenance: {
              ...v.provenance,
              urlFingerprint: beforeView.provenance.urlFingerprint,
              key: {
                ...v.provenance.key,
                requested: beforeView.provenance.key.requested,
                effective: beforeView.provenance.key.effective,
              },
            },
          }
        : {}),
    });
    const swapped = diffScanFindings(
      [beforeView],
      [alignRoute(afterSwapped.results[0])],
      { sameConfiguration: true },
    ).find((c) => c.before?.rule === 'low-contrast-text' && c.before.subject.selector === '#pay-link');
    expect(swapped?.status).toBe('unverified');

    const fixed = diffScanFindings(
      [beforeView],
      [alignRoute(afterFixed.results[0])],
      { sameConfiguration: true },
    ).find((c) => c.before?.rule === 'low-contrast-text' && c.before.subject.selector === '#pay-link');
    expect(fixed?.status).toBe('resolved');
  }, 30_000);

  it('[R2 #3 & #4] ignores 255 comments in prose <div> (0 false low-contrast-text) and caps same-origin iframe traversal under maxDomNodesVisited: 100', async () => {
    // #3: 255 HTML comments inside prose <div> must NOT emit false low-contrast-text
    const proseRes = await scanUrls({
      urls: [`${baseUrl}/prose-255-comments`],
      viewports: [DESKTOP_VP],
      captureScreenshots: 'never',
      extendedChecks: true,
    });
    expect(
      proseRes.results[0].analysis.findings.filter((f) => f.rule === 'low-contrast-text'),
    ).toHaveLength(0);

    // #4: same-origin iframe with 200 spans before link MUST stop at shared maxDomNodesVisited: 100
    const browser = await chromium.launch({ headless: true });
    try {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
      const page = await ctx.newPage();
      await page.goto(`${baseUrl}/iframe-host-200`, { waitUntil: 'load' });
      const v2 = await page.evaluate(extractVisualAtomsInBrowser<false, 2>, {
        wireVersion: 2 as const,
        includeCoverage: true,
        maxDomNodesVisited: 100,
        returnJsonString: false as const,
      });
      expect(v2.wireVersion).toBe(2);
      expect(Array.isArray(v2.capture.atoms)).toBe(true);
      expect(v2.budgets.truncated).toBe(true);
      expect(v2.budgets.truncatedChannels).toContain('dom-walk');
      expect(
        v2.witnesses.some((w) => w.kind === 'action' && w.subject.selector.includes('late-link')),
      ).toBe(false);
      await ctx.close();
    } finally {
      await browser.close();
    }
  }, 30_000);
});
