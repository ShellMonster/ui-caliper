export * from './types.js';
export { createSeededRng, hashSeedKey } from './prng.js';
export type { SeededRng } from './prng.js';
export {
  applyInvariantTransform,
  applyInvariantTransformPair,
} from './invariants.js';
export type { InvariantTransformOptions } from './invariants.js';
export { SCENARIO_CATALOG } from './scenarios.js';
export {
  createAndroidEvaluationDriver,
  createDefaultDriverRegistry,
  createFourPlatformDriverRegistry,
  createIosEvaluationDriver,
  createMacosEvaluationDriver,
  createWebEvaluationDriver,
  emitAndroidUiAutomatorXml,
  emitIosAccessibilityJson,
  emitMacosCaptureProtocolJson,
  emitWebSceneHtml,
  resolveMacosGlobalOrigin,
} from './drivers.js';
export type { MacosProtocolEmitOptions } from './drivers.js';
export {
  computeQuantizationTolerance,
  evaluateCaseResult,
  expectedAxisForRule,
  resolveAtomElementId,
  resolveFindingDirection,
} from './matcher.js';
export {
  computeCoordinateQuantizationTolerance,
  expectedUnitForPlatform,
} from './validation.js';
export {
  aggregateByCaseKey,
  aggregateByRule,
  aggregateCases,
  computeP95,
} from './metrics.js';
export {
  buildEvaluationScenes,
  DEFAULT_INVARIANTS,
  DEFAULT_PLATFORMS,
  DEFAULT_SEEDS,
  FOUR_PLATFORMS,
  runCrossPlatformEvaluation,
  SCALED_SEEDS,
} from './runner.js';
export { formatMetricsTable, formatReportSummary, shouldEvaluationFail } from './cli.js';
