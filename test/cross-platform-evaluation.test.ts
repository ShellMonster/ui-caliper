import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import {
  aggregateByRule,
  aggregateCases,
  applyInvariantTransform,
  buildEvaluationScenes,
  computeQuantizationTolerance,
  createAndroidEvaluationDriver,
  createDefaultDriverRegistry,
  DEFAULT_INVARIANTS,
  DEFAULT_PLATFORMS,
  evaluateCaseResult,
  formatReportSummary,
  runCrossPlatformEvaluation,
  SCALED_SEEDS,
  SCENARIO_CATALOG,
  shouldEvaluationFail,
  type DriverExecutionResult,
  type GroundTruthScene,
  type PlatformEvaluationDriver,
} from '../evaluation/index.js';
import {
  analyzeAtomsAndOptical,
  type BoxRect,
  type LayoutFinding,
  type VisualAtom,
} from '../src/index.js';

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

describe('Cross-platform UI evaluation regression suite', () => {
  it('passes the default paired clean/fault + invariant regression across web, android, and ios', async () => {
    const report = await runCrossPlatformEvaluation({
      preset: 'default',
      seeds: [42],
      platforms: ['web', 'android', 'ios'],
      invariants: ['base', 'translation', 'enumeration-order', 'density-scale', 'mirror-x'],
    });

    expect(report.overall.totalCases).toBe(300);
    expect(report.overall.cleanCases).toBe(150);
    expect(report.overall.faultCases).toBe(150);
    expect(report.overall.captureRate).toBe(1);
    expect(report.overall.precision).toBe(1);
    expect(report.overall.endToEndRecall).toBe(1);
    expect(report.overall.capturedRecall).toBe(1);
    expect(report.overall.falsePositives).toBe(0);
    expect(report.overall.cleanFalsePositiveCases).toBe(0);
    expect(report.overall.objectLocalizationRate).toBe(1);
    expect(report.overall.uncapturedPositives).toBe(0);
    expect(report.overall.undecidablePositives).toBe(0);
    expect(report.overall.p95DeviationPx).not.toBeNull();
    expect(report.overall.p95DeviationPx!).toBeLessThanOrEqual(0.25);
    expect(report.overall.driverErrorCases).toBe(0);
    expect(report.overall.driverSkippedCases).toBe(0);
    expect(report.overall.driverUnknownCases).toBe(0);
    expect(report.overall.deltaErrors).toBe(0);
    expect(shouldEvaluationFail(report)).toBe(false);

    // Per-unit deviation separation (px, dp, pt reported individually)
    for (const unit of ['px', 'dp', 'pt'] as const) {
      expect(report.byUnit[unit]).toBeDefined();
      expect(report.overall.deviationByUnit[unit]).toBeDefined();
      expect(report.overall.deviationByUnit[unit]!.sampleCount).toBeGreaterThan(0);
      expect(report.overall.deviationByUnit[unit]!.p95Deviation).not.toBeNull();
      expect(report.overall.deviationByUnit[unit]!.maxDeviation).not.toBeNull();
    }

    // Every rule slice retains applicable clean cases even when zero FPs occur
    for (const [rule, rm] of Object.entries(report.byRule)) {
      expect(rm.cleanCases, `byRule[${rule}] must retain clean cases`).toBeGreaterThan(0);
      expect(rm.cleanFalsePositiveRate).toBe(0);
    }

    // Every matched fault detail records unit and quantization tolerance reason
    for (const c of report.cases) {
      for (const fd of c.faultDetails) {
        expect(fd.unit).toBe(c.unit);
        expect(fd.tolerancePx).toBeGreaterThan(0);
        expect(fd.toleranceReason).toContain(c.unit);
      }
    }

    const summary = formatReportSummary(report);
    expect(summary).toContain('By Unit (separated px / dp / pt)');
    expect(summary).toContain('MaxΔ');

    for (const platform of ['web', 'android', 'ios'] as const) {
      const pm = report.byPlatform[platform];
      expect(pm).toBeDefined();
      expect(pm!.captureRate).toBe(1);
      expect(pm!.precision).toBe(1);
      expect(pm!.endToEndRecall).toBe(1);
      expect(pm!.objectLocalizationRate).toBe(1);
      expect(pm!.falsePositives).toBe(0);
    }

    for (const inv of ['base', 'translation', 'enumeration-order', 'density-scale', 'mirror-x'] as const) {
      const im = report.byInvariant[inv];
      expect(im).toBeDefined();
      expect(im!.precision).toBe(1);
      expect(im!.endToEndRecall).toBe(1);
      expect(im!.falsePositives).toBe(0);
    }
  }, 30_000);

  it('is deterministic for a fixed seed and varies geometry across different seeds', async () => {
    const runA = await runCrossPlatformEvaluation({
      preset: 'custom',
      seeds: [77],
      platforms: ['android', 'ios'],
      invariants: ['base', 'translation', 'enumeration-order'],
    });
    const runB = await runCrossPlatformEvaluation({
      preset: 'custom',
      seeds: [77],
      platforms: ['android', 'ios'],
      invariants: ['base', 'translation', 'enumeration-order'],
    });

    expect(runA.overall).toEqual(runB.overall);
    expect(runA.byPlatform).toEqual(runB.byPlatform);
    expect(runA.byScenario).toEqual(runB.byScenario);
    expect(runA.byRule).toEqual(runB.byRule);

    const spec = SCENARIO_CATALOG.find((s) => s.scenarioId === 'collision-element-overlap')!;
    const pairSeed1 = spec.buildPair('android', 101);
    const pairSeed2 = spec.buildPair('android', 202);
    expect(pairSeed1.fault.elements).not.toEqual(pairSeed2.fault.elements);
  });

  it('supports macOS as a typed extension slot: skipped without driver (penalizing recall) and runnable with a registered driver', async () => {
    // 1. Without a macOS driver, labeled positives are undecidable and stay in end-to-end denominator.
    const skippedReport = await runCrossPlatformEvaluation({
      preset: 'custom',
      seeds: [42],
      platforms: ['macos'],
      scenarioIds: ['collision-element-overlap'],
      invariants: ['base'],
    });

    expect(skippedReport.overall.totalCases).toBe(2);
    expect(skippedReport.overall.totalLabeledPositives).toBe(1);
    expect(skippedReport.overall.undecidablePositives).toBe(1);
    expect(skippedReport.overall.endToEndRecall).toBe(0);
    expect(skippedReport.byPlatform['macos']?.undecidablePositives).toBe(1);

    // 2. With a registered macOS driver, the same ground-truth scenarios execute end-to-end.
    const mockMacosDriver: PlatformEvaluationDriver = {
      platform: 'macos',
      unit: 'pt',
      defaultScaleFactor: 2,
      alternateScaleFactors: [1],
      supportedInvariants: ['base', 'translation', 'enumeration-order', 'density-scale', 'mirror-x'],
      async execute(scene: GroundTruthScene): Promise<DriverExecutionResult> {
        const atoms: VisualAtom[] = scene.elements
          .filter((e) => e.expectCaptured !== false)
          .map((e) => ({
            id: `M-${e.id}`,
            kind: e.role === 'card' ? 'card' : e.role === 'heading' ? 'heading' : 'control',
            subKind: e.role === 'card' ? 'card' : e.role === 'field' ? 'field' : 'button',
            tag: e.role,
            label: e.label,
            selector: `AX${e.role}#${e.id}`,
            testId: e.id,
            regionId: 'macos',
            ancestorAtomIds: e.parentId ? [`M-${e.parentId}`] : [],
            hasDistinctSurface: e.style?.hasDistinctSurface,
            borderRadiusPx: e.style?.borderRadiusPx,
            rect: makeRect(e.rect.x, e.rect.y, e.rect.width, e.rect.height),
          }));
        const analysis = analyzeAtomsAndOptical({
          atoms,
          viewport: scene.viewport,
          platform: 'web',
          unit: 'pt',
          scaleFactor: scene.scaleFactor,
          checkPillOptical: false,
        });
        return {
          status: 'ok',
          platform: 'macos',
          unit: 'pt',
          scaleFactor: scene.scaleFactor,
          atoms,
          findings: analysis.findings,
          durationMs: 1,
        };
      },
    };

    const macosReport = await runCrossPlatformEvaluation({
      preset: 'custom',
      seeds: [42],
      platforms: ['macos'],
      scenarioIds: ['collision-element-overlap', 'spacing-card-padding-asymmetry'],
      invariants: ['base', 'mirror-x'],
      drivers: [mockMacosDriver],
    });

    expect(macosReport.overall.totalCases).toBe(8);
    expect(macosReport.overall.captureRate).toBe(1);
    expect(macosReport.overall.precision).toBe(1);
    expect(macosReport.overall.endToEndRecall).toBe(1);
    expect(macosReport.overall.undecidablePositives).toBe(0);
  });
});

describe('Counterexample / falsification tests (proving wrong object, wrong direction, missed, or uncaptured faults fail)', () => {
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

    expect(evaluated.faultDetails[0]?.status).toBe('wrong-object');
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

    // Ground truth expects direction='right'; inject a finding claiming direction='left'.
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

    expect(evaluated.faultDetails[0]?.status).toBe('wrong-direction');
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

    expect(evaluated.faultDetails[0]?.status).toBe('missed');
    expect(metrics.truePositives).toBe(0);
    expect(metrics.falseNegatives).toBe(1);
    expect(metrics.endToEndRecall).toBe(0);
  });

  it('keeps uncaptured and unknown/skipped labeled positives in the end-to-end recall denominator', () => {
    const { fault: faultA } = overlapSpec.buildPair('ios', 42);
    const { fault: faultB } = overflowSpec.buildPair('ios', 42);

    // Case A: required element 'btn_ov_right' was dropped by the adapter (uncaptured).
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

    // Case B: driver returned status='unknown' (undecidable).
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

    // Case C: a mirrored fault that WAS captured and detected.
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

    expect(uncapturedCase.faultDetails[0]?.status).toBe('uncaptured');
    expect(unknownCase.faultDetails[0]?.status).toBe('undecidable');
    expect(matchedCase.faultDetails[0]?.status).toBe('matched');

    // End-to-end denominator = 3 (1 matched + 1 uncaptured + 1 undecidable), NOT 1!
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

    for (const spec of SCENARIO_CATALOG) {
      if (!spec.applicablePlatforms.includes('android')) continue;
      const { fault } = spec.buildPair('android', 101);
      const exec = await androidDriver.execute(fault);
      expect(exec.status).toBe('ok');
      expect(exec.findings.length).toBeGreaterThanOrEqual(1);
      const baseFinding = exec.findings[0]!;

      // Baseline must match cleanly
      const baseline = evaluateCaseResult(fault, exec);
      expect(baseline.faultDetails[0]?.status).toBe('matched');

      // 1. Wrong axis must NEVER match
      const wrongAxis = baseFinding.axis === 'x' ? 'y' : 'x';
      const axisFlipped = evaluateCaseResult(fault, {
        ...exec,
        findings: [{ ...baseFinding, axis: wrongAxis }],
      });
      expect(axisFlipped.faultDetails[0]?.status, `${spec.scenarioId} wrong axis`).toBe(
        'wrong-direction',
      );
      expect(aggregateCases([axisFlipped]).truePositives).toBe(0);
      expect(aggregateCases([axisFlipped]).falsePositives).toBe(1);

      // 2. Reversed sign must NEVER match
      const reversedDelta = baseFinding.deltaPx === 0 ? -4 : -baseFinding.deltaPx;
      const signFlipped = evaluateCaseResult(fault, {
        ...exec,
        findings: [{ ...baseFinding, deltaPx: reversedDelta }],
      });
      expect(signFlipped.faultDetails[0]?.status, `${spec.scenarioId} sign flip`).toBe(
        'wrong-direction',
      );
      expect(aggregateCases([signFlipped]).truePositives).toBe(0);

      // 3. Non-finite deltaPx must NEVER match
      for (const badDelta of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
        const nonFinite = evaluateCaseResult(fault, {
          ...exec,
          findings: [{ ...baseFinding, deltaPx: badDelta }],
        });
        expect(nonFinite.faultDetails[0]?.status, `${spec.scenarioId} non-finite ${badDelta}`).not.toBe(
          'matched',
        );
        expect(aggregateCases([nonFinite]).truePositives).toBe(0);
      }

      // 4. Wildly wrong magnitude (same sign) must NEVER match
      const hugeDelta =
        baseFinding.deltaPx < 0 ? baseFinding.deltaPx - 50 : baseFinding.deltaPx + 50;
      const wrongMag = evaluateCaseResult(fault, {
        ...exec,
        findings: [{ ...baseFinding, deltaPx: hugeDelta }],
      });
      expect(wrongMag.faultDetails[0]?.status, `${spec.scenarioId} wrong magnitude`).toBe(
        'wrong-delta',
      );
      expect(aggregateCases([wrongMag]).deltaErrors).toBe(1);
      expect(aggregateCases([wrongMag]).truePositives).toBe(0);

      // 5. Explicit regression: Android seed101 x-rail-left-drift +6 mutated to axis:y deltaPx:-999
      if (spec.scenarioId === 'geom-x-rail-left-drift') {
        const mutated = evaluateCaseResult(fault, {
          ...exec,
          findings: [{ ...baseFinding, axis: 'y', deltaPx: -999 }],
        });
        expect(mutated.faultDetails[0]?.status).toBe('wrong-direction');
        expect(aggregateCases([mutated]).truePositives).toBe(0);
      }
    }
  });

  it('rejects broken rectangle relationships even when rule, axis, object, and deltaPx match', () => {
    // 1. element-overlap with non-intersecting subject/anchor rects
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
    expect(disjointEval.faultDetails[0]?.status).toBe('wrong-direction');
    expect(aggregateCases([disjointEval]).truePositives).toBe(0);

    // 2. content-clipped-or-overflow where subject rect is actually inside anchor rect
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
    expect(fakeOverflow.faultDetails[0]?.status).toBe('wrong-direction');
    expect(aggregateCases([fakeOverflow]).truePositives).toBe(0);
  });

  it('allows Android 2.625 two-edge quantization error within bound and rejects beyond bound', () => {
    const { tolerancePx, reason } = computeQuantizationTolerance('x-rail-left-drift', 'dp', 2.625);
    // Two-edge bound: 2 * (0.5 / 2.625) + 0.05 = 0.43 dp
    expect(tolerancePx).toBeCloseTo(0.43, 2);
    expect(reason).toContain('dp');
    expect(reason).toContain('2.625');

    const railSpec = SCENARIO_CATALOG.find((s) => s.scenarioId === 'geom-x-rail-left-drift')!;
    const { fault } = railSpec.buildPair('android', 101);
    const expected = fault.expectedFaults[0]!;
    const atoms = fault.elements.map((e) =>
      makeAtom(e.id, makeRect(e.rect.x, e.rect.y, e.rect.width, e.rect.height), e.role === 'card' ? 'card' : 'control'),
    );
    const subjectAtom = atoms.find((a) => a.testId === expected.subjectId)!;
    const anchorAtom = atoms.find((a) => a.testId === 'btn_top')!;

    // Within quantization bound (+0.29 dp) -> matched
    const withinEval = evaluateCaseResult(fault, {
      status: 'ok',
      platform: 'android',
      unit: 'dp',
      scaleFactor: 2.625,
      atoms,
      findings: [
        {
          id: 'F-quant-ok',
          rule: 'x-rail-left-drift',
          axis: 'x',
          severity: 'error',
          subject: subjectAtom,
          anchor: anchorAtom,
          deltaPx: expected.expectedDeltaPx + 0.29,
          crossRegion: false,
          message: 'Quantized drift',
        },
      ],
      durationMs: 1,
    });
    expect(withinEval.faultDetails[0]?.status).toBe('matched');
    expect(withinEval.faultDetails[0]?.absDeviationPx).toBeCloseTo(0.29, 2);
    expect(withinEval.faultDetails[0]?.unit).toBe('dp');

    // Beyond quantization bound (+0.90 dp) -> wrong-delta
    const beyondEval = evaluateCaseResult(fault, {
      status: 'ok',
      platform: 'android',
      unit: 'dp',
      scaleFactor: 2.625,
      atoms,
      findings: [
        {
          id: 'F-quant-bad',
          rule: 'x-rail-left-drift',
          axis: 'x',
          severity: 'error',
          subject: subjectAtom,
          anchor: anchorAtom,
          deltaPx: expected.expectedDeltaPx + 0.9,
          crossRegion: false,
          message: 'Too far off',
        },
      ],
      durationMs: 1,
    });
    expect(beyondEval.faultDetails[0]?.status).toBe('wrong-delta');
  });

  it('shares invariant parameters across every clean/fault pair so only fault and derived geometry change', () => {
    const drivers = createDefaultDriverRegistry();
    const plan = buildEvaluationScenes({
      seeds: SCALED_SEEDS,
      platforms: DEFAULT_PLATFORMS,
      invariants: DEFAULT_INVARIANTS,
      drivers,
    });

    const rectDiffs = (a: GroundTruthScene, b: GroundTruthScene) => {
      const bMap = new Map(b.elements.map((e) => [e.id, e.rect] as const));
      const out: Array<[string, string, number]> = [];
      for (const el of a.elements) {
        const br = bMap.get(el.id)!;
        for (const k of ['x', 'y', 'width', 'height'] as const) {
          const d = Math.round((br[k] - el.rect[k]) * 100) / 100;
          if (d !== 0) out.push([el.id, k, d]);
        }
      }
      return out.sort((x, y) => `${x[0]}:${x[1]}`.localeCompare(`${y[0]}:${y[1]}`));
    };

    const baseDiffsByPairKey = new Map<string, Array<[string, string, number]>>();
    for (let i = 0; i < plan.length; i += 2) {
      const clean = plan[i]!.scene;
      const fault = plan[i + 1]!.scene;
      expect(clean.variant).toBe('clean');
      expect(fault.variant).toBe('fault');

      // Identical viewport, scaleFactor, and element enumeration order
      expect(clean.viewport).toEqual(fault.viewport);
      expect(clean.scaleFactor).toBe(fault.scaleFactor);
      expect(clean.elements.map((e) => e.id)).toEqual(fault.elements.map((e) => e.id));

      const pairKey = `${plan[i]!.platform}:${clean.scenarioId}:${clean.seed}`;
      const diffs = rectDiffs(clean, fault);
      if (clean.invariant === 'base') {
        baseDiffsByPairKey.set(pairKey, diffs);
      } else if (clean.invariant !== 'mirror-x') {
        // translation, enumeration-order, density-scale must preserve EXACT (id, prop, delta) diffs
        expect(diffs, `${pairKey} (${clean.invariant})`).toEqual(baseDiffsByPairKey.get(pairKey));
      } else {
        // mirror-x must touch the exact same set of element IDs as base
        const baseIds = new Set(baseDiffsByPairKey.get(pairKey)!.map((d) => d[0]));
        const mirrorIds = new Set(diffs.map((d) => d[0]));
        expect(mirrorIds, `${pairKey} (mirror-x)`).toEqual(baseIds);
      }
    }
  });

  it('preserves applicable clean cases in byRule (1 FP out of 2 clean = 50%, not 100%) and accounts for cross-rule FPs and all denominator states', async () => {
    const androidDriver = createAndroidEvaluationDriver();
    const railSpec = SCENARIO_CATALOG.find((s) => s.scenarioId === 'geom-x-rail-left-drift')!;
    const { clean, fault } = railSpec.buildPair('android', 101);
    const cleanExec = await androidDriver.execute(clean);
    const faultExec = await androidDriver.execute(fault);
    const f = faultExec.findings[0]!;

    // 1 clean case with 1 FP + 1 clean case with 0 FPs => 50% clean FP rate in BOTH overall and byRule
    const cleanWithFp = evaluateCaseResult(clean, { ...cleanExec, findings: [f] });
    const cleanNoFp = evaluateCaseResult(clean, cleanExec);
    expect(aggregateCases([cleanWithFp, cleanNoFp]).cleanFalsePositiveRate).toBe(0.5);
    const byRuleClean = aggregateByRule([cleanWithFp, cleanNoFp]);
    expect(byRuleClean['x-rail-left-drift']?.cleanCases).toBe(2);
    expect(byRuleClean['x-rail-left-drift']?.cleanFalsePositiveCases).toBe(1);
    expect(byRuleClean['x-rail-left-drift']?.cleanFalsePositiveRate).toBe(0.5);

    // Cross-rule extra finding on a fault case: penalizes overall precision and extra rule slice
    const extraCrossRuleFinding: LayoutFinding = {
      ...f,
      id: 'F-extra-cross-rule',
      rule: 'element-overlap',
      axis: 'spacing',
    };
    const faultWithExtra = evaluateCaseResult(fault, {
      ...faultExec,
      findings: [f, extraCrossRuleFinding],
    });
    const crossOverall = aggregateCases([faultWithExtra]);
    expect(crossOverall.truePositives).toBe(1);
    expect(crossOverall.falsePositives).toBe(1);
    expect(crossOverall.precision).toBe(0.5);
    const crossByRule = aggregateByRule([faultWithExtra]);
    expect(crossByRule['x-rail-left-drift']?.precision).toBe(1);
    expect(crossByRule['element-overlap']?.falsePositives).toBe(1);
    expect(crossByRule['element-overlap']?.precision).toBe(0);

    // Denominator verification across ok(matched), ok(uncaptured), error, unknown, skipped
    const matched = evaluateCaseResult(fault, faultExec);
    const uncaptured = evaluateCaseResult(fault, { ...faultExec, atoms: [], findings: [] });
    const errored = evaluateCaseResult(fault, { ...faultExec, status: 'error', atoms: [], findings: [], reason: 'boom' });
    const unknown = evaluateCaseResult(fault, { ...faultExec, status: 'unknown', atoms: [], findings: [], reason: 'timeout' });
    const skipped = evaluateCaseResult(fault, { ...faultExec, status: 'skipped', atoms: [], findings: [], reason: 'unsupported' });
    const denom = aggregateCases([matched, uncaptured, errored, unknown, skipped]);
    expect(denom.totalLabeledPositives).toBe(5);
    expect(denom.truePositives).toBe(1);
    expect(denom.uncapturedPositives).toBe(1);
    expect(denom.undecidablePositives).toBe(3);
    expect(denom.driverErrorCases).toBe(1);
    expect(denom.driverUnknownCases).toBe(1);
    expect(denom.driverSkippedCases).toBe(1);
    expect(denom.endToEndRecall).toBe(0.2);
    expect(denom.capturedRecall).toBe(1);
  });

  it('preserves failure data and remaining platforms when Chromium setup fails, and CLI fails non-zero', async () => {
    const failingWebDriver: PlatformEvaluationDriver = {
      platform: 'web',
      unit: 'px',
      defaultScaleFactor: 1,
      alternateScaleFactors: [2],
      supportedInvariants: ['base'],
      async setup() {
        throw new Error('Simulated Chromium launch failure');
      },
      async execute(): Promise<DriverExecutionResult> {
        throw new Error('execute should not be called after setup failure');
      },
    };

    const report = await runCrossPlatformEvaluation({
      preset: 'custom',
      seeds: [42],
      platforms: ['web', 'android', 'ios'],
      scenarioIds: ['collision-element-overlap'],
      invariants: ['base'],
      drivers: [failingWebDriver],
    });

    // Web failed cleanly in setup without aborting android & ios
    expect(report.byPlatform['web']?.totalCases).toBe(2);
    expect(report.byPlatform['web']?.driverErrorCases).toBe(2);
    expect(report.byPlatform['web']?.undecidablePositives).toBe(1);
    expect(report.byPlatform['web']?.endToEndRecall).toBe(0);

    // Remaining platforms still executed and succeeded
    expect(report.byPlatform['android']?.endToEndRecall).toBe(1);
    expect(report.byPlatform['ios']?.endToEndRecall).toBe(1);

    // Overall reflects the failure and CLI gate rejects it
    expect(report.overall.driverErrorCases).toBe(2);
    expect(report.overall.endToEndRecall).toBeCloseTo(2 / 3, 4);
    expect(shouldEvaluationFail(report)).toBe(true);

    // Real CLI subprocess must exit non-zero when any platform is skipped/failed (no fake exit 0)
    let exitCode = 0;
    try {
      execFileSync(
        'pnpm',
        [
          'exec',
          'tsx',
          'evaluation/cli.ts',
          '--platforms',
          'macos',
          '--scenarios',
          'collision-element-overlap',
          '--invariants',
          'base',
        ],
        { stdio: 'pipe' },
      );
    } catch (err: unknown) {
      exitCode = (err as { status?: number }).status ?? 1;
    }
    expect(exitCode).not.toBe(0);
  }, 20_000);
});
