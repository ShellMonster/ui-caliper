import { chromium, type Browser, type Page } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { extractVisualAtomsInBrowser } from '../src/adapters/web/programs/extractVisualAtomsInBrowser.js';
import { decodeDomExtractResult } from '../src/adapters/web/extractor/wire/decode.js';
import { renderRedlinePngBuffer } from '../src/core/offscreen-redline.js';
import { analyzeAtomsAndOptical } from '../src/core/pipeline.js';
import { buildOverlayDto } from '../src/core/rails/overlay-dto.js';
import { buildHtmlReport } from '../src/report/html-report.js';

describe('v0.10.0 PR1 Typography Chromium Integration', () => {
  let browser: Browser;
  let page: Page;

  beforeAll(async () => {
    browser = await chromium.launch();
    page = await browser.newPage({ viewport: { width: 1280, height: 800 }, offline: true });
  });

  afterAll(async () => {
    await browser?.close();
  });

  it('extracts compound input real font-size, sidecar typographySamples without inflating VisualAtom[], and fires L0/L1/L3', async () => {
    await page.setContent(`
      <!doctype html>
      <html>
        <head>
          <style>
            * { box-sizing: border-box; font-family: Arial, sans-serif; }
            body { margin: 0; padding: 24px; background: #fff; color: #111; }
            .input-shell { display: flex; align-items: center; border: 1px solid #cbd5e1; padding: 0 12px; width: 260px; height: 40px; font-size: 0px; }
            .input-shell input { border: 0; outline: 0; font-size: 16px; line-height: 24px; width: 100%; }
            .tabs { display: flex; gap: 8px; margin-top: 24px; }
            .tabs button { padding: 8px 16px; border: 1px solid #cbd5e1; background: #f8fafc; font-size: 13.5px; line-height: 20px; }
            .tabs button.drift { font-size: 11.5px; }
            article.card { margin-top: 24px; padding: 16px; border: 1px solid #e2e8f0; width: 320px; }
            article.card h2 { margin: 0 0 8px; font-size: 14px; }
            article.card h3 { margin: 0 0 8px; font-size: 20px; }
            p.prose { font-size: 14px; line-height: 12px; width: 280px; margin: 16px 0; }
            table { margin-top: 16px; border-collapse: collapse; width: 300px; }
            th { text-align: left; font-size: 13px; padding: 8px; }
            .narrow-token { width: 58px; font-size: 14px; line-height: 20px; word-break: normal; }
          </style>
        </head>
        <body>
          <div class="input-shell" data-testid="search-shell">
            <input type="text" placeholder="Search mail" aria-label="Search mail" />
          </div>
          <div class="tabs" role="tablist">
            <button role="tab" aria-selected="false">All</button>
            <button role="tab" aria-selected="false">Unread</button>
            <button role="tab" aria-selected="false">Flagged</button>
            <button role="tab" aria-selected="true" class="drift">Files</button>
          </div>
          <article class="card">
            <h2>Card Heading Lower Size</h2>
            <h3>Larger Subheading Text</h3>
          </article>
          <p class="prose">This paragraph intentionally uses a cramped line height across multiple rendered lines so typography detection catches it cleanly.</p>
          <table><thead><tr><th>Sender</th><th>Subject</th></tr></thead><tbody><tr><td>Alice</td><td>Hello</td></tr></tbody></table>
          <div class="narrow-token" id="unit-wrap">1234.0 MB</div>
        </body>
      </html>
    `);

    const raw = await page.evaluate(extractVisualAtomsInBrowser<true>, {
      includeCoverage: true,
      returnJsonString: true as const,
    });
    const decoded = decodeDomExtractResult(raw);

    // 1. Compound input shell must read inner <input> 16px, NOT wrapper 0px!
    const inputAtom = decoded.atoms.find((a) => a.subKind === 'field');
    expect(inputAtom?.fontSizePx).toBe(16);

    // 2. Sidecar typographySamples includes non-atom <p>, <th>, while VisualAtom[] is NOT polluted with <p>/<th>
    expect(decoded.atoms.some((a) => a.tag === 'p' || a.tag === 'th')).toBe(false);
    expect(decoded.typographySamples?.some((s) => s.role === 'body-prose')).toBe(true);
    expect(decoded.typographySamples?.some((s) => s.role === 'table-header')).toBe(true);

    // 3. unit-quantity break witness collected for `1234.0 MB`
    const breakWitnesses = (decoded.witnesses ?? []).filter((w) => w.kind === 'break' && w.token === 'unit-quantity');
    expect(breakWitnesses.length).toBeGreaterThanOrEqual(1);

    // 4. Full pipeline L0 / L1 / L3 + redline PNG + HTML report
    const screenshot = await page.screenshot({ type: 'png' });
    const analysis = analyzeAtomsAndOptical({
      atoms: decoded.atoms,
      typographySamples: decoded.typographySamples,
      typographyTruncated: decoded.typographyTruncated,
      viewport: decoded.viewport,
      platform: 'web',
      unit: 'px',
      lang: 'en',
      analyzerOptions: { guidelines: 'web-wcag', advisories: 'craft', surface: 'app-workspace' },
      checkPillOptical: false,
    });
    expect(analysis.coverage?.typography?.state).toBe('measured');
    expect(analysis.findings.some((f) => f.rule === 'peer-font-size-drift')).toBe(true);
    expect(analysis.findings.some((f) => f.rule === 'text-line-box-cramped')).toBe(true);

    const dto = buildOverlayDto(analysis, undefined, 'px');
    const redlinePng = renderRedlinePngBuffer(screenshot, dto, { scaleFactor: 1 });
    expect(redlinePng.length).toBeGreaterThan(100);

    const html = buildHtmlReport([
      {
        url: 'http://localhost/typography',
        title: 'Typography Integration',
        platform: 'web',
        unit: 'px',
        viewport: { id: 'desktop', label: 'Desktop', width: 1280, height: 800 },
        analysis,
        scannedAt: '2027-01-01T00:00:00Z',
      },
    ], { lang: 'en' });
    expect(html).toContain('Typography:');
  });
});
