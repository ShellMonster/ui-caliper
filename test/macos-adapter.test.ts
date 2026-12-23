import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  adaptMacOSCaptureResponse,
  buildMacOSSnapshot,
  captureMacOSWindow,
  checkMacOSCapturePermissions,
  extractMacOSAtoms,
  getMacOSCaptureHelperVersion,
  loadMacOSOfflineSnapshot,
  MACOS_CAPTURE_SCHEMA_VERSION,
  MacOSCaptureAdapterError,
  parseMacOSCaptureResponse,
  validateExplicitMacOSScreenshotPng,
} from '../src/adapters/macos/index.js';
import { analyzeDomLayoutRules } from '../src/core/rules/dom/analyze.js';
import { analyzePillOpticalAlignment } from '../src/core/optical/analyze.js';
import { analyzeAtomsAndOptical } from '../src/core/pipeline.js';
import { createPixelImage, decodePng, encodePng } from '../src/core/png-codec.js';
import { analyzeRailGrid } from '../src/core/rails/analyze.js';

const FIXTURE_DIR = resolve(process.cwd(), 'test/fixtures/macos-capture');

async function readFixtureText(name: string): Promise<string> {
  return readFile(join(FIXTURE_DIR, name), 'utf8');
}

function makeSolidPng(width: number, height: number): Buffer {
  return encodePng(createPixelImage(width, height, [245, 246, 248, 255]));
}

describe('macOS capture adapter — canonical Swift fixtures (Protocol 1.0.0)', () => {
  it('consumes retina-window-full.json with real platform macos, pt unit, 2x scale, and redacted fields', async () => {
    const raw = await readFixtureText('retina-window-full.json');
    const parsed = parseMacOSCaptureResponse(raw);
    expect(parsed.schemaVersion).toBe(MACOS_CAPTURE_SCHEMA_VERSION);
    expect(parsed.platform).toBe('macos');
    expect(parsed.unit).toBe('pt');
    expect(parsed.status).toBe('ok');

    const png2x = makeSolidPng(1440, 920);
    const result = adaptMacOSCaptureResponse(raw, { screenshotPng: png2x });
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.degraded).toBe(false);
    const { snapshot } = result;
    expect(snapshot.platform).toBe('macos');
    expect(snapshot.unit).toBe('pt');
    expect(snapshot.scaleFactor).toBe(2);
    expect(snapshot.screenSizePx).toEqual({ width: 1440, height: 920 });
    expect(snapshot.viewport.width).toBe(720);
    expect(snapshot.viewport.height).toBe(460);
    expect(snapshot.rawScreenshotPng).toBe(png2x);
    expect(snapshot.macos.screenshotValidated).toBe(true);
    expect(snapshot.macos.permissions).toEqual({ accessibility: true, screenRecording: true });
    expect(snapshot.macos.privacy.redactedValueCount).toBe(2);
    expect(snapshot.macos.privacy.adapterRedactedNodeCount).toBe(0);

    const toolbarBtn = snapshot.atoms.find((a) => a.text === 'Refresh');
    expect(toolbarBtn).toBeDefined();
    expect(toolbarBtn?.subKind).toBe('button');
    expect(toolbarBtn?.inNavContainer).toBe(true);
    expect(toolbarBtn?.regionId).toBe('region-toolbar');
    expect(toolbarBtn?.rect).toEqual({
      left: 16,
      top: 36,
      right: 88,
      bottom: 64,
      width: 72,
      height: 28,
      midX: 52,
      midY: 50,
    });

    const textField = snapshot.atoms.find((a) => a.testId === 'fixture-text-field');
    const secureField = snapshot.atoms.find((a) => a.testId === 'fixture-secure-field');
    expect(textField?.subKind).toBe('field');
    expect(textField?.text).toBeUndefined();
    expect(secureField?.subKind).toBe('field');
    expect(secureField?.text).toBeUndefined();
  });

  it('consumes multi-display-negative-coords.json and locates the known clipped-button defect', async () => {
    const raw = await readFixtureText('multi-display-negative-coords.json');
    const png1x = makeSolidPng(900, 600);
    const result = adaptMacOSCaptureResponse(raw, { screenshotPng: png1x });
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const { snapshot } = result;
    expect(snapshot.platform).toBe('macos');
    expect(snapshot.unit).toBe('pt');
    expect(snapshot.scaleFactor).toBe(1);
    expect(snapshot.screenSizePx).toEqual({ width: 900, height: 600 });
    expect(snapshot.viewport.width).toBe(900);
    expect(snapshot.viewport.height).toBe(600);
    expect(snapshot.macos.window.coordinateSpace.globalOriginPt).toEqual({ x: -820, y: -50 });
    expect(snapshot.macos.window.isClippedByDisplay).toBe(true);
    expect(snapshot.macos.warnings.some((w) => w.code === 'window_clipped_by_display')).toBe(true);
    expect(snapshot.pageMeta?.hasDockedSidebar).toBe(true);

    // Sidebar list rows are mapped with window-local positive coordinates and aside isolation
    const overviewRow = snapshot.atoms.find((a) => a.testId === 'sidebar-row-0');
    expect(overviewRow).toBeDefined();
    expect(overviewRow?.inAsideContainer).toBe(true);
    expect(overviewRow?.rect.left).toBe(16);
    expect(overviewRow?.rect.top).toBe(88);

    // Known defect: clipped button extending 60pt past the right edge of the 900pt window
    const clippedBtn = snapshot.atoms.find((a) => a.testId === 'fixture-btn-clipped');
    expect(clippedBtn).toBeDefined();
    expect(clippedBtn?.rect).toEqual({
      left: 840,
      top: 544,
      right: 900,
      bottom: 576,
      width: 60,
      height: 32,
      midX: 870,
      midY: 560,
    });
    expect(snapshot.macos.clippedNodes).toHaveLength(1);
    expect(snapshot.macos.clippedNodes[0]).toMatchObject({
      nodeId: 'ax-9',
      role: 'AXButton',
      overflowEdges: [{ direction: 'right', overflowPx: 60 }],
    });

    // Core layout analysis consumes the adapted atoms and pageMeta to surface the known defect
    const railAnalysis = analyzeRailGrid(snapshot.atoms, snapshot.viewport);
    expect(railAnalysis.metrics.totalAtoms).toBe(snapshot.atoms.length);

    const domRules = analyzeDomLayoutRules(snapshot.atoms, snapshot.viewport, snapshot.pageMeta, {
      unit: snapshot.unit,
      lang: 'en',
    });
    const clipFinding = domRules.findings.find((f) => f.rule === 'content-clipped-or-overflow');
    expect(clipFinding).toBeDefined();
    expect(clipFinding?.deltaPx).toBe(60);
    expect(clipFinding?.subject.selector).toBe('AXButton#fixture-btn-clipped');
  });

  it('handles permission-degraded-geometry-only.json with degraded flag and screenshotError evidence', async () => {
    const raw = await readFixtureText('permission-degraded-geometry-only.json');
    const result = adaptMacOSCaptureResponse(raw);
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.degraded).toBe(true);
    expect(result.snapshot.macos.status).toBe('degraded');
    expect(result.snapshot.macos.permissions).toEqual({
      accessibility: true,
      screenRecording: false,
    });
    expect(result.snapshot.macos.screenshot.status).toBe('permission_denied');
    expect(result.snapshot.rawScreenshotPng).toBeUndefined();
    expect(result.snapshot.macos.screenshotValidated).toBe(false);
    expect(result.snapshot.deviceInfo?.screenshotError).toContain('Screen Recording');
    expect(
      result.snapshot.macos.warnings.some((w) => w.code === 'screenshot_permission_denied'),
    ).toBe(true);
  });

  it('surfaces ax_permission_denied from ax-permission-denied-error.json without losing diagnostics', async () => {
    const raw = await readFixtureText('ax-permission-denied-error.json');
    const parsed = parseMacOSCaptureResponse(raw);
    expect(parsed.status).toBe('error');
    expect(parsed.error?.code).toBe('ax_permission_denied');

    expect(() => buildMacOSSnapshot(parsed)).toThrowError(MacOSCaptureAdapterError);
    try {
      buildMacOSSnapshot(parsed);
    } catch (err) {
      expect(err).toBeInstanceOf(MacOSCaptureAdapterError);
      expect((err as MacOSCaptureAdapterError).code).toBe('ax_permission_denied');
    }

    const adapted = adaptMacOSCaptureResponse(raw);
    expect(adapted.ok).toBe(false);
    if (adapted.ok) return;
    expect(adapted.error.code).toBe('ax_permission_denied');
    expect(adapted.permissions).toEqual({ accessibility: false, screenRecording: false });
    expect(adapted.response?.screenshot.status).toBe('not_attempted');
  });

  it('preserves truncation evidence and warnings from bounded-truncation.json', async () => {
    const raw = await readFixtureText('bounded-truncation.json');
    const result = adaptMacOSCaptureResponse(raw);
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const { snapshot } = result;
    expect(snapshot.macos.truncation).toMatchObject({
      truncated: true,
      reason: 'max_nodes',
      nodesVisited: 3,
      nodesEmitted: 3,
      prunedNodeCapCount: 5,
      adapterAtomsTruncated: false,
    });
    expect(snapshot.stats?.prunedSubtrees).toBe(5);
    expect(snapshot.macos.warnings.some((w) => w.code === 'tree_truncated')).toBe(true);
  });
});

describe('macOS capture adapter — bounded protocol validation & negative cases', () => {
  it('rejects malformed JSON, wrong schemaVersion, wrong platform/unit, and oversized payloads', async () => {
    expect(() => parseMacOSCaptureResponse('{not-json')).toThrowError(MacOSCaptureAdapterError);

    const base = JSON.parse(await readFixtureText('retina-window-full.json')) as Record<
      string,
      unknown
    >;

    try {
      parseMacOSCaptureResponse({ ...base, schemaVersion: '2.0.0' });
      expect.unreachable('should reject unsupported schemaVersion');
    } catch (err) {
      expect((err as MacOSCaptureAdapterError).code).toBe('unsupported_schema_version');
    }

    try {
      parseMacOSCaptureResponse({ ...base, platform: 'ios' });
      expect.unreachable('should reject non-macos platform');
    } catch (err) {
      expect((err as MacOSCaptureAdapterError).code).toBe('invalid_payload');
    }

    try {
      parseMacOSCaptureResponse({ ...base, unit: 'px' });
      expect.unreachable('should reject non-pt unit');
    } catch (err) {
      expect((err as MacOSCaptureAdapterError).code).toBe('invalid_payload');
    }

    const rawStr = JSON.stringify(base);
    try {
      parseMacOSCaptureResponse(rawStr, { maxBytes: 1024 });
      expect.unreachable('should reject string payload exceeding maxBytes');
    } catch (err) {
      expect((err as MacOSCaptureAdapterError).code).toBe('payload_too_large');
    }

    // Object input enforces the exact same maxBytes cap as string input
    try {
      parseMacOSCaptureResponse(base, { maxBytes: 1024 });
      expect.unreachable('should reject object payload exceeding maxBytes');
    } catch (err) {
      expect((err as MacOSCaptureAdapterError).code).toBe('payload_too_large');
    }

    const adaptedObjCap = adaptMacOSCaptureResponse(base, { parseOptions: { maxBytes: 1024 } });
    const adaptedStrCap = adaptMacOSCaptureResponse(rawStr, { parseOptions: { maxBytes: 1024 } });
    expect(adaptedObjCap.ok).toBe(false);
    expect(adaptedStrCap.ok).toBe(false);
    if (!adaptedObjCap.ok && !adaptedStrCap.ok) {
      expect(adaptedObjCap.error.code).toBe('payload_too_large');
      expect(adaptedStrCap.error.code).toBe('payload_too_large');
    }

    // Circular object is rejected deterministically without unbounded recursion
    const cyclic: Record<string, unknown> = { a: 1 };
    cyclic.self = cyclic;
    try {
      parseMacOSCaptureResponse(cyclic, { maxBytes: 1024 });
      expect.unreachable('should reject circular object');
    } catch (err) {
      expect((err as MacOSCaptureAdapterError).code).toBe('invalid_payload');
    }

    // Huge object fails fast on maxBytes without serializing the entire object
    const hugeObj = { ...base, padding: 'x'.repeat(2 * 1024 * 1024) };
    try {
      parseMacOSCaptureResponse(hugeObj, { maxBytes: 1024 });
      expect.unreachable('should reject huge object quickly');
    } catch (err) {
      expect((err as MacOSCaptureAdapterError).code).toBe('payload_too_large');
    }
  });

  it('enforces bounded maxDepth and maxNodes during AX tree parsing', async () => {
    const raw = await readFixtureText('retina-window-full.json');

    try {
      parseMacOSCaptureResponse(raw, { maxDepth: 1 });
      expect.unreachable('should reject tree deeper than maxDepth');
    } catch (err) {
      expect((err as MacOSCaptureAdapterError).code).toBe('tree_limit_exceeded');
    }

    try {
      parseMacOSCaptureResponse(raw, { maxNodes: 3 });
      expect.unreachable('should reject tree with more nodes than maxNodes');
    } catch (err) {
      expect((err as MacOSCaptureAdapterError).code).toBe('tree_limit_exceeded');
    }
  });

  it('rejects geometrically inconsistent rectangles and non-zero window local origin', async () => {
    const base = JSON.parse(await readFixtureText('retina-window-full.json')) as Record<
      string,
      unknown
    >;
    const badRect = {
      ...(base.window as Record<string, unknown>),
      frameLocalPt: {
        left: 0,
        top: 0,
        right: 999,
        bottom: 460,
        width: 720,
        height: 460,
        midX: 360,
        midY: 230,
      },
    };
    expect(() => parseMacOSCaptureResponse({ ...base, window: badRect })).toThrowError(
      MacOSCaptureAdapterError,
    );

    const badOrigin = {
      ...(base.window as Record<string, unknown>),
      frameLocalPt: {
        left: 10,
        top: 0,
        right: 730,
        bottom: 460,
        width: 720,
        height: 460,
        midX: 370,
        midY: 230,
      },
    };
    expect(() => parseMacOSCaptureResponse({ ...base, window: badOrigin })).toThrowError(
      MacOSCaptureAdapterError,
    );
  });

  it('rejects duplicate AX node IDs and out-of-window or inconsistent clippedLocalPt while preserving negative coords and partial clipping', async () => {
    const base = JSON.parse(await readFixtureText('retina-window-full.json')) as {
      window: Record<string, unknown>;
      root: { children: Array<Record<string, unknown>> };
    };

    // Duplicate node ID in tree
    const dup = structuredClone(base);
    dup.root.children.push(structuredClone(dup.root.children[2]!));
    expect(() => parseMacOSCaptureResponse(dup)).toThrowError(MacOSCaptureAdapterError);
    const dupAdapted = adaptMacOSCaptureResponse(dup);
    expect(dupAdapted.ok).toBe(false);
    if (!dupAdapted.ok) {
      expect(dupAdapted.error.code).toBe('invalid_payload');
    }

    // Direct extractMacOSAtoms also rejects duplicate node IDs
    const parsedValid = parseMacOSCaptureResponse(base);
    const craftedDup = {
      ...parsedValid,
      root: {
        ...parsedValid.root!,
        children: [...parsedValid.root!.children, parsedValid.root!.children[2]!],
      },
    };
    expect(() => extractMacOSAtoms(craftedDup)).toThrowError(MacOSCaptureAdapterError);

    // Out-of-window clippedLocalPt (negative left/right outside [0, 720])
    const outside = structuredClone(base);
    outside.root.children[2]!.clippedLocalPt = {
      left: -90,
      right: -10,
      width: 80,
      midX: -50,
      top: 20,
      bottom: 40,
      height: 20,
      midY: 30,
    };
    const outsideAdapted = adaptMacOSCaptureResponse(outside);
    expect(outsideAdapted.ok).toBe(false);
    if (!outsideAdapted.ok) {
      expect(outsideAdapted.error.code).toBe('invalid_payload');
    }

    // Inconsistent clippedLocalPt (inside window, but does not match frameLocalPt ∩ window.frameLocalPt)
    const inconsistent = structuredClone(base);
    inconsistent.root.children[2]!.clippedLocalPt = {
      left: 10,
      right: 90,
      width: 80,
      midX: 50,
      top: 20,
      bottom: 40,
      height: 20,
      midY: 30,
    };
    const inconsistentAdapted = adaptMacOSCaptureResponse(inconsistent);
    expect(inconsistentAdapted.ok).toBe(false);
    if (!inconsistentAdapted.ok) {
      expect(inconsistentAdapted.error.code).toBe('invalid_payload');
    }

    // Legitimate partial clipping across left edge (negative unclipped frameLocalPt.left, valid clippedLocalPt.left = 0)
    const partialLeft = structuredClone(base);
    const toolbar = partialLeft.root.children[1] as { children: Array<Record<string, unknown>> };
    const btn = toolbar.children[0]!;
    btn.frameGlobalPt = {
      left: 100,
      right: 172,
      width: 72,
      midX: 136,
      top: 116,
      bottom: 144,
      height: 28,
      midY: 130,
    };
    btn.frameLocalPt = {
      left: -20,
      right: 52,
      width: 72,
      midX: 16,
      top: 36,
      bottom: 64,
      height: 28,
      midY: 50,
    };
    btn.clippedLocalPt = {
      left: 0,
      right: 52,
      width: 52,
      midX: 26,
      top: 36,
      bottom: 64,
      height: 28,
      midY: 50,
    };
    btn.isClippedByWindow = true;
    const partialRes = adaptMacOSCaptureResponse(partialLeft);
    expect(partialRes.ok).toBe(true);
    if (partialRes.ok) {
      expect(partialRes.snapshot.macos.clippedNodes).toHaveLength(1);
      expect(partialRes.snapshot.macos.clippedNodes[0]?.overflowEdges).toEqual([
        { direction: 'left', overflowPx: 20 },
      ]);
    }
  });

  it('accepts legitimate 0.05/0.06/0.07pt clipped intersections on both axes without rejecting the window or faking optical ink, while rejecting 0pt, empty, negative, out-of-bounds, and inconsistent rects', async () => {
    const base = JSON.parse(await readFixtureText('retina-window-full.json')) as {
      window: {
        frameGlobalPt: { left: number; top: number; right: number; bottom: number; width: number; height: number };
        frameLocalPt: { left: number; top: number; right: number; bottom: number; width: number; height: number };
      };
      root: { children: Array<Record<string, unknown>> };
    };
    const winGlobal = base.window.frameGlobalPt;
    const winLocal = base.window.frameLocalPt;
    const png2x = makeSolidPng(1440, 920);
    const decoded2x = decodePng(png2x);

    const round2 = (n: number): number => {
      const r = Math.round(n * 100) / 100;
      return Object.is(r, -0) ? 0 : r;
    };
    const makeRect = (left: number, top: number, width: number, height: number) => {
      const l = round2(left);
      const t = round2(top);
      const w = round2(width);
      const h = round2(height);
      return {
        left: l,
        top: t,
        right: round2(l + w),
        bottom: round2(t + h),
        width: w,
        height: h,
        midX: round2(l + w / 2),
        midY: round2(t + h / 2),
      };
    };

    const buildEdgeButtonPayload = (axis: 'x-right' | 'x-left' | 'y-bottom' | 'y-top', visiblePt: number) => {
      const cloned = structuredClone(base);
      const btnW = 50;
      const btnH = 22;
      const localLeft =
        axis === 'x-right'
          ? winLocal.right - visiblePt
          : axis === 'x-left'
            ? winLocal.left - (btnW - visiblePt)
            : 120;
      const localTop =
        axis === 'y-bottom'
          ? winLocal.bottom - visiblePt
          : axis === 'y-top'
            ? winLocal.top - (btnH - visiblePt)
            : 120;
      const frameLocalPt = makeRect(localLeft, localTop, btnW, btnH);
      const frameGlobalPt = makeRect(winGlobal.left + localLeft, winGlobal.top + localTop, btnW, btnH);
      const clipLeft = Math.max(frameLocalPt.left, winLocal.left);
      const clipTop = Math.max(frameLocalPt.top, winLocal.top);
      const clipRight = Math.min(frameLocalPt.right, winLocal.right);
      const clipBottom = Math.min(frameLocalPt.bottom, winLocal.bottom);
      const clippedLocalPt = makeRect(
        clipLeft,
        clipTop,
        Math.max(0, clipRight - clipLeft),
        Math.max(0, clipBottom - clipTop),
      );
      cloned.root.children.push({
        id: `ax-sliver-${axis}-${visiblePt}`,
        parentId: 'ax-1',
        depth: 1,
        role: 'AXButton',
        subrole: null,
        roleCategory: 'button',
        title: 'Edge Action',
        label: 'Edge Action',
        identifier: `edge-btn-${axis}`,
        value: null,
        valueRedacted: false,
        enabled: true,
        focused: false,
        inTitlebar: false,
        inToolbar: false,
        inNavigation: false,
        isClippedByWindow: true,
        frameGlobalPt,
        frameLocalPt,
        clippedLocalPt,
        children: [],
      });
      return cloned;
    };

    for (const axis of ['x-right', 'x-left', 'y-bottom', 'y-top'] as const) {
      for (const visiblePt of [0.05, 0.06, 0.07]) {
        const payload = buildEdgeButtonPayload(axis, visiblePt);
        const parsed = parseMacOSCaptureResponse(payload);
        const adapted = adaptMacOSCaptureResponse(payload, { screenshotPng: png2x });
        expect(adapted.ok, `${axis} ${visiblePt}pt should be accepted`).toBe(true);
        if (!adapted.ok) continue;

        // Whole window remains intact with existing controls plus the clipped sliver
        expect(adapted.snapshot.atoms.some((a) => a.text === 'Refresh')).toBe(true);
        const sliverAtom = adapted.snapshot.atoms.find((a) => a.testId === `edge-btn-${axis}`);
        expect(sliverAtom).toBeDefined();
        if (axis === 'x-right' || axis === 'x-left') {
          expect(sliverAtom?.rect.width).toBeCloseTo(visiblePt, 2);
          expect(sliverAtom?.rect.height).toBe(22);
        } else {
          expect(sliverAtom?.rect.width).toBe(50);
          expect(sliverAtom?.rect.height).toBeCloseTo(visiblePt, 2);
        }
        expect(adapted.snapshot.macos.clippedNodes.some((n) => n.nodeId === `ax-sliver-${axis}-${visiblePt}`)).toBe(true);

        // Direct buildMacOSSnapshot & extractMacOSAtoms stay consistent
        const directSnapshot = buildMacOSSnapshot(parsed, { screenshotPng: png2x });
        expect(directSnapshot.atoms.some((a) => a.testId === `edge-btn-${axis}`)).toBe(true);

        // Core optical pipeline must not fabricate visible ink measurements on subpixel slivers
        const analysis = analyzeAtomsAndOptical({
          atoms: adapted.snapshot.atoms,
          viewport: adapted.snapshot.viewport,
          platform: adapted.snapshot.platform,
          unit: adapted.snapshot.unit,
          scaleFactor: adapted.snapshot.scaleFactor,
          pageMeta: adapted.snapshot.pageMeta,
          decodedScreenshot: decoded2x,
          checkPillOptical: true,
        });
        expect(
          analysis.findings.some((f) => f.axis === 'optical' && f.subject.id === sliverAtom?.id),
        ).toBe(false);
        const directOptical = analyzePillOpticalAlignment(
          [sliverAtom!],
          decoded2x,
          adapted.snapshot.scaleFactor,
          adapted.snapshot.unit,
        );
        expect(directOptical.measurements).toHaveLength(0);
      }

      // 0pt touching-edge intersection must be rejected on both axes
      const zeroPayload = buildEdgeButtonPayload(axis, 0);
      expect(() => parseMacOSCaptureResponse(zeroPayload)).toThrowError(MacOSCaptureAdapterError);
      const zeroAdapted = adaptMacOSCaptureResponse(zeroPayload);
      expect(zeroAdapted.ok).toBe(false);
      if (!zeroAdapted.ok) {
        expect(zeroAdapted.error.code).toBe('invalid_payload');
      }
    }

    // Empty clippedLocalPt even when frameLocalPt has a 0.05pt overlap must be rejected
    const emptyClip = buildEdgeButtonPayload('x-right', 0.05);
    const emptyClipNode = emptyClip.root.children[emptyClip.root.children.length - 1]!;
    emptyClipNode.clippedLocalPt = makeRect(winLocal.right, 120, 0, 22);
    expect(() => parseMacOSCaptureResponse(emptyClip)).toThrowError(MacOSCaptureAdapterError);

    // Out-of-bounds sliver [720, 720.05] sitting outside the right edge within RECT_EPSILON must be rejected
    const outsideSliver = buildEdgeButtonPayload('x-right', 0.05);
    const outsideSliverNode = outsideSliver.root.children[outsideSliver.root.children.length - 1]!;
    outsideSliverNode.clippedLocalPt = makeRect(winLocal.right, 120, 0.05, 22);
    expect(() => parseMacOSCaptureResponse(outsideSliver)).toThrowError(MacOSCaptureAdapterError);

    // Negative / inverted clippedLocalPt (right < left even within RECT_EPSILON) must be rejected
    const inverted = buildEdgeButtonPayload('x-right', 0.05);
    const invertedNode = inverted.root.children[inverted.root.children.length - 1]!;
    invertedNode.clippedLocalPt = {
      left: 720,
      right: 719.99,
      width: 0,
      midX: 720,
      top: 120,
      bottom: 142,
      height: 22,
      midY: 131,
    };
    expect(() => parseMacOSCaptureResponse(inverted)).toThrowError(MacOSCaptureAdapterError);

    // Direct extractMacOSAtoms bypassing JSON parser must also reject empty, negative, and inconsistent rects
    const validParsed = parseMacOSCaptureResponse(buildEdgeButtonPayload('x-right', 0.05));
    const targetChild = validParsed.root!.children[validParsed.root!.children.length - 1]!;

    const directNegative = {
      ...validParsed,
      root: {
        ...validParsed.root!,
        children: [
          ...validParsed.root!.children.slice(0, -1),
          {
            ...targetChild,
            clippedLocalPt: { ...targetChild.clippedLocalPt, width: -0.05 },
          },
        ],
      },
    };
    expect(() => extractMacOSAtoms(directNegative)).toThrowError(MacOSCaptureAdapterError);

    const directInconsistent = {
      ...validParsed,
      root: {
        ...validParsed.root!,
        children: [
          ...validParsed.root!.children.slice(0, -1),
          {
            ...targetChild,
            clippedLocalPt: { ...targetChild.clippedLocalPt, midX: 500 },
          },
        ],
      },
    };
    expect(() => extractMacOSAtoms(directInconsistent)).toThrowError(MacOSCaptureAdapterError);
  });
});

describe('macOS capture adapter — security & privacy boundaries', () => {
  it('treats screenshot.filePath in JSON as metadata only and validates only explicit caller PNGs', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'ui-caliper-macos-test-'));
    try {
      const pngPath = join(dir, 'retina.png');
      const png2x = makeSolidPng(1440, 920);
      await writeFile(pngPath, png2x);

      const base = JSON.parse(await readFixtureText('retina-window-full.json')) as Record<
        string,
        unknown
      >;
      const withFilePath = {
        ...base,
        screenshot: {
          ...(base.screenshot as Record<string, unknown>),
          filePath: pngPath,
        },
      };
      const jsonPath = join(dir, 'capture.json');
      await writeFile(jsonPath, JSON.stringify(withFilePath), 'utf8');

      // Without explicit screenshotPath/screenshotPng, filePath inside JSON is NEVER read
      const metadataOnly = await loadMacOSOfflineSnapshot({ captureJsonPath: jsonPath });
      expect(metadataOnly.rawScreenshotPng).toBeUndefined();
      expect(metadataOnly.macos.screenshotValidated).toBe(false);
      expect(metadataOnly.macos.screenshot.filePath).toBe(pngPath);

      // With explicit screenshotPath supplied by caller, PNG is read and validated
      const withExplicitPng = await loadMacOSOfflineSnapshot({
        captureJsonPath: jsonPath,
        screenshotPath: pngPath,
      });
      expect(withExplicitPng.rawScreenshotPng).toEqual(png2x);
      expect(withExplicitPng.macos.screenshotValidated).toBe(true);
      expect(withExplicitPng.scaleFactor).toBe(2);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('rejects corrupt PNGs and PNGs whose dimensions disagree with window scale or physicalSizePx', async () => {
    const parsed = parseMacOSCaptureResponse(await readFixtureText('retina-window-full.json'));

    try {
      validateExplicitMacOSScreenshotPng(Buffer.from('not-a-png'), parsed);
      expect.unreachable('should reject corrupt PNG bytes');
    } catch (err) {
      expect((err as MacOSCaptureAdapterError).code).toBe('invalid_screenshot_png');
    }

    try {
      // retina-window-full declares 1440x920px (2x), passing 720x460px (1x) must fail
      validateExplicitMacOSScreenshotPng(makeSolidPng(720, 460), parsed);
      expect.unreachable('should reject mismatched PNG dimensions');
    } catch (err) {
      expect((err as MacOSCaptureAdapterError).code).toBe('screenshot_dimension_mismatch');
    }

    // Window 2x with tampered screenshot metadata claiming 1x (720x460px) must be rejected
    const base = JSON.parse(await readFixtureText('retina-window-full.json')) as {
      window: {
        frameLocalPt: Record<string, number>;
        frameGlobalPt: Record<string, number>;
        visibleFrameLocalPt: Record<string, number>;
        visibleFrameGlobalPt: Record<string, number>;
        coordinateSpace: { scaleFactor: number };
      };
      screenshot: Record<string, unknown>;
    };
    const scaleMismatch = structuredClone(base);
    scaleMismatch.screenshot.physicalSizePx = { width: 720, height: 460 };
    scaleMismatch.screenshot.scaleFactor = 1;
    const scaleMismatchRes = adaptMacOSCaptureResponse(scaleMismatch, {
      screenshotPng: makeSolidPng(720, 460),
    });
    expect(scaleMismatchRes.ok).toBe(false);
    if (!scaleMismatchRes.ok) {
      expect(scaleMismatchRes.error.code).toBe('screenshot_dimension_mismatch');
    }

    // Window 2x (720x460pt) with omitted physicalSizePx and 1.9x PNG (1368x874px) must be rejected
    const omittedPx = structuredClone(base);
    delete omittedPx.screenshot.physicalSizePx;
    const omittedPxRes = adaptMacOSCaptureResponse(omittedPx, {
      screenshotPng: makeSolidPng(1368, 874),
    });
    expect(omittedPxRes.ok).toBe(false);
    if (!omittedPxRes.ok) {
      expect(omittedPxRes.error.code).toBe('screenshot_dimension_mismatch');
    }

    // Legitimate physical pixel rounding on fractional logical pt (e.g. 720.4x460.6pt at 2x -> 1441x921px) is allowed
    const fractional = structuredClone(base);
    fractional.window.frameLocalPt = {
      left: 0,
      top: 0,
      right: 720.4,
      bottom: 460.6,
      width: 720.4,
      height: 460.6,
      midX: 360.2,
      midY: 230.3,
    };
    fractional.window.frameGlobalPt = {
      left: 120,
      top: 80,
      right: 840.4,
      bottom: 540.6,
      width: 720.4,
      height: 460.6,
      midX: 480.2,
      midY: 310.3,
    };
    fractional.window.visibleFrameLocalPt = structuredClone(fractional.window.frameLocalPt);
    fractional.window.visibleFrameGlobalPt = structuredClone(fractional.window.frameGlobalPt);
    // Align root node frameLocalPt/clippedLocalPt with fractional window frame
    const fractionalRoot = (fractional as unknown as { root: Record<string, unknown> }).root;
    fractionalRoot.frameLocalPt = structuredClone(fractional.window.frameLocalPt);
    fractionalRoot.clippedLocalPt = structuredClone(fractional.window.frameLocalPt);
    fractionalRoot.frameGlobalPt = structuredClone(fractional.window.frameGlobalPt);
    fractional.screenshot.logicalSizePt = { width: 720.4, height: 460.6 };
    fractional.screenshot.physicalSizePx = { width: 1441, height: 921 };
    const fractionalRes = adaptMacOSCaptureResponse(fractional, {
      screenshotPng: makeSolidPng(1441, 921),
    });
    expect(fractionalRes.ok).toBe(true);
    if (fractionalRes.ok) {
      expect(fractionalRes.snapshot.scaleFactor).toBe(2);
      expect(fractionalRes.snapshot.screenSizePx).toEqual({ width: 1441, height: 921 });
    }
  });

  it('redacts AXSecureTextField unconditionally and editable fields by default across response, atoms, diagnostics, and subtrees without mutating caller input', async () => {
    const base = JSON.parse(await readFixtureText('retina-window-full.json')) as {
      root: { children: Array<Record<string, unknown>> };
    };
    const textNode = base.root.children.find((c) => c.identifier === 'fixture-text-field');
    const secureNode = base.root.children.find((c) => c.identifier === 'fixture-secure-field');
    if (!textNode || !secureNode) throw new Error('Expected fixture input nodes');

    textNode.title = 'DRAFT_TITLE';
    textNode.label = 'DRAFT_LABEL';
    textNode.value = 'sensitive-draft-text';
    textNode.valueRedacted = false;
    textNode.isClippedByWindow = true;
    textNode.frameLocalPt = {
      left: -10,
      right: 218,
      width: 228,
      midX: 104,
      top: 116,
      bottom: 140,
      height: 24,
      midY: 128,
    };
    textNode.clippedLocalPt = {
      left: 0,
      right: 218,
      width: 218,
      midX: 109,
      top: 116,
      bottom: 140,
      height: 24,
      midY: 128,
    };
    textNode.children = [
      {
        ...textNode,
        id: 'ax-5-child-text',
        parentId: textNode.id,
        depth: 2,
        role: 'AXStaticText',
        subrole: null,
        roleCategory: 'text',
        title: null,
        label: null,
        identifier: null,
        value: 'DRAFT_CHILD_TEXT',
        valueRedacted: false,
        children: [],
      },
      {
        ...textNode,
        id: 'ax-5-child-heading',
        parentId: textNode.id,
        depth: 2,
        role: 'AXHeading',
        subrole: null,
        roleCategory: 'heading',
        title: 'DRAFT_CHILD_HEADING',
        label: null,
        identifier: null,
        value: null,
        valueRedacted: false,
        children: [],
      },
    ];

    secureNode.title = 'SECRET_TITLE';
    secureNode.label = 'SECRET_LABEL';
    secureNode.value = 'top-secret-password';
    secureNode.valueRedacted = false;
    secureNode.children = [
      {
        ...secureNode,
        id: 'ax-6-child-heading',
        parentId: secureNode.id,
        depth: 2,
        role: 'AXHeading',
        subrole: null,
        roleCategory: 'heading',
        title: null,
        label: null,
        identifier: null,
        value: 'SECRET_CHILD_TEXT',
        valueRedacted: false,
        isClippedByWindow: true,
        frameLocalPt: {
          left: -5,
          right: 100,
          width: 105,
          midX: 47.5,
          top: 152,
          bottom: 176,
          height: 24,
          midY: 164,
        },
        clippedLocalPt: {
          left: 0,
          right: 100,
          width: 100,
          midX: 50,
          top: 152,
          bottom: 176,
          height: 24,
          midY: 164,
        },
        children: [],
      },
    ];

    const callerBefore = structuredClone(base);

    // Default mode: parse, adapt, and snapshot all strip title/label/value and prune subtrees
    const parsedDefault = parseMacOSCaptureResponse(base);
    const serializedParsedDefault = JSON.stringify(parsedDefault);
    for (const secret of [
      'DRAFT_TITLE',
      'DRAFT_LABEL',
      'sensitive-draft-text',
      'DRAFT_CHILD_TEXT',
      'DRAFT_CHILD_HEADING',
      'SECRET_TITLE',
      'SECRET_LABEL',
      'top-secret-password',
      'SECRET_CHILD_TEXT',
    ]) {
      expect(serializedParsedDefault).not.toContain(secret);
    }

    const adaptedDefault = adaptMacOSCaptureResponse(base);
    expect(adaptedDefault.ok).toBe(true);
    if (!adaptedDefault.ok) return;
    const serializedAdaptedDefault = JSON.stringify(adaptedDefault);
    for (const secret of [
      'DRAFT_TITLE',
      'DRAFT_LABEL',
      'sensitive-draft-text',
      'DRAFT_CHILD_TEXT',
      'DRAFT_CHILD_HEADING',
      'SECRET_TITLE',
      'SECRET_LABEL',
      'top-secret-password',
      'SECRET_CHILD_TEXT',
    ]) {
      expect(serializedAdaptedDefault).not.toContain(secret);
    }
    expect(adaptedDefault.snapshot.macos.privacy.adapterRedactedNodeCount).toBe(2);

    // Caller's original object must remain completely unmutated
    expect(base).toEqual(callerBefore);

    // Opt-in redactInputValues: false allows non-secure input text, but AXSecureTextField & its subtree remain completely redacted
    const adaptedOptIn = adaptMacOSCaptureResponse(base, { redactInputValues: false });
    expect(adaptedOptIn.ok).toBe(true);
    if (!adaptedOptIn.ok) return;
    const serializedOptIn = JSON.stringify(adaptedOptIn);
    expect(serializedOptIn).toContain('DRAFT_TITLE');
    for (const secret of ['SECRET_TITLE', 'SECRET_LABEL', 'top-secret-password', 'SECRET_CHILD_TEXT']) {
      expect(serializedOptIn).not.toContain(secret);
    }
    expect(adaptedOptIn.snapshot.macos.privacy.adapterRedactedNodeCount).toBe(1);

    // Direct buildMacOSSnapshot/extractMacOSAtoms on unparsed response also redacts without mutating caller
    const directParsedOptIn = parseMacOSCaptureResponse(base, { redactInputValues: false });
    const directSnapshot = buildMacOSSnapshot(directParsedOptIn, { redactInputValues: true });
    const serializedDirect = JSON.stringify(directSnapshot);
    for (const secret of [
      'DRAFT_TITLE',
      'DRAFT_LABEL',
      'sensitive-draft-text',
      'DRAFT_CHILD_TEXT',
      'DRAFT_CHILD_HEADING',
      'SECRET_TITLE',
      'SECRET_LABEL',
      'top-secret-password',
      'SECRET_CHILD_TEXT',
    ]) {
      expect(serializedDirect).not.toContain(secret);
    }
    expect(base).toEqual(callerBefore);
  });
});

describe('macOS capture helper client — subprocess boundary', () => {
  it('requires an explicit target before spawning the helper', async () => {
    let spawned = false;
    const result = await captureMacOSWindow({
      _execFile: async () => {
        spawned = true;
        return { stdout: '', stderr: '', exitCode: 0 };
      },
    });
    expect(spawned).toBe(false);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('target_required');
    }
  });

  it('parses version, check-permissions, and structured non-zero error responses', async () => {
    const ver = await getMacOSCaptureHelperVersion({
      _execFile: async () => ({
        stdout: '{"platform":"macos","schemaVersion":"1.0.0","unit":"pt"}',
        stderr: '',
        exitCode: 0,
      }),
    });
    expect(ver).toEqual({ schemaVersion: '1.0.0', platform: 'macos', unit: 'pt' });

    const perms = await checkMacOSCapturePermissions({
      _execFile: async () => ({
        stdout:
          '{"permissions":{"accessibility":true,"screenRecording":false},"platform":"macos","schemaVersion":"1.0.0"}',
        stderr: '',
        exitCode: 0,
      }),
    });
    expect(perms.permissions).toEqual({ accessibility: true, screenRecording: false });

    const deniedJson = await readFixtureText('ax-permission-denied-error.json');
    const denied = await captureMacOSWindow({
      pid: 8888,
      geometryOnly: true,
      _execFile: async () => ({ stdout: deniedJson, stderr: '', exitCode: 3 }),
    });
    expect(denied.ok).toBe(false);
    if (!denied.ok) {
      expect(denied.error.code).toBe('ax_permission_denied');
      expect(denied.permissions).toEqual({ accessibility: false, screenRecording: false });
    }
  });

  it('rejects target mismatches and non-zero exit codes with ok/degraded JSON while preserving valid degraded captures', async () => {
    const retinaJson = await readFixtureText('retina-window-full.json');
    const degradedJson = await readFixtureText('permission-degraded-geometry-only.json');

    // Mismatched PID/windowId returned with exitCode 0 must be rejected
    const wrongTarget = await captureMacOSWindow({
      pid: 999,
      windowId: 42,
      geometryOnly: true,
      _execFile: async () => ({ stdout: retinaJson, stderr: '', exitCode: 0 }),
    });
    expect(wrongTarget.ok).toBe(false);
    if (!wrongTarget.ok) {
      expect(wrongTarget.error.code).toBe('pid_window_mismatch');
    }

    // Mismatched bundleId or windowTitle must be rejected
    const wrongBundle = await captureMacOSWindow({
      bundleId: 'com.other.app',
      geometryOnly: true,
      _execFile: async () => ({ stdout: retinaJson, stderr: '', exitCode: 0 }),
    });
    expect(wrongBundle.ok).toBe(false);
    if (!wrongBundle.ok) {
      expect(wrongBundle.error.code).toBe('target_mismatch');
    }

    const wrongTitle = await captureMacOSWindow({
      pid: 8888,
      windowTitle: 'Different Window',
      geometryOnly: true,
      _execFile: async () => ({ stdout: retinaJson, stderr: '', exitCode: 0 }),
    });
    expect(wrongTitle.ok).toBe(false);
    if (!wrongTitle.ok) {
      expect(wrongTitle.error.code).toBe('target_mismatch');
    }

    // Non-zero exit code cannot be masked by status: "ok" JSON
    const nonZeroOk = await captureMacOSWindow({
      pid: 8888,
      windowId: 9001,
      geometryOnly: true,
      _execFile: async () => ({ stdout: retinaJson, stderr: 'helper crashed after flush', exitCode: 7 }),
    });
    expect(nonZeroOk.ok).toBe(false);
    if (!nonZeroOk.ok) {
      expect(nonZeroOk.error.code).toBe('helper_execution_failed');
    }

    // Legitimate permission degradation with exitCode 0 and matching target succeeds
    const validDegraded = await captureMacOSWindow({
      pid: 8888,
      windowId: 9001,
      bundleId: 'dev.uic.synthetic-fixture',
      geometryOnly: true,
      _execFile: async () => ({ stdout: degradedJson, stderr: '', exitCode: 0 }),
    });
    expect(validDegraded.ok).toBe(true);
    if (validDegraded.ok) {
      expect(validDegraded.degraded).toBe(true);
      expect(validDegraded.snapshot.macos.screenshot.status).toBe('permission_denied');
    }
  });

  it('parses and surfaces structured Swift cancelled error responses instead of invalid_payload', async () => {
    const cancelledPayload = JSON.stringify({
      schemaVersion: MACOS_CAPTURE_SCHEMA_VERSION,
      platform: 'macos',
      unit: 'pt',
      capturedAt: '2026-12-14T00:00:00Z',
      status: 'error',
      request: {
        pid: 8888,
        bundleId: null,
        windowId: null,
        windowTitle: null,
        geometryOnly: true,
        screenshotOutPath: null,
        maxDepth: 24,
        maxNodes: 2000,
        timeoutMs: 10000,
        redactInputValues: true,
      },
      permissions: { accessibility: true, screenRecording: false },
      displays: [],
      window: null,
      screenshot: {
        status: 'not_attempted',
        filePath: null,
        pixelSize: null,
        scaleFactor: null,
        failureReason: null,
      },
      tree: null,
      warnings: [{ code: 'caller_cancelled', message: 'Task cancelled prior to commit' }],
      error: {
        code: 'cancelled',
        message: 'Capture cancelled by caller before atomic commit',
        details: { stage: 'commit' },
      },
    });

    const parsed = parseMacOSCaptureResponse(cancelledPayload);
    expect(parsed.status).toBe('error');
    expect(parsed.error?.code).toBe('cancelled');
    expect(parsed.error?.details).toEqual({ stage: 'commit' });

    const adapted = adaptMacOSCaptureResponse(cancelledPayload);
    expect(adapted.ok).toBe(false);
    if (!adapted.ok) {
      expect(adapted.error.code).toBe('cancelled');
      expect(adapted.error.code).not.toBe('invalid_payload');
      expect(adapted.error.details).toEqual({ stage: 'commit' });
      expect(adapted.warnings).toHaveLength(1);
    }

    const live = await captureMacOSWindow({
      pid: 8888,
      geometryOnly: true,
      _execFile: async () => ({ stdout: cancelledPayload, stderr: '', exitCode: 5 }),
    });
    expect(live.ok).toBe(false);
    if (!live.ok) {
      expect(live.error.code).toBe('cancelled');
      expect(live.error.code).not.toBe('invalid_payload');
      expect(live.error.details).toEqual({ stage: 'commit' });
      expect(live.permissions).toEqual({ accessibility: true, screenRecording: false });
      expect(live.warnings).toHaveLength(1);
    }
  });
});
