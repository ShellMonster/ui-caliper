import {
  defaultUnitForPlatform,
  RULE_CATALOG,
  type CoordUnit,
  type FindingRule,
  type LayoutFinding,
  type PlatformKind,
} from '../../src/index.js';
import {
  computeCoordTolerance,
  resolveFindingAtomBindingId,
  resolveSideTableBindings,
} from './bindings.js';
import type {
  BipartiteMatchResult,
  BoundAtomMap,
  ExpectedFindingSpec,
  ForbiddenFpRule,
  GrayZoneEntry,
  LogicalRectSpec,
  MatchedPairDetail,
  SideTableTargetBinding,
  ViewExecutionSnapshot,
} from './types.js';

export { computeCoordTolerance, resolveSideTableBindings };

function round4(n: number): number {
  return Math.round(n * 10_000) / 10_000;
}

function defaultQuantizationEdges(rule: FindingRule): number {
  switch (rule) {
    case 'safe-area-violation':
      return 1;
    case 'row-height-inconsistent':
    case 'card-padding-asymmetry':
    case 'card-padding-vertical-asymmetry':
    case 'card-padding-inconsistent':
    case 'sibling-gap-inconsistent':
    case 'viewport-margin-asymmetry':
      return 4;
    default:
      return 2;
  }
}

/**
 * Platform quantization tolerance: `k * 0.5 / scaleFactor + 0.05` for geometric rules,
 * or appropriate tolerance for contrast/luminance/typography rules unless overridden.
 */
export function computeDeltaTolerance(
  rule: FindingRule,
  unit: CoordUnit,
  scaleFactor: number,
  explicitTolerance?: number,
  quantizationEdges?: number,
): number {
  if (explicitTolerance !== undefined) return explicitTolerance;
  const desc = RULE_CATALOG[rule];
  if (desc?.deltaKind === 'contrast-ratio') return 0.6;
  if (desc?.deltaKind === 'surface-luminance') return 0.05;
  if (desc?.deltaKind === 'line-count') return 0.05;
  const safeScale = Number.isFinite(scaleFactor) && scaleFactor > 0 ? scaleFactor : 1;
  const k = quantizationEdges ?? defaultQuantizationEdges(rule);
  void unit;
  return round4((k * 0.5) / safeScale + 0.05);
}

export interface ActualFindingRecord {
  readonly layerId: string;
  readonly platform: PlatformKind;
  readonly unit: CoordUnit;
  readonly scaleFactor: number;
  readonly finding: LayoutFinding;
  readonly subjectBindingId?: string;
  readonly anchorBindingId?: string;
  readonly canonicalKey: string;
}

interface CandidateEdge {
  readonly expIdx: number;
  readonly actIdx: number;
  readonly detail: MatchedPairDetail;
  readonly cost: number;
}

function buildCanonicalActualKey(
  layerId: string,
  finding: LayoutFinding,
  subId: string | undefined,
  ancId: string | undefined,
): string {
  return [
    layerId,
    finding.rule,
    finding.axis,
    finding.severity,
    subId ?? finding.subject.selector,
    ancId ?? finding.anchor.selector,
    finding.deltaPx.toFixed(4),
    finding.id,
  ].join('\0');
}

function evaluateEdge(
  expected: ExpectedFindingSpec,
  actual: ActualFindingRecord,
  expectedPlatform: PlatformKind,
): CandidateEdge | null {
  const expectedUnit = defaultUnitForPlatform(expectedPlatform);
  if (actual.platform !== expectedPlatform || actual.unit !== expectedUnit) return null;
  if (actual.layerId !== expected.layerId) return null;
  if (actual.finding.rule !== expected.rule) return null;
  if (actual.finding.axis !== expected.axis) return null;
  if (actual.finding.severity !== expected.severity) return null;
  if (!Number.isFinite(actual.finding.deltaPx)) return null;

  const obsSub = actual.subjectBindingId;
  const obsAnc = actual.anchorBindingId;
  if (!obsSub || !obsAnc) return null;

  const validAnchors = new Set<string>([expected.anchorBindingId]);
  if (expected.allowedAnchorBindingIds) {
    for (const id of expected.allowedAnchorBindingIds) validAnchors.add(id);
  }

  let matchedDirect = false;
  let matchedSwapped = false;
  if (expected.selfAnchor) {
    matchedDirect = obsSub === expected.subjectBindingId && obsAnc === expected.subjectBindingId;
  } else {
    matchedDirect = obsSub === expected.subjectBindingId && validAnchors.has(obsAnc);
    if (!matchedDirect && expected.symmetricPair) {
      matchedSwapped = validAnchors.has(obsSub) && obsAnc === expected.subjectBindingId;
    }
  }
  if (!matchedDirect && !matchedSwapped) return null;

  const isSignedSymmetric =
    expected.rule === 'row-height-inconsistent' ||
    expected.rule === 'y-rail-row-misalign' ||
    expected.rule === 'peer-font-size-drift';
  const effectiveExpectedDelta =
    matchedSwapped && isSignedSymmetric ? -expected.signedDelta : expected.signedDelta;

  const tol = computeDeltaTolerance(
    expected.rule,
    actual.unit,
    actual.scaleFactor,
    expected.deltaTolerance,
    expected.quantizationEdges,
  );
  const actualDelta = actual.finding.deltaPx;

  if (Math.abs(effectiveExpectedDelta) > tol) {
    if (actualDelta === 0 || Math.sign(actualDelta) !== Math.sign(effectiveExpectedDelta)) {
      return null;
    }
  }

  const absDeltaError = round4(Math.abs(actualDelta - effectiveExpectedDelta));
  if (absDeltaError > tol + 1e-9) return null;

  const normalizedError = tol > 0 ? round4(absDeltaError / tol) : absDeltaError;
  return {
    expIdx: -1,
    actIdx: -1,
    detail: {
      expectedId: expected.id,
      findingId: actual.finding.id,
      rule: expected.rule,
      layerId: actual.layerId,
      subjectBindingId: obsSub,
      anchorBindingId: obsAnc,
      expectedDelta: effectiveExpectedDelta,
      actualDelta,
      absDeltaError,
      tolerance: tol,
      normalizedError,
    },
    cost: normalizedError,
  };
}

interface FlowEdge {
  readonly to: number;
  readonly rev: number;
  cap: number;
  readonly cost: number;
  readonly detail?: MatchedPairDetail;
}

/**
 * Exact maximum-cardinality minimum-cost bipartite matching via Successive Shortest
 * Augmenting Path (SPFA / Bellman-Ford on residual graph).
 */
export function solveBipartiteMinCostMaxMatching(
  numExpected: number,
  numActual: number,
  edges: readonly CandidateEdge[],
): readonly CandidateEdge[] {
  const source = 0;
  const expOffset = 1;
  const actOffset = 1 + numExpected;
  const sink = actOffset + numActual;
  const n = sink + 1;

  const adj: FlowEdge[][] = Array.from({ length: n }, () => []);
  const addEdge = (from: number, to: number, cap: number, cost: number, detail?: MatchedPairDetail) => {
    const fwd: FlowEdge = { to, rev: adj[to]!.length, cap, cost, detail };
    const bwd: FlowEdge = { to: from, rev: adj[from]!.length, cap: 0, cost: -cost };
    adj[from]!.push(fwd);
    adj[to]!.push(bwd);
  };

  for (let i = 0; i < numExpected; i++) addEdge(source, expOffset + i, 1, 0);
  for (let j = 0; j < numActual; j++) addEdge(actOffset + j, sink, 1, 0);

  const tieScale = 1e-9 / Math.max(1, numExpected * numActual);
  for (const e of edges) {
    const lexTie = (e.expIdx * numActual + e.actIdx) * tieScale;
    addEdge(expOffset + e.expIdx, actOffset + e.actIdx, 1, e.cost + lexTie, e.detail);
  }

  const INF = Number.POSITIVE_INFINITY;
  const EPS = 1e-13;

  while (true) {
    const dist = new Array<number>(n).fill(INF);
    const parentNode = new Array<number>(n).fill(-1);
    const parentEdge = new Array<number>(n).fill(-1);
    const inQueue = new Array<boolean>(n).fill(false);
    dist[source] = 0;
    const queue: number[] = [source];
    inQueue[source] = true;

    for (let qHead = 0; qHead < queue.length; qHead++) {
      const u = queue[qHead]!;
      inQueue[u] = false;
      const list = adj[u]!;
      for (let ei = 0; ei < list.length; ei++) {
        const edge = list[ei]!;
        if (edge.cap <= 0) continue;
        const nd = dist[u]! + edge.cost;
        if (nd + EPS < dist[edge.to]!) {
          dist[edge.to] = nd;
          parentNode[edge.to] = u;
          parentEdge[edge.to] = ei;
          if (!inQueue[edge.to]) {
            queue.push(edge.to);
            inQueue[edge.to] = true;
          }
        }
      }
    }

    if (parentNode[sink] === -1) break;
    let cur = sink;
    while (cur !== source) {
      const prev = parentNode[cur]!;
      const ei = parentEdge[cur]!;
      const fwd = adj[prev]![ei]!;
      fwd.cap -= 1;
      adj[cur]![fwd.rev]!.cap += 1;
      cur = prev;
    }
  }

  const chosen: CandidateEdge[] = [];
  for (let i = 0; i < numExpected; i++) {
    for (const edge of adj[expOffset + i]!) {
      if (edge.to >= actOffset && edge.to < sink && edge.cap === 0 && edge.detail) {
        chosen.push({
          expIdx: i,
          actIdx: edge.to - actOffset,
          detail: edge.detail,
          cost: edge.detail.normalizedError,
        });
      }
    }
  }
  return chosen;
}

export interface MatchFindingsInput {
  readonly platform: PlatformKind;
  readonly expected: readonly ExpectedFindingSpec[];
  readonly views: readonly ViewExecutionSnapshot[];
  readonly bindings: readonly SideTableTargetBinding[];
  readonly boundMap: BoundAtomMap;
  readonly forbiddenFP: readonly ForbiddenFpRule[];
  readonly grayZone: readonly GrayZoneEntry[];
  readonly rectOverrides?: ReadonlyMap<string, LogicalRectSpec>;
}

export function matchFindingsBipartite(input: MatchFindingsInput): BipartiteMatchResult {
  const { platform, expected, views, bindings, boundMap, forbiddenFP, grayZone, rectOverrides } = input;
  const sortedExpected = [...expected].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

  const actualRecords: ActualFindingRecord[] = [];
  for (const view of views) {
    for (const finding of view.findings) {
      const subId = resolveFindingAtomBindingId(
        view.layerId, finding.subject, boundMap, bindings, view.unit, view.scaleFactor, rectOverrides,
      );
      const ancId = resolveFindingAtomBindingId(
        view.layerId, finding.anchor, boundMap, bindings, view.unit, view.scaleFactor, rectOverrides,
      );
      actualRecords.push({
        layerId: view.layerId,
        platform: view.platform,
        unit: view.unit,
        scaleFactor: view.scaleFactor,
        finding,
        subjectBindingId: subId,
        anchorBindingId: ancId,
        canonicalKey: buildCanonicalActualKey(view.layerId, finding, subId, ancId),
      });
    }
  }
  actualRecords.sort((a, b) => (a.canonicalKey < b.canonicalKey ? -1 : a.canonicalKey > b.canonicalKey ? 1 : 0));

  const edges: CandidateEdge[] = [];
  for (let i = 0; i < sortedExpected.length; i++) {
    for (let j = 0; j < actualRecords.length; j++) {
      const edge = evaluateEdge(sortedExpected[i]!, actualRecords[j]!, platform);
      if (edge) edges.push({ ...edge, expIdx: i, actIdx: j });
    }
  }

  const chosen = solveBipartiteMinCostMaxMatching(sortedExpected.length, actualRecords.length, edges);
  const matchedExp = new Set<number>(chosen.map((c) => c.expIdx));
  const matchedAct = new Set<number>(chosen.map((c) => c.actIdx));

  const falseNegatives: ExpectedFindingSpec[] = [];
  for (let i = 0; i < sortedExpected.length; i++) {
    if (!matchedExp.has(i)) falseNegatives.push(sortedExpected[i]!);
  }

  const forbiddenFpHits: Array<{
    readonly bindingId: string;
    readonly rule: FindingRule;
    readonly findingId: string;
    readonly reason: string;
  }> = [];
  for (const rec of actualRecords) {
    for (const forb of forbiddenFP) {
      if (forb.layerId !== undefined && forb.layerId !== rec.layerId) continue;
      if (rec.subjectBindingId !== forb.bindingId && rec.anchorBindingId !== forb.bindingId) continue;
      if (forb.rules.includes('*') || forb.rules.includes(rec.finding.rule)) {
        forbiddenFpHits.push({
          bindingId: forb.bindingId,
          rule: rec.finding.rule,
          findingId: rec.finding.id,
          reason: forb.reason,
        });
      }
    }
  }

  const consumedGray = new Set<number>();
  const grayZoneMatches: Array<{ readonly grayZoneId: string; readonly findingId: string }> = [];
  const falsePositives: Array<{
    readonly layerId: string;
    readonly finding: LayoutFinding;
    readonly subjectBindingId?: string;
    readonly anchorBindingId?: string;
  }> = [];

  for (let j = 0; j < actualRecords.length; j++) {
    if (matchedAct.has(j)) continue;
    const rec = actualRecords[j]!;
    let matchedGrayIdx = -1;
    for (let g = 0; g < grayZone.length; g++) {
      if (consumedGray.has(g)) continue;
      const gz = grayZone[g]!;
      if (gz.layerId !== rec.layerId || gz.rule !== rec.finding.rule) continue;
      if (rec.subjectBindingId !== gz.subjectBindingId) continue;
      if (gz.anchorBindingId !== undefined && rec.anchorBindingId !== gz.anchorBindingId) continue;
      matchedGrayIdx = g;
      break;
    }
    if (matchedGrayIdx >= 0) {
      consumedGray.add(matchedGrayIdx);
      grayZoneMatches.push({ grayZoneId: grayZone[matchedGrayIdx]!.id, findingId: rec.finding.id });
    } else {
      falsePositives.push({
        layerId: rec.layerId,
        finding: rec.finding,
        subjectBindingId: rec.subjectBindingId,
        anchorBindingId: rec.anchorBindingId,
      });
    }
  }

  return {
    matched: chosen.map((c) => c.detail),
    falseNegatives,
    falsePositives,
    grayZoneMatches,
    forbiddenFpHits,
    totalNormalizedError: round4(chosen.reduce((acc, c) => acc + c.detail.normalizedError, 0)),
  };
}

/** Legacy greedy sequential matcher kept ONLY for counterexample proofs in unit tests. */
export function matchFindingsGreedyCounterexample(
  expectedCount: number,
  edges: readonly { readonly expIdx: number; readonly actIdx: number; readonly error: number }[],
): { readonly tp: number; readonly fp: number; readonly fn: number } {
  const usedAct = new Set<number>();
  let tp = 0;
  for (let e = 0; e < expectedCount; e++) {
    const candidates = edges
      .filter((edge) => edge.expIdx === e && !usedAct.has(edge.actIdx))
      .sort((a, b) => a.error - b.error);
    if (candidates.length > 0) {
      usedAct.add(candidates[0]!.actIdx);
      tp++;
    }
  }
  const allAct = new Set<number>(edges.map((e) => e.actIdx));
  return { tp, fp: allAct.size - usedAct.size, fn: expectedCount - tp };
}
