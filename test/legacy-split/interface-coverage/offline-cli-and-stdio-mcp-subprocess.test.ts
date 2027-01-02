import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createPixelImage, encodePng } from '../../../src/core/png-codec.js';
import type { AnalysisCoverage } from '../../../src/core/types/evidence.js';
import { handleMcpJsonRpc } from '../../../src/interfaces/mcp/handlers.js';

const MACOS_FIXTURE_DIR = resolve(process.cwd(), 'test/fixtures/macos-capture');
const NATIVE_FIXTURE_DIR = resolve(process.cwd(), 'test/fixtures/native-layout');

function macosFixture(name: string): string {
  return join(MACOS_FIXTURE_DIR, name);
}

function nativeFixture(name: string): string {
  return join(NATIVE_FIXTURE_DIR, name);
}

function makeSolidPng(width: number, height: number): Buffer {
  return encodePng(createPixelImage(width, height, [245, 246, 248, 255]));
}

async function runCliSubprocess(
  args: readonly string[],
): Promise<{ readonly stdout: string; readonly stderr: string; readonly exitCode: number }> {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(
      process.execPath,
      [resolve('node_modules/tsx/dist/cli.mjs'), resolve('src/interfaces/cli.ts'), ...args],
      { cwd: resolve('.'), stdio: ['pipe', 'pipe', 'pipe'], timeout: 20_000 },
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

async function runMcpSubprocess(lines: readonly string[]): Promise<string> {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(
      process.execPath,
      [resolve('node_modules/tsx/dist/cli.mjs'), resolve('src/interfaces/cli.ts'), 'mcp'],
      { cwd: resolve('.'), stdio: ['pipe', 'pipe', 'pipe'], timeout: 20_000 },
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

describe('Offline Mobile MCP, CLI, and stdio MCP subprocess coverage verification', () => {
  it('forwards coverage and coverageSummary on layout_probe_mobile_scan (Android dp & iOS pt offline fixtures)', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'ui-caliper-iface-mobile-'));
    try {
      const androidNoShot = await handleMcpJsonRpc({
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: {
          name: 'layout_probe_mobile_scan',
          arguments: {
            platform: 'android',
            treePath: nativeFixture('android-clock.xml'),
            lang: 'en',
          },
        },
      });
      expect(androidNoShot).toBeDefined();
      const aText = (androidNoShot!.result as { content: Array<{ text: string }> }).content[0].text;
      const aBody = JSON.parse(aText) as {
        coverageSummary: {
          completeCoverageClaimed: boolean;
          opticalExecutedViews: number;
          opticalNotRunViews: number;
          opticalEvaluated: number | null;
          inferredSafeAreaViews: number;
        };
        views: Array<{
          platform: string;
          unit: string;
          coverage: AnalysisCoverage;
          coverageSummary: {
            unit: string;
            safeArea: { status: string; hasInferredRisk: boolean };
            optical: { state: string; disabledReason?: string; evaluated: number | null };
          };
        }>;
      };
      expect(aBody.coverageSummary.completeCoverageClaimed).toBe(false);
      expect(aBody.views.length).toBeGreaterThanOrEqual(1);
      expect(aBody.coverageSummary.opticalExecutedViews).toBe(0);
      expect(aBody.coverageSummary.opticalNotRunViews).toBe(aBody.views.length);
      expect(aBody.coverageSummary.opticalEvaluated).toBeNull();
      expect(aBody.coverageSummary.inferredSafeAreaViews).toBeGreaterThanOrEqual(1);
      expect(aBody.views[0].platform).toBe('android');
      expect(aBody.views[0].unit).toBe('dp');
      expect(aBody.views[0].coverageSummary.unit).toBe('dp');
      expect(aBody.views[0].coverageSummary.safeArea.hasInferredRisk).toBe(true);
      expect(aBody.views[0].coverageSummary.optical.state).toBe('not-run');
      expect(aBody.views[0].coverageSummary.optical.disabledReason).toBe('no-screenshot');
      expect(aBody.views[0].coverageSummary.optical.evaluated).toBeNull();
      expect(aText).not.toContain('<hierarchy');
      expect(aBody.views[0]).not.toHaveProperty('atoms');

      const iosPng = join(dir, 'ios.png');
      await writeFile(iosPng, makeSolidPng(780, 1688));
      const iosMeasured = await handleMcpJsonRpc({
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/call',
        params: {
          name: 'layout_probe_mobile_scan',
          arguments: {
            platform: 'ios',
            treePath: nativeFixture('ios-list.json'),
            screenshotPath: iosPng,
            safeAreaTop: 47,
            safeAreaBottom: 34,
            lang: 'zh',
          },
        },
      });
      expect(iosMeasured).toBeDefined();
      const iText = (iosMeasured!.result as { content: Array<{ text: string }> }).content[0].text;
      const iBody = JSON.parse(iText) as {
        coverageSummary: {
          opticalExecutedViews: number;
          inferredSafeAreaViews: number;
          lang: string;
        };
        views: Array<{
          platform: string;
          unit: string;
          coverageSummary: {
            safeArea: { status: string; hasInferredRisk: boolean };
            optical: { state: string; executed: boolean };
          };
        }>;
      };
      expect(iBody.coverageSummary.lang).toBe('zh');
      expect(iBody.coverageSummary.opticalExecutedViews).toBe(1);
      expect(iBody.coverageSummary.inferredSafeAreaViews).toBe(0);
      expect(iBody.views[0].platform).toBe('ios');
      expect(iBody.views[0].unit).toBe('pt');
      expect(iBody.views[0].coverageSummary.safeArea.status).toBe('configured');
      expect(iBody.views[0].coverageSummary.safeArea.hasInferredRisk).toBe(false);
      expect(iBody.views[0].coverageSummary.optical.state).toBe('measured');
      expect(iBody.views[0].coverageSummary.optical.executed).toBe(true);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('outputs coverage in CLI JSON and text modes for Android, iOS, and macOS without leaking raw trees or secrets', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'ui-caliper-iface-cli-'));
    try {
      const rawMac = JSON.parse(
        await readFile(macosFixture('permission-degraded-geometry-only.json'), 'utf8'),
      ) as {
        root: {
          children: Array<Record<string, unknown>>;
        };
      };
      const templateChild = rawMac.root.children[1];
      const secretNodes = [
        {
          ...templateChild,
          id: 'secure-secret-node',
          identifier: 'secret-password-field',
          role: 'AXSecureTextField',
          roleCategory: 'field',
          title: 'Password',
          value: 'TOP_SECRET_PASSWORD_999',
        },
        {
          ...templateChild,
          id: 'plain-input-node',
          identifier: 'plain-token-field',
          role: 'AXTextField',
          roleCategory: 'field',
          title: 'API Token',
          value: 'PRIVATE_API_TOKEN_888',
        },
      ];
      rawMac.root.children = [...rawMac.root.children, ...secretNodes];
      const macSecretPath = join(dir, 'mac-secret.json');
      await writeFile(macSecretPath, JSON.stringify(rawMac), 'utf8');

      const [androidJsonRun, androidTextRun, iosTextRun, macJsonRun, macTextRun] = await Promise.all([
        runCliSubprocess([
          'mobile',
          '--platform',
          'android',
          '--tree',
          nativeFixture('android-clock.xml'),
          '--lang',
          'en',
          '--json',
        ]),
        runCliSubprocess([
          'mobile',
          '--platform',
          'android',
          '--tree',
          nativeFixture('android-clock.xml'),
          '--lang',
          'en',
        ]),
        runCliSubprocess([
          'mobile',
          '--platform',
          'ios',
          '--tree',
          nativeFixture('ios-list.json'),
          '--safe-area-top',
          '47',
          '--safe-area-bottom',
          '34',
          '--lang',
          'zh',
        ]),
        runCliSubprocess(['macos', '--capture', macSecretPath, '--lang', 'en', '--json']),
        runCliSubprocess(['macos', '--capture', macSecretPath, '--lang', 'en']),
      ]);

      expect(androidJsonRun.exitCode).toBe(0);
      const androidJson = JSON.parse(androidJsonRun.stdout) as {
        coverageSummary: {
          completeCoverageClaimed: boolean;
          opticalExecutedViews: number;
          opticalEvaluated: number | null;
          inferredSafeAreaViews: number;
        };
        views: Array<{
          platform: string;
          unit: string;
          coverage: AnalysisCoverage;
          coverageSummary: { unit: string; optical: { state: string; evaluated: number | null } };
        }>;
      };
      expect(androidJson.coverageSummary.completeCoverageClaimed).toBe(false);
      expect(androidJson.coverageSummary.opticalExecutedViews).toBe(0);
      expect(androidJson.coverageSummary.opticalEvaluated).toBeNull();
      expect(androidJson.coverageSummary.inferredSafeAreaViews).toBeGreaterThanOrEqual(1);
      expect(androidJson.views[0].platform).toBe('android');
      expect(androidJson.views[0].unit).toBe('dp');
      expect(androidJson.views[0].coverageSummary.optical.state).toBe('not-run');
      expect(androidJson.views[0].coverageSummary.optical.evaluated).toBeNull();
      expect(androidJsonRun.stdout).not.toContain('<hierarchy');

      expect(androidTextRun.exitCode).toBe(0);
      expect(androidTextRun.stdout).toContain('Coverage [Android · dp]');
      expect(androidTextRun.stdout).toContain('Not run (no screenshot)');
      expect(androidTextRun.stdout).toContain('[WARN]');
      expect(androidTextRun.stdout).toContain('does not claim complete defect coverage');

      expect(iosTextRun.exitCode).toBe(0);
      expect(iosTextRun.stdout).toContain('覆盖率 [iOS · pt]');
      expect(iosTextRun.stdout).toContain('显式配置安全区');
      expect(iosTextRun.stdout).toContain('未执行（无截图）');
      expect(iosTextRun.stdout).toContain('不宣称完整缺陷覆盖');

      expect(macJsonRun.exitCode).toBe(0);
      const macJson = JSON.parse(macJsonRun.stdout) as {
        coverageSummary: {
          completeCoverageClaimed: boolean;
          opticalExecutedViews: number;
          opticalEvaluated: number | null;
        };
        views: Array<{
          platform: string;
          unit: string;
          coverageSummary: {
            safeArea: { status: string; hasInferredRisk: boolean };
            optical: { state: string; evaluated: number | null };
          };
        }>;
      };
      expect(macJson.coverageSummary.completeCoverageClaimed).toBe(false);
      expect(macJson.coverageSummary.opticalExecutedViews).toBe(0);
      expect(macJson.coverageSummary.opticalEvaluated).toBeNull();
      expect(macJson.views[0].platform).toBe('macos');
      expect(macJson.views[0].unit).toBe('pt');
      expect(macJson.views[0].coverageSummary.safeArea.status).toBe('not-applicable');
      expect(macJson.views[0].coverageSummary.safeArea.hasInferredRisk).toBe(false);
      expect(macJson.views[0].coverageSummary.optical.state).toBe('not-run');
      expect(macJson.views[0].coverageSummary.optical.evaluated).toBeNull();
      expect(macJsonRun.stdout).not.toContain('TOP_SECRET_PASSWORD_999');
      expect(macJsonRun.stdout).not.toContain('PRIVATE_API_TOKEN_888');
      expect(macJsonRun.stdout).not.toContain('"children"');
      expect(macJson.views[0]).not.toHaveProperty('atoms');
      expect(macJson.views[0]).not.toHaveProperty('decisions');

      expect(macTextRun.exitCode).toBe(0);
      expect(macTextRun.stdout).toContain('Coverage [macOS · pt]');
      expect(macTextRun.stdout).toContain('Not applicable');
      expect(macTextRun.stdout).not.toContain('TOP_SECRET_PASSWORD_999');
      expect(macTextRun.stdout).not.toContain('PRIVATE_API_TOKEN_888');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }, 25_000);

  it('serves coverageSummary & coverage over real stdio MCP child process for Mobile and macOS offline scans', async () => {
    const reqMobile = JSON.stringify({
      jsonrpc: '2.0',
      id: 101,
      method: 'tools/call',
      params: {
        name: 'layout_probe_mobile_scan',
        arguments: {
          platform: 'android',
          treePath: nativeFixture('android-clock.xml'),
          lang: 'en',
        },
      },
    });
    const reqMac = JSON.stringify({
      jsonrpc: '2.0',
      id: 102,
      method: 'tools/call',
      params: {
        name: 'layout_probe_macos_scan',
        arguments: {
          captureJsonPath: macosFixture('bounded-truncation.json'),
          lang: 'zh',
        },
      },
    });
    const stdout = await runMcpSubprocess([reqMobile, reqMac]);

    const responses = stdout
      .trim()
      .split(/\r?\n/)
      .filter(Boolean)
      .map((line) => JSON.parse(line) as { id: number; result?: { isError: boolean; content: Array<{ text: string }> } });

    expect(responses).toHaveLength(2);
    expect(responses[0].result).toBeDefined();
    expect(responses[0].result!.isError).toBe(false);
    expect(responses[1].result).toBeDefined();
    expect(responses[1].result!.isError).toBe(false);

    const mobilePayload = JSON.parse(responses[0].result!.content[0].text) as {
      coverageSummary: { completeCoverageClaimed: boolean; opticalEvaluated: number | null };
      views: Array<{
        platform: string;
        unit: string;
        coverage: AnalysisCoverage;
        coverageSummary: { unit: string; optical: { state: string; evaluated: number | null } };
      }>;
    };
    expect(mobilePayload.coverageSummary.completeCoverageClaimed).toBe(false);
    expect(mobilePayload.coverageSummary.opticalEvaluated).toBeNull();
    expect(mobilePayload.views[0].platform).toBe('android');
    expect(mobilePayload.views[0].unit).toBe('dp');
    expect(mobilePayload.views[0].coverageSummary.optical.state).toBe('not-run');
    expect(mobilePayload.views[0]).not.toHaveProperty('atoms');

    const macPayload = JSON.parse(responses[1].result!.content[0].text) as {
      platform: string;
      unit: string;
      coverageSummary: { lang: string; completeCoverageClaimed: boolean; truncatedViews: number };
      views: Array<{
        platform: string;
        unit: string;
        coverage: AnalysisCoverage;
        coverageSummary: { safeArea: { status: string }; optical: { state: string } };
      }>;
    };
    expect(macPayload.platform).toBe('macos');
    expect(macPayload.unit).toBe('pt');
    expect(macPayload.coverageSummary.lang).toBe('zh');
    expect(macPayload.coverageSummary.completeCoverageClaimed).toBe(false);
    expect(macPayload.views[0].coverageSummary.safeArea.status).toBe('not-applicable');
    expect(macPayload.views[0].coverageSummary.optical.state).toBe('not-run');
    expect(macPayload.views[0]).not.toHaveProperty('atoms');
    expect(responses[1].result!.content[0].text).not.toContain('"axTree"');
  }, 25_000);
});
