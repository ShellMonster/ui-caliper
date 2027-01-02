import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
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

describe('Real CLI macOS offline & flag-parsing verification', () => {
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
      expect(callsAfterValid[0]).toContain('--screenshot-out');
      expect(callsAfterValid[0]).not.toContain('--geometry-only');
      for (const idx of [1, 2, 3]) {
        expect(callsAfterValid[idx]).toContain('--geometry-only');
        expect(callsAfterValid[idx]).not.toContain('--screenshot-out');
      }
      for (const idx of [4, 5]) {
        expect(callsAfterValid[idx]).toContain('--screenshot-out');
        expect(callsAfterValid[idx]).not.toContain('--geometry-only');
      }

      const untouchedOutDir = join(dir, 'must-not-be-created');
      const rejectedCases: ReadonlyArray<{ readonly args: readonly string[]; readonly pattern: RegExp }> = [
        { args: ['macos', '--pid', '8888', '--include-screenshot', 'maybe'], pattern: /--include-screenshot must be true or false/ },
        { args: ['macos', '--pid', '8888', '--include-screenshot=1'], pattern: /--include-screenshot must be true or false/ },
        { args: ['macos', '--pid', '8888', '--include-screenshot='], pattern: /--include-screenshot must be true or false/ },
        { args: ['macos', '--pid', '8888', '--include-screenshot', '--include-screenshot', 'false'], pattern: /Conflicting --include-screenshot/ },
        { args: ['macos', '--pid', '8888', '--include-screenshot=false', '--include-screenshot'], pattern: /Conflicting --include-screenshot/ },
        { args: ['macos', '--pid', '8888', '--include-screenshot', '--no-include-screenshot', '--out', untouchedOutDir], pattern: /Conflicting --include-screenshot/ },
        { args: ['macos', '--pid', '8888', '--include-screenshot=true', '--include-screenshot=false', '--out', untouchedOutDir], pattern: /Conflicting --include-screenshot/ },
        { args: ['macos', '--pid', '8888', '--include-screenshot=true', '--out', '--no-include-screenshot', '--json'], pattern: /Missing value for --out/ },
        { args: ['macos', '--pid', '8888', '--include-screenshot=true', '--window-title', '--no-include-screenshot', '--out', untouchedOutDir, '--json'], pattern: /Missing value for --window-title/ },
        { args: ['macos', '--pid', '8888', '--out'], pattern: /Missing value for --out/ },
        { args: ['macos', '--pid', '8888', '--window-title'], pattern: /Missing value for --window-title/ },
        { args: ['macos', '--pid', '--json'], pattern: /Missing value for --pid/ },
        { args: ['macos', '--bundle-id', '--no-include-screenshot', '--out', untouchedOutDir], pattern: /Missing value for --bundle-id/ },
        { args: ['macos', '--pid', '8888', '--max-depth', '--json'], pattern: /Missing value for --max-depth/ },
        { args: ['macos', '--pid', '8888', '--max-nodes', '--json'], pattern: /Missing value for --max-nodes/ },
        { args: ['macos', '--pid', '8888', '--timeout', '--json'], pattern: /Missing value for --timeout/ },
        { args: ['macos', '--pid', '8888', '--lang', '--json'], pattern: /Missing value for --lang/ },
        { args: ['macos', '--pid', '8888', '--geometry-mode', '--json'], pattern: /Missing value for --geometry-mode/ },
        { args: ['macos', '--pid', '8888', 'unexpected-extra', '--out', untouchedOutDir], pattern: /unexpected positional/ },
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

      expect(await readCalls()).toHaveLength(6);
      expect(existsSync(untouchedOutDir)).toBe(false);
      expect(existsSync(resolve('--no-include-screenshot'))).toBe(false);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }, 60_000);
});
