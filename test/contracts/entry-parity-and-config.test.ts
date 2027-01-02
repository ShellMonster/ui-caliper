import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  analyzeAtomsAndOptical,
  handleMcpJsonRpc,
  scanMacOSWindow,
  scanMobileTarget,
  scanUrls,
} from '../../src/index.js';
import { parseCliScanArgs } from '../../src/interfaces/cli/parse-argv.js';
import type { ConfigFile } from '../../src/interfaces/request-schema.js';
import { makeAtom } from '../properties/harness.js';

const REPO_ROOT = resolve(__dirname, '../..');
const CLI_ENTRY = join(REPO_ROOT, 'src/interfaces/cli.ts');

function runCli(
  args: readonly string[],
  options: { cwd?: string; expectFail?: boolean } = {},
): { stdout: string; stderr: string; exitCode: number } {
  try {
    const stdout = execFileSync(process.execPath, ['--import', 'tsx', CLI_ENTRY, ...args], {
      cwd: options.cwd ?? REPO_ROOT,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 15_000,
    });
    return { stdout, stderr: '', exitCode: 0 };
  } catch (err) {
    const e = err as { status?: number; stdout?: string; stderr?: string };
    if (!options.expectFail) {
      throw new Error(
        `CLI unexpectedly failed (code=${e.status}): stdout=${String(e.stdout ?? '')} stderr=${String(e.stderr ?? '')}`,
      );
    }
    return {
      stdout: String(e.stdout ?? ''),
      stderr: String(e.stderr ?? ''),
      exitCode: e.status ?? 1,
    };
  }
}

describe('L-E.1 SDK / CLI / MCP Parity, Config Precedence & Zero Silent Ignored Options', () => {
  it('produces identical core diagnostics for the same offline iOS snapshot across SDK, CLI JSON, and MCP', async () => {
    const workDir = mkdtempSync(join(tmpdir(), 'caliper-parity-ios-'));
    try {
      // Deterministic iOS snapshot containing guaranteed touch-target + rail-drift + overlap findings
      const iosDump = {
        value: {
          type: 'XCUIElementTypeWindow',
          rect: { x: 0, y: 0, width: 393, height: 852 },
          children: [
            { type: 'XCUIElementTypeButton', name: 'btn_1', label: 'First', rect: { x: 20, y: 120, width: 160, height: 44 } },
            { type: 'XCUIElementTypeButton', name: 'btn_2', label: 'Second', rect: { x: 20, y: 180, width: 160, height: 44 } },
            { type: 'XCUIElementTypeButton', name: 'btn_3', label: 'Third', rect: { x: 25, y: 240, width: 160, height: 44 } },
            { type: 'XCUIElementTypeButton', name: 'tiny_btn', label: 'Tiny', rect: { x: 20, y: 310, width: 24, height: 24 } },
            { type: 'XCUIElementTypeButton', name: 'ov_a', label: 'OverlapA', rect: { x: 20, y: 380, width: 120, height: 44 } },
            { type: 'XCUIElementTypeButton', name: 'ov_b', label: 'OverlapB', rect: { x: 60, y: 390, width: 120, height: 44 } },
          ],
        },
      };
      const dumpPath = join(workDir, 'ios-snapshot.json');
      writeFileSync(dumpPath, JSON.stringify(iosDump, null, 2));

      // 1. SDK
      const sdkRes = await scanMobileTarget({
        platform: 'ios',
        treePath: dumpPath,
        captureScreenshots: 'never',
        captureCrops: false,
        checkPillOptical: false,
        lang: 'en',
      });
      expect(sdkRes.results.length).toBeGreaterThan(0);
      const sdkView = sdkRes.results[0];
      expect(sdkView.analysis.metrics.findingCount).toBeGreaterThan(0);

      // 2. CLI JSON
      const cliOutDir = join(workDir, 'cli-out');
      const cliRun = runCli([
        'mobile',
        '--platform',
        'ios',
        '--tree',
        dumpPath,
        '--out',
        cliOutDir,
        '--screenshots',
        'never',
        '--no-crops',
        '--no-pill-optical',
        '--lang',
        'en',
        '--json',
      ]);
      const cliJson = JSON.parse(cliRun.stdout) as {
        totalFindings: number;
        views: Array<{
          platform: string;
          unit: string;
          metrics: { findingCount: number; gridScore: number };
        }>;
      };
      const cliReport = JSON.parse(readFileSync(join(cliOutDir, 'report.json'), 'utf8')) as Array<{
        analysis: {
          metrics: { findingCount: number; gridScore: number };
          findings: Array<{ rule: string; deltaPx: number; subject: { selector: string } }>;
        };
      }>;

      // 3. MCP
      const mcpResp = await handleMcpJsonRpc({
        jsonrpc: '2.0',
        id: 'parity-ios',
        method: 'tools/call',
        params: {
          name: 'layout_probe_mobile_scan',
          arguments: {
            platform: 'ios',
            treePath: dumpPath,
            captureCrops: false,
            checkPillOptical: false,
            lang: 'en',
          },
        },
      });
      const mcpContent = (mcpResp?.result as { content: Array<{ text: string }> }).content[0].text;
      const mcpJson = JSON.parse(mcpContent) as {
        totalFindings: number;
        views: Array<{
          platform: string;
          unit: string;
          metrics: { findingCount: number; gridScore: number };
          findings: Array<{ rule: string; deltaPx: number; subject: { selector: string } }>;
        }>;
      };

      const sdkRules = sdkView.analysis.findings.map((f) => [f.rule, f.deltaPx]).sort();
      const cliRules = cliReport[0].analysis.findings.map((f) => [f.rule, f.deltaPx]).sort();
      const mcpRules = mcpJson.views[0].findings.map((f) => [f.rule, f.deltaPx]).sort();

      expect(cliJson.totalFindings).toBe(sdkView.analysis.metrics.findingCount);
      expect(mcpJson.totalFindings).toBe(sdkView.analysis.metrics.findingCount);
      expect(cliJson.views[0].metrics.gridScore).toBe(sdkView.analysis.metrics.gridScore);
      expect(mcpJson.views[0].metrics.gridScore).toBe(sdkView.analysis.metrics.gridScore);
      expect(cliJson.views[0].platform).toBe('ios');
      expect(mcpJson.views[0].platform).toBe('ios');
      expect(cliJson.views[0].unit).toBe('pt');
      expect(mcpJson.views[0].unit).toBe('pt');
      expect(cliRules).toEqual(sdkRules);
      expect(mcpRules).toEqual(sdkRules);
    } finally {
      rmSync(workDir, { recursive: true, force: true });
    }
  }, 20_000);

  it('produces identical diagnostics for offline macOS capture across SDK, CLI JSON, and MCP', async () => {
    const workDir = mkdtempSync(join(tmpdir(), 'caliper-parity-macos-'));
    try {
      const capturePath = join(REPO_ROOT, 'test/fixtures/macos-capture/retina-window-full.json');

      const sdkRes = await scanMacOSWindow({
        captureJsonPath: capturePath,
        captureScreenshots: 'never',
        captureCrops: false,
        checkPillOptical: false,
        lang: 'en',
      });
      const sdkView = sdkRes.results[0];
      expect(sdkView.analysis.metrics.totalAtoms).toBeGreaterThan(0);

      const cliOutDir = join(workDir, 'cli-macos');
      const cliRun = runCli([
        'macos',
        '--capture',
        capturePath,
        '--out',
        cliOutDir,
        '--screenshots',
        'never',
        '--no-crops',
        '--no-pill-optical',
        '--lang',
        'en',
        '--json',
      ]);
      const cliJson = JSON.parse(cliRun.stdout) as {
        totalFindings: number;
        views: Array<{ platform: string; unit: string; metrics: { gridScore: number } }>;
      };

      const mcpResp = await handleMcpJsonRpc({
        jsonrpc: '2.0',
        id: 'parity-macos',
        method: 'tools/call',
        params: {
          name: 'layout_probe_macos_scan',
          arguments: {
            captureJsonPath: capturePath,
            captureCrops: false,
            checkPillOptical: false,
            lang: 'en',
          },
        },
      });
      const mcpJson = JSON.parse(
        (mcpResp?.result as { content: Array<{ text: string }> }).content[0].text,
      ) as {
        totalFindings: number;
        platform: string;
        unit: string;
        views: Array<{ metrics: { gridScore: number; totalAtoms: number } }>;
      };

      expect(cliJson.totalFindings).toBe(sdkView.analysis.metrics.findingCount);
      expect(mcpJson.totalFindings).toBe(sdkView.analysis.metrics.findingCount);
      expect(cliJson.views[0].metrics.gridScore).toBe(sdkView.analysis.metrics.gridScore);
      expect(mcpJson.views[0].metrics.gridScore).toBe(sdkView.analysis.metrics.gridScore);
      expect(mcpJson.views[0].metrics.totalAtoms).toBe(sdkView.analysis.metrics.totalAtoms);
      expect(cliJson.views[0].platform).toBe('macos');
      expect(mcpJson.platform).toBe('macos');
      expect(mcpJson.unit).toBe('pt');
    } finally {
      rmSync(workDir, { recursive: true, force: true });
    }
  }, 20_000);

  it('enforces CLI precedence (explicit false/0 > caliper.config.json > default) and isolates SDK from cwd config', async () => {
    const fileCfg: ConfigFile = {
      captureCrops: true,
      checkPillOptical: true,
      waitMs: 1200,
      waitForFonts: true,
      mobileEmulation: true,
      allowHttpErrorStatus: true,
      sharedSession: true,
      exploreLayers: true,
      extendedChecks: true,
      opticalV2: true,
      rootCause: true,
    };

    // Explicit CLI false / 0 MUST beat truthy / non-zero caliper.config.json values
    const overridden = await parseCliScanArgs(
      'scan',
      [
        'https://example.test',
        '--no-crops',
        '--no-pill-optical',
        '--wait',
        '0',
        '--no-wait-for-fonts',
        '--no-mobile-emulation',
        '--no-allow-http-error-status',
        '--no-shared-session',
        '--no-explore-layers',
        '--no-extended-checks',
        '--no-optical-v2',
        '--no-root-cause',
      ],
      fileCfg,
    );
    expect(overridden.captureCrops).toBe(false);
    expect(overridden.checkPillOptical).toBe(false);
    expect(overridden.waitAfterLoadMs).toBe(0);
    expect(overridden.exploreLayers).toBe(false);
    expect(overridden.webOptions.waitForFonts).toBe(false);
    expect(overridden.webOptions.mobileEmulation).toBe(false);
    expect(overridden.webOptions.allowHttpErrorStatus).toBe(false);
    expect(overridden.webOptions.sharedSession).toBe(false);
    expect(overridden.webOptions.extendedChecks).toBe(false);
    expect(overridden.webOptions.opticalV2).toBe(false);
    expect(overridden.webOptions.rootCause).toBe(false);

    // Without explicit CLI flags, caliper.config.json beats defaults
    const fromCfg = await parseCliScanArgs('scan', ['https://example.test'], fileCfg);
    expect(fromCfg.waitAfterLoadMs).toBe(1200);
    expect(fromCfg.exploreLayers).toBe(true);
    expect(fromCfg.webOptions.extendedChecks).toBe(true);

    // Without CLI flags or config, fixed defaults apply
    const defaults = await parseCliScanArgs('scan', ['https://example.test'], {});
    expect(defaults.captureCrops).toBe(true);
    expect(defaults.checkPillOptical).toBe(true);
    expect(defaults.waitAfterLoadMs).toBe(300);
    expect(defaults.exploreLayers).toBe(false);

    // SDK must NEVER read cwd caliper.config.json (even if malformed JSON sits in cwd)
    const poisonDir = mkdtempSync(join(tmpdir(), 'caliper-sdk-no-cwd-'));
    const prevCwd = process.cwd();
    try {
      writeFileSync(join(poisonDir, 'caliper.config.json'), '{ "broken": invalid json !!!');
      process.chdir(poisonDir);
      // analyzeAtomsAndOptical & scanUrls option validation must not touch caliper.config.json
      const res = analyzeAtomsAndOptical({
        atoms: [makeAtom('a', 20, 20, 100, 36)],
        viewport: { width: 1280, height: 800 },
      });
      expect(res.metrics.totalAtoms).toBe(1);
      await expect(scanUrls({ urls: [] })).rejects.toThrow(/at least one/i);
    } finally {
      process.chdir(prevCwd);
      rmSync(poisonDir, { recursive: true, force: true });
    }
  });

  it('rejects cross-platform and unsupported/deferred options with zero silent ignores across CLI, MCP, and SDK', async () => {
    // 1. CLI cross-platform flag rejections
    const badCliCases: readonly (readonly string[])[] = [
      ['macos', '--platform', 'ios', '--capture', 'foo.json'],
      ['macos', '--viewports', '13inch', '--capture', 'foo.json'],
      ['mobile', '--platform', 'ios', '--capture', 'foo.json'],
      ['mobile', '--platform', 'ios', '--folds', '2'],
      ['scan', 'https://example.test', '--platform', 'ios'],
      ['scan', 'https://example.test', '--capture', 'foo.json'],
    ];
    for (const argv of badCliCases) {
      const r = runCli(argv, { expectFail: true });
      expect(r.exitCode).not.toBe(0);
    }

    // 2. MCP strict allowlist: forbidden Web keys (cdpUrl, storageState, dismiss) & unknown keys
    const forbiddenMcpCalls: Array<{ name: string; args: Record<string, unknown> }> = [
      { name: 'layout_probe_scan', args: { urls: ['https://example.test'], cdpUrl: 'http://127.0.0.1:9222' } },
      { name: 'layout_probe_scan', args: { urls: ['https://example.test'], storageState: '/tmp/s.json' } },
      { name: 'layout_probe_scan', args: { urls: ['https://example.test'], consentMode: 'dismiss' } },
      { name: 'layout_probe_scan', args: { urls: ['https://example.test'], unknownOption: true } },
      { name: 'layout_probe_macos_scan', args: { captureJsonPath: 'x.json', minTouchTarget: 44 } },
      { name: 'layout_probe_mobile_scan', args: { platform: 'ios', folds: 2 } },
    ];
    for (const tc of forbiddenMcpCalls) {
      const resp = await handleMcpJsonRpc({
        jsonrpc: '2.0',
        id: tc.name,
        method: 'tools/call',
        params: { name: tc.name, arguments: tc.args },
      });
      expect((resp?.error as { code?: number })?.code).toBe(-32602);
    }

    // 3. SDK rejects deferred options & macOS rejects mobile-only options
    for (const badKey of ['reducedMotion', 'aiSlop', 'tokens', 'scrollStepPx'] as const) {
      expect(() =>
        analyzeAtomsAndOptical({
          atoms: [makeAtom('a', 20, 20, 100, 36)],
          viewport: { width: 1280, height: 800 },
          [badKey]: true,
        } as never),
      ).toThrow(RangeError);
    }
    await expect(
      scanMacOSWindow({
        captureJsonPath: join(REPO_ROOT, 'test/fixtures/macos-capture/retina-window-full.json'),
        analyzerOptions: { minTouchTargetPx: 44 } as never,
      }),
    ).rejects.toThrow(RangeError);
  }, 20_000);
});
