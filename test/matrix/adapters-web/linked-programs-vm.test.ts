import { createRequire } from 'node:module';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const linkBrowser = require('../../../scripts/link-browser.cjs') as {
  readonly names: readonly string[];
  link(name: string): { readonly source: string; readonly map: string };
  load(name: string): (arg: unknown) => unknown;
};

const EXPECTED_LINKED_PROGRAMS = [
  'extractVisualAtomsInBrowser',
  'runLayerBrowserProbe',
  'isolateWatermarkOverlaysInBrowser',
  'restoreWatermarkOverlaysInBrowser',
  'isolateOtherOverlaySurfacesInBrowser',
  'restoreOtherOverlaySurfacesInBrowser',
  'renderRailCanvasOverlayInBrowser',
  'clearRailCanvasOverlayInBrowser',
  'waitAnimationFramesInBrowser',
  'collectDynamic',
] as const;

interface MockElement {
  tagName: string;
  attributes: Record<string, string>;
  children: MockElement[];
  parentNode: MockElement | null;
  textContent: string;
  width: number;
  height: number;
  style: { cssText: string };
  setAttribute(k: string, v: string): void;
  getAttribute(k: string): string | null;
  hasAttribute(k: string): boolean;
  remove(): void;
  appendChild(child: MockElement): MockElement;
  getContext(type: string): Record<string, unknown> | null;
  querySelectorAll(sel: string): MockElement[];
}

function createMockElement(tag: string): MockElement {
  const attrs: Record<string, string> = {};
  const el: MockElement = {
    tagName: tag.toUpperCase(),
    attributes: attrs,
    children: [],
    parentNode: null,
    textContent: '',
    width: 0,
    height: 0,
    style: { cssText: '' },
    setAttribute(k: string, v: string) {
      attrs[k] = v;
    },
    getAttribute(k: string) {
      return Object.hasOwn(attrs, k) ? attrs[k] : null;
    },
    hasAttribute(k: string) {
      return Object.hasOwn(attrs, k);
    },
    remove() {
      if (el.parentNode) {
        const idx = el.parentNode.children.indexOf(el);
        if (idx >= 0) el.parentNode.children.splice(idx, 1);
        el.parentNode = null;
      }
    },
    appendChild(child: MockElement) {
      child.parentNode = el;
      el.children.push(child);
      return child;
    },
    getContext() {
      return {
        scale: () => {},
        save: () => {},
        restore: () => {},
        beginPath: () => {},
        moveTo: () => {},
        lineTo: () => {},
        stroke: () => {},
        strokeRect: () => {},
        fillRect: () => {},
        fillText: () => {},
        setLineDash: () => {},
        measureText: (t: string) => ({ width: t.length * 7 }),
      };
    },
    querySelectorAll() {
      return [];
    },
  };
  return el;
}

function createStrippedVmSandbox(options: { readonly throwOnHeadAppend?: boolean } = {}) {
  const head = createMockElement('head');
  const body = createMockElement('body');
  const docEl = createMockElement('html');
  docEl.appendChild(head);
  docEl.appendChild(body);
  if (options.throwOnHeadAppend) {
    head.appendChild = () => {
      throw new Error('Injected DOM append failure');
    };
  }

  let rafCalls = 0;
  const createdNodes: MockElement[] = [];

  const mockDocument = {
    head,
    body,
    documentElement: docEl,
    fullscreenElement: null,
    styleSheets: [] as unknown[],
    createElement(tag: string) {
      const node = createMockElement(tag);
      createdNodes.push(node);
      return node;
    },
    querySelector(selector: string) {
      const search = (root: MockElement): MockElement | null => {
        for (const ch of root.children) {
          if (
            selector.includes('data-spatial-redline-layer') &&
            ch.getAttribute('data-spatial-redline-layer') === 'true'
          ) {
            return ch;
          }
          if (
            selector.includes('data-spatial-redline-style') &&
            ch.getAttribute('data-spatial-redline-style') === 'true'
          ) {
            return ch;
          }
          const nested = search(ch);
          if (nested) return nested;
        }
        return null;
      };
      return search(docEl);
    },
    querySelectorAll() {
      return [] as MockElement[];
    },
  };

  const mockWindow: Record<string, unknown> = {
    innerWidth: 1280,
    innerHeight: 800,
    devicePixelRatio: 2,
    scrollX: 0,
    scrollY: 0,
    document: mockDocument,
    getComputedStyle: () => ({
      display: 'block',
      visibility: 'visible',
      opacity: '1',
      pointerEvents: 'auto',
      position: 'static',
      zIndex: 'auto',
      backgroundColor: 'rgba(0, 0, 0, 0)',
      backgroundImage: 'none',
      backgroundRepeat: 'no-repeat',
      transform: 'none',
      overflowY: 'visible',
      scrollbarGutter: 'auto',
      direction: 'ltr',
    }),
    requestAnimationFrame: (cb: (ts: number) => void) => {
      rafCalls += 1;
      cb(rafCalls * 16);
      return rafCalls;
    },
  };

  const sandbox: Record<string, unknown> = {
    window: mockWindow,
    self: mockWindow,
    document: mockDocument,
    HTMLElement: class MockHTMLElement {},
    Element: class MockElementBase {},
    Node: { ELEMENT_NODE: 1, TEXT_NODE: 3 },
    NodeFilter: { SHOW_ELEMENT: 1, FILTER_ACCEPT: 1, FILTER_REJECT: 2, FILTER_SKIP: 3 },
    CSS: { escape: (s: string) => s },
    getComputedStyle: mockWindow.getComputedStyle,
    requestAnimationFrame: mockWindow.requestAnimationFrame,
    performance: { now: () => 42 },
  };
  sandbox.globalThis = sandbox;

  return {
    context: vm.createContext(sandbox),
    mockWindow,
    mockDocument,
    head,
    docEl,
    getRafCalls: () => rafCalls,
    createdNodes,
  };
}

describe('Web adapter linked browser programs (10 closed bundles in stripped node:vm)', () => {
  it('exports the exact 10 browser programs with valid .js + .js.map and zero closure/Node leaks', () => {
    expect(linkBrowser.names).toEqual([...EXPECTED_LINKED_PROGRAMS]);

    for (const name of EXPECTED_LINKED_PROGRAMS) {
      const { source, map } = linkBrowser.link(name);
      expect(source.startsWith(`function ${name}($caliperArg) {`)).toBe(true);
      expect(source.includes('"use strict";')).toBe(true);
      expect(source.endsWith('return $caliperOut;\n}')).toBe(true);

      // Zero esbuild/tsx __name helper injection, zero Node imports, zero top-level ESM import/export
      expect(source).not.toMatch(/\b__name\s*\(/);
      expect(source).not.toMatch(/['"]node:/);
      expect(source).not.toMatch(/^\s*(?:import|export)\s+/m);
      expect(source).not.toMatch(/\brequire\s*\(/);

      // Valid SourceMap v3 JSON output
      const parsedMap = JSON.parse(map) as { version?: number; mappings?: string; sources?: string[] };
      expect(parsedMap.version).toBe(3);
      expect(typeof parsedMap.mappings).toBe('string');
      expect(Array.isArray(parsedMap.sources)).toBe(true);
      expect((parsedMap.sources ?? []).length).toBeGreaterThanOrEqual(1);
    }
  });

  it('compiles and evaluates all 10 programs inside a stripped node:vm context without Node globals', () => {
    const { context } = createStrippedVmSandbox();
    const probeGlobals = vm.runInContext(
      '({ hasProcess: typeof process !== "undefined", hasBuffer: typeof Buffer !== "undefined", hasRequire: typeof require !== "undefined" })',
      context,
    ) as { hasProcess: boolean; hasBuffer: boolean; hasRequire: boolean };
    expect(probeGlobals).toEqual({
      hasProcess: false,
      hasBuffer: false,
      hasRequire: false,
    });

    for (const name of EXPECTED_LINKED_PROGRAMS) {
      const { source } = linkBrowser.link(name);
      const fn = vm.runInContext(`(${source})`, context, { filename: `vm-caliper/${name}.js` });
      expect(typeof fn).toBe('function');
      expect((fn as (...args: unknown[]) => unknown).name).toBe(name);
      expect((fn as (...args: unknown[]) => unknown).length).toBe(1);
    }
  });

  it('rejects unknown entry names deterministically in link-browser.cjs', () => {
    expect(() => linkBrowser.link('nonExistentProgram')).toThrow(/unknown entry nonExistentProgram/);
  });

  it('executes waitAnimationFramesInBrowser in stripped VM and invokes exact RAF frame count', async () => {
    const { context, getRafCalls } = createStrippedVmSandbox();
    const { source } = linkBrowser.link('waitAnimationFramesInBrowser');
    const fn = vm.runInContext(`(${source})`, context) as (args: { frames: number }) => Promise<void>;

    await fn({ frames: 3 });
    expect(getRafCalls()).toBe(3);
  });

  it('executes watermark shield isolate + restore cleanly in stripped VM with zero residual styles', () => {
    const { context, mockWindow, head } = createStrippedVmSandbox();
    const isolate = vm.runInContext(
      `(${linkBrowser.link('isolateWatermarkOverlaysInBrowser').source})`,
      context,
    ) as (arg: { shieldId: string }) => { isolatedCount: number };
    const restore = vm.runInContext(
      `(${linkBrowser.link('restoreWatermarkOverlaysInBrowser').source})`,
      context,
    ) as (arg: { shieldId: string }) => void;

    const res = isolate({ shieldId: 'vm-wm-1' });
    expect(res).toEqual({ isolatedCount: 0 });
    expect(head.children.length).toBe(0);

    // Simulate pre-existing shield style nodes and verify O(k) cleanup on restore
    const s1 = createMockElement('style');
    const s2 = createMockElement('style');
    head.appendChild(s1);
    head.appendChild(s2);
    mockWindow.__lrpWmShields = {
      'vm-wm-1': [s1, s2],
      'other-shield': [createMockElement('style')],
    };

    restore({ shieldId: 'vm-wm-1' });
    expect(head.children.length).toBe(0);
    const registry = mockWindow.__lrpWmShields as Record<string, unknown>;
    expect(Object.hasOwn(registry, 'vm-wm-1')).toBe(false);
    expect(Object.hasOwn(registry, 'other-shield')).toBe(true);
  });

  it('executes layer surface shield isolate/restore and redline render/clear cleanly in stripped VM', async () => {
    const { context, mockWindow, head, docEl } = createStrippedVmSandbox();
    const isolateLayers = vm.runInContext(
      `(${linkBrowser.link('isolateOtherOverlaySurfacesInBrowser').source})`,
      context,
    ) as (arg: unknown) => Promise<string>;
    const restoreLayers = vm.runInContext(
      `(${linkBrowser.link('restoreOtherOverlaySurfacesInBrowser').source})`,
      context,
    ) as (arg: { shieldId: string }) => void;

    const isoRes = await isolateLayers({
      shieldId: 'vm-layer-1',
      knownSurfaceSelectors: [],
      probes: [],
    });
    expect(isoRes).toBe('none');

    const layerStyle = createMockElement('style');
    head.appendChild(layerStyle);
    mockWindow.__lrpLayerPixelShields = { 'vm-layer-1': [layerStyle] };
    restoreLayers({ shieldId: 'vm-layer-1' });
    expect(head.children.length).toBe(0);
    expect(Object.hasOwn(mockWindow.__lrpLayerPixelShields as Record<string, unknown>, 'vm-layer-1')).toBe(
      false,
    );

    const renderRedline = vm.runInContext(
      `(${linkBrowser.link('renderRailCanvasOverlayInBrowser').source})`,
      context,
    ) as (arg: unknown) => void;
    const clearRedline = vm.runInContext(
      `(${linkBrowser.link('clearRailCanvasOverlayInBrowser').source})`,
      context,
    ) as (arg: Record<string, never>) => void;

    renderRedline({
      dto: {
        xRails: [{ coord: 24, weight: 3 }],
        yRails: [{ coord: 40, weight: 3 }],
        findings: [],
        hudTitle: 'VM HUD',
      },
      options: { showGlobalRails: true, showHud: true },
    });
    expect(
      docEl.children.some((c) => c.getAttribute('data-spatial-redline-layer') === 'true'),
    ).toBe(true);
    expect(
      head.children.some((c) => c.getAttribute('data-spatial-redline-style') === 'true'),
    ).toBe(true);

    clearRedline({});
    expect(
      docEl.children.some((c) => c.getAttribute('data-spatial-redline-layer') === 'true'),
    ).toBe(false);
    expect(
      head.children.some((c) => c.getAttribute('data-spatial-redline-style') === 'true'),
    ).toBe(false);
  });

  it('executes collectDynamic and runLayerBrowserProbe cleanup in stripped VM with single JSON arg', () => {
    const { context, mockWindow } = createStrippedVmSandbox();
    const collectDynamic = vm.runInContext(
      `(${linkBrowser.link('collectDynamic').source})`,
      context,
    ) as (arg: unknown) => { landmarks?: { innerWidth: number; landmarks: unknown[] }; mediaQueries?: { criticalWidths: number[] } };

    const dynRes = collectDynamic({
      includeStyles: false,
      includeLandmarks: true,
      includeMediaQueries: true,
    });
    expect(dynRes.landmarks?.innerWidth).toBe(1280);
    expect(dynRes.landmarks?.landmarks).toEqual([]);
    expect(dynRes.mediaQueries?.criticalWidths).toEqual([]);

    const runLayerProbe = vm.runInContext(
      `(${linkBrowser.link('runLayerBrowserProbe').source})`,
      context,
    ) as (arg: unknown) => unknown;
    mockWindow.__lrpProbeToken = 'stale';
    expect(runLayerProbe({ op: 'cleanup', clearAll: true })).toBeUndefined();
    expect(
      runLayerProbe({
        op: 'discover-safe-triggers',
        maxTriggers: 5,
        excludeSelectors: [],
        alreadyVisitedKeys: [],
        uidPrefix: 'vm',
      }),
    ).toEqual([]);
  });

  it('cleans up partial watermark styles when DOM appendChild throws mid-injection', () => {
    const { context, mockWindow, mockDocument } = createStrippedVmSandbox({
      throwOnHeadAppend: true,
    });
    const fakeWatermark = createMockElement('canvas');
    fakeWatermark.attributes = { id: 'wm-overlay', 'data-watermark': 'corp' };
    Object.assign(fakeWatermark, {
      id: 'wm-overlay',
      className: 'watermark-layer',
      previousElementSibling: createMockElement('div'),
      parentElement: mockDocument.body,
      getBoundingClientRect: () => ({
        left: 0,
        top: 0,
        right: 1280,
        bottom: 800,
        width: 1280,
        height: 800,
      }),
      querySelector: () => null,
      attributes: [
        { name: 'data-watermark', value: 'corp' },
      ],
    });
    mockDocument.querySelectorAll = () => [fakeWatermark];
    mockWindow.getComputedStyle = () => ({
      display: 'block',
      visibility: 'visible',
      opacity: '0.2',
      pointerEvents: 'none',
      position: 'fixed',
      zIndex: '50',
      backgroundColor: 'rgba(0, 0, 0, 0)',
      backgroundImage: 'none',
      backgroundRepeat: 'no-repeat',
      transform: 'none',
    });

    const isolate = vm.runInContext(
      `(${linkBrowser.link('isolateWatermarkOverlaysInBrowser').source})`,
      context,
    ) as (arg: { shieldId: string }) => { isolatedCount: number };

    expect(() => isolate({ shieldId: 'vm-throw-shield' })).toThrow(/Injected DOM append failure/);
    const reg = (mockWindow.__lrpWmShields ?? {}) as Record<string, unknown>;
    expect(Object.hasOwn(reg, 'vm-throw-shield')).toBe(false);
  });
});
