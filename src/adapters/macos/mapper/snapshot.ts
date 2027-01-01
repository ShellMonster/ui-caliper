import { resolve } from 'node:path';
import { framePixels, MAX_PNG_INPUT_BYTES } from '../../../core/png-codec.js';
import type { DeviceInfo } from '../../../core/types/base.js';
import type { PerfStats } from '../../../core/types/l0/metrics.js';
import type { PinnedFileIdentity } from '../../../runtime/safe-fs.js';
import { readBoundedFileWithIdentity } from '../../native-xml-scanner.js';
import { redactMacOSAXNodeTree } from '../protocol/ax.js';
import { parseMacOSCaptureResponse } from '../protocol/parse.js';
import {
  MACOS_CAPTURE_SCHEMA_VERSION,
  MACOS_PLATFORM,
  MACOS_UNIT,
  MAX_MACOS_CAPTURE_BYTES,
  MacOSCaptureAdapterError,
  type MacOSAdaptOptions,
  type MacOSAdaptResult,
  type MacOSCaptureResponse,
  type MacOSCaptureSnapshot,
  type MacOSOfflineLoadOptions,
} from '../types.js';
import { extractMacOSAtoms } from './atoms.js';
import {
  validateExplicitMacOSScreenshotPng,
  validateScreenshotMetadataAgainstWindow,
  type ValidatedMacOSScreenshot,
} from './png.js';

/**
 * Converts a validated Protocol 1.0.0 `MacOSCaptureResponse` into a single-window `MacOSCaptureSnapshot`.
 */
export function buildMacOSSnapshot(
  response: MacOSCaptureResponse,
  options: MacOSAdaptOptions = {},
): MacOSCaptureSnapshot {
  const redactInputValues = options.redactInputValues ?? true;
  const sanitizedForError = (): MacOSCaptureResponse => {
    if (!response.root) return response;
    const { node } = redactMacOSAXNodeTree(response.root, redactInputValues);
    return node === response.root ? response : { ...response, root: node };
  };

  if (response.status === 'error') {
    const err = response.error;
    throw new MacOSCaptureAdapterError(
      err?.code ?? 'capture_error_response',
      err?.message ?? 'macOS capture helper returned error status',
      {
        details: err?.details ?? undefined,
        captureResponse: sanitizedForError(),
      },
    );
  }

  if (!response.window || !response.root || !response.stats) {
    throw new MacOSCaptureAdapterError(
      'invalid_payload',
      `macOS capture response with status "${response.status}" is missing window, root, or stats`,
      { captureResponse: sanitizedForError() },
    );
  }

  const window = response.window;
  const stats = response.stats;

  let validatedPng: ValidatedMacOSScreenshot | undefined;
  if (options.screenshotPng !== undefined) {
    validatedPng = validateExplicitMacOSScreenshotPng(options.screenshotPng, response);
    framePixels(options)?.set(options.screenshotPng, validatedPng.decoded);
  } else {
    validateScreenshotMetadataAgainstWindow(response, window);
  }

  const extracted = extractMacOSAtoms(response, options);

  const scaleFactor =
    validatedPng?.scaleFactor ??
    response.screenshot.scaleFactor ??
    window.coordinateSpace.scaleFactor ??
    response.display?.backingScaleFactor ??
    1;

  const screenSizePx =
    validatedPng?.screenSizePx ??
    (response.screenshot.physicalSizePx
      ? {
          width: response.screenshot.physicalSizePx.width,
          height: response.screenshot.physicalSizePx.height,
        }
      : undefined);

  const viewportWidth = Math.round(window.frameLocalPt.width);
  const viewportHeight = Math.round(window.frameLocalPt.height);
  const windowLabel =
    window.title.trim() || window.appName?.trim() || `Window ${window.windowId}`;

  const target =
    options.target ??
    `macos://${window.bundleId ?? `pid-${window.pid}`}/window/${window.windowId}`;

  const screenshotError =
    response.screenshot.failureReason ??
    (response.status === 'degraded'
      ? `Screenshot unavailable (${response.screenshot.status})`
      : undefined);

  const deviceInfo: DeviceInfo = {
    id: `${window.pid}:${window.windowId}`,
    name: window.appName ?? window.bundleId ?? undefined,
    ...(window.bundleId ? { bundleId: window.bundleId } : {}),
    ...(window.appName ? { appName: window.appName } : {}),
    driver: 'macos-ax-screencapturekit',
    ...(screenshotError ? { screenshotError } : {}),
  };

  const prunedSubtrees =
    stats.prunedHiddenCount +
    stats.prunedOffscreenCount +
    stats.prunedDepthCount +
    stats.prunedNodeCapCount;

  const perfStats: Partial<PerfStats> = {
    domNodesVisited: stats.nodesVisited,
    samplingTruncated:
      stats.truncated || extracted.adapterAtomsTruncated || extracted.rowsTruncated,
    prunedSubtrees,
    ...(extracted.virtualItemsSampled > 0
      ? { virtualItemsSampled: extracted.virtualItemsSampled }
      : {}),
    atomsExtracted: extracted.atoms.length,
    extractTimeMs: stats.elapsedMs,
  };

  return {
    platform: MACOS_PLATFORM,
    unit: MACOS_UNIT,
    scaleFactor,
    ...(screenSizePx ? { screenSizePx } : {}),
    target,
    title: windowLabel,
    viewport: {
      id: `macos-window-${window.windowId}`,
      label: `${windowLabel} (${viewportWidth}×${viewportHeight}pt)`,
      width: viewportWidth,
      height: viewportHeight,
    },
    atoms: extracted.atoms,
    ...(extracted.typographySamples.length > 0 ? { typographySamples: extracted.typographySamples } : {}),
    ...(extracted.typographyTruncated ? { typographyTruncated: true } : {}),
    ...(extracted.pageMeta.hasDockedSidebar ||
    extracted.pageMeta.containerOverflows ||
    extracted.pageMeta.separatorRects
      ? { pageMeta: extracted.pageMeta }
      : {}),
    ...(validatedPng ? { rawScreenshotPng: options.screenshotPng } : {}),
    stats: perfStats,
    ...(window.bundleId?.trim() || window.appName?.trim()
      ? { appId: window.bundleId?.trim() || window.appName?.trim() }
      : {}),
    deviceInfo,
    macos: {
      schemaVersion: MACOS_CAPTURE_SCHEMA_VERSION,
      status: response.status,
      capturedAt: response.capturedAt,
      permissions: response.permissions,
      display: response.display,
      displays: response.displays,
      window,
      screenshot: response.screenshot,
      screenshotValidated: Boolean(validatedPng),
      truncation: {
        truncated: stats.truncated,
        ...(stats.truncationReason ? { reason: stats.truncationReason } : {}),
        nodesVisited: stats.nodesVisited,
        nodesEmitted: stats.nodesEmitted,
        prunedHiddenCount: stats.prunedHiddenCount,
        prunedOffscreenCount: stats.prunedOffscreenCount,
        prunedDepthCount: stats.prunedDepthCount,
        prunedNodeCapCount: stats.prunedNodeCapCount,
        maxDepthReached: stats.maxDepthReached,
        adapterAtomsTruncated: extracted.adapterAtomsTruncated,
      },
      privacy: {
        redactInputValuesRequested: response.request.redactInputValues,
        redactedValueCount: stats.redactedValueCount,
        adapterRedactedNodeCount: extracted.adapterRedactedNodeCount,
      },
      clippedNodes: extracted.clippedNodes,
      warnings: response.warnings,
    },
  };
}

/**
 * Non-throwing convenience wrapper for SDK / CLI / MCP callers.
 */
export function adaptMacOSCaptureResponse(
  input: string | Buffer | MacOSCaptureResponse | unknown,
  options: MacOSAdaptOptions & {
    readonly parseOptions?: {
      readonly maxBytes?: number;
      readonly maxDepth?: number;
      readonly maxNodes?: number;
      readonly redactInputValues?: boolean;
    };
  } = {},
): MacOSAdaptResult {
  const redactInputValues =
    options.redactInputValues ?? options.parseOptions?.redactInputValues ?? true;
  let response: MacOSCaptureResponse | undefined;
  try {
    response = parseMacOSCaptureResponse(input, {
      ...options.parseOptions,
      redactInputValues,
    });
    const snapshot = buildMacOSSnapshot(response, {
      ...options,
      redactInputValues,
    });
    return {
      ok: true,
      degraded: response.status === 'degraded',
      snapshot,
      response,
    };
  } catch (err) {
    const adapterErr =
      err instanceof MacOSCaptureAdapterError
        ? err
        : new MacOSCaptureAdapterError(
            'invalid_payload',
            err instanceof Error ? err.message : String(err),
            { captureResponse: response, cause: err },
          );
    return {
      ok: false,
      error: adapterErr,
      response: adapterErr.captureResponse ?? response,
      permissions: (adapterErr.captureResponse ?? response)?.permissions,
      warnings: (adapterErr.captureResponse ?? response)?.warnings ?? [],
    };
  }
}

/**
 * Offline macOS snapshot loader.
 * Reads `captureJsonPath` (bounded to 20MB) and ONLY reads `screenshotPath` when explicitly supplied by the caller.
 * `screenshot.filePath` embedded inside the JSON is treated as untrusted metadata and is never opened.
 */
export async function loadMacOSOfflineSnapshot(
  options: MacOSOfflineLoadOptions & { readonly pinnedInputs?: PinnedFileIdentity[] },
): Promise<MacOSCaptureSnapshot> {
  const jsonPath = resolve(options.captureJsonPath);
  const maxBytes = options.parseOptions?.maxBytes ?? MAX_MACOS_CAPTURE_BYTES;
  let rawJson: string;
  try {
    const jsonRead = await readBoundedFileWithIdentity(
      jsonPath,
      maxBytes,
      'macOS capture JSON file',
      { allowEmpty: true },
    );
    options.pinnedInputs?.push(jsonRead.pinned);
    rawJson = jsonRead.buffer.toString('utf8');
  } catch (err) {
    if (err instanceof RangeError) {
      throw new MacOSCaptureAdapterError('payload_too_large', err.message);
    }
    throw err;
  }
  const redactInputValues =
    options.redactInputValues ?? options.parseOptions?.redactInputValues ?? true;
  const response = parseMacOSCaptureResponse(rawJson, {
    ...options.parseOptions,
    redactInputValues,
  });

  let screenshotPng: Buffer | undefined;
  if (options.screenshotPath !== undefined) {
    const pngPath = resolve(options.screenshotPath);
    try {
      const pngRead = await readBoundedFileWithIdentity(
        pngPath,
        MAX_PNG_INPUT_BYTES,
        'Explicit screenshot PNG file',
      );
      options.pinnedInputs?.push(pngRead.pinned);
      screenshotPng = pngRead.buffer;
    } catch (err) {
      if (err instanceof RangeError) {
        throw new MacOSCaptureAdapterError('invalid_screenshot_png', err.message);
      }
      throw err;
    }
  }

  return buildMacOSSnapshot(response, {
    ...options,
    screenshotPng,
  });
}
