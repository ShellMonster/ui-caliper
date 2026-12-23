import { describe, expect, it } from 'vitest';
import { makeBoxRect } from '../src/core/geometry.js';
import { evaluatePeerOpticalFindings } from '../src/core/optical/peers.js';
import { normalizePillOpticalOptions, type PillOpticalMeasurement } from '../src/core/optical/primitives.js';
import { compareVisualAtoms, retainCanonicalAtoms } from '../src/core/order.js';
import { analyzeSpacingAndGeometry } from '../src/core/rules/spacing/analyze.js';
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
});
