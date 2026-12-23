import { analyzeLayoutStandards } from '../guidelines.js';
import type { AnalysisCoverage } from '../types/evidence.js';
import type { LayoutFinding } from '../types/l0/finding.js';
import { mergeSafeAreaInsets, type PreparedPipelineContext } from './prepare.js';
import type { L0StageResult } from './run-l0.js';

export type StandardsStageResult = ReturnType<typeof analyzeLayoutStandards>;

/**
 * Runs independent L1 (`guidelines`) and L2 (`layoutSpec`) standards evaluation
 * strictly outside L0 findings/score/gates.
 */
export function runStandardsStage(
  ctx: PreparedPipelineContext,
  l0: L0StageResult,
  coverage: AnalysisCoverage,
  rawL0Findings: readonly LayoutFinding[],
): StandardsStageResult | undefined {
  const { input, platform, unit, lang, samplingTruncated, stats } = ctx;
  const options = input.analyzerOptions;
  if (
    !options ||
    (options.layoutSpec === undefined &&
      (options.guidelines === undefined || options.guidelines === 'off'))
  ) {
    return undefined;
  }

  const snapshot = input.spacingOptions?.snapshotSafeArea ?? input.snapshotSafeArea;
  return analyzeLayoutStandards({
    layoutMargins: input.layoutMargins,
    webTargets: input.webTargets,
    webTargetsTruncated: input.webTargetsTruncated,
    atoms: l0.retainedAtoms,
    viewport: input.viewport,
    platform,
    unit,
    lang,
    pageMeta: input.pageMeta,
    samplingTruncated:
      !!stats.budgetReached ||
      (!!stats.stopReason && stats.stopReason !== 'complete') ||
      (samplingTruncated ??
        Math.max(stats.virtualItemsSampled ?? 0, stats.tableRowsSampled ?? 0) >= 20),
    options,
    coverage,
    findings: rawL0Findings,
    overlay: !!input.layer && input.layer.kind !== 'base',
    safeInsets: mergeSafeAreaInsets(
      snapshot?.source === 'heuristic-default' ? undefined : snapshot?.insets,
      mergeSafeAreaInsets(options.safeAreaInsets, input.spacingOptions?.safeAreaInsets),
    ),
  });
}
