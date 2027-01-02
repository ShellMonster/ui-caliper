import { PassThrough } from 'node:stream';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildCliSummaryJson,
  buildCompactMcpScanPayload,
  buildCompactMcpView,
  formatCliReportCoverageLines,
  formatCliViewCoverageLines,
  normalizeViewPlatformAndUnit,
  scanStatus,
} from '../../../src/interfaces/coverage-output.js';
import { loadOptionalConfig as loadCliEntryConfig } from '../../../src/interfaces/cli/files.js';
import { printHelp } from '../../../src/interfaces/cli/help.js';
import { parseCliScanArgs } from '../../../src/interfaces/cli/parse-argv.js';
import { handleMcpJsonRpc as sdkHandleMcpJsonRpc, startStdioMcpServer as sdkStartStdioMcpServer } from '../../../src/index.js';
import { handleMcpJsonRpc } from '../../../src/interfaces/mcp/handlers.js';
import { startStdioMcpServer } from '../../../src/interfaces/mcp/stdio.js';
import { MAX_MCP_REQUEST_BYTES, MCP_PROTOCOL_VERSION } from '../../../src/interfaces/mcp/protocol.js';
import {
  buildAnalyzerOptionsFromInput,
  parseScanRequest,
  parseViewportSpec,
  VIEWPORT_PRESETS,
} from '../../../src/interfaces/request-schema.js';
import {
  summarizeReportCoverage,
  summarizeViewCoverage,
  UI_CALIPER_VERSION,
} from '../../../src/index.js';

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  vi.restoreAllMocks();
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe('CLI entry, help documentation contract, and SDK/CLI parity', () => {
  it('verifies printHelp documents every subcommand and critical security/isolation flags', () => {
    const output: string[] = [];
    vi.spyOn(console, 'log').mockImplementation((msg?: unknown) => {
      output.push(String(msg));
    });
    printHelp();
    expect(output).toHaveLength(1);
    const text = output[0];

    const requiredEntries = [
      'caliper scan',
      'caliper dev',
      'caliper mobile',
      'caliper macos',
      'caliper tokens import',
      'caliper consistency',
      'caliper doctor',
      'caliper init',
      'caliper mcp',
      '--cdp-url',
      '--storage-state',
      '--consent-mode',
      '--coverage-mode',
      '--folds',
      '--[no-]full-page',
      '--color-scheme',
      '--[no-]optical-v2',
      '--[no-]focus-probe',
      '--[no-]responsive-sweep',
      '--[no-]root-cause',
      '--advisories',
      '--surface',
      '--guidelines',
      '--layout-spec',
      '--fail-on-finding',
      '--include-screenshot',
      '--geometry-mode',
    ];
    for (const token of requiredEntries) {
      expect(text).toContain(token);
    }
  });

  it('keeps cli.ts loadOptionalConfig, request-schema, and SDK index.ts re-exports strictly identical', async () => {
    expect(sdkHandleMcpJsonRpc).toBe(handleMcpJsonRpc);
    expect(sdkStartStdioMcpServer).toBe(startStdioMcpServer);
    expect(typeof UI_CALIPER_VERSION).toBe('string');
    expect(UI_CALIPER_VERSION).toMatch(/^\d+\.\d+\.\d+/);

    const dir = makeTempDir('caliper-cli-entry-');
    expect(await loadCliEntryConfig(dir)).toEqual({});

    writeFileSync(
      join(dir, 'caliper.config.json'),
      JSON.stringify({
        viewports: ['13inch'],
        outDir: './out',
        screenshots: 'on-finding',
        captureCrops: true,
        checkPillOptical: true,
        maxCropsPerPage: 10,
        waitMs: 250,
        timeoutMs: 20_000,
        exploreLayers: false,
        maxLayersPerPage: 4,
        lang: 'en',
        advisories: 'craft',
        surface: 'app-workspace',
        port: 5173,
      }),
      'utf8',
    );
    const loaded = await loadCliEntryConfig(dir);
    expect(loaded.lang).toBe('en');
    expect(loaded.advisories).toBe('craft');
    expect(loaded.surface).toBe('app-workspace');
    expect(loaded.maxCropsPerPage).toBe(10);
    expect(loaded.port).toBe(5173);

    // CLI argv parser with empty rest inherits loaded config faithfully
    const parsedFromCfg = await parseCliScanArgs('scan', ['http://127.0.0.1:5173'], loaded);
    expect(parsedFromCfg.outDir).toBe('./out');
    expect(parsedFromCfg.waitAfterLoadMs).toBe(250);
    expect(parsedFromCfg.timeoutMs).toBe(20_000);
    expect(parsedFromCfg.maxCropsPerPage).toBe(10);
    expect(parsedFromCfg.maxLayersPerPage).toBe(4);
    expect(parsedFromCfg.analyzerOptions).toEqual({
      lang: 'en',
      advisories: 'craft',
      surface: 'app-workspace',
    });

    // Request-schema parity between direct parseScanRequest call and CLI parsed result
    const directReq = parseScanRequest({
      viewports: ['13inch'],
      outDir: './out',
      maxCropsPerPage: 10,
      waitAfterLoadMs: 250,
      timeoutMs: 20_000,
      maxLayersPerPage: 4,
      lang: 'en',
      advisories: 'craft',
      surface: 'app-workspace',
    });
    expect(buildAnalyzerOptionsFromInput(directReq, { includeMobile: false })).toEqual(
      parsedFromCfg.analyzerOptions,
    );
  });

  it('exercises stdio MCP server JSON parse error (-32700), exact 1 MiB byte-limit enforcement, and clean subsequent request recovery', async () => {
    // Lock production constants against independent literals (no R-07 self-referential sizing)
    expect(MAX_MCP_REQUEST_BYTES).toBe(1_048_576);
    expect(MCP_PROTOCOL_VERSION).toBe('2024-11-05');

    const input = new PassThrough();
    const output = new PassThrough();
    const chunks: string[] = [];
    output.on('data', (chunk: Buffer) => {
      chunks.push(chunk.toString('utf8'));
    });

    const serverDone = startStdioMcpServer(input, output);

    // 1. Malformed JSON -> -32700
    input.write('{bad json\n');
    // 2. Oversize payload strictly exceeding literal 1 MiB (1_048_576 + 1 bytes) -> -32600 without terminating stream
    const prefix = '{"jsonrpc":"2.0","id":2,"method":"ping","params":{"pad":"';
    const suffix = '"}}';
    const exactOverBytes = 1_048_577 - Buffer.byteLength(prefix, 'utf8') - Buffer.byteLength(suffix, 'utf8');
    const giantPayload = `${prefix}${'x'.repeat(exactOverBytes)}${suffix}\n`;
    expect(Buffer.byteLength(giantPayload, 'utf8') - 1).toBe(1_048_577);
    input.write(giantPayload);
    // 3. Valid initialize + ping after recovery -> literal '2024-11-05' protocolVersion and empty result
    input.write(`${JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'initialize' })}\n`);
    input.write(`${JSON.stringify({ jsonrpc: '2.0', id: 4, method: 'ping' })}\n`);
    input.end();

    await serverDone;

    const lines = chunks
      .join('')
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean)
      .map((l) => JSON.parse(l) as Record<string, unknown>);

    expect(lines).toHaveLength(4);
    expect((lines[0].error as { readonly code: number }).code).toBe(-32700);
    expect((lines[1].error as { readonly code: number }).code).toBe(-32600);
    expect((lines[1].error as { readonly message: string }).message).toContain('1048576');
    expect((lines[2].result as { readonly protocolVersion: string }).protocolVersion).toBe('2024-11-05');
    expect(lines[3]).toEqual({ jsonrpc: '2.0', id: 4, result: {} });
  });

  it('keeps SDK summarizeReportCoverage / summarizeViewCoverage consistent with CLI and MCP coverage payloads across platforms', () => {
    const makePlatformView = (platform: 'web' | 'ios' | 'android' | 'macos') => ({
      url: `${platform}://home`,
      title: 'Home',
      platform,
      unit: (platform === 'web' ? 'px' : platform === 'android' ? 'dp' : 'pt') as 'px' | 'dp' | 'pt',
      scaleFactor: platform === 'web' ? 1 : 2,
      viewport: { id: 'default', label: 'default', width: 390, height: 844 },
      analysis: {
        viewport: { width: 390, height: 844 },
        xRails: [],
        yRails: [],
        decisions: [],
        findings: [],
        metrics: {
          totalAtoms: 3,
          totalXRails: 1,
          totalYRails: 1,
          strongXRails: 1,
          strongYRails: 1,
          alignedEdgeCount: 12,
          offRailEdgeCount: 0,
          newRailEdgeCount: 0,
          railCoverageRatio: 1,
          offRailRatio: 0,
          findingCount: 0,
          crossRegionFindingCount: 0,
          gridScore: 100,
        },
        perf: { atomsExtracted: 3, analysisTimeMs: 1, xRailCount: 1, yRailCount: 1 },
        coverage: {
          completeCoverageClaimed: false as const,
          extractionConfidence: 'normal' as const,
          atoms: { collected: 3, retained: 3, truncated: 0 },
          bounds: { withVisualRect: 3, withHitRect: 3, withVisibleRect: 3 },
          geometry: {
            railsExecuted: true,
            spacingExecuted: true,
            domRulesExecuted: platform === 'web',
            mobileRulesApplicable: platform === 'ios' || platform === 'android',
            truncated: false,
          },
          safeArea: {
            applicable: platform === 'ios' || platform === 'android',
            status: (platform === 'ios' || platform === 'android' ? 'measured' : 'not-applicable') as
              | 'measured'
              | 'not-applicable',
          },
          optical: {
            executed: true,
            eligible: 2,
            skippedOccluded: 0,
            skippedTruncated: 0,
            evaluable: 2,
            evaluated: 2,
            insufficientEvidence: 0,
            occludedAtoms: [],
          },
        },
      },
      scannedAt: '2027-01-02T00:00:00.000Z',
    });

    const platforms = ['web', 'ios', 'android', 'macos'] as const;
    const views = platforms.map((p) => normalizeViewPlatformAndUnit(makePlatformView(p), p));

    const sdkReportCov = summarizeReportCoverage(views, 'en');
    const cliSummary = buildCliSummaryJson(views, { lang: 'en' });
    const mcpSummary = buildCompactMcpScanPayload(views, { fallbackPlatform: 'web', lang: 'en' });

    expect(sdkReportCov.completeCoverageClaimed).toBe(false);
    expect(cliSummary.coverageSummary).toEqual(sdkReportCov);
    expect(mcpSummary.coverageSummary).toEqual(sdkReportCov);
    expect(scanStatus(views)).toEqual({ allFailed: false, partial: false, failures: [] });
    expect(formatCliReportCoverageLines(views, 'en')).toHaveLength(2);

    for (const view of views) {
      const sdkViewCov = summarizeViewCoverage(view, 'en');
      const mcpView = buildCompactMcpView(view, 'en', {
        fallbackPlatform: view.platform ?? 'web',
        includeDeviceMeta: true,
        includeLayer: true,
        includeScreenshotPath: true,
      });
      expect(mcpView.coverageSummary).toEqual(sdkViewCov);
      expect(mcpView.unit).toBe(view.unit);
      expect(formatCliViewCoverageLines(view, 'en').length).toBeGreaterThanOrEqual(1);
    }
  });

  it('validates viewport preset resolution, custom WxH boundaries, stdio EOF/blank/notification framing, and compact view crop projections', async () => {
    // Independent literal baseline for built-in viewport presets (no R-07 Object.keys self-validation)
    const expectedPresets = [
      '13inch',
      '14inch',
      '27inch-1080p',
      '27inch-2k',
      'iphone-15',
      'pixel-8',
    ];
    expect(Object.keys(VIEWPORT_PRESETS).sort()).toEqual([...expectedPresets].sort());
    const resolvedPresets = parseViewportSpec(expectedPresets);
    expect(resolvedPresets).toHaveLength(6);
    for (let i = 0; i < expectedPresets.length; i++) {
      expect(resolvedPresets[i].id).toBe(expectedPresets[i]);
    }

    // Custom WxH boundaries: valid min 200x200 and max 7680x4320 vs out-of-range rejections
    expect(parseViewportSpec('200x200')).toEqual([
      { id: '200x200', label: '200×200', width: 200, height: 200 },
    ]);
    expect(parseViewportSpec('7680x4320')).toEqual([
      { id: '7680x4320', label: '7680×4320', width: 7680, height: 4320 },
    ]);
    expect(() => parseViewportSpec('199x200')).toThrow(RangeError);
    expect(() => parseViewportSpec('200x199')).toThrow(RangeError);
    expect(() => parseViewportSpec('7681x1000')).toThrow(RangeError);
    expect(() => parseViewportSpec('1000x4321')).toThrow(RangeError);
    expect(() => parseViewportSpec('unknown-preset')).toThrow(RangeError);
    expect(() => parseViewportSpec('')).toThrow(RangeError);
    expect(() => parseViewportSpec([])).toThrow(RangeError);

    // Stdio framing: blank lines & notifications produce zero output; trailing EOF line without '\n' still dispatches
    const input = new PassThrough();
    const output = new PassThrough();
    const outChunks: string[] = [];
    output.on('data', (chunk: Buffer) => {
      outChunks.push(chunk.toString('utf8'));
    });

    const done = startStdioMcpServer(input, output);
    input.write('\n   \n');
    input.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);
    input.write(`${JSON.stringify({ jsonrpc: '2.0', id: 'eof-1', method: 'ping' })}`);
    input.end();
    await done;

    const responses = outChunks
      .join('')
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean)
      .map((s) => JSON.parse(s) as Record<string, unknown>);
    expect(responses).toEqual([{ jsonrpc: '2.0', id: 'eof-1', result: {} }]);

    // buildCompactMcpView strips optional deviceMeta/layer/screenshotPath when flags are false and projects crops cleanly
    const richView = {
      url: 'http://127.0.0.1:4173/panel',
      title: 'Panel',
      platform: 'web' as const,
      unit: 'px' as const,
      scaleFactor: 2,
      deviceInfo: { name: 'Desktop' },
      viewport: { id: '13inch', label: '13inch', width: 1440, height: 900 },
      screenshotPath: '/tmp/panel.png',
      crops: [
        {
          id: 'CROP-1',
          findingIds: ['F-1'],
          rules: ['x-rail-left-drift' as const],
          severity: 'error' as const,
          clip: { x: 10, y: 20, width: 320, height: 140 },
          screenshotPath: '/tmp/crop-1.png',
          summary: 'Drift summary',
        },
      ],
      analysis: {
        viewport: { width: 1440, height: 900 },
        xRails: [],
        yRails: [],
        decisions: [],
        findings: [],
        metrics: {
          totalAtoms: 2,
          totalXRails: 1,
          totalYRails: 1,
          strongXRails: 1,
          strongYRails: 1,
          alignedEdgeCount: 8,
          offRailEdgeCount: 0,
          newRailEdgeCount: 0,
          railCoverageRatio: 1,
          offRailRatio: 0,
          findingCount: 0,
          crossRegionFindingCount: 0,
          gridScore: 100,
        },
        perf: { atomsExtracted: 2, analysisTimeMs: 1, xRailCount: 1, yRailCount: 1 },
      },
      scannedAt: '2027-01-02T00:00:00.000Z',
    };

    const minimal = buildCompactMcpView(richView, 'en', {
      fallbackPlatform: 'web',
      includeDeviceMeta: false,
      includeLayer: false,
      includeScreenshotPath: false,
    });
    expect('deviceInfo' in minimal).toBe(false);
    expect('screenshotPath' in minimal).toBe(false);
    expect('layer' in minimal).toBe(false);
    expect(minimal.viewport).toBe('13inch (1440x900)');
    expect(minimal.crops).toEqual([
      {
        id: 'CROP-1',
        findingIds: ['F-1'],
        severity: 'error',
        screenshotPath: '/tmp/crop-1.png',
        clip: { x: 10, y: 20, width: 320, height: 140 },
      },
    ]);
  });
});
