import { performance } from 'node:perf_hooks';
import { createDefaultDriverRegistry } from './drivers.js';
import { applyInvariantTransformPair } from './invariants.js';
import { evaluateCaseResult } from './matcher.js';
import { aggregateByCaseKey, aggregateByRule, aggregateCases } from './metrics.js';
import { SCENARIO_CATALOG } from './scenarios.js';
import type {
  CaseEvaluationResult,
  DriverExecutionResult,
  EvaluationPlatform,
  EvaluationReport,
  EvaluationRunOptions,
  GroundTruthScene,
  InvariantKind,
  PlatformEvaluationDriver,
} from './types.js';

export const DEFAULT_PLATFORMS: readonly EvaluationPlatform[] = ['web', 'android', 'ios'];
export const DEFAULT_INVARIANTS: readonly InvariantKind[] = [
  'base',
  'translation',
  'enumeration-order',
  'density-scale',
  'mirror-x',
];
export const DEFAULT_SEEDS: readonly number[] = [42];
export const SCALED_SEEDS: readonly number[] = [101, 202, 303, 404, 505];

export function buildEvaluationScenes(options: {
  readonly seeds: readonly number[];
  readonly platforms: readonly EvaluationPlatform[];
  readonly scenarioIds?: readonly string[];
  readonly invariants: readonly InvariantKind[];
  readonly drivers: ReadonlyMap<EvaluationPlatform, PlatformEvaluationDriver>;
}): Array<{ readonly platform: EvaluationPlatform; readonly scene: GroundTruthScene }> {
  const selectedScenarios = options.scenarioIds
    ? SCENARIO_CATALOG.filter((s) => options.scenarioIds!.includes(s.scenarioId))
    : SCENARIO_CATALOG;

  const plan: Array<{ readonly platform: EvaluationPlatform; readonly scene: GroundTruthScene }> = [];

  for (const platform of options.platforms) {
    const driver = options.drivers.get(platform);
    for (const seed of options.seeds) {
      for (const spec of selectedScenarios) {
        if (!spec.applicablePlatforms.includes(platform)) continue;
        const pair = spec.buildPair(platform, seed);

        for (const invariant of options.invariants) {
          if (!spec.applicableInvariants.includes(invariant)) continue;
          const altScales = driver?.alternateScaleFactors ?? [2];
          const alternateScaleFactor = altScales[Math.abs(seed) % altScales.length] ?? 2;
          const transformed = applyInvariantTransformPair(pair, invariant, {
            alternateScaleFactor,
          });
          plan.push({ platform, scene: transformed.clean });
          plan.push({ platform, scene: transformed.fault });
        }
      }
    }
  }

  return plan;
}

/**
 * Execute the cross-platform UI evaluation & fault-injection suite.
 * Never feeds engine output into ground truth; isolates per-driver setup failures so
 * failing platforms are recorded as `error` without discarding other platforms' results.
 */
export async function runCrossPlatformEvaluation(
  options: EvaluationRunOptions = {},
): Promise<EvaluationReport> {
  const t0 = performance.now();
  const preset = options.preset ?? 'default';
  const seeds =
    options.seeds && options.seeds.length > 0
      ? options.seeds
      : preset === 'scaled'
        ? SCALED_SEEDS
        : DEFAULT_SEEDS;
  const platforms =
    options.platforms && options.platforms.length > 0 ? options.platforms : DEFAULT_PLATFORMS;
  const invariants =
    options.invariants && options.invariants.length > 0 ? options.invariants : DEFAULT_INVARIANTS;

  const drivers = createDefaultDriverRegistry(options.drivers);
  const plan = buildEvaluationScenes({
    seeds,
    platforms,
    scenarioIds: options.scenarioIds,
    invariants,
    drivers,
  });

  const activeDrivers = new Set<PlatformEvaluationDriver>();
  for (const platform of platforms) {
    const d = drivers.get(platform);
    if (d) activeDrivers.add(d);
  }

  const setupErrors = new Map<EvaluationPlatform, string>();
  const cases: CaseEvaluationResult[] = [];
  try {
    for (const driver of activeDrivers) {
      if (driver.setup) {
        try {
          await driver.setup();
        } catch (err) {
          setupErrors.set(
            driver.platform,
            err instanceof Error ? err.message : String(err),
          );
        }
      }
    }

    for (const { platform, scene } of plan) {
      const driver = drivers.get(platform);
      let execution: DriverExecutionResult;
      if (!driver) {
        execution = {
          status: 'skipped',
          platform,
          unit:
            platform === 'ios' || platform === 'macos'
              ? 'pt'
              : platform === 'android'
                ? 'dp'
                : 'px',
          scaleFactor: scene.scaleFactor,
          atoms: [],
          findings: [],
          durationMs: 0,
          reason: `No evaluation driver registered for platform "${platform}"`,
        };
      } else if (setupErrors.has(platform)) {
        execution = {
          status: 'error',
          platform,
          unit: driver.unit,
          scaleFactor: scene.scaleFactor,
          atoms: [],
          findings: [],
          durationMs: 0,
          reason: `Driver setup failed: ${setupErrors.get(platform)}`,
        };
      } else if (!driver.supportedInvariants.includes(scene.invariant)) {
        execution = {
          status: 'skipped',
          platform,
          unit: driver.unit,
          scaleFactor: scene.scaleFactor,
          atoms: [],
          findings: [],
          durationMs: 0,
          reason: `Driver "${platform}" does not support invariant "${scene.invariant}"`,
        };
      } else {
        try {
          execution = await driver.execute(scene);
        } catch (err) {
          execution = {
            status: 'error',
            platform,
            unit: driver.unit,
            scaleFactor: scene.scaleFactor,
            atoms: [],
            findings: [],
            durationMs: 0,
            reason: err instanceof Error ? err.message : String(err),
          };
        }
      }
      cases.push(evaluateCaseResult(scene, execution));
    }
  } finally {
    for (const driver of activeDrivers) {
      if (driver.teardown) {
        await driver.teardown().catch(() => {});
      }
    }
  }

  const totalDurationMs = Math.round((performance.now() - t0) * 100) / 100;

  return {
    generatedAt: new Date().toISOString(),
    preset,
    seeds: [...seeds],
    platforms: [...platforms],
    invariants: [...invariants],
    totalDurationMs,
    overall: aggregateCases(cases),
    byPlatform: aggregateByCaseKey(cases, (c) => c.platform),
    byUnit: aggregateByCaseKey(cases, (c) => c.unit),
    byScenario: aggregateByCaseKey(cases, (c) => c.scenarioId),
    byRule: aggregateByRule(cases),
    byInvariant: aggregateByCaseKey(cases, (c) => c.invariant),
    cases,
  };
}
