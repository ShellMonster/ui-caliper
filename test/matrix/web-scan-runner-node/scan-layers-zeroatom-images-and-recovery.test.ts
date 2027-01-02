import type { JSHandle } from 'playwright';
import { describe, expect, it } from 'vitest';
import { decodePng } from '../../../src/core/png-codec.js';
import type { LayerAttempt, ScanView } from '../../../src/core/types/scan.js';
import {
  evaluateZeroAtomFallback,
  probeZeroAtomSurfaceHints,
} from '../../../src/adapters/web/scan/zero-atom.js';
import {
  layerStateMismatch,
  restoreLayerAndVerify,
  type LayerState,
} from '../../../src/adapters/web/scan/recovery.js';
import { explorePageLayers } from '../../../src/adapters/web/scan/layers.js';
import { createTargetDeadline, newTimings } from '../../../src/adapters/web/scan/budget.js';
import { createEmptyAnalysis } from '../../../src/adapters/web/scan/measure.js';
import {
  createFakePage,
  makeBox,
  makeSolidPng,
  TEST_VIEWPORT,
  withSyntheticGlobals,
} from './_helpers.js';

function buildSyntheticDocument(opts: {
  readonly canvases?: ReadonlyArray<{
    readonly engine?: string;
    readonly className?: string;
    readonly webgl?: boolean;
    readonly webgl2?: boolean;
  }>;
  readonly videos?: number;
  readonly scripts?: number;
  readonly hasPassword?: boolean;
  readonly hasBotMarker?: boolean;
  readonly iframes?: ReadonlyArray<{
    readonly width: number;
    readonly height: number;
    readonly crossOrigin?: boolean;
    readonly throwOnAccess?: boolean;
  }>;
  readonly bodyText?: string;
}) {
  const canvasList = (opts.canvases ?? []).map((c) => ({
    className: c.className ?? '',
    getAttribute: (k: string) => (k === 'data-engine' ? (c.engine ?? null) : null),
    getContext: (ctx: string) => {
      if (ctx === 'webgl2' && c.webgl2) return {};
      if (ctx === 'webgl' && c.webgl) return {};
      return null;
    },
  }));
  const iframeList = (opts.iframes ?? []).map((f) => ({
    getBoundingClientRect: () => ({ width: f.width, height: f.height }),
    get contentDocument() {
      if (f.throwOnAccess) throw new Error('SecurityError');
      return f.crossOrigin ? null : {};
    },
  }));
  const videos = Array.from({ length: opts.videos ?? 0 }, () => ({}));
  const scripts = Array.from({ length: opts.scripts ?? 0 }, () => ({}));
  return {
    scripts,
    body: { innerText: opts.bodyText ?? '', textContent: opts.bodyText ?? '' },
    querySelectorAll: (sel: string) => {
      if (sel === 'canvas') return canvasList;
      if (sel === 'video') return videos;
      if (sel === 'iframe') return iframeList;
      return [];
    },
    querySelector: (sel: string) => {
      if (sel === 'input[type="password"]') return opts.hasPassword ? {} : null;
      if (sel.includes('recaptcha')) return opts.hasBotMarker ? {} : null;
      return null;
    },
  };
}

describe('scan/zero-atom: surface hint boundaries (canvas/iframe 8-item caps & 0.5/0.4 ratios) and pixel fallback', () => {
  it('enforces exact 8-item canvas/iframe scan caps and 50%/40% viewport cross-origin iframe thresholds', async () => {
    const runProbe = async (
      docSpec: Parameters<typeof buildSyntheticDocument>[0],
      vw = 1000,
      vh = 800,
    ) => {
      const fake = createFakePage({
        evaluate: async (fn) => (typeof fn === 'function' ? fn() : undefined),
      });
      return withSyntheticGlobals(
        {
          window: { innerWidth: vw, innerHeight: vh },
          document: buildSyntheticDocument(docSpec),
        },
        () => probeZeroAtomSurfaceHints(fake.page),
      );
    };

    // Empty page: all booleans strictly false
    const empty = await runProbe({});
    expect(empty).toEqual({
      hasCanvas: false,
      hasWebgl: false,
      hasVideo: false,
      hasScripts: false,
      hasAuthForm: false,
      hasBotChallengeMarkers: false,
      hasCrossOriginMainIframe: false,
      visibleTextSample: '',
    });

    // Single non-webgl canvas + single video + single script + same-origin iframe
    const single = await runProbe({
      canvases: [{ className: 'chart-2d' }],
      videos: 1,
      scripts: 1,
      iframes: [{ width: 900, height: 700, crossOrigin: false }],
      bodyText: '  Canvas loading  ',
    });
    expect(single.hasCanvas).toBe(true);
    expect(single.hasWebgl).toBe(false);
    expect(single.hasVideo).toBe(true);
    expect(single.hasScripts).toBe(true);
    expect(single.hasCrossOriginMainIframe).toBe(false);
    expect(single.visibleTextSample).toBe('Canvas loading');

    // Canvas cap boundary: 8th canvas (index 7) IS scanned, 9th canvas (index 8) is NOT scanned
    const webglAt8th = await runProbe({
      canvases: [
        ...Array.from({ length: 7 }, () => ({})),
        { webgl2: true },
      ],
    });
    expect(webglAt8th.hasWebgl).toBe(true);

    const webglAt9th = await runProbe({
      canvases: [
        ...Array.from({ length: 8 }, () => ({})),
        { engine: 'three', className: 'webgl-canvas', webgl: true },
      ],
    });
    expect(webglAt9th.hasWebgl).toBe(false);

    // Iframe cap boundary: 8th iframe (index 7) IS scanned, 9th (index 8) is NOT scanned
    const iframeAt8th = await runProbe({
      iframes: [
        ...Array.from({ length: 7 }, () => ({ width: 100, height: 100, crossOrigin: true })),
        { width: 500, height: 320, crossOrigin: true }, // exact 0.5*1000 x 0.4*800
      ],
    });
    expect(iframeAt8th.hasCrossOriginMainIframe).toBe(true);

    const iframeAt9th = await runProbe({
      iframes: [
        ...Array.from({ length: 8 }, () => ({ width: 100, height: 100, crossOrigin: true })),
        { width: 900, height: 700, throwOnAccess: true },
      ],
    });
    expect(iframeAt9th.hasCrossOriginMainIframe).toBe(false);

    // Exact width/height ratio knife-edges: 499x320 and 500x319 must be false; 500x320 true
    const belowWidth = await runProbe({
      iframes: [{ width: 499, height: 320, crossOrigin: true }],
    });
    expect(belowWidth.hasCrossOriginMainIframe).toBe(false);
    const belowHeight = await runProbe({
      iframes: [{ width: 500, height: 319, crossOrigin: true }],
    });
    expect(belowHeight.hasCrossOriginMainIframe).toBe(false);

    // Evaluate rejection falls back safely to all-false defaults
    const throwingPage = createFakePage({
      evaluate: async () => {
        throw new Error('Execution context destroyed');
      },
    });
    const fallbackHints = await probeZeroAtomSurfaceHints(throwingPage.page);
    expect(fallbackHints.hasCanvas).toBe(false);
    expect(fallbackHints.visibleTextSample).toBe('');
  });

  it('runs analyzePixelFallback on 0-DOM WebGL canvas screenshot and marks not-run when screenshot is absent', async () => {
    const webglPage = createFakePage({
      evaluate: async () => ({
        hasCanvas: true,
        hasWebgl: true,
        hasVideo: false,
        hasScripts: true,
        hasAuthForm: false,
        hasBotChallengeMarkers: false,
        hasCrossOriginMainIframe: false,
        visibleTextSample: '',
      }),
    });
    const png = makeSolidPng(200, 120, [15, 23, 42, 255], {
      x: 30,
      y: 20,
      w: 120,
      h: 70,
      rgba: [56, 189, 248, 255],
    });
    const decoded = decodePng(png);

    const measured = await evaluateZeroAtomFallback({
      page: webglPage.page,
      decodedScreenshot: decoded,
      scaleFactor: 1,
      atomCount: 0,
      domNodesVisited: 24,
      httpStatus: 200,
      title: '3D Viewer',
      safeEffectiveUrl: 'https://app.test/viewer',
    });
    expect(measured.pixelFallback.state).toBe('measured');
    expect(measured.pixelFallback.state === 'measured' ? measured.pixelFallback.data.dominantSurface : '').toBe(
      'webgl',
    );
    expect(
      measured.pixelFallback.state === 'measured' ? measured.pixelFallback.data.nonUniformInkRatio : 0,
    ).toBeGreaterThan(0.1);
    expect(measured.unscorableReason).toBe('webgl-scene');

    // Without decodedScreenshot, pixelFallback is strictly not-run with reason preserved
    const authPage = createFakePage({
      evaluate: async () => ({
        hasCanvas: false,
        hasWebgl: false,
        hasVideo: false,
        hasScripts: true,
        hasAuthForm: true,
        hasBotChallengeMarkers: false,
        hasCrossOriginMainIframe: false,
        visibleTextSample: 'Sign in to continue',
      }),
    });
    const noShot = await evaluateZeroAtomFallback({
      page: authPage.page,
      opticalSkipReason: 'pixel-limit-exceeded',
      scaleFactor: 2,
      atomCount: 0,
      domNodesVisited: 15,
      httpStatus: 200,
      title: 'Sign in',
      safeEffectiveUrl: 'https://app.test/login',
    });
    expect(noShot.pixelFallback).toEqual({
      state: 'not-run',
      reason: 'pixel-limit-exceeded',
    });
    expect(noShot.unscorableReason).toBe('auth-wall');
  });
});

describe('scan/recovery & scan/layers: LIFO overlay restoration without blind coordinate clicks', () => {
  const baseState: LayerState = {
    url: 'https://app.test/workspace',
    selection: 'tab-1',
    controls: 'btn-menu:false',
    surfaces: '',
    canRestore: true,
    triggerFocused: true,
    ambiguous: false,
  };

  it('detects all four layerStateMismatch dimensions', () => {
    expect(layerStateMismatch(baseState, { ...baseState })).toBeUndefined();
    expect(layerStateMismatch(baseState, { ...baseState, url: 'https://app.test/other' })).toBe(
      'page URL changed',
    );
    expect(layerStateMismatch(baseState, { ...baseState, selection: 'tab-2' })).toBe(
      'selected tabs changed',
    );
    expect(layerStateMismatch(baseState, { ...baseState, controls: 'btn-menu:true' })).toBe(
      'controls or expanded state changed',
    );
    expect(layerStateMismatch(baseState, { ...baseState, surfaces: '#menu' })).toBe(
      'visible surfaces changed',
    );
  });

  it('escalates Escape -> trigger re-click -> baseline reload and NEVER clicks blind coordinates', async () => {
    const deadline = createTargetDeadline(5000, performance.now());
    const dummyProbe = {
      getProperty: async () => ({ asElement: () => null, dispose: async () => {} }),
      dispose: async () => {},
    } as unknown as JSHandle<Record<string, unknown>>;

    try {
      // Case 1: Escape fails to close surface, re-clicking trigger closes it -> restored without reload
      let surfaceVisible = true;
      let stateNow: LayerState = { ...baseState, surfaces: '#pop-1' };
      const fake1 = createFakePage({
        url: baseState.url,
        evaluate: async (_fn, arg) => {
          const rec = arg as { op?: string } | undefined;
          if (rec?.op === 'is-surface-visible') return surfaceVisible;
          if (rec?.op === 'cleanup') return undefined;
          return undefined;
        },
        onLocatorClick: () => {
          surfaceVisible = false;
          stateNow = { ...baseState };
        },
      });
      let reloadCount1 = 0;
      let verified1 = false;
      const reloaded1 = await restoreLayerAndVerify({
        page: fake1.page,
        task: {
          label: 'Filter menu',
          clickSelector: '#open-filter',
          displaySelector: '#open-filter',
          expectedKind: 'menu',
        },
        surfaceSelector: '#pop-1',
        depth: 0,
        before: baseState,
        probe: dummyProbe,
        budget: deadline.budget,
        readState: async () => stateNow,
        reloadAndVerify: async () => {
          reloadCount1 += 1;
        },
        setBaselineVerified: (v) => {
          verified1 = v;
        },
      });
      expect(reloaded1).toBe(false);
      expect(verified1).toBe(true);
      expect(reloadCount1).toBe(0);
      expect(fake1.calls.keyboardPresses).toEqual(['Escape']);
      expect(fake1.calls.locatorClicks).toEqual(['#open-filter']);
      expect(fake1.calls.mouseClicks).toBe(0);

      // Case 2: Both Escape and trigger click fail -> escalates to reloadAndVerify()
      const fake2 = createFakePage({
        url: baseState.url,
        evaluate: async (_fn, arg) => {
          const rec = arg as { op?: string } | undefined;
          if (rec?.op === 'is-surface-visible') return true;
          return undefined;
        },
      });
      let reloadCount2 = 0;
      const reloaded2 = await restoreLayerAndVerify({
        page: fake2.page,
        task: {
          label: 'Sticky dialog',
          clickSelector: '#open-dlg',
          displaySelector: '#open-dlg',
          expectedKind: 'dialog',
          closeKey: 'Backspace',
        },
        surfaceSelector: '#dlg-1',
        depth: 0,
        before: baseState,
        probe: dummyProbe,
        budget: deadline.budget,
        readState: async () => ({ ...baseState, surfaces: '#dlg-1' }),
        reloadAndVerify: async () => {
          reloadCount2 += 1;
        },
        setBaselineVerified: () => {},
      });
      expect(reloaded2).toBe(true);
      expect(reloadCount2).toBe(1);
      expect(fake2.calls.keyboardPresses).toEqual(['Backspace']);
      expect(fake2.calls.locatorClicks).toEqual(['#open-dlg']);
      expect(fake2.calls.mouseClicks).toBe(0);

      // Case 3: tab-panel restores via probe.restoreTarget click
      let tabClicks = 0;
      let tabState: LayerState = { ...baseState, selection: 'tab-2' };
      const tabProbe = {
        getProperty: async () => ({
          asElement: () => ({
            click: async () => {
              tabClicks += 1;
              tabState = { ...baseState };
            },
          }),
          dispose: async () => {},
        }),
        dispose: async () => {},
      } as unknown as JSHandle<Record<string, unknown>>;
      const fake3 = createFakePage({ url: baseState.url });
      const reloaded3 = await restoreLayerAndVerify({
        page: fake3.page,
        task: {
          label: 'Settings Tab',
          clickSelector: '#tab-2',
          displaySelector: '#tab-2',
          visitKey: 'tab:2',
          expectedKind: 'tab-panel',
        },
        surfaceSelector: undefined,
        depth: 0,
        before: baseState,
        probe: tabProbe,
        budget: deadline.budget,
        readState: async () => tabState,
        reloadAndVerify: async () => {
          throw new Error('Should not reload when tab restored');
        },
        setBaselineVerified: () => {},
      });
      expect(reloaded3).toBe(false);
      expect(tabClicks).toBe(1);
      expect(fake3.calls.mouseClicks).toBe(0);
    } finally {
      deadline.dispose();
    }
  });

  it('tracks explicit layerInteractions skipped on limit, missing surface failures, and guaranteed cleanup in explorePageLayers', async () => {
    let cleanedUp = false;
    const fake = createFakePage({
      url: baseState.url,
      evaluate: async (_fn, arg) => {
        const rec = arg as { op?: string; clearAll?: boolean } | undefined;
        if (rec?.op === 'read-state') return baseState;
        if (rec?.op === 'mark-preexisting') return { triggerRect: makeBox(20, 20, 80, 32) };
        if (rec?.op === 'locate-surface') return { found: false };
        if (rec?.op === 'discover-safe-triggers') return [];
        if (rec?.op === 'cleanup' && rec.clearAll) {
          cleanedUp = true;
          return undefined;
        }
        return undefined;
      },
    });
    const deadline = createTargetDeadline(5000, performance.now());
    const results: ScanView[] = [];
    const attempts: LayerAttempt[] = [];
    const initialFailures: LayerAttempt[] = [];
    try {
      await explorePageLayers({
        page: fake.page,
        vp: TEST_VIEWPORT,
        main: {
          url: baseState.url,
          httpStatus: 200,
          pageErrorCount: 0,
          consoleErrorCount: 0,
          serviceWorkerBlockedHint: false,
          errorCategories: [],
        },
        base: {
          url: baseState.url,
          title: 'Workspace',
          viewport: TEST_VIEWPORT,
          timings: newTimings(),
          analysis: createEmptyAnalysis(TEST_VIEWPORT),
          scannedAt: '2026-01-01T00:00:00.000Z',
        },
        options: { urls: [baseState.url], checkPillOptical: false },
        exploreLayers: false,
        maxLayersPerPage: 1,
        layerInteractions: [
          { label: 'Missing Drawer', triggerSelector: '#missing-trigger', surfaceSelector: '#drawer' },
        ],
        initialOverlays: [],
        knownLayerSurfaceSelectors: new Set(),
        filePrefix: 'test',
        viewOptions: () => ({ checkPillOptical: false }),
        timings: newTimings(),
        deadline,
        loadBaselinePage: async () => {},
        results,
        attempts,
        initialFailures,
      });
    } finally {
      deadline.dispose();
    }

    expect(cleanedUp).toBe(true);
    expect(attempts).toHaveLength(1);
    expect(attempts[0].status).toBe('failed');
    expect(attempts[0].error).toContain('No visible layer matched #drawer');
    expect(attempts[0].recovery).toBe('restored');
  });
});
