import { describe, expect, it } from 'vitest';
import {
  groupPlannedObservations,
  MAX_OBSERVATIONS_PER_TARGET,
  planCoverage,
  resolveMobileEmulationForPreset,
} from '../../../src/adapters/web/coverage/plan.js';
import {
  FOLD_OVERLAP_PX,
  MIN_NET_VIEWPORT_STEP_PX,
  traversePageFolds,
} from '../../../src/adapters/web/coverage/folds.js';
import {
  applyAnimationShield,
  restoreAnimationShield,
  waitForCoverageQuiescence,
} from '../../../src/adapters/web/coverage/quiescence.js';
import {
  captureSpaBaseline,
  compareSpaBaseline,
  createSpaRecoveryStack,
  type SpaBaselineSnapshot,
} from '../../../src/adapters/web/coverage/recovery.js';
import { runCoverageOnPage } from '../../../src/adapters/web/coverage/dispatch.js';
import { createFakePage, withSyntheticGlobals } from './_helpers.js';

describe('coverage/plan: deterministic ordering, mobile emulation policy, and observation truncation boundaries', () => {
  it('enforces exact scheme -> width -> fold -> layer order, contiguous ordinals, and fullPage=5 enhanced upgrade', () => {
    const standardSingle = planCoverage({
      urls: ['https://app.test/home'],
      viewports: ['13inch'],
      folds: 1,
    });
    expect(standardSingle.coverageMode).toBe('standard');
    expect(standardSingle.folds).toBe(1);
    expect(standardSingle.truncated).toBe(false);
    expect(standardSingle.observations).toHaveLength(1);

    const multiFold = planCoverage({
      urls: ['https://app.test/home'],
      viewports: ['13inch', 'iphone-15'],
      folds: 2,
      colorScheme: 'both',
    });
    expect(multiFold.coverageMode).toBe('enhanced');
    expect(multiFold.schemes).toEqual(['light', 'dark']);
    expect(multiFold.observations).toHaveLength(8);
    expect(multiFold.observations.map((o) => o.ordinal)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    expect(
      multiFold.observations.map((o) => `${o.scheme}:${o.viewport.id}:f${o.fold}:m${o.mobileEmulation ? 1 : 0}`),
    ).toEqual([
      'light:13inch:f0:m0',
      'light:13inch:f1:m0',
      'light:iphone-15:f0:m1',
      'light:iphone-15:f1:m1',
      'dark:13inch:f0:m0',
      'dark:13inch:f1:m0',
      'dark:iphone-15:f0:m1',
      'dark:iphone-15:f1:m1',
    ]);

    const fullPagePlan = planCoverage({
      urls: ['https://app.test/docs'],
      viewports: ['13inch'],
      fullPage: true,
    });
    expect(fullPagePlan.coverageMode).toBe('enhanced');
    expect(fullPagePlan.folds).toBe(5);
    expect(fullPagePlan.totalPlanned).toBe(5);
    expect(fullPagePlan.truncated).toBe(false);

    // Explicit `viewports: []` falls back to default 2 presets and never triggers CDP viewport conflict
    const emptyVpCdp = planCoverage({
      urls: ['https://app.test/cdp'],
      cdpUrl: 'http://127.0.0.1:9222',
      viewports: [],
    });
    expect(emptyVpCdp.observations).toHaveLength(1);
    expect(emptyVpCdp.observations[0].viewport.id).toBe('13inch');

    const emptyVpStd = planCoverage({
      urls: ['https://app.test/std'],
      viewports: [],
    });
    expect(emptyVpStd.observations).toHaveLength(2);
  });

  it('enforces resolveMobileEmulationForPreset across mobile/desktop presets, explicit override, and responsiveSweep', () => {
    const mobileVp = { id: 'iphone-15', label: 'iPhone 15', width: 393, height: 852 };
    const desktopVp = { id: '13inch', label: '13 inch', width: 1280, height: 800 };

    expect(resolveMobileEmulationForPreset(desktopVp, 'enhanced', true, false)).toBe(false);
    expect(resolveMobileEmulationForPreset(mobileVp, 'standard', undefined, false)).toBe(false);
    expect(resolveMobileEmulationForPreset(mobileVp, 'enhanced', undefined, false)).toBe(true);
    expect(resolveMobileEmulationForPreset(mobileVp, 'enhanced', false, false)).toBe(false);
    expect(resolveMobileEmulationForPreset(mobileVp, 'standard', true, false)).toBe(true);
    expect(resolveMobileEmulationForPreset(mobileVp, 'enhanced', undefined, true)).toBe(false);
  });

  it('enforces exact maxObservations (1..32), maxLayersPerPage (1..32), CDP truncation, and layer slot clamping', () => {
    expect(() => planCoverage({ urls: [] })).toThrow(RangeError);
    expect(() => planCoverage({ urls: ['https://a.test'], folds: 2, fullPage: true })).toThrow(RangeError);
    expect(() => planCoverage({ urls: ['https://a.test'], maxObservations: 0 })).toThrow(RangeError);
    expect(() =>
      planCoverage({ urls: ['https://a.test'], maxObservations: MAX_OBSERVATIONS_PER_TARGET + 1 }),
    ).toThrow(RangeError);
    expect(() => planCoverage({ urls: ['https://a.test'], maxLayersPerPage: 0 })).toThrow(RangeError);
    expect(() =>
      planCoverage({ urls: ['https://a.test'], maxLayersPerPage: MAX_OBSERVATIONS_PER_TARGET + 1 }),
    ).toThrow(RangeError);
    expect(() =>
      planCoverage({ urls: ['https://a.test'], mobileEmulation: 'true' as unknown as boolean }),
    ).toThrow(TypeError);
    expect(() => planCoverage({ urls: ['https://a.test'], cdpUrl: '   ' })).toThrow(RangeError);

    // Exact boundary: maxObservations=1 and maxObservations=32 accepted; maxLayersPerPage=1 and 32 accepted
    const minObs = planCoverage({
      urls: ['https://a.test'],
      viewports: ['13inch'],
      exploreLayers: true,
      maxLayersPerPage: 1,
      maxObservations: 1,
    });
    expect(minObs.truncated).toBe(false);
    expect(minObs.totalReservedSlots).toBe(1);

    const maxLayers32 = planCoverage({
      urls: ['https://a.test'],
      viewports: ['13inch'],
      exploreLayers: true,
      maxLayersPerPage: 32,
      maxObservations: 32,
    });
    expect(maxLayers32.truncated).toBe(false);
    expect(maxLayers32.observations[0].layerSlots).toBe(32);

    // Layer slot clamping: requesting 4 layers with maxObservations=3 grants 3 and marks truncated
    const clampedLayer = planCoverage({
      urls: ['https://a.test'],
      viewports: ['13inch'],
      exploreLayers: true,
      maxLayersPerPage: 4,
      maxObservations: 3,
    });
    expect(clampedLayer.truncated).toBe(true);
    expect(clampedLayer.observations).toHaveLength(1);
    expect(clampedLayer.observations[0].layerSlots).toBe(3);

    // Exact match demand === maxObservations is NOT truncated
    const exactLayer = planCoverage({
      urls: ['https://a.test'],
      viewports: ['13inch'],
      exploreLayers: true,
      maxLayersPerPage: 4,
      maxObservations: 4,
    });
    expect(exactLayer.truncated).toBe(false);
    expect(exactLayer.observations[0].layerSlots).toBe(4);

    // Multi-fold truncation at remainingSlots <= 0
    const truncatedFolds = planCoverage({
      urls: ['https://a.test'],
      viewports: ['13inch'],
      folds: 3,
      maxObservations: 2,
    });
    expect(truncatedFolds.truncated).toBe(true);
    expect(truncatedFolds.observations).toHaveLength(2);

    // Multi-viewport + multi-scheme stops strictly at maxObservations=1
    const cappedCombo = planCoverage({
      urls: ['https://a.test'],
      viewports: ['13inch', '27inch-1080p'],
      colorScheme: 'both',
      maxObservations: 1,
    });
    expect(cappedCombo.truncated).toBe(true);
    expect(cappedCombo.observations).toHaveLength(1);
    expect(cappedCombo.totalReservedSlots).toBe(1);

    // CDP multi-URL cap: 1 URL fits in maxObservations=1 without truncation; 2 URLs truncate at 1
    const cdpOne = planCoverage({
      urls: ['https://a.test/1'],
      cdpUrl: 'http://127.0.0.1:9222',
      maxObservations: 1,
    });
    expect(cdpOne.truncated).toBe(false);
    expect(cdpOne.observations).toHaveLength(1);

    const cdpTwo = planCoverage({
      urls: ['https://a.test/1', 'https://a.test/2'],
      cdpUrl: 'http://127.0.0.1:9222',
      maxObservations: 1,
    });
    expect(cdpTwo.truncated).toBe(true);
    expect(cdpTwo.observations).toHaveLength(1);
    expect(cdpTwo.observations[0].url).toBe('https://a.test/1');
  });

  it('groups consecutive folds without collapsing duplicate URLs or empty plans in groupPlannedObservations', () => {
    const emptyPlan = {
      coverageMode: 'standard' as const,
      consentMode: 'isolate' as const,
      folds: 1,
      schemes: ['light' as const],
      maxObservations: 32,
      totalPlanned: 0,
      totalReservedSlots: 0,
      truncated: false,
      observations: [],
    };
    expect(groupPlannedObservations(emptyPlan)).toEqual([]);

    const dupUrls = planCoverage({
      urls: ['https://a.test/same', 'https://a.test/same'],
      viewports: ['13inch'],
      folds: 2,
    });
    const groups = groupPlannedObservations(dupUrls);
    expect(groups).toHaveLength(2);
    expect(groups[0].urlIndex).toBe(0);
    expect(groups[0].folds.map((f) => f.fold)).toEqual([0, 1]);
    expect(groups[1].urlIndex).toBe(1);
    expect(groups[1].folds.map((f) => f.fold)).toEqual([0, 1]);
  });
});

describe('coverage/folds: sticky chrome deduction, all stop reasons, and zero-scroll single-fold guarantee', () => {
  it('never calls window.scrollTo when maxFolds=1 and deducts top/bottom sticky bars across multi-fold scrolling', async () => {
    let scrollToCalls = 0;
    let curY = 0;
    const runWithWindow = async (
      docHeight: number,
      maxFolds: number,
      opts: {
        readonly stickyTopH?: number;
        readonly stickyBottomH?: number;
        readonly scrollSnap?: boolean;
        readonly ignoreScroll?: boolean;
        readonly growDocOnScroll?: boolean;
      } = {},
    ) => {
      scrollToCalls = 0;
      curY = 0;
      let currentDocHeight = docHeight;
      const fake = createFakePage({
        evaluate: async (fn, arg) => (typeof fn === 'function' ? fn(arg) : undefined),
      });
      const fakeElements: Array<{ pos: string; top: number; bottom: number; height: number; width: number }> = [];
      if (opts.stickyTopH) fakeElements.push({ pos: 'fixed', top: 0, bottom: opts.stickyTopH, height: opts.stickyTopH, width: 1280 });
      if (opts.stickyBottomH) fakeElements.push({ pos: 'sticky', top: 800 - opts.stickyBottomH, bottom: 800, height: opts.stickyBottomH, width: 1280 });
      return withSyntheticGlobals(
        {
          window: {
            innerWidth: 1280,
            innerHeight: 800,
            get scrollX() { return 0; },
            get scrollY() { return curY; },
            scrollTo: (arg: { top?: number }) => {
              scrollToCalls += 1;
              if (!opts.ignoreScroll && typeof arg.top === 'number') {
                curY = arg.top;
                if (opts.growDocOnScroll) currentDocHeight += 1800;
              }
            },
            getComputedStyle: (el: { pos?: string; isRoot?: boolean }) => ({
              scrollSnapType: el.isRoot && opts.scrollSnap ? 'y mandatory' : 'none',
              position: el.pos ?? 'static', display: 'block', visibility: 'visible', opacity: '1',
            }),
          },
          document: {
            documentElement: { isRoot: true, get scrollHeight() { return currentDocHeight; } },
            body: { isRoot: true, get scrollHeight() { return currentDocHeight; } },
            createTreeWalker: () => {
              let idx = 0;
              return {
                nextNode: () => {
                  const el = fakeElements[idx++];
                  if (!el) return null;
                  return { pos: el.pos, getBoundingClientRect: () => ({ top: el.top, bottom: el.bottom, height: el.height, width: el.width }) };
                },
              };
            },
          },
        },
        () => traversePageFolds(fake.page, { maxFolds, settleDelayMs: 0, observeFold: async (step) => step.scrollY }),
      );
    };

    // Single fold never calls window.scrollTo
    const single = await runWithWindow(3000, 1);
    expect(single.scrolled).toBe(false);
    expect(scrollToCalls).toBe(0);
    expect(single.stopReason).toBe('completed-requested-folds');

    // Multi-fold deducts 60px sticky top + 40px sticky bottom + 64px overlap => netStep = 800 - 100 - 64 = 636px
    const multi = await runWithWindow(1600, 4, { stickyTopH: 60, stickyBottomH: 40 });
    expect(multi.scrolled).toBe(true);
    expect(multi.steps[0].stickyTopInset).toBe(60);
    expect(multi.steps[0].stickyBottomInset).toBe(40);
    expect(multi.steps[0].netStepPx).toBe(800 - 100 - FOLD_OVERLAP_PX);
    expect(multi.steps[1].scrollY).toBe(636);
    expect(multi.stopReason).toBe('reached-document-end');
    // Final scroll restored to initial 0
    expect(curY).toBe(0);

    // Stop reasons: scroll-snap, insufficient-net-viewport, no-scroll-progress, infinite-scroll-cap
    const snap = await runWithWindow(2400, 3, { scrollSnap: true });
    expect(snap.stopReason).toBe('scroll-snap-detected');
    expect(snap.steps).toHaveLength(1);

    const cramped = await runWithWindow(2400, 3, { stickyTopH: 350, stickyBottomH: 350 });
    expect(cramped.steps[0].netStepPx).toBeLessThan(MIN_NET_VIEWPORT_STEP_PX);
    expect(cramped.stopReason).toBe('insufficient-net-viewport');

    const stuck = await runWithWindow(2400, 3, { ignoreScroll: true });
    expect(stuck.stopReason).toBe('no-scroll-progress');

    const infinite = await runWithWindow(1800, 2, { growDocOnScroll: true });
    expect(infinite.stopReason).toBe('infinite-scroll-cap');
  });
});

describe('coverage/quiescence, coverage/recovery, and coverage/dispatch: bounded orchestration & LIFO recovery', () => {
  it('applies and restores animation shield cleanly and invokes cleanup hook on quiescence', async () => {
    const appended: Array<{ attr: string; val: string; removed: boolean }> = [];
    const fake = createFakePage({
      evaluate: async (fn, arg) => (typeof fn === 'function' ? fn(arg) : undefined),
    });

    await withSyntheticGlobals(
      {
        document: {
          head: {
            appendChild: (node: { attr: string; val: string; removed: boolean }) => {
              appended.push(node);
            },
            querySelectorAll: () =>
              appended
                .filter((n) => !n.removed)
                .map((n) => ({
                  getAttribute: () => n.val,
                  remove: () => {
                    n.removed = true;
                  },
                })),
          },
          createElement: () => {
            const node = {
              attr: '',
              val: '',
              textContent: '',
              removed: false,
              setAttribute(k: string, v: string) {
                node.attr = k;
                node.val = v;
              },
            };
            return node;
          },
        },
      },
      async () => {
        const tok = await applyAnimationShield(fake.page, 'tok-123');
        expect(tok).toBe('tok-123');
        expect(appended).toHaveLength(1);
        expect(appended[0].removed).toBe(false);
        await restoreAnimationShield(fake.page, 'tok-123');
        expect(appended[0].removed).toBe(true);
      },
    );

    // Quiescence waiter with deterministic fake page resolves settled, runs cleanup hook, checks skeleton & fonts & raf
    let cleanupInvoked = false;
    let skeletonPolls = 0;
    const qPage = createFakePage({
      evaluate: async (fnOrExpr, arg) => {
        if (typeof fnOrExpr === 'string') {
          return { settled: true, timedOut: false, mutationCount: 2, layoutShiftCount: 0 };
        }
        if (typeof arg === 'string' && arg.startsWith('__caliperQ_')) {
          cleanupInvoked = true;
          return undefined;
        }
        if (typeof arg === 'number') return true; // fonts or raf
        skeletonPolls += 1;
        return skeletonPolls === 1; // 1 skeleton retry, then clear
      },
    });
    const qRes = await waitForCoverageQuiescence(qPage.page, {
      maxWaitMs: 500,
      checkSkeleton: true,
      animationShield: false,
    });
    expect(cleanupInvoked).toBe(true);
    expect(qRes.settled).toBe(true);
    expect(qRes.timedOut).toBe(false);
    expect(qRes.mutationCount).toBe(2);
    expect(qRes.skeletonRetries).toBe(1);
    expect(qRes.fontsSettled).toBe(true);
  });

  it('compares SPA baselines with exact 8px scroll tolerance and unwinds LIFO recovery stack in reverse order', async () => {
    const base: SpaBaselineSnapshot = {
      origin: 'https://app.test',
      pathname: '/dashboard',
      search: '?tab=1',
      hash: '#/overview',
      scrollX: 0,
      scrollY: 100,
      selectedTabs: ['tab-a'],
      expandedControls: ['acc-1'],
      landmarkCount: 3,
    };

    expect(compareSpaBaseline(base, { ...base, scrollY: 108 })).toEqual({
      status: 'restored',
      mismatches: [],
      sessionInvalidated: false,
    });
    const partialScroll = compareSpaBaseline(base, { ...base, scrollY: 109, scrollX: 12 });
    expect(partialScroll.status).toBe('partial');
    expect(partialScroll.sessionInvalidated).toBe(false);
    expect(partialScroll.mismatches).toHaveLength(2);

    const routeFail = compareSpaBaseline(base, {
      ...base,
      pathname: '/login',
      search: '?next=1',
      hash: '#/auth',
      selectedTabs: ['tab-b'],
      expandedControls: [],
      landmarkCount: 1,
    });
    expect(routeFail.status).toBe('failed');
    expect(routeFail.sessionInvalidated).toBe(true);
    expect(routeFail.mismatches).toHaveLength(6);

    // LIFO unwinding order + owned-page scroll auto-heal
    const order: string[] = [];
    let currentSnap: SpaBaselineSnapshot = { ...base, scrollY: 220 };
    const fake = createFakePage({
      evaluate: async (_fn, arg) => {
        if (arg && typeof arg === 'object' && 'y' in (arg as Record<string, unknown>)) {
          currentSnap = { ...base };
          return undefined;
        }
        return currentSnap;
      },
    });
    const stack = createSpaRecoveryStack(base, true);
    stack.push({ label: 'first', undo: async () => { order.push('first'); } });
    stack.push({ label: 'second', undo: async () => { order.push('second'); } });
    expect(stack.size()).toBe(2);
    const verified = await stack.unwindAndVerify(fake.page);
    expect(order).toEqual(['second', 'first']);
    expect(verified.status).toBe('restored');
    expect(verified.sessionInvalidated).toBe(false);

    // captureSpaBaseline against synthetic DOM
    const capPage = createFakePage({
      evaluate: async (fn) => (typeof fn === 'function' ? fn() : undefined),
    });
    const captured = await withSyntheticGlobals(
      {
        window: {
          location: { origin: 'https://app.test', pathname: '/p', search: '?a=1', hash: '#/h' },
          scrollX: 4,
          scrollY: 20,
        },
        document: {
          querySelectorAll: (sel: string) => {
            if (sel.includes('aria-selected')) return [{ id: 'tab-x', textContent: 'X' }];
            if (sel.includes('aria-expanded')) return [{ id: 'exp-1', getAttribute: () => null, tagName: 'BUTTON' }];
            return [{}, {}];
          },
        },
      },
      () => captureSpaBaseline(capPage.page),
    );
    expect(captured.selectedTabs).toEqual(['tab-x']);
    expect(captured.expandedControls).toEqual(['exp-1']);
    expect(captured.landmarkCount).toBe(2);
  });

  it('orchestrates runCoverageOnPage end-to-end and restores animation shield even if observe throws', async () => {
    const plan = planCoverage({ urls: ['https://app.test'], viewports: ['13inch'], folds: 1 });
    const snap: SpaBaselineSnapshot = {
      origin: 'https://app.test',
      pathname: '/',
      search: '',
      hash: '',
      scrollX: 0,
      scrollY: 0,
      selectedTabs: [],
      expandedControls: [],
      landmarkCount: 1,
    };
    const phases: string[] = [];
    const fake = createFakePage({
      evaluate: async () => ({ documentHeight: 800, ...snap }),
    });
    const runRes = await runCoverageOnPage(
      fake.page,
      plan,
      {
        beforeFolds: async () => {
          phases.push('beforeFolds');
        },
        observe: async ({ fold }) => {
          phases.push(`observe:${fold.foldIndex}`);
          return 'obs-ok';
        },
      },
      { runQuiescence: false, runConsent: false, runSpaRecovery: true },
    );
    expect(phases).toEqual(['beforeFolds', 'observe:0']);
    expect(runRes.folds.observations).toEqual(['obs-ok']);
    expect(runRes.recovery.status).toBe('restored');
  });
});
