import { describe, expect, it } from 'vitest';
import {
  analyzeResponsiveSweep,
  buildResponsiveSweepWidths,
  detectSweepCrushesInTriple,
  detectSweepFractures,
  SlidingSweepWindow,
  type SweepWidthSummary,
} from '../../../src/core/dynamic/sweep.js';
import {
  buildUniqueSweepAtomIndex,
  detectSweepNarrowDegradations,
  detectSweepTypographyScaling,
  SWEEP_TRUNCATION_ROLES,
  type SweepAtomSummary,
  type SweepTypographyTrackWidth,
} from '../../../src/core/dynamic/sweep-diagnostics.js';
import { box } from '../../properties/harness.js';

function makeSummary(
  width: number,
  overrides: Partial<SweepWidthSummary> = {},
): SweepWidthSummary {
  return {
    width,
    height: 800,
    findingCount: 0,
    overflowFindingCount: 0,
    collisionFindingCount: 0,
    horizontalOverflowPx: 0,
    gridScore: 100,
    atoms: [],
    ...overrides,
  };
}

function makeSweepAtom(
  identity: string,
  left: number,
  top: number,
  width: number,
  height: number,
  overrides: Partial<SweepAtomSummary> = {},
): SweepAtomSummary {
  return {
    identity,
    selector: `[data-testid="${identity}"]`,
    kind: 'control',
    rect: box(left, top, width, height),
    ...overrides,
  };
}

describe('core/dynamic/sweep: width planning, sliding window, fractures, and non-monotonic crushes', () => {
  it('plans descending deduplicated sweep widths clamped to [200, 7680] within 12 widths and bounds SlidingSweepWindow to 3', () => {
    expect(buildResponsiveSweepWidths()).toEqual([1440, 1280, 1024, 768, 430, 375, 320]);

    const manyCandidates = [
      199, 200, 7681, 1200, 1100, 960, 900, 899, 640, 600, 599, 500, 499, 360, 359, 768, 1024.5,
    ];
    const planned = buildResponsiveSweepWidths(manyCandidates);
    expect(planned.length).toBe(12);
    expect(planned[0]).toBe(1440);
    expect(planned.every((w, i) => i === 0 || planned[i - 1] > w)).toBe(true);
    expect(planned).not.toContain(199);
    expect(planned).not.toContain(7681);
    expect(planned).not.toContain(1024.5);

    // Explicit maxWidths > 12 must still clamp strictly to 12.
    expect(buildResponsiveSweepWidths(manyCandidates, { maxWidths: 20 }).length).toBe(12);

    const capped = buildResponsiveSweepWidths([900, 600], { maxWidths: 4 });
    expect(capped).toEqual([1440, 1280, 1024, 768]);

    const win = new SlidingSweepWindow();
    for (const w of [1440, 1280, 1024, 768, 430]) {
      win.push(makeSummary(w));
    }
    expect(win.current().length).toBe(3);
    expect(win.current().map((s) => s.width)).toEqual([1024, 768, 430]);
    win.clear();
    expect(win.current()).toEqual([]);
  });

  it('detects small-range fractures flanked by clean neighbors while staying 0 FP on persistent defects', () => {
    const fractured = detectSweepFractures(
      [
        makeSummary(1280, { horizontalOverflowPx: 0, findingCount: 0 }),
        makeSummary(768, { horizontalOverflowPx: 14.5, overflowFindingCount: 1, findingCount: 2 }),
        makeSummary(375, { horizontalOverflowPx: 1.5, findingCount: 0 }),
      ],
      'en',
    );
    expect(fractured.length).toBe(1);
    expect(fractured[0].kind).toBe('small-range-fracture');
    expect(fractured[0].affectedWidth).toBe(768);
    expect(fractured[0].widerCleanWidth).toBe(1280);
    expect(fractured[0].narrowerCleanWidth).toBe(375);
    expect(fractured[0].findingDelta).toBe(2);
    expect(fractured[0].affectsScore).toBe(false);
    expect(fractured[0].affectsGate).toBe(false);

    // Persistent overflow down to narrowest width has NO clean narrower neighbor -> 0 FP.
    const persistent = detectSweepFractures([
      makeSummary(1280, { horizontalOverflowPx: 0 }),
      makeSummary(768, { horizontalOverflowPx: 20, overflowFindingCount: 1 }),
      makeSummary(375, { horizontalOverflowPx: 18, overflowFindingCount: 1 }),
    ]);
    expect(persistent).toEqual([]);

    // Sub-threshold horizontal overflow (< 4px, 0 overflow/collision findings) -> 0 FP.
    const benign = detectSweepFractures([
      makeSummary(1280),
      makeSummary(768, { horizontalOverflowPx: 3.9 }),
      makeSummary(375),
    ]);
    expect(benign).toEqual([]);
  });

  it('detects non-monotonic crushes while exempting normal reflows and ambiguous duplicate identities', () => {
    const seen = new Set<string>();
    const wSum = makeSummary(1280, {
      atoms: [
        makeSweepAtom('search', 20, 20, 240, 40),
        makeSweepAtom('normal-card', 20, 80, 240, 120),
        makeSweepAtom('dup', 20, 220, 200, 40),
        makeSweepAtom('dup', 240, 220, 200, 40),
      ],
    });
    const mSum = makeSummary(768, {
      atoms: [
        makeSweepAtom('search', 20, 20, 90, 40), // < 0.55*240=132, rebounds by 110 >= 40, < 0.7*200=140
        makeSweepAtom('normal-card', 20, 80, 180, 120), // gentle shrink
        makeSweepAtom('dup', 20, 220, 50, 40),
      ],
    });
    const nSum = makeSummary(375, {
      atoms: [
        makeSweepAtom('search', 20, 20, 200, 40),
        makeSweepAtom('normal-card', 20, 80, 320, 120),
        makeSweepAtom('dup', 20, 220, 200, 40),
      ],
    });

    const crushes = detectSweepCrushesInTriple(wSum, mSum, nSum, seen, 'en');
    expect(crushes.length).toBe(1);
    expect(crushes[0].identity).toBe('search');
    expect(crushes[0].crushedAtWidth).toBe(768);
    expect(crushes[0].widthAtWider).toBe(240);
    expect(crushes[0].widthAtCrushed).toBe(90);
    expect(crushes[0].widthAtNarrower).toBe(200);
    expect(crushes[0].affectsScore).toBe(false);
    expect(crushes[0].affectsGate).toBe(false);

    // Repeating same triple deduplicates via seenCrushes.
    expect(detectSweepCrushesInTriple(wSum, mSum, nSum, seen, 'en')).toEqual([]);

    // Full analyzeResponsiveSweep propagates truncated flag and stays non-scoring.
    const full = analyzeResponsiveSweep([wSum, { ...mSum, truncated: true }, nSum], 'en');
    expect(full.truncated).toBe(true);
    expect(full.crushes.length).toBe(1);
    expect(full.affectsScore).toBe(false);
    expect(full.affectsGate).toBe(false);
  });
});

describe('core/dynamic/sweep-diagnostics: narrow degradations and cross-breakpoint typography scaling', () => {
  it('enforces unique atom indexing, role allowlist, 0.5px ellipsis & 2.5px clip knife-edges, RTL edge, scroll exemption, and collision diff', () => {
    const idx = buildUniqueSweepAtomIndex(
      makeSummary(768, {
        ambiguousIds: ['pre-ambig'],
        atoms: [
          makeSweepAtom('pre-ambig', 0, 0, 80, 32),
          makeSweepAtom('dup-item', 0, 40, 80, 32),
          makeSweepAtom('dup-item', 100, 40, 80, 32),
          makeSweepAtom('uniq-item', 0, 80, 80, 32),
        ],
      }),
    );
    expect([...idx.unique.keys()]).toEqual(['uniq-item']);
    expect(idx.ambiguous.has('pre-ambig')).toBe(true);
    expect(idx.ambiguous.has('dup-item')).toBe(true);

    expect(SWEEP_TRUNCATION_ROLES.has('nav-item')).toBe(true);
    expect(SWEEP_TRUNCATION_ROLES.has('button-solid')).toBe(true);
    expect(SWEEP_TRUNCATION_ROLES.has('body-prose')).toBe(false);
    expect(SWEEP_TRUNCATION_ROLES.has('caption-meta')).toBe(false);

    // Same widths return [] even when second frame carries a new truncation (kills `!(wSum.width > nSum.width)` -> `false`).
    expect(
      detectSweepNarrowDegradations(
        makeSummary(430, { atoms: [makeSweepAtom('same-w', 10, 10, 100, 32, { role: 'nav-item', isEllipsisTruncated: false })] }),
        makeSummary(430, { atoms: [makeSweepAtom('same-w', 10, 10, 60, 32, { role: 'nav-item', isEllipsisTruncated: true, ellipsisOverflowPx: 8 })] }),
        new Set(),
      ),
    ).toEqual([]);

    const wider = makeSummary(768, {
      ambiguousIds: ['ambig-wide'],
      atoms: [
        makeSweepAtom('ambig-wide', 10, 0, 100, 32, { role: 'nav-item', isEllipsisTruncated: false }),
        makeSweepAtom('nav-cut', 10, 10, 100, 32, { role: 'nav-item', isEllipsisTruncated: false, ellipsisOverflowPx: 0 }),
        makeSweepAtom('nav-edge', 10, 50, 100, 32, { role: 'button-solid', isEllipsisTruncated: false, ellipsisOverflowPx: 0 }),
        makeSweepAtom('body-cut', 10, 90, 200, 32, { role: 'body-prose', isEllipsisTruncated: false, ellipsisOverflowPx: 0 }),
        makeSweepAtom('clip-hit', 10, 130, 100, 32, { rightClipOverflowPx: 2.5 }), // exact <= 2.5 -> unclipped in wider
        makeSweepAtom('clip-low', 10, 170, 100, 32, { rightClipOverflowPx: 0 }),
        makeSweepAtom('clip-rtl', 10, 210, 100, 32, { rightClipOverflowPx: 0, isRtl: true }),
        makeSweepAtom('clip-scroll', 10, 250, 100, 32, { rightClipOverflowPx: 0, hasHorizontalScrollAncestor: true }),
        makeSweepAtom('clip-already', 10, 290, 100, 32, { rightClipOverflowPx: 3.0 }),
        // Collision candidates: disjoint in wider, pre-existing 1.5x1.5 overlap, touching by 1px X or 1px Y, and widerPairSet hit.
        makeSweepAtom('col-b', 10, 340, 80, 32),
        makeSweepAtom('col-a', 100, 340, 80, 32),
        makeSweepAtom('pre-a', 10, 390, 80, 32),
        makeSweepAtom('pre-b', 88.5, 420.5, 80, 32), // overlaps by 1.5x1.5 > 1 in wider (kills 1->2!)
        makeSweepAtom('touch-a', 10, 460, 80, 32),
        makeSweepAtom('touch-b', 89, 460, 80, 32), // ovW === 1 -> NOT colliding in wider
        makeSweepAtom('touchy-a', 10, 500, 80, 32),
        makeSweepAtom('touchy-b', 10, 531, 80, 32), // ovH === 1 -> NOT colliding in wider (kills ovH > 1 -> >= 1!)
        makeSweepAtom('listed-a', 10, 580, 80, 32),
        makeSweepAtom('listed-b', 120, 580, 80, 32),
      ],
      collisionPairs: [
        { idA: 'listed-a', idB: 'listed-b', selectorA: '#la', selectorB: '#lb' }, // already listed in wider -> skipped
      ],
    });

    const narrower = makeSummary(320, {
      atoms: [
        makeSweepAtom('ambig-wide', 10, 0, 60, 32, { role: 'nav-item', isEllipsisTruncated: true, ellipsisOverflowPx: 9 }),
        makeSweepAtom('nav-cut', 10, 10, 60, 32, { role: 'nav-item', isEllipsisTruncated: true, ellipsisOverflowPx: 0.51 }),
        makeSweepAtom('nav-edge', 10, 50, 60, 32, { role: 'button-solid', isEllipsisTruncated: true, ellipsisOverflowPx: 0.5 }), // exact 0.5 -> 0 FP
        makeSweepAtom('body-cut', 10, 90, 120, 32, { role: 'body-prose', isEllipsisTruncated: true, ellipsisOverflowPx: 14 }), // excluded role -> 0 FP
        makeSweepAtom('clip-hit', 10, 130, 80, 32, { rightClipOverflowPx: 2.51 }), // > 2.5 -> fires right
        makeSweepAtom('clip-low', 10, 170, 80, 32, { rightClipOverflowPx: 2.5 }), // exact 2.5 -> 0 FP
        makeSweepAtom('clip-rtl', 10, 210, 80, 32, { rightClipOverflowPx: 6, isRtl: true }), // fires left
        makeSweepAtom('clip-scroll', 10, 250, 80, 32, { rightClipOverflowPx: 20, hasHorizontalScrollAncestor: true }), // exempted
        makeSweepAtom('clip-already', 10, 290, 80, 32, { rightClipOverflowPx: 5.0 }), // already clipped in wider
        makeSweepAtom('col-b', 10, 340, 80, 32),
        makeSweepAtom('col-a', 70, 340, 80, 32),
        makeSweepAtom('pre-a', 10, 390, 80, 32),
        makeSweepAtom('pre-b', 70, 390, 80, 32),
        makeSweepAtom('touch-a', 10, 460, 80, 32),
        makeSweepAtom('touch-b', 60, 460, 80, 32),
        makeSweepAtom('touchy-a', 10, 500, 80, 32),
        makeSweepAtom('touchy-b', 10, 510, 80, 32),
        makeSweepAtom('listed-a', 10, 580, 80, 32),
        makeSweepAtom('listed-b', 50, 580, 80, 32),
      ],
      collisionPairs: [
        { idA: 'ambig-wide', idB: 'col-a', selectorA: '#aw', selectorB: '#col-a' },
        { idA: 'col-b', idB: 'col-a', selectorA: '#col-b', selectorB: '#col-a' },
        { idA: 'pre-a', idB: 'pre-b', selectorA: '#pre-a', selectorB: '#pre-b' },
        { idA: 'touch-a', idB: 'touch-b', selectorA: '#touch-a', selectorB: '#touch-b' },
        { idA: 'touchy-a', idB: 'touchy-b', selectorA: '#touchy-a', selectorB: '#touchy-b' },
        { idA: 'listed-a', idB: 'listed-b', selectorA: '#la', selectorB: '#lb' },
      ],
    });

    const seen = new Set<string>();
    const degradations = detectSweepNarrowDegradations(wider, narrower, seen, 'en');

    const truncs = degradations.filter((d) => d.kind === 'breakpoint-new-truncation');
    expect(truncs.length).toBe(1);
    expect(truncs[0].identity).toBe('nav-cut');
    expect(truncs[0].ellipsisOverflowPx).toBe(0.51);

    const clips = degradations.filter((d) => d.kind === 'breakpoint-right-edge-clip');
    expect(clips.length).toBe(2);
    expect(clips.find((c) => c.identity === 'clip-hit')?.edge).toBe('right');
    expect(clips.find((c) => c.identity === 'clip-rtl')?.edge).toBe('left');

    const colls = degradations.filter((d) => d.kind === 'breakpoint-inline-collision');
    expect(colls.length).toBe(3);
    const colPair = colls.find((c) => c.idA === 'col-a');
    expect(colPair).toBeDefined();
    expect(colPair!.idB).toBe('col-b');
    expect(colls.some((c) => c.idA === 'pre-a')).toBe(false);
    expect(colls.some((c) => c.idA === 'listed-a')).toBe(false);
    expect(colls.some((c) => c.idA === 'touch-a')).toBe(true);
    expect(colls.some((c) => c.idA === 'touchy-a')).toBe(true);

    // Repeating with the same seenKeys deduplicates all emitted degradations.
    expect(detectSweepNarrowDegradations(wider, narrower, seen, 'en')).toEqual([]);
  });

  it('enforces missed-downscale (delta 0.75, frozen >= 13, >= 2 peer roles) and tablet-overscale (1.18x) knife-edges', () => {
    // 1. Single track -> [].
    expect(detectSweepTypographyScaling([{ width: 768, atoms: [] }])).toEqual([]);

    // 2. Missed-downscale exact knife-edges: fontSize 13 (exact MIN_FROZEN_FONT_SIZE), delta 0.75 vs 0.70.
    const downscaleTracks: SweepTypographyTrackWidth[] = [
      {
        width: 430,
        atoms: [
          { identity: 'h1', selector: '#h1', role: 'page-title', fontSizePx: 13 },
          { identity: 'h2', selector: '#h2', role: 'section-heading', fontSizePx: 13 },
          { identity: 'btn-frozen', selector: '#btn-frozen', role: 'button-solid', fontSizePx: 13 }, // exact 13, expected 12.25 -> delta 0.75 exact!
          { identity: 'btn-small', selector: '#btn-small', role: 'nav-item', fontSizePx: 12 }, // < 13 -> exempt
          { identity: 'btn-moved', selector: '#btn-moved', role: 'form-label', fontSizePx: 16 }, // shrinks 0.3 >= 0.25 -> exempt
        ],
      },
      {
        width: 320,
        atoms: [
          { identity: 'h1', selector: '#h1', role: 'page-title', fontSizePx: 12.25 }, // -0.75 exact!
          { identity: 'h2', selector: '#h2', role: 'section-heading', fontSizePx: 12.25 }, // -0.75 exact!
          { identity: 'btn-frozen', selector: '#btn-frozen', role: 'button-solid', fontSizePx: 13 },
          { identity: 'btn-small', selector: '#btn-small', role: 'nav-item', fontSizePx: 12 },
          { identity: 'btn-moved', selector: '#btn-moved', role: 'form-label', fontSizePx: 15.7 },
        ],
      },
    ];
    const downFindings = detectSweepTypographyScaling(downscaleTracks, 'en');
    expect(downFindings.length).toBe(1);
    expect(downFindings[0].reason).toBe('missed-downscale');
    expect(downFindings[0].identity).toBe('btn-frozen');
    expect(downFindings[0].widerFontSize).toBe(13);
    expect(downFindings[0].narrowerFontSize).toBe(13);
    expect(downFindings[0].affectsScore).toBe(false);
    expect(downFindings[0].affectsGate).toBe(false);

    // Sub-threshold downscale (0.70 < 0.75) -> 0 FP (kills MIN_DOWNSCALE_DELTA 0.75 -> 0.675!).
    expect(
      detectSweepTypographyScaling([
        {
          width: 430,
          atoms: [
            { identity: 'h1', selector: '#h1', role: 'page-title', fontSizePx: 13 },
            { identity: 'h2', selector: '#h2', role: 'section-heading', fontSizePx: 13 },
            { identity: 'btn', selector: '#btn', role: 'button-solid', fontSizePx: 13 },
          ],
        },
        {
          width: 320,
          atoms: [
            { identity: 'h1', selector: '#h1', role: 'page-title', fontSizePx: 12.3 },
            { identity: 'h2', selector: '#h2', role: 'section-heading', fontSizePx: 12.3 },
            { identity: 'btn', selector: '#btn', role: 'button-solid', fontSizePx: 13 },
          ],
        },
      ]),
    ).toEqual([]);

    // Only 1 shrinking peer role -> 0 FP (kills `shrinkingRoles.length < 2` -> `< 1`).
    const onePeerShrink = detectSweepTypographyScaling([
      {
        width: 430,
        atoms: [
          { identity: 'h1', selector: '#h1', role: 'page-title', fontSizePx: 28 },
          { identity: 'btn', selector: '#btn', role: 'button-solid', fontSizePx: 16 },
        ],
      },
      {
        width: 320,
        atoms: [
          { identity: 'h1', selector: '#h1', role: 'page-title', fontSizePx: 22 },
          { identity: 'btn', selector: '#btn', role: 'button-solid', fontSizePx: 16 },
        ],
      },
    ]);
    expect(onePeerShrink).toEqual([]);

    // Role-level fallback when node identities differ between snapshots.
    const roleFallback = detectSweepTypographyScaling([
      {
        width: 430,
        atoms: [
          { identity: 'w-h1', selector: '#h1', role: 'page-title', fontSizePx: 28 },
          { identity: 'w-h2', selector: '#h2', role: 'section-heading', fontSizePx: 20 },
          { identity: 'w-btn', selector: '#btn', role: 'button-solid', fontSizePx: 16 },
        ],
      },
      {
        width: 320,
        atoms: [
          { identity: 'n-h1', selector: '#h1', role: 'page-title', fontSizePx: 24 },
          { identity: 'n-h2', selector: '#h2', role: 'section-heading', fontSizePx: 17 },
          { identity: 'n-btn', selector: '#btn', role: 'button-solid', fontSizePx: 16 },
        ],
      },
    ]);
    expect(roleFallback.length).toBe(1);
    expect(roleFallback[0].reason).toBe('missed-downscale');
    expect(roleFallback[0].identity).toBeUndefined();
    expect(roleFallback[0].role).toBe('button-solid');

    // 3. Tablet-overscale knife-edge: 1.17x (0 FP) vs 1.19x (triggers), plus Hero exemption & desktop-above exemption.
    const tabletTracks: SweepTypographyTrackWidth[] = [
      {
        width: 1440,
        atoms: [
          { identity: 'hit', selector: '#hit', role: 'section-heading', fontSizePx: 18 },
          { identity: 'below', selector: '#below', role: 'section-heading', fontSizePx: 18 },
          { identity: 'hero', selector: '#hero', role: 'page-title', fontSizePx: 28, isHeroLike: true },
          { identity: 'under-desk', selector: '#under-desk', role: 'section-heading', fontSizePx: 24 },
        ],
      },
      {
        width: 768,
        atoms: [
          { identity: 'hit', selector: '#hit', role: 'section-heading', fontSizePx: 19.04 }, // 19.04/16 = 1.19 >= 1.18 and > 18
          { identity: 'below', selector: '#below', role: 'section-heading', fontSizePx: 18.72 }, // 18.72/16 = 1.17 < 1.18 -> 0 FP
          { identity: 'hero', selector: '#hero', role: 'page-title', fontSizePx: 36, isHeroLike: true }, // Hero exempt
          { identity: 'under-desk', selector: '#under-desk', role: 'section-heading', fontSizePx: 22 }, // <= desktop 24 -> 0 FP
        ],
      },
      {
        width: 393,
        atoms: [
          { identity: 'hit', selector: '#hit', role: 'section-heading', fontSizePx: 16 },
          { identity: 'below', selector: '#below', role: 'section-heading', fontSizePx: 16 },
          { identity: 'hero', selector: '#hero', role: 'page-title', fontSizePx: 24, isHeroLike: true },
          { identity: 'under-desk', selector: '#under-desk', role: 'section-heading', fontSizePx: 16 },
        ],
      },
    ];
    const tabletFindings = detectSweepTypographyScaling(tabletTracks, 'en');
    expect(tabletFindings.length).toBe(1);
    expect(tabletFindings[0].reason).toBe('tablet-overscale');
    expect(tabletFindings[0].identity).toBe('hit');
    expect(tabletFindings[0].tabletWidth).toBe(768);
    expect(tabletFindings[0].tabletFontSize).toBe(19.04);
  });
});
