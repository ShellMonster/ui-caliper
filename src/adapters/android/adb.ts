import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { decodePng, framePixels } from '../../core/png-codec.js';
import type { CaptureSnapshot } from '../../core/types/analysis.js';
import { computeSharedFrameOpticalOcclusionPlan } from '../native-layer-occlusions.js';
import { parseAndroidUiAutomatorXml } from './extract.js';
import { parseAndroidLayersWithRelations } from './layers.js';
import {
  validateOptionalPositive,
  type AndroidCaptureOptions,
  type AndroidParseOptions,
} from './types.js';

const execFileAsync = promisify(execFile);

function adbArgs(serial: string | undefined, args: string[]): string[] {
  return serial ? ['-s', serial, ...args] : args;
}

async function execAdbText(
  serial: string | undefined,
  args: string[],
  timeoutMs: number,
): Promise<string> {
  const { stdout } = await execFileAsync('adb', adbArgs(serial, args), {
    timeout: timeoutMs,
    maxBuffer: 20 * 1024 * 1024,
    encoding: 'utf8',
  });
  return stdout;
}

async function execAdbBinary(
  serial: string | undefined,
  args: string[],
  timeoutMs: number,
): Promise<Buffer> {
  const { stdout } = await execFileAsync('adb', adbArgs(serial, args), {
    timeout: timeoutMs,
    maxBuffer: 40 * 1024 * 1024,
    encoding: 'buffer',
  });
  return stdout;
}

/**
 * Live Android device/emulator capture adapter via ADB (`uiautomator dump` + `screencap`).
 */
export async function captureAndroidDevice(
  options: AndroidCaptureOptions = {},
): Promise<CaptureSnapshot> {
  const snaps = await captureAndroidDeviceSnapshots({ ...options, splitDetectedLayers: false });
  return snaps[0];
}

/**
 * Live Android capture returning isolated layer snapshots when overlays/windows are detected.
 */
export async function captureAndroidDeviceSnapshots(
  options: AndroidCaptureOptions & { readonly splitDetectedLayers?: boolean } = {},
): Promise<CaptureSnapshot[]> {
  const timeoutMs =
    validateOptionalPositive('AndroidCaptureOptions.timeoutMs', options.timeoutMs, 1000, 120_000) ??
    15_000;
  let density = validateOptionalPositive('AndroidCaptureOptions.density', options.density, 0.25, 20);
  const serial = options.serial;

  if (!density) {
    const densityOut = await execAdbText(serial, ['shell', 'wm', 'density'], timeoutMs);
    const overrideMatch = /Override density:\s*(\d+)/i.exec(densityOut);
    const physMatch = /Physical density:\s*(\d+)/i.exec(densityOut);
    const dpi = Number(overrideMatch?.[1] ?? physMatch?.[1] ?? 480);
    density = dpi / 160;
  }

  let screenWidthPx: number | undefined;
  let screenHeightPx: number | undefined;
  try {
    const sizeOut = await execAdbText(serial, ['shell', 'wm', 'size'], timeoutMs);
    const overrideMatch = /Override size:\s*(\d+)x(\d+)/i.exec(sizeOut);
    const physMatch = /Physical size:\s*(\d+)x(\d+)/i.exec(sizeOut);
    const match = overrideMatch ?? physMatch;
    if (match) {
      screenWidthPx = Number(match[1]);
      screenHeightPx = Number(match[2]);
    }
  } catch {
    // Fallback to screenshot/root bounds
  }

  let rawScreenshotPng: Buffer | undefined;
  let screenshotError: string | undefined;
  try {
    rawScreenshotPng = await execAdbBinary(serial, ['exec-out', 'screencap', '-p'], timeoutMs);
    const decoded = decodePng(rawScreenshotPng);
    framePixels(options)?.set(rawScreenshotPng, decoded);
    if (decoded.width > 0 && decoded.height > 0) {
      screenWidthPx = decoded.width;
      screenHeightPx = decoded.height;
    }
  } catch (err) {
    rawScreenshotPng = undefined;
    screenshotError = err instanceof Error ? err.message : String(err);
  }

  let xml = '';
  try {
    const ttyOut = await execAdbText(
      serial,
      ['shell', 'uiautomator', 'dump', '/dev/tty'],
      timeoutMs,
    );
    const idx = ttyOut.indexOf('<?xml');
    const hIdx = ttyOut.indexOf('<hierarchy');
    const startIdx = idx >= 0 ? idx : hIdx;
    if (startIdx >= 0) {
      xml = ttyOut.slice(startIdx).replace(/UI hierchary dumped to:.*$/i, '').trim();
    }
  } catch {
    // Fall back to temp file on device
  }

  if (!xml.includes('<hierarchy')) {
    const remotePath = '/data/local/tmp/layout_rail_probe_dump.xml';
    await execAdbText(serial, ['shell', 'uiautomator', 'dump', remotePath], timeoutMs);
    try {
      xml = await execAdbText(serial, ['shell', 'cat', remotePath], timeoutMs);
    } finally {
      await execAdbText(serial, ['shell', 'rm', '-f', remotePath], 5_000).catch(() => {});
    }
  }

  let model = serial ?? 'android-device';
  let osVersion: string | undefined;
  try {
    model =
      (await execAdbText(serial, ['shell', 'getprop', 'ro.product.model'], 5_000)).trim() || model;
    osVersion =
      (await execAdbText(serial, ['shell', 'getprop', 'ro.build.version.release'], 5_000)).trim() ||
      undefined;
  } catch {
    // Optional metadata
  }

  const parseOpts: AndroidParseOptions = {
    ...options.parseOptions,
    density,
    screenWidthPx,
    screenHeightPx,
    nativeMeasurements: options.nativeMeasurements ?? options.parseOptions?.nativeMeasurements,
  };

  if (options.splitDetectedLayers === false) {
    const parsed = parseAndroidUiAutomatorXml(xml, parseOpts);
    return [
      {
        platform: 'android',
        unit: 'dp',
        scaleFactor: parsed.density,
        screenSizePx: parsed.screenSizePx,
        target: `android://${serial ?? 'default'}`,
        title: `${model}${osVersion ? ` (Android ${osVersion})` : ''}`,
        viewport: {
          id: `android-${Math.round(parsed.viewport.width)}x${Math.round(parsed.viewport.height)}`,
          label: `${model} (${Math.round(parsed.viewport.width)}×${Math.round(parsed.viewport.height)}dp)`,
          width: Math.round(parsed.viewport.width),
          height: Math.round(parsed.viewport.height),
        },
        atoms: parsed.atoms,
        ...(parsed.unlabeledIconTargets ? { unlabeledIconTargets: parsed.unlabeledIconTargets } : {}),
        ...(parsed.unlabeledIconTargetsTruncated ? { unlabeledIconTargetsTruncated: parsed.unlabeledIconTargetsTruncated } : {}),
        ...(parsed.typographySamples ? { typographySamples: parsed.typographySamples } : {}),
        ...(parsed.typographyTruncated ? { typographyTruncated: true } : {}),
        ...(parsed.pageMeta ? { pageMeta: parsed.pageMeta } : {}),
        ...(parsed.safeArea ? { safeArea: parsed.safeArea } : {}),
        rawScreenshotPng,
        stats: parsed.stats,
        ...(parsed.packageName ? { appId: parsed.packageName } : {}),
        deviceInfo: {
          id: serial,
          name: model,
          ...(parsed.packageName ? { packageName: parsed.packageName } : {}),
          osVersion: osVersion ? `Android ${osVersion}` : undefined,
          driver: 'adb-uiautomator',
          screenshotError,
        },
      },
    ];
  }

  const { layers, occlusionNodes } = parseAndroidLayersWithRelations(xml, parseOpts);
  const hasMultipleLayers = layers.length > 1;
  const occlusionPlan = computeSharedFrameOpticalOcclusionPlan(
    occlusionNodes,
    layers[0]?.viewport ?? { width: 390, height: 844 },
    rawScreenshotPng !== undefined,
  );
  return layers.map((parsed, idx) => {
    const opticalOcclusions = occlusionPlan.occlusionsByLayer[idx];
    const opticalOcclusionOverflow = occlusionPlan.overflowByLayer[idx];
    return {
      platform: 'android',
      unit: 'dp',
      scaleFactor: parsed.density,
      screenSizePx: parsed.screenSizePx,
      target: `android://${serial ?? 'default'}`,
      title: `${model}${osVersion ? ` (Android ${osVersion})` : ''}`,
      viewport: {
        id: `android-${Math.round(parsed.viewport.width)}x${Math.round(parsed.viewport.height)}`,
        label: `${model} (${Math.round(parsed.viewport.width)}×${Math.round(parsed.viewport.height)}dp)`,
        width: Math.round(parsed.viewport.width),
        height: Math.round(parsed.viewport.height),
      },
      atoms: parsed.atoms,
      ...(parsed.unlabeledIconTargets ? { unlabeledIconTargets: parsed.unlabeledIconTargets } : {}),
        ...(parsed.unlabeledIconTargetsTruncated ? { unlabeledIconTargetsTruncated: parsed.unlabeledIconTargetsTruncated } : {}),
      ...(parsed.typographySamples ? { typographySamples: parsed.typographySamples } : {}),
      ...(parsed.typographyTruncated ? { typographyTruncated: true } : {}),
      ...(parsed.pageMeta ? { pageMeta: parsed.pageMeta } : {}),
      layer: hasMultipleLayers ? parsed.layer : undefined,
      ...(parsed.safeArea ? { safeArea: parsed.safeArea } : {}),
      ...(opticalOcclusions ? { opticalOcclusions } : {}),
      ...(opticalOcclusionOverflow ? { opticalOcclusionOverflow } : {}),
      rawScreenshotPng,
      stats: parsed.stats,
      ...(parsed.packageName ? { appId: parsed.packageName } : {}),
      deviceInfo: {
        id: serial,
        name: model,
        ...(parsed.packageName ? { packageName: parsed.packageName } : {}),
        osVersion: osVersion ? `Android ${osVersion}` : undefined,
        driver: 'adb-uiautomator',
        screenshotError,
      },
    };
  });
}
