import { chromium, type Browser, type Page } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { decodeDomExtractResult } from '../../../src/adapters/web/extractor/wire/decode.js';
import { extractVisualAtomsInBrowser } from '../../../src/adapters/web/programs/extractVisualAtomsInBrowser.js';
import { waitAnimationFramesInBrowser } from '../../../src/adapters/web/programs/waitAnimationFramesInBrowser.js';
import { analyzeAtomsAndOptical } from '../../../src/core/pipeline.js';
import { decodePng } from '../../../src/core/png-codec.js';
import { expectTierIsolation } from '../../kit/contracts/index.js';

async function openOfflinePage(browser: Browser, viewport = { width: 1280, height: 860 }): Promise<Page> {
  const page = await browser.newPage({ viewport, deviceScaleFactor: 1 });
  await page.route('**/*', (route) => {
    const url = route.request().url();
    if (url.startsWith('about:') || url.startsWith('data:')) return route.continue();
    return route.abort();
  });
  return page;
}

async function settlePage(page: Page): Promise<void> {
  await page.evaluate(async () => {
    if (document.fonts && document.fonts.ready) await document.fonts.ready;
  });
  await page.evaluate(waitAnimationFramesInBrowser, { frames: 2 });
}

describe('L3 craft — Real Chromium E2E Matrix (clears all 6 new craft RealChr=0 gaps)', () => {
  let browser: Browser;

  beforeAll(async () => {
    browser = await chromium.launch({ headless: true });
  });

  afterAll(async () => {
    await browser?.close();
  });

  it('clears #090 type-scale-sprawl, #091 workspace-heading-body-scale-imbalance & #092 control-font-proportion-imbalance in real Chromium', async () => {
    const page = await openOfflinePage(browser);
    try {
      await page.setContent(`<!doctype html>
        <html lang="en">
        <head><style>
          * { box-sizing: border-box; }
          body { margin: 0; padding: 24px; font-family: sans-serif; background: #f8fafc; color: #0f172a; }
          h1 { margin: 0 0 12px; font-size: 48px; line-height: 1.15; } /* 48 / 14 = 3.43x > 2.8x */
          .samples p { margin: 4px 0; }
          .bloat-btn {
            margin-top: 12px; width: 140px; height: 50px; font-size: 12px; font-weight: 600;
            background: #1d4ed8; color: #ffffff; border: 1px solid #1e40af; border-radius: 6px;
          }
          .ok-btn {
            margin-top: 12px; margin-left: 12px; width: 120px; height: 36px; font-size: 14px;
            background: #1d4ed8; color: #ffffff; border: 1px solid #1e40af; border-radius: 6px;
          }
        </style></head>
        <body>
          <main>
            <h1 id="ws-title">Operations Dashboard</h1>
            <div class="samples">
              <p style="font-size: 12px;">Step 12px sample text block</p>
              <p style="font-size: 13px;">Step 13px clash pair one text block</p>
              <p style="font-size: 14px;">Step 14px body prose sample block one</p>
              <p style="font-size: 14px;">Step 14px body prose sample block two</p>
              <p style="font-size: 14px;">Step 14px body prose sample block three</p>
              <p style="font-size: 15px;">Step 15px clash pair two text block</p>
              <p style="font-size: 17px;">Step 17px intermediate step text</p>
              <p style="font-size: 19px;">Step 19px intermediate step text</p>
              <p style="font-size: 22px;">Step 22px subheading text</p>
              <p style="font-size: 26px;">Step 26px large lead text</p>
              <p style="font-size: 30px;">Step 30px section callout text</p>
              <p style="font-size: 34px;">Step 34px extra step text</p>
            </div>
            <div>
              <button id="btn-bloat" class="bloat-btn">Oversized</button>
              <button id="btn-ok" class="ok-btn">Balanced</button>
            </div>
          </main>
        </body></html>`);
      await settlePage(page);

      const extracted = decodeDomExtractResult(
        await page.evaluate(extractVisualAtomsInBrowser<true>, {
          rootSelector: 'body',
          includeWorkspace: true,
          returnJsonString: true as const,
        }),
      );
      expect(extracted.typographySamples?.length ?? 0).toBeGreaterThanOrEqual(12);

      const base = analyzeAtomsAndOptical({
        atoms: extracted.atoms,
        viewport: extracted.viewport,
        platform: 'web',
        unit: 'px',
        typographySamples: extracted.typographySamples,
        workspaceFacts: extracted.workspace,
      });
      const craft = analyzeAtomsAndOptical({
        atoms: extracted.atoms,
        viewport: extracted.viewport,
        platform: 'web',
        unit: 'px',
        typographySamples: extracted.typographySamples,
        workspaceFacts: extracted.workspace,
        analyzerOptions: { advisories: 'craft', surface: 'app-workspace' },
      });
      expectTierIsolation(base, craft, { requirePopulatedChannels: ['advisories'] });
      expect(craft.advisories?.state).toBe('measured');

      const ids = craft.advisories!.items.map((i) => ('id' in i ? i.id : 'ai-slop'));
      expect(ids).toContain('type-scale-sprawl');
      expect(ids).toContain('workspace-heading-body-scale-imbalance');
      expect(ids).toContain('control-font-proportion-imbalance');
    } finally {
      await page.close();
    }
  });

  it('clears #093 vertical-rhythm-gap-outlier in real Chromium and verifies separator-split 0 FP', async () => {
    const page = await openOfflinePage(browser);
    try {
      const renderStackHtml = (withSeparator: boolean) => `<!doctype html>
        <html lang="en">
        <head><style>
          * { box-sizing: border-box; }
          body { margin: 0; padding: 24px; font-family: sans-serif; background: #f8fafc; }
          .stack { width: 380px; display: flex; flex-direction: column; }
          .r-card {
            width: 380px; height: 96px; padding: 14px 16px;
            background: #fff; color: #0f172a; border: 1px solid #cbd5e1; border-radius: 8px;
            margin-bottom: 10px; display: flex; align-items: center; justify-content: space-between;
          }
          .r-card h4 { margin: 0; font-size: 15px; }
          .r-card button { width: 84px; height: 32px; background: #1d4ed8; color: #fff; border: 1px solid #1e40af; border-radius: 6px; font-size: 13px; }
          .r-card-jump { margin-bottom: 56px; }
          .sep { width: 380px; border: 0; border-top: 1px solid #94a3b8; margin: 16px 0 26px; }
        </style></head>
        <body>
          <main class="stack" id="rhythm-list">
            <article class="r-card" id="c1"><h4>Workflow Step 1</h4><button>Open</button></article>
            <article class="r-card" id="c2"><h4>Workflow Step 2</h4><button>Open</button></article>
            <article class="r-card ${withSeparator ? '' : 'r-card-jump'}" id="c3"><h4>Workflow Step 3</h4><button>Open</button></article>
            ${withSeparator ? '<hr class="sep" />' : ''}
            <article class="r-card" id="c4"><h4>Workflow Step 4</h4><button>Open</button></article>
            <article class="r-card" id="c5"><h4>Workflow Step 5</h4><button>Open</button></article>
          </main>
        </body></html>`;

      await page.setContent(renderStackHtml(false));
      await settlePage(page);
      const badExtract = decodeDomExtractResult(
        await page.evaluate(extractVisualAtomsInBrowser<true>, {
          rootSelector: 'body',
          includeWorkspace: true,
          returnJsonString: true as const,
        }),
      );
      expect(badExtract.atoms.length).toBeGreaterThanOrEqual(5);
      const badCraft = analyzeAtomsAndOptical({
        atoms: badExtract.atoms,
        viewport: badExtract.viewport,
        platform: 'web',
        unit: 'px',
        pageMeta: badExtract.pageMeta,
        typographySamples: badExtract.typographySamples,
        workspaceFacts: badExtract.workspace,
        analyzerOptions: { advisories: 'craft', surface: 'app-workspace' },
      });
      expect(badCraft.advisories?.state).toBe('measured');
      expect(
        badCraft.advisories!.items.some((i) => 'id' in i && i.id === 'vertical-rhythm-gap-outlier'),
      ).toBe(true);

      // With visible <hr> separator dividing the stack -> 0 FP for vertical-rhythm-gap-outlier
      await page.setContent(renderStackHtml(true));
      await settlePage(page);
      const sepExtract = decodeDomExtractResult(
        await page.evaluate(extractVisualAtomsInBrowser<true>, {
          rootSelector: 'body',
          includeWorkspace: true,
          returnJsonString: true as const,
        }),
      );
      const sepCraft = analyzeAtomsAndOptical({
        atoms: sepExtract.atoms,
        viewport: sepExtract.viewport,
        platform: 'web',
        unit: 'px',
        pageMeta: sepExtract.pageMeta,
        typographySamples: sepExtract.typographySamples,
        workspaceFacts: sepExtract.workspace,
        analyzerOptions: { advisories: 'craft', surface: 'app-workspace' },
      });
      expect(sepCraft.advisories?.state).toBe('measured');
      expect(sepCraft.advisories!.items.some((i) => 'id' in i && i.id === 'vertical-rhythm-gap-outlier')).toBe(false);
    } finally {
      await page.close();
    }
  });

  it('clears #094 mobile-list-row-boxed-control-bloat & #095 dark-icon-glare-patch in real Chromium', async () => {
    // 1. #094 on 375px mobile viewport
    const mobilePage = await openOfflinePage(browser, { width: 375, height: 760 });
    try {
      await mobilePage.setContent(`<!doctype html>
        <html lang="en">
        <head><style>
          * { box-sizing: border-box; }
          body { margin: 0; padding: 16px; font-family: sans-serif; font-size: 14px; background: #f8fafc; color: #0f172a; }
          .settings { position: relative; width: 343px; height: 340px; }
          .lbl { position: absolute; left: 8px; width: 130px; height: 20px; font-size: 14px; line-height: 20px; }
          .ctrl {
            position: absolute; left: 200px; width: 130px; height: 48px; font-size: 14px;
            background: #ffffff; color: #0f172a; border: 1px solid #94a3b8; border-radius: 8px;
          }
        </style></head>
        <body>
          <main class="settings" id="mobile-settings">
            <label class="lbl" style="top: 20px;" for="s0">Language</label>
            <button id="s0" class="ctrl" style="top: 8px;">English</button>
            <label class="lbl" style="top: 88px;" for="s1">Region</label>
            <button id="s1" class="ctrl" style="top: 76px;">US West</button>
            <label class="lbl" style="top: 156px;" for="s2">Timezone</label>
            <button id="s2" class="ctrl" style="top: 144px;">UTC-8</button>
            <label class="lbl" style="top: 224px;" for="s3">Currency</label>
            <button id="s3" class="ctrl" style="top: 212px;">USD</button>
          </main>
        </body></html>`);
      await settlePage(mobilePage);

      const mobExtract = decodeDomExtractResult(
        await mobilePage.evaluate(extractVisualAtomsInBrowser<true>, {
          rootSelector: 'body',
          includeWorkspace: true,
          returnJsonString: true as const,
        }),
      );
      const mobCraft = analyzeAtomsAndOptical({
        atoms: mobExtract.atoms,
        viewport: mobExtract.viewport,
        platform: 'web',
        unit: 'px',
        typographySamples: mobExtract.typographySamples,
        workspaceFacts: mobExtract.workspace,
        analyzerOptions: { advisories: 'craft', surface: 'app-workspace' },
      });
      expect(mobCraft.advisories?.state).toBe('measured');
      expect(mobCraft.advisories!.items.some((i) => 'id' in i && i.id === 'mobile-list-row-boxed-control-bloat')).toBe(true);
      // Deduped with #092
      expect(mobCraft.advisories!.items.some((i) => 'id' in i && i.id === 'control-font-proportion-imbalance')).toBe(false);
    } finally {
      await mobilePage.close();
    }

    // 2. #095 dark-icon-glare-patch on real dark Chromium PNG pixels
    const darkPage = await openOfflinePage(browser, { width: 800, height: 500 });
    try {
      await darkPage.emulateMedia({ colorScheme: 'dark' });
      await darkPage.setContent(`<!doctype html>
        <html lang="en">
        <head><style>
          * { box-sizing: border-box; }
          body { margin: 0; padding: 48px; background: #090d16; color: #f8fafc; font-family: sans-serif; }
          .row { display: flex; gap: 36px; align-items: center; }
          .sticker-icon {
            width: 44px; height: 44px; padding: 0; background: #ffffff; border: 1px solid #e2e8f0;
            border-radius: 6px; display: inline-flex; align-items: center; justify-content: center;
          }
          .clean-linear {
            width: 44px; height: 44px; padding: 0; background: transparent; border: none;
            display: inline-flex; align-items: center; justify-content: center;
          }
          /* Rounded colorful portrait/photo avatar with bright white highlight core >= 225sq px
             but colorful border (borderBrightRatio < 0.72) and >=45% colorful/midtone pixels -> 0 FP */
          .photo-avatar {
            width: 56px; height: 56px; padding: 0; border: 0; border-radius: 12px; overflow: hidden;
            background: #2563eb; display: inline-flex; align-items: center; justify-content: center;
          }
        </style></head>
        <body>
          <main class="row">
            <button id="glare-sticker" class="sticker-icon" aria-label="Broken Sticker">
              <svg width="16" height="16" viewBox="0 0 24 24"><circle cx="12" cy="12" r="5" fill="#1e293b"/></svg>
            </button>
            <button id="clean-stroke" class="clean-linear" aria-label="Clean Linear Icon">
              <svg width="24" height="24" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9" stroke="#e2e8f0" stroke-width="2" fill="none"/></svg>
            </button>
            <button id="photo-avatar" class="photo-avatar" aria-label="User Photo Avatar">
              <svg width="56" height="56" viewBox="0 0 56 56">
                <rect x="0" y="0" width="56" height="56" fill="#2563eb"/>
                <rect x="0" y="32" width="56" height="24" fill="#d97706"/>
                <rect x="15" y="10" width="26" height="26" fill="#fcfcfc"/>
              </svg>
            </button>
          </main>
        </body></html>`);
      await settlePage(darkPage);

      const darkExtract = decodeDomExtractResult(
        await darkPage.evaluate(extractVisualAtomsInBrowser<true>, {
          rootSelector: 'body',
          includeWorkspace: true,
          returnJsonString: true as const,
        }),
      );
      const darkPng = decodePng(await darkPage.screenshot({ type: 'png' }));
      const base = analyzeAtomsAndOptical({
        atoms: darkExtract.atoms,
        viewport: darkExtract.viewport,
        platform: 'web',
        unit: 'px',
        decodedScreenshot: darkPng,
        scaleFactor: 1,
        workspaceFacts: darkExtract.workspace,
      });
      const withCraft = analyzeAtomsAndOptical({
        atoms: darkExtract.atoms,
        viewport: darkExtract.viewport,
        platform: 'web',
        unit: 'px',
        decodedScreenshot: darkPng,
        scaleFactor: 1,
        workspaceFacts: darkExtract.workspace,
        analyzerOptions: { advisories: 'craft', surface: 'app-workspace' },
      });
      expectTierIsolation(base, withCraft, { requirePopulatedChannels: ['advisories'] });
      expect(withCraft.advisories?.state).toBe('measured');
      expect(darkExtract.atoms.length).toBeGreaterThanOrEqual(3);
      const glareItem = withCraft.advisories!.items.find(
        (i) => 'id' in i && i.id === 'dark-icon-glare-patch',
      );
      expect(glareItem).toBeDefined();
      expect('atomIds' in glareItem! ? glareItem.atomIds.length : 0).toBe(1);
    } finally {
      await darkPage.close();
    }
  });
});
