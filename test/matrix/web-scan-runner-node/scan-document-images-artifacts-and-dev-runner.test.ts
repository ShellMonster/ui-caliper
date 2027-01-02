import { access, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { analyzeRailGrid } from '../../../src/index.js';
import {
  captureDecodedForOpticalIfNeeded,
  computePixelDemand,
  needsCleanPixelCapture,
  savePng,
} from '../../../src/adapters/web/scan/images.js';
import { createTargetDeadline, newTimings } from '../../../src/adapters/web/scan/budget.js';
import {
  extractBaseWithHydrationGuard,
  loadBaselinePage,
  verifyMainDocument,
} from '../../../src/adapters/web/scan/ready.js';
import { symlink, writeFile } from 'node:fs/promises';
import { makeDomExtractResult } from './_helpers.js';
import {
  buildZeroAtomDiagnosticHint,
  detectAuthRedirect,
  documentFailure,
  isBrowserErrorPage,
  trackMainDocument,
  type MainDocument,
} from '../../../src/adapters/web/scan/document.js';
import {
  captureFindingCrops,
  captureOverlayScreenshot,
} from '../../../src/adapters/web/scan/artifacts.js';
import { runDevAndScan } from '../../../src/adapters/web/dev-runner.js';
import {
  createFakePage,
  makeBox,
  makeSolidPng,
  makeVisualAtom,
  TEST_VIEWPORT,
} from './_helpers.js';

const tempDirs: string[] = [];

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await rm(dir, { recursive: true, force: true });
  }
});

describe('scan/document: MainDocument event state machine, PII-free zero-atom hints, and auth redirect detection', () => {
  it('tracks navigation lifecycle, ignores 204/205/304 & ERR_ABORTED, and records real failures and browser error pages', () => {
    const fake = createFakePage({ url: 'about:blank' });
    const doc = trackMainDocument(fake.page);

    // 1. Standard 200 navigation commits httpStatus and resets error counters
    const req1 = {
      isNavigationRequest: () => true,
      frame: () => fake.mainFrame,
      url: () => 'https://app.test/dashboard#top',
      failure: () => null,
    };
    fake.emitter.emit('request', req1);
    fake.emitter.emit('response', { request: () => req1, status: () => 200 });
    fake.setUrl('https://app.test/dashboard#top');
    fake.emitter.emit('framenavigated', fake.mainFrame);
    expect(doc.httpStatus).toBe(200);
    expect(doc.failure).toBeUndefined();
    expect(documentFailure(doc, false)).toBeUndefined();

    // 2. 204/205/304 response does NOT clobber existing committed document status
    const req204 = {
      isNavigationRequest: () => true,
      frame: () => fake.mainFrame,
      url: () => 'https://app.test/dashboard',
      failure: () => null,
    };
    fake.emitter.emit('request', req204);
    fake.emitter.emit('response', { request: () => req204, status: () => 204 });
    fake.emitter.emit('framenavigated', fake.mainFrame);
    expect(doc.httpStatus).toBe(200);

    // 3. ERR_ABORTED is ignored, while real network error records redacted failure
    const reqAborted = {
      isNavigationRequest: () => true,
      frame: () => fake.mainFrame,
      url: () => 'https://app.test/other',
      failure: () => ({ errorText: 'net::ERR_ABORTED' }),
    };
    fake.emitter.emit('request', reqAborted);
    fake.emitter.emit('requestfailed', reqAborted);
    expect(doc.failure).toBeUndefined();

    const reqFailed = {
      isNavigationRequest: () => true,
      frame: () => fake.mainFrame,
      url: () => 'https://alice:secret@app.test/private?token=TOK123',
      failure: () => ({ errorText: 'net::ERR_CONNECTION_REFUSED' }),
    };
    fake.emitter.emit('request', reqFailed);
    fake.emitter.emit('requestfailed', reqFailed);
    expect(doc.failure).toContain('ERR_CONNECTION_REFUSED');
    expect(doc.failure).not.toContain('alice:secret');
    expect(doc.failure).not.toContain('TOK123');
    expect(documentFailure(doc, true)).toBe(doc.failure);

    // 4. Browser error pages (chrome-error:, about:neterror) are flagged as navigation failures
    expect(isBrowserErrorPage('chrome-error://chromewebdata/')).toBe(true);
    expect(isBrowserErrorPage('edge-error://edgewebdata/')).toBe(true);
    expect(isBrowserErrorPage('about:neterror?e=dnsNotFound')).toBe(true);
    expect(isBrowserErrorPage('https://app.test/ok')).toBe(false);

    fake.setUrl('chrome-error://chromewebdata/');
    fake.emitter.emit('framenavigated', fake.mainFrame);
    expect(doc.httpStatus).toBeUndefined();
    expect(doc.failure).toContain('Navigation failed');

    // 5. pageerror & console errors never leak raw secrets; only allowlisted standard Error names kept (max 4)
    const reqFresh = {
      isNavigationRequest: () => true,
      frame: () => fake.mainFrame,
      url: () => 'https://app.test/spa',
      failure: () => null,
    };
    fake.emitter.emit('request', reqFresh);
    const customErr = new Error('password=SUPER_SECRET_12345 failed in mockServiceWorker');
    customErr.name = 'CustomSecretLeakError';
    fake.emitter.emit('pageerror', customErr);
    fake.emitter.emit('pageerror', new TypeError('cannot read property'));
    fake.emitter.emit('console', { type: () => 'error', text: () => 'bearer=SECRET_JWT' });
    fake.emitter.emit('console', { type: () => 'warning', text: () => 'navigator.serviceWorker blocked' });

    expect(doc.pageErrorCount).toBe(2);
    expect(doc.consoleErrorCount).toBe(1);
    expect(doc.serviceWorkerBlockedHint).toBe(true);
    expect(doc.errorCategories).toEqual(['RuntimeError', 'TypeError', 'ConsoleError']);

    const hintZh = buildZeroAtomDiagnosticHint(doc, false, 'zh');
    const hintEn = buildZeroAtomDiagnosticHint(doc, false, 'en');
    expect(hintZh).toBeDefined();
    expect(hintEn).toBeDefined();
    expect(hintZh).not.toContain('SUPER_SECRET_12345');
    expect(hintEn).not.toContain('SECRET_JWT');
    expect(hintEn).toContain('RuntimeError, TypeError, ConsoleError');
    expect(hintEn).toContain('--allow-service-workers');

    // Zero errors + SW blocked hint still produces guidance when SW blocked, and undefined when allowed
    const swOnlyDoc: MainDocument = {
      url: 'https://app.test/spa',
      httpStatus: 200,
      pageErrorCount: 0,
      consoleErrorCount: 0,
      serviceWorkerBlockedHint: true,
      errorCategories: [],
    };
    expect(buildZeroAtomDiagnosticHint(swOnlyDoc, false, 'en')).toContain('Service Worker registration was blocked');
    expect(buildZeroAtomDiagnosticHint(swOnlyDoc, true, 'en')).toBeUndefined();
  });

  it('enforces documentFailure HTTP 4xx/5xx gating and detectAuthRedirect across normal, hash, and docs routes', () => {
    const missingHttp: MainDocument = {
      url: 'https://app.test/page',
      pageErrorCount: 0,
      consoleErrorCount: 0,
      serviceWorkerBlockedHint: false,
      errorCategories: [],
    };
    expect(documentFailure(missingHttp, false)).toBe('Missing HTTP response');
    expect(documentFailure({ ...missingHttp, url: 'about:blank' }, false)).toBeUndefined();
    expect(documentFailure({ ...missingHttp, httpStatus: 500 }, false)).toBe('HTTP 500 loading page');
    expect(documentFailure({ ...missingHttp, httpStatus: 500 }, true)).toBeUndefined();

    // Redirect from dashboard to /login or #/login is detected and redacted
    const hit = detectAuthRedirect(
      'https://u:p@app.test/orders?token=TOK',
      'https://app.test/auth/login?next=%2Forders',
      'en',
    );
    expect(hit).toBeDefined();
    expect(hit!.redirectedFrom).toBe('https://app.test/orders');
    expect(hit!.authRedirectWarning).toContain('Auth/login redirect detected');
    expect(hit!.authRedirectWarning).not.toContain('TOK');

    const hashHit = detectAuthRedirect(
      'https://app.test/#/dashboard',
      'https://app.test/#/login?redirect=1',
      'zh',
    );
    expect(hashHit).toBeDefined();
    expect(hashHit!.authRedirectWarning).toContain('登录/鉴权重定向');

    // Docs paths, already-auth requests, same route, and invalid URLs never false-positive
    expect(detectAuthRedirect('https://app.test/home', 'https://app.test/docs/login', 'en')).toBeUndefined();
    expect(detectAuthRedirect('https://app.test/login', 'https://app.test/oauth/authorize', 'en')).toBeUndefined();
    expect(detectAuthRedirect('https://app.test/dashboard', 'https://app.test/dashboard?x=1', 'en')).toBeUndefined();
    expect(detectAuthRedirect('not-a-url', 'https://app.test/login', 'en')).toBeUndefined();
  });
});

describe('scan/artifacts: overlay screenshots, offscreen modal fallback, and finding crop error isolation', () => {
  const analysisWithFindings = analyzeRailGrid(
    [
      makeVisualAtom('a1', { rect: makeBox(32, 32, 120, 36) }),
      makeVisualAtom('a2', { rect: makeBox(32, 84, 120, 36) }),
      makeVisualAtom('a3', { rect: makeBox(38, 136, 120, 36) }),
    ],
    TEST_VIEWPORT,
  );

  it('falls back to offscreen redline composition when top-layer modal obscures canvas and still clears browser overlay', async () => {
    const dir = await makeTempDir('caliper-artifacts-');
    const outPath = join(dir, 'overlay.png');
    const basePng = makeSolidPng(1280, 800, [255, 255, 255, 255]);

    let preCheck = 0;
    let cleared = 0;
    const fake = createFakePage({
      screenshot: () => basePng,
      evaluate: async (_fn, arg) => {
        if (arg === 'pre-render') {
          preCheck += 1;
          return true; // force offscreen fallback directly
        }
        if (arg && typeof arg === 'object' && Object.keys(arg as Record<string, unknown>).length === 0) {
          cleared += 1;
        }
        return false;
      },
    });

    await captureOverlayScreenshot(fake.page, analysisWithFindings, outPath, true);
    expect(preCheck).toBe(1);
    expect(fake.calls.screenshots).toHaveLength(1);
    await expect(access(outPath)).resolves.toBeUndefined();

    // Post-render obscuration fallback also cleans up canvas and writes offscreen PNG
    const outPath2 = join(dir, 'overlay-post.png');
    const fakePost = createFakePage({
      screenshot: () => basePng,
      evaluate: async (_fn, arg) => {
        if (arg === 'pre-render') return false;
        if (arg === 'post-render') return true;
        if (arg && typeof arg === 'object' && Object.keys(arg as Record<string, unknown>).length === 0) {
          cleared += 1;
        }
        return undefined;
      },
    });
    await captureOverlayScreenshot(fakePost.page, analysisWithFindings, outPath2, false);
    expect(cleared).toBeGreaterThanOrEqual(2);
    await expect(access(outPath2)).resolves.toBeUndefined();
  });

  it('captures finding crops offscreen, returns empty when 0 findings, and records crop errors into imageErrors', async () => {
    const dir = await makeTempDir('caliper-crops-');
    const basePng = makeSolidPng(1280, 800, [255, 255, 255, 255]);
    const fake = createFakePage({
      screenshot: () => basePng,
      evaluate: async (_fn, arg) => (arg === 'pre-render' ? true : false),
    });

    // 0 findings -> 0 crops and 0 screenshots
    const cleanAnalysis = analyzeRailGrid(
      [
        makeVisualAtom('c1', { rect: makeBox(32, 32, 120, 36) }),
        makeVisualAtom('c2', { rect: makeBox(32, 84, 120, 36) }),
      ],
      TEST_VIEWPORT,
    );
    const noErrors: string[] = [];
    const emptyCrops = await captureFindingCrops(fake.page, cleanAnalysis, dir, 'clean', noErrors);
    expect(emptyCrops.crops).toEqual([]);
    expect(emptyCrops.findingToCropPath.size).toBe(0);
    expect(fake.calls.screenshots).toHaveLength(0);

    // With findings -> offscreen crops written & mapped to finding IDs
    expect(analysisWithFindings.findings.length).toBeGreaterThan(0);
    const cropErrors: string[] = [];
    const okCrops = await captureFindingCrops(
      fake.page,
      analysisWithFindings,
      join(dir, 'ok'),
      'case1',
      cropErrors,
    );
    expect(cropErrors).toEqual([]);
    expect(okCrops.crops.length).toBeGreaterThan(0);
    expect(okCrops.findingToCropPath.size).toBeGreaterThan(0);
    const writtenCropPath = Array.from(okCrops.findingToCropPath.values())[0];
    expect(writtenCropPath).toBeDefined();
    await expect(access(writtenCropPath!)).resolves.toBeUndefined();

    // Screenshot error inside crop loop is captured into imageErrors instead of crashing
    const failingPage = createFakePage({
      screenshot: async () => {
        throw new Error('Target page crashed during crop');
      },
      evaluate: async (_fn, arg) => (arg === 'pre-render' ? true : false),
    });
    const recordedErrors: string[] = [];
    const failCrops = await captureFindingCrops(
      failingPage.page,
      analysisWithFindings,
      join(dir, 'fail'),
      'case2',
      recordedErrors,
    );
    expect(failCrops.crops).toEqual([]);
    expect(recordedErrors.length).toBeGreaterThan(0);
    expect(recordedErrors[0]).toContain('Target page crashed during crop');
  });
});

describe('dev-runner: option validation and premature dev-server exit termination', () => {
  it('validates port (1024..65535), timeoutMs (1000..120000), and aborts immediately when dev command exits prematurely', async () => {
    await expect(runDevAndScan({ command: 'true', port: 80 })).rejects.toThrow(RangeError);
    await expect(runDevAndScan({ command: 'true', port: 70000 })).rejects.toThrow(RangeError);
    await expect(runDevAndScan({ command: 'true', port: 4173.5 })).rejects.toThrow(RangeError);
    await expect(
      runDevAndScan({ command: 'true', port: 4173, timeoutMs: 500 }),
    ).rejects.toThrow(RangeError);
    await expect(
      runDevAndScan({ command: 'true', port: 4173, timeoutMs: 200_000 }),
    ).rejects.toThrow(RangeError);

    // Premature child exit aborts HTTP wait immediately with stderr diagnostics
    await expect(
      runDevAndScan({
        command: `${JSON.stringify(process.execPath)} -e "console.error('EADDRINUSE_SENTINEL'); process.exit(7)"`,
        port: 54321,
        timeoutMs: 5000,
      }),
    ).rejects.toThrow(/Dev server exited prematurely.*EADDRINUSE_SENTINEL/s);
  });
});

describe('scan/images & scan/ready: pixel demand, watermark/layer shield cleanup, savePng security, and hydration retries', () => {
  it('computes pixel demand and restores watermark & layer shields on backdrop skip', async () => {
    const ctrlAtom = makeVisualAtom('btn-1');
    const demand = computePixelDemand({ atoms: [ctrlAtom], checkPillOptical: true, extendedChecks: false });
    expect(demand.pill).toBe(true);
    expect(needsCleanPixelCapture(demand)).toBe(true);

    const zeroFallbackDemand = computePixelDemand({ atoms: [], checkPillOptical: false, pixelFallback: true });
    expect(zeroFallbackDemand.fallback).toBe(true);
    expect(needsCleanPixelCapture(zeroFallbackDemand)).toBe(true);

    let wmRestored = 0;
    const fakeBackdrop = createFakePage({
      evaluate: async (_fn, arg) => {
        const rec = arg as Record<string, unknown> | undefined;
        if (rec && 'shieldId' in rec && 'probes' in rec) return 'backdrop';
        if (rec && 'shieldId' in rec && Object.keys(rec).length === 1) {
          wmRestored += 1;
          return wmRestored === 1 ? { isolatedCount: 2 } : true;
        }
        return undefined;
      },
    });
    const skipped = await captureDecodedForOpticalIfNeeded(
      fakeBackdrop.page,
      [ctrlAtom],
      1280,
      true,
      true,
      { knownSurfaceSelectors: ['#modal'] },
      2,
    );
    expect(skipped.opticalSkipReason).toBe('backdrop');
    expect(skipped.watermarksIsolated).toBe(2);
    expect(wmRestored).toBe(2);
    expect(fakeBackdrop.calls.screenshots).toHaveLength(0);
  });

  it('rejects symlink artifact directories and non-regular files in savePng while writing regular PNG atomically', async () => {
    const dir = await makeTempDir('caliper-savepng-');
    const goodPath = join(dir, 'shots', 'ok.png');
    const png = makeSolidPng(16, 16);
    await savePng(goodPath, png);
    await expect(access(goodPath)).resolves.toBeUndefined();

    const realDir = join(dir, 'real-dir');
    const symDir = join(dir, 'sym-dir');
    await symlink(realDir, symDir);
    await expect(savePng(join(symDir, 'bad.png'), png)).rejects.toThrow(/symbolic link/);

    const linkFile = join(dir, 'target-link.png');
    await writeFile(join(dir, 'orig.png'), png);
    await symlink(join(dir, 'orig.png'), linkFile);
    await expect(savePng(linkFile, png)).rejects.toThrow(/Not a regular file/);
  });

  it('verifies HTTP status gating in loadBaselinePage and runs bounded hydration retry in extractBaseWithHydrationGuard', async () => {
    const main404 = {
      url: 'https://app.test/missing',
      httpStatus: 404,
      pageErrorCount: 0,
      consoleErrorCount: 0,
      serviceWorkerBlockedHint: false,
      errorCategories: [],
    };
    expect(() => verifyMainDocument(main404, false)).toThrow(/HTTP 404/);
    expect(() => verifyMainDocument(main404, true)).not.toThrow();

    const deadline = createTargetDeadline(5000, performance.now());
    const mainOk = {
      url: 'https://app.test/app',
      httpStatus: 200,
      pageErrorCount: 0,
      consoleErrorCount: 0,
      serviceWorkerBlockedHint: false,
      errorCategories: [],
    };
    let extractCalls = 0;
    const fake = createFakePage({
      url: mainOk.url,
      evaluate: async (fnOrExpr) => {
        if (fnOrExpr === 'document.scripts.length > 0') return true;
        if (typeof fnOrExpr === 'function') {
          extractCalls += 1;
          return JSON.stringify(
            makeDomExtractResult({
              atoms: extractCalls >= 2 ? [makeVisualAtom('hydrated-btn')] : [],
            }),
          );
        }
        return undefined;
      },
    });
    const timings = newTimings();
    try {
      await loadBaselinePage({
        page: fake.page,
        url: mainOk.url,
        main: mainOk,
        options: { urls: [mainOk.url] },
        waitMs: 0,
        timings,
        deadline,
        setCurrentDocument: () => {},
      });
      extractCalls = 0;
      const hydrated = await extractBaseWithHydrationGuard({
        page: fake.page,
        main: mainOk,
        options: { urls: [mainOk.url] },
        baseExtractOptions: {},
        multiLayerEnabled: false,
        maxLayersPerPage: 0,
        initialOverlays: [],
        knownLayerSurfaceSelectors: new Set(),
        timings,
      });
      expect(hydrated.extracted.atoms).toHaveLength(1);
      expect(hydrated.extracted.atoms[0].id).toBe('hydrated-btn');
      expect(fake.calls.waitForTimeouts).toEqual([400]);
    } finally {
      deadline.dispose();
    }
  });
});
