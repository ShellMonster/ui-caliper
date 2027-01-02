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
export {
  HOLDOUT_SEAL_VERSION,
  HoldoutSealTamperedError,
  CorpusLeakageError,
  canonicalizeJson,
  computeSampleContentHash,
  computeHoldoutSampleDigest,
  buildHoldoutSeal,
  parseHoldoutSealFile,
  loadHoldoutSealFile,
  verifyHoldoutSeal,
  assertZeroClusterLeakage,
  type HoldoutSampleDigest,
  type HoldoutSealFile,
  type ClusterIsolationReport,
  type CorpusLeakageKind,
  type VerifyHoldoutSealOptions,
} from './holdout-seal.js';
export {
  DEFAULT_CLONE_THRESHOLDS,
  computeStructuralFingerprint,
  compareStructuralFingerprints,
  isStructuralClonePair,
  type StructuralFingerprint,
  type StructuralSimilarityPair,
  type StructuralCloneThresholds,
} from './structure-fingerprint.js';
export {
  logGamma,
  regularizedIncompleteBeta,
  classifyConfidenceTier,
  clopperPearsonOneSidedUpper,
  clopperPearsonTwoSided,
  buildExactCorpusStatsReport,
  type ConfidenceTier,
  type SplitScope,
  type ExactBinomialInterval,
  type ExactOneSidedUpperBound,
  type DimensionStatsEntry,
  type SplitStatsSummary,
  type GeneralizationGapSummary,
  type ExactCorpusStatsReport,
} from './stats-reporter.js';
