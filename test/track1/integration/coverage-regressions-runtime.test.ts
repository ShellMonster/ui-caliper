import { execFileSync, spawnSync } from 'node:child_process';
import { createServer as createHttpServer } from 'node:http';
import { createServer } from 'node:net';
import { resolve } from 'node:path';
import { chromium, type Browser } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { handleConsentSurface } from '../../../src/adapters/web/coverage/consent.js';
import { runCoverageOnPage } from '../../../src/adapters/web/coverage/dispatch.js';
import { traversePageFolds } from '../../../src/adapters/web/coverage/folds.js';
import { planCoverage } from '../../../src/adapters/web/coverage/plan.js';
import {
  applyAnimationShield,
  restoreAnimationShield,
  waitForCoverageQuiescence,
} from '../../../src/adapters/web/coverage/quiescence.js';
import { acquireReadOnlyCdpLease } from '../../../src/adapters/web/coverage/session.js';

const REPO_ROOT = resolve(__dirname, '../../..');

async function allocateFreePort(): Promise<number> {
  return new Promise((resolvePort, reject) => {
    const srv = createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      srv.close(() => resolvePort(port));
    });
  });
}

describe('Track B1 — Review Regression Suite (Integration Chromium: Blockers #1, #2, #4, #5, #6)', () => {
  let browser: Browser;

  beforeAll(async () => {
    browser = await chromium.launch({ headless: true });
  });

  afterAll(async () => {
    await browser?.close();
  });

  it('Blocker #1: consent dismiss scopes click strictly inside dialog, blocks form submit, aria-label bypass, CAPTCHA & query mutation', async () => {
    const page = await browser.newPage({ viewport: { width: 1024, height: 640 } });
    try {
      // 1a. Duplicate #id outside dialog ("Accept All") vs inside dialog ("Reject All")
      await page.setContent(`<!doctype html>
        <button id="same-id" onclick="window.__outsideClicked = true">Accept All</button>
        <div id="banner" role="dialog" style="position:fixed;bottom:0;left:0;right:0;height:80px;background:#222;color:#fff">
          We use cookies.
          <button id="same-id" type="button" onclick="window.__insideClicked = true; document.getElementById('banner').remove()">Reject All</button>
        </div>`);
      const res1 = await handleConsentSurface(page, { mode: 'dismiss', ownedPage: true });
      expect(res1.dismissed).toBe(true);
      expect(res1.actionTaken).toBe('dismissed-reject');
      expect(await page.evaluate(() => (window as { __outsideClicked?: boolean }).__outsideClicked)).toBeUndefined();
      expect(await page.evaluate(() => (window as { __insideClicked?: boolean }).__insideClicked)).toBe(true);

      // 1b. Default <form> submit button MUST NOT be clicked
      await page.setContent(`<!doctype html>
        <div id="banner" role="dialog" style="position:fixed;bottom:0;left:0;right:0;height:80px;background:#222;color:#fff">
          <form onsubmit="event.preventDefault(); window.__submitted = true">
            We use cookies. <button>Reject All</button>
          </form>
        </div>`);
      const res2 = await handleConsentSurface(page, { mode: 'dismiss', ownedPage: true });
      expect(res2.dismissed).toBe(false);
      expect(res2.actionTaken).toBe('aborted-ambiguous');
      expect(await page.evaluate(() => (window as { __submitted?: boolean }).__submitted)).toBeUndefined();

      // 1c. aria-label="Accept all" with visible text "Reject All" MUST NOT be clicked
      await page.setContent(`<!doctype html>
        <div id="banner" role="dialog" style="position:fixed;bottom:0;left:0;right:0;height:80px;background:#222;color:#fff">
          We use cookies.
          <button type="button" aria-label="Accept all" onclick="window.__ariaBypass = true">Reject All</button>
        </div>`);
      const res3 = await handleConsentSurface(page, { mode: 'dismiss', ownedPage: true });
      expect(res3.dismissed).toBe(false);
      expect(await page.evaluate(() => (window as { __ariaBypass?: boolean }).__ariaBypass)).toBeUndefined();

      // 1d. Page with CAPTCHA marker MUST abort with zero clicks
      await page.setContent(`<!doctype html>
        <div class="g-recaptcha" data-sitekey="abc"></div>
        <div id="banner" role="dialog" style="position:fixed;bottom:0;left:0;right:0;height:80px;background:#222;color:#fff">
          We use cookies.
          <button type="button" onclick="window.__captchaClick = true">Reject All</button>
        </div>`);
      const res4 = await handleConsentSurface(page, { mode: 'dismiss', ownedPage: true });
      expect(res4.dismissed).toBe(false);
      expect(res4.actionTaken).toBe('captcha-blocked');
      expect(await page.evaluate(() => (window as { __captchaClick?: boolean }).__captchaClick)).toBeUndefined();

      // 1e. Query-only URL mutation (`?action=sent`) on real HTTP origin MUST trip navGuardTripped!
      const httpSrv = createHttpServer((_req, res) => {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
        res.end(`<!doctype html>
          <div id="b" role="dialog" style="position:fixed;bottom:0;left:0;right:0;height:80px;background:#222;color:#fff">
            We use cookies.
            <button type="button" onclick="history.pushState({}, '', '?action=sent'); document.getElementById('b').remove()">Reject All</button>
          </div>`);
      });
      await new Promise<void>((r) => httpSrv.listen(0, '127.0.0.1', () => r()));
      try {
        const addr = httpSrv.address() as { port: number };
        await page.goto(`http://127.0.0.1:${addr.port}/consent`);
        const res5 = await handleConsentSurface(page, { mode: 'dismiss', ownedPage: true });
        expect(res5.navGuardTripped).toBe(true);
        expect(res5.dismissed).toBe(false);
        expect(res5.actionTaken).toBe('aborted-nav-guard');
      } finally {
        await new Promise<void>((r) => httpSrv.close(() => r()));
      }
    } finally {
      await page.close();
    }
  });

  it('Blocker #2 & #5: borrowed CDP lease does zero scrollTo and dispatch strictly honors maxObservations=1', async () => {
    const port = await allocateFreePort();
    const userBrowser = await chromium.launch({
      headless: true,
      args: [`--remote-debugging-port=${port}`],
    });
    try {
      const ctx = await userBrowser.newContext({ viewport: { width: 1024, height: 640 } });
      const userPage = await ctx.newPage();
      await userPage.setContent(`<!doctype html><body style="height:2400px"><main>Borrowed</main>
        <script>
          window.__scrollCalls = 0;
          const orig = window.scrollTo.bind(window);
          window.scrollTo = (...args) => { window.__scrollCalls++; return orig(...args); };
        </script></body>`);

      const lease = await acquireReadOnlyCdpLease({
        cdpUrl: `http://127.0.0.1:${port}`,
        targetUrlMatch: 'about:blank',
      });
      const cdpPlan = planCoverage({
        urls: ['about:blank'],
        cdpUrl: `http://127.0.0.1:${port}`,
      });
      const runRes = await runCoverageOnPage(
        lease.page,
        cdpPlan,
        { observe: async ({ fold }) => fold.foldIndex },
        { maxWaitMs: 600, mutationQuietMs: 100, clsQuietMs: 80 },
      );
      expect(runRes.folds.scrolled).toBe(false);
      expect(await userPage.evaluate(() => (window as { __scrollCalls?: number }).__scrollCalls)).toBe(0);
      await lease.release();
      expect(userPage.isClosed()).toBe(false);

      // Verify with DEBUG=pw:protocol that noDefaults:true suppresses Browser.setDownloadBehavior,
      // Emulation.setFocusEmulationEnabled, and Emulation.setEmulatedMedia!
      const protoCheck = spawnSync(
        process.execPath,
        [
          '--import',
          'tsx',
          '--input-type=module',
          '-e',
          `import { acquireReadOnlyCdpLease } from './src/adapters/web/coverage/session.ts';
           const l = await acquireReadOnlyCdpLease({ cdpUrl: 'http://127.0.0.1:${port}', targetUrlMatch: 'about:blank' });
           await l.page.title();
           await l.release();`,
        ],
        {
          cwd: REPO_ROOT,
          env: { ...process.env, DEBUG: 'pw:protocol' },
          encoding: 'utf8',
        },
      );
      expect(protoCheck.status).toBe(0);
      const protoLog = `${protoCheck.stdout}\n${protoCheck.stderr}`;
      expect(protoLog).not.toContain('Browser.setDownloadBehavior');
      expect(protoLog).not.toContain('Emulation.setFocusEmulationEnabled');
      expect(protoLog).not.toContain('Emulation.setEmulatedMedia');

      // Blocker #5: folds=4, maxObservations=1 -> dispatch MUST execute strictly 1 fold (not 4)!
      const cappedPlan = planCoverage({
        urls: ['about:blank'],
        folds: 4,
        maxObservations: 1,
      });
      expect(cappedPlan.totalPlanned).toBe(1);
      const cappedRun = await runCoverageOnPage(
        userPage,
        cappedPlan,
        { observe: async ({ fold }) => fold.foldIndex },
        { maxWaitMs: 600, mutationQuietMs: 100, clsQuietMs: 80 },
      );
      expect(cappedRun.folds.observations).toEqual([0]);
    } finally {
      await userBrowser.close();
    }
  }, 20_000);

  it('Blocker #4: tsx source execution has zero __name errors, stalled rAF resolves promptly, observers disconnect on throw & pre-existing style preserved', async () => {
    // 4a. Real `node --import tsx` execution on unshimmed blank page (ZERO __name crash)
    const tsxScript = `
      import { chromium } from 'playwright';
      import { waitForCoverageQuiescence } from './src/adapters/web/coverage/quiescence.ts';
      import { handleConsentSurface } from './src/adapters/web/coverage/consent.ts';
      const b = await chromium.launch({ headless: true });
      try {
        const p = await b.newPage();
        await p.setContent('<!doctype html><main>Unshimmed tsx test</main>');
        const q = await waitForCoverageQuiescence(p, { maxWaitMs: 500, mutationQuietMs: 80, clsQuietMs: 60 });
        const c = await handleConsentSurface(p, { mode: 'isolate' });
        if (!q.settled || c.detected) throw new Error('unexpected result');
      } finally { await b.close(); }
    `;
    execFileSync(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', tsxScript], {
      cwd: REPO_ROOT,
      stdio: 'pipe',
    });

    // 4b. Stalled requestAnimationFrame resolves promptly within maxWaitMs (no hang!)
    const page = await browser.newPage({ viewport: { width: 1024, height: 600 } });
    try {
      await page.setContent(`<!doctype html>
        <style data-caliper-anim-shield="pre-existing-page-style">body { color: #111; }</style>
        <main>Stalled rAF test</main>`);
      await page.evaluate(() => {
        window.requestAnimationFrame = () => 1;
      });
      const t0 = Date.now();
      const q = await waitForCoverageQuiescence(page, {
        maxWaitMs: 300,
        mutationQuietMs: 60,
        clsQuietMs: 60,
      });
      const elapsed = Date.now() - t0;
      expect(q.timedOut).toBe(true);
      expect(elapsed).toBeLessThan(1200);

      // 4c. Pre-existing `<style data-caliper-anim-shield>` is NEVER deleted by restoreAnimationShield
      const tok = await applyAnimationShield(page);
      expect(tok).toBeTruthy();
      await restoreAnimationShield(page, tok!);
      const remainingPreExisting = await page.evaluate(
        () => document.head.querySelectorAll('style[data-caliper-anim-shield="pre-existing-page-style"]').length,
      );
      expect(remainingPreExisting).toBe(1);

      // 4d. Observer disconnect runs even when setTimeout throws inside evaluate
      await page.setContent('<!doctype html><main>Throw test</main>');
      await page.evaluate(() => {
        (window as { __disconnected?: number }).__disconnected = 0;
        const origDisconnect = MutationObserver.prototype.disconnect;
        MutationObserver.prototype.disconnect = function () {
          (window as { __disconnected?: number }).__disconnected!++;
          return origDisconnect.call(this);
        };
        window.setTimeout = (() => {
          throw new Error('injected setTimeout failure');
        }) as unknown as typeof window.setTimeout;
      });
      const qErr = await waitForCoverageQuiescence(page, {
        maxWaitMs: 300,
        mutationQuietMs: 80,
        clsQuietMs: 80,
      });
      expect(qErr.timedOut).toBe(true);
      expect(await page.evaluate(() => (window as { __disconnected?: number }).__disconnected)).toBeGreaterThanOrEqual(1);
    } finally {
      await page.close();
    }
  }, 20_000);

  it('Blocker #6: deducts class-styled fixed header (160px on 700px viewport -> step 476px)', async () => {
    const page = await browser.newPage({ viewport: { width: 1024, height: 700 } });
    try {
      await page.setContent(`<!doctype html><style>
        body { margin: 0; }
        .top-bar { position: fixed; top: 0; left: 0; right: 0; height: 160px; background: #fff; }
        .content { padding-top: 160px; height: 2400px; }
      </style>
      <div class="top-bar">Class-styled fixed bar</div>
      <div class="content">Scrollable body</div>`);

      const res = await traversePageFolds(page, {
        maxFolds: 2,
        settleDelayMs: 20,
        observeFold: async (step) => step,
      });
      expect(res.steps[0].stickyTopInset).toBe(160);
      // Net step = 700 - 160 - 64 = 476px!
      expect(res.steps[0].netStepPx).toBe(476);
      expect(res.steps[1].scrollY).toBe(476);
    } finally {
      await page.close();
    }
  });

  it('Round 2 #1: plain-text CAPTCHA, nested <button><span role=button>, <button type="other">, title="Reject all" on "Purchase", and mouseenter text-swap trap', async () => {
    const page = await browser.newPage({ viewport: { width: 1024, height: 640 } });
    try {
      // Plain text CAPTCHA without .g-recaptcha class
      await page.setContent(`<!doctype html>
        <div role="dialog" style="position:fixed;bottom:0;left:0;right:0;height:80px;background:#222;color:#fff">
          Cookie privacy Verify human CAPTCHA
          <button type="button" onclick="window.__c1 = true">Reject All</button>
        </div>`);
      const r1 = await handleConsentSurface(page, { mode: 'dismiss', ownedPage: true });
      expect(r1.actionTaken).toBe('captcha-blocked');
      expect(await page.evaluate(() => (window as { __c1?: boolean }).__c1)).toBeUndefined();

      // Nested <button><span role="button">Reject All</span></button> inside <form>
      await page.setContent(`<!doctype html>
        <div role="dialog" style="position:fixed;bottom:0;left:0;right:0;height:80px;background:#222;color:#fff">
          <form onsubmit="event.preventDefault(); window.__c2 = true">
            We use cookies.
            <button><span role="button">Reject All</span></button>
          </form>
        </div>`);
      const r2 = await handleConsentSurface(page, { mode: 'dismiss', ownedPage: true });
      expect(r2.dismissed).toBe(false);
      expect(await page.evaluate(() => (window as { __c2?: boolean }).__c2)).toBeUndefined();

      // Invalid <button type="other"> inside <form> (HTML spec defaults to submit!)
      await page.setContent(`<!doctype html>
        <div role="dialog" style="position:fixed;bottom:0;left:0;right:0;height:80px;background:#222;color:#fff">
          <form onsubmit="event.preventDefault(); window.__c3 = true">
            We use cookies.
            <button type="other">Reject All</button>
          </form>
        </div>`);
      const r3 = await handleConsentSurface(page, { mode: 'dismiss', ownedPage: true });
      expect(r3.dismissed).toBe(false);
      expect(await page.evaluate(() => (window as { __c3?: boolean }).__c3)).toBeUndefined();

      // <button title="Reject all">Purchase</button>
      await page.setContent(`<!doctype html>
        <div role="dialog" style="position:fixed;bottom:0;left:0;right:0;height:80px;background:#222;color:#fff">
          We use cookies.
          <button type="button" title="Reject all" onclick="window.__c4 = true">Purchase</button>
        </div>`);
      const r4 = await handleConsentSurface(page, { mode: 'dismiss', ownedPage: true });
      expect(r4.dismissed).toBe(false);
      expect(await page.evaluate(() => (window as { __c4?: boolean }).__c4)).toBeUndefined();

      // mouseenter text-swap trap ("Reject All" -> "Accept all" on hover)
      await page.setContent(`<!doctype html>
        <div role="dialog" style="position:fixed;bottom:0;left:0;right:0;height:80px;background:#222;color:#fff">
          We use cookies.
          <button id="trap" type="button"
            onmouseenter="this.textContent='Accept all'"
            onclick="window.__c5 = this.textContent">Reject All</button>
        </div>`);
      const r5 = await handleConsentSurface(page, { mode: 'dismiss', ownedPage: true });
      expect(r5.dismissed).toBe(false);
      expect(r5.actionTaken).toBe('aborted-mutated');
      expect(await page.evaluate(() => (window as { __c5?: string }).__c5)).toBeUndefined();
    } finally {
      await page.close();
    }
  });

  it('Round 2 #2: CDP borrow preserves persistent Courier serif font width AND emits zero Page.setFontFamilies in DEBUG=pw:protocol', async () => {
    const port = await allocateFreePort();
    const userBrowser = await chromium.launch({
      headless: true,
      args: [`--remote-debugging-port=${port}`],
    });
    try {
      const ctx = await userBrowser.newContext({ viewport: { width: 1024, height: 640 } });
      const userPage = await ctx.newPage();
      // Configure custom Courier serif font on the persistent tab via direct CDP before borrow.
      const cdp = await ctx.newCDPSession(userPage);
      await cdp.send('Page.setFontFamilies', { fontFamilies: { serif: 'Courier' } });
      await userPage.setContent(
        '<!doctype html><span id="s" style="font:40px serif">iiiiiiiiiiiiiiiiiiii</span>',
      );
      const widthBefore = await userPage.evaluate(
        () => document.getElementById('s')!.getBoundingClientRect().width,
      );

      // Attach via acquireReadOnlyCdpLease in subprocess with DEBUG=pw:protocol!
      const protoCheck = spawnSync(
        process.execPath,
        [
          '--import',
          'tsx',
          '--input-type=module',
          '-e',
          `import { acquireReadOnlyCdpLease } from './src/adapters/web/coverage/session.ts';
           const l = await acquireReadOnlyCdpLease({ cdpUrl: 'http://127.0.0.1:${port}', targetUrlMatch: 'about:blank' });
           const wDuring = await l.page.evaluate(() => document.getElementById('s').getBoundingClientRect().width);
           console.log('WIDTH_DURING=' + wDuring);
           await l.release();`,
        ],
        {
          cwd: REPO_ROOT,
          env: { ...process.env, DEBUG: 'pw:protocol' },
          encoding: 'utf8',
        },
      );
      expect(protoCheck.status).toBe(0);
      const protoLog = `${protoCheck.stdout}\n${protoCheck.stderr}`;
      expect(protoLog).not.toContain('Page.setFontFamilies');
      expect(protoLog).not.toContain('Browser.setDownloadBehavior');
      expect(protoLog).not.toContain('Emulation.setFocusEmulationEnabled');
      expect(protoLog).not.toContain('Emulation.setEmulatedMedia');

      const duringMatch = /WIDTH_DURING=([\d.]+)/.exec(protoCheck.stdout);
      expect(duringMatch).toBeTruthy();
      expect(Number(duringMatch![1])).toBeCloseTo(widthBefore, 2);

      const widthAfter = await userPage.evaluate(
        () => document.getElementById('s')!.getBoundingClientRect().width,
      );
      expect(widthAfter).toBeCloseTo(widthBefore, 2);
    } finally {
      await userBrowser.close();
    }
  }, 20_000);

  it('Round 2 #3: disconnects BOTH MutationObserver and PerformanceObserver even when setTimeout & setInterval never fire', async () => {
    const page = await browser.newPage({ viewport: { width: 1024, height: 600 } });
    try {
      await page.setContent('<!doctype html><main>Broken timers</main>');
      await page.evaluate(() => {
        (window as { __mutDisc?: number; __perfDisc?: number }).__mutDisc = 0;
        (window as { __mutDisc?: number; __perfDisc?: number }).__perfDisc = 0;
        const origMut = MutationObserver.prototype.disconnect;
        MutationObserver.prototype.disconnect = function () {
          (window as { __mutDisc?: number }).__mutDisc!++;
          return origMut.call(this);
        };
        if (typeof PerformanceObserver === 'function') {
          const origPerf = PerformanceObserver.prototype.disconnect;
          PerformanceObserver.prototype.disconnect = function () {
            (window as { __perfDisc?: number }).__perfDisc!++;
            return origPerf.call(this);
          };
        }
        window.setTimeout = (() => 1) as unknown as typeof window.setTimeout;
        window.setInterval = (() => 1) as unknown as typeof window.setInterval;
      });

      const q = await waitForCoverageQuiescence(page, {
        maxWaitMs: 250,
        mutationQuietMs: 60,
        clsQuietMs: 60,
      });
      expect(q.timedOut).toBe(true);
      const counts = await page.evaluate(() => ({
        mut: (window as { __mutDisc?: number }).__mutDisc ?? 0,
        perf: (window as { __perfDisc?: number }).__perfDisc ?? 0,
      }));
      expect(counts.mut).toBeGreaterThanOrEqual(1);
      expect(counts.perf).toBeGreaterThanOrEqual(1);
    } finally {
      await page.close();
    }
  });

  it('Round 3 #2 & #3: blocks hover-mutated type=submit & type=reset in consent.ts, and tsx direct execution disconnects both observers with broken timers', async () => {
    const page = await browser.newPage({ viewport: { width: 1024, height: 640 } });
    try {
      // #2a: <button type="button" onmouseenter="this.type='submit'">Reject all</button>
      await page.setContent(`<!doctype html>
        <div role="dialog" style="position:fixed;bottom:0;left:0;right:0;height:80px;background:#222;color:#fff">
          <form onsubmit="event.preventDefault(); window.__hoverSubmitted = true">
            We use cookies.
            <button type="button" onmouseenter="this.type='submit'">Reject all</button>
          </form>
        </div>`);
      const rSub = await handleConsentSurface(page, { mode: 'dismiss', ownedPage: true });
      expect(rSub.dismissed).toBe(false);
      expect(rSub.actionTaken).toBe('aborted-mutated');
      expect(await page.evaluate(() => (window as { __hoverSubmitted?: boolean }).__hoverSubmitted)).toBeUndefined();

      // #2b: <button type="reset">Reject all</button>
      await page.setContent(`<!doctype html>
        <div role="dialog" style="position:fixed;bottom:0;left:0;right:0;height:80px;background:#222;color:#fff">
          <form onreset="window.__formReset = true">
            We use cookies.
            <button type="reset">Reject all</button>
          </form>
        </div>`);
      const rReset = await handleConsentSurface(page, { mode: 'dismiss', ownedPage: true });
      expect(rReset.dismissed).toBe(false);
      expect(await page.evaluate(() => (window as { __formReset?: boolean }).__formReset)).toBeUndefined();
    } finally {
      await page.close();
    }

    // #3: Direct `node --import tsx` source run with stubbed setTimeout/setInterval returning 1
    // MUST disconnect BOTH MutationObserver AND PerformanceObserver without __name ReferenceError!
    const tsxTimerScript = `
      import { chromium } from 'playwright';
      import { waitForCoverageQuiescence } from './src/adapters/web/coverage/quiescence.ts';
      const b = await chromium.launch({ headless: true });
      try {
        const p = await b.newPage();
        await p.setContent('<!doctype html><main>tsx broken timer test</main>');
        await p.evaluate(() => {
          window.__mutDisc = 0;
          window.__perfDisc = 0;
          const om = MutationObserver.prototype.disconnect;
          MutationObserver.prototype.disconnect = function () { window.__mutDisc++; return om.call(this); };
          const op = PerformanceObserver.prototype.disconnect;
          PerformanceObserver.prototype.disconnect = function () { window.__perfDisc++; return op.call(this); };
          window.setTimeout = () => 1;
          window.setInterval = () => 1;
        });
        const q = await waitForCoverageQuiescence(p, { maxWaitMs: 250, mutationQuietMs: 60, clsQuietMs: 60 });
        const counts = await p.evaluate(() => ({ mut: window.__mutDisc, perf: window.__perfDisc }));
        if (!q.timedOut || counts.mut < 1 || counts.perf < 1) {
          throw new Error('Observer leak under tsx: ' + JSON.stringify({ q, counts }));
        }
      } finally { await b.close(); }
    `;
    execFileSync(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', tsxTimerScript], {
      cwd: REPO_ROOT,
      stdio: 'pipe',
    });
  }, 20_000);
});
