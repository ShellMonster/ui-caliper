import type { RailGridAnalysis } from './types/analysis.js';
import { assemblePipelineAnalysis, buildAnalysisCoverage } from './pipeline/assemble.js';
import { preparePipelineInput, type CoreAtomAnalysisInput } from './pipeline/prepare.js';
import { runL0Stages } from './pipeline/run-l0.js';
import { runStandardsStage } from './pipeline/standards.js';

export type { CoreAtomAnalysisInput };

/**
 * Shared platform-agnostic core analysis helper used by BOTH the Web browser adapter
 * and the native iOS/Android snapshot pipeline so rail + spacing + optical rules stay 100% consistent.
 */
export function analyzeAtomsAndOptical(input: CoreAtomAnalysisInput): RailGridAnalysis {
  const prepared = preparePipelineInput(input);
  const l0 = runL0Stages(prepared);
  const coverage = buildAnalysisCoverage(prepared, l0);
  const standards = runStandardsStage(prepared, l0, coverage, l0.analysis.findings);
  return assemblePipelineAnalysis(prepared, l0, coverage, standards);
}
