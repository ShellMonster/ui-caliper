import { analyzeRailGrid as analyzeRailGridCore } from './core/rails/analyze.js';
import { buildOverlayDto as buildOverlayDtoCore } from './core/rails/overlay-dto.js';
import { mergeAdditionalFindings as mergeAdditionalFindingsCore } from './core/rails/score.js';
import type { ExtendedRailGridAnalysis, RailGridAnalysis } from './core/types/analysis.js';
import type { VisualAtom } from './core/types/atom.js';
import type { CoordUnit } from './core/types/base.js';
import type { AnalyzerOptions } from './core/types/config.js';
import type { ExtendedLayoutFinding } from './core/types/l0/extensions.js';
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
  AtomFact,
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
  ExtendedLayoutFinding,
  OpticalV2Metrics,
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
export type {
  FocusReadabilityReferenceItem,
  GuidelineAnalysisV2,
} from './core/types/l1/focus.js';
export * from './core/types/l2/spec.js';
export type {
  DesignTokenSet,
  InputLayoutSpec,
  LayoutSpecV2,
  PassedSpecProof,
  TokenMetric,
  TokenViolation,
} from './core/types/l2/tokens.js';
export type {
  ConventionViolation,
  InputSpecDocument,
  LayoutSpecV2Document,
  SiteConventionsSpec,
  TokensV2Violation,
} from './core/tokens/v2/types.js';
export type {
  AdvisoryItemBase,
  AdvisoryMode,
  AdvisoryProfile,
  AdvisoryResult,
  AiSlopSignal,
  AiSlopSignalId,
  CraftAdvisoryId,
  SurfaceKind,
} from './core/types/l3/advisory.js';
export type {
  CrossViewConsistencyOptions,
  CrossViewConsistencyResult,
  CrossViewObservation,
} from './core/advisories/types.js';
export type { StateComparisonResult } from './core/dynamic/compare.js';
export { GUIDELINE_CATALOG, GUIDELINE_PROFILES } from './core/guideline-catalog.js';
export { measureBodyMargins, validateGuidelineProfile, validateLayoutSpec } from './core/guidelines.js';
export { parseInputSpec } from './core/tokens/v2/validate.js';
export { parseDtcgTokens } from './core/tokens/v2/dtcg.js';
export type { ParsedDtcgTokens, ResolvedDtcgToken } from './core/tokens/v2/dtcg.js';
export { analyzeCrossViewConsistency } from './core/advisories/consistency.js';
export {
  ADDED_FINDING_RULES_083,
  EXTENDED_FINDING_RULES,
  EXTENDED_RULE_CATALOG,
  FINDING_RULES,
  RULE_CATALOG,
} from './core/rule-catalog.js';
export type {
  AddedFindingRule083,
  ExtendedFindingRule,
  ExtendedRuleDeltaKind,
  ExtendedRuleDescriptor,
  RuleDeltaKind,
  RuleDescriptor,
  RuleEvidenceMeasurement,
  RuleLimitationKey,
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

export function buildOverlayDto<
  A extends RailGridAnalysis | ExtendedRailGridAnalysis = RailGridAnalysis,
  F extends LayoutFinding | ExtendedLayoutFinding = A['findings'][number],
>(
  analysis: A,
  subsetFindings?: readonly F[],
  unit: CoordUnit = 'px',
  layer?: LayerMeta,
): OverlayDto<F['rule']> {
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
  ExtractVisualAtomsV2Options,
  WireV2DomExtractResult,
} from './adapters/web/extractor/wire/types.js';
export { renderRailCanvasOverlayInBrowser } from './adapters/web/programs/renderRailCanvasOverlayInBrowser.js';
export { clearRailCanvasOverlayInBrowser } from './adapters/web/programs/clearRailCanvasOverlayInBrowser.js';
export type { OverlayRenderOptions, OverlayRenderPayload } from './adapters/web/redline/types.js';
export { analyzeOpenPage, scanPlan, scanUrls } from './adapters/web/browser.js';
export type {
  ExtendedScanRequest,
  LayerInteractionStep,
  ScanPlanResult,
  ScanTargetOptions,
} from './adapters/web/browser.js';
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
