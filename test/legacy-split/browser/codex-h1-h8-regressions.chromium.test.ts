import { createServer } from 'node:http';
import { describe, expect, it } from 'vitest';
import { scanUrls, VIEWPORT_PRESETS } from '../../../src/adapters/web/browser.js';

describe('browser integration: Codex review H1-H8 & M11 regressions', () => {
  it('Codex review regressions (H1-H8, M11): sticky top header, split-header 41px shift, fixed role=alert banner, >5000-node ShadowRoot shield, legitimate canvas/svg overlay, AntD watermark count, multi-span placeholder, standalone single-rounded card, and toolbar/3-level wide Select', async () => {
    const html = `<!doctype html>
<html lang="zh">
<head>
<meta charset="utf-8" />
<style data-lrp-wm-shield="1" id="preexisting-page-shield">
  .keep-me { outline: 0; }
</style>
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { font-family: system-ui, sans-serif; background: #f8fafc; color: #111827; padding: 20px; }
  #decor-canvas { position: fixed; inset: 0; width: 100vw; height: 100vh; pointer-events: none; z-index: 25; background: transparent; }
  #decor-svg { position: fixed; inset: 0; width: 100vw; height: 100vh; pointer-events: none; z-index: 24; background: transparent; }
  .vsticky-wrap { width: 420px; overflow-x: auto; border: 1px solid #e5e7eb; background: #fff; margin-bottom: 16px; }
  table.vsticky { width: 640px; border-collapse: collapse; table-layout: fixed; }
  table.vsticky th { position: sticky; top: 0; background: #f1f5f9; padding: 8px; text-align: left; }
  table.vsticky td { padding: 8px; }
  .split-tbl-wrap { width: 420px; overflow-x: auto; border: 1px solid #e5e7eb; background: #fff; margin-bottom: 16px; }
  table.split-head, table.split-body { width: 560px; border-collapse: collapse; table-layout: fixed; }
  table.split-head th, table.split-body td { padding: 6px 4px; text-align: left; font-size: 12px; }
  .fixed-form-alert {
    position: fixed; bottom: 16px; left: 24px; width: 380px; height: 48px; z-index: 80;
    background: #fef2f2; border: 1px solid #fecaca; border-radius: 6px; padding: 0 12px;
    display: flex; align-items: center; justify-content: space-between;
  }
  .combo-h8 {
    display: inline-flex; align-items: center; gap: 6px; width: 220px; height: 32px;
    border: 1px solid #d1d5db; border-radius: 6px; background: #fff; padding: 0 10px; font-size: 13px;
  }
  .combo-h8 input { border: none; background: transparent; outline: none; width: 2px; height: 20px; }
  .muted-txt { color: rgba(0, 0, 0, 0.25); }
  .normal-txt { color: #111827; }
  .m11-top { width: 360px; height: 64px; background: #fff; border: 1px solid #d1d5db; border-radius: 8px 8px 0 0; padding: 12px; }
  .m11-bot { width: 360px; height: 64px; background: #fff; border: 1px solid #d1d5db; border-radius: 8px; padding: 12px; }
  .toolbar-h1 {
    display: flex; align-items: center; gap: 12px; width: 420px; height: 40px;
    background: #fff; border: 1px solid #e5e7eb; border-radius: 6px; padding: 0 12px; margin: 16px 0;
  }
  .toolbar-combo { display: inline-flex; align-items: center; width: 120px; height: 26px; cursor: pointer; font-size: 13px; }
  .toolbar-btn { width: 80px; height: 28px; border: 1px solid #d1d5db; background: #fff; border-radius: 4px; }
  .antd-select-wide {
    position: relative; display: inline-flex; align-items: center; width: 620px; height: 32px;
    border: 1px solid #d9d9d9; border-radius: 6px; background: #ffffff; margin-bottom: 16px;
  }
  .antd-select-selector { display: flex; align-items: center; width: 100%; height: 100%; padding: 0 29px 0 11px; }
  .antd-select-search { display: flex; flex: 1; height: 100%; align-items: center; }
  .antd-select-search input { border: none; background: transparent; outline: none; width: 100%; height: 24px; font-size: 13px; }
  .popup-dd { display: none; position: fixed; background: #fff; border: 1px solid #d1d5db; border-radius: 6px; padding: 4px; z-index: 60; }
  .popup-dd.open { display: block; }
  .popup-dd [role="option"] { height: 28px; line-height: 28px; padding: 0 8px; font-size: 13px; }
</style>
</head>
<body>
  <canvas id="decor-canvas" width="1280" height="800"></canvas>
  <svg id="decor-svg" viewBox="0 0 1280 800"><line x1="0" y1="400" x2="1280" y2="400" stroke="rgba(0,0,0,0.06)" /></svg>
  <div class="vsticky-wrap">
    <table id="vsticky-tbl" class="vsticky">
      <thead><tr><th style="width:160px;">名称</th><th style="width:240px;">操作</th><th style="width:240px;">备注</th></tr></thead>
      <tbody><tr><td><button id="vsticky-cell-btn" type="button" style="height:26px;padding:0 8px;">查看详情</button></td><td>正常</td><td>说明</td></tr></tbody>
    </table>
  </div>
  <div class="split-tbl-wrap">
    <table id="split-head-tbl" class="split-head"><thead><tr><th style="width:50px;">ID</th><th style="width:50px;">状态</th><th style="width:460px;">描述</th></tr></thead></table>
    <table id="split-body-tbl" class="split-body"><tbody><tr><td style="width:91px;">1</td><td style="width:50px;">有效</td><td style="width:419px;">正文内容</td></tr></tbody></table>
  </div>
  <form id="err-form">
    <div id="persistent-form-alert" class="fixed-form-alert" role="alert">
      <span>请修正以下必填项</span>
      <button id="alert-fix-btn" type="button" style="height:26px;padding:0 8px;">定位错误</button>
    </div>
  </form>
  <div style="display:flex;gap:12px;margin-bottom:16px;">
    <div id="combo-h8-placeholder" class="combo-h8">
      <span aria-hidden="true">🔍</span><span>▾</span><span class="muted-txt">请选择应用分类</span>
      <input role="combobox" aria-label="应用分类" readonly />
    </div>
    <div id="combo-h8-filled-suffix" class="combo-h8">
      <span class="normal-txt">100</span><span class="muted-txt">元/天</span>
      <input role="combobox" aria-label="日预算" readonly />
    </div>
  </div>
  <div style="margin-bottom:16px;">
    <div id="m11-card-top" class="m11-top"><p>顶部单侧圆角卡</p></div>
    <div id="m11-card-bot" class="m11-bot"><p>独立圆角卡贴死</p></div>
  </div>
  <div id="toolbar-h1" class="toolbar-h1">
    <div id="toolbar-combo" class="toolbar-combo" role="combobox" aria-expanded="false" aria-controls="toolbar-dd" tabindex="0">按状态筛选</div>
    <button type="button" class="toolbar-btn">导出</button>
  </div>
  <div id="toolbar-dd" class="popup-dd" role="listbox" style="width:120px;"><div role="option">全部</div><div role="option">启用</div></div>
  <div id="antd-wide-select" class="antd-select-wide">
    <div class="antd-select-selector"><span class="antd-select-search">
      <input id="antd-wide-input" role="combobox" aria-label="所属开发者" aria-expanded="false" aria-controls="antd-wide-dd" readonly />
    </span></div>
  </div>
  <div id="antd-wide-dd" class="popup-dd" role="listbox" style="width:620px;"><div role="option">开发者 A</div><div role="option">开发者 B</div></div>
  <script>
    const bindPopup = (triggerEl, anchorEl, ddEl) => {
      triggerEl.addEventListener('click', () => {
        const open = !ddEl.classList.contains('open');
        ddEl.classList.toggle('open', open);
        triggerEl.setAttribute('aria-expanded', String(open));
        if (open) { const r = anchorEl.getBoundingClientRect(); ddEl.style.left = r.left + 'px'; ddEl.style.top = (r.bottom + 4) + 'px'; }
      });
    };
    bindPopup(document.getElementById('toolbar-combo'), document.getElementById('toolbar-combo'), document.getElementById('toolbar-dd'));
    bindPopup(document.getElementById('antd-wide-input'), document.getElementById('antd-wide-select'), document.getElementById('antd-wide-dd'));
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') document.querySelectorAll('.popup-dd').forEach((d) => d.classList.remove('open'));
    });
  </script>
</body>
</html>`;

    const srv = createServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(html);
    });
    await new Promise<void>((r) => srv.listen(0, '127.0.0.1', () => r()));
    const addr = srv.address();
    if (!addr || typeof addr === 'string') throw new Error('failed to bind codex review server');
    const url = `http://127.0.0.1:${addr.port}/`;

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
      });

      const base = results.find((r) => r.layer?.kind === 'base');
      expect(base).toBeDefined();
      expect(base!.analysis.perf.watermarksIsolated).toBe(0);
      expect(base!.analysis.decisions.some((d) => d.selector === '#vsticky-cell-btn')).toBe(true);
      expect(base!.analysis.findings.some((f) => f.rule === 'table-header-cell-misalign' && Math.abs(f.deltaPx) >= 35)).toBe(true);
      expect(base!.analysis.decisions.some((d) => d.selector === '#alert-fix-btn')).toBe(true);
      expect(base!.analysis.findings.some((f) => f.rule === 'block-gap-collapsed' && f.subject.selector === '#m11-card-bot')).toBe(true);

      const dropdownLayers = results.filter((r) => r.layer?.kind === 'dropdown');
      expect(dropdownLayers.length).toBeGreaterThanOrEqual(2);
      const toolbarLayer = dropdownLayers.find((dl) => dl.layer?.anchor?.triggerSelector === '#toolbar-combo');
      const wideSelectLayer = dropdownLayers.find((dl) => dl.layer?.anchor?.triggerSelector === '#antd-wide-input');
      expect(toolbarLayer).toBeDefined();
      expect(wideSelectLayer).toBeDefined();
      expect(toolbarLayer!.layer!.anchor!.triggerRect!.width).toBeLessThanOrEqual(125);
      expect(wideSelectLayer!.layer!.anchor!.triggerRect!.width).toBeGreaterThanOrEqual(615);
      for (const dl of dropdownLayers) {
        expect(dl.analysis.findings.filter((f) => f.rule === 'popover-anchor-misalign')).toHaveLength(0);
      }

      const { chromium } = await import('playwright');
      const { analyzeOpenPage } = await import('../../../src/adapters/web/browser.js');
      const { extractVisualAtomsInBrowser } = await import('../../../src/adapters/web/programs/extractVisualAtomsInBrowser.js');
      const br = await chromium.launch({ headless: true });
      try {
        const page = await br.newPage({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2 });
        await page.goto(url, { waitUntil: 'domcontentloaded' });

        const extracted = await page.evaluate(extractVisualAtomsInBrowser, {});
        const h8PlaceholderAtom = extracted.atoms.find((a) => a.selector === '#combo-h8-placeholder');
        const h8FilledSuffixAtom = extracted.atoms.find((a) => a.selector === '#combo-h8-filled-suffix');
        expect(h8PlaceholderAtom).toBeDefined();
        expect(h8FilledSuffixAtom).toBeDefined();
        expect(h8PlaceholderAtom!.isPlaceholder).toBe(true);
        expect(h8FilledSuffixAtom!.isPlaceholder).toBeFalsy();

        await page.evaluate(() => {
          const frag = document.createDocumentFragment();
          for (let i = 0; i < 5200; i++) {
            const d = document.createElement('div');
            d.style.display = 'none';
            frag.appendChild(d);
          }
          document.body.appendChild(frag);

          const host = document.createElement('div');
          host.id = 'deep-shadow-wm-host';
          const shadow = host.attachShadow({ mode: 'open' });
          const shadowWm = document.createElement('div');
          shadowWm.style.cssText =
            'position:fixed;inset:0;pointer-events:none;z-index:99;background-color:transparent;background-repeat:repeat;background-image:url("data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==");';
          shadow.appendChild(shadowWm);
          document.body.appendChild(host);

          const antdWrap = document.createElement('div');
          antdWrap.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:9;overflow:hidden;';
          const antdWm = document.createElement('div');
          antdWm.setAttribute(
            'style',
            'z-index:9;position:absolute;left:0px;top:0px;width:100%;height:100%;pointer-events:none;background-repeat:repeat;background-image:url("data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==");visibility:visible !important;',
          );
          antdWrap.appendChild(antdWm);
          document.body.appendChild(antdWrap);
        });

        const openRes = await analyzeOpenPage(page, VIEWPORT_PRESETS['13inch'], {
          checkPillOptical: true,
          isolateWatermarks: true,
        });
        expect(openRes.analysis.perf.watermarksIsolated).toBeGreaterThanOrEqual(2);

        const afterState = await page.evaluate(() => {
          const preexisting = document.getElementById('preexisting-page-shield');
          const host = document.getElementById('deep-shadow-wm-host')!;
          const leakedShadowStyles = host.shadowRoot!.querySelectorAll('style[data-lrp-wm-shield]').length;
          const leakedDocStyles = Array.from(document.querySelectorAll('style[data-lrp-wm-shield]'))
            .filter((s) => s.id !== 'preexisting-page-shield').length;
          const registryKeys = Object.keys(
            (window as unknown as { __lrpWmShields?: Record<string, unknown> }).__lrpWmShields ?? {},
          ).length;
          return { preexistingIntact: preexisting !== null, leakedShadowStyles, leakedDocStyles, registryKeys };
        });
        expect(afterState.preexistingIntact).toBe(true);
        expect(afterState.leakedShadowStyles).toBe(0);
        expect(afterState.leakedDocStyles).toBe(0);
        expect(afterState.registryKeys).toBe(0);

        const r2Url = `data:text/html;charset=utf-8,${encodeURIComponent(`<!doctype html><html><body style="margin:0;padding:40px;font-family:sans-serif;background:#fff;">
          <svg id="rot-svg-decor" style="position:fixed;inset:0;width:100%;height:100%;pointer-events:none;z-index:20;background:transparent;" viewBox="0 0 1280 800">
            ${Array.from({ length: 16 }, (_, i) => `<g style="opacity:0.2;transform:rotate(-20deg);pointer-events:none;"><rect x="${(i % 4) * 300}" y="${Math.floor(i / 4) * 180}" width="40" height="40" fill="#cbd5e1"/></g>`).join('')}
          </svg>
          <div id="fixed-status-with-summary" role="status" aria-live="polite" style="position:fixed;top:16px;right:16px;width:280px;height:56px;background:#fef2f2;border:1px solid #fecaca;display:flex;align-items:center;padding:0 12px;">
            <span data-error-summary="true" style="color:#991b1b;font-size:13px;">Validation summary: 2 errors</span>
            <button id="summary-fix-btn" style="margin-left:auto;height:28px;padding:0 10px;border:1px solid #cbd5e1;background:#fff;border-radius:4px;">Fix</button>
          </div>
          <div id="form-row-with-label" style="width:500px;height:44px;border:1px solid #d9d9d9;background:#fff;display:flex;align-items:center;padding:0 12px;gap:16px;">
            <label for="row-combo-inp" style="width:120px;font-size:14px;">Field Label</label>
            <input id="row-combo-inp" role="combobox" aria-expanded="false" aria-controls="row-combo-lb" style="width:200px;height:26px;border:0;outline:none;background:transparent;" />
          </div>
          <div id="row-combo-lb" role="listbox" style="display:none;position:fixed;left:188px;top:92px;width:200px;background:#fff;border:1px solid #d9d9d9;">
            <div role="option" style="padding:6px 10px;">Opt A</div>
          </div>
          <script>
            document.getElementById('row-combo-inp').addEventListener('click', () => {
              const lb = document.getElementById('row-combo-lb');
              const inp = document.getElementById('row-combo-inp');
              const open = lb.style.display === 'block';
              lb.style.display = open ? 'none' : 'block';
              inp.setAttribute('aria-expanded', open ? 'false' : 'true');
            });
          </script>
        </body></html>`)}`;
        await page.goto(r2Url, { waitUntil: 'domcontentloaded' });
        const r2Open = await analyzeOpenPage(page, VIEWPORT_PRESETS['13inch'], {
          checkPillOptical: true,
          isolateWatermarks: true,
        });
        expect(r2Open.analysis.perf.watermarksIsolated).toBe(0);
        const r2Extracted = await page.evaluate(extractVisualAtomsInBrowser, {});
        expect(r2Extracted.atoms.some((a) => a.selector === '#summary-fix-btn')).toBe(true);
        const r2Scan = await scanUrls({
          urls: [r2Url],
          viewports: [VIEWPORT_PRESETS['13inch']],
          captureScreenshots: 'never',
          exploreLayers: true,
          maxLayersPerPage: 2,
          waitForReady: (p) => p.waitForLoadState('load'),
        });
        const r2Drop = r2Scan.results.find((r) => r.layer?.kind === 'dropdown');
        expect(r2Drop).toBeDefined();
        expect(r2Drop!.layer!.anchor).toBeDefined();
        expect(r2Drop!.layer!.anchor!.triggerRect).toBeDefined();
        expect(r2Drop!.layer!.anchor!.triggerRect!.width).toBeLessThanOrEqual(210);
        expect(r2Drop!.analysis.findings.filter((f) => f.rule === 'popover-anchor-misalign')).toHaveLength(0);
      } finally {
        await br.close();
      }
    } finally {
      await new Promise<void>((r) => srv.close(() => r()));
    }
  }, 45_000);
});
