import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import {
  aggregateByRule,
  aggregateCases,
  buildEvaluationScenes,
  computeQuantizationTolerance,
  createAndroidEvaluationDriver,
  createDefaultDriverRegistry,
  DEFAULT_INVARIANTS,
  DEFAULT_PLATFORMS,
  evaluateCaseResult,
  runCrossPlatformEvaluation,
  SCALED_SEEDS,
  SCENARIO_CATALOG,
  shouldEvaluationFail,
  type DriverExecutionResult,
  type GroundTruthScene,
  type PlatformEvaluationDriver,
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

describe('Counterexample / falsification tests — quantization, invariants, denominators, and failure isolation', () => {
  it('allows Android 2.625 two-edge quantization error within bound and rejects beyond bound', () => {
    const { tolerancePx, reason } = computeQuantizationTolerance('x-rail-left-drift', 'dp', 2.625);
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
    expect(withinEval.faultDetails[0]!.status).toBe('matched');
    expect(withinEval.faultDetails[0]!.absDeviationPx).toBeCloseTo(0.29, 2);
    expect(withinEval.faultDetails[0]!.unit).toBe('dp');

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
    expect(beyondEval.faultDetails[0]!.status).toBe('wrong-delta');
  });

  it('shares invariant parameters across every clean/fault pair so only fault and derived geometry change', () => {
    const drivers = createDefaultDriverRegistry();
    const plan = buildEvaluationScenes({
      seeds: SCALED_SEEDS,
      platforms: DEFAULT_PLATFORMS,
      invariants: DEFAULT_INVARIANTS,
      drivers,
    });
    expect(plan.length).toBeGreaterThan(0);
    expect(plan.length % 2).toBe(0);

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

      expect(clean.viewport).toEqual(fault.viewport);
      expect(clean.scaleFactor).toBe(fault.scaleFactor);
      expect(clean.elements.map((e) => e.id)).toEqual(fault.elements.map((e) => e.id));

      const pairKey = `${plan[i]!.platform}:${clean.scenarioId}:${clean.seed}`;
      const diffs = rectDiffs(clean, fault);
      if (clean.invariant === 'base') {
        expect(diffs.length, `${pairKey} (base) must differ`).toBeGreaterThan(0);
        baseDiffsByPairKey.set(pairKey, diffs);
      } else if (clean.invariant !== 'mirror-x') {
        expect(diffs, `${pairKey} (${clean.invariant})`).toEqual(baseDiffsByPairKey.get(pairKey));
      } else {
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

    const cleanWithFp = evaluateCaseResult(clean, { ...cleanExec, findings: [f] });
    const cleanNoFp = evaluateCaseResult(clean, cleanExec);
    expect(aggregateCases([cleanWithFp, cleanNoFp]).cleanFalsePositiveRate).toBe(0.5);
    const byRuleClean = aggregateByRule([cleanWithFp, cleanNoFp]);
    const railRuleClean = byRuleClean['x-rail-left-drift'];
    expect(railRuleClean).toBeDefined();
    expect(railRuleClean!.cleanCases).toBe(2);
    expect(railRuleClean!.cleanFalsePositiveCases).toBe(1);
    expect(railRuleClean!.cleanFalsePositiveRate).toBe(0.5);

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
    expect(crossByRule['x-rail-left-drift']!.precision).toBe(1);
    expect(crossByRule['element-overlap']!.falsePositives).toBe(1);
    expect(crossByRule['element-overlap']!.precision).toBe(0);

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

    const webMetrics = report.byPlatform['web'];
    expect(webMetrics).toBeDefined();
    expect(webMetrics!.totalCases).toBe(2);
    expect(webMetrics!.driverErrorCases).toBe(2);
    expect(webMetrics!.undecidablePositives).toBe(1);
    expect(webMetrics!.endToEndRecall).toBe(0);

    const androidMetrics = report.byPlatform['android'];
    const iosMetrics = report.byPlatform['ios'];
    expect(androidMetrics).toBeDefined();
    expect(iosMetrics).toBeDefined();
    expect(androidMetrics!.endToEndRecall).toBe(1);
    expect(iosMetrics!.endToEndRecall).toBe(1);

    expect(report.overall.driverErrorCases).toBe(2);
    expect(report.overall.endToEndRecall).toBeCloseTo(2 / 3, 4);
    expect(shouldEvaluationFail(report)).toBe(true);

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
