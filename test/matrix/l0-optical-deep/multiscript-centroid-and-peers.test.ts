import { describe, expect, it } from 'vitest';
import {
  expectCleanWithExecutionProof,
  expectFindingContract,
} from '../../kit/contracts/index.js';
import {
  renderControlPillPng,
  renderSynthScene,
  type GlyphTemplateId,
} from '../../kit/pixel-synth/index.js';
import { makeOpticalControlAtom, rectOf, runOpticalPipeline, synthToPixelImage } from './_helpers.js';

describe('L0 optical-deep: multi-script centroids, short numeric pills, dual icons & 5-gate peers', () => {
  it('sweeps 7 script classes at ideal 0px, negative knife-edge (0 FP), and positive knife-edge (exact signed #025)', () => {
    const cases: ReadonlyArray<{
      readonly id: string;
      readonly template: GlyphTemplateId;
      readonly text: string;
      readonly safeShiftPx: number;
      readonly triggerShiftPx: number;
    }> = [
      // Non-descender threshold = 1.5px asymmetry => ~0.75px shift. At scale=2 (0.5px precision):
      // shift=0.5 => asym ~1.0 (< 1.5), shift=2.5 => asym ~5.0 (>= 1.5)
      { id: 'latin-helo', template: 'HE', text: 'HELO', safeShiftPx: 0.4, triggerShiftPx: 2.5 },
      { id: 'latin-xoe', template: 'xoe', text: 'xoe', safeShiftPx: 0.4, triggerShiftPx: 3.0 },
      // Descender threshold = 2.5px + all-descender extra for 'gjpqy' -> use 'Deploying' for regular descender (2.5px)
      { id: 'latin-gjpqy', template: 'gjpqy', text: 'Deploying', safeShiftPx: 0.8, triggerShiftPx: 4.5 },
      { id: 'latin-agjp', template: 'Ágjp', text: 'Ágjp ok', safeShiftPx: 0.8, triggerShiftPx: 4.5 },
      { id: 'cjk-dense', template: 'cjk-dense', text: '田日', safeShiftPx: 0.4, triggerShiftPx: 2.5 },
      { id: 'cjk-sparse', template: 'cjk-sparse', text: '一二', safeShiftPx: 0.4, triggerShiftPx: 4.0 },
      // Arabic threshold = 2.5 + 1.2 = 3.7px for positive asymmetry
      { id: 'arabic-rtl', template: 'arabic-rtl', text: 'العربية', safeShiftPx: 1.0, triggerShiftPx: 5.5 },
    ];

    const scale = 2;
    const vw = 210;
    const vh = 200;

    for (const c of cases) {
      // 1. Ideal centered (0px) -> 0 FP
      const centered = renderControlPillPng({
        canvasWidth: vw * scale,
        canvasHeight: vh * scale,
        canvasBg: [241, 245, 249, 1],
        boxX: 35 * scale,
        boxY: 80 * scale,
        boxWidth: 140 * scale,
        boxHeight: 40 * scale,
        radii: 12 * scale,
        fill: [15, 23, 42, 1],
        template: c.template,
        textColor: [255, 255, 255, 1],
        textWidth: 76 * scale,
        textHeight: 16 * scale,
        textOffsetY: 0,
        ssaaFactor: 2,
      });
      const atomClean = makeOpticalControlAtom(`${c.id}-0`, rectOf(35, 80, 140, 40), {
        text: c.text,
        borderRadiusPx: 12,
      });
      const cleanRes = runOpticalPipeline({
        atoms: [atomClean],
        image: synthToPixelImage(centered),
        viewport: { width: vw, height: vh },
        scaleFactor: scale,
      });
      expectCleanWithExecutionProof(
        { analysis: cleanRes, atoms: [atomClean] },
        { expectedTargets: [`${c.id}-0`], requireOpticalExecuted: true },
      );

      // 2. Negative knife-edge (safeShiftPx below threshold) -> 0 FP
      const negEdge = renderControlPillPng({
        canvasWidth: vw * scale,
        canvasHeight: vh * scale,
        canvasBg: [241, 245, 249, 1],
        boxX: 35 * scale,
        boxY: 80 * scale,
        boxWidth: 140 * scale,
        boxHeight: 40 * scale,
        radii: 12 * scale,
        fill: [15, 23, 42, 1],
        template: c.template,
        textColor: [255, 255, 255, 1],
        textWidth: 76 * scale,
        textHeight: 16 * scale,
        textOffsetY: c.safeShiftPx * scale,
        ssaaFactor: 2,
      });
      const atomNeg = makeOpticalControlAtom(`${c.id}-neg`, rectOf(35, 80, 140, 40), {
        text: c.text,
        borderRadiusPx: 12,
      });
      const negRes = runOpticalPipeline({
        atoms: [atomNeg],
        image: synthToPixelImage(negEdge),
        viewport: { width: vw, height: vh },
        scaleFactor: scale,
      });
      expectCleanWithExecutionProof(
        { analysis: negRes, atoms: [atomNeg] },
        { expectedTargets: [`${c.id}-neg`], requireOpticalExecuted: true },
      );

      // 3. Positive knife-edge (+triggerShiftPx => positive deltaPx)
      const posDown = renderControlPillPng({
        canvasWidth: vw * scale,
        canvasHeight: vh * scale,
        canvasBg: [241, 245, 249, 1],
        boxX: 35 * scale,
        boxY: 80 * scale,
        boxWidth: 140 * scale,
        boxHeight: 40 * scale,
        radii: 12 * scale,
        fill: [15, 23, 42, 1],
        template: c.template,
        textColor: [255, 255, 255, 1],
        textWidth: 76 * scale,
        textHeight: 16 * scale,
        textOffsetY: c.triggerShiftPx * scale,
        ssaaFactor: 2,
      });
      const atomPos = makeOpticalControlAtom(`${c.id}-pos`, rectOf(35, 80, 140, 40), {
        text: c.text,
        borderRadiusPx: 12,
      });
      const posRes = runOpticalPipeline({
        atoms: [atomPos],
        image: synthToPixelImage(posDown),
        viewport: { width: vw, height: vh },
        scaleFactor: scale,
      });
      expectFindingContract(posRes.findings, {
        rule: 'pill-text-vertical-asymmetry',
        subject: `${c.id}-pos`,
        axis: 'optical',
        signedDelta: c.triggerShiftPx * 2,
        tolerance: 3.5,
      });
    }
  });

  it('enforces short numeric pill max(base, 1.5) centroid relaxation vs strict plain-alpha and tight-gap pills', () => {
    const scale = 2;
    const vw = 240;
    const vh = 200;
    // Shift = 1.15px => asymmetry ~2.3px (>= 1.5 threshold) and centroidOffsetY ~1.15px:
    // - short numeric pill ('v2.4', '3.14') with top/bottom gaps >= 3px needs |centroid| >= 1.5 -> 0 FP!
    // - plain alpha ('SAVE') with same shift only needs |centroid| >= 0.75 -> FIRES #025!
    for (const badge of [
      { id: 'num-v24', text: 'v2.4', tpl: 'v2.4' as const },
      { id: 'num-314', text: '3.14', tpl: '12' as const },
    ]) {
      const out = renderControlPillPng({
        canvasWidth: vw * scale,
        canvasHeight: vh * scale,
        canvasBg: [241, 245, 249, 1],
        boxX: 72 * scale,
        boxY: 88 * scale,
        boxWidth: 96 * scale,
        boxHeight: 24 * scale,
        radii: 12 * scale,
        fill: [15, 23, 42, 1],
        template: badge.tpl,
        textColor: [255, 255, 255, 1],
        textWidth: 46 * scale,
        textHeight: 14 * scale,
        textOffsetY: 1.25 * scale,
        ssaaFactor: 4,
      });
      const atom = makeOpticalControlAtom(badge.id, rectOf(72, 88, 96, 24), {
        text: badge.text,
        controlTag: 'pill',
        borderRadiusPx: 12,
      });
      const res = runOpticalPipeline({
        atoms: [atom],
        image: synthToPixelImage(out),
        viewport: { width: vw, height: vh },
        scaleFactor: scale,
      });
      expectCleanWithExecutionProof(
        { analysis: res, atoms: [atom] },
        { expectedTargets: [badge.id], requireOpticalExecuted: true },
      );
    }

    // Same exact 1.25px shift on plain alpha 'SAVE' MUST fire pill-text-vertical-asymmetry
    const alphaOut = renderControlPillPng({
      canvasWidth: vw * scale,
      canvasHeight: vh * scale,
      canvasBg: [241, 245, 249, 1],
      boxX: 72 * scale,
      boxY: 88 * scale,
      boxWidth: 96 * scale,
      boxHeight: 24 * scale,
      radii: 12 * scale,
      fill: [15, 23, 42, 1],
      template: 'HE',
      textColor: [255, 255, 255, 1],
      textWidth: 46 * scale,
      textHeight: 14 * scale,
      textOffsetY: 1.25 * scale,
      ssaaFactor: 4,
    });
    const alphaAtom = makeOpticalControlAtom('alpha-save', rectOf(72, 88, 96, 24), {
      text: 'SAVE',
      controlTag: 'pill',
      borderRadiusPx: 12,
    });
    const alphaRes = runOpticalPipeline({
      atoms: [alphaAtom],
      image: synthToPixelImage(alphaOut),
      viewport: { width: vw, height: vh },
      scaleFactor: scale,
    });
    expectFindingContract(alphaRes.findings, {
      rule: 'pill-text-vertical-asymmetry',
      subject: 'alpha-save',
      axis: 'optical',
      signedDelta: 2.3,
      tolerance: 1.0,
    });

    // Tight-gap short numeric pill (bottomGap < 3px) does NOT receive relaxation -> FIRES #025!
    const tightNumOut = renderControlPillPng({
      canvasWidth: vw * scale,
      canvasHeight: vh * scale,
      canvasBg: [241, 245, 249, 1],
      boxX: 72 * scale,
      boxY: 88 * scale,
      boxWidth: 96 * scale,
      boxHeight: 20 * scale,
      radii: 10 * scale,
      fill: [15, 23, 42, 1],
      template: 'v2.4',
      textColor: [255, 255, 255, 1],
      textWidth: 46 * scale,
      textHeight: 12 * scale,
      textOffsetY: 1.6 * scale,
      ssaaFactor: 4,
    });
    const tightNumAtom = makeOpticalControlAtom('tight-v24', rectOf(72, 88, 96, 20), {
      text: 'v2.4',
      controlTag: 'pill',
      borderRadiusPx: 10,
    });
    const tightRes = runOpticalPipeline({
      atoms: [tightNumAtom],
      image: synthToPixelImage(tightNumOut),
      viewport: { width: vw, height: vh },
      scaleFactor: scale,
    });
    expectFindingContract(tightRes.findings, {
      rule: 'pill-text-vertical-asymmetry',
      subject: 'tight-v24',
      axis: 'optical',
      signedDelta: 3.2,
      tolerance: 1.5,
    });
  });

  it('preserves both leading and trailing icons in dual-icon pills and refines iOS 44pt hitRect around 28pt visual capsule', () => {
    // Dual-icon pill: [🌐 English ▾]
    const dualScene = renderSynthScene({
      width: 260,
      height: 200,
      ssaaFactor: 4,
      background: [241, 245, 249, 1],
      boxes: [{ id: 'dual-box', x: 40, y: 82, width: 180, height: 36, radii: 18, fill: [15, 23, 42, 1] }],
      glyphs: [
        { id: 'lead-ic', template: 'search-magnifier', x: 54, y: 92, width: 16, height: 16, color: [255, 255, 255, 1], containerBoxId: 'dual-box' },
        { id: 'mid-txt', template: 'HE', x: 82, y: 92, width: 96, height: 16, color: [255, 255, 255, 1], containerBoxId: 'dual-box' },
        { id: 'trail-ic', template: 'play-triangle', x: 190, y: 92, width: 16, height: 16, color: [255, 255, 255, 1], containerBoxId: 'dual-box' },
      ],
    });
    const dualAtom = makeOpticalControlAtom('dual-icon-pill', rectOf(40, 82, 180, 36), {
      text: 'English',
      hasLeadingIcon: true,
      hasTrailingIcon: true,
      borderRadiusPx: 18,
    });
    const dualRes = runOpticalPipeline({
      atoms: [dualAtom],
      image: synthToPixelImage(dualScene),
      viewport: { width: 260, height: 200 },
      scaleFactor: 1,
    });
    expectCleanWithExecutionProof(
      { analysis: dualRes, atoms: [dualAtom] },
      { expectedTargets: ['dual-icon-pill'], requireOpticalExecuted: true },
    );

    // iOS 44pt expanded hitRect wrapping a 28pt visual pill (offset vertically inside hit slop)
    const iosScene = renderSynthScene({
      width: 240,
      height: 200,
      ssaaFactor: 4,
      background: [248, 250, 252, 1],
      boxes: [{ id: 'ios-vis', x: 60, y: 88, width: 120, height: 28, radii: 14, fill: [37, 99, 235, 1] }],
      glyphs: [{ id: 'ios-txt', template: 'HE', x: 92, y: 95, width: 56, height: 14, color: [255, 255, 255, 1], containerBoxId: 'ios-vis' }],
    });
    const iosAtom = makeOpticalControlAtom('ios-hit-slop', rectOf(52, 80, 136, 44), {
      text: 'OPEN',
      borderRadiusPx: 14,
    });
    const iosRes = runOpticalPipeline({
      atoms: [iosAtom],
      image: synthToPixelImage(iosScene),
      viewport: { width: 240, height: 200 },
      platform: 'ios',
      unit: 'pt',
      scaleFactor: 1,
    });
    expectCleanWithExecutionProof(
      { analysis: iosRes, atoms: [iosAtom] },
      { expectedTargets: ['ios-hit-slop'], requireOpticalExecuted: true },
    );
  });

  it('validates 5-gate peer grouping for #026 pill-group-text-padding-drift and #032 field-group-text-inset-drift', () => {
    const scale = 2;
    const vw = 440;
    const vh = 220;

    // Two same-row pills: left pill centered (offsetY = -0.35), right pill slightly lower (offsetY = +0.65)
    // Neither exceeds single-pill 1.5px threshold on its own, but their peer topGap delta >= 1.5px triggers #026!
    const peerScene = renderSynthScene({
      width: vw * scale,
      height: vh * scale,
      ssaaFactor: 4,
      background: [241, 245, 249, 1],
      boxes: [
        { id: 'p1', x: 30 * scale, y: 80 * scale, width: 120 * scale, height: 40 * scale, radii: 8 * scale, fill: [15, 23, 42, 1] },
        { id: 'p2', x: 180 * scale, y: 80 * scale, width: 120 * scale, height: 40 * scale, radii: 8 * scale, fill: [15, 23, 42, 1] },
      ],
      glyphs: [
        { id: 'g1', template: 'HE', x: 60 * scale, y: 90.5 * scale, width: 60 * scale, height: 18 * scale, color: [255, 255, 255, 1], containerBoxId: 'p1' },
        { id: 'g2', template: 'HE', x: 210 * scale, y: 92.2 * scale, width: 60 * scale, height: 18 * scale, color: [255, 255, 255, 1], containerBoxId: 'p2' },
      ],
    });
    const peerImg = synthToPixelImage(peerScene);

    // Positive: all 5 gates match -> MUST fire pill-group-text-padding-drift!
    const p1 = makeOpticalControlAtom('peer-1', rectOf(30, 80, 120, 40), {
      text: 'SAVE', controlTag: 'pill', controlGroupId: 'grp-a', regionId: 'main', fixedOverlayGroupId: 'ov-1',
    });
    const p2 = makeOpticalControlAtom('peer-2', rectOf(180, 80, 120, 40), {
      text: 'NEXT', controlTag: 'pill', controlGroupId: 'grp-a', regionId: 'main', fixedOverlayGroupId: 'ov-1',
    });
    const posPeer = runOpticalPipeline({
      atoms: [p1, p2],
      image: peerImg,
      viewport: { width: vw, height: vh },
      scaleFactor: scale,
    });
    expectFindingContract(posPeer.findings, {
      rule: 'pill-group-text-padding-drift',
      subject: 'peer-2',
      anchor: 'peer-1',
      axis: 'optical',
      signedDelta: 2.0,
      tolerance: 1.5,
    });

    // Flip each of the 5 gating keys independently -> 0 FP!
    const gateFlips: ReadonlyArray<{ readonly name: string; readonly patch: Partial<typeof p2> }> = [
      { name: 'diff-region', patch: { regionId: 'sidebar' } },
      { name: 'diff-overlay', patch: { fixedOverlayGroupId: 'ov-2' } },
      { name: 'diff-subkind', patch: { subKind: 'pill' } },
      { name: 'diff-controlTag', patch: { controlTag: 'button' } },
      { name: 'diff-group', patch: { controlGroupId: 'grp-b' } },
    ];
    for (const flip of gateFlips) {
      const p2Flipped = { ...p2, id: `peer-2-${flip.name}`, selector: `#peer-2-${flip.name}`, ...flip.patch };
      const res = runOpticalPipeline({
        atoms: [p1, p2Flipped],
        image: peerImg,
        viewport: { width: vw, height: vh },
        scaleFactor: scale,
      });
      expectCleanWithExecutionProof(
        { analysis: res, atoms: [p1, p2Flipped] },
        {
          expectedTargets: ['peer-1', `peer-2-${flip.name}`],
          requireOpticalExecuted: true,
          minOpticalEvaluated: 2,
          forbidRules: ['pill-group-text-padding-drift'],
        },
      );
    }

    // Stacked input fields: misaligned text inset triggers #032; side-by-side search icon field + plain field -> 0 FP
    const fieldScene = renderSynthScene({
      width: 360,
      height: 220,
      ssaaFactor: 4,
      background: [241, 245, 249, 1],
      boxes: [
        { id: 'f1', x: 40, y: 30, width: 160, height: 36, radii: 6, fill: [255, 255, 255, 1], stroke: { color: [148, 163, 184, 1], width: 1 } },
        { id: 'f2', x: 40, y: 90, width: 160, height: 36, radii: 6, fill: [255, 255, 255, 1], stroke: { color: [148, 163, 184, 1], width: 1 } },
      ],
      glyphs: [
        { id: 'fg1', template: 'HE', x: 52, y: 40, width: 64, height: 16, color: [15, 23, 42, 1], containerBoxId: 'f1' },
        { id: 'fg2', template: 'HE', x: 60, y: 100, width: 64, height: 16, color: [15, 23, 42, 1], containerBoxId: 'f2' },
      ],
    });
    const f1 = makeOpticalControlAtom('field-top', rectOf(40, 30, 160, 36), { subKind: 'field', text: 'NAME', controlTag: 'text-input' });
    const f2 = makeOpticalControlAtom('field-bot', rectOf(40, 90, 160, 36), { subKind: 'field', text: 'MAIL', controlTag: 'text-input' });
    const fieldDriftRes = runOpticalPipeline({
      atoms: [f1, f2],
      image: synthToPixelImage(fieldScene),
      viewport: { width: 360, height: 220 },
      scaleFactor: 1,
    });
    expectFindingContract(fieldDriftRes.findings, {
      rule: 'field-group-text-inset-drift',
      subject: 'field-bot',
      anchor: 'field-top',
      axis: 'optical',
      signedDelta: 8,
      tolerance: 1.5,
    });

    // Side-by-side (different X columns) search-icon field + plain field -> 0 FP on #032
    const sideFieldScene = renderSynthScene({
      width: 440,
      height: 200,
      ssaaFactor: 4,
      background: [241, 245, 249, 1],
      boxes: [
        { id: 'sf1', x: 30, y: 80, width: 170, height: 36, radii: 6, fill: [255, 255, 255, 1], stroke: { color: [148, 163, 184, 1], width: 1 } },
        { id: 'sf2', x: 230, y: 80, width: 170, height: 36, radii: 6, fill: [255, 255, 255, 1], stroke: { color: [148, 163, 184, 1], width: 1 } },
      ],
      glyphs: [
        { id: 's-ic', template: 'search-magnifier', x: 40, y: 90, width: 16, height: 16, color: [100, 116, 139, 1], containerBoxId: 'sf1' },
        { id: 's-tx', template: 'HE', x: 64, y: 90, width: 64, height: 16, color: [15, 23, 42, 1], containerBoxId: 'sf1' },
        { id: 'p-tx', template: 'HE', x: 242, y: 90, width: 64, height: 16, color: [15, 23, 42, 1], containerBoxId: 'sf2' },
      ],
    });
    const sf1 = makeOpticalControlAtom('search-field', rectOf(30, 80, 170, 36), {
      subKind: 'field', text: 'SEARCH', hasLeadingIcon: true, controlTag: 'search-input',
    });
    const sf2 = makeOpticalControlAtom('plain-field', rectOf(230, 80, 170, 36), {
      subKind: 'field', text: 'FILTER', controlTag: 'text-input',
    });
    const sideFieldRes = runOpticalPipeline({
      atoms: [sf1, sf2],
      image: synthToPixelImage(sideFieldScene),
      viewport: { width: 440, height: 200 },
      scaleFactor: 1,
    });
    expectCleanWithExecutionProof(
      { analysis: sideFieldRes, atoms: [sf1, sf2] },
      {
        expectedTargets: ['search-field', 'plain-field'],
        requireOpticalExecuted: true,
        minOpticalEvaluated: 2,
      },
    );
  });
});
