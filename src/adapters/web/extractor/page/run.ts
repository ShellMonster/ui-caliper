import { round2 } from '../../page-shared/realm.js';
import type { CurrentDomExtractResult, ExtractVisualAtomsOptions } from '../wire/types.js';
import { createExtractorContext } from './context.js';
import { projectAtoms } from './project/atom.js';
import { createSvgReader } from './read/svg.js';
import { createTextReader } from './read/text.js';
import { resolveExtractionRoot } from './root.js';
import { sampleDom } from './sample.js';
import { collectPageSignals } from './signals/page.js';
import { collectWebTargets } from './targets.js';
import { resolveVisibility } from './visibility/cull.js';

export function extractVisualAtomsInBrowser(
  options: ExtractVisualAtomsOptions = {},
): CurrentDomExtractResult | string {
  const ctx = createExtractorContext(options);
  const earlyEmpty = resolveExtractionRoot(ctx);
  if (earlyEmpty) return ctx.finish(earlyEmpty);

  const svg = createSvgReader(ctx);
  const textReader = createTextReader(ctx);
  const sample = sampleDom(ctx, svg, textReader);
  const visibility = resolveVisibility(ctx, sample);
  const atoms = projectAtoms(ctx, sample, visibility, textReader);
  const { pageMeta, textNodesScanned, clipScanned } = collectPageSignals(
    ctx,
    sample,
    visibility,
    atoms,
  );
  const { webTargets, webTargetsTruncated, webTargetBudget } = options.includeWebTargets
    ? collectWebTargets(ctx, sample, visibility)
    : { webTargets: undefined, webTargetsTruncated: undefined, webTargetBudget: undefined };

  return ctx.finish({
    viewport: { width: ctx.vw, height: ctx.vh },
    atoms,
    ...(webTargets !== undefined ? { webTargets } : {}),
    ...(webTargetsTruncated ? { webTargetsTruncated: true } : {}),
    ...(webTargetBudget ? { webTargetBudget } : {}),
    ...(visibility.opticalOcclusions.length > 0
      ? { opticalOcclusions: visibility.opticalOcclusions }
      : {}),
    pageMeta,
    stats: {
      domNodesVisited: sample.stats.domNodesVisited,
      prunedSubtrees: sample.stats.prunedSubtrees,
      tableRowsSampled: sample.stats.tableRowsSampled,
      virtualItemsSampled: sample.stats.virtualItemsSampled,
      ...(sample.stats.samplingTruncated ? { samplingTruncated: true } : {}),
      stopReason: sample.stats.stopReason,
      budgetReached: sample.stats.budgetReached,
      probedOpticalAtomIds: visibility.probedOpticalAtomIds,
      candidatesSampled: sample.stats.candidatesSampled,
      supplementalNodesVisited: sample.stats.supplementalNodesVisited,
      supplementalBudgetReached: sample.stats.supplementalBudgetReached,
      signalNodesIndexed: sample.stats.signalNodesIndexed,
      textNodesScanned,
      clipScanned,
      extractTimeMs: round2(performance.now() - ctx.start),
    },
  });
}
