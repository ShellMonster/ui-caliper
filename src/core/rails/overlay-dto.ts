import { resolveFindingRect } from '../evidence/bounds.js';
import { resolveEffectiveVisualHeight } from '../control-visual-metrics.js';
import { formatConfidenceScoreLabel } from '../evidence/confidence.js';
import type { CoordUnit } from '../types/base.js';
import type { LayoutFinding } from '../types/l0/finding.js';
import type { OverlayDto } from '../types/l0/overlay.js';
import type { RailGridResult } from '../types/l0/rail.js';
import type { LayerMeta } from '../types/scope.js';

/**
 * Single source of truth for redline finding badge text shared by Web Canvas and Node offscreen PNG renderers.
 */
export function formatOverlayFindingBadge(f: LayoutFinding, unit: CoordUnit): string {
  const sign = f.deltaPx > 0 ? `+${f.deltaPx}` : `${f.deltaPx}`;
  const ruleName: string = f.rule;
  if (ruleName === 'empty-chart-canvas') {
    return `${f.id} empty-chart`;
  }
  if (ruleName === 'sibling-text-occluded') {
    const smUnit = f.spacingMetrics?.unit ?? unit;
    return `${f.id} occluded (${f.deltaPx}${smUnit})`;
  }
  if (ruleName === 'token-mid-break') {
    return `${f.id} token-break:${f.spacingMetrics?.measuredPx ?? f.deltaPx + 1}L`;
  }
  if (ruleName === 'sticky-column-mid-clip') {
    const smUnit = f.spacingMetrics?.unit ?? unit;
    return `${f.id} sticky-clip:${f.spacingMetrics?.direction ?? ''} (${f.deltaPx}${smUnit})`;
  }
  if (f.typographyMetrics) {
    const tm = f.typographyMetrics;
    const tmUnit = tm.unit;
    if (f.rule === 'peer-font-size-drift' && tm.expectedFontSize !== undefined) {
      return `${f.id} ${tm.measuredFontSize}${tmUnit} vs ${tm.expectedFontSize}${tmUnit} (${sign}${tmUnit})`;
    }
    if (f.rule === 'heading-size-inversion' && tm.expectedFontSize !== undefined) {
      return `${f.id} H:${tm.measuredFontSize}${tmUnit} vs ${tm.expectedFontSize}${tmUnit} (${sign}${tmUnit})`;
    }
    if (f.rule === 'text-line-box-cramped' && tm.measuredHeightOrLineHeight !== undefined && tm.expectedMinHeightOrLineHeight !== undefined) {
      return `${f.id} LH:${tm.measuredHeightOrLineHeight}<${tm.expectedMinHeightOrLineHeight}${tmUnit}`;
    }
  }
  if (f.rule === 'icon-text-contact') {
    const gap = f.opticalMetrics?.iconTextRowGap;
    const gapUnit = f.opticalMetrics?.unit ?? unit;
    if (gap === undefined || !Number.isFinite(gap)) return `${f.id} icon-gap unknown`;
    if (gap === 0) return `${f.id} icon-touch:0${gapUnit}`;
    return `${f.id} icon-gap${gap < 0 ? ' est' : ''}:${gap}${gapUnit}`;
  }
  if (f.axis === 'optical' && f.opticalMetrics) {
    const om = f.opticalMetrics;
    if (f.rule === 'pill-text-horizontal-asymmetry') {
      return `${f.id} L:${om.leftGap} R:${om.rightGap}${om.unit} (${sign}${om.unit})`;
    }
    if (f.rule === 'icon-text-misalign') {
      return `${f.id} icon-Y (${sign}${om.unit})`;
    }
    if (f.rule === 'icon-text-gap-drift') {
      return `${f.id} icon-gap:${om.iconTextGap ?? 0}${om.unit} (${sign}${om.unit})`;
    }
    if (f.rule === 'field-group-text-inset-drift') {
      return `${f.id} inset:${om.textLeftInset}${om.unit} (${sign}${om.unit})`;
    }
    if (f.rule === 'content-clipped-or-overflow') {
      return `${f.id} CLIP L:${om.leftGap} R:${om.rightGap} B:${om.bottomGap}${om.unit}`;
    }
    if (f.rule === 'low-contrast-text') {
      return `${f.id} contrast:${om.contrastRatio ?? 0}:1`;
    }
    return `${f.id} T:${om.topGap} B:${om.bottomGap}${om.unit} (${sign}${om.unit})`;
  }
  if (f.spacingMetrics) {
    const sm = f.spacingMetrics;
    const smUnit = sm.unit ?? unit;
    if (sm.kind === 'touch-target') {
      const rect = resolveFindingRect(f.rule, f.subject);
      return `${f.id} ${rect.width}x${rect.height}<${sm.expectedPx ?? 44}${smUnit}`;
    }
    if (sm.kind === 'safe-area') {
      return `${f.id} safe-area ${sm.direction ?? ''} (${sign}${smUnit})`;
    }
    if (f.rule === 'popover-viewport-overflow') {
      return `${f.id} popover-overflow ${sm.direction ?? ''} (+${f.deltaPx}${smUnit})`;
    }
    if (f.rule === 'popover-anchor-gap') {
      return sm.kind === 'overlap'
        ? `${f.id} popover-overlap (${f.deltaPx}${smUnit})`
        : `${f.id} popover-gap:${sm.measuredPx ?? 0} vs ${sm.expectedPx ?? 1}${smUnit}`;
    }
    if (f.rule === 'block-gap-collapsed') {
      return `${f.id} block-gap:${sm.measuredPx ?? 0}${smUnit}`;
    }
    if (f.rule === 'heading-proximity-violation') {
      return `${f.id} heading-gap:${sm.measuredPx ?? 0} vs ${sm.expectedPx ?? 0}${smUnit}`;
    }
    if (f.rule === 'control-unexpected-wrap') {
      return `${f.id} wrap:${sm.measuredPx ?? 2}L`;
    }
    if (f.rule === 'form-label-control-misalign' && f.axis === 'y') {
      return `${f.id} dy:${sign}${smUnit}`;
    }
    if (f.rule === 'container-center-drift') {
      return `${f.id} center (${sign}${smUnit})`;
    }
    if (f.rule === 'grid-column-width-drift') {
      return `${f.id} W:${sm.measuredPx ?? 0} vs ${sm.expectedPx ?? 0}${smUnit}`;
    }
    if (f.rule === 'responsive-stretch-overflow') {
      return `${f.id} stretch:${sm.measuredPx ?? 0}${smUnit}`;
    }
    if (f.rule === 'image-aspect-distortion') {
      return sm.measuredPx === 0 ? `${f.id} img-broken` : `${f.id} img:${sm.measuredPx}x`;
    }
    if (f.rule === 'focus-ring-clipped') {
      return `${f.id} focus-clip:${sm.direction ?? ''}`;
    }
    if (f.rule === 'surface-boundary-invisible') {
      return `${f.id} low-surface-contrast`;
    }
    if (f.rule === 'horizontal-page-overflow') {
      return `${f.id} page-overflow (+${f.deltaPx}${smUnit})`;
    }
    if (f.rule === 'viewport-edge-flush') {
      return `${f.id} edge-flush:${sm.measuredPx ?? 0}${smUnit}`;
    }
    if (f.rule === 'column-control-height-inconsistent') {
      const anchorH = resolveEffectiveVisualHeight(f.anchor);
      const subjectH = resolveEffectiveVisualHeight(f.subject);
      return `${f.id} H:${anchorH}${smUnit} vs ${subjectH}${smUnit} (${sign}${smUnit})`;
    }
    if (sm.kind === 'overlap') {
      return `${f.id} overlap (${sign}${smUnit})`;
    }
    if (sm.kind === 'overflow') {
      return `${f.id} overflow ${sm.direction ?? ''} (+${f.deltaPx}${smUnit})`;
    }
    if (typeof sm.measuredPx === 'number' && typeof sm.expectedPx === 'number') {
      return `${f.id} ${sm.kind}:${sm.measuredPx} vs ${sm.expectedPx}${smUnit}`;
    }
    return `${f.id} ${f.rule} (${sign}${smUnit})`;
  }
  if (f.rule === 'popover-anchor-misalign') {
    return `${f.id} popover-align (${sign}${unit})`;
  }
  if (f.rule === 'column-control-height-inconsistent') {
    const anchorH = resolveEffectiveVisualHeight(f.anchor);
    const subjectH = resolveEffectiveVisualHeight(f.subject);
    return `${f.id} H:${anchorH}${unit} vs ${subjectH}${unit} (${sign}${unit})`;
  }
  if (f.axis === 'size') {
    return `${f.id} H:${Math.round(f.anchor.rect.height)}${unit} vs ${Math.round(f.subject.rect.height)}${unit} (${sign}${unit})`;
  }
  return `${f.id} ${f.rule} (${sign}${unit})`;
}

/**
 * Single source of truth for the redline HUD telemetry bar shared by Web Canvas and Node offscreen PNG renderers.
 */
export function formatOverlayHudTitle(
  metrics: OverlayDto['metrics'],
  layer?: OverlayDto['layer'],
): string {
  const layerLabel = layer?.label ? ` (${layer.label.slice(0, 20)})` : '';
  const layerTag = layer ? ` | Layer:${layer.kind}${layerLabel}` : '';
  const scoreLabel = formatConfidenceScoreLabel(
    metrics.gridScore,
    metrics.extractionConfidence,
    metrics.totalAtoms,
    'en',
    'hud',
  );
  return `UI Caliper${layerTag} | ${scoreLabel} | X:${metrics.strongXRails} Y:${metrics.strongYRails} | Findings:${metrics.findingCount}`;
}

/**
 * Build a minimal DTO suitable for fast IPC transfer to the browser `<canvas>` overlay
 * or Node offscreen PNG redline renderer.
 * When `subsetFindings` is provided, only those findings are included (used for focused local crops).
 */
export function buildOverlayDto(
  analysis: RailGridResult,
  subsetFindings?: readonly LayoutFinding[],
  unit: CoordUnit = 'px',
  layer?: LayerMeta,
): OverlayDto {
  const sourceFindings = subsetFindings ?? analysis.findings;
  const dtoLayer: OverlayDto['layer'] = layer
    ? {
        kind: layer.kind,
        label: layer.label,
        surfaceRect: layer.anchor?.surfaceRect,
        triggerRect: layer.anchor?.triggerRect,
      }
    : undefined;
  const dtoMetrics: OverlayDto['metrics'] = {
    gridScore: analysis.metrics.gridScore,
    strongXRails: analysis.metrics.strongXRails,
    strongYRails: analysis.metrics.strongYRails,
    findingCount: analysis.metrics.findingCount,
    totalAtoms: analysis.metrics.totalAtoms,
    ...(analysis.coverage?.extractionConfidence
      ? { extractionConfidence: analysis.coverage.extractionConfidence }
      : {}),
  };
  return {
    unit,
    hudTitle: formatOverlayHudTitle(dtoMetrics, dtoLayer),
    layer: dtoLayer,
    metrics: dtoMetrics,
    xRails: subsetFindings
      ? []
      : analysis.xRails
          .filter((r) => r.weight >= 2)
          .slice(0, 80)
          .map((r) => ({ coord: r.coord, weight: r.weight })),
    yRails: subsetFindings
      ? []
      : analysis.yRails
          .filter((r) => r.weight >= 2)
          .slice(0, 80)
          .map((r) => ({ coord: r.coord, weight: r.weight })),
    findings: sourceFindings.slice(0, 40).map((f) => ({
      id: f.id,
      rule: f.rule,
      axis: f.axis,
      severity: f.severity,
      deltaPx: f.deltaPx,
      badgeText: formatOverlayFindingBadge(f, unit),
      railCoord: f.railCoord,
      anchorRect: resolveFindingRect(f.rule, f.anchor),
      subjectRect: resolveFindingRect(f.rule, f.subject),
      opticalMetrics: f.opticalMetrics,
      spacingMetrics: f.spacingMetrics,
    })),
  };
}
