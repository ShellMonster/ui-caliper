import { chromium, type Browser, type Page } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { decodeDomExtractResult } from '../src/adapters/web/extractor/wire/decode.js';
import { extractVisualAtomsInBrowser } from '../src/adapters/web/programs/extractVisualAtomsInBrowser.js';
import { analyzeAtomsAndOptical } from '../src/core/pipeline.js';
import { evaluateTokensV2 } from '../src/core/tokens/v2/evaluate.js';

describe('v0.10.0 PR1 Round-4 Review Fixes (Chromium Integration)', () => {
  let browser: Browser;
  let page: Page;

  beforeAll(async () => {
    browser = await chromium.launch();
    page = await browser.newPage({ viewport: { width: 1280, height: 800 }, offline: true });
  });

  afterAll(async () => {
    await browser?.close();
  });

  it('#3 transparent bottom border on 16px/16px button stays button-ghost with 0 L0/L2 false positives', async () => {
    await page.setContent(`<!doctype html><html><body style="margin:0;padding:24px;font-family:Arial,sans-serif">
      <button style="background:transparent;border:0;border-bottom:1px solid transparent;padding:0;height:16px;font-size:16px;line-height:16px;color:#111">Ghost</button>
    </body></html>`);
    const raw = await page.evaluate(extractVisualAtomsInBrowser<true>, {
      includeCoverage: true,
      returnJsonString: true as const,
    });
    const decoded = decodeDomExtractResult(raw);
    const btn = decoded.typographySamples?.find((s) => s.label === 'Ghost');
    expect(btn?.role).toBe('button-ghost');
    expect(btn?.hasDistinctSurface).not.toBe(true);

    const analysis = analyzeAtomsAndOptical({
      atoms: decoded.atoms,
      typographySamples: decoded.typographySamples,
      viewport: decoded.viewport,
      platform: 'web',
      unit: 'px',
      lang: 'en',
      checkPillOptical: false,
    });
    expect(analysis.findings.filter((f) => f.rule === 'text-line-box-cramped')).toHaveLength(0);

    const specRes = evaluateTokensV2({
      platform: 'web',
      unit: 'px',
      viewportWidth: 1280,
      scopeId: 'doc:0',
      viewKey: 'view:0',
      spec: {
        version: 2,
        conventions: {
          typographyRoles: [{ id: 'solid-14', role: 'button-solid', allowedFontSizes: [14] }],
        },
      },
      typographySamples: decoded.typographySamples,
    });
    expect(specRes.violations).toHaveLength(0);
  });

  it('#4 lazy pre-order cursor reads nextElementSibling <= 64 times inside 10,000 empty spans', async () => {
    await page.setContent(`<!doctype html><html><body style="margin:0;padding:24px;font-family:Arial,sans-serif">
      <p id="host" style="font-size:16px;line-height:24px">Lead${'<span></span>'.repeat(10_000)}</p>
    </body></html>`);

    await page.evaluate(() => {
      const desc = Object.getOwnPropertyDescriptor(Element.prototype, 'nextElementSibling')!;
      let reads = 0;
      Object.defineProperty(Element.prototype, 'nextElementSibling', {
        configurable: true,
        get() {
          if (this.tagName === 'SPAN') reads++;
          return desc.get!.call(this);
        },
      });
      (window as unknown as { __getSpanSibReads: () => number }).__getSpanSibReads = () => reads;
    });

    const raw = await page.evaluate(extractVisualAtomsInBrowser<true>, {
      includeCoverage: true,
      maxDomNodesVisited: 100,
      returnJsonString: true as const,
    });
    const spanSibReads = await page.evaluate(() =>
      (window as unknown as { __getSpanSibReads: () => number }).__getSpanSibReads(),
    );
    const decoded = decodeDomExtractResult(raw);
    const hostSample = decoded.typographySamples?.find((s) => s.label.includes('Lead'));
    expect(hostSample?.ambiguousMixedStyle).toBe(true);
    expect(spanSibReads).toBeLessThanOrEqual(64);
  });
});
