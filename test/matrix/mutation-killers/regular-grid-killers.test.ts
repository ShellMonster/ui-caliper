import { describe, expect, it } from 'vitest';
import { detectRegularGrids } from '../../../src/core/regular-grid.js';
import type { VisualAtom } from '../../../src/core/types/atom.js';
import type { BoxRect } from '../../../src/core/types/bounds.js';

function makeRect(left: number, top: number, width: number, height: number): BoxRect {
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

function makeCell(
  id: string,
  left: number,
  top: number,
  width = 40,
  height = 30,
  overrides: Partial<VisualAtom> = {},
): VisualAtom {
  return {
    id,
    kind: 'control',
    subKind: 'button',
    tag: 'button',
    selector: `#${id}`,
    label: id,
    rect: makeRect(left, top, width, height),
    regionId: 'main',
    ancestorAtomIds: [],
    ...overrides,
  };
}

function makeMatrix(
  rows: number,
  cols: number,
  opts: {
    originX?: number;
    originY?: number;
    w?: number;
    h?: number;
    hGap?: number;
    vGap?: number;
    prefix?: string;
    overrides?: (r: number, c: number) => Partial<VisualAtom>;
  } = {},
): VisualAtom[] {
  const originX = opts.originX ?? 40;
  const originY = opts.originY ?? 40;
  const w = opts.w ?? 40;
  const h = opts.h ?? 30;
  const hGap = opts.hGap ?? 8;
  const vGap = opts.vGap ?? 8;
  const prefix = opts.prefix ?? 'c';
  const out: VisualAtom[] = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const ov = opts.overrides ? opts.overrides(r, c) : {};
      out.push(makeCell(`${prefix}-${r}-${c}`, originX + c * (w + hGap), originY + r * (h + vGap), w, h, ov));
    }
  }
  return out;
}

describe('mutation killers: regular-grid.ts', () => {
  it('detects 7x6 sparse calendar grid with distinct-height weekday header and enforces exact flush (1.5px) & cardinality boundaries', () => {
    // 7-col calendar: header row (h=18 != 30) at gap=24 exact, sparse first row (cols 4..6), 3 full rows, sparse last row (cols 0..1)
    const cells: VisualAtom[] = [];
    for (let c = 0; c < 7; c++) {
      cells.push(makeCell(`hdr-${c}`, 40 + c * 41.5, 40, 40, 18)); // bottom=58
    }
    const bodyTop0 = 58 + 24; // exact MAX_HEADER_GAP_PX = 24
    for (let c = 4; c < 7; c++) cells.push(makeCell(`r0-${c}`, 40 + c * 41.5, bodyTop0, 40, 30));
    for (let r = 1; r <= 3; r++) {
      for (let c = 0; c < 7; c++) {
        cells.push(makeCell(`r${r}-${c}`, 40 + c * 41.5, bodyTop0 + r * 31.5, 40, 30)); // vGap=1.5 exact, hGap=1.5 exact
      }
    }
    for (let c = 0; c < 2; c++) {
      cells.push(makeCell(`r4-${c}`, 40 + c * 41.5, bodyTop0 + 4 * 31.5, 40, 30));
    }
    const res = detectRegularGrids(cells, new Map());
    expect(res.grids).toHaveLength(1);
    expect(res.grids[0].colCount).toBe(7);
    expect(res.grids[0].headerAtomIds.size).toBe(7);
    expect(res.grids[0].bodyAtomIds.size).toBe(26);
    expect(res.grids[0].isFlushHorizontal).toBe(true);
    expect(res.grids[0].isFlushVertical).toBe(true);

    // Header gap 25 (> 24) must NOT attach header!
    const farHdr = cells.map((a) =>
      a.id.startsWith('hdr-') ? makeCell(a.id, a.rect.left, 39, 40, 18) : a,
    );
    expect(detectRegularGrids(farHdr, new Map()).grids[0].headerAtomIds.size).toBe(0);

    // Non-flush at 1.6px (> 1.5px)
    const nonFlush = detectRegularGrids(makeMatrix(3, 4, { hGap: 1.6, vGap: 1.6 }), new Map());
    expect(nonFlush.grids).toHaveLength(1);
    expect(nonFlush.grids[0].isFlushHorizontal).toBe(false);
    expect(nonFlush.grids[0].isFlushVertical).toBe(false);

    // Cardinality: 3 cols requires 3 rows (2x3 rejected; 3x3 accepted; 2x4 accepted; <6 atoms rejected)
    expect(detectRegularGrids(makeMatrix(2, 3), new Map()).grids).toHaveLength(0);
    expect(detectRegularGrids(makeMatrix(3, 3), new Map()).grids).toHaveLength(1);
    expect(detectRegularGrids(makeMatrix(2, 4), new Map()).grids).toHaveLength(1);
    expect(detectRegularGrids(makeMatrix(1, 5), new Map()).grids).toHaveLength(0);
  });

  it('enforces exact cell size (16x14), gap (-0.5..16), width/height/slot/step tolerances (4/2/2/2), and maxCols=32', () => {
    // MIN_CELL_WIDTH_PX = 16 (16 ok vs 15 reject) & MIN_CELL_HEIGHT_PX = 14 (14 ok vs 13 reject)
    expect(detectRegularGrids(makeMatrix(3, 3, { w: 16, h: 14 }), new Map()).grids).toHaveLength(1);
    expect(detectRegularGrids(makeMatrix(3, 3, { w: 15, h: 14 }), new Map()).grids).toHaveLength(0);
    expect(detectRegularGrids(makeMatrix(3, 3, { w: 16, h: 13 }), new Map()).grids).toHaveLength(0);

    // MAX_CELL_GAP_PX = 16 (16 ok vs 17 reject) & min gap = -0.5 (-0.5 ok vs -0.6 reject)
    expect(detectRegularGrids(makeMatrix(3, 3, { hGap: 16, vGap: 16 }), new Map()).grids).toHaveLength(1);
    expect(detectRegularGrids(makeMatrix(3, 3, { hGap: 17, vGap: 8 }), new Map()).grids).toHaveLength(0);
    expect(detectRegularGrids(makeMatrix(3, 3, { hGap: 8, vGap: 17 }), new Map()).grids).toHaveLength(0);
    expect(detectRegularGrids(makeMatrix(3, 3, { hGap: -0.5, vGap: -0.5 }), new Map()).grids).toHaveLength(1);
    expect(detectRegularGrids(makeMatrix(3, 3, { hGap: -0.6, vGap: 8 }), new Map()).grids).toHaveLength(0);

    // WIDTH_TOL_PX = 4 (44 ok vs 45 reject) & HEIGHT_TOL_PX = 2 (32 ok vs 33 reject) in anchor rows
    const wOk = makeMatrix(3, 4);
    wOk[0] = makeCell('c-0-0', 40, 40, 44, 30); // width diff = 4 exact (keep stepX by shifting? No, col 1 gap drops by 4 -> use last col!)
    const makeLastColDelta = (dw: number, dh: number) => {
      const m = makeMatrix(3, 4, { w: 40, h: 30, hGap: 8, vGap: 8 });
      // Modify last col in row 0: left stays exact, width changes by dw, height by dh
      m[3] = makeCell('c-0-3', 40 + 3 * 48, 40, 40 + dw, 30 + dh);
      return detectRegularGrids(m, new Map()).grids;
    };
    expect(makeLastColDelta(4, 0)).toHaveLength(1);
    expect(makeLastColDelta(4, 0)[0].bodyAtomIds.has('c-0-3')).toBe(true);
    expect(makeLastColDelta(5, 0)[0].bodyAtomIds.has('c-0-3')).toBe(false);
    expect(makeLastColDelta(0, 2)[0].bodyAtomIds.has('c-0-3')).toBe(true);
    expect(makeLastColDelta(0, 3)[0].bodyAtomIds.has('c-0-3')).toBe(false);

    // SLOT_TOL_PX = 2 & STEP_TOL_PX = 2: shift col 3 in row 2 by 2px (matched) vs 3px (unmatched outlier!)
    const mSlotOk = makeMatrix(3, 4, { w: 40, h: 30, hGap: 8, vGap: 8 });
    mSlotOk[11] = makeCell('c-2-3', 40 + 3 * 48 + 2, 40 + 2 * 38, 40, 30);
    expect(detectRegularGrids(mSlotOk, new Map()).grids[0].bodyAtomIds.has('c-2-3')).toBe(true);

    const mSlotBad = makeMatrix(3, 4, { w: 40, h: 30, hGap: 8, vGap: 8 });
    mSlotBad[11] = makeCell('c-2-3', 40 + 3 * 48 + 3, 40 + 2 * 38, 40, 30);
    expect(detectRegularGrids(mSlotBad, new Map()).grids[0].bodyAtomIds.has('c-2-3')).toBe(false);

    // maxCols boundary: 32 accepted vs 33 rejected
    expect(detectRegularGrids(makeMatrix(2, 32, { w: 20, h: 18, hGap: 2, vGap: 2 }), new Map()).grids).toHaveLength(1);
    expect(detectRegularGrids(makeMatrix(2, 33, { w: 20, h: 18, hGap: 2, vGap: 2 }), new Map()).grids).toHaveLength(0);
  });

  it('promotes all-disabled top row at gap diff >= 3, splits blocks at row gap > 24, and enforces outlier/superimposed/card/ordering rules', () => {
    // 1. All-disabled top row promoted to header when gap0 - medRest >= 3 (11 - 8 = 3 exact) vs 2.5 (not promoted!)
    const makeDisHdr = (gap0: number) => {
      const out: VisualAtom[] = [];
      for (let c = 0; c < 4; c++) out.push(makeCell(`dh-0-${c}`, 40 + c * 48, 40, 40, 30, { isDisabled: true }));
      const r1Top = 70 + gap0;
      for (let c = 0; c < 4; c++) out.push(makeCell(`dh-1-${c}`, 40 + c * 48, r1Top, 40, 30));
      for (let c = 0; c < 4; c++) out.push(makeCell(`dh-2-${c}`, 40 + c * 48, r1Top + 38, 40, 30));
      for (let c = 0; c < 4; c++) out.push(makeCell(`dh-3-${c}`, 40 + c * 48, r1Top + 76, 40, 30));
      return detectRegularGrids(out, new Map()).grids[0];
    };
    expect(makeDisHdr(11).headerAtomIds.size).toBe(4);
    expect(makeDisHdr(10.5).headerAtomIds.size).toBe(0);

    // 2. MAX_BODY_ROW_LINK_GAP_PX = 24: two 2x4 blocks separated by 24 (1 grid? wait medRowGap<=16!) vs 25 (2 separate grids!)
    const blockA = makeMatrix(2, 4, { originY: 40, w: 40, h: 30, hGap: 8, vGap: 8, prefix: 'ba' }); // row1 bottom = 108
    const blockB25 = makeMatrix(2, 4, { originY: 133, w: 40, h: 30, hGap: 8, vGap: 8, prefix: 'bb' }); // gap = 25 > 24 -> 2 grids!
    const twoGrids = detectRegularGrids([...blockB25, ...blockA], new Map());
    expect(twoGrids.grids).toHaveLength(2);
    expect(twoGrids.grids[0].id).toBe('RG-1');
    expect(twoGrids.grids[0].bodyBounds.top).toBe(40);
    expect(twoGrids.grids[1].id).toBe('RG-2');
    expect(twoGrids.grids[1].bodyBounds.top).toBe(133);

    // 3. Single-outlier guard (1 independent unmatched allowed when matched>=3; 2 independent unmatched rejects row!)
    const mOut1 = [
      ...makeMatrix(3, 4, { originX: 40, originY: 40, w: 40, h: 30, hGap: 8, vGap: 8 }),
      makeCell('extra-1', 40 + 4 * 48 + 30, 40 + 2 * 38, 70, 30), // 1 unmatched on row 2 (matched=4>=3 -> row 2 still matched!)
    ];
    expect(detectRegularGrids(mOut1, new Map()).grids[0].bodyAtomIds.size).toBe(12);

    const mOut2 = [
      ...makeMatrix(3, 4, { originX: 40, originY: 40, w: 40, h: 30, hGap: 8, vGap: 8 }),
      makeCell('extra-1', 40 + 4 * 48 + 30, 40 + 2 * 38, 70, 30),
      makeCell('extra-2', 40 + 4 * 48 + 120, 40 + 2 * 38, 70, 30), // 2 unmatched on row 2 -> row 2 rejected!
    ];
    expect(detectRegularGrids(mOut2, new Map()).grids[0].bodyAtomIds.size).toBe(8);

    // 4. Superimposed control at same (left, top): widthClusterCount prefers dominant 40px width over 65px overlay!
    const mSuper = [
      makeCell('wide-dup', 40, 40, 65, 30),
      ...makeMatrix(3, 4, { originX: 40, originY: 40, w: 40, h: 30, hGap: 8, vGap: 8 }),
    ];
    const resSuper = detectRegularGrids(mSuper, new Map());
    expect(resSuper.grids).toHaveLength(1);
    expect(resSuper.grids[0].bodyAtomIds.has('c-0-0')).toBe(true);
    expect(resSuper.grids[0].bodyAtomIds.has('wide-dup')).toBe(false);

    // 5. Nearest card shard isolation & floating/edge exclusion & ancestor exclusion
    const outerCard = makeCell('card-outer', 0, 0, 800, 500, { kind: 'card', subKind: 'card', tag: 'section' });
    const innerCard = makeCell('card-inner', 20, 20, 300, 200, { kind: 'card', subKind: 'card', tag: 'div', ancestorAtomIds: ['card-outer'] });
    const innerGrid = makeMatrix(3, 3, {
      originX: 40,
      originY: 40,
      w: 40,
      h: 30,
      hGap: 8,
      vGap: 8,
      overrides: () => ({ ancestorAtomIds: ['card-outer', 'card-inner'] }),
    });
    const floatingNoise = makeCell('flt', 40, 40, 40, 30, { isFloatingTool: true });
    const edgeNoise = makeCell('edg', 88, 40, 40, 30, { isEdgeHandle: true });
    const resCard = detectRegularGrids([outerCard, innerCard, ...innerGrid, floatingNoise, edgeNoise], new Map());
    expect(resCard.grids).toHaveLength(1);
    expect(resCard.grids[0].bodyAtomIds.size).toBe(9);
  });

  it('kills 2-row anchor tolerances, 6-cell staggered grid, multiRowCols, outlier overlap, and header/row-gap/cluster guards', () => {
    // 1. 2x4 grid (only 2 rows -> dropping either anchor kills grid!): WIDTH_TOL=4, HEIGHT_TOL=2, STEP_TOL=2 (L57, L251, L252, L255, L256)
    const test2x4Row0Last = (dx: number, dw: number, dh: number) => {
      const m = makeMatrix(2, 4, { w: 40, h: 30, hGap: 8, vGap: 8 });
      m[3] = makeCell('c-0-3', 40 + 3 * 48 + dx, 40, 40 + dw, 30 + dh);
      return detectRegularGrids(m, new Map()).grids.length;
    };
    expect(test2x4Row0Last(0, 4, 0)).toBe(1);
    expect(test2x4Row0Last(0, 5, 0)).toBe(0);
    expect(test2x4Row0Last(0, 0, 2)).toBe(1);
    expect(test2x4Row0Last(0, 0, 3)).toBe(0);
    expect(test2x4Row0Last(2, 0, 0)).toBe(1);
    expect(test2x4Row0Last(2.5, 0, 0)).toBe(0);

    // 2. Exact 6-cell staggered 2x4 grid (row0: cols 0,1,2; row1: cols 1,2,3 -> colSpan=4, totalCells=6, multiRowCols=2 -> kills L353, L405, L573, L580!)
    const stagger6 = [
      makeCell('s0-0', 40, 40, 40, 30), makeCell('s0-1', 88, 40, 40, 30), makeCell('s0-2', 136, 40, 40, 30),
      makeCell('s1-1', 88, 78, 40, 30), makeCell('s1-2', 136, 78, 40, 30), makeCell('s1-3', 184, 78, 40, 30),
    ];
    expect(detectRegularGrids(stagger6, new Map()).grids).toHaveLength(1);
    // Only 1 overlapping column (multiRowCols=1 < 2 -> rejected! kills L580)
    const stagger1Overlap = [
      makeCell('o0-0', 40, 40, 40, 30), makeCell('o0-1', 88, 40, 40, 30), makeCell('o0-2', 136, 40, 40, 30),
      makeCell('o1-2', 136, 78, 40, 30), makeCell('o1-3', 184, 78, 40, 30), makeCell('o1-4', 232, 78, 40, 30),
    ];
    expect(detectRegularGrids(stagger1Overlap, new Map()).grids).toHaveLength(0);

    // 3. Kind/subKind/floating exclusions (L368, L369, L370)
    expect(detectRegularGrids(makeMatrix(3, 3, { overrides: () => ({ kind: 'heading', subKind: 'heading' }) }), new Map()).grids).toHaveLength(0);
    expect(detectRegularGrids(makeMatrix(3, 3, { overrides: () => ({ subKind: 'field' }) }), new Map()).grids).toHaveLength(0);
    expect(detectRegularGrids(makeMatrix(3, 3, { overrides: () => ({ isFloatingTool: true }) }), new Map()).grids).toHaveLength(0);

    // 4. Flush lower bound -0.5 exact (L241, L706, L707)
    const flushNeg = detectRegularGrids(makeMatrix(3, 3, { w: 16.5, h: 14, hGap: -0.5, vGap: -0.5 }), new Map());
    expect(flushNeg.grids).toHaveLength(1);
    expect(flushNeg.grids[0].isFlushHorizontal).toBe(true);
    expect(flushNeg.grids[0].isFlushVertical).toBe(true);

    // 5. MAX_BODY_ROW_LINK_GAP_PX = 24 exact (gap=23 and gap=24 linked into 1 grid -> kills L61 24->22 & L521 <= -> <)
    const link4: VisualAtom[] = [
      ...makeMatrix(3, 4, { originY: 40, w: 40, h: 30, hGap: 8, vGap: 8, prefix: 'lk' }), // row2 bottom=146
      ...makeMatrix(1, 4, { originY: 146 + 24, w: 40, h: 30, hGap: 8, vGap: 8, prefix: 'lk3' }),
    ];
    expect(detectRegularGrids(link4, new Map()).grids[0].bodyAtomIds.size).toBe(16);

    // 6. Intervening unrelated row splits blocks even when gapY <= 24 (kills L520 1 -> 2!)
    const splitByIntervening = [
      ...makeMatrix(2, 4, { originY: 40, w: 40, h: 30, hGap: 8, vGap: 4, prefix: 'ib1' }), // row1 bottom = 104
      makeCell('mid-banner', 40, 108, 180, 14), // unrelated row at y=108..122
      ...makeMatrix(2, 4, { originY: 126, w: 40, h: 30, hGap: 8, vGap: 4, prefix: 'ib2' }), // gap from 104 is 22 <= 24!
    ];
    expect(detectRegularGrids(splitByIntervening, new Map()).grids).toHaveLength(2);

    // 7. Row height match (L284), outlier overlap > 1 vs === 1 (L316 x3), and 1-unmatched requires matched >= 3 (L320 x3)
    const mH32 = [
      ...makeMatrix(2, 4, { originY: 40, w: 40, h: 30, hGap: 8, vGap: 8 }),
      ...makeMatrix(1, 4, { originY: 40 + 2 * 38, w: 40, h: 32, hGap: 8, vGap: 8, prefix: 'h32' }),
    ];
    expect(detectRegularGrids(mH32, new Map()).grids[0].bodyAtomIds.size).toBe(12);
    const mH33 = [
      ...makeMatrix(2, 4, { originY: 40, w: 40, h: 30, hGap: 8, vGap: 8 }),
      ...makeMatrix(1, 4, { originY: 40 + 2 * 38, w: 40, h: 33, hGap: 8, vGap: 8, prefix: 'h33' }),
    ];
    expect(detectRegularGrids(mH33, new Map()).grids[0].bodyAtomIds.size).toBe(8);

    // L316: 2 non-matching controls on row 2 overlapping matched slots by 1.5px (>1, <2 -> ignored!) vs 1.0px (<=1 -> rejects row!)
    const mOv15 = [
      ...makeMatrix(3, 4, { originX: 40, originY: 40, w: 40, h: 30, hGap: 8, vGap: 8 }),
      makeCell('ov1', 78.5, 40 + 2 * 38, 6, 30), // overlaps col0 [40..80] by 1.5px, ends at 84.5 < 88
      makeCell('ov2', 126.5, 40 + 2 * 38, 6, 30), // overlaps col1 [88..128] by 1.5px, ends at 132.5 < 136
    ];
    expect(detectRegularGrids(mOv15, new Map()).grids[0].bodyAtomIds.size).toBe(12);
    const mOv10 = [
      ...makeMatrix(3, 4, { originX: 40, originY: 40, w: 40, h: 30, hGap: 8, vGap: 8 }),
      makeCell('ov3', 79, 40 + 2 * 38, 6, 30), // overlaps col0 by 1.0px exact, ends at 85 < 88 -> NOT ignored!
      makeCell('ov4', 127, 40 + 2 * 38, 6, 30), // 2 independent unmatched -> row 2 rejected!
    ];
    expect(detectRegularGrids(mOv10, new Map()).grids[0].bodyAtomIds.size).toBe(8);

    // L320: sparse row with matched=3 + 1 unmatched -> accepted; matched=2 + 1 unmatched -> rejected!
    const mSparse3 = [
      ...makeMatrix(2, 4, { originX: 40, originY: 40, w: 40, h: 30, hGap: 8, vGap: 8 }),
      makeCell('sp-0', 40, 116, 40, 30), makeCell('sp-1', 88, 116, 40, 30), makeCell('sp-2', 136, 116, 40, 30),
      makeCell('sp-out', 300, 116, 70, 30),
    ];
    expect(detectRegularGrids(mSparse3, new Map()).grids[0].bodyAtomIds.size).toBe(11);
    const mSparse2 = [
      ...makeMatrix(2, 4, { originX: 40, originY: 40, w: 40, h: 30, hGap: 8, vGap: 8 }),
      makeCell('sp2-0', 40, 116, 40, 30), makeCell('sp2-1', 88, 116, 40, 30),
      makeCell('sp2-out', 300, 116, 70, 30),
    ];
    expect(detectRegularGrids(mSparse2, new Map()).grids[0].bodyAtomIds.size).toBe(8);

    // 8. All-disabled promotion exact 3 rows (kills L536 3->4 & >= -> >) vs 2 rows (kills 3->2)
    const dis3: VisualAtom[] = [
      ...makeMatrix(1, 4, { originY: 40, w: 40, h: 30, hGap: 8, vGap: 8, prefix: 'd0', overrides: () => ({ isDisabled: true }) }),
      ...makeMatrix(2, 4, { originY: 81, w: 40, h: 30, hGap: 8, vGap: 8, prefix: 'd1' }), // gap0=11, medRest=8 -> diff=3!
    ];
    expect(detectRegularGrids(dis3, new Map()).grids[0].headerAtomIds.size).toBe(4);
    const dis2: VisualAtom[] = [
      ...makeMatrix(1, 4, { originY: 40, w: 40, h: 30, hGap: 8, vGap: 8, prefix: 'e0', overrides: () => ({ isDisabled: true }) }),
      ...makeMatrix(1, 4, { originY: 81, w: 40, h: 30, hGap: 8, vGap: 8, prefix: 'e1' }),
    ];
    expect(detectRegularGrids(dis2, new Map()).grids[0].headerAtomIds.size).toBe(0);

    // 9. Consistent row gaps rejection (5 rows with gaps [0, 5, 10, 15] -> med=7.5, 0 consistent < 2 -> 0 grids! kills L592)
    // Plus 4 rows with gaps [4, 6, 14] -> med=6, |4-6|=2 exact -> 1 grid (kills L590 <= -> <)
    const badGaps = [
      ...makeMatrix(1, 4, { originY: 40, prefix: 'bg0' }),
      ...makeMatrix(1, 4, { originY: 70, prefix: 'bg1' }),  // gap=0
      ...makeMatrix(1, 4, { originY: 105, prefix: 'bg2' }), // gap=5
      ...makeMatrix(1, 4, { originY: 145, prefix: 'bg3' }), // gap=10
      ...makeMatrix(1, 4, { originY: 190, prefix: 'bg4' }), // gap=15
    ];
    expect(detectRegularGrids(badGaps, new Map()).grids).toHaveLength(0);
    const okGaps = [
      ...makeMatrix(1, 4, { originY: 40, prefix: 'og0' }),
      ...makeMatrix(1, 4, { originY: 74, prefix: 'og1' }),  // gap=4 (diff=2 exact from med=6)
      ...makeMatrix(1, 4, { originY: 110, prefix: 'og2' }), // gap=6
      ...makeMatrix(1, 4, { originY: 154, prefix: 'og3' }), // gap=14
    ];
    expect(detectRegularGrids(okGaps, new Map()).grids).toHaveLength(1);

    // 10. Header row exact boundaries: gapToBody=-0.5, colSpan-1 cells (3 of 4), hGap diff=2 vs 3 (L599, L610, L625, L635)
    const hdrPartialOk = [
      makeCell('hp-0', 40, 22.5, 40, 18), makeCell('hp-1', 88, 22.5, 40, 18), makeCell('hp-2', 136, 22.5, 40, 18), // bottom=40.5 -> gap=-0.5!
      ...makeMatrix(2, 4, { originX: 40, originY: 40, w: 40, h: 30, hGap: 8, vGap: 8 }),
    ];
    expect(detectRegularGrids(hdrPartialOk, new Map()).grids[0].headerAtomIds.size).toBe(3);

    const hdrBadGap = [
      makeCell('hb-0', 40, 10, 42, 18), makeCell('hb-1', 88, 10, 40, 18), makeCell('hb-2', 136, 10, 40, 18), // gap 88-82=6 (diff=2); use w=43 -> gap=5 (diff=3 > 2!)
      ...makeMatrix(2, 4, { originX: 40, originY: 40, w: 40, h: 30, hGap: 8, vGap: 8 }),
    ];
    hdrBadGap[0] = makeCell('hb-0', 40, 10, 43, 18); // left=40, right=83 -> gap to 88 is 5 (|5-8|=3 > 2 -> header rejected!)
    expect(detectRegularGrids(hdrBadGap, new Map()).grids[0].headerAtomIds.size).toBe(0);

    // 11. Same-top two grids (separate shards) ordered by bodyBounds.left (kills L719!)
    const gLeft = makeMatrix(2, 4, { originX: 20, originY: 40, w: 30, h: 24, hGap: 4, vGap: 4, prefix: 'gl', overrides: () => ({ regionId: 'pane-l' }) });
    const gRight = makeMatrix(2, 4, { originX: 300, originY: 40, w: 30, h: 24, hGap: 4, vGap: 4, prefix: 'gr', overrides: () => ({ regionId: 'pane-r' }) });
    const lrRes = detectRegularGrids([...gRight, ...gLeft], new Map());
    expect(lrRes.grids).toHaveLength(2);
    expect(lrRes.grids[0].bodyBounds.left).toBe(20);
    expect(lrRes.grids[1].bodyBounds.left).toBe(300);

    // 12. Template cluster exact tolerance merging (L440-449: width+4, height+2, step+2, colGap-2, and phase+2)
    const clMergeWHG = [
      ...makeMatrix(1, 4, { originX: 40, originY: 40, w: 40, h: 30, hGap: 10, prefix: 'cm0' }), // step=50
      ...makeMatrix(1, 4, { originX: 42, originY: 78, w: 42, h: 32, hGap: 8, prefix: 'cm1' }),  // phase+2, h+2, gap-2, step=50
    ];
    expect(detectRegularGrids(clMergeWHG, new Map()).grids).toHaveLength(1);

    // Exact width+3, step+1, gap-2 (all 3 cells stay within SLOT_TOL_PX=2: offsets 0, +1, +2)
    const clMergeStep = [
      ...makeMatrix(1, 4, { originX: 40, originY: 40, w: 40, h: 30, hGap: 8, prefix: 'cw0' }),  // step=48
      ...makeMatrix(1, 3, { originX: 40, originY: 78, w: 43, h: 30, hGap: 6, prefix: 'cw1' }),  // step=49 (+1), gap=6 (-2)
    ];
    expect(detectRegularGrids(clMergeStep, new Map()).grids).toHaveLength(1);
  });
});
