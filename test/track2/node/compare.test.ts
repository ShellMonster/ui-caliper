import { describe, expect, it } from 'vitest';
import { compareStates } from '../../../src/core/dynamic/compare.js';
import { evaluateFocusProbePixels } from '../../../src/core/dynamic/focus.js';
import { analyzeGridUnexpectedHoles } from '../../../src/core/dynamic/grid.js';
import { analyzeHeadingHierarchyInversions } from '../../../src/core/dynamic/heading.js';
import {
  analyzeOverlayScrollLockShift,
  type LockShiftSnapshot,
} from '../../../src/core/dynamic/lock-shift.js';
import {
  analyzeResponsiveSweep,
  buildResponsiveSweepWidths,
  SlidingSweepWindow,
  type SweepWidthSummary,
} from '../../../src/core/dynamic/sweep.js';
import { createPixelImage, type PixelImage } from '../../../src/core/png-codec.js';
import { parseDynamicRequestOptions } from '../../../src/interfaces/requests/dynamic/options.js';
import {
  projectStateComparison,
  renderStateComparisonHtml,
} from '../../../src/report/dynamic/compare.js';
import { makeBoxRect, makeFrozenAtom } from '../../support/step-b-fixtures.js';

function paint(
  img: PixelImage,
  x0: number,
  y0: number,
  w: number,
  h: number,
  rgba: readonly [number, number, number, number],
): void {
  for (let y = y0; y < Math.min(img.height, y0 + h); y++) {
    for (let x = x0; x < Math.min(img.width, x0 + w); x++) {
      const i = (y * img.width + x) * 4;
      img.data[i] = rgba[0];
      img.data[i + 1] = rgba[1];
      img.data[i + 2] = rgba[2];
      img.data[i + 3] = rgba[3];
    }
  }
}

describe('Independent Structural Comparisons & Request Validation', () => {
  it('detects heading-hierarchy-inversion within same semantic section only and stays O(n) on 200x200 headings', () => {
    const h2 = makeFrozenAtom('A-h2', makeBoxRect(20, 20, 200, 20), {
      kind: 'heading',
      subKind: 'heading',
      tag: 'h2',
      fontSizePx: 14,
      directParentId: 'sec-1',
    });
    const h3 = makeFrozenAtom('A-h3', makeBoxRect(20, 60, 240, 28), {
      kind: 'heading',
      subKind: 'heading',
      tag: 'h3',
      fontSizePx: 22,
      directParentId: 'sec-1',
    });
    const h3Other = makeFrozenAtom('A-h3-other', makeBoxRect(20, 300, 240, 28), {
      kind: 'heading',
      subKind: 'heading',
      tag: 'h3',
      fontSizePx: 24,
      directParentId: 'sec-2',
    });

    const inversions = analyzeHeadingHierarchyInversions([h2, h3, h3Other], 'en');
    expect(inversions).toHaveLength(1);
    expect(inversions[0].kind).toBe('heading-hierarchy-inversion');
    expect(inversions[0].affectsScore).toBe(false);
    expect(inversions[0].higherLevel).toBe(2);
    expect(inversions[0].lowerLevel).toBe(3);

    // First-class atom.headingLevel (e.g. ARIA [role="heading"][aria-level="2"]) works without AtomFact side-table
    const ariaH2 = makeFrozenAtom('A-aria-h2', makeBoxRect(20, 20, 200, 20), {
      kind: 'heading',
      subKind: 'heading',
      tag: 'div',
      role: 'heading',
      headingLevel: 2,
      fontSizePx: 14,
      directParentId: 'sec-aria',
    });
    const ariaH3 = makeFrozenAtom('A-aria-h3', makeBoxRect(20, 60, 240, 28), {
      kind: 'heading',
      subKind: 'heading',
      tag: 'div',
      role: 'heading',
      headingLevel: 3,
      fontSizePx: 22,
      directParentId: 'sec-aria',
    });
    expect(analyzeHeadingHierarchyInversions([ariaH2, ariaH3], 'en')).toHaveLength(1);

    const manyHeadings = [];
    for (let i = 0; i < 200; i++) {
      manyHeadings.push(
        makeFrozenAtom(`h1-${i}`, makeBoxRect(0, i * 24, 200, 20), {
          kind: 'heading',
          subKind: 'heading',
          tag: 'h1',
          fontSizePx: 14,
          directParentId: 'sec-huge',
        }),
        makeFrozenAtom(`h2-${i}`, makeBoxRect(220, i * 24, 200, 26), {
          kind: 'heading',
          subKind: 'heading',
          tag: 'h2',
          fontSizePx: 24,
          directParentId: 'sec-huge',
        }),
      );
    }
    expect(analyzeHeadingHierarchyInversions(manyHeadings, 'en')).toHaveLength(1);
  });

  it('detects grid-unexpected-hole on non-last row, ignores orphan/masonry/staggered flow, and runs 5000 cards in O(n log n)', () => {
    const gridAtoms = [
      makeFrozenAtom('C-0-0', makeBoxRect(0, 0, 200, 120), { kind: 'card', directParentId: 'grid-1' }),
      makeFrozenAtom('C-0-2', makeBoxRect(440, 0, 200, 120), { kind: 'card', directParentId: 'grid-1' }),
      makeFrozenAtom('C-1-0', makeBoxRect(0, 140, 200, 120), { kind: 'card', directParentId: 'grid-1' }),
      makeFrozenAtom('C-1-1', makeBoxRect(220, 140, 200, 120), { kind: 'card', directParentId: 'grid-1' }),
    ];

    const holes = analyzeGridUnexpectedHoles(gridAtoms, 'en');
    expect(holes).toHaveLength(1);
    expect(holes[0].rowIndex).toBe(0);
    expect(holes[0].colIndex).toBe(1);
    expect(holes[0].affectsScore).toBe(false);

    // Heterogeneous masonry
    const masonry = [
      makeFrozenAtom('M-1', makeBoxRect(0, 0, 200, 100), { kind: 'card', directParentId: 'masonry-1' }),
      makeFrozenAtom('M-2', makeBoxRect(440, 0, 200, 260), { kind: 'card', directParentId: 'masonry-1' }),
      makeFrozenAtom('M-3', makeBoxRect(0, 120, 200, 180), { kind: 'card', directParentId: 'masonry-1' }),
      makeFrozenAtom('M-4', makeBoxRect(220, 120, 200, 90), { kind: 'card', directParentId: 'masonry-1' }),
    ];
    expect(analyzeGridUnexpectedHoles(masonry, 'en')).toHaveLength(0);

    // 2-column masonry-staggered 80x50 cards at (0,0),(90,0),(0,60),(90,75) -> 0 FP!
    const staggeredMasonry = [
      makeFrozenAtom('S-1', makeBoxRect(0, 0, 80, 50), { kind: 'card', directParentId: 'm-grid' }),
      makeFrozenAtom('S-2', makeBoxRect(90, 0, 80, 50), { kind: 'card', directParentId: 'm-grid' }),
      makeFrozenAtom('S-3', makeBoxRect(0, 60, 80, 50), { kind: 'card', directParentId: 'm-grid' }),
      makeFrozenAtom('S-4', makeBoxRect(90, 75, 80, 50), { kind: 'card', directParentId: 'm-grid' }),
    ];
    expect(analyzeGridUnexpectedHoles(staggeredMasonry, 'en')).toHaveLength(0);

    // 5,000 cards in the same grid parent return 0 holes (wall-clock < 40ms budget runs serially in test/track2/node/compare-perf.test.ts)
    const cards5k = Array.from({ length: 5000 }, (_, i) =>
      makeFrozenAtom(`G-${i}`, makeBoxRect((i % 5) * 100, Math.floor(i / 5) * 60, 80, 48), {
        kind: 'card',
        directParentId: 'huge-grid',
      }),
    );
    expect(analyzeGridUnexpectedHoles(cards5k, 'en')).toEqual([]);
  });

  it('plans capped descending sweep widths, keeps <= 3 summaries, and detects fracture + crush', () => {
    const widths = buildResponsiveSweepWidths([1199, 1200, 991, 992, 767, 768, 639, 640, 500, 499]);
    expect(widths.length).toBeLessThanOrEqual(12);
    for (let i = 1; i < widths.length; i++) {
      expect(widths[i - 1]).toBeGreaterThan(widths[i]);
    }

    const win = new SlidingSweepWindow();
    const s1280: SweepWidthSummary = {
      width: 1280, height: 800, findingCount: 0, overflowFindingCount: 0, collisionFindingCount: 0,
      horizontalOverflowPx: 0, gridScore: 100,
      atoms: [{ identity: 'card:#hero', selector: '#hero', kind: 'card', rect: makeBoxRect(20, 20, 400, 120) }],
    };
    const s768: SweepWidthSummary = {
      width: 768, height: 800, findingCount: 2, overflowFindingCount: 1, collisionFindingCount: 0,
      horizontalOverflowPx: 48, gridScore: 80,
      atoms: [{ identity: 'card:#hero', selector: '#hero', kind: 'card', rect: makeBoxRect(20, 20, 140, 120) }],
    };
    const s375: SweepWidthSummary = {
      width: 375, height: 800, findingCount: 0, overflowFindingCount: 0, collisionFindingCount: 0,
      horizontalOverflowPx: 0, gridScore: 100,
      atoms: [{ identity: 'card:#hero', selector: '#hero', kind: 'card', rect: makeBoxRect(16, 20, 343, 120) }],
    };
    const s320: SweepWidthSummary = {
      width: 320, height: 800, findingCount: 0, overflowFindingCount: 0, collisionFindingCount: 0,
      horizontalOverflowPx: 0, gridScore: 100, atoms: [],
    };

    for (const s of [s1280, s768, s375, s320]) win.push(s);
    expect(win.current()).toHaveLength(3);

    const sweep = analyzeResponsiveSweep([s1280, s768, s375], 'en');
    expect(sweep.fractures).toHaveLength(1);
    expect(sweep.fractures[0].affectedWidth).toBe(768);
    expect(sweep.crushes).toHaveLength(1);
    expect(sweep.crushes[0].crushedAtWidth).toBe(768);

    const composed = compareStates({ sweepSummaries: [s1280, s768, s375], lang: 'en' });
    expect(composed.affectsScore).toBe(false);
    expect(composed.totalObservations).toBe(2);
    expect(projectStateComparison(composed).sweepFractureCount).toBe(1);
    expect(renderStateComparisonHtml(composed, 'en')).toContain('small-range-fracture');
  });

  it('validates dynamic request options and mutual exclusions purely', () => {
    expect(parseDynamicRequestOptions({ opticalV2: true, rootCause: true })).toEqual({
      opticalV2: true,
      focusProbe: false,
      responsiveSweep: false,
      themeSwitchProbe: false,
      rootCause: true,
    });
    expect(() => parseDynamicRequestOptions({ responsiveSweep: true, folds: 3 })).toThrow(RangeError);
    expect(() =>
      parseDynamicRequestOptions({ responsiveSweep: true, exploreLayers: true }),
    ).toThrow(RangeError);
    expect(() =>
      parseDynamicRequestOptions({ focusProbe: true, cdpUrl: 'http://127.0.0.1:9222' }),
    ).toThrow(RangeError);
  });

  it('verifies focus probe core: 2px-padding 0-FP, A\' 1px drift, 650x80 SC 2.4.13 area, 1px vs 3px DPR2, and one-sided bottom-only shadow clip', () => {
    const clip = makeBoxRect(0, 0, 120, 60);
    const parentRect = makeBoxRect(8, 8, 104, 44);
    const btnRect = makeBoxRect(10, 10, 100, 40);
    const imgA = createPixelImage(120, 60, [255, 255, 255, 255]);
    paint(imgA, 10, 10, 100, 40, [240, 240, 240, 255]);
    const imgB = createPixelImage(120, 60, [255, 255, 255, 255]);
    paint(imgB, 8, 8, 104, 44, [29, 78, 216, 255]);
    paint(imgB, 10, 10, 100, 40, [240, 240, 240, 255]);

    const clean2px = evaluateFocusProbePixels(
      {
        selector: '#btn-2px-pad',
        targetRect: btnRect,
        captureClip: clip,
        clipAncestorRect: parentRect,
        scaleFactor: 1,
        lang: 'en',
      },
      { before: imgA, focused: imgB, after: imgA },
    );
    expect(clean2px.state).toBe('verified-clean');
    expect(clean2px.clippedEdges).toEqual([]);

    // 1px A vs A' mutation invalidates
    const imgAPrimeDirty = createPixelImage(120, 60, [255, 255, 255, 255]);
    paint(imgAPrimeDirty, 10, 10, 100, 40, [240, 240, 240, 255]);
    paint(imgAPrimeDirty, 50, 25, 1, 1, [200, 200, 200, 255]);
    const dirtyRes = evaluateFocusProbePixels(
      {
        selector: '#btn-dirty',
        targetRect: btnRect,
        captureClip: clip,
        clipAncestorRect: parentRect,
        scaleFactor: 1,
      },
      { before: imgA, focused: imgB, after: imgAPrimeDirty },
    );
    expect(dirtyRes.state).toBe('invalidated');
    expect(dirtyRes.baselineDriftPixels).toBe(1);

    // 650x80 button (requiredArea = 2920px^2): first 2048 px pass, remaining 2920 px fail
    const bigA = createPixelImage(670, 100, [255, 255, 255, 255]);
    const bigB = createPixelImage(670, 100, [255, 255, 255, 255]);
    paint(bigB, 0, 0, 512, 4, [0, 0, 0, 255]);
    paint(bigB, 0, 90, 584, 5, [204, 204, 204, 255]);
    const bigRes = evaluateFocusProbePixels(
      {
        selector: '#btn-650x80',
        targetRect: makeBoxRect(10, 10, 650, 80),
        captureClip: makeBoxRect(0, 0, 670, 100),
        scaleFactor: 1,
        lang: 'en',
      },
      { before: bigA, focused: bigB, after: bigA },
    );
    expect(bigRes.requiredAreaCssPx2).toBe(2920);
    expect(bigRes.highContrastAreaCssPx2).toBe(2048);
    expect(bigRes.referenceItems.some((r) => r.id === 'focus-appearance')).toBe(true);

    // DPR 2: 1px intact vs 3px clipped vs one-sided bottom-only shadow (0 4px 0 black)
    const s = 2;
    const dprA = createPixelImage(240, 120, [255, 255, 255, 255]);
    paint(dprA, 20, 20, 200, 80, [240, 240, 240, 255]);
    const dprB1 = createPixelImage(240, 120, [255, 255, 255, 255]);
    paint(dprB1, 18, 18, 204, 84, [37, 99, 235, 255]);
    paint(dprB1, 20, 20, 200, 80, [240, 240, 240, 255]);

    const res1px = evaluateFocusProbePixels(
      {
        selector: '#btn-1px',
        targetRect: btnRect,
        captureClip: clip,
        clipAncestorRect: makeBoxRect(8, 9, 104, 43),
        expectedOutwardRingPx: 1,
        scaleFactor: s,
      },
      { before: dprA, focused: dprB1, after: dprA },
    );
    expect(res1px.state).toBe('verified-clean');

    const dprB3 = createPixelImage(240, 120, [255, 255, 255, 255]);
    paint(dprB3, 16, 16, 208, 88, [37, 99, 235, 255]);
    paint(dprB3, 20, 20, 200, 80, [240, 240, 240, 255]);
    const res3px = evaluateFocusProbePixels(
      {
        selector: '#btn-3px',
        targetRect: btnRect,
        captureClip: clip,
        clipAncestorRect: parentRect,
        expectedOutwardRingPx: 3,
        scaleFactor: s,
      },
      { before: dprA, focused: dprB3, after: dprA },
    );
    expect(res3px.state).toBe('clipped');
    expect(res3px.clippedEdges).toEqual(['top', 'bottom', 'left', 'right']);

    // Round 3 Blocker 3: one-sided `box-shadow: 0 4px 0 black` clips ONLY bottom (NOT all 4 sides!)
    const dprBottomOnly = createPixelImage(240, 120, [255, 255, 255, 255]);
    paint(dprBottomOnly, 20, 20, 200, 80, [240, 240, 240, 255]);
    paint(dprBottomOnly, 20, 100, 200, 4, [0, 0, 0, 255]);
    const resOneSided = evaluateFocusProbePixels(
      {
        selector: '#btn-bottom-shadow',
        targetRect: btnRect,
        captureClip: clip,
        clipAncestorRect: parentRect,
        expectedOutwardRingEdges: { top: 0, right: 0, bottom: 4, left: 0 },
        scaleFactor: s,
      },
      { before: dprA, focused: dprBottomOnly, after: dprA },
    );
    expect(resOneSided.state).toBe('clipped');
    expect(resOneSided.clippedEdges).toEqual(['bottom']);
  });

  it('enforces lock-shift guardrails: single-landmark, URL change, duplicate dedup, and Round 3 order-independent conflicting duplicates', () => {
    const singleBefore: LockShiftSnapshot = {
      url: 'https://example.test/a',
      innerWidth: 1280,
      innerHeight: 800,
      clientWidth: 1265,
      scrollbarWidthPx: 15,
      scrollX: 0,
      scrollY: 0,
      direction: 'ltr',
      rootScrollbarGutter: 'auto',
      rootOverflowY: 'auto',
      bodyOverflowY: 'visible',
      landmarks: [
        { selector: 'main', role: 'main', tag: 'main', position: 'static', rect: makeBoxRect(100, 0, 1000, 600) },
      ],
    };
    const singleOpen: LockShiftSnapshot = {
      ...singleBefore,
      clientWidth: 1280,
      scrollbarWidthPx: 0,
      bodyOverflowY: 'hidden',
      landmarks: [
        { selector: 'main', role: 'main', tag: 'main', position: 'static', rect: makeBoxRect(108, 0, 1000, 600) },
      ],
    };
    expect(analyzeOverlayScrollLockShift(singleBefore, singleOpen, singleBefore, 'en').detected).toBe(false);

    const twoBefore: LockShiftSnapshot = {
      ...singleBefore,
      landmarks: [
        ...singleBefore.landmarks,
        { selector: 'header', role: 'banner', tag: 'header', position: 'static', rect: makeBoxRect(100, 0, 1000, 60) },
      ],
    };
    const twoOpen: LockShiftSnapshot = {
      ...singleOpen,
      landmarks: [
        ...singleOpen.landmarks,
        { selector: 'header', role: 'banner', tag: 'header', position: 'static', rect: makeBoxRect(108, 0, 1000, 60) },
      ],
    };
    const urlChangedRes = analyzeOverlayScrollLockShift(
      twoBefore,
      twoOpen,
      { ...twoBefore, url: 'https://example.test/b' },
      'en',
    );
    expect(urlChangedRes.detected).toBe(false);
    expect(urlChangedRes.excludedReason).toBe('route-changed');

    // Duplicate same landmark selector does NOT count as 2 landmarks
    const dupBefore: LockShiftSnapshot = {
      ...singleBefore,
      landmarks: [
        { selector: 'main', role: 'main', tag: 'main', position: 'static', rect: makeBoxRect(100, 0, 1000, 600) },
        { selector: 'main', role: 'main', tag: 'main', position: 'static', rect: makeBoxRect(100, 0, 1000, 600) },
      ],
    };
    const dupOpen: LockShiftSnapshot = {
      ...singleOpen,
      landmarks: [
        { selector: 'main', role: 'main', tag: 'main', position: 'static', rect: makeBoxRect(108, 0, 1000, 600) },
        { selector: 'main', role: 'main', tag: 'main', position: 'static', rect: makeBoxRect(108, 0, 1000, 600) },
      ],
    };
    const dupRes = analyzeOverlayScrollLockShift(dupBefore, dupOpen, dupBefore, 'en');
    expect(dupRes.detected).toBe(false);
    expect(dupRes.shiftedLandmarks).toHaveLength(1);

    // Round 3 Blocker 5: conflicting duplicate entries for 2nd landmark in `open` MUST be 100% order-independent!
    const hdrShifted = {
      selector: 'header',
      role: 'banner',
      tag: 'header',
      position: 'static',
      rect: makeBoxRect(108, 0, 1000, 60),
    };
    const hdrUnshifted = {
      selector: 'header',
      role: 'banner',
      tag: 'header',
      position: 'static',
      rect: makeBoxRect(100, 0, 1000, 60),
    };
    const mainShifted = {
      selector: 'main',
      role: 'main',
      tag: 'main',
      position: 'static',
      rect: makeBoxRect(108, 0, 1000, 600),
    };
    const orderAB = analyzeOverlayScrollLockShift(
      twoBefore,
      { ...twoOpen, landmarks: [mainShifted, hdrShifted, hdrUnshifted] },
      twoBefore,
      'en',
    );
    const orderBA = analyzeOverlayScrollLockShift(
      twoBefore,
      { ...twoOpen, landmarks: [mainShifted, hdrUnshifted, hdrShifted] },
      twoBefore,
      'en',
    );
    expect(orderAB.detected).toBe(false);
    expect(orderBA.detected).toBe(false);
    expect(orderAB).toEqual(orderBA);
  });
});
