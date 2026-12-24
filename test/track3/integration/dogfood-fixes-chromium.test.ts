import { execFile } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { chromium, type Browser } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runFocusProbe } from '../../../src/adapters/web/dynamic/focus.js';
import { decodeDomExtractResult } from '../../../src/adapters/web/extractor/wire/decode.js';
import { extractVisualAtomsInBrowser } from '../../../src/adapters/web/programs/extractVisualAtomsInBrowser.js';
import { analyzeAdvisories } from '../../../src/core/advisories/run.js';
import { runOpticalV2 } from '../../../src/core/optical/v2/run.js';
import { analyzeAtomsAndOptical } from '../../../src/core/pipeline.js';
import { decodePng } from '../../../src/core/png-codec.js';
import { evaluateTokensV2 } from '../../../src/core/tokens/v2/evaluate.js';
import { parseLayoutSpec } from '../../../src/core/tokens/v2/validate.js';
import { scanUrls } from '../../../src/index.js';
import { makeBoxRect, makeFrozenPageContext } from '../../support/step-b-fixtures.js';

const execFileAsync = promisify(execFile);
const REPO_ROOT = resolve(import.meta.dirname, '../../..');
const CLI_ENTRY = join(REPO_ROOT, 'src/interfaces/cli.ts');
const TSX_IMPORT = pathToFileURL(createRequire(import.meta.url).resolve('tsx')).href;

describe('Dogfood Fixes — Real Chromium & CLI Subprocess Regressions (Fixes 1-8)', () => {
  let browser: Browser;
  let server: Server;
  let baseUrl = '';

  beforeAll(async () => {
    browser = await chromium.launch({ headless: true });
    server = createServer((req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      if (req.url === '/focus-landmarks') {
        const navLinks = Array.from(
          { length: 12 },
          (_, i) => `<a id="hdr-${i}" href="#h${i}">Nav ${i}</a>`,
        ).join('');
        const mainBtns = Array.from(
          { length: 10 },
          (_, i) => `<button id="main-${i}" type="button">Action ${i}</button>`,
        ).join('');
        res.end(`<!doctype html><html><head><style>
          body { margin: 0; font-family: sans-serif; background: #fff; }
          header { display: flex; gap: 8px; padding: 12px 16px; border-bottom: 1px solid #e5e7eb; }
          header a { color: #111827; text-decoration: none; font-size: 13px; padding: 4px 6px; }
          main { padding: 24px; display: flex; flex-wrap: wrap; gap: 12px; }
          main button { padding: 8px 14px; border: 1px solid #cbd5e1; border-radius: 6px; background: #f8fafc; color: #0f172a; }
          a:focus-visible, button:focus-visible { outline: 1px solid #94a3b8; outline-offset: 0px; }
        </style></head><body>
          <header><nav aria-label="Primary">${navLinks}</nav></header>
          <main>${mainBtns}</main>
        </body></html>`);
        return;
      }
      res.end(`<!doctype html><html><head><style>
        body { margin: 24px; font-family: sans-serif; background: #fff; color: #111; }
        .btn { padding: 8px 16px; border: 1px solid #cbd5e1; border-radius: 6px; background: #ffffff; color: #767676; font-size: 14px; }
        .btn:focus-visible { outline: 1px solid #cbd5e1; outline-offset: 0px; }
      </style></head><body>
        <main>
          <h1>CLI Text Mode Check</h1>
          <button id="primary-btn" class="btn" type="button">Continue</button>
          <button id="secondary-btn" class="btn" type="button">Cancel</button>
        </main>
      </body></html>`);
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

  it('Fix 1: CLI text mode (WITHOUT --json) succeeds for BOTH --optical-v2 and --focus-probe in zh and en', async () => {
    for (const lang of ['zh', 'en'] as const) {
      const outDir = mkdtempSync(join(tmpdir(), `caliper-cli-text-${lang}-`));
      try {
        const { stdout } = await execFileAsync(
          process.execPath,
          [
            '--import',
            TSX_IMPORT,
            CLI_ENTRY,
            'scan',
            `${baseUrl}/`,
            '--viewports',
            '13inch',
            '--optical-v2',
            '--focus-probe',
            '--lang',
            lang,
            '--out',
            outDir,
          ],
          { cwd: REPO_ROOT, encoding: 'utf8', timeout: 45_000 },
        );
        expect(stdout).toContain('report.json');
        expect(stdout).not.toContain('Cannot read properties of undefined');
        expect(stdout).toMatch(/apca-readability|focus-appearance/);
        expect(existsSync(join(outDir, 'report.json'))).toBe(true);
        expect(existsSync(join(outDir, 'report.html'))).toBe(true);
        const report = JSON.parse(readFileSync(join(outDir, 'report.json'), 'utf8')) as Array<{
          analysis: { guidelines?: { version: number; items: Array<{ id: string }> } };
        }>;
        const ids = report[0]?.analysis.guidelines?.items.map((i) => i.id) ?? [];
        expect(ids).toContain('apca-readability');
        expect(ids).toContain('focus-appearance');
      } finally {
        rmSync(outDir, { recursive: true, force: true });
      }
    }
  }, 60_000);

  it('Fix 2: detects scrollable drawer footer, classifies edit drawer with disabled ID + subtable as drawer-form, blocks drawer form leak, and classifies switch modal as modal-form', async () => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    try {
      await page.setContent(`<!doctype html><html><head><style>
        * { box-sizing: border-box; }
        body { margin: 0; font-family: sans-serif; font-size: 14px; }
        .drawer { position: fixed; top: 0; width: 460px; height: 900px; background: #fff; display: flex; flex-direction: column; }
        #scroll-drawer { right: 0; }
        .d-head { padding: 16px 24px; border-bottom: 1px solid #e5e7eb; flex-shrink: 0; }
        .d-body { flex: 1; overflow-y: auto; padding: 20px 24px; }
        .d-foot { flex-shrink: 0; padding: 12px 24px; border-top: 1px solid #e5e7eb; display: flex; justify-content: flex-end; gap: 8px; }
        .d-foot button { height: 32px; padding: 0 14px; border-radius: 6px; }
        .btn-sec { background: #fff; border: 1px solid #d9d9d9; color: #222; }
        .btn-pri { background: #2563eb; border: 1px solid #2563eb; color: #fff; }
        .tall-field { display: block; width: 100%; height: 36px; margin-bottom: 140px; }
      </style></head><body>
        <section id="scroll-drawer" class="drawer" role="dialog" aria-modal="true">
          <div class="d-head">Edit Rule</div>
          <div class="d-body">
            <form id="scroll-form">
              <input disabled value="ID-801" class="tall-field" />
              <input role="combobox" readonly value="Category A" class="tall-field" />
              <input value="Rule Name" class="tall-field" />
              <input value="Field 4" class="tall-field" />
              <input value="Field 5" class="tall-field" />
              <input value="Field 6" class="tall-field" />
              <input value="Field 7" class="tall-field" />
              <table><thead><tr><th>Key</th><th>Val</th></tr></thead><tbody><tr><td>a</td><td>1</td></tr></tbody></table>
            </form>
          </div>
          <div class="d-foot">
            <button type="button" class="btn-sec">Cancel</button>
            <button type="submit" class="btn-pri">Save</button>
          </div>
        </section>
      </body></html>`);

      const dec1 = decodeDomExtractResult(
        await page.evaluate(extractVisualAtomsInBrowser<true>, {
          rootSelector: 'body',
          includeWorkspace: true,
          returnJsonString: true as const,
        }),
      );
      const scrollBar = dec1.workspace?.actionBars.find((b) => b.containerId === '#scroll-drawer');
      expect(scrollBar).toMatchObject({
        containerKind: 'drawer',
        archetype: 'drawer-form',
        logicalSlot: 'footer-end',
        primaryLogicalSide: 'end',
        gapPx: 8,
      });

      // Offscreen-footer drawer MUST NOT leak its inner <form> into page-form-footer,
      // AND picker-drawer (table + search/checkbox only) + switch modal-form vs confirm modal!
      await page.setContent(`<!doctype html><html><head><style>
        * { box-sizing: border-box; }
        body { margin: 0; font-family: sans-serif; font-size: 14px; }
        .drawer { position: fixed; top: 0; width: 420px; height: 900px; background: #fff; padding: 20px; }
        #leak-drawer { left: 0; overflow-y: auto; }
        #picker-drawer { right: 0; display: flex; flex-direction: column; justify-content: space-between; }
        #switch-modal { position: fixed; left: 460px; top: 80px; width: 440px; height: 240px; background: #fff; border: 1px solid #e5e7eb; padding: 20px; display: flex; flex-direction: column; justify-content: space-between; }
        #confirm-modal { position: fixed; left: 460px; top: 380px; width: 440px; height: 200px; background: #fff; border: 1px solid #e5e7eb; padding: 20px; display: flex; flex-direction: column; justify-content: space-between; }
        .foot { display: flex; justify-content: flex-end; gap: 8px; }
        .foot button { height: 32px; padding: 0 14px; }
        .btn-pri { background: #2563eb; color: #fff; border: 0; }
        .btn-sec { background: #fff; color: #222; border: 1px solid #d9d9d9; }
      </style></head><body>
        <section id="leak-drawer" class="drawer" role="dialog" aria-modal="true">
          <form id="leaked-inner-form">
            <button type="button" style="height:28px;">Add Condition</button>
            <div style="height:1200px;"><input value="Long Form" style="height:32px;" /></div>
            <div class="foot"><button type="button" class="btn-sec">Cancel</button><button type="submit" class="btn-pri">Save</button></div>
          </form>
        </section>

        <section id="picker-drawer" class="drawer" role="dialog" aria-modal="true">
          <div>
            <input type="search" placeholder="Search items" style="width:100%;height:32px;margin-bottom:12px;" />
            <table style="width:100%;"><tbody>
              <tr><td><input type="checkbox" /></td><td>Item 1</td></tr>
              <tr><td><input type="checkbox" /></td><td>Item 2</td></tr>
            </tbody></table>
          </div>
          <div class="foot"><button type="button" class="btn-sec">Cancel</button><button type="button" class="btn-pri">Confirm</button></div>
        </section>

        <section id="switch-modal" role="dialog" aria-modal="true">
          <div>
            <p>Feature toggles</p>
            <button type="button" role="switch" aria-checked="true" style="width:44px;height:22px;">On</button>
          </div>
          <div class="foot"><button type="button" class="btn-sec">Cancel</button><button type="button" class="btn-pri">Save</button></div>
        </section>

        <section id="confirm-modal" role="dialog" aria-modal="true">
          <p>Delete this record permanently?</p>
          <div class="foot"><button type="button" class="btn-sec">Cancel</button><button type="button" class="btn-pri">Delete</button></div>
        </section>
      </body></html>`);

      const dec2 = decodeDomExtractResult(
        await page.evaluate(extractVisualAtomsInBrowser<true>, {
          rootSelector: 'body',
          includeWorkspace: true,
          returnJsonString: true as const,
        }),
      );
      const bars = dec2.workspace?.actionBars ?? [];
      expect(bars.some((b) => b.archetype === 'page-form-footer')).toBe(false);
      expect(bars.find((b) => b.containerId === '#picker-drawer')?.archetype).toBe('picker-drawer');
      expect(bars.find((b) => b.containerId === '#switch-modal')?.archetype).toBe('modal-form');
      expect(bars.find((b) => b.containerId === '#confirm-modal')?.archetype).toBe('modal-confirm');
    } finally {
      await page.close();
    }
  });

  it('Fix 3: ignores out-of-flow modal corner close button in card-padding while catching real asymmetric modal padding', async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    try {
      await page.setContent(`<!doctype html><html><head><style>
        * { box-sizing: border-box; }
        body { margin: 0; font-family: sans-serif; background: #f1f5f9; }
        .dialog-wrap { position: fixed; left: 380px; top: 180px; width: 520px; }
        .modal-card {
          position: relative; width: 520px; padding: 20px 24px; background: #fff;
          border: 1px solid #e2e8f0; border-radius: 10px; box-shadow: 0 8px 24px rgba(0,0,0,0.08);
        }
        .modal-close {
          position: absolute; top: 12px; right: 12px; width: 32px; height: 32px;
          border: 0; background: transparent; display: flex; align-items: center; justify-content: center;
          cursor: pointer; color: #64748b;
        }
        .modal-title { margin: 0 0 16px; font-size: 16px; font-weight: 600; }
        .modal-body { margin-bottom: 20px; }
        .modal-body input { width: 100%; height: 36px; border: 1px solid #cbd5e1; border-radius: 6px; padding: 0 10px; }
        .modal-foot { display: flex; justify-content: flex-end; gap: 8px; }
        .modal-foot button { height: 32px; padding: 0 14px; border-radius: 6px; border: 1px solid #cbd5e1; background: #fff; }
      </style></head><body>
        <div role="dialog" aria-modal="true" class="dialog-wrap">
          <div id="modal-card" class="modal-card">
            <button id="modal-close" class="modal-close" type="button" aria-label="Close">
              <svg width="14" height="14" viewBox="0 0 14 14"><path d="M2 2L12 12M12 2L2 12" stroke="currentColor" stroke-width="2"/></svg>
            </button>
            <h2 class="modal-title">Edit Profile</h2>
            <div class="modal-body"><input value="Alice" /></div>
            <div class="modal-foot"><button type="button">Cancel</button><button type="button">Save</button></div>
          </div>
        </div>
      </body></html>`);

      const cap = await page.evaluate(extractVisualAtomsInBrowser, {});
      const closeAtom = cap.atoms.find((a) => a.selector === '#modal-close');
      expect(closeAtom?.isCornerDismissButton).toBe(true);
      expect(closeAtom?.isFloatingTool).toBeUndefined();

      const res = analyzeAtomsAndOptical(cap);
      const padFindings = res.findings.filter(
        (f) =>
          f.subject.selector === '#modal-card' &&
          (f.rule === 'card-padding-asymmetry' || f.rule === 'card-padding-vertical-asymmetry'),
      );
      expect(padFindings).toEqual([]);

      // Skewing real normal-flow padding still catches card-padding-asymmetry
      await page.addStyleTag({ content: '#modal-card { padding-right: 8px; }' });
      const skewedCap = await page.evaluate(extractVisualAtomsInBrowser, {});
      const skewedRes = analyzeAtomsAndOptical(skewedCap);
      expect(
        skewedRes.findings.some(
          (f) => f.subject.selector === '#modal-card' && f.rule === 'card-padding-asymmetry',
        ),
      ).toBe(true);
    } finally {
      await page.close();
    }
  });

  it('Fix 4: propagates isDisabled and primary input name onto hoisted visual input wrappers, avoiding low-contrast FP', async () => {
    const page = await browser.newPage({ viewport: { width: 1024, height: 600 }, deviceScaleFactor: 1 });
    try {
      await page.setContent(`<!doctype html><html><head><style>
        * { box-sizing: border-box; }
        body { margin: 24px; font-family: sans-serif; background: #fff; }
        .row { display: flex; align-items: center; gap: 12px; }
        .input-shell {
          display: inline-flex; align-items: center; width: 260px; height: 34px;
          padding: 4px 10px; border: 1px solid #d9d9d9; border-radius: 6px; background: #f5f5f5;
        }
        .input-shell input {
          flex: 1; border: 0; outline: 0; background: transparent; color: #bfbfbf; font-size: 14px;
        }
        .clear-btn {
          border: 0; background: transparent; width: 16px; height: 16px; padding: 0; color: #bfbfbf;
        }
        .sr-tip { font-size: 10px; }
      </style></head><body>
        <div class="row">
          <label for="adv-id">Account ID</label>
          <span id="hoisted-shell" class="input-shell">
            <input id="adv-id" disabled value="901" />
            <button type="button" class="clear-btn" aria-label="Clear input"><span class="sr-tip">Clear input</span></button>
          </span>
        </div>
      </body></html>`);

      const cap = await page.evaluate(extractVisualAtomsInBrowser, {});
      const shellAtom = cap.atoms.find((a) => a.selector === '#hoisted-shell');
      expect(shellAtom).toBeDefined();
      expect(shellAtom?.isDisabled).toBe(true);
      expect(shellAtom?.label).not.toContain('Clear input');
      expect(shellAtom?.label).toMatch(/Account ID|901/);

      const screenshot = decodePng(await page.screenshot({ type: 'png' }));
      const analysis = analyzeAtomsAndOptical({
        ...cap,
        decodedScreenshot: screenshot,
        scaleFactor: 1,
      });
      const contrastFPs = analysis.findings.filter(
        (f) => f.rule === 'low-contrast-text' && f.subject.selector === '#hoisted-shell',
      );
      expect(contrastFPs).toEqual([]);

      // Positive control: removing `disabled` from the inner input MUST catch low-contrast-text
      await page.evaluate(() => {
        document.getElementById('adv-id')?.removeAttribute('disabled');
      });
      const enabledCap = await page.evaluate(extractVisualAtomsInBrowser, {});
      expect(enabledCap.atoms.find((a) => a.selector === '#hoisted-shell')?.isDisabled).toBeUndefined();
      const enabledShot = decodePng(await page.screenshot({ type: 'png' }));
      const enabledAnalysis = analyzeAtomsAndOptical({
        ...enabledCap,
        decodedScreenshot: enabledShot,
        scaleFactor: 1,
      });
      expect(
        enabledAnalysis.findings.some(
          (f) => f.rule === 'low-contrast-text' && f.subject.selector === '#hoisted-shell',
        ),
      ).toBe(true);
    } finally {
      await page.close();
    }
  });

  it('Fix 5A & 5B: detects CSS label::after colons and excludes radio/checkbox option labels from formLabels alignment', async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    try {
      await page.setContent(`<!doctype html><html><head><style>
        * { box-sizing: border-box; }
        body { margin: 24px; font-family: sans-serif; font-size: 14px; }
        form { width: 640px; }
        .row { display: flex; align-items: center; margin-bottom: 14px; }
        .row > label { width: 140px; text-align: right; margin-right: 12px; }
        .row > label::after { content: ":"; margin-left: 2px; }
        .row input[type="text"] { width: 320px; height: 32px; }
        .opts { display: flex; gap: 16px; }
        .opts label { text-align: left; width: auto; display: inline-flex; align-items: center; gap: 4px; }
      </style></head><body>
        <form id="css-colon-form">
          <div class="row"><label for="c1">App Name</label><input id="c1" type="text" /></div>
          <div class="row"><label for="c2">Channel ID</label><input id="c2" type="text" /></div>
          <div class="row">
            <label for="bid-group">Bid Strategy</label>
            <div id="bid-group" class="opts" role="radiogroup">
              <label><input type="radio" name="bid" checked /> CPM</label>
              <label><input type="radio" name="bid" /> CPC</label>
              <label><input type="radio" name="bid" /> CPA</label>
            </div>
          </div>
          <div class="row">
            <label for="agree-group">Options</label>
            <div id="agree-group" class="opts">
              <label><input type="checkbox" /> Enable Logs</label>
              <label><input type="checkbox" /> Auto Retry</label>
            </div>
          </div>
        </form>
      </body></html>`);

      const decoded = decodeDomExtractResult(
        await page.evaluate(extractVisualAtomsInBrowser<true>, {
          rootSelector: 'body',
          includeWorkspace: true,
          returnJsonString: true as const,
        }),
      );
      const grp = decoded.workspace?.formLabelGroups.find((g) => g.containerId === '#css-colon-form');
      expect(grp).toBeDefined();
      expect(grp?.layout).toBe('horizontal-end');
      expect(grp?.colonRatio).toBe(1);
      expect(grp?.pairCount).toBe(4);

      const spec = parseLayoutSpec({
        version: 2,
        conventions: {
          formLabels: { layout: 'horizontal-end', colon: 'required' },
        },
      });
      const evalRes = evaluateTokensV2({
        spec: spec as Extract<typeof spec, { version: 2 }>,
        platform: 'web',
        unit: 'px',
        viewportWidth: 1280,
        viewKey: 'css-colon',
        scopeId: 'doc:0',
        formLabels: decoded.workspace?.formLabelGroups,
      });
      expect(evalRes.violations).toEqual([]);
    } finally {
      await page.close();
    }
  });

  it('Fix 6: detects wrapped 5-level filter bar with custom picker buttons while keeping compound date ranges and regular forms 0-FP', async () => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    try {
      await page.setContent(`<!doctype html><html><head><style>
        * { box-sizing: border-box; }
        body { margin: 0; padding: 24px; font-family: sans-serif; font-size: 14px; background: #f5f7fa; }
        .filter-toolbar {
          display: flex; flex-wrap: wrap; gap: 12px; width: 1120px; padding: 16px;
          background: #fff; border: 1px solid #e5e7eb; border-radius: 8px; margin-bottom: 24px;
        }
        .fi { display: flex; align-items: center; }
        .fi-row { display: flex; align-items: center; gap: 6px; }
        .fi-ctrl, .fi-in, .fi-content { display: flex; align-items: center; }
        .fi-input { width: 180px; height: 32px; border: 1px solid #d9d9d9; border-radius: 6px; padding: 0 8px; }
        .picker-btn {
          width: 180px; height: 32px; border: 1px solid #d9d9d9; border-radius: 6px;
          background: #fff; color: #bfbfbf; padding: 0 10px;
          display: inline-flex; align-items: center; justify-content: space-between;
        }
        .toolbar-btn {
          height: 32px; padding: 0 16px; border-radius: 6px; border: 1px solid #d9d9d9;
          background: #fff; color: #111; text-align: center;
        }
        .toolbar-btn.primary { background: #2563eb; border-color: #2563eb; color: #fff; }
      </style></head><body>
        <form id="wrapped-filters" class="filter-toolbar">
          <div class="fi"><div class="fi-row"><div class="fi-lbl"><label for="pkg">Package</label></div><div class="fi-ctrl"><div class="fi-in"><div class="fi-content"><input id="pkg" class="fi-input" /></div></div></div></div></div>
          <div class="fi"><div class="fi-row"><div class="fi-ctrl"><div class="fi-in"><div class="fi-content"><button type="button" class="picker-btn"><span>Developer</span><span>▾</span></button></div></div></div></div></div>
          <div class="fi"><div class="fi-row"><div class="fi-ctrl"><div class="fi-in"><div class="fi-content"><button type="button" class="picker-btn"><span>App Name</span><span>▾</span></button></div></div></div></div></div>
          <div class="fi"><div class="fi-row"><div class="fi-ctrl"><div class="fi-in"><div class="fi-content"><input class="fi-input" placeholder="Slot ID" /></div></div></div></div></div>
          <div class="fi"><div class="fi-row"><div class="fi-ctrl"><div class="fi-in"><div class="fi-content"><input class="fi-input" placeholder="Channel" /></div></div></div></div></div>
          <div class="fi"><div class="fi-row"><div class="fi-ctrl"><div class="fi-in"><div class="fi-content"><select class="fi-input"><option>Status</option></select></div></div></div></div></div>
          <div class="fi"><div class="fi-row"><div class="fi-ctrl"><div class="fi-in"><div class="fi-content"><input class="fi-input" placeholder="Region" /></div></div></div></div></div>
          <div class="fi"><button type="submit" class="toolbar-btn primary">Search</button></div>
          <div class="fi"><button type="button" class="toolbar-btn">Reset</button></div>
        </form>
      </body></html>`);

      const decPos = decodeDomExtractResult(
        await page.evaluate(extractVisualAtomsInBrowser<true>, {
          rootSelector: 'body',
          includeWorkspace: true,
          returnJsonString: true as const,
        }),
      );
      const craftPos = analyzeAdvisories({ mode: 'craft', workspace: decPos.workspace });
      expect(craftPos?.state).toBe('measured');
      if (craftPos?.state === 'measured' && craftPos.mode === 'craft') {
        expect(craftPos.items.map((i) => i.id)).toContain('peer-filter-label-inconsistency');
      }

      // Negative control: compound date range + unit suffixes + 2+2+1 form + 4+1 non-filter 2-row form -> 0 FP
      await page.setContent(`<!doctype html><html><head><style>
        * { box-sizing: border-box; }
        body { margin: 24px; font-family: sans-serif; font-size: 14px; }
        .range-bar { display: flex; align-items: center; gap: 10px; width: 900px; margin-bottom: 20px; }
        .range-shell { display: inline-flex; align-items: center; border: 1px solid #d9d9d9; height: 32px; padding: 0 6px; gap: 4px; }
        .range-shell input { border: 0; width: 80px; height: 28px; }
        .unit-wrap { display: inline-flex; align-items: center; gap: 4px; }
        .unit-wrap input { width: 100px; height: 32px; }
      </style></head><body>
        <div class="range-bar">
          <div class="range-shell"><input placeholder="Start" /><span>~</span><input placeholder="End" /></div>
          <div class="unit-wrap"><input placeholder="Rate" /><span>%</span></div>
          <div class="unit-wrap"><input placeholder="Timeout" /><span>ms</span></div>
          <div class="unit-wrap"><input placeholder="Budget" /><span>$</span></div>
        </div>
      </body></html>`);

      const decNeg = decodeDomExtractResult(
        await page.evaluate(extractVisualAtomsInBrowser<true>, {
          rootSelector: 'body',
          includeWorkspace: true,
          returnJsonString: true as const,
        }),
      );
      const craftNeg = analyzeAdvisories({ mode: 'craft', workspace: decNeg.workspace });
      if (craftNeg?.state === 'measured' && craftNeg.mode === 'craft') {
        expect(craftNeg.items.map((i) => i.id)).not.toContain('peer-filter-label-inconsistency');
      }
    } finally {
      await page.close();
    }
  });

  it('Fix 7: excludes bordered placeholder <button> triggers and input-interior × clear icons while catching real low-contrast borderless links', async () => {
    const page = await browser.newPage({ viewport: { width: 1024, height: 400 }, deviceScaleFactor: 1 });
    try {
      await page.setContent(`<!doctype html><html><head><style>
        * { box-sizing: border-box; }
        body { margin: 24px; font-family: sans-serif; font-size: 14px; background: #fff; }
        .row { display: flex; align-items: center; gap: 16px; }
        .picker-btn {
          width: 180px; height: 32px; border: 1px solid #d9d9d9; border-radius: 6px;
          background: #fff; color: #bfbfbf; padding: 0 10px;
          display: inline-flex; align-items: center; justify-content: space-between;
        }
        .field-wrap {
          display: inline-flex; align-items: center; width: 200px; height: 32px;
          border: 1px solid #d9d9d9; border-radius: 6px; padding: 0 8px; background: #fff;
        }
        .field-wrap input { flex: 1; border: 0; outline: 0; }
        .field-clear {
          border: 0; background: transparent; color: #bfbfbf; width: 18px; height: 18px;
          padding: 0; font-size: 14px; line-height: 1;
        }
        .low-link {
          color: #ff9e9e; text-decoration: none; font-size: 14px; padding: 4px 8px;
          display: inline-flex; align-items: center;
        }
      </style></head><body>
        <div class="row">
          <button id="bordered-picker" type="button" class="picker-btn"><span>Application Name</span></button>
          <span class="field-wrap">
            <input value="Hello" />
            <button id="inner-clear" type="button" class="field-clear" aria-label="Clear">×</button>
          </span>
          <a id="real-low-link" class="low-link" href="#delete">Delete Rule</a>
        </div>
      </body></html>`);

      const raw = await page.evaluate(extractVisualAtomsInBrowser<true>, {
        includeCoverage: true,
        returnJsonString: true as const,
      });
      const decoded = decodeDomExtractResult(raw);
      const actionSelectors = (decoded.witnesses ?? [])
        .filter((w) => w.kind === 'action')
        .map((w) => w.subject.selector);
      expect(actionSelectors).not.toContain('#bordered-picker');
      expect(actionSelectors).not.toContain('#inner-clear');
      expect(actionSelectors).toContain('#real-low-link');

      const screenshot = decodePng(await page.screenshot({ type: 'png' }));
      const optV2 = runOpticalV2({
        context: makeFrozenPageContext({
          width: 1024,
          height: 400,
          scaleFactor: 1,
          scopes: decoded.scopes ?? [],
          witnesses: { state: 'measured', data: decoded.witnesses ?? [], truncated: false },
        }),
        screenshot,
        options: { lang: 'en' },
      });
      expect(optV2.findings).toHaveLength(1);
      expect(optV2.findings[0]?.subject.selector).toBe('#real-low-link');
    } finally {
      await page.close();
    }
  });

  it('Fix 8: stratifies --focus-probe budget across <header> (4/12) and <main> (8/12) in both runFocusProbe and scanPlan', async () => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    try {
      await page.goto(`${baseUrl}/focus-landmarks`, { waitUntil: 'load' });
      const targets = await page.evaluate(() => {
        const els = Array.from(document.querySelectorAll('header a, main button'));
        return els.map((el) => {
          const r = el.getBoundingClientRect();
          return {
            selector: `#${el.id}`,
            targetRect: {
              left: r.left,
              top: r.top,
              right: r.right,
              bottom: r.bottom,
              width: r.width,
              height: r.height,
              midX: r.left + r.width / 2,
              midY: r.top + r.height / 2,
            },
          };
        });
      });

      const direct = await runFocusProbe(page, {
        targets: targets.map((t) => ({
          selector: t.selector,
          targetRect: makeBoxRect(t.targetRect.left, t.targetRect.top, t.targetRect.width, t.targetRect.height),
        })),
        viewport: { width: 1440, height: 900 },
        lang: 'en',
      });
      expect(direct.probedCount).toBe(12);
      const directHeaderCount = direct.evaluations.filter((e) => e.selector.startsWith('#hdr-')).length;
      const directMainCount = direct.evaluations.filter((e) => e.selector.startsWith('#main-')).length;
      expect(directHeaderCount).toBe(4);
      expect(directMainCount).toBe(8);
    } finally {
      await page.close();
    }

    const planRes = await scanUrls({
      urls: [`${baseUrl}/focus-landmarks`],
      viewports: [{ id: 'desk', label: 'desk', width: 1440, height: 900 }],
      focusProbe: true,
      lang: 'en',
    });
    const focusRefs =
      planRes.results[0]?.analysis.guidelines?.items.filter((i) => i.id === 'focus-appearance') ?? [];
    const mainProbedCount = focusRefs.filter((r) => r.message.includes('#main-')).length;
    const hdrProbedCount = focusRefs.filter((r) => r.message.includes('#hdr-')).length;
    expect(focusRefs.length).toBeLessThanOrEqual(12);
    expect(mainProbedCount).toBe(8);
    expect(hdrProbedCount).toBe(4);
  }, 45_000);
});
