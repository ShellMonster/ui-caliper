import { describe, expect, it } from 'vitest';
import {
  applyBenjaminiHochberg,
  boundConsistencyObservations,
  evaluateConsensusVotes,
  evaluateStratifiedConsensus,
  getOwnDataProp,
  isPlainDataObject,
  MAX_CONSISTENCY_OBSERVATIONS,
  readOwnArrayItem,
  readOwnDataPropStrict,
  resolveConsistencyAppKey,
  resolveConsistencyColorScheme,
  type ConsensusVoteEntry,
} from '../../../src/core/advisories/bh-consensus.js';
import {
  analyzeCrossViewConsistency,
  classifyBreakpointTier,
  createCaliperSession,
  normalizeSlotFamily,
} from '../../../src/core/advisories/consistency.js';
import type {
  CrossViewActionBarObservation,
  StandardsWorkspaceFacts,
} from '../../../src/core/advisories/types.js';

function vote(idx: number, value: string, pageKey?: string): ConsensusVoteEntry {
  return {
    templateKey: `tpl-${String(idx).padStart(2, '0')}`,
    pageKeys: [pageKey ?? `https://app.test/p-${idx}`],
    value,
  };
}

function actionObs(
  idx: number,
  overrides: Partial<CrossViewActionBarObservation> = {},
): CrossViewActionBarObservation {
  return {
    observationKind: 'action-bar',
    viewId: `v-${String(idx).padStart(2, '0')}`,
    pageKey: `https://app.test/page-${idx}`,
    surfaceKey: 'footer',
    templateKey: `https://app.test/tpl-${idx}#base`,
    appKey: 'https://app.test',
    platform: 'web',
    viewportWidth: 1280,
    colorScheme: 'light',
    direction: 'ltr',
    archetype: 'drawer-form',
    logicalSlot: 'footer-end',
    primaryLogicalSide: 'end',
    complete: true,
    atomIds: [`atom-${idx}`],
    ...overrides,
  };
}

describe('advisories bh-consensus mutation matrix: own-data guards, bounds, consensus votes, and BH step-up', () => {
  it('enforces prototype-safe own-data readers without invoking getters and bounds observations conservatively', () => {
    let getterCalled = 0;
    const objWithGetter = Object.defineProperty({ safe: 42, undef: undefined }, 'trap', {
      get() {
        getterCalled++;
        return 'boom';
      },
      enumerable: true,
    });

    expect(getOwnDataProp(objWithGetter, 'safe')).toBe(42);
    expect(getOwnDataProp(objWithGetter, 'trap')).toBeUndefined();
    expect(getOwnDataProp(objWithGetter, 'toString')).toBeUndefined();
    expect(readOwnDataPropStrict(objWithGetter, 'safe')).toEqual({ ok: true, present: true, value: 42 });
    expect(readOwnDataPropStrict(objWithGetter, 'undef')).toEqual({ ok: true, present: false, value: undefined });
    expect(readOwnDataPropStrict(objWithGetter, 'missing')).toEqual({ ok: true, present: false, value: undefined });
    expect(readOwnDataPropStrict(objWithGetter, 'trap')).toEqual({ ok: false });
    expect(readOwnDataPropStrict(objWithGetter, 'toString')).toEqual({ ok: false });
    expect(getterCalled).toBe(0);

    // readOwnArrayItem rejects holes & index getters
    const sparse = new Array<number>(3);
    sparse[0] = 10;
    Object.defineProperty(sparse, '2', {
      get() {
        getterCalled++;
        return 99;
      },
    });
    expect(readOwnArrayItem(sparse, 0)).toEqual({ ok: true, value: 10 });
    expect(readOwnArrayItem(sparse, 1)).toEqual({ ok: false });
    expect(readOwnArrayItem(sparse, 2)).toEqual({ ok: false });
    expect(getterCalled).toBe(0);

    // isPlainDataObject
    expect(isPlainDataObject({})).toBe(true);
    expect(isPlainDataObject(Object.create(null))).toBe(true);
    expect(isPlainDataObject(null)).toBe(false);
    expect(isPlainDataObject([])).toBe(false);
    expect(isPlainDataObject(new Date())).toBe(false);

    // boundConsistencyObservations exact boundary: <= cap passes; > cap abstains order-independently
    expect(MAX_CONSISTENCY_OBSERVATIONS).toBe(100_000);
    const exact = boundConsistencyObservations([1, 2, 3, 4], 4);
    expect(exact).toEqual({ items: [1, 2, 3, 4], totalInput: 4, truncated: false, truncatedCount: 0 });
    const over = boundConsistencyObservations([1, 2, 3, 4, 5], 4);
    expect(over).toEqual({ items: [], totalInput: 5, truncated: true, truncatedCount: 1 });
  });

  it('covers all 6 evaluateConsensusVotes skip reasons, consistent, candidate, and dynamic vs explicit clusterCap', () => {
    const baseOpts = {
      uncertaintyCount: 0,
      untemplatedCount: 0,
      minTemplates: 10,
      minDistinctPages: 2,
      minConsensusRatio: 0.9,
      explicitMaxOutlierCluster: false,
      maxOutlierClusterCount: 2,
    };

    // 1. missing-template-key
    expect(evaluateConsensusVotes({ ...baseOpts, templateVotes: [], untemplatedCount: 3 })).toMatchObject({
      status: 'skipped',
      skipReason: 'missing-template-key',
    });

    // 2. insufficient-templates (totalDenominator < minTemplates OR measuredTemplates < 2)
    expect(evaluateConsensusVotes({ ...baseOpts, templateVotes: [vote(1, 'A')], uncertaintyCount: 12 })).toMatchObject({
      status: 'skipped',
      skipReason: 'insufficient-templates',
    });
    expect(evaluateConsensusVotes({ ...baseOpts, templateVotes: Array.from({ length: 9 }, (_, i) => vote(i, 'A')) })).toMatchObject({
      status: 'skipped',
      skipReason: 'insufficient-templates',
    });

    // 3. insufficient-distinct-pages
    const samePageVotes = Array.from({ length: 10 }, (_, i) => vote(i, 'A', 'https://app.test/same'));
    expect(evaluateConsensusVotes({ ...baseOpts, templateVotes: samePageVotes, minDistinctPages: 2 })).toMatchObject({
      status: 'skipped',
      skipReason: 'insufficient-distinct-pages',
    });

    // 4. consistent (1 value, 0 uncertainty)
    const allA = Array.from({ length: 10 }, (_, i) => vote(i, 'A'));
    expect(evaluateConsensusVotes({ ...baseOpts, templateVotes: allA })).toMatchObject({
      status: 'consistent',
      consensusValue: 'A',
      consensusCount: 10,
      consensusRatio: 1,
    });

    // 5. below-consensus-ratio (8/10 = 0.80 < 0.90)
    const eightTwo = [...Array.from({ length: 8 }, (_, i) => vote(i, 'A')), vote(8, 'B'), vote(9, 'B')];
    expect(evaluateConsensusVotes({ ...baseOpts, templateVotes: eightTwo })).toMatchObject({
      status: 'skipped',
      skipReason: 'below-consensus-ratio',
    });

    // 6. diluted-by-uncertainty (1 value 'A' x 10, plus 1 uncertainty -> ratio 10/11 = 0.909 >= 0.9, 0 outliers)
    expect(evaluateConsensusVotes({ ...baseOpts, templateVotes: allA, uncertaintyCount: 1 })).toMatchObject({
      status: 'skipped',
      skipReason: 'diluted-by-uncertainty',
    });

    // 7. bimodal-subpattern vs dynamic 10% cap:
    // 30 templates: 27 'A' + 3 'B' (ratio = 27/30 = 0.90).
    // With explicitMaxOutlierCluster: true & maxOutlierClusterCount: 2 -> clusterCap = 2 -> 3 'B' skipped as bimodal-subpattern!
    // With explicitMaxOutlierCluster: false -> clusterCap = max(2, floor(30*0.1)) = 3 -> candidate!
    const thirtyVotes = [
      ...Array.from({ length: 27 }, (_, i) => vote(i, 'A')),
      vote(27, 'B'),
      vote(28, 'B'),
      vote(29, 'B'),
    ];
    expect(evaluateConsensusVotes({ ...baseOpts, templateVotes: thirtyVotes, explicitMaxOutlierCluster: true })).toMatchObject({
      status: 'skipped',
      skipReason: 'bimodal-subpattern',
    });
    const dynamicHit = evaluateConsensusVotes({ ...baseOpts, templateVotes: thirtyVotes, explicitMaxOutlierCluster: false });
    expect(dynamicHit.status).toBe('candidate');
    if (dynamicHit.status !== 'candidate') throw new Error('Expected candidate outcome');
    expect(dynamicHit.outlierEntries).toHaveLength(1);
    expect(dynamicHit.outlierEntries[0].value).toBe('B');
    expect(dynamicHit.outlierEntries[0].templates).toHaveLength(3);
  });

  it('validates applyBenjaminiHochberg step-up math, runningMin monotonicity, guard toggle, and error guards', () => {
    expect(applyBenjaminiHochberg([], 0.05)).toEqual([]);
    expect(() => applyBenjaminiHochberg([{ bucketKey: 'a', pValue: 0.01 }], 0)).toThrow(RangeError);
    expect(() => applyBenjaminiHochberg([{ bucketKey: 'a', pValue: 0.01 }], 1.01)).toThrow(RangeError);
    expect(() => applyBenjaminiHochberg([{ bucketKey: 'a', pValue: 0.01 }], Number.NaN)).toThrow(RangeError);

    // Sparse array throws TypeError
    const sparseBuckets = new Array<{ bucketKey: string; pValue: number }>(1);
    expect(() => applyBenjaminiHochberg(sparseBuckets, 0.05)).toThrow(TypeError);

    // 4 buckets with raw p-values [0.005, 0.02, 0.018, 0.8]:
    // Sorted ranks: (1: 0.005 -> 0.02), (2: 0.018 -> 0.036), (3: 0.02 -> 0.02667 -> pulls rank 2 down to 0.02667!), (4: 0.8 -> 0.8)
    const guarded = applyBenjaminiHochberg(
      [
        { bucketKey: 'k0', pValue: 0.005 },
        { bucketKey: 'k1', pValue: 0.02 },
        { bucketKey: 'k2', pValue: 0.018 },
        { bucketKey: 'k3', pValue: 0.8 },
      ],
      0.03,
      true,
    );
    expect(guarded[0].bhAdjustedPValue).toBeCloseTo(0.02, 10);
    expect(guarded[0].significant).toBe(true);
    expect(guarded[2].bhAdjustedPValue).toBeCloseTo(0.0266666667, 8);
    expect(guarded[2].significant).toBe(true);
    expect(guarded[1].bhAdjustedPValue).toBeCloseTo(0.0266666667, 8);
    expect(guarded[1].significant).toBe(true);
    expect(guarded[3].bhAdjustedPValue).toBeCloseTo(0.8, 10);
    expect(guarded[3].significant).toBe(false);

    // With applyMultipleTestingGuard = false, raw p <= alpha decides significance even if bhAdjusted > alpha
    const unguarded = applyBenjaminiHochberg(
      [
        { bucketKey: 'a', pValue: 0.04 },
        { bucketKey: 'b', pValue: 0.5 },
        { bucketKey: 'c', pValue: 0.6 },
        { bucketKey: 'd', pValue: 0.7 },
      ],
      0.05,
      false,
    );
    expect(unguarded[0].bhAdjustedPValue).toBeCloseTo(0.16, 10);
    expect(unguarded[0].significant).toBe(true);
  });

  it('resolves appKey/colorScheme, records conflicts in evaluateStratifiedConsensus, and exercises CaliperSession', () => {
    expect(resolveConsistencyAppKey(' custom ', 'https://a.test/x')).toBe('custom');
    expect(resolveConsistencyAppKey(undefined, 'HTTPS://App.Test/x')).toBe('https://app.test');
    expect(resolveConsistencyAppKey(undefined, '/relative/path')).toBe('default');

    expect(resolveConsistencyColorScheme('dark', 'light')).toBe('dark');
    expect(resolveConsistencyColorScheme('unknown', 'light')).toBe('light');
    expect(resolveConsistencyColorScheme(undefined, 'no-preference')).toBe('unknown');

    expect(classifyBreakpointTier(599)).toBe('compact');
    expect(classifyBreakpointTier(600)).toBe('medium');
    expect(classifyBreakpointTier(1023)).toBe('medium');
    expect(classifyBreakpointTier(1024)).toBe('expanded');

    expect(normalizeSlotFamily('footer-end')).toBe('any-footer-end');
    expect(normalizeSlotFamily('sticky-footer-end')).toBe('any-footer-end');
    expect(normalizeSlotFamily('footer-start')).toBe('any-footer-start');
    expect(normalizeSlotFamily('sticky-footer-start')).toBe('any-footer-start');
    expect(normalizeSlotFamily('header-end')).toBe('header-end');

    // Action-bar session with 11 footer-end templates + 1 footer-start outlier + 1 templateKey conflict + 1 detail-drawer (non-votable)
    const session = createCaliperSession();
    for (let i = 0; i < 11; i++) {
      session.recordObservation(actionObs(i, { logicalSlot: i % 2 === 0 ? 'footer-end' : 'sticky-footer-end' }));
    }
    session.recordObservation(actionObs(50, { logicalSlot: 'footer-start', primaryLogicalSide: 'start' }));
    // Conflicting templateKey on same (pageKey, surfaceKey)
    session.recordObservation(actionObs(60, { pageKey: 'https://app.test/conflict', templateKey: 'tpl-A' }));
    session.recordObservation(actionObs(61, { pageKey: 'https://app.test/conflict', templateKey: 'tpl-B' }));
    // Non-votable detail-drawer via recordFromWorkspaceFacts
    const ws: StandardsWorkspaceFacts = {
      hasDockedPrimarySidebar: true,
      measuredTableRowCount: 6,
      formControlRatio: 0.4,
      heroEvidenceScore: 0,
      totalInteractiveCount: 12,
      peerFilterGroups: [],
      kpiGrids: [],
      desktopPrimaryNavEllipsis: [],
      actionBars: [
        {
          containerId: 'detail-1',
          containerKind: 'drawer',
          archetype: 'detail-drawer',
          direction: 'ltr',
          physicalSlot: 'footer-right',
          logicalSlot: 'footer-end',
          primaryPhysicalSide: 'right',
          primaryLogicalSide: 'end',
          buttonCount: 2,
          atomIds: ['d-1', 'd-2'],
        },
      ],
      formLabelGroups: [],
      truncated: false,
      nodesVisited: 20,
    };
    expect(
      session.recordFromWorkspaceFacts(
        {
          viewId: 'ws-v1',
          pageKey: 'https://app.test/detail',
          platform: 'web',
          viewportWidth: 1280,
          templateKey: 'tpl-detail',
        },
        ws,
      ),
    ).toBe(1);
    expect(session.getObservations()).toHaveLength(15);

    const res = session.analyze({ lang: 'zh' });
    expect(res.affectsScore).toBe(false);
    expect(res.affectsGate).toBe(false);
    expect(res.conflicts.some((c) => c.trait === 'templateKey')).toBe(true);
    // 11 any-footer-end vs 1 any-footer-start + 1 conflict -> denominator 13, 11/13 = 0.846 < 0.90 -> skipped!
    // Re-analyze with minConsensusRatio: 0.80 -> emits both slot & primarySide advisories!
    const res80 = analyzeCrossViewConsistency(session.getObservations(), {
      minConsensusRatio: 0.8,
      lang: 'zh',
    });
    expect(res80.advisories).toHaveLength(2);
    expect(res80.advisories.every((a) => a.affectsScore === false && a.affectsGate === false)).toBe(true);

    // Direct evaluateStratifiedConsensus with conflicting values across two pages of same template
    const strat = evaluateStratifiedConsensus(
      [
        { p: 'p1', s: 's1', tpl: 'shared-tpl', v: 'v1', val: '14' },
        { p: 'p2', s: 's1', tpl: 'shared-tpl', v: 'v2', val: '16' },
      ],
      {
        getStratum: () => ({ key: 's', meta: 'm' }),
        getPageKey: (o) => o.p,
        getSurfaceKey: (o) => o.s,
        getTemplateKey: (o) => o.tpl,
        getViewId: (o) => o.v,
        isIncomplete: () => false,
        traits: ['fontSize'] as const,
        primaryTemplateCountTrait: 'fontSize',
        getTraitBucketKey: (k, t) => `${k}:${t}`,
        getConflictTrait: (t) => t,
        extractTraitValue: (o) => o.val,
        minTemplates: 2,
        minDistinctPages: 1,
        minConsensusRatio: 0.8,
        explicitMaxOutlierCluster: false,
        maxOutlierClusterCount: 1,
      },
    );
    expect(strat.conflicts).toHaveLength(1);
    expect(strat.conflicts[0].canonicalKey).toBe('template:shared-tpl');
    expect(strat.buckets[0].conflictCount).toBe(1);
  });

  it('kills exact boundary mutants in evaluateConsensusVotes, applyBenjaminiHochberg, and same-instance trait conflict', () => {
    // M-015: templateVotes=[] with untemplatedCount=0 -> 'insufficient-templates' (NOT 'missing-template-key'!)
    expect(
      evaluateConsensusVotes({
        templateVotes: [],
        uncertaintyCount: 0,
        untemplatedCount: 0,
        minTemplates: 2,
        minDistinctPages: 1,
        minConsensusRatio: 0.9,
        explicitMaxOutlierCluster: false,
        maxOutlierClusterCount: 1,
      }),
    ).toMatchObject({ status: 'skipped', skipReason: 'insufficient-templates' });

    // M-018, M-019, M-022: exact measuredTemplates === 2 & distinctPageSet.size === minDistinctPages (2) -> consistent!
    expect(
      evaluateConsensusVotes({
        templateVotes: [vote(1, 'A', 'https://app.test/p1'), vote(2, 'A', 'https://app.test/p2')],
        uncertaintyCount: 0,
        untemplatedCount: 0,
        minTemplates: 2,
        minDistinctPages: 2,
        minConsensusRatio: 0.9,
        explicitMaxOutlierCluster: false,
        maxOutlierClusterCount: 1,
      }),
    ).toMatchObject({ status: 'consistent', consensusValue: 'A', consensusCount: 2 });

    // M-029: exact alpha === 1 is valid and does NOT throw; M-034: exact bhAdjustedPValue === alpha is significant!
    const atAlphaOne = applyBenjaminiHochberg([{ bucketKey: 'b1', pValue: 0.5 }], 1);
    expect(atAlphaOne).toEqual([{ bucketKey: 'b1', pValue: 0.5, bhAdjustedPValue: 0.5, significant: true }]);

    const atExactAlpha = applyBenjaminiHochberg([{ bucketKey: 'b1', pValue: 0.05 }], 0.05);
    expect(atExactAlpha[0].bhAdjustedPValue).toBe(0.05);
    expect(atExactAlpha[0].significant).toBe(true);

    // M-040: two observations on the SAME (pageKey, surfaceKey) with 2 distinct values -> conflictCount=1
    const sameInstConflict = evaluateStratifiedConsensus(
      [
        { p: 'p1', s: 's1', tpl: 'tpl-1', v: 'v1', val: '14' },
        { p: 'p1', s: 's1', tpl: 'tpl-1', v: 'v2', val: '16' },
      ],
      {
        getStratum: () => ({ key: 's', meta: 'm' }),
        getPageKey: (o) => o.p,
        getSurfaceKey: (o) => o.s,
        getTemplateKey: (o) => o.tpl,
        getViewId: (o) => o.v,
        isIncomplete: () => false,
        traits: ['fontSize'] as const,
        primaryTemplateCountTrait: 'fontSize',
        getTraitBucketKey: (k, t) => `${k}:${t}`,
        getConflictTrait: (t) => t,
        extractTraitValue: (o) => o.val,
        minTemplates: 2,
        minDistinctPages: 1,
        minConsensusRatio: 0.8,
        explicitMaxOutlierCluster: false,
        maxOutlierClusterCount: 1,
      },
    );
    expect(sameInstConflict.conflicts).toHaveLength(1);
    expect(sameInstConflict.conflicts[0].values).toEqual(['14', '16']);
    expect(sameInstConflict.buckets[0].conflictCount).toBe(1);
  });
});
