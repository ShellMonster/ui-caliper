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

const VP: ViewportPreset = {
  id: 'e2e-desktop',
  label: 'E2E Desktop 1024x720',
  width: 1024,
  height: 720,
};

const BASE_CSS = '* { box-sizing: border-box; margin: 0; padding: 0; } body { background: #f8fafc; color: #0f172a; }';

const SQUARE_ICON_SVG = `<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" style="display:block;flex:0 0 auto;"><rect x="2" y="2" width="12" height="12" fill="#ffffff"/></svg>`;
const PLAY_TRIANGLE_SVG = `<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" style="display:block;flex:0 0 auto;"><polygon points="2,2 14,8 2,14" fill="#ffffff"/></svg>`;
const UP_TRIANGLE_SVG = `<svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true" style="display:block;flex:0 0 auto;"><polygon points="3,17 10,3 17,17" fill="#ffffff"/></svg>`;

afterAll(async () => {
  await closeSharedBrowser();
});

describe('L0 Chromium E2E: #028 icon-text-misalign, #029 icon-text-gap-drift, #004 y-rail-card-top-drift, #005 y-rail-card-bottom-drift', () => {
  it('#028 icon-text-misalign: real SVG icon + CaliperTestSans misaligned TP (including play triangle ▶) vs centered 0 FP', async () => {
    const results = await runBatchStaticCases(
      [
        {
          id: 'icon-aligned-clean',
          html: `<div style="padding:40px;display:flex;gap:16px;">
            <button id="ico-clean" style="display:inline-flex;align-items:center;justify-content:center;gap:8px;width:148px;height:40px;background:#0f172a;color:#ffffff;border:0;border-radius:6px;font-size:16px;line-height:16px;">
              ${SQUARE_ICON_SVG}<span>DEPLOY</span>
            </button>
          </div>`,
        },
        {
          id: 'icon-misalign-tp',
          html: `<div style="padding:40px;display:flex;gap:16px;">
            <button id="ico-bad" style="display:inline-flex;align-items:center;justify-content:center;gap:8px;width:148px;height:40px;background:#0f172a;color:#ffffff;border:0;border-radius:6px;font-size:16px;line-height:16px;">
              <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" style="display:block;flex:0 0 auto;transform:translateY(-6px);"><rect x="2" y="2" width="12" height="12" fill="#ffffff"/></svg>
              <span>DEPLOY</span>
            </button>
          </div>`,
        },
        {
          id: 'icon-triangle-play-tp',
          html: `<div style="padding:40px;display:flex;gap:16px;">
            <button id="ico-play" style="display:inline-flex;align-items:center;justify-content:center;gap:8px;width:148px;height:40px;background:#0f172a;color:#ffffff;border:0;border-radius:6px;font-size:16px;line-height:16px;">
              <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" style="display:block;flex:0 0 auto;transform:translateY(-6px);"><polygon points="2,2 14,8 2,14" fill="#ffffff"/></svg>
              <span>DEPLOY</span>
            </button>
          </div>`,
        },
        {
          id: 'icon-triangle-centered-clean',
          html: `<div style="padding:40px;display:flex;gap:16px;">
            <button id="ico-play-ok" style="display:inline-flex;align-items:center;justify-content:center;gap:8px;width:148px;height:40px;background:#0f172a;color:#ffffff;border:0;border-radius:6px;font-size:16px;line-height:16px;">
              ${PLAY_TRIANGLE_SVG}<span>DEPLOY</span>
            </button>
          </div>`,
        },
        {
          id: 'icon-up-triangle-y-centroid-tp',
          html: `<div style="padding:40px;display:flex;gap:16px;">
            <button id="ico-up-tri" style="display:inline-flex;align-items:center;justify-content:center;gap:8px;width:148px;height:40px;background:#0f172a;color:#ffffff;border:0;border-radius:6px;font-size:16px;line-height:16px;">
              <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true" style="display:block;flex:0 0 auto;transform:translateY(5px);"><polygon points="3,17 10,3 17,17" fill="#ffffff"/></svg>
              <span>DEPLOY</span>
            </button>
          </div>`,
        },
        {
          id: 'icon-up-triangle-aligned-clean',
          html: `<div style="padding:40px;display:flex;gap:16px;">
            <button id="ico-up-ok" style="display:inline-flex;align-items:center;justify-content:center;gap:8px;width:148px;height:40px;background:#0f172a;color:#ffffff;border:0;border-radius:6px;font-size:16px;line-height:16px;">
              ${UP_TRIANGLE_SVG}<span>DEPLOY</span>
            </button>
          </div>`,
        },
      ],
      {
        viewport: VP,
        mode: 'sequential',
        sharedCss: BASE_CSS,
        analyzeOptions: { checkPillOptical: true, opticalV2: true },
      },
    );

    expectCleanWithExecutionProof(results.get('icon-aligned-clean')!.analysis, {
      expectedTargets: ['#ico-clean'],
      requireOpticalExecuted: true,
      forbidRules: ['icon-text-misalign'],
    });

    // Shifted SVG icon upward by 6px => text sits lower than icon (positive deltaPx)
    const [badFinding] = expectFindingContract(
      results.get('icon-misalign-tp')!.analysis.findings.filter((f) => f.rule === 'icon-text-misalign'),
      {
        rule: 'icon-text-misalign',
        subject: '#ico-bad',
        axis: 'optical',
        signedDelta: 6,
        tolerance: 2.5,
      },
    );
    expect(badFinding.opticalMetrics?.iconRect).toBeDefined();

    // Asymmetric play triangle ▶ shifted upward => flags icon-text-misalign
    expectFindingContract(
      results.get('icon-triangle-play-tp')!.analysis.findings.filter((f) => f.rule === 'icon-text-misalign'),
      {
        rule: 'icon-text-misalign',
        subject: '#ico-play',
        axis: 'optical',
        signedDelta: 6,
        tolerance: 2.5,
      },
    );

    // Centered play triangle ▶ stays clean
    expectCleanWithExecutionProof(results.get('icon-triangle-centered-clean')!.analysis, {
      expectedTargets: ['#ico-play-ok'],
      requireOpticalExecuted: true,
      forbidRules: ['icon-text-misalign'],
    });

    // Vertically asymmetric upward triangle ▲ shifted downward: 2D visual centroid y sits
    // strictly below geometric iconRect.midY (+2px intrinsic triangle centroid offset)
    const [upTriFinding] = expectFindingContract(
      results.get('icon-up-triangle-y-centroid-tp')!.analysis.findings.filter(
        (f) => f.rule === 'icon-text-misalign',
      ),
      {
        rule: 'icon-text-misalign',
        subject: '#ico-up-tri',
        axis: 'optical',
        signedDelta: -5,
        tolerance: 3.0,
      },
    );
    expect(upTriFinding.opticalMetrics?.iconRect).toBeDefined();
    expect(upTriFinding.opticalMetrics?.iconVisualCentroid).toBeDefined();
    expect(upTriFinding.opticalMetrics!.iconVisualCentroid!.y).toBeGreaterThan(
      upTriFinding.opticalMetrics!.iconRect!.midY + 0.8,
    );

    expectCleanWithExecutionProof(results.get('icon-up-triangle-aligned-clean')!.analysis, {
      expectedTargets: ['#ico-up-ok'],
      requireOpticalExecuted: true,
      forbidRules: ['icon-text-misalign'],
    });
  });

  it('#029 icon-text-gap-drift: peer SVG menu items with gap drift TP, knife-edge, and uniform 0 FP', async () => {
    const results = await runBatchStaticCases(
      [
        {
          id: 'gap-uniform-clean',
          html: `<div style="padding:40px;display:flex;flex-direction:column;gap:12px;width:220px;">
            <button id="m1" style="display:flex;align-items:center;gap:8px;width:180px;height:38px;padding:0 14px;background:#0f172a;color:#fff;border:0;border-radius:6px;font-size:15px;">${SQUARE_ICON_SVG}<span>HOME</span></button>
            <button id="m2" style="display:flex;align-items:center;gap:8px;width:180px;height:38px;padding:0 14px;background:#0f172a;color:#fff;border:0;border-radius:6px;font-size:15px;">${SQUARE_ICON_SVG}<span>TEAM</span></button>
            <button id="m3" style="display:flex;align-items:center;gap:8px;width:180px;height:38px;padding:0 14px;background:#0f172a;color:#fff;border:0;border-radius:6px;font-size:15px;">${SQUARE_ICON_SVG}<span>DOCS</span></button>
          </div>`,
        },
        {
          id: 'gap-drift-tp',
          html: `<div style="padding:40px;display:flex;flex-direction:column;gap:12px;width:220px;">
            <button id="g1" style="display:flex;align-items:center;gap:8px;width:180px;height:38px;padding:0 14px;background:#0f172a;color:#fff;border:0;border-radius:6px;font-size:15px;">${SQUARE_ICON_SVG}<span>HOME</span></button>
            <button id="g2" style="display:flex;align-items:center;gap:8px;width:180px;height:38px;padding:0 14px;background:#0f172a;color:#fff;border:0;border-radius:6px;font-size:15px;">${SQUARE_ICON_SVG}<span>TEAM</span></button>
            <button id="g3" style="display:flex;align-items:center;gap:15px;width:180px;height:38px;padding:0 14px;background:#0f172a;color:#fff;border:0;border-radius:6px;font-size:15px;">${SQUARE_ICON_SVG}<span>DOCS</span></button>
          </div>`,
        },
        {
          id: 'gap-knife-clean',
          html: `<div style="padding:40px;display:flex;flex-direction:column;gap:12px;width:220px;">
            <button id="k1" style="display:flex;align-items:center;gap:8px;width:180px;height:38px;padding:0 14px;background:#0f172a;color:#fff;border:0;border-radius:6px;font-size:15px;">${SQUARE_ICON_SVG}<span>HOME</span></button>
            <button id="k2" style="display:flex;align-items:center;gap:8px;width:180px;height:38px;padding:0 14px;background:#0f172a;color:#fff;border:0;border-radius:6px;font-size:15px;">${SQUARE_ICON_SVG}<span>TEAM</span></button>
            <button id="k3" style="display:flex;align-items:center;gap:9px;width:180px;height:38px;padding:0 14px;background:#0f172a;color:#fff;border:0;border-radius:6px;font-size:15px;">${SQUARE_ICON_SVG}<span>DOCS</span></button>
          </div>`,
        },
      ],
      {
        viewport: VP,
        mode: 'sequential',
        sharedCss: BASE_CSS,
        analyzeOptions: { checkPillOptical: true },
      },
    );

    expectCleanWithExecutionProof(results.get('gap-uniform-clean')!.analysis, {
      expectedTargets: ['#m1', '#m2', '#m3'],
      requireOpticalExecuted: true,
      minOpticalEvaluated: 3,
      forbidRules: ['icon-text-gap-drift'],
    });

    // +7px icon-text gap outlier on #g3 vs median 8px
    expectFindingContract(
      results.get('gap-drift-tp')!.analysis.findings.filter((f) => f.rule === 'icon-text-gap-drift'),
      {
        rule: 'icon-text-gap-drift',
        subject: '#g3',
        axis: 'optical',
        severity: 'error',
        signedDelta: 7,
        tolerance: 2.0,
      },
    );

    // Knife-edge: +1px diff stays below default iconGapDriftMin (2.0px) => 0 FP
    expectCleanWithExecutionProof(results.get('gap-knife-clean')!.analysis, {
      expectedTargets: ['#k1', '#k2', '#k3'],
      requireOpticalExecuted: true,
      minOpticalEvaluated: 3,
      forbidRules: ['icon-text-gap-drift'],
    });
  });

  it('#004 y-rail-card-top-drift & #005 y-rail-card-bottom-drift: real CSS Flex/Grid 4px drift TP, knife-edge, and adaptive flex-start height HN 0 FP', async () => {
    const results = await runBatchStaticCases(
      [
        {
          id: 'card-top-only-tp',
          html: `<div style="padding:32px;display:flex;gap:20px;align-items:flex-start;">
            <article id="ct-a" style="width:260px;height:160px;background:#fff;border:1px solid #cbd5e1;border-radius:8px;padding:16px;"><h3>Card A</h3></article>
            <article id="ct-b" style="width:260px;height:156px;margin-top:4px;background:#fff;border:1px solid #cbd5e1;border-radius:8px;padding:16px;"><h3>Card B</h3></article>
          </div>`,
        },
        {
          id: 'card-bottom-only-tp',
          html: `<div style="padding:32px;display:flex;gap:20px;align-items:flex-start;">
            <article id="cb-a" style="width:260px;height:160px;background:#fff;border:1px solid #cbd5e1;border-radius:8px;padding:16px;"><h3>Card A</h3></article>
            <article id="cb-b" style="width:260px;height:164px;background:#fff;border:1px solid #cbd5e1;border-radius:8px;padding:16px;"><h3>Card B</h3></article>
          </div>`,
        },
        {
          id: 'card-both-shift-tp',
          html: `<div style="padding:32px;display:flex;gap:20px;align-items:flex-start;">
            <article id="cs-a" style="width:260px;height:160px;background:#fff;border:1px solid #cbd5e1;border-radius:8px;padding:16px;"><h3>Card A</h3></article>
            <article id="cs-b" style="width:260px;height:160px;margin-top:4px;background:#fff;border:1px solid #cbd5e1;border-radius:8px;padding:16px;"><h3>Card B</h3></article>
          </div>`,
        },
        {
          id: 'card-knife-1px-clean',
          html: `<div style="padding:32px;display:flex;gap:20px;align-items:flex-start;">
            <article id="ck-a" style="width:260px;height:160px;background:#fff;border:1px solid #cbd5e1;border-radius:8px;padding:16px;"><h3>Card A</h3></article>
            <article id="ck-b" style="width:260px;height:160px;margin-top:1px;background:#fff;border:1px solid #cbd5e1;border-radius:8px;padding:16px;"><h3>Card B</h3></article>
          </div>`,
        },
        {
          id: 'card-adaptive-flex-start-hn',
          html: `<div style="padding:32px;display:flex;gap:20px;align-items:flex-start;">
            <article id="ca-short" style="width:260px;background:#fff;border:1px solid #cbd5e1;border-radius:8px;padding:16px;">
              <h3>Short</h3>
              <p style="margin-top:8px;font-size:14px;line-height:22px;">Single line summary.</p>
            </article>
            <article id="ca-tall" style="width:260px;background:#fff;border:1px solid #cbd5e1;border-radius:8px;padding:16px;">
              <h3>Detailed</h3>
              <p style="margin-top:8px;font-size:14px;line-height:22px;">Line one detail copy.<br/>Line two detail copy.<br/>Line three detail copy.<br/>Line four detail copy.</p>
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

    // Top-only +4px drift (bottoms match at 192px)
    expectFindingContract(
      results.get('card-top-only-tp')!.analysis.findings.filter(
        (f) => f.rule === 'y-rail-card-top-drift' || f.rule === 'y-rail-card-bottom-drift',
      ),
      {
        rule: 'y-rail-card-top-drift',
        subject: '#ct-b',
        anchor: '#ct-a',
        axis: 'y',
        severity: 'error',
        signedDelta: 4,
        tolerance: 0.5,
      },
    );

    // Bottom-only +4px drift (tops match at 32px)
    expectFindingContract(
      results.get('card-bottom-only-tp')!.analysis.findings.filter(
        (f) => f.rule === 'y-rail-card-top-drift' || f.rule === 'y-rail-card-bottom-drift',
      ),
      {
        rule: 'y-rail-card-bottom-drift',
        subject: '#cb-b',
        anchor: '#cb-a',
        axis: 'y',
        severity: 'warn',
        signedDelta: 4,
        tolerance: 0.5,
      },
    );

    // Equal height shifted down +4px => emits BOTH top-drift (+4) and bottom-drift (+4)
    expectFindingContract(
      results.get('card-both-shift-tp')!.analysis.findings.filter(
        (f) => f.rule === 'y-rail-card-top-drift' || f.rule === 'y-rail-card-bottom-drift',
      ),
      [
        {
          rule: 'y-rail-card-top-drift',
          subject: '#cs-b',
          anchor: '#cs-a',
          axis: 'y',
          severity: 'error',
          signedDelta: 4,
          tolerance: 0.5,
        },
        {
          rule: 'y-rail-card-bottom-drift',
          subject: '#cs-b',
          anchor: '#cs-a',
          axis: 'y',
          severity: 'warn',
          signedDelta: 4,
          tolerance: 0.5,
        },
      ],
    );

    // Knife-edge negative: 1px top/bottom diff stays below 2px near-miss threshold => 0 FP
    expectCleanWithExecutionProof(results.get('card-knife-1px-clean')!.analysis, {
      expectedTargets: ['#ck-a', '#ck-b'],
      forbidRules: ['y-rail-card-top-drift', 'y-rail-card-bottom-drift'],
    });

    // Hard-Negative: align-items: flex-start adaptive multi-line height delta (> 16px) => 0 FP
    expectCleanWithExecutionProof(results.get('card-adaptive-flex-start-hn')!.analysis, {
      expectedTargets: ['#ca-short', '#ca-tall'],
      forbidRules: ['y-rail-card-top-drift', 'y-rail-card-bottom-drift'],
    });

    expect(getWorkerBrowserLaunchCount()).toBe(1);
  });
});
