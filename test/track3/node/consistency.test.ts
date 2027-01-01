import { describe, expect, it } from 'vitest';
import {
  analyzeCrossViewConsistency,
  createCaliperSession,
  exactTwoTailedBinomialPValue,
} from '../../../src/core/advisories/consistency.js';
import type {
  CrossViewActionBarObservation,
  CrossViewConsistencyResult,
  CrossViewObservation,
} from '../../../src/core/advisories/types.js';
import {
  projectConsistencySummary,
  renderConsistencyHtmlSection,
} from '../../../src/report/standards/consistency.js';

function makeDrawerObs(
  index: number,
  overrides: Partial<CrossViewActionBarObservation> = {},
): CrossViewActionBarObservation {
  return {
    viewId: `view-${index}`,
    pageKey: `/admin/resource-${index}`,
    surfaceKey: `drawer-${index}`,
    templateKey: `tpl-drawer-${index}`,
    platform: 'web',
    viewportWidth: 1440,
    direction: 'ltr',
    archetype: 'drawer-form',
    logicalSlot: 'footer-end',
    primaryLogicalSide: 'end',
    gapPx: 8,
    atomIds: [`A-cancel-${index}`, `A-submit-${index}`],
    ...overrides,
  };
}

describe('Offline Multi-View Cross-Page / Cross-Drawer Consistency Engine (Blockers #7, #8, #12)', () => {
  it('computes accurate log-space binomial tail p-values without underflow or large-n clamping', () => {
    expect(exactTwoTailedBinomialPValue(9, 10)).toBeCloseTo(0.021484375, 9);
    expect(exactTwoTailedBinomialPValue(3, 4)).toBeCloseTo(0.625, 9);
    expect(exactTwoTailedBinomialPValue(18, 20)).toBeCloseTo(0.000402450561, 9);
    expect(exactTwoTailedBinomialPValue(5, 10)).toBe(1);

    // Blocker #8: p(49, 50) = 102 / 2^50 ≈ 9.059419880941277e-14 (NEVER 0!)
    const p49of50 = exactTwoTailedBinomialPValue(49, 50);
    const exact49of50 = 102 / Math.pow(2, 50);
    expect(p49of50).toBeGreaterThan(0);
    expect(Math.abs(p49of50 - exact49of50) / exact49of50).toBeLessThan(1e-9);

    // Blocker #8: p(4097, 8192) is right near the mean (~0.9912), NEVER clamped to 0!
    const p4097of8192 = exactTwoTailedBinomialPValue(4097, 8192);
    expect(p4097of8192).toBeGreaterThan(0.95);
    expect(p4097of8192).toBeLessThanOrEqual(1);
  });

  it('computes Benjamini-Hochberg over ALL tested buckets including 5/10 low-consensus tests (Blocker #8)', () => {
    const obs: CrossViewObservation[] = [];

    // Family 1: drawer-form (expanded) -> 9/10 footer-end vs 1/10 inline-form-start (p = 0.021484375)
    for (let i = 1; i <= 9; i++) {
      obs.push(makeDrawerObs(i, { archetype: 'drawer-form', logicalSlot: 'footer-end', primaryLogicalSide: 'indistinguishable' }));
    }
    obs.push(makeDrawerObs(10, { archetype: 'drawer-form', logicalSlot: 'inline-form-start', primaryLogicalSide: 'indistinguishable' }));

    // Family 2: modal-form (expanded) -> 5/10 vs 5/10 (p = 1.0)
    for (let i = 1; i <= 10; i++) {
      obs.push(
        makeDrawerObs(100 + i, {
          archetype: 'modal-form',
          logicalSlot: i <= 5 ? 'footer-end' : 'header-end',
          primaryLogicalSide: 'indistinguishable',
        }),
      );
    }

    // Family 3: page-form-footer (expanded) -> 5/10 vs 5/10 (p = 1.0)
    for (let i = 1; i <= 10; i++) {
      obs.push(
        makeDrawerObs(200 + i, {
          archetype: 'page-form-footer',
          logicalSlot: i <= 5 ? 'footer-end' : 'footer-start',
          primaryLogicalSide: 'indistinguishable',
        }),
      );
    }

    const res = analyzeCrossViewConsistency(obs);
    const drawerSlot = res.buckets.find(
      (b) => b.archetype === 'drawer-form' && b.trait === 'slot',
    );
    expect(drawerSlot).toBeDefined();
    // m = 3 tested buckets -> BH q-value MUST be 3 * 0.021484375 = 0.064453125 > 0.05!
    expect(drawerSlot?.bhAdjustedPValue).toBeCloseTo(0.064453125, 9);
    expect(drawerSlot?.skipReason).toBe('failed-statistical-gate');
    // Round 2 Blocker #8: 1 drawer-form at 9/10 + 3 strata with 10 distinct slots (mode = 1/10 each!)
    // Mode 1/10 MUST NOT be reflected to 9/10 -> each 1/10 bucket has pValue = 1.0 -> BH across m=4 gives q = 4 * 0.021484375 = 0.0859375!
    const uniformTenSlots = [
      'footer-end',
      'footer-start',
      'footer-center',
      'footer-stretch',
      'header-end',
      'header-start',
      'header-center',
      'inline-form-start',
      'inline-form-end',
      'footer-between',
    ];
    const fourFamilyObs: CrossViewObservation[] = [];
    for (let i = 1; i <= 9; i++) {
      fourFamilyObs.push(makeDrawerObs(i, { archetype: 'drawer-form', logicalSlot: 'footer-end', primaryLogicalSide: 'indistinguishable' }));
    }
    fourFamilyObs.push(makeDrawerObs(10, { archetype: 'drawer-form', logicalSlot: 'inline-form-start', primaryLogicalSide: 'indistinguishable' }));
    for (const [fIdx, arch] of (['modal-form', 'modal-confirm', 'page-form-footer'] as const).entries()) {
      for (let i = 0; i < 10; i++) {
        fourFamilyObs.push(
          makeDrawerObs(300 + fIdx * 20 + i, {
            archetype: arch,
            logicalSlot: uniformTenSlots[i],
            primaryLogicalSide: 'indistinguishable',
          }),
        );
      }
    }
    const fourFamilyRes = analyzeCrossViewConsistency(fourFamilyObs);
    const modalConfirmBucket = fourFamilyRes.buckets.find(
      (b) => b.archetype === 'modal-confirm' && b.trait === 'slot',
    );
    expect(modalConfirmBucket?.pValue).toBe(1);
    const drawer4Bucket = fourFamilyRes.buckets.find(
      (b) => b.archetype === 'drawer-form' && b.trait === 'slot',
    );
    expect(drawer4Bucket?.bhAdjustedPValue).toBeCloseTo(4 * 0.021484375, 9);
    expect(fourFamilyRes.advisories).toEqual([]);
  });

  it('never mixes 1440px desktop and 393px mobile views, requires explicit templateKey, is order-independent, and counts conflict/unknown in denominator (Blocker #7)', () => {
    // 1. 9 desktop 1440px + 1 mobile 393px -> separate breakpoint buckets, ZERO alert!
    const mixedBreakpoint: CrossViewObservation[] = [];
    for (let i = 1; i <= 9; i++) {
      mixedBreakpoint.push(makeDrawerObs(i, { viewportWidth: 1440, logicalSlot: 'footer-end' }));
    }
    mixedBreakpoint.push(makeDrawerObs(10, { viewportWidth: 393, logicalSlot: 'inline-form-start' }));
    const bpRes = analyzeCrossViewConsistency(mixedBreakpoint);
    expect(bpRes.advisories).toEqual([]);
    expect(bpRes.buckets.filter((b) => b.trait === 'slot').map((b) => b.breakpointTier).sort()).toEqual([
      'compact',
      'expanded',
    ]);

    // 2. Omitting templateKey on ALL observations MUST NOT emit a consensus alert!
    const untemplated: CrossViewObservation[] = [];
    for (let i = 1; i <= 9; i++) {
      untemplated.push(makeDrawerObs(i, { templateKey: undefined, logicalSlot: 'footer-end' }));
    }
    untemplated.push(makeDrawerObs(10, { templateKey: undefined, logicalSlot: 'inline-form-start' }));
    const untemplatedRes = analyzeCrossViewConsistency(untemplated);
    expect(untemplatedRes.advisories).toEqual([]);
    expect(untemplatedRes.buckets[0]?.skipReason).toBe('missing-template-key');

    // 3. Order-independence when appending a conflicting templateKey on same instance!
    const baseTen: CrossViewObservation[] = [];
    for (let i = 1; i <= 9; i++) baseTen.push(makeDrawerObs(i, { logicalSlot: 'footer-end' }));
    baseTen.push(makeDrawerObs(10, { logicalSlot: 'inline-form-start' }));
    const withSameInstanceDifferentTpl = [
      ...baseTen,
      makeDrawerObs(1, { viewId: 'view-1-alt', templateKey: 'tpl-drawer-conflict-alt', logicalSlot: 'footer-end' }),
    ];
    const forward = analyzeCrossViewConsistency(withSameInstanceDifferentTpl);
    const reversed = analyzeCrossViewConsistency([...withSameInstanceDifferentTpl].reverse());
    expect(forward).toStrictEqual(reversed);
    expect(forward.conflicts.some((c) => c.trait === 'templateKey')).toBe(true);

    // 4. Appending an 11th conflicting OR unknown-slot template dilutes denominator to 11 (9/11 < 90%) -> NO alert!
    const with11thUnknown = [
      ...baseTen,
      makeDrawerObs(11, { logicalSlot: 'unknown', primaryLogicalSide: 'indistinguishable' }),
    ];
    const unknownRes = analyzeCrossViewConsistency(with11thUnknown);
    const slotBucketU = unknownRes.buckets.find((b) => b.trait === 'slot');
    expect(slotBucketU?.totalDenominator).toBe(11);
    expect(unknownRes.advisories).toEqual([]);

    const with11thConflict = [
      ...baseTen,
      makeDrawerObs(11, { viewId: 'v11-a', logicalSlot: 'footer-end' }),
      makeDrawerObs(11, { viewId: 'v11-b', logicalSlot: 'header-end' }),
    ];
    const conflictRes = analyzeCrossViewConsistency(with11thConflict);
    const slotBucketC = conflictRes.buckets.find((b) => b.trait === 'slot');
    expect(slotBucketC?.totalDenominator).toBe(11);
    expect(conflictRes.advisories).toEqual([]);

    // Round 2 Blocker #7b: appending an 11th complete=false OR missing-templateKey observation MUST dilute denominator to 11 (9/11 < 90%) -> NO alert!
    const baseNineOneNoPrimary = baseTen.map((o) => ({
      ...o,
      primaryLogicalSide: 'indistinguishable' as const,
    }));
    const with11thIncomplete = [
      ...baseNineOneNoPrimary,
      makeDrawerObs(11, { complete: false, logicalSlot: 'footer-end', primaryLogicalSide: 'indistinguishable' }),
    ];
    const incompleteRes = analyzeCrossViewConsistency(with11thIncomplete);
    expect(incompleteRes.buckets.find((b) => b.trait === 'slot')?.totalDenominator).toBe(11);
    expect(incompleteRes.advisories).toEqual([]);

    const with11thUntemplated = [
      ...baseNineOneNoPrimary,
      makeDrawerObs(11, { templateKey: undefined, logicalSlot: 'footer-end', primaryLogicalSide: 'indistinguishable' }),
    ];
    const untemplated11Res = analyzeCrossViewConsistency(with11thUntemplated);
    expect(untemplated11Res.buckets.find((b) => b.trait === 'slot')?.totalDenominator).toBe(11);
    expect(untemplated11Res.advisories).toEqual([]);

    // Round 2 Blocker #7a: two observations (Alpha, Zed) and (Beta, Cool) sharing an outlier template
    // MUST NEVER fabricate phantom pair (Alpha, Cool)!
    const phantomCheckObs: CrossViewObservation[] = [];
    for (let i = 1; i <= 9; i++) {
      phantomCheckObs.push(makeDrawerObs(i, { logicalSlot: 'footer-end', primaryLogicalSide: 'indistinguishable' }));
    }
    phantomCheckObs.push(
      makeDrawerObs(10, {
        viewId: 'v-alpha',
        pageKey: 'Alpha',
        surfaceKey: 'Zed',
        templateKey: 'SharedOutlierTpl',
        logicalSlot: 'inline-form-start',
        primaryLogicalSide: 'indistinguishable',
      }),
      makeDrawerObs(11, {
        viewId: 'v-beta',
        pageKey: 'Beta',
        surfaceKey: 'Cool',
        templateKey: 'SharedOutlierTpl',
        logicalSlot: 'inline-form-start',
        primaryLogicalSide: 'indistinguishable',
      }),
    );
    const phantomRes = analyzeCrossViewConsistency(phantomCheckObs);
    expect(phantomRes.advisories).toHaveLength(1);
    const rep = phantomRes.advisories[0].outlierTemplates[0];
    expect(`${rep.pageKey}/${rep.surfaceKey}`).toBe('Alpha/Zed');
    expect(`${rep.pageKey}/${rep.surfaceKey}`).not.toBe('Alpha/Cool');

    // Round 3 Blocker #6: an `unknown`-slot observation `(AAA, None)` on the SAME outlier template
    // MUST NEVER be selected as the outlier representative over actual measured `(Alpha, Zed)`!
    const unknownRepObs: CrossViewObservation[] = [
      ...phantomCheckObs,
      makeDrawerObs(12, {
        viewId: 'v-aaa-unknown',
        pageKey: 'AAA',
        surfaceKey: 'None',
        templateKey: 'SharedOutlierTpl',
        logicalSlot: 'unknown',
        primaryLogicalSide: 'indistinguishable',
      }),
    ];
    const unknownRepRes = analyzeCrossViewConsistency(unknownRepObs);
    expect(unknownRepRes.advisories).toHaveLength(1);
    const rep2 = unknownRepRes.advisories[0].outlierTemplates[0];
    expect(`${rep2.pageKey}/${rep2.surfaceKey}`).toBe('Alpha/Zed');
    expect(rep2.viewIds).not.toContain('v-aaa-unknown');
  });

  it('deduplicates same drawer across desktop viewports & shared templates, and detects clean 9/10 outlier', () => {
    const session = createCaliperSession();
    session.recordObservation(makeDrawerObs(1, { viewId: 'v-1440', viewportWidth: 1440, scheme: 'light' }));
    session.recordObservation(makeDrawerObs(1, { viewId: 'v-1024', viewportWidth: 1024, scheme: 'light' }));
    session.recordObservation(makeDrawerObs(1, { viewId: 'v-dark', viewportWidth: 1440, scheme: 'dark' }));

    for (let r = 10; r < 15; r++) {
      session.recordObservation(
        makeDrawerObs(r, {
          pageKey: `/shared-route-${r}`,
          surfaceKey: `drawer-shared-${r}`,
          templateKey: 'SharedEditDrawerTemplate',
        }),
      );
    }

    const dedupRes = session.analyze();
    // light (v-1440 + v-1024 deduplicated to 1) + dark (1) + unknown scheme shared template (1) = 3
    expect(dedupRes.totals.dedupedTemplates).toBe(3);
    expect(dedupRes.advisories).toEqual([]);

    // Clean 9/10 outlier with single tested slot trait (primarySide indistinguishable so m=1)
    const cleanTen: CrossViewObservation[] = [];
    for (let i = 1; i <= 9; i++) {
      cleanTen.push(
        makeDrawerObs(i, {
          logicalSlot: i % 2 === 0 ? 'sticky-footer-end' : 'footer-end',
          primaryLogicalSide: 'indistinguishable',
        }),
      );
    }
    cleanTen.push(
      makeDrawerObs(10, {
        pageKey: '/account/members',
        surfaceKey: 'member-edit-drawer',
        templateKey: 'MemberEditDrawer',
        logicalSlot: 'inline-form-start',
        primaryLogicalSide: 'indistinguishable',
      }),
    );

    const res = analyzeCrossViewConsistency(cleanTen);
    expect(res.advisories).toHaveLength(1);
    expect(res.advisories[0]).toMatchObject({
      archetype: 'drawer-form',
      trait: 'slot',
      consensusValue: 'any-footer-end',
      consensusCount: 9,
      totalTemplates: 10,
      outlierValue: 'inline-form-start',
      affectsScore: false,
      affectsGate: false,
    });
    expect(projectConsistencySummary(res).advisoryCount).toBe(1);

    // Blocker #12: defensive HTML escaping of totals.rawObservations
    const poisoned = {
      ...res,
      totals: {
        ...res.totals,
        rawObservations: '<img src=x onerror=alert(1)>' as unknown as number,
      },
    } as CrossViewConsistencyResult;
    const html = renderConsistencyHtmlSection(poisoned, 'zh');
    expect(html).not.toContain('<img src=x');
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
  });
});
