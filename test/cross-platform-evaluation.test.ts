import { describe, expect, it } from 'vitest';
import {
  aggregateCases,
  applyInvariantTransform,
  evaluateCaseResult,
  runCrossPlatformEvaluation,
  SCENARIO_CATALOG,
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
});
