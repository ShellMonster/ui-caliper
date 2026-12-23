import { describe, expect, it } from 'vitest';
import { createPixelImage, type PixelImage } from '../../../src/core/png-codec.js';
import {
  evaluateEmptyChartCanvas,
  evaluateGluedDoubleVButtons,
  evaluateSiblingTextOccluded,
  evaluateStickyColumnMidClip,
  evaluateTokenMidBreak,
  hasDoubleVNotch,
  hasFlattenedSeam,
  runCoverage,
  shouldExcludeFromSegmentedTrack,
  type GluedButtonItem,
} from '../../../src/core/rules/coverage/run.js';
import type { Witness } from '../../../src/core/types/paint.js';
import {
  deepFreeze,
  makeBoxRect,
  makeFrozenBreakFixture,
  makeFrozenCoverFixture,
  makeFrozenPageContext,
  makeFrozenPaintRef,
  makeFrozenPinFixture,
  makeFrozenPlotFixture,
} from '../../support/step-b-fixtures.js';

function setRectColor(
  img: PixelImage,
  x0: number,
  y0: number,
  w: number,
  h: number,
  rgba: readonly [number, number, number, number],
): void {
  const [r, g, b, a] = rgba;
  for (let y = y0; y < Math.min(img.height, y0 + h); y++) {
    for (let x = x0; x < Math.min(img.width, x0 + w); x++) {
      const idx = (y * img.width + x) * 4;
      img.data[idx] = r;
      img.data[idx + 1] = g;
      img.data[idx + 2] = b;
      img.data[idx + 3] = a;
    }
  }
}

function makeButton(
  selector: string,
  left: number,
  width: number,
  radii: { tl: number; tr: number; br: number; bl: number },
  overrides: Partial<GluedButtonItem> = {},
): GluedButtonItem {
  return {
    scope: 'doc:0',
    selector,
    parentSelector: '.action-row',
    rect: makeBoxRect(left, 300, width, 32),
    radii,
    hasDistinctSurface: true,
    hasFourVisibleBorders: true,
    ...overrides,
  };
}

describe('Track B1 — Core Coverage Rules (0.8.3 Priority Slice)', () => {
  describe('sibling-text-occluded', () => {
    it('flags frozen cover fixture with opaque sibling front and >=3 dispersed hits', () => {
      const { witness } = makeFrozenCoverFixture();
      const out = evaluateSiblingTextOccluded([witness]);
      expect(out.candidates).toHaveLength(1);
      expect(out.candidates[0].rule).toBe('sibling-text-occluded');
      expect(out.candidates[0].severity).toBe('error');
      expect(out.candidates[0].deltaValue).toBe(16);
      expect(out.candidates[0].spacingMetrics?.kind).toBe('overlap');
      expect(out.verdicts).toHaveLength(1);
      expect(out.verdicts[0].state).toBe('failed');
    });

    it('passes when fewer than 3 dispersed rays hit the front or coverage < 90%', () => {
      const { witness } = makeFrozenCoverFixture();
      const partialHit = { ...witness, sameFront: 2 };
      const out1 = evaluateSiblingTextOccluded([partialHit]);
      expect(out1.candidates).toHaveLength(0);
      expect(out1.verdicts[0].state).toBe('passed');

      const partialOverlap = {
        ...witness,
        front: makeFrozenPaintRef('W-cover-img', makeBoxRect(20, 20, 20, 190), {
          container: 'card-1',
        }),
      };
      const out2 = evaluateSiblingTextOccluded([partialOverlap]);
      expect(out2.candidates).toHaveLength(0);
      expect(out2.verdicts[0].state).toBe('passed');
    });

    it('marks cross-container witness unverified instead of flagging', () => {
      const { witness } = makeFrozenCoverFixture();
      const diffContainer = {
        ...witness,
        front: { ...witness.front, container: 'card-2' },
      };
      const out = evaluateSiblingTextOccluded([diffContainer]);
      expect(out.candidates).toHaveLength(0);
      expect(out.verdicts[0].state).toBe('unverified');
      expect(out.skips).toHaveLength(1);
    });
  });

  describe('empty-chart-canvas', () => {
    it('flags strictly >99% uniform chart plot with 0 credible data ink', () => {
      const { witness } = makeFrozenPlotFixture();
      const img = createPixelImage(720, 460, [255, 255, 255, 255]);
      const out = evaluateEmptyChartCanvas([witness], img, 1);
      expect(out.candidates).toHaveLength(1);
      expect(out.candidates[0].rule).toBe('empty-chart-canvas');
      expect(out.candidates[0].axis).toBe('optical');
      expect(out.candidates[0].deltaKind).toBe('ratio');
      expect(out.candidates[0].deltaValue).toBeGreaterThan(0);
      expect(out.verdicts[0].state).toBe('failed');
    });

    it('honors single-dot counterexample (one 3x3 data marker on blank canvas)', () => {
      const { witness } = makeFrozenPlotFixture();
      const img = createPixelImage(720, 460, [255, 255, 255, 255]);
      // Draw a single 3x3 blue data point inside plot (90..650, 190..380)
      setRectColor(img, 300, 260, 3, 3, [22, 119, 255, 255]);
      const out = evaluateEmptyChartCanvas([witness], img, 1);
      expect(out.candidates).toHaveLength(0);
      expect(out.verdicts[0].state).toBe('passed');
      expect(out.verdicts[0].reason).toBe('data-ink-detected');
    });

    it('honors 1px line counterexample (1px x 12px streak)', () => {
      const { witness } = makeFrozenPlotFixture();
      const img = createPixelImage(720, 460, [255, 255, 255, 255]);
      setRectColor(img, 200, 250, 12, 1, [24, 144, 255, 255]);
      const out = evaluateEmptyChartCanvas([witness], img, 1);
      expect(out.candidates).toHaveLength(0);
      expect(out.verdicts[0].state).toBe('passed');
    });

    it('does NOT flag exact 99.00% uniform plot (strict > 0.99 boundary)', () => {
      const plotRect = makeBoxRect(10, 10, 200, 100); // 20,000 pixels
      const witness: Extract<Witness, { readonly kind: 'plot' }> = {
        kind: 'plot',
        frameId: 'frame:0',
        subject: makeFrozenPaintRef('W-plot-99', plotRect),
        plot: plotRect,
        ticks: 4,
        legend: true,
        axis: 'dom',
        empty: 'no',
        exclude: [],
      };
      const img = createPixelImage(240, 140, [255, 255, 255, 255]);
      // Scatter exactly 200 isolated 1px non-uniform speckles (200 / 20000 = 1.00% => exactly 99.00% uniform)
      let placed = 0;
      for (let y = 12; y < 108 && placed < 200; y += 4) {
        for (let x = 12; x < 208 && placed < 200; x += 6) {
          // Slightly outside CHANNEL_TOLERANCE (14) but below DATA_INK_COLOR_DIST (26) so only uniformity triggers
          setRectColor(img, x, y, 1, 1, [235, 235, 235, 255]);
          placed++;
        }
      }
      expect(placed).toBe(200);
      const out = evaluateEmptyChartCanvas([witness], img, 1);
      expect(out.candidates).toHaveLength(0);
      expect(out.verdicts[0].state).toBe('passed');
    });

    it('passes explicit empty-state charts and marks missing screenshot unverified', () => {
      const { witness } = makeFrozenPlotFixture();
      const emptyState = { ...witness, empty: 'yes' as const };
      const img = createPixelImage(720, 460, [255, 255, 255, 255]);
      expect(evaluateEmptyChartCanvas([emptyState], img, 1).candidates).toHaveLength(0);

      const noImg = evaluateEmptyChartCanvas([witness], undefined, 1);
      expect(noImg.candidates).toHaveLength(0);
      expect(noImg.verdicts[0].state).toBe('unverified');
      expect(noImg.skips[0].reason).toBe('no-screenshot');
    });
  });

  describe('token-mid-break', () => {
    it('flags frozen ISO date break fixture across two lines', () => {
      const { witness } = makeFrozenBreakFixture();
      const out = evaluateTokenMidBreak([witness]);
      expect(out.candidates).toHaveLength(1);
      expect(out.candidates[0].rule).toBe('token-mid-break');
      expect(out.candidates[0].deltaKind).toBe('line-count');
      expect(out.candidates[0].deltaValue).toBe(1);
      expect(out.verdicts[0].state).toBe('failed');
    });

    it('rejects same-line bidi multi-rect fragments', () => {
      const { witness } = makeFrozenBreakFixture();
      const sameLine = {
        ...witness,
        lines: [makeBoxRect(240, 204, 40, 16), makeBoxRect(280, 204, 24, 16)],
      };
      const out = evaluateTokenMidBreak([sameLine]);
      expect(out.candidates).toHaveLength(0);
      expect(out.verdicts[0].state).toBe('passed');
      expect(out.verdicts[0].reason).toBe('same-line-multi-rect');
    });
  });

  describe('sticky-column-mid-clip', () => {
    it('flags right-sticky column slicing interior header text at scroll=0', () => {
      const { witness } = makeFrozenPinFixture();
      const out = evaluateStickyColumnMidClip([witness]);
      expect(out.candidates).toHaveLength(1);
      expect(out.candidates[0].rule).toBe('sticky-column-mid-clip');
      expect(out.candidates[0].deltaValue).toBe(28);
      expect(out.verdicts[0].state).toBe('failed');
    });

    it('skips when table is already scrolled past initial origin', () => {
      const { witness } = makeFrozenPinFixture();
      const scrolled = { ...witness, scroll: 32 };
      const out = evaluateStickyColumnMidClip([scrolled]);
      expect(out.candidates).toHaveLength(0);
      expect(out.verdicts[0].state).toBe('unverified');
      expect(out.skips[0].reason).toBe('scrolled-past-initial-origin');
    });
  });

  describe('glued double-V rounded buttons', () => {
    const r6 = { tl: 6, tr: 6, br: 6, bl: 6 };

    it('flags double-V rounded buttons at 0px, -1px dead zone, and 3.4px JSX collapsed space', () => {
      for (const gap of [-1, 0, 1.5, 3.4]) {
        const left = makeButton('#cancel', 100, 64, r6);
        const right = makeButton('#save', 164 + gap, 88, r6);
        const out = evaluateGluedDoubleVButtons([left, right]);
        expect(out.candidates, `gap=${gap} should flag`).toHaveLength(1);
        expect(out.candidates[0].rule).toBe('element-crowded');
        expect(out.candidates[0].deltaValue).toBe(gap);
        expect(out.candidates[0].spacingMetrics?.expectedPx).toBe(4);
      }
    });

    it('passes rounded buttons with >= 4px gap', () => {
      const left = makeButton('#cancel', 100, 64, r6);
      const right = makeButton('#save', 168, 88, r6);
      expect(evaluateGluedDoubleVButtons([left, right]).candidates).toHaveLength(0);
    });

    it('exempts intentional ButtonGroup / Space.Compact flattened seams (6 0 0 6 + 0 6 6 0)', () => {
      const left = makeButton('#grp-a', 100, 64, { tl: 6, tr: 0, br: 0, bl: 6 });
      const right = makeButton('#grp-b', 163, 64, { tl: 0, tr: 6, br: 6, bl: 0 });
      expect(hasFlattenedSeam(left.radii, right.radii)).toBe(true);
      expect(hasDoubleVNotch(left.radii, right.radii)).toBe(false);
      const out = evaluateGluedDoubleVButtons([left, right]);
      expect(out.candidates).toHaveLength(0);
      expect(out.verdicts[0].reason).toBe('intentional-flattened-button-group');
    });

    it('exempts split buttons, tablists, compact pagination, ghost toolbars, and Carbon full-bleed slabs', () => {
      const splitOut = evaluateGluedDoubleVButtons([
        makeButton('#save', 100, 80, r6),
        makeButton('#caret', 180, 28, r6, { isSplitDropdownToggle: true }),
      ]);
      expect(splitOut.candidates).toHaveLength(0);

      const tabOut = evaluateGluedDoubleVButtons([
        makeButton('#tab1', 100, 80, r6, { inTabOrRadioGroup: true }),
        makeButton('#tab2', 180, 80, r6, { inTabOrRadioGroup: true }),
      ]);
      expect(tabOut.candidates).toHaveLength(0);

      const ghostOut = evaluateGluedDoubleVButtons([
        makeButton('#g1', 100, 32, r6, { hasDistinctSurface: false }),
        makeButton('#g2', 132, 32, r6, { hasDistinctSurface: false }),
      ]);
      expect(ghostOut.candidates).toHaveLength(0);

      const pages = [1, 2, 3, 4].map((n) =>
        makeButton(`#p${n}`, 100 + (n - 1) * 32, 32, r6, { isPaginationItem: true }),
      );
      expect(evaluateGluedDoubleVButtons(pages).candidates).toHaveLength(0);

      const carbonOut = evaluateGluedDoubleVButtons([
        makeButton('#c-cancel', 0, 260, { tl: 0, tr: 0, br: 0, bl: 0 }, { rect: makeBoxRect(0, 300, 260, 48), containerWidth: 520 }),
        makeButton('#c-ok', 260, 260, { tl: 0, tr: 0, br: 0, bl: 0 }, { rect: makeBoxRect(260, 300, 260, 48), containerWidth: 520 }),
      ]);
      expect(carbonOut.candidates).toHaveLength(0);
    });

    it('rejects 2-button double-V styled wrappers from isSegmentedTrack', () => {
      const left = makeButton('#cancel', 100, 64, r6);
      const right = makeButton('#save', 164, 88, r6);
      expect(shouldExcludeFromSegmentedTrack([left, right])).toBe(true);
      expect(
        shouldExcludeFromSegmentedTrack([
          { ...left, inTabOrRadioGroup: true },
          { ...right, inTabOrRadioGroup: true },
        ]),
      ).toBe(false);
    });
  });

  describe('runCoverage determinism and immutability', () => {
    it('orchestrates all 5 rules deterministically regardless of witness input order', () => {
      const cover = makeFrozenCoverFixture().witness;
      const plot = makeFrozenPlotFixture().witness;
      const brk = makeFrozenBreakFixture().witness;
      const pin = makeFrozenPinFixture().witness;
      const img = createPixelImage(720, 460, [255, 255, 255, 255]);
      const r6 = { tl: 6, tr: 6, br: 6, bl: 6 };
      const buttons = deepFreeze([
        makeButton('#cancel', 100, 64, r6),
        makeButton('#save', 164, 88, r6),
      ]);

      const ctxFwd = makeFrozenPageContext({
        witnesses: { state: 'measured', data: [cover, plot, brk, pin], truncated: false },
      });
      const ctxRev = makeFrozenPageContext({
        witnesses: { state: 'measured', data: [pin, brk, plot, cover], truncated: false },
      });

      const resFwd = runCoverage(ctxFwd, { pixels: img, buttonCorners: buttons });
      const resRev = runCoverage(ctxRev, { pixels: img, buttonCorners: [...buttons].reverse() });

      expect(resFwd.candidates.map((c) => c.rule)).toEqual([
        'element-crowded',
        'empty-chart-canvas',
        'sibling-text-occluded',
        'sticky-column-mid-clip',
        'token-mid-break',
      ]);
      expect(resRev.candidates.map((c) => c.rule)).toEqual(resFwd.candidates.map((c) => c.rule));
      expect(resRev.candidates.map((c) => c.deltaValue)).toEqual(
        resFwd.candidates.map((c) => c.deltaValue),
      );
    });
  });
});
