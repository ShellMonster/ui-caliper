import { execFile } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  buildHtmlReport,
  buildOverlayDto,
  createPixelImage,
  diffScanFindings,
  encodePng,
  scanUrls,
  UI_CALIPER_VERSION,
  type ViewportPreset,
} from '../src/index.js';
import { buildCompactMcpScanPayload } from '../src/interfaces/coverage-output.js';

const execFileAsync = promisify(execFile);
const REPO_ROOT = resolve(__dirname, '..');
const CLI_ENTRY = join(REPO_ROOT, 'src/interfaces/cli.ts');

const DESKTOP_VP: ViewportPreset = {
  id: '13inch',
  label: '13-inch Laptop',
  width: 1280,
  height: 800,
};

// Valid 4x4 opaque blue PNG data URL (decoded-alpha = 255)
const SOLID_BLUE_PNG_DATA_URI = `data:image/png;base64,${encodePng(
  createPixelImage(4, 4, [37, 99, 235, 255]),
).toString('base64')}`;

const FIXTURES: Record<string, string> = {
  '/sibling-occluded': `<!doctype html><html><head><meta charset="utf-8"><style>
    body { margin: 24px; font: 14px/1.4 sans-serif; background: #fff; }
    article.card { position: relative; width: 320px; height: 250px; border: 1px solid #cbd5e1; border-radius: 8px; overflow: hidden; }
    .tag { position: absolute; left: 16px; top: 16px; padding: 4px 10px; font-size: 14px; color: #111827; background: #e2e8f0; }
    img.thumb { position: relative; display: block; width: 320px; height: 190px; object-fit: cover; }
  </style></head><body>
    <article class="card">
      <span id="img-tag" class="tag">图片</span>
      <img id="cover-thumb" class="thumb" src="${SOLID_BLUE_PNG_DATA_URI}" alt="thumbnail" />
      <p style="margin:12px;">Card caption</p>
    </article>
  </body></html>`,

  '/action-contrast-bad': `<!doctype html><html><head><meta charset="utf-8"><style>
    body { margin: 24px; font: 14px/1.4 sans-serif; background: #ffffff; color: #0f172a; }
    .nav { display: flex; gap: 16px; margin-bottom: 24px; }
    .nav button { height: 36px; padding: 0 16px; background: #0f172a; color: #ffffff; border: 0; border-radius: 6px; }
    .actions { display: flex; gap: 20px; align-items: center; }
    .action-link { display: inline-flex; align-items: center; padding: 4px 6px; text-decoration: none; background: transparent; border: 0; font-size: 14px; }
    #pay-link { color: #bbbbbb; }
    #del-link { color: #ff4d4f; }
  </style></head><body>
    <div class="nav">
      <button id="b1">Dashboard</button><button id="b2">Orders</button><button id="b3">Reports</button>
      <button id="b4">Billing</button><button id="b5">Alerts</button><button id="b6">Settings</button>
    </div>
    <div class="actions">
      <a id="pay-link" class="action-link" href="#pay">Pay now</a>
      <a id="del-link" class="action-link" href="#del">删除</a>
    </div>
  </body></html>`,

  '/action-contrast-fixed': `<!doctype html><html><head><meta charset="utf-8"><style>
    body { margin: 24px; font: 14px/1.4 sans-serif; background: #ffffff; color: #0f172a; }
    .nav { display: flex; gap: 16px; margin-bottom: 24px; }
    .nav button { height: 36px; padding: 0 16px; background: #0f172a; color: #ffffff; border: 0; border-radius: 6px; }
    .actions { display: flex; gap: 20px; align-items: center; }
    .action-link { display: inline-flex; align-items: center; padding: 4px 6px; text-decoration: none; background: transparent; border: 0; font-size: 14px; color: #111827; }
  </style></head><body>
    <div class="nav">
      <button id="b1">Dashboard</button><button id="b2">Orders</button><button id="b3">Reports</button>
      <button id="b4">Billing</button><button id="b5">Alerts</button><button id="b6">Settings</button>
    </div>
    <div class="actions">
      <a id="pay-link" class="action-link" href="#pay">Pay now</a>
      <a id="del-link" class="action-link" href="#del">删除</a>
    </div>
  </body></html>`,

  '/chart-empty': `<!doctype html><html><head><meta charset="utf-8"><style>
    body { margin: 24px; background: #f8fafc; font: 13px sans-serif; }
    figure { margin: 0; padding: 16px; background: #fff; width: 400px; border: 1px solid #e2e8f0; }
    .ticks { display: flex; gap: 24px; margin-top: 8px; color: #334155; }
    canvas { display: block; background: #ffffff; }
  </style></head><body>
    <figure id="empty-chart-box">
      <canvas id="empty-canvas" width="320" height="160"></canvas>
      <div class="ticks"><span>0</span><span>50</span><span>100</span></div>
    </figure>
  </body></html>`,

  '/chart-with-line': `<!doctype html><html><head><meta charset="utf-8"><style>
    body { margin: 24px; background: #f8fafc; font: 13px sans-serif; }
    figure { margin: 0; padding: 16px; background: #fff; width: 400px; border: 1px solid #e2e8f0; }
    .ticks { display: flex; gap: 24px; margin-top: 8px; color: #334155; }
    canvas { display: block; background: #ffffff; }
  </style></head><body>
    <figure id="line-chart-box">
      <canvas id="line-canvas" width="320" height="160"></canvas>
      <div class="ticks"><span>0</span><span>50</span><span>100</span></div>
    </figure>
    <script>
      const c = document.getElementById('line-canvas').getContext('2d');
      c.fillStyle = '#ffffff'; c.fillRect(0, 0, 320, 160);
      c.strokeStyle = '#2563eb'; c.lineWidth = 1;
      c.beginPath(); c.moveTo(10, 120); c.lineTo(300, 40); c.stroke();
    </script>
  </body></html>`,

  '/chart-no-data-label': `<!doctype html><html><head><meta charset="utf-8"><style>
    body { margin: 24px; background: #f8fafc; font: 13px sans-serif; }
    figure { margin: 0; padding: 16px; background: #fff; width: 400px; border: 1px solid #e2e8f0; }
    .ticks { display: flex; gap: 24px; margin-top: 8px; color: #334155; }
    canvas { display: block; background: #ffffff; }
  </style></head><body>
    <figure id="nodata-chart-box">
      <canvas id="nodata-canvas" width="320" height="160"></canvas>
      <strong>No Data</strong>
      <div class="ticks"><span>0</span><span>50</span><span>100</span></div>
    </figure>
  </body></html>`,

  '/token-break': `<!doctype html><html><head><meta charset="utf-8"><style>
    body { margin: 24px; font: 14px/1.4 monospace; background: #fff; }
    #narrow-date { width: 72px; border: 1px solid #cbd5e1; padding: 4px; overflow-wrap: break-word; }
    #word-wrap { width: 120px; border: 1px solid #cbd5e1; padding: 4px; margin-top: 24px; }
  </style></head><body>
    <div id="narrow-date">2026-10-31</div>
    <div id="word-wrap">hello world summary text</div>
  </body></html>`,

  '/token-no-break': `<!doctype html><html><head><meta charset="utf-8"><style>
    body { margin: 24px; font: 14px/1.4 sans-serif; background: #fff; }
    #word-wrap { width: 110px; border: 1px solid #cbd5e1; padding: 4px; }
  </style></head><body>
    <div id="word-wrap">regular whole word wrapping here</div>
  </body></html>`,

  '/sticky-clip': `<!doctype html><html><head><meta charset="utf-8"><style>
    body { margin: 24px; font: 14px/1.4 sans-serif; background: #fff; }
    .wrap { width: 320px; overflow-x: auto; border: 1px solid #cbd5e1; }
    table { width: 520px; border-collapse: separate; border-spacing: 0; table-layout: fixed; }
    th, td { height: 40px; padding: 0 8px; text-align: left; white-space: nowrap; border-bottom: 1px solid #e2e8f0; }
    th.c1 { width: 120px; }
    th.c2 { width: 110px; }
    th.c3 { width: 160px; }
    th.pin { width: 130px; position: sticky; right: 0; background: #ffffff; z-index: 2; border-left: 1px solid #cbd5e1; }
  </style></head><body>
    <div class="wrap" id="sticky-wrap">
      <table id="sticky-tbl">
        <thead><tr><th class="c1">名称</th><th class="c2">告警阈值配置项</th><th class="c3">说明</th><th class="pin" id="pin-ops">操作</th></tr></thead>
        <tbody><tr><td>规则A</td><td>90%</td><td>主库</td><td class="pin">编辑</td></tr></tbody>
      </table>
    </div>
  </body></html>`,

  '/sticky-scrolled': `<!doctype html><html><head><meta charset="utf-8"><style>
    body { margin: 24px; font: 14px/1.4 sans-serif; background: #fff; }
    .wrap { width: 320px; overflow-x: auto; border: 1px solid #cbd5e1; }
    table { width: 520px; border-collapse: separate; border-spacing: 0; table-layout: fixed; }
    th, td { height: 40px; padding: 0 8px; text-align: left; white-space: nowrap; border-bottom: 1px solid #e2e8f0; }
    th.c1 { width: 120px; }
    th.c2 { width: 110px; }
    th.c3 { width: 160px; }
    th.pin { width: 130px; position: sticky; right: 0; background: #ffffff; z-index: 2; border-left: 1px solid #cbd5e1; }
  </style></head><body>
    <div class="wrap" id="sticky-wrap">
      <table id="sticky-tbl">
        <thead><tr><th class="c1">名称</th><th class="c2">告警阈值配置项</th><th class="c3">说明</th><th class="pin" id="pin-ops">操作</th></tr></thead>
        <tbody><tr><td>规则A</td><td>90%</td><td>主库</td><td class="pin">编辑</td></tr></tbody>
      </table>
    </div>
    <script>document.getElementById('sticky-wrap').scrollLeft = 40;</script>
  </body></html>`,

  '/sticky-whitespace': `<!doctype html><html><head><meta charset="utf-8"><style>
    body { margin: 24px; font: 14px/1.4 sans-serif; background: #fff; }
    .wrap { width: 420px; overflow-x: auto; border: 1px solid #cbd5e1; }
    table { width: 560px; border-collapse: separate; border-spacing: 0; table-layout: fixed; }
    th, td { height: 40px; padding: 0 8px; text-align: left; white-space: nowrap; border-bottom: 1px solid #e2e8f0; }
    th.c1 { width: 120px; }
    th.c2 { width: 220px; }
    th.c3 { width: 120px; }
    th.pin { width: 100px; position: sticky; right: 0; background: #ffffff; z-index: 2; border-left: 1px solid #cbd5e1; }
  </style></head><body>
    <div class="wrap" id="sticky-wrap">
      <table id="sticky-tbl">
        <thead><tr><th class="c1">名称</th><th class="c2">短</th><th class="c3">说明</th><th class="pin">操作</th></tr></thead>
        <tbody><tr><td>规则A</td><td>90%</td><td>主库</td><td class="pin">编辑</td></tr></tbody>
      </table>
    </div>
  </body></html>`,

  '/drawer-glued': `<!doctype html><html><head><meta charset="utf-8"><style>
    * { box-sizing: border-box; }
    body { margin: 0; font: 14px/1.4 sans-serif; background: #f8fafc; }
    .base-area { padding: 32px; display: flex; gap: 16px; }
    .base-btn { height: 36px; padding: 0 16px; border: 1px solid #94a3b8; border-radius: 6px; background: #fff; color: #0f172a; }
    .overlay-root { position: fixed; inset: 0; z-index: 100; }
    .backdrop { position: absolute; inset: 0; background: rgba(15, 23, 42, 0.35); }
    .drawer { position: fixed; top: 0; right: 0; width: 400px; height: 100vh; background: #ffffff; padding: 24px; display: flex; flex-direction: column; justify-content: space-between; z-index: 101; }
    .drawer-footer { display: flex; gap: 0; }
    .drawer-btn { height: 36px; padding: 0 16px; border: 1px solid #cbd5e1; border-radius: 6px; background: #ffffff; color: #0f172a; }
    .drawer-btn.primary { background: #1d4ed8; color: #ffffff; border-color: #1d4ed8; }
  </style></head><body>
    <main class="base-area">
      <button id="base-btn-1" class="base-btn">Base Action 1</button>
      <button id="base-btn-2" class="base-btn">Base Action 2</button>
    </main>
    <div class="overlay-root">
      <div class="backdrop"></div>
      <div id="side-drawer" role="dialog" aria-modal="true" class="drawer">
        <h2>Edit Item</h2>
        <div class="drawer-footer">
          <button id="drawer-cancel" class="drawer-btn">取消</button>
          <button id="drawer-submit" class="drawer-btn primary" type="submit">确定</button>
        </div>
      </div>
    </div>
  </body></html>`,

  '/craft-workspace': `<!doctype html><html><head><meta charset="utf-8"><style>
    * { box-sizing: border-box; }
    body { margin: 0; font: 14px/1.4 sans-serif; background: #f8fafc; color: #0f172a; display: flex; min-height: 800px; }
    aside.sidebar { width: 160px; height: 800px; background: #0f172a; color: #f8fafc; padding: 16px 12px; flex-shrink: 0; }
    aside.sidebar nav { display: flex; flex-direction: column; gap: 8px; }
    aside.sidebar a { display: block; width: 136px; color: #f8fafc; text-decoration: none; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; padding: 6px 8px; }
    main { flex: 1; padding: 24px; display: flex; flex-direction: column; gap: 24px; }
    .filters { display: flex; align-items: center; gap: 8px; width: 1040px; height: 48px; }
    .filters input, .filters select { width: 88px; height: 32px; border: 1px solid #cbd5e1; border-radius: 4px; background: #fff; color: #0f172a; padding: 0 6px; }
    .filters label { font-size: 13px; color: #0f172a; white-space: nowrap; }
    .kpis { display: grid; grid-template-columns: repeat(4, 220px); gap: 16px; width: 928px; }
    .kpi { background: #ffffff; border: 1px solid #cbd5e1; border-radius: 8px; padding: 16px; height: 88px; }
    .kpi .val { font-size: 20px; font-weight: 700; color: #0f172a; }
    .kpi .lbl { font-size: 12px; color: #334155; }
  </style></head><body>
    <aside class="sidebar" id="primary-sidebar">
      <nav aria-label="Primary">
        <a id="nav-1" href="#1">Overview</a>
        <a id="nav-2" href="#2">Orders</a>
        <a id="nav-3" href="#3">Very Long Enterprise Campaign Attribution Configuration &lt;script&gt;alert(1)&lt;/script&gt;</a>
      </nav>
    </aside>
    <main>
      <div class="filters" id="filter-bar">
        <input aria-label="f1" placeholder="F1" />
        <input aria-label="f2" placeholder="F2" />
        <input aria-label="f3" placeholder="F3" />
        <input aria-label="f4" placeholder="F4" />
        <input aria-label="f5" placeholder="F5" />
        <input aria-label="f6" placeholder="F6" />
        <input aria-label="f7" placeholder="F7" />
        <input aria-label="f8" placeholder="F8" />
        <input aria-label="f9" placeholder="F9" />
        <label for="f10">Status</label><select id="f10"><option>All</option></select>
      </div>
      <div class="kpis" id="kpi-grid">
        <div class="kpi"><div class="lbl">Revenue</div><div class="val">1,234</div></div>
        <div class="kpi"><div class="lbl">Clicks</div><div class="val">5,678</div></div>
        <div class="kpi"><div class="lbl">CTR</div><div class="val">3.4%</div></div>
        <div class="kpi"><div class="lbl">Spend</div><div class="val">980</div></div>
        <div class="kpi"><div class="lbl">ROAS</div><div class="val">2.1x</div></div>
      </div>
    </main>
  </body></html>`,
};

async function runCli(args: readonly string[]): Promise<{ code: number; stdout: string; stderr: string }> {
  try {
    const { stdout, stderr } = await execFileAsync(
      process.execPath,
      ['--import', 'tsx', CLI_ENTRY, ...args],
      { cwd: REPO_ROOT, timeout: 60_000 },
    );
    return { code: 0, stdout, stderr };
  } catch (err) {
    const e = err as { code?: number; stdout?: string; stderr?: string };
    return { code: typeof e.code === 'number' ? e.code : 1, stdout: e.stdout ?? '', stderr: e.stderr ?? '' };
  }
}

describe('Step C2 — Real Chromium & CLI Subprocess E2E Proof', () => {
  let server: Server;
  let baseUrl = '';
  const tmpDirs: string[] = [];

  const makeTmp = (prefix: string): string => {
    const dir = mkdtempSync(join(tmpdir(), prefix));
    tmpDirs.push(dir);
    return dir;
  };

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
    await new Promise<void>((resolveListen) => server.listen(0, '127.0.0.1', resolveListen));
    const addr = server.address();
    if (!addr || typeof addr === 'string') throw new Error('Failed to bind test server');
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
    for (const dir of tmpDirs) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('emits lightweight v2 provenance with SSOT detectorVersion on default standard scans while keeping extended checks/advisories off', async () => {
    const pkgVersion = (JSON.parse(readFileSync(join(REPO_ROOT, 'package.json'), 'utf8')) as { version: string }).version;
    expect(UI_CALIPER_VERSION).toBe(pkgVersion);
    const { results } = await scanUrls({
      urls: [`${baseUrl}/sibling-occluded`, `${baseUrl}/chart-empty`],
      viewports: [DESKTOP_VP],
      captureScreenshots: 'never',
    });
    expect(results).toHaveLength(2);
    for (const view of results) {
      expect(view.provenance?.reportSchemaVersion).toBe(2);
      expect(view.provenance?.detectorVersion).toBe(UI_CALIPER_VERSION);
      expect(view.provenance?.effectiveConfig?.coverageMode).toBe('standard');
      // Default scans may carry bounded typography probeVerdicts for diff proof,
      // but MUST NOT emit any extended-only rule verdicts when extendedChecks is off.
      const extendedVerdicts = (view.probeVerdicts ?? []).filter((v) =>
        ['sibling-text-occluded', 'empty-chart-canvas', 'token-mid-break', 'sticky-column-mid-clip'].includes(v.rule),
      );
      expect(extendedVerdicts).toHaveLength(0);
      expect(view.analysis.advisories).toBeUndefined();
      expect(view.analysis.findings.map((f) => f.rule as string)).not.toContain('sibling-text-occluded');
      expect(view.analysis.findings.map((f) => f.rule as string)).not.toContain('empty-chart-canvas');
    }
  }, 30_000);

  it('detects sibling-text-occluded with redlines & crops while keeping culled text out of atoms/decisions/T1', async () => {
    const outDir = makeTmp('caliper-c2-sibling-');
    const { results } = await scanUrls({
      urls: [`${baseUrl}/sibling-occluded`],
      viewports: [DESKTOP_VP],
      outDir,
      captureScreenshots: 'on-finding',
      captureCrops: true,
      extendedChecks: true,
      analyzerOptions: { guidelines: 'web-wcag' },
    });
    const view = results[0];
    const finding = view.analysis.findings.find((f) => (f.rule as string) === 'sibling-text-occluded');
    expect(finding).toBeDefined();
    expect(finding!.subject.selector).toBe('#img-tag');
    expect(finding!.anchor.selector).toBe('#cover-thumb');
    expect(view.analysis.findings.some((f) => f.rule === 'element-overlap')).toBe(false);
    // Culled subject must NOT appear in decisions or T1 guidelines
    expect(view.analysis.decisions.some((d) => d.selector === '#img-tag')).toBe(false);
    expect(view.crops?.length).toBeGreaterThan(0);
    expect(finding!.cropScreenshotPath && existsSync(finding!.cropScreenshotPath)).toBe(true);
    expect(view.provenance?.detectorVersion).toBe(UI_CALIPER_VERSION);
    expect(view.probeVerdicts?.some((v) => v.rule === 'sibling-text-occluded' && v.state === 'failed')).toBe(true);
  }, 30_000);

  it('detects borderless action-link low-contrast-text even with guidelines=off and screenshots=never, and verifies fix via diffScanFindings', async () => {
    const before = await scanUrls({
      urls: [`${baseUrl}/action-contrast-bad`],
      viewports: [DESKTOP_VP],
      captureScreenshots: 'never',
      extendedChecks: true,
      analyzerOptions: { guidelines: 'off' },
    });
    const beforeView = before.results[0];
    const contrastFindings = beforeView.analysis.findings.filter((f) => f.rule === 'low-contrast-text');
    expect(contrastFindings.some((f) => f.subject.selector === '#pay-link')).toBe(true);
    expect(contrastFindings.some((f) => f.subject.selector === '#del-link')).toBe(true);
    expect(beforeView.probeVerdicts?.some((v) => v.subject.selector === '#pay-link' && v.state === 'failed')).toBe(true);
    // Must never fabricate contrastPassedAtomIds for atom-less action links
    const passedIds = new Set(beforeView.analysis.coverage?.optical.contrastPassedAtomIds ?? []);
    expect(passedIds.has('W-action-1')).toBe(false);

    // Fix contrast and prove diffScanFindings marks both resolved via probeVerdicts
    const after = await scanUrls({
      urls: [`${baseUrl}/action-contrast-fixed`],
      viewports: [DESKTOP_VP],
      captureScreenshots: 'never',
      extendedChecks: true,
      analyzerOptions: { guidelines: 'off' },
    });
    const afterView = {
      ...after.results[0],
      url: beforeView.url,
      ...(after.results[0].provenance && beforeView.provenance
        ? {
            provenance: {
              ...after.results[0].provenance,
              urlFingerprint: beforeView.provenance.urlFingerprint,
              key: {
                ...after.results[0].provenance.key,
                requested: beforeView.provenance.key.requested,
                effective: beforeView.provenance.key.effective,
              },
            },
          }
        : {}),
    };
    const changes = diffScanFindings([beforeView], [afterView], { sameConfiguration: true });
    expect(
      changes.some((c) => c.before?.subject.selector === '#pay-link' && c.status === 'resolved'),
    ).toBe(true);
    expect(
      changes.some((c) => c.before?.subject.selector === '#del-link' && c.status === 'resolved'),
    ).toBe(true);
  }, 30_000);

  it('detects empty-chart-canvas on blank canvas + ticks and stays clean on 1px data line and explicit No Data', async () => {
    const { results } = await scanUrls({
      urls: [
        `${baseUrl}/chart-empty`,
        `${baseUrl}/chart-with-line`,
        `${baseUrl}/chart-no-data-label`,
      ],
      viewports: [DESKTOP_VP],
      captureScreenshots: 'never',
      extendedChecks: true,
    });
    const emptyRules = results[0].analysis.findings.map((f) => f.rule as string);
    const lineRules = results[1].analysis.findings.map((f) => f.rule as string);
    const noDataRules = results[2].analysis.findings.map((f) => f.rule as string);

    expect(emptyRules).toContain('empty-chart-canvas');
    expect(lineRules).not.toContain('empty-chart-canvas');
    expect(noDataRules).not.toContain('empty-chart-canvas');
  }, 30_000);

  it('detects token-mid-break on split ISO date and stays clean on whole-word wrap', async () => {
    const { results } = await scanUrls({
      urls: [`${baseUrl}/token-break`, `${baseUrl}/token-no-break`],
      viewports: [DESKTOP_VP],
      captureScreenshots: 'never',
      extendedChecks: true,
    });
    expect(results[0].analysis.findings.map((f) => f.rule as string)).toContain('token-mid-break');
    expect(results[1].analysis.findings.map((f) => f.rule as string)).not.toContain('token-mid-break');
  }, 30_000);

  it('detects sticky-column-mid-clip on sliced header and stays clean on scrolled or whitespace tables', async () => {
    const { results } = await scanUrls({
      urls: [
        `${baseUrl}/sticky-clip`,
        `${baseUrl}/sticky-scrolled`,
        `${baseUrl}/sticky-whitespace`,
      ],
      viewports: [DESKTOP_VP],
      captureScreenshots: 'never',
      extendedChecks: true,
    });
    expect(results[0].analysis.findings.map((f) => f.rule as string)).toContain('sticky-column-mid-clip');
    expect(results[1].analysis.findings.map((f) => f.rule as string)).not.toContain('sticky-column-mid-clip');
    expect(results[2].analysis.findings.map((f) => f.rule as string)).not.toContain('sticky-column-mid-clip');
  }, 30_000);

  it('detects glued 0px double-V drawer buttons via element-crowded while isolating underlying base-page buttons', async () => {
    const { results } = await scanUrls({
      urls: [`${baseUrl}/drawer-glued`],
      viewports: [DESKTOP_VP],
      captureScreenshots: 'never',
      extendedChecks: true,
    });
    const view = results[0];
    const crowded = view.analysis.findings.filter((f) => f.rule === 'element-crowded');
    expect(crowded.length).toBeGreaterThan(0);
    expect(
      crowded.some(
        (f) =>
          (f.anchor.selector === '#drawer-cancel' && f.subject.selector === '#drawer-submit') ||
          (f.anchor.selector === '#drawer-submit' && f.subject.selector === '#drawer-cancel'),
      ),
    ).toBe(true);
    // Base-page buttons must NOT leak into drawer-scoped decisions or findings!
    const allSelectors = [
      ...view.analysis.decisions.map((d) => d.selector),
      ...view.analysis.findings.flatMap((f) => [f.subject.selector, f.anchor.selector]),
    ];
    expect(allSelectors).not.toContain('#base-btn-1');
    expect(allSelectors).not.toContain('#base-btn-2');
  }, 30_000);

  it('runs real CLI subprocess with --extended-checks and writes bilingual HTML + JSON + crops', async () => {
    const outEn = makeTmp('caliper-cli-ext-en-');
    const resEn = await runCli([
      'scan',
      `${baseUrl}/sibling-occluded`,
      '--viewports',
      '13inch',
      '--extended-checks',
      '--lang',
      'en',
      '--out',
      outEn,
      '--json',
      '--fail-on-finding',
    ]);
    expect(resEn.code).toBe(1);
    const jsonEn = JSON.parse(resEn.stdout) as {
      totalFindings: number;
      views: Array<{ findings: Array<{ rule: string }>; provenance?: { detectorVersion: string } }>;
    };
    expect(jsonEn.totalFindings).toBeGreaterThan(0);
    expect(jsonEn.views[0].findings.some((f) => f.rule === 'sibling-text-occluded')).toBe(true);
    expect(jsonEn.views[0].provenance?.detectorVersion).toBe(UI_CALIPER_VERSION);
    const htmlEn = readFileSync(join(outEn, 'report.html'), 'utf8');
    expect(htmlEn).toContain('sibling-text-occluded');

    const outZh = makeTmp('caliper-cli-ext-zh-');
    const resZh = await runCli([
      'scan',
      `${baseUrl}/chart-empty`,
      '--viewports',
      '13inch',
      '--extended-checks',
      '--lang',
      'zh',
      '--out',
      outZh,
      '--json',
    ]);
    expect(resZh.code).toBe(0);
    const htmlZh = readFileSync(join(outZh, 'report.html'), 'utf8');
    expect(htmlZh).toContain('empty-chart-canvas');
    expect(htmlZh).toContain('图框内未检出数据墨迹');
  }, 30_000);

  it('proves ironclad L3 craft isolation across SDK, redlineDto, MCP compact payload, CLI --fail-on-finding, and XSS-safe bilingual HTML', async () => {
    const outOff = makeTmp('caliper-craft-off-');
    const outOn = makeTmp('caliper-craft-on-');

    const [offRun, onRun] = await Promise.all([
      scanUrls({
        urls: [`${baseUrl}/craft-workspace`],
        viewports: [DESKTOP_VP],
        outDir: outOff,
        captureScreenshots: 'on-finding',
        analyzerOptions: { advisories: 'off' },
      }),
      scanUrls({
        urls: [`${baseUrl}/craft-workspace`],
        viewports: [DESKTOP_VP],
        outDir: outOn,
        captureScreenshots: 'on-finding',
        analyzerOptions: { advisories: 'craft', surface: 'auto' },
      }),
    ]);

    const offView = offRun.results[0];
    const onView = onRun.results[0];

    expect(offView.analysis.advisories).toBeUndefined();
    expect(onView.analysis.advisories?.state).toBe('measured');
    expect(onView.analysis.advisories?.mode).toBe('craft');
    const craftIds =
      onView.analysis.advisories?.state === 'measured' && onView.analysis.advisories.mode === 'craft'
        ? onView.analysis.advisories.items.map((item) => item.id).sort()
        : [];
    expect(craftIds).toEqual([
      'desktop-primary-nav-ellipsis',
      'kpi-orphan-last-row',
      'peer-filter-label-inconsistency',
    ]);

    // Bit-for-bit L0 isolation: findings, metrics, decisions, redlineDto, crops, MCP legacy compact payload
    expect(onView.analysis.findings).toStrictEqual(offView.analysis.findings);
    expect(onView.analysis.metrics).toStrictEqual(offView.analysis.metrics);
    expect(onView.analysis.decisions).toStrictEqual(offView.analysis.decisions);
    expect(buildOverlayDto(onView.analysis)).toStrictEqual(buildOverlayDto(offView.analysis));
    expect(onView.crops).toStrictEqual(offView.crops);

    const normalizeTiming = (v: typeof offView) => ({
      ...v,
      timings: undefined,
      analysis: { ...v.analysis, perf: { ...v.analysis.perf, extractTimeMs: 0, analysisTimeMs: 0 } },
    });
    const mcpOff = buildCompactMcpScanPayload([normalizeTiming(offView)], { fallbackPlatform: 'web' });
    const mcpOn = buildCompactMcpScanPayload([normalizeTiming(onView)], { fallbackPlatform: 'web' });
    expect(mcpOn).toStrictEqual(mcpOff);

    // Bilingual HTML renders L3 advisories cleanly with XSS escaping
    const htmlZh = buildHtmlReport([onView], { lang: 'zh' });
    const htmlEn = buildHtmlReport([onView], { lang: 'en' });
    expect(htmlZh).toContain('L3 设计建议');
    expect(htmlEn).toContain('L3 Design Advisories');
    expect(htmlZh).toContain('peer-filter-label-inconsistency');
    expect(htmlZh).toContain('kpi-orphan-last-row');
    expect(htmlZh).toContain('desktop-primary-nav-ellipsis');
    expect(htmlZh).not.toContain('<script>alert(1)</script>');
    expect(htmlEn).not.toContain('<script>alert(1)</script>');

    // Real CLI subprocess with --advisories craft --fail-on-finding MUST exit 0 when L0 findings = 0!
    const cliOut = makeTmp('caliper-cli-craft-');
    const cliRes = await runCli([
      'scan',
      `${baseUrl}/craft-workspace`,
      '--viewports',
      '13inch',
      '--advisories',
      'craft',
      '--surface',
      'auto',
      '--fail-on-finding',
      '--out',
      cliOut,
      '--json',
    ]);
    expect(cliRes.code).toBe(0);
    const cliJson = JSON.parse(cliRes.stdout) as {
      totalFindings: number;
      views: Array<{ advisories?: { state: string; items: Array<{ id: string }> } }>;
    };
    expect(cliJson.totalFindings).toBe(0);
    expect(cliJson.views[0].advisories?.items.map((i) => i.id).sort()).toEqual([
      'desktop-primary-nav-ellipsis',
      'kpi-orphan-last-row',
      'peer-filter-label-inconsistency',
    ]);

    // Reject invalid --advisories value cleanly
    const badRes = await runCli([
      'scan',
      `${baseUrl}/craft-workspace`,
      '--advisories',
      'invalid-mode',
    ]);
    expect(badRes.code).toBe(1);
    expect(badRes.stderr).toMatch(/off.*craft.*ai-slop/i);
  }, 30_000);
});
