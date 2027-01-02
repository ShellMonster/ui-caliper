import type { Browser, BrowserContext, Page } from 'playwright';
import { describe, expect, it } from 'vitest';
import {
  acquireTargetPage,
  createSessionPool,
  parseTargetOrigin,
  sessionPoolKey,
} from '../../../src/adapters/web/scan/lease.js';
import { createTargetDeadline } from '../../../src/adapters/web/scan/budget.js';
import { restoreLayerPixelShieldBestEffort } from '../../../src/adapters/web/pixel-shields.js';
import {
  evalLayerProbe,
  validateLayerProbeResult,
} from '../../../src/adapters/web/layer-probe/invoke.js';
import {
  createFakePage,
  makeBox,
  TEST_VIEWPORT,
  withSyntheticGlobals,
} from './_helpers.js';

describe('scan/lease: session pool keys, origin parsing, and acquireTargetPage reuse vs isolation', () => {
  it('parses HTTP origins cleanly and isolates sessionPoolKey by mobile, colorScheme, and localStorageOrigin', () => {
    expect(parseTargetOrigin('https://app.test:8443/path?x=1')).toBe('https://app.test:8443');
    expect(parseTargetOrigin('about:blank')).toBeUndefined();
    expect(parseTargetOrigin('data:text/html,<h1>Hi</h1>')).toBeUndefined();
    expect(parseTargetOrigin('not-a-url')).toBeUndefined();

    expect(sessionPoolKey(false, undefined, undefined)).toBe('desktop|default|');
    expect(sessionPoolKey(true, 'dark', 'https://app.test')).toBe('mobile|dark|https://app.test');
    expect(sessionPoolKey(false, 'light', 'https://a.test')).not.toBe(
      sessionPoolKey(false, 'dark', 'https://a.test'),
    );
  });

  it('creates isolated contexts with blocked SW by default, injects origin-scoped localStorageInit, and reuses shared pages', async () => {
    const createdContexts: Array<Record<string, unknown>> = [];
    const initScripts: Array<unknown> = [];
    const viewportResizes: Array<{ width: number; height: number }> = [];
    const fakePageCtrl = createFakePage({ url: 'https://app.test/home' });
    const fakePage = Object.assign(fakePageCtrl.page, {
      setViewportSize: async (vp: { width: number; height: number }) => {
        viewportResizes.push(vp);
      },
      context: () => fakeContext,
    }) as Page;
    const fakeContext = {
      addInitScript: async (_fn: unknown, arg: unknown) => {
        initScripts.push(arg);
      },
      newPage: async () => fakePage,
    } as unknown as BrowserContext;
    const fakeBrowser = {
      newContext: async (opts: Record<string, unknown>) => {
        createdContexts.push(opts);
        return fakeContext;
      },
    } as unknown as Browser;

    const pool = createSessionPool();
    const deadline = createTargetDeadline(5000, performance.now());
    try {
      let seenCtxCount = 0;
      const lease1 = await acquireTargetPage(
        fakeBrowser,
        pool,
        TEST_VIEWPORT,
        true,
        true,
        { token: 'abc' },
        deadline.budget,
        () => {
          seenCtxCount += 1;
        },
        {
          colorScheme: 'dark',
          targetOrigin: 'https://app.test',
          allowServiceWorkers: false,
        },
      );
      expect(lease1.page).toBe(fakePage);
      expect(seenCtxCount).toBe(1);
      expect(createdContexts).toHaveLength(1);
      expect(createdContexts[0].serviceWorkers).toBe('block');
      expect(createdContexts[0].isMobile).toBe(true);
      expect(createdContexts[0].hasTouch).toBe(true);
      expect(createdContexts[0].colorScheme).toBe('dark');
      expect(initScripts).toEqual([{ entries: { token: 'abc' }, origin: 'https://app.test' }]);

      // Second acquisition on same shared key reuses page and resizes viewport instead of creating new context
      const nextVp = { id: 'narrow', label: 'Narrow', width: 393, height: 852 };
      const lease2 = await acquireTargetPage(
        fakeBrowser,
        pool,
        nextVp,
        true,
        true,
        { token: 'abc' },
        deadline.budget,
        () => {
          seenCtxCount += 1;
        },
        {
          colorScheme: 'dark',
          targetOrigin: 'https://app.test',
        },
      );
      expect(lease2.page).toBe(fakePage);
      expect(createdContexts).toHaveLength(1);
      expect(viewportResizes).toEqual([{ width: 393, height: 852 }]);
      expect(seenCtxCount).toBe(2);

      // allowServiceWorkers: true passes serviceWorkers: 'allow' on new context
      await acquireTargetPage(
        fakeBrowser,
        pool,
        TEST_VIEWPORT,
        false,
        false,
        undefined,
        deadline.budget,
        () => {},
        { allowServiceWorkers: true },
      );
      expect(createdContexts).toHaveLength(2);
      expect(createdContexts[1].serviceWorkers).toBe('allow');
    } finally {
      deadline.dispose();
    }
  });
});

describe('pixel-shields: restoreLayerPixelShieldBestEffort primary & fallback style removal', () => {
  it('succeeds via primary restore and falls back to locator.evaluateAll cleanup when primary throws', async () => {
    let evaluateAllCalled = false;
    const primaryOk = createFakePage({ evaluate: async () => undefined });
    const pageOk = Object.assign(primaryOk.page, {
      locator: () => ({
        evaluateAll: async () => {
          evaluateAllCalled = true;
        },
      }),
    }) as Page;
    await restoreLayerPixelShieldBestEffort(pageOk, 'shield-1');
    expect(evaluateAllCalled).toBe(false);

    // When primary page.evaluate throws, fallback removes ONLY matching shield style elements and cleans window map
    const styles = [
      { id: 'shield-target', removed: false },
      { id: 'shield-other', removed: false },
    ];
    const fakeWin = {
      __lrpLayerPixelShields: {
        'shield-target': [],
        'shield-other': [],
      } as Record<string, unknown[]>,
    };
    const fallbackCtrl = createFakePage({
      evaluate: async () => {
        throw new Error('CSP blocked primary restore');
      },
    });
    const pageFallback = Object.assign(fallbackCtrl.page, {
      locator: () => ({
        evaluateAll: async (fn: (els: unknown[], arg: string) => void, arg: string) => {
          evaluateAllCalled = true;
          await withSyntheticGlobals({ window: fakeWin }, () => {
            fn(
              styles.map((s) => ({
                getAttribute: () => s.id,
                remove: () => {
                  s.removed = true;
                },
              })),
              arg,
            );
          });
        },
      }),
    }) as Page;

    await restoreLayerPixelShieldBestEffort(pageFallback, 'shield-target');
    expect(evaluateAllCalled).toBe(true);
    expect(styles[0].removed).toBe(true);
    expect(styles[1].removed).toBe(false);
    expect('shield-target' in fakeWin.__lrpLayerPixelShields).toBe(false);
    expect('shield-other' in fakeWin.__lrpLayerPixelShields).toBe(true);
  });
});

describe('layer-probe/invoke: validateLayerProbeResult strict schema validation across all 7 ops', () => {
  it('validates all 7 layer probe operations and rejects malformed or contradictory payloads', async () => {
    const rect = makeBox(10, 20, 240, 160);

    expect(
      validateLayerProbeResult('discover-initial-overlays', [
        { selector: '#modal-1', surfaceRect: rect, kind: 'dialog', label: 'Settings', zIndex: 1000 },
      ]),
    ).toHaveLength(1);
    expect(() =>
      validateLayerProbeResult('discover-initial-overlays', [
        { selector: '#m', surfaceRect: rect, kind: 'invalid-kind', label: 'Bad' },
      ]),
    ).toThrow(TypeError);

    expect(
      validateLayerProbeResult('discover-safe-triggers', [
        {
          clickSelector: '#trig',
          displaySelector: '#trig',
          visitKey: 'v1',
          label: 'Menu',
          kind: 'menu',
          triggerRect: makeBox(10, 10, 80, 32),
        },
      ]),
    ).toHaveLength(1);
    expect(() => validateLayerProbeResult('discover-safe-triggers', [{ clickSelector: 42 }])).toThrow(
      TypeError,
    );

    expect(validateLayerProbeResult('mark-preexisting', { triggerRect: rect })).toEqual({
      triggerRect: rect,
    });
    expect(() => validateLayerProbeResult('mark-preexisting', { extra: 1 })).toThrow(TypeError);

    expect(
      validateLayerProbeResult('locate-surface', {
        found: true,
        surfaceSelector: '#pop',
        surfaceRect: rect,
        detectedKind: 'popover',
      }).found,
    ).toBe(true);
    expect(validateLayerProbeResult('locate-surface', { found: false }).found).toBe(false);
    // found: true with blank surfaceSelector or missing surfaceRect must reject
    expect(() =>
      validateLayerProbeResult('locate-surface', { found: true, surfaceSelector: '  ', surfaceRect: rect }),
    ).toThrow(TypeError);
    expect(() =>
      validateLayerProbeResult('locate-surface', { found: true, surfaceSelector: '#pop' }),
    ).toThrow(TypeError);

    const validState = {
      url: 'https://app.test/',
      selection: '',
      ambiguous: false,
      controls: '',
      surfaces: '',
      canRestore: true,
      triggerFocused: false,
    };
    expect(validateLayerProbeResult('read-state', validState)).toEqual(validState);
    expect(() => validateLayerProbeResult('read-state', { ...validState, ambiguous: 'no' })).toThrow(
      TypeError,
    );

    expect(validateLayerProbeResult('is-surface-visible', true)).toBe(true);
    expect(() => validateLayerProbeResult('is-surface-visible', 'true')).toThrow(TypeError);

    expect(validateLayerProbeResult('cleanup', undefined)).toBeUndefined();
    expect(() => validateLayerProbeResult('cleanup', null)).toThrow(TypeError);

    // evalLayerProbe routes through page.evaluate and validates return value
    const fake = createFakePage({ evaluate: async () => true });
    await expect(
      evalLayerProbe(fake.page, { op: 'is-surface-visible', surfaceSelector: '#dlg' }),
    ).resolves.toBe(true);
  });
});
