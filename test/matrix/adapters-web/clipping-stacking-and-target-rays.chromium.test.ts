import { afterAll, describe, expect, it } from 'vitest';
import { analyzeOpenPage } from '../../../src/adapters/web/browser.js';
import { extractVisualAtomsInBrowser } from '../../../src/adapters/web/programs/extractVisualAtomsInBrowser.js';
import { decodeDomExtractResult } from '../../../src/adapters/web/extractor/wire/decode.js';
import {
  closeSharedBrowser,
  setDeterministicHtml,
  withIsolatedPage,
} from '../../kit/browser-pool/index.js';
import { expectTierIsolation } from '../../kit/contracts/index.js';

const DESKTOP_VP = { id: 'desktop', label: 'Desktop 1280x800', width: 1280, height: 800 } as const;

afterAll(async () => {
  await closeSharedBrowser();
});

describe('Web clipping intersection, sticky column occlusion, stacked showModal inertness, fixedOverlayGroupId, and T1 webTargets ray budget (shared Chromium)', () => {
  it('intersects nested overflow hidden/clip/auto ancestors and only deducts sticky columns with non-auto left/right', async () => {
    await withIsolatedPage({ viewport: { width: 1280, height: 800 } }, async (page) => {
      await setDeterministicHtml(
        page,
        `
        <main style="padding: 24px; background: #ffffff;">
          <!-- Nested overflow:hidden > overflow-x:clip > overflow-y:auto clipping chain -->
          <div id="clip-outer" style="width: 300px; height: 100px; overflow: hidden; border: 1px solid #cbd5e1;">
            <div id="clip-mid" style="width: 200px; height: 80px; overflow-x: clip;">
              <div id="clip-inner" style="width: 260px; height: 34px; overflow-y: auto;">
                <button id="clipped-child" style="width: 260px; height: 52px; background: #1d4ed8; color: #fff; border: 0; display: block;">
                  Clipped Wide Tall
                </button>
              </div>
            </div>
          </div>

          <!-- Table with sticky left column (left: 0) vs sticky top header with left: auto -->
          <div id="table-scroll" style="width: 360px; height: 140px; overflow: auto; margin-top: 24px; border: 1px solid #cbd5e1;">
            <table style="border-collapse: collapse; width: 640px;">
              <thead>
                <tr>
                  <th id="th-sticky-top" style="position: sticky; top: 0; left: auto; background: #f1f5f9; width: 140px; height: 32px;">Name</th>
                  <th style="position: sticky; top: 0; left: auto; background: #f1f5f9; width: 250px; height: 32px;">Details</th>
                  <th style="position: sticky; top: 0; left: auto; background: #f1f5f9; width: 250px; height: 32px;">Actions</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td id="td-sticky-left" style="position: sticky; left: 0; background: #ffffff; z-index: 2; width: 140px; height: 40px;">
                    <button id="sticky-col-btn" style="height: 28px; width: 100px;">Pinned</button>
                  </td>
                  <td style="width: 250px; height: 40px;">
                    <button id="scroll-col-btn" style="height: 28px; width: 160px;">Scrollable Action</button>
                  </td>
                  <td style="width: 250px; height: 40px;">
                    <button id="far-col-btn" style="height: 28px; width: 120px;">Far Action</button>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </main>
        `,
      );

      // Scroll table horizontally so scroll-col-btn slides partially behind sticky left column
      await page.evaluate(() => {
        const scroller = document.getElementById('table-scroll')!;
        scroller.scrollLeft = 80;
      });

      const rawExtract = await page.evaluate(
        extractVisualAtomsInBrowser as (arg: unknown) => unknown,
        {
          maxAtoms: 1200,
          maxDomNodes: 15000,
          returnJsonString: true,
        },
      );
      const extracted = decodeDomExtractResult(rawExtract);
      const clipped = extracted.atoms.find((a) => a.selector.includes('#clipped-child'));
      expect(clipped).toBeDefined();
      expect(clipped!.visibleRect).toBeDefined();
      // Intersected across clip-mid (width 200) and clip-inner (height 34)
      expect(clipped!.visibleRect!.width).toBeLessThanOrEqual(200.5);
      expect(clipped!.visibleRect!.height).toBeLessThanOrEqual(34.5);

      const stickyColBtn = extracted.atoms.find((a) => a.selector.includes('#sticky-col-btn'));
      const scrollColBtn = extracted.atoms.find((a) => a.selector.includes('#scroll-col-btn'));
      expect(stickyColBtn).toBeDefined();
      expect(scrollColBtn).toBeDefined();
      expect(stickyColBtn!.inStickyTableCell).toBe(true);
      // Scrollable button slid partially under sticky left col (left:0, width:140) -> visibleRect.left clipped past sticky edge
      expect(scrollColBtn!.visibleRect).toBeDefined();
      expect(scrollColBtn!.visibleRect!.left).toBeGreaterThanOrEqual(stickyColBtn!.rect.right - 2);
    });
  });

  it('excludes inert background and lower stacked showModal() controls, and restricts fixedOverlayGroupId to floating menus without splitting fixed header badges', async () => {
    await withIsolatedPage({ viewport: { width: 1280, height: 800 } }, async (page) => {
      await setDeterministicHtml(
        page,
        `
        <header id="fixed-top-bar" style="position: fixed; top: 0; left: 0; right: 0; height: 56px; background: #0f172a; z-index: 10;">
          <nav style="position: relative; height: 56px; display: flex; align-items: center; padding: 0 24px; gap: 16px;">
            <button id="nav-home" style="height: 32px; padding: 0 12px;">Home</button>
            <button id="nav-abs-badge" style="position: absolute; right: 24px; top: 12px; height: 32px; padding: 0 12px;">Alerts</button>
          </nav>
        </header>
        <main style="padding: 88px 24px 24px; background: #ffffff;">
          <button id="bg-btn" style="height: 36px; padding: 0 16px;">Background Action</button>
          <div id="floating-menu" role="menu" style="position: fixed; left: 40px; top: 160px; width: 180px; background: #fff; border: 1px solid #cbd5e1; padding: 8px; z-index: 20;">
            <button id="menu-item-1" role="menuitem" style="display: block; width: 100%; height: 30px;">Item One</button>
            <button id="menu-item-2" role="menuitem" style="display: block; width: 100%; height: 30px; margin-top: 4px;">Item Two</button>
          </div>
          <dialog id="modal-lower" style="width: 320px; padding: 20px; margin: 120px auto 0;">
            <button id="lower-modal-btn" style="height: 34px; padding: 0 14px;">Lower Modal Action</button>
          </dialog>
          <dialog id="modal-upper" style="width: 260px; padding: 20px; margin: 220px auto 0;">
            <button id="upper-modal-btn" style="height: 34px; padding: 0 14px;">Upper Modal Action</button>
          </dialog>
        </main>
        `,
      );

      // Step 1: Before opening modals, verify fixed nav badge is NOT split into floating menu group, while floating menu IS grouped
      const beforeModals = decodeDomExtractResult(
        await page.evaluate(extractVisualAtomsInBrowser as (arg: unknown) => unknown, {
          maxAtoms: 1200,
          maxDomNodes: 15000,
          returnJsonString: true,
        }),
      );
      const navBadge = beforeModals.atoms.find((a) => a.selector.includes('#nav-abs-badge'));
      const menuItem1 = beforeModals.atoms.find((a) => a.selector.includes('#menu-item-1'));
      const menuItem2 = beforeModals.atoms.find((a) => a.selector.includes('#menu-item-2'));
      expect(navBadge).toBeDefined();
      expect(menuItem1).toBeDefined();
      expect(menuItem2).toBeDefined();
      expect(navBadge!.fixedOverlayGroupId).toBeUndefined();
      expect(typeof menuItem1!.fixedOverlayGroupId).toBe('string');
      expect(menuItem1!.fixedOverlayGroupId).toBe(menuItem2!.fixedOverlayGroupId);

      // Step 2: Open TWO stacked showModal() dialogs -> background AND lower modal become inert!
      await page.evaluate(() => {
        (document.getElementById('modal-lower') as HTMLDialogElement).showModal();
        (document.getElementById('modal-upper') as HTMLDialogElement).showModal();
      });

      const stackedExtracted = decodeDomExtractResult(
        await page.evaluate(extractVisualAtomsInBrowser as (arg: unknown) => unknown, {
          maxAtoms: 1200,
          maxDomNodes: 15000,
          includeWebTargets: true,
          returnJsonString: true,
        }),
      );
      const selectors = stackedExtracted.atoms.map((a) => a.selector);
      expect(selectors.some((s) => s.includes('#upper-modal-btn'))).toBe(true);
      expect(selectors.some((s) => s.includes('#lower-modal-btn'))).toBe(false);
      expect(selectors.some((s) => s.includes('#bg-btn'))).toBe(false);
    });
  });

  it('exhausts Web T1 webTargets 2048/2560 ray budget cleanly with webTargetsTruncated + webTargetBudget and ZERO mutation of T0 atoms, gridScore, or findings', async () => {
    await withIsolatedPage({ viewport: { width: 1280, height: 800 } }, async (page) => {
      // Build 6 visible primary controls + 2200 tiny 14x14 buttons (exceeding MAX_TARGET_ATTEMPTS = 2048)
      await setDeterministicHtml(
        page,
        `
        <main style="padding: 16px; background: #ffffff;">
          <div id="primary-row" style="display: flex; gap: 12px; margin-bottom: 12px;">
            <button id="p-1" style="height: 36px; width: 100px; background: #1e293b; color: #fff; border: 0;">Alpha</button>
            <button id="p-2" style="height: 36px; width: 100px; background: #1e293b; color: #fff; border: 0; margin-top: 4px;">Beta</button>
            <button id="p-3" style="height: 36px; width: 100px; background: #1e293b; color: #fff; border: 0;">Gamma</button>
          </div>
          <div id="dense-targets" style="display: flex; flex-wrap: wrap; gap: 2px; width: 1240px;"></div>
        </main>
        `,
      );

      await page.evaluate(() => {
        const host = document.getElementById('dense-targets')!;
        const frag = document.createDocumentFragment();
        for (let i = 0; i < 2200; i++) {
          const btn = document.createElement('button');
          btn.id = `tiny-${i}`;
          btn.textContent = '.';
          btn.style.cssText =
            'width: 14px; height: 14px; padding: 0; border: 1px solid #cbd5e1; font-size: 8px; line-height: 1;';
          frag.appendChild(btn);
        }
        host.appendChild(frag);
      });

      // Raw wire inspection for includeWebTargets = true
      const rawWire = await page.evaluate(
        extractVisualAtomsInBrowser as (arg: unknown) => unknown,
        {
          maxAtoms: 1200,
          maxDomNodes: 15000,
          includeWebTargets: true,
          returnJsonString: true,
        },
      );
      const decoded = decodeDomExtractResult(rawWire);
      expect(decoded.webTargetsTruncated).toBe(true);
      expect(decoded.webTargets).toBeDefined();
      expect(decoded.webTargets!.length).toBeGreaterThan(0);

      // Compare analyzeOpenPage with guidelines OFF vs guidelines 'web-wcag' -> T0 MUST be 100% identical!
      const viewOff = await analyzeOpenPage(page, DESKTOP_VP, {
        checkPillOptical: false,
        analyzerOptions: { guidelines: 'off' },
      });
      const viewWcag = await analyzeOpenPage(page, DESKTOP_VP, {
        checkPillOptical: false,
        analyzerOptions: { guidelines: 'web-wcag' },
      });

      expectTierIsolation(viewOff.analysis, viewWcag.analysis, {
        requirePopulatedChannels: ['guidelines'],
      });
      expect(viewOff.analysis.decisions.map((d) => d.atomId)).toEqual(
        viewWcag.analysis.decisions.map((d) => d.atomId),
      );
      expect(viewOff.analysis.metrics.gridScore).toBe(viewWcag.analysis.metrics.gridScore);
      expect(viewWcag.analysis.guidelines?.coverage.truncated).toBeGreaterThan(0);

      // Also verify webTargetBudget is populated when ray attempts hit MAX_TARGET_ATTEMPTS (2048) with higher maxAtoms
      const highCapWire = await page.evaluate(
        extractVisualAtomsInBrowser as (arg: unknown) => unknown,
        {
          maxAtoms: 3000,
          maxDomNodes: 15000,
          includeWebTargets: true,
          returnJsonString: true,
        },
      );
      const highCapDecoded = decodeDomExtractResult(highCapWire);
      expect(highCapDecoded.webTargetsTruncated).toBe(true);
      expect(highCapDecoded.webTargetBudget).toBeDefined();
      expect(highCapDecoded.webTargetBudget!.attempted).toBeGreaterThanOrEqual(2048);
    });
  });
});
