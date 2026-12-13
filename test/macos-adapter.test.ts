import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  adaptMacOSCaptureResponse,
  buildMacOSSnapshot,
  captureMacOSWindow,
  checkMacOSCapturePermissions,
  getMacOSCaptureHelperVersion,
  loadMacOSOfflineSnapshot,
  MACOS_CAPTURE_SCHEMA_VERSION,
  MacOSCaptureAdapterError,
  parseMacOSCaptureResponse,
  validateExplicitMacOSScreenshotPng,
} from '../src/adapters/macos/index.js';
import { analyzeDomLayoutRules } from '../src/core/dom-rules.js';
import { createPixelImage, encodePng } from '../src/core/png-codec.js';
import { analyzeRailGrid } from '../src/core/rails.js';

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
      expect.unreachable('should reject payload exceeding maxBytes');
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
  });

  it('redacts AXSecureTextField unconditionally and editable fields by default even on tampered JSON', async () => {
    const base = JSON.parse(await readFixtureText('retina-window-full.json')) as {
      root: { children: Array<Record<string, unknown>> };
    };
    const textNode = base.root.children.find((c) => c.identifier === 'fixture-text-field');
    const secureNode = base.root.children.find((c) => c.identifier === 'fixture-secure-field');
    if (!textNode || !secureNode) throw new Error('Expected fixture input nodes');

    textNode.value = 'sensitive-draft-text';
    textNode.valueRedacted = false;
    secureNode.value = 'top-secret-password';
    secureNode.valueRedacted = false;

    // Default mode: both editable text field and secure field are redacted
    const defaultSnap = buildMacOSSnapshot(parseMacOSCaptureResponse(base));
    const serializedDefault = JSON.stringify(defaultSnap.atoms);
    expect(serializedDefault).not.toContain('sensitive-draft-text');
    expect(serializedDefault).not.toContain('top-secret-password');
    expect(defaultSnap.macos.privacy.adapterRedactedNodeCount).toBe(2);

    // Opt-in redactInputValues: false: non-secure text allowed, secure field STILL redacted
    const optInSnap = buildMacOSSnapshot(parseMacOSCaptureResponse(base), {
      redactInputValues: false,
    });
    const serializedOptIn = JSON.stringify(optInSnap.atoms);
    expect(serializedOptIn).toContain('sensitive-draft-text');
    expect(serializedOptIn).not.toContain('top-secret-password');
    expect(optInSnap.macos.privacy.adapterRedactedNodeCount).toBe(1);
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
});
