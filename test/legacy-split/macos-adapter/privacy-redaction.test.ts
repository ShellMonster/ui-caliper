import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  adaptMacOSCaptureResponse,
  buildMacOSSnapshot,
  loadMacOSOfflineSnapshot,
  MacOSCaptureAdapterError,
  parseMacOSCaptureResponse,
  validateExplicitMacOSScreenshotPng,
} from '../../../src/adapters/macos/index.js';
import { createPixelImage, encodePng } from '../../../src/core/png-codec.js';

const FIXTURE_DIR = resolve(process.cwd(), 'test/fixtures/macos-capture');

async function readFixtureText(name: string): Promise<string> {
  return readFile(join(FIXTURE_DIR, name), 'utf8');
}

function makeSolidPng(width: number, height: number): Buffer {
  return encodePng(createPixelImage(width, height, [245, 246, 248, 255]));
}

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

      const metadataOnly = await loadMacOSOfflineSnapshot({ captureJsonPath: jsonPath });
      expect(metadataOnly.rawScreenshotPng).toBeUndefined();
      expect(metadataOnly.macos.screenshotValidated).toBe(false);
      expect(metadataOnly.macos.screenshot.filePath).toBe(pngPath);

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
      validateExplicitMacOSScreenshotPng(makeSolidPng(720, 460), parsed);
      expect.unreachable('should reject mismatched PNG dimensions');
    } catch (err) {
      expect((err as MacOSCaptureAdapterError).code).toBe('screenshot_dimension_mismatch');
    }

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
    if (scaleMismatchRes.ok) throw new Error('expected scale mismatch failure');
    expect(scaleMismatchRes.error.code).toBe('screenshot_dimension_mismatch');

    const omittedPx = structuredClone(base);
    delete omittedPx.screenshot.physicalSizePx;
    const omittedPxRes = adaptMacOSCaptureResponse(omittedPx, {
      screenshotPng: makeSolidPng(1368, 874),
    });
    expect(omittedPxRes.ok).toBe(false);
    if (omittedPxRes.ok) throw new Error('expected omitted physicalSizePx mismatch failure');
    expect(omittedPxRes.error.code).toBe('screenshot_dimension_mismatch');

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
    if (!fractionalRes.ok) throw new Error('expected fractional rounding capture to succeed');
    expect(fractionalRes.snapshot.scaleFactor).toBe(2);
    expect(fractionalRes.snapshot.screenSizePx).toEqual({ width: 1441, height: 921 });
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
    const allSecrets = [
      'DRAFT_TITLE',
      'DRAFT_LABEL',
      'sensitive-draft-text',
      'DRAFT_CHILD_TEXT',
      'DRAFT_CHILD_HEADING',
      'SECRET_TITLE',
      'SECRET_LABEL',
      'top-secret-password',
      'SECRET_CHILD_TEXT',
    ] as const;

    const parsedDefault = parseMacOSCaptureResponse(base);
    const serializedParsedDefault = JSON.stringify(parsedDefault);
    for (const secret of allSecrets) {
      expect(serializedParsedDefault).not.toContain(secret);
    }

    const adaptedDefault = adaptMacOSCaptureResponse(base);
    expect(adaptedDefault.ok).toBe(true);
    if (!adaptedDefault.ok) throw new Error('expected default redaction capture to succeed');
    const serializedAdaptedDefault = JSON.stringify(adaptedDefault);
    for (const secret of allSecrets) {
      expect(serializedAdaptedDefault).not.toContain(secret);
    }
    expect(adaptedDefault.snapshot.macos.privacy.adapterRedactedNodeCount).toBe(2);
    expect(base).toEqual(callerBefore);

    const adaptedOptIn = adaptMacOSCaptureResponse(base, { redactInputValues: false });
    expect(adaptedOptIn.ok).toBe(true);
    if (!adaptedOptIn.ok) throw new Error('expected opt-in non-secure capture to succeed');
    const serializedOptIn = JSON.stringify(adaptedOptIn);
    expect(serializedOptIn).toContain('DRAFT_TITLE');
    for (const secret of ['SECRET_TITLE', 'SECRET_LABEL', 'top-secret-password', 'SECRET_CHILD_TEXT']) {
      expect(serializedOptIn).not.toContain(secret);
    }
    expect(adaptedOptIn.snapshot.macos.privacy.adapterRedactedNodeCount).toBe(1);

    const directParsedOptIn = parseMacOSCaptureResponse(base, { redactInputValues: false });
    const directSnapshot = buildMacOSSnapshot(directParsedOptIn, { redactInputValues: true });
    const serializedDirect = JSON.stringify(directSnapshot);
    for (const secret of allSecrets) {
      expect(serializedDirect).not.toContain(secret);
    }
    expect(base).toEqual(callerBefore);
  });
});
