import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  buildMacOSSnapshot,
  loadMacOSOfflineSnapshot,
  MACOS_CAPTURE_SCHEMA_VERSION,
  MAX_MACOS_ATOMS,
  MacOSCaptureAdapterError,
  parseMacOSCaptureResponse,
  type MacOSAXNodeSnapshot,
  type MacOSCaptureResponse,
} from '../../../src/adapters/macos/index.js';
import { makeLogicalBoxRect } from '../../../src/adapters/native-bounds-evidence.js';
import { analyzeAtomsAndOptical } from '../../../src/core/pipeline.js';

function rectPt(x: number, y: number, w: number, h: number) {
  return makeLogicalBoxRect(x, y, x + w, y + h);
}

function makeBaseMacOSResponse(overrides: {
  readonly windowOriginGlobal?: { readonly x: number; readonly y: number };
  readonly windowFrameLocal?: ReturnType<typeof rectPt>;
  readonly children?: MacOSAXNodeSnapshot[];
  readonly screenshotFilePath?: string | null;
  readonly redactInputValues?: boolean;
} = {}): MacOSCaptureResponse {
  const ox = overrides.windowOriginGlobal?.x ?? -1440;
  const oy = overrides.windowOriginGlobal?.y ?? -240;
  const winLocal = overrides.windowFrameLocal ?? rectPt(0, 0, 960, 640);
  const winGlobal = rectPt(ox, oy, winLocal.width, winLocal.height);

  const rootNode: MacOSAXNodeSnapshot = {
    id: 'n-root',
    parentId: null,
    depth: 0,
    role: 'AXWindow',
    subrole: 'AXStandardWindow',
    roleCategory: 'window',
    title: 'Inspector',
    label: null,
    value: null,
    identifier: 'main-win',
    enabled: true,
    focused: false,
    selected: false,
    valueRedacted: false,
    frameGlobalPt: winGlobal,
    frameLocalPt: winLocal,
    clippedLocalPt: winLocal,
    isClippedByWindow: false,
    inTitlebar: false,
    inToolbar: false,
    inNavigation: false,
    children: overrides.children ?? [],
  };

  return {
    schemaVersion: '1.0.0',
    platform: 'macos',
    unit: 'pt',
    status: 'ok',
    capturedAt: '2027-01-02T00:00:00.000Z',
    permissions: { accessibility: true, screenRecording: true },
    request: {
      pid: 4321,
      bundleId: 'com.demo.macapp',
      windowId: 101,
      windowTitle: 'Inspector',
      geometryOnly: false,
      screenshotOutPath: null,
      maxDepth: 24,
      maxNodes: 2000,
      timeoutMs: 5000,
      redactInputValues: overrides.redactInputValues ?? true,
    },
    display: {
      displayId: 2,
      boundsGlobalPt: rectPt(-1920, -400, 1920, 1080),
      visibleBoundsGlobalPt: rectPt(-1920, -375, 1920, 1055),
      backingScaleFactor: 2,
      isMain: false,
      physicalSizePx: { width: 3840, height: 2160 },
    },
    displays: [
      {
        displayId: 2,
        boundsGlobalPt: rectPt(-1920, -400, 1920, 1080),
        visibleBoundsGlobalPt: rectPt(-1920, -375, 1920, 1055),
        backingScaleFactor: 2,
        isMain: false,
        physicalSizePx: { width: 3840, height: 2160 },
      },
    ],
    window: {
      windowId: 101,
      pid: 4321,
      appName: 'DemoMac',
      bundleId: 'com.demo.macapp',
      title: 'Inspector',
      role: 'AXWindow',
      subrole: 'AXStandardWindow',
      isMain: true,
      isFocused: true,
      frameGlobalPt: winGlobal,
      frameLocalPt: winLocal,
      visibleFrameGlobalPt: winGlobal,
      visibleFrameLocalPt: winLocal,
      isClippedByDisplay: false,
      contentRectLocalPt: rectPt(0, 28, winLocal.width, winLocal.height - 28),
      titlebarHeightPt: 28,
      toolbarHeightPt: 0,
      coordinateSpace: {
        globalOriginPt: { x: ox, y: oy },
        localOriginPt: { x: 0, y: 0 },
        globalYAxis: 'down',
        scaleFactor: 2,
      },
    },
    screenshot: {
      status: 'skipped_geometry_only',
      format: null,
      filePath: overrides.screenshotFilePath ?? null,
      logicalSizePt: { width: winLocal.width, height: winLocal.height },
      physicalSizePx: { width: Math.round(winLocal.width * 2), height: Math.round(winLocal.height * 2) },
      contentRectLocalPt: null,
      scaleFactor: 2,
      failureReason: null,
    },
    root: rootNode,
    stats: {
      nodesVisited: 10,
      nodesEmitted: 5,
      prunedHiddenCount: 0,
      prunedOffscreenCount: 0,
      prunedDepthCount: 0,
      prunedNodeCapCount: 0,
      redactedValueCount: 0,
      maxDepthReached: 3,
      truncated: false,
      truncationReason: null,
      elapsedMs: 4.2,
    },
    warnings: [],
    error: null,
  };
}

function makeAxNode(
  id: string,
  role: string,
  roleCategory: MacOSAXNodeSnapshot['roleCategory'],
  local: ReturnType<typeof rectPt>,
  windowOrigin: { readonly x: number; readonly y: number },
  extra: Partial<MacOSAXNodeSnapshot> = {},
): MacOSAXNodeSnapshot {
  const global = rectPt(
    windowOrigin.x + local.left,
    windowOrigin.y + local.top,
    local.width,
    local.height,
  );
  return {
    id,
    parentId: 'n-root',
    depth: 1,
    role,
    subrole: null,
    roleCategory,
    title: null,
    label: null,
    value: null,
    identifier: id,
    enabled: true,
    focused: false,
    selected: false,
    valueRedacted: false,
    frameGlobalPt: global,
    frameLocalPt: local,
    clippedLocalPt: local,
    isClippedByWindow: false,
    inTitlebar: false,
    inToolbar: false,
    inNavigation: false,
    children: [],
    ...extra,
  };
}

describe('macOS protocol 1.0.0 security: negative display coords, origin validation, 0.05pt thin clip, redaction, overlay isolation & untrusted filePath', () => {
  it('locks protocol schemaVersion 1.0.0 & MAX_MACOS_ATOMS 5000 with independent literals, rejects schemaVersion 2.0.0, restores negative display coords, and rejects non-(0,0) origin', () => {
    // Independent literal locks against R-07 tautology (kills M20 & M26_macos_schema)
    expect(MACOS_CAPTURE_SCHEMA_VERSION).toBe('1.0.0');
    expect(MAX_MACOS_ATOMS).toBe(5000);

    const origin = { x: -1440, y: -240 };
    const btn = makeAxNode('btn-neg', 'AXButton', 'button', rectPt(32, 64, 120, 32), origin, {
      title: 'Apply',
    });
    const resp = makeBaseMacOSResponse({ windowOriginGlobal: origin, children: [btn] });

    // Reject unsupported schemaVersion '2.0.0' deterministically (kills M26_macos_schema)
    expect(() =>
      parseMacOSCaptureResponse({
        ...resp,
        schemaVersion: '2.0.0',
      }),
    ).toThrow(MacOSCaptureAdapterError);
    expect(() =>
      parseMacOSCaptureResponse({
        ...resp,
        schemaVersion: '2.0.0',
      }),
    ).toThrow(/schemaVersion|1\.0\.0/i);

    const parsed = parseMacOSCaptureResponse(resp);
    const snap = buildMacOSSnapshot(parsed);
    expect(snap.viewport.width).toBe(960);
    expect(snap.viewport.height).toBe(640);
    expect(snap.atoms.length).toBe(1);
    expect(snap.atoms[0].rect).toEqual(rectPt(32, 64, 120, 32));

    // Reject non-(0,0) window frameLocalPt origin deterministically
    const badOriginResp = makeBaseMacOSResponse({
      windowOriginGlobal: origin,
      windowFrameLocal: rectPt(12, 0, 960, 640),
    });
    expect(() => parseMacOSCaptureResponse(badOriginResp)).toThrow(MacOSCaptureAdapterError);
    expect(() => parseMacOSCaptureResponse(badOriginResp)).toThrow(/origin|frameLocalPt/i);
  });

  it('allows 0.05pt razor-thin clipped intersection while rejecting negative dimensions and mismatched clippedLocalPt', () => {
    const origin = { x: -1440, y: -240 };
    // Node extends past right edge 960: left=959.95, width=40 -> intersection width with [0..960] is 0.05pt
    const thinNode = makeAxNode('thin-clip', 'AXButton', 'button', rectPt(959.95, 80, 40, 28), origin, {
      title: 'Edge',
      clippedLocalPt: rectPt(959.95, 80, 0.05, 28),
      isClippedByWindow: true,
    });
    const okResp = makeBaseMacOSResponse({ windowOriginGlobal: origin, children: [thinNode] });
    const parsedThin = parseMacOSCaptureResponse(okResp);
    expect(parsedThin.root?.children[0].clippedLocalPt.width).toBeCloseTo(0.05, 2);

    // Negative width must fail deterministically
    const negWidthNode = {
      ...makeAxNode('neg-w', 'AXButton', 'button', rectPt(20, 80, 80, 28), origin, { title: 'Bad' }),
      frameLocalPt: { left: 20, top: 80, right: 10, bottom: 108, width: -10, height: 28, midX: 15, midY: 94 },
    };
    expect(() =>
      parseMacOSCaptureResponse(
        makeBaseMacOSResponse({ windowOriginGlobal: origin, children: [negWidthNode] }),
      ),
    ).toThrow(MacOSCaptureAdapterError);

    // Mismatched clippedLocalPt (claims width 20 instead of exact window intersection 40) must fail
    const mismatchClip = makeAxNode('bad-clip', 'AXButton', 'button', rectPt(920, 80, 80, 28), origin, {
      title: 'Mismatch',
      clippedLocalPt: rectPt(920, 80, 20, 28),
      isClippedByWindow: true,
    });
    expect(() =>
      parseMacOSCaptureResponse(
        makeBaseMacOSResponse({ windowOriginGlobal: origin, children: [mismatchClip] }),
      ),
    ).toThrow(MacOSCaptureAdapterError);

    // Clip overflow tolerance knife-edge (0.5pt): 0.48pt stays unrecorded, 0.52pt records right overflow
    const underTol = makeAxNode('over-48', 'AXButton', 'button', rectPt(920.48, 80, 40, 28), origin, {
      title: 'UnderTol',
      clippedLocalPt: rectPt(920.48, 80, 39.52, 28),
      isClippedByWindow: true,
    });
    const overTol = makeAxNode('over-52', 'AXButton', 'button', rectPt(920.52, 120, 40, 28), origin, {
      title: 'OverTol',
      clippedLocalPt: rectPt(920.52, 120, 39.48, 28),
      isClippedByWindow: true,
    });
    const clipSnap = buildMacOSSnapshot(
      parseMacOSCaptureResponse(makeBaseMacOSResponse({ windowOriginGlobal: origin, children: [underTol, overTol] })),
      { maxAtoms: 5000 },
    );
    expect(clipSnap.macos.clippedNodes.some((c) => c.nodeId === 'over-48')).toBe(false);
    const overRec = clipSnap.macos.clippedNodes.find((c) => c.nodeId === 'over-52');
    expect(overRec).toBeDefined();
    expect(overRec!.overflowEdges).toEqual([{ direction: 'right', overflowPx: 0.52 }]);

    // Exact B / B+1 maxAtoms bounds with independent literals (kills M20): 1 and 5000 pass; 0 and 5001 throw RangeError
    expect(buildMacOSSnapshot(parsedThin, { maxAtoms: 1 }).atoms.length).toBeLessThanOrEqual(1);
    expect(buildMacOSSnapshot(parsedThin, { maxAtoms: 5000 }).atoms.length).toBeLessThanOrEqual(5000);
    expect(() => buildMacOSSnapshot(parsedThin, { maxAtoms: 0 })).toThrow(RangeError);
    expect(() => buildMacOSSnapshot(parsedThin, { maxAtoms: 5001 })).toThrow(RangeError);
  });

  it('unconditionally redacts AXSecureTextField and default-redacts editable inputs with 0 bytes leaked across atoms, typographySamples, and L1 icon-control-accessible-name', () => {
    const origin = { x: 0, y: 0 };
    const secretPw = 'TopSecretMacPassword!99';
    const secretNote = 'PrivateUserAccountDraft#77';

    const secField = makeAxNode(
      'pw-field',
      'AXSecureTextField',
      'field',
      rectPt(24, 60, 240, 32),
      origin,
      {
        title: secretPw,
        label: secretPw,
        value: secretPw,
        typography: { fontSize: 13, lineHeight: 18 },
      },
    );
    const plainField = makeAxNode(
      'note-field',
      'AXTextField',
      'field',
      rectPt(24, 108, 240, 32),
      origin,
      {
        title: secretNote,
        label: secretNote,
        value: secretNote,
        typography: { fontSize: 13, lineHeight: 18 },
      },
    );

    // Even if caller passes redactInputValues: false, AXSecureTextField MUST still be redacted!
    const parsedNoRedact = parseMacOSCaptureResponse(
      makeBaseMacOSResponse({
        windowOriginGlobal: origin,
        children: [secField, plainField],
        redactInputValues: false,
      }),
      { redactInputValues: false },
    );
    const snapNoRedact = buildMacOSSnapshot(parsedNoRedact, { redactInputValues: false });
    expect(JSON.stringify(snapNoRedact)).not.toContain(secretPw);

    // Default redaction (redactInputValues: true) redacts BOTH AXSecureTextField and AXTextField
    // Also test direct buildMacOSSnapshot(unparsedResp) to exercise atoms.ts own shouldRedact defense-in-depth!
    const directUnparsedResp = makeBaseMacOSResponse({
      windowOriginGlobal: origin,
      children: [secField, plainField],
      redactInputValues: true,
    });
    const directSnap = buildMacOSSnapshot(directUnparsedResp, { redactInputValues: true });
    expect(JSON.stringify(directSnap.atoms)).not.toContain(secretPw);
    expect(JSON.stringify(directSnap.atoms)).not.toContain(secretNote);

    const parsedDefault = parseMacOSCaptureResponse(directUnparsedResp);
    const snapDefault = buildMacOSSnapshot(parsedDefault);
    const analysis = analyzeAtomsAndOptical({
      atoms: snapDefault.atoms,
      viewport: snapDefault.viewport,
      platform: 'macos',
      scaleFactor: 2,
      typographySamples: snapDefault.typographySamples,
      checkPillOptical: false,
      analyzerOptions: { guidelines: 'macos-hig' },
    });

    const fullDump = JSON.stringify({
      atoms: snapDefault.atoms,
      typographySamples: snapDefault.typographySamples,
      guidelines: analysis.guidelines,
      findings: analysis.findings,
    });
    expect(fullDump).not.toContain(secretPw);
    expect(fullDump).not.toContain(secretNote);
    expect(snapDefault.macos.privacy.adapterRedactedNodeCount).toBeGreaterThanOrEqual(2);
  });

  it('isolates AXSheet/AXPopover via fixedOverlayGroupId to avoid cross-layer overlap FP while still detecting genuine intra-layer overlap', () => {
    const origin = { x: 0, y: 0 };
    const baseBtn = makeAxNode('base-btn', 'AXButton', 'button', rectPt(120, 120, 120, 32), origin, {
      title: 'Underlying',
    });
    const sheetBtnA = makeAxNode(
      'sheet-btn-a',
      'AXButton',
      'button',
      rectPt(120, 120, 120, 32), // exact same coords as base-btn -> cross-layer must NOT overlap!
      origin,
      { title: 'Confirm', parentId: 'sheet-1', depth: 2 },
    );
    const sheetBtnB = makeAxNode(
      'sheet-btn-b',
      'AXButton',
      'button',
      rectPt(190, 124, 120, 32), // genuinely overlaps sheet-btn-a inside the SAME AXSheet!
      origin,
      { title: 'Conflict', parentId: 'sheet-1', depth: 2 },
    );
    const sheetOverlay = makeAxNode(
      'sheet-1',
      'AXSheet',
      'overlay',
      rectPt(80, 80, 320, 200),
      origin,
      { children: [sheetBtnA, sheetBtnB] },
    );

    const parsed = parseMacOSCaptureResponse(
      makeBaseMacOSResponse({ windowOriginGlobal: origin, children: [baseBtn, sheetOverlay] }),
    );
    const snap = buildMacOSSnapshot(parsed);

    const atomBase = snap.atoms.find((a) => a.testId === 'base-btn');
    const atomSheetA = snap.atoms.find((a) => a.testId === 'sheet-btn-a');
    const atomSheetB = snap.atoms.find((a) => a.testId === 'sheet-btn-b');
    expect(atomBase?.fixedOverlayGroupId).toBeUndefined();
    expect(typeof atomSheetA?.fixedOverlayGroupId).toBe('string');
    expect(atomSheetA?.fixedOverlayGroupId).toBe(atomSheetB?.fixedOverlayGroupId);

    const analysis = analyzeAtomsAndOptical({
      atoms: snap.atoms,
      viewport: snap.viewport,
      platform: 'macos',
      scaleFactor: 2,
      checkPillOptical: false,
    });
    const overlaps = analysis.findings.filter((f) => f.rule === 'element-overlap');
    expect(overlaps.length).toBe(1);
    const pair = [overlaps[0].subject.testId, overlaps[0].anchor.testId].sort();
    expect(pair).toEqual(['sheet-btn-a', 'sheet-btn-b']);
  });

  it('treats embedded screenshot.filePath pointing to a sensitive/non-existent path strictly as untrusted metadata and never opens it from disk', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'caliper-mac-sec-'));
    try {
      const jsonPath = join(dir, 'capture.json');
      const sensitivePath = '/etc/passwd';
      const resp = makeBaseMacOSResponse({
        windowOriginGlobal: { x: 0, y: 0 },
        screenshotFilePath: sensitivePath,
        children: [
          makeAxNode('ok-btn', 'AXButton', 'button', rectPt(24, 60, 100, 32), { x: 0, y: 0 }, {
            title: 'Done',
          }),
        ],
      });
      writeFileSync(jsonPath, JSON.stringify(resp), 'utf8');

      const snap = await loadMacOSOfflineSnapshot({ captureJsonPath: jsonPath });
      expect(snap.rawScreenshotPng).toBeUndefined();
      expect(snap.macos.screenshotValidated).toBe(false);
      expect(snap.macos.screenshot.filePath).toBe(sensitivePath);
      expect(snap.atoms.length).toBe(1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
