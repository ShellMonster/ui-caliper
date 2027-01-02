import { analyzeDomLayoutRules } from '../rules/dom/analyze.js';
import { resolveVisibleRect } from '../evidence/bounds.js';
import { isOpticalCardCandidate, isOpticalControlCandidate } from '../evidence/eligibility.js';
import { buildOpticalOcclusionSkip } from '../evidence/occlusion.js';
import type { ResolvedSafeArea } from '../evidence/safe-area.js';
import { analyzeLayerAnchorRules, validatePopoverLayerRuleOptions } from '../layer-rules.js';
import { analyzePillOpticalAlignment, type PillOpticalMeasurement } from '../optical/analyze.js';
import { validateIconTextHint } from '../optical/icon-contact.js';
import { hasVisualOverlapInk } from '../optical/overlap.js';
import { retainCanonicalAtoms } from '../order.js';
import { analyzeRailGrid } from '../rails/analyze.js';
import { mergeAdditionalFindings } from '../rails/score.js';
import { RULE_CATALOG } from '../rule-catalog.js';
import { analyzeSpacingAndGeometry } from '../rules/spacing/analyze.js';
import { buildFrameAtomSpatialIndex } from '../rules/spacing/context.js';
import { analyzeTypographyRules } from '../rules/typography/run.js';
import { readOwnDataPropOrThrow } from '../typography-roles.js';
import type { RailGridAnalysis } from '../types/analysis.js';
import type { VisualAtom } from '../types/atom.js';
import type { LayoutFinding } from '../types/l0/finding.js';
import type { TruncationDiagnostics } from '../types/l0/metrics.js';
import type { RailGridResult } from '../types/l0/rail.js';
import type { OpticalDisabledReason, OpticalOcclusionSkip } from '../types/paint.js';
import type { TypographyCoverage, TypographySample, TypographyUnit } from '../types/typography.js';
import { mergeSafeAreaInsets, type PreparedPipelineContext } from './prepare.js';

export interface L0StageResult {
  readonly rawAnalysis: RailGridResult;
  readonly analysis: RailGridAnalysis;
  readonly retainedAtoms: readonly VisualAtom[];
  readonly totalAnalysisMs: number;
  readonly spacingExecuted: boolean;
  readonly spacingTruncation?: TruncationDiagnostics;
  readonly domRulesApplicable: boolean;
  readonly domRulesExecuted: boolean;
  readonly domTruncation?: TruncationDiagnostics;
  readonly mergedFindingsDropped: number;
  readonly resolvedSafeArea: ResolvedSafeArea;
  readonly typographySamples: readonly TypographySample[];
  readonly typographyCoverage: TypographyCoverage;
  readonly optical: {
    readonly executed: boolean;
    readonly disabledReason?: OpticalDisabledReason;
    readonly occlusionCount?: number;
    readonly occlusionLimit?: number;
    readonly occlusionPropagationRefs?: number;
    readonly occlusionPropagationBudget?: number;
    readonly eligible: number;
    readonly evaluable: number;
    readonly evaluated: number;
    readonly insufficientEvidence: number;
    readonly skippedTruncated: number;
    readonly occludedAtoms: readonly OpticalOcclusionSkip[];
    readonly probedOpticalAtomIds?: readonly string[];
    readonly contrastPassedAtomIds?: readonly string[];
    readonly measurements?: readonly PillOpticalMeasurement[];
  };
}

/**
 * Runs all L0 defect stages in exact §4.1 order:
 *   rails -> spacing (+ pixel overlap ink verification) -> DOM/shared geometry -> optical -> layer.
 */
export function runL0Stages(ctx: PreparedPipelineContext): L0StageResult {
  const {
    input,
    platform,
    unit,
    lang,
    scaleFactor,
    occlusionIndex,
    opticalOcclusionOverflow,
    stats,
    preRetainedAtoms,
  } = ctx;

  const rawAnalysis = analyzeRailGrid(
    input.atoms,
    input.viewport,
    {
      ...input.analyzerOptions,
      lang,
    },
    {
      prevalidated: true,
      ...(preRetainedAtoms
        ? { canonicalAtoms: preRetainedAtoms, rawAtomCount: input.atoms.length }
        : {}),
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
                    ...(spacing.visitBudget ? { visitBudget: spacing.visitBudget } : {}),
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
                    (f.subject.controlTag === 'icon-button' ||
                      f.anchor.controlTag === 'icon-button')))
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

  const domRulesApplicable =
    RULE_CATALOG['horizontal-page-overflow'].applicablePlatforms.includes(platform);
  const domRulesExecuted = domRulesApplicable && (input.analyzerOptions?.enableDomRules ?? true);
  const sharedGeometry =
    !domRulesApplicable && spacingExecuted && input.pageMeta
      ? {
          containerOverflows: RULE_CATALOG[
            'content-clipped-or-overflow'
          ].applicablePlatforms.includes(platform)
            ? input.pageMeta.containerOverflows
            : undefined,
          occludedControls: RULE_CATALOG['element-overlap'].applicablePlatforms.includes(platform)
            ? input.pageMeta.occludedControls
            : undefined,
        }
      : undefined;
  if (
    domRulesExecuted ||
    sharedGeometry?.containerOverflows?.length ||
    sharedGeometry?.occludedControls?.length
  ) {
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
  let opticalPropagationRefs: number | undefined;
  let opticalPropagationBudget: number | undefined;
  let opticalEvaluable = 0;
  let opticalEvaluated = 0;
  let opticalInsufficientEvidence = 0;
  let opticalSkippedTruncated = 0;
  const probedOpticalAtomIds = input.stats?.probedOpticalAtomIds;
  let contrastPassedAtomIds: readonly string[] | undefined;
  let opticalMeasurements: readonly PillOpticalMeasurement[] | undefined;

  if (opticalRequested && input.decodedScreenshot && !opticalOcclusionOverflow) {
    opticalExecuted = true;
    const opticalStart = performance.now();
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
        const clampedRatio = Math.max(
          0,
          Math.min(1, Math.round(atom.opticalOccludedRatio * 10000) / 10000),
        );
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
    const opticalTimeMs = Math.round((performance.now() - opticalStart) * 100) / 100;
    totalAnalysisMs = Math.round((totalAnalysisMs + opticalTimeMs) * 100) / 100;
    contrastPassedAtomIds = optical.contrastPassedAtomIds;
    opticalMeasurements = optical.measurements;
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
    } else if (opticalOcclusionOverflow?.scope === 'sibling-propagation') {
      opticalDisabledReason = 'occlusion-propagation-budget-exceeded';
      opticalPropagationRefs = opticalOcclusionOverflow.count;
      opticalPropagationBudget = opticalOcclusionOverflow.limit;
    } else {
      opticalDisabledReason = 'occlusion-limit-exceeded';
      opticalOcclusionCount = opticalOcclusionOverflow?.count;
      opticalOcclusionLimit = opticalOcclusionOverflow?.limit;
    }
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

  const typoStart = performance.now();
  const rawTypographySamples = readOwnDataPropOrThrow<readonly TypographySample[] | undefined>(
    input,
    'typographySamples',
    'input.typographySamples',
  );
  const rawTypographyTruncated = readOwnDataPropOrThrow<boolean | undefined>(
    input,
    'typographyTruncated',
    'input.typographyTruncated',
  );
  const typoRes = analyzeTypographyRules({
    retainedAtoms,
    ...(rawTypographySamples !== undefined ? { typographySamples: rawTypographySamples } : {}),
    ...(rawTypographyTruncated !== undefined ? { typographyTruncated: rawTypographyTruncated } : {}),
    platform,
    unit: unit as TypographyUnit,
    lang,
    viewportWidth: input.viewport.width,
    viewportHeight: input.viewport.height,
    scopeId: input.scopeId ?? input.extendedContext?.scopes[0]?.id ?? 'doc:0',
    probeVerdictsOut: input.probeVerdictsOut,
  });
  totalAnalysisMs = Math.round((totalAnalysisMs + (performance.now() - typoStart)) * 100) / 100;
  if (typoRes.findings.length > 0) {
    merge(typoRes.findings);
  }

  return {
    rawAnalysis,
    analysis,
    retainedAtoms,
    totalAnalysisMs,
    spacingExecuted,
    spacingTruncation,
    domRulesApplicable,
    domRulesExecuted,
    domTruncation,
    mergedFindingsDropped,
    resolvedSafeArea,
    typographySamples: typoRes.samples,
    typographyCoverage: typoRes.coverage,
    optical: {
      executed: opticalExecuted,
      disabledReason: opticalDisabledReason,
      occlusionCount: opticalOcclusionCount,
      occlusionLimit: opticalOcclusionLimit,
      occlusionPropagationRefs: opticalPropagationRefs,
      occlusionPropagationBudget: opticalPropagationBudget,
      eligible: eligibleOpticalCount,
      evaluable: opticalEvaluable,
      evaluated: opticalEvaluated,
      insufficientEvidence: opticalInsufficientEvidence,
      skippedTruncated: opticalSkippedTruncated,
      occludedAtoms,
      probedOpticalAtomIds,
      contrastPassedAtomIds,
      measurements: opticalMeasurements,
    },
  };
}
