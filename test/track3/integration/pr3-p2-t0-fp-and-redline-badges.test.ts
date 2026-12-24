import { chromium, type Browser } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { decodeDomExtractResult } from '../../../src/adapters/web/extractor/wire/decode.js';
import { extractVisualAtomsInBrowser } from '../../../src/adapters/web/programs/extractVisualAtomsInBrowser.js';
import { evaluatePeerOpticalFindings } from '../../../src/core/optical/peers.js';
import { normalizePillOpticalOptions, type PillOpticalMeasurement } from '../../../src/core/optical/primitives.js';
import { placeRedlineBadge, type PlacedBadgeRect } from '../../../src/core/offscreen-redline.js';
import { analyzeAtomsAndOptical084 } from '../../../src/core/pipeline.js';
import { decodePng } from '../../../src/core/png-codec.js';
import type { LayoutFinding } from '../../../src/core/types/l0/finding.js';
import { makeBoxRect, makeFrozenAtom } from '../../support/step-b-fixtures.js';

describe('PR 3 P2 Regressions — Split-button/collapsed dropdowns, Pill bars/CJK mix, Card stratification/empty clip, Redline badge collision avoidance', () => {
  let browser: Browser;

  beforeAll(async () => {
    browser = await chromium.launch({ headless: true });
  }, 30_000);

  afterAll(async () => {
    await browser?.close();
  });

  it('P2-1 (Real Chromium): exempts split-button toggle over transparent sibling <a> padding and prunes collapsed CSS dropdowns while catching real button-over-text overlap', async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    try {
      await page.setContent(`<!doctype html><html><head><style>
        * { box-sizing: border-box; }
        body { margin: 24px; font-family: sans-serif; background: #fff; }
        nav ul { list-style: none; margin: 0; padding: 0; display: flex; gap: 24px; }
        nav li { position: relative; }
        .split-link {
          display: inline-block; padding: 10px 44px 10px 12px; color: #0f172a;
          text-decoration: none; font-size: 15px; background: transparent;
        }
        .split-toggle {
          position: absolute; right: 4px; top: 6px; width: 28px; height: 28px;
          border: 1px solid #cbd5e1; background: #f8fafc; border-radius: 4px;
        }
        /* Collapsed CSS dropdown menu with height:0 overflow:hidden + overlapping items inside */
        .collapsed-dd { height: 0; overflow: hidden; width: 220px; }
        .collapsed-dd a { display: block; height: 32px; margin-top: -24px; background: #fff; }
        /* Positive TP: toggle directly overlaps text of sibling <a> */
        .bad-link {
          display: inline-block; padding: 10px 12px; color: #0f172a; text-decoration: none; font-size: 15px;
        }
        .bad-toggle {
          position: absolute; left: 20px; top: 6px; width: 28px; height: 28px;
          border: 1px solid #cbd5e1; background: #f8fafc;
        }
      </style></head><body>
        <nav aria-label="Main">
          <ul>
            <li id="good-item">
              <a id="good-a" class="split-link" href="#admissions">Admissions</a>
              <button id="good-btn" class="split-toggle" type="button" aria-expanded="false">▾</button>
              <div class="collapsed-dd">
                <a id="dd-1" href="#sub1">Submenu Item 1</a>
                <a id="dd-2" href="#sub2">Submenu Item 2</a>
                <a id="dd-3" href="#sub3">Submenu Item 3</a>
              </div>
            </li>
            <li id="bad-item">
              <a id="bad-a" class="bad-link" href="#research">Research Programs</a>
              <button id="bad-btn" class="bad-toggle" type="button" aria-expanded="false">▾</button>
            </li>
          </ul>
        </nav>
      </body></html>`);

      const ext = decodeDomExtractResult(
        await page.evaluate(extractVisualAtomsInBrowser<true>, { returnJsonString: true as const }),
      );
      const analysis = analyzeAtomsAndOptical084({
        atoms: ext.atoms,
        viewport: ext.viewport,
        platform: 'web',
        unit: 'px',
        scaleFactor: 1,
        pageMeta: ext.pageMeta,
        checkPillOptical: false,
        lang: 'en',
      });

      // Collapsed dropdown links must NOT be extracted at all
      expect(ext.atoms.some((a) => ['#dd-1', '#dd-2', '#dd-3'].includes(a.selector))).toBe(false);

      const overlaps = analysis.findings.filter((f) => f.rule === 'element-overlap');
      // Negative FP: split-button over transparent padding emits ZERO element-overlap
      expect(
        overlaps.some(
          (f) =>
            (f.subject.selector === '#good-btn' && f.anchor.selector === '#good-a') ||
            (f.subject.selector === '#good-a' && f.anchor.selector === '#good-btn'),
        ),
      ).toBe(false);
      // Positive TP: button overlapping actual link text DOES emit element-overlap
      expect(
        overlaps.some(
          (f) =>
            (f.subject.selector === '#bad-btn' && f.anchor.selector === '#bad-a') ||
            (f.subject.selector === '#bad-a' && f.anchor.selector === '#bad-btn'),
        ),
      ).toBe(true);
    } finally {
      await page.close();
    }
  });

  it('P2-2 (Node + Real Chromium): excludes left-aligned wide bars from pill-text-horizontal-asymmetry and relaxes CJK/Latin mix in pill-group-text-padding-drift while preserving real TPs', async () => {
    // 1. Node: CJK vs Latin mix in pill-group-text-padding-drift
    const opts = normalizePillOpticalOptions({ lang: 'en' });
    const cjkAtom = makeFrozenAtom('A-cjk', makeBoxRect(20, 20, 120, 28), {
      subKind: 'pill',
      controlTag: 'pill',
      controlGroupId: 'tags',
      text: 'AIエージェント',
      label: 'a "AIエージェント"',
      hasDistinctSurface: true,
    });
    const latinAtom = makeFrozenAtom('A-lat', makeBoxRect(150, 20, 80, 28), {
      subKind: 'pill',
      controlTag: 'pill',
      controlGroupId: 'tags',
      text: 'Claude',
      label: 'a "Claude"',
      hasDistinctSurface: true,
    });
    const latinBadAtom = makeFrozenAtom('A-lat-bad', makeBoxRect(240, 20, 80, 28), {
      subKind: 'pill',
      controlTag: 'pill',
      controlGroupId: 'tags',
      text: 'Gemini',
      label: 'a "Gemini"',
      hasDistinctSurface: true,
    });

    const mkMeas = (
      atom: typeof cjkAtom,
      topGap: number,
      bottomGap: number,
      centroidOffsetY: number,
    ): PillOpticalMeasurement => ({
      atom,
      metrics: {
        pillRect: atom.rect,
        inkRect: makeBoxRect(atom.rect.left + 8, atom.rect.top + topGap, atom.rect.width - 16, atom.rect.height - topGap - bottomGap),
        topGap,
        bottomGap,
        asymmetry: topGap - bottomGap,
        leftGap: 8,
        rightGap: 8,
        horizontalAsymmetry: 0,
        textLeftInset: 8,
        inkCentroidOffsetY: centroidOffsetY,
        hasDescender: false,
        unit: 'px',
      },
    });

    // Negative FP: CJK (T:6/B:6, centroid 0) vs Latin (T:8/B:6, centroid +0.8 — 2px topGap optical font box delta, identical CSS padding)
    const mixFindings: LayoutFinding[] = [];
    evaluatePeerOpticalFindings(
      [mkMeas(cjkAtom, 6, 6, 0), mkMeas(latinAtom, 8, 6, 0.8)],
      new Set(),
      'px',
      opts,
      mixFindings,
    );
    expect(mixFindings.filter((f) => f.rule === 'pill-group-text-padding-drift')).toEqual([]);

    // Positive TP: two Latin pills where one has genuine 4px vertical drift STILL fires!
    const tpFindings: LayoutFinding[] = [];
    evaluatePeerOpticalFindings(
      [mkMeas(latinAtom, 7, 7, 0), mkMeas(latinBadAtom, 11, 3, 4.0)],
      new Set(),
      'px',
      opts,
      tpFindings,
    );
    expect(tpFindings.some((f) => f.rule === 'pill-group-text-padding-drift')).toBe(true);

    // 2. Real Chromium: wide left-aligned calendar event bar vs centered skewed pill
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    try {
      await page.setContent(`<!doctype html><html><head><style>
        * { box-sizing: border-box; }
        body { margin: 24px; font-family: sans-serif; background: #fff; }
        #cal-bar {
          display: block; width: 220px; height: 26px; line-height: 26px;
          padding: 0 8px; border-radius: 13px; background: #dbeafe; color: #1e3a8a;
          text-align: left; font-size: 13px; border: 1px solid #93c5fd; margin-bottom: 24px;
        }
        #skewed-pill {
          display: inline-flex; align-items: center; justify-content: center;
          height: 30px; padding: 0 4px 0 24px; border-radius: 15px;
          background: #fef3c7; color: #78350f; border: 1px solid #f59e0b; font-size: 13px;
        }
      </style></head><body>
        <main>
          <a id="cal-bar" href="#evt">Sprint Planning</a>
          <a id="skewed-pill" href="#apply">Apply Now</a>
        </main>
      </body></html>`);

      const ext = decodeDomExtractResult(
        await page.evaluate(extractVisualAtomsInBrowser<true>, { returnJsonString: true as const }),
      );
      const shot = decodePng(await page.screenshot());
      const analysis = analyzeAtomsAndOptical084({
        atoms: ext.atoms,
        viewport: ext.viewport,
        platform: 'web',
        unit: 'px',
        scaleFactor: 1,
        decodedScreenshot: shot,
        lang: 'en',
      });
      const hFindings = analysis.findings.filter((f) => f.rule === 'pill-text-horizontal-asymmetry');
      expect(hFindings.some((f) => f.subject.selector === '#cal-bar')).toBe(false);
      expect(hFindings.some((f) => f.subject.selector === '#skewed-pill')).toBe(true);
    } finally {
      await page.close();
    }
  });

  it('P2-3 (Real Chromium): stratifies chart/code cards in card-padding-inconsistent and ignores empty trailing whitespace slack in content-clipped-or-overflow while keeping real CJK clip & KPI drift TPs', async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    try {
      await page.setContent(`<!doctype html><html><head><style>
        * { box-sizing: border-box; }
        body { margin: 24px; font-family: sans-serif; background: #f8fafc; }
        .row { display: flex; gap: 20px; margin-bottom: 32px; }
        .card { width: 280px; background: #fff; border: 1px solid #cbd5e1; border-radius: 8px; }
        #kpi-1 { padding: 24px; }
        #kpi-2 { padding: 24px; }
        #chart-card { padding: 10px; }
        #code-card { padding: 10px; }
        /* Positive TP: mismatched plain KPI pair in a separate section */
        #kpi-good { padding: 24px; }
        #kpi-bad { padding: 10px; }
        /* Negative FP: empty trailing whitespace / bottom margin slack inside overflow:hidden */
        #slack-item {
          width: 320px; height: 34px; overflow: hidden; background: #fff;
          border: 1px solid #e2e8f0; padding: 6px 10px; font-size: 14px; line-height: 20px;
        }
        #slack-item p { margin: 0 0 28px 0; }
        /* Positive TP: genuine clipped 2nd-line CJK headline */
        #clipped-cjk {
          width: 200px; height: 36px; overflow: hidden; background: #fff;
          border: 1px solid #e2e8f0; padding: 6px 10px; font-size: 15px; line-height: 24px;
        }
      </style></head><body>
        <main>
          <div class="row">
            <div id="kpi-1" class="card"><h3>Revenue</h3><p>$42,000</p></div>
            <div id="kpi-2" class="card"><h3>Orders</h3><p>1,284</p></div>
            <div id="chart-card" class="card"><h3>Trend</h3><canvas width="250" height="80" style="width:250px;height:80px;display:block;"></canvas></div>
            <div id="code-card" class="card"><h3>Snippet</h3><pre style="margin:0;height:60px;"><code>const x = 1;</code></pre></div>
          </div>
          <div id="slack-item"><p>行业协会年度报告发布   \n   </p></div>
          <div id="clipped-cjk">台積電宣布先進製程全面擴產計畫並同步啟動多座新晶圓廠建置工程</div>
        </main>
      </body></html>`);

      const ext = decodeDomExtractResult(
        await page.evaluate(extractVisualAtomsInBrowser<true>, { returnJsonString: true as const }),
      );
      expect(ext.atoms.find((a) => a.selector === '#chart-card')?.isMediaOrCodeCard).toBe(true);
      expect(ext.atoms.find((a) => a.selector === '#code-card')?.isMediaOrCodeCard).toBe(true);
      expect(ext.atoms.find((a) => a.selector === '#kpi-1')?.isMediaOrCodeCard).toBeUndefined();

      const analysis = analyzeAtomsAndOptical084({
        atoms: ext.atoms,
        viewport: ext.viewport,
        platform: 'web',
        unit: 'px',
        scaleFactor: 1,
        pageMeta: ext.pageMeta,
        checkPillOptical: false,
        lang: 'en',
      });

      // Negative FP: chart/code cards with 10px padding do NOT fight plain 24px KPI cards
      expect(
        analysis.findings.some((f) => f.rule === 'card-padding-inconsistent'),
      ).toBe(false);

      // Negative FP: empty trailing whitespace / bottom margin slack does NOT emit content-clipped-or-overflow
      const clips = analysis.findings.filter((f) => f.rule === 'content-clipped-or-overflow');
      expect(clips.some((f) => f.subject.selector === '#slack-item')).toBe(false);
      // Positive TP: genuinely clipped 2nd-line CJK headline DOES emit content-clipped-or-overflow
      expect(clips.some((f) => f.subject.selector === '#clipped-cjk')).toBe(true);

      // Positive TP: mismatched padding between two plain KPI cards STILL fires card-padding-inconsistent
      await page.addStyleTag({ content: '#kpi-2 { padding: 10px; }' });
      const tpExt = decodeDomExtractResult(
        await page.evaluate(extractVisualAtomsInBrowser<true>, { returnJsonString: true as const }),
      );
      const tpAnalysis = analyzeAtomsAndOptical084({
        atoms: tpExt.atoms,
        viewport: tpExt.viewport,
        platform: 'web',
        unit: 'px',
        scaleFactor: 1,
        pageMeta: tpExt.pageMeta,
        checkPillOptical: false,
        lang: 'en',
      });
      expect(
        tpAnalysis.findings.some((f) => f.rule === 'card-padding-inconsistent'),
      ).toBe(true);
    } finally {
      await page.close();
    }
  });

  it('P2-4 (Node): places multiple redline badges near the top of a tight crop deterministically with zero pairwise overlap', () => {
    const placed: PlacedBadgeRect[] = [];
    for (let i = 0; i < 6; i++) {
      const rect = placeRedlineBadge({
        anchorX: 20,
        anchorTop: 18 + i * 2,
        anchorBottom: 38 + i * 2,
        badgeW: 110,
        badgeH: 18,
        minX: 6,
        maxX: 280,
        minY: 6,
        maxY: 220,
        gap: 4,
        placed,
      });
      placed.push(rect);
    }

    // All 6 badges strictly inside bounds and pairwise disjoint
    for (let i = 0; i < placed.length; i++) {
      const a = placed[i];
      expect(a.x).toBeGreaterThanOrEqual(6);
      expect(a.x).toBeLessThanOrEqual(280);
      expect(a.y).toBeGreaterThanOrEqual(6);
      expect(a.y).toBeLessThanOrEqual(220);
      for (let j = i + 1; j < placed.length; j++) {
        const b = placed[j];
        const ox = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
        const oy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
        expect(ox > 0 && oy > 0).toBe(false);
      }
    }
  });
});
