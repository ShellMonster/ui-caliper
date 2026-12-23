import type { ExtendedRailGridAnalysis, RailGridAnalysis } from './types/analysis.js';
import { assemblePipelineAnalysis, buildAnalysisCoverage } from './pipeline/assemble.js';
import { runExtensionsStage } from './pipeline/extensions.js';
import { preparePipelineInput, type CoreAtomAnalysisInput } from './pipeline/prepare.js';
import { runL0Stages } from './pipeline/run-l0.js';
import { runStandardsStage } from './pipeline/standards.js';

export type { CoreAtomAnalysisInput };

/**
 * Shared platform-agnostic core analysis helper used by BOTH the Web browser adapter
 * and the native iOS/Android snapshot pipeline so rail + spacing + optical rules stay 100% consistent.
 */
export function analyzeAtomsAndOptical(
  input: CoreAtomAnalysisInput & { readonly extendedChecks: true },
): ExtendedRailGridAnalysis;
export function analyzeAtomsAndOptical(
  input: CoreAtomAnalysisInput & { readonly opticalV2: true },
): ExtendedRailGridAnalysis;
export function analyzeAtomsAndOptical(
  input: CoreAtomAnalysisInput & { readonly rootCause: true },
): ExtendedRailGridAnalysis;
export function analyzeAtomsAndOptical(
  input: CoreAtomAnalysisInput & { readonly enableComparisons: true },
): ExtendedRailGridAnalysis;
export function analyzeAtomsAndOptical(input: CoreAtomAnalysisInput): RailGridAnalysis;
export function analyzeAtomsAndOptical(
  input: CoreAtomAnalysisInput,
): RailGridAnalysis | ExtendedRailGridAnalysis {
  const prepared = preparePipelineInput(input);
  const l0 = runL0Stages(prepared);
  const coverage = buildAnalysisCoverage(prepared, l0);
  const standards = runStandardsStage(prepared, l0, coverage, l0.analysis.findings);
  const extensions = runExtensionsStage(prepared, l0, standards?.passedProofs);
  return assemblePipelineAnalysis(
    prepared,
    extensions.analysis === l0.analysis ? l0 : { ...l0, analysis: extensions.analysis },
    coverage,
    standards,
    extensions.advisories,
    extensions.comparisons,
    extensions.l1References,
  );
}
