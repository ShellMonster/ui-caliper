import { chromium, type Browser, type Page } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { decodeDomExtractResult } from '../src/adapters/web/extractor/wire/decode.js';
import { extractVisualAtomsInBrowser } from '../src/adapters/web/programs/extractVisualAtomsInBrowser.js';
import { analyzeAtomsAndOptical } from '../src/core/pipeline.js';

describe('v0.10.0 PR1 Round-2 Review Fixes (Chromium Integration)', () => {
  let browser: Browser;
  let page: Page;

  beforeAll(async () => {
    browser = await chromium.launch();
    page = await browser.newPage({ viewport: { width: 1280, height: 800 }, offline: true });
  });

  afterAll(async () => {
    await browser?.close();
  });

  it('#2 clamps out-of-range lineHeight (0.001px and 1100px) cleanly without failing wire decode', async () => {
    await page.setContent(`<!doctype html><html><body style="margin:0;padding:24px;font-family:Arial,sans-serif">
      <p style="font-size:16px;line-height:0.001px">Tiny LH paragraph</p>
      <input type="text" aria-label="Huge LH" value="Hello" style="font-size:16px;line-height:1100px;height:40px;width:200px;border:1px solid #cbd5e1" />
      <p style="font-size:16px;line-height:24px">Healthy LH paragraph</p>
    </body></html>`);
    const raw = await page.evaluate(extractVisualAtomsInBrowser<true>, {
      includeCoverage: true,
      returnJsonString: true as const,
    });
    const decoded = decodeDomExtractResult(raw);
    const tiny = decoded.typographySamples?.find((s) => s.label.includes('Tiny LH'));
    const healthy = decoded.typographySamples?.find((s) => s.label.includes('Healthy LH'));
    const inputAtom = decoded.atoms.find((a) => a.subKind === 'field');
    expect(tiny?.lineHeight).toBeUndefined();
    expect(inputAtom?.lineHeightPx).toBeUndefined();
    expect(healthy?.lineHeight).toBe(24);
  });

  it('#3 detects mixed font sizes between direct button text (10px) and child span (18px)', async () => {
    await page.setContent(`<!doctype html><html><body style="margin:0;padding:24px;font-family:Arial,sans-serif">
      <div role="toolbar" style="display:flex;gap:8px">
        <button style="font:16px Arial;padding:8px 12px;border:1px solid #cbd5e1;background:#fff">One</button>
        <button style="font:16px Arial;padding:8px 12px;border:1px solid #cbd5e1;background:#fff">Two</button>
        <button style="font:16px Arial;padding:8px 12px;border:1px solid #cbd5e1;background:#fff">Three</button>
        <button style="font:10px Arial;padding:8px 12px;border:1px solid #cbd5e1;background:#fff">Direct<span style="font-size:18px">Child</span></button>
      </div>
    </body></html>`);
    const raw = await page.evaluate(extractVisualAtomsInBrowser<true>, {
      includeCoverage: true,
      returnJsonString: true as const,
    });
    const decoded = decodeDomExtractResult(raw);
    const mixed = decoded.typographySamples?.find((s) => s.label.includes('Direct'));
    expect(mixed?.ambiguousMixedStyle).toBe(true);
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

  it('#4 unpadded 16px/18px <td> does not trigger L0 text-line-box-cramped and <td><span> does not trigger L1 prose-line-height-and-measure', async () => {
    await page.setContent(`<!doctype html><html><body style="margin:0;padding:24px;font-family:Arial,sans-serif">
      <table style="table-layout:fixed;width:100px;border-collapse:collapse">
        <tr><td style="padding:0;font:16px/18px Arial">Single</td></tr>
        <tr><td style="padding:0"><span style="font:16px/18px Arial">Several words wrapping inside nested span</span></td></tr>
      </table>
    </body></html>`);
    const raw = await page.evaluate(extractVisualAtomsInBrowser<true>, {
      includeCoverage: true,
      returnJsonString: true as const,
    });
    const decoded = decodeDomExtractResult(raw);
    const singleTd = decoded.typographySamples?.find((s) => s.label === 'Single');
    const nestedSpan = decoded.typographySamples?.find((s) => s.label.includes('Several words'));
    expect(singleTd?.role).toBe('field-value');
    expect(nestedSpan?.role).toBe('field-value');

    const analysis = analyzeAtomsAndOptical({
      atoms: decoded.atoms,
      typographySamples: decoded.typographySamples,
      viewport: decoded.viewport,
      platform: 'web',
      unit: 'px',
      lang: 'en',
      analyzerOptions: { guidelines: 'web-wcag' },
      checkPillOptical: false,
    });
    expect(analysis.findings.filter((f) => f.rule === 'text-line-box-cramped')).toHaveLength(0);
    expect(
      (analysis.guidelines?.items ?? []).filter((g) => g.id === 'prose-line-height-and-measure'),
    ).toHaveLength(0);
  });
});
