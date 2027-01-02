import { resolveEffectiveVisualHeight } from '../control-visual-metrics.js';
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
import { parseLayoutSpec } from '../tokens/v2/validate.js';
import type { VisualAtom } from '../types/atom.js';
import type { AnalysisCoverage } from '../types/evidence.js';
import type { LayoutFinding } from '../types/l0/finding.js';
import type { GuidelineAnalysis } from '../types/l1/guideline.js';
import type { SpecViolation } from '../types/l2/spec.js';
import type { TypographySample } from '../types/typography.js';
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
  if (atom.scopeTokens) tokens.push(...atom.scopeTokens);
  return tokens;
}

/**
 * Collects real non-inferred token measurements from retained atoms and style telemetry
 * (including normal & zero-gap values; never derived from T0 findings).
 */
function collectRealTokenSamples(
  ctx: PreparedPipelineContext,
  retainedAtoms: readonly VisualAtom[],
  typographySamples: readonly TypographySample[],
): {
  readonly samples: readonly NumericTokenSample[];
  readonly brandColorSamples: readonly BrandColorSample[];
  readonly truncated: boolean;
} {
  const samples: NumericTokenSample[] = [];
  const brandColorSamples: BrandColorSample[] = [];
  const MAX_SAMPLES = 1024;
  let truncated = false;

  const atomById = new Map<string, VisualAtom>();
  const atomBySelector = new Map<string, VisualAtom>();
  const atomByTestId = new Map<string, VisualAtom>();
  const ancestorSets = new Map<string, ReadonlySet<string>>();
  for (const atom of retainedAtoms) {
    atomById.set(atom.id, atom);
    if (atom.selector && !atomBySelector.has(atom.selector)) {
      atomBySelector.set(atom.selector, atom);
    }
    if (atom.testId && !atomByTestId.has(atom.testId)) {
      atomByTestId.set(atom.testId, atom);
    }
    if (atom.ancestorAtomIds.length > 0) {
      ancestorSets.set(atom.id, new Set(atom.ancestorAtomIds));
    }
  }

  const resolveStyleSampleScopeTokens = (
    sampleAtomId: string,
    extraTokens?: readonly string[],
  ): string[] => {
    const merged = new Set<string>([sampleAtomId, `selector:${sampleAtomId}`]);
    if (extraTokens) {
      for (const tok of extraTokens) merged.add(tok);
    }

    const testIdMatch = /^\[data-testid="([^"]+)"\]$/.exec(sampleAtomId);
    if (testIdMatch) {
      merged.add(`testId:${testIdMatch[1]}`);
    }

    let matchedAtom: VisualAtom | undefined =
      atomById.get(sampleAtomId) ??
      atomBySelector.get(sampleAtomId) ??
      (testIdMatch ? atomByTestId.get(testIdMatch[1]) : undefined);

    if (!matchedAtom && extraTokens) {
      for (const tok of extraTokens) {
        if (tok.startsWith('selector:')) {
          matchedAtom = atomBySelector.get(tok.slice('selector:'.length));
        } else if (tok.startsWith('testId:')) {
          matchedAtom = atomByTestId.get(tok.slice('testId:'.length));
        } else {
          matchedAtom = atomById.get(tok) ?? atomBySelector.get(tok);
        }
        if (matchedAtom) break;
      }
    }

    if (matchedAtom) {
      for (const tok of atomScopeTokens(matchedAtom)) {
        merged.add(tok);
      }
    }
    return [...merged];
  };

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
          scopeTokens: resolveStyleSampleScopeTokens(r.atomId, r.scopeTokens),
        });
      }
    }
    if (styles.colorSamples) {
      for (const c of styles.colorSamples) {
        brandColorSamples.push({
          color: c.hex,
          atomId: c.atomId,
          scopeTokens: resolveStyleSampleScopeTokens(c.atomId, c.scopeTokens),
        });
      }
    }
  }

  // 2. Font size from verified text-bearing samples (never from empty cards inheriting CSS font-size!)
  const fontSizeAtomsSeen = new Set<string>();
  for (const ts of typographySamples) {
    if (ts.role === 'excluded-decorative' || ts.ambiguousMixedStyle || ts.isDisabled) continue;
    if (!Number.isFinite(ts.fontSize) || ts.fontSize <= 0) continue;
    if (samples.length >= MAX_SAMPLES) {
      truncated = true;
      break;
    }
    const id = ts.atomId ?? ts.sampleId;
    const matchedAtom = ts.atomId ? atomById.get(ts.atomId) : undefined;
    if (ts.atomId) fontSizeAtomsSeen.add(ts.atomId);
    samples.push({
      metric: 'fontSize',
      value: ts.fontSize,
      atomId: id,
      scopeTokens: matchedAtom
        ? [...atomScopeTokens(matchedAtom), ...(ts.scopeTokens ?? [])]
        : [
            id,
            `selector:${ts.selector}`,
            ...(ts.regionId ? [`regionId:${ts.regionId}`] : []),
            ...(ts.scopeTokens ?? []),
          ],
    });
  }

  // Control height from retained atoms + fontSize fallback ONLY when sidecar typographySamples was omitted
  const allowAtomFontFallback = ctx.input.typographySamples === undefined;
  const byParent = new Map<string, VisualAtom[]>();
  for (const atom of retainedAtoms) {
    const scopeTokens = atomScopeTokens(atom);
    const hasRealText = Boolean((atom.text ?? '').trim()) || atom.subKind === 'field';
    if (
      allowAtomFontFallback &&
      atom.kind !== 'card' &&
      atom.kind !== 'table' &&
      hasRealText &&
      !fontSizeAtomsSeen.has(atom.id) &&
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
    if (atom.kind === 'control') {
      const vh = resolveEffectiveVisualHeight(atom);
      if (Number.isFinite(vh) && vh > 0) {
        if (samples.length < MAX_SAMPLES) {
          samples.push({
            metric: 'controlHeight',
            value: vh,
            atomId: atom.id,
            scopeTokens,
          });
        } else {
          truncated = true;
        }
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

  const areAncestorRelated = (a: VisualAtom, b: VisualAtom): boolean =>
    (ancestorSets.get(a.id)?.has(b.id) ?? false) ||
    (ancestorSets.get(b.id)?.has(a.id) ?? false);

  // 3. Real 2D adjacent sibling spacing gaps (both nearest horizontal right neighbor and
  // nearest vertical bottom neighbor, including 0px gaps and unrounded precision) within
  // the same directParentId/regionId. Handles flex-centered differing heights and 2D grids.
  for (const group of byParent.values()) {
    if (group.length < 2) continue;
    const ordered = [...group].sort(
      (a, b) => a.rect.top - b.rect.top || a.rect.left - b.rect.left || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
    );
    for (let i = 0; i < ordered.length; i++) {
      const a = ordered[i];
      let bestRight: VisualAtom | null = null;
      let bestRightGap = Number.POSITIVE_INFINITY;
      let bestRightMidDiff = Number.POSITIVE_INFINITY;

      let bestBottom: VisualAtom | null = null;
      let bestBottomGap = Number.POSITIVE_INFINITY;
      let bestBottomMidDiff = Number.POSITIVE_INFINITY;

      for (let j = 0; j < ordered.length; j++) {
        if (i === j) continue;
        const b = ordered[j];
        if (areAncestorRelated(a, b)) continue;

        const overlapY =
          Math.min(a.rect.bottom, b.rect.bottom) - Math.max(a.rect.top, b.rect.top);
        const minH = Math.min(a.rect.height, b.rect.height);
        if (minH > 0 && overlapY >= minH * 0.5) {
          const hGap = b.rect.left - a.rect.right;
          if (hGap >= 0 && hGap <= 256) {
            const midDiff = Math.abs(a.rect.midY - b.rect.midY);
            if (
              hGap < bestRightGap ||
              (hGap === bestRightGap &&
                (midDiff < bestRightMidDiff ||
                  (midDiff === bestRightMidDiff && bestRight !== null && b.id < bestRight.id)))
            ) {
              bestRight = b;
              bestRightGap = hGap;
              bestRightMidDiff = midDiff;
            }
          }
        }

        const overlapX =
          Math.min(a.rect.right, b.rect.right) - Math.max(a.rect.left, b.rect.left);
        const minW = Math.min(a.rect.width, b.rect.width);
        if (minW > 0 && overlapX >= minW * 0.5) {
          const vGap = b.rect.top - a.rect.bottom;
          if (vGap >= 0 && vGap <= 256) {
            const midDiff = Math.abs(a.rect.midX - b.rect.midX);
            if (
              vGap < bestBottomGap ||
              (vGap === bestBottomGap &&
                (midDiff < bestBottomMidDiff ||
                  (midDiff === bestBottomMidDiff && bestBottom !== null && b.id < bestBottom.id)))
            ) {
              bestBottom = b;
              bestBottomGap = vGap;
              bestBottomMidDiff = midDiff;
            }
          }
        }
      }

      if (bestRight) {
        if (samples.length < MAX_SAMPLES) {
          samples.push({
            metric: 'spacing',
            value: bestRightGap,
            atomId: bestRight.id,
            scopeTokens: atomScopeTokens(bestRight),
          });
        } else {
          truncated = true;
        }
      }
      if (bestBottom) {
        if (samples.length < MAX_SAMPLES) {
          samples.push({
            metric: 'spacing',
            value: bestBottomGap,
            atomId: bestBottom.id,
            scopeTokens: atomScopeTokens(bestBottom),
          });
        } else {
          truncated = true;
        }
      }
    }
  }

  return { samples, brandColorSamples, truncated };
}

/**
 * Runs independent L1 (`guidelines`) and L2 (`layoutSpec` v2) standards evaluation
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

  const parsedSpec = options.layoutSpec !== undefined ? parseLayoutSpec(options.layoutSpec) : undefined;
  const standardsOptions =
    parsedSpec !== undefined
      ? { ...options, layoutSpec: parsedSpec }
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
    unlabeledIconTargets: input.unlabeledIconTargets,
    unlabeledIconTargetsTruncated: input.unlabeledIconTargetsTruncated,
    typographySamples: l0.typographySamples,
    typographyTruncated: l0.typographyCoverage.truncated,
    atoms: l0.retainedAtoms,
    viewport: input.viewport,
    platform,
    unit,
    lang,
    pageMeta: input.pageMeta,
    samplingTruncated: isSamplingTruncated,
    options: standardsOptions,
    coverage,
    findings: rawL0Findings,
    overlay: !!input.layer && input.layer.kind !== 'base',
    safeInsets: mergeSafeAreaInsets(
      snapshot?.source === 'heuristic-default' ? undefined : snapshot?.insets,
      mergeSafeAreaInsets(options.safeAreaInsets, input.spacingOptions?.safeAreaInsets),
    ),
  });

  if (!parsedSpec) {
    return v1Result;
  }

  const { samples, brandColorSamples, truncated: tokenSamplesTruncated } = collectRealTokenSamples(
    ctx,
    l0.retainedAtoms,
    l0.typographySamples,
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
    scopeTokens: [b.containerId, `selector:${b.containerId}`, ...(b.scopeTokens ?? [])],
  }));
  const formLabels: FormLabelObservation[] = (input.workspaceFacts?.formLabelGroups ?? []).map(
    (g) => ({
      containerId: g.containerId,
      ...(g.archetype ? { archetype: g.archetype } : {}),
      layout: g.layout,
      colonRatio: g.colonRatio,
      pairCount: g.pairCount,
      atomIds: g.atomIds,
      scopeTokens: [g.containerId, `selector:${g.containerId}`, ...(g.scopeTokens ?? [])],
    }),
  );

  const baseTruncated = isSamplingTruncated || coverage.atoms.truncated > 0;
  const xRailRightDriftAtomIds = new Set<string>();
  for (const f of rawL0Findings) {
    if (f.rule === 'x-rail-right-drift') xRailRightDriftAtomIds.add(f.subject.id);
  }
  const v2Result = evaluateTokensV2({
    spec: parsedSpec,
    specAlreadyValidated: true,
    platform,
    unit,
    viewportWidth: input.viewport.width,
    viewportHeight: input.viewport.height,
    scaleFactor: ctx.scaleFactor,
    scheme: input.colorScheme,
    direction: options.direction ?? input.pageMeta?.direction,
    viewKey: input.viewKey ?? input.extendedContext?.key.effective ?? 'view:0',
    scopeId: input.scopeId ?? input.extendedContext?.scopes[0]?.id ?? 'doc:0',
    samples,
    brandColorSamples,
    actionBars,
    formLabels,
    typographySamples: l0.typographySamples,
    typographyTruncated: l0.typographyCoverage.truncated,
    retainedAtoms: l0.retainedAtoms,
    separatorRects: input.pageMeta?.separatorRects,
    resolvedSafeArea: l0.resolvedSafeArea,
    decodedScreenshot:
      (input.checkPillOptical ?? true) && !ctx.opticalOcclusionOverflow
        ? input.decodedScreenshot
        : undefined,
    xRailRightDriftAtomIds,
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
