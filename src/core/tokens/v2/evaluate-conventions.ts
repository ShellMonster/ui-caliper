import { median, relativeLuminance, round2 } from '../../geometry.js';
import type { PixelImage } from '../../png-codec.js';
import type { VisualAtom } from '../../types/atom.js';
import type { BoxRect } from '../../types/bounds.js';
import type { LayoutScope } from '../../types/l2/spec.js';
import { formatMeasuredAgainstNearest, matchTokenValue, prepareSortedScale } from './nearest.js';
import type { PassedProofCandidate } from './proofs.js';
import type {
  DarkSurfaceSlotConventionRule,
  EdgeToEdgeSurfaceConventionRule,
  EqualWidthGroupConventionRule,
  EvaluateTokensV2Input,
  MaxTextLinesConventionRule,
  SiblingSpacingConventionRule,
  SpecSkipEntry,
  TokensV2Violation,
} from './types.js';
import { normalizeHexColor } from './validate.js';

type WidthMatcher = (
  width: SiblingSpacingConventionRule['width'],
  viewportWidth: number,
) => boolean;
type ScopeMatcher = (
  scope: LayoutScope | undefined,
  sampleScopeTokens: readonly string[] | undefined,
  viewScopeId: string,
) => boolean;

function atomScopeTokens(atom: VisualAtom): string[] {
  const tokens = [atom.id, `selector:${atom.selector}`];
  if (atom.testId) tokens.push(`testId:${atom.testId}`);
  if (atom.regionId) tokens.push(`regionId:${atom.regionId}`);
  if (atom.directParentId) tokens.push(`parent:${atom.directParentId}`);
  return tokens;
}

function hexToRgb(hex: string): readonly [number, number, number] | null {
  const m = /^#([0-9a-f]{6})(?:[0-9a-f]{2})?$/i.exec(hex);
  if (!m) return null;
  const n = Number.parseInt(m[1], 16);
  return [(n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff];
}

function sampleRectLuminanceAndWhiteRatio(
  image: PixelImage,
  rect: BoxRect,
  scaleFactor: number,
): { readonly medianLuminance: number; readonly whiteRatio: number } | null {
  const x0 = Math.max(0, Math.floor(rect.left * scaleFactor));
  const y0 = Math.max(0, Math.floor(rect.top * scaleFactor));
  const x1 = Math.min(image.width, Math.ceil(rect.right * scaleFactor));
  const y1 = Math.min(image.height, Math.ceil(rect.bottom * scaleFactor));
  const w = x1 - x0;
  const h = y1 - y0;
  if (w < 2 || h < 2) return null;

  // Bounded <= 16,384 pixel sample (stride automatically scales for large ROIs)
  const total = w * h;
  const stride = total > 16_384 ? Math.ceil(Math.sqrt(total / 16_384)) : 1;
  const lums: number[] = [];
  let whiteCount = 0;
  for (let y = y0; y < y1; y += stride) {
    for (let x = x0; x < x1; x += stride) {
      const idx = (y * image.width + x) * 4;
      const r = image.data[idx];
      const g = image.data[idx + 1];
      const b = image.data[idx + 2];
      const lum = relativeLuminance(r, g, b);
      lums.push(lum);
      const maxC = Math.max(r, g, b);
      const minC = Math.min(r, g, b);
      const sat = maxC > 0 ? (maxC - minC) / maxC : 0;
      if (lum >= 0.72 && maxC >= 215 && sat <= 0.14) whiteCount++;
    }
  }
  if (lums.length === 0) return null;
  return {
    medianLuminance: round2(median(lums)),
    whiteRatio: round2(whiteCount / lums.length),
  };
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
      const horizSeps = separators.filter((s) => s.height <= 4 && s.width >= 40);
      if (horizSeps.length === 0) {
        specSkips.push({ ruleId, metric: 'separatorClearance', reason: 'no-separators' });
      } else {
        let sepChecked = 0;
        for (const a of matched) {
          const r = a.visualRect ?? a.rect;
          for (const sep of horizSeps) {
            const ox = Math.min(r.right, sep.right) - Math.max(r.left, sep.left);
            if (ox < Math.min(20, r.width * 0.5)) continue;
            const dist = r.midY < sep.midY ? sep.top - r.bottom : r.top - sep.bottom;
            if (dist < 0 || dist > 64) continue;
            sepChecked++;
            if (dist + tol < rule.minSeparatorClearance) {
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
            } else {
              proofCandidates.push({
                viewKey: input.viewKey,
                scopeId: input.scopeId,
                ruleId,
                atomIds: [a.id],
                fact: 'siblingSpacing',
                value: round2(dist),
                verified: true,
              });
            }
          }
        }
        if (sepChecked === 0) {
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

export function evaluateEdgeToEdgeSurfaceRules(
  rules: readonly EdgeToEdgeSurfaceConventionRule[],
  input: EvaluateTokensV2Input,
  violations: TokensV2Violation[],
  specSkips: SpecSkipEntry[],
  proofCandidates: PassedProofCandidate[],
  matchesWidth: WidthMatcher,
  matchesScope: ScopeMatcher,
): void {
  const atoms = input.retainedAtoms ?? [];
  const safeArea = input.resolvedSafeArea;
  const dir = input.direction ?? 'ltr';
  const vw = input.viewportWidth;
  const vh = input.viewportHeight;

  for (const [idx, rule] of rules.entries()) {
    const ruleId = rule.id ?? `conventions.edgeToEdgeSurfaces[${idx}]`;
    if (rule.platform && rule.platform !== input.platform) continue;
    if (rule.unit !== undefined && rule.unit !== input.unit) {
      throw new RangeError(
        `Convention "${ruleId}" unit "${rule.unit}" does not match platform "${input.platform}" unit "${input.unit}"`,
      );
    }
    if (!matchesWidth(rule.width, vw)) continue;
    if (input.conventionsTruncated || input.truncated) {
      specSkips.push({ ruleId, metric: 'safeAreaCoverage', reason: 'candidates-truncated' });
      continue;
    }
    if (!safeArea || !safeArea.applicable || vh === undefined || !Number.isFinite(vh) || vh <= 0) {
      specSkips.push({ ruleId, metric: 'safeAreaCoverage', reason: 'safe-area-not-applicable' });
      continue;
    }

    const matched = atoms.filter((a) => matchesScope(rule.scope, atomScopeTokens(a), input.scopeId));
    if (matched.length === 0) {
      specSkips.push({ ruleId, metric: 'safeAreaCoverage', reason: 'surface-not-found' });
      continue;
    }
    if (matched.length > 1) {
      specSkips.push({ ruleId, metric: 'safeAreaCoverage', reason: 'ambiguous-surface' });
      continue;
    }

    const surface = matched[0];
    const rect = surface.visualRect ?? surface.rect;
    const tol = rule.tolerance ?? 1;
    let verifiedCount = 0;
    let anyViolated = false;

    for (const edge of rule.edges) {
      const edgeEv = safeArea[edge];
      if (!edgeEv || !edgeEv.confirmed || edgeEv.inset <= 0) {
        specSkips.push({
          ruleId,
          metric: 'safeAreaCoverage',
          reason: `unconfirmed-safe-area:${edge}`,
        });
        continue;
      }
      verifiedCount++;
      const underCoverage =
        edge === 'top'
          ? Math.max(0, rect.top)
          : edge === 'bottom'
            ? Math.max(0, vh - rect.bottom)
            : edge === 'left'
              ? Math.max(0, rect.left)
              : Math.max(0, vw - rect.right);

      if (underCoverage > tol + 1e-6) {
        anyViolated = true;
        violations.push({
          basis: 'project-convention-spec',
          ruleId,
          kind: 'edgeToEdgeSurfaces',
          metric: 'safeAreaCoverage',
          scope: rule.scope,
          direction: dir,
          atomIds: [surface.id],
          expected: 0,
          measured: round2(underCoverage),
          unit: input.unit,
          delta: round2(underCoverage),
          tolerance: tol,
        });
      }
    }

    if (verifiedCount === rule.edges.length && !anyViolated) {
      proofCandidates.push({
        viewKey: input.viewKey,
        scopeId: input.scopeId,
        ruleId,
        atomIds: [surface.id],
        fact: 'edgeToEdgeSurface',
        value: rule.edges.join(','),
        verified: true,
      });
    }
  }
}

export function evaluateDarkSurfaceSlotRules(
  rules: readonly DarkSurfaceSlotConventionRule[],
  input: EvaluateTokensV2Input,
  violations: TokensV2Violation[],
  specSkips: SpecSkipEntry[],
  proofCandidates: PassedProofCandidate[],
  matchesWidth: WidthMatcher,
  matchesScope: ScopeMatcher,
): void {
  const atoms = input.retainedAtoms ?? [];
  const brandSamples = input.brandColorSamples ?? [];
  const screenshot = input.decodedScreenshot;
  const scaleFactor = input.scaleFactor ?? 1;
  const dir = input.direction ?? 'ltr';

  for (const [idx, rule] of rules.entries()) {
    const ruleId = rule.id ?? `conventions.darkSurfaceSlots[${idx}]`;
    if (rule.platform && rule.platform !== input.platform) continue;
    if (!matchesWidth(rule.width, input.viewportWidth)) continue;
    if (input.scheme !== 'dark') {
      specSkips.push({ ruleId, metric: 'darkSurfaceLuminance', reason: 'not-dark-scheme' });
      continue;
    }
    if (input.conventionsTruncated || input.truncated) {
      specSkips.push({ ruleId, metric: 'darkSurfaceLuminance', reason: 'candidates-truncated' });
      continue;
    }

    const matched = atoms.filter((a) => matchesScope(rule.scope, atomScopeTokens(a), input.scopeId));
    if (matched.length === 0) {
      specSkips.push({ ruleId, metric: 'darkSurfaceLuminance', reason: 'slot-not-found' });
      continue;
    }

    const maxLum = rule.maxLuminance ?? 0.7;
    const maxWhiteRatio = rule.maxWhitePatchRatio ?? 0.35;

    for (const atom of matched) {
      const colorSample = brandSamples.find(
        (c) => c.atomId === atom.id || matchesScope(rule.scope, c.scopeTokens, input.scopeId),
      );
      let measuredLum: number | undefined;
      let whiteRatio: number | undefined;

      if (screenshot) {
        const res = sampleRectLuminanceAndWhiteRatio(
          screenshot,
          atom.visualRect ?? atom.rect,
          scaleFactor,
        );
        if (res) {
          measuredLum = res.medianLuminance;
          whiteRatio = res.whiteRatio;
        }
      }
      if (measuredLum === undefined && colorSample) {
        try {
          const rgb = hexToRgb(normalizeHexColor(colorSample.color));
          if (rgb) measuredLum = round2(relativeLuminance(rgb[0], rgb[1], rgb[2]));
        } catch {
          // ignore unparseable color sample
        }
      }

      if (measuredLum === undefined) {
        specSkips.push({
          ruleId,
          metric: 'darkSurfaceLuminance',
          reason: 'missing-surface-color-evidence',
        });
        continue;
      }

      const failsLum = measuredLum > maxLum + 1e-6;
      const failsWhite = whiteRatio !== undefined && whiteRatio > maxWhiteRatio + 1e-6;
      if (failsLum || failsWhite) {
        violations.push({
          basis: 'project-convention-spec',
          ruleId,
          kind: 'darkSurfaceSlots',
          metric: 'darkSurfaceLuminance',
          scope: rule.scope,
          direction: dir,
          atomIds: [atom.id],
          expected: maxLum,
          measured: measuredLum,
          delta: round2(measuredLum - maxLum),
        });
      } else {
        proofCandidates.push({
          viewKey: input.viewKey,
          scopeId: input.scopeId,
          ruleId,
          atomIds: [atom.id],
          fact: 'darkSurfaceSlot',
          value: 'dark-compliant',
          verified: true,
        });
      }
    }
  }
}

export function evaluateEqualWidthGroupRules(
  rules: readonly EqualWidthGroupConventionRule[],
  input: EvaluateTokensV2Input,
  violations: TokensV2Violation[],
  specSkips: SpecSkipEntry[],
  proofCandidates: PassedProofCandidate[],
  matchesWidth: WidthMatcher,
  matchesScope: ScopeMatcher,
): void {
  const atoms = input.retainedAtoms ?? [];
  const xRailDupes = input.xRailRightDriftAtomIds;
  const dir = input.direction ?? 'ltr';

  for (const [idx, rule] of rules.entries()) {
    const ruleId = rule.id ?? `conventions.equalWidthGroups[${idx}]`;
    if (rule.platform && rule.platform !== input.platform) continue;
    if (rule.unit !== undefined && rule.unit !== input.unit) {
      throw new RangeError(
        `Convention "${ruleId}" unit "${rule.unit}" does not match platform "${input.platform}" unit "${input.unit}"`,
      );
    }
    if (!matchesWidth(rule.width, input.viewportWidth)) continue;
    if (input.conventionsTruncated || input.truncated) {
      specSkips.push({ ruleId, metric: 'equalWidth', reason: 'candidates-truncated' });
      continue;
    }

    const matched = atoms.filter((a) => {
      if (a.kind !== 'control' || a.isDisabled || a.subKind === 'pill') return false;
      if (rule.role) {
        const isFieldRole = rule.role === 'field' || rule.role === 'field-value';
        const atomMatches = isFieldRole
          ? a.subKind === 'field'
          : a.controlTag === rule.role || a.subKind === rule.role || a.role === rule.role;
        if (!atomMatches) return false;
      } else {
        const isInputOrSelect =
          a.subKind === 'field' || a.controlTag === 'select' || a.controlTag === 'combobox';
        if (!isInputOrSelect) return false;
      }
      return matchesScope(rule.scope, atomScopeTokens(a), input.scopeId);
    });

    const minSize = rule.minGroupSize ?? 2;
    const tol = rule.tolerance ?? 2;
    const scope = rule.scope ?? rule.role ?? 'equal-width-group';

    const byParent = new Map<string, VisualAtom[]>();
    for (const a of matched) {
      const k = a.directParentId ?? a.regionId ?? 'root';
      const list = byParent.get(k);
      if (list) {
        if (list.length < 64) list.push(a);
      } else {
        byParent.set(k, [a]);
      }
    }

    let groupsChecked = 0;
    for (const group of byParent.values()) {
      if (group.length < minSize) continue;
      // Verify controls are stacked in the same column (share left or right edge within 12u)
      const leftMed = median(group.map((a) => a.rect.left));
      const rightMed = median(group.map((a) => a.rect.right));
      const col = group.filter(
        (a) => Math.abs(a.rect.left - leftMed) <= 12 || Math.abs(a.rect.right - rightMed) <= 12,
      );
      if (col.length < minSize) continue;
      groupsChecked++;

      const widths = col.map((a) => (a.visualRect ?? a.rect).width);
      const medW = round2(median(widths));

      for (const atom of col) {
        const w = round2((atom.visualRect ?? atom.rect).width);
        const delta = round2(w - medW);
        const alreadyReportedByXRail = xRailDupes?.has(atom.id) === true;

        if (Math.abs(delta) > tol + 1e-6) {
          if (!alreadyReportedByXRail) {
            violations.push({
              basis: 'project-convention-spec',
              ruleId,
              kind: 'equalWidthGroups',
              metric: 'equalWidth',
              scope,
              direction: dir,
              atomIds: [atom.id],
              expected: medW,
              measured: w,
              unit: input.unit,
              delta,
              tolerance: tol,
            });
          }
        } else if (!alreadyReportedByXRail) {
          proofCandidates.push({
            viewKey: input.viewKey,
            scopeId: input.scopeId,
            ruleId,
            atomIds: [atom.id],
            fact: 'equalWidth',
            value: medW,
            verified: true,
          });
        }
      }
    }

    if (groupsChecked === 0) {
      specSkips.push({ ruleId, metric: 'equalWidth', reason: 'insufficient-column-group' });
    }
  }
}
