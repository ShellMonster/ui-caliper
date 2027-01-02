import { afterAll, describe, expect, it } from 'vitest';
import { analyzeOpenPage } from '../../../src/adapters/web/browser.js';
import type { ViewportPreset } from '../../../src/core/types/base.js';
import {
  closeSharedBrowser,
  getWorkerBrowserLaunchCount,
  runBatchStaticCases,
  setDeterministicHtml,
  withIsolatedPage,
} from '../../kit/browser-pool/index.js';

const VP: ViewportPreset = {
  id: 'rc-desktop',
  label: 'Root Cause Desktop 960x680',
  width: 960,
  height: 680,
};

const BASE_CSS = '* { box-sizing: border-box; margin: 0; padding: 0; } body { background: #ffffff; color: #0f172a; }';

afterAll(async () => {
  await closeSharedBrowser();
});

describe('Root-Cause CSS Attribution E2E (#097..#102): Real Chromium collectDynamic -> analyzeAtomsAndOptical -> resolveCause', () => {
  it('#097 flex-min-width-auto-overflow (order 0): TP, min-width:0 fix clears, and same-symptom explicit-width non-auto does not misattribute', async () => {
    const results = await runBatchStaticCases(
      [
        {
          id: 'flex-mw-tp',
          html: `<div style="padding:24px;">
            <div id="flex-row" style="display:flex;width:360px;border:1px solid #cbd5e1;padding:8px;">
              <div id="flex-side" style="flex:0 0 120px;height:40px;background:#e2e8f0;">Nav</div>
              <div id="flex-main" style="flex:1 1 0;overflow:hidden;border:1px solid #94a3b8;">
                <p id="long-token" style="white-space:nowrap;font-size:15px;">SuperLongUnbreakableTokenThatExpandsFlexItemBeyondContainerWidth1234567890</p>
              </div>
            </div>
          </div>`,
        },
        {
          id: 'flex-mw-fixed',
          html: `<div style="padding:24px;">
            <div id="flex-row-ok" style="display:flex;width:360px;border:1px solid #cbd5e1;padding:8px;">
              <div id="flex-side-ok" style="flex:0 0 120px;height:40px;background:#e2e8f0;">Nav</div>
              <div id="flex-main-ok" style="flex:1 1 0;min-width:0;overflow:hidden;border:1px solid #94a3b8;">
                <p id="ok-token" style="overflow-wrap:anywhere;font-size:15px;">SuperLongUnbreakableTokenThatWrapsSafelyInsideFlexItem</p>
              </div>
            </div>
          </div>`,
        },
        {
          id: 'flex-mw-diff-cause',
          html: `<div style="padding:24px;">
            <div id="flex-row-diff" style="display:flex;width:360px;border:1px solid #cbd5e1;padding:8px;">
              <div id="flex-side-diff" style="flex:0 0 120px;height:40px;background:#e2e8f0;">Nav</div>
              <div id="flex-main-diff" style="flex:1 1 0;min-width:0;overflow:hidden;border:1px solid #94a3b8;">
                <p id="clipped-zero-mw" style="white-space:nowrap;font-size:15px;">SuperLongUnbreakableTokenClippedEvenWithMinWidthZero1234567890</p>
              </div>
            </div>
          </div>`,
        },
      ],
      {
        viewport: VP,
        mode: 'sequential',
        sharedCss: BASE_CSS,
        analyzeOptions: { checkPillOptical: false, rootCause: true },
      },
    );

    const tpHits = results
      .get('flex-mw-tp')!
      .analysis.findings.filter((f) => f.rootCause?.patternId === 'flex-min-width-auto-overflow');
    expect(tpHits.length).toBeGreaterThanOrEqual(1);
    expect(tpHits[0].rootCause?.autoFix).toBe(false);
    expect(tpHits[0].rootCause?.culpritSelector).toContain('#flex-main');
    expect(tpHits[0].rootCause?.summary.length).toBeGreaterThan(8);
    expect(tpHits[0].rootCause?.suggestedCssFix).toContain('min-width: 0');

    // Fixed CSS: neither overflow finding nor flex-min-width-auto-overflow remains
    const fixedFindings = results.get('flex-mw-fixed')!.analysis.findings;
    expect(
      fixedFindings.filter((f) => f.rule === 'content-clipped-or-overflow' || f.rule === 'horizontal-page-overflow'),
    ).toHaveLength(0);
    expect(
      fixedFindings.filter((f) => f.rootCause?.patternId === 'flex-min-width-auto-overflow'),
    ).toHaveLength(0);

    // Same symptom (silent clip) with min-width:0 explicitly set -> MUST NOT speculate flex-min-width-auto-overflow
    const diffFindings = results.get('flex-mw-diff-cause')!.analysis.findings;
    expect(diffFindings.some((f) => f.rule === 'content-clipped-or-overflow')).toBe(true);
    expect(
      diffFindings.filter((f) => f.rootCause?.patternId === 'flex-min-width-auto-overflow'),
    ).toHaveLength(0);
  });

  it('#098 grid-1fr-min-width-auto-overflow (order 1): authored 1fr TP vs minmax(0,1fr) fix & resolved var(--tracks,1fr) negative', async () => {
    const results = await runBatchStaticCases(
      [
        {
          id: 'grid-1fr-tp',
          extraCss: `.grid-bad { display: grid; grid-template-columns: 160px 1fr; width: 420px; gap: 12px; }`,
          html: `<div style="padding:24px;">
            <div id="grid-bad" class="grid-bad">
              <div style="height:40px;background:#e2e8f0;">Side</div>
              <div id="grid-cell" style="border:1px solid #94a3b8;overflow:hidden;">
                <p id="grid-long" style="white-space:nowrap;font-size:15px;">UnbreakableGridTrackExpanderTokenExceedingOneFrColumnWidth1234567890</p>
              </div>
            </div>
          </div>`,
        },
        {
          id: 'grid-1fr-fixed',
          extraCss: `.grid-good { display: grid; grid-template-columns: 160px minmax(0, 1fr); width: 420px; gap: 12px; }`,
          html: `<div style="padding:24px;">
            <div id="grid-good" class="grid-good">
              <div style="height:40px;background:#e2e8f0;">Side</div>
              <div id="grid-cell-ok" style="border:1px solid #94a3b8;overflow:hidden;">
                <p id="grid-ok" style="overflow-wrap:anywhere;font-size:15px;">WrappedGridContentSafelyBoundedInsideMinmaxZeroOneFr</p>
              </div>
            </div>
          </div>`,
        },
        {
          id: 'grid-var-safe-hn',
          extraCss: `
            .grid-var { --tracks: 160px minmax(0, 1fr); display: grid; grid-template-columns: var(--tracks, 160px 1fr); width: 420px; gap: 12px; }
          `,
          html: `<div style="padding:24px;">
            <div id="grid-var" class="grid-var">
              <div style="height:40px;background:#e2e8f0;">Side</div>
              <div id="grid-var-cell" style="border:1px solid #94a3b8;overflow:hidden;">
                <p id="grid-var-clip" style="white-space:nowrap;font-size:15px;">ClippedInsideSafeVarTracksWithoutFalse1frAttribution1234567890</p>
              </div>
            </div>
          </div>`,
        },
      ],
      {
        viewport: VP,
        mode: 'sequential',
        sharedCss: BASE_CSS,
        analyzeOptions: { checkPillOptical: false, rootCause: true },
      },
    );

    const tpHits = results
      .get('grid-1fr-tp')!
      .analysis.findings.filter((f) => f.rootCause?.patternId === 'grid-1fr-min-width-auto-overflow');
    expect(tpHits.length).toBeGreaterThanOrEqual(1);
    expect(tpHits[0].rootCause?.culpritSelector).toContain('#grid-bad');
    expect(tpHits[0].rootCause?.confidence).toBe('supported');

    const fixedFindings = results.get('grid-1fr-fixed')!.analysis.findings;
    expect(
      fixedFindings.filter((f) => f.rootCause?.patternId === 'grid-1fr-min-width-auto-overflow'),
    ).toHaveLength(0);

    // var(--tracks, 160px 1fr) stripped by stripCssVarCalls -> must NOT misattribute 1fr
    const varFindings = results.get('grid-var-safe-hn')!.analysis.findings;
    expect(varFindings.some((f) => f.rule === 'content-clipped-or-overflow')).toBe(true);
    expect(
      varFindings.filter((f) => f.rootCause?.patternId === 'grid-1fr-min-width-auto-overflow'),
    ).toHaveLength(0);
  });

  it('#099 flex-shrink-crushing (order 2): nowrap flex-shrink:1 wrap TP vs flex-shrink:0 fix & non-flex wrap negative', async () => {
    const results = await runBatchStaticCases(
      [
        {
          id: 'shrink-tp',
          html: `<div style="padding:24px;">
            <div id="shrink-bar" style="display:flex;flex-wrap:nowrap;width:210px;gap:8px;">
              <button id="crushed-btn" style="flex:0 1 140px;padding:6px 8px;background:#0f172a;color:#fff;border:0;border-radius:6px;font-size:14px;line-height:18px;">Submit Order</button>
              <button id="wide-sib" style="flex:0 0 130px;height:36px;background:#e2e8f0;color:#0f172a;border:0;border-radius:6px;font-size:14px;white-space:nowrap;">Cancel Now</button>
            </div>
          </div>`,
        },
        {
          id: 'shrink-fixed',
          html: `<div style="padding:24px;">
            <div id="shrink-bar-ok" style="display:flex;flex-wrap:nowrap;width:300px;gap:8px;">
              <button id="safe-btn" style="flex:0 0 140px;height:36px;background:#0f172a;color:#fff;border:0;border-radius:6px;font-size:14px;white-space:nowrap;">Submit Order</button>
              <button id="safe-sib" style="flex:0 0 130px;height:36px;background:#e2e8f0;color:#0f172a;border:0;border-radius:6px;font-size:14px;white-space:nowrap;">Cancel Now</button>
            </div>
          </div>`,
        },
        {
          id: 'shrink-diff-cause',
          html: `<div style="padding:24px;">
            <div id="block-host" style="display:block;width:200px;">
              <button id="block-wrap-btn" style="width:74px;padding:6px 8px;background:#0f172a;color:#fff;border:0;border-radius:6px;font-size:14px;line-height:18px;">Submit Order</button>
            </div>
          </div>`,
        },
      ],
      {
        viewport: VP,
        mode: 'sequential',
        sharedCss: BASE_CSS,
        analyzeOptions: { checkPillOptical: false, rootCause: true },
      },
    );

    const tpHits = results
      .get('shrink-tp')!
      .analysis.findings.filter((f) => f.rootCause?.patternId === 'flex-shrink-crushing');
    expect(tpHits.length).toBeGreaterThanOrEqual(1);
    expect(tpHits[0].rule).toBe('control-unexpected-wrap');
    expect(tpHits[0].rootCause?.culpritSelector).toContain('#crushed-btn');

    expect(
      results.get('shrink-fixed')!.analysis.findings.filter((f) => f.rule === 'control-unexpected-wrap'),
    ).toHaveLength(0);

    // Same symptom (control-unexpected-wrap) inside display:block -> MUST NOT speculate flex-shrink-crushing
    const diffFindings = results.get('shrink-diff-cause')!.analysis.findings;
    expect(diffFindings.some((f) => f.rule === 'control-unexpected-wrap')).toBe(true);
    expect(
      diffFindings.filter((f) => f.rootCause?.patternId === 'flex-shrink-crushing'),
    ).toHaveLength(0);
  });

  it('#100 vw100-scrollbar-overflow (order 3): classic scrollbar + authored 100vw TP vs width:100% fix & fixed-px overflow negative', async () => {
    const results = await runBatchStaticCases(
      [
        {
          id: 'vw100-tp',
          extraCss: `
            html { overflow-y: scroll; }
            ::-webkit-scrollbar { width: 15px; background: #e2e8f0; }
            ::-webkit-scrollbar-thumb { background: #64748b; }
            .vw-banner { width: 100vw; height: 100px; background: #dbeafe; padding: 16px; }
          `,
          html: `<main style="padding-left:15px;min-height:1100px;">
            <div id="vw-offender" class="vw-banner"><h1>100vw Banner</h1></div>
          </main>`,
        },
        {
          id: 'vw100-fixed',
          extraCss: `
            html { overflow-y: scroll; }
            ::-webkit-scrollbar { width: 15px; background: #e2e8f0; }
            ::-webkit-scrollbar-thumb { background: #64748b; }
            .pct-banner { width: 100%; height: 100px; background: #dbeafe; padding: 16px; }
          `,
          html: `<main style="min-height:1100px;">
            <div id="pct-ok" class="pct-banner"><h1>100% Banner</h1></div>
          </main>`,
        },
        {
          id: 'vw100-diff-cause',
          extraCss: `
            html { overflow-y: scroll; }
            ::-webkit-scrollbar { width: 15px; background: #e2e8f0; }
            ::-webkit-scrollbar-thumb { background: #64748b; }
            .fixed-wide { width: 1240px; height: 100px; background: #fee2e2; padding: 16px; }
          `,
          html: `<main style="min-height:1100px;">
            <div id="wide-non-vw" class="fixed-wide"><h1>Fixed 1240px Box</h1></div>
          </main>`,
        },
      ],
      {
        viewport: VP,
        mode: 'sequential',
        sharedCss: BASE_CSS,
        analyzeOptions: { checkPillOptical: false, rootCause: true },
      },
    );

    const tpHits = results
      .get('vw100-tp')!
      .analysis.findings.filter((f) => f.rootCause?.patternId === 'vw100-scrollbar-overflow');
    expect(tpHits.length).toBeGreaterThanOrEqual(1);
    expect(tpHits[0].rule).toBe('horizontal-page-overflow');
    expect(tpHits[0].rootCause?.confidence).toBe('supported');
    expect(tpHits[0].rootCause?.culpritSelector).toContain('#vw-offender');

    // Fixed with width: 100% -> 0 horizontal overflow and 0 vw100 attribution
    const fixedFindings = results.get('vw100-fixed')!.analysis.findings;
    expect(fixedFindings.filter((f) => f.rule === 'horizontal-page-overflow')).toHaveLength(0);
    expect(
      fixedFindings.filter((f) => f.rootCause?.patternId === 'vw100-scrollbar-overflow'),
    ).toHaveLength(0);

    // Same symptom (horizontal-page-overflow) caused by fixed width: 1240px -> MUST NOT speculate vw100
    const diffFindings = results.get('vw100-diff-cause')!.analysis.findings;
    expect(diffFindings.some((f) => f.rule === 'horizontal-page-overflow')).toBe(true);
    expect(
      diffFindings.filter((f) => f.rootCause?.patternId === 'vw100-scrollbar-overflow'),
    ).toHaveLength(0);
  });

  it('#101 fixed-height-content-clip (order 4) & #102 non-portal-ancestor-overflow-clip (order 5): TPs, CSS fixes, and same-symptom different-cause negatives', async () => {
    const results = await runBatchStaticCases(
      [
        {
          id: 'fixed-h-tp',
          extraCss: `.clip-card { width: 240px; height: 28px; overflow: hidden; padding: 4px 8px; border: 1px solid #cbd5e1; }`,
          html: `<div style="padding:24px;">
            <div id="fixed-h-box" class="clip-card">
              <p id="tall-copy" style="font-size:14px;line-height:22px;">Line one text.<br/>Line two clipped.<br/>Line three clipped.</p>
            </div>
          </div>`,
        },
        {
          id: 'fixed-h-ok',
          extraCss: `.min-h-card { width: 240px; min-height: 28px; padding: 8px; border: 1px solid #cbd5e1; }`,
          html: `<div style="padding:24px;">
            <div id="min-h-box" class="min-h-card">
              <p id="ok-copy" style="font-size:14px;line-height:22px;">Line one text.<br/>Line two visible.<br/>Line three visible.</p>
            </div>
          </div>`,
        },
        {
          id: 'non-portal-tp',
          extraCss: `.clip-shell { width: 200px; height: 40px; overflow: hidden; border: 1px solid #cbd5e1; }`,
          html: `<div style="padding:24px;">
            <div id="clip-anc" class="clip-shell">
              <button id="clipped-focus-btn" style="width:160px;height:38px;background:#0f172a;color:#fff;border:0;">Action</button>
            </div>
          </div>`,
        },
        {
          id: 'non-portal-fixed',
          extraCss: `.open-shell { width: 200px; height: 56px; padding: 8px; overflow: visible; border: 1px solid #cbd5e1; }`,
          html: `<div style="padding:24px;">
            <div id="open-anc" class="open-shell">
              <button id="safe-focus-btn" style="width:160px;height:38px;background:#0f172a;color:#fff;border:0;">Action</button>
            </div>
          </div>`,
        },
      ],
      {
        viewport: VP,
        mode: 'sequential',
        sharedCss: BASE_CSS,
        analyzeOptions: { checkPillOptical: false, rootCause: true },
      },
    );

    // #101: fixed height + overflow:hidden vertically clips multi-line text
    const fhHits = results
      .get('fixed-h-tp')!
      .analysis.findings.filter((f) => f.rootCause?.patternId === 'fixed-height-content-clip');
    expect(fhHits.length).toBeGreaterThanOrEqual(1);
    expect(fhHits[0].rootCause?.confidence).toBe('supported');
    expect(fhHits[0].rootCause?.culpritSelector).toContain('#fixed-h-box');

    expect(
      results
        .get('fixed-h-ok')!
        .analysis.findings.filter((f) => f.rootCause?.patternId === 'fixed-height-content-clip'),
    ).toHaveLength(0);

    // #102: non-portal overflow:hidden ancestor clips button focus ring
    const npHits = results
      .get('non-portal-tp')!
      .analysis.findings.filter(
        (f) => f.rootCause?.patternId === 'non-portal-ancestor-overflow-clip',
      );
    expect(npHits.length).toBeGreaterThanOrEqual(1);
    expect(npHits[0].rule).toBe('focus-ring-clipped');
    expect(npHits[0].rootCause?.confidence).toBe('supported');
    expect(npHits[0].rootCause?.culpritSelector).toContain('#clip-anc');

    expect(
      results
        .get('non-portal-fixed')!
        .analysis.findings.filter(
          (f) => f.rootCause?.patternId === 'non-portal-ancestor-overflow-clip',
        ),
    ).toHaveLength(0);

    // Same-symptom different-cause: horizontal-only overflow with height:auto MUST NOT trigger fixed-height-content-clip
    await withIsolatedPage({ viewport: { width: VP.width, height: VP.height } }, async (page) => {
      await setDeterministicHtml(
        page,
        `<div style="padding:24px;">
          <div id="horiz-only-box" style="width:180px;overflow-x:hidden;overflow-y:visible;border:1px solid #cbd5e1;padding:6px;">
            <p id="horiz-clip-p" style="white-space:nowrap;font-size:14px;">VeryLongHorizontalOnlyClippedSentenceWithoutVerticalFixedHeight</p>
          </div>
        </div>`,
        { extraCss: BASE_CSS },
      );
      const view = await analyzeOpenPage(page, VP, { checkPillOptical: false, rootCause: true });
      expect(view.analysis.findings.some((f) => f.rule === 'content-clipped-or-overflow')).toBe(true);
      expect(
        view.analysis.findings.filter((f) => f.rootCause?.patternId === 'fixed-height-content-clip'),
      ).toHaveLength(0);
    });

    expect(getWorkerBrowserLaunchCount()).toBe(1);
  });
});
