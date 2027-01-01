import { chromium, type Browser, type Page } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { decodeDomExtractResult } from '../src/adapters/web/extractor/wire/decode.js';
import { extractVisualAtomsInBrowser } from '../src/adapters/web/programs/extractVisualAtomsInBrowser.js';
import { analyzeAtomsAndOptical } from '../src/core/pipeline.js';

describe('v0.10.0 PR5 Calibration Web Extraction (Chromium Integration)', () => {
  let browser: Browser;
  let page: Page;

  beforeAll(async () => {
    browser = await chromium.launch({ headless: true });
    page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  });

  afterAll(async () => {
    await page?.close();
    await browser?.close();
  });

  it('skips sr-only text, tiny carousel dots, and leading-none hero titles while keeping real cramped body text', async () => {
    await page.setContent(`<!doctype html>
      <html>
        <head>
          <style>
            body { margin: 0; padding: 24px; font-family: Arial, sans-serif; }
            .sr-clip { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip: rect(0, 0, 0, 0); white-space: nowrap; border: 0; }
            .sr-inset { position: absolute; clip-path: inset(50%); width: 1px; height: 1px; overflow: hidden; }
            .dot { display: inline-block; width: 12px; height: 12px; border-radius: 9999px; background: #2563eb; border: 0; padding: 0; font-size: 14px; position: relative; }
            .indent-dot { display: inline-block; width: 14px; height: 14px; border-radius: 50%; background: #0f172a; text-indent: -9999px; overflow: hidden; font-size: 20px; border: 0; }
            .hero { font-size: 72px; line-height: 72px; width: 420px; margin: 0 0 24px 0; }
            .tight-prose { font-size: 16px; line-height: 14px; width: 240px; margin: 0; }
          </style>
        </head>
        <body>
          <main>
            <h1 class="hero">Rapidly build modern websites faster</h1>
            <div style="display:flex;gap:8px;margin-bottom:24px">
              <button class="dot"><span class="sr-clip">Slide 1</span></button>
              <button class="dot"><span class="sr-inset">Slide 2</span></button>
              <button class="indent-dot">3</button>
            </div>
            <p class="tight-prose">This regular body paragraph intentionally uses a severely cramped line height across multiple wrapped lines.</p>
          </main>
        </body>
      </html>`);

    const raw = await page.evaluate(extractVisualAtomsInBrowser<true>, {
      returnJsonString: true as const,
    });
    const decoded = decodeDomExtractResult(raw);

    const labels = (decoded.typographySamples ?? []).map((s) => s.label);
    expect(labels.some((l) => l.includes('Slide 1') || l.includes('Slide 2'))).toBe(false);
    expect(labels.some((l) => l === '3')).toBe(false);

    const analysis = analyzeAtomsAndOptical({
      atoms: decoded.atoms,
      viewport: decoded.viewport,
      platform: 'web',
      unit: 'px',
      typographySamples: decoded.typographySamples,
      typographyTruncated: decoded.typographyTruncated,
      checkPillOptical: false,
    });

    const cramped = analysis.findings.filter((f) => f.rule === 'text-line-box-cramped');
    expect(cramped).toHaveLength(1);
    expect(cramped[0].subject.label).toContain('severely cramped');
  }, 30_000);

  it('handles CSS-spec clip/clip-path/text-indent/visibility recovery, 24 empty <i>, 32k hidden <b>, 16x16 square OK, 24/22 prose, and role=button columns', async () => {
    await page.setContent(`<!doctype html>
      <html>
        <head>
          <style>
            body { margin: 0; padding: 20px; font-family: Arial, sans-serif; }
            .cramped-p { width: 220px; font-size: 16px; line-height: 13px; margin: 0 0 12px 0; }
            .sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0, 0, 0, 0); }
            .btn-tight { display: inline-block; width: 160px; height: 22px; font-size: 22px; line-height: 22px; background: #2563eb; color: #fff; border: 1px solid #1d4ed8; padding: 0; }
            .btn-sq-ok { display: inline-block; width: 16px; height: 16px; font-size: 15px; line-height: 16px; border-radius: 0; background: #2563eb; color: #fff; border: 1px solid #1d4ed8; padding: 0; }
            .col-item { display: flex; align-items: center; box-sizing: border-box; width: 160px; border: 1px solid #64748b; background: #f8fafc; color: #0f172a; padding: 0 10px; font-size: 14px; text-decoration: none; }
          </style>
        </head>
        <body>
          <main>
            <p id="static-clip" class="cramped-p" style="position:static;clip:rect(0,0,0,0)">Static positioned clip rect does not hide real cramped paragraph text at all.</p>
            <p id="half-inset" class="cramped-p" style="clip-path:inset(50% 0 0 0)">Clip path inset fifty percent top leaves the bottom half visibly rendered here.</p>
            <div style="text-indent:-9999px">
              <p id="indent-reset" class="cramped-p" style="text-indent:0">Child paragraph resets text indent back to zero and remains fully visible here.</p>
            </div>
            <p id="prose-24-22" style="width:260px;font-size:24px;line-height:22px;margin:0 0 12px 0">Twenty four pixel body prose with cramped twenty two pixel line height must still trigger.</p>
            <div style="display:flex;gap:12px;margin-bottom:16px">
              <button id="vis-recover" class="btn-tight"><span style="visibility:hidden"><em style="visibility:visible">Recover</em></span></button>
              <button id="after-empty-i" class="btn-tight"><span class="sr-only">Hidden</span>${'<i></i>'.repeat(24)}<span>Save</span></button>
              <button id="sq-ok" class="btn-sq-ok">OK</button>
              <button id="huge-hidden" style="width:120px;height:36px;background:#2563eb;color:#fff;border:0"><span id="huge-sr" class="sr-only"></span></button>
            </div>
            <div style="display:flex;gap:24px">
              <form id="f-div" style="display:flex;flex-direction:column;gap:8px">
                <div id="db1" role="button" tabindex="0" class="col-item" style="height:36px">Option 1</div>
                <div id="db2" role="button" tabindex="0" class="col-item" style="height:36px">Option 2</div>
                <div id="db3" role="button" tabindex="0" class="col-item" style="height:36px">Option 3</div>
                <div id="db4" role="button" tabindex="0" class="col-item" style="height:48px">Option 4</div>
              </form>
              <form id="f-a" style="display:flex;flex-direction:column;gap:8px">
                <a id="ab1" href="#1" role="button" class="col-item" style="height:36px">Action 1</a>
                <a id="ab2" href="#2" role="button" class="col-item" style="height:36px">Action 2</a>
                <a id="ab3" href="#3" role="button" class="col-item" style="height:36px">Action 3</a>
                <a id="ab4" href="#4" role="button" class="col-item" style="height:48px">Action 4</a>
              </form>
            </div>
          </main>
        </body>
      </html>`);

    // Populate 32,768 hidden <b> nodes inside #huge-sr and spy on its textContent reads
    await page.evaluate(() => {
      const host = document.getElementById('huge-sr');
      if (host) {
        host.innerHTML = '<b>abcdefghijkl</b>'.repeat(32768);
        const origDesc = Object.getOwnPropertyDescriptor(Node.prototype, 'textContent');
        (window as unknown as { __hugeSrTextReads: number }).__hugeSrTextReads = 0;
        Object.defineProperty(host, 'textContent', {
          configurable: true,
          get() {
            (window as unknown as { __hugeSrTextReads: number }).__hugeSrTextReads++;
            return origDesc?.get?.call(this) ?? '';
          },
        });
      }
    });

    const t0 = performance.now();
    const raw = await page.evaluate(extractVisualAtomsInBrowser<true>, {
      returnJsonString: true as const,
    });
    const elapsedMs = performance.now() - t0;
    const hugeSrReads = await page.evaluate(
      () => (window as unknown as { __hugeSrTextReads: number }).__hugeSrTextReads,
    );
    expect(elapsedMs).toBeLessThan(3000);
    expect(hugeSrReads).toBe(0);

    const decoded = decodeDomExtractResult(raw);
    const analysis = analyzeAtomsAndOptical({
      atoms: decoded.atoms,
      viewport: decoded.viewport,
      platform: 'web',
      unit: 'px',
      typographySamples: decoded.typographySamples,
      typographyTruncated: decoded.typographyTruncated,
      checkPillOptical: false,
    });

    const crampedSelectors = analysis.findings
      .filter((f) => f.rule === 'text-line-box-cramped')
      .map((f) => f.subject.selector);
    expect(crampedSelectors.some((s) => s.includes('#static-clip'))).toBe(true);
    expect(crampedSelectors.some((s) => s.includes('#half-inset'))).toBe(true);
    expect(crampedSelectors.some((s) => s.includes('#indent-reset'))).toBe(true);
    expect(crampedSelectors.some((s) => s.includes('#prose-24-22'))).toBe(true);
    expect(crampedSelectors.some((s) => s.includes('#vis-recover'))).toBe(true);
    expect(crampedSelectors.some((s) => s.includes('#after-empty-i'))).toBe(true);
    expect(crampedSelectors.some((s) => s.includes('#sq-ok'))).toBe(true);
    expect(crampedSelectors.some((s) => s.includes('#huge-hidden'))).toBe(false);

    const colFindings = analysis.findings.filter(
      (f) => f.rule === 'column-control-height-inconsistent',
    );
    expect(colFindings.some((f) => f.subject.selector.includes('#db4') && f.deltaPx === 12)).toBe(true);
    expect(colFindings.some((f) => f.subject.selector.includes('#ab4') && f.deltaPx === 12)).toBe(true);
  }, 30_000);

  it('preserves visible direct text after 63 empty <i> or 63 HTML comments and keeps 10,000 spans O(1)-bounded', async () => {
    await page.setContent(`<!doctype html>
      <html>
        <head>
          <style>
            body { margin: 0; padding: 20px; font-family: Arial, sans-serif; }
            .btn-tight { display: inline-block; width: 160px; height: 22px; font-size: 22px; line-height: 22px; background: #2563eb; color: #fff; border: 1px solid #1d4ed8; padding: 0; }
          </style>
        </head>
        <body>
          <main style="display:flex;flex-direction:column;gap:12px">
            <button id="after-63-i" class="btn-tight"><span style="display:none">Ghost</span>${'<i></i>'.repeat(63)}Save</button>
            <button id="after-63-comments" class="btn-tight"><span style="display:none">Ghost</span>${'<!-- -->'.repeat(63)}Save</button>
            <button id="ten-k-spans" style="width:160px;height:36px;background:#2563eb;color:#fff;border:1px solid #1d4ed8"></button>
          </main>
        </body>
      </html>`);

    await page.evaluate(() => {
      const host = document.getElementById('ten-k-spans');
      if (host) host.innerHTML = '<span></span>'.repeat(10000) + 'Done';
    });

    const t0 = performance.now();
    const raw = await page.evaluate(extractVisualAtomsInBrowser<true>, {
      returnJsonString: true as const,
    });
    const elapsedMs = performance.now() - t0;
    expect(elapsedMs).toBeLessThan(3000);

    const decoded = decodeDomExtractResult(raw);
    const analysis = analyzeAtomsAndOptical({
      atoms: decoded.atoms,
      viewport: decoded.viewport,
      platform: 'web',
      unit: 'px',
      typographySamples: decoded.typographySamples,
      typographyTruncated: decoded.typographyTruncated,
      checkPillOptical: false,
    });

    const crampedSelectors = analysis.findings
      .filter((f) => f.rule === 'text-line-box-cramped')
      .map((f) => f.subject.selector);
    expect(crampedSelectors.some((s) => s.includes('#after-63-i'))).toBe(true);
    expect(crampedSelectors.some((s) => s.includes('#after-63-comments'))).toBe(true);
  }, 30_000);
});
