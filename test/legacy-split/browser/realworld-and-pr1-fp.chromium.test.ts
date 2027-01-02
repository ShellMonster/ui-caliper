import { createServer } from 'node:http';
import { describe, expect, it } from 'vitest';
import { scanUrls, VIEWPORT_PRESETS } from '../../../src/adapters/web/browser.js';

describe('browser integration: real-world Base UI & PR #1 FP regressions', () => {
  it('Real-world desktop & Base UI FP reductions (6 fixes) E2E in Chromium: scrolling listbox popup, specular-lip button, floating corner badge, alignItemWithTrigger Select, right-aligned numeric column & frameless titlebar', async () => {
    const html = `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <title>Desktop Base UI FP Regression Fixture</title>
  <style>
    * { box-sizing: border-box; font-family: -apple-system, BlinkMacSystemFont, sans-serif; }
    html, body { margin: 0; padding: 0; height: 100%; background: #f3f4f6; color: #0f172a; }
    .app-shell { display: flex; flex-direction: column; height: 800px; width: 1280px; overflow: hidden; }
    header.titlebar { display: flex; align-items: center; justify-content: flex-end; gap: 6px; height: 30px; padding: 0 12px; background: #f3f4f6; flex-shrink: 0; }
    .icon-btn { position: relative; width: 26px; height: 26px; border-radius: 6px; border: 1px solid #e2e8f0; background: #ffffff; color: #334155; display: inline-flex; align-items: center; justify-content: center; cursor: pointer; }
    .corner-badge { position: absolute; right: -2px; top: -2px; min-width: 14px; height: 14px; padding: 0 3px; border-radius: 999px; background: #dc2626; color: #ffffff; font-size: 9px; font-weight: 600; display: inline-flex; align-items: center; justify-content: center; pointer-events: none; }
    main { flex: 1; min-height: 0; padding: 0 6px 6px 228px; display: flex; flex-direction: column; }
    .inset-canvas { flex: 1; min-height: 0; background: #ffffff; border: 1px solid #cbd5e1; border-radius: 8px; padding: 16px 20px; display: flex; flex-direction: column; gap: 14px; box-shadow: 0 1px 2px rgba(15, 23, 42, 0.06); }
    .btn-primary-lip { display: inline-flex; align-items: center; justify-content: center; gap: 6px; height: 32px; padding: 0 14px; border-radius: 6px; border: 1px solid transparent; background: #4f46e5; color: #ffffff; font-size: 13px; font-weight: 500; box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.22), 0 1px 2px rgba(20, 30, 60, 0.20); cursor: pointer; }
    .btn-bad-contrast { display: inline-flex; align-items: center; justify-content: center; height: 32px; padding: 0 14px; border-radius: 6px; border: 1px solid transparent; background: #4f46e5; color: #7570e8; font-size: 13px; font-weight: 500; }
    .row-actions { display: flex; align-items: center; gap: 12px; }
    .trigger-shell { width: 240px; height: 32px; border: 1px solid #cbd5e1; border-radius: 6px; background: #ffffff; display: inline-flex; align-items: center; justify-content: space-between; padding: 0 10px; font-size: 13px; cursor: pointer; }
    .scroll-popup { display: none; position: fixed; left: 248px; top: 83px; width: 240px; max-height: 220px; overflow-y: auto; padding: 4px; background: #ffffff; border: 1px solid #cbd5e1; border-radius: 8px; box-shadow: 0 8px 20px rgba(15, 23, 42, 0.14); z-index: 60; }
    .scroll-popup.open { display: block; }
    .scroll-empty { padding: 8px 10px; font-size: 12px; color: #64748b; }
    .scroll-list { display: flex; flex-direction: column; gap: 2px; }
    .opt-item { height: 32px; padding: 0 10px; border-radius: 4px; display: flex; align-items: center; font-size: 13px; color: #0f172a; background: #ffffff; flex-shrink: 0; }
    .opt-item[aria-selected="true"] { background: #eef2ff; color: #3730a3; font-weight: 500; }
    .item-aligned-popup { display: none; position: fixed; left: 500px; top: 11px; width: 240px; padding: 4px; background: #ffffff; border: 1px solid #cbd5e1; border-radius: 8px; box-shadow: 0 8px 20px rgba(15, 23, 42, 0.14); z-index: 60; }
    .item-aligned-popup.open { display: block; }
    .bad-overlap-popup { display: none; position: fixed; left: 752px; top: 62px; width: 200px; padding: 4px; background: #ffffff; border: 1px solid #cbd5e1; border-radius: 8px; box-shadow: 0 8px 20px rgba(15, 23, 42, 0.14); z-index: 60; }
    .bad-overlap-popup.open { display: block; }
    .data-table { width: 100%; border-collapse: collapse; }
    .data-table th, .data-table td { padding: 8px 12px; border-bottom: 1px solid #e2e8f0; font-size: 13px; }
    .num-cell { text-align: right; }
    .rate-pill { display: inline-flex; align-items: center; justify-content: center; height: 22px; padding: 0 8px; border-radius: 999px; background: #ecfdf5; color: #065f46; font-size: 12px; font-weight: 500; }
    .inner-stuck-wrap { display: flex; flex-direction: column; gap: 0; }
    .inner-card { background: #ffffff; border: 1px solid #cbd5e1; border-radius: 8px; padding: 12px 16px; }
  </style>
</head>
<body>
  <div class="app-shell">
    <header class="titlebar">
      <button type="button" id="hdr-notices" class="icon-btn" aria-label="提醒中心">
        <svg width="14" height="14" viewBox="0 0 14 14"><circle cx="7" cy="7" r="5" fill="#334155"/></svg>
        <span aria-hidden="true" class="corner-badge">6</span>
      </button>
    </header>
    <main>
      <div class="inset-canvas" data-testid="app-inset-canvas">
        <div class="row-actions">
          <button type="button" id="city-combo-trigger" class="trigger-shell" role="combobox" aria-haspopup="listbox" aria-expanded="false" aria-controls="city-listbox" aria-label="选择参保城市">北京市</button>
          <button type="button" id="year-select-trigger" class="trigger-shell" role="combobox" aria-haspopup="listbox" aria-expanded="false" aria-controls="year-listbox" aria-label="选择年度">2026 年度</button>
          <input id="bad-combo-input" role="combobox" aria-haspopup="listbox" aria-expanded="false" aria-controls="bad-listbox" aria-label="异常遮挡输入" value="上海" style="width:200px;height:32px;border:1px solid #cbd5e1;border-radius:6px;padding:0 10px;background:#fff;" />
          <button type="button" id="primary-lip-btn" class="btn-primary-lip">保存邮箱配置</button>
          <button type="button" id="bad-contrast-btn" class="btn-bad-contrast">低对比主按钮</button>
        </div>
        <table class="data-table">
          <thead><tr><th>员工</th><th class="num-cell">出勤率</th></tr></thead>
          <tbody>
            <tr><td>张明</td><td class="num-cell"><span class="rate-pill" id="rate-100">100.00%</span></td></tr>
            <tr><td>李华</td><td class="num-cell"><span class="rate-pill" id="rate-97">97.10%</span></td></tr>
            <tr><td>王芳</td><td class="num-cell"><span class="rate-pill" id="rate-100b">100.00%</span></td></tr>
          </tbody>
        </table>
        <div class="inner-stuck-wrap">
          <section id="real-stuck-top" class="inner-card" data-slot="card"><div style="font-weight:600;">区块一</div><div style="font-size:12px;color:#64748b;">正文内容 A</div></section>
          <section id="real-stuck-bot" class="inner-card" data-slot="card"><div style="font-weight:600;">区块二</div><div style="font-size:12px;color:#64748b;">正文内容 B</div></section>
        </div>
      </div>
    </main>
  </div>
  <div id="city-popup" class="scroll-popup" data-floating-popup="true">
    <div class="scroll-empty">搜索城市结果</div>
    <div id="city-listbox" class="scroll-list" role="listbox" aria-label="参保城市列表">
      ${Array.from({ length: 22 }, (_, i) => `<div role="option" class="opt-item">城市选项 ${i + 1}</div>`).join('')}
    </div>
  </div>
  <div id="year-popup" class="item-aligned-popup" data-floating-popup="true">
    <div id="year-listbox" role="listbox" aria-label="年度列表">
      <div role="option" class="opt-item" aria-selected="false">2025 年度</div>
      <div role="option" class="opt-item" aria-selected="true" data-selected="">2026 年度</div>
      <div role="option" class="opt-item" aria-selected="false">2027 年度</div>
    </div>
  </div>
  <div id="bad-popup" class="bad-overlap-popup" data-floating-popup="true">
    <div id="bad-listbox" role="listbox" aria-label="异常列表">
      <div role="option" class="opt-item">上海</div>
      <div role="option" class="opt-item">杭州</div>
    </div>
  </div>
  <script>
    const wire = (trigId, popId) => {
      const t = document.getElementById(trigId), p = document.getElementById(popId);
      t.addEventListener('click', () => { const next = !p.classList.contains('open'); p.classList.toggle('open', next); t.setAttribute('aria-expanded', next ? 'true' : 'false'); });
      document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { p.classList.remove('open'); t.setAttribute('aria-expanded', 'false'); } });
    };
    wire('city-combo-trigger', 'city-popup');
    wire('year-select-trigger', 'year-popup');
    wire('bad-combo-input', 'bad-popup');
  </script>
</body>
</html>`;

    const srv = createServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(html);
    });
    await new Promise<void>((r) => srv.listen(0, '127.0.0.1', () => r()));
    const addr = srv.address();
    if (!addr || typeof addr === 'string') throw new Error('failed to bind server');
    const url = `http://127.0.0.1:${addr.port}/`;

    try {
      const { results } = await scanUrls({
        urls: [url],
        viewports: [VIEWPORT_PRESETS['13inch']],
        captureScreenshots: 'never',
        checkPillOptical: true,
        exploreLayers: true,
        maxLayersPerPage: 5,
        waitForReady: (page) => page.waitForLoadState('load'),
      });

      const base = results.find((r) => r.layer?.kind === 'base');
      expect(base).toBeDefined();
      const baseFindings = base!.analysis.findings;

      expect(baseFindings.filter((f) => f.subject.selector === '#primary-lip-btn')).toHaveLength(0);
      expect(baseFindings.some((f) => f.subject.selector === '#bad-contrast-btn' && f.rule === 'low-contrast-text')).toBe(true);
      expect(baseFindings.filter((f) => f.subject.selector === '#hdr-notices')).toHaveLength(0);
      expect(baseFindings.some((f) => f.subject.selector === '#rate-97' && f.rule === 'x-rail-left-drift')).toBe(false);
      expect(baseFindings.some((f) => f.rule === 'block-gap-collapsed' && f.anchor.selector === '#hdr-notices')).toBe(false);
      expect(baseFindings.some((f) => f.rule === 'block-gap-collapsed' && f.anchor.selector === '#real-stuck-top' && f.subject.selector === '#real-stuck-bot')).toBe(true);

      const cityLayer = results.find((r) => r.layer?.label === '选择参保城市');
      expect(cityLayer).toBeDefined();
      expect(cityLayer!.layer!.anchor!.surfaceRect.height).toBeLessThanOrEqual(225);
      expect(cityLayer!.analysis.findings.filter((f) => f.rule === 'popover-viewport-overflow' || f.rule === 'popover-anchor-gap')).toHaveLength(0);

      const yearLayer = results.find((r) => r.layer?.label === '选择年度');
      expect(yearLayer).toBeDefined();
      expect(yearLayer!.layer!.anchor!.alignedWithTriggerItem).toBe(true);
      expect(yearLayer!.analysis.findings.filter((f) => f.rule === 'popover-anchor-gap')).toHaveLength(0);

      const badLayer = results.find((r) => r.layer?.label === '异常遮挡输入');
      expect(badLayer).toBeDefined();
      expect(badLayer!.analysis.findings.some((f) => f.rule === 'popover-anchor-gap' && f.severity === 'error')).toBe(true);
    } finally {
      await new Promise<void>((r) => srv.close(() => r()));
    }
  }, 30_000);

  it('PR #1 review negative regressions in Chromium: shared initial overlay shell dedup, base-layer pruning of card-slotted overlay shells, positioned icon not masked as floatingBadgeRects, and right-overflowing text not marked isRightAlignedText', async () => {
    const html = `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <title>PR #1 Review Negative Regressions</title>
  <style>
    * { box-sizing: border-box; font-family: -apple-system, BlinkMacSystemFont, sans-serif; }
    html, body { margin: 0; padding: 24px; background: #f8fafc; color: #0f172a; }
    #shared-shell { position: fixed; left: 40px; top: 260px; width: 220px; height: 80px; overflow-y: auto; background: #ffffff; border: 1px solid #cbd5e1; border-radius: 8px; padding: 4px; z-index: 40; }
    #card-shell { position: fixed; left: 300px; top: 260px; width: 220px; height: 80px; overflow: hidden; background: #ffffff; border: 1px solid #cbd5e1; border-radius: 8px; padding: 4px; z-index: 40; }
    .ov-item { height: 28px; padding: 0 8px; display: flex; align-items: center; font-size: 13px; color: #0f172a; }
    #icon-pos-btn { position: relative; width: 100px; height: 32px; padding-left: 22px; border: 1px solid #cbd5e1; border-radius: 6px; background: #ffffff; color: #0f172a; font-size: 13px; display: inline-flex; align-items: center; }
    #normal-abs-icon { position: absolute; left: -1px; top: 6px; width: 16px; height: 16px; display: inline-flex; align-items: center; justify-content: center; }
    .right-box { margin-top: 20px; width: 100px; padding-right: 4px; text-align: right; border: 1px solid #cbd5e1; background: #ffffff; }
    #overflow-right-pill { display: inline-block; width: 160px; height: 24px; line-height: 24px; background: #e0f2fe; color: #0369a1; border-radius: 999px; font-size: 12px; white-space: nowrap; }
    #overflow-right-4px-pill { display: inline-block; width: 98px; height: 24px; line-height: 24px; background: #e0f2fe; color: #0369a1; border-radius: 999px; font-size: 12px; white-space: nowrap; }
  </style>
</head>
<body>
  <main>
    <button type="button" id="icon-pos-btn">
      <span id="normal-abs-icon" aria-hidden="true"><svg width="14" height="14" viewBox="0 0 14 14"><rect x="2" y="2" width="10" height="10" fill="#334155"/></svg></span>
      普通按钮
    </button>
    <div class="right-box"><span id="overflow-right-pill">超出容器右边界的长文本</span></div>
    <div class="right-box"><span id="overflow-right-4px-pill">微溢出四像素</span></div>
  </main>
  <div id="shared-shell">
    <div id="shared-listbox" role="listbox" aria-label="共享壳列表">
      <div role="option" class="ov-item">列表项 A</div><div role="option" class="ov-item">列表项 B</div><div role="option" class="ov-item">列表项 C</div>
    </div>
    <div id="shared-menu" role="menu" aria-label="共享壳菜单">
      <div role="menuitem" class="ov-item">菜单项 X</div><div role="menuitem" class="ov-item">菜单项 Y</div>
    </div>
  </div>
  <div id="card-shell" data-slot="card">
    <div id="card-shell-listbox" role="listbox" aria-label="卡片壳下拉">
      <div role="option" class="ov-item">选项一</div><div role="option" class="ov-item">选项二</div><div role="option" class="ov-item">选项三</div><div role="option" class="ov-item">选项四</div>
    </div>
  </div>
</body>
</html>`;

    const srv = createServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(html);
    });
    await new Promise<void>((r) => srv.listen(0, '127.0.0.1', () => r()));
    const addr = srv.address();
    if (!addr || typeof addr === 'string') throw new Error('failed to bind server');
    const url = `http://127.0.0.1:${addr.port}/`;

    try {
      const { extractVisualAtomsInBrowser } = await import('../../../src/adapters/web/programs/extractVisualAtomsInBrowser.js');
      let extractedBaseAtoms: Awaited<ReturnType<typeof extractVisualAtomsInBrowser>>['atoms'] = [];
      const { results } = await scanUrls({
        urls: [url],
        viewports: [VIEWPORT_PRESETS['13inch']],
        captureScreenshots: 'never',
        checkPillOptical: false,
        exploreLayers: true,
        maxLayersPerPage: 6,
        waitForReady: (page) => page.waitForLoadState('load'),
        beforeScan: async (page) => {
          const ext = await page.evaluate(extractVisualAtomsInBrowser, { excludeOverlays: true });
          extractedBaseAtoms = ext.atoms;
        },
      });

      const base = results.find((r) => r.layer?.kind === 'base');
      expect(base).toBeDefined();
      const overlayLayers = results.filter((r) => r.layer && r.layer.kind !== 'base');

      expect(overlayLayers).toHaveLength(2);
      for (const ov of overlayLayers) {
        expect(ov.analysis.decisions.length).toBeGreaterThan(0);
      }
      expect(overlayLayers.filter((ov) => ov.analysis.decisions.some((d) => d.selector === '#shared-shell'))).toHaveLength(1);
      expect(base!.analysis.decisions.some((d) => d.selector === '#card-shell')).toBe(false);
      expect(base!.analysis.decisions.some((d) => d.selector === '#shared-shell')).toBe(false);
      expect(overlayLayers.filter((ov) => ov.analysis.decisions.some((d) => d.selector === '#card-shell'))).toHaveLength(1);

      const iconBtnAtom = extractedBaseAtoms.find((a) => a.selector === '#icon-pos-btn');
      expect(iconBtnAtom).toBeDefined();
      expect(iconBtnAtom!.floatingBadgeRects).toBeUndefined();

      const overflowAtom = extractedBaseAtoms.find((a) => a.selector === '#overflow-right-pill');
      expect(overflowAtom).toBeDefined();
      expect(overflowAtom!.isRightAlignedText).not.toBe(true);
      const overflow4pxAtom = extractedBaseAtoms.find((a) => a.selector === '#overflow-right-4px-pill');
      expect(overflow4pxAtom).toBeDefined();
      expect(overflow4pxAtom!.isRightAlignedText).not.toBe(true);
    } finally {
      await new Promise<void>((r) => srv.close(() => r()));
    }
  }, 30_000);
});
