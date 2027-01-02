import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  analyzeAtomsAndOptical,
  analyzeCrossViewConsistency,
  compareCrossStateViews,
  diffScanFindings,
  handleMcpJsonRpc,
  parseAndroidUiAutomatorXml,
  parseIosAccessibilityTree,
  parseLayoutSpec,
  parseMacOSCaptureResponse,
  parseViewportSpec,
} from '../../src/index.js';
import type { VisualAtom } from '../../src/core/types/atom.js';
import type { ScanView } from '../../src/core/types/scan.js';
import { box, makeAtom } from './harness.js';

const REPO_ROOT = resolve(__dirname, '../..');

function makeNullProto<T extends Record<string, unknown>>(entries: T): T {
  return Object.assign(Object.create(null) as T, entries);
}

function makeTrappedGetterObject<T extends Record<string, unknown>>(
  base: T,
  trappedKeys: readonly string[],
  onHit: (key: string) => void,
): T {
  const obj: Record<string, unknown> = { ...base };
  for (const key of trappedKeys) {
    Object.defineProperty(obj, key, {
      enumerable: true,
      configurable: true,
      get() {
        onHit(key);
        return 'trapped-getter-value';
      },
    });
  }
  return obj as T;
}

function makeMinimalScanView(atom: VisualAtom): ScanView {
  const landmark1 = makeAtom('lm-title', 40, 20, 320, 32, {
    kind: 'heading',
    subKind: undefined,
    tag: 'h1',
  });
  const landmark2 = makeAtom('lm-card', 40, 200, 320, 120, {
    kind: 'card',
    subKind: undefined,
    tag: 'div',
  });
  return {
    url: 'https://example.test/app',
    title: 'Proto Test',
    platform: 'web',
    unit: 'px',
    scaleFactor: 1,
    viewport: { id: '1280x800', label: '1280x800', width: 1280, height: 800 },
    analysis: analyzeAtomsAndOptical({
      atoms: [landmark1, landmark2, atom, makeAtom('peer', 40, 100, 120, 36)],
      viewport: { width: 1280, height: 800 },
      platform: 'web',
      unit: 'px',
    }),
    scannedAt: '2027-01-01T00:00:00.000Z',
  };
}

describe('L-B.3 Own Data Descriptors, Zero-Getter & Prototype Isolation', () => {
  it('isolates iOS JSON parser from accessor getters, inherited prototype properties, and null-proto objects', () => {
    let getterHits = 0;
    const proto = {
      type: 'XCUIElementTypeButton',
      label: 'Inherited Poison',
      name: 'inherited-id',
      isVisible: true,
      rect: { x: 10, y: 10, width: 100, height: 40 },
    };

    const childInherited = Object.create(proto) as Record<string, unknown>;
    const childNullProto = makeNullProto({
      type: 'XCUIElementTypeButton',
      name: 'null-proto-btn',
      label: 'Null Proto Action',
      rect: makeNullProto({ x: 20, y: 140, width: 140, height: 44 }),
    });
    const childWithGetters = makeTrappedGetterObject(
      {
        type: 'XCUIElementTypeButton',
        rect: { x: 20, y: 200, width: 140, height: 44 },
      },
      ['label', 'name', 'AXLabel', 'AXValue', 'backgroundColor', 'typography', 'visualFrame'],
      () => {
        getterHits++;
      },
    );

    const tree = makeNullProto({
      type: 'XCUIElementTypeWindow',
      rect: makeNullProto({ x: 0, y: 0, width: 393, height: 852 }),
      children: [childInherited, childNullProto, childWithGetters],
    });

    const parsed = parseIosAccessibilityTree(tree);
    expect(getterHits).toBe(0);
    expect(parsed.atoms.some((a) => a.testId === 'null-proto-btn')).toBe(true);
    expect(parsed.atoms.some((a) => a.label.includes('Inherited Poison'))).toBe(false);
    expect(parsed.atoms.some((a) => a.label.includes('trapped-getter-value'))).toBe(false);
  });

  it('isolates Android parser options and viewport spec parser from getters, inherited props, and null-proto objects', () => {
    let getterHits = 0;
    const xml =
      '<hierarchy rotation="0"><node class="android.widget.FrameLayout" bounds="[0,0][824,1830]"><node class="android.widget.Button" text="Save" clickable="true" enabled="true" resource-id="com.example:id/save" bounds="[48,240][320,336]"/></node></hierarchy>';
    const nullOpts = makeNullProto({ density: 2, screenWidthPx: 824, screenHeightPx: 1830 });
    const res = parseAndroidUiAutomatorXml(xml, nullOpts);
    expect(res.atoms.some((a) => a.testId === 'com.example:id/save')).toBe(true);

    // Array with accessor getter element must be rejected by parseViewportSpec without invoking getter
    const arr: unknown[] = ['13inch'];
    Object.defineProperty(arr, '1', {
      enumerable: true,
      configurable: true,
      get() {
        getterHits++;
        return '14inch';
      },
    });
    expect(() => parseViewportSpec(arr)).toThrow(TypeError);
    expect(getterHits).toBe(0);
  });

  it('isolates macOS AX capture parser from inherited prototype fields and null-proto objects', () => {
    const raw = JSON.parse(
      readFileSync(join(REPO_ROOT, 'test/fixtures/macos-capture/retina-window-full.json'), 'utf8'),
    ) as Record<string, unknown>;

    // Null-prototype root wrapper must parse identically
    const nullRootRaw = makeNullProto({ ...raw });
    const parsed = parseMacOSCaptureResponse(nullRootRaw);
    expect(parsed.platform).toBe('macos');

    // Accessor getter & inherited fields on macOS AX node typography/visualFrame must never execute
    let getterHits = 0;
    const cloned = JSON.parse(JSON.stringify(raw)) as Record<string, unknown>;
    const rootNode = cloned.root as Record<string, unknown>;
    const inheritedChild = (rootNode.children as Record<string, unknown>[])[0];
    Object.defineProperty(inheritedChild, 'typography', {
      enumerable: true,
      configurable: true,
      get() {
        getterHits++;
        return { fontSizePt: 14 };
      },
    });
    Object.defineProperty(inheritedChild, 'visualFrame', {
      enumerable: true,
      configurable: true,
      get() {
        getterHits++;
        return { left: 0, top: 0, width: 100, height: 30 };
      },
    });
    const parsedWithGetters = parseMacOSCaptureResponse(cloned);
    expect(parsedWithGetters.platform).toBe('macos');
    expect(getterHits).toBe(0);
  });

  it('isolates SDK analyzeAtomsAndOptical & parseLayoutSpec from null-proto inputs, prototype pollution, and getters', () => {
    const a1 = makeNullProto({
      ...makeAtom('np-1', 40, 40, 120, 36, { directParentId: 'np-g', controlGroupId: 'np-g' }),
      rect: makeNullProto({ ...box(40, 40, 120, 36) }),
    });
    const a2 = makeNullProto({
      ...makeAtom('np-2', 40, 92, 120, 36, { directParentId: 'np-g', controlGroupId: 'np-g' }),
      rect: makeNullProto({ ...box(40, 92, 120, 36) }),
    });
    const a3 = makeNullProto({
      ...makeAtom('np-3', 44, 144, 120, 36, { directParentId: 'np-g', controlGroupId: 'np-g' }),
      rect: makeNullProto({ ...box(44, 144, 120, 36) }),
    });
    const analysis = analyzeAtomsAndOptical({
      atoms: [a1, a2, a3],
      viewport: makeNullProto({ width: 1280, height: 800 }),
      platform: 'web',
      unit: 'px',
    });
    expect(analysis.findings.some((f) => f.rule === 'x-rail-left-drift')).toBe(true);

    // parseLayoutSpec rejects __proto__ / constructor / prototype keys and inherited fields
    const poisonedSpec = JSON.parse('{"version":2,"rules":[],"__proto__":{"polluted":true}}');
    expect(() => parseLayoutSpec(poisonedSpec)).toThrow();
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();

    const inheritedSpec = Object.create({ version: 2, rules: [] });
    expect(() => parseLayoutSpec(inheritedSpec)).toThrow();

    // Null-prototype valid LayoutSpec succeeds
    const validNullSpec = makeNullProto({
      version: 2,
      rules: [
        makeNullProto({
          id: 'null-margin',
          platform: 'web',
          scope: 'all',
          reference: 'viewport',
          pageMargin: makeNullProto({ unit: 'px', startMin: 16 }),
        }),
      ],
    });
    expect(parseLayoutSpec(validNullSpec).version).toBe(2);
  });

  it('isolates MCP handleMcpJsonRpc from non-plain requests, prototype keys, and accessor params', async () => {
    // Null-prototype valid JSON-RPC ping works cleanly
    const pingRes = await handleMcpJsonRpc(
      makeNullProto({ jsonrpc: '2.0', id: 1, method: 'ping' }),
    );
    expect(pingRes).toEqual({ jsonrpc: '2.0', id: 1, result: {} });

    // Non-object / array JSON-RPC request must be rejected cleanly with -32600
    const arrayReq = await handleMcpJsonRpc(['ping']);
    expect((arrayReq?.error as { code?: number })?.code).toBe(-32600);

    // Prototype-only argument in layout_probe_diff must be rejected cleanly without executing unknown paths
    const inheritedArgs = Object.create({ mode: 'cross-state', beforeReportJsonPath: '/etc/passwd' });
    const inheritedRes = await handleMcpJsonRpc({
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/call',
      params: { name: 'layout_probe_diff', arguments: inheritedArgs },
    });
    expect((inheritedRes?.error as { code?: number })?.code).toBe(-32602);

    // Prototype pollution key in tools/call arguments must be rejected by strict schema allowlist
    const pollutedArgs = JSON.parse(
      '{"platform":"ios","treePath":"/nonexistent","__proto__":{"polluted":true}}',
    );
    const pollutedRes = await handleMcpJsonRpc({
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: { name: 'layout_probe_mobile_scan', arguments: pollutedArgs },
    });
    expect((pollutedRes?.error as { code?: number })?.code).toBe(-32602);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it('isolates Diff & Cross-State & Cross-View Consistency inputs with zero getter execution', () => {
    let getterHits = 0;
    const viewA = makeMinimalScanView(makeAtom('btn-1', 40, 40, 120, 36));
    const viewB = makeMinimalScanView(makeAtom('btn-1', 64, 40, 120, 36));

    // compareCrossStateViews rejects accessor getter on options AND view without invoking getter
    const trappedOpts: Record<string, unknown> = {};
    Object.defineProperty(trappedOpts, 'scenario', {
      enumerable: true,
      configurable: true,
      get() {
        getterHits++;
        return 'general';
      },
    });
    expect(() => compareCrossStateViews(viewA, viewB, trappedOpts)).toThrow(TypeError);
    expect(getterHits).toBe(0);

    const trappedView: Record<string, unknown> = { ...viewA };
    Object.defineProperty(trappedView, 'analysis', {
      enumerable: true,
      configurable: true,
      get() {
        getterHits++;
        return viewA.analysis;
      },
    });
    expect(() => compareCrossStateViews(trappedView as unknown as ScanView, viewB)).toThrow(
      TypeError,
    );
    expect(getterHits).toBe(0);

    // Null-proto options & views succeed in compareCrossStateViews and diffScanFindings
    const nullViewA = makeNullProto({ ...viewA });
    const nullViewB = makeNullProto({ ...viewB });
    const crossRes = compareCrossStateViews(
      nullViewA,
      nullViewB,
      makeNullProto({ scenario: 'general' as const, lang: 'en' as const }),
    );
    expect(crossRes.mode).toBe('cross-state');
    expect(crossRes.summary.anchorDriftCount).toBeGreaterThanOrEqual(1);

    const diffRes = diffScanFindings([nullViewA], [nullViewB], { sameConfiguration: false });
    expect(Array.isArray(diffRes)).toBe(true);

    // analyzeCrossViewConsistency skips accessor array items without invoking getters
    const obsArr: unknown[] = [];
    Object.defineProperty(obsArr, '0', {
      enumerable: true,
      configurable: true,
      get() {
        getterHits++;
        return {};
      },
    });
    obsArr.length = 1;
    const cons = analyzeCrossViewConsistency(obsArr as never);
    expect(getterHits).toBe(0);
    expect(cons.advisories).toEqual([]);
  });
});
