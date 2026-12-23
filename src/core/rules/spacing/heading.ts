import { makeBoxRect, round2 } from '../../geometry.js';
import { pickLang } from '../../i18n.js';
import {
  DEFAULT_SPATIAL_MAX_ENTRIES,
  nearestSpatialBounded,
  querySpatialBounded,
} from '../../spatial-index.js';
import type { VisualAtom } from '../../types/atom.js';
import {
  areAncestorRelated,
  horizontalOverlap,
  type FrameAtomIndexEntry,
  type SpacingEvalSession,
} from './context.js';

/**
 * Rule 7c (P0): `heading-proximity-violation`
 * Uses R-Tree 4-way nearest visible neighbor lookup (`queryNearestInDirection`)
 * for Gestalt proximity inversion & cramped heading detection in O(log N).
 */
export function checkHeadingProximity(session: SpacingEvalSession): void {
  const { canonicalAtoms, sharedAtomIndex, atomById, ancestorSets, lang, unit } = session;
  const headingAtoms = canonicalAtoms.filter((a) => a.kind === 'heading');
  const hasH1OnPage = headingAtoms.some((x) => x.tag === 'h1');
  if (headingAtoms.length === 0 || !sharedAtomIndex) return;

  const parseHeadingLevel = (tag: string): number | null => {
    const m = /^h([1-6])$/i.exec(tag);
    return m ? Number.parseInt(m[1], 10) : null;
  };
  const nearestCardAnc = (a: VisualAtom): string | undefined => {
    let best: string | undefined;
    let bestArea = Number.POSITIVE_INFINITY;
    for (const aid of a.ancestorAtomIds) {
      const anc = atomById.get(aid);
      if (anc && anc.kind === 'card') {
        const area = anc.rect.width * anc.rect.height;
        if (area < bestArea) {
          bestArea = area;
          best = aid;
        }
      }
    }
    return best;
  };

  const ruleBudget = session.createRuleSpatialBudget();
  const initialBudget = {
    nodes: ruleBudget.nodesRemaining,
    entries: ruleBudget.entriesRemaining,
    predicateCalls: ruleBudget.predicateCallsRemaining,
  };

  for (const h of headingAtoms) {
    if (session.isFindingsFull()) break;
    const isValidHeadingPeer = (entry: FrameAtomIndexEntry): boolean => {
      const other = entry.atom;
      if (other.id === h.id || areAncestorRelated(h, other, ancestorSets)) return false;
      if ((h.fixedOverlayGroupId ?? '') !== (other.fixedOverlayGroupId ?? '')) return false;
      if (other.regionId !== h.regionId && h.ancestorAtomIds.length > 0) return false;
      const ox = horizontalOverlap(h, other);
      const minW = Math.min(h.rect.width, other.rect.width);
      return minW > 0 && ox >= minW * 0.25;
    };
    const aboveHit = nearestSpatialBounded(sharedAtomIndex, h.rect, 'top', isValidHeadingPeer, {
      maxDistance: 120,
      budget: ruleBudget,
    });
    const belowHit = nearestSpatialBounded(sharedAtomIndex, h.rect, 'bottom', isValidHeadingPeer, {
      maxDistance: 120,
      budget: ruleBudget,
    });
    session.consumeSpatialQueryStats(
      aboveHit.entriesVisited,
      aboveHit.reason,
      DEFAULT_SPATIAL_MAX_ENTRIES,
    );
    session.consumeSpatialQueryStats(
      belowHit.entriesVisited,
      belowHit.reason,
      DEFAULT_SPATIAL_MAX_ENTRIES,
    );
    // Never treat an incomplete nearest search as a proven null or true nearest neighbor.
    const nearestAbove =
      aboveHit.complete && aboveHit.best
        ? { atom: aboveHit.best.item.atom, gap: aboveHit.best.gap }
        : null;
    const nearestBelow =
      belowHit.complete && belowHit.best
        ? { atom: belowHit.best.item.atom, gap: belowHit.best.gap }
        : null;
    const effectiveBelowGap =
      nearestBelow &&
      h.visualBelowGapPx !== undefined &&
      Number.isFinite(h.visualBelowGapPx) &&
      h.visualBelowGapPx >= 0
        ? round2(Math.min(nearestBelow.gap, h.visualBelowGapPx))
        : nearestBelow?.gap;
    const curHeadingLevel = parseHeadingLevel(h.tag);
    const aboveHeadingLevel =
      nearestAbove && nearestAbove.atom.kind === 'heading'
        ? parseHeadingLevel(nearestAbove.atom.tag)
        : null;
    const isTightSubtitlePair =
      nearestAbove !== null &&
      nearestAbove.atom.kind === 'heading' &&
      nearestAbove.gap <= 16 &&
      nearestAbove.atom.regionId === h.regionId &&
      nearestCardAnc(nearestAbove.atom) === nearestCardAnc(h) &&
      aboveHeadingLevel !== null &&
      curHeadingLevel !== null &&
      aboveHeadingLevel <= curHeadingLevel;

    if (
      nearestBelow &&
      nearestBelow.gap < 2 &&
      (nearestBelow.atom.kind === 'card' ||
        nearestBelow.atom.kind === 'table' ||
        nearestBelow.atom.kind === 'control')
    ) {
      session.pushFinding(
        'heading-proximity-violation',
        'spacing',
        'warn',
        h,
        nearestBelow.atom,
        nearestBelow.gap,
        pickLang(
          lang,
          `标题紧贴下方内容无呼吸感：${h.label} 与下方 ${nearestBelow.atom.label} 间距仅 ${nearestBelow.gap}${unit}（建议 >= 6${unit}）`,
          `Heading cramped against content below: ${h.label} ↔ ${nearestBelow.atom.label} gap is only ${nearestBelow.gap}${unit} (recommended >= 6${unit})`,
        ),
        {
          kind: 'gap',
          direction: 'vertical',
          measuredPx: nearestBelow.gap,
          expectedPx: 6,
          highlightRect: makeBoxRect(
            Math.min(h.rect.left, nearestBelow.atom.rect.left),
            Math.max(0, h.rect.bottom - 1),
            Math.max(h.rect.right, nearestBelow.atom.rect.right),
            Math.max(h.rect.bottom + 3, nearestBelow.atom.rect.top + 1),
          ),
          unit,
        },
        'head-cramped',
      );
    } else if (
      !isTightSubtitlePair &&
      nearestAbove &&
      nearestBelow &&
      effectiveBelowGap !== undefined &&
      effectiveBelowGap >= 8 &&
      nearestAbove.gap <= effectiveBelowGap - 2
    ) {
      let isTopmostPageHeading = h.tag === 'h1';
      if (
        !isTopmostPageHeading &&
        !hasH1OnPage &&
        h.tag === 'h2' &&
        !h.inNavContainer &&
        !h.inAsideContainer &&
        h.ancestorAtomIds.length === 0
      ) {
        if (nearestAbove.atom.inNavContainer === true || nearestAbove.atom.inCardHeader === true) {
          isTopmostPageHeading = true;
        } else if (nearestAbove.atom.kind === 'control') {
          const upperBlockQuery = querySpatialBounded(
            sharedAtomIndex,
            h.rect.left - 1,
            Number.NEGATIVE_INFINITY,
            h.rect.right + 1,
            h.rect.top + 3,
            {
              maxResults: 1,
              budget: ruleBudget,
              predicate: (entry) => {
                const other = entry.atom;
                return (
                  other.id !== h.id &&
                  !other.inNavContainer &&
                  !other.inAsideContainer &&
                  (other.kind === 'card' || other.kind === 'table' || other.kind === 'heading') &&
                  other.rect.bottom <= h.rect.top + 2 &&
                  horizontalOverlap(h, other) >= Math.min(h.rect.width, other.rect.width) * 0.25
                );
              },
            },
          );
          if (!upperBlockQuery.complete && upperBlockQuery.items.length === 0) {
            session.consumeSpatialQueryStats(
              upperBlockQuery.entriesVisited,
              upperBlockQuery.reason,
              DEFAULT_SPATIAL_MAX_ENTRIES,
            );
            continue;
          }
          isTopmostPageHeading = upperBlockQuery.items.length === 0;
        }
      }
      if (isTopmostPageHeading) continue;
      const invDelta = round2(effectiveBelowGap - nearestAbove.gap);
      session.pushFinding(
        'heading-proximity-violation',
        'spacing',
        invDelta >= 6 ? 'error' : 'warn',
        h,
        nearestBelow.atom,
        invDelta,
        pickLang(
          lang,
          `标题亲密性倒挂：${h.label} 距上方 ${nearestAbove.atom.label} (${nearestAbove.gap}${unit}) 比距下方所属内容 ${nearestBelow.atom.label} (${effectiveBelowGap}${unit}) 更近`,
          `Heading proximity inversion: ${h.label} is closer to unrelated upper block ${nearestAbove.atom.label} (${nearestAbove.gap}${unit}) than to its own content ${nearestBelow.atom.label} (${effectiveBelowGap}${unit})`,
        ),
        {
          kind: 'gap',
          direction: 'vertical',
          measuredPx: nearestAbove.gap,
          expectedPx: effectiveBelowGap,
          highlightRect: makeBoxRect(
            h.rect.left,
            nearestAbove.atom.rect.bottom,
            h.rect.right,
            h.rect.top,
          ),
          secondaryRect: makeBoxRect(
            h.rect.left,
            h.rect.bottom,
            h.rect.right,
            nearestBelow.atom.rect.top,
          ),
          unit,
        },
        'head-proximity',
      );
    }
  }
  session.commitRuleSpatialBudget(initialBudget, ruleBudget);
}
