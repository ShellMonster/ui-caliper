import {
  analyzeCaptureSnapshot,
  buildMacOSSnapshot,
  defaultUnitForPlatform,
  parseAndroidUiAutomatorXml,
  parseIosAccessibilityTree,
  parseMacOSCaptureResponse,
  type CaptureSnapshot,
} from '../../src/index.js';
import { parseAndroidLayersWithRelations } from '../../src/adapters/android/layers.js';
import { parseIosLayersWithRelations } from '../../src/adapters/ios/layers.js';
import { computeSharedFrameOpticalOcclusionPlan } from '../../src/adapters/native-layer-occlusions.js';
import type { OfflineSnapshotPayload } from './pre-check.js';
import type { FourStateKind, MotherSampleManifest, ViewExecutionSnapshot } from './types.js';

interface SerializedWebLayerDoc {
  readonly target?: string;
  readonly title?: string;
  readonly viewport?: { readonly id?: string; readonly label?: string; readonly width: number; readonly height: number };
  readonly atoms: CaptureSnapshot['atoms'];
  readonly layer?: CaptureSnapshot['layer'];
  readonly pageMeta?: CaptureSnapshot['pageMeta'];
  readonly safeArea?: CaptureSnapshot['safeArea'];
  readonly layoutMargins?: CaptureSnapshot['layoutMargins'];
  readonly opticalOcclusions?: CaptureSnapshot['opticalOcclusions'];
  readonly typographySamples?: CaptureSnapshot['typographySamples'];
  readonly typographyTruncated?: boolean;
  readonly unlabeledIconTargets?: CaptureSnapshot['unlabeledIconTargets'];
  readonly stats?: CaptureSnapshot['stats'];
}

interface SerializedWebCaptureFile extends SerializedWebLayerDoc {
  readonly layers?: readonly SerializedWebLayerDoc[];
}

export function buildSnapshotsFromOfflinePayload(
  sample: MotherSampleManifest,
  payload: OfflineSnapshotPayload,
): CaptureSnapshot[] {
  const png = payload.screenshotPng;

  if (payload.format === 'web-capture-json') {
    const parsed = JSON.parse(payload.text) as SerializedWebCaptureFile;
    const rawLayers: readonly SerializedWebLayerDoc[] =
      Array.isArray(parsed.layers) && parsed.layers.length > 0 ? parsed.layers : [parsed];
    return rawLayers.map((layerDoc, idx): CaptureSnapshot => {
      const vpWidth = layerDoc.viewport?.width ?? sample.viewport.width;
      const vpHeight = layerDoc.viewport?.height ?? sample.viewport.height;
      const vpId = layerDoc.viewport?.id ?? `web-${vpWidth}x${vpHeight}`;
      const vpLabel = layerDoc.viewport?.label ?? `Web ${vpWidth}x${vpHeight}`;
      const layerMeta =
        layerDoc.layer ??
        (idx > 0
          ? { id: `layer-${idx}`, label: `Layer ${idx}`, kind: 'popover' as const, index: idx }
          : undefined);
      return {
        platform: 'web',
        unit: 'px',
        scaleFactor: sample.scaleFactor,
        target: layerDoc.target ?? `https://offline.corpus/${sample.sampleId}`,
        title: layerDoc.title ?? sample.sampleId,
        viewport: { id: vpId, label: vpLabel, width: vpWidth, height: vpHeight },
        atoms: layerDoc.atoms,
        ...(layerMeta ? { layer: layerMeta } : {}),
        ...(layerDoc.pageMeta ? { pageMeta: layerDoc.pageMeta } : {}),
        ...(layerDoc.safeArea ? { safeArea: layerDoc.safeArea } : {}),
        ...(layerDoc.layoutMargins ? { layoutMargins: layerDoc.layoutMargins } : {}),
        ...(layerDoc.opticalOcclusions ? { opticalOcclusions: layerDoc.opticalOcclusions } : {}),
        ...(layerDoc.typographySamples ? { typographySamples: layerDoc.typographySamples } : {}),
        ...(layerDoc.typographyTruncated !== undefined ? { typographyTruncated: layerDoc.typographyTruncated } : {}),
        ...(layerDoc.unlabeledIconTargets ? { unlabeledIconTargets: layerDoc.unlabeledIconTargets } : {}),
        ...(layerDoc.stats ? { stats: layerDoc.stats } : {}),
        ...(png ? { rawScreenshotPng: png } : {}),
      };
    });
  }

  if (payload.format === 'android-xml') {
    const screenWidthPx = Math.round(sample.viewport.width * sample.scaleFactor);
    const screenHeightPx = Math.round(sample.viewport.height * sample.scaleFactor);
    if (sample.splitLayers) {
      const { layers, occlusionNodes } = parseAndroidLayersWithRelations(payload.text, {
        density: sample.scaleFactor,
        screenWidthPx,
        screenHeightPx,
      });
      const plan = computeSharedFrameOpticalOcclusionPlan(
        occlusionNodes,
        layers[0]?.viewport ?? sample.viewport,
        png !== undefined,
      );
      return layers.map((parsed, idx): CaptureSnapshot => ({
        platform: 'android',
        unit: 'dp',
        scaleFactor: parsed.density,
        screenSizePx: parsed.screenSizePx,
        target: `android://corpus/${sample.sampleId}`,
        title: sample.sampleId,
        viewport: {
          id: `android-${Math.round(parsed.viewport.width)}x${Math.round(parsed.viewport.height)}`,
          label: `Android ${Math.round(parsed.viewport.width)}x${Math.round(parsed.viewport.height)}dp`,
          width: Math.round(parsed.viewport.width),
          height: Math.round(parsed.viewport.height),
        },
        atoms: parsed.atoms,
        ...(parsed.typographySamples ? { typographySamples: parsed.typographySamples } : {}),
        ...(parsed.typographyTruncated ? { typographyTruncated: true } : {}),
        ...(parsed.pageMeta ? { pageMeta: parsed.pageMeta } : {}),
        ...(layers.length > 1 ? { layer: parsed.layer } : {}),
        ...(parsed.safeArea ? { safeArea: parsed.safeArea } : {}),
        ...(plan.occlusionsByLayer[idx] ? { opticalOcclusions: plan.occlusionsByLayer[idx] } : {}),
        ...(plan.overflowByLayer[idx] ? { opticalOcclusionOverflow: plan.overflowByLayer[idx] } : {}),
        ...(png ? { rawScreenshotPng: png } : {}),
        stats: parsed.stats,
      }));
    }
    const parsed = parseAndroidUiAutomatorXml(payload.text, {
      density: sample.scaleFactor,
      screenWidthPx,
      screenHeightPx,
    });
    return [
      {
        platform: 'android',
        unit: 'dp',
        scaleFactor: parsed.density,
        screenSizePx: parsed.screenSizePx,
        target: `android://corpus/${sample.sampleId}`,
        title: sample.sampleId,
        viewport: {
          id: `android-${Math.round(parsed.viewport.width)}x${Math.round(parsed.viewport.height)}`,
          label: `Android ${Math.round(parsed.viewport.width)}x${Math.round(parsed.viewport.height)}dp`,
          width: Math.round(parsed.viewport.width),
          height: Math.round(parsed.viewport.height),
        },
        atoms: parsed.atoms,
        ...(parsed.typographySamples ? { typographySamples: parsed.typographySamples } : {}),
        ...(parsed.typographyTruncated ? { typographyTruncated: true } : {}),
        ...(parsed.pageMeta ? { pageMeta: parsed.pageMeta } : {}),
        ...(parsed.safeArea ? { safeArea: parsed.safeArea } : {}),
        ...(png ? { rawScreenshotPng: png } : {}),
        stats: parsed.stats,
      },
    ];
  }

  if (payload.format === 'ios-wda-json') {
    if (sample.splitLayers) {
      const { layers, occlusionNodes } = parseIosLayersWithRelations(payload.text, {
        scaleFactor: sample.scaleFactor,
        screenWidthPt: sample.viewport.width,
        screenHeightPt: sample.viewport.height,
      });
      const plan = computeSharedFrameOpticalOcclusionPlan(
        occlusionNodes,
        layers[0]?.viewport ?? sample.viewport,
        png !== undefined,
      );
      return layers.map((parsed, idx): CaptureSnapshot => ({
        platform: 'ios',
        unit: 'pt',
        scaleFactor: sample.scaleFactor,
        target: `ios://corpus/${sample.sampleId}`,
        title: sample.sampleId,
        viewport: {
          id: `ios-${Math.round(parsed.viewport.width)}x${Math.round(parsed.viewport.height)}`,
          label: `iOS ${Math.round(parsed.viewport.width)}x${Math.round(parsed.viewport.height)}pt`,
          width: Math.round(parsed.viewport.width),
          height: Math.round(parsed.viewport.height),
        },
        atoms: parsed.atoms,
        ...(parsed.typographySamples ? { typographySamples: parsed.typographySamples } : {}),
        ...(parsed.typographyTruncated ? { typographyTruncated: true } : {}),
        ...(parsed.pageMeta ? { pageMeta: parsed.pageMeta } : {}),
        ...(layers.length > 1 ? { layer: parsed.layer } : {}),
        ...(parsed.safeArea ? { safeArea: parsed.safeArea } : {}),
        ...(parsed.layoutMargins ? { layoutMargins: parsed.layoutMargins } : {}),
        ...(plan.occlusionsByLayer[idx] ? { opticalOcclusions: plan.occlusionsByLayer[idx] } : {}),
        ...(plan.overflowByLayer[idx] ? { opticalOcclusionOverflow: plan.overflowByLayer[idx] } : {}),
        ...(png ? { rawScreenshotPng: png } : {}),
        stats: parsed.stats,
      }));
    }
    const parsed = parseIosAccessibilityTree(payload.text, {
      scaleFactor: sample.scaleFactor,
      screenWidthPt: sample.viewport.width,
      screenHeightPt: sample.viewport.height,
    });
    return [
      {
        platform: 'ios',
        unit: 'pt',
        scaleFactor: sample.scaleFactor,
        target: `ios://corpus/${sample.sampleId}`,
        title: sample.sampleId,
        viewport: {
          id: `ios-${Math.round(parsed.viewport.width)}x${Math.round(parsed.viewport.height)}`,
          label: `iOS ${Math.round(parsed.viewport.width)}x${Math.round(parsed.viewport.height)}pt`,
          width: Math.round(parsed.viewport.width),
          height: Math.round(parsed.viewport.height),
        },
        atoms: parsed.atoms,
        ...(parsed.typographySamples ? { typographySamples: parsed.typographySamples } : {}),
        ...(parsed.typographyTruncated ? { typographyTruncated: true } : {}),
        ...(parsed.pageMeta ? { pageMeta: parsed.pageMeta } : {}),
        ...(parsed.safeArea ? { safeArea: parsed.safeArea } : {}),
        ...(parsed.layoutMargins ? { layoutMargins: parsed.layoutMargins } : {}),
        ...(png ? { rawScreenshotPng: png } : {}),
        stats: parsed.stats,
      },
    ];
  }

  const rawResponse = parseMacOSCaptureResponse(JSON.parse(payload.text));
  const macSnapshot = buildMacOSSnapshot(rawResponse, {
    ...(png ? { screenshotPng: png } : {}),
    target: `macos://corpus/${sample.sampleId}`,
  });
  return [macSnapshot];
}

export async function defaultExecuteOfflineSnapshot(
  sample: MotherSampleManifest,
  _state: FourStateKind,
  payload: OfflineSnapshotPayload,
): Promise<readonly ViewExecutionSnapshot[]> {
  const snapshots = buildSnapshotsFromOfflinePayload(sample, payload);
  const views: ViewExecutionSnapshot[] = [];
  for (const snap of snapshots) {
    const res = await analyzeCaptureSnapshot(snap, {
      analyzerOptions: sample.analyzerOptions,
      spacingOptions: sample.spacingOptions,
      checkPillOptical: sample.checkPillOptical ?? (payload.screenshotPng !== undefined),
      captureScreenshots: 'never',
      captureCrops: false,
    });
    if (!res.analysis.coverage) {
      throw new Error(`Missing AnalysisCoverage from analyzeCaptureSnapshot for ${sample.sampleId}`);
    }
    views.push({
      layerId: snap.layer?.id ?? 'base',
      platform: snap.platform,
      unit: snap.unit ?? defaultUnitForPlatform(snap.platform),
      scaleFactor: snap.scaleFactor,
      atoms: snap.atoms,
      findings: res.analysis.findings,
      coverage: res.analysis.coverage,
    });
  }
  return views;
}
