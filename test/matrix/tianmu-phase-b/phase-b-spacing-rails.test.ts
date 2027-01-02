import { describe, expect, it } from 'vitest';
import { analyzeRailGrid } from '../../../src/core/rails/analyze.js';
import { analyzeSpacingAndGeometry } from '../../../src/core/rules/spacing/analyze.js';
import type { VisualAtom } from '../../../src/core/types/atom.js';
import type { BoxRect } from '../../../src/core/types/bounds.js';

const VP = { width: 1440, height: 900 };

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

function makeAtom(
  id: string,
  rect: BoxRect,
  overrides: Partial<VisualAtom> = {},
): VisualAtom {
  return {
    id,
    kind: 'control',
    subKind: 'button',
    tag: 'button',
    selector: `#${id}`,
    label: id,
    rect,
    regionId: 'main',
    ancestorAtomIds: [],
    hasDistinctSurface: true,
    ...overrides,
  };
}

function makeCard(
  id: string,
  rect: BoxRect,
  overrides: Partial<VisualAtom> = {},
): VisualAtom {
  return makeAtom(id, rect, {
    kind: 'card',
    subKind: 'card',
    tag: 'div',
    ...overrides,
  });
}

describe('Phase B (#12): detectRaggedWrapInlineEnd card padding symmetry & cross-card peers', () => {
  it('exempts LTR flex-wrap filter card trailing remainder and protects healthy peer chart card', () => {
    // Card width=1000 (x=40..1040), true pad=13 on left/top/bottom; row 1 ends at 1020.8 (padRight=19.2)
    // because 64px button wraps onto row 2 at x=53..117.
    const filterCard = makeCard('filter-card', box(40, 40, 1000, 106), {
      contentBounds: { left: 53, top: 53, right: 1020.8, bottom: 133 },
    });
    const row1Widths = [150, 160, 160, 150, 150, 157.8];
    const row1: VisualAtom[] = [];
    let curX = 53;
    for (let i = 0; i < row1Widths.length; i++) {
      row1.push(
        makeAtom(`f1-${i}`, box(curX, 53, row1Widths[i], 32), {
          subKind: i < 5 ? 'field' : 'button',
          tag: i < 5 ? 'input' : 'button',
          ancestorAtomIds: ['filter-card'],
          wrapAxis: 'vertical',
        }),
      );
      curX += row1Widths[i] + 8;
    }
    const wrappedReset = makeAtom('f2-reset', box(53, 101, 64, 32), {
      ancestorAtomIds: ['filter-card'],
      wrapAxis: 'vertical',
    });

    // Healthy peer chart card below with exact symmetric 13px padding on all sides
    const chartCard = makeCard('chart-card', box(40, 170, 1000, 260), {
      contentBounds: { left: 53, top: 183, right: 1027, bottom: 417 },
    });
    const chartBtn = makeAtom('chart-action', box(53, 183, 974, 32), {
      ancestorAtomIds: ['chart-card'],
    });

    const res = analyzeSpacingAndGeometry(
      [filterCard, ...row1, wrappedReset, chartCard, chartBtn],
      VP,
    );
    expect(res.findings.filter((f) => f.rule === 'card-padding-asymmetry')).toHaveLength(0);
    expect(res.findings.filter((f) => f.rule === 'card-padding-inconsistent')).toHaveLength(0);
  });

  it('exempts RTL ragged wrap trailing left remainder and native flow groups without wrapAxis', () => {
    // RTL card: right=1040, padRight=13 (start), padLeft=25 (end, excess=12 < 64+8+4)
    const rtlCard = makeCard('rtl-filter', box(40, 40, 1000, 106), {
      isRtl: true,
      contentBounds: { left: 65, top: 53, right: 1027, bottom: 133 },
    });
    const rtlRow1 = [
      makeAtom('r1-0', box(727, 53, 300, 32), {
        isRtl: true,
        ancestorAtomIds: ['rtl-filter'],
        wrapAxis: 'vertical',
      }),
      makeAtom('r1-1', box(419, 53, 300, 32), {
        isRtl: true,
        ancestorAtomIds: ['rtl-filter'],
        wrapAxis: 'vertical',
      }),
      makeAtom('r1-2', box(65, 53, 346, 32), {
        isRtl: true,
        ancestorAtomIds: ['rtl-filter'],
        wrapAxis: 'vertical',
      }),
    ];
    const rtlRow2 = makeAtom('r2-0', box(963, 101, 64, 32), {
      isRtl: true,
      ancestorAtomIds: ['rtl-filter'],
      wrapAxis: 'vertical',
    });
    const rtlRes = analyzeSpacingAndGeometry([rtlCard, ...rtlRow1, rtlRow2], VP);
    expect(rtlRes.findings.filter((f) => f.rule === 'card-padding-asymmetry')).toHaveLength(0);

    // Native Android flow container without wrapAxis (uses shared controlGroupId)
    const androidCard = makeCard('android-flow', box(16, 80, 360, 108), {
      contentBounds: { left: 28, top: 92, right: 356, bottom: 176 },
    });
    const androidChildren = [
      makeAtom('ac-1', box(28, 92, 100, 36), {
        ancestorAtomIds: ['android-flow'],
        controlGroupId: 'native-flow-1',
      }),
      makeAtom('ac-2', box(136, 92, 100, 36), {
        ancestorAtomIds: ['android-flow'],
        controlGroupId: 'native-flow-1',
      }),
      makeAtom('ac-3', box(244, 92, 112, 36), {
        ancestorAtomIds: ['android-flow'],
        controlGroupId: 'native-flow-1',
      }),
      makeAtom('ac-4', box(28, 140, 88, 36), {
        ancestorAtomIds: ['android-flow'],
        controlGroupId: 'native-flow-1',
      }),
    ];
    const androidRes = analyzeSpacingAndGeometry([androidCard, ...androidChildren], { width: 392, height: 844 }, {
      platform: 'android',
    });
    expect(androidRes.findings.filter((f) => f.rule === 'card-padding-asymmetry')).toHaveLength(0);
  });

  it('catches genuine asymmetric padding on single-row cards, equal-width 2x2 grids, start-edge drift, and capacity-exceeding excess', () => {
    // Anti-FN 1: Single-row card with genuine padLeft=12 vs padRight=28
    const singleCard = makeCard('single-card', box(40, 40, 600, 56), {
      contentBounds: { left: 52, top: 52, right: 612, bottom: 84 },
    });
    const s1 = makeAtom('sc-1', box(52, 52, 270, 32), {
      ancestorAtomIds: ['single-card'],
      wrapAxis: 'vertical',
    });
    const s2 = makeAtom('sc-2', box(332, 52, 280, 32), {
      ancestorAtomIds: ['single-card'],
      wrapAxis: 'vertical',
    });
    const singleRes = analyzeSpacingAndGeometry([singleCard, s1, s2], VP);
    const singleAsym = singleRes.findings.filter((f) => f.rule === 'card-padding-asymmetry');
    expect(singleAsym).toHaveLength(1);
    expect(singleAsym[0].deltaPx).toBe(-16);

    // Anti-FN 2: Equal-width 2x2 grid card with padLeft=16 vs padRight=32 (both rows end identically -> NOT ragged)
    const gridCard = makeCard('grid-card', box(40, 140, 600, 120), {
      contentBounds: { left: 56, top: 156, right: 608, bottom: 244 },
    });
    const gridChildren = [
      makeAtom('g-00', box(56, 156, 270, 32), { ancestorAtomIds: ['grid-card'], wrapAxis: 'vertical' }),
      makeAtom('g-01', box(338, 156, 270, 32), { ancestorAtomIds: ['grid-card'], wrapAxis: 'vertical' }),
      makeAtom('g-10', box(56, 212, 270, 32), { ancestorAtomIds: ['grid-card'], wrapAxis: 'vertical' }),
      makeAtom('g-11', box(338, 212, 270, 32), { ancestorAtomIds: ['grid-card'], wrapAxis: 'vertical' }),
    ];
    const gridRes = analyzeSpacingAndGeometry([gridCard, ...gridChildren], VP);
    const gridAsym = gridRes.findings.filter((f) => f.rule === 'card-padding-asymmetry');
    expect(gridAsym).toHaveLength(1);
    expect(gridAsym[0].deltaPx).toBe(-16);

    // Anti-FN 3: Wrapping filter card has wrong START padLeft=24 vs peer chart card padLeft=13
    const badStartFilter = makeCard('bad-start-filter', box(40, 300, 800, 106), {
      contentBounds: { left: 64, top: 313, right: 804, bottom: 393 },
    });
    const badStartChildren = [
      makeAtom('bs-1', box(64, 313, 360, 32), { ancestorAtomIds: ['bad-start-filter'], wrapAxis: 'vertical' }),
      makeAtom('bs-2', box(432, 313, 372, 32), { ancestorAtomIds: ['bad-start-filter'], wrapAxis: 'vertical' }),
      makeAtom('bs-3', box(64, 361, 80, 32), { ancestorAtomIds: ['bad-start-filter'], wrapAxis: 'vertical' }),
    ];
    const goodChart = makeCard('good-chart', box(40, 430, 800, 180), {
      contentBounds: { left: 53, top: 443, right: 827, bottom: 597 },
    });
    const goodChartBtn = makeAtom('gc-btn', box(53, 443, 774, 32), {
      ancestorAtomIds: ['good-chart'],
    });
    const crossStartRes = analyzeSpacingAndGeometry(
      [badStartFilter, ...badStartChildren, goodChart, goodChartBtn],
      VP,
    );
    const leftInconsistent = crossStartRes.findings.filter(
      (f) => f.rule === 'card-padding-inconsistent' && f.spacingMetrics?.direction === 'left',
    );
    expect(leftInconsistent).toHaveLength(1);

    // Anti-FN 4: Excess trailing space (34px) >= tiny wrapped item (20px) + gap (8px) + 4px -> MUST flag
    const overExcessCard = makeCard('over-excess', box(40, 640, 600, 100), {
      contentBounds: { left: 50, top: 650, right: 596, bottom: 730 },
    });
    const overExcessChildren = [
      makeAtom('oe-1', box(50, 650, 260, 32), { ancestorAtomIds: ['over-excess'], wrapAxis: 'vertical' }),
      makeAtom('oe-2', box(318, 650, 278, 32), { ancestorAtomIds: ['over-excess'], wrapAxis: 'vertical' }),
      makeAtom('oe-3', box(50, 698, 20, 32), { ancestorAtomIds: ['over-excess'], wrapAxis: 'vertical' }),
    ];
    const overRes = analyzeSpacingAndGeometry([overExcessCard, ...overExcessChildren], VP);
    expect(overRes.findings.filter((f) => f.rule === 'card-padding-asymmetry')).toHaveLength(0);
    // Note: padLeft=10 vs padRight=44 has absDiff=34 > 24 cap; test within <= 24 cap: padLeft=12, padRight=34 (excess=22 >= 12 + 4 + 4 = 20)
    const capExcessCard = makeCard('cap-excess', box(700, 640, 600, 100), {
      contentBounds: { left: 712, top: 652, right: 1266, bottom: 728 },
    });
    const capExcessChildren = [
      makeAtom('ce-1', box(712, 652, 270, 32), { ancestorAtomIds: ['cap-excess'], wrapAxis: 'vertical' }),
      makeAtom('ce-2', box(986, 652, 280, 32), { ancestorAtomIds: ['cap-excess'], wrapAxis: 'vertical' }),
      makeAtom('ce-3', box(712, 696, 12, 32), { ancestorAtomIds: ['cap-excess'], wrapAxis: 'vertical' }),
    ];
    const capRes = analyzeSpacingAndGeometry([capExcessCard, ...capExcessChildren], VP);
    const capAsym = capRes.findings.filter((f) => f.rule === 'card-padding-asymmetry');
    expect(capAsym).toHaveLength(1);
    expect(capAsym[0].deltaPx).toBe(-22);
  });
});

describe('Phase B (#6-②): borderless text buttons real textLineRects gap in collision.ts', () => {
  it('exempts padded borderless text buttons when real text gap >= 8px and flags < 8px, solid buttons, and overlaps', () => {
    const crowdedOf = (atoms: VisualAtom[]) =>
      analyzeSpacingAndGeometry(atoms, VP).findings.filter((f) => f.rule === 'element-crowded');

    // TP exemption: 全选 / 反选 / 默认 with 0px outer box gap and 16px real text gap
    const paddedClean = [
      makeAtom('select-all', box(100, 100, 44, 28), {
        hasDistinctSurface: false,
        textLineRects: [box(108, 104, 28, 20)],
      }),
      makeAtom('invert-sel', box(144, 100, 44, 28), {
        hasDistinctSurface: false,
        textLineRects: [box(152, 104, 28, 20)],
      }),
      makeAtom('default-sel', box(188, 100, 44, 28), {
        hasDistinctSurface: false,
        textLineRects: [box(196, 104, 28, 20)],
      }),
    ];
    expect(crowdedOf(paddedClean)).toHaveLength(0);

    // Exact 8px boundary -> 0 FP; 7px -> 1 finding with expectedPx=8
    const exact8 = [
      makeAtom('t8-a', box(100, 160, 36, 28), {
        hasDistinctSurface: false,
        textLineRects: [box(104, 164, 28, 20)],
      }),
      makeAtom('t8-b', box(136, 160, 36, 28), {
        hasDistinctSurface: false,
        textLineRects: [box(140, 164, 28, 20)],
      }),
    ];
    expect(crowdedOf(exact8)).toHaveLength(0);

    const tight7 = [
      makeAtom('t7-a', box(100, 220, 35, 28), {
        hasDistinctSurface: false,
        textLineRects: [box(103, 224, 28, 20)],
      }),
      makeAtom('t7-b', box(135, 220, 35, 28), {
        hasDistinctSurface: false,
        textLineRects: [box(138, 224, 28, 20)],
      }),
    ];
    const tight7Findings = crowdedOf(tight7);
    expect(tight7Findings).toHaveLength(1);
    expect(tight7Findings[0].deltaPx).toBe(7);
    expect(tight7Findings[0].spacingMetrics?.expectedPx).toBe(8);

    // Zero-padding borderless text buttons (text gap = 0px) -> flagged
    const zeroPad = [
      makeAtom('zp-a', box(100, 280, 28, 22), {
        hasDistinctSurface: false,
        textLineRects: [box(100, 281, 28, 20)],
      }),
      makeAtom('zp-b', box(128, 280, 28, 22), {
        hasDistinctSurface: false,
        textLineRects: [box(128, 281, 28, 20)],
      }),
    ];
    expect(crowdedOf(zeroPad)).toHaveLength(1);

    // Solid surface button pair at 0px box gap -> MUST STILL flag even with wide inner padding
    const solidPair = [
      makeAtom('sol-a', box(100, 340, 60, 32), {
        hasDistinctSurface: true,
        textLineRects: [box(116, 346, 28, 20)],
      }),
      makeAtom('sol-b', box(160, 340, 60, 32), {
        hasDistinctSurface: true,
        textLineRects: [box(176, 346, 28, 20)],
      }),
    ];
    expect(crowdedOf(solidPair)).toHaveLength(1);

    // Mixed solid + borderless at 0px box gap -> MUST STILL flag
    const mixedPair = [
      makeAtom('mix-a', box(100, 400, 60, 32), {
        hasDistinctSurface: true,
        textLineRects: [box(116, 406, 28, 20)],
      }),
      makeAtom('mix-b', box(160, 400, 44, 32), {
        hasDistinctSurface: false,
        textLineRects: [box(168, 406, 28, 20)],
      }),
    ];
    expect(crowdedOf(mixedPair)).toHaveLength(1);

    // Real overlap between two borderless text buttons -> MUST fire element-overlap
    const overlapPair = [
      makeAtom('ov-a', box(100, 460, 50, 24), {
        hasDistinctSurface: false,
        textLineRects: [box(100, 462, 50, 20)],
      }),
      makeAtom('ov-b', box(140, 460, 50, 24), {
        hasDistinctSurface: false,
        textLineRects: [box(140, 462, 50, 20)],
      }),
    ];
    expect(
      analyzeSpacingAndGeometry(overlapPair, VP).findings.filter((f) => f.rule === 'element-overlap'),
    ).toHaveLength(1);
  });
});

describe('Phase B (#6-①): cross-group mid-flow anchor guard in rails/x.ts', () => {
  it('ignores cross-form / cross-group mid-flow button as X-rail anchor for independent toolbar leading button', () => {
    // Reproduces /metric-monitoring/analysis-reports: filter form [Date, Select, Query, Reset]
    // above independent right-aligned table toolbar [Export, Refresh, Gear].
    const formControls: VisualAtom[] = [
      makeAtom('date-range', box(540, 139, 260, 32), {
        subKind: 'field',
        tag: 'input',
        formId: 'form#filter',
        controlGroupId: 'grp-12',
      }),
      makeAtom('status-sel', box(812, 139, 210, 32), {
        subKind: 'field',
        tag: 'div',
        formId: 'form#filter',
        controlGroupId: 'grp-12',
      }),
      makeAtom('btn-query', box(1033.8, 139, 63.79, 32), {
        subKind: 'button',
        formId: 'form#filter',
        controlGroupId: 'grp-12',
      }),
      makeAtom('btn-reset', box(1105.59, 139, 64, 32), {
        subKind: 'button',
        formId: 'form#filter',
        controlGroupId: 'grp-12',
      }),
    ];
    const toolbarControls: VisualAtom[] = [
      makeAtom('btn-export', box(1040.2, 196, 63.8, 32), {
        subKind: 'button',
        controlGroupId: 'grp-13',
      }),
      makeAtom('btn-refresh', box(1112, 196, 84, 32), {
        subKind: 'button',
        controlGroupId: 'grp-13',
      }),
      makeAtom('btn-gear', box(1204, 196, 32, 32), {
        subKind: 'button',
        controlTag: 'icon-button',
        controlGroupId: 'grp-13',
      }),
    ];

    const res = analyzeRailGrid([...formControls, ...toolbarControls], VP);
    const xDrifts = res.findings.filter(
      (f) => f.rule === 'x-rail-left-drift' || f.rule === 'x-rail-right-drift',
    );
    expect(xDrifts).toHaveLength(0);
  });

  it('preserves genuine X-rail drift within the same form, on primary runIndex=0 anchors, and on isomorphic button rows', () => {
    // Anti-FN 1: Same formId, row 2 field #2 drifts +4px right from row 1 field #2 (reproduces channel-orders-hourly)
    const sameFormDrift = analyzeRailGrid(
      [
        makeAtom('sf-r1-c0', box(40, 100, 200, 32), { subKind: 'field', formId: 'form#1', controlGroupId: 'grp-1' }),
        makeAtom('sf-r1-c1', box(256, 100, 200, 32), { subKind: 'field', formId: 'form#1', controlGroupId: 'grp-1' }),
        makeAtom('sf-r1-c2', box(472, 100, 200, 32), { subKind: 'field', formId: 'form#1', controlGroupId: 'grp-1' }),
        makeAtom('sf-r2-c0', box(40, 152, 200, 32), { subKind: 'field', formId: 'form#1', controlGroupId: 'grp-1' }),
        makeAtom('sf-r2-c1', box(260, 152, 200, 32), { subKind: 'field', formId: 'form#1', controlGroupId: 'grp-1' }),
      ],
      VP,
    );
    expect(
      sameFormDrift.findings.some(
        (f) =>
          (f.rule === 'x-rail-left-drift' || f.rule === 'x-rail-right-drift') &&
          f.subject.id === 'sf-r2-c1',
      ),
    ).toBe(true);

    // Anti-FN 2: Cross-group leading primary anchors (both runIndex=0) drifting +5px -> MUST flag
    const leadingDrift = analyzeRailGrid(
      [
        makeAtom('lead-a0', box(40, 100, 90, 32), { controlGroupId: 'grp-a' }),
        makeAtom('lead-a1', box(142, 100, 90, 32), { controlGroupId: 'grp-a' }),
        makeAtom('lead-b0', box(45, 160, 90, 32), { controlGroupId: 'grp-b' }),
        makeAtom('lead-b1', box(147, 160, 90, 32), { controlGroupId: 'grp-b' }),
      ],
      VP,
    );
    expect(
      leadingDrift.findings.some(
        (f) => f.rule === 'x-rail-left-drift' && f.subject.id === 'lead-b0',
      ),
    ).toBe(true);

    // Anti-FN 3: Isomorphic 2-button uniform-width rows across grp-a & grp-b with slot 1 drifted +4px -> MUST flag
    const isoDrift = analyzeRailGrid(
      [
        makeAtom('iso-a0', box(40, 100, 90, 32), { controlGroupId: 'grp-a' }),
        makeAtom('iso-a1', box(142, 100, 90, 32), { controlGroupId: 'grp-a' }),
        makeAtom('iso-b0', box(40, 160, 90, 32), { controlGroupId: 'grp-b' }),
        makeAtom('iso-b1', box(146, 160, 90, 32), { controlGroupId: 'grp-b' }),
      ],
      VP,
    );
    expect(
      isoDrift.findings.some(
        (f) => f.rule === 'x-rail-left-drift' && f.subject.id === 'iso-b1',
      ),
    ).toBe(true);
  });
});
