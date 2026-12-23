import type { GuidelineItem } from '../core/types/l1/guideline.js';

export function formatGuidelineEvidence(item: GuidelineItem, en: boolean): string {
  const { unit, referenceValue } = item;
  const parts = [item.id, item.scope, item.reference];
  if (item.reference === 'contentPane') {
    const expected = typeof referenceValue === 'number' ? referenceValue
      : `${referenceValue.start ?? '—'}/${referenceValue.end ?? '—'}`;
    parts.push(item.direction, `${en ? 'Start / end' : '起止距'} ${item.measured.start}/${item.measured.end}${unit}`,
      `${en ? 'Reference' : '参考值'} ${expected}${unit}`, item.reviewSides.join('/'));
    if (item.guideSource) parts.push(item.guideSource);
  } else {
    const m = item.measured;
    const bounds = m.bounds === 'layout' ? (en ? 'Layout fallback' : '布局框回退')
      : m.bounds === 'estimated' ? (en ? 'Estimated' : '推断') : (en ? 'Measured' : '实测');
    parts.push(item.selectors.join(' / '), `${bounds} ${m.width}×${m.height}${unit}`);
    if (m.gap !== undefined) parts.push(`${en ? 'Gap' : '间距'} ${m.gap}${unit}`);
    if (m.centerDistance !== undefined) parts.push(`${en ? 'Center distance' : '中心距'} ${m.centerDistance}${unit}`);
    if (m.rectangleDistance !== undefined) parts.push(`${en ? 'Center to box' : '中心到邻框'} ${m.rectangleDistance}${unit}`);
  }
  return [...parts, item.message, item.exceptions].join(' · ');
}
