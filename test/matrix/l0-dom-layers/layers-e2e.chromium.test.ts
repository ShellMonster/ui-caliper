import { afterAll, describe, expect, it } from 'vitest';
import { extractView } from '../../../src/adapters/web/scan/measure.js';
import { makeBoxRect } from '../../../src/core/geometry.js';
import { analyzeAtomsAndOptical } from '../../../src/core/pipeline.js';
import type { BoxRect } from '../../../src/core/types/bounds.js';
import type { LayerMeta } from '../../../src/core/types/scope.js';
import {
  closeSharedBrowser,
  getWorkerBrowserLaunchCount,
  setDeterministicHtml,
  withIsolatedPage,
} from '../../kit/browser-pool/index.js';
import {
  expectCleanWithExecutionProof,
  expectFindingContract,
} from '../../kit/contracts/index.js';

const VP = { width: 1024, height: 640 } as const;
const BASE_CSS = '* { box-sizing: border-box; margin: 0; padding: 0; } body { background: #f8fafc; color: #0f172a; }';

async function readDomRect(page: import('playwright').Page, selector: string): Promise<BoxRect> {
  const r = await page.evaluate((sel) => {
    const el = document.querySelector(sel);
    if (!el) throw new Error(`Missing element ${sel}`);
    const b = el.getBoundingClientRect();
    return { left: b.left, top: b.top, right: b.right, bottom: b.bottom };
  }, selector);
  return makeBoxRect(r.left, r.top, r.right, r.bottom);
}

afterAll(async () => {
  await closeSharedBrowser();
});

describe('L0 Multi-Layer Rules (#040..#042) Real Chromium E2E Matrix', () => {
  it('enforces excludeOverlays:true strict disjoint base vs overlay atoms with zero cross-layer overlap FP', async () => {
    await withIsolatedPage({ viewport: VP }, async (page) => {
      await setDeterministicHtml(
        page,
        `<main style="padding:32px;">
          <button id="base-trigger" aria-haspopup="menu" aria-controls="pop-menu" style="width:140px;height:40px;background:#0f172a;color:#fff;border:0;border-radius:6px;">Actions</button>
          <button id="base-underneath" style="display:block;margin-top:16px;width:220px;height:40px;background:#e2e8f0;color:#0f172a;border:0;border-radius:6px;">Underlying Base Action</button>
        </main>
        <div id="pop-menu" role="menu" style="position:fixed;left:32px;top:78px;width:220px;padding:8px;background:#fff;border:1px solid #cbd5e1;border-radius:8px;z-index:50;">
          <button id="opt-1" role="menuitem" style="display:block;width:100%;height:34px;text-align:left;padding:0 12px;background:#fff;border:0;">Duplicate</button>
          <button id="opt-2" role="menuitem" style="display:block;width:100%;height:34px;text-align:left;padding:0 12px;background:#fff;border:0;">Archive</button>
        </div>`,
        { extraCss: BASE_CSS },
      );

      const baseExtracted = await extractView(page, { excludeOverlays: true }, 'off');
      const overlayExtracted = await extractView(
        page,
        { rootSelector: '#pop-menu', includeOverlayOptions: true },
        'off',
      );

      const baseSelectors = new Set(baseExtracted.atoms.map((a) => a.selector));
      const overlaySelectors = new Set(overlayExtracted.atoms.map((a) => a.selector));

      // Strict disjoint invariant: menu options never leak into base layer and base buttons never leak into overlay layer
      expect(baseSelectors.has('#base-trigger')).toBe(true);
      expect(baseSelectors.has('#base-underneath')).toBe(true);
      expect(baseSelectors.has('#opt-1')).toBe(false);
      expect(baseSelectors.has('#opt-2')).toBe(false);
      expect(overlaySelectors.has('#opt-1')).toBe(true);
      expect(overlaySelectors.has('#opt-2')).toBe(true);
      expect(overlaySelectors.has('#base-underneath')).toBe(false);

      const baseAnalysis = analyzeAtomsAndOptical({
        atoms: baseExtracted.atoms,
        viewport: baseExtracted.viewport,
        platform: 'web',
        unit: 'px',
        checkPillOptical: false,
      });
      expectCleanWithExecutionProof(
        { analysis: baseAnalysis, atoms: baseExtracted.atoms },
        {
          expectedTargets: ['#base-trigger', '#base-underneath'],
          forbidRules: ['element-overlap'],
        },
      );
    });
  });

  it('#040 popover-anchor-misalign & #041 popover-anchor-gap: upward flip & 10px arrow gap 0 FP vs +6px misalign & flush/detached TP', async () => {
    await withIsolatedPage({ viewport: VP }, async (page) => {
      await setDeterministicHtml(
        page,
        `<main style="position:relative;width:1024px;height:640px;">
          <!-- Case 1: Near bottom edge, auto-flipped upward cleanly (left aligned, 8px gap above trigger) -->
          <button id="trig-flip" style="position:fixed;left:40px;top:560px;width:140px;height:38px;background:#0f172a;color:#fff;border:0;">Flip Up</button>
          <div id="menu-flip" role="menu" style="position:fixed;left:40px;top:432px;width:180px;height:120px;background:#fff;border:1px solid #cbd5e1;padding:8px;">
            <button role="menuitem" style="display:block;width:100%;height:34px;border:0;background:#fff;">Item 1</button>
          </div>

          <!-- Case 2: Popover with triangular arrow (10px normal gap below trigger, right-aligned) -->
          <button id="trig-arrow" style="position:fixed;left:280px;top:40px;width:120px;height:36px;background:#0f172a;color:#fff;border:0;">Arrow</button>
          <div id="menu-arrow" role="menu" style="position:fixed;left:220px;top:86px;width:180px;height:110px;background:#fff;border:1px solid #cbd5e1;padding:8px;">
            <button role="menuitem" style="display:block;width:100%;height:34px;border:0;background:#fff;">Item A</button>
          </div>

          <!-- Case 3: Misaligned by +6px horizontally AND detached 34px below trigger -->
          <button id="trig-bad" style="position:fixed;left:500px;top:40px;width:140px;height:36px;background:#0f172a;color:#fff;border:0;">Bad Menu</button>
          <div id="menu-bad" role="menu" style="position:fixed;left:506px;top:110px;width:190px;height:110px;background:#fff;border:1px solid #cbd5e1;padding:8px;">
            <button role="menuitem" style="display:block;width:100%;height:34px;border:0;background:#fff;">Item X</button>
          </div>

          <!-- Case 4: Flush-stuck 0px gap below trigger -->
          <button id="trig-flush" style="position:fixed;left:760px;top:40px;width:140px;height:36px;background:#0f172a;color:#fff;border:0;">Flush</button>
          <div id="menu-flush" role="menu" style="position:fixed;left:760px;top:76px;width:160px;height:100px;background:#fff;border:1px solid #cbd5e1;padding:8px;">
            <button role="menuitem" style="display:block;width:100%;height:34px;border:0;background:#fff;">Item F</button>
          </div>
        </main>`,
        { extraCss: BASE_CSS },
      );

      const evalMenu = async (
        id: string,
        trigSel: string,
        menuSel: string,
        kind: LayerMeta['kind'] = 'menu',
      ) => {
        const triggerRect = await readDomRect(page, trigSel);
        const surfaceRect = await readDomRect(page, menuSel);
        const extracted = await extractView(
          page,
          { rootSelector: menuSel, includeOverlayOptions: true },
          'off',
        );
        const layer: LayerMeta = {
          id,
          index: 1,
          kind,
          label: id,
          anchor: {
            triggerSelector: trigSel,
            triggerLabel: trigSel,
            triggerRect,
            surfaceRect,
          },
        };
        const analysis = analyzeAtomsAndOptical({
          atoms: extracted.atoms,
          viewport: extracted.viewport,
          platform: 'web',
          unit: 'px',
          layer,
          checkPillOptical: false,
        });
        return { analysis, atoms: extracted.atoms };
      };

      // Case 1: Upward-flipped menu cleanly left-aligned with 8px gap => 0 FP
      const flipRes = await evalMenu('flip-up', '#trig-flip', '#menu-flip');
      expectCleanWithExecutionProof(flipRes, {
        expectedTargets: [{ selector: /menuitem|button/i }],
        minAtoms: 1,
        forbidRules: ['popover-anchor-misalign', 'popover-anchor-gap', 'popover-viewport-overflow'],
      });

      // Case 2: Arrow popover right-aligned (400 === 400) with 10px gap => 0 FP
      const arrowRes = await evalMenu('arrow-pop', '#trig-arrow', '#menu-arrow', 'popover');
      expectCleanWithExecutionProof(arrowRes, {
        expectedTargets: [{ selector: /button/i }],
        minAtoms: 1,
        forbidRules: ['popover-anchor-misalign', 'popover-anchor-gap', 'popover-viewport-overflow'],
      });

      // Case 3: +6px horizontal drift + 34px detached gap (34 - 24 = +10)
      const badRes = await evalMenu('bad-menu', '#trig-bad', '#menu-bad');
      expectFindingContract(
        badRes.analysis.findings.filter(
          (f) => f.rule === 'popover-anchor-misalign' || f.rule === 'popover-anchor-gap',
        ),
        [
          {
            rule: 'popover-anchor-misalign',
            subject: '[data-layer="bad-menu"]',
            anchor: '#trig-bad',
            axis: 'x',
            severity: 'error',
            signedDelta: 6,
            tolerance: 0.5,
          },
          {
            rule: 'popover-anchor-gap',
            subject: '[data-layer="bad-menu"]',
            anchor: '#trig-bad',
            axis: 'spacing',
            severity: 'warn',
            signedDelta: 10,
            tolerance: 0.5,
          },
        ],
      );

      // Case 4: Flush 0px gap (< minAnchorGapPx 1 => delta -1)
      const flushRes = await evalMenu('flush-menu', '#trig-flush', '#menu-flush');
      expectFindingContract(
        flushRes.analysis.findings.filter((f) => f.rule === 'popover-anchor-gap'),
        {
          rule: 'popover-anchor-gap',
          subject: '[data-layer="flush-menu"]',
          anchor: '#trig-flush',
          axis: 'spacing',
          severity: 'warn',
          signedDelta: -1,
          tolerance: 0.5,
        },
      );
    });
  });

  it('#042 popover-viewport-overflow: real showModal() dialog overflowing right edge TP while dialog skips anchor align/gap rules', async () => {
    await withIsolatedPage({ viewport: VP }, async (page) => {
      await setDeterministicHtml(
        page,
        `<main style="padding:32px;">
          <button id="open-dlg" style="width:140px;height:38px;background:#0f172a;color:#fff;border:0;">Open Modal</button>
          <dialog id="overflow-dlg" style="position:fixed;left:860px;top:120px;width:220px;height:180px;margin:0;padding:16px;border:1px solid #cbd5e1;background:#fff;">
            <h2 style="font-size:18px;margin-bottom:12px;">Confirm</h2>
            <button id="dlg-ok" style="width:120px;height:36px;background:#0f172a;color:#fff;border:0;">OK</button>
          </dialog>
        </main>`,
        { extraCss: BASE_CSS },
      );

      await page.evaluate(() => {
        (document.getElementById('overflow-dlg') as HTMLDialogElement).showModal();
      });

      const triggerRect = await readDomRect(page, '#open-dlg');
      const surfaceRect = await readDomRect(page, '#overflow-dlg');
      const extracted = await extractView(page, { rootSelector: '#overflow-dlg' }, 'off');

      const layer: LayerMeta = {
        id: 'modal-1',
        index: 1,
        kind: 'dialog',
        label: 'Confirm Modal',
        anchor: {
          triggerSelector: '#open-dlg',
          triggerLabel: 'Open Modal',
          triggerRect,
          surfaceRect,
        },
      };
      const analysis = analyzeAtomsAndOptical({
        atoms: extracted.atoms,
        viewport: extracted.viewport,
        platform: 'web',
        unit: 'px',
        layer,
        checkPillOptical: false,
      });

      // Right edge = 860 + 220 = 1080 > 1024 => overflow = +56px
      expectFindingContract(
        analysis.findings.filter(
          (f) =>
            f.rule === 'popover-viewport-overflow' ||
            f.rule === 'popover-anchor-misalign' ||
            f.rule === 'popover-anchor-gap',
        ),
        {
          rule: 'popover-viewport-overflow',
          subject: '[data-layer="modal-1"]',
          axis: 'spacing',
          severity: 'error',
          signedDelta: 56,
          tolerance: 1,
        },
      );

      // Verify modal closes cleanly and restores base layer
      await page.evaluate(() => {
        (document.getElementById('overflow-dlg') as HTMLDialogElement).close();
      });
      const isOpen = await page.evaluate(
        () => (document.getElementById('overflow-dlg') as HTMLDialogElement).open,
      );
      expect(isOpen).toBe(false);
    });

    expect(getWorkerBrowserLaunchCount()).toBe(1);
  });
});
