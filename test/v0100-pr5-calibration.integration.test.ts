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
});
