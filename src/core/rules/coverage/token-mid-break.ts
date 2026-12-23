import { round2 } from '../../geometry.js';
import { compareCanonicalStrings } from '../../order.js';
import type { CoordUnit } from '../../types/base.js';
import type { BoxRect } from '../../types/bounds.js';
import type { ProbeVerdict } from '../../types/l0/extensions.js';
import type { Witness } from '../../types/paint.js';
import type { CoverageFindingCandidate, CoverageRuleOutput } from './types.js';

export type BreakWitness = Extract<Witness, { readonly kind: 'break' }>;

function countDistinctRenderedLines(lines: readonly BoxRect[]): number {
  if (lines.length === 0) return 0;
  const sorted = [...lines].sort((a, b) => a.top - b.top || a.left - b.left);
  let count = 1;
  let curMidY = sorted[0].midY;
  let curH = sorted[0].height;
  for (let i = 1; i < sorted.length; i++) {
    const r = sorted[i];
    const threshold = Math.max(2, Math.min(curH, r.height) * 0.5);
    if (Math.abs(r.midY - curMidY) >= threshold) {
      count++;
      curMidY = r.midY;
      curH = r.height;
    }
  }
  return count;
}

function unionRects(rects: readonly BoxRect[]): BoxRect {
  let l = Infinity;
  let t = Infinity;
  let r = -Infinity;
  let b = -Infinity;
  for (const box of rects) {
    if (box.left < l) l = box.left;
    if (box.top < t) t = box.top;
    if (box.right > r) r = box.right;
    if (box.bottom > b) b = box.bottom;
  }
  const w = round2(Math.max(0, r - l));
  const h = round2(Math.max(0, b - t));
  return {
    left: round2(l),
    top: round2(t),
    right: round2(r),
    bottom: round2(b),
    width: w,
    height: h,
    midX: round2(l + w / 2),
    midY: round2(t + h / 2),
  };
}

/**
 * Pure L0 evaluator for `token-mid-break`.
 * Validates that a structured indivisible token (date/number/currency/semver) truly split
 * mid-token (`0 < offset < length`) across >= 2 distinct vertical lines.
 */
export function evaluateTokenMidBreak(
  witnesses: readonly BreakWitness[],
  unit: CoordUnit = 'px',
): CoverageRuleOutput {
  const candidates: CoverageFindingCandidate[] = [];
  const verdicts: ProbeVerdict[] = [];
  const seen = new Set<string>();

  const ordered = [...witnesses].sort(
    (a, b) =>
      compareCanonicalStrings(a.frameId, b.frameId) ||
      compareCanonicalStrings(a.subject.scope, b.subject.scope) ||
      compareCanonicalStrings(a.subject.selector, b.subject.selector) ||
      a.offset - b.offset ||
      compareCanonicalStrings(a.subject.id, b.subject.id),
  );

  for (const w of ordered) {
    if (w.offset <= 0 || w.offset >= w.length || w.lines.length < 2) {
      verdicts.push({
        subject: w.subject,
        rule: 'token-mid-break',
        state: 'passed',
        reason: 'no-interior-split',
      });
      continue;
    }

    const distinctLines = countDistinctRenderedLines(w.lines);
    if (distinctLines < 2) {
      // Same-line multi-rect (e.g. bidi fragmentation) is NOT a mid-token line break.
      verdicts.push({
        subject: w.subject,
        rule: 'token-mid-break',
        state: 'passed',
        reason: 'same-line-multi-rect',
      });
      continue;
    }

    const key = `${w.frameId}|${w.subject.scope}|${w.subject.selector}|${w.token}|${w.offset}|${w.length}`;
    if (seen.has(key)) continue;
    seen.add(key);

    const extraLines = distinctLines - 1;
    const highlight = unionRects(w.lines);

    candidates.push({
      rule: 'token-mid-break',
      axis: 'spacing',
      severity: 'warn',
      subject: w.subject,
      anchor: w.subject,
      witnessId: w.subject.id,
      frameId: w.frameId,
      deltaKind: 'line-count',
      deltaValue: extraLines,
      unit,
      message: `Structured ${w.token} token at ${w.subject.selector} broke mid-token at offset ${w.offset}/${w.length} across ${distinctLines} lines`,
      spacingMetrics: {
        kind: 'wrap',
        measuredPx: distinctLines,
        expectedPx: 1,
        highlightRect: highlight,
        evidenceSource: 'dom-layout',
        unit,
      },
    });
    verdicts.push({
      subject: w.subject,
      rule: 'token-mid-break',
      state: 'failed',
      reason: `mid-break-${w.token}`,
    });
  }

  return { candidates, verdicts, skips: [] };
}
