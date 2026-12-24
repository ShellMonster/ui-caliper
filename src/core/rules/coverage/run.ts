import { compareCanonicalStrings } from '../../order.js';
import type { PixelImage } from '../../png-codec.js';
import type { ProbeVerdict } from '../../types/l0/extensions.js';
import type { ExtractedPageContext } from '../../types/observation.js';
import { evaluateEmptyChartCanvas, type PlotWitness } from './empty-chart-canvas.js';
import { evaluateGluedDoubleVButtons, type GluedButtonItem } from './glued-buttons.js';
import { evaluateSiblingTextOccluded, type CoverWitness } from './sibling-text-occluded.js';
import { evaluateStickyColumnMidClip, type PinWitness } from './sticky-column-mid-clip.js';
import { evaluateTokenMidBreak, type BreakWitness } from './token-mid-break.js';
import type { CoverageFindingCandidate, CoverageRuleSkip } from './types.js';

export type { CoverageDeltaKind, CoverageFindingCandidate, CoverageRuleOutput, CoverageRuleSkip } from './types.js';
export { evaluateSiblingTextOccluded } from './sibling-text-occluded.js';
export { evaluateEmptyChartCanvas } from './empty-chart-canvas.js';
export { evaluateTokenMidBreak } from './token-mid-break.js';
export { evaluateStickyColumnMidClip } from './sticky-column-mid-clip.js';
export {
  evaluateGluedDoubleVButtons,
  hasDoubleVNotch,
  hasFlattenedSeam,
  shouldExcludeFromSegmentedTrack,
  type ButtonCornerRadiiInput,
  type GluedButtonItem,
} from './glued-buttons.js';

export interface RunCoverageOptions {
  readonly pixels?: PixelImage;
  readonly buttonCorners?: readonly GluedButtonItem[];
  readonly maxCandidates?: number;
}

export interface RunCoverageResult {
  readonly candidates: readonly CoverageFindingCandidate[];
  readonly verdicts: readonly ProbeVerdict[];
  readonly skips: readonly CoverageRuleSkip[];
  readonly truncated: boolean;
  readonly attemptedCandidates: number;
  readonly candidateLimit: number;
}

const DEFAULT_MAX_COVERAGE_CANDIDATES = 128;

/**
 * Orchestrates all Track B1 pure coverage rules (`sibling-text-occluded`, `empty-chart-canvas`,
 * `token-mid-break`, `sticky-column-mid-clip`, and glued double-V `element-crowded`)
 * in deterministic UTF-16 order without mutating the read-only `ExtractedPageContext`.
 */
export function runCoverage(
  ctx: ExtractedPageContext,
  options: RunCoverageOptions = {},
): RunCoverageResult {
  const maxCandidates = Math.max(1, options.maxCandidates ?? DEFAULT_MAX_COVERAGE_CANDIDATES);
  const allCandidates: CoverageFindingCandidate[] = [];
  const allVerdicts: ProbeVerdict[] = [];
  const allSkips: CoverageRuleSkip[] = [];

  if (ctx.witnesses.state === 'measured') {
    const covers: CoverWitness[] = [];
    const plots: PlotWitness[] = [];
    const breaks: BreakWitness[] = [];
    const pins: PinWitness[] = [];

    for (const w of ctx.witnesses.data) {
      if (w.kind === 'cover') covers.push(w);
      else if (w.kind === 'plot') plots.push(w);
      else if (w.kind === 'break') breaks.push(w);
      else if (w.kind === 'pin') pins.push(w);
    }

    const coverOut = evaluateSiblingTextOccluded(covers, ctx.unit);
    const chartOut = evaluateEmptyChartCanvas(plots, options.pixels, ctx.scaleFactor, ctx.unit);
    const breakOut = evaluateTokenMidBreak(breaks, ctx.unit);
    const pinOut = evaluateStickyColumnMidClip(pins, ctx.unit);

    allCandidates.push(
      ...coverOut.candidates,
      ...chartOut.candidates,
      ...breakOut.candidates,
      ...pinOut.candidates,
    );
    allVerdicts.push(
      ...coverOut.verdicts,
      ...chartOut.verdicts,
      ...breakOut.verdicts,
      ...pinOut.verdicts,
    );
    allSkips.push(...coverOut.skips, ...chartOut.skips, ...breakOut.skips, ...pinOut.skips);
  } else if (ctx.witnesses.state === 'not-run') {
    allSkips.push({
      rule: 'sibling-text-occluded',
      reason: ctx.witnesses.reason,
    });
  }

  if (options.buttonCorners && options.buttonCorners.length >= 2) {
    const gluedOut = evaluateGluedDoubleVButtons(options.buttonCorners, {
      frameId: ctx.frameId,
      scopeId: ctx.scopes[0]?.id ?? 'doc:0',
      unit: ctx.unit,
    });
    allCandidates.push(...gluedOut.candidates);
    allVerdicts.push(...gluedOut.verdicts);
    allSkips.push(...gluedOut.skips);
  }

  // Deterministic canonical ordering across rules.
  allCandidates.sort(
    (a, b) =>
      compareCanonicalStrings(a.rule, b.rule) ||
      compareCanonicalStrings(a.frameId, b.frameId) ||
      compareCanonicalStrings(a.subject.scope, b.subject.scope) ||
      compareCanonicalStrings(a.subject.selector, b.subject.selector) ||
      compareCanonicalStrings(a.witnessId, b.witnessId),
  );

  const budgetSkip = allSkips.some(
    (s) => s.reason.includes('truncated') || s.reason.includes('budget-exhausted'),
  );
  const truncated =
    allCandidates.length > maxCandidates ||
    (ctx.witnesses.state === 'measured' && ctx.witnesses.truncated) ||
    budgetSkip;
  return {
    candidates: allCandidates.slice(0, maxCandidates),
    verdicts: allVerdicts,
    skips: allSkips,
    truncated,
    attemptedCandidates: allCandidates.length,
    candidateLimit: maxCandidates,
  };
}
