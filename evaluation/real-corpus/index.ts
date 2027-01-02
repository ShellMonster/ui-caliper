export * from './types.js';
export {
  MAX_GRAY_ZONE_RATIO,
  parseGroundTruthManifestV2,
  loadGroundTruthManifestV2,
  type ParseManifestOptions,
} from './manifest.js';
export {
  computeCoordTolerance,
  resolveSideTableBindings,
  resolveFindingAtomBindingId,
} from './bindings.js';
export {
  computeDeltaTolerance,
  solveBipartiteMinCostMaxMatching,
  matchFindingsBipartite,
  matchFindingsGreedyCounterexample,
  type ActualFindingRecord,
  type MatchFindingsInput,
} from './bipartite-matcher.js';
export {
  srgbToLinear,
  independentRelativeLuminance,
  independentWcagContrast,
  applyPixelInjectionOp,
  runPixelPreCheck,
  type RgbTriple,
} from './pixel-check.js';
export {
  applyNegativePerturbation,
  applyCounterfactualInjection,
  applyCounterfactualInverse,
  runInjectionPreChecks,
  type OfflineSnapshotPayload,
  type MutationApplyResult,
} from './counterfactual-injector.js';
export { verifyPayloadRestoration } from './restoration-check.js';
export { buildSnapshotsFromOfflinePayload } from './offline-loader.js';
export {
  defaultExecuteOfflineSnapshot,
  prepareFourStatePayloads,
  runFourStateSample,
  runFourStateCorpus,
  type OfflineExecutorFn,
  type PreparedFourStatePayloads,
  type RunFourStateOptions,
} from './four-state-runner.js';
export {
  computeClopperPearsonUpper95,
  aggregateRealCorpusMetrics,
  type ClopperPearsonBoundStatus,
  type ClopperPearsonUpperResult,
  type StratifiedRealCorpusMetrics,
  type RealCorpusMetricsReport,
} from './metrics.js';
