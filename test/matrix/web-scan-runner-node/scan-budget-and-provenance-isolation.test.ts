import { mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { sanitizeRouteUrlForProvenance } from '../../../src/core/url-sanitize.js';
import { UI_CALIPER_VERSION } from '../../../src/core/version.js';
import {
  createTargetDeadline,
  errorText,
  newTimings,
  normalizeEffectiveL0Thresholds,
  timed,
  validateLayerOptions,
  validateViewport,
  withinBudget,
} from '../../../src/adapters/web/scan/budget.js';
import {
  buildFailedScanView,
  createProtectedOutputTracker,
  finalizePlanProvenance,
  persistWebScanReports,
} from '../../../src/adapters/web/scan/persist.js';
import { runWebScan } from '../../../src/adapters/web/scan/runner.js';
import { runReadOnlyCdpPlan } from '../../../src/adapters/web/scan/cdp-runner.js';
import { planCoverage } from '../../../src/adapters/web/coverage/plan.js';
import { measureView } from '../../../src/adapters/web/scan/measure.js';
import {
  createFakePage,
  makeDomExtractResult,
  makeScanViewWithProvenance,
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
  vi.useRealTimers();
  vi.restoreAllMocks();
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await rm(dir, { recursive: true, force: true });
  }
});

describe('scan/budget: option validation, deadline controller, and L0 threshold normalization', () => {
  it('validates validateLayerOptions boundaries (1..20) and rejects invalid types or blanks', () => {
    expect(validateLayerOptions({})).toBe(6);
    expect(validateLayerOptions({ exploreLayers: true, maxLayersPerPage: 1 })).toBe(1);
    expect(validateLayerOptions({ exploreLayers: false, maxLayersPerPage: 20 })).toBe(20);

    expect(() =>
      validateLayerOptions({ exploreLayers: 'yes' as unknown as boolean }),
    ).toThrow(TypeError);
    expect(() => validateLayerOptions({ maxLayersPerPage: 0 })).toThrow(RangeError);
    expect(() => validateLayerOptions({ maxLayersPerPage: 21 })).toThrow(RangeError);
    expect(() => validateLayerOptions({ maxLayersPerPage: 2.5 })).toThrow(RangeError);
    expect(() => validateLayerOptions({ maxLayersPerPage: Number.NaN })).toThrow(RangeError);

    const exactTwenty = Array.from({ length: 20 }, (_, i) => ({
      label: `Step ${i}`,
      triggerSelector: `#trig-${i}`,
      surfaceSelector: `#surf-${i}`,
      kind: 'popover' as const,
      closeKey: 'Escape',
    }));
    expect(validateLayerOptions({ layerInteractions: exactTwenty })).toBe(6);
    expect(() =>
      validateLayerOptions({
        layerInteractions: [
          ...exactTwenty,
          { label: 'Step 20', triggerSelector: '#trig-20' },
        ],
      }),
    ).toThrow(RangeError);

    const invalidSteps: ReadonlyArray<{ input: unknown; err: typeof TypeError | typeof RangeError }> = [
      { input: 'not-array', err: TypeError },
      { input: [null], err: TypeError },
      { input: [{ label: 123, triggerSelector: '#a' }], err: TypeError },
      { input: [{ label: '   ', triggerSelector: '#a' }], err: RangeError },
      { input: [{ label: 'ok', triggerSelector: 42 }], err: TypeError },
      { input: [{ label: 'ok', triggerSelector: '  ' }], err: RangeError },
      { input: [{ label: 'ok', triggerSelector: '#a', surfaceSelector: 9 }], err: TypeError },
      { input: [{ label: 'ok', triggerSelector: '#a', surfaceSelector: ' ' }], err: RangeError },
      { input: [{ label: 'ok', triggerSelector: '#a', kind: 'bogus' }], err: RangeError },
      { input: [{ label: 'ok', triggerSelector: '#a', closeKey: 9 }], err: TypeError },
      { input: [{ label: 'ok', triggerSelector: '#a', closeKey: '  ' }], err: RangeError },
    ];
    for (const row of invalidSteps) {
      expect(() =>
        validateLayerOptions({ layerInteractions: row.input as never }),
      ).toThrow(row.err);
    }
  });

  it('validates viewport dimensions and integer bounds', () => {
    expect(() => validateViewport({ id: 'min', label: 'Min', width: 200, height: 200 })).not.toThrow();
    expect(() => validateViewport({ id: 'max', label: 'Max', width: 7680, height: 4320 })).not.toThrow();
    expect(() => validateViewport({ id: 'float', label: 'Float', width: 1280.5, height: 800 })).toThrow(RangeError);
    expect(() => validateViewport({ id: 'small', label: 'Small', width: 199, height: 800 })).toThrow(RangeError);
    expect(() => validateViewport({ id: 'tall', label: 'Tall', width: 1280, height: 4321 })).toThrow(RangeError);
  });

  it('enforces createTargetDeadline exact zero-remaining boundary, idempotent expire, and withinBudget race', async () => {
    vi.useFakeTimers();
    let now = 1000;
    vi.spyOn(performance, 'now').mockImplementation(() => now);

    const ctrl = createTargetDeadline(500, now);
    let closeCalls = 0;
    ctrl.bindCloseOnExpire(() => {
      closeCalls += 1;
    });
    expect(ctrl.getPhase()).toBe('setup');
    ctrl.setPhase('extraction');
    expect(ctrl.getPhase()).toBe('extraction');
    expect(ctrl.isExpired()).toBe(false);
    expect(ctrl.budget.remaining()).toBe(500);

    // Exact boundary: started + navTimeoutMs - now === 0 must immediately expire
    now = 1500;
    expect(() => ctrl.budget.remaining()).toThrow(/Timed out after 500ms during extraction/);
    expect(ctrl.isExpired()).toBe(true);
    expect(closeCalls).toBe(1);

    // Re-invoking remaining() or advancing timer must not double-fire bindCloseOnExpire
    expect(() => ctrl.budget.remaining()).toThrow(/Timed out after 500ms during extraction/);
    vi.advanceTimersByTime(1000);
    expect(closeCalls).toBe(1);
    ctrl.dispose();

    // Timer-driven expiry during pending withinBudget task
    now = 2000;
    const ctrl2 = createTargetDeadline(200, now);
    ctrl2.setPhase('analysis');
    const pending = withinBudget(ctrl2.budget, () => new Promise<string>(() => {}));
    vi.advanceTimersByTime(200);
    await expect(pending).rejects.toThrow(/Timed out after 200ms during analysis/);
    expect(ctrl2.isExpired()).toBe(true);
    ctrl2.dispose();

    // Without budget, withinBudget runs directly; timed accumulates elapsed ms
    const direct = await withinBudget(undefined, async () => 'ok');
    expect(direct).toBe('ok');
    const timings = newTimings();
    now = 3000;
    const res = await timed(timings, 'coreMs', () => {
      now = 3015;
      return 42;
    });
    expect(res).toBe(42);
    expect(timings.coreMs).toBe(15);
    expect(errorText(new Error('boom'))).toBe('boom');
    expect(errorText('plain')).toBe('plain');
  });

  it('normalizes L0 threshold diffs while ignoring lang, empty arrays, blank selectors, and non-finite insets', () => {
    expect(normalizeEffectiveL0Thresholds(undefined, undefined, undefined)).toBeUndefined();
    expect(normalizeEffectiveL0Thresholds({}, {}, {})).toBeUndefined();
    // Only `lang` differs from default -> must remain undefined (kills IGNORE_LANG_KEY guard)
    expect(normalizeEffectiveL0Thresholds({ lang: 'en' })).toBeUndefined();
    // Empty/blank extract overrides and empty safeAreaInsets -> must collapse to undefined
    expect(
      normalizeEffectiveL0Thresholds(
        { safeAreaInsets: {} },
        undefined,
        {
          cardSelectors: [],
          headerSelectors: [],
          rootSelector: '   ',
          overscanPx: 120,
          viewportOnly: true,
        },
      ),
    ).toBeUndefined();
    expect(() =>
      normalizeEffectiveL0Thresholds({ safeAreaInsets: { top: Number.NaN } }),
    ).toThrow(RangeError);

    const custom = normalizeEffectiveL0Thresholds(
      {
        direction: 'rtl',
        contentPane: { left: 16, top: 0, right: 1264, bottom: 800, width: 1248, height: 800, midX: 640, midY: 400 },
        alignTolerancePx: 2.5,
        minTouchTargetPx: 44,
        safeAreaInsets: { top: 47, bottom: 34 },
        enableSpacingRules: false,
        enableDomRules: false,
        popoverRules: { maxAnchorGapPx: 18 },
      },
      { minAsymmetry: 2.2 },
      {
        viewportOnly: false,
        overscanPx: 200,
        maxAtoms: 500,
        maxDomNodesVisited: 5000,
        maxRowsPerTable: 50,
        cardSelectors: ['.card'],
        headerSelectors: ['header.main'],
        rootSelector: '#app',
        excludeOverlays: true,
        includeOverlayOptions: true,
      },
    );
    expect(custom).toBeDefined();
    expect(custom!.direction).toBe('rtl');
    expect(custom!.alignTolerancePx).toBe(2.5);
    expect(custom!.minTouchTargetPx).toBe(44);
    expect(custom!.safeAreaInsets).toEqual({ top: 47, bottom: 34 });
    expect(custom!.enableSpacingRules).toBe(false);
    expect(custom!.enableDomRules).toBe(false);
    expect(custom!.popoverRules).toEqual({ maxAnchorGapPx: 18 });
    expect(custom!.pillOptical).toEqual({
      minAsymmetry: 2.2,
      minAsymmetryWithDescender: 3.2,
    });
    expect(custom!.extract).toEqual({
      viewportOnly: false,
      overscanPx: 200,
      maxAtoms: 500,
      maxDomNodesVisited: 5000,
      maxRowsPerTable: 50,
      cardSelectors: ['.card'],
      headerSelectors: ['header.main'],
      rootSelector: '#app',
      excludeOverlays: true,
      includeOverlayOptions: true,
    });
  });
});

describe('scan/persist & Item 687 Phase D provenance isolation + URL sanitization', () => {
  it('isolates provenance.complete per target group so a failing URL never contaminates healthy sibling URLs', () => {
    const views = [
      makeScanViewWithProvenance({ url: 'https://app.test/#/a', ordinal: 1, planned: 4, complete: true }),
      makeScanViewWithProvenance({
        url: 'https://app.test/#/slow',
        ordinal: 2,
        planned: 4,
        fold: 0,
        complete: true,
      }),
      makeScanViewWithProvenance({
        url: 'https://app.test/#/slow',
        ordinal: 3,
        planned: 4,
        fold: 1,
        error: 'Timed out after 25000ms during extraction',
        complete: false,
      }),
      makeScanViewWithProvenance({ url: 'https://app.test/#/healthy', ordinal: 4, planned: 4, complete: true }),
    ];

    finalizePlanProvenance(views, false);

    expect(views.map((v) => v.provenance!.ordinal)).toEqual([1, 2, 3, 4]);
    expect(views.map((v) => v.provenance!.key.ordinal)).toEqual([1, 2, 3, 4]);
    expect(views.map((v) => v.provenance!.planned)).toEqual([4, 4, 4, 4]);
    // Sibling healthy URLs remain complete: true
    expect(views[0].provenance!.complete).toBe(true);
    expect(views[3].provenance!.complete).toBe(true);
    // Multi-fold group for /#/slow propagates failure to fold 0 in the same target group
    expect(views[1].provenance!.complete).toBe(false);
    expect(views[2].provenance!.complete).toBe(false);
  });

  it('decouples extendedChecks witness truncation from core geometry.truncated while marking planTruncated globally', () => {
    const healthyExtended = makeScanViewWithProvenance({
      url: 'https://app.test/#/ext-witness-capped',
      ordinal: 1,
      planned: 2,
      geometryTruncated: false,
      atomsTruncated: 0,
      complete: true,
    });
    const geomTruncated = makeScanViewWithProvenance({
      url: 'https://app.test/#/geom-truncated',
      ordinal: 2,
      planned: 2,
      geometryTruncated: true,
      complete: true,
    });
    const pair = [healthyExtended, geomTruncated];
    finalizePlanProvenance(pair, false);
    expect(pair[0].provenance!.complete).toBe(true);
    expect(pair[1].provenance!.complete).toBe(false);

    // Explicit planTruncated (e.g. maxObservations hit) marks all slots incomplete
    const allHealthy = [
      makeScanViewWithProvenance({ url: 'https://app.test/#/p1', ordinal: 1, planned: 2 }),
      makeScanViewWithProvenance({ url: 'https://app.test/#/p2', ordinal: 2, planned: 2 }),
    ];
    finalizePlanProvenance(allHealthy, true);
    expect(allHealthy[0].provenance!.complete).toBe(false);
    expect(allHealthy[1].provenance!.complete).toBe(false);
  });

  it('redacts credentials, abbreviated secret params, phones, high-entropy tokens, and non-route hashes while preserving SPA hash routes', () => {
    const cases: ReadonlyArray<{ raw: string; expected: string }> = [
      {
        raw: 'https://alice:s3cr3t@app.test/console?tab=overview&ak=AKIA12345&sk=XYZ999&token=abc&secret=1&key=2&phone=13812345678&q=AbCdEf1234567890&page=2#/dashboard/overview?sort=asc&tk=dropme',
        expected: 'https://app.test/console?tab=overview&page=2#/dashboard/overview?sort=asc',
      },
      {
        raw: 'https://app.test/app?user_id=13987654321&filter=active#access_token=jwt_payload',
        expected: 'https://app.test/app?filter=active',
      },
      {
        raw: 'https://app.test/devtools/browser/550e8400-e29b-41d4-a716-446655440000/page?mode=dark',
        expected: 'https://app.test/devtools/browser/<redacted>/page?mode=dark',
      },
      {
        raw: 'https://app.test/users/dev@corp.example/profile#/cb/token=LEAKED/home',
        expected: 'https://app.test/users/<redacted>/profile#/cb/<redacted>/home',
      },
    ];
    for (const row of cases) {
      expect(sanitizeRouteUrlForProvenance(row.raw)).toBe(row.expected);
    }

    const failed = buildFailedScanView({
      url: 'https://u:p@app.test/x?token=SECRET_VAL#/dashboard/overview',
      viewport: TEST_VIEWPORT,
      phase: 'navigation',
      timings: newTimings(),
      err: new Error('Request to https://u:p@app.test/x?token=SECRET_VAL failed'),
      failure: 'HTTP 500 at http://127.0.0.1:9222/devtools/browser/deadbeef-1234',
    });
    expect(failed.url).toBe('https://app.test/x#/dashboard/overview');
    expect(failed.error).not.toContain('SECRET_VAL');
    expect(failed.error).not.toContain('u:p@');
    expect(failed.error).not.toContain('deadbeef-1234');
    expect(failed.error).toContain('HTTP 500');
  });

  it('persists JSON and HTML reports and blocks overwriting protected input paths via createProtectedOutputTracker', async () => {
    const outDir = await makeTempDir('caliper-persist-');
    const view = makeScanViewWithProvenance({ url: 'https://app.test/#/ok', ordinal: 1, planned: 1 });
    const cleanTracker = await createProtectedOutputTracker(outDir, undefined);
    const written = await persistWebScanReports([view], outDir, 'en', cleanTracker);
    expect(written.reportJsonPath).toBe(join(outDir, 'report.json'));
    expect(written.reportHtmlPath).toBe(join(outDir, 'report.html'));
    expect(written.reportWriteErrors).toBeUndefined();
    const parsed = JSON.parse(await readFile(written.reportJsonPath!, 'utf8'));
    expect(parsed).toHaveLength(1);
    expect(parsed[0].provenance.reportSchemaVersion).toBe(2);
    expect(parsed[0].provenance.detectorVersion).toBe(UI_CALIPER_VERSION);

    // Empty views or undefined outDir writes nothing
    expect(await persistWebScanReports([], outDir, 'en', cleanTracker)).toEqual({});
    expect(await persistWebScanReports([view], undefined, 'en', cleanTracker)).toEqual({});

    // Protected input colliding with report.json must be rejected without clobbering
    const guardedDir = await makeTempDir('caliper-guarded-');
    const protectedJson = join(guardedDir, 'report.json');
    await writeFile(protectedJson, '{"sentinel":"keep"}', 'utf8');
    const guardedTracker = await createProtectedOutputTracker(guardedDir, [protectedJson]);
    const guardedRes = await persistWebScanReports([view], guardedDir, 'en', guardedTracker);
    expect(guardedRes.reportWriteErrors).toBeDefined();
    expect(guardedRes.reportWriteErrors!.length).toBeGreaterThan(0);
    expect(await readFile(protectedJson, 'utf8')).toBe('{"sentinel":"keep"}');
  });
});

describe('scan/runner & scan/cdp-runner: early guardrails and read-only CDP provenance contract', () => {
  it('rejects invalid runWebScan inputs and symlink outDir before launching any browser', async () => {
    await expect(runWebScan({ urls: [] })).rejects.toThrow(RangeError);
    await expect(
      runWebScan({
        urls: ['https://example.test'],
        viewports: [{ id: 'bad', label: 'Bad', width: 50, height: 800 }],
      }),
    ).rejects.toThrow(RangeError);
    await expect(
      runWebScan({
        urls: ['https://example.test'],
        maxLayersPerPage: 25,
      }),
    ).rejects.toThrow(RangeError);
    await expect(
      runWebScan({
        urls: ['https://example.test'],
        cdpUrl: 'http://127.0.0.1:9222',
        folds: 2,
      }),
    ).rejects.toThrow(RangeError);
    await expect(
      runWebScan({
        urls: ['https://example.test'],
        responsiveSweep: true,
        exploreLayers: true,
      }),
    ).rejects.toThrow(RangeError);

    const base = await makeTempDir('caliper-symlink-');
    const realTarget = join(base, 'real-out');
    const linkOut = join(base, 'link-out');
    await symlink(realTarget, linkOut);
    await expect(
      runWebScan({ urls: ['https://example.test'], outDir: linkOut }),
    ).rejects.toThrow(/symlink|symbolic/i);
  });

  it('rejects non-loopback or unreachable CDP endpoints cleanly in runReadOnlyCdpPlan with secret redaction', async () => {
    expect(() =>
      planCoverage({
        urls: ['https://example.test'],
        cdpUrl: 'http://192.168.1.5:9222',
      }),
    ).toThrow(RangeError);

    const plan = planCoverage({
      urls: ['https://example.test/app'],
      cdpUrl: 'http://127.0.0.1:1',
    });
    await expect(
      runReadOnlyCdpPlan(
        { urls: ['https://example.test/app'], cdpUrl: 'http://127.0.0.1:1' },
        plan,
        1000,
        undefined,
        [],
      ),
    ).rejects.toThrow(/Failed to attach read-only CDP lease/);
  });

  it('enforces readOnlyCdp mode in measureView: schema v2, UI_CALIPER_VERSION, no watermark mutation, and zero overview/crop screenshots', async () => {
    const fake = createFakePage({
      url: 'https://user:pass@app.test/panel?token=SECRET123#/orders/list',
      title: 'Orders Panel',
      evaluate: async () => ({ x: 0, y: 0 }),
    });
    const extracted = makeDomExtractResult({
      atoms: [makeVisualAtom('btn-save', { selector: '#btn-save', label: 'Save' })],
    });
    const outDir = await makeTempDir('caliper-cdp-measure-');
    const view = await measureView(
      fake.page,
      TEST_VIEWPORT,
      extracted,
      {
        checkPillOptical: false,
        isolateWatermarks: true,
        captureScreenshots: 'always',
        screenshotPath: join(outDir, 'overview.png'),
        cropsDir: join(outDir, 'crops'),
      },
      newTimings(),
      2,
      undefined,
      undefined,
      undefined,
      {
        coverageMode: 'standard',
        readOnlyCdp: true,
        ordinal: 1,
        planned: 1,
        planKey: 'web:cdp:1280x800',
        requestedUrl: 'https://user:pass@app.test/panel?token=SECRET123#/orders/list',
        forceProvenance: true,
      },
    );

    expect(fake.calls.screenshots).toHaveLength(0);
    expect(view.screenshotPath).toBeUndefined();
    expect(view.crops).toBeUndefined();
    expect(view.url).toBe('https://app.test/panel#/orders/list');
    expect(view.provenance).toBeDefined();
    expect(view.provenance!.reportSchemaVersion).toBe(2);
    expect(view.provenance!.detectorVersion).toBe(UI_CALIPER_VERSION);
    expect(view.provenance!.key.requested).toBe('https://app.test/panel#/orders/list');
    expect(view.provenance!.key.effective).toBe('https://app.test/panel#/orders/list');
    expect(view.provenance!.complete).toBe(true);
  });
});
