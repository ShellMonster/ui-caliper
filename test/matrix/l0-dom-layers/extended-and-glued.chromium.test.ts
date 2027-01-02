import { afterAll, describe, expect, it } from 'vitest';
import { extractView } from '../../../src/adapters/web/scan/measure.js';
import { createPixelImage, encodePng } from '../../../src/core/png-codec.js';
import { evaluateGluedDoubleVButtons } from '../../../src/core/rules/coverage/glued-buttons.js';
import type { ViewportPreset } from '../../../src/core/types/base.js';
import {
  closeSharedBrowser,
  getWorkerBrowserLaunchCount,
  runBatchStaticCases,
  setDeterministicHtml,
  withIsolatedPage,
} from '../../kit/browser-pool/index.js';
import {
  expectCleanWithExecutionProof,
  expectFindingContract,
} from '../../kit/contracts/index.js';

const VP: ViewportPreset = {
  id: 'ext-desktop',
  label: 'Extended Desktop 1024x720',
  width: 1024,
  height: 720,
};

const BASE_CSS = '* { box-sizing: border-box; margin: 0; padding: 0; } body { background: #ffffff; color: #0f172a; }';

const SOLID_BLUE_PNG = `data:image/png;base64,${encodePng(
  createPixelImage(8, 8, [37, 99, 235, 255]),
).toString('base64')}`;

afterAll(async () => {
  await closeSharedBrowser();
});

describe('L0 --extended-checks (#047..#050) & Double-V Glued Buttons Real Chromium Matrix', () => {
  it('#047 sibling-text-occluded: opaque sibling occluding text TP vs transparent gradient fade-out mask 0 FP', async () => {
    const results = await runBatchStaticCases(
      [
        {
          id: 'occluded-tp',
          html: `<div style="padding:32px;">
            <article id="occ-card" style="position:relative;width:320px;height:220px;border:1px solid #cbd5e1;border-radius:8px;overflow:hidden;">
              <span id="covered-tag" style="position:absolute;left:16px;top:16px;padding:4px 10px;font-size:14px;color:#0f172a;background:#e2e8f0;">图片标签</span>
              <img id="opaque-cover" src="${SOLID_BLUE_PNG}" alt="thumb" style="position:relative;display:block;width:320px;height:160px;object-fit:cover;" />
              <p style="padding:12px;font-size:14px;">Card caption</p>
            </article>
          </div>`,
        },
        {
          id: 'fadeout-mask-hn',
          html: `<div style="padding:32px;">
            <article id="fade-card" style="position:relative;width:320px;height:160px;border:1px solid #cbd5e1;border-radius:8px;overflow:hidden;padding:16px;background:#fff;">
              <h3 style="font-size:16px;margin-bottom:8px;">Release Notes</h3>
              <p id="fade-text" style="font-size:14px;line-height:22px;">Summary paragraph that softly fades out toward the bottom edge of the preview card.</p>
              <div id="fade-scrim" style="position:absolute;left:0;right:0;bottom:0;height:48px;pointer-events:none;background:linear-gradient(to bottom, rgba(255,255,255,0), rgba(255,255,255,0.85));"></div>
            </article>
          </div>`,
        },
      ],
      {
        viewport: VP,
        mode: 'sequential',
        sharedCss: BASE_CSS,
        analyzeOptions: { checkPillOptical: false, extendedChecks: true },
      },
    );

    const occFindings = results
      .get('occluded-tp')!
      .analysis.findings.filter((f) => f.rule === 'sibling-text-occluded');
    expect(occFindings).toHaveLength(1);
    expect(occFindings[0].subject.selector).toContain('#covered-tag');
    expect(occFindings[0].anchor.selector).toContain('#opaque-cover');
    expect(occFindings[0].deltaPx).toBeGreaterThan(0);

    expectCleanWithExecutionProof(results.get('fadeout-mask-hn')!.analysis, {
      expectedTargets: ['#fade-card'],
      forbidRules: ['sibling-text-occluded'],
    });
  });

  it('#048 empty-chart-canvas: empty tick-labeled canvas TP vs 1px sparkline & explicit No Data 0 FP', async () => {
    const results = await runBatchStaticCases(
      [
        {
          id: 'chart-empty-tp',
          html: `<div style="padding:32px;">
            <figure id="empty-fig" style="width:400px;padding:16px;border:1px solid #cbd5e1;background:#fff;">
              <canvas id="empty-cv" width="320" height="140" style="display:block;background:#ffffff;"></canvas>
              <div style="display:flex;gap:32px;margin-top:8px;font-size:13px;"><span>0</span><span>50</span><span>100</span></div>
            </figure>
          </div>`,
        },
        {
          id: 'chart-sparkline-hn',
          html: `<div style="padding:32px;">
            <figure id="spark-fig" style="width:400px;padding:16px;border:1px solid #cbd5e1;background:#fff;">
              <canvas id="spark-cv" width="320" height="140" style="display:block;background:#ffffff;"></canvas>
              <div style="display:flex;gap:32px;margin-top:8px;font-size:13px;"><span>0</span><span>50</span><span>100</span></div>
            </figure>
            <script>
              const ctx = document.getElementById('spark-cv').getContext('2d');
              ctx.fillStyle = '#ffffff';
              ctx.fillRect(0, 0, 320, 140);
              ctx.strokeStyle = '#2563eb';
              ctx.lineWidth = 1;
              ctx.beginPath();
              ctx.moveTo(8, 110);
              ctx.lineTo(140, 62);
              ctx.lineTo(310, 30);
              ctx.stroke();
            </script>
          </div>`,
        },
        {
          id: 'chart-explicit-empty-hn',
          html: `<div style="padding:32px;">
            <figure id="nodata-fig" style="width:400px;padding:16px;border:1px solid #cbd5e1;background:#fff;">
              <canvas id="nodata-cv" width="320" height="140" style="display:block;background:#ffffff;"></canvas>
              <strong>No Data</strong>
              <div style="display:flex;gap:32px;margin-top:8px;font-size:13px;"><span>0</span><span>50</span><span>100</span></div>
            </figure>
          </div>`,
        },
      ],
      {
        viewport: VP,
        mode: 'sequential',
        sharedCss: BASE_CSS,
        analyzeOptions: { checkPillOptical: true, extendedChecks: true },
      },
    );

    const emptyFindings = results
      .get('chart-empty-tp')!
      .analysis.findings.filter((f) => f.rule === 'empty-chart-canvas');
    expect(emptyFindings).toHaveLength(1);
    expect(emptyFindings[0].subject.selector).toContain('#empty-cv');

    const sparkFindings = results
      .get('chart-sparkline-hn')!
      .analysis.findings.filter((f) => f.rule === 'empty-chart-canvas');
    expect(sparkFindings).toHaveLength(0);
    const sparkVerdicts = (results.get('chart-sparkline-hn')!.probeVerdicts ?? []).filter(
      (v) => v.rule === 'empty-chart-canvas',
    );
    expect(sparkVerdicts.some((v) => v.state === 'passed')).toBe(true);

    const nodataFindings = results
      .get('chart-explicit-empty-hn')!
      .analysis.findings.filter((f) => f.rule === 'empty-chart-canvas');
    expect(nodataFindings).toHaveLength(0);
  });

  it('#049 token-mid-break & #050 sticky-column-mid-clip: EU currency break & sticky header slice TP vs SHA256 break-all & non-overlapping sticky 0 FP', async () => {
    const results = await runBatchStaticCases(
      [
        {
          id: 'token-eu-currency-tp',
          html: `<div style="padding:32px;">
            <div id="eu-price" style="width:52px;padding:4px;border:1px solid #cbd5e1;font-size:15px;line-height:20px;overflow-wrap:anywhere;">€1,234.56</div>
            <div id="eu-de-num" style="width:42px;margin-top:16px;padding:4px;border:1px solid #cbd5e1;font-size:15px;line-height:20px;overflow-wrap:anywhere;">1.234,56 €</div>
            <code id="sha-box" style="display:block;width:140px;margin-top:24px;padding:6px;border:1px solid #cbd5e1;font-size:13px;line-height:18px;word-break:break-all;">e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855</code>
          </div>`,
        },
        {
          id: 'sticky-clip-tp',
          html: `<div style="padding:32px;">
            <div id="sticky-wrap" style="width:320px;overflow-x:auto;border:1px solid #cbd5e1;">
              <table id="sticky-tbl" style="width:520px;border-collapse:separate;border-spacing:0;table-layout:fixed;">
                <thead>
                  <tr>
                    <th style="width:120px;height:40px;padding:0 8px;text-align:left;white-space:nowrap;">名称</th>
                    <th id="sliced-th" style="width:110px;height:40px;padding:0 8px;text-align:left;white-space:nowrap;">告警阈值配置项说明</th>
                    <th style="width:160px;height:40px;padding:0 8px;text-align:left;white-space:nowrap;">说明</th>
                    <th id="pin-right" style="width:130px;height:40px;padding:0 8px;text-align:left;white-space:nowrap;position:sticky;right:0;background:#ffffff;z-index:2;border-left:1px solid #cbd5e1;">操作</th>
                  </tr>
                </thead>
                <tbody>
                  <tr><td style="padding:0 8px;height:36px;">规则A</td><td style="padding:0 8px;">90%</td><td style="padding:0 8px;">主库</td><td style="padding:0 8px;position:sticky;right:0;background:#ffffff;">编辑</td></tr>
                </tbody>
              </table>
            </div>
          </div>`,
        },
        {
          id: 'sticky-dual-clean-hn',
          html: `<div style="padding:32px;">
            <div id="clean-wrap" style="width:460px;overflow-x:auto;border:1px solid #cbd5e1;">
              <table id="clean-tbl" style="width:620px;border-collapse:separate;border-spacing:0;table-layout:fixed;">
                <thead>
                  <tr>
                    <th id="pin-left" style="width:120px;height:40px;padding:0 8px;text-align:left;white-space:nowrap;position:sticky;left:0;background:#ffffff;z-index:2;box-shadow:4px 0 6px -2px rgba(15,23,42,0.12);">名称</th>
                    <th style="width:110px;height:40px;padding:0 8px;text-align:left;white-space:nowrap;">状态</th>
                    <th style="width:110px;height:40px;padding:0 8px;text-align:left;white-space:nowrap;">说明</th>
                    <th style="width:160px;height:40px;padding:0 8px;text-align:left;white-space:nowrap;">更新时间</th>
                    <th id="pin-right-ok" style="width:120px;height:40px;padding:0 8px;text-align:left;white-space:nowrap;position:sticky;right:0;background:#ffffff;z-index:2;box-shadow:-4px 0 6px -2px rgba(15,23,42,0.12);">操作</th>
                  </tr>
                </thead>
                <tbody>
                  <tr><td style="padding:0 8px;height:36px;position:sticky;left:0;background:#fff;">规则A</td><td style="padding:0 8px;">正常</td><td style="padding:0 8px;">主库</td><td style="padding:0 8px;">12:00</td><td style="padding:0 8px;position:sticky;right:0;background:#fff;">编辑</td></tr>
                </tbody>
              </table>
            </div>
          </div>`,
        },
      ],
      {
        viewport: VP,
        mode: 'sequential',
        sharedCss: BASE_CSS,
        analyzeOptions: { checkPillOptical: false, extendedChecks: true },
      },
    );

    // #049: Currency / EU numeric mid-break fires; SHA256 break-all <code> does NOT fire
    const breakFindings = results
      .get('token-eu-currency-tp')!
      .analysis.findings.filter((f) => f.rule === 'token-mid-break');
    expect(breakFindings.length).toBeGreaterThanOrEqual(2);
    expect(breakFindings.some((f) => f.subject.selector.includes('#eu-price'))).toBe(true);
    expect(breakFindings.some((f) => f.subject.selector.includes('#eu-de-num'))).toBe(true);
    expect(breakFindings.some((f) => f.subject.selector.includes('#sha-box'))).toBe(false);

    // #050: Initial-scroll sticky right column cuts interior of #sliced-th
    const stickyFindings = results
      .get('sticky-clip-tp')!
      .analysis.findings.filter((f) => f.rule === 'sticky-column-mid-clip');
    expect(stickyFindings).toHaveLength(1);
    expect(stickyFindings[0].anchor.selector).toContain('#pin-right');

    // Dual sticky columns with decorative shadow strips and clear header text => 0 FP
    expectCleanWithExecutionProof(results.get('sticky-dual-clean-hn')!.analysis, {
      expectedTargets: ['#clean-tbl'],
      forbidRules: ['sticky-column-mid-clip'],
    });
  });

  it('glued-buttons (#016 double-V): rounded adjacent buttons 3px gap TP vs semantic tablist, square Carbon full-bleed slab 0 FP', async () => {
    const results = await runBatchStaticCases(
      [
        {
          id: 'glued-double-v-tp',
          html: `<div style="padding:32px;display:flex;gap:3px;">
            <button id="gv-left" style="width:110px;height:38px;background:#0f172a;color:#fff;border:0;border-radius:8px;">Confirm</button>
            <button id="gv-right" style="width:110px;height:38px;background:#1e293b;color:#fff;border:0;border-radius:8px;">Cancel</button>
          </div>`,
        },
        {
          id: 'glued-tablist-hn',
          html: `<div style="padding:32px;">
            <div id="seg-tablist" role="tablist" style="display:inline-flex;gap:0;padding:2px;background:#e2e8f0;border-radius:8px;">
              <button id="tab-a" role="tab" aria-selected="true" style="width:100px;height:34px;background:#fff;color:#0f172a;border:0;border-radius:6px;">Daily</button>
              <button id="tab-b" role="tab" aria-selected="false" style="width:100px;height:34px;background:#f8fafc;color:#334155;border:0;border-radius:6px;">Weekly</button>
            </div>
          </div>`,
        },
        {
          id: 'glued-square-pair-hn',
          html: `<div style="padding:32px;">
            <div id="carbon-bar" style="display:flex;gap:3px;width:323px;">
              <button id="slab-a" style="width:160px;height:48px;background:#334155;color:#fff;border:0;border-radius:0;">Cancel</button>
              <button id="slab-b" style="width:160px;height:48px;background:#0f62fe;color:#fff;border:0;border-radius:0;">Submit</button>
            </div>
          </div>`,
        },
      ],
      {
        viewport: VP,
        mode: 'sections',
        sharedCss: BASE_CSS,
        analyzeOptions: { checkPillOptical: false, extendedChecks: true },
      },
    );

    // Double-V rounded buttons at 3px gap (strictly above collision.ts 2px threshold -> proves glued-buttons.ts fires!)
    expectFindingContract(
      results.get('glued-double-v-tp')!.analysis.findings.filter((f) => f.rule === 'element-crowded'),
      {
        rule: 'element-crowded',
        subject: '#gv-right',
        anchor: '#gv-left',
        axis: 'spacing',
        severity: 'warn',
        signedDelta: 3,
        tolerance: 0.5,
      },
    );

    expectCleanWithExecutionProof(results.get('glued-tablist-hn')!.analysis, {
      expectedTargets: ['#seg-tablist'],
      minAtoms: 1,
      forbidRules: ['element-crowded'],
    });

    expectCleanWithExecutionProof(results.get('glued-square-pair-hn')!.analysis, {
      expectedTargets: ['#slab-a', '#slab-b'],
      forbidRules: ['element-crowded'],
    });

    // Verify real Chromium DOM-extracted buttonCorners on 0px-gap Carbon full-bleed square slab & flattened seam group pass glued-buttons.ts
    await withIsolatedPage({ viewport: { width: VP.width, height: VP.height } }, async (page) => {
      await setDeterministicHtml(
        page,
        `<div style="padding:32px;display:flex;flex-direction:column;gap:24px;">
          <div id="carbon-full" style="display:flex;gap:0;width:320px;">
            <button id="cf-a" style="width:160px;height:48px;background:#334155;color:#fff;border:0;border-radius:0;">Cancel</button>
            <button id="cf-b" style="width:160px;height:48px;background:#0f62fe;color:#fff;border:0;border-radius:0;">Submit</button>
          </div>
          <div id="flat-group" style="display:flex;gap:0;width:240px;">
            <button id="fg-a" style="width:120px;height:38px;background:#0f172a;color:#fff;border:0;border-radius:8px 0 0 8px;">Prev</button>
            <button id="fg-b" style="width:120px;height:38px;background:#1e293b;color:#fff;border:0;border-radius:0 8px 8px 0;">Next</button>
          </div>
        </div>`,
        { extraCss: BASE_CSS },
      );
      const extracted = await extractView(page, undefined, 'off', { extendedChecks: true });
      const corners = extracted.coverage?.buttonCorners ?? [];
      expect(corners.length).toBeGreaterThanOrEqual(4);
      const gluedRaw = evaluateGluedDoubleVButtons(corners);
      expect(gluedRaw.candidates).toHaveLength(0);
      expect(gluedRaw.verdicts.some((v) => v.reason === 'intentional-flattened-button-group')).toBe(
        true,
      );
      const carbonOnly = corners
        .filter((c) => c.selector === '#cf-a' || c.selector === '#cf-b')
        .map((c) => ({ ...c, containerWidth: 320 }));
      const carbonOut = evaluateGluedDoubleVButtons(carbonOnly);
      expect(carbonOut.candidates).toHaveLength(0);
      expect(carbonOut.verdicts.some((v) => v.reason === 'full-bleed-slab-join')).toBe(true);
    });

    expect(getWorkerBrowserLaunchCount()).toBe(1);
  });
});
