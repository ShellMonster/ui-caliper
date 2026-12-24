import { makeBoxRect, round2 } from '../../geometry.js';
import { pickLang } from '../../i18n.js';
import type { BoxRect } from '../../types/bounds.js';
import {
  horizontalOverlap,
  type CardOwnershipState,
  type CardPaddingStat,
  type SpacingEvalSession,
} from './context.js';

/**
 * Rule 2a & 2a-v: Single-card horizontal and vertical padding asymmetry
 * (plus grid padding measurement recording for Rule 11).
 */
export function evaluateCardPaddings(
  session: SpacingEvalSession,
  ownership: CardOwnershipState,
): CardPaddingStat[] {
  const { atomById, gridStepPx, lang, unit } = session;
  const { cardAtoms, cardChildren, cardDepthById } = ownership;
  const cardPaddings: CardPaddingStat[] = [];

  for (const card of cardAtoms) {
    const children = cardChildren.get(card.id) ?? [];
    const cb = card.contentBounds;

    let minLeft = cb ? cb.left : Number.POSITIVE_INFINITY;
    let maxRight = cb ? cb.right : Number.NEGATIVE_INFINITY;
    let minTop = cb ? cb.top : Number.POSITIVE_INFINITY;
    let maxBottom = cb ? cb.bottom : Number.NEGATIVE_INFINITY;

    for (const ch of children) {
      if (ch.isUnpaintedOverlay || ch.isCornerDismissButton) continue;
      if (ch.rect.left < minLeft) minLeft = ch.rect.left;
      if (ch.rect.right > maxRight) maxRight = ch.rect.right;
      if (ch.rect.top < minTop) minTop = ch.rect.top;
      if (ch.rect.bottom > maxBottom) maxBottom = ch.rect.bottom;
    }
    if (!Number.isFinite(minTop)) continue;

    const padLeft = round2(Math.max(0, minLeft - card.rect.left));
    const padRight = round2(Math.max(0, card.rect.right - maxRight));
    const padTop = round2(Math.max(0, minTop - card.rect.top));
    const padBottom = round2(Math.max(0, card.rect.bottom - maxBottom));

    const depth = cardDepthById.get(card.id) ?? 0;
    const stretchMatchedRow =
      card.isFlexStretched === true ||
      cardAtoms.some(
        (peer) =>
          peer.id !== card.id &&
          (cardDepthById.get(peer.id) ?? 0) === depth &&
          Math.abs(peer.rect.top - card.rect.top) <= 2 &&
          Math.abs(peer.rect.bottom - card.rect.bottom) <= 2 &&
          horizontalOverlap(card, peer) <= 2,
      );

    const leftBand = makeBoxRect(card.rect.left, card.rect.top, minLeft, card.rect.bottom);
    const rightBand = makeBoxRect(maxRight, card.rect.top, card.rect.right, card.rect.bottom);
    const topBand = makeBoxRect(card.rect.left, card.rect.top, card.rect.right, minTop);
    const bottomBand = makeBoxRect(card.rect.left, maxBottom, card.rect.right, card.rect.bottom);

    const stat: CardPaddingStat = {
      card,
      depth,
      padLeft,
      padRight,
      padTop,
      padBottom,
      leftBand,
      rightBand,
      topBand,
      bottomBand,
      stretchMatchedRow,
    };
    cardPaddings.push(stat);

    if (gridStepPx !== undefined) {
      const sides: Array<{
        dir: 'left' | 'right' | 'top' | 'bottom';
        val: number;
        band: BoxRect;
        cn: string;
      }> = [
        { dir: 'left', val: padLeft, band: leftBand, cn: '左内边距' },
        { dir: 'right', val: padRight, band: rightBand, cn: '右内边距' },
        { dir: 'top', val: padTop, band: topBand, cn: '上内边距' },
        { dir: 'bottom', val: padBottom, band: bottomBand, cn: '下内边距' },
      ];
      for (const s of sides) {
        session.recordGridCandidate();
        if (s.val >= 4 && s.val <= 48) {
          session.recordGridMeasurement({
            kind: 'padding',
            direction: s.dir,
            value: s.val,
            subject: card,
            anchor: card,
            highlightRect: s.band,
            desc: `卡片 ${card.label} ${s.cn}`,
          });
        }
      }
    }

    // Rule 2a: Single-card horizontal padding asymmetry
    const isIndentedMenuCard =
      card.role === 'tree' ||
      card.role === 'listbox' ||
      ((card.role === 'menu' || card.role === 'menubar') &&
        (card.isLeftAlignedContent === true ||
          card.ancestorAtomIds.some((aid) => {
            const anc = atomById.get(aid);
            return anc?.role === 'menu' || anc?.role === 'menubar' || anc?.role === 'tree';
          })));
    if (!isIndentedMenuCard && padLeft >= 4 && padRight >= 4 && padLeft <= 48 && padRight <= 48) {
      const diff = round2(padLeft - padRight);
      const absDiff = Math.abs(diff);
      if (absDiff >= 2.5 && absDiff <= 16) {
        session.pushFinding(
          'card-padding-asymmetry',
          'spacing',
          absDiff >= 6 ? 'error' : 'warn',
          card,
          card,
          diff,
          pickLang(
            lang,
            `卡片左右内边距不对称：${card.label} 左内边距 ${padLeft}${unit} vs 右内边距 ${padRight}${unit}（差 ${absDiff}${unit}）`,
            `Asymmetric card horizontal padding: ${card.label} left ${padLeft}${unit} vs right ${padRight}${unit} (Δ ${absDiff}${unit})`,
          ),
          {
            kind: 'padding',
            direction: 'horizontal',
            measuredPx: padRight,
            expectedPx: padLeft,
            highlightRect: rightBand,
            secondaryRect: leftBand,
            unit,
          },
          'lr',
        );
      }
    }

    // Rule 2a-v (P0): Single-card vertical padding asymmetry & cramped top/bottom edge
    const isStretchedBottomSpace = stretchMatchedRow && padBottom > padTop && padTop >= 4;
    const bothVertInBand =
      padTop >= 4 && padBottom >= 4 && padTop <= 48 && padBottom <= 48 && !isStretchedBottomSpace;
    const oneVertCramped =
      (padTop < 4 && padBottom >= 10 && padBottom <= 48) ||
      (padBottom < 4 && padTop >= 10 && padTop <= 48);
    if (!card.hasFlushTopMedia && (bothVertInBand || oneVertCramped)) {
      const vDiff = round2(padTop - padBottom);
      const absVDiff = Math.abs(vDiff);
      if (oneVertCramped || (absVDiff >= 3 && absVDiff <= 24)) {
        session.pushFinding(
          'card-padding-vertical-asymmetry',
          'spacing',
          oneVertCramped || absVDiff >= 8 ? 'error' : 'warn',
          card,
          card,
          vDiff,
          pickLang(
            lang,
            oneVertCramped
              ? `卡片上下内边距失衡（内容贴边）：${card.label} 上内边距 ${padTop}${unit} vs 下内边距 ${padBottom}${unit}（差 ${absVDiff}${unit}）`
              : `卡片上下内边距不对称：${card.label} 上内边距 ${padTop}${unit} vs 下内边距 ${padBottom}${unit}（差 ${absVDiff}${unit}）`,
            oneVertCramped
              ? `Cramped card vertical padding: ${card.label} top ${padTop}${unit} vs bottom ${padBottom}${unit} (Δ ${absVDiff}${unit})`
              : `Asymmetric card vertical padding: ${card.label} top ${padTop}${unit} vs bottom ${padBottom}${unit} (Δ ${absVDiff}${unit})`,
          ),
          {
            kind: 'padding',
            direction: 'vertical',
            measuredPx: padBottom,
            expectedPx: padTop,
            highlightRect: padBottom < padTop ? bottomBand : topBand,
            secondaryRect: padBottom < padTop ? topBand : bottomBand,
            unit,
          },
          'tb',
        );
      }
    }
  }

  return cardPaddings;
}
