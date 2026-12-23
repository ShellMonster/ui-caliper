import { makeBoxRect, round2 } from '../../geometry.js';
import { pickLang } from '../../i18n.js';
import { obbIntersects, querySpatialBounded } from '../../spatial-index.js';
import type { VisualAtom } from '../../types/atom.js';
import type { BoxRect } from '../../types/bounds.js';
import {
  areAncestorRelated,
  horizontalOverlap,
  MAX_BLOCK_COMPARISONS,
  verticalOverlap,
  type FrameAtomIndexEntry,
  type SpacingEvalSession,
} from './context.js';

/**
 * Rule 7b (P0): `block-gap-collapsed` & Block-Level `element-overlap`
 */
export function checkBlockGapsAndOverlaps(session: SpacingEvalSession): void {
  const { canonicalAtoms, sharedAtomIndex, atomById, ancestorSets, viewport, lang, unit } = session;

  const isFullBleedSquaredBar = (a: VisualAtom): boolean =>
    a.rect.width >= viewport.width * 0.95 && (a.borderRadiusPx ?? 0) < 2;

  const isStrictlyContained = (inner: BoxRect, outer: BoxRect): boolean =>
    inner.left >= outer.left - 1 &&
    inner.right <= outer.right + 1 &&
    inner.top >= outer.top - 1 &&
    inner.bottom <= outer.bottom + 1;

  const blockCandidates: Array<{ readonly atom: VisualAtom; readonly idx: number }> = [];
  for (let idx = 0; idx < canonicalAtoms.length; idx++) {
    const atom = canonicalAtoms[idx];
    if (atom.kind === 'card' || atom.kind === 'table') {
      blockCandidates.push({ atom, idx });
    } else if (
      atom.ancestorAtomIds.length === 0 &&
      (atom.kind === 'heading' || atom.kind === 'control') &&
      atom.subKind !== 'segmented'
    ) {
      blockCandidates.push({ atom, idx });
    }
  }

  if (blockCandidates.length < 2 || !sharedAtomIndex) return;
  const BLOCK_GAP_LOOKBACK = 4;
  const isBlockEntry = (entry: FrameAtomIndexEntry): boolean => entry.isBlock;
  const ruleBudget = session.createRuleSpatialBudget();
  const initialBudget = {
    nodes: ruleBudget.nodesRemaining,
    entries: ruleBudget.entriesRemaining,
    predicateCalls: ruleBudget.predicateCallsRemaining,
  };

  for (let b = 0; b < blockCandidates.length; b++) {
    if (session.isFindingsFull()) break;
    const { atom: cur, idx: curIdx } = blockCandidates[b];
    const nearbyQuery = querySpatialBounded(
      sharedAtomIndex,
      cur.rect.left - BLOCK_GAP_LOOKBACK,
      cur.rect.top - BLOCK_GAP_LOOKBACK,
      cur.rect.right + BLOCK_GAP_LOOKBACK,
      cur.rect.bottom + BLOCK_GAP_LOOKBACK,
      {
        maxResults: MAX_BLOCK_COMPARISONS + 1,
        predicate: isBlockEntry,
        budget: ruleBudget,
      },
    );
    session.consumeSpatialQueryStats(
      nearbyQuery.entriesVisited,
      nearbyQuery.reason,
      MAX_BLOCK_COMPARISONS,
    );
    const nearby = nearbyQuery.items;

    for (let i = 0; i < nearby.length; i++) {
      const entry = nearby[i];
      if (entry.idx <= curIdx) continue;
      const peer = entry.atom;

      if (areAncestorRelated(cur, peer, ancestorSets)) continue;
      if ((cur.fixedOverlayGroupId ?? '') !== (peer.fixedOverlayGroupId ?? '')) continue;
      if (
        (cur.subKind === 'label' &&
          cur.associatedControlId !== undefined &&
          (cur.associatedControlId === peer.id ||
            ancestorSets.get(cur.associatedControlId)?.has(peer.id) ||
            (() => {
              const bound = atomById.get(cur.associatedControlId!);
              return (
                bound !== undefined &&
                cur.rect.height <= 28 &&
                cur.rect.top < bound.rect.top + 4 &&
                cur.rect.bottom > bound.rect.top &&
                Math.abs(peer.rect.bottom - bound.rect.top) <= 4
              );
            })())) ||
        (peer.subKind === 'label' &&
          peer.associatedControlId !== undefined &&
          (peer.associatedControlId === cur.id ||
            ancestorSets.get(peer.associatedControlId)?.has(cur.id) ||
            (() => {
              const bound = atomById.get(peer.associatedControlId!);
              return (
                bound !== undefined &&
                peer.rect.height <= 28 &&
                peer.rect.top < bound.rect.top + 4 &&
                peer.rect.bottom > bound.rect.top &&
                Math.abs(cur.rect.bottom - bound.rect.top) <= 4
              );
            })()))
      ) {
        continue;
      }
      const curIsBlock = cur.kind === 'card' || cur.kind === 'table';
      const peerIsBlock = peer.kind === 'card' || peer.kind === 'table';
      if (!curIsBlock && !peerIsBlock) continue;

      const ox = horizontalOverlap(cur, peer);
      const oy = verticalOverlap(cur, peer);

      // 1. Block-level overlap check
      if (cur.isFloatingTool || peer.isFloatingTool) continue;
      if (ox >= 4 && oy >= 4 && ox * oy >= 32) {
        const contained =
          isStrictlyContained(cur.rect, peer.rect) || isStrictlyContained(peer.rect, cur.rect);
        if (!contained) {
          const curHeadingLines =
            cur.kind === 'heading' &&
            cur.hasDistinctSurface !== true &&
            cur.textLineRects !== undefined &&
            cur.textLineRects.length > 0;
          const peerHeadingLines =
            peer.kind === 'heading' &&
            peer.hasDistinctSurface !== true &&
            peer.textLineRects !== undefined &&
            peer.textLineRects.length > 0;
          let hitOx = ox;
          let hitOy = oy;
          let hitDepth = 0;
          let overlapRect: BoxRect | null = null;
          if (curHeadingLines || peerHeadingLines) {
            const curRects = curHeadingLines ? cur.textLineRects! : [cur.rect];
            const peerRects = peerHeadingLines ? peer.textLineRects! : [peer.rect];
            let bestArea = 0;
            for (let ai = 0; ai < curRects.length; ai++) {
              const ra = curRects[ai];
              for (let bi = 0; bi < peerRects.length; bi++) {
                const rb = peerRects[bi];
                const lOx = Math.min(ra.right, rb.right) - Math.max(ra.left, rb.left);
                const lOy = Math.min(ra.bottom, rb.bottom) - Math.max(ra.top, rb.top);
                if (lOx >= 4 && lOy >= 4 && lOx * lOy >= 32) {
                  const sat = obbIntersects(
                    ra,
                    curHeadingLines ? undefined : cur.orientedQuad,
                    rb,
                    peerHeadingLines ? undefined : peer.orientedQuad,
                  );
                  if (sat.intersects && sat.penetrationDepth >= 4 && lOx * lOy > bestArea) {
                    bestArea = lOx * lOy;
                    hitOx = lOx;
                    hitOy = lOy;
                    hitDepth = sat.penetrationDepth;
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
            if (!sat.intersects || sat.penetrationDepth < 4) continue;
            hitDepth = sat.penetrationDepth;
            const interLeft = Math.max(cur.rect.left, peer.rect.left);
            const interTop = Math.max(cur.rect.top, peer.rect.top);
            const interRight = Math.min(cur.rect.right, peer.rect.right);
            const interBottom = Math.min(cur.rect.bottom, peer.rect.bottom);
            overlapRect = makeBoxRect(interLeft, interTop, interRight, interBottom);
          }
          const [anchorBlk, subjectBlk] =
            cur.rect.top < peer.rect.top ||
            (cur.rect.top === peer.rect.top && cur.rect.left <= peer.rect.left)
              ? [cur, peer]
              : [peer, cur];
          session.pushFinding(
            'element-overlap',
            'spacing',
            'error',
            subjectBlk,
            anchorBlk,
            round2(hitDepth),
            pickLang(
              lang,
              `区块发生重叠遮挡：${subjectBlk.label} 与 ${anchorBlk.label} 重叠 ${round2(hitOx)}×${round2(hitOy)}${unit}`,
              `Blocks overlap: ${subjectBlk.label} overlaps ${anchorBlk.label} by ${round2(hitOx)}×${round2(hitOy)}${unit}`,
            ),
            {
              kind: 'overlap',
              measuredPx: round2(hitOx * hitOy),
              expectedPx: 0,
              highlightRect: overlapRect,
              unit,
            },
            'block-overlap',
          );
          continue;
        }
      }

      // 2. Vertical zero-gap / cramped sticking between blocks
      if (isFullBleedSquaredBar(cur) && isFullBleedSquaredBar(peer)) continue;

      const [upper, lower] = cur.rect.top <= peer.rect.top ? [cur, peer] : [peer, cur];
      const gapY = round2(lower.rect.top - upper.rect.bottom);
      if (upper.isFlushJoined && lower.isFlushJoined) continue;
      const [smallerAncs, otherAncSet] =
        upper.ancestorAtomIds.length <= lower.ancestorAtomIds.length
          ? [upper.ancestorAtomIds, ancestorSets.get(lower.id)]
          : [lower.ancestorAtomIds, ancestorSets.get(upper.id)];
      const sharesEnclosingCard =
        otherAncSet !== undefined &&
        smallerAncs.some((aid) => otherAncSet.has(aid) && atomById.get(aid)?.kind === 'card');
      if (
        sharesEnclosingCard &&
        upper.hasDistinctSurface === false &&
        lower.hasDistinctSurface === false &&
        (upper.borderRadiusPx ?? 0) < 2 &&
        (lower.borderRadiusPx ?? 0) < 2
      ) {
        continue;
      }
      const sharesSameDirectParent =
        upper.directParentId !== undefined && lower.directParentId !== undefined
          ? upper.directParentId === lower.directParentId
          : sharesEnclosingCard;
      const sameWidthAligned =
        Math.abs(upper.rect.left - lower.rect.left) <= 2 &&
        Math.abs(upper.rect.right - lower.rect.right) <= 2;
      const hasComplementarySquaredJoin =
        upper.bottomBorderRadiusPx === 0 &&
        lower.topBorderRadiusPx === 0 &&
        ((upper.topBorderRadiusPx ?? 0) > 0 || (lower.bottomBorderRadiusPx ?? 0) > 0);
      if (
        sharesSameDirectParent &&
        sameWidthAligned &&
        hasComplementarySquaredJoin &&
        gapY >= 0 &&
        gapY <= 1.5
      ) {
        continue;
      }
      const minW = Math.min(upper.rect.width, lower.rect.width);
      if (gapY >= 0 && gapY < 4 && minW > 0 && ox >= minW * 0.35) {
        if (
          (upper.kind === 'control' && upper.isFloatingTool) ||
          (lower.kind === 'control' && lower.isFloatingTool)
        ) {
          continue;
        }
        if (upper.kind === 'heading' && (lower.kind === 'card' || lower.kind === 'table')) {
          continue;
        }
        const upperIsTopAppChrome =
          upper.inPageHeader === true ||
          upper.subKind === 'nav-link' ||
          (upper.tag === 'header' &&
            upper.ancestorAtomIds.length === 0 &&
            upper.rect.top <= 24 &&
            upper.rect.height <= 96) ||
          (upper.inNavContainer === true &&
            upper.ancestorAtomIds.length === 0 &&
            upper.rect.top <= 16 &&
            upper.rect.bottom <= 96);
        const lowerIsWorkspaceShell =
          lower.isMainWorkspaceCanvas === true || lower.tag === 'main';
        if (
          upperIsTopAppChrome &&
          lower.inPageHeader !== true &&
          upper.regionId !== lower.regionId &&
          lowerIsWorkspaceShell
        ) {
          continue;
        }
        if (
          gapY <= 1.5 &&
          upper.kind === 'control' &&
          !upper.inPageHeader &&
          !upper.isFloatingTool &&
          (lower.kind === 'card' || lower.kind === 'table') &&
          upper.rect.width < lower.rect.width * 0.65 &&
          upper.rect.left >= lower.rect.left - 8 &&
          upper.rect.right <= lower.rect.right + 8
        ) {
          let hasFlushFolderTabPeer = upper.isFlushTabSegment === true;
          if (!hasFlushFolderTabPeer) {
            // Generous 1px broad-phase padding ensures IEEE-754 subtraction rounding
            // (e.g. `0.01 + 16 = 16.009999999999998 < 16.01`) never drops a boundary peer
            // before the exact legacy float predicate runs.
            const tabQuery = querySpatialBounded(
              sharedAtomIndex,
              Math.max(lower.rect.left - 9, upper.rect.left - 17),
              upper.rect.top - 3,
              Math.min(lower.rect.right + 9, upper.rect.right + 17),
              upper.rect.bottom + 3,
              {
                maxResults: 1,
                budget: ruleBudget,
                predicate: (entry) => {
                  const tabPeer = entry.atom;
                  return (
                    tabPeer.id !== upper.id &&
                    tabPeer.kind === 'control' &&
                    tabPeer.subKind === upper.subKind &&
                    !tabPeer.inPageHeader &&
                    !tabPeer.isFloatingTool &&
                    Math.abs(tabPeer.rect.top - upper.rect.top) <= 2 &&
                    Math.abs(tabPeer.rect.height - upper.rect.height) <= 2 &&
                    Math.abs(lower.rect.top - tabPeer.rect.bottom) <= 1.5 &&
                    tabPeer.rect.left >= lower.rect.left - 8 &&
                    tabPeer.rect.right <= lower.rect.right + 8 &&
                    ((tabPeer.rect.left - upper.rect.right >= -2 &&
                      tabPeer.rect.left - upper.rect.right <= 16) ||
                      (upper.rect.left - tabPeer.rect.right >= -2 &&
                        upper.rect.left - tabPeer.rect.right <= 16))
                  );
                },
              },
            );
            if (!tabQuery.complete && tabQuery.items.length === 0) {
              session.consumeSpatialQueryStats(
                tabQuery.entriesVisited,
                tabQuery.reason,
                MAX_BLOCK_COMPARISONS,
              );
              continue;
            }
            hasFlushFolderTabPeer = tabQuery.items.length > 0;
          }
          if (hasFlushFolderTabPeer) continue;
        }
        const lowerIsBlock = lower.kind === 'card' || lower.kind === 'table';
        const upperIsBlock = upper.kind === 'card' || upper.kind === 'table';
        if (upperIsBlock || lowerIsBlock) {
          const bandLeft = Math.max(upper.rect.left, lower.rect.left);
          const bandRight = Math.min(upper.rect.right, lower.rect.right);
          session.pushFinding(
            'block-gap-collapsed',
            'spacing',
            gapY <= 1 ? 'error' : 'warn',
            lower,
            upper,
            gapY,
            pickLang(
              lang,
              `上下区块间无呼吸缝隙（贴死）：${upper.label} 与下方 ${lower.label} 垂直间距仅 ${gapY}${unit}（建议 >= 8${unit}）`,
              `Collapsed vertical gap between blocks: ${upper.label} sticks to ${lower.label} below with ${gapY}${unit} gap (recommended >= 8${unit})`,
            ),
            {
              kind: 'gap',
              direction: 'vertical',
              measuredPx: gapY,
              expectedPx: 8,
              highlightRect: makeBoxRect(
                bandLeft,
                Math.max(0, upper.rect.bottom - 1),
                Math.max(bandLeft + 4, bandRight),
                Math.max(upper.rect.bottom + 3, lower.rect.top + 1),
              ),
              unit,
            },
            'block-gap-v',
          );
          continue;
        }
      }

      // 3. Horizontal zero-gap / cramped sticking between side-by-side cards/tables
      if (curIsBlock && peerIsBlock && oy > 0) {
        const minH = Math.min(cur.rect.height, peer.rect.height);
        const [leftBlk, rightBlk] = cur.rect.left <= peer.rect.left ? [cur, peer] : [peer, cur];
        if (leftBlk.isFlushJoined && rightBlk.isFlushJoined) continue;
        const gapX = round2(rightBlk.rect.left - leftBlk.rect.right);
        const hasCardChrome =
          (leftBlk.borderRadiusPx ?? 4) >= 4 ||
          (rightBlk.borderRadiusPx ?? 4) >= 4 ||
          leftBlk.hasDistinctSurface === true ||
          rightBlk.hasDistinctSurface === true;
        if (gapX >= 0 && gapX < 4 && minH > 0 && oy >= minH * 0.45 && hasCardChrome) {
          const bandTop = Math.max(leftBlk.rect.top, rightBlk.rect.top);
          const bandBottom = Math.min(leftBlk.rect.bottom, rightBlk.rect.bottom);
          session.pushFinding(
            'block-gap-collapsed',
            'spacing',
            gapX <= 1 ? 'error' : 'warn',
            rightBlk,
            leftBlk,
            gapX,
            pickLang(
              lang,
              `并排区块间无呼吸缝隙（贴死）：${leftBlk.label} 与右侧 ${rightBlk.label} 水平间距仅 ${gapX}${unit}（建议 >= 8${unit}）`,
              `Collapsed horizontal gap between blocks: ${leftBlk.label} sticks to ${rightBlk.label} with ${gapX}${unit} gap (recommended >= 8${unit})`,
            ),
            {
              kind: 'gap',
              direction: 'horizontal',
              measuredPx: gapX,
              expectedPx: 8,
              highlightRect: makeBoxRect(
                Math.max(0, leftBlk.rect.right - 1),
                bandTop,
                Math.max(leftBlk.rect.right + 3, rightBlk.rect.left + 1),
                Math.max(bandTop + 4, bandBottom),
              ),
              unit,
            },
            'block-gap-h',
          );
        }
      }
    }
  }
  session.commitRuleSpatialBudget(initialBudget, ruleBudget);
}
