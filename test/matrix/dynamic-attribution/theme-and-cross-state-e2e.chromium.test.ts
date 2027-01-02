import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, type Browser, type Page } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { analyzeOpenPage } from '../../../src/adapters/web/browser.js';
import {
  buildThemeStateSnapshotFromFrame,
  runThemeSwitchProbe,
} from '../../../src/adapters/web/dynamic/theme-switch.js';
import { decodeDomExtractResult } from '../../../src/adapters/web/extractor/wire/decode.js';
import { extractVisualAtomsInBrowser } from '../../../src/adapters/web/programs/extractVisualAtomsInBrowser.js';
import { waitAnimationFramesInBrowser } from '../../../src/adapters/web/programs/waitAnimationFramesInBrowser.js';
import { decodePng } from '../../../src/core/png-codec.js';
import { handleDiff } from '../../../src/interfaces/mcp/diff/handle.js';
import { compareCrossStateViews } from '../../../src/report/dynamic/cross-state-diff.js';

async function openOfflinePage(browser: Browser, viewport = { width: 1280, height: 800 }): Promise<Page> {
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

describe('Dynamic #109 theme-switch-probe & #110 cross-state-diff — Real Chromium E2E (clears cross-state-diff RealChr=0)', () => {
  let browser: Browser;

  beforeAll(async () => {
    browser = await chromium.launch({ headless: true });
  });

  afterAll(async () => {
    await browser?.close();
  });

  it('#109 theme-switch-probe: catches live-switch-only contrast regression & frozen-light-surface while sparing intentional dark hero', async () => {
    const themeHtml = `<!doctype html>
      <html lang="en">
      <head><style>
        :root { --bg: #ffffff; --surface: #f8fafc; --fg: #111827; }
        @media (prefers-color-scheme: dark) {
          :root { --bg: #121622; --surface: #1e2433; --fg: #f8fafc; }
        }
        * { box-sizing: border-box; }
        body { margin: 0; padding: 32px; background: var(--bg); color: var(--fg); font-family: sans-serif; }
        .row { display: flex; gap: 24px; align-items: flex-start; }
        #live-bug-btn {
          width: 170px; height: 44px; font-size: 16px; font-weight: 600;
          border: 1px solid #64748b; border-radius: 8px; background: var(--bg);
        }
        #frozen-panel {
          width: 220px; height: 44px; font-size: 15px; font-weight: 600;
          border: 1px solid #94a3b8; border-radius: 8px; color: #111827;
        }
        #brand-dark-hero {
          width: 220px; height: 44px; font-size: 15px; font-weight: 600;
          border: 1px solid #312e81; border-radius: 8px; background: #1e1b4b; color: #f8fafc;
        }
      </style></head>
      <body>
        <main class="row">
          <button id="live-bug-btn" data-testid="live-bug-btn">Submit Order</button>
          <button id="frozen-panel" data-testid="frozen-panel">Frozen Card</button>
          <button id="brand-dark-hero" data-testid="brand-dark-hero">Dark Brand</button>
        </main>
        <script>
          const darkAtMount = window.matchMedia('(prefers-color-scheme: dark)').matches;
          // Static JS mount cache bugs: cold dark is clean, but live light->dark leaves #live-bug-btn low-contrast and #frozen-panel bright white!
          document.getElementById('live-bug-btn').style.color = darkAtMount ? '#f8fafc' : '#374151';
          document.getElementById('frozen-panel').style.background = darkAtMount ? '#1e2433' : '#ffffff';
          document.getElementById('frozen-panel').style.color = darkAtMount ? '#f8fafc' : '#111827';
        </script>
      </body></html>`;

    // 1. Cold-start dark control snapshot C (mounted directly in dark mode -> clean!)
    const coldDarkPage = await openOfflinePage(browser);
    let coldDarkSnapshot;
    try {
      await coldDarkPage.emulateMedia({ colorScheme: 'dark' });
      await coldDarkPage.setContent(themeHtml);
      await settlePage(coldDarkPage);
      const cdExtract = decodeDomExtractResult(
        await coldDarkPage.evaluate(extractVisualAtomsInBrowser<true>, {
          rootSelector: 'body',
          returnJsonString: true as const,
        }),
      );
      const cdPng = decodePng(await coldDarkPage.screenshot({ type: 'png' }));
      coldDarkSnapshot = buildThemeStateSnapshotFromFrame({
        scheme: 'dark',
        unit: 'px',
        atoms: cdExtract.atoms,
        decodedScreenshot: cdPng,
        scaleFactor: 1,
        lang: 'en',
      });
    } finally {
      await coldDarkPage.close();
    }

    // 2. Live light -> dark -> light switch probe (A -> B -> A')
    const page = await openOfflinePage(browser);
    try {
      await page.emulateMedia({ colorScheme: 'light' });
      await page.setContent(themeHtml);
      await settlePage(page);

      const probe = await runThemeSwitchProbe(page, {
        initialScheme: 'light',
        coldDarkSnapshot,
        scaleFactor: 1,
        settleMs: 20,
        lang: 'en',
      });

      expect(probe.comparison.state).toBe('measured');
      expect(probe.comparison.affectsScore).toBe(false);
      expect(probe.comparison.affectsGate).toBe(false);
      expect(probe.comparison.evaluatedTargets).toBeGreaterThanOrEqual(3);

      // Live-switch-only contrast regression caught on live-bug-btn
      expect(
        probe.comparison.regressions.some(
          (r) => r.stableKey === 'testId:live-bug-btn' && r.classification === 'live-switch-only-regression',
        ),
      ).toBe(true);
      // Frozen white surface caught on frozen-panel
      expect(
        probe.comparison.frozenSurfaces.some((f) => f.stableKey === 'testId:frozen-panel'),
      ).toBe(true);
      // Intentional dark brand button produces 0 FP in both regressions and frozenSurfaces
      expect(probe.comparison.regressions.some((r) => r.stableKey === 'testId:brand-dark-hero')).toBe(false);
      expect(probe.comparison.frozenSurfaces.some((f) => f.stableKey === 'testId:brand-dark-hero')).toBe(false);
    } finally {
      await page.close();
    }
  });

  it('#110 cross-state-diff (clears RealChr=0): real Chromium A/B/A\' via analyzeOpenPage + compareCrossStateViews + MCP layout_probe_diff', async () => {
    const page = await openOfflinePage(browser);
    const tmpDir = mkdtempSync(join(tmpdir(), 'caliper-cross-state-e2e-'));
    try {
      await page.setContent(`<!doctype html>
        <html lang="en">
        <head><style>
          * { box-sizing: border-box; }
          body { margin: 0; font-family: sans-serif; font-size: 14px; background: #f8fafc; color: #0f172a; }
          header {
            height: 56px; padding: 0 24px; background: #fff; border-bottom: 1px solid #cbd5e1;
            display: flex; align-items: center; gap: 20px; position: relative;
          }
          #lm-brand { width: 120px; height: 32px; background: #fff; border: 1px solid #cbd5e1; border-radius: 6px; }
          #lm-search { width: 180px; height: 32px; background: #fff; border: 1px solid #cbd5e1; border-radius: 6px; }
          #chrome-save {
            position: absolute; left: 960px; top: 12px; width: 110px; height: 32px;
            background: #1d4ed8; color: #fff; border: 1px solid #1e40af; border-radius: 6px;
          }
          body.expanded #chrome-save { left: 992px; } /* +32px unexpected chrome horizontal jump! */
          main { padding: 24px; max-width: 720px; }
          #drawer-body { display: none; height: 140px; padding: 16px; background: #fff; border: 1px solid #cbd5e1; border-radius: 8px; margin-bottom: 16px; }
          body.expanded #drawer-body { display: block; }
          #toggle-details {
            width: 140px; height: 36px; background: #fff; color: #0f172a;
            border: 1px solid #94a3b8; border-radius: 6px;
          }
        </style></head>
        <body>
          <header>
            <button id="lm-brand" data-testid="lm-brand">Brand</button>
            <button id="lm-search" data-testid="lm-search">Search</button>
            <button id="chrome-save" data-testid="chrome-save">Publish</button>
          </header>
          <main>
            <div id="drawer-body"><p>Expanded details panel pushing disclosure button purely downward.</p></div>
            <button id="toggle-details" data-testid="toggle-details">Show Details</button>
          </main>
        </body></html>`);
      await settlePage(page);

      const vp = { id: 'desktop', label: 'Desktop 1280x800', width: 1280, height: 800 };
      // Capture real State A (collapsed)
      const viewA = await analyzeOpenPage(page, vp, { captureScreenshots: 'never', checkPillOptical: false });

      // Transition to State B (expanded: #toggle-details pushes purely downward +156px; #chrome-save jumps +32px horizontally!)
      await page.evaluate(() => document.body.classList.add('expanded'));
      await settlePage(page);
      const viewB = await analyzeOpenPage(page, vp, { captureScreenshots: 'never', checkPillOptical: false });

      // Transition to State A' (restored cleanly)
      await page.evaluate(() => document.body.classList.remove('expanded'));
      await settlePage(page);
      const viewAPrime = await analyzeOpenPage(page, vp, { captureScreenshots: 'never', checkPillOptical: false });

      // 1. Direct SDK compareCrossStateViews on real Chromium PageScanResults
      const diffRes = compareCrossStateViews(viewA, viewB, {
        lang: 'en',
        scenario: 'disclosure',
        restoredView: viewAPrime,
        landmarkKeys: ['testId:lm-brand', 'testId:lm-search'],
        anchors: [
          { stableKey: 'testId:toggle-details', roleKind: 'disclosure-toggle', anchorEdge: 'start' },
          { stableKey: 'testId:chrome-save', roleKind: 'chrome-action', anchorEdge: 'start' },
        ],
      });

      expect(diffRes.mode).toBe('cross-state');
      expect(diffRes.affectsScore).toBe(false);
      expect(diffRes.affectsGate).toBe(false);
      expect(diffRes.anchorStability.state).toBe('measured');
      expect(diffRes.anchorStability.evaluatedAnchors).toBe(2);
      // Legal pure vertical push-down on #toggle-details -> 0 FP!
      expect(diffRes.anchorStability.drifts.some((d) => d.stableKey.includes('toggle-details'))).toBe(false);
      // Unexpected +32px horizontal jump on #chrome-save -> accurately caught!
      const chromeDrift = diffRes.anchorStability.drifts.find((d) => d.stableKey.includes('chrome-save'));
      expect(chromeDrift).toBeDefined();
      expect(chromeDrift!.classification).toBe('chrome-horizontal-jump');
      expect(chromeDrift!.deltaU).toBeCloseTo(32, 0);
      expect(chromeDrift!.restoredVerified).toBe(true);

      // 2. Unrestored A' state detection (mutate landmark in A' -> restoration-failed skip!)
      await page.evaluate(() => {
        document.getElementById('lm-search')!.style.marginLeft = '40px';
      });
      await settlePage(page);
      const brokenAPrime = await analyzeOpenPage(page, vp, { captureScreenshots: 'never', checkPillOptical: false });
      const brokenDiff = compareCrossStateViews(viewA, viewB, {
        lang: 'en',
        scenario: 'disclosure',
        restoredView: brokenAPrime,
        landmarkKeys: ['testId:lm-brand', 'testId:lm-search'],
        anchors: [{ stableKey: 'testId:chrome-save', roleKind: 'chrome-action' }],
      });
      expect(brokenDiff.anchorStability.state).toBe('skipped');
      expect(brokenDiff.anchorStability.skipReason).toBe('restoration-failed');

      // 3. MCP `layout_probe_diff` with `mode: 'cross-state'` using real saved JSON reports
      const beforePath = join(tmpDir, 'state-a.json');
      const afterPath = join(tmpDir, 'state-b.json');
      writeFileSync(beforePath, JSON.stringify([viewA]));
      writeFileSync(afterPath, JSON.stringify([viewB]));

      const mcpResp = await handleDiff(
        42,
        {
          mode: 'cross-state',
          beforeReportJsonPath: beforePath,
          afterReportJsonPath: afterPath,
          scenario: 'disclosure',
          landmarkKeys: ['testId:lm-brand', 'testId:lm-search'],
          anchors: [
            { stableKey: 'testId:toggle-details', roleKind: 'disclosure-toggle' },
            { stableKey: 'testId:chrome-save', roleKind: 'chrome-action' },
          ],
          lang: 'en',
        },
        { readOptions: { allowedRootDir: tmpDir } },
      );

      const content = (mcpResp.result as { content: { text: string }[]; isError: boolean });
      expect(content.isError).toBe(false);
      const payload = JSON.parse(content.content[0].text);
      expect(payload.mode).toBe('cross-state');
      expect(payload.affectsScore).toBe(false);
      expect(payload.affectsGate).toBe(false);
      expect(payload.summary.anchorDriftCount).toBe(1);
      expect(payload.anchorStability.drifts[0].classification).toBe('chrome-horizontal-jump');
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
      await page.close();
    }
  });
});
