import { existsSync, readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { scanUrls, VIEWPORT_PRESETS } from '../../../src/adapters/web/browser.js';
import { startLayerFixtureServer } from './_fixtures.js';

describe('browser integration: multi-layer exploration, pixel isolation & recovery', () => {
  let server: ReturnType<typeof createServer>;
  let baseUrl: string;
  let tempOutDir: string;

  beforeAll(async () => {
    tempOutDir = await mkdtemp(resolve(tmpdir(), 'lrp-layers-test-'));
    const started = await startLayerFixtureServer();
    server = started.server;
    baseUrl = started.baseUrl;
  });

  afterAll(async () => {
    await new Promise<void>((r) => server.close(() => r()));
    await rm(tempOutDir, { recursive: true, force: true });
  });

  it('safely explores dropdown & tab-panel layers in Chromium, catches popover-anchor-misalign & internal dropdown defects without cross-layer false overlaps', async () => {
    const layerOutDir = resolve(tempOutDir, 'layers');
    const { results, reportHtmlPath } = await scanUrls({
      urls: [`${baseUrl}layers`],
      viewports: [VIEWPORT_PRESETS['13inch']],
      outDir: layerOutDir,
      captureScreenshots: 'always',
      exploreLayers: true,
      maxLayersPerPage: 6,
      waitForReady: (page) => page.waitForLoadState('load'),
    });

    expect(results).toHaveLength(3);
    const [baseRes, dropdownRes, tabRes] = results;

    expect(baseRes.layer).toBeDefined();
    expect(baseRes.layer!.kind).toBe('base');
    expect(baseRes.layer!.index).toBe(0);

    expect(dropdownRes.layer).toBeDefined();
    expect(dropdownRes.layer!.kind).toBe('dropdown');
    expect(dropdownRes.layer!.index).toBe(1);
    expect(dropdownRes.layer!.label).toBe('城市选择');
    expect(dropdownRes.layer!.anchor).toBeDefined();
    expect(dropdownRes.layer!.anchor!.triggerRect).toBeDefined();
    expect(dropdownRes.layer!.anchor!.surfaceRect).toBeDefined();

    const dropdownRules = new Set(dropdownRes.analysis.findings.map((f) => f.rule));
    expect(dropdownRules.has('popover-anchor-misalign')).toBe(true);
    expect(dropdownRules.has('sibling-gap-inconsistent')).toBe(true);
    expect(dropdownRules.has('content-clipped-or-overflow')).toBe(true);
    expect(dropdownRules.has('element-overlap')).toBe(false);
    expect(dropdownRes.analysis.decisions.some((d) => d.selector.includes('under-btn-1'))).toBe(false);

    const alignFinding = dropdownRes.analysis.findings.find((f) => f.rule === 'popover-anchor-misalign');
    expect(alignFinding).toBeDefined();
    expect(alignFinding!.severity).toBe('error');
    expect(Math.abs(alignFinding!.deltaPx + 5)).toBeLessThanOrEqual(1);

    expect(dropdownRes.crops).toBeDefined();
    expect(dropdownRes.crops!.length).toBeGreaterThanOrEqual(1);
    for (const crop of dropdownRes.crops!) {
      expect(existsSync(crop.screenshotPath)).toBe(true);
    }

    expect(tabRes.layer).toBeDefined();
    expect(tabRes.layer!.kind).toBe('tab-panel');
    expect(tabRes.layer!.index).toBe(2);
    expect(tabRes.layer!.label).toBe('高级参数');
    const tabRules = new Set(tabRes.analysis.findings.map((f) => f.rule));
    expect(tabRules.has('popover-anchor-misalign')).toBe(false);
    expect(tabRules.has('popover-anchor-gap')).toBe(false);

    expect(Boolean(reportHtmlPath && existsSync(reportHtmlPath))).toBe(true);
    const html = readFileSync(reportHtmlPath!, 'utf8');
    expect(html).toContain('Layer 0 · base');
    expect(html).toContain('Layer 1 · dropdown · 城市选择');
    expect(html).toContain('Layer 2 · tab-panel · 高级参数');
    expect(html).not.toContain('删除账号');
  }, 30_000);

  it('isolates known overlay pixels for base and opened layers, then restores the page for the next layer', async () => {
    const { results } = await scanUrls({
      urls: [`${baseUrl}layers-pixel-isolation`],
      viewports: [VIEWPORT_PRESETS['13inch']],
      captureScreenshots: 'never',
      exploreLayers: true,
      maxLayersPerPage: 4,
      isolateWatermarks: false,
      waitForReady: (page) => page.waitForLoadState('load'),
    });

    const base = results.find((result) => result.layer?.kind === 'base');
    const initialOverlay = results.find((result) => result.layer?.label === '遮挡层');
    const nextLayer = results.find((result) => result.layer?.label === '下一层');

    expect(base).toBeDefined();
    expect(initialOverlay).toBeDefined();
    expect(nextLayer).toBeDefined();

    expect(
      base!.analysis.findings.some(
        (finding) => finding.rule === 'low-contrast-text' && finding.subject.selector === '#base-low-contrast',
      ),
    ).toBe(true);
    expect(
      nextLayer!.analysis.findings.some(
        (finding) => finding.rule === 'low-contrast-text' && finding.subject.selector === '#next-low-contrast',
      ),
    ).toBe(true);
  }, 30_000);

  it.concurrent.each([
    ['csp', 1], ['csp', 2], ['ordinary', 1], ['ordinary', 2],
    ['pseudo', 1], ['pseudo', 2], ['direction', 2], ['radial', 2], ['conic', 2],
    ['gradient-mixed', 2], ['gradient-faint', 2],
    ['gradient', 1], ['gradient', 2], ['gradient-parent', 2], ['empty', 2], ['outside', 2],
    ['menu', 1], ['menu', 2], ['listbox', 2], ['popover', 2], ['behind', 2], ['stacked', 2], ['uncertain', 1],
    ['parent', 1], ['parent', 2], ['sibling', 1], ['sibling', 2], ['clear', 1],
  ] as const)('checks actual pixel isolation for %s with a budget of %i', async (mode, limit) => {
    const restored: string[] = [];
    const { results } = await scanUrls({
      urls: [`${baseUrl}optics/${mode}`],
      waitForReady: (page) => page.waitForLoadState('load'),
      viewports: [VIEWPORT_PRESETS['13inch']],
      captureScreenshots: 'never',
      exploreLayers: true,
      maxLayersPerPage: limit,
      isolateWatermarks: false,
      beforeScan: async (page) => {
        page.on('console', (msg) => {
          if (msg.text().startsWith('restored:')) restored.push(msg.text());
        });
      },
    });
    const dialogs = mode === 'csp' || mode === 'ordinary';
    const scrim = ['parent', 'sibling', 'menu', 'listbox', 'popover', 'uncertain'].includes(mode) ||
      mode.startsWith('gradient');
    const foreground = mode === 'listbox' ? 'dropdown' : mode === 'popover' ? 'popover' :
      mode === 'menu' || mode === 'behind' ? 'menu' : 'dialog';
    const skip = mode === 'csp' ? 'layer-isolation-failed' : scrim ? 'backdrop' : undefined;
    expect(results.map((r) => r.error)).toEqual(Array(limit + 1).fill(undefined));
    expect(results.map((r) => r.layer?.kind)).toEqual(
      ['base', dialogs ? 'dialog' : 'menu', foreground].slice(0, limit + 1),
    );
    expect(results.map((r) => r.opticalSkipReason)).toEqual(
      [skip, skip, mode === 'csp' ? skip : undefined].slice(0, limit + 1),
    );
    expect(results[0].analysis.decisions.map((d) => d.selector)).toContain('#base-blue');
    expect(results[1].analysis.decisions.map((d) => d.selector)).toContain('#blue');
    expect(results[1].analysis.findings.filter((f) => f.subject.selector === '#blue' && f.opticalMetrics)).toEqual([]);
    const contrast = results.flatMap((r) => r.analysis.findings
      .filter((f) => f.rule === 'low-contrast-text').map((f) => f.subject.selector));
    expect(contrast).toEqual([
      ...(!skip ? ['#page', '#weak'] : []),
      ...(limit === 2 && mode !== 'csp' ? ['#details'] : []),
    ]);
    expect(restored).toEqual(Array(scrim ? limit - 1 : limit + 1).fill('restored:1:0:0'));
  }, 30_000);

  it('falls back to precise layer pixel cleanup when primary restoration fails', async () => {
    let restoreCalls = 0;
    let primaryRestoreFailed = false;
    let stylePresentBeforeNextLayer = false;

    const { results } = await scanUrls({
      urls: [`${baseUrl}layers-pixel-isolation`],
      viewports: [VIEWPORT_PRESETS['13inch']],
      captureScreenshots: 'never',
      exploreLayers: true,
      maxLayersPerPage: 4,
      isolateWatermarks: false,
      waitForReady: (page) => page.waitForLoadState('load'),
      beforeScan: async (page) => {
        const originalEvaluate = page.evaluate.bind(page);
        page.evaluate = ((pageFunction: unknown, arg?: unknown) => {
          const functionName = typeof pageFunction === 'function' ? pageFunction.name : '';
          if (functionName === 'restoreOtherOverlaySurfacesInBrowser') {
            restoreCalls += 1;
            if (restoreCalls === 2) {
              primaryRestoreFailed = true;
              return Promise.reject(new Error('forced primary layer restore failure')) as never;
            }
          }
          const result = originalEvaluate(pageFunction as never, arg as never);
          if (functionName === 'locateOpenedLayerSurfaceInBrowser' && primaryRestoreFailed) {
            return result.then(async (value) => {
              stylePresentBeforeNextLayer =
                (await page.locator('style[data-lrp-layer-pixel-shield]').count()) > 0;
              return value;
            }) as never;
          }
          return result;
        }) as typeof page.evaluate;
      },
    });

    expect(restoreCalls).toBeGreaterThanOrEqual(2);
    expect(primaryRestoreFailed).toBe(true);
    expect(stylePresentBeforeNextLayer).toBe(false);
    expect(results.some((result) => result.layer?.label === '下一层')).toBe(true);
  }, 30_000);

  it('handles initial visible dialog isolation, nested submenu LIFO discovery, option>button deduplication, strict trigger filtering, and non-Escape recovery', async () => {
    const advOutDir = resolve(tempOutDir, 'layers-advanced');
    const { results } = await scanUrls({
      urls: [`${baseUrl}layers-advanced`],
      viewports: [VIEWPORT_PRESETS['13inch']],
      outDir: advOutDir,
      captureScreenshots: 'never',
      exploreLayers: true,
      maxLayersPerPage: 10,
      waitForReady: (page) => page.waitForLoadState('load'),
    });

    const baseRes = results.find((r) => r.layer?.kind === 'base');
    expect(baseRes).toBeDefined();
    expect(baseRes!.analysis.decisions.some((d) => d.selector.includes('base-underlying-a'))).toBe(true);
    expect(baseRes!.analysis.decisions.some((d) => d.selector.includes('init-dialog-btn'))).toBe(false);

    const initDialogRes = results.find((r) => r.layer?.kind === 'dialog' && r.layer.label === '初始公告弹窗');
    expect(initDialogRes).toBeDefined();
    expect(initDialogRes!.analysis.decisions.some((d) => d.selector.includes('init-dialog-btn'))).toBe(true);

    const outerMenuRes = results.find((r) => r.layer?.label === '视图菜单');
    const innerSubRes = results.find((r) => r.layer?.label === '更多列设置');
    expect(outerMenuRes).toBeDefined();
    expect(innerSubRes).toBeDefined();
    expect(outerMenuRes!.layer!.kind).toBe('menu');
    expect(innerSubRes!.layer!.kind).toBe('menu');
    expect(innerSubRes!.analysis.decisions.some((d) => d.label.includes('显示编号'))).toBe(true);

    const optBtnRes = results.find((r) => r.layer?.label === '模板选择');
    expect(optBtnRes).toBeDefined();
    expect(optBtnRes!.analysis.decisions.filter((d) => d.kind === 'control')).toHaveLength(2);

    const stubbornRes = results.find((r) => r.layer?.label === '筛选条件');
    const afterStubbornRes = results.find((r) => r.layer?.label === '排序方式');
    expect(stubbornRes).toBeDefined();
    expect(afterStubbornRes).toBeDefined();
    expect(afterStubbornRes!.analysis.decisions.some((d) => d.label.includes('按时间'))).toBe(true);

    const exploredLabels = results.map((r) => r.layer?.label ?? '');
    expect(exploredLabels).not.toContain('通用弹层按钮');
    expect(exploredLabels).not.toContain('Archive 项目');
    expect(exploredLabels).not.toContain('重置全部');
    expect(exploredLabels).not.toContain('Apply Changes');
    expect(exploredLabels).not.toContain('确认发布');
  }, 30_000);

  it('isolates alertdialog inside <main> from base layer and keeps initially visible nested dialog > menu strictly disjoint', async () => {
    const nestedInitialServer = createServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html><html lang="zh-CN"><head><meta charset="utf-8" /><title>AlertDialog & Nested Initial Overlay Fixture</title><style>
        * { box-sizing: border-box; font-family: -apple-system, sans-serif; }
        body { margin: 0; padding: 24px; background: #f8fafc; } main { max-width: 960px; margin: 0 auto; position: relative; }
        .btn { height: 36px; border: 1px solid #2563eb; border-radius: 6px; background: #2563eb; color: #fff; padding: 0 14px; }
        .alert-box { position: fixed; left: 40px; top: 140px; width: 280px; background: #fff; border: 1px solid #dc2626; border-radius: 8px; padding: 12px; z-index: 40; }
        .dialog-box { position: fixed; right: 40px; top: 140px; width: 320px; background: #fff; border: 1px solid #94a3b8; border-radius: 8px; padding: 14px; z-index: 50; }
        .nested-menu { margin-top: 10px; border: 1px solid #cbd5e1; border-radius: 6px; padding: 6px; background: #f8fafc; }
        .menu-item { height: 30px; display: flex; align-items: center; padding: 0 8px; margin-bottom: 4px; background: #fff; border-radius: 4px; }
      </style></head><body><main>
        <div style="display:flex; gap:12px;"><button type="button" class="btn" data-testid="main-base-btn">主页面按钮</button></div>
        <div role="alertdialog" aria-label="系统警告弹窗" class="alert-box"><button type="button" class="btn" data-testid="alertdialog-action">了解风险</button></div>
        <div role="dialog" aria-label="嵌套菜单弹窗" class="dialog-box">
          <button type="button" class="btn" data-testid="outer-dialog-btn">弹窗操作</button>
          <div role="menu" aria-label="内嵌可见菜单" class="nested-menu">
            <div role="menuitem" class="menu-item" data-testid="nested-menu-item-1">菜单项甲</div>
            <div role="menuitem" class="menu-item" data-testid="nested-menu-item-2">菜单项乙</div>
          </div>
        </div>
      </main></body></html>`);
    });

    await new Promise<void>((r) => nestedInitialServer.listen(0, '127.0.0.1', () => r()));
    const addr = nestedInitialServer.address();
    if (!addr || typeof addr === 'string') throw new Error('failed to bind nested fixture server');
    const url = `http://127.0.0.1:${addr.port}/`;

    try {
      const { results } = await scanUrls({
        urls: [url],
        viewports: [VIEWPORT_PRESETS['13inch']],
        captureScreenshots: 'never',
        exploreLayers: true,
        maxLayersPerPage: 8,
        waitForReady: (page) => page.waitForLoadState('load'),
      });

      const baseRes = results.find((r) => r.layer?.kind === 'base');
      const alertRes = results.find((r) => r.layer?.kind === 'dialog' && r.layer.label === '系统警告弹窗');
      const outerDialogRes = results.find((r) => r.layer?.kind === 'dialog' && r.layer.label === '嵌套菜单弹窗');
      const nestedMenuRes = results.find((r) => r.layer?.kind === 'menu' && r.layer.label === '内嵌可见菜单');

      expect(baseRes).toBeDefined();
      expect(alertRes).toBeDefined();
      expect(outerDialogRes).toBeDefined();
      expect(nestedMenuRes).toBeDefined();

      expect(baseRes!.analysis.decisions.some((d) => d.selector.includes('main-base-btn'))).toBe(true);
      expect(baseRes!.analysis.decisions.some((d) => d.selector.includes('alertdialog-action'))).toBe(false);
      expect(baseRes!.analysis.decisions.some((d) => d.selector.includes('outer-dialog-btn'))).toBe(false);
      expect(baseRes!.analysis.decisions.some((d) => d.selector.includes('nested-menu-item-1'))).toBe(false);

      expect(alertRes!.analysis.decisions.some((d) => d.selector.includes('alertdialog-action'))).toBe(true);
      expect(outerDialogRes!.analysis.decisions.some((d) => d.selector.includes('outer-dialog-btn'))).toBe(true);
      expect(outerDialogRes!.analysis.decisions.some((d) => d.selector.includes('nested-menu-item-1'))).toBe(false);
      expect(outerDialogRes!.analysis.decisions.some((d) => d.selector.includes('nested-menu-item-2'))).toBe(false);

      expect(nestedMenuRes!.analysis.decisions.some((d) => d.selector.includes('nested-menu-item-1'))).toBe(true);
      expect(nestedMenuRes!.analysis.decisions.some((d) => d.selector.includes('nested-menu-item-2'))).toBe(true);
    } finally {
      await new Promise<void>((r) => nestedInitialServer.close(() => r()));
    }
  }, 30_000);
});
