import { describe, expect, it } from 'vitest';
import {
  AI_SLOP_SIGNAL_CATALOG,
  AI_SLOP_SIGNAL_IDS,
  CRAFT_ADVISORY_CATALOG,
  CRAFT_ADVISORY_IDS,
} from '../../../src/core/advisories/catalog.js';
import { evaluateLayoutCraftAdvisories } from '../../../src/core/advisories/craft-layout.js';
import type { VisualAtom } from '../../../src/core/types/atom.js';
import type { BoxRect } from '../../../src/core/types/bounds.js';
import type { TypographySample } from '../../../src/core/types/typography.js';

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

function atom(id: string, r: BoxRect, overrides: Partial<VisualAtom> = {}): VisualAtom {
  return {
    id,
    kind: 'card',
    tag: 'div',
    label: id,
    selector: `#${id}`,
    regionId: 'main',
    directParentId: 'stack-p',
    ancestorAtomIds: [],
    rect: r,
    ...overrides,
  };
}

function sample(
  id: string,
  role: TypographySample['role'],
  fontSize: number,
  r: BoxRect,
  overrides: Partial<TypographySample> = {},
): TypographySample {
  return {
    sampleId: id,
    atomId: id,
    source: 'css-computed',
    selector: `#${id}`,
    label: id,
    role,
    fontSize,
    unit: 'px',
    script: 'latin',
    rect: r,
    ...overrides,
  };
}

function stackWithGaps(gaps: readonly number[], left = 20, width = 300, height = 40): VisualAtom[] {
  const out: VisualAtom[] = [];
  let y = 20;
  for (let i = 0; i <= gaps.length; i++) {
    out.push(atom(`it-${String(i).padStart(2, '0')}`, box(left, y, width, height)));
    if (i < gaps.length) y += height + gaps[i];
  }
  return out;
}

describe('advisories craft-layout deep edge cases & mutation killers', () => {
  it('kills separator/heading overlap 15/16px knife-edge, descending heading sort, zero-dim atom/heading filters, and 64-item parent cap', () => {
    const stack = stackWithGaps([10, 10, 40, 10], 20, 300, 40); // gap between it-02 (bottom=160) and it-03 (top=200)

    // M-018, M-019: horizontal overlap ox = 16 splits run (0 items); ox = 15 does NOT split (1 item!)
    // Stack spans x=[20..320]. Separator at x=[304..360] overlaps [304..320] => ox = 16!
    const ox16 = evaluateLayoutCraftAdvisories({
      retainedAtoms: stack,
      separatorRects: [box(304, 178, 56, 2)],
    });
    expect(ox16.items).toEqual([]);

    // Separator at x=[305..360] overlaps [305..320] => ox = 15 (< 16) -> does NOT split!
    const ox15 = evaluateLayoutCraftAdvisories({
      retainedAtoms: stack,
      separatorRects: [box(305, 178, 56, 2)],
    });
    expect(ox15.items).toHaveLength(1);

    // M-039: supply two headings in DESCENDING midY order so sorting ascending by midY is required for monotonic scan!
    const descHeadings = evaluateLayoutCraftAdvisories({
      retainedAtoms: stack,
      typographySamples: [
        sample('h-low', 'section-heading', 18, box(20, 400, 200, 24)),
        sample('h-mid', 'section-heading', 18, box(20, 170, 200, 20)), // splits gap [160..200]!
      ],
    });
    expect(descHeadings.items).toEqual([]);

    // M-037, M-038: zero-width or zero-height heading sample inside gap MUST NOT split run!
    expect(
      evaluateLayoutCraftAdvisories({
        retainedAtoms: stack,
        typographySamples: [
          sample('h-zw', 'section-heading', 18, box(20, 170, 0, 20)),
          sample('h-zh', 'section-heading', 18, box(20, 170, 200, 0)),
        ],
      }).items,
    ).toHaveLength(1);

    // M-030..M-032: zero-width or zero-height atoms do NOT turn a 4-item stack into a 5-item stack
    const fourPlusZero = [
      ...stackWithGaps([10, 40, 10]),
      atom('zero-w', box(20, 260, 0, 40)),
      atom('zero-h', box(20, 310, 300, 0)),
    ];
    expect(
      evaluateLayoutCraftAdvisories({ retainedAtoms: fourPlusZero }).skips.find(
        (s) => s.id === 'vertical-rhythm-gap-outlier',
      )!.reason,
    ).toBe('insufficient-isomorphic-items');

    // M-034..M-036: 64-item parent cap:
    // 65 items where gap[63] (between item 63 and item 64, 0-indexed) is 40px and all prior gaps are 10px -> item 64 capped out -> 0 items!
    const gaps64Tail = Array.from({ length: 64 }, (_, i) => (i === 63 ? 40 : 10));
    expect(evaluateLayoutCraftAdvisories({ retainedAtoms: stackWithGaps(gaps64Tail) }).items).toEqual([]);
    // 64 items where gap[62] (between item 62 and item 63, the 64th item!) is 40px -> item 63 IS included -> 1 item!
    const gaps63Tail = Array.from({ length: 63 }, (_, i) => (i === 62 ? 40 : 10));
    expect(evaluateLayoutCraftAdvisories({ retainedAtoms: stackWithGaps(gaps63Tail) }).items).toHaveLength(1);
  });

  it('kills mobile-list-row-boxed-control-bloat label guards, two-column sameRowAsPrev bound, lineCount=2, and pitch=0/161 guards', () => {
    const mkCtrl = (id: string, left: number, top: number) =>
      atom(id, box(left, top, 100, 44), {
        kind: 'control',
        subKind: 'button',
        hasDistinctSurface: true,
        directParentId: 'm-list',
        fontSizePx: 14,
      });

    // M-094, M-096, M-097: disabled / ambiguousMixedStyle / excluded-decorative / fontSize=0 samples cannot form rows
    const badSamples = evaluateLayoutCraftAdvisories({
      platform: 'ios',
      viewportWidth: 390,
      retainedAtoms: [mkCtrl('c0', 220, 20), mkCtrl('c1', 220, 90), mkCtrl('c2', 220, 160)],
      typographySamples: [
        sample('l0', 'form-label', 14, box(16, 30, 120, 20), { groupContainerId: 'm-list', isDisabled: true }),
        sample('l1', 'form-label', 14, box(16, 100, 120, 20), { groupContainerId: 'm-list', ambiguousMixedStyle: true }),
        sample('l2', 'form-label', 0, box(16, 170, 120, 20), { groupContainerId: 'm-list' }),
      ],
    });
    expect(badSamples.items).toEqual([]);
    expect(badSamples.skips.find((s) => s.id === 'mobile-list-row-boxed-control-bloat')!.reason).toBe(
      'no-single-line-settings-list',
    );

    // M-098, M-100: label-atom fallback rejects disabled & fontSizePx=0 & non-label atoms
    const badFallback = evaluateLayoutCraftAdvisories({
      platform: 'ios',
      viewportWidth: 390,
      retainedAtoms: [
        mkCtrl('c0', 220, 20),
        mkCtrl('c1', 220, 90),
        mkCtrl('c2', 220, 160),
        atom('al0', box(16, 30, 120, 20), { kind: 'control', subKind: 'label', directParentId: 'm-list', isDisabled: true, fontSizePx: 14 }),
        atom('al1', box(16, 100, 120, 20), { kind: 'control', subKind: 'label', directParentId: 'm-list', fontSizePx: 0 }),
        atom('al2', box(16, 170, 120, 20), { kind: 'control', subKind: 'button', directParentId: 'm-list', fontSizePx: 14 }),
      ],
    });
    expect(badFallback.items).toEqual([]);

    // M-114: lineCount === 2 sets anyMultiline=true and excludes the row (leaving 2 rows < 3 -> skipped!)
    const lineCount2 = evaluateLayoutCraftAdvisories({
      platform: 'ios',
      viewportWidth: 390,
      retainedAtoms: [mkCtrl('c0', 220, 20), mkCtrl('c1', 220, 90), mkCtrl('c2', 220, 160)],
      typographySamples: [
        sample('l0', 'form-label', 14, box(16, 30, 120, 20), { groupContainerId: 'm-list', lineCount: 2 }),
        sample('l1', 'form-label', 14, box(16, 100, 120, 20), { groupContainerId: 'm-list', lineCount: 1 }),
        sample('l2', 'form-label', 14, box(16, 170, 120, 20), { groupContainerId: 'm-list', lineCount: 1 }),
      ],
    });
    expect(lineCount2.items).toEqual([]);

    // M-103..M-107: two-column row (same midY) passed in unsorted order:
    // Left column has (lblL at x=10..80, ctrlL at x=90..190); right column has ctrlR at x=250..350 with NO label of its own!
    // Because sameRowAsPrev sets leftBound = prevRowRight (190), ctrlR MUST NOT borrow lblL!
    // Only 2 single-column rows (y=20 and y=90) actually pair -> < 3 -> 0 items!
    const twoCol = evaluateLayoutCraftAdvisories({
      platform: 'ios',
      viewportWidth: 390,
      retainedAtoms: [
        mkCtrl('c-row1-right', 250, 20),
        mkCtrl('c-row2-left', 90, 90),
        mkCtrl('c-row1-left', 90, 20),
      ],
      typographySamples: [
        sample('lbl-row1', 'form-label', 14, box(10, 30, 70, 20), { groupContainerId: 'm-list' }),
        sample('lbl-row2', 'form-label', 14, box(10, 100, 70, 20), { groupContainerId: 'm-list' }),
      ],
    });
    expect(twoCol.items).toEqual([]);

    // M-128, M-132: 3 rows where two share identical rowTop (pitch === 0) and third is 170px away (> 160) -> pitches=[] -> clean!
    const zeroAndHugePitch = evaluateLayoutCraftAdvisories({
      platform: 'ios',
      viewportWidth: 390,
      retainedAtoms: [mkCtrl('c0', 220, 20), mkCtrl('c1', 220, 20), mkCtrl('c2', 220, 190)],
      typographySamples: [
        sample('l0', 'form-label', 14, box(16, 30, 120, 20), { groupContainerId: 'm-list' }),
        sample('l1', 'form-label', 14, box(16, 200, 120, 20), { groupContainerId: 'm-list' }),
      ],
    });
    expect(zeroAndHugePitch.items).toEqual([]);
  });

  it('verifies AI_SLOP_SIGNAL_CATALOG (S1..S10) and CRAFT_ADVISORY_CATALOG (9 items) against independent literal baselines', () => {
    const expectedSlopIds = ['S1', 'S2', 'S3', 'S4', 'S5', 'S6', 'S7', 'S8', 'S9', 'S10'] as const;
    const expectedCraftIds = [
      'peer-filter-label-inconsistency',
      'kpi-orphan-last-row',
      'desktop-primary-nav-ellipsis',
      'type-scale-sprawl',
      'workspace-heading-body-scale-imbalance',
      'control-font-proportion-imbalance',
      'vertical-rhythm-gap-outlier',
      'mobile-list-row-boxed-control-bloat',
      'dark-icon-glare-patch',
    ] as const;

    expect(AI_SLOP_SIGNAL_IDS).toEqual(expectedSlopIds);
    for (const id of expectedSlopIds) {
      const entry = AI_SLOP_SIGNAL_CATALOG[id];
      expect(entry.id).toBe(id);
      expect(['color', 'structure', 'type']).toContain(entry.dimension);
      expect(entry.titleZh.length).toBeGreaterThan(2);
      expect(entry.titleEn.length).toBeGreaterThan(2);
    }

    expect(CRAFT_ADVISORY_IDS).toEqual(expectedCraftIds);
    for (const id of expectedCraftIds) {
      const entry = CRAFT_ADVISORY_CATALOG[id];
      expect(entry.id).toBe(id);
      expect(entry.titleZh.length).toBeGreaterThan(2);
      expect(entry.titleEn.length).toBeGreaterThan(2);
    }
  });
});
