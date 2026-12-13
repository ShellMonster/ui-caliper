import type { LayoutFinding, VisualAtom } from './types.js';

export function compareVisualAtoms(a: VisualAtom, b: VisualAtom): number {
  return (
    a.id.localeCompare(b.id) ||
    a.regionId.localeCompare(b.regionId) ||
    a.kind.localeCompare(b.kind) ||
    (a.subKind ?? '').localeCompare(b.subKind ?? '') ||
    a.rect.top - b.rect.top ||
    a.rect.left - b.rect.left ||
    a.rect.width - b.rect.width ||
    a.rect.height - b.rect.height ||
    a.label.localeCompare(b.label) ||
    a.selector.localeCompare(b.selector)
  );
}

function findingSortKey(finding: LayoutFinding): string {
  const spacing = finding.spacingMetrics;
  const optical = finding.opticalMetrics;
  return [
    finding.rule,
    finding.axis,
    finding.subject.id,
    finding.anchor.id,
    finding.severity,
    finding.railId ?? '',
    String(finding.railCoord ?? ''),
    String(finding.deltaPx),
    spacing?.kind ?? '',
    spacing?.direction ?? '',
    String(spacing?.measuredPx ?? ''),
    String(optical?.pillRect.left ?? ''),
    String(optical?.pillRect.top ?? ''),
    finding.message,
  ].join('\u0000');
}

export function finalizeFindings(
  findings: readonly LayoutFinding[],
  prefix: string,
  limit = Number.POSITIVE_INFINITY,
): LayoutFinding[] {
  return [...findings]
    .sort((a, b) => findingSortKey(a).localeCompare(findingSortKey(b)))
    .slice(0, limit)
    .map((finding, index) => ({ ...finding, id: `${prefix}-${index + 1}` }));
}
