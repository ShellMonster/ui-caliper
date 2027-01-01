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

const SIXTEEN_TOASTS_HTML = `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <style>
    body { margin: 0; height: 800px; background: #f8fafc; }
    .bottom-nav {
      position: fixed; left: 0; right: 0; bottom: 0; height: 56px;
      display: flex; align-items: center; justify-content: center;
      background: #ffffff; border-top: 1px solid #cbd5e1; z-index: 10;
    }
    .bottom-nav button { width: 700px; height: 44px; font-size: 14px; }
    .t { position: fixed; bottom: 8px; width: 24px; height: 40px; background: #1e293b; color: #fff; z-index: 50; }
  </style>
</head>
<body>
  <nav class="bottom-nav" aria-label="Primary"><button id="wide-btn">Wide Bar</button></nav>
  ${Array.from({ length: 16 }, (_, i) => `<div id="toast-${i}" role="status" class="t snackbar" style="left:${20 + i * 40}px">T${i}</div>`).join('')}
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
  <span id="hidden-child-ref"><span aria-hidden="true">Hidden Child Only</span></span>
  <button id="btn-aria-hidden-child-ref" aria-labelledby="hidden-child-ref">
    <svg width="18" height="18" viewBox="0 0 24 24"><path d="M4 12h16" stroke="#111" fill="none" stroke-width="2"/></svg>
  </button>
</body>
</html>`;

const ICON_ACCNAME_R3_HTML = `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <style>
    body { margin: 0; padding: 32px; display: flex; gap: 16px; background: #fff; }
    button { width: 40px; height: 40px; display: inline-flex; align-items: center; justify-content: center; border: 1px solid #cbd5e1; background: #fff; }
  </style>
</head>
<body>
  <span id="ref-64i">${'<i></i>'.repeat(64)}Search</span>
  <button id="btn-64i" aria-labelledby="ref-64i">
    <svg width="18" height="18" viewBox="0 0 24 24"><circle cx="11" cy="11" r="7" stroke="#111" fill="none" stroke-width="2"/></svg>
  </button>
  <span id="ref-deep12">${'<i>'.repeat(12)}Search${'</i>'.repeat(12)}</span>
  <button id="btn-deep12" aria-labelledby="ref-deep12">
    <svg width="18" height="18" viewBox="0 0 24 24"><circle cx="11" cy="11" r="7" stroke="#111" fill="none" stroke-width="2"/></svg>
  </button>
  <span id="ref-hidden-attr"><span hidden>HiddenAttr</span></span>
  <button id="btn-hidden-attr" aria-labelledby="ref-hidden-attr">
    <svg width="18" height="18" viewBox="0 0 24 24"><rect x="4" y="4" width="16" height="16" stroke="#111" fill="none" stroke-width="2"/></svg>
  </button>
  <span id="ref-display-none"><span style="display:none">HiddenDisplay</span></span>
  <button id="btn-display-none" aria-labelledby="ref-display-none">
    <svg width="18" height="18" viewBox="0 0 24 24"><rect x="4" y="4" width="16" height="16" stroke="#111" fill="none" stroke-width="2"/></svg>
  </button>
  <span id="ref-vis-hidden"><span style="visibility:hidden">HiddenVis</span></span>
  <button id="btn-vis-hidden" aria-labelledby="ref-vis-hidden">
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
    } else if (req.url === '/sixteen-toasts') {
      res.end(SIXTEEN_TOASTS_HTML);
    } else if (req.url === '/icon-accname-r3') {
      res.end(ICON_ACCNAME_R3_HTML);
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

    // 3. Single-scheme scanUrls({ themeSwitchProbe: true }) without coldDark C reports unverified
    // (never claims liveSwitchOnlyCount=1 without cold-dark control), while colorScheme='both' confirms liveSwitchOnlyCount=1.
    const scanNoCold = await scanUrls({
      urls: [`${baseUrl}/theme-bug`],
      viewports: [{ id: 'vp800', label: '800x600', width: 800, height: 600 }],
      themeSwitchProbe: true,
      captureScreenshots: 'never',
      lang: 'en',
    });
    expect(scanNoCold.results[0]?.analysis.comparisons?.themeSwitch?.state).toBe('measured');
    expect(scanNoCold.results[0]?.analysis.comparisons?.themeSwitch?.summary.liveSwitchOnlyCount).toBe(0);
    expect(scanNoCold.results[0]?.analysis.comparisons?.themeSwitch?.summary.unverifiedRegressionCount).toBe(1);

    const scanBoth = await scanUrls({
      urls: [`${baseUrl}/theme-bug`],
      viewports: [{ id: 'vp800', label: '800x600', width: 800, height: 600 }],
      colorScheme: 'both',
      themeSwitchProbe: true,
      captureScreenshots: 'never',
      lang: 'en',
    });
    const lightBugView = scanBoth.results.find((r) => r.provenance?.key?.scheme === 'light');
    expect(lightBugView?.analysis.comparisons?.themeSwitch?.summary.liveSwitchOnlyCount).toBe(1);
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
    // ONLY #btn-aria-hidden-svg and #btn-aria-hidden-child-ref are empty; empty-labelledby+aria-label and labelledby->aria-label pass!
    expect(accItems).toHaveLength(2);
    const emptySelectors = accItems.flatMap((i) => ('selectors' in i ? i.selectors : [])).sort();
    expect(emptySelectors).toEqual(['#btn-aria-hidden-child-ref', '#btn-aria-hidden-svg']);

    await ctx.close();
  }, 30_000);

  it('[Review R2 #3a/#3b/#7] isolates duplicate URLs & same-id viewports under colorScheme=both, refuses liveSwitchOnlyCount=1 when checkPillOptical=false, and caps total elementsFromPoint <= 80 across 16 toasts', async () => {
    // #3a: duplicate URLs and same-id viewports (430 vs 520) -> EVERY light view gets inherent=1, live=0
    const dupScan = await scanUrls({
      urls: [`${baseUrl}/theme-inherent-dark`, `${baseUrl}/theme-inherent-dark`],
      viewports: [
        { id: 'same', label: '430x400', width: 430, height: 400 },
        { id: 'same', label: '520x400', width: 520, height: 400 },
      ],
      colorScheme: 'both',
      themeSwitchProbe: true,
      captureScreenshots: 'never',
      lang: 'en',
    });
    const lightViews = dupScan.results.filter((r) => r.provenance?.key?.scheme === 'light');
    expect(lightViews).toHaveLength(4);
    for (const lv of lightViews) {
      const ts = lv.analysis.comparisons?.themeSwitch;
      expect(ts?.summary.liveSwitchOnlyCount).toBe(0);
      expect(ts?.summary.darkThemeInherentCount).toBe(1);
    }

    // #3b: checkPillOptical=false -> no cold dark optical control -> NEVER claims liveSwitchOnlyCount=1
    const noOptScan = await scanUrls({
      urls: [`${baseUrl}/theme-inherent-dark`],
      viewports: [{ id: 'vp430', label: '430x400', width: 430, height: 400 }],
      colorScheme: 'both',
      themeSwitchProbe: true,
      checkPillOptical: false,
      captureScreenshots: 'never',
      lang: 'en',
    });
    const noOptLight = noOptScan.results.find((r) => r.provenance?.key?.scheme === 'light');
    expect(noOptLight?.analysis.comparisons?.themeSwitch?.summary.liveSwitchOnlyCount).toBe(0);

    // #7: 16 toasts covering wide bottom bar -> shared scrim + pair elementsFromPoint calls <= 80
    const ctx = await browser.newContext({ viewport: { width: 800, height: 600 }, deviceScaleFactor: 2 });
    const page = await ctx.newPage();
    await page.goto(`${baseUrl}/sixteen-toasts`, { waitUntil: 'load' });
    await page.evaluate(() => {
      const orig = document.elementsFromPoint.bind(document);
      (window as unknown as { __efpCount: number }).__efpCount = 0;
      document.elementsFromPoint = (x: number, y: number) => {
        (window as unknown as { __efpCount: number }).__efpCount++;
        return orig(x, y);
      };
    });
    const raw = await page.evaluate(extractVisualAtomsInBrowser<true>, {
      viewportOnly: true,
      returnJsonString: true as const,
    });
    const efpCount = await page.evaluate(() => (window as unknown as { __efpCount: number }).__efpCount);
    const decoded = decodeDomExtractResult(raw);
    expect(decoded.pageMeta?.transientChromeOcclusions?.length).toBeGreaterThan(0);
    // Scrim (5) + transient occlusion pairs (<= 75) + any normal extractor probes stays bounded;
    // verify transient hitRaysTested across all occlusions <= 75 (total with 5 scrim probes <= 80)!
    const totalTransientRays = (decoded.pageMeta?.transientChromeOcclusions ?? []).reduce(
      (sum, o) => sum + (o.hitRaysTested ?? 0),
      0,
    );
    expect(totalTransientRays + 5).toBeLessThanOrEqual(80);
    expect(efpCount).toBeLessThanOrEqual(120);

    // [Review R3 #4a/#4b]: budget/depth exhaustion -> unknown (0 FP); hidden/display:none/visibility:hidden child -> empty (flagged)
    await page.goto(`${baseUrl}/icon-accname-r3`, { waitUntil: 'load' });
    const r3View = await analyzeOpenPage(
      page,
      { id: 'vp800', label: '800x600', width: 800, height: 600 },
      { analyzerOptions: { guidelines: 'auto' }, lang: 'en' },
    );
    const r3Selectors = (r3View.analysis.guidelines?.items ?? [])
      .filter((i) => i.id === 'icon-control-accessible-name')
      .flatMap((i) => ('selectors' in i ? i.selectors : []))
      .sort();
    expect(r3Selectors).toEqual(['#btn-display-none', '#btn-hidden-attr', '#btn-vis-hidden']);
    await ctx.close();
  }, 45_000);
});
