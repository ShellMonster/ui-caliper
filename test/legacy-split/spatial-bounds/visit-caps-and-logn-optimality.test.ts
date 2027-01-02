import { describe, expect, it } from 'vitest';
import { makeBoxRect } from '../../../src/core/geometry.js';
import { GUIDELINE_CATALOG } from '../../../src/core/guideline-catalog.js';
import {
  buildBoundedSpatialIndex,
  buildSpatialIndex,
  DEFAULT_SPATIAL_MAX_ENTRIES,
  DEFAULT_SPATIAL_MAX_NODES,
  DEFAULT_SPATIAL_MAX_PREDICATE_CALLS,
  type SpatialQueryBudget,
} from '../../../src/core/spatial-index.js';
import { evaluateTargets } from '../../../src/core/target-guidelines.js';
import type { VisualAtom } from '../../../src/core/types/atom.js';

const VIEWPORT_RECT = makeBoxRect(0, 0, 1440, 900);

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

describe('Step P2: SpatialIndex visit-bounded queries & O(log N) optimality', () => {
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

    const nodeStop = idx.queryBounded(0, 0, 10, 10, {
      maxResults: 1,
      maxNodesVisited: 5,
      predicate: () => false,
    });
    expect(nodeStop.complete).toBe(false);
    expect(nodeStop.reason).toBe('max-nodes');
    expect(nodeStop.nodesVisited).toBe(5);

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

    const partialStop = idx.nearestBounded(origin, 'bottom', (v) => v === 0, {
      maxEntriesVisited: 10,
      maxPredicateCalls: 5,
    });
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
});
