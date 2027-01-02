import type { StateComparisonResult } from '../dynamic/compare.js';
import { deriveExtractionConfidence, isMobilePlatform } from '../evidence/confidence.js';
import { PLATFORM_PROFILES } from '../guideline-catalog.js';
import { MAX_GUIDELINE_ITEMS } from '../target-guidelines.js';
import type { RailGridAnalysis } from '../types/analysis.js';
import type { VisualAtom } from '../types/atom.js';
import type { ExtractionConfidence } from '../types/base.js';
import type { AnalysisCoverage } from '../types/evidence.js';
import type { FocusReadabilityReferenceItem } from '../types/l1/focus.js';
import type { GuidelineAnalysis } from '../types/l1/guideline.js';
import type { AdvisoryResult } from '../types/l3/advisory.js';
import type { PreparedPipelineContext } from './prepare.js';
import type { L0StageResult } from './run-l0.js';
import type { StandardsStageResult } from './standards.js';

/**
 * Builds the `AnalysisCoverage` structure for the completed L0 stages.
 */
export function buildAnalysisCoverage(
  ctx: PreparedPipelineContext,
  l0: L0StageResult,
): AnalysisCoverage {
  const { input, platform, samplingTruncated } = ctx;
  const {
    rawAnalysis,
    analysis,
    retainedAtoms,
    spacingExecuted,
    spacingTruncation,
    domRulesApplicable,
    domRulesExecuted,
    domTruncation,
    mergedFindingsDropped,
    resolvedSafeArea,
    optical,
  } = l0;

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

  return {
    completeCoverageClaimed: false,
    extractionConfidence,
    atoms: {
      ...(input.stats?.stopReason !== undefined ? { stopReason: input.stats.stopReason } : {}),
      ...(input.stats?.budgetReached !== undefined
        ? { budgetReached: input.stats.budgetReached }
        : {}),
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
      truncated: Boolean(
        analysis.perf.truncation || input.stats?.budgetReached || samplingTruncated,
      ),
      ...(analysis.perf.truncation
        ? {
            truncation: {
              ...(rawAnalysis.perf.truncation ? { rails: rawAnalysis.perf.truncation } : {}),
              ...(spacingTruncation ? { spacing: spacingTruncation } : {}),
              ...(domTruncation ? { dom: domTruncation } : {}),
              ...(mergedFindingsDropped ? { mergedFindingsDropped } : {}),
            },
          }
        : {}),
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
      executed: optical.executed,
      ...(optical.disabledReason ? { disabledReason: optical.disabledReason } : {}),
      ...(optical.occlusionCount !== undefined ? { occlusionCount: optical.occlusionCount } : {}),
      ...(optical.occlusionLimit !== undefined ? { occlusionLimit: optical.occlusionLimit } : {}),
      ...(optical.occlusionPropagationRefs !== undefined
        ? { occlusionPropagationRefs: optical.occlusionPropagationRefs }
        : {}),
      ...(optical.occlusionPropagationBudget !== undefined
        ? { occlusionPropagationBudget: optical.occlusionPropagationBudget }
        : {}),
      eligible: optical.eligible,
      skippedOccluded: optical.occludedAtoms.length,
      skippedTruncated: optical.skippedTruncated,
      evaluable: optical.evaluable,
      evaluated: optical.evaluated,
      insufficientEvidence: optical.insufficientEvidence,
      occludedAtoms: optical.occludedAtoms,
      ...(optical.probedOpticalAtomIds && {
        probedOpticalAtomIds: optical.probedOpticalAtomIds,
        contrastPassedAtomIds: optical.contrastPassedAtomIds,
      }),
    },
    ...(input.pageMeta?.healthyImages?.length || input.pageMeta?.imagesTruncated
      ? {
          media: {
            ...(input.pageMeta.healthyImages?.length
              ? { healthyImages: input.pageMeta.healthyImages }
              : {}),
            ...(input.pageMeta.imagesTruncated ? { imagesTruncated: true } : {}),
          },
        }
      : {}),
    typography: l0.typographyCoverage,
  };
}

/**
 * Non-destructively merges opt-in L1 reference items (e.g., focus readability references)
 * into an existing `GuidelineAnalysis`, preserving `profile-mismatch` / `unit-mismatch` skips.
 */
export function mergeL1GuidelineReferences(
  existing: GuidelineAnalysis | undefined,
  platform: keyof typeof PLATFORM_PROFILES,
  l1References: readonly FocusReadabilityReferenceItem[] | undefined,
): GuidelineAnalysis | undefined {
  let guidelinesOut: GuidelineAnalysis | undefined = existing;
  const hasIncompatibleGuidelineProfile =
    guidelinesOut !== undefined &&
    guidelinesOut.state === 'skipped' &&
    (guidelinesOut.skipReason === 'profile-mismatch' ||
      guidelinesOut.skipReason === 'unit-mismatch');
  if (l1References && l1References.length > 0 && !hasIncompatibleGuidelineProfile) {
    if (guidelinesOut) {
      const { skipReason: _staleSkip, ...restGuidelines } = guidelinesOut;
      const mergedItems = [...guidelinesOut.items, ...l1References];
      const overflow = Math.max(0, mergedItems.length - MAX_GUIDELINE_ITEMS);
      guidelinesOut = {
        ...restGuidelines,
        version: 2,
        state: 'measured',
        items: overflow > 0 ? mergedItems.slice(0, MAX_GUIDELINE_ITEMS) : mergedItems,
        coverage: {
          ...guidelinesOut.coverage,
          eligible: guidelinesOut.coverage.eligible + 1,
          evaluated: guidelinesOut.coverage.evaluated + 1,
          truncated: guidelinesOut.coverage.truncated + overflow,
        },
      };
    } else {
      const overflow = Math.max(0, l1References.length - MAX_GUIDELINE_ITEMS);
      guidelinesOut = {
        version: 2,
        profile: PLATFORM_PROFILES[platform],
        state: 'measured',
        items: overflow > 0 ? l1References.slice(0, MAX_GUIDELINE_ITEMS) : [...l1References],
        coverage: {
          eligible: 1,
          evaluated: 1,
          skipped: 0,
          truncated: overflow,
        },
      };
    }
  }
  return guidelinesOut;
}

/**
 * Assembles the final `RailGridAnalysis` from L0 output, coverage,
 * optional L1/L2 standards, dynamic comparisons, and L3 advisories.
 */
export function assemblePipelineAnalysis(
  ctx: PreparedPipelineContext,
  l0: L0StageResult,
  coverage: AnalysisCoverage,
  standards?: StandardsStageResult,
  advisories?: AdvisoryResult,
  comparisons?: StateComparisonResult,
  l1References?: readonly FocusReadabilityReferenceItem[],
  extensionTruncation?:
    | boolean
    | { readonly truncated: boolean; readonly truncatedChannels: readonly string[] },
  extensionMergedFindingsDropped = 0,
  revokedContrastPassAtomIds?: ReadonlySet<string>,
): RailGridAnalysis {
  const { analysis, totalAnalysisMs } = l0;
  const totalMergedDropped = l0.mergedFindingsDropped + extensionMergedFindingsDropped;
  const shouldRevokeOpticalPasses =
    revokedContrastPassAtomIds !== undefined &&
    revokedContrastPassAtomIds.size > 0 &&
    coverage.optical.contrastPassedAtomIds !== undefined &&
    coverage.optical.contrastPassedAtomIds.some((id) => revokedContrastPassAtomIds.has(id));
  const nextOpticalCoverage = shouldRevokeOpticalPasses
    ? {
        ...coverage.optical,
        contrastPassedAtomIds: coverage.optical.contrastPassedAtomIds!.filter(
          (id) => !revokedContrastPassAtomIds!.has(id),
        ),
      }
    : coverage.optical;
  const extensionsCoverage =
    typeof extensionTruncation === 'object' &&
    extensionTruncation !== null &&
    extensionTruncation.truncated
      ? {
          truncated: true,
          truncatedChannels: [...extensionTruncation.truncatedChannels],
        }
      : undefined;
  const forceCoreGeometryTruncated = extensionTruncation === true;
  const needsGeometryUpdate =
    forceCoreGeometryTruncated ||
    extensionMergedFindingsDropped > 0 ||
    Boolean(analysis.perf.truncation && !coverage.geometry.truncated);
  const effectiveCoverage: AnalysisCoverage =
    needsGeometryUpdate || shouldRevokeOpticalPasses || extensionsCoverage !== undefined
      ? {
          ...coverage,
          ...(needsGeometryUpdate
            ? {
                geometry: {
                  ...coverage.geometry,
                  truncated: true,
                  ...(coverage.geometry.truncation || totalMergedDropped > 0
                    ? {
                        truncation: {
                          ...(coverage.geometry.truncation ?? {}),
                          ...(totalMergedDropped > 0
                            ? { mergedFindingsDropped: totalMergedDropped }
                            : {}),
                        },
                      }
                    : {}),
                },
              }
            : {}),
          ...(shouldRevokeOpticalPasses ? { optical: nextOpticalCoverage } : {}),
          ...(extensionsCoverage ? { extensions: extensionsCoverage } : {}),
        }
      : coverage;
  // Findings embed full atom objects. Keep new adapter hints out of existing
  // T0 payloads while retaining the original atoms for the independent checks.
  const findingAtom = (atom: VisualAtom): VisualAtom => {
    if (atom.role === undefined && atom.horizontalScroll === undefined) {
      return atom;
    }
    const { role, horizontalScroll, ...geometry } = atom;
    return geometry;
  };
  const baseResult: RailGridAnalysis = {
    ...analysis,
    ...(ctx.hasLayoutHints && {
      findings: analysis.findings.map((f) => ({
        ...f,
        subject: findingAtom(f.subject),
        anchor: findingAtom(f.anchor),
      })),
    }),
    perf: { ...analysis.perf, analysisTimeMs: totalAnalysisMs },
    coverage: effectiveCoverage,
  };

  const guidelinesOut = mergeL1GuidelineReferences(
    standards?.guidelines,
    ctx.platform,
    l1References,
  );

  return {
    ...baseResult,
    ...(guidelinesOut ? { guidelines: guidelinesOut } : {}),
    ...(standards?.specViolations !== undefined ? { specViolations: standards.specViolations } : {}),
    ...(standards?.specSkips ? { specSkips: standards.specSkips } : {}),
    ...(comparisons ? { comparisons } : {}),
    ...(advisories ? { advisories } : {}),
  };
}
