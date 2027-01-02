import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BoxRect } from '../../../src/core/types/bounds.js';
import type { LayoutFinding } from '../../../src/core/types/l0/finding.js';
import type { ScanView } from '../../../src/core/types/scan.js';
import { runConsistencySubcommand } from '../../../src/interfaces/cli/consistency-cmd.js';
import { shouldFailCliRun } from '../../../src/interfaces/cli/exit.js';
import {
  loadOptionalConfig,
  readProtectedLayoutSpec,
  writeDefaultConfigFile,
} from '../../../src/interfaces/cli/files.js';
import { printDoctorSummary, printScanSummary } from '../../../src/interfaces/cli/summary.js';
import { runTokensSubcommand } from '../../../src/interfaces/cli/tokens-cmd.js';
import {
  buildCliSummaryJson,
  buildCompactMcpScanPayload,
  formatCliReportCoverageLines,
  formatCliViewCoverageLines,
  normalizeViewPlatformAndUnit,
  scanStatus,
} from '../../../src/interfaces/coverage-output.js';
import type { DoctorCheckResult } from '../../../src/interfaces/mcp/doctor.js';
import { importTokens } from '../../../src/interfaces/tokens/import.js';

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

function box(left: number, top: number, width: number, height: number): BoxRect {
  return {
    left,
    top,
    right: left + width,
    bottom: top + height,
    width,
    height,
    midX: left + width / 2,
    midY: top + height / 2,
  };
}

function makeFinding(id: string, rule: LayoutFinding['rule'], message: string): LayoutFinding {
  const r1 = box(16, 40, 120, 32);
  const r2 = box(20, 90, 120, 32);
  return {
    id,
    rule,
    axis: 'x',
    severity: 'error',
    deltaPx: 4,
    crossRegion: false,
    message,
    subject: {
      id: `${id}-s`,
      kind: 'control',
      tag: 'button',
      selector: `#${id}-s`,
      label: 'Save',
      rect: r1,
      regionId: 'main',
      ancestorAtomIds: [],
    },
    anchor: {
      id: `${id}-a`,
      kind: 'control',
      tag: 'button',
      selector: `#${id}-a`,
      label: 'Cancel',
      rect: r2,
      regionId: 'main',
      ancestorAtomIds: [],
    },
  };
}

function makeScanView(overrides: Partial<ScanView> = {}): ScanView {
  const findings = overrides.analysis?.findings ?? [];
  const base: ScanView = {
    url: 'http://127.0.0.1:4173/orders',
    title: 'Orders',
    platform: 'web',
    unit: 'px',
    scaleFactor: 1,
    viewport: { id: '13inch', label: '13inch', width: 1440, height: 900 },
    analysis: {
      viewport: { width: 1440, height: 900 },
      xRails: [],
      yRails: [],
      decisions: [],
      findings,
      metrics: {
        totalAtoms: 4,
        totalXRails: 1,
        totalYRails: 1,
        strongXRails: 1,
        strongYRails: 1,
        alignedEdgeCount: 12,
        offRailEdgeCount: findings.length,
        newRailEdgeCount: 0,
        railCoverageRatio: 0.9,
        offRailRatio: 0.1,
        findingCount: findings.length,
        crossRegionFindingCount: 0,
        gridScore: findings.length > 0 ? 90 : 100,
      },
      perf: {
        atomsExtracted: 4,
        extractTimeMs: 3,
        analysisTimeMs: 2,
        xRailCount: 1,
        yRailCount: 1,
      },
      coverage: {
        completeCoverageClaimed: false,
        extractionConfidence: 'normal',
        atoms: { collected: 4, retained: 4, truncated: 0 },
        bounds: {
          withVisualRect: 4,
          withHitRect: 4,
          withVisibleRect: 4,
        },
        geometry: {
          railsExecuted: true,
          spacingExecuted: true,
          domRulesExecuted: true,
          mobileRulesApplicable: false,
          truncated: false,
        },
        safeArea: {
          applicable: false,
          status: 'not-applicable',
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
  };
  return {
    ...base,
    ...overrides,
    analysis: overrides.analysis ?? base.analysis,
  };
}

describe('coverage-output: scanStatus, CLI JSON/text formatting, and exact MCP pagination boundaries', () => {
  it('accurately computes scanStatus across clean, partial image/layer errors, and allFailed views', () => {
    const clean = makeScanView();
    expect(scanStatus([clean])).toEqual({ allFailed: false, partial: false, failures: [] });

    const withImageAndLayerErr = makeScanView({
      httpStatus: 200,
      imageErrors: ['decode failed'],
      layerAttempts: [
        { triggerSelector: '#ok', label: 'OK', status: 'succeeded' },
        { triggerSelector: '#bad', label: 'Bad', status: 'failed', error: 'timeout' },
      ],
    });
    const partialRes = scanStatus([clean, withImageAndLayerErr]);
    expect(partialRes.allFailed).toBe(false);
    expect(partialRes.partial).toBe(true);
    expect(partialRes.failures).toHaveLength(2);
    expect(partialRes.failures[0]).toMatchObject({ error: 'decode failed', httpStatus: 200 });
    expect(partialRes.failures[1]).toMatchObject({ phase: 'layers', triggerSelector: '#bad', error: 'timeout' });

    const failedView = makeScanView({ error: 'ERR_CONNECTION_REFUSED', phase: 'navigation' });
    const allFailed = scanStatus([failedView]);
    expect(allFailed.allFailed).toBe(true);
    expect(allFailed.partial).toBe(false);
    expect(allFailed.failures).toHaveLength(1);
  });

  it('locks down buildCompactMcpScanPayload exact pagination edges (offset=0, exact cap, overflow, and non-zero offset)', () => {
    const f1 = makeFinding('F-1', 'x-rail-left-drift', 'Drift 1');
    const f2 = makeFinding('F-2', 'x-rail-left-drift', 'Drift 2');
    const f3 = makeFinding('F-3', 'x-rail-left-drift', 'Drift 3');
    const base1 = makeScanView().analysis;
    const base2 = makeScanView().analysis;
    const v1 = makeScanView({
      analysis: {
        ...base1,
        findings: [f1, f2],
        metrics: { ...base1.metrics, findingCount: 2, gridScore: 88 },
      },
    });
    const v2 = makeScanView({
      url: 'http://127.0.0.1:4173/detail',
      analysis: {
        ...base2,
        findings: [f3],
        metrics: { ...base2.metrics, findingCount: 1, gridScore: 94 },
      },
    });

    type CompactViewSlice = {
      readonly findings: readonly unknown[];
      readonly metrics: { readonly findingCount: number; readonly gridScore: number };
    };

    // Exact match: maxFindings === totalFindings (3) && offset === 0 -> truncated=false, no nextFindingOffset
    const exact = buildCompactMcpScanPayload([v1, v2], {
      fallbackPlatform: 'web',
      maxFindings: 3,
      findingOffset: 0,
      lang: 'en',
    });
    expect(exact.totalFindings).toBe(3);
    expect(exact.truncated).toBe(false);
    expect(exact.nextFindingOffset).toBeUndefined();
    const exactViews = exact.views as readonly CompactViewSlice[];
    expect(exactViews[0].findings).toHaveLength(2);
    expect(exactViews[1].findings).toHaveLength(1);
    expect(exactViews[0].metrics.findingCount).toBe(2);
    expect(exactViews[1].metrics.findingCount).toBe(1);

    // One fewer than total: maxFindings === 2, offset === 0 -> truncated=true, nextFindingOffset=2
    // Full per-view metrics.findingCount must stay invariant (2 and 1), never rewritten to slice length (2 and 0)
    const page1 = buildCompactMcpScanPayload([v1, v2], {
      fallbackPlatform: 'web',
      maxFindings: 2,
      findingOffset: 0,
      lang: 'en',
    });
    expect(page1.truncated).toBe(true);
    expect(page1.nextFindingOffset).toBe(2);
    const page1Views = page1.views as readonly CompactViewSlice[];
    expect(page1Views[0].findings).toHaveLength(2);
    expect(page1Views[1].findings).toHaveLength(0);
    expect(page1Views[0].metrics.findingCount).toBe(2);
    expect(page1Views[1].metrics.findingCount).toBe(1);

    // Non-zero offset reaching exact end: offset=1, maxFindings=2 -> truncated=true, no nextFindingOffset
    // View 0 slices to 1 finding on this page, yet metrics.findingCount MUST remain full view total 2 (kills M6)
    const tail = buildCompactMcpScanPayload([v1, v2], {
      fallbackPlatform: 'web',
      maxFindings: 2,
      findingOffset: 1,
      lang: 'en',
    });
    expect(tail.truncated).toBe(true);
    expect(tail.nextFindingOffset).toBeUndefined();
    const tailViews = tail.views as readonly CompactViewSlice[];
    expect(tailViews[0].findings).toHaveLength(1);
    expect(tailViews[1].findings).toHaveLength(1);
    expect(tailViews[0].metrics.findingCount).toBe(2);
    expect(tailViews[1].metrics.findingCount).toBe(1);
    expect(tailViews[0].metrics.gridScore).toBe(88);
    expect(tailViews[1].metrics.gridScore).toBe(94);

    // Empty findings: offset=0 -> truncated=false
    const empty = buildCompactMcpScanPayload([makeScanView()], {
      fallbackPlatform: 'web',
      findingOffset: 0,
      lang: 'zh',
    });
    expect(empty.totalFindings).toBe(0);
    expect(empty.truncated).toBe(false);
    expect(empty.nextFindingOffset).toBeUndefined();
  });

  it('formats CLI view & report coverage lines across zh/en, missing coverage, guidelines, specViolations, and all L3 advisory modes', () => {
    expect(formatCliReportCoverageLines([], 'en')).toEqual([]);
    const nonEmptyLines = formatCliReportCoverageLines([makeScanView()], 'en');
    expect(nonEmptyLines).toHaveLength(2);
    expect(nonEmptyLines[0]).toContain('[caliper]');

    // Unavailable coverage view (legacy view without analysis.coverage)
    const noCovView = makeScanView();
    const noCovAnalysis = { ...noCovView.analysis, coverage: undefined };
    const noCovLinesZh = formatCliViewCoverageLines({ ...noCovView, analysis: noCovAnalysis }, 'zh');
    expect(noCovLinesZh[0]).toContain('覆盖率');
    const noCovLinesEn = formatCliViewCoverageLines({ ...noCovView, analysis: noCovAnalysis }, 'en');
    expect(noCovLinesEn[0]).toContain('Coverage');

    // View with guidelines (skipped), specSkips, and L3 advisories (skipped, craft, ai-slop, all)
    const baseView = makeScanView();
    const withSkippedGuidelines = makeScanView({
      analysis: {
        ...baseView.analysis,
        guidelines: {
          version: 1,
          profile: 'web-wcag',
          state: 'skipped',
          skipReason: 'candidates-truncated',
          items: [],
          ruleSkips: [{ ruleId: 'web-target-size-minimum', skipReason: 'candidates-truncated' }],
          coverage: { eligible: 1, evaluated: 0, skipped: 1, truncated: 2 },
        },
        specViolations: [],
        specSkips: [{ ruleId: 'main-margin', skipReason: 'scope-not-found' }],
        advisories: {
          version: 1,
          mode: 'craft',
          state: 'skipped',
          skipReason: 'insufficient-evidence',
          coverage: { eligible: 0, evaluated: 0, skipped: 1, truncated: 0 },
          ruleSkips: [],
          excludedBySpec: [],
          items: [],
        },
      },
    });
    const skippedLines = formatCliViewCoverageLines(withSkippedGuidelines, 'en').join('\n');
    expect(skippedLines).toContain('Platform guidelines skipped (candidates-truncated)');
    expect(skippedLines).toContain('Truncated · 2');
    expect(skippedLines).toContain('main-margin · skipped (scope-not-found)');
    expect(skippedLines).toContain('L3 advisories (craft · non-scoring/non-gating): skipped');

    const withAllAdvisories = makeScanView({
      analysis: {
        ...baseView.analysis,
        advisories: {
          version: 1,
          mode: 'all',
          surface: 'marketing-landing',
          state: 'measured',
          coverage: { eligible: 2, evaluated: 2, skipped: 0, truncated: 0 },
          ruleSkips: [],
          excludedBySpec: [],
          items: [
            {
              id: 'type-scale-sprawl',
              atomIds: ['a1'],
              level: 'advisory',
              action: 'design-taste-review',
              autoFix: false,
              affectsScore: false,
              affectsGate: false,
              message: 'Too many font sizes',
            },
            {
              level: 'advisory',
              action: 'design-taste-review',
              autoFix: false,
              affectsScore: false,
              affectsGate: false,
              signals: [{ id: 'S1', dimension: 'structure', actual: 3, threshold: 2, sampleSize: 5, atomIds: ['a1'] }],
              message: 'Generic hero pattern',
            },
          ],
        },
      },
    });
    const allAdvLines = formatCliViewCoverageLines(withAllAdvisories, 'zh').join('\n');
    expect(allAdvLines).toContain('L3 建议（all · marketing-landing · 不计分/不阻断）：2 项');
    expect(allAdvLines).toContain('[type-scale-sprawl]');
    expect(allAdvLines).toContain('[S1]');

    // normalizeViewPlatformAndUnit identity fast-path vs normalization
    const normalized = normalizeViewPlatformAndUnit(baseView, 'web');
    expect(normalized).toBe(baseView);
    const fixedMac = normalizeViewPlatformAndUnit({ ...baseView, platform: 'macos', unit: undefined }, 'web');
    expect(fixedMac.platform).toBe('macos');
    expect(fixedMac.unit).toBe('pt');

    // buildCliSummaryJson accounts for reportWriteErrors in totalErrors
    const summaryWithErr = buildCliSummaryJson([baseView], {
      reportWriteErrors: ['disk full'],
      lang: 'en',
    });
    expect(summaryWithErr.totalErrors).toBe(1);
    expect(summaryWithErr.reportWriteErrors).toEqual(['disk full']);
    const summaryClean = buildCliSummaryJson([baseView], { lang: 'en' });
    expect(summaryClean.totalErrors).toBe(0);
    expect(summaryClean.reportWriteErrors).toBeUndefined();
  });
});

describe('CLI summary, files, exit, tokens-cmd, and consistency-cmd edge cases', () => {
  it('renders printDoctorSummary and printScanSummary in both JSON and text modes without throwing', () => {
    const logs: string[] = [];
    const errs: string[] = [];
    vi.spyOn(console, 'log').mockImplementation((msg?: unknown) => { logs.push(String(msg)); });
    vi.spyOn(console, 'error').mockImplementation((msg?: unknown) => { errs.push(String(msg)); });

    const diag: DoctorCheckResult = {
      ok: true,
      nodeVersion: 'v22.0.0',
      chromiumExecutable: '/bin/chromium',
      chromiumExists: true,
      chromiumLaunchOk: true,
      mobile: { adbAvailable: false, simctlAvailable: true, idbAvailable: false, wdaReachable: false },
      macos: {
        hostPlatform: 'darwin',
        liveCaptureSupported: true,
        offlineAnalysisAvailable: true,
        helperAvailable: true,
        helperVersion: '1.0.0',
        permissions: { accessibility: true, screenRecording: false },
      },
    };
    printDoctorSummary(diag, false);
    printDoctorSummary(diag, true);
    expect(logs.some((l) => l.includes('[caliper doctor] macOS capture:'))).toBe(true);
    expect(logs.some((l) => l.includes('"chromiumLaunchOk": true'))).toBe(true);

    const viewWithWarnings = makeScanView({
      httpStatus: 200,
      authRedirectWarning: 'Redirected to login',
      extractionDiagnosticHint: 'Zero controls found',
      opticalSkipReason: 'screenshot-failed',
      imageErrors: ['broken png'],
      layerAttempts: [{ triggerSelector: '#menu', label: 'Menu', status: 'failed', error: 'blocked' }],
      analysis: {
        ...makeScanView().analysis,
        findings: [makeFinding('F-1', 'x-rail-left-drift', 'Left edge drifted 4px')],
        metrics: { ...makeScanView().analysis.metrics, findingCount: 1 },
      },
    });
    const resText = printScanSummary(
      [viewWithWarnings, makeScanView({ error: 'nav failed' })],
      '/tmp/report.json',
      '/tmp/report.html',
      ['write failed'],
      false,
      'en',
    );
    expect(resText).toEqual({ totalFindings: 1, totalErrors: 4, hasReportWriteErrors: true });
    expect(errs.some((e) => e.includes('report write error: write failed'))).toBe(true);

    const resJson = printScanSummary([viewWithWarnings], '/tmp/r.json', undefined, undefined, true, 'zh');
    expect(resJson.totalFindings).toBe(1);
    expect(resJson.hasReportWriteErrors).toBe(false);

    // Exit decision policy
    expect(shouldFailCliRun({ totalFindings: 0, totalErrors: 0, hasReportWriteErrors: true, failOnFinding: false })).toBe(true);
    expect(shouldFailCliRun({ totalFindings: 1, totalErrors: 0, hasReportWriteErrors: false, failOnFinding: false })).toBe(false);
    expect(shouldFailCliRun({ totalFindings: 0, totalErrors: 1, hasReportWriteErrors: false, failOnFinding: true })).toBe(true);
    expect(shouldFailCliRun({ totalFindings: 0, totalErrors: 0, hasReportWriteErrors: false, failOnFinding: true })).toBe(false);
  });

  it('exercises loadOptionalConfig, writeDefaultConfigFile, readProtectedLayoutSpec, runTokensSubcommand, importTokens, and runConsistencySubcommand error boundaries', async () => {
    const dir = makeTempDir('caliper-cli-files-');
    expect(await loadOptionalConfig(dir)).toEqual({});

    const created = await writeDefaultConfigFile(dir, false);
    expect(created).toBe(join(dir, 'caliper.config.json'));
    const loaded = await loadOptionalConfig(dir);
    expect(loaded.port).toBe(5173);
    expect(loaded.waitMs).toBe(300);

    await expect(writeDefaultConfigFile(dir, false)).rejects.toThrow(/already exists/i);
    await expect(writeDefaultConfigFile(dir, true)).resolves.toBe(created);

    const specPath = join(dir, 'spec.json');
    writeFileSync(
      specPath,
      JSON.stringify({
        version: 2,
        rules: [
          {
            id: 'm1',
            platform: 'web',
            scope: 'main',
            reference: 'viewport',
            pageMargin: { unit: 'px', exact: 16 },
          },
        ],
      }),
      'utf8',
    );
    const loadedSpec = await readProtectedLayoutSpec(specPath);
    expect(loadedSpec.spec.version).toBe(2);
    expect(typeof loadedSpec.protectedInput).toBe('object');

    // tokens subcommand & importTokens guardrails
    await expect(runTokensSubcommand([])).rejects.toThrow(/Usage: caliper tokens import/i);
    await expect(runTokensSubcommand(['export'])).rejects.toThrow(/Usage: caliper tokens import/i);
    await expect(runTokensSubcommand(['import', 'a.json', 'b.json'])).rejects.toThrow(/Unexpected positional/i);
    await expect(runTokensSubcommand(['import', 'a.json', '--bad-flag'])).rejects.toThrow(/Unknown flag/i);
    await expect(runTokensSubcommand(['import', 'a.json', '--mapping'])).rejects.toThrow(/Missing value/i);
    await expect(
      importTokens({ tokensPath: 't.json', mappingPath: 'm.json', outPath: 'o.json', maxBytes: 0 }),
    ).rejects.toThrow(RangeError);
    await expect(
      importTokens({ tokensPath: '', mappingPath: 'm.json', outPath: 'o.json' }),
    ).rejects.toThrow(TypeError);

    // consistency subcommand argument & input guards
    await expect(runConsistencySubcommand([])).rejects.toThrow(/Usage: caliper consistency/i);
    await expect(runConsistencySubcommand(['r.json', '--unknown'])).rejects.toThrow(/Unknown flag/i);
    await expect(runConsistencySubcommand(['r.json', '--min-templates', '1'])).rejects.toThrow(RangeError);
    await expect(runConsistencySubcommand(['r.json', '--min-consensus', '0.5'])).rejects.toThrow(RangeError);
    await expect(runConsistencySubcommand(['r.json', '--alpha', '0'])).rejects.toThrow(RangeError);
    await expect(runConsistencySubcommand(['r.json', '--min-distinct-pages', '0'])).rejects.toThrow(RangeError);

    const badReport = join(dir, 'bad-consistency.json');
    writeFileSync(badReport, JSON.stringify({ notObservations: true }), 'utf8');
    await expect(runConsistencySubcommand([badReport])).rejects.toThrow(TypeError);

    // Valid empty-observations consistency run writes JSON + HTML when --out is given
    const obsReport = join(dir, 'obs.json');
    const outDir = join(dir, 'cons-out');
    writeFileSync(obsReport, JSON.stringify({ observations: [] }), 'utf8');
    const logs: string[] = [];
    vi.spyOn(console, 'log').mockImplementation((msg?: unknown) => { logs.push(String(msg)); });
    await runConsistencySubcommand([obsReport, '--out', outDir, '--lang', 'en', '--json']);
    const outJson = JSON.parse(readFileSync(join(outDir, 'consistency-report.json'), 'utf8')) as {
      readonly totals: { readonly rawObservations: number };
    };
    expect(outJson.totals.rawObservations).toBe(0);
    expect(readFileSync(join(outDir, 'consistency-report.html'), 'utf8')).toContain(
      'UI Caliper Cross-View Consistency Report',
    );
    expect(logs.some((l) => l.includes('consistency-report.json'))).toBe(true);
  });
});
