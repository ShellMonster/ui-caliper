import type { VisualAtom } from '../types/atom.js';
import type { ReportLang } from '../types/base.js';
import type { FocusProbeEvaluation } from './focus.js';
import {
  analyzeGridUnexpectedHoles,
  type GridUnexpectedHoleComparison,
} from './grid.js';
import {
  analyzeHeadingHierarchyInversions,
  type HeadingInversionComparison,
} from './heading.js';
import {
  analyzeOverlayScrollLockShift,
  type LockShiftComparison,
  type LockShiftSnapshot,
} from './lock-shift.js';
import {
  analyzeResponsiveSweep,
  type ResponsiveSweepAnalysis,
  type SweepWidthSummary,
} from './sweep.js';

export interface CompareStatesInput {
  readonly lang?: ReportLang;
  readonly atoms?: readonly VisualAtom[];
  readonly sweepSummaries?: readonly SweepWidthSummary[];
  readonly lockShift?: Readonly<{
    readonly before: LockShiftSnapshot;
    readonly open: LockShiftSnapshot;
    readonly restored: LockShiftSnapshot;
  }>;
  readonly focusEvaluations?: readonly FocusProbeEvaluation[];
}

export interface StateComparisonResult {
  readonly affectsScore: false;
  readonly affectsGate: false;
  readonly headingInversions: readonly HeadingInversionComparison[];
  readonly gridHoles: readonly GridUnexpectedHoleComparison[];
  readonly responsiveSweep?: ResponsiveSweepAnalysis;
  readonly lockShift?: LockShiftComparison;
  readonly focusProbes?: readonly FocusProbeEvaluation[];
  readonly totalObservations: number;
}

export function mergeDynamicComparisonResults(
  base: StateComparisonResult | undefined,
  patch: {
    readonly focusEvaluations?: readonly FocusProbeEvaluation[];
    readonly responsiveSweep?: ResponsiveSweepAnalysis;
    readonly lockShift?: LockShiftComparison;
  },
): StateComparisonResult {
  const headingInversions = base?.headingInversions ?? [];
  const gridHoles = base?.gridHoles ?? [];
  const focusProbes = patch.focusEvaluations ?? base?.focusProbes;
  const responsiveSweep = patch.responsiveSweep ?? base?.responsiveSweep;
  const lockShift = patch.lockShift ?? base?.lockShift;
  const totalObservations =
    headingInversions.length +
    gridHoles.length +
    (responsiveSweep
      ? responsiveSweep.fractures.length +
        responsiveSweep.crushes.length +
        (responsiveSweep.degradations?.length ?? 0) +
        (responsiveSweep.typographyScaling?.length ?? 0)
      : 0) +
    (lockShift?.detected ? 1 : 0) +
    (focusProbes ? focusProbes.filter((f) => f.state === 'clipped').length : 0);
  return {
    affectsScore: false,
    affectsGate: false,
    headingInversions,
    gridHoles,
    ...(responsiveSweep ? { responsiveSweep } : {}),
    ...(lockShift ? { lockShift } : {}),
    ...(focusProbes ? { focusProbes } : {}),
    totalObservations,
  };
}

/**
 * Pure multi-state & structural comparator composing independent non-scoring observations:
 * - `heading-hierarchy-inversion`
 * - `grid-unexpected-hole`
 * - RLG-Lite responsive sweep (`small-range-fracture`, `non-monotonic-crush`)
 * - `overlay-scroll-lock-shift`
 * - CDP focus probe evaluations
 *
 * Strictly independent per §6.3: NEVER mutates T0 `gridScore` or `LayoutFinding`.
 */
export function compareStates(input: CompareStatesInput): StateComparisonResult {
  const lang: ReportLang = input.lang === 'en' ? 'en' : 'zh';
  const headingInversions =
    input.atoms && input.atoms.length > 0
      ? analyzeHeadingHierarchyInversions(input.atoms, lang)
      : [];
  const gridHoles =
    input.atoms && input.atoms.length > 0
      ? analyzeGridUnexpectedHoles(input.atoms, lang)
      : [];
  const responsiveSweep =
    input.sweepSummaries && input.sweepSummaries.length > 0
      ? analyzeResponsiveSweep(input.sweepSummaries, lang)
      : undefined;
  const lockShift = input.lockShift
    ? analyzeOverlayScrollLockShift(
        input.lockShift.before,
        input.lockShift.open,
        input.lockShift.restored,
        lang,
      )
    : undefined;
  const focusProbes = input.focusEvaluations;

  const totalObservations =
    headingInversions.length +
    gridHoles.length +
    (responsiveSweep
      ? responsiveSweep.fractures.length +
        responsiveSweep.crushes.length +
        (responsiveSweep.degradations?.length ?? 0) +
        (responsiveSweep.typographyScaling?.length ?? 0)
      : 0) +
    (lockShift?.detected ? 1 : 0) +
    (focusProbes ? focusProbes.filter((f) => f.state === 'clipped').length : 0);

  return {
    affectsScore: false,
    affectsGate: false,
    headingInversions,
    gridHoles,
    ...(responsiveSweep ? { responsiveSweep } : {}),
    ...(lockShift ? { lockShift } : {}),
    ...(focusProbes ? { focusProbes } : {}),
    totalObservations,
  };
}
