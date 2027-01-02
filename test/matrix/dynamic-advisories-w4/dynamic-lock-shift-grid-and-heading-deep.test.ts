import { describe, expect, it } from 'vitest';
import { analyzeGridUnexpectedHoles } from '../../../src/core/dynamic/grid.js';
import {
  analyzeHeadingHierarchyInversions,
  MAX_HEADING_INVERSIONS,
} from '../../../src/core/dynamic/heading.js';
import {
  analyzeOverlayScrollLockShift,
  type LockShiftLandmark,
  type LockShiftSnapshot,
} from '../../../src/core/dynamic/lock-shift.js';
import type { VisualAtom } from '../../../src/core/types/atom.js';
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

function landmark(selector: string, r: BoxRect, role = 'region'): LockShiftLandmark {
  return { selector, role, tag: 'div', position: 'static', rect: r };
}

function lockSnap(overrides: Partial<LockShiftSnapshot> = {}): LockShiftSnapshot {
  return {
    url: 'https://app.test/home',
    innerWidth: 1280,
    innerHeight: 800,
    clientWidth: 1265,
    scrollbarWidthPx: 15,
    scrollX: 0,
    scrollY: 0,
    direction: 'ltr',
    rootScrollbarGutter: 'auto',
    rootOverflowY: 'visible',
    bodyOverflowY: 'visible',
    landmarks: [
      landmark('header', box(100, 0, 1000, 64), 'banner'),
      landmark('main', box(100, 64, 1000, 600), 'main'),
    ],
    ...overrides,
  };
}

function cardAtom(
  id: string,
  left: number,
  top: number,
  width: number,
  height: number,
  overrides: Partial<VisualAtom> = {},
): VisualAtom {
  return {
    id,
    kind: 'card',
    tag: 'article',
    label: id,
    selector: `#${id}`,
    regionId: 'main',
    directParentId: 'grid-1',
    siblingContainerId: 'grid-1',
    ancestorAtomIds: [],
    rect: box(left, top, width, height),
    ...overrides,
  };
}

function hAtom(
  id: string,
  level: number,
  fontSizePx: number,
  left: number,
  top: number,
  overrides: Partial<VisualAtom> = {},
): VisualAtom {
  return {
    id,
    kind: 'heading',
    subKind: 'heading',
    tag: `h${level}`,
    headingLevel: level,
    fontSizePx,
    label: `H${level}`,
    selector: `#${id}`,
    regionId: 'main',
    directParentId: 'sec-main',
    ancestorAtomIds: ['sec-main'],
    rect: box(left, top, 240, fontSizePx + 6),
    ...overrides,
  };
}

describe('dynamic lock-shift: knife-edges, route/viewport/scroll guards, duplicate dedup, and RTL', () => {
  it('excludes route-changed, viewport-resized (>1px), and horizontal-scroll-changed (>2px) with exact knife-edges', () => {
    const base = lockSnap();
    const open = lockSnap({
      scrollbarWidthPx: 0,
      clientWidth: 1280,
      bodyOverflowY: 'hidden',
      landmarks: [
        landmark('header', box(107.5, 0, 1000, 64), 'banner'),
        landmark('main', box(107.5, 64, 1000, 600), 'main'),
      ],
    });

    // Route change in any of before/open/restored -> route-changed
    expect(analyzeOverlayScrollLockShift(base, { ...open, url: 'https://app.test/other' }, base).excludedReason).toBe('route-changed');
    expect(analyzeOverlayScrollLockShift(base, open, { ...base, url: 'https://app.test/other' }).excludedReason).toBe('route-changed');

    // innerWidth diff = 1.0 passes; 1.1 -> viewport-resized
    expect(analyzeOverlayScrollLockShift(base, { ...open, innerWidth: 1281 }, base).detected).toBe(true);
    expect(analyzeOverlayScrollLockShift(base, { ...open, innerWidth: 1281.1 }, base).excludedReason).toBe('viewport-resized');

    // scrollX diff = 2.0 passes; 2.1 -> horizontal-scroll-changed
    expect(analyzeOverlayScrollLockShift(base, { ...open, scrollX: 2 }, base).detected).toBe(true);
    expect(analyzeOverlayScrollLockShift(base, { ...open, scrollX: 2.1 }, base).excludedReason).toBe('horizontal-scroll-changed');
  });

  it('deduplicates identical selectors within 0.01px, excludes conflicting duplicates regardless of order, and enforces restore drift <= 2px', () => {
    // Two identical header entries within 0.008px collapse cleanly; conflicting main entries (0.02px apart) become ambiguous
    const beforeDup = lockSnap({
      landmarks: [
        landmark('  ', box(0, 0, 10, 10)),
        landmark('header', box(100, 0, 1000, 64)),
        landmark('header', box(100.008, 0.008, 1000.008, 64.008)),
        landmark('footer', box(100, 700, 1000, 60)),
        landmark('main', box(100, 64, 1000, 600)),
        landmark('main', box(100.02, 64, 1000, 600)), // > 0.01px -> ambiguous!
      ],
    });
    const openDup = lockSnap({
      scrollbarWidthPx: 0,
      clientWidth: 1280,
      rootOverflowY: 'clip',
      landmarks: [
        landmark('header', box(108, 0, 1000, 64)),
        landmark('footer', box(108, 700, 1000, 60)),
        landmark('main', box(108, 64, 1000, 600)),
      ],
    });
    const resForward = analyzeOverlayScrollLockShift(beforeDup, openDup, beforeDup, 'en');
    const resReversed = analyzeOverlayScrollLockShift(
      { ...beforeDup, landmarks: [...beforeDup.landmarks].reverse() },
      openDup,
      beforeDup,
      'en',
    );
    expect(resForward.detected).toBe(true);
    expect(resForward.shiftedLandmarks.map((s) => s.selector)).toEqual(['footer', 'header']);
    expect(resReversed.shiftedLandmarks).toEqual(resForward.shiftedLandmarks);

    // Restore drift 2.0 passes vs 2.1 excluded as not-restored
    const base = lockSnap();
    const open = lockSnap({
      scrollbarWidthPx: 0,
      clientWidth: 1280,
      bodyOverflowY: 'clip',
      landmarks: [
        landmark('header', box(108, 0, 1000, 64)),
        landmark('main', box(108, 64, 1000, 600)),
      ],
    });
    const restored20 = lockSnap({
      landmarks: [
        landmark('header', box(102, 0, 1000, 64)),
        landmark('main', box(102, 64, 1000, 600)),
      ],
    });
    const restored21 = lockSnap({
      landmarks: [
        landmark('header', box(102.1, 0, 1000, 64)),
        landmark('main', box(102.1, 64, 1000, 600)),
      ],
    });
    expect(analyzeOverlayScrollLockShift(base, open, restored20).detected).toBe(true);
    const notRestored = analyzeOverlayScrollLockShift(base, open, restored21);
    expect(notRestored.detected).toBe(false);
    expect(notRestored.excludedReason).toBe('not-restored');
  });

  it('enforces MIN_SHIFT_PX (2), MAX_SCROLLBAR_SHIFT_PX (32) intentional push, single-landmark exclusion, and RTL sign inversion', () => {
    const base = lockSnap();

    // Shift = 1.9px -> within-tolerance; Shift = 2.0px with scrollbarDelta = 2.0px -> detected!
    const sub2 = analyzeOverlayScrollLockShift(
      lockSnap({ scrollbarWidthPx: 2 }),
      lockSnap({
        scrollbarWidthPx: 0,
        bodyOverflowY: 'hidden',
        landmarks: [
          landmark('header', box(101.9, 0, 1000, 64)),
          landmark('main', box(101.9, 64, 1000, 600)),
        ],
      }),
      lockSnap({ scrollbarWidthPx: 2 }),
    );
    expect(sub2.detected).toBe(false);
    expect(sub2.excludedReason).toBe('within-tolerance');

    const at2 = analyzeOverlayScrollLockShift(
      lockSnap({ scrollbarWidthPx: 2 }),
      lockSnap({
        scrollbarWidthPx: 0,
        bodyOverflowY: 'hidden',
        landmarks: [
          landmark('header', box(102, 0, 1000, 64)),
          landmark('main', box(102, 64, 1000, 600)),
        ],
      }),
      lockSnap({ scrollbarWidthPx: 2 }),
    );
    expect(at2.detected).toBe(true);
    expect(at2.maxShiftPx).toBe(2);

    // Intentional push drawer: deltaLeft = 33 (> 32) without scrollbar collapse -> intentional-layout-push
    const pushDrawer = analyzeOverlayScrollLockShift(
      base,
      lockSnap({
        scrollbarWidthPx: 15,
        bodyOverflowY: 'hidden',
        landmarks: [
          landmark('header', box(133, 0, 1000, 64)),
          landmark('main', box(133, 64, 1000, 600)),
        ],
      }),
      base,
    );
    expect(pushDrawer.detected).toBe(false);
    expect(pushDrawer.excludedReason).toBe('intentional-layout-push');

    // Single shifted landmark -> single-landmark-insufficient
    const singleLm = analyzeOverlayScrollLockShift(
      base,
      lockSnap({
        scrollbarWidthPx: 0,
        bodyOverflowY: 'hidden',
        landmarks: [
          landmark('header', box(108, 0, 1000, 64)),
          landmark('main', box(100, 64, 1000, 600)),
        ],
      }),
      base,
    );
    expect(singleLm.detected).toBe(false);
    expect(singleLm.excludedReason).toBe('single-landmark-insufficient');

    // RTL: negative deltaLeft / deltaMidX (-8px) represents rightward-to-leftward scrollbar shift -> detected!
    const rtlBefore = lockSnap({ direction: 'rtl' });
    const rtlOpen = lockSnap({
      direction: 'rtl',
      scrollbarWidthPx: 0,
      bodyOverflowY: 'hidden',
      landmarks: [
        landmark('header', box(92, 0, 1000, 64)),
        landmark('main', box(92, 64, 1000, 600)),
      ],
    });
    const rtlRes = analyzeOverlayScrollLockShift(rtlBefore, rtlOpen, rtlBefore, 'en');
    expect(rtlRes.detected).toBe(true);
    expect(rtlRes.direction).toBe('rtl');
    expect(rtlRes.maxShiftPx).toBe(8);
  });

  it('kills exact 32px shift, 2px visible-overflow lock, blank selector, 4-axis 0.01px duplicate, deltaLeftPx sign, and no-matched-landmarks mutants', () => {
    // M-006, M-050: exact 32px scrollbar collapse & 32px shift -> detected: true (32 <= MAX_SCROLLBAR_SHIFT_PX=32)
    const b32 = lockSnap({ scrollbarWidthPx: 32, clientWidth: 1248 });
    const o32 = lockSnap({
      scrollbarWidthPx: 0,
      clientWidth: 1280,
      bodyOverflowY: 'hidden',
      landmarks: [
        landmark('header', box(132, 0, 1000, 64)),
        landmark('main', box(132, 64, 1000, 600)),
      ],
    });
    const res32 = analyzeOverlayScrollLockShift(b32, o32, b32, 'en');
    expect(res32.detected).toBe(true);
    expect(res32.maxShiftPx).toBe(32);
    // M-043: deltaLeftPx is signed positive +32 (not -32)
    expect(res32.shiftedLandmarks[0].deltaLeftPx).toBe(32);

    // M-051: deltaLeft === 32 without scrollbar collapse is NOT intentional-layout-push (must be > 32)
    const pushAt32 = analyzeOverlayScrollLockShift(
      lockSnap({ scrollbarWidthPx: 15 }),
      lockSnap({
        scrollbarWidthPx: 15,
        bodyOverflowY: 'hidden',
        landmarks: [
          landmark('header', box(132, 0, 1000, 64)),
          landmark('main', box(132, 64, 1000, 600)),
        ],
      }),
      lockSnap({ scrollbarWidthPx: 15 }),
    );
    expect(pushAt32.excludedReason).toBe('no-scrollbar-collapse');

    // M-052: deltaLeft = 40 WITH scrollbarDeltaPx === 2 (not < 2) -> NOT intentional-layout-push
    const pushWithSb2 = analyzeOverlayScrollLockShift(
      lockSnap({ scrollbarWidthPx: 2 }),
      lockSnap({
        scrollbarWidthPx: 0,
        bodyOverflowY: 'hidden',
        landmarks: [
          landmark('header', box(140, 0, 1000, 64)),
          landmark('main', box(140, 64, 1000, 600)),
        ],
      }),
      lockSnap({ scrollbarWidthPx: 2 }),
    );
    expect(pushWithSb2.excludedReason).toBe('within-tolerance');
    expect(pushWithSb2.maxShiftPx).toBe(0); // kills M-054!

    // M-016: visible body/root overflow with exact scrollbarDeltaPx === 2 still triggers scrollLocked
    const sb2Visible = analyzeOverlayScrollLockShift(
      lockSnap({ scrollbarWidthPx: 2, rootOverflowY: 'visible', bodyOverflowY: 'visible' }),
      lockSnap({
        scrollbarWidthPx: 0,
        rootOverflowY: 'visible',
        bodyOverflowY: 'visible',
        landmarks: [
          landmark('header', box(102, 0, 1000, 64)),
          landmark('main', box(102, 64, 1000, 600)),
        ],
      }),
      lockSnap({ scrollbarWidthPx: 2, rootOverflowY: 'visible', bodyOverflowY: 'visible' }),
    );
    expect(sb2Visible.detected).toBe(true);

    // M-017: whitespace-only selector '   ' present in before/open/restored MUST be skipped and not counted as 2nd landmark
    const blankSel = analyzeOverlayScrollLockShift(
      lockSnap({
        landmarks: [
          landmark('   ', box(100, 0, 1000, 64)),
          landmark('header', box(100, 64, 1000, 64)),
        ],
      }),
      lockSnap({
        scrollbarWidthPx: 0,
        bodyOverflowY: 'hidden',
        landmarks: [
          landmark('   ', box(108, 0, 1000, 64)),
          landmark('header', box(108, 64, 1000, 64)),
        ],
      }),
      lockSnap({
        landmarks: [
          landmark('   ', box(100, 0, 1000, 64)),
          landmark('header', box(100, 64, 1000, 64)),
        ],
      }),
    );
    expect(blankSel.detected).toBe(false);
    expect(blankSel.excludedReason).toBe('single-landmark-insufficient');

    // M-048: disjoint selectors -> excludedReason === 'no-matched-landmarks' (unrestoredCount === 0)
    const noMatch = analyzeOverlayScrollLockShift(
      lockSnap({ landmarks: [landmark('only-before', box(100, 0, 1000, 64))] }),
      lockSnap({ scrollbarWidthPx: 0, bodyOverflowY: 'hidden', landmarks: [landmark('only-open', box(108, 0, 1000, 64))] }),
      lockSnap({ landmarks: [landmark('only-before', box(100, 0, 1000, 64))] }),
    );
    expect(noMatch.excludedReason).toBe('no-matched-landmarks');

    // M-026..M-041: 4-axis exact 0.01px vs 0.0105px duplicate collapse boundaries + canonical tie-break
    // Use base 0 for left/top/width/height delta so `0 + 0.01 - 0 === 0.01` is IEEE-754 exact!
    const checkAxisDup = (dx: number, dy: number, dw: number, dh: number, expectIncluded: boolean) => {
      const bef = lockSnap({
        landmarks: [
          landmark('header', box(dx, dy, 100 + dw, 64 + dh)),
          landmark('header', box(0, 0, 100, 64)),
          landmark('main', box(100, 80, 1000, 600)),
        ],
      });
      const opn = lockSnap({
        scrollbarWidthPx: 0,
        bodyOverflowY: 'hidden',
        landmarks: [
          landmark('header', box(8.006, 0, 100, 64)),
          landmark('main', box(108, 80, 1000, 600)),
        ],
      });
      const r = analyzeOverlayScrollLockShift(bef, opn, bef);
      expect(r.detected).toBe(expectIncluded);
      if (expectIncluded) {
        // Canonical picks smaller left/top (0, 0) -> deltaLeftPx = round2(8.006 - 0) = 8.01 (vs 8.00 if reversed!)
        expect(r.shiftedLandmarks.find((s) => s.selector === 'header')!.deltaLeftPx).toBe(8.01);
      } else {
        expect(r.excludedReason).toBe('single-landmark-insufficient');
      }
    };
    checkAxisDup(0.01, 0, 0, 0, true);
    checkAxisDup(0.0105, 0, 0, 0, false);
    checkAxisDup(0, 0.01, 0, 0, true);
    checkAxisDup(0, 0.0105, 0, 0, false);
    checkAxisDup(0, 0, 0.0095, 0, true);
    checkAxisDup(0, 0, 0.0105, 0, false);
    checkAxisDup(0, 0, 0, 0.0095, true);
    checkAxisDup(0, 0, 0, 0.0105, false);
  });
});

describe('dynamic grid & heading: uniform holes, masonry/brick exclusions, and heading hierarchy knife-edges', () => {
  it('detects non-last-row grid holes while exempting last-row orphans, spanning cards, staggered masonry, and brick rows', () => {
    // 3x3 grid missing row 1, col 1 (middle card) -> 1 hole
    const gridWithHole: VisualAtom[] = [
      cardAtom('c00', 0, 0, 100, 80),
      cardAtom('c01', 120, 0, 100, 80),
      cardAtom('c02', 240, 0, 100, 80),
      cardAtom('c10', 0, 100, 100, 80),
      // missing c11 at (120, 100)
      cardAtom('c12', 240, 100, 100, 80),
      cardAtom('c20', 0, 200, 100, 80),
      cardAtom('c21', 120, 200, 100, 80), // last row trailing orphan c22 is LEGAL!
    ];
    const holes = analyzeGridUnexpectedHoles(gridWithHole, 'en');
    expect(holes).toHaveLength(1);
    expect(holes[0].rowIndex).toBe(1);
    expect(holes[0].colIndex).toBe(1);
    expect(holes[0].rowCount).toBe(3);
    expect(holes[0].colCount).toBe(3);
    expect(holes[0].holeRect).toEqual(box(120, 100, 100, 80));
    expect(holes[0].affectsScore).toBe(false);
    expect(holes[0].affectsGate).toBe(false);

    // Spanning item (> 1.35 * medW) -> excluded
    const withSpan = [...gridWithHole, cardAtom('c22-span', 240, 200, 220, 80)];
    expect(analyzeGridUnexpectedHoles(withSpan)).toEqual([]);

    // Staggered masonry (row 2 top 140 < row 1 top 100 + height 80 - 8 = 172) -> excluded
    const masonry = [
      cardAtom('m00', 0, 0, 100, 80),
      cardAtom('m01', 120, 0, 100, 80),
      cardAtom('m10', 0, 100, 100, 80),
      cardAtom('m11', 120, 140, 100, 80),
      cardAtom('m20', 0, 200, 100, 80),
    ];
    expect(analyzeGridUnexpectedHoles(masonry)).toEqual([]);

    // Overlapping brick columns (row 1 offset by +60px < medW 100 - 8) -> excluded
    const brick = [
      cardAtom('b00', 0, 0, 100, 80),
      cardAtom('b01', 120, 0, 100, 80),
      cardAtom('b10', 60, 100, 100, 80),
      cardAtom('b11', 180, 100, 100, 80),
    ];
    expect(analyzeGridUnexpectedHoles(brick)).toEqual([]);

    // Carousel / horizontalScroll atoms are excluded
    const carouselGrid = gridWithHole.map((a) => ({ ...a, carousel: true }));
    expect(analyzeGridUnexpectedHoles(carouselGrid)).toEqual([]);
  });

  it('heading hierarchy: enforces delta>=2 AND ratio>=1.10 knife-edges, deterministic shuffle invariance, and MAX_HEADING_INVERSIONS=64', () => {
    expect(MAX_HEADING_INVERSIONS).toBe(64);

    // Knife-edge 1: 20 -> 21.9 (delta 1.9 < 2) clean; 20 -> 22.0 (delta 2.0, ratio 1.10) fires!
    expect(analyzeHeadingHierarchyInversions([hAtom('h1', 1, 20, 0, 0), hAtom('h2', 2, 21.9, 0, 40)])).toEqual([]);
    const atMin = analyzeHeadingHierarchyInversions([hAtom('h1', 1, 20, 0, 0), hAtom('h2', 2, 22, 0, 40)], 'en');
    expect(atMin).toHaveLength(1);
    expect(atMin[0].deltaPx).toBe(2);
    expect(atMin[0].affectsScore).toBe(false);
    expect(atMin[0].affectsGate).toBe(false);

    // Knife-edge 2: 25 -> 27.4 (delta 2.4 >= 2, ratio 1.096 < 1.10) clean; 25 -> 27.5 (ratio 1.10) fires!
    expect(analyzeHeadingHierarchyInversions([hAtom('h1', 1, 25, 0, 0), hAtom('h2', 2, 27.4, 0, 40)])).toEqual([]);
    expect(analyzeHeadingHierarchyInversions([hAtom('h1', 1, 25, 0, 0), hAtom('h2', 2, 27.5, 0, 40)])).toHaveLength(1);

    // Deterministic tie-break under reversed input order when two h1s share the exact same fontSizePx
    const tied: VisualAtom[] = [
      hAtom('h1-b', 1, 16, 40, 20),
      hAtom('h1-a', 1, 16, 10, 20),
      hAtom('h2-y', 2, 24, 40, 80),
      hAtom('h2-x', 2, 24, 10, 80),
    ];
    const rFwd = analyzeHeadingHierarchyInversions(tied);
    const rRev = analyzeHeadingHierarchyInversions([...tied].reverse());
    expect(rFwd).toEqual(rRev);
    expect(rFwd[0].higherLevelAtomId).toBe('h1-a');
    expect(rFwd[0].lowerLevelAtomId).toBe('h2-x');

    // Cross-section isolation: different ancestorAtomIds do NOT compare
    const crossSec = analyzeHeadingHierarchyInversions([
      hAtom('h1-s1', 1, 16, 0, 0, { ancestorAtomIds: ['sec-1'] }),
      hAtom('h2-s2', 2, 28, 0, 40, { ancestorAtomIds: ['sec-2'] }),
    ]);
    expect(crossSec).toEqual([]);

    // Global cap MAX_HEADING_INVERSIONS (64) across 80 sections
    const manySections: VisualAtom[] = [];
    for (let s = 0; s < 80; s++) {
      manySections.push(hAtom(`s${s}-h1`, 1, 14, 0, 0, { ancestorAtomIds: [`sec-${String(s).padStart(3, '0')}`] }));
      manySections.push(hAtom(`s${s}-h2`, 2, 24, 0, 40, { ancestorAtomIds: [`sec-${String(s).padStart(3, '0')}`] }));
    }
    expect(analyzeHeadingHierarchyInversions(manySections)).toHaveLength(MAX_HEADING_INVERSIONS);
  });
});
