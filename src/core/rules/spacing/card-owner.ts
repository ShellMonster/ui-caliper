import { makeBoxRect, round2 } from '../../geometry.js';
import { pickLang } from '../../i18n.js';
import type { VisualAtom } from '../../types/atom.js';
import type { BoxRect } from '../../types/bounds.js';
import type { CardOwnershipState, SpacingEvalSession } from './context.js';

/**
 * Attributes each non-overflowing atom strictly to its nearest enclosing card ancestor
 * (deepest card depth, then smallest area) while emitting geometric parent-child
 * `content-clipped-or-overflow` findings (Rule 8).
 */
export function buildCardOwnership(session: SpacingEvalSession): CardOwnershipState {
  const { canonicalAtoms, atomById, lang, unit } = session;
  const cardChildren = new Map<string, VisualAtom[]>();
  const cardAtoms: VisualAtom[] = [];
  const cardDepthById = new Map<string, number>();

  for (const atom of canonicalAtoms) {
    if (atom.kind === 'card') {
      cardAtoms.push(atom);
      let depth = 0;
      for (const ancId of atom.ancestorAtomIds) {
        if (ancId !== atom.id && atomById.get(ancId)?.kind === 'card') depth++;
      }
      cardDepthById.set(atom.id, depth);
    }
  }

  for (const child of canonicalAtoms) {
    if (child.ancestorAtomIds.length === 0) continue;
    let overflowReported = false;
    let nearestCard: VisualAtom | null = null;
    let nearestCardDepth = -1;
    let nearestCardArea = Number.POSITIVE_INFINITY;

    for (const ancId of child.ancestorAtomIds) {
      const parent = atomById.get(ancId);
      if (!parent || parent.id === child.id) continue;

      const overRight = round2(child.rect.right - parent.rect.right);
      const overLeft = round2(parent.rect.left - child.rect.left);
      const overBottom = round2(child.rect.bottom - parent.rect.bottom);
      const overTop = round2(parent.rect.top - child.rect.top);
      const maxOver = Math.max(overRight, overLeft, overBottom, overTop);

      if (maxOver > 1.5 && !child.insideScrollWrapper) {
        const childActuallyClipped =
          child.visibleRect !== undefined &&
          ((overRight > 1.5 && child.rect.right - child.visibleRect.right > 1.5) ||
            (overLeft > 1.5 && child.visibleRect.left - child.rect.left > 1.5) ||
            (overBottom > 1.5 && child.rect.bottom - child.visibleRect.bottom > 1.5) ||
            (overTop > 1.5 && child.visibleRect.top - child.rect.top > 1.5));
        const isTransparentIconHitExtension =
          child.hasDistinctSurface === false &&
          child.controlTag === 'icon-button' &&
          parent.kind === 'control' &&
          parent.hasDistinctSurface === false &&
          parent.clipsOverflow !== true &&
          !childActuallyClipped &&
          maxOver <= 12;
        if (!overflowReported && !isTransparentIconHitExtension) {
          overflowReported = true;
          let direction: 'right' | 'left' | 'bottom' | 'top' = 'right';
          let highlightRect: BoxRect;
          if (overRight === maxOver) {
            direction = 'right';
            highlightRect = makeBoxRect(
              parent.rect.right,
              child.rect.top,
              child.rect.right,
              child.rect.bottom,
            );
          } else if (overLeft === maxOver) {
            direction = 'left';
            highlightRect = makeBoxRect(
              child.rect.left,
              child.rect.top,
              parent.rect.left,
              child.rect.bottom,
            );
          } else if (overBottom === maxOver) {
            direction = 'bottom';
            highlightRect = makeBoxRect(
              child.rect.left,
              parent.rect.bottom,
              child.rect.right,
              child.rect.bottom,
            );
          } else {
            direction = 'top';
            highlightRect = makeBoxRect(
              child.rect.left,
              child.rect.top,
              child.rect.right,
              parent.rect.top,
            );
          }
          const dirText =
            direction === 'right'
              ? '右侧'
              : direction === 'left'
                ? '左侧'
                : direction === 'bottom'
                  ? '底部'
                  : '顶部';
          session.pushFinding(
            'content-clipped-or-overflow',
            'spacing',
            'error',
            child,
            parent,
            maxOver,
            pickLang(
              lang,
              `子元素越界溢出容器：${child.label} 超出父容器 ${parent.label} ${dirText} ${maxOver}${unit}`,
              `Child overflows parent bounds: ${child.label} extends ${maxOver}${unit} past ${parent.label} (${direction})`,
            ),
            {
              kind: 'overflow',
              direction,
              measuredPx: maxOver,
              expectedPx: 0,
              highlightRect,
              unit,
            },
            direction,
          );
        }
        // Out-of-bounds child excluded from card padding stats
        continue;
      }

      if (parent.kind === 'card') {
        const depth = cardDepthById.get(parent.id) ?? 0;
        const area = parent.rect.width * parent.rect.height;
        if (depth > nearestCardDepth || (depth === nearestCardDepth && area < nearestCardArea)) {
          nearestCard = parent;
          nearestCardDepth = depth;
          nearestCardArea = area;
        }
      }
    }

    if (nearestCard) {
      const list = cardChildren.get(nearestCard.id) ?? [];
      list.push(child);
      cardChildren.set(nearestCard.id, list);
    }
  }

  return { cardAtoms, cardChildren, cardDepthById };
}
