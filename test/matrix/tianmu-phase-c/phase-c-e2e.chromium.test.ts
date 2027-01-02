import { chromium, type Browser, type Page } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { analyzeOpenPage } from '../../../src/adapters/web/browser.js';
import { decodeDomExtractResult } from '../../../src/adapters/web/extractor/wire/decode.js';
import { extractVisualAtomsInBrowser } from '../../../src/adapters/web/programs/extractVisualAtomsInBrowser.js';
import type { LayoutSpec, SpecViolation } from '../../../src/core/types/l2/spec.js';

async function openOfflinePage(
  browser: Browser,
  viewport = { width: 1280, height: 800 },
): Promise<Page> {
  const page = await browser.newPage({ viewport, deviceScaleFactor: 1 });
  await page.route('**/*', (route) => {
    const url = route.request().url();
    if (url.startsWith('about:') || url.startsWith('data:')) {
      return route.continue();
    }
    return route.abort();
  });
  return page;
}

const VIEWPORT = { id: 'desktop', label: '1280x800', width: 1280, height: 800 };

describe('Phase C Chromium E2E (#4, #9, #13)', () => {
  let browser: Browser;

  beforeAll(async () => {
    browser = await chromium.launch({ headless: true });
  }, 30_000);

  afterAll(async () => {
    await browser.close();
  });

  it('#13: scope "*" evaluates viewport margins without "**" scope-not-found and catches negative margins', async () => {
    const page = await openOfflinePage(browser);
    try {
      const spec: LayoutSpec = {
        version: 2,
        rules: [
          {
            id: 'viewport-non-negative',
            platform: 'web',
            scope: '*',
            reference: 'viewport',
            pageMargin: { startMin: 0, endMin: 0, unit: 'px', tolerance: 0 },
          },
        ],
      };

      await page.setContent(`
        <style>
          * { box-sizing: border-box; margin: 0; padding: 0; }
          body { display: flex; font-family: sans-serif; background: #f5f5f5; }
          aside { width: 200px; height: 800px; background: #fff; border-right: 1px solid #e5e7eb; padding: 16px; }
          main { flex: 1; padding: 24px; }
          .card { background: #fff; border: 1px solid #e5e7eb; border-radius: 8px; padding: 16px; }
        </style>
        <aside><nav><a href="#a">概览</a></nav></aside>
        <main><div class="card"><button style="height:32px;padding:0 12px;background:#1677ff;color:#fff;border:0">保存</button></div></main>
      `);
      const cleanView = await analyzeOpenPage(page, VIEWPORT, {
        checkPillOptical: false,
        analyzerOptions: { layoutSpec: spec },
      });
      expect(cleanView.analysis.specSkips ?? []).toEqual([]);
      expect(cleanView.analysis.specViolations ?? []).toEqual([]);

      await page.setContent(`
        <style>
          * { box-sizing: border-box; margin: 0; padding: 0; }
          body { font-family: sans-serif; background: #f5f5f5; }
          .bad-card { margin-left: -16px; margin-top: 24px; width: 420px; height: 180px; background: #fff; border: 1px solid #d9d9d9; border-radius: 8px; padding: 16px; }
        </style>
        <div class="bad-card"><h3 style="margin-bottom:12px">溢出卡片</h3><button style="height:32px;padding:0 12px;background:#1677ff;color:#fff;border:0">提交</button></div>
      `);
      const failView = await analyzeOpenPage(page, VIEWPORT, {
        checkPillOptical: false,
        analyzerOptions: { layoutSpec: spec },
      });
      expect(failView.analysis.specSkips ?? []).toEqual([]);
      expect(failView.analysis.specViolations).toHaveLength(1);
      const v = failView.analysis.specViolations![0] as SpecViolation;
      expect(v.ruleId).toBe('viewport-non-negative');
      expect(v.delta.start).toBe(-16);
    } finally {
      await page.close();
    }
  });

  it('#9A: transparent #app-main and data-testid="shell-body" resolve pageMargin and isolate subtree controlHeights', async () => {
    const page = await openOfflinePage(browser);
    try {
      await page.setContent(`
        <style>
          * { box-sizing: border-box; margin: 0; padding: 0; }
          body { display: flex; font-family: sans-serif; background: #f5f5f5; }
          aside { width: 200px; height: 800px; background: #fff; border-right: 1px solid #e5e7eb; padding: 16px; }
          main#app-main { margin-left: 16px; width: 1040px; min-height: 700px; }
          [data-testid="shell-body"] { margin: 0 24px; min-height: 600px; }
          .solid-btn { background: #1677ff; color: #fff; border: 0; border-radius: 6px; padding: 0 14px; font-size: 14px; }
        </style>
        <aside>
          <button class="solid-btn" style="height:48px">侧栏按钮</button>
          <div data-testid="dup-box" style="height:24px;margin-top:8px">A</div>
          <div data-testid="dup-box" style="height:24px;margin-top:8px">B</div>
        </aside>
        <main id="app-main">
          <div data-testid="shell-body">
            <button id="ok-btn" class="solid-btn" style="height:32px">查询</button>
            <button id="tall-btn" class="solid-btn" style="height:44px;margin-left:12px">新建</button>
          </div>
        </main>
      `);

      const spec: LayoutSpec = {
        version: 2,
        rules: [
          {
            id: 'main-margin-check',
            platform: 'web',
            scope: { selector: '#app-main' },
            reference: 'viewport',
            pageMargin: { startMin: 216, endMin: 24, unit: 'px', tolerance: 1 },
          },
          {
            id: 'shell-margin-tight-fail',
            platform: 'web',
            scope: { testId: 'shell-body' },
            reference: 'viewport',
            pageMargin: { startMin: 240, endMin: 60, unit: 'px', tolerance: 0 },
          },
          {
            id: 'invalid-sel-fail-closed',
            platform: 'web',
            scope: { selector: 'div[=bad' },
            reference: 'viewport',
            pageMargin: { startMin: 16, unit: 'px' },
          },
          {
            id: 'dup-scope-fail-closed',
            platform: 'web',
            scope: { testId: 'dup-box' },
            reference: 'viewport',
            pageMargin: { startMin: 16, unit: 'px' },
          },
          {
            id: 'missing-scope-fail-closed',
            platform: 'web',
            scope: { testId: 'non-existent-shell' },
            reference: 'viewport',
            pageMargin: { startMin: 16, unit: 'px' },
          },
        ],
        conventions: {
          controlHeights: [
            {
              id: 'shell-btn-32',
              platform: 'web',
              scope: { testId: 'shell-body' },
              role: 'button-solid',
              allowedVisualHeights: [32],
              tolerance: 0.5,
            },
          ],
        },
      };

      const view = await analyzeOpenPage(page, VIEWPORT, {
        checkPillOptical: false,
        analyzerOptions: { layoutSpec: spec },
      });

      const marginViolations = (view.analysis.specViolations ?? []).filter(
        (v) => v.basis === 'project-spec',
      );
      expect(marginViolations).toHaveLength(1);
      expect(marginViolations[0].ruleId).toBe('shell-margin-tight-fail');
      expect((marginViolations[0] as SpecViolation).measured).toEqual({ start: 240, end: 48 });

      const btnViolations = (view.analysis.specViolations ?? []).filter(
        (v) => v.ruleId === 'shell-btn-32',
      );
      expect(btnViolations).toHaveLength(1);
      expect(btnViolations[0].atomIds).toHaveLength(1);
      const flaggedDecision = view.analysis.decisions.find(
        (d) => d.atomId === btnViolations[0].atomIds[0],
      );
      expect(flaggedDecision!.selector).toBe('#tall-btn');

      expect(view.analysis.specSkips).toEqual([
        { ruleId: 'invalid-sel-fail-closed', skipReason: 'invalid-scope' },
        { ruleId: 'dup-scope-fail-closed', skipReason: 'ambiguous-scope' },
        { ruleId: 'missing-scope-fail-closed', skipReason: 'scope-not-found' },
      ]);
    } finally {
      await page.close();
    }
  });

  it('#9B: native select, visible input[role=combobox], and opacity:0 proxy input[role=combobox] all map to role "select"', async () => {
    const page = await openOfflinePage(browser);
    try {
      await page.setContent(`
        <style>
          * { box-sizing: border-box; margin: 0; padding: 0; }
          body { padding: 32px; font-family: sans-serif; background: #fff; }
          .row { display: flex; gap: 16px; align-items: center; }
          .native-select { width: 160px; height: 32px; border: 1px solid #d9d9d9; border-radius: 6px; padding: 0 8px; }
          .combo-shell {
            position: relative; display: flex; align-items: center; width: 180px;
            border: 1px solid #d9d9d9; border-radius: 6px; background: #fff; padding: 0 10px;
          }
          .combo-visible-input { border: 0; outline: 0; background: transparent; width: 100%; height: 24px; font-size: 14px; }
          .combo-proxy-input { position: absolute; inset: 0; opacity: 0; width: 100%; height: 100%; border: 0; }
          .plain-input { width: 180px; height: 44px; border: 1px solid #d9d9d9; border-radius: 6px; padding: 0 10px; font-size: 14px; }
        </style>
        <div class="row">
          <select id="sel-native" class="native-select"><option>全部</option></select>
          <div id="sel-visible-combo" class="combo-shell" style="height:36px">
            <input type="search" role="combobox" aria-label="渠道选择" class="combo-visible-input" value="穿山甲" />
          </div>
          <div id="sel-proxy-combo" class="combo-shell" style="height:40px">
            <span style="font-size:14px;color:#111">仅生效中</span>
            <input type="search" role="combobox" readonly aria-label="状态筛选" class="combo-proxy-input" />
          </div>
          <input id="plain-text" type="text" class="plain-input" value="普通输入框" />
        </div>
      `);

      const spec: LayoutSpec = {
        version: 2,
        conventions: {
          controlHeights: [
            {
              id: 'select-height-32',
              platform: 'web',
              role: 'select',
              allowedVisualHeights: [32],
              tolerance: 0.5,
            },
          ],
        },
      };

      const extracted = decodeDomExtractResult(
        await page.evaluate(extractVisualAtomsInBrowser<true>, { returnJsonString: true as const }),
      );
      const bySelector = new Map(extracted.atoms.map((a) => [a.selector, a]));
      const nativeAtom = bySelector.get('#sel-native');
      const visibleComboAtom = bySelector.get('#sel-visible-combo');
      const proxyAtom = bySelector.get('#sel-proxy-combo');
      const plainInputAtom = bySelector.get('#plain-text');
      expect(nativeAtom).toBeDefined();
      expect(visibleComboAtom).toBeDefined();
      expect(proxyAtom).toBeDefined();
      expect(plainInputAtom).toBeDefined();
      expect(nativeAtom!.controlTag).toBe('select');
      expect(visibleComboAtom!.controlTag).toBe('combobox');
      expect(visibleComboAtom!.role).toBe('combobox');
      expect(proxyAtom!.controlTag).toBe('combobox');
      expect(proxyAtom!.role).toBe('combobox');
      expect(plainInputAtom!.controlTag).toBe('input');

      const view = await analyzeOpenPage(page, VIEWPORT, {
        checkPillOptical: false,
        analyzerOptions: { layoutSpec: spec },
      });

      const violations = (view.analysis.specViolations ?? []).filter(
        (v) => v.ruleId === 'select-height-32',
      );
      expect(violations).toHaveLength(2);
      const flaggedSelectors = violations
        .flatMap((v) => v.atomIds)
        .map((id) => view.analysis.decisions.find((d) => d.atomId === id)!.selector)
        .sort();
      expect(flaggedSelectors).toEqual(['#sel-proxy-combo', '#sel-visible-combo']);
    } finally {
      await page.close();
    }
  });

  it('#9B-B1: resolves combobox visual shell even without background:transparent or explicit input height', async () => {
    const page = await openOfflinePage(browser);
    try {
      const spec: LayoutSpec = {
        version: 2,
        conventions: {
          controlHeights: [
            {
              id: 'select-height-32',
              platform: 'web',
              role: 'select',
              allowedVisualHeights: [32],
              tolerance: 0.5,
            },
          ],
        },
      };

      // Variant 1: 32px bordered white shell + inner input with UA white bg (no background:transparent)
      // Must measure 32px (0 L2 violations) and share column bucket with stacked native <select>
      await page.setContent(`
        <style>
          * { box-sizing: border-box; margin: 0; padding: 0; }
          body { font-family: sans-serif; background: #fff; padding: 24px; }
          .col { display: flex; flex-direction: column; gap: 12px; width: 200px; }
          .native-select { width: 180px; height: 32px; border: 1px solid #ccc; border-radius: 6px; background: #fff; }
          .custom-select { display: flex; align-items: center; width: 180px; height: 32px; border: 1px solid #ccc; border-radius: 6px; background: #fff; padding: 0 10px; }
        </style>
        <div class="col">
          <select id="col-native-1" class="native-select"><option>A</option></select>
          <select id="col-native-2" class="native-select"><option>B</option></select>
          <div id="col-combo-32" class="custom-select">
            <input type="search" role="combobox" style="border:0;width:100%;height:100%" value="C" />
          </div>
        </div>
      `);
      const v1Extracted = decodeDomExtractResult(
        await page.evaluate(extractVisualAtomsInBrowser<true>, { returnJsonString: true as const }),
      );
      const v1Map = new Map(v1Extracted.atoms.map((a) => [a.selector, a]));
      const v1Combo = v1Map.get('#col-combo-32');
      const v1Native = v1Map.get('#col-native-1');
      expect(v1Combo).toBeDefined();
      expect(v1Native).toBeDefined();
      expect(v1Combo!.controlTag).toBe('combobox');
      expect(v1Combo!.role).toBe('combobox');
      expect(v1Combo!.rect.height).toBe(32);
      expect(v1Combo!.directParentId).toBe(v1Native!.directParentId);

      const v1View = await analyzeOpenPage(page, VIEWPORT, {
        checkPillOptical: false,
        analyzerOptions: { layoutSpec: spec },
      });
      expect(v1View.analysis.specSkips ?? []).toEqual([]);
      expect(v1View.analysis.specViolations ?? []).toEqual([]);

      // Variant 2: 36px bordered shell + bare inner `<input type="search" role="combobox" style="border:0">` (~17px UA height)
      // Must resolve to 36px shell as controlTag:'combobox' and trigger L2 measured:36, delta:4
      await page.setContent(`
        <style>
          * { box-sizing: border-box; margin: 0; padding: 0; }
          body { font-family: sans-serif; background: #fff; padding: 24px; }
          .custom-select { display: flex; align-items: center; width: 180px; height: 36px; border: 1px solid #ccc; border-radius: 6px; background: #fff; padding: 0 10px; }
        </style>
        <div id="bare-combo-36" class="custom-select">
          <input type="search" role="combobox" style="border:0" value="A" />
        </div>
      `);
      const v2Extracted = decodeDomExtractResult(
        await page.evaluate(extractVisualAtomsInBrowser<true>, { returnJsonString: true as const }),
      );
      const v2Combo = v2Extracted.atoms.find((a) => a.selector === '#bare-combo-36');
      expect(v2Combo).toBeDefined();
      expect(v2Combo!.controlTag).toBe('combobox');
      expect(v2Combo!.role).toBe('combobox');
      expect(v2Combo!.rect.height).toBe(36);

      const v2View = await analyzeOpenPage(page, VIEWPORT, {
        checkPillOptical: false,
        analyzerOptions: { layoutSpec: spec },
      });
      expect(v2View.analysis.specSkips ?? []).toEqual([]);
      expect(v2View.analysis.specViolations).toHaveLength(1);
      expect(v2View.analysis.specViolations![0]).toMatchObject({
        ruleId: 'select-height-32',
        measured: 36,
        delta: 4,
      });

      // B2 regression: 56px bordered form row with <label> + 32px borderless white <input type="text">
      await page.setContent(`<style>*{box-sizing:border-box;margin:0;padding:0}body{font-family:sans-serif;background:#fff;padding:24px}.field-row{display:flex;align-items:center;gap:8px;width:420px;height:56px;border:1px solid #ddd;border-radius:6px;background:#fff;padding:0 12px}</style><div class="field-row" id="field-row"><label style="font-size:14px;white-space:nowrap">名称：</label><input id="row-input" type="text" style="border:0;width:200px;height:32px" value="A" /></div>`);
      const b2Extracted = decodeDomExtractResult(
        await page.evaluate(extractVisualAtomsInBrowser<true>, { returnJsonString: true as const }),
      );
      const b2Input = b2Extracted.atoms.find((a) => a.selector === '#row-input');
      expect(b2Input).toBeDefined();
      expect(b2Input!.controlTag).toBe('input');
      expect(b2Input!.rect.height).toBe(32);
      expect(b2Extracted.atoms.some((a) => a.selector === '#field-row' && a.kind === 'control')).toBe(false);
      const b2Spec: LayoutSpec = {
        version: 2,
        conventions: { controlHeights: [{ id: 'field-32', platform: 'web', role: 'field-value', allowedVisualHeights: [32], tolerance: 0.5 }] },
      };
      const b2View = await analyzeOpenPage(page, VIEWPORT, { checkPillOptical: false, analyzerOptions: { layoutSpec: b2Spec } });
      expect(b2View.analysis.specSkips ?? []).toEqual([]);
      expect(b2View.analysis.specViolations ?? []).toEqual([]);
    } finally {
      await page.close();
    }
  });

  it('#9C: promotes sole main H2 (>= 15px) to page-title only when no H1 and no equal-size peer H2s exist', async () => {
    const page = await openOfflinePage(browser);
    try {
      const spec: LayoutSpec = {
        version: 2,
        conventions: {
          typographyRoles: [
            {
              id: 'page-title-18',
              platform: 'web',
              role: 'page-title',
              allowedFontSizes: [18],
              tolerance: 0.5,
            },
          ],
        },
      };

      // Case 1: No H1, sole top-level H2 (16px) in <main> -> promoted to page-title, violates [18]
      await page.setContent(`
        <style>body{margin:0;padding:24px;font-family:sans-serif} h2{font-size:16px;font-weight:600;margin:0 0 12px}</style>
        <main><h2 id="sole-h2">流量订单编辑</h2><p style="font-size:14px">订单详细说明内容。</p></main>
      `);
      const soleView = await analyzeOpenPage(page, VIEWPORT, {
        checkPillOptical: false,
        analyzerOptions: { layoutSpec: spec },
      });
      expect(soleView.analysis.specSkips ?? []).toEqual([]);
      expect(soleView.analysis.specViolations).toHaveLength(1);
      expect(soleView.analysis.specViolations![0].ruleId).toBe('page-title-18');

      // Case 2: H1 (18px) + H2 (16px) -> only H1 is page-title, passes [18]
      await page.setContent(`
        <style>body{margin:0;padding:24px;font-family:sans-serif} h1{font-size:18px;margin:0 0 12px} h2{font-size:16px;margin:0 0 12px}</style>
        <main><h1>广告位管理</h1><h2>基础配置</h2><p style="font-size:14px">说明。</p></main>
      `);
      const withH1View = await analyzeOpenPage(page, VIEWPORT, {
        checkPillOptical: false,
        analyzerOptions: { layoutSpec: spec },
      });
      expect(withH1View.analysis.specSkips ?? []).toEqual([]);
      expect(withH1View.analysis.specViolations ?? []).toEqual([]);

      // Case 3: No H1, 3 equal-size peer H2s -> stay section-heading, page-title skips cleanly
      await page.setContent(`
        <style>body{margin:0;padding:24px;font-family:sans-serif} h2{font-size:16px;margin:16px 0 8px}</style>
        <main>
          <section><h2>基础信息</h2><p style="font-size:14px">段一</p></section>
          <section><h2>预算设置</h2><p style="font-size:14px">段二</p></section>
          <section><h2>定向策略</h2><p style="font-size:14px">段三</p></section>
        </main>
      `);
      const peersView = await analyzeOpenPage(page, VIEWPORT, {
        checkPillOptical: false,
        analyzerOptions: { layoutSpec: spec },
      });
      expect(peersView.analysis.specViolations ?? []).toEqual([]);
      expect(peersView.analysis.specSkips).toContainEqual({
        ruleId: 'page-title-18',
        skipReason: 'typographyRoles:no-matching-samples',
      });
    } finally {
      await page.close();
    }
  });

  it('#4: ignores horizontal inline filter bar above table for formLabels(labelColon) while catching entry-form', async () => {
    const page = await openOfflinePage(browser);
    try {
      const colonSpec: LayoutSpec = {
        version: 2,
        conventions: {
          formLabels: { id: 'colon-required', platform: 'web', colon: 'required' },
        },
      };

      // Filter-bar only page above a table -> 0 violations, honest skip
      await page.setContent(`
        <style>
          * { box-sizing: border-box; margin: 0; padding: 0; }
          body { padding: 24px; font-family: sans-serif; }
          form.filter-bar { display: flex; align-items: center; gap: 16px; padding: 12px; border: 1px solid #e5e7eb; margin-bottom: 16px; }
          .item { display: flex; align-items: center; gap: 6px; }
          label { font-size: 14px; }
          input { height: 32px; width: 140px; border: 1px solid #d9d9d9; padding: 0 8px; }
          button { height: 32px; padding: 0 12px; background: #1677ff; color: #fff; border: 0; }
          table { width: 100%; border-collapse: collapse; }
          th, td { border: 1px solid #e5e7eb; padding: 8px; text-align: left; }
        </style>
        <main>
          <form id="pool-filter" class="filter-bar">
            <div class="item"><label for="f1">流量池名称</label><input id="f1" /></div>
            <div class="item"><label for="f2">所属媒体</label><input id="f2" /></div>
            <div class="item"><label for="f3">状态</label><input id="f3" /></div>
            <button type="submit">查询</button>
          </form>
          <table><thead><tr><th>名称</th><th>状态</th></tr></thead><tbody><tr><td>测试池</td><td>启用</td></tr></tbody></table>
        </main>
      `);
      const filterView = await analyzeOpenPage(page, VIEWPORT, {
        checkPillOptical: false,
        analyzerOptions: { layoutSpec: colonSpec },
      });
      expect(filterView.analysis.specViolations ?? []).toEqual([]);
      expect(filterView.analysis.specSkips).toContainEqual({
        ruleId: 'colon-required',
        skipReason: 'formLabels:no-visible-form',
      });

      // Vertical entry form missing colons -> MUST emit labelColon violation
      await page.setContent(`
        <style>
          * { box-sizing: border-box; margin: 0; padding: 0; }
          body { padding: 24px; font-family: sans-serif; }
          form.entry-form { display: flex; flex-direction: column; gap: 16px; width: 520px; padding: 20px; border: 1px solid #e5e7eb; }
          .row { display: flex; align-items: center; gap: 12px; }
          label { width: 100px; text-align: right; font-size: 14px; }
          input { height: 32px; flex: 1; border: 1px solid #d9d9d9; padding: 0 8px; }
          .footer { display: flex; justify-content: flex-end; gap: 8px; margin-top: 8px; }
          button { height: 32px; padding: 0 14px; background: #1677ff; color: #fff; border: 0; }
        </style>
        <main>
          <form id="order-entry" class="entry-form">
            <div class="row"><label for="e1">订单名称</label><input id="e1" /></div>
            <div class="row"><label for="e2">日预算上限</label><input id="e2" /></div>
            <div class="row"><label for="e3">投放时段</label><input id="e3" /></div>
            <div class="footer"><button type="submit">保存</button></div>
          </form>
        </main>
      `);
      const entryView = await analyzeOpenPage(page, VIEWPORT, {
        checkPillOptical: false,
        analyzerOptions: { layoutSpec: colonSpec },
      });
      expect(entryView.analysis.specViolations).toHaveLength(1);
      expect(entryView.analysis.specViolations![0].ruleId).toBe('colon-required');
    } finally {
      await page.close();
    }
  });
});
