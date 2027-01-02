import { describe, expect, it } from 'vitest';
import {
  computeUnionMaskCoverageRatio,
  DEFAULT_MAX_ACTION_WITNESSES,
  evaluateActionTextWitness,
  runActionTextContrast,
  sanitizeBorderlessNavLinkInkRect,
  type ActionWitness,
} from '../../../src/core/optical/v2/action-text.js';
import {
  APCA_ALGORITHM_VERSION,
  apcaContrastLc as prodApcaContrastLc,
  apcaRecommendedMinAbsLc,
  buildApcaReadabilityReferenceItem,
  srgbToApcaY,
} from '../../../src/core/optical/v2/apca.js';
import {
  computeP15FromSorted,
  measureHaloAnnulusContrast,
} from '../../../src/core/optical/v2/halo.js';
import { createColumnVerticalEnclosureIndex } from '../../../src/core/optical/v2/halo-column-index.js';
import { measureIconVisualCentroid } from '../../../src/core/optical/v2/icon-centroid.js';
import { runOpticalV2 } from '../../../src/core/optical/v2/run.js';
import { createPixelImage } from '../../../src/core/png-codec.js';
import {
  expectCleanWithExecutionProof,
  expectFindingContract,
  expectTierIsolation,
} from '../../kit/contracts/index.js';
import {
  apcaContrastLc as refApcaContrastLc,
  renderControlPillPng,
  renderSynthScene,
} from '../../kit/pixel-synth/index.js';
import {
  makeOpticalContext,
  makeOpticalControlAtom,
  rectOf,
  runOpticalPipeline,
  synthToPixelImage,
} from './_helpers.js';

function makeActionWitness(
  id: string,
  rect: ReturnType<typeof rectOf>,
  lines: readonly ReturnType<typeof rectOf>[],
  overrides: Partial<ActionWitness> = {},
): ActionWitness {
  return {
    kind: 'action',
    frameId: 'doc:0',
    subject: {
      id,
      scope: 'doc:0',
      container: 'main',
      selector: `#${id}`,
      rect,
      label: `Link ${id}`,
    },
    lines,
    size: 14,
    weight: 400,
    wall: false,
    enabled: true,
    ...overrides,
  };
}

describe('L0 optical-deep (v2): APCA 0.0.98G-4g, Halo P15, Column Enclosure, ActionText & 2D Icon Centroid', () => {
  it('validates APCA 0.0.98G-4g polarity asymmetry, blkThrs soft clamp, |Lc|<15 clip, font ladder & L0 WCAG isolation', () => {
    expect(APCA_ALGORITHM_VERSION).toBe('0.0.98G-4g');

    // 1. Polarity asymmetry on exact swapped color pairs + cross-check with independent pixel-synth APCA
    const pairs = [
      [[40, 40, 40], [220, 220, 220]],
      [[15, 23, 42], [255, 255, 255]],
      [[90, 90, 90], [240, 240, 240]],
    ] as const;
    for (const [dark, light] of pairs) {
      const bow = prodApcaContrastLc(dark, light);
      const wob = prodApcaContrastLc(light, dark);
      expect(bow).toBeGreaterThan(0);
      expect(wob).toBeLessThan(0);
      expect(Math.abs(bow - refApcaContrastLc(dark, light))).toBeLessThan(1e-6);
      expect(Math.abs(wob - refApcaContrastLc(light, dark))).toBeLessThan(1e-6);
      expect(Math.abs(bow)).not.toBeCloseTo(Math.abs(wob), 1);
    }

    // 2. Soft black clamp monotonicity around blkThrs=0.022 (sRGB ~[52,52,52] has Y ≈ 0.022)
    expect(srgbToApcaY([0, 0, 0])).toBe(0);
    expect(srgbToApcaY([52, 52, 52])).toBeGreaterThan(0.02);
    expect(srgbToApcaY([52, 52, 52])).toBeLessThan(0.025);
    const lcBlack = prodApcaContrastLc([0, 0, 0], [255, 255, 255]);
    const lcNearBlack = prodApcaContrastLc([20, 20, 20], [255, 255, 255]);
    const lcMidDark = prodApcaContrastLc([60, 60, 60], [255, 255, 255]);
    expect(lcBlack).toBeGreaterThan(lcNearBlack);
    expect(lcNearBlack).toBeGreaterThan(lcMidDark);

    // 3. Low-difference clip: |bgY - txtY| < 0.0005 or |SAPC| < 0.1 returns exactly 0
    expect(prodApcaContrastLc([128, 128, 128], [128, 128, 128])).toBe(0);
    expect(prodApcaContrastLc([240, 240, 240], [250, 250, 250])).toBe(0);
    expect(prodApcaContrastLc([250, 250, 250], [240, 240, 240])).toBe(0);

    // 4. Font size x weight recommended |Lc| ladder
    expect(apcaRecommendedMinAbsLc(24, 400)).toBe(45);
    expect(apcaRecommendedMinAbsLc(18.67, 700)).toBe(45);
    expect(apcaRecommendedMinAbsLc(18, 400)).toBe(60);
    expect(apcaRecommendedMinAbsLc(16, 700)).toBe(60);
    expect(apcaRecommendedMinAbsLc(14, 400)).toBe(75);
    expect(apcaRecommendedMinAbsLc(15.9, 700)).toBe(75);

    // 5. buildApcaReadabilityReferenceItem contract (non-normative info only)
    expect(buildApcaReadabilityReferenceItem({ label: 'ok', lc: 80, fontSizePx: 14 })).toBeNull();
    const lowRef = buildApcaReadabilityReferenceItem({
      atomId: 'btn-1',
      label: 'btn-1',
      lc: -52.4,
      wcagRatio: 4.6,
      fontSizePx: 14,
      fontWeight: 400,
      lang: 'en',
    });
    expect(lowRef).not.toBeNull();
    expect(lowRef!.affectsScore).toBe(false);
    expect(lowRef!.affectsGate).toBe(false);
    expect(lowRef!.autoFix).toBe(false);
    expect(lowRef!.measured.lc).toBe(-52.4);
    expect(lowRef!.message).toContain('light-on-dark');

    // 6. Strict L0 isolation: enabling opticalV2 NEVER alters L0 WCAG pass/fail or gridScore
    const btnOut = renderControlPillPng({
      canvasWidth: 240, canvasHeight: 200, canvasBg: [226, 232, 240, 1],
      boxX: 50, boxY: 80, boxWidth: 140, boxHeight: 40, radii: 6,
      fill: [255, 255, 255, 1], stroke: { color: [148, 163, 184, 1], width: 1 },
      template: 'HE', textColor: [110, 110, 110, 1], textWidth: 76, textHeight: 20, ssaaFactor: 4,
    });
    const atom = makeOpticalControlAtom('apca-iso', rectOf(50, 80, 140, 40), {
      text: 'SUBMIT',
      fontSizePx: 14,
      fontWeight: 400,
    });
    const img = synthToPixelImage(btnOut);
    const v1Res = runOpticalPipeline({ atoms: [atom], image: img, viewport: { width: 240, height: 200 }, opticalV2: false });
    const v2Res = runOpticalPipeline({ atoms: [atom], image: img, viewport: { width: 240, height: 200 }, opticalV2: true });
    expectTierIsolation(v1Res, v2Res);
    expect(v1Res.coverage?.optical.contrastPassedAtomIds).toEqual(['apca-iso']);
    expect(v2Res.coverage?.optical.contrastPassedAtomIds).toEqual(['apca-iso']);
  });

  it('guards Halo P15 closed cavities (O80B & CJK 田日), detects bright-spot halo failure, protective halo & budget-exhausted fallback', () => {
    expect(computeP15FromSorted([])).toBe(0);
    expect(computeP15FromSorted([1, 2, 3, 4, 5, 6, 7, 8, 9, 10])).toBe(2);

    // 1. High-contrast bold 'O80B' and 'cjk-dense' ('田日') on white background:
    //    inner cavities are vertically enclosed by ink -> MUST NOT produce false Lc=0 or low contrast!
    for (const tpl of ['O80B', 'cjk-dense'] as const) {
      // Crisp 1x raster verifies exact column vertical enclosure index inside cavity counters
      const crispOut = renderControlPillPng({
        canvasWidth: 260, canvasHeight: 200, canvasBg: [226, 232, 240, 1],
        boxX: 40, boxY: 76, boxWidth: 180, boxHeight: 48, radii: 6,
        fill: [255, 255, 255, 1], stroke: { color: [148, 163, 184, 1], width: 1 },
        template: tpl, textColor: [10, 14, 24, 1], textWidth: 112, textHeight: 24, ssaaFactor: 1,
      });
      const cavity = crispOut.groundTruth.glyphs[0].enclosedCavityCenters![0];
      const encIndex = createColumnVerticalEnclosureIndex(synthToPixelImage(crispOut), 40, 180, 76, 48);
      expect(encIndex(Math.round(cavity.x), Math.round(cavity.y), [255, 255, 255], [10, 14, 24])).toBe('enclosed');

      // 4x4 SSAA anti-aliased raster verifies full Halo P15 + --optical-v2 produces 0 spurious Lc=0
      const out = renderControlPillPng({
        canvasWidth: 260, canvasHeight: 200, canvasBg: [226, 232, 240, 1],
        boxX: 40, boxY: 76, boxWidth: 180, boxHeight: 48, radii: 6,
        fill: [255, 255, 255, 1], stroke: { color: [148, 163, 184, 1], width: 1 },
        template: tpl, textColor: [10, 14, 24, 1], textWidth: 112, textHeight: 24, ssaaFactor: 4,
      });
      const img = synthToPixelImage(out);

      const halo = measureHaloAnnulusContrast(img, rectOf(68, 84, 124, 32), 1, { distantBg: [255, 255, 255] });
      expect(halo).not.toBeNull();
      expect(halo!.provesWholeTextPass).toBe(false);
      expect(halo!.haloContrastRatio).toBeGreaterThan(12);

      const atom = makeOpticalControlAtom(`halo-${tpl}`, rectOf(40, 76, 180, 48), {
        text: tpl === 'O80B' ? 'O80B' : '田日',
      });
      const res = runOpticalPipeline({
        atoms: [atom],
        image: img,
        viewport: { width: 260, height: 200 },
        opticalV2: true,
      });
      expectCleanWithExecutionProof(
        { analysis: res, atoms: [atom] },
        { expectedTargets: [`halo-${tpl}`], requireOpticalExecuted: true },
      );
      expect((res.guidelines?.items ?? []).filter((i) => i.id === 'apca-readability')).toHaveLength(0);
    }

    // 2. White text over dark-to-bright radial highlight where outer 2..4px annulus hits bright zone:
    //    P15 worst-patch MUST catch the local low-contrast highlight!
    const glareBgScene = renderSynthScene({
      width: 260,
      height: 200,
      ssaaFactor: 2,
      background: [15, 23, 42, 1],
      boxes: [
        {
          id: 'hero-grad',
          x: 20,
          y: 60,
          width: 220,
          height: 80,
          gradient: {
            angleDeg: 0,
            from: [15, 23, 42, 1],
            to: [248, 250, 252, 1],
            stops: [
              { offset: 0, color: [15, 23, 42, 1] },
              { offset: 0.55, color: [20, 30, 52, 1] },
              { offset: 0.72, color: [245, 248, 252, 1] },
              { offset: 1, color: [255, 255, 255, 1] },
            ],
          },
        },
      ],
      glyphs: [
        { id: 'hero-txt', template: 'HE', x: 50, y: 88, width: 160, height: 24, color: [255, 255, 255, 1], containerBoxId: 'hero-grad' },
      ],
    });
    const gradHalo = measureHaloAnnulusContrast(
      synthToPixelImage(glareBgScene),
      rectOf(46, 84, 168, 32),
      1,
      { foregroundRgb: [255, 255, 255], distantBg: [15, 23, 42] },
    );
    expect(gradHalo).not.toBeNull();
    expect(gradHalo!.haloContrastRatio).toBeLessThan(2.5);
    expect(gradHalo!.worstBinContrastRatio).toBeLessThan(1.5);

    // 3. Protective dark text-shadow around white glyphs on bright background -> protectiveHaloDetected: true
    const protImg = createPixelImage(200, 100, [248, 250, 252, 255]);
    const paint = (x0: number, y0: number, w: number, h: number, rgb: readonly [number, number, number]) => {
      for (let y = y0; y < y0 + h; y++) {
        for (let x = x0; x < x0 + w; x++) {
          const idx = (y * protImg.width + x) * 4;
          protImg.data[idx] = rgb[0];
          protImg.data[idx + 1] = rgb[1];
          protImg.data[idx + 2] = rgb[2];
          protImg.data[idx + 3] = 255;
        }
      }
    };
    // 8 crisp 3px-wide white strokes each wrapped in a 3px dark halo on #f8fafc
    // (stroke width 3px so x ± 3 hits flanking dark halo on both sides for 4-way enclosure)
    for (let i = 0; i < 8; i++) {
      const bx = 24 + i * 18;
      paint(bx - 3, 32, 9, 24, [15, 23, 42]);
      paint(bx, 35, 3, 18, [255, 255, 255]);
    }
    const protHalo = measureHaloAnnulusContrast(protImg, rectOf(18, 30, 152, 28), 1, {
      distantBg: [248, 250, 252],
    });
    expect(protHalo).not.toBeNull();
    expect(protHalo!.protectiveHaloDetected).toBe(true);
    expect(protHalo!.haloContrastRatio).toBeGreaterThan(8);

    // 4. Column enclosure index budget-exhausted behavior + incoherent checkerboard rejection
    const entropyImg = createPixelImage(40, 128, [255, 255, 255, 255]);
    for (let y = 0; y < 128; y++) {
      for (let x = 0; x < 40; x++) {
        const idx = (y * 40 + x) * 4;
        // High-entropy oscillating colors within +/-25 of core except top/bottom halo
        const v = y === 0 || y === 127 ? 10 : 210 + ((y * 17) % 40);
        entropyImg.data[idx] = v;
        entropyImg.data[idx + 1] = y === 0 || y === 127 ? 10 : 210 + ((y * 23) % 40);
        entropyImg.data[idx + 2] = y === 0 || y === 127 ? 10 : 210 + ((y * 29) % 40);
        entropyImg.data[idx + 3] = 255;
      }
    }
    const tightBudget = createColumnVerticalEnclosureIndex(entropyImg, 0, 40, 0, 128, undefined, 1);
    expect(tightBudget(20, 64, [230, 230, 230], [10, 10, 10])).toBe('budget-exhausted');

    // Incoherent 4-color busy background (cohesion ~25% < 50%) returns null rather than a bogus ratio
    const busyPalette: readonly (readonly [number, number, number])[] = [
      [240, 40, 40],
      [40, 220, 40],
      [40, 80, 240],
      [240, 220, 40],
    ];
    const checker = createPixelImage(160, 80, [255, 255, 255, 255]);
    for (let y = 0; y < 80; y++) {
      for (let x = 0; x < 160; x++) {
        const idx = (y * 160 + x) * 4;
        const c = busyPalette[((x >> 1) + (y >> 1) * 2) % busyPalette.length];
        checker.data[idx] = c[0];
        checker.data[idx + 1] = c[1];
        checker.data[idx + 2] = c[2];
        checker.data[idx + 3] = 255;
      }
    }
    // Paint dark text strokes across the busy 4-color background
    for (let y = 26; y < 44; y++) {
      for (let x = 28; x < 132; x += 6) {
        for (let dx = 0; dx < 2; dx++) {
          const idx = (y * 160 + x + dx) * 4;
          checker.data[idx] = 10;
          checker.data[idx + 1] = 10;
          checker.data[idx + 2] = 10;
        }
      }
    }
    expect(
      measureHaloAnnulusContrast(checker, rectOf(20, 20, 120, 32), 1, { foregroundRgb: [10, 10, 10] }),
    ).toBeNull();
  });

  it('exercises ActionText 28-bin contrast: nav-link shrink guard, 10% union occlusion, multi-line & 48-witness cap', () => {
    // 1. sanitizeBorderlessNavLinkInkRect rescues collapsed 4px ink rect using textLineRects union
    const navAtom = makeOpticalControlAtom('nav-link-1', rectOf(20, 10, 120, 36), {
      subKind: 'nav-link',
      hasDistinctSurface: false,
      text: 'Admissions',
      fontSizePx: 14,
      textLineRects: [rectOf(28, 18, 96, 18)],
    });
    const collapsed = sanitizeBorderlessNavLinkInkRect(navAtom, rectOf(30, 22, 4, 4));
    expect(collapsed.collapsedFallbackApplied).toBe(true);
    expect(collapsed.inkRect.width).toBe(96);
    expect(collapsed.inkRect.height).toBe(18);
    // Surface-bearing button is never rewritten by borderless nav-link guard
    const surfaceAtom = { ...navAtom, hasDistinctSurface: true };
    const untouched = sanitizeBorderlessNavLinkInkRect(surfaceAtom, rectOf(30, 22, 4, 4));
    expect(untouched.collapsedFallbackApplied).toBe(false);
    expect(untouched.inkRect.width).toBe(4);

    // 2. computeUnionMaskCoverageRatio 10% knife-edge (tiled multi-mask union)
    const lineRect = rectOf(40, 80, 100, 20); // area = 2000
    // 9.5% coverage: 19x10 = 190 / 2000 = 0.095 -> evaluated!
    expect(computeUnionMaskCoverageRatio(lineRect, [rectOf(40, 80, 19, 10)])).toBeCloseTo(0.095, 4);
    // 10.5% coverage via 3 non-overlapping 7x10 tiles: 210 / 2000 = 0.105 -> occluded!
    const tiledMasks = [rectOf(40, 80, 7, 10), rectOf(47, 80, 7, 10), rectOf(54, 80, 7, 10)];
    expect(computeUnionMaskCoverageRatio(lineRect, tiledMasks)).toBeCloseTo(0.105, 4);

    // 3. Multi-line action witness: line 1 high-contrast, line 2 low-contrast -> fails on worst line!
    const multiLineScene = renderSynthScene({
      width: 260,
      height: 180,
      ssaaFactor: 4,
      background: [255, 255, 255, 1],
      glyphs: [
        { id: 'ln1', template: 'HE', x: 44, y: 42, width: 112, height: 16, color: [15, 23, 42, 1] },
        { id: 'ln2', template: 'HE', x: 44, y: 74, width: 112, height: 16, color: [168, 172, 180, 1] },
      ],
    });
    const multiImg = synthToPixelImage(multiLineScene);
    const multiWitness = makeActionWitness(
      'act-multi',
      rectOf(40, 36, 120, 62),
      [rectOf(40, 38, 120, 24), rectOf(40, 70, 120, 24)],
    );
    const multiEval = evaluateActionTextWitness(multiWitness, multiImg, 1, { expectedFrameId: 'doc:0' });
    expect(multiEval.verdict.state).toBe('failed');
    expect(multiEval.lines).toHaveLength(2);
    expect(multiEval.lines[0].state).toBe('passed');
    expect(multiEval.lines[1].state).toBe('failed');
    expect(multiEval.finding).toBeDefined();
    expectFindingContract([multiEval.finding!], {
      rule: 'low-contrast-text',
      subject: '#act-multi',
      axis: 'optical',
      severity: 'error',
      signedDelta: -2.4,
      tolerance: 0.6,
    });

    // Occlusion >= 10% marks witness 'unverified' (reason: 'occluded')
    const occEval = evaluateActionTextWitness(multiWitness, multiImg, 1, {
      expectedFrameId: 'doc:0',
      occlusionMasks: [rectOf(40, 36, 20, 62)],
    });
    expect(occEval.verdict.state).toBe('unverified');
    expect(occEval.verdict.reason).toBe('occluded');

    // Frame mismatch, disabled, and icon-symbol-only mark honest 'unverified'
    expect(evaluateActionTextWitness(multiWitness, multiImg, 1, { expectedFrameId: 'doc:other' }).verdict.reason).toBe('frame-mismatch');
    expect(evaluateActionTextWitness({ ...multiWitness, enabled: false }, multiImg, 1).verdict.reason).toBe('disabled');
    expect(
      evaluateActionTextWitness(
        { ...multiWitness, subject: { ...multiWitness.subject, label: '×' } },
        multiImg,
        1,
      ).verdict.reason,
    ).toBe('icon-symbol-only');

    // 4. 48-witness cap (`DEFAULT_MAX_ACTION_WITNESSES`) + >64 line rects honest truncation
    expect(DEFAULT_MAX_ACTION_WITNESSES).toBe(48);
    const fiftyWitnesses = Array.from({ length: 50 }, (_, i) =>
      makeActionWitness(`w-${i}`, rectOf(40, 36, 120, 28), [rectOf(40, 38, 120, 24)]),
    );
    const capCtx = makeOpticalContext({
      width: 260,
      height: 180,
      witnesses: fiftyWitnesses,
    });
    const capRes = runActionTextContrast(capCtx, multiImg);
    expect(capRes.truncated).toBe(true);
    expect(capRes.actionEvaluations).toHaveLength(48);
    expect(capRes.probeVerdicts.every((v) => v.state === 'passed')).toBe(true);

    // 70 lines (> 64 MAX_TEXT_LINE_RECTS_PER_ATOM) refuses 'passed' verdict with 'text-lines-truncated'
    const manyLines = Array.from({ length: 70 }, () => rectOf(40, 38, 120, 24));
    const truncLineEval = evaluateActionTextWitness(
      makeActionWitness('w-trunc-lines', rectOf(40, 36, 120, 28), manyLines),
      multiImg,
      1,
    );
    expect(truncLineEval.lineRectsTruncated).toBe(true);
    expect(truncLineEval.verdict.state).toBe('unverified');
    expect(truncLineEval.verdict.reason).toBe('text-lines-truncated');
  });

  it('computes 2D ink visual centroids for eccentric icons (play-triangle, search-magnifier, bell-dot) and enforces dual confirmation', () => {
    const iconBox = rectOf(80, 70, 60, 60);

    // 1. Centered play-triangle bbox has visual mass left of geometric bbox center (centroidX < midX)
    const playCentered = renderSynthScene({
      width: 220,
      height: 200,
      ssaaFactor: 4,
      background: [241, 245, 249, 1],
      boxes: [{ id: 'ic-box', x: 80, y: 70, width: 60, height: 60, radii: 4, fill: [15, 23, 42, 1] }],
      glyphs: [{ id: 'play', template: 'play-triangle', x: 92, y: 82, width: 36, height: 36, color: [255, 255, 255, 1], containerBoxId: 'ic-box' }],
    });
    const playMeasure = measureIconVisualCentroid(synthToPixelImage(playCentered), iconBox, 1, {
      borderInsetPx: 4,
    });
    expect(playMeasure).not.toBeNull();
    expect(playMeasure!.provesTextPass).toBe(false);
    expect(playMeasure!.visualCentroid.x).toBeLessThan(playMeasure!.geometricCenter.x - 3);
    // Optically compensated play-triangle shifted +4px right: geometricOffset.x > +3 but visualOffset.x ≈ 0 -> 0 FP!
    const playOptComp = renderSynthScene({
      width: 220,
      height: 200,
      ssaaFactor: 4,
      background: [241, 245, 249, 1],
      boxes: [{ id: 'ic-box', x: 80, y: 70, width: 60, height: 60, radii: 4, fill: [15, 23, 42, 1] }],
      glyphs: [{ id: 'play', template: 'play-triangle', x: 96, y: 82, width: 36, height: 36, color: [255, 255, 255, 1], containerBoxId: 'ic-box' }],
    });
    const compMeasure = measureIconVisualCentroid(synthToPixelImage(playOptComp), iconBox, 1, {
      borderInsetPx: 4,
    });
    expect(compMeasure).not.toBeNull();
    expect(compMeasure!.geometricOffset.x).toBeGreaterThan(2.5);
    expect(Math.abs(compMeasure!.visualOffset.x)).toBeLessThan(1.5);
    expect(compMeasure!.misaligned).toBe(false);

    // 2. Truly off-center search-magnifier & bell-dot: both geometric & visual offsets exceed 1.8px in same direction
    for (const tpl of ['search-magnifier', 'bell-dot'] as const) {
      const shifted = renderSynthScene({
        width: 220,
        height: 200,
        ssaaFactor: 4,
        background: [241, 245, 249, 1],
        boxes: [{ id: 'ic-box', x: 80, y: 70, width: 60, height: 60, radii: 4, fill: [15, 23, 42, 1] }],
        glyphs: [{ id: tpl, template: tpl, x: 102, y: 92, width: 28, height: 28, color: [255, 255, 255, 1], containerBoxId: 'ic-box' }],
      });
      const m = measureIconVisualCentroid(synthToPixelImage(shifted), iconBox, 1, {
        borderInsetPx: 4,
      });
      expect(m).not.toBeNull();
      expect(m!.misalignedX).toBe(true);
      expect(m!.misalignedY).toBe(true);
      expect(m!.misaligned).toBe(true);
      expect(m!.visualOffset.x).toBeGreaterThan(1.8);
      expect(m!.visualOffset.y).toBeGreaterThan(1.8);
    }

    // 3. Rotated control (orientedQuad) skipped -> null; invalid scaleFactor throws RangeError
    expect(
      measureIconVisualCentroid(synthToPixelImage(playCentered), iconBox, 1, {
        orientedQuad: [80, 70, 140, 75, 135, 135, 75, 130],
      }),
    ).toBeNull();
    expect(() => measureIconVisualCentroid(synthToPixelImage(playCentered), iconBox, 0)).toThrow(RangeError);

    // 4. Full runOpticalV2 enriches iconVisualCentroid on graphic control without mutating base metrics
    const graphicAtom = makeOpticalControlAtom('play-fab', iconBox, {
      text: '',
      isGraphicControl: true,
      controlTag: 'icon-button',
    });
    const ctx = makeOpticalContext({ width: 220, height: 200, atoms: [graphicAtom] });
    const v2Run = runOpticalV2({
      context: ctx,
      screenshot: synthToPixelImage(playCentered),
      baseMeasurements: [
        {
          atom: graphicAtom,
          metrics: {
            pillRect: iconBox,
            inkRect: rectOf(92, 82, 36, 36),
            topGap: 12,
            bottomGap: 12,
            asymmetry: 0,
            leftGap: 12,
            rightGap: 12,
            horizontalAsymmetry: 0,
            textLeftInset: 12,
            hasDescender: false,
            contrastRatio: 16,
            hasPixelSurface: true,
            unit: 'px',
          },
          measuredFgRgb: [255, 255, 255],
          measuredBgRgb: [15, 23, 42],
        },
      ],
    });
    expect(v2Run.enrichedMeasurements).toHaveLength(1);
    expect(v2Run.enrichedMeasurements[0].metrics.iconVisualCentroid).toEqual(playMeasure!.visualCentroid);
    expect(v2Run.enrichedMeasurements[0].iconCentroid?.visualCentroid.x).toBeLessThan(iconBox.midX - 3);
  });
});
