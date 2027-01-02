import { describe, expect, it } from 'vitest';
import {
  applyNativeElementBoundsAcrossLayers,
  computeClippedVisibleRect,
  intersectClipBounds,
  isFullyClippedByBounds,
  makeLogicalBoxRect,
  MAX_NATIVE_ELEMENT_BOUNDS,
  normalizeNativeCaptureMeasurements,
  resolveNativeSafeArea,
} from '../../../src/adapters/native-bounds-evidence.js';
import {
  decodeXmlEntities,
  parseXmlAttributes,
  scanBoundedXmlTree,
} from '../../../src/adapters/native-xml-scanner.js';
import { extractAndroidSafeAreaFromRoots } from '../../../src/adapters/android/window.js';
import { parseUiAutomatorXmlTree } from '../../../src/adapters/android/parse.js';
import { resolveSafeAreaInsets } from '../../../src/core/evidence/safe-area.js';
import type { VisualAtom } from '../../../src/core/types/atom.js';

function makeAtom(
  id: string,
  left: number,
  top: number,
  width: number,
  height: number,
  overrides: Partial<VisualAtom> = {},
): VisualAtom {
  return {
    id,
    kind: 'control',
    subKind: 'button',
    tag: 'Button',
    label: `Button(${id})`,
    selector: `Button#${id}`,
    testId: `com.app:id/${id}`,
    text: id,
    regionId: 'root',
    ancestorAtomIds: [],
    rect: makeLogicalBoxRect(left, top, left + width, top + height),
    ...overrides,
  };
}

describe('native-shared: scanBoundedXmlTree DoS bounds, entity decoding & prototype safety', () => {
  it('enforces exact maxBytes B / B+1 boundary and rejects malformed/unclosed/mismatched XML', () => {
    const sample = '<hierarchy><node text="ok" /></hierarchy>';
    const exactBytes = Buffer.byteLength(sample, 'utf8');

    const rootsAtExact = scanBoundedXmlTree(sample, {
      label: 'Test',
      maxBytes: exactBytes,
      wrapperTags: new Set(['hierarchy']),
    });
    expect(rootsAtExact.length).toBe(1);
    expect(rootsAtExact[0].attrs.text).toBe('ok');

    expect(() =>
      scanBoundedXmlTree(sample, {
        label: 'Test',
        maxBytes: exactBytes - 1,
        wrapperTags: new Set(['hierarchy']),
      }),
    ).toThrow(RangeError);
    expect(() =>
      scanBoundedXmlTree(sample, {
        label: 'Test',
        maxBytes: exactBytes - 1,
        wrapperTags: new Set(['hierarchy']),
      }),
    ).toThrow(/exceeds size limit/);

    const malformedCases = [
      '<hierarchy><node></other></hierarchy>',
      '<hierarchy><node>',
      '<hierarchy></node></hierarchy>',
      '<!-- unterminated comment',
      '<?xml version="1.0"',
      '<node attr="unterminated',
    ] as const;

    for (const badXml of malformedCases) {
      expect(() => scanBoundedXmlTree(badXml, { label: 'Malformed' })).toThrow(/Malformed/);
    }
  });

  it('enforces maxNodes and maxDepth exact caps without stack overflow on deep nesting', () => {
    // 5 nodes at maxNodes=4 stops cleanly at 4
    const siblings = '<hierarchy>' + '<node id="n" />'.repeat(5) + '</hierarchy>';
    const cappedNodes = scanBoundedXmlTree(siblings, {
      label: 'NodeCap',
      maxNodes: 4,
      wrapperTags: new Set(['hierarchy']),
    });
    expect(cappedNodes.length).toBe(4);

    // Deep nesting 10 levels with maxDepth=3 keeps exactly depth 0, 1, 2 (3 nested nodes)
    const depth = 10;
    const nestedXml =
      '<hierarchy>' +
      Array.from({ length: depth }, (_, i) => `<node d="${i}">`).join('') +
      Array.from({ length: depth }, () => '</node>').join('') +
      '</hierarchy>';
    const roots = scanBoundedXmlTree(nestedXml, {
      label: 'DepthCap',
      maxDepth: 3,
      wrapperTags: new Set(['hierarchy']),
    });
    expect(roots.length).toBe(1);
    expect(roots[0].attrs.d).toBe('0');
    expect(roots[0].children.length).toBe(1);
    expect(roots[0].children[0].attrs.d).toBe('1');
    expect(roots[0].children[0].children.length).toBe(1);
    expect(roots[0].children[0].children[0].attrs.d).toBe('2');
    expect(roots[0].children[0].children[0].children.length).toBe(0);
  });

  it('handles single/double quotes, XML entities, decimal/hex numeric refs, bogus entity tolerance, and __proto__/toString keys safely', () => {
    expect(decodeXmlEntities('&lt;tag&gt; &quot;a&quot; &apos;b&apos; &amp; &#65; &#x42; &bogus;')).toBe(
      '<tag> "a" \'b\' & A B &bogus;',
    );

    const xml =
      `<hierarchy><node single='a &gt; b' double="c 'quoted' &#x2605;" bogus="&bogus" __proto__="polluted" toString="evil" /></hierarchy>`;
    const [node] = scanBoundedXmlTree(xml, {
      label: 'Entities',
      wrapperTags: new Set(['hierarchy']),
    });

    expect(node.attrs.single).toBe('a > b');
    expect(node.attrs.double).toBe("c 'quoted' ★");
    expect(node.attrs.bogus).toBe('&bogus');
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(Object.prototype.toString.call({})).toBe('[object Object]');

    const directAttrs = parseXmlAttributes(`a="1" b='2' __proto__="x"`);
    expect(directAttrs.a).toBe('1');
    expect(directAttrs.b).toBe('2');
    expect(({} as Record<string, unknown>).x).toBeUndefined();
  });
});

describe('native-shared: normalizeNativeCaptureMeasurements & applyNativeElementBoundsAcrossLayers', () => {
  it('enforces MAX_NATIVE_ELEMENT_BOUNDS (5000) B / B+1 boundary and validates physical->logical rect scaling & self-consistency', () => {
    expect(MAX_NATIVE_ELEMENT_BOUNDS).toBe(5000);

    const exact5000 = Array.from({ length: MAX_NATIVE_ELEMENT_BOUNDS }, (_, i) => ({
      match: { testId: `id-${i}` },
      hitRect: makeLogicalBoxRect(0, 0, 48, 48),
    }));
    const normExact = normalizeNativeCaptureMeasurements(
      { units: 'logical', elementBounds: exact5000 },
      2,
    );
    expect(normExact?.elementBounds?.length).toBe(MAX_NATIVE_ELEMENT_BOUNDS);

    expect(() =>
      normalizeNativeCaptureMeasurements(
        {
          units: 'logical',
          elementBounds: [...exact5000, { match: { testId: 'id-5000' }, hitRect: makeLogicalBoxRect(0, 0, 48, 48) }],
        },
        2,
      ),
    ).toThrow(RangeError);

    // Physical unit scaling (2.625x density)
    const physNorm = normalizeNativeCaptureMeasurements(
      {
        units: 'physical',
        windowSafeAreaInsets: { top: 84, bottom: 126 },
        elementBounds: [
          {
            match: { testId: 'btn-save' },
            visualRect: makeLogicalBoxRect(42, 84, 252, 168),
            hitRect: makeLogicalBoxRect(21, 63, 273, 189),
            source: 'pixel-refined',
          },
        ],
      },
      2.625,
    );
    expect(physNorm?.windowSafeAreaInsets).toEqual({ top: 32, bottom: 48 });
    expect(physNorm?.elementBounds?.[0].visualRect).toEqual(makeLogicalBoxRect(16, 32, 96, 64));
    expect(physNorm?.elementBounds?.[0].hitRect).toEqual(makeLogicalBoxRect(8, 24, 104, 72));
    expect(physNorm?.elementBounds?.[0].source).toBe('pixel-refined');

    // Reject inconsistent BoxRect (wrong midX / width) and missing rects
    expect(() =>
      normalizeNativeCaptureMeasurements(
        {
          elementBounds: [
            {
              match: { testId: 'bad-box' },
              visualRect: { ...makeLogicalBoxRect(0, 0, 40, 40), width: 99 },
            },
          ],
        },
        2,
      ),
    ).toThrow(RangeError);

    expect(() =>
      normalizeNativeCaptureMeasurements(
        { elementBounds: [{ match: { testId: 'no-rects' } }] },
        2,
      ),
    ).toThrow(/at least one of visualRect, hitRect, or visibleRect/);
  });

  it('matches elementBounds uniquely across split layers and refuses ambiguous duplicate bindings', () => {
    const baseAtoms = [
      makeAtom('save', 16, 100, 100, 40),
      makeAtom('dup-btn', 16, 200, 100, 40, { testId: 'com.app:id/dup', text: 'OK' }),
    ];
    const overlayAtoms = [
      makeAtom('sheet-confirm', 40, 400, 120, 44),
      makeAtom('dup-btn-overlay', 40, 500, 100, 40, { testId: 'com.app:id/dup', text: 'OK' }),
    ];

    const normalized = normalizeNativeCaptureMeasurements(
      {
        elementBounds: [
          {
            match: { testId: 'com.app:id/save' },
            hitRect: makeLogicalBoxRect(12, 96, 120, 144),
            source: 'native-view',
          },
          {
            match: { testId: 'com.app:id/sheet-confirm' },
            visualRect: makeLogicalBoxRect(44, 404, 156, 440),
            source: 'pixel-refined',
          },
          // Ambiguous across base and overlay without layoutRect disambiguator -> MUST be skipped!
          {
            match: { testId: 'com.app:id/dup', text: 'OK' },
            hitRect: makeLogicalBoxRect(0, 0, 99, 99),
          },
          // Disambiguated by layoutRect -> matches ONLY overlay duplicate
          {
            match: {
              testId: 'com.app:id/dup',
              text: 'OK',
              layoutRect: makeLogicalBoxRect(40, 500, 140, 540),
            },
            hitRect: makeLogicalBoxRect(36, 496, 144, 544),
          },
        ],
      },
      1,
    );

    const [nextBase, nextOverlay] = applyNativeElementBoundsAcrossLayers(
      [baseAtoms, overlayAtoms],
      normalized?.elementBounds,
    );

    expect(nextBase[0].hitRect).toEqual(makeLogicalBoxRect(12, 96, 120, 144));
    expect(nextBase[0].boundsEvidence?.hit).toBe('native-view');
    expect(nextBase[1].hitRect).toBeUndefined();

    expect(nextOverlay[0].visualRect).toEqual(makeLogicalBoxRect(44, 404, 156, 440));
    expect(nextOverlay[0].boundsEvidence?.visual).toBe('pixel-refined');
    expect(nextOverlay[1].hitRect).toEqual(makeLogicalBoxRect(36, 496, 144, 544));

    // Clipping & tolerance knife-edges (CLIP_DIFF_EPSILON = 0.5, MIN_VISIBLE_SPAN = 0.5, LAYOUT_RECT_MATCH_TOLERANCE = 2)
    expect(intersectClipBounds({ left: 0, top: 0, right: 100, bottom: 100 }, { left: 100, top: 0, right: 200, bottom: 100 })).toBeNull();
    expect(isFullyClippedByBounds(makeLogicalBoxRect(10, 10, 50, 50), { left: 0, top: 0, right: 10.48, bottom: 100 })).toBe(true);
    expect(isFullyClippedByBounds(makeLogicalBoxRect(10, 10, 50, 50), { left: 0, top: 0, right: 10.52, bottom: 100 })).toBe(false);
    expect(computeClippedVisibleRect(makeLogicalBoxRect(10, 10, 100, 50), { left: 0, top: 0, right: 99.52, bottom: 100 })).toBeUndefined();
    expect(computeClippedVisibleRect(makeLogicalBoxRect(10, 10, 100, 50), { left: 0, top: 0, right: 99.48, bottom: 100 })).toEqual(
      makeLogicalBoxRect(10, 10, 99.48, 50),
    );

    // LAYOUT_RECT_MATCH_TOLERANCE = 2 knife-edge: 1.5 matches, 2.5 does not match
    const tolNorm = normalizeNativeCaptureMeasurements(
      {
        elementBounds: [
          {
            match: { testId: 'com.app:id/save', layoutRect: makeLogicalBoxRect(17.5, 101.5, 117.5, 141.5) },
            visualRect: makeLogicalBoxRect(18, 102, 114, 138),
          },
          {
            match: { testId: 'com.app:id/dup', text: 'OK', layoutRect: makeLogicalBoxRect(42.5, 500, 142.5, 540) },
            visualRect: makeLogicalBoxRect(40, 500, 140, 540),
          },
        ],
      },
      1,
    );
    const [tolBase, tolOverlay] = applyNativeElementBoundsAcrossLayers(
      [baseAtoms, overlayAtoms],
      tolNorm?.elementBounds,
    );
    expect(tolBase[0].visualRect).toEqual(makeLogicalBoxRect(18, 102, 114, 138));
    expect(tolOverlay[1].visualRect).toBeUndefined();
  });
});

describe('native-shared: resolveNativeSafeArea & resolveSafeAreaInsets 4-tier precedence and anti-guessing', () => {
  it('enforces explicit-config > window-insets > accessibility-tree > heuristic-default and preserves per-edge confirmed flags under mixed status', () => {
    const combinedSnapshot = resolveNativeSafeArea(
      { top: 0, left: 12 }, // explicit zero top from window-insets must override tree top!
      { source: 'accessibility-tree', insets: { top: 24, bottom: 48 } },
    );
    expect(combinedSnapshot).toEqual({
      source: 'window-insets',
      insets: { top: 0, bottom: 48, left: 12 },
      edgeSources: {
        top: 'window-insets',
        bottom: 'accessibility-tree',
        left: 'window-insets',
      },
    });

    // Combine explicit right override + mixed snapshot + heuristic-default fallback on missing bottom
    const snapOnlyTop = resolveNativeSafeArea(
      { top: 32 },
      undefined,
    );
    const resolved = resolveSafeAreaInsets(
      'android',
      { width: 412, height: 915 },
      { left: 8 },
      snapOnlyTop,
    );
    expect(resolved.applicable).toBe(true);
    expect(resolved.status).toBe('mixed');
    expect(resolved.left).toEqual({ inset: 8, source: 'explicit-config', confirmed: true });
    expect(resolved.top).toEqual({ inset: 32, source: 'window-insets', confirmed: true });
    // Bottom falls back to heuristic-default and MUST keep confirmed: false (never flattened by mixed!)
    expect(resolved.bottom).toEqual({ inset: 16, source: 'heuristic-default', confirmed: false });
    expect(resolved.right).toBeUndefined();

    // macOS and Web are not-applicable
    expect(resolveSafeAreaInsets('macos', { width: 1280, height: 800 })).toEqual({
      applicable: false,
      status: 'not-applicable',
    });
  });

  it('never guesses soft keyboard, custom app BottomTab, floating toolbar, or invisible system bars as safeArea', () => {
    const xml = `
      <hierarchy>
        <node package="com.android.systemui" resource-id="android:id/statusBarBackground" visible-to-user="false" bounds="[0,0][1080,84]" />
        <node package="com.google.android.inputmethod.latin" class="android.widget.FrameLayout" visible-to-user="true" bounds="[0,1500][1080,2400]" />
        <node package="com.example.shop" class="android.widget.FrameLayout" bounds="[0,0][1080,2400]">
          <node package="com.example.shop" class="com.google.android.material.bottomnavigation.BottomNavigationView" resource-id="com.example.shop:id/bottom_nav" bounds="[0,2160][1080,2400]" />
          <node package="com.example.shop" class="android.widget.LinearLayout" resource-id="com.example.shop:id/floating_toolbar" bounds="[120,2000][960,2120]" />
        </node>
      </hierarchy>
    `;
    const roots = parseUiAutomatorXmlTree(xml);
    const extracted = extractAndroidSafeAreaFromRoots(roots, 1080, 2400, 3);
    expect(extracted).toBeUndefined();

    // Genuine visible edge-docked system statusBarBackground IS accepted with source 'accessibility-tree'
    const withRealStatusBar = `
      <hierarchy>
        <node package="com.android.systemui" resource-id="android:id/statusBarBackground" visible-to-user="true" bounds="[0,0][1080,84]" />
      </hierarchy>
    `;
    const realSafe = extractAndroidSafeAreaFromRoots(
      parseUiAutomatorXmlTree(withRealStatusBar),
      1080,
      2400,
      3,
    );
    expect(realSafe).toEqual({
      source: 'accessibility-tree',
      insets: { top: 28 },
    });
  });
});
