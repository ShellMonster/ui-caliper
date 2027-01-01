import { describe, expect, it } from 'vitest';
import { parseAndroidLayersWithRelations } from '../src/adapters/android/layers.js';
import { normalizeIosInput } from '../src/adapters/ios/json.js';
import { parseIosLayersWithRelations } from '../src/adapters/ios/layers.js';
import { readAXNode } from '../src/adapters/macos/protocol/ax.js';
import { computeSharedFrameOpticalOcclusions } from '../src/adapters/native-layer-occlusions.js';
import { parseNativeColorAlpha } from '../src/adapters/native-typography.js';
import { makeBoxRect } from '../src/core/geometry.js';
import { analyzeAtomsAndOptical } from '../src/core/pipeline.js';
import type { PixelImage } from '../src/core/png-codec.js';
import { detectRegularGrids } from '../src/core/regular-grid.js';
import { analyzeSpacingAndGeometry } from '../src/core/rules/spacing/analyze.js';
import type { VisualAtom } from '../src/core/types/atom.js';
import type { BoxRect } from '../src/core/types/bounds.js';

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

function paintLowContrastButton(img: PixelImage, x: number, y: number, w = 120, h = 36): void {
  const fill = (rx: number, ry: number, rw: number, rh: number, rgb: readonly [number, number, number]) => {
    const x0 = Math.max(0, Math.floor(rx));
    const y0 = Math.max(0, Math.floor(ry));
    const x1 = Math.min(img.width, Math.ceil(rx + rw));
    const y1 = Math.min(img.height, Math.ceil(ry + rh));
    for (let py = y0; py < y1; py++) {
      for (let px = x0; px < x1; px++) {
        const o = (py * img.width + px) * 4;
        img.data[o] = rgb[0];
        img.data[o + 1] = rgb[1];
        img.data[o + 2] = rgb[2];
        img.data[o + 3] = 255;
      }
    }
  };
  fill(x, y, w, h, [245, 245, 245]);
  fill(x + 24, y + Math.floor((h - 12) / 2), Math.max(24, w - 48), 12, [175, 175, 175]);
}

describe('v0.10.1 R2 Blind Review Blockers #1–#5', () => {
  it('#1: keeps detectRegularGrids strictly linear on 5,000 coincident same-origin buttons (no O(N^2) widthClusterCount)', () => {
    const atoms: VisualAtom[] = [];
    for (let i = 0; i < 5000; i++) {
      const w = i % 100 === 0 ? 48 : 32;
      atoms.push(makeControlAtom(`dup-${i}`, box(40, 100, w, 28)));
    }
    const t0 = performance.now();
    const res = detectRegularGrids(atoms, new Map());
    const elapsedMs = performance.now() - t0;
    expect(res.grids).toHaveLength(0);
    expect(elapsedMs).toBeLessThan(40);
  });

  it('#2: detects gap defects when lower 3 rows of a 7x6 grid or adjacent list shift down 10px AND right 3px', () => {
    // Case A: 7x6 grid (gap 16) with same controlGroupId, lower 3 rows shifted down 10px and right 3px
    const gridAtoms: VisualAtom[] = [];
    for (let r = 0; r < 6; r++) {
      const dy = r >= 3 ? 10 : 0;
      const dx = r >= 3 ? 3 : 0;
      for (let c = 0; c < 7; c++) {
        gridAtoms.push(
          makeControlAtom(`g-${r}-${c}`, box(20 + c * 48 + dx, 60 + r * 44 + dy, 32, 28), {
            controlGroupId: 'grp-grid',
            directParentId: `/grid/row-${r}`,
          }),
        );
      }
    }
    const gridRes = analyzeSpacingAndGeometry(
      gridAtoms,
      { width: 420, height: 600 },
      { platform: 'ios', unit: 'pt' },
    );
    expect(gridRes.findings.filter((f) => f.rule === 'sibling-gap-inconsistent')).toHaveLength(7);

    // Case B: 4x3 gapped grid (gap 8) + adjacent 6-item list whose lower 3 items shift down 10px and right 3px
    const listAtoms: VisualAtom[] = [];
    for (let r = 0; r < 3; r++) {
      for (let c = 0; c < 4; c++) {
        listAtoms.push(
          makeControlAtom(`m-${r}-${c}`, box(20 + c * 40, 60 + r * 36, 32, 28), {
            directParentId: `/mat/row-${r}`,
          }),
        );
      }
    }
    for (let i = 0; i < 6; i++) {
      const dy = i >= 3 ? 10 : 0;
      const dx = i >= 3 ? 3 : 0;
      listAtoms.push(
        makeControlAtom(`side-${i}`, box(180 + dx, 60 + i * 36 + dy, 32, 28), {
          directParentId: '/side-list',
        }),
      );
    }
    const listRes = analyzeSpacingAndGeometry(
      listAtoms,
      { width: 420, height: 600 },
      { platform: 'ios', unit: 'pt' },
    );
    expect(
      listRes.findings.filter(
        (f) =>
          f.rule === 'sibling-gap-inconsistent' &&
          (f.subject.id.startsWith('side-') || f.anchor.id.startsWith('side-')),
      ),
    ).toHaveLength(1);
  });

  it('#3A: shared host container background occludes base layer only and NEVER occludes peer sheets inside the same host', () => {
    const sharedHostIosTree = {
      type: 'XCUIElementTypeApplication',
      frame: { x: 0, y: 0, width: 390, height: 844 },
      visible: true,
      enabled: true,
      children: [
        {
          type: 'XCUIElementTypeButton',
          name: 'base-btn',
          label: 'Base',
          frame: { x: 40, y: 100, width: 120, height: 36 },
          visible: true,
          enabled: true,
          children: [],
        },
        {
          type: 'XCUIElementTypeOther',
          frame: { x: 0, y: 0, width: 390, height: 844 },
          visible: true,
          enabled: true,
          backgroundColor: 'rgba(0,0,0,0.40)',
          children: [
            {
              type: 'XCUIElementTypeSheet',
              label: 'Sheet1',
              frame: { x: 0, y: 360, width: 390, height: 220 },
              visible: true,
              enabled: true,
              children: [
                {
                  type: 'XCUIElementTypeButton',
                  name: 's1-btn',
                  label: 'Apply',
                  frame: { x: 40, y: 460, width: 120, height: 36 },
                  visible: true,
                  enabled: true,
                  children: [],
                },
              ],
            },
            {
              type: 'XCUIElementTypeSheet',
              label: 'Sheet2',
              frame: { x: 0, y: 600, width: 390, height: 244 },
              visible: true,
              enabled: true,
              children: [],
            },
          ],
        },
      ],
    };

    const { layers, occlusionNodes } = parseIosLayersWithRelations(sharedHostIosTree);
    expect(layers).toHaveLength(3);
    const occlusions = computeSharedFrameOpticalOcclusions(occlusionNodes, layers[0].viewport, true);
    expect(occlusions[0]).toEqual([box(0, 0, 390, 844)]);
    // Neither Sheet1 nor Sheet2 has a sibling scrim above it, so Sheet1's y=460 button MUST remain unoccluded
    expect(occlusions[1]).toBeUndefined();
    expect(occlusions[2]).toBeUndefined();

    const shot = createSolidImage(390, 844, [255, 255, 255]);
    paintLowContrastButton(shot, 40, 460);
    const s1Res = analyzeAtomsAndOptical({
      atoms: layers[1].atoms,
      viewport: layers[1].viewport,
      platform: 'ios',
      unit: 'pt',
      scaleFactor: 1,
      layer: layers[1].layer,
      opticalOcclusions: occlusions[1],
      decodedScreenshot: shot,
    });
    expect(
      s1Res.findings.some((f) => f.rule === 'low-contrast-text' && f.subject.testId === 's1-btn'),
    ).toBe(true);

    // Android shared host container parity
    const sharedHostAndroidXml = `
      <hierarchy rotation="0">
        <node class="android.widget.FrameLayout" bounds="[0,0][390,844]">
          <node class="android.widget.Button" text="BaseBtn" bounds="[40,100][160,136]" />
          <node class="android.widget.FrameLayout" background-color="#66000000" bounds="[0,0][390,844]">
            <node class="com.google.android.material.bottomsheet.BottomSheetDialog" bounds="[0,360][390,580]">
              <node class="android.widget.Button" text="S1Btn" bounds="[40,460][160,496]" />
            </node>
            <node class="com.google.android.material.bottomsheet.BottomSheetDialog" bounds="[0,600][390,844]">
              <node class="android.widget.Button" text="S2Btn" bounds="[40,660][160,696]" />
            </node>
          </node>
        </node>
      </hierarchy>
    `;
    const andBundle = parseAndroidLayersWithRelations(sharedHostAndroidXml, {
      density: 1,
      screenWidthPx: 390,
      screenHeightPx: 844,
    });
    const andOcc = computeSharedFrameOpticalOcclusions(
      andBundle.occlusionNodes,
      andBundle.layers[0].viewport,
      true,
    );
    expect(andOcc[0]).toEqual([box(0, 0, 390, 844)]);
    expect(andOcc[1]).toBeUndefined();
    expect(andOcc[2]).toBeUndefined();
  });

  it('#3B: propagates a later sibling modal backdrop downward to descendant layers nested inside an earlier sibling sheet', () => {
    const nestedTree = {
      type: 'XCUIElementTypeApplication',
      frame: { x: 0, y: 0, width: 390, height: 844 },
      visible: true,
      enabled: true,
      children: [
        {
          type: 'XCUIElementTypeOther',
          frame: { x: 0, y: 0, width: 390, height: 844 },
          visible: true,
          enabled: true,
          children: [
            {
              type: 'XCUIElementTypeSheet',
              label: 'Sheet1',
              frame: { x: 0, y: 360, width: 390, height: 484 },
              visible: true,
              enabled: true,
              children: [
                {
                  type: 'XCUIElementTypePopover',
                  label: 'InnerPopover',
                  frame: { x: 20, y: 530, width: 220, height: 90 },
                  visible: true,
                  enabled: true,
                  children: [
                    {
                      type: 'XCUIElementTypeButton',
                      name: 'pop-btn',
                      label: 'Tip',
                      frame: { x: 40, y: 550, width: 120, height: 36 },
                      visible: true,
                      enabled: true,
                      children: [],
                    },
                  ],
                },
              ],
            },
            {
              type: 'XCUIElementTypeOther',
              frame: { x: 0, y: 0, width: 390, height: 844 },
              visible: true,
              enabled: true,
              backgroundColor: '#00000066',
              children: [],
            },
            {
              type: 'XCUIElementTypeSheet',
              label: 'Sheet2',
              frame: { x: 0, y: 600, width: 390, height: 244 },
              visible: true,
              enabled: true,
              children: [],
            },
          ],
        },
      ],
    };

    const { layers, occlusionNodes } = parseIosLayersWithRelations(nestedTree);
    // layers: 0=base, 1=Sheet1, 2=InnerPopover (child of Sheet1), 3=Sheet2
    expect(layers).toHaveLength(4);
    const occlusions = computeSharedFrameOpticalOcclusions(occlusionNodes, layers[0].viewport, true);
    expect(occlusions[0]).toEqual([box(0, 0, 390, 844)]);
    expect(occlusions[1]).toEqual([box(0, 0, 390, 844)]);
    expect(occlusions[2]).toEqual([box(0, 0, 390, 844)]);
    expect(occlusions[3]).toBeUndefined();

    const shot = createSolidImage(390, 844, [255, 255, 255]);
    paintLowContrastButton(shot, 40, 550);
    const popRes = analyzeAtomsAndOptical({
      atoms: layers[2].atoms,
      viewport: layers[2].viewport,
      platform: 'ios',
      unit: 'pt',
      scaleFactor: 1,
      layer: layers[2].layer,
      opticalOcclusions: occlusions[2],
      decodedScreenshot: shot,
    });
    expect(popRes.findings.filter((f) => f.axis === 'optical')).toHaveLength(0);
  });

  it('#4: losslessly merges 32+ overlapping full-width backdrop rects instead of silently dropping y=0..430 via slice(0, 32)', () => {
    const scrims: Array<Record<string, unknown>> = [
      {
        type: 'XCUIElementTypeOther',
        frame: { x: 0, y: 0, width: 390, height: 430 },
        visible: true,
        enabled: true,
        backgroundColor: 'rgba(0,0,0,0.40)',
        children: [],
      },
    ];
    for (let i = 0; i < 40; i++) {
      scrims.push({
        type: 'XCUIElementTypeOther',
        frame: { x: 0, y: 200 + i, width: 390, height: 500 },
        visible: true,
        enabled: true,
        backgroundColor: 'rgba(0,0,0,0.40)',
        children: [],
      });
    }
    const iosTree = {
      type: 'XCUIElementTypeApplication',
      frame: { x: 0, y: 0, width: 390, height: 844 },
      visible: true,
      enabled: true,
      children: [
        {
          type: 'XCUIElementTypeOther',
          frame: { x: 0, y: 0, width: 390, height: 844 },
          visible: true,
          enabled: true,
          children: [
            {
              type: 'XCUIElementTypeSheet',
              label: 'EarlySheet',
              frame: { x: 0, y: 60, width: 390, height: 220 },
              visible: true,
              enabled: true,
              children: [
                {
                  type: 'XCUIElementTypeButton',
                  name: 'early-btn',
                  label: 'Hidden',
                  frame: { x: 40, y: 100, width: 120, height: 36 },
                  visible: true,
                  enabled: true,
                  children: [],
                },
              ],
            },
            ...scrims,
            {
              type: 'XCUIElementTypeSheet',
              label: 'TopSheet',
              frame: { x: 0, y: 600, width: 390, height: 244 },
              visible: true,
              enabled: true,
              children: [],
            },
          ],
        },
      ],
    };

    const { layers, occlusionNodes } = parseIosLayersWithRelations(iosTree);
    const occlusions = computeSharedFrameOpticalOcclusions(occlusionNodes, layers[0].viewport, true);
    expect(occlusions[1]).toBeDefined();
    const minTop = Math.min(...occlusions[1]!.map((r) => r.top));
    expect(minTop).toBe(0);
    expect(occlusions[1]!.length).toBeLessThanOrEqual(2);

    const shot = createSolidImage(390, 844, [255, 255, 255]);
    paintLowContrastButton(shot, 40, 100);
    const earlyRes = analyzeAtomsAndOptical({
      atoms: layers[1].atoms,
      viewport: layers[1].viewport,
      platform: 'ios',
      unit: 'pt',
      scaleFactor: 1,
      layer: layers[1].layer,
      opticalOcclusions: occlusions[1],
      decodedScreenshot: shot,
    });
    expect(earlyRes.findings.filter((f) => f.axis === 'optical')).toHaveLength(0);
  });

  it('#5: supports CSS Color 4 transparent/slash syntax and strict own-data reads across iOS array/root & macOS rect coordinates', () => {
    // CSS Color 4 & transparent keyword
    expect(parseNativeColorAlpha('transparent')).toBe(0);
    expect(parseNativeColorAlpha('TRANSPARENT')).toBe(0);
    expect(parseNativeColorAlpha('rgb(0 0 0 / 0%)')).toBe(0);
    expect(parseNativeColorAlpha('rgba(0 0 0 / 0%)')).toBe(0);
    expect(parseNativeColorAlpha('rgb(0 0 0 / 40%)')).toBeCloseTo(0.4, 5);
    expect(parseNativeColorAlpha('rgba(0 0 0 / 0.4)')).toBeCloseTo(0.4, 5);
    expect(parseNativeColorAlpha('rgb(0 0 0 / 100%)')).toBe(1);

    // Explicit transparent / rgba(0 0 0 / 0%) in iOS modal host must NOT trigger colorless dimming fallback
    for (const bg of ['transparent', 'rgba(0 0 0 / 0%)']) {
      const tree = {
        type: 'XCUIElementTypeApplication',
        frame: { x: 0, y: 0, width: 390, height: 844 },
        visible: true,
        enabled: true,
        children: [
          {
            type: 'XCUIElementTypeOther',
            frame: { x: 0, y: 0, width: 390, height: 844 },
            visible: true,
            enabled: true,
            children: [
              {
                type: 'XCUIElementTypeOther',
                frame: { x: 0, y: 0, width: 390, height: 844 },
                visible: true,
                enabled: true,
                backgroundColor: bg,
                children: [],
              },
              {
                type: 'XCUIElementTypeSheet',
                label: 'Sheet',
                frame: { x: 0, y: 360, width: 390, height: 484 },
                visible: true,
                enabled: true,
                children: [],
              },
            ],
          },
        ],
      };
      const b = parseIosLayersWithRelations(tree);
      const occ = computeSharedFrameOpticalOcclusions(b.occlusionNodes, b.layers[0].viewport, true);
      expect(occ[0]).toEqual([box(0, 360, 390, 484)]);
    }

    // Strict own-data reads on iOS children array index, root value, and root layoutMargins
    let getterHits = 0;
    const iosProto = {
      layoutMargins: { left: 12 },
      value: { type: 'XCUIElementTypeOther', frame: { x: 0, y: 0, width: 390, height: 844 }, children: [] },
    };
    const trappedChildren: unknown[] = [];
    Object.defineProperty(trappedChildren, '0', {
      enumerable: true,
      get() {
        getterHits++;
        return { type: 'XCUIElementTypeButton', label: 'Leak', frame: { x: 0, y: 0, width: 50, height: 30 }, children: [] };
      },
    });
    const iosRoot = Object.create(iosProto) as Record<string, unknown>;
    iosRoot.type = 'XCUIElementTypeApplication';
    iosRoot.frame = { x: 0, y: 0, width: 390, height: 844 };
    iosRoot.children = trappedChildren;
    const normIos = normalizeIosInput(iosRoot);
    expect(getterHits).toBe(0);
    expect(normIos.layoutMargins).toBeUndefined();
    expect(normIos.roots[0].children).toHaveLength(0);

    // Strict own-data reads on macOS frameLocalPt.left getter & prototype coordinates
    const rectProto = { left: 0, top: 0, right: 100, bottom: 32, width: 100, height: 32, midX: 50, midY: 16 };
    const trappedRect = Object.create(rectProto) as Record<string, unknown>;
    Object.defineProperty(trappedRect, 'left', {
      enumerable: true,
      get() {
        getterHits++;
        return 0;
      },
    });
    const macRaw = {
      id: 'n1',
      parentId: null,
      depth: 0,
      role: 'AXButton',
      subrole: null,
      roleCategory: 'button',
      title: 'OK',
      label: null,
      identifier: null,
      value: null,
      valueRedacted: false,
      enabled: true,
      focused: false,
      selected: null,
      frameGlobalPt: box(0, 0, 100, 32),
      frameLocalPt: trappedRect,
      clippedLocalPt: box(0, 0, 100, 32),
      isClippedByWindow: false,
      inTitlebar: false,
      inToolbar: false,
      inNavigation: false,
      children: [],
    };
    expect(() =>
      readAXNode(macRaw, 'root', 0, {
        maxDepth: 8,
        maxNodes: 32,
        redactInputValues: true,
        windowFrameLocalPt: null,
        seenIds: new Set(),
        count: 0,
        adapterRedactedCount: 0,
      }),
    ).toThrow(/Invalid macOS capture payload/);
    expect(getterHits).toBe(0);
  });
});
