import { mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  captureMacOSWindow,
  captureMacOSWindowSnapshot,
  checkMacOSCapturePermissions,
  getMacOSCaptureHelperVersion,
  type MacOSHelperExecFn,
} from '../../../src/adapters/macos/helper-client.js';
import {
  formatMacOSCaptureErrorGuidance,
  scanMacOSWindow,
  summarizeMacOSCaptureError,
  summarizeMacOSEvidence,
} from '../../../src/adapters/macos/scan.js';
import {
  MACOS_CAPTURE_SCHEMA_VERSION,
  MACOS_PLATFORM,
  MACOS_UNIT,
  MacOSCaptureAdapterError,
  type MacOSCaptureErrorCode,
} from '../../../src/adapters/macos/types.js';
import { renderSynthScene } from '../../kit/pixel-synth/index.js';
import { makeMacOSPayload } from './_helpers.js';

function makeValidRetinaPng(wPt: number, hPt: number): Buffer {
  return renderSynthScene({
    width: wPt * 2,
    height: hPt * 2,
    background: [245, 247, 250, 1],
    ssaaFactor: 1,
    boxes: [{ id: 'b', x: 80, y: 120, width: 240, height: 64, radii: 12, fill: [37, 99, 235, 1] }],
    glyphs: [],
  }).png;
}

describe('macOS helper-client subprocess boundary & error contracts', () => {
  it('validates version and permissions commands across success, non-zero exit, malformed JSON, schema mismatch, and timeout bounds', async () => {
    const okVersion: MacOSHelperExecFn = async (_bin, args) => {
      expect(args).toEqual(['version', '--compact']);
      return {
        stdout: JSON.stringify({
          schemaVersion: MACOS_CAPTURE_SCHEMA_VERSION,
          platform: MACOS_PLATFORM,
          unit: MACOS_UNIT,
        }),
        stderr: '',
        exitCode: 0,
      };
    };
    const ver = await getMacOSCaptureHelperVersion({ _execFile: okVersion, timeoutMs: 1500 });
    expect(ver).toEqual({ schemaVersion: '1.0.0', platform: 'macos', unit: 'pt' });

    await expect(
      getMacOSCaptureHelperVersion({
        _execFile: async () => ({ stdout: '', stderr: 'SIGKILL', exitCode: 137 }),
      }),
    ).rejects.toMatchObject({ code: 'helper_execution_failed' });

    await expect(
      getMacOSCaptureHelperVersion({
        _execFile: async () => ({ stdout: '{broken', stderr: '', exitCode: 0 }),
      }),
    ).rejects.toMatchObject({ code: 'invalid_payload' });

    await expect(
      getMacOSCaptureHelperVersion({
        _execFile: async () => ({
          stdout: JSON.stringify({ schemaVersion: '2.0.0', platform: 'macos', unit: 'pt' }),
          stderr: '',
          exitCode: 0,
        }),
      }),
    ).rejects.toMatchObject({ code: 'unsupported_schema_version' });

    await expect(getMacOSCaptureHelperVersion({ timeoutMs: 50 })).rejects.toThrow(RangeError);
    await expect(getMacOSCaptureHelperVersion({ timeoutMs: 60_001 })).rejects.toThrow(RangeError);

    const okPerms: MacOSHelperExecFn = async (_bin, args) => {
      expect(args).toEqual(['check-permissions', '--compact']);
      return {
        stdout: JSON.stringify({
          schemaVersion: '1.0.0',
          platform: 'macos',
          permissions: { accessibility: true, screenRecording: false },
        }),
        stderr: '',
        exitCode: 0,
      };
    };
    const perms = await checkMacOSCapturePermissions({ _execFile: okPerms });
    expect(perms.permissions).toEqual({ accessibility: true, screenRecording: false });

    await expect(
      checkMacOSCapturePermissions({
        _execFile: async () => ({ stdout: '', stderr: 'failed', exitCode: 2 }),
      }),
    ).rejects.toMatchObject({ code: 'helper_execution_failed' });

    await expect(
      checkMacOSCapturePermissions({
        _execFile: async () => ({ stdout: 'not-json', stderr: '', exitCode: 0 }),
      }),
    ).rejects.toMatchObject({ code: 'invalid_payload' });

    await expect(
      checkMacOSCapturePermissions({
        _execFile: async () => ({
          stdout: JSON.stringify({
            schemaVersion: '1.0.0',
            platform: 'macos',
            permissions: { accessibility: 'yes', screenRecording: false },
          }),
          stderr: '',
          exitCode: 0,
        }),
      }),
    ).rejects.toMatchObject({ code: 'invalid_payload' });
  });

  it('rejects empty target and invalid integer bounds before spawning helper', async () => {
    let called = false;
    const neverRun: MacOSHelperExecFn = async () => {
      called = true;
      return { stdout: '', stderr: '', exitCode: 0 };
    };
    const noTarget = await captureMacOSWindow({ _execFile: neverRun });
    expect(noTarget.ok).toBe(false);
    expect(noTarget.ok ? null : noTarget.error.code).toBe('target_required');
    expect(called).toBe(false);

    await expect(captureMacOSWindow({ pid: 0, _execFile: neverRun })).rejects.toThrow(RangeError);
    await expect(captureMacOSWindow({ windowId: 0, _execFile: neverRun })).rejects.toThrow(RangeError);
    await expect(captureMacOSWindow({ pid: 10, maxDepth: 65, _execFile: neverRun })).rejects.toThrow(RangeError);
    await expect(captureMacOSWindow({ pid: 10, maxNodes: 10_001, _execFile: neverRun })).rejects.toThrow(RangeError);
    await expect(captureMacOSWindow({ pid: 10, timeoutMs: 99, _execFile: neverRun })).rejects.toThrow(RangeError);
    await expect(captureMacOSWindowSnapshot({ _execFile: neverRun })).rejects.toMatchObject({
      code: 'target_required',
    });
  });

  it('preserves structured CaptureError codes on non-zero exit and rejects contradictory non-zero exit with status ok/degraded', async () => {
    const errorCodes: readonly MacOSCaptureErrorCode[] = [
      'ax_permission_denied',
      'window_not_found',
      'window_ambiguous',
      'cancelled',
      'timeout',
    ];
    for (const code of errorCodes) {
      const payload = {
        ...makeMacOSPayload({ pid: 555, children: [] }),
        status: 'error',
        window: null,
        root: null,
        stats: null,
        screenshot: {
          status: 'not_attempted',
          format: null,
          filePath: null,
          scaleFactor: null,
          logicalSizePt: null,
          physicalSizePx: null,
          contentRectLocalPt: null,
          failureReason: `failed:${code}`,
        },
        warnings: [{ code: 'warn_1', message: 'detail' }],
        error: { code, message: `Helper error ${code}`, details: { stage: 'capture' } },
      };
      const res = await captureMacOSWindow({
        pid: 555,
        geometryOnly: true,
        _execFile: async () => ({ stdout: JSON.stringify(payload), stderr: 'err', exitCode: 1 }),
      });
      expect(res.ok).toBe(false);
      expect(res.ok ? null : res.error.code).toBe(code);
      expect(res.ok ? null : res.warnings).toHaveLength(1);
    }

    // Empty stdout on crash/signal timeout
    const crashRes = await captureMacOSWindow({
      pid: 555,
      geometryOnly: true,
      _execFile: async () => ({ stdout: '   ', stderr: 'Terminated by SIGTERM', exitCode: 143 }),
    });
    expect(crashRes.ok).toBe(false);
    expect(crashRes.ok ? null : crashRes.error.code).toBe('helper_execution_failed');
    expect(crashRes.ok ? '' : crashRes.error.message).toContain('SIGTERM');

    // Contradictory status 'ok' or 'degraded' with non-zero exit code MUST be rejected
    for (const status of ['ok', 'degraded'] as const) {
      const payload = makeMacOSPayload({
        pid: 555,
        windowId: 777,
        status,
        children: [{ id: 'b1', role: 'AXButton', roleCategory: 'button', title: 'OK', rect: { x: 40, y: 60, w: 80, h: 28 } }],
      });
      const contra = await captureMacOSWindow({
        pid: 555,
        windowId: 777,
        geometryOnly: true,
        _execFile: async () => ({ stdout: JSON.stringify(payload), stderr: 'non-zero', exitCode: 2 }),
      });
      expect(contra.ok).toBe(false);
      expect(contra.ok ? null : contra.error.code).toBe('helper_execution_failed');
      expect(contra.ok ? null : contra.error.details).toEqual({ exitCode: '2', status });
    }
  });

  it('forwards CLI flags, reads staged temp PNG when captured, cleans up temp dir, and catches target mismatches', async () => {
    const capturedArgs: string[] = [];
    const pngBytes = makeValidRetinaPng(600, 400);
    let observedOutPath = '';

    const mockExec: MacOSHelperExecFn = async (_bin, args) => {
      capturedArgs.push(...args);
      const outIdx = args.indexOf('--screenshot-out');
      expect(outIdx).toBeGreaterThan(-1);
      observedOutPath = args[outIdx + 1];
      await writeFile(observedOutPath, pngBytes);
      const payload = makeMacOSPayload({
        width: 600,
        height: 400,
        scaleFactor: 2,
        pid: 4201,
        windowId: 9101,
        bundleId: 'dev.uicaliper.target',
        title: 'Inspector',
        screenshotStatus: 'captured',
        redactInputValues: false,
        children: [{ id: 'b1', role: 'AXButton', roleCategory: 'button', title: 'Run', rect: { x: 40, y: 60, w: 120, h: 32 } }],
      });
      return { stdout: JSON.stringify(payload), stderr: '', exitCode: 0 };
    };

    const ok = await captureMacOSWindow({
      pid: 4201,
      bundleId: 'dev.uicaliper.target',
      windowId: 9101,
      windowTitle: 'Inspector',
      maxDepth: 20,
      maxNodes: 500,
      redactInputValues: false,
      geometryOnly: false,
      _execFile: mockExec,
    });
    expect(ok.ok).toBe(true);
    expect(ok.ok ? ok.snapshot.macos.screenshotValidated : false).toBe(true);
    expect(capturedArgs).toContain('--no-redact-inputs');
    expect(capturedArgs).toContain('--max-depth');
    expect(capturedArgs).toContain('--max-nodes');
    // Temp staging file must be cleaned up in finally
    await expect(readFile(observedOutPath)).rejects.toThrow();

    // Target mismatch: requested windowTitle does not match returned window
    const mismatch = await captureMacOSWindow({
      pid: 4201,
      windowId: 9101,
      windowTitle: 'Wrong Title',
      geometryOnly: true,
      _execFile: async () => ({
        stdout: JSON.stringify(
          makeMacOSPayload({
            pid: 4201,
            windowId: 9101,
            title: 'Actual Title',
            children: [],
          }),
        ),
        stderr: '',
        exitCode: 0,
      }),
    });
    expect(mismatch.ok).toBe(false);
    expect(mismatch.ok ? null : mismatch.error.code).toBe('target_mismatch');
  });

  it('rejects helper writing oversized or invalid PNG to staged path', async () => {
    const res = await captureMacOSWindow({
      pid: 4201,
      windowId: 9101,
      geometryOnly: false,
      _execFile: async (_bin, args) => {
        const outPath = args[args.indexOf('--screenshot-out') + 1];
        await writeFile(outPath, Buffer.from('NOT_A_VALID_PNG'));
        const payload = makeMacOSPayload({
          width: 600,
          height: 400,
          pid: 4201,
          windowId: 9101,
          screenshotStatus: 'captured',
          children: [],
        });
        return { stdout: JSON.stringify(payload), stderr: '', exitCode: 0 };
      },
    });
    expect(res.ok).toBe(false);
    expect(res.ok ? null : res.error.code).toBe('invalid_screenshot_png');
  });
});

describe('macOS scan orchestration, offline report protection, and bilingual guidance', () => {
  it('validates scanMacOSWindow option mutual exclusion and rejects mobile-only options', async () => {
    await expect(scanMacOSWindow(null as never)).rejects.toThrow(TypeError);
    await expect(
      scanMacOSWindow({
        captureJsonPath: '/tmp/a.json',
        analyzerOptions: { minTouchTargetPx: 44 } as never,
      }),
    ).rejects.toThrow(RangeError);
    await expect(
      scanMacOSWindow({
        captureJsonPath: '/tmp/a.json',
        spacingOptions: { safeAreaInsets: { top: 20 } } as never,
      }),
    ).rejects.toThrow(RangeError);
    await expect(
      scanMacOSWindow({
        captureJsonPath: '/tmp/a.json',
        pid: 123,
      }),
    ).rejects.toThrow(RangeError);
    await expect(
      scanMacOSWindow({
        screenshotPath: '/tmp/a.png',
      }),
    ).rejects.toThrow(RangeError);
    await expect(
      scanMacOSWindow({
        pid: 123,
        includeScreenshot: 'yes' as never,
      }),
    ).rejects.toThrow(TypeError);
    await expect(scanMacOSWindow({})).rejects.toMatchObject({ code: 'target_required' });
  });

  it('runs end-to-end offline scanMacOSWindow with JSON+PNG, emits reports, summarizes evidence, and blocks symlink outDir', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'w4-mac-scan-'));
    try {
      const jsonPath = join(dir, 'capture.json');
      const pngPath = join(dir, 'capture.png');
      const outDir = join(dir, 'out');
      const symOut = join(dir, 'sym-out');
      await symlink(dir, symOut);

      const payload = makeMacOSPayload({
        width: 600,
        height: 400,
        scaleFactor: 2,
        status: 'ok',
        screenshotStatus: 'captured',
        children: [
          { id: 'c-btn-1', role: 'AXButton', roleCategory: 'button', title: 'Save', rect: { x: 40, y: 60, w: 120, h: 32 } },
          { id: 'c-btn-2', role: 'AXButton', roleCategory: 'button', title: 'Cancel', rect: { x: 180, y: 60, w: 120, h: 32 } },
        ],
      });
      await writeFile(jsonPath, JSON.stringify(payload), 'utf8');
      await writeFile(pngPath, makeValidRetinaPng(600, 400));

      await expect(
        scanMacOSWindow({ captureJsonPath: jsonPath, outDir: symOut }),
      ).rejects.toThrow(/symlink/i);

      const outcome = await scanMacOSWindow({
        captureJsonPath: jsonPath,
        screenshotPath: pngPath,
        outDir,
        captureScreenshots: 'always',
        lang: 'en',
      });
      expect(outcome.degraded).toBe(false);
      expect(outcome.results).toHaveLength(1);
      expect(outcome.snapshot.macos.screenshotValidated).toBe(true);
      expect(outcome.reportJsonPath).toBe(join(outDir, 'report.json'));
      expect(outcome.reportHtmlPath).toBe(join(outDir, 'report.html'));

      const summary = summarizeMacOSEvidence(outcome);
      expect(summary.schemaVersion).toBe('1.0.0');
      expect(summary.window.windowId).toBe(9101);
      expect(summary.screenshot.validated).toBe(true);
      expect(summary.clippedNodeCount).toBe(0);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('formats bilingual zh/en remediation guidance and structured error summaries for every error code', () => {
    const codes: readonly MacOSCaptureErrorCode[] = [
      'ax_permission_denied',
      'target_required',
      'window_ambiguous',
      'window_not_found',
      'app_not_found',
      'cancelled',
      'internal_error',
    ];
    for (const code of codes) {
      const err = new MacOSCaptureAdapterError(code, `Raw msg for ${code}`, { details: { k: 'v' } });
      const zh = formatMacOSCaptureErrorGuidance(err, 'zh');
      const en = formatMacOSCaptureErrorGuidance(err, 'en');
      expect(zh.length).toBeGreaterThan(5);
      expect(en.length).toBeGreaterThan(5);
      const summary = summarizeMacOSCaptureError(err, 'en');
      expect(summary.ok).toBe(false);
      expect(summary.platform).toBe('macos');
      expect(summary.unit).toBe('pt');
      expect(summary.error.code).toBe(code);
      expect(summary.error.guidance).toBe(en);
    }

    const helperErr = new MacOSCaptureAdapterError('helper_execution_failed', 'missing helper');
    expect(formatMacOSCaptureErrorGuidance(helperErr, 'zh')).toContain('ui-caliper-macos-capture');
    expect(formatMacOSCaptureErrorGuidance(helperErr, 'en')).toContain('ui-caliper-macos-capture');
  });
});
