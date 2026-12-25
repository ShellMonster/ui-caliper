import { validateAtomBoundsEvidence } from '../evidence/bounds.js';
import { finalizeFindings } from '../finding-collector.js';
import { round2, validateViewportDimensions } from '../geometry.js';
import { retainCanonicalAtoms } from '../order.js';
import type { VisualAtom } from '../types/atom.js';
import type { EdgeType } from '../types/base.js';
import type { GridMetrics, TruncationDiagnostics } from '../types/l0/metrics.js';
import type { L0AnalyzerOptions } from '../types/l0/options.js';
import type { AtomDecision, EdgeBinding, EdgeEvaluation, RailGridResult } from '../types/l0/rail.js';
import {
  createRailFindingLedger,
  MAX_ACTIVE_WINDOW_COMPARE,
  MAX_FINDINGS,
  MAX_RAIL_MEMBERS_CHECKED,
  MAX_X_CANDIDATE_RAILS_CHECKED,
  normalizeRailOptions,
} from './canonical.js';
import { buildSparseRails, indexRails } from './cluster.js';
import { MAX_ROW_CONFLICTS_PER_SHARD } from './row-conflicts.js';
import { computeGridScore } from './score.js';
import { evaluateAllXEdges } from './x.js';
import { buildYDecision, evaluateYShards } from './y.js';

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
  userOptions: L0AnalyzerOptions = {},
  internalContext?: RailGridInternalContext,
): RailGridResult {
  validateViewportDimensions(viewport);
  const startTime = performance.now();
  const opts = normalizeRailOptions(userOptions);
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
  const candidateRails = { limit: MAX_X_CANDIDATE_RAILS_CHECKED, examined: 0, truncatedQueries: 0 };
  const activeWindowStats = { limit: MAX_ACTIVE_WINDOW_COMPARE, examined: 0, truncatedQueries: 0 };
  const rowConflictStats = { limit: MAX_ROW_CONFLICTS_PER_SHARD, examined: 0, truncatedQueries: 0 };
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

  const railByAtomEdge = {
    left: indexRails(leftRails),
    right: indexRails(rightRails),
    top: indexRails(topRails),
    bottom: indexRails(bottomRails),
    midY: indexRails(midYRails),
  };

  const ledger = createRailFindingLedger();

  // -------------------------------------------------------------------------
  // 2. X-Rail Three-State Evaluation
  // -------------------------------------------------------------------------
  const edgeDecisionMap = evaluateAllXEdges({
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
  });

  // -------------------------------------------------------------------------
  // 3. Sharded Region+Kind Sweep-Line for Y-Rails & Row Heights
  // -------------------------------------------------------------------------
  const { bottomOffRailByAtom, midYOffRailByAtom } = evaluateYShards({
    atoms,
    opts,
    railByAtomEdge,
    atomById,
    ancestorSets,
    activeWindowStats,
    rowConflictStats,
    ledger,
  });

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
    const top = buildYDecision(
      atom,
      'top',
      railByAtomEdge,
      bottomOffRailByAtom,
      midYOffRailByAtom,
      atomById,
      ancestorSets,
      railMembers,
    );
    const bottom = buildYDecision(
      atom,
      'bottom',
      railByAtomEdge,
      bottomOffRailByAtom,
      midYOffRailByAtom,
      atomById,
      ancestorSets,
      railMembers,
    );
    const midY = buildYDecision(
      atom,
      'midY',
      railByAtomEdge,
      bottomOffRailByAtom,
      midYOffRailByAtom,
      atomById,
      ancestorSets,
      railMembers,
    );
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
  const finalizedFindings = finalizeFindings(ledger.findings, 'F');
  const strongXRails = xRails.filter((r) => r.weight >= 2).length;
  const strongYRails = yRails.filter((r) => r.weight >= 2).length;
  const crossRegionFindingCount = finalizedFindings.filter((f) => f.crossRegion).length;

  const totalEdges = alignedEdgeCount + offRailEdgeCount + newRailEdgeCount;
  const railCoverageRatio = totalEdges > 0 ? round2(alignedEdgeCount / totalEdges) : 0;
  const offRailRatio = totalEdges > 0 ? round2(offRailEdgeCount / totalEdges) : 0;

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
  const truncatedQueries =
    railMembers.truncatedQueries +
    candidateRails.truncatedQueries +
    activeWindowStats.truncatedQueries +
    rowConflictStats.truncatedQueries;
  const candidateLimit = Math.max(
    railMembers.truncatedQueries ? railMembers.limit : 0,
    candidateRails.truncatedQueries ? candidateRails.limit : 0,
    activeWindowStats.truncatedQueries ? activeWindowStats.limit : 0,
    rowConflictStats.truncatedQueries ? rowConflictStats.limit : 0,
  );
  const truncation: TruncationDiagnostics | undefined =
    atomTruncated || truncatedQueries > 0 || ledger.findingsTruncated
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
                  limit: candidateLimit,
                  truncatedQueries,
                  examined:
                    railMembers.examined +
                    (candidateRails.truncatedQueries > 0 ? candidateRails.examined : 0) +
                    activeWindowStats.examined +
                    rowConflictStats.examined,
                  railMembers,
                  ...(candidateRails.truncatedQueries > 0 ? { candidateRails } : {}),
                  activeWindow: activeWindowStats,
                },
              }
            : {}),
          ...(ledger.findingsTruncated
            ? {
                findings: {
                  limit: MAX_FINDINGS,
                  attempted: ledger.findingAttempts,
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
