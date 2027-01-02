import { afterAll, describe, expect, it } from 'vitest';
import { analyzeOpenPage } from '../../../src/adapters/web/browser.js';
import { evalLayerProbe } from '../../../src/adapters/web/layer-probe/invoke.js';
import {
  isolateOtherOverlaySurfacesInBrowser,
  isolateWatermarkOverlaysInBrowser,
  restoreOtherOverlaySurfacesInBrowser,
  restoreWatermarkOverlaysInBrowser,
} from '../../../src/adapters/web/pixel-shields.js';
import {
  createTargetDeadline,
  newTimings,
} from '../../../src/adapters/web/scan/budget.js';
import { trackMainDocument } from '../../../src/adapters/web/scan/document.js';
import { explorePageLayers } from '../../../src/adapters/web/scan/layers.js';
import type { LayerAttempt, ScanView } from '../../../src/core/types/scan.js';
import {
  closeSharedBrowser,
  setDeterministicHtml,
  withIsolatedPage,
} from '../../kit/browser-pool/index.js';

const DESKTOP_VP = { id: 'desktop', label: 'Desktop 1280x800', width: 1280, height: 800 } as const;

afterAll(async () => {
  await closeSharedBrowser();
});

describe('Web shields and read-only multi-layer LIFO probe (shared Chromium)', () => {
  it('isolates full-screen pointer-events:none SVG, Canvas & ShadowRoot watermarks without touching business chart/icon ink and restores O(k) with zero residual styles', async () => {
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
        const sr = document.getElementById('shadow-wm-host')!.shadowRoot!;
        return {
          wmCanvasVis: getComputedStyle(document.getElementById('corp-watermark-canvas')!).visibility,
          wmCanvasOp: getComputedStyle(document.getElementById('corp-watermark-canvas')!).opacity,
          wmSvgVis: getComputedStyle(document.getElementById('corp-watermark-svg')!).visibility,
          shadowWmVis: getComputedStyle(sr.getElementById('shadow-wm-canvas')!).visibility,
          bizChartVis: getComputedStyle(document.getElementById('biz-chart')!).visibility,
          bizChartOp: getComputedStyle(document.getElementById('biz-chart')!).opacity,
          bizIconVis: getComputedStyle(document.getElementById('biz-icon')!).visibility,
          headStyles: document.head.querySelectorAll(`style[data-lrp-wm-shield="${id}"]`).length,
          shadowStyles: sr.querySelectorAll(`style[data-lrp-wm-shield="${id}"]`).length,
        };
      }, shieldId);

      expect(midState).toEqual({
        wmCanvasVis: 'hidden',
        wmCanvasOp: '0',
        wmSvgVis: 'hidden',
        shadowWmVis: 'hidden',
        bizChartVis: 'visible',
        bizChartOp: '1',
        bizIconVis: 'visible',
        headStyles: 1,
        shadowStyles: 1,
      });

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

      expect(afterRestore).toEqual({
        headStyles: 0,
        shadowStyles: 0,
        hasRegistryKey: false,
        wmCanvasVis: 'visible',
      });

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

  it('discovers combobox/listbox/menu/tab/aria-controls triggers, enforces LIFO restoration to exact baseline DOM state, and guarantees 0 capture events on generic aria-haspopup="true" and danger buttons', async () => {
    const html = `
      <main style="padding: 32px; background: #ffffff;">
        <div role="tablist" style="display: flex; gap: 12px; margin-bottom: 20px;">
          <button id="tab-overview" role="tab" aria-selected="true" aria-controls="panel-overview" style="padding: 8px 16px;">Overview</button>
          <button id="tab-details" role="tab" aria-selected="false" aria-controls="panel-details" style="padding: 8px 16px;">Details</button>
        </div>
        <div id="panel-overview" role="tabpanel">Overview content</div>
        <div id="panel-details" role="tabpanel" hidden>Details content</div>

        <div style="display: flex; flex-wrap: wrap; gap: 12px; margin-top: 20px; position: relative;">
          <button id="safe-menu-trigger" aria-haspopup="menu" aria-expanded="false" aria-controls="safe-menu-panel" style="padding: 8px 14px;">Filter Menu</button>
          <button id="safe-combobox" role="combobox" aria-expanded="false" aria-controls="safe-listbox" style="padding: 8px 14px;">Status Combo</button>
          <button id="safe-listbox-trigger" aria-haspopup="listbox" aria-expanded="false" aria-controls="safe-view-listbox" style="padding: 8px 14px;">Select View</button>
          <button id="safe-controls-only" aria-expanded="false" aria-controls="safe-quick-menu" style="padding: 8px 14px;">Quick Menu</button>
          <button id="generic-haspopup" aria-haspopup="true" style="padding: 8px 14px;">More</button>
          <button id="danger-delete" aria-haspopup="menu" style="padding: 8px 14px;">Delete</button>
          <button id="danger-submit" aria-haspopup="listbox" style="padding: 8px 14px;">Submit</button>
          <button id="danger-pay" aria-haspopup="menu" style="padding: 8px 14px;">Pay</button>
          <button id="danger-signout" aria-haspopup="menu" style="padding: 8px 14px;">Sign out</button>
        </div>

        <div id="safe-menu-panel" role="menu" hidden
          style="position: fixed; left: 32px; top: 150px; width: 200px; background: #fff; border: 1px solid #cbd5e1; padding: 8px; z-index: 20;">
          <div role="menuitem" style="padding: 6px 10px;">Active Only</div>
          <div role="menuitem" style="padding: 6px 10px;">Archived</div>
        </div>

        <div id="safe-listbox" role="listbox" hidden
          style="position: fixed; left: 260px; top: 150px; width: 200px; background: #fff; border: 1px solid #cbd5e1; padding: 8px; z-index: 21;">
          <div role="option" style="padding: 6px 10px;">Compact</div>
          <div role="option" style="padding: 6px 10px;">Comfortable</div>
        </div>

        <div id="safe-view-listbox" role="listbox" hidden
          style="position: fixed; left: 480px; top: 150px; width: 200px; background: #fff; border: 1px solid #cbd5e1; padding: 8px; z-index: 22;">
          <div role="option" style="padding: 6px 10px;">Board</div>
          <div role="option" style="padding: 6px 10px;">Table</div>
        </div>

        <div id="safe-quick-menu" role="menu" hidden
          style="position: fixed; left: 700px; top: 150px; width: 200px; background: #fff; border: 1px solid #cbd5e1; padding: 8px; z-index: 23;">
          <div role="menuitem" style="padding: 6px 10px;">Refresh</div>
          <div role="menuitem" style="padding: 6px 10px;">Export CSV</div>
        </div>
      </main>
      <script>
        window.__dangerEvents = { click: 0, mousedown: 0, pointerdown: 0 };
        const dangerIds = new Set(['generic-haspopup', 'danger-delete', 'danger-submit', 'danger-pay', 'danger-signout']);
        for (const evType of ['click', 'mousedown', 'pointerdown']) {
          window.addEventListener(evType, (e) => {
            const target = e.target;
            if (target instanceof Element && dangerIds.has(target.id)) {
              window.__dangerEvents[evType] += 1;
            }
          }, true);
        }

        const bindPopup = (triggerId, panelId, ignoreEscape) => {
          const btn = document.getElementById(triggerId);
          const panel = document.getElementById(panelId);
          btn.addEventListener('click', () => {
            const open = panel.hasAttribute('hidden');
            if (open) {
              panel.removeAttribute('hidden');
              btn.setAttribute('aria-expanded', 'true');
            } else {
              panel.setAttribute('hidden', '');
              btn.setAttribute('aria-expanded', 'false');
            }
          });
          if (!ignoreEscape) {
            window.addEventListener('keydown', (e) => {
              if (e.key === 'Escape' && !panel.hasAttribute('hidden')) {
                panel.setAttribute('hidden', '');
                btn.setAttribute('aria-expanded', 'false');
              }
            });
          }
        };

        // safe-menu-trigger closes via Escape; safe-combobox closes via original trigger re-click fallback!
        bindPopup('safe-menu-trigger', 'safe-menu-panel', false);
        bindPopup('safe-combobox', 'safe-listbox', true);
        bindPopup('safe-listbox-trigger', 'safe-view-listbox', false);
        bindPopup('safe-controls-only', 'safe-quick-menu', false);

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

    await withIsolatedPage({ viewport: { width: 1280, height: 800 } }, async (page) => {
      await setDeterministicHtml(page, html);

      // 1. Verify all 5 read-only trigger classes are discovered and all generic/danger buttons excluded
      const triggers = await evalLayerProbe(page, {
        op: 'discover-safe-triggers',
        maxTriggers: 12,
        excludeSelectors: [],
        alreadyVisitedKeys: [],
        uidPrefix: 'w3',
      });
      const selectors = triggers.map((t) => t.displaySelector);
      expect(selectors).toContain('#tab-details');
      expect(selectors).toContain('#safe-menu-trigger');
      expect(selectors).toContain('#safe-combobox');
      expect(selectors).toContain('#safe-listbox-trigger');
      expect(selectors).toContain('#safe-controls-only');
      expect(selectors).not.toContain('#generic-haspopup');
      expect(selectors).not.toContain('#danger-delete');
      expect(selectors).not.toContain('#danger-submit');
      expect(selectors).not.toContain('#danger-pay');
      expect(selectors).not.toContain('#danger-signout');

      // 2. Verify layer surface pixel shield hides other overlays and restores visibility cleanly
      await page.click('#safe-menu-trigger');
      const shieldResult = await page.evaluate(isolateOtherOverlaySurfacesInBrowser, {
        shieldId: 'w3-layer-shield',
        knownSurfaceSelectors: ['#safe-menu-panel'],
        probes: [],
      });
      expect(shieldResult).toBe('isolated');
      expect(
        await page.evaluate(() => getComputedStyle(document.getElementById('safe-menu-panel')!).visibility),
      ).toBe('hidden');
      await page.evaluate(restoreOtherOverlaySurfacesInBrowser, { shieldId: 'w3-layer-shield' });
      expect(
        await page.evaluate(() => getComputedStyle(document.getElementById('safe-menu-panel')!).visibility),
      ).toBe('visible');
      await page.keyboard.press('Escape');

      // 3. Run real explorePageLayers on this live page and prove LIFO restoration + zero danger clicks!
      const base = await analyzeOpenPage(page, DESKTOP_VP, { checkPillOptical: false });
      const main = trackMainDocument(page);
      const deadline = createTargetDeadline(15_000, performance.now());
      const timings = newTimings();
      const results: ScanView[] = [base];
      const attempts: LayerAttempt[] = [];
      let reloadCount = 0;

      try {
        await explorePageLayers({
          page,
          vp: DESKTOP_VP,
          main,
          base,
          options: {
            urls: ['about:blank'],
            viewports: [DESKTOP_VP],
            exploreLayers: true,
            maxLayersPerPage: 4,
            checkPillOptical: false,
          },
          exploreLayers: true,
          maxLayersPerPage: 4,
          layerInteractions: [],
          initialOverlays: [],
          knownLayerSurfaceSelectors: new Set<string>(),
          filePrefix: 'w3-layers',
          viewOptions: () => ({ checkPillOptical: false }),
          timings,
          deadline,
          loadBaselinePage: async () => {
            reloadCount += 1;
            await setDeterministicHtml(page, html);
          },
          results,
          attempts,
          initialFailures: [],
        });
      } finally {
        deadline.dispose();
      }

      // Must have explored >= 3 layers (tab-panel + menu via Escape + combobox via trigger toggle)
      // with zero baseline reload fallbacks and zero initial failures.
      expect(results.length).toBeGreaterThanOrEqual(4);
      const exploredKinds = results.slice(1).map((view) => view.layer?.kind);
      expect(exploredKinds).toContain('tab-panel');
      expect(exploredKinds.some((k) => k === 'menu' || k === 'popover' || k === 'dropdown')).toBe(true);
      expect(reloadCount).toBe(0);

      // Capture-phase danger counters MUST be strictly 0 (kills M24_syncclick)
      const finalState = await page.evaluate(() => {
        const dangerEvents = (
          window as unknown as { __dangerEvents: { click: number; mousedown: number; pointerdown: number } }
        ).__dangerEvents;
        const residualLrpAttrs = document.querySelectorAll(
          '[data-lrp-visited], [data-lrp-preexisting], [data-lrp-initial-overlay-idx], [data-lrp-layer-uid]',
        ).length;
        return {
          dangerEvents,
          tabOverviewSelected: document.getElementById('tab-overview')!.getAttribute('aria-selected'),
          tabDetailsSelected: document.getElementById('tab-details')!.getAttribute('aria-selected'),
          panelOverviewHidden: document.getElementById('panel-overview')!.hasAttribute('hidden'),
          panelDetailsHidden: document.getElementById('panel-details')!.hasAttribute('hidden'),
          menuExpanded: document.getElementById('safe-menu-trigger')!.getAttribute('aria-expanded'),
          menuHidden: document.getElementById('safe-menu-panel')!.hasAttribute('hidden'),
          comboExpanded: document.getElementById('safe-combobox')!.getAttribute('aria-expanded'),
          listboxHidden: document.getElementById('safe-listbox')!.hasAttribute('hidden'),
          viewListboxHidden: document.getElementById('safe-view-listbox')!.hasAttribute('hidden'),
          quickMenuHidden: document.getElementById('safe-quick-menu')!.hasAttribute('hidden'),
          residualLrpAttrs,
        };
      });

      expect(finalState.dangerEvents).toEqual({ click: 0, mousedown: 0, pointerdown: 0 });
      // Exact baseline DOM state verified after LIFO recovery (kills M22)
      expect(finalState.tabOverviewSelected).toBe('true');
      expect(finalState.tabDetailsSelected).toBe('false');
      expect(finalState.panelOverviewHidden).toBe(false);
      expect(finalState.panelDetailsHidden).toBe(true);
      expect(finalState.menuExpanded).toBe('false');
      expect(finalState.menuHidden).toBe(true);
      expect(finalState.comboExpanded).toBe('false');
      expect(finalState.listboxHidden).toBe(true);
      expect(finalState.viewListboxHidden).toBe(true);
      expect(finalState.quickMenuHidden).toBe(true);
      expect(finalState.residualLrpAttrs).toBe(0);
    });
  });
});
