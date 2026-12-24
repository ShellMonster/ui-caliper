import { stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createPngFrame } from '../../core/png-codec.js';
import type { CropPlanOptions } from '../../core/crops.js';
import type { PillOpticalOptions } from '../../core/optical/primitives.js';
import type { SpacingRuleOptions } from '../../core/rules/spacing/context.js';
import type { ReportLang } from '../../core/types/base.js';
import type { AnalyzerOptions } from '../../core/types/config.js';
import type { PageScanResult } from '../../core/types/scan.js';
import { assertNoSymlinkPathPrefix, type PinnedFileIdentity } from '../../runtime/safe-fs.js';
import { analyzeCaptureSnapshot, protectNativeInputs, type ProtectedInput, writeNativeReports } from '../../runtime/node-pipeline.js';
import {
  captureMacOSWindow,
  checkMacOSCapturePermissions,
  getMacOSCaptureHelperVersion,
} from './helper-client.js';
import { loadMacOSOfflineSnapshot } from './mapper/snapshot.js';
import {
  MACOS_PLATFORM,
  MACOS_UNIT,
  MacOSCaptureAdapterError,
  type MacOSAdaptOptions,
  type MacOSCaptureSnapshot,
  type MacOSParseProtocolOptions,
  type MacOSPermissionStatus,
  type MacOSSnapshotEvidence,
} from './types.js';

export type MacOSAnalyzerOptions = Omit<AnalyzerOptions, 'minTouchTargetPx' | 'safeAreaInsets'>;

export type MacOSSpacingOptions = Omit<
  SpacingRuleOptions,
  'platform' | 'unit' | 'minTouchTargetPx' | 'safeAreaInsets' | 'snapshotSafeArea'
>;

export interface MacOSScanOptions extends Omit<MacOSAdaptOptions, 'screenshotPng'> {
  /** Offline mode: path to a Protocol 1.0.0 capture JSON file (works on Linux without Swift). */
  readonly captureJsonPath?: string;
  /** Offline mode: optional explicit PNG matching `captureJsonPath` (JSON `screenshot.filePath` is never auto-read). */
  readonly screenshotPath?: string;
  /** Live macOS mode: explicit target process ID. */
  readonly pid?: number;
  /** Live macOS mode: explicit target application bundle identifier. */
  readonly bundleId?: string;
  /** Live macOS mode: explicit target CGWindowID. */
  readonly windowId?: number;
  /** Live macOS mode: optional window title filter to disambiguate the target window. */
  readonly windowTitle?: string;
  /** Live macOS mode: explicitly opt in to ScreenCaptureKit window screenshot. Default: `false` (geometry-only). */
  readonly includeScreenshot?: boolean;
  /** Live macOS mode: bounded AX traversal depth (1..64). */
  readonly maxDepth?: number;
  /** Live macOS mode: bounded AX node cap (1..10000). */
  readonly maxNodes?: number;
  /** Live macOS mode: subprocess timeout in ms (100..60000). Default: 10000. */
  readonly timeoutMs?: number;
  /** Live macOS mode (Node SDK only): optional path to compiled `ui-caliper-macos-capture` binary. */
  readonly binaryPath?: string;
  /** Protocol parser bounds for offline or live JSON payloads. */
  readonly parseOptions?: MacOSParseProtocolOptions;
  /** Optional output directory for `report.json`, `report.html`, and optional redline PNGs. */
  readonly outDir?: string;
  /** Additional read-only inputs (such as the CLI layout spec), including filesystem aliases. */
  readonly protectedInputPaths?: readonly ProtectedInput[];
  readonly captureScreenshots?: 'always' | 'on-finding' | 'never';
  readonly captureCrops?: boolean;
  readonly cropOptions?: CropPlanOptions;
  readonly showGlobalRails?: boolean;
  readonly analyzerOptions?: MacOSAnalyzerOptions;
  readonly spacingOptions?: MacOSSpacingOptions;
  readonly lang?: ReportLang;
  readonly checkPillOptical?: boolean;
  readonly pillOpticalOptions?: PillOpticalOptions;
}

export interface MacOSScanOutcome {
  readonly results: PageScanResult[];
  readonly snapshot: MacOSCaptureSnapshot;
  readonly degraded: boolean;
  readonly macos: MacOSSnapshotEvidence;
  readonly reportJsonPath?: string;
  readonly reportHtmlPath?: string;
  readonly reportWriteErrors?: readonly string[];
}

export interface MacOSToolchainDiagnostics {
  readonly hostPlatform: NodeJS.Platform;
  readonly liveCaptureSupported: boolean;
  readonly offlineAnalysisAvailable: true;
  readonly helperAvailable: boolean;
  readonly helperVersion?: string;
  readonly permissions?: MacOSPermissionStatus;
  readonly error?: string;
}

function assertNoMobileOptions(options: MacOSScanOptions): void {
  const rawAnalyzer = options.analyzerOptions as Record<string, unknown> | undefined;
  if (rawAnalyzer?.minTouchTargetPx !== undefined || rawAnalyzer?.safeAreaInsets !== undefined) {
    throw new RangeError(
      'Mobile-only options (minTouchTargetPx, safeAreaInsets) are not supported for macOS scans',
    );
  }
  const rawSpacing = options.spacingOptions as Record<string, unknown> | undefined;
  if (
    rawSpacing?.minTouchTargetPx !== undefined ||
    rawSpacing?.safeAreaInsets !== undefined ||
    rawSpacing?.snapshotSafeArea !== undefined
  ) {
    throw new RangeError(
      'Mobile-only spacing options (minTouchTargetPx, safeAreaInsets, snapshotSafeArea) are not supported for macOS scans',
    );
  }
}

function validateOptionalNonEmptyString(value: string | undefined, name: string): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || !value.trim()) {
    throw new RangeError(`${name} must be a non-empty string`);
  }
  return value.trim();
}

/**
 * Formats actionable, strictly read-only remediation guidance for macOS capture errors.
 * Never prompts or mutates OS permissions.
 */
export function formatMacOSCaptureErrorGuidance(
  error: MacOSCaptureAdapterError,
  lang: ReportLang = 'zh',
): string {
  const en = lang === 'en';
  switch (error.code) {
    case 'ax_permission_denied':
      return en
        ? 'Accessibility permission is not granted. Enable your terminal or host app manually in System Settings > Privacy & Security > Accessibility (UI Caliper never auto-prompts), or use offline mode with --capture <json>.'
        : '缺少辅助功能（Accessibility）权限。请在「系统设置 > 隐私与安全性 > 辅助功能」中手动授权当前终端或宿主应用（UI Caliper 不会自动弹窗请求授权），或改用离线模式 --capture <json>。';
    case 'target_required':
      return en
        ? 'Specify either offline --capture <json> or an explicit live target (--pid, --bundle-id, or --window-id). UI Caliper never enumerates personal apps.'
        : '请提供离线文件 --capture <json>，或显式指定单个在线目标（--pid / --bundle-id / --window-id）；UI Caliper 不会枚举个人应用。';
    case 'window_ambiguous':
      return en
        ? 'Multiple windows matched the target. Pass --window-id or --window-title to select a single window.'
        : '匹配到多个窗口，请补充 --window-id 或 --window-title 精确指定单个目标窗口。';
    case 'window_not_found':
    case 'app_not_found':
      return en
        ? 'Target app or window was not found. Verify the pid, bundleId, windowId, or windowTitle and ensure the window is open.'
        : '未找到目标应用或窗口，请确认 pid / bundleId / windowId / windowTitle 有效且目标窗口处于打开状态。';
    case 'helper_execution_failed':
      return en
        ? 'macOS capture helper `ui-caliper-macos-capture` is unavailable or failed to execute. Live capture requires macOS with the helper on PATH; offline mode (--capture <json>) works on any OS.'
        : '无法执行 macOS 采集助手 `ui-caliper-macos-capture`。在线采集需要在 macOS 上安装并在 PATH 中提供该助手；离线模式（--capture <json>）可在任意系统运行。';
    case 'cancelled':
      return en
        ? 'macOS capture was cancelled before completion. Retry the scan when ready, or use offline mode with --capture <json>.'
        : 'macOS 采集在完成前被取消。请在准备好后重试扫描，或改用离线模式 --capture <json>。';
    default:
      return error.message;
  }
}

/**
 * Read-only diagnostic check for macOS capture toolchain availability and permissions.
 * Safe on Linux/Windows: skips spawning the Swift helper and reports offline availability.
 */
export async function checkMacOSToolchain(): Promise<MacOSToolchainDiagnostics> {
  const hostPlatform = process.platform;
  if (hostPlatform !== 'darwin') {
    return {
      hostPlatform,
      liveCaptureSupported: false,
      offlineAnalysisAvailable: true,
      helperAvailable: false,
    };
  }

  try {
    const version = await getMacOSCaptureHelperVersion({ timeoutMs: 2_500 });
    try {
      const perms = await checkMacOSCapturePermissions({ timeoutMs: 2_500 });
      return {
        hostPlatform,
        liveCaptureSupported: true,
        offlineAnalysisAvailable: true,
        helperAvailable: true,
        helperVersion: version.schemaVersion,
        permissions: perms.permissions,
      };
    } catch (permErr) {
      return {
        hostPlatform,
        liveCaptureSupported: true,
        offlineAnalysisAvailable: true,
        helperAvailable: true,
        helperVersion: version.schemaVersion,
        error: permErr instanceof Error ? permErr.message : String(permErr),
      };
    }
  } catch (err) {
    return {
      hostPlatform,
      liveCaptureSupported: true,
      offlineAnalysisAvailable: true,
      helperAvailable: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

/**
 * End-to-end native macOS window scan runner backed by the shared platform-agnostic pipeline.
 *
 * - Offline mode (`captureJsonPath` + optional explicit `screenshotPath`): runs on any OS without Swift.
 * - Live macOS mode (`pid` / `bundleId` / `windowId`): targets a single explicit window, defaults to
 *   geometry-only (`includeScreenshot: false`), never auto-prompts permissions, and never enumerates apps.
 */
export async function scanMacOSWindow(options: MacOSScanOptions): Promise<MacOSScanOutcome> {
  if (!options || typeof options !== 'object') {
    throw new TypeError('scanMacOSWindow options must be an object');
  }
  assertNoMobileOptions(options);

  const captureJsonPath = validateOptionalNonEmptyString(options.captureJsonPath, 'captureJsonPath');
  const screenshotPath = validateOptionalNonEmptyString(options.screenshotPath, 'screenshotPath');
  const bundleId = validateOptionalNonEmptyString(options.bundleId, 'bundleId');
  const windowTitle = validateOptionalNonEmptyString(options.windowTitle, 'windowTitle');
  const binaryPath = validateOptionalNonEmptyString(options.binaryPath, 'binaryPath');

  if (options.includeScreenshot !== undefined && typeof options.includeScreenshot !== 'boolean') {
    throw new TypeError('includeScreenshot must be a boolean');
  }

  const hasOfflineInputs = captureJsonPath !== undefined || screenshotPath !== undefined;
  const hasLiveTarget =
    options.pid !== undefined || bundleId !== undefined || options.windowId !== undefined;
  const hasLiveOnlyOptions =
    hasLiveTarget ||
    windowTitle !== undefined ||
    options.includeScreenshot !== undefined ||
    options.maxDepth !== undefined ||
    options.maxNodes !== undefined ||
    binaryPath !== undefined;

  if (captureJsonPath !== undefined && hasLiveOnlyOptions) {
    throw new RangeError(
      'Cannot combine offline captureJsonPath with live macOS capture options (pid, bundleId, windowId, windowTitle, includeScreenshot, maxDepth, maxNodes, binaryPath)',
    );
  }
  if (screenshotPath !== undefined && captureJsonPath === undefined) {
    throw new RangeError('screenshotPath requires captureJsonPath in offline mode');
  }
  if (!hasOfflineInputs && !hasLiveTarget) {
    throw new MacOSCaptureAdapterError(
      'target_required',
      'Provide either captureJsonPath (offline mode) or an explicit live target (pid, bundleId, or windowId)',
    );
  }

  const frame = createPngFrame();
  let snapshot: MacOSCaptureSnapshot;
  let degraded: boolean;
  if (options.outDir) {
    await assertNoSymlinkPathPrefix(options.outDir, 'output directory');
  }
  const outDir = options.outDir ? resolve(options.outDir) : undefined;
  const resolvedLang = options.lang ?? options.analyzerOptions?.lang;
  let checkOutputPath: Awaited<ReturnType<typeof protectNativeInputs>> | undefined;
  const pinnedInputs: PinnedFileIdentity[] = [];
  let artifactErrors: readonly string[] = [];
  let pageResult: PageScanResult;

  try {
    if (captureJsonPath !== undefined) {
      snapshot = await loadMacOSOfflineSnapshot({
        ...frame.options,
        captureJsonPath: resolve(captureJsonPath),
        screenshotPath: screenshotPath ? resolve(screenshotPath) : undefined,
        parseOptions: options.parseOptions,
        geometryRectMode: options.geometryRectMode,
        maxRowsPerList: options.maxRowsPerList,
        maxAtoms: options.maxAtoms,
        redactInputValues: options.redactInputValues,
        target: options.target,
        pinnedInputs,
      });
      degraded = snapshot.macos.status === 'degraded';
    } else {
      const captureResult = await captureMacOSWindow({
        ...frame.options,
        binaryPath,
        pid: options.pid,
        bundleId,
        windowId: options.windowId,
        windowTitle,
        geometryOnly: !(options.includeScreenshot ?? false),
        maxDepth: options.maxDepth,
        maxNodes: options.maxNodes,
        timeoutMs: options.timeoutMs,
        parseOptions: options.parseOptions,
        geometryRectMode: options.geometryRectMode,
        maxRowsPerList: options.maxRowsPerList,
        maxAtoms: options.maxAtoms,
        redactInputValues: options.redactInputValues,
        target: options.target,
      });

      if (!captureResult.ok) {
        throw captureResult.error;
      }
      snapshot = captureResult.snapshot;
      degraded = captureResult.degraded;
    }

    let artifactOutDir = outDir;
    if (outDir) {
      try {
        const existing = await stat(outDir);
        if (!existing.isDirectory()) {
          artifactOutDir = undefined;
        }
      } catch (err) {
        if ((err as NodeJS.ErrnoException)?.code === 'ENOTDIR') {
          artifactOutDir = undefined;
        }
      }
    }

    checkOutputPath = outDir
      ? await protectNativeInputs([
          ...(options.protectedInputPaths ?? []),
          ...pinnedInputs,
          ...(pinnedInputs.length === 0 ? [captureJsonPath, screenshotPath] : []),
        ])
      : undefined;
    const { reportWriteErrors = [], ...analyzed } = await analyzeCaptureSnapshot(snapshot, {
      checkOutputPath,
      ...frame.options,
      analyzerOptions: options.analyzerOptions,
      spacingOptions: options.spacingOptions
        ? {
            ...options.spacingOptions,
            platform: MACOS_PLATFORM,
            unit: MACOS_UNIT,
          }
        : undefined,
      lang: resolvedLang,
      checkPillOptical: options.checkPillOptical ?? true,
      pillOpticalOptions: options.pillOpticalOptions,
      outDir: artifactOutDir,
      captureScreenshots: options.captureScreenshots ?? 'on-finding',
      captureCrops: options.captureCrops ?? true,
      cropOptions: options.cropOptions,
      showGlobalRails: options.showGlobalRails ?? true,
    });
    artifactErrors = reportWriteErrors;
    pageResult = analyzed;
  } finally {
    frame.release();
  }

  const results: PageScanResult[] = [pageResult];

  const reports = await writeNativeReports(results, outDir, resolvedLang, checkOutputPath, artifactErrors);
  return {
    results,
    snapshot,
    degraded,
    macos: snapshot.macos,
    ...reports,
  };
}

export function summarizeMacOSEvidence(outcome: MacOSScanOutcome) {
  const { macos } = outcome;
  return {
    schemaVersion: macos.schemaVersion,
    status: macos.status,
    degraded: outcome.degraded,
    capturedAt: macos.capturedAt,
    permissions: macos.permissions,
    window: {
      windowId: macos.window.windowId,
      pid: macos.window.pid,
      bundleId: macos.window.bundleId,
      appName: macos.window.appName,
      title: macos.window.title,
      isClippedByDisplay: macos.window.isClippedByDisplay,
      coordinateSpace: macos.window.coordinateSpace,
    },
    screenshot: {
      status: macos.screenshot.status,
      validated: macos.screenshotValidated,
      scaleFactor: macos.screenshot.scaleFactor,
      failureReason: macos.screenshot.failureReason,
    },
    truncation: macos.truncation,
    privacy: macos.privacy,
    clippedNodeCount: macos.clippedNodes.length,
    warnings: macos.warnings,
  };
}

export function summarizeMacOSCaptureError(
  error: MacOSCaptureAdapterError,
  lang: ReportLang = 'zh',
) {
  return {
    ok: false as const,
    platform: MACOS_PLATFORM,
    unit: MACOS_UNIT,
    error: {
      code: error.code,
      message: error.message,
      details: error.details,
      guidance: formatMacOSCaptureErrorGuidance(error, lang),
    },
    permissions: error.captureResponse?.permissions,
    warnings: error.captureResponse?.warnings ?? [],
  };
}
