import { describe, expect, it } from 'vitest';
import {
  formatReportSummary,
  runCrossPlatformEvaluation,
  SCENARIO_CATALOG,
  shouldEvaluationFail,
  type DriverExecutionResult,
  type GroundTruthScene,
  type PlatformEvaluationDriver,
} from '../evaluation/index.js';
import {
  analyzeAtomsAndOptical,
  type BoxRect,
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

    for (const unit of ['px', 'dp', 'pt'] as const) {
      expect(report.byUnit[unit]).toBeDefined();
      expect(report.overall.deviationByUnit[unit]).toBeDefined();
      expect(report.overall.deviationByUnit[unit]!.sampleCount).toBeGreaterThan(0);
      expect(report.overall.deviationByUnit[unit]!.p95Deviation).not.toBeNull();
      expect(report.overall.deviationByUnit[unit]!.maxDeviation).not.toBeNull();
    }

    for (const [rule, rm] of Object.entries(report.byRule)) {
      expect(rm.cleanCases, `byRule[${rule}] must retain clean cases`).toBeGreaterThan(0);
      expect(rm.cleanFalsePositiveRate).toBe(0);
    }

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
    const macosSkipped = skippedReport.byPlatform['macos'];
    expect(macosSkipped).toBeDefined();
    expect(macosSkipped!.undecidablePositives).toBe(1);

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
