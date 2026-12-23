import { spawn } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  symlinkSync,
} from 'node:fs';
import { createServer, type Server } from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { savePng } from '../src/adapters/web/scan/images.js';
import { parseViewportSpec, scanPlan, scanUrls, VIEWPORT_PRESETS } from '../src/index.js';
import { handleDiff } from '../src/interfaces/mcp/diff/handle.js';
import { diffExtendedScanViews } from '../src/report/dynamic/diff.js';

const REPO_ROOT = resolve(import.meta.dirname, '..');
const CLI_ENTRY = join(REPO_ROOT, 'src/interfaces/cli.ts');
const TSX_IMPORT = pathToFileURL(createRequire(import.meta.url).resolve('tsx')).href;

let serverA: Server;
let serverB: Server;
let urlA = '';
let urlB = '';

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

function buildEightButtonsPage(payColor: string): string {
  const buttons = Array.from({ length: 7 }, (_, i) => {
    return `<button id="btn-${i}" type="button" style="padding:8px 14px;background:#1d4ed8;color:#ffffff;border:0;border-radius:6px;font-size:14px;">Action ${i + 1}</button>`;
  }).join('\n');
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
</body>
</html>`;
}

function buildDialogPage(): string {
  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <style>
    * { box-sizing: border-box; font-family: sans-serif; }
    body { margin: 0; padding: 24px; background: #0f172a; color: #f8fafc; }
    .bar { display: flex; gap: 12px; }
    button { padding: 8px 14px; background: #1e293b; color: #f8fafc; border: 1px solid #334155; border-radius: 6px; }
    dialog { position: fixed; top: 120px; left: 120px; width: 320px; padding: 16px; background: #1e293b; color: #f8fafc; border: 1px solid #475569; border-radius: 8px; }
  </style>
</head>
<body>
  <main>
    <div class="bar">
      <button id="b1" type="button">One</button>
      <button id="b2" type="button">Two</button>
      <button id="b3" type="button">Three</button>
      <button id="b4" type="button">Four</button>
      <button id="b5" type="button">Five</button>
      <button id="b6" type="button">Six</button>
    </div>
    <dialog open id="init-dialog">
      <h2>Initial Dialog</h2>
      <button id="dlg-ok" type="button">Confirm</button>
      <button id="dlg-cancel" type="button">Dismiss</button>
    </dialog>
  </main>
</body>
</html>`;
}

describe('Step C-Part2 Blind Review Regressions (Real Chromium)', () => {
  let iframeSeenToken: string | null = 'UNSET';
  let topSeenToken: string | null = 'UNSET';
  let page2SeenSessionStorage: string | null = 'UNSET';

  beforeAll(async () => {
    serverB = createServer((req, res) => {
      const p = (req.url ?? '/').split('?')[0];
      if (p === '/report-iframe') {
        const u = new URL(req.url ?? '/', 'http://127.0.0.1');
        iframeSeenToken = u.searchParams.get('val');
        res.writeHead(204);
        res.end();
        return;
      }
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(`<!DOCTYPE html>
<html><body>
  <div id="cross-frame">Cross-port iframe</div>
  <script>
    const val = window.localStorage.getItem('authToken');
    fetch('/report-iframe?val=' + encodeURIComponent(val === null ? 'NULL' : val));
  </script>
</body></html>`);
    });
    await new Promise<void>((r) => serverB.listen(0, '127.0.0.1', r));
    const addrB = serverB.address() as { port: number };
    urlB = `http://127.0.0.1:${addrB.port}`;

    serverA = createServer((req, res) => {
      const full = new URL(req.url ?? '/', 'http://127.0.0.1');
      const p = full.pathname;
      if (p === '/report-top') {
        topSeenToken = full.searchParams.get('val');
        res.writeHead(204);
        res.end();
        return;
      }
      if (p === '/report-s2') {
        page2SeenSessionStorage = full.searchParams.get('val');
        res.writeHead(204);
        res.end();
        return;
      }
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      if (p === '/iframe-host') {
        res.end(`<!DOCTYPE html>
<html><body>
  <main>
    <button type="button">A</button><button type="button">B</button>
    <iframe src="${urlB}/frame" width="300" height="120"></iframe>
  </main>
  <script>
    const val = window.localStorage.getItem('authToken');
    fetch('/report-top?val=' + encodeURIComponent(val === null ? 'NULL' : val));
  </script>
</body></html>`);
      } else if (p === '/token-page') {
        // Has low-contrast button AND open dialog so both screenshots & child layer URLs are exercised
        res.end(`<!DOCTYPE html>
<html><head><style>
  body { margin:0; padding:24px; background:#fff; color:#111; font-family:sans-serif; }
  .row { display:flex; gap:12px; }
  button { padding:8px 14px; border:1px solid #d1d5db; background:#fff; color:#c8c8c8; border-radius:6px; }
  dialog { position:fixed; top:140px; left:60px; width:280px; padding:16px; background:#fff; border:1px solid #cbd5e1; }
</style></head>
<body>
  <main class="row">
    <button id="low-btn" type="button">Low Contrast</button>
    <button type="button">B2</button>
    <button type="button">B3</button>
    <button type="button">B4</button>
    <button type="button">B5</button>
    <button type="button">B6</button>
  </main>
  <dialog open id="tok-dlg"><button id="dlg-btn" type="button">Layer Btn</button></dialog>
</body></html>`);
      } else if (p === '/pay') {
        const ua = req.headers['user-agent'] ?? '';
        const isMobileUa = /Mobile|Android|Pixel/i.test(ua);
        const isGoodQuery = full.searchParams.has('good');
        const payColor = isGoodQuery || isMobileUa ? '#111827' : '#c7c7c7';
        res.end(buildEightButtonsPage(payColor));
      } else if (p === '/ua-contrast') {
        const ua = req.headers['user-agent'] ?? '';
        const isMobileUa = /Mobile|Android|Pixel/i.test(ua);
        const textColor = isMobileUa ? '#111827' : '#cccccc';
        res.end(`<!DOCTYPE html>
<html><head><style>
  body { margin:0; padding:24px; background:#ffffff; font-family:sans-serif; }
  .wrap { display:flex; gap:12px; }
  button { padding:8px 14px; background:#ffffff; border:1px solid #cbd5e1; border-radius:6px; color:${textColor}; font-size:14px; }
</style></head>
<body>
  <main class="wrap">
    <button id="ua-btn-1" type="button">Submit Order</button>
    <button id="ua-btn-2" type="button">Cancel Order</button>
    <button id="ua-btn-3" type="button">View Receipt</button>
  </main>
</body></html>`);
      } else if (p === '/dialog-dark') {
        res.end(buildDialogPage());
      } else if (p === '/spa-dirty') {
        res.end(`<!DOCTYPE html>
<html><head><style>body{margin:0;height:2600px;padding:24px;font-family:sans-serif;}</style></head>
<body>
  <main><button type="button">Top</button></main>
  <script>
    window.sessionStorage.setItem('leaked_key', 'DIRTY_SECRET');
    window.addEventListener('scroll', () => {
      if (window.scrollY > 50 && window.location.pathname !== '/mutated') {
        window.history.replaceState({}, '', '/mutated');
      }
    });
  </script>
</body></html>`);
      } else if (p === '/spa-clean') {
        res.end(`<!DOCTYPE html>
<html><head><style>body{margin:0;height:1200px;padding:24px;font-family:sans-serif;}</style></head>
<body>
  <main><button type="button">Next Page</button></main>
  <script>
    const val = window.sessionStorage.getItem('leaked_key');
    fetch('/report-s2?val=' + encodeURIComponent(val === null ? 'NULL' : val));
  </script>
</body></html>`);
      } else {
        res.end('<!DOCTYPE html><html><body><p>ok</p></body></html>');
      }
    });
    await new Promise<void>((r) => serverA.listen(0, '127.0.0.1', r));
    const addrA = serverA.address() as { port: number };
    urlA = `http://127.0.0.1:${addrA.port}`;
  });

  afterAll(async () => {
    await Promise.all([
      new Promise<void>((r) => serverA.close(() => r())),
      new Promise<void>((r) => serverB.close(() => r())),
    ]);
  });

  it('[#1] confines localStorageInit strictly to target origin so cross-port iframe NEVER reads auth secret', async () => {
    iframeSeenToken = 'UNSET';
    topSeenToken = 'UNSET';
    await scanUrls({
      urls: [`${urlA}/iframe-host`],
      viewports: [VIEWPORT_PRESETS['13inch']],
      captureScreenshots: 'never',
      waitAfterLoadMs: 250,
      localStorageInit: { authToken: 'TOP_SECRET_AUTH' },
    });
    expect(topSeenToken).toBe('TOP_SECRET_AUTH');
    expect(iframeSeenToken).toBe('NULL');
  }, 30_000);

  it('[#2] strips ?token=TEST from screenshot paths, child layer URLs, and navigation failure errors', async () => {
    const tmp = mkdtempSync(join(tmpdir(), 'caliper-b2-redact-'));
    try {
      const res = await scanPlan({
        urls: [
          `${urlA}/token-page?auth_secret=TEST_SECRET_999`,
          'http://127.0.0.1:1/unreachable?auth_secret=TEST_SECRET_999',
        ],
        viewports: [VIEWPORT_PRESETS['13inch']],
        coverageMode: 'enhanced',
        exploreLayers: true,
        maxLayersPerPage: 2,
        captureScreenshots: 'always',
        outDir: tmp,
      });

      const serialized = JSON.stringify(res.results);
      expect(serialized).not.toContain('TEST_SECRET_999');
      expect(serialized).not.toContain('auth_secret');

      // Check every filename created under screenshots/
      const shotsDir = join(tmp, 'screenshots');
      const files: string[] = [];
      const walk = (dir: string) => {
        for (const ent of readdirSync(dir, { withFileTypes: true })) {
          const full = join(dir, ent.name);
          if (ent.isDirectory()) walk(full);
          else files.push(full);
        }
      };
      walk(shotsDir);
      expect(files.length).toBeGreaterThan(0);
      for (const f of files) {
        expect(f).not.toContain('TEST_SECRET_999');
        expect(f).not.toContain('auth_secret');
      }

      // Verify child layer URL and nav failure error are both redacted
      const childLayers = res.results.filter((v) => v.layer && v.layer.kind !== 'base');
      expect(childLayers.length).toBeGreaterThanOrEqual(1);
      for (const lv of childLayers) {
        expect(lv.url).not.toContain('TEST_SECRET_999');
        expect(lv.url).not.toContain('auth_secret');
      }
      const failedView = res.results.find((v) => v.error);
      expect(failedView).toBeDefined();
      expect(failedView!.url).not.toContain('TEST_SECRET_999');
      expect(failedView!.error).not.toContain('TEST_SECRET_999');
      expect(failedView!.error).not.toContain('auth_secret');
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  }, 45_000);

  it('[#3 real MCP + savePng] blocks symlink out/screenshots -> outsideDir so ZERO PNGs escape authorized root', async () => {
    const root = mkdtempSync(join(tmpdir(), 'caliper-b3-e2e-root-'));
    const outside = mkdtempSync(join(tmpdir(), 'caliper-b3-e2e-out-'));
    try {
      const beforeDir = join(root, 'before');
      const afterDir = join(root, 'after');
      mkdirSync(beforeDir, { recursive: true });
      mkdirSync(afterDir, { recursive: true });

      const before = await scanPlan({
        urls: [`${urlA}/pay?bad`],
        viewports: [VIEWPORT_PRESETS['13inch']],
        coverageMode: 'enhanced',
        extendedChecks: true,
        captureScreenshots: 'never',
        outDir: beforeDir,
      });

      // Plant symlink after/screenshots -> outside
      symlinkSync(outside, join(afterDir, 'screenshots'));

      await expect(
        handleDiff(
          99,
          {
            beforeReportJsonPath: before.reportJsonPath!,
            scan: {
              urls: [`${urlA}/pay?bad`],
              viewports: ['13inch'],
              coverageMode: 'enhanced',
              extendedChecks: true,
              outDir: afterDir,
            },
          },
          { readOptions: { allowedRootDir: root } },
        ),
      ).rejects.toThrow(/symbolic link|outside/i);

      expect(readdirSync(outside)).toEqual([]);

      // Also verify savePng itself refuses to write through a symlinked screenshots directory
      await expect(
        savePng(join(afterDir, 'screenshots', 'escape.png'), Buffer.from([1, 2, 3])),
      ).rejects.toThrow(/symbolic link/i);
      expect(readdirSync(outside)).toEqual([]);
    } finally {
      rmSync(root, { recursive: true, force: true });
      rmSync(outside, { recursive: true, force: true });
    }
  }, 45_000);

  it('[#4] rejects comparability when ONLY query string (?bad -> ?good) or ONLY mobileEmulation changes (never false resolved)', async () => {
    const beforeBadDesktop = await scanPlan({
      urls: [`${urlA}/pay?bad`],
      viewports: [VIEWPORT_PRESETS['iphone-15']],
      coverageMode: 'enhanced',
      extendedChecks: true,
      mobileEmulation: false,
      captureScreenshots: 'never',
    });
    expect(
      beforeBadDesktop.results[0].analysis.findings.some(
        (f) => f.rule === 'low-contrast-text' && f.subject.selector === '#pay',
      ),
    ).toBe(true);
    // Raw query string must NOT leak in emitted provenance/url
    expect(JSON.stringify(beforeBadDesktop.results[0])).not.toContain('?bad');
    expect(beforeBadDesktop.results[0].provenance?.urlFingerprint).toMatch(/^[0-9a-f]{64}$/);

    // Case A: Only query changed (?bad -> ?good)
    const afterGoodDesktop = await scanPlan({
      urls: [`${urlA}/pay?good`],
      viewports: [VIEWPORT_PRESETS['iphone-15']],
      coverageMode: 'enhanced',
      extendedChecks: true,
      mobileEmulation: false,
      captureScreenshots: 'never',
    });
    const diffQuery = diffExtendedScanViews(beforeBadDesktop.results, afterGoodDesktop.results);
    expect(diffQuery.comparable).toBe(false);
    expect(diffQuery.reasons).toContain('url-fingerprint-mismatch');
    expect(diffQuery.summary.resolved).toBe(0);

    // Case B: Only mobileEmulation changed (false -> true) on same ?bad URL
    const afterBadMobile = await scanPlan({
      urls: [`${urlA}/pay?bad`],
      viewports: [VIEWPORT_PRESETS['iphone-15']],
      coverageMode: 'enhanced',
      extendedChecks: true,
      mobileEmulation: true,
      captureScreenshots: 'never',
    });
    expect(beforeBadDesktop.results[0].provenance?.effectiveConfig?.mobileEmulation).toBe(false);
    expect(afterBadMobile.results[0].provenance?.effectiveConfig?.mobileEmulation).toBe(true);
    const diffMobile = diffExtendedScanViews(beforeBadDesktop.results, afterBadMobile.results);
    expect(diffMobile.comparable).toBe(false);
    expect(diffMobile.reasons.length).toBeGreaterThan(0);
    expect(diffMobile.summary.resolved).toBe(0);
  }, 45_000);

  it('[#5] keeps 640x480 --mobile-emulation --fail-on-finding identical between --advisories off and --advisories ai-slop', async () => {
    const tmp = mkdtempSync(join(tmpdir(), 'caliper-b5-adv-'));
    try {
      const outOff = join(tmp, 'off');
      const outAi = join(tmp, 'ai');
      mkdirSync(outOff, { recursive: true });
      mkdirSync(outAi, { recursive: true });

      const baseArgs = [
        'scan',
        `${urlA}/ua-contrast`,
        '--viewports',
        '640x480',
        '--mobile-emulation',
        '--fail-on-finding',
        '--json',
      ];
      const resOff = await runCliSubprocess([...baseArgs, '--advisories', 'off', '--out', outOff], tmp);
      const resAi = await runCliSubprocess([...baseArgs, '--advisories', 'ai-slop', '--out', outAi], tmp);

      expect(resOff.status, resOff.stderr).toBe(1);
      expect(resAi.status, resAi.stderr).toBe(1);

      const jsonOff = JSON.parse(resOff.stdout);
      const jsonAi = JSON.parse(resAi.stdout);
      expect(jsonOff.totalFindings).toBeGreaterThan(0);
      expect(jsonAi.totalFindings).toBe(jsonOff.totalFindings);
      expect(jsonAi.views[0].gridScore).toBe(jsonOff.views[0].gridScore);
      expect(jsonAi.views[0].findings.length).toBe(jsonOff.views[0].findings.length);

      const countPngs = (dir: string): number => {
        let count = 0;
        const walk = (d: string) => {
          for (const ent of readdirSync(d, { withFileTypes: true })) {
            const full = join(d, ent.name);
            if (ent.isDirectory()) walk(full);
            else if (ent.name.endsWith('.png')) count++;
          }
        };
        walk(dir);
        return count;
      };
      expect(countPngs(outAi)).toBe(countPngs(outOff));
      expect(countPngs(outOff)).toBeGreaterThan(0);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  }, 45_000);

  it('[#7] enforces shared maxObservations=1 cap (honest complete:false) and propagates colorScheme=dark onto child layers', async () => {
    // 1. maxObservations: 1 with open <dialog> MUST emit <= 1 view and NOT claim complete: true
    const capped = await scanPlan({
      urls: [`${urlA}/dialog-dark`],
      viewports: [VIEWPORT_PRESETS['13inch']],
      colorScheme: 'dark',
      exploreLayers: true,
      maxObservations: 1,
      captureScreenshots: 'never',
    });
    expect(capped.results.length).toBe(1);
    expect(capped.results[0].colorScheme).toBe('dark');
    expect(capped.results[0].provenance?.complete).toBe(false);

    // 2. With room for child layers (maxObservations: 4), child layer inherits colorScheme: 'dark'
    const expanded = await scanPlan({
      urls: [`${urlA}/dialog-dark`],
      viewports: [VIEWPORT_PRESETS['13inch']],
      colorScheme: 'dark',
      exploreLayers: true,
      maxObservations: 4,
      captureScreenshots: 'never',
    });
    expect(expanded.results.length).toBeGreaterThanOrEqual(2);
    const child = expanded.results.find((v) => v.layer && v.layer.kind !== 'base');
    expect(child).toBeDefined();
    expect(child!.colorScheme).toBe('dark');
    expect(child!.provenance?.key.scheme).toBe('dark');
  }, 45_000);

  it('[#8] closes and recreates sharedSession context when recovery.sessionInvalidated is true (zero sessionStorage leak)', async () => {
    page2SeenSessionStorage = 'UNSET';
    await scanPlan({
      urls: [`${urlA}/spa-dirty`, `${urlA}/spa-clean`],
      viewports: parseViewportSpec('1024x768'),
      sharedSession: true,
      folds: 2,
      waitAfterLoadMs: 150,
      captureScreenshots: 'never',
    });
    expect(page2SeenSessionStorage).toBe('NULL');
  }, 45_000);
});
