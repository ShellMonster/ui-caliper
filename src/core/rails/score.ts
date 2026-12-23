import { finalizeFindings } from '../finding-collector.js';
import { round2 } from '../geometry.js';
import type { LayoutFinding } from '../types/l0/finding.js';
import type { GridMetrics } from '../types/l0/metrics.js';
import type { RailGridResult } from '../types/l0/rail.js';
import { MAX_FINDINGS } from './canonical.js';

const MAX_LOW_CONTRAST_SCORE_PENALTY = 18;

/**
 * Computes transparent score penalty from finalized findings.
 * Non-contrast penalties (error: 6, warn: 2.5) halve with each repeat in
 * the same rule, severity, region, overlay, subject kind and peer group.
 * Ungrouped findings keep full weight. Contrast uses separate severity
 * and ratio buckets with a cap on the total contrast penalty.
 */
function computeFindingPenalty(findings: readonly LayoutFinding[]): number {
  let penalty = 0;
  let lowContrastPenalty = 0;
  const repetitions = new Map<string, number>();
  const contrastClusterTail = new Map<string, number>();

  for (const f of findings) {
    const baseWeight = f.severity === 'error' ? 6 : 2.5;
    if (f.rule !== 'low-contrast-text') {
      const group = f.subject.controlGroupId ?? f.subject.directParentId;
      if (!group) {
        penalty += baseWeight;
        continue;
      }
      const key = JSON.stringify([
        f.rule,
        f.severity,
        f.subject.regionId,
        f.subject.fixedOverlayGroupId,
        f.subject.kind,
        group,
      ]);
      const count = repetitions.get(key) ?? 0;
      repetitions.set(key, count + 1);
      penalty += baseWeight * 0.5 ** count;
      continue;
    }
    const ratioBucket =
      f.opticalMetrics?.contrastRatio !== undefined
        ? Math.round(f.opticalMetrics.contrastRatio * 4)
        : -1;
    const clusterKey = `${f.severity}|${ratioBucket}`;
    const prevTail = contrastClusterTail.get(clusterKey);
    if (prevTail === undefined) {
      lowContrastPenalty += baseWeight;
      contrastClusterTail.set(clusterKey, 0);
    } else if (prevTail < 2) {
      const add = Math.min(0.5, 2 - prevTail);
      lowContrastPenalty += add;
      contrastClusterTail.set(clusterKey, prevTail + add);
    }
  }

  return penalty + Math.min(MAX_LOW_CONTRAST_SCORE_PENALTY, lowContrastPenalty);
}

/**
 * Single source of truth for transparent 0..100 `gridScore` computation across initial rail
 * analysis and post-merge stages. Zero-atom frames return 0 (unscorable/empty).
 */
export function computeGridScore(
  metrics: Pick<GridMetrics, 'totalAtoms' | 'railCoverageRatio' | 'offRailRatio'>,
  findings: readonly LayoutFinding[],
): number {
  if (metrics.totalAtoms === 0) return 0;
  const cohesionPenalty =
    metrics.totalAtoms >= 6 && metrics.railCoverageRatio < 0.35
      ? (0.35 - metrics.railCoverageRatio) * 30
      : 0;
  const baseAlignmentScore = 100 - metrics.offRailRatio * 40 - cohesionPenalty;
  const findingPenalty = computeFindingPenalty(findings);
  return round2(Math.max(0, Math.min(100, baseAlignmentScore - findingPenalty)));
}

/**
 * Pure helper to merge additional plugin findings (such as pixel-level optical pill findings)
 * into a RailGridAnalysis with sequential IDs and recalculated transparent metrics.
 */
export function mergeAdditionalFindings<T extends RailGridResult>(
  analysis: T,
  extraFindings: readonly LayoutFinding[],
): T {
  if (extraFindings.length === 0) return analysis;

  const mergedCandidates = [...analysis.findings, ...extraFindings];
  const allFindings = finalizeFindings(mergedCandidates, 'F', MAX_FINDINGS);
  const findingsTruncated = mergedCandidates.length > MAX_FINDINGS;

  const m = analysis.metrics;
  const crossRegionFindingCount = allFindings.filter((f) => f.crossRegion).length;
  const gridScore = computeGridScore(m, allFindings);

  return {
    ...analysis,
    findings: allFindings,
    metrics: {
      ...m,
      findingCount: allFindings.length,
      crossRegionFindingCount,
      gridScore,
    },
    perf: {
      ...analysis.perf,
      ...(findingsTruncated
        ? {
            truncation: {
              ...analysis.perf.truncation,
              findings: {
                limit: MAX_FINDINGS,
                attempted: mergedCandidates.length,
                retained: allFindings.length,
              },
            },
          }
        : {}),
    },
  };
}
