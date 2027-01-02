import { describe, expect, it } from 'vitest';
import { analyzeGridUnexpectedHoles } from '../../../src/core/dynamic/grid.js';
import { analyzeHeadingHierarchyInversions } from '../../../src/core/dynamic/heading.js';
import {
  analyzeResponsiveSweep,
  buildResponsiveSweepWidths,
  detectSweepCrushesInTriple,
  detectSweepFractures,
  detectSweepNarrowDegradations,
  detectSweepTypographyScaling,
  MAX_ADJACENT_SWEEP_SUMMARIES,
  MAX_SWEEP_WIDTHS,
  SlidingSweepWindow,
  type SweepAtomSummary,
  type SweepWidthSummary,
} from '../../../src/core/dynamic/sweep.js';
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

function makeSummary(
  width: number,
  atoms: readonly SweepAtomSummary[],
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
    atoms,
    ...overrides,
  };
}

function makeVisualAtom(id: string, rect: BoxRect, overrides: Partial<VisualAtom> = {}): VisualAtom {
  return {
    id,
    kind: 'card',
    subKind: 'card',
    tag: 'div',
    label: id,
    text: id,
    selector: `#${id}`,
    regionId: 'main',
    directParentId: 'grid-1',
    ancestorAtomIds: [],
    rect,
    ...overrides,
  };
}

describe('Dynamic #107 responsive-sweep — width planning, sliding window, fractures & non-monotonic crush', () => {
  it('plans deduplicated descending widths merging @media ±1px up to MAX_SWEEP_WIDTHS (12) and caps SlidingSweepWindow at 3', () => {
    // Independent literals (avoid R-07 self-referencing MAX_SWEEP_WIDTHS / MAX_ADJACENT_SWEEP_SUMMARIES)
    expect(MAX_SWEEP_WIDTHS).toBe(12);
    expect(MAX_ADJACENT_SWEEP_SUMMARIES).toBe(3);

    const widths = buildResponsiveSweepWidths([769, 768, 767, 900, 899, 640, 639, 500, 499]);
    expect(widths).toHaveLength(12);
    expect([...widths].sort((a, b) => b - a)).toEqual(widths);
    expect(widths).toContain(1440);
    expect(widths).toContain(320);

    const win = new SlidingSweepWindow();
    for (const w of [1440, 1280, 1024, 768]) {
      win.push(makeSummary(w, []));
    }
    expect(win.current()).toHaveLength(3);
    expect(win.current().map((s) => s.width)).toEqual([1280, 1024, 768]);
  });

  it('detects small-range-fracture (mid width overflow >= 4px while wider & narrower < 2px clean) and non-monotonic-crush', () => {
    const fractures = detectSweepFractures(
      [
        makeSummary(1024, [], { horizontalOverflowPx: 0 }),
        makeSummary(768, [], { horizontalOverflowPx: 18, overflowFindingCount: 1, findingCount: 2 }),
        makeSummary(640, [], { horizontalOverflowPx: 1.5 }),
      ],
      'en',
    );
    expect(fractures).toHaveLength(1);
    expect(fractures[0]).toMatchObject({
      kind: 'small-range-fracture',
      affectsScore: false,
      affectsGate: false,
      affectedWidth: 768,
      widerCleanWidth: 1024,
      narrowerCleanWidth: 640,
      horizontalOverflowPx: 18,
    });

    // Sub-threshold mid overflow (3.9px, 0 findings) -> 0 fractures
    expect(
      detectSweepFractures([
        makeSummary(1024, [], { horizontalOverflowPx: 0 }),
        makeSummary(768, [], { horizontalOverflowPx: 3.9 }),
        makeSummary(640, [], { horizontalOverflowPx: 0 }),
      ]),
    ).toEqual([]);

    // Non-monotonic crush: card is 300px at 1024, crushed to 120px at 768 (< 0.55*300 & < 0.7*260), rebounds to 260px at 430
    const crushRes = detectSweepCrushesInTriple(
      makeSummary(1024, [
        { identity: 'card:main', selector: '#card-main', kind: 'card', rect: box(20, 40, 300, 100) },
        { identity: 'dup:item', selector: '.dup', kind: 'card', rect: box(20, 200, 300, 80) },
        { identity: 'dup:item', selector: '.dup', kind: 'card', rect: box(340, 200, 300, 80) },
      ]),
      makeSummary(768, [
        { identity: 'card:main', selector: '#card-main', kind: 'card', rect: box(20, 40, 120, 100) },
        { identity: 'dup:item', selector: '.dup', kind: 'card', rect: box(20, 200, 100, 80) },
      ]),
      makeSummary(430, [
        { identity: 'card:main', selector: '#card-main', kind: 'card', rect: box(20, 40, 260, 100) },
        { identity: 'dup:item', selector: '.dup', kind: 'card', rect: box(20, 200, 260, 80) },
      ]),
      new Set<string>(),
      'en',
    );
    expect(crushRes).toHaveLength(1);
    expect(crushRes[0]).toMatchObject({
      kind: 'non-monotonic-crush',
      identity: 'card:main',
      crushedAtWidth: 768,
      widthAtWider: 300,
      widthAtCrushed: 120,
      widthAtNarrower: 260,
    });
  });
});

describe('Dynamic #107 sweep-diagnostics — narrowest degradations & cross-breakpoint typography scaling', () => {
  it('enforces breakpoint-new-truncation, breakpoint-right-edge-clip (LTR/RTL) & breakpoint-inline-collision knife-edges', () => {
    const wider = makeSummary(430, [
      { identity: 'nav-1', selector: '#nav-1', kind: 'control', role: 'nav-item', rect: box(16, 16, 120, 36), isEllipsisTruncated: false },
      { identity: 'nav-sub', selector: '#nav-sub', kind: 'control', role: 'nav-item', rect: box(150, 16, 120, 36), isEllipsisTruncated: false },
      { identity: 'prose-1', selector: '#prose-1', kind: 'heading', role: 'body-prose', rect: box(16, 70, 380, 40), isEllipsisTruncated: false },
      { identity: 'btn-clip', selector: '#btn-clip', kind: 'control', role: 'button-solid', rect: box(16, 130, 140, 36), rightClipOverflowPx: 0 },
      { identity: 'btn-rtl', selector: '#btn-rtl', kind: 'control', role: 'button-solid', rect: box(180, 130, 140, 36), rightClipOverflowPx: 2.5, isRtl: true },
      { identity: 'btn-scroll', selector: '#btn-scroll', kind: 'control', role: 'button-solid', rect: box(16, 180, 140, 36), rightClipOverflowPx: 0 },
      // Colliding pair at 320 (disjoint at 430) vs pre-existing overlapping pair (already overlapping at 430 -> must NOT report!)
      { identity: 'col-a', selector: '#col-a', kind: 'control', rect: box(16, 240, 120, 36) },
      { identity: 'col-b', selector: '#col-b', kind: 'control', rect: box(156, 240, 120, 36) },
      { identity: 'pre-a', selector: '#pre-a', kind: 'control', rect: box(16, 300, 120, 36) },
      { identity: 'pre-b', selector: '#pre-b', kind: 'control', rect: box(100, 300, 120, 36) },
    ]);

    const narrower = makeSummary(
      320,
      [
        // Truncation overflow 0.52 > 0.5 -> fires; 0.5 <= 0.5 -> clean; body-prose excluded
        { identity: 'nav-1', selector: '#nav-1', kind: 'control', role: 'nav-item', rect: box(16, 16, 90, 36), isEllipsisTruncated: true, ellipsisOverflowPx: 0.52 },
        { identity: 'nav-sub', selector: '#nav-sub', kind: 'control', role: 'nav-item', rect: box(120, 16, 90, 36), isEllipsisTruncated: true, ellipsisOverflowPx: 0.5 },
        { identity: 'prose-1', selector: '#prose-1', kind: 'heading', role: 'body-prose', rect: box(16, 70, 280, 40), isEllipsisTruncated: true, ellipsisOverflowPx: 14 },
        // Right clip 2.55 > 2.5 -> fires (LTR right); RTL 3.0 -> fires (left); scroll ancestor excluded
        { identity: 'btn-clip', selector: '#btn-clip', kind: 'control', role: 'button-solid', rect: box(16, 130, 140, 36), rightClipOverflowPx: 2.55 },
        { identity: 'btn-rtl', selector: '#btn-rtl', kind: 'control', role: 'button-solid', rect: box(180, 130, 140, 36), rightClipOverflowPx: 3.0, isRtl: true },
        { identity: 'btn-scroll', selector: '#btn-scroll', kind: 'control', role: 'button-solid', rect: box(16, 180, 140, 36), rightClipOverflowPx: 12, hasHorizontalScrollAncestor: true },
        { identity: 'col-a', selector: '#col-a', kind: 'control', rect: box(16, 240, 140, 36) },
        { identity: 'col-b', selector: '#col-b', kind: 'control', rect: box(130, 240, 140, 36) },
        { identity: 'pre-a', selector: '#pre-a', kind: 'control', rect: box(16, 300, 120, 36) },
        { identity: 'pre-b', selector: '#pre-b', kind: 'control', rect: box(100, 300, 120, 36) },
      ],
      {
        collisionPairs: [
          { idA: 'col-a', idB: 'col-b', selectorA: '#col-a', selectorB: '#col-b' },
          { idA: 'pre-a', idB: 'pre-b', selectorA: '#pre-a', selectorB: '#pre-b' },
        ],
      },
    );

    const degs = detectSweepNarrowDegradations(wider, narrower, new Set<string>(), 'en');
    expect(degs.filter((d) => d.kind === 'breakpoint-new-truncation')).toHaveLength(1);
    expect(degs.find((d) => d.kind === 'breakpoint-new-truncation')).toMatchObject({
      identity: 'nav-1',
      widerWidth: 430,
      narrowerWidth: 320,
    });

    const clips = degs.filter((d) => d.kind === 'breakpoint-right-edge-clip');
    expect(clips).toHaveLength(2);
    expect(clips.find((c) => c.identity === 'btn-clip')?.edge).toBe('right');
    expect(clips.find((c) => c.identity === 'btn-rtl')?.edge).toBe('left');

    const colls = degs.filter((d) => d.kind === 'breakpoint-inline-collision');
    expect(colls).toHaveLength(1);
    expect(colls[0]).toMatchObject({ idA: 'col-a', idB: 'col-b' });
    // Equal widths return [] and reversed arg order auto-normalizes
    expect(detectSweepNarrowDegradations(wider, wider, new Set())).toEqual([]);
    expect(detectSweepNarrowDegradations(narrower, wider, new Set(), 'en')).toHaveLength(degs.length);

    // Pre-existing collision knife-edge: 1.0px overlap at wide is NOT colliding (emits new collision), 1.5px IS colliding (suppressed)
    const edgeWide = makeSummary(430, [
      { identity: 't1', selector: '#t1', kind: 'control', rect: box(0, 0, 100, 30) },
      { identity: 't2', selector: '#t2', kind: 'control', rect: box(99, 0, 100, 30) }, // ovW = 1.0 -> disjoint
    ]);
    const edgeNarrow = makeSummary(
      320,
      [
        { identity: 't1', selector: '#t1', kind: 'control', rect: box(0, 0, 100, 30) },
        { identity: 't2', selector: '#t2', kind: 'control', rect: box(80, 0, 100, 30) },
      ],
      { collisionPairs: [{ idA: 't1', idB: 't2', selectorA: '#t1', selectorB: '#t2' }] },
    );
    expect(detectSweepNarrowDegradations(edgeWide, edgeNarrow, new Set())).toHaveLength(1);
  });

  it('detects missed-downscale (atom + role fallback + 0.75/13px knife-edges) and tablet-overscale (1.18x knife-edge, hero excluded)', () => {
    const findings = detectSweepTypographyScaling(
      [
        {
          width: 1440,
          atoms: [
            { identity: 'h1', selector: '#h1', role: 'page-title', fontSizePx: 28 },
            { identity: 'sec', selector: '#sec', role: 'section-heading', fontSizePx: 20 },
            { identity: 'sec-ok', selector: '#sec-ok', role: 'card-title', fontSizePx: 20 },
            { identity: 'btn-frozen', selector: '#btn-frozen', role: 'button-solid', fontSizePx: 13 }, // exact MIN_FROZEN_FONT_SIZE = 13
            { identity: 'btn-tiny', selector: '#btn-tiny', role: 'button-ghost', fontSizePx: 12.9 }, // < 13px floor
            { identity: 'hero-h1', selector: '#hero-h1', role: 'page-title', fontSizePx: 36, isHeroLike: true },
          ],
        },
        {
          width: 768,
          atoms: [
            { identity: 'h1', selector: '#h1', role: 'page-title', fontSizePx: 28 },
            // Tablet overscale knife-edge: 23.6 / 20 = 1.18x (>= 1.18 & > desktop 20) fires; 23.4 / 20 = 1.17x stays clean!
            { identity: 'sec', selector: '#sec', role: 'section-heading', fontSizePx: 23.6 },
            { identity: 'sec-ok', selector: '#sec-ok', role: 'card-title', fontSizePx: 23.4 },
            { identity: 'btn-frozen', selector: '#btn-frozen', role: 'button-solid', fontSizePx: 13 },
            { identity: 'btn-tiny', selector: '#btn-tiny', role: 'button-ghost', fontSizePx: 12.9 },
            { identity: 'hero-h1', selector: '#hero-h1', role: 'page-title', fontSizePx: 54, isHeroLike: true },
          ],
        },
        {
          width: 430,
          atoms: [
            { identity: 'h1', selector: '#h1', role: 'page-title', fontSizePx: 24 },
            { identity: 'sec', selector: '#sec', role: 'section-heading', fontSizePx: 20 },
            { identity: 'sec-ok', selector: '#sec-ok', role: 'card-title', fontSizePx: 20 },
            { identity: 'btn-frozen', selector: '#btn-frozen', role: 'button-solid', fontSizePx: 13 },
            { identity: 'btn-tiny', selector: '#btn-tiny', role: 'button-ghost', fontSizePx: 12.9 },
            { identity: 'hero-h1', selector: '#hero-h1', role: 'page-title', fontSizePx: 32, isHeroLike: true },
          ],
        },
        {
          width: 320,
          atoms: [
            // Both page-title (24->20) and section-heading (20->17) shrink by >= 0.75, while btn-frozen stays 13
            { identity: 'h1', selector: '#h1', role: 'page-title', fontSizePx: 20 },
            { identity: 'sec', selector: '#sec', role: 'section-heading', fontSizePx: 17 },
            { identity: 'sec-ok', selector: '#sec-ok', role: 'card-title', fontSizePx: 17 },
            { identity: 'btn-frozen', selector: '#btn-frozen', role: 'button-solid', fontSizePx: 13 },
            { identity: 'btn-tiny', selector: '#btn-tiny', role: 'button-ghost', fontSizePx: 12.9 },
            { identity: 'hero-h1', selector: '#hero-h1', role: 'page-title', fontSizePx: 28, isHeroLike: true },
          ],
        },
      ],
      'en',
    );

    expect(findings.some((f) => f.reason === 'missed-downscale' && f.identity === 'btn-frozen')).toBe(true);
    expect(findings.some((f) => f.identity === 'btn-tiny')).toBe(false);
    expect(findings.some((f) => f.reason === 'tablet-overscale' && f.identity === 'sec')).toBe(true);
    expect(findings.some((f) => f.reason === 'tablet-overscale' && f.identity === 'sec-ok')).toBe(false);
    expect(findings.some((f) => f.identity === 'hero-h1')).toBe(false);

    // Role-level fallback when offline snapshots have different atom IDs across widths
    const roleFallback = detectSweepTypographyScaling(
      [
        {
          width: 393,
          atoms: [
            { identity: 'w-h1', selector: '#h1', role: 'page-title', fontSizePx: 24 },
            { identity: 'w-h2', selector: '#h2', role: 'section-heading', fontSizePx: 18 },
            { identity: 'w-btn', selector: '#btn', role: 'button-solid', fontSizePx: 16 },
          ],
        },
        {
          width: 320,
          atoms: [
            { identity: 'n-h1', selector: '#h1', role: 'page-title', fontSizePx: 20 },
            { identity: 'n-h2', selector: '#h2', role: 'section-heading', fontSizePx: 15 },
            { identity: 'n-btn', selector: '#btn', role: 'button-solid', fontSizePx: 16 },
          ],
        },
      ],
      'en',
    );
    expect(roleFallback).toHaveLength(1);
    expect(roleFallback[0]).toMatchObject({ reason: 'missed-downscale', role: 'button-solid' });

    // Full analyzeResponsiveSweep aggregates everything with affectsScore/affectsGate: false
    const combined = analyzeResponsiveSweep([makeSummary(1280, []), makeSummary(768, []), makeSummary(320, [])]);
    expect(combined.affectsScore).toBe(false);
    expect(combined.affectsGate).toBe(false);
    expect(combined.widthsEvaluated).toEqual([1280, 768, 320]);
  });
});

describe('Dynamic #107 Static Structural Comparisons — heading-hierarchy-inversion & grid-unexpected-hole', () => {
  it('detects heading-hierarchy-inversion (>= 2px and >= 1.1x) within same section and isolates distinct sections', () => {
    const atoms: VisualAtom[] = [
      // Section A: h2=18px, h3=20px (diff=2px, ratio=1.111 >= 1.1 -> fires)
      makeVisualAtom('h2-a', box(20, 20, 200, 26), { kind: 'heading', subKind: 'heading', tag: 'h2', headingLevel: 2, fontSizePx: 18, directParentId: 'sec-a' }),
      makeVisualAtom('h3-a', box(20, 60, 200, 28), { kind: 'heading', subKind: 'heading', tag: 'h3', headingLevel: 3, fontSizePx: 20, directParentId: 'sec-a' }),
      // Section B: h2=20px, h3=21.8px (diff=1.8 < 2 -> clean)
      makeVisualAtom('h2-b', box(20, 120, 200, 28), { kind: 'heading', subKind: 'heading', tag: 'h2', headingLevel: 2, fontSizePx: 20, directParentId: 'sec-b' }),
      makeVisualAtom('h3-b', box(20, 160, 200, 28), { kind: 'heading', subKind: 'heading', tag: 'h3', headingLevel: 3, fontSizePx: 21.8, directParentId: 'sec-b' }),
    ];
    const invs = analyzeHeadingHierarchyInversions(atoms, 'en');
    expect(invs).toHaveLength(1);
    expect(invs[0]).toMatchObject({
      kind: 'heading-hierarchy-inversion',
      higherLevelAtomId: 'h2-a',
      lowerLevelAtomId: 'h3-a',
      affectsScore: false,
      affectsGate: false,
    });
  });

  it('detects non-last-row grid-unexpected-hole while keeping last-row orphan & staggered masonry 0 FP', () => {
    // 2x3 grid with missing cell at row 0, col 1 -> fires
    const withHole: VisualAtom[] = [
      makeVisualAtom('g00', box(20, 20, 120, 80)),
      makeVisualAtom('g02', box(300, 20, 120, 80)),
      makeVisualAtom('g10', box(20, 120, 120, 80)),
      makeVisualAtom('g11', box(160, 120, 120, 80)),
      makeVisualAtom('g12', box(300, 120, 120, 80)),
    ];
    const holes = analyzeGridUnexpectedHoles(withHole, 'en');
    expect(holes).toHaveLength(1);
    expect(holes[0]).toMatchObject({
      kind: 'grid-unexpected-hole',
      rowIndex: 0,
      colIndex: 1,
      affectsScore: false,
      affectsGate: false,
    });

    // Last-row trailing orphan (missing row 1 col 2) -> 0 FP
    const lastRowOrphan: VisualAtom[] = [
      makeVisualAtom('o00', box(20, 20, 120, 80)),
      makeVisualAtom('o01', box(160, 20, 120, 80)),
      makeVisualAtom('o02', box(300, 20, 120, 80)),
      makeVisualAtom('o10', box(20, 120, 120, 80)),
      makeVisualAtom('o11', box(160, 120, 120, 80)),
    ];
    expect(analyzeGridUnexpectedHoles(lastRowOrphan)).toEqual([]);

    // Staggered masonry (vertically overlapping row tracks: 60 < 0 + 80 - 8) -> 0 FP
    const masonry: VisualAtom[] = [
      makeVisualAtom('m1', box(20, 20, 120, 80)),
      makeVisualAtom('m2', box(160, 20, 120, 80)),
      makeVisualAtom('m3', box(20, 110, 120, 80)),
      makeVisualAtom('m4', box(160, 130, 120, 80)),
    ];
    expect(analyzeGridUnexpectedHoles(masonry)).toEqual([]);
  });
});
