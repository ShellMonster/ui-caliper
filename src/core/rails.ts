import {
  formatConfidenceScoreLabel,
  resolveFindingRect,
  validateAtomBoundsEvidence,
  validateSafeAreaInsets,
} from './capture-evidence.js';
import {
  MAX_VIEWPORT_HEIGHT,
  MAX_VIEWPORT_WIDTH,
  MIN_VIEWPORT_HEIGHT,
  MIN_VIEWPORT_WIDTH,
  round2,
  validateViewportDimensions,
} from './geometry.js';
import { normalizeReportLang, pickLang } from './i18n.js';
import { finalizeFindings } from './finding-collector.js';
import { compareCanonicalStrings, compareVisualAtoms } from './order.js';
import type { RailGridAnalysis } from './types/analysis.js';
import type { VisualAtom } from './types/atom.js';
import type { Axis, CoordUnit, EdgeType, ReportLang } from './types/base.js';
import type { AnalyzerOptions } from './types/config.js';
import type { FindingRule, LayoutFinding } from './types/l0/finding.js';
import type { GridMetrics, TruncationDiagnostics } from './types/l0/metrics.js';
import type { OverlayDto } from './types/l0/overlay.js';
import type { AlignmentStatus, AtomDecision, EdgeBinding, EdgeEvaluation, PixelRail } from './types/l0/rail.js';
import type { LayerMeta } from './types/scope.js';

export {
  MAX_VIEWPORT_HEIGHT,
  MAX_VIEWPORT_WIDTH,
  MIN_VIEWPORT_HEIGHT,
  MIN_VIEWPORT_WIDTH,
  validateViewportDimensions,
};

const DEFAULT_OPTIONS = {
  alignTolerancePx: 1.5,
  nearMissMinPx: 2,
  xCaptureRadiusPx: 10,
  crossRegionXCaptureRadiusPx: 8,
  yCaptureRadiusPx: 14,
  maxVerticalLinkGapPx: 420,
  maxHeightCompareGapPx: 140,
  heightNearMissMinPx: 2.5,
  heightNearMissMaxPx: 10,
  maxAtoms: 1200,
} as const;

const HARD_MAX_ATOMS = 5000;
const MAX_ACTIVE_WINDOW_COMPARE = 64;
const MAX_RAIL_MEMBERS_CHECKED = 48;
const MAX_FINDINGS = 300;

export function retainCanonicalAtoms(
  rawAtoms: readonly VisualAtom[],
  maxAtoms: number,
): VisualAtom[] {
  let alreadyCanonical = true;
  for (let index = 1; index < rawAtoms.length; index++) {
    if (compareVisualAtoms(rawAtoms[index - 1], rawAtoms[index]) > 0) {
      alreadyCanonical = false;
      break;
    }
  }
  if (alreadyCanonical) return rawAtoms.slice(0, maxAtoms);
  return [...rawAtoms].sort(compareVisualAtoms).slice(0, maxAtoms);
}

function validateFiniteRange(
  name: string,
  value: number | undefined,
  fallback: number,
  min: number,
  max: number,
): number {
  if (value === undefined) return fallback;
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) {
    throw new RangeError(`AnalyzerOptions.${name} must be a finite number in [${min}, ${max}], got ${String(value)}`);
  }
  return value;
}

function normalizeOptions(userOptions: AnalyzerOptions = {}) {
  const alignTolerancePx = validateFiniteRange(
    'alignTolerancePx',
    userOptions.alignTolerancePx,
    DEFAULT_OPTIONS.alignTolerancePx,
    0,
    10,
  );
  const nearMissMinPx = validateFiniteRange(
    'nearMissMinPx',
    userOptions.nearMissMinPx,
    DEFAULT_OPTIONS.nearMissMinPx,
    0.5,
    30,
  );
  const xCaptureRadiusPx = validateFiniteRange(
    'xCaptureRadiusPx',
    userOptions.xCaptureRadiusPx,
    DEFAULT_OPTIONS.xCaptureRadiusPx,
    nearMissMinPx,
    60,
  );
  const crossRegionXCaptureRadiusPx = validateFiniteRange(
    'crossRegionXCaptureRadiusPx',
    userOptions.crossRegionXCaptureRadiusPx,
    Math.min(DEFAULT_OPTIONS.crossRegionXCaptureRadiusPx, xCaptureRadiusPx),
    nearMissMinPx,
    xCaptureRadiusPx,
  );
  const yCaptureRadiusPx = validateFiniteRange(
    'yCaptureRadiusPx',
    userOptions.yCaptureRadiusPx,
    DEFAULT_OPTIONS.yCaptureRadiusPx,
    nearMissMinPx,
    60,
  );
  const maxVerticalLinkGapPx = validateFiniteRange(
    'maxVerticalLinkGapPx',
    userOptions.maxVerticalLinkGapPx,
    DEFAULT_OPTIONS.maxVerticalLinkGapPx,
    20,
    4000,
  );
  const maxHeightCompareGapPx = validateFiniteRange(
    'maxHeightCompareGapPx',
    userOptions.maxHeightCompareGapPx,
    DEFAULT_OPTIONS.maxHeightCompareGapPx,
    10,
    2000,
  );
  const heightNearMissMinPx = validateFiniteRange(
    'heightNearMissMinPx',
    userOptions.heightNearMissMinPx,
    DEFAULT_OPTIONS.heightNearMissMinPx,
    0.5,
    30,
  );
  const heightNearMissMaxPx = validateFiniteRange(
    'heightNearMissMaxPx',
    userOptions.heightNearMissMaxPx,
    DEFAULT_OPTIONS.heightNearMissMaxPx,
    heightNearMissMinPx,
    60,
  );
  const maxAtoms = Math.floor(
    validateFiniteRange('maxAtoms', userOptions.maxAtoms, DEFAULT_OPTIONS.maxAtoms, 1, HARD_MAX_ATOMS),
  );
  if (userOptions.gridStepPx !== undefined) {
    validateFiniteRange('gridStepPx', userOptions.gridStepPx, 8, 2, 32);
  }
  if (userOptions.minTouchTargetPx !== undefined) {
    validateFiniteRange('minTouchTargetPx', userOptions.minTouchTargetPx, 44, 16, 96);
  }
  validateSafeAreaInsets('AnalyzerOptions.safeAreaInsets', userOptions.safeAreaInsets);

  const lang: ReportLang = normalizeReportLang(userOptions?.lang);

  return {
    alignTolerancePx,
    nearMissMinPx,
    xCaptureRadiusPx,
    crossRegionXCaptureRadiusPx,
    yCaptureRadiusPx,
    maxVerticalLinkGapPx,
    maxHeightCompareGapPx,
    heightNearMissMinPx,
    heightNearMissMaxPx,
    maxAtoms,
    lang,
  };
}

/**
 * Binary search: first index i where rails[i].coord >= target. O(log R).
 */
function lowerBoundRail(rails: readonly PixelRail[], target: number): number {
  let lo = 0;
  let hi = rails.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (rails[mid].coord < target) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  return lo;
}

/**
 * Deterministic complete-linkage sparse 1D coordinate rail builder.
 *
 * Every member in a rail is guaranteed to be within `maxSpan = alignTolerancePx * 2`
 * of every other member in the same rail (bounded diameter, preventing drift chains
 * like 0, 1.4, 2.8, 4.2 from smearing into a single mega-rail), with median coordinate
 * as a robust center.
 */
export function buildSparseRails(
  bindings: readonly EdgeBinding[],
  axis: Axis,
  edge: EdgeType,
  alignTolerancePx: number,
  idPrefix: string,
): PixelRail[] {
  if (bindings.length === 0) return [];
  const sorted = [...bindings].sort((a, b) => a.coord - b.coord || compareCanonicalStrings(a.atomId, b.atomId));
  const maxDiameter = alignTolerancePx * 2;
  const rails: PixelRail[] = [];

  let cluster: EdgeBinding[] = [sorted[0]];
  let clusterMin = sorted[0].coord;

  const flush = () => {
    const distinctAtoms = new Set(cluster.map((m) => m.atomId));
    const distinctRegions = new Set(cluster.map((m) => m.regionId));
    const midIdx = Math.floor(cluster.length / 2);
    const medianCoord =
      cluster.length % 2 === 1
        ? cluster[midIdx].coord
        : (cluster[midIdx - 1].coord + cluster[midIdx].coord) / 2;

    rails.push({
      id: `${idPrefix}-${rails.length + 1}`,
      axis,
      edge,
      coord: round2(medianCoord),
      minCoord: round2(clusterMin),
      maxCoord: round2(cluster[cluster.length - 1].coord),
      weight: distinctAtoms.size,
      distinctRegionCount: distinctRegions.size,
      members: cluster,
    });
  };

  for (let i = 1; i < sorted.length; i++) {
    const item = sorted[i];
    if (item.coord - clusterMin <= maxDiameter) {
      cluster.push(item);
    } else {
      flush();
      cluster = [item];
      clusterMin = item.coord;
    }
  }
  flush();

  return rails;
}

function areAncestorRelated(
  a: VisualAtom,
  b: VisualAtom,
  ancestorSets: Map<string, Set<string>>,
): boolean {
  if (a.id === b.id) return true;
  if (ancestorSets.size === 0) return false;
  return (
    (ancestorSets.get(a.id)?.has(b.id) ?? false) ||
    (ancestorSets.get(b.id)?.has(a.id) ?? false)
  );
}

function isPeerCompatible(
  a: VisualAtom,
  b: VisualAtom,
  requireSameSubKind: boolean,
  isXAxis = false,
): boolean {
  if (a.kind !== b.kind) return false;
  // W4-2: Isolate non-dialog fixed overlay banners / onboarding backdrops from base page rails.
  if ((a.fixedOverlayGroupId ?? '') !== (b.fixedOverlayGroupId ?? '')) return false;
  if (isXAxis) {
    // W3.1: Isolate real table body cells from non-cell toolbar/pagination controls on X-rails
    if (Boolean(a.inTableBodyCell) !== Boolean(b.inTableBodyCell)) return false;
    if (a.kind === 'control') {
      // Never pair borderless horizontal navigation links on vertical X-rails
      if (a.subKind === 'nav-link' || b.subKind === 'nav-link') {
        return false;
      }
      // Never pair variable-width/indented pills (e.g. tags inside multi-select) with fields
      if (
        (a.subKind === 'pill' && b.subKind === 'field') ||
        (a.subKind === 'field' && b.subKind === 'pill')
      ) {
        return false;
      }
      // Never pair square icon buttons with wide text controls
      const widthRatio =
        Math.max(a.rect.width, b.rect.width) /
        Math.max(1, Math.min(a.rect.width, b.rect.width));
      if (
        widthRatio >= 2.2 &&
        (a.controlTag === 'icon-button') !== (b.controlTag === 'icon-button')
      ) {
        return false;
      }
      // Never pair fixed-width left-aligned selector/picker buttons with compact centered action buttons
      const isWidePickerBtn = (x: VisualAtom) =>
        x.subKind === 'button' && x.isLeftAlignedContent === true && x.rect.width >= 120;
      const isCompactActionBtn = (x: VisualAtom) =>
        x.subKind === 'button' && x.isLeftAlignedContent !== true && x.rect.width <= 96;
      if (
        (isWidePickerBtn(a) && isCompactActionBtn(b)) ||
        (isCompactActionBtn(a) && isWidePickerBtn(b))
      ) {
        return false;
      }
    }
  }
  if (requireSameSubKind && a.kind === 'control') {
    return a.subKind === b.subKind;
  }
  return true;
}

function verticalGap(a: VisualAtom, b: VisualAtom): number {
  if (a.rect.bottom <= b.rect.top) return b.rect.top - a.rect.bottom;
  if (b.rect.bottom <= a.rect.top) return a.rect.top - b.rect.bottom;
  return 0;
}

function horizontalOverlap(a: VisualAtom, b: VisualAtom): number {
  return Math.min(a.rect.right, b.rect.right) - Math.max(a.rect.left, b.rect.left);
}

function verticalOverlap(a: VisualAtom, b: VisualAtom): number {
  return Math.min(a.rect.bottom, b.rect.bottom) - Math.max(a.rect.top, b.rect.top);
}

interface MemberScanStats {
  examined: number;
  truncatedQueries: number;
}

function recordFullScan(rail: PixelRail, stats: MemberScanStats): number {
  const limit = Math.min(rail.members.length, MAX_RAIL_MEMBERS_CHECKED);
  stats.examined += limit;
  if (rail.members.length > limit) stats.truncatedQueries++;
  return limit;
}

function hasAnyCompatiblePeer(
  atom: VisualAtom,
  rail: PixelRail,
  atomById: Map<string, VisualAtom>,
  ancestorSets: Map<string, Set<string>>,
  stats: MemberScanStats,
  requireSameSubKind: boolean,
  isXAxis = false,
  requireRightAlignedPeer = false,
): boolean {
  const limit = Math.min(rail.members.length, MAX_RAIL_MEMBERS_CHECKED);
  for (let i = 0; i < limit; i++) {
    const m = rail.members[i];
    if (m.atomId === atom.id) continue;
    const other = atomById.get(m.atomId);
    if (!other || areAncestorRelated(atom, other, ancestorSets)) continue;
    if (requireRightAlignedPeer && other.isRightAlignedText !== true) continue;
    if (isPeerCompatible(atom, other, requireSameSubKind, isXAxis)) {
      stats.examined += i + 1;
      return true;
    }
  }
  recordFullScan(rail, stats);
  return false;
}

/**
 * Counts how many non-ancestor-related, semantically compatible atoms live on `rail`.
 */
function countCompatibleMembers(
  atom: VisualAtom,
  rail: PixelRail,
  atomById: Map<string, VisualAtom>,
  ancestorSets: Map<string, Set<string>>,
  stats: MemberScanStats,
  requireSameSubKind: boolean,
  isXAxis = false,
): { count: number; distinctRegions: number } {
  const seenAtoms = new Set<string>();
  const seenRegions = new Set<string>();
  const limit = recordFullScan(rail, stats);
  for (let i = 0; i < limit; i++) {
    const m = rail.members[i];
    if (m.atomId === atom.id || seenAtoms.has(m.atomId)) continue;
    const other = atomById.get(m.atomId);
    if (!other || areAncestorRelated(atom, other, ancestorSets)) continue;
    if (!isPeerCompatible(atom, other, requireSameSubKind, isXAxis)) continue;
    seenAtoms.add(other.id);
    seenRegions.add(other.regionId);
  }
  return { count: seenAtoms.size, distinctRegions: seenRegions.size };
}

/**
 * Single source of truth for redline finding badge text shared by Web Canvas and Node offscreen PNG renderers.
 */
export function formatOverlayFindingBadge(f: LayoutFinding, unit: CoordUnit): string {
  const sign = f.deltaPx > 0 ? `+${f.deltaPx}` : `${f.deltaPx}`;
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
  analysis: RailGridAnalysis,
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

const MAX_LOW_CONTRAST_SCORE_PENALTY = 18;

/**
 * Computes transparent score penalty from finalized findings.
 * Non-contrast penalties (error: 6, warn: 2.5) halve with each repeat in
 * the same rule, severity, region, overlay, subject kind and peer group.
 * Ungrouped findings keep full weight. Contrast uses separate severity
 * and ratio buckets with a cap on the total contrast penalty.
 */
function computeFindingPenalty(findings: readonly LayoutFinding[]): number {
  let penalty = 0;
  let lowContrastPenalty = 0;
  const repetitions = new Map<string, number>();
  const contrastClusterTail = new Map<string, number>();

  for (const f of findings) {
    const baseWeight = f.severity === 'error' ? 6 : 2.5;
    if (f.rule !== 'low-contrast-text') {
      const group = f.subject.controlGroupId ?? f.subject.directParentId;
      if (!group) {
        penalty += baseWeight;
        continue;
      }
      const key = JSON.stringify([f.rule, f.severity, f.subject.regionId, f.subject.fixedOverlayGroupId, f.subject.kind, group]);
      const count = repetitions.get(key) ?? 0;
      repetitions.set(key, count + 1);
      penalty += baseWeight * 0.5 ** count;
      continue;
    }
    const ratioBucket =
      f.opticalMetrics?.contrastRatio !== undefined
        ? Math.round(f.opticalMetrics.contrastRatio * 4)
        : -1;
    const clusterKey = `${f.severity}|${ratioBucket}`;
    const prevTail = contrastClusterTail.get(clusterKey);
    if (prevTail === undefined) {
      lowContrastPenalty += baseWeight;
      contrastClusterTail.set(clusterKey, 0);
    } else if (prevTail < 2) {
      const add = Math.min(0.5, 2 - prevTail);
      lowContrastPenalty += add;
      contrastClusterTail.set(clusterKey, prevTail + add);
    }
  }

  return penalty + Math.min(MAX_LOW_CONTRAST_SCORE_PENALTY, lowContrastPenalty);
}

/**
 * Single source of truth for transparent 0..100 `gridScore` computation across initial rail
 * analysis and post-merge stages. Zero-atom frames return 0 (unscorable/empty).
 */
export function computeGridScore(
  metrics: Pick<GridMetrics, 'totalAtoms' | 'railCoverageRatio' | 'offRailRatio'>,
  findings: readonly LayoutFinding[],
): number {
  if (metrics.totalAtoms === 0) return 0;
  const cohesionPenalty =
    metrics.totalAtoms >= 6 && metrics.railCoverageRatio < 0.35
      ? (0.35 - metrics.railCoverageRatio) * 30
      : 0;
  const baseAlignmentScore = 100 - metrics.offRailRatio * 40 - cohesionPenalty;
  const findingPenalty = computeFindingPenalty(findings);
  return round2(Math.max(0, Math.min(100, baseAlignmentScore - findingPenalty)));
}

/**
 * Pure helper to merge additional plugin findings (such as pixel-level optical pill findings)
 * into a RailGridAnalysis with sequential IDs and recalculated transparent metrics.
 */
export function mergeAdditionalFindings(
  analysis: RailGridAnalysis,
  extraFindings: readonly LayoutFinding[],
): RailGridAnalysis {
  if (extraFindings.length === 0) return analysis;

  const mergedCandidates = [...analysis.findings, ...extraFindings];
  const allFindings = finalizeFindings(mergedCandidates, 'F', MAX_FINDINGS);
  const findingsTruncated = mergedCandidates.length > MAX_FINDINGS;

  const m = analysis.metrics;
  const crossRegionFindingCount = allFindings.filter((f) => f.crossRegion).length;
  const gridScore = computeGridScore(m, allFindings);

  return {
    ...analysis,
    findings: allFindings,
    metrics: {
      ...m,
      findingCount: allFindings.length,
      crossRegionFindingCount,
      gridScore,
    },
    perf: {
      ...analysis.perf,
      ...(findingsTruncated
        ? {
            truncation: {
              ...analysis.perf.truncation,
              findings: {
                limit: MAX_FINDINGS,
                attempted: mergedCandidates.length,
                retained: allFindings.length,
              },
            },
          }
        : {}),
    },
  };
}

export interface RailGridInternalContext {
  readonly prevalidated?: boolean;
  readonly canonicalAtoms?: readonly VisualAtom[];
  readonly rawAtomCount?: number;
}

/**
 * Pure O(N log N) Bounded-Work Global Pixel-Rail Geometric Layout Engine.
 */
export function analyzeRailGrid(
  rawAtoms: readonly VisualAtom[],
  viewport: { readonly width: number; readonly height: number },
  userOptions: AnalyzerOptions = {},
  internalContext?: RailGridInternalContext,
): RailGridAnalysis {
  validateViewportDimensions(viewport);
  const startTime = performance.now();
  const opts = normalizeOptions(userOptions);
  if (!Array.isArray(rawAtoms)) {
    throw new TypeError('atoms must be an array of VisualAtom');
  }
  if (!internalContext?.prevalidated) {
    for (let i = 0; i < rawAtoms.length; i++) {
      validateAtomBoundsEvidence(rawAtoms[i]);
    }
  }
  const atoms = internalContext?.canonicalAtoms
    ? internalContext.canonicalAtoms
    : retainCanonicalAtoms(rawAtoms, opts.maxAtoms);
  const rawAtomCount = internalContext?.rawAtomCount ?? rawAtoms.length;
  const railMembers = { limit: MAX_RAIL_MEMBERS_CHECKED, examined: 0, truncatedQueries: 0 };
  const activeWindowStats = { limit: MAX_ACTIVE_WINDOW_COMPARE, examined: 0, truncatedQueries: 0 };
  let findingAttempts = 0;
  let findingsTruncated = false;
  const atomTruncated = rawAtomCount > opts.maxAtoms;

  const atomById = new Map<string, VisualAtom>();
  const ancestorSets = new Map<string, Set<string>>();
  for (const atom of atoms) atomById.set(atom.id, atom);
  for (const atom of atomById.values()) {
    if (atom.ancestorAtomIds.length) ancestorSets.set(atom.id, new Set(atom.ancestorAtomIds));
  }

  // -------------------------------------------------------------------------
  // 1. Build sparse global X-Rails (left & right) and Y-Rails (top, bottom, midY)
  // -------------------------------------------------------------------------
  const makeBindings = (edge: EdgeType): EdgeBinding[] =>
    atoms.map((a) => ({
      atomId: a.id,
      atomLabel: a.label,
      atomKind: a.kind,
      atomSubKind: a.subKind,
      edge,
      coord: a.rect[edge],
      regionId: a.regionId,
    }));

  const leftRails = buildSparseRails(makeBindings('left'), 'x', 'left', opts.alignTolerancePx, 'XL');
  const rightRails = buildSparseRails(makeBindings('right'), 'x', 'right', opts.alignTolerancePx, 'XR');
  const topRails = buildSparseRails(makeBindings('top'), 'y', 'top', opts.alignTolerancePx, 'YT');
  const bottomRails = buildSparseRails(makeBindings('bottom'), 'y', 'bottom', opts.alignTolerancePx, 'YB');
  const midYRails = buildSparseRails(makeBindings('midY'), 'y', 'midY', opts.alignTolerancePx, 'YM');

  // Index each edge separately so every lookup can reuse the original atom ID.
  const indexRails = (rails: readonly PixelRail[]) => {
    const byId = new Map<string, PixelRail>();
    for (const rail of rails) {
      for (const member of rail.members) byId.set(member.atomId, rail);
    }
    return byId;
  };
  const railByAtomEdge = {
    left: indexRails(leftRails),
    right: indexRails(rightRails),
    top: indexRails(topRails),
    bottom: indexRails(bottomRails),
    midY: indexRails(midYRails),
  };

  const findings: LayoutFinding[] = [];
  const seenFindingKeys = new Set<string>();

  const addFinding = (
    rule: FindingRule,
    axis: Axis | 'size',
    severity: 'error' | 'warn',
    subject: VisualAtom,
    anchor: VisualAtom,
    deltaPx: number,
    message: string,
    rail?: PixelRail,
  ) => {
    findingAttempts++;
    if (findings.length >= MAX_FINDINGS) {
      findingsTruncated = true;
      return;
    }
    const pairKey = subject.id < anchor.id ? `${subject.id}|${anchor.id}` : `${anchor.id}|${subject.id}`;
    const dedupeKey = `${rule}:${pairKey}`;
    if (seenFindingKeys.has(dedupeKey)) return;
    seenFindingKeys.add(dedupeKey);
    findings.push({
      id: `F-${findings.length + 1}`,
      rule,
      axis,
      severity,
      subject,
      anchor,
      railId: rail?.id,
      railCoord: rail?.coord,
      deltaPx: round2(deltaPx),
      crossRegion: subject.regionId !== anchor.regionId,
      message,
    });
  };

  // -------------------------------------------------------------------------
  // 2. X-Rail Three-State Evaluation (`aligned` | `off_rail` | `new_rail`)
  //    Binary search + bounded member scan + strict cross-region subKind & padding guard
  // -------------------------------------------------------------------------
  const edgeDecisionMap = {
    left: new Map<string, EdgeEvaluation>(),
    right: new Map<string, EdgeEvaluation>(),
  };

  const evaluateXEdge = (atom: VisualAtom, edge: 'left' | 'right', rails: readonly PixelRail[]) => {
    const ownRail = railByAtomEdge[edge].get(atom.id)!;
    const coord = atom.rect[edge];

    // Borderless horizontal navigation links participate in same-row Y-alignment, viewport clip,
    // and pixel contrast checks, but skip X-rail drift evaluation.
    if (atom.subKind === 'nav-link') {
      edgeDecisionMap[edge].set(atom.id, {
        edge,
        coord: round2(coord),
        status: 'new_rail',
        railId: ownRail.id,
        deltaPx: 0,
      });
      return;
    }

    // Unified peer eligibility: non-ancestor-related compatible peer on own rail (O(1) fast exit)
    if (hasAnyCompatiblePeer(atom, ownRail, atomById, ancestorSets, railMembers, false, true)) {
      edgeDecisionMap[edge].set(atom.id, {
        edge,
        coord: round2(coord),
        status: 'aligned',
        railId: ownRail.id,
        deltaPx: round2(coord - ownRail.coord),
      });
      return;
    }

    const lo = lowerBoundRail(rails, coord - opts.xCaptureRadiusPx);
    let bestAnchor: {
      rail: PixelRail;
      anchorAtom: VisualAtom;
      dist: number;
      signedDelta: number;
      compatibleWeight: number;
      distinctRegions: number;
      sameRegion: boolean;
    } | null = null;

    for (let i = lo; i < rails.length; i++) {
      const candidateRail = rails[i];
      if (candidateRail.coord > coord + opts.xCaptureRadiusPx) break;
      if (candidateRail.id === ownRail.id) continue;

      const dist = Math.abs(coord - candidateRail.coord);
      if (dist < opts.nearMissMinPx || dist > opts.xCaptureRadiusPx) continue;

      let compatSame: { count: number; distinctRegions: number } | undefined;
      let compatCross: { count: number; distinctRegions: number } | undefined;

      const memberLimit = recordFullScan(candidateRail, railMembers);
      for (let mIdx = 0; mIdx < memberLimit; mIdx++) {
        const member = candidateRail.members[mIdx];
        const other = atomById.get(member.atomId);
        if (!other || areAncestorRelated(atom, other, ancestorSets)) continue;

        const sameRegion = atom.regionId === other.regionId;
        // Cross-region matching MUST strictly match subKind for controls (never match input vs button across cards!)
        if (!isPeerCompatible(atom, other, !sameRegion, true)) continue;

        // Cross-region uses tighter capture radius (default 8px) so standard 12px/16px nested box padding isn't misflagged
        if (!sameRegion && dist > opts.crossRegionXCaptureRadiusPx) continue;

        // Count compatible peers on candidateRail once per (candidateRail, sameRegion) instead of O(M^2) per member
        const candCompat = sameRegion
          ? (compatSame ??= countCompatibleMembers(atom, candidateRail, atomById, ancestorSets, railMembers, false, true))
          : (compatCross ??= countCompatibleMembers(atom, candidateRail, atomById, ancestorSets, railMembers, true, true));
        if (candCompat.count === 0) continue;

        // Cross-region requires a multi-region consensus anchor rail (>= 2 compatible members across >= 2 regions)
        // for controls/headings, preventing random 1-vs-1 global coordinate coincidences.
        if (!sameRegion && atom.kind !== 'card' && (candCompat.count < 2 || candCompat.distinctRegions < 2)) {
          continue;
        }

        // Deterministic tie-break when both are singletons in the same region
        if (sameRegion && candCompat.count === 1) {
          if (other.rect.top > atom.rect.top) continue;
          if (other.rect.top === atom.rect.top && other.id > atom.id) continue;
        }

        // Must be vertically stacked (not side-by-side on the same visual row)
        if (verticalOverlap(atom, other) > 4) continue;
        const gapY = verticalGap(atom, other);
        if (gapY > (sameRegion ? opts.maxVerticalLinkGapPx : Math.min(320, opts.maxVerticalLinkGapPx))) {
          continue;
        }
        // W3.1: Same-region cross-subKind controls (e.g. field vs button) only link when tightly stacked (<= 64px)
        if (sameRegion && atom.kind === 'control' && atom.subKind !== other.subKind && gapY > 64) {
          continue;
        }

        const minW = Math.min(atom.rect.width, other.rect.width);
        const hOverlap = horizontalOverlap(atom, other);
        if (atom.kind === 'control') {
          if (sameRegion) {
            if (hOverlap < minW * 0.6) continue;
            if (edge === 'right' && Math.abs(atom.rect.width - other.rect.width) > opts.xCaptureRadiusPx) {
              continue;
            }
          } else {
            if (hOverlap < minW * 0.5) continue;
          }
        } else if (hOverlap < minW * 0.5) {
          continue;
        }

        const isBetter =
          !bestAnchor ||
          (sameRegion && !bestAnchor.sameRegion) ||
          (sameRegion === bestAnchor.sameRegion &&
            (candCompat.count > bestAnchor.compatibleWeight ||
              (candCompat.count === bestAnchor.compatibleWeight && dist < bestAnchor.dist)));

        if (isBetter) {
          bestAnchor = {
            rail: candidateRail,
            anchorAtom: other,
            dist,
            signedDelta: coord - candidateRail.coord,
            compatibleWeight: candCompat.count,
            distinctRegions: candCompat.distinctRegions,
            sameRegion,
          };
        }
      }
    }

    if (bestAnchor) {
      // Variable-text-width status pills/badges (e.g. "Active" vs "Invited", centered "Healthy" vs "Deploying",
      // or right-aligned numeric/percentage columns like "97.10%" vs "100.00%"):
      //  - Left-aligned pills (`left` aligned) exempt right edge drift.
      //  - Center-aligned pills (`midX` aligned) exempt both left and right edge drift.
      //  - Right-aligned pills/labels/controls/columns (`right` aligned) exempt left edge drift.
      const isLeftAlignedPillRight =
        edge === 'right' &&
        atom.subKind === 'pill' &&
        atom.isRightAlignedText !== true &&
        edgeDecisionMap.left.get(atom.id)?.status === 'aligned';
      const isCenterAlignedPillPair =
        atom.subKind === 'pill' &&
        bestAnchor.anchorAtom.subKind === 'pill' &&
        atom.isRightAlignedText !== true &&
        bestAnchor.anchorAtom.isRightAlignedText !== true &&
        Math.abs(atom.rect.midX - bestAnchor.anchorAtom.rect.midX) <= opts.alignTolerancePx;
      const ownRightRail = railByAtomEdge.right.get(atom.id);
      const hasExplicitRightAlignedPeer =
        edge === 'left' &&
        atom.isRightAlignedText === true &&
        ((bestAnchor.anchorAtom.isRightAlignedText === true &&
          Math.abs(atom.rect.right - bestAnchor.anchorAtom.rect.right) <= opts.alignTolerancePx) ||
          (ownRightRail !== undefined &&
            hasAnyCompatiblePeer(atom, ownRightRail, atomById, ancestorSets, railMembers, false, true, true)));
      // Right-aligned labels, numeric/financial columns, or explicitly right-aligned variable-width controls
      // align on their right edge (exempt left edge drift ONLY with explicit right-alignment semantics
      // on both the atom and its aligned right-rail peer, while still enforcing right edge alignment).
      const isRightAlignedColumnLeft =
        edge === 'left' && atom.subKind !== 'field' && hasExplicitRightAlignedPeer;
      const isBorderlessHeadingRight =
        edge === 'right' &&
        atom.kind === 'heading' &&
        atom.hasDistinctSurface !== true &&
        atom.isRightAlignedText !== true;
      const isLeftAlignedLabelRight =
        edge === 'right' &&
        atom.subKind === 'label' &&
        atom.isRightAlignedText !== true &&
        (Math.abs(atom.rect.left - bestAnchor.anchorAtom.rect.left) <= opts.alignTolerancePx ||
          edgeDecisionMap.left.get(atom.id)?.status === 'aligned');
      const atomFlow = flowRunByAtomId.get(atom.id);
      const anchorFlow = flowRunByAtomId.get(bestAnchor.anchorAtom.id);
      let sharedContainerWidth = viewport.width;
      if (atom.ancestorAtomIds.length > 0 && bestAnchor.anchorAtom.ancestorAtomIds.length > 0) {
        const anchorAncs = ancestorSets.get(bestAnchor.anchorAtom.id);
        for (const aid of atom.ancestorAtomIds) {
          if (anchorAncs?.has(aid)) {
            const anc = atomById.get(aid);
            if (anc && anc.kind === 'card' && anc.rect.width < sharedContainerWidth) {
              sharedContainerWidth = anc.rect.width;
            }
          }
        }
      }
      const isLeftAlignedStackedAutoWidthButtonRight =
        edge === 'right' &&
        atom.subKind === 'button' &&
        bestAnchor.anchorAtom.subKind === 'button' &&
        atom.isRightAlignedText !== true &&
        bestAnchor.anchorAtom.isRightAlignedText !== true &&
        Math.max(atom.rect.width, bestAnchor.anchorAtom.rect.width) < sharedContainerWidth * 0.85 &&
        (Math.abs(atom.rect.left - bestAnchor.anchorAtom.rect.left) <= opts.alignTolerancePx ||
          edgeDecisionMap.left.get(atom.id)?.status === 'aligned') &&
        (atom.text === undefined ||
          bestAnchor.anchorAtom.text === undefined ||
          atom.text !== bestAnchor.anchorAtom.text);
      const isLeftAlignedFlowButtonRight =
        edge === 'right' &&
        atomFlow !== undefined &&
        atom.isRightAlignedText !== true &&
        Math.abs(atom.rect.width - bestAnchor.anchorAtom.rect.width) >= 4 &&
        (Math.abs(atom.rect.left - bestAnchor.anchorAtom.rect.left) <= opts.alignTolerancePx ||
          edgeDecisionMap.left.get(atom.id)?.status === 'aligned');
      // W4-1: RTL mirror semantics — under `dir="rtl"`, vertically stacked variable-width pills,
      // auto-width buttons, labels, and surfaceless headings anchor on their right edge, so exempt
      // `x-rail-left-drift` when their right edges are strictly co-rail and width is non-full-width.
      const isRtlRightAnchoredCoRail =
        edge === 'left' &&
        atom.isRtl === true &&
        bestAnchor.anchorAtom.isRtl === true &&
        (Math.abs(atom.rect.right - bestAnchor.anchorAtom.rect.right) <= opts.alignTolerancePx ||
          (ownRightRail !== undefined &&
            hasAnyCompatiblePeer(atom, ownRightRail, atomById, ancestorSets, railMembers, false, true)));
      const isRtlRightAnchoredVariableLeft =
        isRtlRightAnchoredCoRail &&
        ((atom.subKind === 'pill' &&
          Math.max(atom.rect.width, bestAnchor.anchorAtom.rect.width) < sharedContainerWidth * 0.85) ||
          (atom.subKind === 'button' &&
            bestAnchor.anchorAtom.subKind === 'button' &&
            Math.max(atom.rect.width, bestAnchor.anchorAtom.rect.width) < sharedContainerWidth * 0.85 &&
            (atom.text === undefined ||
              bestAnchor.anchorAtom.text === undefined ||
              atom.text !== bestAnchor.anchorAtom.text)) ||
          atom.subKind === 'label' ||
          (atom.kind === 'heading' && atom.hasDistinctSurface !== true));
      const hasVariablePrecedingFlowText = (() => {
        if (atom.precedingFlowTextSpanPx === undefined) return false;
        const leftDelta = atom.rect.left - bestAnchor.anchorAtom.rect.left;
        if (bestAnchor.anchorAtom.precedingFlowTextSpanPx === undefined) {
          // Adding preceding inline text shifts a flow button to the right; ignore opposite-direction shifts.
          return leftDelta > opts.alignTolerancePx;
        }
        const spanDelta = atom.precedingFlowTextSpanPx - bestAnchor.anchorAtom.precedingFlowTextSpanPx;
        if (Math.abs(spanDelta) <= opts.alignTolerancePx) return false;
        // Exempt only when the button's horizontal shift moves in the same direction and matches
        // the preceding inline text width change within tolerance (not e.g. text -6px, button +6px).
        return (
          Math.sign(leftDelta) === Math.sign(spanDelta) &&
          Math.abs(leftDelta - spanDelta) <= opts.alignTolerancePx
        );
      })();
      const isChainedFlowButton =
        hasVariablePrecedingFlowText ||
        (atomFlow !== undefined &&
          atomFlow.runIndex >= 1 &&
          atomFlow.prevAtom !== undefined &&
          atomFlow.isEvenGap &&
          (atomFlow.hasVariableWidths ||
            atom.wrapAxis === 'vertical' ||
            bestAnchor.anchorAtom.wrapAxis === 'vertical' ||
            !anchorFlow?.prevAtom ||
            Math.abs(atomFlow.prevAtom.rect.right - anchorFlow.prevAtom.rect.right) >
              opts.alignTolerancePx));
      if (
        isLeftAlignedPillRight ||
        isCenterAlignedPillPair ||
        isRightAlignedColumnLeft ||
        isBorderlessHeadingRight ||
        isLeftAlignedLabelRight ||
        isLeftAlignedStackedAutoWidthButtonRight ||
        isLeftAlignedFlowButtonRight ||
        isRtlRightAnchoredVariableLeft ||
        isChainedFlowButton
      ) {
        edgeDecisionMap[edge].set(atom.id, {
          edge,
          coord: round2(coord),
          status: 'new_rail',
          railId: ownRail.id,
          deltaPx: 0,
          anchorAtomIds: [],
        });
        return;
      }
      const signedDelta = round2(bestAnchor.signedDelta);
      edgeDecisionMap[edge].set(atom.id, {
        edge,
        coord: round2(coord),
        status: 'off_rail',
        railId: ownRail.id,
        targetRailId: bestAnchor.rail.id,
        targetCoord: bestAnchor.rail.coord,
        deltaPx: signedDelta,
        anchorAtomIds: [bestAnchor.anchorAtom.id],
      });

      const rule: FindingRule = edge === 'left' ? 'x-rail-left-drift' : 'x-rail-right-drift';
      const dirZh = signedDelta > 0 ? `+${signedDelta}px (偏右)` : `${signedDelta}px (偏左)`;
      const dirEn = signedDelta > 0 ? `+${signedDelta}px right` : `${signedDelta}px left`;
      const severity: 'error' | 'warn' =
        bestAnchor.sameRegion || (bestAnchor.compatibleWeight >= 2 && bestAnchor.distinctRegions >= 2)
          ? 'error'
          : 'warn';

      addFinding(
        rule,
        'x',
        severity,
        atom,
        bestAnchor.anchorAtom,
        signedDelta,
        pickLang(
          opts.lang,
          `${atom.label} 的${edge === 'left' ? '左' : '右'}边缘 (${round2(coord)}px) 偏离导轨 ${bestAnchor.rail.id} (${bestAnchor.rail.coord}px，参考元素: ${bestAnchor.anchorAtom.label}) ${dirZh}`,
          `${atom.label} ${edge} edge (${round2(coord)}px) drifts ${dirEn} off rail ${bestAnchor.rail.id} (${bestAnchor.rail.coord}px, ref: ${bestAnchor.anchorAtom.label})`,
        ),
        bestAnchor.rail,
      );
    } else {
      edgeDecisionMap[edge].set(atom.id, {
        edge,
        coord: round2(coord),
        status: 'new_rail',
        railId: ownRail.id,
        deltaPx: 0,
      });
    }
  };

  // Precompute horizontal sequential flow runs of variable-width buttons/pills per region
  // (non-table-cell, tightly chained on the same visual row with gap in [0, 28px]).
  // Row-start items (runIndex === 0) remain strictly governed by left X-rails, while non-first
  // chained items whose horizontal positions accumulate variable upstream widths are not forced
  // onto cross-row vertical column rails.
  interface FlowRunInfo {
    readonly runIndex: number;
    readonly runLength: number;
    readonly prevAtom?: VisualAtom;
    readonly hasVariableWidths: boolean;
    readonly isEvenGap: boolean;
  }
  const flowRunByAtomId = new Map<string, FlowRunInfo>();
  {
    const flowByRegion = new Map<string, VisualAtom[]>();
    for (const atom of atoms) {
      if (
        atom.kind === 'control' &&
        (atom.subKind === 'button' || atom.subKind === 'pill' || atom.subKind === 'field') &&
        !atom.inTableBodyCell &&
        !atom.tableCellId
      ) {
        const list = flowByRegion.get(atom.regionId) ?? [];
        list.push(atom);
        flowByRegion.set(atom.regionId, list);
      }
    }
    for (const [, regionControls] of flowByRegion) {
      if (regionControls.length < 2) continue;
      const byTop = [...regionControls].sort((a, b) => a.rect.top - b.rect.top || a.rect.left - b.rect.left);
      const rows: VisualAtom[][] = [];
      for (const atom of byTop) {
        let placed = false;
        for (let ri = rows.length - 1; ri >= 0; ri--) {
          const row = rows[ri];
          const ref = row[0];
          const minH = Math.min(ref.rect.height, atom.rect.height);
          if (minH > 0 && verticalOverlap(ref, atom) >= minH * 0.45) {
            row.push(atom);
            placed = true;
            break;
          }
          if (atom.rect.top - ref.rect.bottom > 40) break;
        }
        if (!placed) rows.push([atom]);
      }

      // Compute region-wide width spread across multi-item horizontal rows (for 2-item rows whose
      // cross-row variation comes from row-to-row first-button width differences, e.g. Default vs Plain).
      let regionMinW = Number.POSITIVE_INFINITY;
      let regionMaxW = Number.NEGATIVE_INFINITY;
      let multiItemRowCount = 0;
      for (const row of rows) {
        if (row.length < 2) continue;
        multiItemRowCount++;
        for (const item of row) {
          if (item.rect.width < regionMinW) regionMinW = item.rect.width;
          if (item.rect.width > regionMaxW) regionMaxW = item.rect.width;
        }
      }
      const regionHasVariableFlowWidths =
        multiItemRowCount >= 2 && regionMaxW - regionMinW >= 4;

      for (const row of rows) {
        if (row.length < 2) continue;
        row.sort((a, b) => a.rect.left - b.rect.left);
        const runs: VisualAtom[][] = [];
        let curRun: VisualAtom[] = [row[0]];
        for (let i = 1; i < row.length; i++) {
          const prev = curRun[curRun.length - 1];
          const cur = row[i];
          const gap = cur.rect.left - prev.rect.right;
          if (!areAncestorRelated(prev, cur, ancestorSets) && gap >= -0.5 && gap <= 28) {
            curRun.push(cur);
          } else {
            if (curRun.length >= 2) runs.push(curRun);
            curRun = [cur];
          }
        }
        if (curRun.length >= 2) runs.push(curRun);

        for (const run of runs) {
          let minW = Number.POSITIVE_INFINITY;
          let maxW = Number.NEGATIVE_INFINITY;
          const gaps: number[] = [];
          for (let i = 0; i < run.length; i++) {
            const w = run[i].rect.width;
            if (w < minW) minW = w;
            if (w > maxW) maxW = w;
            if (i > 0) gaps.push(Math.max(0, run[i].rect.left - run[i - 1].rect.right));
          }
          const runHasVariableWidths = maxW - minW >= 4 || regionHasVariableFlowWidths;
          const sortedGaps = [...gaps].sort((a, b) => a - b);
          const medGap =
            sortedGaps.length > 0
              ? sortedGaps[Math.floor(sortedGaps.length / 2)]
              : 0;
          for (let i = 0; i < run.length; i++) {
            const prevAtom = i > 0 ? run[i - 1] : undefined;
            const gapFromPrev = i > 0 ? gaps[i - 1] : 0;
            const isEvenGap = run.length < 3 || Math.abs(gapFromPrev - medGap) <= 2.5;
            flowRunByAtomId.set(run[i].id, {
              runIndex: i,
              runLength: run.length,
              prevAtom,
              hasVariableWidths: runHasVariableWidths,
              isEvenGap,
            });
          }
        }
      }
    }
  }

  for (const atom of atoms) {
    evaluateXEdge(atom, 'left', leftRails);
    evaluateXEdge(atom, 'right', rightRails);
  }

  // -------------------------------------------------------------------------
  // 3. Sharded Region+Kind Sweep-Line (prevents O(N^2) blowup on dense overlapping nodes)
  //    Tracks `bottom` and `midY` off-rail findings SEPARATELY per edge!
  // -------------------------------------------------------------------------
  const shards = new Map<string, VisualAtom[]>();
  for (const atom of atoms) {
    if (atom.kind !== 'control' && atom.kind !== 'card') continue;
    if (atom.subKind === 'label') continue;
    const shardKey = `${atom.regionId}|${atom.kind}|${atom.inCardHeader ? 'h' : 'b'}|${atom.fixedOverlayGroupId ?? ''}`;
    const list = shards.get(shardKey) ?? [];
    list.push(atom);
    shards.set(shardKey, list);
  }

  const bottomOffRailByAtom = new Map<string, { anchor: VisualAtom; rail: PixelRail; deltaPx: number }>();
  const midYOffRailByAtom = new Map<string, { anchor: VisualAtom; rail: PixelRail; deltaPx: number }>();

  const nearestCardId = (a: VisualAtom): string | undefined => {
    let bestId: string | undefined;
    let bestArea = Number.POSITIVE_INFINITY;
    for (const aid of a.ancestorAtomIds) {
      const anc = atomById.get(aid);
      if (anc && anc.kind === 'card') {
        const area = anc.rect.width * anc.rect.height;
        if (area < bestArea) {
          bestArea = area;
          bestId = aid;
        }
      }
    }
    return bestId;
  };

  const isIndependentMultiColumnPair = (a: VisualAtom, b: VisualAtom, gapX: number): boolean => {
    if (
      a.columnGroupId !== undefined &&
      b.columnGroupId !== undefined &&
      a.columnGroupId !== b.columnGroupId
    ) {
      return true;
    }
    if (a.formId !== undefined && b.formId !== undefined && a.formId !== b.formId && gapX >= 24) {
      return true;
    }
    const cardA = nearestCardId(a);
    const cardB = nearestCardId(b);
    if (cardA !== cardB) return true;
    return false;
  };

  const isDistinctHeaderNavTier = (a: VisualAtom, b: VisualAtom): boolean => {
    const bothNavOrHeader =
      (a.subKind === 'nav-link' && b.subKind === 'nav-link') ||
      ((a.inPageHeader === true || a.inNavContainer === true) &&
        (b.inPageHeader === true || b.inNavContainer === true) &&
        a.subKind === b.subKind);
    if (!bothNavOrHeader) return false;
    const diffGroup =
      (a.controlGroupId !== undefined &&
        b.controlGroupId !== undefined &&
        a.controlGroupId !== b.controlGroupId) ||
      (a.navGroupId !== undefined && b.navGroupId !== undefined && a.navGroupId !== b.navGroupId);
    if (!diffGroup) return false;
    if (
      a.fontSizePx !== undefined &&
      b.fontSizePx !== undefined &&
      a.fontSizePx > 0 &&
      b.fontSizePx > 0
    ) {
      const ratio = Math.max(a.fontSizePx, b.fontSizePx) / Math.min(a.fontSizePx, b.fontSizePx);
      if (ratio >= 1.08 || Math.abs(a.fontSizePx - b.fontSizePx) >= 1) {
        return true;
      }
    }
    return false;
  };

  interface YRowConflict {
    readonly left: VisualAtom;
    readonly right: VisualAtom;
    readonly bottomDiff: number;
    readonly midDiff: number;
    readonly gapX: number;
  }
  interface HeightConflict {
    readonly left: VisualAtom;
    readonly right: VisualAtom;
    readonly heightDiff: number;
    readonly gapX: number;
  }

  const MAX_ROW_CONFLICTS_PER_SHARD = MAX_FINDINGS * 4;

  const resolveRowConflicts = <T extends { readonly left: VisualAtom; readonly right: VisualAtom; readonly gapX: number }>(
    conflicts: readonly T[],
    sameCluster: (a: VisualAtom, b: VisualAtom) => boolean,
    preferRightWeight: boolean,
    emitPair: (subject: VisualAtom, anchor: VisualAtom, conflict: T) => void,
  ) => {
    if (conflicts.length === 0) return;
    const adj = new Map<string, Array<{ peer: VisualAtom; conflict: T }>>();
    const nodes = new Map<string, VisualAtom>();
    for (const c of conflicts) {
      nodes.set(c.left.id, c.left);
      nodes.set(c.right.id, c.right);
      let listL = adj.get(c.left.id);
      if (!listL) {
        listL = [];
        adj.set(c.left.id, listL);
      }
      listL.push({ peer: c.right, conflict: c });
      let listR = adj.get(c.right.id);
      if (!listR) {
        listR = [];
        adj.set(c.right.id, listR);
      }
      listR.push({ peer: c.left, conflict: c });
    }

    const visited = new Set<string>();
    const orderedIds = Array.from(nodes.keys()).sort((a, b) => {
      const na = nodes.get(a)!;
      const nb = nodes.get(b)!;
      return na.rect.top - nb.rect.top || na.rect.left - nb.rect.left || compareCanonicalStrings(a, b);
    });

    for (const startId of orderedIds) {
      if (visited.has(startId)) continue;
      const comp: VisualAtom[] = [];
      const queue = [startId];
      visited.add(startId);
      for (let qi = 0; qi < queue.length; qi++) {
        const id = queue[qi];
        comp.push(nodes.get(id)!);
        for (const edge of adj.get(id) ?? []) {
          if (!visited.has(edge.peer.id)) {
            visited.add(edge.peer.id);
            queue.push(edge.peer.id);
          }
        }
      }

      if (comp.length === 2) {
        const edge = adj.get(comp[0].id)?.[0];
        if (!edge) continue;
        const c = edge.conflict;
        if (preferRightWeight) {
          const leftW = railByAtomEdge.bottom.get(c.left.id)?.weight ?? 1;
          const rightW = railByAtomEdge.bottom.get(c.right.id)?.weight ?? 1;
          const [anchor, subject] = rightW > leftW ? [c.right, c.left] : [c.left, c.right];
          emitPair(subject, anchor, c);
        } else {
          emitPair(c.right, c.left, c);
        }
        continue;
      }

      // Partition connected component into internally consistent agreement clusters
      const compSorted = [...comp].sort(
        (a, b) => a.rect.left - b.rect.left || a.rect.top - b.rect.top || compareCanonicalStrings(a.id, b.id),
      );
      const clusters: VisualAtom[][] = [];
      const clusterIndexById = new Map<string, number>();
      for (const atom of compSorted) {
        let placedIdx = -1;
        for (let ci = 0; ci < clusters.length; ci++) {
          const cluster = clusters[ci];
          const conflictsWithCluster = (adj.get(atom.id) ?? []).some(
            (e) => clusterIndexById.get(e.peer.id) === ci,
          );
          if (!conflictsWithCluster && sameCluster(cluster[0], atom)) {
            cluster.push(atom);
            placedIdx = ci;
            break;
          }
        }
        if (placedIdx === -1) {
          placedIdx = clusters.length;
          clusters.push([atom]);
        }
        clusterIndexById.set(atom.id, placedIdx);
      }

      const clusterMeta = clusters.map((members, idx) => {
        let maxRailW = 0;
        let minLeft = Number.POSITIVE_INFINITY;
        for (const m of members) {
          const w = railByAtomEdge.bottom.get(m.id)?.weight ?? 1;
          if (w > maxRailW) maxRailW = w;
          if (m.rect.left < minLeft) minLeft = m.rect.left;
        }
        return { idx, members, size: members.length, maxRailW, minLeft };
      });
      clusterMeta.sort(
        (a, b) =>
          b.size - a.size ||
          (preferRightWeight ? b.maxRailW - a.maxRailW : 0) ||
          a.minLeft - b.minLeft ||
          compareCanonicalStrings(a.members[0].id, b.members[0].id),
      );
      const baselineClusterIdx = clusterMeta[0].idx;
      const clusterSizeByIdx = new Map(clusterMeta.map((cm) => [cm.idx, cm.size]));

      // Emit at most 1 finding per outlier atom against its nearest conflicting peer in the baseline cluster
      for (const cm of clusterMeta) {
        if (cm.idx === baselineClusterIdx) continue;
        for (const outlier of cm.members) {
          const edges = adj.get(outlier.id);
          if (!edges || edges.length === 0) continue;
          let bestEdge = edges[0];
          let bestInBase = clusterIndexById.get(bestEdge.peer.id) === baselineClusterIdx;
          let bestPeerClusterSize = clusterSizeByIdx.get(clusterIndexById.get(bestEdge.peer.id) ?? -1) ?? 0;
          for (let ei = 1; ei < edges.length; ei++) {
            const cand = edges[ei];
            const candClusterIdx = clusterIndexById.get(cand.peer.id) ?? -1;
            const candInBase = candClusterIdx === baselineClusterIdx;
            const candClusterSize = clusterSizeByIdx.get(candClusterIdx) ?? 0;
            const better =
              (candInBase && !bestInBase) ||
              (candInBase === bestInBase &&
                (candClusterSize > bestPeerClusterSize ||
                  (candClusterSize === bestPeerClusterSize &&
                    (cand.conflict.gapX < bestEdge.conflict.gapX ||
                      (cand.conflict.gapX === bestEdge.conflict.gapX &&
                        cand.peer.rect.left < bestEdge.peer.rect.left)))));
            if (better) {
              bestEdge = cand;
              bestInBase = candInBase;
              bestPeerClusterSize = candClusterSize;
            }
          }
          emitPair(outlier, bestEdge.peer, bestEdge.conflict);
        }
      }
    }
  };

  for (const [, shardAtoms] of shards) {
    if (shardAtoms.length < 2) continue;
    const sorted = [...shardAtoms].sort((a, b) => a.rect.top - b.rect.top || a.rect.left - b.rect.left);
    const activeWindow: VisualAtom[] = [];
    const yRowConflicts: YRowConflict[] = [];
    const heightConflicts: HeightConflict[] = [];

    for (const cur of sorted) {
      for (let i = activeWindow.length - 1; i >= 0; i--) {
        if (activeWindow[i].rect.bottom < cur.rect.top) {
          activeWindow.splice(i, 1);
        }
      }

      // The window is capped on insertion, after naturally expired peers are removed.
      activeWindowStats.examined += activeWindow.length;
      for (let i = 0; i < activeWindow.length; i++) {
        const peer = activeWindow[i];
        if (areAncestorRelated(cur, peer, ancestorSets)) continue;

        const vOverlap = verticalOverlap(cur, peer);
        const minH = Math.min(cur.rect.height, peer.rect.height);
        if (vOverlap < minH * 0.45) continue;

        const curIsLeft = cur.rect.left <= peer.rect.left;
        const leftAtom = curIsLeft ? cur : peer;
        const rightAtom = curIsLeft ? peer : cur;
        const gapX = rightAtom.rect.left - leftAtom.rect.right;
        if (gapX < -2) continue;

        if (cur.kind === 'control') {
          if (
            leftAtom.isFloatingTool === true ||
            rightAtom.isFloatingTool === true ||
            leftAtom.isEdgeHandle === true ||
            rightAtom.isEdgeHandle === true
          ) {
            continue;
          }
          if (isIndependentMultiColumnPair(leftAtom, rightAtom, gapX)) continue;
          if (isDistinctHeaderNavTier(leftAtom, rightAtom)) continue;

          const bottomDiff = Math.abs(leftAtom.rect.bottom - rightAtom.rect.bottom);
          const topDiff = Math.abs(leftAtom.rect.top - rightAtom.rect.top);
          const midDiff = Math.abs(leftAtom.rect.midY - rightAtom.rect.midY);
          const heightDiff = Math.abs(leftAtom.rect.height - rightAtom.rect.height);

          const isAligned =
            midDiff <= opts.alignTolerancePx ||
            (bottomDiff <= opts.alignTolerancePx && topDiff <= opts.alignTolerancePx);

          // W3.2: Exempt cross-cell comparison when either control belongs to a vertically stacked
          // multi-line primary table cell (e.g. Name button + ID subtitle stacked in one <td>).
          const isSameTableCell =
            cur.tableCellId !== undefined && cur.tableCellId === peer.tableCellId;
          const isCrossCellStacked =
            !isSameTableCell &&
            (cur.tableCellId !== undefined ||
              peer.tableCellId !== undefined ||
              cur.inTableBodyCell === true ||
              peer.inTableBodyCell === true) &&
            (cur.isVerticallyStackedInCell === true || peer.isVerticallyStackedInCell === true);

          const isNavLinkCrossForm =
            (leftAtom.subKind === 'nav-link') !== (rightAtom.subKind === 'nav-link');
          if (
            !isAligned &&
            !isCrossCellStacked &&
            !isNavLinkCrossForm &&
            midDiff >= opts.nearMissMinPx &&
            midDiff <= opts.yCaptureRadiusPx &&
            bottomDiff >= opts.nearMissMinPx &&
            bottomDiff <= opts.yCaptureRadiusPx &&
            gapX <= 520
          ) {
            if (yRowConflicts.length < MAX_ROW_CONFLICTS_PER_SHARD) {
              yRowConflicts.push({ left: leftAtom, right: rightAtom, bottomDiff, midDiff, gapX });
            }
          }

          // Skip height comparison between structurally dissimilar control forms whose widths
          // diverge sharply: e.g. circular avatar/icon controls centered on the same midY,
          // square icon toggles (`controlTag === 'icon-button'`) vs wide/distant controls,
          // or a compact Web chip/link (`controlTag === 'pill'`) vs a wide search button.
          const widthRatio =
            Math.max(leftAtom.rect.width, rightAtom.rect.width) /
            Math.max(1, Math.min(leftAtom.rect.width, rightAtom.rect.width));
          const isCircularVsNonCircularCentered =
            Boolean(leftAtom.isCircularControl) !== Boolean(rightAtom.isCircularControl) &&
            midDiff <= opts.alignTolerancePx;
          const isIconVsWide =
            (leftAtom.controlTag === 'icon-button') !== (rightAtom.controlTag === 'icon-button') &&
            (widthRatio >= 2.0 ||
              (gapX > opts.maxHeightCompareGapPx && midDiff <= opts.alignTolerancePx));
          const isWebPillVsWideButton =
            widthRatio >= 2.5 &&
            ((leftAtom.controlTag === 'pill' && rightAtom.subKind === 'button') ||
              (rightAtom.controlTag === 'pill' && leftAtom.subKind === 'button'));
          const isBorderlessHeaderChromeControls =
            leftAtom.hasDistinctSurface === false &&
            rightAtom.hasDistinctSurface === false &&
            (leftAtom.inNavContainer === true || leftAtom.inPageHeader === true) &&
            (rightAtom.inNavContainer === true || rightAtom.inPageHeader === true) &&
            midDiff <= opts.alignTolerancePx;
          const withinHeightCompareGap =
            gapX <= opts.maxHeightCompareGapPx ||
            (leftAtom.subKind === rightAtom.subKind &&
              (leftAtom.subKind === 'button'
                ? gapX <= Math.max(opts.maxHeightCompareGapPx, 200)
                : true));
          if (
            (leftAtom.subKind === 'segmented') === (rightAtom.subKind === 'segmented') &&
            (leftAtom.controlTag === 'pill') === (rightAtom.controlTag === 'pill') &&
            !(leftAtom.subKind === 'button' && rightAtom.subKind === 'button' &&
              leftAtom.controlGroupId && rightAtom.controlGroupId &&
              leftAtom.controlGroupId !== rightAtom.controlGroupId &&
              (leftAtom.wrapAxis || rightAtom.wrapAxis)) &&
            !isCircularVsNonCircularCentered &&
            !isIconVsWide &&
            !isWebPillVsWideButton &&
            !isBorderlessHeaderChromeControls &&
            !isNavLinkCrossForm &&
            heightDiff >= opts.heightNearMissMinPx &&
            heightDiff <= opts.heightNearMissMaxPx &&
            withinHeightCompareGap
          ) {
            if (heightConflicts.length < MAX_ROW_CONFLICTS_PER_SHARD) {
              heightConflicts.push({ left: leftAtom, right: rightAtom, heightDiff, gapX });
            }
          }
        } else if (cur.kind === 'card') {
          const topDiff = Math.abs(leftAtom.rect.top - rightAtom.rect.top);
          const bottomDiff = Math.abs(leftAtom.rect.bottom - rightAtom.rect.bottom);
          const topDrift = topDiff >= opts.nearMissMinPx && topDiff <= 16;
          const bottomDrift = bottomDiff >= opts.nearMissMinPx && bottomDiff <= opts.yCaptureRadiusPx;
          // Keep counting both independent rules after the cap without looking up rails
          // or formatting bilingual messages for findings that cannot be retained.
          if (findings.length >= MAX_FINDINGS) {
            if (topDrift || bottomDrift) {
              findingsTruncated = true;
              findingAttempts += Number(topDrift) + Number(bottomDrift);
            }
            continue;
          }
          if (topDrift) {
            const anchorRail = railByAtomEdge.top.get(leftAtom.id)!;
            addFinding(
              'y-rail-card-top-drift',
              'y',
              'error',
              rightAtom,
              leftAtom,
              round2(rightAtom.rect.top - leftAtom.rect.top),
              pickLang(
                opts.lang,
                `并排卡片顶边未对齐：${rightAtom.label} 与 ${leftAtom.label} 顶边差 ${round2(topDiff)}px`,
                `Side-by-side cards top-edge drift: ${rightAtom.label} vs ${leftAtom.label} (Δ ${round2(topDiff)}px)`,
              ),
              anchorRail,
            );
          }
          if (bottomDrift) {
            const anchorRail = railByAtomEdge.bottom.get(leftAtom.id)!;
            addFinding(
              'y-rail-card-bottom-drift',
              'y',
              'warn',
              rightAtom,
              leftAtom,
              round2(rightAtom.rect.bottom - leftAtom.rect.bottom),
              pickLang(
                opts.lang,
                `并排卡片底边差一点对齐：${rightAtom.label} 与 ${leftAtom.label} 底边差 ${round2(bottomDiff)}px`,
                `Side-by-side cards bottom-edge drift: ${rightAtom.label} vs ${leftAtom.label} (Δ ${round2(bottomDiff)}px)`,
              ),
              anchorRail,
            );
          }
        }
      }

      if (activeWindow.length >= MAX_ACTIVE_WINDOW_COMPARE) {
        activeWindowStats.truncatedQueries++;
        activeWindow.shift();
      }
      activeWindow.push(cur);
    }

    // Resolve shard-level row conflicts with per-outlier deduplication (eliminates N*M Cartesian explosions)
    resolveRowConflicts(
      yRowConflicts,
      (a, b) =>
        Math.abs(a.rect.midY - b.rect.midY) <= opts.alignTolerancePx ||
        (Math.abs(a.rect.bottom - b.rect.bottom) <= opts.alignTolerancePx &&
          Math.abs(a.rect.top - b.rect.top) <= opts.alignTolerancePx),
      true,
      (subject, anchor, c) => {
        const anchorBottomRail = railByAtomEdge.bottom.get(anchor.id)!;
        const bottomDelta = round2(subject.rect.bottom - anchor.rect.bottom);
        bottomOffRailByAtom.set(subject.id, {
          anchor,
          rail: anchorBottomRail,
          deltaPx: bottomDelta,
        });

        const anchorMidRail = railByAtomEdge.midY.get(anchor.id)!;
        const midDelta = round2(subject.rect.midY - anchor.rect.midY);
        midYOffRailByAtom.set(subject.id, {
          anchor,
          rail: anchorMidRail,
          deltaPx: midDelta,
        });

        addFinding(
          'y-rail-row-misalign',
          'y',
          'error',
          subject,
          anchor,
          bottomDelta,
          pickLang(
            opts.lang,
            `同一视觉行内 ${subject.label} 与 ${anchor.label} 未共线（底边差 ${round2(c.bottomDiff)}px，中线差 ${round2(c.midDiff)}px）`,
            `Same-row controls ${subject.label} and ${anchor.label} are misaligned (bottom Δ ${round2(c.bottomDiff)}px, center Δ ${round2(c.midDiff)}px)`,
          ),
          anchorBottomRail,
        );
      },
    );

    resolveRowConflicts(
      heightConflicts,
      (a, b) => Math.abs(a.rect.height - b.rect.height) < opts.heightNearMissMinPx,
      false,
      (subject, anchor, c) => {
        addFinding(
          'row-height-inconsistent',
          'size',
          'warn',
          subject,
          anchor,
          round2(subject.rect.height - anchor.rect.height),
          pickLang(
            opts.lang,
            `同行控件高度不统一：${anchor.label} (${anchor.rect.height}px) vs ${subject.label} (${subject.rect.height}px)，差 ${round2(c.heightDiff)}px`,
            `Inconsistent control heights in row: ${anchor.label} (${anchor.rect.height}px) vs ${subject.label} (${subject.rect.height}px), Δ ${round2(c.heightDiff)}px`,
          ),
        );
      },
    );
  }

  // Unified peer-based Y-edge decision builder (same eligibility rules as X-axis, independent per edge!)
  const buildYDecision = (atom: VisualAtom, edge: 'top' | 'bottom' | 'midY'): EdgeEvaluation => {
    const rail = railByAtomEdge[edge].get(atom.id)!;
    const coord = atom.rect[edge];

    if (edge === 'bottom') {
      const offRail = bottomOffRailByAtom.get(atom.id);
      if (offRail) {
        return {
          edge,
          coord: round2(coord),
          status: 'off_rail',
          railId: rail.id,
          targetRailId: offRail.rail.id,
          targetCoord: offRail.rail.coord,
          deltaPx: offRail.deltaPx,
          anchorAtomIds: [offRail.anchor.id],
        };
      }
    } else if (edge === 'midY') {
      const offRail = midYOffRailByAtom.get(atom.id);
      if (offRail) {
        return {
          edge,
          coord: round2(coord),
          status: 'off_rail',
          railId: rail.id,
          targetRailId: offRail.rail.id,
          targetCoord: offRail.rail.coord,
          deltaPx: offRail.deltaPx,
          anchorAtomIds: [offRail.anchor.id],
        };
      }
    }

    // Unified peer check: excludes ancestor-descendant relationships and cross-kind noise (O(1) fast exit)
    const status: AlignmentStatus = hasAnyCompatiblePeer(atom, rail, atomById, ancestorSets, railMembers, false)
      ? 'aligned'
      : 'new_rail';
    return {
      edge,
      coord: round2(coord),
      status,
      railId: rail.id,
      deltaPx: round2(coord - rail.coord),
    };
  };

  // -------------------------------------------------------------------------
  // 4. Assemble Atom Decisions & Transparent Global Grid Metrics
  // -------------------------------------------------------------------------
  let alignedEdgeCount = 0;
  let offRailEdgeCount = 0;
  let newRailEdgeCount = 0;

  const countEdge = (ev: EdgeEvaluation) => {
    if (ev.status === 'aligned') alignedEdgeCount++;
    else if (ev.status === 'off_rail') offRailEdgeCount++;
    else newRailEdgeCount++;
  };

  const decisions: AtomDecision[] = atoms.map((atom) => {
    const left = edgeDecisionMap.left.get(atom.id)!;
    const right = edgeDecisionMap.right.get(atom.id)!;
    const top = buildYDecision(atom, 'top');
    const bottom = buildYDecision(atom, 'bottom');
    const midY = buildYDecision(atom, 'midY');
    countEdge(left);
    countEdge(right);
    countEdge(top);
    countEdge(bottom);
    return {
      atomId: atom.id,
      label: atom.label,
      kind: atom.kind,
      selector: atom.selector,
      ...(atom.testId ? { testId: atom.testId } : {}),
      rect: atom.rect,
      edges: { left, right, top, bottom, midY },
    };
  });

  const xRails = [...leftRails, ...rightRails];
  const yRails = [...topRails, ...bottomRails, ...midYRails];
  const finalizedFindings = finalizeFindings(findings, 'F');
  const strongXRails = xRails.filter((r) => r.weight >= 2).length;
  const strongYRails = yRails.filter((r) => r.weight >= 2).length;
  const crossRegionFindingCount = finalizedFindings.filter((f) => f.crossRegion).length;

  const totalEdges = alignedEdgeCount + offRailEdgeCount + newRailEdgeCount;
  const railCoverageRatio = totalEdges > 0 ? round2(alignedEdgeCount / totalEdges) : 0;
  const offRailRatio = totalEdges > 0 ? round2(offRailEdgeCount / totalEdges) : 0;

  // Penalize off-rail drift + findings AND gently reflect low rail cohesion when a busy page (>= 6 atoms)
  // has very few shared rails (so chaotic unaligned layouts don't falsely display 100/100).
  const gridScore = computeGridScore(
    { totalAtoms: atoms.length, railCoverageRatio, offRailRatio },
    finalizedFindings,
  );

  const metrics: GridMetrics = {
    totalAtoms: atoms.length,
    totalXRails: xRails.length,
    totalYRails: yRails.length,
    strongXRails,
    strongYRails,
    alignedEdgeCount,
    offRailEdgeCount,
    newRailEdgeCount,
    railCoverageRatio,
    offRailRatio,
    findingCount: finalizedFindings.length,
    crossRegionFindingCount,
    gridScore,
  };

  const analysisTimeMs = round2(performance.now() - startTime);
  const truncatedQueries = railMembers.truncatedQueries + activeWindowStats.truncatedQueries;
  const truncation: TruncationDiagnostics | undefined =
    atomTruncated || truncatedQueries > 0 || findingsTruncated
      ? {
          ...(atomTruncated
            ? {
                atoms: {
                  limit: opts.maxAtoms,
                  total: rawAtomCount,
                  retained: atoms.length,
                },
              }
            : {}),
          ...(truncatedQueries > 0
            ? {
                candidates: {
                  limit: activeWindowStats.truncatedQueries ? activeWindowStats.limit : railMembers.limit,
                  truncatedQueries,
                  examined: railMembers.examined + activeWindowStats.examined,
                  railMembers,
                  activeWindow: activeWindowStats,
                },
              }
            : {}),
          ...(findingsTruncated
            ? {
                findings: {
                  limit: MAX_FINDINGS,
                  attempted: findingAttempts,
                  retained: finalizedFindings.length,
                },
              }
            : {}),
        }
      : undefined;

  return {
    viewport,
    xRails,
    yRails,
    decisions,
    findings: finalizedFindings,
    metrics,
    perf: {
      atomsExtracted: atoms.length,
      xRailCount: xRails.length,
      yRailCount: yRails.length,
      analysisTimeMs,
      ...(truncation ? { truncation } : {}),
    },
  };
}
