import { createServer, type Server } from 'node:http';
import { chromium, type Browser, type BrowserContext, type BrowserContextOptions, type Page } from 'playwright';
import { analyzeOpenPage } from '../../../src/adapters/web/browser.js';
import type { ViewportPreset } from '../../../src/core/types/base.js';
import type { ScanView } from '../../../src/core/types/scan.js';
import type { OpenPageOptions } from '../../../src/adapters/web/scan/budget.js';
import {
  buildDeterministicHtml,
  setDeterministicHtml,
  type DeterministicHtmlOptions,
} from './micro-font.js';

const POOL_STATE_KEY = Symbol.for('ui-caliper.test.sharedChromiumPool');

interface SharedPoolState {
  browserPromise: Promise<Browser> | null;
  browser: Browser | null;
  launchCount: number;
  hookRegistered: boolean;
}

function getPoolState(): SharedPoolState {
  const g = globalThis as Record<PropertyKey, unknown>;
  let state = g[POOL_STATE_KEY] as SharedPoolState | undefined;
  if (!state) {
    state = {
      browserPromise: null,
      browser: null,
      launchCount: 0,
      hookRegistered: false,
    };
    g[POOL_STATE_KEY] = state;
  }
  return state;
}

/** Returns how many Chromium instances this worker process has launched via the shared pool. */
export function getWorkerBrowserLaunchCount(): number {
  return getPoolState().launchCount;
}

/** Lazily launches at most ONE Chromium instance per Vitest worker process. */
export async function acquireSharedBrowser(): Promise<Browser> {
  const state = getPoolState();
  if (state.browser && state.browser.isConnected()) {
    return state.browser;
  }
  if (!state.browserPromise) {
    state.launchCount += 1;
    state.browserPromise = chromium
      .launch({
        headless: true,
        args: ['--disable-lcd-text'],
        ignoreDefaultArgs: ['--hide-scrollbars'],
      })
      .then((b) => {
        state.browser = b;
        b.once('disconnected', () => {
          if (state.browser === b) {
            state.browser = null;
            state.browserPromise = null;
          }
        });
        return b;
      })
      .catch((err) => {
        state.browserPromise = null;
        throw err;
      });
  }
  if (!state.hookRegistered) {
    state.hookRegistered = true;
    process.once('beforeExit', () => {
      void closeSharedBrowser();
    });
  }
  return state.browserPromise;
}

/** Safely closes the worker-shared Chromium instance (safe to call in `afterAll`). */
export async function closeSharedBrowser(): Promise<void> {
  const state = getPoolState();
  const promise = state.browserPromise;
  const active = state.browser;
  state.browserPromise = null;
  state.browser = null;
  if (active) {
    await active.close().catch(() => {});
    return;
  }
  if (promise) {
    const b = await promise.catch(() => null);
    if (b) await b.close().catch(() => {});
  }
}

export interface NetworkGuardHandle {
  readonly blockedUrls: readonly string[];
  assertNoBlockedRequests(): void;
}

function isAllowedRequestUrl(rawUrl: string, allowedOrigins: ReadonlySet<string>): boolean {
  if (
    rawUrl === 'about:blank' ||
    rawUrl.startsWith('data:') ||
    rawUrl.startsWith('blob:')
  ) {
    return true;
  }
  try {
    const parsed = new URL(rawUrl);
    return allowedOrigins.has(parsed.origin);
  } catch {
    return false;
  }
}

/**
 * Installs a strict zero-external-network route guard on a Playwright context.
 * Only `data:`, `about:blank`, `blob:`, and explicitly allow-listed local loopback origins pass.
 */
export async function installZeroExternalNetworkGuard(
  context: BrowserContext,
  allowedLoopbackOrigins: readonly string[] = [],
): Promise<NetworkGuardHandle> {
  const allowedSet = new Set<string>();
  for (const origin of allowedLoopbackOrigins) {
    const parsed = new URL(origin);
    if (parsed.hostname !== '127.0.0.1' && parsed.hostname !== 'localhost' && parsed.hostname !== '[::1]') {
      throw new RangeError(`Only local loopback origins may be allow-listed, got "${origin}"`);
    }
    allowedSet.add(parsed.origin);
  }

  const blockedUrls: string[] = [];
  await context.route('**/*', async (route) => {
    const url = route.request().url();
    if (isAllowedRequestUrl(url, allowedSet)) {
      await route.continue();
      return;
    }
    blockedUrls.push(url);
    await route.abort('blockedbyclient');
  });

  return {
    blockedUrls,
    assertNoBlockedRequests() {
      if (blockedUrls.length > 0) {
        throw new Error(
          `Zero-external-network guard blocked ${blockedUrls.length} unexpected request(s): ${blockedUrls.join(', ')}`,
        );
      }
    },
  };
}

export interface IsolatedPageOptions {
  readonly viewport?: { readonly width: number; readonly height: number };
  readonly deviceScaleFactor?: number;
  readonly colorScheme?: 'light' | 'dark' | 'no-preference';
  readonly allowedLoopbackOrigins?: readonly string[];
  readonly contextOptions?: Omit<BrowserContextOptions, 'viewport' | 'deviceScaleFactor' | 'colorScheme'>;
  /** Allow callers testing the guard itself to inspect blocked URLs without auto-throwing. */
  readonly allowBlockedExternalRequests?: boolean;
}

/**
 * Runs `fn` inside a fresh isolated BrowserContext + Page backed by the worker-shared Chromium
 * browser, enforcing zero external network requests and deterministic context teardown.
 */
export async function withIsolatedPage<T>(
  options: IsolatedPageOptions,
  fn: (page: Page, guard: NetworkGuardHandle, context: BrowserContext) => Promise<T>,
): Promise<T> {
  const browser = await acquireSharedBrowser();
  const context = await browser.newContext({
    ...options.contextOptions,
    viewport: options.viewport ?? { width: 1280, height: 800 },
    deviceScaleFactor: options.deviceScaleFactor ?? 1,
    colorScheme: options.colorScheme ?? 'light',
  });
  const guard = await installZeroExternalNetworkGuard(context, options.allowedLoopbackOrigins);
  try {
    const page = await context.newPage();
    const result = await fn(page, guard, context);
    if (!options.allowBlockedExternalRequests) {
      guard.assertNoBlockedRequests();
    }
    return result;
  } finally {
    await context.close().catch(() => {});
  }
}

export interface BatchStaticCase {
  readonly id: string;
  /** HTML fragment (for `sections` mode) or full/fragment HTML (for `sequential` mode). */
  readonly html: string;
  /** Optional extra CSS scoped or appended for this case. */
  readonly extraCss?: string;
  /** Optional per-case overrides for `analyzeOpenPage`. */
  readonly analyzeOptions?: OpenPageOptions;
  /** Optional HTML document options (used in `sequential` mode). */
  readonly htmlOptions?: DeterministicHtmlOptions;
}

export interface BatchStaticOptions {
  readonly viewport: ViewportPreset;
  readonly deviceScaleFactor?: number;
  readonly colorScheme?: 'light' | 'dark' | 'no-preference';
  /**
   * - `sections`: Packs all cases into a single HTML document as `<section data-caliper-case="...">`
   *   blocks and isolates extraction via `extractOptions.rootSelector`.
   * - `sequential`: Reuses a single BrowserContext + Page and updates content per case via
   *   `setDeterministicHtml` (required for viewport-level or document-overflow rules).
   */
  readonly mode?: 'sections' | 'sequential';
  readonly sharedCss?: string;
  readonly analyzeOptions?: OpenPageOptions;
}

/**
 * Evaluates multiple static read-only HTML cases on a single shared BrowserContext & Page,
 * amortizing browser launch and context setup overhead by >85%.
 */
export async function runBatchStaticCases(
  cases: readonly BatchStaticCase[],
  options: BatchStaticOptions,
): Promise<ReadonlyMap<string, ScanView>> {
  if (cases.length === 0) return new Map();
  const mode = options.mode ?? 'sections';
  const results = new Map<string, ScanView>();

  await withIsolatedPage(
    {
      viewport: { width: options.viewport.width, height: options.viewport.height },
      deviceScaleFactor: options.deviceScaleFactor ?? 1,
      colorScheme: options.colorScheme ?? 'light',
    },
    async (page) => {
      if (mode === 'sections') {
        const cssParts: string[] = [
          'body { margin: 0; padding: 0; background: #ffffff; }',
          'section[data-caliper-case] { display: none; position: relative; box-sizing: border-box; width: 100%; min-height: 100vh; }',
          'section[data-caliper-case][data-caliper-active="1"] { display: block; }',
        ];
        if (options.sharedCss) cssParts.push(options.sharedCss);
        for (const c of cases) {
          if (c.extraCss) cssParts.push(c.extraCss);
        }
        const bodyHtml = cases
          .map((c) => `<section data-caliper-case="${c.id}">${c.html}</section>`)
          .join('\n');
        await setDeterministicHtml(page, bodyHtml, { extraCss: cssParts.join('\n') });

        for (const c of cases) {
          const selector = `section[data-caliper-case="${c.id}"]`;
          await page.evaluate((activeId) => {
            for (const sec of document.querySelectorAll('section[data-caliper-case]')) {
              if (sec.getAttribute('data-caliper-case') === activeId) {
                sec.setAttribute('data-caliper-active', '1');
              } else {
                sec.removeAttribute('data-caliper-active');
              }
            }
            window.scrollTo(0, 0);
          }, c.id);
          await page.evaluate(
            () => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))),
          );
          const mergedOpts: OpenPageOptions = {
            ...options.analyzeOptions,
            ...c.analyzeOptions,
            extractOptions: {
              ...options.analyzeOptions?.extractOptions,
              ...c.analyzeOptions?.extractOptions,
              rootSelector: selector,
            },
          };
          const view = await analyzeOpenPage(page, options.viewport, mergedOpts);
          results.set(c.id, view);
        }
        return;
      }

      for (const c of cases) {
        const extraCss = [options.sharedCss ?? '', c.extraCss ?? ''].filter(Boolean).join('\n');
        await setDeterministicHtml(page, c.html, {
          ...c.htmlOptions,
          extraCss,
        });
        const mergedOpts: OpenPageOptions = {
          ...options.analyzeOptions,
          ...c.analyzeOptions,
          extractOptions: {
            ...options.analyzeOptions?.extractOptions,
            ...c.analyzeOptions?.extractOptions,
          },
        };
        const view = await analyzeOpenPage(page, options.viewport, mergedOpts);
        results.set(c.id, view);
      }
    },
  );

  return results;
}

export interface LoopbackFixtureServer {
  readonly origin: string;
  url(path: string): string;
  close(): Promise<void>;
}

/**
 * Starts a local-only `127.0.0.1` HTTP server serving deterministic HTML routes
 * (useful when same-origin `<style>` / `CSSStyleSheet.cssRules` or navigation is needed).
 */
export async function createLoopbackFixtureServer(
  routes: Readonly<Record<string, string>>,
  htmlOptions: DeterministicHtmlOptions = {},
): Promise<LoopbackFixtureServer> {
  const rendered = new Map<string, string>();
  for (const [path, raw] of Object.entries(routes)) {
    rendered.set(path, buildDeterministicHtml(raw, htmlOptions));
  }
  const server: Server = createServer((req, res) => {
    const pathname = (req.url ?? '/').split('?')[0];
    const body = rendered.get(pathname);
    if (body === undefined) {
      res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
      res.end('Not Found');
      return;
    }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(body);
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const addr = server.address();
  if (!addr || typeof addr === 'string') {
    throw new Error('Loopback fixture server failed to bind ephemeral TCP port');
  }
  const origin = `http://127.0.0.1:${addr.port}`;
  return {
    origin,
    url(path: string) {
      return `${origin}${path.startsWith('/') ? path : `/${path}`}`;
    },
    async close() {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}
