import { afterAll, describe, expect, it } from 'vitest';
import { analyzeOpenPage } from '../../src/adapters/web/browser.js';
import type { ViewportPreset } from '../../src/core/types/base.js';
import {
  closeSharedBrowser,
  getWorkerBrowserLaunchCount,
  runBatchStaticCases,
  setDeterministicHtml,
  withIsolatedPage,
} from '../kit/browser-pool/index.js';
import {
  expectCleanWithExecutionProof,
  expectFindingContract,
} from '../kit/contracts/index.js';
import {
  apcaContrastLc,
  renderControlPillPng,
  wcagContrastRatio,
} from '../kit/pixel-synth/index.js';
import { analyzeAtomsAndOptical } from '../../src/core/pipeline.js';
import { decodePng } from '../../src/core/png-codec.js';

const CHIP_VP: ViewportPreset = {
  id: 'optics-chip',
  label: 'Optics Chip 320x220',
  width: 320,
  height: 220,
};

afterAll(async () => {
  await closeSharedBrowser();
});

describe('L-C Track C2 (Live Chromium): Real FreeType/CoreText rasterization vs SSAA analytical ground truth', () => {
  it('enforces unrounded WCAG 4.5:1 boundary live in Chromium without rounding 4.496 up to 4.50', async () => {
    const failRatio = wcagContrastRatio([121, 118, 119], [255, 255, 255]);
    const passRatio = wcagContrastRatio([121, 117, 121], [255, 255, 255]);
    expect(failRatio).toBeLessThan(4.5);
    expect(failRatio).toBeGreaterThan(4.495);
    expect(passRatio).toBeGreaterThan(4.52);

    const results = await runBatchStaticCases(
      [
        {
          id: 'wcag-fail',
          html: `<div style="width:320px;height:220px;background:#e2e8f0;display:flex;align-items:center;justify-content:center;">
            <button id="wcag-fail-btn" style="width:180px;height:40px;background:#ffffff;color:#797677;border:1px solid #cbd5e1;border-radius:4px;font-size:16px;line-height:38px;">HELO 08</button>
          </div>`,
        },
        {
          id: 'wcag-pass',
          html: `<div style="width:320px;height:220px;background:#e2e8f0;display:flex;align-items:center;justify-content:center;">
            <button id="wcag-pass-btn" style="width:180px;height:40px;background:#ffffff;color:#797579;border:1px solid #cbd5e1;border-radius:4px;font-size:16px;line-height:38px;">HELO 08</button>
          </div>`,
        },
      ],
      {
        viewport: CHIP_VP,
        mode: 'sequential',
        sharedCss: '* { box-sizing: border-box; margin: 0; padding: 0; }',
        analyzeOptions: { checkPillOptical: true },
      },
    );

    const failView = results.get('wcag-fail')!;
    const [failFinding] = expectFindingContract(failView.analysis.findings, {
      rule: 'low-contrast-text',
      subject: '#wcag-fail-btn',
      axis: 'optical',
      severity: 'warn',
      signedDelta: -0.01,
      tolerance: 0.02,
    });
    expect(failFinding.opticalMetrics?.contrastRatio).toBeLessThan(4.5);
    expect(failFinding.message).not.toContain('4.50:1');
    expect(failView.analysis.coverage?.optical.contrastPassedAtomIds ?? []).toEqual([]);

    const passView = results.get('wcag-pass')!;
    expectCleanWithExecutionProof(passView.analysis, {
      expectedTargets: ['#wcag-pass-btn'],
      requireOpticalExecuted: true,
      minOpticalEvaluated: 1,
    });
    expect(passView.analysis.coverage?.optical.contrastPassedAtomIds).toHaveLength(1);
  });

  it('distinguishes high-contrast enclosed counters O80B from real low-contrast glow under --optical-v2', async () => {
    const highLc = apcaContrastLc([15, 23, 42], [255, 255, 255]);
    expect(Math.abs(highLc)).toBeGreaterThan(95);

    const results = await runBatchStaticCases(
      [
        {
          id: 'o80b-high',
          html: `<div style="width:320px;height:220px;background:#e2e8f0;display:flex;align-items:center;justify-content:center;">
            <button id="o80b-clean" style="width:176px;height:42px;background:#ffffff;color:#0f172a;border:1px solid #94a3b8;border-radius:6px;font-size:18px;line-height:40px;letter-spacing:1px;">O80B</button>
          </div>`,
        },
        {
          id: 'o80b-low',
          html: `<div style="width:320px;height:220px;background:#e2e8f0;display:flex;align-items:center;justify-content:center;">
            <button id="o80b-glow" style="width:176px;height:42px;background:#ffffff;color:#cbd5e1;border:1px solid #94a3b8;border-radius:6px;font-size:18px;line-height:40px;letter-spacing:1px;text-shadow:0 0 2px #e2e8f0;">O80B</button>
          </div>`,
        },
        {
          id: 'halo-protective-live',
          html: `<div style="width:320px;height:220px;background:#f8fafc;display:flex;align-items:center;justify-content:center;">
            <button id="halo-prot-btn" style="width:152px;height:40px;background:#f8fafc;color:#ffffff;border:1px solid #cbd5e1;border-radius:0;font-family:'CaliperTestSans',sans-serif;font-size:15px;line-height:15px;padding:19px 10px 6px 10px;display:block;text-align:center;text-shadow:-2px 0 0 #0f172a,2px 0 0 #0f172a,0 -2px 0 #0f172a,0 2px 0 #0f172a,-2px -2px 0 #0f172a,2px -2px 0 #0f172a,-2px 2px 0 #0f172a,2px 2px 0 #0f172a;">HE</button>
          </div>`,
        },
        {
          id: 'halo-open-cavities-live',
          html: `<div style="width:320px;height:220px;background:#e2e8f0;display:flex;align-items:center;justify-content:center;">
            <button id="halo-open-btn" style="width:168px;height:40px;background:#ffffff;color:#0f172a;border:1px solid #cbd5e1;border-radius:0;font-size:16px;line-height:16px;padding:19px 10px 5px 10px;display:block;text-align:center;">HHHHHHHH</button>
          </div>`,
        },
        {
          id: 'halo-single-o-live',
          html: `<div style="width:320px;height:220px;background:#e2e8f0;display:flex;align-items:center;justify-content:center;">
            <button id="halo-single-o-btn" style="width:184px;height:40px;background:#ffffff;color:#0f172a;border:1px solid #cbd5e1;border-radius:0;font-size:14px;line-height:14px;padding:19px 8px 7px 8px;display:block;text-align:center;">LLLLLL<span style="display:inline-block;width:9px;height:11px;border:2px solid #94a3b8;background:#ffffff;vertical-align:-1px;margin:0 1px;"></span>LLLLLL</button>
          </div>`,
        },
      ],
      {
        viewport: CHIP_VP,
        mode: 'sequential',
        sharedCss: '* { box-sizing: border-box; margin: 0; padding: 0; }',
        analyzeOptions: { checkPillOptical: true, opticalV2: true },
      },
    );

    const cleanView = results.get('o80b-high')!;
    expectCleanWithExecutionProof(cleanView.analysis, {
      expectedTargets: ['#o80b-clean'],
      requireOpticalExecuted: true,
    });
    expect(cleanView.analysis.coverage?.optical.contrastPassedAtomIds).toHaveLength(1);
    const badApca = (cleanView.analysis.guidelines?.items ?? []).filter(
      (i) => i.id === 'apca-readability',
    );
    expect(badApca).toHaveLength(0);

    const lowView = results.get('o80b-low')!;
    const [lowFinding] = expectFindingContract(lowView.analysis.findings, {
      rule: 'low-contrast-text',
      subject: '#o80b-glow',
      axis: 'optical',
      severity: 'error',
      signedDelta: -3.02,
      tolerance: 0.35,
    });
    expect(lowFinding.opticalMetrics?.haloContrastRatio).toBeDefined();
    expect(lowFinding.opticalMetrics!.haloContrastRatio!).toBeGreaterThan(1.0);
    expect(lowFinding.opticalMetrics!.haloContrastRatio!).toBeLessThan(2.5);
    expect(lowView.analysis.coverage?.optical.contrastPassedAtomIds ?? []).toEqual([]);

    // Protective dark text-shadow halo elevates Halo contrast well above distant white-on-#f8fafc (< 1.1)
    expect(wcagContrastRatio([255, 255, 255], [248, 250, 252])).toBeLessThan(1.1);
    const [protFinding] = expectFindingContract(results.get('halo-protective-live')!.analysis.findings, {
      rule: 'pill-text-vertical-asymmetry',
      subject: '#halo-prot-btn',
      axis: 'optical',
      severity: 'error',
      signedDelta: 12,
      tolerance: 3.0,
    });
    expect(protFinding.opticalMetrics?.haloContrastRatio).toBeDefined();
    expect(protFinding.opticalMetrics!.haloContrastRatio!).toBeGreaterThanOrEqual(5.0);

    // Compact 15px open cavities ("HUnHUn") hit x ± 3px stems; vertical enclosure check keeps dark fg
    const [openFinding] = expectFindingContract(results.get('halo-open-cavities-live')!.analysis.findings, {
      rule: 'pill-text-vertical-asymmetry',
      subject: '#halo-open-btn',
      axis: 'optical',
      severity: 'error',
      signedDelta: 12,
      tolerance: 3.0,
    });
    expect(openFinding.opticalMetrics?.haloContrastRatio).toBeDefined();
    expect(openFinding.opticalMetrics!.haloContrastRatio!).toBeGreaterThanOrEqual(10.0);

    // Single muted 4-way enclosed counter (< 45% bins) stays below 45% useEnclosed gate
    const [singleOFinding] = expectFindingContract(results.get('halo-single-o-live')!.analysis.findings, {
      rule: 'pill-text-vertical-asymmetry',
      subject: '#halo-single-o-btn',
      axis: 'optical',
      severity: 'error',
      signedDelta: 15,
      tolerance: 3.0,
    });
    expect(singleOFinding.opticalMetrics?.haloContrastRatio).toBeDefined();
    expect(singleOFinding.opticalMetrics!.haloContrastRatio!).toBeGreaterThanOrEqual(10.0);
  });

  it('validates descenders, short numeric pills, 9999px capsule SDF, ghost buttons, soft-shadow cards, and clip exclusion live in Chromium', async () => {
    const results = await runBatchStaticCases(
      [
        {
          id: 'desc-clean',
          html: `<div style="width:320px;height:220px;background:#f1f5f9;display:flex;align-items:center;justify-content:center;">
            <button id="deploying-btn" style="width:184px;height:40px;background:#0f172a;color:#ffffff;border:0;border-radius:6px;font-size:16px;line-height:40px;">Deploying</button>
          </div>`,
        },
        {
          id: 'nodesc-drift',
          html: `<div style="width:320px;height:220px;background:#f1f5f9;display:flex;align-items:center;justify-content:center;">
            <button id="deploy-drift" style="width:184px;height:40px;background:#0f172a;color:#ffffff;border:0;border-radius:6px;font-size:16px;line-height:16px;padding:19px 14px 5px 14px;display:block;text-align:center;">DEPLOY</button>
          </div>`,
        },
        {
          id: 'numeric-pill',
          html: `<div style="width:320px;height:220px;background:#f1f5f9;display:flex;align-items:center;justify-content:center;">
            <button id="v24-pill" class="badge pill" style="display:inline-flex;align-items:center;justify-content:center;width:76px;height:28px;background:#1e293b;color:#ffffff;border:0;border-radius:9999px;font-size:13px;line-height:13px;padding:1px 10px 0 10px;">v2.4</button>
          </div>`,
        },
        {
          id: 'capsule-9999',
          html: `<div style="width:320px;height:220px;background:#ffffff;display:flex;align-items:center;justify-content:center;">
            <button id="cap-btn" style="width:140px;height:40px;background:#0f172a;color:#ffffff;border:0;border-radius:9999px;font-size:15px;line-height:40px;">Save</button>
          </div>`,
        },
        {
          id: 'ghost-low',
          html: `<div style="width:320px;height:220px;background:#ffffff;display:flex;align-items:center;justify-content:center;">
            <button id="ghost-btn" style="width:150px;height:40px;background:transparent;color:#b8c0cc;border:0;font-size:15px;line-height:15px;padding:18px 8px 4px 8px;display:block;text-align:center;">Skip now</button>
          </div>`,
        },
        {
          id: 'shadow-card',
          html: `<div style="width:320px;height:220px;background:#ffffff;position:relative;">
            <div style="position:absolute;left:0;top:178px;width:320px;height:42px;background:#0f172a;"></div>
            <article id="soft-card" style="position:absolute;left:48px;top:36px;width:224px;height:108px;background:#ffffff;border:0;border-radius:8px;box-shadow:0 2px 10px rgba(15,23,42,0.22);padding:16px;color:#0f172a;font-size:14px;">Shadow Card</article>
          </div>`,
        },
        {
          id: 'melted-card',
          html: `<div style="width:320px;height:220px;background:#ffffff;position:relative;">
            <div style="position:absolute;left:0;top:178px;width:320px;height:42px;background:#0f172a;"></div>
            <article id="melt-card" style="position:absolute;left:48px;top:36px;width:224px;height:108px;background:#ffffff;border:1px solid #fefefe;border-radius:6px;padding:16px;color:#0f172a;font-size:14px;">Melted Card</article>
          </div>`,
        },
        {
          id: 'clip-mutex',
          html: `<div style="width:320px;height:220px;background:#f1f5f9;display:flex;align-items:center;justify-content:center;">
            <button id="clip-btn" style="width:140px;height:36px;background:#0f172a;color:#ffffff;border:0;border-radius:0;font-size:16px;line-height:36px;padding:0 0 0 20px;text-align:left;overflow:hidden;white-space:nowrap;">HELO 01234567890123</button>
          </div>`,
        },
      ],
      {
        viewport: CHIP_VP,
        mode: 'sequential',
        sharedCss: '* { box-sizing: border-box; margin: 0; padding: 0; }',
        analyzeOptions: { checkPillOptical: true },
      },
    );

    expectCleanWithExecutionProof(results.get('desc-clean')!.analysis, {
      expectedTargets: ['#deploying-btn'],
      requireOpticalExecuted: true,
    });
    expectFindingContract(results.get('nodesc-drift')!.analysis.findings, {
      rule: 'pill-text-vertical-asymmetry',
      subject: '#deploy-drift',
      axis: 'optical',
      severity: 'error',
      signedDelta: 12,
      tolerance: 2.5,
    });
    expectCleanWithExecutionProof(results.get('numeric-pill')!.analysis, {
      expectedTargets: ['#v24-pill'],
      requireOpticalExecuted: true,
    });
    expectCleanWithExecutionProof(results.get('capsule-9999')!.analysis, {
      expectedTargets: ['#cap-btn'],
      requireOpticalExecuted: true,
    });
    expectFindingContract(results.get('ghost-low')!.analysis.findings, {
      rule: 'low-contrast-text',
      subject: '#ghost-btn',
      axis: 'optical',
      severity: 'error',
      signedDelta: -2.67,
      tolerance: 0.25,
    });
    expectCleanWithExecutionProof(results.get('shadow-card')!.analysis, {
      expectedTargets: ['#soft-card'],
      requireOpticalExecuted: true,
    });
    expectFindingContract(results.get('melted-card')!.analysis.findings, {
      rule: 'surface-boundary-invisible',
      subject: '#melt-card',
      axis: 'optical',
      severity: 'warn',
      signedDelta: 0.9,
      tolerance: 1.5,
    });
    expectFindingContract(results.get('clip-mutex')!.analysis.findings, {
      rule: 'content-clipped-or-overflow',
      subject: '#clip-btn',
      axis: 'optical',
      signedDelta: 1,
      tolerance: 0.6,
    });
  });

  it('cross-checks live Chromium pill asymmetry direction & magnitude against 8x8 SSAA pixel-synth', async () => {
    const bx = 80;
    const by = 90;
    const bw = 160;
    const bh = 40;
    const synth = renderControlPillPng({
      canvasWidth: 320,
      canvasHeight: 220,
      canvasBg: [241, 245, 249, 1],
      boxX: bx,
      boxY: by,
      boxWidth: bw,
      boxHeight: bh,
      radii: 20,
      fill: [15, 23, 42, 1],
      template: 'HE',
      textColor: [255, 255, 255, 1],
      textHeight: 14,
      textOffsetY: 5,
    });
    expect(synth.groundTruth.centroidOffsetY).toBeGreaterThan(4);
    const synthRes = analyzeAtomsAndOptical({
      atoms: [
        {
          id: 'SYNTH-1',
          kind: 'control',
          subKind: 'button',
          tag: 'button',
          label: 'DEPLOY',
          text: 'DEPLOY',
          selector: '#synth-btn',
          regionId: 'main',
          ancestorAtomIds: [],
          hasDistinctSurface: true,
          isPillCandidate: true,
          fontSizePx: 14,
          rect: {
            left: bx,
            top: by,
            right: bx + bw,
            bottom: by + bh,
            width: bw,
            height: bh,
            midX: bx + bw / 2,
            midY: by + bh / 2,
          },
        },
      ],
      viewport: { width: 320, height: 220 },
      platform: 'web',
      unit: 'px',
      scaleFactor: 1,
      decodedScreenshot: decodePng(synth.png),
      checkPillOptical: true,
    });
    const [synthFinding] = expectFindingContract(synthRes.findings, {
      rule: 'pill-text-vertical-asymmetry',
      subject: '#synth-btn',
      axis: 'optical',
      signedDelta: 10,
      tolerance: 2,
    });

    await withIsolatedPage({ viewport: { width: 320, height: 220 } }, async (page) => {
      await setDeterministicHtml(
        page,
        `<div style="width:320px;height:220px;background:#f1f5f9;display:flex;align-items:center;justify-content:center;">
          <button id="live-btn" style="width:160px;height:40px;background:#0f172a;color:#ffffff;border:0;border-radius:20px;font-size:16px;line-height:16px;padding:17px 14px 7px 14px;display:block;text-align:center;">DEPLOY</button>
        </div>`,
        { extraCss: '* { box-sizing: border-box; margin: 0; padding: 0; }' },
      );
      const liveView = await analyzeOpenPage(page, CHIP_VP, { checkPillOptical: true });
      const [liveFinding] = expectFindingContract(liveView.analysis.findings, {
        rule: 'pill-text-vertical-asymmetry',
        subject: '#live-btn',
        axis: 'optical',
        signedDelta: 10,
        tolerance: 2.5,
      });
      expect(Math.sign(liveFinding.deltaPx)).toBe(Math.sign(synthFinding.deltaPx));
    });

    expect(getWorkerBrowserLaunchCount()).toBe(1);
  });
});
