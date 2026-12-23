import { round2 } from '../../geometry.js';
import { compareCanonicalStrings } from '../../order.js';
import type { CoordUnit } from '../../types/base.js';
import type { ProbeVerdict } from '../../types/l0/extensions.js';
import type { Witness } from '../../types/paint.js';
import type { CoverageFindingCandidate, CoverageRuleOutput, CoverageRuleSkip } from './types.js';

export type PinWitness = Extract<Witness, { readonly kind: 'pin' }>;

const INITIAL_SCROLL_EPSILON_PX = 0.5;
const MIN_INTERIOR_CUT_PX = 1;

/**
 * Pure L0 evaluator for `sticky-column-mid-clip`.
 * Fires only when a horizontal scrollable table at initial logical scroll (`|scroll| <= 0.5`)
 * has an opaque left/right sticky column header slicing strictly through the interior of an
 * adjacent non-sticky header's text run.
 */
export function evaluateStickyColumnMidClip(
  witnesses: readonly PinWitness[],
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
      compareCanonicalStrings(a.pin.selector, b.pin.selector) ||
      compareCanonicalStrings(a.subject.id, b.subject.id),
  );

  for (const w of ordered) {
    if (w.extent <= 0) {
      verdicts.push({
        subject: w.subject,
        rule: 'sticky-column-mid-clip',
        state: 'unverified',
        reason: 'not-horizontally-scrollable',
      });
      skips.push({
        rule: 'sticky-column-mid-clip',
        witnessId: w.subject.id,
        reason: 'not-horizontally-scrollable',
      });
      continue;
    }

    if (Math.abs(w.scroll) > INITIAL_SCROLL_EPSILON_PX) {
      verdicts.push({
        subject: w.subject,
        rule: 'sticky-column-mid-clip',
        state: 'unverified',
        reason: 'scrolled-past-initial-origin',
      });
      skips.push({
        rule: 'sticky-column-mid-clip',
        witnessId: w.subject.id,
        reason: 'scrolled-past-initial-origin',
      });
      continue;
    }

    if (w.run.width <= 0 || w.cut.width < MIN_INTERIOR_CUT_PX) {
      verdicts.push({
        subject: w.subject,
        rule: 'sticky-column-mid-clip',
        state: 'passed',
        reason: 'no-text-cut',
      });
      continue;
    }

    // Must slice strictly interior to the text run (not fully hidden behind pin and not padding-only).
    const interiorCut =
      w.side === 'right'
        ? w.run.left + 1 < w.pin.rect.left && w.run.right - 1 > w.pin.rect.left
        : w.run.left + 1 < w.pin.rect.right && w.run.right - 1 > w.pin.rect.right;

    if (!interiorCut) {
      verdicts.push({
        subject: w.subject,
        rule: 'sticky-column-mid-clip',
        state: 'passed',
        reason: 'not-interior-text-slice',
      });
      continue;
    }

    const key = `${w.frameId}|${w.subject.scope}|${w.subject.selector}|${w.pin.selector}|${w.side}`;
    if (seen.has(key)) continue;
    seen.add(key);

    const cutWidth = round2(w.cut.width);
    candidates.push({
      rule: 'sticky-column-mid-clip',
      axis: 'spacing',
      severity: 'error',
      subject: w.subject,
      anchor: w.pin,
      witnessId: w.subject.id,
      frameId: w.frameId,
      deltaKind: 'unit',
      deltaValue: cutWidth,
      unit,
      message: `Sticky ${w.side} column ${w.pin.selector} slices ${cutWidth}${unit} into header text ${w.subject.selector} at initial scroll`,
      spacingMetrics: {
        kind: 'overlap',
        direction: w.side,
        measuredPx: cutWidth,
        expectedPx: 0,
        highlightRect: w.cut,
        secondaryRect: w.run,
        evidenceSource: 'dom-layout',
        unit,
      },
    });
    verdicts.push({
      subject: w.subject,
      rule: 'sticky-column-mid-clip',
      state: 'failed',
      reason: `sticky-${w.side}-mid-clip`,
    });
  }

  return { candidates, verdicts, skips };
}
