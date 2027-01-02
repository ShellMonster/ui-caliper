import { chromium, type Browser, type Page } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { decodeDomExtractResult } from '../../../src/adapters/web/extractor/wire/decode.js';
import { extractVisualAtomsInBrowser } from '../../../src/adapters/web/programs/extractVisualAtomsInBrowser.js';
import { waitAnimationFramesInBrowser } from '../../../src/adapters/web/programs/waitAnimationFramesInBrowser.js';
import { analyzeAtomsAndOptical } from '../../../src/core/pipeline.js';
import { decodePng } from '../../../src/core/png-codec.js';
import { evaluateTokensV2 } from '../../../src/core/tokens/v2/evaluate.js';
import type { ConventionViolation } from '../../../src/core/tokens/v2/types.js';
import type { LayoutSpec } from '../../../src/core/types/l2/spec.js';
import { expectTierIsolation } from '../../kit/contracts/index.js';

async function openOfflinePage(browser: Browser, viewport = { width: 1280, height: 800 }): Promise<Page> {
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

async function settlePage(page: Page): Promise<void> {
  await page.evaluate(async () => {
    if (document.fonts && document.fonts.ready) {
      await document.fonts.ready;
    }
  });
  await page.evaluate(waitAnimationFramesInBrowser, { frames: 2 });
}

describe('L2 SiteConventionsSpec & passedProofs — Real Chromium E2E Matrix (clears 7 RealChr=0 gaps)', () => {
  let browser: Browser;

  beforeAll(async () => {
    browser = await chromium.launch({ headless: true });
  });

  afterAll(async () => {
    await browser?.close();
  });

  it('clears #066 modalActions RealChr=0 on a real showModal() dialog footer while isolating drawerActions', async () => {
    const page = await openOfflinePage(browser);
    try {
      await page.setContent(`<!doctype html>
        <html lang="en">
        <head><style>
          * { box-sizing: border-box; }
          body { margin: 0; font-family: sans-serif; font-size: 14px; background: #f8fafc; }
          dialog { width: 480px; padding: 24px; border: 1px solid #cbd5e1; border-radius: 12px; background: #fff; }
          dialog h2 { margin: 0 0 12px; font-size: 18px; }
          dialog p { margin: 0 0 20px; color: #334155; }
          .modal-footer { display: flex; justify-content: flex-start; gap: 4px; padding-top: 12px; border-top: 1px solid #e2e8f0; }
          .btn-primary { width: 104px; height: 36px; background: #2563eb; color: #fff; border: 1px solid #1d4ed8; border-radius: 6px; font-size: 14px; }
          .btn-secondary { width: 88px; height: 36px; background: #fff; color: #0f172a; border: 1px solid #cbd5e1; border-radius: 6px; font-size: 14px; }
        </style></head>
        <body>
          <main style="padding: 32px;"><h1>Workspace</h1><button id="bg-btn">Open</button></main>
          <dialog id="confirm-dialog" aria-labelledby="dlg-title">
            <h2 id="dlg-title">Delete Project</h2>
            <p>This action permanently removes the project and cannot be undone.</p>
            <div class="modal-footer">
              <button id="modal-confirm" class="btn-primary">Confirm</button>
              <button id="modal-cancel" class="btn-secondary">Cancel</button>
            </div>
          </dialog>
          <script>document.getElementById('confirm-dialog').showModal();</script>
        </body></html>`);
      await settlePage(page);

      const extracted = decodeDomExtractResult(
        await page.evaluate(extractVisualAtomsInBrowser<true>, {
          rootSelector: 'body',
          includeWorkspace: true,
          includeStyles: true,
          returnJsonString: true as const,
        }),
      );
      const modalBars = (extracted.workspace?.actionBars ?? []).filter((b) => b.containerKind === 'modal');
      expect(modalBars.length).toBeGreaterThanOrEqual(1);

      const spec: LayoutSpec = {
        version: 2,
        rules: [],
        conventions: {
          modalActions: {
            id: 'e2e-modal-actions',
            slot: 'footer-end',
            primarySide: 'end',
            minGapPx: 12,
            tolerance: 0.5,
          },
          drawerActions: {
            id: 'e2e-drawer-isolated',
            slot: 'footer-end',
          },
        },
      };

      const base = analyzeAtomsAndOptical({
        atoms: extracted.atoms,
        viewport: extracted.viewport,
        platform: 'web',
        unit: 'px',
        workspaceFacts: extracted.workspace,
        styleFacts: extracted.styles,
      });
      const withL2 = analyzeAtomsAndOptical({
        atoms: extracted.atoms,
        viewport: extracted.viewport,
        platform: 'web',
        unit: 'px',
        workspaceFacts: extracted.workspace,
        styleFacts: extracted.styles,
        analyzerOptions: { layoutSpec: spec },
      });
      expectTierIsolation(base, withL2, { requirePopulatedChannels: ['specViolations'] });

      const modalViolations = (withL2.specViolations ?? []).filter(
        (v): v is ConventionViolation => v.basis === 'project-convention-spec' && v.ruleId === 'e2e-modal-actions',
      );
      expect(modalViolations.map((v) => v.metric)).toContain('minGap');
      expect(modalViolations.map((v) => v.metric)).toContain('slot');
      expect(withL2.specSkips).toContainEqual(
        expect.objectContaining({ ruleId: 'e2e-drawer-isolated', skipReason: 'actionBar:no-visible-bar' }),
      );
    } finally {
      await page.close();
    }
  });

  it('clears #069 controlHeights, #070 siblingSpacing, #071 maxTextLines & #074 equalWidthGroups in real Chromium', async () => {
    const page = await openOfflinePage(browser);
    try {
      await page.setContent(`<!doctype html>
        <html lang="en">
        <head><style>
          * { box-sizing: border-box; }
          body { margin: 0; padding: 32px; font-family: sans-serif; font-size: 14px; background: #fff; color: #0f172a; }
          .form-stack { width: 320px; display: flex; flex-direction: column; align-items: flex-start; }
          .field-a { width: 260px; height: 36px; border: 1px solid #94a3b8; border-radius: 6px; padding: 0 10px; font-size: 14px; margin-bottom: 16px; }
          .field-b { width: 260px; height: 36px; border: 1px solid #94a3b8; border-radius: 6px; padding: 0 10px; font-size: 14px; margin-bottom: 26px; }
          .field-c-bad { width: 220px; height: 36px; border: 1px solid #94a3b8; border-radius: 6px; padding: 0 10px; font-size: 14px; }
          .btn-row { display: flex; gap: 16px; margin-top: 24px; }
          .btn-ok { width: 120px; height: 36px; background: #1d4ed8; color: #fff; border: 1px solid #1d4ed8; border-radius: 6px; font-size: 14px; }
          .btn-bloated { width: 120px; height: 54px; background: #1d4ed8; color: #fff; border: 1px solid #1d4ed8; border-radius: 6px; font-size: 12px; }
          .sep-wrap { width: 320px; margin-top: 20px; }
          .sep-line { border: 0; border-top: 1px solid #cbd5e1; height: 1px; margin: 4px 0; }
          .cards { display: flex; gap: 16px; margin-top: 24px; }
          .card { width: 220px; padding: 14px; border: 1px solid #cbd5e1; border-radius: 8px; }
          .clamped-title {
            margin: 0; font-size: 16px; line-height: 22px; font-weight: 600;
            display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden;
          }
          .unclamped-title {
            margin: 0; font-size: 16px; line-height: 22px; font-weight: 600;
          }
        </style></head>
        <body>
          <main>
            <div class="form-stack" data-testid="settings-form">
              <input id="f1" class="field-a" value="Alpha" aria-label="Alpha" />
              <input id="f2" class="field-b" value="Beta" aria-label="Beta" />
              <input id="f3" class="field-c-bad" value="Gamma" aria-label="Gamma" />
            </div>
            <div class="sep-wrap">
              <button id="above-sep" class="btn-ok" data-testid="sep-btn">Above</button>
              <hr class="sep-line" />
              <button id="below-sep" class="btn-ok" data-testid="sep-btn-2">Below</button>
            </div>
            <div class="btn-row">
              <button id="btn-std" class="btn-ok" data-testid="btn-std">Save</button>
              <button id="btn-tall" class="btn-bloated" data-testid="btn-tall">Publish</button>
            </div>
            <div class="cards">
              <article class="card">
                <h3 id="title-clamped" class="clamped-title" data-testid="title-clamped">Short two line clamped card title</h3>
              </article>
              <article class="card">
                <h3 id="title-overflow" class="unclamped-title" data-testid="title-overflow">Extremely long card heading that wraps cleanly onto three or four distinct lines inside the narrow card container</h3>
              </article>
            </div>
          </main>
        </body></html>`);
      await settlePage(page);

      const extracted = decodeDomExtractResult(
        await page.evaluate(extractVisualAtomsInBrowser<true>, {
          rootSelector: 'body',
          includeWorkspace: true,
          includeStyles: true,
          returnJsonString: true as const,
        }),
      );
      expect(extracted.atoms.length).toBeGreaterThanOrEqual(6);
      expect(extracted.typographySamples?.length ?? 0).toBeGreaterThanOrEqual(4);
      expect(extracted.pageMeta?.separatorRects?.length ?? 0).toBeGreaterThanOrEqual(1);

      const spec: LayoutSpec = {
        version: 2,
        rules: [],
        conventions: {
          controlHeights: [
            { id: 'e2e-ch', role: 'button-solid', allowedVisualHeights: [36], tolerance: 1 },
          ],
          siblingSpacing: [
            { id: 'e2e-sp', axis: 'vertical', allowedGaps: [16], tolerance: 1, minSeparatorClearance: 10 },
          ],
          maxTextLines: [
            { id: 'e2e-lines', role: 'card-title', maxLines: 2 },
          ],
          equalWidthGroups: [
            { id: 'e2e-eq', role: 'field', minGroupSize: 3, tolerance: 2 },
          ],
        },
      };

      const base = analyzeAtomsAndOptical({
        atoms: extracted.atoms,
        viewport: extracted.viewport,
        platform: 'web',
        unit: 'px',
        pageMeta: extracted.pageMeta,
        typographySamples: extracted.typographySamples,
        workspaceFacts: extracted.workspace,
        styleFacts: extracted.styles,
      });
      const withL2 = analyzeAtomsAndOptical({
        atoms: extracted.atoms,
        viewport: extracted.viewport,
        platform: 'web',
        unit: 'px',
        pageMeta: extracted.pageMeta,
        typographySamples: extracted.typographySamples,
        workspaceFacts: extracted.workspace,
        styleFacts: extracted.styles,
        analyzerOptions: { layoutSpec: spec },
      });
      expectTierIsolation(base, withL2, { requirePopulatedChannels: ['specViolations'] });

      const byRule = (id: string) =>
        (withL2.specViolations ?? []).filter(
          (v): v is ConventionViolation => v.basis === 'project-convention-spec' && v.ruleId === id,
        );

      // #069 controlHeights catches #btn-tall (54px vs 36px) while #btn-std passes
      expect(byRule('e2e-ch').some((v) => v.metric === 'controlHeight' && v.measured === 54)).toBe(true);

      // #070 siblingSpacing catches the 26px gap between f2 & f3 AND separatorClearance (<10px around <hr>)
      expect(byRule('e2e-sp').some((v) => v.metric === 'siblingSpacing')).toBe(true);
      expect(byRule('e2e-sp').some((v) => v.metric === 'separatorClearance')).toBe(true);

      // #071 maxTextLines catches the unclamped >=3-line card title while clamped title passes
      const lineViols = byRule('e2e-lines');
      expect(lineViols).toHaveLength(1);
      expect(lineViols[0].measured as number).toBeGreaterThanOrEqual(3);

      // #074 equalWidthGroups catches #f3 (220px vs median 260px)
      expect(byRule('e2e-eq').some((v) => v.metric === 'equalWidth' && v.measured === 220)).toBe(true);
    } finally {
      await page.close();
    }
  });

  it('clears #073 darkSurfaceSlots RealChr=0 and #075 real-DOM passedProofs suppressing L3 on the same page', async () => {
    const page = await openOfflinePage(browser);
    try {
      await page.emulateMedia({ colorScheme: 'dark' });
      await page.setContent(`<!doctype html>
        <html lang="en">
        <head><style>
          * { box-sizing: border-box; }
          body { margin: 0; padding: 32px; font-family: sans-serif; background: #0b0f19; color: #f8fafc; }
          .row { display: flex; gap: 24px; align-items: center; }
          .white-sticker {
            width: 48px; height: 48px; background: #ffffff; border: 1px solid #e2e8f0;
            border-radius: 8px; display: inline-flex; align-items: center; justify-content: center;
          }
          .dark-compliant {
            width: 48px; height: 48px; background: #1e293b; border: 1px solid #334155;
            border-radius: 8px; display: inline-flex; align-items: center; justify-content: center;
          }
          .tall-authorized-btn {
            width: 140px; height: 52px; font-size: 12px; font-weight: 600;
            background: #2563eb; color: #ffffff; border: 1px solid #1d4ed8; border-radius: 8px;
          }
        </style></head>
        <body>
          <main class="row">
            <button id="slot-glare" data-testid="slot-glare" class="white-sticker" aria-label="Sticker Icon">
              <svg width="20" height="20" viewBox="0 0 24 24"><circle cx="12" cy="12" r="6" fill="#0f172a"/></svg>
            </button>
            <button id="slot-dark" data-testid="slot-dark" class="dark-compliant" aria-label="Dark Icon">
              <svg width="20" height="20" viewBox="0 0 24 24"><circle cx="12" cy="12" r="6" stroke="#93c5fd" stroke-width="2" fill="none"/></svg>
            </button>
            <button id="btn-auth" data-testid="btn-auth" class="tall-authorized-btn">Authorized</button>
          </main>
        </body></html>`);
      await settlePage(page);

      const extracted = decodeDomExtractResult(
        await page.evaluate(extractVisualAtomsInBrowser<true>, {
          rootSelector: 'body',
          includeWorkspace: true,
          includeStyles: true,
          returnJsonString: true as const,
        }),
      );
      const pngBuffer = await page.screenshot({ type: 'png' });
      const decodedScreenshot = decodePng(pngBuffer);

      // 1. #073 darkSurfaceSlots on real Chromium PNG pixels
      const darkSpec: LayoutSpec = {
        version: 2,
        rules: [],
        conventions: {
          darkSurfaceSlots: [
            { id: 'dark-glare-check', scope: { testId: 'slot-glare' }, maxLuminance: 0.25, maxWhitePatchRatio: 0.1 },
            { id: 'dark-ok-check', scope: { testId: 'slot-dark' }, maxLuminance: 0.25, maxWhitePatchRatio: 0.1 },
          ],
        },
      };
      const tokRes = evaluateTokensV2({
        spec: darkSpec,
        platform: 'web',
        unit: 'px',
        viewportWidth: extracted.viewport.width,
        scheme: 'dark',
        viewKey: 'dark-e2e',
        scopeId: 'all',
        retainedAtoms: extracted.atoms,
        decodedScreenshot,
        scaleFactor: 1,
      });
      expect(tokRes.violations.some((v) => v.ruleId === 'dark-glare-check' && v.metric === 'darkSurfaceWhitePatch')).toBe(true);
      expect(tokRes.violations.filter((v) => v.ruleId === 'dark-ok-check')).toEqual([]);
      expect(tokRes.passedProofs).toContainEqual(
        expect.objectContaining({ ruleId: 'dark-ok-check', fact: 'darkSurfaceSlot', state: 'passed' }),
      );

      // 2. #075 real DOM passedProofs suppress L3 craft `control-font-proportion-imbalance` on #btn-auth
      const withoutProof = analyzeAtomsAndOptical({
        atoms: extracted.atoms,
        viewport: extracted.viewport,
        platform: 'web',
        unit: 'px',
        decodedScreenshot,
        typographySamples: extracted.typographySamples,
        workspaceFacts: extracted.workspace,
        analyzerOptions: { advisories: 'craft', surface: 'app-workspace' },
      });
      expect(withoutProof.advisories?.state).toBe('measured');
      expect(
        withoutProof.advisories!.items.some((i) => 'id' in i && i.id === 'control-font-proportion-imbalance'),
      ).toBe(true);

      const authSpec: LayoutSpec = {
        version: 2,
        rules: [],
        conventions: {
          controlHeights: [
            { id: 'auth-52', scope: { testId: 'btn-auth' }, role: 'button-solid', allowedVisualHeights: [52], tolerance: 1 },
          ],
        },
      };
      const withProof = analyzeAtomsAndOptical({
        atoms: extracted.atoms,
        viewport: extracted.viewport,
        platform: 'web',
        unit: 'px',
        decodedScreenshot,
        typographySamples: extracted.typographySamples,
        workspaceFacts: extracted.workspace,
        analyzerOptions: { advisories: 'craft', surface: 'app-workspace', layoutSpec: authSpec },
      });
      expect(withProof.specViolations ?? []).toEqual([]);
      expect(withProof.advisories?.state).toBe('measured');
      expect(
        withProof.advisories!.items.some((i) => 'id' in i && i.id === 'control-font-proportion-imbalance'),
      ).toBe(false);
      expectTierIsolation(withoutProof, withProof);
    } finally {
      await page.close();
    }
  });
});
