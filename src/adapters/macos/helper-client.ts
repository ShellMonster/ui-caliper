import { execFile } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { MAX_PNG_INPUT_BYTES } from '../../core/png-codec.js';
import { readBoundedRegularFile } from '../../runtime/safe-fs.js';
import { buildMacOSSnapshot } from './mapper/snapshot.js';
import { parseMacOSCaptureResponse } from './protocol/parse.js';
import { validateMacOSTargetEvidence } from './protocol/target.js';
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
  type MacOSHelperPermissionsResponse,
  type MacOSHelperVersionResponse,
  type MacOSParseProtocolOptions,
} from './types.js';

const execFileAsync = promisify(execFile);

export type MacOSHelperExecFn = (
  binaryPath: string,
  args: readonly string[],
  timeoutMs: number,
) => Promise<{ readonly stdout: string; readonly stderr: string; readonly exitCode: number }>;

export interface MacOSHelperClientOptions {
  /** Path to compiled `ui-caliper-macos-capture` binary. Default: `'ui-caliper-macos-capture'`. */
  readonly binaryPath?: string;
  /** Subprocess timeout in ms (100..60000). Default: 10000. */
  readonly timeoutMs?: number;
  /** Optional hook for deterministic unit testing without spawning a real OS process. */
  readonly _execFile?: MacOSHelperExecFn;
}

export interface MacOSLiveCaptureOptions
  extends MacOSHelperClientOptions,
    Omit<MacOSAdaptOptions, 'screenshotPng'> {
  readonly pid?: number;
  readonly bundleId?: string;
  readonly windowId?: number;
  readonly windowTitle?: string;
  /** Skip ScreenCaptureKit and capture AX geometry only. Default: `false`. */
  readonly geometryOnly?: boolean;
  /** Bounded AX depth forwarded to helper (1..64). */
  readonly maxDepth?: number;
  /** Bounded AX node cap forwarded to helper (1..10000). */
  readonly maxNodes?: number;
  /** Protocol parser bounds. */
  readonly parseOptions?: MacOSParseProtocolOptions;
}

function validateBoundInt(
  name: string,
  value: number | undefined,
  min: number,
  max: number,
): number | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
    throw new RangeError(`${name} must be an integer in [${min}, ${max}], got ${String(value)}`);
  }
  return value;
}

async function defaultExecHelper(
  binaryPath: string,
  args: readonly string[],
  timeoutMs: number,
): Promise<{ readonly stdout: string; readonly stderr: string; readonly exitCode: number }> {
  try {
    const { stdout, stderr } = await execFileAsync(binaryPath, [...args], {
      timeout: timeoutMs,
      maxBuffer: MAX_MACOS_CAPTURE_BYTES,
      encoding: 'utf8',
    });
    return { stdout, stderr, exitCode: 0 };
  } catch (err) {
    const execErr = err as {
      readonly stdout?: string | Buffer;
      readonly stderr?: string | Buffer;
      readonly code?: number | string;
    };
    if (typeof execErr.code === 'number') {
      const stdout =
        typeof execErr.stdout === 'string'
          ? execErr.stdout
          : Buffer.isBuffer(execErr.stdout)
            ? execErr.stdout.toString('utf8')
            : '';
      const stderr =
        typeof execErr.stderr === 'string'
          ? execErr.stderr
          : Buffer.isBuffer(execErr.stderr)
            ? execErr.stderr.toString('utf8')
            : '';
      return { stdout, stderr, exitCode: execErr.code };
    }
    throw new MacOSCaptureAdapterError(
      'helper_execution_failed',
      `Failed to execute macOS capture helper "${binaryPath}": ${err instanceof Error ? err.message : String(err)}`,
      { cause: err },
    );
  }
}

/**
 * Queries `ui-caliper-macos-capture version --compact` without touching any window or OS permission.
 */
export async function getMacOSCaptureHelperVersion(
  options: MacOSHelperClientOptions = {},
): Promise<MacOSHelperVersionResponse> {
  const binaryPath = options.binaryPath ?? 'ui-caliper-macos-capture';
  const timeoutMs = validateBoundInt('timeoutMs', options.timeoutMs, 100, 60_000) ?? 5_000;
  const run = options._execFile ?? defaultExecHelper;

  const { stdout, stderr, exitCode } = await run(binaryPath, ['version', '--compact'], timeoutMs);
  if (exitCode !== 0) {
    throw new MacOSCaptureAdapterError(
      'helper_execution_failed',
      `macOS capture helper version exited with code ${exitCode}${stderr.trim() ? `: ${stderr.trim()}` : ''}`,
    );
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(stdout);
  } catch (err) {
    throw new MacOSCaptureAdapterError(
      'invalid_payload',
      'Malformed JSON from macOS capture helper version command',
      { cause: err },
    );
  }

  if (
    typeof parsed !== 'object' ||
    parsed === null ||
    (parsed as Record<string, unknown>).schemaVersion !== MACOS_CAPTURE_SCHEMA_VERSION ||
    (parsed as Record<string, unknown>).platform !== MACOS_PLATFORM ||
    (parsed as Record<string, unknown>).unit !== MACOS_UNIT
  ) {
    throw new MacOSCaptureAdapterError(
      'unsupported_schema_version',
      `Unexpected macOS capture helper version response: ${stdout.trim().slice(0, 200)}`,
    );
  }

  return {
    schemaVersion: MACOS_CAPTURE_SCHEMA_VERSION,
    platform: MACOS_PLATFORM,
    unit: MACOS_UNIT,
  };
}

/**
 * Queries `ui-caliper-macos-capture check-permissions --compact`.
 * Strictly read-only: never prompts or mutates Accessibility or Screen Recording permissions.
 */
export async function checkMacOSCapturePermissions(
  options: MacOSHelperClientOptions = {},
): Promise<MacOSHelperPermissionsResponse> {
  const binaryPath = options.binaryPath ?? 'ui-caliper-macos-capture';
  const timeoutMs = validateBoundInt('timeoutMs', options.timeoutMs, 100, 60_000) ?? 5_000;
  const run = options._execFile ?? defaultExecHelper;

  const { stdout, stderr, exitCode } = await run(
    binaryPath,
    ['check-permissions', '--compact'],
    timeoutMs,
  );
  if (exitCode !== 0) {
    throw new MacOSCaptureAdapterError(
      'helper_execution_failed',
      `macOS capture helper check-permissions exited with code ${exitCode}${stderr.trim() ? `: ${stderr.trim()}` : ''}`,
    );
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(stdout);
  } catch (err) {
    throw new MacOSCaptureAdapterError(
      'invalid_payload',
      'Malformed JSON from macOS capture helper check-permissions command',
      { cause: err },
    );
  }

  const obj = parsed as Record<string, unknown> | null;
  const perms = obj?.permissions as Record<string, unknown> | undefined;
  if (
    !obj ||
    obj.schemaVersion !== MACOS_CAPTURE_SCHEMA_VERSION ||
    obj.platform !== MACOS_PLATFORM ||
    !perms ||
    typeof perms.accessibility !== 'boolean' ||
    typeof perms.screenRecording !== 'boolean'
  ) {
    throw new MacOSCaptureAdapterError(
      'invalid_payload',
      'Invalid macOS capture helper check-permissions payload',
    );
  }

  return {
    schemaVersion: MACOS_CAPTURE_SCHEMA_VERSION,
    platform: MACOS_PLATFORM,
    permissions: {
      accessibility: perms.accessibility,
      screenRecording: perms.screenRecording,
    },
  };
}

/**
 * Captures a single explicitly targeted macOS window via `ui-caliper-macos-capture`.
 * Requires at least one of `pid`, `bundleId`, or `windowId`.
 * Returns a discriminated `MacOSAdaptResult` preserving structured errors, permissions, and warnings.
 */
export async function captureMacOSWindow(
  options: MacOSLiveCaptureOptions,
): Promise<MacOSAdaptResult> {
  const pid = validateBoundInt('pid', options.pid, 1, 2_147_483_647);
  const windowId = validateBoundInt('windowId', options.windowId, 1, 4_294_967_295);
  const bundleId = options.bundleId?.trim() || undefined;
  const windowTitle = options.windowTitle?.trim() || undefined;

  if (pid === undefined && bundleId === undefined && windowId === undefined) {
    return {
      ok: false,
      error: new MacOSCaptureAdapterError(
        'target_required',
        'At least one explicit target (pid, bundleId, or windowId) is required for macOS capture',
      ),
      warnings: [],
    };
  }

  const binaryPath = options.binaryPath ?? 'ui-caliper-macos-capture';
  const timeoutMs = validateBoundInt('timeoutMs', options.timeoutMs, 100, 60_000) ?? 10_000;
  const maxDepth = validateBoundInt('maxDepth', options.maxDepth, 1, 64);
  const maxNodes = validateBoundInt('maxNodes', options.maxNodes, 1, 10_000);
  const geometryOnly = options.geometryOnly ?? false;
  const redactInputValues = options.redactInputValues ?? true;
  const run = options._execFile ?? defaultExecHelper;

  let tempDir: string | undefined;
  let ownedTempPngPath: string | undefined;

  try {
    const args: string[] = ['capture', '--compact', '--timeout-ms', String(timeoutMs)];
    if (pid !== undefined) args.push('--pid', String(pid));
    if (bundleId !== undefined) args.push('--bundle-id', bundleId);
    if (windowId !== undefined) args.push('--window-id', String(windowId));
    if (windowTitle !== undefined) args.push('--window-title', windowTitle);
    if (maxDepth !== undefined) args.push('--max-depth', String(maxDepth));
    if (maxNodes !== undefined) args.push('--max-nodes', String(maxNodes));
    if (!redactInputValues) args.push('--no-redact-inputs');

    if (geometryOnly) {
      args.push('--geometry-only');
    } else {
      tempDir = await mkdtemp(join(tmpdir(), 'ui-caliper-macos-'));
      ownedTempPngPath = join(tempDir, 'window.png');
      args.push('--screenshot-out', ownedTempPngPath);
    }

    const { stdout, stderr, exitCode } = await run(binaryPath, args, timeoutMs + 2_000);
    if (!stdout.trim()) {
      return {
        ok: false,
        error: new MacOSCaptureAdapterError(
          'helper_execution_failed',
          `macOS capture helper exited with code ${exitCode} and empty stdout${stderr.trim() ? `: ${stderr.trim()}` : ''}`,
        ),
        warnings: [],
      };
    }

    const response: MacOSCaptureResponse = parseMacOSCaptureResponse(stdout, {
      ...options.parseOptions,
      redactInputValues,
    });

    if (response.status === 'error') {
      const err = new MacOSCaptureAdapterError(
        response.error?.code ?? 'capture_error_response',
        response.error?.message ?? `macOS capture helper failed (exit ${exitCode})`,
        {
          details: response.error?.details ?? undefined,
          captureResponse: response,
        },
      );
      return {
        ok: false,
        error: err,
        response,
        permissions: response.permissions,
        warnings: response.warnings,
      };
    }

    if (exitCode !== 0) {
      const err = new MacOSCaptureAdapterError(
        'helper_execution_failed',
        `macOS capture helper exited with non-zero code ${exitCode} despite status "${response.status}"${stderr.trim() ? `: ${stderr.trim()}` : ''}`,
        {
          details: {
            exitCode: String(exitCode),
            status: response.status,
          },
          captureResponse: response,
        },
      );
      return {
        ok: false,
        error: err,
        response,
        permissions: response.permissions,
        warnings: response.warnings,
      };
    }

    if (response.window) {
      validateMacOSTargetEvidence(
        { pid, windowId, bundleId, windowTitle },
        response.window,
        response.request,
        response,
      );
    }

    let screenshotPng: Buffer | undefined;
    if (ownedTempPngPath && response.screenshot.status === 'captured') {
      try {
        const readRes = await readBoundedRegularFile(ownedTempPngPath, {
          maxBytes: MAX_PNG_INPUT_BYTES,
          label: 'Captured macOS PNG',
        });
        screenshotPng = readRes.buffer;
      } catch (err) {
        if (err instanceof RangeError || err instanceof TypeError) {
          throw new MacOSCaptureAdapterError('invalid_screenshot_png', err.message, {
            captureResponse: response,
          });
        }
        throw err;
      }
    }

    const snapshot = buildMacOSSnapshot(response, {
      ...options,
      screenshotPng,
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
            'helper_execution_failed',
            err instanceof Error ? err.message : String(err),
            { cause: err },
          );
    return {
      ok: false,
      error: adapterErr,
      response: adapterErr.captureResponse,
      permissions: adapterErr.captureResponse?.permissions,
      warnings: adapterErr.captureResponse?.warnings ?? [],
    };
  } finally {
    if (tempDir) {
      await rm(tempDir, { recursive: true, force: true }).catch(() => {});
    }
  }
}

/**
 * Throwing convenience wrapper around `captureMacOSWindow`.
 */
export async function captureMacOSWindowSnapshot(
  options: MacOSLiveCaptureOptions,
): Promise<MacOSCaptureSnapshot> {
  const result = await captureMacOSWindow(options);
  if (!result.ok) {
    throw result.error;
  }
  return result.snapshot;
}
