import {
  isMultiLineControlAtom,
  isToggleOrRangeWidget,
  resolveEffectiveVisualHeight,
} from '../../control-visual-metrics.js';
import { round2 } from '../../geometry.js';
import type { VisualAtom } from '../../types/atom.js';
import type { LayoutScope } from '../../types/l2/spec.js';
import type { TypographySample } from '../../types/typography.js';
import { formatMeasuredAgainstNearest, matchTokenValue, prepareSortedScale } from './nearest.js';
import type { PassedProofCandidate } from './proofs.js';
import type {
  ControlHeightConventionRule,
  EvaluateTokensV2Input,
  SpecSkipEntry,
  TokensV2Violation,
} from './types.js';

function matchesControlRole(sampleRole: string, ruleRole: string): boolean {
  if (sampleRole === ruleRole) return true;
  if ((ruleRole === 'field' || ruleRole === 'field-value') && (sampleRole === 'field' || sampleRole === 'field-value')) {
    return true;
  }
  return false;
}

function atomRoleForControlHeight(atom: VisualAtom): string {
  if (atom.isEdgeHandle === true) return 'edge-handle';
  if (atom.isFloatingTool === true) return 'floating-tool';
  if (atom.isCornerDismissButton === true) return 'corner-dismiss';
  if (
    atom.controlTag === 'icon-button' ||
    atom.isGraphicControl === true ||
    atom.isCircularControl === true
  ) {
    return 'icon-button';
  }
  if (isToggleOrRangeWidget(atom)) {
    return atom.controlTag ?? atom.role ?? 'toggle';
  }
  if (isMultiLineControlAtom(atom)) return 'multiline-control';
  if (atom.subKind === 'segmented' || atom.controlTag === 'segmented') return 'segmented-tab';
  if (
    atom.controlTag === 'select' ||
    atom.controlTag === 'combobox' ||
    atom.role === 'combobox' ||
    /^(select|spinner|axpopupbutton|axcombobox|popupbutton|picker|pickerwheel)$/i.test(atom.tag)
  ) {
    return 'select';
  }
  if (atom.subKind === 'field') return 'field-value';
  if (atom.subKind === 'button' || atom.controlTag === 'button') {
    return atom.hasDistinctSurface === true ? 'button-solid' : 'button-ghost';
  }
  return atom.controlTag ?? atom.subKind ?? atom.kind;
}

/**
 * Evaluates `conventions.controlHeights` using the SSOT `resolveIntrinsicVisualRect` helper.
 * Prefers `typographySamples` when present and falls back to retained control atoms
 * when native captures omit typography telemetry (never guesses font sizes).
 */
export function evaluateControlHeightsRule(
  rules: readonly ControlHeightConventionRule[],
  samples: readonly TypographySample[],
  input: EvaluateTokensV2Input,
  violations: TokensV2Violation[],
  specSkips: SpecSkipEntry[],
  proofCandidates: PassedProofCandidate[],
  matchesWidth: (width: ControlHeightConventionRule['width'], viewportWidth: number) => boolean,
  matchesScope: (
    scope: LayoutScope | undefined,
    sampleScopeTokens: readonly string[] | undefined,
    viewScopeId: string,
  ) => boolean,
): void {
  const retainedAtoms = input.retainedAtoms ?? [];
  const atomById = new Map<string, VisualAtom>();
  for (const atom of retainedAtoms) {
    atomById.set(atom.id, atom);
  }

  for (const [idx, rule] of rules.entries()) {
    const ruleId = rule.id ?? `conventions.controlHeights[${idx}]`;
    if (rule.platform && rule.platform !== input.platform) continue;
    if (rule.unit !== undefined && rule.unit !== input.unit) {
      throw new RangeError(
        `Convention "${ruleId}" unit "${rule.unit}" does not match platform "${input.platform}" unit "${input.unit}"`,
      );
    }
    if (!matchesWidth(rule.width, input.viewportWidth)) continue;
    if (input.conventionsTruncated || input.truncated) {
      specSkips.push({ ruleId, metric: 'controlHeights', reason: 'candidates-truncated' });
      continue;
    }

    const candidates: Array<{
      readonly id: string;
      readonly visualHeight: number;
      readonly scopeTokens: readonly string[];
    }> = [];
    const seenIds = new Set<string>();

    for (const s of samples) {
      if (s.isDisabled) continue;
      const id = s.atomId ?? s.sampleId;
      const matchedAtom = s.atomId ? atomById.get(s.atomId) : undefined;
      const effectiveRole = matchedAtom ? atomRoleForControlHeight(matchedAtom) : s.role;
      if (!matchesControlRole(effectiveRole, rule.role)) continue;
      const vh = matchedAtom
        ? resolveEffectiveVisualHeight(matchedAtom)
        : resolveEffectiveVisualHeight({ rect: s.rect, visualRect: s.visualRect, visibleRect: s.visibleRect });
      const scopeTokens = [
        id,
        `selector:${s.selector}`,
        ...(s.regionId ? [`regionId:${s.regionId}`] : []),
        ...(matchedAtom?.testId ? [`testId:${matchedAtom.testId}`] : []),
        ...(s.scopeTokens ?? []),
        ...(matchedAtom?.scopeTokens ?? []),
      ];
      if (!matchesScope(rule.scope, scopeTokens, input.scopeId)) continue;
      seenIds.add(id);
      candidates.push({ id, visualHeight: vh, scopeTokens });
    }

    for (const atom of retainedAtoms) {
      if (atom.kind !== 'control' || atom.isDisabled || seenIds.has(atom.id)) continue;
      const role = atomRoleForControlHeight(atom);
      if (!matchesControlRole(role, rule.role)) continue;
      const scopeTokens = [
        atom.id,
        `selector:${atom.selector}`,
        ...(atom.testId ? [`testId:${atom.testId}`] : []),
        ...(atom.regionId ? [`regionId:${atom.regionId}`] : []),
        ...(atom.scopeTokens ?? []),
      ];
      if (!matchesScope(rule.scope, scopeTokens, input.scopeId)) continue;
      seenIds.add(atom.id);
      candidates.push({
        id: atom.id,
        visualHeight: resolveEffectiveVisualHeight(atom),
        scopeTokens,
      });
    }

    if (candidates.length === 0) {
      specSkips.push({ ruleId, metric: 'controlHeights', reason: 'no-matching-controls' });
      continue;
    }

    const tol = rule.tolerance ?? 0.5;
    const dir = input.direction ?? 'ltr';
    const scope = rule.scope ?? rule.role;
    const allowedScale = rule.allowedVisualHeights
      ? prepareSortedScale(rule.allowedVisualHeights)
      : undefined;

    for (const c of candidates) {
      const vh = c.visualHeight;
      if (!Number.isFinite(vh) || vh <= 0) continue;
      let failed = false;
      let proofValue: number | undefined;

      if (allowedScale) {
        const res = matchTokenValue(allowedScale, vh, tol);
        if (!res.passed) {
          failed = true;
          violations.push({
            basis: 'project-convention-spec',
            ruleId,
            kind: 'controlHeights',
            metric: 'controlHeight',
            scope,
            direction: dir,
            atomIds: [c.id],
            expected: res.nearest,
            measured: formatMeasuredAgainstNearest(vh, res.nearest, false, tol),
            unit: input.unit,
            delta: res.delta,
            tolerance: tol,
          });
        } else {
          proofValue = res.nearest;
        }
      }
      if (rule.minVisualHeight !== undefined && vh + tol < rule.minVisualHeight) {
        failed = true;
        violations.push({
          basis: 'project-convention-spec',
          ruleId,
          kind: 'controlHeights',
          metric: 'controlHeight',
          scope,
          direction: dir,
          atomIds: [c.id],
          expected: rule.minVisualHeight,
          measured: vh,
          unit: input.unit,
          delta: round2(vh - rule.minVisualHeight),
          tolerance: tol,
        });
      }
      if (rule.maxVisualHeight !== undefined && vh - tol > rule.maxVisualHeight) {
        failed = true;
        violations.push({
          basis: 'project-convention-spec',
          ruleId,
          kind: 'controlHeights',
          metric: 'controlHeight',
          scope,
          direction: dir,
          atomIds: [c.id],
          expected: rule.maxVisualHeight,
          measured: vh,
          unit: input.unit,
          delta: round2(vh - rule.maxVisualHeight),
          tolerance: tol,
        });
      }
      if (
        !failed &&
        (allowedScale || rule.minVisualHeight !== undefined || rule.maxVisualHeight !== undefined)
      ) {
        proofCandidates.push({
          viewKey: input.viewKey,
          scopeId: input.scopeId,
          ruleId,
          atomIds: [c.id],
          fact: 'controlHeight',
          value: proofValue ?? vh,
          verified: true,
        });
      }
    }
  }
}
