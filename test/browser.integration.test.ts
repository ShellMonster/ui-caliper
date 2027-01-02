import { existsSync, readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkPerformance } from './performance.js';
import { scanUrls, VIEWPORT_PRESETS } from '../src/adapters/web/browser.js';

const FIXTURE_HTML = `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <title>Generic React/HTML Layout Fixture</title>
  <style>
    * { box-sizing: border-box; font-family: -apple-system, sans-serif; }
    body { margin: 0; padding: 24px; background: #f8fafc; }
    main { max-width: 1100px; margin: 0 auto; display: flex; flex-direction: column; gap: 16px; }
    .panel { background: #fff; border: 1px solid #cbd5e1; border-radius: 8px; padding: 16px; }
    .row { display: flex; align-items: flex-end; gap: 12px; }
    .toolbar { display: flex; align-items: center; gap: 12px; }
    .field { height: 32px; border: 1px solid #94a3b8; border-radius: 6px; padding: 0 10px; width: 320px; }
    .btn { height: 32px; border: 1px solid #2563eb; background: #2563eb; color: #fff; border-radius: 6px; padding: 0 14px; }
    .btn-sm { height: 28px; border: 1px solid #cbd5e1; background: #fff; border-radius: 6px; padding: 0 10px; }
    .bug-5px { margin-bottom: 5px; }
    .card-right-row { display: flex; justify-content: flex-end; }
    .bug-right-4px { margin-right: 4px; }
    .scroll-box { height: 60px; overflow: auto; border: 1px solid #e2e8f0; padding: 8px; }
    .vlist { position: relative; height: 140px; overflow: auto; border: 1px solid #e2e8f0; }
    .vitem { position: absolute; left: 0; right: 0; height: 36px; display: flex; align-items: center; gap: 8px; padding: 0 8px; }
    .pill-row { display: flex; align-items: center; gap: 12px; }
    .pill-ok { display: inline-flex; align-items: center; justify-content: center; height: 28px; padding: 0 14px; border-radius: 999px; background: #e0f2fe; color: #0f172a; font-size: 13px; line-height: 1; }
    .pill-bad { display: inline-block; height: 28px; padding: 11px 14px 1px 14px; border-radius: 999px; background: #e0f2fe; color: #0f172a; font-size: 13px; line-height: 1; }
  </style>
</head>
<body>
  <main>
    <div class="panel">
      <div class="row">
        <div>
          <label style="display:block;font-size:12px;margin-bottom:4px;">参保城市</label>
          <input aria-label="城市搜索框" class="field bug-5px" value="北京" />
        </div>
        <button type="button" class="btn">一键套用至算薪参数</button>
      </div>
    </div>
    <div class="panel">
      <div class="toolbar">
        <input aria-label="关键词筛选" class="field" placeholder="搜索员工..." />
        <button type="button" class="btn-sm">在职筛选</button>
      </div>
      <div class="pill-row" style="margin-top:10px;">
        <span class="pill-ok" data-testid="pill-balanced">全部商品</span>
        <span class="pill-bad" data-testid="pill-uneven">热销推荐</span>
      </div>
    </div>
    <div class="panel">
      <div class="card-right-row"><button type="button" class="btn">保存配置 A</button></div>
      <div style="font-size:12px;color:#64748b;margin-top:4px;">区块 A</div>
    </div>
    <div class="panel">
      <div class="card-right-row"><button type="button" class="btn">保存配置 B</button></div>
      <div style="font-size:12px;color:#64748b;margin-top:4px;">区块 B</div>
    </div>
    <div class="panel">
      <div class="card-right-row"><button type="button" class="btn bug-right-4px">保存配置 C</button></div>
      <div style="font-size:12px;color:#64748b;margin-top:4px;">区块 C</div>
    </div>
    <div class="panel">
      <div class="scroll-box">
        <button type="button" class="btn">可见容器按钮</button>
        <div style="height:120px;"></div>
        <button type="button" class="btn" data-testid="clipped-inner-btn">被内部滚动容器裁掉的按钮</button>
      </div>
      <div class="vlist" role="list" id="vlist"></div>
    </div>
    <div hidden id="hidden-subtree"></div>
  </main>
  <script>
    const hidden = document.getElementById('hidden-subtree');
    for (let i = 0; i < 400; i++) {
      const b = document.createElement('button');
      b.textContent = 'hidden-' + i;
      hidden.appendChild(b);
    }
    const vlist = document.getElementById('vlist');
    for (let i = 0; i < 200; i++) {
      const row = document.createElement('div');
      row.className = 'vitem';
      row.setAttribute('role', 'listitem');
      row.style.transform = 'translateY(' + (i * 36) + 'px)';
      row.innerHTML = '<span>虚拟项 ' + i + '</span><button type="button" class="btn-sm">操作</button>';
      vlist.appendChild(row);
    }
  </script>
</body>
</html>`;

const EXTENDED_RULES_HTML = `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <title>Extended Spacing & Optical Fixture</title>
  <style>
    * { box-sizing: border-box; font-family: -apple-system, sans-serif; }
    body { margin: 0; padding: 20px; background: #ffffff; }
    main { max-width: 960px; margin: 0 auto; display: flex; flex-direction: column; gap: 16px; }
    .card { background: #fff; border: 1px solid #cbd5e1; border-radius: 8px; padding: 16px; }
    .card-asym { background: #fff; border: 1px solid #cbd5e1; border-radius: 8px; padding: 16px 26px 16px 16px; }
    .card-wide-pad { background: #fff; border: 1px solid #cbd5e1; border-radius: 8px; padding: 16px 16px 16px 24px; }
    .btn { height: 32px; border: 1px solid #2563eb; background: #2563eb; color: #fff; border-radius: 6px; padding: 0 14px; font-size: 13px; }
    .gap-row { display: flex; align-items: center; }
    .pill-hbad { display: inline-flex; align-items: center; height: 28px; padding: 0 6px 0 24px; border-radius: 999px; background: #e0f2fe; color: #0f172a; font-size: 13px; line-height: 1; }
    .field-stack { display: flex; flex-direction: column; gap: 12px; }
    .wfield { width: 280px; height: 34px; border: 1px solid #94a3b8; border-radius: 6px; background: #fff; color: #0f172a; font-size: 13px; padding: 0 10px; }
    .wfield-inset { padding-left: 20px; }
    .wfield-vdrift { padding-top: 12px; padding-bottom: 0; line-height: 1; }
    .ov-wrap { position: relative; height: 48px; }
    .crowded-row { display: flex; align-items: center; margin-top: 8px; }
  </style>
</head>
<body>
  <main>
    <div class="card">
      <div class="gap-row">
        <button type="button" class="btn" style="margin-right:12px;">操作一</button>
        <button type="button" class="btn" style="margin-right:12px;">操作二</button>
        <button type="button" class="btn" style="margin-right:20px;">操作三</button>
        <button type="button" class="btn">操作四</button>
      </div>
      <div style="margin-top:12px;"><span class="pill-hbad" data-testid="pill-horiz-bad">不对称胶囊</span></div>
    </div>
    <div class="card-asym" data-testid="card-asym">
      <input class="wfield" style="width:100%;" value="铺满输入框" />
      <div style="font-size:12px;color:#64748b;margin-top:6px;">不对称卡片</div>
    </div>
    <div class="card-wide-pad" data-testid="card-wide-pad">
      <div class="field-stack">
        <input class="wfield" data-testid="wf-1" value="标准左内边距" />
        <input class="wfield wfield-vdrift" data-testid="wf-2" value="垂直偏下文字" />
        <input class="wfield wfield-inset" data-testid="wf-3" value="左缩进偏右文字" />
      </div>
    </div>
    <div class="card" style="width:260px;" data-testid="card-collision">
      <div class="ov-wrap">
        <button type="button" class="btn" style="position:absolute;left:0;top:4px;width:100px;">按钮A</button>
        <button type="button" class="btn" style="position:absolute;left:80px;top:10px;width:100px;">按钮B</button>
      </div>
      <div class="crowded-row">
        <button type="button" class="btn" style="margin-right:1px;">紧贴一</button>
        <button type="button" class="btn">紧贴二</button>
      </div>
      <div style="margin-top:10px;"><button type="button" class="btn" style="width:280px;" data-testid="overflow-child">越界溢出卡片按钮</button></div>
    </div>
  </main>
</body>
</html>`;

describe('browser integration: cross-framework cards, overflow clipping, virtual lists & error resilience', () => {
  let server: ReturnType<typeof createServer>;
  let baseUrl: string;
  let tempOutDir: string;

  beforeAll(async () => {
    tempOutDir = await mkdtemp(resolve(tmpdir(), 'lrp-test-'));
    server = createServer((req, res) => {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(req.url === '/extended' ? EXTENDED_RULES_HTML : FIXTURE_HTML);
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
    const addr = server.address();
    if (!addr || typeof addr === 'string') throw new Error('failed to bind server');
    baseUrl = `http://127.0.0.1:${addr.port}/`;
  });

  afterAll(async () => {
    await new Promise<void>((r) => server.close(() => r()));
    await rm(tempOutDir, { recursive: true, force: true });
  });

  it('detects cards without data-slot, rejects overflow-clipped buttons, caps div virtual lists, and preserves partial results on navigation error', async ({ task }) => {
    const { results, reportJsonPath, reportHtmlPath } = await scanUrls({
      urls: [baseUrl, 'http://127.0.0.1:1/unreachable-port'],
      viewports: [VIEWPORT_PRESETS['13inch']],
      outDir: tempOutDir,
      captureScreenshots: 'always',
      waitAfterLoadMs: 50,
    });

    expect(results).toHaveLength(2);
    const [okRes, errRes] = results;

    expect(okRes.error).toBeUndefined();
    expect(errRes.error).toBeTruthy();

    const { analysis, screenshotPath } = okRes;
    checkPerformance(task, 'browser.virtual', analysis, process.env.CI ? 100 : 50);
    const rules = analysis.findings.map((f) => f.rule);

    expect(rules).toContain('y-rail-row-misalign');
    expect(rules).toContain('row-height-inconsistent');
    expect(rules).toContain('x-rail-right-drift');
    expect(rules).toContain('pill-text-vertical-asymmetry');

    const pillFinding = analysis.findings.find((f) => f.rule === 'pill-text-vertical-asymmetry');
    expect(pillFinding).toBeDefined();
    expect(pillFinding!.subject.selector).toContain('pill-uneven');
    expect(pillFinding!.opticalMetrics).toBeDefined();
    expect(pillFinding!.opticalMetrics!.topGap).toBeGreaterThan(pillFinding!.opticalMetrics!.bottomGap);

    expect(analysis.decisions.some((d) => d.selector.includes('clipped-inner-btn'))).toBe(false);
    expect(analysis.perf.prunedSubtrees).toBeGreaterThan(0);
    expect(analysis.perf.virtualItemsSampled).toBeLessThanOrEqual(20);
    expect(analysis.perf.atomsExtracted).toBeLessThan(60);
    expect(analysis.perf.virtualItemsSampled).toBeGreaterThan(0);

    expect(Boolean(reportJsonPath && existsSync(reportJsonPath))).toBe(true);
    expect(Boolean(reportHtmlPath && existsSync(reportHtmlPath))).toBe(true);
    expect(Boolean(screenshotPath && existsSync(screenshotPath))).toBe(true);

    expect(okRes.crops).toBeDefined();
    expect(okRes.crops!.length).toBeGreaterThanOrEqual(2);
    for (const crop of okRes.crops!) {
      expect(existsSync(crop.screenshotPath)).toBe(true);
    }
    expect(analysis.findings.some((f) => Boolean(f.cropScreenshotPath))).toBe(true);
    const html = readFileSync(reportHtmlPath!, 'utf8');
    expect(html).toContain('class="crop-grid"');
    expect(html).toContain('screenshots/crops/');
  }, 30_000);

  it('detects spacing, card padding, overlap, crowded, overflow, horizontal pill & field optical rules end-to-end in Chromium', async () => {
    const extOutDir = resolve(tempOutDir, 'extended');
    const { results, reportHtmlPath } = await scanUrls({
      urls: [`${baseUrl}extended`],
      viewports: [VIEWPORT_PRESETS['13inch']],
      outDir: extOutDir,
      captureScreenshots: 'always',
      analyzerOptions: { gridStepPx: 8 },
      waitForReady: (page) => page.waitForLoadState('load'),
    });

    expect(results).toHaveLength(1);
    const res = results[0];
    expect(res.error).toBeUndefined();
    const rules = new Set(res.analysis.findings.map((f) => f.rule));

    expect(rules.has('sibling-gap-inconsistent')).toBe(true);
    expect(rules.has('card-padding-asymmetry')).toBe(true);
    expect(rules.has('card-padding-inconsistent')).toBe(true);
    expect(rules.has('element-overlap')).toBe(true);
    expect(rules.has('element-crowded')).toBe(true);
    expect(rules.has('content-clipped-or-overflow')).toBe(true);
    expect(rules.has('pill-text-horizontal-asymmetry')).toBe(true);
    expect(rules.has('field-group-text-inset-drift')).toBe(true);
    expect(rules.has('field-text-optical-drift')).toBe(true);
    expect(rules.has('spacing-off-grid')).toBe(true);
    expect(rules.has('safe-area-violation')).toBe(false);
    expect(rules.has('touch-target-too-small')).toBe(false);

    expect(Boolean(reportHtmlPath && existsSync(reportHtmlPath))).toBe(true);
    const html = readFileSync(reportHtmlPath!, 'utf8');
    expect(html).toContain('spacing:');
    expect(html).toContain('左留白');
  }, 30_000);

  it('Blocker 5: bounds DOM traversal on 5,000-SVG buttons and 5,000-row tables without full querySelectorAll materialization', async () => {
    const { chromium } = await import('playwright');
    const { extractVisualAtomsInBrowser } = await import(
      '../src/adapters/web/programs/extractVisualAtomsInBrowser.js'
    );
    const br = await chromium.launch({ headless: true });
    try {
      const page = await br.newPage({ viewport: { width: 1280, height: 800 } });
      await page.setContent(`<!doctype html>
        <style>
          body { margin: 0; padding: 16px; font-family: system-ui, sans-serif; }
          #svg-btn { display: inline-flex; align-items: center; width: 160px; height: 32px; overflow: hidden; }
          #svg-btn svg { width: 10px; height: 10px; flex-shrink: 0; }
          .tbl-wrap { width: 400px; height: 220px; overflow: auto; }
          table { width: 640px; border-collapse: collapse; }
          th, td { padding: 4px 8px; white-space: nowrap; }
          th:first-child, td:first-child { position: sticky; left: 0; background: #fff; }
        </style>
        <button id="svg-btn">Rating</button>
        <div class="tbl-wrap">
          <table id="big-tbl">
            <thead><tr><th>Col 1</th><th>Col 2</th><th>Col 3</th></tr></thead>
            <tbody id="big-tbody"></tbody>
          </table>
        </div>
        <script>
          const btn = document.getElementById('svg-btn');
          const svgFrag = document.createDocumentFragment();
          for (let i = 0; i < 5000; i++) {
            const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
            s.setAttribute('viewBox', '0 0 10 10');
            svgFrag.appendChild(s);
          }
          btn.appendChild(svgFrag);
          const tb = document.getElementById('big-tbody');
          const rowFrag = document.createDocumentFragment();
          for (let i = 0; i < 5000; i++) {
            const tr = document.createElement('tr');
            tr.innerHTML = '<td>R' + i + '</td><td>V' + i + '</td><td>X</td>';
            rowFrag.appendChild(tr);
          }
          tb.appendChild(rowFrag);
          window.__qsaViolations = [];
          const origQsa = Element.prototype.querySelectorAll;
          Element.prototype.querySelectorAll = function(sel) {
            if ((this.id === 'svg-btn' && sel === 'svg') || (this.id === 'big-tbl' && sel.includes('tbody tr'))) {
              window.__qsaViolations.push({ id: this.id, sel });
            }
            return origQsa.call(this, sel);
          };
        </script>
      `);
      const extracted = await page.evaluate(extractVisualAtomsInBrowser, { maxRowsPerTable: 20 });
      const violations = await page.evaluate(
        () => (window as unknown as { __qsaViolations: unknown[] }).__qsaViolations,
      );
      expect(violations).toEqual([]);
      expect(extracted.atoms.some((a) => a.selector === '#svg-btn')).toBe(true);
      expect(extracted.stats.extractTimeMs).toBeLessThan(1500);

      await page.setContent(`<!doctype html>
        <style>
          body { margin: 0; padding: 16px; font-family: system-ui, sans-serif; }
          button { display: inline-flex; align-items: center; height: 32px; padding: 0 12px; margin-right: 12px; }
          .tbl-wrap { width: 400px; height: 200px; overflow: auto; margin-top: 16px; }
          table { width: 640px; border-collapse: collapse; }
          th, td { padding: 4px 8px; }
          th:first-child, td:first-child { position: sticky; left: 0; background: #fff; }
        </style>
        <button id="svg-text-stars">Rate <svg width="48" height="16"><text y="12">★★★</text></svg></button>
        <button id="ws-padded-stars"></button>
        <button id="plain-rate">Rate</button>
        <div class="tbl-wrap"><table id="empty-bodies-tbl"></table></div>
        <script>
          document.getElementById('ws-padded-stars').textContent = 'Rate' + ' '.repeat(257) + '★★★';
          const tbl = document.getElementById('empty-bodies-tbl');
          const frag = document.createDocumentFragment();
          for (let i = 0; i < 5000; i++) frag.appendChild(document.createElement('tbody'));
          const dataBody = document.createElement('tbody');
          dataBody.innerHTML = '<tr><td>A</td><td>B</td></tr><tr><td>C</td><td>D</td></tr>';
          frag.appendChild(dataBody);
          tbl.appendChild(frag);
          window.__tbodyRowsReads = 0;
          const desc = Object.getOwnPropertyDescriptor(HTMLTableSectionElement.prototype, 'rows');
          Object.defineProperty(HTMLTableSectionElement.prototype, 'rows', {
            configurable: true,
            get() { window.__tbodyRowsReads++; return desc.get.call(this); },
          });
        </script>
      `);
      const edgeExtracted = await page.evaluate(extractVisualAtomsInBrowser, { maxRowsPerTable: 20 });
      const rowsReads = await page.evaluate(
        () => (window as unknown as { __tbodyRowsReads: number }).__tbodyRowsReads,
      );
      const svgStars = edgeExtracted.atoms.find((a) => a.selector === '#svg-text-stars');
      const wsStars = edgeExtracted.atoms.find((a) => a.selector === '#ws-padded-stars');
      const plainRate = edgeExtracted.atoms.find((a) => a.selector === '#plain-rate');
      expect(svgStars).toBeDefined();
      expect(wsStars).toBeDefined();
      expect(plainRate).toBeDefined();
      expect(svgStars!.isRatingBadge).toBe(true);
      expect(wsStars!.isRatingBadge).toBe(true);
      expect(plainRate!.isRatingBadge).not.toBe(true);
      expect(rowsReads).toBeLessThanOrEqual(40);
    } finally {
      await br.close();
    }
  }, 30_000);
});
