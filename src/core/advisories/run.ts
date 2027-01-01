import type { AdvisoryResult, AiSlopSignalId, CraftAdvisoryId } from '../types/l3/advisory.js';
import { AI_SLOP_SIGNAL_IDS, CRAFT_ADVISORY_IDS } from './catalog.js';
import { evaluateColorSignals } from './color.js';
import { evaluateCraftAdvisories } from './craft.js';
import { evaluateLayoutCraftAdvisories } from './craft-layout.js';
import { evaluateTypographyCraftAdvisories } from './craft-typography.js';
import { applyCoOccurrenceGate } from './gate.js';
import { classifySurfaceProfile } from './profile.js';
import { evaluateStructureSignals } from './structure.js';
import type { AnalyzeAdvisoriesInput } from './types.js';
import { evaluateTypographySignals } from './typography.js';

/**
 * Pure L3 advisory entrypoint (`mode: 'off' | 'ai-slop' | 'craft' | 'all'`).
 * - Returns `undefined` when `mode === 'off'` (zero collection, zero evaluation, zero output).
 * - Never touches L0 findings, `gridScore`, redlines, crops, or exit gates.
 */
export function analyzeAdvisories(input: AnalyzeAdvisoriesInput): AdvisoryResult | undefined {
  const mode =
    input.mode === 'ai-slop,craft' || input.mode === 'craft,ai-slop' ? 'all' : input.mode;
  if (mode === 'off') {
    return undefined;
  }

  const lang = input.lang ?? 'en';

  if (mode === 'all') {
    const aiSlop = analyzeAdvisories({ ...input, mode: 'ai-slop' })!;
    const craft = analyzeAdvisories({ ...input, mode: 'craft' })!;
    const surface = aiSlop.surface ?? craft.surface;
    const coverage = {
      eligible: aiSlop.coverage.eligible + craft.coverage.eligible,
      evaluated: aiSlop.coverage.evaluated + craft.coverage.evaluated,
      skipped: aiSlop.coverage.skipped + craft.coverage.skipped,
      truncated: aiSlop.coverage.truncated + craft.coverage.truncated,
    };
    const ruleSkips = [...aiSlop.ruleSkips, ...craft.ruleSkips];
    const excludedBySpec = [...aiSlop.excludedBySpec, ...craft.excludedBySpec];
    if (aiSlop.state === 'skipped' && craft.state === 'skipped') {
      const skipReason =
        aiSlop.skipReason === craft.skipReason
          ? aiSlop.skipReason
          : `${aiSlop.skipReason}; ${craft.skipReason}`;
      return {
        version: 1,
        ...(surface ? { surface } : {}),
        state: 'skipped',
        mode: 'all',
        skipReason,
        coverage,
        ruleSkips,
        excludedBySpec,
        items: [],
      };
    }
    const combinedItems: Array<
      | (typeof aiSlop extends { state: 'measured'; items: readonly (infer A)[] } ? A : never)
      | (typeof craft extends { state: 'measured'; items: readonly (infer C)[] } ? C : never)
    > = [];
    if (aiSlop.state === 'measured') {
      for (const item of aiSlop.items) combinedItems.push(item as never);
    }
    if (craft.state === 'measured') {
      for (const item of craft.items) combinedItems.push(item as never);
    }
    return {
      version: 1,
      ...(surface ? { surface } : {}),
      state: 'measured',
      mode: 'all',
      coverage,
      ruleSkips,
      excludedBySpec,
      items: combinedItems as Extract<AdvisoryResult, { state: 'measured'; mode: 'all' }>['items'],
    };
  }

  if (mode === 'craft') {
    const eligible = CRAFT_ADVISORY_IDS.length;
    const hasTypography = Boolean(input.typographySamples && input.typographySamples.length > 0);
    const hasAtoms = Boolean(input.retainedAtoms && input.retainedAtoms.length > 0);
    const hasGlare = input.darkSurfaceGlare !== undefined;
    if (!input.workspace && !hasTypography && !hasAtoms && !hasGlare) {
      return {
        version: 1,
        state: 'skipped',
        mode: 'craft',
        skipReason: 'missing-workspace-facts',
        coverage: { eligible, evaluated: 0, skipped: eligible, truncated: 0 },
        ruleSkips: CRAFT_ADVISORY_IDS.map((id) => ({ id, reason: 'missing-workspace-facts' })),
        excludedBySpec: [],
        items: [],
      };
    }
    if (input.workspace?.truncated && !hasTypography && !hasAtoms && !hasGlare) {
      return {
        version: 1,
        state: 'skipped',
        mode: 'craft',
        skipReason: 'workspace-facts-truncated',
        coverage: { eligible, evaluated: 0, skipped: eligible, truncated: 1 },
        ruleSkips: CRAFT_ADVISORY_IDS.map((id) => ({ id, reason: 'workspace-facts-truncated' })),
        excludedBySpec: [],
        items: [],
      };
    }

    const surfaceInfo = input.workspace
      ? classifySurfaceProfile(input.workspace, input.surface)
      : { surface: input.surface };
    const wsCraft =
      input.workspace && !input.workspace.truncated
        ? evaluateCraftAdvisories(input.workspace, lang)
        : {
            items: [],
            skips: [
              { id: 'peer-filter-label-inconsistency' as const, reason: input.workspace?.truncated ? 'workspace-facts-truncated' : 'missing-workspace-facts' },
              { id: 'kpi-orphan-last-row' as const, reason: input.workspace?.truncated ? 'workspace-facts-truncated' : 'missing-workspace-facts' },
              { id: 'desktop-primary-nav-ellipsis' as const, reason: input.workspace?.truncated ? 'workspace-facts-truncated' : 'missing-workspace-facts' },
            ],
            evaluatedCount: 0,
          };
    const scopedProofs = (input.passedProofs ?? []).filter((proof) => {
      if (proof.state !== 'passed') return false;
      if (input.viewKey && proof.viewKey !== input.viewKey) return false;
      if (input.scopeId && proof.scopeId !== input.scopeId) return false;
      return true;
    });
    const layoutCraft = evaluateLayoutCraftAdvisories({
      retainedAtoms: input.retainedAtoms,
      typographySamples: input.typographySamples,
      separatorRects: input.separatorRects,
      l0SiblingGapPairKeys: input.l0SiblingGapPairKeys,
      atomsTruncated: input.atomsTruncated,
      darkSurfaceGlare: input.darkSurfaceGlare,
      platform: input.platform,
      viewportWidth: input.viewportWidth,
      passedProofs: scopedProofs,
      lang,
    });
    const typoCraft = evaluateTypographyCraftAdvisories({
      samples: input.typographySamples,
      retainedAtoms: input.retainedAtoms,
      surface: surfaceInfo.surface,
      platform: input.platform,
      viewportWidth: input.viewportWidth,
      passedProofs: scopedProofs,
      excludeControlHeightAtomIds: layoutCraft.boxedRowControlIds,
      lang,
    });
    const items = [...wsCraft.items, ...typoCraft.items, ...layoutCraft.items];
    const skips = [...wsCraft.skips, ...typoCraft.skips, ...layoutCraft.skips];
    const evaluated = wsCraft.evaluatedCount + typoCraft.evaluatedCount + layoutCraft.evaluatedCount;

    return {
      version: 1,
      ...(surfaceInfo.surface ? { surface: surfaceInfo.surface } : {}),
      state: 'measured',
      mode: 'craft',
      coverage: {
        eligible,
        evaluated,
        skipped: skips.length,
        truncated: input.workspace?.truncated ? 1 : 0,
      },
      ruleSkips: skips,
      excludedBySpec: [],
      items,
    };
  }

  // mode === 'ai-slop'
  const eligible = AI_SLOP_SIGNAL_IDS.length;
  const surfaceInfo = classifySurfaceProfile(input.workspace, input.surface);
  if (!surfaceInfo.surface) {
    const reason = surfaceInfo.reason ?? 'insufficient-surface-evidence';
    return {
      version: 1,
      state: 'skipped',
      mode: 'ai-slop',
      skipReason: reason,
      coverage: { eligible, evaluated: 0, skipped: eligible, truncated: 0 },
      ruleSkips: AI_SLOP_SIGNAL_IDS.map((id) => ({ id, reason })),
      excludedBySpec: [],
      items: [],
    };
  }

  if (!input.styles) {
    return {
      version: 1,
      surface: surfaceInfo.surface,
      state: 'skipped',
      mode: 'ai-slop',
      skipReason: 'missing-style-facts',
      coverage: { eligible, evaluated: 0, skipped: eligible, truncated: 0 },
      ruleSkips: AI_SLOP_SIGNAL_IDS.map((id) => ({ id, reason: 'missing-style-facts' })),
      excludedBySpec: [],
      items: [],
    };
  }

  if (input.styles.truncated) {
    return {
      version: 1,
      surface: surfaceInfo.surface,
      state: 'skipped',
      mode: 'ai-slop',
      skipReason: 'style-facts-truncated',
      coverage: { eligible, evaluated: 0, skipped: eligible, truncated: 1 },
      ruleSkips: AI_SLOP_SIGNAL_IDS.map((id) => ({ id, reason: 'style-facts-truncated' })),
      excludedBySpec: [],
      items: [],
    };
  }

  const scopedProofs = (input.passedProofs ?? []).filter((proof) => {
    if (proof.state !== 'passed') return false;
    if (input.viewKey && proof.viewKey !== input.viewKey) return false;
    if (input.scopeId && proof.scopeId !== input.scopeId) return false;
    return true;
  });

  const colorRes = evaluateColorSignals(input.styles, input.pixels, scopedProofs);
  const structRes = evaluateStructureSignals(input.styles, surfaceInfo.surface);
  const typeRes = evaluateTypographySignals(input.styles, surfaceInfo.surface, scopedProofs);

  const allSignals = [...colorRes.signals, ...structRes.signals, ...typeRes.signals];
  const ruleSkips: { id: AiSlopSignalId | CraftAdvisoryId; reason: string }[] = [
    ...colorRes.skips,
    ...structRes.skips,
    ...typeRes.skips,
  ];
  const excludedBySpec = [...colorRes.excludedBySpec, ...typeRes.excludedBySpec];
  const evaluated = colorRes.evaluatedCount + structRes.evaluatedCount + typeRes.evaluatedCount;

  const items = applyCoOccurrenceGate(allSignals, lang);

  return {
    version: 1,
    surface: surfaceInfo.surface,
    state: 'measured',
    mode: 'ai-slop',
    coverage: {
      eligible,
      evaluated,
      skipped: ruleSkips.length,
      truncated: 0,
    },
    ruleSkips,
    excludedBySpec,
    items,
  };
}
