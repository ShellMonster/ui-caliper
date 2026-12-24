import { round2 } from '../../geometry.js';
import { compareCanonicalStrings } from '../../order.js';
import {
  buildBoundedSpatialIndex,
  type BoundedSpatialIndex,
} from '../../spatial-index.js';
import type { CoordUnit } from '../../types/base.js';
import type { BoxRect } from '../../types/bounds.js';
import type { ProbeVerdict } from '../../types/l0/extensions.js';
import type { PaintRef } from '../../types/paint.js';
import type { CoverageFindingCandidate, CoverageRuleOutput, CoverageRuleSkip } from './types.js';

export interface ButtonCornerRadiiInput {
  readonly tl: number;
  readonly tr: number;
  readonly br: number;
  readonly bl: number;
}

export interface GluedButtonItem {
  readonly id?: string;
  readonly scope?: string;
  readonly selector: string;
  readonly parentSelector: string;
  readonly rect: BoxRect;
  readonly visualRect?: BoxRect;
  readonly radii: ButtonCornerRadiiInput;
  readonly hasDistinctSurface: boolean;
  readonly hasFourVisibleBorders?: boolean;
  readonly inTabOrRadioGroup?: boolean;
  readonly isPaginationItem?: boolean;
  readonly isSplitDropdownToggle?: boolean;
  readonly containerWidth?: number;
}

export interface GluedButtonsEvalOptions {
  readonly frameId?: string;
  readonly scopeId?: string;
  readonly unit?: CoordUnit;
  readonly maxButtons?: number;
}

const DOUBLE_V_MIN_RADIUS_PX = 2;
const FLATTENED_SEAM_MAX_RADIUS_PX = 1;
const MIN_GLUED_GAP_PX = -1.99;
const MAX_GLUED_GAP_PX = 3.99;
const EXPECTED_BUTTON_GAP_PX = 4;
const MAX_ROW_HEIGHT_DIFF_PX = 6;
const DEFAULT_MAX_BUTTONS = 5000;
const MAX_NEIGHBOR_PROBES = 24;

export function hasDoubleVNotch(left: ButtonCornerRadiiInput, right: ButtonCornerRadiiInput): boolean {
  const leftFacingMin = Math.min(left.tr, left.br);
  const rightFacingMin = Math.min(right.tl, right.bl);
  return leftFacingMin >= DOUBLE_V_MIN_RADIUS_PX && rightFacingMin >= DOUBLE_V_MIN_RADIUS_PX;
}

export function hasFlattenedSeam(left: ButtonCornerRadiiInput, right: ButtonCornerRadiiInput): boolean {
  const leftFacingMax = Math.max(left.tr, left.br);
  const rightFacingMax = Math.max(right.tl, right.bl);
  return leftFacingMax < FLATTENED_SEAM_MAX_RADIUS_PX && rightFacingMax < FLATTENED_SEAM_MAX_RADIUS_PX;
}

export function shouldExcludeFromSegmentedTrack(buttons: readonly GluedButtonItem[]): boolean {
  if (buttons.length !== 2) return false;
  const [a, b] = buttons;
  if (a.inTabOrRadioGroup || b.inTabOrRadioGroup) return false;
  if (!a.hasDistinctSurface || !b.hasDistinctSurface) return false;
  const [left, right] = a.rect.midX <= b.rect.midX ? [a, b] : [b, a];
  return hasDoubleVNotch(left.radii, right.radii);
}

function isCarbonFullBleedSlab(left: GluedButtonItem, right: GluedButtonItem): boolean {
  const lMax = Math.max(left.radii.tl, left.radii.tr, left.radii.br, left.radii.bl);
  const rMax = Math.max(right.radii.tl, right.radii.tr, right.radii.br, right.radii.bl);
  if (lMax > 0.5 || rMax > 0.5) return false;
  if (left.rect.height < 44 || right.rect.height < 44) return false;
  if (!left.containerWidth || left.containerWidth <= 0) return false;
  return left.rect.width + right.rect.width >= left.containerWidth * 0.98;
}

function makeButtonPaintRef(item: GluedButtonItem, scopeId: string, idx: number): PaintRef {
  return {
    id: item.id ?? `W-btn-${idx}`,
    scope: item.scope ?? scopeId,
    container: item.parentSelector,
    selector: item.selector,
    rect: item.visualRect ?? item.rect,
    ...(item.id ? { atomId: item.id } : {}),
  };
}

/**
 * Pure deterministic facing-corner double-V button crowding evaluator.
 * Uses `O(n log n)` scope + vertical-band spatial bucketing + bounded horizontal sweep
 * (zero `O(n²)` all-pairs scans!) with deterministic early exit once `b.left - a.right > MAX_GLUED_GAP_PX`.
 */
export function evaluateGluedDoubleVButtons(
  buttons: readonly GluedButtonItem[],
  options: GluedButtonsEvalOptions = {},
): CoverageRuleOutput {
  const frameId = options.frameId ?? 'frame:0';
  const defaultScope = options.scopeId ?? 'doc:0';
  const unit: CoordUnit = options.unit ?? 'px';
  const maxButtons = Math.max(2, options.maxButtons ?? DEFAULT_MAX_BUTTONS);

  const candidates: CoverageFindingCandidate[] = [];
  const verdicts: ProbeVerdict[] = [];
  const skips: CoverageRuleSkip[] = [];

  if (buttons.length < 2) {
    return { candidates, verdicts, skips };
  }

  // Filter out any button with missing or empty scope — NEVER coalesce unscoped records into defaultScope!
  const scopedItems: Array<{ readonly item: GluedButtonItem; readonly vis: BoxRect; readonly scope: string }> = [];
  let missingScopeCount = 0;
  for (const item of buttons) {
    const rawScope = typeof item.scope === 'string' ? item.scope.trim() : '';
    if (rawScope.length === 0) {
      missingScopeCount++;
      continue;
    }
    scopedItems.push({
      item,
      vis: item.visualRect ?? item.rect,
      scope: rawScope,
    });
  }
  if (missingScopeCount > 0) {
    skips.push({
      rule: 'element-crowded',
      reason: 'missing-button-scope',
    });
  }
  if (scopedItems.length < 2) {
    return { candidates, verdicts, skips };
  }

  // Sort ALL candidate buttons canonically BEFORE applying `maxButtons` truncation
  // so output is 100% invariant to input array order even when truncated!
  scopedItems.sort(
    (a, b) =>
      compareCanonicalStrings(a.scope, b.scope) ||
      a.vis.top - b.vis.top ||
      a.vis.left - b.vis.left ||
      a.vis.width - b.vis.width ||
      a.vis.height - b.vis.height ||
      compareCanonicalStrings(a.item.selector, b.item.selector) ||
      compareCanonicalStrings(a.item.parentSelector, b.item.parentSelector) ||
      compareCanonicalStrings(a.item.id ?? '', b.item.id ?? ''),
  );

  let sortedRaw = scopedItems;
  if (scopedItems.length > maxButtons) {
    sortedRaw = scopedItems.slice(0, maxButtons);
    skips.push({
      rule: 'element-crowded',
      reason: 'glued-buttons-budget-truncated',
    });
  }

  const paginationRunByParent = new Map<string, number>();
  for (const entry of sortedRaw) {
    const b = entry.item;
    if (b.isPaginationItem && b.rect.width <= 36) {
      const key = `${entry.scope}|${b.parentSelector}`;
      paginationRunByParent.set(key, (paginationRunByParent.get(key) ?? 0) + 1);
    }
  }

  // Index each scope in an STR R-Tree keyed by (vis.left, vis.left, vis.top, vis.bottom)
  // so neighbor queries are O(log n), safe for ANY height (e.g. 60x400) and ANY extreme coordinate (e.g. 2^58).
  interface IndexedButton {
    readonly item: GluedButtonItem;
    readonly vis: BoxRect;
    readonly idx: number;
    readonly scope: string;
  }

  const ordered: IndexedButton[] = sortedRaw.map((entry, canonicalIndex) => ({
    ...entry,
    idx: canonicalIndex + 1,
  }));

  const byScopeEntries = new Map<string, IndexedButton[]>();
  for (const entry of ordered) {
    let arr = byScopeEntries.get(entry.scope);
    if (!arr) {
      arr = [];
      byScopeEntries.set(entry.scope, arr);
    }
    arr.push(entry);
  }

  const treeByScope = new Map<string, BoundedSpatialIndex<IndexedButton>>();
  for (const [scopeKey, arr] of byScopeEntries) {
    if (arr.length < 2) continue;
    treeByScope.set(
      scopeKey,
      buildBoundedSpatialIndex(
        arr.map((entry) => ({
          minX: entry.vis.left,
          maxX: entry.vis.left,
          minY: entry.vis.top,
          maxY: entry.vis.bottom,
          orderKey: entry.idx,
          value: entry,
        })),
      ),
    );
  }

  const seenPairs = new Set<string>();
  const exhaustedSkips = new Set<string>();

  for (const entryA of ordered) {
    const { item: a, vis: visA, scope: scopeA } = entryA;
    const scopeTree = treeByScope.get(scopeA);
    if (!scopeTree) continue;

    const minTargetLeft = visA.right + MIN_GLUED_GAP_PX - 1;
    const maxTargetLeft = visA.right + MAX_GLUED_GAP_PX + 1;
    const queryRes = scopeTree.queryBounded(
      minTargetLeft,
      visA.top,
      maxTargetLeft,
      visA.bottom,
      {
        maxResults: MAX_NEIGHBOR_PROBES * 4,
        maxNodesVisited: 256,
        maxEntriesVisited: 256,
      },
    );

    const candidatesSorted = queryRes.items
      .filter((b) => b !== entryA)
      .sort((x, y) => x.vis.left - y.vis.left || x.idx - y.idx);

    let nearestRight: IndexedButton | null = null;
    let nearestRightGap = Infinity;
    let probeBudgetExhausted = !queryRes.complete;
    let probes = 0;

    for (const cand of candidatesSorted) {
      const visB = cand.vis;
      const gapX = round2(visB.left - visA.right);
      if (gapX > MAX_GLUED_GAP_PX) break;
      if (nearestRight !== null && gapX >= nearestRightGap) break;

      if (probes >= MAX_NEIGHBOR_PROBES) {
        probeBudgetExhausted = true;
        break;
      }
      probes++;
      if (visB.midX < visA.midX) continue;
      if (gapX < MIN_GLUED_GAP_PX) continue;

      const vOverlap = Math.min(visA.bottom, visB.bottom) - Math.max(visA.top, visB.top);
      const minH = Math.min(visA.height, visB.height);
      if (minH <= 0 || vOverlap < minH * 0.5) continue;
      if (Math.abs(visA.height - visB.height) > MAX_ROW_HEIGHT_DIFF_PX) continue;

      if (gapX < nearestRightGap) {
        nearestRightGap = gapX;
        nearestRight = cand;
      }
    }

    // Whenever bounded STR retrieval or neighbor probe budget was exhausted, an unvisited
    // nearer exempt neighbor (e.g. tab/radio/split button) could exist. Withdraw any
    // unverified further crowded candidate and emit an explicit budget skip instead.
    if (probeBudgetExhausted) {
      nearestRight = null;
      const skipKey = `${scopeA}|${a.selector}|${entryA.idx}`;
      if (!exhaustedSkips.has(skipKey)) {
        exhaustedSkips.add(skipKey);
        skips.push({
          rule: 'element-crowded',
          witnessId: a.id ?? `W-btn-${entryA.idx}`,
          reason: 'neighbor-probe-budget-exhausted',
        });
      }
      continue;
    }

    if (!nearestRight || nearestRightGap > MAX_GLUED_GAP_PX) continue;

    const left = a;
    const right = nearestRight.item;
    const pairKey = `${scopeA}|${left.selector}|${right.selector}`;
    if (seenPairs.has(pairKey)) continue;
    seenPairs.add(pairKey);

    const leftRef = makeButtonPaintRef(left, defaultScope, entryA.idx);
    const rightRef = makeButtonPaintRef(right, defaultScope, nearestRight.idx);

    if (!left.hasDistinctSurface || !right.hasDistinctSurface) {
      verdicts.push({
        subject: rightRef,
        rule: 'element-crowded',
        state: 'passed',
        reason: 'ghost-or-transparent-surface',
      });
      continue;
    }

    if (left.inTabOrRadioGroup || right.inTabOrRadioGroup) {
      verdicts.push({
        subject: rightRef,
        rule: 'element-crowded',
        state: 'passed',
        reason: 'semantic-tab-or-radio-group',
      });
      continue;
    }

    if (
      left.isPaginationItem &&
      right.isPaginationItem &&
      (paginationRunByParent.get(`${scopeA}|${left.parentSelector}`) ?? 0) >= 4
    ) {
      verdicts.push({
        subject: rightRef,
        rule: 'element-crowded',
        state: 'passed',
        reason: 'compact-pagination-run',
      });
      continue;
    }

    if (
      left.parentSelector === right.parentSelector &&
      Math.abs(left.rect.height - right.rect.height) <= 1 &&
      nearestRightGap <= 1 &&
      right.isSplitDropdownToggle &&
      right.rect.width <= 40
    ) {
      verdicts.push({
        subject: rightRef,
        rule: 'element-crowded',
        state: 'passed',
        reason: 'split-button-join',
      });
      continue;
    }

    if (isCarbonFullBleedSlab(left, right)) {
      verdicts.push({
        subject: rightRef,
        rule: 'element-crowded',
        state: 'passed',
        reason: 'full-bleed-slab-join',
      });
      continue;
    }

    const flattened = hasFlattenedSeam(left.radii, right.radii);
    if (flattened) {
      const outerMax = Math.max(left.radii.tl, left.radii.bl, right.radii.tr, right.radii.br);
      if (outerMax >= DOUBLE_V_MIN_RADIUS_PX && nearestRightGap >= -1.5 && nearestRightGap <= 0.5) {
        verdicts.push({
          subject: rightRef,
          rule: 'element-crowded',
          state: 'passed',
          reason: 'intentional-flattened-button-group',
        });
        continue;
      }
      continue;
    }

    if (!hasDoubleVNotch(left.radii, right.radii)) {
      verdicts.push({
        subject: rightRef,
        rule: 'element-crowded',
        state: 'passed',
        reason: 'no-double-v-notch',
      });
      continue;
    }

    const visL = visA;
    const visR = nearestRight.vis;
    const seamX = round2((visL.right + visR.left) / 2);
    const bandL = round2(Math.min(visL.right, seamX - 1));
    const bandR = round2(Math.max(visR.left, seamX + 1));
    const bandT = round2(Math.min(visL.top, visR.top));
    const bandB = round2(Math.max(visL.bottom, visR.bottom));
    const bandW = round2(Math.max(2, bandR - bandL));
    const bandH = round2(Math.max(1, bandB - bandT));

    candidates.push({
      rule: 'element-crowded',
      axis: 'spacing',
      severity: 'warn',
      subject: rightRef,
      anchor: leftRef,
      witnessId: `W-glued-${candidates.length + 1}`,
      frameId,
      deltaKind: 'unit',
      deltaValue: nearestRightGap,
      unit,
      message: `Adjacent rounded buttons ${left.selector} and ${right.selector} have a double-V seam gap of ${nearestRightGap}${unit} (expected >= ${EXPECTED_BUTTON_GAP_PX}${unit})`,
      spacingMetrics: {
        kind: 'gap',
        direction: 'horizontal',
        measuredPx: nearestRightGap,
        expectedPx: EXPECTED_BUTTON_GAP_PX,
        highlightRect: {
          left: bandL,
          top: bandT,
          right: round2(bandL + bandW),
          bottom: bandB,
          width: bandW,
          height: bandH,
          midX: round2(bandL + bandW / 2),
          midY: round2(bandT + bandH / 2),
        },
        evidenceSource: 'dom-layout',
        unit,
      },
    });
    verdicts.push({
      subject: rightRef,
      rule: 'element-crowded',
      state: 'failed',
      reason: 'double-v-glued-buttons',
    });
  }

  return { candidates, verdicts, skips };
}
