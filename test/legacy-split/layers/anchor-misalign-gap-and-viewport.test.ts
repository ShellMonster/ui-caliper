import { describe, expect, it } from 'vitest';
import { parseAndroidLayersFromXml } from '../../../src/adapters/android/layers.js';
import { parseIosLayersFromTree } from '../../../src/adapters/ios/layers.js';
import { scanUrls } from '../../../src/adapters/web/browser.js';
import { analyzeLayerAnchorRules } from '../../../src/core/layer-rules.js';
import { drawRedlineOnPixelImage } from '../../../src/core/offscreen-redline.js';
import { analyzeAtomsAndOptical } from '../../../src/core/pipeline.js';
import { createPixelImage, encodePng } from '../../../src/core/png-codec.js';
import { buildOverlayDto } from '../../../src/core/rails/overlay-dto.js';
import type { LayerKind } from '../../../src/core/types/base.js';
import type { BoxRect } from '../../../src/core/types/bounds.js';
import type { PageScanResult } from '../../../src/core/types/scan.js';
import type { LayerMeta } from '../../../src/core/types/scope.js';
import { handleMcpJsonRpc } from '../../../src/interfaces/mcp/handlers.js';
import { buildHtmlReport } from '../../../src/report/html-report.js';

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
    const trigger = box(100, 100, 200, 36);
    const surface = box(101, 142, 240, 180);
    const res = analyzeLayerAnchorRules(makeLayer('dropdown', surface, trigger), vp, 'px');
    expect(res.findings).toHaveLength(0);
  });

  it('also accepts right-aligned or center-aligned anchored popovers with zero findings', () => {
    const trigger = box(300, 100, 120, 36);
    const rightAligned = box(180, 142, 240, 160);
    const centerAligned = box(260, 142, 200, 160);

    expect(
      analyzeLayerAnchorRules(makeLayer('menu', rightAligned, trigger), vp, 'px').findings,
    ).toHaveLength(0);
    expect(
      analyzeLayerAnchorRules(makeLayer('popover', centerAligned, trigger), vp, 'px').findings,
    ).toHaveLength(0);
  });

  it('detects near-miss popover-anchor-misalign (warn at 2..3.9px, error at 4..16px) and ignores intentional >16px offsets', () => {
    const trigger = box(200, 100, 180, 36);

    const warnSurf = box(197, 142, 220, 160);
    const warnRes = analyzeLayerAnchorRules(makeLayer('dropdown', warnSurf, trigger), vp, 'px');
    expect(warnRes.findings).toHaveLength(1);
    expect(warnRes.findings[0].rule).toBe('popover-anchor-misalign');
    expect(warnRes.findings[0].severity).toBe('warn');
    expect(warnRes.findings[0].axis).toBe('x');
    expect(warnRes.findings[0].deltaPx).toBe(-3);

    const errSurf = box(206, 142, 220, 160);
    const errRes = analyzeLayerAnchorRules(makeLayer('dropdown', errSurf, trigger), vp, 'px');
    expect(errRes.findings).toHaveLength(1);
    expect(errRes.findings[0].rule).toBe('popover-anchor-misalign');
    expect(errRes.findings[0].severity).toBe('error');
    expect(errRes.findings[0].deltaPx).toBe(6);

    const wideOffsetSurf = box(240, 142, 300, 160);
    const wideRes = analyzeLayerAnchorRules(makeLayer('popover', wideOffsetSurf, trigger), vp, 'px');
    expect(wideRes.findings).toHaveLength(0);
  });

  it('supports side-opened (left/right) popovers checking vertical alignment (top/bottom/midY)', () => {
    const trigger = box(200, 200, 100, 36);
    const alignedSide = box(308, 200, 180, 120);
    expect(
      analyzeLayerAnchorRules(makeLayer('popover', alignedSide, trigger), vp, 'px').findings,
    ).toHaveLength(0);

    const driftedSide = box(308, 205, 180, 120);
    const res = analyzeLayerAnchorRules(makeLayer('popover', driftedSide, trigger), vp, 'px');
    expect(res.findings).toHaveLength(1);
    expect(res.findings[0].rule).toBe('popover-anchor-misalign');
    expect(res.findings[0].axis).toBe('y');
    expect(res.findings[0].severity).toBe('error');
    expect(res.findings[0].deltaPx).toBe(5);
  });

  it('detects popover-anchor-gap: trigger occlusion (error), flush-stuck (<1px warn), excessive gap (25..80px warn), and ignores >80px', () => {
    const trigger = box(100, 100, 180, 36);

    const overlapping = box(100, 120, 180, 160);
    const ovRes = analyzeLayerAnchorRules(makeLayer('dropdown', overlapping, trigger), vp, 'px');
    const ovFinding = ovRes.findings.find((f) => f.rule === 'popover-anchor-gap');
    expect(ovFinding).toBeDefined();
    expect(ovFinding!.severity).toBe('error');
    expect(ovFinding!.spacingMetrics).toBeDefined();
    expect(ovFinding!.spacingMetrics!.kind).toBe('overlap');

    const flush = box(100, 136, 180, 160);
    const flushRes = analyzeLayerAnchorRules(makeLayer('dropdown', flush, trigger), vp, 'px');
    const flushFinding = flushRes.findings.find((f) => f.rule === 'popover-anchor-gap');
    expect(flushFinding).toBeDefined();
    expect(flushFinding!.severity).toBe('warn');
    expect(flushFinding!.spacingMetrics).toBeDefined();
    expect(flushFinding!.spacingMetrics!.kind).toBe('gap');
    expect(flushFinding!.spacingMetrics!.measuredPx).toBe(0);

    const far = box(100, 172, 180, 160);
    const farRes = analyzeLayerAnchorRules(makeLayer('menu', far, trigger), vp, 'px');
    const farFinding = farRes.findings.find((f) => f.rule === 'popover-anchor-gap');
    expect(farFinding).toBeDefined();
    expect(farFinding!.severity).toBe('warn');
    expect(farFinding!.spacingMetrics).toBeDefined();
    expect(farFinding!.spacingMetrics!.measuredPx).toBe(36);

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
      expect(res.findings[0].spacingMetrics).toBeDefined();
      expect(res.findings[0].spacingMetrics!.direction).toBe(c.dir);
    }

    const slight = box(1081, 100, 200, 150);
    expect(analyzeLayerAnchorRules(makeLayer('dialog', slight), vp, 'px').findings).toHaveLength(0);
  });

  it('never emits anchor misalign or anchor gap for dialog, drawer, sheet, or tab-panel while still checking viewport overflow', () => {
    const trigger = box(100, 100, 120, 36);
    const nonAnchoredKinds: LayerKind[] = ['dialog', 'drawer', 'sheet', 'tab-panel'];

    for (const kind of nonAnchoredKinds) {
      const insideSurf = box(105, 110, 400, 300);
      const insideRes = analyzeLayerAnchorRules(makeLayer(kind, insideSurf, trigger), vp, 'px');
      expect(insideRes.findings).toHaveLength(0);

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
    expect(mcpBad).toBeDefined();
    expect((mcpBad!.error as { message: string }).message).toContain('maxLayersPerPage');
  });

  it('renders offscreen redline PNG and HTML report layer badge with strict XSS escaping', () => {
    const trigger = box(80, 60, 140, 32);
    const surface = box(86, 92, 220, 120);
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
