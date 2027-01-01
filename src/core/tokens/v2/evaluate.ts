import { round2 } from '../../geometry.js';
import { compareCanonicalStrings } from '../../order.js';
import type { LayoutDirection, PlatformKind } from '../../types/base.js';
import type { LayoutScope, LayoutSpecRule } from '../../types/l2/spec.js';
import type { DesignTokenSet, TokenMetric, TokenViolation } from '../../types/l2/tokens.js';
import {
  formatMeasuredAgainstNearest,
  matchTokenValue,
  prepareSortedScale,
  roundPreservingNonZero,
} from './nearest.js';
import { evaluateControlHeightsRule } from './evaluate-control-heights.js';
import {
  evaluateMaxTextLinesRules,
  evaluateSiblingSpacingRules,
} from './evaluate-conventions.js';
import {
  evaluateDarkSurfaceSlotRules,
  evaluateEdgeToEdgeSurfaceRules,
  evaluateEqualWidthGroupRules,
} from './evaluate-surface-conventions.js';
import { buildPassedSpecProofs, type PassedProofCandidate } from './proofs.js';
import {
  physicalToLogicalActionBarSlot,
  type ActionBarConventionRule,
  type ActionBarObservation,
  type ActionBarPrimarySide,
  type ActionBarSlot,
  type CoveredConventionProof,
  type EvaluateTokensV2Input,
  type EvaluateTokensV2Result,
  type FormLabelObservation,
  type FormLabelsConventionRule,
  type SpecSkipEntry,
  type TokensV2Violation,
  type TypographyRoleConventionRule,
} from './types.js';
import type { TypographySample } from '../../types/typography.js';
import {
  canonicalizeScope,
  matchesCanonicalScopeToken,
  normalizeHexColor,
  parseLayoutSpec,
} from './validate.js';

function matchesWidth(width: LayoutSpecRule['width'] | undefined, viewportWidth: number): boolean {
  if (!width) return true;
  if (width.min !== undefined && viewportWidth < width.min) return false;
  if (width.maxExclusive !== undefined && viewportWidth >= width.maxExclusive) return false;
  return true;
}

function matchesScope(
  scope: LayoutScope | undefined,
  sampleScopeTokens: readonly string[] | undefined,
  viewScopeId: string,
): boolean {
  if (!scope) return true;
  const canonical = canonicalizeScope(scope);
  if (canonical.kind === 'all') return true;
  if (matchesCanonicalScopeToken(canonical, viewScopeId)) return true;
  if (!sampleScopeTokens || sampleScopeTokens.length === 0) return false;
  return sampleScopeTokens.some((tok) => matchesCanonicalScopeToken(canonical, tok));
}

function matchesPlatformAndScheme(
  set: DesignTokenSet,
  platform: PlatformKind,
  unit: string,
  viewportWidth: number,
  scheme: EvaluateTokensV2Input['scheme'],
): boolean {
  if (set.platform !== platform || set.unit !== unit) return false;
  if (!matchesWidth(set.width, viewportWidth)) return false;
  if (set.scheme !== undefined && set.scheme !== scheme) return false;
  return true;
}

function physicalToLogicalSlot(
  physicalSlot: ActionBarObservation['physicalSlot'],
  direction: LayoutDirection,
): string {
  return physicalToLogicalActionBarSlot(physicalSlot, direction);
}

function expectedSlotToLogicalSet(slot: ActionBarSlot, direction: LayoutDirection): ReadonlySet<string> {
  const isRtl = direction === 'rtl';
  switch (slot) {
    case 'any-footer-end':
      return new Set(['footer-end', 'sticky-footer-end', 'footer-between']);
    case 'any-footer-start':
      return new Set(['footer-start', 'sticky-footer-start', 'footer-between']);
    case 'footer-right':
      return new Set([isRtl ? 'footer-start' : 'footer-end', isRtl ? 'sticky-footer-start' : 'sticky-footer-end']);
    case 'footer-left':
      return new Set([isRtl ? 'footer-end' : 'footer-start', isRtl ? 'sticky-footer-end' : 'sticky-footer-start']);
    case 'footer-center':
      return new Set(['footer-center', 'sticky-footer-center']);
    case 'header-right':
      return new Set([isRtl ? 'header-start' : 'header-end']);
    case 'header-left':
      return new Set([isRtl ? 'header-end' : 'header-start']);
    case 'inline-form-right':
      return new Set([isRtl ? 'inline-form-start' : 'inline-form-end']);
    case 'inline-form-left':
      return new Set([isRtl ? 'inline-form-end' : 'inline-form-start']);
    case 'footer-end':
      return new Set(['footer-end', 'sticky-footer-end']);
    case 'footer-start':
      return new Set(['footer-start', 'sticky-footer-start']);
    default:
      return new Set([slot]);
  }
}

function matchesPrimarySide(
  expected: ActionBarPrimarySide,
  observedPhysical: 'left' | 'right',
  direction: LayoutDirection,
): { readonly passed: boolean; readonly measuredLabel: string } {
  if (expected === 'left' || expected === 'right') {
    return { passed: observedPhysical === expected, measuredLabel: observedPhysical };
  }
  const logical =
    direction === 'rtl'
      ? observedPhysical === 'left'
        ? 'end'
        : 'start'
      : observedPhysical === 'right'
        ? 'end'
        : 'start';
  return { passed: logical === expected, measuredLabel: logical };
}

function evaluateActionBarRule(
  kind: 'drawerActions' | 'modalActions',
  rule: ActionBarConventionRule,
  observations: readonly ActionBarObservation[],
  input: EvaluateTokensV2Input,
  violations: TokensV2Violation[],
  specSkips: SpecSkipEntry[],
  covered: CoveredConventionProof[],
): void {
  const ruleId = rule.id ?? `conventions.${kind}`;
  if (rule.platform && rule.platform !== input.platform) return;
  if (rule.unit !== undefined && rule.unit !== input.unit) {
    throw new RangeError(
      `Convention "${ruleId}" unit "${rule.unit}" does not match platform "${input.platform}" unit "${input.unit}"`,
    );
  }
  if (!matchesWidth(rule.width, input.viewportWidth)) return;
  if (input.conventionsTruncated ?? input.truncated) {
    specSkips.push({ ruleId, metric: 'actionBar', reason: 'candidates-truncated' });
    return;
  }

  const targetContainerKind = kind === 'drawerActions' ? 'drawer' : 'modal';
  const matched = observations.filter(
    (obs) =>
      obs.containerKind === targetContainerKind &&
      matchesScope(rule.scope, obs.scopeTokens, input.scopeId),
  );
  if (matched.length === 0) {
    specSkips.push({ ruleId, metric: 'actionBar', reason: 'no-visible-bar' });
    return;
  }

  const scope = rule.scope ?? targetContainerKind;
  const tol = rule.tolerance ?? 0.5;
  const unit = input.unit;

  for (const obs of matched) {
    const dir = obs.direction ?? input.direction ?? 'ltr';
    const atomIds = [...new Set(obs.atomIds)].sort(compareCanonicalStrings);

    if (rule.slot !== undefined) {
      if (obs.physicalSlot === 'unknown') {
        specSkips.push({ ruleId, metric: 'slot', reason: 'slot-unknown' });
      } else {
        const expectedSlots = Array.isArray(rule.slot) ? rule.slot : [rule.slot];
        const logicalObserved = physicalToLogicalSlot(obs.physicalSlot, dir);
        const passed = expectedSlots.some((s) =>
          expectedSlotToLogicalSet(s, dir).has(logicalObserved),
        );
        covered.push({
          viewKey: input.viewKey,
          scopeId: input.scopeId,
          ruleId,
          kind,
          metric: 'slot',
          state: passed ? 'passed' : 'violated',
        });
        if (!passed) {
          violations.push({
            basis: 'project-convention-spec',
            ruleId,
            kind,
            metric: 'slot',
            scope,
            direction: dir,
            atomIds,
            expected: expectedSlots.join(' | '),
            measured: logicalObserved,
          });
        }
      }
    }

    if (rule.primarySide !== undefined) {
      if (
        obs.primaryPhysicalSide === 'indistinguishable' ||
        obs.primaryPhysicalSide === 'multi-or-none' ||
        obs.primaryPhysicalSide === 'middle'
      ) {
        specSkips.push({
          ruleId,
          metric: 'primarySide',
          reason: `ambiguous-primary:${obs.primaryPhysicalSide}`,
        });
      } else {
        const check = matchesPrimarySide(rule.primarySide, obs.primaryPhysicalSide, dir);
        covered.push({
          viewKey: input.viewKey,
          scopeId: input.scopeId,
          ruleId,
          kind,
          metric: 'primarySide',
          state: check.passed ? 'passed' : 'violated',
        });
        if (!check.passed) {
          violations.push({
            basis: 'project-convention-spec',
            ruleId,
            kind,
            metric: 'primarySide',
            scope,
            direction: dir,
            atomIds,
            expected: rule.primarySide,
            measured: check.measuredLabel,
          });
        }
      }
    }

    if (rule.minGapPx !== undefined && !obs.isSplitBetween) {
      if (obs.gapPx === undefined || !Number.isFinite(obs.gapPx)) {
        specSkips.push({ ruleId, metric: 'minGap', reason: 'gap-unavailable' });
      } else {
        const passed = obs.gapPx + tol >= rule.minGapPx;
        covered.push({
          viewKey: input.viewKey,
          scopeId: input.scopeId,
          ruleId,
          kind,
          metric: 'minGap',
          state: passed ? 'passed' : 'violated',
        });
        if (!passed) {
          const rawDelta = obs.gapPx - rule.minGapPx;
          violations.push({
            basis: 'project-convention-spec',
            ruleId,
            kind,
            metric: 'minGap',
            scope,
            direction: dir,
            atomIds,
            expected: rule.minGapPx,
            measured: formatMeasuredAgainstNearest(obs.gapPx, rule.minGapPx, false, tol),
            unit,
            delta: roundPreservingNonZero(rawDelta, tol),
            tolerance: tol,
          });
        }
      }
    }

    if (rule.maxGapPx !== undefined && !obs.isSplitBetween) {
      if (obs.gapPx === undefined || !Number.isFinite(obs.gapPx)) {
        specSkips.push({ ruleId, metric: 'maxGap', reason: 'gap-unavailable' });
      } else {
        const passed = obs.gapPx - tol <= rule.maxGapPx;
        covered.push({
          viewKey: input.viewKey,
          scopeId: input.scopeId,
          ruleId,
          kind,
          metric: 'maxGap',
          state: passed ? 'passed' : 'violated',
        });
        if (!passed) {
          const rawDelta = obs.gapPx - rule.maxGapPx;
          violations.push({
            basis: 'project-convention-spec',
            ruleId,
            kind,
            metric: 'maxGap',
            scope,
            direction: dir,
            atomIds,
            expected: rule.maxGapPx,
            measured: formatMeasuredAgainstNearest(obs.gapPx, rule.maxGapPx, false, tol),
            unit,
            delta: roundPreservingNonZero(rawDelta, tol),
            tolerance: tol,
          });
        }
      }
    }
  }
}

function evaluateFormLabelsRule(
  rule: FormLabelsConventionRule,
  observations: readonly FormLabelObservation[],
  input: EvaluateTokensV2Input,
  violations: TokensV2Violation[],
  specSkips: SpecSkipEntry[],
  covered: CoveredConventionProof[],
): void {
  const ruleId = rule.id ?? 'conventions.formLabels';
  if (rule.platform && rule.platform !== input.platform) return;
  if (!matchesWidth(rule.width, input.viewportWidth)) return;
  if (input.conventionsTruncated ?? input.truncated) {
    specSkips.push({ ruleId, metric: 'formLabels', reason: 'candidates-truncated' });
    return;
  }

  const matched = observations.filter(
    (obs) => obs.pairCount >= 2 && matchesScope(rule.scope, obs.scopeTokens, input.scopeId),
  );
  if (matched.length === 0) {
    specSkips.push({ ruleId, metric: 'formLabels', reason: 'no-visible-form' });
    return;
  }

  const scope = rule.scope ?? 'form';
  const dir = input.direction ?? 'ltr';

  for (const obs of matched) {
    const atomIds = [...new Set(obs.atomIds)].sort(compareCanonicalStrings);
    if (rule.layout !== undefined) {
      if (obs.layout === 'unknown') {
        specSkips.push({ ruleId, metric: 'labelLayout', reason: 'layout-unknown' });
      } else {
        const passed =
          obs.layout === rule.layout ||
          (obs.layout === 'horizontal-neutral' &&
            (rule.layout === 'horizontal-start' || rule.layout === 'horizontal-end'));
        covered.push({
          viewKey: input.viewKey,
          scopeId: input.scopeId,
          ruleId,
          kind: 'formLabels',
          metric: 'labelLayout',
          state: passed ? 'passed' : 'violated',
        });
        if (!passed) {
          violations.push({
            basis: 'project-convention-spec',
            ruleId,
            kind: 'formLabels',
            metric: 'labelLayout',
            scope,
            direction: dir,
            atomIds,
            expected: rule.layout,
            measured: obs.layout,
          });
        }
      }
    }

    if (rule.colon !== undefined && rule.colon !== 'any') {
      const passed =
        rule.colon === 'required' ? obs.colonRatio >= 0.99 : obs.colonRatio <= 0.01;
      covered.push({
        viewKey: input.viewKey,
        scopeId: input.scopeId,
        ruleId,
        kind: 'formLabels',
        metric: 'labelColon',
        state: passed ? 'passed' : 'violated',
      });
      if (!passed) {
        violations.push({
          basis: 'project-convention-spec',
          ruleId,
          kind: 'formLabels',
          metric: 'labelColon',
          scope,
          direction: dir,
          atomIds,
          expected: rule.colon,
          measured: round2(obs.colonRatio),
        });
      }
    }
  }
}

function evaluateTypographyRolesRule(
  rules: readonly TypographyRoleConventionRule[],
  samples: readonly TypographySample[],
  input: EvaluateTokensV2Input,
  violations: TokensV2Violation[],
  specSkips: SpecSkipEntry[],
  proofCandidates: PassedProofCandidate[],
): void {
  for (const [idx, rule] of rules.entries()) {
    const ruleId = rule.id ?? `conventions.typographyRoles[${idx}]`;
    if (rule.platform && rule.platform !== input.platform) continue;
    if (rule.unit !== undefined && rule.unit !== input.unit) {
      throw new RangeError(
        `Convention "${ruleId}" unit "${rule.unit}" does not match platform "${input.platform}" unit "${input.unit}"`,
      );
    }
    if (!matchesWidth(rule.width, input.viewportWidth)) continue;
    if (input.typographyTruncated || input.conventionsTruncated || input.truncated) {
      specSkips.push({ ruleId, metric: 'typographyRoles', reason: 'candidates-truncated' });
      continue;
    }

    const matched = samples.filter((s) => {
      if (s.role !== rule.role || s.ambiguousMixedStyle || s.isDisabled) return false;
      if (!Number.isFinite(s.fontSize) || s.fontSize <= 0) return false;
      const scopeTokens = [s.atomId ?? s.sampleId, `selector:${s.selector}`, ...(s.regionId ? [`regionId:${s.regionId}`] : [])];
      return matchesScope(rule.scope, scopeTokens, input.scopeId);
    });
    if (matched.length === 0) {
      specSkips.push({ ruleId, metric: 'typographyRoles', reason: 'no-matching-samples' });
      continue;
    }

    const tol = rule.tolerance ?? 0.25;
    const dir = input.direction ?? 'ltr';
    const scope = rule.scope ?? rule.role;
    const allowedScale = rule.allowedFontSizes ? prepareSortedScale(rule.allowedFontSizes) : undefined;

    for (const s of matched) {
      const atomId = s.atomId ?? s.sampleId;
      let fontSizeFailed = false;
      let proofValue: number | undefined;

      if (allowedScale) {
        const res = matchTokenValue(allowedScale, s.fontSize, tol);
        if (!res.passed) {
          fontSizeFailed = true;
          violations.push({
            basis: 'project-convention-spec',
            ruleId,
            kind: 'typographyRoles',
            metric: 'fontSize',
            scope,
            direction: dir,
            atomIds: [atomId],
            expected: res.nearest,
            measured: formatMeasuredAgainstNearest(s.fontSize, res.nearest, false, tol),
            unit: input.unit,
            delta: res.delta,
            tolerance: tol,
          });
        } else {
          proofValue = res.nearest;
        }
      }

      if (rule.minFontSize !== undefined && s.fontSize + tol < rule.minFontSize) {
        fontSizeFailed = true;
        violations.push({
          basis: 'project-convention-spec',
          ruleId,
          kind: 'typographyRoles',
          metric: 'fontSize',
          scope,
          direction: dir,
          atomIds: [atomId],
          expected: rule.minFontSize,
          measured: s.fontSize,
          unit: input.unit,
          delta: round2(s.fontSize - rule.minFontSize),
          tolerance: tol,
        });
      }
      if (rule.maxFontSize !== undefined && s.fontSize - tol > rule.maxFontSize) {
        fontSizeFailed = true;
        violations.push({
          basis: 'project-convention-spec',
          ruleId,
          kind: 'typographyRoles',
          metric: 'fontSize',
          scope,
          direction: dir,
          atomIds: [atomId],
          expected: rule.maxFontSize,
          measured: s.fontSize,
          unit: input.unit,
          delta: round2(s.fontSize - rule.maxFontSize),
          tolerance: tol,
        });
      }
      if (!fontSizeFailed && (allowedScale || rule.minFontSize !== undefined || rule.maxFontSize !== undefined)) {
        proofCandidates.push({
          viewKey: input.viewKey,
          scopeId: input.scopeId,
          ruleId,
          atomIds: [atomId],
          fact: 'fontSize',
          value: proofValue ?? s.fontSize,
          verified: true,
        });
      }

      if (rule.allowedFontWeights && s.fontWeight !== undefined) {
        if (!rule.allowedFontWeights.some((w) => Math.abs(w - s.fontWeight!) <= 1)) {
          violations.push({
            basis: 'project-convention-spec',
            ruleId,
            kind: 'typographyRoles',
            metric: 'fontWeight',
            scope,
            direction: dir,
            atomIds: [atomId],
            expected: rule.allowedFontWeights.join(' | '),
            measured: s.fontWeight,
          });
        }
      }

      if ((rule.minLineHeightRatio !== undefined || rule.maxLineHeightRatio !== undefined) && s.lineHeight !== undefined && s.lineHeight > 0) {
        const ratio = round2(s.lineHeight / s.fontSize);
        if (rule.minLineHeightRatio !== undefined && ratio + 1e-6 < rule.minLineHeightRatio) {
          violations.push({
            basis: 'project-convention-spec',
            ruleId,
            kind: 'typographyRoles',
            metric: 'lineHeightRatio',
            scope,
            direction: dir,
            atomIds: [atomId],
            expected: rule.minLineHeightRatio,
            measured: ratio,
          });
        } else if (rule.maxLineHeightRatio !== undefined && ratio - 1e-6 > rule.maxLineHeightRatio) {
          violations.push({
            basis: 'project-convention-spec',
            ruleId,
            kind: 'typographyRoles',
            metric: 'lineHeightRatio',
            scope,
            direction: dir,
            atomIds: [atomId],
            expected: rule.maxLineHeightRatio,
            measured: ratio,
          });
        }
      }
    }
  }
}

/**
 * Evaluates L2 `LayoutSpec` discrete tokens and single-view `conventions` on real measurements.
 * Never infers measurements from T0 findings; emits `PassedSpecProof` ONLY for verified passing samples.
 */
export function evaluateTokensV2(input: EvaluateTokensV2Input): EvaluateTokensV2Result {
  const validatedSpec = input.specAlreadyValidated ? input.spec : parseLayoutSpec(input.spec);

  const violations: TokensV2Violation[] = [];
  const specSkips: SpecSkipEntry[] = [];
  const proofCandidates: PassedProofCandidate[] = [];
  const coveredConventions: CoveredConventionProof[] = [];
  let evaluatedSampleCount = 0;

  const numericSamples = input.samples ?? [];
  const brandSamples = input.brandColorSamples ?? [];

  for (const set of validatedSpec.designTokens ?? []) {
    if (!matchesPlatformAndScheme(set, input.platform, input.unit, input.viewportWidth, input.scheme)) {
      continue;
    }

    if (input.tokenTruncated ?? input.truncated) {
      specSkips.push({ ruleId: set.id, metric: 'designTokens', reason: 'candidates-truncated' });
      continue;
    }

    const sortedByMetric = new Map<TokenMetric, readonly number[]>();
    for (const metric of ['spacing', 'borderRadius', 'fontSize', 'controlHeight'] as const) {
      const vals = set.values[metric];
      if (vals && vals.length > 0) {
        sortedByMetric.set(metric, prepareSortedScale(vals));
      }
    }

    let evaluatedFontSizeForSet = 0;

    for (const sample of numericSamples) {
      const scale = sortedByMetric.get(sample.metric);
      if (!scale) continue;
      if (!matchesScope(set.scope, sample.scopeTokens, input.scopeId)) continue;
      if (!Number.isFinite(sample.value) || sample.value < 0) continue;

      evaluatedSampleCount++;
      if (sample.metric === 'fontSize') evaluatedFontSizeForSet++;
      const match = matchTokenValue(scale, sample.value, set.tolerance);
      if (match.passed) {
        if (sample.metric === 'borderRadius' || sample.metric === 'fontSize') {
          proofCandidates.push({
            viewKey: input.viewKey,
            scopeId: input.scopeId,
            ruleId: set.id,
            atomIds: [sample.atomId],
            fact: sample.metric,
            value: match.nearest,
            verified: true,
          });
        }
      } else {
        const violation: TokenViolation = {
          basis: 'project-token-spec',
          ruleId: set.id,
          scope: set.scope,
          atomIds: [sample.atomId],
          metric: sample.metric,
          unit: set.unit,
          measured: formatMeasuredAgainstNearest(sample.value, match.nearest, false, set.tolerance),
          nearest: match.nearest,
          delta: match.delta,
          tolerance: set.tolerance,
        };
        violations.push(violation);
      }
    }
    if (sortedByMetric.has('fontSize') && evaluatedFontSizeForSet === 0) {
      specSkips.push({ ruleId: set.id, metric: 'fontSize', reason: 'no-font-size-samples' });
    }

    if (set.brandColors && set.brandColors.length > 0) {
      const normalizedExpected = set.brandColors.map((c) => normalizeHexColor(c));
      const expectedSet = new Set(normalizedExpected);
      for (const sample of brandSamples) {
        if (!matchesScope(set.scope, sample.scopeTokens, input.scopeId)) continue;
        let normalizedMeasured: string;
        try {
          normalizedMeasured = normalizeHexColor(sample.color);
        } catch {
          specSkips.push({
            ruleId: set.id,
            metric: 'brandColor',
            reason: 'unparseable-color-sample',
          });
          continue;
        }
        evaluatedSampleCount++;
        if (expectedSet.has(normalizedMeasured)) {
          proofCandidates.push({
            viewKey: input.viewKey,
            scopeId: input.scopeId,
            ruleId: set.id,
            atomIds: [sample.atomId],
            fact: 'brandColor',
            value: normalizedMeasured,
            verified: true,
          });
        } else {
          violations.push({
            basis: 'project-token-spec',
            ruleId: set.id,
            scope: set.scope,
            atomIds: [sample.atomId],
            metric: 'brandColor',
            measured: normalizedMeasured,
            expected: normalizedExpected,
          });
        }
      }
    }
  }

  const conventions = input.spec.conventions;
  if (conventions) {
    if (conventions.drawerActions) {
      evaluateActionBarRule(
        'drawerActions',
        conventions.drawerActions,
        input.actionBars ?? [],
        input,
        violations,
        specSkips,
        coveredConventions,
      );
    }
    if (conventions.modalActions) {
      evaluateActionBarRule(
        'modalActions',
        conventions.modalActions,
        input.actionBars ?? [],
        input,
        violations,
        specSkips,
        coveredConventions,
      );
    }
    if (conventions.formLabels) {
      evaluateFormLabelsRule(
        conventions.formLabels,
        input.formLabels ?? [],
        input,
        violations,
        specSkips,
        coveredConventions,
      );
    }
    if (conventions.controlHeights && conventions.controlHeights.length > 0) {
      evaluateControlHeightsRule(
        conventions.controlHeights,
        input.typographySamples ?? [],
        input,
        violations,
        specSkips,
        proofCandidates,
        matchesWidth,
        matchesScope,
      );
    }
    if (conventions.typographyRoles && conventions.typographyRoles.length > 0) {
      evaluateTypographyRolesRule(
        conventions.typographyRoles,
        input.typographySamples ?? [],
        input,
        violations,
        specSkips,
        proofCandidates,
      );
    }
    if (conventions.siblingSpacing?.length) {
      evaluateSiblingSpacingRules(conventions.siblingSpacing, input, violations, specSkips, proofCandidates, matchesWidth, matchesScope);
    }
    if (conventions.maxTextLines?.length) {
      evaluateMaxTextLinesRules(conventions.maxTextLines, input, violations, specSkips, proofCandidates, matchesWidth, matchesScope);
    }
    if (conventions.edgeToEdgeSurfaces?.length) {
      evaluateEdgeToEdgeSurfaceRules(conventions.edgeToEdgeSurfaces, input, violations, specSkips, proofCandidates, matchesWidth, matchesScope);
    }
    if (conventions.darkSurfaceSlots?.length) {
      evaluateDarkSurfaceSlotRules(conventions.darkSurfaceSlots, input, violations, specSkips, proofCandidates, matchesWidth, matchesScope);
    }
    if (conventions.equalWidthGroups?.length) {
      evaluateEqualWidthGroupRules(conventions.equalWidthGroups, input, violations, specSkips, proofCandidates, matchesWidth, matchesScope);
    }
  }

  // Cross-rule invariant: if ANY matching rule reports a violation for an atom on a fact's metric,
  // revoke ALL `PassedSpecProof` candidates for that atom on that fact.
  const violatedByFact = new Map<string, Set<string>>();
  const recordViolationFact = (fact: string, atomIds: readonly string[]) => {
    let set = violatedByFact.get(fact);
    if (!set) {
      set = new Set<string>();
      violatedByFact.set(fact, set);
    }
    for (const id of atomIds) set.add(id);
  };
  for (const v of violations) {
    if (v.metric === 'fontSize') recordViolationFact('fontSize', v.atomIds);
    else if (v.metric === 'controlHeight') recordViolationFact('controlHeight', v.atomIds);
    else if (v.metric === 'borderRadius') recordViolationFact('borderRadius', v.atomIds);
    else if (v.metric === 'brandColor') recordViolationFact('brandColor', v.atomIds);
    else if (v.metric === 'siblingSpacing' || v.metric === 'separatorClearance') recordViolationFact('siblingSpacing', v.atomIds);
    else if (v.metric === 'maxTextLines') recordViolationFact('maxTextLines', v.atomIds);
    else if (v.metric === 'safeAreaCoverage') recordViolationFact('edgeToEdgeSurface', v.atomIds);
    else if (v.metric === 'darkSurfaceLuminance' || v.metric === 'darkSurfaceWhitePatch') recordViolationFact('darkSurfaceSlot', v.atomIds);
    else if (v.metric === 'equalWidth') recordViolationFact('equalWidth', v.atomIds);
  }
  for (const p of proofCandidates) {
    if (p.truncated) recordViolationFact(p.fact, p.atomIds);
  }
  const cleanProofCandidates = proofCandidates.filter((p) => {
    if (p.truncated) return false;
    const violated = violatedByFact.get(p.fact);
    return !violated || !p.atomIds.some((id) => violated.has(id));
  });

  return {
    violations,
    specSkips,
    passedProofs: buildPassedSpecProofs(cleanProofCandidates),
    coveredConventions,
    evaluatedSampleCount,
  };
}
