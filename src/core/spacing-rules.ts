import { validateViewportDimensions } from './rails.js';
import type {
  BoxRect,
  CoordUnit,
  FindingAxis,
  FindingRule,
  LayoutFinding,
  PlatformKind,
  SafeAreaInsets,
  SpacingAnnotation,
  VisualAtom,
} from './types.js';

export interface SpacingRuleOptions {
  /** Target platform. Mobile-only rules (`safe-area-violation`, `touch-target-too-small`) activate only on `'ios'` / `'android'`. Default: `'web'` */
  readonly platform?: PlatformKind;
  /** Logical coordinate unit used in messages & annotations. Default: `'px'` */
  readonly unit?: CoordUnit;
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
  /** Mobile safe-area inset overrides (top/bottom in 0..200). */
  readonly safeAreaInsets?: SafeAreaInsets;
}

export interface SpacingAnalysisResult {
  readonly findings: readonly LayoutFinding[];
  readonly analysisTimeMs: number;
}

const HARD_MAX_ATOMS = 5000;
const MAX_ACTIVE_WINDOW = 64;
const MAX_SPACING_FINDINGS = 200;
const MAX_GRID_CHECK_ITEMS = 250;

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function makeBoxRect(left: number, top: number, right: number, bottom: number): BoxRect {
  const l = round2(left);
  const t = round2(top);
  const r = round2(Math.max(left, right));
  const b = round2(Math.max(top, bottom));
  const w = round2(r - l);
  const h = round2(b - t);
  return {
    left: l,
    top: t,
    right: r,
    bottom: b,
    width: w,
    height: h,
    midX: round2(l + w / 2),
    midY: round2(t + h / 2),
  };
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

function median(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function verticalOverlap(a: VisualAtom, b: VisualAtom): number {
  return Math.min(a.rect.bottom, b.rect.bottom) - Math.max(a.rect.top, b.rect.top);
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

function isCrowdedCandidatePair(a: VisualAtom, b: VisualAtom): boolean {
  if (a.subKind === 'segmented' || b.subKind === 'segmented') return false;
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
): SpacingAnalysisResult {
  validateViewportDimensions(viewport);

  const startTime = performance.now();
  const platform: PlatformKind = userOptions.platform ?? 'web';
  const unit: CoordUnit =
    userOptions.unit ?? (platform === 'ios' ? 'pt' : platform === 'android' ? 'dp' : 'px');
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
  const customSafeTop = validateOptionalRange(
    'safeAreaInsets.top',
    userOptions.safeAreaInsets?.top,
    0,
    200,
  );
  const customSafeBottom = validateOptionalRange(
    'safeAreaInsets.bottom',
    userOptions.safeAreaInsets?.bottom,
    0,
    200,
  );

  const atoms = rawAtoms.length > maxAtoms ? rawAtoms.slice(0, maxAtoms) : rawAtoms;
  const atomById = new Map<string, VisualAtom>();
  const ancestorSets = new Map<string, Set<string>>();
  for (const atom of atoms) {
    atomById.set(atom.id, atom);
    ancestorSets.set(atom.id, new Set(atom.ancestorAtomIds));
  }

  const findings: LayoutFinding[] = [];
  const seenKeys = new Set<string>();
  const recordedGridItems: RecordedGridMeasurement[] = [];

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
    if (findings.length >= MAX_SPACING_FINDINGS) return;
    const pairKey =
      subject.id < anchor.id ? `${subject.id}|${anchor.id}` : `${anchor.id}|${subject.id}`;
    const key = `${rule}:${pairKey}${dedupeSuffix ? `:${dedupeSuffix}` : ''}`;
    if (seenKeys.has(key)) return;
    seenKeys.add(key);
    findings.push({
      id: `SP-${findings.length + 1}`,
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
    const shardKey = `${atom.regionId}|${atom.kind}|${atom.inCardHeader ? 'h' : 'b'}`;
    const list = siblingShards.get(shardKey) ?? [];
    list.push(atom);
    siblingShards.set(shardKey, list);
  }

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
    for (let i = 1; i < limit; i++) {
      const cur = sorted[i];
      if (areAncestorRelated(prev, cur, ancestorSets)) continue;
      const rawGap =
        orientation === 'horizontal'
          ? cur.rect.left - prev.rect.right
          : cur.rect.top - prev.rect.bottom;

      if (rawGap < -0.5) {
        // Overlapping items: skip cur from gap chain (handled by Rule 7)
        continue;
      }

      const gap = round2(Math.max(0, rawGap));
      if (gap >= 0 && gap <= maxGroupGap) {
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
        currentRun.push({ prev, next: cur, gap, highlightRect });
      } else {
        if (currentRun.length >= 1) runs.push(currentRun);
        currentRun = [];
      }
      prev = cur;
    }
    if (currentRun.length >= 1) runs.push(currentRun);

    for (const run of runs) {
      // Record gaps for Rule 11 (`spacing-off-grid`) even for 2-element pairs (run.length >= 1)
      if (gridStepPx !== undefined && recordedGridItems.length < MAX_GRID_CHECK_ITEMS) {
        for (const seg of run) {
          if (recordedGridItems.length >= MAX_GRID_CHECK_ITEMS) break;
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
            `${dirLabel}兄弟元素间距不均匀：${outlier.prev.label} 与 ${outlier.next.label} 间距 ${outlier.gap}${unit}，偏离同组中位间距 ${med}${unit}（相邻间距序列: ${gapVals.join('/')}${unit}）`,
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
              `${dirLabel}兄弟元素间距不均匀：${seg.prev.label} 与 ${seg.next.label} 间距 ${seg.gap}${unit}，偏离同组中位间距 ${med}${unit}（${delta > 0 ? `+${delta}` : delta}${unit}）`,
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

      if (maxOver > 1.5) {
        if (!overflowReported) {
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
            `子元素越界溢出容器：${child.label} 超出父容器 ${parent.label} ${dirText} ${maxOver}${unit}`,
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
  }
  const cardPaddings: CardPaddingStat[] = [];

  for (const card of cardAtoms) {
    const children = cardChildren.get(card.id);
    if (!children || children.length === 0) continue;

    let minLeft = Number.POSITIVE_INFINITY;
    let maxRight = Number.NEGATIVE_INFINITY;
    let minTop = Number.POSITIVE_INFINITY;
    let maxBottom = Number.NEGATIVE_INFINITY;

    for (const ch of children) {
      if (ch.rect.left < minLeft) minLeft = ch.rect.left;
      if (ch.rect.right > maxRight) maxRight = ch.rect.right;
      if (ch.rect.top < minTop) minTop = ch.rect.top;
      if (ch.rect.bottom > maxBottom) maxBottom = ch.rect.bottom;
    }

    const padLeft = round2(Math.max(0, minLeft - card.rect.left));
    const padRight = round2(Math.max(0, card.rect.right - maxRight));
    const padTop = round2(Math.max(0, minTop - card.rect.top));
    const padBottom = round2(Math.max(0, card.rect.bottom - maxBottom));

    const leftBand = makeBoxRect(card.rect.left, card.rect.top, minLeft, card.rect.bottom);
    const rightBand = makeBoxRect(maxRight, card.rect.top, card.rect.right, card.rect.bottom);
    const topBand = makeBoxRect(card.rect.left, card.rect.top, card.rect.right, minTop);
    const bottomBand = makeBoxRect(card.rect.left, maxBottom, card.rect.right, card.rect.bottom);

    const stat: CardPaddingStat = {
      card,
      depth: cardDepthById.get(card.id) ?? 0,
      padLeft,
      padRight,
      padTop,
      padBottom,
      leftBand,
      rightBand,
      topBand,
      bottomBand,
    };
    cardPaddings.push(stat);

    // Record card paddings in [4, 48] for Rule 11 (`spacing-off-grid`)
    if (gridStepPx !== undefined && recordedGridItems.length < MAX_GRID_CHECK_ITEMS) {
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
        if (s.val >= 4 && s.val <= 48 && recordedGridItems.length < MAX_GRID_CHECK_ITEMS) {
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
    // Strict guard: BOTH padLeft and padRight in [4, 48] to avoid flagging left-aligned short content + wide empty right space
    if (padLeft >= 4 && padRight >= 4 && padLeft <= 48 && padRight <= 48) {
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
          `卡片左右内边距不对称：${card.label} 左内边距 ${padLeft}${unit} vs 右内边距 ${padRight}${unit}（差 ${absDiff}${unit}）`,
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
  }

  // Rule 2b: Cross-card padding inconsistency (`padLeft` & `padTop` across >= 2 peer cards at the same nesting depth)
  const checkCrossCardPad = (side: 'left' | 'top') => {
    const byDepth = new Map<number, CardPaddingStat[]>();
    for (const s of cardPaddings) {
      const v = side === 'left' ? s.padLeft : s.padTop;
      if (v < 4 || v > 48) continue;
      const list = byDepth.get(s.depth) ?? [];
      list.push(s);
      byDepth.set(s.depth, list);
    }

    const sideLabel = side === 'left' ? '左内边距' : '上内边距';

    for (const [, eligible] of byDepth) {
      if (eligible.length < 2) continue;

      const vals = eligible.map((s) => (side === 'left' ? s.padLeft : s.padTop));
      const med = round2(median(vals));

      if (eligible.length === 2) {
        const [a, b] = eligible;
        if (areAncestorRelated(a.card, b.card, ancestorSets)) continue;
        const va = side === 'left' ? a.padLeft : a.padTop;
        const vb = side === 'left' ? b.padLeft : b.padTop;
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
            `跨卡片${sideLabel}不统一：${b.card.label} (${vb}${unit}) 与 ${a.card.label} (${va}${unit}) 不一致（中位数 ${med}${unit}）`,
            {
              kind: 'padding',
              direction: side,
              measuredPx: vb,
              expectedPx: va,
              highlightRect: side === 'left' ? b.leftBand : b.topBand,
              secondaryRect: side === 'left' ? a.leftBand : a.topBand,
              unit,
            },
            side,
          );
        }
        continue;
      }

      // Pick closest-to-median card as reference anchor
      const anchorStat = [...eligible].sort((a, b) => {
        const da = Math.abs((side === 'left' ? a.padLeft : a.padTop) - med);
        const db = Math.abs((side === 'left' ? b.padLeft : b.padTop) - med);
        return da - db;
      })[0];

      for (const cur of eligible) {
        if (cur.card.id === anchorStat.card.id) continue;
        if (areAncestorRelated(cur.card, anchorStat.card, ancestorSets)) continue;
        const val = side === 'left' ? cur.padLeft : cur.padTop;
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
            `跨卡片${sideLabel}不统一：${cur.card.label} (${val}${unit}) 偏离页面卡片中位${sideLabel} ${med}${unit}（${delta > 0 ? `+${delta}` : delta}${unit}）`,
            {
              kind: 'padding',
              direction: side,
              measuredPx: val,
              expectedPx: med,
              highlightRect: side === 'left' ? cur.leftBand : cur.topBand,
              secondaryRect: side === 'left' ? anchorStat.leftBand : anchorStat.topBand,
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

  // =========================================================================
  // Rule 3: `viewport-margin-asymmetry` (Page left vs right safe margins)
  // =========================================================================
  const inViewportX = atoms.filter(
    (a) => a.rect.left >= 0 && a.rect.right <= viewport.width + 0.5 && a.rect.width >= 20,
  );
  if (inViewportX.length > 0) {
    const wideContainers = inViewportX.filter(
      (a) => (a.kind === 'card' || a.kind === 'table') && a.rect.width >= viewport.width * 0.5,
    );
    const pool = wideContainers.length > 0 ? wideContainers : inViewportX;
    let leftMost = pool[0];
    let rightMost = pool[0];
    for (const a of pool) {
      if (a.rect.left < leftMost.rect.left) leftMost = a;
      if (a.rect.right > rightMost.rect.right) rightMost = a;
    }
    const contentSpan = rightMost.rect.right - leftMost.rect.left;
    const leftMargin = round2(Math.max(0, leftMost.rect.left));
    const rightMargin = round2(Math.max(0, viewport.width - rightMost.rect.right));
    const marginDiff = round2(leftMargin - rightMargin);
    const absMarginDiff = Math.abs(marginDiff);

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
        `页面左右安全边距不对称：左边距 ${leftMargin}${unit} vs 右边距 ${rightMargin}${unit}（差 ${absMarginDiff}${unit}）`,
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
    }
  }

  // =========================================================================
  // Rule 7: `element-overlap` & `element-crowded` (2D X-bucketed bounded
  // sweep-line with earliest-ending eviction: catches cross-region collisions
  // & tall long-span elements while preserving strict O(N log N) budget)
  // =========================================================================
  const collisionCandidates: VisualAtom[] = [];
  for (const atom of atoms) {
    if (atom.kind === 'control' || atom.kind === 'heading') {
      collisionCandidates.push(atom);
    }
  }

  if (collisionCandidates.length >= 2) {
    const BUCKET_W = 160;
    const MAX_BUCKETS_PER_ATOM = 48;
    const MAX_BUCKET_ACTIVE = 64;
    const MAX_COMPARISONS_PER_ATOM = 96;

    const sorted = [...collisionCandidates].sort(
      (a, b) => a.rect.top - b.rect.top || a.rect.left - b.rect.left,
    );
    const xBuckets = new Map<number, VisualAtom[]>();

    for (const cur of sorted) {
      const bStart = Math.floor((cur.rect.left - 2) / BUCKET_W);
      const bEnd = Math.min(
        Math.floor((cur.rect.right + 2) / BUCKET_W),
        bStart + MAX_BUCKETS_PER_ATOM - 1,
      );
      const seenPeers = bEnd > bStart ? new Set<string>() : null;
      let comparisons = 0;

      for (let b = bStart; b <= bEnd; b++) {
        const bucket = xBuckets.get(b);
        if (!bucket || bucket.length === 0) continue;

        // Compact expired entries (`bottom < cur.top`) in-place
        let writeIdx = 0;
        for (let i = 0; i < bucket.length; i++) {
          const item = bucket[i];
          if (item.rect.bottom >= cur.rect.top) {
            bucket[writeIdx++] = item;
          }
        }
        bucket.length = writeIdx;

        for (let i = 0; i < writeIdx; i++) {
          if (comparisons >= MAX_COMPARISONS_PER_ATOM) break;
          const peer = bucket[i];
          if (seenPeers) {
            if (seenPeers.has(peer.id)) continue;
            seenPeers.add(peer.id);
          }
          comparisons++;

          if (areAncestorRelated(cur, peer, ancestorSets)) continue;
          if (cur.subKind === 'segmented' || peer.subKind === 'segmented') continue;

          const ox = horizontalOverlap(cur, peer);
          const oy = verticalOverlap(cur, peer);

          if (ox >= 2 && oy >= 2 && ox * oy >= 8) {
            const interLeft = Math.max(cur.rect.left, peer.rect.left);
            const interTop = Math.max(cur.rect.top, peer.rect.top);
            const interRight = Math.min(cur.rect.right, peer.rect.right);
            const interBottom = Math.min(cur.rect.bottom, peer.rect.bottom);
            const overlapRect = makeBoxRect(interLeft, interTop, interRight, interBottom);
            const minOverlapDim = round2(Math.min(ox, oy));
            pushFinding(
              'element-overlap',
              'spacing',
              'error',
              cur,
              peer,
              minOverlapDim,
              `元素发生重叠碰撞：${cur.label} 与 ${peer.label} 重叠 ${round2(ox)}×${round2(oy)}${unit}（面积 ${round2(ox * oy)}${unit}²）`,
              {
                kind: 'overlap',
                measuredPx: round2(ox * oy),
                expectedPx: 0,
                highlightRect: overlapRect,
                unit,
              },
            );
            continue;
          }

          // Crowded check: non-overlapping, same visual row, 0 <= gapX < 2
          if (ox <= 0 && isCrowdedCandidatePair(cur, peer)) {
            const minH = Math.min(cur.rect.height, peer.rect.height);
            if (minH > 0 && oy >= minH * 0.5) {
              const [leftAtom, rightAtom] =
                cur.rect.left <= peer.rect.left ? [cur, peer] : [peer, cur];
              const gapX = round2(rightAtom.rect.left - leftAtom.rect.right);
              if (gapX >= 0 && gapX < 2) {
                const bandTop = Math.min(leftAtom.rect.top, rightAtom.rect.top);
                const bandBottom = Math.max(leftAtom.rect.bottom, rightAtom.rect.bottom);
                pushFinding(
                  'element-crowded',
                  'spacing',
                  'warn',
                  rightAtom,
                  leftAtom,
                  gapX,
                  `同行元素异常紧贴：${leftAtom.label} 与 ${rightAtom.label} 水平间距仅 ${gapX}${unit}（建议 >= 4${unit}）`,
                  {
                    kind: 'gap',
                    direction: 'horizontal',
                    measuredPx: gapX,
                    expectedPx: 4,
                    highlightRect: makeBoxRect(
                      leftAtom.rect.right,
                      bandTop,
                      Math.max(leftAtom.rect.right + 2, rightAtom.rect.left),
                      bandBottom,
                    ),
                    unit,
                  },
                  'crowded',
                );
              }
            }
          }
        }
        if (comparisons >= MAX_COMPARISONS_PER_ATOM) break;
      }

      // Insert `cur` into covered X buckets; when full, evict the earliest-ending (`min bottom`) item
      // so tall long-span elements are never pushed out by unrelated shorter active peers.
      for (let b = bStart; b <= bEnd; b++) {
        let bucket = xBuckets.get(b);
        if (!bucket) {
          bucket = [cur];
          xBuckets.set(b, bucket);
        } else if (bucket.length < MAX_BUCKET_ACTIVE) {
          bucket.push(cur);
        } else {
          let minIdx = 0;
          let minBottom = bucket[0].rect.bottom;
          for (let i = 1; i < bucket.length; i++) {
            if (bucket[i].rect.bottom < minBottom) {
              minBottom = bucket[i].rect.bottom;
              minIdx = i;
            }
          }
          bucket[minIdx] = cur;
        }
      }
    }
  }

  // =========================================================================
  // Rules 9 & 10: Mobile-only (`safe-area-violation` & `touch-target-too-small`)
  // =========================================================================
  if (platform === 'ios' || platform === 'android') {
    const defaultTopInset =
      platform === 'ios' ? (viewport.height >= 780 ? 47 : 20) : 24;
    const defaultBottomInset =
      platform === 'ios' ? (viewport.height >= 780 ? 34 : 0) : 16;
    const topInset = customSafeTop ?? defaultTopInset;
    const bottomInset = customSafeBottom ?? defaultBottomInset;
    const minTouchTarget = customMinTouchTarget ?? (platform === 'ios' ? 44 : 48);
    const specName = platform === 'ios' ? 'iOS HIG' : 'Android Material';

    for (const atom of atoms) {
      if (atom.kind !== 'control') continue;
      if (isNavContainerTag(atom.tag)) continue;

      const inNavSubtree = isInsideNavContainer(atom, atomById);

      // Rule 9: Safe-area intrusion (skip navigation/tab bar shells and their descendant controls)
      if (!inNavSubtree) {
        if (topInset > 0 && atom.rect.top < topInset - 1) {
          const intrusion = round2(topInset - atom.rect.top);
          pushFinding(
            'safe-area-violation',
            'spacing',
            'error',
            atom,
            atom,
            round2(-intrusion),
            `交互控件侵入顶部安全区：${atom.label} 顶边 ${atom.rect.top}${unit} < 顶部安全区 ${topInset}${unit}（侵入 ${intrusion}${unit}）`,
            {
              kind: 'safe-area',
              direction: 'top',
              measuredPx: atom.rect.top,
              expectedPx: topInset,
              safeAreaLineY: topInset,
              highlightRect: makeBoxRect(0, 0, viewport.width, topInset),
              unit,
            },
            'top',
          );
        }
        if (bottomInset > 0 && atom.rect.bottom > viewport.height - bottomInset + 1) {
          const safeBottomY = round2(viewport.height - bottomInset);
          const intrusion = round2(atom.rect.bottom - safeBottomY);
          pushFinding(
            'safe-area-violation',
            'spacing',
            'error',
            atom,
            atom,
            intrusion,
            `交互控件侵入底部安全区：${atom.label} 底边 ${atom.rect.bottom}${unit} > 安全底线 ${safeBottomY}${unit}（底部安全区 ${bottomInset}${unit}，侵入 ${intrusion}${unit}）`,
            {
              kind: 'safe-area',
              direction: 'bottom',
              measuredPx: round2(viewport.height - atom.rect.bottom),
              expectedPx: bottomInset,
              safeAreaLineY: safeBottomY,
              highlightRect: makeBoxRect(0, safeBottomY, viewport.width, viewport.height),
              unit,
            },
            'bottom',
          );
        }
      }

      // Rule 10: Minimum touch target size (raw hit rect `atom.rect`, NOT refined visual pill box!)
      if (atom.rect.width < minTouchTarget - 0.5 || atom.rect.height < minTouchTarget - 0.5) {
        const shortfall = round2(
          Math.max(0, minTouchTarget - atom.rect.width, minTouchTarget - atom.rect.height),
        );
        pushFinding(
          'touch-target-too-small',
          'size',
          'warn',
          atom,
          atom,
          round2(-shortfall),
          `移动端触控热区偏小：${atom.label} 尺寸 ${atom.rect.width}×${atom.rect.height}${unit}，低于 ${specName} 最小触控标准 ${minTouchTarget}×${minTouchTarget}${unit}`,
          {
            kind: 'touch-target',
            measuredPx: round2(Math.min(atom.rect.width, atom.rect.height)),
            expectedPx: minTouchTarget,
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
          `间距偏离 ${gridStepPx}${unit} 网格节奏：${item.desc} 实测 ${item.value}${unit}，最近合法网格值 ${nearest}${unit}（偏离 ${delta > 0 ? `+${delta}` : delta}${unit}）`,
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

  return {
    findings,
    analysisTimeMs: round2(performance.now() - startTime),
  };
}
