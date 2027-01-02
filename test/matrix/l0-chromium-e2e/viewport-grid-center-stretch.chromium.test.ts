import { afterAll, describe, expect, it } from 'vitest';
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

const VP_DESKTOP: ViewportPreset = {
  id: 'desktop-1280',
  label: 'Desktop 1280x800',
  width: 1280,
  height: 800,
};

const VP_LAPTOP_1440: ViewportPreset = {
  id: 'laptop-1440',
  label: 'Laptop 1440x900',
  width: 1440,
  height: 900,
};

const BASE_CSS = '* { box-sizing: border-box; margin: 0; padding: 0; } body { background: #f8fafc; color: #0f172a; }';

afterAll(async () => {
  await closeSharedBrowser();
});

describe('L0 Chromium E2E (RealChr=0 Closure): #013 viewport-margin-asymmetry, #018 grid-column-width-drift, #019 container-center-drift, #021 responsive-stretch-overflow', () => {
  it('#013 viewport-margin-asymmetry: TP, knife-edge (2px vs 3px/8px), docked sidebar 0 FP, and classic scrollbar 0 FP', async () => {
    const results = await runBatchStaticCases(
      [
        {
          id: 'vp-asym-tp',
          html: `<main style="padding:24px 0;">
            <article id="main-shell" style="margin-left:40px;width:1208px;height:220px;background:#fff;border:1px solid #cbd5e1;border-radius:8px;padding:24px;">
              <h2>Overview</h2>
            </article>
          </main>`,
        },
        {
          id: 'vp-knife-clean',
          html: `<main style="padding:24px 0;">
            <div id="offscreen-left" style="position:fixed;left:-240px;top:40px;width:120px;height:40px;background:#fff;border:1px solid #cbd5e1;">Off</div>
            <article id="main-shell-clean" style="margin-left:32px;width:1218px;height:220px;background:#fff;border:1px solid #cbd5e1;border-radius:8px;padding:24px;">
              <h2>Overview</h2>
            </article>
          </main>`,
        },
        {
          id: 'vp-knife-warn',
          html: `<main style="padding:24px 0;">
            <article id="main-shell-warn" style="margin-left:33px;width:1217px;height:220px;background:#fff;border:1px solid #cbd5e1;border-radius:8px;padding:24px;">
              <h2>Overview</h2>
            </article>
          </main>`,
        },
        {
          id: 'vp-docked-sidebar-hn',
          html: `<div style="min-height:800px;">
            <aside id="dock-nav" style="position:fixed;left:0;top:0;width:220px;height:500px;background:#0f172a;color:#fff;padding:24px 16px;">
              <article id="dock-card" style="width:188px;height:240px;background:#1e293b;border:1px solid #334155;border-radius:8px;padding:24px;color:#fff;">
                <a href="#a" style="color:#fff;display:block;">Dashboard</a>
              </article>
            </aside>
            <main style="padding-top:24px;">
              <div style="margin-left:244px;display:flex;gap:20px;">
                <article id="workspace-card-1" style="width:494px;height:240px;background:#fff;border:1px solid #cbd5e1;border-radius:8px;padding:24px;">
                  <h2>Workspace A</h2>
                </article>
                <article id="workspace-card-2" style="width:494px;height:240px;background:#fff;border:1px solid #cbd5e1;border-radius:8px;padding:24px;">
                  <h2>Workspace B</h2>
                </article>
              </div>
              <article id="full-band" style="margin:260px 0 0 40px;width:1208px;height:160px;background:#fff;border:1px solid #cbd5e1;border-radius:8px;padding:24px;">
                <h2>Docked Page Footer Band</h2>
              </article>
            </main>
          </div>`,
        },
        {
          id: 'vp-classic-scrollbar-hn',
          extraCss: `
            html { overflow-y: scroll; scrollbar-gutter: stable both-edges; }
          `,
          html: `<main style="padding:24px 0;min-height:1400px;">
            <article id="centered-shell" style="margin:0 auto;width:1180px;height:240px;background:#fff;border:1px solid #cbd5e1;border-radius:8px;padding:24px;">
              <h2>Symmetric Scrollable Shell</h2>
            </article>
          </main>`,
        },
      ],
      {
        viewport: VP_DESKTOP,
        mode: 'sequential',
        sharedCss: BASE_CSS,
        analyzeOptions: { checkPillOptical: false },
      },
    );

    // TP-Canonical: left=40, right=32 => delta = +8 (error)
    expectFindingContract(results.get('vp-asym-tp')!.analysis.findings, {
      rule: 'viewport-margin-asymmetry',
      subject: '#main-shell',
      anchor: '#main-shell',
      axis: 'spacing',
      severity: 'error',
      signedDelta: 8,
      tolerance: 0.5,
    });

    // Knife-edge negative: left=32, right=30 => diff=2 < 2.5 => 0 FP
    expectCleanWithExecutionProof(results.get('vp-knife-clean')!.analysis, {
      expectedTargets: ['#main-shell-clean'],
      forbidRules: ['viewport-margin-asymmetry'],
    });

    // Knife-edge positive: left=33, right=30 => diff=+3 >= 2.5 => warn
    expectFindingContract(results.get('vp-knife-warn')!.analysis.findings, {
      rule: 'viewport-margin-asymmetry',
      subject: '#main-shell-warn',
      anchor: '#main-shell-warn',
      axis: 'spacing',
      severity: 'warn',
      signedDelta: 3,
      tolerance: 0.5,
    });

    // Hard-Negative 1: Docked fixed sidebar (height 500 >= 0.6*800, left 0, width 220)
    // suppresses viewport-margin-asymmetry even though #full-band has leftMargin=40, rightMargin=32 (diff=+8)
    expectCleanWithExecutionProof(results.get('vp-docked-sidebar-hn')!.analysis, {
      expectedTargets: ['#workspace-card-1', '#workspace-card-2', '#full-band'],
      forbidRules: ['viewport-margin-asymmetry'],
    });

    // Hard-Negative 2: Classic vertical scrollbar gutter with centered shell stays 0 FP
    expectCleanWithExecutionProof(results.get('vp-classic-scrollbar-hn')!.analysis, {
      expectedTargets: ['#centered-shell'],
      forbidRules: ['viewport-margin-asymmetry'],
    });
  });

  it('#018 grid-column-width-drift: 1fr 1.08fr 1fr TP, 2px vs 3px knife-edge, Bento span-2 & 70/30 HN 0 FP', async () => {
    const results = await runBatchStaticCases(
      [
        {
          id: 'grid-3col-tp',
          html: `<div style="padding:32px;display:grid;grid-template-columns:1fr 1.08fr 1fr;gap:20px;width:1000px;">
            <article id="g-c1" style="height:160px;background:#fff;border:1px solid #cbd5e1;border-radius:8px;padding:16px;"><h3>Alpha</h3></article>
            <article id="g-c2" style="height:160px;background:#fff;border:1px solid #cbd5e1;border-radius:8px;padding:16px;"><h3>Beta</h3></article>
            <article id="g-c3" style="height:160px;background:#fff;border:1px solid #cbd5e1;border-radius:8px;padding:16px;"><h3>Gamma</h3></article>
          </div>`,
        },
        {
          id: 'grid-knife-clean',
          html: `<div style="padding:32px;display:flex;gap:20px;">
            <article id="gk-a" style="width:300px;height:160px;background:#fff;border:1px solid #cbd5e1;border-radius:8px;padding:16px;"><h3>Col A</h3></article>
            <article id="gk-b" style="width:302px;height:160px;background:#fff;border:1px solid #cbd5e1;border-radius:8px;padding:16px;"><h3>Col B</h3></article>
          </div>`,
        },
        {
          id: 'grid-knife-hit',
          html: `<div style="padding:32px;display:flex;gap:20px;">
            <article id="gk-c" style="width:300px;height:160px;background:#fff;border:1px solid #cbd5e1;border-radius:8px;padding:16px;"><h3>Col C</h3></article>
            <article id="gk-d" style="width:303px;height:160px;background:#fff;border:1px solid #cbd5e1;border-radius:8px;padding:16px;"><h3>Col D</h3></article>
          </div>`,
        },
        {
          id: 'grid-bento-span2-hn',
          html: `<div style="padding:32px;display:grid;grid-template-columns:232px 232px 232px 240px;gap:16px;">
            <article id="bento-wide" style="grid-column:span 2;height:160px;background:#fff;border:1px solid #cbd5e1;border-radius:8px;padding:16px;"><h3>Hero Metric</h3></article>
            <article id="bento-col1" style="height:160px;background:#fff;border:1px solid #cbd5e1;border-radius:8px;padding:16px;"><h3>Side A</h3></article>
            <article id="bento-col2" style="height:160px;background:#fff;border:1px solid #cbd5e1;border-radius:8px;padding:16px;"><h3>Side B</h3></article>
          </div>`,
        },
        {
          id: 'grid-main-side-70-30-hn',
          html: `<div style="padding:32px;display:grid;grid-template-columns:700px 300px;gap:24px;">
            <article id="ms-main" style="height:180px;background:#fff;border:1px solid #cbd5e1;border-radius:8px;padding:16px;"><h3>Primary Feed</h3></article>
            <article id="ms-side" style="height:180px;background:#fff;border:1px solid #cbd5e1;border-radius:8px;padding:16px;"><h3>Details</h3></article>
          </div>`,
        },
        {
          id: 'grid-adj-24px-fault',
          html: `<div style="padding:32px;display:flex;gap:20px;">
            <article id="adj-a" style="width:300px;height:160px;background:#fff;border:1px solid #cbd5e1;border-radius:8px;padding:16px;"><h3>Left</h3></article>
            <article id="adj-b" style="width:324px;height:160px;background:#fff;border:1px solid #cbd5e1;border-radius:8px;padding:16px;"><h3>Right</h3></article>
          </div>`,
        },
      ],
      {
        viewport: VP_DESKTOP,
        mode: 'sections',
        sharedCss: BASE_CSS,
        analyzeOptions: { checkPillOptical: false },
      },
    );

    // 1fr 1.08fr 1fr in 936px content (1000 - 64 padding - 40 gaps = 896): 1fr ≈ 290.9, 1.08fr ≈ 314.2, delta ≈ +23.3
    expectFindingContract(
      results.get('grid-3col-tp')!.analysis.findings.filter((f) => f.rule === 'grid-column-width-drift'),
      {
        rule: 'grid-column-width-drift',
        subject: '#g-c2',
        axis: 'size',
        severity: 'error',
        signedDelta: 23.3,
        tolerance: 1.5,
      },
    );

    // Knife-edge negative: 300 vs 302 (diff = 2 < 3) => 0 FP
    expectCleanWithExecutionProof(results.get('grid-knife-clean')!.analysis, {
      expectedTargets: ['#gk-a', '#gk-b'],
      forbidRules: ['grid-column-width-drift'],
    });

    // Knife-edge positive: 300 vs 303 (diff = +3 >= 3) => warn
    expectFindingContract(
      results.get('grid-knife-hit')!.analysis.findings.filter((f) => f.rule === 'grid-column-width-drift'),
      {
        rule: 'grid-column-width-drift',
        subject: '#gk-d',
        anchor: '#gk-c',
        axis: 'size',
        severity: 'warn',
        signedDelta: 3,
        tolerance: 0.5,
      },
    );

    // Hard-Negative: 3-card Bento row (480px span-2 + 232px + 240px, ratio 2.07 > 1.25)
    // relies strictly on maxW / minW > 1.25 to exempt the whole row (otherwise 232 vs median 240 = -8px fires)
    expectCleanWithExecutionProof(results.get('grid-bento-span2-hn')!.analysis, {
      expectedTargets: ['#bento-wide', '#bento-col1', '#bento-col2'],
      forbidRules: ['grid-column-width-drift'],
    });

    // Hard-Negative: 70/30 main+side columns => 0 FP
    expectCleanWithExecutionProof(results.get('grid-main-side-70-30-hn')!.analysis, {
      expectedTargets: ['#ms-main', '#ms-side'],
      forbidRules: ['grid-column-width-drift'],
    });

    // Adjacent fault: 300 vs 324 (upper edge of [3, 24], ratio 1.08 <= 1.25) => error
    expectFindingContract(
      results.get('grid-adj-24px-fault')!.analysis.findings.filter((f) => f.rule === 'grid-column-width-drift'),
      {
        rule: 'grid-column-width-drift',
        subject: '#adj-b',
        anchor: '#adj-a',
        axis: 'size',
        severity: 'error',
        signedDelta: 24,
        tolerance: 0.5,
      },
    );
  });

  it('#019 container-center-drift: off-center TP, 2px vs 3px knife-edge, left-aligned column & sidebar workspace HN 0 FP', async () => {
    const results = await runBatchStaticCases(
      [
        {
          id: 'center-tp',
          html: `<div style="padding:32px;">
            <article id="host-card" style="width:400px;height:220px;background:#fff;outline:1px solid #cbd5e1;border-radius:8px;padding-top:20px;">
              <h3 id="centered-title" style="width:200px;margin:0 auto 32px auto;text-align:center;font-size:18px;line-height:24px;">Summary</h3>
              <button id="off-btn" style="display:block;width:160px;height:40px;margin-left:126px;background:#0f172a;color:#fff;border:0;border-radius:6px;">Continue</button>
            </article>
          </div>`,
        },
        {
          id: 'center-same-row-peer-hn',
          html: `<div style="padding:32px;">
            <article id="host-row" style="width:400px;height:180px;background:#fff;outline:1px solid #cbd5e1;border-radius:8px;padding-top:64px;display:flex;align-items:flex-start;">
              <button id="row-left-btn" style="width:120px;height:40px;margin-left:146px;background:#0f172a;color:#fff;border:0;border-radius:6px;">Primary</button>
              <button id="row-right-btn" style="width:80px;height:40px;margin-left:16px;background:#e2e8f0;color:#0f172a;border:0;border-radius:6px;">Skip</button>
            </article>
          </div>`,
        },
        {
          id: 'center-knife-clean',
          html: `<div style="padding:32px;">
            <article id="host-clean" style="width:400px;height:180px;background:#fff;outline:1px solid #cbd5e1;border-radius:8px;padding-top:64px;">
              <button id="btn-2px" style="display:block;width:160px;height:40px;margin-left:122px;background:#0f172a;color:#fff;border:0;border-radius:6px;">Continue</button>
            </article>
          </div>`,
        },
        {
          id: 'center-knife-hit',
          html: `<div style="padding:32px;">
            <article id="host-warn" style="width:400px;height:180px;background:#fff;outline:1px solid #cbd5e1;border-radius:8px;padding-top:64px;">
              <button id="btn-3px" style="display:block;width:160px;height:40px;margin-left:123px;background:#0f172a;color:#fff;border:0;border-radius:6px;">Continue</button>
            </article>
          </div>`,
        },
        {
          id: 'center-sidebar-workspace-hn',
          html: `<div style="display:flex;padding:24px;gap:24px;">
            <aside id="left-rail" style="width:220px;height:360px;background:#0f172a;color:#fff;padding:20px;border-radius:8px;">
              <a href="#dash" style="color:#fff;display:block;margin-bottom:12px;">Dashboard</a>
            </aside>
            <article id="work-card" style="width:520px;height:360px;background:#fff;outline:1px solid #cbd5e1;border:0;border-radius:8px;padding:32px 0 32px 168px;">
              <button id="col-b1" style="display:block;width:160px;height:36px;margin-bottom:16px;background:#1e293b;color:#fff;border:0;border-radius:6px;">Action One</button>
              <button id="col-b2" style="display:block;width:160px;height:36px;margin-bottom:16px;background:#1e293b;color:#fff;border:0;border-radius:6px;">Action Two</button>
              <button id="col-b3" style="display:block;width:160px;height:36px;background:#1e293b;color:#fff;border:0;border-radius:6px;">Action Three</button>
            </article>
          </div>`,
        },
        {
          id: 'center-neg-drift-fault',
          html: `<div style="padding:32px;">
            <article id="host-neg" style="width:400px;height:180px;background:#fff;outline:1px solid #cbd5e1;border-radius:8px;padding-top:64px;">
              <button id="btn-neg" style="display:block;width:160px;height:40px;margin-left:115px;background:#0f172a;color:#fff;border:0;border-radius:6px;">Go Back</button>
            </article>
          </div>`,
        },
      ],
      {
        viewport: VP_DESKTOP,
        mode: 'sections',
        sharedCss: BASE_CSS,
        analyzeOptions: { checkPillOptical: false },
      },
    );

    // Card width 400 (midX = +200), btn width 160 at left 126 (midX = 206) => drift = +6 (error)
    expectFindingContract(
      results.get('center-tp')!.analysis.findings.filter((f) => f.rule === 'container-center-drift'),
      {
        rule: 'container-center-drift',
        subject: '#off-btn',
        anchor: '#host-card',
        axis: 'x',
        severity: 'error',
        signedDelta: 6,
        tolerance: 0.5,
      },
    );

    // Knife-edge negative: drift = +2 < 3 => 0 FP
    expectCleanWithExecutionProof(results.get('center-knife-clean')!.analysis, {
      expectedTargets: ['#host-clean', '#btn-2px'],
      forbidRules: ['container-center-drift'],
    });

    // Knife-edge positive: drift = +3 >= 3 => warn
    expectFindingContract(
      results.get('center-knife-hit')!.analysis.findings.filter((f) => f.rule === 'container-center-drift'),
      {
        rule: 'container-center-drift',
        subject: '#btn-3px',
        anchor: '#host-warn',
        axis: 'x',
        severity: 'warn',
        signedDelta: 3,
        tolerance: 0.5,
      },
    );

    // Hard-Negative: Same-row peer next to off-center button exempts container-center-drift
    expectCleanWithExecutionProof(results.get('center-same-row-peer-hn')!.analysis, {
      expectedTargets: ['#host-row', '#row-left-btn', '#row-right-btn'],
      forbidRules: ['container-center-drift'],
    });

    // Hard-Negative: Left-aligned column of 3 buttons in workspace next to sidebar => 0 FP
    expectCleanWithExecutionProof(results.get('center-sidebar-workspace-hn')!.analysis, {
      expectedTargets: ['#work-card', '#col-b1', '#col-b2', '#col-b3'],
      forbidRules: ['container-center-drift'],
    });

    // Adjacent fault: Negative drift (-5px) => warn with negative sign
    expectFindingContract(
      results.get('center-neg-drift-fault')!.analysis.findings.filter((f) => f.rule === 'container-center-drift'),
      {
        rule: 'container-center-drift',
        subject: '#btn-neg',
        anchor: '#host-neg',
        axis: 'x',
        severity: 'warn',
        signedDelta: -5,
        tolerance: 0.5,
      },
    );
  });

  it('#021 responsive-stretch-overflow: ultrawide >=1600px exact boundary knife-edges (width 1200, ratio 0.72, height 56), 1440px gate, and hero/table HN 0 FP', async () => {
    const vp1600: ViewportPreset = { id: 'vp-1600', label: '1600x900', width: 1600, height: 900 };
    const exact1600 = await runBatchStaticCases(
      [
        {
          id: 'exact-1200x56-tp',
          html: `<main style="padding:32px;">
            <input id="exact-edge" type="text" value="user@example.com" style="display:block;width:1200px;height:56px;padding:0 12px;border:1px solid #94a3b8;background:#fff;border-radius:6px;" />
          </main>`,
        },
        {
          id: 'below-1200-clean',
          html: `<main style="padding:32px;">
            <input id="width-1180" type="text" value="user@example.com" style="display:block;width:1180px;height:40px;padding:0 12px;border:1px solid #94a3b8;background:#fff;border-radius:6px;" />
          </main>`,
        },
        {
          id: 'tall-60-clean',
          html: `<main style="padding:32px;">
            <input id="tall-60" type="text" value="user@example.com" style="display:block;width:1220px;height:60px;padding:0 12px;border:1px solid #94a3b8;background:#fff;border-radius:6px;" />
          </main>`,
        },
        {
          id: 'stretch-hero-and-table-hn',
          html: `<main style="padding:24px;">
            <article id="full-hero" style="width:1520px;height:200px;background:#0f172a;color:#fff;padding:32px;border-radius:8px;margin-bottom:24px;">
              <h1>Full Bleed Hero Banner</h1>
            </article>
            <table id="wide-table" style="width:1520px;border-collapse:collapse;background:#fff;border:1px solid #cbd5e1;">
              <thead><tr><th style="padding:12px;text-align:left;">Order</th><th style="padding:12px;text-align:left;">Customer</th></tr></thead>
              <tbody><tr><td style="padding:12px;">1001</td><td style="padding:12px;">Acme Corp</td></tr></tbody>
            </table>
          </main>`,
        },
      ],
      { viewport: vp1600, mode: 'sections', sharedCss: BASE_CSS, analyzeOptions: { checkPillOptical: false } },
    );

    // Exact boundary: viewport=1600, width=1200 (>=1200 & >=1152), height=56 (<=56) => excess = +240
    expectFindingContract(
      exact1600.get('exact-1200x56-tp')!.analysis.findings.filter((f) => f.rule === 'responsive-stretch-overflow'),
      { rule: 'responsive-stretch-overflow', subject: '#exact-edge', anchor: '#exact-edge', axis: 'size', severity: 'warn', signedDelta: 240, tolerance: 1 },
    );
    // width=1180 (<1200 even though >= 72% of 1600) => 0 FP
    expectCleanWithExecutionProof(exact1600.get('below-1200-clean')!.analysis, {
      expectedTargets: ['#width-1180'],
      forbidRules: ['responsive-stretch-overflow'],
    });
    // height=60 (>56 even though width=1220) => 0 FP
    expectCleanWithExecutionProof(exact1600.get('tall-60-clean')!.analysis, {
      expectedTargets: ['#tall-60'],
      forbidRules: ['responsive-stretch-overflow'],
    });
    // Full-bleed Hero + wide data table => 0 FP
    expectCleanWithExecutionProof(exact1600.get('stretch-hero-and-table-hn')!.analysis, {
      expectedTargets: ['#full-hero', '#wide-table'],
      forbidRules: ['responsive-stretch-overflow'],
    });

    // Exact 0.72 ratio boundary at viewport=1700 (1700 * 0.72 = 1224 exact)
    const vp1700: ViewportPreset = { id: 'vp-1700', label: '1700x900', width: 1700, height: 900 };
    const ratioRes = await runBatchStaticCases(
      [
        {
          id: 'exact-ratio-72-tp',
          html: `<main style="padding:32px;">
            <input id="ratio-1224" type="text" value="user@example.com" style="display:block;width:1224px;height:40px;padding:0 12px;border:1px solid #94a3b8;background:#fff;border-radius:6px;" />
          </main>`,
        },
      ],
      { viewport: vp1700, mode: 'sections', sharedCss: BASE_CSS, analyzeOptions: { checkPillOptical: false } },
    );
    expectFindingContract(
      ratioRes.get('exact-ratio-72-tp')!.analysis.findings.filter((f) => f.rule === 'responsive-stretch-overflow'),
      { rule: 'responsive-stretch-overflow', subject: '#ratio-1224', anchor: '#ratio-1224', axis: 'size', severity: 'warn', signedDelta: 264, tolerance: 1 },
    );

    // Viewport width gate knife-edge: 1440px (< 1600) does NOT fire responsive-stretch-overflow
    const laptopRes = await runBatchStaticCases(
      [
        {
          id: 'laptop-1440-clean',
          html: `<main style="padding:32px;">
            <input id="laptop-input" type="text" value="user@example.com" style="display:block;width:1280px;height:40px;padding:0 12px;border:1px solid #94a3b8;background:#fff;border-radius:6px;" />
          </main>`,
        },
      ],
      {
        viewport: VP_LAPTOP_1440,
        mode: 'sections',
        sharedCss: BASE_CSS,
        analyzeOptions: { checkPillOptical: false },
      },
    );
    expectCleanWithExecutionProof(laptopRes.get('laptop-1440-clean')!.analysis, {
      expectedTargets: ['#laptop-input'],
      forbidRules: ['responsive-stretch-overflow'],
    });

    expect(getWorkerBrowserLaunchCount()).toBe(1);
  });
});
