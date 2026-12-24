import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { planCoverage } from '../src/adapters/web/coverage/plan.js';
import {
  redactSecretsInText,
  summarizeLocalStorageInitDigests,
  summarizeStorageStateKeys,
} from '../src/adapters/web/coverage/session.js';
import {
  EXTENDED_ONLY_FINDING_RULES,
  scanUrls,
  type AdvisoryProfile,
  type AnalyzerOptions,
  type CoreAtomAnalysisInput,
  type LayoutSpec,
  type MacOSScanOptions,
  type MobileScanOptions,
  type ScanTargetOptions,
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
  it('[#6] keeps unified v0.9.0 AnalyzerOptions strict types for LayoutSpec v2 and AdvisoryProfile', () => {
    const opts: AnalyzerOptions = {
      guidelines: 'auto',
      layoutSpec: {
        version: 2,
        rules: [{ id: 'm', platform: 'web', scope: 'main', reference: 'viewport', pageMargin: { unit: 'px', exact: 16 } }],
      },
      advisories: 'craft',
    };
    const specRead: LayoutSpec | undefined = opts.layoutSpec;
    const advRead: AdvisoryProfile | undefined = opts.advisories;
    expect(specRead?.version).toBe(2);
    expect(advRead).toBe('craft');

    const withTokens: AnalyzerOptions = {
      ...opts,
      advisories: 'ai-slop',
      layoutSpec: {
        version: 2,
        designTokens: [{ id: 't', platform: 'web', scope: 'page', unit: 'px', tolerance: 1, values: { spacing: [8, 16] } }],
      },
    };
    expect(withTokens.advisories).toBe('ai-slop');
    expect(withTokens.layoutSpec?.version).toBe(2);
    expect(EXTENDED_ONLY_FINDING_RULES.length).toBe(4);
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
          expected: /metrics must include valid integer/i,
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

    for (const ruleId of EXTENDED_ONLY_FINDING_RULES) {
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

  it('[R2 #1] redacts query secrets even when URL pathnames contain parentheses or single quotes', () => {
    const msg =
      `page.goto: net::ERR_CONNECTION_REFUSED at http://127.0.0.1:1/broken(foo)?access_token=TEST_PARENS (ref: http://user:pass@127.0.0.1:1/a(b)?secret=XYZ) and http://127.0.0.1:1/foo'bar?code=TEST_QUOTE and 'http://127.0.0.1:1/wrap?code=TEST_WRAPPED'`;
    const scrubbed = redactSecretsInText(msg);
    expect(scrubbed).not.toContain('access_token');
    expect(scrubbed).not.toContain('TEST_PARENS');
    expect(scrubbed).not.toContain('user:pass');
    expect(scrubbed).not.toContain('XYZ');
    expect(scrubbed).not.toContain('TEST_QUOTE');
    expect(scrubbed).not.toContain('TEST_WRAPPED');
    expect(scrubbed).not.toContain('?code=');
    expect(scrubbed).toContain('http://127.0.0.1:1/broken(foo)');
    expect(scrubbed).toContain('(ref: http://127.0.0.1:1/a(b))');
    expect(scrubbed).toContain(`http://127.0.0.1:1/foo'bar`);
    expect(scrubbed).toContain(`'http://127.0.0.1:1/wrap'`);
  });

  it('[R3 #2 unit] hashes both keys and values (one-way) for localStorageInit and storageState so same-key different-value sessions diverge without leaking values', () => {
    const lsA = summarizeLocalStorageInitDigests({ token: 'userA_secret' });
    const lsB = summarizeLocalStorageInitDigests({ token: 'userB_secret' });
    expect(lsA).toBeDefined();
    expect(lsB).toBeDefined();
    expect(lsA).not.toEqual(lsB);
    expect(JSON.stringify(lsA)).not.toContain('userA_secret');
    expect(JSON.stringify(lsB)).not.toContain('userB_secret');

    const stA = summarizeStorageStateKeys({
      cookies: [{ name: 'sid', value: 'cookieA', domain: '127.0.0.1', path: '/' }],
      origins: [{ origin: 'http://127.0.0.1', localStorage: [{ name: 'k', value: 'valA' }] }],
    });
    const stB = summarizeStorageStateKeys({
      cookies: [{ name: 'sid', value: 'cookieB', domain: '127.0.0.1', path: '/' }],
      origins: [{ origin: 'http://127.0.0.1', localStorage: [{ name: 'k', value: 'valB' }] }],
    });
    expect(stA).not.toEqual(stB);
    expect(JSON.stringify(stA)).not.toContain('cookieA');
    expect(JSON.stringify(stA)).not.toContain('valA');
    expect(JSON.stringify(stB)).not.toContain('cookieB');
    expect(JSON.stringify(stB)).not.toContain('valB');
  });

  it('[R2 #3] preserves strict legacy TS assignability for scanUrls, CoreAtomAnalysisInput, MobileScanOptions, and MacOSScanOptions', () => {
    const checkTypes = (
      scanArg: Parameters<typeof scanUrls>[0],
      coreInput: CoreAtomAnalysisInput,
      mobileOpts: MobileScanOptions,
      macOpts: MacOSScanOptions,
    ) => {
      const target: ScanTargetOptions = scanArg;
      const a1: AnalyzerOptions | undefined = target.analyzerOptions;
      const a2: AnalyzerOptions | undefined = coreInput.analyzerOptions;
      const a3: AnalyzerOptions | undefined = mobileOpts.analyzerOptions;
      const a4: AnalyzerOptions | undefined = macOpts.analyzerOptions;
      return [a1, a2, a3, a4];
    };
    expect(typeof checkTypes).toBe('function');
  });

  it('[R2 #5] rejects contradictory findingCount (0.5 or mismatch with findings.length) and malformed subject/anchor rect pre-scan', async () => {
    const root = mkdtempSync(join(tmpdir(), 'caliper-r2-b5-'));
    try {
      const makeFinding = () => ({
        id: 'F-1',
        rule: 'low-contrast-text',
        axis: 'optical',
        severity: 'error',
        deltaPx: -2.1,
        message: 'Low contrast',
        subject: {
          id: 'a1',
          selector: '#pay',
          kind: 'control',
          rect: { left: 10, top: 20, right: 90, bottom: 52, width: 80, height: 32, midX: 50, midY: 36 },
        },
        anchor: {
          id: 'a1',
          selector: '#pay',
          kind: 'control',
          rect: { left: 10, top: 20, right: 90, bottom: 52, width: 80, height: 32, midX: 50, midY: 36 },
        },
      });

      const cases: Array<{ name: string; mutate: (v: Record<string, unknown>) => void; expected: RegExp }> = [
        {
          name: 'fractional findingCount 0.5',
          mutate: (v) => {
            ((v.analysis as Record<string, unknown>).metrics as Record<string, unknown>).findingCount = 0.5;
          },
          expected: /integer.*findingCount/i,
        },
        {
          name: 'findingCount 0 with findings.length 1',
          mutate: (v) => {
            const analysis = v.analysis as Record<string, unknown>;
            analysis.findings = [makeFinding()];
            (analysis.metrics as Record<string, unknown>).findingCount = 0;
          },
          expected: /findingCount matching findings\.length/i,
        },
        {
          name: 'empty subject.rect {}',
          mutate: (v) => {
            const analysis = v.analysis as Record<string, unknown>;
            const f = makeFinding();
            f.subject.rect = {} as never;
            analysis.findings = [f];
            (analysis.metrics as Record<string, unknown>).findingCount = 1;
          },
          expected: /subject\.rect\.left must be a finite number/i,
        },
        {
          name: 'negative anchor.rect.width',
          mutate: (v) => {
            const analysis = v.analysis as Record<string, unknown>;
            const f = makeFinding();
            f.anchor.rect = { left: 0, top: 0, right: -5, bottom: 20, width: -5, height: 20, midX: -2.5, midY: 10 };
            analysis.findings = [f];
            (analysis.metrics as Record<string, unknown>).findingCount = 1;
          },
          expected: /anchor\.rect\.width and height must be non-negative/i,
        },
      ];

      for (const tc of cases) {
        const view = makeMinimalValidView() as unknown as Record<string, unknown>;
        tc.mutate(view);
        const p = join(root, `${tc.name.replace(/\W+/g, '_')}.json`);
        writeFileSync(p, JSON.stringify([view]));

        let scans = 0;
        await expect(
          handleDiff(
            5,
            { beforeReportJsonPath: p, scan: { urls: ['http://127.0.0.1:4173/'] } },
            {
              readOptions: { allowedRootDir: root },
              runWebScan: async () => {
                scans++;
                return { results: [] };
              },
            },
          ),
        ).rejects.toThrow(tc.expected);
        expect(scans).toBe(0);
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
