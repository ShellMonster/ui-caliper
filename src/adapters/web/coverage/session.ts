import { constants } from 'node:fs';
import { open, realpath } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';
import type { ProtectedInput } from '../../../runtime/report-writer.js';

export const MAX_STORAGE_STATE_BYTES = 2 * 1024 * 1024;
const LOCAL_CDP_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);

export interface StorageStateData {
  readonly cookies: readonly Record<string, unknown>[];
  readonly origins: readonly Record<string, unknown>[];
}

export interface LoadedStorageState {
  readonly state: StorageStateData;
  readonly protectedInput: ProtectedInput;
}

export interface ReadOnlyCdpLease {
  readonly mode: 'cdp-readonly';
  readonly page: Page;
  readonly context: BrowserContext;
  readonly matchedUrl: string;
  /**
   * Releases ONLY our CDP client attachment without EVER calling `Browser.close`,
   * `context.close()`, or `page.close()` so user tabs remain alive.
   */
  readonly release: () => Promise<void>;
}

/**
 * Bounded fd-based loader for `--storage-state`.
 * Pins read-time `(dev, ino, path, canonicalPath)` for output protection, enforces regular file
 * and <= 2 MiB byte cap, and never echoes cookie/localStorage secrets in error messages.
 */
export async function loadProtectedStorageState(filePath: string): Promise<LoadedStorageState> {
  const absPath = resolve(filePath);
  const handle = await open(absPath, constants.O_RDONLY);
  try {
    const info = await handle.stat({ bigint: true });
    if (!info.isFile()) {
      throw new TypeError(`storageState path is not a regular file: ${absPath}`);
    }
    if (info.size > BigInt(MAX_STORAGE_STATE_BYTES)) {
      throw new RangeError(
        `storageState file exceeds maximum allowed size (${MAX_STORAGE_STATE_BYTES} bytes)`,
      );
    }
    const rawBuf = await handle.readFile();
    if (rawBuf.byteLength > MAX_STORAGE_STATE_BYTES) {
      throw new RangeError(
        `storageState content exceeds maximum allowed size (${MAX_STORAGE_STATE_BYTES} bytes)`,
      );
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawBuf.toString('utf8'));
    } catch {
      throw new TypeError('storageState file is not valid JSON');
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new TypeError('storageState JSON root must be an object');
    }
    const obj = parsed as Record<string, unknown>;
    if (!Array.isArray(obj.cookies) || !Array.isArray(obj.origins)) {
      throw new TypeError('storageState JSON must contain cookies[] and origins[] arrays');
    }
    const canonicalPath = await realpath(absPath);
    return {
      state: {
        cookies: obj.cookies as readonly Record<string, unknown>[],
        origins: obj.origins as readonly Record<string, unknown>[],
      },
      protectedInput: {
        dev: info.dev,
        ino: info.ino,
        path: absPath,
        canonicalPath,
      },
    };
  } finally {
    await handle.close();
  }
}

function assertLocalCdpEndpoint(cdpUrl: string): string {
  let parsed: URL;
  try {
    parsed = new URL(cdpUrl);
  } catch {
    throw new RangeError('Invalid local CDP URL');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'ws:') {
    throw new RangeError('CDP URL must use http: or ws: protocol');
  }
  if (parsed.username || parsed.password) {
    throw new RangeError('CDP URL must not include embedded credentials');
  }
  if (!LOCAL_CDP_HOSTS.has(parsed.hostname.toLowerCase())) {
    throw new RangeError('CDP URL must point to a local loopback host (127.0.0.1, localhost, ::1)');
  }
  return cdpUrl;
}

/**
 * Acquires a strictly read-only CDP lease to a uniquely matched open page in a local Chromium instance.
 * - Uses `chromium.connectOverCDP` without injecting shims, styles, or init scripts.
 * - Never calls `page.goto`, `page.setViewportSize`, `page.close`, `context.close`, or `Browser.close`.
 * - On `release()`, cleanly detaches the CDP client connection while keeping the remote browser
 *   and every user tab alive!
 */
export async function acquireReadOnlyCdpLease(options: {
  readonly cdpUrl: string;
  readonly targetUrlMatch?: string;
  readonly timeoutMs?: number;
}): Promise<ReadOnlyCdpLease> {
  const endpoint = assertLocalCdpEndpoint(options.cdpUrl);
  const timeout = Math.min(30_000, Math.max(1000, options.timeoutMs ?? 10_000));

  const browser: Browser = await chromium.connectOverCDP(endpoint, { timeout });

  // Collect all live open pages across existing contexts without opening or mutating any tab.
  const allPages: Page[] = [];
  for (const ctx of browser.contexts()) {
    for (const p of ctx.pages()) {
      if (!p.isClosed()) allPages.push(p);
    }
  }

  let matched: Page[] = allPages;
  if (options.targetUrlMatch) {
    const needle = options.targetUrlMatch;
    matched = allPages.filter((p) => {
      const u = p.url();
      return u === needle || u.startsWith(needle);
    });
  }

  // Detach helper: in Playwright connectOverCDP, `browser.close()` on a CDP-connected browser
  // closes ONLY the CDP WebSocket connection (NOT the remote Chromium process or user tabs).
  // However, to be doubly sure no `Browser.close` protocol command is ever sent, we never call
  // `page.close()` or `context.close()`, and only disconnect via `browser.close()`.
  const disconnectOnly = async (): Promise<void> => {
    try {
      await browser.close();
    } catch {
      // Ignore already-closed transport errors.
    }
  };

  if (matched.length === 0) {
    await disconnectOnly();
    throw new Error('No open Chromium tab matched the requested CDP target');
  }
  if (matched.length > 1) {
    await disconnectOnly();
    throw new Error(
      `Ambiguous CDP target: ${matched.length} open tabs matched; specify a unique targetUrlMatch`,
    );
  }

  const page = matched[0];
  let released = false;

  return {
    mode: 'cdp-readonly',
    page,
    context: page.context(),
    matchedUrl: page.url(),
    release: async () => {
      if (released) return;
      released = true;
      await disconnectOnly();
    },
  };
}
