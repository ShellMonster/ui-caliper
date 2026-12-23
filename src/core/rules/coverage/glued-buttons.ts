import { round2 } from '../../geometry.js';
import { compareCanonicalStrings } from '../../order.js';
import type { CoordUnit } from '../../types/base.js';
import type { BoxRect } from '../../types/bounds.js';
import type { ProbeVerdict } from '../../types/l0/extensions.js';
import type { PaintRef } from '../../types/paint.js';
import type { CoverageFindingCandidate, CoverageRuleOutput } from './types.js';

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
}

const DOUBLE_V_MIN_RADIUS_PX = 2;
const FLATTENED_SEAM_MAX_RADIUS_PX = 1;
const MIN_GLUED_GAP_PX = -1.99;
const MAX_GLUED_GAP_PX = 3.99;
const EXPECTED_BUTTON_GAP_PX = 4;
const MAX_ROW_HEIGHT_DIFF_PX = 6;

/**
 * Double V-Notch predicate: both facing corners of the left button (TR, BR) and
 * both facing corners of the right button (TL, BL) have radius >= 2px.
 */
export function hasDoubleVNotch(left: ButtonCornerRadiiInput, right: ButtonCornerRadiiInput): boolean {
  const leftFacingMin = Math.min(left.tr, left.br);
  const rightFacingMin = Math.min(right.tl, right.bl);
  return leftFacingMin >= DOUBLE_V_MIN_RADIUS_PX && rightFacingMin >= DOUBLE_V_MIN_RADIUS_PX;
}

/**
 * Flattened seam predicate: all four facing corners along the seam are squared (`< 1px`),
 * characteristic of intentional `ButtonGroup` / `Space.Compact` joined controls.
 */
export function hasFlattenedSeam(left: ButtonCornerRadiiInput, right: ButtonCornerRadiiInput): boolean {
  const leftFacingMax = Math.max(left.tr, left.br);
  const rightFacingMax = Math.max(right.tl, right.bl);
  return leftFacingMax < FLATTENED_SEAM_MAX_RADIUS_PX && rightFacingMax < FLATTENED_SEAM_MAX_RADIUS_PX;
}

/**
 * Pure core guard rejecting styled 2-button action wrappers (like `[Cancel][Save]`)
 * from being swallowed by `isSegmentedTrack` when both buttons carry independent
 * rounded corners and lack tab/radio/exclusive-selection semantics.
 */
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
 * Detects two adjacent `hasDistinctSurface=true` buttons with facing corner radii >= 2px
 * and horizontal visual gap in `[-1.99, 3.99]px` (closing both the subpixel/negative-margin
 * dead zone and JSX collapsed-space gaps), while strictly exempting `ButtonGroup`/`Space.Compact`
 * flattened seams, split buttons, tablists/radiogroups, compact pagination runs, ghost toolbars,
 * and Carbon 50/50 full-bleed slabs.
 */
export function evaluateGluedDoubleVButtons(
  buttons: readonly GluedButtonItem[],
  options: GluedButtonsEvalOptions = {},
): CoverageRuleOutput {
  const frameId = options.frameId ?? 'frame:0';
  const defaultScope = options.scopeId ?? 'doc:0';
  const unit: CoordUnit = options.unit ?? 'px';

  const candidates: CoverageFindingCandidate[] = [];
  const verdicts: ProbeVerdict[] = [];

  if (buttons.length < 2) {
    return { candidates, verdicts, skips: [] };
  }

  // Group pagination items per parent to exempt compact numeric pagination runs (>= 4 narrow items).
  const paginationRunByParent = new Map<string, number>();
  for (const b of buttons) {
    if (b.isPaginationItem && b.rect.width <= 36) {
      paginationRunByParent.set(b.parentSelector, (paginationRunByParent.get(b.parentSelector) ?? 0) + 1);
    }
  }

  // Deterministic order by scope, top, left, selector.
  const ordered = [...buttons].sort(
    (a, b) =>
      compareCanonicalStrings(a.scope ?? defaultScope, b.scope ?? defaultScope) ||
      a.rect.top - b.rect.top ||
      a.rect.left - b.rect.left ||
      compareCanonicalStrings(a.selector, b.selector),
  );

  // Check pairwise horizontally adjacent buttons on the same row.
  const seenPairs = new Set<string>();
  for (let i = 0; i < ordered.length; i++) {
    const a = ordered[i];
    const scopeA = a.scope ?? defaultScope;
    const visA = a.visualRect ?? a.rect;

    // Find immediate right neighbor on the same row.
    let nearestRight: GluedButtonItem | null = null;
    let nearestRightGap = Infinity;
    let nearestRightIdx = -1;

    for (let j = 0; j < ordered.length; j++) {
      if (i === j) continue;
      const b = ordered[j];
      const scopeB = b.scope ?? defaultScope;
      if (scopeA !== scopeB) continue;

      const visB = b.visualRect ?? b.rect;
      if (visB.midX < visA.midX) continue;

      // Same-row criteria: vertical overlap >= 50% of shorter button and height diff <= 6px.
      const vOverlap = Math.min(visA.bottom, visB.bottom) - Math.max(visA.top, visB.top);
      const minH = Math.min(visA.height, visB.height);
      if (minH <= 0 || vOverlap < minH * 0.5) continue;
      if (Math.abs(visA.height - visB.height) > MAX_ROW_HEIGHT_DIFF_PX) continue;

      const gapX = round2(visB.left - visA.right);
      if (gapX < MIN_GLUED_GAP_PX) continue;
      if (gapX < nearestRightGap) {
        nearestRightGap = gapX;
        nearestRight = b;
        nearestRightIdx = j;
      }
    }

    if (!nearestRight || nearestRightGap > MAX_GLUED_GAP_PX) continue;

    const left = a;
    const right = nearestRight;
    const pairKey = `${scopeA}|${left.selector}|${right.selector}`;
    if (seenPairs.has(pairKey)) continue;
    seenPairs.add(pairKey);

    const leftRef = makeButtonPaintRef(left, defaultScope, i + 1);
    const rightRef = makeButtonPaintRef(right, defaultScope, nearestRightIdx + 1);

    // Exempt ghost / borderless toolbar buttons.
    if (!left.hasDistinctSurface || !right.hasDistinctSurface) {
      verdicts.push({
        subject: rightRef,
        rule: 'element-crowded',
        state: 'passed',
        reason: 'ghost-or-transparent-surface',
      });
      continue;
    }

    // Exempt tablist / radiogroup controls.
    if (left.inTabOrRadioGroup || right.inTabOrRadioGroup) {
      verdicts.push({
        subject: rightRef,
        rule: 'element-crowded',
        state: 'passed',
        reason: 'semantic-tab-or-radio-group',
      });
      continue;
    }

    // Exempt compact numeric pagination runs (>= 4 narrow items).
    if (
      left.isPaginationItem &&
      right.isPaginationItem &&
      (paginationRunByParent.get(left.parentSelector) ?? 0) >= 4
    ) {
      verdicts.push({
        subject: rightRef,
        rule: 'element-crowded',
        state: 'passed',
        reason: 'compact-pagination-run',
      });
      continue;
    }

    // Exempt split buttons (same parent, height diff <= 1px, right is narrow icon toggle).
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

    // Exempt IBM Carbon 50/50 full-bleed modal footer slabs.
    if (isCarbonFullBleedSlab(left, right)) {
      verdicts.push({
        subject: rightRef,
        rule: 'element-crowded',
        state: 'passed',
        reason: 'full-bleed-slab-join',
      });
      continue;
    }

    // Strictly distinguish intentional ButtonGroup / Space.Compact (flattened facing corners).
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
      // All-square buttons with gap >= 2px are not double-V crowded; keep legacy < 2px rule elsewhere.
      continue;
    }

    // Double-V notch check: facing corners of BOTH buttons have radius >= 2px.
    if (!hasDoubleVNotch(left.radii, right.radii)) {
      verdicts.push({
        subject: rightRef,
        rule: 'element-crowded',
        state: 'passed',
        reason: 'no-double-v-notch',
      });
      continue;
    }

    const visL = left.visualRect ?? left.rect;
    const visR = right.visualRect ?? right.rect;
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

  return { candidates, verdicts, skips: [] };
}
