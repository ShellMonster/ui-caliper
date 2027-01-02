import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { scanMobileTarget } from '../../../src/adapters/mobile.js';
import {
  applyNativeElementBounds,
  applyNativeElementBoundsAcrossLayers,
  computeClippedVisibleRect,
  intersectClipBounds,
  isFullyClippedByBounds,
  normalizeNativeCaptureMeasurements,
  resolveNativeSafeArea,
} from '../../../src/adapters/native-bounds-evidence.js';
import {
  findOccludedSiblingIndices,
  isExplicitlyOpaqueNativeColor,
  isOccludedByLaterOpaqueSibling,
  isThinNativeSeparator,
  NativeTypographyCollector,
  parseAndroidTypographyAttrs,
  parseNativeAlpha,
  parseNativeColorAlpha,
  parseNativeColorRgb,
  parseNativeTypographyObject,
  parseNativeVisualBoundsObject,
} from '../../../src/adapters/native-typography.js';
import {
  decodeXmlEntities,
  parseXmlAttributes,
  scanBoundedXmlTree,
  validateOptionalPositive,
} from '../../../src/adapters/native-xml-scanner.js';
import type { VisualAtom } from '../../../src/core/types/atom.js';
import { renderSynthScene } from '../../kit/pixel-synth/index.js';
import { box } from './_helpers.js';

function makeAtom(id: string, x: number, y: number, w: number, h: number, extra: Partial<VisualAtom> = {}): VisualAtom {
  return {
    id,
    kind: 'control',
    subKind: 'button',
    tag: 'Button',
    label: id,
    selector: `#${id}`,
    testId: id,
    regionId: 'main',
    ancestorAtomIds: [],
    rect: box(x, y, w, h),
    ...extra,
  };
}

describe('native-bounds-evidence.ts normalization, safe-area merge, clipping, and multi-layer bounds matching', () => {
  it('normalizes logical and physical NativeCaptureMeasurements and rejects invalid shapes', () => {
    expect(normalizeNativeCaptureMeasurements(undefined, 3)).toBeUndefined();
    expect(() => normalizeNativeCaptureMeasurements([] as never, 3)).toThrow(TypeError);
    expect(() => normalizeNativeCaptureMeasurements({}, 0)).toThrow(RangeError);
    expect(() => normalizeNativeCaptureMeasurements({ units: 'rem' as never }, 3)).toThrow(RangeError);

    // Physical unit scaling (3x -> logical dp)
    const norm = normalizeNativeCaptureMeasurements(
      {
        units: 'physical',
        windowSafeAreaInsets: { top: 84, bottom: 102, left: 0, right: 0 },
        elementBounds: [
          {
            match: { testId: 'btn-1', layoutRect: box(30, 60, 120, 90) },
            visualRect: box(36, 66, 108, 78),
            hitRect: box(24, 54, 132, 102),
            source: 'pixel-refined',
          },
        ],
      },
      3,
    );
    expect(norm?.windowSafeAreaInsets).toEqual({ top: 28, bottom: 34, left: 0, right: 0 });
    expect(norm?.elementBounds?.[0].visualRect).toEqual(box(12, 22, 36, 26));
    expect(norm?.elementBounds?.[0].hitRect).toEqual(box(8, 18, 44, 34));
    expect(norm?.elementBounds?.[0].source).toBe('pixel-refined');

    // Validation failures
    expect(() =>
      normalizeNativeCaptureMeasurements({ elementBounds: [{ match: {} }] as never }, 2),
    ).toThrow(RangeError);
    expect(() =>
      normalizeNativeCaptureMeasurements({ elementBounds: [{ match: { testId: 'a' } }] }, 2),
    ).toThrow(/at least one of visualRect/);
    expect(() =>
      normalizeNativeCaptureMeasurements(
        { elementBounds: [{ match: { testId: 'a' }, visualRect: box(0, 0, 10, 10), source: 'bad' as never }] },
        2,
      ),
    ).toThrow(/source/);
  });

  it('merges mixed window-insets and accessibility-tree safe area per edge, clips bounds, and matches >32 bucketed atoms via binary search', () => {
    const merged = resolveNativeSafeArea(
      { top: 0, left: 12 },
      { source: 'accessibility-tree', insets: { top: 24, bottom: 34, right: 8 } },
    );
    expect(merged).toEqual({
      source: 'window-insets',
      insets: { top: 0, bottom: 34, left: 12, right: 8 },
      edgeSources: {
        top: 'window-insets',
        bottom: 'accessibility-tree',
        left: 'window-insets',
        right: 'accessibility-tree',
      },
    });

    const inter = intersectClipBounds({ left: 0, top: 0, right: 200, bottom: 200 }, { left: 50, top: 50, right: 300, bottom: 300 });
    expect(inter).toEqual({ left: 50, top: 50, right: 200, bottom: 200 });
    expect(intersectClipBounds({ left: 0, top: 0, right: 10, bottom: 10 }, { left: 20, top: 20, right: 30, bottom: 30 })).toBeNull();
    expect(isFullyClippedByBounds(box(250, 250, 40, 40), inter)).toBe(true);
    expect(computeClippedVisibleRect(box(60, 60, 40, 40), inter)).toBeUndefined(); // unclipped
    expect(computeClippedVisibleRect(box(180, 60, 60, 40), inter)).toEqual(box(180, 60, 20, 40));

    // >32 atoms sharing the same selector -> exercises binary-search layoutRect disambiguation
    const repeatedAtoms = Array.from({ length: 40 }, (_, i) =>
      makeAtom(`item-${i}`, 20, i * 40, 100, 32, { selector: '.row-btn', testId: undefined }),
    );
    const measurements = normalizeNativeCaptureMeasurements(
      {
        elementBounds: [
          {
            match: { selector: '.row-btn', layoutRect: box(20, 25 * 40, 100, 32) },
            visualRect: box(22, 25 * 40 + 2, 96, 28),
          },
          // Ambiguous match (no layoutRect) MUST be skipped
          {
            match: { selector: '.row-btn' },
            hitRect: box(0, 0, 10, 10),
          },
        ],
      },
      1,
    );
    const updated = applyNativeElementBounds(repeatedAtoms, measurements?.elementBounds);
    expect(updated[25].visualRect).toEqual(box(22, 1002, 96, 28));
    expect(updated[25].boundsEvidence?.visual).toBe('native-view');
    expect(updated[0].hitRect).toBeUndefined();

    // Cross-layer ambiguity: identical testId across base + overlay is skipped
    const crossLayers = applyNativeElementBoundsAcrossLayers(
      [[makeAtom('dup', 10, 10, 80, 32)], [makeAtom('dup', 10, 10, 80, 32)]],
      normalizeNativeCaptureMeasurements(
        { elementBounds: [{ match: { testId: 'dup' }, visualRect: box(12, 12, 76, 28) }] },
        1,
      )?.elementBounds,
    );
    expect(crossLayers[0][0].visualRect).toBeUndefined();
    expect(crossLayers[1][0].visualRect).toBeUndefined();
  });
});

describe('native-typography.ts, native-xml-scanner.ts, and mobile.ts multi-frame input protection', () => {
  it('parses native colors, alpha, typography objects/attrs, visual bounds, separators, and opaque sibling occlusion', () => {
    expect(parseNativeAlpha(undefined)).toBe(1);
    expect(parseNativeAlpha('0.5')).toBe(0.5);
    expect(parseNativeAlpha('1.5')).toBe(0);
    expect(parseNativeAlpha('bad')).toBe(0);

    expect(parseNativeColorAlpha('transparent')).toBe(0);
    expect(parseNativeColorAlpha('#abc')).toBe(1);
    expect(parseNativeColorAlpha('#80222222', 'argb')).toBeCloseTo(128 / 255, 3);
    expect(parseNativeColorAlpha('#222222ff', 'rgba')).toBe(1);
    expect(parseNativeColorAlpha('rgba(10, 20, 30, 0.5)')).toBe(0.5);
    expect(parseNativeColorAlpha('rgb(10 20 30 / 100%)')).toBe(1);
    expect(isExplicitlyOpaqueNativeColor('#ff112233', 'argb')).toBe(true);
    expect(isExplicitlyOpaqueNativeColor('#80112233', 'argb')).toBe(false);

    expect(parseNativeColorRgb('#f0a')).toEqual([255, 0, 170]);
    expect(parseNativeColorRgb('#01ffffff')).toBeUndefined(); // alpha <= 2 skipped
    expect(parseNativeColorRgb([10, 20, 30])).toEqual([10, 20, 30]);

    // Prototype/getter-safe typography parsing
    const getterObj = {};
    Object.defineProperty(getterObj, 'fontSize', { get: () => 16, enumerable: true });
    expect(parseNativeTypographyObject(getterObj)).toBeUndefined();
    expect(
      parseNativeTypographyObject({ fontSizePt: 28, fontWeight: 600, lineHeightPt: 36, lineCount: 2, textColor: '#112233' }, 2),
    ).toEqual({ fontSize: 14, fontWeight: 600, lineHeight: 18, lineCount: 2, textColorRgb: [17, 34, 51] });

    expect(
      parseAndroidTypographyAttrs({ 'text-size-px': '42', 'font-weight': '700', 'line-height': '20', 'dynamic-scale-locked': 'true' }, 3),
    ).toEqual({ fontSize: 14, fontWeight: 700, lineHeight: 20, dynamicScaleLocked: true });

    expect(parseNativeVisualBoundsObject({ x: 20, y: 40, width: 100, height: 60 }, 2)).toEqual(box(10, 20, 50, 30));
    expect(parseNativeVisualBoundsObject({ left: 10, top: 10, right: 10, bottom: 20 })).toBeUndefined();

    expect(isThinNativeSeparator(box(0, 100, 200, 1), false)).toBe(true);
    expect(isThinNativeSeparator(box(0, 100, 200, 1), true)).toBe(false);

    expect(isOccludedByLaterOpaqueSibling(box(10, 10, 100, 100), [box(10, 10, 95, 100)])).toBe(false); // 95% < 99%
    expect(isOccludedByLaterOpaqueSibling(box(10, 10, 100, 100), [box(10, 10, 100, 100)])).toBe(true);

    const occIdx = findOccludedSiblingIndices([
      { rect: box(10, 10, 100, 40), opaque: true, visible: true, drawOrder: 0 },
      { rect: box(10, 10, 100, 40), opaque: false, visible: true, drawOrder: 1 }, // translucent does not occlude
      { rect: box(10, 10, 100, 40), opaque: true, visible: true, drawOrder: 2 }, // occludes index 0 and 1
    ]);
    expect([...occIdx].sort()).toEqual([0, 1]);

    const collector = new NativeTypographyCollector();
    collector.push({
      typography: { fontSize: 14, fontWeight: 500, lineHeight: 20 },
      source: 'native-bridge',
      unit: 'sp',
      rect: box(10, 10, 120, 20),
      selector: '#lbl',
      label: 'Settings Title',
      tag: 'TextView',
    });
    expect(collector.samples).toHaveLength(1);
    expect(collector.samples[0].script).toBe('latin');
  });

  it('scans bounded XML trees safely (entities, comments, PI, declarations, caps, and malformed rejection)', () => {
    expect(validateOptionalPositive('x', 5, 1, 10)).toBe(5);
    expect(() => validateOptionalPositive('x', 0, 1, 10)).toThrow(RangeError);
    expect(decodeXmlEntities('&lt;&gt;&amp;&quot;&apos;&#65;&#x42;')).toBe('<>&"\'AB');
    expect(parseXmlAttributes(`a="1&amp;2" b='ok'`)).toEqual({ a: '1&2', b: 'ok' });

    const tree = scanBoundedXmlTree(
      `<?xml version="1.0"?><!DOCTYPE x><!-- note --><hierarchy><node id="1"><node id="2"/></node></hierarchy>`,
      { label: 'Test', wrapperTags: new Set(['hierarchy']), acceptTag: (t) => t === 'node' },
    );
    expect(tree).toHaveLength(1);
    expect(tree[0].children).toHaveLength(1);

    expect(() => scanBoundedXmlTree('<node><other/></node>', { label: 'Test', maxBytes: 5 })).toThrow(RangeError);
    expect(() => scanBoundedXmlTree('<!-- unclosed', { label: 'Test' })).toThrow(/unterminated comment/);
    expect(() => scanBoundedXmlTree('<node></wrong>', { label: 'Test' })).toThrow(/mismatched closing/);
    expect(() => scanBoundedXmlTree('<node>', { label: 'Test' })).toThrow(/unclosed tag/);
    expect(() => scanBoundedXmlTree('</orphan>', { label: 'Test' })).toThrow(/unexpected closing/);
  });

  it('runs scanMobileTarget across multi-frame extraLayers and protects later frame input paths from overwrite', async () => {
    await expect(
      scanMobileTarget({
        platform: 'android',
        extraLayers: [{ treePath: '', label: 'Menu', kind: 'dropdown' }],
      }),
    ).rejects.toThrow(RangeError);
    await expect(
      scanMobileTarget({
        platform: 'android',
        extraLayers: [{ treePath: '/tmp/x.xml', label: 'Menu', kind: 'bad-kind' as never }],
      }),
    ).rejects.toThrow(RangeError);

    const dir = await mkdtemp(join(tmpdir(), 'w4-mobile-scan-'));
    try {
      const baseXml = join(dir, 'base.xml');
      const extraXml = join(dir, 'dropdown.xml');
      const pngPath = join(dir, 'screen.png');
      const outDir = join(dir, 'out');
      const xmlDoc = (btnText: string) => `<?xml version="1.0" encoding="UTF-8"?>
<hierarchy rotation="0">
  <node class="android.widget.FrameLayout" package="com.demo.scan" bounds="[0,0][1080,1920]">
    <node class="android.widget.Button" text="${btnText}" clickable="true" bounds="[60,200][360,344]" />
  </node>
</hierarchy>`;
      await writeFile(baseXml, xmlDoc('BaseBtn'), 'utf8');
      await writeFile(extraXml, xmlDoc('ExtraOption'), 'utf8');
      const pngBytes = renderSynthScene({
        width: 1080,
        height: 1920,
        background: [248, 250, 252, 1],
        ssaaFactor: 1,
        boxes: [],
        glyphs: [],
      }).png;
      await writeFile(pngPath, pngBytes);

      const scanRes = await scanMobileTarget({
        platform: 'android',
        treePath: baseXml,
        screenshotPath: pngPath,
        density: 3,
        outDir,
        captureScreenshots: 'never',
        extraLayers: [
          {
            treePath: extraXml,
            screenshotPath: pngPath,
            label: 'Filter Dropdown',
            kind: 'dropdown',
            triggerRect: box(20, 66, 100, 48),
          },
        ],
      });
      expect(scanRes.results).toHaveLength(2);
      expect(scanRes.results[0].layer?.kind).toBe('base');
      expect(scanRes.results[1].layer?.kind).toBe('dropdown');
      expect(scanRes.reportJsonPath).toBe(join(outDir, 'report.json'));
      // Verify extra frame input tree file remained completely intact
      expect(await readFile(extraXml, 'utf8')).toContain('ExtraOption');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('enforces NativeTypographyCollector exact 512 cap, CJK/mixed/other script detection, color/alpha edge parsers, and XML scanner caps', () => {
    // Numeric weight bounds (100..1000), scale division, textColorHex/Rgb, fontScale, dynamicScaleLocked
    expect(
      parseNativeTypographyObject({
        fontSize: 16,
        fontWeight: 700,
        lineHeight: 24,
        textColorHex: '#112233',
        lineCount: 2,
        firstLineBaseline: 14,
        fontScale: 1.25,
        dynamicScaleLocked: true,
      }),
    ).toEqual({
      fontSize: 16,
      fontWeight: 700,
      lineHeight: 24,
      textColorRgb: [17, 34, 51],
      lineCount: 2,
      firstLineBaseline: 14,
      fontScale: 1.25,
      dynamicScaleLocked: true,
    });
    expect(parseNativeTypographyObject({ fontSize: 14, fontWeight: 50 })?.fontWeight).toBeUndefined();
    expect(parseNativeTypographyObject({ fontSize: 14, fontWeight: 1001 })?.fontWeight).toBeUndefined();
    expect(parseNativeTypographyObject({ fontSize: 0.49 })).toBeUndefined();
    expect(parseNativeTypographyObject({ fontSize: Number.NaN })).toBeUndefined();

    expect(
      parseAndroidTypographyAttrs(
        { 'font-size': '15', 'font-weight': '600', 'line-height': '22', 'text-color': '#112233', 'line-count': '3' },
        3,
      ),
    ).toEqual({
      fontSize: 15,
      fontWeight: 600,
      lineHeight: 22,
      textColorRgb: [17, 34, 51],
      lineCount: 3,
    });
    expect(parseAndroidTypographyAttrs({ 'text-size-px': '42' }, 3)?.fontSize).toBe(14);
    expect(parseAndroidTypographyAttrs({}, 3)).toBeUndefined();

    expect(parseNativeAlpha(undefined)).toBe(1);
    expect(parseNativeAlpha('0.5')).toBe(0.5);
    expect(parseNativeAlpha('1')).toBe(1);
    expect(parseNativeAlpha('0')).toBe(0);
    expect(parseNativeAlpha('invalid')).toBe(0);
    expect(parseNativeAlpha('1.5')).toBe(0);
    expect(parseNativeColorAlpha('#80FFFFFF')).toBeCloseTo(128 / 255, 2);
    expect(parseNativeColorAlpha('#FFFFFFFF')).toBe(1);
    expect(parseNativeColorAlpha('#00FFFFFF')).toBe(0);
    expect(parseNativeColorRgb('#112233')).toEqual([17, 34, 51]);
    expect(parseNativeColorRgb('#FF112233')).toEqual([17, 34, 51]);
    expect(isExplicitlyOpaqueNativeColor('#FF000000')).toBe(true);
    expect(isExplicitlyOpaqueNativeColor('#80000000')).toBe(false);
    expect(isThinNativeSeparator(box(0, 100, 360, 1), false)).toBe(true);
    expect(isThinNativeSeparator(box(0, 100, 360, 1), true)).toBe(false);
    expect(isThinNativeSeparator(box(0, 100, 360, 8), false)).toBe(false);
    expect(parseNativeVisualBoundsObject({ left: 10, top: 20, width: 100, height: 40 })).toEqual(box(10, 20, 100, 40));
    expect(parseNativeVisualBoundsObject({ left: 10, top: 20, width: 0, height: 40 })).toBeUndefined();

    // NativeTypographyCollector: CJK / mixed / other script classification + exact 512 sample cap
    const col = new NativeTypographyCollector();
    col.push({
      typography: { fontSize: 14 },
      source: 'native-bridge',
      unit: 'pt',
      rect: box(10, 10, 120, 20),
      selector: '#cjk',
      label: '系统设置菜单',
      tag: 'UILabel',
    });
    col.push({
      typography: { fontSize: 14 },
      source: 'native-bridge',
      unit: 'pt',
      rect: box(10, 40, 120, 20),
      selector: '#mixed',
      label: '设置 Settings',
      tag: 'UILabel',
    });
    col.push({
      typography: { fontSize: 14 },
      source: 'native-bridge',
      unit: 'pt',
      rect: box(10, 70, 120, 20),
      selector: '#num',
      label: '12345',
      tag: 'UILabel',
    });
    expect(col.samples.map((s) => s.script)).toEqual(['cjk', 'mixed', 'other']);
    expect(col.truncated).toBe(false);
    for (let i = 3; i < 520; i++) {
      col.push({
        typography: { fontSize: 14 },
        source: 'native-bridge',
        unit: 'pt',
        rect: box(10, i, 80, 16),
        selector: `#s-${i}`,
        label: `Label ${i}`,
        tag: 'UILabel',
      });
    }
    expect(col.samples).toHaveLength(512);
    expect(col.truncated).toBe(true);

    // Bounded XML scanner maxDepth & maxNodes caps + inclusive validateOptionalPositive boundaries
    expect(validateOptionalPositive('v', 1, 1, 10)).toBe(1);
    expect(validateOptionalPositive('v', 10, 1, 10)).toBe(10);
    expect(validateOptionalPositive('v', undefined, 1, 10)).toBeUndefined();
    expect(() => validateOptionalPositive('v', 11, 1, 10)).toThrow(RangeError);

    const deepXml = '<node><node><node><node/></node></node></node>';
    const depthPruned = scanBoundedXmlTree(deepXml, { label: 'DepthCap', acceptTag: (t) => t === 'node', maxDepth: 2 });
    expect(depthPruned).toHaveLength(1);
    expect(depthPruned[0].children).toHaveLength(1);
    expect(depthPruned[0].children[0].children).toHaveLength(0);

    const nodeCapped = scanBoundedXmlTree('<hierarchy><node/><node/><node/></hierarchy>', {
      label: 'NodeCap',
      wrapperTags: new Set(['hierarchy']),
      acceptTag: (t) => t === 'node',
      maxNodes: 2,
    });
    expect(nodeCapped).toHaveLength(2);

    // Native bounds clipping utilities edge cases
    const clipped = computeClippedVisibleRect(box(0, 0, 100, 100), box(20, 30, 50, 40));
    expect(clipped).toEqual(box(20, 30, 50, 40));
    expect(isFullyClippedByBounds(box(0, 0, 50, 50), box(60, 60, 40, 40))).toBe(true);
    expect(intersectClipBounds(box(0, 0, 100, 100), box(50, 50, 100, 100))).toEqual({
      left: 50,
      top: 50,
      right: 100,
      bottom: 100,
    });
    expect(intersectClipBounds(box(0, 0, 40, 40), box(50, 50, 40, 40))).toBeNull();
  });
});
