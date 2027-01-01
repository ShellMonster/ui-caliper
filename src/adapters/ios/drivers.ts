import { execFile } from 'node:child_process';
import { createReadStream } from 'node:fs';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { promisify } from 'node:util';
import { decodePng, framePixels, MAX_PNG_INPUT_BYTES } from '../../core/png-codec.js';
import type { CaptureSnapshot } from '../../core/types/analysis.js';
import {
  applyNativeElementBoundsAcrossLayers,
  normalizeNativeCaptureMeasurements,
  resolveNativeSafeArea,
} from '../native-bounds-evidence.js';
import { computeSharedFrameOpticalOcclusionPlan } from '../native-layer-occlusions.js';
import { parseIosAccessibilityTree } from './extract.js';
import { parseIosLayersWithRelations } from './layers.js';
import {
  MAX_IOS_TREE_BYTES,
  screenshotScale,
  validateOptionalPositive,
  type IosCaptureOptions,
} from './types.js';
import { applyIosNativeMeasurements } from './window.js';

const execFileAsync = promisify(execFile);

async function readBoundedStream(
  chunks: AsyncIterable<Uint8Array>,
  limit: number,
  label: string,
): Promise<Buffer> {
  const parts: Buffer[] = [];
  let size = 0;
  const blockSize = 256 * 1024;
  for await (const chunk of chunks) {
    if (chunk.length > limit - size) throw new RangeError(`${label} exceeds limit ${limit} bytes`);
    let offset = 0;
    while (offset < chunk.length) {
      const used = size % blockSize;
      if (used === 0) parts.push(Buffer.allocUnsafe(Math.min(blockSize, limit - size)));
      const count = Math.min(blockSize - used, chunk.length - offset);
      parts[parts.length - 1].set(chunk.subarray(offset, offset + count), used);
      size += count;
      offset += count;
    }
  }
  return Buffer.concat(parts, size);
}

async function readWdaResponse(url: string, timeoutMs: number, limit: number, label: string) {
  const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok || !res.body || Number(res.headers.get('content-length')) > limit) {
    await res.body?.cancel().catch(() => {});
    if (!res.ok) throw new Error(`${label} HTTP ${res.status}`);
    if (!res.body) throw new Error(`${label} empty response`);
    throw new RangeError(`${label} exceeds limit ${limit} bytes`);
  }
  const reader = res.body.getReader();
  async function* chunks() {
    while (true) {
      const { done, value } = await reader.read();
      if (done) return;
      yield value;
    }
  }
  try {
    return await readBoundedStream(chunks(), limit, label);
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

async function fetchWdaTree(wdaUrl: string, timeoutMs: number): Promise<string> {
  const base = wdaUrl.replace(/\/+$/, '');
  const tree = await readWdaResponse(
    `${base}/source?format=json`,
    timeoutMs,
    MAX_IOS_TREE_BYTES,
    'WDA /source',
  );
  return tree.toString('utf8');
}

async function fetchWdaScreenshot(wdaUrl: string, timeoutMs: number): Promise<Buffer> {
  const base = wdaUrl.replace(/\/+$/, '');
  const maxBase64 = 4 * Math.ceil(MAX_PNG_INPUT_BYTES / 3);
  const body = await readWdaResponse(
    `${base}/screenshot`,
    timeoutMs,
    maxBase64 + 65536,
    'WDA /screenshot',
  );
  const payload = JSON.parse(body.toString('utf8')) as { value?: string };
  if (typeof payload?.value !== 'string' || !payload.value) {
    throw new Error('WDA /screenshot empty base64 payload');
  }
  if (
    payload.value.length > maxBase64 ||
    Buffer.byteLength(payload.value, 'base64') > MAX_PNG_INPUT_BYTES
  ) {
    throw new RangeError(`WDA /screenshot exceeds limit ${MAX_PNG_INPUT_BYTES} bytes`);
  }
  return Buffer.from(payload.value, 'base64');
}

async function captureSimctlScreenshot(udid: string, timeoutMs: number): Promise<Buffer> {
  const { stdout } = await execFileAsync(
    'xcrun',
    ['simctl', 'io', udid, 'screenshot', '--type=png', '-'],
    { timeout: timeoutMs, maxBuffer: 40 * 1024 * 1024, encoding: 'buffer' },
  );
  return stdout;
}

async function isSimulatorUdid(udid: string, timeoutMs: number): Promise<boolean> {
  if (udid === 'booted') return true;
  try {
    const { stdout } = await execFileAsync('xcrun', ['simctl', 'list', 'devices', '-j'], {
      timeout: Math.min(timeoutMs, 5_000),
      maxBuffer: 10 * 1024 * 1024,
      encoding: 'utf8',
    });
    return stdout.includes(`"${udid}"`);
  } catch {
    return false;
  }
}

async function captureIdbScreenshot(udid: string, timeoutMs: number): Promise<Buffer> {
  const tmpDir = await mkdtemp(resolve(tmpdir(), 'lrp-idb-shot-'));
  const outFile = resolve(tmpDir, 'screen.png');
  try {
    const args =
      udid && udid !== 'booted'
        ? ['screenshot', '--udid', udid, outFile]
        : ['screenshot', outFile];
    await execFileAsync('idb', args, { timeout: timeoutMs });
    const { size } = await stat(outFile);
    if (size > MAX_PNG_INPUT_BYTES) {
      throw new RangeError(`idb screenshot exceeds limit ${MAX_PNG_INPUT_BYTES} bytes`);
    }
    return await readBoundedStream(
      createReadStream(outFile),
      MAX_PNG_INPUT_BYTES,
      'idb screenshot',
    );
  } finally {
    await rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  }
}

async function fetchIdbTree(udid: string, timeoutMs: number): Promise<string> {
  const args =
    udid && udid !== 'booted'
      ? ['ui', 'describe-all', '--udid', udid]
      : ['ui', 'describe-all'];
  const { stdout } = await execFileAsync('idb', args, {
    timeout: timeoutMs,
    maxBuffer: MAX_IOS_TREE_BYTES,
    encoding: 'buffer',
  });
  return stdout.toString('utf8');
}

/**
 * Live iOS Simulator / Physical Device capture adapter via WebDriverAgent (WDA) or `idb`.
 */
export async function captureIosDevice(
  options: IosCaptureOptions = {},
): Promise<CaptureSnapshot> {
  const snaps = await captureIosDeviceSnapshots({ ...options, splitDetectedLayers: false });
  return snaps[0];
}

/**
 * Live iOS capture returning isolated layer snapshots when Popover / Menu / Sheet / Alert overlays are detected.
 */
export async function captureIosDeviceSnapshots(
  options: IosCaptureOptions & { readonly splitDetectedLayers?: boolean } = {},
): Promise<CaptureSnapshot[]> {
  const udid = options.udid ?? 'booted';
  const driver = options.driver ?? 'auto';
  const wdaUrl = options.wdaUrl ?? 'http://127.0.0.1:8100';
  const timeoutMs =
    validateOptionalPositive('IosCaptureOptions.timeoutMs', options.timeoutMs, 1000, 120_000) ??
    15_000;

  const hooks = options._hooks;
  const getWdaTree = hooks?.fetchWdaTree ?? fetchWdaTree;
  const getWdaShot = hooks?.fetchWdaScreenshot ?? fetchWdaScreenshot;
  const getIdbTree = hooks?.fetchIdbTree ?? fetchIdbTree;
  const getIdbShot = hooks?.captureIdbScreenshot ?? captureIdbScreenshot;
  const getSimctlShot = hooks?.captureSimctlScreenshot ?? captureSimctlScreenshot;
  const checkIsSim = hooks?.isSimulatorUdid ?? isSimulatorUdid;

  let rawTree = '';
  let usedDriver: 'wda' | 'idb' | '' = '';
  const errors: string[] = [];

  if (driver === 'auto' || driver === 'wda') {
    try {
      rawTree = await getWdaTree(wdaUrl, Math.min(timeoutMs, 6_000));
      usedDriver = 'wda';
    } catch (err) {
      errors.push(`WDA(${wdaUrl}): ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  if (!rawTree && (driver === 'auto' || driver === 'idb')) {
    try {
      rawTree = await getIdbTree(udid, timeoutMs);
      usedDriver = 'idb';
    } catch (err) {
      errors.push(`idb: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  if (!rawTree || !usedDriver) {
    throw new Error(
      `Unable to extract iOS accessibility tree (${errors.join(' | ')}). ` +
        `Start WebDriverAgent on ${wdaUrl}, install Meta idb (\`brew install idb-companion && pip install fb-idb\`), ` +
        `or pass exported files via \`--tree <file> --screenshot <png>\`.`,
    );
  }

  const nativeMeasurements =
    options.nativeMeasurements ?? options.parseOptions?.nativeMeasurements;
  const validatedParseScale = validateOptionalPositive(
    'IosParseOptions.scaleFactor',
    options.parseOptions?.scaleFactor,
    0.5,
    10,
  );

  const captureFrame = async (viewportWidth: number) => {
    const shotErrors: string[] = [];
    const attempt = async (source: string, getPng: () => Promise<Buffer>) => {
      try {
        const rawScreenshotPng = await getPng();
        const img = decodePng(rawScreenshotPng);
        const scaleFactor = screenshotScale(img, viewportWidth, validatedParseScale);
        framePixels(options)?.set(rawScreenshotPng, img);
        return { rawScreenshotPng, scaleFactor };
      } catch (err) {
        shotErrors.push(`${source} screenshot: ${err instanceof Error ? err.message : String(err)}`);
        return undefined;
      }
    };
    let shot = await attempt(usedDriver, () =>
      usedDriver === 'wda' ? getWdaShot(wdaUrl, timeoutMs) : getIdbShot(udid, timeoutMs),
    );
    if (!shot && (await checkIsSim(udid, timeoutMs).catch(() => false))) {
      shot = await attempt('simctl', () => getSimctlShot(udid, timeoutMs));
      if (shot) shotErrors.push('using simctl screenshot fallback');
    }
    return {
      rawScreenshotPng: shot?.rawScreenshotPng,
      scaleFactor: shot?.scaleFactor ?? validatedParseScale ?? 3,
      deviceInfo: {
        id: udid,
        driver: usedDriver,
        screenshotError: shotErrors.length ? shotErrors.join(' | ') : undefined,
      },
    };
  };

  if (options.splitDetectedLayers === false) {
    const parsed = parseIosAccessibilityTree(rawTree, {
      ...options.parseOptions,
      ...(options.layoutMargins !== undefined && { layoutMargins: options.layoutMargins }),
      nativeMeasurements: undefined,
    });
    const { rawScreenshotPng, scaleFactor, deviceInfo } = await captureFrame(parsed.viewport.width);
    const applied = applyIosNativeMeasurements(
      parsed.atoms,
      parsed.safeArea,
      nativeMeasurements,
      scaleFactor,
    );
    return [
      {
        platform: 'ios',
        unit: 'pt',
        scaleFactor,
        target: `ios://${udid}`,
        title: `iOS ${udid} (${parsed.viewport.width}×${parsed.viewport.height}pt)`,
        viewport: {
          id: `ios-${Math.round(parsed.viewport.width)}x${Math.round(parsed.viewport.height)}`,
          label: `iOS (${Math.round(parsed.viewport.width)}×${Math.round(parsed.viewport.height)}pt)`,
          width: Math.round(parsed.viewport.width),
          height: Math.round(parsed.viewport.height),
        },
        atoms: applied.atoms,
        ...(parsed.typographySamples ? { typographySamples: parsed.typographySamples } : {}),
        ...(parsed.typographyTruncated ? { typographyTruncated: true } : {}),
        ...(parsed.pageMeta ? { pageMeta: parsed.pageMeta } : {}),
        ...(applied.safeArea ? { safeArea: applied.safeArea } : {}),
        rawScreenshotPng,
        ...(parsed.layoutMargins && { layoutMargins: parsed.layoutMargins }),
        stats: parsed.stats,
        ...(parsed.bundleId ? { appId: parsed.bundleId } : {}),
        deviceInfo: parsed.bundleId ? { ...deviceInfo, bundleId: parsed.bundleId } : deviceInfo,
      },
    ];
  }

  const { layers, occlusionNodes } = parseIosLayersWithRelations(rawTree, {
    ...options.parseOptions,
    ...(options.layoutMargins !== undefined && { layoutMargins: options.layoutMargins }),
    nativeMeasurements: undefined,
  });
  const baseViewport = layers[0]?.viewport ?? { width: 393, height: 852 };
  const { rawScreenshotPng, scaleFactor, deviceInfo } = await captureFrame(baseViewport.width);
  const normalizedMeasurements = normalizeNativeCaptureMeasurements(
    nativeMeasurements,
    scaleFactor,
  );
  const matchedLayerAtoms = applyNativeElementBoundsAcrossLayers(
    layers.map((layer) => layer.atoms),
    normalizedMeasurements?.elementBounds,
  );
  const hasMultipleLayers = layers.length > 1;
  const occlusionPlan = computeSharedFrameOpticalOcclusionPlan(
    occlusionNodes.map((node, idx) => ({
      ...node,
      atoms: matchedLayerAtoms[idx] ?? node.atoms,
    })),
    baseViewport,
    rawScreenshotPng !== undefined,
  );

  return layers.map((parsed, idx) => {
    const opticalOcclusions = occlusionPlan.occlusionsByLayer[idx];
    const opticalOcclusionOverflow = occlusionPlan.overflowByLayer[idx];
    const safeArea = resolveNativeSafeArea(
      normalizedMeasurements?.windowSafeAreaInsets,
      parsed.safeArea,
    );
    return {
      platform: 'ios',
      unit: 'pt',
      scaleFactor,
      target: `ios://${udid}`,
      title: `iOS ${udid} (${parsed.viewport.width}×${parsed.viewport.height}pt)`,
      viewport: {
        id: `ios-${Math.round(parsed.viewport.width)}x${Math.round(parsed.viewport.height)}`,
        label: `iOS (${Math.round(parsed.viewport.width)}×${Math.round(parsed.viewport.height)}pt)`,
        width: Math.round(parsed.viewport.width),
        height: Math.round(parsed.viewport.height),
      },
      atoms: matchedLayerAtoms[idx],
      ...(parsed.typographySamples ? { typographySamples: parsed.typographySamples } : {}),
      ...(parsed.typographyTruncated ? { typographyTruncated: true } : {}),
      ...(parsed.pageMeta ? { pageMeta: parsed.pageMeta } : {}),
      layer: hasMultipleLayers ? parsed.layer : undefined,
      ...(safeArea ? { safeArea } : {}),
      ...(opticalOcclusions ? { opticalOcclusions } : {}),
      ...(opticalOcclusionOverflow ? { opticalOcclusionOverflow } : {}),
      rawScreenshotPng,
      ...(parsed.layoutMargins && { layoutMargins: parsed.layoutMargins }),
      stats: parsed.stats,
      ...(parsed.bundleId ? { appId: parsed.bundleId } : {}),
      deviceInfo: parsed.bundleId ? { ...deviceInfo, bundleId: parsed.bundleId } : deviceInfo,
    };
  });
}
