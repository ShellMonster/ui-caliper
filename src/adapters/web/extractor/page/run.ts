import { round2 } from '../../page-shared/realm.js';
import type {
  CurrentDomExtractResult,
  ExtractVisualAtomsOptions,
  ExtractVisualAtomsV2Options,
  WireV2DomExtractResult,
} from '../wire/types.js';
import { createExtractorContext } from './context.js';
import { projectAtoms } from './project/atom.js';
import { createSvgReader } from './read/svg.js';
import { createTextReader } from './read/text.js';
import { resolveExtractionRoot } from './root.js';
import { sampleDom } from './sample.js';
import { collectPageSignals } from './signals/page.js';
import { collectWebTargets } from './targets.js';
import {
  buildEmptyV2Envelope,
  buildV2EnvelopeFromUnifiedWalk,
  createSharedCoverageBudget,
  createV2DomCollector,
  finishV2Envelope,
  maybeScopeToSideDrawerModal,
} from './v2-collect.js';
import { resolveVisibility } from './visibility/cull.js';

function isV2Options(
  options: ExtractVisualAtomsOptions | ExtractVisualAtomsV2Options,
): options is ExtractVisualAtomsV2Options {
  return (options as { readonly wireVersion?: unknown }).wireVersion === 2;
}

export function extractVisualAtomsInBrowser(
  options: ExtractVisualAtomsOptions | ExtractVisualAtomsV2Options = {},
): CurrentDomExtractResult | WireV2DomExtractResult | string {
  const v2 = isV2Options(options);
  const ctx = createExtractorContext(options);
  const earlyEmpty = resolveExtractionRoot(ctx);
  if (earlyEmpty) {
    if (v2) {
      return finishV2Envelope(options, buildEmptyV2Envelope(options, earlyEmpty));
    }
    return ctx.finish(earlyEmpty);
  }

  const coverageBudget = v2 ? createSharedCoverageBudget() : undefined;
  const modalScope =
    v2 && options.includeCoverage === true && coverageBudget
      ? maybeScopeToSideDrawerModal(ctx, coverageBudget)
      : { scopedToModal: false, modalKind: 'none' as const, hasBackdrop: false };
  const v2Collector =
    v2 && coverageBudget
      ? createV2DomCollector(
          coverageBudget,
          options.includeCoverage === true,
          options.includeWorkspace === true,
        )
      : undefined;

  const svg = createSvgReader(ctx);
  const textReader = createTextReader(ctx);
  const sample = sampleDom(ctx, svg, textReader, v2Collector);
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

  const capture: CurrentDomExtractResult = {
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
      samplingTruncated: sample.stats.samplingTruncated,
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
  };

  if (!v2 || !v2Collector || !coverageBudget) {
    return ctx.finish(capture);
  }

  const envelope = buildV2EnvelopeFromUnifiedWalk({
    ctx,
    options,
    capture,
    collector: v2Collector,
    budget: coverageBudget,
    modalScope,
  });
  return finishV2Envelope(options, envelope);
}
