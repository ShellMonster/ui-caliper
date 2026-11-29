import { spawn, type ChildProcess } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { scanUrls, type ScanTargetOptions } from './browser.js';

export interface DevScanOptions extends Omit<ScanTargetOptions, 'urls'> {
  /** Shell command to start the dev/preview server (e.g. "pnpm dev" or "vite preview --port 4173") */
  readonly command: string;
  /** Port the server listens on (1024..65535) */
  readonly port: number;
  /** Hostname to poll. Default: 127.0.0.1 */
  readonly host?: string;
  /** Working directory for the spawned server. Default: process.cwd() */
  readonly cwd?: string;
  /** Routes to scan (e.g. ["/", "/settings"] or ["#/dashboard", "#/settings"]). Default: ["/"] */
  readonly routes?: readonly string[];
  /** Server readiness timeout in ms (1000..120000). Default: 30000 */
  readonly timeoutMs?: number;
}

async function stopProcessTree(child: ChildProcess | undefined): Promise<void> {
  if (!child?.pid) return;
  const target = process.platform === 'win32' ? child.pid : -child.pid;
  const tryKill = (sig: NodeJS.Signals) => {
    try {
      process.kill(target, sig);
    } catch {
      // already exited
    }
  };
  tryKill('SIGTERM');
  const deadline = Date.now() + 2000;
  while (child.exitCode === null && Date.now() < deadline) {
    await delay(40);
  }
  if (child.exitCode === null) {
    tryKill('SIGKILL');
  }
}

async function waitForHttpReady(
  child: ChildProcess,
  url: string,
  timeoutMs: number,
  stderrChunks: string[],
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      const tail = stderrChunks.join('').slice(-600);
      throw new Error(
        `Dev server exited prematurely (code=${child.exitCode}) before ${url} became ready.${tail ? `\n${tail}` : ''}`,
      );
    }
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(1000) });
      if (res.status < 500) return;
    } catch {
      // keep polling
    }
    await delay(150);
  }
  throw new Error(`Timed out after ${timeoutMs}ms waiting for ${url}`);
}

function buildRouteUrl(origin: string, route: string): string {
  const trimmed = route.trim();
  if (!trimmed || trimmed === '/') return `${origin}/`;
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (trimmed.startsWith('#')) return `${origin}/${trimmed}`;
  if (trimmed.startsWith('/')) return `${origin}${trimmed}`;
  return `${origin}/${trimmed}`;
}

export async function runDevAndScan(options: DevScanOptions) {
  if (!Number.isInteger(options.port) || options.port < 1024 || options.port > 65535) {
    throw new RangeError(`port must be an integer in [1024, 65535], got ${String(options.port)}`);
  }
  const timeoutMs = options.timeoutMs ?? 30_000;
  if (!Number.isFinite(timeoutMs) || timeoutMs < 1000 || timeoutMs > 120_000) {
    throw new RangeError(`timeoutMs must be in [1000, 120000], got ${String(timeoutMs)}`);
  }
  const host = options.host ?? '127.0.0.1';
  const origin = `http://${host}:${options.port}`;
  const routes = options.routes && options.routes.length > 0 ? options.routes : ['/'];
  const urls = routes.map((r) => buildRouteUrl(origin, r));

  const stderrChunks: string[] = [];
  const child = spawn(options.command, {
    cwd: options.cwd ?? process.cwd(),
    shell: true,
    detached: process.platform !== 'win32',
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  child.stderr?.on('data', (buf: Buffer) => {
    stderrChunks.push(buf.toString('utf8'));
    if (stderrChunks.length > 20) stderrChunks.shift();
  });

  try {
    await waitForHttpReady(child, `${origin}/`, timeoutMs, stderrChunks);
    return await scanUrls({
      ...options,
      urls,
    });
  } finally {
    await stopProcessTree(child);
  }
}
