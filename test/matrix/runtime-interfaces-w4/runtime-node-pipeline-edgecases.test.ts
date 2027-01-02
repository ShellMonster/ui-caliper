import { existsSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';
import { afterEach, describe, expect, it } from 'vitest';
import type { CaptureSnapshot } from '../../../src/core/types/analysis.js';
import type { VisualAtom } from '../../../src/core/types/atom.js';
import type { BoxRect } from '../../../src/core/types/bounds.js';
import type { LayoutFinding } from '../../../src/core/types/l0/finding.js';
import {
  analyzeCaptureSnapshot,
  attachCropPathsToAnalysis,
  buildCropArtifact,
  sanitizeArtifactSlug,
} from '../../../src/runtime/node-pipeline.js';

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), prefix)));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

// Standalone zero-production-import PNG encoder for pure runtime attribution
function crc32(buf: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) {
      c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const body = Buffer.concat([typeBuf, data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([len, body, crc]);
}

function makeSolidPng(width: number, height: number, rgba: readonly [number, number, number, number]): Buffer {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const rowSize = 1 + width * 4;
  const raw = Buffer.alloc(rowSize * height);
  for (let y = 0; y < height; y++) {
    const rowStart = y * rowSize;
    raw[rowStart] = 0;
    for (let x = 0; x < width; x++) {
      const px = rowStart + 1 + x * 4;
      raw[px] = rgba[0];
      raw[px + 1] = rgba[1];
      raw[px + 2] = rgba[2];
      raw[px + 3] = rgba[3];
    }
  }
  return Buffer.concat([
    sig,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', deflateSync(raw)),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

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

function makeAtom(id: string, left: number, top: number, width = 120, height = 36): VisualAtom {
  return {
    id,
    kind: 'control',
    subKind: 'button',
    tag: 'button',
    selector: `#${id}`,
    label: id,
    rect: box(left, top, width, height),
    regionId: 'main',
    ancestorAtomIds: [],
  };
}

function makeCleanSnapshot(overrides: Partial<CaptureSnapshot> = {}): CaptureSnapshot {
  return {
    target: 'screen://settings/profile',
    title: 'Profile',
    platform: 'ios',
    unit: 'pt',
    scaleFactor: 1,
    viewport: { id: 'iphone', label: 'iPhone', width: 390, height: 844 },
    atoms: [
      makeAtom('btn-1', 20, 80, 140, 44),
      makeAtom('btn-2', 20, 140, 140, 44),
      makeAtom('btn-3', 20, 200, 140, 44),
    ],
    rawScreenshotPng: makeSolidPng(390, 844, [245, 245, 245, 255]),
    ...overrides,
  };
}

function makeDriftedSnapshot(overrides: Partial<CaptureSnapshot> = {}): CaptureSnapshot {
  return makeCleanSnapshot({
    atoms: [
      makeAtom('btn-1', 20, 80, 140, 44),
      makeAtom('btn-2', 20, 140, 140, 44),
      makeAtom('btn-3', 20, 200, 140, 44),
      makeAtom('btn-drift', 26, 260, 140, 44), // +6px X rail drift
    ],
    ...overrides,
  });
}

describe('runtime/node-pipeline.ts: slug normalization, multi-finding crop summaries, and immutable path attachment', () => {
  it('sanitizes slugs across protocols, symbols, trim edges, 48-char truncation, and empty fallback', () => {
    expect(sanitizeArtifactSlug('https://app.example.com/orders?id=1')).toBe('app_example_com_orders_id_1');
    expect(sanitizeArtifactSlug('http://127.0.0.1:4173/home/')).toBe('127_0_0_1_4173_home');
    expect(sanitizeArtifactSlug('___already_trimmed___')).toBe('already_trimmed');
    expect(sanitizeArtifactSlug('!!!@@@###')).toBe('capture');
    expect(sanitizeArtifactSlug('')).toBe('capture');
    const longSlug = sanitizeArtifactSlug(`https://${'a'.repeat(80)}`);
    expect(longSlug).toHaveLength(48);
    expect(longSlug).toBe('a'.repeat(48));
  });

  it('merges multi-finding crops with deduplicated rules and locale-exact delimiters (zh "；" vs en "; ")', () => {
    const f1: LayoutFinding = {
      id: 'F-1',
      rule: 'x-rail-left-drift',
      axis: 'x',
      severity: 'error',
      deltaPx: 6,
      crossRegion: false,
      message: 'First drift',
      subject: {
        id: 'a1',
        kind: 'control',
        tag: 'button',
        selector: '#a1',
        label: 'A1',
        rect: box(20, 80, 100, 32),
        regionId: 'main',
        ancestorAtomIds: [],
      },
      anchor: {
        id: 'a2',
        kind: 'control',
        tag: 'button',
        selector: '#a2',
        label: 'A2',
        rect: box(14, 120, 100, 32),
        regionId: 'main',
        ancestorAtomIds: [],
      },
    };
    const f2: LayoutFinding = {
      ...f1,
      id: 'F-2',
      message: 'Second drift',
    };
    const f3: LayoutFinding = {
      ...f1,
      id: 'F-3',
      rule: 'sibling-gap-inconsistent',
      axis: 'y',
      message: 'Gap mismatch',
    };
    const planned = {
      id: 'CROP-1',
      findings: [f1, f2, f3],
      severity: 'error' as const,
      clip: { x: 0, y: 60, width: 200, height: 120 },
    };

    const zhCrop = buildCropArtifact(planned, '/tmp/c1.png', 'zh');
    expect(zhCrop.findingIds).toEqual(['F-1', 'F-2', 'F-3']);
    expect(zhCrop.rules).toEqual(['x-rail-left-drift', 'sibling-gap-inconsistent']);
    expect(zhCrop.summary).toBe('First drift；Second drift；Gap mismatch');

    const enCrop = buildCropArtifact(planned, '/tmp/c1.png', 'en');
    expect(enCrop.summary).toBe('First drift; Second drift; Gap mismatch');
    expect(enCrop.rules).toEqual(['x-rail-left-drift', 'sibling-gap-inconsistent']);
  });

  it('returns original analysis reference on empty map and attaches cropScreenshotPath immutably otherwise', async () => {
    const res = await analyzeCaptureSnapshot(makeDriftedSnapshot(), { checkPillOptical: false });
    expect(res.analysis.findings.length).toBeGreaterThan(0);

    const sameRef = attachCropPathsToAnalysis(res.analysis, new Map());
    expect(sameRef).toBe(res.analysis);

    const firstId = res.analysis.findings[0].id;
    const attached = attachCropPathsToAnalysis(res.analysis, new Map([[firstId, '/tmp/crop-1.png']]));
    expect(attached).not.toBe(res.analysis);
    expect(attached.findings[0].cropScreenshotPath).toBe('/tmp/crop-1.png');
    expect(res.analysis.findings[0].cropScreenshotPath).toBeUndefined();
  });
});

describe('runtime/node-pipeline.ts: analyzeCaptureSnapshot screenshots, crops, truncation flags, and app-key precedence', () => {
  it('enforces captureScreenshots modes (on-finding / always / never), empty crop plan, and partial crop write failure recovery', async () => {
    const outCleanOnFinding = makeTempDir('caliper-np-clean-of-');
    const cleanOnFinding = await analyzeCaptureSnapshot(makeCleanSnapshot(), {
      outDir: outCleanOnFinding,
      captureScreenshots: 'on-finding',
      checkPillOptical: false,
    });
    expect(cleanOnFinding.analysis.findings).toHaveLength(0);
    expect(cleanOnFinding.screenshotPath).toBeUndefined();
    expect(cleanOnFinding.crops).toBeUndefined();
    expect(cleanOnFinding.reportWriteErrors).toBeUndefined();

    // captureScreenshots: 'always' writes full screenshot even with 0 findings, and omits crops
    const outCleanAlways = makeTempDir('caliper-np-clean-always-');
    const cleanAlways = await analyzeCaptureSnapshot(makeCleanSnapshot(), {
      outDir: outCleanAlways,
      captureScreenshots: 'always',
      checkPillOptical: false,
    });
    expect(cleanAlways.screenshotPath).toBeDefined();
    expect(existsSync(cleanAlways.screenshotPath!)).toBe(true);
    expect(cleanAlways.crops).toBeUndefined();

    // captureScreenshots: 'never' writes neither screenshot nor crops even when findings exist
    const outNever = makeTempDir('caliper-np-never-');
    const driftedNever = await analyzeCaptureSnapshot(makeDriftedSnapshot(), {
      outDir: outNever,
      captureScreenshots: 'never',
      captureCrops: true,
      checkPillOptical: false,
    });
    expect(driftedNever.analysis.findings.length).toBeGreaterThan(0);
    expect(driftedNever.screenshotPath).toBeUndefined();
    expect(driftedNever.crops).toBeUndefined();

    // Drifted snapshot with on-finding writes full redline PNG + crops and attaches cropScreenshotPath
    const outDrifted = makeTempDir('caliper-np-drifted-');
    const driftedOk = await analyzeCaptureSnapshot(makeDriftedSnapshot(), {
      outDir: outDrifted,
      captureScreenshots: 'on-finding',
      captureCrops: true,
      checkPillOptical: false,
      lang: 'en',
    });
    expect(driftedOk.screenshotPath).toBeDefined();
    expect(existsSync(driftedOk.screenshotPath!)).toBe(true);
    expect(driftedOk.crops).toBeDefined();
    expect(driftedOk.crops!.length).toBeGreaterThan(0);
    expect(existsSync(driftedOk.crops![0].screenshotPath)).toBe(true);
    expect(driftedOk.analysis.findings[0].cropScreenshotPath).toBe(driftedOk.crops![0].screenshotPath);

    // planFindingCrops returning empty list (all findings off-viewport so visibleBounds === null) -> crops === undefined
    const outZeroCrops = makeTempDir('caliper-np-zero-crops-');
    const offscreenDrifted = makeCleanSnapshot({
      atoms: [
        makeAtom('off-1', 500, 80, 140, 44),
        makeAtom('off-2', 500, 140, 140, 44),
        makeAtom('off-3', 500, 200, 140, 44),
        makeAtom('off-drift', 506, 260, 140, 44),
      ],
    });
    const zeroCrops = await analyzeCaptureSnapshot(offscreenDrifted, {
      outDir: outZeroCrops,
      captureScreenshots: 'on-finding',
      captureCrops: true,
      checkPillOptical: false,
    });
    expect(zeroCrops.analysis.findings.length).toBeGreaterThan(0);
    expect(zeroCrops.screenshotPath).toBeDefined();
    expect(zeroCrops.crops).toBeUndefined();

    // Rejecting crop writes via checkOutputPath skips failed crop without crashing and records reportWriteErrors
    const outCropFail = makeTempDir('caliper-np-crop-fail-');
    const cropFail = await analyzeCaptureSnapshot(makeDriftedSnapshot(), {
      outDir: outCropFail,
      captureScreenshots: 'on-finding',
      captureCrops: true,
      checkPillOptical: false,
      checkOutputPath: (target) => {
        if (target.includes('/crops/')) {
          throw new Error('blocked crop target');
        }
      },
    });
    expect(cropFail.screenshotPath).toBeDefined();
    expect(cropFail.crops).toBeUndefined();
    expect(cropFail.reportWriteErrors).toBeDefined();
    expect(cropFail.reportWriteErrors!.some((e) => e.includes('blocked crop target'))).toBe(true);
    expect(cropFail.analysis.findings[0].cropScreenshotPath).toBeUndefined();
  });

  it('omits consistencyObservations when typographySamples are missing/empty and propagates truncation and opticalOcclusionOverflow faithfully', async () => {
    // Missing typographySamples -> consistencyObservations & probeVerdicts are omitted (kills M-009)
    const noTypo = await analyzeCaptureSnapshot(makeCleanSnapshot(), { checkPillOptical: false });
    expect(noTypo.consistencyObservations).toBeUndefined();
    expect('consistencyObservations' in noTypo).toBe(false);
    expect(noTypo.probeVerdicts).toBeUndefined();
    expect('probeVerdicts' in noTypo).toBe(false);

    // Empty typographySamples -> consistencyObservations is undefined
    const emptyTypo = await analyzeCaptureSnapshot(
      makeCleanSnapshot({ typographySamples: [] }),
      { checkPillOptical: false },
    );
    expect(emptyTypo.consistencyObservations).toBeUndefined();
    expect('consistencyObservations' in emptyTypo).toBe(false);

    // Decorative-only typographySamples produces 0 observations -> omitted cleanly (kills M-010)
    const decoOnly = await analyzeCaptureSnapshot(
      makeCleanSnapshot({
        typographySamples: [
          {
            sampleId: 'deco-1',
            source: 'native-bridge',
            unit: 'pt',
            selector: '#badge',
            role: 'excluded-decorative',
            label: 'NEW',
            script: 'latin',
            fontSize: 10,
            fontWeight: 600,
            rect: box(20, 40, 40, 16),
            regionId: 'main',
          },
        ],
      }),
      { checkPillOptical: false },
    );
    expect(decoOnly.consistencyObservations).toBeUndefined();
    expect('consistencyObservations' in decoOnly).toBe(false);

    // Non-empty typographySamples with typographyTruncated=true -> propagates to both coverage & observation (kills M-002)
    const withTypo = await analyzeCaptureSnapshot(
      makeCleanSnapshot({
        appId: 'com.acme.ios.demo',
        typographyTruncated: true,
        typographySamples: [
          {
            sampleId: 't1',
            source: 'native-bridge',
            unit: 'pt',
            selector: '#h1',
            role: 'page-title',
            label: 'Settings',
            script: 'latin',
            fontSize: 24,
            fontWeight: 700,
            rect: box(20, 40, 200, 32),
            regionId: 'main',
          },
        ],
      }),
      { checkPillOptical: false },
    );
    expect(withTypo.analysis.coverage?.typography?.truncated).toBe(true);
    expect(withTypo.consistencyObservations).toBeDefined();
    expect(withTypo.consistencyObservations!.length).toBeGreaterThan(0);
    expect(withTypo.consistencyObservations![0].appKey).toBe('com.acme.ios.demo');
    expect(withTypo.consistencyObservations![0].complete).toBe(false);

    // Distinct unidentified snapshots get distinct appKeys (no cross-dump collision)
    const unidA = await analyzeCaptureSnapshot(
      makeCleanSnapshot({
        typographySamples: [
          {
            sampleId: 't1',
            source: 'native-bridge',
            unit: 'pt',
            selector: '#h1',
            role: 'page-title',
            label: 'A',
            script: 'latin',
            fontSize: 20,
            fontWeight: 600,
            rect: box(20, 40, 120, 28),
            regionId: 'main',
          },
        ],
      }),
      { checkPillOptical: false },
    );
    const unidB = await analyzeCaptureSnapshot(
      makeCleanSnapshot({
        typographySamples: [
          {
            sampleId: 't1',
            source: 'native-bridge',
            unit: 'pt',
            selector: '#h1',
            role: 'page-title',
            label: 'A',
            script: 'latin',
            fontSize: 20,
            fontWeight: 600,
            rect: box(20, 40, 120, 28),
            regionId: 'main',
          },
        ],
      }),
      { checkPillOptical: false },
    );
    expect(unidA.consistencyObservations![0].appKey).not.toBe(
      unidB.consistencyObservations![0].appKey,
    );

    // opticalOcclusionOverflow passed via options conservatively disables optical checks
    const overflowRes = await analyzeCaptureSnapshot(makeCleanSnapshot(), {
      checkPillOptical: true,
      opticalOcclusionOverflow: { count: 300, limit: 256 },
    });
    expect(overflowRes.analysis.coverage?.optical.executed).toBe(false);
    expect(overflowRes.analysis.coverage?.optical.disabledReason).toBe('occlusion-limit-exceeded');

    // unlabeledIconTargetsTruncated propagates into L1 guideline coverage.truncated
    const iconTarget: VisualAtom = {
      ...makeAtom('icon-1', 20, 40, 32, 32),
      controlTag: 'icon-button',
      isGraphicControl: true,
      accessibleNameState: 'empty',
    };
    const iconTruncRes = await analyzeCaptureSnapshot(
      makeCleanSnapshot({
        unlabeledIconTargets: [iconTarget],
        unlabeledIconTargetsTruncated: 3,
      }),
      {
        checkPillOptical: false,
        analyzerOptions: { guidelines: 'auto' },
      },
    );
    expect(iconTruncRes.analysis.guidelines?.coverage.truncated).toBe(3);

    // resolveNativeAppKey precedence across packageName, bundleId, appName, deviceInfo.id, and deviceInfo.name
    const typoSample = [
      {
        sampleId: 'k1',
        source: 'native-bridge' as const,
        unit: 'dp' as const,
        selector: '#h1',
        role: 'page-title' as const,
        label: 'Home',
        script: 'latin' as const,
        fontSize: 22,
        fontWeight: 700,
        rect: box(20, 40, 140, 28),
        regionId: 'main',
      },
    ];
    const pkgKey = await analyzeCaptureSnapshot(
      makeCleanSnapshot({
        platform: 'android',
        unit: 'dp',
        deviceInfo: { packageName: 'com.acme.android', bundleId: 'com.ignored', appName: 'Ignored', id: 'dev1', name: 'Pixel' },
        typographySamples: typoSample,
      }),
      { checkPillOptical: false },
    );
    expect(pkgKey.consistencyObservations![0].appKey).toBe('com.acme.android');

    const bundleKey = await analyzeCaptureSnapshot(
      makeCleanSnapshot({
        deviceInfo: { bundleId: 'com.acme.ios', appName: 'Ignored', id: 'sim1', name: 'iPhone' },
        typographySamples: typoSample,
      }),
      { checkPillOptical: false },
    );
    expect(bundleKey.consistencyObservations![0].appKey).toBe('com.acme.ios');

    const appNameKey = await analyzeCaptureSnapshot(
      makeCleanSnapshot({
        deviceInfo: { appName: 'AcmeApp', id: 'sim1', name: 'iPhone' },
        typographySamples: typoSample,
      }),
      { checkPillOptical: false },
    );
    expect(appNameKey.consistencyObservations![0].appKey).toBe('AcmeApp');

    const devIdKey = await analyzeCaptureSnapshot(
      makeCleanSnapshot({
        deviceInfo: { id: 'UDID-1234', name: 'iPhone 15' },
        typographySamples: typoSample,
      }),
      { checkPillOptical: false },
    );
    expect(devIdKey.consistencyObservations![0].appKey).toBe('UDID-1234');

    const devNameKey = await analyzeCaptureSnapshot(
      makeCleanSnapshot({
        deviceInfo: { name: 'iPhone 15 Pro' },
        typographySamples: typoSample,
      }),
      { checkPillOptical: false },
    );
    expect(devNameKey.consistencyObservations![0].appKey).toBe('iPhone 15 Pro');
  });
});
