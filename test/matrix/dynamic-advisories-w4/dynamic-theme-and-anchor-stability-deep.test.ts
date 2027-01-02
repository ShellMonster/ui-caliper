import { describe, expect, it } from 'vitest';
import {
  ANCHOR_IN_PLACE_TOLERANCE,
  ANCHOR_VERTICAL_PUSH_HORIZONTAL_TOLERANCE,
  CHROME_ANCHOR_X_JUMP_THRESHOLD,
  compareAnchorStability,
  DISCLOSURE_HORIZONTAL_JUMP_THRESHOLD,
  DISCLOSURE_REVERSE_VERTICAL_JUMP_THRESHOLD,
  MAX_ANCHOR_STABILITY_TARGETS,
  type AnchorEdgeMode,
  type AnchorLandmark,
  type AnchorStateSnapshot,
  type AnchorTargetSnapshot,
} from '../../../src/core/dynamic/anchor-stability.js';
import {
  compareThemeSwitch,
  FROZEN_LIGHT_SURFACE_MIN_LUMINANCE,
  FROZEN_SURFACE_MAX_RGB_DELTA,
  MAX_DARK_CANVAS_LUMINANCE,
  MAX_RESTORATION_LUMINANCE_DRIFT,
  MAX_THEME_SWITCH_TARGETS,
  MIN_CONTRAST_REGRESSION_DROP,
  MIN_THEME_CANVAS_LUMINANCE_DROP,
  resolveThemeTargetStableKey,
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

function themeTarget(
  stableKey: string,
  overrides: Partial<ThemeStateTargetSummary> = {},
): ThemeStateTargetSummary {
  return {
    stableKey,
    atomId: `atom-${stableKey}`,
    selector: `#${stableKey.replace(/[^a-z0-9_-]/gi, '-')}`,
    kind: 'control',
    rect: box(20, 20, 140, 36),
    contrastRatio: 7.5,
    contrastPassed: true,
    bgRgb: [255, 255, 255],
    ...overrides,
  };
}

function themeSnap(
  scheme: 'light' | 'dark',
  canvasLuminance: number,
  targets: readonly ThemeStateTargetSummary[],
): ThemeStateSnapshot {
  return { scheme, unit: 'px', canvasLuminance, targets };
}

function anchorState(
  anchors: readonly AnchorTargetSnapshot[],
  overrides: Partial<AnchorStateSnapshot> = {},
): AnchorStateSnapshot {
  const landmarks: AnchorLandmark[] = [
    { id: 'lm-logo', rect: box(16, 12, 120, 32) },
    { id: 'lm-title', rect: box(160, 12, 240, 32) },
  ];
  return {
    viewport: { width: 390, height: 844 },
    direction: 'ltr',
    unit: 'px',
    landmarks,
    anchors,
    ...overrides,
  };
}

describe('dynamic theme-regression: caps, stable keys, validation, and all 4 classifications', () => {
  it('verifies resolveThemeTargetStableKey priority and MAX_THEME_SWITCH_TARGETS (32) truncation cap', () => {
    expect(MAX_THEME_SWITCH_TARGETS).toBe(32);
    expect(MIN_THEME_CANVAS_LUMINANCE_DROP).toBe(0.25);
    expect(MAX_DARK_CANVAS_LUMINANCE).toBe(0.3);
    expect(MAX_RESTORATION_LUMINANCE_DRIFT).toBe(0.2);
    expect(MIN_CONTRAST_REGRESSION_DROP).toBe(1.2);
    expect(FROZEN_LIGHT_SURFACE_MIN_LUMINANCE).toBe(0.7);
    expect(FROZEN_SURFACE_MAX_RGB_DELTA).toBe(15);

    expect(resolveThemeTargetStableKey({ testId: ' save ', selector: '#btn', domNodeId: 'n1' })).toBe('testId:save');
    expect(resolveThemeTargetStableKey({ testId: '  ', selector: ' #btn ', domNodeId: 'n1' })).toBe('sel:#btn');
    expect(resolveThemeTargetStableKey({ domNodeId: ' dom-7 ' })).toBe('dom:dom-7');
    expect(resolveThemeTargetStableKey({})).toBe('sel:unknown');

    // Supply 35 targets -> only first 32 evaluated
    const lightTargets: ThemeStateTargetSummary[] = [];
    const darkTargets: ThemeStateTargetSummary[] = [];
    for (let i = 0; i < 35; i++) {
      const k = `sel:#t-${String(i).padStart(2, '0')}`;
      lightTargets.push(themeTarget(k, { contrastRatio: 8.0, bgRgb: [255, 255, 255] }));
      darkTargets.push(themeTarget(k, { contrastRatio: 8.0, bgRgb: [24, 24, 28] }));
    }
    const res = compareThemeSwitch({
      coldLight: themeSnap('light', 0.95, lightTargets),
      liveDark: themeSnap('dark', 0.05, darkTargets),
      lang: 'en',
    });
    expect(res.state).toBe('measured');
    expect(res.evaluatedTargets).toBe(32);
    expect(res.affectsScore).toBe(false);
    expect(res.affectsGate).toBe(false);
  });

  it('rejects getters/accessors, non-plain objects, and invalid numeric fields', () => {
    const withGetter = Object.defineProperty(
      { scheme: 'light', unit: 'px', targets: [] },
      'canvasLuminance',
      { get: () => 0.9, enumerable: true },
    );
    expect(() =>
      compareThemeSwitch({
        coldLight: withGetter as unknown as ThemeStateSnapshot,
        liveDark: themeSnap('dark', 0.05, []),
      }),
    ).toThrow(TypeError);

    expect(() =>
      compareThemeSwitch({
        coldLight: themeSnap('light', 1.5, []),
        liveDark: themeSnap('dark', 0.05, []),
      }),
    ).toThrow(RangeError);

    expect(() =>
      compareThemeSwitch({
        coldLight: themeSnap('light', 0.9, [themeTarget('sel:#a', { bgRgb: [300, 0, 0] })]),
        liveDark: themeSnap('dark', 0.05, []),
      }),
    ).toThrow(RangeError);
  });

  it('enforces skip reasons (dark-scheme-unsupported, restoration-failed, insufficient-targets) and all regression/frozen classifications', () => {
    // dark-scheme-unsupported: canvasDelta = 0.24 < 0.25
    const noDark = compareThemeSwitch({
      coldLight: themeSnap('light', 0.5, [themeTarget('sel:#a')]),
      liveDark: themeSnap('dark', 0.26, [themeTarget('sel:#a')]),
    });
    expect(noDark.state).toBe('skipped');
    expect(noDark.skipReason).toBe('dark-scheme-unsupported');

    // restoration-failed: |restored - coldLight| = 0.25 > 0.20
    const badRestore = compareThemeSwitch({
      coldLight: themeSnap('light', 0.95, [themeTarget('sel:#a')]),
      liveDark: themeSnap('dark', 0.05, [themeTarget('sel:#a')]),
      restoredLight: themeSnap('light', 0.7, [themeTarget('sel:#a')]),
    });
    expect(badRestore.state).toBe('skipped');
    expect(badRestore.skipReason).toBe('restoration-failed');

    // insufficient-targets: disabled targets excluded
    const noTargets = compareThemeSwitch({
      coldLight: themeSnap('light', 0.95, [themeTarget('sel:#dis', { isDisabled: true })]),
      liveDark: themeSnap('dark', 0.05, [themeTarget('sel:#dis', { isDisabled: true })]),
    });
    expect(noTargets.state).toBe('skipped');
    expect(noTargets.skipReason).toBe('insufficient-targets');

    // Full A / B / A' / C classification matrix:
    // 1. live-only: A=7.5(pass), B=2.4(fail, drop=5.1>=1.2), A'=7.4(pass), C=7.1(pass) -> live-switch-only-regression
    // 2. inherent: A=7.5(pass), B=2.2(fail), A'=7.5(pass), C=2.3(fail) -> dark-theme-inherent-failure
    // 3. unverified-suppressed-by-restore: A=7.5(pass), B=2.2(fail), A'=2.1(fail) -> suppressed!
    // 4. frozen-surface: bg=[255,255,255] in A & B, coldDark=[20,20,24] -> frozen-light-surface
    // 5. intentional-light-island: bg=[255,255,255] in A, B, AND C -> NOT frozen!
    // 6. small-drop: A=4.8(pass), B=3.9(fail, drop=0.9 < 1.2) -> NOT regression!
    const res = compareThemeSwitch({
      lang: 'en',
      coldLight: themeSnap('light', 0.96, [
        themeTarget('sel:#live-only', { contrastRatio: 7.5, bgRgb: [255, 255, 255] }),
        themeTarget('sel:#inherent', { contrastRatio: 7.5, bgRgb: [255, 255, 255] }),
        themeTarget('sel:#bad-restore', { contrastRatio: 7.5, bgRgb: [255, 255, 255] }),
        themeTarget('sel:#frozen', { contrastRatio: 7.5, bgRgb: [255, 255, 255] }),
        themeTarget('sel:#island', { contrastRatio: 7.5, bgRgb: [255, 255, 255] }),
        themeTarget('sel:#small-drop', { contrastRatio: 4.8, bgRgb: [255, 255, 255] }),
      ]),
      liveDark: themeSnap('dark', 0.04, [
        themeTarget('sel:#live-only', { contrastRatio: 2.4, contrastPassed: false, contrastFailed: true, bgRgb: [30, 30, 34] }),
        themeTarget('sel:#inherent', { contrastRatio: 2.2, contrastPassed: false, contrastFailed: true, bgRgb: [30, 30, 34] }),
        themeTarget('sel:#bad-restore', { contrastRatio: 2.2, contrastPassed: false, contrastFailed: true, bgRgb: [30, 30, 34] }),
        themeTarget('sel:#frozen', { contrastRatio: 7.5, bgRgb: [252, 252, 252] }),
        themeTarget('sel:#island', { contrastRatio: 7.5, bgRgb: [252, 252, 252] }),
        themeTarget('sel:#small-drop', { contrastRatio: 3.9, contrastPassed: false, contrastFailed: true, bgRgb: [30, 30, 34] }),
      ]),
      restoredLight: themeSnap('light', 0.96, [
        themeTarget('sel:#live-only', { contrastRatio: 7.4, contrastPassed: true, bgRgb: [255, 255, 255] }),
        themeTarget('sel:#inherent', { contrastRatio: 7.5, contrastPassed: true, bgRgb: [255, 255, 255] }),
        themeTarget('sel:#bad-restore', { contrastRatio: 2.1, contrastPassed: false, contrastFailed: true, bgRgb: [255, 255, 255] }),
        themeTarget('sel:#frozen', { contrastRatio: 7.5, contrastPassed: true, bgRgb: [255, 255, 255] }),
        themeTarget('sel:#island', { contrastRatio: 7.5, contrastPassed: true, bgRgb: [255, 255, 255] }),
        themeTarget('sel:#small-drop', { contrastRatio: 4.8, contrastPassed: true, bgRgb: [255, 255, 255] }),
      ]),
      coldDark: themeSnap('dark', 0.04, [
        themeTarget('sel:#live-only', { contrastRatio: 7.1, contrastPassed: true, bgRgb: [24, 24, 28] }),
        themeTarget('sel:#inherent', { contrastRatio: 2.3, contrastPassed: false, contrastFailed: true, bgRgb: [24, 24, 28] }),
        themeTarget('sel:#bad-restore', { contrastRatio: 7.5, contrastPassed: true, bgRgb: [24, 24, 28] }),
        themeTarget('sel:#frozen', { contrastRatio: 7.5, contrastPassed: true, bgRgb: [20, 20, 24] }),
        themeTarget('sel:#island', { contrastRatio: 7.5, contrastPassed: true, bgRgb: [250, 250, 250] }),
        themeTarget('sel:#small-drop', { contrastRatio: 7.5, contrastPassed: true, bgRgb: [24, 24, 28] }),
      ]),
    });

    expect(res.state).toBe('measured');
    expect(res.summary.liveSwitchOnlyCount).toBe(1);
    expect(res.summary.darkThemeInherentCount).toBe(1);
    expect(res.summary.unverifiedRegressionCount).toBe(0);
    expect(res.summary.frozenSurfaceCount).toBe(1);
    expect(res.regressions.find((r) => r.stableKey === 'sel:#live-only')!.classification).toBe('live-switch-only-regression');
    expect(res.regressions.find((r) => r.stableKey === 'sel:#inherent')!.classification).toBe('dark-theme-inherent-failure');
    expect(res.frozenSurfaces.map((f) => f.stableKey)).toEqual(['sel:#frozen']);
  });
});

describe('dynamic anchor-stability: caps, trailing duplicates, keyboard exemption vs chrome jump, and RTL edges', () => {
  it('enforces MAX_ANCHOR_STABILITY_TARGETS (16) while detecting trailing duplicate key at index 16 (MAX_RAW_ANCHOR_SCAN=256)', () => {
    expect(MAX_ANCHOR_STABILITY_TARGETS).toBe(16);
    expect(ANCHOR_IN_PLACE_TOLERANCE).toBe(6);
    expect(ANCHOR_VERTICAL_PUSH_HORIZONTAL_TOLERANCE).toBe(8);
    expect(CHROME_ANCHOR_X_JUMP_THRESHOLD).toBe(4);
    expect(DISCLOSURE_HORIZONTAL_JUMP_THRESHOLD).toBe(16);
    expect(DISCLOSURE_REVERSE_VERTICAL_JUMP_THRESHOLD).toBe(12);

    const anchorsA: AnchorTargetSnapshot[] = [];
    const anchorsB: AnchorTargetSnapshot[] = [];
    for (let i = 0; i < 16; i++) {
      const k = `k-${String(i).padStart(2, '0')}`;
      anchorsA.push({ stableKey: k, selector: `#${k}`, rect: box(20, 80 + i * 40, 100, 32) });
      anchorsB.push({ stableKey: k, selector: `#${k}`, rect: box(20, 80 + i * 40, 100, 32) });
    }
    // 17th entry (index 16) duplicates k-00 -> MUST be caught as ambiguous instead of silently truncated away!
    anchorsA.push({ stableKey: 'k-00', selector: '#k-00-dup', rect: box(200, 80, 100, 32) });
    // 18th entry is a distinct 17th unique key beyond MAX_ANCHOR_STABILITY_TARGETS (16) -> capped out
    anchorsA.push({ stableKey: 'k-16-overflow', selector: '#k-16', rect: box(20, 740, 100, 32) });
    anchorsB.push({ stableKey: 'k-16-overflow', selector: '#k-16', rect: box(160, 740, 100, 32) });

    const res = compareAnchorStability({
      stateA: anchorState(anchorsA),
      stateB: anchorState(anchorsB),
      lang: 'en',
    });
    expect(res.state).toBe('measured');
    expect(res.ambiguousKeys).toEqual(['k-00']);
    // 15 unique keys evaluated (16 cap minus the duplicated k-00; k-16-overflow beyond 16 cap not evaluated)
    expect(res.evaluatedAnchors).toBe(15);
    expect(res.drifts).toEqual([]);
  });

  it('keyboard scenario: exempts bottom fixed bar vertical lift (deltaV=-280, deltaU=0) while catching top nav horizontal jump (|deltaU|=5 > 4)', () => {
    const res = compareAnchorStability({
      scenario: 'keyboard',
      lang: 'en',
      stateA: anchorState(
        [
          { stableKey: 'bottom-submit', selector: '#bottom-submit', roleKind: 'chrome-action', rect: box(16, 780, 358, 48) },
          { stableKey: 'top-save', selector: '#top-save', roleKind: 'chrome-action', rect: box(310, 12, 64, 32) },
        ],
        { keyboardVisible: false },
      ),
      stateB: anchorState(
        [
          // Bottom action bar moves straight UP by 280px when software keyboard opens -> 0 horizontal drift -> LEGAL!
          { stableKey: 'bottom-submit', selector: '#bottom-submit', roleKind: 'chrome-action', rect: box(16, 500, 358, 48) },
          // Top chrome action unexpectedly jumps horizontally by +5px (> 4px threshold) -> MUST FIRE!
          { stableKey: 'top-save', selector: '#top-save', roleKind: 'chrome-action', rect: box(315, 12, 64, 32) },
        ],
        { keyboardVisible: true },
      ),
    });

    expect(res.state).toBe('measured');
    expect(res.evaluatedAnchors).toBe(2);
    expect(res.drifts).toHaveLength(1);
    expect(res.drifts[0].stableKey).toBe('top-save');
    expect(res.drifts[0].classification).toBe('chrome-horizontal-jump');
    expect(res.drifts[0].deltaU).toBe(5);
    expect(res.affectsScore).toBe(false);
    expect(res.affectsGate).toBe(false);

    // Keyboard scenario skips when viewport width changes > 1
    const widthChanged = compareAnchorStability({
      scenario: 'keyboard',
      stateA: anchorState([], { viewport: { width: 390, height: 844 }, keyboardVisible: false }),
      stateB: anchorState([], { viewport: { width: 410, height: 560 }, keyboardVisible: true }),
    });
    expect(widthChanged.state).toBe('skipped');
    expect(widthChanged.skipReason).toBe('viewport-width-changed');
  });

  it('verifies landmark translation skips, RTL logical edge modes, legal vertical push-down, and reverse jump with container growth', () => {
    // Insufficient landmarks (< 2)
    const noLm = compareAnchorStability({
      stateA: anchorState([], { landmarks: [{ id: 'only-one', rect: box(0, 0, 100, 30) }] }),
      stateB: anchorState([], { landmarks: [{ id: 'only-one', rect: box(0, 0, 100, 30) }] }),
    });
    expect(noLm.state).toBe('skipped');
    expect(noLm.skipReason).toBe('insufficient-landmarks');

    // Inconsistent landmark translation (lm-1 shifts 0, lm-2 shifts +40)
    const badLm = compareAnchorStability({
      stateA: anchorState([], {
        landmarks: [
          { id: 'lm-1', rect: box(0, 0, 100, 30) },
          { id: 'lm-2', rect: box(200, 0, 100, 30) },
        ],
      }),
      stateB: anchorState([], {
        landmarks: [
          { id: 'lm-1', rect: box(0, 0, 100, 30) },
          { id: 'lm-2', rect: box(240, 0, 100, 30) },
        ],
      }),
    });
    expect(badLm.state).toBe('skipped');
    expect(badLm.skipReason).toBe('inconsistent-landmark-translation');

    // RTL logical edges & disclosure scenarios:
    // - pure vertical push-down (deltaV = +90, |deltaU| = 8) -> allowed
    // - reverse vertical jump (deltaV = -12) with containerHeight growth (+20 > 12) -> fires disclosure-cross-axis-jump!
    // - explicit 'end' edge in RTL checks rect.left with dirSign = -1
    const edgeModes: readonly AnchorEdgeMode[] = ['start', 'end', 'center', 'left', 'right'];
    const rtlA: AnchorTargetSnapshot[] = edgeModes.map((edge, idx) => ({
      stableKey: `edge-${edge}`,
      selector: `#edge-${edge}`,
      roleKind: 'disclosure-toggle',
      anchorEdge: edge,
      rect: box(100, 100 + idx * 50, 80, 32),
      containerHeight: 120,
    }));
    const rtlB: AnchorTargetSnapshot[] = [
      // 'start' in RTL = rect.right (180 -> 172 => deltaU = (172-180)*(-1) = +8), deltaV = +90 -> LEGAL vertical push-down!
      { ...rtlA[0], rect: box(92, 190, 80, 32) },
      // 'end' in RTL = rect.left (100 -> 80 => deltaU = (80-100)*(-1) = +20 >= 16) -> DRIFT!
      { ...rtlA[1], rect: box(80, 150, 80, 32) },
      // 'center' moves in-place (deltaU = 4, deltaV = -4) -> LEGAL in-place!
      { ...rtlA[2], rect: box(96, 196, 80, 32) },
      // 'left' stays in place on X, jumps UP by -12 with containerHeight +20 (> 12) -> DRIFT!
      { ...rtlA[3], rect: box(100, 238, 80, 32), containerHeight: 140 },
      // 'right' jumps by -18px -> DRIFT!
      { ...rtlA[4], rect: box(118, 300, 80, 32) },
    ];

    const rtlRes = compareAnchorStability({
      scenario: 'disclosure',
      lang: 'en',
      stateA: anchorState(rtlA, { direction: 'rtl' }),
      stateB: anchorState(rtlB, { direction: 'rtl' }),
      stateAPrime: anchorState(rtlA, { direction: 'rtl' }),
    });
    expect(rtlRes.state).toBe('measured');
    expect(rtlRes.direction).toBe('rtl');
    expect(rtlRes.drifts.map((d) => d.stableKey)).toEqual(['edge-end', 'edge-left', 'edge-right']);
    expect(rtlRes.drifts[0].deltaU).toBe(20);
    expect(rtlRes.drifts[0].restoredVerified).toBe(true);
    expect(rtlRes.drifts[1].deltaV).toBe(-12);
    expect(rtlRes.drifts[1].classification).toBe('disclosure-cross-axis-jump');
  });
});
