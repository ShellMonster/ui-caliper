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

function parseWireVersion(
  options: ExtractVisualAtomsOptions | ExtractVisualAtomsV2Options,
): 1 | 2 {
  const raw = (options as { readonly wireVersion?: unknown }).wireVersion;
  if (raw === undefined || raw === 1) return 1;
  if (raw === 2) return 2;
  throw new RangeError(
    `Unsupported wireVersion: expected 1 or 2, got ${typeof raw === 'number' || typeof raw === 'string' ? String(raw) : typeof raw}`,
  );
}

export function extractVisualAtomsInBrowser(
  options: ExtractVisualAtomsOptions | ExtractVisualAtomsV2Options = {},
): CurrentDomExtractResult | WireV2DomExtractResult | string {
  const v2 = parseWireVersion(options) === 2;
  const v2Options = v2 ? (options as ExtractVisualAtomsV2Options) : undefined;
  const ctx = createExtractorContext(options);
  const earlyEmpty = resolveExtractionRoot(ctx);
  if (earlyEmpty) {
    if (v2Options) {
      return finishV2Envelope(v2Options, buildEmptyV2Envelope(v2Options, earlyEmpty));
    }
    return ctx.finish(earlyEmpty);
  }

  const coverageBudget = v2Options ? createSharedCoverageBudget() : undefined;
  const modalScope =
    v2Options && v2Options.includeCoverage === true && coverageBudget
      ? maybeScopeToSideDrawerModal(ctx, coverageBudget)
      : { scopedToModal: false, modalKind: 'none' as const, hasBackdrop: false };
  const v2Collector =
    v2Options && coverageBudget
      ? createV2DomCollector(
          coverageBudget,
          v2Options.includeCoverage === true,
          v2Options.includeWorkspace === true || v2Options.includeStyles === true,
          ctx.maxDomNodesVisited,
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

  if (!v2Options || !v2Collector || !coverageBudget) {
    return ctx.finish(capture);
  }

  const envelope = buildV2EnvelopeFromUnifiedWalk({
    ctx,
    options: v2Options,
    capture,
    collector: v2Collector,
    budget: coverageBudget,
    modalScope,
  });
  return finishV2Envelope(v2Options, envelope);
}
