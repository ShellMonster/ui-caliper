import { round2 } from '../../page-shared/realm.js';
import type { DomExtractResult } from '../wire/types.js';
import { createExtractorContext, type BrowserExtractOptions } from './context.js';
import {
  attachEmptyExtendedChannels,
  attachExtendedChannelsFromUnifiedWalk,
  createExtraDomCollector,
  createSharedCoverageBudget,
  maybeScopeToSideDrawerModal,
} from './extra-collect.js';
import { projectAtoms } from './project/atom.js';
import { collectTypographySamples } from './project/typography.js';
import { createSvgReader } from './read/svg.js';
import { createTextReader } from './read/text.js';
import { resolveExtractionRoot } from './root.js';
import { sampleDom } from './sample.js';
import { resolveDeclaredScopes } from './scopes.js';
import { collectPageSignals } from './signals/page.js';
import { collectWebTargets } from './targets.js';
import { resolveVisibility } from './visibility/cull.js';

export function extractVisualAtomsInBrowser(
  options: BrowserExtractOptions = {},
): DomExtractResult | string {
  const needsExtended =
    options.includeCoverage === true ||
    options.includeWorkspace === true ||
    options.includeStyles === true ||
    options.includeDynamicStyles === true;
  const ctx = createExtractorContext(options);
  const earlyEmpty = resolveExtractionRoot(ctx);
  if (earlyEmpty) {
    return ctx.finish(
      needsExtended ? attachEmptyExtendedChannels(options, earlyEmpty) : earlyEmpty,
    );
  }

  const coverageBudget = needsExtended ? createSharedCoverageBudget() : undefined;
  const modalScope =
    needsExtended && options.includeCoverage === true && coverageBudget
      ? maybeScopeToSideDrawerModal(ctx, coverageBudget)
      : { scopedToModal: false, modalKind: 'none' as const, hasBackdrop: false };
  const extraCollector =
    needsExtended && coverageBudget
      ? createExtraDomCollector(
          coverageBudget,
          options.includeCoverage === true,
          options.includeWorkspace === true || options.includeStyles === true,
          ctx.maxDomNodesVisited,
        )
      : undefined;

  const scopeIndex = resolveDeclaredScopes(ctx);
  const svg = createSvgReader(ctx);
  const textReader = createTextReader(ctx);
  const sample = sampleDom(ctx, svg, textReader, extraCollector);
  const visibility = resolveVisibility(ctx, sample);
  const atoms = projectAtoms(ctx, sample, visibility, textReader, scopeIndex);
  const { typographySamples, typographyTruncated } = collectTypographySamples(
    ctx,
    sample,
    visibility,
    atoms,
    scopeIndex,
  );
  const { pageMeta, textNodesScanned, clipScanned } = collectPageSignals(
    ctx,
    sample,
    visibility,
    atoms,
    scopeIndex,
  );
  const { webTargets, webTargetsTruncated, webTargetBudget } = options.includeWebTargets
    ? collectWebTargets(ctx, sample, visibility)
    : { webTargets: undefined, webTargetsTruncated: undefined, webTargetBudget: undefined };

  const effectiveTypographyTruncated =
    typographyTruncated ||
    sample.stats.budgetReached ||
    sample.stats.samplingTruncated ||
    visibility.cullTruncated;

  const result: DomExtractResult = {
    frameId: ctx.frameId,
    viewport: { width: ctx.vw, height: ctx.vh },
    atoms,
    ...(webTargets !== undefined ? { webTargets } : {}),
    ...(webTargetsTruncated ? { webTargetsTruncated: true } : {}),
    ...(webTargetBudget ? { webTargetBudget } : {}),
    typographySamples,
    ...(effectiveTypographyTruncated ? { typographyTruncated: true } : {}),
    ...(visibility.opticalOcclusions.length > 0
      ? { opticalOcclusions: visibility.opticalOcclusions }
      : {}),
    pageMeta,
    stats: {
      domNodesVisited: sample.stats.domNodesVisited,
      prunedSubtrees: sample.stats.prunedSubtrees,
      tableRowsSampled: sample.stats.tableRowsSampled,
      virtualItemsSampled: sample.stats.virtualItemsSampled,
      samplingTruncated: sample.stats.samplingTruncated || visibility.cullTruncated,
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

  if (!needsExtended || !extraCollector || !coverageBudget) {
    return ctx.finish(result);
  }

  const atomByElement =
    options.includeStyles === true
      ? (() => {
          const map = new WeakMap<Element, (typeof atoms)[number]>();
          const len = Math.min(visibility.candidateElements.length, atoms.length);
          for (let i = 0; i < len; i++) {
            map.set(visibility.candidateElements[i].el, atoms[i]);
          }
          return map;
        })()
      : undefined;

  return ctx.finish(
    attachExtendedChannelsFromUnifiedWalk({
      ctx,
      options,
      result,
      collector: extraCollector,
      budget: coverageBudget,
      modalScope,
      atomByElement,
      scopeIndex,
    }),
  );
}
