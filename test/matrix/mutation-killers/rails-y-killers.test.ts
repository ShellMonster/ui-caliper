import { describe, expect, it } from 'vitest';
import { analyzeRailGrid } from '../../../src/core/rails/analyze.js';
import { buildYDecision, evaluateYShards } from '../../../src/core/rails/y.js';
import { MAX_ROW_CONFLICTS_PER_SHARD, resolveRowConflicts } from '../../../src/core/rails/row-conflicts.js';
import { normalizeRailOptions } from '../../../src/core/rails/canonical.js';
import type { VisualAtom } from '../../../src/core/types/atom.js';
import type { PixelRail } from '../../../src/core/types/l0/rail.js';

function makeRect(left: number, top: number, width: number, height: number) {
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
    ...overrides,
  };
}

function makeRail(id: string, coord: number, weight = 1, atomIds: string[] = []): PixelRail {
  return {
    id,
    axis: 'y',
    edge: 'bottom',
    coord,
    minCoord: coord,
    maxCoord: coord,
    distinctRegionCount: 1,
    weight,
    members: atomIds.map((atomId) => ({
      atomId,
      atomLabel: atomId,
      atomKind: 'control',
      regionId: 'main',
      coord,
      edge: 'bottom',
    })),
  };
}

describe('mutation killers: rails/row-conflicts.ts', () => {
  it('orders independent connected components by top then left (L60)', () => {
    const c1a = makeAtom('c1a', 10, 200, 60, 32);
    const c1b = makeAtom('c1b', 90, 204, 60, 32);
    const c2a = makeAtom('c2a', 10, 100, 60, 32);
    const c2b = makeAtom('c2b', 90, 104, 60, 32);
    const c3a = makeAtom('c3a', 300, 100, 60, 32);
    const c3b = makeAtom('c3b', 380, 104, 60, 32);

    const emitted: string[] = [];
    resolveRowConflicts(
      [
        { left: c1a, right: c1b, gapX: 20 },
        { left: c3a, right: c3b, gapX: 20 },
        { left: c2a, right: c2b, gapX: 20 },
      ],
      new Map(),
      () => false,
      false,
      (subj) => emitted.push(subj.id),
    );
    expect(emitted).toEqual(['c2b', 'c3b', 'c1b']);
  });

  it('sorts component nodes by left then top before greedy cluster formation (L97, L98)', () => {
    // Chain compatibility: X ~ Y (diff 2), Y ~ Z (diff 2), X !~ Z (diff 4).
    // Only conflict edge is X <-> Z, plus dummy conflict edges to connect Y into component via W?
    // Simpler: X(left=10,h=30), Y(left=100,h=32), Z(left=200,h=34), W(left=300,h=42)
    // Conflicts: X-Z, X-W, Y-W, Z-W. sameCluster: |hA - hB| <= 2.
    // Left-ascending [X, Y, Z, W]: X starts cluster 0, Y joins cluster 0 ([X,Y] size 2), Z starts cluster 1 ([Z]), W starts cluster 2 ([W]). Baseline = {X,Y}, outlier includes Z.
    // Left-descending [W, Z, Y, X]: W starts c0, Z starts c1, Y joins c1 ([Z,Y] size 2), X starts c2 ([X]). Baseline = {Z,Y}, outlier includes X!
    const x = makeAtom('x', 10, 100, 60, 30);
    const y = makeAtom('y', 100, 100, 60, 32);
    const z = makeAtom('z', 200, 100, 60, 34);
    const w = makeAtom('w', 300, 100, 60, 42);
    const outLeft: string[] = [];
    resolveRowConflicts(
      [
        { left: x, right: z, gapX: 130 },
        { left: x, right: w, gapX: 230 },
        { left: y, right: w, gapX: 140 },
        { left: z, right: w, gapX: 40 },
      ],
      new Map(),
      (a, b) => Math.abs(a.rect.height - b.rect.height) <= 2,
      false,
      (subj) => outLeft.push(subj.id),
    );
    expect(outLeft).toContain('z');
    expect(outLeft).not.toContain('x');

    // Same left (100), distinct top (100, 102, 104, 106) -> kills L98 top sort sign flip
    const tx = makeAtom('tx', 100, 100, 60, 30);
    const ty = makeAtom('ty', 100, 102, 60, 32);
    const tz = makeAtom('tz', 100, 104, 60, 34);
    const tw = makeAtom('tw', 100, 106, 60, 42);
    const outTop: string[] = [];
    resolveRowConflicts(
      [
        { left: tx, right: tz, gapX: 10 },
        { left: tx, right: tw, gapX: 10 },
        { left: ty, right: tw, gapX: 10 },
        { left: tz, right: tw, gapX: 10 },
      ],
      new Map(),
      (a, b) => Math.abs(a.rect.height - b.rect.height) <= 2,
      false,
      (subj) => outTop.push(subj.id),
    );
    expect(outTop).toContain('tz');
    expect(outTop).not.toContain('tx');
  });

  it('breaks cluster baseline ties by minLeft (L137) and outlier peer ties by clusterSize, gapX, and peer.left (L161, L163, L165)', () => {
    // Three singleton clusters with equal rail weight: leftmost must be baseline (L137)
    const a = makeAtom('a', 10, 100, 50, 30);
    const b = makeAtom('b', 100, 100, 50, 36);
    const c = makeAtom('c', 200, 100, 50, 42);
    const minLeftSubjects: string[] = [];
    resolveRowConflicts(
      [
        { left: a, right: b, gapX: 40 },
        { left: b, right: c, gapX: 50 },
        { left: a, right: c, gapX: 140 },
      ],
      new Map(),
      () => false,
      false,
      (subj) => minLeftSubjects.push(subj.id),
    );
    expect(minLeftSubjects.sort()).toEqual(['b', 'c']);

    // Outlier connected to two non-baseline clusters of equal size=2: smaller gapX must win (L161: > vs >=)
    const base1 = makeAtom('base1', 10, 100, 40, 30);
    const base2 = makeAtom('base2', 60, 100, 40, 30);
    const base3 = makeAtom('base3', 110, 100, 40, 30);
    const p1a = makeAtom('p1a', 200, 100, 40, 36);
    const p1b = makeAtom('p1b', 250, 100, 40, 36);
    const p2a = makeAtom('p2a', 400, 100, 40, 42);
    const p2b = makeAtom('p2b', 450, 100, 40, 42);
    const out = makeAtom('out', 300, 100, 40, 50);
    const pickedForOut: string[] = [];
    resolveRowConflicts(
      [
        { left: base1, right: p1a, gapX: 10 },
        { left: base1, right: p1b, gapX: 10 },
        { left: base2, right: p1b, gapX: 10 },
        { left: base3, right: p1a, gapX: 10 },
        { left: base1, right: p2a, gapX: 10 },
        { left: base3, right: p2b, gapX: 10 },
        { left: p1a, right: out, gapX: 10 },
        { left: out, right: p2a, gapX: 60 },
      ],
      new Map(),
      (x, y) => x.rect.height === y.rect.height,
      false,
      (subj, anchor) => {
        if (subj.id === 'out') pickedForOut.push(anchor.id);
      },
    );
    expect(pickedForOut).toEqual(['p1a']);

    // Equal gapX inside baseline -> smaller peer.left wins (L163: < vs <=)
    const bl1 = makeAtom('bl1', 20, 100, 40, 30);
    const bl2 = makeAtom('bl2', 120, 100, 40, 30);
    const outMid = makeAtom('outMid', 70, 100, 40, 40);
    const midAnchor: string[] = [];
    resolveRowConflicts(
      [
        { left: bl1, right: outMid, gapX: 10 },
        { left: outMid, right: bl2, gapX: 10 },
      ],
      new Map(),
      (x, y) => x.rect.height === y.rect.height,
      false,
      (subj, anchor) => {
        if (subj.id === 'outMid') midAnchor.push(anchor.id);
      },
    );
    expect(midAnchor).toEqual(['bl1']);

    // Equal gapX AND equal peer.left inside baseline -> first edge stays best (L165: < vs <=)
    const blSame1 = makeAtom('blSame1', 20, 100, 40, 30);
    const blSame2 = makeAtom('blSame2', 20, 102, 40, 30);
    const outSame = makeAtom('outSame', 80, 100, 40, 40);
    const sameAnchor: string[] = [];
    resolveRowConflicts(
      [
        { left: blSame1, right: outSame, gapX: 20 },
        { left: blSame2, right: outSame, gapX: 20 },
      ],
      new Map(),
      (x, y) => x.rect.height === y.rect.height,
      false,
      (subj, anchor) => {
        if (subj.id === 'outSame') sameAnchor.push(anchor.id);
      },
    );
    expect(sameAnchor).toEqual(['blSame1']);
  });
});

describe('mutation killers: rails/y.ts', () => {
  const viewport = { width: 1440, height: 900 };

  it('excludes non-control/card kinds (L70), label subKinds (L71), ancestors (L179), floating tools (L193), and multi-column/header-tier pairs (L200, L201)', () => {
    const h1 = makeAtom('h1', 20, 100, 120, 32, { kind: 'heading', subKind: 'heading', tag: 'h2' });
    const h2 = makeAtom('h2', 180, 105, 120, 32, { kind: 'heading', subKind: 'heading', tag: 'h2' });
    const l1 = makeAtom('l1', 20, 200, 80, 24, { subKind: 'label', tag: 'label' });
    const l2 = makeAtom('l2', 120, 205, 80, 24, { subKind: 'label', tag: 'label' });
    const float1 = makeAtom('fl1', 20, 300, 80, 32, { isFloatingTool: true });
    const float2 = makeAtom('fl2', 120, 305, 80, 32);
    const anc = makeAtom('anc', 20, 400, 100, 32);
    const child = makeAtom('child', 130, 405, 80, 32, { ancestorAtomIds: ['anc'] }); // gapX=10>=-2, midDiff=5 in [2,14], L179 must guard!
    const cardA = makeAtom('cardA', 20, 500, 220, 120, { kind: 'card', subKind: 'card', tag: 'section' });
    const cardB = makeAtom('cardB', 320, 500, 220, 120, { kind: 'card', subKind: 'card', tag: 'section' });
    const inCardA = makeAtom('inA', 40, 520, 80, 32, { ancestorAtomIds: ['cardA'] });
    const inCardB = makeAtom('inB', 340, 525, 80, 32, { ancestorAtomIds: ['cardB'] });
    const hdrNav = makeAtom('hdrNav', 20, 40, 80, 32, {
      regionId: 'header',
      inPageHeader: true,
      navGroupId: 'nav-1',
      fontSizePx: 14,
    });
    const hdrBtn = makeAtom('hdrBtn', 140, 45, 80, 32, {
      regionId: 'header',
      inPageHeader: true,
      navGroupId: 'nav-2',
      fontSizePx: 16,
    });

    const res = analyzeRailGrid(
      [h1, h2, l1, l2, float1, float2, anc, child, cardA, cardB, inCardA, inCardB, hdrNav, hdrBtn],
      viewport,
    );
    expect(res.findings.filter((f) => f.rule === 'y-rail-row-misalign')).toHaveLength(0);
    expect(res.findings.filter((f) => f.rule === 'row-height-inconsistent')).toHaveLength(0);
  });

  it('enforces exact vOverlap 0.45 (L183), gapX -2 (L189), alignTolerance 1.0 (L96, L209), and height clustering boundary (L140)', () => {
    // vOverlap exactly 0.45 * minH: height=40 -> 0.45*40 = 18 -> top1=100, bot1=140; top2=122, bot2=162 -> vOverlap=18, bottomDiff=22? Wait yCaptureRadiusPx=14!
    // Use height=20 -> 0.45*20 = 9 -> top1=100, bot1=120; top2=111, bot2=131 -> vOverlap=9 (exact 0.45*20), bottomDiff=11 (<=14), midDiff=11 (<=14) -> MUST flag!
    const ov1 = makeAtom('ov1', 20, 100, 80, 20);
    const ov2 = makeAtom('ov2', 120, 111, 80, 20);
    const resOv = analyzeRailGrid([ov1, ov2], viewport);
    expect(resOv.findings.some((f) => f.rule === 'y-rail-row-misalign')).toBe(true);

    // gapX = -2 exact -> MUST still check (kills L189 `< -> <=`)
    const gx1 = makeAtom('gx1', 20, 100, 80, 32);
    const gx2 = makeAtom('gx2', 98, 105, 80, 32); // 98 - 100 = -2
    const resGx = analyzeRailGrid([gx1, gx2], viewport);
    expect(resGx.findings.some((f) => f.rule === 'y-rail-row-misalign')).toBe(true);

    // midDiff === alignTolerancePx (1.0) -> MUST be considered aligned (kills L209 `<= -> <`)
    const al1 = makeAtom('al1', 20, 100, 80, 32);
    const al2 = makeAtom('al2', 120, 101, 80, 32); // midDiff = 1, bottomDiff = 1 (wait nearMissMinPx=2 -> use alignTolerancePx=2, nearMissMinPx=2)
    const resAl = analyzeRailGrid([al1, al2], viewport, { alignTolerancePx: 2, nearMissMinPx: 2 });
    const al3 = makeAtom('al3', 220, 102, 80, 32); // midDiff=2 === alignTolerancePx
    const resAlExact = analyzeRailGrid([al1, al3], viewport, { alignTolerancePx: 2, nearMissMinPx: 2 });
    expect(resAl.findings.filter((f) => f.rule === 'y-rail-row-misalign')).toHaveLength(0);
    expect(resAlExact.findings.filter((f) => f.rule === 'y-rail-row-misalign')).toHaveLength(0);

    // L96 & L209: midDiff === alignTolerancePx (1.5) with DIFFERENT heights so bottomDiff > 1.5 (L97/L210 cannot mask L96/L209!)
    const clA = makeAtom('clA', 20, 101, 80, 30);   // bottom=131, midY=116
    const clB = makeAtom('clB', 120, 100.5, 80, 34); // bottom=134.5 (bottomDiff=3.5 > 1.5), midY=117.5 (midDiff=1.5 exact!)
    const clC = makeAtom('clC', 220, 107, 80, 32);   // bottom=139, midY=123
    const resCl = analyzeRailGrid([clA, clB, clC], viewport);
    const misCl = resCl.findings.filter((f) => f.rule === 'y-rail-row-misalign');
    expect(misCl).toHaveLength(1);
    expect(misCl[0].subject.id).toBe('clC');
    // Pair-only exact midDiff === alignTolerancePx (2.0) with nearMissMinPx=2.0 and bottomDiff=4.0 > 2.0 -> aligned (kills L209 <= -> <!)
    const midTolA = makeAtom('mtA', 20, 101, 80, 30); // bottom=131, midY=116
    const midTolB = makeAtom('mtB', 120, 101, 80, 34); // bottom=135 (diff=4 > 2), midY=118 (diff=2 === alignTolerancePx, >= nearMissMinPx!)
    expect(
      analyzeRailGrid([midTolA, midTolB], viewport, { alignTolerancePx: 2, nearMissMinPx: 2 }).findings.filter(
        (f) => f.rule === 'y-rail-row-misalign',
      ),
    ).toHaveLength(0);

    // L140: 3-node heightConflicts where hA and hB are >200px apart (no direct conflict edge!) and bridged by hC:
    // heights 30, 32.5, 38 -> |30 - 32.5| === 2.5 (heightNearMissMinPx) so sameCluster MUST be false!
    const hA = makeAtom('hA', 20, 100, 60, 30);
    const hC = makeAtom('hC', 160, 96, 60, 38); // gapX(hA,hC)=80 <= 140
    const hB = makeAtom('hB', 300, 98.75, 60, 32.5); // gapX(hC,hB)=80 <= 140, gapX(hA,hB)=220 > 200 (no direct edge!)
    const resH = analyzeRailGrid([hA, hC, hB], viewport);
    const hFinds = resH.findings.filter((f) => f.rule === 'row-height-inconsistent');
    expect(hFinds).toHaveLength(2);

    // L185: identical left (cur.rect.left === peer.rect.left) with width=2 (gapX=-2 exact!) deterministic leftAtom/rightAtom tie-break
    const eqL1 = makeAtom('eqL1', 40, 100, 2, 30);
    const eqL2 = makeAtom('eqL2', 40, 100, 2, 36);
    const resEqL = analyzeRailGrid([eqL1, eqL2], viewport);
    const eqLFinds = resEqL.findings.filter((f) => f.rule === 'row-height-inconsistent');
    expect(eqLFinds).toHaveLength(1);
    expect(eqLFinds[0].subject.id).toBe('eqL1');
    expect(eqLFinds[0].anchor.id).toBe('eqL2');
  });

  it('enforces exact row-height exemption boundaries: circular (L264), iconVsWide (L270, L271), embeddedIcon (L275-L281), pillVsWide (L283), borderlessHeader (L291)', () => {
    // L264: circular vs non-circular centered exact midDiff === alignTolerancePx (1.5) -> exempt
    const circ = makeAtom('circ', 20, 100, 32, 32, { isCircularControl: true }); // midY=116
    const nonCirc = makeAtom('nonCirc', 80, 97.5, 80, 40); // midY=117.5 (diff=1.5 exact)
    expect(analyzeRailGrid([circ, nonCirc], viewport).findings.filter((f) => f.rule === 'row-height-inconsistent')).toHaveLength(0);

    // L270: icon-button widthRatio === 2.0 -> exempt; widthRatio === 1.9 (< 2.0) -> FLAGGED!
    const icoEq2 = makeAtom('icoEq2', 20, 100, 40, 32, { controlTag: 'icon-button', directParentId: 'p1' });
    const btnEq2 = makeAtom('btnEq2', 80, 96, 80, 40, { directParentId: 'p1' }); // 80/40 = 2.0
    expect(analyzeRailGrid([icoEq2, btnEq2], viewport).findings.filter((f) => f.rule === 'row-height-inconsistent')).toHaveLength(0);

    const icoLt2 = makeAtom('icoLt2', 20, 100, 40, 32, { controlTag: 'icon-button', directParentId: 'p1' });
    const btnLt2 = makeAtom('btnLt2', 80, 96, 76, 40, { directParentId: 'p1' }); // 76/40 = 1.9
    expect(analyzeRailGrid([icoLt2, btnLt2], viewport).findings.filter((f) => f.rule === 'row-height-inconsistent')).toHaveLength(1);

    // L271: icon-button with widthRatio < 2.0, gapX === maxHeightCompareGapPx (140) vs 141 and midDiff === 1.5
    const icoGapEq = makeAtom('icoGapEq', 20, 100, 40, 32, { controlTag: 'icon-button', directParentId: 'p1' }); // right=60, midY=116
    const btnGapEq = makeAtom('btnGapEq', 200, 97.5, 60, 40, { directParentId: 'p1' }); // gapX = 200 - 60 = 140 === maxHeightCompareGapPx, midY=117.5
    expect(analyzeRailGrid([icoGapEq, btnGapEq], viewport).findings.filter((f) => f.rule === 'row-height-inconsistent')).toHaveLength(1);

    const btnGapGt = makeAtom('btnGapGt', 201, 97.5, 60, 40, { directParentId: 'p1' }); // gapX = 141 > 140, midDiff = 1.5 === tol -> exempt!
    expect(analyzeRailGrid([icoGapEq, btnGapGt], viewport).findings.filter((f) => f.rule === 'row-height-inconsistent')).toHaveLength(0);

    // L275, L276, L280, L281: embeddedCompactIconVsExternalControl
    // Different directParentId, midDiff === 1.5, widthRatio === 1.5 (60/40), icon 40x40 -> exempt!
    const embOk = makeAtom('embOk', 20, 100, 40, 40, { controlTag: 'icon-button', directParentId: 'pA' }); // midY=120
    const extOk = makeAtom('extOk', 80, 105.5, 60, 32, { directParentId: 'pB' }); // midY=121.5 (diff=1.5), ratio=60/40=1.5
    expect(analyzeRailGrid([embOk, extOk], viewport).findings.filter((f) => f.rule === 'row-height-inconsistent')).toHaveLength(0);

    // widthRatio 1.45 (< 1.5, kills 1.5->1.35) -> FLAGGED!
    const extRatioLow = makeAtom('extRL', 80, 105.5, 58, 32, { directParentId: 'pB' }); // 58/40 = 1.45
    expect(analyzeRailGrid([embOk, extRatioLow], viewport).findings.filter((f) => f.rule === 'row-height-inconsistent')).toHaveLength(1);

    // icon width 41 (> 40, kills 40->44) -> FLAGGED! (ratio 65/41 = 1.585 >= 1.5, < 2.0)
    const embWide = makeAtom('embW', 20, 100, 41, 32, { controlTag: 'icon-button', directParentId: 'pA' });
    const extForWide = makeAtom('extFW', 80, 96, 65, 40, { directParentId: 'pB' });
    expect(analyzeRailGrid([embWide, extForWide], viewport).findings.filter((f) => f.rule === 'row-height-inconsistent')).toHaveLength(1);

    // icon height 41 (> 40, kills 40->44 on height) -> FLAGGED!
    const embTall = makeAtom('embT', 20, 100, 38, 41, { controlTag: 'icon-button', directParentId: 'pA' });
    const extForTall = makeAtom('extFT', 80, 104, 62, 33, { directParentId: 'pB' });
    expect(analyzeRailGrid([embTall, extForTall], viewport).findings.filter((f) => f.rule === 'row-height-inconsistent')).toHaveLength(1);

    // L283: pill vs button with shared controlTag='pill'
    const pillA = makeAtom('pillA', 20, 100, 40, 28, { subKind: 'pill', controlTag: 'pill' });
    const pillBtnEq = makeAtom('pillBtnEq', 80, 96, 100, 36, { subKind: 'button', controlTag: 'pill' }); // ratio 100/40 = 2.5 -> exempt
    expect(analyzeRailGrid([pillA, pillBtnEq], viewport).findings.filter((f) => f.rule === 'row-height-inconsistent')).toHaveLength(0);

    const pillBtnLow = makeAtom('pillBtnLow', 80, 96, 96, 36, { subKind: 'button', controlTag: 'pill' }); // ratio 96/40 = 2.4 -> FLAGGED!
    expect(analyzeRailGrid([pillA, pillBtnLow], viewport).findings.filter((f) => f.rule === 'row-height-inconsistent')).toHaveLength(1);

    // L291: borderless header chrome controls exact midDiff === 1.5 -> exempt
    const bh1 = makeAtom('bh1', 20, 100, 80, 32, { hasDistinctSurface: false, inPageHeader: true }); // midY=116
    const bh2 = makeAtom('bh2', 120, 97.5, 80, 40, { hasDistinctSurface: false, inPageHeader: true }); // midY=117.5 (diff=1.5)
    expect(analyzeRailGrid([bh1, bh2], viewport).findings.filter((f) => f.rule === 'row-height-inconsistent')).toHaveLength(0);
  });

  it('tracks activeWindow expiry boundary (L164), row-conflict cap (L236, L306), card MAX_FINDINGS cap (L319), and signed deltaPx in buildYDecision (L443)', () => {
    // L164: prev.bottom === cur.top (exact touch) must stay in activeWindow (not expired by `<`), so activeWindowStats.examined === 1
    const a1 = makeAtom('a1', 20, 100, 80, 30); // bottom = 130
    const a2 = makeAtom('a2', 120, 130, 80, 30); // top = 130 === a1.bottom
    const opts = normalizeRailOptions();
    const activeWindowStats = { limit: 64, examined: 0, truncatedQueries: 0 };
    const rowConflictStats = { limit: MAX_ROW_CONFLICTS_PER_SHARD, examined: 0, truncatedQueries: 0 };
    const rTop = new Map([['a1', makeRail('YT-1', 100)], ['a2', makeRail('YT-2', 130)]]);
    const rBot = new Map([['a1', makeRail('YB-1', 130)], ['a2', makeRail('YB-2', 160)]]);
    const rMid = new Map([['a1', makeRail('YM-1', 115)], ['a2', makeRail('YM-2', 145)]]);
    const ledger = {
      findings: [] as unknown[],
      findingsTruncated: false,
      findingAttempts: 0,
      addFinding: () => {},
    };
    evaluateYShards({
      atoms: [a1, a2],
      opts,
      railByAtomEdge: { top: rTop, bottom: rBot, midY: rMid },
      atomById: new Map([['a1', a1], ['a2', a2]]),
      ancestorSets: new Map(),
      activeWindowStats,
      rowConflictStats,
      ledger: ledger as never,
    });
    expect(activeWindowStats.examined).toBe(1);

    // L443: buildYDecision signed deltaPx (`coord - rail.coord`) must preserve sign
    const dec = buildYDecision(
      makeAtom('d1', 20, 100.5, 80, 30),
      'top',
      { top: new Map([['d1', makeRail('YT-1', 100, 1, ['d1'])]]), bottom: new Map(), midY: new Map() },
      new Map(),
      new Map(),
      new Map(),
      new Map(),
      { examined: 0, truncatedQueries: 0 },
    );
    expect(dec.deltaPx).toBe(0.5);

    // L319: card loop checks `ledger.findings.length >= MAX_FINDINGS` (300)
    const c1 = makeAtom('c1', 20, 100, 120, 100, { kind: 'card', subKind: 'card', tag: 'div' });
    const c2 = makeAtom('c2', 160, 106, 120, 100, { kind: 'card', subKind: 'card', tag: 'div' });
    const fullLedger = {
      findings: new Array(300).fill({}),
      findingsTruncated: false,
      findingAttempts: 0,
      addFinding: () => {
        throw new Error('should not add when at MAX_FINDINGS');
      },
    };
    evaluateYShards({
      atoms: [c1, c2],
      opts,
      railByAtomEdge: {
        top: new Map([['c1', makeRail('YT-1', 100)], ['c2', makeRail('YT-2', 106)]]),
        bottom: new Map([['c1', makeRail('YB-1', 200)], ['c2', makeRail('YB-2', 206)]]),
        midY: new Map([['c1', makeRail('YM-1', 150)], ['c2', makeRail('YM-2', 156)]]),
      },
      atomById: new Map([['c1', c1], ['c2', c2]]),
      ancestorSets: new Map(),
      activeWindowStats: { limit: 64, examined: 0, truncatedQueries: 0 },
      rowConflictStats: { limit: MAX_ROW_CONFLICTS_PER_SHARD, examined: 0, truncatedQueries: 0 },
      ledger: fullLedger as never,
    });
    expect(fullLedger.findingsTruncated).toBe(true);
    expect(fullLedger.findingAttempts).toBe(2);

    // L236 & L306: exact MAX_ROW_CONFLICTS_PER_SHARD cap on both yRowConflicts and heightConflicts
    // 100 compact controls spanning < 200px (every odd-even pair within gapX <= 200 -> 2500 pairs > 1200 cap!)
    const denseRow: VisualAtom[] = [];
    const rTopD = new Map<string, PixelRail>();
    const rBotD = new Map<string, PixelRail>();
    const rMidD = new Map<string, PixelRail>();
    for (let i = 0; i < 100; i++) {
      const a = makeAtom(`dr-${i}`, 10 + i * 2, 100 + (i % 2) * 5, 1.5, 28 + (i % 2) * 6);
      denseRow.push(a);
      rTopD.set(a.id, makeRail(`YT-${i}`, a.rect.top));
      rBotD.set(a.id, makeRail(`YB-${i}`, a.rect.bottom));
      rMidD.set(a.id, makeRail(`YM-${i}`, a.rect.midY));
    }
    const capStats = { limit: MAX_ROW_CONFLICTS_PER_SHARD, examined: 0, truncatedQueries: 0 };
    const noopLedger = { findings: [], findingsTruncated: false, findingAttempts: 0, addFinding: () => {} };
    evaluateYShards({
      atoms: denseRow,
      opts,
      railByAtomEdge: { top: rTopD, bottom: rBotD, midY: rMidD },
      atomById: new Map(denseRow.map((a) => [a.id, a])),
      ancestorSets: new Map(),
      activeWindowStats: { limit: 64, examined: 0, truncatedQueries: 0 },
      rowConflictStats: capStats,
      ledger: noopLedger as never,
    });
    expect(capStats.examined).toBe(MAX_ROW_CONFLICTS_PER_SHARD * 2);
    expect(capStats.truncatedQueries).toBeGreaterThan(0);
  });
});
