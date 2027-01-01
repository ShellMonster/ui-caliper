import type { FocusReadabilityReferenceItem } from '../core/types/l1/focus.js';
import type { GuidelineItem } from '../core/types/l1/guideline.js';

function isV1GuidelineItem(
  item: GuidelineItem | FocusReadabilityReferenceItem,
): item is GuidelineItem {
  return 'reference' in item;
}

export function formatGuidelineEvidence(
  item: GuidelineItem | FocusReadabilityReferenceItem,
  en: boolean,
): string {
  if (!isV1GuidelineItem(item)) {
    const parts: string[] = [item.id];
    const m = item.measured;
    if (m.lc !== undefined) parts.push(`APCA Lc ${m.lc}`);
    if (m.ratio !== undefined) parts.push(`WCAG ${m.ratio}:1`);
    if (m.areaCssPx2 !== undefined && m.requiredAreaCssPx2 !== undefined) {
      parts.push(`${en ? 'Area' : '面积'} ${m.areaCssPx2}/${m.requiredAreaCssPx2}px²`);
    }
    if (m.visibleFraction !== undefined) {
      parts.push(`${en ? 'Visible' : '可见比例'} ${Math.round(m.visibleFraction * 100)}%`);
    }
    if (item.atomIds.length > 0) parts.push(item.atomIds.slice(0, 3).join(' / '));
    parts.push(item.message);
    if (item.limitations.length > 0) parts.push(item.limitations.join('; '));
    return parts.filter(Boolean).join(' · ');
  }

  const { unit, referenceValue } = item;
  const parts = [item.id, item.scope, item.reference];
  if (item.reference === 'contentPane') {
    const expected = typeof referenceValue === 'number' ? referenceValue
      : `${referenceValue.start ?? '—'}/${referenceValue.end ?? '—'}`;
    parts.push(item.direction, `${en ? 'Start / end' : '起止距'} ${item.measured.start}/${item.measured.end}${unit}`,
      `${en ? 'Reference' : '参考值'} ${expected}${unit}`, item.reviewSides.join('/'));
    if (item.guideSource) parts.push(item.guideSource);
  } else if (item.reference === 'typography') {
    const m = item.measured;
    parts.push(item.selectors.join(' / '), `${m.fontSize}${unit}`);
    if (m.lineHeight !== undefined) {
      parts.push(`${en ? 'Line height' : '行高'} ${m.lineHeight}${unit}`);
    }
    if (m.lineHeightRatio !== undefined) {
      parts.push(`${en ? 'Ratio' : '行高比'} ${m.lineHeightRatio}x`);
    }
    parts.push(`${en ? 'Reference' : '参考值'} ${referenceValue}${m.lineHeightRatio !== undefined ? 'x' : unit}`);
  } else if (item.reference === 'controlHeight') {
    const m = item.measured;
    parts.push(
      item.selectors.join(' / '),
      `${en ? 'Visual' : '视觉高'} ${m.visualHeight}${unit}`,
      `${en ? 'Hit' : '热区高'} ${m.hitHeight}${unit}`,
    );
    if (m.fontSize !== undefined) parts.push(`${en ? 'Font' : '字号'} ${m.fontSize}${unit}`);
    if (m.ratio !== undefined) parts.push(`${m.ratio}x`);
    parts.push(`${en ? 'Reference' : '参考上限'} <=${referenceValue}${unit}`);
  } else if (item.reference === 'accessibleName') {
    parts.push(
      item.selectors.join(' / '),
      en ? 'Accessible name: empty' : '无障碍名称: 空',
    );
  } else if ('selectors' in item && Array.isArray(item.selectors)) {
    const m = item.measured;
    const bounds = m.bounds === 'layout' ? (en ? 'Layout fallback' : '布局框回退')
      : m.bounds === 'estimated' ? (en ? 'Estimated' : '推断') : (en ? 'Measured' : '实测');
    parts.push(item.selectors.join(' / '), `${bounds} ${m.width}×${m.height}${unit}`);
    if (m.gap !== undefined) parts.push(`${en ? 'Gap' : '间距'} ${m.gap}${unit}`);
    if (m.centerDistance !== undefined) parts.push(`${en ? 'Center distance' : '中心距'} ${m.centerDistance}${unit}`);
    if (m.rectangleDistance !== undefined) parts.push(`${en ? 'Center to box' : '中心到邻框'} ${m.rectangleDistance}${unit}`);
  }
  return [...parts, item.message, item.exceptions].filter(Boolean).join(' · ');
}
