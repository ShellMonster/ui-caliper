import type { CDPSession, Page } from 'playwright';
import { describe, expect, it } from 'vitest';
import { decodePng } from '../../../src/core/png-codec.js';
import { runFocusProbe } from '../../../src/adapters/web/dynamic/focus.js';
import { runOverlayScrollLockShiftProbe } from '../../../src/adapters/web/dynamic/lock-shift.js';
import { runResponsiveSweep } from '../../../src/adapters/web/dynamic/sweep.js';
import {
  buildThemeStateSnapshotFromFrame,
  refineThemeSwitchWithColdDark,
  runThemeSwitchProbe,
  sampleCanvasLuminance,
} from '../../../src/adapters/web/dynamic/theme-switch.js';
import {
  createFakePage,
  makeBox,
  makeDomExtractResult,
  makeSolidPng,
  makeVisualAtom,
} from './_helpers.js';

function makeLandmarkPayload(scrollbarWidthPx: number, headerLeft: number, overflowY = 'auto') {
  return {
    landmarks: {
      innerWidth: 1280,
      innerHeight: 800,
      clientWidth: 1280 - scrollbarWidthPx,
      scrollbarWidthPx,
      scrollX: 0,
      scrollY: 0,
      direction: 'ltr' as const,
      rootScrollbarGutter: 'auto',
      rootOverflowY: overflowY,
      bodyOverflowY: overflowY,
      landmarks: [
        {
          selector: 'header',
          role: 'banner',
          tag: 'header',
          position: 'fixed',
          rect: makeBox(headerLeft, 0, 1200, 64),
        },
        {
          selector: 'main',
          role: 'main',
          tag: 'main',
          position: 'static',
          rect: makeBox(headerLeft, 64, 1200, 736),
        },
      ],
      truncated: false,
    },
  };
}

describe('dynamic/lock-shift: before -> open -> restored landmark shift & guaranteed closeOverlay cleanup', () => {
  it('detects overlay-scroll-lock-shift when modal hides scrollbar and shifts fixed header, then restores cleanly', async () => {
    let phase: 'before' | 'open' | 'restored' = 'before';
    let closeCount = 0;
    const fake = createFakePage({
      url: 'https://app.test/workspace',
      evaluate: async (_fn, arg) => {
        const rec = arg as { includeLandmarks?: boolean } | undefined;
        if (rec?.includeLandmarks) {
          if (phase === 'open') return JSON.stringify(makeLandmarkPayload(0, 15, 'hidden'));
          return JSON.stringify(makeLandmarkPayload(15, 0, 'auto'));
        }
        return undefined;
      },
    });

    const res = await runOverlayScrollLockShiftProbe(fake.page, {
      settleFrames: 2,
      lang: 'en',
      openOverlay: async () => {
        phase = 'open';
      },
      closeOverlay: async () => {
        closeCount += 1;
        phase = 'restored';
      },
    });
    expect(closeCount).toBe(1);
    expect(res.before.scrollbarWidthPx).toBe(15);
    expect(res.open.scrollbarWidthPx).toBe(0);
    expect(res.restored.scrollbarWidthPx).toBe(15);
    expect(res.comparison.kind).toBe('overlay-scroll-lock-shift');
    expect(res.comparison.detected).toBe(true);
    expect(res.comparison.scrollbarDeltaPx).toBe(15);
    expect(res.comparison.affectsScore).toBe(false);
  });

  it('always invokes closeOverlay in finally when open measurement fails and rejects missing landmark payloads', async () => {
    let closed = false;
    let callIdx = 0;
    const fakeFail = createFakePage({
      url: 'https://app.test/fail',
      evaluate: async (_fn, arg) => {
        const rec = arg as { includeLandmarks?: boolean } | undefined;
        if (rec?.includeLandmarks) {
          callIdx += 1;
          if (callIdx === 1) return JSON.stringify(makeLandmarkPayload(15, 0));
          return JSON.stringify({});
        }
        return undefined;
      },
    });

    await expect(
      runOverlayScrollLockShiftProbe(fakeFail.page, {
        openOverlay: async () => {},
        closeOverlay: async () => {
          closed = true;
        },
      }),
    ).rejects.toThrow(/no landmark snapshot/);
    expect(closed).toBe(true);
  });
});

describe('dynamic/theme-switch: canvas luminance, snapshot builder, A->B->A\' media restoration, and cold-dark refinement', () => {
  it('computes accurate canvas luminance and builds bounded ThemeStateSnapshot from decoded frames', () => {
    const lightImg = decodePng(makeSolidPng(200, 120, [250, 250, 250, 255]));
    const darkImg = decodePng(
      makeSolidPng(200, 120, [15, 23, 42, 255], {
        x: 20,
        y: 20,
        w: 120,
        h: 36,
        rgba: [248, 250, 252, 255],
      }),
    );
    expect(sampleCanvasLuminance(lightImg)).toBeGreaterThan(0.9);
    expect(sampleCanvasLuminance(darkImg)).toBeLessThan(0.1);
    expect(sampleCanvasLuminance({ width: 0, height: 0, data: new Uint8ClampedArray(0) })).toBe(0);

    const atoms = [
      makeVisualAtom('btn-primary', { rect: makeBox(20, 20, 120, 36), label: 'Save' }),
      makeVisualAtom('btn-disabled', { rect: makeBox(20, 70, 120, 36), isDisabled: true }),
    ];
    const snap = buildThemeStateSnapshotFromFrame({
      scheme: 'dark',
      unit: 'px',
      atoms,
      decodedScreenshot: darkImg,
      scaleFactor: 1,
      lang: 'en',
    });
    expect(snap.scheme).toBe('dark');
    expect(snap.canvasLuminance).toBeLessThan(0.1);
    expect(snap.targets).toHaveLength(1);
    expect(snap.targets[0].atomId).toBe('btn-primary');
  });

  it('runs A(light)->B(dark)->A\'(light) media emulation sequence, verifies restoration, and refines with cold dark snapshot', async () => {
    let activeScheme: string | null = 'light';
    const mediaHistory: Array<string | null | undefined> = [];
    const lightPng = makeSolidPng(320, 240, [248, 250, 252, 255]);
    const darkPng = makeSolidPng(320, 240, [15, 23, 42, 255]);

    const fake = createFakePage({
      url: 'https://app.test/theme',
      screenshot: () => (activeScheme === 'dark' ? darkPng : lightPng),
      evaluate: async (_fn, arg) => {
        if (arg === 'light' || arg === 'dark' || arg === null) {
          return activeScheme === arg;
        }
        if (arg && typeof arg === 'object' && 'returnJsonString' in (arg as Record<string, unknown>)) {
          return JSON.stringify(
            makeDomExtractResult({
              viewport: { width: 320, height: 240 },
              atoms: [makeVisualAtom('btn-t', { rect: makeBox(24, 24, 120, 36), label: 'Go' })],
            }),
          );
        }
        return undefined;
      },
    });
    const pageWithMedia = Object.assign(fake.page, {
      emulateMedia: async (opts: { colorScheme?: 'light' | 'dark' | 'no-preference' | null }) => {
        activeScheme = opts.colorScheme ?? null;
        mediaHistory.push(opts.colorScheme);
      },
    }) as Page;

    const run = await runThemeSwitchProbe(pageWithMedia, {
      scaleFactor: 1,
      settleMs: 0,
      initialScheme: 'light',
      lang: 'en',
    });
    expect(mediaHistory).toEqual(['light', 'dark', 'light', 'light']);
    expect(run.comparison.state).not.toBe('skipped');
    expect(run.comparison.canvasLuminanceLight).toBeGreaterThan(0.9);
    expect(run.comparison.canvasLuminanceLiveDark).toBeLessThan(0.1);
    expect(run.coldLightSnapshot).toBeDefined();
    expect(run.liveDarkSnapshot).toBeDefined();

    const refined = refineThemeSwitchWithColdDark(run, run.liveDarkSnapshot!, 'en');
    expect(refined).toBeDefined();
    expect(refined!.affectsScore).toBe(false);

    // Failed media verification marks state: 'skipped' with skipReason: 'restoration-failed'
    const badVerify = createFakePage({
      url: 'https://app.test/theme-bad',
      screenshot: () => lightPng,
      evaluate: async (_fn, arg) => {
        if (arg === 'light') return false;
        if (arg && typeof arg === 'object' && 'returnJsonString' in (arg as Record<string, unknown>)) {
          return JSON.stringify(makeDomExtractResult({ viewport: { width: 320, height: 240 }, atoms: [] }));
        }
        return undefined;
      },
    });
    const badPage = Object.assign(badVerify.page, {
      emulateMedia: async () => {},
    }) as Page;
    const failedRun = await runThemeSwitchProbe(badPage, { settleMs: 0, initialScheme: 'light' });
    expect(failedRun.comparison.state).toBe('skipped');
    expect(failedRun.comparison.skipReason).toBe('restoration-failed');
  });
});

describe('dynamic/sweep: single-page descending width ladder, sliding window <=3, and viewport restoration', () => {
  it('discovers @media critical widths, bounds sliding window to <=3, and restores original viewport in finally', async () => {
    let currentVp = { width: 1280, height: 800 };
    const resizedWidths: number[] = [];
    const fake = createFakePage({
      url: 'https://app.test/responsive',
      evaluate: async (_fn, arg) => {
        const rec = arg as Record<string, unknown> | undefined;
        if (rec?.includeMediaQueries) {
          return JSON.stringify({
            mediaQueries: {
              criticalWidths: [768],
              sheetsScanned: 2,
              skippedCrossOriginSheets: 1,
              rulesScanned: 18,
              truncated: false,
            },
          });
        }
        if (rec?.returnJsonString) {
          const w = currentVp.width;
          return JSON.stringify(
            makeDomExtractResult({
              viewport: { width: w, height: currentVp.height },
              atoms: [
                makeVisualAtom('card-1', {
                  kind: 'card',
                  subKind: 'card',
                  rect: makeBox(24, 24, Math.max(120, w - 48), 120),
                  domNodeId: 'node-card-1',
                }),
                makeVisualAtom('cta-1', {
                  rect: makeBox(32, 168, 120, 36),
                  domNodeId: 'node-cta-1',
                }),
              ],
              pageMeta: {
                horizontalOverflowPx: w <= 400 ? 32 : 0,
              },
            }),
          );
        }
        if (rec && 'targets' in rec) {
          const targets = rec.targets as unknown[];
          return {
            entries: targets.map(() => ({
              overflowPx: 0,
              textOverflowEllipsis: false,
              clippedText: false,
            })),
            truncated: false,
          };
        }
        return undefined;
      },
    });
    const sweepPage = Object.assign(fake.page, {
      viewportSize: () => ({ ...currentVp }),
      setViewportSize: async (next: { width: number; height: number }) => {
        currentVp = { ...next };
        resizedWidths.push(next.width);
      },
    }) as Page;

    const res = await runResponsiveSweep(sweepPage, {
      baseWidths: [1280, 1024, 768, 480, 360],
      maxWidths: 6,
      settleMs: 0,
      lang: 'en',
    });

    expect(res.mediaWidthsDiscovered).toEqual([768]);
    expect(res.skippedCrossOriginSheets).toBe(1);
    expect(res.trailingWindowSize).toBeLessThanOrEqual(3);
    expect(res.summaries.length).toBeLessThanOrEqual(3);
    expect(res.widthMetrics.length).toBeGreaterThanOrEqual(5);
    // Restored back to original 1280x800 at the end
    expect(currentVp).toEqual({ width: 1280, height: 800 });
    expect(resizedWidths[resizedWidths.length - 1]).toBe(1280);
  });
});

describe('dynamic/focus: CDP :focus/:focus-visible A/B/A\' probe, pixel budget cap, and forced pseudo cleanup', () => {
  it('returns skippedReason="no-focus-candidates" when no visible targets exist and runs A/B/A\' with guaranteed CDP cleanup', async () => {
    const emptyFake = createFakePage({
      evaluate: async () => ({ dpr: 1, scrollX: 0, scrollY: 0 }),
    });
    const emptyRes = await runFocusProbe(emptyFake.page, {
      targets: [{ selector: '#offscreen', targetRect: makeBox(2000, 2000, 80, 32) }],
      viewport: { width: 1280, height: 800 },
    });
    expect(emptyRes.skippedReason).toBe('no-focus-candidates');
    expect(emptyRes.probedCount).toBe(0);

    // Real A/B/A' cycle with Fake CDPSession: verifies CSS.forcePseudoState cleared on every node
    const cdpCalls: Array<{ method: string; params?: Record<string, unknown> }> = [];
    let isFocused = false;
    const basePng = makeSolidPng(120, 60, [255, 255, 255, 255], {
      x: 10,
      y: 12,
      w: 100,
      h: 36,
      rgba: [226, 232, 240, 255],
    });
    const focusedPng = makeSolidPng(120, 60, [255, 255, 255, 255], {
      x: 6,
      y: 8,
      w: 108,
      h: 44,
      rgba: [37, 99, 235, 255],
    });
    const fakeCdp = {
      send: async (method: string, params?: Record<string, unknown>) => {
        cdpCalls.push({ method, params });
        if (method === 'DOM.getDocument') return { root: { nodeId: 1 } };
        if (method === 'DOM.querySelectorAll') {
          return { nodeIds: params?.selector === '#missing' ? [] : [42] };
        }
        if (method === 'CSS.forcePseudoState') {
          const states = (params?.forcedPseudoClasses as string[] | undefined) ?? [];
          isFocused = states.length > 0;
          return {};
        }
        return {};
      },
      detach: async () => {},
    };

    const fake = createFakePage({
      screenshot: () => (isFocused ? focusedPng : basePng),
      evaluate: async (_fn, arg) => {
        if (arg === undefined) return { dpr: 1, scrollX: 0, scrollY: 0 };
        if (typeof arg === 'string') {
          return {
            outlineStyle: isFocused ? 'solid' : 'none',
            outlineWidth: isFocused ? 3 : 0,
            outlineOffset: isFocused ? 2 : 0,
            outlineColor: isFocused ? 'rgb(37, 99, 235)' : 'transparent',
            boxShadow: 'none',
          };
        }
        return undefined;
      },
    });
    const pageWithCdp = Object.assign(fake.page, {
      context: () => ({
        cookies: async () => [],
        newCDPSession: async () => fakeCdp as unknown as CDPSession,
      }),
    }) as Page;

    const probed = await runFocusProbe(pageWithCdp, {
      targets: [
        { selector: '#btn-1', targetRect: makeBox(20, 20, 100, 36), landmark: 'main' },
        { selector: '#missing', targetRect: makeBox(160, 20, 100, 36), landmark: 'main' },
      ],
      viewport: { width: 1280, height: 800 },
      scaleFactor: 1,
      lang: 'en',
    });

    expect(probed.probedCount).toBe(2);
    expect(probed.evaluations).toHaveLength(2);
    expect(probed.evaluations[0].state).toBe('verified-clean');
    expect(probed.evaluations[1].state).toBe('unverified');
    expect(probed.evaluations[1].reason).toBe('selector-not-found');
    // Forced pseudo state was both applied and cleared back to []
    const forceCalls = cdpCalls.filter((c) => c.method === 'CSS.forcePseudoState');
    expect(forceCalls.length).toBeGreaterThanOrEqual(2);
    expect(forceCalls[forceCalls.length - 1].params?.forcedPseudoClasses).toEqual([]);
  });
});
