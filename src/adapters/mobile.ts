import { resolve } from 'node:path';
import { MAX_OPTICAL_OCCLUSIONS } from '../core/evidence/occlusion.js';
import { createPngFrame } from '../core/png-codec.js';
import type { CropPlanOptions } from '../core/crops.js';
import { normalizeReportLang, pickLang } from '../core/i18n.js';
import {
  validateBoxRect,
  validatePopoverLayerRuleOptions,
} from '../core/layer-rules.js';
import type { PillOpticalOptions } from '../core/optical/primitives.js';
import { assertNoSymlinkPathPrefix, type PinnedFileIdentity } from '../runtime/safe-fs.js';
import { analyzeCaptureSnapshot, protectNativeInputs, type ProtectedInput, writeNativeReports } from '../runtime/node-pipeline.js';
import type { SpacingRuleOptions } from '../core/rules/spacing/context.js';
import { VALID_LAYER_KINDS, type LayerKind, type ReportLang } from '../core/types/base.js';
import type { BoxRect } from '../core/types/bounds.js';
import type { AnalyzerOptions } from '../core/types/config.js';
import type { CaptureSnapshot } from '../core/types/analysis.js';
import type { PageScanResult } from '../core/types/scan.js';
import type { LayerMeta } from '../core/types/scope.js';
import { captureAndroidDeviceSnapshots } from './android/adb.js';
import { loadAndroidDumpSnapshots } from './android/offline.js';
import { captureIosDeviceSnapshots } from './ios/drivers.js';
import { loadIosDumpSnapshots } from './ios/offline.js';
import { computeAtomsUnionRect } from './native-layer-occlusions.js';
import type { NativeCaptureMeasurements } from './native-bounds-evidence.js';

export interface MobileExtraLayerInput {
  readonly treePath: string;
  readonly screenshotPath?: string;
  /** Android only. Without a matching PNG, unspecified axes inherit the base display size. */
  readonly screenWidthPx?: number;
  readonly screenHeightPx?: number;
  /** iOS only. Overrides the base viewport dimensions when this extra frame has a different orientation/size. */
  readonly screenWidthPt?: number;
  readonly screenHeightPt?: number;
  /** Optional per-frame native window insets and/or element bounds measurements (never inherited from base frame). */
  readonly nativeMeasurements?: NativeCaptureMeasurements;
  readonly label: string;
  readonly kind: LayerKind;
  readonly triggerRect?: BoxRect;
  readonly triggerLabel?: string;
  readonly triggerSelector?: string;
}

export interface MobileScanOptions {
  readonly platform: 'ios' | 'android';
  /** Live Android ADB device serial. */
  readonly serial?: string;
  /** Live iOS simulator UDID or 'booted'. */
  readonly udid?: string;
  /** Preferred iOS tree driver: 'auto' | 'wda' | 'idb'. Default: 'auto' */
  readonly iosDriver?: 'auto' | 'wda' | 'idb';
  /** WebDriverAgent base URL for iOS. Default: 'http://127.0.0.1:8100' */
  readonly wdaUrl?: string;
  /** Offline mode: path to exported UIAutomator XML (Android) or WDA/idb JSON/XML (iOS). */
  readonly treePath?: string;
  /** Offline mode: path to matching device screenshot PNG. */
  readonly screenshotPath?: string;
  /** Automatically split detected native overlay windows/subtrees into isolated layers. Default: true */
  readonly splitDetectedLayers?: boolean;
  /** Additional offline layer frames (e.g. open dropdown/dialog dumps) merged into the same scan report. */
  readonly extraLayers?: readonly MobileExtraLayerInput[];
  /** Optional display density override (Android dp divisor) or scaleFactor (iOS pt multiplier). */
  readonly density?: number;
  readonly scaleFactor?: number;
  /** Optional caller-supplied native window insets and/or per-element view bounds measurements for the primary frame. */
  readonly nativeMeasurements?: NativeCaptureMeasurements;
  readonly outDir?: string;
  /** Additional read-only inputs (such as the CLI layout spec), including filesystem aliases. */
  readonly protectedInputPaths?: readonly ProtectedInput[];
  readonly captureScreenshots?: 'always' | 'on-finding' | 'never';
  readonly captureCrops?: boolean;
  readonly cropOptions?: CropPlanOptions;
  readonly showGlobalRails?: boolean;
  readonly analyzerOptions?: AnalyzerOptions;
  readonly spacingOptions?: SpacingRuleOptions;
  readonly lang?: ReportLang;
  readonly checkPillOptical?: boolean;
  readonly pillOpticalOptions?: PillOpticalOptions;
  readonly timeoutMs?: number;
}

function validateExtraLayers(extraLayers?: readonly MobileExtraLayerInput[]): void {
  if (!extraLayers) return;
  for (let i = 0; i < extraLayers.length; i++) {
    const item = extraLayers[i];
    if (!item || typeof item.treePath !== 'string' || !item.treePath.trim()) {
      throw new RangeError(`extraLayers[${i}].treePath must be a non-empty string`);
    }
    if (typeof item.label !== 'string' || !item.label.trim()) {
      throw new RangeError(`extraLayers[${i}].label must be a non-empty string`);
    }
    if (!VALID_LAYER_KINDS.has(item.kind)) {
      throw new RangeError(
        `extraLayers[${i}].kind must be a valid LayerKind, got ${String(item.kind)}`,
      );
    }
    if (item.triggerRect) {
      validateBoxRect(`extraLayers[${i}].triggerRect`, item.triggerRect);
    }
  }
}

/**
 * End-to-end native iOS / Android scan runner backed by the shared platform-agnostic pipeline.
 * Supports live device/simulator capture, offline tree + screenshot dumps, automatic native overlay
 * layer splitting, and multi-frame offline extra layers merged into a single report.
 */
export async function scanMobileTarget(options: MobileScanOptions): Promise<{
  results: PageScanResult[];
  reportJsonPath?: string;
  reportHtmlPath?: string;
  reportWriteErrors?: readonly string[];
}> {
  validatePopoverLayerRuleOptions(options.analyzerOptions?.popoverRules);
  validateExtraLayers(options.extraLayers);

  const splitDetectedLayers = options.splitDetectedLayers ?? true;
  const resolvedLang = normalizeReportLang(options.lang ?? options.analyzerOptions?.lang);
  const frame = createPngFrame();
  let snapshots: CaptureSnapshot[];
  let outDir: string | undefined;
  let checkOutputPath: Awaited<ReturnType<typeof protectNativeInputs>> | undefined;
  const pinnedInputs: PinnedFileIdentity[] = [];
  const artifactErrors: string[] = [];
  const results: PageScanResult[] = [];
  async function analyzeLayer(snapshot: CaptureSnapshot) {
    const occlusionCount = snapshot.opticalOcclusions?.length ?? 0;
    const opticalOcclusionOverflow =
      snapshot.opticalOcclusionOverflow ??
      (occlusionCount > MAX_OPTICAL_OCCLUSIONS
        ? { count: occlusionCount, limit: MAX_OPTICAL_OCCLUSIONS }
        : undefined);
    const snapshotForAnalysis: CaptureSnapshot = opticalOcclusionOverflow
      ? { ...snapshot, opticalOcclusions: undefined, opticalOcclusionOverflow }
      : snapshot;
    const { reportWriteErrors, ...result } = await analyzeCaptureSnapshot(snapshotForAnalysis, {
      checkOutputPath,
      ...frame.options,
      analyzerOptions: options.analyzerOptions,
      spacingOptions: options.spacingOptions,
      lang: resolvedLang,
      checkPillOptical: options.checkPillOptical ?? true,
      pillOpticalOptions: options.pillOpticalOptions,
      opticalOcclusionOverflow,
      outDir,
      captureScreenshots: options.captureScreenshots ?? 'on-finding',
      captureCrops: options.captureCrops ?? true,
      cropOptions: options.cropOptions,
      showGlobalRails: options.showGlobalRails ?? true,
    });
    if (reportWriteErrors) artifactErrors.push(...reportWriteErrors);
    results.push(result);
  }

  try {
    if (options.treePath) {
      if (options.platform === 'android') {
        snapshots = await loadAndroidDumpSnapshots({
          ...frame.options,
          treePath: resolve(options.treePath),
          screenshotPath: options.screenshotPath ? resolve(options.screenshotPath) : undefined,
          density: options.density,
          splitDetectedLayers,
          parseOptions: { lang: resolvedLang },
          nativeMeasurements: options.nativeMeasurements,
          pinnedInputs,
        });
      } else {
        snapshots = await loadIosDumpSnapshots({
          ...frame.options,
          treePath: resolve(options.treePath),
          screenshotPath: options.screenshotPath ? resolve(options.screenshotPath) : undefined,
          scaleFactor: options.scaleFactor ?? options.density,
          splitDetectedLayers,
          parseOptions: { lang: resolvedLang },
          nativeMeasurements: options.nativeMeasurements,
          pinnedInputs,
        });
      }
    } else if (options.platform === 'android') {
      snapshots = await captureAndroidDeviceSnapshots({
        ...frame.options,
        serial: options.serial,
        density: options.density,
        timeoutMs: options.timeoutMs,
        splitDetectedLayers,
        parseOptions: { lang: resolvedLang },
        nativeMeasurements: options.nativeMeasurements,
      });
    } else {
      snapshots = await captureIosDeviceSnapshots({
        ...frame.options,
        udid: options.udid,
        driver: options.iosDriver,
        wdaUrl: options.wdaUrl,
        timeoutMs: options.timeoutMs,
        splitDetectedLayers,
        parseOptions: { lang: resolvedLang },
        nativeMeasurements: options.nativeMeasurements,
      });
    }

    if (options.outDir) {
      await assertNoSymlinkPathPrefix(options.outDir, 'output directory');
    }
    outDir = options.outDir ? resolve(options.outDir) : undefined;
    checkOutputPath = outDir
      ? await protectNativeInputs([
          ...(options.protectedInputPaths ?? []),
          ...pinnedInputs,
          ...(pinnedInputs.length === 0 ? [options.treePath, options.screenshotPath] : []),
          ...(options.extraLayers ?? []).flatMap((layer) => [layer.treePath, layer.screenshotPath]),
        ])
      : undefined;

    // If extraLayers are supplied and the base snapshot had no explicit layer tag yet, tag it as layer-0
    if (options.extraLayers && options.extraLayers.length > 0 && snapshots.length > 0) {
      if (!snapshots[0].layer) {
        snapshots[0] = {
          ...snapshots[0],
          layer: {
            id: 'layer-0',
            kind: 'base',
            label: pickLang(resolvedLang, '主页面', 'Base Page'),
            index: 0,
          },
        };
      }
    }

    // Finish all layers using this frame before acquiring the next screenshot.
    for (const snapshot of snapshots) await analyzeLayer(snapshot);
  } finally {
    frame.release();
  }

  if (options.extraLayers && snapshots.length > 0) {
    const baseSnap = snapshots[0];
    let nextIndex = snapshots.length;
    for (const extra of options.extraLayers) {
      try {
        const loaded =
          options.platform === 'android'
            ? await loadAndroidDumpSnapshots({
                ...frame.options,
                treePath: resolve(extra.treePath),
                screenshotPath: extra.screenshotPath ? resolve(extra.screenshotPath) : undefined,
                density: options.density ?? baseSnap.scaleFactor,
                screenWidthPx: extra.screenWidthPx ?? baseSnap.screenSizePx?.width,
                screenHeightPx: extra.screenHeightPx ?? baseSnap.screenSizePx?.height,
                splitDetectedLayers: true,
                nativeMeasurements: extra.nativeMeasurements,
                pinnedInputs,
              })
            : await loadIosDumpSnapshots({
                ...frame.options,
                treePath: resolve(extra.treePath),
                screenshotPath: extra.screenshotPath ? resolve(extra.screenshotPath) : undefined,
                scaleFactor: options.scaleFactor ?? options.density ?? baseSnap.scaleFactor,
                screenWidthPt: extra.screenWidthPt ?? baseSnap.viewport.width,
                screenHeightPt: extra.screenHeightPt ?? baseSnap.viewport.height,
                splitDetectedLayers: true,
                nativeMeasurements: extra.nativeMeasurements,
                pinnedInputs,
              });
        if (outDir) {
          checkOutputPath = await protectNativeInputs([
            ...(options.protectedInputPaths ?? []),
            ...pinnedInputs,
            ...(options.extraLayers ?? []).flatMap((layer) => [layer.treePath, layer.screenshotPath]),
          ]);
        }

        // Prefer a detected overlay layer inside the extra frame; otherwise treat the whole frame as the target layer
        const overlaySnap = loaded.length > 1 ? loaded[loaded.length - 1] : loaded[0];
        if (!overlaySnap) continue;

        const surfaceRect =
          overlaySnap.layer?.anchor?.surfaceRect ?? computeAtomsUnionRect(overlaySnap.atoms);
        const layerMeta: LayerMeta = {
          id: `layer-${nextIndex}`,
          kind: extra.kind,
          label: extra.label.trim(),
          index: nextIndex,
          anchor: surfaceRect
            ? {
                surfaceRect,
                triggerRect: extra.triggerRect,
                triggerLabel: extra.triggerLabel ?? extra.label.trim(),
                triggerSelector: extra.triggerSelector,
              }
            : undefined,
        };
        nextIndex++;
        await analyzeLayer({
          ...overlaySnap,
          layer: layerMeta,
        });
      } finally {
        frame.release();
      }
    }
  }

  const reports = await writeNativeReports(results, outDir, resolvedLang, checkOutputPath, artifactErrors);
  return { results, ...reports };
}
