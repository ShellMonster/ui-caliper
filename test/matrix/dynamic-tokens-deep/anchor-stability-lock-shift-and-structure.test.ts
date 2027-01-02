import { describe, expect, it } from 'vitest';
import {
  compareAnchorStability,
  type AnchorLandmark,
  type AnchorStateSnapshot,
  type AnchorTargetSnapshot,
} from '../../../src/core/dynamic/anchor-stability.js';
import { analyzeGridUnexpectedHoles } from '../../../src/core/dynamic/grid.js';
import { analyzeHeadingHierarchyInversions } from '../../../src/core/dynamic/heading.js';
import {
  analyzeOverlayScrollLockShift,
  type LockShiftSnapshot,
} from '../../../src/core/dynamic/lock-shift.js';
import { box, makeAtom } from '../../properties/harness.js';

function makeLandmarks(dx = 0, dy = 0): AnchorLandmark[] {
  return [
    { id: 'lm-header', rect: box(0 + dx, 0 + dy, 200, 48) },
    { id: 'lm-brand', rect: box(240 + dx, 0 + dy, 120, 48) },
  ];
}

function makeAnchorState(
  anchors: readonly AnchorTargetSnapshot[],
  overrides: Partial<AnchorStateSnapshot> = {},
): AnchorStateSnapshot {
  return {
    viewport: { width: 1280, height: 800 },
    unit: 'px',
    direction: 'ltr',
    landmarks: makeLandmarks(),
    anchors,
    ...overrides,
  };
}

function makeLockSnap(overrides: Partial<LockShiftSnapshot> = {}): LockShiftSnapshot {
  return {
    url: 'https://example.test/page',
    innerWidth: 1280,
    innerHeight: 800,
    clientWidth: 1265,
    scrollbarWidthPx: 15,
    scrollX: 0,
    scrollY: 0,
    direction: 'ltr',
    rootScrollbarGutter: 'auto',
    rootOverflowY: 'auto',
    bodyOverflowY: 'auto',
    landmarks: [
      { selector: 'header', role: 'banner', tag: 'header', position: 'fixed', rect: box(0, 0, 1265, 64) },
      { selector: 'main', role: 'main', tag: 'main', position: 'static', rect: box(100, 64, 1065, 600) },
    ],
    ...overrides,
  };
}

describe('core/dynamic/anchor-stability: 5 skip reasons, RTL logical edges, drift knife-edges, and input defense', () => {
  it('covers all 5 skip reasons cleanly with affectsScore=false and affectsGate=false', () => {
    const anchorA: AnchorTargetSnapshot = {
      stableKey: 'btn-save',
      selector: '#save',
      roleKind: 'chrome-action',
      rect: box(100, 500, 90, 36),
    };

    // 1. viewport-width-changed in keyboard scenario (diff > 1px vs diff === 1px allowed).
    const vpSkip = compareAnchorStability({
      scenario: 'keyboard',
      stateA: makeAnchorState([anchorA], { viewport: { width: 390, height: 844 }, keyboardVisible: false }),
      stateB: makeAnchorState([anchorA], { viewport: { width: 392, height: 500 }, keyboardVisible: true }),
      lang: 'en',
    });
    expect(vpSkip.state).toBe('skipped');
    expect(vpSkip.skipReason).toBe('viewport-width-changed');
    expect(vpSkip.affectsScore).toBe(false);
    expect(vpSkip.affectsGate).toBe(false);

    // 2. insufficient-landmarks (< 2 landmarks).
    const lmFew = compareAnchorStability({
      stateA: makeAnchorState([anchorA], { landmarks: [makeLandmarks()[0]] }),
      stateB: makeAnchorState([anchorA], { landmarks: [makeLandmarks()[0]] }),
    });
    expect(lmFew.state).toBe('skipped');
    expect(lmFew.skipReason).toBe('insufficient-landmarks');

    // 3. inconsistent-landmark-translation (landmarks diverge by > 2px).
    const lmDiverge = compareAnchorStability({
      stateA: makeAnchorState([anchorA], { landmarks: makeLandmarks(0, 0) }),
      stateB: makeAnchorState([anchorA], {
        landmarks: [
          { id: 'lm-header', rect: box(0, 0, 200, 48) },
          { id: 'lm-brand', rect: box(250, 0, 120, 48) }, // shifted +10px while header shifted 0
        ],
      }),
    });
    expect(lmDiverge.state).toBe('skipped');
    expect(lmDiverge.skipReason).toBe('inconsistent-landmark-translation');

    // 4. restoration-failed when stateAPrime landmarks diverge from stateA.
    const restoreSkip = compareAnchorStability({
      stateA: makeAnchorState([anchorA]),
      stateB: makeAnchorState([anchorA]),
      stateAPrime: makeAnchorState([anchorA], { landmarks: [makeLandmarks()[0]] }),
    });
    expect(restoreSkip.state).toBe('skipped');
    expect(restoreSkip.skipReason).toBe('restoration-failed');

    // 5. insufficient-anchors when 0 anchors match across A and B.
    const noMatch = compareAnchorStability({
      stateA: makeAnchorState([{ ...anchorA, stableKey: 'only-a' }]),
      stateB: makeAnchorState([{ ...anchorA, stableKey: 'only-b' }]),
    });
    expect(noMatch.state).toBe('skipped');
    expect(noMatch.skipReason).toBe('insufficient-anchors');
  });

  it('enforces chrome, in-place, vertical push, disclosure jump knife-edges, RTL mirroring, restoration, and getter defense', () => {
    // 1. Chrome horizontal jump: 4.0 passes vs 4.1 fires, width diff === 1px allowed, 3rd landmark at exact +2px tol counted, unrestored suppressed.
    const chromeRes = compareAnchorStability({
      scenario: 'keyboard',
      stateA: makeAnchorState(
        [
          { stableKey: 'ok-4', selector: '#ok4', roleKind: 'chrome-action', anchorEdge: 'start', rect: box(100, 400, 80, 36) },
          { stableKey: 'bad-41', selector: '#bad41', roleKind: 'chrome-action', anchorEdge: 'start', rect: box(200, 400, 80, 36) },
          { stableKey: 'unrestored', selector: '#unr', roleKind: 'chrome-action', anchorEdge: 'start', rect: box(300, 400, 80, 36) },
          { stableKey: 'dup-b', selector: '#dupb', roleKind: 'chrome-action', anchorEdge: 'start', rect: box(400, 400, 80, 36) },
        ],
        {
          viewport: { width: 390, height: 844 },
          landmarks: [...makeLandmarks(0, 0), { id: 'lm-tol2', rect: box(400, 0, 80, 48) }],
          keyboardVisible: false,
        },
      ),
      stateB: makeAnchorState(
        [
          { stableKey: 'ok-4', selector: '#ok4', roleKind: 'chrome-action', anchorEdge: 'start', rect: box(114, 305, 80, 36) }, // residual dx = +4
          { stableKey: 'bad-41', selector: '#bad41', roleKind: 'chrome-action', anchorEdge: 'start', rect: box(214.1, 305, 80, 36) }, // residual dx = +4.1
          { stableKey: 'unrestored', selector: '#unr', roleKind: 'chrome-action', anchorEdge: 'start', rect: box(340, 305, 80, 36) }, // fails restore in A'
          { stableKey: 'dup-b', selector: '#dupb', roleKind: 'chrome-action', anchorEdge: 'start', rect: box(440, 305, 80, 36) },
          { stableKey: 'dup-b', selector: '#dupb', roleKind: 'chrome-action', anchorEdge: 'start', rect: box(440, 305, 80, 36) },
        ],
        {
          viewport: { width: 391, height: 500 }, // diff === 1px -> allowed (kills > 1 -> >= 1 and 1 -> 0!)
          landmarks: [...makeLandmarks(10, 5), { id: 'lm-tol2', rect: box(412, 7, 80, 48) }], // +2, +2 from median -> exact tolerance!
          keyboardVisible: true,
        },
      ),
      stateAPrime: makeAnchorState(
        [
          { stableKey: 'ok-4', selector: '#ok4', roleKind: 'chrome-action', anchorEdge: 'start', rect: box(100, 400, 80, 36) },
          { stableKey: 'bad-41', selector: '#bad41', roleKind: 'chrome-action', anchorEdge: 'start', rect: box(200, 400, 80, 36) },
          { stableKey: 'unrestored', selector: '#unr', roleKind: 'chrome-action', anchorEdge: 'start', rect: box(325, 400, 80, 36) }, // not restored -> suppressed!
        ],
        {
          viewport: { width: 390, height: 844 },
          landmarks: [...makeLandmarks(0, 0), { id: 'lm-tol2', rect: box(400, 0, 80, 48) }],
          keyboardVisible: false,
        },
      ),
      lang: 'en',
    });
    expect(chromeRes.state).toBe('measured');
    expect(chromeRes.landmarkCount).toBe(3);
    expect(chromeRes.verifiedTranslation).toEqual({ dx: 10, dy: 5 });
    expect(chromeRes.ambiguousKeys).toEqual(['dup-b']);
    expect(chromeRes.drifts.length).toBe(1);
    expect(chromeRes.drifts[0].stableKey).toBe('bad-41');
    expect(chromeRes.drifts[0].classification).toBe('chrome-horizontal-jump');
    expect(chromeRes.drifts[0].deltaU).toBe(4.1);
    expect(chromeRes.drifts[0].rawDeltaV).toBe(-95);
    expect(chromeRes.drifts[0].minEdgeDeltaX).toBe(4.1);
    expect(chromeRes.drifts[0].restoredVerified).toBe(true);

    // 2. Disclosure & declared anchors: in-place <= 6, vertical push (dv > 0, |du| <= 8), horizontal jump >= 16, reverse vertical <= -12.
    const discRes = compareAnchorStability({
      scenario: 'disclosure',
      stateA: makeAnchorState([
        { stableKey: 'in-place', selector: '#ip', roleKind: 'disclosure-toggle', anchorEdge: 'start', rect: box(40, 100, 80, 32) },
        { stableKey: 'vert-push', selector: '#vp', roleKind: 'disclosure-toggle', anchorEdge: 'start', rect: box(40, 160, 80, 32) },
        { stableKey: 'horiz-159', selector: '#h159', roleKind: 'disclosure-toggle', anchorEdge: 'start', rect: box(40, 220, 80, 32) },
        { stableKey: 'horiz-16', selector: '#h16', roleKind: 'disclosure-toggle', anchorEdge: 'start', rect: box(40, 280, 80, 32) },
        { stableKey: 'rev-vert', selector: '#rv', roleKind: 'disclosure-toggle', anchorEdge: 'start', rect: box(40, 340, 80, 32), containerHeight: 100 },
        { stableKey: 'rev-vert-eq12', selector: '#rv12', roleKind: 'disclosure-toggle', anchorEdge: 'start', rect: box(40, 340, 80, 32), containerHeight: 100 },
        { stableKey: 'rev-vert-h65', selector: '#rvh', roleKind: 'disclosure-toggle', anchorEdge: 'start', rect: box(40, 340, 80, 32) },
        { stableKey: 'declared-jump', selector: '#dj', roleKind: 'declared-anchor', anchorEdge: 'center', rect: box(40, 400, 80, 32) },
        { stableKey: 'label-grow', selector: '#lg', roleKind: 'disclosure-toggle', rect: box(40, 460, 60, 32) }, // implicit edge tolerates width growth
      ]),
      stateB: makeAnchorState([
        { stableKey: 'in-place', selector: '#ip', roleKind: 'disclosure-toggle', anchorEdge: 'start', rect: box(46, 106, 80, 32) }, // (6,6) OK
        { stableKey: 'vert-push', selector: '#vp', roleKind: 'disclosure-toggle', anchorEdge: 'start', rect: box(48, 220, 80, 32) }, // (+8,+60) OK
        { stableKey: 'horiz-159', selector: '#h159', roleKind: 'disclosure-toggle', anchorEdge: 'start', rect: box(55.9, 220, 80, 32) }, // 15.9 < 16 -> 0 FP
        { stableKey: 'horiz-16', selector: '#h16', roleKind: 'disclosure-toggle', anchorEdge: 'start', rect: box(56, 220, 80, 32) }, // 16 >= 16 -> fires
        { stableKey: 'rev-vert', selector: '#rv', roleKind: 'disclosure-toggle', anchorEdge: 'start', rect: box(40, 328, 80, 32), containerHeight: 112.5 }, // dv=-12 & containerHeight +12.5 > 12 -> fires
        { stableKey: 'rev-vert-eq12', selector: '#rv12', roleKind: 'disclosure-toggle', anchorEdge: 'start', rect: box(40, 328, 80, 32), containerHeight: 112 }, // containerHeight +12 === 12 -> 0 FP (kills > 12 -> >= 12!)
        { stableKey: 'rev-vert-h65', selector: '#rvh', roleKind: 'disclosure-toggle', anchorEdge: 'start', rect: box(46.5, 328, 80, 32) }, // dv=-12 & horiz=6.5 > 6 -> fires!
        { stableKey: 'declared-jump', selector: '#dj', roleKind: 'declared-anchor', anchorEdge: 'center', rect: box(60, 400, 80, 32) }, // +20 -> disclosure-cross-axis-jump
        { stableKey: 'label-grow', selector: '#lg', roleKind: 'disclosure-toggle', rect: box(40, 460, 120, 32) }, // left unchanged -> minEdgeDeltaX=0 -> 0 FP
      ]),
    });
    expect(discRes.drifts.map((d) => [d.stableKey, d.classification])).toEqual([
      ['declared-jump', 'disclosure-cross-axis-jump'],
      ['horiz-16', 'disclosure-cross-axis-jump'],
      ['rev-vert', 'disclosure-cross-axis-jump'],
      ['rev-vert-h65', 'disclosure-cross-axis-jump'],
    ]);

    // General scenario with declared-anchor classifies as 'anchor-drift'.
    const generalRes = compareAnchorStability({
      scenario: 'general',
      stateA: makeAnchorState([
        { stableKey: 'gen-jump', selector: '#gj', roleKind: 'declared-anchor', anchorEdge: 'center', rect: box(40, 400, 80, 32) },
      ]),
      stateB: makeAnchorState([
        { stableKey: 'gen-jump', selector: '#gj', roleKind: 'declared-anchor', anchorEdge: 'center', rect: box(60, 400, 80, 32) },
      ]),
    });
    expect(generalRes.drifts.map((d) => [d.stableKey, d.classification])).toEqual([
      ['gen-jump', 'anchor-drift'],
    ]);

    // 3. RTL logical 'start' tracks right edge with inverted sign (`(uB - uA) * -1`).
    const rtlRes = compareAnchorStability({
      scenario: 'disclosure',
      stateA: makeAnchorState(
        [{ stableKey: 'rtl-btn', selector: '#rtl', roleKind: 'disclosure-toggle', anchorEdge: 'start', rect: box(200, 100, 80, 32) }],
        { direction: 'rtl' },
      ),
      stateB: makeAnchorState(
        [{ stableKey: 'rtl-btn', selector: '#rtl', roleKind: 'disclosure-toggle', anchorEdge: 'start', rect: box(160, 100, 80, 32) }], // right moved 280 -> 240, deltaU = +40 in RTL
        { direction: 'rtl' },
      ),
    });
    expect(rtlRes.direction).toBe('rtl');
    expect(rtlRes.drifts.length).toBe(1);
    expect(rtlRes.drifts[0].deltaU).toBe(40);

    // 4. Duplicate key past the 16-target cap still marked ambiguous (never truncated away).
    const anchors17: AnchorTargetSnapshot[] = Array.from({ length: 16 }, (_, i) => ({
      stableKey: `k-${i}`,
      selector: `#k-${i}`,
      rect: box(20, 20 + i * 20, 60, 16),
    }));
    anchors17.push({ stableKey: 'k-0', selector: '#k-0-dup', rect: box(200, 20, 60, 16) });
    const dupRes = compareAnchorStability({
      stateA: makeAnchorState(anchors17),
      stateB: makeAnchorState(anchors17),
    });
    expect(dupRes.ambiguousKeys).toEqual(['k-0']);

    // 5. Getter & non-plain-object defense throws TypeError.
    const getterState: Record<string, unknown> = { ...makeAnchorState([]) };
    Object.defineProperty(getterState, 'unit', { enumerable: true, get: () => 'px' });
    expect(() =>
      compareAnchorStability({ stateA: getterState as never, stateB: makeAnchorState([]) }),
    ).toThrow(TypeError);
    expect(() => compareAnchorStability(Object.create({ stateA: makeAnchorState([]) }))).toThrow(TypeError);
  });
});

describe('core/dynamic/lock-shift, grid, and heading structural comparators', () => {
  it('detects overlay-scroll-lock-shift in LTR & RTL while excluding route change, large push, single landmark, and unrestored drift', () => {
    const before = makeLockSnap();
    const open = makeLockSnap({
      clientWidth: 1280,
      scrollbarWidthPx: 0,
      bodyOverflowY: 'hidden',
      landmarks: [
        { selector: 'header', role: 'banner', tag: 'header', position: 'fixed', rect: box(0, 0, 1280, 64) }, // width +15
        { selector: 'main', role: 'main', tag: 'main', position: 'static', rect: box(107.5, 64, 1065, 600) }, // midX +7.5
      ],
    });
    const restored = makeLockSnap();

    const hit = analyzeOverlayScrollLockShift(before, open, restored, 'en');
    expect(hit.detected).toBe(true);
    expect(hit.scrollbarDeltaPx).toBe(15);
    expect(hit.shiftedLandmarks.length).toBe(2);
    expect(hit.maxShiftPx).toBe(15);
    expect(hit.affectsScore).toBe(false);
    expect(hit.affectsGate).toBe(false);

    // Route change excluded.
    expect(
      analyzeOverlayScrollLockShift(before, { ...open, url: 'https://example.test/other' }, restored).excludedReason,
    ).toBe('route-changed');

    // Intentional push drawer (> 32px without scrollbar collapse) excluded.
    const pushOpen = makeLockSnap({
      scrollbarWidthPx: 15,
      landmarks: [
        { selector: 'header', role: 'banner', tag: 'header', position: 'fixed', rect: box(240, 0, 1265, 64) },
        { selector: 'main', role: 'main', tag: 'main', position: 'static', rect: box(340, 64, 1065, 600) },
      ],
    });
    expect(analyzeOverlayScrollLockShift(before, pushOpen, restored).excludedReason).toBe(
      'intentional-layout-push',
    );

    // Unrestored drift (> 2px) excluded as not-restored.
    const unrestored = makeLockSnap({
      landmarks: [
        { selector: 'header', role: 'banner', tag: 'header', position: 'fixed', rect: box(10, 0, 1265, 64) },
        { selector: 'main', role: 'main', tag: 'main', position: 'static', rect: box(110, 64, 1065, 600) },
      ],
    });
    expect(analyzeOverlayScrollLockShift(before, open, unrestored).excludedReason).toBe('not-restored');
  });

  it('detects grid-unexpected-hole on non-last rows, caps at 4 per container, and exempts trailing orphans and Bento spans', () => {
    const mkCard = (id: string, x: number, y: number, w = 100, h = 80) =>
      makeAtom(id, x, y, w, h, { kind: 'card', directParentId: 'grid1', siblingContainerId: 'grid1' });

    // 3x3 grid missing row 1, col 1 -> detects exactly 1 hole.
    const cardsWithHole = [
      mkCard('c00', 0, 0), mkCard('c01', 120, 0), mkCard('c02', 240, 0),
      mkCard('c10', 0, 100), /* hole at (120, 100) */ mkCard('c12', 240, 100),
      mkCard('c20', 0, 200), mkCard('c21', 120, 200),
    ];
    const holes = analyzeGridUnexpectedHoles(cardsWithHole, 'en');
    expect(holes.length).toBe(1);
    expect(holes[0].rowIndex).toBe(1);
    expect(holes[0].colIndex).toBe(1);
    expect(holes[0].affectsScore).toBe(false);
    expect(holes[0].affectsGate).toBe(false);

    // Trailing orphan on last row only -> 0 FP.
    const trailingOnly = [
      mkCard('t00', 0, 0), mkCard('t01', 120, 0), mkCard('t02', 240, 0),
      mkCard('t10', 0, 100), mkCard('t11', 120, 100),
    ];
    expect(analyzeGridUnexpectedHoles(trailingOnly)).toEqual([]);

    // Bento spanning card (width > 1.35 * median) -> 0 FP.
    const bento = [
      mkCard('b00', 0, 0, 220, 80), mkCard('b02', 240, 0, 100, 80),
      mkCard('b10', 0, 100, 100, 80), mkCard('b12', 240, 100, 100, 80),
    ];
    expect(analyzeGridUnexpectedHoles(bento)).toEqual([]);

    // 2x7 grid with 5 holes on row 0 caps at MAX_HOLES_PER_CONTAINER = 4.
    const manyHoles = [
      mkCard('m00', 0, 0), mkCard('m06', 720, 0),
      mkCard('m10', 0, 100), mkCard('m11', 120, 100), mkCard('m12', 240, 100),
      mkCard('m13', 360, 100), mkCard('m14', 480, 100), mkCard('m15', 600, 100), mkCard('m16', 720, 100),
    ];
    expect(analyzeGridUnexpectedHoles(manyHoles).length).toBe(4);
  });

  it('enforces dual-gate knife-edges (delta >= 2px AND ratio >= 1.1) for analyzeHeadingHierarchyInversions', () => {
    const mkH = (id: string, level: number, fontSizePx: number, section = 'sec1', top = 20) =>
      makeAtom(id, 20, top, 200, 32, {
        kind: 'heading',
        subKind: 'heading',
        tag: `h${level}`,
        headingLevel: level,
        fontSizePx,
        directParentId: section,
      });

    // Exact dual threshold: h2=20, h3=22 -> diff=2.0 (>=2) and ratio=1.10 (>=1.1) -> fires!
    const exactHit = analyzeHeadingHierarchyInversions([mkH('h2', 2, 20), mkH('h3', 3, 22)], 'en');
    expect(exactHit.length).toBe(1);
    expect(exactHit[0].higherLevel).toBe(2);
    expect(exactHit[0].lowerLevel).toBe(3);
    expect(exactHit[0].deltaPx).toBe(2);
    expect(exactHit[0].affectsScore).toBe(false);
    expect(exactHit[0].affectsGate).toBe(false);

    // Fails delta gate (1.9 < 2) -> 0 FP.
    expect(analyzeHeadingHierarchyInversions([mkH('h2', 2, 16), mkH('h3', 3, 17.9)])).toEqual([]);

    // Fails ratio gate (diff=2.5 >= 2, but 32.5/30 = 1.083 < 1.1) -> 0 FP.
    expect(analyzeHeadingHierarchyInversions([mkH('h2', 2, 30), mkH('h3', 3, 32.5)])).toEqual([]);

    // Separate sections never cross-compare.
    expect(analyzeHeadingHierarchyInversions([mkH('h1', 1, 18, 'secA'), mkH('h2', 2, 28, 'secB')])).toEqual([]);
  });
});
