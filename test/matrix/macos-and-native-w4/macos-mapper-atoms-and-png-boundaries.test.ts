import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { extractMacOSAtoms } from '../../../src/adapters/macos/mapper/atoms.js';
import {
  validateExplicitMacOSScreenshotPng,
  validateScreenshotMetadataAgainstWindow,
} from '../../../src/adapters/macos/mapper/png.js';
import {
  adaptMacOSCaptureResponse,
  buildMacOSSnapshot,
  loadMacOSOfflineSnapshot,
} from '../../../src/adapters/macos/mapper/snapshot.js';
import { parseMacOSCaptureResponse } from '../../../src/adapters/macos/protocol/parse.js';
import { MacOSCaptureAdapterError } from '../../../src/adapters/macos/types.js';
import { renderSynthScene } from '../../kit/pixel-synth/index.js';
import { box, makeMacOSPayload, type MacNodeInput } from './_helpers.js';

function makePng(widthPx: number, heightPx: number): Buffer {
  return renderSynthScene({
    width: widthPx,
    height: heightPx,
    background: [248, 250, 252, 1],
    ssaaFactor: 1,
    boxes: [],
    glyphs: [],
  }).png;
}

describe('macOS mapper/atoms.ts extraction semantics, truncation, sidebar, occlusion, and accessibleNameState', () => {
  it('classifies sidebar outline, titlebar, toolbar, overlay fixedOverlayGroupId, AXSplitter, and AXRow with/without interactive children', () => {
    const payload = makeMacOSPayload({
      width: 1000,
      height: 700,
      children: [
        {
          id: 'tb-bar',
          role: 'AXToolbar',
          roleCategory: 'toolbar',
          inToolbar: true,
          rect: { x: 0, y: 28, w: 1000, h: 44 },
          children: [
            { id: 'tb-btn', role: 'AXButton', roleCategory: 'button', title: 'Refresh', rect: { x: 20, y: 36, w: 80, h: 28 } },
          ],
        },
        {
          id: 'sidebar-list',
          role: 'AXOutline',
          roleCategory: 'list',
          rect: { x: 0, y: 72, w: 220, h: 628 },
          children: [
            { id: 'row-leaf', role: 'AXRow', roleCategory: 'container', title: 'Inbox', rect: { x: 8, y: 80, w: 204, h: 30 } },
            {
              id: 'row-parent',
              role: 'AXRow',
              roleCategory: 'container',
              title: 'Projects',
              rect: { x: 8, y: 116, w: 204, h: 30 },
              children: [
                { id: 'row-btn', role: 'AXButton', roleCategory: 'button', title: 'Expand', rect: { x: 180, y: 120, w: 24, h: 22 } },
              ],
            },
          ],
        },
        { id: 'split-v', role: 'AXSplitter', roleCategory: 'other', rect: { x: 220, y: 72, w: 2, h: 628 } },
        {
          id: 'sheet-ov',
          role: 'AXSheet',
          subrole: 'AXDialog',
          roleCategory: 'overlay',
          title: 'Confirm',
          rect: { x: 300, y: 200, w: 400, h: 220 },
          children: [
            { id: 'ov-btn', role: 'AXButton', roleCategory: 'button', title: 'Proceed', rect: { x: 560, y: 360, w: 110, h: 32 } },
          ],
        },
      ],
    });

    const parsed = parseMacOSCaptureResponse(payload);
    const out = extractMacOSAtoms(parsed);
    expect(out.pageMeta.hasDockedSidebar).toBe(true);
    expect(out.pageMeta.separatorRects).toHaveLength(1);

    const byId = new Map(out.atoms.map((a) => [a.id, a]));
    expect(byId.get('macos-tb-btn')?.inNavContainer).toBe(true);
    expect(byId.get('macos-tb-btn')?.regionId).toBe('region-toolbar');
    expect(byId.get('macos-row-leaf')?.controlTag).toBe('row');
    expect(byId.get('macos-row-leaf')?.inAsideContainer).toBe(true);
    expect(byId.get('macos-row-leaf')?.insideScrollWrapper).toBe(true);
    // Row with an interactive child must NOT emit a duplicate row control atom
    expect(byId.has('macos-row-parent')).toBe(false);
    expect(byId.get('macos-row-btn')?.controlTag).toBe('button');
    expect(byId.get('macos-split-v')?.isEdgeHandle).toBe(true);
    expect(byId.get('macos-ov-btn')?.fixedOverlayGroupId).toBe('macos-overlay-sheet-ov');
    expect(byId.get('macos-ov-btn')?.regionId).toBe('region-overlay-sheet-ov');
  });

  it('distinguishes nameless icon buttons, image-only buttons, disabled buttons, and visible-text-child buttons for accessibleNameState', () => {
    const payload = makeMacOSPayload({
      width: 800,
      height: 500,
      children: [
        { id: 'nameless-sq', role: 'AXButton', roleCategory: 'button', title: null, label: null, rect: { x: 40, y: 40, w: 32, h: 32 } },
        {
          id: 'img-only',
          role: 'AXButton',
          roleCategory: 'button',
          title: null,
          label: 'Share',
          rect: { x: 90, y: 40, w: 36, h: 32 },
          children: [
            { id: 'img-glyph', role: 'AXImage', roleCategory: 'image', rect: { x: 98, y: 46, w: 20, h: 20 } },
          ],
        },
        {
          id: 'text-child-btn',
          role: 'AXButton',
          roleCategory: 'button',
          title: null,
          label: null,
          rect: { x: 150, y: 40, w: 120, h: 32 },
          children: [
            { id: 'inner-lbl', role: 'AXStaticText', roleCategory: 'text', title: 'Continue', rect: { x: 168, y: 48, w: 84, h: 16 } },
          ],
        },
        {
          id: 'disabled-icon',
          role: 'AXButton',
          roleCategory: 'button',
          title: null,
          label: null,
          enabled: false,
          rect: { x: 290, y: 40, w: 32, h: 32 },
        },
        {
          id: 'occluded-back',
          role: 'AXButton',
          roleCategory: 'button',
          title: 'Hidden Behind',
          rect: { x: 40, y: 120, w: 120, h: 36 },
        },
        {
          id: 'opaque-front',
          role: 'AXButton',
          roleCategory: 'button',
          title: 'Foreground',
          isOpaque: true,
          rect: { x: 40, y: 120, w: 120, h: 36 },
        },
      ],
    });
    const parsed = parseMacOSCaptureResponse(payload);
    const out = extractMacOSAtoms(parsed);
    const byId = new Map(out.atoms.map((a) => [a.id, a]));

    expect(byId.get('macos-nameless-sq')?.controlTag).toBe('icon-button');
    expect(byId.get('macos-nameless-sq')?.isCircularControl).toBe(true);
    expect(byId.get('macos-nameless-sq')?.accessibleNameState).toBe('empty');

    expect(byId.get('macos-img-only')?.controlTag).toBe('icon-button');
    expect(byId.get('macos-img-only')?.isGraphicControl).toBe(true);
    expect(byId.get('macos-img-only')?.accessibleNameState).toBe('present');

    expect(byId.get('macos-text-child-btn')?.controlTag).toBe('button');
    expect(byId.get('macos-text-child-btn')?.text).toBe('Continue');
    expect(byId.get('macos-text-child-btn')?.accessibleNameState).toBe('present');

    expect(byId.get('macos-disabled-icon')?.isDisabled).toBe(true);
    expect(byId.get('macos-disabled-icon')?.accessibleNameState).toBe('unknown');

    // Opaque later sibling occludes earlier identical-frame sibling
    expect(byId.has('macos-occluded-back')).toBe(false);
    expect(byId.has('macos-opaque-front')).toBe(true);
  });

  it('handles geometryRectMode (clipped vs unclipped), window overflow evidence, maxRowsPerList, and maxAtoms caps', () => {
    const rows: MacNodeInput[] = Array.from({ length: 6 }, (_, i) => ({
      id: `r-${i}`,
      role: 'AXRow',
      roleCategory: 'container',
      title: `Row ${i}`,
      rect: { x: 20, y: 80 + i * 36, w: 200, h: 30 },
    }));
    const payload = makeMacOSPayload({
      width: 400,
      height: 360,
      children: [
        { id: 'clip-btn', role: 'AXButton', roleCategory: 'button', title: 'OverEdge', rect: { x: 350, y: 20, w: 100, h: 32 } },
        { id: 'list-box', role: 'AXList', roleCategory: 'list', rect: { x: 10, y: 70, w: 220, h: 250 }, children: rows },
      ],
    });
    const parsed = parseMacOSCaptureResponse(payload);

    const clipped = extractMacOSAtoms(parsed, { geometryRectMode: 'clipped', maxRowsPerList: 3, maxAtoms: 3 });
    expect(clipped.rowsTruncated).toBe(true);
    expect(clipped.virtualItemsSampled).toBe(3);
    expect(clipped.adapterAtomsTruncated).toBe(true);
    expect(clipped.atoms).toHaveLength(3);
    expect(clipped.clippedNodes).toHaveLength(1);
    expect(clipped.clippedNodes[0].overflowEdges).toEqual([{ direction: 'right', overflowPx: 50 }]);
    expect(clipped.pageMeta.containerOverflows?.[0]?.kind).toBe('silent-clip');
    expect(clipped.atoms[0].rect.width).toBe(50);
    expect(clipped.atoms[0].hitRect?.width).toBe(100);
    expect(clipped.atoms[0].visibleRect?.width).toBe(50);

    const unclipped = extractMacOSAtoms(parsed, { geometryRectMode: 'unclipped', maxRowsPerList: 6, maxAtoms: 20 });
    expect(unclipped.atoms[0].rect.width).toBe(100);
    expect(unclipped.rowsTruncated).toBe(false);

    // Invalid option validation
    expect(() => extractMacOSAtoms(parsed, { geometryRectMode: 'bad' as never })).toThrow(RangeError);
    expect(() => extractMacOSAtoms(parsed, { maxRowsPerList: 0 })).toThrow(RangeError);
    expect(() => extractMacOSAtoms(parsed, { maxAtoms: 0 })).toThrow(RangeError);
  });
});

describe('macOS mapper/png.ts and mapper/snapshot.ts validation & offline loading', () => {
  it('accepts ±2px Retina rounding tolerance and rejects >=3px mismatch, logical size mismatch, and corrupt PNGs', () => {
    const payload = makeMacOSPayload({
      width: 300,
      height: 200,
      scaleFactor: 2,
      screenshotStatus: 'captured',
      children: [],
    });
    // Subpixel rounding tolerance: expected 600x400 -> 602x398 passes when declaredPx matches 602x398
    const roundedPayload = parseMacOSCaptureResponse({
      ...payload,
      screenshot: {
        ...payload.screenshot,
        physicalSizePx: { width: 602, height: 398 },
      },
    });
    const okPng = makePng(602, 398);
    const validated = validateExplicitMacOSScreenshotPng(okPng, roundedPayload);
    expect(validated.screenSizePx).toEqual({ width: 602, height: 398 });
    expect(validated.scaleFactor).toBe(2.01);

    // 3px drift exceeds PHYSICAL_PIXEL_ROUNDING_TOLERANCE_PX=2 -> rejected
    const driftPayload = parseMacOSCaptureResponse({
      ...payload,
      screenshot: {
        ...payload.screenshot,
        physicalSizePx: { width: 603, height: 400 },
      },
    });
    expect(() => validateScreenshotMetadataAgainstWindow(driftPayload, driftPayload.window!)).toThrow(
      MacOSCaptureAdapterError,
    );

    // Logical size mismatch beyond 0.5pt -> rejected
    const badLogical = parseMacOSCaptureResponse({
      ...payload,
      screenshot: {
        ...payload.screenshot,
        logicalSizePt: { width: 301, height: 200 },
      },
    });
    expect(() => validateScreenshotMetadataAgainstWindow(badLogical, badLogical.window!)).toThrow(
      /logicalSizePt/,
    );

    // Declared scaleFactor mismatch against window.coordinateSpace.scaleFactor -> rejected
    const badScale = parseMacOSCaptureResponse({
      ...payload,
      screenshot: {
        ...payload.screenshot,
        scaleFactor: 1,
        physicalSizePx: null,
      },
    });
    expect(() => validateScreenshotMetadataAgainstWindow(badScale, badScale.window!)).toThrow(
      /scaleFactor/,
    );

    // Explicit PNG vs declared physicalSizePx mismatch
    const parsedOk = parseMacOSCaptureResponse(payload);
    expect(() => validateExplicitMacOSScreenshotPng(makePng(601, 400), parsedOk)).toThrow(
      /do not match capture metadata/,
    );

    // Empty / invalid PNG buffer rejected
    expect(() => validateExplicitMacOSScreenshotPng(Buffer.alloc(0), parsedOk)).toThrow(
      /non-empty Buffer/,
    );
    expect(() => validateExplicitMacOSScreenshotPng(Buffer.from('corrupt'), parsedOk)).toThrow(
      /Failed to decode/,
    );
  });

  it('handles buildMacOSSnapshot error/degraded responses, adaptMacOSCaptureResponse wrapper, and loadMacOSOfflineSnapshot untrusted filePath isolation', async () => {
    const errorPayload = parseMacOSCaptureResponse({
      ...makeMacOSPayload({ children: [] }),
      status: 'error',
      window: null,
      root: null,
      stats: null,
      error: { code: 'ax_permission_denied', message: 'Denied', details: null },
    });
    expect(() => buildMacOSSnapshot(errorPayload)).toThrow(MacOSCaptureAdapterError);

    const adaptedErr = adaptMacOSCaptureResponse(errorPayload);
    expect(adaptedErr.ok).toBe(false);
    expect(adaptedErr.ok ? null : adaptedErr.error.code).toBe('ax_permission_denied');

    const degradedPayload = parseMacOSCaptureResponse(
      makeMacOSPayload({
        status: 'degraded',
        screenshotStatus: 'permission_denied',
        children: [{ id: 'd1', role: 'AXButton', roleCategory: 'button', title: 'OK', rect: { x: 40, y: 60, w: 80, h: 28 } }],
      }),
    );
    const adaptedDeg = adaptMacOSCaptureResponse(degradedPayload);
    expect(adaptedDeg.ok).toBe(true);
    expect(adaptedDeg.ok ? adaptedDeg.degraded : false).toBe(true);
    expect(adaptedDeg.ok ? adaptedDeg.snapshot.deviceInfo?.screenshotError : '').toContain('permission_denied');

    // Offline loader must NEVER open screenshot.filePath embedded in JSON when screenshotPath is omitted
    const dir = await mkdtemp(join(tmpdir(), 'w4-mac-offline-'));
    try {
      const jsonPath = join(dir, 'cap.json');
      const pngPath = join(dir, 'real.png');
      const raw = makeMacOSPayload({
        width: 300,
        height: 200,
        scaleFactor: 2,
        screenshotStatus: 'captured',
        children: [{ id: 'b1', role: 'AXButton', roleCategory: 'button', title: 'OK', rect: { x: 20, y: 20, w: 80, h: 28 } }],
      });
      const withUntrustedPath = {
        ...raw,
        screenshot: { ...raw.screenshot, filePath: '/nonexistent/secret/should-never-read.png' },
      };
      await writeFile(jsonPath, JSON.stringify(withUntrustedPath), 'utf8');
      await writeFile(pngPath, makePng(600, 400));

      const snapNoPng = await loadMacOSOfflineSnapshot({ captureJsonPath: jsonPath });
      expect(snapNoPng.rawScreenshotPng).toBeUndefined();
      expect(snapNoPng.macos.screenshotValidated).toBe(false);

      const snapWithPng = await loadMacOSOfflineSnapshot({
        captureJsonPath: jsonPath,
        screenshotPath: pngPath,
      });
      expect(snapWithPng.macos.screenshotValidated).toBe(true);
      expect(snapWithPng.screenSizePx).toEqual({ width: 600, height: 400 });
      expect(snapWithPng.viewport).toMatchObject({ width: 300, height: 200 });
      expect(snapWithPng.atoms[0].rect).toEqual(box(20, 20, 80, 28));
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('enforces exact CLIP_OVERFLOW_TOLERANCE_PT (0.5), shortRole length, selector/label fallbacks, maxAtoms bounds, and redaction guard', () => {
    // 1. maxAtoms inclusive bounds [1, 5000] (kills validateIntOption < -> <= and > -> >=)
    const oneBtn = parseMacOSCaptureResponse(
      makeMacOSPayload({
        width: 800,
        height: 600,
        children: [{ id: 'b-min', role: 'AXButton', roleCategory: 'button', title: 'Min', rect: { x: 20, y: 20, w: 80, h: 28 } }],
      }),
    );
    expect(buildMacOSSnapshot(oneBtn, { maxAtoms: 1 }).atoms).toHaveLength(1);
    expect(buildMacOSSnapshot(oneBtn, { maxAtoms: 5000 }).atoms).toHaveLength(1);
    expect(() => buildMacOSSnapshot(oneBtn, { maxAtoms: 0 })).toThrow(RangeError);
    expect(() => buildMacOSSnapshot(oneBtn, { maxAtoms: 5001 })).toThrow(RangeError);

    // 2. shortRole ('AX' len=2 stays 'AX', 'AXA' len=3 becomes 'A'), selector whitespace identifier, displayLabel priority (title -> label -> value -> #id -> node.id), and unredacted field redaction guard
    const labelPayload = makeMacOSPayload({
      width: 800,
      height: 600,
      children: [
        { id: 'r-ax', role: 'AX', roleCategory: 'button', title: 'Two', label: 'ShadowedLabel', rect: { x: 20, y: 20, w: 80, h: 28 } },
        { id: 'r-axa', role: 'AXA', roleCategory: 'button', title: 'Three', rect: { x: 120, y: 20, w: 80, h: 28 } },
        { id: 'b-lbl', role: 'AXButton', roleCategory: 'button', title: '   ', label: 'FallbackLabel', identifier: '  ', rect: { x: 220, y: 20, w: 80, h: 28 } },
        { id: 't-val', role: 'AXButton', roleCategory: 'button', title: '', label: ' ', value: 'RawVal', rect: { x: 320, y: 20, w: 80, h: 28 } },
        { id: 'b-id', role: 'AXButton', roleCategory: 'button', title: '', label: '', value: '', identifier: 'ident-ok', rect: { x: 420, y: 20, w: 80, h: 28 } },
        { id: 'b-none', role: 'AXButton', roleCategory: 'button', title: '', label: '', value: '', identifier: '   ', rect: { x: 520, y: 20, w: 80, h: 28 } },
        { id: 'f-sec', role: 'AXTextField', roleCategory: 'field', title: 'Token', value: 'TOP_SECRET_123', valueRedacted: false, rect: { x: 20, y: 80, w: 200, h: 28 } },
      ],
    });
    // Pass already-parsed object without parser redaction by mutating value after parse so mapper's shouldRedactMacOSNode runs!
    const parsedLbl = parseMacOSCaptureResponse(labelPayload, { redactInputValues: false });
    const snapLbl = buildMacOSSnapshot(parsedLbl, { redactInputValues: true });
    const byId = new Map(snapLbl.atoms.map((a) => [a.id, a]));
    expect(byId.get('macos-r-ax')?.tag).toBe('AX');
    expect(byId.get('macos-r-axa')?.tag).toBe('A');
    expect(byId.get('macos-b-lbl')?.label).toBe('Button(FallbackLabel)');
    expect(byId.get('macos-b-lbl')?.selector).toBe('AXButton[id="b-lbl"]');
    expect(byId.get('macos-t-val')?.label).toBe('Button(RawVal)');
    expect(byId.get('macos-b-id')?.label).toBe('Button(#ident-ok)');
    expect(byId.get('macos-b-id')?.selector).toBe('AXButton#ident-ok');
    expect(byId.get('macos-b-none')?.label).toBe('Button(b-none)');
    expect(byId.get('macos-f-sec')?.label).toBe('TextField(#f-sec)');
    expect(snapLbl.macos.privacy.adapterRedactedNodeCount).toBeGreaterThanOrEqual(1);

    // 3. CLIP_OVERFLOW_TOLERANCE_PT = 0.5 knife-edge across all 4 edges: 0.50 -> no overflow edges; 0.52 -> all 4 overflow edges
    const edgePayload = makeMacOSPayload({
      width: 400,
      height: 300,
      children: [
        // Exact 0.50 overflow on left, right, top, bottom -> 0 overflow edges (kills > -> >= and 0.5 -> 0.45)
        { id: 'c-exact', role: 'AXButton', roleCategory: 'button', title: 'Exact', rect: { x: -0.5, y: -0.5, w: 401, h: 301 } },
        // 0.52 overflow on left, right, top, bottom -> all 4 overflow edges recorded (kills 0.5 -> 0.55)
        { id: 'c-over', role: 'AXButton', roleCategory: 'button', title: 'Over', rect: { x: -0.52, y: -0.52, w: 401.04, h: 301.04 } },
      ],
    });
    const edgeSnap = buildMacOSSnapshot(parseMacOSCaptureResponse(edgePayload));
    const exactClip = edgeSnap.macos.clippedNodes.find((c) => c.nodeId === 'c-exact');
    const overClip = edgeSnap.macos.clippedNodes.find((c) => c.nodeId === 'c-over');
    expect(exactClip?.overflowEdges ?? []).toEqual([]);
    expect(overClip?.overflowEdges.map((e) => e.direction).sort()).toEqual(['bottom', 'left', 'right', 'top']);
  });
});
