import { describe, expect, it } from 'vitest';
import { analyzeSpacingAndGeometry } from '../src/core/spacing-rules.js';
import type { VisualAtom } from '../src/core/types.js';

const viewport = { width: 390, height: 844 };

function atom(
  id: string, left: number, right: number, top: number, bottom: number,
  overrides: Partial<VisualAtom> = {},
): VisualAtom {
  return {
    id, label: id, selector: `#${id}`, tag: 'button', kind: 'control', subKind: 'button',
    regionId: 'reg-1', ancestorAtomIds: [],
    rect: {
      left, top, right, bottom, width: right - left, height: bottom - top,
      midX: (left + right) / 2, midY: (top + bottom) / 2,
    },
    ...overrides,
  };
}

describe('viewport margin context', () => {
  const menu = atom('A-1', 299.11, 382, 61.31, 99.5, { inCardHeader: true });
  const title = atom('A-2', 16, 374, 232.41, 261.2, {
    kind: 'heading', subKind: 'heading', tag: 'h1', selector: 'div > main > header > h1',
    regionId: 'reg-2', inCardHeader: true,
  });
  const margins = (atoms: VisualAtom[]) => analyzeSpacingAndGeometry(atoms, viewport)
    .findings.filter(f => f.rule === 'viewport-margin-asymmetry');

  it('does not pair a lone header action with the edge of a centered title in another region', () => {
    expect(margins([menu, title])).toEqual([]);
    expect(margins([title, menu])).toEqual([]);
  });

  it('measures a repeated 16/8 body inset even with an unrelated outer action', () => {
    const rows = [320, 400].map(y => atom(`row-${y}`, 16, 382, y, y + 40, { regionId: 'body' }));
    const outer = atom('action', 340, 386, 20, 60);
    expect(margins([outer, ...rows])).toMatchObject([{
      crossRegion: false, deltaPx: 8, subject: { regionId: 'body' },
      spacingMetrics: { measuredPx: 8, expectedPx: 16 },
    }]);
  });

  it('retains cross-region edges of one visual row or a shared content container', () => {
    const left = atom('left', 16, 174, 100, 150, { directParentId: 'main' });
    const right = atom('right', 190, 382, 105, 145, { regionId: 'reg-2' });
    const lower = atom('lower', 190, 382, 300, 340, { regionId: 'reg-2', directParentId: 'main' });
    for (const pair of [[left, right], [left, lower]]) {
      expect(margins(pair)).toMatchObject([{ crossRegion: true, deltaPx: 8 }]);
      expect(margins(pair.slice().reverse())).toEqual(margins(pair));
    }
  });

  it('accepts staggered body columns when both outer edges recur across regions', () => {
    const columns = [
      atom('a', 16, 156, 100, 140),
      atom('b', 215, 382, 200, 240, { regionId: 'reg-2' }),
      atom('c', 16, 164, 300, 340, { regionId: 'reg-3' }),
      atom('d', 210, 382, 400, 440, { regionId: 'reg-4' }),
    ];
    expect(margins(columns.slice(0, 3))).toEqual([]);
    expect(margins(columns)).toMatchObject([{ crossRegion: true, deltaPx: 8 }]);
  });
});

describe('horizontal navigation gap context', () => {
  function item(list: number, index: number, left: number, right: number): VisualAtom {
    return atom(`item-${list}-${index}`, left, right, 8, 48, {
      tag: 'a', controlTag: 'icon-button', hasDistinctSurface: false, inNavContainer: true,
      selector: `nav > ul:nth-of-type(${list}) > li:nth-of-type(${index}) > a`,
    });
  }
  const gaps = (atoms: VisualAtom[]) => analyzeSpacingAndGeometry(atoms, viewport, { gridStepPx: 8 });

  it('keeps only the final touching pair in the sampled 90/96/0 row', () => {
    const row = [item(1, 1, 8, 54), item(2, 1, 144, 192), item(2, 4, 288, 334), item(2, 5, 334, 382)];
    for (const order of [row, row.slice().reverse()]) {
      const result = gaps(order);
      expect(result.findings.some(f => f.rule === 'sibling-gap-inconsistent')).toBe(false);
      expect(result.gridCandidates).toBe(1);
    }
    const complete = [...row, item(2, 2, 192, 240), item(2, 3, 240, 288)];
    expect(gaps(complete).gridCandidates).toBe(4);
  });

  it('does not bridge missing list indices even when the apparent gap is small', () => {
    const row = [item(1, 1, 8, 48), item(1, 3, 62, 102), item(1, 4, 110, 150)];
    expect(gaps(row).gridCandidates).toBe(1);
    expect(gaps(row).findings.some(f => f.rule === 'sibling-gap-inconsistent')).toBe(false);
  });

  it('splits two complete lists while preserving outliers within a reversed list', () => {
    const row = [item(1, 1, 8, 48), item(1, 2, 56, 96), item(2, 1, 110, 150), item(2, 2, 158, 198)];
    expect(gaps(row).findings.some(f => f.rule === 'sibling-gap-inconsistent')).toBe(false);
    const reversed = row.map((a, i) => item(1, 4 - i, a.rect.left, a.rect.right));
    expect(gaps(reversed).findings.filter(f => f.rule === 'sibling-gap-inconsistent'))
      .toMatchObject([{ spacingMetrics: { measuredPx: 14, expectedPx: 8 } }]);
  });

  it.each([14, 0])('keeps a real %i px outlier between two 8 px gaps', gap => {
    const row = [item(1, 1, 8, 48), item(1, 2, 56, 96),
      item(1, 3, 96 + gap, 136 + gap), item(1, 4, 144 + gap, 184 + gap)];
    const opaque = row.map(a => ({ ...a, selector: `#${a.id}` }));
    for (const controls of [row, opaque]) {
      expect(gaps(controls).findings.filter(f => f.rule === 'sibling-gap-inconsistent'))
        .toMatchObject([{ spacingMetrics: { measuredPx: gap, expectedPx: 8 } }]);
    }
  });
});
