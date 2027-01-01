import { chromium, type Browser, type Page } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { decodeDomExtractResult } from '../src/adapters/web/extractor/wire/decode.js';
import { extractVisualAtomsInBrowser } from '../src/adapters/web/programs/extractVisualAtomsInBrowser.js';
import { analyzeAtomsAndOptical } from '../src/core/pipeline.js';
import { evaluateTokensV2 } from '../src/core/tokens/v2/evaluate.js';

describe('v0.10.0 PR1 Round-3 Review Fixes (Chromium Integration)', () => {
  let browser: Browser;
  let page: Page;

  beforeAll(async () => {
    browser = await chromium.launch();
    page = await browser.newPage({ viewport: { width: 1280, height: 800 }, offline: true });
  });

  afterAll(async () => {
    await browser?.close();
  });

  it('#3a <button> inside <td> retains button-solid role and triggers L2 typographyRoles violation', async () => {
    await page.setContent(`<!doctype html><html><body style="margin:0;padding:24px;font-family:Arial,sans-serif">
      <table><tr><td>
        <button style="background:#2563eb;color:#fff;border:0;padding:8px 16px;font-size:16px;line-height:20px">Action</button>
      </td></tr></table>
    </body></html>`);
    const raw = await page.evaluate(extractVisualAtomsInBrowser<true>, {
      includeCoverage: true,
      returnJsonString: true as const,
    });
    const decoded = decodeDomExtractResult(raw);
    const btn = decoded.typographySamples?.find((s) => s.label === 'Action');
    expect(btn?.role).toBe('button-solid');

    const specRes = evaluateTokensV2({
      platform: 'web',
      unit: 'px',
      viewportWidth: 1280,
      scopeId: 'doc:0',
      viewKey: 'view:0',
      spec: {
        version: 2,
        conventions: {
          typographyRoles: [{ id: 'btn-14', role: 'button-solid', allowedFontSizes: [14] }],
        },
      },
      typographySamples: decoded.typographySamples,
    });
    expect(specRes.violations.some((v) => v.ruleId === 'btn-14' && v.metric === 'fontSize')).toBe(true);
    expect(specRes.specSkips.some((s) => s.ruleId === 'btn-14')).toBe(false);
  });

  it('#3b mixed font-size nested beyond DOM depth 6 is still detected as ambiguousMixedStyle', async () => {
    const open = '<span>'.repeat(8);
    const close = '</span>'.repeat(8);
    await page.setContent(`<!doctype html><html><body style="margin:0;padding:24px;font-family:Arial,sans-serif">
      <div role="toolbar" style="display:flex;gap:8px">
        <button style="font:16px Arial;padding:8px 12px;border:1px solid #cbd5e1;background:#fff">One</button>
        <button style="font:16px Arial;padding:8px 12px;border:1px solid #cbd5e1;background:#fff">Two</button>
        <button style="font:16px Arial;padding:8px 12px;border:1px solid #cbd5e1;background:#fff">Three</button>
        <button style="font:10px Arial;padding:8px 12px;border:1px solid #cbd5e1;background:#fff">
          Direct${open}<span style="font-size:18px">Deep</span>${close}
        </button>
      </div>
    </body></html>`);
    const raw = await page.evaluate(extractVisualAtomsInBrowser<true>, {
      includeCoverage: true,
      returnJsonString: true as const,
    });
    const decoded = decodeDomExtractResult(raw);
    const deep = decoded.typographySamples?.find((s) => s.label.includes('Direct'));
    expect(deep?.ambiguousMixedStyle).toBe(true);
    const analysis = analyzeAtomsAndOptical({
      atoms: decoded.atoms,
      typographySamples: decoded.typographySamples,
      viewport: decoded.viewport,
      platform: 'web',
      unit: 'px',
      lang: 'en',
      checkPillOptical: false,
    });
    expect(analysis.findings.filter((f) => f.rule === 'peer-font-size-drift')).toHaveLength(0);
  });

  it('#4a borderless solid-blue 16px/16px button is classified as button-solid and fires text-line-box-cramped', async () => {
    await page.setContent(`<!doctype html><html><body style="margin:0;padding:24px;font-family:Arial,sans-serif">
      <button style="background:#2563eb;color:#fff;border:0;padding:0;height:16px;font-size:16px;line-height:16px">Tight</button>
    </body></html>`);
    const raw = await page.evaluate(extractVisualAtomsInBrowser<true>, {
      includeCoverage: true,
      returnJsonString: true as const,
    });
    const decoded = decodeDomExtractResult(raw);
    const btn = decoded.typographySamples?.find((s) => s.label === 'Tight');
    expect(btn?.role).toBe('button-solid');
    expect(btn?.hasDistinctSurface).toBe(true);
    const analysis = analyzeAtomsAndOptical({
      atoms: decoded.atoms,
      typographySamples: decoded.typographySamples,
      viewport: decoded.viewport,
      platform: 'web',
      unit: 'px',
      lang: 'en',
      checkPillOptical: false,
    });
    expect(
      analysis.findings.some((f) => f.rule === 'text-line-box-cramped' && f.subject.label.includes('Tight')),
    ).toBe(true);
  });
});
