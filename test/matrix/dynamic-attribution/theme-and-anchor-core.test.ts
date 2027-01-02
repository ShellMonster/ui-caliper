import { describe, expect, it } from 'vitest';
import {
  compareAnchorStability,
  MAX_ANCHOR_STABILITY_TARGETS,
  type AnchorStateSnapshot,
} from '../../../src/core/dynamic/anchor-stability.js';
import {
  compareThemeSwitch,
  type ThemeStateSnapshot,
  type ThemeStateTargetSummary,
} from '../../../src/core/dynamic/theme-regression.js';
import type { BoxRect } from '../../../src/core/types/bounds.js';

function box(left: number, top: number, width: number, height: number): BoxRect {
  return {
    left,
    top,
    right: left + width,
    bottom: top + height,
    width,
    height,
    midX: left + width / 2,
    midY: top + height / 2,
  };
}

function makeThemeTarget(
  key: string,
  overrides: Partial<ThemeStateTargetSummary> = {},
): ThemeStateTargetSummary {
  return {
    stableKey: key,
    atomId: key,
    selector: `#${key}`,
    kind: 'control',
    rect: box(24, 60, 160, 40),
    fontSizePx: 14,
    fontWeight: 400,
    contrastRatio: 7.5,
    contrastThreshold: 4.5,
    contrastPassed: true,
    contrastFailed: false,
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

describe('Dynamic #109 theme-switch-probe pure core (compareThemeSwitch — A/B/A\' + coldDark C)', () => {
  it('separates live-switch-only-regression, dark-theme-inherent-failure, unverified regression & frozen-light-surface', () => {
    const coldLight = makeThemeSnap('light', 0.92, [
      makeThemeTarget('live-only', { contrastRatio: 7.2, bgRgb: [255, 255, 255] }),
      makeThemeTarget('inherent', { contrastRatio: 7.0, bgRgb: [255, 255, 255] }),
      makeThemeTarget('frozen-card', { kind: 'card', rect: box(24, 140, 220, 80), contrastRatio: 7.0, bgRgb: [250, 250, 250] }),
      makeThemeTarget('intent-island', { kind: 'card', rect: box(260, 140, 220, 80), contrastRatio: 7.0, bgRgb: [250, 250, 250] }),
      // Drop < 1.2 (5.0 -> 3.9, drop = 1.1) must NOT fire regression
      makeThemeTarget('small-drop', { contrastRatio: 5.0, bgRgb: [255, 255, 255] }),
    ]);

    const liveDark = makeThemeSnap('dark', 0.08, [
      makeThemeTarget('live-only', { contrastRatio: 2.1, contrastPassed: false, contrastFailed: true, bgRgb: [30, 32, 40] }),
      makeThemeTarget('inherent', { contrastRatio: 2.3, contrastPassed: false, contrastFailed: true, bgRgb: [30, 32, 40] }),
      // Frozen white bg [248,248,248] (delta ~3.5 <= 15) while coldDark confirms it should be dark [28,30,38]
      makeThemeTarget('frozen-card', { kind: 'card', rect: box(24, 140, 220, 80), contrastRatio: 7.0, bgRgb: [248, 248, 248] }),
      // Intentional light island: coldDark ALSO stays [250,250,250] -> 0 FP!
      makeThemeTarget('intent-island', { kind: 'card', rect: box(260, 140, 220, 80), contrastRatio: 7.0, bgRgb: [250, 250, 250] }),
      makeThemeTarget('small-drop', { contrastRatio: 3.9, contrastPassed: false, contrastFailed: true, bgRgb: [30, 32, 40] }),
    ]);

    const coldDark = makeThemeSnap('dark', 0.08, [
      makeThemeTarget('live-only', { contrastRatio: 8.5, contrastPassed: true, contrastFailed: false, bgRgb: [30, 32, 40] }),
      makeThemeTarget('inherent', { contrastRatio: 2.4, contrastPassed: false, contrastFailed: true, bgRgb: [30, 32, 40] }),
      makeThemeTarget('frozen-card', { kind: 'card', rect: box(24, 140, 220, 80), contrastRatio: 7.5, bgRgb: [28, 30, 38] }),
      makeThemeTarget('intent-island', { kind: 'card', rect: box(260, 140, 220, 80), contrastRatio: 7.0, bgRgb: [250, 250, 250] }),
      makeThemeTarget('small-drop', { contrastRatio: 8.0, contrastPassed: true, contrastFailed: false, bgRgb: [30, 32, 40] }),
    ]);

    const restoredLight = makeThemeSnap('light', 0.91, [
      makeThemeTarget('live-only', { contrastRatio: 7.2 }),
      makeThemeTarget('inherent', { contrastRatio: 7.0 }),
      makeThemeTarget('frozen-card', { kind: 'card', rect: box(24, 140, 220, 80), contrastRatio: 7.0 }),
      makeThemeTarget('intent-island', { kind: 'card', rect: box(260, 140, 220, 80), contrastRatio: 7.0 }),
      makeThemeTarget('small-drop', { contrastRatio: 5.0 }),
    ]);

    const res = compareThemeSwitch({ coldLight, liveDark, restoredLight, coldDark, lang: 'en' });
    expect(res.state).toBe('measured');
    expect(res.affectsScore).toBe(false);
    expect(res.affectsGate).toBe(false);
    expect(res.evaluatedTargets).toBe(5);
    expect(res.summary).toMatchObject({
      liveSwitchOnlyCount: 1,
      darkThemeInherentCount: 1,
      unverifiedRegressionCount: 0,
      frozenSurfaceCount: 1,
    });
    expect(res.regressions.find((r) => r.stableKey === 'live-only')?.classification).toBe('live-switch-only-regression');
    expect(res.regressions.find((r) => r.stableKey === 'inherent')?.classification).toBe('dark-theme-inherent-failure');
    expect(res.regressions.some((r) => r.stableKey === 'small-drop')).toBe(false);
    expect(res.frozenSurfaces.map((f) => f.stableKey)).toEqual(['frozen-card']);

    // Without coldDark C -> classifies as live-switch-unverified-regression
    const noCold = compareThemeSwitch({ coldLight, liveDark, restoredLight, lang: 'en' });
    expect(noCold.summary.unverifiedRegressionCount).toBe(2);

    // If restoredLight A' also fails on live-only -> suppresses regression for live-only
    const badRestoreTarget = makeThemeSnap('light', 0.91, [
      makeThemeTarget('live-only', { contrastRatio: 2.0, contrastPassed: false, contrastFailed: true }),
    ]);
    const suppressed = compareThemeSwitch({
      coldLight: makeThemeSnap('light', 0.92, [makeThemeTarget('live-only', { contrastRatio: 7.2 })]),
      liveDark: makeThemeSnap('dark', 0.08, [makeThemeTarget('live-only', { contrastRatio: 2.1, contrastPassed: false, contrastFailed: true })]),
      restoredLight: badRestoreTarget,
      coldDark: makeThemeSnap('dark', 0.08, [makeThemeTarget('live-only', { contrastRatio: 8.5 })]),
    });
    expect(suppressed.regressions).toEqual([]);
  });

  it('skips dark-scheme-unsupported, restoration-failed, insufficient-targets, tracks duplicates & rejects accessors', () => {
    const t = [makeThemeTarget('t1')];
    // Canvas delta < 0.25 or liveDark > 0.30 -> dark-scheme-unsupported
    expect(
      compareThemeSwitch({
        coldLight: makeThemeSnap('light', 0.5, t),
        liveDark: makeThemeSnap('dark', 0.26, t),
      }).skipReason,
    ).toBe('dark-scheme-unsupported');
    expect(
      compareThemeSwitch({
        coldLight: makeThemeSnap('light', 0.9, t),
        liveDark: makeThemeSnap('dark', 0.31, t),
      }).skipReason,
    ).toBe('dark-scheme-unsupported');

    // Restored canvas luminance drift > 0.20 -> restoration-failed
    expect(
      compareThemeSwitch({
        coldLight: makeThemeSnap('light', 0.9, t),
        liveDark: makeThemeSnap('dark', 0.1, t),
        restoredLight: makeThemeSnap('light', 0.69, t),
      }).skipReason,
    ).toBe('restoration-failed');

    // No matched targets -> insufficient-targets
    expect(
      compareThemeSwitch({
        coldLight: makeThemeSnap('light', 0.9, [makeThemeTarget('only-a')]),
        liveDark: makeThemeSnap('dark', 0.1, [makeThemeTarget('only-b')]),
      }).skipReason,
    ).toBe('insufficient-targets');

    // Duplicate stableKey -> ambiguousKeys
    const dupRes = compareThemeSwitch({
      coldLight: makeThemeSnap('light', 0.9, [makeThemeTarget('dup'), makeThemeTarget('dup'), makeThemeTarget('ok')]),
      liveDark: makeThemeSnap('dark', 0.1, [makeThemeTarget('dup'), makeThemeTarget('ok')]),
    });
    expect(dupRes.ambiguousKeys).toEqual(['dup']);
    expect(dupRes.evaluatedTargets).toBe(1);

    // 1. Exact threshold knife-edges: canvasDelta 0.25 & liveDark 0.30 & restoreDrift 0.20 & drop 1.20
    const edgeRes = compareThemeSwitch({
      coldLight: makeThemeSnap('light', 0.55, [
        makeThemeTarget('drop-exact', { contrastRatio: 5.2, bgRgb: [255, 255, 255] }),
        makeThemeTarget('drop-miss', { contrastRatio: 5.19, bgRgb: [255, 255, 255] }),
        makeThemeTarget('wide-frozen', { rect: box(24, 100, 120, 40), contrastRatio: 7.0, bgRgb: [216, 216, 216] }),
        makeThemeTarget('narrow-ok', { rect: box(24, 160, 119, 40), contrastRatio: 7.0, bgRgb: [216, 216, 216] }),
        makeThemeTarget('delta-16-ok', { rect: box(24, 220, 140, 40), contrastRatio: 7.0, bgRgb: [255, 255, 255] }),
      ]),
      liveDark: makeThemeSnap('dark', 0.30, [
        makeThemeTarget('drop-exact', { contrastRatio: 4.0, contrastPassed: false, contrastFailed: true, bgRgb: [30, 30, 30] }),
        makeThemeTarget('drop-miss', { contrastRatio: 4.0, contrastPassed: false, contrastFailed: true, bgRgb: [30, 30, 30] }),
        // lum(216,216,216)=0.687? Use [220,220,220] -> lum=0.715 >= 0.70; delta=15 (<=15) -> frozen on width=120, NOT on width=119!
        makeThemeTarget('wide-frozen', { rect: box(24, 100, 120, 40), contrastRatio: 7.0, bgRgb: [201, 216, 216] }),
        makeThemeTarget('narrow-ok', { rect: box(24, 160, 119, 40), contrastRatio: 7.0, bgRgb: [201, 216, 216] }),
        makeThemeTarget('delta-16-ok', { rect: box(24, 220, 140, 40), contrastRatio: 7.0, bgRgb: [239, 255, 255] }),
      ]),
      restoredLight: makeThemeSnap('light', 0.36, [
        makeThemeTarget('drop-exact', { contrastRatio: 5.2 }),
        makeThemeTarget('drop-miss', { contrastRatio: 5.19 }),
      ]),
    });
    expect(edgeRes.state).toBe('measured');
    expect(edgeRes.regressions.map((r) => r.stableKey)).toEqual(['drop-exact']);
    expect(edgeRes.frozenSurfaces.map((f) => f.stableKey)).toEqual([]);

    // Exact frozen lum >= 0.70 (rgb 218 -> lum 0.701) vs < 0.70 (rgb 216 -> lum 0.687), rgbDelta 15 vs 16, width 120 vs 119
    const frozenEdge = compareThemeSwitch({
      coldLight: makeThemeSnap('light', 0.9, [
        makeThemeTarget('lum-ok-w120', { rect: box(0, 0, 120, 40), bgRgb: [219, 219, 219] }),
        makeThemeTarget('lum-ok-w119', { rect: box(0, 50, 119, 40), bgRgb: [219, 219, 219] }),
        makeThemeTarget('lum-below', { rect: box(0, 100, 140, 40), bgRgb: [214, 214, 214] }),
        makeThemeTarget('delta-16', { rect: box(0, 150, 140, 40), bgRgb: [250, 250, 250] }),
      ]),
      liveDark: makeThemeSnap('dark', 0.08, [
        makeThemeTarget('lum-ok-w120', { rect: box(0, 0, 120, 40), bgRgb: [204, 219, 219] }), // delta = 15.0
        makeThemeTarget('lum-ok-w119', { rect: box(0, 50, 119, 40), bgRgb: [204, 219, 219] }),
        makeThemeTarget('lum-below', { rect: box(0, 100, 140, 40), bgRgb: [214, 214, 214] }),
        makeThemeTarget('delta-16', { rect: box(0, 150, 140, 40), bgRgb: [234, 250, 250] }), // delta = 16.0 > 15
      ]),
    });
    expect(frozenEdge.frozenSurfaces.map((f) => f.stableKey)).toEqual(['lum-ok-w120']);

    // 33 targets capped at MAX_THEME_SWITCH_TARGETS (32) + validation guards
    const many33 = Array.from({ length: 33 }, (_, i) => makeThemeTarget(`k-${i}`));
    const capRes = compareThemeSwitch({
      coldLight: makeThemeSnap('light', 0.9, many33),
      liveDark: makeThemeSnap('dark', 0.1, many33),
    });
    expect(capRes.evaluatedTargets).toBe(32);

    // Invalid ranges throw RangeError/TypeError
    expect(() =>
      compareThemeSwitch({
        coldLight: makeThemeSnap('light', 0.9, [makeThemeTarget('bad', { bgRgb: [256, 0, 0] })]),
        liveDark: makeThemeSnap('dark', 0.1, t),
      }),
    ).toThrow(RangeError);
    expect(() =>
      compareThemeSwitch({
        coldLight: makeThemeSnap('light', 0.9, [makeThemeTarget('bad', { contrastRatio: 0.9 })]),
        liveDark: makeThemeSnap('dark', 0.1, t),
      }),
    ).toThrow(RangeError);
    expect(() =>
      compareThemeSwitch({
        coldLight: makeThemeSnap('light', 0.9, [makeThemeTarget('bad', { contrastThreshold: 22 })]),
        liveDark: makeThemeSnap('dark', 0.1, t),
      }),
    ).toThrow(RangeError);

    // Getter / accessor rejected
    const evil: Record<string, unknown> = {};
    Object.defineProperty(evil, 'coldLight', { get: () => makeThemeSnap('light', 0.9, t), enumerable: true });
    expect(() => compareThemeSwitch(evil as never)).toThrow(TypeError);
  });
});

describe('Dynamic #110 cross-state anchor stability pure core (compareAnchorStability — A/B/A\')', () => {
  const baseLandmarks = [
    { id: 'lm-logo', rect: box(16, 12, 80, 28) },
    { id: 'lm-nav', rect: box(120, 12, 200, 28) },
  ];

  function makeState(
    anchors: AnchorStateSnapshot['anchors'],
    overrides: Partial<AnchorStateSnapshot> = {},
  ): AnchorStateSnapshot {
    return {
      viewport: { width: 1280, height: 800 },
      direction: 'ltr',
      unit: 'px',
      landmarks: baseLandmarks,
      anchors,
      ...overrides,
    };
  }

  it('allows legal in-place stay (<=6u) & vertical push-down (deltaV>0, |deltaU|<=8u), while catching diagonal jump & chrome X jump', () => {
    const stateA = makeState([
      { stableKey: 'inplace', selector: '#inplace', roleKind: 'disclosure-toggle', rect: box(40, 100, 100, 36) },
      { stableKey: 'vpush', selector: '#vpush', roleKind: 'disclosure-toggle', rect: box(40, 200, 100, 36) },
      { stableKey: 'diag-jump', selector: '#diag', roleKind: 'disclosure-toggle', rect: box(40, 300, 100, 36) },
      { stableKey: 'chrome-ok', selector: '#c-ok', roleKind: 'chrome-action', rect: box(900, 12, 90, 32) },
      { stableKey: 'chrome-bad', selector: '#c-bad', roleKind: 'chrome-action', rect: box(1020, 12, 90, 32) },
    ]);
    // Apply uniform landmark scroll translation (+0, +20) so comparator must deduct dy=20 first
    const shiftedLandmarks = baseLandmarks.map((l) => ({
      id: l.id,
      rect: box(l.rect.left, l.rect.top + 20, l.rect.width, l.rect.height),
    }));
    const stateB = makeState(
      [
        // In-place residual: (+6, +6) -> allowed
        { stableKey: 'inplace', selector: '#inplace', roleKind: 'disclosure-toggle', rect: box(46, 126, 100, 36) },
        // Pure vertical push-down residual: (+8, +140) -> allowed
        { stableKey: 'vpush', selector: '#vpush', roleKind: 'disclosure-toggle', rect: box(48, 360, 100, 36) },
        // Diagonal jump residual: (+18, -20) -> disclosure-cross-axis-jump!
        { stableKey: 'diag-jump', selector: '#diag', roleKind: 'disclosure-toggle', rect: box(58, 300, 100, 36) },
        // Chrome residual X = +4.0 <= 4 -> allowed
        { stableKey: 'chrome-ok', selector: '#c-ok', roleKind: 'chrome-action', rect: box(904, 32, 90, 32) },
        // Chrome residual X = +4.5 > 4 -> chrome-horizontal-jump!
        { stableKey: 'chrome-bad', selector: '#c-bad', roleKind: 'chrome-action', rect: box(1024.5, 32, 90, 32) },
      ],
      { landmarks: shiftedLandmarks },
    );

    const res = compareAnchorStability({ stateA, stateB, stateAPrime: stateA, scenario: 'disclosure', lang: 'en' });
    expect(res.state).toBe('measured');
    expect(res.affectsScore).toBe(false);
    expect(res.affectsGate).toBe(false);
    expect(res.verifiedTranslation).toEqual({ dx: 0, dy: 20 });
    expect(res.evaluatedAnchors).toBe(5);
    expect(res.drifts.map((d) => `${d.stableKey}:${d.classification}`).sort()).toEqual([
      'chrome-bad:chrome-horizontal-jump',
      'diag-jump:disclosure-cross-axis-jump',
    ]);
    expect(res.drifts.every((d) => d.restoredVerified === true)).toBe(true);
  });

  it('handles RTL logical edges, skips on landmark/viewport/restoration failures, and catches trailing 17th duplicate key', () => {
    // RTL: logical 'start' is physical right edge -> growing button leftward keeps right edge fixed (0 drift!)
    const rtlA = makeState(
      [{ stableKey: 'rtl-btn', selector: '#rtl-btn', roleKind: 'chrome-action', anchorEdge: 'start', rect: box(200, 12, 80, 32) }],
      { direction: 'rtl' },
    );
    const rtlB = makeState(
      [{ stableKey: 'rtl-btn', selector: '#rtl-btn', roleKind: 'chrome-action', anchorEdge: 'start', rect: box(160, 12, 120, 32) }],
      { direction: 'rtl' },
    );
    const rtlRes = compareAnchorStability({ stateA: rtlA, stateB: rtlB });
    expect(rtlRes.state).toBe('measured');
    expect(rtlRes.drifts).toEqual([]);

    // < 2 landmarks -> insufficient-landmarks
    expect(
      compareAnchorStability({
        stateA: makeState(rtlA.anchors, { landmarks: [baseLandmarks[0]] }),
        stateB: makeState(rtlB.anchors, { landmarks: [baseLandmarks[0]] }),
      }).skipReason,
    ).toBe('insufficient-landmarks');

    // Inconsistent landmark translation (one moves +0, other moves +10) -> inconsistent-landmark-translation
    expect(
      compareAnchorStability({
        stateA: rtlA,
        stateB: makeState(rtlB.anchors, {
          landmarks: [
            baseLandmarks[0],
            { id: 'lm-nav', rect: box(130, 12, 200, 28) },
          ],
        }),
      }).skipReason,
    ).toBe('inconsistent-landmark-translation');

    // Keyboard scenario with viewport width change -> viewport-width-changed
    expect(
      compareAnchorStability({
        stateA: makeState(rtlA.anchors, { keyboardVisible: false }),
        stateB: makeState(rtlB.anchors, { keyboardVisible: true, viewport: { width: 1200, height: 800 } }),
        scenario: 'keyboard',
      }).skipReason,
    ).toBe('viewport-width-changed');

    // Trailing 17th duplicate key (past MAX_ANCHOR_STABILITY_TARGETS=16) MUST still be flagged ambiguous!
    const anchors17 = Array.from({ length: MAX_ANCHOR_STABILITY_TARGETS }, (_, i) => ({
      stableKey: `k-${i}`,
      selector: `#k-${i}`,
      rect: box(20, 60 + i * 30, 80, 24),
    }));
    anchors17.push({ stableKey: 'k-0', selector: '#k-0-dup', rect: box(200, 60, 80, 24) });
    const dupRes = compareAnchorStability({
      stateA: makeState(anchors17),
      stateB: makeState(anchors17.slice(0, MAX_ANCHOR_STABILITY_TARGETS)),
    });
    expect(dupRes.ambiguousKeys).toContain('k-0');

    // Exact knife-edge tolerances for disclosure horizontal jump (15.5 clean vs 16.0 jump),
    // reverse vertical jump (-11.5 clean vs -12.0 with containerHeight growth +13), landmark tol (2.0 ok vs 2.5 skip)
    const knifeA = makeState([
      { stableKey: 'h155', selector: '#h155', roleKind: 'disclosure-toggle', rect: box(40, 100, 100, 36) },
      { stableKey: 'h160', selector: '#h160', roleKind: 'disclosure-toggle', rect: box(40, 160, 100, 36) },
      { stableKey: 'rev115', selector: '#rev115', roleKind: 'disclosure-toggle', rect: box(40, 220, 100, 36), containerHeight: 100 },
      { stableKey: 'rev120', selector: '#rev120', roleKind: 'disclosure-toggle', rect: box(40, 280, 100, 36), containerHeight: 100 },
    ]);
    const knifeB = makeState(
      [
        { stableKey: 'h155', selector: '#h155', roleKind: 'disclosure-toggle', rect: box(55.5, 98, 100, 36) },
        { stableKey: 'h160', selector: '#h160', roleKind: 'disclosure-toggle', rect: box(56, 98, 100, 36) },
        { stableKey: 'rev115', selector: '#rev115', roleKind: 'disclosure-toggle', rect: box(40, 208.5, 100, 36), containerHeight: 130 },
        { stableKey: 'rev120', selector: '#rev120', roleKind: 'disclosure-toggle', rect: box(40, 268, 100, 36), containerHeight: 113 },
      ],
      {
        landmarks: [
          baseLandmarks[0],
          { id: 'lm-nav', rect: box(122, 12, 200, 28) }, // diff = 2.0 <= LANDMARK_CONSISTENCY_TOLERANCE (2)
        ],
      },
    );
    const knifeRes = compareAnchorStability({ stateA: knifeA, stateB: knifeB, scenario: 'disclosure' });
    expect(knifeRes.state).toBe('measured');
    expect(knifeRes.drifts.map((d) => d.stableKey).sort()).toEqual(['h160', 'rev120']);

    // Validation guards: negative width & 34 landmarks capped at 32
    expect(() =>
      compareAnchorStability({
        stateA: makeState([{ stableKey: 'bad', selector: '#bad', rect: box(0, 0, -5, 20) }]),
        stateB: knifeB,
      }),
    ).toThrow(RangeError);
    const lm34 = Array.from({ length: 34 }, (_, i) => ({ id: `lm-${i}`, rect: box(i * 10, 0, 8, 8) }));
    const capLmRes = compareAnchorStability({
      stateA: makeState(rtlA.anchors, { landmarks: lm34 }),
      stateB: makeState(rtlA.anchors, { landmarks: lm34 }),
    });
    expect(capLmRes.landmarkCount).toBe(32);

    // Exact 16-target cap (18 unique anchors -> evaluatedAnchors === 16), landmark size change > 2 -> skip,
    // horizontal landmark translation dx=+20 deducted cleanly, & broken A' sets restoredVerified: false + restoration-failed
    const unique18 = Array.from({ length: 18 }, (_, i) => ({
      stableKey: `u-${i}`, selector: `#u-${i}`, roleKind: 'chrome-action' as const, rect: box(20, 40 + i * 25, 80, 20),
    }));
    const cap16Res = compareAnchorStability({ stateA: makeState(unique18), stateB: makeState(unique18) });
    expect(cap16Res.evaluatedAnchors).toBe(16);

    const lmResized = compareAnchorStability({
      stateA: rtlA,
      stateB: makeState(rtlB.anchors, {
        landmarks: [baseLandmarks[0], { id: 'lm-nav', rect: box(120, 12, 203, 28) }], // width +3 > 2
      }),
    });
    expect(lmResized.skipReason).toBe('insufficient-landmarks');

    // Non-zero horizontal landmark translation (+20, 0) deducted (btn-x clean) + broken A' sets restoredVerified: false on btn-drift
    const txA = makeState([
      { stableKey: 'btn-x', selector: '#btn-x', roleKind: 'chrome-action', rect: box(100, 12, 80, 32) },
      { stableKey: 'btn-drift', selector: '#btn-drift', roleKind: 'chrome-action', rect: box(200, 12, 80, 32) },
    ]);
    const txB = makeState(
      [
        { stableKey: 'btn-x', selector: '#btn-x', roleKind: 'chrome-action', rect: box(120, 12, 80, 32) },
        { stableKey: 'btn-drift', selector: '#btn-drift', roleKind: 'chrome-action', rect: box(230, 12, 80, 32) }, // net +10 > 4
      ],
      { landmarks: baseLandmarks.map((l) => ({ id: l.id, rect: box(l.rect.left + 20, l.rect.top, l.rect.width, l.rect.height) })) },
    );
    const txAPrimeBroken = makeState([
      { stableKey: 'btn-x', selector: '#btn-x', roleKind: 'chrome-action', rect: box(100, 12, 80, 32) },
      { stableKey: 'btn-drift', selector: '#btn-drift', roleKind: 'chrome-action', rect: box(207, 12, 80, 32) }, // 7 > 6 -> unverified, suppressed
    ]);
    const txAPrimeOk = makeState([
      { stableKey: 'btn-x', selector: '#btn-x', roleKind: 'chrome-action', rect: box(100, 12, 80, 32) },
      { stableKey: 'btn-drift', selector: '#btn-drift', roleKind: 'chrome-action', rect: box(206, 12, 80, 32) }, // 6 <= 6 -> restoredVerified
    ]);
    const txBrokenRes = compareAnchorStability({ stateA: txA, stateB: txB, stateAPrime: txAPrimeBroken });
    expect(txBrokenRes.verifiedTranslation).toEqual({ dx: 20, dy: 0 });
    expect(txBrokenRes.drifts).toEqual([]);
    const txOkRes = compareAnchorStability({ stateA: txA, stateB: txB, stateAPrime: txAPrimeOk });
    expect(txOkRes.drifts).toHaveLength(1);
    expect(txOkRes.drifts[0]).toMatchObject({ stableKey: 'btn-drift', classification: 'chrome-horizontal-jump', restoredVerified: true });
  });
});
