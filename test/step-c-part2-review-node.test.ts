import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { planCoverage } from '../src/adapters/web/coverage/plan.js';
import {
  ADDED_FINDING_RULES_083,
  type AdvisoryMode083,
  type AnalyzerOptions,
  type AnalyzerOptions084,
  type LayoutSpec,
} from '../src/index.js';
import { parseCliScanArgs } from '../src/interfaces/cli/parse-argv.js';
import { handleDiff } from '../src/interfaces/mcp/diff/handle.js';
import {
  assertOutputDoesNotOverwriteBaseline,
  readBeforeReportFile,
} from '../src/interfaces/mcp/diff/read.js';
import { parseConfigFile, parseScanRequest } from '../src/interfaces/request-schema.js';
import { parseCoverageOptions } from '../src/interfaces/requests/coverage/options.js';

const REPO_ROOT = resolve(import.meta.dirname, '..');

function makeMinimalValidView() {
  return {
    url: 'http://127.0.0.1:4173/',
    title: 'Sample',
    platform: 'web',
    unit: 'px',
    scaleFactor: 2,
    viewport: { id: '13inch', label: '13inch', width: 1280, height: 800 },
    analysis: {
      viewport: { width: 1280, height: 800 },
      xRails: [],
      yRails: [],
      decisions: [],
      findings: [],
      metrics: {
        totalAtoms: 10,
        totalXRails: 1,
        totalYRails: 1,
        strongXRails: 1,
        strongYRails: 1,
        alignedEdgeCount: 20,
        offRailEdgeCount: 0,
        newRailEdgeCount: 0,
        railCoverageRatio: 1,
        offRailRatio: 0,
        findingCount: 0,
        crossRegionFindingCount: 0,
        gridScore: 100,
      },
      perf: {
        atomsExtracted: 10,
        xRailCount: 1,
        yRailCount: 1,
        analysisTimeMs: 1.5,
      },
    },
    scannedAt: '2026-12-23T00:00:00.000Z',
  };
}

describe('Step C-Part2 Blind Review Regressions (Node)', () => {
  it('[#6] keeps legacy 0.8.1/0.8.3 AnalyzerOptions strict types intact alongside widened AnalyzerOptions084', () => {
    const legacyOpts: AnalyzerOptions = {
      guidelines: 'auto',
      layoutSpec: { version: 1, rules: [] },
      advisories: 'craft',
    };
    const specRead: LayoutSpec | undefined = legacyOpts.layoutSpec;
    const advRead: AdvisoryMode083 | undefined = legacyOpts.advisories;
    expect(specRead?.version).toBe(1);
    expect(advRead).toBe('craft');

    const widened: AnalyzerOptions084 = {
      ...legacyOpts,
      advisories: 'ai-slop',
      layoutSpec: { version: 2, rules: [], designTokens: [] },
    };
    expect(widened.advisories).toBe('ai-slop');
    expect(widened.layoutSpec?.version).toBe(2);
  });

  it('[#9] rejects invalid baseline viewport (width <= 0 / height <= 0) and empty metrics/perf BEFORE launching browser scan', async () => {
    const root = mkdtempSync(join(tmpdir(), 'caliper-b9-baseline-'));
    try {
      const invalidPayloads: Array<{ name: string; mutate: (v: Record<string, unknown>) => void; expected: RegExp }> = [
        {
          name: 'negative viewport width & zero height',
          mutate: (v) => {
            v.viewport = { id: 'bad', label: 'bad', width: -10, height: 0 };
          },
          expected: /positive finite width and height/i,
        },
        {
          name: 'zero analysis.viewport height',
          mutate: (v) => {
            (v.analysis as Record<string, unknown>).viewport = { width: 1280, height: 0 };
          },
          expected: /positive viewport/i,
        },
        {
          name: 'empty metrics object',
          mutate: (v) => {
            (v.analysis as Record<string, unknown>).metrics = {};
          },
          expected: /metrics must include valid numeric/i,
        },
        {
          name: 'empty perf object',
          mutate: (v) => {
            (v.analysis as Record<string, unknown>).perf = {};
          },
          expected: /perf must include valid numeric/i,
        },
      ];

      for (const tc of invalidPayloads) {
        const view = makeMinimalValidView() as unknown as Record<string, unknown>;
        tc.mutate(view);
        const baselinePath = join(root, `${tc.name.replace(/\W+/g, '_')}.json`);
        writeFileSync(baselinePath, JSON.stringify([view]));

        expect(() => readBeforeReportFile(baselinePath, { allowedRootDir: root })).toThrow(tc.expected);

        let scanInvocations = 0;
        await expect(
          handleDiff(
            1,
            {
              beforeReportJsonPath: baselinePath,
              scan: { urls: ['http://127.0.0.1:4173/'], viewports: ['13inch'] },
            },
            {
              readOptions: { allowedRootDir: root },
              runWebScan: async () => {
                scanInvocations++;
                return { results: [] };
              },
            },
          ),
        ).rejects.toThrow(tc.expected);
        expect(scanInvocations).toBe(0);
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('[#3 unit] rejects outDir/screenshots and outDir/screenshots/crops symlinks escaping authorized root before scan', async () => {
    const root = mkdtempSync(join(tmpdir(), 'caliper-b3-root-'));
    const outside = mkdtempSync(join(tmpdir(), 'caliper-b3-outside-'));
    try {
      const baselinePath = join(root, 'before.json');
      writeFileSync(baselinePath, JSON.stringify([makeMinimalValidView()]));
      const pinned = readBeforeReportFile(baselinePath, { allowedRootDir: root });

      const out1 = join(root, 'out-sym-shots');
      mkdirSync(out1, { recursive: true });
      symlinkSync(outside, join(out1, 'screenshots'));

      expect(() =>
        assertOutputDoesNotOverwriteBaseline(out1, pinned, { allowedRootDir: root }),
      ).toThrow(/symbolic link|outside/i);

      let scanCalls = 0;
      await expect(
        handleDiff(
          2,
          {
            beforeReportJsonPath: baselinePath,
            scan: { urls: ['http://127.0.0.1:4173/'], outDir: out1 },
          },
          {
            readOptions: { allowedRootDir: root },
            runWebScan: async () => {
              scanCalls++;
              return { results: [] };
            },
          },
        ),
      ).rejects.toThrow(/symbolic link|outside/i);
      expect(scanCalls).toBe(0);

      const out2 = join(root, 'out-sym-crops');
      mkdirSync(join(out2, 'screenshots'), { recursive: true });
      symlinkSync(outside, join(out2, 'screenshots', 'crops'));
      expect(() =>
        assertOutputDoesNotOverwriteBaseline(out2, pinned, { allowedRootDir: root }),
      ).toThrow(/symbolic link|outside/i);
    } finally {
      rmSync(root, { recursive: true, force: true });
      rmSync(outside, { recursive: true, force: true });
    }
  });

  it('[#10] rejects --cdp-url with explicit viewport or colorScheme AND lets --no-full-page override config fullPage:true back to legacy', async () => {
    // 1. Explicit viewport with cdpUrl MUST be rejected across CLI, request-schema, and planCoverage
    await expect(
      parseCliScanArgs(
        'scan',
        ['http://127.0.0.1:4173/', '--cdp-url', 'http://127.0.0.1:9222', '--viewports', '640x480'],
        {},
      ),
    ).rejects.toThrow(/cdpUrl.*viewports/i);

    expect(() =>
      parseScanRequest({
        cdpUrl: 'http://127.0.0.1:9222',
        viewports: ['640x480'],
      }),
    ).toThrow(/cdpUrl.*viewports/i);

    expect(() =>
      planCoverage({
        urls: ['http://127.0.0.1:4173/'],
        cdpUrl: 'http://127.0.0.1:9222',
        viewports: ['640x480'],
      }),
    ).toThrow(/cdpUrl.*viewports/i);

    // 2. Explicit colorScheme (dark or light) with cdpUrl MUST be rejected
    await expect(
      parseCliScanArgs(
        'scan',
        ['http://127.0.0.1:4173/', '--cdp-url', 'http://127.0.0.1:9222', '--color-scheme', 'dark'],
        {},
      ),
    ).rejects.toThrow(/cdpUrl.*colorScheme/i);

    expect(() =>
      parseCoverageOptions({ cdpUrl: 'http://127.0.0.1:9222', colorScheme: 'dark' }),
    ).toThrow(/cdpUrl.*colorScheme/i);

    expect(() =>
      planCoverage({
        urls: ['http://127.0.0.1:4173/'],
        cdpUrl: 'http://127.0.0.1:9222',
        colorScheme: 'light',
      }),
    ).toThrow(/cdpUrl.*colorScheme/i);

    // 3. Valid --cdp-url without explicit viewport or colorScheme still parses cleanly
    const validCdp = await parseCliScanArgs(
      'scan',
      ['http://127.0.0.1:4173/', '--cdp-url', 'http://127.0.0.1:9222'],
      {},
    );
    expect(validCdp.webOptions.cdpUrl).toBe('http://127.0.0.1:9222');
    expect(validCdp.explicitViewports).toBe(false);

    // 4. --no-full-page overrides caliper.config.json { fullPage: true } AND returns to legacy (not stuck in enhanced!)
    const cfgFromFile = parseConfigFile({ fullPage: true });
    expect(cfgFromFile.fullPage).toBe(true);
    expect(cfgFromFile.coverageMode).toBeUndefined();

    const overridden = await parseCliScanArgs(
      'scan',
      ['http://127.0.0.1:4173/', '--no-full-page'],
      cfgFromFile,
    );
    expect(overridden.webOptions.fullPage).toBe(false);
    expect(overridden.webOptions.coverageMode).toBeUndefined();

    // Without --no-full-page, config fullPage: true still enters enhanced mode automatically
    const inherited = await parseCliScanArgs('scan', ['http://127.0.0.1:4173/'], cfgFromFile);
    expect(inherited.webOptions.fullPage).toBe(true);
    expect(inherited.webOptions.coverageMode).toBe('enhanced');
  });

  it('[#11] keeps README.md and README.zh-CN.md 100% accurate against EXTENDED_RULE_CATALOG (no fabricated rule IDs)', () => {
    const readmeEn = readFileSync(join(REPO_ROOT, 'README.md'), 'utf8');
    const readmeZh = readFileSync(join(REPO_ROOT, 'README.zh-CN.md'), 'utf8');

    for (const ruleId of ADDED_FINDING_RULES_083) {
      expect(readmeEn, `README.md missing real 0.8.3 extended rule ${ruleId}`).toContain(ruleId);
      expect(readmeZh, `README.zh-CN.md missing real 0.8.3 extended rule ${ruleId}`).toContain(ruleId);
    }

    const fabricated = [
      'table-header-width-mismatch',
      'text-truncation-silent',
      'fixed-overlay-occlusion',
    ];
    for (const fake of fabricated) {
      expect(readmeEn, `README.md must not mention fabricated rule ${fake}`).not.toContain(fake);
      expect(readmeZh, `README.zh-CN.md must not mention fabricated rule ${fake}`).not.toContain(fake);
    }
  });
});
