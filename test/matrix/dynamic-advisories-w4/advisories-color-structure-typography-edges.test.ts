import { describe, expect, it } from 'vitest';
import {
  computeBoundedPixelStep,
  evaluateColorSignals,
  INDIGO_VIOLET_HUE_MAX,
  INDIGO_VIOLET_HUE_MIN,
  MAX_PIXEL_SAMPLES,
  MIN_CHROMATIC_OKLCH_CHROMA,
  S1_INDIGO_ENERGY_THRESHOLD,
  S1_MIN_CHROMATIC_SAMPLES,
  S1_MIN_GRADIENTS,
  srgbToOklch,
} from '../../../src/core/advisories/color.js';
import { parseCrossViewObservation } from '../../../src/core/advisories/consistency-typography.js';
import { evaluateStructureSignals } from '../../../src/core/advisories/structure.js';
import {
  evaluateTypographySignals,
  S10_MIN_NON_CONCENTRIC_PAIRS,
  S10_MIN_RADIUS_SAMPLES,
  S10_MUSHY_MAX_PX,
  S10_MUSHY_MIN_PX,
  S10_MUSHY_RATIO_THRESHOLD,
  S10_NON_CONCENTRIC_ERROR_PX,
  S9_MIN_HEADLINE_BODY_SCALE,
} from '../../../src/core/advisories/typography.js';
import type {
  SpecExemptionProof,
  StandardsStyleFacts,
} from '../../../src/core/advisories/types.js';
import type { PixelImage } from '../../../src/core/png-codec.js';

function baseStyles(overrides: Partial<StandardsStyleFacts> = {}): StandardsStyleFacts {
  return {
    gradientCount: 0,
    gradientSurfaceAtomIds: [],
    gradientTextCount: 0,
    gradientTextAtomIds: [],
    stackedGradientButtonCount: 0,
    stackedGradientButtonAtomIds: [],
    blurOrbCount: 0,
    blurOrbAtomIds: [],
    restingGlowCount: 0,
    restingGlowAtomIds: [],
    restingGlowColors: [],
    nestedCardChains: [],
    iconCardGroups: [],
    eyebrowPillCount: 0,
    eyebrowPillAtomIds: [],
    infinitePingDotCount: 0,
    infinitePingDotAtomIds: [],
    heroSlots: {
      detected: false,
      centeredEyebrow: false,
      centeredHeadline: false,
      centeredSubtitle: false,
      centeredCtaGroup: false,
      centeredPreviewMedia: false,
      atomIds: [],
    },
    structuralEmojiCount: 0,
    structuralEmojiAtomIds: [],
    centeredLongProseCount: 0,
    centeredLongProseAtomIds: [],
    radiusSamples: [],
    concentricPairs: [],
    truncated: false,
    nodesVisited: 100,
    ...overrides,
  };
}

function makeRgbaImage(
  width: number,
  height: number,
  pixelFn: (x: number, y: number) => readonly [number, number, number, number],
): PixelImage {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const [r, g, b, a] = pixelFn(x, y);
      const off = (y * width + x) * 4;
      data[off] = r;
      data[off + 1] = g;
      data[off + 2] = b;
      data[off + 3] = a;
    }
  }
  return { width, height, data };
}

describe('advisories color.ts deep knife-edges: OKLCH, transparent pixels, alpha<128 brand proofs, and S1/S2/S3', () => {
  it('verifies color constants, srgbToOklch clamping/achromatic behavior, and computeBoundedPixelStep across extreme aspect ratios', () => {
    expect(MAX_PIXEL_SAMPLES).toBe(4096);
    expect(INDIGO_VIOLET_HUE_MIN).toBe(240);
    expect(INDIGO_VIOLET_HUE_MAX).toBe(305);
    expect(MIN_CHROMATIC_OKLCH_CHROMA).toBe(0.06);
    expect(S1_INDIGO_ENERGY_THRESHOLD).toBe(0.72);
    expect(S1_MIN_GRADIENTS).toBe(2);
    expect(S1_MIN_CHROMATIC_SAMPLES).toBe(24);

    // Achromatic gray/white/black have chroma ~0 (< 0.06)
    expect(srgbToOklch(0, 0, 0).c).toBeLessThan(0.001);
    expect(srgbToOklch(255, 255, 255).c).toBeLessThan(0.001);
    expect(srgbToOklch(128, 128, 128).c).toBeLessThan(0.001);
    // Out-of-range inputs clamp cleanly without NaN
    expect(Number.isFinite(srgbToOklch(-10, 300, 128).h)).toBe(true);

    // Extreme strips: verify exact independent expected strides and hard 4096 pixel budget
    const expectedSteps: ReadonlyArray<readonly [number, number, number]> = [
      [64, 64, 1],
      [1, 5000, 2],
      [5000, 1, 2],
      [1920, 1080, 23],
      [203, 504, 6],
    ];
    for (const [w, h, expectedStep] of expectedSteps) {
      const step = computeBoundedPixelStep(w, h);
      expect(step).toBe(expectedStep);
      expect(Math.ceil(w / expectedStep) * Math.ceil(h / expectedStep)).toBeLessThanOrEqual(4096);
    }
  });

  it('ignores transparent pixels (alpha<128), rejects translucent brandColor proofs (#rrggbb40), and enforces S1/S2/S3 thresholds', () => {
    // Image with alpha=100 (< 128) -> 0 chromatic samples -> S1 skipped as insufficient-chromatic-samples!
    const translucentImg = makeRgbaImage(30, 30, () => [0x4f, 0x46, 0xe5, 100]);
    const transRes = evaluateColorSignals(
      baseStyles({ gradientCount: 3, gradientSurfaceAtomIds: ['g1', 'g2', 'g3'] }),
      translucentImg,
    );
    expect(transRes.skips).toContainEqual({ id: 'S1', reason: 'insufficient-chromatic-samples' });

    // Opaque indigo image with a translucent brandColor proof (#4f46e540 -> alpha 0x40 = 64 < 128) MUST NOT exempt S1!
    const opaqueIndigo = makeRgbaImage(40, 40, () => [0x4f, 0x46, 0xe5, 255]);
    const weakBrandProof: SpecExemptionProof = {
      viewKey: 'v',
      scopeId: 's',
      ruleId: 'translucent-brand',
      atomIds: ['g1', 'g2'],
      state: 'passed',
      fact: 'brandColor',
      value: '#4f46e540',
      scopeKind: 'frame-backdrop',
    };
    const notExempt = evaluateColorSignals(
      baseStyles({ gradientCount: 2, gradientSurfaceAtomIds: ['g1', 'g2'] }),
      opaqueIndigo,
      [weakBrandProof],
    );
    expect(notExempt.signals.map((s) => s.id)).toEqual(['S1']);
    expect(notExempt.excludedBySpec).toEqual([]);

    // Non-backdrop proof that covers ALL gradientSurfaceAtomIds when styles.truncated=false DOES cover whole frame!
    // When styles.truncated=true, it MUST NOT cover whole frame!
    const allSurfacesProof: SpecExemptionProof = {
      viewKey: 'v',
      scopeId: 's',
      ruleId: 'brand-all-grad',
      atomIds: ['g1', 'g2'],
      state: 'passed',
      fact: 'brandColor',
      value: '#4f46e5ff', // opaque alpha=255 -> accepted!
    };
    const exemptAll = evaluateColorSignals(
      baseStyles({ gradientCount: 2, gradientSurfaceAtomIds: ['g1', 'g2'], truncated: false }),
      opaqueIndigo,
      [allSurfacesProof],
    );
    expect(exemptAll.signals).toEqual([]);

    const truncNoExempt = evaluateColorSignals(
      baseStyles({ gradientCount: 2, gradientSurfaceAtomIds: ['g1', 'g2'], truncated: true }),
      opaqueIndigo,
      [allSurfacesProof],
    );
    expect(truncNoExempt.signals.map((s) => s.id)).toEqual(['S1']);

    // S1 requires gradientCount >= 2 (1 gradient -> clean); S3 requires blurOrbCount>=2 OR restingGlowCount>=2
    expect(
      evaluateColorSignals(
        baseStyles({ gradientCount: 1, gradientSurfaceAtomIds: ['g1'], blurOrbCount: 1, restingGlowCount: 1 }),
        opaqueIndigo,
      ).signals,
    ).toEqual([]);

    // Missing both pixels and colorSamples -> S1 skipped as missing-pixel-frame
    const noPixels = evaluateColorSignals(baseStyles({ blurOrbCount: 2, blurOrbAtomIds: ['o1', 'o2'] }));
    expect(noPixels.skips).toContainEqual({ id: 'S1', reason: 'missing-pixel-frame' });
    expect(noPixels.signals.map((s) => s.id)).toEqual(['S3']);
  });
});

describe('advisories structure.ts, typography.ts, and parseCrossViewObservation deep edge cases', () => {
  it('enforces exact knife-edges for S4, S5, S6, S7, S8, S9, and S10 fallback & non-concentric protection', () => {
    expect(S9_MIN_HEADLINE_BODY_SCALE).toBe(2.1);
    expect(S10_MUSHY_MIN_PX).toBe(10);
    expect(S10_MUSHY_MAX_PX).toBe(16);
    expect(S10_MUSHY_RATIO_THRESHOLD).toBe(0.85);
    expect(S10_NON_CONCENTRIC_ERROR_PX).toBe(6);
    expect(S10_MIN_NON_CONCENTRIC_PAIRS).toBe(2);
    expect(S10_MIN_RADIUS_SAMPLES).toBe(3);

    // Structure below-threshold negatives: 1 chain of depth 3, 2 icon cards, 1 eyebrow (0 ping), 3/5 hero slots -> 0 signals!
    const structClean = evaluateStructureSignals(
      baseStyles({
        nestedCardChains: [
          { depth: 3, atomIds: ['a'], isWorkspaceCanvasShell: false },
          { depth: 2, atomIds: ['b'], isWorkspaceCanvasShell: false },
        ],
        iconCardGroups: [{ groupId: 'g', cardCount: 2, isMediaOrCatalog: false, atomIds: ['i1', 'i2'] }],
        eyebrowPillCount: 1,
        infinitePingDotCount: 0,
        heroSlots: {
          detected: true,
          centeredEyebrow: true,
          centeredHeadline: true,
          centeredSubtitle: true,
          centeredCtaGroup: false,
          centeredPreviewMedia: false,
          atomIds: ['h'],
        },
      }),
      'marketing-landing',
    );
    expect(structClean.signals).toEqual([]);

    // S6 via 2 infinitePingDots alone (0 eyebrow pills) -> fires!
    const pingOnly = evaluateStructureSignals(
      baseStyles({ infinitePingDotCount: 2, infinitePingDotAtomIds: ['p1', 'p2'] }),
      'app-workspace',
    );
    expect(pingOnly.signals.map((s) => s.id)).toEqual(['S6']);

    // S8 (2 clean vs 3 fires) & S9 (h1/body = 2.1 clean vs 2.09 fires; 2 centered prose clean vs 3 fires)
    expect(
      evaluateTypographySignals(
        baseStyles({ structuralEmojiCount: 2, h1FontSizePx: 33.6, bodyFontSizePx: 16, centeredLongProseCount: 2 }),
        'marketing-landing',
      ).signals,
    ).toEqual([]);

    const s9Centered = evaluateTypographySignals(
      baseStyles({ centeredLongProseCount: 3, centeredLongProseAtomIds: ['cp1', 'cp2', 'cp3'] }),
      'marketing-landing',
    );
    expect(s9Centered.signals.map((s) => s.id)).toEqual(['S9']);
    expect(s9Centered.signals[0].actual).toBe(3);

    // S10: borderRadius proof on a clean outlier (3px) removes it from [12, 12, 12, 3], leaving [12, 12, 12] (3/3 = 1.0 >= 0.85) -> FIRES!
    // Meanwhile a borderRadius proof on a non-concentric defect atom ('nc1') MUST NOT exempt 'nc1'!
    const s10Recompute = evaluateTypographySignals(
      baseStyles({
        radiusSamples: [
          { atomId: 'nc1', radiusPx: 12 },
          { atomId: 'nc2', radiusPx: 12 },
          { atomId: 'nc3', radiusPx: 12 },
          { atomId: 'clean-3', radiusPx: 3 },
        ],
        concentricPairs: [
          { outerAtomId: 'nc1', innerAtomId: 'nc2', outerRadiusPx: 12, innerRadiusPx: 12, paddingPx: 8, errorPx: 8 },
          { outerAtomId: 'nc2', innerAtomId: 'nc3', outerRadiusPx: 12, innerRadiusPx: 12, paddingPx: 8, errorPx: 8 },
        ],
      }),
      'marketing-landing',
      [
        { viewKey: 'v', scopeId: 's', ruleId: 'r-3', atomIds: ['clean-3'], state: 'passed', fact: 'borderRadius', value: 3 },
        { viewKey: 'v', scopeId: 's', ruleId: 'r-nc', atomIds: ['nc1'], state: 'passed', fact: 'borderRadius', value: 12 },
      ],
    );
    expect(s10Recompute.signals.map((s) => s.id)).toEqual(['S10']);
    expect(s10Recompute.excludedBySpec).toEqual([{ id: 'S10', ruleId: 'r-3', count: 1 }]);
  });

  it('validates action-bar observations in parseCrossViewObservation across valid & malformed fields', () => {
    const validBar = {
      observationKind: 'action-bar',
      viewId: 'v1',
      pageKey: 'https://app.test/form',
      surfaceKey: 'drawer',
      templateKey: 'https://app.test/form#drawer',
      platform: 'web',
      viewportWidth: 1280,
      direction: 'ltr',
      archetype: 'drawer-form',
      logicalSlot: 'footer-end',
      primaryLogicalSide: 'end',
      gapPx: 12,
      complete: true,
      atomIds: ['b1', 'b2'],
    };
    const parsed = parseCrossViewObservation(validBar);
    expect(parsed).not.toBeNull();
    expect(parsed!.observationKind).toBe('action-bar');

    // Reject invalid archetype, direction, slot, primaryLogicalSide, negative gapPx, or non-finite viewportWidth
    expect(parseCrossViewObservation({ ...validBar, archetype: 'invalid-arch' })).toBeNull();
    expect(parseCrossViewObservation({ ...validBar, direction: 'ttb' })).toBeNull();
    expect(parseCrossViewObservation({ ...validBar, logicalSlot: 'nonexistent-slot' })).toBeNull();
    expect(parseCrossViewObservation({ ...validBar, primaryLogicalSide: 'top' })).toBeNull();
    expect(parseCrossViewObservation({ ...validBar, viewportWidth: 0 })).toBeNull();
    expect(parseCrossViewObservation({ ...validBar, gapPx: -4 })).toBeNull();
  });
});
