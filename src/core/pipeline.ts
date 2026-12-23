import {
  buildOpticalOcclusionSkip,
  createOpticalOcclusionIndex,
  defaultUnitForPlatform,
  deriveExtractionConfidence,
  isMobilePlatform,
  isOpticalCardCandidate,
  isOpticalControlCandidate,
  resolveVisibleRect,
  validateAtomBoundsEvidence,
  validateOpticalOcclusionOverflow,
  validatePlatformKind,
  validateSafeAreaInsets,
  validateSnapshotSafeArea,
  type ResolvedSafeArea,
} from './capture-evidence.js';
import { analyzeLayoutStandards, validateLayoutMargins } from './guidelines.js';
import { analyzeDomLayoutRules } from './dom-rules.js';
import { normalizeReportLang } from './i18n.js';
import {
  analyzeLayerAnchorRules,
  validatePopoverLayerRuleOptions,
} from './layer-rules.js';
import {
  analyzePillOpticalAlignment,
  hasVisualOverlapInk,
  validateIconTextHint,
  type PillOpticalOptions,
} from './pill-optical.js';
import { retainCanonicalAtoms } from './order.js';
import { RULE_CATALOG } from './rule-catalog.js';
import type { PixelImage } from './png-codec.js';
import {
  analyzeRailGrid,
  mergeAdditionalFindings,
  validateViewportDimensions,
} from './rails.js';
import {
  analyzeSpacingAndGeometry,
  buildFrameAtomSpatialIndex,
  type SpacingRuleOptions,
} from './spacing-rules.js';
import type { RailGridAnalysis } from './types/analysis.js';
import type { VisualAtom } from './types/atom.js';
import type { CoordUnit, ExtractionConfidence, PlatformKind, ReportLang } from './types/base.js';
import type { BoxRect, LayoutMargins, SafeAreaInsets, SnapshotSafeArea } from './types/bounds.js';
import type { AnalyzerOptions } from './types/config.js';
import type { AnalysisCoverage } from './types/evidence.js';
import type { LayoutFinding } from './types/l0/finding.js';
import type { PerfStats, TruncationDiagnostics } from './types/l0/metrics.js';
import type { OpticalDisabledReason, OpticalOcclusionOverflow, OpticalOcclusionSkip } from './types/paint.js';
import type { LayerMeta } from './types/scope.js';
import type { PageDomMeta } from './types/signals.js';

export interface CoreAtomAnalysisInput {
  readonly layoutMargins?: LayoutMargins;
  /** Separately sampled DOM targets, including controls below the visual atom size threshold. */
  readonly webTargets?: readonly VisualAtom[];
  readonly webTargetsTruncated?: boolean;
  readonly atoms: readonly VisualAtom[];
  readonly viewport: { readonly width: number; readonly height: number };
  readonly platform?: PlatformKind;
  readonly unit?: CoordUnit;
  readonly scaleFactor?: number;
  readonly layer?: LayerMeta;
  readonly pageMeta?: PageDomMeta;
  /** Measured or adapter-supplied safe-area insets from `CaptureSnapshot.safeArea` (lower priority than explicit config). */
  readonly snapshotSafeArea?: SnapshotSafeArea;
  /** Same-layer viewport logical rects occluding this layer's screenshot pixels. */
  readonly opticalOcclusions?: readonly BoxRect[];
  /**
   * Conservative per-layer fallback signal emitted by native adapters when generated occlusion
   * masks exceed `MAX_OPTICAL_OCCLUSIONS`: skips pixel sampling and pixel overlap suppression
   * for this layer while preserving geometry checks.
   */
  readonly opticalOcclusionOverflow?: OpticalOcclusionOverflow;
  readonly lang?: ReportLang;
  readonly stats?: Partial<PerfStats>;
  readonly decodedScreenshot?: PixelImage;
  readonly analyzerOptions?: AnalyzerOptions;
  readonly spacingOptions?: SpacingRuleOptions;
  readonly checkPillOptical?: boolean;
  readonly pillOpticalOptions?: PillOpticalOptions;
}

function mergeSafeAreaInsets(
  base?: SafeAreaInsets,
  override?: SafeAreaInsets,
): SafeAreaInsets | undefined {
  if (!base && !override) return undefined;
  return {
    ...(base?.top !== undefined ? { top: base.top } : {}),
    ...(base?.bottom !== undefined ? { bottom: base.bottom } : {}),
    ...(base?.left !== undefined ? { left: base.left } : {}),
    ...(base?.right !== undefined ? { right: base.right } : {}),
    ...(override?.top !== undefined ? { top: override.top } : {}),
    ...(override?.bottom !== undefined ? { bottom: override.bottom } : {}),
    ...(override?.left !== undefined ? { left: override.left } : {}),
    ...(override?.right !== undefined ? { right: override.right } : {}),
  };
}

/**
 * Shared platform-agnostic core analysis helper used by BOTH the Web browser adapter
 * and the native iOS/Android snapshot pipeline so rail + spacing + optical rules stay 100% consistent.
 */
export function analyzeAtomsAndOptical(input: CoreAtomAnalysisInput): RailGridAnalysis {
  validateViewportDimensions(input.viewport);
  if (input.platform !== undefined) {
    validatePlatformKind(input.platform);
  }
  if (input.spacingOptions?.platform !== undefined) {
    validatePlatformKind(input.spacingOptions.platform);
  }
  if (
    input.platform !== undefined &&
    input.spacingOptions?.platform !== undefined &&
    input.platform !== input.spacingOptions.platform
  ) {
    throw new RangeError(
      `Conflicting platform: input.platform ('${input.platform}') does not match spacingOptions.platform ('${input.spacingOptions.platform}')`,
    );
  }
  const platform: PlatformKind = input.platform ?? input.spacingOptions?.platform ?? 'web';
  validatePlatformKind(platform);
  const unit = input.unit ?? defaultUnitForPlatform(platform);
  const lang: ReportLang = normalizeReportLang(input.lang ?? input.analyzerOptions?.lang);
  const scaleFactor = input.scaleFactor ?? 1;
  if (typeof scaleFactor !== 'number' || !Number.isFinite(scaleFactor) || scaleFactor <= 0 || scaleFactor > 10) {
    throw new RangeError(`scaleFactor must be a finite number in (0, 10], got ${String(scaleFactor)}`);
  }
  validateSafeAreaInsets('analyzerOptions.safeAreaInsets', input.analyzerOptions?.safeAreaInsets);
  validateSafeAreaInsets('spacingOptions.safeAreaInsets', input.spacingOptions?.safeAreaInsets);
  if (input.layoutMargins !== undefined) validateLayoutMargins(input.layoutMargins);
  if (input.analyzerOptions?.layoutMargins !== undefined) validateLayoutMargins(input.analyzerOptions.layoutMargins);
  validateSnapshotSafeArea(input.snapshotSafeArea);
  validateSnapshotSafeArea(input.spacingOptions?.snapshotSafeArea);
  const occlusionIndex = createOpticalOcclusionIndex(input.opticalOcclusions);
  const opticalOcclusionOverflow = validateOpticalOcclusionOverflow(
    input.opticalOcclusionOverflow,
    input.opticalOcclusions,
  );
  if (!Array.isArray(input.atoms)) {
    throw new TypeError('atoms must be an array of VisualAtom');
  }
  let hasLayoutHints = false;
  for (const atom of input.atoms) {
    validateAtomBoundsEvidence(atom);
    if (atom.role !== undefined || atom.horizontalScroll !== undefined) hasLayoutHints = true;
  }

  // Keep candidate completeness separate from T0 extraction confidence and telemetry.
  const { samplingTruncated, ...stats } = input.stats ?? {};
  const rawMaxAtoms = input.analyzerOptions?.maxAtoms ?? 1200;
  const preRetainedAtoms =
    typeof rawMaxAtoms === 'number' &&
    Number.isFinite(rawMaxAtoms) &&
    rawMaxAtoms >= 1 &&
    rawMaxAtoms <= 5000
      ? retainCanonicalAtoms(input.atoms, Math.floor(rawMaxAtoms))
      : undefined;
  const rawAnalysis = analyzeRailGrid(
    input.atoms,
    input.viewport,
    {
      ...input.analyzerOptions,
      lang,
    },
    {
      prevalidated: true,
      ...(preRetainedAtoms ? { canonicalAtoms: preRetainedAtoms, rawAtomCount: input.atoms.length } : {}),
    },
  );
  const retainedAtoms = preRetainedAtoms ?? retainCanonicalAtoms(input.atoms, 1200);
  let totalAnalysisMs = rawAnalysis.perf.analysisTimeMs;
  const resolvedWatermarksIsolated =
    input.pageMeta?.watermarksIsolated ?? input.stats?.watermarksIsolated;
  let analysis: RailGridAnalysis = {
    ...rawAnalysis,
    perf: {
      ...rawAnalysis.perf,
      ...stats,
      ...(rawAnalysis.perf.truncation ? { truncation: rawAnalysis.perf.truncation } : {}),
      atomsExtracted: rawAnalysis.perf.atomsExtracted,
      xRailCount: rawAnalysis.perf.xRailCount,
      yRailCount: rawAnalysis.perf.yRailCount,
      analysisTimeMs: totalAnalysisMs,
      ...(resolvedWatermarksIsolated !== undefined
        ? { watermarksIsolated: resolvedWatermarksIsolated }
        : {}),
    },
  };

  let spacingTruncation: TruncationDiagnostics | undefined;
  let domTruncation: TruncationDiagnostics | undefined;
  let mergedFindingsDropped = 0;
  const merge = (extra: readonly LayoutFinding[]) => {
    const attempted = analysis.findings.length + extra.length;
    analysis = mergeAdditionalFindings(analysis, extra);
    mergedFindingsDropped += attempted - analysis.findings.length;
  };
  const spacingExecuted = input.analyzerOptions?.enableSpacingRules ?? true;
  let resolvedSafeArea: ResolvedSafeArea = {
    applicable: false,
    status: 'not-applicable',
  };

  if (spacingExecuted) {
    const mergedSafeAreaInsets = mergeSafeAreaInsets(
      input.analyzerOptions?.safeAreaInsets,
      input.spacingOptions?.safeAreaInsets,
    );
    const effectiveSpacingMaxAtoms =
      input.spacingOptions?.maxAtoms ?? input.analyzerOptions?.maxAtoms ?? 1200;
    const reuseCanonicalForSpacing = retainedAtoms.length <= effectiveSpacingMaxAtoms;
    const sharedAtomIndex =
      reuseCanonicalForSpacing && retainedAtoms.length >= 2
        ? buildFrameAtomSpatialIndex(retainedAtoms)
        : undefined;
    const spacingRes = analyzeSpacingAndGeometry(
      retainedAtoms,
      input.viewport,
      {
        platform,
        unit,
        lang,
        layerKind: input.layer?.kind,
        hasDockedSidebar: input.pageMeta?.hasDockedSidebar,
        separators: input.pageMeta?.separatorRects,
        maxAtoms: input.analyzerOptions?.maxAtoms,
        gridStepPx: input.analyzerOptions?.gridStepPx,
        minTouchTargetPx: input.analyzerOptions?.minTouchTargetPx,
        snapshotSafeArea: input.snapshotSafeArea,
        ...input.spacingOptions,
        ...(mergedSafeAreaInsets ? { safeAreaInsets: mergedSafeAreaInsets } : {}),
      },
      {
        prevalidated: true,
        ...(reuseCanonicalForSpacing ? { canonicalAtoms: retainedAtoms, sharedAtomIndex } : {}),
      },
    );
    resolvedSafeArea = spacingRes.resolvedSafeArea;
    spacingTruncation = spacingRes.truncation;
    totalAnalysisMs = Math.round((totalAnalysisMs + spacingRes.analysisTimeMs) * 100) / 100;
    if (spacingRes.truncation) {
      const rail = analysis.perf.truncation?.candidates;
      const spacing = spacingRes.truncation.candidates;
      analysis = {
        ...analysis,
        perf: {
          ...analysis.perf,
          truncation: {
            ...spacingRes.truncation,
            ...analysis.perf.truncation,
            ...(rail && spacing
              ? {
                  candidates: {
                    ...rail,
                    spacing,
                    limit: Math.max(rail.limit, spacing.limit),
                    truncatedQueries: rail.truncatedQueries + spacing.truncatedQueries,
                    examined: rail.examined + spacing.examined,
                  },
                }
              : {}),
          },
        },
      };
    }
    if (spacingRes.findings.length > 0) {
      // Pixel-perfect narrow-phase confirmation for heading/text overlaps when a screenshot is available:
      // suppresses empty transparent bounding-box overlaps where zero visible ink collides in the intersection ROI.
      // When the intersection ROI is occluded by a foreground overlay, or when this layer's occlusion mask
      // count exceeded the hard cap, skip untrustworthy pixel suppression and keep the geometric collision finding.
      const filteredSpacing =
        input.decodedScreenshot && !opticalOcclusionOverflow
          ? spacingRes.findings.filter((f) => {
            if (
              f.rule === 'element-overlap' &&
              f.spacingMetrics?.highlightRect &&
              (f.subject.kind === 'heading' ||
                f.anchor.kind === 'heading' ||
                (f.subject.hasDistinctSurface === false &&
                  f.anchor.hasDistinctSurface === false &&
                  (f.subject.controlTag === 'icon-button' || f.anchor.controlTag === 'icon-button')))
            ) {
              if (
                occlusionIndex.count > 0 &&
                occlusionIndex.evaluate(f.spacingMetrics.highlightRect).occluded
              ) {
                return true;
              }
              return hasVisualOverlapInk(
                input.decodedScreenshot!,
                scaleFactor,
                f.spacingMetrics.highlightRect,
              );
            }
            return true;
          })
        : spacingRes.findings;
      if (filteredSpacing.length > 0) {
        merge(filteredSpacing);
      }
    }

    analysis = {
      ...analysis,
      perf: {
        ...analysis.perf,
        gridCandidates: spacingRes.gridCandidates,
        gridItemsChecked: spacingRes.gridItemsChecked,
      },
    };
  }

  const domRulesApplicable = RULE_CATALOG['horizontal-page-overflow'].applicablePlatforms.includes(platform);
  const domRulesExecuted = domRulesApplicable && (input.analyzerOptions?.enableDomRules ?? true);
  // Native adapters also supply measured clipping (e.g. macOS AX) via pageMeta.
  // Forward only shared geometry signals, never Web atom hints or document metrics.
  const sharedGeometry = !domRulesApplicable && spacingExecuted && input.pageMeta ? {
    containerOverflows: RULE_CATALOG['content-clipped-or-overflow'].applicablePlatforms.includes(platform)
      ? input.pageMeta.containerOverflows : undefined,
    occludedControls: RULE_CATALOG['element-overlap'].applicablePlatforms.includes(platform)
      ? input.pageMeta.occludedControls : undefined,
  } : undefined;
  if (domRulesExecuted || sharedGeometry?.containerOverflows?.length || sharedGeometry?.occludedControls?.length) {
    const domRes = analyzeDomLayoutRules(
      domRulesExecuted ? retainedAtoms : [],
      input.viewport,
      domRulesExecuted ? input.pageMeta : sharedGeometry,
      { unit, lang },
    );
    totalAnalysisMs = Math.round((totalAnalysisMs + domRes.analysisTimeMs) * 100) / 100;
    domTruncation = domRes.truncation;
    if (domTruncation) {
      analysis = {
        ...analysis,
        perf: { ...analysis.perf, truncation: { ...domTruncation, ...analysis.perf.truncation } },
      };
    }
    merge(domRes.findings);
  }

  const opticalRequested = input.checkPillOptical ?? true;
  const checkSurfaceBoundary = input.pillOpticalOptions?.checkSurfaceBoundary ?? true;
  const isOpticalCandidate = (atom: VisualAtom): boolean =>
    isOpticalControlCandidate(atom) || (checkSurfaceBoundary && isOpticalCardCandidate(atom));

  let eligibleOpticalCount = 0;
  const occludedAtoms: OpticalOcclusionSkip[] = [];
  let opticalExecuted = false;
  let opticalDisabledReason: OpticalDisabledReason | undefined;
  let opticalOcclusionCount: number | undefined;
  let opticalOcclusionLimit: number | undefined;
  let opticalEvaluable = 0;
  let opticalEvaluated = 0;
  let opticalInsufficientEvidence = 0;
  let opticalSkippedTruncated = 0;
  const probedOpticalAtomIds = input.stats?.probedOpticalAtomIds;
  let contrastPassedAtomIds: readonly string[] | undefined;

  if (opticalRequested && input.decodedScreenshot && !opticalOcclusionOverflow) {
    opticalExecuted = true;
    const unoccludedAtomsForOptical: VisualAtom[] = [];
    for (const atom of retainedAtoms) {
      const isEligible = isOpticalCandidate(atom);
      if (!isEligible) {
        validateIconTextHint(atom.iconTextHint);
        continue;
      }
      eligibleOpticalCount++;
      if (occlusionIndex.count > 0) {
        const occCheck = occlusionIndex.evaluate(resolveVisibleRect(atom).rect);
        if (occCheck.occluded) {
          // Still validate iconTextHint on occluded atoms so malformed evidence is never silently ignored.
          validateIconTextHint(atom.iconTextHint);
          const skip = buildOpticalOcclusionSkip(atom, occCheck);
          if (skip) occludedAtoms.push(skip);
          continue;
        }
      }
      if (
        typeof atom.opticalOccludedRatio === 'number' &&
        Number.isFinite(atom.opticalOccludedRatio) &&
        atom.opticalOccludedRatio >= 0.05
      ) {
        validateIconTextHint(atom.iconTextHint);
        const clampedRatio = Math.max(0, Math.min(1, Math.round(atom.opticalOccludedRatio * 10000) / 10000));
        occludedAtoms.push({
          atomId: atom.id,
          label: atom.label,
          reason: clampedRatio >= 0.9 ? 'occluded-full' : 'occluded-partial',
          occludedRatio: clampedRatio,
        });
        continue;
      }
      unoccludedAtomsForOptical.push(atom);
    }

    const optical = analyzePillOpticalAlignment(
      unoccludedAtomsForOptical,
      input.decodedScreenshot,
      scaleFactor,
      unit,
      { lang, ...input.pillOpticalOptions },
    );
    contrastPassedAtomIds = optical.contrastPassedAtomIds;
    opticalEvaluable = optical.execution.evaluable;
    opticalEvaluated = optical.execution.evaluated;
    opticalInsufficientEvidence = optical.execution.insufficientEvidence;
    opticalSkippedTruncated = optical.execution.skippedTruncated;
    if (optical.findings.length > 0) {
      merge(optical.findings);
    }
  } else {
    if (!opticalRequested) {
      opticalDisabledReason = 'optical-disabled';
    } else if (!input.decodedScreenshot) {
      opticalDisabledReason = 'no-screenshot';
    } else {
      opticalDisabledReason = 'occlusion-limit-exceeded';
      opticalOcclusionCount = opticalOcclusionOverflow?.count;
      opticalOcclusionLimit = opticalOcclusionOverflow?.limit;
    }
    // Skip occlusion evaluation when optical checks do not execute, while still counting
    // eligible atoms and validating malformed snapshot evidence.
    for (const atom of retainedAtoms) {
      if (isOpticalCandidate(atom)) eligibleOpticalCount++;
      validateIconTextHint(atom.iconTextHint);
    }
  }

  validatePopoverLayerRuleOptions(input.analyzerOptions?.popoverRules);
  if (input.layer) {
    const layerRes = analyzeLayerAnchorRules(
      input.layer,
      input.viewport,
      unit,
      input.analyzerOptions?.popoverRules,
      lang,
    );
    totalAnalysisMs = Math.round((totalAnalysisMs + layerRes.analysisTimeMs) * 100) / 100;
    if (layerRes.findings.length > 0) {
      merge(layerRes.findings);
    }
  }

  let withVisualRect = 0;
  let withHitRect = 0;
  let withVisibleRect = 0;
  for (const atom of retainedAtoms) {
    if (atom.visualRect) withVisualRect++;
    if (atom.hitRect) withHitRect++;
    if (atom.visibleRect) withVisibleRect++;
  }

  const domNodesVisited = analysis.perf.domNodesVisited ?? input.stats?.domNodesVisited;
  const confidence = deriveExtractionConfidence(retainedAtoms.length, domNodesVisited ?? 0);
  const extractionConfidence: ExtractionConfidence =
    confidence === 'normal' && input.stats?.budgetReached ? 'low-coverage' : confidence;

  const coverage: AnalysisCoverage = {
    completeCoverageClaimed: false,
    extractionConfidence,
    atoms: {
      ...(input.stats?.stopReason !== undefined ? { stopReason: input.stats.stopReason } : {}),
      ...(input.stats?.budgetReached !== undefined ? { budgetReached: input.stats.budgetReached } : {}),
      collected: input.atoms.length,
      retained: retainedAtoms.length,
      truncated: Math.max(0, input.atoms.length - retainedAtoms.length),
    },
    bounds: {
      withVisualRect,
      withHitRect,
      withVisibleRect,
    },
    geometry: {
      railsExecuted: true,
      spacingExecuted,
      domRulesApplicable,
      domRulesExecuted,
      mobileRulesApplicable: spacingExecuted && isMobilePlatform(platform),
      truncated: Boolean(analysis.perf.truncation || input.stats?.budgetReached),
      ...(analysis.perf.truncation ? {
        truncation: {
          ...(rawAnalysis.perf.truncation ? { rails: rawAnalysis.perf.truncation } : {}),
          ...(spacingTruncation ? { spacing: spacingTruncation } : {}),
          ...(domTruncation ? { dom: domTruncation } : {}),
          ...(mergedFindingsDropped ? { mergedFindingsDropped } : {}),
        },
      } : {}),
    },
    safeArea: {
      applicable: resolvedSafeArea.applicable,
      status: resolvedSafeArea.status,
      ...(resolvedSafeArea.top ? { top: resolvedSafeArea.top } : {}),
      ...(resolvedSafeArea.bottom ? { bottom: resolvedSafeArea.bottom } : {}),
      ...(resolvedSafeArea.left ? { left: resolvedSafeArea.left } : {}),
      ...(resolvedSafeArea.right ? { right: resolvedSafeArea.right } : {}),
    },
    optical: {
      executed: opticalExecuted,
      ...(opticalDisabledReason ? { disabledReason: opticalDisabledReason } : {}),
      ...(opticalOcclusionCount !== undefined ? { occlusionCount: opticalOcclusionCount } : {}),
      ...(opticalOcclusionLimit !== undefined ? { occlusionLimit: opticalOcclusionLimit } : {}),
      eligible: eligibleOpticalCount,
      skippedOccluded: occludedAtoms.length,
      skippedTruncated: opticalSkippedTruncated,
      evaluable: opticalEvaluable,
      evaluated: opticalEvaluated,
      insufficientEvidence: opticalInsufficientEvidence,
      occludedAtoms,
      ...(probedOpticalAtomIds && { probedOpticalAtomIds, contrastPassedAtomIds }),
    },
  };

  // Findings embed full atom objects. Keep new adapter hints out of existing
  // T0 payloads while retaining the original atoms for the independent checks.
  const findingAtom = (atom: VisualAtom): VisualAtom => {
    if (atom.role === undefined && atom.horizontalScroll === undefined) return atom;
    const { role, horizontalScroll, ...geometry } = atom;
    return geometry;
  };
  const result = {
    ...analysis,
    ...(hasLayoutHints && { findings: analysis.findings.map(f => ({
      ...f, subject: findingAtom(f.subject), anchor: findingAtom(f.anchor),
    })) }),
    perf: { ...analysis.perf, analysisTimeMs: totalAnalysisMs },
    coverage,
  };
  const options = input.analyzerOptions;
  if (!options || (options.layoutSpec === undefined && (options.guidelines === undefined || options.guidelines === 'off'))) {
    return result;
  }
  const snapshot = input.spacingOptions?.snapshotSafeArea ?? input.snapshotSafeArea;
  const standards = analyzeLayoutStandards({
    layoutMargins: input.layoutMargins, webTargets: input.webTargets, webTargetsTruncated: input.webTargetsTruncated,
    atoms: retainedAtoms, viewport: input.viewport, platform, unit, lang, pageMeta: input.pageMeta,
    // Legacy snapshots only carried aggregate counts. At the default row limit
    // they cannot distinguish a complete list from an interrupted sample.
    samplingTruncated: !!stats.budgetReached || (!!stats.stopReason && stats.stopReason !== 'complete') ||
      (samplingTruncated ?? Math.max(stats.virtualItemsSampled ?? 0, stats.tableRowsSampled ?? 0) >= 20),
    options, coverage, findings: analysis.findings, overlay: !!input.layer && input.layer.kind !== 'base',
    safeInsets: mergeSafeAreaInsets(
      snapshot?.source === 'heuristic-default' ? undefined : snapshot?.insets,
      mergeSafeAreaInsets(options.safeAreaInsets, input.spacingOptions?.safeAreaInsets),
    ),
  });
  return { ...result, ...standards };
}
