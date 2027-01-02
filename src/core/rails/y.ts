import { isToggleOrRangeWidget } from '../control-visual-metrics.js';
import { round2 } from '../geometry.js';
import { pickLang } from '../i18n.js';
import type { VisualAtom } from '../types/atom.js';
import type { AlignmentStatus, EdgeEvaluation, PixelRail } from '../types/l0/rail.js';
import {
  MAX_ACTIVE_WINDOW_COMPARE,
  MAX_FINDINGS,
  type NormalizedRailOptions,
  type RailFindingLedger,
} from './canonical.js';
import {
  areAncestorRelated,
  hasAnyCompatiblePeer,
  isDistinctHeaderNavTier,
  isIndependentMultiColumnPair,
  verticalOverlap,
  type MemberScanStats,
} from './eligibility.js';
import {
  MAX_ROW_CONFLICTS_PER_SHARD,
  resolveRowConflicts,
  type HeightConflict,
  type YRowConflict,
} from './row-conflicts.js';

export interface YOffRailRecord {
  readonly anchor: VisualAtom;
  readonly rail: PixelRail;
  readonly deltaPx: number;
}

export interface EvaluateYShardsInput {
  readonly atoms: readonly VisualAtom[];
  readonly opts: NormalizedRailOptions;
  readonly railByAtomEdge: {
    readonly top: Map<string, PixelRail>;
    readonly bottom: Map<string, PixelRail>;
    readonly midY: Map<string, PixelRail>;
  };
  readonly atomById: Map<string, VisualAtom>;
  readonly ancestorSets: Map<string, Set<string>>;
  readonly activeWindowStats: { limit: number; examined: number; truncatedQueries: number };
  readonly rowConflictStats: { limit: number; examined: number; truncatedQueries: number };
  readonly ledger: RailFindingLedger;
}

export interface YShardEvalResult {
  readonly bottomOffRailByAtom: Map<string, YOffRailRecord>;
  readonly midYOffRailByAtom: Map<string, YOffRailRecord>;
}

/**
 * Sharded Region+Kind Sweep-Line (prevents O(N^2) blowup on dense overlapping nodes).
 * Tracks `bottom` and `midY` off-rail findings SEPARATELY per edge.
 */
export function evaluateYShards(input: EvaluateYShardsInput): YShardEvalResult {
  const {
    atoms,
    opts,
    railByAtomEdge,
    atomById,
    ancestorSets,
    activeWindowStats,
    rowConflictStats,
    ledger,
  } = input;

  const shards = new Map<string, VisualAtom[]>();
  for (const atom of atoms) {
    if (atom.kind !== 'control' && atom.kind !== 'card') continue;
    if (atom.subKind === 'label') continue;
    const shardKey = `${atom.regionId}|${atom.kind}|${atom.inCardHeader ? 'h' : 'b'}|${atom.fixedOverlayGroupId ?? ''}`;
    const list = shards.get(shardKey) ?? [];
    list.push(atom);
    shards.set(shardKey, list);
  }

  const bottomOffRailByAtom = new Map<string, YOffRailRecord>();
  const midYOffRailByAtom = new Map<string, YOffRailRecord>();

  for (const [, shardAtoms] of shards) {
    if (shardAtoms.length < 2) continue;
    const sorted = [...shardAtoms].sort(
      (a, b) => a.rect.top - b.rect.top || a.rect.left - b.rect.left,
    );
    const activeWindow: VisualAtom[] = [];
    const yRowConflicts: YRowConflict[] = [];
    const heightConflicts: HeightConflict[] = [];

    const flushShardConflicts = () => {
      if (yRowConflicts.length > 0) {
        resolveRowConflicts(
          yRowConflicts,
          railByAtomEdge.bottom,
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

            ledger.addFinding(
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
        yRowConflicts.length = 0;
      }

      if (heightConflicts.length > 0) {
        resolveRowConflicts(
          heightConflicts,
          railByAtomEdge.bottom,
          (a, b) => Math.abs(a.rect.height - b.rect.height) < opts.heightNearMissMinPx,
          false,
          (subject, anchor, c) => {
            ledger.addFinding(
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
        heightConflicts.length = 0;
      }
    };

    for (const cur of sorted) {
      for (let i = activeWindow.length - 1; i >= 0; i--) {
        if (activeWindow[i].rect.bottom < cur.rect.top) {
          activeWindow.splice(i, 1);
        }
      }
      // Once the active sweep band drains completely, all earlier conflict components are
      // mathematically closed and independent of subsequent rows; resolve them now so
      // separate visual rows do not starve each other's per-band conflict budget.
      if (activeWindow.length === 0 && (yRowConflicts.length > 0 || heightConflicts.length > 0)) {
        flushShardConflicts();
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
          if (isIndependentMultiColumnPair(leftAtom, rightAtom, gapX, atomById)) continue;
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
              rowConflictStats.examined++;
            } else {
              rowConflictStats.truncatedQueries++;
            }
          }

          if (
            heightDiff >= opts.heightNearMissMinPx &&
            heightDiff <= opts.heightNearMissMaxPx &&
            !isNavLinkCrossForm &&
            (leftAtom.subKind === 'segmented') === (rightAtom.subKind === 'segmented') &&
            (leftAtom.controlTag === 'pill') === (rightAtom.controlTag === 'pill') &&
            isToggleOrRangeWidget(leftAtom) === isToggleOrRangeWidget(rightAtom) &&
            !(
              (leftAtom.subKind === 'button' || rightAtom.subKind === 'button') &&
              (leftAtom.hasDistinctSurface === false) !== (rightAtom.hasDistinctSurface === false)
            ) &&
            !(
              leftAtom.subKind === 'button' &&
              rightAtom.subKind === 'button' &&
              leftAtom.controlGroupId &&
              rightAtom.controlGroupId &&
              leftAtom.controlGroupId !== rightAtom.controlGroupId &&
              (leftAtom.wrapAxis || rightAtom.wrapAxis)
            )
          ) {
            const widthRatio =
              Math.max(leftAtom.rect.width, rightAtom.rect.width) /
              Math.max(1, Math.min(leftAtom.rect.width, rightAtom.rect.width));
            const isCircularVsNonCircularCentered =
              Boolean(leftAtom.isCircularControl) !== Boolean(rightAtom.isCircularControl) &&
              midDiff <= opts.alignTolerancePx;
            const leftIsIcon = leftAtom.controlTag === 'icon-button';
            const rightIsIcon = rightAtom.controlTag === 'icon-button';
            const oneIsIcon = leftIsIcon !== rightIsIcon;
            const isIconVsWide =
              oneIsIcon &&
              (widthRatio >= 2.0 ||
                (gapX > opts.maxHeightCompareGapPx && midDiff <= opts.alignTolerancePx));
            const iconAtom = leftIsIcon ? leftAtom : rightAtom;
            const isEmbeddedCompactIconVsExternalControl =
              oneIsIcon &&
              midDiff <= opts.alignTolerancePx &&
              widthRatio >= 1.5 &&
              leftAtom.directParentId !== undefined &&
              rightAtom.directParentId !== undefined &&
              leftAtom.directParentId !== rightAtom.directParentId &&
              iconAtom.rect.width <= 40 &&
              iconAtom.rect.height <= 40;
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
              !isCircularVsNonCircularCentered &&
              !isIconVsWide &&
              !isEmbeddedCompactIconVsExternalControl &&
              !isWebPillVsWideButton &&
              !isBorderlessHeaderChromeControls &&
              withinHeightCompareGap
            ) {
              if (heightConflicts.length < MAX_ROW_CONFLICTS_PER_SHARD) {
                heightConflicts.push({ left: leftAtom, right: rightAtom, heightDiff, gapX });
                rowConflictStats.examined++;
              } else {
                rowConflictStats.truncatedQueries++;
              }
            }
          }
        } else if (cur.kind === 'card') {
          const topDiff = Math.abs(leftAtom.rect.top - rightAtom.rect.top);
          const bottomDiff = Math.abs(leftAtom.rect.bottom - rightAtom.rect.bottom);
          const topDrift = topDiff >= opts.nearMissMinPx && topDiff <= 16;
          const bottomDrift = bottomDiff >= opts.nearMissMinPx && bottomDiff <= opts.yCaptureRadiusPx;
          if (ledger.findings.length >= MAX_FINDINGS) {
            if (topDrift || bottomDrift) {
              ledger.findingsTruncated = true;
              ledger.findingAttempts += Number(topDrift) + Number(bottomDrift);
            }
            continue;
          }
          if (topDrift) {
            const anchorRail = railByAtomEdge.top.get(leftAtom.id)!;
            ledger.addFinding(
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
            ledger.addFinding(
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

    // Resolve any remaining shard-level row conflicts with per-outlier deduplication
    flushShardConflicts();
  }

  return { bottomOffRailByAtom, midYOffRailByAtom };
}

/**
 * Unified peer-based Y-edge decision builder (same eligibility rules as X-axis, independent per edge).
 */
export function buildYDecision(
  atom: VisualAtom,
  edge: 'top' | 'bottom' | 'midY',
  railByAtomEdge: {
    readonly top: Map<string, PixelRail>;
    readonly bottom: Map<string, PixelRail>;
    readonly midY: Map<string, PixelRail>;
  },
  bottomOffRailByAtom: Map<string, YOffRailRecord>,
  midYOffRailByAtom: Map<string, YOffRailRecord>,
  atomById: Map<string, VisualAtom>,
  ancestorSets: Map<string, Set<string>>,
  railMembers: MemberScanStats,
): EdgeEvaluation {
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
  const status: AlignmentStatus = hasAnyCompatiblePeer(
    atom,
    rail,
    atomById,
    ancestorSets,
    railMembers,
    false,
  )
    ? 'aligned'
    : 'new_rail';
  return {
    edge,
    coord: round2(coord),
    status,
    railId: rail.id,
    deltaPx: round2(coord - rail.coord),
  };
}
