import { round2 } from '../geometry.js';
import { pickLang } from '../i18n.js';
import { detectRegularGrids } from '../regular-grid.js';
import type { VisualAtom } from '../types/atom.js';
import type { FindingRule } from '../types/l0/finding.js';
import type { EdgeEvaluation, PixelRail } from '../types/l0/rail.js';
import {
  MAX_X_CANDIDATE_RAILS_CHECKED,
  type NormalizedRailOptions,
  type RailFindingLedger,
} from './canonical.js';
import { lowerBoundRail, upperBoundRail } from './cluster.js';
import {
  areAncestorRelated,
  countCompatibleMembers,
  hasAnyCompatiblePeer,
  horizontalOverlap,
  isPeerCompatible,
  recordFullScan,
  verticalGap,
  verticalOverlap,
  type MemberScanStats,
} from './eligibility.js';

interface FlowRunInfo {
  readonly runIndex: number;
  readonly runLength: number;
  readonly prevAtom?: VisualAtom;
  readonly hasVariableWidths: boolean;
  readonly isEvenGap: boolean;
}

interface RegionFlowRowBand {
  readonly top: number;
  readonly bottom: number;
}

interface FlowAnalysisResult {
  readonly flowRunByAtomId: Map<string, FlowRunInfo>;
  readonly rowsByRegion: Map<string, readonly RegionFlowRowBand[]>;
  readonly rowBandIndexByAtomId: Map<string, number>;
}

/**
 * Precomputes horizontal sequential flow runs of variable-width buttons/pills/fields per region
 * (non-table-cell, tightly chained on the same visual row with gap in [0, 28px]) plus O(1)
 * per-atom row-band indices for detecting multi-row flex-wrap separation.
 */
function computeFlowRunsByAtomId(
  atoms: readonly VisualAtom[],
  ancestorSets: Map<string, Set<string>>,
): FlowAnalysisResult {
  const flowRunByAtomId = new Map<string, FlowRunInfo>();
  const rowsByRegion = new Map<string, RegionFlowRowBand[]>();
  const rowBandIndexByAtomId = new Map<string, number>();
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
  for (const [regionId, regionControls] of flowByRegion) {
    if (regionControls.length < 2) continue;
    const byTop = [...regionControls].sort(
      (a, b) => a.rect.top - b.rect.top || a.rect.left - b.rect.left,
    );
    const rows: VisualAtom[][] = [];
    // Active open rows whose `ref.rect.bottom > atom.rect.top`, bounded to <= 64 entries so
    // dense subpixel vertical stacks stay O(N) instead of O(N²).
    const activeRows: VisualAtom[][] = [];
    for (const atom of byTop) {
      let writeIdx = 0;
      for (let i = 0; i < activeRows.length; i++) {
        if (activeRows[i][0].rect.bottom > atom.rect.top) {
          activeRows[writeIdx++] = activeRows[i];
        }
      }
      activeRows.length = writeIdx;

      let placed = false;
      const scanStart = Math.max(0, activeRows.length - 64);
      for (let ri = activeRows.length - 1; ri >= scanStart; ri--) {
        const row = activeRows[ri];
        const ref = row[0];
        const minH = Math.min(ref.rect.height, atom.rect.height);
        if (minH > 0 && verticalOverlap(ref, atom) >= minH * 0.45) {
          row.push(atom);
          placed = true;
          break;
        }
      }
      if (!placed) {
        const nextRow = [atom];
        rows.push(nextRow);
        if (activeRows.length >= 64) activeRows.shift();
        activeRows.push(nextRow);
      }
    }

    // Compute region-wide width spread across multi-item horizontal rows (for 2-item rows whose
    // cross-row variation comes from row-to-row first-button width differences, e.g. Default vs Plain).
    let regionMinW = Number.POSITIVE_INFINITY;
    let regionMaxW = Number.NEGATIVE_INFINITY;
    let multiItemRowCount = 0;
    const indexedRows: Array<{ readonly row: VisualAtom[]; readonly top: number; readonly bottom: number }> = [];
    for (const row of rows) {
      let minTop = Number.POSITIVE_INFINITY;
      let maxBot = Number.NEGATIVE_INFINITY;
      for (const item of row) {
        if (item.rect.top < minTop) minTop = item.rect.top;
        if (item.rect.bottom > maxBot) maxBot = item.rect.bottom;
      }
      if (Number.isFinite(minTop) && Number.isFinite(maxBot)) {
        indexedRows.push({ row, top: minTop, bottom: maxBot });
      }
      if (row.length < 2) continue;
      multiItemRowCount++;
      for (const item of row) {
        if (item.rect.width < regionMinW) regionMinW = item.rect.width;
        if (item.rect.width > regionMaxW) regionMaxW = item.rect.width;
      }
    }
    indexedRows.sort((a, b) => a.top - b.top);
    const rowBands: RegionFlowRowBand[] = [];
    for (let rIdx = 0; rIdx < indexedRows.length; rIdx++) {
      const entry = indexedRows[rIdx];
      rowBands.push({ top: entry.top, bottom: entry.bottom });
      for (let ai = 0; ai < entry.row.length; ai++) {
        rowBandIndexByAtomId.set(entry.row[ai].id, rIdx);
      }
    }
    rowsByRegion.set(regionId, rowBands);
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
          sortedGaps.length > 0 ? sortedGaps[Math.floor(sortedGaps.length / 2)] : 0;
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
  return { flowRunByAtomId, rowsByRegion, rowBandIndexByAtomId };
}

export interface EvaluateXRailsInput {
  readonly atoms: readonly VisualAtom[];
  readonly viewport: { readonly width: number; readonly height: number };
  readonly opts: NormalizedRailOptions;
  readonly leftRails: readonly PixelRail[];
  readonly rightRails: readonly PixelRail[];
  readonly railByAtomEdge: {
    readonly left: Map<string, PixelRail>;
    readonly right: Map<string, PixelRail>;
  };
  readonly atomById: Map<string, VisualAtom>;
  readonly ancestorSets: Map<string, Set<string>>;
  readonly railMembers: MemberScanStats;
  readonly candidateRails: MemberScanStats;
  readonly ledger: RailFindingLedger;
}

export interface XEdgeDecisionMaps {
  readonly left: Map<string, EdgeEvaluation>;
  readonly right: Map<string, EdgeEvaluation>;
}

/**
 * X-Rail Three-State Evaluation (`aligned` | `off_rail` | `new_rail`):
 * binary search + bounded member scan + strict cross-region subKind & padding guard.
 */
export function evaluateAllXEdges(input: EvaluateXRailsInput): XEdgeDecisionMaps {
  const {
    atoms,
    viewport,
    opts,
    leftRails,
    rightRails,
    railByAtomEdge,
    atomById,
    ancestorSets,
    railMembers,
    candidateRails,
    ledger,
  } = input;

  const edgeDecisionMap: XEdgeDecisionMaps = {
    left: new Map<string, EdgeEvaluation>(),
    right: new Map<string, EdgeEvaluation>(),
  };

  const { flowRunByAtomId, rowsByRegion, rowBandIndexByAtomId } = computeFlowRunsByAtomId(
    atoms,
    ancestorSets,
  );
  const regularGrids = detectRegularGrids(atoms, ancestorSets);
  const hasGridMembership = regularGrids.membershipByAtomId.size > 0;

  const hasInterveningFlowRow = (regionId: string, a: VisualAtom, b: VisualAtom): boolean => {
    const bands = rowsByRegion.get(regionId);
    if (!bands || bands.length < 3) return false;
    const idxA = rowBandIndexByAtomId.get(a.id);
    const idxB = rowBandIndexByAtomId.get(b.id);
    if (idxA === undefined || idxB === undefined) return false;
    const lo = Math.min(idxA, idxB);
    const hi = Math.max(idxA, idxB);
    if (hi - lo < 2) return false;
    const upperBottom = Math.min(a.rect.bottom, b.rect.bottom);
    const lowerTop = Math.max(a.rect.top, b.rect.top);
    if (lowerTop - upperBottom < 12) return false;
    const midBand = bands[lo + 1];
    return midBand.top >= upperBottom - 4 && midBand.bottom <= lowerTop + 4;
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

    const atomFlow = flowRunByAtomId.get(atom.id);
    const minCoord = coord - opts.xCaptureRadiusPx;
    const maxCoord = coord + opts.xCaptureRadiusPx;
    let leftIdx = upperBoundRail(rails, coord - opts.nearMissMinPx) - 1;
    let rightIdx = lowerBoundRail(rails, coord + opts.nearMissMinPx);
    let bestAnchor: {
      rail: PixelRail;
      anchorAtom: VisualAtom;
      dist: number;
      signedDelta: number;
      compatibleWeight: number;
      distinctRegions: number;
      sameRegion: boolean;
    } | null = null;

    // Expand outward nearest-first from `coord` with a hard cap on candidate rails so
    // `alignTolerancePx = 0` with thousands of subpixel-unique rails stays O(N log N).
    let checkedCandidateRails = 0;
    while (true) {
      const leftValid = leftIdx >= 0 && rails[leftIdx].coord >= minCoord;
      const rightValid = rightIdx < rails.length && rails[rightIdx].coord <= maxCoord;
      if (!leftValid && !rightValid) break;

      let candidateRail: PixelRail;
      if (leftValid && rightValid) {
        const leftDist = coord - rails[leftIdx].coord;
        const rightDist = rails[rightIdx].coord - coord;
        if (leftDist <= rightDist) {
          candidateRail = rails[leftIdx--];
        } else {
          candidateRail = rails[rightIdx++];
        }
      } else if (leftValid) {
        candidateRail = rails[leftIdx--];
      } else {
        candidateRail = rails[rightIdx++];
      }

      if (candidateRail.id === ownRail.id) continue;

      const dist = Math.abs(coord - candidateRail.coord);
      if (dist < opts.nearMissMinPx || dist > opts.xCaptureRadiusPx) continue;

      if (checkedCandidateRails >= MAX_X_CANDIDATE_RAILS_CHECKED) {
        candidateRails.truncatedQueries++;
        break;
      }
      checkedCandidateRails++;
      candidateRails.examined++;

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

        // Cross-group mid-flow anchor guard: never use a floating non-leading item (`runIndex >= 1`)
        // from another form or independent horizontal control group as an X-rail anchor unless both
        // rows are isomorphic equal-length control sequences at the same slot.
        const otherFlow = flowRunByAtomId.get(other.id);
        if (otherFlow !== undefined && otherFlow.runIndex >= 1) {
          const differentFormOrGroup =
            (atom.formId ?? '') !== (other.formId ?? '') ||
            (atom.formId === undefined && atom.controlGroupId !== other.controlGroupId);
          const isIsomorphicFlowPair =
            atomFlow !== undefined &&
            atomFlow.runIndex === otherFlow.runIndex &&
            atomFlow.runLength === otherFlow.runLength &&
            atom.subKind === other.subKind;
          if (differentFormOrGroup && !isIsomorphicFlowPair) continue;
        }

        // Controls stacked vertically outside a regular 2D matrix/grid only align to the grid's
        // outer left/right silhouette edges, never to its internal column tracks.
        if (hasGridMembership) {
          const otherGridMem = regularGrids.membershipByAtomId.get(other.id);
          if (otherGridMem) {
            const atomGridMem = regularGrids.membershipByAtomId.get(atom.id);
            const grid = otherGridMem.grid;
            const atomOutsideGridVertically =
              atom.rect.bottom <= grid.bounds.top + 2 || atom.rect.top >= grid.bounds.bottom - 2;
            if (atomGridMem?.grid.id !== grid.id && atomOutsideGridVertically) {
              const isOuterGridEdge =
                edge === 'left'
                  ? Math.abs(other.rect.left - grid.bounds.left) <= opts.alignTolerancePx
                  : Math.abs(other.rect.right - grid.bounds.right) <= opts.alignTolerancePx;
              if (!isOuterGridEdge) continue;
            }
          }
        }

        // Cross-region uses tighter capture radius (default 8px) so standard 12px/16px nested box padding isn't misflagged
        if (!sameRegion && dist > opts.crossRegionXCaptureRadiusPx) continue;

        // Count compatible peers on candidateRail once per (candidateRail, sameRegion) instead of O(M^2) per member
        const candCompat = sameRegion
          ? (compatSame ??= countCompatibleMembers(
              atom,
              candidateRail,
              atomById,
              ancestorSets,
              railMembers,
              false,
              true,
            ))
          : (compatCross ??= countCompatibleMembers(
              atom,
              candidateRail,
              atomById,
              ancestorSets,
              railMembers,
              true,
              true,
            ));
        if (candCompat.count === 0) continue;

        // Cross-region requires a multi-region consensus anchor rail (>= 2 compatible members across >= 2 regions)
        // for controls/headings, preventing random 1-vs-1 global coordinate coincidences.
        if (
          !sameRegion &&
          atom.kind !== 'card' &&
          (candCompat.count < 2 || candCompat.distinctRegions < 2)
        ) {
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
        // Strictly inside horizontal flex-wrap:wrap/wrap-reverse containers, heterogeneous control
        // types (e.g. button vs select/field) separated across >= 2 wrapped rows do not share a
        // column X-rail (never exempts CSS Grid forms or non-wrapping layouts).
        if (
          sameRegion &&
          atom.kind === 'control' &&
          other.kind === 'control' &&
          atom.subKind !== other.subKind &&
          atom.wrapAxis === 'vertical' &&
          other.wrapAxis === 'vertical' &&
          hasInterveningFlowRow(atom.regionId, atom, other)
        ) {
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
      // W4-1: RTL mirror semantics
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
          return leftDelta > opts.alignTolerancePx;
        }
        const spanDelta = atom.precedingFlowTextSpanPx - bestAnchor.anchorAtom.precedingFlowTextSpanPx;
        if (Math.abs(spanDelta) <= opts.alignTolerancePx) return false;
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

      ledger.addFinding(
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

  for (const atom of atoms) {
    evaluateXEdge(atom, 'left', leftRails);
    evaluateXEdge(atom, 'right', rightRails);
  }

  return edgeDecisionMap;
}
