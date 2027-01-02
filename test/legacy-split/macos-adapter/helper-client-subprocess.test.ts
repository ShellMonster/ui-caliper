import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  adaptMacOSCaptureResponse,
  captureMacOSWindow,
  checkMacOSCapturePermissions,
  getMacOSCaptureHelperVersion,
  MACOS_CAPTURE_SCHEMA_VERSION,
  parseMacOSCaptureResponse,
} from '../../../src/adapters/macos/index.js';

const FIXTURE_DIR = resolve(process.cwd(), 'test/fixtures/macos-capture');

async function readFixtureText(name: string): Promise<string> {
  return readFile(join(FIXTURE_DIR, name), 'utf8');
}

describe('macOS capture helper client — subprocess boundary', () => {
  it('requires an explicit target before spawning the helper', async () => {
    let spawned = false;
    const result = await captureMacOSWindow({
      _execFile: async () => {
        spawned = true;
        return { stdout: '', stderr: '', exitCode: 0 };
      },
    });
    expect(spawned).toBe(false);
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error('expected target_required failure');
    expect(result.error.code).toBe('target_required');
  });

  it('parses version, check-permissions, and structured non-zero error responses', async () => {
    const ver = await getMacOSCaptureHelperVersion({
      _execFile: async () => ({
        stdout: '{"platform":"macos","schemaVersion":"1.0.0","unit":"pt"}',
        stderr: '',
        exitCode: 0,
      }),
    });
    expect(ver).toEqual({ schemaVersion: '1.0.0', platform: 'macos', unit: 'pt' });

    const perms = await checkMacOSCapturePermissions({
      _execFile: async () => ({
        stdout:
          '{"permissions":{"accessibility":true,"screenRecording":false},"platform":"macos","schemaVersion":"1.0.0"}',
        stderr: '',
        exitCode: 0,
      }),
    });
    expect(perms.permissions).toEqual({ accessibility: true, screenRecording: false });

    const deniedJson = await readFixtureText('ax-permission-denied-error.json');
    const denied = await captureMacOSWindow({
      pid: 8888,
      geometryOnly: true,
      _execFile: async () => ({ stdout: deniedJson, stderr: '', exitCode: 3 }),
    });
    expect(denied.ok).toBe(false);
    if (denied.ok) throw new Error('expected ax_permission_denied failure');
    expect(denied.error.code).toBe('ax_permission_denied');
    expect(denied.permissions).toEqual({ accessibility: false, screenRecording: false });
  });

  it('rejects target mismatches and non-zero exit codes with ok/degraded JSON while preserving valid degraded captures', async () => {
    const retinaJson = await readFixtureText('retina-window-full.json');
    const degradedJson = await readFixtureText('permission-degraded-geometry-only.json');

    const wrongTarget = await captureMacOSWindow({
      pid: 999,
      windowId: 42,
      geometryOnly: true,
      _execFile: async () => ({ stdout: retinaJson, stderr: '', exitCode: 0 }),
    });
    expect(wrongTarget.ok).toBe(false);
    if (wrongTarget.ok) throw new Error('expected pid_window_mismatch failure');
    expect(wrongTarget.error.code).toBe('pid_window_mismatch');

    const wrongBundle = await captureMacOSWindow({
      bundleId: 'com.other.app',
      geometryOnly: true,
      _execFile: async () => ({ stdout: retinaJson, stderr: '', exitCode: 0 }),
    });
    expect(wrongBundle.ok).toBe(false);
    if (wrongBundle.ok) throw new Error('expected bundle target_mismatch failure');
    expect(wrongBundle.error.code).toBe('target_mismatch');

    const wrongTitle = await captureMacOSWindow({
      pid: 8888,
      windowTitle: 'Different Window',
      geometryOnly: true,
      _execFile: async () => ({ stdout: retinaJson, stderr: '', exitCode: 0 }),
    });
    expect(wrongTitle.ok).toBe(false);
    if (wrongTitle.ok) throw new Error('expected title target_mismatch failure');
    expect(wrongTitle.error.code).toBe('target_mismatch');

    const nonZeroOk = await captureMacOSWindow({
      pid: 8888,
      windowId: 9001,
      geometryOnly: true,
      _execFile: async () => ({ stdout: retinaJson, stderr: 'helper crashed after flush', exitCode: 7 }),
    });
    expect(nonZeroOk.ok).toBe(false);
    if (nonZeroOk.ok) throw new Error('expected helper_execution_failed failure');
    expect(nonZeroOk.error.code).toBe('helper_execution_failed');

    const validDegraded = await captureMacOSWindow({
      pid: 8888,
      windowId: 9001,
      bundleId: 'dev.uic.synthetic-fixture',
      geometryOnly: true,
      _execFile: async () => ({ stdout: degradedJson, stderr: '', exitCode: 0 }),
    });
    expect(validDegraded.ok).toBe(true);
    if (!validDegraded.ok) throw new Error('expected valid degraded capture to succeed');
    expect(validDegraded.degraded).toBe(true);
    expect(validDegraded.snapshot.macos.screenshot.status).toBe('permission_denied');
  });

  it('parses and surfaces structured Swift cancelled error responses instead of invalid_payload', async () => {
    const cancelledPayload = JSON.stringify({
      schemaVersion: MACOS_CAPTURE_SCHEMA_VERSION,
      platform: 'macos',
      unit: 'pt',
      capturedAt: '2026-12-14T00:00:00Z',
      status: 'error',
      request: {
        pid: 8888,
        bundleId: null,
        windowId: null,
        windowTitle: null,
        geometryOnly: true,
        screenshotOutPath: null,
        maxDepth: 24,
        maxNodes: 2000,
        timeoutMs: 10000,
        redactInputValues: true,
      },
      permissions: { accessibility: true, screenRecording: false },
      displays: [],
      window: null,
      screenshot: {
        status: 'not_attempted',
        filePath: null,
        pixelSize: null,
        scaleFactor: null,
        failureReason: null,
      },
      tree: null,
      warnings: [{ code: 'caller_cancelled', message: 'Task cancelled prior to commit' }],
      error: {
        code: 'cancelled',
        message: 'Capture cancelled by caller before atomic commit',
        details: { stage: 'commit' },
      },
    });

    const parsed = parseMacOSCaptureResponse(cancelledPayload);
    expect(parsed.status).toBe('error');
    expect(parsed.error).toBeDefined();
    expect(parsed.error!.code).toBe('cancelled');
    expect(parsed.error!.details).toEqual({ stage: 'commit' });

    const adapted = adaptMacOSCaptureResponse(cancelledPayload);
    expect(adapted.ok).toBe(false);
    if (adapted.ok) throw new Error('expected cancelled failure');
    expect(adapted.error.code).toBe('cancelled');
    expect(adapted.error.code).not.toBe('invalid_payload');
    expect(adapted.error.details).toEqual({ stage: 'commit' });
    expect(adapted.warnings).toHaveLength(1);

    const live = await captureMacOSWindow({
      pid: 8888,
      geometryOnly: true,
      _execFile: async () => ({ stdout: cancelledPayload, stderr: '', exitCode: 5 }),
    });
    expect(live.ok).toBe(false);
    if (live.ok) throw new Error('expected live cancelled failure');
    expect(live.error.code).toBe('cancelled');
    expect(live.error.code).not.toBe('invalid_payload');
    expect(live.error.details).toEqual({ stage: 'commit' });
    expect(live.permissions).toEqual({ accessibility: true, screenRecording: false });
    expect(live.warnings).toHaveLength(1);
  });
});
