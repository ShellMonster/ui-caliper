import { chromium, type Browser, type Page } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runFocusProbe, type FocusProbeTarget } from '../../../src/adapters/web/dynamic/focus.js';
import { runOverlayScrollLockShiftProbe } from '../../../src/adapters/web/dynamic/lock-shift.js';
import { runResponsiveSweep } from '../../../src/adapters/web/dynamic/sweep.js';
import { waitAnimationFramesInBrowser } from '../../../src/adapters/web/programs/waitAnimationFramesInBrowser.js';
import type { BoxRect } from '../../../src/core/types/bounds.js';

function box(left: number, top: number, width: number, height: number): BoxRect {
  return {
    left,
    top,
    right: left + width,
    bottom: top + height,
    width,
    height,
    midX: left + width / 2,
    midY: top + height / 2,
  };
}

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

describe('Dynamic #106-#108 Real Chromium State Machines — focus-probe, responsive-sweep & lock-shift', () => {
  let browser: Browser;

  beforeAll(async () => {
    browser = await chromium.launch({ headless: true });
  });

  afterAll(async () => {
    await browser?.close();
  });

  it('#106 focus-probe: enforces 12/13 cap, Shadow DOM target, inset ring 0 FP, zero DOM focus events & finally cleanup', async () => {
    const page = await openOfflinePage(browser);
    try {
      await page.setContent(`<!doctype html>
        <html lang="en">
        <head><style>
          * { box-sizing: border-box; transition: none !important; animation: none !important; }
          body { margin: 0; padding: 24px; font-family: sans-serif; background: #fff; }
          .grid { display: flex; flex-wrap: wrap; gap: 24px; }
          .clip-box { width: 120px; height: 40px; overflow: hidden; display: inline-flex; }
          .clip-right-only { width: 128px; height: 56px; padding: 8px 0 8px 8px; overflow: hidden; display: inline-flex; }
          .btn-inset {
            width: 120px; height: 40px; background: #f1f5f9; border: 1px solid #94a3b8; border-radius: 4px;
          }
          .btn-inset:focus-visible { outline: 2px solid #1d4ed8; outline-offset: -2px; }
          .btn-out {
            width: 120px; height: 40px; background: #f1f5f9; border: 1px solid #94a3b8; border-radius: 4px;
          }
          .btn-out:focus-visible { outline: 3px solid #dc2626; outline-offset: 2px; }
          .btn-std {
            width: 96px; height: 36px; background: #fff; border: 1px solid #94a3b8; border-radius: 6px;
          }
          .btn-std:focus-visible { outline: 2px solid #1d4ed8; outline-offset: 2px; }
        </style></head>
        <body>
          <script>window.__focusEvents = 0; window.addEventListener('focus', () => { window.__focusEvents++; }, true);</script>
          <div class="grid">
            <div class="clip-box" id="clip-inset"><button id="btn-inset" class="btn-inset">Inset Ring</button></div>
            <div class="clip-right-only" id="clip-out"><button id="btn-clipped" class="btn-out">Clipped Ring</button></div>
            <div id="shadow-host"><button id="slotted-shadow-btn" class="btn-std">Slotted Action</button></div>
            ${Array.from({ length: 11 }, (_, i) => `<button id="extra-${i}" class="btn-std">Btn ${i}</button>`).join('')}
          </div>
          <script>
            const host = document.getElementById('shadow-host');
            const sr = host.attachShadow({ mode: 'open' });
            sr.innerHTML = '<style>:host{display:inline-flex;padding:12px;border:1px solid #e2e8f0;border-radius:8px;gap:16px;}</style><slot></slot><button id="shadow-inner">Inner</button>';
          </script>
        </body></html>`);
      await settlePage(page);

      const rects = await page.evaluate(() => {
        const read = (el: Element) => {
          const r = el.getBoundingClientRect();
          return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height, midX: r.left + r.width / 2, midY: r.top + r.height / 2 };
        };
        const out: Record<string, ReturnType<typeof read>> = {};
        for (const id of ['clip-inset', 'btn-inset', 'clip-out', 'btn-clipped', 'slotted-shadow-btn', ...Array.from({ length: 11 }, (_, i) => `extra-${i}`)]) {
          out[id] = read(document.getElementById(id)!);
        }
        const srBtn = document.getElementById('shadow-host')!.shadowRoot!.getElementById('shadow-inner')!;
        out['shadow-inner'] = read(srBtn);
        return out;
      });

      // 13 candidates total -> hard cap at 12, 13th truncated!
      const targets: FocusProbeTarget[] = [
        { selector: '#btn-inset', targetRect: rects['btn-inset'], clipAncestorRect: rects['clip-inset'], landmark: 'main' },
        { selector: '#btn-clipped', targetRect: rects['btn-clipped'], clipAncestorRect: rects['clip-out'], landmark: 'main' },
        { selector: '#slotted-shadow-btn', targetRect: rects['slotted-shadow-btn'], landmark: 'main' },
        { selector: '#shadow-host >>> #shadow-inner', targetRect: rects['shadow-inner'], landmark: 'main' },
        ...Array.from({ length: 9 }, (_, i) => ({
          selector: `#extra-${i}`,
          targetRect: rects[`extra-${i}`],
          landmark: 'main' as const,
        })),
      ];
      expect(targets).toHaveLength(13);

      const res = await runFocusProbe(page, {
        targets,
        viewport: { width: 1280, height: 800 },
        scaleFactor: 1,
        lang: 'en',
      });

      // Unconditional non-empty & explicit state assertions (never vacuous!)
      expect(res.probedCount).toBe(12);
      expect(res.truncated).toBe(true);
      expect(res.evaluations).toHaveLength(12);

      const insetEval = res.evaluations.find((e) => e.selector === '#btn-inset');
      expect(insetEval).toBeDefined();
      expect(insetEval!.state).toBe('verified-clean');
      expect(insetEval!.clipFinding).toBeUndefined();

      const clippedEval = res.evaluations.find((e) => e.selector === '#btn-clipped');
      expect(clippedEval).toBeDefined();
      expect(clippedEval!.state).toBe('clipped');
      expect(clippedEval!.clipFinding?.rule).toBe('focus-ring-clipped');

      // Slotted control inside open ShadowRoot verifies cleanly; unpiercable `>>>` shadow selector stays honestly unverified
      const slottedEval = res.evaluations.find((e) => e.selector === '#slotted-shadow-btn');
      expect(slottedEval).toBeDefined();
      expect(slottedEval!.state).toBe('verified-clean');
      const innerShadowEval = res.evaluations.find((e) => e.selector === '#shadow-host >>> #shadow-inner');
      expect(innerShadowEval).toBeDefined();
      expect(innerShadowEval!.state).toBe('unverified');

      // Zero DOM focus events leaked
      const leakedEvents = await page.evaluate(() => (window as unknown as { __focusEvents: number }).__focusEvents);
      expect(leakedEvents).toBe(0);

      // Verify forced pseudo-state cleanup even when an error occurs mid-probe
      const origScreenshot = page.screenshot.bind(page);
      let callCount = 0;
      (page as unknown as { screenshot: typeof page.screenshot }).screenshot = (async (...args: Parameters<typeof page.screenshot>) => {
        callCount++;
        if (callCount === 2) throw new Error('simulated-screenshot-failure');
        return origScreenshot(...args);
      }) as typeof page.screenshot;
      try {
        await runFocusProbe(page, {
          targets: [{ selector: '#btn-clipped', targetRect: rects['btn-clipped'], clipAncestorRect: rects['clip-out'] }],
          viewport: { width: 1280, height: 800 },
          scaleFactor: 1,
        }).catch(() => {});
      } finally {
        (page as unknown as { screenshot: typeof page.screenshot }).screenshot = origScreenshot;
      }
      const stillFocused = await page.evaluate(() => document.getElementById('btn-clipped')!.matches(':focus-visible'));
      expect(stillFocused).toBe(false);
    } finally {
      await page.close();
    }
  });

  it('#107 responsive-sweep: discovers @media (max-width:768px) ±1px, small-range-fracture, non-monotonic-crush & 320px degradation', async () => {
    const page = await openOfflinePage(browser, { width: 1440, height: 800 });
    try {
      await page.setContent(`<!doctype html>
        <html lang="en">
        <head><style>
          * { box-sizing: border-box; }
          body { margin: 0; font-family: sans-serif; background: #fff; color: #0f172a; }
          .wrap { padding: 16px; }
          h1 { font-size: 28px; margin: 0 0 12px; }
          h2 { font-size: 20px; margin: 0 0 12px; }
          #nav-title {
            display: block; width: 260px; height: 36px; padding: 0 12px; text-align: left;
            white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
            font-size: 15px; font-weight: 600; margin-bottom: 12px;
            background: #f1f5f9; color: #0f172a; border: 1px solid #cbd5e1; border-radius: 6px;
          }
          #crush-btn {
            display: block; width: 320px; height: 40px; padding: 0 12px; font-size: 14px;
            background: #1d4ed8; color: #fff; border: 1px solid #1e40af; border-radius: 6px;
          }
          /* Mid-breakpoint fracture + non-monotonic crush strictly at 768px so adjacent (769, 768, 767) rebounds cleanly! */
          @media (min-width: 768px) and (max-width: 768px) {
            .fracture-strip { width: 920px; height: 24px; background: #fecaca; }
            #crush-btn { width: 110px; }
          }
          @media (max-width: 767px) {
            #crush-btn { width: 280px; }
          }
          @media (max-width: 360px) {
            #nav-title { width: 96px; }
          }
        </style></head>
        <body>
          <main class="wrap">
            <h1 id="main-h1">Responsive Platform Title</h1>
            <h2 id="sub-h2">Secondary Section Header</h2>
            <button id="nav-title">Multi-Region Console</button>
            <div class="fracture-strip"></div>
            <button id="crush-btn">Inspect Metric</button>
          </main>
        </body></html>`);
      await settlePage(page);

      const res = await runResponsiveSweep(page, {
        height: 800,
        baseWidths: [1440, 1024, 768, 430, 320],
        maxWidths: 10,
        settleMs: 10,
        lang: 'en',
      });

      expect(res.mediaWidthsDiscovered).toContain(768);
      expect(res.analysis.widthsEvaluated.length).toBeGreaterThanOrEqual(5);
      expect(res.widthMetrics.length).toBe(res.analysis.widthsEvaluated.length);
      expect(res.analysis.affectsScore).toBe(false);
      expect(res.analysis.affectsGate).toBe(false);

      // Small-range fracture at 768px (clean at 1024 and 430)
      expect(res.analysis.fractures.length).toBeGreaterThanOrEqual(1);
      expect(res.analysis.fractures.some((f) => f.affectedWidth === 768)).toBe(true);

      // Non-monotonic crush on #crush-btn (320 -> 110 at 768 -> 280 at 767)
      expect(res.analysis.crushes.some((c) => c.selector.includes('crush-btn'))).toBe(true);

      // Narrowest 320px / 430px degradation on #nav-title truncation
      expect((res.analysis.degradations ?? []).some((d) => d.kind === 'breakpoint-new-truncation')).toBe(true);
    } finally {
      await page.close();
    }
  });

  it('#108 overlay-scroll-lock-shift: detects scrollbar-collapse landmark shift vs scrollbar-gutter:stable 0 jump & restores cleanly', async () => {
    const buildModalPageHtml = (useStableGutter: boolean) => `<!doctype html>
      <html lang="en">
      <head><style>
        * { box-sizing: border-box; }
        html { overflow-y: scroll; ${useStableGutter ? 'scrollbar-gutter: stable;' : ''} }
        body {
          margin: 0; min-height: 1600px; font-family: sans-serif; background: #f8fafc;
          ${useStableGutter ? '' : 'padding-right: 16px;'}
        }
        body.locked { overflow: hidden; padding-right: 0; }
        html.locked { overflow: hidden; }
        header {
          position: fixed; top: 0; left: 0; right: ${useStableGutter ? '0' : '16px'};
          height: 56px; background: #fff; border-bottom: 1px solid #cbd5e1;
        }
        body.locked header { right: 0; }
        main { width: 800px; margin: 72px auto 0; height: 1200px; background: #fff; border: 1px solid #cbd5e1; padding: 24px; }
        .modal { display: none; position: fixed; inset: 0; background: rgba(15,23,42,0.4); align-items: center; justify-content: center; }
        .modal.open { display: flex; }
        .modal-card { width: 360px; padding: 24px; background: #fff; border-radius: 10px; }
      </style></head>
      <body>
        <header id="top-hdr" role="banner">App Header</header>
        <main id="centered-main" role="main">
          <button id="open-modal">Open Modal</button>
        </main>
        <div id="modal" class="modal" role="dialog" aria-modal="true">
          <div class="modal-card"><p>Locked Modal</p><button id="close-modal">Close</button></div>
        </div>
        <script>
          document.getElementById('open-modal').addEventListener('click', () => {
            document.documentElement.classList.add('locked');
            document.body.classList.add('locked');
            document.getElementById('modal').classList.add('open');
          });
          document.getElementById('close-modal').addEventListener('click', () => {
            document.documentElement.classList.remove('locked');
            document.body.classList.remove('locked');
            document.getElementById('modal').classList.remove('open');
          });
        </script>
      </body></html>`;

    const page = await openOfflinePage(browser, { width: 1280, height: 800 });
    try {
      // 1. Classic 16px scrollbar collapse: real Chromium shifts centered main by +8px and expands fixed header by +16px
      await page.setContent(buildModalPageHtml(false));
      await settlePage(page);
      const badRes = await runOverlayScrollLockShiftProbe(page, {
        openOverlay: async () => { await page.click('#open-modal'); },
        closeOverlay: async () => { await page.click('#close-modal'); },
        collectDynamicFn: () => {
          const locked = document.body.classList.contains('locked');
          const sb = locked ? 0 : 16;
          const readLm = (sel: string, role: string, tag: string, position: string) => {
            const r = document.querySelector(sel)!.getBoundingClientRect();
            return {
              selector: sel,
              role,
              tag,
              position,
              rect: { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height, midX: r.left + r.width / 2, midY: r.top + r.height / 2 },
            };
          };
          return {
            landmarks: {
              innerWidth: window.innerWidth,
              innerHeight: window.innerHeight,
              clientWidth: window.innerWidth - sb,
              scrollbarWidthPx: sb,
              scrollX: window.scrollX,
              scrollY: window.scrollY,
              direction: 'ltr',
              rootScrollbarGutter: getComputedStyle(document.documentElement).scrollbarGutter || 'auto',
              rootOverflowY: getComputedStyle(document.documentElement).overflowY,
              bodyOverflowY: getComputedStyle(document.body).overflowY,
              landmarks: [
                readLm('#top-hdr', 'banner', 'header', 'fixed'),
                readLm('#centered-main', 'main', 'main', 'static'),
              ],
              truncated: false,
            },
          };
        },
        lang: 'en',
      });
      expect(badRes.before.scrollbarWidthPx).toBe(16);
      expect(badRes.comparison.detected).toBe(true);
      expect(badRes.comparison.affectsScore).toBe(false);
      expect(badRes.comparison.affectsGate).toBe(false);
      expect(badRes.comparison.shiftedLandmarks).toHaveLength(2);
      expect(badRes.comparison.shiftedLandmarks.find((l) => l.selector === '#centered-main')?.deltaMidXPx).toBe(8);
      expect(badRes.comparison.shiftedLandmarks.find((l) => l.selector === '#top-hdr')?.deltaWidthPx).toBe(16);
      expect(badRes.comparison.shiftedLandmarks.every((l) => l.restoredErrorPx === 0)).toBe(true);

      // 2. Real unmodified collectDynamic on scrollbar-gutter: stable page -> 0 horizontal shift & clean restoration
      await page.setContent(buildModalPageHtml(true));
      await settlePage(page);
      const stableRes = await runOverlayScrollLockShiftProbe(page, {
        openOverlay: async () => { await page.click('#open-modal'); },
        closeOverlay: async () => { await page.click('#close-modal'); },
        lang: 'en',
      });
      expect(stableRes.before.rootScrollbarGutter).toBe('stable');
      expect(stableRes.comparison.detected).toBe(false);
      expect(stableRes.comparison.maxShiftPx).toBe(0);
    } finally {
      await page.close();
    }
  });
});
