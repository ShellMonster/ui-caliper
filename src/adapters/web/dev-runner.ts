import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { assertNoUnsupportedDeferredOptions } from '../../core/evidence/confidence.js';
import type { ExtendedScanView, ScanView } from '../../core/types/scan.js';
import { scanUrls, type ExtendedScanRequest } from './browser.js';

export interface DevScanOptions extends Omit<ExtendedScanRequest, 'urls'> {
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
  if (process.platform === 'win32') {
    if (child.exitCode === null && child.signalCode === null) {
      await new Promise<void>((done) => {
        execFile('taskkill', ['/PID', String(child.pid), '/T', '/F'], { timeout: 5000 }, (err) => {
          if (err && child.exitCode === null && child.signalCode === null) child.kill();
          done();
        });
      });
    }
    return;
  }

  // The shell can exit before descendants. Probe only the detached group we created.
  const group = -child.pid;
  const signal = (sig: NodeJS.Signals | 0): boolean => {
    try {
      return process.kill(group, sig);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ESRCH') return false;
      throw err;
    }
  };
  if (!signal('SIGTERM')) return;
  const deadline = Date.now() + 2000;
  while (signal(0)) {
    if (Date.now() >= deadline) {
      if (signal('SIGKILL')) {
        const reapUntil = Date.now() + 500;
        while (signal(0) && Date.now() < reapUntil) await delay(20);
      }
      return;
    }
    await delay(40);
  }
}

async function waitForHttpReady(url: string, timeoutMs: number, exited: AbortSignal): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    exited.throwIfAborted();
    const controller = new AbortController();
    const cancel = () => controller.abort();
    const timer = setTimeout(cancel, Math.min(1000, deadline - Date.now()));
    exited.addEventListener('abort', cancel, { once: true });
    try {
      const res = await fetch(url, { signal: controller.signal });
      await res.body?.cancel();
      if (res.status < 500) return;
    } catch {
      // The server may not yet be listening.
    } finally {
      clearTimeout(timer);
      exited.removeEventListener('abort', cancel);
    }
    exited.throwIfAborted();
    await delay(Math.min(150, deadline - Date.now()), undefined, { signal: exited })
      .catch(() => exited.throwIfAborted());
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

export async function runDevAndScan(
  options: DevScanOptions & { readonly extendedChecks: true },
): Promise<{
  results: ExtendedScanView[];
  reportJsonPath?: string;
  reportHtmlPath?: string;
  reportWriteErrors?: readonly string[];
}>;
export async function runDevAndScan(options: DevScanOptions): Promise<{
  results: ScanView[];
  reportJsonPath?: string;
  reportHtmlPath?: string;
  reportWriteErrors?: readonly string[];
}>;
export async function runDevAndScan(options: DevScanOptions): Promise<{
  results: ScanView[] | ExtendedScanView[];
  reportJsonPath?: string;
  reportHtmlPath?: string;
  reportWriteErrors?: readonly string[];
}> {
  assertNoUnsupportedDeferredOptions(options, 'runDevAndScan options');
  assertNoUnsupportedDeferredOptions(options.analyzerOptions, 'runDevAndScan analyzerOptions');
  assertNoUnsupportedDeferredOptions(options.extractOptions, 'runDevAndScan extractOptions');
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
  const exited = new AbortController();
  const onExit = (code: number | null, signal: NodeJS.Signals | null) => {
    const tail = stderrChunks.join('').slice(-600);
    exited.abort(new Error(
      `Dev server exited prematurely (code=${code}, signal=${signal}) before ${origin}/ became ready.${tail ? `\n${tail}` : ''}`,
    ));
  };
  child.once('error', err => exited.abort(err));
  child.once('exit', onExit);
  child.once('close', onExit);
  child.stderr?.on('data', (buf: Buffer) => {
    stderrChunks.push(buf.toString('utf8'));
    if (stderrChunks.length > 20) stderrChunks.shift();
  });

  let cleanup: Promise<void> | undefined;
  const stop = () => cleanup ??= stopProcessTree(child);
  let terminating = false;
  const removeSignals = () => {
    process.off('SIGINT', interrupt);
    process.off('SIGTERM', terminate);
  };
  const shutdown = (signal: 'SIGINT' | 'SIGTERM') => {
    if (terminating) return;
    terminating = true;
    exited.abort(new Error(`Dev server interrupted by ${signal}`));
    const finish = () => {
      removeSignals();
      // Restore the default signal exit only if the embedding application
      // has no handler of its own. Never deliver its signal twice.
      if (process.listenerCount(signal) === 0) process.kill(process.pid, signal);
    };
    void stop().then(finish, finish);
  };
  const interrupt = () => shutdown('SIGINT');
  const terminate = () => shutdown('SIGTERM');
  process.on('SIGINT', interrupt);
  process.on('SIGTERM', terminate);
  try {
    await waitForHttpReady(`${origin}/`, timeoutMs, exited.signal);
    exited.signal.throwIfAborted();
    return await scanUrls({
      ...options,
      urls,
    });
  } finally {
    try {
      await stop();
    } finally {
      removeSignals();
    }
  }
}
