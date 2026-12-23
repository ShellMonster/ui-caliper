import { describe, expect, it } from 'vitest';
import {
  analyzeCrossViewConsistency,
  createCaliperSession,
  exactTwoTailedBinomialPValue,
} from '../../../src/core/advisories/consistency.js';
import type { CrossViewObservation } from '../../../src/core/advisories/types.js';
import {
  projectConsistencySummary,
  renderConsistencyHtmlSection,
} from '../../../src/report/standards/consistency.js';

function makeDrawerObs(
  index: number,
  overrides: Partial<CrossViewObservation> = {},
): CrossViewObservation {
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

describe('Offline Multi-View Cross-Page / Cross-Drawer Consistency Engine (L3)', () => {
  it('computes exact BigInt two-tailed binomial p-values matching NIST reference values', () => {
    expect(exactTwoTailedBinomialPValue(9, 10)).toBeCloseTo(0.021484375, 9);
    expect(exactTwoTailedBinomialPValue(3, 4)).toBeCloseTo(0.625, 9);
    expect(exactTwoTailedBinomialPValue(18, 20)).toBeCloseTo(0.000402450561, 9);
    expect(exactTwoTailedBinomialPValue(5, 10)).toBe(1);
  });

  it('double-deduplicates the same drawer across 1440px, 1024px, and 393px to 1 vote and deduplicates shared templates', () => {
    const session = createCaliperSession();

    // Same drawer scanned at 3 viewports + dark theme -> MUST count as 1 vote, NOT 4!
    session.recordObservation(makeDrawerObs(1, { viewId: 'v-1440', viewportWidth: 1440, scheme: 'light' }));
    session.recordObservation(makeDrawerObs(1, { viewId: 'v-1024', viewportWidth: 1024, scheme: 'light' }));
    session.recordObservation(makeDrawerObs(1, { viewId: 'v-393', viewportWidth: 393, scheme: 'light' }));
    session.recordObservation(makeDrawerObs(1, { viewId: 'v-dark', viewportWidth: 1440, scheme: 'dark' }));

    // Shared template reused on 5 different routes -> MUST count as 1 template vote!
    for (let r = 10; r < 15; r++) {
      session.recordObservation(
        makeDrawerObs(r, {
          pageKey: `/shared-route-${r}`,
          surfaceKey: `drawer-shared-${r}`,
          templateKey: 'SharedEditDrawerTemplate',
        }),
      );
    }

    const result = session.analyze();
    expect(result.affectsScore).toBe(false);
    expect(result.affectsGate).toBe(false);
    expect(result.totals.rawObservations).toBe(9);
    expect(result.totals.dedupedInstances).toBe(6); // 1 multi-viewport + 5 distinct route instances
    expect(result.totals.dedupedTemplates).toBe(2); // tpl-drawer-1 + SharedEditDrawerTemplate
    expect(result.advisories).toEqual([]); // < minTemplates (10)
  });

  it('strictly stratifies by archetype (confirm modal vs edit drawer vs detail drawer never mixed)', () => {
    const obs: CrossViewObservation[] = [];
    // 9 edit drawers using footer-end
    for (let i = 1; i <= 9; i++) {
      obs.push(makeDrawerObs(i, { archetype: 'drawer-form', logicalSlot: 'footer-end' }));
    }
    // 1 confirm modal using header-end — MUST NOT be flagged as an outlier of drawer-form!
    obs.push(
      makeDrawerObs(10, {
        archetype: 'modal-confirm',
        logicalSlot: 'header-end',
        primaryLogicalSide: 'start',
      }),
    );
    // 1 read-only detail drawer — excluded from voting entirely
    obs.push(
      makeDrawerObs(11, {
        archetype: 'detail-drawer',
        logicalSlot: 'inline-form-start',
      }),
    );

    const res = analyzeCrossViewConsistency(obs, { minTemplates: 9 });
    expect(res.advisories).toEqual([]);
    const drawerBucket = res.buckets.find(
      (b) => b.archetype === 'drawer-form' && b.trait === 'slot',
    );
    expect(drawerBucket?.templateCount).toBe(9);
    expect(drawerBucket?.status).toBe('consistent');
  });

  it('detects 9/10 vs 1/10 inline-form-start outlier cleanly under default conservative gate', () => {
    const obs: CrossViewObservation[] = [];
    for (let i = 1; i <= 9; i++) {
      obs.push(
        makeDrawerObs(i, {
          logicalSlot: i % 2 === 0 ? 'sticky-footer-end' : 'footer-end', // both normalize to any-footer-end
          primaryLogicalSide: 'end',
        }),
      );
    }
    // 1 outlier drawer: MemberFormPage embedded drawer with inline-form-start!
    obs.push(
      makeDrawerObs(10, {
        pageKey: '/account/members',
        surfaceKey: 'member-edit-drawer',
        templateKey: 'MemberEditDrawer',
        logicalSlot: 'inline-form-start',
        primaryLogicalSide: 'end',
      }),
    );

    const res = analyzeCrossViewConsistency(obs);
    expect(res.thresholdsUsed).toMatchObject({ minTemplates: 10, minConsensusRatio: 0.9, alpha: 0.05 });
    expect(res.advisories).toHaveLength(1);
    const adv = res.advisories[0];
    expect(adv).toMatchObject({
      id: 'cross-view-action-bar-inconsistency',
      archetype: 'drawer-form',
      trait: 'slot',
      consensusValue: 'any-footer-end',
      consensusCount: 9,
      totalTemplates: 10,
      consensusRatio: 0.9,
      outlierValue: 'inline-form-start',
      autoFix: false,
      affectsScore: false,
      affectsGate: false,
    });
    expect(adv.outlierTemplates).toHaveLength(1);
    expect(adv.outlierTemplates[0].pageKey).toBe('/account/members');
    expect(adv.pValue).toBeCloseTo(0.021484375, 9);

    const summary = projectConsistencySummary(res);
    expect(summary.advisoryCount).toBe(1);
    const html = renderConsistencyHtmlSection(res, 'zh');
    expect(html).toContain('/account/members#member-edit-drawer');
  });

  it('supports explicit lower thresholds for smaller apps with honest sample-size metadata and guards bimodal subpatterns', () => {
    const smallAppObs: CrossViewObservation[] = [
      makeDrawerObs(1, { logicalSlot: 'footer-end' }),
      makeDrawerObs(2, { logicalSlot: 'footer-end' }),
      makeDrawerObs(3, { logicalSlot: 'footer-end' }),
      makeDrawerObs(4, { logicalSlot: 'inline-form-start' }),
    ];

    // Conservative default skips small app honestly
    const conservative = analyzeCrossViewConsistency(smallAppObs);
    expect(conservative.advisories).toEqual([]);
    expect(conservative.buckets.find((b) => b.trait === 'slot')?.skipReason).toBe('insufficient-templates');

    // Explicit lower threshold works and preserves honest sample-size & pValue metadata
    const relaxed = analyzeCrossViewConsistency(smallAppObs, {
      minTemplates: 4,
      minConsensusRatio: 0.75,
      alpha: 1,
      applyMultipleTestingGuard: false,
    });
    expect(relaxed.advisories).toHaveLength(1);
    expect(relaxed.advisories[0].totalTemplates).toBe(4);
    expect(relaxed.advisories[0].pValue).toBeCloseTo(0.625, 6);

    // Same-band conflict is isolated and recorded as a conflict rather than corrupting votes
    const conflictRes = analyzeCrossViewConsistency([
      makeDrawerObs(1, { viewId: 'v1', viewportWidth: 1440, logicalSlot: 'footer-end' }),
      makeDrawerObs(1, { viewId: 'v2', viewportWidth: 1280, logicalSlot: 'header-end' }),
    ]);
    expect(conflictRes.conflicts).toHaveLength(1);
    expect(conflictRes.conflicts[0].values).toEqual(['any-footer-end', 'header-end']);
  });
});
