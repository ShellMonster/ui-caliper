import { resolve } from 'node:path';
import type { CropPlanOptions } from '../core/crops.js';
import {
  validateBoxRect,
  validatePopoverLayerRuleOptions,
} from '../core/layer-rules.js';
import type { PillOpticalOptions } from '../core/pill-optical.js';
import { analyzeCaptureSnapshot } from '../runtime/node-pipeline.js';
import { writeScanReportFiles } from '../report/html-report.js';
import type { SpacingRuleOptions } from '../core/spacing-rules.js';
import type {
  AnalyzerOptions,
  BoxRect,
  CaptureSnapshot,
  LayerKind,
  LayerMeta,
  PageScanResult,
  ReportLang,
  VisualAtom,
} from '../core/types.js';
import {
  captureAndroidDeviceSnapshots,
  loadAndroidDumpSnapshots,
} from './android/index.js';
import {
  captureIosDeviceSnapshots,
  loadIosDumpSnapshots,
} from './ios/index.js';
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

const VALID_LAYER_KINDS: ReadonlySet<LayerKind> = new Set([
  'base',
  'dropdown',
  'menu',
  'popover',
  'dialog',
  'drawer',
  'sheet',
  'tab-panel',
]);

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function computeAtomsUnionRect(atoms: readonly VisualAtom[]): BoxRect | undefined {
  if (atoms.length === 0) return undefined;
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (const a of atoms) {
    if (a.rect.left < left) left = a.rect.left;
    if (a.rect.top < top) top = a.rect.top;
    if (a.rect.right > right) right = a.rect.right;
    if (a.rect.bottom > bottom) bottom = a.rect.bottom;
  }
  if (!Number.isFinite(left) || right <= left || bottom <= top) return undefined;
  const w = round2(right - left);
  const h = round2(bottom - top);
  return {
    left: round2(left),
    top: round2(top),
    right: round2(right),
    bottom: round2(bottom),
    width: w,
    height: h,
    midX: round2(left + w / 2),
    midY: round2(top + h / 2),
  };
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
  let snapshots: CaptureSnapshot[];

  if (options.treePath) {
    if (options.platform === 'android') {
      snapshots = await loadAndroidDumpSnapshots({
        treePath: resolve(options.treePath),
        screenshotPath: options.screenshotPath ? resolve(options.screenshotPath) : undefined,
        density: options.density,
        splitDetectedLayers,
        nativeMeasurements: options.nativeMeasurements,
      });
    } else {
      snapshots = await loadIosDumpSnapshots({
        treePath: resolve(options.treePath),
        screenshotPath: options.screenshotPath ? resolve(options.screenshotPath) : undefined,
        scaleFactor: options.scaleFactor ?? options.density,
        splitDetectedLayers,
        nativeMeasurements: options.nativeMeasurements,
      });
    }
  } else if (options.platform === 'android') {
    snapshots = await captureAndroidDeviceSnapshots({
      serial: options.serial,
      density: options.density,
      timeoutMs: options.timeoutMs,
      splitDetectedLayers,
      nativeMeasurements: options.nativeMeasurements,
    });
  } else {
    snapshots = await captureIosDeviceSnapshots({
      udid: options.udid,
      driver: options.iosDriver,
      wdaUrl: options.wdaUrl,
      timeoutMs: options.timeoutMs,
      splitDetectedLayers,
      nativeMeasurements: options.nativeMeasurements,
    });
  }

  // If extraLayers are supplied and the base snapshot had no explicit layer tag yet, tag it as layer-0
  if (options.extraLayers && options.extraLayers.length > 0 && snapshots.length > 0) {
    if (!snapshots[0].layer) {
      snapshots[0] = {
        ...snapshots[0],
        layer: { id: 'layer-0', kind: 'base', label: '主页面', index: 0 },
      };
    }

    const baseSnap = snapshots[0];
    let nextIndex = snapshots.length;
    for (const extra of options.extraLayers) {
      const loaded =
        options.platform === 'android'
          ? await loadAndroidDumpSnapshots({
              treePath: resolve(extra.treePath),
              screenshotPath: extra.screenshotPath ? resolve(extra.screenshotPath) : undefined,
              density: options.density ?? baseSnap.scaleFactor,
              screenWidthPx: extra.screenWidthPx ?? baseSnap.screenSizePx?.width,
              screenHeightPx: extra.screenHeightPx ?? baseSnap.screenSizePx?.height,
              splitDetectedLayers: true,
              nativeMeasurements: extra.nativeMeasurements,
            })
          : await loadIosDumpSnapshots({
              treePath: resolve(extra.treePath),
              screenshotPath: extra.screenshotPath ? resolve(extra.screenshotPath) : undefined,
              scaleFactor: options.scaleFactor ?? options.density ?? baseSnap.scaleFactor,
              screenWidthPt: extra.screenWidthPt ?? baseSnap.viewport.width,
              screenHeightPt: extra.screenHeightPt ?? baseSnap.viewport.height,
              splitDetectedLayers: true,
              nativeMeasurements: extra.nativeMeasurements,
            });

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
      snapshots.push({
        ...overlaySnap,
        layer: layerMeta,
      });
    }
  }

  const outDir = options.outDir ? resolve(options.outDir) : undefined;
  const results: PageScanResult[] = [];
  const resolvedLang = options.lang ?? options.analyzerOptions?.lang;
  for (const snapshot of snapshots) {
    const result = await analyzeCaptureSnapshot(snapshot, {
      analyzerOptions: options.analyzerOptions,
      spacingOptions: options.spacingOptions,
      lang: resolvedLang,
      checkPillOptical: options.checkPillOptical ?? true,
      pillOpticalOptions: options.pillOpticalOptions,
      outDir,
      captureScreenshots: options.captureScreenshots ?? 'on-finding',
      captureCrops: options.captureCrops ?? true,
      cropOptions: options.cropOptions,
      showGlobalRails: options.showGlobalRails ?? true,
    });
    results.push(result);
  }

  let reportJsonPath: string | undefined;
  let reportHtmlPath: string | undefined;
  let reportWriteErrors: readonly string[] | undefined;
  if (outDir) {
    const written = await writeScanReportFiles(results, outDir, { lang: resolvedLang });
    reportJsonPath = written.reportJsonPath;
    reportHtmlPath = written.reportHtmlPath;
    if (written.errors.length > 0) {
      reportWriteErrors = written.errors;
    }
  }

  return { results, reportJsonPath, reportHtmlPath, reportWriteErrors };
}
