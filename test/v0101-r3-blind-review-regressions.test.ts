import { describe, expect, it } from 'vitest';
import { parseAndroidLayersWithRelations } from '../src/adapters/android/layers.js';
import { parseIosAccessibilityTree } from '../src/adapters/ios/extract.js';
import { normalizeIosInput } from '../src/adapters/ios/json.js';
import { parseIosLayersFromTree, parseIosLayersWithRelations } from '../src/adapters/ios/layers.js';
import {
  computeSharedFrameOpticalOcclusionPlan,
  MAX_SIBLING_BACKDROP_PROPAGATION_BUDGET,
} from '../src/adapters/native-layer-occlusions.js';
import { makeBoxRect } from '../src/core/geometry.js';
import { analyzeAtomsAndOptical } from '../src/core/pipeline.js';
import type { PixelImage } from '../src/core/png-codec.js';
import { analyzeRailGrid } from '../src/core/rails/analyze.js';
import { detectRegularGrids } from '../src/core/regular-grid.js';
import { analyzeSpacingAndGeometry } from '../src/core/rules/spacing/analyze.js';
import type { VisualAtom } from '../src/core/types/atom.js';
import type { BoxRect, LayoutMargins } from '../src/core/types/bounds.js';
import { summarizeViewCoverage } from '../src/report/coverage/view.js';

function box(left: number, top: number, width: number, height: number): BoxRect {
  return makeBoxRect(left, top, left + width, top + height);
}

function makeControlAtom(id: string, rect: BoxRect, overrides: Partial<VisualAtom> = {}): VisualAtom {
  return {
    id,
    kind: 'control',
    subKind: 'button',
    tag: 'Button',
    label: `Button "${id}"`,
    text: id,
    selector: `Button#${id}`,
    regionId: 'reg-main',
    ancestorAtomIds: [],
    rect,
    ...overrides,
  };
}

function createSolidImage(width: number, height: number, rgb: readonly [number, number, number]): PixelImage {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    const o = i * 4;
    data[o] = rgb[0];
    data[o + 1] = rgb[1];
    data[o + 2] = rgb[2];
    data[o + 3] = 255;
  }
  return { width, height, data };
}

function fillRect(
  img: PixelImage,
  x: number,
  y: number,
  w: number,
  h: number,
  rgb: readonly [number, number, number],
): void {
  for (let py = Math.max(0, y); py < Math.min(img.height, y + h); py++) {
    for (let px = Math.max(0, x); px < Math.min(img.width, x + w); px++) {
      const o = (py * img.width + px) * 4;
      img.data[o] = rgb[0];
      img.data[o + 1] = rgb[1];
      img.data[o + 2] = rgb[2];
      img.data[o + 3] = 255;
    }
  }
}

describe('v0.10.1 R3 blind-review regressions', () => {
  it('R3-1: regular-grid widthClusterCount terminates cleanly on huge finite widths (2**52, 2**53, 1e20)', () => {
    for (const hugeW of [2 ** 52, 2 ** 53, 1e20]) {
      const atoms: VisualAtom[] = [];
      for (let i = 0; i < 5; i++) {
        atoms.push(makeControlAtom(`small-${i}`, box(16, 40, 32, 28)));
      }
      atoms.push(
        makeControlAtom('huge', {
          left: 16,
          top: 40,
          right: 16 + hugeW,
          bottom: 68,
          width: hugeW,
          height: 28,
          midX: 16 + hugeW / 2,
          midY: 54,
        }),
      );
      const t0 = performance.now();
      const grid = detectRegularGrids(atoms, new Map());
      const rail = analyzeRailGrid(atoms, { width: 390, height: 844 });
      const spacing = analyzeSpacingAndGeometry(atoms, { width: 390, height: 844 }, { platform: 'ios' });
      expect(performance.now() - t0).toBeLessThan(200);
      expect(grid.grids).toHaveLength(0);
      expect(Array.isArray(rail.findings)).toBe(true);
      expect(Array.isArray(spacing.findings)).toBe(true);
    }
  });

  it('R3-2: exact mergeAlignedBandRects never expands near-equal edges (139.6 vs 139.3) while merging N=257 exact spans', () => {
    const tree = {
      type: 'XCUIElementTypeApplication',
      frame: { x: 0, y: 0, width: 390, height: 844 },
      visible: true,
      enabled: true,
      children: [
        {
          type: 'XCUIElementTypeWindow',
          frame: { x: 0, y: 0, width: 390, height: 844 },
          visible: true,
          enabled: true,
          children: [
            {
              type: 'XCUIElementTypeSheet',
              label: 'Upper Sheet',
              frame: { x: 0, y: 60, width: 390, height: 300 },
              visible: true,
              enabled: true,
              children: [
                {
                  type: 'XCUIElementTypeButton',
                  label: 'LowContrast',
                  frame: { x: 20, y: 100, width: 120, height: 36 },
                  visible: true,
                  enabled: true,
                  children: [],
                },
              ],
            },
            {
              type: 'XCUIElementTypeOther',
              frame: { x: 139.6, y: 0, width: 250.4, height: 844 },
              backgroundColor: 'rgba(0,0,0,0.4)',
              visible: true,
              enabled: true,
              children: [],
            },
            {
              type: 'XCUIElementTypeOther',
              frame: { x: 139.3, y: 150, width: 250.7, height: 694 },
              backgroundColor: 'rgba(0,0,0,0.4)',
              visible: true,
              enabled: true,
              children: [],
            },
            {
              type: 'XCUIElementTypeSheet',
              label: 'Lower Sheet',
              frame: { x: 0, y: 600, width: 390, height: 244 },
              visible: true,
              enabled: true,
              children: [],
            },
          ],
        },
      ],
    };
    const { layers, occlusionNodes } = parseIosLayersWithRelations(tree);
    const plan = computeSharedFrameOpticalOcclusionPlan(occlusionNodes, layers[0].viewport, true);
    const upperOcc = plan.occlusionsByLayer[1] ?? [];
    expect(upperOcc.some((r) => r.left === 139.6 && r.top === 0)).toBe(true);
    expect(upperOcc.some((r) => r.left === 139.3 && r.top === 150)).toBe(true);
    expect(upperOcc.some((r) => r.left === 139.3 && r.top === 0)).toBe(false);

    const img = createSolidImage(390, 844, [255, 255, 255]);
    fillRect(img, 20, 100, 120, 36, [242, 242, 242]);
    fillRect(img, 45, 112, 70, 12, [215, 215, 215]);
    const analysis = analyzeAtomsAndOptical({
      atoms: layers[1].atoms,
      viewport: layers[1].viewport,
      platform: 'ios',
      unit: 'pt',
      scaleFactor: 1,
      decodedScreenshot: img,
      opticalOcclusions: upperOcc,
      checkPillOptical: true,
    });
    expect(analysis.findings.filter((f) => f.rule === 'low-contrast-text')).toHaveLength(1);

    // N=257 exact same-X-span bands still collapse losslessly to 1 full band without dropping y=0..430
    const exactScrims = [
      {
        type: 'XCUIElementTypeOther',
        frame: { x: 0, y: 0, width: 390, height: 430 },
        backgroundColor: 'rgba(0,0,0,0.4)',
        visible: true,
        enabled: true,
        children: [],
      },
      ...Array.from({ length: 257 }, (_, i) => ({
        type: 'XCUIElementTypeOther',
        frame: { x: 0, y: 200 + i, width: 390, height: 500 },
        backgroundColor: 'rgba(0,0,0,0.4)',
        visible: true,
        enabled: true,
        children: [],
      })),
    ];
    const exactBundle = parseIosLayersWithRelations({
      type: 'XCUIElementTypeApplication',
      frame: { x: 0, y: 0, width: 390, height: 844 },
      visible: true,
      enabled: true,
      children: [
        {
          type: 'XCUIElementTypeWindow',
          frame: { x: 0, y: 0, width: 390, height: 844 },
          visible: true,
          enabled: true,
          children: [
            {
              type: 'XCUIElementTypeSheet',
              label: 'TopSheet',
              frame: { x: 0, y: 60, width: 390, height: 120 },
              visible: true,
              enabled: true,
              children: [],
            },
            ...exactScrims,
            {
              type: 'XCUIElementTypeSheet',
              label: 'BottomSheet',
              frame: { x: 0, y: 600, width: 390, height: 244 },
              visible: true,
              enabled: true,
              children: [],
            },
          ],
        },
      ],
    });
    const exactPlan = computeSharedFrameOpticalOcclusionPlan(
      exactBundle.occlusionNodes,
      exactBundle.layers[0].viewport,
      true,
    );
    expect(exactPlan.siblingBackdropPropagationTruncated).toBe(false);
    expect(exactPlan.occlusionsByLayer[1]).toHaveLength(1);
    expect(exactPlan.occlusionsByLayer[1]?.[0].top).toBe(0);
  });

  it('R3-3: staggered unmergeable sibling scrims stay bounded O(1) refs with conservative overflow while full-screen pairs stay lossless', () => {
    const vp = { width: 3000, height: 3000 };
    for (const n of [160, 320, 640]) {
      const iosChildren: unknown[] = [];
      const androidNodes: string[] = [];
      for (let i = 0; i < n; i++) {
        iosChildren.push(
          {
            type: 'XCUIElementTypeOther',
            frame: { x: i, y: i, width: 2300, height: 2300 },
            backgroundColor: '#00000066',
            visible: true,
            enabled: true,
            children: [],
          },
          {
            type: 'XCUIElementTypeSheet',
            label: `Sheet${i}`,
            frame: { x: 900, y: 1400, width: 500, height: 500 },
            visible: true,
            enabled: true,
            children: [],
          },
        );
        androidNodes.push(
          `<node class="android.view.View" backgroundColor="#66000000" bounds="[${i},${i}][${i + 2300},${i + 2300}]" />`,
          `<node class="com.google.android.material.bottomsheet.BottomSheetDialog" content-desc="Sheet${i}" bounds="[900,1400][1400,1900]" />`,
        );
      }

      const iosBundle = parseIosLayersWithRelations({
        type: 'XCUIElementTypeApplication',
        frame: { x: 0, y: 0, width: 3000, height: 3000 },
        visible: true,
        enabled: true,
        children: [
          {
            type: 'XCUIElementTypeWindow',
            frame: { x: 0, y: 0, width: 3000, height: 3000 },
            visible: true,
            enabled: true,
            children: iosChildren,
          },
        ],
      });
      const tIos = performance.now();
      const iosPlan = computeSharedFrameOpticalOcclusionPlan(iosBundle.occlusionNodes, vp, true);
      expect(performance.now() - tIos).toBeLessThan(200);
      const iosSiblingRefs = iosPlan.occlusionsByLayer
        .slice(1)
        .reduce((acc, rects) => acc + (rects?.length ?? 0), 0);
      expect(iosPlan.siblingBackdropPropagationTruncated).toBe(true);
      expect(iosSiblingRefs).toBeLessThanOrEqual(MAX_SIBLING_BACKDROP_PROPAGATION_BUDGET);
      expect(iosPlan.overflowByLayer[1]?.limit).toBe(MAX_SIBLING_BACKDROP_PROPAGATION_BUDGET);
      expect(iosPlan.occlusionsByLayer[1]).toBeUndefined();

      const androidXml = `<hierarchy rotation="0"><node class="android.widget.FrameLayout" bounds="[0,0][3000,3000]">${androidNodes.join('')}</node></hierarchy>`;
      const andBundle = parseAndroidLayersWithRelations(androidXml, {
        density: 1,
        screenWidthPx: 3000,
        screenHeightPx: 3000,
      });
      const tAnd = performance.now();
      const andPlan = computeSharedFrameOpticalOcclusionPlan(andBundle.occlusionNodes, vp, true);
      expect(performance.now() - tAnd).toBeLessThan(200);
      const andSiblingRefs = andPlan.occlusionsByLayer
        .slice(1)
        .reduce((acc, rects) => acc + (rects?.length ?? 0), 0);
      expect(andPlan.siblingBackdropPropagationTruncated).toBe(true);
      expect(andSiblingRefs).toBeLessThanOrEqual(MAX_SIBLING_BACKDROP_PROPAGATION_BUDGET);
      expect(andPlan.overflowByLayer[1]?.limit).toBe(MAX_SIBLING_BACKDROP_PROPAGATION_BUDGET);
      expect(andPlan.occlusionsByLayer[1]).toBeUndefined();
    }

    // 640 full-screen scrim pairs stay strictly lossless (1 rect per sibling, truncated=false)
    const fullPairs: unknown[] = [];
    for (let i = 0; i < 640; i++) {
      fullPairs.push(
        {
          type: 'XCUIElementTypeOther',
          frame: { x: 0, y: 0, width: 3000, height: 3000 },
          backgroundColor: '#00000066',
          visible: true,
          enabled: true,
          children: [],
        },
        {
          type: 'XCUIElementTypeSheet',
          label: `FullSheet${i}`,
          frame: { x: 900, y: 1400, width: 500, height: 500 },
          visible: true,
          enabled: true,
          children: [],
        },
      );
    }
    const fullBundle = parseIosLayersWithRelations({
      type: 'XCUIElementTypeApplication',
      frame: { x: 0, y: 0, width: 3000, height: 3000 },
      visible: true,
      enabled: true,
      children: [
        {
          type: 'XCUIElementTypeWindow',
          frame: { x: 0, y: 0, width: 3000, height: 3000 },
          visible: true,
          enabled: true,
          children: fullPairs,
        },
      ],
    });
    const fullPlan = computeSharedFrameOpticalOcclusionPlan(fullBundle.occlusionNodes, vp, true);
    expect(fullPlan.siblingBackdropPropagationTruncated).toBe(false);
    expect(fullPlan.occlusionsByLayer[1]).toHaveLength(1);
    expect(fullPlan.overflowByLayer[1]).toBeUndefined();

    // Conservative overflow degrades optical to not-run without false positives
    const img = createSolidImage(400, 400, [255, 255, 255]);
    const analysis = analyzeAtomsAndOptical({
      atoms: [makeControlAtom('btn', box(20, 40, 120, 36))],
      viewport: { width: 400, height: 400 },
      platform: 'ios',
      unit: 'pt',
      scaleFactor: 1,
      decodedScreenshot: img,
      opticalOcclusionOverflow: { count: 275, limit: 256 },
      checkPillOptical: true,
    });
    expect(analysis.coverage?.optical?.executed).toBe(false);
    expect(analysis.coverage?.optical?.disabledReason).toBe('occlusion-limit-exceeded');
  });

  it('R3-4: ios/json.ts sanitizes layoutMargins subfields via own-data descriptors (0 getter hits)', () => {
    let getterHits = 0;
    const rawMargins: Record<string, unknown> = { right: 16 };
    Object.defineProperty(rawMargins, 'left', {
      enumerable: true,
      get() {
        getterHits++;
        return 16;
      },
    });
    const norm = normalizeIosInput({
      type: 'XCUIElementTypeApplication',
      frame: { x: 0, y: 0, width: 390, height: 844 },
      layoutMargins: rawMargins,
      children: [],
    });
    expect(getterHits).toBe(0);
    expect(norm.layoutMargins).toEqual({ right: 16 });
    expect(norm.layoutMargins?.left).toBeUndefined();

    const analysis = analyzeAtomsAndOptical({
      atoms: [makeControlAtom('b1', box(16, 100, 358, 44))],
      viewport: { width: 390, height: 844 },
      platform: 'ios',
      unit: 'pt',
      scaleFactor: 1,
      layoutMargins: norm.layoutMargins,
      analyzerOptions: { guidelines: 'ios-hig' },
      checkPillOptical: false,
    });
    expect(getterHits).toBe(0);
    expect(analysis.guidelines).toBeDefined();

    const protoMargins = Object.create({ left: 16 });
    expect(() =>
      normalizeIosInput({
        type: 'XCUIElementTypeApplication',
        frame: { x: 0, y: 0, width: 390, height: 844 },
        layoutMargins: protoMargins,
        children: [],
      }),
    ).toThrow(/layoutMargins must be an object/);
  });

  it('R4-1: 24 staggered pairs report honest occlusion-propagation-budget-exceeded without fabricating single-layer occlusionCount', () => {
    const vp = { width: 3000, height: 3000 };
    const iosChildren: unknown[] = [];
    for (let i = 0; i < 24; i++) {
      iosChildren.push(
        {
          type: 'XCUIElementTypeOther',
          frame: { x: i, y: i, width: 2300, height: 2300 },
          backgroundColor: '#00000066',
          visible: true,
          enabled: true,
          children: [],
        },
        {
          type: 'XCUIElementTypeSheet',
          label: `Sheet${i}`,
          frame: { x: 900, y: 1400, width: 500, height: 500 },
          visible: true,
          enabled: true,
          children: [],
        },
      );
    }
    const bundle = parseIosLayersWithRelations({
      type: 'XCUIElementTypeApplication',
      frame: { x: 0, y: 0, width: 3000, height: 3000 },
      visible: true,
      enabled: true,
      children: [
        {
          type: 'XCUIElementTypeWindow',
          frame: { x: 0, y: 0, width: 3000, height: 3000 },
          visible: true,
          enabled: true,
          children: iosChildren,
        },
      ],
    });
    const plan = computeSharedFrameOpticalOcclusionPlan(bundle.occlusionNodes, vp, true);
    expect(plan.siblingBackdropPropagationTruncated).toBe(true);
    expect(plan.occlusionsByLayer[1]).toBeUndefined();
    expect(plan.overflowByLayer[1]).toEqual({
      count: 275,
      limit: MAX_SIBLING_BACKDROP_PROPAGATION_BUDGET,
      scope: 'sibling-propagation',
    });

    const img = createSolidImage(400, 400, [255, 255, 255]);
    const propAnalysis = analyzeAtomsAndOptical({
      atoms: [makeControlAtom('btn', box(20, 40, 120, 36))],
      viewport: { width: 400, height: 400 },
      platform: 'ios',
      unit: 'pt',
      scaleFactor: 1,
      decodedScreenshot: img,
      opticalOcclusionOverflow: plan.overflowByLayer[1],
      checkPillOptical: true,
    });
    expect(propAnalysis.coverage?.optical.executed).toBe(false);
    expect(propAnalysis.coverage?.optical.disabledReason).toBe('occlusion-propagation-budget-exceeded');
    expect(propAnalysis.coverage?.optical.occlusionPropagationRefs).toBe(275);
    expect(propAnalysis.coverage?.optical.occlusionPropagationBudget).toBe(256);
    expect(propAnalysis.coverage?.optical.occlusionCount).toBeUndefined();
    expect(propAnalysis.coverage?.optical.occlusionLimit).toBeUndefined();

    const summary = summarizeViewCoverage(
      { platform: 'ios', unit: 'pt', analysis: propAnalysis },
      'en',
    );
    const summaryZh = summarizeViewCoverage(
      { platform: 'ios', unit: 'pt', analysis: propAnalysis },
      'zh',
    );
    expect(summary.optical.state).toBe('not-run');
    expect(summary.optical.disabledReason).toBe('occlusion-propagation-budget-exceeded');
    expect(summary.optical.occlusionPropagationRefs).toBe(275);
    expect(summary.optical.occlusionPropagationBudget).toBe(256);
    expect(summary.optical.occlusionCount).toBeUndefined();
    expect(summary.optical.occlusionLimit).toBeUndefined();
    expect(summary.optical.label).toContain('275/256');
    expect(summary.notes.some((n) => n.text.includes('occlusion-propagation-budget-exceeded: 275/256'))).toBe(true);
    expect(summaryZh.optical.label).toContain('275/256');
    expect(summaryZh.optical.occlusionCount).toBeUndefined();

    // True single-layer overflow keeps occlusion-limit-exceeded with occlusionCount/occlusionLimit
    const layerAnalysis = analyzeAtomsAndOptical({
      atoms: [makeControlAtom('btn', box(20, 40, 120, 36))],
      viewport: { width: 400, height: 400 },
      platform: 'ios',
      unit: 'pt',
      scaleFactor: 1,
      decodedScreenshot: img,
      opticalOcclusionOverflow: { count: 300, limit: 256, scope: 'layer' },
      checkPillOptical: true,
    });
    expect(layerAnalysis.coverage?.optical.disabledReason).toBe('occlusion-limit-exceeded');
    expect(layerAnalysis.coverage?.optical.occlusionCount).toBe(300);
    expect(layerAnalysis.coverage?.optical.occlusionLimit).toBe(256);
    expect(layerAnalysis.coverage?.optical.occlusionPropagationRefs).toBeUndefined();
  });

  it('R4-2: SDK options.layoutMargins uses own-data extraction on object and string paths (0 getter hits)', () => {
    let getterHits = 0;
    const optMargins: Record<string, unknown> = { right: 16 };
    Object.defineProperty(optMargins, 'left', {
      enumerable: true,
      get() {
        getterHits++;
        return 16;
      },
    });
    const treeObj = {
      type: 'XCUIElementTypeApplication',
      frame: { x: 0, y: 0, width: 390, height: 844 },
      visible: true,
      enabled: true,
      children: [],
    };
    const treeJson = JSON.stringify(treeObj);

    const parsedObj = parseIosAccessibilityTree(treeObj, {
      layoutMargins: optMargins as LayoutMargins,
    });
    const parsedStr = parseIosAccessibilityTree(treeJson, {
      layoutMargins: optMargins as LayoutMargins,
    });
    const layersObj = parseIosLayersFromTree(treeObj, {
      layoutMargins: optMargins as LayoutMargins,
    });
    const layersStr = parseIosLayersFromTree(treeJson, {
      layoutMargins: optMargins as LayoutMargins,
    });

    expect(getterHits).toBe(0);
    for (const m of [
      parsedObj.layoutMargins,
      parsedStr.layoutMargins,
      layersObj[0].layoutMargins,
      layersStr[0].layoutMargins,
    ]) {
      expect(m).toEqual({ right: 16 });
      expect(Object.getOwnPropertyDescriptor(m, 'left')).toBeUndefined();
    }

    const protoMargins = Object.create({ left: 16 }) as LayoutMargins;
    expect(() => parseIosAccessibilityTree(treeObj, { layoutMargins: protoMargins })).toThrow(
      /layoutMargins must be an object/,
    );
    expect(() => parseIosAccessibilityTree(treeJson, { layoutMargins: protoMargins })).toThrow(
      /layoutMargins must be an object/,
    );
  });
});
