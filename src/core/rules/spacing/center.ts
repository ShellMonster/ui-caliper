import { round2 } from '../../geometry.js';
import { pickLang } from '../../i18n.js';
import {
  areAncestorRelated,
  verticalOverlap,
  type CardOwnershipState,
  type SpacingEvalSession,
} from './context.js';

/**
 * Rule 7e (P1): `container-center-drift`
 * Sole child on its visual row inside a parent card with >= 24px L/R margins
 * (visually meant to be centered) whose midX drifts 3..20px off parent midX.
 */
export function checkContainerCenterDrift(
  session: SpacingEvalSession,
  ownership: CardOwnershipState,
): void {
  const { atomById, ancestorSets, lang, unit } = session;
  const { cardChildren } = ownership;

  for (const [cardId, children] of cardChildren) {
    if (session.isFindingsFull()) break;
    const parent = atomById.get(cardId);
    if (!parent || parent.rect.width < 200) continue;

    for (const child of children) {
      if (child.kind !== 'heading' && child.kind !== 'control') continue;
      if (child.subKind === 'label') continue;
      if (child.inTableCell) continue;
      const leftMargin = child.rect.left - parent.rect.left;
      const rightMargin = parent.rect.right - child.rect.right;
      if (leftMargin < 24 || rightMargin < 24) continue;

      let hasRowPeer = false;
      for (const peer of children) {
        if (peer.id === child.id || areAncestorRelated(child, peer, ancestorSets)) continue;
        if (verticalOverlap(child, peer) > 4) {
          hasRowPeer = true;
          break;
        }
      }
      if (hasRowPeer) continue;

      const alignedColumnPeers = children.filter(
        (peer) =>
          peer.id !== child.id &&
          peer.kind === child.kind &&
          !areAncestorRelated(child, peer, ancestorSets) &&
          verticalOverlap(child, peer) <= 4 &&
          Math.abs(peer.rect.left - child.rect.left) <= 2,
      );
      const parentIsFormOrList =
        parent.tag === 'form' ||
        parent.tag === 'fieldset' ||
        parent.tag === 'ul' ||
        parent.tag === 'ol';
      const hasLabeledRowPeer = alignedColumnPeers.some((peer) =>
        children.some(
          (sib) =>
            sib.id !== peer.id &&
            sib.id !== child.id &&
            !areAncestorRelated(peer, sib, ancestorSets) &&
            verticalOverlap(peer, sib) > 4 &&
            sib.rect.right <= peer.rect.left + 4 &&
            (sib.subKind === 'label' || sib.kind === 'heading' || sib.kind === 'control'),
        ),
      );
      const hasMultiItemColumnSignal = alignedColumnPeers.length >= 2;
      const belongsToLeftAlignedColumn =
        alignedColumnPeers.length > 0 &&
        (hasLabeledRowPeer || hasMultiItemColumnSignal || parentIsFormOrList);
      if (belongsToLeftAlignedColumn) continue;

      const drift = round2(child.rect.midX - parent.rect.midX);
      const absDrift = Math.abs(drift);
      if (absDrift >= 3 && absDrift <= 20 && absDrift / parent.rect.width <= 0.08) {
        session.pushFinding(
          'container-center-drift',
          'x',
          absDrift >= 6 ? 'error' : 'warn',
          child,
          parent,
          drift,
          pickLang(
            lang,
            `居中元素视觉偏位：${child.label} 相对父容器 ${parent.label} 水平中心偏移 ${drift > 0 ? `+${drift}` : drift}${unit}（左留白 ${round2(leftMargin)}${unit} vs 右留白 ${round2(rightMargin)}${unit}）`,
            `Centered element off-axis: ${child.label} drifts ${drift > 0 ? `+${drift}` : drift}${unit} from ${parent.label} horizontal center (left ${round2(leftMargin)}${unit} vs right ${round2(rightMargin)}${unit})`,
          ),
          {
            kind: 'center',
            direction: 'horizontal',
            measuredPx: round2(leftMargin),
            expectedPx: round2(rightMargin),
            highlightRect: child.rect,
            secondaryRect: parent.rect,
            unit,
          },
          'center-x',
        );
      }
    }
  }
}
