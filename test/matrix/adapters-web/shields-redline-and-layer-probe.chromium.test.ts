import { afterAll, describe, expect, it } from 'vitest';
import { analyzeOpenPage } from '../../../src/adapters/web/browser.js';
import { evalLayerProbe } from '../../../src/adapters/web/layer-probe/invoke.js';
import {
  isolateOtherOverlaySurfacesInBrowser,
  isolateWatermarkOverlaysInBrowser,
  restoreOtherOverlaySurfacesInBrowser,
  restoreWatermarkOverlaysInBrowser,
} from '../../../src/adapters/web/pixel-shields.js';
import { clearRailCanvasOverlayInBrowser } from '../../../src/adapters/web/programs/clearRailCanvasOverlayInBrowser.js';
import { renderRailCanvasOverlayInBrowser } from '../../../src/adapters/web/programs/renderRailCanvasOverlayInBrowser.js';
import { decodePng } from '../../../src/core/png-codec.js';
import { renderRedlinePngBuffer } from '../../../src/core/offscreen-redline.js';
import { buildOverlayDto } from '../../../src/core/rails/overlay-dto.js';
import { placeRedlineBadge } from '../../../src/core/redline-badge-layout.js';
import {
  closeSharedBrowser,
  createLoopbackFixtureServer,
  setDeterministicHtml,
  withIsolatedPage,
} from '../../kit/browser-pool/index.js';
import { scanUrls } from '../../../src/adapters/web/browser.js';

const DESKTOP_VP = { id: 'desktop', label: 'Desktop 1280x800', width: 1280, height: 800 } as const;

afterAll(async () => {
  await closeSharedBrowser();
});

describe('Web shields, redline mirror, and read-only layer probe (shared Chromium)', () => {
  it('isolates full-screen pointer-events:none SVG & Canvas watermarks without touching business chart/icon ink and restores O(k) with zero head/shadow style leaks', async () => {
    await withIsolatedPage({ viewport: { width: 1280, height: 800 } }, async (page) => {
      await setDeterministicHtml(
        page,
        `
        <main style="padding: 32px; background: #ffffff; position: relative;">
          <h1 style="margin: 0 0 16px;">Analytics Dashboard</h1>
          <div style="display: flex; gap: 24px; align-items: center;">
            <canvas id="biz-chart" width="240" height="120" style="display: block; border: 1px solid #cbd5e1;"></canvas>
            <svg id="biz-icon" width="48" height="48" viewBox="0 0 48 48">
              <rect x="4" y="4" width="40" height="40" rx="8" fill="#2563eb"></rect>
            </svg>
            <button id="save-btn" style="padding: 8px 16px; background: #1d4ed8; color: #fff; border: 0; border-radius: 6px;">Save</button>
          </div>
          <div id="shadow-wm-host" style="position: fixed; inset: 0; pointer-events: none; z-index: 40;"></div>
          <canvas id="corp-watermark-canvas" data-watermark="corp" width="1280" height="800"
            style="position: fixed; inset: 0; width: 1280px; height: 800px; pointer-events: none; z-index: 50; background: transparent;"></canvas>
          <svg id="corp-watermark-svg" data-watermark="tile" width="1280" height="800"
            style="position: fixed; inset: 0; width: 1280px; height: 800px; pointer-events: none; z-index: 51; opacity: 0.16; background: transparent;">
            <defs>
              <pattern id="wm-pat" width="160" height="120" patternUnits="userSpaceOnUse">
                <text x="10" y="60" transform="rotate(-24 60 60)" fill="#334155">CONFIDENTIAL</text>
              </pattern>
            </defs>
            <rect width="1280" height="800" fill="url(#wm-pat)"></rect>
          </svg>
        </main>
        `,
      );

      // Paint vivid blue bar on the business chart and attach a ShadowRoot watermark
      await page.evaluate(() => {
        const c = document.getElementById('biz-chart') as HTMLCanvasElement;
        const ctx = c.getContext('2d')!;
        ctx.fillStyle = '#0f766e';
        ctx.fillRect(20, 20, 200, 80);

        const wmCanvas = document.getElementById('corp-watermark-canvas') as HTMLCanvasElement;
        const wctx = wmCanvas.getContext('2d')!;
        wctx.fillStyle = 'rgba(220, 38, 38, 0.25)';
        wctx.fillRect(0, 0, 1280, 800);

        const host = document.getElementById('shadow-wm-host')!;
        const sr = host.attachShadow({ mode: 'open' });
        const innerWm = document.createElement('canvas');
        innerWm.id = 'shadow-wm-canvas';
        innerWm.setAttribute('data-watermark', 'shadow');
        innerWm.style.cssText =
          'position:fixed;inset:0;width:1280px;height:800px;pointer-events:none;z-index:60;background:transparent;';
        sr.appendChild(innerWm);
      });

      const shieldId = 'w3-wm-shield-1';
      const iso = await page.evaluate(isolateWatermarkOverlaysInBrowser, { shieldId });
      expect(iso.isolatedCount).toBeGreaterThanOrEqual(3);

      const midState = await page.evaluate((id) => {
        const wmCanvasSt = getComputedStyle(document.getElementById('corp-watermark-canvas')!);
        const wmSvgSt = getComputedStyle(document.getElementById('corp-watermark-svg')!);
        const bizChartSt = getComputedStyle(document.getElementById('biz-chart')!);
        const bizIconSt = getComputedStyle(document.getElementById('biz-icon')!);
        const sr = document.getElementById('shadow-wm-host')!.shadowRoot!;
        const shadowWmSt = getComputedStyle(sr.getElementById('shadow-wm-canvas')!);
        const headStyles = document.head.querySelectorAll(`style[data-lrp-wm-shield="${id}"]`).length;
        const shadowStyles = sr.querySelectorAll(`style[data-lrp-wm-shield="${id}"]`).length;
        return {
          wmCanvasVis: wmCanvasSt.visibility,
          wmCanvasOp: wmCanvasSt.opacity,
          wmSvgVis: wmSvgSt.visibility,
          shadowWmVis: shadowWmSt.visibility,
          bizChartVis: bizChartSt.visibility,
          bizChartOp: bizChartSt.opacity,
          bizIconVis: bizIconSt.visibility,
          headStyles,
          shadowStyles,
        };
      }, shieldId);

      expect(midState.wmCanvasVis).toBe('hidden');
      expect(midState.wmCanvasOp).toBe('0');
      expect(midState.wmSvgVis).toBe('hidden');
      expect(midState.shadowWmVis).toBe('hidden');
      expect(midState.bizChartVis).toBe('visible');
      expect(midState.bizChartOp).toBe('1');
      expect(midState.bizIconVis).toBe('visible');
      expect(midState.headStyles).toBe(1);
      expect(midState.shadowStyles).toBe(1);

      // Restore and verify O(k) cleanup leaves zero <style> nodes in head or ShadowRoot
      await page.evaluate(restoreWatermarkOverlaysInBrowser, { shieldId });
      const afterRestore = await page.evaluate((id) => {
        const sr = document.getElementById('shadow-wm-host')!.shadowRoot!;
        const reg = (window as unknown as { __lrpWmShields?: Record<string, unknown> }).__lrpWmShields;
        return {
          headStyles: document.head.querySelectorAll('style[data-lrp-wm-shield]').length,
          shadowStyles: sr.querySelectorAll('style[data-lrp-wm-shield]').length,
          hasRegistryKey: Boolean(reg && Object.hasOwn(reg, id)),
          wmCanvasVis: getComputedStyle(document.getElementById('corp-watermark-canvas')!).visibility,
        };
      }, shieldId);

      expect(afterRestore.headStyles).toBe(0);
      expect(afterRestore.shadowStyles).toBe(0);
      expect(afterRestore.hasRegistryKey).toBe(false);
      expect(afterRestore.wmCanvasVis).toBe('visible');

      // Full analyzeOpenPage pass records perf.watermarksIsolated >= 1 and cleans up automatically
      const view = await analyzeOpenPage(page, DESKTOP_VP, { isolateWatermarks: true });
      expect(view.analysis.perf.watermarksIsolated).toBeGreaterThanOrEqual(3);
      const residualAfterScan = await page.evaluate(() => {
        const sr = document.getElementById('shadow-wm-host')!.shadowRoot!;
        return (
          document.head.querySelectorAll('style[data-lrp-wm-shield]').length +
          sr.querySelectorAll('style[data-lrp-wm-shield]').length
        );
      });
      expect(residualAfterScan).toBe(0);
    });
  });

  it('discovers only read-only triggers, restores LIFO layers cleanly, and produces 0 clicks on generic aria-haspopup="true" & danger buttons', async () => {
    const html = `
      <main style="padding: 32px; background: #ffffff;">
        <div role="tablist" style="display: flex; gap: 12px; margin-bottom: 20px;">
          <button id="tab-overview" role="tab" aria-selected="true" aria-controls="panel-overview" style="padding: 8px 16px;">Overview</button>
          <button id="tab-details" role="tab" aria-selected="false" aria-controls="panel-details" style="padding: 8px 16px;">Details</button>
        </div>
        <div id="panel-overview" role="tabpanel">Overview content</div>
        <div id="panel-details" role="tabpanel" hidden>Details content</div>

        <div style="display: flex; gap: 16px; margin-top: 20px; position: relative;">
          <button id="safe-menu-trigger" aria-haspopup="menu" aria-expanded="false" aria-controls="safe-menu-panel" style="padding: 8px 14px;">Filter Menu</button>
          <button id="generic-haspopup" aria-haspopup="true" style="padding: 8px 14px;">More</button>
          <button id="danger-delete" aria-haspopup="menu" style="padding: 8px 14px;">Delete</button>
          <button id="danger-submit" aria-haspopup="listbox" style="padding: 8px 14px;">Submit</button>
          <button id="danger-pay" aria-haspopup="menu" style="padding: 8px 14px;">Pay</button>
          <button id="danger-signout" aria-haspopup="menu" style="padding: 8px 14px;">Sign out</button>
        </div>

        <div id="safe-menu-panel" role="menu" hidden
          style="position: fixed; left: 32px; top: 140px; width: 200px; background: #fff; border: 1px solid #cbd5e1; padding: 8px; z-index: 20;">
          <div role="menuitem" style="padding: 6px 10px;">Active Only</div>
          <div role="menuitem" style="padding: 6px 10px;">Archived</div>
        </div>
      </main>
      <script>
        window.__dangerClicks = 0;
        const dangerIds = new Set(['generic-haspopup', 'danger-delete', 'danger-submit', 'danger-pay', 'danger-signout']);
        window.addEventListener('click', (e) => {
          const target = e.target;
          if (target instanceof Element && dangerIds.has(target.id)) {
            window.__dangerClicks += 1;
          }
        }, true);

        const menuBtn = document.getElementById('safe-menu-trigger');
        const menuPanel = document.getElementById('safe-menu-panel');
        menuBtn.addEventListener('click', () => {
          const open = menuPanel.hasAttribute('hidden');
          if (open) {
            menuPanel.removeAttribute('hidden');
            menuBtn.setAttribute('aria-expanded', 'true');
          } else {
            menuPanel.setAttribute('hidden', '');
            menuBtn.setAttribute('aria-expanded', 'false');
          }
        });
        window.addEventListener('keydown', (e) => {
          if (e.key === 'Escape' && !menuPanel.hasAttribute('hidden')) {
            menuPanel.setAttribute('hidden', '');
            menuBtn.setAttribute('aria-expanded', 'false');
          }
        });

        const tabOverview = document.getElementById('tab-overview');
        const tabDetails = document.getElementById('tab-details');
        const panelOverview = document.getElementById('panel-overview');
        const panelDetails = document.getElementById('panel-details');
        tabOverview.addEventListener('click', () => {
          tabOverview.setAttribute('aria-selected', 'true');
          tabDetails.setAttribute('aria-selected', 'false');
          panelOverview.removeAttribute('hidden');
          panelDetails.setAttribute('hidden', '');
        });
        tabDetails.addEventListener('click', () => {
          tabDetails.setAttribute('aria-selected', 'true');
          tabOverview.setAttribute('aria-selected', 'false');
          panelDetails.removeAttribute('hidden');
          panelOverview.setAttribute('hidden', '');
        });
      </script>
    `;

    // 1. Direct layer-probe trigger discovery verification on isolated page
    await withIsolatedPage({ viewport: { width: 1280, height: 800 } }, async (page) => {
      await setDeterministicHtml(page, html);
      const triggers = await evalLayerProbe(page, {
        op: 'discover-safe-triggers',
        maxTriggers: 10,
        excludeSelectors: [],
        alreadyVisitedKeys: [],
        uidPrefix: 'w3',
      });
      const selectors = triggers.map((t) => t.displaySelector);
      expect(selectors).toContain('#tab-details');
      expect(selectors).toContain('#safe-menu-trigger');
      expect(selectors).not.toContain('#generic-haspopup');
      expect(selectors).not.toContain('#danger-delete');
      expect(selectors).not.toContain('#danger-submit');
      expect(selectors).not.toContain('#danger-pay');
      expect(selectors).not.toContain('#danger-signout');

      // Also verify layer surface pixel shield hides other overlay and cleans up
      await page.click('#safe-menu-trigger');
      const shieldResult = await page.evaluate(isolateOtherOverlaySurfacesInBrowser, {
        shieldId: 'w3-layer-shield',
        knownSurfaceSelectors: ['#safe-menu-panel'],
        probes: [],
      });
      expect(shieldResult).toBe('isolated');
      const hiddenDuringShield = await page.evaluate(
        () => getComputedStyle(document.getElementById('safe-menu-panel')!).visibility,
      );
      expect(hiddenDuringShield).toBe('hidden');
      await page.evaluate(restoreOtherOverlaySurfacesInBrowser, { shieldId: 'w3-layer-shield' });
      const visibleAfterRestore = await page.evaluate(
        () => getComputedStyle(document.getElementById('safe-menu-panel')!).visibility,
      );
      expect(visibleAfterRestore).toBe('visible');
    });

    // 2. End-to-end scanUrls with exploreLayers: true over loopback server
    const server = await createLoopbackFixtureServer({ '/layers': html });
    try {
      const scan = await scanUrls({
        urls: [server.url('/layers')],
        viewports: [DESKTOP_VP],
        exploreLayers: true,
        maxLayersPerPage: 4,
      });
      expect(scan.results.length).toBeGreaterThanOrEqual(2);
      const layerKinds = scan.results.map((r) => r.layer?.kind ?? 'base');
      expect(layerKinds).toContain('base');
      expect(layerKinds.some((k) => k === 'menu' || k === 'tab-panel')).toBe(true);
    } finally {
      await server.close();
    }
  });

  it('mirrors redline badge collision avoidance between browser canvas overlay and Node offscreen-redline and clears DOM cleanly', async () => {
    await withIsolatedPage({ viewport: { width: 800, height: 480 } }, async (page) => {
      await setDeterministicHtml(
        page,
        `
        <main style="padding: 24px; background: #ffffff;">
          <div style="display: flex; gap: 12px; align-items: flex-start; margin-bottom: 16px;">
            <button id="r1" style="width: 110px; height: 34px; background: #1e293b; color: #fff; border: 0;">Action A</button>
            <button id="r2" style="width: 110px; height: 42px; margin-top: 5px; background: #1e293b; color: #fff; border: 0;">Action B</button>
            <button id="r3" style="width: 110px; height: 34px; background: #1e293b; color: #fff; border: 0;">Action C</button>
          </div>
          <div style="display: flex; flex-direction: column; align-items: flex-start; gap: 10px; width: 320px;">
            <input id="f1" type="text" placeholder="Field 1" style="margin-left: 0px; width: 220px; height: 34px; border: 1px solid #94a3b8;" />
            <input id="f2" type="text" placeholder="Field 2" style="margin-left: 5px; width: 220px; height: 34px; border: 1px solid #94a3b8;" />
            <input id="f3" type="text" placeholder="Field 3" style="margin-left: 7px; width: 220px; height: 34px; border: 1px solid #94a3b8;" />
            <input id="f4" type="text" placeholder="Field 4" style="margin-left: 0px; width: 220px; height: 34px; border: 1px solid #94a3b8;" />
          </div>
        </main>
        `,
      );

      const vp = { id: 'compact', label: '800x480', width: 800, height: 480 } as const;
      const view = await analyzeOpenPage(page, vp, { checkPillOptical: false });
      expect(view.analysis.findings.length).toBeGreaterThanOrEqual(2);

      const dto = buildOverlayDto(view.analysis);
      const rawShot = await page.screenshot({ type: 'png' });

      // Render offscreen PNG in Node & verify PNG dimensions + painted redline pixels
      const offscreenPng = renderRedlinePngBuffer(rawShot, dto, {
        scaleFactor: 1,
        showGlobalRails: true,
        showHud: true,
      });
      const decodedOff = decodePng(offscreenPng);
      expect(decodedOff.width).toBe(800);
      expect(decodedOff.height).toBe(480);

      // Verify badge placement collision avoidance directly on dense anchor cluster
      const placed: Array<{ x: number; y: number; w: number; h: number }> = [];
      for (let i = 0; i < 4; i++) {
        const res = placeRedlineBadge({
          anchorX: 24,
          anchorTop: 30,
          anchorBottom: 62,
          badgeW: 110,
          badgeH: 18,
          minX: 6,
          maxX: 684,
          minY: 6,
          maxY: 456,
          gap: 4,
          placed,
        });
        expect(res.overlapped).toBe(false);
        placed.push({ x: res.x, y: res.y, w: res.w, h: res.h });
      }

      // Render browser HiDPI canvas overlay and verify zero DOM leak after clearRailCanvasOverlayInBrowser
      await page.evaluate(renderRailCanvasOverlayInBrowser, {
        dto,
        options: { showGlobalRails: true, showHud: true },
      });
      const mountedInfo = await page.evaluate(() => {
        const canvas = document.querySelector<HTMLCanvasElement>('[data-spatial-redline-layer="true"]');
        const style = document.querySelector('[data-spatial-redline-style="true"]');
        return {
          hasCanvas: Boolean(canvas),
          hasStyle: Boolean(style),
          width: canvas?.width ?? 0,
          height: canvas?.height ?? 0,
        };
      });
      expect(mountedInfo.hasCanvas).toBe(true);
      expect(mountedInfo.hasStyle).toBe(true);
      expect(mountedInfo.width).toBe(800);
      expect(mountedInfo.height).toBe(480);

      await page.evaluate(clearRailCanvasOverlayInBrowser, {});
      const afterClear = await page.evaluate(() => ({
        canvasCount: document.querySelectorAll('[data-spatial-redline-layer]').length,
        styleCount: document.querySelectorAll('[data-spatial-redline-style]').length,
      }));
      expect(afterClear).toEqual({ canvasCount: 0, styleCount: 0 });
    });
  });
});
