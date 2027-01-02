import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  analyzeAtomsAndOptical,
  buildHtmlReport,
  toReportFinding,
  writeScanReportFiles,
  type BoxRect,
  type FindingReview,
  type PageScanResult,
  type ReportFinding,
  type ReportLang,
  type VisualAtom,
} from '../../../src/index.js';
import type { ViewCoverageSummary } from '../../../src/report/coverage/format.js';
import { summarizeReportCoverage } from '../../../src/report/coverage/report.js';
import { summarizeViewCoverage } from '../../../src/report/coverage/view.js';
import { describeFinding, summarizeFinding } from '../../../src/report/finding-evidence.js';

function makeRect(left: number, top: number, width: number, height: number): BoxRect {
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

function makeButton(
  id: string,
  left: number,
  top: number,
  width = 120,
  height = 32,
  overrides: Partial<VisualAtom> = {},
): VisualAtom {
  return {
    id,
    kind: 'control',
    subKind: 'button',
    tag: 'button',
    label: id,
    selector: `#${id}`,
    regionId: 'main',
    ancestorAtomIds: [],
    rect: makeRect(left, top, width, height),
    ...overrides,
  };
}

describe('report capture evidence — inferred safe-area & legacy unknown compatibility', () => {
  it.each(['zh', 'en'] as const)(
    'distinguishes inferred safe-area risk from measured window-insets in %s',
    async (lang: ReportLang) => {
      const viewport = { id: 'iphone', label: 'iPhone', width: 390, height: 844 };
      const topBtn = makeButton('top-btn', 24, 10, 120, 44);

      const inferredAnalysis = analyzeAtomsAndOptical({
        atoms: [topBtn],
        viewport,
        platform: 'ios',
        unit: 'pt',
        lang,
      });
      const measuredAnalysis = analyzeAtomsAndOptical({
        atoms: [topBtn],
        viewport,
        platform: 'ios',
        unit: 'pt',
        lang,
        snapshotSafeArea: {
          source: 'window-insets',
          insets: { top: 47, bottom: 34 },
        },
      });
      const mixedAnalysis = analyzeAtomsAndOptical({
        atoms: [topBtn],
        viewport,
        platform: 'ios',
        unit: 'pt',
        lang,
        snapshotSafeArea: {
          source: 'window-insets',
          insets: { top: 47 },
        },
      });

      const inferredView: PageScanResult = {
        url: 'ios://App/Inferred',
        title: 'Inferred Safe Area',
        platform: 'ios',
        unit: 'pt',
        viewport,
        analysis: inferredAnalysis,
        screenshotPath: 'ios-inferred.png',
        scannedAt: '2026-12-14T00:00:00Z',
      };
      const measuredView: PageScanResult = {
        ...inferredView,
        url: 'ios://App/Measured',
        title: 'Measured Safe Area',
        analysis: measuredAnalysis,
      };
      const mixedView: PageScanResult = {
        ...inferredView,
        url: 'ios://App/Mixed',
        title: 'Mixed Safe Area',
        analysis: mixedAnalysis,
      };

      const inferredFinding = inferredAnalysis.findings.find((f) => f.rule === 'safe-area-violation')!;
      const measuredFinding = measuredAnalysis.findings.find((f) => f.rule === 'safe-area-violation')!;
      expect(inferredFinding).toBeDefined();
      expect(measuredFinding).toBeDefined();

      const inferredReportFinding = toReportFinding(inferredFinding, inferredView);
      const measuredReportFinding = toReportFinding(measuredFinding, measuredView);
      expect(inferredReportFinding.evidence.limitations).toContain('inferred-safe-area');
      expect(measuredReportFinding.evidence.limitations).not.toContain('inferred-safe-area');

      expect(summarizeFinding(inferredFinding, inferredView)).toMatchObject({
        spacingMetrics: { evidenceSource: 'heuristic-default', isInferred: true },
        evidence: { limitations: expect.arrayContaining(['inferred-safe-area']) },
      });
      expect(summarizeFinding(measuredFinding, measuredView)).toMatchObject({
        spacingMetrics: { evidenceSource: 'window-insets', isInferred: false },
      });
      expect(describeFinding(inferredReportFinding, lang, 'pt').basis).toContain(
        lang === 'en' ? 'Heuristic default' : '平台默认推断',
      );
      expect(describeFinding(measuredReportFinding, lang, 'pt').basis).toContain(
        lang === 'en' ? 'Measured window insets' : '系统窗口安全区实测',
      );

      expect(summarizeViewCoverage(inferredView, lang).safeArea).toMatchObject({
        applicable: true,
        status: 'inferred-default',
        hasInferredRisk: true,
      });
      expect(summarizeViewCoverage(measuredView, lang).safeArea).toMatchObject({
        applicable: true,
        status: 'measured',
        hasInferredRisk: false,
      });
      expect(summarizeViewCoverage(mixedView, lang).safeArea).toMatchObject({
        applicable: true,
        status: 'mixed',
        hasInferredRisk: true,
      });

      const html = buildHtmlReport([inferredView, measuredView], { lang });
      const cards = html.split('<section class="card">').slice(1);
      if (lang === 'en') {
        expect(cards[0]).toContain('Inferred platform default (unmeasured)');
        expect(cards[0]).toContain('Safe-area threshold inferred from platform default');
        expect(cards[1]).toContain('Measured device insets');
        expect(cards[1]).not.toContain('Safe-area threshold inferred from platform default');
      } else {
        expect(cards[0]).toContain('平台默认推断（未实测）');
        expect(cards[0]).toContain('安全区阈值来自平台默认推断');
        expect(cards[1]).toContain('实测设备安全区');
        expect(cards[1]).not.toContain('安全区阈值来自平台默认推断');
      }
    },
  );

  it('preserves legacy results without coverage as unknown (not zero), human reviews, deltas, and ordering', async () => {
    const viewport = { id: 'legacy', label: 'Legacy', width: 400, height: 300 };
    const flush = makeButton('flush', 30, 40);
    const unknown = makeButton('unknown', 30, 120);
    const rawAnalysis = analyzeAtomsAndOptical({
      viewport,
      lang: 'en',
      atoms: [
        { ...flush, clippedFocusEdge: 'top', clippedFocusContainerRect: flush.rect },
        { ...unknown, clippedFocusEdge: 'left' },
      ],
    });
    const review: FindingReview = {
      outcome: 'confirmed-defect',
      source: 'Audit <img src=x onerror=alert(1)>',
    };
    const findingsWithReview = rawAnalysis.findings.map((f, idx) => (idx === 0 ? { ...f, review } : f));
    const { coverage: _dropped, ...legacyAnalysisWithoutCoverage } = rawAnalysis;
    const legacyView: PageScanResult = {
      url: 'https://legacy.test/',
      title: 'Legacy Report',
      viewport,
      screenshotPath: 'legacy.png',
      scannedAt: '2026-12-01T00:00:00Z',
      analysis: {
        ...legacyAnalysisWithoutCoverage,
        findings: findingsWithReview,
      },
    };
    const modernView: PageScanResult = {
      url: 'https://modern.test/',
      title: 'Modern Report',
      viewport,
      scannedAt: '2026-12-14T00:00:00Z',
      analysis: rawAnalysis,
    };

    const dir = await mkdtemp(join(tmpdir(), 'caliper-legacy-report-'));
    try {
      const files = await writeScanReportFiles([legacyView, modernView], dir, { lang: 'en' });
      expect(files.errors).toEqual([]);
      const [savedLegacy, savedModern]: Array<{
        analysis: { findings: ReportFinding[]; coverage?: unknown };
        coverageSummary: ViewCoverageSummary;
      }> = JSON.parse(await readFile(files.reportJsonPath!, 'utf8'));
      const html = await readFile(files.reportHtmlPath!, 'utf8');

      expect(savedLegacy.analysis.coverage).toBeUndefined();
      expect(savedLegacy.coverageSummary).toMatchObject({
        available: false,
        completeCoverageClaimed: false,
        atoms: { collected: null, retained: null, truncated: null },
        safeArea: { applicable: null, status: 'unknown', hasInferredRisk: false },
        optical: { state: 'unknown', executed: null, evaluable: null, evaluated: null },
      });
      expect(savedLegacy.analysis.findings.map((f) => f.id)).toEqual(
        findingsWithReview.map((f) => f.id),
      );
      expect(savedLegacy.analysis.findings[0]).toMatchObject({
        reviewStatus: 'reviewed',
        review,
        deltaPx: -3,
      });
      expect(savedLegacy.analysis.findings[1]).toMatchObject({
        reviewStatus: 'unreviewed',
        deltaPx: null,
      });
      expect(savedModern.coverageSummary.available).toBe(true);

      const mixedAgg = summarizeReportCoverage([legacyView, modernView], 'en');
      expect(mixedAgg.viewsWithCoverage).toBe(1);
      expect(mixedAgg.viewsWithoutCoverage).toBe(1);
      expect(mixedAgg.summaryLine).toContain('1/2 views (1 unknown)');

      const legacyOnlyAgg = summarizeReportCoverage([legacyView], 'en');
      expect(legacyOnlyAgg.atomsCollected).toBeNull();
      expect(legacyOnlyAgg.opticalEvaluated).toBeNull();
      expect(legacyOnlyAgg.summaryLine).toContain('unavailable');

      expect(html).toContain('Unknown (Legacy)');
      expect(html).toContain('Audit &lt;img src=x onerror=alert(1)&gt;');
      expect(html).not.toContain('<img src=x onerror=alert(1)>');
      expect(html).toContain('<td class="mono">—</td>');
      expect(html).toContain('<td class="mono">-3px</td>');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
