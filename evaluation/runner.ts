import { performance } from 'node:perf_hooks';
import { createDefaultDriverRegistry } from './drivers.js';
import { applyInvariantTransformPair } from './invariants.js';
import { evaluateCaseResult } from './matcher.js';
import { aggregateByCaseKey, aggregateByRule, aggregateCases } from './metrics.js';
import { SCENARIO_CATALOG } from './scenarios.js';
import { expectedUnitForPlatform } from './validation.js';
import type { FindingRule } from '../src/index.js';
import type {
  CaseEvaluationResult,
  DriverExecutionResult,
  EvaluationEvidenceSummary,
  EvaluationPlatform,
  EvaluationReport,
  EvaluationRunOptions,
  GroundTruthScene,
  InvariantKind,
  PlatformEvaluationDriver,
} from './types.js';

export const DEFAULT_PLATFORMS: readonly EvaluationPlatform[] = ['web', 'android', 'ios'];
export const FOUR_PLATFORMS: readonly EvaluationPlatform[] = ['web', 'android', 'ios', 'macos'];
export const DEFAULT_INVARIANTS: readonly InvariantKind[] = [
  'base',
  'translation',
  'enumeration-order',
  'density-scale',
  'mirror-x',
];
export const DEFAULT_SEEDS: readonly number[] = [42];
export const SCALED_SEEDS: readonly number[] = [101, 202, 303, 404, 505];

function buildEvidenceSummary(
  platforms: readonly EvaluationPlatform[],
  cases: readonly CaseEvaluationResult[],
  overall: EvaluationReport['overall'],
): EvaluationEvidenceSummary {
  let liveDeviceOrWindowCaptureCases = 0;
  let geometryOnlyCases = 0;
  let opticalCheckedCases = 0;
  let negativeGlobalCoordCases = 0;
  const sourcesByPlatformSets = new Map<string, Set<string>>();

  for (const c of cases) {
    const scope = c.evidenceScope;
    if (scope) {
      if (scope.liveDeviceOrWindowCapture) liveDeviceOrWindowCaptureCases += 1;
      if (scope.geometryOnly) geometryOnlyCases += 1;
      if (scope.opticalChecked) opticalCheckedCases += 1;
      if (
        scope.globalOriginPt &&
        (scope.globalOriginPt.x < 0 || scope.globalOriginPt.y < 0)
      ) {
        negativeGlobalCoordCases += 1;
      }
      const set = sourcesByPlatformSets.get(c.platform) ?? new Set<string>();
      set.add(scope.source);
      sourcesByPlatformSets.set(c.platform, set);
    } else if (c.driverStatus !== 'ok') {
      const set = sourcesByPlatformSets.get(c.platform) ?? new Set<string>();
      set.add(`driver-${c.driverStatus}`);
      sourcesByPlatformSets.set(c.platform, set);
    }
  }

  const sourcesByPlatform: Record<string, readonly string[]> = {};
  for (const key of [...sourcesByPlatformSets.keys()].sort()) {
    sourcesByPlatform[key] = [...sourcesByPlatformSets.get(key)!].sort();
  }

  const excludedRulesByPlatform: Record<string, readonly FindingRule[]> = {};
  for (const platform of platforms) {
    const excluded = SCENARIO_CATALOG.filter((s) => !s.applicablePlatforms.includes(platform)).map(
      (s) => s.targetRule,
    );
    if (excluded.length > 0) {
      excludedRulesByPlatform[platform] = [...new Set(excluded)].sort();
    }
  }

  return {
    syntheticOnly: liveDeviceOrWindowCaptureCases === 0,
    liveDeviceOrWindowCaptureCases,
    geometryOnlyCases,
    opticalCheckedCases,
    negativeGlobalCoordCases,
    sourcesByPlatform,
    excludedRulesByPlatform,
    uncapturedPositives: overall.uncapturedPositives,
    falsePositives: overall.falsePositives,
    unknownCases: overall.driverUnknownCases,
    skippedCases: overall.driverSkippedCases,
    errorCases: overall.driverErrorCases,
  };
}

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
  const isFourPlatformPreset = preset === 'four-platform' || preset === 'four-platform-scaled';
  const seeds =
    options.seeds && options.seeds.length > 0
      ? options.seeds
      : preset === 'scaled' || preset === 'four-platform-scaled'
        ? SCALED_SEEDS
        : DEFAULT_SEEDS;
  const platforms =
    options.platforms && options.platforms.length > 0
      ? options.platforms
      : isFourPlatformPreset
        ? FOUR_PLATFORMS
        : DEFAULT_PLATFORMS;
  const invariants =
    options.invariants && options.invariants.length > 0 ? options.invariants : DEFAULT_INVARIANTS;
  const includeMacosOffline = options.enableMacosOfflineDriver ?? isFourPlatformPreset;

  const drivers = createDefaultDriverRegistry(options.drivers, {
    includeMacosOffline,
  });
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
          unit: expectedUnitForPlatform(platform),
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
          if (execution.platform !== platform) {
            execution = {
              status: 'error',
              platform,
              unit: execution.unit,
              scaleFactor: execution.scaleFactor,
              atoms: [],
              findings: [],
              durationMs: execution.durationMs,
              reason: `Driver platform mismatch: expected "${platform}", got "${execution.platform}"`,
            };
          }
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
  const overall = aggregateCases(cases);

  return {
    generatedAt: new Date().toISOString(),
    preset,
    seeds: [...seeds],
    platforms: [...platforms],
    invariants: [...invariants],
    totalDurationMs,
    overall,
    byPlatform: aggregateByCaseKey(cases, (c) => c.platform),
    byUnit: aggregateByCaseKey(cases, (c) => c.unit),
    byScenario: aggregateByCaseKey(cases, (c) => c.scenarioId),
    byRule: aggregateByRule(cases),
    byInvariant: aggregateByCaseKey(cases, (c) => c.invariant),
    evidenceSummary: buildEvidenceSummary(platforms, cases, overall),
    cases,
  };
}
