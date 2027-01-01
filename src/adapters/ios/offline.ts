import { decodePng, framePixels, MAX_PNG_INPUT_BYTES } from '../../core/png-codec.js';
import type { LayoutMargins } from '../../core/types/bounds.js';
import type { CaptureSnapshot } from '../../core/types/analysis.js';
import {
  applyNativeElementBoundsAcrossLayers,
  normalizeNativeCaptureMeasurements,
  resolveNativeSafeArea,
  type NativeCaptureMeasurements,
} from '../native-bounds-evidence.js';
import type { PinnedFileIdentity } from '../../runtime/safe-fs.js';
import { computeSharedFrameOpticalOcclusionPlan } from '../native-layer-occlusions.js';
import { readBoundedFileWithIdentity } from '../native-xml-scanner.js';
import { parseIosAccessibilityTree } from './extract.js';
import { parseIosLayersWithRelations } from './layers.js';
import {
  MAX_IOS_TREE_BYTES,
  screenshotScale,
  validateOptionalPositive,
  type IosParseOptions,
} from './types.js';
import { applyIosNativeMeasurements } from './window.js';

/**
 * Loads an iOS capture snapshot from exported WDA/idb tree JSON/XML + screenshot PNG files
 * with upfront file-size and numeric parameter validation.
 */
export async function loadIosDumpSnapshot(options: {
  readonly treePath: string;
  readonly screenshotPath?: string;
  readonly scaleFactor?: number;
  readonly targetLabel?: string;
  readonly parseOptions?: Omit<IosParseOptions, 'screenWidthPt' | 'screenHeightPt'>;
  readonly nativeMeasurements?: NativeCaptureMeasurements;
  readonly layoutMargins?: LayoutMargins;
}): Promise<CaptureSnapshot> {
  const [snapshot] = await loadIosDumpSnapshots({
    ...options,
    splitDetectedLayers: false,
  });
  return snapshot;
}

/**
 * Loads an iOS dump as one or more layer-isolated `CaptureSnapshot`s when `splitDetectedLayers` is true.
 */
export async function loadIosDumpSnapshots(options: {
  readonly treePath: string;
  readonly screenshotPath?: string;
  readonly scaleFactor?: number;
  readonly screenWidthPt?: number;
  readonly screenHeightPt?: number;
  readonly targetLabel?: string;
  readonly splitDetectedLayers?: boolean;
  readonly parseOptions?: Omit<IosParseOptions, 'screenWidthPt' | 'screenHeightPt'>;
  readonly nativeMeasurements?: NativeCaptureMeasurements;
  readonly layoutMargins?: LayoutMargins;
  readonly pinnedInputs?: PinnedFileIdentity[];
}): Promise<CaptureSnapshot[]> {
  const validatedTopScale = validateOptionalPositive(
    options.splitDetectedLayers === false
      ? 'loadIosDumpSnapshot.scaleFactor'
      : 'loadIosDumpSnapshots.scaleFactor',
    options.scaleFactor,
    0.5,
    10,
  );
  const validatedParseScale = validateOptionalPositive(
    'IosParseOptions.scaleFactor',
    options.parseOptions?.scaleFactor,
    0.5,
    10,
  );
  const explicitScale = validatedTopScale ?? validatedParseScale;

  const treeRead = await readBoundedFileWithIdentity(
    options.treePath,
    MAX_IOS_TREE_BYTES,
    'iOS tree file',
  );
  options.pinnedInputs?.push(treeRead.pinned);
  const rawTree = treeRead.buffer.toString('utf8');

  let rawScreenshotPng: Buffer | undefined;
  if (options.screenshotPath) {
    const pngRead = await readBoundedFileWithIdentity(
      options.screenshotPath,
      MAX_PNG_INPUT_BYTES,
      'iOS screenshot file',
    );
    options.pinnedInputs?.push(pngRead.pinned);
    rawScreenshotPng = pngRead.buffer;
  }

  const img = rawScreenshotPng ? decodePng(rawScreenshotPng) : undefined;
  if (rawScreenshotPng && img) framePixels(options)?.set(rawScreenshotPng, img);

  const nativeMeasurements =
    options.nativeMeasurements ?? options.parseOptions?.nativeMeasurements;
  const target =
    options.targetLabel ?? `ios://dump/${options.treePath.split('/').pop() ?? 'tree.json'}`;

  if (options.splitDetectedLayers === false) {
    const parsed = parseIosAccessibilityTree(rawTree, {
      ...options.parseOptions,
      ...(options.layoutMargins !== undefined && { layoutMargins: options.layoutMargins }),
      screenWidthPt: options.screenWidthPt,
      screenHeightPt: options.screenHeightPt,
      nativeMeasurements: undefined,
    });

    const scaleFactor = img
      ? screenshotScale(img, parsed.viewport.width, explicitScale)
      : (explicitScale ?? 3);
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
        target,
        title: `iOS (${parsed.viewport.width}×${parsed.viewport.height}pt @${scaleFactor}x)`,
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
        deviceInfo: {
          driver: 'ios-dump',
          ...(parsed.bundleId ? { bundleId: parsed.bundleId } : {}),
        },
      },
    ];
  }

  const { layers, occlusionNodes } = parseIosLayersWithRelations(rawTree, {
    ...options.parseOptions,
    ...(options.layoutMargins !== undefined && { layoutMargins: options.layoutMargins }),
    screenWidthPt: options.screenWidthPt,
    screenHeightPt: options.screenHeightPt,
    nativeMeasurements: undefined,
  });
  const baseViewport = layers[0]?.viewport ?? { width: 393, height: 852 };
  const scaleFactor = img
    ? screenshotScale(img, baseViewport.width, explicitScale)
    : (explicitScale ?? 3);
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
      target,
      title: `iOS (${parsed.viewport.width}×${parsed.viewport.height}pt @${scaleFactor}x)`,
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
      deviceInfo: {
        driver: 'ios-dump',
        ...(parsed.bundleId ? { bundleId: parsed.bundleId } : {}),
      },
    };
  });
}
