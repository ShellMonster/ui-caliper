import { makeBoxRect, median, round2 } from '../../geometry.js';
import { pickLang } from '../../i18n.js';
import type { VisualAtom } from '../../types/atom.js';
import type { BoxRect } from '../../types/bounds.js';
import {
  areAncestorRelated,
  horizontalOverlap,
  MAX_ACTIVE_WINDOW,
  verticalOverlap,
  type SpacingEvalSession,
} from './context.js';

/**
 * Rule 1: `sibling-gap-inconsistent` (Horizontal visual rows & Vertical cols)
 */
export function checkSiblingGaps(session: SpacingEvalSession): void {
  const {
    canonicalAtoms,
    ancestorSets,
    separators,
    platform,
    gridStepPx,
    maxGroupGap,
    gapMin,
    gapMax,
    lang,
    unit,
  } = session;

  const siblingShards = new Map<string, VisualAtom[]>();
  for (const atom of canonicalAtoms) {
    if (atom.kind !== 'control' && atom.kind !== 'card') continue;
    if (atom.subKind === 'label' || atom.subKind === 'nav-link') continue;
    const shardKey = `${atom.regionId}|${atom.kind}|${atom.inCardHeader ? 'h' : 'b'}|${atom.fixedOverlayGroupId ?? ''}`;
    const list = siblingShards.get(shardKey) ?? [];
    list.push(atom);
    siblingShards.set(shardKey, list);
  }

  const hasSeparatorBetween = (
    prevRect: BoxRect,
    nextRect: BoxRect,
    orientation: 'horizontal' | 'vertical',
  ): boolean => {
    if (separators.length === 0) return false;
    if (orientation === 'horizontal') {
      const bandTop = Math.min(prevRect.top, nextRect.top);
      const bandBot = Math.max(prevRect.bottom, nextRect.bottom);
      const minH = Math.min(prevRect.height, nextRect.height);
      for (let i = 0; i < separators.length; i++) {
        const sep = separators[i];
        if (sep.left >= prevRect.right - 2 && sep.right <= nextRect.left + 2) {
          const vOv = Math.min(bandBot, sep.bottom) - Math.max(bandTop, sep.top);
          if (vOv >= Math.min(6, Math.max(2, minH * 0.4))) return true;
        }
      }
      return false;
    }
    const bandLeft = Math.min(prevRect.left, nextRect.left);
    const bandRight = Math.max(prevRect.right, nextRect.right);
    const minW = Math.min(prevRect.width, nextRect.width);
    for (let i = 0; i < separators.length; i++) {
      const sep = separators[i];
      if (sep.top >= prevRect.bottom - 2 && sep.bottom <= nextRect.top + 2) {
        const hOv = Math.min(bandRight, sep.right) - Math.max(bandLeft, sep.left);
        if (hOv >= Math.min(12, Math.max(4, minW * 0.4))) return true;
      }
    }
    return false;
  };

  const analyzeGapRuns = (
    items: VisualAtom[],
    orientation: 'horizontal' | 'vertical',
  ) => {
    if (items.length < 2) return;
    const sorted =
      orientation === 'horizontal'
        ? [...items].sort((a, b) => a.rect.left - b.rect.left || a.rect.top - b.rect.top)
        : [...items].sort((a, b) => a.rect.top - b.rect.top || a.rect.left - b.rect.left);

    interface GapSeg {
      prev: VisualAtom;
      next: VisualAtom;
      gap: number;
      highlightRect: BoxRect;
    }
    const runs: GapSeg[][] = [];
    let currentRun: GapSeg[] = [];
    let prev = sorted[0];

    const limit = Math.min(sorted.length, MAX_ACTIVE_WINDOW);
    // Missing IDs alone do not split a row. If the nearest known groups
    // disagree, keep the intervening unknown stretch separate from both.
    let navBoundaries: Set<number> | undefined;
    const horizontalControls = orientation === 'horizontal' && sorted[0].kind === 'control';
    if (horizontalControls) {
      let lastKnown = -1;
      for (let i = 0; i < limit; i++) {
        if (!sorted[i].navGroupId) continue;
        if (lastKnown >= 0 && sorted[lastKnown].navGroupId !== sorted[i].navGroupId) {
          navBoundaries ??= new Set();
          navBoundaries.add(lastKnown + 1);
          navBoundaries.add(i);
        }
        lastKnown = i;
      }
    }
    const hasNavContext = (a: VisualAtom, b: VisualAtom) =>
      a.inNavContainer || b.inNavContainer || a.navGroupId || b.navGroupId;
    let tightestNavGap = Infinity;
    if (platform === 'web' && horizontalControls) {
      for (let i = 1; i < limit; i++) {
        const a = sorted[i - 1];
        const b = sorted[i];
        if (!hasNavContext(a, b) || navBoundaries?.has(i)) continue;
        const gap = b.rect.left - a.rect.right;
        if (gap >= 0) tightestNavGap = Math.min(tightestNavGap, gap);
      }
    }
    if (sorted.length > limit) {
      session.consumeCandidateStats(limit, true, MAX_ACTIVE_WINDOW);
    }
    let crossedNavBoundary = false;
    for (let i = 1; i < limit; i++) {
      const cur = sorted[i];
      if (navBoundaries?.has(i)) crossedNavBoundary = true;
      if (areAncestorRelated(prev, cur, ancestorSets)) continue;
      const isControlFamilyChange =
        prev.kind === 'control' &&
        cur.kind === 'control' &&
        prev.subKind !== cur.subKind &&
        (orientation === 'vertical' ||
          prev.subKind === 'field' ||
          cur.subKind === 'field' ||
          prev.subKind === 'segmented' ||
          cur.subKind === 'segmented' ||
          prev.subKind === 'nav-link' ||
          cur.subKind === 'nav-link');
      const isTableCellBoundary =
        orientation === 'horizontal' && prev.tableCellId !== cur.tableCellId;
      const hasVisualSeparator = hasSeparatorBetween(prev.rect, cur.rect, orientation);
      const controls = prev.kind === 'control' && cur.kind === 'control';
      const groupBoundary =
        controls &&
        prev.controlGroupId &&
        cur.controlGroupId &&
        prev.controlGroupId !== cur.controlGroupId;
      const prevCardParent = prev.siblingContainerId ?? prev.directParentId;
      const curCardParent = cur.siblingContainerId ?? cur.directParentId;
      const cardParentBoundary =
        prev.kind === 'card' &&
        cur.kind === 'card' &&
        prevCardParent !== undefined &&
        curCardParent !== undefined &&
        prevCardParent !== curCardParent;
      const acrossLines =
        controls && (prev.wrapAxis === orientation || cur.wrapAxis === orientation);
      const splitGroup =
        groupBoundary ||
        cardParentBoundary ||
        isControlFamilyChange ||
        isTableCellBoundary ||
        crossedNavBoundary ||
        hasVisualSeparator;
      if (acrossLines || splitGroup) {
        if (currentRun.length >= 1) runs.push(currentRun);
        currentRun = [];
        crossedNavBoundary = false;
        if (splitGroup || gridStepPx === undefined || !prev.controlGroupId || !cur.controlGroupId) {
          prev = cur;
          continue;
        }
      }
      const rawGap =
        orientation === 'horizontal'
          ? cur.rect.left - prev.rect.right
          : cur.rect.top - prev.rect.bottom;

      if (rawGap < -0.5) {
        if (acrossLines) prev = cur;
        continue;
      }

      const gap = round2(Math.max(0, rawGap));
      const isNavVoid =
        tightestNavGap !== Infinity &&
        (!prev.navGroupId || !cur.navGroupId) &&
        hasNavContext(prev, cur) &&
        gap >= Math.max(28, prev.rect.width, cur.rect.width, tightestNavGap * 3);
      const prevGap = currentRun.length > 0 ? currentRun[currentRun.length - 1].gap : null;
      const isLogicalGroupBreak =
        orientation === 'horizontal' &&
        prevGap !== null &&
        prevGap >= 4 &&
        gap >= 28 &&
        gap >= prevGap * 3;
      if (gap >= 0 && gap <= maxGroupGap && !isLogicalGroupBreak && !isNavVoid) {
        const highlightRect =
          orientation === 'horizontal'
            ? makeBoxRect(
                prev.rect.right,
                Math.min(prev.rect.top, cur.rect.top),
                Math.max(prev.rect.right, cur.rect.left),
                Math.max(prev.rect.bottom, cur.rect.bottom),
              )
            : makeBoxRect(
                Math.min(prev.rect.left, cur.rect.left),
                prev.rect.bottom,
                Math.max(prev.rect.right, cur.rect.right),
                Math.max(prev.rect.bottom, cur.rect.top),
              );
        const segment = { prev, next: cur, gap, highlightRect };
        if (acrossLines) runs.push([segment]);
        else currentRun.push(segment);
      } else {
        if (currentRun.length >= 1) runs.push(currentRun);
        currentRun = [];
      }
      prev = cur;
    }
    if (currentRun.length >= 1) runs.push(currentRun);

    for (const run of runs) {
      if (gridStepPx !== undefined) {
        for (const seg of run) {
          session.recordGridCandidate();
          session.recordGridMeasurement({
            kind: 'gap',
            direction: orientation,
            value: seg.gap,
            subject: seg.next,
            anchor: seg.prev,
            highlightRect: seg.highlightRect,
            desc: `${orientation === 'horizontal' ? '同行' : '同列'}间距 (${seg.prev.label} ↔ ${seg.next.label})`,
          });
        }
      }

      if (run.length < 2) continue;

      const gapVals = run.map((s) => s.gap);
      const med = round2(median(gapVals));
      const dirLabel = orientation === 'horizontal' ? '同行' : '同列';

      if (run.length === 2) {
        const diffFromMed = Math.abs(run[1].gap - med);
        if (diffFromMed >= gapMin && diffFromMed <= gapMax) {
          const outlier = run[1].gap >= run[0].gap ? run[1] : run[0];
          const delta = round2(outlier.gap - med);
          session.pushFinding(
            'sibling-gap-inconsistent',
            'spacing',
            Math.abs(delta) >= 5 ? 'error' : 'warn',
            outlier.next,
            outlier.prev,
            delta,
            pickLang(
              lang,
              `${dirLabel}兄弟元素间距不均匀：${outlier.prev.label} 与 ${outlier.next.label} 间距 ${outlier.gap}${unit}，偏离同组中位间距 ${med}${unit}（相邻间距序列: ${gapVals.join('/')}${unit}）`,
              `Uneven sibling gap in ${orientation === 'horizontal' ? 'row' : 'column'}: ${outlier.prev.label} ↔ ${outlier.next.label} is ${outlier.gap}${unit} vs median ${med}${unit} (gaps: ${gapVals.join('/')}${unit})`,
            ),
            {
              kind: 'gap',
              direction: orientation,
              measuredPx: outlier.gap,
              expectedPx: med,
              highlightRect: outlier.highlightRect,
              unit,
            },
            orientation,
          );
        }
      } else {
        for (const seg of run) {
          const delta = round2(seg.gap - med);
          const absDelta = Math.abs(delta);
          if (absDelta >= gapMin && absDelta <= gapMax) {
            session.pushFinding(
              'sibling-gap-inconsistent',
              'spacing',
              absDelta >= 5 ? 'error' : 'warn',
              seg.next,
              seg.prev,
              delta,
              pickLang(
                lang,
                `${dirLabel}兄弟元素间距不均匀：${seg.prev.label} 与 ${seg.next.label} 间距 ${seg.gap}${unit}，偏离同组中位间距 ${med}${unit}（${delta > 0 ? `+${delta}` : delta}${unit}）`,
                `Uneven sibling gap in ${orientation === 'horizontal' ? 'row' : 'column'}: ${seg.prev.label} ↔ ${seg.next.label} is ${seg.gap}${unit} vs median ${med}${unit} (${delta > 0 ? `+${delta}` : delta}${unit})`,
              ),
              {
                kind: 'gap',
                direction: orientation,
                measuredPx: seg.gap,
                expectedPx: med,
                highlightRect: seg.highlightRect,
                unit,
              },
              orientation,
            );
          }
        }
      }
    }
  };

  for (const [, shardAtoms] of siblingShards) {
    if (shardAtoms.length < 2) continue;

    // 1a. Cluster into horizontal visual rows using bounded active groups (O(N log N))
    const byTop = [...shardAtoms].sort(
      (a, b) => a.rect.top - b.rect.top || a.rect.left - b.rect.left,
    );
    const activeRows: Array<{ items: VisualAtom[]; maxBottom: number; ref: VisualAtom }> = [];
    const completedRows: VisualAtom[][] = [];

    for (const cur of byTop) {
      let placed = false;
      for (let i = activeRows.length - 1; i >= 0; i--) {
        const row = activeRows[i];
        if (row.maxBottom < cur.rect.top) {
          if (row.items.length >= 2) completedRows.push(row.items);
          activeRows.splice(i, 1);
          continue;
        }
        const vOv = verticalOverlap(row.ref, cur);
        const minH = Math.min(row.ref.rect.height, cur.rect.height);
        if (minH > 0 && vOv >= minH * 0.5 && !areAncestorRelated(row.ref, cur, ancestorSets)) {
          row.items.push(cur);
          if (cur.rect.bottom > row.maxBottom) row.maxBottom = cur.rect.bottom;
          placed = true;
          break;
        }
      }
      if (!placed) {
        if (activeRows.length >= MAX_ACTIVE_WINDOW) {
          session.consumeCandidateStats(activeRows.length, true, MAX_ACTIVE_WINDOW);
          const evicted = activeRows.shift();
          if (evicted && evicted.items.length >= 2) completedRows.push(evicted.items);
        }
        activeRows.push({ items: [cur], maxBottom: cur.rect.bottom, ref: cur });
      }
    }
    for (const row of activeRows) {
      if (row.items.length >= 2) completedRows.push(row.items);
    }
    for (const rowItems of completedRows) {
      analyzeGapRuns(rowItems, 'horizontal');
    }

    // 1b. Cluster into vertical visual columns using bounded active groups (O(N log N))
    const byLeft = [...shardAtoms].sort(
      (a, b) => a.rect.left - b.rect.left || a.rect.top - b.rect.top,
    );
    const activeCols: Array<{ items: VisualAtom[]; maxRight: number; ref: VisualAtom }> = [];
    const completedCols: VisualAtom[][] = [];

    for (const cur of byLeft) {
      let placed = false;
      for (let i = activeCols.length - 1; i >= 0; i--) {
        const col = activeCols[i];
        if (col.maxRight < cur.rect.left) {
          if (col.items.length >= 2) completedCols.push(col.items);
          activeCols.splice(i, 1);
          continue;
        }
        const hOv = horizontalOverlap(col.ref, cur);
        const minW = Math.min(col.ref.rect.width, cur.rect.width);
        if (minW > 0 && hOv >= minW * 0.5 && !areAncestorRelated(col.ref, cur, ancestorSets)) {
          col.items.push(cur);
          if (cur.rect.right > col.maxRight) col.maxRight = cur.rect.right;
          placed = true;
          break;
        }
      }
      if (!placed) {
        if (activeCols.length >= MAX_ACTIVE_WINDOW) {
          session.consumeCandidateStats(activeCols.length, true, MAX_ACTIVE_WINDOW);
          const evicted = activeCols.shift();
          if (evicted && evicted.items.length >= 2) completedCols.push(evicted.items);
        }
        activeCols.push({ items: [cur], maxRight: cur.rect.right, ref: cur });
      }
    }
    for (const col of activeCols) {
      if (col.items.length >= 2) completedCols.push(col.items);
    }
    for (const colItems of completedCols) {
      analyzeGapRuns(colItems, 'vertical');
    }
  }
}
