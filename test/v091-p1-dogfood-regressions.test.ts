import { createServer, type Server } from 'node:http';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { scanUrls } from '../src/adapters/web/browser.js';
import { validateExtendedWebRequestOptions } from '../src/core/options-validation.js';
import type { ScanView } from '../src/core/types/scan.js';
import { parseCliScanArgs } from '../src/interfaces/cli/parse-argv.js';
import { handleDiff } from '../src/interfaces/mcp/diff/handle.js';
import { MCP_DIFF_TOOL_SCHEMA } from '../src/interfaces/mcp/diff/schema.js';
import { MCP_TOOLS } from '../src/interfaces/mcp/schemas.js';
import { parseScanRequest } from '../src/interfaces/request-schema.js';
import { summarizeViewCoverage } from '../src/report/coverage/view.js';
import { diffExtendedScanViews } from '../src/report/dynamic/diff.js';
import { diffScanFindings } from '../src/report/finding-evidence.js';

let server: Server;
let baseUrl = '';
let diffFixed = false;

const DIFF_PAGE_HTML = (fixed: boolean) => `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <style>
    body { margin: 0; font-family: system-ui, sans-serif; background: #ffffff; color: #111827; }
    main { padding: 32px; width: 640px; }
    .row { margin-bottom: 16px; display: flex; gap: 12px; align-items: center; }
    .field {
      width: 240px; height: 36px; padding: 6px 12px;
      border: 1px solid #cbd5e1; border-radius: 6px; background: #fff; color: #111827;
      font-size: 14px; box-sizing: border-box;
    }
    .drift { margin-left: ${fixed ? 0 : 8}px; }
    .empty-icon-btn {
      width: 36px; height: 36px; border: 1px solid #cbd5e1; border-radius: 6px;
      background: #ffffff; padding: 0; cursor: pointer;
    }
    .primary-btn {
      height: 36px; padding: 0 16px; border: none; border-radius: 6px;
      background: #1d4ed8; color: #ffffff; font-size: 14px;
    }
  </style>
</head>
<body>
  <main>
    <div class="row">
      <input id="empty-field" class="field" aria-label="Empty filter" value="" />
      <button id="save-btn" class="primary-btn">Save</button>
      <button id="reset-btn" class="primary-btn">Reset</button>
    </div>
    <div class="row"><input id="f1" class="field" value="Alpha" /></div>
    <div class="row"><input id="f2" class="field" value="Beta" /></div>
    <div class="row"><input id="f3" class="field drift" value="Gamma" /></div>
    <div class="row"><input id="f4" class="field" value="Delta" /></div>
  </main>
</body>
</html>`;

const SCROLL_DRAWER_CLEAN_HTML = `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <style>
    * { box-sizing: border-box; }
    body { margin: 0; font-family: system-ui, sans-serif; background: #f3f4f6; }
    .drawer {
      position: fixed; top: 0; right: 0; width: 520px; height: 900px;
      background: #ffffff; display: flex; flex-direction: column;
      box-shadow: -4px 0 16px rgba(0, 0, 0, 0.12);
    }
    .drawer-header { height: 56px; padding: 16px 24px; border-bottom: 1px solid #e5e7eb; flex: 0 0 auto; }
    .drawer-body {
      flex: 1 1 auto; height: 795px; overflow-y: auto; padding: 20px 24px;
      background: #ffffff;
    }
    .drawer-section {
      background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px;
      padding: 16px; margin-bottom: 16px;
    }
    .tall-section {
      height: 260px; margin-top: 508px;
      display: flex; flex-direction: column; justify-content: space-between;
    }
    .body-field {
      width: 100%; height: 34px; border: 1px solid #cbd5e1; border-radius: 6px; padding: 4px 10px;
    }
    .scrolled-out-btn {
      width: 110px; height: 32px; border: 1px solid #cbd5e1; border-radius: 6px;
      background: #ffffff; color: #111827; font-size: 13px;
    }
    .drawer-footer {
      height: 49px; padding: 8px 24px; border-top: 1px solid #e5e7eb; flex: 0 0 auto;
      background: #ffffff; display: flex; justify-content: flex-end; align-items: center; gap: 12px;
    }
    .btn-cancel {
      height: 32px; padding: 0 14px; border: 1px solid #d1d5db; border-radius: 6px;
      background: #ffffff; color: #111827; font-size: 13px;
    }
    .btn-save {
      height: 32px; padding: 0 14px; border: none; border-radius: 6px;
      background: #2563eb; color: #ffffff; font-size: 13px;
    }
  </style>
</head>
<body>
  <div role="dialog" aria-label="Edit Rule" class="drawer">
    <div class="drawer-header"><h2 style="margin:0;font-size:16px">Edit Rule</h2></div>
    <div class="drawer-body">
      <form id="rule-form">
        <div class="drawer-section">
          <input id="rule-name" class="body-field" value="Rule A" />
        </div>
        <section class="drawer-section tall-section" aria-label="Extract Config">
          <input id="rule-expr" class="body-field" value="$.data" />
          <button type="button" id="body-add-row" class="scrolled-out-btn">Add Row</button>
        </section>
      </form>
    </div>
    <div class="drawer-footer">
      <button type="button" id="cancel-btn" class="btn-cancel">Cancel</button>
      <button type="button" id="save-btn" class="btn-save">Save</button>
    </div>
  </div>
</body>
</html>`;

const SCROLL_DRAWER_OVERLAP_TP_HTML = `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <style>
    * { box-sizing: border-box; }
    body { margin: 0; font-family: system-ui, sans-serif; background: #f3f4f6; }
    .drawer {
      position: fixed; top: 0; right: 0; width: 520px; height: 900px;
      background: #ffffff; display: flex; flex-direction: column;
    }
    .drawer-body { flex: 1 1 auto; overflow-y: auto; padding: 24px; position: relative; }
    .btn-a {
      position: absolute; top: 80px; left: 24px; width: 140px; height: 36px;
      background: #1d4ed8; color: #fff; border: none; border-radius: 6px;
    }
    .btn-b {
      position: absolute; top: 92px; left: 100px; width: 140px; height: 36px;
      background: #0f766e; color: #fff; border: none; border-radius: 6px;
    }
    .drawer-footer {
      height: 52px; padding: 10px 24px; border-top: 1px solid #e5e7eb;
      display: flex; justify-content: flex-end; gap: 12px;
    }
    .btn-cancel { height: 32px; padding: 0 14px; border: 1px solid #d1d5db; background: #fff; }
  </style>
</head>
<body>
  <div role="dialog" aria-label="Broken Drawer" class="drawer">
    <div class="drawer-body">
      <button id="overlap-a" class="btn-a">Action A</button>
      <button id="overlap-b" class="btn-b">Action B</button>
    </div>
    <div class="drawer-footer">
      <button id="cancel-tp" class="btn-cancel">Cancel</button>
    </div>
  </div>
</body>
</html>`;

const SW_APP_HTML = `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <style>
    body { margin: 0; font-family: system-ui, sans-serif; padding: 24px; }
    .sw-btn { height: 36px; padding: 0 16px; border: 1px solid #1d4ed8; background: #1d4ed8; color: #fff; }
  </style>
</head>
<body>
  <div id="app"></div>
  <script>
    (async () => {
      if (!('serviceWorker' in navigator)) throw new Error('No SW');
      const reg = await navigator.serviceWorker.register('/sw.js');
      await navigator.serviceWorker.ready;
      const app = document.getElementById('app');
      app.innerHTML =
        '<h1>SW Active</h1>' +
        '<button id="sw-b1" class="sw-btn">Action 1</button>' +
        '<button id="sw-b2" class="sw-btn">Action 2</button>' +
        '<button id="sw-b3" class="sw-btn">Action 3</button>' +
        '<button id="sw-b4" class="sw-btn">Action 4</button>' +
        '<button id="sw-b5" class="sw-btn">Action 5</button>' +
        '<button id="sw-b6" class="sw-btn">Action 6</button>';
      if (reg && reg.active) document.body.dataset.swReady = 'true';
    })().catch((err) => {
      console.error('MSW ServiceWorker boot failed: ' + err.message);
      setTimeout(() => { throw new Error('Service Worker registration failed at https://alice:s3cr3t@mock.local/sw.js?token=TOP_SECRET_123 Bearer SUPER_SECRET_BEARER'); }, 0);
    });
  </script>
</body>
</html>`;

const PAGEERROR_BLANK_HTML = `<!doctype html>
<html>
<head><meta charset="utf-8" /></head>
<body>
  <div id="root"></div>
  <script>
    console.error(JSON.stringify({ access_token: 'SECRET_ACCESS_TOKEN', apiKey: 'SECRET_API_KEY', token: 'TEST_TOKEN', password: 'TEST_PASSWORD' }));
    throw new TypeError('Boot failed with token=TEST_TOKEN password=TEST_PASSWORD https://alice:s3cr3t@mock.local/api?token=TOP_SECRET_123 Bearer SUPER_SECRET_BEARER');
  </script>
</body>
</html>`;

const SW_SCRIPT_JS = `
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));
`;

beforeAll(async () => {
  server = createServer((req, res) => {
    const path = (req.url ?? '/').split('?')[0];
    if (path === '/diff-page') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(DIFF_PAGE_HTML(diffFixed));
      return;
    }
    if (path === '/scroll-drawer-clean') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(SCROLL_DRAWER_CLEAN_HTML);
      return;
    }
    if (path === '/scroll-drawer-tp') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(SCROLL_DRAWER_OVERLAP_TP_HTML);
      return;
    }
    if (path === '/sw-app') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(SW_APP_HTML);
      return;
    }
    if (path === '/pageerror-blank') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(PAGEERROR_BLANK_HTML);
      return;
    }
    if (path === '/sw.js') {
      res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8' });
      res.end(SW_SCRIPT_JS);
      return;
    }
    res.writeHead(404);
    res.end('Not Found');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  if (!addr || typeof addr === 'string') throw new Error('Failed to bind test server');
  baseUrl = `http://127.0.0.1:${addr.port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

describe('v0.9.1 P1 dogfood root-cause fixes', () => {
  it('P1-1: per-control optical.insufficientEvidence > 0 does not block diff comparability while unprobed optical findings remain unverified', async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), 'caliper-p1-1-'));
    try {
      diffFixed = false;
      const beforeRun = await scanUrls({
        urls: [`${baseUrl}/diff-page`],
        viewports: [{ id: '1024x768', label: '1024x768', width: 1024, height: 768 }],
        captureScreenshots: 'never',
        outDir: join(tmpDir, 'before'),
      });
      const beforeView = beforeRun.results[0];
      expect(beforeView.analysis.coverage?.optical.executed).toBe(true);
      expect(beforeView.analysis.coverage?.optical.insufficientEvidence).toBeGreaterThanOrEqual(1);
      expect(beforeView.analysis.findings.some((f) => f.rule === 'x-rail-left-drift')).toBe(true);

      // Re-scan unfixed: geometric finding must be `persisting`, NOT `unverified`!
      const afterUnfixed = await scanUrls({
        urls: [`${baseUrl}/diff-page`],
        viewports: [{ id: '1024x768', label: '1024x768', width: 1024, height: 768 }],
        captureScreenshots: 'never',
      });
      const sdkUnfixed = diffScanFindings(beforeRun.results, afterUnfixed.results, {
        sameConfiguration: true,
      });
      const extUnfixed = diffExtendedScanViews(beforeRun.results, afterUnfixed.results);
      expect(extUnfixed.comparable).toBe(true);
      expect(extUnfixed.reasons).toEqual([]);
      expect(sdkUnfixed.some((c) => c.before?.rule === 'x-rail-left-drift' && c.status === 'persisting')).toBe(true);
      expect(extUnfixed.changes.some((c) => c.before?.rule === 'x-rail-left-drift' && c.status === 'persisting')).toBe(true);

      // Fix the geometric drift and run BOTH SDK diff and MCP layout_probe_diff!
      diffFixed = true;
      const afterFixed = await scanUrls({
        urls: [`${baseUrl}/diff-page`],
        viewports: [{ id: '1024x768', label: '1024x768', width: 1024, height: 768 }],
        captureScreenshots: 'never',
      });
      const sdkFixed = diffScanFindings(beforeRun.results, afterFixed.results, {
        sameConfiguration: true,
      });
      expect(sdkFixed.some((c) => c.before?.rule === 'x-rail-left-drift' && c.status === 'resolved')).toBe(true);

      const beforeJsonPath = join(tmpDir, 'before', 'report.json');
      const mcpRes = await handleDiff(
        'req-p1-1',
        {
          beforeReportJsonPath: beforeJsonPath,
          scan: {
            urls: [`${baseUrl}/diff-page`],
            viewports: ['1024x768'],
          },
        },
        { readOptions: { allowedRootDir: tmpDir } },
      );
      const mcpBody = JSON.parse(
        ((mcpRes.result as { content: Array<{ text: string }> }).content[0] ?? { text: '{}' }).text,
      );
      expect(mcpBody.comparable).toBe(true);
      expect(mcpBody.summary.resolved).toBeGreaterThanOrEqual(1);

      // Negative control 1: an optical low-contrast-text finding whose target lacks pass evidence on `after` MUST stay `unverified`!
      const synthAtom = beforeView.analysis.decisions[0];
      const fakeOpticalFinding = {
        id: 'OPT-99',
        rule: 'low-contrast-text' as const,
        axis: 'optical' as const,
        severity: 'error' as const,
        subject: {
          id: synthAtom.atomId,
          kind: synthAtom.kind,
          subKind: 'button' as const,
          tag: 'button',
          label: synthAtom.label,
          selector: synthAtom.selector,
          regionId: 'r1',
          ancestorAtomIds: [],
          rect: synthAtom.rect,
        },
        anchor: {
          id: synthAtom.atomId,
          kind: synthAtom.kind,
          subKind: 'button' as const,
          tag: 'button',
          label: synthAtom.label,
          selector: synthAtom.selector,
          regionId: 'r1',
          ancestorAtomIds: [],
          rect: synthAtom.rect,
        },
        deltaPx: -2,
        crossRegion: false,
        message: 'Low contrast',
      };
      const beforeWithOptical: ScanView = {
        ...beforeView,
        analysis: {
          ...beforeView.analysis,
          findings: [...beforeView.analysis.findings, fakeOpticalFinding],
        },
      };
      const afterWithoutContrastPass: ScanView = {
        ...afterFixed.results[0],
        analysis: {
          ...afterFixed.results[0].analysis,
          coverage: {
            ...afterFixed.results[0].analysis.coverage!,
            optical: {
              ...afterFixed.results[0].analysis.coverage!.optical,
              contrastPassedAtomIds: [],
            },
          },
        },
      };
      const negOpticalDiff = diffExtendedScanViews([beforeWithOptical], [afterWithoutContrastPass]);
      expect(negOpticalDiff.comparable).toBe(true);
      const optChange = negOpticalDiff.changes.find((c) => c.before?.rule === 'low-contrast-text');
      expect(optChange?.status).toBe('unverified');
      expect(optChange?.reason).toBe('missing-pixel-pass-evidence');

      // Negative control 1b: retaining the same low-contrast-text finding while after.probedOpticalAtomIds is empty
      // OR omitted MUST stay `unverified` (never falsely confirmed without target optical probe evidence)!
      const afterRetainedUnprobed: ScanView = {
        ...afterFixed.results[0],
        analysis: {
          ...afterFixed.results[0].analysis,
          findings: [...afterFixed.results[0].analysis.findings, fakeOpticalFinding],
          coverage: {
            ...afterFixed.results[0].analysis.coverage!,
            optical: {
              ...afterFixed.results[0].analysis.coverage!.optical,
              probedOpticalAtomIds: [],
              contrastPassedAtomIds: [],
            },
          },
        },
      };
      const emptyProbedRetainedDiff = diffExtendedScanViews([beforeWithOptical], [afterRetainedUnprobed]);
      expect(emptyProbedRetainedDiff.comparable).toBe(true);
      const retainedChange = emptyProbedRetainedDiff.changes.find(
        (c) => c.before?.rule === 'low-contrast-text',
      );
      expect(retainedChange?.status).toBe('unverified');
      expect(retainedChange?.reason).toBe('missing-pixel-pass-evidence');

      const { probedOpticalAtomIds: _omitted, ...opticalWithoutProbed } =
        afterFixed.results[0].analysis.coverage!.optical;
      const afterRetainedOmittedProbed: ScanView = {
        ...afterRetainedUnprobed,
        analysis: {
          ...afterRetainedUnprobed.analysis,
          coverage: {
            ...afterRetainedUnprobed.analysis.coverage!,
            optical: { ...opticalWithoutProbed, contrastPassedAtomIds: [] },
          },
        },
      };
      const omittedProbedRetainedDiff = diffExtendedScanViews(
        [beforeWithOptical],
        [afterRetainedOmittedProbed],
      );
      expect(omittedProbedRetainedDiff.comparable).toBe(true);
      const omittedChange = omittedProbedRetainedDiff.changes.find(
        (c) => c.before?.rule === 'low-contrast-text',
      );
      expect(omittedChange?.status).toBe('unverified');
      expect(omittedChange?.reason).toBe('missing-pixel-pass-evidence');

      // Negative control 2: true whole-page truncation still blocks comparability!
      const truncatedAfter: ScanView = {
        ...afterFixed.results[0],
        analysis: {
          ...afterFixed.results[0].analysis,
          coverage: {
            ...afterFixed.results[0].analysis.coverage!,
            geometry: {
              ...afterFixed.results[0].analysis.coverage!.geometry,
              truncated: true,
            },
          },
        },
      };
      const truncDiff = diffExtendedScanViews([beforeView], [truncatedAfter]);
      expect(truncDiff.comparable).toBe(false);
      expect(truncDiff.reasons).toContain('after-truncated-or-incomplete');
      writeFileSync(join(tmpDir, 'done.txt'), 'ok');
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  }, 60_000);

  it('P1-2: clips scrollable drawer body against sibling footer for both element-overlap and action-bars while preserving genuine visible overlap', async () => {
    let scrolledOutTop = 0;
    let bodyBottom = 0;
    let sectionBottom = 0;
    const cleanRes = await scanUrls({
      urls: [`${baseUrl}/scroll-drawer-clean`],
      viewports: [{ id: 'desk', label: 'Desk', width: 1440, height: 900 }],
      coverageMode: 'enhanced',
      captureScreenshots: 'never',
      analyzerOptions: { advisories: 'craft' },
      beforeScan: async (page) => {
        const geom = await page.evaluate(() => ({
          bodyBottom: document.querySelector('.drawer-body')!.getBoundingClientRect().bottom,
          sectionBottom: document.querySelector('.tall-section')!.getBoundingClientRect().bottom,
          btnTop: document.querySelector('#body-add-row')!.getBoundingClientRect().top,
        }));
        bodyBottom = geom.bodyBottom;
        sectionBottom = geom.sectionBottom;
        scrolledOutTop = geom.btnTop;
      },
    });
    expect(bodyBottom).toBeCloseTo(851, 0);
    expect(sectionBottom).toBeGreaterThan(bodyBottom + 20);
    expect(scrolledOutTop).toBeGreaterThan(bodyBottom);
    const cleanView = cleanRes.results[0];
    const cleanOverlaps = cleanView.analysis.findings.filter((f) => f.rule === 'element-overlap');
    expect(cleanOverlaps).toEqual([]);
    expect(cleanView.consistencyObservations).toBeDefined();
    expect(cleanView.consistencyObservations!.length).toBeGreaterThanOrEqual(1);
    const drawerObs = cleanView.consistencyObservations!.find(
      (o) => o.observationKind !== 'typography',
    );
    expect(drawerObs).toBeDefined();
    expect(drawerObs!.archetype).toBe('drawer-form');
    expect(drawerObs!.logicalSlot).toBe('footer-end');
    expect(drawerObs!.atomIds).toHaveLength(2);

    // Positive TP control: genuinely overlapping buttons inside the visible scroll viewport STILL emit element-overlap!
    const tpRes = await scanUrls({
      urls: [`${baseUrl}/scroll-drawer-tp`],
      viewports: [{ id: 'desk', label: 'Desk', width: 1440, height: 900 }],
      captureScreenshots: 'never',
    });
    const tpOverlaps = tpRes.results[0].analysis.findings.filter((f) => f.rule === 'element-overlap');
    expect(tpOverlaps.length).toBeGreaterThanOrEqual(1);
  }, 60_000);

  it('P1-3: supports opt-in allowServiceWorkers across CLI/SDK/MCP and emits secret-redacted diagnostic hint on 0 atoms with runtime errors', async () => {
    // Validation & schema checks
    expect(() => validateExtendedWebRequestOptions({ allowServiceWorkers: 'yes' })).toThrow(TypeError);
    expect(() =>
      validateExtendedWebRequestOptions({
        cdpUrl: 'http://127.0.0.1:9222',
        allowServiceWorkers: true,
      }),
    ).toThrow(/allowServiceWorkers/);
    expect(parseScanRequest({ allowServiceWorkers: true }).allowServiceWorkers).toBe(true);
    const cliParsed = await parseCliScanArgs('scan', ['http://127.0.0.1:5173', '--allow-service-workers'], {});
    expect(cliParsed.webOptions.allowServiceWorkers).toBe(true);
    expect(cliParsed.explicitWebOnlyExtendedFlagsUsed).toBe(true);

    const scanTool = MCP_TOOLS.find((t) => t.name === 'layout_probe_scan')!;
    expect('allowServiceWorkers' in scanTool.inputSchema.properties).toBe(true);
    expect('allowServiceWorkers' in MCP_DIFF_TOOL_SCHEMA.inputSchema.properties.scan.properties).toBe(true);

    // Chromium default (serviceWorkers: 'block'): 0 atoms + diagnostic hint triggered by Playwright SW block warning
    const blockedRes = await scanUrls({
      urls: [`${baseUrl}/sw-app`],
      viewports: [{ id: 'desk', label: 'Desk', width: 1024, height: 768 }],
      waitAfterLoadMs: 250,
      captureScreenshots: 'never',
      lang: 'en',
    });
    const blockedView = blockedRes.results[0];
    expect(blockedView.analysis.metrics.totalAtoms).toBe(0);
    expect(blockedView.extractionDiagnosticHint).toBeDefined();
    expect(blockedView.extractionDiagnosticHint).toMatch(/allow-service-workers|allowServiceWorkers/i);
    const covSummary = summarizeViewCoverage(blockedView, 'en');
    expect(covSummary.notes.some((n) => /allow-service-workers|allowServiceWorkers/i.test(n.text))).toBe(true);

    // Chromium 0-atoms page with runtime pageerror + console.error containing plaintext/JSON secrets:
    // NEVER echo freeform message payload into extractionDiagnosticHint, report.json, or report.html!
    const errOutDir = mkdtempSync(join(tmpdir(), 'caliper-p1-3-privacy-'));
    try {
      const errRes = await scanUrls({
        urls: [`${baseUrl}/pageerror-blank`],
        viewports: [{ id: 'desk', label: 'Desk', width: 1024, height: 768 }],
        outDir: errOutDir,
        captureScreenshots: 'never',
        lang: 'en',
      });
      const errView = errRes.results[0];
      expect(errView.analysis.metrics.totalAtoms).toBe(0);
      expect(errView.extractionDiagnosticHint).toBeDefined();
      expect(errView.extractionDiagnosticHint).toMatch(/1 uncaught pageerror/i);
      expect(errView.extractionDiagnosticHint).toMatch(/1 console error/i);
      expect(errView.extractionDiagnosticHint).toContain('TypeError');
      expect(errView.extractionDiagnosticHint).toMatch(/allow-service-workers|allowServiceWorkers/i);

      const reportJsonRaw = readFileSync(errRes.reportJsonPath!, 'utf8');
      const reportHtmlRaw = readFileSync(errRes.reportHtmlPath!, 'utf8');
      const leakedTokens = [
        'TEST_TOKEN',
        'TEST_PASSWORD',
        'access_token',
        'SECRET_ACCESS_TOKEN',
        'apiKey',
        'SECRET_API_KEY',
        'TOP_SECRET_123',
        's3cr3t',
        'SUPER_SECRET_BEARER',
      ];
      for (const secret of leakedTokens) {
        expect(errView.extractionDiagnosticHint).not.toContain(secret);
        expect(reportJsonRaw).not.toContain(secret);
        expect(reportHtmlRaw).not.toContain(secret);
      }
    } finally {
      rmSync(errOutDir, { recursive: true, force: true });
    }

    // Chromium opt-in (allowServiceWorkers: true): Service Worker registers and app renders all atoms cleanly!
    const allowedRes = await scanUrls({
      urls: [`${baseUrl}/sw-app`],
      viewports: [{ id: 'desk', label: 'Desk', width: 1024, height: 768 }],
      allowServiceWorkers: true,
      readySelector: '#sw-b1',
      captureScreenshots: 'never',
    });
    const allowedView = allowedRes.results[0];
    expect(allowedView.analysis.metrics.totalAtoms).toBeGreaterThanOrEqual(6);
    expect(allowedView.extractionDiagnosticHint).toBeUndefined();
    expect(allowedView.provenance?.effectiveConfig?.allowServiceWorkers).toBe(true);
  }, 60_000);
});
