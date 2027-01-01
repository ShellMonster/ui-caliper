import { decodePng, framePixels, MAX_PNG_INPUT_BYTES } from '../../core/png-codec.js';
import type { CaptureSnapshot } from '../../core/types/analysis.js';
import type { PinnedFileIdentity } from '../../runtime/safe-fs.js';
import type { NativeCaptureMeasurements } from '../native-bounds-evidence.js';
import { computeSharedFrameOpticalOcclusionPlan } from '../native-layer-occlusions.js';
import { readBoundedFileWithIdentity } from '../native-xml-scanner.js';
import { parseAndroidUiAutomatorXml } from './extract.js';
import { parseAndroidLayersWithRelations } from './layers.js';
import { MAX_ANDROID_TREE_BYTES, type AndroidParseOptions } from './types.js';

/**
 * Loads an Android capture snapshot from already-exported UIAutomator XML + screenshot PNG files
 * with upfront file-size bounds before reading into memory.
 */
export async function loadAndroidDumpSnapshot(options: {
  readonly treePath: string;
  readonly screenshotPath?: string;
  readonly density?: number;
  readonly screenWidthPx?: number;
  readonly screenHeightPx?: number;
  readonly targetLabel?: string;
  readonly parseOptions?: Omit<AndroidParseOptions, 'density' | 'screenWidthPx' | 'screenHeightPx'>;
  readonly nativeMeasurements?: NativeCaptureMeasurements;
}): Promise<CaptureSnapshot> {
  const [snapshot] = await loadAndroidDumpSnapshots({
    ...options,
    splitDetectedLayers: false,
  });
  return snapshot;
}

/**
 * Loads an Android dump as one or more layer-isolated `CaptureSnapshot`s when `splitDetectedLayers` is true.
 */
export async function loadAndroidDumpSnapshots(options: {
  readonly treePath: string;
  readonly screenshotPath?: string;
  readonly density?: number;
  readonly screenWidthPx?: number;
  readonly screenHeightPx?: number;
  readonly targetLabel?: string;
  readonly splitDetectedLayers?: boolean;
  readonly parseOptions?: Omit<AndroidParseOptions, 'density' | 'screenWidthPx' | 'screenHeightPx'>;
  readonly nativeMeasurements?: NativeCaptureMeasurements;
  readonly pinnedInputs?: PinnedFileIdentity[];
}): Promise<CaptureSnapshot[]> {
  const treeRead = await readBoundedFileWithIdentity(
    options.treePath,
    MAX_ANDROID_TREE_BYTES,
    'Android tree file',
  );
  options.pinnedInputs?.push(treeRead.pinned);
  const xml = treeRead.buffer.toString('utf8');

  let rawScreenshotPng: Buffer | undefined;
  let screenWidthPx: number | undefined = options.screenWidthPx;
  let screenHeightPx: number | undefined = options.screenHeightPx;
  if (options.screenshotPath) {
    const pngRead = await readBoundedFileWithIdentity(
      options.screenshotPath,
      MAX_PNG_INPUT_BYTES,
      'Android screenshot file',
    );
    options.pinnedInputs?.push(pngRead.pinned);
    rawScreenshotPng = pngRead.buffer;
    const img = decodePng(rawScreenshotPng);
    framePixels(options)?.set(rawScreenshotPng, img);
    screenWidthPx = img.width;
    screenHeightPx = img.height;
  }

  const target =
    options.targetLabel ?? `android://dump/${options.treePath.split('/').pop() ?? 'tree.xml'}`;
  const effectiveParseOptions = {
    ...options.parseOptions,
    density: options.density,
    screenWidthPx,
    screenHeightPx,
    nativeMeasurements: options.nativeMeasurements ?? options.parseOptions?.nativeMeasurements,
  };

  if (options.splitDetectedLayers === false) {
    const parsed = parseAndroidUiAutomatorXml(xml, effectiveParseOptions);
    return [
      {
        platform: 'android',
        unit: 'dp',
        scaleFactor: parsed.density,
        screenSizePx: parsed.screenSizePx,
        target,
        title: `Android (${parsed.viewport.width}×${parsed.viewport.height}dp @${parsed.density}x)`,
        viewport: {
          id: `android-${Math.round(parsed.viewport.width)}x${Math.round(parsed.viewport.height)}`,
          label: `Android (${Math.round(parsed.viewport.width)}×${Math.round(parsed.viewport.height)}dp)`,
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
          driver: 'uiautomator-dump',
          ...(parsed.packageName ? { packageName: parsed.packageName } : {}),
        },
      },
    ];
  }

  const { layers, occlusionNodes } = parseAndroidLayersWithRelations(xml, effectiveParseOptions);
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
      target,
      title: `Android (${parsed.viewport.width}×${parsed.viewport.height}dp @${parsed.density}x)`,
      viewport: {
        id: `android-${Math.round(parsed.viewport.width)}x${Math.round(parsed.viewport.height)}`,
        label: `Android (${Math.round(parsed.viewport.width)}×${Math.round(parsed.viewport.height)}dp)`,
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
        driver: 'uiautomator-dump',
        ...(parsed.packageName ? { packageName: parsed.packageName } : {}),
      },
    };
  });
}
