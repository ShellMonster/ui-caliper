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
    ...overrides,
  };
}

const VP = { width: 1440, height: 900 };

describe('mutation killers: spacing/gaps.ts', () => {
  it('excludes non-control/card kinds, label/nav-link subKinds, and ancestor-related pairs (L34, L35, L168)', () => {
    const headings = [
      makeAtom('h1', 20, 20, 80, 28, { kind: 'heading', subKind: 'heading', tag: 'h2' }),
      makeAtom('h2', 110, 20, 80, 28, { kind: 'heading', subKind: 'heading', tag: 'h2' }),
      makeAtom('h3', 214, 20, 80, 28, { kind: 'heading', subKind: 'heading', tag: 'h2' }),
    ];
    const labels = [
      makeAtom('l1', 20, 100, 60, 24, { subKind: 'label', tag: 'label' }),
      makeAtom('l2', 90, 100, 60, 24, { subKind: 'label', tag: 'label' }),
      makeAtom('l3', 174, 100, 60, 24, { subKind: 'label', tag: 'label' }),
    ];
    const navLinks = [
      makeAtom('n1', 20, 160, 60, 24, { subKind: 'nav-link', tag: 'a' }),
      makeAtom('n2', 90, 160, 60, 24, { subKind: 'nav-link', tag: 'a' }),
      makeAtom('n3', 174, 160, 60, 24, { subKind: 'nav-link', tag: 'a' }),
    ];
    const ancParent = makeAtom('ap', 20, 240, 80, 32);
    const ancChild1 = makeAtom('ac1', 110, 240, 60, 32, { ancestorAtomIds: ['ap'] }); // rawGap=10 >= -0.5 so L168 must guard!
    const ancChild2 = makeAtom('ac2', 194, 240, 60, 32); // gap from ac1 = 24 vs gap from ap = 10 -> would flag if L168 disabled!

    const res = analyzeSpacingAndGeometry(
      [...headings, ...labels, ...navLinks, ancParent, ancChild1, ancChild2],
      VP,
    );
    expect(res.findings.filter((f) => f.rule === 'sibling-gap-inconsistent')).toHaveLength(0);
  });

  it('enforces exact horizontal & vertical separator boundaries (L71-109)', () => {
    // Horizontal row: A[20..100], B[120..200] (gap=20), C[210..290] (gap=10) -> normally flagged!
    // Place separator between A and B at exact minLeft=98 (100-2), maxRight=122 (120+2), vertical overlap exact minVOv=6!
    const hAtoms = [
      makeAtom('a', 20, 100, 80, 32),
      makeAtom('b', 120, 100, 80, 32),
      makeAtom('c', 210, 100, 80, 32),
    ];
    expect(analyzeSpacingAndGeometry(hAtoms, VP).findings.filter((f) => f.rule === 'sibling-gap-inconsistent')).toHaveLength(1);

    const hWithSep = analyzeSpacingAndGeometry(hAtoms, VP, {
      separators: [makeRect(98, 100, 24, 6)], // left=98===minLeft, right=122===maxRight, vOv=6===minVOv
    });
    expect(hWithSep.findings.filter((f) => f.rule === 'sibling-gap-inconsistent')).toHaveLength(0);
    // Unrelated separator strictly to the LEFT of A (x=0..4) must NOT split A-B (kills L71 sign flip `-(prevRect.right - 2)`!)
    const hWithLeftNoiseSep = analyzeSpacingAndGeometry(hAtoms, VP, {
      separators: [makeRect(0, 100, 4, 32)],
    });
    expect(hWithLeftNoiseSep.findings.filter((f) => f.rule === 'sibling-gap-inconsistent')).toHaveLength(1);

    // Vertical column: V1[100..132], V2[152..184] (gap=20), V3[194..226] (gap=10) -> normally flagged!
    const vAtoms = [
      makeAtom('v1', 40, 100, 100, 32),
      makeAtom('v2', 40, 152, 100, 32),
      makeAtom('v3', 40, 194, 100, 32),
    ];
    expect(analyzeSpacingAndGeometry(vAtoms, VP).findings.filter((f) => f.rule === 'sibling-gap-inconsistent')).toHaveLength(1);

    const vWithSep = analyzeSpacingAndGeometry(vAtoms, VP, {
      separators: [makeRect(40, 130, 12, 24)], // top=130===minTop, bottom=154===maxBot, hOv=12===minHOv
    });
    expect(vWithSep.findings.filter((f) => f.rule === 'sibling-gap-inconsistent')).toHaveLength(0);
    // Unrelated separator strictly ABOVE V1 (y=0..4) must NOT split V1-V2 (kills L91 sign flip `-(prevRect.bottom - 2)`!)
    const vWithTopNoiseSep = analyzeSpacingAndGeometry(vAtoms, VP, {
      separators: [makeRect(40, 0, 100, 4)],
    });
    expect(vWithTopNoiseSep.findings.filter((f) => f.rule === 'sibling-gap-inconsistent')).toHaveLength(1);
  });

  it('enforces navGroupId split, web navVoid (gap=0 tightest), rawGap=-0.5, logicalGroupBreak (4/28/3x), and severity=5 boundary', () => {
    // 1. Nav group boundaries (L140, L141, L156-158, L260):
    // a) Same navGroupId with unknown item in between must NOT split -> MUST flag uneven gap (kills L140!)
    const navSameWithUnknown = [
      makeAtom('ns1', 20, 40, 40, 32, { inNavContainer: true, navGroupId: 'g1' }),
      makeAtom('ns2', 70, 40, 40, 32, { inNavContainer: true }), // gap=10, unknown navGroupId
      makeAtom('ns3', 130, 40, 40, 32, { inNavContainer: true, navGroupId: 'g1' }), // gap=20 -> uneven!
    ];
    expect(analyzeSpacingAndGeometry(navSameWithUnknown, VP, { platform: 'web' }).findings.filter((f) => f.rule === 'sibling-gap-inconsistent')).toHaveLength(1);

    // b) navGroupId change directly from index 0 (lastKnown === 0!) to index 1 MUST split (kills L141 >= -> >)
    const navIdx0Split = [
      makeAtom('n0a', 20, 40, 40, 32, { inNavContainer: true, navGroupId: 'left' }),
      makeAtom('n0b', 70, 40, 40, 32, { inNavContainer: true, navGroupId: 'right' }), // gap=10, split!
      makeAtom('n0c', 130, 40, 40, 32, { inNavContainer: true, navGroupId: 'right' }), // gap=20
    ];
    expect(analyzeSpacingAndGeometry(navIdx0Split, VP, { platform: 'web' }).findings.filter((f) => f.rule === 'sibling-gap-inconsistent')).toHaveLength(0);

    // c) Non-nav pair gap=2 before nav pair gaps [16, 30] must NOT poison tightestNavGap to 2 (kills L156, L157, L158!)
    // With tightestNavGap=16, 16*3=48 > 30 so navVoid=false -> MUST flag! If L156 disabled, tightestNavGap=2 -> 2*3=6 <= 30 -> navVoid=true -> 0 findings!
    const navTightGuard = [
      makeAtom('nt0', 20, 40, 20, 32), // non-nav
      makeAtom('nt1', 42, 40, 20, 32), // gap=2 (non-nav!)
      makeAtom('nt2', 78, 40, 20, 32, { inNavContainer: true }), // gap=16
      makeAtom('nt3', 128, 40, 20, 32, { inNavContainer: true }), // gap=30 (< 16*3=48, >= 28) -> MUST flag!
    ];
    expect(analyzeSpacingAndGeometry(navTightGuard, VP, { platform: 'web' }).findings.filter((f) => f.rule === 'sibling-gap-inconsistent').length).toBeGreaterThan(0);

    // Web navVoid: tightestNavGap=0 (exact gap===0 kills L158 >= -> >), gap=30 >= max(28, 25, 25, 0) splits run!
    const navVoidRow = [
      makeAtom('nv1', 20, 40, 25, 32, { inNavContainer: true }),
      makeAtom('nv2', 45, 40, 25, 32, { inNavContainer: true }), // gap=0 exact!
      makeAtom('nv3', 100, 40, 25, 32, { inNavContainer: true }), // gap=30 -> navVoid splits!
    ];
    expect(analyzeSpacingAndGeometry(navVoidRow, VP, { platform: 'web' }).findings.filter((f) => f.rule === 'sibling-gap-inconsistent')).toHaveLength(0);

    // 2. rawGap === -0.5 exact is kept as gap=0 (kills L250 `< -> <=`)
    const touchMinusHalf = [
      makeAtom('tm1', 20, 200, 60, 32),
      makeAtom('tm2', 79.5, 200, 60, 32), // rawGap = -0.5 -> gap = 0
      makeAtom('tm3', 149.5, 200, 60, 32), // gap = 10 -> diffFromMed = 5 >= gapMin -> FLAGGED!
    ];
    expect(analyzeSpacingAndGeometry(touchMinusHalf, VP).findings.filter((f) => f.rule === 'sibling-gap-inconsistent')).toHaveLength(1);

    // 3. isLogicalGroupBreak exact boundaries (L265-268): prevGap >= 4, gap >= 28, gap >= prevGap * 3
    const make3Row = (g1: number, g2: number) => [
      makeAtom('lg1', 20, 300, 60, 32),
      makeAtom('lg2', 80 + g1, 300, 60, 32),
      makeAtom('lg3', 140 + g1 + g2, 300, 60, 32),
    ];
    // prevGap=4, gap=28 -> logicalGroupBreak splits -> 0 findings (kills >=/>, 4->5, 28->31)
    expect(analyzeSpacingAndGeometry(make3Row(4, 28), VP).findings.filter((f) => f.rule === 'sibling-gap-inconsistent')).toHaveLength(0);
    // prevGap=3.5 (<4, >3), gap=28 -> NOT split -> 1 finding (kills 4->3)
    expect(analyzeSpacingAndGeometry(make3Row(3.5, 28), VP).findings.filter((f) => f.rule === 'sibling-gap-inconsistent')).toHaveLength(1);
    // prevGap=4, gap=27 (<28, >25) -> NOT split -> 1 finding (kills 28->25)
    expect(analyzeSpacingAndGeometry(make3Row(4, 27), VP).findings.filter((f) => f.rule === 'sibling-gap-inconsistent')).toHaveLength(1);
    // prevGap=10, gap=30 (=== 3*10 exact) -> split -> 0 findings (kills L267 >= -> >)
    expect(analyzeSpacingAndGeometry(make3Row(10, 30), VP).findings.filter((f) => f.rule === 'sibling-gap-inconsistent')).toHaveLength(0);

    // 4. Exact maxGroupGap (default 120) and run.length===2 severity boundary |delta| < 5 -> 'warn' (L268, L318-324)
    // gaps [111, 120] -> med=115.5, diff=4.5 (<5 -> warn! kills 5->4 and gap <= maxGroupGap -> <)
    const maxGapWarn = analyzeSpacingAndGeometry(make3Row(111, 120), VP).findings.filter(
      (f) => f.rule === 'sibling-gap-inconsistent',
    );
    expect(maxGapWarn).toHaveLength(1);
    expect(maxGapWarn[0].severity).toBe('warn');

    // Exact gapMin (default 2) on run.length===2: gaps [10, 14] -> med=12, diff=2 === gapMin (kills L318 >= -> >)
    const exactMin = analyzeSpacingAndGeometry(make3Row(10, 14), VP).findings.filter(
      (f) => f.rule === 'sibling-gap-inconsistent',
    );
    expect(exactMin).toHaveLength(1);
    expect(exactMin[0].severity).toBe('warn');

    // Exact gapMax (default 16) on run.length===2: gaps [2, 34] -> med=18, diff=16 === gapMax (kills L318 <= -> <)
    const exactMax = analyzeSpacingAndGeometry(make3Row(2, 34), VP).findings.filter(
      (f) => f.rule === 'sibling-gap-inconsistent',
    );
    expect(exactMax).toHaveLength(1);
    expect(exactMax[0].severity).toBe('error');
  });

  it('enforces 2D regular-grid partition boundary tolerances (L218, L219, L223)', () => {
    // 3x3 regular grid of 40x30 buttons at left=40,90,140 and top=40,80,120 (vGap=10, hGap=10)
    const makeGridWithTail = (tailLeft: number, tailW: number, tailH: number) => {
      const atoms: VisualAtom[] = [];
      for (let r = 0; r < 3; r++) {
        for (let c = 0; c < 3; c++) {
          atoms.push(makeAtom(`g-${r}-${c}`, 40 + c * 50, 40 + r * 40, 40, 30));
        }
      }
      // Place tail at gap=25 (> MAX_BODY_ROW_LINK_GAP_PX=24 so detectRegularGrids does NOT absorb tail into grid,
      // while 25 - 10 = 15 <= gapMax=16 so gaps.ts flags it ONLY when gridPartitionBoundary is false!)
      atoms.push(makeAtom('tail', tailLeft, 175, tailW, tailH));
      return analyzeSpacingAndGeometry(atoms, VP).findings.filter(
        (f) => f.rule === 'sibling-gap-inconsistent' && (f.subject.id === 'tail' || f.anchor.id === 'tail'),
      );
    };

    // Height diff exact 2 (32 vs 30) -> sameCellDimensions=true -> NOT split -> FLAGGED! (kills L218 <= -> < & 2 -> 1)
    expect(makeGridWithTail(40, 40, 32)).toHaveLength(1);
    // Height diff 3 (33 vs 30) -> split -> 0 findings (kills L218 2 -> 3)
    expect(makeGridWithTail(40, 40, 33)).toHaveLength(0);
    // Width diff exact 4 (44 vs 40) -> NOT split -> FLAGGED! (kills L219 <= -> < & 4 -> 3)
    expect(makeGridWithTail(40, 44, 30)).toHaveLength(1);
    // Width diff 5 (45 vs 40) -> split -> 0 findings (kills L219 4 -> 5)
    expect(makeGridWithTail(40, 45, 30)).toHaveLength(0);
    // Vertical cross-column offset exact 16 (40*0.4 = 16) -> NOT split -> FLAGGED! (kills L223 > -> >=)
    expect(makeGridWithTail(56, 40, 30)).toHaveLength(1);
  });
});
