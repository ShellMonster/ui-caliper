import { resolveSpatialBounds, resolveVisualRect } from '../../evidence/bounds.js';
import { makeBoxRect, round2 } from '../../geometry.js';
import { pickLang } from '../../i18n.js';
import { obbIntersects, querySpatialBounded } from '../../spatial-index.js';
import type { VisualAtom } from '../../types/atom.js';
import type { BoxRect } from '../../types/bounds.js';
import {
  areAncestorRelated,
  horizontalOverlap,
  MAX_COMPARISONS_PER_ATOM,
  verticalOverlap,
  type FrameAtomIndexEntry,
  type SpacingEvalSession,
} from './context.js';
import { isInsideNavContainer } from './nav.js';

function isCrowdedCandidatePair(
  a: VisualAtom,
  b: VisualAtom,
  atomById: ReadonlyMap<string, VisualAtom>,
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
  const isCollisionEntry = (entry: FrameAtomIndexEntry): boolean => entry.isCollision;
  const compoundExemptSets = new Map<readonly string[], ReadonlySet<string>>();
  const hasCompoundExemptionOneSide = (
    ids: readonly string[] | undefined,
    targetId: string,
  ): boolean => {
    if (!ids || ids.length === 0) return false;
    if (ids.length <= 4) return ids.includes(targetId);
    let set = compoundExemptSets.get(ids);
    if (!set) {
      set = new Set(ids);
      compoundExemptSets.set(ids, set);
    }
    return set.has(targetId);
  };
  const areCompoundExempt = (a: VisualAtom, b: VisualAtom): boolean => {
    const aLen = a.compoundExemptIds?.length ?? 0;
    const bLen = b.compoundExemptIds?.length ?? 0;
    if (aLen === 0 && bLen === 0) return false;
    if (aLen <= bLen) {
      return (
        hasCompoundExemptionOneSide(a.compoundExemptIds, b.id) ||
        hasCompoundExemptionOneSide(b.compoundExemptIds, a.id)
      );
    }
    return (
      hasCompoundExemptionOneSide(b.compoundExemptIds, a.id) ||
      hasCompoundExemptionOneSide(a.compoundExemptIds, b.id)
    );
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
        (peer.associatedControlId !== undefined && peer.associatedControlId === cur.id) ||
        areCompoundExempt(cur, peer)
      ) {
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

      const ox = horizontalOverlap(cur, peer);
      const oy = verticalOverlap(cur, peer);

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
        const curHasLines =
          (cur.kind === 'heading' || bothSurfacelessNavLinks || bothSurfacelessIconButtons) &&
          cur.textLineRects !== undefined &&
          cur.textLineRects.length > 0;
        const peerHasLines =
          (peer.kind === 'heading' || bothSurfacelessNavLinks || bothSurfacelessIconButtons) &&
          peer.textLineRects !== undefined &&
          peer.textLineRects.length > 0;

        let hitOx = ox;
        let hitOy = oy;
        let hitPenetration = 0;
        let overlapRect: BoxRect | null = null;

        if (curHasLines || peerHasLines) {
          const curRects = curHasLines ? cur.textLineRects! : [cur.rect];
          const peerRects = peerHasLines ? peer.textLineRects! : [peer.rect];
          let bestArea = 0;
          for (let ai = 0; ai < curRects.length; ai++) {
            const ra = curRects[ai];
            for (let bi = 0; bi < peerRects.length; bi++) {
              const rb = peerRects[bi];
              const lOx = Math.min(ra.right, rb.right) - Math.max(ra.left, rb.left);
              const lOy = Math.min(ra.bottom, rb.bottom) - Math.max(ra.top, rb.top);
              if (lOx >= 2 && lOy >= 2 && lOx * lOy >= 8) {
                const sat = obbIntersects(
                  ra,
                  curHasLines ? undefined : cur.orientedQuad,
                  rb,
                  peerHasLines ? undefined : peer.orientedQuad,
                );
                if (sat.intersects && sat.penetrationDepth >= 2 && lOx * lOy > bestArea) {
                  bestArea = lOx * lOy;
                  hitOx = lOx;
                  hitOy = lOy;
                  hitPenetration = sat.penetrationDepth;
                  overlapRect = makeBoxRect(
                    Math.max(ra.left, rb.left),
                    Math.max(ra.top, rb.top),
                    Math.min(ra.right, rb.right),
                    Math.min(ra.bottom, rb.bottom),
                  );
                }
              }
            }
          }
          if (!overlapRect) continue;
        } else {
          const sat = obbIntersects(cur.rect, cur.orientedQuad, peer.rect, peer.orientedQuad);
          if (!sat.intersects || sat.penetrationDepth < 2) continue;
          hitPenetration = sat.penetrationDepth;
          const interLeft = Math.max(cur.rect.left, peer.rect.left);
          const interTop = Math.max(cur.rect.top, peer.rect.top);
          const interRight = Math.min(cur.rect.right, peer.rect.right);
          const interBottom = Math.min(cur.rect.bottom, peer.rect.bottom);
          overlapRect = makeBoxRect(interLeft, interTop, interRight, interBottom);
        }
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

      if (!isFloatingPairCollision && isCrowdedCandidatePair(cur, peer, atomById)) {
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
            const resolveTightTextEdge = (
              atom: VisualAtom,
              fallbackRect: BoxRect,
              peerRect: BoxRect,
              side: 'left' | 'right',
            ): number => {
              if (
                atom.kind !== 'heading' ||
                !atom.textLineRects ||
                atom.textLineRects.length === 0
              ) {
                return fallbackRect[side];
              }
              const overlapping = atom.textLineRects.filter(
                (ln) => Math.min(ln.bottom, peerRect.bottom) - Math.max(ln.top, peerRect.top) > 0,
              );
              const pool = overlapping.length > 0 ? overlapping : atom.textLineRects;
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
            const effLeftRight = resolveTightTextEdge(
              leftAtom,
              leftVis.rect,
              rightVis.rect,
              'right',
            );
            const effRightLeft = resolveTightTextEdge(
              rightAtom,
              rightVis.rect,
              leftVis.rect,
              'left',
            );
            const gapX = round2(effRightLeft - effLeftRight);
            const minGapX = ox <= 0 ? -1.5 : 0;
            if (gapX >= minGapX && gapX < 2) {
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
                  `同行元素异常紧贴：${leftAtom.label} 与 ${rightAtom.label} 水平间距仅 ${gapX}${unit}（建议 >= 4${unit}）`,
                  `Crowded controls in row: ${leftAtom.label} ↔ ${rightAtom.label} gap is only ${gapX}${unit} (recommended >= 4${unit})`,
                ),
                {
                  kind: 'gap',
                  direction: 'horizontal',
                  measuredPx: gapX,
                  expectedPx: 4,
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
