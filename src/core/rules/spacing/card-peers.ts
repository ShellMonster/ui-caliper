import { median, round2 } from '../../geometry.js';
import { pickLang } from '../../i18n.js';
import type { BoxRect } from '../../types/bounds.js';
import {
  areAncestorRelated,
  type CardOwnershipState,
  type CardPaddingStat,
  type SpacingEvalSession,
} from './context.js';

/**
 * Rule 2b: Cross-card padding inconsistency (`left`, `top`, `right`, `bottom` across >= 2 peer cards at same depth)
 */
export function checkCrossCardPadding(
  session: SpacingEvalSession,
  ownership: CardOwnershipState,
  cardPaddings: readonly CardPaddingStat[],
): void {
  const { ancestorSets, lang, unit } = session;
  const { cardChildren } = ownership;

  const checkCrossCardPad = (side: 'left' | 'top' | 'right' | 'bottom') => {
    const getVal = (s: CardPaddingStat): number =>
      side === 'left'
        ? s.padLeft
        : side === 'top'
          ? s.padTop
          : side === 'right'
            ? s.padRight
            : s.padBottom;
    const getBand = (s: CardPaddingStat): BoxRect =>
      side === 'left'
        ? s.leftBand
        : side === 'top'
          ? s.topBand
          : side === 'right'
            ? s.rightBand
            : s.bottomBand;

    const byTier = new Map<string, CardPaddingStat[]>();
    for (const s of cardPaddings) {
      if (side === 'right' && s.raggedRight) continue;
      if (side === 'left' && s.raggedLeft) continue;
      if (
        side === 'bottom' &&
        (s.stretchMatchedRow || s.stretchUnverified) &&
        s.padBottom > s.padTop &&
        s.padTop >= 4
      ) {
        continue;
      }
      const v = getVal(s);
      if (v < 4 || v > 48) continue;
      const interactive = cardChildren
        .get(s.card.id)
        ?.some(
          (child) =>
            child.kind === 'control' && child.subKind !== 'label' && child.subKind !== 'pill',
        );
      const tierKey = `${interactive ? 'interactive' : 'content'}|${s.card.isMediaOrCodeCard ? 'media-code' : 'plain'}|${s.depth}|${s.card.inAsideContainer ? 'aside' : 'main'}|${s.card.fixedOverlayGroupId ?? ''}`;
      const list = byTier.get(tierKey) ?? [];
      list.push(s);
      byTier.set(tierKey, list);
    }

    const sideLabelZh =
      side === 'left'
        ? '左内边距'
        : side === 'top'
          ? '上内边距'
          : side === 'right'
            ? '右内边距'
            : '下内边距';

    for (const [, eligible] of byTier) {
      if (eligible.length < 2) continue;

      const vals = eligible.map(getVal);
      const med = round2(median(vals));
      const sameScale = (a: CardPaddingStat, b: CardPaddingStat): boolean => {
        const wMin = Math.min(a.card.rect.width, b.card.rect.width);
        const wMax = Math.max(a.card.rect.width, b.card.rect.width);
        return wMin > 0 && wMax / wMin <= 2.5;
      };

      if (eligible.length === 2) {
        const [a, b] = eligible;
        if (areAncestorRelated(a.card, b.card, ancestorSets) || !sameScale(a, b)) continue;
        const va = getVal(a);
        const vb = getVal(b);
        const diffFromMed = Math.abs(vb - med);
        if (diffFromMed >= 2.5 && diffFromMed <= 16) {
          const delta = round2(vb - va);
          session.pushFinding(
            'card-padding-inconsistent',
            'spacing',
            Math.abs(delta) >= 6 ? 'error' : 'warn',
            b.card,
            a.card,
            delta,
            pickLang(
              lang,
              `跨卡片${sideLabelZh}不统一：${b.card.label} (${vb}${unit}) 与 ${a.card.label} (${va}${unit}) 不一致（中位数 ${med}${unit}）`,
              `Inconsistent cross-card ${side} padding: ${b.card.label} (${vb}${unit}) vs ${a.card.label} (${va}${unit}, median ${med}${unit})`,
            ),
            {
              kind: 'padding',
              direction: side,
              measuredPx: vb,
              expectedPx: va,
              highlightRect: getBand(b),
              secondaryRect: getBand(a),
              unit,
            },
            side,
          );
        }
        continue;
      }

      const anchorStat = [...eligible].sort((a, b) => {
        const da = Math.abs(getVal(a) - med);
        const db = Math.abs(getVal(b) - med);
        return da - db;
      })[0];

      for (const cur of eligible) {
        if (cur.card.id === anchorStat.card.id) continue;
        if (areAncestorRelated(cur.card, anchorStat.card, ancestorSets) || !sameScale(cur, anchorStat))
          continue;
        const val = getVal(cur);
        const delta = round2(val - med);
        const absDelta = Math.abs(delta);
        if (absDelta >= 2.5 && absDelta <= 16) {
          session.pushFinding(
            'card-padding-inconsistent',
            'spacing',
            absDelta >= 6 ? 'error' : 'warn',
            cur.card,
            anchorStat.card,
            delta,
            pickLang(
              lang,
              `跨卡片${sideLabelZh}不统一：${cur.card.label} (${val}${unit}) 偏离页面卡片中位${sideLabelZh} ${med}${unit}（${delta > 0 ? `+${delta}` : delta}${unit}）`,
              `Inconsistent cross-card ${side} padding: ${cur.card.label} (${val}${unit}) drifts ${delta > 0 ? `+${delta}` : delta}${unit} from median ${med}${unit}`,
            ),
            {
              kind: 'padding',
              direction: side,
              measuredPx: val,
              expectedPx: med,
              highlightRect: getBand(cur),
              secondaryRect: getBand(anchorStat),
              unit,
            },
            side,
          );
        }
      }
    }
  };

  checkCrossCardPad('left');
  checkCrossCardPad('top');
  checkCrossCardPad('right');
  checkCrossCardPad('bottom');
}
