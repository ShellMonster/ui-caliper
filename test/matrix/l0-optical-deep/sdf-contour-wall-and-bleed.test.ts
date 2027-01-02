import { describe, expect, it } from 'vitest';
import {
  expectCleanWithExecutionProof,
  expectFindingContract,
} from '../../kit/contracts/index.js';
import {
  renderControlPillPng,
  renderSynthScene,
  type CornerRadii,
  type RgbaColor,
} from '../../kit/pixel-synth/index.js';
import { makeOpticalControlAtom, rectOf, runOpticalPipeline, synthToPixelImage } from './_helpers.js';

describe('L0 optical-deep: SDF contour clipping, wall detection, specular lips & clip mutex', () => {
  it('excludes exposed corners on full capsules and asymmetric segmented controls across 3 high-contrast backdrops', () => {
    const backdrops: ReadonlyArray<{
      readonly name: string;
      readonly canvasBg: RgbaColor;
      readonly fill: RgbaColor;
      readonly textColor: RgbaColor;
      readonly stroke?: { readonly color: RgbaColor; readonly width: number };
      readonly subKind: 'button' | 'field';
    }> = [
      {
        name: 'white-pill-on-black',
        canvasBg: [10, 12, 18, 1],
        fill: [255, 255, 255, 1],
        textColor: [15, 23, 42, 1],
        subKind: 'button',
      },
      {
        name: 'black-pill-on-white',
        canvasBg: [255, 255, 255, 1],
        fill: [15, 23, 42, 1],
        textColor: [255, 255, 255, 1],
        subKind: 'button',
      },
      {
        name: 'bordered-white-field-on-gray',
        canvasBg: [226, 232, 240, 1],
        fill: [255, 255, 255, 1],
        textColor: [15, 23, 42, 1],
        stroke: { color: [148, 163, 184, 1], width: 1 },
        subKind: 'field',
      },
    ];

    const shapes: ReadonlyArray<{
      readonly tag: string;
      readonly radii: number | CornerRadii;
      readonly borderRadiusPx: number;
    }> = [
      { tag: 'full-capsule', radii: 18, borderRadiusPx: 18 },
      { tag: 'asym-seg-left', radii: { tl: 18, bl: 18, tr: 0, br: 0 }, borderRadiusPx: 18 },
    ];

    for (const bg of backdrops) {
      for (const shape of shapes) {
        const out = renderControlPillPng({
          canvasWidth: 240,
          canvasHeight: 200,
          canvasBg: bg.canvasBg,
          boxX: 56,
          boxY: 82,
          boxWidth: 128,
          boxHeight: 36,
          radii: shape.radii,
          fill: bg.fill,
          stroke: bg.stroke,
          template: 'HE',
          textColor: bg.textColor,
          textWidth: 68,
          textHeight: 16,
          ssaaFactor: 4,
        });
        const id = `${bg.name}-${shape.tag}`;
        const atom = makeOpticalControlAtom(id, rectOf(56, 82, 128, 36), {
          subKind: bg.subKind,
          text: 'HELO',
          borderRadiusPx: shape.borderRadiusPx,
        });
        const res = runOpticalPipeline({
          atoms: [atom],
          image: synthToPixelImage(out),
          viewport: { width: 240, height: 200 },
          scaleFactor: 1,
        });
        expectCleanWithExecutionProof(
          { analysis: res, atoms: [atom] },
          {
            expectedTargets: [id],
            requireOpticalExecuted: true,
            minOpticalEvaluated: 1,
          },
        );
        expect(res.coverage?.optical.contrastPassedAtomIds).toEqual([id]);
      }
    }
  });

  it('strips 1px decorative top specular lip cleanly at 1x/2x/3x DPR while flagging true 1px top/bottom glyph clipping', () => {
    for (const dpr of [1, 2, 3] as const) {
      const vw = 240;
      const vh = 200;
      const lipScene = renderControlPillPng({
        canvasWidth: vw * dpr,
        canvasHeight: vh * dpr,
        canvasBg: [241, 245, 249, 1],
        boxX: 56 * dpr,
        boxY: 82 * dpr,
        boxWidth: 128 * dpr,
        boxHeight: 36 * dpr,
        radii: 10 * dpr,
        fill: [30, 41, 59, 1],
        specularLip: {
          heightPx: 1 * dpr,
          side: 'top',
          color: [255, 255, 255, 0.32],
        },
        template: 'HE',
        textColor: [255, 255, 255, 1],
        textWidth: 68 * dpr,
        textHeight: 16 * dpr,
        ssaaFactor: dpr === 3 ? 2 : 4,
      });
      const lipAtom = makeOpticalControlAtom(`lip-${dpr}x`, rectOf(56, 82, 128, 36), {
        text: 'SAVE',
        borderRadiusPx: 10,
      });
      const lipRes = runOpticalPipeline({
        atoms: [lipAtom],
        image: synthToPixelImage(lipScene),
        viewport: { width: vw, height: vh },
        scaleFactor: dpr,
      });
      expectCleanWithExecutionProof(
        { analysis: lipRes, atoms: [lipAtom] },
        { expectedTargets: [`lip-${dpr}x`], requireOpticalExecuted: true },
      );

      // True top-wall glyph clipping (topGap <= 1px, bottomGap >= 5px, inkHeight >= 0.35 * pillH)
      const clipTopScene = renderControlPillPng({
        canvasWidth: vw * dpr,
        canvasHeight: vh * dpr,
        canvasBg: [241, 245, 249, 1],
        boxX: 56 * dpr,
        boxY: 82 * dpr,
        boxWidth: 128 * dpr,
        boxHeight: 36 * dpr,
        radii: 4 * dpr,
        fill: [30, 41, 59, 1],
        template: 'HE',
        textColor: [255, 255, 255, 1],
        textWidth: 68 * dpr,
        textHeight: 18 * dpr,
        textOffsetY: -9.5 * dpr,
        ssaaFactor: dpr === 3 ? 2 : 4,
      });
      const clipAtom = makeOpticalControlAtom(`clip-top-${dpr}x`, rectOf(56, 82, 128, 36), {
        text: 'SAVE',
        borderRadiusPx: 4,
      });
      const clipRes = runOpticalPipeline({
        atoms: [clipAtom],
        image: synthToPixelImage(clipTopScene),
        viewport: { width: vw, height: vh },
        scaleFactor: dpr,
      });
      expectFindingContract(
        clipRes.findings,
        {
          rule: 'content-clipped-or-overflow',
          subject: `clip-top-${dpr}x`,
          axis: 'optical',
          signedDelta: 0.6,
          tolerance: 0.7,
        },
        { allowExtra: true },
      );
      expect(
        clipRes.findings.filter((f) => f.rule === 'content-clipped-or-overflow'),
      ).toHaveLength(1);
    }
  });

  it('mutually excludes pill-text-horizontal-asymmetry when horizontal pixel clipping triggers content-clipped-or-overflow', () => {
    // Right-wall clip: leftGap >= 5, rightGap <= 1.2, inkW >= 0.4 * pillW
    const rightClip = renderControlPillPng({
      canvasWidth: 240,
      canvasHeight: 200,
      canvasBg: [241, 245, 249, 1],
      boxX: 50,
      boxY: 82,
      boxWidth: 140,
      boxHeight: 36,
      radii: 0,
      fill: [15, 23, 42, 1],
      template: 'HE',
      textColor: [255, 255, 255, 1],
      textWidth: 96,
      textHeight: 16,
      textOffsetX: 25,
      ssaaFactor: 4,
    });
    const rightAtom = makeOpticalControlAtom('clip-right-mutex', rectOf(50, 82, 140, 36), {
      text: 'DEPLOY NOW',
    });
    const rightRes = runOpticalPipeline({
      atoms: [rightAtom],
      image: synthToPixelImage(rightClip),
      viewport: { width: 240, height: 200 },
      scaleFactor: 1,
    });
    expectFindingContract(rightRes.findings, {
      rule: 'content-clipped-or-overflow',
      subject: 'clip-right-mutex',
      axis: 'optical',
      signedDelta: 0.6,
      tolerance: 0.7,
    });
    expect(
      rightRes.findings.some((f) => f.rule === 'pill-text-horizontal-asymmetry'),
    ).toBe(false);

    // Left-wall clip: leftGap <= 1.2, rightGap >= 5 (pillLeftPx stays dark bg so borderLeftPx = 0)
    const leftClip = renderControlPillPng({
      canvasWidth: 240,
      canvasHeight: 200,
      canvasBg: [241, 245, 249, 1],
      boxX: 50,
      boxY: 82,
      boxWidth: 140,
      boxHeight: 36,
      radii: 0,
      fill: [15, 23, 42, 1],
      template: 'HE',
      textColor: [255, 255, 255, 1],
      textWidth: 96,
      textHeight: 16,
      textOffsetX: -24.5,
      ssaaFactor: 4,
    });
    const leftAtom = makeOpticalControlAtom('clip-left-mutex', rectOf(50, 82, 140, 36), {
      text: 'DEPLOY NOW',
    });
    const leftRes = runOpticalPipeline({
      atoms: [leftAtom],
      image: synthToPixelImage(leftClip),
      viewport: { width: 240, height: 200 },
      scaleFactor: 1,
    });
    expectFindingContract(leftRes.findings, {
      rule: 'content-clipped-or-overflow',
      subject: 'clip-left-mutex',
      axis: 'optical',
      signedDelta: 0.6,
      tolerance: 0.7,
    });
    expect(
      leftRes.findings.some((f) => f.rule === 'pill-text-horizontal-asymmetry'),
    ).toBe(false);

    // Bottom-wall clip on input field suppresses field-text-optical-drift
    const botClipField = renderControlPillPng({
      canvasWidth: 240,
      canvasHeight: 200,
      canvasBg: [148, 163, 184, 1],
      boxX: 50,
      boxY: 82,
      boxWidth: 140,
      boxHeight: 36,
      radii: 0,
      fill: [255, 255, 255, 1],
      template: 'HE',
      textColor: [15, 23, 42, 1],
      textWidth: 72,
      textHeight: 18,
      textOffsetY: 9.5,
      ssaaFactor: 4,
    });
    const fieldAtom = makeOpticalControlAtom('clip-bot-field', rectOf(50, 82, 140, 36), {
      subKind: 'field',
      text: 'VALUE',
    });
    const fieldRes = runOpticalPipeline({
      atoms: [fieldAtom],
      image: synthToPixelImage(botClipField),
      viewport: { width: 240, height: 200 },
      scaleFactor: 1,
    });
    expectFindingContract(fieldRes.findings, {
      rule: 'content-clipped-or-overflow',
      subject: 'clip-bot-field',
      axis: 'optical',
      signedDelta: 0.6,
      tolerance: 0.7,
    });
    expect(fieldRes.findings.some((f) => f.rule === 'field-text-optical-drift')).toBe(false);
  });

  it('skips wall centering for viewport-clipped, rotated orientedQuad, and ghost buttons while retaining ghost contrast & icon-text alignment', () => {
    // 1. Viewport-clipped half-pill (right edge extends past viewport width 240)
    const clippedPill = renderControlPillPng({
      canvasWidth: 240,
      canvasHeight: 200,
      canvasBg: [241, 245, 249, 1],
      boxX: 190,
      boxY: 82,
      boxWidth: 100,
      boxHeight: 36,
      radii: 18,
      fill: [15, 23, 42, 1],
      template: 'HE',
      textColor: [255, 255, 255, 1],
      textWidth: 50,
      textHeight: 16,
      textOffsetY: 6,
      ssaaFactor: 4,
    });
    const vpAtom = makeOpticalControlAtom('vp-half-pill', rectOf(190, 82, 100, 36), {
      text: 'HALF',
      visibleRect: rectOf(190, 82, 50, 36),
    });
    const vpRes = runOpticalPipeline({
      atoms: [vpAtom],
      image: synthToPixelImage(clippedPill),
      viewport: { width: 240, height: 200 },
      scaleFactor: 1,
    });
    expect(vpRes.findings.filter((f) => f.axis === 'optical')).toEqual([]);
    expect(vpRes.coverage?.optical.evaluated).toBe(0);

    // 2. Rotated badge (`orientedQuad` set) is skipped completely by pixel optical analyzer
    const rotScene = renderControlPillPng({
      canvasWidth: 240,
      canvasHeight: 200,
      canvasBg: [241, 245, 249, 1],
      boxX: 60,
      boxY: 82,
      boxWidth: 120,
      boxHeight: 36,
      radii: 8,
      fill: [15, 23, 42, 1],
      template: 'HE',
      textColor: [255, 255, 255, 1],
      textWidth: 60,
      textHeight: 16,
      textOffsetY: 7,
      ssaaFactor: 4,
    });
    const rotAtom = makeOpticalControlAtom('rotated-badge', rectOf(60, 82, 120, 36), {
      text: 'NEW',
      orientedQuad: [60, 82, 180, 90, 176, 126, 56, 118],
    });
    const rotRes = runOpticalPipeline({
      atoms: [rotAtom],
      image: synthToPixelImage(rotScene),
      viewport: { width: 240, height: 200 },
      scaleFactor: 1,
    });
    expect(rotRes.findings.filter((f) => f.axis === 'optical')).toEqual([]);
    expect(rotRes.coverage?.optical.evaluated).toBe(0);

    // 3. Ghost button (`hasDistinctSurface: false`): skips box-wall vertical/horizontal centering,
    //    yet STILL evaluates `low-contrast-text` AND `icon-text-misalign`!
    const ghostScene = renderSynthScene({
      width: 240,
      height: 200,
      ssaaFactor: 4,
      background: [255, 255, 255, 1],
      glyphs: [
        // Leading square icon shifted UP (y=86..102, midY=94)
        {
          id: 'ghost-icon',
          template: 'play-triangle',
          x: 56,
          y: 86,
          width: 16,
          height: 16,
          color: [175, 182, 192, 1],
        },
        // Text shifted DOWN (y=96..112, midY=104 -> +10px vs icon, and off-center inside box y=80..120)
        {
          id: 'ghost-text',
          template: 'HE',
          x: 84,
          y: 96,
          width: 84,
          height: 16,
          color: [175, 182, 192, 1],
        },
      ],
    });
    const ghostAtom = makeOpticalControlAtom('ghost-icon-low', rectOf(48, 80, 144, 40), {
      text: 'SAVE',
      hasDistinctSurface: false,
      hasLeadingIcon: true,
    });
    const ghostRes = runOpticalPipeline({
      atoms: [ghostAtom],
      image: synthToPixelImage(ghostScene),
      viewport: { width: 240, height: 200 },
      scaleFactor: 1,
    });
    expectFindingContract(ghostRes.findings, [
      {
        rule: 'low-contrast-text',
        subject: 'ghost-icon-low',
        axis: 'optical',
        severity: 'error',
        signedDelta: -2.6,
        tolerance: 0.4,
      },
      {
        rule: 'icon-text-misalign',
        subject: 'ghost-icon-low',
        axis: 'optical',
        severity: 'error',
        signedDelta: 9.5,
        tolerance: 2.0,
      },
    ]);
    expect(
      ghostRes.findings.some(
        (f) =>
          f.rule === 'pill-text-vertical-asymmetry' ||
          f.rule === 'pill-text-horizontal-asymmetry' ||
          f.rule === 'content-clipped-or-overflow',
      ),
    ).toBe(false);
  });

  it('deducts decorative bottomIndicatorPx >= 3 and strips vertical inner bevel rims without false drift', () => {
    // Active tab with 4px bottom accent bar inside y=80..120 -> visual content box is y=80..116 (midY=98)
    const tabScene = renderSynthScene({
      width: 240,
      height: 200,
      ssaaFactor: 4,
      background: [241, 245, 249, 1],
      boxes: [
        {
          id: 'tab-box',
          x: 56,
          y: 80,
          width: 128,
          height: 40,
          fill: [255, 255, 255, 1],
          specularLip: { heightPx: 1, side: 'left', color: [203, 213, 225, 0.8] },
        },
        {
          id: 'tab-indicator',
          x: 56,
          y: 116,
          width: 128,
          height: 4,
          fill: [37, 99, 235, 1],
        },
      ],
      glyphs: [
        {
          id: 'tab-text',
          template: 'HE',
          x: 86,
          y: 90,
          width: 68,
          height: 16,
          color: [15, 23, 42, 1],
          containerBoxId: 'tab-box',
        },
      ],
    });
    const tabAtom = makeOpticalControlAtom('active-tab', rectOf(56, 80, 128, 40), {
      text: 'HOME',
      bottomIndicatorPx: 4,
    });
    const tabRes = runOpticalPipeline({
      atoms: [tabAtom],
      image: synthToPixelImage(tabScene),
      viewport: { width: 240, height: 200 },
      scaleFactor: 1,
    });
    expectCleanWithExecutionProof(
      { analysis: tabRes, atoms: [tabAtom] },
      { expectedTargets: ['active-tab'], requireOpticalExecuted: true },
    );
  });
});
