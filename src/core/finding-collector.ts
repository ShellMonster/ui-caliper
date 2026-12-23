import { compareCanonicalStrings } from './order.js';
import type { LayoutFinding } from './types/l0/finding.js';

function compareFindings(a: LayoutFinding, b: LayoutFinding): number {
  const cmp = compareCanonicalStrings;
  return (
    cmp(a.rule, b.rule) ||
    cmp(a.axis, b.axis) ||
    cmp(a.subject.id, b.subject.id) ||
    cmp(a.anchor.id, b.anchor.id) ||
    cmp(a.severity, b.severity) ||
    cmp(a.railId ?? '', b.railId ?? '') ||
    cmp(String(a.railCoord ?? ''), String(b.railCoord ?? '')) ||
    cmp(String(a.deltaPx), String(b.deltaPx)) ||
    cmp(a.spacingMetrics?.kind ?? '', b.spacingMetrics?.kind ?? '') ||
    cmp(a.spacingMetrics?.direction ?? '', b.spacingMetrics?.direction ?? '') ||
    cmp(String(a.spacingMetrics?.measuredPx ?? ''), String(b.spacingMetrics?.measuredPx ?? '')) ||
    cmp(String(a.opticalMetrics?.pillRect.left ?? ''), String(b.opticalMetrics?.pillRect.left ?? '')) ||
    cmp(String(a.opticalMetrics?.pillRect.top ?? ''), String(b.opticalMetrics?.pillRect.top ?? ''))
  );
}

function retentionPriority(finding: LayoutFinding): number {
  if (finding.rule === 'horizontal-page-overflow') return 0;
  if (finding.rule === 'table-header-cell-misalign' ||
      (finding.rule === 'element-overlap' && finding.subject.regionId === 'dom-meta')) return 1;
  return 2;
}

export function finalizeFindings(
  findings: readonly LayoutFinding[],
  prefix: string,
  limit = Number.POSITIVE_INFINITY,
): LayoutFinding[] {
  const retained = [...findings];
  // Keep page signals through every capped merge, then number in canonical order.
  if (retained.length > limit) {
    retained.sort((a, b) => retentionPriority(a) - retentionPriority(b) || compareFindings(a, b));
    retained.length = limit;
  }
  return retained.sort(compareFindings)
    .map((finding, index) => ({ ...finding, id: `${prefix}-${index + 1}` }));
}
