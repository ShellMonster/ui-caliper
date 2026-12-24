import { intersectBoxRects, round2 } from '../../geometry.js';
import { compareCanonicalStrings } from '../../order.js';
import { inspectChartPlotPixels } from '../../pixel-fallback.js';
import type { PixelImage } from '../../png-codec.js';
import type { CoordUnit } from '../../types/base.js';
import type { ProbeVerdict } from '../../types/l0/extensions.js';
import type { Witness } from '../../types/paint.js';
import type { CoverageFindingCandidate, CoverageRuleOutput, CoverageRuleSkip } from './types.js';

export type PlotWitness = Extract<Witness, { readonly kind: 'plot' }>;

const MIN_PLOT_WIDTH = 120;
const MIN_PLOT_HEIGHT = 60;
const MIN_REMAINING_AREA_RATIO = 0.8;
const UNIFORMITY_THRESHOLD = 0.99;

function round4(n: number): number {
  return Math.round(n * 10_000) / 10_000;
}

function computeClippedUnionArea(
  plot: PlotWitness['plot'],
  excludes: readonly PlotWitness['plot'][],
): number {
  const clipped: PlotWitness['plot'][] = [];
  for (const ex of excludes) {
    const ov = intersectBoxRects(plot, ex);
    if (ov && ov.width > 0 && ov.height > 0) clipped.push(ov);
  }
  if (clipped.length === 0) return 0;
  const xs = new Set<number>();
  for (const r of clipped) {
    xs.add(r.left);
    xs.add(r.right);
  }
  const sortedX = [...xs].sort((a, b) => a - b);
  let unionArea = 0;
  for (let i = 0; i + 1 < sortedX.length; i++) {
    const x0 = sortedX[i];
    const x1 = sortedX[i + 1];
    if (x1 <= x0) continue;
    const intervals: Array<[number, number]> = [];
    for (const r of clipped) {
      if (r.left <= x0 && r.right >= x1) intervals.push([r.top, r.bottom]);
    }
    if (intervals.length === 0) continue;
    intervals.sort((a, b) => a[0] - b[0]);
    let curStart = intervals[0][0];
    let curEnd = intervals[0][1];
    let coveredY = 0;
    for (let j = 1; j < intervals.length; j++) {
      if (intervals[j][0] <= curEnd) {
        curEnd = Math.max(curEnd, intervals[j][1]);
      } else {
        coveredY += curEnd - curStart;
        curStart = intervals[j][0];
        curEnd = intervals[j][1];
      }
    }
    coveredY += curEnd - curStart;
    unionArea += (x1 - x0) * coveredY;
  }
  return unionArea;
}

/**
 * Pure L0 evaluator for `empty-chart-canvas`.
 * - Whenever pixel inspection is truncated/inconclusive (`inspection.truncated === true`),
 *   NEVER emits `empty-chart-canvas` (marks verdict `unverified` and records skip).
 * - Strictly requires `uniformCount > 0.99 * validCount` AND zero credible data ink
 *   (honoring single 1px data dots, near-edge dots, 1px lines, and explicit empty states).
 */
export function evaluateEmptyChartCanvas(
  witnesses: readonly PlotWitness[],
  image: PixelImage | undefined,
  scaleFactor = 1,
  unit: CoordUnit = 'px',
): CoverageRuleOutput {
  const candidates: CoverageFindingCandidate[] = [];
  const verdicts: ProbeVerdict[] = [];
  const skips: CoverageRuleSkip[] = [];

  const ordered = [...witnesses].sort(
    (a, b) =>
      compareCanonicalStrings(a.frameId, b.frameId) ||
      compareCanonicalStrings(a.subject.scope, b.subject.scope) ||
      compareCanonicalStrings(a.subject.selector, b.subject.selector) ||
      compareCanonicalStrings(a.subject.id, b.subject.id),
  );

  for (const w of ordered) {
    if (w.empty === 'yes') {
      verdicts.push({
        subject: w.subject,
        rule: 'empty-chart-canvas',
        state: 'passed',
        reason: 'explicit-empty-state',
      });
      continue;
    }
    if (w.empty === 'unknown') {
      verdicts.push({
        subject: w.subject,
        rule: 'empty-chart-canvas',
        state: 'unverified',
        reason: 'chart-loading-or-unknown-state',
      });
      skips.push({
        rule: 'empty-chart-canvas',
        witnessId: w.subject.id,
        reason: 'chart-loading-or-unknown-state',
      });
      continue;
    }

    if (w.plot.width < MIN_PLOT_WIDTH || w.plot.height < MIN_PLOT_HEIGHT) {
      verdicts.push({
        subject: w.subject,
        rule: 'empty-chart-canvas',
        state: 'unverified',
        reason: 'plot-too-small',
      });
      skips.push({
        rule: 'empty-chart-canvas',
        witnessId: w.subject.id,
        reason: 'plot-too-small',
      });
      continue;
    }

    if (w.ticks < 2 && !w.legend && w.axis !== 'explicit') {
      verdicts.push({
        subject: w.subject,
        rule: 'empty-chart-canvas',
        state: 'unverified',
        reason: 'insufficient-axis-evidence',
      });
      skips.push({
        rule: 'empty-chart-canvas',
        witnessId: w.subject.id,
        reason: 'insufficient-axis-evidence',
      });
      continue;
    }

    const plotArea = w.plot.width * w.plot.height;
    const excludedArea = computeClippedUnionArea(w.plot, w.exclude);
    const remainingRatio = plotArea > 0 ? Math.max(0, plotArea - excludedArea) / plotArea : 0;
    if (remainingRatio < MIN_REMAINING_AREA_RATIO) {
      verdicts.push({
        subject: w.subject,
        rule: 'empty-chart-canvas',
        state: 'unverified',
        reason: 'plot-over-excluded',
      });
      skips.push({
        rule: 'empty-chart-canvas',
        witnessId: w.subject.id,
        reason: 'plot-over-excluded',
      });
      continue;
    }

    if (!image) {
      verdicts.push({
        subject: w.subject,
        rule: 'empty-chart-canvas',
        state: 'unverified',
        reason: 'no-screenshot',
      });
      skips.push({
        rule: 'empty-chart-canvas',
        witnessId: w.subject.id,
        reason: 'no-screenshot',
      });
      continue;
    }

    const inspection = inspectChartPlotPixels(image, w.plot, w.exclude, scaleFactor);
    if (inspection.validCount < 100) {
      verdicts.push({
        subject: w.subject,
        rule: 'empty-chart-canvas',
        state: 'unverified',
        reason: 'insufficient-valid-pixels',
      });
      skips.push({
        rule: 'empty-chart-canvas',
        witnessId: w.subject.id,
        reason: 'insufficient-valid-pixels',
      });
      continue;
    }

    // If data ink was detected even during strided inspection, chart definitely has data!
    if (inspection.hasCredibleDataInk) {
      verdicts.push({
        subject: w.subject,
        rule: 'empty-chart-canvas',
        state: 'passed',
        reason: 'data-ink-detected',
      });
      continue;
    }

    // Contract invariant: never emit `empty-chart-canvas` when pixel inspection was truncated/strided!
    if (inspection.truncated) {
      verdicts.push({
        subject: w.subject,
        rule: 'empty-chart-canvas',
        state: 'unverified',
        reason: 'pixel-inspection-truncated',
      });
      skips.push({
        rule: 'empty-chart-canvas',
        witnessId: w.subject.id,
        reason: 'pixel-inspection-truncated',
      });
      continue;
    }

    const strictlyEmpty = inspection.uniformCount > UNIFORMITY_THRESHOLD * inspection.validCount;
    if (!strictlyEmpty) {
      verdicts.push({
        subject: w.subject,
        rule: 'empty-chart-canvas',
        state: 'passed',
        reason: 'non-uniform-plot',
      });
      continue;
    }

    const deltaRatio = round4(inspection.uniformRatio - UNIFORMITY_THRESHOLD);
    const pct = round2(inspection.uniformRatio * 100);

    candidates.push({
      rule: 'empty-chart-canvas',
      axis: 'optical',
      severity: 'warn',
      subject: w.subject,
      anchor: w.subject,
      witnessId: w.subject.id,
      frameId: w.frameId,
      deltaKind: 'ratio',
      deltaValue: deltaRatio,
      unit,
      message: `No data ink detected inside chart plot at ${w.subject.selector} (${pct}% uniform across ${inspection.validCount} pixels, ticks=${w.ticks})`,
      chartMetrics: {
        plotRect: w.plot,
        uniformRatio: round4(inspection.uniformRatio),
        validPixels: inspection.validCount,
        ticks: w.ticks,
        legend: w.legend,
      },
    });
    verdicts.push({
      subject: w.subject,
      rule: 'empty-chart-canvas',
      state: 'failed',
      reason: 'uniform-empty-plot',
    });
  }

  return { candidates, verdicts, skips };
}
