import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

const mockScanUrls = vi.hoisted(() => vi.fn());

vi.mock('../src/adapters/web/browser.js', async () => {
  const actual = await vi.importActual<typeof import('../src/adapters/web/browser.js')>(
    '../src/adapters/web/browser.js',
  );
  return {
    ...actual,
    scanUrls: mockScanUrls,
  };
});

import * as pkg from '../src/index.js';
import { createPixelImage, encodePng } from '../src/core/png-codec.js';
import type { VisualAtom } from '../src/core/types/atom.js';
import type { PlatformKind } from '../src/core/types/base.js';
import type { AnalysisCoverage } from '../src/core/types/evidence.js';
import type { PageScanResult } from '../src/core/types/scan.js';
import {
  buildCliSummaryJson,
  formatCliReportCoverageLines,
  formatCliViewCoverageLines,
} from '../src/interfaces/coverage-output.js';
import { handleMcpJsonRpc } from '../src/interfaces/mcp/handlers.js';
import {
  coverageDisclaimer,
  formatEvidenceSource,
  safePlatformLabel,
  safeUnitLabel,
} from '../src/report/coverage/format.js';
import { summarizeReportCoverage } from '../src/report/coverage/report.js';
import { summarizeViewCoverage } from '../src/report/coverage/view.js';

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

function makeAtom(id: string): VisualAtom {
  return {
    id,
    kind: 'control',
    subKind: 'button',
    tag: 'button',
    label: `button "${id}"`,
    selector: `#${id}`,
    regionId: 'r1',
    ancestorAtomIds: [],
    rect: {
      left: 20,
      top: 40,
      right: 120,
      bottom: 84,
      width: 100,
      height: 44,
      midX: 70,
      midY: 62,
    },
  };
}

function makePageScanResult(options: {
  url?: string;
  platform?: PlatformKind;
  unit?: 'px' | 'pt' | 'dp';
  coverage?: AnalysisCoverage;
  error?: string;
  withRawAtoms?: boolean;
}): PageScanResult {
  const atoms = options.withRawAtoms ? [makeAtom('secret-btn-1')] : [];
  const result: PageScanResult & { atoms?: readonly VisualAtom[] } = {
    url: options.url ?? 'https://example.test/page',
    title: 'Test Page',
    scannedAt: '2026-12-19T00:00:00.000Z',
    platform: options.platform,
    unit: options.unit,
    viewport: { id: 'default', label: 'Default', width: 390, height: 844 },
    error: options.error,
    ...(options.withRawAtoms ? { atoms } : {}),
    analysis: {
      viewport: { width: 390, height: 844 },
      xRails: [],
      yRails: [],
      decisions: [],
      findings: [],
      metrics: {
        totalAtoms: atoms.length,
        totalXRails: 0,
        totalYRails: 0,
        strongXRails: 0,
        strongYRails: 0,
        alignedEdgeCount: 0,
        offRailEdgeCount: 0,
        newRailEdgeCount: 0,
        railCoverageRatio: 1,
        offRailRatio: 0,
        findingCount: 0,
        crossRegionFindingCount: 0,
        gridScore: 100,
      },
      perf: {
        atomsExtracted: atoms.length,
        xRailCount: 0,
        yRailCount: 0,
        analysisTimeMs: 1.5,
      },
      coverage: options.coverage,
    },
  };
  return result;
}

function makeCoverage(overrides: {
  collected?: number;
  retained?: number;
  truncated?: number;
  mobileRulesApplicable?: boolean;
  safeAreaApplicable?: boolean;
  safeAreaStatus?: AnalysisCoverage['safeArea']['status'];
  safeAreaTop?: AnalysisCoverage['safeArea']['top'];
  opticalExecuted?: boolean;
  disabledReason?: 'no-screenshot' | 'optical-disabled';
  eligible?: number;
  evaluable?: number;
  evaluated?: number;
  skippedOccluded?: number;
  skippedTruncated?: number;
} = {}): AnalysisCoverage {
  return {
    completeCoverageClaimed: false,
    atoms: {
      collected: overrides.collected ?? 10,
      retained: overrides.retained ?? 10,
      truncated: overrides.truncated ?? 0,
    },
    bounds: {
      withVisualRect: 10,
      withHitRect: 4,
      withVisibleRect: 10,
    },
    geometry: {
      railsExecuted: true,
      spacingExecuted: true,
      domRulesExecuted: false,
      mobileRulesApplicable: overrides.mobileRulesApplicable ?? false,
      truncated: (overrides.truncated ?? 0) > 0,
    },
    safeArea: {
      applicable: overrides.safeAreaApplicable ?? false,
      status: overrides.safeAreaStatus ?? 'not-applicable',
      ...(overrides.safeAreaTop ? { top: overrides.safeAreaTop } : {}),
    },
    optical: {
      executed: overrides.opticalExecuted ?? true,
      ...(overrides.disabledReason ? { disabledReason: overrides.disabledReason } : {}),
      eligible: overrides.eligible ?? 5,
      skippedOccluded: overrides.skippedOccluded ?? 0,
      skippedTruncated: overrides.skippedTruncated ?? 0,
      evaluable: overrides.evaluable ?? 5,
      evaluated: overrides.evaluated ?? 5,
      insufficientEvidence: 0,
      occludedAtoms: [],
    },
  };
}

async function runCliSubprocess(
  args: readonly string[],
): Promise<{ readonly stdout: string; readonly stderr: string; readonly exitCode: number }> {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(
      process.execPath,
      [resolve('node_modules/tsx/dist/cli.mjs'), resolve('src/interfaces/cli.ts'), ...args],
      { cwd: resolve('.'), stdio: ['pipe', 'pipe', 'pipe'] },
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
  mockScanUrls.mockReset();
});

describe('SDK root coverage exports (src/index.ts)', () => {
  it('re-exports report coverage summary helpers directly from src/report/coverage-summary.ts', () => {
    expect(pkg.summarizeViewCoverage).toBe(summarizeViewCoverage);
    expect(pkg.summarizeReportCoverage).toBe(summarizeReportCoverage);
    expect(pkg.safePlatformLabel).toBe(safePlatformLabel);
    expect(pkg.safeUnitLabel).toBe(safeUnitLabel);
    expect(pkg.formatEvidenceSource).toBe(formatEvidenceSource);
    expect(pkg.coverageDisclaimer).toBe(coverageDisclaimer);
  });

  it('enforces platform default units, unknown vs not-run vs zero, executed-only totals, and inferred vs measured separation', () => {
    expect(pkg.safeUnitLabel(undefined, 'web')).toBe('px');
    expect(pkg.safeUnitLabel(undefined, 'ios')).toBe('pt');
    expect(pkg.safeUnitLabel(undefined, 'android')).toBe('dp');
    expect(pkg.safeUnitLabel(undefined, 'macos')).toBe('pt');
    expect(pkg.safeUnitLabel(undefined, undefined)).toBe('px');

    const legacyView = makePageScanResult({ platform: 'ios' });
    const notRunView = makePageScanResult({
      platform: 'android',
      coverage: makeCoverage({
        mobileRulesApplicable: true,
        safeAreaApplicable: true,
        safeAreaStatus: 'inferred-default',
        safeAreaTop: { inset: 24, source: 'heuristic-default', confirmed: false },
        opticalExecuted: false,
        disabledReason: 'no-screenshot',
        eligible: 6,
        evaluable: 0,
        evaluated: 0,
      }),
    });
    const zeroEligibleExecutedView = makePageScanResult({
      platform: 'macos',
      coverage: makeCoverage({
        opticalExecuted: true,
        eligible: 0,
        evaluable: 0,
        evaluated: 0,
      }),
    });

    const legacySummary = pkg.summarizeViewCoverage(legacyView, 'en');
    expect(legacySummary.available).toBe(false);
    expect(legacySummary.unit).toBe('pt');
    expect(legacySummary.atoms.collected).toBeNull();
    expect(legacySummary.optical.state).toBe('unknown');
    expect(legacySummary.optical.evaluated).toBeNull();
    expect(legacySummary.safeArea.status).toBe('unknown');
    expect(legacySummary.completeCoverageClaimed).toBe(false);

    const notRunSummary = pkg.summarizeViewCoverage(notRunView, 'en');
    expect(notRunSummary.unit).toBe('dp');
    expect(notRunSummary.optical.state).toBe('not-run');
    expect(notRunSummary.optical.executed).toBe(false);
    expect(notRunSummary.optical.disabledReason).toBe('no-screenshot');
    expect(notRunSummary.optical.evaluated).toBeNull();
    expect(notRunSummary.optical.evaluable).toBeNull();
    expect(notRunSummary.safeArea.status).toBe('inferred-default');
    expect(notRunSummary.safeArea.hasInferredRisk).toBe(true);

    const zeroSummary = pkg.summarizeViewCoverage(zeroEligibleExecutedView, 'en');
    expect(zeroSummary.unit).toBe('pt');
    expect(zeroSummary.optical.state).toBe('measured');
    expect(zeroSummary.optical.executed).toBe(true);
    expect(zeroSummary.optical.eligible).toBe(0);
    expect(zeroSummary.optical.evaluated).toBe(0);
    expect(zeroSummary.safeArea.status).toBe('not-applicable');
    expect(zeroSummary.safeArea.hasInferredRisk).toBe(false);

    // Aggregate counts executed optical views only (1 executed with 0/0; not-run & legacy excluded)
    const reportSummary = pkg.summarizeReportCoverage(
      [legacyView, notRunView, zeroEligibleExecutedView],
      'en',
    );
    expect(reportSummary.completeCoverageClaimed).toBe(false);
    expect(reportSummary.viewsWithCoverage).toBe(2);
    expect(reportSummary.viewsWithoutCoverage).toBe(1);
    expect(reportSummary.opticalExecutedViews).toBe(1);
    expect(reportSummary.opticalNotRunViews).toBe(1);
    expect(reportSummary.opticalUnknownViews).toBe(1);
    expect(reportSummary.opticalEvaluated).toBe(0);
    expect(reportSummary.opticalEvaluable).toBe(0);
    expect(reportSummary.inferredSafeAreaViews).toBe(1);

    // When zero views executed optical checks, optical totals must be null (not 0)
    const noneExecutedSummary = pkg.summarizeReportCoverage([legacyView, notRunView], 'en');
    expect(noneExecutedSummary.opticalExecutedViews).toBe(0);
    expect(noneExecutedSummary.opticalEvaluated).toBeNull();
    expect(noneExecutedSummary.opticalEvaluable).toBeNull();
  });
});

describe('CLI coverage output helpers (unit & counter-examples)', () => {
  it('normalizes omitted units per platform, excludes raw atoms/trees, and formats bilingual text lines', () => {
    const androidInferred = makePageScanResult({
      url: 'android://offline',
      platform: 'android',
      withRawAtoms: true,
      coverage: makeCoverage({
        mobileRulesApplicable: true,
        safeAreaApplicable: true,
        safeAreaStatus: 'inferred-default',
        safeAreaTop: { inset: 24, source: 'heuristic-default', confirmed: false },
        opticalExecuted: false,
        disabledReason: 'optical-disabled',
        eligible: 4,
      }),
    });
    const iosLegacy = makePageScanResult({
      url: 'ios://legacy',
      platform: 'ios',
      withRawAtoms: true,
    });
    const macMeasured = makePageScanResult({
      url: 'macos://offline',
      platform: 'macos',
      withRawAtoms: true,
      coverage: makeCoverage({
        opticalExecuted: true,
        eligible: 3,
        evaluable: 3,
        evaluated: 2,
        skippedOccluded: 1,
      }),
    });

    const jsonPayload = buildCliSummaryJson([androidInferred, iosLegacy, macMeasured], {
      lang: 'en',
    });
    expect(jsonPayload.coverageSummary.completeCoverageClaimed).toBe(false);
    expect(jsonPayload.coverageSummary.viewsWithCoverage).toBe(2);
    expect(jsonPayload.coverageSummary.viewsWithoutCoverage).toBe(1);
    expect(jsonPayload.coverageSummary.opticalExecutedViews).toBe(1);
    expect(jsonPayload.coverageSummary.opticalNotRunViews).toBe(1);
    expect(jsonPayload.coverageSummary.opticalUnknownViews).toBe(1);
    expect(jsonPayload.coverageSummary.opticalEvaluated).toBe(2);
    expect(jsonPayload.coverageSummary.opticalEvaluable).toBe(3);

    expect(jsonPayload.views[0].unit).toBe('dp');
    expect(jsonPayload.views[1].unit).toBe('pt');
    expect(jsonPayload.views[2].unit).toBe('pt');
    expect(jsonPayload.views[1].coverage).toBeUndefined();
    expect((jsonPayload.views[1].coverageSummary as { available: boolean }).available).toBe(false);

    // Must not expose raw atoms, decisions, or rails in CLI JSON
    const serialized = JSON.stringify(jsonPayload);
    expect(serialized).not.toContain('secret-btn-1');
    expect(jsonPayload.views[0]).not.toHaveProperty('atoms');
    expect(jsonPayload.views[0]).not.toHaveProperty('decisions');
    expect(jsonPayload.views[0]).not.toHaveProperty('xRails');

    const enLines = formatCliViewCoverageLines(androidInferred, 'en');
    expect(enLines[0]).toContain('[Android · dp]');
    expect(enLines[0]).toContain('Not run (optical disabled)');
    expect(enLines.some((l) => l.includes('[WARN]') && l.includes('heuristic platform default'))).toBe(true);

    const legacyZhLines = formatCliViewCoverageLines(iosLegacy, 'zh');
    expect(legacyZhLines[0]).toContain('[iOS · pt]');
    expect(legacyZhLines[0]).toContain('未知（旧版结果未提供覆盖率）');

    const reportLinesEn = formatCliReportCoverageLines([androidInferred, iosLegacy, macMeasured], 'en');
    expect(reportLinesEn).toHaveLength(2);
    expect(reportLinesEn[0]).toContain('Optical measured: 2/3');
    expect(reportLinesEn[1]).toContain('does not claim complete defect coverage');
  });
});

describe('MCP compact responses (Web mock, Mobile offline, macOS offline)', () => {
  it('forwards coverage and coverageSummary on layout_probe_scan (Web) without leaking raw atoms', async () => {
    const measuredWeb = makePageScanResult({
      url: 'http://127.0.0.1:4173/ok',
      platform: 'web',
      withRawAtoms: true,
      coverage: makeCoverage({
        opticalExecuted: true,
        eligible: 4,
        evaluable: 4,
        evaluated: 4,
      }),
    });
    const disabledWeb = makePageScanResult({
      url: 'http://127.0.0.1:4173/no-opt',
      withRawAtoms: true,
      coverage: makeCoverage({
        opticalExecuted: false,
        disabledReason: 'optical-disabled',
        eligible: 5,
      }),
    });
    const legacyWeb = makePageScanResult({
      url: 'http://127.0.0.1:4173/legacy',
      withRawAtoms: true,
    });

    mockScanUrls.mockResolvedValue({
      results: [measuredWeb, disabledWeb, legacyWeb],
      reportJsonPath: '/tmp/report.json',
      reportHtmlPath: '/tmp/report.html',
    });

    const resp = await handleMcpJsonRpc({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: {
        name: 'layout_probe_scan',
        arguments: {
          urls: ['http://127.0.0.1:4173/ok'],
          lang: 'en',
        },
      },
    });
    const result = resp?.result as { isError: boolean; content: Array<{ text: string }> };
    expect(result.isError).toBe(false);
    const body = JSON.parse(result.content[0].text) as {
      coverageSummary: {
        completeCoverageClaimed: boolean;
        viewsWithCoverage: number;
        viewsWithoutCoverage: number;
        opticalExecutedViews: number;
        opticalNotRunViews: number;
        opticalUnknownViews: number;
        opticalEvaluated: number;
        opticalEvaluable: number;
      };
      views: Array<{
        platform: string;
        unit: string;
        coverage?: AnalysisCoverage;
        coverageSummary: { available: boolean; optical: { state: string; evaluated: number | null } };
      }>;
    };

    expect(body.coverageSummary.completeCoverageClaimed).toBe(false);
    expect(body.coverageSummary.viewsWithCoverage).toBe(2);
    expect(body.coverageSummary.viewsWithoutCoverage).toBe(1);
    expect(body.coverageSummary.opticalExecutedViews).toBe(1);
    expect(body.coverageSummary.opticalNotRunViews).toBe(1);
    expect(body.coverageSummary.opticalUnknownViews).toBe(1);
    expect(body.coverageSummary.opticalEvaluated).toBe(4);
    expect(body.coverageSummary.opticalEvaluable).toBe(4);

    expect(body.views[0].unit).toBe('px');
    expect(body.views[0].coverage?.optical.executed).toBe(true);
    expect(body.views[1].unit).toBe('px');
    expect(body.views[1].coverageSummary.optical.state).toBe('not-run');
    expect(body.views[1].coverageSummary.optical.evaluated).toBeNull();
    expect(body.views[2].coverage).toBeUndefined();
    expect(body.views[2].coverageSummary.available).toBe(false);
    expect(body.views[2].coverageSummary.optical.state).toBe('unknown');

    expect(result.content[0].text).not.toContain('secret-btn-1');
    expect(body.views[0]).not.toHaveProperty('atoms');
    expect(body.views[0]).not.toHaveProperty('decisions');
  });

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
      const aText = (androidNoShot?.result as { content: Array<{ text: string }> }).content[0].text;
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

      // iOS with explicit screenshot + configured safe-area (measured/configured vs inferred)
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
      const iText = (iosMeasured?.result as { content: Array<{ text: string }> }).content[0].text;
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
});

describe('Real CLI & stdio MCP subprocess coverage verification (offline fixtures)', () => {
  it('outputs coverage in CLI JSON and text modes for Android, iOS, and macOS without leaking raw trees or secrets', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'ui-caliper-iface-cli-'));
    try {
      // Build a macOS offline capture copy containing secret input values to verify zero leakage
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
        runCliSubprocess([
          'macos',
          '--capture',
          macSecretPath,
          '--lang',
          'en',
          '--json',
        ]),
        runCliSubprocess([
          'macos',
          '--capture',
          macSecretPath,
          '--lang',
          'en',
        ]),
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
    const child = spawn(
      process.execPath,
      [resolve('node_modules/tsx/dist/cli.mjs'), resolve('src/interfaces/cli.ts'), 'mcp'],
      { cwd: resolve('.'), stdio: ['pipe', 'pipe', 'pipe'] },
    );
    let stdout = '';
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      stdout += chunk;
    });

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
    child.stdin.end(`${reqMobile}\n${reqMac}\n`);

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
      .map((line) => JSON.parse(line) as { id: number; result?: { isError: boolean; content: Array<{ text: string }> } });

    expect(responses).toHaveLength(2);
    expect(responses[0].result?.isError).toBe(false);
    expect(responses[1].result?.isError).toBe(false);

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
