import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

const mockCaptureMacOSWindow = vi.hoisted(() => vi.fn());
const mockCheckMacOSCapturePermissions = vi.hoisted(() => vi.fn());
const mockGetMacOSCaptureHelperVersion = vi.hoisted(() => vi.fn());

vi.mock('../src/adapters/macos/helper-client.js', async () => {
  const actual = await vi.importActual<typeof import('../src/adapters/macos/helper-client.js')>(
    '../src/adapters/macos/helper-client.js',
  );
  return {
    ...actual,
    captureMacOSWindow: mockCaptureMacOSWindow,
    checkMacOSCapturePermissions: mockCheckMacOSCapturePermissions,
    getMacOSCaptureHelperVersion: mockGetMacOSCaptureHelperVersion,
  };
});

import * as pkg from '../src/index.js';
import {
  MacOSCaptureAdapterError,
  adaptMacOSCaptureResponse,
  buildMacOSSnapshot,
  parseMacOSCaptureResponse,
} from '../src/adapters/macos/index.js';
import {
  checkMacOSToolchain,
  formatMacOSCaptureErrorGuidance,
  scanMacOSWindow,
} from '../src/adapters/macos/scan.js';
import { createPixelImage, encodePng } from '../src/core/png-codec.js';
import { runDoctor } from '../src/interfaces/mcp/doctor.js';
import { handleMcpJsonRpc } from '../src/interfaces/mcp/handlers.js';

const FIXTURE_DIR = resolve(process.cwd(), 'test/fixtures/macos-capture');

function fixturePath(name: string): string {
  return join(FIXTURE_DIR, name);
}

function makeSolidPng(width: number, height: number): Buffer {
  return encodePng(createPixelImage(width, height, [245, 246, 248, 255]));
}

async function runCliSubprocess(
  args: readonly string[],
  envOverrides?: NodeJS.ProcessEnv,
): Promise<{ readonly stdout: string; readonly stderr: string; readonly exitCode: number }> {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(
      process.execPath,
      ['--import', 'tsx', resolve('src/interfaces/cli.ts'), ...args],
      {
        cwd: resolve('.'),
        env: envOverrides ? { ...process.env, ...envOverrides } : process.env,
        stdio: ['pipe', 'pipe', 'pipe'],
      },
    );
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      stdout += chunk;
    });
    child.stderr.on('data', (chunk: string) => {
      stderr += chunk;
    });
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error(`CLI subprocess timed out for args: ${args.join(' ')}`));
    }, 20_000);
    child.once('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.once('close', (code) => {
      clearTimeout(timer);
      resolvePromise({ stdout, stderr, exitCode: code ?? -1 });
    });
  });
}

afterEach(() => {
  mockCaptureMacOSWindow.mockReset();
  mockCheckMacOSCapturePermissions.mockReset();
  mockGetMacOSCaptureHelperVersion.mockReset();
});

describe('Public SDK surface (src/index.ts)', () => {
  it('exports scanMacOSWindow and macOS offline/evidence APIs without exposing internal helper hooks', () => {
    expect(typeof pkg.scanMacOSWindow).toBe('function');
    expect(typeof pkg.checkMacOSToolchain).toBe('function');
    expect(typeof pkg.formatMacOSCaptureErrorGuidance).toBe('function');
    expect(typeof pkg.loadMacOSOfflineSnapshot).toBe('function');
    expect(typeof pkg.adaptMacOSCaptureResponse).toBe('function');
    expect(typeof pkg.parseMacOSCaptureResponse).toBe('function');
    expect(pkg.MACOS_PLATFORM).toBe('macos');
    expect(pkg.MACOS_UNIT).toBe('pt');
    expect(pkg.MacOSCaptureAdapterError).toBe(MacOSCaptureAdapterError);
    // Live helper subprocess primitives with _execFile hooks are not re-exported at package root
    expect('captureMacOSWindow' in pkg).toBe(false);
    expect('getMacOSCaptureHelperVersion' in pkg).toBe(false);
  });
});

describe('SDK scanMacOSWindow — offline mode', () => {
  it('analyzes retina-window-full.json with explicit 2x PNG, writes bilingual reports and redlines, and disables mobile rules', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'ui-caliper-macos-sdk-'));
    try {
      const pngPath = join(dir, 'retina-2x.png');
      const outDir = join(dir, 'report-en');
      await writeFile(pngPath, makeSolidPng(1440, 920));

      const outcome = await scanMacOSWindow({
        captureJsonPath: fixturePath('retina-window-full.json'),
        screenshotPath: pngPath,
        outDir,
        captureScreenshots: 'always',
        lang: 'en',
      });

      expect(outcome.degraded).toBe(false);
      expect(outcome.results).toHaveLength(1);
      const [page] = outcome.results;
      expect(page.platform).toBe('macos');
      expect(page.unit).toBe('pt');
      expect(page.scaleFactor).toBe(2);
      expect(page.analysis.coverage?.geometry.mobileRulesApplicable).toBe(false);
      expect(page.analysis.coverage?.safeArea.applicable).toBe(false);
      expect(page.analysis.coverage?.optical.executed).toBe(true);
      expect(
        page.analysis.findings.some(
          (f) => f.rule === 'safe-area-violation' || f.rule === 'touch-target-too-small',
        ),
      ).toBe(false);
      expect(page.screenshotPath).toBeDefined();
      expect(existsSync(page.screenshotPath!)).toBe(true);

      expect(outcome.reportJsonPath).toBeDefined();
      expect(outcome.reportHtmlPath).toBeDefined();
      expect(outcome.reportWriteErrors).toBeUndefined();
      expect(existsSync(outcome.reportJsonPath!)).toBe(true);
      expect(existsSync(outcome.reportHtmlPath!)).toBe(true);

      const reportJson = JSON.parse(await readFile(outcome.reportJsonPath!, 'utf8')) as Array<{
        platform: string;
        unit: string;
      }>;
      expect(reportJson[0].platform).toBe('macos');
      expect(reportJson[0].unit).toBe('pt');
      const reportHtml = await readFile(outcome.reportHtmlPath!, 'utf8');
      expect(reportHtml).toContain('pt');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('runs geometry-only offline on multi-display-negative-coords.json without reading JSON screenshot.filePath', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'ui-caliper-macos-untrusted-'));
    try {
      const decoyPngPath = join(dir, 'should-never-be-read.png');
      await writeFile(decoyPngPath, makeSolidPng(900, 600));

      const raw = JSON.parse(
        await readFile(fixturePath('multi-display-negative-coords.json'), 'utf8'),
      ) as Record<string, unknown>;
      const screenshot = raw.screenshot as Record<string, unknown>;
      screenshot.filePath = decoyPngPath;
      const customJsonPath = join(dir, 'custom.json');
      await writeFile(customJsonPath, JSON.stringify(raw));

      const outcome = await scanMacOSWindow({
        captureJsonPath: customJsonPath,
        lang: 'zh',
      });

      expect(outcome.snapshot.rawScreenshotPng).toBeUndefined();
      expect(outcome.macos.screenshotValidated).toBe(false);
      expect(outcome.results[0].unit).toBe('pt');
      expect(outcome.results[0].analysis.coverage?.optical.executed).toBe(false);
      expect(outcome.results[0].analysis.coverage?.optical.disabledReason).toBe('no-screenshot');
      expect(outcome.macos.clippedNodes.length).toBeGreaterThan(0);
      expect(
        outcome.results[0].analysis.findings.some((f) => f.rule === 'content-clipped-or-overflow'),
      ).toBe(true);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('preserves degraded permission evidence and truncation metadata across offline fixtures', async () => {
    const degradedOutcome = await scanMacOSWindow({
      captureJsonPath: fixturePath('permission-degraded-geometry-only.json'),
      lang: 'en',
    });
    expect(degradedOutcome.degraded).toBe(true);
    expect(degradedOutcome.macos.status).toBe('degraded');
    expect(degradedOutcome.macos.permissions).toEqual({
      accessibility: true,
      screenRecording: false,
    });
    expect(degradedOutcome.results[0].deviceInfo?.screenshotError).toBeTruthy();

    const truncatedOutcome = await scanMacOSWindow({
      captureJsonPath: fixturePath('bounded-truncation.json'),
      lang: 'en',
    });
    expect(truncatedOutcome.macos.truncation.truncated).toBe(true);
    expect(truncatedOutcome.macos.truncation.reason).toBe('max_nodes');
    expect(truncatedOutcome.macos.truncation.prunedNodeCapCount).toBeGreaterThan(0);
    expect(truncatedOutcome.macos.warnings.some((w) => w.code === 'tree_truncated')).toBe(true);
  });

  it('throws structured MacOSCaptureAdapterError with read-only guidance on ax-permission-denied-error.json', async () => {
    await expect(
      scanMacOSWindow({ captureJsonPath: fixturePath('ax-permission-denied-error.json') }),
    ).rejects.toSatisfy((err: unknown) => {
      if (!(err instanceof MacOSCaptureAdapterError)) return false;
      expect(err.code).toBe('ax_permission_denied');
      expect(err.captureResponse?.permissions).toEqual({
        accessibility: false,
        screenRecording: false,
      });
      const guidanceEn = formatMacOSCaptureErrorGuidance(err, 'en');
      expect(guidanceEn).toContain('Accessibility');
      expect(guidanceEn).toContain('never auto-prompts');
      return true;
    });
  });

  it('preserves partial results and surfaces EEXIST reportWriteErrors when outDir is an existing regular file', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'ui-caliper-macos-eexist-sdk-'));
    try {
      const blockingFile = join(dir, 'existing-file.png');
      const pngPath = join(dir, 'retina-2x.png');
      await writeFile(blockingFile, 'not a directory');
      await writeFile(pngPath, makeSolidPng(1440, 920));

      const geomOutcome = await scanMacOSWindow({
        captureJsonPath: fixturePath('retina-window-full.json'),
        outDir: blockingFile,
        lang: 'en',
      });
      expect(geomOutcome.results).toHaveLength(1);
      expect(geomOutcome.results[0].platform).toBe('macos');
      expect(geomOutcome.macos.window.windowId).toBe(9001);
      expect(geomOutcome.reportJsonPath).toBeUndefined();
      expect(geomOutcome.reportHtmlPath).toBeUndefined();
      expect(geomOutcome.reportWriteErrors?.some((e) => e.includes('EEXIST'))).toBe(true);

      const opticalOutcome = await scanMacOSWindow({
        captureJsonPath: fixturePath('retina-window-full.json'),
        screenshotPath: pngPath,
        outDir: blockingFile,
        captureScreenshots: 'always',
        lang: 'en',
      });
      expect(opticalOutcome.results).toHaveLength(1);
      expect(opticalOutcome.results[0].analysis.coverage?.optical.executed).toBe(true);
      expect(opticalOutcome.reportJsonPath).toBeUndefined();
      expect(opticalOutcome.reportHtmlPath).toBeUndefined();
      expect(opticalOutcome.reportWriteErrors?.some((e) => e.includes('EEXIST'))).toBe(true);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe('SDK scanMacOSWindow — mocked live mode & boundary guards', () => {
  it('defaults live mode to geometry-only and opts in to screenshots only when includeScreenshot is true', async () => {
    const raw = await readFile(fixturePath('retina-window-full.json'), 'utf8');
    const parsed = parseMacOSCaptureResponse(raw);
    const snapshot = buildMacOSSnapshot(parsed);

    mockCaptureMacOSWindow.mockResolvedValue({
      ok: true,
      degraded: false,
      snapshot,
      response: parsed,
    });

    await scanMacOSWindow({ bundleId: 'com.example.App', windowTitle: 'Main' });
    expect(mockCaptureMacOSWindow).toHaveBeenCalledTimes(1);
    expect(mockCaptureMacOSWindow.mock.calls[0][0]).toMatchObject({
      bundleId: 'com.example.App',
      windowTitle: 'Main',
      geometryOnly: true,
    });

    mockCaptureMacOSWindow.mockClear();
    await scanMacOSWindow({ pid: 4242, includeScreenshot: true });
    expect(mockCaptureMacOSWindow).toHaveBeenCalledTimes(1);
    expect(mockCaptureMacOSWindow.mock.calls[0][0]).toMatchObject({
      pid: 4242,
      geometryOnly: false,
    });
  });

  it('surfaces live ax_permission_denied errors cleanly and rejects invalid option combinations', async () => {
    const rawErr = await readFile(fixturePath('ax-permission-denied-error.json'), 'utf8');
    const errResult = adaptMacOSCaptureResponse(rawErr);
    expect(errResult.ok).toBe(false);
    mockCaptureMacOSWindow.mockResolvedValue(errResult);

    await expect(scanMacOSWindow({ windowId: 777 })).rejects.toSatisfy(
      (err: unknown) => err instanceof MacOSCaptureAdapterError && err.code === 'ax_permission_denied',
    );

    await expect(scanMacOSWindow({})).rejects.toSatisfy(
      (err: unknown) => err instanceof MacOSCaptureAdapterError && err.code === 'target_required',
    );
    await expect(
      scanMacOSWindow({
        captureJsonPath: fixturePath('retina-window-full.json'),
        pid: 123,
      }),
    ).rejects.toThrow(/Cannot combine offline captureJsonPath/);
    await expect(
      scanMacOSWindow({
        screenshotPath: '/tmp/a.png',
      }),
    ).rejects.toThrow(/screenshotPath requires captureJsonPath/);
    await expect(
      scanMacOSWindow({
        captureJsonPath: fixturePath('retina-window-full.json'),
        analyzerOptions: { minTouchTargetPx: 44 } as unknown as pkg.MacOSAnalyzerOptions,
      }),
    ).rejects.toThrow(/Mobile-only options/);
  });
});

describe('MCP layout_probe_macos_scan & layout_probe_doctor', () => {
  it('registers layout_probe_macos_scan without executable overrides or mobile options and rejects disallowed args', async () => {
    const list = await handleMcpJsonRpc({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
    const tools = (
      list?.result as {
        tools: Array<{ name: string; inputSchema: { properties: Record<string, unknown> } }>;
      }
    ).tools;
    const macTool = tools.find((t) => t.name === 'layout_probe_macos_scan');
    expect(macTool).toBeDefined();
    expect(macTool?.inputSchema.properties).not.toHaveProperty('binaryPath');
    expect(macTool?.inputSchema.properties).not.toHaveProperty('_execFile');
    expect(macTool?.inputSchema.properties).not.toHaveProperty('minTouchTarget');
    expect(macTool?.inputSchema.properties).not.toHaveProperty('safeAreaTop');

    for (const badArgs of [
      { captureJsonPath: fixturePath('retina-window-full.json'), binaryPath: '/bin/sh' },
      { captureJsonPath: fixturePath('retina-window-full.json'), _execFile: 'evil' },
      { captureJsonPath: fixturePath('retina-window-full.json'), minTouchTarget: 44 },
      { captureJsonPath: fixturePath('retina-window-full.json'), pid: 123 },
      { screenshotPath: '/tmp/x.png' },
      {},
    ]) {
      const resp = await handleMcpJsonRpc({
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: { name: 'layout_probe_macos_scan', arguments: badArgs },
      });
      expect((resp?.error as { code: number }).code).toBe(-32602);
    }
  });

  it('executes offline scan, structured error path, mocked live geometry-only default, and doctor diagnostics via MCP', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'ui-caliper-macos-mcp-'));
    try {
      const okResp = await handleMcpJsonRpc({
        jsonrpc: '2.0',
        id: 10,
        method: 'tools/call',
        params: {
          name: 'layout_probe_macos_scan',
          arguments: {
            captureJsonPath: fixturePath('multi-display-negative-coords.json'),
            outDir: dir,
            lang: 'en',
          },
        },
      });
      const okResult = okResp?.result as { isError: boolean; content: Array<{ text: string }> };
      expect(okResult.isError).toBe(false);
      const okPayload = JSON.parse(okResult.content[0].text) as {
        ok: boolean;
        platform: string;
        unit: string;
        macos: { clippedNodeCount: number };
        reportJsonPath?: string;
        reportHtmlPath?: string;
        views: Array<{ platform: string; unit: string; coverage: { geometry: { mobileRulesApplicable: boolean } } }>;
      };
      expect(okPayload.ok).toBe(true);
      expect(okPayload.platform).toBe('macos');
      expect(okPayload.unit).toBe('pt');
      expect(okPayload.macos.clippedNodeCount).toBeGreaterThan(0);
      expect(okPayload.views[0].coverage.geometry.mobileRulesApplicable).toBe(false);
      expect(existsSync(okPayload.reportJsonPath!)).toBe(true);
      expect(existsSync(okPayload.reportHtmlPath!)).toBe(true);

      const errResp = await handleMcpJsonRpc({
        jsonrpc: '2.0',
        id: 11,
        method: 'tools/call',
        params: {
          name: 'layout_probe_macos_scan',
          arguments: {
            captureJsonPath: fixturePath('ax-permission-denied-error.json'),
            lang: 'en',
          },
        },
      });
      const errResult = errResp?.result as { isError: boolean; content: Array<{ text: string }> };
      expect(errResult.isError).toBe(true);
      const errPayload = JSON.parse(errResult.content[0].text) as {
        ok: boolean;
        error: { code: string; guidance: string };
        permissions: { accessibility: boolean };
      };
      expect(errPayload.ok).toBe(false);
      expect(errPayload.error.code).toBe('ax_permission_denied');
      expect(errPayload.permissions.accessibility).toBe(false);
      expect(errPayload.error.guidance).toContain('Accessibility');

      // Mocked live call defaults to geometry-only
      const raw = await readFile(fixturePath('permission-degraded-geometry-only.json'), 'utf8');
      const parsed = parseMacOSCaptureResponse(raw);
      mockCaptureMacOSWindow.mockResolvedValue({
        ok: true,
        degraded: true,
        snapshot: buildMacOSSnapshot(parsed),
        response: parsed,
      });

      const liveResp = await handleMcpJsonRpc({
        jsonrpc: '2.0',
        id: 12,
        method: 'tools/call',
        params: {
          name: 'layout_probe_macos_scan',
          arguments: { pid: 5001, lang: 'en' },
        },
      });
      expect(mockCaptureMacOSWindow).toHaveBeenCalledWith(
        expect.objectContaining({ pid: 5001, geometryOnly: true }),
      );
      const livePayload = JSON.parse(
        (liveResp?.result as { content: Array<{ text: string }> }).content[0].text,
      ) as { degraded: boolean; macos: { status: string } };
      expect(livePayload.degraded).toBe(true);
      expect(livePayload.macos.status).toBe('degraded');

      // Doctor diagnostics (mocked read-only helper check so real #23 helper is never invoked)
      mockGetMacOSCaptureHelperVersion.mockResolvedValue({
        schemaVersion: '1.0.0',
        platform: 'macos',
        unit: 'pt',
      });
      mockCheckMacOSCapturePermissions.mockResolvedValue({
        schemaVersion: '1.0.0',
        platform: 'macos',
        permissions: { accessibility: true, screenRecording: false },
      });
      const macDiag = await checkMacOSToolchain();
      expect(macDiag.offlineAnalysisAvailable).toBe(true);
      if (process.platform === 'darwin') {
        expect(macDiag.helperAvailable).toBe(true);
        expect(macDiag.permissions).toEqual({ accessibility: true, screenRecording: false });
      } else {
        expect(macDiag.liveCaptureSupported).toBe(false);
        expect(macDiag.helperAvailable).toBe(false);
      }

      const doctorDiag = await runDoctor();
      expect(doctorDiag.macos.offlineAnalysisAvailable).toBe(true);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe('Real CLI & stdio MCP subprocess verification', () => {
  it('prints caliper macos help and runs offline CLI JSON + report output and error paths', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'ui-caliper-macos-cli-'));
    try {
      const [help, okRun, deniedRun, missingTarget, mixedFlags, mobileFlagRejected] =
        await Promise.all([
          runCliSubprocess(['--help']),
          runCliSubprocess([
            'macos',
            '--capture',
            fixturePath('bounded-truncation.json'),
            '--out',
            dir,
            '--lang',
            'en',
            '--json',
          ]),
          runCliSubprocess([
            'macos',
            '--capture',
            fixturePath('ax-permission-denied-error.json'),
            '--lang',
            'en',
            '--json',
          ]),
          runCliSubprocess(['macos']),
          runCliSubprocess([
            'macos',
            '--capture',
            fixturePath('retina-window-full.json'),
            '--pid',
            '123',
          ]),
          runCliSubprocess([
            'macos',
            '--capture',
            fixturePath('retina-window-full.json'),
            '--min-touch-target',
            '44',
          ]),
        ]);

      expect(help.exitCode).toBe(0);
      expect(help.stdout).toContain('caliper macos');
      expect(help.stdout).toContain('--include-screenshot');

      expect(okRun.exitCode).toBe(0);
      const parsed = JSON.parse(okRun.stdout) as {
        reportJsonPath: string;
        reportHtmlPath: string;
        macos: { truncation: { truncated: boolean; reason: string } };
        views: Array<{ platform: string; unit: string }>;
      };
      expect(parsed.views[0].platform).toBe('macos');
      expect(parsed.views[0].unit).toBe('pt');
      expect(parsed.macos.truncation.truncated).toBe(true);
      expect(parsed.macos.truncation.reason).toBe('max_nodes');
      expect(existsSync(parsed.reportJsonPath)).toBe(true);
      expect(existsSync(parsed.reportHtmlPath)).toBe(true);

      expect(deniedRun.exitCode).toBe(1);
      const deniedJson = JSON.parse(deniedRun.stdout) as {
        ok: boolean;
        error: { code: string; guidance: string };
      };
      expect(deniedJson.ok).toBe(false);
      expect(deniedJson.error.code).toBe('ax_permission_denied');
      expect(deniedJson.error.guidance).toContain('Accessibility');

      expect(missingTarget.exitCode).toBe(1);
      expect(missingTarget.stderr).toContain('target_required');

      expect(mixedFlags.exitCode).toBe(1);
      expect(mixedFlags.stderr).toContain('Cannot combine offline captureJsonPath');

      expect(mobileFlagRejected.exitCode).toBe(1);
      expect(mobileFlagRejected.stderr).toContain('Mobile-only flags');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }, 20_000);

  it('serves layout_probe_macos_scan over real stdio MCP child process', async () => {
    const child = spawn(
      process.execPath,
      ['--import', 'tsx', resolve('src/interfaces/cli.ts'), 'mcp'],
      { cwd: resolve('.'), stdio: ['pipe', 'pipe', 'pipe'] },
    );
    let stdout = '';
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      stdout += chunk;
    });

    const req1 = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
    const req2 = JSON.stringify({
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/call',
      params: {
        name: 'layout_probe_macos_scan',
        arguments: {
          captureJsonPath: fixturePath('permission-degraded-geometry-only.json'),
          lang: 'en',
        },
      },
    });
    child.stdin.end(`${req1}\n${req2}\n`);

    await new Promise<void>((resolvePromise, reject) => {
      const timer = setTimeout(() => {
        child.kill();
        reject(new Error('MCP stdio child process timed out'));
      }, 20_000);
      child.once('error', (err) => {
        clearTimeout(timer);
        reject(err);
      });
      child.once('close', () => {
        clearTimeout(timer);
        resolvePromise();
      });
    });

    const responses = stdout
      .trim()
      .split(/\r?\n/)
      .filter(Boolean)
      .map((line) => JSON.parse(line) as { id: number; result?: Record<string, unknown> });

    expect(responses).toHaveLength(2);
    const listed = (responses[0].result as { tools: Array<{ name: string }> }).tools.map(
      (t) => t.name,
    );
    expect(listed).toContain('layout_probe_macos_scan');
    const scanResult = responses[1].result as {
      isError: boolean;
      content: Array<{ text: string }>;
    };
    expect(scanResult.isError).toBe(false);
    const body = JSON.parse(scanResult.content[0].text) as {
      platform: string;
      unit: string;
      degraded: boolean;
    };
    expect(body.platform).toBe('macos');
    expect(body.unit).toBe('pt');
    expect(body.degraded).toBe(true);
  }, 20_000);

  it('enforces --include-screenshot parsing and rejects false/malformed/conflicting/extra args before invoking mock helper', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'ui-caliper-macos-mock-helper-'));
    try {
      const binDir = join(dir, 'bin');
      const helperPath = join(binDir, 'ui-caliper-macos-capture');
      const callsLogPath = join(dir, 'helper-calls.jsonl');
      const pngSourcePath = join(dir, 'solid-2x.png');
      const outDir = join(dir, 'out');
      await writeFile(pngSourcePath, makeSolidPng(1440, 920));
      await writeFile(callsLogPath, '');

      const mockHelperScript = `#!${process.execPath}
const fs = require('node:fs');
const args = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(callsLogPath)}, JSON.stringify(args) + '\\n');
const fixture = JSON.parse(fs.readFileSync(${JSON.stringify(fixturePath('retina-window-full.json'))}, 'utf8'));
const geometryOnly = args.includes('--geometry-only');
const shotIdx = args.indexOf('--screenshot-out');
const shotOut = shotIdx >= 0 ? args[shotIdx + 1] : null;
fixture.request.geometryOnly = geometryOnly;
fixture.request.screenshotOutPath = shotOut;
if (geometryOnly) {
  fixture.screenshot = {
    status: 'skipped_geometry_only',
    filePath: null,
    pixelSize: null,
    scaleFactor: 2,
    failureReason: null,
  };
} else if (shotOut) {
  fs.copyFileSync(${JSON.stringify(pngSourcePath)}, shotOut);
  fixture.screenshot = {
    status: 'captured',
    filePath: shotOut,
    pixelSize: { width: 1440, height: 920 },
    scaleFactor: 2,
    failureReason: null,
  };
}
process.stdout.write(JSON.stringify(fixture));
`;
      await mkdir(binDir, { recursive: true });
      await writeFile(helperPath, mockHelperScript, 'utf8');
      await chmod(helperPath, 0o755);

      const envWithMock = {
        PATH: `${binDir}:${process.env.PATH ?? ''}`,
      };

      const readCalls = async (): Promise<string[][]> => {
        const raw = await readFile(callsLogPath, 'utf8');
        return raw
          .trim()
          .split(/\r?\n/)
          .filter(Boolean)
          .map((line) => JSON.parse(line) as string[]);
      };

      // 1. Bare --include-screenshot opts in to screenshot capture
      const bareTrue = await runCliSubprocess(
        ['macos', '--pid', '8888', '--include-screenshot', '--out', outDir, '--json'],
        envWithMock,
      );
      expect(bareTrue.exitCode).toBe(0);
      const bareTrueJson = JSON.parse(bareTrue.stdout) as {
        ok: boolean;
        macos: { screenshot: { status: string; validated: boolean } };
      };
      expect(bareTrueJson.ok).toBe(true);
      expect(bareTrueJson.macos.screenshot.status).toBe('captured');
      expect(bareTrueJson.macos.screenshot.validated).toBe(true);

      // 2. Explicit false forms (--include-screenshot false, =false, --no-include-screenshot) stay geometry-only
      const falseSpace = await runCliSubprocess(
        ['macos', '--pid', '8888', '--include-screenshot', 'false', '--out', outDir, '--json'],
        envWithMock,
      );
      expect(falseSpace.exitCode).toBe(0);
      expect(
        (JSON.parse(falseSpace.stdout) as { macos: { screenshot: { status: string } } }).macos
          .screenshot.status,
      ).toBe('skipped_geometry_only');

      const falseEq = await runCliSubprocess(
        ['macos', '--pid', '8888', '--include-screenshot=false', '--out', outDir, '--json'],
        envWithMock,
      );
      expect(falseEq.exitCode).toBe(0);
      expect(
        (JSON.parse(falseEq.stdout) as { macos: { screenshot: { status: string } } }).macos
          .screenshot.status,
      ).toBe('skipped_geometry_only');

      const noFlag = await runCliSubprocess(
        ['macos', '--pid', '8888', '--no-include-screenshot', '--out', outDir, '--json'],
        envWithMock,
      );
      expect(noFlag.exitCode).toBe(0);
      expect(
        (JSON.parse(noFlag.stdout) as { macos: { screenshot: { status: string } } }).macos
          .screenshot.status,
      ).toBe('skipped_geometry_only');

      // 3. Explicit true forms opt in to screenshot capture
      const trueSpace = await runCliSubprocess(
        ['macos', '--pid', '8888', '--include-screenshot', 'true', '--out', outDir, '--json'],
        envWithMock,
      );
      expect(trueSpace.exitCode).toBe(0);
      expect(
        (JSON.parse(trueSpace.stdout) as { macos: { screenshot: { status: string } } }).macos
          .screenshot.status,
      ).toBe('captured');

      const trueEq = await runCliSubprocess(
        ['macos', '--pid', '8888', '--include-screenshot=true', '--out', outDir, '--json'],
        envWithMock,
      );
      expect(trueEq.exitCode).toBe(0);
      expect(
        (JSON.parse(trueEq.stdout) as { macos: { screenshot: { status: string } } }).macos
          .screenshot.status,
      ).toBe('captured');

      const callsAfterValid = await readCalls();
      expect(callsAfterValid).toHaveLength(6);
      // Bare --include-screenshot
      expect(callsAfterValid[0]).toContain('--screenshot-out');
      expect(callsAfterValid[0]).not.toContain('--geometry-only');
      // --include-screenshot false / =false / --no-include-screenshot
      for (const idx of [1, 2, 3]) {
        expect(callsAfterValid[idx]).toContain('--geometry-only');
        expect(callsAfterValid[idx]).not.toContain('--screenshot-out');
      }
      // --include-screenshot true / =true
      for (const idx of [4, 5]) {
        expect(callsAfterValid[idx]).toContain('--screenshot-out');
        expect(callsAfterValid[idx]).not.toContain('--geometry-only');
      }

      // 4. Malformed values, missing flag values (never swallowing subsequent flags), conflicting repeated flags,
      // and unexpected positionals must fail without invoking helper or creating any report directory
      const untouchedOutDir = join(dir, 'must-not-be-created');
      const rejectedCases: ReadonlyArray<{ readonly args: readonly string[]; readonly pattern: RegExp }> = [
        { args: ['macos', '--pid', '8888', '--include-screenshot', 'maybe'], pattern: /--include-screenshot must be true or false/ },
        { args: ['macos', '--pid', '8888', '--include-screenshot=1'], pattern: /--include-screenshot must be true or false/ },
        { args: ['macos', '--pid', '8888', '--include-screenshot='], pattern: /--include-screenshot must be true or false/ },
        {
          args: ['macos', '--pid', '8888', '--include-screenshot', '--include-screenshot', 'false'],
          pattern: /Conflicting --include-screenshot/,
        },
        {
          args: ['macos', '--pid', '8888', '--include-screenshot=false', '--include-screenshot'],
          pattern: /Conflicting --include-screenshot/,
        },
        {
          args: ['macos', '--pid', '8888', '--include-screenshot', '--no-include-screenshot', '--out', untouchedOutDir],
          pattern: /Conflicting --include-screenshot/,
        },
        {
          args: ['macos', '--pid', '8888', '--include-screenshot=true', '--include-screenshot=false', '--out', untouchedOutDir],
          pattern: /Conflicting --include-screenshot/,
        },
        {
          args: ['macos', '--pid', '8888', '--include-screenshot=true', '--out', '--no-include-screenshot', '--json'],
          pattern: /Missing value for --out/,
        },
        {
          args: ['macos', '--pid', '8888', '--include-screenshot=true', '--window-title', '--no-include-screenshot', '--out', untouchedOutDir, '--json'],
          pattern: /Missing value for --window-title/,
        },
        {
          args: ['macos', '--pid', '8888', '--out'],
          pattern: /Missing value for --out/,
        },
        {
          args: ['macos', '--pid', '8888', '--window-title'],
          pattern: /Missing value for --window-title/,
        },
        {
          args: ['macos', '--pid', '--json'],
          pattern: /Missing value for --pid/,
        },
        {
          args: ['macos', '--bundle-id', '--no-include-screenshot', '--out', untouchedOutDir],
          pattern: /Missing value for --bundle-id/,
        },
        {
          args: ['macos', '--pid', '8888', '--max-depth', '--json'],
          pattern: /Missing value for --max-depth/,
        },
        {
          args: ['macos', '--pid', '8888', '--max-nodes', '--json'],
          pattern: /Missing value for --max-nodes/,
        },
        {
          args: ['macos', '--pid', '8888', '--timeout', '--json'],
          pattern: /Missing value for --timeout/,
        },
        {
          args: ['macos', '--pid', '8888', '--lang', '--json'],
          pattern: /Missing value for --lang/,
        },
        {
          args: ['macos', '--pid', '8888', '--geometry-mode', '--json'],
          pattern: /Missing value for --geometry-mode/,
        },
        {
          args: ['macos', '--pid', '8888', 'unexpected-extra', '--out', untouchedOutDir],
          pattern: /unexpected positional/,
        },
      ];

      const BATCH_SIZE = 4;
      for (let i = 0; i < rejectedCases.length; i += BATCH_SIZE) {
        const batch = rejectedCases.slice(i, i + BATCH_SIZE);
        const results = await Promise.all(
          batch.map((testCase) => runCliSubprocess(testCase.args, envWithMock)),
        );
        for (let j = 0; j < batch.length; j++) {
          expect(results[j].exitCode).toBe(1);
          expect(results[j].stderr).toMatch(batch[j].pattern);
        }
      }

      // Helper call count must remain unchanged (0 new invocations) and no report dir created
      expect(await readCalls()).toHaveLength(6);
      expect(existsSync(untouchedOutDir)).toBe(false);
      expect(existsSync(resolve('--no-include-screenshot'))).toBe(false);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }, 60_000);

  it('maps structured Swift cancelled errors across SDK, CLI (text/JSON), and stdio MCP without treating them as invalid_payload', async () => {
    const cancelledError = new MacOSCaptureAdapterError(
      'cancelled',
      'Capture cancelled by caller before atomic commit',
      { details: { stage: 'commit' } },
    );
    expect(formatMacOSCaptureErrorGuidance(cancelledError, 'en')).toContain('cancelled');
    expect(formatMacOSCaptureErrorGuidance(cancelledError, 'zh')).toContain('取消');

    mockCaptureMacOSWindow.mockResolvedValueOnce({
      ok: false,
      error: cancelledError,
      warnings: [{ code: 'caller_cancelled', message: 'Task cancelled' }],
    });
    await expect(scanMacOSWindow({ pid: 8888, lang: 'en' })).rejects.toMatchObject({
      code: 'cancelled',
      message: 'Capture cancelled by caller before atomic commit',
      details: { stage: 'commit' },
    });

    const dir = await mkdtemp(join(tmpdir(), 'ui-caliper-macos-cancelled-'));
    try {
      const binDir = join(dir, 'bin');
      const helperPath = join(binDir, 'ui-caliper-macos-capture');
      const outDir = join(dir, 'never-created-out');
      const cancelledPayload = {
        schemaVersion: '1.0.0',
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
      };

      await mkdir(binDir, { recursive: true });
      await writeFile(
        helperPath,
        `#!${process.execPath}\nprocess.stdout.write(${JSON.stringify(JSON.stringify(cancelledPayload))});\nprocess.exit(5);\n`,
        'utf8',
      );
      await chmod(helperPath, 0o755);

      const envWithMock = {
        PATH: `${binDir}:${process.env.PATH ?? ''}`,
      };

      const [cliJson, cliText] = await Promise.all([
        runCliSubprocess(
          ['macos', '--pid', '8888', '--out', outDir, '--lang', 'en', '--json'],
          envWithMock,
        ),
        runCliSubprocess(
          ['macos', '--pid', '8888', '--out', outDir, '--lang', 'en'],
          envWithMock,
        ),
      ]);

      expect(cliJson.exitCode).toBe(1);
      const cliBody = JSON.parse(cliJson.stdout) as {
        ok: boolean;
        platform: string;
        unit: string;
        error: { code: string; message: string; guidance: string; details?: Record<string, string> };
        permissions?: { accessibility: boolean; screenRecording: boolean };
      };
      expect(cliBody.ok).toBe(false);
      expect(cliBody.platform).toBe('macos');
      expect(cliBody.unit).toBe('pt');
      expect(cliBody.error.code).toBe('cancelled');
      expect(cliBody.error.code).not.toBe('invalid_payload');
      expect(cliBody.error.details).toEqual({ stage: 'commit' });
      expect(cliBody.error.guidance).toContain('cancelled');
      expect(cliBody.permissions).toEqual({ accessibility: true, screenRecording: false });

      expect(cliText.exitCode).toBe(1);
      expect(cliText.stderr).toContain('[caliper macos] error (cancelled):');
      expect(cliText.stderr).toContain('cancelled');
      expect(existsSync(outDir)).toBe(false);

      // Real stdio MCP subprocess with mock helper returning exit 5 + cancelled JSON
      const child = spawn(
        process.execPath,
        ['--import', 'tsx', resolve('src/interfaces/cli.ts'), 'mcp'],
        {
          cwd: resolve('.'),
          env: { ...process.env, ...envWithMock },
          stdio: ['pipe', 'pipe', 'pipe'],
        },
      );
      let stdout = '';
      child.stdout.setEncoding('utf8');
      child.stdout.on('data', (chunk: string) => {
        stdout += chunk;
      });
      const mcpReq = JSON.stringify({
        jsonrpc: '2.0',
        id: 77,
        method: 'tools/call',
        params: {
          name: 'layout_probe_macos_scan',
          arguments: {
            pid: 8888,
            outDir,
            lang: 'en',
          },
        },
      });
      child.stdin.end(`${mcpReq}\n`);

      await new Promise<void>((resolvePromise, reject) => {
        const timer = setTimeout(() => {
          child.kill();
          reject(new Error('MCP stdio cancelled child process timed out'));
        }, 20_000);
        child.once('error', (err) => {
          clearTimeout(timer);
          reject(err);
        });
        child.once('close', () => {
          clearTimeout(timer);
          resolvePromise();
        });
      });

      const mcpResponses = stdout
        .trim()
        .split(/\r?\n/)
        .filter(Boolean)
        .map((line) => JSON.parse(line) as { id: number; result?: Record<string, unknown> });

      expect(mcpResponses).toHaveLength(1);
      const mcpResult = mcpResponses[0].result as {
        isError: boolean;
        content: Array<{ text: string }>;
      };
      expect(mcpResult.isError).toBe(true);
      const mcpBody = JSON.parse(mcpResult.content[0].text) as {
        ok: boolean;
        error: { code: string; message: string; guidance: string; details?: Record<string, string> };
        permissions?: { accessibility: boolean; screenRecording: boolean };
      };
      expect(mcpBody.ok).toBe(false);
      expect(mcpBody.error.code).toBe('cancelled');
      expect(mcpBody.error.code).not.toBe('invalid_payload');
      expect(mcpBody.error.details).toEqual({ stage: 'commit' });
      expect(mcpBody.error.guidance).toContain('cancelled');
      expect(mcpBody.permissions).toEqual({ accessibility: true, screenRecording: false });
      expect(existsSync(outDir)).toBe(false);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }, 30_000);

  it('reports EEXIST report write failure as non-zero in CLI text/JSON and isError (ok:false) in stdio MCP while preserving partial results', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'ui-caliper-macos-eexist-subproc-'));
    try {
      const blockingFile = join(dir, 'existing-file.png');
      const pngPath = join(dir, 'retina-2x.png');
      await writeFile(blockingFile, 'regular file blocking mkdir');
      await writeFile(pngPath, makeSolidPng(1440, 920));

      const [cliText, cliJson] = await Promise.all([
        runCliSubprocess([
          'macos',
          '--capture',
          fixturePath('retina-window-full.json'),
          '--out',
          blockingFile,
          '--lang',
          'en',
        ]),
        runCliSubprocess([
          'macos',
          '--capture',
          fixturePath('retina-window-full.json'),
          '--screenshot',
          pngPath,
          '--out',
          blockingFile,
          '--lang',
          'en',
          '--json',
        ]),
      ]);

      // CLI text mode: non-zero exit, partial summary on stdout, explicit EEXIST error on stderr
      expect(cliText.exitCode).toBe(1);
      expect(cliText.stdout).toContain('[caliper macos] status=ok');
      expect(cliText.stderr).toContain('report write error');
      expect(cliText.stderr).toContain('EEXIST');

      // CLI JSON mode: non-zero exit, valid JSON with ok:false, totalErrors>=1, reportWriteErrors, and preserved views/macos
      expect(cliJson.exitCode).toBe(1);
      const cliJsonBody = JSON.parse(cliJson.stdout) as {
        ok: boolean;
        totalErrors: number;
        reportJsonPath?: string;
        reportHtmlPath?: string;
        reportWriteErrors?: string[];
        macos: { window: { windowId: number } };
        views: Array<{ platform: string; unit: string }>;
      };
      expect(cliJsonBody.ok).toBe(false);
      expect(cliJsonBody.totalErrors).toBeGreaterThanOrEqual(1);
      expect(cliJsonBody.reportJsonPath).toBeUndefined();
      expect(cliJsonBody.reportHtmlPath).toBeUndefined();
      expect(cliJsonBody.reportWriteErrors?.some((e) => e.includes('EEXIST'))).toBe(true);
      expect(cliJsonBody.macos.window.windowId).toBe(9001);
      expect(cliJsonBody.views).toHaveLength(1);
      expect(cliJsonBody.views[0].platform).toBe('macos');
      expect(cliJsonBody.views[0].unit).toBe('pt');

      // Real stdio MCP subprocess: isError: true, ok: false, reportWriteErrors + partial results preserved
      const child = spawn(
        process.execPath,
        ['--import', 'tsx', resolve('src/interfaces/cli.ts'), 'mcp'],
        { cwd: resolve('.'), stdio: ['pipe', 'pipe', 'pipe'] },
      );
      let stdout = '';
      child.stdout.setEncoding('utf8');
      child.stdout.on('data', (chunk: string) => {
        stdout += chunk;
      });

      const mcpReq = JSON.stringify({
        jsonrpc: '2.0',
        id: 42,
        method: 'tools/call',
        params: {
          name: 'layout_probe_macos_scan',
          arguments: {
            captureJsonPath: fixturePath('retina-window-full.json'),
            screenshotPath: pngPath,
            outDir: blockingFile,
            lang: 'en',
          },
        },
      });
      child.stdin.end(`${mcpReq}\n`);

      await new Promise<void>((resolvePromise, reject) => {
        const timer = setTimeout(() => {
          child.kill();
          reject(new Error('MCP stdio EEXIST child process timed out'));
        }, 20_000);
        child.once('error', (err) => {
          clearTimeout(timer);
          reject(err);
        });
        child.once('close', () => {
          clearTimeout(timer);
          resolvePromise();
        });
      });

      const mcpResponses = stdout
        .trim()
        .split(/\r?\n/)
        .filter(Boolean)
        .map((line) => JSON.parse(line) as { id: number; result?: Record<string, unknown> });

      expect(mcpResponses).toHaveLength(1);
      const mcpResult = mcpResponses[0].result as {
        isError: boolean;
        content: Array<{ text: string }>;
      };
      expect(mcpResult.isError).toBe(true);
      const mcpBody = JSON.parse(mcpResult.content[0].text) as {
        ok: boolean;
        error?: { code: string; message: string };
        reportWriteErrors?: string[];
        reportJsonPath?: string;
        reportHtmlPath?: string;
        macos: { window: { windowId: number } };
        views: Array<{ platform: string; unit: string }>;
      };
      expect(mcpBody.ok).toBe(false);
      expect(mcpBody.error?.code).toBe('report_write_failed');
      expect(mcpBody.error?.message).toContain('EEXIST');
      expect(mcpBody.reportWriteErrors?.some((e) => e.includes('EEXIST'))).toBe(true);
      expect(mcpBody.reportJsonPath).toBeUndefined();
      expect(mcpBody.reportHtmlPath).toBeUndefined();
      expect(mcpBody.macos.window.windowId).toBe(9001);
      expect(mcpBody.views).toHaveLength(1);
      expect(mcpBody.views[0].platform).toBe('macos');
      expect(mcpBody.views[0].unit).toBe('pt');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }, 25_000);
});
