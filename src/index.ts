import { analyzeRailGrid as analyzeRailGridCore } from './core/rails/analyze.js';
import { buildOverlayDto as buildOverlayDtoCore } from './core/rails/overlay-dto.js';
import { mergeAdditionalFindings as mergeAdditionalFindingsCore } from './core/rails/score.js';
import type { RailGridAnalysis } from './core/types/analysis.js';
import type { VisualAtom } from './core/types/atom.js';
import type { CoordUnit } from './core/types/base.js';
import type { AnalyzerOptions } from './core/types/config.js';
import type { LayoutFinding } from './core/types/l0/finding.js';
import type { OverlayDto } from './core/types/l0/overlay.js';
import type { LayerMeta } from './core/types/scope.js';

// ---------------------------------------------------------------------------
// Core Platform-Agnostic Engines (zero DOM / browser / mobile SDK dependencies)
// ---------------------------------------------------------------------------
export * from './core/types/base.js';
export type {
  AtomBoundsEvidence,
  BodyMargins,
  BoxRect,
  CropRect,
  GeometryEvidenceSource,
  LayoutMargins,
  SafeAreaEdgeCoverage,
  SafeAreaEvidenceSource,
  SafeAreaInsets,
  SnapshotSafeArea,
} from './core/types/bounds.js';
export type { LayerAnchorMeta, LayerMeta, ObservationScope } from './core/types/scope.js';
export * from './core/types/atom.js';
export * from './core/types/typography.js';
export * from './core/types/signals.js';
export type {
  OpticalDisabledReason,
  OpticalOcclusionOverflow,
  OpticalOcclusionSkip,
  PaintRef,
  PixelDemand,
  Witness,
} from './core/types/paint.js';
export type {
  ObservationKey,
  ReadState,
  UnscorableReason,
} from './core/types/observation.js';
export * from './core/types/evidence.js';
export * from './core/types/config.js';
export * from './core/types/analysis.js';
export * from './core/types/scan.js';
export * from './core/types/l0/finding.js';
export type {
  CssRootCauseHint,
  CssRootCausePatternId,
  ProbeVerdict,
} from './core/types/l0/extensions.js';
export type {
  AlignmentStatus,
  AtomDecision,
  EdgeBinding,
  EdgeEvaluation,
  PixelRail,
} from './core/types/l0/rail.js';
export type { GridMetrics, PerfStats, TruncationDiagnostics } from './core/types/l0/metrics.js';
export type { PopoverLayerRuleOptions } from './core/types/l0/options.js';
export * from './core/types/l0/overlay.js';
export * from './core/types/l1/guideline.js';
export type { FocusReadabilityReferenceItem } from './core/types/l1/focus.js';
export * from './core/types/l2/spec.js';
export type {
  ControlHeightConventionRule,
  DarkSurfaceSlotConventionRule,
  DesignTokenSet,
  EdgeToEdgeSurfaceConventionRule,
  EqualWidthGroupConventionRule,
  MaxTextLinesConventionRule,
  PassedSpecProof,
  SafeAreaEdgeName,
  SiblingSpacingConventionRule,
  TokenMetric,
  TokenViolation,
} from './core/types/l2/tokens.js';
export type {
  ConventionViolation,
  SiteConventionsSpec,
  TokensV2Violation,
} from './core/tokens/v2/types.js';
export type {
  AdvisoryItemBase,
  AdvisoryProfile,
  AdvisoryResult,
  AiSlopSignal,
  AiSlopSignalId,
  CraftAdvisoryId,
  SurfaceKind,
} from './core/types/l3/advisory.js';
export type {
  ConsistencyColorScheme,
  ConsistencyControlState,
  ConsistencyLayerKind,
  CrossViewActionBarObservation,
  CrossViewConsistencyOptions,
  CrossViewConsistencyResult,
  CrossViewObservation,
  CrossViewTypographyAdvisory,
  CrossViewTypographyBucketSummary,
  CrossViewTypographyObservation,
  TypographyViewportBucket,
} from './core/advisories/types.js';
export type { StateComparisonResult } from './core/dynamic/compare.js';
export {
  MAX_THEME_SWITCH_TARGETS,
  compareThemeSwitch,
} from './core/dynamic/theme-regression.js';
export type {
  ThemeStateSnapshot,
  ThemeStateTargetSummary,
  ThemeSwitchClassification,
  ThemeSwitchComparison,
  ThemeSwitchRegressionInput,
  ThemeSwitchTargetFinding,
} from './core/dynamic/theme-regression.js';
export {
  MAX_ANCHOR_STABILITY_TARGETS,
  compareAnchorStability,
} from './core/dynamic/anchor-stability.js';
export type {
  AnchorDriftClassification,
  AnchorDriftItem,
  AnchorEdgeMode,
  AnchorLandmark,
  AnchorScenario,
  AnchorStabilityComparison,
  AnchorStateSnapshot,
  AnchorTargetRole,
  AnchorTargetSnapshot,
  CompareAnchorStabilityInput,
} from './core/dynamic/anchor-stability.js';
export {
  MAX_GLARE_ROIS,
  MAX_GLARE_ROI_DIM_PX,
  MAX_GLARE_TOTAL_PIXELS,
  analyzeDarkSurfaceGlare,
} from './core/optical/dark-surface-glare.js';
export type { AnalyzeDarkSurfaceGlareInput } from './core/optical/dark-surface-glare.js';
export type {
  DarkSurfaceGlarePatch,
  DarkSurfaceGlareResult,
  DarkSurfaceGlareSkipReason,
} from './core/types/glare.js';
export {
  detectSweepNarrowDegradations,
  detectSweepTypographyScaling,
  analyzeResponsiveSweep,
} from './core/dynamic/sweep.js';
export type {
  CrossBreakpointTypographyFinding,
  ResponsiveSweepAnalysis,
  SweepAtomSummary,
  SweepCollisionPair,
  SweepNarrowDegradation,
  SweepWidthSummary,
} from './core/dynamic/sweep.js';
export { GUIDELINE_CATALOG, GUIDELINE_PROFILES } from './core/guideline-catalog.js';
export { measureBodyMargins, validateGuidelineProfile } from './core/guidelines.js';
export { parseLayoutSpec } from './core/tokens/v2/validate.js';
export { parseDtcgTokens } from './core/tokens/v2/dtcg.js';
export type { ParsedDtcgTokens, ResolvedDtcgToken } from './core/tokens/v2/dtcg.js';
export { analyzeCrossViewConsistency } from './core/advisories/consistency.js';
export {
  MAX_CONSISTENCY_OBSERVATIONS,
  applyBenjaminiHochberg,
} from './core/advisories/bh-consensus.js';
export {
  MAX_TYPOGRAPHY_CROSS_VIEW_OBSERVATIONS,
  analyzeCrossViewTypographyConsistency,
  buildCrossViewTypographyObservations,
  classifyTypographyViewportBucket,
  parseCrossViewObservation,
} from './core/advisories/consistency-typography.js';
export {
  MAX_TYPOGRAPHY_SAMPLES,
  classifyTextScript,
  classifyTypographyRole,
} from './core/typography-roles.js';
export { analyzeTypographyRules } from './core/rules/typography/run.js';
export {
  CORE_FINDING_RULES,
  EXTENDED_ONLY_FINDING_RULES,
  FINDING_RULES,
  RULE_CATALOG,
} from './core/rule-catalog.js';
export type {
  CoreFindingRule,
  ExtendedOnlyFindingRule,
  RuleDeltaKind,
  RuleDescriptor,
  RuleEvidenceMeasurement,
  RuleLimitationKey,
  RuleTier,
} from './core/rule-catalog.js';
export {
  VIEWPORT_PRESETS,
  parseViewportSpec,
  validateViewportDimensions,
} from './core/geometry.js';
export { buildSparseRails } from './core/rails/cluster.js';
export { computeGridScore } from './core/rails/score.js';
export {
  formatOverlayFindingBadge,
  formatOverlayHudTitle,
} from './core/rails/overlay-dto.js';

export function analyzeRailGrid(
  rawAtoms: readonly VisualAtom[],
  viewport: { readonly width: number; readonly height: number },
  userOptions: AnalyzerOptions = {},
  internalContext?: Parameters<typeof analyzeRailGridCore>[3],
): RailGridAnalysis {
  return analyzeRailGridCore(rawAtoms, viewport, userOptions, internalContext);
}

export function buildOverlayDto(
  analysis: RailGridAnalysis,
  subsetFindings?: readonly LayoutFinding[],
  unit: CoordUnit = 'px',
  layer?: LayerMeta,
): OverlayDto {
  return buildOverlayDtoCore(analysis, subsetFindings, unit, layer);
}

export function mergeAdditionalFindings(
  analysis: RailGridAnalysis,
  extraFindings: readonly LayoutFinding[],
): RailGridAnalysis {
  return mergeAdditionalFindingsCore(analysis, extraFindings);
}
export {
  buildSpatialIndex,
  obbIntersects,
  rectToOrientedQuad,
  sdRoundedBox,
} from './core/spatial-index.js';
export type {
  ObbIntersectionResult,
  OrientedQuad,
  SpatialIndex,
  SpatialItem,
} from './core/spatial-index.js';
export { analyzeSpacingAndGeometry } from './core/rules/spacing/analyze.js';
export type { SpacingAnalysisResult, SpacingRuleOptions } from './core/rules/spacing/context.js';
export { analyzeDomLayoutRules } from './core/rules/dom/analyze.js';
export type { DomRuleAnalysisResult, DomRuleOptions } from './core/rules/dom/analyze.js';
export { normalizeReportLang } from './core/i18n.js';
export {
  analyzeLayerAnchorRules,
  validateBoxRect,
  validatePopoverLayerRuleOptions,
} from './core/layer-rules.js';
export type {
  LayerRuleAnalysisResult,
  NormalizedPopoverLayerRuleOptions,
} from './core/layer-rules.js';
export { planFindingCrops } from './core/crops.js';
export type { CropPlanOptions, PlannedFindingCrop } from './core/crops.js';
export {
  clonePixelImage,
  createPixelImage,
  cropPixelImage,
  decodePng,
  encodePng,
} from './core/png-codec.js';
export type { PixelImage } from './core/png-codec.js';
export { analyzePillOpticalAlignment } from './core/optical/analyze.js';
export { hasVisualOverlapInk } from './core/optical/overlap.js';
export { measurePillOpticalInImage } from './core/optical/measure-pill.js';
export type {
  PillOpticalExecutionStats,
  PillOpticalMeasurement,
  PillOpticalOptions,
  PillOpticalResult,
} from './core/optical/primitives.js';
export {
  drawRedlineOnPixelImage,
  renderFindingCropPngFromImage,
  renderRedlinePngBuffer,
} from './core/offscreen-redline.js';
export type { OffscreenRedlineOptions } from './core/offscreen-redline.js';
export {
  analyzeAtomsAndOptical,
} from './core/pipeline.js';
export type {
  CoreAtomAnalysisInput,
} from './core/pipeline.js';
export {
  resolveHitRect,
  resolveSpatialBounds,
  resolveVisibleRect,
  resolveVisualRect,
  validateAtomBoundsEvidence,
} from './core/evidence/bounds.js';
export type { ResolvedAtomBound } from './core/evidence/bounds.js';
export {
  defaultUnitForPlatform,
  deriveExtractionConfidence,
  formatConfidenceScoreLabel,
  isMobilePlatform,
  validatePlatformKind,
} from './core/evidence/confidence.js';
export {
  MAX_SURFACE_CARDS_CHECKED,
  isOpticalCardCandidate,
  isOpticalControlCandidate,
} from './core/evidence/eligibility.js';
export {
  MAX_OPTICAL_OCCLUSIONS,
  createOpticalOcclusionIndex,
  evaluateOpticalOcclusion,
  validateOpticalOcclusions,
} from './core/evidence/occlusion.js';
export type { OpticalOcclusionCheck, OpticalOcclusionIndex } from './core/evidence/occlusion.js';
export {
  resolveSafeAreaInsets,
  validateSafeAreaInsets,
  validateSnapshotSafeArea,
} from './core/evidence/safe-area.js';
export type { ResolvedSafeArea } from './core/evidence/safe-area.js';

// ---------------------------------------------------------------------------
// Node Runtime Orchestration
// ---------------------------------------------------------------------------
export { analyzeCaptureSnapshot } from './runtime/node-pipeline.js';
export type { SnapshotAnalyzeOptions } from './runtime/node-pipeline.js';
export { writeScanReportFiles } from './runtime/report-writer.js';
export type { WriteReportResult } from './runtime/report-writer.js';

// ---------------------------------------------------------------------------
// Report Generators
// ---------------------------------------------------------------------------
export { buildHtmlReport } from './report/html-report.js';
export type { HtmlReportOptions } from './report/html-report.js';
export {
  describeFinding,
  diffScanFindings,
  formatFindingDelta,
  formatSpacingMeasuredUnit,
  toReportFinding,
} from './report/finding-evidence.js';
export type { FindingEvidence, ReportFinding, FindingChange, ScanDiffOptions } from './report/finding-evidence.js';
export { compareCrossStateViews } from './report/dynamic/cross-state-diff.js';
export type {
  CrossStateAnchorDeclaration,
  CrossStateDiffOptions,
  CrossStateViewDiffResult,
} from './report/dynamic/cross-state-diff.js';
export {
  coverageDisclaimer,
  formatEvidenceSource,
  safePlatformLabel,
  safeUnitLabel,
} from './report/coverage/format.js';
export { summarizeViewCoverage } from './report/coverage/view.js';
export { summarizeReportCoverage } from './report/coverage/report.js';
export type {
  CoverageSummaryNote,
  PlatformDisplayLabel,
  ReportCoverageSummary,
  SafeAreaEdgeSummary,
  ViewCoverageSummary,
} from './report/coverage/format.js';

// ---------------------------------------------------------------------------
// Platform Adapters (Web / Browser, Native Android, Native iOS)
// ---------------------------------------------------------------------------
export { extractVisualAtomsInBrowser } from './adapters/web/programs/extractVisualAtomsInBrowser.js';
export type {
  DomExtractOptions,
  DomExtractResult,
} from './adapters/web/extractor/wire/types.js';
export { renderRailCanvasOverlayInBrowser } from './adapters/web/programs/renderRailCanvasOverlayInBrowser.js';
export { clearRailCanvasOverlayInBrowser } from './adapters/web/programs/clearRailCanvasOverlayInBrowser.js';
export type { OverlayRenderOptions, OverlayRenderPayload } from './adapters/web/redline/types.js';
export { UI_CALIPER_VERSION } from './core/version.js';
export { analyzeOpenPage, scanUrls } from './adapters/web/browser.js';
export type {
  LayerInteractionStep,
  ScanTargetOptions,
} from './adapters/web/browser.js';
export {
  buildThemeStateSnapshotFromFrame,
  runThemeSwitchProbe,
} from './adapters/web/dynamic/theme-switch.js';
export type {
  RunThemeSwitchProbeOptions,
  ThemeSwitchProbeRunResult,
} from './adapters/web/dynamic/theme-switch.js';
export { runDevAndScan } from './adapters/web/dev-runner.js';
export type { DevScanOptions } from './adapters/web/dev-runner.js';

export { captureAndroidDevice, captureAndroidDeviceSnapshots } from './adapters/android/adb.js';
export { parseAndroidUiAutomatorXml } from './adapters/android/extract.js';
export { parseAndroidLayersFromXml } from './adapters/android/layers.js';
export { loadAndroidDumpSnapshot, loadAndroidDumpSnapshots } from './adapters/android/offline.js';
export type {
  AndroidCaptureOptions,
  AndroidLayerParseResult,
  AndroidParseOptions,
  AndroidParseResult,
} from './adapters/android/types.js';
export { captureIosDevice, captureIosDeviceSnapshots } from './adapters/ios/drivers.js';
export { parseIosAccessibilityTree } from './adapters/ios/extract.js';
export { parseIosLayersFromTree } from './adapters/ios/layers.js';
export { loadIosDumpSnapshot, loadIosDumpSnapshots } from './adapters/ios/offline.js';
export type {
  IosCaptureOptions,
  IosLayerParseResult,
  IosParseOptions,
  IosParseResult,
} from './adapters/ios/types.js';
export { scanMobileTarget } from './adapters/mobile.js';
export type { MobileExtraLayerInput, MobileScanOptions } from './adapters/mobile.js';
export {
  MACOS_CAPTURE_SCHEMA_VERSION,
  MACOS_PLATFORM,
  MACOS_UNIT,
  MacOSCaptureAdapterError,
  adaptMacOSCaptureResponse,
  buildMacOSSnapshot,
  extractMacOSAtoms,
  loadMacOSOfflineSnapshot,
  parseMacOSCaptureResponse,
  validateExplicitMacOSScreenshotPng,
} from './adapters/macos/index.js';
export type {
  MacOSAdaptOptions,
  MacOSAdaptResult,
  MacOSAdapterErrorCode,
  MacOSCaptureError,
  MacOSCaptureErrorCode,
  MacOSCaptureResponse,
  MacOSCaptureSnapshot,
  MacOSCaptureWarning,
  MacOSOfflineLoadOptions,
  MacOSParseProtocolOptions,
  MacOSPermissionStatus,
  MacOSSnapshotEvidence,
  MacOSTruncationEvidence,
  ValidatedMacOSScreenshot,
} from './adapters/macos/index.js';
export {
  checkMacOSToolchain,
  formatMacOSCaptureErrorGuidance,
  scanMacOSWindow,
} from './adapters/macos/scan.js';
export type {
  MacOSAnalyzerOptions,
  MacOSScanOptions,
  MacOSScanOutcome,
  MacOSSpacingOptions,
  MacOSToolchainDiagnostics,
} from './adapters/macos/scan.js';

// ---------------------------------------------------------------------------
// Interfaces (MCP & Diagnostics)
// ---------------------------------------------------------------------------
export { runDoctor } from './interfaces/mcp/doctor.js';
export type { DoctorCheckResult, MobileToolchainDiagnostics } from './interfaces/mcp/doctor.js';
export { handleMcpJsonRpc } from './interfaces/mcp/handlers.js';
export { startStdioMcpServer } from './interfaces/mcp/stdio.js';
