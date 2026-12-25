import { resolveSpatialBounds, validateAtomBoundsEvidence } from '../../evidence/bounds.js';
import { defaultUnitForPlatform, validatePlatformKind } from '../../evidence/confidence.js';
import {
  resolveSafeAreaInsets,
  validateSafeAreaInsets,
  validateSnapshotSafeArea,
  type ResolvedSafeArea,
} from '../../evidence/safe-area.js';
import { finalizeFindings } from '../../finding-collector.js';
import {
  horizontalRectOverlap,
  intersectBoxRects,
  makeBoxRect,
  round2,
  validateFiniteRange as validateCoreFiniteRange,
  validateViewportDimensions,
  verticalRectOverlap,
} from '../../geometry.js';
import { normalizeReportLang } from '../../i18n.js';
import { retainCanonicalAtoms } from '../../order.js';
import {
  buildBoundedSpatialIndex,
  DEFAULT_SPATIAL_MAX_ENTRIES,
  DEFAULT_SPATIAL_MAX_NODES,
  DEFAULT_SPATIAL_MAX_PREDICATE_CALLS,
  obbIntersects,
  type BoundedSpatialIndex,
  type SpatialIndex,
  type SpatialQueryBudget,
  type SpatialStopReason,
} from '../../spatial-index.js';
import type { VisualAtom } from '../../types/atom.js';
import type { CoordUnit, FindingAxis, LayerKind, PlatformKind, ReportLang } from '../../types/base.js';
import type { BoxRect, SafeAreaInsets, SnapshotSafeArea } from '../../types/bounds.js';
import type { FindingRule, LayoutFinding, SpacingAnnotation } from '../../types/l0/finding.js';
import type { TruncationDiagnostics } from '../../types/l0/metrics.js';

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
): BoundedSpatialIndex<FrameAtomIndexEntry> {
  return buildBoundedSpatialIndex(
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

export const HARD_MAX_ATOMS = 5000;
export const MAX_ACTIVE_WINDOW = 64;
export const MAX_SPACING_FINDINGS = 200;
export const MAX_GRID_CHECK_ITEMS = 250;
export const MAX_COMPARISONS_PER_ATOM = 96;
export const MAX_BLOCK_COMPARISONS = 64;
export const MAX_FORM_CANDIDATES = 96;
export const MAX_FORM_NODES = 512;
export const MAX_RULE_SPATIAL_BUDGET = 262_144;
export const MAX_FRAME_SPATIAL_BUDGET = 524_288;

function validateFiniteRange(
  name: string,
  value: number | undefined,
  fallback: number,
  min: number,
  max: number,
): number {
  return validateCoreFiniteRange('SpacingRuleOptions', name, value, fallback, min, max);
}

function validateOptionalRange(
  name: string,
  value: number | undefined,
  min: number,
  max: number,
): number | undefined {
  if (value === undefined) return undefined;
  return validateCoreFiniteRange('SpacingRuleOptions', name, value, min, min, max);
}

export function verticalOverlap(a: VisualAtom, b: VisualAtom): number {
  return verticalRectOverlap(a.rect, b.rect);
}

export function horizontalOverlap(a: VisualAtom, b: VisualAtom): number {
  return horizontalRectOverlap(a.rect, b.rect);
}

/**
 * Returns the effective visible bounds for `element-overlap` collision checks:
 * when an element is clipped by a scroll/overflow ancestor (`visibleRect`),
 * only its visible region can visibly overlap another element.
 */
export function resolveOverlapRect(atom: VisualAtom): BoxRect {
  return atom.visibleRect ?? atom.rect;
}

export function areAncestorRelated(
  a: VisualAtom,
  b: VisualAtom,
  ancestorSets: ReadonlyMap<string, ReadonlySet<string>>,
): boolean {
  if (a.id === b.id) return true;
  return (
    (ancestorSets.get(a.id)?.has(b.id) ?? false) ||
    (ancestorSets.get(b.id)?.has(a.id) ?? false)
  );
}

export interface RecordedGridMeasurement {
  readonly kind: 'gap' | 'padding';
  readonly direction: 'horizontal' | 'vertical' | 'left' | 'right' | 'top' | 'bottom';
  readonly value: number;
  readonly subject: VisualAtom;
  readonly anchor: VisualAtom;
  readonly highlightRect: BoxRect;
  readonly desc: string;
}

export interface CardOwnershipState {
  readonly cardAtoms: readonly VisualAtom[];
  readonly cardChildren: Map<string, VisualAtom[]>;
  readonly cardDepthById: Map<string, number>;
}

export interface CardPaddingStat {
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
  readonly stretchUnverified?: boolean;
}

const EMPTY_STRING_SET: ReadonlySet<string> = new Set();

export type VisitBudgetStopReason = Exclude<SpatialStopReason, 'max-results'>;

function defaultVisitCapForReason(reason: VisitBudgetStopReason): number {
  if (reason === 'max-nodes') return DEFAULT_SPATIAL_MAX_NODES;
  if (reason === 'max-predicate-calls') return DEFAULT_SPATIAL_MAX_PREDICATE_CALLS;
  return DEFAULT_SPATIAL_MAX_ENTRIES;
}

/**
 * Single stable-shape evaluation session created once per `analyzeSpacingAndGeometry` invocation.
 * Holds read-only canonical atom structures and encapsulates all private finding/grid/truncation ledgers.
 */
export class SpacingEvalSession {
  readonly startTime: number;
  readonly viewport: { readonly width: number; readonly height: number };
  readonly platform: PlatformKind;
  readonly unit: CoordUnit;
  readonly lang: ReportLang;
  readonly layerKind?: LayerKind;
  readonly hasDockedSidebar: boolean;
  readonly maxAtoms: number;
  readonly gapMin: number;
  readonly gapMax: number;
  readonly maxGroupGap: number;
  readonly gridStepPx?: number;
  readonly customMinTouchTarget?: number;
  readonly separators: readonly BoxRect[];
  readonly resolvedSafeArea: ResolvedSafeArea;

  readonly rawAtomCount: number;
  readonly atomTruncated: boolean;
  readonly canonicalAtoms: readonly VisualAtom[];
  readonly canonicalIndex: ReadonlyMap<VisualAtom, number>;
  readonly atomById: ReadonlyMap<string, VisualAtom>;
  readonly ancestorSets: ReadonlyMap<string, ReadonlySet<string>>;
  readonly sharedAtomIndex: SpatialIndex<FrameAtomIndexEntry> | null;

  private readonly frameSpatialBudget: SpatialQueryBudget = {
    nodesRemaining: MAX_FRAME_SPATIAL_BUDGET,
    entriesRemaining: MAX_FRAME_SPATIAL_BUDGET,
    predicateCallsRemaining: MAX_FRAME_SPATIAL_BUDGET,
  };
  private readonly findings: LayoutFinding[] = [];
  private readonly seenKeys = new Set<string>();
  private readonly recordedGridItems: RecordedGridMeasurement[] = [];
  private gridCandidates = 0;
  private gridSkipped = 0;
  private truncatedLimit = 0;
  private candidateTruncatedQueries = 0;
  private candidateExamined = 0;
  private visitBudgetLimit = 0;
  private visitBudgetTruncatedQueries = 0;
  private visitBudgetExamined = 0;
  private readonly visitBudgetReasons: Partial<Record<VisitBudgetStopReason, number>> = {};
  private formTruncatedQueries = 0;
  private formExamined = 0;
  private formNodesVisited = 0;
  private formNodeTruncations = 0;
  private findingAttempts = 0;
  private findingsTruncated = false;

  constructor(
    rawAtoms: readonly VisualAtom[],
    viewport: { readonly width: number; readonly height: number },
    userOptions: SpacingRuleOptions = {},
    internalContext?: SpacingInternalContext,
  ) {
    validateViewportDimensions(viewport);
    this.startTime = performance.now();
    this.viewport = viewport;
    this.platform = userOptions.platform ?? 'web';
    validatePlatformKind(this.platform);
    this.unit = userOptions.unit ?? defaultUnitForPlatform(this.platform);
    this.lang = normalizeReportLang(userOptions.lang);
    this.layerKind = userOptions.layerKind;
    this.hasDockedSidebar = Boolean(userOptions.hasDockedSidebar);
    this.maxAtoms = Math.floor(
      validateFiniteRange('maxAtoms', userOptions.maxAtoms, 1200, 1, HARD_MAX_ATOMS),
    );
    this.gapMin = validateFiniteRange(
      'siblingGapNearMissMinPx',
      userOptions.siblingGapNearMissMinPx,
      2,
      0.5,
      30,
    );
    this.gapMax = validateFiniteRange(
      'siblingGapNearMissMaxPx',
      userOptions.siblingGapNearMissMaxPx,
      16,
      this.gapMin,
      60,
    );
    this.maxGroupGap = validateFiniteRange(
      'maxSiblingGroupGapPx',
      userOptions.maxSiblingGroupGapPx,
      120,
      16,
      600,
    );
    this.gridStepPx = validateOptionalRange('gridStepPx', userOptions.gridStepPx, 2, 32);
    this.customMinTouchTarget = validateOptionalRange(
      'minTouchTargetPx',
      userOptions.minTouchTargetPx,
      16,
      96,
    );
    this.separators = userOptions.separators ?? [];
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
    this.resolvedSafeArea = resolveSafeAreaInsets(
      this.platform,
      viewport,
      userOptions.safeAreaInsets,
      userOptions.snapshotSafeArea,
    );

    this.rawAtomCount = rawAtoms.length;
    this.atomTruncated = rawAtoms.length > this.maxAtoms;
    this.canonicalAtoms =
      internalContext?.canonicalAtoms && internalContext.canonicalAtoms.length <= this.maxAtoms
        ? internalContext.canonicalAtoms
        : retainCanonicalAtoms(rawAtoms, this.maxAtoms);

    const canonicalIndex = new Map<VisualAtom, number>();
    const atomById = new Map<string, VisualAtom>();
    const ancestorSets = new Map<string, ReadonlySet<string>>();
    const ancestorSetByArray = new Map<readonly string[], ReadonlySet<string>>();
    for (const [index, atom] of this.canonicalAtoms.entries()) {
      canonicalIndex.set(atom, index);
      atomById.set(atom.id, atom);
      const ancIds = atom.ancestorAtomIds;
      if (ancIds.length === 0) {
        ancestorSets.set(atom.id, EMPTY_STRING_SET);
      } else {
        let cached = ancestorSetByArray.get(ancIds);
        if (!cached) {
          cached = new Set(ancIds);
          ancestorSetByArray.set(ancIds, cached);
        }
        ancestorSets.set(atom.id, cached);
      }
    }
    this.canonicalIndex = canonicalIndex;
    this.atomById = atomById;
    this.ancestorSets = ancestorSets;

    this.sharedAtomIndex =
      this.canonicalAtoms.length >= 2
        ? (internalContext?.sharedAtomIndex ?? buildFrameAtomSpatialIndex(this.canonicalAtoms))
        : null;
  }

  isFindingsFull(): boolean {
    if (this.findings.length >= MAX_SPACING_FINDINGS) {
      this.findingsTruncated = true;
      return true;
    }
    return false;
  }

  pushFinding(
    rule: FindingRule,
    axis: FindingAxis,
    severity: 'error' | 'warn',
    subject: VisualAtom,
    anchor: VisualAtom,
    deltaPx: number,
    message: string,
    spacingMetrics: SpacingAnnotation,
    dedupeSuffix = '',
  ): void {
    const a = this.canonicalIndex.get(subject)!;
    const b = this.canonicalIndex.get(anchor)!;
    // Cards can anchor each other on different axes. Only merge equal signed
    // deviations for the same subject and reference, regardless of side.
    const key =
      rule === 'card-padding-inconsistent'
        ? `${rule}:${a}|${b}:${round2(deltaPx)}`
        : `${rule}:${Math.min(a, b)}|${Math.max(a, b)}:${dedupeSuffix}`;
    if (this.seenKeys.has(key)) return;
    this.findingAttempts++;
    if (this.findings.length >= MAX_SPACING_FINDINGS) {
      this.findingsTruncated = true;
      return;
    }
    this.seenKeys.add(key);
    this.findings.push({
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
  }

  recordGridCandidate(): void {
    this.gridCandidates++;
  }

  recordGridMeasurement(item: RecordedGridMeasurement): void {
    if (this.recordedGridItems.length >= MAX_GRID_CHECK_ITEMS) {
      this.gridSkipped++;
      return;
    }
    this.recordedGridItems.push(item);
  }

  getRecordedGridItems(): readonly RecordedGridMeasurement[] {
    return this.recordedGridItems;
  }

  createRuleSpatialBudget(ruleCap = MAX_RULE_SPATIAL_BUDGET): SpatialQueryBudget {
    return {
      nodesRemaining: Math.min(ruleCap, this.frameSpatialBudget.nodesRemaining),
      entriesRemaining: Math.min(ruleCap, this.frameSpatialBudget.entriesRemaining),
      predicateCallsRemaining: Math.min(ruleCap, this.frameSpatialBudget.predicateCallsRemaining),
    };
  }

  commitRuleSpatialBudget(
    allocated: { readonly nodes: number; readonly entries: number; readonly predicateCalls: number },
    remaining: SpatialQueryBudget,
  ): void {
    this.frameSpatialBudget.nodesRemaining = Math.max(
      0,
      this.frameSpatialBudget.nodesRemaining - Math.max(0, allocated.nodes - remaining.nodesRemaining),
    );
    this.frameSpatialBudget.entriesRemaining = Math.max(
      0,
      this.frameSpatialBudget.entriesRemaining -
        Math.max(0, allocated.entries - remaining.entriesRemaining),
    );
    this.frameSpatialBudget.predicateCallsRemaining = Math.max(
      0,
      this.frameSpatialBudget.predicateCallsRemaining -
        Math.max(0, allocated.predicateCalls - remaining.predicateCallsRemaining),
    );
  }

  consumeCandidateStats(examined: number, truncated: boolean, limit: number): void {
    this.candidateExamined += examined;
    if (truncated) {
      this.truncatedLimit = Math.max(this.truncatedLimit, limit);
      this.candidateTruncatedQueries++;
    }
  }

  /**
   * Records stats for a visit-bounded spatial/index query, distinguishing
   * hit-count truncation (`max-results`) from visit-budget stops (`max-nodes` /
   * `max-entries` / `max-predicate-calls`).
   */
  consumeSpatialQueryStats(
    examined: number,
    stopReason: SpatialStopReason | undefined,
    hitLimit: number,
    visitLimit?: number,
  ): void {
    this.candidateExamined += examined;
    if (!stopReason) return;
    if (stopReason === 'max-results') {
      this.truncatedLimit = Math.max(this.truncatedLimit, hitLimit);
      this.candidateTruncatedQueries++;
      return;
    }
    const effectiveVisitLimit = visitLimit ?? defaultVisitCapForReason(stopReason);
    this.truncatedLimit = Math.max(this.truncatedLimit, effectiveVisitLimit);
    this.candidateTruncatedQueries++;
    this.visitBudgetLimit = Math.max(this.visitBudgetLimit, effectiveVisitLimit);
    this.visitBudgetTruncatedQueries++;
    this.visitBudgetExamined += examined;
    this.visitBudgetReasons[stopReason] = (this.visitBudgetReasons[stopReason] ?? 0) + 1;
  }

  consumeFormSearchStats(
    examined: number,
    nodesVisited: number,
    stoppedBy?: 'nodes' | 'candidates',
  ): void {
    this.formExamined += examined;
    this.formNodesVisited += nodesVisited;
    if (stoppedBy) {
      this.formTruncatedQueries++;
      if (stoppedBy === 'nodes') this.formNodeTruncations++;
      this.candidateTruncatedQueries++;
      this.truncatedLimit = Math.max(
        this.truncatedLimit,
        stoppedBy === 'nodes' ? MAX_FORM_NODES : MAX_FORM_CANDIDATES,
      );
    }
  }

  finalize(): SpacingAnalysisResult {
    if (this.gridSkipped > 0) {
      this.truncatedLimit = Math.max(this.truncatedLimit, MAX_GRID_CHECK_ITEMS);
      this.candidateTruncatedQueries++;
      this.candidateExamined += this.recordedGridItems.length;
    }
    const finalizedFindings = finalizeFindings(this.findings, 'SP');
    const truncation: TruncationDiagnostics | undefined =
      this.atomTruncated || this.truncatedLimit > 0 || this.findingsTruncated
        ? {
            ...(this.atomTruncated
              ? {
                  atoms: {
                    limit: this.maxAtoms,
                    total: this.rawAtomCount,
                    retained: this.canonicalAtoms.length,
                  },
                }
              : {}),
            ...(this.truncatedLimit > 0
              ? {
                  candidates: {
                    limit: this.truncatedLimit,
                    truncatedQueries: this.candidateTruncatedQueries,
                    examined: this.candidateExamined + this.formExamined,
                    ...(this.formExamined || this.formNodesVisited
                      ? {
                          form: {
                            limit: MAX_FORM_CANDIDATES,
                            truncatedQueries: this.formTruncatedQueries,
                            examined: this.formExamined,
                          },
                          formNodes: {
                            limit: MAX_FORM_NODES,
                            truncatedQueries: this.formNodeTruncations,
                            examined: this.formNodesVisited,
                          },
                        }
                      : {}),
                    ...(this.visitBudgetTruncatedQueries > 0
                      ? {
                          visitBudget: {
                            limit: this.visitBudgetLimit,
                            truncatedQueries: this.visitBudgetTruncatedQueries,
                            examined: this.visitBudgetExamined,
                            reasons: { ...this.visitBudgetReasons },
                          },
                        }
                      : {}),
                    ...(this.gridSkipped ? { gridSkipped: this.gridSkipped } : {}),
                  },
                }
              : {}),
            ...(this.findingsTruncated
              ? {
                  findings: {
                    limit: MAX_SPACING_FINDINGS,
                    attempted: this.findingAttempts,
                    retained: finalizedFindings.length,
                  },
                }
              : {}),
          }
        : undefined;

    return {
      findings: finalizedFindings,
      analysisTimeMs: round2(performance.now() - this.startTime),
      ...(truncation ? { truncation } : {}),
      gridCandidates: this.gridCandidates,
      gridItemsChecked: this.recordedGridItems.length,
      resolvedSafeArea: this.resolvedSafeArea,
    };
  }
}

export interface AtomOverlapMatch {
  readonly hitOx: number;
  readonly hitOy: number;
  readonly penetrationDepth: number;
  readonly overlapRect: BoxRect;
}

/**
 * Shared exact overlap resolver (line-box + OBB/SAT + scroll-clipped visible bounds)
 * used by both `collision.ts` and `blocks.ts`.
 */
export function resolveExactAtomOverlap(
  cur: VisualAtom,
  peer: VisualAtom,
  curHasLines: boolean,
  peerHasLines: boolean,
  ox: number,
  oy: number,
  minDim: number,
  minArea: number,
): AtomOverlapMatch | null {
  const curEff = resolveOverlapRect(cur);
  const peerEff = resolveOverlapRect(peer);
  if (curHasLines || peerHasLines) {
    const clipRects = (rects: readonly BoxRect[], clip: BoxRect | undefined): readonly BoxRect[] => {
      if (!clip) return rects;
      const out: BoxRect[] = [];
      for (let i = 0; i < rects.length; i++) {
        const inter = intersectBoxRects(rects[i], clip);
        if (inter) out.push(inter);
      }
      return out;
    };
    const curRects = curHasLines ? clipRects(cur.textLineRects!, cur.visibleRect) : [curEff];
    const peerRects = peerHasLines ? clipRects(peer.textLineRects!, peer.visibleRect) : [peerEff];
    let bestArea = 0;
    let best: AtomOverlapMatch | null = null;
    for (let ai = 0; ai < curRects.length; ai++) {
      const ra = curRects[ai];
      for (let bi = 0; bi < peerRects.length; bi++) {
        const rb = peerRects[bi];
        const lOx = Math.min(ra.right, rb.right) - Math.max(ra.left, rb.left);
        const lOy = Math.min(ra.bottom, rb.bottom) - Math.max(ra.top, rb.top);
        if (lOx >= minDim && lOy >= minDim && lOx * lOy >= minArea) {
          const sat = obbIntersects(
            ra,
            curHasLines || cur.visibleRect ? undefined : cur.orientedQuad,
            rb,
            peerHasLines || peer.visibleRect ? undefined : peer.orientedQuad,
          );
          if (sat.intersects && sat.penetrationDepth >= minDim && lOx * lOy > bestArea) {
            bestArea = lOx * lOy;
            best = {
              hitOx: lOx,
              hitOy: lOy,
              penetrationDepth: sat.penetrationDepth,
              overlapRect: makeBoxRect(
                Math.max(ra.left, rb.left),
                Math.max(ra.top, rb.top),
                Math.min(ra.right, rb.right),
                Math.min(ra.bottom, rb.bottom),
              ),
            };
          }
        }
      }
    }
    return best;
  }

  const sat =
    cur.orientedQuad || peer.orientedQuad
      ? obbIntersects(cur.rect, cur.orientedQuad, peer.rect, peer.orientedQuad)
      : obbIntersects(curEff, undefined, peerEff, undefined);
  if (!sat.intersects || sat.penetrationDepth < minDim) return null;
  const effPenetration = Math.min(sat.penetrationDepth, ox, oy);
  if (effPenetration < minDim) return null;
  return {
    hitOx: ox,
    hitOy: oy,
    penetrationDepth: effPenetration,
    overlapRect: makeBoxRect(
      Math.max(curEff.left, peerEff.left),
      Math.max(curEff.top, peerEff.top),
      Math.min(curEff.right, peerEff.right),
      Math.min(curEff.bottom, peerEff.bottom),
    ),
  };
}

/**
 * Shared bounded-active-window row/column band clustering (`O(N log N)`) used by
 * `gaps.ts` (sibling rows & columns) and `grid-columns.ts` (peer card rows).
 */
export function clusterAtomsIntoBands(
  atoms: readonly VisualAtom[],
  axis: 'horizontal' | 'vertical',
  session: SpacingEvalSession,
  extraCanJoin?: (ref: VisualAtom, cur: VisualAtom) => boolean,
): VisualAtom[][] {
  const { ancestorSets } = session;
  const sorted =
    axis === 'horizontal'
      ? [...atoms].sort((a, b) => a.rect.top - b.rect.top || a.rect.left - b.rect.left)
      : [...atoms].sort((a, b) => a.rect.left - b.rect.left || a.rect.top - b.rect.top);
  const active: Array<{ items: VisualAtom[]; maxEnd: number; ref: VisualAtom }> = [];
  const completed: VisualAtom[][] = [];

  for (const cur of sorted) {
    const start = axis === 'horizontal' ? cur.rect.top : cur.rect.left;
    const end = axis === 'horizontal' ? cur.rect.bottom : cur.rect.right;
    let placed = false;
    for (let i = active.length - 1; i >= 0; i--) {
      const band = active[i];
      if (band.maxEnd < start) {
        if (band.items.length >= 2) completed.push(band.items);
        active.splice(i, 1);
        continue;
      }
      const ov =
        axis === 'horizontal' ? verticalOverlap(band.ref, cur) : horizontalOverlap(band.ref, cur);
      const minSpan =
        axis === 'horizontal'
          ? Math.min(band.ref.rect.height, cur.rect.height)
          : Math.min(band.ref.rect.width, cur.rect.width);
      if (
        minSpan > 0 &&
        ov >= minSpan * 0.5 &&
        (!extraCanJoin || extraCanJoin(band.ref, cur)) &&
        !areAncestorRelated(band.ref, cur, ancestorSets)
      ) {
        band.items.push(cur);
        if (end > band.maxEnd) band.maxEnd = end;
        placed = true;
        break;
      }
    }
    if (!placed) {
      if (active.length >= MAX_ACTIVE_WINDOW) {
        session.consumeCandidateStats(active.length, true, MAX_ACTIVE_WINDOW);
        const evicted = active.shift();
        if (evicted && evicted.items.length >= 2) completed.push(evicted.items);
      }
      active.push({ items: [cur], maxEnd: end, ref: cur });
    }
  }
  for (const band of active) {
    if (band.items.length >= 2) completed.push(band.items);
  }
  return completed;
}
