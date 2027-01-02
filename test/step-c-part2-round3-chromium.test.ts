import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { scanUrls, UI_CALIPER_VERSION, VIEWPORT_PRESETS } from '../src/index.js';
import { handleDiff } from '../src/interfaces/mcp/diff/handle.js';
import { diffExtendedScanViews } from '../src/report/dynamic/diff.js';

const REPO_ROOT = resolve(import.meta.dirname, '..');
const CLI_ENTRY = join(REPO_ROOT, 'src/interfaces/cli.ts');
const TSX_IMPORT = pathToFileURL(createRequire(import.meta.url).resolve('tsx')).href;

let server: Server;
let baseUrl = '';
let defaultOverlapFixed = false;

async function runCliSubprocess(
  args: string[],
  cwd: string,
): Promise<{ status: number; stdout: string; stderr: string }> {
  return new Promise((resolveRun) => {
    const child = spawn(process.execPath, ['--import', TSX_IMPORT, CLI_ENTRY, ...args], {
      cwd,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => {
      stdout += String(chunk);
    });
    child.stderr.on('data', (chunk) => {
      stderr += String(chunk);
    });
    child.on('close', (code) => {
      resolveRun({ status: code ?? 1, stdout, stderr });
    });
  });
}

function buildEightButtonsPage(payColor: string, extraScript = ''): string {
  const buttons = Array.from(
    { length: 7 },
    (_, i) =>
      `<button id="btn-${i}" type="button" style="padding:8px 14px;background:#1d4ed8;color:#ffffff;border:0;border-radius:6px;font-size:14px;">Action ${i + 1}</button>`,
  ).join('\n');
  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <style>
    * { box-sizing: border-box; font-family: sans-serif; }
    body { margin: 0; padding: 24px; background: #ffffff; color: #111827; }
    .grid { display: flex; flex-wrap: wrap; gap: 12px; max-width: 360px; }
    #pay { display: inline-flex; align-items: center; padding: 8px 14px; background: transparent; border: 0; font-size: 14px; font-weight: 600; color: ${payColor}; text-decoration: none; }
  </style>
</head>
<body>
  <main class="grid">
    ${buttons}
    <a id="pay" href="#checkout">Pay Now</a>
  </main>
  ${extraScript}
</body>
</html>`;
}

describe('Step C-Part2 Round-3 Blind Review Regressions (Real Chromium)', () => {
  beforeAll(async () => {
    server = createServer((req, res) => {
      const full = new URL(req.url ?? '/', 'http://127.0.0.1');
      const p = full.pathname;
      if (p === '/fail-503') {
        res.writeHead(503, { 'content-type': 'text/html; charset=utf-8' });
        res.end('<!DOCTYPE html><html><body><h1>Service Unavailable</h1></body></html>');
        return;
      }
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      if (p === '/ls-auth') {
        res.end(
          buildEightButtonsPage(
            '#111827',
            `<script>
              const tok = window.localStorage.getItem('token');
              if (tok === 'userA') document.getElementById('pay').style.color = '#c7c7c7';
            </script>`,
          ),
        );
      } else if (p === '/cookie-auth') {
        const isUserA = String(req.headers.cookie ?? '').includes('sid=userA_cookie');
        res.end(buildEightButtonsPage(isUserA ? '#c7c7c7' : '#111827'));
      } else if (p === '/init-and-explicit') {
        res.end(`<!DOCTYPE html>
<html><head><style>
  body { margin:0; padding:24px; background:#fff; color:#111; font-family:sans-serif; }
  .bar { display:flex; gap:12px; }
  button { padding:8px 14px; background:#1d4ed8; color:#fff; border:0; border-radius:6px; }
  dialog { position:fixed; top:120px; left:40px; width:240px; padding:14px; background:#fff; border:1px solid #cbd5e1; }
  #second-modal { display:none; position:fixed; top:120px; left:340px; width:260px; padding:14px; background:#fff; border:1px solid #cbd5e1; }
  #second-modal.open { display:block; }
</style></head>
<body>
  <main class="bar">
    <button id="open-second" type="button">Open Second</button>
    <button type="button">B2</button>
    <button type="button">B3</button>
    <button type="button">B4</button>
  </main>
  <dialog open id="init-dlg"><button id="init-ok" type="button">Initial OK</button></dialog>
  <div id="second-modal" role="dialog" aria-label="Second Modal">
    <button id="sec-save" type="button">Save</button>
  </div>
  <script>
    const m = document.getElementById('second-modal');
    document.getElementById('open-second').addEventListener('click', () => m.classList.add('open'));
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') m.classList.remove('open'); });
  </script>
</body></html>`);
      } else if (p === '/q') {
        const variant = full.searchParams.get('x') ?? '1';
        res.end(buildEightButtonsPage(variant === '1' ? '#c7c7c7' : '#c0c0c0'));
      } else if (p === '/fifty-buttons') {
        const buttons = Array.from(
          { length: 50 },
          (_, i) =>
            `<button id="b-${i}" type="button" style="display:inline-block;margin:4px;padding:8px 12px;background:#1d4ed8;color:#fff;border:0;border-radius:6px;">Btn ${i}</button>`,
        ).join('');
        res.end(`<!DOCTYPE html><html><body style="margin:24px;background:#fff;">${buttons}</body></html>`);
      } else if (p === '/clean-prose') {
        res.end('<!DOCTYPE html><html><body style="margin:24px;background:#fff;color:#111827;"><p>Pure prose page with zero findings.</p></body></html>');
      } else if (p === '/snap-tall') {
        res.end(`<!DOCTYPE html><html style="scroll-snap-type:y mandatory;"><body style="margin:0;height:3000px;background:#fff;scroll-snap-type:y mandatory;"><section style="height:1000px;scroll-snap-align:start;padding:24px;"><button type="button">Snap 1</button></section><section style="height:1000px;scroll-snap-align:start;padding:24px;"><button type="button">Snap 2</button></section></body></html>`);
      } else if (p === '/normal-tall') {
        res.end(`<!DOCTYPE html><html><body style="margin:0;height:3000px;background:#fff;"><section style="height:1000px;padding:24px;"><button type="button">Tall 1</button></section><section style="height:1000px;padding:24px;"><button type="button">Tall 2</button></section></body></html>`);
      } else if (p === '/default-vp-overlap') {
        const rightLeft = defaultOverlapFixed ? 180 : 90;
        res.end(`<!DOCTYPE html><html><head><meta charset="utf-8" /><style>
          * { box-sizing: border-box; font-family: sans-serif; }
          body { margin: 0; padding: 32px; background: #fff; color: #111827; }
          header { display: flex; align-items: center; justify-content: space-between; width: 960px; padding: 12px 16px; border: 1px solid #e5e7eb; border-radius: 8px; margin-bottom: 24px; }
          nav { display: flex; gap: 16px; }
          nav a { color: #1f2937; text-decoration: none; font-size: 14px; padding: 6px 10px; }
          .cards { display: grid; grid-template-columns: repeat(3, 304px); gap: 24px; width: 960px; margin-bottom: 24px; }
          .card { padding: 16px; border: 1px solid #e5e7eb; border-radius: 8px; background: #f8fafc; }
          .card h2 { margin: 0 0 8px; font-size: 16px; }
          .actions { position: relative; width: 960px; height: 72px; border: 1px solid #e5e7eb; border-radius: 8px; }
        </style></head><body>
          <header><strong>Workspace</strong><nav><a href="#a">Overview</a><a href="#b">Billing</a><a href="#c">Team</a></nav></header>
          <main>
            <div class="cards">
              <article class="card"><h2>Plan</h2><p>Pro Tier</p></article>
              <article class="card"><h2>Usage</h2><p>42% quota</p></article>
              <article class="card"><h2>Region</h2><p>us-west-2</p></article>
            </div>
            <div class="actions">
              <button id="ov-btn-a" style="position:absolute;left:24px;top:16px;width:120px;height:40px;background:#1d4ed8;color:#fff;border:0;border-radius:6px;">Save</button>
              <button id="ov-btn-b" style="position:absolute;left:${rightLeft}px;top:16px;width:120px;height:40px;background:#0f172a;color:#fff;border:0;border-radius:6px;">Cancel</button>
            </div>
          </main>
        </body></html>`);
      } else {
        res.end('<!DOCTYPE html><html><body><p>ok</p></body></html>');
      }
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const addr = server.address() as { port: number };
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterAll(async () => {
    await new Promise<void>((r) => server.close(() => r()));
  });

  it(`[R3 #1] redacts ?code=TEST on single-quoted pathname (foo'bar) across CLI output, report.json, and report.html`, async () => {
    const tmp = mkdtempSync(join(tmpdir(), 'caliper-r3-quote-'));
    try {
      const cli = await runCliSubprocess(
        [
          'scan',
          `http://127.0.0.1:1/foo'bar?code=TEST_QUOTE_99`,
          '--viewports',
          '13inch',
          '--coverage-mode',
          'enhanced',
          '--out',
          tmp,
          '--json',
        ],
        tmp,
      );
      expect(cli.stdout).not.toContain('TEST_QUOTE_99');
      expect(cli.stdout).not.toContain('?code=');
      expect(cli.stderr).not.toContain('TEST_QUOTE_99');
      expect(cli.stderr).not.toContain('?code=');
      const reportJson = readFileSync(join(tmp, 'report.json'), 'utf8');
      const reportHtml = readFileSync(join(tmp, 'report.html'), 'utf8');
      expect(reportJson).not.toContain('TEST_QUOTE_99');
      expect(reportJson).not.toContain('?code=');
      expect(reportHtml).not.toContain('TEST_QUOTE_99');
      expect(reportHtml).not.toContain('?code=');
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  }, 45_000);

  it('[R3 #2] distinguishes same-key different-value localStorageInit and storageState sessions (never false resolved, zero raw value leak)', async () => {
    const tmp = mkdtempSync(join(tmpdir(), 'caliper-r3-sess-'));
    try {
      // 1. localStorageInit: { token: 'userA' } vs { token: 'userB' }
      const lsA = await scanUrls({
        urls: [`${baseUrl}/ls-auth`],
        viewports: [VIEWPORT_PRESETS['13inch']],
        coverageMode: 'enhanced',
        extendedChecks: true,
        localStorageInit: { token: 'userA' },
        captureScreenshots: 'never',
      });
      const lsB = await scanUrls({
        urls: [`${baseUrl}/ls-auth`],
        viewports: [VIEWPORT_PRESETS['13inch']],
        coverageMode: 'enhanced',
        extendedChecks: true,
        localStorageInit: { token: 'userB' },
        captureScreenshots: 'never',
      });
      expect(
        lsA.results[0].analysis.findings.some(
          (f) => f.rule === 'low-contrast-text' && f.subject.selector === '#pay',
        ),
      ).toBe(true);
      expect(JSON.stringify(lsA.results[0])).not.toContain('userA');
      expect(JSON.stringify(lsB.results[0])).not.toContain('userB');
      const diffLs = diffExtendedScanViews(lsA.results, lsB.results);
      expect(diffLs.comparable).toBe(false);
      expect(diffLs.reasons).toContain('session-state-mismatch');
      expect(diffLs.summary.resolved).toBe(0);

      // 2. storageState: same cookie key 'sid' with different values
      const stateAPath = join(tmp, 'stateA.json');
      const stateBPath = join(tmp, 'stateB.json');
      const mkState = (val: string) =>
        JSON.stringify({
          cookies: [
            {
              name: 'sid',
              value: val,
              domain: '127.0.0.1',
              path: '/',
              expires: -1,
              httpOnly: false,
              secure: false,
              sameSite: 'Lax',
            },
          ],
          origins: [],
        });
      writeFileSync(stateAPath, mkState('userA_cookie'));
      writeFileSync(stateBPath, mkState('userB_cookie'));

      const stA = await scanUrls({
        urls: [`${baseUrl}/cookie-auth`],
        viewports: [VIEWPORT_PRESETS['13inch']],
        coverageMode: 'enhanced',
        extendedChecks: true,
        storageState: stateAPath,
        captureScreenshots: 'never',
      });
      const stB = await scanUrls({
        urls: [`${baseUrl}/cookie-auth`],
        viewports: [VIEWPORT_PRESETS['13inch']],
        coverageMode: 'enhanced',
        extendedChecks: true,
        storageState: stateBPath,
        captureScreenshots: 'never',
      });
      expect(JSON.stringify(stA.results[0])).not.toContain('userA_cookie');
      expect(JSON.stringify(stB.results[0])).not.toContain('userB_cookie');
      const diffSt = diffExtendedScanViews(stA.results, stB.results);
      expect(diffSt.comparable).toBe(false);
      expect(diffSt.reasons).toContain('session-state-mismatch');
      expect(diffSt.summary.resolved).toBe(0);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  }, 45_000);

  it('[R3 #3] executes explicit layerInteractions alongside initial dialog when budget allows, and sets complete:false if any explicit interaction is skipped', async () => {
    const interaction = {
      label: 'Second Modal',
      triggerSelector: '#open-second',
      surfaceSelector: '#second-modal',
      kind: 'dialog' as const,
      closeKey: 'Escape',
    };

    // Case A: default maxLayersPerPage=6 -> scans base + initial dialog + explicit Second Modal, complete:true
    const full = await scanUrls({
      urls: [`${baseUrl}/init-and-explicit`],
      viewports: [VIEWPORT_PRESETS['13inch']],
      coverageMode: 'enhanced',
      layerInteractions: [interaction],
      captureScreenshots: 'never',
    });
    expect(full.results.length).toBe(3);
    expect(full.results.some((v) => v.layer?.label === 'Second Modal')).toBe(true);
    expect(full.results.every((v) => v.provenance?.complete === true)).toBe(true);

    // Case B: maxLayersPerPage=1 -> initial dialog uses the single layer slot, explicit interaction is skipped -> complete MUST be false!
    const skipped = await scanUrls({
      urls: [`${baseUrl}/init-and-explicit`],
      viewports: [VIEWPORT_PRESETS['13inch']],
      coverageMode: 'enhanced',
      maxLayersPerPage: 1,
      layerInteractions: [interaction],
      captureScreenshots: 'never',
    });
    expect(skipped.results[0].layerAttempts?.some((a) => a.status === 'skipped')).toBe(true);
    expect(skipped.results.every((v) => v.provenance?.complete === false)).toBe(true);
  }, 45_000);

  it('[R3 #4] handles 2-query self-diff with ONLY extendedChecks:true (legacy batch path) via real MCP handleDiff cleanly (comparable:true, zero planned-count-mismatch)', async () => {
    const root = mkdtempSync(join(tmpdir(), 'caliper-r3-batch-diff-'));
    try {
      const beforeDir = join(root, 'before');
      const afterDir = join(root, 'after');
      mkdirSync(beforeDir, { recursive: true });
      mkdirSync(afterDir, { recursive: true });

      const urls = [`${baseUrl}/q?x=1`, `${baseUrl}/q?x=2`];
      const before = await scanUrls({
        urls,
        viewports: [VIEWPORT_PRESETS['13inch']],
        extendedChecks: true,
        captureScreenshots: 'never',
        outDir: beforeDir,
      });
      expect(before.results.length).toBe(2);
      expect(before.results[0].provenance?.planned).toBe(2);
      expect(before.results[1].provenance?.planned).toBe(2);
      expect(before.results[0].provenance?.ordinal).toBe(1);
      expect(before.results[1].provenance?.ordinal).toBe(2);

      const mcpRes = await handleDiff(
        42,
        {
          beforeReportJsonPath: before.reportJsonPath!,
          scan: {
            urls,
            viewports: ['13inch'],
            extendedChecks: true,
            outDir: afterDir,
          },
          lang: 'en',
        },
        { readOptions: { allowedRootDir: root } },
      );
      const payload = JSON.parse(
        (mcpRes.result as { content: { text: string }[] }).content[0].text,
      );
      expect(payload.comparable, JSON.stringify(payload.reasons)).toBe(true);
      expect(payload.reasons).toEqual([]);
      expect(payload.summary.ambiguous).toBe(0);
      expect(payload.summary.persisting).toBeGreaterThanOrEqual(2);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }, 45_000);

  it('[PR2 Astra #1a/#1b/#1c/#3] propagates truncation & scroll-snap early fold stop into plan complete=false, attaches provenance to HTTP-503 views, and defaults captureScreenshots to on-finding', async () => {
    const root = mkdtempSync(join(tmpdir(), 'caliper-pr2-astra-'));
    try {
      // (1a) geometry.truncated=true (maxAtoms=4 on 50 buttons) MUST keep truncated target group complete=false
      // while isolating independent healthy URLs (target-group provenance isolation)
      const truncRes = await scanUrls({
        urls: [`${baseUrl}/fifty-buttons`, `${baseUrl}/clean-prose`],
        viewports: [VIEWPORT_PRESETS['13inch']],
        extractOptions: { maxAtoms: 4 },
        captureScreenshots: 'never',
      });
      expect(truncRes.results).toHaveLength(2);
      expect(truncRes.results[0].analysis.coverage?.geometry.truncated).toBe(true);
      expect(truncRes.results.map((v) => v.provenance?.complete)).toEqual([false, true]);

      // (1b) scroll-snap-type:y mandatory aborting fold 2 MUST set complete=false on the aborted target group
      // while independent healthy 2-fold URL stays complete=true
      const snapRes = await scanUrls({
        urls: [`${baseUrl}/snap-tall`, `${baseUrl}/normal-tall`],
        viewports: [VIEWPORT_PRESETS['13inch']],
        folds: 2,
        captureScreenshots: 'never',
      });
      expect(snapRes.results).toHaveLength(3);
      expect(snapRes.results.map((v) => v.provenance?.complete)).toEqual([false, true, true]);

      // (1c) Failed HTTP-503 view MUST carry consistent ViewProvenance (complete:false, ordinal, planned, detectorVersion:UI_CALIPER_VERSION)
      // while the independent healthy URL retains complete:true
      const errRes = await scanUrls({
        urls: [`${baseUrl}/clean-prose`, `${baseUrl}/fail-503`],
        viewports: [VIEWPORT_PRESETS['13inch']],
        captureScreenshots: 'never',
      });
      expect(errRes.results).toHaveLength(2);
      expect(errRes.results[1].error).toBeDefined();
      expect(errRes.results[0].provenance).toMatchObject({
        reportSchemaVersion: 2,
        detectorVersion: UI_CALIPER_VERSION,
        ordinal: 1,
        planned: 2,
        complete: true,
      });
      expect(errRes.results[1].provenance).toMatchObject({
        reportSchemaVersion: 2,
        detectorVersion: UI_CALIPER_VERSION,
        ordinal: 2,
        planned: 2,
        complete: false,
      });

      // (3) SDK scanUrls({ urls, outDir }) with omitted captureScreenshots defaults to 'on-finding':
      //     pure <p> page with 0 findings MUST save 0 overview screenshots!
      const outDir = join(root, 'default-on-finding');
      const cleanRes = await scanUrls({
        urls: [`${baseUrl}/clean-prose`],
        viewports: [VIEWPORT_PRESETS['13inch']],
        outDir,
      });
      expect(cleanRes.results).toHaveLength(1);
      expect(cleanRes.results[0].analysis.findings).toHaveLength(0);
      expect(cleanRes.results[0].screenshotPath).toBeUndefined();
      const shotsDir = join(outDir, 'screenshots');
      const savedPngs = existsSync(shotsDir)
        ? readdirSync(shotsDir).filter((f) => f.endsWith('.png'))
        : [];
      expect(savedPngs).toEqual([]);

      // (PR2 Astra Round 2 #1) Omitted viewports order MUST be 100% identical across SDK, CLI, and MCP:
      // default SDK scanUrls({ urls, outDir }) -> MCP layout_probe_diff({ beforeReportJsonPath, scan: { urls } })
      // MUST return comparable=true and resolved=2 (both 13inch and 27inch-1080p), and CLI --max-observations 1 scans 13inch!
      defaultOverlapFixed = false;
      const sdkBaselineDir = join(root, 'sdk-default-vp-before');
      const sdkBaseline = await scanUrls({
        urls: [`${baseUrl}/default-vp-overlap`],
        outDir: sdkBaselineDir,
      });
      expect(sdkBaseline.results.map((v) => v.viewport.id)).toEqual(['13inch', '27inch-1080p']);
      expect(sdkBaseline.results.map((v) => v.provenance?.ordinal)).toEqual([1, 2]);
      expect(sdkBaseline.results.every((v) => v.provenance?.planned === 2)).toBe(true);

      defaultOverlapFixed = true;
      const mcpDefaultDiff = await handleDiff(
        99,
        {
          beforeReportJsonPath: sdkBaseline.reportJsonPath!,
          scan: {
            urls: [`${baseUrl}/default-vp-overlap`],
          },
          lang: 'en',
        },
        { readOptions: { allowedRootDir: root } },
      );
      const mcpDiffPayload = JSON.parse(
        (mcpDefaultDiff.result as { content: { text: string }[] }).content[0].text,
      );
      expect(mcpDiffPayload.comparable, JSON.stringify(mcpDiffPayload.reasons)).toBe(true);
      expect(mcpDiffPayload.reasons).toEqual([]);
      expect(mcpDiffPayload.summary.resolved).toBe(2);

      const cliMax1 = await runCliSubprocess(
        ['scan', `${baseUrl}/clean-prose`, '--max-observations', '1', '--screenshots', 'never', '--json'],
        root,
      );
      expect(cliMax1.status).toBe(0);
      const cliMax1Json = JSON.parse(cliMax1.stdout) as {
        views: Array<{ viewport: string; provenance?: { key?: { profile?: string } } }>;
      };
      expect(cliMax1Json.views).toHaveLength(1);
      expect(cliMax1Json.views[0].viewport).toContain('13inch');
      expect(cliMax1Json.views[0].provenance?.key?.profile).toBe('13inch');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }, 90_000);
});
