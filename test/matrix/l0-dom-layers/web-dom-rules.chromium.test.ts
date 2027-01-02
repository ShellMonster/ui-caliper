import { afterAll, describe, expect, it } from 'vitest';
import { createPixelImage, encodePng } from '../../../src/core/png-codec.js';
import type { ViewportPreset } from '../../../src/core/types/base.js';
import {
  closeSharedBrowser,
  getWorkerBrowserLaunchCount,
  runBatchStaticCases,
} from '../../kit/browser-pool/index.js';
import {
  expectCleanWithExecutionProof,
  expectFindingContract,
} from '../../kit/contracts/index.js';

const VP: ViewportPreset = {
  id: 'dom-desktop',
  label: 'DOM Desktop 1024x720',
  width: 1024,
  height: 720,
};

const BASE_CSS = '* { box-sizing: border-box; margin: 0; padding: 0; } body { background: #ffffff; color: #0f172a; }';

const PNG_120X60_DATA_URI = `data:image/png;base64,${encodePng(
  createPixelImage(120, 60, [37, 99, 235, 255]),
).toString('base64')}`;

const INTRINSIC_LESS_SVG_DATA_URI =
  'data:image/svg+xml;utf8,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 60"><rect width="120" height="60" fill="#2563eb"/></svg>',
  );

afterAll(async () => {
  await closeSharedBrowser();
});

describe('L0 Web DOM Rules (#035..#039) Real Chromium Quadruples', () => {
  it('#035 control-unexpected-wrap: CJK/German/Flex-crushed wrap TP vs single-line & intentional multi-line action card 0 FP', async () => {
    const results = await runBatchStaticCases(
      [
        {
          id: 'wrap-cjk-tp',
          html: `<div style="padding:32px;display:flex;width:190px;gap:8px;">
            <button id="btn-cjk-wrap" style="width:74px;padding:6px 8px;background:#0f172a;color:#fff;border:0;border-radius:6px;font-size:14px;line-height:18px;">确定提交配置</button>
            <button id="btn-ok" style="width:88px;height:36px;background:#e2e8f0;color:#0f172a;border:0;border-radius:6px;font-size:14px;white-space:nowrap;">取消</button>
          </div>`,
        },
        {
          id: 'wrap-german-flex-tp',
          html: `<div style="padding:32px;display:flex;flex-wrap:nowrap;width:240px;gap:8px;">
            <button id="btn-de-wrap" style="flex:1 1 90px;padding:6px 8px;background:#0f172a;color:#fff;border:0;border-radius:6px;font-size:14px;line-height:18px;">Konto Einstellungen</button>
            <button id="btn-de-ok" style="flex:0 0 120px;height:36px;background:#e2e8f0;color:#0f172a;border:0;border-radius:6px;font-size:14px;white-space:nowrap;">Speichern</button>
          </div>`,
        },
        {
          id: 'wrap-intentional-card-hn',
          html: `<div style="padding:32px;display:flex;gap:16px;">
            <button id="single-line-btn" style="width:140px;height:38px;background:#0f172a;color:#fff;border:0;border-radius:6px;font-size:14px;white-space:nowrap;">Save Changes</button>
            <article id="action-card" style="width:220px;padding:16px;background:#f8fafc;border:1px solid #cbd5e1;border-radius:8px;">
              <h3 style="font-size:16px;line-height:22px;margin-bottom:8px;">Multi-line Action Card</h3>
              <p style="font-size:14px;line-height:20px;">Intentional descriptive card body spanning multiple lines safely.</p>
            </article>
          </div>`,
        },
      ],
      {
        viewport: VP,
        mode: 'sections',
        sharedCss: BASE_CSS,
        analyzeOptions: { checkPillOptical: false },
      },
    );

    expectFindingContract(
      results.get('wrap-cjk-tp')!.analysis.findings.filter((f) => f.rule === 'control-unexpected-wrap'),
      {
        rule: 'control-unexpected-wrap',
        subject: '#btn-cjk-wrap',
        axis: 'size',
        severity: 'error',
        signedDelta: 1,
        tolerance: 1,
      },
    );

    expectFindingContract(
      results.get('wrap-german-flex-tp')!.analysis.findings.filter((f) => f.rule === 'control-unexpected-wrap'),
      {
        rule: 'control-unexpected-wrap',
        subject: '#btn-de-wrap',
        axis: 'size',
        severity: 'error',
        signedDelta: 1,
        tolerance: 1,
      },
    );

    expectCleanWithExecutionProof(results.get('wrap-intentional-card-hn')!.analysis, {
      expectedTargets: ['#single-line-btn', '#action-card'],
      forbidRules: ['control-unexpected-wrap'],
    });
  });

  it('#036 horizontal-page-overflow: 100vw classic-scrollbar overflow TP vs overflow-x:clip & legitimate horizontal carousel 0 FP', async () => {
    const results = await runBatchStaticCases(
      [
        {
          id: 'overflow-100vw-tp',
          extraCss: `
            html { overflow-y: scroll; }
            ::-webkit-scrollbar { width: 14px; background: #e2e8f0; }
            ::-webkit-scrollbar-thumb { background: #64748b; }
          `,
          html: `<main style="padding-left:14px;min-height:1200px;">
            <div id="vw-band" style="width:100vw;height:120px;background:#dbeafe;padding:24px;">
              <h1>Full Viewport Band</h1>
            </div>
          </main>`,
        },
        {
          id: 'overflow-clip-and-carousel-hn',
          extraCss: `
            html, body { overflow-x: clip; }
          `,
          html: `<main style="padding:24px;">
            <article id="clipped-shell" style="width:960px;padding:16px;border:1px solid #cbd5e1;border-radius:8px;margin-bottom:20px;">
              <h2>Dashboard</h2>
            </article>
            <div id="local-carousel" role="region" aria-label="Carousel" style="width:600px;overflow-x:auto;display:flex;gap:16px;padding:12px;border:1px solid #cbd5e1;">
              <article id="slide-1" style="flex:0 0 280px;height:120px;background:#f8fafc;border:1px solid #cbd5e1;padding:12px;">Slide 1</article>
              <article id="slide-2" style="flex:0 0 280px;height:120px;background:#f8fafc;border:1px solid #cbd5e1;padding:12px;">Slide 2</article>
              <article id="slide-3" style="flex:0 0 280px;height:120px;background:#f8fafc;border:1px solid #cbd5e1;padding:12px;">Slide 3</article>
            </div>
          </main>`,
        },
      ],
      {
        viewport: VP,
        mode: 'sequential',
        sharedCss: BASE_CSS,
        analyzeOptions: { checkPillOptical: false },
      },
    );

    const overflowFindings = results
      .get('overflow-100vw-tp')!
      .analysis.findings.filter((f) => f.rule === 'horizontal-page-overflow');
    expect(overflowFindings).toHaveLength(1);
    expect(overflowFindings[0].deltaPx).toBeGreaterThanOrEqual(10);
    expect(overflowFindings[0].deltaPx).toBeLessThanOrEqual(18);

    expectCleanWithExecutionProof(results.get('overflow-clip-and-carousel-hn')!.analysis, {
      expectedTargets: ['#clipped-shell', '#slide-1', '#slide-2'],
      forbidRules: ['horizontal-page-overflow'],
    });
  });

  it('#037 table-header-cell-misalign: split/sticky header misalignment TP vs aligned multi-level colspan/rowspan table 0 FP', async () => {
    const results = await runBatchStaticCases(
      [
        {
          id: 'table-misalign-tp',
          html: `<div style="padding:32px;">
            <table id="bad-tbl" style="width:600px;border-collapse:collapse;border:1px solid #cbd5e1;">
              <thead style="display:block;width:600px;">
                <tr style="display:flex;">
                  <th style="width:200px;padding:10px;text-align:left;background:#f1f5f9;">Name</th>
                  <th style="width:200px;padding:10px;text-align:left;background:#f1f5f9;">Region</th>
                  <th style="width:200px;padding:10px;text-align:left;background:#f1f5f9;">Status</th>
                </tr>
              </thead>
              <tbody style="display:block;width:600px;">
                <tr style="display:flex;">
                  <td style="width:224px;padding:10px;">Cluster A</td>
                  <td style="width:176px;padding:10px;">us-east</td>
                  <td style="width:200px;padding:10px;">Healthy</td>
                </tr>
              </tbody>
            </table>
          </div>`,
        },
        {
          id: 'table-colspan-rowspan-hn',
          html: `<div style="padding:32px;">
            <table id="good-tbl" style="width:640px;border-collapse:collapse;border:1px solid #cbd5e1;table-layout:fixed;">
              <thead>
                <tr>
                  <th rowspan="2" style="width:160px;padding:10px;text-align:left;background:#f1f5f9;border:1px solid #cbd5e1;">Service</th>
                  <th colspan="2" style="width:320px;padding:10px;text-align:center;background:#f1f5f9;border:1px solid #cbd5e1;">Latency</th>
                  <th rowspan="2" style="width:160px;padding:10px;text-align:left;background:#f1f5f9;border:1px solid #cbd5e1;">Owner</th>
                </tr>
                <tr>
                  <th style="width:160px;padding:10px;text-align:left;background:#f8fafc;border:1px solid #cbd5e1;">P50</th>
                  <th style="width:160px;padding:10px;text-align:left;background:#f8fafc;border:1px solid #cbd5e1;">P99</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td style="padding:10px;border:1px solid #e2e8f0;">Gateway</td>
                  <td style="padding:10px;border:1px solid #e2e8f0;">12ms</td>
                  <td style="padding:10px;border:1px solid #e2e8f0;">44ms</td>
                  <td style="padding:10px;border:1px solid #e2e8f0;">Core</td>
                </tr>
              </tbody>
            </table>
          </div>`,
        },
      ],
      {
        viewport: VP,
        mode: 'sequential',
        sharedCss: BASE_CSS,
        analyzeOptions: { checkPillOptical: false },
      },
    );

    const misaligns = results
      .get('table-misalign-tp')!
      .analysis.findings.filter((f) => f.rule === 'table-header-cell-misalign');
    expect(misaligns.length).toBeGreaterThanOrEqual(1);
    expect(misaligns.some((f) => Math.abs(f.deltaPx) >= 20)).toBe(true);

    expectCleanWithExecutionProof(results.get('table-colspan-rowspan-hn')!.analysis, {
      expectedTargets: ['#good-tbl'],
      forbidRules: ['table-header-cell-misalign'],
    });
  });

  it('#038 image-aspect-distortion & #039 focus-ring-clipped: stretched img & clipped focus TP vs picture/object-fit/data-SVG & inset-outline 0 FP', async () => {
    const results = await runBatchStaticCases(
      [
        {
          id: 'img-distort-tp',
          html: `<div style="padding:32px;display:flex;gap:24px;align-items:flex-start;">
            <img id="stretched-img" src="${PNG_120X60_DATA_URI}" alt="banner" style="display:block;width:240px;height:240px;object-fit:fill;" />
            <picture>
              <source srcset="${PNG_120X60_DATA_URI}" type="image/png" />
              <img id="covered-pic" src="${PNG_120X60_DATA_URI}" alt="cover" style="display:block;width:240px;height:240px;object-fit:cover;" />
            </picture>
            <img id="inline-svg-img" src="${INTRINSIC_LESS_SVG_DATA_URI}" alt="vector" style="display:block;width:120px;height:60px;" />
          </div>`,
        },
        {
          id: 'focus-clip-tp',
          html: `<div style="padding:32px;">
            <div id="clip-box" style="width:200px;height:40px;overflow:hidden;border:1px solid #cbd5e1;">
              <button id="flush-focus-btn" style="width:160px;height:38px;background:#0f172a;color:#fff;border:0;">Submit</button>
            </div>
          </div>`,
        },
        {
          id: 'focus-inset-and-clearance-hn',
          html: `<div style="padding:32px;display:flex;gap:24px;">
            <div id="safe-box" style="width:200px;height:60px;padding:10px;overflow:hidden;border:1px solid #cbd5e1;">
              <button id="safe-focus-btn" style="width:160px;height:38px;background:#0f172a;color:#fff;border:0;outline-offset:-2px;">Safe Submit</button>
            </div>
          </div>`,
        },
      ],
      {
        viewport: VP,
        mode: 'sequential',
        sharedCss: BASE_CSS,
        analyzeOptions: { checkPillOptical: false },
      },
    );

    // #038: 120x60 rendered as 120x120 (object-fit:fill => 2.0x distortion => deltaPx = 100), while object-fit:cover & SVG stay clean
    expectFindingContract(
      results.get('img-distort-tp')!.analysis.findings.filter((f) => f.rule === 'image-aspect-distortion'),
      {
        rule: 'image-aspect-distortion',
        subject: '#stretched-img',
        axis: 'optical',
        severity: 'error',
        signedDelta: 100,
        tolerance: 2,
      },
    );

    // #039: Flush inside overflow:hidden ancestor => focus-ring-clipped (clearance ~0-1 < 3 => negative delta)
    expectFindingContract(
      results.get('focus-clip-tp')!.analysis.findings.filter((f) => f.rule === 'focus-ring-clipped'),
      {
        rule: 'focus-ring-clipped',
        subject: '#flush-focus-btn',
        axis: 'spacing',
        severity: 'warn',
        signedDelta: -3,
        tolerance: 1.5,
      },
    );

    // Adequate 10px clearance + inset outline => 0 FP
    expectCleanWithExecutionProof(results.get('focus-inset-and-clearance-hn')!.analysis, {
      expectedTargets: ['#safe-focus-btn'],
      forbidRules: ['focus-ring-clipped'],
    });

    expect(getWorkerBrowserLaunchCount()).toBe(1);
  });
});
