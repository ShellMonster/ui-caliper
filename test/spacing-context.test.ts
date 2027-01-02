import { chromium } from 'playwright';
import { describe, expect, it } from 'vitest';
import { analyzeCaptureSnapshot, type CaptureSnapshot } from '../src/index.js';
import { extractVisualAtomsInBrowser } from '../src/adapters/web/programs/extractVisualAtomsInBrowser.js';
import { analyzeSpacingAndGeometry } from '../src/core/rules/spacing/analyze.js';
import type { VisualAtom } from '../src/core/types/atom.js';

const viewport = { width: 390, height: 844 };

function permutations<T>(items: T[]): T[][] {
  if (!items.length) return [[]];
  return items.flatMap((item, i) =>
    permutations(items.filter((_, j) => i !== j)).map(rest => [item, ...rest]));
}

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

  it.each(['web', 'ios', 'android'] as const)('prefers a matching row among tied %s edges', platform => {
    const left = atom('body-l', 16, 56, 160, 200, { regionId: 'left' });
    const right = atom('body-r', 342, 382, 160, 200, { regionId: 'right' });
    const header = atom('a', 16, 56, 8, 48);
    const action = atom('b', 342, 382, 68, 108, { regionId: 'action' });
    for (const extras of [[header], [action], [header, action]]) {
      for (const order of permutations([...extras, left, right])) {
        const found = analyzeSpacingAndGeometry(order, viewport, { platform })
          .findings.filter(f => f.rule === 'viewport-margin-asymmetry');
        expect(found).toMatchObject([{
          anchor: { id: left.id }, subject: { id: right.id }, crossRegion: true,
          spacingMetrics: { measuredPx: 8, expectedPx: 16 },
        }]);
      }
    }
  });

  it('finds off-center rows and shared containers behind multiple tied edges', () => {
    const extras = Array.from({ length: 100 }, (_, i) =>
      atom(`a-${i}`, 16, 56, i * 5, i * 5 + 4, { regionId: `other-${i}` }));
    const tall = atom('tall', 16, 56, 520, 640, { directParentId: 'body' });
    const short = atom('short', 342, 382, 630, 650, { regionId: 'right' });
    const lower = atom('lower', 342, 382, 710, 750, { regionId: 'right', directParentId: 'body' });
    for (const end of [short, lower, { ...lower, directParentId: undefined, regionId: tall.regionId }]) {
      expect(margins([...extras, tall, end])).toMatchObject([{
        anchor: { id: tall.id }, subject: { id: end.id }, deltaPx: 8,
      }]);
    }
    expect(margins([...extras, tall, { ...short, rect: { ...short.rect, top: 631, bottom: 651, midY: 641 } }]))
      .toEqual([]);
  });
});

describe('horizontal navigation gap context', () => {
  function item(list: number, index: number, left: number, right: number): VisualAtom {
    return atom(`item-${list}-${index}`, left, right, 8, 48, {
      tag: 'a', controlTag: 'icon-button', hasDistinctSurface: false, inNavContainer: true,
      navGroupId: `list-${list}`,
      selector: `nav > ul:nth-of-type(${list}) > li:nth-of-type(${index}) > a`,
    });
  }
  const gaps = (atoms: VisualAtom[]) => analyzeSpacingAndGeometry(atoms, viewport, { gridStepPx: 8 });

  it('keeps only the final touching pair in the sampled 90/96/0 row', () => {
    const row = [item(1, 1, 8, 54), item(2, 1, 144, 192), item(2, 4, 288, 334), item(2, 5, 334, 382)]
      .map(a => ({ ...a, navGroupId: undefined }));
    const partial = row.map((a, i) => i === 0 || i === 3
      ? { ...a, selector: `#${a.id}`, inNavContainer: undefined } : a);
    for (const order of [row, row.slice().reverse(), partial]) {
      const result = gaps(order);
      expect(result.findings.some(f => f.rule === 'sibling-gap-inconsistent')).toBe(false);
      expect(result.gridCandidates).toBe(1);
    }
    const complete = [...row, item(2, 2, 192, 240), item(2, 3, 240, 288)]
      .map(a => ({ ...a, navGroupId: undefined }));
    expect(gaps(complete).gridCandidates).toBe(4);
    const singleGroup = row.map(a => ({ ...a, navGroupId: 'one-row' }));
    expect(gaps(singleGroup).findings.filter(f => f.rule === 'sibling-gap-inconsistent'))
      .toMatchObject([{ spacingMetrics: { measuredPx: 96, expectedPx: 90 } }]);
  });

  it('preserves wide gaps without evidence of a compact navigation cluster', () => {
    const row = [item(1, 1, 8, 28), item(1, 2, 118, 138), item(1, 3, 234, 254), item(1, 4, 344, 364)]
      .map(a => ({ ...a, navGroupId: undefined }));
    expect(gaps(row).findings.filter(f => f.rule === 'sibling-gap-inconsistent'))
      .toMatchObject([{ spacingMetrics: { measuredPx: 96, expectedPx: 90 } }]);
  });

  it('splits a small gap only with evidence of an intervening visible item', () => {
    const row = [item(1, 1, 8, 48), item(1, 3, 62, 102), item(1, 4, 110, 150)];
    const interrupted = [{ ...row[0], navGroupId: 'before' }, ...row.slice(1)];
    expect(gaps(interrupted).gridCandidates).toBe(1);
    expect(gaps(interrupted).findings.some(f => f.rule === 'sibling-gap-inconsistent')).toBe(false);
    expect(gaps(row).gridCandidates).toBe(2);
    expect(gaps(row).findings.some(f => f.rule === 'sibling-gap-inconsistent')).toBe(true);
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

describe('rendered navigation groups in Chromium', () => {
  const style = `<style>
    body { margin: 8px }
    nav, ul { display: flex; list-style: none; margin: 0; padding: 0 }
    button { width: 40px; height: 40px; display: block }
  </style>`;
  const analyzeRow = (atoms: VisualAtom[]) => {
    const { findings, gridCandidates } = analyzeSpacingAndGeometry(atoms, viewport, { gridStepPx: 8 });
    return { gridCandidates, gaps: findings.filter(f => f.rule === 'sibling-gap-inconsistent') };
  };

  async function replay(atoms: VisualAtom[], missing: number[]) {
    const snapshot: CaptureSnapshot = {
      platform: 'web', unit: 'px', scaleFactor: 1, target: 'local', title: 'nav',
      viewport: { ...viewport, id: 'mobile', label: 'mobile' },
      atoms: atoms.map((a, i) => missing.includes(i) ? { ...a, navGroupId: undefined } : a),
    };
    const { analysis } = await analyzeCaptureSnapshot(JSON.parse(JSON.stringify(snapshot)), {
      spacingOptions: { gridStepPx: 8 },
    });
    return {
      gridCandidates: analysis.perf.gridCandidates,
      gaps: analysis.findings.filter(f => f.rule === 'sibling-gap-inconsistent'),
    };
  }

  it.each([0, 14])('replays a %i px outlier with partial group IDs without joining separate lists', async gap => {
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage({ viewport });
      const pair = (id: string, offset = 0) => `<li style="margin-left:${offset}px"><button id="${id}1">A</button></li>
        <li style="margin-left:8px"><button id="${id}2">B</button></li>`;
      await page.setContent(style + `<nav><ul>${pair('a')}<li hidden></li>${pair('b', gap)}</ul></nav>`);
      const { atoms } = await page.evaluate(extractVisualAtomsInBrowser, {});
      expect(atoms).toHaveLength(4);
      expect(atoms[0].navGroupId).toBeDefined();
      expect(new Set(atoms.map(a => a.navGroupId)).size).toBe(1);
      for (const missing of [[], [1], [2], [0, 3], [0, 1, 2, 3]]) {
        expect(await replay(atoms, missing), `missing ${missing}`).toMatchObject({
          gridCandidates: 3,
          gaps: [{ anchor: { id: atoms[1].id }, subject: { id: atoms[2].id },
            spacingMetrics: { measuredPx: gap, expectedPx: 8 } }],
        });
      }

      await page.setContent(style + `<nav style="gap:${gap}px"><ul>${pair('a')}</ul><ul>${pair('b')}</ul></nav>`);
      const split = await page.evaluate(extractVisualAtomsInBrowser, {});
      expect(split.atoms[0].navGroupId).not.toBe(split.atoms[3].navGroupId);
      for (const missing of [[], [1], [2], [1, 2]]) {
        expect((await replay(split.atoms, missing)).gaps).toEqual([]);
      }
    } finally {
      await browser.close();
    }
  });

  it('measures both outliers for all 24 CSS orders with or without hidden siblings and IDs', async () => {
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage({ viewport: { width: 390, height: 1100 } });
      const orders = permutations([0, 1, 2, 3]);
      for (const gap of [0, 14]) {
        for (const hidden of [false, true]) {
          for (const ids of [false, true]) {
            const rows = orders.map((order, row) => order.map((position, i) =>
              `${hidden && i === 2 ? '<li hidden></li>' : ''}
               <li style="order:${position};margin-left:${[0, 8, gap, 8][position]}px">
                 <button ${ids ? `id="button-${row}-${i}"` : ''}>${i}</button>
               </li>`).join(''));
            await page.setContent(style + rows.map(row => `<nav><ul>${row}</ul></nav>`).join(''));
            const { atoms } = await page.evaluate(extractVisualAtomsInBrowser, {});
            expect(atoms).toHaveLength(24 * 4);
            for (let i = 0; i < atoms.length; i += 4) {
              const row = atoms.slice(i, i + 4);
              expect(new Set(row.map(a => a.regionId)).size).toBe(1);
              expect(analyzeRow(row)).toMatchObject({
                gridCandidates: 3, gaps: [{ spacingMetrics: { measuredPx: gap, expectedPx: 8 } }],
              });
            }
          }
        }
      }
    } finally {
      await browser.close();
    }
  }, 20000);

  it('separates identical selector paths and visible unmeasured slots, including narrow ones', async () => {
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage({ viewport });
      const pair = '<li><button>A</button></li><li style="margin-left:8px"><button>B</button></li>';
      const list = `<article><div><ul>${pair}</ul></div></article>`;
      await page.setContent(style + `<nav style="gap:14px">${list}${list}</nav>`);
      const { atoms } = await page.evaluate(extractVisualAtomsInBrowser, {});
      expect(atoms).toHaveLength(4);
      // Depth-8 buildSelector disambiguates sibling <article> branches, while navGroupId still
      // separates groups even when downstream receives identical selector strings.
      expect(atoms[0].selector).not.toBe(atoms[2].selector);
      expect(atoms[0].navGroupId).not.toBe(atoms[2].navGroupId);
      expect(analyzeRow(atoms)).toEqual({ gridCandidates: 2, gaps: [] });
      const duplicatedSelectorAtoms = atoms.map((a, i) => ({ ...a, selector: atoms[i % 2].selector }));
      expect(duplicatedSelectorAtoms[0].selector).toBe(duplicatedSelectorAtoms[2].selector);
      expect(analyzeRow(duplicatedSelectorAtoms)).toEqual({ gridCandidates: 2, gaps: [] });

      await page.setContent(style + `<nav><ul><li><button>X</button></li><li style="width:14px">|</li>${pair}</ul></nav>`);
      const narrow = await page.evaluate(extractVisualAtomsInBrowser, {});
      expect(narrow.atoms).toHaveLength(3);
      expect(analyzeRow(narrow.atoms)).toEqual({ gridCandidates: 1, gaps: [] });

      await page.setContent(style + `<nav style="gap:90px">
        <ul><li><button style="width:46px">A</button></li></ul>
        <ul><li><button style="width:48px">B</button></li>
          <li style="width:48px">C</li><li style="width:48px">D</li>
          <li><button style="width:46px">E</button></li><li><button style="width:48px">F</button></li>
        </ul></nav>`);
      const sampled = await page.evaluate(extractVisualAtomsInBrowser, {});
      expect(sampled.atoms.map(a => a.rect.left)).toEqual([8, 144, 288, 334]);
      expect(analyzeRow(sampled.atoms)).toEqual({ gridCandidates: 1, gaps: [] });
      for (const missing of [[0, 1], [0, 1, 2], [0, 1, 2, 3]]) {
        expect(await replay(sampled.atoms, missing)).toEqual({ gridCandidates: 1, gaps: [] });
      }
    } finally {
      await browser.close();
    }
  });
});
