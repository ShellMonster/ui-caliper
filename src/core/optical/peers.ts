import { median, round2 } from '../geometry.js';
import { pickLang } from '../i18n.js';
import type { CoordUnit } from '../types/base.js';
import type { LayoutFinding } from '../types/l0/finding.js';
import {
  classifyTextDescenders,
  extractRawText,
  type NormalizedPillOpticalOptions,
  type PillOpticalMeasurement,
} from './primitives.js';

/**
 * Evaluates peer-group optical consistency rules across measured controls:
 *  - `pill-group-text-padding-drift`
 *  - `icon-text-gap-drift`
 *  - `field-group-text-inset-drift`
 */
export function evaluatePeerOpticalFindings(
  measurements: readonly PillOpticalMeasurement[],
  asymmetricAtomIds: ReadonlySet<string>,
  unit: CoordUnit,
  opts: NormalizedPillOpticalOptions,
  findings: LayoutFinding[],
): void {
  const { lang, groupDriftMin, iconGapDriftMin } = opts;

  // -------------------------------------------------------------------------
  // 1. `pill-group-text-padding-drift` (sibling non-field pills in same visual row)
  // -------------------------------------------------------------------------
  const nonFieldByRegion = new Map<string, PillOpticalMeasurement[]>();
  for (const m of measurements) {
    if (
      m.atom.subKind === 'field' ||
      m.atom.isVerticalStackControl ||
      ((m.atom.hasLeadingIcon || m.atom.hasTrailingIcon) && !m.metrics.iconRect) ||
      m.atom.hasDistinctSurface === false ||
      m.atom.isTranslucentOverMedia === true
    ) {
      continue;
    }
    const regionKey = `${m.atom.regionId}|${m.atom.fixedOverlayGroupId ?? ''}`;
    const list = nonFieldByRegion.get(regionKey) ?? [];
    list.push(m);
    nonFieldByRegion.set(regionKey, list);
  }

  for (const [, regionPills] of nonFieldByRegion) {
    if (regionPills.length < 2) continue;
    const sorted = [...regionPills].sort(
      (a, b) =>
        a.metrics.pillRect.top - b.metrics.pillRect.top ||
        a.metrics.pillRect.left - b.metrics.pillRect.left,
    );

    const rowGroups: PillOpticalMeasurement[][] = [];
    const activeRowGroups: PillOpticalMeasurement[][] = [];
    for (const item of sorted) {
      const cur = item.metrics.pillRect;
      let placed = false;
      let writeIdx = 0;
      for (let g = 0; g < activeRowGroups.length; g++) {
        const group = activeRowGroups[g];
        const ref = group[0].metrics.pillRect;
        // Because `sorted` is in ascending `top` order, once `ref.bottom < cur.top - 1`
        // no current or future item can achieve non-negative overlap (1px slack protects
        // against IEEE-754 boundary rounding before exact overlap check).
        if (ref.bottom < cur.top - 1) {
          continue;
        }
        activeRowGroups[writeIdx++] = group;
        if (!placed) {
          const refAtom = group[0].atom;
          const overlap = Math.min(ref.bottom, cur.bottom) - Math.max(ref.top, cur.top);
          const minH = Math.min(ref.height, cur.height);
          const wRatio =
            Math.max(ref.width, cur.width) / Math.max(1, Math.min(ref.width, cur.width));
          if (
            refAtom.subKind === item.atom.subKind &&
            refAtom.controlTag === item.atom.controlTag &&
            refAtom.controlGroupId === item.atom.controlGroupId &&
            wRatio <= 3.0 &&
            overlap >= minH * 0.5 &&
            Math.abs(ref.height - cur.height) <= 4
          ) {
            group.push(item);
            placed = true;
          }
        }
      }
      activeRowGroups.length = writeIdx;
      if (!placed) {
        const created = [item];
        rowGroups.push(created);
        activeRowGroups.push(created);
      }
    }

    for (const group of rowGroups) {
      if (group.length < 2) continue;
      const anchorItem = [...group].sort(
        (a, b) => Math.abs(a.metrics.asymmetry) - Math.abs(b.metrics.asymmetry),
      )[0];

      for (const cur of group) {
        if (cur.atom.id === anchorItem.atom.id) continue;
        if (asymmetricAtomIds.has(cur.atom.id)) continue;

        const topDelta = round2(cur.metrics.topGap - anchorItem.metrics.topGap);
        const asymDelta = round2(cur.metrics.asymmetry - anchorItem.metrics.asymmetry);
        const heightDelta = cur.metrics.inkRect.height - anchorItem.metrics.inkRect.height;
        const center = cur.metrics.inkCentroidOffsetY;
        const refCenter = anchorItem.metrics.inkCentroidOffsetY;
        if (
          Math.abs(heightDelta) > Math.abs(asymDelta) &&
          center !== undefined &&
          refCenter !== undefined &&
          Math.sign(asymDelta) * (center - refCenter) < groupDriftMin
        ) {
          continue;
        }
        const effDelta = Math.abs(topDelta) >= Math.abs(asymDelta) ? topDelta : asymDelta;
        const curRawText = extractRawText(cur.atom);
        const anchorRawText = extractRawText(anchorItem.atom);
        const isArabicPair =
          classifyTextDescenders(curRawText).hasArabicPersian ||
          classifyTextDescenders(anchorRawText).hasArabicPersian;
        const hasCjk = (t: string): boolean =>
          /[\u3040-\u30FF\u3400-\u4DBF\u4E00-\u9FFF\uAC00-\uD7AF]/.test(t);
        const isCjkLatinMix = hasCjk(curRawText) !== hasCjk(anchorRawText);
        if (
          isCjkLatinMix &&
          center !== undefined &&
          refCenter !== undefined &&
          Math.sign(asymDelta) * (center - refCenter) < 2.0
        ) {
          continue;
        }
        const effGroupDriftMin = isArabicPair
          ? Math.max(groupDriftMin + 2.1, 3.6)
          : isCjkLatinMix
            ? Math.max(groupDriftMin + 2.0, 3.5)
            : groupDriftMin;
        if (
          Math.abs(topDelta) >= effGroupDriftMin &&
          Math.abs(asymDelta) >= effGroupDriftMin * 0.9
        ) {
          findings.push({
            id: `OPT-${findings.length + 1}`,
            rule: 'pill-group-text-padding-drift',
            axis: 'optical',
            severity: Math.abs(effDelta) >= 3 ? 'error' : 'warn',
            subject: cur.atom,
            anchor: anchorItem.atom,
            deltaPx: effDelta,
            crossRegion: false,
            opticalMetrics: cur.metrics,
            message: pickLang(
              lang,
              `同行胶囊内文字上下间距不统一：${cur.atom.label}（上 ${cur.metrics.topGap}${unit} / 下 ${cur.metrics.bottomGap}${unit}）与基准 ${anchorItem.atom.label}（上 ${anchorItem.metrics.topGap}${unit} / 下 ${anchorItem.metrics.bottomGap}${unit}）不一致`,
              `Inconsistent pill vertical text padding in row: ${cur.atom.label} (T:${cur.metrics.topGap}/B:${cur.metrics.bottomGap}${unit}) vs ${anchorItem.atom.label} (T:${anchorItem.metrics.topGap}/B:${anchorItem.metrics.bottomGap}${unit})`,
            ),
          });
        }
      }
    }
  }

  // -------------------------------------------------------------------------
  // 2. `icon-text-gap-drift`
  // -------------------------------------------------------------------------
  const iconGroups = new Map<string, PillOpticalMeasurement[]>();
  for (const m of measurements) {
    if (m.metrics.iconTextGap === undefined) continue;
    if (m.metrics.iconPosition === 'right') {
      if (m.atom.subKind === 'field' || m.atom.isLeftAlignedContent === true) continue;
      if (m.metrics.iconTextGap > Math.max(24, m.metrics.pillRect.height * 0.85)) continue;
    }
    const groupScope =
      m.atom.controlGroupId ??
      m.atom.directParentId ??
      (m.atom.ancestorAtomIds.length > 0 ? m.atom.ancestorAtomIds[0] : undefined) ??
      m.atom.regionId;
    const key = `${m.atom.regionId}|${groupScope}|${m.atom.subKind ?? m.atom.kind}|${m.metrics.iconPosition ?? 'left'}|${m.atom.fixedOverlayGroupId ?? ''}`;
    const list = iconGroups.get(key) ?? [];
    list.push(m);
    iconGroups.set(key, list);
  }

  const sharesIconSlot = (a: PillOpticalMeasurement, b: PillOpticalMeasurement): boolean => {
    const x = a.metrics;
    const y = b.metrics;
    if (
      !x.iconRect ||
      !y.iconRect ||
      x.iconRect.width === y.iconRect.width ||
      a.atom.fontSizePx === undefined ||
      a.atom.fontSizePx !== b.atom.fontSizePx ||
      Math.abs(x.pillRect.height - y.pillRect.height) > 1
    ) {
      return false;
    }
    const insetDelta =
      x.iconPosition === 'left'
        ? x.textLeftInset - y.textLeftInset
        : x.pillRect.right - x.inkRect.right - (y.pillRect.right - y.inkRect.right);
    const centerDelta =
      x.iconPosition === 'left'
        ? x.iconRect.midX - x.pillRect.left - (y.iconRect.midX - y.pillRect.left)
        : x.pillRect.right - x.iconRect.midX - (y.pillRect.right - y.iconRect.midX);
    const spanDrift = Math.abs(insetDelta - centerDelta);
    return (
      (Math.abs(centerDelta) <= 0.5 ||
        (Math.abs(centerDelta) <= 1 &&
          insetDelta === 0 &&
          Math.abs(centerDelta - (x.iconRect.width - y.iconRect.width) / 2) <= 0.25)) &&
      Math.abs(insetDelta) <= 1 &&
      spanDrift <= 1 &&
      spanDrift < iconGapDriftMin
    );
  };

  for (const [, group] of iconGroups) {
    if (group.length < 2) continue;
    const gaps = group.map((m) => m.metrics.iconTextGap!);
    const medGap = round2(median(gaps));

    if (group.length === 2) {
      const [a, b] = group;
      const ga = a.metrics.iconTextGap!;
      const gb = b.metrics.iconTextGap!;
      const diffFromMed = Math.abs(gb - medGap);
      if (diffFromMed >= iconGapDriftMin && diffFromMed <= 16 && !sharesIconSlot(a, b)) {
        const delta = round2(gb - ga);
        findings.push({
          id: `OPT-${findings.length + 1}`,
          rule: 'icon-text-gap-drift',
          axis: 'optical',
          severity: Math.abs(delta) >= 4 ? 'error' : 'warn',
          subject: b.atom,
          anchor: a.atom,
          deltaPx: delta,
          crossRegion: false,
          opticalMetrics: b.metrics,
          message: pickLang(
            lang,
            `同组元素图文间距不统一：${b.atom.label} 图文间距 ${gb}${unit} vs ${a.atom.label} ${ga}${unit}（中位数 ${medGap}${unit}）`,
            `Inconsistent icon-text gap: ${b.atom.label} (${gb}${unit}) vs ${a.atom.label} (${ga}${unit}, median ${medGap}${unit})`,
          ),
        });
      }
      continue;
    }

    const anchorItem = [...group].sort(
      (a, b) =>
        Math.abs(a.metrics.iconTextGap! - medGap) - Math.abs(b.metrics.iconTextGap! - medGap),
    )[0];

    for (const cur of group) {
      if (cur.atom.id === anchorItem.atom.id) continue;
      const curGap = cur.metrics.iconTextGap!;
      const delta = round2(curGap - medGap);
      const absDelta = Math.abs(delta);
      if (absDelta >= iconGapDriftMin && absDelta <= 16 && !sharesIconSlot(anchorItem, cur)) {
        findings.push({
          id: `OPT-${findings.length + 1}`,
          rule: 'icon-text-gap-drift',
          axis: 'optical',
          severity: absDelta >= 4 ? 'error' : 'warn',
          subject: cur.atom,
          anchor: anchorItem.atom,
          deltaPx: delta,
          crossRegion: false,
          opticalMetrics: cur.metrics,
          message: pickLang(
            lang,
            `同组元素图文间距不统一：${cur.atom.label} 图文间距 ${curGap}${unit}，偏离同组中位数 ${medGap}${unit}（${delta > 0 ? `+${delta}` : delta}${unit}）`,
            `Inconsistent icon-text gap: ${cur.atom.label} (${curGap}${unit}) drifts ${delta > 0 ? `+${delta}` : delta}${unit} from median ${medGap}${unit}`,
          ),
        });
      }
    }
  }

  // -------------------------------------------------------------------------
  // 3. `field-group-text-inset-drift`
  // -------------------------------------------------------------------------
  const fieldsByRegion = new Map<string, PillOpticalMeasurement[]>();
  for (const m of measurements) {
    if (m.atom.subKind !== 'field') continue;
    if (m.atom.isActiveElement === true) continue;
    const tagFamily = m.atom.controlTag ?? 'field';
    const key = `${m.atom.regionId}|${tagFamily}|${m.atom.fixedOverlayGroupId ?? ''}`;
    const list = fieldsByRegion.get(key) ?? [];
    list.push(m);
    fieldsByRegion.set(key, list);
  }

  for (const [, regionFields] of fieldsByRegion) {
    if (regionFields.length < 2) continue;
    const sorted = [...regionFields].sort(
      (a, b) =>
        a.metrics.pillRect.left - b.metrics.pillRect.left ||
        a.metrics.pillRect.top - b.metrics.pillRect.top,
    );

    interface ActiveColCluster {
      readonly items: PillOpticalMeasurement[];
      readonly refLeft: number;
      minTop: number;
      maxBottom: number;
    }
    const colClusters: PillOpticalMeasurement[][] = [];
    const activeColClusters: ActiveColCluster[] = [];
    for (const item of sorted) {
      const cur = item.metrics.pillRect;
      let placed = false;
      let writeIdx = 0;
      for (let c = 0; c < activeColClusters.length; c++) {
        const cluster = activeColClusters[c];
        // `sorted` is ascending by `left`, so retire only with a generous 1px slack
        // beyond the 2px tolerance (`cur.left - 3`) so IEEE-754 rounding like
        // `2.02 - 2 = 0.020000000000000018 > 0.02` never retires a valid boundary cluster.
        if (cluster.refLeft < cur.left - 3) {
          continue;
        }
        activeColClusters[writeIdx++] = cluster;
        if (!placed && Math.abs(cluster.refLeft - cur.left) <= 2) {
          const overlapsVertically =
            cur.top < cluster.maxBottom - 3 &&
            cur.bottom > cluster.minTop + 3 &&
            cluster.items.some(
              (existing) =>
                Math.min(existing.metrics.pillRect.bottom, cur.bottom) -
                  Math.max(existing.metrics.pillRect.top, cur.top) >
                4,
            );
          if (!overlapsVertically) {
            cluster.items.push(item);
            if (cur.top < cluster.minTop) cluster.minTop = cur.top;
            if (cur.bottom > cluster.maxBottom) cluster.maxBottom = cur.bottom;
            placed = true;
          }
        }
      }
      activeColClusters.length = writeIdx;
      if (!placed) {
        const items = [item];
        colClusters.push(items);
        activeColClusters.push({
          items,
          refLeft: cur.left,
          minTop: cur.top,
          maxBottom: cur.bottom,
        });
      }
    }

    for (const cluster of colClusters) {
      if (cluster.length < 2) continue;
      cluster.sort((a, b) => a.metrics.pillRect.top - b.metrics.pillRect.top);
      const insets = cluster.map((m) => m.metrics.textLeftInset);
      const medInset = round2(median(insets));

      if (cluster.length === 2) {
        const [a, b] = cluster;
        const ia = a.metrics.textLeftInset;
        const ib = b.metrics.textLeftInset;
        const diffFromMed = Math.abs(ib - medInset);
        const pairDiff = Math.abs(ib - ia);
        if ((diffFromMed >= 2 && diffFromMed <= 14) || (pairDiff >= 2.5 && pairDiff <= 14)) {
          const delta = round2(ib - ia);
          findings.push({
            id: `OPT-${findings.length + 1}`,
            rule: 'field-group-text-inset-drift',
            axis: 'optical',
            severity: Math.abs(delta) >= 4 ? 'error' : 'warn',
            subject: b.atom,
            anchor: a.atom,
            deltaPx: delta,
            crossRegion: false,
            opticalMetrics: b.metrics,
            message: pickLang(
              lang,
              `同列输入框外框对齐但内部文字左缘不齐：${b.atom.label} 文字左内边距 ${ib}${unit} vs ${a.atom.label} ${ia}${unit}（差 ${delta > 0 ? `+${delta}` : delta}${unit}）`,
              `Stacked inputs have misaligned inner text insets: ${b.atom.label} (${ib}${unit}) vs ${a.atom.label} (${ia}${unit}, Δ ${delta > 0 ? `+${delta}` : delta}${unit})`,
            ),
          });
        }
        continue;
      }

      const anchorField = [...cluster].sort(
        (a, b) =>
          Math.abs(a.metrics.textLeftInset - medInset) -
          Math.abs(b.metrics.textLeftInset - medInset),
      )[0];

      for (const cur of cluster) {
        if (cur.atom.id === anchorField.atom.id) continue;
        const curInset = cur.metrics.textLeftInset;
        const delta = round2(curInset - medInset);
        const absDelta = Math.abs(delta);
        if (absDelta >= 2 && absDelta <= 14) {
          findings.push({
            id: `OPT-${findings.length + 1}`,
            rule: 'field-group-text-inset-drift',
            axis: 'optical',
            severity: absDelta >= 4 ? 'error' : 'warn',
            subject: cur.atom,
            anchor: anchorField.atom,
            deltaPx: delta,
            crossRegion: false,
            opticalMetrics: cur.metrics,
            message: pickLang(
              lang,
              `同列输入框外框对齐但内部文字左缘不齐：${cur.atom.label} 文字左内边距 ${curInset}${unit}，偏离同列中位数 ${medInset}${unit}（${delta > 0 ? `+${delta}` : delta}${unit}）`,
              `Stacked inputs have misaligned inner text insets: ${cur.atom.label} (${curInset}${unit}) drifts ${delta > 0 ? `+${delta}` : delta}${unit} from median ${medInset}${unit}`,
            ),
          });
        }
      }
    }
  }
}
