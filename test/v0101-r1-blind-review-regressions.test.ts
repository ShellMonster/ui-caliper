import { describe, expect, it } from 'vitest';
import { parseAndroidLayersWithRelations } from '../src/adapters/android/layers.js';
import { normalizeIosInput } from '../src/adapters/ios/json.js';
import { parseIosLayersWithRelations } from '../src/adapters/ios/layers.js';
import { extractMacOSAtoms } from '../src/adapters/macos/mapper/atoms.js';
import { readAXNode } from '../src/adapters/macos/protocol/ax.js';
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

function makeLowContrastShot(width: number, height: number, btnX: number, btnY: number): PixelImage {
  const shot = createSolidImage(width, height, [255, 255, 255]);
  paintRect(shot, btnX, btnY, 120, 36, [245, 245, 245]);
  paintRect(shot, btnX + 32, btnY + 12, 56, 12, [175, 175, 175]);
  return shot;
}

describe('v0.10.1 R1 Blind Review Blockers #1–#3: Modal Backdrop Precision, O(N) Complexity & Sibling Order', () => {
  it('#1: never treats explicitly transparent alpha===0 scrims (rgba/hex/alpha) as modal dimming backdrops', () => {
    for (const transparentProps of [
      { backgroundColor: 'rgba(0,0,0,0)' },
      { backgroundColor: '#00000000' },
      { backgroundColor: 'rgba(0,0,0,0.50)', alpha: 0 },
    ]) {
      const iosTree = {
        type: 'XCUIElementTypeApplication',
        frame: { x: 0, y: 0, width: 390, height: 844 },
        visible: true,
        enabled: true,
        children: [
          {
            type: 'XCUIElementTypeButton',
            name: 'top-low-contrast',
            label: 'Action',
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
            children: [
              {
                type: 'XCUIElementTypeOther',
                frame: { x: 0, y: 0, width: 390, height: 844 },
                visible: true,
                enabled: true,
                ...transparentProps,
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

      const { layers, occlusionNodes } = parseIosLayersWithRelations(iosTree);
      const occlusions = computeSharedFrameOpticalOcclusions(occlusionNodes, layers[0].viewport, true);
      // Only the sheet surface [0,360,390x484] may occlude base, never the transparent y=0..360 area
      expect(occlusions[0]).toEqual([box(0, 360, 390, 484)]);

      const shot = makeLowContrastShot(390, 844, 40, 100);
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
        res.findings.some((f) => f.rule === 'low-contrast-text' && f.subject.testId === 'top-low-contrast'),
      ).toBe(true);
    }

    const androidTransparentXml = `
      <hierarchy rotation="0">
        <node class="android.widget.FrameLayout" bounds="[0,0][390,844]">
          <node class="android.widget.Button" text="TopBtn" bounds="[40,100][160,136]" />
          <node class="android.widget.FrameLayout" bounds="[0,0][390,844]">
            <node class="android.view.View" background-color="#00000000" bounds="[0,0][390,844]" />
            <node class="android.app.AlertDialog" bounds="[20,360][370,760]">
              <node class="android.widget.Button" text="OK" bounds="[240,680][340,728]" />
            </node>
          </node>
        </node>
      </hierarchy>
    `;
    const andBundle = parseAndroidLayersWithRelations(androidTransparentXml, {
      density: 1,
      screenWidthPx: 390,
      screenHeightPx: 844,
    });
    const andOcc = computeSharedFrameOpticalOcclusions(
      andBundle.occlusionNodes,
      andBundle.layers[0].viewport,
      true,
    );
    expect(andOcc[0]).toEqual([box(20, 360, 350, 400)]);
  });

  it('#2: never claims a page #FFF background behind base buttons for Popover/Menu or Sheet', () => {
    for (const overlayType of ['XCUIElementTypePopover', 'XCUIElementTypeSheet'] as const) {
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
            backgroundColor: '#FFFFFF',
            isOpaque: true,
            children: [],
          },
          {
            type: 'XCUIElementTypeButton',
            name: 'base-btn',
            label: 'Click',
            frame: { x: 40, y: 100, width: 120, height: 36 },
            visible: true,
            enabled: true,
            children: [],
          },
          {
            type: overlayType,
            label: 'Overlay',
            frame: { x: 180, y: 500, width: 180, height: 100 },
            visible: true,
            enabled: true,
            children: [],
          },
        ],
      };

      const { layers, occlusionNodes } = parseIosLayersWithRelations(iosTree);
      const occlusions = computeSharedFrameOpticalOcclusions(occlusionNodes, layers[0].viewport, true);
      expect(occlusions[0]).toEqual([box(180, 500, 180, 100)]);

      const shot = makeLowContrastShot(390, 844, 40, 100);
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
        res.findings.some((f) => f.rule === 'low-contrast-text' && f.subject.testId === 'base-btn'),
      ).toBe(true);
    }

    const androidBgBeforeBtnXml = `
      <hierarchy rotation="0">
        <node class="android.widget.FrameLayout" bounds="[0,0][390,844]">
          <node class="android.view.View" background-color="#FFFFFFFF" bounds="[0,0][390,844]" />
          <node class="android.widget.Button" text="BaseBtn" bounds="[40,100][160,136]" />
          <node class="android.widget.PopupWindow" bounds="[180,500][360,600]">
            <node class="android.widget.Button" text="Tip" bounds="[200,520][320,568]" />
          </node>
        </node>
      </hierarchy>
    `;
    const andBundle = parseAndroidLayersWithRelations(androidBgBeforeBtnXml, {
      density: 1,
      screenWidthPx: 390,
      screenHeightPx: 844,
    });
    const andOcc = computeSharedFrameOpticalOcclusions(
      andBundle.occlusionNodes,
      andBundle.layers[0].viewport,
      true,
    );
    expect(andOcc[0]).toEqual([box(180, 500, 180, 100)]);
  });

  it('#3: scales linearly O(N) on 640 alternating [scrim, modal] pairs and propagates sibling modal backdrop to earlier siblings only', () => {
    const pairs = 640;
    const iosChildren: Array<Record<string, unknown>> = [];
    for (let i = 0; i < pairs; i++) {
      iosChildren.push(
        {
          type: 'XCUIElementTypeOther',
          frame: { x: 0, y: 0, width: 390, height: 844 },
          visible: true,
          enabled: true,
          backgroundColor: 'rgba(0,0,0,0.40)',
          children: [],
        },
        {
          type: 'XCUIElementTypeSheet',
          label: `Sheet-${i}`,
          frame: { x: 0, y: 400, width: 390, height: 444 },
          visible: true,
          enabled: true,
          children: [],
        },
      );
    }
    const iosTree = {
      type: 'XCUIElementTypeApplication',
      frame: { x: 0, y: 0, width: 390, height: 844 },
      visible: true,
      enabled: true,
      children: iosChildren,
    };

    const t0 = performance.now();
    const { layers, occlusionNodes } = parseIosLayersWithRelations(iosTree);
    const totalBackdropRects = occlusionNodes.reduce((sum, n) => sum + (n.backdropRects?.length ?? 0), 0);
    const occlusions = computeSharedFrameOpticalOcclusions(occlusionNodes, layers[0].viewport, true);
    const elapsedMs = performance.now() - t0;

    expect(layers).toHaveLength(pairs + 1);
    expect(totalBackdropRects).toBe(pairs);
    expect(occlusions[0]).toEqual([box(0, 0, 390, 844)]);
    // Earlier sibling modal (layer-1) is occluded by later sibling modal's scrim; topmost modal is unoccluded
    expect(occlusions[1]).toEqual([box(0, 0, 390, 844)]);
    expect(occlusions[pairs]).toBeUndefined();
    expect(elapsedMs).toBeLessThan(250);
  });
});

describe('v0.10.1 R1 Blind Review Blockers #4 & #6: Grid Gap Integrity & Permutation Determinism', () => {
  it('#4A: detects all 7 sibling-gap-inconsistent findings when lower 3 rows of a 7x6 gapped grid shift down 10px', () => {
    const atoms: VisualAtom[] = [];
    for (let r = 0; r < 6; r++) {
      const y = 60 + r * (28 + 16) + (r >= 3 ? 10 : 0);
      for (let c = 0; c < 7; c++) {
        atoms.push(
          makeControlAtom(`g-${r}-${c}`, box(20 + c * (32 + 16), y, 32, 28), {
            subKind: 'button',
            directParentId: `/grid/row-${r}`,
          }),
        );
      }
    }
    const res = analyzeSpacingAndGeometry(atoms, { width: 420, height: 600 }, { platform: 'ios', unit: 'pt' });
    const gapFindings = res.findings.filter((f) => f.rule === 'sibling-gap-inconsistent');
    expect(gapFindings).toHaveLength(7);
  });

  it('#4B: detects gap defect in a same-width vertical list immediately to the right of a gapped grid', () => {
    const atoms: VisualAtom[] = [];
    // 4x3 gapped grid (gap=8)
    for (let r = 0; r < 3; r++) {
      for (let c = 0; c < 4; c++) {
        atoms.push(
          makeControlAtom(`m-${r}-${c}`, box(20 + c * 40, 60 + r * 36, 32, 28), {
            subKind: 'button',
            directParentId: `/mat/row-${r}`,
          }),
        );
      }
    }
    // Independent 6-item vertical list at x = 20 + 4*40 = 180 (aligned to col 4, lower 3 shifted down 10px)
    for (let i = 0; i < 6; i++) {
      const y = 60 + i * 36 + (i >= 3 ? 10 : 0);
      atoms.push(
        makeControlAtom(`list-${i}`, box(180, y, 32, 28), {
          subKind: 'button',
          directParentId: '/side-list',
        }),
      );
    }
    const res = analyzeSpacingAndGeometry(atoms, { width: 420, height: 600 }, { platform: 'ios', unit: 'pt' });
    const listFindings = res.findings.filter(
      (f) =>
        f.rule === 'sibling-gap-inconsistent' &&
        (f.subject.id.startsWith('list-') || f.anchor.id.startsWith('list-')),
    );
    expect(listFindings).toHaveLength(1);
  });

  it('#6: produces byte-identical RegularGrid partitions, RG IDs, and findings under arbitrary atom permutations with superimposed buttons', () => {
    const baseAtoms: VisualAtom[] = [];
    // Region B (lower y): 4x2 grid + superimposed 68-wide button at top-left
    for (let r = 0; r < 2; r++) {
      for (let c = 0; c < 4; c++) {
        baseAtoms.push(
          makeControlAtom(`b-${r}-${c}`, box(40 + c * 32, 300 + r * 28, 32, 28), {
            regionId: 'reg-b',
            directParentId: `/b/row-${r}`,
          }),
        );
      }
    }
    baseAtoms.push(
      makeControlAtom('b-overlay', box(40, 300, 68, 28), {
        regionId: 'reg-b',
        directParentId: '/b/overlay',
      }),
    );
    // Region A (upper y): 4x2 grid
    for (let r = 0; r < 2; r++) {
      for (let c = 0; c < 4; c++) {
        baseAtoms.push(
          makeControlAtom(`a-${r}-${c}`, box(40 + c * 32, 80 + r * 28, 32, 28), {
            regionId: 'reg-a',
            directParentId: `/a/row-${r}`,
          }),
        );
      }
    }

    const serialize = (atoms: readonly VisualAtom[]) => {
      const g = detectRegularGrids(atoms, new Map());
      return JSON.stringify({
        grids: g.grids.map((p) => ({
          id: p.id,
          bodyBounds: p.bodyBounds,
          bodyIds: Array.from(p.bodyAtomIds).sort(),
        })),
        spacing: analyzeSpacingAndGeometry(atoms, { width: 390, height: 600 }).findings.map(
          (f) => `${f.rule}:${f.subject.id}:${f.anchor.id}:${f.deltaPx}`,
        ),
        rails: analyzeRailGrid(atoms, { width: 390, height: 600 }).findings.map(
          (f) => `${f.rule}:${f.subject.id}:${f.anchor.id}:${f.deltaPx}`,
        ),
      });
    };

    const ref = serialize(baseAtoms);
    expect(JSON.parse(ref).grids).toHaveLength(2);
    expect(JSON.parse(ref).grids[0].id).toBe('RG-1');
    expect(JSON.parse(ref).grids[0].bodyBounds.top).toBe(80);
    expect(JSON.parse(ref).grids[1].id).toBe('RG-2');
    expect(JSON.parse(ref).grids[1].bodyBounds.top).toBe(300);

    // Reverse and deterministic pseudo-shuffles must all match byte-for-byte
    const reversed = [...baseAtoms].reverse();
    expect(serialize(reversed)).toBe(ref);

    for (let seed = 1; seed <= 5; seed++) {
      const shuffled = [...baseAtoms];
      let s = seed * 9301 + 49297;
      for (let i = shuffled.length - 1; i > 0; i--) {
        s = (s * 9301 + 49297) % 233280;
        const j = s % (i + 1);
        [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
      }
      expect(serialize(shuffled)).toBe(ref);
    }
  });
});

describe('v0.10.1 R1 Blind Review Blocker #5 & Hardening #1–#2: macOS Icon Truncation, Hex8 Order & Own-Data Safety', () => {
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

  function wrapMac(toolbarChildren: MacOSAXNodeSnapshot[]): MacOSCaptureResponse {
    const winRect = box(0, 0, 1440, 900);
    const bar = makeMacNode('ax-bar', 'AXToolbar', 'toolbar', box(0, 0, 1440, 56), {
      parentId: 'ax-root',
      children: toolbarChildren,
    });
    const root = makeMacNode('ax-root', 'AXWindow', 'window', winRect, {
      depth: 0,
      inToolbar: false,
      children: [bar],
    });
    return {
      schemaVersion: '1.0.0',
      platform: 'macos',
      unit: 'pt',
      status: 'ok',
      capturedAt: '2026-01-01T00:00:00.000Z',
      permissions: { accessibility: true, screenRecording: true },
      request: {
        pid: 1,
        bundleId: 'com.example.test',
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
        pid: 1,
        appName: 'Test',
        bundleId: 'com.example.test',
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
        toolbarHeightPt: 56,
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
        nodesVisited: 200,
        nodesEmitted: 200,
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

  it('#5: fails safe on truncated graphic subtree inspection and keeps nameless buttons with visible AXStaticText as text buttons', () => {
    // Case 5a: 30x30 "OK" button with AXImage + 135 AXGroups (exceeds 128-step budget) + trailing AXStaticText
    const manyGroups = Array.from({ length: 135 }, (_, i) =>
      makeMacNode(`ax-g-${i}`, 'AXGroup', 'container', box(20, 12, 30, 30), { parentId: 'ax-ok' }),
    );
    const okBtn = makeMacNode('ax-ok', 'AXButton', 'button', box(20, 12, 30, 30), {
      parentId: 'ax-bar',
      title: 'OK',
      typography: { fontSize: 13, fontWeight: 500 },
      children: [
        makeMacNode('ax-ok-img', 'AXImage', 'image', box(24, 20, 12, 12), { parentId: 'ax-ok' }),
        ...manyGroups,
        makeMacNode('ax-ok-txt', 'AXStaticText', 'text', box(36, 20, 12, 14), {
          parentId: 'ax-ok',
          title: 'OK',
        }),
      ],
    });
    const peerBtn = makeMacNode('ax-peer', 'AXButton', 'button', box(70, 8, 54, 38), {
      parentId: 'ax-bar',
      title: 'Cancel',
    });
    const extA = extractMacOSAtoms(wrapMac([okBtn, peerBtn]));
    const okAtom = extA.atoms.find((a) => a.id === 'macos-ax-ok');
    const okTypo = extA.typographySamples.find((s) => s.atomId === 'macos-ax-ok');
    expect(okAtom?.controlTag).toBe('button');
    expect(okAtom?.isGraphicControl).toBeUndefined();
    expect(okTypo?.role).not.toBe('excluded-decorative');
    expect(
      analyzeRailGrid(extA.atoms, { width: 1440, height: 900 }).findings.some(
        (f) => f.rule === 'row-height-inconsistent',
      ),
    ).toBe(true);

    // Case 5b: Nameless parent AXButton (no top-level title/label) containing AXImage + visible AXStaticText
    const namelessTextBtn = makeMacNode('ax-nameless', 'AXButton', 'button', box(20, 12, 30, 30), {
      parentId: 'ax-bar',
      children: [
        makeMacNode('ax-nl-img', 'AXImage', 'image', box(22, 20, 10, 10), { parentId: 'ax-nameless' }),
        makeMacNode('ax-nl-txt', 'AXStaticText', 'text', box(34, 20, 14, 14), {
          parentId: 'ax-nameless',
          title: 'Go',
        }),
      ],
    });
    const extB = extractMacOSAtoms(wrapMac([namelessTextBtn, peerBtn]));
    const nlAtom = extB.atoms.find((a) => a.id === 'macos-ax-nameless');
    expect(nlAtom?.controlTag).toBe('button');
    expect(nlAtom?.isGraphicControl).toBeUndefined();
    expect(nlAtom?.accessibleNameState).toBe('present');
    expect(
      analyzeRailGrid(extB.atoms, { width: 1440, height: 900 }).findings.some(
        (f) => f.rule === 'row-height-inconsistent',
      ),
    ).toBe(true);
  });

  it('Hardening #1: distinguishes Android #AARRGGBB vs CSS/iOS #RRGGBBAA 8-digit hex alpha order', () => {
    expect(parseNativeColorAlpha('#66FFFFFF', 'argb')).toBeCloseTo(0x66 / 255, 5);
    expect(parseNativeColorAlpha('#66FFFFFF', 'rgba')).toBe(1);
    expect(parseNativeColorAlpha('#FFFFFF66', 'rgba')).toBeCloseTo(0x66 / 255, 5);
    expect(parseNativeColorAlpha('#FFFFFF66', 'argb')).toBe(1);
    expect(parseNativeColorAlpha('#00000000', 'argb')).toBe(0);
    expect(parseNativeColorAlpha('#00000000', 'rgba')).toBe(0);
    expect(parseNativeColorAlpha('#GGGGGGGG', 'rgba')).toBeUndefined();
    expect(isExplicitlyOpaqueNativeColor('#FFFFFF66', 'rgba')).toBe(false);
    expect(isExplicitlyOpaqueNativeColor('#66FFFFFF', 'rgba')).toBe(true);
  });

  it('Hardening #2: reads macOS AX nodes and iOS JSON nodes strictly via own data descriptors without invoking getters', () => {
    let getterHits = 0;
    const proto = { title: 'proto-leak', backgroundColor: 'rgba(0,0,0,0.40)' };
    const macRaw = Object.create(proto) as Record<string, unknown>;
    Object.assign(macRaw, {
      id: 'n1',
      parentId: null,
      depth: 0,
      role: 'AXButton',
      subrole: null,
      roleCategory: 'button',
      label: null,
      identifier: null,
      value: null,
      valueRedacted: false,
      enabled: true,
      focused: false,
      selected: null,
      frameGlobalPt: box(0, 0, 100, 32),
      frameLocalPt: box(0, 0, 100, 32),
      clippedLocalPt: box(0, 0, 100, 32),
      isClippedByWindow: false,
      inTitlebar: false,
      inToolbar: false,
      inNavigation: false,
      children: [],
    });
    Object.defineProperty(macRaw, 'identifier', {
      enumerable: true,
      get() {
        getterHits++;
        return 'trap';
      },
    });
    const parsedMac = readAXNode(macRaw, 'root', 0, {
      maxDepth: 8,
      maxNodes: 32,
      redactInputValues: true,
      windowFrameLocalPt: null,
      seenIds: new Set(),
      count: 0,
      adapterRedactedCount: 0,
    });
    expect(getterHits).toBe(0);
    expect(parsedMac.title).toBeNull();
    expect(parsedMac.identifier).toBeNull();

    const iosRaw = Object.create(proto) as Record<string, unknown>;
    Object.assign(iosRaw, {
      type: 'XCUIElementTypeOther',
      frame: { x: 0, y: 0, width: 390, height: 844 },
      children: [],
    });
    Object.defineProperty(iosRaw, 'alpha', {
      enumerable: true,
      get() {
        getterHits++;
        return 0.5;
      },
    });
    const iosNorm = normalizeIosInput(iosRaw);
    expect(getterHits).toBe(0);
    expect(iosNorm.roots[0].backgroundAlpha).toBeUndefined();
    expect(iosNorm.roots[0].nodeAlpha).toBeUndefined();
  });
});
