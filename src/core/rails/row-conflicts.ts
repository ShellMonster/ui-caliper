import { compareCanonicalStrings } from '../order.js';
import type { VisualAtom } from '../types/atom.js';
import type { PixelRail } from '../types/l0/rail.js';
import { MAX_FINDINGS } from './canonical.js';

export interface YRowConflict {
  readonly left: VisualAtom;
  readonly right: VisualAtom;
  readonly bottomDiff: number;
  readonly midDiff: number;
  readonly gapX: number;
}

export interface HeightConflict {
  readonly left: VisualAtom;
  readonly right: VisualAtom;
  readonly heightDiff: number;
  readonly gapX: number;
}

export const MAX_ROW_CONFLICTS_PER_SHARD = MAX_FINDINGS * 4;

/**
 * Resolves shard-level row conflicts with per-outlier deduplication
 * (eliminates N*M Cartesian explosions by clustering connected components).
 */
export function resolveRowConflicts<
  T extends { readonly left: VisualAtom; readonly right: VisualAtom; readonly gapX: number },
>(
  conflicts: readonly T[],
  bottomRailByAtom: Map<string, PixelRail>,
  sameCluster: (a: VisualAtom, b: VisualAtom) => boolean,
  preferRightWeight: boolean,
  emitPair: (subject: VisualAtom, anchor: VisualAtom, conflict: T) => void,
): void {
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
        const leftW = bottomRailByAtom.get(c.left.id)?.weight ?? 1;
        const rightW = bottomRailByAtom.get(c.right.id)?.weight ?? 1;
        const [anchor, subject] = rightW > leftW ? [c.right, c.left] : [c.left, c.right];
        emitPair(subject, anchor, c);
      } else {
        emitPair(c.right, c.left, c);
      }
      continue;
    }

    // Partition connected component into internally consistent agreement clusters
    const compSorted = [...comp].sort(
      (a, b) =>
        a.rect.left - b.rect.left ||
        a.rect.top - b.rect.top ||
        compareCanonicalStrings(a.id, b.id),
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
        const w = bottomRailByAtom.get(m.id)?.weight ?? 1;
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
        let bestPeerClusterSize =
          clusterSizeByIdx.get(clusterIndexById.get(bestEdge.peer.id) ?? -1) ?? 0;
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
}
