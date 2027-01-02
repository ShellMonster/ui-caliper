import { describe, expect, it } from 'vitest';
import {
  aggregateCases,
  applyInvariantTransform,
  createAndroidEvaluationDriver,
  evaluateCaseResult,
  SCENARIO_CATALOG,
} from '../../../evaluation/index.js';
import type { BoxRect, LayoutFinding, VisualAtom } from '../../../src/index.js';

function makeRect(x: number, y: number, w: number, h: number): BoxRect {
  return {
    left: x,
    top: y,
    right: x + w,
    bottom: y + h,
    width: w,
    height: h,
    midX: x + w / 2,
    midY: y + h / 2,
  };
}

function makeAtom(id: string, rect: BoxRect, kind: VisualAtom['kind'] = 'control'): VisualAtom {
  return {
    id: `A-${id}`,
    kind,
    subKind: kind === 'card' ? 'card' : 'button',
    tag: kind === 'card' ? 'section' : 'button',
    label: id,
    selector: `[data-testid="${id}"]`,
    testId: id,
    regionId: 'test',
    ancestorAtomIds: [],
    rect,
  };
}

describe('Counterexample / falsification tests — wrong object, direction, missed, uncaptured, and geometry', () => {
  const overlapSpec = SCENARIO_CATALOG.find((s) => s.scenarioId === 'collision-element-overlap')!;
  const overflowSpec = SCENARIO_CATALOG.find((s) => s.scenarioId === 'collision-content-overflow')!;

  it('rejects a finding with the right rule, right deltaPx, and right count (1 === 1) when it points to the wrong subject object', () => {
    const { fault } = overlapSpec.buildPair('web', 42);
    const expected = fault.expectedFaults[0]!;
    const atoms = fault.elements.map((e) =>
      makeAtom(e.id, makeRect(e.rect.x, e.rect.y, e.rect.width, e.rect.height), e.role === 'card' ? 'card' : 'control'),
    );
    const wrongSubject = makeAtom('btn_unrelated_decoy', makeRect(10, 10, 80, 40));
    const anchorAtom = atoms.find((a) => a.testId === expected.anchorId)!;

    const wrongObjectFinding: LayoutFinding = {
      id: 'F-wrong-obj',
      rule: expected.rule,
      axis: 'spacing',
      severity: 'error',
      subject: wrongSubject,
      anchor: anchorAtom,
      deltaPx: expected.expectedDeltaPx,
      crossRegion: false,
      message: 'Wrong object overlap',
    };

    const evaluated = evaluateCaseResult(fault, {
      status: 'ok',
      platform: 'web',
      unit: 'px',
      scaleFactor: 1,
      atoms,
      findings: [wrongObjectFinding],
      durationMs: 1,
    });
    const metrics = aggregateCases([evaluated]);

    expect(evaluated.faultDetails).toHaveLength(1);
    expect(evaluated.faultDetails[0]!.status).toBe('wrong-object');
    expect(metrics.truePositives).toBe(0);
    expect(metrics.falseNegatives).toBe(1);
    expect(metrics.falsePositives).toBe(1);
    expect(metrics.localizationErrors).toBe(1);
    expect(metrics.objectLocalizationRate).toBe(0);
    expect(metrics.endToEndRecall).toBe(0);
    expect(metrics.precision).toBe(0);
  });

  it('rejects a finding with the right rule and right object when the direction is wrong', () => {
    const { fault } = overflowSpec.buildPair('web', 42);
    const expected = fault.expectedFaults[0]!;
    const atoms = fault.elements.map((e) =>
      makeAtom(e.id, makeRect(e.rect.x, e.rect.y, e.rect.width, e.rect.height), e.role === 'card' ? 'card' : 'control'),
    );
    const subjectAtom = atoms.find((a) => a.testId === expected.subjectId)!;
    const anchorAtom = atoms.find((a) => a.testId === expected.anchorId)!;

    const wrongDirectionFinding: LayoutFinding = {
      id: 'F-wrong-dir',
      rule: expected.rule,
      axis: 'spacing',
      severity: 'error',
      subject: subjectAtom,
      anchor: anchorAtom,
      deltaPx: expected.expectedDeltaPx,
      crossRegion: false,
      message: 'Wrong direction overflow',
      spacingMetrics: {
        kind: 'overflow',
        direction: 'left',
        measuredPx: expected.expectedDeltaPx,
      },
    };

    const evaluated = evaluateCaseResult(fault, {
      status: 'ok',
      platform: 'web',
      unit: 'px',
      scaleFactor: 1,
      atoms,
      findings: [wrongDirectionFinding],
      durationMs: 1,
    });
    const metrics = aggregateCases([evaluated]);

    expect(evaluated.faultDetails).toHaveLength(1);
    expect(evaluated.faultDetails[0]!.status).toBe('wrong-direction');
    expect(metrics.truePositives).toBe(0);
    expect(metrics.falseNegatives).toBe(1);
    expect(metrics.falsePositives).toBe(1);
    expect(metrics.directionErrors).toBe(1);
    expect(metrics.endToEndRecall).toBe(0);
  });

  it('fails recall when a faulted scene produces zero findings (missed detection)', () => {
    const { fault } = overlapSpec.buildPair('android', 42);
    const atoms = fault.elements.map((e) =>
      makeAtom(e.id, makeRect(e.rect.x, e.rect.y, e.rect.width, e.rect.height), e.role === 'card' ? 'card' : 'control'),
    );

    const evaluated = evaluateCaseResult(fault, {
      status: 'ok',
      platform: 'android',
      unit: 'dp',
      scaleFactor: 3,
      atoms,
      findings: [],
      durationMs: 1,
    });
    const metrics = aggregateCases([evaluated]);

    expect(evaluated.faultDetails).toHaveLength(1);
    expect(evaluated.faultDetails[0]!.status).toBe('missed');
    expect(metrics.truePositives).toBe(0);
    expect(metrics.falseNegatives).toBe(1);
    expect(metrics.endToEndRecall).toBe(0);
  });

  it('keeps uncaptured and unknown/skipped labeled positives in the end-to-end recall denominator', () => {
    const { fault: faultA } = overlapSpec.buildPair('ios', 42);
    const { fault: faultB } = overflowSpec.buildPair('ios', 42);

    const partialAtoms = faultA.elements
      .filter((e) => e.id !== 'btn_ov_right')
      .map((e) => makeAtom(e.id, makeRect(e.rect.x, e.rect.y, e.rect.width, e.rect.height)));

    const uncapturedCase = evaluateCaseResult(faultA, {
      status: 'ok',
      platform: 'ios',
      unit: 'pt',
      scaleFactor: 3,
      atoms: partialAtoms,
      findings: [],
      durationMs: 1,
    });

    const unknownCase = evaluateCaseResult(faultB, {
      status: 'unknown',
      platform: 'ios',
      unit: 'pt',
      scaleFactor: 3,
      atoms: [],
      findings: [],
      durationMs: 1,
      reason: 'Simulated capture timeout',
    });

    const mirrored = applyInvariantTransform(faultB, 'mirror-x');
    const fullAtoms = mirrored.elements.map((e) =>
      makeAtom(e.id, makeRect(e.rect.x, e.rect.y, e.rect.width, e.rect.height), e.role === 'card' ? 'card' : 'control'),
    );
    const matchedExpected = mirrored.expectedFaults[0]!;
    const matchedCase = evaluateCaseResult(mirrored, {
      status: 'ok',
      platform: 'ios',
      unit: 'pt',
      scaleFactor: 3,
      atoms: fullAtoms,
      findings: [
        {
          id: 'F-ok',
          rule: matchedExpected.rule,
          axis: 'spacing',
          severity: 'error',
          subject: fullAtoms.find((a) => a.testId === matchedExpected.subjectId)!,
          anchor: fullAtoms.find((a) => a.testId === matchedExpected.anchorId)!,
          deltaPx: matchedExpected.expectedDeltaPx,
          crossRegion: false,
          message: 'Detected overflow',
          spacingMetrics: { kind: 'overflow', direction: 'left', measuredPx: matchedExpected.expectedDeltaPx },
        },
      ],
      durationMs: 1,
    });

    const metrics = aggregateCases([uncapturedCase, unknownCase, matchedCase]);

    expect(uncapturedCase.faultDetails[0]!.status).toBe('uncaptured');
    expect(unknownCase.faultDetails[0]!.status).toBe('undecidable');
    expect(matchedCase.faultDetails[0]!.status).toBe('matched');

    expect(metrics.totalLabeledPositives).toBe(3);
    expect(metrics.capturedLabeledPositives).toBe(1);
    expect(metrics.truePositives).toBe(1);
    expect(metrics.uncapturedPositives).toBe(1);
    expect(metrics.undecidablePositives).toBe(1);
    expect(metrics.capturedRecall).toBe(1);
    expect(metrics.endToEndRecall).toBeCloseTo(1 / 3, 4);
  });

  it('rejects wrong axis, reversed sign, non-finite delta, and out-of-tolerance magnitude across all 11 scenarios', async () => {
    const androidDriver = createAndroidEvaluationDriver();
    const androidSpecs = SCENARIO_CATALOG.filter((s) => s.applicablePlatforms.includes('android'));
    expect(androidSpecs.length).toBeGreaterThanOrEqual(11);

    for (const spec of androidSpecs) {
      const { fault } = spec.buildPair('android', 101);
      const exec = await androidDriver.execute(fault);
      expect(exec.status).toBe('ok');
      expect(exec.findings.length).toBeGreaterThanOrEqual(1);
      const baseFinding = exec.findings[0]!;

      const baseline = evaluateCaseResult(fault, exec);
      expect(baseline.faultDetails[0]!.status).toBe('matched');

      const wrongAxis = baseFinding.axis === 'x' ? 'y' : 'x';
      const axisFlipped = evaluateCaseResult(fault, {
        ...exec,
        findings: [{ ...baseFinding, axis: wrongAxis }],
      });
      expect(axisFlipped.faultDetails[0]!.status, `${spec.scenarioId} wrong axis`).toBe(
        'wrong-direction',
      );
      expect(aggregateCases([axisFlipped]).truePositives).toBe(0);
      expect(aggregateCases([axisFlipped]).falsePositives).toBe(1);

      const reversedDelta = baseFinding.deltaPx === 0 ? -4 : -baseFinding.deltaPx;
      const signFlipped = evaluateCaseResult(fault, {
        ...exec,
        findings: [{ ...baseFinding, deltaPx: reversedDelta }],
      });
      expect(signFlipped.faultDetails[0]!.status, `${spec.scenarioId} sign flip`).toBe(
        'wrong-direction',
      );
      expect(aggregateCases([signFlipped]).truePositives).toBe(0);

      for (const badDelta of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
        const nonFinite = evaluateCaseResult(fault, {
          ...exec,
          findings: [{ ...baseFinding, deltaPx: badDelta }],
        });
        const detail = nonFinite.faultDetails[0];
        expect(detail, `${spec.scenarioId} non-finite ${badDelta}`).toBeDefined();
        expect(detail!.status, `${spec.scenarioId} non-finite ${badDelta}`).not.toBe('matched');
        expect(aggregateCases([nonFinite]).truePositives).toBe(0);
      }

      const hugeDelta =
        baseFinding.deltaPx < 0 ? baseFinding.deltaPx - 50 : baseFinding.deltaPx + 50;
      const wrongMag = evaluateCaseResult(fault, {
        ...exec,
        findings: [{ ...baseFinding, deltaPx: hugeDelta }],
      });
      expect(wrongMag.faultDetails[0]!.status, `${spec.scenarioId} wrong magnitude`).toBe(
        'wrong-delta',
      );
      expect(aggregateCases([wrongMag]).deltaErrors).toBe(1);
      expect(aggregateCases([wrongMag]).truePositives).toBe(0);
    }

    // Explicit regression: Android seed101 x-rail-left-drift +6 mutated to axis:y deltaPx:-999
    const railSpec = androidSpecs.find((s) => s.scenarioId === 'geom-x-rail-left-drift')!;
    const { fault: railFault } = railSpec.buildPair('android', 101);
    const railExec = await androidDriver.execute(railFault);
    const railMutated = evaluateCaseResult(railFault, {
      ...railExec,
      findings: [{ ...railExec.findings[0]!, axis: 'y', deltaPx: -999 }],
    });
    expect(railMutated.faultDetails[0]!.status).toBe('wrong-direction');
    expect(aggregateCases([railMutated]).truePositives).toBe(0);
  });

  it('rejects broken rectangle relationships even when rule, axis, object, and deltaPx match', () => {
    const { fault: ovFault } = overlapSpec.buildPair('web', 42);
    const ovExpected = ovFault.expectedFaults[0]!;
    const disjointSubject = makeAtom(ovExpected.subjectId, makeRect(500, 100, 100, 40));
    const disjointAnchor = makeAtom(ovExpected.anchorId!, makeRect(100, 100, 100, 40));
    const disjointEval = evaluateCaseResult(ovFault, {
      status: 'ok',
      platform: 'web',
      unit: 'px',
      scaleFactor: 1,
      atoms: [disjointSubject, disjointAnchor],
      findings: [
        {
          id: 'F-disjoint',
          rule: 'element-overlap',
          axis: 'spacing',
          severity: 'error',
          subject: disjointSubject,
          anchor: disjointAnchor,
          deltaPx: ovExpected.expectedDeltaPx,
          crossRegion: false,
          message: 'Fake overlap on disjoint rects',
        },
      ],
      durationMs: 1,
    });
    expect(disjointEval.faultDetails[0]!.status).toBe('wrong-direction');
    expect(aggregateCases([disjointEval]).truePositives).toBe(0);

    const { fault: ofFault } = overflowSpec.buildPair('web', 42);
    const ofExpected = ofFault.expectedFaults[0]!;
    const cardAtom = makeAtom(ofExpected.anchorId!, makeRect(100, 100, 360, 140), 'card');
    const insideChild = makeAtom(ofExpected.subjectId, makeRect(120, 120, 100, 40));
    const fakeOverflow = evaluateCaseResult(ofFault, {
      status: 'ok',
      platform: 'web',
      unit: 'px',
      scaleFactor: 1,
      atoms: [cardAtom, insideChild],
      findings: [
        {
          id: 'F-fake-ov',
          rule: 'content-clipped-or-overflow',
          axis: 'spacing',
          severity: 'error',
          subject: insideChild,
          anchor: cardAtom,
          deltaPx: ofExpected.expectedDeltaPx,
          crossRegion: false,
          message: 'Fake overflow',
          spacingMetrics: {
            kind: 'overflow',
            direction: 'right',
            measuredPx: ofExpected.expectedDeltaPx,
          },
        },
      ],
      durationMs: 1,
    });
    expect(fakeOverflow.faultDetails[0]!.status).toBe('wrong-direction');
    expect(aggregateCases([fakeOverflow]).truePositives).toBe(0);
  });
});
