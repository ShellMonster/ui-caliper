import { createServer } from 'node:net';
import { chromium, type Browser } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { handleConsentSurface } from '../../../src/adapters/web/coverage/consent.js';
import { runCoverageOnPage } from '../../../src/adapters/web/coverage/dispatch.js';
import { traversePageFolds } from '../../../src/adapters/web/coverage/folds.js';
import { planCoverage } from '../../../src/adapters/web/coverage/plan.js';
import {
  restoreAnimationShield,
  waitForCoverageQuiescence,
} from '../../../src/adapters/web/coverage/quiescence.js';
import {
  captureSpaBaseline,
  createSpaRecoveryStack,
} from '../../../src/adapters/web/coverage/recovery.js';
import { acquireReadOnlyCdpLease } from '../../../src/adapters/web/coverage/session.js';

async function allocateFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      srv.close(() => resolve(port));
    });
  });
}

describe('Track B1 — Enhanced Coverage Runtime (0.8.4 Integration)', () => {
  let browser: Browser;

  beforeAll(async () => {
    browser = await chromium.launch({ headless: true });
  });

  afterAll(async () => {
    await browser?.close();
  });

  it('settles after DOM mutations, disconnects observers cleanly, and reverses animation shield', async () => {
    const page = await browser.newPage({ viewport: { width: 1024, height: 640 } });
    try {
      await page.setContent(`<!doctype html>
        <style>@keyframes spin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }
        .spinner { width: 20px; height: 20px; animation: spin 1s linear infinite; }</style>
        <div id="host" class="spinner">Loading</div>
        <script>
          setTimeout(() => {
            const p = document.createElement('p');
            p.textContent = 'Hydrated content settled cleanly';
            document.body.appendChild(p);
          }, 80);
        </script>`);

      const q = await waitForCoverageQuiescence(page, {
        maxWaitMs: 2000,
        mutationQuietMs: 180,
        clsQuietMs: 120,
        animationShield: true,
        ownedPage: true,
      });

      expect(q.settled).toBe(true);
      expect(q.timedOut).toBe(false);
      expect(q.mutationCount).toBeGreaterThanOrEqual(1);
      expect(q.animationShieldApplied).toBe(true);
      expect(
        await page.evaluate(() => document.head.querySelectorAll('style[data-caliper-anim-shield]').length),
      ).toBe(1);

      await restoreAnimationShield(page, q.animationShieldToken);
      expect(
        await page.evaluate(() => document.head.querySelectorAll('style[data-caliper-anim-shield]').length),
      ).toBe(0);
    } finally {
      await page.close();
    }
  });

  it('isolates consent banner by default (zero clicks) and dismisses via reject-only button when requested', async () => {
    const page = await browser.newPage({ viewport: { width: 1024, height: 640 } });
    try {
      await page.setContent(`<!doctype html><style>
        #cookie-banner { position: fixed; bottom: 0; left: 0; right: 0; height: 80px; background: #222; color: #fff; padding: 16px; }
      </style>
      <main><h1>App Content</h1></main>
      <div id="cookie-banner" role="dialog">
        <span>We value your privacy and use cookies.</span>
        <button id="accept-btn" onclick="window.__accepted = true">Accept All</button>
        <button id="reject-btn" onclick="document.getElementById('cookie-banner').remove()">Reject All</button>
      </div>`);

      // Default isolate: zero clicks, banner stays visible, isolation rect returned.
      const isolated = await handleConsentSurface(page, { mode: 'isolate' });
      expect(isolated.detected).toBe(true);
      expect(isolated.dismissed).toBe(false);
      expect(isolated.actionTaken).toBe('isolated');
      expect(isolated.isolationRects).toHaveLength(1);
      expect(await page.evaluate(() => (window as { __accepted?: boolean }).__accepted)).toBeUndefined();

      // Explicit dismiss: clicks ONLY Reject All, never Accept All.
      const dismissed = await handleConsentSurface(page, { mode: 'dismiss', ownedPage: true });
      expect(dismissed.detected).toBe(true);
      expect(dismissed.dismissed).toBe(true);
      expect(dismissed.actionTaken).toBe('dismissed-reject');
      expect(dismissed.navGuardTripped).toBe(false);
      expect(await page.evaluate(() => (window as { __accepted?: boolean }).__accepted)).toBeUndefined();
    } finally {
      await page.close();
    }
  });

  it('traverses multiple folds with sticky header net-step & 64px overlap and restores initial scroll', async () => {
    const page = await browser.newPage({ viewport: { width: 1024, height: 500 } });
    try {
      await page.setContent(`<!doctype html><style>
        body { margin: 0; }
        header { position: fixed; top: 0; left: 0; right: 0; height: 60px; background: #fff; }
        main { padding-top: 60px; height: 2400px; background: linear-gradient(#f5f5f5, #ddd); }
      </style>
      <header>Sticky Header</header>
      <main><p>Long scrollable page</p></main>`);

      const res = await traversePageFolds(page, {
        maxFolds: 3,
        settleDelayMs: 20,
        observeFold: async (step) => step.scrollY,
      });

      expect(res.steps).toHaveLength(3);
      expect(res.steps[0].stickyTopInset).toBe(60);
      // Net step = 500 - 60 - 64 = 376px
      expect(res.steps[0].netStepPx).toBe(376);
      expect(res.steps[1].scrollY).toBe(376);
      expect(res.steps[2].scrollY).toBe(752);
      expect(res.stopReason).toBe('completed-requested-folds');

      // Initial scroll restored in finally
      const finalScrollY = await page.evaluate(() => window.scrollY);
      expect(finalScrollY).toBe(0);
    } finally {
      await page.close();
    }
  });

  it('unwinds SPA LIFO recovery stack and dispatches runCoverageOnPage end-to-end', async () => {
    const page = await browser.newPage({ viewport: { width: 1024, height: 600 } });
    try {
      await page.setContent(`<!doctype html>
        <main>
          <div role="tablist">
            <button id="t1" role="tab" aria-selected="true">Overview</button>
            <button id="t2" role="tab" aria-selected="false">Details</button>
          </div>
          <div style="height: 1200px">Body</div>
        </main>`);

      const baseline = await captureSpaBaseline(page);
      const stack = createSpaRecoveryStack(baseline);
      const order: string[] = [];

      await page.evaluate(() => {
        document.getElementById('t1')!.setAttribute('aria-selected', 'false');
        document.getElementById('t2')!.setAttribute('aria-selected', 'true');
      });
      stack.push({
        label: 'restore-tab',
        undo: async () => {
          order.push('restore-tab');
          await page.evaluate(() => {
            document.getElementById('t1')!.setAttribute('aria-selected', 'true');
            document.getElementById('t2')!.setAttribute('aria-selected', 'false');
          });
        },
      });
      stack.push({
        label: 'close-drawer',
        undo: async () => {
          order.push('close-drawer');
        },
      });

      const verified = await stack.unwindAndVerify(page);
      expect(order).toEqual(['close-drawer', 'restore-tab']);
      expect(verified.status).toBe('restored');
      expect(verified.sessionInvalidated).toBe(false);

      const plan = planCoverage({
        urls: ['about:blank'],
        folds: 2,
        coverageMode: 'enhanced',
      });
      const runOut = await runCoverageOnPage(
        page,
        plan,
        { observe: async ({ fold }) => fold.foldIndex },
        { maxWaitMs: 1200, mutationQuietMs: 120, clsQuietMs: 100, animationShield: true },
      );
      expect(runOut.folds.observations).toEqual([0, 1]);
      expect(runOut.recovery.status).toBe('restored');
    } finally {
      await page.close();
    }
  });

  it('attaches via --cdp-url read-only lease and keeps user tab 100% alive after release()', async () => {
    const port = await allocateFreePort();
    const userBrowser = await chromium.launch({
      headless: true,
      args: [`--remote-debugging-port=${port}`],
    });
    try {
      const userContext = await userBrowser.newContext({ viewport: { width: 1024, height: 640 } });
      const userPage = await userContext.newPage();
      await userPage.setContent('<!doctype html><title>User Live Tab</title><main id="live">Alive</main>');
      await userPage.evaluate(() => {
        (window as { __userSecret?: string }).__userSecret = 'still-intact';
      });

      const lease = await acquireReadOnlyCdpLease({
        cdpUrl: `http://127.0.0.1:${port}`,
        targetUrlMatch: 'about:blank',
      });
      expect(lease.mode).toBe('cdp-readonly');
      expect(await lease.page.title()).toBe('User Live Tab');

      // Release our read-only lease — must NEVER close user browser or user tab!
      await lease.release();

      expect(userPage.isClosed()).toBe(false);
      expect(
        await userPage.evaluate(() => (window as { __userSecret?: string }).__userSecret),
      ).toBe('still-intact');
      expect(await userPage.locator('#live').textContent()).toBe('Alive');
    } finally {
      await userBrowser.close();
    }
  }, 20_000);
});
