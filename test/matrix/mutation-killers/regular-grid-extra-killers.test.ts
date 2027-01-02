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

describe('mutation killers: regular-grid.ts (anchor uniformity, claim isolation, template/scan caps & header guards)', () => {
  it('rejects non-uniform height/step/gap rows in extractAnchorRowSpec (L252 M-071, L255 M-073, L256 M-075)', () => {
    // 1. L256 M-075: Fixed stepX=48 (left=[40,88,136,184]), alternating widths [36,44,40,40]
    // medW=40 (all |w-40|<=4), all steps=48 (|step-48|=0<=2), gaps=[12,4,8] (medGap=8, |12-8|=4 > 2) -> MUST reject!
    const badGap: VisualAtom[] = [];
    const altW1 = [36, 44, 40, 40];
    for (let r = 0; r < 2; r++) {
      for (let c = 0; c < 4; c++) {
        badGap.push(makeCell(`bg-${r}-${c}`, 40 + c * 48, 40 + r * 38, altW1[c], 30));
      }
    }
    expect(detectRegularGrids(badGap, new Map()).grids).toHaveLength(0);

    // 2. L255 M-073: Fixed gap=8, alternating widths [44,36,40,40] -> left=[40,92,136,184]
    // medW=40 (all |w-40|<=4), all gaps=8, steps=[52,44,48] (medStep=48, |52-48|=4 > 2) -> MUST reject!
    const badStep: VisualAtom[] = [];
    const altW2 = [44, 36, 40, 40];
    const lefts2 = [40, 92, 136, 184];
    for (let r = 0; r < 2; r++) {
      for (let c = 0; c < 4; c++) {
        badStep.push(makeCell(`bs-${r}-${c}`, lefts2[c], 40 + r * 38, altW2[c], 30));
      }
    }
    expect(detectRegularGrids(badStep, new Map()).grids).toHaveLength(0);

    // 3. L252 M-071: heights=[30,28,32,32] -> ref=30 keeps all in 1 visual row (|h-30|<=2),
    // but medH=31 so |28-31|=3 > HEIGHT_TOL_PX (2) -> MUST reject!
    const badHeight: VisualAtom[] = [];
    const altH = [30, 28, 32, 32];
    for (let r = 0; r < 2; r++) {
      for (let c = 0; c < 4; c++) {
        badHeight.push(makeCell(`bh-${r}-${c}`, 40 + c * 48, 40 + r * 40, 40, altH[c]));
      }
    }
    expect(detectRegularGrids(badHeight, new Map()).grids).toHaveLength(0);
  });

  it('prevents a second template cluster in the same shard from re-claiming an already claimed row (L290 M-081)', () => {
    // Cluster A: rows 0 & 1 have width=40, stepX=48, colGap=8.
    // Shared Row 2: width=42, stepX=48, colGap=6 -> compatible with BOTH Cluster A (|42-40|=2<=4) and Cluster B (|42-45|=3<=4)!
    // Cluster B: rows 3 & 4 have width=45, stepX=48, colGap=3 (|45-40|=5 > 4 -> distinct template cluster!).
    // Cluster A claims rows 0, 1, 2 (12 atoms). Cluster B MUST NOT re-claim Row 2 (stays 8 atoms)!
    const atoms: VisualAtom[] = [];
    const rowWidths = [40, 40, 42, 45, 45];
    for (let r = 0; r < rowWidths.length; r++) {
      for (let c = 0; c < 4; c++) {
        atoms.push(makeCell(`sh-${r}-${c}`, 40 + c * 48, 40 + r * 38, rowWidths[r], 30));
      }
    }
    const res = detectRegularGrids(atoms, new Map());
    expect(res.grids).toHaveLength(2);
    expect(res.grids[0].bodyAtomIds.size).toBe(12);
    expect(res.grids[1].bodyAtomIds.size).toBe(8);
    const sharedMember = res.membershipByAtomId.get('sh-2-0');
    expect(sharedMember).toBeDefined();
    expect(sharedMember!.grid.id).toBe(res.grids[0].id);
  });

  it('enforces exact row-top tolerance (L134 M-032), template cluster merge tolerances (L440 M-129, L442 M-131), and row-gap tolerance (L590 M-195)', () => {
    // 1. L134 M-032 (`Math.abs(ref.rect.top - atom.rect.top) <= 2`): exact 2px top jitter within row -> accepted; 2.1px -> rejected
    const topJitter = (delta: number) => {
      const cells: VisualAtom[] = [];
      for (let r = 0; r < 2; r++) {
        cells.push(makeCell(`tj-${r}-0`, 40, 40 + r * 40, 40, 30));
        for (let c = 1; c < 4; c++) {
          cells.push(makeCell(`tj-${r}-${c}`, 40 + c * 48, 40 + r * 40 + delta, 40, 30));
        }
      }
      return detectRegularGrids(cells, new Map()).grids;
    };
    expect(topJitter(2)).toHaveLength(1);
    expect(topJitter(2.1)).toHaveLength(0);

    // 2. L440 M-129 (|cellWidth diff| <= 4) & L442 M-131 (|stepX diff| <= 2):
    // Row 0 (anchor 1): w=44, stepX=50, gap=6 at left=[40, 90, 140] -> establishes cluster (cellWidth=44, stepX=50, colGap=6).
    // Row 1 (anchor 2): w=40, stepX=48, gap=8 at left=[42, 90, 138] -> |40-44|=4 exact, |48-50|=2 exact, |8-6|=2 exact!
    // Row 2 (sparse, 2 cells ONLY -> NOT an anchor!): ensures Row 1 cannot form its own 2-anchor cluster if M-129/M-131 splits them!
    const exactMerge: VisualAtom[] = [
      makeCell('em-0-0', 40, 40, 44, 30),
      makeCell('em-0-1', 90, 40, 44, 30),
      makeCell('em-0-2', 140, 40, 44, 30),
      makeCell('em-1-0', 42, 78, 40, 30),
      makeCell('em-1-1', 90, 78, 40, 30),
      makeCell('em-1-2', 138, 78, 40, 30),
      makeCell('em-2-0', 42, 116, 40, 30),
      makeCell('em-2-1', 90, 116, 40, 30),
    ];
    const mergeRes = detectRegularGrids(exactMerge, new Map());
    expect(mergeRes.grids).toHaveLength(1);
    expect(mergeRes.grids[0].bodyAtomIds.size).toBe(8);

    // 3. L590 M-195 (`Math.abs(rowGaps[i] - medRowGap) <= 2`):
    // 5 rows with gaps [4, 4, 8, 8] -> medRowGap = 6 -> EVERY gap has |g - 6| === 2 exact!
    // Under `<=`, consistentRowGaps = 4 >= 2 (1 grid); under `<`, consistentRowGaps = 0 < 2 (0 grids)!
    const rowTops = [40, 74, 108, 146, 184]; // gaps: 74-70=4, 108-104=4, 146-138=8, 184-176=8
    const gapEdge: VisualAtom[] = [];
    for (let r = 0; r < rowTops.length; r++) {
      for (let c = 0; c < 4; c++) {
        gapEdge.push(makeCell(`ge-${r}-${c}`, 40 + c * 48, rowTops[r], 40, 30));
      }
    }
    expect(detectRegularGrids(gapEdge, new Map()).grids).toHaveLength(1);
  });

  it('enforces header height diff > 2 (L615 M-206), header colGap diff <= 2 (L625 M-209), and horizontal overlap >= 0.75 (L635 M-211)', () => {
    const bodyBase = (): VisualAtom[] => {
      const out: VisualAtom[] = [];
      for (let r = 0; r < 2; r++) {
        for (let c = 0; c < 4; c++) {
          out.push(makeCell(`hb-${r}-${c}`, 40 + c * 48, 80 + r * 38, 40, 30)); // colGap=8, h=30
        }
      }
      return out;
    };

    // 1. L615 M-206 (`Math.abs(prevRow.height - cl.cellHeight) > 2`):
    // 1a. Header height=27 (|27-30|=3 > 2) -> recognized!
    const hdrH27 = [
      ...Array.from({ length: 4 }, (_, c) => makeCell(`h27-${c}`, 40 + c * 48, 45, 40, 27)),
      ...bodyBase(),
    ];
    const resH27 = detectRegularGrids(hdrH27, new Map());
    expect(resH27.grids).toHaveLength(1);
    expect(resH27.grids[0].headerAtomIds.size).toBe(4);

    // 1b. Exact |prevRow.height - cl.cellHeight| === 2 (kills L615 M-206 `> -> >=`):
    // 6-col body (h=30) with above row spanning cols [0,1,2,4,5] (skipping col 3 so it is NOT an anchor,
    // leaving body to set cl.cellHeight=30!) and heights [28, 28, 28, 27, 27]:
    // median row.height = 28 (|28-30|===2), while 2 cells have h=27 so requireSameHeight=true rejects it from body!
    // Under strict `> 2`, |28-30| > 2 is false -> headerAtomIds.size === 0; under `>= 2` it falsely promotes to header!
    const body6: VisualAtom[] = [];
    for (let r = 0; r < 2; r++) {
      for (let c = 0; c < 6; c++) {
        body6.push(makeCell(`b6-${r}-${c}`, 40 + c * 48, 80 + r * 38, 40, 30));
      }
    }
    const hdrEq2Spec: Array<[number, number]> = [[0, 28], [1, 28], [2, 28], [4, 27], [5, 27]];
    const hdrEq2 = [
      ...hdrEq2Spec.map(([col, h], idx) => makeCell(`he2-${idx}`, 40 + col * 48, 45, 40, h)),
      ...body6,
    ];
    const resEq2 = detectRegularGrids(hdrEq2, new Map());
    expect(resEq2.grids).toHaveLength(1);
    expect(resEq2.grids[0].headerAtomIds.size).toBe(0);

    // 2. L625 M-209 (`Math.abs(g - cl.colGap) <= 2`):
    // Header cells w=38 at left=[40,88,136,184] -> gap=10, |10-8|===2 exact -> recognized!
    // Header cells w=37 at left=[40,88,136,184] -> gap=11, |11-8|=3 > 2 (while |37-40|=3<=4) -> rejected!
    const hdrGap2 = [
      ...Array.from({ length: 4 }, (_, c) => makeCell(`hg2-${c}`, 40 + c * 48, 45, 38, 18)),
      ...bodyBase(),
    ];
    const resGap2 = detectRegularGrids(hdrGap2, new Map());
    expect(resGap2.grids).toHaveLength(1);
    expect(resGap2.grids[0].headerAtomIds.size).toBe(4);

    const hdrGap3 = [
      ...Array.from({ length: 4 }, (_, c) => makeCell(`hg3-${c}`, 40 + c * 48, 45, 37, 18)),
      ...bodyBase(),
    ];
    const resGap3 = detectRegularGrids(hdrGap3, new Map());
    expect(resGap3.grids).toHaveLength(1);
    expect(resGap3.grids[0].headerAtomIds.size).toBe(0);

    // 3. L635 M-211: 3-col header aligned over cols 0..2 of 4-col body (overlap = 100% of minW >= 0.75) -> recognized!
    const hdr3Col = [
      ...Array.from({ length: 3 }, (_, c) => makeCell(`h3c-${c}`, 40 + c * 48, 45, 40, 18)),
      ...bodyBase(),
    ];
    const res3Col = detectRegularGrids(hdr3Col, new Map());
    expect(res3Col.grids).toHaveLength(1);
    expect(res3Col.grids[0].headerAtomIds.size).toBe(3);
  });

  it('enforces exact MAX_GRID_TEMPLATES_PER_SHARD = 32 (L52 M-001/M-002, L456 M-136) and MAX_ACTIVE_ROW_SCAN = 64 (L53 M-003/M-004)', () => {
    // 1. 33 distinct-width 2x4 templates in one shard -> capped strictly at 32 grids!
    const manyTemplates: VisualAtom[] = [];
    for (let t = 0; t < 33; t++) {
      const w = 20 + t * 6; // diff >= 6 > WIDTH_TOL_PX (4) so every template is distinct
      const step = w + 4;
      const top0 = 40 + t * 100;
      for (let r = 0; r < 2; r++) {
        for (let c = 0; c < 4; c++) {
          manyTemplates.push(makeCell(`t${t}-${r}-${c}`, 40 + c * step, top0 + r * 38, w, 30));
        }
      }
    }
    expect(detectRegularGrids(manyTemplates, new Map()).grids).toHaveLength(32);

    // 2. MAX_ACTIVE_ROW_SCAN = 64 exact boundary:
    // Row -1 (rawRows[0]): full 4-col anchor at top=62, h=30.
    // Row 0 first half (rawRows[1]): 2 cells (cols 0..1) at top=100, h=30.
    // K distinct tall rows (rawRows[2..K+1]): top=100.01 + j*0.01, h=50 + j*3 (never merge, never break scan loop).
    // Row 0 second half: 2 cells (cols 2..3) at top=101.2, h=30 (|101.2 - 100| <= 2).
    // At K=63: rawRows.length=65, scanStop=max(0, 65-64)=1 -> finds rawRows[1] -> 2x4 grid found!
    // At K=64: rawRows.length=66, scanStop=max(0, 66-64)=2 -> misses rawRows[1] -> splits into 2+2 (<3) -> 0 grids!
    const runActiveScan = (interveningRows: number) => {
      const cells: VisualAtom[] = [];
      for (let c = 0; c < 4; c++) cells.push(makeCell(`ra-${c}`, 40 + c * 48, 62, 40, 30));
      cells.push(makeCell('rb-0', 40, 100, 40, 30));
      cells.push(makeCell('rb-1', 88, 100, 40, 30));
      for (let j = 0; j < interveningRows; j++) {
        cells.push(makeCell(`iv-${j}`, 400 + j * 50, 100.01 + j * 0.01, 40, 50 + j * 3));
      }
      cells.push(makeCell('rb-2', 136, 101.2, 40, 30));
      cells.push(makeCell('rb-3', 184, 101.2, 40, 30));
      return detectRegularGrids(cells, new Map()).grids;
    };
    expect(runActiveScan(63)).toHaveLength(1);
    expect(runActiveScan(64)).toHaveLength(0);
  });
});
