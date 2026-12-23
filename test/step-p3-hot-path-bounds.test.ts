import { describe, expect, it } from 'vitest';
import { makeBoxRect } from '../src/core/geometry.js';
import { evaluatePeerOpticalFindings } from '../src/core/optical/peers.js';
import { normalizePillOpticalOptions, type PillOpticalMeasurement } from '../src/core/optical/primitives.js';
import { compareVisualAtoms, retainCanonicalAtoms } from '../src/core/order.js';
import { analyzeSpacingAndGeometry } from '../src/core/rules/spacing/analyze.js';
import { SpacingEvalSession } from '../src/core/rules/spacing/context.js';
import { checkViewportMarginsAndFlush } from '../src/core/rules/spacing/viewport.js';
import type { VisualAtom } from '../src/core/types/atom.js';
import type { LayoutFinding } from '../src/core/types/l0/finding.js';

const VIEWPORT = { width: 1440, height: 900 };

function makeAtom(
  id: string,
  left: number,
  top: number,
  width: number,
  height: number,
  extra: Partial<VisualAtom> = {},
): VisualAtom {
  return {
    id,
    kind: 'control',
    subKind: 'button',
    tag: 'button',
    label: id,
    selector: `#${id}`,
    regionId: 'main',
    ancestorAtomIds: [],
    rect: makeBoxRect(left, top, left + width, top + height),
    ...extra,
  };
}

describe('Step P3: hot-path bounded scan and top-K selection proofs', () => {
  it('retainCanonicalAtoms top-K heap matches full stable sort bit-for-bit including ties', () => {
    let seed = 0x7f4a7c15;
    const rand = (n: number) => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return Math.floor((seed / 2 ** 32) * n);
    };

    const rawAtoms: VisualAtom[] = Array.from({ length: 4000 }, (_, i) => {
      // Deliberately inject tie buckets so stability by original index is verified.
      const idNum = rand(800);
      const x = rand(50) * 10;
      const y = rand(50) * 10;
      return makeAtom(`a-${String(idNum).padStart(3, '0')}`, x, y, 40, 24, {
        text: `orig-${i}`,
      });
    });

    for (const maxAtoms of [1, 17, 128, 1200]) {
      const actual = retainCanonicalAtoms(rawAtoms, maxAtoms);
      const expected = [...rawAtoms].sort(compareVisualAtoms).slice(0, maxAtoms);
      expect(actual.length).toBe(expected.length);
      // Reference equality proves exact ES2019 stable tie preservation!
      for (let i = 0; i < expected.length; i++) {
        expect(actual[i]).toBe(expected[i]);
      }
    }
  });

  it('preserves viewport-edge-flush symmetric partner and edge-tab exemptions without O(N^2) scans', () => {
    // Symmetric carousel arrows on left & right edges should be exempted; solo flush control should flag.
    const leftArrow = makeAtom('left-ctrl', 0, 240, 40, 48, { controlTag: 'icon-button' });
    const rightArrow = makeAtom('right-ctrl', 1400, 240, 40, 48, { controlTag: 'icon-button' });
    const soloFlush = makeAtom('solo-flush', 0, 400, 120, 40);
    const tab1 = makeAtom('tab-1', 1400, 120, 40, 36, { isSideFixedEdgeTab: true });
    const tab2 = makeAtom('tab-2', 1400, 180, 40, 36, { isSideFixedEdgeTab: true });

    const res = analyzeSpacingAndGeometry(
      [leftArrow, rightArrow, soloFlush, tab1, tab2],
      VIEWPORT,
    );
    const flushSubjects = res.findings
      .filter((f) => f.rule === 'viewport-edge-flush')
      .map((f) => f.subject.id);
    expect(flushSubjects).toEqual(['solo-flush']);
  });

  it('preserves optical peer row-group and field-column clustering with active-window retirement', () => {
    const opts = normalizePillOpticalOptions();
    const makeMeasurement = (
      id: string,
      left: number,
      top: number,
      width: number,
      height: number,
      subKind: 'button' | 'field',
      topGap: number,
      bottomGap: number,
      textLeftInset: number,
    ): PillOpticalMeasurement => {
      const pillRect = makeBoxRect(left, top, left + width, top + height);
      const inkRect = makeBoxRect(
        left + textLeftInset,
        top + topGap,
        left + textLeftInset + 40,
        top + height - bottomGap,
      );
      return {
        atom: makeAtom(id, left, top, width, height, { subKind, hasDistinctSurface: true }),
        metrics: {
          pillRect,
          inkRect,
          topGap,
          bottomGap,
          asymmetry: topGap - bottomGap,
          leftGap: textLeftInset,
          rightGap: width - textLeftInset - 40,
          horizontalAsymmetry: textLeftInset - (width - textLeftInset - 40),
          textLeftInset,
          hasDescender: false,
          contrastRatio: 7,
          unit: 'px',
        },
      };
    };

    const measurements: PillOpticalMeasurement[] = [
      // Row 1 buttons: b2 drifts by 3px topGap/asymmetry vs b1
      makeMeasurement('b1', 20, 20, 100, 32, 'button', 8, 8, 12),
      makeMeasurement('b2', 140, 20, 100, 32, 'button', 11, 5, 12),
      // Row 2 buttons (far below Row 1 so Row 1 retires): balanced
      makeMeasurement('b3', 20, 120, 100, 32, 'button', 8, 8, 12),
      makeMeasurement('b4', 140, 120, 100, 32, 'button', 8, 8, 12),
      // Column 1 fields (left=40): f3 has inset drift
      makeMeasurement('f1', 40, 200, 200, 36, 'field', 8, 8, 12),
      makeMeasurement('f2', 40, 260, 200, 36, 'field', 8, 8, 12),
      makeMeasurement('f3', 40, 320, 200, 36, 'field', 8, 8, 18),
      // Column 2 fields (left=400, retires Column 1): aligned
      makeMeasurement('f4', 400, 200, 200, 36, 'field', 8, 8, 12),
      makeMeasurement('f5', 400, 260, 200, 36, 'field', 8, 8, 12),
    ];

    const findings: LayoutFinding[] = [];
    evaluatePeerOpticalFindings(measurements, new Set(), 'px', opts, findings);
    expect(findings.map((f) => [f.rule, f.subject.id])).toEqual([
      ['pill-group-text-padding-drift', 'b2'],
      ['field-group-text-inset-drift', 'f3'],
    ]);
  });

  it('Blocker 3: preserves exact float boundary parity in blocks, viewport, and optical/peers', () => {
    // 3a. blocks.ts: buttons [-39.99, 0.01] & [16.01, 56.01] at y=100..132 above card x=-60..240 top=132
    // (actual horizontal gap = 16.0 <= 16, even though 0.01 + 16 = 16.009999999999998 < 16.01).
    const tab1 = makeAtom('tab-a', -39.99, 100, 40, 32);
    const tab2 = makeAtom('tab-b', 16.01, 100, 40, 32);
    const card = makeAtom('panel', -60, 132, 300, 200, {
      kind: 'card',
      subKind: 'card',
      tag: 'div',
    });
    const blockRes = analyzeSpacingAndGeometry([tab1, tab2, card], VIEWPORT);
    expect(blockRes.findings.filter((f) => f.rule === 'block-gap-collapsed')).toEqual([]);

    // 3b. viewport.ts: width 1440, two 40x32 edge buttons at top=120.05 & 128.05
    // (|128.05 - 120.05| = 8.000000000000014 > 8 -> NOT symmetric partners -> BOTH sides must report!).
    const leftBtn = makeAtom('edge-l', 0, 120.05, 40, 32);
    const rightBtn = makeAtom('edge-r', 1400, 128.05, 40, 32);
    const vpRes = analyzeSpacingAndGeometry([leftBtn, rightBtn], VIEWPORT);
    const flushIds = vpRes.findings
      .filter((f) => f.rule === 'viewport-edge-flush')
      .map((f) => f.subject.id)
      .sort();
    expect(flushIds).toEqual(['edge-l', 'edge-r']);

    // 3c. optical/peers.ts: same-region two fields left=0.02 & 2.02, top=40/100, h=36, inset=12/18
    // (2.02 - 2 = 0.020000000000000018 > 0.02, yet |0.02 - 2.02| = 2.0 <= 2 -> must preserve +6 finding!).
    const opts = normalizePillOpticalOptions();
    const makeField = (id: string, left: number, top: number, inset: number): PillOpticalMeasurement => {
      const pillRect = makeBoxRect(left, top, left + 200, top + 36);
      const inkRect = makeBoxRect(left + inset, top + 8, left + inset + 40, top + 28);
      return {
        atom: makeAtom(id, left, top, 200, 36, { subKind: 'field', hasDistinctSurface: true }),
        metrics: {
          pillRect,
          inkRect,
          topGap: 8,
          bottomGap: 8,
          asymmetry: 0,
          leftGap: inset,
          rightGap: 200 - inset - 40,
          horizontalAsymmetry: inset - (200 - inset - 40),
          textLeftInset: inset,
          hasDescender: false,
          contrastRatio: 7,
          unit: 'px',
        },
      };
    };
    const peerFindings: LayoutFinding[] = [];
    evaluatePeerOpticalFindings(
      [makeField('f-left', 0.02, 40, 12), makeField('f-right', 2.02, 100, 18)],
      new Set(),
      'px',
      opts,
      peerFindings,
    );
    expect(peerFindings).toHaveLength(1);
    expect(peerFindings[0]).toMatchObject({
      rule: 'field-group-text-inset-drift',
      deltaPx: 6,
    });
  });

  it('Blocker 5: keeps 5,000 side-tabs, 5,000 edge-buttons, and 1,024 compoundExemptIds sub-quadratic', () => {
    const instrument = (atoms: readonly VisualAtom[]) => {
      let reads = 0;
      const wrapped = atoms.map((a) => {
        const raw = a.rect;
        const copy: Record<string, unknown> = { ...a };
        delete copy.rect;
        Object.defineProperty(copy, 'rect', {
          enumerable: true,
          configurable: true,
          get() {
            reads++;
            return raw;
          },
        });
        return copy as unknown as VisualAtom;
      });
      return {
        wrapped,
        getReads: () => reads,
        resetReads: () => {
          reads = 0;
        },
      };
    };

    const timingBudgetMs = process.env.CI ? 250 : 80;

    // 5a. 5,000 overlapping side-tabs on right edge at identical top (previously 100M rect reads in viewport.ts).
    const sideTabs = Array.from({ length: 5000 }, (_, i) =>
      makeAtom(`st-${i}`, 1400, 200, 40, 36, { isSideFixedEdgeTab: true }),
    );
    const { wrapped: wrappedTabs, getReads: getTabReads, resetReads: resetTabReads } =
      instrument(sideTabs);
    const tabSession = new SpacingEvalSession(wrappedTabs, VIEWPORT, { maxAtoms: 5000 });
    resetTabReads();
    const tTabs0 = performance.now();
    checkViewportMarginsAndFlush(tabSession);
    const dtTabs = performance.now() - tTabs0;
    expect(getTabReads()).toBeLessThan(100_000);
    expect(dtTabs).toBeLessThan(timingBudgetMs);

    // 5b. 2,500 left + 2,500 right edge buttons at identical top with mismatched height (previously 37.7M rect reads).
    const edgeBtns = [
      ...Array.from({ length: 2500 }, (_, i) => makeAtom(`el-${i}`, 0, 200, 40, 30)),
      ...Array.from({ length: 2500 }, (_, i) => makeAtom(`er-${i}`, 1400, 200, 40, 60)),
    ];
    const { wrapped: wrappedBtns, getReads: getBtnReads, resetReads: resetBtnReads } =
      instrument(edgeBtns);
    const btnSession = new SpacingEvalSession(wrappedBtns, VIEWPORT, { maxAtoms: 5000 });
    resetBtnReads();
    const tBtns0 = performance.now();
    checkViewportMarginsAndFlush(btnSession);
    const dtBtns = performance.now() - tBtns0;
    expect(getBtnReads()).toBeLessThan(100_000);
    expect(dtBtns).toBeLessThan(timingBudgetMs);

    // 5c. 1,024 compoundExemptIds across overlapping controls stays fast and preserves exact exemption.
    const exemptIds = Array.from({ length: 1024 }, (_, i) => `c-${i}`);
    const exemptControls = Array.from({ length: 200 }, (_, i) =>
      makeAtom(`c-${i}`, 100, 100, 60, 30, { compoundExemptIds: exemptIds }),
    );
    const tComp0 = performance.now();
    const compRes = analyzeSpacingAndGeometry(exemptControls, VIEWPORT, { maxAtoms: 1200 });
    const dtComp = performance.now() - tComp0;
    expect(compRes.findings.filter((f) => f.rule === 'element-overlap')).toEqual([]);
    expect(dtComp).toBeLessThan(timingBudgetMs);

    // Edge Case 4b: 512 controls each carrying a DISTINCT CLONED 1,024-element compoundExemptIds
    // array must stay strictly bounded (never 524,288 Set insertions), emit 0 false overlaps, and
    // record honest visitBudget truncation when the compound-exempt construction budget fires.
    let totalExemptReads = 0;
    const clonedTrackedControls = Array.from({ length: 512 }, (_, i) => {
      const rawArr = Array.from({ length: 1024 }, (__, j) => `cl-${j}`);
      const tracked = new Proxy(rawArr, {
        get(target, prop, receiver) {
          if (typeof prop === 'string' && /^\d+$/.test(prop)) totalExemptReads++;
          return Reflect.get(target, prop, receiver);
        },
      });
      return makeAtom(`cl-${i}`, 100, 100, 60, 30, { compoundExemptIds: tracked });
    });
    const clonedRes = analyzeSpacingAndGeometry(clonedTrackedControls, VIEWPORT, { maxAtoms: 1200 });
    expect(clonedRes.findings.filter((f) => f.rule === 'element-overlap')).toEqual([]);
    expect(totalExemptReads).toBeLessThanOrEqual(65_536);
    expect(clonedRes.truncation?.candidates?.visitBudget?.reasons?.['max-entries']).toBeGreaterThan(0);

    // Measure unwrapped wall-clock timing separately from Proxy instrumentation overhead.
    const clonedPlainControls = Array.from({ length: 512 }, (_, i) =>
      makeAtom(`cl-${i}`, 100, 100, 60, 30, {
        compoundExemptIds: Array.from({ length: 1024 }, (__, j) => `cl-${j}`),
      }),
    );
    const tCloned0 = performance.now();
    const clonedPlainRes = analyzeSpacingAndGeometry(clonedPlainControls, VIEWPORT, { maxAtoms: 1200 });
    const dtCloned = performance.now() - tCloned0;
    expect(clonedPlainRes.findings.filter((f) => f.rule === 'element-overlap')).toEqual([]);
    expect(dtCloned).toBeLessThan(timingBudgetMs);
  });
});
