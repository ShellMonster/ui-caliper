import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { chmod, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

const mockCaptureMacOSWindow = vi.hoisted(() => vi.fn());

vi.mock('../../../src/adapters/macos/helper-client.js', async () => {
  const actual = await vi.importActual<typeof import('../../../src/adapters/macos/helper-client.js')>(
    '../../../src/adapters/macos/helper-client.js',
  );
  return {
    ...actual,
    captureMacOSWindow: mockCaptureMacOSWindow,
  };
});

import { MacOSCaptureAdapterError } from '../../../src/adapters/macos/index.js';
import {
  formatMacOSCaptureErrorGuidance,
  scanMacOSWindow,
} from '../../../src/adapters/macos/scan.js';
import { createPixelImage, encodePng } from '../../../src/core/png-codec.js';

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
        timeout: 20_000,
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
    child.once('error', (err) => reject(err));
    child.once('close', (code, signal) => {
      if (signal === 'SIGTERM' && code === null) {
        reject(new Error(`CLI subprocess timed out for args: ${args.join(' ')}`));
        return;
      }
      resolvePromise({ stdout, stderr, exitCode: code ?? -1 });
    });
  });
}

async function runMcpSubprocess(
  lines: readonly string[],
  envOverrides?: NodeJS.ProcessEnv,
): Promise<string> {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(
      process.execPath,
      ['--import', 'tsx', resolve('src/interfaces/cli.ts'), 'mcp'],
      {
        cwd: resolve('.'),
        env: envOverrides ? { ...process.env, ...envOverrides } : process.env,
        stdio: ['pipe', 'pipe', 'pipe'],
        timeout: 20_000,
      },
    );
    let stdout = '';
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      stdout += chunk;
    });
    child.stdin.end(`${lines.join('\n')}\n`);
    child.once('error', (err) => reject(err));
    child.once('close', (code, signal) => {
      if (signal === 'SIGTERM' && code === null) {
        reject(new Error('MCP stdio child process timed out'));
        return;
      }
      resolvePromise(stdout);
    });
  });
}

afterEach(() => {
  mockCaptureMacOSWindow.mockReset();
});

describe('Real stdio MCP subprocess, cancelled errors & EEXIST verification', () => {
  it('serves layout_probe_macos_scan over real stdio MCP child process', async () => {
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
    const stdout = await runMcpSubprocess([req1, req2]);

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

      const mcpReq = JSON.stringify({
        jsonrpc: '2.0',
        id: 77,
        method: 'tools/call',
        params: {
          name: 'layout_probe_macos_scan',
          arguments: { pid: 8888, outDir, lang: 'en' },
        },
      });
      const stdout = await runMcpSubprocess([mcpReq], envWithMock);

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

      expect(cliText.exitCode).toBe(1);
      expect(cliText.stdout).toContain('[caliper macos] status=ok');
      expect(cliText.stderr).toContain('report write error');
      expect(cliText.stderr).toContain('EEXIST');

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
      expect(cliJsonBody.reportWriteErrors).toBeDefined();
      expect(cliJsonBody.reportWriteErrors!.some((e) => e.includes('EEXIST'))).toBe(true);
      expect(cliJsonBody.macos.window.windowId).toBe(9001);
      expect(cliJsonBody.views).toHaveLength(1);
      expect(cliJsonBody.views[0].platform).toBe('macos');
      expect(cliJsonBody.views[0].unit).toBe('pt');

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
      const stdout = await runMcpSubprocess([mcpReq]);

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
      expect(mcpBody.error).toBeDefined();
      expect(mcpBody.error!.code).toBe('report_write_failed');
      expect(mcpBody.error!.message).toContain('EEXIST');
      expect(mcpBody.reportWriteErrors).toBeDefined();
      expect(mcpBody.reportWriteErrors!.some((e) => e.includes('EEXIST'))).toBe(true);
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
