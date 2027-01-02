import { afterAll, describe, expect, it } from 'vitest';
import {
  analyzeCrossViewConsistency,
  CaliperSession,
} from '../../../src/core/advisories/consistency.js';
import { evaluateCraftAdvisories } from '../../../src/core/advisories/craft.js';
import type { ViewportPreset } from '../../../src/core/types/base.js';
import {
  closeSharedBrowser,
  getWorkerBrowserLaunchCount,
  runBatchStaticCases,
} from '../../kit/browser-pool/index.js';
import { expectTierIsolation } from '../../kit/contracts/index.js';

const VP: ViewportPreset = {
  id: 'w4-l3-craft-desktop',
  label: 'W4 L3 Craft Desktop 1440x860',
  width: 1440,
  height: 860,
};

const BASE_CSS = '* { box-sizing: border-box; margin: 0; padding: 0; } body { background: #f8fafc; color: #0f172a; }';

afterAll(async () => {
  await closeSharedBrowser();
});

describe('W4-2 RealChr Closure [4/4]: L3 peer-filter-label-inconsistency, kpi-orphan-last-row, desktop-primary-nav-ellipsis, cross-view-action-bar-inconsistency', () => {
  it('peer-filter-label-inconsistency: 4 unlabeled + 1 bare-labeled filter TP vs all-labeled / all-unlabeled / 3-unlabeled knife-edge 0 FP', async () => {
    const mixedFilterHtml = `<main style="padding:28px;">
      <form role="search" method="get" style="display:flex;align-items:center;gap:10px;padding:12px 16px;background:#fff;border:1px solid #cbd5e1;border-radius:8px;">
        <input id="f1" type="search" placeholder="Order ID" style="width:140px;height:34px;padding:0 8px;border:1px solid #94a3b8;border-radius:4px;" />
        <input id="f2" type="text" placeholder="Customer" style="width:140px;height:34px;padding:0 8px;border:1px solid #94a3b8;border-radius:4px;" />
        <select id="f3" aria-label="Region" style="width:130px;height:34px;border:1px solid #94a3b8;border-radius:4px;"><option>Region</option></select>
        <select id="f4" aria-label="Tier" style="width:130px;height:34px;border:1px solid #94a3b8;border-radius:4px;"><option>Tier</option></select>
        <div style="display:flex;align-items:center;gap:6px;">
          <label for="f5" style="font-size:14px;">Status</label>
          <select id="f5" style="width:130px;height:34px;border:1px solid #94a3b8;border-radius:4px;"><option>Active</option></select>
        </div>
        <button type="submit" style="height:34px;padding:0 14px;background:#1d4ed8;color:#fff;border:0;border-radius:6px;">Search</button>
        <button type="reset" style="height:34px;padding:0 14px;background:#e2e8f0;color:#0f172a;border:0;border-radius:6px;">Reset</button>
      </form>
    </main>`;

    const uniformLabeledHtml = `<main style="padding:28px;">
      <form role="search" method="get" style="display:flex;align-items:center;gap:10px;padding:12px 16px;background:#fff;border:1px solid #cbd5e1;border-radius:8px;">
        <div style="display:flex;align-items:center;gap:6px;"><label for="l1" style="font-size:14px;">Order</label><input id="l1" type="search" style="width:120px;height:34px;padding:0 8px;border:1px solid #94a3b8;border-radius:4px;" /></div>
        <div style="display:flex;align-items:center;gap:6px;"><label for="l2" style="font-size:14px;">Customer</label><input id="l2" type="text" style="width:120px;height:34px;padding:0 8px;border:1px solid #94a3b8;border-radius:4px;" /></div>
        <div style="display:flex;align-items:center;gap:6px;"><label for="l3" style="font-size:14px;">Region</label><select id="l3" style="width:110px;height:34px;border:1px solid #94a3b8;border-radius:4px;"><option>Region</option></select></div>
        <div style="display:flex;align-items:center;gap:6px;"><label for="l4" style="font-size:14px;">Status</label><select id="l4" style="width:110px;height:34px;border:1px solid #94a3b8;border-radius:4px;"><option>Active</option></select></div>
        <button type="submit" style="height:34px;padding:0 14px;background:#1d4ed8;color:#fff;border:0;border-radius:6px;">Search</button>
        <button type="reset" style="height:34px;padding:0 14px;background:#e2e8f0;color:#0f172a;border:0;border-radius:6px;">Reset</button>
      </form>
    </main>`;

    const uniformUnlabeledHtml = `<main style="padding:28px;">
      <form role="search" method="get" style="display:flex;align-items:center;gap:10px;padding:12px 16px;background:#fff;border:1px solid #cbd5e1;border-radius:8px;">
        <input id="u1" type="search" placeholder="Order ID" style="width:140px;height:34px;padding:0 8px;border:1px solid #94a3b8;border-radius:4px;" />
        <input id="u2" type="text" placeholder="Customer" style="width:140px;height:34px;padding:0 8px;border:1px solid #94a3b8;border-radius:4px;" />
        <select id="u3" aria-label="Region" style="width:130px;height:34px;border:1px solid #94a3b8;border-radius:4px;"><option>Region</option></select>
        <select id="u4" aria-label="Tier" style="width:130px;height:34px;border:1px solid #94a3b8;border-radius:4px;"><option>Tier</option></select>
        <button type="submit" style="height:34px;padding:0 14px;background:#1d4ed8;color:#fff;border:0;border-radius:6px;">Search</button>
        <button type="reset" style="height:34px;padding:0 14px;background:#e2e8f0;color:#0f172a;border:0;border-radius:6px;">Reset</button>
      </form>
    </main>`;

    const knife3UnlabeledHtml = `<main style="padding:28px;">
      <form role="search" method="get" style="display:flex;align-items:center;gap:10px;padding:12px 16px;background:#fff;border:1px solid #cbd5e1;border-radius:8px;">
        <input id="k1" type="search" placeholder="Order ID" style="width:140px;height:34px;padding:0 8px;border:1px solid #94a3b8;border-radius:4px;" />
        <input id="k2" type="text" placeholder="Customer" style="width:140px;height:34px;padding:0 8px;border:1px solid #94a3b8;border-radius:4px;" />
        <select id="k3" aria-label="Region" style="width:130px;height:34px;border:1px solid #94a3b8;border-radius:4px;"><option>Region</option></select>
        <div style="display:flex;align-items:center;gap:6px;">
          <label for="k4" style="font-size:14px;">Status</label>
          <select id="k4" style="width:130px;height:34px;border:1px solid #94a3b8;border-radius:4px;"><option>Active</option></select>
        </div>
        <button type="submit" style="height:34px;padding:0 14px;background:#1d4ed8;color:#fff;border:0;border-radius:6px;">Search</button>
        <button type="reset" style="height:34px;padding:0 14px;background:#e2e8f0;color:#0f172a;border:0;border-radius:6px;">Reset</button>
      </form>
    </main>`;

    const results = await runBatchStaticCases(
      [
        { id: 'pf-off', html: mixedFilterHtml, analyzeOptions: { checkPillOptical: false, analyzerOptions: { advisories: 'off' } } },
        { id: 'pf-tp', html: mixedFilterHtml, analyzeOptions: { checkPillOptical: false, analyzerOptions: { advisories: 'craft', surface: 'app-workspace' } } },
        { id: 'pf-all-labeled', html: uniformLabeledHtml, analyzeOptions: { checkPillOptical: false, analyzerOptions: { advisories: 'craft', surface: 'app-workspace' } } },
        { id: 'pf-uniform', html: uniformUnlabeledHtml, analyzeOptions: { checkPillOptical: false, analyzerOptions: { advisories: 'craft', surface: 'app-workspace' } } },
        { id: 'pf-knife3', html: knife3UnlabeledHtml, analyzeOptions: { checkPillOptical: false, analyzerOptions: { advisories: 'craft', surface: 'app-workspace' } } },
      ],
      { viewport: VP, mode: 'sequential', sharedCss: BASE_CSS },
    );

    expectTierIsolation(results.get('pf-off')!.analysis, results.get('pf-tp')!.analysis, {
      requirePopulatedChannels: ['advisories'],
    });

    const tpAdv = results.get('pf-tp')!.analysis.advisories!;
    expect(tpAdv.state).toBe('measured');
    const hit = tpAdv.items.find((i) => 'id' in i && i.id === 'peer-filter-label-inconsistency');
    expect(hit).toBeDefined();
    expect(hit!.autoFix).toBe(false);
    expect(hit!.affectsScore).toBe(false);
    expect(hit!.affectsGate).toBe(false);

    expect(
      results
        .get('pf-all-labeled')!
        .analysis.advisories!.items.filter((i) => 'id' in i && i.id === 'peer-filter-label-inconsistency'),
    ).toEqual([]);
    expect(
      results
        .get('pf-uniform')!
        .analysis.advisories!.items.filter((i) => 'id' in i && i.id === 'peer-filter-label-inconsistency'),
    ).toEqual([]);
    expect(
      results
        .get('pf-knife3')!
        .analysis.advisories!.items.filter((i) => 'id' in i && i.id === 'peer-filter-label-inconsistency'),
    ).toEqual([]);
  });

  it('kpi-orphan-last-row & desktop-primary-nav-ellipsis: TP hits vs Bento span-2 wide card & breadcrumb ellipsis 0 FP', async () => {
    const kpiOrphanHtml = `<main style="padding:28px;">
      <section id="kpi-grid" style="display:grid;grid-template-columns:repeat(4,1fr);gap:16px;">
        <div style="padding:18px;height:110px;background:#fff;border:1px solid #cbd5e1;border-radius:8px;"><div>Revenue</div><strong style="font-size:24px;">$142,800</strong></div>
        <div style="padding:18px;height:110px;background:#fff;border:1px solid #cbd5e1;border-radius:8px;"><div>Orders</div><strong style="font-size:24px;">3,412</strong></div>
        <div style="padding:18px;height:110px;background:#fff;border:1px solid #cbd5e1;border-radius:8px;"><div>Active Users</div><strong style="font-size:24px;">18,904</strong></div>
        <div style="padding:18px;height:110px;background:#fff;border:1px solid #cbd5e1;border-radius:8px;"><div>Conversion</div><strong style="font-size:24px;">4.8%</strong></div>
        <div style="padding:18px;height:110px;background:#fff;border:1px solid #cbd5e1;border-radius:8px;"><div>Refunds</div><strong style="font-size:24px;">19</strong></div>
      </section>
    </main>`;

    const kpiBentoHnHtml = `<main style="padding:28px;">
      <section id="kpi-bento" style="display:grid;grid-template-columns:repeat(4,1fr);gap:16px;">
        <div style="padding:18px;height:110px;background:#fff;border:1px solid #cbd5e1;border-radius:8px;"><div>Revenue</div><strong style="font-size:24px;">$142,800</strong></div>
        <div style="padding:18px;height:110px;background:#fff;border:1px solid #cbd5e1;border-radius:8px;"><div>Orders</div><strong style="font-size:24px;">3,412</strong></div>
        <div style="padding:18px;height:110px;background:#fff;border:1px solid #cbd5e1;border-radius:8px;"><div>Active Users</div><strong style="font-size:24px;">18,904</strong></div>
        <div style="padding:18px;height:110px;background:#fff;border:1px solid #cbd5e1;border-radius:8px;"><div>Conversion</div><strong style="font-size:24px;">4.8%</strong></div>
        <div style="grid-column:span 2;padding:18px;height:110px;background:#fff;border:1px solid #cbd5e1;border-radius:8px;"><div>Net Profit Summary</div><strong style="font-size:24px;">$98,400</strong></div>
      </section>
    </main>`;

    const navEllipsisTpHtml = `<header style="padding:12px 28px;background:#fff;border-bottom:1px solid #cbd5e1;">
      <nav id="primary-nav" aria-label="Main navigation" style="display:flex;align-items:center;gap:20px;width:960px;height:40px;">
        <a id="nav-home" href="#home" style="font-size:15px;color:#0f172a;text-decoration:none;">Home</a>
        <a id="nav-clipped" href="#analytics" style="display:block;max-width:84px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-size:15px;color:#0f172a;text-decoration:none;">Enterprise Analytics Governance</a>
        <a id="nav-team" href="#team" style="font-size:15px;color:#0f172a;text-decoration:none;">Team</a>
      </nav>
    </header>`;

    const breadcrumbHnHtml = `<header style="padding:12px 28px;background:#fff;border-bottom:1px solid #cbd5e1;">
      <nav id="bc-nav" aria-label="Breadcrumb" style="display:flex;align-items:center;gap:12px;width:960px;height:40px;">
        <a href="#root" style="font-size:14px;color:#475569;text-decoration:none;">Projects</a>
        <a href="#leaf" style="display:block;max-width:84px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-size:14px;color:#0f172a;text-decoration:none;">Quarterly_Financial_Statement_2026_Final.pdf</a>
      </nav>
    </header>`;

    const results = await runBatchStaticCases(
      [
        { id: 'kpi-tp', html: kpiOrphanHtml, analyzeOptions: { checkPillOptical: false, analyzerOptions: { advisories: 'craft' } } },
        { id: 'kpi-bento', html: kpiBentoHnHtml, analyzeOptions: { checkPillOptical: false, analyzerOptions: { advisories: 'craft' } } },
        { id: 'nav-tp', html: navEllipsisTpHtml, analyzeOptions: { checkPillOptical: false, analyzerOptions: { advisories: 'craft' } } },
        { id: 'nav-bc-hn', html: breadcrumbHnHtml, analyzeOptions: { checkPillOptical: false, analyzerOptions: { advisories: 'craft' } } },
      ],
      { viewport: VP, mode: 'sequential', sharedCss: BASE_CSS },
    );

    const kpiHit = results
      .get('kpi-tp')!
      .analysis.advisories!.items.find((i) => 'id' in i && i.id === 'kpi-orphan-last-row');
    expect(kpiHit).toBeDefined();
    expect(kpiHit!.affectsScore).toBe(false);
    expect(
      results
        .get('kpi-bento')!
        .analysis.advisories!.items.filter((i) => 'id' in i && i.id === 'kpi-orphan-last-row'),
    ).toEqual([]);

    const navHit = results
      .get('nav-tp')!
      .analysis.advisories!.items.find((i) => 'id' in i && i.id === 'desktop-primary-nav-ellipsis');
    expect(navHit).toBeDefined();
    expect(navHit!.affectsGate).toBe(false);
    expect(
      results
        .get('nav-bc-hn')!
        .analysis.advisories!.items.filter((i) => 'id' in i && i.id === 'desktop-primary-nav-ellipsis'),
    ).toEqual([]);

    // Exact craft.ts boundary knife-edges: unlabeledCount === bareLabelCount (4 === 4) & rangeOverflowPx = 0.52 (> 0.5)
    const boundaryCraft = evaluateCraftAdvisories(
      {
        hasDockedPrimarySidebar: false,
        measuredTableRowCount: 0,
        formControlRatio: 0.5,
        heroEvidenceScore: 0,
        totalInteractiveCount: 10,
        peerFilterGroups: [
          {
            containerId: '#bar-tie',
            unlabeledCount: 4,
            bareLabelCount: 4,
            atomIds: ['a1', 'a2', 'a3', 'a4', 'b1', 'b2', 'b3', 'b4'],
            bareLabelAtomIds: ['b1', 'b2', 'b3', 'b4'],
          },
        ],
        kpiGrids: [],
        desktopPrimaryNavEllipsis: [
          {
            navId: '#nav-knife',
            isDockedPrimarySidebar: false,
            viewportWidth: 1024,
            itemAtomId: '#item-knife',
            label: 'Analytics',
            scrollWidth: 102,
            clientWidth: 100,
            rangeOverflowPx: 0.52,
          },
        ],
        actionBars: [],
        formLabelGroups: [],
        truncated: false,
        nodesVisited: 30,
      },
      'en',
    );
    expect(boundaryCraft.items.map((i) => i.id)).toEqual([
      'peer-filter-label-inconsistency',
      'desktop-primary-nav-ellipsis',
    ]);
  });

  it('cross-view-action-bar-inconsistency: 10 real Chromium dialogs (9 primary-right + 1 outlier primary-left) with permutation invariance', async () => {
    const dialogHtml = (idx: number, outlier: boolean) => `<main style="padding:32px;">
      <div id="dlg-${idx}" role="dialog" aria-modal="true" style="width:480px;margin:60px auto;background:#fff;border:1px solid #cbd5e1;border-radius:10px;padding:24px;">
        <h2 style="font-size:18px;margin-bottom:12px;">Confirm Action ${idx}</h2>
        <p style="font-size:14px;line-height:20px;margin-bottom:20px;">Review changes for template ${idx} before applying.</p>
        <footer style="display:flex;justify-content:${outlier ? 'flex-start' : 'flex-end'};gap:12px;">
          ${
            outlier
              ? `<button id="ok-${idx}" style="height:36px;padding:0 16px;background:#1d4ed8;color:#fff;border:0;border-radius:6px;font-size:14px;">Confirm</button>
                 <button id="cancel-${idx}" style="height:36px;padding:0 16px;background:#ffffff;color:#0f172a;border:1px solid #cbd5e1;border-radius:6px;font-size:14px;">Cancel</button>`
              : `<button id="cancel-${idx}" style="height:36px;padding:0 16px;background:#ffffff;color:#0f172a;border:1px solid #cbd5e1;border-radius:6px;font-size:14px;">Cancel</button>
                 <button id="ok-${idx}" style="height:36px;padding:0 16px;background:#1d4ed8;color:#fff;border:0;border-radius:6px;font-size:14px;">Confirm</button>`
          }
        </footer>
      </div>
    </main>`;

    const indices = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
    const cases = indices.map((idx) => ({
      id: `modal-${idx}`,
      html: dialogHtml(idx, idx === 10),
      analyzeOptions: {
        checkPillOptical: false,
        coverageMode: 'enhanced' as const,
        analyzerOptions: { advisories: 'craft' as const },
      },
    }));

    const results = await runBatchStaticCases(cases, {
      viewport: VP,
      mode: 'sequential',
      sharedCss: BASE_CSS,
    });

    // Collect real extracted action-bar observations across 10 distinct templates
    const session = new CaliperSession();
    const collectedObs = [];
    for (const idx of indices) {
      const view = results.get(`modal-${idx}`)!;
      expect(view.consistencyObservations).toBeDefined();
      const actionObs = view.consistencyObservations!.filter((o) => o.observationKind !== 'typography');
      expect(actionObs.length).toBeGreaterThanOrEqual(1);
      for (const obs of actionObs) {
        const distinctObs = {
          ...obs,
          viewId: `view-${idx}`,
          pageKey: `https://app.test/dialogs/${idx}`,
          templateKey: `tmpl-modal-${idx}`,
        };
        session.recordObservation(distinctObs);
        collectedObs.push(distinctObs);
      }
    }

    const forward = analyzeCrossViewConsistency(collectedObs, { lang: 'en' });
    const reversed = analyzeCrossViewConsistency([...collectedObs].reverse(), { lang: 'en' });

    const barAdv = forward.advisories.find((a) => a.id === 'cross-view-action-bar-inconsistency');
    expect(barAdv).toBeDefined();
    expect(barAdv!.autoFix).toBe(false);
    expect(barAdv!.affectsScore).toBe(false);
    expect(barAdv!.affectsGate).toBe(false);
    expect(barAdv!.outlierTemplates.some((o) => o.templateKey === 'tmpl-modal-10')).toBe(true);
    // Strict order-invariance: reversed input produces byte-for-byte identical output
    expect(JSON.stringify(reversed)).toBe(JSON.stringify(forward));

    expect(getWorkerBrowserLaunchCount()).toBe(1);
  });
});
