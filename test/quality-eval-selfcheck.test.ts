import { describe, expect, it } from 'vitest';
import {
  createAndroidEvaluationDriver,
  createIosEvaluationDriver,
  createMacosEvaluationDriver,
  runCrossPlatformEvaluation,
  shouldEvaluationFail,
  type DriverExecutionResult,
  type GroundTruthScene,
  type PlatformEvaluationDriver,
} from '../evaluation/index.js';
import { analyzeAtomsAndOptical, type BoxRect, type LayoutFinding, type VisualAtom } from '../src/index.js';

function shiftRect(rect: BoxRect, dx: number, dy: number): BoxRect {
  return {
    left: rect.left + dx,
    top: rect.top + dy,
    right: rect.right + dx,
    bottom: rect.bottom + dy,
    width: rect.width,
    height: rect.height,
    midX: rect.midX + dx,
    midY: rect.midY + dy,
  };
}

function shiftAtom(atom: VisualAtom, dx: number, dy: number): VisualAtom {
  return {
    ...atom,
    rect: shiftRect(atom.rect, dx, dy),
    ...(atom.visualRect ? { visualRect: shiftRect(atom.visualRect, dx, dy) } : {}),
    ...(atom.visibleRect ? { visibleRect: shiftRect(atom.visibleRect, dx, dy) } : {}),
    ...(atom.hitRect ? { hitRect: shiftRect(atom.hitRect, dx, dy) } : {}),
  };
}

function shiftFinding(finding: LayoutFinding, dx: number, dy: number): LayoutFinding {
  return {
    ...finding,
    subject: shiftAtom(finding.subject, dx, dy),
    anchor: shiftAtom(finding.anchor, dx, dy),
    ...(finding.spacingMetrics?.highlightRect
      ? {
          spacingMetrics: {
            ...finding.spacingMetrics,
            highlightRect: shiftRect(finding.spacingMetrics.highlightRect, dx, dy),
          },
        }
      : {}),
  };
}

function makePureNodeWebDriver(overrideUnit: 'px' | 'dp' | 'pt' = 'px'): PlatformEvaluationDriver {
  return {
    platform: 'web',
    unit: overrideUnit,
    defaultScaleFactor: 1,
    alternateScaleFactors: [2],
    supportedInvariants: ['base'],
    async execute(scene: GroundTruthScene): Promise<DriverExecutionResult> {
      const atoms: VisualAtom[] = scene.elements
        .filter((e) => e.expectCaptured !== false)
        .map((e) => ({
          id: `W-${e.id}`,
          kind: e.role === 'card' ? 'card' : e.role === 'heading' ? 'heading' : 'control',
          subKind: e.role === 'card' ? 'card' : e.role === 'field' ? 'field' : 'button',
          tag: e.role,
          label: e.label,
          selector: `[data-testid="${e.id}"]`,
          testId: e.id,
          regionId: 'web',
          ancestorAtomIds: e.parentId ? [`W-${e.parentId}`] : [],
          hasDistinctSurface: e.style?.hasDistinctSurface,
          borderRadiusPx: e.style?.borderRadiusPx,
          rect: {
            left: e.rect.x,
            top: e.rect.y,
            right: e.rect.x + e.rect.width,
            bottom: e.rect.y + e.rect.height,
            width: e.rect.width,
            height: e.rect.height,
            midX: e.rect.x + e.rect.width / 2,
            midY: e.rect.y + e.rect.height / 2,
          },
        }));
      const analysis = analyzeAtomsAndOptical({
        atoms,
        viewport: scene.viewport,
        platform: 'web',
        unit: overrideUnit,
        scaleFactor: scene.scaleFactor,
        analyzerOptions: { ...scene.analyzerOptions, lang: 'en' },
        checkPillOptical: false,
      });
      return {
        status: 'ok',
        platform: 'web',
        unit: overrideUnit,
        scaleFactor: scene.scaleFactor,
        atoms,
        findings: analysis.findings,
        durationMs: 1,
      };
    },
  };
}

describe('Evaluation scorer falsification self-checks (4 false-pass loopholes)', () => {
  const TARGET_SCENARIOS = [
    'collision-element-overlap',
    'geom-x-rail-left-drift',
    'spacing-card-padding-asymmetry',
  ] as const;

  it('keeps legitimate offline baseline passing (shouldEvaluationFail === false)', async () => {
    const report = await runCrossPlatformEvaluation({
      preset: 'custom',
      seeds: [42],
      platforms: ['android', 'ios', 'macos'],
      scenarioIds: [...TARGET_SCENARIOS],
      invariants: ['base', 'translation', 'density-scale'],
      enableMacosOfflineDriver: true,
    });

    expect(report.overall.totalCases).toBeGreaterThan(0);
    expect(report.overall.captureRate).toBe(1);
    expect(report.overall.capturedElements).toBe(report.overall.expectedElements);
    expect(report.overall.precision).toBe(1);
    expect(report.overall.endToEndRecall).toBe(1);
    expect(report.overall.falsePositives).toBe(0);
    expect(shouldEvaluationFail(report)).toBe(false);
  });

  it('Loophole #1: fails when clean scenes return empty atoms and findings (capture rate drops below 100%)', async () => {
    const baseDriver = createIosEvaluationDriver();
    const emptyCleanDriver: PlatformEvaluationDriver = {
      ...baseDriver,
      async execute(scene: GroundTruthScene): Promise<DriverExecutionResult> {
        const res = await baseDriver.execute(scene);
        if (scene.variant === 'clean') {
          return { ...res, atoms: [], findings: [] };
        }
        return res;
      },
    };

    const report = await runCrossPlatformEvaluation({
      preset: 'custom',
      seeds: [42],
      platforms: ['ios'],
      scenarioIds: [...TARGET_SCENARIOS],
      invariants: ['base'],
      drivers: [emptyCleanDriver],
    });

    expect(report.overall.cleanCases).toBe(3);
    expect(report.overall.capturedElements).toBeLessThan(report.overall.expectedElements);
    expect(report.overall.captureRate).not.toBeNull();
    expect(report.overall.captureRate!).toBeLessThan(1);
    expect(report.cases.filter((c) => c.variant === 'clean').every((c) => c.missingExpectedIds.length > 0)).toBe(true);
    expect(shouldEvaluationFail(report)).toBe(true);
  });

  it('Loophole #2: fails when driver returns duplicate atoms or duplicate target IDs', async () => {
    const baseDriver = createAndroidEvaluationDriver();

    // 2a: Exact duplicated atom list [...atoms, ...atoms]
    const duplicatedListDriver: PlatformEvaluationDriver = {
      ...baseDriver,
      async execute(scene: GroundTruthScene): Promise<DriverExecutionResult> {
        const res = await baseDriver.execute(scene);
        return { ...res, atoms: [...res.atoms, ...res.atoms] };
      },
    };

    const dupReport = await runCrossPlatformEvaluation({
      preset: 'custom',
      seeds: [42],
      platforms: ['android'],
      scenarioIds: ['collision-element-overlap'],
      invariants: ['base'],
      drivers: [duplicatedListDriver],
    });

    expect(shouldEvaluationFail(dupReport)).toBe(true);

    // 2b: Distinct atom.id carrying duplicate target testId
    const duplicatedTargetIdDriver: PlatformEvaluationDriver = {
      ...baseDriver,
      async execute(scene: GroundTruthScene): Promise<DriverExecutionResult> {
        const res = await baseDriver.execute(scene);
        const first = res.atoms[0]!;
        const clone: VisualAtom = { ...first, id: `${first.id}-dup-clone` };
        return { ...res, atoms: [...res.atoms, clone] };
      },
    };

    const dupTargetReport = await runCrossPlatformEvaluation({
      preset: 'custom',
      seeds: [42],
      platforms: ['android'],
      scenarioIds: ['collision-element-overlap'],
      invariants: ['base'],
      drivers: [duplicatedTargetIdDriver],
    });

    expect(shouldEvaluationFail(dupTargetReport)).toBe(true);
  });

  it('Loophole #3: fails when atoms and/or findings are shifted +73px while ground truth stays fixed', async () => {
    const baseDriver = createMacosEvaluationDriver();

    // 3a: Both atoms AND findings translated +73pt (relative geometry and deltaPx preserved)
    const shiftedBothDriver: PlatformEvaluationDriver = {
      ...baseDriver,
      async execute(scene: GroundTruthScene): Promise<DriverExecutionResult> {
        const res = await baseDriver.execute(scene);
        return {
          ...res,
          atoms: res.atoms.map((a) => shiftAtom(a, 73, 73)),
          findings: res.findings.map((f) => shiftFinding(f, 73, 73)),
        };
      },
    };

    const shiftedBothReport = await runCrossPlatformEvaluation({
      preset: 'custom',
      seeds: [42],
      platforms: ['macos'],
      scenarioIds: ['collision-element-overlap', 'geom-x-rail-left-drift'],
      invariants: ['base'],
      drivers: [shiftedBothDriver],
    });

    expect(shiftedBothReport.overall.truePositives).toBe(0);
    expect(shiftedBothReport.overall.endToEndRecall).toBe(0);
    expect(shouldEvaluationFail(shiftedBothReport)).toBe(true);

    // 3b: Only clean-scene atoms shifted +73pt (zero findings involved)
    const shiftedCleanAtomsDriver: PlatformEvaluationDriver = {
      ...baseDriver,
      async execute(scene: GroundTruthScene): Promise<DriverExecutionResult> {
        const res = await baseDriver.execute(scene);
        if (scene.variant === 'clean') {
          return { ...res, atoms: res.atoms.map((a) => shiftAtom(a, 73, 0)) };
        }
        return res;
      },
    };

    const shiftedCleanReport = await runCrossPlatformEvaluation({
      preset: 'custom',
      seeds: [42],
      platforms: ['macos'],
      scenarioIds: ['collision-element-overlap'],
      invariants: ['base'],
      drivers: [shiftedCleanAtomsDriver],
    });

    expect(shouldEvaluationFail(shiftedCleanReport)).toBe(true);

    // 3c: Only findings shifted +73pt while atoms stay aligned with ground truth
    const shiftedFindingsOnlyDriver: PlatformEvaluationDriver = {
      ...baseDriver,
      async execute(scene: GroundTruthScene): Promise<DriverExecutionResult> {
        const res = await baseDriver.execute(scene);
        return { ...res, findings: res.findings.map((f) => shiftFinding(f, 73, 73)) };
      },
    };

    const shiftedFindingsReport = await runCrossPlatformEvaluation({
      preset: 'custom',
      seeds: [42],
      platforms: ['macos'],
      scenarioIds: ['collision-element-overlap'],
      invariants: ['base'],
      drivers: [shiftedFindingsOnlyDriver],
    });

    expect(shiftedFindingsReport.overall.truePositives).toBe(0);
    expect(shouldEvaluationFail(shiftedFindingsReport)).toBe(true);
  });

  it('Loophole #4: fails when platform returns a mismatched logical unit (web=px, android=dp, ios/macos=pt)', async () => {
    const iosBase = createIosEvaluationDriver();
    const iosWrongUnit: PlatformEvaluationDriver = {
      ...iosBase,
      unit: 'px',
      async execute(scene: GroundTruthScene): Promise<DriverExecutionResult> {
        const res = await iosBase.execute(scene);
        return { ...res, unit: 'px' };
      },
    };
    const iosReport = await runCrossPlatformEvaluation({
      preset: 'custom',
      seeds: [42],
      platforms: ['ios'],
      scenarioIds: ['collision-element-overlap'],
      invariants: ['base'],
      drivers: [iosWrongUnit],
    });
    expect(shouldEvaluationFail(iosReport)).toBe(true);

    const macBase = createMacosEvaluationDriver();
    const macWrongUnit: PlatformEvaluationDriver = {
      ...macBase,
      unit: 'px',
      async execute(scene: GroundTruthScene): Promise<DriverExecutionResult> {
        const res = await macBase.execute(scene);
        return { ...res, unit: 'px' };
      },
    };
    const macReport = await runCrossPlatformEvaluation({
      preset: 'custom',
      seeds: [42],
      platforms: ['macos'],
      scenarioIds: ['collision-element-overlap'],
      invariants: ['base'],
      drivers: [macWrongUnit],
    });
    expect(shouldEvaluationFail(macReport)).toBe(true);

    const androidBase = createAndroidEvaluationDriver();
    const androidWrongUnit: PlatformEvaluationDriver = {
      ...androidBase,
      unit: 'px',
      async execute(scene: GroundTruthScene): Promise<DriverExecutionResult> {
        const res = await androidBase.execute(scene);
        return { ...res, unit: 'px' };
      },
    };
    const androidReport = await runCrossPlatformEvaluation({
      preset: 'custom',
      seeds: [42],
      platforms: ['android'],
      scenarioIds: ['collision-element-overlap'],
      invariants: ['base'],
      drivers: [androidWrongUnit],
    });
    expect(shouldEvaluationFail(androidReport)).toBe(true);

    const webWrongUnitReport = await runCrossPlatformEvaluation({
      preset: 'custom',
      seeds: [42],
      platforms: ['web'],
      scenarioIds: ['collision-element-overlap'],
      invariants: ['base'],
      drivers: [makePureNodeWebDriver('pt')],
    });
    expect(shouldEvaluationFail(webWrongUnitReport)).toBe(true);

    // Control: pure-Node web driver with correct 'px' unit passes
    const webOkReport = await runCrossPlatformEvaluation({
      preset: 'custom',
      seeds: [42],
      platforms: ['web'],
      scenarioIds: ['collision-element-overlap'],
      invariants: ['base'],
      drivers: [makePureNodeWebDriver('px')],
    });
    expect(shouldEvaluationFail(webOkReport)).toBe(false);
  });
});
