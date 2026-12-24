import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { open, realpath } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';
import type { ProtectedInput } from '../../../runtime/report-writer.js';
import { startReadOnlyCdpProxy, type ReadOnlyCdpProxyHandle } from './cdp-proxy.js';

export const MAX_STORAGE_STATE_BYTES = 2 * 1024 * 1024;
const READ_CHUNK_BYTES = 64 * 1024;
const LOCAL_CDP_HOSTS = new Set(['127.0.0.1', 'localhost']);

export interface StorageStateData {
  readonly cookies: readonly Record<string, unknown>[];
  readonly origins: readonly Record<string, unknown>[];
}

function shortSha256(value: string): string {
  return createHash('sha256').update(value).digest('hex').slice(0, 16);
}

/**
 * Produces one-way hashed key+value digests for every cookie and origin localStorage entry
 * in a Playwright storageState object — NEVER embeds raw cookie or token values.
 */
export function summarizeStorageStateKeys(state: StorageStateData): readonly string[] {
  const entries: string[] = [];
  for (const c of state.cookies) {
    const name = typeof c.name === 'string' ? c.name : '';
    const domain = typeof c.domain === 'string' ? c.domain : '';
    const path = typeof c.path === 'string' ? c.path : '/';
    const valDigest = shortSha256(String(c.value ?? ''));
    entries.push(`cookie:${name}@${domain}:${path}=${valDigest}`);
  }
  for (const o of state.origins) {
    const origin = typeof o.origin === 'string' ? o.origin : '';
    const ls = Array.isArray(o.localStorage) ? o.localStorage : [];
    if (ls.length === 0) {
      entries.push(`origin:${origin}`);
    } else {
      for (const item of ls) {
        const rec = item && typeof item === 'object' ? (item as Record<string, unknown>) : undefined;
        const k = typeof rec?.name === 'string' ? rec.name : '';
        const valDigest = shortSha256(String(rec?.value ?? ''));
        entries.push(`ls:${origin}:${k}=${valDigest}`);
      }
    }
  }
  return entries.sort();
}

/**
 * Produces one-way hashed key+value digests for `localStorageInit` entries — NEVER embeds raw values.
 */
export function summarizeLocalStorageInitDigests(
  entries: Record<string, string> | undefined,
): readonly string[] | undefined {
  if (!entries) return undefined;
  const keys = Object.keys(entries);
  if (keys.length === 0) return undefined;
  return keys.sort().map((k) => `${k}=${shortSha256(String(entries[k] ?? ''))}`);
}

/**
 * Computes a one-way SHA-256 session-partition fingerprint from configured storageState keys,
 * localStorageInit keys, and active context cookies for the scanned URL (hashing values one-way
 * so zero raw cookie/token material ever appears in reports).
 */
export async function computeSessionPartitionFingerprint(params: {
  readonly page: Page;
  readonly rawPageUrl: string;
  readonly readOnlyCdp?: boolean;
  readonly storageStateKeys?: readonly string[];
  readonly localStorageInitKeys?: readonly string[];
}): Promise<string> {
  const { page, rawPageUrl, readOnlyCdp, storageStateKeys, localStorageInitKeys } = params;
  const cookieEntries: string[] = [];
  let cookieState: 'measured' | 'unavailable' = 'measured';
  if (readOnlyCdp) {
    cookieState = 'unavailable';
  } else {
    try {
      const urlForCookies = /^https?:/i.test(rawPageUrl) ? [rawPageUrl] : undefined;
      const cookies = urlForCookies ? await page.context().cookies(urlForCookies) : [];
      for (const c of cookies) {
        const valHash = createHash('sha256').update(String(c.value ?? '')).digest('hex').slice(0, 16);
        cookieEntries.push(`${c.name}@${c.domain}:${c.path}=${valHash}`);
      }
      cookieEntries.sort();
    } catch {
      cookieState = 'unavailable';
    }
  }
  return createHash('sha256')
    .update(
      JSON.stringify({
        v: 1,
        cookieState,
        storageStateKeys: storageStateKeys ? [...storageStateKeys].sort() : [],
        localStorageInitKeys: localStorageInitKeys ? [...localStorageInitKeys].sort() : [],
        cookies: cookieEntries,
      }),
    )
    .digest('hex');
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
   * Releases ONLY our CDP client attachment + loopback proxy without EVER calling
   * remote `Browser.close`, `context.close()`, or `page.close()`.
   */
  readonly release: () => Promise<void>;
}

/**
 * Strips credentials, query parameters, fragments, and sensitive DevTools browser UUIDs
 * from a URL before including it in errors, logs, or manifests.
 */
export function redactEndpointUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) return '<redacted-url>';
  const redactDevtools = (p: string): string =>
    p.replace(/(\/devtools\/(?:browser|page)\/)[^/?#]+/gi, '$1<redacted>');

  if (trimmed.startsWith('//')) {
    try {
      const u = new URL(`https:${trimmed}`);
      return `//${u.host}${redactDevtools(u.pathname)}`;
    } catch {
      return '<redacted-url>';
    }
  }
  try {
    const u = new URL(trimmed);
    if (u.protocol === 'about:' || u.protocol === 'data:' || u.protocol === 'blob:') {
      return `${u.protocol}${u.pathname}`.replace(/[?#].*$/, '');
    }
    return `${u.protocol}//${u.host}${redactDevtools(u.pathname)}`;
  } catch {
    return '<redacted-url>';
  }
}

function stripTrailingPunct(rawMatch: string, wrappedInSingleQuote: boolean): {
  readonly urlPart: string;
  readonly trailing: string;
} {
  let urlPart = rawMatch;
  let trailing = '';
  while (urlPart.length > 0) {
    const last = urlPart[urlPart.length - 1];
    if (
      last === '.' ||
      last === ',' ||
      last === ';' ||
      last === ':' ||
      last === '!' ||
      last === ']'
    ) {
      trailing = last + trailing;
      urlPart = urlPart.slice(0, -1);
    } else if (last === "'" && wrappedInSingleQuote) {
      trailing = last + trailing;
      urlPart = urlPart.slice(0, -1);
    } else if (last === ')') {
      const opens = (urlPart.match(/\(/g) ?? []).length;
      const closes = (urlPart.match(/\)/g) ?? []).length;
      if (closes > opens) {
        trailing = last + trailing;
        urlPart = urlPart.slice(0, -1);
        continue;
      }
      break;
    } else {
      break;
    }
  }
  return { urlPart, trailing };
}

/**
 * Strips credentials, query strings, fragments, and `/devtools/(browser|page)/<secret>` tokens
 * from any URL embedded inside error messages or diagnostic logs (including `about:` and
 * protocol-relative `//user:pass@host/path?q#h` forms).
 */
export function redactSecretsInText(rawText: string): string {
  return rawText
    .replace(
      /(?:(?:https?|wss?|file):\/\/|about:)[^\s"`<>]+/gi,
      (rawMatch, offset: number, full: string) => {
        const { urlPart, trailing } = stripTrailingPunct(
          rawMatch,
          offset > 0 && full[offset - 1] === "'",
        );
        return redactEndpointUrl(urlPart) + trailing;
      },
    )
    .replace(
      /(^|[\s([{"'`])(\/\/[^\s"`<>]+)/g,
      (fullMatch, lead: string, rawUrl: string, offset: number, full: string) => {
        const start = offset + lead.length;
        const { urlPart, trailing } = stripTrailingPunct(
          rawUrl,
          start > 0 && full[start - 1] === "'",
        );
        return lead + redactEndpointUrl(urlPart) + trailing;
      },
    )
    .replace(/(\/devtools\/(?:browser|page)\/)[^\s'"`/?#]+/gi, '$1<redacted>')
    .replace(
      /([?&][^=&\s'"`#]*?(?:token|key|auth|secret|session|password|sig|jwt|code|state|nonce)[^=&\s'"`#]*=)[^&\s'"`#)]+/gi,
      '$1<redacted>',
    );
}

/**
 * Scrubs raw host:port, DevTools UUID paths, credentials, and query tokens from transport error text.
 */
function sanitizeCdpTransportError(err: unknown): string {
  if (err instanceof SyntaxError) {
    return 'Invalid CDP JSON response';
  }
  const raw = err instanceof Error ? err.message : String(err);
  if (/Unexpected token|is not valid JSON/i.test(raw)) {
    return 'Invalid CDP JSON response';
  }
  return raw
    .replace(/(?:https?|wss?):\/\/[^\s'"`]+/gi, '<redacted-endpoint>')
    .replace(/\/\/[^\s'"`]+/gi, '<redacted-endpoint>')
    .replace(/\b(?:127\.0\.0\.1|localhost|\[?::1\]?):\d+\b/gi, '<local-cdp-host>')
    .replace(/\/devtools\/(?:browser|page)\/[^\s'"`]+/gi, '/devtools/<redacted>')
    .replace(/([?&](?:token|key|auth|secret|session|password)=)[^&\s'"`]+/gi, '$1<redacted>');
}

/**
 * Bounded fd-based loader for `--storage-state` (TOCTOU-safe).
 * Reads in bounded 64 KiB chunks directly from the opened fd up to `MAX_STORAGE_STATE_BYTES + 1`
 * bytes so concurrent growth after `stat()` never causes unbounded allocation.
 */
export async function loadProtectedStorageState(filePath: string): Promise<LoadedStorageState> {
  const absPath = resolve(filePath);
  const openFlags =
    constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0);
  const handle = await open(absPath, openFlags);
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

    const chunks: Buffer[] = [];
    let totalBytes = 0;
    const scratch = Buffer.allocUnsafe(READ_CHUNK_BYTES);
    while (true) {
      const remainingAllow = MAX_STORAGE_STATE_BYTES - totalBytes + 1;
      const toRead = Math.min(READ_CHUNK_BYTES, remainingAllow);
      const { bytesRead } = await handle.read(scratch, 0, toRead, null);
      if (bytesRead === 0) break;
      totalBytes += bytesRead;
      if (totalBytes > MAX_STORAGE_STATE_BYTES) {
        throw new RangeError(
          `storageState content exceeds maximum allowed size (${MAX_STORAGE_STATE_BYTES} bytes)`,
        );
      }
      chunks.push(Buffer.from(scratch.subarray(0, bytesRead)));
    }

    const rawBuf = Buffer.concat(chunks, totalBytes);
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
    throw new RangeError('CDP URL must target a local loopback host (127.0.0.1 or localhost)');
  }
  return cdpUrl;
}

/**
 * Exact origin + pathname (+ optional query & hash) URL matching for CDP target selection.
 * - `/pri` NEVER matches `/private?token=FAKE`.
 * - `/private#/public` NEVER matches `/private?token=FAKE#/admin`.
 */
export function matchesCdpTargetUrl(openPageUrl: string, targetUrl: string): boolean {
  if (openPageUrl === targetUrl) return true;
  try {
    const pUrl = new URL(openPageUrl);
    const tUrl = new URL(targetUrl);
    if (pUrl.origin !== tUrl.origin || pUrl.pathname !== tUrl.pathname) return false;
    if (tUrl.search && pUrl.search !== tUrl.search) return false;
    if (tUrl.hash && pUrl.hash !== tUrl.hash) return false;
    return true;
  } catch {
    return false;
  }
}

/**
 * Acquires a strictly read-only CDP lease to a uniquely matched open page in a local Chromium instance.
 * - Routes through a loopback read-only CDP filter proxy + `noDefaults: true` so Playwright
 *   NEVER sends `Page.setFontFamilies`, `Browser.setDownloadBehavior`,
 *   `Emulation.setFocusEmulationEnabled`, `Emulation.setEmulatedMedia`, or `Browser.close`!
 * - Redacts host:port, DevTools secret paths, credentials, and query tokens from ALL errors.
 */
export async function acquireReadOnlyCdpLease(options: {
  readonly cdpUrl: string;
  readonly targetUrlMatch?: string;
  readonly timeoutMs?: number;
}): Promise<ReadOnlyCdpLease> {
  const endpoint = assertLocalCdpEndpoint(options.cdpUrl);
  const timeout = Math.min(30_000, Math.max(1000, options.timeoutMs ?? 10_000));

  let proxy: ReadOnlyCdpProxyHandle | undefined;
  let browser: Browser;
  try {
    proxy = await startReadOnlyCdpProxy(endpoint, timeout);
    browser = await chromium.connectOverCDP(proxy.proxyWsUrl, { timeout, noDefaults: true });
  } catch (err) {
    if (proxy) await proxy.close().catch(() => {});
    const sanitized = sanitizeCdpTransportError(err);
    throw new Error(`Failed to attach read-only CDP lease: ${sanitized}`);
  }

  const allPages: Page[] = [];
  for (const ctx of browser.contexts()) {
    for (const p of ctx.pages()) {
      if (!p.isClosed()) allPages.push(p);
    }
  }

  let matched: Page[] = allPages;
  if (options.targetUrlMatch) {
    const target = options.targetUrlMatch;
    matched = allPages.filter((p) => matchesCdpTargetUrl(p.url(), target));
  }

  const disconnectOnly = async (): Promise<void> => {
    try {
      await browser.close();
    } catch {
      // ignore
    }
    if (proxy) {
      await proxy.close().catch(() => {});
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
    matchedUrl: redactEndpointUrl(page.url()),
    release: async () => {
      if (released) return;
      released = true;
      await disconnectOnly();
    },
  };
}
