import { describe, expect, it } from 'vitest';
import {
  compareStates,
  mergeDynamicComparisonResults,
  type StateComparisonResult,
} from '../../../src/core/dynamic/compare.js';
import type { AnchorStabilityComparison } from '../../../src/core/dynamic/anchor-stability.js';
import type { FocusProbeEvaluation } from '../../../src/core/dynamic/focus.js';
import type { LockShiftSnapshot } from '../../../src/core/dynamic/lock-shift.js';
import {
  analyzeResponsiveSweep,
  buildResponsiveSweepWidths,
  detectSweepCrushesInTriple,
  detectSweepFractures,
  MAX_ADJACENT_SWEEP_SUMMARIES,
  MAX_SWEEP_ATOM_SUMMARIES,
  MAX_SWEEP_COLLISION_PAIRS,
  MAX_SWEEP_WIDTHS,
  SlidingSweepWindow,
  STANDARD_SWEEP_WIDTHS,
  type SweepAtomSummary,
  type SweepWidthSummary,
} from '../../../src/core/dynamic/sweep.js';
import {
  detectSweepNarrowDegradations,
  detectSweepTypographyScaling,
  SWEEP_TRUNCATION_ROLES,
  type SweepCollisionPair,
  type SweepTypographyTrackWidth,
} from '../../../src/core/dynamic/sweep-diagnostics.js';
import type { ThemeSwitchComparison } from '../../../src/core/dynamic/theme-regression.js';
import type { VisualAtom } from '../../../src/core/types/atom.js';
import type { BoxRect } from '../../../src/core/types/bounds.js';

function rect(left: number, top: number, width: number, height: number): BoxRect {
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

function sweepAtom(
  identity: string,
  r: BoxRect,
  overrides: Partial<SweepAtomSummary> = {},
): SweepAtomSummary {
  return {
    identity,
    selector: `#${identity}`,
    kind: 'control',
    rect: r,
    ...overrides,
  };
}

function sweepSummary(
  width: number,
  overrides: Partial<SweepWidthSummary> = {},
): SweepWidthSummary {
  return {
    width,
    height: 900,
    findingCount: 0,
    overflowFindingCount: 0,
    collisionFindingCount: 0,
    horizontalOverflowPx: 0,
    gridScore: 100,
    atoms: [],
    ...overrides,
  };
}

function makeLockSnap(scrollbarWidthPx: number, leftShift: number, bodyOverflowY = 'visible'): LockShiftSnapshot {
  return {
    url: 'https://example.test/app',
    innerWidth: 1280,
    innerHeight: 800,
    clientWidth: 1280 - scrollbarWidthPx,
    scrollbarWidthPx,
    scrollX: 0,
    scrollY: 0,
    direction: 'ltr',
    rootScrollbarGutter: 'auto',
    rootOverflowY: 'visible',
    bodyOverflowY,
    landmarks: [
      { selector: 'header', role: 'banner', tag: 'header', position: 'static', rect: rect(leftShift, 0, 1000, 64) },
      { selector: 'main', role: 'main', tag: 'main', position: 'static', rect: rect(leftShift, 64, 1000, 700) },
    ],
  };
}

function headingAtom(id: string, level: number, fontSizePx: number, top: number): VisualAtom {
  return {
    id,
    kind: 'heading',
    subKind: 'heading',
    tag: `h${level}`,
    headingLevel: level,
    fontSizePx,
    label: `Heading ${id}`,
    selector: `#${id}`,
    regionId: 'main',
    directParentId: 'sec-1',
    ancestorAtomIds: ['sec-1'],
    rect: rect(24, top, 300, fontSizePx + 8),
  };
}

describe('dynamic compareStates & mergeDynamicComparisonResults multi-state accounting', () => {
  it('returns empty non-scoring baseline on empty input and counts all 8 observation channels accurately', () => {
    const empty = compareStates({});
    expect(empty.affectsScore).toBe(false);
    expect(empty.affectsGate).toBe(false);
    expect(empty.headingInversions).toEqual([]);
    expect(empty.gridHoles).toEqual([]);
    expect(empty.totalObservations).toBe(0);
    expect(empty.transientChromeOcclusions).toBeUndefined();

    const focusClean: FocusProbeEvaluation = {
      selector: '#ok',
      state: 'verified-clean',
      baselineDriftPixels: 0,
      baselineDriftRatio: 0,
      changedPixels: 120,
      changedAreaCssPx2: 120,
      highContrastAreaCssPx2: 120,
      requiredAreaCssPx2: 100,
      visibleFraction: 1,
      clippedEdges: [],
      referenceItems: [],
    };
    const focusClipped: FocusProbeEvaluation = {
      ...focusClean,
      selector: '#clipped',
      state: 'clipped',
      clippedEdges: ['right'],
    };
    const skippedTheme: ThemeSwitchComparison = {
      affectsScore: false,
      affectsGate: false,
      state: 'skipped',
      skipReason: 'dark-scheme-unsupported',
      canvasLuminanceLight: 0.98,
      canvasLuminanceLiveDark: 0.95,
      canvasLuminanceDelta: 0.03,
      evaluatedTargets: 0,
      ambiguousKeys: [],
      regressions: [],
      frozenSurfaces: [],
      summary: {
        liveSwitchOnlyCount: 0,
        darkThemeInherentCount: 0,
        unverifiedRegressionCount: 0,
        frozenSurfaceCount: 0,
        ambiguousCount: 0,
      },
      message: 'skipped',
    };
    const measuredAnchor: AnchorStabilityComparison = {
      affectsScore: false,
      affectsGate: false,
      state: 'measured',
      unit: 'px',
      direction: 'ltr',
      landmarkCount: 2,
      verifiedTranslation: { dx: 0, dy: 0 },
      evaluatedAnchors: 1,
      ambiguousKeys: [],
      drifts: [
        {
          stableKey: 'testId:toggle',
          selector: '#toggle',
          roleKind: 'disclosure-toggle',
          anchorEdge: 'start',
          classification: 'disclosure-cross-axis-jump',
          deltaU: 48,
          deltaV: -20,
          rawDeltaU: 48,
          rawDeltaV: -20,
          minEdgeDeltaX: 48,
          message: 'jump',
        },
      ],
      message: '1 drift',
    };

    const full = compareStates({
      lang: 'en',
      atoms: [
        headingAtom('h1-a', 1, 18, 20),
        headingAtom('h2-a', 2, 26, 70),
      ],
      lockShift: {
        before: makeLockSnap(15, 100),
        open: makeLockSnap(0, 107.5, 'hidden'),
        restored: makeLockSnap(15, 100),
      },
      focusEvaluations: [focusClean, focusClipped],
      themeSwitch: skippedTheme,
      anchorStability: measuredAnchor,
      transientChromeOcclusions: [
        {
          bannerSelector: '#toast',
          bannerLabel: 'Saved',
          bannerRect: rect(0, 0, 200, 40),
          chromeSelector: '#submit',
          chromeLabel: 'Submit',
          chromeAtomId: 'btn-1',
          chromeKind: 'bottom-bar',
          chromeRect: rect(10, 10, 100, 40),
          overlapRect: rect(10, 10, 100, 30),
          overlapRatio: 0.45,
          overlapDepthPx: 30,
          visuallyOccluded: true,
          hitIntercepted: true,
          sameFrameVerified: true,
        },
      ],
    });

    expect(full.affectsScore).toBe(false);
    expect(full.affectsGate).toBe(false);
    expect(full.headingInversions).toHaveLength(1);
    expect(full.lockShift!.detected).toBe(true);
    // 1 headingInversion + 1 lockShift + 1 clipped focus + 0 skipped theme + 1 anchor drift + 1 transient occlusion = 5
    expect(full.totalObservations).toBe(5);
  });

  it('mergeDynamicComparisonResults overlays patches onto base while preserving base structural counts and non-scoring contract', () => {
    const base: StateComparisonResult = compareStates({
      atoms: [headingAtom('h2', 2, 16, 10), headingAtom('h3', 3, 22, 60)],
    });
    expect(base.totalObservations).toBe(1);

    const measuredTheme: ThemeSwitchComparison = {
      affectsScore: false,
      affectsGate: false,
      state: 'measured',
      canvasLuminanceLight: 0.96,
      canvasLuminanceLiveDark: 0.04,
      canvasLuminanceDelta: 0.92,
      evaluatedTargets: 2,
      ambiguousKeys: [],
      regressions: [
        {
          stableKey: 'sel:#cta',
          selector: '#cta',
          classification: 'live-switch-only-regression',
          lightContrastRatio: 7.2,
          liveDarkContrastRatio: 2.1,
          contrastThreshold: 4.5,
          contrastDrop: 5.1,
          message: 'reg',
        },
      ],
      frozenSurfaces: [
        {
          stableKey: 'sel:#panel',
          selector: '#panel',
          classification: 'frozen-light-surface',
          bgRgbLight: [255, 255, 255],
          bgRgbLiveDark: [252, 252, 252],
          bgRgbDelta: 5.2,
          message: 'frozen',
        },
      ],
      summary: {
        liveSwitchOnlyCount: 1,
        darkThemeInherentCount: 0,
        unverifiedRegressionCount: 0,
        frozenSurfaceCount: 1,
        ambiguousCount: 0,
      },
      message: 'measured',
    };

    const merged = mergeDynamicComparisonResults(base, {
      themeSwitch: measuredTheme,
      transientChromeOcclusions: [],
    });
    expect(merged.affectsScore).toBe(false);
    expect(merged.affectsGate).toBe(false);
    expect(merged.headingInversions).toHaveLength(1);
    expect(merged.transientChromeOcclusions).toBeUndefined();
    // 1 heading + 1 theme regression + 1 frozen surface = 3
    expect(merged.totalObservations).toBe(3);

    // Merging onto undefined base works cleanly
    const fromUndefined = mergeDynamicComparisonResults(undefined, { themeSwitch: measuredTheme });
    expect(fromUndefined.headingInversions).toEqual([]);
    expect(fromUndefined.totalObservations).toBe(2);
  });
});

describe('dynamic sweep & sweep-diagnostics: caps, planned vs actual width, hero exemption, and degradation pairs', () => {
  it('verifies sweep constants, SlidingSweepWindow capacity=3, and buildResponsiveSweepWidths deduplication/clamping', () => {
    expect(MAX_SWEEP_ATOM_SUMMARIES).toBe(128);
    expect(MAX_SWEEP_COLLISION_PAIRS).toBe(64);
    expect(MAX_SWEEP_WIDTHS).toBe(12);
    expect(MAX_ADJACENT_SWEEP_SUMMARIES).toBe(3);
    expect(STANDARD_SWEEP_WIDTHS).toEqual([1440, 1280, 1024, 768, 430, 375, 320]);

    const widths = buildResponsiveSweepWidths([1023, 1025, 767, 769, 600, 601, 500, 150, 9999, 768, 600.5]);
    expect(widths).toHaveLength(12);
    expect(widths[0]).toBe(1440);
    expect(widths[widths.length - 1]).toBe(320);
    expect(widths).not.toContain(150);
    expect(widths).not.toContain(9999);
    expect(widths).not.toContain(600.5);
    // Strict descending order
    for (let i = 1; i < widths.length; i++) {
      expect(widths[i - 1]).toBeGreaterThan(widths[i]);
    }

    const win = new SlidingSweepWindow();
    win.push(sweepSummary(1440));
    win.push(sweepSummary(1024));
    win.push(sweepSummary(768));
    win.push(sweepSummary(375));
    expect(win.current().map((s) => s.width)).toEqual([1024, 768, 375]);
    win.clear();
    expect(win.current()).toEqual([]);
  });

  it('handles >128 atoms, >64 collision pairs, plannedWidth != actualLayoutWidth, and truncated propagation', () => {
    const manyWideAtoms: SweepAtomSummary[] = [];
    const manyNarrowAtoms: SweepAtomSummary[] = [];
    const widePairs: SweepCollisionPair[] = [];
    const narrowPairs: SweepCollisionPair[] = [];

    // 140 atoms (> MAX_SWEEP_ATOM_SUMMARIES = 128)
    for (let i = 0; i < 140; i++) {
      const id = `item-${String(i).padStart(3, '0')}`;
      // First 70 pairs ALREADY collide at wide frame (even if widePairs capped at 64!)
      if (i < 70) {
        const y = i * 40;
        manyWideAtoms.push(sweepAtom(`${id}-a`, rect(10, y, 80, 30)));
        manyWideAtoms.push(sweepAtom(`${id}-b`, rect(60, y, 80, 30))); // overlaps [60..90]
        manyNarrowAtoms.push(sweepAtom(`${id}-a`, rect(10, y, 80, 30)));
        manyNarrowAtoms.push(sweepAtom(`${id}-b`, rect(60, y, 80, 30)));
        if (i < MAX_SWEEP_COLLISION_PAIRS) {
          widePairs.push({ idA: `${id}-a`, idB: `${id}-b`, selectorA: `#${id}-a`, selectorB: `#${id}-b` });
        }
        narrowPairs.push({ idA: `${id}-a`, idB: `${id}-b`, selectorA: `#${id}-a`, selectorB: `#${id}-b` });
      } else if (i === 70) {
        // Pair 70 is truly disjoint at wide frame, collides at narrow frame -> MUST be reported!
        manyWideAtoms.push(sweepAtom('new-a', rect(10, 3000, 80, 30)));
        manyWideAtoms.push(sweepAtom('new-b', rect(120, 3000, 80, 30)));
        manyNarrowAtoms.push(sweepAtom('new-a', rect(10, 3000, 80, 30)));
        manyNarrowAtoms.push(sweepAtom('new-b', rect(60, 3000, 80, 30)));
        narrowPairs.push({ idA: 'new-b', idB: 'new-a', selectorA: '#new-b', selectorB: '#new-a' });
      }
    }

    const wide = sweepSummary(1024, {
      plannedWidth: 1024,
      actualLayoutWidth: 1008, // planned vs actual mismatch tolerance
      truncated: true,
      atoms: manyWideAtoms,
      collisionPairs: widePairs,
    });
    const narrow = sweepSummary(375, {
      plannedWidth: 375,
      actualLayoutWidth: 360,
      atoms: manyNarrowAtoms,
      collisionPairs: narrowPairs,
    });

    const result = analyzeResponsiveSweep([narrow, wide], 'en');
    expect(result.truncated).toBe(true);
    expect(result.widthsEvaluated).toEqual([1024, 375]);
    const collisions = (result.degradations ?? []).filter((d) => d.kind === 'breakpoint-inline-collision');
    // Only the genuinely new collision ('new-a', 'new-b') fires — pairs 64..69 that were truncated from widePairs
    // are verified via wide rect intersection and do NOT false-fire!
    expect(collisions).toHaveLength(1);
    expect(collisions[0].idA).toBe('new-a');
    expect(collisions[0].idB).toBe('new-b');
    expect(collisions[0].affectsScore).toBe(false);
    expect(collisions[0].affectsGate).toBe(false);
  });

  it('exempts isHeroLike display headlines on tablet overscale while flagging section-heading >= 1.18x above phone and desktop', () => {
    const tracks: SweepTypographyTrackWidth[] = [
      {
        width: 1440,
        atoms: [
          { identity: 'hero-h1', selector: 'h1.hero', role: 'page-title', fontSizePx: 40, isHeroLike: true },
          { identity: 'sec-h2', selector: 'h2.sec', role: 'section-heading', fontSizePx: 22 },
          { identity: 'monotone-h2', selector: 'h2.ok', role: 'section-heading', fontSizePx: 28 },
        ],
      },
      {
        width: 768,
        atoms: [
          { identity: 'hero-h1', selector: 'h1.hero', role: 'page-title', fontSizePx: 52, isHeroLike: true },
          { identity: 'sec-h2', selector: 'h2.sec', role: 'section-heading', fontSizePx: 23.6 }, // 23.6 / 20 = 1.18x AND > 22
          { identity: 'monotone-h2', selector: 'h2.ok', role: 'section-heading', fontSizePx: 26 }, // <= desktop 28 -> clean
        ],
      },
      {
        width: 375,
        atoms: [
          { identity: 'hero-h1', selector: 'h1.hero', role: 'page-title', fontSizePx: 32, isHeroLike: true },
          { identity: 'sec-h2', selector: 'h2.sec', role: 'section-heading', fontSizePx: 20 },
          { identity: 'monotone-h2', selector: 'h2.ok', role: 'section-heading', fontSizePx: 20 },
        ],
      },
    ];

    const findings = detectSweepTypographyScaling(tracks, 'en');
    const overscales = findings.filter((f) => f.reason === 'tablet-overscale');
    expect(overscales).toHaveLength(1);
    expect(overscales[0].identity).toBe('sec-h2');
    expect(overscales[0].role).toBe('section-heading');
    expect(overscales[0].tabletFontSize).toBe(23.6);
    expect(overscales[0].desktopFontSize).toBe(22);
    expect(overscales[0].phoneFontSize).toBe(20);
    expect(overscales[0].affectsScore).toBe(false);
  });

  it('detects breakpoint-new-truncation (role-gated), RTL left-edge clip, horizontal scroll exemption, and missed-downscale fallback', () => {
    expect(SWEEP_TRUNCATION_ROLES.has('button-solid')).toBe(true);
    expect(SWEEP_TRUNCATION_ROLES.has('body-prose')).toBe(false);

    const wide = sweepSummary(1024, {
      atoms: [
        sweepAtom('btn-1', rect(10, 10, 140, 36), { role: 'button-solid', isEllipsisTruncated: false }),
        sweepAtom('body-1', rect(10, 60, 400, 24), { role: 'body-prose', isEllipsisTruncated: false }),
        sweepAtom('rtl-tag', rect(10, 100, 120, 28), { isRtl: true, rightClipOverflowPx: 0 }),
        sweepAtom('scroll-chip', rect(10, 140, 120, 28), { rightClipOverflowPx: 0, hasHorizontalScrollAncestor: true }),
      ],
    });
    const narrow = sweepSummary(320, {
      atoms: [
        sweepAtom('btn-1', rect(10, 10, 80, 36), { role: 'button-solid', isEllipsisTruncated: true, ellipsisOverflowPx: 14 }),
        sweepAtom('body-1', rect(10, 60, 200, 24), { role: 'body-prose', isEllipsisTruncated: true, ellipsisOverflowPx: 20 }),
        sweepAtom('rtl-tag', rect(10, 100, 120, 28), { isRtl: true, rightClipOverflowPx: 8.5 }),
        sweepAtom('scroll-chip', rect(10, 140, 120, 28), { rightClipOverflowPx: 12, hasHorizontalScrollAncestor: true }),
      ],
    });

    const seen = new Set<string>();
    const degradations = detectSweepNarrowDegradations(wide, narrow, seen, 'zh');
    expect(degradations).toHaveLength(2);
    const trunc = degradations.find((d) => d.kind === 'breakpoint-new-truncation');
    const clip = degradations.find((d) => d.kind === 'breakpoint-right-edge-clip');
    expect(trunc).toBeDefined();
    expect(trunc!.identity).toBe('btn-1');
    expect(clip).toBeDefined();
    if (!clip || clip.kind !== 'breakpoint-right-edge-clip') {
      throw new Error('Expected breakpoint-right-edge-clip degradation');
    }
    expect(clip.identity).toBe('rtl-tag');
    expect(clip.edge).toBe('left');
    expect(clip.overflowPx).toBe(8.5);

    // Role-level missed-downscale fallback when atom IDs differ across widths (offline native snapshots)
    const fallbackTracks: SweepTypographyTrackWidth[] = [
      {
        width: 430,
        atoms: [
          { identity: 'w-t1', selector: 'h1', role: 'page-title', fontSizePx: 28 },
          { identity: 'w-h2', selector: 'h2', role: 'section-heading', fontSizePx: 20 },
          { identity: 'w-btn', selector: 'button', role: 'button-solid', fontSizePx: 16 },
        ],
      },
      {
        width: 320,
        atoms: [
          { identity: 'n-t1', selector: 'h1', role: 'page-title', fontSizePx: 22 },
          { identity: 'n-h2', selector: 'h2', role: 'section-heading', fontSizePx: 16 },
          { identity: 'n-btn', selector: 'button', role: 'button-solid', fontSizePx: 16 }, // frozen while 2 peer roles shrank!
        ],
      },
    ];
    const downscales = detectSweepTypographyScaling(fallbackTracks, 'en');
    expect(downscales).toHaveLength(1);
    expect(downscales[0].reason).toBe('missed-downscale');
    expect(downscales[0].role).toBe('button-solid');
    expect(downscales[0].identity).toBeUndefined();
  });

  it('detects small-range fracture and non-monotonic crush while skipping ambiguous identities and same-width triples', () => {
    const fractures = detectSweepFractures([
      sweepSummary(1280, { horizontalOverflowPx: 0, findingCount: 0 }),
      sweepSummary(768, { horizontalOverflowPx: 18, overflowFindingCount: 1, findingCount: 2 }),
      sweepSummary(375, { horizontalOverflowPx: 0, findingCount: 0 }),
    ], 'en');
    expect(fractures).toHaveLength(1);
    expect(fractures[0].affectedWidth).toBe(768);
    expect(fractures[0].widerCleanWidth).toBe(1280);
    expect(fractures[0].narrowerCleanWidth).toBe(375);
    expect(fractures[0].findingDelta).toBe(2);

    const seen = new Set<string>();
    const crushes = detectSweepCrushesInTriple(
      sweepSummary(1280, {
        atoms: [
          sweepAtom('card', rect(0, 0, 300, 120)),
          sweepAtom('dup', rect(0, 0, 300, 120)),
          sweepAtom('dup', rect(0, 140, 300, 120)),
        ],
      }),
      sweepSummary(768, {
        atoms: [
          sweepAtom('card', rect(0, 0, 100, 120)),
          sweepAtom('dup', rect(0, 0, 100, 120)),
        ],
      }),
      sweepSummary(375, {
        atoms: [
          sweepAtom('card', rect(0, 0, 260, 120)),
          sweepAtom('dup', rect(0, 0, 260, 120)),
        ],
      }),
      seen,
      'en',
    );
    expect(crushes).toHaveLength(1);
    expect(crushes[0].identity).toBe('card');
    expect(crushes[0].widthAtWider).toBe(300);
    expect(crushes[0].widthAtCrushed).toBe(100);
    expect(crushes[0].widthAtNarrower).toBe(260);
    // Duplicate width triple returns empty
    expect(detectSweepCrushesInTriple(sweepSummary(768), sweepSummary(768), sweepSummary(375), new Set())).toEqual([]);
  });
});
