import { readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { scanUrls, VIEWPORT_PRESETS } from '../../../src/adapters/web/browser.js';
import { createPixelImage, encodePng } from '../../../src/core/png-codec.js';

describe('browser integration: layout integrity, protrusion & Wave 1-3 E2E', () => {
  it('detects layout integrity & optical rules end-to-end in Chromium (block-gap-collapsed, unexpected wrap, page overflow, stretched image, focus-ring-clipped, low contrast, and English report)', async () => {
    const pngSquare = `data:image/png;base64,${encodePng(createPixelImage(120, 120, [37, 99, 235, 255])).toString('base64')}`;
    const p0p3Html = `<!doctype html><html lang="en"><head><meta charset="utf-8" /><title>Layout Integrity Integration Fixture</title><style>
      * { box-sizing: border-box; }
      body { margin: 0; padding: 24px 40px; font-family: Arial, sans-serif; background: #f1f5f9; color: #0f172a; }
      .top-block { background: #fff; border: 1px solid #cbd5e1; border-radius: 10px; padding: 14px 20px; width: 900px; height: 64px; display: flex; align-items: center; justify-content: space-between; margin-bottom: 0; }
      .below-block { background: #fff; border: 1px solid #cbd5e1; border-radius: 10px; padding: 18px 20px; width: 900px; margin-bottom: 24px; }
      .row { display: flex; align-items: center; gap: 16px; margin-top: 12px; }
      .wrap-btn { width: 66px; height: 42px; padding: 4px 8px; background: #2563eb; color: #fff; border: none; border-radius: 8px; font-size: 13px; line-height: 1.2; }
      .low-contrast-pill { display: inline-flex; align-items: center; justify-content: center; height: 32px; padding: 0 14px; border-radius: 999px; background: #f1f5f9; color: #bcc6d4; font-size: 13px; }
      .clip-wrap { display: inline-flex; overflow: hidden; padding: 0; border-radius: 6px; }
      .clip-btn { height: 34px; padding: 0 14px; border: 1px solid #cbd5e1; background: #fff; color: #0f172a; }
      .stretched-img { width: 180px; height: 60px; display: block; }
      .overflow-bar { width: 1420px; height: 24px; background: #e2e8f0; margin-top: 16px; }
    </style></head><body><main>
      <section class="top-block" data-slot="card"><h2>Top Header Block</h2><button type="button" class="clip-btn">Action</button></section>
      <section class="below-block" data-slot="card"><h3>Main Content Block</h3><div class="row">
        <button type="button" class="wrap-btn">Save Profile</button>
        <span class="low-contrast-pill">Low Contrast</span>
        <div class="clip-wrap"><button type="button" class="clip-btn">Clipped Focus</button></div>
        <img class="stretched-img" src="${pngSquare}" alt="Stretched Avatar" />
      </div></section>
      <div class="overflow-bar">Overflow Banner</div>
    </main></body></html>`;

    const p0p3Server = createServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(p0p3Html);
    });
    await new Promise<void>((r) => p0p3Server.listen(0, '127.0.0.1', () => r()));
    const addr = p0p3Server.address();
    if (!addr || typeof addr === 'string') throw new Error('failed to bind layout-integrity server');
    const url = `http://127.0.0.1:${addr.port}/`;
    const tmpOut = await mkdtemp(resolve(tmpdir(), 'caliper-p0p3-en-'));

    try {
      const { results, reportHtmlPath } = await scanUrls({
        urls: [url],
        viewports: [VIEWPORT_PRESETS['13inch']],
        outDir: tmpOut,
        lang: 'en',
        captureScreenshots: 'never',
        checkPillOptical: true,
        waitForReady: (page) => page.waitForLoadState('load'),
      });

      const findings = results[0].analysis.findings;
      const rules = new Set(findings.map((f) => f.rule));
      expect(rules.has('block-gap-collapsed')).toBe(true);
      expect(rules.has('control-unexpected-wrap')).toBe(true);
      expect(rules.has('horizontal-page-overflow')).toBe(true);
      expect(rules.has('image-aspect-distortion')).toBe(true);
      expect(rules.has('focus-ring-clipped')).toBe(true);
      expect(rules.has('low-contrast-text')).toBe(true);

      for (const f of findings) {
        expect(/[\u4e00-\u9fff]/.test(f.message)).toBe(false);
      }
      expect(reportHtmlPath).toBeDefined();
      const html = readFileSync(reportHtmlPath!, 'utf8');
      expect(html).toContain('<html lang="en">');
      expect(html).toContain('Cross-Platform Pixel-Rail');
      expect(html).not.toContain('扫描视图数');
    } finally {
      await new Promise<void>((r) => p0p3Server.close(() => r()));
      await rm(tmpOut, { recursive: true, force: true });
    }
  }, 30_000);

  it('catches text protruding outside cards/cells, table rows spilling out of cards, and silent hard-clipping while exempting valid ellipsis & scrollable table wrappers', async () => {
    const overflowHtml = `<!doctype html><html lang="en"><head><meta charset="utf-8" /><title>Container Text & Row Overflow Fixture</title><style>
      * { box-sizing: border-box; }
      body { margin: 0; padding: 24px 40px; font-family: Arial, sans-serif; background: #f8fafc; color: #0f172a; }
      .card { background: #fff; border: 1px solid #cbd5e1; border-radius: 10px; padding: 16px; width: 320px; margin-bottom: 20px; }
      .protruding-text { white-space: nowrap; font-size: 14px; margin: 0; }
      .silent-clip-box { width: 120px; overflow: hidden; white-space: nowrap; font-size: 14px; }
      .valid-ellipsis-box { width: 120px; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; font-size: 14px; }
      .valid-clamp-box { width: 180px; overflow: hidden; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; font-size: 13px; line-height: 1.4; }
      table.wide-spill { width: 460px; border-collapse: collapse; }
      table.wide-spill td, table.wide-spill th { border: 1px solid #e2e8f0; padding: 6px 10px; white-space: nowrap; }
      .scroll-wrap { overflow-x: auto; width: 100%; }
    </style></head><body><main>
      <section class="card" id="text-spill-card" data-slot="card"><p id="spill-p" class="protruding-text">https://example.com/very-long-unbroken-token-that-protrudes-outside-card-right-edge</p></section>
      <section class="card" id="table-spill-card" data-slot="card"><table id="spill-table" class="wide-spill"><thead><tr><th>Order ID</th><th>Customer</th><th>Billing Address</th></tr></thead><tbody><tr><td>ORD-9001</td><td>Alice Johnson</td><td>1234 Market Street Suite 900 San Francisco</td></tr></tbody></table></section>
      <section class="card" id="clip-card" data-slot="card">
        <div id="bad-silent-clip" class="silent-clip-box">This text is silently clipped without any ellipsis indicator</div>
        <div id="ok-ellipsis" class="valid-ellipsis-box">This text properly truncates with CSS text-overflow ellipsis</div>
        <div id="ok-line-clamp" class="valid-clamp-box">This multi-line paragraph uses standard webkit-line-clamp to truncate cleanly after two lines without triggering silent clip errors.</div>
      </section>
      <section class="card" id="safe-scroll-card" data-slot="card"><div class="scroll-wrap"><table id="safe-scroll-table" class="wide-spill"><thead><tr><th>ID</th><th>Description</th><th>Extra Column</th></tr></thead><tbody><tr><td>1</td><td>Intentionally horizontally scrollable table</td><td>OK</td></tr></tbody></table></div></section>
    </main></body></html>`;

    const ovServer = createServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(overflowHtml);
    });
    await new Promise<void>((r) => ovServer.listen(0, '127.0.0.1', () => r()));
    const addr = ovServer.address();
    if (!addr || typeof addr === 'string') throw new Error('failed to bind overflow server');
    const url = `http://127.0.0.1:${addr.port}/`;

    try {
      const { results } = await scanUrls({
        urls: [url],
        viewports: [VIEWPORT_PRESETS['13inch']],
        captureScreenshots: 'never',
        checkPillOptical: false,
        waitForReady: (page) => page.waitForLoadState('load'),
      });

      const overflows = results[0].analysis.findings.filter((f) => f.rule === 'content-clipped-or-overflow');
      expect(overflows.some((f) => f.subject.selector === '#spill-p' && f.anchor.selector === '#text-spill-card')).toBe(true);
      expect(overflows.some((f) => f.anchor.selector === '#table-spill-card')).toBe(true);
      expect(overflows.some((f) => f.subject.selector === '#bad-silent-clip')).toBe(true);
      expect(overflows.some((f) => f.subject.selector === '#ok-ellipsis')).toBe(false);
      expect(overflows.some((f) => f.subject.selector === '#ok-line-clamp')).toBe(false);
      expect(overflows.some((f) => f.anchor.selector === '#safe-scroll-card')).toBe(false);
    } finally {
      await new Promise<void>((r) => ovServer.close(() => r()));
    }
  }, 30_000);

  it('Wave 1-3 Chromium E2E: MutationObserver watermark shield, RangePicker shell climb, sticky/measure-row table, combobox/dialog placeholder, flush card header, tablist h2, inline aside submenu & fixed status toast', async () => {
    const waveHtml = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8" /><title>Wave 1-3 Comprehensive E2E Fixture</title><style>
      * { box-sizing: border-box; font-family: -apple-system, BlinkMacSystemFont, sans-serif; }
      body { margin: 0; background: #f5f7fa; color: #1f2937; display: flex; min-height: 100vh; }
      aside { width: 200px; background: #ffffff; border-right: 1px solid #e5e7eb; padding: 12px 0; flex-shrink: 0; }
      aside ul[role="menu"] { list-style: none; margin: 0; padding: 8px 4px 8px 14px; background: #ffffff; }
      aside ul[role="menu"] li { height: 32px; line-height: 32px; padding: 0 8px; font-size: 13px; color: #1f2937; cursor: pointer; }
      main { flex: 1; padding: 20px; display: flex; flex-direction: column; gap: 16px; min-width: 0; }
      .topbar { display: flex; align-items: center; justify-content: space-between; height: 48px; }
      .topbar h2 { margin: 0; font-size: 18px; line-height: 26px; }
      [role="tablist"] { display: flex; gap: 16px; border-bottom: 1px solid #e5e7eb; padding-bottom: 8px; }
      [role="tab"] { font-size: 14px; color: #374151; padding: 4px 8px; }
      .card { background: #ffffff; border: 1px solid #e5e7eb; border-radius: 8px; padding-bottom: 16px; }
      .card-flush-head { background: #f3f4f6; border-bottom: 1px solid #e5e7eb; padding: 14px 16px; font-size: 14px; font-weight: 600; border-radius: 7px 7px 0 0; }
      .card-body { padding: 16px 16px 0; display: flex; flex-direction: column; gap: 12px; }
      .filter-row { display: flex; align-items: center; gap: 12px; }
      .range-shell { display: inline-flex; align-items: center; gap: 4px; height: 32px; width: 220px; border: 1px solid #d1d5db; border-radius: 6px; background: #ffffff; padding: 0 8px; }
      .range-shell input { border: none; background: transparent; outline: none; height: 22px; width: 84px; font-size: 13px; color: #111827; }
      .combo-shell { position: relative; display: inline-flex; align-items: center; height: 32px; width: 160px; border: 1px solid #d1d5db; border-radius: 6px; background: #ffffff; padding: 0 28px 0 12px; }
      .combo-shell input[role="combobox"] { border: none; background: transparent; outline: none; height: 22px; width: 100%; font-size: 13px; }
      .combo-placeholder { position: absolute; left: 12px; color: rgba(0, 0, 0, 0.25); font-size: 13px; pointer-events: none; }
      .combo-dropdown { display: none; position: fixed; width: 160px; background: #ffffff; border: 1px solid #d1d5db; border-radius: 6px; padding: 4px; box-shadow: 0 4px 12px rgba(0,0,0,0.1); z-index: 50; }
      .combo-dropdown.open { display: block; }
      .combo-dropdown [role="option"] { height: 28px; line-height: 28px; padding: 0 8px; font-size: 13px; }
      .picker-btn { display: inline-flex; align-items: center; justify-content: center; width: 160px; height: 32px; border: 1px solid #d1d5db; border-radius: 6px; background: #ffffff; padding: 0 10px; font-size: 13px; }
      .picker-btn > .picker-txt { flex: 1 1 auto; text-align: start; color: rgba(0, 0, 0, 0.25); }
      .picker-btn > .picker-arrow { width: 12px; height: 12px; color: #9ca3af; }
      .danger-link-tp11 { border: none; background: transparent; color: #ff7875; height: 32px; padding: 0 8px; font-size: 13px; cursor: pointer; }
      .tbl-scroll { width: 520px; overflow-x: auto; border: 1px solid #e5e7eb; border-radius: 6px; background: #ffffff; }
      table.data-tbl { width: 760px; border-collapse: separate; border-spacing: 0; table-layout: fixed; }
      table.data-tbl th, table.data-tbl td { padding: 8px 12px; text-align: left; font-size: 13px; border-bottom: 1px solid #f1f5f9; white-space: nowrap; overflow: hidden; }
      table.data-tbl tr.measure-row td { height: 0; padding: 0 8px; border: none; font-size: 0; line-height: 0; }
      table.data-tbl th.sticky-r, table.data-tbl td.sticky-r { position: sticky; right: 0; background: #ffffff; z-index: 2; }
      table.data-tbl td.has-decor-shadow { position: relative; }
      table.data-tbl td.has-decor-shadow::after { content: ""; position: absolute; top: 0; bottom: 0; left: 100%; width: 30px; pointer-events: none; box-shadow: inset 10px 0 8px -8px rgba(0, 0, 0, 0.12); }
      .tbl-pill { display: inline-block; padding: 2px 8px; border-radius: 999px; background: #e0f2fe; color: #0369a1; font-size: 12px; }
      .tbl-act-btn { height: 24px; padding: 0 8px; border: 1px solid #d1d5db; border-radius: 4px; background: #ffffff; font-size: 12px; color: #111827; }
      .toast-bubble { position: fixed; top: 24px; left: 420px; width: 220px; height: 36px; z-index: 90; background: #ffffff; border: 1px solid #e5e7eb; border-radius: 6px; padding: 0 12px; display: flex; align-items: center; font-size: 13px; color: #111827; }
      .wm-overlay { position: fixed; inset: 0; pointer-events: none; z-index: 999; background-color: transparent; background-repeat: repeat; background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='120' height='80'%3E%3Ctext x='10' y='45' fill='rgba(0,0,0,0.08)' font-size='14' transform='rotate(-22 60 40)'%3ECONFIDENTIAL%3C/text%3E%3C/svg%3E"); }
    </style></head><body>
      <div id="wm-shield-target" class="wm-overlay"></div>
      <div id="transient-toast" class="toast-bubble" role="status" aria-live="polite"><button type="button" style="height:24px;border:1px solid #cbd5e1;background:#fff;border-radius:4px;">撤销</button></div>
      <aside><ul id="inline-submenu" role="menu"><li role="menuitem">广告位管理</li><li role="menuitem">底价策略</li></ul></aside>
      <main>
        <div class="topbar"><h2 id="page-h2">广告报表中心</h2></div>
        <div role="tablist" aria-label="报表维度"><div role="tab" aria-selected="true">综合概览</div><div role="tab" aria-selected="false">渠道明细</div></div>
        <section class="card" id="flush-header-card" data-slot="card">
          <div class="card-flush-head">筛选条件</div>
          <div class="card-body">
            <div class="filter-row">
              <div id="range-picker" class="range-shell"><input type="text" value="2026-11-01" aria-label="开始日期" /><span>-</span><input type="text" value="2026-11-30" aria-label="结束日期" /></div>
              <div id="combo-wrap" class="combo-shell"><span class="combo-placeholder">请选择状态</span><input id="combo-input" role="combobox" aria-expanded="false" aria-controls="combo-list" readonly /></div>
              <button id="dialog-picker" type="button" class="picker-btn" aria-haspopup="dialog"><span class="picker-txt">请选择开发者</span><span class="picker-arrow">▾</span></button>
              <button id="tp11-delete" type="button" class="danger-link-tp11">删除</button>
            </div>
            <div class="tbl-scroll"><table id="sticky-tbl" class="data-tbl">
              <thead><tr><th style="width:120px;">汇总</th><th style="width:120px;">预算策略</th><th style="width:200px;">渠道</th><th style="width:200px;">状态</th><th class="sticky-r" style="width:120px;">操作</th></tr></thead>
              <tbody>
                <tr class="measure-row" aria-hidden="true"><td></td><td></td><td></td><td></td><td></td></tr>
                <tr><td id="td-summary-shadow" class="has-decor-shadow">合计</td><td id="td-tp5-clip">下载类预算开启，频控策略已生效</td><td>穿山甲</td><td><span class="tbl-pill">运行中</span></td><td class="sticky-r"><button type="button" class="tbl-act-btn">编辑</button></td></tr>
              </tbody>
            </table></div>
          </div>
        </section>
      </main>
      <div id="combo-list" class="combo-dropdown" role="listbox"><div role="option">启用中</div><div role="option">已暂停</div></div>
      <script>
        window.__wmMutationCount = 0;
        const wm = document.getElementById('wm-shield-target');
        new MutationObserver(() => { window.__wmMutationCount++; wm.style.opacity = '1'; wm.style.visibility = 'visible'; })
          .observe(wm, { attributes: true, childList: true, subtree: true });
        const comboWrap = document.getElementById('combo-wrap'), comboInput = document.getElementById('combo-input'), comboList = document.getElementById('combo-list');
        comboInput.addEventListener('click', () => {
          const open = !comboList.classList.contains('open');
          comboList.classList.toggle('open', open);
          comboInput.setAttribute('aria-expanded', String(open));
          if (open) { const r = comboWrap.getBoundingClientRect(); comboList.style.left = r.left + 'px'; comboList.style.top = (r.bottom + 4) + 'px'; }
        });
        document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { comboList.classList.remove('open'); comboInput.setAttribute('aria-expanded', 'false'); } });
      </script>
    </body></html>`;

    const waveServer = createServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(waveHtml);
    });
    await new Promise<void>((r) => waveServer.listen(0, '127.0.0.1', () => r()));
    const addr = waveServer.address();
    if (!addr || typeof addr === 'string') throw new Error('failed to bind wave server');
    const url = `http://127.0.0.1:${addr.port}/`;

    let wmMutationsAfterScan = -1;
    let wmVisibleAfterScan = false;
    try {
      const { results } = await scanUrls({
        urls: [url],
        viewports: [VIEWPORT_PRESETS['13inch']],
        captureScreenshots: 'never',
        checkPillOptical: true,
        isolateWatermarks: true,
        exploreLayers: true,
        maxLayersPerPage: 4,
        waitForReady: (page) => page.waitForLoadState('load'),
        beforeScan: async (page) => { await page.waitForSelector('#wm-shield-target'); },
      });

      const base = results.find((r) => r.layer?.kind === 'base');
      expect(base).toBeDefined();
      const baseFindings = base!.analysis.findings;

      expect(baseFindings.filter((f) => f.rule === 'row-height-inconsistent')).toHaveLength(0);
      expect(baseFindings.filter((f) => f.rule === 'sibling-gap-inconsistent')).toHaveLength(0);
      expect(baseFindings.filter((f) => f.rule === 'table-header-cell-misalign')).toHaveLength(0);
      expect(baseFindings.some((f) => f.rule === 'low-contrast-text' && (f.subject.selector === '#combo-wrap' || f.subject.selector === '#dialog-picker'))).toBe(false);
      expect(baseFindings.some((f) => f.rule === 'pill-text-horizontal-asymmetry' && f.subject.selector === '#dialog-picker')).toBe(false);
      expect(baseFindings.some((f) => f.rule === 'low-contrast-text' && f.subject.selector === '#tp11-delete')).toBe(true);
      expect(baseFindings.filter((f) => f.rule === 'element-overlap')).toHaveLength(0);
      expect(baseFindings.filter((f) => f.rule === 'card-padding-vertical-asymmetry' && f.subject.selector === '#flush-header-card')).toHaveLength(0);
      expect(baseFindings.some((f) => f.rule === 'content-clipped-or-overflow' && f.subject.selector === '#td-summary-shadow')).toBe(false);
      expect(baseFindings.some((f) => f.rule === 'content-clipped-or-overflow' && f.subject.selector === '#td-tp5-clip')).toBe(true);
      expect(baseFindings.filter((f) => f.rule === 'heading-proximity-violation')).toHaveLength(0);

      const dropdownLayer = results.find((r) => r.layer?.kind === 'dropdown');
      expect(dropdownLayer).toBeDefined();
      expect(dropdownLayer!.analysis.findings.filter((f) => f.rule === 'popover-anchor-misalign')).toHaveLength(0);

      const submenuLayer = results.find((r) => r.layer?.kind === 'menu');
      expect(submenuLayer).toBeDefined();
      expect(submenuLayer!.analysis.findings.filter((f) => f.rule === 'surface-boundary-invisible')).toHaveLength(0);
      expect(submenuLayer!.analysis.findings.filter((f) => f.rule === 'card-padding-asymmetry').length).toBeGreaterThanOrEqual(1);

      const { chromium } = await import('playwright');
      const { analyzeOpenPage } = await import('../../../src/adapters/web/browser.js');
      const br = await chromium.launch({ headless: true });
      try {
        const page = await br.newPage({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2 });
        await page.goto(url, { waitUntil: 'domcontentloaded' });
        await analyzeOpenPage(page, VIEWPORT_PRESETS['13inch'], { checkPillOptical: true, isolateWatermarks: true });
        const state = await page.evaluate(() => {
          const el = document.getElementById('wm-shield-target')!;
          const cs = window.getComputedStyle(el);
          return {
            mutations: (window as unknown as { __wmMutationCount: number }).__wmMutationCount,
            shieldPresent: document.querySelectorAll('style[data-lrp-wm-shield="1"]').length,
            visible: cs.visibility === 'visible' && Number.parseFloat(cs.opacity) >= 0.99,
          };
        });
        wmMutationsAfterScan = state.mutations;
        wmVisibleAfterScan = state.visible && state.shieldPresent === 0;
      } finally {
        await br.close();
      }
      expect(wmMutationsAfterScan).toBe(0);
      expect(wmVisibleAfterScan).toBe(true);
    } finally {
      await new Promise<void>((r) => waveServer.close(() => r()));
    }
  }, 45_000);
});
