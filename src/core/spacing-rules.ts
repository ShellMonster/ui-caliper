import {
  defaultUnitForPlatform,
  HIT_BOUNDS_LABELS,
  hitBoundsKind,
  isMobilePlatform,
  resolveHitRect,
  resolveSafeAreaInsets,
  resolveSpatialBounds,
  resolveVisualRect,
  validateAtomBoundsEvidence,
  validatePlatformKind,
  validateSafeAreaInsets,
  validateSnapshotSafeArea,
  type ResolvedSafeArea,
} from './capture-evidence.js';
import {
  makeBoxRect,
  median,
  round2,
  validateViewportDimensions,
} from './geometry.js';
import { normalizeReportLang, pickLang } from './i18n.js';
import { finalizeFindings } from './finding-collector.js';
import { RULE_CATALOG } from './rule-catalog.js';
import { retainCanonicalAtoms } from './order.js';
import { buildSpatialIndex, obbIntersects, type SpatialIndex } from './spatial-index.js';
import type { VisualAtom } from './types/atom.js';
import type { CoordUnit, FindingAxis, LayerKind, PlatformKind, ReportLang } from './types/base.js';
import type { BoxRect, SafeAreaEvidenceSource, SafeAreaInsets, SnapshotSafeArea } from './types/bounds.js';
import type { FindingRule, LayoutFinding, SpacingAnnotation } from './types/l0/finding.js';
import type { TruncationDiagnostics } from './types/l0/metrics.js';

export interface SpacingRuleOptions {
  /** Target platform. Mobile-only rules (`safe-area-violation`, `touch-target-too-small`) activate only on `'ios'` / `'android'` (never `'web'` or `'macos'`). Default: `'web'` */
  readonly platform?: PlatformKind;
  /** Logical coordinate unit used in messages & annotations. Default: `'px'` (`'pt'` on iOS/macOS, `'dp'` on Android) */
  readonly unit?: CoordUnit;
  /** Diagnostic message language (`'zh'` default or `'en'`). */
  readonly lang?: ReportLang;
  /** Active overlay layer kind when analyzing an isolated layer (e.g. `'drawer'`/`'sheet'` are edge-docked by design). */
  readonly layerKind?: LayerKind;
  /** True when the page has a docked full-height left/right navigation sidebar, making whole-viewport L/R margin symmetry inapplicable. */
  readonly hasDockedSidebar?: boolean;
  /** Hard cap on atoms processed. Default: 1200 */
  readonly maxAtoms?: number;
  /** Minimum deviation from group median gap for `sibling-gap-inconsistent`. Default: 2 */
  readonly siblingGapNearMissMinPx?: number;
  /** Maximum deviation from group median gap for `sibling-gap-inconsistent`. Default: 16 */
  readonly siblingGapNearMissMaxPx?: number;
  /** Maximum consecutive gap considered part of the same visual group (larger gaps split columns/sections). Default: 120 */
  readonly maxSiblingGroupGapPx?: number;
  /** Optional strict spacing grid step in logical units (2..32, e.g. 4 or 8). Disabled when undefined. */
  readonly gridStepPx?: number;
  /** Mobile minimum touch-target size override (16..96). Default: iOS 44pt, Android 48dp. */
  readonly minTouchTargetPx?: number;
  /** Explicit mobile safe-area inset overrides (top/bottom/left/right in 0..200). Takes priority over `snapshotSafeArea` and heuristic defaults. */
  readonly safeAreaInsets?: SafeAreaInsets;
  /** Measured or adapter-supplied snapshot safe-area insets (lower priority than explicit `safeAreaInsets`). */
  readonly snapshotSafeArea?: SnapshotSafeArea;
  /** Visible visual separator/divider rects (`<hr>`, `[role="separator"]`, thin lines) used to split sibling gap groups. */
  readonly separators?: readonly BoxRect[];
}

export interface SpacingAnalysisResult {
  readonly findings: readonly LayoutFinding[];
  readonly analysisTimeMs: number;
  readonly truncation?: TruncationDiagnostics;
  readonly gridCandidates: number;
  readonly gridItemsChecked: number;
  readonly resolvedSafeArea: ResolvedSafeArea;
}

export interface FrameAtomIndexEntry {
  readonly atom: VisualAtom;
  readonly idx: number;
  readonly isCollision: boolean;
  readonly isBlock: boolean;
}

export interface SpacingInternalContext {
  readonly prevalidated?: boolean;
  readonly canonicalAtoms?: readonly VisualAtom[];
  readonly sharedAtomIndex?: SpatialIndex<FrameAtomIndexEntry>;
}

/**
 * Builds a single frame-level STR R-Tree over all canonical atoms so collision,
 * block-gap, and heading-proximity rules share one spatial index without rebuilding.
 */
export function buildFrameAtomSpatialIndex(
  atoms: readonly VisualAtom[],
): SpatialIndex<FrameAtomIndexEntry> {
  return buildSpatialIndex(
    atoms.map((atom, idx) => {
      const bounds = resolveSpatialBounds(atom);
      const isCollision = atom.kind === 'control' || atom.kind === 'heading';
      const isBlock =
        atom.kind === 'card' ||
        atom.kind === 'table' ||
        (atom.ancestorAtomIds.length === 0 &&
          (atom.kind === 'heading' || atom.kind === 'control') &&
          atom.subKind !== 'segmented');
      return {
        minX: bounds.minX,
        minY: bounds.minY,
        maxX: bounds.maxX,
        maxY: bounds.maxY,
        // Canonical rank preserves ID ordering and disambiguates repeated field IDs.
        orderKey: String(idx).padStart(4, '0'),
        value: { atom, idx, isCollision, isBlock },
      };
    }),
  );
}

const HARD_MAX_ATOMS = 5000;
const MAX_ACTIVE_WINDOW = 64;
const MAX_SPACING_FINDINGS = 200;
const MAX_GRID_CHECK_ITEMS = 250;
const MAX_COMPARISONS_PER_ATOM = 96;
const MAX_BLOCK_COMPARISONS = 64;
const MAX_FORM_CANDIDATES = 96;
const MAX_FORM_NODES = 512;

function validateFiniteRange(
  name: string,
  value: number | undefined,
  fallback: number,
  min: number,
  max: number,
): number {
  if (value === undefined) return fallback;
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) {
    throw new RangeError(
      `SpacingRuleOptions.${name} must be a finite number in [${min}, ${max}], got ${String(value)}`,
    );
  }
  return value;
}

function validateOptionalRange(
  name: string,
  value: number | undefined,
  min: number,
  max: number,
): number | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) {
    throw new RangeError(
      `SpacingRuleOptions.${name} must be a finite number in [${min}, ${max}], got ${String(value)}`,
    );
  }
  return value;
}

function verticalOverlap(a: VisualAtom, b: VisualAtom): number {
  return Math.min(a.rect.bottom, b.rect.bottom) - Math.max(a.rect.top, b.rect.top);
}

// Half-height overlap holds iff one vertical interval contains the other's
// midpoint. Sweep both directions so a short item in a tall row also matches.
function findTiedMarginPair(pool: readonly VisualAtom[], left: number, right: number) {
  const starts = pool.filter(a => a.rect.left === left);
  const ends = pool.filter(a => a.rect.right === right);
  const center = (a: VisualAtom) => (a.rect.top + a.rect.bottom) / 2;
  const findRow = (boxes: VisualAtom[], points: VisualAtom[]) => {
    boxes.sort((a, b) => a.rect.top - b.rect.top);
    points.sort((a, b) => center(a) - center(b));
    let i = 0;
    for (const box of boxes) {
      while (i < points.length && center(points[i]) < box.rect.top) i++;
      if (i === points.length) break;
      if (center(points[i]) <= box.rect.bottom) return { box, point: points[i] };
    }
  };
  const forward = findRow(starts, ends);
  if (forward) return { left: forward.box, right: forward.point };
  const reverse = findRow(ends, starts);
  if (reverse) return { left: reverse.point, right: reverse.box };

  for (const key of ['directParentId', 'regionId'] as const) {
    const groups = new Map<string, VisualAtom>();
    for (const a of starts) {
      const id = a[key];
      if (id && !groups.has(id)) groups.set(id, a);
    }
    for (const a of ends) {
      const id = a[key];
      const match = id && groups.get(id);
      if (match) return { left: match, right: a };
    }
  }
}

function horizontalOverlap(a: VisualAtom, b: VisualAtom): number {
  return Math.min(a.rect.right, b.rect.right) - Math.max(a.rect.left, b.rect.left);
}

function areAncestorRelated(
  a: VisualAtom,
  b: VisualAtom,
  ancestorSets: Map<string, Set<string>>,
): boolean {
  if (a.id === b.id) return true;
  return (
    (ancestorSets.get(a.id)?.has(b.id) ?? false) ||
    (ancestorSets.get(b.id)?.has(a.id) ?? false)
  );
}

function isNavContainerTag(tag: string): boolean {
  return /(navigationbar|navigationbarview|navigationrailview|bottomnavigationview|bottomnavigation|tabbar|tablayout|toolbar|appbarlayout|appbar|actionbar|statusbar|^nav$)/i.test(
    tag.trim(),
  );
}

function isInsideNavContainer(
  atom: VisualAtom,
  atomById: Map<string, VisualAtom>,
): boolean {
  if (atom.inNavContainer === true || isNavContainerTag(atom.tag)) return true;
  for (const ancId of atom.ancestorAtomIds) {
    const anc = atomById.get(ancId);
    if (anc && (anc.inNavContainer === true || isNavContainerTag(anc.tag))) return true;
  }
  return false;
}

function isCrowdedCandidatePair(
  a: VisualAtom,
  b: VisualAtom,
  atomById: Map<string, VisualAtom>,
): boolean {
  if (a.subKind === 'segmented' || b.subKind === 'segmented') return false;
  // Borderless, transparent navigation or top-header buttons (e.g. navbar dropdown links / icon buttons)
  // separate labels/icons via internal padding; touching outer hit-boxes are visually spacious, not crowded.
  const inNavOrHeader = (atom: VisualAtom) =>
    isInsideNavContainer(atom, atomById) || atom.inPageHeader === true;
  if (
    a.hasDistinctSurface === false &&
    b.hasDistinctSurface === false &&
    inNavOrHeader(a) &&
    inNavOrHeader(b)
  ) {
    return false;
  }
  // W2-F9a: One-sided borderless large-hit-target icon button (e.g. 64x64 transparent hamburger menu
  // beside a solid CTA button) carries generous invisible padding around its icon glyph.
  const isBorderlessIconHitTarget = (atom: VisualAtom): boolean =>
    atom.hasDistinctSurface === false &&
    atom.controlTag === 'icon-button' &&
    (inNavOrHeader(atom) || atom.rect.width >= 36 || atom.rect.height >= 36);
  if (isBorderlessIconHitTarget(a) || isBorderlessIconHitTarget(b)) {
    return false;
  }
  // Adjacent borderless transparent icon-only buttons (e.g. editor toolbars / action strips)
  // separate glyphs through internal button padding rather than outer box margins.
  if (
    a.hasDistinctSurface === false &&
    b.hasDistinctSurface === false &&
    a.controlTag === 'icon-button' &&
    b.controlTag === 'icon-button' &&
    Math.min(a.rect.width, a.rect.height, b.rect.width, b.rect.height) >= 24
  ) {
    return false;
  }
  // W2-F9b: Unified same-form / same-parent flush prefix/suffix compound input group
  // (e.g. category selector + <input> separated by a 1px divider at matching height).
  const sameFormOrParent =
    (a.formId !== undefined && a.formId === b.formId) ||
    (a.directParentId !== undefined && a.directParentId === b.directParentId);
  if (
    sameFormOrParent &&
    (a.subKind === 'field' || b.subKind === 'field') &&
    Math.abs(a.rect.height - b.rect.height) <= 4
  ) {
    return false;
  }
  // W4-7: Flush zero-gap horizontal Tab / segmented button groups with squared meeting seams
  if (
    a.kind === 'control' &&
    b.kind === 'control' &&
    Math.abs(a.rect.height - b.rect.height) <= 2 &&
    Math.abs(a.rect.top - b.rect.top) <= 2 &&
    ((a.isFlushTabSegment === true && b.isFlushTabSegment === true) ||
      (a.directParentId !== undefined &&
        a.directParentId === b.directParentId &&
        a.borderRadiusPx === 0 &&
        b.borderRadiusPx === 0 &&
        a.isFlushJoined === true &&
        b.isFlushJoined === true))
  ) {
    return false;
  }
  if (a.kind === 'heading' && b.kind === 'control') return true;
  if (a.kind === 'control' && b.kind === 'heading') return true;
  if (a.kind === 'control' && b.kind === 'control') {
    const sa = a.subKind;
    const sb = b.subKind;
    if (sa === 'button' && sb === 'button') return true;
    if (sa === 'pill' && sb === 'pill') return true;
    if ((sa === 'button' && sb === 'pill') || (sa === 'pill' && sb === 'button')) return true;
  }
  return false;
}

interface RecordedGridMeasurement {
  readonly kind: 'gap' | 'padding';
  readonly direction: 'horizontal' | 'vertical' | 'left' | 'right' | 'top' | 'bottom';
  readonly value: number;
  readonly subject: VisualAtom;
  readonly anchor: VisualAtom;
  readonly highlightRect: BoxRect;
  readonly desc: string;
}

// A field's facing edge is projected onto the positive search direction.
// Subtree bounds allow equal-distance branches to be skipped only when they
// cannot improve the canonical tie-break, even after rounding the gap.
interface FieldRange {
  minEdge: number;
  maxEdge: number;
  top: number;
  bottom: number;
  minHeight: number;
  firstRank: number;
  field?: VisualAtom;
  left?: FieldRange;
  right?: FieldRange;
}

function indexFieldEdges(fields: VisualAtom[], rtl: boolean, ranks: Map<VisualAtom, number>): FieldRange {
  const edge = (field: VisualAtom) => rtl ? -field.rect.right : field.rect.left;
  // Pack vertical intervals together even when nearby X edges alternate between distant rows.
  fields.sort((a, b) => a.rect.top - b.rect.top || edge(a) - edge(b));
  function build(start: number, end: number): FieldRange {
    if (end - start === 1) {
      const field = fields[start];
      const { top, bottom } = field.rect;
      return {
        minEdge: edge(field), maxEdge: edge(field), top, bottom,
        minHeight: field.rect.height, firstRank: ranks.get(field)!, field,
      };
    }
    const mid = (start + end) >>> 1;
    const left = build(start, mid);
    const right = build(mid, end);
    return {
      minEdge: Math.min(left.minEdge, right.minEdge), maxEdge: Math.max(left.maxEdge, right.maxEdge),
      minHeight: Math.min(left.minHeight, right.minHeight),
      top: Math.min(left.top, right.top), bottom: Math.max(left.bottom, right.bottom),
      firstRank: Math.min(left.firstRank, right.firstRank),
      left, right,
    };
  }
  return build(0, fields.length);
}

interface FormSearch {
  examined: number;
  nodesVisited: number;
  stoppedBy?: 'nodes' | 'candidates';
  best?: { field: VisualAtom; boxGapX: number; isRtl: boolean };
}

function considerField(label: VisualAtom, field: VisualAtom, search: FormSearch) {
  if (search.examined >= MAX_FORM_CANDIDATES) {
    search.stoppedBy = 'candidates';
    return;
  }
  search.examined++;
  if (field.regionId !== label.regionId || field.id === label.id ||
      (field.fixedOverlayGroupId ?? '') !== (label.fixedOverlayGroupId ?? '') ||
      label.ancestorAtomIds.includes(field.id) || field.ancestorAtomIds.includes(label.id)) return;
  const minH = Math.min(label.rect.height, field.rect.height);
  if (minH <= 0 || verticalOverlap(label, field) < minH * 0.4) return;
  const isRtl = label.isRtl === true && field.isRtl === true;
  const boxGapX = round2(isRtl ? label.rect.left - field.rect.right : field.rect.left - label.rect.right);
  if (boxGapX < 0 || boxGapX > 64) return;
  search.best = { field, boxGapX, isRtl };
}

interface PendingRange {
  node: FieldRange;
  origin: number;
  gap: number;
}

function precedes(a: PendingRange, b: PendingRange): boolean {
  return a.gap < b.gap || (a.gap === b.gap && a.node.firstRank < b.node.firstRank);
}

// Both directions share one min-heap. A leaf's key is exact, while every
// ancestor key is a lower bound on (rounded gap, canonical rank). Thus the
// first eligible leaf is globally optimal, including mixed-direction ties.
function searchFieldEdges(
  label: VisualAtom, ltr: FieldRange | undefined, rtl: FieldRange | undefined, search: FormSearch,
): void {
  const pending: PendingRange[] = [];
  const enqueue = (node: FieldRange, origin: number) => {
    if (search.nodesVisited >= MAX_FORM_NODES) {
      search.stoppedBy = 'nodes';
      return;
    }
    search.nodesVisited++;
    const maxOverlap = Math.min(node.bottom, label.rect.bottom) - Math.max(node.top, label.rect.top);
    if (maxOverlap < Math.min(node.minHeight, label.rect.height) * 0.4 || round2(node.maxEdge - origin) < 0) return;
    const gap = Math.max(0, round2(node.minEdge - origin));
    if (gap > 64) return;
    const entry = { node, origin, gap };
    let i = pending.length;
    while (i > 0) {
      const parent = (i - 1) >>> 1;
      if (!precedes(entry, pending[parent])) break;
      pending[i] = pending[parent];
      i = parent;
    }
    pending[i] = entry;
  };

  if (ltr) enqueue(ltr, label.rect.right);
  if (rtl) enqueue(rtl, label.isRtl === true ? -label.rect.left : label.rect.right);
  while (pending.length && !search.stoppedBy && !search.best) {
    const { node, origin } = pending[0];
    const last = pending.pop()!;
    if (pending.length) {
      let i = 0;
      while (2 * i + 1 < pending.length) {
        let child = 2 * i + 1;
        if (child + 1 < pending.length && precedes(pending[child + 1], pending[child])) child++;
        if (!precedes(pending[child], last)) break;
        pending[i] = pending[child];
        i = child;
      }
      pending[i] = last;
    }
    if (node.field) considerField(label, node.field, search);
    else {
      enqueue(node.left!, origin);
      enqueue(node.right!, origin);
    }
  }
}

/**
 * Pure O(N log N) Bounded-Work Cross-Platform Geometric Spacing, Margin, Padding,
 * Collision/Overflow, Mobile Spec, and Optional Strict Grid-Step Analyzer.
 *
 * Implements:
 *  1. `sibling-gap-inconsistent` (horizontal rows & vertical columns)
 *  2. `card-padding-asymmetry` & `card-padding-inconsistent`
 *  3. `viewport-margin-asymmetry`
 *  7. `element-overlap` & `element-crowded`
 *  8. `content-clipped-or-overflow` (geometric parent-child bounds check)
 *  9. `safe-area-violation` (iOS & Android only)
 * 10. `touch-target-too-small` (iOS & Android only)
 * 11. `spacing-off-grid` (opt-in via `gridStepPx`)
 */
export function analyzeSpacingAndGeometry(
  rawAtoms: readonly VisualAtom[],
  viewport: { readonly width: number; readonly height: number },
  userOptions: SpacingRuleOptions = {},
  internalContext?: SpacingInternalContext,
): SpacingAnalysisResult {
  validateViewportDimensions(viewport);

  const startTime = performance.now();
  const platform: PlatformKind = userOptions.platform ?? 'web';
  validatePlatformKind(platform);
  const unit: CoordUnit = userOptions.unit ?? defaultUnitForPlatform(platform);
  const lang: ReportLang = normalizeReportLang(userOptions.lang);
  const maxAtoms = Math.floor(
    validateFiniteRange('maxAtoms', userOptions.maxAtoms, 1200, 1, HARD_MAX_ATOMS),
  );
  const gapMin = validateFiniteRange(
    'siblingGapNearMissMinPx',
    userOptions.siblingGapNearMissMinPx,
    2,
    0.5,
    30,
  );
  const gapMax = validateFiniteRange(
    'siblingGapNearMissMaxPx',
    userOptions.siblingGapNearMissMaxPx,
    16,
    gapMin,
    60,
  );
  const maxGroupGap = validateFiniteRange(
    'maxSiblingGroupGapPx',
    userOptions.maxSiblingGroupGapPx,
    120,
    16,
    600,
  );
  const gridStepPx = validateOptionalRange('gridStepPx', userOptions.gridStepPx, 2, 32);
  const customMinTouchTarget = validateOptionalRange(
    'minTouchTargetPx',
    userOptions.minTouchTargetPx,
    16,
    96,
  );
  validateSafeAreaInsets('SpacingRuleOptions.safeAreaInsets', userOptions.safeAreaInsets);
  validateSnapshotSafeArea(userOptions.snapshotSafeArea);
  if (!Array.isArray(rawAtoms)) {
    throw new TypeError('atoms must be an array of VisualAtom');
  }
  if (!internalContext?.prevalidated) {
    for (const atom of rawAtoms) {
      validateAtomBoundsEvidence(atom);
    }
  }
  const resolvedSafeArea = resolveSafeAreaInsets(
    platform,
    viewport,
    userOptions.safeAreaInsets,
    userOptions.snapshotSafeArea,
  );

  const atoms =
    internalContext?.canonicalAtoms && internalContext.canonicalAtoms.length <= maxAtoms
      ? internalContext.canonicalAtoms
      : retainCanonicalAtoms(rawAtoms, maxAtoms);
  const atomTruncated = rawAtoms.length > maxAtoms;
  let truncatedLimit = 0;
  let candidateTruncatedQueries = 0;
  let candidateExamined = 0;
  let formTruncatedQueries = 0;
  let formExamined = 0;
  let formNodesVisited = 0;
  let formNodeTruncations = 0;
  let findingAttempts = 0;
  let findingsTruncated = false;
  const canonicalIndex = new Map<VisualAtom, number>();
  const atomById = new Map<string, VisualAtom>();
  const ancestorSets = new Map<string, Set<string>>();
  for (const [index, atom] of atoms.entries()) {
    canonicalIndex.set(atom, index);
    atomById.set(atom.id, atom);
    ancestorSets.set(atom.id, new Set(atom.ancestorAtomIds));
  }

  const findings: LayoutFinding[] = [];
  const seenKeys = new Set<string>();
  const recordedGridItems: RecordedGridMeasurement[] = [];
  let gridCandidates = 0;
  let gridSkipped = 0;

  const pushFinding = (
    rule: FindingRule,
    axis: FindingAxis,
    severity: 'error' | 'warn',
    subject: VisualAtom,
    anchor: VisualAtom,
    deltaPx: number,
    message: string,
    spacingMetrics: SpacingAnnotation,
    dedupeSuffix = '',
  ) => {
    const a = canonicalIndex.get(subject)!;
    const b = canonicalIndex.get(anchor)!;
    // Cards can anchor each other on different axes. Only merge equal signed
    // deviations for the same subject and reference, regardless of side.
    const key = rule === 'card-padding-inconsistent'
      ? `${rule}:${a}|${b}:${round2(deltaPx)}`
      : `${rule}:${Math.min(a, b)}|${Math.max(a, b)}:${dedupeSuffix}`;
    if (seenKeys.has(key)) return;
    findingAttempts++;
    if (findings.length >= MAX_SPACING_FINDINGS) {
      findingsTruncated = true;
      return;
    }
    seenKeys.add(key);
    findings.push({
      id: '',
      rule,
      axis,
      severity,
      subject,
      anchor,
      deltaPx: round2(deltaPx),
      crossRegion: subject.regionId !== anchor.regionId,
      message,
      spacingMetrics,
    });
  };

  // =========================================================================
  // Rule 1: `sibling-gap-inconsistent` (Horizontal visual rows & Vertical cols)
  // =========================================================================
  const siblingShards = new Map<string, VisualAtom[]>();
  for (const atom of atoms) {
    if (atom.kind !== 'control' && atom.kind !== 'card') continue;
    if (atom.subKind === 'label' || atom.subKind === 'nav-link') continue;
    const shardKey = `${atom.regionId}|${atom.kind}|${atom.inCardHeader ? 'h' : 'b'}|${atom.fixedOverlayGroupId ?? ''}`;
    const list = siblingShards.get(shardKey) ?? [];
    list.push(atom);
    siblingShards.set(shardKey, list);
  }

  const separators = userOptions.separators ?? [];
  const hasSeparatorBetween = (
    prevRect: BoxRect,
    nextRect: BoxRect,
    orientation: 'horizontal' | 'vertical',
  ): boolean => {
    if (separators.length === 0) return false;
    if (orientation === 'horizontal') {
      const bandTop = Math.min(prevRect.top, nextRect.top);
      const bandBot = Math.max(prevRect.bottom, nextRect.bottom);
      const minH = Math.min(prevRect.height, nextRect.height);
      for (let i = 0; i < separators.length; i++) {
        const sep = separators[i];
        if (sep.left >= prevRect.right - 2 && sep.right <= nextRect.left + 2) {
          const vOv = Math.min(bandBot, sep.bottom) - Math.max(bandTop, sep.top);
          if (vOv >= Math.min(6, Math.max(2, minH * 0.4))) return true;
        }
      }
      return false;
    }
    const bandLeft = Math.min(prevRect.left, nextRect.left);
    const bandRight = Math.max(prevRect.right, nextRect.right);
    const minW = Math.min(prevRect.width, nextRect.width);
    for (let i = 0; i < separators.length; i++) {
      const sep = separators[i];
      if (sep.top >= prevRect.bottom - 2 && sep.bottom <= nextRect.top + 2) {
        const hOv = Math.min(bandRight, sep.right) - Math.max(bandLeft, sep.left);
        if (hOv >= Math.min(12, Math.max(4, minW * 0.4))) return true;
      }
    }
    return false;
  };

  const analyzeGapRuns = (
    items: VisualAtom[],
    orientation: 'horizontal' | 'vertical',
  ) => {
    if (items.length < 2) return;
    const sorted =
      orientation === 'horizontal'
        ? [...items].sort((a, b) => a.rect.left - b.rect.left || a.rect.top - b.rect.top)
        : [...items].sort((a, b) => a.rect.top - b.rect.top || a.rect.left - b.rect.left);

    // Filter out overlapping/ancestor-related duplicates and split into contiguous gap runs (0 <= gap <= maxGroupGap)
    interface GapSeg {
      prev: VisualAtom;
      next: VisualAtom;
      gap: number;
      highlightRect: BoxRect;
    }
    const runs: GapSeg[][] = [];
    let currentRun: GapSeg[] = [];
    let prev = sorted[0];

    const limit = Math.min(sorted.length, MAX_ACTIVE_WINDOW);
    // Missing IDs alone do not split a row. If the nearest known groups
    // disagree, keep the intervening unknown stretch separate from both.
    let navBoundaries: Set<number> | undefined;
    const horizontalControls = orientation === 'horizontal' && sorted[0].kind === 'control';
    if (horizontalControls) {
      let lastKnown = -1;
      for (let i = 0; i < limit; i++) {
        if (!sorted[i].navGroupId) continue;
        if (lastKnown >= 0 && sorted[lastKnown].navGroupId !== sorted[i].navGroupId) {
          navBoundaries ??= new Set();
          navBoundaries.add(lastKnown + 1);
          navBoundaries.add(i);
        }
        lastKnown = i;
      }
    }
    const hasNavContext = (a: VisualAtom, b: VisualAtom) =>
      a.inNavContainer || b.inNavContainer || a.navGroupId || b.navGroupId;
    let tightestNavGap = Infinity;
    if (platform === 'web' && horizontalControls) {
      for (let i = 1; i < limit; i++) {
        const a = sorted[i - 1];
        const b = sorted[i];
        if (!hasNavContext(a, b) || navBoundaries?.has(i)) continue;
        const gap = b.rect.left - a.rect.right;
        if (gap >= 0) tightestNavGap = Math.min(tightestNavGap, gap);
      }
    }
    if (sorted.length > limit) {
      truncatedLimit = Math.max(truncatedLimit, MAX_ACTIVE_WINDOW);
      candidateTruncatedQueries++;
      candidateExamined += limit;
    }
    let crossedNavBoundary = false;
    for (let i = 1; i < limit; i++) {
      const cur = sorted[i];
      if (navBoundaries?.has(i)) crossedNavBoundary = true;
      if (areAncestorRelated(prev, cur, ancestorSets)) continue;
      // Break runs when control families change so input-to-input gaps aren't compared with
      // button-to-button gaps (both vertical form stacks and horizontal filter-input + action-button toolbars).
      const isControlFamilyChange =
        prev.kind === 'control' &&
        cur.kind === 'control' &&
        prev.subKind !== cur.subKind &&
        (orientation === 'vertical' ||
          prev.subKind === 'field' ||
          cur.subKind === 'field' ||
          prev.subKind === 'segmented' ||
          cur.subKind === 'segmented' ||
          prev.subKind === 'nav-link' ||
          cur.subKind === 'nav-link');
      // W3.3: Split horizontal sibling-gap runs across distinct <td> table cells
      const isTableCellBoundary =
        orientation === 'horizontal' && prev.tableCellId !== cur.tableCellId;
      const hasVisualSeparator = hasSeparatorBetween(prev.rect, cur.rect, orientation);
      const controls = prev.kind === 'control' && cur.kind === 'control';
      const groupBoundary = controls && prev.controlGroupId && cur.controlGroupId &&
        prev.controlGroupId !== cur.controlGroupId;
      const prevCardParent = prev.siblingContainerId ?? prev.directParentId;
      const curCardParent = cur.siblingContainerId ?? cur.directParentId;
      const cardParentBoundary =
        prev.kind === 'card' &&
        cur.kind === 'card' &&
        prevCardParent !== undefined &&
        curCardParent !== undefined &&
        prevCardParent !== curCardParent;
      const acrossLines = controls && (prev.wrapAxis === orientation || cur.wrapAxis === orientation);
      const splitGroup =
        groupBoundary ||
        cardParentBoundary ||
        isControlFamilyChange ||
        isTableCellBoundary ||
        crossedNavBoundary ||
        hasVisualSeparator;
      if (acrossLines || splitGroup) {
        if (currentRun.length >= 1) runs.push(currentRun);
        currentRun = [];
        crossedNavBoundary = false;
        if (splitGroup || gridStepPx === undefined || !prev.controlGroupId || !cur.controlGroupId) {
          prev = cur;
          continue;
        }
      }
      const rawGap =
        orientation === 'horizontal'
          ? cur.rect.left - prev.rect.right
          : cur.rect.top - prev.rect.bottom;

      if (rawGap < -0.5) {
        // Overlapping items do not form a gap. A line boundary still ends the chain.
        if (acrossLines) prev = cur;
        continue;
      }

      const gap = round2(Math.max(0, rawGap));
      // Without two explicit IDs, require a compact cluster and a control-sized void.
      const isNavVoid = tightestNavGap !== Infinity && (!prev.navGroupId || !cur.navGroupId) &&
        hasNavContext(prev, cur) &&
        gap >= Math.max(28, prev.rect.width, cur.rect.width, tightestNavGap * 3);
      // Gap-ratio logical group break: if a horizontal row jumps >= 3x above the previous gap
      // (and >= 28px), treat it as a separate toolbar/action cluster rather than one uniform run.
      const prevGap = currentRun.length > 0 ? currentRun[currentRun.length - 1].gap : null;
      const isLogicalGroupBreak =
        orientation === 'horizontal' &&
        prevGap !== null &&
        prevGap >= 4 &&
        gap >= 28 &&
        gap >= prevGap * 3;
      if (gap >= 0 && gap <= maxGroupGap && !isLogicalGroupBreak && !isNavVoid) {
        const highlightRect =
          orientation === 'horizontal'
            ? makeBoxRect(
                prev.rect.right,
                Math.min(prev.rect.top, cur.rect.top),
                Math.max(prev.rect.right, cur.rect.left),
                Math.max(prev.rect.bottom, cur.rect.bottom),
              )
            : makeBoxRect(
                Math.min(prev.rect.left, cur.rect.left),
                prev.rect.bottom,
                Math.max(prev.rect.right, cur.rect.right),
                Math.max(prev.rect.bottom, cur.rect.top),
              );
        const segment = { prev, next: cur, gap, highlightRect };
        // A singleton contributes to the bounded grid check but never to a peer median.
        if (acrossLines) runs.push([segment]);
        else currentRun.push(segment);
      } else {
        if (currentRun.length >= 1) runs.push(currentRun);
        currentRun = [];
      }
      prev = cur;
    }
    if (currentRun.length >= 1) runs.push(currentRun);

    for (const run of runs) {
      // Record gaps for Rule 11 (`spacing-off-grid`) even for 2-element pairs (run.length >= 1)
      if (gridStepPx !== undefined) {
        for (const seg of run) {
          gridCandidates++;
          if (recordedGridItems.length >= MAX_GRID_CHECK_ITEMS) {
            gridSkipped++;
            continue;
          }
          recordedGridItems.push({
            kind: 'gap',
            direction: orientation,
            value: seg.gap,
            subject: seg.next,
            anchor: seg.prev,
            highlightRect: seg.highlightRect,
            desc: `${orientation === 'horizontal' ? '同行' : '同列'}间距 (${seg.prev.label} ↔ ${seg.next.label})`,
          });
        }
      }

      // `sibling-gap-inconsistent` requires >= 3 items (>= 2 consecutive gaps) for a comparison baseline
      if (run.length < 2) continue;

      const gapVals = run.map((s) => s.gap);
      const med = round2(median(gapVals));
      const dirLabel = orientation === 'horizontal' ? '同行' : '同列';

      if (run.length === 2) {
        // Exactly 3 items -> 2 gaps: avoid double-flagging both gaps for the same row/col
        const diffFromMed = Math.abs(run[1].gap - med);
        if (diffFromMed >= gapMin && diffFromMed <= gapMax) {
          const outlier = run[1].gap >= run[0].gap ? run[1] : run[0];
          const delta = round2(outlier.gap - med);
          pushFinding(
            'sibling-gap-inconsistent',
            'spacing',
            Math.abs(delta) >= 5 ? 'error' : 'warn',
            outlier.next,
            outlier.prev,
            delta,
            pickLang(
              lang,
              `${dirLabel}兄弟元素间距不均匀：${outlier.prev.label} 与 ${outlier.next.label} 间距 ${outlier.gap}${unit}，偏离同组中位间距 ${med}${unit}（相邻间距序列: ${gapVals.join('/')}${unit}）`,
              `Uneven sibling gap in ${orientation === 'horizontal' ? 'row' : 'column'}: ${outlier.prev.label} ↔ ${outlier.next.label} is ${outlier.gap}${unit} vs median ${med}${unit} (gaps: ${gapVals.join('/')}${unit})`,
            ),
            {
              kind: 'gap',
              direction: orientation,
              measuredPx: outlier.gap,
              expectedPx: med,
              highlightRect: outlier.highlightRect,
              unit,
            },
            orientation,
          );
        }
      } else {
        for (const seg of run) {
          const delta = round2(seg.gap - med);
          const absDelta = Math.abs(delta);
          if (absDelta >= gapMin && absDelta <= gapMax) {
            pushFinding(
              'sibling-gap-inconsistent',
              'spacing',
              absDelta >= 5 ? 'error' : 'warn',
              seg.next,
              seg.prev,
              delta,
              pickLang(
                lang,
                `${dirLabel}兄弟元素间距不均匀：${seg.prev.label} 与 ${seg.next.label} 间距 ${seg.gap}${unit}，偏离同组中位间距 ${med}${unit}（${delta > 0 ? `+${delta}` : delta}${unit}）`,
                `Uneven sibling gap in ${orientation === 'horizontal' ? 'row' : 'column'}: ${seg.prev.label} ↔ ${seg.next.label} is ${seg.gap}${unit} vs median ${med}${unit} (${delta > 0 ? `+${delta}` : delta}${unit})`,
              ),
              {
                kind: 'gap',
                direction: orientation,
                measuredPx: seg.gap,
                expectedPx: med,
                highlightRect: seg.highlightRect,
                unit,
              },
              orientation,
            );
          }
        }
      }
    }
  };

  for (const [, shardAtoms] of siblingShards) {
    if (shardAtoms.length < 2) continue;

    // 1a. Cluster into horizontal visual rows using bounded active groups (O(N log N))
    const byTop = [...shardAtoms].sort((a, b) => a.rect.top - b.rect.top || a.rect.left - b.rect.left);
    const activeRows: Array<{ items: VisualAtom[]; maxBottom: number; ref: VisualAtom }> = [];
    const completedRows: VisualAtom[][] = [];

    for (const cur of byTop) {
      let placed = false;
      for (let i = activeRows.length - 1; i >= 0; i--) {
        const row = activeRows[i];
        if (row.maxBottom < cur.rect.top) {
          if (row.items.length >= 2) completedRows.push(row.items);
          activeRows.splice(i, 1);
          continue;
        }
        const vOv = verticalOverlap(row.ref, cur);
        const minH = Math.min(row.ref.rect.height, cur.rect.height);
        if (minH > 0 && vOv >= minH * 0.5 && !areAncestorRelated(row.ref, cur, ancestorSets)) {
          row.items.push(cur);
          if (cur.rect.bottom > row.maxBottom) row.maxBottom = cur.rect.bottom;
          placed = true;
          break;
        }
      }
      if (!placed) {
        if (activeRows.length >= MAX_ACTIVE_WINDOW) {
          truncatedLimit = Math.max(truncatedLimit, MAX_ACTIVE_WINDOW);
          candidateTruncatedQueries++;
          candidateExamined += activeRows.length;
          const evicted = activeRows.shift();
          if (evicted && evicted.items.length >= 2) completedRows.push(evicted.items);
        }
        activeRows.push({ items: [cur], maxBottom: cur.rect.bottom, ref: cur });
      }
    }
    for (const row of activeRows) {
      if (row.items.length >= 2) completedRows.push(row.items);
    }
    for (const rowItems of completedRows) {
      analyzeGapRuns(rowItems, 'horizontal');
    }

    // 1b. Cluster into vertical visual columns using bounded active groups (O(N log N))
    const byLeft = [...shardAtoms].sort((a, b) => a.rect.left - b.rect.left || a.rect.top - b.rect.top);
    const activeCols: Array<{ items: VisualAtom[]; maxRight: number; ref: VisualAtom }> = [];
    const completedCols: VisualAtom[][] = [];

    for (const cur of byLeft) {
      let placed = false;
      for (let i = activeCols.length - 1; i >= 0; i--) {
        const col = activeCols[i];
        if (col.maxRight < cur.rect.left) {
          if (col.items.length >= 2) completedCols.push(col.items);
          activeCols.splice(i, 1);
          continue;
        }
        const hOv = horizontalOverlap(col.ref, cur);
        const minW = Math.min(col.ref.rect.width, cur.rect.width);
        if (minW > 0 && hOv >= minW * 0.5 && !areAncestorRelated(col.ref, cur, ancestorSets)) {
          col.items.push(cur);
          if (cur.rect.right > col.maxRight) col.maxRight = cur.rect.right;
          placed = true;
          break;
        }
      }
      if (!placed) {
        if (activeCols.length >= MAX_ACTIVE_WINDOW) {
          truncatedLimit = Math.max(truncatedLimit, MAX_ACTIVE_WINDOW);
          candidateTruncatedQueries++;
          candidateExamined += activeCols.length;
          const evicted = activeCols.shift();
          if (evicted && evicted.items.length >= 2) completedCols.push(evicted.items);
        }
        activeCols.push({ items: [cur], maxRight: cur.rect.right, ref: cur });
      }
    }
    for (const col of activeCols) {
      if (col.items.length >= 2) completedCols.push(col.items);
    }
    for (const colItems of completedCols) {
      analyzeGapRuns(colItems, 'vertical');
    }
  }

  // =========================================================================
  // Rule 2: `card-padding-asymmetry` & `card-padding-inconsistent`
  // + Rule 8 (Geometric): `content-clipped-or-overflow`
  // =========================================================================
  const cardChildren = new Map<string, VisualAtom[]>();
  const cardAtoms: VisualAtom[] = [];
  const cardDepthById = new Map<string, number>();
  for (const atom of atoms) {
    if (atom.kind === 'card') {
      cardAtoms.push(atom);
      let depth = 0;
      for (const ancId of atom.ancestorAtomIds) {
        if (ancId !== atom.id && atomById.get(ancId)?.kind === 'card') depth++;
      }
      cardDepthById.set(atom.id, depth);
    }
  }

  for (const child of atoms) {
    if (child.ancestorAtomIds.length === 0) continue;
    let overflowReported = false;
    let nearestCard: VisualAtom | null = null;
    let nearestCardDepth = -1;
    let nearestCardArea = Number.POSITIVE_INFINITY;

    for (const ancId of child.ancestorAtomIds) {
      const parent = atomById.get(ancId);
      if (!parent || parent.id === child.id) continue;

      const overRight = round2(child.rect.right - parent.rect.right);
      const overLeft = round2(parent.rect.left - child.rect.left);
      const overBottom = round2(child.rect.bottom - parent.rect.bottom);
      const overTop = round2(parent.rect.top - child.rect.top);
      const maxOver = Math.max(overRight, overLeft, overBottom, overTop);

      if (maxOver > 1.5 && !child.insideScrollWrapper) {
        // Exempt small negative-margin transparent icon hit-target extensions inside a borderless,
        // non-clipping parent control (e.g. sidebar collapse chevron protruding into an open gutter).
        // Never exempt when the parent clips overflow or the child's visibleRect is actually clipped.
        const childActuallyClipped =
          child.visibleRect !== undefined &&
          ((overRight > 1.5 && child.rect.right - child.visibleRect.right > 1.5) ||
            (overLeft > 1.5 && child.visibleRect.left - child.rect.left > 1.5) ||
            (overBottom > 1.5 && child.rect.bottom - child.visibleRect.bottom > 1.5) ||
            (overTop > 1.5 && child.visibleRect.top - child.rect.top > 1.5));
        const isTransparentIconHitExtension =
          child.hasDistinctSurface === false &&
          child.controlTag === 'icon-button' &&
          parent.kind === 'control' &&
          parent.hasDistinctSurface === false &&
          parent.clipsOverflow !== true &&
          !childActuallyClipped &&
          maxOver <= 12;
        if (!overflowReported && !isTransparentIconHitExtension) {
          overflowReported = true;
          let direction: 'right' | 'left' | 'bottom' | 'top' = 'right';
          let highlightRect: BoxRect;
          if (overRight === maxOver) {
            direction = 'right';
            highlightRect = makeBoxRect(parent.rect.right, child.rect.top, child.rect.right, child.rect.bottom);
          } else if (overLeft === maxOver) {
            direction = 'left';
            highlightRect = makeBoxRect(child.rect.left, child.rect.top, parent.rect.left, child.rect.bottom);
          } else if (overBottom === maxOver) {
            direction = 'bottom';
            highlightRect = makeBoxRect(child.rect.left, parent.rect.bottom, child.rect.right, child.rect.bottom);
          } else {
            direction = 'top';
            highlightRect = makeBoxRect(child.rect.left, child.rect.top, child.rect.right, parent.rect.top);
          }
          const dirText =
            direction === 'right'
              ? '右侧'
              : direction === 'left'
                ? '左侧'
                : direction === 'bottom'
                  ? '底部'
                  : '顶部';
          pushFinding(
            'content-clipped-or-overflow',
            'spacing',
            'error',
            child,
            parent,
            maxOver,
            pickLang(
              lang,
              `子元素越界溢出容器：${child.label} 超出父容器 ${parent.label} ${dirText} ${maxOver}${unit}`,
              `Child overflows parent bounds: ${child.label} extends ${maxOver}${unit} past ${parent.label} (${direction})`,
            ),
            {
              kind: 'overflow',
              direction,
              measuredPx: maxOver,
              expectedPx: 0,
              highlightRect,
              unit,
            },
            direction,
          );
        }
        // Out-of-bounds child excluded from card padding stats
        continue;
      }

      // Attribute each atom ONLY to its nearest enclosing card ancestor (deepest card depth, then smallest area)
      if (parent.kind === 'card') {
        const depth = cardDepthById.get(parent.id) ?? 0;
        const area = parent.rect.width * parent.rect.height;
        if (depth > nearestCardDepth || (depth === nearestCardDepth && area < nearestCardArea)) {
          nearestCard = parent;
          nearestCardDepth = depth;
          nearestCardArea = area;
        }
      }
    }

    if (nearestCard) {
      const list = cardChildren.get(nearestCard.id) ?? [];
      list.push(child);
      cardChildren.set(nearestCard.id, list);
    }
  }

  interface CardPaddingStat {
    readonly card: VisualAtom;
    readonly depth: number;
    readonly padLeft: number;
    readonly padRight: number;
    readonly padTop: number;
    readonly padBottom: number;
    readonly leftBand: BoxRect;
    readonly rightBand: BoxRect;
    readonly topBand: BoxRect;
    readonly bottomBand: BoxRect;
    readonly stretchMatchedRow: boolean;
  }
  const cardPaddings: CardPaddingStat[] = [];

  for (const card of cardAtoms) {
    const children = cardChildren.get(card.id) ?? [];
    const cb = card.contentBounds;

    let minLeft = cb ? cb.left : Number.POSITIVE_INFINITY;
    let maxRight = cb ? cb.right : Number.NEGATIVE_INFINITY;
    let minTop = cb ? cb.top : Number.POSITIVE_INFINITY;
    let maxBottom = cb ? cb.bottom : Number.NEGATIVE_INFINITY;

    for (const ch of children) {
      if (ch.isUnpaintedOverlay) continue;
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
    // Detect equal-height CSS Grid / Flexbox stretching: either a side-by-side peer sharing exact
    // top & bottom OR an explicit flex/grid stretched card naturally has extra bottom slack when holding fewer rows.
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

    // Record card paddings in [4, 48] for Rule 11 (`spacing-off-grid`)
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
        gridCandidates++;
        if (s.val >= 4 && s.val <= 48) {
          if (recordedGridItems.length >= MAX_GRID_CHECK_ITEMS) {
            gridSkipped++;
            continue;
          }
          recordedGridItems.push({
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
    // Strict guard: BOTH padLeft and padRight in [4, 48] to avoid flagging left-aligned short content + wide empty right space.
    // Exempt nested indented sidebar submenus / trees / listboxes whose left padding reflects hierarchical indentation.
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
        pushFinding(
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
    // Exempt extra bottom space on equal-height stretched grid cards (still catches cramped bottom < padTop!).
    const isStretchedBottomSpace = stretchMatchedRow && padBottom > padTop && padTop >= 4;
    const bothVertInBand = padTop >= 4 && padBottom >= 4 && padTop <= 48 && padBottom <= 48 && !isStretchedBottomSpace;
    const oneVertCramped =
      (padTop < 4 && padBottom >= 10 && padBottom <= 48) ||
      (padBottom < 4 && padTop >= 10 && padTop <= 48);
    if (!card.hasFlushTopMedia && (bothVertInBand || oneVertCramped)) {
      const vDiff = round2(padTop - padBottom);
      const absVDiff = Math.abs(vDiff);
      if (oneVertCramped || (absVDiff >= 3 && absVDiff <= 24)) {
        pushFinding(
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

  // Rule 2b: Cross-card padding inconsistency (`left`, `top`, `right`, `bottom` across >= 2 peer cards at same depth)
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
      if (side === 'bottom' && s.stretchMatchedRow && s.padBottom > s.padTop && s.padTop >= 4) {
        continue;
      }
      const v = getVal(s);
      if (v < 4 || v > 48) continue;
      // Separate docked sidebar/complementary widgets (`<aside>`) and fixed overlay banners from main content cards
      // Do not mix passive content surfaces with interactive panels.
      const interactive = cardChildren.get(s.card.id)?.some(child =>
        child.kind === 'control' && child.subKind !== 'label' && child.subKind !== 'pill');
      const tierKey = `${interactive ? 'interactive' : 'content'}|${s.depth}|${s.card.inAsideContainer ? 'aside' : 'main'}|${s.card.fixedOverlayGroupId ?? ''}`;
      const list = byTier.get(tierKey) ?? [];
      list.push(s);
      byTier.set(tierKey, list);
    }

    const sideLabelZh =
      side === 'left' ? '左内边距' : side === 'top' ? '上内边距' : side === 'right' ? '右内边距' : '下内边距';

    for (const [, eligible] of byTier) {
      if (eligible.length < 2) continue;

      const vals = eligible.map(getVal);
      const med = round2(median(vals));
      const sameScale = (a: CardPaddingStat, b: CardPaddingStat): boolean => {
        const wMin = Math.min(a.card.rect.width, b.card.rect.width);
        const wMax = Math.max(a.card.rect.width, b.card.rect.width);
        // Sidebar mini-widgets (<260px) vs wide main panel cards (>=600px) belong to different card tiers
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
          pushFinding(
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

      // Pick closest-to-median card as reference anchor
      const anchorStat = [...eligible].sort((a, b) => {
        const da = Math.abs(getVal(a) - med);
        const db = Math.abs(getVal(b) - med);
        return da - db;
      })[0];

      for (const cur of eligible) {
        if (cur.card.id === anchorStat.card.id) continue;
        if (areAncestorRelated(cur.card, anchorStat.card, ancestorSets) || !sameScale(cur, anchorStat)) continue;
        const val = getVal(cur);
        const delta = round2(val - med);
        const absDelta = Math.abs(delta);
        if (absDelta >= 2.5 && absDelta <= 16) {
          pushFinding(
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

  // =========================================================================
  // Rule 3: `viewport-margin-asymmetry` (Page left vs right safe margins)
  // Exempt layouts with a docked full-height sidebar where viewport L/R margins are asymmetric by design.
  // W2-F7: Never mix page-header atoms with body atoms, exclude borderless small corner icon hit targets,
  // sidebar (`inAsideContainer`) / form labels / nav links, and guard sparse heading-only multi-column feeds.
  // =========================================================================
  const isViewportMarginCandidate = (a: VisualAtom): boolean => {
    if (a.rect.left < 0 || a.rect.right > viewport.width + 0.5 || a.rect.width < 20) return false;
    if (a.inAsideContainer === true) return false;
    if (a.fixedOverlayGroupId !== undefined) return false;
    if (a.subKind === 'label' || a.subKind === 'nav-link') return false;
    if (
      a.kind === 'control' &&
      a.hasDistinctSurface === false &&
      (a.controlTag === 'icon-button' || (a.rect.width <= 44 && a.rect.height <= 44))
    ) {
      return false;
    }
    return true;
  };
  const allViewportX = userOptions.hasDockedSidebar ? [] : atoms.filter(isViewportMarginCandidate);
  const bodyViewportX = allViewportX.filter((a) => a.inPageHeader !== true);
  const headerViewportX = allViewportX.filter((a) => a.inPageHeader === true);
  const evaluateMarginBand = (bandAtoms: readonly VisualAtom[]): boolean => {
    if (bandAtoms.length === 0) return false;
    const wideContainers = bandAtoms.filter(
      (a) => (a.kind === 'card' || a.kind === 'table') && a.rect.width >= viewport.width * 0.5,
    );
    const pool = wideContainers.length > 0 ? wideContainers : bandAtoms;
    let leftMost = pool[0];
    let rightMost = pool[0];
    for (const a of pool) {
      if (a.rect.left < leftMost.rect.left) leftMost = a;
      if (a.rect.right > rightMost.rect.right) rightMost = a;
    }
    const sameRow =
      verticalOverlap(leftMost, rightMost) >=
      Math.min(leftMost.rect.height, rightMost.rect.height) * 0.5;
    const pair = sameRow
      ? undefined
      : findTiedMarginPair(pool, leftMost.rect.left, rightMost.rect.right);
    if (pair) {
      leftMost = pair.left;
      rightMost = pair.right;
    }
    // Independent regions can still describe one layout via wide containers,
    // a shared parent, a common visual row or recurring outer edges.
    const edgeRepeats = (atom: VisualAtom, edge: 'left' | 'right') =>
      pool.some(
        (a) => a.regionId !== atom.regionId && Math.abs(a.rect[edge] - atom.rect[edge]) <= 0.5,
      );
    const sharedLayout =
      wideContainers.length > 0 ||
      sameRow ||
      pair !== undefined ||
      (edgeRepeats(leftMost, 'left') && edgeRepeats(rightMost, 'right'));
    if (!sharedLayout) {
      // A lone outlying action must not supply the opposite edge of the body.
      // Measure the widest single region, retaining canonical order on ties.
      const regions = new Map<string, { left: VisualAtom; right: VisualAtom }>();
      for (const a of pool) {
        const bounds = regions.get(a.regionId);
        if (!bounds) {
          regions.set(a.regionId, { left: a, right: a });
          continue;
        }
        if (a.rect.left < bounds.left.rect.left) bounds.left = a;
        if (a.rect.right > bounds.right.rect.right) bounds.right = a;
      }
      let widest = 0;
      for (const { left, right } of regions.values()) {
        const span = right.rect.right - left.rect.left;
        if (span > widest) {
          widest = span;
          leftMost = left;
          rightMost = right;
        }
      }
    }
    if (Boolean(leftMost.inPageHeader) !== Boolean(rightMost.inPageHeader)) {
      return false;
    }
    const contentSpan = rightMost.rect.right - leftMost.rect.left;
    const leftMargin = round2(Math.max(0, leftMost.rect.left));
    const rightMargin = round2(Math.max(0, viewport.width - rightMost.rect.right));
    const marginDiff = round2(leftMargin - rightMargin);
    const absMarginDiff = Math.abs(marginDiff);

    // Multi-column / sparse middle-column guard: when no wide container exists and measured outer
    // margins are wide (>= 32px, typical of unextracted left vote/nav or right meta columns),
    // require either >= 10 body atoms with mixed-kind edge support or non-heading multi-kind support
    // on both edges so a middle column of headings isn't mistaken for viewport margins.
    if (wideContainers.length === 0 && (leftMargin >= 32 || rightMargin >= 32)) {
      const leftKinds = new Set<string>();
      const rightKinds = new Set<string>();
      for (const a of pool) {
        if (Math.abs(a.rect.left - leftMost.rect.left) <= 2) leftKinds.add(a.kind);
        if (Math.abs(a.rect.right - rightMost.rect.right) <= 2) rightKinds.add(a.kind);
      }
      const sparseOrHeadingOnly =
        pool.length < 10 || (leftMost.kind === 'heading' && rightMost.kind === 'heading');
      if (sparseOrHeadingOnly && (leftKinds.size < 2 || rightKinds.size < 2)) {
        return false;
      }
    }

    if (
      contentSpan >= viewport.width * 0.5 &&
      leftMargin >= 4 &&
      leftMargin <= 80 &&
      rightMargin >= 4 &&
      rightMargin <= 80 &&
      absMarginDiff >= 2.5 &&
      absMarginDiff <= 20
    ) {
      const bandTop = Math.min(leftMost.rect.top, rightMost.rect.top);
      const bandBottom = Math.max(leftMost.rect.bottom, rightMost.rect.bottom);
      pushFinding(
        'viewport-margin-asymmetry',
        'spacing',
        absMarginDiff >= 6 ? 'error' : 'warn',
        rightMost,
        leftMost,
        marginDiff,
        pickLang(
          lang,
          `页面左右安全边距不对称：左边距 ${leftMargin}${unit} vs 右边距 ${rightMargin}${unit}（差 ${absMarginDiff}${unit}）`,
          `Asymmetric viewport margins: left ${leftMargin}${unit} vs right ${rightMargin}${unit} (Δ ${absMarginDiff}${unit})`,
        ),
        {
          kind: 'margin',
          direction: 'horizontal',
          measuredPx: rightMargin,
          expectedPx: leftMargin,
          highlightRect: makeBoxRect(rightMost.rect.right, bandTop, viewport.width, bandBottom),
          secondaryRect: makeBoxRect(0, bandTop, leftMost.rect.left, bandBottom),
          unit,
        },
        'viewport-lr',
      );
      return true;
    }
    return contentSpan >= viewport.width * 0.5;
  };

  if (bodyViewportX.length > 0) {
    const bodyEvaluated = evaluateMarginBand(bodyViewportX);
    if (!bodyEvaluated && headerViewportX.length >= 2) {
      evaluateMarginBand(headerViewportX);
    }
  } else if (headerViewportX.length >= 2) {
    evaluateMarginBand(headerViewportX);
  }

  // =========================================================================
  // Rule 3b (P0): `viewport-edge-flush` (Content card/table/control touching
  // left or right viewport boundary with 0..1.5px breathing room)
  // =========================================================================
  const isEdgeDockedOverlayLayer = userOptions.layerKind === 'drawer' || userOptions.layerKind === 'sheet';
  if (viewport.width >= 320 && !isEdgeDockedOverlayLayer) {
    for (const atom of atoms) {
      if (findings.length >= MAX_SPACING_FINDINGS) {
        findingsTruncated = true;
        break;
      }
      if (atom.ancestorAtomIds.length > 0) continue;
      if (atom.isMainWorkspaceCanvas) continue;
      if (atom.fixedOverlayGroupId !== undefined) continue;
      if (atom.inDockedSidePanel === true) continue;
      if (atom.subKind === 'nav-link') continue;
      if (isInsideNavContainer(atom, atomById)) continue;
      if (atom.inPageHeader === true && atom.kind === 'control') continue;
      // W4-6: Side-fixed/sticky vertical quick-tab dock (`>= 2` vertically stacked non-field controls
      // flush against the same left/right viewport edge, e.g. university/portal quick-access tabs).
      if (
        atom.isSideFixedEdgeTab === true &&
        atom.kind === 'control' &&
        atom.subKind !== 'field'
      ) {
        const isFlushLeft = atom.rect.left >= 0 && atom.rect.left <= 1.5;
        const isFlushRight =
          viewport.width - atom.rect.right >= 0 && viewport.width - atom.rect.right <= 1.5;
        const hasVerticalEdgeTabPeer =
          (isFlushLeft || isFlushRight) &&
          atoms.some(
            (peer) =>
              peer.id !== atom.id &&
              peer.isSideFixedEdgeTab === true &&
              peer.kind === 'control' &&
              peer.subKind !== 'field' &&
              verticalOverlap(peer, atom) <= 4 &&
              (isFlushLeft
                ? peer.rect.left >= 0 && peer.rect.left <= 1.5
                : viewport.width - peer.rect.right >= 0 &&
                  viewport.width - peer.rect.right <= 1.5),
          );
        if (hasVerticalEdgeTabPeer) continue;
      }
      // Top-bar corner menu/drawer icon slot (e.g. 48x48 flush corner button in a non-semantic <div> top bar)
      if (
        atom.kind === 'control' &&
        atom.rect.top <= 16 &&
        atom.rect.bottom <= 72 &&
        atom.rect.width <= 64 &&
        atom.rect.height <= 64
      ) {
        continue;
      }
      // W3-6: Edge-docked carousel navigation arrows (`prev`/`next`/arrow icon controls or symmetric
      // left+right compact edge buttons positioned below the top bar) are intentionally flush to viewport edges.
      // Strictly excludes `field` (preserving topbar search box TP-6) and wide/non-carousel buttons.
      if (
        atom.kind === 'control' &&
        (atom.subKind === 'button' || atom.subKind === 'pill') &&
        atom.rect.top >= 100 &&
        atom.rect.width <= 72 &&
        atom.rect.height <= 96
      ) {
        const edgeMeta = `${atom.label} ${atom.text ?? ''} ${atom.selector}`.trim();
        const trimmedText = (atom.text ?? '').trim();
        const isArrowControl =
          /\b(prev|previous|next|arrow|chevron|carousel|slide|slick|swiper|keyboard_arrow|navigate_before|navigate_next)\b/i.test(
            edgeMeta,
          ) || /^[‹›«»←→◀▶<>]$/.test(trimmedText);
        const isOnLeft = atom.rect.left >= 0 && atom.rect.left <= 1.5;
        const isOnRight =
          viewport.width - atom.rect.right >= 0 && viewport.width - atom.rect.right <= 1.5;
        const hasSymmetricEdgePartner =
          (isOnLeft || isOnRight) &&
          (atom.controlTag === 'icon-button' || (atom.rect.width <= 64 && atom.rect.height <= 80)) &&
          atoms.some(
            (peer) =>
              peer.id !== atom.id &&
              peer.kind === 'control' &&
              (peer.subKind === 'button' || peer.subKind === 'pill') &&
              peer.rect.width <= 72 &&
              peer.rect.height <= 96 &&
              Math.abs(peer.rect.top - atom.rect.top) <= 8 &&
              Math.abs(peer.rect.height - atom.rect.height) <= 8 &&
              (isOnLeft
                ? viewport.width - peer.rect.right >= 0 && viewport.width - peer.rect.right <= 1.5
                : peer.rect.left >= 0 && peer.rect.left <= 1.5),
          );
        if (isArrowControl || hasSymmetricEdgePartner) {
          continue;
        }
      }
      if (atom.kind !== 'card' && atom.kind !== 'table' && atom.kind !== 'control') continue;
      // Skip full-bleed headers/banners (>= 95% width) and narrow full-height sidebars/drawers (>= 65% height & <= 35% width)
      if (atom.rect.width >= viewport.width * 0.95) continue;
      if (
        atom.rect.height >= viewport.height * 0.65 &&
        atom.rect.width <= Math.min(420, viewport.width * 0.35)
      ) {
        continue;
      }
      if (atom.rect.width < 40 || atom.rect.height < 20) continue;

      const leftEdgeDist = round2(atom.rect.left);
      const rightEdgeDist = round2(viewport.width - atom.rect.right);
      if (leftEdgeDist >= 0 && leftEdgeDist <= 1.5 && atom.rect.right <= viewport.width + 0.5) {
        pushFinding(
          'viewport-edge-flush',
          'spacing',
          'warn',
          atom,
          atom,
          leftEdgeDist,
          pickLang(
            lang,
            `元素紧贴视口左边缘无呼吸留白：${atom.label} 距视口左侧仅 ${leftEdgeDist}${unit}（建议 >= 8${unit}）`,
            `Element flush against left viewport edge: ${atom.label} is only ${leftEdgeDist}${unit} from viewport left (recommended >= 8${unit})`,
          ),
          {
            kind: 'margin',
            direction: 'left',
            measuredPx: leftEdgeDist,
            expectedPx: 8,
            highlightRect: makeBoxRect(0, atom.rect.top, Math.max(4, atom.rect.left), atom.rect.bottom),
            unit,
          },
          'vp-flush-left',
        );
      } else if (rightEdgeDist >= 0 && rightEdgeDist <= 1.5 && atom.rect.left >= -0.5) {
        pushFinding(
          'viewport-edge-flush',
          'spacing',
          'warn',
          atom,
          atom,
          rightEdgeDist,
          pickLang(
            lang,
            `元素紧贴视口右边缘无呼吸留白：${atom.label} 距视口右侧仅 ${rightEdgeDist}${unit}（建议 >= 8${unit}）`,
            `Element flush against right viewport edge: ${atom.label} is only ${rightEdgeDist}${unit} from viewport right (recommended >= 8${unit})`,
          ),
          {
            kind: 'margin',
            direction: 'right',
            measuredPx: rightEdgeDist,
            expectedPx: 8,
            highlightRect: makeBoxRect(
              Math.min(viewport.width - 4, atom.rect.right),
              atom.rect.top,
              viewport.width,
              atom.rect.bottom,
            ),
            unit,
          },
          'vp-flush-right',
        );
      }
    }
  }

  // =========================================================================
  // Rule 3c (W2-F0): Right-edge viewport clipping for non-scrollable navigation links
  // Catches top-bar nav items (e.g. mobile "Login" -> "Logi") extending past viewport right edge
  // even when header/body hides overflow so `horizontal-page-overflow` does not fire.
  // =========================================================================
  if (viewport.width >= 200 && !isEdgeDockedOverlayLayer) {
    for (const atom of atoms) {
      if (findings.length >= MAX_SPACING_FINDINGS) {
        findingsTruncated = true;
        break;
      }
      if (atom.subKind !== 'nav-link' || atom.insideScrollWrapper) continue;
      if (atom.rect.top < -1 || atom.rect.bottom > viewport.height + 1) continue;
      if (atom.rect.left >= 0 && atom.rect.left < viewport.width - 4 && atom.rect.right > viewport.width + 2) {
        const overflowPx = round2(atom.rect.right - viewport.width);
        pushFinding(
          'content-clipped-or-overflow',
          'spacing',
          overflowPx >= 4 ? 'error' : 'warn',
          atom,
          atom,
          overflowPx,
          pickLang(
            lang,
            `导航链接超出视口右边缘被裁切：${atom.label} 右缘超出视口 ${overflowPx}${unit}`,
            `Navigation link clipped past right viewport edge: ${atom.label} protrudes ${overflowPx}${unit} beyond viewport`,
          ),
          {
            kind: 'overflow',
            direction: 'right',
            measuredPx: overflowPx,
            expectedPx: 0,
            highlightRect: makeBoxRect(
              Math.max(atom.rect.left, viewport.width - 8),
              atom.rect.top,
              viewport.width,
              atom.rect.bottom,
            ),
            unit,
          },
          'nav-vp-clip-r',
        );
      }
    }
  }
  // =========================================================================
  // Shared frame-level STR R-Tree (`buildFrameAtomSpatialIndex`)
  // Built once per frame (or reused from pipeline) and queried with role predicates
  // across collision, block-gap, and heading-proximity rules.
  // =========================================================================
  const frameAtomIndex =
    atoms.length >= 2
      ? (internalContext?.sharedAtomIndex ?? buildFrameAtomSpatialIndex(atoms))
      : null;

  // =========================================================================
  // Rule 7: `element-overlap` & `element-crowded`
  // Two-phase game-engine collision pipeline:
  //   Broad Phase:  STR-packed static R-Tree (`buildSpatialIndex`, O(N log N), scale-invariant)
  //   Narrow Phase: Exact OBB + SAT (`obbIntersects`) for CSS rotated/skewed quads + AABB fast path
  // =========================================================================
  const collisionCandidates: Array<{ readonly atom: VisualAtom; readonly idx: number }> = [];
  for (let idx = 0; idx < atoms.length; idx++) {
    const atom = atoms[idx];
    if (atom.kind === 'control' || atom.kind === 'heading') {
      collisionCandidates.push({ atom, idx });
    }
  }

  if (collisionCandidates.length >= 2 && frameAtomIndex) {
    const isCollisionEntry = (entry: FrameAtomIndexEntry): boolean => entry.isCollision;

    for (let c = 0; c < collisionCandidates.length; c++) {
      if (findings.length >= MAX_SPACING_FINDINGS) {
        findingsTruncated = true;
        break;
      }
      const { atom: cur, idx: curIdx } = collisionCandidates[c];
      const curBounds = resolveSpatialBounds(cur);
      // Expand query by 2px horizontally to capture both overlapping and 0..2px crowded peers
      const nearbyQuery = frameAtomIndex.queryRectWithStats(
        curBounds.minX - 2,
        curBounds.minY,
        curBounds.maxX + 2,
        curBounds.maxY,
        MAX_COMPARISONS_PER_ATOM + 1,
        isCollisionEntry,
      );
      candidateExamined += nearbyQuery.examined;
      if (nearbyQuery.truncated) {
        truncatedLimit = Math.max(truncatedLimit, MAX_COMPARISONS_PER_ATOM);
        candidateTruncatedQueries++;
      }
      const nearby = nearbyQuery.values;

      for (let i = 0; i < nearby.length; i++) {
        const entry = nearby[i];
        // Canonical unordered pair ordering prevents duplicate comparisons
        if (entry.idx <= curIdx) continue;
        const peer = entry.atom;

        if (areAncestorRelated(cur, peer, ancestorSets)) continue;
        // W4-2: Isolate non-dialog fixed overlay banners / onboarding backdrops from base page flow,
        // while preserving collisions between floating widgets (e.g. FAB vs Cookie CTA or two overlays).
        const curOverlay = cur.fixedOverlayGroupId ?? '';
        const peerOverlay = peer.fixedOverlayGroupId ?? '';
        const diffFixedOverlay = curOverlay !== peerOverlay;
        const isFloatingPairCollision =
          (cur.isFloatingTool && peer.isFloatingTool) ||
          (cur.isFloatingTool && peerOverlay !== '') ||
          (peer.isFloatingTool && curOverlay !== '') ||
          (diffFixedOverlay && curOverlay !== '' && peerOverlay !== '');
        if ((cur.isFloatingTool || peer.isFloatingTool) && !isFloatingPairCollision) continue;
        if (diffFixedOverlay && !isFloatingPairCollision) continue;
        if (cur.subKind === 'segmented' || peer.subKind === 'segmented') continue;
        // W2-F1a / W3-7 / W4-3: Exempt embedded form adornments/steppers, dismissible close buttons,
        // associated `<label>`/`<input>` pairs, and compound seam swap (`⇄`) buttons.
        if (
          (cur.embeddedInFieldId !== undefined && cur.embeddedInFieldId === peer.id) ||
          (peer.embeddedInFieldId !== undefined && peer.embeddedInFieldId === cur.id) ||
          (cur.embeddedInControlId !== undefined && cur.embeddedInControlId === peer.id) ||
          (peer.embeddedInControlId !== undefined && peer.embeddedInControlId === cur.id) ||
          (cur.associatedControlId !== undefined && cur.associatedControlId === peer.id) ||
          (peer.associatedControlId !== undefined && peer.associatedControlId === cur.id) ||
          cur.compoundExemptIds?.includes(peer.id) ||
          peer.compoundExemptIds?.includes(cur.id)
        ) {
          continue;
        }
        // W2.2: Exempt sticky vs non-sticky cells scrolling underneath pinned columns in the same table/row
        if (
          cur.inTableBodyCell &&
          peer.inTableBodyCell &&
          Boolean(cur.inStickyTableCell) !== Boolean(peer.inStickyTableCell)
        ) {
          const sameTableOrRow =
            cur.regionId === peer.regionId ||
            cur.ancestorAtomIds.some((aid) => {
              const anc = atomById.get(aid);
              return anc?.kind === 'table' && ancestorSets.get(peer.id)?.has(aid);
            });
          if (sameTableOrRow) continue;
        }

        const ox = horizontalOverlap(cur, peer);
        const oy = verticalOverlap(cur, peer);

        if (ox >= 2 && oy >= 2 && ox * oy >= 8) {
          // Narrow-phase OBB + SAT verification eliminates false collisions on rotated/skewed AABBs
          // W2-F1b / W4-3: For headings and surfaceless two-row nav-link pairs with extracted visible
          // `textLineRects`, verify actual collision against rendered text lines rather than empty padding boxes.
          const bothSurfacelessNavLinks =
            cur.subKind === 'nav-link' &&
            cur.hasDistinctSurface === false &&
            peer.subKind === 'nav-link' &&
            peer.hasDistinctSurface === false;
          const bothSurfacelessIconButtons =
            cur.controlTag === 'icon-button' &&
            cur.hasDistinctSurface === false &&
            peer.controlTag === 'icon-button' &&
            peer.hasDistinctSurface === false;
          const curHasLines =
            (cur.kind === 'heading' || bothSurfacelessNavLinks || bothSurfacelessIconButtons) &&
            cur.textLineRects !== undefined &&
            cur.textLineRects.length > 0;
          const peerHasLines =
            (peer.kind === 'heading' || bothSurfacelessNavLinks || bothSurfacelessIconButtons) &&
            peer.textLineRects !== undefined &&
            peer.textLineRects.length > 0;

          let hitOx = ox;
          let hitOy = oy;
          let hitPenetration = 0;
          let overlapRect: BoxRect | null = null;

          if (curHasLines || peerHasLines) {
            const curRects = curHasLines ? cur.textLineRects! : [cur.rect];
            const peerRects = peerHasLines ? peer.textLineRects! : [peer.rect];
            let bestArea = 0;
            for (let ai = 0; ai < curRects.length; ai++) {
              const ra = curRects[ai];
              for (let bi = 0; bi < peerRects.length; bi++) {
                const rb = peerRects[bi];
                const lOx = Math.min(ra.right, rb.right) - Math.max(ra.left, rb.left);
                const lOy = Math.min(ra.bottom, rb.bottom) - Math.max(ra.top, rb.top);
                if (lOx >= 2 && lOy >= 2 && lOx * lOy >= 8) {
                  const sat = obbIntersects(
                    ra,
                    curHasLines ? undefined : cur.orientedQuad,
                    rb,
                    peerHasLines ? undefined : peer.orientedQuad,
                  );
                  if (sat.intersects && sat.penetrationDepth >= 2 && lOx * lOy > bestArea) {
                    bestArea = lOx * lOy;
                    hitOx = lOx;
                    hitOy = lOy;
                    hitPenetration = sat.penetrationDepth;
                    overlapRect = makeBoxRect(
                      Math.max(ra.left, rb.left),
                      Math.max(ra.top, rb.top),
                      Math.min(ra.right, rb.right),
                      Math.min(ra.bottom, rb.bottom),
                    );
                  }
                }
              }
            }
            if (!overlapRect) {
              continue;
            }
          } else {
            const sat = obbIntersects(cur.rect, cur.orientedQuad, peer.rect, peer.orientedQuad);
            if (!sat.intersects || sat.penetrationDepth < 2) {
              continue;
            }
            hitPenetration = sat.penetrationDepth;
            const interLeft = Math.max(cur.rect.left, peer.rect.left);
            const interTop = Math.max(cur.rect.top, peer.rect.top);
            const interRight = Math.min(cur.rect.right, peer.rect.right);
            const interBottom = Math.min(cur.rect.bottom, peer.rect.bottom);
            overlapRect = makeBoxRect(interLeft, interTop, interRight, interBottom);
          }
          const minOverlapDim = round2(hitPenetration);
          const [anchorAtom, subjectAtom] =
            cur.rect.top < peer.rect.top ||
            (cur.rect.top === peer.rect.top && cur.rect.left <= peer.rect.left)
              ? [cur, peer]
              : [peer, cur];
          pushFinding(
            'element-overlap',
            'spacing',
            'error',
            subjectAtom,
            anchorAtom,
            minOverlapDim,
            pickLang(
              lang,
              `元素发生重叠碰撞：${subjectAtom.label} 与 ${anchorAtom.label} 重叠 ${round2(hitOx)}×${round2(hitOy)}${unit}（面积 ${round2(hitOx * hitOy)}${unit}²）`,
              `Elements overlap: ${subjectAtom.label} collides with ${anchorAtom.label} by ${round2(hitOx)}×${round2(hitOy)}${unit} (area ${round2(hitOx * hitOy)}${unit}²)`,
            ),
            {
              kind: 'overlap',
              measuredPx: round2(hitOx * hitOy),
              expectedPx: 0,
              highlightRect: overlapRect,
              unit,
            },
          );
          continue;
        }

        // Crowded check: same visual row with tight visual gap.
        // Uses resolved visual bounds (`visualRect` / `visibleRect` -> `rect`) so expanded
        // touch hit-slop boxes do not false-flag well-spaced visual controls, and sub-threshold
        // layout overlaps (e.g. 1px hit-box overlap) still detect crowded visual gaps (>= 0 && < 2)
        // when explicit visual bounds are present. Without explicit visual bounds, preserve the
        // legacy `ox <= 0` guard so non-overlapping pairs behave identically.
        if (!isFloatingPairCollision && isCrowdedCandidatePair(cur, peer, atomById)) {
          const curVis = resolveVisualRect(cur);
          const peerVis = resolveVisualRect(peer);
          const hasExplicitVisual = curVis.isExplicit || peerVis.isExplicit;
          if (ox <= 0 || hasExplicitVisual) {
            const vOy =
              Math.min(curVis.rect.bottom, peerVis.rect.bottom) -
              Math.max(curVis.rect.top, peerVis.rect.top);
            const minH = Math.min(curVis.rect.height, peerVis.rect.height);
            if (minH > 0 && vOy >= minH * 0.5) {
              const [leftAtom, rightAtom, leftVis, rightVis] =
                curVis.rect.left <= peerVis.rect.left
                  ? [cur, peer, curVis, peerVis]
                  : [peer, cur, peerVis, curVis];
              // W3-3: Reuse heading `textLineRects` for `element-crowded` so `flex: 1` heading
              // trailing whitespace does not false-flag a 0px gap against an adjacent control.
              const resolveTightTextEdge = (
                atom: VisualAtom,
                fallbackRect: BoxRect,
                peerRect: BoxRect,
                side: 'left' | 'right',
              ): number => {
                if (atom.kind !== 'heading' || !atom.textLineRects || atom.textLineRects.length === 0) {
                  return fallbackRect[side];
                }
                const overlapping = atom.textLineRects.filter(
                  (ln) => Math.min(ln.bottom, peerRect.bottom) - Math.max(ln.top, peerRect.top) > 0,
                );
                const pool = overlapping.length > 0 ? overlapping : atom.textLineRects;
                if (side === 'right') {
                  let maxR = Number.NEGATIVE_INFINITY;
                  for (let li = 0; li < pool.length; li++) {
                    if (pool[li].right > maxR) maxR = pool[li].right;
                  }
                  return Number.isFinite(maxR) ? Math.min(fallbackRect.right, maxR) : fallbackRect.right;
                }
                let minL = Number.POSITIVE_INFINITY;
                for (let li = 0; li < pool.length; li++) {
                  if (pool[li].left < minL) minL = pool[li].left;
                }
                return Number.isFinite(minL) ? Math.max(fallbackRect.left, minL) : fallbackRect.left;
              };
              const effLeftRight = resolveTightTextEdge(leftAtom, leftVis.rect, rightVis.rect, 'right');
              const effRightLeft = resolveTightTextEdge(rightAtom, rightVis.rect, leftVis.rect, 'left');
              const gapX = round2(effRightLeft - effLeftRight);
              const minGapX = ox <= 0 ? -1.5 : 0;
              if (gapX >= minGapX && gapX < 2) {
                const bandTop = Math.min(leftVis.rect.top, rightVis.rect.top);
                const bandBottom = Math.max(leftVis.rect.bottom, rightVis.rect.bottom);
                const evidenceSource = leftVis.source ?? rightVis.source;
                pushFinding(
                  'element-crowded',
                  'spacing',
                  'warn',
                  rightAtom,
                  leftAtom,
                  gapX,
                  pickLang(
                    lang,
                    `同行元素异常紧贴：${leftAtom.label} 与 ${rightAtom.label} 水平间距仅 ${gapX}${unit}（建议 >= 4${unit}）`,
                    `Crowded controls in row: ${leftAtom.label} ↔ ${rightAtom.label} gap is only ${gapX}${unit} (recommended >= 4${unit})`,
                  ),
                  {
                    kind: 'gap',
                    direction: 'horizontal',
                    measuredPx: gapX,
                    expectedPx: 4,
                    highlightRect: makeBoxRect(
                      effLeftRight,
                      bandTop,
                      Math.max(effLeftRight + 2, effRightLeft),
                      bandBottom,
                    ),
                    ...(evidenceSource ? { evidenceSource } : {}),
                    unit,
                  },
                  'crowded',
                );
              }
            }
          }
        }
      }
    }
  }

  // =========================================================================
  // Rule 7b (P0): `block-gap-collapsed` & Block-Level `element-overlap`
  // Detects zero-gap / cramped sticking between adjacent distinct blocks:
  //   - card ↔ card, card ↔ table, table ↔ table (vertical & horizontal)
  //   - top header/nav/control bar directly stuck onto a card/table below (0..4px)
  //   - non-ancestor block-to-block overlap (e.g. sticky bar covering card)
  // =========================================================================
  const isFullBleedSquaredBar = (a: VisualAtom): boolean =>
    a.rect.width >= viewport.width * 0.95 && (a.borderRadiusPx ?? 0) < 2;

  const isStrictlyContained = (inner: BoxRect, outer: BoxRect): boolean =>
    inner.left >= outer.left - 1 &&
    inner.right <= outer.right + 1 &&
    inner.top >= outer.top - 1 &&
    inner.bottom <= outer.bottom + 1;

  const blockCandidates: Array<{ readonly atom: VisualAtom; readonly idx: number }> = [];
  for (let idx = 0; idx < atoms.length; idx++) {
    const atom = atoms[idx];
    if (atom.kind === 'card' || atom.kind === 'table') {
      blockCandidates.push({ atom, idx });
    } else if (
      atom.ancestorAtomIds.length === 0 &&
      (atom.kind === 'heading' || atom.kind === 'control') &&
      atom.subKind !== 'segmented'
    ) {
      blockCandidates.push({ atom, idx });
    }
  }

  if (blockCandidates.length >= 2 && frameAtomIndex) {
    const BLOCK_GAP_LOOKBACK = 4;
    const isBlockEntry = (entry: FrameAtomIndexEntry): boolean => entry.isBlock;

    for (let b = 0; b < blockCandidates.length; b++) {
      if (findings.length >= MAX_SPACING_FINDINGS) {
        findingsTruncated = true;
        break;
      }
      const { atom: cur, idx: curIdx } = blockCandidates[b];
      const nearbyQuery = frameAtomIndex.queryRectWithStats(
        cur.rect.left - BLOCK_GAP_LOOKBACK,
        cur.rect.top - BLOCK_GAP_LOOKBACK,
        cur.rect.right + BLOCK_GAP_LOOKBACK,
        cur.rect.bottom + BLOCK_GAP_LOOKBACK,
        MAX_BLOCK_COMPARISONS + 1,
        isBlockEntry,
      );
      candidateExamined += nearbyQuery.examined;
      if (nearbyQuery.truncated) {
        truncatedLimit = Math.max(truncatedLimit, MAX_BLOCK_COMPARISONS);
        candidateTruncatedQueries++;
      }
      const nearby = nearbyQuery.values;

      for (let i = 0; i < nearby.length; i++) {
        const entry = nearby[i];
        if (entry.idx <= curIdx) continue;
        const peer = entry.atom;

        if (areAncestorRelated(cur, peer, ancestorSets)) continue;
        // W4-2: Isolate non-dialog fixed overlay banners / onboarding backdrops from base page blocks
        if ((cur.fixedOverlayGroupId ?? '') !== (peer.fixedOverlayGroupId ?? '')) continue;
        // W4-3: Exempt floating `<label>` straddling the top border of a wrapper card enclosing its bound control
        if (
          (cur.subKind === 'label' &&
            cur.associatedControlId !== undefined &&
            (cur.associatedControlId === peer.id ||
              ancestorSets.get(cur.associatedControlId)?.has(peer.id) ||
              (() => {
                const bound = atomById.get(cur.associatedControlId!);
                return (
                  bound !== undefined &&
                  cur.rect.height <= 28 &&
                  cur.rect.top < bound.rect.top + 4 &&
                  cur.rect.bottom > bound.rect.top &&
                  Math.abs(peer.rect.bottom - bound.rect.top) <= 4
                );
              })())) ||
          (peer.subKind === 'label' &&
            peer.associatedControlId !== undefined &&
            (peer.associatedControlId === cur.id ||
              ancestorSets.get(peer.associatedControlId)?.has(cur.id) ||
              (() => {
                const bound = atomById.get(peer.associatedControlId!);
                return (
                  bound !== undefined &&
                  peer.rect.height <= 28 &&
                  peer.rect.top < bound.rect.top + 4 &&
                  peer.rect.bottom > bound.rect.top &&
                  Math.abs(cur.rect.bottom - bound.rect.top) <= 4
                );
              })()))
        ) {
          continue;
        }
        const curIsBlock = cur.kind === 'card' || cur.kind === 'table';
        const peerIsBlock = peer.kind === 'card' || peer.kind === 'table';
        // At least one side must be a card/table (control-control is already handled by Rule 7)
        if (!curIsBlock && !peerIsBlock) continue;

        const ox = horizontalOverlap(cur, peer);
        const oy = verticalOverlap(cur, peer);

        // 1. Block-level overlap check (with narrow-phase OBB+SAT and implicit strict containment guard)
        // Floating tools (FABs) sit above normal-flow blocks by design and do not collide with cards/tables.
        if (cur.isFloatingTool || peer.isFloatingTool) continue;
        if (ox >= 4 && oy >= 4 && ox * oy >= 32) {
          const contained =
            isStrictlyContained(cur.rect, peer.rect) || isStrictlyContained(peer.rect, cur.rect);
          if (!contained) {
            // For borderless block-level headings (h1-h6) with extracted visible `textLineRects`,
            // verify actual overlap against rendered text ink bounds rather than empty right-edge box whitespace.
            const curHeadingLines =
              cur.kind === 'heading' &&
              cur.hasDistinctSurface !== true &&
              cur.textLineRects !== undefined &&
              cur.textLineRects.length > 0;
            const peerHeadingLines =
              peer.kind === 'heading' &&
              peer.hasDistinctSurface !== true &&
              peer.textLineRects !== undefined &&
              peer.textLineRects.length > 0;
            let hitOx = ox;
            let hitOy = oy;
            let hitDepth = 0;
            let overlapRect: BoxRect | null = null;
            if (curHeadingLines || peerHeadingLines) {
              const curRects = curHeadingLines ? cur.textLineRects! : [cur.rect];
              const peerRects = peerHeadingLines ? peer.textLineRects! : [peer.rect];
              let bestArea = 0;
              for (let ai = 0; ai < curRects.length; ai++) {
                const ra = curRects[ai];
                for (let bi = 0; bi < peerRects.length; bi++) {
                  const rb = peerRects[bi];
                  const lOx = Math.min(ra.right, rb.right) - Math.max(ra.left, rb.left);
                  const lOy = Math.min(ra.bottom, rb.bottom) - Math.max(ra.top, rb.top);
                  if (lOx >= 4 && lOy >= 4 && lOx * lOy >= 32) {
                    const sat = obbIntersects(
                      ra,
                      curHeadingLines ? undefined : cur.orientedQuad,
                      rb,
                      peerHeadingLines ? undefined : peer.orientedQuad,
                    );
                    if (sat.intersects && sat.penetrationDepth >= 4 && lOx * lOy > bestArea) {
                      bestArea = lOx * lOy;
                      hitOx = lOx;
                      hitOy = lOy;
                      hitDepth = sat.penetrationDepth;
                      overlapRect = makeBoxRect(
                        Math.max(ra.left, rb.left),
                        Math.max(ra.top, rb.top),
                        Math.min(ra.right, rb.right),
                        Math.min(ra.bottom, rb.bottom),
                      );
                    }
                  }
                }
              }
              if (!overlapRect) {
                continue;
              }
            } else {
              const sat = obbIntersects(cur.rect, cur.orientedQuad, peer.rect, peer.orientedQuad);
              if (!sat.intersects || sat.penetrationDepth < 4) {
                continue;
              }
              hitDepth = sat.penetrationDepth;
              const interLeft = Math.max(cur.rect.left, peer.rect.left);
              const interTop = Math.max(cur.rect.top, peer.rect.top);
              const interRight = Math.min(cur.rect.right, peer.rect.right);
              const interBottom = Math.min(cur.rect.bottom, peer.rect.bottom);
              overlapRect = makeBoxRect(interLeft, interTop, interRight, interBottom);
            }
            const [anchorBlk, subjectBlk] =
              cur.rect.top < peer.rect.top ||
              (cur.rect.top === peer.rect.top && cur.rect.left <= peer.rect.left)
                ? [cur, peer]
                : [peer, cur];
            pushFinding(
              'element-overlap',
              'spacing',
              'error',
              subjectBlk,
              anchorBlk,
              round2(hitDepth),
              pickLang(
                lang,
                `区块发生重叠遮挡：${subjectBlk.label} 与 ${anchorBlk.label} 重叠 ${round2(hitOx)}×${round2(hitOy)}${unit}`,
                `Blocks overlap: ${subjectBlk.label} overlaps ${anchorBlk.label} by ${round2(hitOx)}×${round2(hitOy)}${unit}`,
              ),
              {
                kind: 'overlap',
                measuredPx: round2(hitOx * hitOy),
                expectedPx: 0,
                highlightRect: overlapRect,
                unit,
              },
              'block-overlap',
            );
            continue;
          }
        }

        // 2. Vertical zero-gap / cramped sticking between blocks (e.g. top bar/card stuck to card below)
        if (isFullBleedSquaredBar(cur) && isFullBleedSquaredBar(peer)) continue;

        const [upper, lower] = cur.rect.top <= peer.rect.top ? [cur, peer] : [peer, cur];
        const gapY = round2(lower.rect.top - upper.rect.bottom);
        // Explicit `data-flush-joined="true"` opt-in requires both adjoining blocks to be marked flush-joined
        if (upper.isFlushJoined && lower.isFlushJoined) continue;
        // W2.6: Exempt two flat, surface-less sections separated by a 1px divider inside the same outer card
        const sharesEnclosingCard = upper.ancestorAtomIds.some((aid) => {
          const anc = atomById.get(aid);
          return anc?.kind === 'card' && ancestorSets.get(lower.id)?.has(aid);
        });
        if (
          sharesEnclosingCard &&
          upper.hasDistinctSurface === false &&
          lower.hasDistinctSurface === false &&
          (upper.borderRadiusPx ?? 0) < 2 &&
          (lower.borderRadiusPx ?? 0) < 2
        ) {
          continue;
        }
        // M11: Complementary flush-joined vertical stack (e.g. accordion/list-group) MUST share the same
        // direct parent (or enclosing card), align to the same width, and have complementary squared meeting edges
        // (upper bottom radius === 0 AND lower top radius === 0). A standalone single-sided rounded card sticking
        // to an unrelated card is NOT exempted.
        const sharesSameDirectParent =
          upper.directParentId !== undefined && lower.directParentId !== undefined
            ? upper.directParentId === lower.directParentId
            : sharesEnclosingCard;
        const sameWidthAligned =
          Math.abs(upper.rect.left - lower.rect.left) <= 2 &&
          Math.abs(upper.rect.right - lower.rect.right) <= 2;
        const hasComplementarySquaredJoin =
          upper.bottomBorderRadiusPx === 0 &&
          lower.topBorderRadiusPx === 0 &&
          ((upper.topBorderRadiusPx ?? 0) > 0 || (lower.bottomBorderRadiusPx ?? 0) > 0);
        if (
          sharesSameDirectParent &&
          sameWidthAligned &&
          hasComplementarySquaredJoin &&
          gapY >= 0 &&
          gapY <= 1.5
        ) {
          continue;
        }
        const minW = Math.min(upper.rect.width, lower.rect.width);
        if (gapY >= 0 && gapY < 4 && minW > 0 && ox >= minW * 0.35) {
          // A floating tool can overlap a block but does not set its vertical spacing.
          if (
            (upper.kind === 'control' && upper.isFloatingTool) ||
            (lower.kind === 'control' && lower.isFloatingTool)
          ) {
            continue;
          }
          // Avoid flagging heading directly above card here (handled more specifically by `heading-proximity-violation`)
          if (upper.kind === 'heading' && (lower.kind === 'card' || lower.kind === 'table')) {
            continue;
          }
          // Exempt desktop/web app shell chrome boundary: a top-level `<header>`/`[role="banner"]`
          // titlebar (or top-docked `<nav>`) adjacent to a distinct `<main>` / inset app workspace
          // canvas shell is an intentional chrome-to-canvas boundary, NOT two content blocks sticking.
          const upperIsTopAppChrome =
            upper.inPageHeader === true ||
            upper.subKind === 'nav-link' ||
            (upper.tag === 'header' &&
              upper.ancestorAtomIds.length === 0 &&
              upper.rect.top <= 24 &&
              upper.rect.height <= 96) ||
            (upper.inNavContainer === true &&
              upper.ancestorAtomIds.length === 0 &&
              upper.rect.top <= 16 &&
              upper.rect.bottom <= 96);
          const lowerIsWorkspaceShell =
            lower.isMainWorkspaceCanvas === true || lower.tag === 'main';
          if (
            upperIsTopAppChrome &&
            lower.inPageHeader !== true &&
            upper.regionId !== lower.regionId &&
            lowerIsWorkspaceShell
          ) {
            continue;
          }
          // W4-7: Folder-style horizontal Tab bar (`>= 2` adjacent same-row compact non-header/non-floating
          // tabs/nav-links/buttons resting flush at 0..1.5px along the top edge of its content card/table panel).
          if (
            gapY <= 1.5 &&
            upper.kind === 'control' &&
            !upper.inPageHeader &&
            !upper.isFloatingTool &&
            (lower.kind === 'card' || lower.kind === 'table') &&
            upper.rect.width < lower.rect.width * 0.65 &&
            upper.rect.left >= lower.rect.left - 8 &&
            upper.rect.right <= lower.rect.right + 8
          ) {
            const hasFlushFolderTabPeer =
              upper.isFlushTabSegment === true ||
              atoms.some(
                (tabPeer) =>
                  tabPeer.id !== upper.id &&
                  tabPeer.kind === 'control' &&
                  tabPeer.subKind === upper.subKind &&
                  !tabPeer.inPageHeader &&
                  !tabPeer.isFloatingTool &&
                  Math.abs(tabPeer.rect.top - upper.rect.top) <= 2 &&
                  Math.abs(tabPeer.rect.height - upper.rect.height) <= 2 &&
                  Math.abs(lower.rect.top - tabPeer.rect.bottom) <= 1.5 &&
                  tabPeer.rect.left >= lower.rect.left - 8 &&
                  tabPeer.rect.right <= lower.rect.right + 8 &&
                  ((tabPeer.rect.left - upper.rect.right >= -2 &&
                    tabPeer.rect.left - upper.rect.right <= 16) ||
                    (upper.rect.left - tabPeer.rect.right >= -2 &&
                      upper.rect.left - tabPeer.rect.right <= 16)),
              );
            if (hasFlushFolderTabPeer) continue;
          }
          const lowerIsBlock = lower.kind === 'card' || lower.kind === 'table';
          const upperIsBlock = upper.kind === 'card' || upper.kind === 'table';
          if (upperIsBlock || lowerIsBlock) {
            const bandLeft = Math.max(upper.rect.left, lower.rect.left);
            const bandRight = Math.min(upper.rect.right, lower.rect.right);
            pushFinding(
              'block-gap-collapsed',
              'spacing',
              gapY <= 1 ? 'error' : 'warn',
              lower,
              upper,
              gapY,
              pickLang(
                lang,
                `上下区块间无呼吸缝隙（贴死）：${upper.label} 与下方 ${lower.label} 垂直间距仅 ${gapY}${unit}（建议 >= 8${unit}）`,
                `Collapsed vertical gap between blocks: ${upper.label} sticks to ${lower.label} below with ${gapY}${unit} gap (recommended >= 8${unit})`,
              ),
              {
                kind: 'gap',
                direction: 'vertical',
                measuredPx: gapY,
                expectedPx: 8,
                highlightRect: makeBoxRect(
                  bandLeft,
                  Math.max(0, upper.rect.bottom - 1),
                  Math.max(bandLeft + 4, bandRight),
                  Math.max(upper.rect.bottom + 3, lower.rect.top + 1),
                ),
                unit,
              },
              'block-gap-v',
            );
            continue;
          }
        }

        // 3. Horizontal zero-gap / cramped sticking between side-by-side cards/tables
        if (curIsBlock && peerIsBlock && oy > 0) {
          const minH = Math.min(cur.rect.height, peer.rect.height);
          const [leftBlk, rightBlk] = cur.rect.left <= peer.rect.left ? [cur, peer] : [peer, cur];
          if (leftBlk.isFlushJoined && rightBlk.isFlushJoined) continue;
          const gapX = round2(rightBlk.rect.left - leftBlk.rect.right);
          const hasCardChrome =
            (leftBlk.borderRadiusPx ?? 4) >= 4 ||
            (rightBlk.borderRadiusPx ?? 4) >= 4 ||
            leftBlk.hasDistinctSurface === true ||
            rightBlk.hasDistinctSurface === true;
          if (gapX >= 0 && gapX < 4 && minH > 0 && oy >= minH * 0.45 && hasCardChrome) {
            const bandTop = Math.max(leftBlk.rect.top, rightBlk.rect.top);
            const bandBottom = Math.min(leftBlk.rect.bottom, rightBlk.rect.bottom);
            pushFinding(
              'block-gap-collapsed',
              'spacing',
              gapX <= 1 ? 'error' : 'warn',
              rightBlk,
              leftBlk,
              gapX,
              pickLang(
                lang,
                `并排区块间无呼吸缝隙（贴死）：${leftBlk.label} 与右侧 ${rightBlk.label} 水平间距仅 ${gapX}${unit}（建议 >= 8${unit}）`,
                `Collapsed horizontal gap between blocks: ${leftBlk.label} sticks to ${rightBlk.label} with ${gapX}${unit} gap (recommended >= 8${unit})`,
              ),
              {
                kind: 'gap',
                direction: 'horizontal',
                measuredPx: gapX,
                expectedPx: 8,
                highlightRect: makeBoxRect(
                  Math.max(0, leftBlk.rect.right - 1),
                  bandTop,
                  Math.max(leftBlk.rect.right + 3, rightBlk.rect.left + 1),
                  Math.max(bandTop + 4, bandBottom),
                ),
                unit,
              },
              'block-gap-h',
            );
          }
        }
      }
    }
  }

  // =========================================================================
  // Rule 7c (P0): `heading-proximity-violation`
  // Uses R-Tree 4-way nearest visible neighbor lookup (`queryNearestInDirection`)
  // for Gestalt proximity inversion & cramped heading detection in O(log N).
  // =========================================================================
  const headingAtoms = atoms.filter((a) => a.kind === 'heading');
  const hasH1OnPage = headingAtoms.some((x) => x.tag === 'h1');
  if (headingAtoms.length > 0 && frameAtomIndex) {
    for (const h of headingAtoms) {
      if (findings.length >= MAX_SPACING_FINDINGS) {
        findingsTruncated = true;
        break;
      }
      const isValidHeadingPeer = (entry: FrameAtomIndexEntry): boolean => {
        const other = entry.atom;
        if (other.id === h.id || areAncestorRelated(h, other, ancestorSets)) return false;
        if ((h.fixedOverlayGroupId ?? '') !== (other.fixedOverlayGroupId ?? '')) return false;
        if (other.regionId !== h.regionId && h.ancestorAtomIds.length > 0) return false;
        const ox = horizontalOverlap(h, other);
        const minW = Math.min(h.rect.width, other.rect.width);
        return minW > 0 && ox >= minW * 0.25;
      };
      const aboveHit = frameAtomIndex.queryNearestInDirection(h.rect, 'top', isValidHeadingPeer, 120);
      const belowHit = frameAtomIndex.queryNearestInDirection(h.rect, 'bottom', isValidHeadingPeer, 120);
      const nearestAbove = aboveHit ? { atom: aboveHit.item.atom, gap: aboveHit.gap } : null;
      const nearestBelow = belowHit ? { atom: belowHit.item.atom, gap: belowHit.gap } : null;
      const effectiveBelowGap =
        nearestBelow &&
        h.visualBelowGapPx !== undefined &&
        Number.isFinite(h.visualBelowGapPx) &&
        h.visualBelowGapPx >= 0
          ? round2(Math.min(nearestBelow.gap, h.visualBelowGapPx))
          : nearestBelow?.gap;
      const isTopmostPageHeading =
        h.tag === 'h1' ||
        (!hasH1OnPage &&
          h.tag === 'h2' &&
          !h.inNavContainer &&
          !h.inAsideContainer &&
          h.ancestorAtomIds.length === 0 &&
          nearestAbove !== null &&
          (nearestAbove.atom.inNavContainer === true ||
            nearestAbove.atom.inCardHeader === true ||
            (nearestAbove.atom.kind === 'control' &&
              !atoms.some(
                (other) =>
                  other.id !== h.id &&
                  !other.inNavContainer &&
                  !other.inAsideContainer &&
                  (other.kind === 'card' || other.kind === 'table' || other.kind === 'heading') &&
                  other.rect.bottom <= h.rect.top + 2 &&
                  horizontalOverlap(h, other) >= Math.min(h.rect.width, other.rect.width) * 0.25,
              ))));

      // W3-3: Exempt tight primary + subtitle heading lockups (e.g. h1+h2, h2+h3, or stacked h3+h3
      // title/subtitle pairs with no intervening container barrier) from proximity inversion.
      const parseHeadingLevel = (tag: string): number | null => {
        const m = /^h([1-6])$/i.exec(tag);
        return m ? Number.parseInt(m[1], 10) : null;
      };
      const nearestCardAnc = (a: VisualAtom): string | undefined => {
        let best: string | undefined;
        let bestArea = Number.POSITIVE_INFINITY;
        for (const aid of a.ancestorAtomIds) {
          const anc = atomById.get(aid);
          if (anc && anc.kind === 'card') {
            const area = anc.rect.width * anc.rect.height;
            if (area < bestArea) {
              bestArea = area;
              best = aid;
            }
          }
        }
        return best;
      };
      const curHeadingLevel = parseHeadingLevel(h.tag);
      const aboveHeadingLevel =
        nearestAbove && nearestAbove.atom.kind === 'heading'
          ? parseHeadingLevel(nearestAbove.atom.tag)
          : null;
      const isTightSubtitlePair =
        nearestAbove !== null &&
        nearestAbove.atom.kind === 'heading' &&
        nearestAbove.gap <= 16 &&
        nearestAbove.atom.regionId === h.regionId &&
        nearestCardAnc(nearestAbove.atom) === nearestCardAnc(h) &&
        aboveHeadingLevel !== null &&
        curHeadingLevel !== null &&
        aboveHeadingLevel <= curHeadingLevel;

      if (nearestBelow && nearestBelow.gap < 2 && (nearestBelow.atom.kind === 'card' || nearestBelow.atom.kind === 'table' || nearestBelow.atom.kind === 'control')) {
        pushFinding(
          'heading-proximity-violation',
          'spacing',
          'warn',
          h,
          nearestBelow.atom,
          nearestBelow.gap,
          pickLang(
            lang,
            `标题紧贴下方内容无呼吸感：${h.label} 与下方 ${nearestBelow.atom.label} 间距仅 ${nearestBelow.gap}${unit}（建议 >= 6${unit}）`,
            `Heading cramped against content below: ${h.label} ↔ ${nearestBelow.atom.label} gap is only ${nearestBelow.gap}${unit} (recommended >= 6${unit})`,
          ),
          {
            kind: 'gap',
            direction: 'vertical',
            measuredPx: nearestBelow.gap,
            expectedPx: 6,
            highlightRect: makeBoxRect(
              Math.min(h.rect.left, nearestBelow.atom.rect.left),
              Math.max(0, h.rect.bottom - 1),
              Math.max(h.rect.right, nearestBelow.atom.rect.right),
              Math.max(h.rect.bottom + 3, nearestBelow.atom.rect.top + 1),
            ),
            unit,
          },
          'head-cramped',
        );
      } else if (
        !isTopmostPageHeading &&
        !isTightSubtitlePair &&
        nearestAbove &&
        nearestBelow &&
        effectiveBelowGap !== undefined &&
        effectiveBelowGap >= 8 &&
        nearestAbove.gap <= effectiveBelowGap - 2
      ) {
        const invDelta = round2(effectiveBelowGap - nearestAbove.gap);
        pushFinding(
          'heading-proximity-violation',
          'spacing',
          invDelta >= 6 ? 'error' : 'warn',
          h,
          nearestBelow.atom,
          invDelta,
          pickLang(
            lang,
            `标题亲密性倒挂：${h.label} 距上方 ${nearestAbove.atom.label} (${nearestAbove.gap}${unit}) 比距下方所属内容 ${nearestBelow.atom.label} (${effectiveBelowGap}${unit}) 更近`,
            `Heading proximity inversion: ${h.label} is closer to unrelated upper block ${nearestAbove.atom.label} (${nearestAbove.gap}${unit}) than to its own content ${nearestBelow.atom.label} (${effectiveBelowGap}${unit})`,
          ),
          {
            kind: 'gap',
            direction: 'vertical',
            measuredPx: nearestAbove.gap,
            expectedPx: effectiveBelowGap,
            highlightRect: makeBoxRect(h.rect.left, nearestAbove.atom.rect.bottom, h.rect.right, h.rect.top),
            secondaryRect: makeBoxRect(h.rect.left, h.rect.bottom, h.rect.right, nearestBelow.atom.rect.top),
            unit,
          },
          'head-proximity',
        );
      }
    }
  }

  // =========================================================================
  // Rule 7d (P1): `grid-column-width-drift` (Side-by-side peer cards with
  // near-equal widths drifting 3..24px, e.g. missing `min-w-0`)
  // =========================================================================
  if (cardAtoms.length >= 2) {
    const cardsByTop = [...cardAtoms].sort((a, b) => a.rect.top - b.rect.top || a.rect.left - b.rect.left);
    const activeCardRows: Array<{ items: VisualAtom[]; maxBottom: number; ref: VisualAtom }> = [];
    const completedCardRows: VisualAtom[][] = [];

    for (const c of cardsByTop) {
      let placed = false;
      for (let i = activeCardRows.length - 1; i >= 0; i--) {
        const row = activeCardRows[i];
        if (row.maxBottom < c.rect.top) {
          if (row.items.length >= 2) completedCardRows.push(row.items);
          activeCardRows.splice(i, 1);
          continue;
        }
        const vOv = verticalOverlap(row.ref, c);
        const minH = Math.min(row.ref.rect.height, c.rect.height);
        if (
          minH > 0 &&
          vOv >= minH * 0.5 &&
          row.ref.regionId === c.regionId &&
          (row.ref.fixedOverlayGroupId ?? '') === (c.fixedOverlayGroupId ?? '') &&
          (cardDepthById.get(row.ref.id) ?? 0) === (cardDepthById.get(c.id) ?? 0) &&
          !areAncestorRelated(row.ref, c, ancestorSets)
        ) {
          row.items.push(c);
          if (c.rect.bottom > row.maxBottom) row.maxBottom = c.rect.bottom;
          placed = true;
          break;
        }
      }
      if (!placed) {
        if (activeCardRows.length >= MAX_ACTIVE_WINDOW) {
          truncatedLimit = Math.max(truncatedLimit, MAX_ACTIVE_WINDOW);
          candidateTruncatedQueries++;
          candidateExamined += activeCardRows.length;
          const evicted = activeCardRows.shift();
          if (evicted && evicted.items.length >= 2) completedCardRows.push(evicted.items);
        }
        activeCardRows.push({ items: [c], maxBottom: c.rect.bottom, ref: c });
      }
    }
    for (const row of activeCardRows) {
      if (row.items.length >= 2) completedCardRows.push(row.items);
    }

    for (const row of completedCardRows) {
      if (findings.length >= MAX_SPACING_FINDINGS) {
        findingsTruncated = true;
        break;
      }
      const sortedRow = [...row].sort((a, b) => a.rect.left - b.rect.left);
      const widths = sortedRow.map((c) => c.rect.width);
      const minW = Math.min(...widths);
      const maxW = Math.max(...widths);
      if (minW < 120 || maxW / minW > 1.25) continue;

      const medW = round2(median(widths));
      if (sortedRow.length === 2) {
        const [a, b] = sortedRow;
        const gapX = b.rect.left - a.rect.right;
        if (gapX < -1 || gapX > 120) continue;
        const diff = round2(b.rect.width - a.rect.width);
        const absDiff = Math.abs(diff);
        if (absDiff >= 3 && absDiff <= 24) {
          pushFinding(
            'grid-column-width-drift',
            'size',
            absDiff >= 8 ? 'error' : 'warn',
            b,
            a,
            diff,
            pickLang(
              lang,
              `并排等宽卡片列宽微差：${b.label} (${b.rect.width}${unit}) 与 ${a.label} (${a.rect.width}${unit}) 宽度相差 ${absDiff}${unit}`,
              `Grid column width drift: side-by-side cards ${b.label} (${b.rect.width}${unit}) vs ${a.label} (${a.rect.width}${unit}) differ by ${absDiff}${unit}`,
            ),
            {
              kind: 'width',
              direction: 'horizontal',
              measuredPx: b.rect.width,
              expectedPx: a.rect.width,
              highlightRect: b.rect,
              secondaryRect: a.rect,
              unit,
            },
            'col-width',
          );
        }
      } else {
        const anchorCard = [...sortedRow].sort(
          (a, b) => Math.abs(a.rect.width - medW) - Math.abs(b.rect.width - medW),
        )[0];
        for (const c of sortedRow) {
          if (c.id === anchorCard.id) continue;
          const delta = round2(c.rect.width - medW);
          const absDelta = Math.abs(delta);
          if (absDelta >= 3 && absDelta <= 24) {
            pushFinding(
              'grid-column-width-drift',
              'size',
              absDelta >= 8 ? 'error' : 'warn',
              c,
              anchorCard,
              delta,
              pickLang(
                lang,
                `并排等宽卡片列宽微差：${c.label} (${c.rect.width}${unit}) 偏离同行中位宽度 ${medW}${unit}（${delta > 0 ? `+${delta}` : delta}${unit}）`,
                `Grid column width drift: ${c.label} (${c.rect.width}${unit}) drifts ${delta > 0 ? `+${delta}` : delta}${unit} from row median width ${medW}${unit}`,
              ),
              {
                kind: 'width',
                direction: 'horizontal',
                measuredPx: c.rect.width,
                expectedPx: medW,
                highlightRect: c.rect,
                secondaryRect: anchorCard.rect,
                unit,
              },
              'col-width',
            );
          }
        }
      }
    }
  }

  // =========================================================================
  // Rule 7e (P1): `container-center-drift`
  // Sole child on its visual row inside a parent card with >= 24px L/R margins
  // (visually meant to be centered) whose midX drifts 3..20px off parent midX.
  // =========================================================================
  for (const [cardId, children] of cardChildren) {
    if (findings.length >= MAX_SPACING_FINDINGS) {
      findingsTruncated = true;
      break;
    }
    const parent = atomById.get(cardId);
    if (!parent || parent.rect.width < 200) continue;

    for (const child of children) {
      if (child.kind !== 'heading' && child.kind !== 'control') continue;
      if (child.subKind === 'label') continue;
      if (child.inTableCell) continue;
      const leftMargin = child.rect.left - parent.rect.left;
      const rightMargin = parent.rect.right - child.rect.right;
      if (leftMargin < 24 || rightMargin < 24) continue;

      // Ensure child is the sole element on its visual row inside this card
      let hasRowPeer = false;
      for (const peer of children) {
        if (peer.id === child.id || areAncestorRelated(child, peer, ancestorSets)) continue;
        if (verticalOverlap(child, peer) > 4) {
          hasRowPeer = true;
          break;
        }
      }
      if (hasRowPeer) continue;

      // W3.5 / M10: Exempt form/list controls snapped to a left-aligned column ONLY when backed by
      // explicit left-aligned column or form/list evidence (a left-side label/heading row peer,
      // >= 3 vertically stacked left-aligned column items, or explicit form/list parent semantics).
      // Two label-less controls both shifted left inside a regular card must NOT exempt each other.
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
        pushFinding(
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

  // =========================================================================
  // Rule 7f (P1): `form-label-control-misalign`
  // Form <label> beside an input field: checks vertical centerline alignment
  // AND horizontal gap consistency across stacked label-field rows.
  // =========================================================================
  const labelAtoms = atoms.filter((a) => a.subKind === 'label');
  const fieldAtoms = atoms.filter((a) => a.subKind === 'field');
  if (labelAtoms.length > 0 && fieldAtoms.length > 0) {
    interface LabelFieldPair {
      readonly label: VisualAtom;
      readonly field: VisualAtom;
      readonly gapX: number;
    }
    const pairsByRegion = new Map<string, LabelFieldPair[]>();

    const groupKeyFor = (atom: VisualAtom, rtl: boolean) =>
      JSON.stringify([atom.regionId, atom.fixedOverlayGroupId ?? '', rtl]);
    const fieldsById = new Map<string, VisualAtom>();
    const repeatedIds = new Set<string>();
    for (const field of fieldAtoms) {
      if (fieldsById.has(field.id)) repeatedIds.add(field.id);
      fieldsById.set(field.id, field);
    }

    // Only build buckets requested by labels. A mixed-direction pair uses
    // the left edge, so an RTL field can be indexed in either direction.
    const bucketKey = (atom: VisualAtom, id: string | undefined, rtl: boolean, leftward: boolean) =>
      JSON.stringify([atom.regionId, atom.fixedOverlayGroupId ?? '', id, rtl, leftward]);
    const buckets = new Map<string, { fields: VisualAtom[]; leftward: boolean }>();
    for (const label of labelAtoms) {
      const id = label.associatedControlId;
      if (id !== undefined && !repeatedIds.has(id)) continue;
      for (const rtl of [false, true]) {
        const leftward = rtl && label.isRtl === true;
        const key = bucketKey(label, id, rtl, leftward);
        if (!buckets.has(key)) buckets.set(key, { fields: [], leftward });
      }
    }
    const indexes = new Map<string, FieldRange>();
    if (buckets.size) {
      for (const field of fieldAtoms) {
        const rtl = field.isRtl === true;
        for (const leftward of rtl ? [false, true] : [false]) {
          buckets.get(bucketKey(field, undefined, rtl, leftward))?.fields.push(field);
          if (repeatedIds.has(field.id)) {
            buckets.get(bucketKey(field, field.id, rtl, leftward))?.fields.push(field);
          }
        }
      }
      for (const [key, bucket] of buckets) {
        if (bucket.fields.length) indexes.set(key, indexFieldEdges(bucket.fields, bucket.leftward, canonicalIndex));
      }
    }

    for (const lbl of labelAtoms) {
      if (findings.length >= MAX_SPACING_FINDINGS) {
        findingsTruncated = true;
        break;
      }
      const search: FormSearch = { examined: 0, nodesVisited: 0 };
      const id = lbl.associatedControlId;
      if (id !== undefined && !repeatedIds.has(id)) {
        const field = fieldsById.get(id);
        if (field) considerField(lbl, field, search);
      } else {
        const ltr = indexes.get(bucketKey(lbl, id, false, false));
        const rtl = indexes.get(bucketKey(lbl, id, true, lbl.isRtl === true));
        searchFieldEdges(lbl, ltr, rtl, search);
      }
      formExamined += search.examined;
      formNodesVisited += search.nodesVisited;
      if (search.stoppedBy) {
        formTruncatedQueries++;
        if (search.stoppedBy === 'nodes') formNodeTruncations++;
        candidateTruncatedQueries++;
        truncatedLimit = Math.max(truncatedLimit, search.stoppedBy === 'nodes' ? MAX_FORM_NODES : MAX_FORM_CANDIDATES);
        // An unproven pair must not affect either the centerline or the group median.
        continue;
      }
      const bestField = search.best;
      if (!bestField) continue;
      const gapX = !bestField.isRtl && lbl.textRightPx !== undefined
        ? round2(bestField.field.rect.left - lbl.textRightPx)
        : bestField.boxGapX;

      const groupKey = groupKeyFor(lbl, bestField.isRtl);
      const list = pairsByRegion.get(groupKey) ?? [];
      list.push({ label: lbl, field: bestField.field, gapX });
      pairsByRegion.set(groupKey, list);

      const midYDelta = round2(lbl.rect.midY - bestField.field.rect.midY);
      const absMidY = Math.abs(midYDelta);
      if (absMidY >= 2.5 && absMidY <= 14) {
        pushFinding(
          'form-label-control-misalign',
          'y',
          absMidY >= 5 ? 'error' : 'warn',
          lbl,
          bestField.field,
          midYDelta,
          pickLang(
            lang,
            `表单标签与输入框垂直未居中对齐：${lbl.label} 与 ${bestField.field.label} 垂直中线偏差 ${midYDelta > 0 ? `+${midYDelta}` : midYDelta}${unit}`,
            `Form label/field vertical misalignment: ${lbl.label} center drifts ${midYDelta > 0 ? `+${midYDelta}` : midYDelta}${unit} from ${bestField.field.label}`,
          ),
          {
            kind: 'gap',
            direction: 'vertical',
            measuredPx: absMidY,
            expectedPx: 0,
            highlightRect: lbl.rect,
            secondaryRect: bestField.field.rect,
            unit,
          },
          'form-midy',
        );
      }
    }

    for (const [, pairs] of pairsByRegion) {
      if (pairs.length < 3) continue;
      const medGap = round2(median(pairs.map((p) => p.gapX)));
      for (const pair of pairs) {
        const delta = round2(pair.gapX - medGap);
        const absDelta = Math.abs(delta);
        if (absDelta >= 2.5 && absDelta <= 16) {
          pushFinding(
            'form-label-control-misalign',
            'spacing',
            absDelta >= 6 ? 'error' : 'warn',
            pair.field,
            pair.label,
            delta,
            pickLang(
              lang,
              `表单标签与控件水平间距不统一：${pair.label.label} ↔ ${pair.field.label} 间距 ${pair.gapX}${unit}，偏离同组中位间距 ${medGap}${unit}（${delta > 0 ? `+${delta}` : delta}${unit}）`,
              `Inconsistent form label-to-field gap: ${pair.label.label} ↔ ${pair.field.label} is ${pair.gapX}${unit} vs group median ${medGap}${unit} (${delta > 0 ? `+${delta}` : delta}${unit})`,
            ),
            {
              kind: 'gap',
              direction: 'horizontal',
              measuredPx: pair.gapX,
              expectedPx: medGap,
              highlightRect: makeBoxRect(
                Math.min(pair.label.rect.right, pair.field.rect.right),
                Math.min(pair.label.rect.top, pair.field.rect.top),
                Math.max(pair.label.rect.left, pair.field.rect.left),
                Math.max(pair.label.rect.bottom, pair.field.rect.bottom),
              ),
              unit,
            },
            'form-gap',
          );
        }
      }
    }
  }

  // =========================================================================
  // Rule 7g (P3): `responsive-stretch-overflow`
  // Ultra-wide desktop sanity check: unconstrained single-line input fields
  // stretching >= 1200 logical units and >= 72% of a desktop viewport (>= 1600px/pt).
  // =========================================================================
  if (RULE_CATALOG['responsive-stretch-overflow'].applicablePlatforms.includes(platform) && viewport.width >= 1600) {
    for (const fld of fieldAtoms) {
      if (findings.length >= MAX_SPACING_FINDINGS) {
        findingsTruncated = true;
        break;
      }
      if (fld.rect.width >= 1200 && fld.rect.width >= viewport.width * 0.72 && fld.rect.height <= 56) {
        const excess = round2(fld.rect.width - 960);
        pushFinding(
          'responsive-stretch-overflow',
          'size',
          'warn',
          fld,
          fld,
          excess,
          pickLang(
            lang,
            `大屏输入框过度拉伸失控：${fld.label} 宽度达 ${fld.rect.width}${unit}（占视口 ${Math.round((fld.rect.width / viewport.width) * 100)}%），建议给表单容器增加 max-width`,
            `Unconstrained ultra-wide input stretch: ${fld.label} spans ${fld.rect.width}${unit} (${Math.round((fld.rect.width / viewport.width) * 100)}% of viewport); add a max-width container`,
          ),
          {
            kind: 'width',
            direction: 'horizontal',
            measuredPx: fld.rect.width,
            expectedPx: 960,
            highlightRect: fld.rect,
            unit,
          },
          'stretch',
        );
      }
    }
  }

  // =========================================================================
  // Rules 9 & 10: Mobile-only (`safe-area-violation` & `touch-target-too-small`)
  // Strictly `'ios'` and `'android'`; `'web'` and `'macos'` do not inherit mobile touch rules.
  // =========================================================================
  if (isMobilePlatform(platform)) {
    const topEdge = resolvedSafeArea.top;
    const bottomEdge = resolvedSafeArea.bottom;
    const leftEdge = resolvedSafeArea.left;
    const rightEdge = resolvedSafeArea.right;
    const topInset = topEdge?.inset ?? 0;
    const bottomInset = bottomEdge?.inset ?? 0;
    const leftInset = leftEdge?.inset ?? 0;
    const rightInset = rightEdge?.inset ?? 0;
    const minTouchTarget = customMinTouchTarget ?? (platform === 'ios' ? 44 : 48);
    const targetSize = `${minTouchTarget}×${minTouchTarget}${unit}`;
    const targetGuidance = customMinTouchTarget !== undefined
      ? pickLang(lang, `配置阈值 ${targetSize}`, `the configured threshold of ${targetSize}`)
      : platform === 'ios'
        ? pickLang(lang, `Apple HIG 默认推荐尺寸 ${targetSize}（最小尺寸 28×28pt）`,
            `the Apple HIG default recommendation of ${targetSize} (minimum size 28×28pt)`)
        : pickLang(lang, `Android 建议 ${targetSize}`, `the Android-recommended ${targetSize}`);
    const insetNotes: Record<SafeAreaEvidenceSource, string> = {
      'explicit-config': pickLang(lang, '显式配置', 'explicit config'),
      'window-insets': pickLang(lang, '系统窗口安全区实测', 'measured window insets'),
      'accessibility-tree': pickLang(lang, '无障碍树', 'accessibility tree'),
      'heuristic-default': pickLang(lang, '估算安全区，请结合真机实测 inset 复核',
        'estimated safe area (unmeasured fallback). Verify against actual device insets'),
    };

    for (const atom of atoms) {
      if (atom.kind !== 'control') continue;
      if (isNavContainerTag(atom.tag)) continue;

      const inNavSubtree = isInsideNavContainer(atom, atomById);

      // Rule 9: Safe-area intrusion (skip navigation/tab bar shells and their descendant controls)
      if (!inNavSubtree) {
        if (topEdge && topInset > 0 && atom.rect.top < topInset - 1) {
          const intrusion = round2(topInset - atom.rect.top);
          const topIsInferred = !topEdge.confirmed;
          pushFinding(
            'safe-area-violation',
            'spacing',
            'error',
            atom,
            atom,
            round2(-intrusion),
            pickLang(
              lang,
              `交互控件侵入顶部安全区：${atom.label} 顶边 ${atom.rect.top}${unit} < 顶部安全区 ${topInset}${unit}（侵入 ${intrusion}${unit}） · ${insetNotes[topEdge.source]}`,
              `Control intrudes into top safe area: ${atom.label} top ${atom.rect.top}${unit} < safe top ${topInset}${unit} (intrusion ${intrusion}${unit}) · ${insetNotes[topEdge.source]}`,
            ),
            {
              kind: 'safe-area',
              direction: 'top',
              measuredPx: atom.rect.top,
              expectedPx: topInset,
              safeAreaLineY: topInset,
              highlightRect: makeBoxRect(0, 0, viewport.width, topInset),
              evidenceSource: topEdge.source,
              isInferred: topIsInferred,
              unit,
            },
            'top',
          );
        }
        if (bottomEdge && bottomInset > 0 && atom.rect.bottom > viewport.height - bottomInset + 1) {
          const safeBottomY = round2(viewport.height - bottomInset);
          const intrusion = round2(atom.rect.bottom - safeBottomY);
          const bottomIsInferred = !bottomEdge.confirmed;
          pushFinding(
            'safe-area-violation',
            'spacing',
            'error',
            atom,
            atom,
            intrusion,
            pickLang(
              lang,
              `交互控件侵入底部安全区：${atom.label} 底边 ${atom.rect.bottom}${unit} > 安全底线 ${safeBottomY}${unit}（底部安全区 ${bottomInset}${unit}，侵入 ${intrusion}${unit}） · ${insetNotes[bottomEdge.source]}`,
              `Control intrudes into bottom safe area: ${atom.label} bottom ${atom.rect.bottom}${unit} > safe bottom ${safeBottomY}${unit} (intrusion ${intrusion}${unit}) · ${insetNotes[bottomEdge.source]}`,
            ),
            {
              kind: 'safe-area',
              direction: 'bottom',
              measuredPx: round2(viewport.height - atom.rect.bottom),
              expectedPx: bottomInset,
              safeAreaLineY: safeBottomY,
              highlightRect: makeBoxRect(0, safeBottomY, viewport.width, viewport.height),
              evidenceSource: bottomEdge.source,
              isInferred: bottomIsInferred,
              unit,
            },
            'bottom',
          );
        }
        if (leftEdge && leftInset > 0 && atom.rect.left < leftInset - 1) {
          const intrusion = round2(leftInset - atom.rect.left);
          const leftIsInferred = !leftEdge.confirmed;
          pushFinding(
            'safe-area-violation',
            'spacing',
            'error',
            atom,
            atom,
            round2(-intrusion),
            pickLang(
              lang,
              `交互控件侵入左侧安全区：${atom.label} 左边 ${atom.rect.left}${unit} < 左侧安全区 ${leftInset}${unit}（侵入 ${intrusion}${unit}） · ${insetNotes[leftEdge.source]}`,
              `Control intrudes into left safe area: ${atom.label} left ${atom.rect.left}${unit} < safe left ${leftInset}${unit} (intrusion ${intrusion}${unit}) · ${insetNotes[leftEdge.source]}`,
            ),
            {
              kind: 'safe-area',
              direction: 'left',
              measuredPx: atom.rect.left,
              expectedPx: leftInset,
              safeAreaLineX: leftInset,
              highlightRect: makeBoxRect(0, 0, leftInset, viewport.height),
              evidenceSource: leftEdge.source,
              isInferred: leftIsInferred,
              unit,
            },
            'left',
          );
        }
        if (rightEdge && rightInset > 0 && atom.rect.right > viewport.width - rightInset + 1) {
          const safeRightX = round2(viewport.width - rightInset);
          const intrusion = round2(atom.rect.right - safeRightX);
          const rightIsInferred = !rightEdge.confirmed;
          pushFinding(
            'safe-area-violation',
            'spacing',
            'error',
            atom,
            atom,
            intrusion,
            pickLang(
              lang,
              `交互控件侵入右侧安全区：${atom.label} 右边 ${atom.rect.right}${unit} > 安全右线 ${safeRightX}${unit}（右侧安全区 ${rightInset}${unit}，侵入 ${intrusion}${unit}） · ${insetNotes[rightEdge.source]}`,
              `Control intrudes into right safe area: ${atom.label} right ${atom.rect.right}${unit} > safe right ${safeRightX}${unit} (intrusion ${intrusion}${unit}) · ${insetNotes[rightEdge.source]}`,
            ),
            {
              kind: 'safe-area',
              direction: 'right',
              measuredPx: round2(viewport.width - atom.rect.right),
              expectedPx: rightInset,
              safeAreaLineX: safeRightX,
              highlightRect: makeBoxRect(safeRightX, 0, viewport.width, viewport.height),
              evidenceSource: rightEdge.source,
              isInferred: rightIsInferred,
              unit,
            },
            'right',
          );
        }
      }

      // Rule 10: Minimum touch target size (uses explicit `hitRect` when provided, else layout `rect` — never refined visual pill box)
      // Inactive disabled controls are non-interactive and exempt from touch-target enforcement.
      if (atom.isDisabled) continue;
      const hit = resolveHitRect(atom);
      if (hit.rect.width < minTouchTarget - 0.5 || hit.rect.height < minTouchTarget - 0.5) {
        const kind = hitBoundsKind(hit);
        const label = HIT_BOUNDS_LABELS[kind];
        const shortfall = round2(
          Math.max(0, minTouchTarget - hit.rect.width, minTouchTarget - hit.rect.height),
        );
        pushFinding(
          'touch-target-too-small',
          'size',
          'warn',
          atom,
          atom,
          round2(-shortfall),
          pickLang(
            lang,
            `触控热区偏小风险：${atom.label}（${label.zh}）${hit.rect.width}×${hit.rect.height}${unit}，低于${targetGuidance}`,
            `Touch target size risk: ${atom.label} (${label.en.toLowerCase()}) is ${hit.rect.width}×${hit.rect.height}${unit}, below ${targetGuidance}`,
          ),
          {
            kind: 'touch-target',
            ...(kind === 'measured' ? { measuredPx: round2(Math.min(hit.rect.width, hit.rect.height)) } : {}),
            expectedPx: minTouchTarget,
            ...(hit.source ? { evidenceSource: hit.source } : {}),
            ...(kind === 'estimated' ? { isInferred: true } : {}),
            unit,
          },
          'touch',
        );
      }
    }
  }

  // =========================================================================
  // Rule 11: `spacing-off-grid` (Optional strict spacing rhythm check)
  // =========================================================================
  if (gridStepPx !== undefined) {
    for (const item of recordedGridItems) {
      const nearest = round2(Math.round(item.value / gridStepPx) * gridStepPx);
      const delta = round2(item.value - nearest);
      if (Math.abs(delta) > 1) {
        pushFinding(
          'spacing-off-grid',
          'spacing',
          'warn',
          item.subject,
          item.anchor,
          delta,
          pickLang(
            lang,
            `间距偏离 ${gridStepPx}${unit} 网格节奏：${item.desc} 实测 ${item.value}${unit}，最近合法网格值 ${nearest}${unit}（偏离 ${delta > 0 ? `+${delta}` : delta}${unit}）`,
            `Spacing off ${gridStepPx}${unit} grid: ${item.kind}(${item.direction}) measured ${item.value}${unit} vs nearest grid step ${nearest}${unit} (${delta > 0 ? `+${delta}` : delta}${unit})`,
          ),
          {
            kind: item.kind,
            direction: item.direction,
            measuredPx: item.value,
            expectedPx: nearest,
            highlightRect: item.highlightRect,
            unit,
          },
          `grid-${item.kind}-${item.direction}`,
        );
      }
    }
  }

  if (gridSkipped > 0) {
    truncatedLimit = Math.max(truncatedLimit, MAX_GRID_CHECK_ITEMS);
    candidateTruncatedQueries++;
    candidateExamined += recordedGridItems.length;
  }
  const finalizedFindings = finalizeFindings(findings, 'SP');
  const truncation: TruncationDiagnostics | undefined =
    atomTruncated || truncatedLimit > 0 || findingsTruncated
      ? {
          ...(atomTruncated
            ? {
                atoms: {
                  limit: maxAtoms,
                  total: rawAtoms.length,
                  retained: atoms.length,
                },
              }
            : {}),
          ...(truncatedLimit > 0
            ? {
                candidates: {
                  limit: truncatedLimit,
                  truncatedQueries: candidateTruncatedQueries,
                  examined: candidateExamined + formExamined,
                  ...(formExamined || formNodesVisited ? {
                    form: { limit: MAX_FORM_CANDIDATES, truncatedQueries: formTruncatedQueries, examined: formExamined },
                    formNodes: { limit: MAX_FORM_NODES, truncatedQueries: formNodeTruncations, examined: formNodesVisited },
                  } : {}),
                  ...(gridSkipped ? { gridSkipped } : {}),
                },
              }
            : {}),
          ...(findingsTruncated
            ? {
                findings: {
                  limit: MAX_SPACING_FINDINGS,
                  attempted: findingAttempts,
                  retained: finalizedFindings.length,
                },
              }
            : {}),
        }
      : undefined;

  return {
    findings: finalizedFindings,
    analysisTimeMs: round2(performance.now() - startTime),
    ...(truncation ? { truncation } : {}),
    gridCandidates,
    gridItemsChecked: recordedGridItems.length,
    resolvedSafeArea,
  };
}
