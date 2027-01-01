import { createServer, type Server } from 'node:http';
import { chromium, type Browser } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  analyzeOpenPage,
  buildThemeStateSnapshotFromFrame,
  decodePng,
  extractVisualAtomsInBrowser,
  runThemeSwitchProbe,
  scanUrls,
} from '../src/index.js';
import { decodeDomExtractResult } from '../src/adapters/web/extractor/wire/decode.js';

let server: Server;
let baseUrl: string;
let browser: Browser;

const THEME_BUG_HTML = `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <style>
    :root { --bg: #ffffff; }
    @media (prefers-color-scheme: dark) {
      :root { --bg: #222222; }
    }
    body {
      margin: 0;
      padding: 40px;
      background: var(--bg);
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    }
    #confirm {
      width: 165px;
      height: 44px;
      font-size: 16px;
      font-weight: 600;
      border: 1px solid #888;
      border-radius: 8px;
      background: var(--bg);
    }
  </style>
</head>
<body>
  <button id="confirm" data-testid="confirm">Confirm</button>
  <script>
    // Simulates static palette cache at mount time: cold dark renders #fff/#222 cleanly,
    // while cold light caches #555 and fails contrast after live prefers-color-scheme -> dark.
    const isDarkAtMount = window.matchMedia('(prefers-color-scheme: dark)').matches;
    document.getElementById('confirm').style.color = isDarkAtMount ? '#ffffff' : '#555555';
  </script>
</body>
</html>`;

const TRANSIENT_TOAST_HTML = `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <style>
    body { margin: 0; height: 900px; font-family: sans-serif; background: #f8fafc; }
    .bottom-nav {
      position: fixed; left: 0; right: 0; bottom: 0; height: 56px;
      display: flex; align-items: center; justify-content: space-around;
      background: #ffffff; border-top: 1px solid #cbd5e1; z-index: 10;
    }
    .bottom-nav button { width: 96px; height: 40px; font-size: 14px; }
    .toast-bar {
      position: fixed; left: 20px; bottom: 8px; width: 280px; height: 44px;
      background: #1e293b; color: #ffffff; display: flex; align-items: center;
      padding: 0 16px; border-radius: 8px; z-index: 50;
    }
  </style>
</head>
<body>
  <main style="padding: 24px"><h1>Inbox</h1></main>
  <nav class="bottom-nav" aria-label="Primary">
    <button id="nav-inbox">Inbox</button>
    <button id="nav-sent">Sent</button>
    <button id="nav-drafts">Drafts</button>
  </nav>
  <div id="undo-toast" role="status" class="toast-bar snackbar">Archived</div>
</body>
</html>`;

const MODAL_CONTROL_HTML = `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <style>
    body { margin: 0; height: 900px; font-family: sans-serif; background: #f8fafc; }
    .bottom-nav {
      position: fixed; left: 0; right: 0; bottom: 0; height: 56px;
      display: flex; align-items: center; justify-content: space-around;
      background: #ffffff; border-top: 1px solid #cbd5e1; z-index: 10;
    }
    .bottom-nav button { width: 96px; height: 40px; font-size: 14px; }
    .backdrop {
      position: fixed; inset: 0; background: rgba(0, 0, 0, 0.5); z-index: 40;
    }
    dialog[open] {
      position: fixed; bottom: 0; left: 0; right: 0; height: 220px; z-index: 50;
    }
  </style>
</head>
<body>
  <nav class="bottom-nav" aria-label="Primary">
    <button id="nav-inbox">Inbox</button>
    <button id="nav-sent">Sent</button>
  </nav>
  <div class="backdrop"></div>
  <dialog open aria-modal="true"><p>Confirm delete?</p><button>Delete</button></dialog>
</body>
</html>`;

const ICON_ACCNAME_HTML = `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <style>
    body { margin: 0; padding: 32px; display: flex; gap: 16px; background: #fff; }
    button { width: 40px; height: 40px; display: inline-flex; align-items: center; justify-content: center; border: 1px solid #cbd5e1; background: #fff; }
    .sr-hidden { display: none; }
  </style>
</head>
<body>
  <span id="hidden-find-label" class="sr-hidden">Find</span>
  <button id="btn-labelledby" aria-labelledby="hidden-find-label">
    <svg width="18" height="18" viewBox="0 0 24 24"><circle cx="11" cy="11" r="7" stroke="#111" fill="none" stroke-width="2"/></svg>
  </button>
  <button id="btn-title" title="Exit">
    <svg width="18" height="18" viewBox="0 0 24 24"><path d="M6 6L18 18M18 6L6 18" stroke="#111" stroke-width="2"/></svg>
  </button>
  <button id="btn-nameless">
    <svg width="18" height="18" viewBox="0 0 24 24"><rect x="4" y="4" width="16" height="16" stroke="#111" fill="none" stroke-width="2"/></svg>
  </button>
</body>
</html>`;

const THEME_INHERENT_DARK_HTML = `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <style>
    :root { --bg: #ffffff; }
    @media (prefers-color-scheme: dark) { :root { --bg: #222222; } }
    body { margin: 0; padding: 40px; background: var(--bg); font-family: sans-serif; }
    #confirm {
      width: 165px; height: 44px; font-size: 16px; font-weight: 600;
      border: 1px solid #888; border-radius: 8px; background: var(--bg); color: #555555;
    }
  </style>
</head>
<body>
  <button id="confirm" data-testid="confirm">Confirm</button>
</body>
</html>`;

const SCRIM_AFTER_220_DIVS_HTML = `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <style>
    body { margin: 0; height: 900px; font-family: sans-serif; background: #f8fafc; }
    .tiny { width: 10px; height: 3px; display: inline-block; }
    .bottom-nav {
      position: fixed; left: 0; right: 0; bottom: 0; height: 56px;
      display: flex; align-items: center; justify-content: space-around;
      background: #ffffff; border-top: 1px solid #cbd5e1; z-index: 10;
    }
    .bottom-nav button { width: 96px; height: 40px; font-size: 14px; }
    .scrim { position: fixed; inset: 0; background: rgba(0, 0, 0, 0.45); z-index: 40; }
    .toast-bar {
      position: fixed; left: 20px; bottom: 8px; width: 280px; height: 44px;
      background: #1e293b; color: #ffffff; display: flex; align-items: center;
      padding: 0 16px; border-radius: 8px; z-index: 50;
    }
  </style>
</head>
<body>
  ${'<div class="tiny"></div>'.repeat(220)}
  <nav class="bottom-nav" aria-label="Primary">
    <button id="nav-inbox">Inbox</button>
    <button id="nav-sent">Sent</button>
  </nav>
  <div id="late-scrim" class="scrim"></div>
  <div id="undo-toast" role="status" class="toast-bar snackbar">Archived</div>
</body>
</html>`;

const ICON_ACCNAME_EDGE_HTML = `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <style>
    body { margin: 0; padding: 32px; display: flex; gap: 16px; background: #fff; }
    button { width: 40px; height: 40px; display: inline-flex; align-items: center; justify-content: center; border: 1px solid #cbd5e1; background: #fff; }
  </style>
</head>
<body>
  <button id="btn-aria-hidden-svg">
    <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24"><title>Hidden Title</title><circle cx="11" cy="11" r="7" stroke="#111" fill="none" stroke-width="2"/></svg>
  </button>
  <span id="empty-ref"></span>
  <button id="btn-empty-labelledby-fallback" aria-labelledby="empty-ref" aria-label="Search">
    <svg width="18" height="18" viewBox="0 0 24 24"><circle cx="11" cy="11" r="7" stroke="#111" fill="none" stroke-width="2"/></svg>
  </button>
  <span id="aria-label-ref" aria-label="Filter"></span>
  <button id="btn-labelledby-ref-aria" aria-labelledby="aria-label-ref">
    <svg width="18" height="18" viewBox="0 0 24 24"><rect x="4" y="4" width="16" height="16" stroke="#111" fill="none" stroke-width="2"/></svg>
  </button>
</body>
</html>`;

beforeAll(async () => {
  server = createServer((req, res) => {
    res.setHeader('content-type', 'text/html; charset=utf-8');
    if (req.url === '/theme-bug') {
      res.end(THEME_BUG_HTML);
    } else if (req.url === '/theme-inherent-dark') {
      res.end(THEME_INHERENT_DARK_HTML);
    } else if (req.url === '/scrim-after-220-divs') {
      res.end(SCRIM_AFTER_220_DIVS_HTML);
    } else if (req.url === '/icon-accname-edge') {
      res.end(ICON_ACCNAME_EDGE_HTML);
    } else if (req.url === '/toast-overlap') {
      res.end(TRANSIENT_TOAST_HTML);
    } else if (req.url === '/modal-scrim') {
      res.end(MODAL_CONTROL_HTML);
    } else if (req.url === '/icon-accname') {
      res.end(ICON_ACCNAME_HTML);
    } else {
      res.statusCode = 404;
      res.end('not found');
    }
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  if (!addr || typeof addr === 'string') throw new Error('failed to bind test server');
  baseUrl = `http://127.0.0.1:${addr.port}`;
  browser = await chromium.launch({ headless: true });
}, 30_000);

afterAll(async () => {
  await browser?.close();
  await new Promise<void>((resolve) => server?.close(() => resolve()));
});

describe('PR 4 Chromium Integration — Theme Switch, Transient Chrome Occlusion, and L1 Icon Accessible Name', () => {
  it('detects live-switch-only contrast regression (#555/#222 ~2.13:1) when cold light and cold dark both pass, and restores light cleanly', async () => {
    // 1. Capture independent cold-dark control C (#fff/#222 passes)
    const darkCtx = await browser.newContext({
      viewport: { width: 800, height: 600 },
      deviceScaleFactor: 2,
      colorScheme: 'dark',
    });
    const darkPage = await darkCtx.newPage();
    await darkPage.goto(`${baseUrl}/theme-bug`, { waitUntil: 'load' });
    const rawDark = await darkPage.evaluate(extractVisualAtomsInBrowser<true>, {
      viewportOnly: true,
      returnJsonString: true as const,
    });
    const decDark = decodeDomExtractResult(rawDark);
    const darkPng = decodePng(await darkPage.screenshot({ type: 'png' }));
    const coldDarkSnapshot = buildThemeStateSnapshotFromFrame({
      scheme: 'dark',
      unit: 'px',
      atoms: decDark.atoms,
      decodedScreenshot: darkPng,
      scaleFactor: 2,
      lang: 'en',
    });
    await darkCtx.close();

    // 2. Run live A(light) -> B(live dark) -> A'(light) probe on cold-light context
    const lightCtx = await browser.newContext({
      viewport: { width: 800, height: 600 },
      deviceScaleFactor: 2,
      colorScheme: 'light',
    });
    const lightPage = await lightCtx.newPage();
    await lightPage.goto(`${baseUrl}/theme-bug`, { waitUntil: 'load' });

    const probe = await runThemeSwitchProbe(lightPage, {
      scaleFactor: 2,
      settleMs: 60,
      coldDarkSnapshot: {
        ...coldDarkSnapshot,
        targets: coldDarkSnapshot.targets.map((t) => ({ ...t, stableKey: 'testId:confirm' })),
      },
      lang: 'en',
    });
    expect(probe.comparison.state).toBe('measured');
    expect(probe.comparison.affectsScore).toBe(false);
    expect(probe.comparison.summary.liveSwitchOnlyCount).toBe(1);
    const reg = probe.comparison.regressions[0];
    expect(reg?.classification).toBe('live-switch-only-regression');
    expect(reg?.liveDarkContrastRatio).toBeGreaterThanOrEqual(2.0);
    expect(reg?.liveDarkContrastRatio).toBeLessThanOrEqual(2.4);

    // Verify restoration back to light scheme
    const isLightRestored = await lightPage.evaluate(
      () => window.matchMedia('(prefers-color-scheme: light)').matches,
    );
    expect(isLightRestored).toBe(true);
    await lightCtx.close();

    // 3. Also verify end-to-end scanUrls({ themeSwitchProbe: true }) attaches comparisons.themeSwitch
    const scan = await scanUrls({
      urls: [`${baseUrl}/theme-bug`],
      viewports: [{ id: 'vp800', label: '800x600', width: 800, height: 600 }],
      themeSwitchProbe: true,
      captureScreenshots: 'never',
      lang: 'en',
    });
    expect(scan.results[0]?.analysis.comparisons?.themeSwitch?.state).toBe('measured');
    expect(scan.results[0]?.analysis.comparisons?.themeSwitch?.summary.liveSwitchOnlyCount).toBe(1);
  }, 30_000);

  it('records same-frame toast occluding bottom nav chrome without leaking toast into atoms[] or L0 score, and has 0 FP on real modal scrims', async () => {
    const ctx = await browser.newContext({ viewport: { width: 430, height: 800 }, deviceScaleFactor: 2 });
    const page = await ctx.newPage();

    await page.goto(`${baseUrl}/toast-overlap`, { waitUntil: 'load' });
    const rawExtract = await page.evaluate(extractVisualAtomsInBrowser<true>, {
      viewportOnly: true,
      returnJsonString: true as const,
    });
    const decoded = decodeDomExtractResult(rawExtract);
    // Toast stays pruned from atoms[]!
    expect(decoded.atoms.some((a) => a.selector.includes('undo-toast'))).toBe(false);
    expect(decoded.pageMeta?.transientBanners?.length).toBeGreaterThanOrEqual(1);
    expect(decoded.pageMeta?.transientChromeOcclusions?.length).toBeGreaterThanOrEqual(1);

    const view = await analyzeOpenPage(page, { id: 'm430', label: '430x800', width: 430, height: 800 }, { lang: 'en' });
    expect(view.analysis.comparisons?.affectsScore).toBe(false);
    expect(view.analysis.comparisons?.transientChromeOcclusions?.length).toBeGreaterThanOrEqual(1);
    const firstOcc = view.analysis.comparisons?.transientChromeOcclusions?.[0];
    expect(firstOcc?.chromeKind).toBe('bottom-bar');
    expect(firstOcc?.visuallyOccluded).toBe(true);
    expect(firstOcc?.hitIntercepted).toBe(true);

    // Real modal dialog + scrim -> 0 FP!
    await page.goto(`${baseUrl}/modal-scrim`, { waitUntil: 'load' });
    const modalRaw = await page.evaluate(extractVisualAtomsInBrowser<true>, {
      viewportOnly: true,
      returnJsonString: true as const,
    });
    const modalDecoded = decodeDomExtractResult(modalRaw);
    expect(modalDecoded.pageMeta?.transientChromeOcclusions ?? []).toHaveLength(0);

    await ctx.close();
  }, 30_000);

  it('computes W3C AccName tri-state on Web: display:none aria-labelledby & title pass, truly nameless SVG button triggers L1', async () => {
    const ctx = await browser.newContext({ viewport: { width: 800, height: 400 }, deviceScaleFactor: 2 });
    const page = await ctx.newPage();
    await page.goto(`${baseUrl}/icon-accname`, { waitUntil: 'load' });

    const view = await analyzeOpenPage(
      page,
      { id: 'vp800', label: '800x400', width: 800, height: 400 },
      { analyzerOptions: { guidelines: 'auto' }, lang: 'en' },
    );
    const accItems =
      view.analysis.guidelines?.items.filter((i) => i.id === 'icon-control-accessible-name') ?? [];
    expect(accItems).toHaveLength(1);
    expect('selectors' in accItems[0]! && accItems[0]!.selectors).toEqual(['#btn-nameless']);
    expect(/[\u4e00-\u9fff]/.test(accItems[0]!.message)).toBe(false);

    const viewZh = await analyzeOpenPage(
      page,
      { id: 'vp800', label: '800x400', width: 800, height: 400 },
      { analyzerOptions: { guidelines: 'auto' }, lang: 'zh' },
    );
    const accItemsZh =
      viewZh.analysis.guidelines?.items.filter((i) => i.id === 'icon-control-accessible-name') ?? [];
    expect(accItemsZh).toHaveLength(1);
    expect(/[\u4e00-\u9fff]/.test(accItemsZh[0]!.message)).toBe(true);

    await ctx.close();
  }, 30_000);

  it('[Review #1] matches identical stableKey across A/B/A\'/C under colorScheme=both and classifies fixed #555 button as darkThemeInherentCount=1, liveSwitchOnlyCount=0', async () => {
    const scan = await scanUrls({
      urls: [`${baseUrl}/theme-inherent-dark`],
      viewports: [{ id: 'vp800', label: '800x400', width: 800, height: 400 }],
      colorScheme: 'both',
      themeSwitchProbe: true,
      captureScreenshots: 'never',
      lang: 'en',
    });
    const lightView = scan.results.find((r) => r.provenance?.key?.scheme === 'light') ?? scan.results[0];
    const ts = lightView?.analysis.comparisons?.themeSwitch;
    expect(ts?.state).toBe('measured');
    expect(ts?.summary.liveSwitchOnlyCount).toBe(0);
    expect(ts?.summary.darkThemeInherentCount).toBe(1);
    expect(ts?.regressions[0]?.classification).toBe('dark-theme-inherent-failure');
    expect(ts?.regressions[0]?.stableKey).toBe('testId:confirm');
  }, 30_000);

  it('[Review #8 & #9] detects fullscreen fixed scrim after 220 small divs (0 FP) and aligns aria-hidden SVG title & empty aria-labelledby fallback with Chromium AX', async () => {
    const ctx = await browser.newContext({ viewport: { width: 430, height: 800 }, deviceScaleFactor: 2 });
    const page = await ctx.newPage();

    await page.goto(`${baseUrl}/scrim-after-220-divs`, { waitUntil: 'load' });
    const scrimRaw = await page.evaluate(extractVisualAtomsInBrowser<true>, {
      viewportOnly: true,
      returnJsonString: true as const,
    });
    const scrimDecoded = decodeDomExtractResult(scrimRaw);
    expect(scrimDecoded.pageMeta?.transientChromeOcclusions ?? []).toHaveLength(0);

    await page.setViewportSize({ width: 800, height: 400 });
    await page.goto(`${baseUrl}/icon-accname-edge`, { waitUntil: 'load' });
    const accView = await analyzeOpenPage(
      page,
      { id: 'vp800', label: '800x400', width: 800, height: 400 },
      { analyzerOptions: { guidelines: 'auto' }, lang: 'en' },
    );
    const accItems =
      accView.analysis.guidelines?.items.filter((i) => i.id === 'icon-control-accessible-name') ?? [];
    // ONLY #btn-aria-hidden-svg is empty; both empty-labelledby+aria-label and labelledby->aria-label pass!
    expect(accItems).toHaveLength(1);
    expect('selectors' in accItems[0]! && accItems[0]!.selectors).toEqual(['#btn-aria-hidden-svg']);

    await ctx.close();
  }, 30_000);
});
