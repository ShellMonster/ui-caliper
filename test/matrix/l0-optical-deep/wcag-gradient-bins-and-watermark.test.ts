import { describe, expect, it } from 'vitest';
import {
  LARGE_TEXT_CONTRAST,
  NORMAL_TEXT_CONTRAST,
  reportedContrastRatio,
  resolveBinnedContrastOutcome,
} from '../../../src/core/optical/contrast-wcag.js';
import {
  expectCleanWithExecutionProof,
  expectFindingContract,
} from '../../kit/contracts/index.js';
import {
  renderControlPillPng,
  renderSynthScene,
  wcagContrastRatio,
} from '../../kit/pixel-synth/index.js';
import { makeOpticalControlAtom, rectOf, runOpticalPipeline, synthToPixelImage } from './_helpers.js';

describe('L0 optical-deep: unrounded WCAG thresholds, 2/3 bin consensus & watermark resilience', () => {
  it('enforces unrounded 4.5:1 knife-edge (4.494 fails as "4.49:1" without pass proof vs 4.503 passes with proof)', () => {
    const failFg = [121, 118, 120] as const;
    const passFg = [120, 118, 118] as const;
    const whiteBg = [255, 255, 255] as const;
    const failRatio = wcagContrastRatio(failFg, whiteBg);
    const passRatio = wcagContrastRatio(passFg, whiteBg);
    expect(failRatio).toBeGreaterThan(4.49);
    expect(failRatio).toBeLessThan(4.5);
    expect(passRatio).toBeGreaterThan(4.5);
    expect(passRatio).toBeLessThan(4.52);
    expect(reportedContrastRatio(failRatio)).toBe(4.49);
    expect(reportedContrastRatio(passRatio)).toBe(4.51);

    // Fail side: MUST emit low-contrast-text, format as 4.49:1 (never 4.50:1), and NOT record pass ID
    const failOut = renderControlPillPng({
      canvasWidth: 240,
      canvasHeight: 200,
      canvasBg: [226, 232, 240, 1],
      boxX: 50,
      boxY: 80,
      boxWidth: 140,
      boxHeight: 40,
      radii: 6,
      fill: [255, 255, 255, 1],
      stroke: { color: [203, 213, 225, 1], width: 1 },
      template: 'HE',
      textColor: [failFg[0], failFg[1], failFg[2], 1],
      textWidth: 76,
      textHeight: 20,
      ssaaFactor: 8,
    });
    const failAtom = makeOpticalControlAtom('wcag-4494', rectOf(50, 80, 140, 40), {
      text: 'SUBMIT',
      fontSizePx: 14,
      fontWeight: 400,
    });
    const failRes = runOpticalPipeline({
      atoms: [failAtom],
      image: synthToPixelImage(failOut),
      viewport: { width: 240, height: 200 },
    });
    const [failFinding] = expectFindingContract(failRes.findings, {
      rule: 'low-contrast-text',
      subject: 'wcag-4494',
      axis: 'optical',
      severity: 'warn',
      signedDelta: -0.01,
      tolerance: 0.02,
    });
    expect(failFinding.opticalMetrics?.contrastRatio).toBe(4.49);
    expect(failFinding.message).toContain('4.49:1');
    expect(failFinding.message).not.toContain('4.50:1');
    expect(failRes.coverage?.optical.contrastPassedAtomIds ?? []).toEqual([]);

    // Pass side: 0 FP + recorded in contrastPassedAtomIds
    const passOut = renderControlPillPng({
      canvasWidth: 240,
      canvasHeight: 200,
      canvasBg: [226, 232, 240, 1],
      boxX: 50,
      boxY: 80,
      boxWidth: 140,
      boxHeight: 40,
      radii: 6,
      fill: [255, 255, 255, 1],
      stroke: { color: [203, 213, 225, 1], width: 1 },
      template: 'HE',
      textColor: [passFg[0], passFg[1], passFg[2], 1],
      textWidth: 76,
      textHeight: 20,
      ssaaFactor: 8,
    });
    const passAtom = makeOpticalControlAtom('wcag-4503', rectOf(50, 80, 140, 40), {
      text: 'SUBMIT',
      fontSizePx: 14,
      fontWeight: 400,
    });
    const passRes = runOpticalPipeline({
      atoms: [passAtom],
      image: synthToPixelImage(passOut),
      viewport: { width: 240, height: 200 },
    });
    expectCleanWithExecutionProof(
      { analysis: passRes, atoms: [passAtom] },
      { expectedTargets: ['wcag-4503'], requireOpticalExecuted: true },
    );
    expect(passRes.coverage?.optical.contrastPassedAtomIds).toEqual(['wcag-4503']);
  });

  it('enforces large-text 3.0:1 knife-edge across Web (24px@400, 18.67px@700) and Native (18pt@400, 14pt@700) plus disabled exemption', () => {
    const failLargeFg = [149, 149, 149] as const;
    const passLargeFg = [148, 148, 148] as const;
    const failRatio = wcagContrastRatio(failLargeFg, [255, 255, 255]);
    const passRatio = wcagContrastRatio(passLargeFg, [255, 255, 255]);
    expect(failRatio).toBeGreaterThan(2.99);
    expect(failRatio).toBeLessThan(3.0);
    expect(passRatio).toBeGreaterThan(3.0);
    expect(passRatio).toBeLessThan(3.05);
    expect(reportedContrastRatio(failRatio)).toBe(2.99);

    const failImg = synthToPixelImage(
      renderControlPillPng({
        canvasWidth: 240,
        canvasHeight: 200,
        canvasBg: [226, 232, 240, 1],
        boxX: 44,
        boxY: 76,
        boxWidth: 152,
        boxHeight: 48,
        radii: 6,
        fill: [255, 255, 255, 1],
        stroke: { color: [203, 213, 225, 1], width: 1 },
        template: 'HE',
        textColor: [failLargeFg[0], failLargeFg[1], failLargeFg[2], 1],
        textWidth: 84,
        textHeight: 20,
        ssaaFactor: 4,
      }),
    );
    const passImg = synthToPixelImage(
      renderControlPillPng({
        canvasWidth: 240,
        canvasHeight: 200,
        canvasBg: [226, 232, 240, 1],
        boxX: 44,
        boxY: 76,
        boxWidth: 152,
        boxHeight: 48,
        radii: 6,
        fill: [255, 255, 255, 1],
        stroke: { color: [203, 213, 225, 1], width: 1 },
        template: 'HE',
        textColor: [passLargeFg[0], passLargeFg[1], passLargeFg[2], 1],
        textWidth: 84,
        textHeight: 20,
        ssaaFactor: 4,
      }),
    );

    const largeMatrix = [
      { id: 'web-24-400', platform: 'web' as const, unit: 'px' as const, fontSizePx: 24, fontWeight: 400 },
      { id: 'web-1867-700', platform: 'web' as const, unit: 'px' as const, fontSizePx: (14 * 96) / 72, fontWeight: 700 },
      { id: 'ios-18-400', platform: 'ios' as const, unit: 'pt' as const, fontSizePx: 18, fontWeight: 400 },
      { id: 'and-14-700', platform: 'android' as const, unit: 'dp' as const, fontSizePx: 14, fontWeight: 700 },
    ] as const;

    for (const c of largeMatrix) {
      const failAtom = makeOpticalControlAtom(`${c.id}-fail`, rectOf(44, 76, 152, 48), {
        text: 'TITLE',
        fontSizePx: c.fontSizePx,
        fontWeight: c.fontWeight,
      });
      const failRes = runOpticalPipeline({
        atoms: [failAtom],
        image: failImg,
        viewport: { width: 240, height: 200 },
        platform: c.platform,
        unit: c.unit,
      });
      const [f] = expectFindingContract(failRes.findings, {
        rule: 'low-contrast-text',
        subject: `${c.id}-fail`,
        axis: 'optical',
        severity: 'error',
        signedDelta: -0.01,
        tolerance: 0.02,
      });
      expect(f.opticalMetrics?.contrastRatio).toBe(2.99);
      expect(f.message).not.toContain('3.00:1');

      const passAtom = makeOpticalControlAtom(`${c.id}-pass`, rectOf(44, 76, 152, 48), {
        text: 'TITLE',
        fontSizePx: c.fontSizePx,
        fontWeight: c.fontWeight,
      });
      const passRes = runOpticalPipeline({
        atoms: [passAtom],
        image: passImg,
        viewport: { width: 240, height: 200 },
        platform: c.platform,
        unit: c.unit,
      });
      expectCleanWithExecutionProof(
        { analysis: passRes, atoms: [passAtom] },
        { expectedTargets: [`${c.id}-pass`], requireOpticalExecuted: true },
      );
      expect(passRes.coverage?.optical.contrastPassedAtomIds).toEqual([`${c.id}-pass`]);
    }

    // Just below large-text size (Web 23.5px@400) STILL requires 4.5:1 -> 3.03:1 MUST fail!
    const notLargeAtom = makeOpticalControlAtom('web-235-400', rectOf(44, 76, 152, 48), {
      text: 'BODY',
      fontSizePx: 23.5,
      fontWeight: 400,
    });
    const notLargeRes = runOpticalPipeline({
      atoms: [notLargeAtom],
      image: passImg,
      viewport: { width: 240, height: 200 },
    });
    expectFindingContract(notLargeRes.findings, {
      rule: 'low-contrast-text',
      subject: 'web-235-400',
      axis: 'optical',
      severity: 'warn',
      signedDelta: -1.47,
      tolerance: 0.1,
    });

    // Disabled control (`isDisabled: true`) MUST be exempt from low-contrast-text
    const disabledAtom = makeOpticalControlAtom('disabled-ctl', rectOf(44, 76, 152, 48), {
      text: 'DISABLED',
      isDisabled: true,
      fontSizePx: 14,
      fontWeight: 400,
    });
    const disabledRes = runOpticalPipeline({
      atoms: [disabledAtom],
      image: failImg,
      viewport: { width: 240, height: 200 },
    });
    expectCleanWithExecutionProof(
      { analysis: disabledRes, atoms: [disabledAtom] },
      { expectedTargets: ['disabled-ctl'], requireOpticalExecuted: true },
    );
    expect(disabledRes.coverage?.optical.contrastPassedAtomIds ?? []).toEqual([]);
  });

  it('locks 2/3 foreground bin consensus: <2/3 high-contrast refuses pass proof without FP; <2/3 all-low reports highest peak', () => {
    const bg = [255, 255, 255] as const;

    // 1. Unit contract on resolveBinnedContrastOutcome:
    //    5/9 bins at [15, 23, 42] (~17.8:1) + 4/9 bins at [170, 175, 185] (~1.9:1, dist > 32)
    //    Support = 5/9 < 2/3, bestRatio >= 4.5 => MUST return undefined (no FP AND no pass proof!)
    const splitHighPeaks = [
      ...Array.from({ length: 5 }, () => ({ rgb: [15, 23, 42] as const })),
      ...Array.from({ length: 4 }, () => ({ rgb: [170, 175, 185] as const })),
    ];
    expect(resolveBinnedContrastOutcome(splitHighPeaks, bg, NORMAL_TEXT_CONTRAST)).toBeUndefined();

    // 6/9 bins (= 2/3 exact knife-edge) at [15, 23, 42] => MUST pass using real sampled pixel!
    const consensusPeaks = [
      ...Array.from({ length: 6 }, () => ({ rgb: [15, 23, 42] as const })),
      ...Array.from({ length: 3 }, () => ({ rgb: [170, 175, 185] as const })),
    ];
    const consensusOut = resolveBinnedContrastOutcome(consensusPeaks, bg, NORMAL_TEXT_CONTRAST);
    expect(consensusOut).toBeDefined();
    expect(consensusOut!.fgRgb).toEqual([15, 23, 42]);
    expect(consensusOut!.ratio).toBeGreaterThan(15);

    // 5/9 bins at [155, 155, 155] (~2.7:1) + 4/9 bins at [200, 140, 140] (~2.3:1):
    // Support < 2/3 AND ALL peaks < 4.5 => MUST report the highest failing peak!
    const splitLowPeaks = [
      ...Array.from({ length: 5 }, () => ({ rgb: [155, 155, 155] as const })),
      ...Array.from({ length: 4 }, () => ({ rgb: [200, 140, 140] as const })),
    ];
    const splitLowOut = resolveBinnedContrastOutcome(splitLowPeaks, bg, NORMAL_TEXT_CONTRAST);
    expect(splitLowOut).toBeDefined();
    expect(splitLowOut!.fgRgb).toEqual([155, 155, 155]);
    expect(splitLowOut!.ratio).toBeCloseTo(wcagContrastRatio([155, 155, 155], bg), 4);
    expect(splitLowOut!.ratio).toBeLessThan(LARGE_TEXT_CONTRAST);

    // 2. End-to-end pipeline verification: two-tone text inside a single button where half bins
    //    are dark blue [15, 23, 42] (>17:1) and half are vivid red [220, 40, 40] (dist > 32)
    //    => neither falsifies contrastPassedAtomIds nor emits spurious low-contrast-text!
    const splitBtnScene = renderSynthScene({
      width: 240,
      height: 200,
      ssaaFactor: 4,
      background: [226, 232, 240, 1],
      boxes: [
        {
          id: 'split-box',
          x: 40,
          y: 82,
          width: 160,
          height: 36,
          radii: 6,
          fill: [255, 255, 255, 1],
          stroke: { color: [148, 163, 184, 1], width: 1 },
        },
      ],
      glyphs: [
        { id: 'left-half', template: 'HE', x: 56, y: 92, width: 60, height: 16, color: [15, 23, 42, 1], containerBoxId: 'split-box' },
        { id: 'right-half', template: 'HE', x: 124, y: 92, width: 60, height: 16, color: [220, 38, 38, 1], containerBoxId: 'split-box' },
      ],
    });
    const splitAtom = makeOpticalControlAtom('split-consensus-btn', rectOf(40, 82, 160, 36), {
      text: 'HEAT SALE',
    });
    const splitRes = runOpticalPipeline({
      atoms: [splitAtom],
      image: synthToPixelImage(splitBtnScene),
      viewport: { width: 240, height: 200 },
    });
    expectCleanWithExecutionProof(
      { analysis: splitRes, atoms: [splitAtom] },
      { expectedTargets: ['split-consensus-btn'], requireOpticalExecuted: true },
    );
    expect(splitRes.coverage?.optical.contrastPassedAtomIds ?? []).toEqual([]);

    // Same split-bin layout where BOTH halves fail 4.5:1 (3.4:1 and 2.5:1) -> MUST emit #033!
    const splitLowScene = renderSynthScene({
      width: 240,
      height: 200,
      ssaaFactor: 4,
      background: [226, 232, 240, 1],
      boxes: [
        {
          id: 'split-low-box',
          x: 40,
          y: 82,
          width: 160,
          height: 36,
          radii: 6,
          fill: [255, 255, 255, 1],
          stroke: { color: [148, 163, 184, 1], width: 1 },
        },
      ],
      glyphs: [
        { id: 'left-low', template: 'HE', x: 56, y: 92, width: 60, height: 16, color: [140, 140, 140, 1], containerBoxId: 'split-low-box' },
        { id: 'right-low', template: 'HE', x: 124, y: 92, width: 60, height: 16, color: [195, 130, 130, 1], containerBoxId: 'split-low-box' },
      ],
    });
    const splitLowAtom = makeOpticalControlAtom('split-low-btn', rectOf(40, 82, 160, 36), {
      text: 'HEAT SALE',
    });
    const splitLowRes = runOpticalPipeline({
      atoms: [splitLowAtom],
      image: synthToPixelImage(splitLowScene),
      viewport: { width: 240, height: 200 },
    });
    expectFindingContract(splitLowRes.findings, {
      rule: 'low-contrast-text',
      subject: 'split-low-btn',
      axis: 'optical',
      severity: 'warn',
      signedDelta: -1.1,
      tolerance: 0.4,
    });
  });

  it('resists 7% diagonal watermark stripes: 0 FP on normal button and 100% detection on 3.2:1 low-contrast button', () => {
    const watermark = {
      angleDeg: 35,
      periodPx: 14,
      stripeWidthPx: 2,
      color: [15, 23, 42, 0.07] as const,
    };

    // High-contrast button with 7% watermark -> 0 FP + contrast pass proof
    const normalWm = renderControlPillPng({
      canvasWidth: 240,
      canvasHeight: 200,
      canvasBg: [226, 232, 240, 1],
      boxX: 50,
      boxY: 82,
      boxWidth: 140,
      boxHeight: 36,
      radii: 8,
      fill: [255, 255, 255, 1],
      stroke: { color: [148, 163, 184, 1], width: 1 },
      template: 'HE',
      textColor: [15, 23, 42, 1],
      textWidth: 76,
      textHeight: 16,
      watermark,
      ssaaFactor: 4,
    });
    const normalAtom = makeOpticalControlAtom('wm-normal-btn', rectOf(50, 82, 140, 36), {
      text: 'CONFIRM',
    });
    const normalRes = runOpticalPipeline({
      atoms: [normalAtom],
      image: synthToPixelImage(normalWm),
      viewport: { width: 240, height: 200 },
    });
    expectCleanWithExecutionProof(
      { analysis: normalRes, atoms: [normalAtom] },
      { expectedTargets: ['wm-normal-btn'], requireOpticalExecuted: true },
    );
    expect(normalRes.coverage?.optical.contrastPassedAtomIds).toEqual(['wm-normal-btn']);

    // 3.2:1 low-contrast button ([144, 144, 144] on [255, 255, 255] => 3.20:1) with 7% watermark -> MUST still detect!
    const lowFg = [144, 144, 144] as const;
    const rawRatio = wcagContrastRatio(lowFg, [255, 255, 255]);
    expect(rawRatio).toBeGreaterThan(3.15);
    expect(rawRatio).toBeLessThan(3.25);

    const lowWm = renderControlPillPng({
      canvasWidth: 240,
      canvasHeight: 200,
      canvasBg: [226, 232, 240, 1],
      boxX: 50,
      boxY: 82,
      boxWidth: 140,
      boxHeight: 36,
      radii: 8,
      fill: [255, 255, 255, 1],
      stroke: { color: [148, 163, 184, 1], width: 1 },
      template: 'HE',
      textColor: [lowFg[0], lowFg[1], lowFg[2], 1],
      textWidth: 76,
      textHeight: 16,
      watermark,
      ssaaFactor: 4,
    });
    const lowAtom = makeOpticalControlAtom('wm-low-btn', rectOf(50, 82, 140, 36), {
      text: 'CONFIRM',
    });
    const lowRes = runOpticalPipeline({
      atoms: [lowAtom],
      image: synthToPixelImage(lowWm),
      viewport: { width: 240, height: 200 },
    });
    expectFindingContract(lowRes.findings, {
      rule: 'low-contrast-text',
      subject: 'wm-low-btn',
      axis: 'optical',
      severity: 'warn',
      signedDelta: -1.3,
      tolerance: 0.3,
    });
  });

  it('verifies thin-stroke small CJK AA pass exemption on uniform solid fill vs rejection on gradient fill', () => {
    // Low-pixel-contrast AA simulation: CSS textColorRgb is dark [15, 23, 42] (>17:1),
    // rendered thin stroke blends to [135, 140, 150] (~3.4:1) collinear with [15,23,42]->[255,255,255].
    const solidCjk = renderControlPillPng({
      canvasWidth: 240,
      canvasHeight: 200,
      canvasBg: [226, 232, 240, 1],
      boxX: 50,
      boxY: 82,
      boxWidth: 140,
      boxHeight: 36,
      radii: 6,
      fill: [255, 255, 255, 1],
      stroke: { color: [148, 163, 184, 1], width: 1 },
      template: 'cjk-sparse',
      textColor: [135, 140, 150, 1],
      textWidth: 72,
      textHeight: 14,
      ssaaFactor: 4,
    });
    const solidAtom = makeOpticalControlAtom('cjk-thin-solid', rectOf(50, 82, 140, 36), {
      text: '一二',
      fontSizePx: 12,
      fontWeight: 400,
      textColorRgb: [15, 23, 42],
    });
    const solidRes = runOpticalPipeline({
      atoms: [solidAtom],
      image: synthToPixelImage(solidCjk),
      viewport: { width: 240, height: 200 },
    });
    expectCleanWithExecutionProof(
      { analysis: solidRes, atoms: [solidAtom] },
      { expectedTargets: ['cjk-thin-solid'], requireOpticalExecuted: true },
    );

    // Same atom on a non-uniform gradient fill MUST NOT receive the solid-bg CJK AA bypass!
    const gradCjk = renderControlPillPng({
      canvasWidth: 240,
      canvasHeight: 200,
      canvasBg: [226, 232, 240, 1],
      boxX: 50,
      boxY: 82,
      boxWidth: 140,
      boxHeight: 36,
      radii: 6,
      gradient: { angleDeg: 0, from: [255, 255, 255, 1], to: [200, 210, 224, 1] },
      stroke: { color: [148, 163, 184, 1], width: 1 },
      template: 'cjk-sparse',
      textColor: [145, 150, 160, 1],
      textWidth: 72,
      textHeight: 14,
      ssaaFactor: 4,
    });
    const gradAtom = makeOpticalControlAtom('cjk-thin-grad', rectOf(50, 82, 140, 36), {
      text: '一二',
      fontSizePx: 12,
      fontWeight: 400,
      textColorRgb: [15, 23, 42],
    });
    const gradRes = runOpticalPipeline({
      atoms: [gradAtom],
      image: synthToPixelImage(gradCjk),
      viewport: { width: 240, height: 200 },
    });
    expectFindingContract(gradRes.findings, {
      rule: 'low-contrast-text',
      subject: 'cjk-thin-grad',
      axis: 'optical',
      signedDelta: -1.8,
      tolerance: 0.9,
    });
  });
});
