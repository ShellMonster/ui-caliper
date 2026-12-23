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
    let excludedArea = 0;
    for (const ex of w.exclude) {
      const ov = intersectBoxRects(w.plot, ex);
      if (ov) excludedArea += ov.width * ov.height;
    }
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
