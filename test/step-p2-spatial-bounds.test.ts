import { describe, expect, it } from 'vitest';
import { makeBoxRect } from '../src/core/geometry.js';
import { GUIDELINE_CATALOG } from '../src/core/guideline-catalog.js';
import { analyzeSpacingAndGeometry } from '../src/core/rules/spacing/analyze.js';
import type { FrameAtomIndexEntry } from '../src/core/rules/spacing/context.js';
import {
  buildBoundedSpatialIndex,
  buildSpatialIndex,
  DEFAULT_SPATIAL_MAX_ENTRIES,
  DEFAULT_SPATIAL_MAX_NODES,
  DEFAULT_SPATIAL_MAX_PREDICATE_CALLS,
  nearestSpatialBounded,
  querySpatialBounded,
  type SpatialIndex,
  type SpatialQueryBudget,
} from '../src/core/spatial-index.js';
import { evaluateTargets } from '../src/core/target-guidelines.js';
import type { VisualAtom } from '../src/core/types/atom.js';

const VIEWPORT = { width: 1440, height: 900 };
const VIEWPORT_RECT = makeBoxRect(0, 0, 1440, 900);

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

describe('Step P2: SpatialIndex visit-bounded queries & honest truncation', () => {
  it('keeps public buildSpatialIndex surface and legacy queryRectWithStats behavior 100% unchanged', () => {
    const items = Array.from({ length: 5000 }, (_, i) => ({
      minX: 0,
      maxX: 10,
      minY: 0,
      maxY: 10,
      orderKey: i,
      value: i,
    }));
    const publicIdx = buildSpatialIndex(items);
    expect(Object.keys(publicIdx).sort()).toEqual([
      'queryNearestInDirection',
      'queryRect',
      'queryRectWithStats',
      'size',
    ]);

    let legacyCalls = 0;
    const legacyRes = publicIdx.queryRectWithStats(0, 0, 10, 10, 1, () => {
      legacyCalls++;
      return false;
    });
    expect(legacyCalls).toBe(5000);
    expect(legacyRes.examined).toBe(5000);
    expect(legacyRes.nodesVisited).toBeGreaterThan(300);
    expect(legacyRes.values).toEqual([]);
    expect(legacyRes.truncated).toBe(false);
  });

  it('caps nodes, entries, and predicate calls on 5,000 fully overlapping items in queryBounded', () => {
    const items = Array.from({ length: 5000 }, (_, i) => ({
      minX: 0,
      maxX: 10,
      minY: 0,
      maxY: 10,
      orderKey: i,
      value: i,
    }));
    const idx = buildBoundedSpatialIndex(items);

    // Default visit caps (256 nodes / 384 entries / 384 predicate calls) with maxResults: 1 and false predicate
    let calls = 0;
    const bounded = idx.queryBounded(0, 0, 10, 10, {
      maxResults: 1,
      predicate: () => {
        calls++;
        return false;
      },
    });
    expect(bounded.complete).toBe(false);
    expect(bounded.reason).toBe('max-entries');
    expect(bounded.items).toEqual([]);
    expect(bounded.nodesVisited).toBeLessThanOrEqual(DEFAULT_SPATIAL_MAX_NODES);
    expect(bounded.entriesVisited).toBe(DEFAULT_SPATIAL_MAX_ENTRIES);
    expect(bounded.predicateCalls).toBe(DEFAULT_SPATIAL_MAX_PREDICATE_CALLS);
    expect(calls).toBe(DEFAULT_SPATIAL_MAX_PREDICATE_CALLS);

    // Explicit max-nodes stop
    const nodeStop = idx.queryBounded(0, 0, 10, 10, {
      maxResults: 1,
      maxNodesVisited: 5,
      predicate: () => false,
    });
    expect(nodeStop.complete).toBe(false);
    expect(nodeStop.reason).toBe('max-nodes');
    expect(nodeStop.nodesVisited).toBe(5);

    // Explicit max-predicate-calls stop (strictly tighter than maxEntriesVisited)
    let predCalls = 0;
    const predStop = idx.queryBounded(0, 0, 10, 10, {
      maxResults: 1,
      maxEntriesVisited: 200,
      maxPredicateCalls: 12,
      predicate: () => {
        predCalls++;
        return false;
      },
    });
    expect(predStop.complete).toBe(false);
    expect(predStop.reason).toBe('max-predicate-calls');
    expect(predStop.predicateCalls).toBe(12);
    expect(predCalls).toBe(12);

    // Explicit max-results stop
    const resStop = idx.queryBounded(0, 0, 10, 10, { maxResults: 3 });
    expect(resStop.complete).toBe(false);
    expect(resStop.reason).toBe('max-results');
    expect(resStop.items).toHaveLength(3);
  });

  it('handles exact N === cap vs N === cap + 1 cleanly without off-by-one errors', () => {
    const exact5 = buildBoundedSpatialIndex(
      Array.from({ length: 5 }, (_, i) => ({
        minX: 0,
        maxX: 10,
        minY: 0,
        maxY: 10,
        orderKey: i,
        value: i,
      })),
    );
    const done = exact5.queryBounded(0, 0, 10, 10, {
      maxEntriesVisited: 5,
      maxPredicateCalls: 5,
      predicate: () => false,
    });
    expect(done).toMatchObject({
      items: [],
      complete: true,
      entriesVisited: 5,
      predicateCalls: 5,
    });

    const exact6 = buildBoundedSpatialIndex(
      Array.from({ length: 6 }, (_, i) => ({
        minX: 0,
        maxX: 10,
        minY: 0,
        maxY: 10,
        orderKey: i,
        value: i,
      })),
    );
    const stoppedEntries = exact6.queryBounded(0, 0, 10, 10, {
      maxEntriesVisited: 5,
      maxPredicateCalls: 10,
      predicate: () => false,
    });
    expect(stoppedEntries).toMatchObject({
      items: [],
      complete: false,
      reason: 'max-entries',
      entriesVisited: 5,
    });

    const stoppedPred = exact6.queryBounded(0, 0, 10, 10, {
      maxEntriesVisited: 10,
      maxPredicateCalls: 5,
      predicate: () => false,
    });
    expect(stoppedPred).toMatchObject({
      items: [],
      complete: false,
      reason: 'max-predicate-calls',
      predicateCalls: 5,
    });
  });

  it('caps visits and returns incomplete (never proven null) on 5,000-overlap nearestBounded', () => {
    const items = Array.from({ length: 5000 }, (_, i) => ({
      minX: 0,
      maxX: 100,
      minY: 50,
      maxY: 70,
      orderKey: String(i).padStart(4, '0'),
      value: i,
    }));
    const idx = buildBoundedSpatialIndex(items);
    const origin = makeBoxRect(0, 0, 100, 20);

    let calls = 0;
    const res = idx.nearestBounded(origin, 'bottom', () => {
      calls++;
      return false;
    });
    expect(res.complete).toBe(false);
    expect(res.reason).toBe('max-entries');
    expect(res.best).toBeNull();
    expect(res.items).toEqual([]);
    expect(res.nodesVisited).toBeLessThanOrEqual(DEFAULT_SPATIAL_MAX_NODES);
    expect(res.entriesVisited).toBe(DEFAULT_SPATIAL_MAX_ENTRIES);
    expect(res.predicateCalls).toBe(DEFAULT_SPATIAL_MAX_PREDICATE_CALLS);
    expect(calls).toBe(DEFAULT_SPATIAL_MAX_PREDICATE_CALLS);

    // Even if a suboptimal match exists before hitting budget, incomplete must NOT claim optimality
    const partialStop = idx.nearestBounded(origin, 'bottom', (v) => v === 0, {
      maxEntriesVisited: 10,
      maxPredicateCalls: 5,
    });
    // Item 0 has orderKey '0000' (canonical minimum at gap 30), so if visited within 5 calls it IS proven optimal!
    // Conversely, if only item 4999 matches, budget expires before reaching it and must return incomplete:
    const unproven = idx.nearestBounded(origin, 'bottom', (v) => v === 4999, {
      maxEntriesVisited: 32,
    });
    expect(unproven.complete).toBe(false);
    expect(unproven.best).toBeNull();
    expect(unproven.items).toEqual([]);
    expect(partialStop.nodesVisited).toBeGreaterThan(0);
  });

  it.each([4, 8, 16, 32, 64])(
    'breaks exact equal-gap ties deterministically by canonical key in nearestBounded (capacity=%i)',
    (capacity) => {
      const idx = buildBoundedSpatialIndex(
        Array.from({ length: 64 }, (_, i) => ({
          minX: 2 * i,
          maxX: 2 * i + 2,
          minY: 50,
          maxY: 70,
          value: i,
          orderKey: i === 63 ? 'a' : `z${String(i).padStart(2, '0')}`,
        })),
        capacity,
      );
      const hit = idx.nearestBounded(makeBoxRect(0, 0, 200, 20), 'bottom', () => true);
      expect(hit.complete).toBe(true);
      expect(hit.best).toEqual({ item: 63, gap: 30 });
      expect(hit.items).toEqual([{ item: 63, gap: 30 }]);
    },
  );

  it('proves optimality in O(log N) on 5,000 equal-gap ties via canonical minOrderKey lower bound', () => {
    const idx = buildBoundedSpatialIndex(
      Array.from({ length: 5000 }, (_, i) => ({
        minX: 0,
        maxX: 100,
        minY: 50,
        maxY: 70,
        value: i,
        orderKey: i === 4321 ? 'a-winner' : `z-${String(i).padStart(4, '0')}`,
      })),
    );
    const hit = idx.nearestBounded(makeBoxRect(0, 0, 100, 20), 'bottom', () => true);
    expect(hit.complete).toBe(true);
    expect(hit.best).toEqual({ item: 4321, gap: 30 });
    expect(hit.nodesVisited).toBeLessThan(30);
    expect(hit.entriesVisited).toBeLessThan(40);
  });

  it('matches legacy queryNearestInDirection across all 4 directions on randomized layouts', () => {
    let seed = 0x1234abcd;
    const rand = (n: number) => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return Math.floor((seed / 2 ** 32) * n);
    };
    const items = Array.from({ length: 120 }, (_, i) => {
      const x = rand(600);
      const y = rand(600);
      const w = 15 + rand(60);
      const h = 15 + rand(40);
      return {
        minX: x,
        minY: y,
        maxX: x + w,
        maxY: y + h,
        orderKey: `k-${String(i).padStart(3, '0')}`,
        value: i,
      };
    });
    const idx = buildBoundedSpatialIndex(items);
    const directions = ['left', 'right', 'top', 'bottom'] as const;
    for (let q = 0; q < 40; q++) {
      const ox = rand(500);
      const oy = rand(500);
      const origin = makeBoxRect(ox, oy, ox + 50, oy + 30);
      const pred = (v: number) => (v + q) % 3 !== 0;
      for (const dir of directions) {
        const legacy = idx.queryNearestInDirection(origin, dir, pred, 140);
        const bounded = idx.nearestBounded(origin, dir, pred, {
          maxDistance: 140,
          maxNodesVisited: 2000,
          maxEntriesVisited: 2000,
          maxPredicateCalls: 2000,
        });
        expect(bounded.complete).toBe(true);
        expect(bounded.best).toEqual(legacy);
      }
    }
  });

  it('enforces shared SpatialQueryBudget across multiple queries', () => {
    const idx = buildBoundedSpatialIndex(
      Array.from({ length: 400 }, (_, i) => ({
        minX: 0,
        maxX: 20,
        minY: 50,
        maxY: 70,
        orderKey: i,
        value: i,
      })),
    );
    const budget: SpatialQueryBudget = {
      nodesRemaining: 50,
      entriesRemaining: 40,
      predicateCallsRemaining: 50,
    };
    const first = idx.queryBounded(0, 50, 20, 70, {
      maxEntriesVisited: 25,
      predicate: () => false,
      budget,
    });
    expect(first.complete).toBe(false);
    expect(first.entriesVisited).toBe(25);
    expect(budget.entriesRemaining).toBe(15);

    const second = idx.nearestBounded(makeBoxRect(0, 0, 20, 20), 'bottom', () => false, {
      budget,
    });
    expect(second.complete).toBe(false);
    expect(second.reason).toBe('max-entries');
    expect(second.entriesVisited).toBe(15);
    expect(budget.entriesRemaining).toBe(0);
  });

  it('skips T1 web-target-size-minimum cleanly when visit caps trigger (never fabricates a pass)', () => {
    // 500 overlapping controls at (100, 100): one 16x16 small target + 499 larger 30x30 targets
    // all overlapping the same point. The small target's neighborhood exceeds maxResults=128 / visit cap.
    const small = makeAtom('small-0', 100, 100, 16, 16);
    const peers = Array.from({ length: 450 }, (_, i) =>
      makeAtom(`big-${i}`, 100, 100, 32, 32),
    );
    const res = evaluateTargets(
      GUIDELINE_CATALOG['web-target-size-minimum'],
      [small, ...peers],
      VIEWPORT_RECT,
      'en',
    );
    expect(res).toEqual({ skipReason: 'candidates-truncated' });

    // Android touch-target spacing also skips cleanly when neighborhood exceeds visit cap
    const androidTargets = Array.from({ length: 450 }, (_, i) =>
      makeAtom(`a-${i}`, 100, 100, 48, 48, {
        hitRect: makeBoxRect(100, 100, 148, 148),
        boundsEvidence: { hit: 'accessibility-tree' },
      }),
    );
    const androidRes = evaluateTargets(
      GUIDELINE_CATALOG['android-touch-target-spacing'],
      androidTargets,
      VIEWPORT_RECT,
      'en',
    );
    expect(androidRes).toEqual({ skipReason: 'candidates-truncated' });
  });

  it('propagates honest truncation in spacing rules when collision or heading hits visit caps', () => {
    // 1. Collision: 2 controls sitting on top of 600 non-collision cards (all rejected by isCollisionEntry).
    const c1 = makeAtom('ctrl-1', 100, 100, 40, 30);
    const c2 = makeAtom('ctrl-2', 500, 500, 40, 30);
    const cards = Array.from({ length: 600 }, (_, i) =>
      makeAtom(`card-${i}`, 90, 90, 60, 50, { kind: 'card', subKind: 'card', tag: 'div' }),
    );
    const colRes = analyzeSpacingAndGeometry([c1, c2, ...cards], VIEWPORT, { maxAtoms: 1200 });
    expect(colRes.truncation?.candidates?.truncatedQueries).toBeGreaterThan(0);

    // 2. Heading: 1 heading above 500 stacked controls in a DIFFERENT overlay group (all rejected by isValidHeadingPeer)
    // plus a real distant block below: incomplete nearestBounded must record truncation and NOT
    // fabricate a proximity-inversion finding.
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
    expect(res.truncation?.candidates?.truncatedQueries).toBeGreaterThan(0);
    expect(res.findings.filter((f) => f.rule === 'heading-proximity-violation')).toEqual([]);

    // Blocker 6: 600 overlapping cards hitting max-entries visit cap (0 hits) must record
    // honest visitBudget telemetry (limit 384, reason 'max-entries'), NOT misleadingly only limit 96!
    expect(colRes.truncation?.candidates?.limit).toBe(DEFAULT_SPATIAL_MAX_ENTRIES);
    expect(colRes.truncation?.candidates?.visitBudget).toMatchObject({
      limit: DEFAULT_SPATIAL_MAX_ENTRIES,
      reasons: { 'max-entries': expect.any(Number) },
    });
    expect(colRes.truncation?.candidates?.visitBudget?.truncatedQueries).toBeGreaterThan(0);
  });

  it('Blocker 1: accepts plain public buildSpatialIndex in analyzeSpacingAndGeometry and guards NaN maxResults', () => {
    const a = makeAtom('a', 100, 100, 80, 30);
    const b = makeAtom('b', 120, 105, 80, 30); // overlaps a
    const h = makeAtom('h', 100, 200, 120, 30, { kind: 'heading', subKind: 'heading', tag: 'h3' });
    const upper = makeAtom('u', 100, 160, 120, 30);
    const lower = makeAtom('l', 100, 310, 120, 30);
    const atoms = [a, b, upper, h, lower];

    // Explicitly typed as the public SpatialIndex<FrameAtomIndexEntry> (no queryBounded/nearestBounded!).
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

    // NaN maxResults must return a 0-visit empty result just like a829fde.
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

    // Edge Case 2b: public queryNearestInDirection preserves exact a829fde behavior
    // (`bestGap` becomes 20 with `bestItem = null`, so the final `bestItem !== null` check returns null).
    const legacyHit = idx.queryNearestInDirection(origin, 'bottom', () => true);
    expect(legacyHit).toBeNull();

    // Blocker 2: exact unrounded float parity against a829fde corridor (`maxDistance`)
    // and acceptance (`gap <= maxDistance + 0.001`):
    // 2a. Exact unrounded `y=0..10`, `h3 y=20..30`, `top=150.001` (`gap = 120.001 <= 120.001`) -> deltaPx=110.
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

    // 2b. Public `queryNearestInDirection` (and `nearestBounded`) with `h3 y=200..230`,
    // `maxDistance=120`, single item `top=350.0005` must return `null` just like a829fde
    // because the root leaf has `minY=350.0005 > origin.bottom + maxDistance = 350`.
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

    // 2c. Exact unrounded `y=160..190`, `h3 y=200..230`, `top=350.0005`:
    // Alone (3 items in 1 leaf): reports deltaPx=110 just like a829fde.
    // With 7 distant same-column controls before & 7 after (17 items -> STR splits
    // into 2 slices where slice 1 starts at minY=350.0005 > 350): returns 0 findings
    // just like a829fde!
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

    // Confirm queryNearestInDirection and nearestBounded agree on the 17-item split index too.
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
    // 1a. External buildSpatialIndex passed as 4th arg to analyzeSpacingAndGeometry still enforces visit caps & visitBudget!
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
    expect(res.truncation?.candidates?.limit).toBe(DEFAULT_SPATIAL_MAX_ENTRIES);
    expect(res.truncation?.candidates?.visitBudget).toMatchObject({
      limit: DEFAULT_SPATIAL_MAX_ENTRIES,
      reasons: { 'max-entries': expect.any(Number) },
    });

    // 1b. Shallow copy `{ ...buildSpatialIndex(items) }` enforces `maxEntriesVisited=7` even with `maxPredicateCalls=5000`
    // and caps `minY` reads on 5,000 `[0,0,10,20]` items in `nearestSpatialBounded`!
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

    // 1c. Truly opaque foreign wrappers (fresh method closures -> miss WeakMaps):
    // BOTH `querySpatialBounded` and `nearestSpatialBounded` must refuse unbounded inner scans
    // whenever `index.size` exceeds `maxEntriesVisited`, `maxPredicateCalls`, or finite `maxNodesVisited`.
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

    // 1d. Opaque foreign wrapper with size=16 and maxEntriesVisited=7 querying [0,300,10,310]:
    // must NOT return item 15 past the 7-entry budget; must return empty items + incomplete.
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

    // 1e. Opaque foreign mock with size=100, maxNodesVisited=1, maxEntriesVisited=100:
    // must NOT invoke 100 times while claiming complete=true, nodesVisited=0; returns 0 calls + max-nodes.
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

    // 1f. Opaque foreign mock with size=100 > maxPredicateCalls=25 stops upfront with 0 calls + max-predicate-calls.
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
      () => {
        innerNearestCalls++;
        return false;
      },
      { maxEntriesVisited: 100, maxPredicateCalls: 25 },
    );
    expect(nearOut.complete).toBe(false);
    expect(nearOut.reason).toBe('max-predicate-calls');
    expect(nearOut.best).toBeNull();
    expect(innerNearestCalls).toBe(0);
    expect(mock100NearestInvocations).toBe(0);
  });
});
