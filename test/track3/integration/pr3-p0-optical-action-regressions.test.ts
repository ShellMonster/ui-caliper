import { chromium, type Browser } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { decodeDomExtractResult } from '../../../src/adapters/web/extractor/wire/decode.js';
import { extractVisualAtomsInBrowser } from '../../../src/adapters/web/programs/extractVisualAtomsInBrowser.js';
import { evaluateActionTextWitness } from '../../../src/core/optical/v2/action-text.js';
import { runOpticalV2 } from '../../../src/core/optical/v2/run.js';
import { analyzeAtomsAndOptical084 } from '../../../src/core/pipeline.js';
import { createPixelImage, decodePng, type PixelImage } from '../../../src/core/png-codec.js';
import {
  deepFreeze,
  makeBoxRect,
  makeFrozenActionFixture,
  makeFrozenAtom,
  makeFrozenPageContext,
} from '../../support/step-b-fixtures.js';

function fillRect(
  img: PixelImage,
  x0: number,
  y0: number,
  w: number,
  h: number,
  rgba: readonly [number, number, number, number],
): void {
  const xEnd = Math.min(img.width, x0 + w);
  const yEnd = Math.min(img.height, y0 + h);
  for (let y = Math.max(0, y0); y < yEnd; y++) {
    for (let x = Math.max(0, x0); x < xEnd; x++) {
      const idx = (y * img.width + x) * 4;
      img.data[idx] = rgba[0];
      img.data[idx + 1] = rgba[1];
      img.data[idx + 2] = rgba[2];
      img.data[idx + 3] = rgba[3];
    }
  }
}

describe('PR 3 P0 Regressions — APCA Lc consistency & action-text FP filters', () => {
  let browser: Browser;

  beforeAll(async () => {
    browser = await chromium.launch({ headless: true });
  }, 30_000);

  afterAll(async () => {
    await browser?.close();
  });

  it('P0-1 (Node): never emits Lc=0 on high-contrast WCAG text even when a single halo edge bin is noisy, while keeping genuine low-contrast #767676 firing apca-readability', () => {
    // High-contrast 21:1 black text on white button with 1 noisy gray edge smudge on the right edge
    const img = createPixelImage(240, 80, [245, 245, 245, 255]);
    fillRect(img, 20, 16, 160, 40, [255, 255, 255, 255]);
    for (let x = 36; x < 156; x += 6) {
      fillRect(img, x, 26, 2, 18, [0, 0, 0, 255]);
    }
    // Single noisy edge bin where fg matches local smudge
    fillRect(img, 158, 24, 8, 22, [210, 210, 210, 255]);

    const highAtom = makeFrozenAtom('A-high', makeBoxRect(20, 16, 160, 40), {
      kind: 'control',
      subKind: 'button',
      tag: 'button',
      label: 'button "Cart"',
      text: 'Cart',
      fontSizePx: 14,
      fontWeight: 400,
      hasDistinctSurface: true,
    });
    const highRes = runOpticalV2({
      context: makeFrozenPageContext({ width: 240, height: 80 }),
      screenshot: img,
      baseMeasurements: [
        {
          atom: highAtom,
          metrics: {
            pillRect: highAtom.rect,
            inkRect: makeBoxRect(36, 26, 130, 18),
            topGap: 10,
            bottomGap: 12,
            asymmetry: -2,
            leftGap: 16,
            rightGap: 14,
            horizontalAsymmetry: 2,
            textLeftInset: 16,
            hasDescender: false,
            contrastRatio: 21,
            hasPixelSurface: true,
            unit: 'px',
          },
          measuredFgRgb: [0, 0, 0],
          measuredBgRgb: [255, 255, 255],
        },
      ],
      options: { lang: 'en' },
    });

    expect(highRes.enrichedMeasurements[0].metrics.apcaLc).toBeGreaterThan(100);
    expect(highRes.apcaReferences).toHaveLength(0);

    // Positive TP control: #767676 on #ffffff (WCAG ~4.54:1, APCA ~70.8 < 75 for 14px 400)
    const lowImg = createPixelImage(240, 80, [245, 245, 245, 255]);
    fillRect(lowImg, 20, 16, 160, 40, [255, 255, 255, 255]);
    for (let x = 36; x < 156; x += 6) {
      fillRect(lowImg, x, 26, 2, 18, [0x76, 0x76, 0x76, 255]);
    }
    const lowAtom = makeFrozenAtom('A-low', makeBoxRect(20, 16, 160, 40), {
      kind: 'control',
      subKind: 'button',
      tag: 'button',
      label: 'button "Details"',
      text: 'Details',
      fontSizePx: 14,
      fontWeight: 400,
      hasDistinctSurface: true,
    });
    const lowRes = runOpticalV2({
      context: makeFrozenPageContext({ width: 240, height: 80 }),
      screenshot: lowImg,
      baseMeasurements: [
        {
          atom: lowAtom,
          metrics: {
            pillRect: lowAtom.rect,
            inkRect: makeBoxRect(36, 26, 120, 18),
            topGap: 10,
            bottomGap: 12,
            asymmetry: -2,
            leftGap: 16,
            rightGap: 24,
            horizontalAsymmetry: -8,
            textLeftInset: 16,
            hasDescender: false,
            contrastRatio: 4.54,
            hasPixelSurface: true,
            unit: 'px',
          },
          measuredFgRgb: [0x76, 0x76, 0x76],
          measuredBgRgb: [255, 255, 255],
        },
      ],
      options: { lang: 'en' },
    });
    expect(lowRes.enrichedMeasurements[0].metrics.apcaLc).toBeGreaterThan(68);
    expect(lowRes.enrichedMeasurements[0].metrics.apcaLc).toBeLessThan(75);
    expect(lowRes.apcaReferences).toHaveLength(1);
    expect(lowRes.apcaReferences[0].id).toBe('apca-readability');
  });

  it('P0-2 (Node): rejects pure decorative symbols and smooth unrendered gradient patches without losing real low-contrast glyph detection', () => {
    const fixture = makeFrozenActionFixture();
    const img = createPixelImage(800, 300, [255, 255, 255, 255]);
    const line = fixture.witness.lines[0];

    // 1. Pure decorative symbol `▩` / `▲` / `!` -> unverified (non-alphanumeric-glyph)
    for (const sym of ['▩', '▲', '▼', '!']) {
      const symWitness = deepFreeze({
        ...fixture.witness,
        subject: { ...fixture.witness.subject, label: sym },
      });
      const res = evaluateActionTextWitness(symWitness, img, 1, { lang: 'en' });
      expect(res.verdict.state).toBe('unverified');
      expect(res.verdict.reason).toBe('non-alphanumeric-glyph');
      expect(res.finding).toBeUndefined();
    }

    // 2. Smooth unrendered gradient patch (no crisp glyph stroke edges) -> unverified (no-glyph-edges)
    const gradImg = createPixelImage(800, 300, [30, 80, 160, 255]);
    for (let x = line.left; x < line.right; x++) {
      const t = (x - line.left) / Math.max(1, line.width - 1);
      const r = Math.round(30 + t * 28);
      const g = Math.round(80 + t * 28);
      const b = Math.round(160 + t * 28);
      fillRect(gradImg, x, line.top, 1, line.height, [r, g, b, 255]);
    }
    const gradRes = evaluateActionTextWitness(fixture.witness, gradImg, 1, { lang: 'en' });
    expect(gradRes.verdict.state).toBe('unverified');
    expect(gradRes.verdict.reason).toBe('no-glyph-edges');
    expect(gradRes.finding).toBeUndefined();

    // 3. Positive TP control: genuine low-contrast #bbbbbb text strokes on white STILL fails
    for (let x = line.left + 2; x < line.right - 2; x += 4) {
      fillRect(img, x, line.top + 2, 2, Math.max(4, line.height - 4), [0xbb, 0xbb, 0xbb, 255]);
    }
    const tpRes = evaluateActionTextWitness(fixture.witness, img, 1, { lang: 'en' });
    expect(tpRes.verdict.state).toBe('failed');
    expect(tpRes.finding?.rule).toBe('low-contrast-text');
  });

  it('P0-1 + P0-2 (Real Chromium): filters collapsed/hidden hover dropdowns, decorative symbols, and SVG-only/RTL-offscreen nav links while catching real low-contrast actions and high-contrast buttons never emit Lc=0', async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    try {
      await page.setContent(`<!doctype html><html><head><style>
        * { box-sizing: border-box; }
        body { margin: 0; font-family: sans-serif; background: #ffffff; color: #000000; }
        .hero { position: relative; height: 220px; background: linear-gradient(90deg, #1d4ed8, #2563eb); padding: 24px; }
        /* Collapsed height:0 overflow:hidden hover dropdown */
        .dd-height { max-height: 0; overflow: hidden; }
        /* opacity:0 dropdown */
        .dd-opacity { opacity: 0; pointer-events: none; }
        /* clip-path collapsed dropdown */
        .dd-clip { clip-path: inset(0 0 100% 0); }
        /* scaleY(0) dropdown */
        .dd-scale { transform: scaleY(0); }
        /* z-index:-1 hidden dropdown behind opaque hero */
        .dd-behind { position: absolute; top: 40px; left: 40px; z-index: -1; }
        .dd-behind a, .dd-height a, .dd-opacity a, .dd-clip a, .dd-scale a {
          display: inline-block; padding: 8px 12px; color: #1e40af; text-decoration: none; font-size: 14px;
        }
        .bar { display: flex; gap: 16px; align-items: center; padding: 24px; background: #ffffff; }
        .hc-btn { padding: 8px 16px; border: 1px solid #000000; background: #ffffff; color: #000000; font-size: 14px; border-radius: 6px; }
        .low-apca-btn { padding: 8px 16px; border: 1px solid #cbd5e1; background: #ffffff; color: #767676; font-size: 14px; border-radius: 6px; }
        .sym-btn { border: 0; background: transparent; color: #bbbbbb; font-size: 16px; padding: 4px 8px; }
        .svg-only { display: inline-flex; align-items: center; justify-content: center; width: 40px; height: 40px; overflow: hidden; position: relative; }
        .svg-only .sr { position: absolute; left: -9999px; width: 1px; height: 1px; overflow: hidden; }
        .real-low-link { color: #bbbbbb; text-decoration: none; font-size: 14px; padding: 6px 10px; }
      </style></head><body>
        <div class="hero">
          <div class="dd-height"><a id="hidden-h" href="#1">伺服电机</a></div>
          <div class="dd-opacity"><a id="hidden-op" href="#2">关于思格</a></div>
          <div class="dd-clip"><a id="hidden-cp" href="#3">机构设置</a></div>
          <div class="dd-scale"><a id="hidden-sc" href="#4">学校领导</a></div>
        </div>
        <div class="dd-behind"><a id="hidden-z" href="#5">隐藏菜单</a></div>

        <div class="bar">
          <button id="hc-cart" class="hc-btn" type="button">Cart</button>
          <button id="low-apca" class="low-apca-btn" type="button">Details</button>
          <button id="sym-grid" class="sym-btn" type="button">▩</button>
          <button id="sym-tri" class="sym-btn" type="button">▲</button>
          <a id="svg-nav" class="svg-only" href="#home" dir="rtl">
            <svg width="24" height="24" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10" fill="#cbd5e1"/></svg>
            <span class="sr">خانه</span>
          </a>
          <a id="real-low" class="real-low-link" href="#pay">Pay now</a>
        </div>
      </body></html>`);

      const extracted = decodeDomExtractResult(
        await page.evaluate(extractVisualAtomsInBrowser<true>, {
          includeCoverage: true,
          returnJsonString: true as const,
        }),
      );
      const shotBuf = await page.screenshot();
      const decodedScreenshot = decodePng(shotBuf);

      const actionSelectors = (extracted.witnesses ?? [])
        .filter((w) => w.kind === 'action')
        .map((w) => w.subject.selector);

      // All 5 hidden dropdowns, pure symbols, and SVG-only offscreen-text nav link must be excluded!
      for (const excluded of [
        '#hidden-h',
        '#hidden-op',
        '#hidden-cp',
        '#hidden-sc',
        '#hidden-z',
        '#sym-grid',
        '#sym-tri',
        '#svg-nav',
      ]) {
        expect(actionSelectors).not.toContain(excluded);
      }
      // Positive TP: real visible low-contrast borderless action link IS collected!
      expect(actionSelectors).toContain('#real-low');

      const analysis = analyzeAtomsAndOptical084({
        atoms: extracted.atoms,
        viewport: extracted.viewport,
        platform: 'web',
        unit: 'px',
        scaleFactor: 1,
        decodedScreenshot,
        opticalV2: true,
        extendedChecks: true,
        extendedContext: {
          key: {
            ordinal: 1,
            requested: 'http://example.test/',
            effective: 'http://example.test/',
            platform: 'web',
            profile: 'desktop',
            width: 1280,
            height: 800,
            scheme: 'no-preference',
            motion: 'no-preference',
            step: 0,
            fold: 0,
            scrollX: 0,
            scrollY: 0,
            layerPath: ['base'],
          },
          generation: 1,
          frameId: extracted.frameId,
          unit: 'px',
          scaleFactor: 1,
          scopes: extracted.scopes ?? [],
          atoms: extracted.atoms,
          targets: { state: 'not-run', reason: 'guidelines-off' },
          masks: { state: 'measured', data: extracted.opticalOcclusions ?? [], truncated: false },
          witnesses: {
            state: 'measured',
            data: extracted.witnesses ?? [],
            truncated: Boolean(extracted.budgets?.truncated),
          },
          styles: { state: 'not-run', reason: 'not-requested' },
          workspace: { state: 'not-run', reason: 'advisories-off' },
          pageMeta: extracted.pageMeta,
          stats: extracted.stats,
        },
        lang: 'en',
      });

      // Positive TP: #real-low emits low-contrast-text
      const lowFindings = analysis.findings.filter((f) => f.rule === 'low-contrast-text');
      expect(lowFindings.some((f) => f.subject.selector === '#real-low')).toBe(true);
      // Negative FP: none of the hidden dropdowns / symbols / svg-only nav links fire
      expect(
        lowFindings.some((f) =>
          ['#hidden-h', '#hidden-op', '#hidden-cp', '#hidden-sc', '#hidden-z', '#sym-grid', '#sym-tri', '#svg-nav'].includes(
            f.subject.selector,
          ),
        ),
      ).toBe(false);

      // P0-1 Real Chromium: #hc-cart (21:1 black on white) NEVER emits apca-readability or Lc=0;
      // #low-apca (#767676 on #fff) DOES emit apca-readability with valid non-zero Lc!
      const apcaItems = (analysis.guidelines?.items ?? []).filter(
        (i): i is typeof i & { readonly id: 'apca-readability'; readonly measured?: { readonly lc?: number } } =>
          i.id === 'apca-readability',
      );
      expect(
        apcaItems.some((i) => i.message.includes('Cart') || i.message.includes('#hc-cart')),
      ).toBe(false);
      expect(apcaItems.some((i) => i.measured?.lc === 0)).toBe(false);
      const detailsApca = apcaItems.find(
        (i) => i.message.includes('Details') || i.message.includes('#low-apca'),
      );
      expect(detailsApca).toBeDefined();
      expect(Math.abs(detailsApca!.measured!.lc!)).toBeGreaterThan(55);
    } finally {
      await page.close();
    }
  }, 45_000);
});
