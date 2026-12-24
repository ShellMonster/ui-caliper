import { assemblePipelineAnalysis, buildAnalysisCoverage } from './pipeline/assemble.js';
import { runExtensionsStage } from './pipeline/extensions.js';
import { preparePipelineInput, type CoreAtomAnalysisInput } from './pipeline/prepare.js';
import { runL0Stages } from './pipeline/run-l0.js';
import { runStandardsStage } from './pipeline/standards.js';
import type { RailGridAnalysis } from './types/analysis.js';

export type { CoreAtomAnalysisInput };

/**
 * Shared platform-agnostic core analysis helper used by BOTH the Web browser adapter
 * and the native iOS/Android/macOS snapshot pipeline so rail + spacing + optical + standards
 * rules stay 100% consistent.
 */
export function analyzeAtomsAndOptical(input: CoreAtomAnalysisInput): RailGridAnalysis {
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
    extensions.geometryTruncated,
  );
}
