import { createServer, type Server } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, type Browser } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { decodeDomExtractResult } from '../../../src/adapters/web/extractor/wire/decode.js';
import { extractVisualAtomsInBrowser } from '../../../src/adapters/web/programs/extractVisualAtomsInBrowser.js';
import { analyzeAdvisories } from '../../../src/core/advisories/run.js';
import { evaluateFocusProbePixels } from '../../../src/core/dynamic/focus.js';
import { detectSweepCrushesInTriple, type SweepWidthSummary } from '../../../src/core/dynamic/sweep.js';
import { validateAdvisoryProfileOption } from '../../../src/core/options-validation.js';
import { analyzeAtomsAndOptical084 } from '../../../src/core/pipeline.js';
import { createPixelImage, decodePng, encodePng, type PixelImage } from '../../../src/core/png-codec.js';
import { sanitizeRouteUrlForProvenance } from '../../../src/core/url-sanitize.js';
import { scanUrls, VIEWPORT_PRESETS } from '../../../src/index.js';
import { parseCliScanArgs } from '../../../src/interfaces/cli/parse-argv.js';
import { makeBoxRect } from '../../support/step-b-fixtures.js';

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

describe('PR 3 P1 Regressions — Sweep identity, Focus AA tolerance, Partial occlusion, Budget degradation, Advisories/Provenance/Root-Cause', () => {
  let browser: Browser;
  let server: Server;
  let baseUrl = '';

  beforeAll(async () => {
    browser = await chromium.launch({ headless: true });
    server = createServer((req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      const pathname = (req.url ?? '/').split('?')[0];
      if (pathname === '/distorted-img') {
        // 100x20 raster PNG stretched into 200x200 with object-fit: fill (default)
        const pngB64 = encodePng(createPixelImage(100, 20, [37, 99, 235, 255])).toString('base64');
        res.end(`<!doctype html><html><head><style>
          body { margin: 24px; font-family: sans-serif; background: #fff; }
          #hero-img { display: block; width: 200px; height: 200px; }
        </style></head><body>
          <main>
            <h1>Gallery</h1>
            <img id="hero-img" src="data:image/png;base64,${pngB64}" alt="Banner" />
          </main>
        </body></html>`);
        return;
      }
      res.end(`<!doctype html><html><head><style>
        body { margin: 24px; font-family: sans-serif; background: #fff; color: #111; }
        button { padding: 8px 16px; border: 1px solid #cbd5e1; border-radius: 6px; background: #fff; color: #111; }
      </style></head><body>
        <main>
          <h1>Route & Budget Probe</h1>
          <button id="ok-btn" type="button">Continue</button>
        </main>
      </body></html>`);
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
    const addr = server.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;
    baseUrl = `http://127.0.0.1:${port}`;
  }, 30_000);

  afterAll(async () => {
    await browser?.close();
    if (server) await new Promise<void>((r) => server.close(() => r()));
  });

  it('P1-1 (Node): prevents cross-matching distinct controls sharing a generic selector while detecting genuine single-control non-monotonic crush with accurate widerWidth/widthAtWider', () => {
    const mkSummary = (width: number, atoms: SweepWidthSummary['atoms']): SweepWidthSummary => ({
      width,
      height: 800,
      findingCount: 0,
      overflowFindingCount: 0,
      collisionFindingCount: 0,
      horizontalOverflowPx: 0,
      gridScore: 100,
      atoms,
    });

    // Negative FP: two distinct buttons sharing the exact same truncated identity
    const dupId = 'control:div > div > div > button';
    const w1440 = mkSummary(1440, [
      { identity: dupId, selector: 'div > div > div > button', kind: 'control', rect: makeBoxRect(10, 10, 364, 36) },
      { identity: dupId, selector: 'div > div > div > button', kind: 'control', rect: makeBoxRect(400, 10, 79, 36) },
    ]);
    const w1280 = mkSummary(1280, [
      { identity: dupId, selector: 'div > div > div > button', kind: 'control', rect: makeBoxRect(10, 10, 364, 36) },
      { identity: dupId, selector: 'div > div > div > button', kind: 'control', rect: makeBoxRect(400, 10, 79, 36) },
    ]);
    const w1024 = mkSummary(1024, [
      { identity: dupId, selector: 'div > div > div > button', kind: 'control', rect: makeBoxRect(10, 10, 364, 36) },
      { identity: dupId, selector: 'div > div > div > button', kind: 'control', rect: makeBoxRect(400, 10, 79, 36) },
    ]);
    expect(detectSweepCrushesInTriple(w1440, w1280, w1024, new Set(), 'en')).toEqual([]);

    // Positive TP: single uniquely identified control crushed at 768px (340 -> 140 -> 320), even if passed out of order
    const realWider = mkSummary(1024, [
      { identity: 'control:#cta-btn', selector: '#cta-btn', kind: 'control', rect: makeBoxRect(20, 20, 340, 40) },
    ]);
    const realMid = mkSummary(768, [
      { identity: 'control:#cta-btn', selector: '#cta-btn', kind: 'control', rect: makeBoxRect(20, 20, 140, 40) },
    ]);
    const realNarrow = mkSummary(430, [
      { identity: 'control:#cta-btn', selector: '#cta-btn', kind: 'control', rect: makeBoxRect(20, 20, 320, 40) },
    ]);
    const crushes = detectSweepCrushesInTriple(realNarrow, realWider, realMid, new Set(), 'en');
    expect(crushes).toHaveLength(1);
    expect(crushes[0]).toMatchObject({
      selector: '#cta-btn',
      widerWidth: 1024,
      crushedAtWidth: 768,
      narrowerWidth: 430,
      widthAtWider: 340,
      widthAtCrushed: 140,
      widthAtNarrower: 320,
    });
  });

  it('P1-2 (Node): applies 10% AA/rounded-corner tolerance to unclipped high-contrast focus rings while catching thin/clipped/low-contrast rings and keeping SC 2.4.11 exact', () => {
    // Target: 100x22 at (20,20..120,42) -> nominal requiredArea = 4*(100+22) = 488 px²
    const targetRect = makeBoxRect(20, 20, 100, 22);
    const captureClip = makeBoxRect(0, 0, 140, 62);
    const before = createPixelImage(140, 62, [255, 255, 255, 255]);

    // 1. Negative FP: unclipped, fully visible, high-contrast black ring with 468 px² (~95.9% of 488, e.g. rounded corners)
    const focusedNear = createPixelImage(140, 62, [255, 255, 255, 255]);
    // Top+bottom 2px bars: 94*2*2 = 376 px; left+right 2px bars: 23*2*2 = 92 px -> total 468 px² >= 439.2
    fillRect(focusedNear, 23, 18, 94, 2, [0, 0, 0, 255]);
    fillRect(focusedNear, 23, 42, 94, 2, [0, 0, 0, 255]);
    fillRect(focusedNear, 18, 19, 2, 23, [0, 0, 0, 255]);
    fillRect(focusedNear, 120, 19, 2, 23, [0, 0, 0, 255]);

    const cleanRes = evaluateFocusProbePixels(
      { selector: '#rounded-ok', targetRect, captureClip, scaleFactor: 1, lang: 'en' },
      { before, focused: focusedNear, after: before },
    );
    expect(cleanRes.highContrastAreaCssPx2).toBe(468);
    expect(cleanRes.visibleFraction).toBe(1);
    expect(cleanRes.clippedEdges).toEqual([]);
    expect(cleanRes.referenceItems.some((r) => r.id === 'focus-appearance')).toBe(false);

    // 2. Positive TP: genuinely thin 1px ring (~244 px²) STILL emits focus-appearance
    const focusedThin = createPixelImage(140, 62, [255, 255, 255, 255]);
    fillRect(focusedThin, 20, 19, 100, 1, [0, 0, 0, 255]);
    fillRect(focusedThin, 20, 42, 100, 1, [0, 0, 0, 255]);
    fillRect(focusedThin, 19, 20, 1, 22, [0, 0, 0, 255]);
    fillRect(focusedThin, 120, 20, 1, 22, [0, 0, 0, 255]);
    const thinRes = evaluateFocusProbePixels(
      { selector: '#thin-1px', targetRect, captureClip, scaleFactor: 1, lang: 'en' },
      { before, focused: focusedThin, after: before },
    );
    expect(thinRes.referenceItems.some((r) => r.id === 'focus-appearance')).toBe(true);

    // 3. Positive TP: clipped ring with 468 px² does NOT get AA tolerance -> emits focus-appearance AND focus-ring-clipped
    const clippedRes = evaluateFocusProbePixels(
      {
        selector: '#clipped-ring',
        targetRect,
        captureClip,
        clipAncestorRect: makeBoxRect(18, 20, 104, 24),
        expectedOutwardRingPx: 2,
        scaleFactor: 1,
        lang: 'en',
      },
      { before, focused: focusedNear, after: before },
    );
    expect(clippedRes.clippedEdges).toContain('top');
    expect(clippedRes.referenceItems.some((r) => r.id === 'focus-appearance')).toBe(true);

    // 4. SC 2.4.11 contract: 50% partial obscuration does not emit focus-not-obscured; 100% full obscuration DOES
    const halfOcc = evaluateFocusProbePixels(
      {
        selector: '#half-occ',
        targetRect,
        captureClip,
        occlusionMasks: [makeBoxRect(20, 20, 50, 22)],
        scaleFactor: 1,
        lang: 'en',
      },
      { before, focused: focusedNear, after: before },
    );
    expect(halfOcc.visibleFraction).toBe(0.5);
    expect(halfOcc.referenceItems.some((r) => r.id === 'focus-not-obscured')).toBe(false);

    const fullOcc = evaluateFocusProbePixels(
      {
        selector: '#full-occ',
        targetRect,
        captureClip,
        occlusionMasks: [targetRect],
        scaleFactor: 1,
        lang: 'en',
      },
      { before, focused: focusedNear, after: before },
    );
    expect(fullOcc.visibleFraction).toBe(0);
    expect(fullOcc.referenceItems.some((r) => r.id === 'focus-not-obscured')).toBe(true);
  });

  it('P1-3 (Real Chromium): skips field-text-optical-drift when an absolute floating popup covers the lower half of an input while catching unoccluded drift', async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    try {
      await page.setContent(`<!doctype html><html><head><style>
        * { box-sizing: border-box; }
        body { margin: 40px; font-family: sans-serif; background: #fff; }
        .wrap { position: relative; width: 320px; }
        #search-box {
          width: 320px; height: 42px; border: 1px solid #94a3b8; border-radius: 6px;
          padding: 0 12px; font-size: 15px; background: #ffffff; color: #0f172a;
        }
        #popup-cover {
          position: absolute; left: 0; top: 22px; width: 320px; height: 90px;
          background: #1d4ed8; color: #fff; padding: 12px;
        }
      </style></head><body>
        <div class="wrap">
          <input id="search-box" type="text" value="Suche" />
          <div id="popup-cover">Cookie Hinweis</div>
        </div>
      </body></html>`);

      const occExtract = decodeDomExtractResult(
        await page.evaluate(extractVisualAtomsInBrowser<true>, { returnJsonString: true as const }),
      );
      const occShot = decodePng(await page.screenshot());
      const occAnalysis = analyzeAtomsAndOptical084({
        atoms: occExtract.atoms,
        viewport: occExtract.viewport,
        platform: 'web',
        unit: 'px',
        scaleFactor: 1,
        opticalOcclusions: occExtract.opticalOcclusions,
        decodedScreenshot: occShot,
        lang: 'en',
      });
      expect(
        occAnalysis.findings.some(
          (f) => f.rule === 'field-text-optical-drift' && f.subject.selector === '#search-box',
        ),
      ).toBe(false);

      // Positive TP control: remove popup and skew input padding -> field-text-optical-drift MUST fire
      await page.evaluate(() => {
        document.getElementById('popup-cover')?.remove();
        const input = document.getElementById('search-box') as HTMLInputElement;
        input.style.paddingTop = '1px';
        input.style.paddingBottom = '18px';
      });
      const tpExtract = decodeDomExtractResult(
        await page.evaluate(extractVisualAtomsInBrowser<true>, { returnJsonString: true as const }),
      );
      const tpShot = decodePng(await page.screenshot());
      const tpAnalysis = analyzeAtomsAndOptical084({
        atoms: tpExtract.atoms,
        viewport: tpExtract.viewport,
        platform: 'web',
        unit: 'px',
        scaleFactor: 1,
        opticalOcclusions: tpExtract.opticalOcclusions,
        decodedScreenshot: tpShot,
        lang: 'en',
      });
      expect(
        tpAnalysis.findings.some(
          (f) => f.rule === 'field-text-optical-drift' && f.subject.selector === '#search-box',
        ),
      ).toBe(true);
    } finally {
      await page.close();
    }
  });

  it('P1-4 (Real Chromium): degrades tight remaining screenshot budget (<1500ms) into imageErrors + phase:complete with full geometric analysis intact', async () => {
    const outDir = mkdtempSync(join(tmpdir(), 'caliper-p14-budget-'));
    try {
      // Total budget 3000ms; spend ~2100ms in waitAfterLoadMs so <1500ms remains when overview screenshot starts
      const res = await scanUrls({
        urls: [`${baseUrl}/`],
        viewports: [VIEWPORT_PRESETS['13inch']],
        outDir,
        timeoutMs: 3000,
        waitAfterLoadMs: 2100,
        captureScreenshots: 'always',
        checkPillOptical: false,
      });
      const view = res.results[0];
      expect(view.phase).toBe('complete');
      expect(view.error).toBeUndefined();
      expect(view.analysis.metrics.totalAtoms).toBeGreaterThan(0);
      expect(view.imageErrors?.some((e) => /overview: skipped \(tight remaining budget/.test(e))).toBe(true);
    } finally {
      rmSync(outDir, { recursive: true, force: true });
    }
  }, 20_000);

  it('P1-5 (Node + Real Chromium): supports --advisories ai-slop,craft & all, preserves sanitized route query/hash in provenance.key.requested without leaking secrets, and wires --root-cause onto pageMeta distorted images', async () => {
    // 1. Advisories multi-select parsing & combined execution
    expect(validateAdvisoryProfileOption('ai-slop,craft')).toBe('all');
    expect(validateAdvisoryProfileOption('craft,ai-slop')).toBe('all');
    expect(validateAdvisoryProfileOption('all')).toBe('all');
    expect(() => validateAdvisoryProfileOption('off,craft')).toThrow(RangeError);
    expect(() => validateAdvisoryProfileOption('ai-slop,bogus')).toThrow(RangeError);

    const parsedCli = await parseCliScanArgs(
      'scan',
      ['http://example.test/', '--advisories', 'ai-slop,craft'],
      {},
    );
    expect(parsedCli.analyzerOptions?.advisories).toBe('all');

    const combinedAdv = analyzeAdvisories({
      mode: 'all',
      lang: 'en',
      workspace: {
        hasDockedPrimarySidebar: true,
        measuredTableRowCount: 5,
        formControlRatio: 0.2,
        heroEvidenceScore: 0,
        totalInteractiveCount: 10,
        peerFilterGroups: [],
        kpiGrids: [],
        desktopPrimaryNavEllipsis: [],
        actionBars: [],
        formLabelGroups: [],
        truncated: false,
        nodesVisited: 20,
      },
    });
    expect(combinedAdv?.mode).toBe('all');
    expect(combinedAdv?.state).toBe('measured');

    // 2. Provenance route identity preservation & secret redaction
    expect(
      sanitizeRouteUrlForProvenance('https://vant-ui.github.io/vant/#/en-US/form'),
    ).toBe('https://vant-ui.github.io/vant/#/en-US/form');
    expect(
      sanitizeRouteUrlForProvenance('https://pkg.go.dev/search?q=http&token=SECRET_999&api_key=XYZ'),
    ).toBe('https://pkg.go.dev/search?q=http');
    expect(
      sanitizeRouteUrlForProvenance(
        'https://user:pass@app.test/devtools/browser/SECRET-UUID/cb?q=ok&jwt=eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjMifQ.sig#access_token=TOP_SECRET',
      ),
    ).toBe('https://app.test/devtools/browser/<redacted>/cb?q=ok');

    // 3. Real Chromium E2E: provenance.key.requested preserves route + --root-cause attaches missing-object-fit
    const routeRes = await scanUrls({
      urls: [`${baseUrl}/?q=http&token=SECRET_SHOULD_NOT_LEAK#/en-US/form`],
      viewports: [VIEWPORT_PRESETS['13inch']],
      captureScreenshots: 'never',
      checkPillOptical: false,
    });
    const rView = routeRes.results[0];
    expect(rView.provenance?.key.requested).toBe(`${baseUrl}/?q=http#/en-US/form`);
    expect(JSON.stringify(rView)).not.toContain('SECRET_SHOULD_NOT_LEAK');

    const rcRes = await scanUrls({
      urls: [`${baseUrl}/distorted-img`],
      viewports: [VIEWPORT_PRESETS['iphone-15']],
      rootCause: true,
      captureScreenshots: 'never',
      checkPillOptical: false,
    });
    const imgFinding = rcRes.results[0].analysis.findings.find(
      (f) => f.rule === 'image-aspect-distortion' && f.subject.selector === '#hero-img',
    );
    expect(imgFinding).toBeDefined();
    expect((imgFinding as { rootCause?: { patternId: string } }).rootCause?.patternId).toBe(
      'missing-object-fit',
    );
  }, 30_000);
});
