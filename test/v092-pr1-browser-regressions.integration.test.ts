import { createServer } from 'node:http';
import type { Browser } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { analyzeOpenPage, launchScanBrowser } from '../src/adapters/web/browser.js';

const PAGES: Record<string, string> = {
  '/p1-1-fail': `<!doctype html><html><head><meta charset="utf-8"><style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body { background: #282828; }
    #btn {
      position: absolute; left: 30px; top: 40px; width: 200px; height: 40px;
      border: none; background: #ffffff;
      font: 700 16px/40px Arial, sans-serif;
      display: flex; align-items: center; justify-content: center; letter-spacing: 1px;
    }
  </style></head><body>
    <button id="btn" type="button">
      <span style="color:#807676">H</span><span style="color:#768076">H</span><span style="color:#767680">H</span>
      <span style="color:#807676">H</span><span style="color:#768076">H</span><span style="color:#767680">H</span>
      <span style="color:#807676">H</span><span style="color:#768076">H</span><span style="color:#767680">H</span>
      <span style="color:#807676">H</span><span style="color:#768076">H</span><span style="color:#767680">H</span>
    </button>
  </body></html>`,

  '/p1-1-pass': `<!doctype html><html><head><meta charset="utf-8"><style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body { background: #282828; }
    #btn {
      position: absolute; left: 30px; top: 40px; width: 200px; height: 40px;
      border: none; background: #ffffff;
      font: 700 16px/40px Arial, sans-serif;
      display: flex; align-items: center; justify-content: center; letter-spacing: 1px;
    }
  </style></head><body>
    <button id="btn" type="button">
      <span style="color:#697777">H</span><span style="color:#776977">H</span><span style="color:#777769">H</span>
      <span style="color:#697777">H</span><span style="color:#776977">H</span><span style="color:#777769">H</span>
      <span style="color:#697777">H</span><span style="color:#776977">H</span><span style="color:#777769">H</span>
      <span style="color:#697777">H</span><span style="color:#776977">H</span><span style="color:#777769">H</span>
    </button>
  </body></html>`,

  '/p1-7-flex': `<!doctype html><html><head><meta charset="utf-8"><style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body { padding: 20px; background: #fff; font-family: Arial, sans-serif; }
    .flex-center { display: flex; align-items: center; gap: 8px; }
    .b24 { width: 60px; height: 24px; border: 1px solid #ccc; background: #eee; }
    .b26 { width: 60px; height: 26px; border: 1px solid #ccc; background: #eee; }
  </style></head><body>
    <div id="sec-flex" class="flex-center">
      <button class="b24" data-testid="f1">A</button>
      <button class="b26" data-testid="f2">B</button>
      <button class="b24" data-testid="f3">C</button>
    </div>
  </body></html>`,

  '/p1-7-offset': `<!doctype html><html><head><meta charset="utf-8"><style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body { padding: 20px; background: #fff; font-family: Arial, sans-serif; }
    .offset-pair { display: flex; gap: 12px; }
    .b24 { width: 60px; height: 24px; border: 1px solid #ccc; background: #eee; }
  </style></head><body>
    <div id="sec-offset" class="offset-pair">
      <button class="b24" style="margin-top:1px" data-testid="o1">L</button>
      <button class="b24" data-testid="o2">R</button>
    </div>
  </body></html>`,

  '/p1-7-grid': `<!doctype html><html><head><meta charset="utf-8"><style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body { padding: 20px; background: #fff; font-family: Arial, sans-serif; }
    .grid2x2 { display: grid; grid-template-columns: 60px 60px; gap: 12px 8px; width: 128px; }
    .b24 { width: 60px; height: 24px; border: 1px solid #ccc; background: #eee; }
  </style></head><body>
    <div id="sec-grid" class="grid2x2">
      <button class="b24" data-testid="g1">1</button>
      <button class="b24" data-testid="g2">2</button>
      <button class="b24" data-testid="g3">3</button>
      <button class="b24" data-testid="g4">4</button>
    </div>
  </body></html>`,

  '/p1-8-scope': `<!doctype html><html><head><meta charset="utf-8"><style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body { padding: 20px; background: #f8fafc; font-family: Arial, sans-serif; }
    .card { width: 220px; height: 100px; background: #ff0000; border-radius: 10px; padding: 12px; color: #fff; }
  </style></head><body>
    <main>
      <div class="card" id="cta" data-testid="buy">Buy now</div>
    </main>
  </body></html>`,

  '/p1-8-long-id': `<!doctype html><html><head><meta charset="utf-8"><style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body { padding: 20px; background: #f8fafc; font-family: Arial, sans-serif; }
    .card { width: 220px; height: 100px; background: #ff0000; border-radius: 10px; padding: 12px; color: #fff; }
  </style></head><body>
    <main>
      <div class="card" id="${'a'.repeat(503)}" data-testid="buy">Buy now</div>
    </main>
  </body></html>`,

  '/p2-7-attribution': `<!doctype html><html><head><meta charset="utf-8"><style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body { width: 320px; font-family: Arial, sans-serif; }
    #var-grid {
      --tracks: minmax(0, 1fr);
      display: grid;
      grid-template-columns: var(--tracks, 1fr);
      width: 200px;
    }
    #grid-child { white-space: nowrap; width: 420px; height: 24px; background: #dbeafe; }
    #flex-host {
      position: relative; display: flex; flex-direction: row; flex-wrap: nowrap;
      width: 200px; height: 40px; margin-top: 20px;
    }
    #abs-btn {
      position: absolute; left: 0; top: 0; width: 60px; height: 24px;
      overflow: hidden; white-space: nowrap; background: #fef08a; border: 1px solid #ca8a04;
    }
  </style></head><body>
    <div id="var-grid"><div id="grid-child">VeryLongUnbreakableContentStringThatExceedsTheGridWidth1234567890</div></div>
    <div id="flex-host"><button id="abs-btn">VeryLongAbsoluteButtonTextOverflow</button></div>
  </body></html>`,
};

describe('v0.9.2 PR1 Real Chromium Browser Regressions', () => {
  let server: ReturnType<typeof createServer>;
  let browser: Browser;
  let baseUrl = '';

  beforeAll(async () => {
    server = createServer((req, res) => {
      const html = PAGES[req.url ?? '/'];
      if (!html) {
        res.writeHead(404).end('not found');
        return;
      }
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(html);
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const addr = server.address();
    if (!addr || typeof addr === 'string') throw new Error('failed to bind server');
    baseUrl = `http://127.0.0.1:${addr.port}`;
    browser = await launchScanBrowser();
  }, 30_000);

  afterAll(async () => {
    await browser?.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('[P1-1 Browser] preserves true WCAG contrast polarity across DPR 1, 2, 3 on 12-span multi-color buttons', async () => {
    for (const dpr of [1, 2, 3]) {
      const ctx = await browser.newContext({
        viewport: { width: 300, height: 200 },
        deviceScaleFactor: dpr,
      });
      try {
        const page = await ctx.newPage();
        await page.goto(`${baseUrl}/p1-1-fail`, { waitUntil: 'load' });
        const failView = await analyzeOpenPage(
          page,
          { id: `fail-dpr${dpr}`, label: `fail-dpr${dpr}`, width: 300, height: 200 },
          { checkPillOptical: true },
        );
        expect(
          failView.analysis.findings.some((f) => f.rule === 'low-contrast-text'),
          `DPR ${dpr} fail page should flag low-contrast-text`,
        ).toBe(true);
        expect(failView.analysis.coverage?.optical.contrastPassedAtomIds ?? []).toHaveLength(0);

        await page.goto(`${baseUrl}/p1-1-pass`, { waitUntil: 'load' });
        const passView = await analyzeOpenPage(
          page,
          { id: `pass-dpr${dpr}`, label: `pass-dpr${dpr}`, width: 300, height: 200 },
          { checkPillOptical: true },
        );
        expect(
          passView.analysis.findings.some((f) => f.rule === 'low-contrast-text'),
          `DPR ${dpr} pass page should NOT flag low-contrast-text`,
        ).toBe(false);
        expect(passView.analysis.coverage?.optical.contrastPassedAtomIds?.length ?? 0).toBeGreaterThan(0);
      } finally {
        await ctx.close();
      }
    }
  }, 60_000);

  it('[P1-7 Browser] checks T2 spacing tokens accurately on real flex-centered heights, 1px offset pair, and 2x2 grid', async () => {
    const ctx = await browser.newContext({ viewport: { width: 600, height: 400 } });
    const spacingOpts = {
      checkPillOptical: false,
      analyzerOptions: {
        layoutSpec: {
          version: 2 as const,
          rules: [],
          designTokens: [
            {
              id: 'tok-sp',
              platform: 'web' as const,
              scope: '*' as const,
              unit: 'px' as const,
              tolerance: 0,
              values: { spacing: [8] },
            },
          ],
        },
      },
    };
    try {
      const page = await ctx.newPage();

      // 1) Flex-centered 24/26/24 height buttons with 8px gap -> 0 violations
      await page.goto(`${baseUrl}/p1-7-flex`, { waitUntil: 'load' });
      const flexView = await analyzeOpenPage(page, { id: 'flex', label: 'flex', width: 600, height: 400 }, spacingOpts);
      expect(flexView.analysis.specViolations ?? []).toHaveLength(0);

      // 2) Two 24px buttons with 12px gap and margin-top:1px on left -> 1 violation (12px)
      await page.goto(`${baseUrl}/p1-7-offset`, { waitUntil: 'load' });
      const offsetView = await analyzeOpenPage(page, { id: 'offset', label: 'offset', width: 600, height: 400 }, spacingOpts);
      expect(offsetView.analysis.specViolations ?? []).toHaveLength(1);
      expect((offsetView.analysis.specViolations![0] as { measured: number }).measured).toBe(12);

      // 3) 2x2 grid with gap: 12px 8px -> 2 row-gap violations (12px)
      await page.goto(`${baseUrl}/p1-7-grid`, { waitUntil: 'load' });
      const gridView = await analyzeOpenPage(page, { id: 'grid', label: 'grid', width: 600, height: 400 }, spacingOpts);
      expect(gridView.analysis.specViolations ?? []).toHaveLength(2);
      for (const v of gridView.analysis.specViolations ?? []) {
        expect((v as { measured: number }).measured).toBe(12);
      }
    } finally {
      await ctx.close();
    }
  }, 30_000);

  it('[P1-8 Browser] matches borderRadius and brandColor scope across testId, regionId, and atom selector', async () => {
    const ctx = await browser.newContext({ viewport: { width: 600, height: 400 } });
    try {
      const page = await ctx.newPage();
      await page.goto(`${baseUrl}/p1-8-scope`, { waitUntil: 'load' });
      const runWithScope = (scope: '*' | { testId: string } | { regionId: string } | { selector: string }) =>
        analyzeOpenPage(
          page,
          { id: 'desktop', label: 'desktop', width: 600, height: 400 },
          {
            checkPillOptical: false,
            extractOptions: { cardSelectors: ['.card'] },
            analyzerOptions: {
              layoutSpec: {
                version: 2,
                rules: [],
                designTokens: [
                  {
                    id: 'tok-scoped',
                    platform: 'web',
                    scope,
                    unit: 'px',
                    tolerance: 0,
                    values: { borderRadius: [4] },
                    brandColors: ['#ffffff'],
                  },
                ],
              },
            },
          },
        );

      const baseView = await runWithScope('*');
      expect(baseView.analysis.specViolations).toHaveLength(2);
      const cardDecision = baseView.analysis.decisions.find((d) => d.testId === 'buy');
      expect(cardDecision).toBeDefined();
      expect(cardDecision!.selector).toBe('[data-testid="buy"]');

      for (const scope of [
        { testId: 'buy' },
        { regionId: 'reg-1' },
        { selector: '[data-testid="buy"]' },
        { selector: '#cta' },
      ] as const) {
        const scopedView = await runWithScope(scope);
        expect(scopedView.analysis.specViolations).toHaveLength(2);
      }
      const otherView = await runWithScope({ testId: 'non-existent' });
      expect(otherView.analysis.specViolations).toHaveLength(0);
    } finally {
      await ctx.close();
    }
  }, 45_000);

  it('[Review-5 Browser] keeps 503-char element id within 512-char wire scopeToken cap without throwing', async () => {
    const ctx = await browser.newContext({ viewport: { width: 600, height: 400 } });
    try {
      const page = await ctx.newPage();
      await page.goto(`${baseUrl}/p1-8-long-id`, { waitUntil: 'load' });
      const view = await analyzeOpenPage(
        page,
        { id: 'long-id', label: 'long-id', width: 600, height: 400 },
        {
          checkPillOptical: false,
          extendedChecks: true,
          extractOptions: { cardSelectors: ['.card'] },
          analyzerOptions: {
            layoutSpec: {
              version: 2,
              rules: [],
              designTokens: [
                {
                  id: 'tok-long-id',
                  platform: 'web',
                  scope: { testId: 'buy' },
                  unit: 'px',
                  tolerance: 0,
                  values: { borderRadius: [4] },
                  brandColors: ['#ffffff'],
                },
              ],
            },
          },
        },
      );
      expect(view.analysis.specViolations).toHaveLength(2);
      expect(view.analysis.specSkips ?? []).toHaveLength(0);
    } finally {
      await ctx.close();
    }
  }, 30_000);

  it('[P2-7 Browser] resolves var(--tracks, 1fr) and ignores position:absolute in root-cause attribution', async () => {
    const ctx = await browser.newContext({ viewport: { width: 320, height: 300 } });
    try {
      const page = await ctx.newPage();
      await page.goto(`${baseUrl}/p2-7-attribution`, { waitUntil: 'load' });
      const view = await analyzeOpenPage(
        page,
        { id: 'narrow', label: 'narrow', width: 320, height: 300 },
        {
          checkPillOptical: false,
          rootCause: true,
        },
      );
      for (const f of view.analysis.findings) {
        expect(f.rootCause?.patternId).not.toBe('grid-1fr-min-width-auto-overflow');
        if (f.subject.selector === '#abs-btn') {
          expect(f.rootCause?.patternId).not.toBe('flex-shrink-crushing');
        }
      }
    } finally {
      await ctx.close();
    }
  }, 30_000);
});
