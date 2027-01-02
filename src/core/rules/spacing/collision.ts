import { resolveSpatialBounds, resolveVisualRect } from '../../evidence/bounds.js';
import { horizontalRectOverlap, makeBoxRect, round2, verticalRectOverlap } from '../../geometry.js';
import { pickLang } from '../../i18n.js';
import type { RegularGridMembership } from '../../regular-grid.js';
import { querySpatialBounded } from '../../spatial-index.js';
import type { VisualAtom } from '../../types/atom.js';
import type { BoxRect } from '../../types/bounds.js';
import {
  areAncestorRelated,
  MAX_COMPARISONS_PER_ATOM,
  resolveExactAtomOverlap,
  resolveOverlapRect,
  type FrameAtomIndexEntry,
  type SpacingEvalSession,
} from './context.js';
import { isInsideNavContainer } from './nav.js';

function isCrowdedCandidatePair(
  a: VisualAtom,
  b: VisualAtom,
  atomById: ReadonlyMap<string, VisualAtom>,
  gridMembership: ReadonlyMap<string, RegularGridMembership>,
): boolean {
  if (a.subKind === 'segmented' || b.subKind === 'segmented') return false;
  const inNavOrHeader = (atom: VisualAtom) =>
    isInsideNavContainer(atom, atomById) || atom.inPageHeader === true;
  if (
    a.hasDistinctSurface === false &&
    b.hasDistinctSurface === false &&
    inNavOrHeader(a) &&
    inNavOrHeader(b)
  ) {
    return false;
  }
  const isBorderlessIconHitTarget = (atom: VisualAtom): boolean =>
    atom.hasDistinctSurface === false &&
    atom.controlTag === 'icon-button' &&
    (inNavOrHeader(atom) || atom.rect.width >= 36 || atom.rect.height >= 36);
  if (isBorderlessIconHitTarget(a) || isBorderlessIconHitTarget(b)) {
    return false;
  }
  if (
    a.hasDistinctSurface === false &&
    b.hasDistinctSurface === false &&
    a.controlTag === 'icon-button' &&
    b.controlTag === 'icon-button' &&
    Math.min(a.rect.width, a.rect.height, b.rect.width, b.rect.height) >= 24
  ) {
    return false;
  }
  const sameFormOrParent =
    (a.formId !== undefined && a.formId === b.formId) ||
    (a.directParentId !== undefined && a.directParentId === b.directParentId);
  if (
    sameFormOrParent &&
    (a.subKind === 'field' || b.subKind === 'field') &&
    Math.abs(a.rect.height - b.rect.height) <= 4
  ) {
    return false;
  }
  if (a.kind === 'control' && b.kind === 'control') {
    const gridA = gridMembership.get(a.id);
    const gridB = gridMembership.get(b.id);
    if (gridA && gridB && gridA.grid.id === gridB.grid.id) {
      const hGap = Math.max(b.rect.left - a.rect.right, a.rect.left - b.rect.right);
      const vGap = Math.max(b.rect.top - a.rect.bottom, a.rect.top - b.rect.bottom);
      if (
        (gridA.rowIndex === gridB.rowIndex &&
          gridA.grid.isFlushHorizontal &&
          Math.abs(a.rect.top - b.rect.top) <= 2 &&
          hGap >= -0.5 &&
          hGap <= 1.5) ||
        (gridA.colIndex === gridB.colIndex &&
          gridA.grid.isFlushVertical &&
          Math.abs(a.rect.left - b.rect.left) <= 2 &&
          vGap >= -0.5 &&
          vGap <= 1.5)
      ) {
        return false;
      }
    }
  }
  if (
    a.kind === 'control' &&
    b.kind === 'control' &&
    Math.abs(a.rect.height - b.rect.height) <= 2 &&
    Math.abs(a.rect.top - b.rect.top) <= 2 &&
    ((a.isFlushTabSegment === true && b.isFlushTabSegment === true) ||
      (a.directParentId !== undefined &&
        a.directParentId === b.directParentId &&
        a.borderRadiusPx === 0 &&
        b.borderRadiusPx === 0 &&
        a.isFlushJoined === true &&
        b.isFlushJoined === true))
  ) {
    return false;
  }
  if (a.kind === 'heading' && b.kind === 'control') return true;
  if (a.kind === 'control' && b.kind === 'heading') return true;
  if (a.kind === 'control' && b.kind === 'control') {
    const sa = a.subKind;
    const sb = b.subKind;
    if (sa === 'button' && sb === 'button') return true;
    if (sa === 'pill' && sb === 'pill') return true;
    if ((sa === 'button' && sb === 'pill') || (sa === 'pill' && sb === 'button')) return true;
  }
  return false;
}

/**
 * Rule 7: `element-overlap` & `element-crowded`
 * Broad Phase: STR-packed static R-Tree; Narrow Phase: Exact OBB + SAT + AABB fast path.
 */
export function checkControlCollisions(session: SpacingEvalSession): void {
  const { canonicalAtoms, sharedAtomIndex, atomById, ancestorSets, lang, unit } = session;
  const collisionCandidates: Array<{ readonly atom: VisualAtom; readonly idx: number }> = [];
  for (let idx = 0; idx < canonicalAtoms.length; idx++) {
    const atom = canonicalAtoms[idx];
    if (atom.kind === 'control' || atom.kind === 'heading') {
      collisionCandidates.push({ atom, idx });
    }
  }

  if (collisionCandidates.length < 2 || !sharedAtomIndex) return;
  const gridMembership = session.regularGrids.membershipByAtomId;
  const isCollisionEntry = (entry: FrameAtomIndexEntry): boolean => entry.isCollision;
  // Cache compoundExemptIds Sets by array reference and unique atom.id with a bounded
  // frame-level construction budget so cloned 1,024-element arrays never spend 500k+ steps.
  const MAX_COMPOUND_EXEMPT_WORK = 65_536;
  let compoundExemptWorkRemaining = MAX_COMPOUND_EXEMPT_WORK;
  const compoundExemptByArray = new Map<readonly string[], ReadonlySet<string>>();
  const compoundExemptByAtomId = new Map<string, ReadonlySet<string>>();
  const idOccurrenceCount = new Map<string, number>();
  for (let i = 0; i < collisionCandidates.length; i++) {
    const id = collisionCandidates[i].atom.id;
    idOccurrenceCount.set(id, (idOccurrenceCount.get(id) ?? 0) + 1);
  }
  const getCachedExemptSet = (atom: VisualAtom): ReadonlySet<string> | undefined => {
    const ids = atom.compoundExemptIds;
    if (!ids || ids.length <= 4) return undefined;
    return (
      compoundExemptByArray.get(ids) ??
      (idOccurrenceCount.get(atom.id) === 1 ? compoundExemptByAtomId.get(atom.id) : undefined)
    );
  };
  const checkCompoundOneSide = (
    atom: VisualAtom,
    targetId: string,
  ): { readonly matched: boolean; readonly truncated: boolean } => {
    const ids = atom.compoundExemptIds;
    if (!ids || ids.length === 0) return { matched: false, truncated: false };
    if (ids.length <= 4) return { matched: ids.includes(targetId), truncated: false };
    let set = getCachedExemptSet(atom);
    if (!set) {
      if (ids.length > compoundExemptWorkRemaining) {
        return { matched: false, truncated: true };
      }
      compoundExemptWorkRemaining -= ids.length;
      set = new Set(ids);
      compoundExemptByArray.set(ids, set);
      if (idOccurrenceCount.get(atom.id) === 1) {
        compoundExemptByAtomId.set(atom.id, set);
      }
    }
    return { matched: set.has(targetId), truncated: false };
  };
  const checkCompoundExempt = (
    a: VisualAtom,
    b: VisualAtom,
  ): { readonly exempt: boolean; readonly truncated: boolean } => {
    const aLen = a.compoundExemptIds?.length ?? 0;
    const bLen = b.compoundExemptIds?.length ?? 0;
    if (aLen === 0 && bLen === 0) return { exempt: false, truncated: false };
    // Check already-cached Sets first to avoid constructing a Set on the opposite side.
    const cachedA = getCachedExemptSet(a);
    if (cachedA) {
      if (cachedA.has(b.id)) return { exempt: true, truncated: false };
      const resB = checkCompoundOneSide(b, a.id);
      return { exempt: resB.matched, truncated: resB.truncated };
    }
    const cachedB = getCachedExemptSet(b);
    if (cachedB) {
      if (cachedB.has(a.id)) return { exempt: true, truncated: false };
      const resA = checkCompoundOneSide(a, b.id);
      return { exempt: resA.matched, truncated: resA.truncated };
    }
    const [first, second] = aLen <= bLen ? [a, b] : [b, a];
    const r1 = checkCompoundOneSide(first, second.id);
    if (r1.matched) return { exempt: true, truncated: false };
    if (r1.truncated) return { exempt: false, truncated: true };
    const r2 = checkCompoundOneSide(second, first.id);
    return { exempt: r2.matched, truncated: r2.truncated };
  };
  const ruleBudget = session.createRuleSpatialBudget();
  const initialBudget = {
    nodes: ruleBudget.nodesRemaining,
    entries: ruleBudget.entriesRemaining,
    predicateCalls: ruleBudget.predicateCallsRemaining,
  };

  for (let c = 0; c < collisionCandidates.length; c++) {
    if (session.isFindingsFull()) break;
    const { atom: cur, idx: curIdx } = collisionCandidates[c];
    const curBounds = resolveSpatialBounds(cur);
    const nearbyQuery = querySpatialBounded(
      sharedAtomIndex,
      curBounds.minX - 2,
      curBounds.minY,
      curBounds.maxX + 2,
      curBounds.maxY,
      {
        maxResults: MAX_COMPARISONS_PER_ATOM + 1,
        predicate: isCollisionEntry,
        budget: ruleBudget,
      },
    );
    session.consumeSpatialQueryStats(
      nearbyQuery.entriesVisited,
      nearbyQuery.reason,
      MAX_COMPARISONS_PER_ATOM,
    );
    const nearby = nearbyQuery.items;

    for (let i = 0; i < nearby.length; i++) {
      const entry = nearby[i];
      if (entry.idx <= curIdx) continue;
      const peer = entry.atom;

      if (areAncestorRelated(cur, peer, ancestorSets)) continue;
      const curOverlay = cur.fixedOverlayGroupId ?? '';
      const peerOverlay = peer.fixedOverlayGroupId ?? '';
      const diffFixedOverlay = curOverlay !== peerOverlay;
      const isFloatingPairCollision =
        (cur.isFloatingTool && peer.isFloatingTool) ||
        (cur.isFloatingTool && peerOverlay !== '') ||
        (peer.isFloatingTool && curOverlay !== '') ||
        (diffFixedOverlay && curOverlay !== '' && peerOverlay !== '');
      if ((cur.isFloatingTool || peer.isFloatingTool) && !isFloatingPairCollision) continue;
      if (diffFixedOverlay && !isFloatingPairCollision) continue;
      if (cur.subKind === 'segmented' || peer.subKind === 'segmented') continue;
      if (
        (cur.embeddedInFieldId !== undefined && cur.embeddedInFieldId === peer.id) ||
        (peer.embeddedInFieldId !== undefined && peer.embeddedInFieldId === cur.id) ||
        (cur.embeddedInControlId !== undefined && cur.embeddedInControlId === peer.id) ||
        (peer.embeddedInControlId !== undefined && peer.embeddedInControlId === cur.id) ||
        (cur.associatedControlId !== undefined && cur.associatedControlId === peer.id) ||
        (peer.associatedControlId !== undefined && peer.associatedControlId === cur.id)
      ) {
        continue;
      }
      const compoundCheck = checkCompoundExempt(cur, peer);
      if (compoundCheck.exempt) continue;
      if (compoundCheck.truncated) {
        session.consumeSpatialQueryStats(
          0,
          'max-entries',
          MAX_COMPARISONS_PER_ATOM,
          MAX_COMPOUND_EXEMPT_WORK,
        );
        continue;
      }
      if (
        cur.inTableBodyCell &&
        peer.inTableBodyCell &&
        Boolean(cur.inStickyTableCell) !== Boolean(peer.inStickyTableCell)
      ) {
        const [smallerAncs, otherAncSet] =
          cur.ancestorAtomIds.length <= peer.ancestorAtomIds.length
            ? [cur.ancestorAtomIds, ancestorSets.get(peer.id)]
            : [peer.ancestorAtomIds, ancestorSets.get(cur.id)];
        const sameTableOrRow =
          cur.regionId === peer.regionId ||
          (otherAncSet !== undefined &&
            smallerAncs.some(
              (aid) => otherAncSet.has(aid) && atomById.get(aid)?.kind === 'table',
            ));
        if (sameTableOrRow) continue;
      }

      const curEffRect = resolveOverlapRect(cur);
      const peerEffRect = resolveOverlapRect(peer);
      const ox = horizontalRectOverlap(curEffRect, peerEffRect);
      const oy = verticalRectOverlap(curEffRect, peerEffRect);

      if (ox >= 2 && oy >= 2 && ox * oy >= 8) {
        const bothSurfacelessNavLinks =
          cur.subKind === 'nav-link' &&
          cur.hasDistinctSurface === false &&
          peer.subKind === 'nav-link' &&
          peer.hasDistinctSurface === false;
        const bothSurfacelessIconButtons =
          cur.controlTag === 'icon-button' &&
          cur.hasDistinctSurface === false &&
          peer.controlTag === 'icon-button' &&
          peer.hasDistinctSurface === false;
        const isSplitButtonOverSiblingLink = (btn: VisualAtom, link: VisualAtom): boolean =>
          (btn.tag === 'button' || btn.role === 'button') &&
          link.tag === 'a' &&
          link.hasDistinctSurface === false &&
          btn.rect.width <= 48 &&
          btn.directParentId !== undefined &&
          btn.directParentId === link.directParentId;
        const curHasLines =
          (cur.kind === 'heading' ||
            bothSurfacelessNavLinks ||
            bothSurfacelessIconButtons ||
            isSplitButtonOverSiblingLink(peer, cur)) &&
          cur.textLineRects !== undefined &&
          cur.textLineRects.length > 0;
        const peerHasLines =
          (peer.kind === 'heading' ||
            bothSurfacelessNavLinks ||
            bothSurfacelessIconButtons ||
            isSplitButtonOverSiblingLink(cur, peer)) &&
          peer.textLineRects !== undefined &&
          peer.textLineRects.length > 0;

        const match = resolveExactAtomOverlap(
          cur,
          peer,
          curHasLines,
          peerHasLines,
          ox,
          oy,
          2,
          8,
          session,
        );
        if (!match) continue;
        const { hitOx, hitOy, penetrationDepth: hitPenetration, overlapRect } = match;
        const minOverlapDim = round2(hitPenetration);
        const [anchorAtom, subjectAtom] =
          cur.rect.top < peer.rect.top ||
          (cur.rect.top === peer.rect.top && cur.rect.left <= peer.rect.left)
            ? [cur, peer]
            : [peer, cur];
        session.pushFinding(
          'element-overlap',
          'spacing',
          'error',
          subjectAtom,
          anchorAtom,
          minOverlapDim,
          pickLang(
            lang,
            `元素发生重叠碰撞：${subjectAtom.label} 与 ${anchorAtom.label} 重叠 ${round2(hitOx)}×${round2(hitOy)}${unit}（面积 ${round2(hitOx * hitOy)}${unit}²）`,
            `Elements overlap: ${subjectAtom.label} collides with ${anchorAtom.label} by ${round2(hitOx)}×${round2(hitOy)}${unit} (area ${round2(hitOx * hitOy)}${unit}²)`,
          ),
          {
            kind: 'overlap',
            measuredPx: round2(hitOx * hitOy),
            expectedPx: 0,
            highlightRect: overlapRect,
            unit,
          },
        );
        continue;
      }

      if (!isFloatingPairCollision && isCrowdedCandidatePair(cur, peer, atomById, gridMembership)) {
        const curVis = resolveVisualRect(cur);
        const peerVis = resolveVisualRect(peer);
        const hasExplicitVisual = curVis.isExplicit || peerVis.isExplicit;
        if (ox <= 0 || hasExplicitVisual) {
          const vOy =
            Math.min(curVis.rect.bottom, peerVis.rect.bottom) -
            Math.max(curVis.rect.top, peerVis.rect.top);
          const minH = Math.min(curVis.rect.height, peerVis.rect.height);
          if (minH > 0 && vOy >= minH * 0.5) {
            const [leftAtom, rightAtom, leftVis, rightVis] =
              curVis.rect.left <= peerVis.rect.left
                ? [cur, peer, curVis, peerVis]
                : [peer, cur, peerVis, curVis];
            const bothSurfacelessTextCandidate =
              leftAtom.kind === 'control' &&
              rightAtom.kind === 'control' &&
              leftAtom.hasDistinctSurface === false &&
              rightAtom.hasDistinctSurface === false &&
              leftAtom.controlTag !== 'icon-button' &&
              rightAtom.controlTag !== 'icon-button' &&
              leftAtom.textLineRects !== undefined &&
              leftAtom.textLineRects.length > 0 &&
              rightAtom.textLineRects !== undefined &&
              rightAtom.textLineRects.length > 0;
            const leftLineRects =
              leftAtom.kind === 'heading' || bothSurfacelessTextCandidate
                ? session.getBoundedTextLineRects(leftAtom)
                : [];
            const rightLineRects =
              rightAtom.kind === 'heading' || bothSurfacelessTextCandidate
                ? session.getBoundedTextLineRects(rightAtom)
                : [];
            const useSurfacelessTextGap =
              bothSurfacelessTextCandidate &&
              leftLineRects.length > 0 &&
              rightLineRects.length > 0;
            const resolveTightTextEdge = (
              lineRects: readonly BoxRect[],
              fallbackRect: BoxRect,
              peerRect: BoxRect,
              side: 'left' | 'right',
            ): number => {
              if (lineRects.length === 0) return fallbackRect[side];
              const overlapping = lineRects.filter(
                (ln) => Math.min(ln.bottom, peerRect.bottom) - Math.max(ln.top, peerRect.top) > 0,
              );
              const pool = overlapping.length > 0 ? overlapping : lineRects;
              if (side === 'right') {
                let maxR = Number.NEGATIVE_INFINITY;
                for (let li = 0; li < pool.length; li++) {
                  if (pool[li].right > maxR) maxR = pool[li].right;
                }
                return Number.isFinite(maxR)
                  ? Math.min(fallbackRect.right, maxR)
                  : fallbackRect.right;
              }
              let minL = Number.POSITIVE_INFINITY;
              for (let li = 0; li < pool.length; li++) {
                if (pool[li].left < minL) minL = pool[li].left;
              }
              return Number.isFinite(minL) ? Math.max(fallbackRect.left, minL) : fallbackRect.left;
            };
            const effLeftRight =
              leftAtom.kind === 'heading' || useSurfacelessTextGap
                ? resolveTightTextEdge(leftLineRects, leftVis.rect, rightVis.rect, 'right')
                : leftVis.rect.right;
            const effRightLeft =
              rightAtom.kind === 'heading' || useSurfacelessTextGap
                ? resolveTightTextEdge(rightLineRects, rightVis.rect, leftVis.rect, 'left')
                : rightVis.rect.left;
            const gapX = round2(effRightLeft - effLeftRight);
            const minGapX = ox <= 0 ? -1.5 : 0;
            const maxCrowdedGapX = useSurfacelessTextGap ? 8 : 2;
            const recommendedGapX = useSurfacelessTextGap ? 8 : 4;
            if (gapX >= minGapX && gapX < maxCrowdedGapX) {
              const bandTop = Math.min(leftVis.rect.top, rightVis.rect.top);
              const bandBottom = Math.max(leftVis.rect.bottom, rightVis.rect.bottom);
              const evidenceSource = leftVis.source ?? rightVis.source;
              session.pushFinding(
                'element-crowded',
                'spacing',
                'warn',
                rightAtom,
                leftAtom,
                gapX,
                pickLang(
                  lang,
                  `同行元素异常紧贴：${leftAtom.label} 与 ${rightAtom.label} 水平间距仅 ${gapX}${unit}（建议 >= ${recommendedGapX}${unit}）`,
                  `Crowded controls in row: ${leftAtom.label} ↔ ${rightAtom.label} gap is only ${gapX}${unit} (recommended >= ${recommendedGapX}${unit})`,
                ),
                {
                  kind: 'gap',
                  direction: 'horizontal',
                  measuredPx: gapX,
                  expectedPx: recommendedGapX,
                  highlightRect: makeBoxRect(
                    effLeftRight,
                    bandTop,
                    Math.max(effLeftRight + 2, effRightLeft),
                    bandBottom,
                  ),
                  ...(evidenceSource ? { evidenceSource } : {}),
                  unit,
                },
                'crowded',
              );
            }
          }
        }
      }
    }
  }
  session.commitRuleSpatialBudget(initialBudget, ruleBudget);
}
