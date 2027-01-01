import { median, relativeLuminance, round2 } from '../../geometry.js';
import type { PixelImage } from '../../png-codec.js';
import type { VisualAtom } from '../../types/atom.js';
import type { BoxRect } from '../../types/bounds.js';
import type { LayoutScope } from '../../types/l2/spec.js';
import { atomScopeTokens } from './evaluate-conventions.js';
import { formatMeasuredAgainstNearest, roundPreservingNonZero } from './nearest.js';
import type { PassedProofCandidate } from './proofs.js';
import type {
  DarkSurfaceSlotConventionRule,
  EdgeToEdgeSurfaceConventionRule,
  EqualWidthGroupConventionRule,
  EvaluateTokensV2Input,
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
  // Return unrounded ratios so threshold checks never falsely pass borderline values (e.g. 0.1049 > 0.1).
  return {
    medianLuminance: median(lums),
    whiteRatio: whiteCount / lums.length,
  };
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

    const checkLum =
      rule.maxLuminance !== undefined ||
      rule.forbidLightBackground === true ||
      rule.maxWhitePatchRatio === undefined;
    const checkWhite =
      rule.maxWhitePatchRatio !== undefined || rule.forbidLightBackground === true;
    const maxLum = rule.maxLuminance ?? 0.7;
    const maxWhiteRatio = rule.maxWhitePatchRatio ?? 0.35;

    // Index atom-bound color samples by atomId so sample ordering never cross-contaminates sibling atoms.
    const samplesByAtomId = new Map<string, string[]>();
    const unboundScopeColors = new Set<string>();
    for (const c of brandSamples) {
      let normalized: string | undefined;
      try {
        normalized = normalizeHexColor(c.color);
      } catch {
        continue;
      }
      if (c.atomId) {
        const list = samplesByAtomId.get(c.atomId);
        if (list) list.push(normalized);
        else samplesByAtomId.set(c.atomId, [normalized]);
      } else if (matchesScope(rule.scope, c.scopeTokens, input.scopeId)) {
        unboundScopeColors.add(normalized);
      }
    }

    for (const atom of matched) {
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

      // If the rule explicitly requires pixel white-patch ratio and no screenshot evidence exists,
      // skip honestly rather than relying on order-dependent or non-pixel fallbacks.
      if (rule.maxWhitePatchRatio !== undefined && whiteRatio === undefined) {
        specSkips.push({
          ruleId,
          metric: 'darkSurfaceWhitePatch',
          reason: 'missing-screenshot',
        });
        continue;
      }

      if (measuredLum === undefined) {
        const atomColors = samplesByAtomId.get(atom.id);
        let chosenHex: string | undefined;
        if (atomColors && atomColors.length > 0) {
          const unique = new Set(atomColors);
          if (unique.size > 1) {
            specSkips.push({
              ruleId,
              metric: 'darkSurfaceLuminance',
              reason: 'ambiguous-surface-color',
            });
            continue;
          }
          chosenHex = atomColors[0];
        } else if (unboundScopeColors.size === 1) {
          chosenHex = [...unboundScopeColors][0];
        } else if (unboundScopeColors.size > 1) {
          specSkips.push({
            ruleId,
            metric: 'darkSurfaceLuminance',
            reason: 'ambiguous-surface-color',
          });
          continue;
        }
        if (chosenHex) {
          const rgb = hexToRgb(chosenHex);
          if (rgb) measuredLum = relativeLuminance(rgb[0], rgb[1], rgb[2]);
        }
      }

      if (measuredLum === undefined && whiteRatio === undefined) {
        specSkips.push({
          ruleId,
          metric: 'darkSurfaceLuminance',
          reason: 'missing-surface-color-evidence',
        });
        continue;
      }

      const failsLum = checkLum && measuredLum !== undefined && measuredLum > maxLum + 1e-9;
      const failsWhite = checkWhite && whiteRatio !== undefined && whiteRatio > maxWhiteRatio + 1e-9;
      if (failsLum) {
        violations.push({
          basis: 'project-convention-spec',
          ruleId,
          kind: 'darkSurfaceSlots',
          metric: 'darkSurfaceLuminance',
          scope: rule.scope,
          direction: dir,
          atomIds: [atom.id],
          expected: maxLum,
          measured: formatMeasuredAgainstNearest(measuredLum!, maxLum, false, 0),
          delta: roundPreservingNonZero(measuredLum! - maxLum),
        });
      }
      if (failsWhite) {
        violations.push({
          basis: 'project-convention-spec',
          ruleId,
          kind: 'darkSurfaceSlots',
          metric: 'darkSurfaceWhitePatch',
          scope: rule.scope,
          direction: dir,
          atomIds: [atom.id],
          expected: maxWhiteRatio,
          measured: formatMeasuredAgainstNearest(whiteRatio!, maxWhiteRatio, false, 0),
          delta: roundPreservingNonZero(whiteRatio! - maxWhiteRatio),
        });
      }
      if (!failsLum && !failsWhite) {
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
