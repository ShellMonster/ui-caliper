import { analyzeLayoutStandards } from '../guidelines.js';
import { evaluateTokensV2 } from '../tokens/v2/evaluate.js';
import type {
  ActionBarObservation,
  BrandColorSample,
  FormLabelObservation,
  NumericTokenSample,
  PassedSpecProof,
  TokensV2Violation,
} from '../tokens/v2/types.js';
import { parseInputSpec } from '../tokens/v2/validate.js';
import type { VisualAtom } from '../types/atom.js';
import type { AnalysisCoverage } from '../types/evidence.js';
import type { LayoutFinding } from '../types/l0/finding.js';
import type { GuidelineAnalysis } from '../types/l1/guideline.js';
import type { SpecViolation } from '../types/l2/spec.js';
import { mergeSafeAreaInsets, type PreparedPipelineContext } from './prepare.js';
import type { L0StageResult } from './run-l0.js';

export interface StandardsStageResult {
  readonly guidelines?: GuidelineAnalysis;
  readonly specViolations?: readonly (SpecViolation | TokensV2Violation)[];
  readonly specSkips?: readonly { readonly ruleId: string; readonly skipReason: string }[];
  readonly passedProofs?: readonly PassedSpecProof[];
}

function atomScopeTokens(atom: VisualAtom): string[] {
  const tokens: string[] = [atom.id, `selector:${atom.selector}`];
  if (atom.testId) tokens.push(`testId:${atom.testId}`);
  if (atom.regionId) tokens.push(`regionId:${atom.regionId}`);
  return tokens;
}

/**
 * Collects real non-inferred token measurements from retained atoms and style telemetry
 * (including normal & zero-gap values; never derived from T0 findings).
 */
function collectRealTokenSamples(
  ctx: PreparedPipelineContext,
  retainedAtoms: readonly VisualAtom[],
): {
  readonly samples: readonly NumericTokenSample[];
  readonly brandColorSamples: readonly BrandColorSample[];
  readonly truncated: boolean;
} {
  const samples: NumericTokenSample[] = [];
  const brandColorSamples: BrandColorSample[] = [];
  const MAX_SAMPLES = 1024;
  let truncated = false;

  // 1. Border radii & brand colors from bounded style telemetry
  const styles = ctx.input.styleFacts;
  if (styles) {
    for (const r of styles.radiusSamples) {
      if (samples.length >= MAX_SAMPLES) {
        truncated = true;
        break;
      }
      if (Number.isFinite(r.radiusPx) && r.radiusPx >= 0) {
        samples.push({
          metric: 'borderRadius',
          value: r.radiusPx,
          atomId: r.atomId,
          scopeTokens: [r.atomId, `selector:${r.atomId}`],
        });
      }
    }
    if (styles.colorSamples) {
      for (const c of styles.colorSamples) {
        brandColorSamples.push({
          color: c.hex,
          atomId: c.atomId,
          scopeTokens: [c.atomId, `selector:${c.atomId}`],
        });
      }
    }
  }

  // 2. Font size & control height from retained atoms (preserve full unrounded precision)
  const byParent = new Map<string, VisualAtom[]>();
  for (const atom of retainedAtoms) {
    const scopeTokens = atomScopeTokens(atom);
    if (
      typeof atom.fontSizePx === 'number' &&
      Number.isFinite(atom.fontSizePx) &&
      atom.fontSizePx > 0
    ) {
      if (samples.length < MAX_SAMPLES) {
        samples.push({
          metric: 'fontSize',
          value: atom.fontSizePx,
          atomId: atom.id,
          scopeTokens,
        });
      } else {
        truncated = true;
      }
    }
    if (atom.kind === 'control' && Number.isFinite(atom.rect.height) && atom.rect.height > 0) {
      if (samples.length < MAX_SAMPLES) {
        samples.push({
          metric: 'controlHeight',
          value: atom.rect.height,
          atomId: atom.id,
          scopeTokens,
        });
      } else {
        truncated = true;
      }
    }
    if (atom.rect.width > 0 && atom.rect.height > 0) {
      const groupKey = atom.directParentId ?? atom.regionId ?? 'root';
      const list = byParent.get(groupKey);
      if (list) {
        if (list.length < 64) list.push(atom);
        else truncated = true;
      } else {
        byParent.set(groupKey, [atom]);
      }
    }
  }

  // 3. Real adjacent sibling spacing gaps (including 0px gaps, unrounded precision) within same directParentId/regionId
  for (const group of byParent.values()) {
    if (group.length < 2) continue;
    const sorted = [...group].sort((a, b) => a.rect.top - b.rect.top || a.rect.left - b.rect.left);
    for (let i = 1; i < sorted.length; i++) {
      const prev = sorted[i - 1];
      const cur = sorted[i];
      const overlapY = Math.min(prev.rect.bottom, cur.rect.bottom) - Math.max(prev.rect.top, cur.rect.top);
      const minH = Math.min(prev.rect.height, cur.rect.height);
      const overlapX = Math.min(prev.rect.right, cur.rect.right) - Math.max(prev.rect.left, cur.rect.left);
      const minW = Math.min(prev.rect.width, cur.rect.width);
      if (overlapY >= minH * 0.5) {
        const hGap = cur.rect.left - prev.rect.right;
        if (hGap >= 0 && hGap <= 256) {
          if (samples.length < MAX_SAMPLES) {
            samples.push({
              metric: 'spacing',
              value: hGap,
              atomId: cur.id,
              scopeTokens: atomScopeTokens(cur),
            });
          } else {
            truncated = true;
          }
        }
      } else if (overlapX >= minW * 0.5) {
        const vGap = cur.rect.top - prev.rect.bottom;
        if (vGap >= 0 && vGap <= 256) {
          if (samples.length < MAX_SAMPLES) {
            samples.push({
              metric: 'spacing',
              value: vGap,
              atomId: cur.id,
              scopeTokens: atomScopeTokens(cur),
            });
          } else {
            truncated = true;
          }
        }
      }
    }
  }

  return { samples, brandColorSamples, truncated };
}

/**
 * Runs independent L1 (`guidelines`) and L2 (`layoutSpec` v1 & v2) standards evaluation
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

  const parsedSpec = options.layoutSpec !== undefined ? parseInputSpec(options.layoutSpec) : undefined;
  const v1Options =
    parsedSpec !== undefined
      ? { ...options, layoutSpec: { version: 1 as const, rules: parsedSpec.rules } }
      : { ...options, layoutSpec: undefined };

  const isSamplingTruncated =
    !!stats.budgetReached ||
    (!!stats.stopReason && stats.stopReason !== 'complete') ||
    (samplingTruncated ??
      Math.max(stats.virtualItemsSampled ?? 0, stats.tableRowsSampled ?? 0) >= 20);

  const snapshot = input.spacingOptions?.snapshotSafeArea ?? input.snapshotSafeArea;
  const v1Result = analyzeLayoutStandards({
    layoutMargins: input.layoutMargins,
    webTargets: input.webTargets,
    webTargetsTruncated: input.webTargetsTruncated,
    atoms: l0.retainedAtoms,
    viewport: input.viewport,
    platform,
    unit,
    lang,
    pageMeta: input.pageMeta,
    samplingTruncated: isSamplingTruncated,
    options: v1Options,
    coverage,
    findings: rawL0Findings,
    overlay: !!input.layer && input.layer.kind !== 'base',
    safeInsets: mergeSafeAreaInsets(
      snapshot?.source === 'heuristic-default' ? undefined : snapshot?.insets,
      mergeSafeAreaInsets(options.safeAreaInsets, input.spacingOptions?.safeAreaInsets),
    ),
  });

  if (!parsedSpec || parsedSpec.version !== 2) {
    return v1Result;
  }

  const { samples, brandColorSamples, truncated: tokenSamplesTruncated } = collectRealTokenSamples(
    ctx,
    l0.retainedAtoms,
  );
  const actionBars: ActionBarObservation[] = (input.workspaceFacts?.actionBars ?? []).map((b) => ({
    containerKind: b.containerKind,
    containerId: b.containerId,
    direction: b.direction,
    physicalSlot: b.physicalSlot,
    primaryPhysicalSide: b.primaryPhysicalSide,
    ...(b.gapPx !== undefined ? { gapPx: b.gapPx } : {}),
    ...(b.isSplitBetween !== undefined ? { isSplitBetween: b.isSplitBetween } : {}),
    atomIds: b.atomIds,
    scopeTokens: [b.containerId, `selector:${b.containerId}`],
  }));
  const formLabels: FormLabelObservation[] = (input.workspaceFacts?.formLabelGroups ?? []).map(
    (g) => ({
      containerId: g.containerId,
      layout: g.layout,
      colonRatio: g.colonRatio,
      pairCount: g.pairCount,
      atomIds: g.atomIds,
      scopeTokens: [g.containerId, `selector:${g.containerId}`],
    }),
  );

  const baseTruncated = isSamplingTruncated || coverage.atoms.truncated > 0;
  const v2Result = evaluateTokensV2({
    spec: parsedSpec,
    platform,
    unit,
    viewportWidth: input.viewport.width,
    scheme: input.colorScheme,
    direction: options.direction ?? input.pageMeta?.direction,
    viewKey: input.viewKey ?? input.extendedContext?.key.effective ?? 'view:0',
    scopeId: input.scopeId ?? input.extendedContext?.scopes[0]?.id ?? 'doc:0',
    samples,
    brandColorSamples,
    actionBars,
    formLabels,
    tokenTruncated:
      baseTruncated || input.styleFacts?.truncated === true || tokenSamplesTruncated,
    conventionsTruncated: baseTruncated || input.workspaceFacts?.truncated === true,
  });

  const combinedViolations: (SpecViolation | TokensV2Violation)[] = [
    ...(v1Result.specViolations ?? []),
    ...v2Result.violations,
  ];
  const combinedSkips = [
    ...(v1Result.specSkips ?? []),
    ...v2Result.specSkips.map((s) => ({
      ruleId: s.ruleId,
      skipReason: `${s.metric}:${s.reason}`,
    })),
  ];

  return {
    ...(v1Result.guidelines ? { guidelines: v1Result.guidelines } : {}),
    specViolations: combinedViolations,
    ...(combinedSkips.length > 0 ? { specSkips: combinedSkips } : {}),
    passedProofs: v2Result.passedProofs,
  };
}
