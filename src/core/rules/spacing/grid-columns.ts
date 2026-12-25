import { median, round2 } from '../../geometry.js';
import { pickLang } from '../../i18n.js';
import type { VisualAtom } from '../../types/atom.js';
import {
  clusterAtomsIntoBands,
  type CardOwnershipState,
  type SpacingEvalSession,
} from './context.js';

/**
 * Rule 7d (P1): `grid-column-width-drift` (Side-by-side peer cards with
 * near-equal widths drifting 3..24px, e.g. missing `min-w-0`)
 */
export function checkGridColumnWidthDrift(
  session: SpacingEvalSession,
  ownership: CardOwnershipState,
): void {
  const { lang, unit } = session;
  const { cardAtoms, cardDepthById } = ownership;
  if (cardAtoms.length < 2) return;

  const completedCardRows = clusterAtomsIntoBands(
    cardAtoms,
    'horizontal',
    session,
    (ref, c) =>
      ref.regionId === c.regionId &&
      (ref.fixedOverlayGroupId ?? '') === (c.fixedOverlayGroupId ?? '') &&
      (cardDepthById.get(ref.id) ?? 0) === (cardDepthById.get(c.id) ?? 0),
  );

  for (const row of completedCardRows) {
    if (session.isFindingsFull()) break;
    const sorted = [...row].sort((a, b) => a.rect.left - b.rect.left || a.rect.top - b.rect.top);

    // Exclude horizontally stacked/overlapping cards (overlap > 1) in O(N) using
    // prefix max-right and suffix min-left sweeps over sorted cards wider than 1px.
    const n = sorted.length;
    const lefts = new Float64Array(n);
    const rights = new Float64Array(n);
    const overlapsPeer = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      const r = sorted[i].rect;
      lefts[i] = r.left;
      rights[i] = r.right;
    }
    let prefixMaxRight = Number.NEGATIVE_INFINITY;
    for (let i = 0; i < n; i++) {
      if (rights[i] - lefts[i] <= 1) continue;
      if (prefixMaxRight > lefts[i] + 1) overlapsPeer[i] = 1;
      if (rights[i] > prefixMaxRight) prefixMaxRight = rights[i];
    }
    let suffixMinLeft = Number.POSITIVE_INFINITY;
    for (let i = n - 1; i >= 0; i--) {
      if (rights[i] - lefts[i] <= 1) continue;
      if (rights[i] > suffixMinLeft + 1) overlapsPeer[i] = 1;
      if (lefts[i] < suffixMinLeft) suffixMinLeft = lefts[i];
    }
    const separated: VisualAtom[] = [];
    for (let i = 0; i < n; i++) {
      if (overlapsPeer[i] === 0) separated.push(sorted[i]);
    }
    if (separated.length < 2) continue;

    const sideBySideRuns: VisualAtom[][] = [];
    let currentRun: VisualAtom[] = [separated[0]];
    for (let i = 1; i < separated.length; i++) {
      const prev = currentRun[currentRun.length - 1];
      const cur = separated[i];
      const gapX = cur.rect.left - prev.rect.right;
      if (gapX >= -1 && gapX <= 120) {
        currentRun.push(cur);
      } else {
        if (currentRun.length >= 2) sideBySideRuns.push(currentRun);
        currentRun = [cur];
      }
    }
    if (currentRun.length >= 2) sideBySideRuns.push(currentRun);

    for (const sortedRow of sideBySideRuns) {
      if (session.isFindingsFull()) break;
      const widths = sortedRow.map((c) => c.rect.width);
      const minW = Math.min(...widths);
      const maxW = Math.max(...widths);
      if (minW < 120 || maxW / minW > 1.25) continue;

      const medW = round2(median(widths));
      if (sortedRow.length === 2) {
        const [a, b] = sortedRow;
        const diff = round2(b.rect.width - a.rect.width);
        const absDiff = Math.abs(diff);
        if (absDiff >= 3 && absDiff <= 24) {
          session.pushFinding(
            'grid-column-width-drift',
            'size',
            absDiff >= 8 ? 'error' : 'warn',
            b,
            a,
            diff,
            pickLang(
              lang,
              `并排等宽卡片列宽微差：${b.label} (${b.rect.width}${unit}) 与 ${a.label} (${a.rect.width}${unit}) 宽度相差 ${absDiff}${unit}`,
              `Grid column width drift: side-by-side cards ${b.label} (${b.rect.width}${unit}) vs ${a.label} (${a.rect.width}${unit}) differ by ${absDiff}${unit}`,
            ),
            {
              kind: 'width',
              direction: 'horizontal',
              measuredPx: b.rect.width,
              expectedPx: a.rect.width,
              highlightRect: b.rect,
              secondaryRect: a.rect,
              unit,
            },
            'col-width',
          );
        }
      } else {
        const anchorCard = [...sortedRow].sort(
          (a, b) => Math.abs(a.rect.width - medW) - Math.abs(b.rect.width - medW),
        )[0];
        for (const c of sortedRow) {
          if (c.id === anchorCard.id) continue;
          const delta = round2(c.rect.width - medW);
          const absDelta = Math.abs(delta);
          if (absDelta >= 3 && absDelta <= 24) {
            session.pushFinding(
              'grid-column-width-drift',
              'size',
              absDelta >= 8 ? 'error' : 'warn',
              c,
              anchorCard,
              delta,
              pickLang(
                lang,
                `并排等宽卡片列宽微差：${c.label} (${c.rect.width}${unit}) 偏离同行中位宽度 ${medW}${unit}（${delta > 0 ? `+${delta}` : delta}${unit}）`,
                `Grid column width drift: ${c.label} (${c.rect.width}${unit}) drifts ${delta > 0 ? `+${delta}` : delta}${unit} from row median width ${medW}${unit}`,
              ),
              {
                kind: 'width',
                direction: 'horizontal',
                measuredPx: c.rect.width,
                expectedPx: medW,
                highlightRect: c.rect,
                secondaryRect: anchorCard.rect,
                unit,
              },
              'col-width',
            );
          }
        }
      }
    }
  }
}
