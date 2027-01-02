import { describe, expect, it } from 'vitest';
import { makeBoxRect } from '../../../src/core/geometry.js';
import { analyzeSpacingAndGeometry } from '../../../src/core/rules/spacing/analyze.js';
import type { FrameAtomIndexEntry } from '../../../src/core/rules/spacing/context.js';
import {
  buildBoundedSpatialIndex,
  buildSpatialIndex,
  DEFAULT_SPATIAL_MAX_ENTRIES,
  nearestSpatialBounded,
  querySpatialBounded,
  type SpatialIndex,
} from '../../../src/core/spatial-index.js';
import type { VisualAtom } from '../../../src/core/types/atom.js';

const VIEWPORT = { width: 1440, height: 900 };

function makeRawBoxRect(left: number, top: number, right: number, bottom: number) {
  const width = right - left;
  const height = bottom - top;
  return {
    left,
    top,
    right,
    bottom,
    width,
    height,
    midX: left + width / 2,
    midY: top + height / 2,
  };
}

function makeAtom(
  id: string,
  left: number,
  top: number,
  width: number,
  height: number,
  extra: Partial<VisualAtom> = {},
): VisualAtom {
  return {
    id,
    kind: 'control',
    subKind: 'button',
    tag: 'button',
    label: id,
    selector: `#${id}`,
    regionId: 'main',
    ancestorAtomIds: [],
    rect: makeBoxRect(left, top, left + width, top + height),
    ...extra,
  };
}

function makeRawAtom(
  id: string,
  left: number,
  top: number,
  width: number,
  height: number,
  extra: Partial<VisualAtom> = {},
): VisualAtom {
  return {
    id,
    kind: 'control',
    subKind: 'button',
    tag: 'button',
    label: id,
    selector: `#${id}`,
    regionId: 'main',
    ancestorAtomIds: [],
    rect: makeRawBoxRect(left, top, left + width, top + height),
    ...extra,
  };
}

describe('Step P2: Spacing honest truncation, float parity & foreign SpatialIndex guards', () => {
  it('propagates honest truncation in spacing rules when collision or heading hits visit caps', () => {
    const c1 = makeAtom('ctrl-1', 100, 100, 40, 30);
    const c2 = makeAtom('ctrl-2', 500, 500, 40, 30);
    const cards = Array.from({ length: 600 }, (_, i) =>
      makeAtom(`card-${i}`, 90, 90, 60, 50, { kind: 'card', subKind: 'card', tag: 'div' }),
    );
    const colRes = analyzeSpacingAndGeometry([c1, c2, ...cards], VIEWPORT, { maxAtoms: 1200 });
    expect(colRes.truncation).toBeDefined();
    expect(colRes.truncation!.candidates).toBeDefined();
    expect(colRes.truncation!.candidates!.truncatedQueries).toBeGreaterThan(0);

    const heading = makeAtom('h1', 100, 100, 200, 24, {
      kind: 'heading',
      subKind: 'heading',
      tag: 'h2',
      fixedOverlayGroupId: 'base',
    });
    const upperBlock = makeAtom('upper', 100, 70, 200, 20, {
      kind: 'card',
      subKind: 'card',
      tag: 'div',
      fixedOverlayGroupId: 'base',
    });
    const rejectedBelow = Array.from({ length: 500 }, (_, i) =>
      makeAtom(`rej-${i}`, 100, 130, 200, 20, {
        kind: 'card',
        subKind: 'card',
        tag: 'div',
        fixedOverlayGroupId: 'other-overlay',
      }),
    );
    const farBelow = makeAtom('below', 100, 160, 200, 40, {
      kind: 'card',
      subKind: 'card',
      tag: 'div',
      fixedOverlayGroupId: 'base',
    });

    const res = analyzeSpacingAndGeometry(
      [upperBlock, heading, ...rejectedBelow, farBelow],
      VIEWPORT,
      { maxAtoms: 1200 },
    );
    expect(res.truncation).toBeDefined();
    expect(res.truncation!.candidates).toBeDefined();
    expect(res.truncation!.candidates!.truncatedQueries).toBeGreaterThan(0);
    expect(res.findings.filter((f) => f.rule === 'heading-proximity-violation')).toEqual([]);

    expect(colRes.truncation!.candidates!.limit).toBe(DEFAULT_SPATIAL_MAX_ENTRIES);
    expect(colRes.truncation!.candidates!.visitBudget).toMatchObject({
      limit: DEFAULT_SPATIAL_MAX_ENTRIES,
      reasons: { 'max-entries': expect.any(Number) },
    });
    expect(colRes.truncation!.candidates!.visitBudget!.truncatedQueries).toBeGreaterThan(0);
  });

  it('Blocker 1: accepts plain public buildSpatialIndex in analyzeSpacingAndGeometry and guards NaN maxResults', () => {
    const a = makeAtom('a', 100, 100, 80, 30);
    const b = makeAtom('b', 120, 105, 80, 30);
    const h = makeAtom('h', 100, 200, 120, 30, { kind: 'heading', subKind: 'heading', tag: 'h3' });
    const upper = makeAtom('u', 100, 160, 120, 30);
    const lower = makeAtom('l', 100, 310, 120, 30);
    const atoms = [a, b, upper, h, lower];

    const plainPublicIndex: SpatialIndex<FrameAtomIndexEntry> = buildSpatialIndex(
      atoms.map((atom, idx) => ({
        minX: atom.rect.left,
        minY: atom.rect.top,
        maxX: atom.rect.right,
        maxY: atom.rect.bottom,
        orderKey: String(idx).padStart(4, '0'),
        value: {
          atom,
          idx,
          isCollision: atom.kind === 'control' || atom.kind === 'heading',
          isBlock: atom.kind === 'card' || atom.kind === 'table' || atom.ancestorAtomIds.length === 0,
        },
      })),
    );
    expect('queryBounded' in plainPublicIndex).toBe(false);

    const res = analyzeSpacingAndGeometry(atoms, VIEWPORT, {}, {
      canonicalAtoms: atoms,
      sharedAtomIndex: plainPublicIndex,
    });
    expect(res.findings.some((f) => f.rule === 'element-overlap')).toBe(true);

    const nanRes = plainPublicIndex.queryRectWithStats(0, 0, 1000, 1000, Number.NaN);
    expect(nanRes).toEqual({
      values: [],
      truncated: false,
      examined: 0,
      predicateCalls: 0,
      nodesVisited: 0,
    });
  });

  it('Blocker 4: nearestBounded accepts null values at closer gap and preserves 350.0005 heading proximity', () => {
    const idx = buildBoundedSpatialIndex<string | null>([
      { minX: 0, maxX: 100, minY: 40, maxY: 60, orderKey: 'a', value: null },
      { minX: 0, maxX: 100, minY: 60, maxY: 80, orderKey: 'b', value: 'farther' },
    ]);
    const origin = makeBoxRect(0, 0, 100, 20);
    const boundedHit = idx.nearestBounded(origin, 'bottom', () => true);
    expect(boundedHit.complete).toBe(true);
    expect(boundedHit.best).toEqual({ item: null, gap: 20 });
    expect(boundedHit.items).toEqual([{ item: null, gap: 20 }]);

    const legacyHit = idx.queryNearestInDirection(origin, 'bottom', () => true);
    expect(legacyHit).toBeNull();

    const case1 = [
      makeRawAtom('u1', 100, 0, 200, 10),
      makeRawAtom('h1', 100, 20, 200, 10, { kind: 'heading', subKind: 'heading', tag: 'h3' }),
      makeRawAtom('l1', 100, 150.001, 200, 20),
    ];
    expect(case1[2].rect.top).toBe(150.001);
    const res1 = analyzeSpacingAndGeometry(case1, VIEWPORT);
    const prox1 = res1.findings.filter((f) => f.rule === 'heading-proximity-violation');
    expect(prox1).toHaveLength(1);
    expect(prox1[0].deltaPx).toBe(110);

    const singleIdx = buildBoundedSpatialIndex([
      { minX: 100, maxX: 300, minY: 350.0005, maxY: 380.0005, orderKey: 'only', value: 'only' },
    ]);
    const h3Origin = makeRawBoxRect(100, 200, 300, 230);
    expect(singleIdx.queryNearestInDirection(h3Origin, 'bottom', () => true, 120)).toBeNull();
    const singleBounded = singleIdx.nearestBounded(h3Origin, 'bottom', () => true, {
      maxDistance: 120,
    });
    expect(singleBounded.complete).toBe(true);
    expect(singleBounded.best).toBeNull();

    const case2 = [
      makeRawAtom('u2', 100, 160, 200, 30),
      makeRawAtom('h2', 100, 200, 200, 30, { kind: 'heading', subKind: 'heading', tag: 'h3' }),
      makeRawAtom('l2', 100, 350.0005, 200, 30),
    ];
    expect(case2[2].rect.top).toBe(350.0005);
    const res2Solo = analyzeSpacingAndGeometry(case2, VIEWPORT);
    const prox2Solo = res2Solo.findings.filter((f) => f.rule === 'heading-proximity-violation');
    expect(prox2Solo).toHaveLength(1);
    expect(prox2Solo[0].deltaPx).toBe(110);

    const before7 = Array.from({ length: 7 }, (_, i) =>
      makeRawAtom(`pre-${i}`, 100, -700 + i * 80, 200, 30),
    );
    const after7 = Array.from({ length: 7 }, (_, i) =>
      makeRawAtom(`post-${i}`, 100, 500 + i * 80, 200, 30),
    );
    const splitAtoms = [...before7, ...case2, ...after7];
    const res2Split = analyzeSpacingAndGeometry(splitAtoms, VIEWPORT);
    expect(res2Split.findings.filter((f) => f.rule === 'heading-proximity-violation')).toEqual([]);

    const splitIdx = buildBoundedSpatialIndex(
      splitAtoms.map((atom, idx) => ({
        minX: atom.rect.left,
        minY: atom.rect.top,
        maxX: atom.rect.right,
        maxY: atom.rect.bottom,
        orderKey: String(idx).padStart(4, '0'),
        value: atom.id,
      })),
    );
    const legSplit = splitIdx.queryNearestInDirection(
      case2[1].rect,
      'bottom',
      (id) => id !== 'h2',
      120,
    );
    const bndSplit = splitIdx.nearestBounded(
      case2[1].rect,
      'bottom',
      (id) => id !== 'h2',
      { maxDistance: 120 },
    );
    expect(legSplit).toBeNull();
    expect(bndSplit.complete).toBe(true);
    expect(bndSplit.best).toBeNull();
  });

  it('Edge Case 1 & Round 3 Blocker 1: enforces visit budgets on external, shallow-copied, and foreign SpatialIndex instances', () => {
    const c1 = makeAtom('ctrl-1', 100, 100, 40, 30);
    const c2 = makeAtom('ctrl-2', 500, 500, 40, 30);
    const cards = Array.from({ length: 600 }, (_, i) =>
      makeAtom(`card-${i}`, 90, 90, 60, 50, { kind: 'card', subKind: 'card', tag: 'div' }),
    );
    const allAtoms = [c1, c2, ...cards];
    const externalIdx: SpatialIndex<FrameAtomIndexEntry> = buildSpatialIndex(
      allAtoms.map((atom, idx) => ({
        minX: atom.rect.left,
        minY: atom.rect.top,
        maxX: atom.rect.right,
        maxY: atom.rect.bottom,
        orderKey: String(idx).padStart(4, '0'),
        value: {
          atom,
          idx,
          isCollision: atom.kind === 'control' || atom.kind === 'heading',
          isBlock: atom.kind === 'card' || atom.kind === 'table' || atom.ancestorAtomIds.length === 0,
        },
      })),
    );
    expect('queryBounded' in externalIdx).toBe(false);
    const res = analyzeSpacingAndGeometry(allAtoms, VIEWPORT, { maxAtoms: 1200 }, {
      canonicalAtoms: allAtoms,
      sharedAtomIndex: externalIdx,
    });
    expect(res.truncation).toBeDefined();
    expect(res.truncation!.candidates).toBeDefined();
    expect(res.truncation!.candidates!.limit).toBe(DEFAULT_SPATIAL_MAX_ENTRIES);
    expect(res.truncation!.candidates!.visitBudget).toMatchObject({
      limit: DEFAULT_SPATIAL_MAX_ENTRIES,
      reasons: { 'max-entries': expect.any(Number) },
    });

    let spyActive = false;
    let minYReads = 0;
    const overlap5000 = Array.from({ length: 5000 }, (_, i) => ({
      minX: 0,
      maxX: 10,
      get minY() {
        if (spyActive) minYReads++;
        return 0;
      },
      maxY: 20,
      orderKey: String(i).padStart(4, '0'),
      value: i,
    }));
    const shallowCopy: SpatialIndex<number> = { ...buildSpatialIndex(overlap5000) };

    let copyRectPredCalls = 0;
    const copyRectOut = querySpatialBounded(shallowCopy, 0, 0, 10, 20, {
      maxEntriesVisited: 7,
      maxPredicateCalls: 5000,
      predicate: () => {
        copyRectPredCalls++;
        return false;
      },
    });
    expect(copyRectOut.complete).toBe(false);
    expect(copyRectOut.reason).toBe('max-entries');
    expect(copyRectOut.entriesVisited).toBe(7);
    expect(copyRectPredCalls).toBe(7);

    spyActive = true;
    minYReads = 0;
    const copyNearestOut = nearestSpatialBounded(
      shallowCopy,
      makeRawBoxRect(0, 0, 10, 10),
      'bottom',
      () => false,
      { maxEntriesVisited: 7 },
    );
    spyActive = false;
    expect(copyNearestOut.complete).toBe(false);
    expect(copyNearestOut.reason).toBe('max-entries');
    expect(copyNearestOut.best).toBeNull();
    expect(copyNearestOut.entriesVisited).toBe(7);
    expect(minYReads).toBeLessThanOrEqual(14);

    const real5000 = buildSpatialIndex(overlap5000);
    const opaqueWrapper: SpatialIndex<number> = {
      size: real5000.size,
      queryRect: (...args) => real5000.queryRect(...args),
      queryRectWithStats: (...args) => real5000.queryRectWithStats(...args),
      queryNearestInDirection: (...args) => real5000.queryNearestInDirection(...args),
    };
    let opaqueRectPredCalls = 0;
    spyActive = true;
    minYReads = 0;
    const opaqueRectOut = querySpatialBounded(opaqueWrapper, 0, 0, 10, 20, {
      maxEntriesVisited: 7,
      maxPredicateCalls: 5000,
      predicate: () => {
        opaqueRectPredCalls++;
        return false;
      },
    });
    spyActive = false;
    expect(opaqueRectOut.complete).toBe(false);
    expect(opaqueRectOut.reason).toBe('max-entries');
    expect(opaqueRectOut.items).toEqual([]);
    expect(opaqueRectPredCalls).toBe(0);
    expect(minYReads).toBe(0);

    spyActive = true;
    minYReads = 0;
    const opaqueNearestOut = nearestSpatialBounded(
      opaqueWrapper,
      makeRawBoxRect(0, 0, 10, 10),
      'bottom',
      () => false,
      { maxEntriesVisited: 7 },
    );
    spyActive = false;
    expect(opaqueNearestOut.complete).toBe(false);
    expect(opaqueNearestOut.reason).toBe('max-entries');
    expect(opaqueNearestOut.best).toBeNull();
    expect(minYReads).toBe(0);

    const items16 = Array.from({ length: 16 }, (_, i) => ({
      minX: 0,
      maxX: 10,
      minY: i * 20,
      maxY: i * 20 + 10,
      orderKey: String(i).padStart(2, '0'),
      value: i,
    }));
    const real16 = buildSpatialIndex(items16);
    const opaque16: SpatialIndex<number> = {
      size: real16.size,
      queryRect: (...args) => real16.queryRect(...args),
      queryRectWithStats: (...args) => real16.queryRectWithStats(...args),
      queryNearestInDirection: (...args) => real16.queryNearestInDirection(...args),
    };
    const opaque16Out = querySpatialBounded(opaque16, 0, 300, 10, 310, {
      maxEntriesVisited: 7,
    });
    expect(opaque16Out.complete).toBe(false);
    expect(opaque16Out.reason).toBe('max-entries');
    expect(opaque16Out.items).toEqual([]);
    expect(opaque16Out.entriesVisited).toBe(0);

    let mock100RectInvocations = 0;
    let mock100NearestInvocations = 0;
    const smallForeignMock: SpatialIndex<number> = {
      size: 100,
      queryRect: () => [],
      queryRectWithStats: (_x1, _y1, _x2, _y2, _max, pred) => {
        mock100RectInvocations++;
        for (let i = 0; i < 100; i++) pred?.(i);
        return { values: [], truncated: false, examined: 100, predicateCalls: 100, nodesVisited: 0 };
      },
      queryNearestInDirection: (_origin, _dir, pred) => {
        mock100NearestInvocations++;
        for (let i = 0; i < 100; i++) pred(i);
        return null;
      },
    };
    const nodeCapRect = querySpatialBounded(smallForeignMock, 0, 0, 10, 10, {
      maxNodesVisited: 1,
      maxEntriesVisited: 100,
    });
    expect(nodeCapRect.complete).toBe(false);
    expect(nodeCapRect.reason).toBe('max-nodes');
    expect(nodeCapRect.items).toEqual([]);
    expect(mock100RectInvocations).toBe(0);

    const nodeCapNearest = nearestSpatialBounded(
      smallForeignMock,
      makeBoxRect(0, 0, 10, 10),
      'bottom',
      () => false,
      { maxNodesVisited: 1, maxEntriesVisited: 100 },
    );
    expect(nodeCapNearest.complete).toBe(false);
    expect(nodeCapNearest.reason).toBe('max-nodes');
    expect(nodeCapNearest.best).toBeNull();
    expect(mock100NearestInvocations).toBe(0);

    let innerRectCalls = 0;
    const rectOut = querySpatialBounded(smallForeignMock, 0, 0, 10, 10, {
      maxEntriesVisited: 100,
      maxPredicateCalls: 25,
      predicate: () => {
        innerRectCalls++;
        return false;
      },
    });
    expect(rectOut.complete).toBe(false);
    expect(rectOut.reason).toBe('max-predicate-calls');
    expect(innerRectCalls).toBe(0);
    expect(mock100RectInvocations).toBe(0);

    let innerNearestCalls = 0;
    const nearOut = nearestSpatialBounded(
      smallForeignMock,
      makeBoxRect(0, 0, 10, 10),
      'bottom',
      () => false,
      { maxEntriesVisited: 100, maxPredicateCalls: 25 },
    );
    expect(nearOut.complete).toBe(false);
    expect(nearOut.reason).toBe('max-predicate-calls');
    expect(nearOut.best).toBeNull();
    expect(innerNearestCalls).toBe(0);
    expect(mock100NearestInvocations).toBe(0);
  });
});
