import { chromium, devices, type Browser, type BrowserContext, type Page } from 'playwright';
import type { ViewportPreset } from '../../../core/types/base.js';
import type { StorageStateData } from '../coverage/session.js';
import type { ScanBudget } from './budget.js';
import { trackMainDocument, type MainDocument } from './document.js';

// Single-frame color separation assumes the same glyph coverage in every RGB channel.
export function launchScanBrowser(checkPillOptical = true): Promise<Browser> {
  return chromium.launch({ headless: true, args: checkPillOptical ? ['--disable-lcd-text'] : [] });
}

export interface PageLease {
  readonly context: BrowserContext;
  readonly page: Page;
  readonly main: MainDocument;
}

export interface SessionPool {
  readonly sessions: Map<string, Page>;
  readonly documents: WeakMap<Page, MainDocument>;
}

export function createSessionPool(): SessionPool {
  return {
    sessions: new Map<string, Page>(),
    documents: new WeakMap<Page, MainDocument>(),
  };
}

export function sessionPoolKey(mobile: boolean, colorScheme?: 'light' | 'dark'): string {
  return `${mobile ? 'mobile' : 'desktop'}|${colorScheme ?? 'default'}`;
}

export async function acquireTargetPage(
  browser: Browser,
  pool: SessionPool,
  vp: ViewportPreset,
  mobile: boolean,
  shared: boolean,
  localStorageInit: Record<string, string> | undefined,
  budget: ScanBudget,
  onContextCreated: (context: BrowserContext) => void,
  extra?: {
    readonly colorScheme?: 'light' | 'dark';
    readonly storageState?: StorageStateData;
  },
): Promise<PageLease> {
  const key = sessionPoolKey(mobile, extra?.colorScheme);
  let session = pool.sessions.get(key);
  let context: BrowserContext;
  if (!session || session.isClosed()) {
    context = await browser.newContext({
      viewport: { width: vp.width, height: vp.height },
      deviceScaleFactor: 2,
      serviceWorkers: 'block',
      ...(extra?.colorScheme ? { colorScheme: extra.colorScheme } : {}),
      ...(extra?.storageState
        ? { storageState: extra.storageState as unknown as Parameters<Browser['newContext']>[0] extends infer O ? O extends { storageState?: infer S } ? S : never : never }
        : {}),
      ...(mobile ? { isMobile: true, hasTouch: true, userAgent: devices['Pixel 8'].userAgent } : {}),
    });
    onContextCreated(context);
    budget.remaining();
    if (localStorageInit && Object.keys(localStorageInit).length > 0) {
      await context.addInitScript((entries: Record<string, string>) => {
        for (const [k, v] of Object.entries(entries)) window.localStorage.setItem(k, v);
      }, localStorageInit);
    }
    session = await context.newPage();
    pool.documents.set(session, trackMainDocument(session));
    if (shared) pool.sessions.set(key, session);
  } else {
    context = session.context();
    onContextCreated(context);
    await session.setViewportSize({ width: vp.width, height: vp.height });
  }
  return {
    context,
    page: session,
    main: pool.documents.get(session)!,
  };
}
