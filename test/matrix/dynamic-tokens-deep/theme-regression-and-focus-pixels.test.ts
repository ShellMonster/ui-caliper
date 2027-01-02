import { describe, expect, it } from 'vitest';
import {
  evaluateFocusProbePixels,
  type FocusProbeCandidateInput,
} from '../../../src/core/dynamic/focus.js';
import {
  compareThemeSwitch,
  resolveThemeTargetStableKey,
  type ThemeStateSnapshot,
  type ThemeStateTargetSummary,
} from '../../../src/core/dynamic/theme-regression.js';
import { createPixelImage, type PixelImage } from '../../../src/core/png-codec.js';
import { box } from '../../properties/harness.js';

function makeThemeTarget(
  stableKey: string,
  overrides: Partial<ThemeStateTargetSummary> = {},
): ThemeStateTargetSummary {
  return {
    stableKey,
    atomId: `atom-${stableKey}`,
    selector: `[data-testid="${stableKey}"]`,
    kind: 'control',
    rect: box(20, 20, 140, 40),
    contrastRatio: 7.5,
    contrastThreshold: 4.5,
    bgRgb: [250, 250, 250],
    fgRgb: [20, 20, 20],
    ...overrides,
  };
}

function makeThemeSnap(
  scheme: 'light' | 'dark',
  canvasLuminance: number,
  targets: readonly ThemeStateTargetSummary[],
): ThemeStateSnapshot {
  return { scheme, unit: 'px', canvasLuminance, targets };
}

function paintRect(
  img: PixelImage,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  rgba: readonly [number, number, number, number],
): void {
  const [r, g, b, a] = rgba;
  for (let y = Math.max(0, y0); y < Math.min(img.height, y1); y++) {
    for (let x = Math.max(0, x0); x < Math.min(img.width, x1); x++) {
      const idx = (y * img.width + x) * 4;
      img.data[idx] = r;
      img.data[idx + 1] = g;
      img.data[idx + 2] = b;
      img.data[idx + 3] = a;
    }
  }
}

function paintRing(
  img: PixelImage,
  left: number,
  top: number,
  right: number,
  bottom: number,
  thick: number,
  rgba: readonly [number, number, number, number],
): void {
  paintRect(img, left - thick, top - thick, right + thick, top, rgba);
  paintRect(img, left - thick, bottom, right + thick, bottom + thick, rgba);
  paintRect(img, left - thick, top, left, bottom, rgba);
  paintRect(img, right, top, right + thick, bottom, rgba);
}

describe('core/dynamic/theme-regression: stable keys, skip reasons, 4-frame algebra, frozen surfaces, and input defense', () => {
  it('resolves stable keys by precedence and enforces all skip reasons and knife-edge boundaries', () => {
    expect(resolveThemeTargetStableKey({ testId: ' save ', selector: '#s', domNodeId: 'd1' })).toBe('testId:save');
    expect(resolveThemeTargetStableKey({ testId: '  ', selector: ' #s ', domNodeId: 'd1' })).toBe('sel:#s');
    expect(resolveThemeTargetStableKey({ domNodeId: ' d1 ' })).toBe('dom:d1');
    expect(resolveThemeTargetStableKey({})).toBe('sel:unknown');

    const tA = makeThemeTarget('k1');
    // 1. Canvas luminance drop < 0.25 (0.80 -> 0.56) -> dark-scheme-unsupported.
    const dropTooSmall = compareThemeSwitch({
      coldLight: makeThemeSnap('light', 0.8, [tA]),
      liveDark: makeThemeSnap('dark', 0.56, [tA]),
      lang: 'en',
    });
    expect(dropTooSmall.state).toBe('skipped');
    expect(dropTooSmall.skipReason).toBe('dark-scheme-unsupported');
    expect(dropTooSmall.affectsScore).toBe(false);
    expect(dropTooSmall.affectsGate).toBe(false);

    // 2. Live dark canvas > 0.30 (0.95 -> 0.31) -> dark-scheme-unsupported.
    const darkTooBright = compareThemeSwitch({
      coldLight: makeThemeSnap('light', 0.95, [tA]),
      liveDark: makeThemeSnap('dark', 0.31, [tA]),
    });
    expect(darkTooBright.state).toBe('skipped');
    expect(darkTooBright.skipReason).toBe('dark-scheme-unsupported');

    // Exact boundary (0.55 -> 0.30, drop === 0.25, liveDark === 0.30) is MEASURED.
    const exactCanvas = compareThemeSwitch({
      coldLight: makeThemeSnap('light', 0.55, [tA]),
      liveDark: makeThemeSnap('dark', 0.3, [makeThemeTarget('k1', { bgRgb: [25, 25, 25] })]),
    });
    expect(exactCanvas.state).toBe('measured');
    expect(exactCanvas.evaluatedTargets).toBe(1);

    // 3. Restoration luminance drift > 0.20 -> restoration-failed; exact 0.20 -> measured.
    const restoreFail = compareThemeSwitch({
      coldLight: makeThemeSnap('light', 0.95, [tA]),
      liveDark: makeThemeSnap('dark', 0.08, [tA]),
      restoredLight: makeThemeSnap('light', 0.74, [tA]),
    });
    expect(restoreFail.state).toBe('skipped');
    expect(restoreFail.skipReason).toBe('restoration-failed');

    const restoreExact = compareThemeSwitch({
      coldLight: makeThemeSnap('light', 0.95, [tA]),
      liveDark: makeThemeSnap('dark', 0.08, [makeThemeTarget('k1', { bgRgb: [20, 20, 20] })]),
      restoredLight: makeThemeSnap('light', 0.75, [tA]),
    });
    expect(restoreExact.state).toBe('measured');

    // 4. Zero matched targets -> insufficient-targets.
    const noTargets = compareThemeSwitch({
      coldLight: makeThemeSnap('light', 0.95, [makeThemeTarget('only-light')]),
      liveDark: makeThemeSnap('dark', 0.08, [makeThemeTarget('only-dark')]),
    });
    expect(noTargets.state).toBe('skipped');
    expect(noTargets.skipReason).toBe('insufficient-targets');
  });

  it('distinguishes live-switch-only, dark-theme-inherent, unverified, frozen-light-surface, dark-hero 0 FP, and rejects getters/sparse arrays', () => {
    const coldLight = makeThemeSnap('light', 0.95, [
      makeThemeTarget('live-only', { contrastRatio: 7.0, bgRgb: [250, 250, 250] }),
      makeThemeTarget('inherent', { contrastRatio: 7.0, bgRgb: [250, 250, 250] }),
      makeThemeTarget('small-drop', { contrastRatio: 4.6, bgRgb: [240, 240, 240] }),
      makeThemeTarget('restore-bad', { contrastRatio: 7.0, bgRgb: [250, 250, 250] }),
      makeThemeTarget('frozen-card', { contrastRatio: 6.0, bgRgb: [250, 250, 250] }),
      makeThemeTarget('intentional-island', { contrastRatio: 6.0, bgRgb: [250, 250, 250] }),
      makeThemeTarget('dark-hero', { contrastRatio: 8.0, bgRgb: [22, 24, 30] }),
      makeThemeTarget('disabled-btn', { contrastRatio: 7.0, isDisabled: true }),
      makeThemeTarget('dup-key', { contrastRatio: 7.0 }),
      makeThemeTarget('dup-key', { contrastRatio: 7.0 }),
    ]);

    const liveDark = makeThemeSnap('dark', 0.06, [
      makeThemeTarget('live-only', { contrastRatio: 2.5, bgRgb: [30, 30, 30] }), // drop 4.5 >= 1.2, C passes -> live-switch-only
      makeThemeTarget('inherent', { contrastRatio: 2.4, bgRgb: [30, 30, 30] }), // C fails -> dark-theme-inherent
      makeThemeTarget('small-drop', { contrastRatio: 3.5, bgRgb: [30, 30, 30] }), // drop 1.1 < 1.2 -> 0 FP
      makeThemeTarget('restore-bad', { contrastRatio: 2.5, bgRgb: [30, 30, 30] }), // A' fails -> suppressed
      makeThemeTarget('frozen-card', { contrastRatio: 6.0, bgRgb: [245, 245, 245] }), // lum >= 0.70, delta ~8.66 <= 15, C dark -> frozen
      makeThemeTarget('intentional-island', { contrastRatio: 6.0, bgRgb: [248, 248, 248] }), // C also light -> 0 FP
      makeThemeTarget('dark-hero', { contrastRatio: 8.0, bgRgb: [22, 24, 30] }), // lum < 0.70 -> 0 FP
      makeThemeTarget('disabled-btn', { contrastRatio: 1.5, isDisabled: true }),
      makeThemeTarget('dup-key', { contrastRatio: 1.5 }),
    ]);

    const restoredLight = makeThemeSnap('light', 0.94, [
      makeThemeTarget('live-only', { contrastRatio: 7.0 }),
      makeThemeTarget('inherent', { contrastRatio: 7.0 }),
      makeThemeTarget('small-drop', { contrastRatio: 4.6 }),
      makeThemeTarget('restore-bad', { contrastRatio: 2.8 }), // failed on restore!
      makeThemeTarget('frozen-card', { contrastRatio: 6.0 }),
      makeThemeTarget('intentional-island', { contrastRatio: 6.0 }),
      makeThemeTarget('dark-hero', { contrastRatio: 8.0 }),
    ]);

    const coldDark = makeThemeSnap('dark', 0.06, [
      makeThemeTarget('live-only', { contrastRatio: 6.8, bgRgb: [25, 25, 25] }),
      makeThemeTarget('inherent', { contrastRatio: 2.3, bgRgb: [25, 25, 25] }),
      makeThemeTarget('small-drop', { contrastRatio: 6.0, bgRgb: [25, 25, 25] }),
      makeThemeTarget('restore-bad', { contrastRatio: 6.8, bgRgb: [25, 25, 25] }),
      makeThemeTarget('frozen-card', { contrastRatio: 6.5, bgRgb: [24, 24, 28] }),
      makeThemeTarget('intentional-island', { contrastRatio: 6.0, bgRgb: [250, 250, 250] }),
      makeThemeTarget('dark-hero', { contrastRatio: 8.0, bgRgb: [22, 24, 30] }),
    ]);

    const res = compareThemeSwitch({ coldLight, liveDark, restoredLight, coldDark, lang: 'en' });
    expect(res.state).toBe('measured');
    expect(res.ambiguousKeys).toEqual(['dup-key']);
    expect(res.summary.liveSwitchOnlyCount).toBe(1);
    expect(res.summary.darkThemeInherentCount).toBe(1);
    expect(res.summary.unverifiedRegressionCount).toBe(0);
    expect(res.summary.frozenSurfaceCount).toBe(1);
    expect(res.regressions.find((r) => r.stableKey === 'live-only')?.classification).toBe('live-switch-only-regression');
    expect(res.regressions.find((r) => r.stableKey === 'inherent')?.classification).toBe('dark-theme-inherent-failure');
    expect(res.regressions.some((r) => r.stableKey === 'small-drop')).toBe(false);
    expect(res.regressions.some((r) => r.stableKey === 'restore-bad')).toBe(false);
    expect(res.frozenSurfaces.map((f) => f.stableKey)).toEqual(['frozen-card']);

    // Without coldDark control C -> classified as live-switch-unverified-regression; width 120 vs 119 frozen knife-edge.
    const unverified = compareThemeSwitch({
      coldLight: makeThemeSnap('light', 1.0, [
        makeThemeTarget('u1', { contrastRatio: 4.5, contrastThreshold: 4.5, bgRgb: [255, 255, 255], rect: box(0, 0, 120, 40) }),
        makeThemeTarget('w119', { contrastRatio: 6.0, contrastThreshold: 4.5, bgRgb: [255, 255, 255], rect: box(0, 0, 119, 40) }),
        makeThemeTarget('delta15', { contrastRatio: 6.0, bgRgb: [255, 255, 255], rect: box(0, 0, 120, 40) }),
        makeThemeTarget('delta16', { contrastRatio: 6.0, bgRgb: [255, 255, 255], rect: box(0, 0, 120, 40) }),
        makeThemeTarget('pass-witness-override', { contrastPassed: true, contrastRatio: 4.5, contrastThreshold: 4.5, bgRgb: [0, 0, 0] }),
        makeThemeTarget('dup3', { contrastRatio: 7.0, bgRgb: [0, 0, 0] }),
        makeThemeTarget('dup3', { contrastRatio: 7.0, bgRgb: [0, 0, 0] }),
        makeThemeTarget('dup3', { contrastRatio: 7.0, bgRgb: [0, 0, 0] }),
        makeThemeTarget('dup-in-b', { contrastRatio: 7.0, bgRgb: [0, 0, 0] }),
      ]),
      liveDark: makeThemeSnap('dark', 0.0, [
        makeThemeTarget('u1', { contrastRatio: 3.3, contrastThreshold: 4.5, bgRgb: [20, 20, 20], rect: box(0, 0, 120, 40) }), // 4.5 - 3.3 = 1.2000000000000002 >= 1.2 -> fires!
        makeThemeTarget('w119', { contrastRatio: 6.0, contrastThreshold: 4.5, bgRgb: [255, 255, 255], rect: box(0, 0, 119, 40) }), // width 119 < 120 -> 0 FP!
        makeThemeTarget('delta15', { contrastRatio: 6.0, bgRgb: [240, 255, 255], rect: box(0, 0, 120, 40) }), // rgbDelta === 15 -> frozen!
        makeThemeTarget('delta16', { contrastRatio: 6.0, bgRgb: [239, 255, 255], rect: box(0, 0, 120, 40) }), // rgbDelta === 16 -> 0 FP!
        makeThemeTarget('pass-witness-override', { contrastPassed: true, contrastRatio: 2.0, contrastThreshold: 4.5, bgRgb: [0, 0, 0] }),
        makeThemeTarget('dup3', { contrastRatio: 2.0, bgRgb: [0, 0, 0] }),
        makeThemeTarget('dup-in-b', { contrastRatio: 2.0, bgRgb: [0, 0, 0] }),
        makeThemeTarget('dup-in-b', { contrastRatio: 2.0, bgRgb: [0, 0, 0] }),
      ]),
    });
    expect(unverified.summary.unverifiedRegressionCount).toBe(2);
    expect(unverified.regressions.map((r) => r.stableKey)).toEqual(['pass-witness-override', 'u1']);
    expect(unverified.frozenSurfaces.map((f) => f.stableKey)).toEqual(['delta15']);
    expect(unverified.ambiguousKeys).toEqual(['dup-in-b', 'dup3']);

    // 33 targets capped at literal 32 (`MAX_THEME_SWITCH_TARGETS`).
    const manyTargets = Array.from({ length: 33 }, (_, i) =>
      makeThemeTarget(`t-${String(i).padStart(2, '0')}`, { contrastRatio: 1, contrastThreshold: 1, bgRgb: [0, 0, 0] }),
    );
    const capped32 = compareThemeSwitch({
      coldLight: makeThemeSnap('light', 1, manyTargets),
      liveDark: makeThemeSnap('dark', 0, manyTargets),
    });
    expect(capped32.evaluatedTargets).toBe(32);

    // Exact validation bounds: luminance [0,1], rgb [0,255], contrastRatio [1,21.1], contrastThreshold [1,21], fontSize/Weight > 0.
    expect(() => compareThemeSwitch({ coldLight: makeThemeSnap('light', -0.01, []), liveDark })).toThrow(RangeError);
    expect(() => compareThemeSwitch({ coldLight: makeThemeSnap('light', 1.01, []), liveDark })).toThrow(RangeError);
    expect(() => compareThemeSwitch({ coldLight: makeThemeSnap('light', 0.9, [makeThemeTarget('x', { bgRgb: [-1, 0, 0] })]), liveDark })).toThrow(RangeError);
    expect(() => compareThemeSwitch({ coldLight: makeThemeSnap('light', 0.9, [makeThemeTarget('x', { bgRgb: [256, 0, 0] })]), liveDark })).toThrow(RangeError);
    expect(() => compareThemeSwitch({ coldLight: makeThemeSnap('light', 0.9, [makeThemeTarget('x', { contrastRatio: 0.99 })]), liveDark })).toThrow(RangeError);
    expect(() => compareThemeSwitch({ coldLight: makeThemeSnap('light', 0.9, [makeThemeTarget('x', { contrastRatio: 21.2 })]), liveDark })).toThrow(RangeError);
    expect(() => compareThemeSwitch({ coldLight: makeThemeSnap('light', 0.9, [makeThemeTarget('x', { contrastThreshold: 0.99 })]), liveDark })).toThrow(RangeError);
    expect(() => compareThemeSwitch({ coldLight: makeThemeSnap('light', 0.9, [makeThemeTarget('x', { contrastThreshold: 21.1 })]), liveDark })).toThrow(RangeError);
    expect(() => compareThemeSwitch({ coldLight: makeThemeSnap('light', 0.9, [makeThemeTarget('x', { fontSizePx: 0 })]), liveDark })).toThrow(RangeError);
    expect(() => compareThemeSwitch({ coldLight: makeThemeSnap('light', 0.9, [makeThemeTarget('x', { fontWeight: 0 })]), liveDark })).toThrow(RangeError);
    expect(() => compareThemeSwitch({ coldLight: makeThemeSnap('light', 0.9, [makeThemeTarget('x', { contrastFailed: true, contrastRatio: 21, contrastThreshold: 21 })]), liveDark: makeThemeSnap('dark', 0.1, [makeThemeTarget('x', { contrastFailed: true, contrastRatio: 21, contrastThreshold: 21 })]) })).not.toThrow();

    // Getter & sparse-array defense.
    const getterInput: Record<string, unknown> = { liveDark };
    Object.defineProperty(getterInput, 'coldLight', { enumerable: true, get: () => coldLight });
    expect(() => compareThemeSwitch(getterInput as never)).toThrow(TypeError);

    const sparseTargets = new Array<ThemeStateTargetSummary>(2);
    sparseTargets[0] = makeThemeTarget('ok');
    expect(() =>
      compareThemeSwitch({
        coldLight: { scheme: 'light', unit: 'px', canvasLuminance: 0.9, targets: sparseTargets },
        liveDark,
      }),
    ).toThrow(TypeError);

    expect(() => compareThemeSwitch(null as never)).toThrow(TypeError);
  });
});

describe('core/dynamic/focus: A->B->A\' pixel diff, directional ring clipping, SC 2.4.11 and SC 2.4.13', () => {
  const baseInput = (overrides: Partial<FocusProbeCandidateInput> = {}): FocusProbeCandidateInput => ({
    selector: '#submit-btn',
    targetRect: box(20, 20, 40, 20),
    captureClip: box(0, 0, 80, 60),
    scaleFactor: 1,
    unit: 'px',
    lang: 'en',
    ...overrides,
  });

  it('rejects out-of-range scaleFactor, flags 1px A!=A\' drift as invalidated, and flags A===B as unverified', () => {
    const white = createPixelImage(80, 60, [255, 255, 255, 255]);
    expect(() => evaluateFocusProbePixels(baseInput({ scaleFactor: 0 }), { before: white, focused: white, after: white })).toThrow(RangeError);
    expect(() => evaluateFocusProbePixels(baseInput({ scaleFactor: 10.1 }), { before: white, focused: white, after: white })).toThrow(RangeError);

    // Frame dimension mismatch -> invalidated.
    const smaller = createPixelImage(60, 60, [255, 255, 255, 255]);
    const mismatch = evaluateFocusProbePixels(baseInput(), { before: white, focused: smaller, after: white });
    expect(mismatch.state).toBe('invalidated');
    expect(mismatch.reason).toBe('frame-dimension-mismatch');

    // Single-pixel residual drift in A' -> invalidated (never verified-clean!).
    const focused = createPixelImage(80, 60, [255, 255, 255, 255]);
    paintRing(focused, 20, 20, 60, 40, 3, [0, 0, 180, 255]);
    const driftedAfter = createPixelImage(80, 60, [255, 255, 255, 255]);
    driftedAfter.data[0] = 254; // 1 pixel differs by 1 RGB unit
    const driftRes = evaluateFocusProbePixels(baseInput(), { before: white, focused, after: driftedAfter });
    expect(driftRes.state).toBe('invalidated');
    expect(driftRes.reason).toBe('baseline-drift');
    expect(driftRes.baselineDriftPixels).toBe(1);

    // Identical A === B === A' -> unverified + SC 2.4.13 focus-appearance item.
    const emptyRes = evaluateFocusProbePixels(baseInput(), { before: white, focused: white, after: white });
    expect(emptyRes.state).toBe('unverified');
    expect(emptyRes.reason).toBe('empty-focus-diff');
    expect(emptyRes.referenceItems.some((r) => r.id === 'focus-appearance')).toBe(true);
  });

  it('honors directional expectedOutwardRingEdges, symmetric rings, SC 2.4.11 100% vs 99% occlusion, and SC 2.4.13 area/contrast', () => {
    const before = createPixelImage(80, 60, [255, 255, 255, 255]);
    const after = createPixelImage(80, 60, [255, 255, 255, 255]);

    // 1. Directional bottom shadow (0 4px 0 black): near TOP clip -> 0 FP; near BOTTOM clip -> clipped['bottom'] with axis='spacing'.
    const bottomFocused = createPixelImage(80, 60, [255, 255, 255, 255]);
    paintRect(bottomFocused, 20, 40, 60, 44, [0, 0, 0, 255]); // 40x4 = 160px²; add inner high-contrast fill to satisfy perimeter area
    paintRect(bottomFocused, 20, 20, 60, 40, [0, 0, 0, 255]);

    const nearTopClip = evaluateFocusProbePixels(
      baseInput({
        clipAncestorRect: box(0, 19, 80, 60), // 1px top clearance, 20px bottom clearance
        expectedOutwardRingEdges: { top: 0, right: 0, bottom: 4, left: 0 },
      }),
      { before, focused: bottomFocused, after },
    );
    expect(nearTopClip.state).toBe('verified-clean');
    expect(nearTopClip.clippedEdges).toEqual([]);
    expect(nearTopClip.clipFinding).toBeUndefined();

    const nearBottomClip = evaluateFocusProbePixels(
      baseInput({
        clipAncestorRect: box(0, 0, 80, 42), // 2px bottom clearance < 4px bottom shadow
        expectedOutwardRingEdges: { top: 0, right: 0, bottom: 4, left: 0 },
      }),
      { before, focused: bottomFocused, after },
    );
    expect(nearBottomClip.state).toBe('clipped');
    expect(nearBottomClip.clippedEdges).toEqual(['bottom']);
    expect(nearBottomClip.clipFinding).toBeDefined();
    expect(nearBottomClip.clipFinding!.rule).toBe('focus-ring-clipped');
    expect(nearBottomClip.clipFinding!.axis).toBe('spacing');
    expect(nearBottomClip.clipFinding!.deltaPx).toBe(2);

    // 2. Symmetric ring: 2px ring in 2px padding -> verified-clean; 3px ring in 2px padding -> clipped all 4 edges.
    const symFocused = createPixelImage(80, 60, [255, 255, 255, 255]);
    paintRing(symFocused, 20, 20, 60, 40, 2, [0, 40, 200, 255]); // 4*(40+20)=240 required; 2px ring around 40x20 = 256px² high contrast!
    const symClean = evaluateFocusProbePixels(
      baseInput({
        clipAncestorRect: box(18, 18, 44, 24), // 2px clearance all sides
        expectedOutwardRingPx: 2,
      }),
      { before, focused: symFocused, after },
    );
    expect(symClean.state).toBe('verified-clean');
    expect(symClean.referenceItems).toEqual([]);

    const symClipped = evaluateFocusProbePixels(
      baseInput({
        clipAncestorRect: box(18, 18, 44, 24),
        expectedOutwardRingPx: 3,
      }),
      { before, focused: symFocused, after },
    );
    expect(symClipped.state).toBe('clipped');
    expect(symClipped.clippedEdges).toEqual(['top', 'bottom', 'left', 'right']);

    // 3. SC 2.4.11: 100% obscured emits focus-not-obscured; 99% obscured does NOT emit.
    const fullObscured = evaluateFocusProbePixels(
      baseInput({ occlusionMasks: [box(20, 20, 40, 20)] }),
      { before, focused: symFocused, after },
    );
    expect(fullObscured.visibleFraction).toBe(0);
    const notObscuredItem = fullObscured.referenceItems.find((r) => r.id === 'focus-not-obscured');
    expect(notObscuredItem).toBeDefined();
    expect(notObscuredItem!.affectsScore).toBe(false);
    expect(notObscuredItem!.affectsGate).toBe(false);

    const partialObscured = evaluateFocusProbePixels(
      baseInput({ occlusionMasks: [box(20, 20, 39.6, 20)] }), // 99% obscured -> visibleFraction 0.01
      { before, focused: symFocused, after },
    );
    expect(partialObscured.visibleFraction).toBe(0.01);
    expect(partialObscured.referenceItems.some((r) => r.id === 'focus-not-obscured')).toBe(false);

    // 4. SC 2.4.13 low-contrast ring (< 3.0:1) emits focus-appearance even with large area.
    const lowContrastFocused = createPixelImage(80, 60, [255, 255, 255, 255]);
    paintRing(lowContrastFocused, 20, 20, 60, 40, 3, [215, 215, 215, 255]); // diffAB > 18, contrast ~1.45:1 < 3.0
    const lowContrastRes = evaluateFocusProbePixels(baseInput(), {
      before,
      focused: lowContrastFocused,
      after,
    });
    expect(lowContrastRes.highContrastAreaCssPx2).toBe(0);
    const appearItem = lowContrastRes.referenceItems.find((r) => r.id === 'focus-appearance');
    expect(appearItem).toBeDefined();
    expect(appearItem!.measured.requiredAreaCssPx2).toBe(240);
  });
});
