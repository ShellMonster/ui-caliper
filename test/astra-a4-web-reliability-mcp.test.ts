import { execFile, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { promisify } from 'node:util';
import type { ScanView } from '../src/core/types/scan.js';
import { diffScanFindings } from '../src/report/finding-evidence.js';
import { createServer } from 'node:http';
import { lstat, mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough, Writable } from 'node:stream';
import { once } from 'node:events';
import { summarizeReportCoverage } from '../src/report/coverage/report.js';
import { summarizeViewCoverage } from '../src/report/coverage/view.js';
import { computeUrlFingerprint } from '../src/adapters/web/scan/measure.js';
import { sanitizeUrlForDisplay } from '../src/core/url-sanitize.js';
import { sanitizeArtifactSlug } from '../src/runtime/node-pipeline.js';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { scanUrls, VIEWPORT_PRESETS } from '../src/adapters/web/browser.js';
import { runDevAndScan } from '../src/adapters/web/dev-runner.js';
import { buildCliSummaryJson } from '../src/interfaces/coverage-output.js';
import { handleMcpJsonRpc } from '../src/interfaces/mcp/handlers.js';
import { MAX_MCP_QUEUE_BYTES } from '../src/interfaces/mcp/protocol.js';
import { startStdioMcpServer } from '../src/interfaces/mcp/stdio.js';

vi.mock(import('node:fs/promises'), async original => {
  const fs = await original();
  return { ...fs, rename: vi.fn(fs.rename) };
});
vi.mock(import('node:crypto'), async original => {
  const crypto = await original();
  return { ...crypto, randomUUID: vi.fn(crypto.randomUUID) };
});

const server = createServer((req, res) => {
  const noContent = req.headers['x-reload-status'];
  if (noContent === '204' || noContent === '205') return res.writeHead(Number(noContent)).end();
  if (req.url === '/abort') return req.socket.destroy();
  if (req.url === '/disconnect') {
    res.writeHead(200, { 'content-type': 'text/html' });
    return res.end('<script>window.onload=()=>location.replace("/abort")</script><body hidden>');
  }
  res.writeHead(req.url === '/503' || req.url === '/err' || req.url === '/' ? 503 : 200, { 'content-type': 'text/html' });
  if (req.url === '/start') return res.end('<script>window.onload=()=>location.replace("/err")</script>');
  if (req.url === '/err') return res.end('<button id="final">Error</button>');
  if (req.url === '/frame') return res.end(`<iframe src="/err" onload="document.body.id='loaded'"></iframe><button>Ready</button>`);
  if (req.url === '/layers') return res.end(`
    <button id="ready" onclick="other.hidden=false">Open</button>
    <div id="invisible" hidden>Not shown</div>
    <div role="dialog" id="other" hidden><button id="unrelated">Unrelated</button></div>
    <script>document.onkeydown = e => { if (e.key === 'Escape') other.hidden=true; }</script>`);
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
  const { results } = await scanUrls({ ...light, urls: [origin + '/ok'], layerInteractions: [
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
    urls: [origin + '/ok'], viewports: [{ id: 'large', label: 'large', width: 4096, height: 2500 }],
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

it('isolates four same-origin views, preserves order, honors concurrency in standard & enhanced modes, and emulates touch only for phone presets', async () => {
  const urls = ['/first', '/second'].map(path => origin + path);
  const gates = Array.from({ length: 2 }, () => {
    let release!: () => void;
    const paired = new Promise<void>(resolve => { release = resolve; });
    return { release, paired, arrived: 0 };
  });
  let peak = 0;
  let active = 0;
  const { results } = await scanUrls({
    ...light, urls, viewports: [...light.viewports, VIEWPORT_PRESETS['iphone-15']],
    concurrency: 2, mobileEmulation: true, beforeScan: async page => {
      peak = Math.max(peak, ++active);
      const gate = gates[page.url().includes('/second') ? 1 : 0];
      if (++gate.arrived === 2) gate.release();
      await gate.paired;
      active--;
    },
  });
  expect(peak).toBe(2);
  expect(results.map(r => r.title)).toEqual([
    '/first|new|0|false', '/first|new|1|true', '/second|new|0|false', '/second|new|1|true',
  ]);
  expect(results.every(r => r.platform === 'web' && r.unit === 'px')).toBe(true);
  expect(results.every(r => r.provenance?.reportSchemaVersion === 2)).toBe(true);

  // Enhanced coverageMode MUST also honor concurrency: 2 (previously ignored in dual-runner enhanced-runner.ts)
  let enhPeak = 0;
  let enhActive = 0;
  let releaseEnh!: () => void;
  const enhPaired = new Promise<void>(resolve => { releaseEnh = resolve; });
  let enhArrived = 0;
  const enhanced = await scanUrls({
    ...light,
    urls,
    coverageMode: 'enhanced',
    concurrency: 2,
    beforeScan: async () => {
      enhPeak = Math.max(enhPeak, ++enhActive);
      if (++enhArrived === 2) releaseEnh();
      await enhPaired;
      enhActive--;
    },
  });
  expect(enhPeak).toBe(2);
  expect(enhanced.results.map(r => r.title)).toEqual([
    '/first|new|0|false', '/second|new|0|false',
  ]);
  expect(enhanced.results.every(r => r.provenance?.effectiveConfig?.coverageMode === 'enhanced')).toBe(true);

  const shared = await scanUrls({ ...light, urls, sharedSession: true, concurrency: 2 });
  expect(shared.results[1].title).toContain('|seen|');
}, 15000);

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
  let written!: () => void;
  const blocked = new Promise<void>(resolve => { written = resolve; });
  const output = new Writable({ highWaterMark: 1, write(chunk, _, done) {
    responses.push(JSON.parse(chunk.toString()));
    if (responses.length === 1) { release = done; written(); }
    else done();
  } });
  const run = startStdioMcpServer(input, output);
  input.write('{"method":"ping","id":1}\n');
  await blocked;
  expect(input.isPaused()).toBe(true);
  expect(input.write('x'.repeat(MAX_MCP_QUEUE_BYTES + 1))).toBe(false);
  input.end('\n{\n{"method":"ping","id":2}');
  expect(responses).toHaveLength(1);
  release();
  await run;
  expect(responses.map(r => r.error?.code ?? r.id)).toEqual([1, -32600, -32700, 2]);
});

it.runIf(process.platform !== 'win32')('rejects bad cwd and reaps the detached dev group after shell exit', async () => {
  const opts = { port: Number(new URL(origin).port), host: '127.0.0.1',
    command: `exec "${process.execPath}" -e 'setInterval(() => {}, 60000)'`, timeoutMs: 1000 };
  await expect(runDevAndScan({ ...opts, cwd: join(dir, 'absent') })).rejects.toThrow(/ENOENT/);
  const start = performance.now();
  await expect(runDevAndScan(opts)).rejects.toThrow(/Timed out/);
  const elapsed = performance.now() - start;
  console.log('dev timeout plus cleanup ms', elapsed);
  expect(elapsed).toBeLessThan(2200);

  const pidFile = join(dir, 'pid');
  const barrier = join(dir, 'child-ready');
  await promisify(execFile)('mkfifo', [barrier]);
  const command = `"${process.execPath}" -e 'process.on("SIGTERM", () => {});console.log(process.pid);setInterval(() => {}, 60000)' > "${barrier}" &
    read pid < "${barrier}"; echo "$pid" > "${pidFile}"`;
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
  expect(diff(clean)).toBe('unverified');
  const geometry = { ...first, axis: 'size' as const, rule: 'control-unexpected-wrap' as const, opticalMetrics: undefined };
  const geometric = { ...before, analysis: { ...before.analysis, findings: [geometry] } };
  expect(diffScanFindings([geometric], [clean], { sameConfiguration: true })[0].status).toBe('resolved');
  expect(diffScanFindings([geometric], [clean], { sameConfiguration: 'false' as unknown as boolean })[0].status).toBe('unverified');
  expect(diff({ ...clean, analysis: { ...clean.analysis, findings: [{ ...first, id: 'F-999' }] } })).toBe('persisting');
  expect(diff({ ...clean, opticalSkipReason: 'screenshot-failed' })).toBe('unverified');
  expect(diff({ ...clean, scaleFactor: 3 })).toBe('unverified');
  expect(diff({ ...clean, analysis: { ...clean.analysis, decisions: [...clean.analysis.decisions, ...clean.analysis.decisions] } })).toBe('ambiguous');
  expect(diffScanFindings([before], [clean], { sameConfiguration: false })[0].status).toBe('unverified');
});

it('validates the final HTTP document including shorthand URLs, ignoring iframe responses and fragments', async () => {
  const redirected = await mcp(['/start'], { readySelector: '#final' });
  expect(redirected).toMatchObject({ isError: true, body: { views: [{ url: origin + '/err', httpStatus: 503, error: expect.stringContaining('503') }] } });
  const allowed = await mcp(['/start'], { readySelector: '#final', allowHttpErrorStatus: true });
  expect(allowed).toMatchObject({ isError: false, body: { views: [{ url: origin + '/err', httpStatus: 503 }] } });
  const { results } = await scanUrls({ ...light, urls: [
    origin.slice('http://'.length) + '/503', origin + '/frame#one', origin + '/frame#two',
  ], sharedSession: true, readySelector: '#loaded' });
  expect(results.map(view => view.httpStatus)).toEqual([503, 200, 200]);
  expect(results.map(view => !!view.error)).toEqual([true, false, false]);
  expect(summarizeViewCoverage(results[1]).available).toBe(true);
  expect(summarizeReportCoverage(results).completeCoverageClaimed).toBe(false);
}, 10000);

it('never substitutes a different dialog for an explicit surface', async () => {
  const { results } = await scanUrls({ ...light, urls: [origin + '/layers'],
    layerInteractions: ['#absent', '#invisible', '[', '#other'].map(surfaceSelector => ({
      label: surfaceSelector, triggerSelector: '#ready', surfaceSelector,
    })) });
  expect(results.map(r => r.layer?.label)).toEqual(['主页面', '#other']);
  expect(results[0].layerAttempts?.map(a => a.status)).toEqual(['failed', 'failed', 'failed', 'succeeded']);
  expect(buildCliSummaryJson(results)).toMatchObject({ partial: true, totalErrors: 3 });
});

it('does not resolve a dropped optical candidate even if other controls were measured', async () => {
  const scan = (wide: boolean) => scanUrls({ ...light, urls: [origin + '/many'], readySelector: 'button',
    checkPillOptical: true, beforeScan: async page => {
      if (wide) await page.locator('[data-testid=b0]').evaluate(el => { el.style.width = '600px'; });
    } });
  const before = await scan(false);
  const after = await scan(true);
  expect([before, after].map(o => o.results[0].analysis.coverage?.optical.evaluated)).toEqual([24, 23]);
  const changes = diffScanFindings(before.results, after.results, { sameConfiguration: true });
  expect(changes.find(c => c.before?.subject.testId === 'b0' && c.before.rule === 'low-contrast-text')?.status).toBe('unverified');
});

it('stops recovery at the exhausted layer deadline and records unattempted steps', async () => {
  const { results } = await scanUrls({ ...light, urls: [origin + '/ok'], timeoutMs: 1000,
    layerInteractions: ['#missing', '#next'].map(triggerSelector => ({ label: triggerSelector, triggerSelector })) });
  expect(results.at(-1)).toMatchObject({ phase: 'layers', error: expect.stringContaining('Timed out') });
  expect(results[0].timings?.reloadCount).toBe(0);
  expect(results[0].layerAttempts?.map(a => a.status)).toEqual(['failed', 'skipped']);
});

it.each(['early close', 'async error', 'last callback'])('settles MCP writes on %s without leaking listeners', async mode => {
  const input = new PassThrough();
  let complete!: (error?: Error) => void;
  const output = new Writable({
    highWaterMark: mode === 'early close' ? 1 : 4096,
    write(_chunk, _encoding, done) {
      complete = done;
      output.emit('writing');
    },
  });
  const writing = once(output, 'writing');
  let settled = false;
  const run = startStdioMcpServer(input, output).finally(() => { settled = true; });
  input.end('{"method":"ping","id":1}\n');
  await writing;
  await new Promise<void>(resolve => setImmediate(resolve));
  expect(settled).toBe(false);
  if (mode === 'early close') {
    output.destroy();
    await expect(run).rejects.toThrow(/closed/);
  } else if (mode === 'async error') {
    complete(new Error('simulated EPIPE'));
    await expect(run).rejects.toThrow(/EPIPE/);
  } else {
    complete();
    await run;
  }
  for (const event of ['drain', 'close', 'error']) expect(output.listenerCount(event)).toBe(0);
});

it.runIf(process.platform !== 'win32').each(['SIGTERM', 'SIGINT'] as const)(
  'cleans the detached group before propagating %s during readiness', async signal => {
    const port = Number(new URL(origin).port);
    // The child's HTTP request is a barrier proving the detached process is running.
    const script = `require("node:http").get("${origin}/spawned/"+process.pid);setInterval(()=>{},60000)`;
    const options = { command: `exec "${process.execPath}" -e '${script}'`, port, timeoutMs: 10000 };
    const program = `import { runDevAndScan } from './src/adapters/web/dev-runner.ts';
      runDevAndScan(${JSON.stringify(options)}).catch(() => {process.exitCode=1});`;
    let detachedPid: number | undefined;
    let notify!: () => void;
    const spawned = new Promise<void>(resolve => { notify = resolve; });
    const onRequest = (req: import('node:http').IncomingMessage) => {
      if (req.url?.startsWith('/spawned/')) {
        detachedPid = Number(req.url.slice('/spawned/'.length));
        notify();
      }
    };
    server.on('request', onRequest);
    const parent = spawn(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', program], {
      stdio: 'ignore',
    });
    const exited = once(parent, 'exit');
    try {
      await Promise.race([spawned, exited.then(() => { throw new Error('Parent exited before spawn'); })]);
      expect(detachedPid).toBeGreaterThan(1);
      parent.kill(signal);
      const [code, reason] = await exited;
      expect([code, reason]).toEqual([null, signal]);
      expect(() => process.kill(detachedPid!, 0)).toThrow(/ESRCH/);
    } finally {
      server.off('request', onRequest);
      if (parent.exitCode === null && parent.signalCode === null) parent.kill('SIGKILL');
      if (detachedPid && detachedPid > 1) {
        try { process.kill(detachedPid, 'SIGKILL'); } catch { /* already reaped */ }
      }
    }
  }, 15000);

it.runIf(process.platform !== 'win32')('refuses an overview FIFO without waiting for a reader or losing geometry', async () => {
  const url = origin + '/ok?id=fifo_query_42&token=secret_fifo_tok';
  const outDir = join(dir, 'fifo');
  const shots = join(outDir, 'screenshots');
  await mkdir(shots, { recursive: true });
  const scanId = randomUUID();
  vi.mocked(randomUUID).mockReturnValueOnce(scanId);
  const slugUrl = `${sanitizeArtifactSlug(sanitizeUrlForDisplay(url))}_${computeUrlFingerprint(url, url).slice(0, 8)}`;
  expect(slugUrl).not.toContain('fifo_query');
  expect(slugUrl).not.toContain('secret');
  const fifo = join(shots, `13inch_1_${slugUrl}_${scanId}.png`);
  await promisify(execFile)('mkfifo', [fifo]);
  const { results: [view] } = await scanUrls({ ...light, urls: [url], outDir, timeoutMs: 2500, captureScreenshots: 'always' });
  expect(view.analysis.metrics.totalAtoms).toBe(1);
  expect(view.imageErrors).toEqual([expect.stringContaining('Not a regular file')]);
  expect(view.screenshotPath).toBeUndefined();
  expect((await lstat(fifo)).isFIFO()).toBe(true);
  expect(view.timings!.totalMs).toBeLessThan(process.env.CI ? 2200 : 1500);
  console.log('FIFO rejected in ms', view.timings!.totalMs);
}, 5000);

it('retains geometry and never publishes a late screenshot after the shared deadline', async () => {
  const url = origin + '/ok';
  const outDir = join(dir, 'late');
  let release!: (buffer: Buffer) => void;
  const late = new Promise<Buffer>(resolve => { release = resolve; });
  let timeout: number | undefined;
  let path: string | undefined;
  const { results: [view] } = await scanUrls({ ...light, urls: [url], outDir, timeoutMs: 2500,
    captureScreenshots: 'always', beforeScan: async page => {
      page.screenshot = async opts => {
        timeout = opts?.timeout;
        path = opts?.path;
        return late;
      };
    } });
  expect(timeout).toBeGreaterThan(0);
  expect(timeout).toBeLessThanOrEqual(2500);
  expect(path).toBeUndefined();
  expect(view).toMatchObject({ phase: 'analysis', analysis: { metrics: { totalAtoms: 1 } } });
  expect(view.imageErrors?.join(' ')).toMatch(/Timed out/);
  expect(view.timings!.totalMs).toBeLessThan(4000);
  const snapshot = JSON.stringify(view);
  release(Buffer.from('late'));
  await new Promise<void>(resolve => setImmediate(resolve));
  expect(JSON.stringify(view)).toBe(snapshot);
  expect(await readdir(outDir)).not.toContain('screenshots');
  console.log('late screenshot stopped in ms', view.timings!.totalMs);
}, 5000);

it('rejects Chromium error documents after a main-frame disconnect even when HTTP errors are allowed', async () => {
  // Only the replacement document has a visible body.
  const result = await mcp(['/disconnect'], { readySelector: 'body', timeoutMs: 3000, allowHttpErrorStatus: true });
  expect(result.isError).toBe(true);
  const [view] = result.body.views;
  expect(view.url).toMatch(/^chrome-error:/);
  expect(view.httpStatus).toBeUndefined();
  expect(view.error).toContain('/abort');
  expect(view.error).toMatch(/net::ERR_/);
});

it.each([204, 205])('keeps the committed 200 across a %i reload followed by a fragment', async status => {
  const url = origin + '/ok';
  const { results: [view] } = await scanUrls({
    ...light, urls: [url], readySelector: undefined, timeoutMs: 3000, waitForReady: async page => {
      await page.setExtraHTTPHeaders({ 'x-reload-status': String(status) });
      const response = page.waitForResponse(r => r.url() === url && r.status() === status, { timeout: 2000 });
      await page.evaluate(() => location.reload());
      await response;
      await page.evaluate(() => { location.hash = 'after'; });
    },
  });
  expect(view).toMatchObject({ url, httpStatus: 200, phase: 'complete' });
  expect(view.error).toBeUndefined();
});

it('retains the final HTTP failure when readiness expires or a callback throws', async () => {
  const result = await mcp(['/start'], { readySelector: '#does-not-exist', timeoutMs: 1000 });
  expect(result.isError).toBe(true);
  const [timeout] = result.body.views;
  expect(timeout).toMatchObject({ phase: 'readiness', url: origin + '/err', httpStatus: 503 });
  expect(timeout.error).toMatch(/HTTP 503/);
  expect(timeout.error).toMatch(/timed? ?out/i);
  const { results: [failed] } = await scanUrls({ ...light, urls: [origin + '/start'], readySelector: '#final',
    waitForReady: async () => { throw new Error('callback failure'); } });
  expect(failed).toMatchObject({ phase: 'readiness', url: origin + '/err', httpStatus: 503 });
  expect(failed.error).toContain('callback failure');
  expect(failed.error).toContain('HTTP 503');
});

it('isolates a delayed rename from a later scan writing the same target', async () => {
  const { rename: publish } = await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises');
  const outDir = join(dir, 'delayed-rename');
  const opts = { ...light, urls: [origin + '/ok'], outDir, captureScreenshots: 'always' as const };
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  let delayed: Promise<void> | undefined;
  let firstTarget: string | undefined;
  vi.mocked(rename).mockImplementationOnce((from, to) => {
    firstTarget = String(to);
    delayed = gate.then(() => publish(from, to));
    return delayed;
  });
  try {
    const { results: [first] } = await scanUrls({ ...opts, timeoutMs: 2500,
      beforeScan: async page => { page.screenshot = async () => Buffer.from('old'); } });
    expect(delayed).toBeDefined();
    expect(first.screenshotPath).toBeUndefined();
    expect(first.imageErrors?.join(' ')).toMatch(/Timed out/);
    const { results: [second] } = await scanUrls({ ...opts,
      beforeScan: async page => { page.screenshot = async () => Buffer.from('new'); } });
    expect(second.screenshotPath).toBeDefined();
    expect(second.screenshotPath).not.toBe(firstTarget);
    expect(await readFile(second.screenshotPath!, 'utf8')).toBe('new');
    release();
    await delayed;
    expect(await readFile(second.screenshotPath!, 'utf8')).toBe('new');
  } finally {
    release();
    await delayed;
    vi.mocked(rename).mockReset();
  }
}, 10000);
