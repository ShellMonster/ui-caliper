import { intersectBoxRects, round2 } from '../../geometry.js';
import { compareCanonicalStrings } from '../../order.js';
import type { CoordUnit } from '../../types/base.js';
import type { ProbeVerdict } from '../../types/l0/extensions.js';
import type { Witness } from '../../types/paint.js';
import type { CoverageFindingCandidate, CoverageRuleOutput, CoverageRuleSkip } from './types.js';

export type CoverWitness = Extract<Witness, { readonly kind: 'cover' }>;

const MIN_DISPERSED_RAYS = 3;
const MIN_LINE_COVERAGE_RATIO = 0.9;

/**
 * Pure L0 evaluator for `sibling-text-occluded`.
 * Consumes pre-cull `cover` witnesses and emits typed candidates + `ProbeVerdict`s.
 * Never re-inserts culled text into rail atoms or gridScore denominators.
 */
export function evaluateSiblingTextOccluded(
  witnesses: readonly CoverWitness[],
  unit: CoordUnit = 'px',
): CoverageRuleOutput {
  const candidates: CoverageFindingCandidate[] = [];
  const verdicts: ProbeVerdict[] = [];
  const skips: CoverageRuleSkip[] = [];
  const seen = new Set<string>();

  const ordered = [...witnesses].sort(
    (a, b) =>
      compareCanonicalStrings(a.frameId, b.frameId) ||
      compareCanonicalStrings(a.subject.scope, b.subject.scope) ||
      compareCanonicalStrings(a.subject.selector, b.subject.selector) ||
      compareCanonicalStrings(a.front.selector, b.front.selector) ||
      compareCanonicalStrings(a.subject.id, b.subject.id),
  );

  for (const w of ordered) {
    if (w.subject.scope !== w.front.scope || w.subject.container !== w.front.container) {
      verdicts.push({
        subject: w.subject,
        rule: 'sibling-text-occluded',
        state: 'unverified',
        reason: 'different-container-or-scope',
      });
      skips.push({
        rule: 'sibling-text-occluded',
        witnessId: w.subject.id,
        reason: 'different-container-or-scope',
      });
      continue;
    }

    if (w.rays < MIN_DISPERSED_RAYS || w.sameFront < MIN_DISPERSED_RAYS) {
      verdicts.push({
        subject: w.subject,
        rule: 'sibling-text-occluded',
        state: 'passed',
        reason: 'insufficient-dispersed-hits',
      });
      continue;
    }

    if (w.lines.length === 0 || w.overlap.width <= 0 || w.overlap.height <= 0) {
      verdicts.push({
        subject: w.subject,
        rule: 'sibling-text-occluded',
        state: 'unverified',
        reason: 'empty-text-line-or-overlap',
      });
      continue;
    }

    let totalLineArea = 0;
    let coveredArea = 0;
    let minPenetration = Infinity;

    for (const line of w.lines) {
      const lineArea = line.width * line.height;
      totalLineArea += lineArea;
      const ov = intersectBoxRects(line, w.front.rect);
      if (ov) {
        coveredArea += ov.width * ov.height;
        const depth = Math.min(ov.width, ov.height);
        if (depth < minPenetration) minPenetration = depth;
      }
    }

    const coverageRatio = totalLineArea > 0 ? coveredArea / totalLineArea : 0;
    if (coverageRatio < MIN_LINE_COVERAGE_RATIO || !Number.isFinite(minPenetration) || minPenetration <= 0) {
      verdicts.push({
        subject: w.subject,
        rule: 'sibling-text-occluded',
        state: 'passed',
        reason: 'below-coverage-threshold',
      });
      continue;
    }

    const dedupKey = `${w.frameId}|${w.subject.scope}|${w.subject.selector}|${w.front.selector}`;
    if (seen.has(dedupKey)) continue;
    seen.add(dedupKey);

    const deltaPx = round2(minPenetration);
    const measuredArea = round2(coveredArea);

    candidates.push({
      rule: 'sibling-text-occluded',
      axis: 'spacing',
      severity: 'error',
      subject: w.subject,
      anchor: w.front,
      witnessId: w.subject.id,
      frameId: w.frameId,
      deltaKind: 'unit',
      deltaValue: deltaPx,
      unit,
      message: `Text at ${w.subject.selector} is occluded by opaque sibling ${w.front.selector} (${Math.round(coverageRatio * 100)}% covered, ${w.sameFront}/${w.rays} interior rays, depth ${deltaPx}${unit})`,
      spacingMetrics: {
        kind: 'overlap',
        measuredPx: measuredArea,
        expectedPx: 0,
        highlightRect: w.overlap,
        evidenceSource: 'dom-paint',
        unit,
      },
    });
    verdicts.push({
      subject: w.subject,
      rule: 'sibling-text-occluded',
      state: 'failed',
      reason: `occluded-${w.opaque}`,
    });
  }

  return { candidates, verdicts, skips };
}
