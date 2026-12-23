import { existsSync, readFileSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseAndroidLayersFromXml } from '../src/adapters/android/layers.js';
import { parseIosLayersFromTree } from '../src/adapters/ios/layers.js';
import { scanMobileTarget } from '../src/adapters/mobile.js';
import { scanUrls } from '../src/adapters/web/browser.js';
import { analyzeLayerAnchorRules } from '../src/core/layer-rules.js';
import { drawRedlineOnPixelImage } from '../src/core/offscreen-redline.js';
import { analyzeAtomsAndOptical } from '../src/core/pipeline.js';
import { createPixelImage, encodePng } from '../src/core/png-codec.js';
import { buildOverlayDto } from '../src/core/rails/overlay-dto.js';
import type { LayerKind } from '../src/core/types/base.js';
import type { BoxRect } from '../src/core/types/bounds.js';
import type { PageScanResult } from '../src/core/types/scan.js';
import type { LayerMeta } from '../src/core/types/scope.js';
import { handleMcpJsonRpc } from '../src/interfaces/mcp/handlers.js';
import { buildHtmlReport } from '../src/report/html-report.js';

function box(left: number, top: number, width: number, height: number): BoxRect {
  return {
    left,
    top,
    right: left + width,
    bottom: top + height,
    width,
    height,
    midX: left + width / 2,
    midY: top + height / 2,
  };
}

function makeLayer(
  kind: LayerKind,
  surfaceRect: BoxRect,
  triggerRect?: BoxRect,
  label = '城市选择',
): LayerMeta {
  return {
    id: 'layer-1',
    kind,
    label,
    index: 1,
    anchor: {
      surfaceRect,
      triggerRect,
      triggerLabel: '触发按钮',
      triggerSelector: '#trigger',
    },
  };
}

describe('analyzeLayerAnchorRules: cross-layer popover/dropdown/viewport rules', () => {
  const vp = { width: 1280, height: 800 };

  it('produces zero findings for a cleanly aligned dropdown with healthy breathing gap inside viewport', () => {
    const trigger = box(100, 100, 200, 36); // bottom = 136
    const surface = box(101, 142, 240, 180); // left diff = +1 (<=1.5), gap = 6 (in [1, 24])
    const res = analyzeLayerAnchorRules(makeLayer('dropdown', surface, trigger), vp, 'px');
    expect(res.findings).toHaveLength(0);
  });

  it('also accepts right-aligned or center-aligned anchored popovers with zero findings', () => {
    const trigger = box(300, 100, 120, 36); // right = 420, midX = 360
    const rightAligned = box(180, 142, 240, 160); // right = 420
    const centerAligned = box(260, 142, 200, 160); // midX = 360

    expect(
      analyzeLayerAnchorRules(makeLayer('menu', rightAligned, trigger), vp, 'px').findings,
    ).toHaveLength(0);
    expect(
      analyzeLayerAnchorRules(makeLayer('popover', centerAligned, trigger), vp, 'px').findings,
    ).toHaveLength(0);
  });

  it('detects near-miss popover-anchor-misalign (warn at 2..3.9px, error at 4..16px) and ignores intentional >16px offsets', () => {
    const trigger = box(200, 100, 180, 36);

    const warnSurf = box(197, 142, 220, 160); // left diff = -3px -> warn
    const warnRes = analyzeLayerAnchorRules(makeLayer('dropdown', warnSurf, trigger), vp, 'px');
    expect(warnRes.findings).toHaveLength(1);
    expect(warnRes.findings[0].rule).toBe('popover-anchor-misalign');
    expect(warnRes.findings[0].severity).toBe('warn');
    expect(warnRes.findings[0].axis).toBe('x');
    expect(warnRes.findings[0].deltaPx).toBe(-3);

    const errSurf = box(206, 142, 220, 160); // left diff = +6px -> error
    const errRes = analyzeLayerAnchorRules(makeLayer('dropdown', errSurf, trigger), vp, 'px');
    expect(errRes.findings).toHaveLength(1);
    expect(errRes.findings[0].rule).toBe('popover-anchor-misalign');
    expect(errRes.findings[0].severity).toBe('error');
    expect(errRes.findings[0].deltaPx).toBe(6);

    // Intentional 40px offset (>16px on all 3 edges) must NOT be flagged
    const wideOffsetSurf = box(240, 142, 300, 160); // left=+40, right=+160, center=+100
    const wideRes = analyzeLayerAnchorRules(makeLayer('popover', wideOffsetSurf, trigger), vp, 'px');
    expect(wideRes.findings).toHaveLength(0);
  });

  it('supports side-opened (left/right) popovers checking vertical alignment (top/bottom/midY)', () => {
    const trigger = box(200, 200, 100, 36); // right = 300, top = 200, bottom = 236
    const alignedSide = box(308, 200, 180, 120); // gap = 8px, top aligned
    expect(
      analyzeLayerAnchorRules(makeLayer('popover', alignedSide, trigger), vp, 'px').findings,
    ).toHaveLength(0);

    const driftedSide = box(308, 205, 180, 120); // top diff = +5px -> error on Y axis
    const res = analyzeLayerAnchorRules(makeLayer('popover', driftedSide, trigger), vp, 'px');
    expect(res.findings).toHaveLength(1);
    expect(res.findings[0].rule).toBe('popover-anchor-misalign');
    expect(res.findings[0].axis).toBe('y');
    expect(res.findings[0].severity).toBe('error');
    expect(res.findings[0].deltaPx).toBe(5);
  });

  it('detects popover-anchor-gap: trigger occlusion (error), flush-stuck (<1px warn), excessive gap (25..80px warn), and ignores >80px', () => {
    const trigger = box(100, 100, 180, 36); // bottom = 136

    // 1. Overlapping/occluding trigger -> error
    const overlapping = box(100, 120, 180, 160); // overlapH = 16px, overlapW = 180px
    const ovRes = analyzeLayerAnchorRules(makeLayer('dropdown', overlapping, trigger), vp, 'px');
    const ovFinding = ovRes.findings.find((f) => f.rule === 'popover-anchor-gap');
    expect(ovFinding?.severity).toBe('error');
    expect(ovFinding?.spacingMetrics?.kind).toBe('overlap');

    // 2. Flush-stuck (gap = 0 < 1px) -> warn
    const flush = box(100, 136, 180, 160);
    const flushRes = analyzeLayerAnchorRules(makeLayer('dropdown', flush, trigger), vp, 'px');
    const flushFinding = flushRes.findings.find((f) => f.rule === 'popover-anchor-gap');
    expect(flushFinding?.severity).toBe('warn');
    expect(flushFinding?.spacingMetrics?.kind).toBe('gap');
    expect(flushFinding?.spacingMetrics?.measuredPx).toBe(0);

    // 3. Detached too far (gap = 36 > 24 and <= 80) -> warn
    const far = box(100, 172, 180, 160);
    const farRes = analyzeLayerAnchorRules(makeLayer('menu', far, trigger), vp, 'px');
    const farFinding = farRes.findings.find((f) => f.rule === 'popover-anchor-gap');
    expect(farFinding?.severity).toBe('warn');
    expect(farFinding?.spacingMetrics?.measuredPx).toBe(36);

    // 4. Distant floating panel (gap = 120 > 80) -> ignored
    const distant = box(100, 256, 180, 160);
    const distantRes = analyzeLayerAnchorRules(makeLayer('popover', distant, trigger), vp, 'px');
    expect(distantRes.findings.filter((f) => f.rule === 'popover-anchor-gap')).toHaveLength(0);
  });

  it('detects popover-viewport-overflow across all four viewport edges and respects overflowTolerancePx', () => {
    const cases: Array<{ dir: 'left' | 'top' | 'right' | 'bottom'; rect: BoxRect; expected: number }> = [
      { dir: 'left', rect: box(-12, 100, 200, 150), expected: 12 },
      { dir: 'top', rect: box(100, -8, 200, 150), expected: 8 },
      { dir: 'right', rect: box(1120, 100, 200, 150), expected: 40 },
      { dir: 'bottom', rect: box(100, 700, 200, 150), expected: 50 },
    ];

    for (const c of cases) {
      const res = analyzeLayerAnchorRules(makeLayer('dialog', c.rect), vp, 'px');
      expect(res.findings).toHaveLength(1);
      expect(res.findings[0].rule).toBe('popover-viewport-overflow');
      expect(res.findings[0].severity).toBe('error');
      expect(res.findings[0].deltaPx).toBe(c.expected);
      expect(res.findings[0].spacingMetrics?.direction).toBe(c.dir);
    }

    // Within 1.5px tolerance -> no finding
    const slight = box(1081, 100, 200, 150); // right = 1281 (1px overflow <= 1.5)
    expect(analyzeLayerAnchorRules(makeLayer('dialog', slight), vp, 'px').findings).toHaveLength(0);
  });

  it('never emits anchor misalign or anchor gap for dialog, drawer, sheet, or tab-panel while still checking viewport overflow', () => {
    const trigger = box(100, 100, 120, 36);
    const nonAnchoredKinds: LayerKind[] = ['dialog', 'drawer', 'sheet', 'tab-panel'];

    for (const kind of nonAnchoredKinds) {
      // Positioned 5px off left & overlapping trigger, but inside viewport -> 0 findings!
      const insideSurf = box(105, 110, 400, 300);
      const insideRes = analyzeLayerAnchorRules(makeLayer(kind, insideSurf, trigger), vp, 'px');
      expect(insideRes.findings).toHaveLength(0);

      // Extending past viewport right edge -> still catches popover-viewport-overflow!
      const overflowSurf = box(1000, 110, 320, 300);
      const ovRes = analyzeLayerAnchorRules(makeLayer(kind, overflowSurf, trigger), vp, 'px');
      expect(ovRes.findings.map((f) => f.rule)).toEqual(['popover-viewport-overflow']);
    }
  });

  it('rejects NaN, Infinity, negative, and out-of-range options/rects/maxLayersPerPage with RangeError', async () => {
    const trigger = box(100, 100, 120, 36);
    const surface = box(100, 142, 200, 120);

    expect(() =>
      analyzeLayerAnchorRules(makeLayer('dropdown', surface, trigger), vp, 'px', {
        alignTolerancePx: Number.NaN,
      }),
    ).toThrow(RangeError);
    expect(() =>
      analyzeLayerAnchorRules(makeLayer('dropdown', surface, trigger), vp, 'px', {
        maxAlignDriftPx: Number.POSITIVE_INFINITY,
      }),
    ).toThrow(RangeError);
    expect(() =>
      analyzeLayerAnchorRules(makeLayer('dropdown', surface, trigger), vp, 'px', {
        minAnchorGapPx: -2,
      }),
    ).toThrow(RangeError);
    expect(() =>
      analyzeLayerAnchorRules(makeLayer('dropdown', surface, trigger), vp, 'px', {
        maxAnchorGapPx: 120,
      }),
    ).toThrow(RangeError);
    expect(() =>
      analyzeLayerAnchorRules(
        makeLayer('dropdown', surface, { ...trigger, left: Number.NaN }),
        vp,
        'px',
      ),
    ).toThrow(RangeError);
    expect(() =>
      analyzeLayerAnchorRules(
        { id: 'bad', kind: 'dropdown', label: 'bad', index: -1, anchor: { surfaceRect: surface } },
        vp,
        'px',
      ),
    ).toThrow(RangeError);

    await expect(
      scanUrls({
        urls: ['http://127.0.0.1:1/'],
        exploreLayers: true,
        maxLayersPerPage: 25,
      }),
    ).rejects.toThrow(RangeError);

    await expect(
      scanUrls({
        urls: ['http://127.0.0.1:1/'],
        exploreLayers: true,
        maxLayersPerPage: Number.NaN,
      }),
    ).rejects.toThrow(RangeError);

    // P2-7: Geometrically inconsistent BoxRect & invalid LayerMeta fields must throw RangeError
    expect(() =>
      analyzeLayerAnchorRules(
        makeLayer('dropdown', { ...surface, width: surface.width + 10 }, trigger),
        vp,
        'px',
      ),
    ).toThrow(RangeError);
    expect(() =>
      analyzeLayerAnchorRules(
        makeLayer('dropdown', { ...surface, midX: surface.midX + 5 }, trigger),
        vp,
        'px',
      ),
    ).toThrow(RangeError);
    expect(() =>
      analyzeLayerAnchorRules(
        { id: '   ', kind: 'dropdown', label: 'bad', index: 1, anchor: { surfaceRect: surface } },
        vp,
        'px',
      ),
    ).toThrow(RangeError);
    expect(() =>
      analyzeLayerAnchorRules(
        { id: 'layer-1', kind: 'dropdown', label: '', index: 1, anchor: { surfaceRect: surface } },
        vp,
        'px',
      ),
    ).toThrow(RangeError);
    expect(() =>
      analyzeLayerAnchorRules(
        {
          id: 'layer-1',
          kind: 'unknown-layer' as unknown as LayerKind,
          label: 'bad',
          index: 1,
          anchor: { surfaceRect: surface },
        },
        vp,
        'px',
      ),
    ).toThrow(RangeError);

    // P2-9: Runtime validation for exploreLayers & layerInteractions
    await expect(
      scanUrls({
        urls: ['http://127.0.0.1:1/'],
        exploreLayers: 'yes' as unknown as boolean,
      }),
    ).rejects.toThrow(TypeError);
    await expect(
      scanUrls({
        urls: ['http://127.0.0.1:1/'],
        layerInteractions: 'not-an-array' as unknown as never[],
      }),
    ).rejects.toThrow(TypeError);
    await expect(
      scanUrls({
        urls: ['http://127.0.0.1:1/'],
        layerInteractions: [{ label: 'valid', triggerSelector: '#btn', surfaceSelector: '   ' }],
      }),
    ).rejects.toThrow(RangeError);
    await expect(
      scanUrls({
        urls: ['http://127.0.0.1:1/'],
        layerInteractions: [{ label: 'valid', triggerSelector: '#btn', closeKey: '' }],
      }),
    ).rejects.toThrow(RangeError);
    await expect(
      scanUrls({
        urls: ['http://127.0.0.1:1/'],
        layerInteractions: Array.from({ length: 21 }, (_, idx) => ({
          label: `step-${idx}`,
          triggerSelector: `#btn-${idx}`,
        })),
      }),
    ).rejects.toThrow(RangeError);

    // P3-10: Unclosed Android & iOS XML at EOF must throw malformed XML error
    expect(() =>
      parseAndroidLayersFromXml(
        `<hierarchy><node class="android.widget.FrameLayout" bounds="[0,0][1080,2400]">`,
      ),
    ).toThrow(/unclosed tag/i);
    expect(() =>
      parseIosLayersFromTree(
        `<AppiumAUT><XCUIElementTypeApplication x="0" y="0" width="393" height="852"><XCUIElementTypeButton x="20" y="100" width="100" height="44">`,
      ),
    ).toThrow(/unclosed tag/i);

    const mcpBad = await handleMcpJsonRpc({
      jsonrpc: '2.0',
      id: 99,
      method: 'tools/call',
      params: {
        name: 'layout_probe_scan',
        arguments: {
          urls: ['http://127.0.0.1:1/'],
          exploreLayers: true,
          maxLayersPerPage: 0,
        },
      },
    });
    expect((mcpBad?.error as { message: string }).message).toContain('maxLayersPerPage');
  });

  it('renders offscreen redline PNG and HTML report layer badge with strict XSS escaping', () => {
    const trigger = box(80, 60, 140, 32);
    const surface = box(86, 92, 220, 120); // +6px misalign, 0px flush gap
    const layer = makeLayer('dropdown', surface, trigger, '城市<script>alert(1)</script>');
    const analysis = analyzeAtomsAndOptical({
      atoms: [],
      viewport: { width: 400, height: 300 },
      layer,
    });
    expect(analysis.findings.map((f) => f.rule)).toContain('popover-anchor-misalign');
    expect(analysis.findings.map((f) => f.rule)).toContain('popover-anchor-gap');

    const img = createPixelImage(400, 300, [255, 255, 255, 255]);
    const dto = buildOverlayDto(analysis, undefined, 'px', layer);
    const painted = drawRedlineOnPixelImage(img, dto, { scaleFactor: 1, showHud: true });
    expect(encodePng(painted).byteLength).toBeGreaterThan(100);

    const pageRes: PageScanResult = {
      url: 'http://127.0.0.1:4173/',
      title: 'Layer Demo',
      platform: 'web',
      unit: 'px',
      layer: {
        ...layer,
        kind: '<img src=x onerror=alert(1)>' as unknown as LayerKind,
      },
      viewport: { id: '13inch', label: '13 寸', width: 400, height: 300 },
      analysis,
      scannedAt: '2026-11-29T00:00:00Z',
    };
    const html = buildHtmlReport([pageRes]);
    expect(html).toContain('class="layer-badge layer-overlay"');
    expect(html).not.toContain('<script>alert(1)</script>');
    expect(html).not.toContain('<img src=x');
  });
});

describe('Android & iOS multi-layer isolation & mobile multi-frame merging', () => {
  const ANDROID_MULTI_WINDOW_XML = `<?xml version='1.0' encoding='UTF-8' standalone='yes' ?>
<hierarchy rotation="0">
  <node index="0" class="android.widget.FrameLayout" package="com.demo.app" bounds="[0,0][1080,2400]" visible-to-user="true">
    <node index="0" class="android.widget.Button" text="城市选择" resource-id="com.demo.app:id/city_btn" clickable="true" bounds="[60,300][540,444]" visible-to-user="true" />
    <node index="1" class="android.widget.Button" text="底层按钮A" resource-id="com.demo.app:id/base_a" clickable="true" bounds="[60,480][540,624]" visible-to-user="true" />
    <node index="2" class="android.widget.Button" text="底层按钮B" resource-id="com.demo.app:id/base_b" clickable="true" bounds="[60,660][540,804]" visible-to-user="true" />
  </node>
  <node index="1" class="android.widget.PopupWindow$PopupDecorView" package="com.demo.app" content-desc="城市下拉列表" bounds="[60,456][540,900]" visible-to-user="true">
    <node index="0" class="android.widget.DropDownListView" bounds="[60,456][540,900]" visible-to-user="true">
      <node index="0" class="android.widget.CheckedTextView" text="北京" bounds="[72,468][528,600]" visible-to-user="true" />
      <node index="1" class="android.widget.CheckedTextView" text="上海" bounds="[72,612][528,744]" visible-to-user="true" />
      <node index="2" class="android.widget.CheckedTextView" text="深圳" bounds="[72,756][528,888]" visible-to-user="true" />
    </node>
  </node>
</hierarchy>`;

  const IOS_POPOVER_TREE = {
    type: 'XCUIElementTypeApplication',
    name: 'DemoApp',
    rect: { x: 0, y: 0, width: 393, height: 852 },
    children: [
      {
        type: 'XCUIElementTypeButton',
        name: 'triggerBtn',
        label: '筛选菜单',
        enabled: true,
        rect: { x: 24, y: 120, width: 160, height: 44 },
      },
      {
        type: 'XCUIElementTypeButton',
        name: 'baseUnderlyingBtn',
        label: '底层操作',
        enabled: true,
        rect: { x: 24, y: 180, width: 160, height: 44 },
      },
      {
        type: 'XCUIElementTypePopover',
        name: 'FilterPopover',
        label: '筛选浮层',
        rect: { x: 24, y: 170, width: 180, height: 160 },
        children: [
          {
            type: 'XCUIElementTypeMenuItem',
            name: 'opt1',
            label: '全部状态',
            rect: { x: 32, y: 178, width: 164, height: 44 },
          },
          {
            type: 'XCUIElementTypeMenuItem',
            name: 'opt2',
            label: '仅看异常',
            rect: { x: 32, y: 230, width: 164, height: 44 },
          },
        ],
      },
    ],
  };

  it('splits Android PopupWindow/DropDownListView into isolated layers with zero cross-layer element-overlap', () => {
    const layers = parseAndroidLayersFromXml(ANDROID_MULTI_WINDOW_XML, { density: 3 });
    expect(layers).toHaveLength(2);
    expect(layers[0].layer.kind).toBe('base');
    expect(layers[0].atoms.map((a) => a.text)).toEqual(['城市选择', '底层按钮A', '底层按钮B']);
    expect(layers[1].layer.kind).toBe('dropdown');
    expect(layers[1].layer.anchor?.surfaceRect).toBeDefined();
    expect(layers[1].atoms.map((a) => a.text)).toEqual(['北京', '上海', '深圳']);

    // Neither isolated layer emits a false-positive element-overlap despite geometric overlap between windows
    for (const l of layers) {
      const analysis = analyzeAtomsAndOptical({
        atoms: l.atoms,
        viewport: l.viewport,
        platform: 'android',
        unit: 'dp',
        layer: l.layer,
      });
      expect(analysis.findings.filter((f) => f.rule === 'element-overlap')).toHaveLength(0);
    }
  });

  it('splits iOS XCUIElementTypePopover/Menu into isolated layers with zero cross-layer element-overlap', () => {
    const layers = parseIosLayersFromTree(IOS_POPOVER_TREE);
    expect(layers).toHaveLength(2);
    expect(layers[0].layer.kind).toBe('base');
    expect(layers[0].atoms.map((a) => a.text)).toEqual(['筛选菜单', '底层操作']);
    expect(layers[1].layer.kind).toBe('popover');
    expect(layers[1].layer.anchor?.surfaceRect).toEqual(box(24, 170, 180, 160));
    expect(layers[1].atoms.map((a) => a.text)).toEqual(['全部状态', '仅看异常']);

    for (const l of layers) {
      const analysis = analyzeAtomsAndOptical({
        atoms: l.atoms,
        viewport: l.viewport,
        platform: 'ios',
        unit: 'pt',
        layer: l.layer,
      });
      expect(analysis.findings.filter((f) => f.rule === 'element-overlap')).toHaveLength(0);
    }
  });

  it('supports scanMobileTarget splitDetectedLayers and extraLayers merged into one report', async () => {
    const tmp = await mkdtemp(resolve(tmpdir(), 'lrp-mobile-layers-'));
    try {
      const basePath = resolve(tmp, 'base.xml');
      const popupPath = resolve(tmp, 'popup.xml');
      const outDir = resolve(tmp, 'out');
      await writeFile(basePath, ANDROID_MULTI_WINDOW_XML, 'utf8');
      await writeFile(
        popupPath,
        `<?xml version='1.0' encoding='UTF-8' standalone='yes' ?>
<hierarchy rotation="0">
  <node index="0" class="android.widget.PopupWindow$PopupDecorView" package="com.demo.app" bounds="[78,456][558,900]" visible-to-user="true">
    <node index="0" class="android.widget.CheckedTextView" text="杭州" bounds="[90,468][546,600]" visible-to-user="true" />
  </node>
</hierarchy>`,
        'utf8',
      );

      const { results, reportHtmlPath } = await scanMobileTarget({
        platform: 'android',
        treePath: basePath,
        density: 3,
        outDir,
        splitDetectedLayers: true,
        extraLayers: [
          {
            treePath: popupPath,
            label: '离线城市下拉',
            kind: 'dropdown',
            triggerRect: box(20, 100, 160, 48), // popup left = 78/3 = 26 -> +6dp drift vs trigger left 20
          },
        ],
      });

      // Base + detected popup from base.xml + extraLayer = 3 isolated layers
      expect(results).toHaveLength(3);
      expect(results[0].layer?.kind).toBe('base');
      expect(results[1].layer?.kind).toBe('dropdown');
      expect(results[2].layer?.kind).toBe('dropdown');
      expect(results[2].analysis.findings.map((f) => f.rule)).toContain('popover-anchor-misalign');
      expect(reportHtmlPath && existsSync(reportHtmlPath)).toBe(true);
      const html = readFileSync(reportHtmlPath!, 'utf8');
      expect(html).toContain('离线城市下拉');
    } finally {
      await rm(tmp, { recursive: true, force: true });
    }
  });

  it('splits nested Android & iOS overlays into 3 disjoint layers (base + outer + inner) with zero duplicate atoms', () => {
    const ANDROID_NESTED_XML = `<?xml version='1.0' encoding='UTF-8' ?>
<hierarchy rotation="0">
  <node index="0" class="android.widget.FrameLayout" package="com.demo.app" bounds="[0,0][1080,2400]" visible-to-user="true">
    <node index="0" class="android.widget.Button" text="主页按钮" bounds="[60,300][420,444]" visible-to-user="true" clickable="true" />
    <node index="1" class="androidx.appcompat.app.AlertDialog" content-desc="外层弹窗" bounds="[90,480][990,1800]" visible-to-user="true">
      <node index="0" class="android.widget.Button" text="弹窗按钮" bounds="[150,540][510,684]" visible-to-user="true" clickable="true" />
      <node index="1" class="android.widget.DropDownListView" content-desc="内层下拉" bounds="[150,720][690,1140]" visible-to-user="true">
        <node index="0" class="android.widget.CheckedTextView" text="内层选项一" bounds="[162,732][678,864]" visible-to-user="true" />
        <node index="1" class="android.widget.CheckedTextView" text="内层选项二" bounds="[162,876][678,1008]" visible-to-user="true" />
      </node>
    </node>
  </node>
</hierarchy>`;

    const androidLayers = parseAndroidLayersFromXml(ANDROID_NESTED_XML, { density: 3 });
    expect(androidLayers).toHaveLength(3);
    expect(androidLayers.map((l) => l.layer.kind)).toEqual(['base', 'dialog', 'dropdown']);
    expect(androidLayers[0].atoms.map((a) => a.text)).toEqual(['主页按钮']);
    expect(androidLayers[1].atoms.map((a) => a.text)).toEqual(['弹窗按钮']);
    expect(androidLayers[2].atoms.map((a) => a.text)).toEqual(['内层选项一', '内层选项二']);

    const IOS_NESTED_TREE = {
      type: 'XCUIElementTypeApplication',
      name: 'DemoApp',
      rect: { x: 0, y: 0, width: 393, height: 852 },
      children: [
        {
          type: 'XCUIElementTypeButton',
          name: 'baseBtn',
          label: '主页按钮',
          enabled: true,
          rect: { x: 20, y: 120, width: 140, height: 44 },
        },
        {
          type: 'XCUIElementTypeSheet',
          name: 'OuterSheet',
          label: '外层底部抽屉',
          rect: { x: 0, y: 360, width: 393, height: 492 },
          children: [
            {
              type: 'XCUIElementTypeButton',
              name: 'sheetBtn',
              label: '抽屉内按钮',
              enabled: true,
              rect: { x: 24, y: 400, width: 160, height: 44 },
            },
            {
              type: 'XCUIElementTypeMenu',
              name: 'InnerMenu',
              label: '内层菜单',
              rect: { x: 24, y: 452, width: 180, height: 120 },
              children: [
                {
                  type: 'XCUIElementTypeMenuItem',
                  name: 'inner1',
                  label: '子项A',
                  rect: { x: 32, y: 460, width: 164, height: 44 },
                },
                {
                  type: 'XCUIElementTypeMenuItem',
                  name: 'inner2',
                  label: '子项B',
                  rect: { x: 32, y: 512, width: 164, height: 44 },
                },
              ],
            },
          ],
        },
      ],
    };

    const iosLayers = parseIosLayersFromTree(IOS_NESTED_TREE);
    expect(iosLayers).toHaveLength(3);
    expect(iosLayers.map((l) => l.layer.kind)).toEqual(['base', 'sheet', 'menu']);
    expect(iosLayers[0].atoms.map((a) => a.text)).toEqual(['主页按钮']);
    expect(iosLayers[1].atoms.map((a) => a.text)).toEqual(['抽屉内按钮']);
    expect(iosLayers[2].atoms.map((a) => a.text)).toEqual(['子项A', '子项B']);
  });

  it('prevents overflowing native Android/iOS overlay windows from inflating viewport and catches popover-viewport-overflow', () => {
    const ANDROID_OVERFLOW_XML = `<?xml version='1.0' encoding='UTF-8' ?>
<hierarchy rotation="0">
  <node index="0" class="android.widget.FrameLayout" package="com.demo.app" bounds="[0,0][1080,2400]" visible-to-user="true">
    <node index="0" class="android.widget.Button" text="主页按钮" bounds="[60,300][420,444]" visible-to-user="true" clickable="true" />
  </node>
  <node index="1" class="android.widget.PopupWindow$PopupDecorView" package="com.demo.app" content-desc="越界弹窗" bounds="[60,2100][540,2520]" visible-to-user="true">
    <node index="0" class="android.widget.CheckedTextView" text="底部选项" bounds="[72,2120][528,2252]" visible-to-user="true" />
  </node>
</hierarchy>`;

    const androidLayers = parseAndroidLayersFromXml(ANDROID_OVERFLOW_XML, { density: 3 });
    expect(androidLayers).toHaveLength(2);
    // Main app viewport MUST remain 360x800dp, NOT stretched to 840dp by the overflowing popup!
    expect(androidLayers[1].viewport).toEqual({ width: 360, height: 800 });
    const androidPopupAnalysis = analyzeAtomsAndOptical({
      atoms: androidLayers[1].atoms,
      viewport: androidLayers[1].viewport,
      platform: 'android',
      unit: 'dp',
      layer: androidLayers[1].layer,
    });
    const androidOverflow = androidPopupAnalysis.findings.find(
      (f) => f.rule === 'popover-viewport-overflow',
    );
    expect(androidOverflow).toBeDefined();
    expect(androidOverflow?.spacingMetrics?.direction).toBe('bottom');
    expect(androidOverflow?.deltaPx).toBe(40);

    const IOS_OVERFLOW_TREE = [
      {
        type: 'XCUIElementTypeApplication',
        name: 'DemoApp',
        rect: { x: 0, y: 0, width: 393, height: 852 },
        children: [
          {
            type: 'XCUIElementTypeButton',
            name: 'baseBtn',
            label: '主页按钮',
            enabled: true,
            rect: { x: 20, y: 120, width: 140, height: 44 },
          },
        ],
      },
      {
        type: 'XCUIElementTypePopover',
        name: 'OverflowPopover',
        label: '越界浮层',
        rect: { x: 260, y: 740, width: 180, height: 160 }, // right = 440 (>393), bottom = 900 (>852)
        children: [
          {
            type: 'XCUIElementTypeMenuItem',
            name: 'm1',
            label: '菜单项',
            rect: { x: 268, y: 748, width: 120, height: 44 },
          },
        ],
      },
    ];

    const iosLayers = parseIosLayersFromTree(IOS_OVERFLOW_TREE);
    expect(iosLayers).toHaveLength(2);
    expect(iosLayers[1].viewport).toEqual({ width: 393, height: 852 });
    const iosPopupAnalysis = analyzeAtomsAndOptical({
      atoms: iosLayers[1].atoms,
      viewport: iosLayers[1].viewport,
      platform: 'ios',
      unit: 'pt',
      layer: iosLayers[1].layer,
    });
    const iosOverflow = iosPopupAnalysis.findings.find(
      (f) => f.rule === 'popover-viewport-overflow',
    );
    expect(iosOverflow).toBeDefined();
    expect(iosOverflow?.deltaPx).toBe(48);
  });

  it('skips same-frame structural iOS Popover wrappers while still splitting genuine smaller nested popovers', () => {
    // 1. Same-type, same-frame nested Popover structural wrapper -> only 2 layers (base + outer popover)
    const IOS_STRUCTURAL_WRAPPER_TREE = {
      type: 'XCUIElementTypeApplication',
      name: 'DemoApp',
      rect: { x: 0, y: 0, width: 393, height: 852 },
      children: [
        {
          type: 'XCUIElementTypeButton',
          name: 'baseBtn',
          label: '主页按钮',
          enabled: true,
          rect: { x: 20, y: 120, width: 140, height: 44 },
        },
        {
          type: 'XCUIElementTypePopover',
          name: 'OuterPopover',
          label: '外层浮层',
          rect: { x: 24, y: 180, width: 240, height: 220 },
          children: [
            {
              // Structural wrapper with identical/nearly-identical bounds (<= 4pt on all 4 edges)
              type: 'XCUIElementTypePopover',
              name: 'InnerWrapperPopover',
              label: '结构壳浮层',
              rect: { x: 26, y: 182, width: 236, height: 216 },
              children: [
                {
                  type: 'XCUIElementTypeButton',
                  name: 'outerOpt',
                  label: '外层选项',
                  enabled: true,
                  rect: { x: 36, y: 196, width: 160, height: 44 },
                },
              ],
            },
          ],
        },
      ],
    };

    const twoLayers = parseIosLayersFromTree(IOS_STRUCTURAL_WRAPPER_TREE);
    expect(twoLayers).toHaveLength(2);
    expect(twoLayers.map((l) => l.layer.kind)).toEqual(['base', 'popover']);
    expect(twoLayers[0].atoms.map((a) => a.text)).toEqual(['主页按钮']);
    expect(twoLayers[1].atoms.map((a) => a.text)).toEqual(['外层选项']);

    // 2. Structural wrapper + a genuinely smaller nested Popover inside it -> 3 isolated layers!
    const IOS_WRAPPER_PLUS_REAL_NESTED = {
      ...IOS_STRUCTURAL_WRAPPER_TREE,
      children: [
        IOS_STRUCTURAL_WRAPPER_TREE.children[0],
        {
          type: 'XCUIElementTypePopover',
          name: 'OuterPopover',
          label: '外层浮层',
          rect: { x: 24, y: 180, width: 240, height: 260 },
          children: [
            {
              type: 'XCUIElementTypePopover',
              name: 'InnerWrapperPopover',
              label: '结构壳浮层',
              rect: { x: 24, y: 180, width: 240, height: 260 },
              children: [
                {
                  type: 'XCUIElementTypeButton',
                  name: 'outerOpt',
                  label: '外层选项',
                  enabled: true,
                  rect: { x: 36, y: 196, width: 160, height: 44 },
                },
                {
                  type: 'XCUIElementTypePopover',
                  name: 'RealNestedPopover',
                  label: '真正内层浮层',
                  rect: { x: 60, y: 260, width: 160, height: 120 },
                  children: [
                    {
                      type: 'XCUIElementTypeMenuItem',
                      name: 'nestedItem',
                      label: '内层子项',
                      rect: { x: 68, y: 272, width: 144, height: 44 },
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
    };

    const threeLayers = parseIosLayersFromTree(IOS_WRAPPER_PLUS_REAL_NESTED);
    expect(threeLayers).toHaveLength(3);
    expect(threeLayers.map((l) => l.layer.label)).toEqual(['主页面', '外层浮层', '真正内层浮层']);
    expect(threeLayers[0].atoms.map((a) => a.text)).toEqual(['主页按钮']);
    expect(threeLayers[1].atoms.map((a) => a.text)).toEqual(['外层选项']);
    expect(threeLayers[2].atoms.map((a) => a.text)).toEqual(['内层子项']);
  });

  it('W1.1 regression: composite Combobox outer shell triggerRect produces 0 popover-anchor-misalign while genuine 5px drift still flags', () => {
    const vp = { width: 1280, height: 800 };
    // Outer Combobox visual shell (160x32 at x=200..360, y=100..132) vs aligned dropdown (160x180 at x=200..360, y=136..316)
    const outerShellTrigger = box(200, 100, 160, 32);
    const alignedDropdown = box(200, 136, 160, 180);
    expect(
      analyzeLayerAnchorRules(makeLayer('dropdown', alignedDropdown, outerShellTrigger, '状态选择'), vp, 'px')
        .findings,
    ).toHaveLength(0);

    // Genuine 5px drift relative to outer shell MUST still flag popover-anchor-misalign
    const driftedDropdown = box(205, 136, 160, 180);
    const driftRes = analyzeLayerAnchorRules(
      makeLayer('dropdown', driftedDropdown, outerShellTrigger, '状态选择'),
      vp,
      'px',
    );
    expect(driftRes.findings).toHaveLength(1);
    expect(driftRes.findings[0].rule).toBe('popover-anchor-misalign');
    expect(driftRes.findings[0].deltaPx).toBe(5);
  });

  it('H1 regression: wide (>520px) 3-level Select shell triggerRect eliminates +9px suffix midX drift while keeping genuine 6px drift', () => {
    const vp = { width: 1440, height: 900 };
    // Wide 620px form Select at x=512..1132 (midX=822), dropdown aligned to outer shell x=512..1132
    const wideShellTrigger = box(512, 200, 620, 32);
    const alignedDropdown = box(512, 236, 620, 180);
    expect(
      analyzeLayerAnchorRules(makeLayer('dropdown', alignedDropdown, wideShellTrigger, '选择应用'), vp, 'px')
        .findings,
    ).toHaveLength(0);

    // Genuine 6px misalignment on the wide dropdown MUST still report popover-anchor-misalign
    const driftedDropdown = box(518, 236, 620, 180);
    const driftRes = analyzeLayerAnchorRules(
      makeLayer('dropdown', driftedDropdown, wideShellTrigger, '选择应用'),
      vp,
      'px',
    );
    expect(driftRes.findings).toHaveLength(1);
    expect(driftRes.findings[0].rule).toBe('popover-anchor-misalign');
    expect(driftRes.findings[0].deltaPx).toBe(6);
  });

  it('exempts intentional alignItemWithTrigger Select dropdowns while still flagging non-Select overlaps, partial collisions, and horizontal drift', () => {
    const vp = { width: 1280, height: 800 };
    const trigger = box(520, 220, 168, 32); // bottom = 252

    // 1. Positive: Base UI / macOS alignItemWithTrigger Select where 2nd option aligns directly over trigger
    const itemAlignedSurf = box(520, 188, 168, 140); // covers trigger vertically (188..328) & horizontally (520..688)
    const alignedLayer: LayerMeta = {
      id: 'layer-select',
      kind: 'dropdown',
      label: '选择假期余额年度',
      index: 1,
      anchor: {
        surfaceRect: itemAlignedSurf,
        triggerRect: trigger,
        triggerLabel: '选择假期余额年度',
        triggerSelector: '#year-select',
        alignedWithTriggerItem: true,
      },
    };
    expect(analyzeLayerAnchorRules(alignedLayer, vp, 'px').findings).toHaveLength(0);

    // 2. Negative A: Non-Select `popover` overlapping trigger MUST still report error even if flag set
    const popoverOverlap: LayerMeta = { ...alignedLayer, kind: 'popover', label: '日期弹层' };
    const popRes = analyzeLayerAnchorRules(popoverOverlap, vp, 'px');
    expect(popRes.findings.some((f) => f.rule === 'popover-anchor-gap' && f.severity === 'error')).toBe(
      true,
    );

    // 3. Negative B: Partial vertical crash (`top = 236`, half-covering trigger) MUST still report overlap error
    const partialCrash: LayerMeta = {
      ...alignedLayer,
      anchor: { ...alignedLayer.anchor!, surfaceRect: box(520, 236, 168, 140) },
    };
    const partialRes = analyzeLayerAnchorRules(partialCrash, vp, 'px');
    expect(
      partialRes.findings.some((f) => f.rule === 'popover-anchor-gap' && f.severity === 'error'),
    ).toBe(true);

    // 4. Negative C: Dropdown overlapping trigger WITHOUT `alignedWithTriggerItem` (e.g. accidental top:0 bug) MUST still error
    const accidentalOverlap: LayerMeta = {
      ...alignedLayer,
      anchor: { ...alignedLayer.anchor!, alignedWithTriggerItem: false },
    };
    const accRes = analyzeLayerAnchorRules(accidentalOverlap, vp, 'px');
    expect(accRes.findings.some((f) => f.rule === 'popover-anchor-gap' && f.severity === 'error')).toBe(
      true,
    );

    // 5. Negative D: Item-aligned Select with genuine +6px horizontal drift MUST still catch `popover-anchor-misalign`
    const driftedSelect: LayerMeta = {
      ...alignedLayer,
      anchor: { ...alignedLayer.anchor!, surfaceRect: box(526, 188, 168, 140) },
    };
    const driftRes = analyzeLayerAnchorRules(driftedSelect, vp, 'px');
    expect(driftRes.findings.map((f) => f.rule)).toEqual(['popover-anchor-misalign']);
    expect(driftRes.findings[0].deltaPx).toBe(6);

    // 6. Runtime validation: non-boolean alignedWithTriggerItem throws TypeError
    expect(() =>
      analyzeLayerAnchorRules(
        {
          ...alignedLayer,
          anchor: {
            ...alignedLayer.anchor!,
            alignedWithTriggerItem: 'yes' as unknown as boolean,
          },
        },
        vp,
        'px',
      ),
    ).toThrow(TypeError);
  });
});
