import { median, round2 } from '../../geometry.js';
import { pickLang } from '../../i18n.js';
import type { VisualAtom } from '../../types/atom.js';
import {
  areAncestorRelated,
  MAX_ACTIVE_WINDOW,
  verticalOverlap,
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
  const { ancestorSets, lang, unit } = session;
  const { cardAtoms, cardDepthById } = ownership;
  if (cardAtoms.length < 2) return;

  const cardsByTop = [...cardAtoms].sort(
    (a, b) => a.rect.top - b.rect.top || a.rect.left - b.rect.left,
  );
  const activeCardRows: Array<{ items: VisualAtom[]; maxBottom: number; ref: VisualAtom }> = [];
  const completedCardRows: VisualAtom[][] = [];

  for (const c of cardsByTop) {
    let placed = false;
    for (let i = activeCardRows.length - 1; i >= 0; i--) {
      const row = activeCardRows[i];
      if (row.maxBottom < c.rect.top) {
        if (row.items.length >= 2) completedCardRows.push(row.items);
        activeCardRows.splice(i, 1);
        continue;
      }
      const vOv = verticalOverlap(row.ref, c);
      const minH = Math.min(row.ref.rect.height, c.rect.height);
      if (
        minH > 0 &&
        vOv >= minH * 0.5 &&
        row.ref.regionId === c.regionId &&
        (row.ref.fixedOverlayGroupId ?? '') === (c.fixedOverlayGroupId ?? '') &&
        (cardDepthById.get(row.ref.id) ?? 0) === (cardDepthById.get(c.id) ?? 0) &&
        !areAncestorRelated(row.ref, c, ancestorSets)
      ) {
        row.items.push(c);
        if (c.rect.bottom > row.maxBottom) row.maxBottom = c.rect.bottom;
        placed = true;
        break;
      }
    }
    if (!placed) {
      if (activeCardRows.length >= MAX_ACTIVE_WINDOW) {
        session.consumeCandidateStats(activeCardRows.length, true, MAX_ACTIVE_WINDOW);
        const evicted = activeCardRows.shift();
        if (evicted && evicted.items.length >= 2) completedCardRows.push(evicted.items);
      }
      activeCardRows.push({ items: [c], maxBottom: c.rect.bottom, ref: c });
    }
  }
  for (const row of activeCardRows) {
    if (row.items.length >= 2) completedCardRows.push(row.items);
  }

  for (const row of completedCardRows) {
    if (session.isFindingsFull()) break;
    const sortedRow = [...row].sort((a, b) => a.rect.left - b.rect.left);
    const widths = sortedRow.map((c) => c.rect.width);
    const minW = Math.min(...widths);
    const maxW = Math.max(...widths);
    if (minW < 120 || maxW / minW > 1.25) continue;

    const medW = round2(median(widths));
    if (sortedRow.length === 2) {
      const [a, b] = sortedRow;
      const gapX = b.rect.left - a.rect.right;
      if (gapX < -1 || gapX > 120) continue;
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
