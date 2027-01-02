import { describe, expect, it } from 'vitest';
import { analyzeSpacingAndGeometry } from '../../../src/core/rules/spacing/analyze.js';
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

function makeAtom(
  id: string,
  left: number,
  top: number,
  width: number,
  height: number,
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
    hasDistinctSurface: true,
    ...overrides,
  };
}

const VP = { width: 1440, height: 900 };

describe('mutation killers: spacing/collision.ts', () => {
  it('enforces crowded candidate exemptions: borderless icon 36px/24px, same-parent field 4px, flush tab 2px, and heading/pill pairs', () => {
    const crowdedOf = (atoms: VisualAtom[]) =>
      analyzeSpacingAndGeometry(atoms, VP).findings.filter((f) => f.rule === 'element-crowded');

    // L38-39: borderless icon-button >= 36 width OR height vs < 36 (paired with solid button 1px away)
    const solidBtn = (left: number) => makeAtom('sb', left, 100, 80, 32);
    expect(crowdedOf([makeAtom('ibW36', 20, 100, 36, 20, { hasDistinctSurface: false, controlTag: 'icon-button' }), solidBtn(57)])).toHaveLength(0);
    expect(crowdedOf([makeAtom('ibW34', 20, 100, 34, 20, { hasDistinctSurface: false, controlTag: 'icon-button' }), solidBtn(55)])).toHaveLength(1);
    expect(crowdedOf([makeAtom('ibH36', 20, 100, 20, 36, { hasDistinctSurface: false, controlTag: 'icon-button' }), solidBtn(41)])).toHaveLength(0);
    expect(crowdedOf([makeAtom('ibH34', 20, 100, 20, 34, { hasDistinctSurface: false, controlTag: 'icon-button' }), solidBtn(41)])).toHaveLength(1);

    // L43, L47: two borderless icon-buttons min dim >= 24 (exempt) vs 23 (flagged)
    expect(
      crowdedOf([
        makeAtom('bi1', 20, 100, 24, 24, { hasDistinctSurface: false, controlTag: 'icon-button' }),
        makeAtom('bi2', 45, 100, 24, 24, { hasDistinctSurface: false, controlTag: 'icon-button' }),
      ]),
    ).toHaveLength(0);
    expect(
      crowdedOf([
        makeAtom('bi3', 20, 100, 23, 23, { hasDistinctSurface: false, controlTag: 'icon-button' }),
        makeAtom('bi4', 44, 100, 23, 23, { hasDistinctSurface: false, controlTag: 'icon-button' }),
      ]),
    ).toHaveLength(1);

    // L55, L57: sameFormOrParent + field + |h1-h2| <= 4 (exempt) vs 4.5 (flagged) -> use heading+field? No, field+button is not crowded candidate unless heading+field!
    expect(
      crowdedOf([
        makeAtom('hdF', 20, 100, 80, 30, { kind: 'heading', subKind: 'heading', tag: 'h3', formId: 'f1' }),
        makeAtom('fld1', 101, 100, 120, 34, { subKind: 'field', tag: 'input', formId: 'f1' }), // |34-30|=4 -> exempt
      ]),
    ).toHaveLength(0);
    expect(
      crowdedOf([
        makeAtom('hdF2', 20, 100, 80, 30, { kind: 'heading', subKind: 'heading', tag: 'h3', formId: 'f1' }),
        makeAtom('fld2', 101, 100, 120, 34.5, { subKind: 'field', tag: 'input', formId: 'f1' }), // |34.5-30|=4.5 -> flagged
      ]),
    ).toHaveLength(1);

    // L84-87: flush joined tabs exact |h1-h2| <= 2 & |top1-top2| <= 2 (exempt) vs 2.5 (flagged)
    expect(
      crowdedOf([
        makeAtom('ft1', 20, 100, 80, 32, { isFlushTabSegment: true }),
        makeAtom('ft2', 101, 102, 80, 34, { isFlushTabSegment: true }), // hDiff=2, topDiff=2 -> exempt
      ]),
    ).toHaveLength(0);
    expect(
      crowdedOf([
        makeAtom('ft3', 20, 100, 80, 32, { isFlushTabSegment: true }),
        makeAtom('ft4', 101, 100, 80, 34.5, { isFlushTabSegment: true }), // hDiff=2.5 -> flagged
      ]),
    ).toHaveLength(1);
    expect(
      crowdedOf([
        makeAtom('ft5', 20, 100, 80, 32, { isFlushTabSegment: true }),
        makeAtom('ft6', 101, 102.5, 80, 32, { isFlushTabSegment: true }), // topDiff=2.5 -> flagged
      ]),
    ).toHaveLength(1);

    // L98, L99, L104, L105: heading+control, control+heading, pill+pill, button+pill, segmented exempt
    expect(
      crowdedOf([
        makeAtom('hL', 20, 100, 80, 32, { kind: 'heading', subKind: 'heading', tag: 'h3' }),
        makeAtom('bR', 101, 100, 80, 32),
      ]),
    ).toHaveLength(1);
    expect(
      crowdedOf([
        makeAtom('bL', 20, 100, 80, 32),
        makeAtom('hR', 101, 100, 80, 32, { kind: 'heading', subKind: 'heading', tag: 'h3' }),
      ]),
    ).toHaveLength(1);
    expect(
      crowdedOf([
        makeAtom('p1', 20, 100, 60, 28, { subKind: 'pill', controlTag: 'pill' }),
        makeAtom('p2', 81, 100, 60, 28, { subKind: 'pill', controlTag: 'pill' }),
      ]),
    ).toHaveLength(1);
    expect(
      crowdedOf([
        makeAtom('bp1', 20, 100, 80, 32, { subKind: 'button' }),
        makeAtom('bp2', 101, 100, 60, 28, { subKind: 'pill', controlTag: 'pill' }),
      ]),
    ).toHaveLength(1);
    expect(
      crowdedOf([
        makeAtom('seg1', 20, 100, 80, 32, { subKind: 'segmented' }),
        makeAtom('seg2', 101, 100, 80, 32, { subKind: 'segmented' }),
      ]),
    ).toHaveLength(0);
  });

  it('enforces flush regular-grid crowded exemption (L65-72) and overlap exclusions (L229-277)', () => {
    // 3x3 flush regular grid with hGap=1.5 exact & top jitter=2 exact -> exempt from element-crowded (kills L65, L70, L71, L72)
    const flushGrid: VisualAtom[] = [];
    for (let r = 0; r < 3; r++) {
      for (let c = 0; c < 3; c++) {
        // Col 1 shifted down by exact 2px (<= 2) on row 0 -> tests |a.top - b.top| <= 2 exact!
        const dy = r === 0 && c === 1 ? 2 : 0;
        flushGrid.push(makeAtom(`fg-${r}-${c}`, 40 + c * 41.5, 40 + r * 40 + dy, 40, 30));
      }
    }
    expect(analyzeSpacingAndGeometry(flushGrid, VP).findings.filter((f) => f.rule === 'element-crowded')).toHaveLength(0);

    // Flush grid with hGap=-0.5 exact (overlap 0.5 < 2) -> exempt (kills L71 >= -> >)
    const flushNegGrid: VisualAtom[] = [];
    for (let r = 0; r < 3; r++) {
      for (let c = 0; c < 3; c++) {
        flushNegGrid.push(makeAtom(`fng-${r}-${c}`, 40 + c * 39.5, 40 + r * 40, 40, 30));
      }
    }
    expect(analyzeSpacingAndGeometry(flushNegGrid, VP).findings.filter((f) => f.rule === 'element-crowded')).toHaveLength(0);

    // Same 3x3 grid with hGap=1.6 (>1.5 -> isFlushHorizontal=false) -> FLAGGED as crowded! (kills L72 1.5->1.65)
    const nonFlushGrid: VisualAtom[] = [];
    for (let r = 0; r < 3; r++) {
      for (let c = 0; c < 3; c++) {
        nonFlushGrid.push(makeAtom(`nfg-${r}-${c}`, 40 + c * 41.6, 40 + r * 40, 40, 30));
      }
    }
    expect(analyzeSpacingAndGeometry(nonFlushGrid, VP).findings.filter((f) => f.rule === 'element-crowded').length).toBeGreaterThan(0);

    // Overlap exclusions: ancestor (L229), floating tool vs base (L238), diff overlay vs base (L239), segmented (L240), sticky table cell (L277)
    const ancP = makeAtom('ancP', 20, 20, 120, 40);
    const ancC = makeAtom('ancC', 30, 24, 60, 30, { ancestorAtomIds: ['ancP'] });
    const fl = makeAtom('fl', 200, 20, 60, 32, { isFloatingTool: true });
    const baseUnderFl = makeAtom('buf', 210, 20, 60, 32);
    const ovItem = makeAtom('ovI', 350, 20, 80, 32, { fixedOverlayGroupId: 'modal-1' });
    const baseUnderOv = makeAtom('buo', 360, 20, 80, 32);
    const segA = makeAtom('sA', 500, 20, 80, 32, { subKind: 'segmented' });
    const segB = makeAtom('sB', 520, 20, 80, 32, { subKind: 'segmented' });
    const tblSticky = makeAtom('tS', 650, 20, 80, 32, { inTableBodyCell: true, inStickyTableCell: true, regionId: 'tbl' });
    const tblScroll = makeAtom('tR', 660, 20, 80, 32, { inTableBodyCell: true, inStickyTableCell: false, regionId: 'tbl' });
    const resExcl = analyzeSpacingAndGeometry(
      [ancP, ancC, fl, baseUnderFl, ovItem, baseUnderOv, segA, segB, tblSticky, tblScroll],
      VP,
    );
    expect(resExcl.findings.filter((f) => f.rule === 'element-overlap')).toHaveLength(0);
  });

  it('enforces compoundExemptIds caching (<=4 vs >4) and 65536 work budget truncation (L129-192, L252)', () => {
    // 1. Small <=4 list & >4 cached Set exemption (kills L140, L152, L177, L183, L189, L252)
    const s1 = makeAtom('s1', 20, 20, 60, 32, { compoundExemptIds: ['x1', 'x2', 'x3', 's2'] });
    const s2 = makeAtom('s2', 30, 20, 60, 32);
    const bigIds = ['y1', 'y2', 'y3', 'y4', 'c2'];
    const c1 = makeAtom('c1', 200, 20, 60, 32, { compoundExemptIds: bigIds });
    const c2 = makeAtom('c2', 210, 20, 60, 32, { compoundExemptIds: ['z1', 'z2', 'z3', 'z4', 'z5'] });
    const c3 = makeAtom('c3', 215, 20, 60, 32, { compoundExemptIds: ['w1', 'w2', 'w3', 'w4', 'c2'] });
    const resEx = analyzeSpacingAndGeometry([s1, s2, c1, c2, c3], VP);
    expect(
      resEx.findings.filter(
        (f) => f.rule === 'element-overlap' && (f.subject.id === 's2' || f.anchor.id === 's2' || (f.subject.id === 'c2' && f.anchor.id === 'c1')),
      ),
    ).toHaveLength(0);

    // 2. Budget exhaustion (> 65_536 total compoundExemptIds entries) with 70 ISOLATED 2-atom overlapping pairs
    // so spatial nearby.length <= 2 (ZERO max-results truncation!) — ONLY compoundExemptWorkRemaining triggers truncation!
    // Each pair has fresh 1000-element arrays: pairs 0..64 consume 65,000 <= 65,536; pair 65's 1000 exceeds remaining 536!
    const isolatedPairs: VisualAtom[] = [];
    for (let i = 0; i < 70; i++) {
      const col = i % 10;
      const row = Math.floor(i / 10);
      const x = 10 + col * 140;
      const y = 10 + row * 120;
      const arrA = Array.from({ length: 1000 }, (_, k) => `da-${i}-${k}`);
      isolatedPairs.push(makeAtom(`ipA-${i}`, x, y, 50, 30, { compoundExemptIds: arrA }));
      isolatedPairs.push(makeAtom(`ipB-${i}`, x + 10, y, 50, 30));
    }
    const resTrunc = analyzeSpacingAndGeometry(isolatedPairs, { width: 1600, height: 1000 });
    expect(resTrunc.truncation).toBeDefined();
    expect(resTrunc.truncation!.candidates?.truncatedQueries).toBeGreaterThan(0);

    // 3. Budget NOT exceeded with 60 isolated pairs (60,000 <= 65,536 -> kills L129 65536->58982!)
    const underBudget = isolatedPairs.slice(0, 120); // 60 pairs = 60,000 entries
    expect(analyzeSpacingAndGeometry(underBudget, { width: 1600, height: 1000 }).truncation).toBeUndefined();

    // 4. Cached Set on A vs B + ids.length=4 (no Set cost) vs ids.length=5 (Set cached) (kills L140, L152, L177, L183, L185, L179)
    // Shared cachedA hits multiple peers (cA overlaps p1, p2; cB has cachedB and overlaps p3, p4)
    const bigA = ['m1', 'm2', 'm3', 'm4', 'p1', 'p2'];
    const cA = makeAtom('cA', 20, 500, 80, 32, { compoundExemptIds: bigA });
    const p1 = makeAtom('p1', 20, 500, 20, 32);
    const p2 = makeAtom('p2', 60, 500, 20, 32);
    const bigB = ['n1', 'n2', 'n3', 'n4', 'q1', 'q2'];
    const q1 = makeAtom('q1', 190, 500, 20, 32);
    const q2 = makeAtom('q2', 230, 500, 20, 32);
    const cB = makeAtom('cB', 190, 500, 80, 32, { compoundExemptIds: bigB });
    const cacheRes = analyzeSpacingAndGeometry([cA, p1, p2, q1, q2, cB], VP);
    expect(cacheRes.findings.filter((f) => f.rule === 'element-overlap')).toHaveLength(0);
  });

  it('enforces exact overlap bounds (2x4=8 vs 2x3=6), split-button width<=48 (L300), and heading line-box crowded bounds (L369-416)', () => {
    // Exact overlap 2x4 = 8 AND transposed 4x2 = 8 -> flagged; 2x3 = 6 and 4x1.9 -> NOT flagged (kills L285 M-093/M-094)
    expect(
      analyzeSpacingAndGeometry([makeAtom('o1', 20, 20, 60, 32), makeAtom('o2', 78, 48, 60, 32)], VP).findings.filter(
        (f) => f.rule === 'element-overlap',
      ),
    ).toHaveLength(1);
    expect(
      analyzeSpacingAndGeometry([makeAtom('o5', 20, 20, 60, 32), makeAtom('o6', 76, 50, 60, 32)], VP).findings.filter(
        (f) => f.rule === 'element-overlap',
      ),
    ).toHaveLength(1);
    expect(
      analyzeSpacingAndGeometry([makeAtom('o3', 20, 20, 60, 32), makeAtom('o4', 78, 49, 60, 32)], VP).findings.filter(
        (f) => f.rule === 'element-overlap',
      ),
    ).toHaveLength(0);
    expect(
      analyzeSpacingAndGeometry([makeAtom('o7', 20, 20, 60, 32), makeAtom('o8', 76, 51, 60, 32)], VP).findings.filter(
        (f) => f.rule === 'element-overlap',
      ),
    ).toHaveLength(0);

    // Split button width=48 over sibling borderless link with textLineRects not overlapping button -> exempt (kills L300 48->53 & L309/L316)
    const linkWithLines = makeAtom('lnk', 20, 100, 160, 36, {
      tag: 'a',
      subKind: 'nav-link',
      hasDistinctSurface: false,
      directParentId: 'split-p',
      textLineRects: [makeRect(20, 108, 90, 20)],
    });
    const splitBtn48 = makeAtom('sbtn48', 130, 100, 48, 36, {
      tag: 'button',
      directParentId: 'split-p',
    });
    expect(
      analyzeSpacingAndGeometry([linkWithLines, splitBtn48], VP).findings.filter((f) => f.rule === 'element-overlap'),
    ).toHaveLength(0);

    const splitBtn50 = makeAtom('sbtn50', 130, 100, 50, 36, {
      tag: 'button',
      directParentId: 'split-p',
    });
    expect(
      analyzeSpacingAndGeometry([linkWithLines, splitBtn50], VP).findings.filter((f) => f.rule === 'element-overlap'),
    ).toHaveLength(1);

    // Crowded heading with tight textLineRects + exact vOy = minH * 0.5 + gapX = 0 (L369, L384-398, L415, L416)
    const hd = makeAtom('hdTight', 20, 200, 80, 40, {
      kind: 'heading',
      subKind: 'heading',
      tag: 'h2',
      textLineRects: [makeRect(20, 200, 80, 20), makeRect(20, 220, 60, 20)], // top line right=100, bottom line right=80
    });
    // Peer overlaps only top line (top=200, h=20) with left=101 -> ox=-1<=0, effLeftRight=100 -> gapX=1 < 2 -> crowded!
    const peerTopLine = makeAtom('ptl', 101, 200, 60, 20);
    expect(
      analyzeSpacingAndGeometry([hd, peerTopLine], VP).findings.filter((f) => f.rule === 'element-crowded'),
    ).toHaveLength(1);

    // E3 negative cases beside short 2nd line (right=80): peer at left=101 has 21px real gap -> MUST NOT flag crowded!
    // pbl (top=221, h=19) kills L384 M-113 (sign flip would select line 1 right=100 -> false gap=1px).
    // pblTouch (top=220, h=20) touches line 1 bottom with exact overlap 0, killing L384 M-112 (> 0 -> >= 0).
    const peerBottomLine = makeAtom('pbl', 101, 221, 60, 19);
    const peerTouchLine1 = makeAtom('pblTouch', 101, 220, 60, 20);
    expect(
      analyzeSpacingAndGeometry([hd, peerBottomLine], VP).findings.filter((f) => f.rule === 'element-crowded'),
    ).toHaveLength(0);
    expect(
      analyzeSpacingAndGeometry([hd, peerTouchLine1], VP).findings.filter((f) => f.rule === 'element-crowded'),
    ).toHaveLength(0);

    // Exact vOy = 0.5 * minH (h=20 -> 0.5*20=10): top1=300..320, top2=310..330 -> vOy=10 exact, gap=1 -> crowded! (kills L369)
    const v1 = makeAtom('v1', 20, 300, 60, 20);
    const v2 = makeAtom('v2', 81, 310, 60, 20);
    expect(analyzeSpacingAndGeometry([v1, v2], VP).findings.filter((f) => f.rule === 'element-crowded')).toHaveLength(1);

    // Explicit visualRect with exact gapX = 0 and layout ox = 1 (0 < ox < 2 so no overlap, kills L416)
    const ev1 = makeAtom('ev1', 20, 400, 61, 32, { visualRect: makeRect(20, 400, 60, 32) });
    const ev2 = makeAtom('ev2', 80, 400, 61, 32, { visualRect: makeRect(80, 400, 60, 32) });
    expect(analyzeSpacingAndGeometry([ev1, ev2], VP).findings.filter((f) => f.rule === 'element-crowded')).toHaveLength(1);

    // Layout rects touching at exact ox === 0 while visualRects overlap by 1px (gapX = -1 in [-1.5, 0)) -> MUST flag crowded (kills L415 M-118 ox <= 0 -> < 0)
    const ev3 = makeAtom('ev3', 20, 460, 60, 32, { visualRect: makeRect(20, 460, 61, 32) });
    const ev4 = makeAtom('ev4', 80, 460, 60, 32, { visualRect: makeRect(80, 460, 60, 32) });
    expect(analyzeSpacingAndGeometry([ev3, ev4], VP).findings.filter((f) => f.rule === 'element-crowded')).toHaveLength(1);
  });
});
