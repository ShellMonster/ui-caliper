import { round2 } from '../../geometry.js';
import { compareCanonicalStrings } from '../../order.js';
import { buildBoundedSpatialIndex } from '../../spatial-index.js';
import type { VisualAtom } from '../../types/atom.js';
import type { LayoutScope } from '../../types/l2/spec.js';
import { formatMeasuredAgainstNearest, matchTokenValue, prepareSortedScale } from './nearest.js';
import type { PassedProofCandidate } from './proofs.js';
import type {
  EvaluateTokensV2Input,
  MaxTextLinesConventionRule,
  SiblingSpacingConventionRule,
  SpecSkipEntry,
  TokensV2Violation,
} from './types.js';

type WidthMatcher = (
  width: SiblingSpacingConventionRule['width'],
  viewportWidth: number,
) => boolean;
type ScopeMatcher = (
  scope: LayoutScope | undefined,
  sampleScopeTokens: readonly string[] | undefined,
  viewScopeId: string,
) => boolean;

export function atomScopeTokens(atom: VisualAtom): string[] {
  const tokens = [atom.id, `selector:${atom.selector}`];
  if (atom.testId) tokens.push(`testId:${atom.testId}`);
  if (atom.regionId) tokens.push(`regionId:${atom.regionId}`);
  if (atom.directParentId) tokens.push(`parent:${atom.directParentId}`);
  if (atom.scopeTokens) tokens.push(...atom.scopeTokens);
  return tokens;
}

export function evaluateSiblingSpacingRules(
  rules: readonly SiblingSpacingConventionRule[],
  input: EvaluateTokensV2Input,
  violations: TokensV2Violation[],
  specSkips: SpecSkipEntry[],
  proofCandidates: PassedProofCandidate[],
  matchesWidth: WidthMatcher,
  matchesScope: ScopeMatcher,
): void {
  const atoms = input.retainedAtoms ?? [];
  const separators = input.separatorRects ?? [];
  const dir = input.direction ?? 'ltr';

  for (const [idx, rule] of rules.entries()) {
    const ruleId = rule.id ?? `conventions.siblingSpacing[${idx}]`;
    if (rule.platform && rule.platform !== input.platform) continue;
    if (rule.unit !== undefined && rule.unit !== input.unit) {
      throw new RangeError(
        `Convention "${ruleId}" unit "${rule.unit}" does not match platform "${input.platform}" unit "${input.unit}"`,
      );
    }
    if (!matchesWidth(rule.width, input.viewportWidth)) continue;
    if (input.conventionsTruncated || input.truncated) {
      specSkips.push({ ruleId, metric: 'siblingSpacing', reason: 'candidates-truncated' });
      continue;
    }

    const matched = atoms.filter(
      (a) =>
        !a.isDisabled &&
        a.rect.width > 0 &&
        a.rect.height > 0 &&
        matchesScope(rule.scope, atomScopeTokens(a), input.scopeId),
    );
    if (matched.length === 0) {
      specSkips.push({ ruleId, metric: 'siblingSpacing', reason: 'no-matching-siblings' });
      continue;
    }

    const axis = rule.axis ?? 'vertical';
    const tol = rule.tolerance ?? 0.5;
    const scope = rule.scope ?? 'siblings';
    const allowedScale = rule.allowedGaps ? prepareSortedScale(rule.allowedGaps) : undefined;
    const needsGapCheck =
      allowedScale !== undefined || rule.minGap !== undefined || rule.maxGap !== undefined;

    let pairsChecked = 0;
    if (needsGapCheck) {
      const byParent = new Map<string, VisualAtom[]>();
      for (const a of matched) {
        const key = a.directParentId ?? a.regionId ?? 'root';
        const list = byParent.get(key);
        if (list) {
          if (list.length < 64) list.push(a);
        } else {
          byParent.set(key, [a]);
        }
      }

      for (const group of byParent.values()) {
        if (group.length < 2) continue;
        const ordered = [...group].sort((a, b) =>
          axis === 'vertical'
            ? a.rect.top - b.rect.top || a.rect.left - b.rect.left
            : a.rect.left - b.rect.left || a.rect.top - b.rect.top,
        );
        for (let i = 0; i < ordered.length - 1; i++) {
          const a = ordered[i];
          const b = ordered[i + 1];
          if (a.ancestorAtomIds.includes(b.id) || b.ancestorAtomIds.includes(a.id)) continue;
          const gap =
            axis === 'vertical' ? b.rect.top - a.rect.bottom : b.rect.left - a.rect.right;
          if (!Number.isFinite(gap) || gap < 0 || gap > 512) continue;
          pairsChecked++;
          let failed = false;
          let proofVal = round2(gap);

          if (allowedScale) {
            const m = matchTokenValue(allowedScale, gap, tol);
            if (!m.passed) {
              failed = true;
              violations.push({
                basis: 'project-convention-spec',
                ruleId,
                kind: 'siblingSpacing',
                metric: 'siblingSpacing',
                scope,
                direction: dir,
                atomIds: [a.id, b.id],
                expected: m.nearest,
                measured: formatMeasuredAgainstNearest(gap, m.nearest, false, tol),
                unit: input.unit,
                delta: m.delta,
                tolerance: tol,
              });
            } else {
              proofVal = m.nearest;
            }
          }
          if (rule.minGap !== undefined && gap + tol < rule.minGap) {
            failed = true;
            violations.push({
              basis: 'project-convention-spec',
              ruleId,
              kind: 'siblingSpacing',
              metric: 'siblingSpacing',
              scope,
              direction: dir,
              atomIds: [a.id, b.id],
              expected: rule.minGap,
              measured: round2(gap),
              unit: input.unit,
              delta: round2(gap - rule.minGap),
              tolerance: tol,
            });
          }
          if (rule.maxGap !== undefined && gap - tol > rule.maxGap) {
            failed = true;
            violations.push({
              basis: 'project-convention-spec',
              ruleId,
              kind: 'siblingSpacing',
              metric: 'siblingSpacing',
              scope,
              direction: dir,
              atomIds: [a.id, b.id],
              expected: rule.maxGap,
              measured: round2(gap),
              unit: input.unit,
              delta: round2(gap - rule.maxGap),
              tolerance: tol,
            });
          }
          if (!failed) {
            proofCandidates.push({
              viewKey: input.viewKey,
              scopeId: input.scopeId,
              ruleId,
              atomIds: [a.id, b.id],
              fact: 'siblingSpacing',
              value: proofVal,
              verified: true,
            });
          }
        }
      }
      if (pairsChecked === 0 && rule.minSeparatorClearance === undefined) {
        specSkips.push({ ruleId, metric: 'siblingSpacing', reason: 'no-adjacent-pairs' });
      }
    }

    if (rule.minSeparatorClearance !== undefined) {
      const MAX_SEP_VIOLATIONS_PER_RULE = 64;
      const horizSeps = separators.filter((s) => s.height <= 4 && s.width >= 40);
      if (horizSeps.length === 0) {
        specSkips.push({ ruleId, metric: 'separatorClearance', reason: 'no-separators' });
      } else {
        // 2D STR R-Tree over horizontal separators eliminates O(N*S) scans when separators are
        // horizontally offset from controls, while canonical ID order guarantees deterministic caps.
        const sepIndex = buildBoundedSpatialIndex(
          horizSeps.map((sep, si) => ({
            minX: sep.left,
            maxX: sep.right,
            minY: sep.top,
            maxY: sep.bottom,
            orderKey: String(si),
            value: sep,
          })),
        );
        const orderedControls = [...matched].sort((x, y) => compareCanonicalStrings(x.id, y.id));

        let sepChecked = 0;
        let sepViolationsEmitted = 0;
        let sepViolationsCapped = false;
        let sepQueryTruncated = false;

        for (let ci = 0; ci < orderedControls.length; ci++) {
          const a = orderedControls[ci];
          if (sepViolationsCapped) {
            proofCandidates.push({
              viewKey: input.viewKey,
              scopeId: input.scopeId,
              ruleId,
              atomIds: [a.id],
              fact: 'siblingSpacing',
              value: 0,
              verified: false,
              truncated: true,
            });
            continue;
          }
          const r = a.visualRect ?? a.rect;
          const minOx = Math.min(20, r.width * 0.5);
          const sepQuery = sepIndex.queryBounded(r.left, r.top - 64, r.right, r.bottom + 64);
          if (!sepQuery.complete) {
            sepQueryTruncated = true;
            proofCandidates.push({
              viewKey: input.viewKey,
              scopeId: input.scopeId,
              ruleId,
              atomIds: [a.id],
              fact: 'siblingSpacing',
              value: 0,
              verified: false,
              truncated: true,
            });
            continue;
          }
          const localSeps = sepQuery.items;
          let bestAbove = Number.POSITIVE_INFINITY;
          let bestBelow = Number.POSITIVE_INFINITY;

          for (const sep of localSeps) {
            const ox = Math.min(r.right, sep.right) - Math.max(r.left, sep.left);
            if (ox < minOx) continue;
            if (sep.top >= r.bottom) {
              const dist = sep.top - r.bottom;
              if (dist <= 64 && dist < bestBelow) bestBelow = dist;
            } else if (sep.bottom <= r.top) {
              const dist = r.top - sep.bottom;
              if (dist <= 64 && dist < bestAbove) bestAbove = dist;
            }
          }

          const nearestDists: number[] = [];
          if (bestBelow <= 64) nearestDists.push(bestBelow);
          if (bestAbove <= 64) nearestDists.push(bestAbove);
          if (nearestDists.length === 0) continue;

          const failingDists: number[] = [];
          const passingDists: number[] = [];
          for (const dist of nearestDists) {
            sepChecked++;
            if (dist + tol < rule.minSeparatorClearance) {
              failingDists.push(dist);
            } else {
              passingDists.push(dist);
            }
          }

          for (const dist of failingDists) {
            if (sepViolationsEmitted < MAX_SEP_VIOLATIONS_PER_RULE) {
              sepViolationsEmitted++;
              violations.push({
                basis: 'project-convention-spec',
                ruleId,
                kind: 'siblingSpacing',
                metric: 'separatorClearance',
                scope,
                direction: dir,
                atomIds: [a.id],
                expected: rule.minSeparatorClearance,
                measured: round2(dist),
                unit: input.unit,
                delta: round2(dist - rule.minSeparatorClearance),
                tolerance: tol,
              });
              if (sepViolationsEmitted >= MAX_SEP_VIOLATIONS_PER_RULE) {
                sepViolationsCapped = true;
                break;
              }
            } else {
              sepViolationsCapped = true;
              break;
            }
          }

          // Never issue passed proof if this control had any violation or if truncation was reached.
          if (failingDists.length === 0 && !sepViolationsCapped && passingDists.length > 0) {
            proofCandidates.push({
              viewKey: input.viewKey,
              scopeId: input.scopeId,
              ruleId,
              atomIds: [a.id],
              fact: 'siblingSpacing',
              value: round2(Math.min(...passingDists)),
              verified: true,
            });
          }
        }
        if (sepQueryTruncated) {
          specSkips.push({ ruleId, metric: 'separatorClearance', reason: 'candidates-truncated' });
        }
        if (sepViolationsCapped) {
          specSkips.push({ ruleId, metric: 'separatorClearance', reason: 'violations-capped' });
        } else if (!sepQueryTruncated && sepChecked === 0) {
          specSkips.push({ ruleId, metric: 'separatorClearance', reason: 'no-adjacent-separators' });
        }
      }
    }
  }
}

export function evaluateMaxTextLinesRules(
  rules: readonly MaxTextLinesConventionRule[],
  input: EvaluateTokensV2Input,
  violations: TokensV2Violation[],
  specSkips: SpecSkipEntry[],
  proofCandidates: PassedProofCandidate[],
  matchesWidth: WidthMatcher,
  matchesScope: ScopeMatcher,
): void {
  const samples = input.typographySamples ?? [];
  const atoms = input.retainedAtoms ?? [];
  const dir = input.direction ?? 'ltr';

  for (const [idx, rule] of rules.entries()) {
    const ruleId = rule.id ?? `conventions.maxTextLines[${idx}]`;
    if (rule.platform && rule.platform !== input.platform) continue;
    if (!matchesWidth(rule.width, input.viewportWidth)) continue;
    if (input.typographyTruncated || input.conventionsTruncated || input.truncated) {
      specSkips.push({ ruleId, metric: 'maxTextLines', reason: 'candidates-truncated' });
      continue;
    }

    const candidates: Array<{ readonly id: string; readonly lines: number }> = [];
    const seen = new Set<string>();

    for (const s of samples) {
      if (s.isDisabled || s.lineCount === undefined || !Number.isFinite(s.lineCount)) continue;
      if (rule.role && s.role !== rule.role) continue;
      const id = s.atomId ?? s.sampleId;
      const tokens = [
        id,
        `selector:${s.selector}`,
        ...(s.regionId ? [`regionId:${s.regionId}`] : []),
        ...(s.scopeTokens ?? []),
      ];
      if (!matchesScope(rule.scope, tokens, input.scopeId)) continue;
      seen.add(id);
      candidates.push({ id, lines: s.lineCount });
    }

    for (const a of atoms) {
      if (a.isDisabled || seen.has(a.id)) continue;
      const lines = a.wrappedLineCount ?? a.lineCount;
      if (lines === undefined || !Number.isFinite(lines)) continue;
      if (
        rule.role &&
        a.role !== rule.role &&
        a.subKind !== rule.role &&
        a.controlTag !== rule.role
      ) {
        continue;
      }
      if (!matchesScope(rule.scope, atomScopeTokens(a), input.scopeId)) continue;
      seen.add(a.id);
      candidates.push({ id: a.id, lines });
    }

    if (candidates.length === 0) {
      specSkips.push({ ruleId, metric: 'maxTextLines', reason: 'no-line-count-evidence' });
      continue;
    }

    const scope = rule.scope ?? rule.role ?? 'text';
    for (const c of candidates) {
      if (c.lines > rule.maxLines) {
        violations.push({
          basis: 'project-convention-spec',
          ruleId,
          kind: 'maxTextLines',
          metric: 'maxTextLines',
          scope,
          direction: dir,
          atomIds: [c.id],
          expected: rule.maxLines,
          measured: c.lines,
          delta: c.lines - rule.maxLines,
        });
      } else {
        proofCandidates.push({
          viewKey: input.viewKey,
          scopeId: input.scopeId,
          ruleId,
          atomIds: [c.id],
          fact: 'maxTextLines',
          value: rule.maxLines,
          verified: true,
        });
      }
    }
  }
}
