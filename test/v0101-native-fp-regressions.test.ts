import { describe, expect, it } from 'vitest';
import { parseAndroidLayersWithRelations } from '../src/adapters/android/layers.js';
import { parseIosLayersWithRelations } from '../src/adapters/ios/layers.js';
import { extractMacOSAtoms } from '../src/adapters/macos/mapper/atoms.js';
import type { MacOSAXNodeSnapshot, MacOSCaptureResponse } from '../src/adapters/macos/types.js';
import { computeSharedFrameOpticalOcclusions } from '../src/adapters/native-layer-occlusions.js';
import {
  isExplicitlyOpaqueNativeColor,
  parseNativeColorAlpha,
} from '../src/adapters/native-typography.js';
import { makeBoxRect } from '../src/core/geometry.js';
import { analyzeAtomsAndOptical } from '../src/core/pipeline.js';
import type { PixelImage } from '../src/core/png-codec.js';
import { analyzeRailGrid } from '../src/core/rails/analyze.js';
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
    subKind: 'pill',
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

function paintRect(img: PixelImage, x: number, y: number, w: number, h: number, rgb: readonly [number, number, number]): void {
  const x0 = Math.max(0, Math.floor(x));
  const y0 = Math.max(0, Math.floor(y));
  const x1 = Math.min(img.width, Math.ceil(x + w));
  const y1 = Math.min(img.height, Math.ceil(y + h));
  for (let py = y0; py < y1; py++) {
    for (let px = x0; px < x1; px++) {
      const o = (py * img.width + px) * 4;
      img.data[o] = rgb[0];
      img.data[o + 1] = rgb[1];
      img.data[o + 2] = rgb[2];
      img.data[o + 3] = 255;
    }
  }
}

function buildMatrixAtoms(opts?: {
  readonly sparseEnds?: boolean;
  readonly rowGapPx?: number;
  readonly colGapPx?: number;
  readonly headerHeight?: number;
  readonly extraBodyRowOffsetY?: { readonly row: number; readonly dy: number };
  readonly driftCell?: { readonly row: number; readonly col: number; readonly dx: number };
  readonly driftFirstNavX?: number;
}): VisualAtom[] {
  const originX = 83;
  const cellW = 32;
  const cellH = 28;
  const colGap = opts?.colGapPx ?? 0;
  const rowGap = opts?.rowGapPx ?? 0;
  const stepX = cellW + colGap;
  const stepY = cellH + rowGap;
  const navY = 518;
  const navH = 32;
  const headerY = navY + navH + 8;
  const headerH = opts?.headerHeight ?? 16;
  const bodyTop = headerY + headerH + 8;
  const totalGridW = 7 * cellW + 6 * colGap;

  const atoms: VisualAtom[] = [
    makeControlAtom('nav-prev', box(originX + (opts?.driftFirstNavX ?? 0), navY, 28, navH), {
      subKind: 'button',
      controlTag: 'icon-button',
      directParentId: '/sheet/nav',
    }),
    makeControlAtom('nav-month', box(originX + 57, navY, 35, navH), {
      subKind: 'pill',
      directParentId: '/sheet/nav',
    }),
    makeControlAtom('nav-year', box(originX + 122, navY, 45, navH), {
      subKind: 'pill',
      directParentId: '/sheet/nav',
    }),
    makeControlAtom('nav-next', box(originX + totalGridW - 28, navY, 28, navH), {
      subKind: 'button',
      controlTag: 'icon-button',
      directParentId: '/sheet/nav',
    }),
  ];

  for (let c = 0; c < 7; c++) {
    atoms.push(
      makeControlAtom(`hdr-${c}`, box(originX + c * stepX, headerY, cellW, headerH), {
        subKind: 'pill',
        isDisabled: true,
        directParentId: '/sheet/grid/hdr-row',
      }),
    );
  }

  let accDy = 0;
  for (let r = 0; r < 6; r++) {
    if (opts?.extraBodyRowOffsetY?.row === r) accDy += opts.extraBodyRowOffsetY.dy;
    const y = bodyTop + r * stepY + accDy;
    for (let c = 0; c < 7; c++) {
      if (opts?.sparseEnds && ((r === 0 && c < 4) || (r === 5 && c > 1))) continue;
      const dx = opts?.driftCell?.row === r && opts.driftCell.col === c ? opts.driftCell.dx : 0;
      atoms.push(
        makeControlAtom(`cell-${r}-${c}`, box(originX + c * stepX + dx, y, cellW, cellH), {
          subKind: 'pill',
          isDisabled: r === 0 && c < 2,
          directParentId: `/sheet/grid/row-${r}`,
        }),
      );
    }
  }
  return atoms;
}

describe('v0.10.1 Issue 1: Regular 2D Matrix / Grid Partition SSOT', () => {
  const viewport = { width: 390, height: 844 };

  it('exempts multi-parent 7x6 zero-gap grid crowding, partition boundary gaps, and internal column x-rail drift', () => {
    const atoms = buildMatrixAtoms();
    const detected = detectRegularGrids(atoms, new Map());
    expect(detected.grids).toHaveLength(1);
    expect(detected.grids[0].colCount).toBe(7);
    expect(detected.grids[0].headerAtomIds.size).toBe(7);
    expect(detected.grids[0].bodyAtomIds.size).toBe(42);

    const spacing = analyzeSpacingAndGeometry(atoms, viewport, { platform: 'ios', unit: 'pt' });
    const rails = analyzeRailGrid(atoms, viewport);
    expect(spacing.findings.filter((f) => f.rule === 'element-crowded')).toHaveLength(0);
    expect(spacing.findings.filter((f) => f.rule === 'sibling-gap-inconsistent')).toHaveLength(0);
    expect(
      rails.findings.filter((f) => f.rule === 'x-rail-left-drift' || f.rule === 'x-rail-right-drift'),
    ).toHaveLength(0);
  });

  it('handles sparse first/last rows in a 7-column matrix without false positives', () => {
    const atoms = buildMatrixAtoms({ sparseEnds: true });
    const detected = detectRegularGrids(atoms, new Map());
    expect(detected.grids).toHaveLength(1);
    expect(detected.grids[0].bodyAtomIds.size).toBe(3 + 4 * 7 + 2);

    const spacing = analyzeSpacingAndGeometry(atoms, viewport, { platform: 'ios', unit: 'pt' });
    const rails = analyzeRailGrid(atoms, viewport);
    expect(spacing.findings.filter((f) => f.rule === 'element-crowded')).toHaveLength(0);
    expect(spacing.findings.filter((f) => f.rule === 'sibling-gap-inconsistent')).toHaveLength(0);
    expect(
      rails.findings.filter((f) => f.rule === 'x-rail-left-drift' || f.rule === 'x-rail-right-drift'),
    ).toHaveLength(0);
  });

  it('exempts a 3x3 zero-gap keypad matrix from element-crowded', () => {
    const atoms: VisualAtom[] = [];
    for (let r = 0; r < 3; r++) {
      for (let c = 0; c < 3; c++) {
        atoms.push(
          makeControlAtom(`k-${r}-${c}`, box(60 + c * 80, 200 + r * 52, 80, 52), {
            subKind: 'button',
            directParentId: `/keypad/row-${r}`,
          }),
        );
      }
    }
    const spacing = analyzeSpacingAndGeometry(atoms, viewport, { platform: 'ios', unit: 'pt' });
    expect(spacing.findings.filter((f) => f.rule === 'element-crowded')).toHaveLength(0);
  });

  it('anti-regression: still flags 1D crowded button row and 2x2 crowded buttons', () => {
    const row1d = [0, 1, 2, 3].map((i) =>
      makeControlAtom(`b-${i}`, box(20 + i * 70, 100, 70, 44), {
        subKind: 'button',
        directParentId: '/bar',
      }),
    );
    expect(
      analyzeSpacingAndGeometry(row1d, viewport, { platform: 'ios', unit: 'pt' }).findings.filter(
        (f) => f.rule === 'element-crowded',
      ).length,
    ).toBeGreaterThanOrEqual(3);

    const grid2x2: VisualAtom[] = [];
    for (let r = 0; r < 2; r++) {
      for (let c = 0; c < 2; c++) {
        grid2x2.push(
          makeControlAtom(`g2-${r}-${c}`, box(40 + c * 80, 120 + r * 44, 80, 44), {
            subKind: 'button',
            directParentId: `/g2/row-${r}`,
          }),
        );
      }
    }
    expect(
      analyzeSpacingAndGeometry(grid2x2, viewport, { platform: 'ios', unit: 'pt' }).findings.filter(
        (f) => f.rule === 'element-crowded',
      ).length,
    ).toBeGreaterThanOrEqual(2);
  });

  it('anti-regression: still flags uneven vertical list gaps and abnormal row gaps inside a matrix body', () => {
    const list = [
      makeControlAtom('l0', box(20, 100, 200, 44), { subKind: 'button', directParentId: '/list' }),
      makeControlAtom('l1', box(20, 152, 200, 44), { subKind: 'button', directParentId: '/list' }),
      makeControlAtom('l2', box(20, 204, 200, 44), { subKind: 'button', directParentId: '/list' }),
      makeControlAtom('l3', box(20, 264, 200, 44), { subKind: 'button', directParentId: '/list' }),
    ];
    expect(
      analyzeSpacingAndGeometry(list, viewport, { platform: 'ios', unit: 'pt' }).findings.some(
        (f) => f.rule === 'sibling-gap-inconsistent',
      ),
    ).toBe(true);

    const brokenGrid = buildMatrixAtoms({ extraBodyRowOffsetY: { row: 4, dy: 8 } });
    expect(
      analyzeSpacingAndGeometry(brokenGrid, viewport, { platform: 'ios', unit: 'pt' }).findings.some(
        (f) => f.rule === 'sibling-gap-inconsistent',
      ),
    ).toBe(true);
  });

  it('anti-regression: still flags a drifted cell inside a gapped matrix and outer-edge drift above a matrix', () => {
    const driftedCellAtoms = buildMatrixAtoms({
      colGapPx: 8,
      rowGapPx: 8,
      driftCell: { row: 2, col: 3, dx: -4 },
    });
    const cellRails = analyzeRailGrid(driftedCellAtoms, { width: 420, height: 900 });
    expect(
      cellRails.findings.some((f) => f.rule === 'x-rail-left-drift' && f.subject.id === 'cell-2-3'),
    ).toBe(true);
    const cellSpacing = analyzeSpacingAndGeometry(
      driftedCellAtoms,
      { width: 420, height: 900 },
      { platform: 'ios', unit: 'pt' },
    );
    expect(
      cellSpacing.findings.some(
        (f) =>
          f.rule === 'sibling-gap-inconsistent' &&
          (f.subject.id === 'cell-2-3' || f.anchor.id === 'cell-2-3'),
      ),
    ).toBe(true);

    const navRails = analyzeRailGrid(buildMatrixAtoms({ driftFirstNavX: 4 }), viewport);
    expect(
      navRails.findings.some((f) => f.rule === 'x-rail-left-drift' && f.subject.id === 'nav-prev'),
    ).toBe(true);
  });
});

describe('v0.10.1 Issue 2: Multi-Layer Modal/Sheet Backdrop Optical Occlusion', () => {
  it('parses rgb/rgba/hex alpha channels consistently without treating translucent scrims as opaque', () => {
    expect(parseNativeColorAlpha('rgba(0,0,0,0.40)')).toBeCloseTo(0.4, 5);
    expect(parseNativeColorAlpha('rgba(255, 255, 255, 1.00)')).toBe(1);
    expect(parseNativeColorAlpha('rgb(12, 34, 56)')).toBe(1);
    expect(parseNativeColorAlpha('#66000000')).toBeCloseTo(0x66 / 255, 5);
    expect(parseNativeColorAlpha('rgba(300,0,0,0.5)')).toBeUndefined();
    expect(isExplicitlyOpaqueNativeColor('rgba(0,0,0,0.40)')).toBe(false);
    expect(isExplicitlyOpaqueNativeColor('rgba(255,255,255,1.00)')).toBe(true);
    expect(isExplicitlyOpaqueNativeColor('#66000000')).toBe(false);
    expect(isExplicitlyOpaqueNativeColor('#FF112233')).toBe(true);
  });

  it('occludes base-layer optical checks under an iOS sheet scrim while keeping active sheet optical checks live', () => {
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
              type: 'XCUIElementTypeOther',
              name: 'main-content',
              frame: { x: 0, y: 0, width: 390, height: 844 },
              visible: true,
              enabled: true,
              children: [
                {
                  type: 'XCUIElementTypeButton',
                  name: 'base-pill',
                  label: 'Origin',
                  frame: { x: 40, y: 120, width: 120, height: 32 },
                  visible: true,
                  enabled: true,
                  isOpaque: true,
                  children: [],
                },
              ],
            },
            {
              type: 'XCUIElementTypeOther',
              frame: { x: 0, y: 0, width: 390, height: 844 },
              visible: true,
              enabled: true,
              children: [
                {
                  type: 'XCUIElementTypeOther',
                  visible: true,
                  enabled: true,
                  backgroundColor: 'rgba(0,0,0,0.40)',
                  frame: { x: 0, y: 0, width: 390, height: 844 },
                  children: [],
                },
                {
                  type: 'XCUIElementTypeSheet',
                  name: 'modal-sheet',
                  label: 'Picker',
                  visible: true,
                  enabled: true,
                  isOpaque: true,
                  backgroundColor: 'rgba(255,255,255,1.00)',
                  frame: { x: 0, y: 400, width: 390, height: 444 },
                  children: [
                    {
                      type: 'XCUIElementTypeButton',
                      name: 'sheet-cta',
                      label: 'Apply',
                      frame: { x: 40, y: 460, width: 120, height: 36 },
                      visible: true,
                      enabled: true,
                      isOpaque: true,
                      children: [],
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
    };

    const { layers, occlusionNodes } = parseIosLayersWithRelations(iosTree);
    expect(layers).toHaveLength(2);
    const occlusions = computeSharedFrameOpticalOcclusions(occlusionNodes, layers[0].viewport, true);
    expect(occlusions[0]).toEqual([box(0, 0, 390, 844)]);
    expect(occlusions[1]).toBeUndefined();

    const shot = createSolidImage(390, 844, [150, 150, 150]);
    paintRect(shot, 40, 120, 120, 32, [145, 145, 145]);
    paintRect(shot, 72, 130, 56, 12, [110, 110, 110]);
    paintRect(shot, 0, 400, 390, 444, [255, 255, 255]);
    paintRect(shot, 40, 460, 120, 36, [245, 245, 245]);
    paintRect(shot, 72, 472, 56, 12, [175, 175, 175]);

    const baseAnalysis = analyzeAtomsAndOptical({
      atoms: layers[0].atoms,
      viewport: layers[0].viewport,
      platform: 'ios',
      unit: 'pt',
      scaleFactor: 1,
      layer: layers[0].layer,
      opticalOcclusions: occlusions[0],
      decodedScreenshot: shot,
    });
    expect(baseAnalysis.findings.filter((f) => f.axis === 'optical')).toHaveLength(0);

    const sheetAnalysis = analyzeAtomsAndOptical({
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
      sheetAnalysis.findings.some((f) => f.rule === 'low-contrast-text' && f.subject.testId === 'sheet-cta'),
    ).toBe(true);

    // Anti-regression: single-layer unoccluded base button MUST still trigger optical checks
    const unoccludedBase = analyzeAtomsAndOptical({
      atoms: layers[0].atoms,
      viewport: layers[0].viewport,
      platform: 'ios',
      unit: 'pt',
      scaleFactor: 1,
      decodedScreenshot: shot,
    });
    expect(
      unoccludedBase.findings.some((f) => f.rule === 'low-contrast-text' && f.subject.testId === 'base-pill'),
    ).toBe(true);
  });

  it('recognizes colorless fullscreen dimming sibling in dedicated iOS modal host and Android translucent scrim', () => {
    const colorlessIosSheet = {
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
            { type: 'XCUIElementTypeOther', frame: { x: 0, y: 0, width: 390, height: 844 }, visible: true, enabled: true, children: [] },
            { type: 'XCUIElementTypeSheet', label: 'Modal', frame: { x: 0, y: 360, width: 390, height: 484 }, visible: true, enabled: true, children: [] },
          ],
        },
      ],
    };
    const iosBundle = parseIosLayersWithRelations(colorlessIosSheet);
    const iosOcc = computeSharedFrameOpticalOcclusions(iosBundle.occlusionNodes, iosBundle.layers[0].viewport, true);
    expect(iosOcc[0]).toEqual([box(0, 0, 390, 844)]);
    expect(iosOcc[1]).toBeUndefined();

    const androidXml = `
      <hierarchy rotation="0">
        <node class="android.widget.FrameLayout" bounds="[0,0][390,844]">
          <node class="android.widget.Button" text="BaseBtn" bounds="[30,100][170,148]" />
          <node class="android.widget.FrameLayout" bounds="[0,0][390,844]">
            <node class="android.view.View" background-color="#66000000" bounds="[0,0][390,844]" />
            <node class="android.app.AlertDialog" bounds="[30,300][360,600]">
              <node class="android.widget.Button" text="OK" bounds="[220,520][340,568]" />
            </node>
          </node>
        </node>
      </hierarchy>
    `;
    const androidBundle = parseAndroidLayersWithRelations(androidXml, {
      density: 1,
      screenWidthPx: 390,
      screenHeightPx: 844,
    });
    const androidOcc = computeSharedFrameOpticalOcclusions(
      androidBundle.occlusionNodes,
      androidBundle.layers[0].viewport,
      true,
    );
    expect(androidOcc[0]).toEqual([box(0, 0, 390, 844)]);
    expect(androidOcc[1]).toBeUndefined();
  });

  it('anti-regression: local popover without fullscreen backdrop only occludes its own surface rect', () => {
    const popoverTree = {
      type: 'XCUIElementTypeApplication',
      frame: { x: 0, y: 0, width: 390, height: 844 },
      visible: true,
      enabled: true,
      children: [
        { type: 'XCUIElementTypeButton', name: 'top-btn', label: 'Visible', frame: { x: 40, y: 120, width: 120, height: 36 }, visible: true, enabled: true, children: [] },
        { type: 'XCUIElementTypePopover', name: 'mini-pop', label: 'Tip', frame: { x: 200, y: 500, width: 150, height: 80 }, visible: true, enabled: true, children: [] },
      ],
    };
    const { layers, occlusionNodes } = parseIosLayersWithRelations(popoverTree);
    const occlusions = computeSharedFrameOpticalOcclusions(occlusionNodes, layers[0].viewport, true);
    expect(occlusions[0]).toEqual([box(200, 500, 150, 80)]);

    const shot = createSolidImage(390, 844, [255, 255, 255]);
    paintRect(shot, 40, 120, 120, 36, [245, 245, 245]);
    paintRect(shot, 72, 132, 56, 12, [175, 175, 175]);

    const res = analyzeAtomsAndOptical({
      atoms: layers[0].atoms,
      viewport: layers[0].viewport,
      platform: 'ios',
      unit: 'pt',
      scaleFactor: 1,
      layer: layers[0].layer,
      opticalOcclusions: occlusions[0],
      decodedScreenshot: shot,
    });
    expect(
      res.findings.some((f) => f.rule === 'low-contrast-text' && f.subject.testId === 'top-btn'),
    ).toBe(true);
  });
});

describe('v0.10.1 Issue 3: macOS / Generic Compact Icon & Stepper Buttons in row-height-inconsistent', () => {
  function makeMacNode(
    id: string,
    role: string,
    roleCategory: MacOSAXNodeSnapshot['roleCategory'],
    rect: BoxRect,
    overrides: Partial<MacOSAXNodeSnapshot> = {},
  ): MacOSAXNodeSnapshot {
    return {
      id,
      parentId: null,
      depth: 1,
      role,
      subrole: null,
      roleCategory,
      title: null,
      label: null,
      identifier: null,
      value: null,
      valueRedacted: false,
      enabled: true,
      focused: false,
      selected: null,
      frameGlobalPt: rect,
      frameLocalPt: rect,
      clippedLocalPt: rect,
      isClippedByWindow: false,
      inTitlebar: false,
      inToolbar: true,
      inNavigation: false,
      children: [],
      ...overrides,
    };
  }

  function wrapMacResponse(toolbarChildren: MacOSAXNodeSnapshot[]): MacOSCaptureResponse {
    const winRect = box(0, 0, 1440, 900);
    const barRect = box(196, 0, 1244, 57);
    const toolbar = makeMacNode('ax-bar', 'AXToolbar', 'toolbar', barRect, {
      parentId: 'ax-root',
      children: toolbarChildren,
    });
    const root = makeMacNode('ax-root', 'AXWindow', 'window', winRect, {
      depth: 0,
      inToolbar: false,
      children: [toolbar],
    });
    return {
      schemaVersion: '1.0.0',
      platform: 'macos',
      unit: 'pt',
      status: 'ok',
      capturedAt: '2026-01-01T00:00:00.000Z',
      permissions: { accessibility: true, screenRecording: true },
      request: {
        pid: 100,
        bundleId: 'com.example.sample',
        windowId: 1,
        windowTitle: null,
        geometryOnly: false,
        screenshotOutPath: null,
        maxDepth: 16,
        maxNodes: 2000,
        timeoutMs: 10000,
        redactInputValues: true,
      },
      display: null,
      displays: [],
      window: {
        windowId: 1,
        pid: 100,
        appName: 'SampleApp',
        bundleId: 'com.example.sample',
        title: 'Main',
        role: 'AXWindow',
        subrole: 'AXStandardWindow',
        isMain: true,
        isFocused: true,
        frameGlobalPt: winRect,
        frameLocalPt: winRect,
        visibleFrameGlobalPt: winRect,
        visibleFrameLocalPt: winRect,
        isClippedByDisplay: false,
        contentRectLocalPt: winRect,
        titlebarHeightPt: 28,
        toolbarHeightPt: 57,
        coordinateSpace: {
          globalOriginPt: { x: 0, y: 0 },
          localOriginPt: { x: 0, y: 0 },
          globalYAxis: 'down',
          scaleFactor: 2,
        },
      },
      screenshot: {
        status: 'not_attempted',
        format: null,
        filePath: null,
        scaleFactor: null,
        logicalSizePt: null,
        physicalSizePx: null,
        contentRectLocalPt: null,
        failureReason: null,
      },
      root,
      stats: {
        nodesVisited: 20,
        nodesEmitted: 20,
        prunedHiddenCount: 0,
        prunedOffscreenCount: 0,
        prunedDepthCount: 0,
        prunedNodeCapCount: 0,
        redactedValueCount: 0,
        maxDepthReached: 4,
        truncated: false,
        truncationReason: null,
        elapsedMs: 1,
      },
      warnings: [],
      error: null,
    };
  }

  it('classifies macOS image-only AXButtons with accessible names as icon-button and avoids row-height false positives', () => {
    const comboA = makeMacNode('ax-combo-a', 'AXGroup', 'container', box(211, 11, 735, 36), {
      parentId: 'ax-bar',
      children: [
        makeMacNode('ax-from', 'AXPopUpButton', 'field', box(212, 12, 348, 34), {
          parentId: 'ax-combo-a',
          title: 'Origin',
          label: 'Origin',
          children: [makeMacNode('ax-from-txt', 'AXStaticText', 'text', box(222, 19, 40, 19), { parentId: 'ax-from', title: 'Alpha' })],
        }),
        makeMacNode('ax-swap', 'AXButton', 'button', box(564, 14, 30, 30), {
          parentId: 'ax-combo-a',
          title: 'Swap items',
          label: 'Swap items',
          children: [makeMacNode('ax-swap-img', 'AXImage', 'image', box(572, 22, 14, 14), { parentId: 'ax-swap' })],
        }),
        makeMacNode('ax-to', 'AXPopUpButton', 'field', box(598, 12, 347, 34), {
          parentId: 'ax-combo-a',
          title: 'Destination',
          label: 'Destination',
          children: [makeMacNode('ax-to-txt', 'AXStaticText', 'text', box(608, 19, 40, 19), { parentId: 'ax-to', title: 'Beta' })],
        }),
      ],
    });
    const comboB = makeMacNode('ax-combo-b', 'AXGroup', 'container', box(956, 11, 180, 36), {
      parentId: 'ax-bar',
      children: [
        makeMacNode('ax-step-prev', 'AXButton', 'button', box(960, 13, 28, 32), {
          parentId: 'ax-combo-b',
          title: 'Previous day',
          label: 'Previous day',
          enabled: false,
          children: [makeMacNode('ax-step-prev-img', 'AXImage', 'image', box(967, 22, 14, 14), { parentId: 'ax-step-prev' })],
        }),
        makeMacNode('ax-date', 'AXPopUpButton', 'field', box(990, 13, 112, 32), {
          parentId: 'ax-combo-b',
          title: 'Date',
          label: 'Date',
          children: [makeMacNode('ax-date-txt', 'AXStaticText', 'text', box(1018, 20, 46, 18), { parentId: 'ax-date', title: 'Jan 1' })],
        }),
        makeMacNode('ax-step-next', 'AXButton', 'button', box(1104, 13, 28, 32), {
          parentId: 'ax-combo-b',
          title: 'Next day',
          label: 'Next day',
          children: [makeMacNode('ax-step-img', 'AXImage', 'image', box(1111, 22, 14, 14), { parentId: 'ax-step-next' })],
        }),
      ],
    });
    const filterBtn = makeMacNode('ax-filter', 'AXButton', 'button', box(1248, 11, 93, 36), {
      parentId: 'ax-bar',
      title: 'Filters',
      label: 'Filters',
      children: [
        makeMacNode('ax-filter-img', 'AXImage', 'image', box(1260, 22, 14, 14), { parentId: 'ax-filter' }),
        makeMacNode('ax-filter-txt', 'AXStaticText', 'text', box(1280, 20, 49, 18), { parentId: 'ax-filter', title: 'Filters' }),
      ],
    });

    const extracted = extractMacOSAtoms(wrapMacResponse([comboA, comboB, filterBtn]));
    const swapAtom = extracted.atoms.find((a) => a.id === 'macos-ax-swap');
    const stepAtom = extracted.atoms.find((a) => a.id === 'macos-ax-step-next');
    const filterAtom = extracted.atoms.find((a) => a.id === 'macos-ax-filter');

    expect(swapAtom?.controlTag).toBe('icon-button');
    expect(swapAtom?.isGraphicControl).toBe(true);
    expect(swapAtom?.isCircularControl).toBe(true);
    expect(swapAtom?.accessibleNameState).toBe('present');

    expect(stepAtom?.controlTag).toBe('icon-button');
    expect(stepAtom?.isGraphicControl).toBe(true);
    expect(stepAtom?.isCircularControl).toBe(true);
    expect(stepAtom?.accessibleNameState).toBe('present');

    expect(filterAtom?.controlTag).toBe('button');
    expect(filterAtom?.isGraphicControl).toBeUndefined();

    const rails = analyzeRailGrid(extracted.atoms, { width: 1440, height: 900 });
    expect(rails.findings.filter((f) => f.rule === 'row-height-inconsistent')).toHaveLength(0);
  });

  it('anti-regression: still flags real row-height mismatches between text buttons, popups, and peer icon buttons', () => {
    const btnA = makeMacNode('ax-b1', 'AXButton', 'button', box(220, 12, 84, 32), {
      parentId: 'ax-bar',
      title: 'Save',
      children: [makeMacNode('ax-b1-txt', 'AXStaticText', 'text', box(240, 20, 44, 16), { parentId: 'ax-b1', title: 'Save' })],
    });
    const btnB = makeMacNode('ax-b2', 'AXButton', 'button', box(320, 8, 84, 40), {
      parentId: 'ax-bar',
      title: 'Cancel',
      children: [makeMacNode('ax-b2-txt', 'AXStaticText', 'text', box(340, 20, 44, 16), { parentId: 'ax-b2', title: 'Cancel' })],
    });
    expect(
      analyzeRailGrid(extractMacOSAtoms(wrapMacResponse([btnA, btnB])).atoms, { width: 1440, height: 900 }).findings.some(
        (f) => f.rule === 'row-height-inconsistent',
      ),
    ).toBe(true);

    const popup = makeMacNode('ax-pop', 'AXPopUpButton', 'field', box(220, 12, 120, 34), { parentId: 'ax-bar', title: 'Region' });
    const action = makeMacNode('ax-act', 'AXButton', 'button', box(356, 7, 92, 44), { parentId: 'ax-bar', title: 'Search' });
    expect(
      analyzeRailGrid(extractMacOSAtoms(wrapMacResponse([popup, action])).atoms, { width: 1440, height: 900 }).findings.some(
        (f) => f.rule === 'row-height-inconsistent',
      ),
    ).toBe(true);

    const iconSmall = makeMacNode('ax-ic1', 'AXButton', 'button', box(220, 15, 28, 28), {
      parentId: 'ax-bar',
      title: 'Zoom out',
      children: [makeMacNode('ax-ic1-img', 'AXImage', 'image', box(227, 22, 14, 14), { parentId: 'ax-ic1' })],
    });
    const iconLarge = makeMacNode('ax-ic2', 'AXButton', 'button', box(264, 11, 36, 36), {
      parentId: 'ax-bar',
      title: 'Zoom in',
      children: [makeMacNode('ax-ic2-img', 'AXImage', 'image', box(275, 22, 14, 14), { parentId: 'ax-ic2' })],
    });
    expect(
      analyzeRailGrid(extractMacOSAtoms(wrapMacResponse([iconSmall, iconLarge])).atoms, { width: 1440, height: 900 }).findings.some(
        (f) => f.rule === 'row-height-inconsistent',
      ),
    ).toBe(true);
  });

  it('exempts cross-parent centered compact non-circular icon stepper button vs external text button', () => {
    const atoms: VisualAtom[] = [
      makeControlAtom('stepper-next', box(300, 13, 24, 32), {
        subKind: 'button',
        controlTag: 'icon-button',
        isGraphicControl: true,
        isCircularControl: false,
        directParentId: 'combo-date',
      }),
      makeControlAtom('ext-filter', box(340, 11, 44, 36), {
        subKind: 'button',
        controlTag: 'button',
        directParentId: 'toolbar-root',
      }),
    ];
    const res = analyzeRailGrid(atoms, { width: 800, height: 600 });
    expect(res.findings.filter((f) => f.rule === 'row-height-inconsistent')).toHaveLength(0);
  });
});
