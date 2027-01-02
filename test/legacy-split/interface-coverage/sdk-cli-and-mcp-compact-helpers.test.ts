import { afterEach, describe, expect, it, vi } from 'vitest';

const mockScanUrls = vi.hoisted(() => vi.fn());

vi.mock('../../../src/adapters/web/browser.js', async () => {
  const actual = await vi.importActual<typeof import('../../../src/adapters/web/browser.js')>(
    '../../../src/adapters/web/browser.js',
  );
  return {
    ...actual,
    scanUrls: mockScanUrls,
  };
});

import * as pkg from '../../../src/index.js';
import type { VisualAtom } from '../../../src/core/types/atom.js';
import type { PlatformKind } from '../../../src/core/types/base.js';
import type { AnalysisCoverage } from '../../../src/core/types/evidence.js';
import type { PageScanResult } from '../../../src/core/types/scan.js';
import {
  buildCliSummaryJson,
  formatCliReportCoverageLines,
  formatCliViewCoverageLines,
} from '../../../src/interfaces/coverage-output.js';
import { handleMcpJsonRpc } from '../../../src/interfaces/mcp/handlers.js';
import {
  coverageDisclaimer,
  formatEvidenceSource,
  safePlatformLabel,
  safeUnitLabel,
} from '../../../src/report/coverage/format.js';
import { summarizeReportCoverage } from '../../../src/report/coverage/report.js';
import { summarizeViewCoverage } from '../../../src/report/coverage/view.js';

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

afterEach(() => {
  mockScanUrls.mockReset();
});

describe('SDK root coverage exports & CLI/MCP compact helpers', () => {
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

    const noneExecutedSummary = pkg.summarizeReportCoverage([legacyView, notRunView], 'en');
    expect(noneExecutedSummary.opticalExecutedViews).toBe(0);
    expect(noneExecutedSummary.opticalEvaluated).toBeNull();
    expect(noneExecutedSummary.opticalEvaluable).toBeNull();
  });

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
    expect(resp).toBeDefined();
    const result = resp!.result as { isError: boolean; content: Array<{ text: string }> };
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
    expect(body.views[0].coverage).toBeDefined();
    expect(body.views[0].coverage!.optical.executed).toBe(true);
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
});
