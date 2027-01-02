import { afterAll, describe, expect, it } from 'vitest';
import type { ViewportPreset } from '../../../src/core/types/base.js';
import type { LayoutSpec } from '../../../src/core/types/l2/spec.js';
import {
  closeSharedBrowser,
  getWorkerBrowserLaunchCount,
  runBatchStaticCases,
} from '../../kit/browser-pool/index.js';
import { expectTierIsolation } from '../../kit/contracts/index.js';

const VP: ViewportPreset = {
  id: 'w4-l1l2-desktop',
  label: 'W4 L1/L2 Desktop 1024x720',
  width: 1024,
  height: 720,
};

const BASE_CSS = '* { box-sizing: border-box; margin: 0; padding: 0; } body { background: #ffffff; color: #0f172a; }';

const FILLER_CARDS = `
  <div style="margin-top:32px;display:grid;grid-template-columns:repeat(3,1fr);gap:16px;">
    <article id="card-1" style="padding:16px;border:1px solid #cbd5e1;border-radius:8px;background:#fff;"><h3>Summary</h3><p>Metric A</p></article>
    <article id="card-2" style="padding:16px;border:1px solid #cbd5e1;border-radius:8px;background:#fff;"><h3>Orders</h3><p>Metric B</p></article>
    <article id="card-3" style="padding:16px;border:1px solid #cbd5e1;border-radius:8px;background:#fff;"><h3>Alerts</h3><p>Metric C</p></article>
  </div>
`;

afterAll(async () => {
  await closeSharedBrowser();
});

describe('W4-2 RealChr Closure [2/4]: L1 web-target-size-minimum + L2 rules[].pageMargin & conventions.formLabels', () => {
  it('web-target-size-minimum: dense 18x18px icons TP, exact 24px tangent spacing circle 0 FP, inline prose link 0 FP, and L0 tier isolation', async () => {
    const denseHtml = `<main style="padding:32px;">
      <div style="display:flex;gap:2px;">
        <button id="tiny-1" aria-label="One" style="width:18px;height:18px;border:1px solid #334155;background:#e2e8f0;font-size:10px;">1</button>
        <button id="tiny-2" aria-label="Two" style="width:18px;height:18px;border:1px solid #334155;background:#e2e8f0;font-size:10px;">2</button>
      </div>
      ${FILLER_CARDS}
    </main>`;

    const tangentHtml = `<main style="padding:32px;">
      <div style="display:flex;gap:6px;">
        <button id="tan-1" aria-label="One" style="width:18px;height:18px;border:1px solid #334155;background:#e2e8f0;font-size:10px;">1</button>
        <button id="tan-2" aria-label="Two" style="width:18px;height:18px;border:1px solid #334155;background:#e2e8f0;font-size:10px;">2</button>
      </div>
      ${FILLER_CARDS}
    </main>`;

    const inlineProseHtml = `<main style="padding:32px;">
      <p style="font-size:14px;line-height:22px;max-width:560px;">
        Read the <a id="inline-a" href="#doc" style="color:#1d4ed8;">API</a> and <a id="inline-b" href="#sdk" style="color:#1d4ed8;">SDK</a> guides for integration notes.
      </p>
      ${FILLER_CARDS}
    </main>`;

    const results = await runBatchStaticCases(
      [
        { id: 'dense-off', html: denseHtml, analyzeOptions: { checkPillOptical: false, analyzerOptions: { guidelines: 'off' } } },
        { id: 'dense-wcag', html: denseHtml, analyzeOptions: { checkPillOptical: false, analyzerOptions: { guidelines: 'web-wcag' } } },
        { id: 'tangent-wcag', html: tangentHtml, analyzeOptions: { checkPillOptical: false, analyzerOptions: { guidelines: 'web-wcag' } } },
        { id: 'inline-wcag', html: inlineProseHtml, analyzeOptions: { checkPillOptical: false, analyzerOptions: { guidelines: 'web-wcag' } } },
      ],
      { viewport: VP, mode: 'sequential', sharedCss: BASE_CSS },
    );

    const offView = results.get('dense-off')!.analysis;
    const wcagView = results.get('dense-wcag')!.analysis;
    expectTierIsolation(offView, wcagView, { requirePopulatedChannels: ['guidelines'] });

    const hits = wcagView.guidelines!.items.filter((i) => i.id === 'web-target-size-minimum');
    expect(hits.length).toBeGreaterThanOrEqual(2);
    expect(hits.every((i) => i.level === 'info' && !i.autoFix && !i.affectsScore && !i.affectsGate)).toBe(true);
    expect(hits.some((i) => 'selectors' in i && i.selectors.some((s) => s.includes('tiny-1')))).toBe(true);

    // Exact 24px spacing circle tangency (18px width + 6px gap => 24px center distance) => 0 FP
    const tangentView = results.get('tangent-wcag')!.analysis;
    expect(tangentView.guidelines?.state).toBe('measured');
    expect(tangentView.guidelines!.items.filter((i) => i.id === 'web-target-size-minimum')).toEqual([]);

    // Inline links inside <p> prose are exempted by WCAG 2.2 SC 2.5.8 => 0 FP
    const inlineView = results.get('inline-wcag')!.analysis;
    expect(inlineView.guidelines!.items.filter((i) => i.id === 'web-target-size-minimum')).toEqual([]);
  });

  it('rules[].pageMargin: wildcard scope="*" LTR/RTL startMin/endMin knife-edge and L0 tier isolation', async () => {
    const specLtr: LayoutSpec = {
      version: 2,
      rules: [
        {
          id: 'rules[].pageMargin-ltr',
          platform: 'web',
          scope: '*',
          reference: 'viewport',
          pageMargin: { unit: 'px', startMin: 32, endMin: 32 },
        },
      ],
    };
    const specRtl: LayoutSpec = {
      version: 2,
      rules: [
        {
          id: 'rules[].pageMargin-rtl',
          platform: 'web',
          scope: '*',
          reference: 'viewport',
          direction: 'rtl',
          pageMargin: { unit: 'px', startMin: 40, endMin: 24 },
        },
      ],
    };

    const marginHtml = (padLeft: number, padRight: number) => `
      <main style="padding:24px ${padRight}px 24px ${padLeft}px;">
        <section id="hero-box" style="padding:20px;border:1px solid #cbd5e1;border-radius:8px;background:#fff;">
          <h1 style="font-size:28px;">Workspace Overview</h1>
          <p style="margin-top:8px;font-size:14px;">Operational telemetry and page margin compliance check.</p>
        </section>
        ${FILLER_CARDS}
      </main>`;

    const results = await runBatchStaticCases(
      [
        { id: 'ltr-fail-base', html: marginHtml(20, 32), analyzeOptions: { checkPillOptical: false } },
        { id: 'ltr-fail', html: marginHtml(20, 32), analyzeOptions: { checkPillOptical: false, analyzerOptions: { layoutSpec: specLtr } } },
        { id: 'ltr-pass', html: marginHtml(32, 32), analyzeOptions: { checkPillOptical: false, analyzerOptions: { layoutSpec: specLtr } } },
        { id: 'rtl-fail', html: marginHtml(28, 20), analyzeOptions: { checkPillOptical: false, analyzerOptions: { layoutSpec: specRtl, direction: 'rtl' } } },
        { id: 'rtl-pass', html: marginHtml(28, 44), analyzeOptions: { checkPillOptical: false, analyzerOptions: { layoutSpec: specRtl, direction: 'rtl' } } },
      ],
      { viewport: VP, mode: 'sequential', sharedCss: BASE_CSS },
    );

    expectTierIsolation(results.get('ltr-fail-base')!.analysis, results.get('ltr-fail')!.analysis, {
      requirePopulatedChannels: ['specViolations'],
    });

    const ltrFailViols = results.get('ltr-fail')!.analysis.specViolations ?? [];
    const ltrStartFail = ltrFailViols.find(
      (v) => v.ruleId === 'rules[].pageMargin-ltr' && v.basis === 'project-spec',
    );
    expect(ltrStartFail).toBeDefined();
    expect(ltrStartFail!.basis === 'project-spec' ? ltrStartFail!.delta.start : 0).toBeLessThan(0);

    const ltrPassViols = results.get('ltr-pass')!.analysis.specViolations ?? [];
    expect(ltrPassViols.filter((v) => v.ruleId === 'rules[].pageMargin-ltr')).toEqual([]);

    // RTL: start is physical right (20 < 40 fails; 44 >= 40 passes)
    const rtlFailViols = results.get('rtl-fail')!.analysis.specViolations ?? [];
    const rtlStartFail = rtlFailViols.find(
      (v) => v.ruleId === 'rules[].pageMargin-rtl' && v.basis === 'project-spec',
    );
    expect(rtlStartFail).toBeDefined();
    expect(rtlStartFail!.basis === 'project-spec' ? rtlStartFail!.delta.start : 0).toBeLessThan(0);
    const rtlPassViols = results.get('rtl-pass')!.analysis.specViolations ?? [];
    expect(rtlPassViols.filter((v) => v.ruleId === 'rules[].pageMargin-rtl')).toEqual([]);
  });

  it('conventions.formLabels: entry-form colon required/forbidden TP vs Phase C inline-filter-bar 0 FP', async () => {
    const specColonRequired: LayoutSpec = {
      version: 2,
      conventions: {
        formLabels: {
          layout: 'horizontal-start',
          colon: 'required',
        },
      },
    };
    const specColonForbidden: LayoutSpec = {
      version: 2,
      conventions: {
        formLabels: {
          layout: 'horizontal-start',
          colon: 'forbidden',
        },
      },
    };

    const entryFormHtml = (colon: string) => `<main style="padding:32px;">
      <form id="user-form" style="width:520px;display:flex;flex-direction:column;gap:14px;padding:20px;border:1px solid #cbd5e1;border-radius:8px;">
        <div style="display:flex;align-items:center;gap:12px;">
          <label for="f-name" style="width:120px;font-size:14px;">Username${colon}</label>
          <input id="f-name" type="text" style="width:260px;height:34px;border:1px solid #94a3b8;border-radius:4px;" />
        </div>
        <div style="display:flex;align-items:center;gap:12px;">
          <label for="f-mail" style="width:120px;font-size:14px;">Email${colon}</label>
          <input id="f-mail" type="email" style="width:260px;height:34px;border:1px solid #94a3b8;border-radius:4px;" />
        </div>
        <div style="display:flex;align-items:center;gap:12px;">
          <label for="f-bio" style="width:120px;font-size:14px;">Summary${colon}</label>
          <textarea id="f-bio" rows="3" style="width:260px;height:72px;border:1px solid #94a3b8;border-radius:4px;"></textarea>
        </div>
        <div style="display:flex;justify-content:flex-end;gap:10px;">
          <button type="submit" style="height:34px;padding:0 16px;background:#1d4ed8;color:#fff;border:0;border-radius:6px;">Save</button>
        </div>
      </form>
    </main>`;

    const inlineFilterBarHtml = `<main style="padding:32px;">
      <form id="top-filter" role="search" method="get" style="display:flex;align-items:center;gap:16px;padding:12px 16px;border:1px solid #cbd5e1;border-radius:8px;">
        <div style="display:flex;align-items:center;gap:8px;">
          <label for="flt-kw" style="font-size:14px;">Keyword</label>
          <input id="flt-kw" type="search" style="width:160px;height:32px;border:1px solid #94a3b8;border-radius:4px;" />
        </div>
        <div style="display:flex;align-items:center;gap:8px;">
          <label for="flt-st" style="font-size:14px;">Status</label>
          <select id="flt-st" style="width:140px;height:32px;border:1px solid #94a3b8;border-radius:4px;"><option>All</option></select>
        </div>
        <button type="submit" style="height:32px;padding:0 14px;background:#1d4ed8;color:#fff;border:0;border-radius:6px;">Search</button>
        <button type="reset" style="height:32px;padding:0 14px;background:#e2e8f0;color:#0f172a;border:0;border-radius:6px;">Reset</button>
      </form>
      ${FILLER_CARDS}
    </main>`;

    const results = await runBatchStaticCases(
      [
        {
          id: 'colon-req-fail',
          html: entryFormHtml(''),
          analyzeOptions: { checkPillOptical: false, analyzerOptions: { layoutSpec: specColonRequired } },
        },
        {
          id: 'colon-req-pass',
          html: entryFormHtml(':'),
          analyzeOptions: { checkPillOptical: false, analyzerOptions: { layoutSpec: specColonRequired } },
        },
        {
          id: 'colon-forbid-fail',
          html: entryFormHtml(':'),
          analyzeOptions: { checkPillOptical: false, analyzerOptions: { layoutSpec: specColonForbidden } },
        },
        {
          id: 'inline-filter-hn',
          html: inlineFilterBarHtml,
          analyzeOptions: { checkPillOptical: false, analyzerOptions: { layoutSpec: specColonRequired } },
        },
      ],
      { viewport: VP, mode: 'sequential', sharedCss: BASE_CSS },
    );

    const reqFailViols = results.get('colon-req-fail')!.analysis.specViolations ?? [];
    expect(reqFailViols.some((v) => v.ruleId.includes('formLabels'))).toBe(true);

    const reqPassViols = results.get('colon-req-pass')!.analysis.specViolations ?? [];
    expect(reqPassViols.filter((v) => v.ruleId.includes('formLabels'))).toEqual([]);

    const forbidFailViols = results.get('colon-forbid-fail')!.analysis.specViolations ?? [];
    expect(forbidFailViols.some((v) => v.ruleId.includes('formLabels'))).toBe(true);

    // Item 687 Phase C: compact horizontal inline-filter-bar without colons must NOT trigger formLabels violation
    const filterHnViols = results.get('inline-filter-hn')!.analysis.specViolations ?? [];
    expect(filterHnViols.filter((v) => v.ruleId.includes('formLabels'))).toEqual([]);

    expect(getWorkerBrowserLaunchCount()).toBe(1);
  });
});
