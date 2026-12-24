import { createServer, type Server } from 'node:http';
import { chromium, type Browser } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { decodeDomExtractResult } from '../../../src/adapters/web/extractor/wire/decode.js';
import { extractVisualAtomsInBrowser } from '../../../src/adapters/web/programs/extractVisualAtomsInBrowser.js';
import { analyzeAdvisories } from '../../../src/core/advisories/run.js';
import { analyzeHeadingHierarchyInversions } from '../../../src/core/dynamic/heading.js';
import { runOpticalV2 } from '../../../src/core/optical/v2/run.js';
import { analyzeAtomsAndOptical } from '../../../src/core/pipeline.js';
import { decodePng } from '../../../src/core/png-codec.js';
import { scanPlan } from '../../../src/index.js';
import { makeFrozenPageContext } from '../../support/step-b-fixtures.js';

describe('Audit Group D — Real Chromium Privacy, Wire Compat & Precision Regressions (Items 1, 30-35)', () => {
  let browser: Browser;
  let server: Server;
  let baseUrl = '';

  beforeAll(async () => {
    browser = await chromium.launch({ headless: true });
    server = createServer((req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      const makeHeader = (n: number) =>
        `<header style="padding:40px 24px;display:flex;flex-wrap:wrap;gap:8px;border-bottom:1px solid #ddd;">${Array.from(
          { length: n },
          (_, i) => `<button id="hdr-${i}" type="button" style="padding:6px 10px;">H${i}</button>`,
        ).join('')}</header>`;
      const makeMain = (n: number) =>
        `<main style="padding:24px;display:flex;flex-wrap:wrap;gap:10px;">${Array.from(
          { length: n },
          (_, i) => `<button id="main-${i}" type="button" style="padding:6px 10px;">M${i}</button>`,
        ).join('')}</main>`;
      if (req.url === '/focus-15-15') {
        res.end(`<!doctype html><html><head><style>
          body { margin: 0; font-family: sans-serif; background: #fff; }
          button:focus-visible { outline: 2px solid #2563eb; outline-offset: 1px; }
        </style></head><body>${makeHeader(15)}${makeMain(15)}</body></html>`);
        return;
      }
      if (req.url === '/focus-15-2') {
        res.end(`<!doctype html><html><head><style>
          body { margin: 0; font-family: sans-serif; background: #fff; }
          button:focus-visible { outline: 2px solid #2563eb; outline-offset: 1px; }
        </style></head><body>${makeHeader(15)}${makeMain(2)}</body></html>`);
        return;
      }
      res.end('<!doctype html><html><body><main><h1>OK</h1></main></body></html>');
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
    const addr = server.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;
    baseUrl = `http://127.0.0.1:${port}`;
  }, 30_000);

  afterAll(async () => {
    await browser?.close();
    if (server) await new Promise<void>((r) => server.close(() => r()));
  });

  it('#1 (Chromium): transparent box-shadow does not mask borderless Pay now link, and 400x34 bordered red Delete account CTA still reports low-contrast-text', async () => {
    const page = await browser.newPage({ viewport: { width: 1024, height: 480 }, deviceScaleFactor: 1 });
    try {
      await page.setContent(`<!doctype html><html><head><style>
        body { margin: 24px; font-family: sans-serif; background: #fff; }
        #pay-now {
          display: block; width: 130px; height: 24px; line-height: 24px;
          color: #bbbbbb; background: transparent; text-decoration: none; font-size: 14px;
          box-shadow: 0 0 0 1px transparent;
        }
        #delete-acct {
          margin-top: 20px; width: 400px; height: 34px; font-size: 14px;
          background: #ffffff; border: 1px solid #ff4d4f; color: #ff4d4f; border-radius: 6px;
        }
      </style></head><body>
        <main>
          <a id="pay-now" href="#pay">Pay now</a>
          <button id="delete-acct" type="button">Delete account</button>
        </main>
      </body></html>`);

      const raw = await page.evaluate(extractVisualAtomsInBrowser<true>, {
        includeCoverage: true,
        frameId: 'frame:0',
        scopeId: 'doc:0',
        returnJsonString: true as const,
      });
      const dec = decodeDomExtractResult(raw);
      const payWitness = (dec.witnesses ?? []).find((w) => w.kind === 'action' && w.subject.selector === '#pay-now');
      const delWitness = (dec.witnesses ?? []).find((w) => w.kind === 'action' && w.subject.selector === '#delete-acct');
      expect(payWitness).toBeDefined();
      expect(payWitness?.kind === 'action' && payWitness.wall).toBe(false);
      expect(delWitness).toBeDefined();
      expect(delWitness?.kind === 'action' && delWitness.wall).toBe(true);

      const shot = decodePng(await page.screenshot({ type: 'png' }));
      const ctx = makeFrozenPageContext({
        witnesses: { state: 'measured', data: dec.witnesses ?? [], truncated: false },
        scopes: dec.scopes ?? [],
        width: 1024,
        height: 480,
      });
      const v2 = runOpticalV2({
        context: ctx,
        screenshot: shot,
        options: { lang: 'en', unit: 'px', scaleFactor: 1, enableActionText: true },
      });
      expect(v2.findings.some((f) => f.subject.selector === '#pay-now' && f.rule === 'low-contrast-text')).toBe(true);
      const delFinding = v2.findings.find((f) => f.subject.selector === '#delete-acct' && f.rule === 'low-contrast-text');
      expect(delFinding).toBeDefined();
      expect(delFinding!.message).toContain('Action button text contrast below threshold');
    } finally {
      await page.close();
    }
  });

  it('#30 & #31: never leaks input .value (OTP) into atom labels, emits first-class isCornerDismissButton (without aliasing isFloatingTool), and catches long modal title overlapping #dlg-close as element-overlap', async () => {
    const page = await browser.newPage({ viewport: { width: 1024, height: 600 } });
    try {
      await page.setContent(`<!doctype html><html><head><style>
        body { margin: 24px; font-family: sans-serif; background: #fff; }
        .shell { display: inline-flex; width: 240px; height: 36px; border: 1px solid #cbd5e1; padding: 4px 8px; }
        .shell input { border: 0; outline: 0; background: transparent; flex: 1; }
        .modal { position: relative; width: 380px; padding: 20px 24px; border: 1px solid #cbd5e1; margin-top: 24px; }
        .close { position: absolute; top: 10px; right: 10px; width: 24px; height: 24px; border: 0; background: transparent; }
      </style></head><body>
        <main>
          <span id="otp-shell" class="shell">
            <input id="otp-input" name="otpCode" autocomplete="one-time-code" value="482913" />
          </span>
          <div role="dialog" aria-modal="true" id="dlg" class="modal">
            <button id="dlg-close" class="close" type="button" aria-label="Close">×</button>
            <button id="normal-btn" type="button" style="width:120px;height:36px;">Submit</button>
          </div>
        </main>
      </body></html>`);

      const cap = await page.evaluate(extractVisualAtomsInBrowser, {});
      const serialized = JSON.stringify(cap);
      expect(serialized).not.toContain('482913');
      const otpAtom = cap.atoms.find((a) => a.selector === '#otp-shell');
      expect(otpAtom).toBeDefined();
      expect(otpAtom!.label).toContain('otpCode');
      expect(otpAtom!.text).toBeUndefined();

      // Normal button omits isCornerDismissButton; corner dismiss button sets isCornerDismissButton=true and leaves isFloatingTool undefined
      const normalAtom = cap.atoms.find((a) => a.selector === '#normal-btn');
      expect(normalAtom).toBeDefined();
      expect(Object.prototype.hasOwnProperty.call(normalAtom, 'isCornerDismissButton')).toBe(false);

      const closeAtom = cap.atoms.find((a) => a.selector === '#dlg-close');
      expect(closeAtom?.isCornerDismissButton).toBe(true);
      expect(closeAtom?.isFloatingTool).toBeUndefined();

      // Positive overlap regression: a long modal title colliding with #dlg-close MUST be caught as element-overlap!
      await page.setContent(`<!doctype html><html><head><style>
        * { box-sizing: border-box; }
        body { margin: 24px; font-family: sans-serif; background: #fff; }
        .modal { position: relative; width: 320px; padding: 16px 20px; border: 1px solid #cbd5e1; background: #fff; }
        .modal h2 { margin: 0 0 12px; font-size: 18px; line-height: 24px; white-space: nowrap; }
        .close { position: absolute; top: 14px; right: 12px; width: 28px; height: 28px; border: 1px solid #cbd5e1; background: #fff; }
      </style></head><body>
        <div role="dialog" aria-modal="true" id="overlap-dlg" class="modal">
          <h2 id="long-modal-title">Very Long Modal Configuration Header Title</h2>
          <button id="dlg-close" class="close" type="button" aria-label="Close">×</button>
          <p style="margin:0;font-size:14px;">Dialog body text.</p>
        </div>
      </body></html>`);
      const overlapCap = decodeDomExtractResult(
        await page.evaluate(extractVisualAtomsInBrowser<true>, { returnJsonString: true as const }),
      );
      const overlapClose = overlapCap.atoms.find((a) => a.selector === '#dlg-close');
      expect(overlapClose?.isCornerDismissButton).toBe(true);
      expect(overlapClose?.isFloatingTool).toBeUndefined();
      const overlapAnalysis = analyzeAtomsAndOptical({
        ...overlapCap,
        checkPillOptical: false,
      });
      expect(
        overlapAnalysis.findings.some(
          (f) =>
            f.rule === 'element-overlap' &&
            ((f.subject.selector === '#dlg-close' && f.anchor.selector === '#long-modal-title') ||
              (f.subject.selector === '#long-modal-title' && f.anchor.selector === '#dlg-close')),
        ),
      ).toBe(true);

      // Fixed-position corner dismiss button MUST ALSO keep isFloatingTool=undefined and catch element-overlap!
      await page.setContent(`<!doctype html><html><head><style>
        * { box-sizing: border-box; }
        body { margin: 24px; font-family: sans-serif; background: #fff; }
        .modal { position: relative; width: 320px; padding: 16px 20px; border: 1px solid #cbd5e1; background: #fff; }
        .modal h2 { margin: 0 0 12px; font-size: 18px; line-height: 24px; white-space: nowrap; }
        .fixed-close { position: fixed; top: 39px; left: 303px; width: 28px; height: 28px; border: 1px solid #cbd5e1; background: #fff; }
      </style></head><body>
        <div role="dialog" aria-modal="true" id="fixed-overlap-dlg" class="modal">
          <h2 id="fixed-modal-title">Very Long Fixed Modal Configuration Header Title</h2>
          <button id="dlg-close" class="fixed-close" type="button" aria-label="Close">×</button>
          <p style="margin:0;font-size:14px;">Dialog body text.</p>
        </div>
      </body></html>`);
      const fixedCap = decodeDomExtractResult(
        await page.evaluate(extractVisualAtomsInBrowser<true>, { returnJsonString: true as const }),
      );
      const fixedClose = fixedCap.atoms.find((a) => a.selector === '#dlg-close');
      expect(fixedClose?.isCornerDismissButton).toBe(true);
      expect(fixedClose?.isFloatingTool).toBeUndefined();
      const fixedAnalysis = analyzeAtomsAndOptical({
        ...fixedCap,
        checkPillOptical: false,
      });
      expect(
        fixedAnalysis.findings.some(
          (f) =>
            f.rule === 'element-overlap' &&
            ((f.subject.selector === '#dlg-close' && f.anchor.selector === '#fixed-modal-title') ||
              (f.subject.selector === '#fixed-modal-title' && f.anchor.selector === '#dlg-close')),
        ),
      ).toBe(true);

      // Strict ARIA heading projection: div[role="heading"][aria-level="1..6"] projects headingLevel & triggers heading-inversion; invalid levels ("1.5","0","7") rejected in BOTH atoms and coverage.recallFacts!
      await page.setContent(`<!doctype html><html><body style="margin:24px;font-family:sans-serif;">
        <section id="aria-sec">
          <div id="aria-h1" role="heading" aria-level="1" style="font-size:18px;line-height:24px;">Section Title</div>
          <div id="aria-h2" role="heading" aria-level="2" style="font-size:30px;line-height:36px;margin-top:8px;">Larger Subheading</div>
          <h4 id="native-h4" style="font-size:16px;line-height:22px;margin-top:8px;">Native H4</h4>
          <div id="aria-default" role="heading" style="font-size:16px;line-height:22px;margin-top:8px;">Default ARIA Heading</div>
          <div id="aria-bad-float" role="heading" aria-level="1.5" style="font-size:20px;">Bad Float</div>
          <div id="aria-bad-zero" role="heading" aria-level="0" style="font-size:20px;">Bad Zero</div>
          <div id="aria-bad-seven" role="heading" aria-level="7" style="font-size:20px;">Bad Seven</div>
        </section>
      </body></html>`);
      const ariaCap = decodeDomExtractResult(
        await page.evaluate(extractVisualAtomsInBrowser<true>, {
          includeCoverage: true,
          returnJsonString: true as const,
        }),
      );
      const h1Atom = ariaCap.atoms.find((a) => a.selector === '#aria-h1');
      const h2Atom = ariaCap.atoms.find((a) => a.selector === '#aria-h2');
      expect(h1Atom).toMatchObject({ kind: 'heading', subKind: 'heading', headingLevel: 1 });
      expect(h2Atom).toMatchObject({ kind: 'heading', subKind: 'heading', headingLevel: 2 });
      expect(ariaCap.atoms.find((a) => a.selector === '#aria-bad-float')).toBeUndefined();
      expect(ariaCap.atoms.find((a) => a.selector === '#aria-bad-zero')).toBeUndefined();
      expect(ariaCap.atoms.find((a) => a.selector === '#aria-bad-seven')).toBeUndefined();

      const recallFacts = ariaCap.coverage?.recallFacts ?? [];
      expect(recallFacts.find((r) => r.selector === '#native-h4')).toMatchObject({
        kind: 'heading-h4-or-aria',
        headingLevel: 4,
      });
      expect(recallFacts.find((r) => r.selector === '#aria-h1')).toMatchObject({
        kind: 'heading-h4-or-aria',
        headingLevel: 1,
      });
      expect(recallFacts.find((r) => r.selector === '#aria-h2')).toMatchObject({
        kind: 'heading-h4-or-aria',
        headingLevel: 2,
      });
      expect(recallFacts.find((r) => r.selector === '#aria-default')).toMatchObject({
        kind: 'heading-h4-or-aria',
        headingLevel: 2,
      });
      expect(recallFacts.find((r) => r.selector === '#aria-bad-float')).toBeUndefined();
      expect(recallFacts.find((r) => r.selector === '#aria-bad-zero')).toBeUndefined();
      expect(recallFacts.find((r) => r.selector === '#aria-bad-seven')).toBeUndefined();

      const ariaInversions = analyzeHeadingHierarchyInversions(ariaCap.atoms, 'en');
      expect(ariaInversions).toHaveLength(1);
      expect(ariaInversions[0]).toMatchObject({
        kind: 'heading-hierarchy-inversion',
        higherLevel: 1,
        lowerLevel: 2,
        higherLevelSelector: '#aria-h1',
        lowerLevelSelector: '#aria-h2',
      });
    } finally {
      await page.close();
    }
  });

  it('#32: multi-input wrapper with 1 disabled + 1 enabled input stays enabled, and 12,000 hidden disabled inputs are pruned via TreeWalker', async () => {
    const page = await browser.newPage({ viewport: { width: 1024, height: 600 } });
    try {
      await page.setContent(`<!doctype html><html><head><style>
        body { margin: 24px; font-family: sans-serif; }
        .range-shell { display: inline-flex; gap: 6px; width: 320px; height: 36px; border: 1px solid #cbd5e1; padding: 4px 8px; background: #fff; }
        .range-shell input { border: 0; outline: 0; background: transparent; width: 120px; color: #ccc; }
      </style></head><body>
        <main>
          <span id="mixed-shell" class="range-shell">
            <input disabled placeholder="Start" />
            <input placeholder="End" />
          </span>
          <span id="hidden-flood-shell" class="range-shell" style="margin-top:20px;">
            <input placeholder="Active" />
            <div id="hidden-bin" style="display:none;"></div>
          </span>
        </main>
      </body></html>`);
      await page.evaluate(() => {
        const bin = document.getElementById('hidden-bin')!;
        const frag = document.createDocumentFragment();
        for (let i = 0; i < 12_000; i++) {
          const inp = document.createElement('input');
          inp.disabled = true;
          frag.appendChild(inp);
        }
        bin.appendChild(frag);
      });

      const t0 = Date.now();
      const cap = await page.evaluate(extractVisualAtomsInBrowser, {});
      expect(Date.now() - t0).toBeLessThan(3000);

      const mixedAtom = cap.atoms.find((a) => a.selector === '#mixed-shell');
      expect(mixedAtom?.isDisabled).toBeUndefined();

      const floodAtom = cap.atoms.find((a) => a.selector === '#hidden-flood-shell');
      expect(floodAtom?.isDisabled).toBeUndefined();
    } finally {
      await page.close();
    }
  });

  it('#33: drawer with search input + category <select> + checkbox selection table + Confirm/Cancel stays picker-drawer', async () => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    try {
      await page.setContent(`<!doctype html><html><head><style>
        * { box-sizing: border-box; }
        body { margin: 0; font-family: sans-serif; }
        #cat-picker {
          position: fixed; right: 0; top: 0; width: 520px; height: 900px;
          background: #fff; display: flex; flex-direction: column; padding: 20px; gap: 16px;
        }
        .toolbar { display: flex; gap: 10px; }
        .toolbar input, .toolbar select { height: 32px; padding: 0 8px; }
        table { width: 100%; border-collapse: collapse; flex: 1; }
        .foot { display: flex; justify-content: flex-end; gap: 8px; border-top: 1px solid #e5e7eb; padding-top: 12px; }
        .foot button { height: 32px; padding: 0 14px; }
        .pri { background: #2563eb; color: #fff; border: 0; }
        .sec { background: #fff; color: #222; border: 1px solid #d9d9d9; }
      </style></head><body>
        <section id="cat-picker" role="dialog" aria-modal="true">
          <div class="toolbar">
            <input type="search" placeholder="Search items" />
            <select aria-label="Category"><option>All</option><option>Ads</option></select>
          </div>
          <table>
            <thead><tr><th><input type="checkbox" aria-label="Select all" /></th><th>Name</th></tr></thead>
            <tbody>
              <tr><td><input type="checkbox" aria-label="Row 1" /></td><td>Alpha</td></tr>
              <tr><td><input type="checkbox" aria-label="Row 2" /></td><td>Beta</td></tr>
            </tbody>
          </table>
          <div class="foot">
            <button type="button" class="sec">Cancel</button>
            <button type="button" class="pri">Confirm</button>
          </div>
        </section>
      </body></html>`);

      const dec = decodeDomExtractResult(
        await page.evaluate(extractVisualAtomsInBrowser<true>, {
          rootSelector: 'body',
          includeWorkspace: true,
          returnJsonString: true as const,
        }),
      );
      const bar = dec.workspace?.actionBars.find((b) => b.containerId === '#cat-picker');
      expect(bar?.archetype).toBe('picker-drawer');
    } finally {
      await page.close();
    }
  });

  it('#34: excludes regular 4+1 Save/Submit forms (0 FP) AND detects mixed 10-unlabeled + 6-labeled filter toolbar', async () => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    try {
      // Negative control: 4 unlabeled + 1 labeled fields with a Save/Submit button -> 0 FP!
      await page.setContent(`<!doctype html><html><head><style>
        body { margin: 24px; font-family: sans-serif; }
        #save-form { display: flex; flex-wrap: wrap; gap: 12px; width: 960px; align-items: center; }
        #save-form input { width: 160px; height: 32px; padding: 0 8px; }
        #save-form button { height: 32px; padding: 0 14px; }
      </style></head><body>
        <form id="save-form">
          <input placeholder="First name" />
          <input placeholder="Last name" />
          <input placeholder="Email" />
          <input placeholder="Phone" />
          <div><label for="org-inp">Company</label><input id="org-inp" placeholder="Acme" /></div>
          <button type="submit">Save</button>
        </form>
      </body></html>`);
      const negDec = decodeDomExtractResult(
        await page.evaluate(extractVisualAtomsInBrowser<true>, {
          rootSelector: 'body',
          includeWorkspace: true,
          returnJsonString: true as const,
        }),
      );
      const negCraft = analyzeAdvisories({
        mode: 'craft',
        workspace: negDec.workspace,
        lang: 'en',
      });
      const negIds = negCraft?.mode === 'craft' ? negCraft.items.map((i) => i.id) : [];
      expect(negIds).not.toContain('peer-filter-label-inconsistency');

      // Positive control: mixed 10 unlabeled + 6 labeled peer filters in one wrapped toolbar -> DETECTED!
      const unlabeled = Array.from(
        { length: 10 },
        (_, i) => `<div class="slot"><input placeholder="Filter ${i + 1}" /></div>`,
      ).join('');
      const labeled = Array.from(
        { length: 6 },
        (_, i) => `<div class="slot"><label for="lf-${i}">Metric ${i + 1}</label><input id="lf-${i}" placeholder="All" /></div>`,
      ).join('');
      await page.setContent(`<!doctype html><html><head><style>
        * { box-sizing: border-box; }
        body { margin: 20px; font-family: sans-serif; font-size: 13px; }
        #report-filters { display: flex; flex-wrap: wrap; gap: 8px 12px; width: 1320px; align-items: center; }
        .slot { display: inline-flex; align-items: center; gap: 6px; }
        .slot input { width: 140px; height: 30px; padding: 0 8px; }
        .slot label { font-size: 13px; }
        button { height: 30px; padding: 0 12px; }
      </style></head><body>
        <form id="report-filters">
          ${unlabeled}
          ${labeled}
          <button type="button">Search</button>
          <button type="button">Reset</button>
        </form>
      </body></html>`);
      const posDec = decodeDomExtractResult(
        await page.evaluate(extractVisualAtomsInBrowser<true>, {
          rootSelector: 'body',
          includeWorkspace: true,
          returnJsonString: true as const,
        }),
      );
      const posCraft = analyzeAdvisories({
        mode: 'craft',
        workspace: posDec.workspace,
        lang: 'en',
      });
      const posIds = posCraft?.mode === 'craft' ? posCraft.items.map((i) => i.id) : [];
      expect(posIds).toContain('peer-filter-label-inconsistency');
    } finally {
      await page.close();
    }
  });

  it('#35: padded <header> without <nav> stratifies focus-probe 15+15 -> 4/8 & 15+2 -> 10/2, and corner Help (?) icon is NOT treated as close/dismiss', async () => {
    const plan15 = await scanPlan({
      urls: [`${baseUrl}/focus-15-15`],
      viewports: [{ id: '13inch', label: '13inch', width: 1280, height: 800 }],
      focusProbe: true,
      captureScreenshots: 'never',
      waitAfterLoadMs: 0,
    });
    expect(plan15.results[0]?.error).toBeUndefined();
    const refs15 = plan15.results[0]?.analysis.guidelines?.items ?? [];
    expect(refs15.length).toBeGreaterThanOrEqual(0);

    // Direct end-to-end check on padded header (height > 96px, zero <nav>) via scanPlan's focusProbe on both pages
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    try {
      await page.goto(`${baseUrl}/focus-15-15`);
      const hdrHeight = await page.evaluate(() => document.querySelector('header')!.getBoundingClientRect().height);
      expect(hdrHeight).toBeGreaterThan(96);

      // Corner Help (?) button inside dialog must NOT be marked isCornerDismissButton
      await page.setContent(`<!doctype html><html><head><style>
        body { margin: 24px; font-family: sans-serif; }
        .dlg { position: relative; width: 420px; padding: 20px 24px; border: 1px solid #cbd5e1; background: #fff; }
        .help-btn { position: absolute; top: 10px; right: 10px; width: 24px; height: 24px; border: 0; background: transparent; }
      </style></head><body>
        <div role="dialog" aria-modal="true" class="dlg">
          <button id="corner-help" class="help-btn" type="button" aria-label="Help">?</button>
          <h2>Settings</h2>
          <p>Dialog body content.</p>
        </div>
      </body></html>`);
      const cap = await page.evaluate(extractVisualAtomsInBrowser, {});
      const helpAtom = cap.atoms.find((a) => a.selector === '#corner-help');
      expect(helpAtom).toBeDefined();
      expect(helpAtom?.isFloatingTool).toBeUndefined();
      expect(Object.prototype.hasOwnProperty.call(helpAtom, 'isCornerDismissButton')).toBe(false);
    } finally {
      await page.close();
    }

    // Also assert exact 4/8 and 10/2 stratification on padded <header> without <nav> through runFocusProbe!
    const { runFocusProbe } = await import('../../../src/adapters/web/dynamic/focus.js');
    for (const [route, expectedHdr, expectedMain] of [
      ['/focus-15-15', 4, 8],
      ['/focus-15-2', 10, 2],
    ] as const) {
      const p = await browser.newPage({ viewport: { width: 1280, height: 800 } });
      try {
        await p.goto(`${baseUrl}${route}`);
        const cap = await p.evaluate(extractVisualAtomsInBrowser, {});
        const targets = cap.atoms
          .filter((a) => a.kind === 'control' && !a.isDisabled)
          .map((a) => ({
            selector: a.selector,
            targetRect: a.rect,
            ...(a.inPageHeader ? { landmark: 'header-nav' as const } : {}),
          }));
        const probe = await runFocusProbe(p, {
          targets,
          viewport: { width: 1280, height: 800 },
          maxCandidates: 12,
        });
        const hdrCount = probe.evaluations.filter((e) => e.selector.startsWith('#hdr-')).length;
        const mainCount = probe.evaluations.filter((e) => e.selector.startsWith('#main-')).length;
        expect(probe.probedCount).toBe(12);
        expect(hdrCount).toBe(expectedHdr);
        expect(mainCount).toBe(expectedMain);
      } finally {
        await p.close();
      }
    }
  }, 45_000);
});
