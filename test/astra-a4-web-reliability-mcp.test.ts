import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { diffScanFindings, type ScanView } from '../src/report/finding-evidence.js';
import { createServer } from 'node:http';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough, Writable } from 'node:stream';
import { setTimeout as delay } from 'node:timers/promises';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { scanUrls, VIEWPORT_PRESETS } from '../src/adapters/web/browser.js';
import { runDevAndScan } from '../src/adapters/web/dev-runner.js';
import { buildCliSummaryJson } from '../src/interfaces/coverage-output.js';
import { handleMcpJsonRpc, MAX_MCP_QUEUE_BYTES, startStdioMcpServer } from '../src/interfaces/mcp.js';

const server = createServer((req, res) => {
  res.writeHead(req.url === '/503' ? 503 : 200, { 'content-type': 'text/html' });
  const body = req.url === '/many'
    ? Array.from({ length: 24 }, (_, i) =>
        `<button style="width:104px;height:38px;background:white;color:#ccc;margin:10px" data-testid="b${i}">Button ${i}</button>`).join('')
    : '<button id="ready">Scan me</button>';
  res.end(`<!doctype html><meta name="viewport" content="width=device-width">${body}
    <script>
      document.title = [location.pathname,sessionStorage.seen || 'new',navigator.maxTouchPoints,
        /Mobile/.test(navigator.userAgent)].join('|');
      sessionStorage.seen = 'seen';
      if (location.pathname === '/heartbeat') setInterval(() => fetch('/ping'), 100);
    </script>`);
});
let origin: string;
let dir: string;
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'caliper-a4-'));
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('No HTTP port');
  origin = `http://127.0.0.1:${address.port}`;
});
afterAll(async () => {
  server.close();
  server.closeAllConnections();
  await rm(dir, { force: true, recursive: true });
});
const light = {
  viewports: [VIEWPORT_PRESETS['13inch']], captureScreenshots: 'never',
  checkPillOptical: false, readySelector: '#ready',
} as const;
async function mcp(paths: string[], args: Record<string, unknown> = {}) {
  const rpc = await handleMcpJsonRpc({
    id: 1, method: 'tools/call', params: { name: 'layout_probe_scan', arguments: {
      urls: paths.map(path => origin + path), viewports: ['13inch'], waitAfterLoadMs: 0,
      readySelector: 'button', checkPillOptical: false, ...args,
    } },
  });
  expect(rpc?.error).toBeUndefined();
  const { isError, content } = rpc?.result as { isError: boolean; content: { text: string }[] };
  return { isError, text: content[0].text, body: JSON.parse(content[0].text) };
}

it('surfaces HTTP errors in both scan modes and distinguishes total, partial and intentional measurements', async () => {
  for (const exploreLayers of [false, true]) {
    const { results } = await scanUrls({ ...light, urls: [origin + '/503'], exploreLayers });
    expect(results[0]).toMatchObject({ httpStatus: 503, phase: 'navigation', error: expect.stringContaining('HTTP 503') });
    expect(buildCliSummaryJson(results)).toMatchObject({ allFailed: true, totalErrors: 1 });
  }
  expect(await mcp(['/503'])).toMatchObject({ isError: true, body: { allFailed: true, partial: false } });
  const partial = await mcp(['/503', '/ok']);
  expect(partial).toMatchObject({ isError: false, body: { partial: true, failures: [{ httpStatus: 503 }] } });
  const allowed = await mcp(['/503'], { allowHttpErrorStatus: true, exploreLayers: true });
  expect(allowed).toMatchObject({ isError: false, body: { partial: false, views: [{ httpStatus: 503, metrics: { totalAtoms: 1 } }] } });
}, 20000);

it('retains the base and records missing triggers and missing surfaces', async () => {
  const { results } = await scanUrls({ ...light, urls: [origin], layerInteractions: [
    { label: 'Missing', triggerSelector: '#missing' }, { label: 'No-op', triggerSelector: '#ready' },
  ] });
  expect(results).toHaveLength(1);
  expect(results[0].analysis.metrics.totalAtoms).toBe(1);
  expect(results[0].layerAttempts?.map(a => a.status)).toEqual(['failed', 'failed']);
  expect(buildCliSummaryJson(results)).toMatchObject({ partial: true, totalErrors: 2 });
}, 15000);

it('skips oversized pixel allocations and preserves geometry even with overview enabled', async () => {
  let shots = 0;
  const { results: [view] } = await scanUrls({
    urls: [origin], viewports: [{ id: 'large', label: 'large', width: 4096, height: 2500 }],
    outDir: join(dir, 'large'), captureScreenshots: 'always', readySelector: '#ready',
    beforeScan: async page => { page.screenshot = async () => { shots++; throw new Error('unexpected'); }; },
  });
  expect(shots).toBe(0);
  expect(view).toMatchObject({ scaleFactor: 2, opticalSkipReason: 'pixel-limit-exceeded',
    analysis: { metrics: { totalAtoms: 1 }, coverage: { optical: { executed: false } } } });
  expect(view.screenshotPath).toBeUndefined();
});

it('keeps findings when overview and crop writes fail independently', async () => {
  const outDir = join(dir, 'failed-images');
  await writeFile(outDir, 'not a directory');
  const { results: [view], reportWriteErrors } = await scanUrls({
    urls: [origin + '/many'], viewports: light.viewports, readySelector: 'button',
    outDir, captureScreenshots: 'always',
  });
  expect(view.analysis.findings.length).toBeGreaterThan(0);
  expect(view.imageErrors).toHaveLength(2);
  expect(view.screenshotPath).toBeUndefined();
  expect(view.crops).toBeUndefined();
  expect(reportWriteErrors?.length).toBeGreaterThan(0);
});

it('skips idle waiting on 100ms heartbeat pages and bounds SDK callbacks', async () => {
  const options = { ...light, urls: [origin + '/heartbeat'] };
  const slow = (await scanUrls({ ...options, readySelector: undefined })).results[0];
  const fast = (await scanUrls({ ...options, waitForFonts: true })).results[0];
  expect(fast.analysis.metrics.totalAtoms).toBe(1);
  expect(fast.timings?.extractionMs).toBeGreaterThan(0);
  expect(fast.timings?.coreMs).toBeGreaterThan(0);
  console.log('heartbeat ms', slow.timings?.totalMs, fast.timings?.totalMs);
  expect(slow.timings!.totalMs - fast.timings!.totalMs).toBeGreaterThan(3000);
  const { results: [timeout] } = await scanUrls({ ...options, timeoutMs: 1000, beforeScan: () => new Promise(() => {}) });
  expect(timeout).toMatchObject({ phase: 'readiness', error: expect.stringContaining('Timed out') });
  expect(timeout.timings!.totalMs).toBeLessThan(2500);
}, 20000);

it('isolates four same-origin views, preserves order, and emulates touch only for phone presets', async () => {
  const urls = ['/first', '/second'].map(path => origin + path);
  let active = 0;
  let peak = 0;
  const { results } = await scanUrls({
    ...light, urls, viewports: [...light.viewports, VIEWPORT_PRESETS['iphone-15']],
    concurrency: 2, mobileEmulation: true, beforeScan: async (_, url) => {
      peak = Math.max(peak, ++active);
      await delay(url.endsWith('/first') ? 250 : 100);
      active--;
    },
  });
  expect(peak).toBe(2);
  expect(results.map(r => r.title)).toEqual([
    '/first|new|0|false', '/second|new|0|false', '/first|new|1|true', '/second|new|1|true',
  ]);
  expect(results.every(r => r.platform === 'web' && r.unit === 'px')).toBe(true);
  const shared = await scanUrls({ ...light, urls, sharedSession: true, concurrency: 2 });
  expect(shared.results[1].title).toContain('|seen|');
}, 10000);

it('returns compact findings, an explicit global page limit, and full evidence on disk', async () => {
  const full = await mcp(['/many'], { checkPillOptical: true });
  expect(full.isError).toBe(false);
  const bytes = Buffer.byteLength(full.text);
  const pretty = Buffer.byteLength(JSON.stringify(full.body, null, 2));
  console.log('MCP pretty/compact bytes', pretty, bytes);
  expect(bytes).toBeLessThan(pretty * 0.7);
  const page = await mcp(['/many'], { checkPillOptical: true, maxFindings: 2, outDir: join(dir, 'page'), captureCrops: false });
  expect(page.body).toMatchObject({ truncated: true, nextFindingOffset: 2, totalFindings: full.body.totalFindings });
  const findings = page.body.views[0].findings;
  expect(findings).toHaveLength(2);
  expect(findings[0]).toMatchObject({ axis: expect.any(String), testId: expect.stringMatching(/^b/) });
  expect(JSON.parse(await readFile(page.body.reportJsonPath, 'utf8'))[0].analysis.findings).toHaveLength(page.body.totalFindings);
}, 15000);

it('pauses input and waits for drain, then recovers after oversized and malformed lines', async () => {
  const input = new PassThrough({ highWaterMark: 1024 });
  const responses: { id: number | null; error?: { code: number } }[] = [];
  let release!: () => void;
  const output = new Writable({ highWaterMark: 1, write(chunk, _, done) {
    responses.push(JSON.parse(chunk.toString()));
    if (responses.length === 1) release = done;
    else done();
  } });
  const run = startStdioMcpServer(input, output);
  input.write('{"method":"ping","id":1}\n');
  await delay(20);
  expect(input.isPaused()).toBe(true);
  expect(input.write('x'.repeat(MAX_MCP_QUEUE_BYTES + 1))).toBe(false);
  input.end('\n{\n{"method":"ping","id":2}');
  expect(responses).toHaveLength(1);
  release();
  await run;
  expect(responses.map(r => r.error?.code ?? r.id)).toEqual([1, -32600, -32700, 2]);
});

it.runIf(process.platform !== 'win32')('rejects bad cwd and reaps the detached dev group after shell exit', async () => {
  const opts = { port: 65534, command: 'sleep 30', timeoutMs: 1000 };
  await expect(runDevAndScan({ ...opts, cwd: join(dir, 'absent') })).rejects.toThrow(/ENOENT/);
  const start = performance.now();
  await expect(runDevAndScan(opts)).rejects.toThrow(/Timed out/);
  const elapsed = performance.now() - start;
  console.log('dev timeout plus cleanup ms', elapsed);
  expect(elapsed).toBeLessThan(2200);

  const pidFile = join(dir, 'pid');
  const command = `(trap '' TERM; exec sleep 30) & echo $! > "${pidFile}"; sleep 0.1; exit 0`;
  await expect(runDevAndScan({ ...opts, timeoutMs: 10000, command })).rejects.toThrow(/exited prematurely/);
  const pid = Number(await readFile(pidFile, 'utf8'));
  expect(pid).toBeGreaterThan(1);
  try {
    expect(() => process.kill(pid, 0)).toThrow(/ESRCH/);
  } finally {
    try { process.kill(pid, 'SIGKILL'); } catch { /* already gone */ }
  }
}, 15000);

it('keeps CLI error accounting independent of the fail-on-finding exit policy', async () => {
  const args = ['node_modules/tsx/dist/cli.mjs', 'src/interfaces/cli.ts', 'scan', origin + '/503',
    '--viewports', '13inch', '--ready-selector', 'button', '--json', '--out', join(dir, 'cli')];
  const { stdout } = await promisify(execFile)(process.execPath, args);
  expect(JSON.parse(stdout)).toMatchObject({ totalErrors: 1, allFailed: true });
  await expect(promisify(execFile)(process.execPath, [...args, '--fail-on-finding'])).rejects.toMatchObject({ code: 1 });
}, 15000);

it('matches semantic targets across renumbering and refuses ambiguous or unverified resolutions', async () => {
  const { results: [view] } = await scanUrls({
    ...light, urls: [origin + '/many'], readySelector: 'button', checkPillOptical: true,
  });
  const first = view.analysis.findings[0];
  const layer = { label: 'Menu', kind: 'menu', id: 'layer-1', index: 1 } as const;
  const before: ScanView = { ...view, layer, analysis: { ...view.analysis, findings: [first] } };
  const clean: ScanView = { ...view, layer: { ...layer, id: 'layer-5', index: 5 }, analysis: { ...view.analysis, findings: [] } };
  const diff = (after: ScanView) => diffScanFindings([before], [after], { sameConfiguration: true })[0].status;
  expect(diff(clean)).toBe('resolved');
  expect(diff({ ...clean, analysis: { ...clean.analysis, findings: [{ ...first, id: 'F-999' }] } })).toBe('persisting');
  expect(diff({ ...clean, opticalSkipReason: 'screenshot-failed' })).toBe('unverified');
  expect(diff({ ...clean, scaleFactor: 3 })).toBe('unverified');
  expect(diff({ ...clean, analysis: { ...clean.analysis, decisions: [...clean.analysis.decisions, ...clean.analysis.decisions] } })).toBe('ambiguous');
  expect(diffScanFindings([before], [clean], { sameConfiguration: false })[0].status).toBe('unverified');
});
