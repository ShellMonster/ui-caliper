import { EventEmitter } from 'node:events';
import type { JSHandle, Page } from 'playwright';
import { encodePng } from '../../../src/core/png-codec.js';
import type { ViewportPreset } from '../../../src/core/types/base.js';
import type { VisualAtom } from '../../../src/core/types/atom.js';
import type { BoxRect } from '../../../src/core/types/bounds.js';
import type { ScanView, ViewProvenance } from '../../../src/core/types/scan.js';
import { UI_CALIPER_VERSION } from '../../../src/core/version.js';
import type { DomExtractResult } from '../../../src/adapters/web/extractor/wire/types.js';
import { createEmptyAnalysis } from '../../../src/adapters/web/scan/measure.js';
import { newTimings } from '../../../src/adapters/web/scan/budget.js';

export const TEST_VIEWPORT: ViewportPreset = {
  id: 'desktop-1280',
  label: 'Desktop 1280x800',
  width: 1280,
  height: 800,
};

export function makeBox(left: number, top: number, width: number, height: number): BoxRect {
  return { left, top, right: left + width, bottom: top + height, width, height, midX: left + width / 2, midY: top + height / 2 };
}

export function makeSolidPng(
  width: number,
  height: number,
  rgba: readonly [number, number, number, number] = [245, 247, 250, 255],
  drawBlock?: { x: number; y: number; w: number; h: number; rgba: readonly [number, number, number, number] },
): Buffer {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    const off = i * 4;
    data[off] = rgba[0]; data[off + 1] = rgba[1]; data[off + 2] = rgba[2]; data[off + 3] = rgba[3];
  }
  if (drawBlock) {
    for (let y = drawBlock.y; y < Math.min(height, drawBlock.y + drawBlock.h); y++) {
      for (let x = drawBlock.x; x < Math.min(width, drawBlock.x + drawBlock.w); x++) {
        const off = (y * width + x) * 4;
        data[off] = drawBlock.rgba[0]; data[off + 1] = drawBlock.rgba[1];
        data[off + 2] = drawBlock.rgba[2]; data[off + 3] = drawBlock.rgba[3];
      }
    }
  }
  return encodePng({ width, height, data });
}

export function makeVisualAtom(id: string, overrides: Partial<VisualAtom> = {}): VisualAtom {
  return {
    id, kind: 'control', subKind: 'button', tag: 'button', selector: `#${id}`, label: id,
    rect: makeBox(32, 32, 120, 36), regionId: 'main', ancestorAtomIds: [], hasDistinctSurface: true,
    ...overrides,
  };
}

export function makeDomExtractResult(overrides: Partial<DomExtractResult> = {}): DomExtractResult {
  const atoms = overrides.atoms ?? [];
  return {
    frameId: 'f0',
    viewport: { width: 1280, height: 800 },
    atoms,
    stats: {
      domNodesVisited: 120, prunedSubtrees: 2, tableRowsSampled: 0, virtualItemsSampled: 0,
      extractTimeMs: 3, budgetReached: false, stopReason: 'complete',
      candidatesSampled: atoms.length, supplementalNodesVisited: 0, signalNodesIndexed: 60,
      textNodesScanned: 10, clipScanned: 2, supplementalBudgetReached: false, probedOpticalAtomIds: [],
    },
    ...overrides,
  };
}

export function makeScanViewWithProvenance(params: {
  readonly url: string;
  readonly ordinal: number;
  readonly planned: number;
  readonly viewport?: ViewportPreset;
  readonly scheme?: 'light' | 'dark' | 'no-preference';
  readonly fold?: number;
  readonly complete?: boolean;
  readonly error?: string;
  readonly geometryTruncated?: boolean;
  readonly atomsTruncated?: number;
  readonly perfTruncation?: ScanView['analysis']['perf']['truncation'];
  readonly layerAttempts?: ScanView['layerAttempts'];
}): ScanView {
  const vp = params.viewport ?? TEST_VIEWPORT;
  const scheme = params.scheme ?? 'light';
  const fold = params.fold ?? 0;
  const baseAnalysis = createEmptyAnalysis(vp);
  const analysis: ScanView['analysis'] = {
    ...baseAnalysis,
    coverage: {
      completeCoverageClaimed: false, extractionConfidence: 'normal',
      atoms: {
        collected: 4, retained: 4, truncated: params.atomsTruncated ?? 0,
        budgetReached: false, stopReason: 'complete',
      },
      bounds: { withVisualRect: 4, withHitRect: 4, withVisibleRect: 4 },
      geometry: { railsExecuted: true, spacingExecuted: true, domRulesExecuted: true, mobileRulesApplicable: false, truncated: params.geometryTruncated ?? false },
      safeArea: { applicable: false, status: 'not-applicable' },
      optical: { executed: true, eligible: 2, skippedOccluded: 0, skippedTruncated: 0, evaluable: 2, evaluated: 2, insufficientEvidence: 0, occludedAtoms: [] },
    },
    perf: { ...baseAnalysis.perf, ...(params.perfTruncation ? { truncation: params.perfTruncation } : {}) },
  };
  const provenance: ViewProvenance = {
    reportSchemaVersion: 2,
    detectorVersion: UI_CALIPER_VERSION,
    configurationKey: '{"extendedChecks":false}',
    urlFingerprint: `fp:${params.url}`,
    sessionFingerprint: 'sess:test',
    planKey: `web:${vp.id}:${vp.width}x${vp.height}:${scheme}:f1`,
    planned: params.planned,
    ordinal: params.ordinal,
    complete: params.complete ?? true,
    key: {
      ordinal: params.ordinal, requested: params.url, effective: params.url, platform: 'web',
      profile: vp.id, width: vp.width, height: vp.height, scheme, motion: 'no-preference',
      step: 0, fold, scrollX: 0, scrollY: fold * 600, layerPath: ['base'],
    },
    effectiveConfig: {
      extendedChecks: false, advisories: 'off', checkPillOptical: true, guidelines: 'off', exploreLayers: false,
    },
  };
  return {
    url: params.url, title: 'Test Page', platform: 'web', unit: 'px', viewport: vp,
    timings: newTimings(), analysis, scannedAt: '2026-01-01T00:00:00.000Z', provenance,
    ...(params.error ? { error: params.error } : {}),
    ...(params.layerAttempts ? { layerAttempts: params.layerAttempts } : {}),
  };
}

export interface FakePageController {
  readonly page: Page;
  readonly emitter: EventEmitter;
  readonly mainFrame: { url: () => string };
  readonly calls: {
    readonly evaluateArgs: unknown[];
    readonly keyboardPresses: string[];
    readonly locatorClicks: string[];
    readonly mouseClicks: number;
    readonly screenshots: unknown[];
    readonly waitForTimeouts: number[];
    readonly gotoUrls: string[];
  };
  setUrl(url: string): void;
  setClosed(closed: boolean): void;
}

export function createFakePage(options: {
  url?: string;
  title?: string;
  evaluate?: (fnOrExpr: unknown, arg?: unknown) => Promise<unknown> | unknown;
  evaluateHandle?: (fnOrExpr: unknown, arg?: unknown) => Promise<JSHandle<unknown>> | JSHandle<unknown>;
  screenshot?: (opts?: unknown) => Promise<Buffer> | Buffer;
  goto?: (url: string, opts?: unknown) => Promise<unknown> | unknown;
  waitForLoadState?: (state: string, opts?: unknown) => Promise<void> | void;
  cookies?: (urls?: string[]) => Promise<Array<{ name: string; domain: string; path: string; value: string }>>;
  onLocatorClick?: (selector: string) => Promise<void> | void;
  onKeyboardPress?: (key: string) => Promise<void> | void;
} = {}): FakePageController {
  const emitter = new EventEmitter();
  let currentUrl = options.url ?? 'https://app.example.test/dashboard';
  let closed = false;
  const calls = {
    evaluateArgs: [] as unknown[], keyboardPresses: [] as string[], locatorClicks: [] as string[],
    mouseClicks: 0, screenshots: [] as unknown[], waitForTimeouts: [] as number[], gotoUrls: [] as string[],
  };
  const mainFrame = { url: () => currentUrl };
  const pageObj = {
    on: (ev: string, listener: (...args: unknown[]) => void) => { emitter.on(ev, listener); return pageObj; },
    off: (ev: string, listener: (...args: unknown[]) => void) => { emitter.off(ev, listener); return pageObj; },
    url: () => currentUrl,
    title: async () => options.title ?? 'Test App',
    isClosed: () => closed,
    mainFrame: () => mainFrame,
    context: () => ({ cookies: async (urls?: string[]) => (options.cookies ? options.cookies(urls) : []) }),
    goto: async (url: string, opts?: unknown) => {
      calls.gotoUrls.push(url); currentUrl = url;
      return options.goto ? options.goto(url, opts) : null;
    },
    waitForLoadState: async (state: string, opts?: unknown) => {
      if (options.waitForLoadState) return options.waitForLoadState(state, opts);
    },
    waitForTimeout: async (ms: number) => { calls.waitForTimeouts.push(ms); },
    evaluate: async (fnOrExpr: unknown, arg?: unknown) => {
      calls.evaluateArgs.push(arg);
      return options.evaluate ? options.evaluate(fnOrExpr, arg) : undefined;
    },
    evaluateHandle: async (fnOrExpr: unknown, arg?: unknown) => {
      if (options.evaluateHandle) return options.evaluateHandle(fnOrExpr, arg);
      return {
        getProperty: async () => ({ asElement: () => null, dispose: async () => {} }),
        dispose: async () => {},
      } as unknown as JSHandle<unknown>;
    },
    screenshot: async (opts?: unknown) => {
      calls.screenshots.push(opts);
      return options.screenshot ? options.screenshot(opts) : makeSolidPng(128, 80);
    },
    keyboard: {
      press: async (key: string) => {
        calls.keyboardPresses.push(key);
        if (options.onKeyboardPress) await options.onKeyboardPress(key);
      },
    },
    mouse: { click: async () => { calls.mouseClicks += 1; } },
    locator: (selector: string) => ({
      first: () => ({
        click: async () => {
          calls.locatorClicks.push(selector);
          if (options.onLocatorClick) await options.onLocatorClick(selector);
        },
        waitFor: async () => {},
      }),
    }),
  };
  return {
    page: pageObj as unknown as Page, emitter, mainFrame, calls,
    setUrl: (next: string) => { currentUrl = next; },
    setClosed: (next: boolean) => { closed = next; },
  };
}

export async function withSyntheticGlobals<T>(
  patches: Record<string, unknown>,
  run: () => Promise<T> | T,
): Promise<T> {
  const g = globalThis as Record<string, unknown>;
  const saved = new Map<string, { had: boolean; value: unknown }>();
  for (const [k, v] of Object.entries(patches)) {
    saved.set(k, { had: Object.prototype.hasOwnProperty.call(g, k), value: g[k] });
    g[k] = v;
  }
  try {
    return await run();
  } finally {
    for (const [k, prev] of saved.entries()) {
      if (prev.had) g[k] = prev.value;
      else delete g[k];
    }
  }
}
