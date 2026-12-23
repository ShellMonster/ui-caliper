import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  analyzeAtomsAndOptical,
  buildHtmlReport,
  createPixelImage,
  toReportFinding,
  writeScanReportFiles,
  type BoxRect,
  type FindingReview,
  type PageScanResult,
  type ReportFinding,
  type ReportLang,
  type VisualAtom,
} from '../src/index.js';
import type { ViewCoverageSummary } from '../src/report/coverage/format.js';
import { summarizeReportCoverage } from '../src/report/coverage/report.js';
import { summarizeViewCoverage } from '../src/report/coverage/view.js';
import { describeFinding, summarizeFinding } from '../src/report/finding-evidence.js';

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

function makePillImage(width: number, height: number, pills: BoxRect[]) {
  const image = createPixelImage(width, height, [255, 255, 255, 255]);
  const fill = (x: number, y: number, w: number, h: number, color: [number, number, number, number]) => {
    for (let row = Math.max(0, y); row < Math.min(height, y + h); row++) {
      for (let col = Math.max(0, x); col < Math.min(width, x + w); col++) {
        image.data.set(color, (row * width + col) * 4);
      }
    }
  };
  for (const r of pills) {
    fill(r.left, r.top, r.width, r.height, [241, 245, 249, 255]);
    // Centered dark ink inside pill
    fill(r.left + 20, r.top + 11, Math.max(12, r.width - 40), 10, [15, 23, 42, 255]);
  }
  return image;
}

describe('report capture evidence, coverage, and macOS/pt mapping', () => {
  it('maps macOS platform and pt unit accurately across JSON, HTML, and summary', async () => {
    const viewport = { id: 'macos-window', label: 'macOS Window', width: 900, height: 600 };
    const atoms: VisualAtom[] = [
      makeButton('a1', 40, 10, 120, 28),
      makeButton('a2', 43, 56, 120, 28),
    ];
    const analysis = analyzeAtomsAndOptical({
      atoms,
      viewport,
      platform: 'macos',
      unit: 'pt',
      lang: 'en',
    });

    const explicitPtView: PageScanResult = {
      url: 'macos://DemoApp/MainWindow',
      title: 'DemoApp Settings',
      platform: 'macos',
      unit: 'pt',
      scaleFactor: 2,
      viewport,
      analysis,
      scannedAt: '2026-12-14T00:00:00Z',
    };
    const omittedUnitMacView: PageScanResult = {
      ...explicitPtView,
      unit: undefined,
    };

    const dir = await mkdtemp(join(tmpdir(), 'caliper-macos-report-'));
    try {
      const files = await writeScanReportFiles([explicitPtView, omittedUnitMacView], dir, { lang: 'en' });
      expect(files.errors).toEqual([]);
      const saved: Array<{
        platform?: string;
        unit?: string;
        analysis: PageScanResult['analysis'];
        coverageSummary: ViewCoverageSummary;
      }> = JSON.parse(await readFile(files.reportJsonPath!, 'utf8'));
      const html = await readFile(files.reportHtmlPath!, 'utf8');

      expect(saved).toHaveLength(2);
      expect(saved[0].platform).toBe('macos');
      expect(saved[0].unit).toBe('pt');
      expect(saved[0].analysis.coverage?.geometry.mobileRulesApplicable).toBe(false);
      expect(saved[0].analysis.coverage?.safeArea.status).toBe('not-applicable');
      expect(saved[0].coverageSummary).toMatchObject({
        platformLabel: 'macOS',
        unit: 'pt',
        available: true,
        completeCoverageClaimed: false,
        safeArea: { applicable: false, status: 'not-applicable', hasInferredRisk: false },
      });
      // Omitted unit on macOS still resolves to pt in summary and HTML.
      expect(saved[1].coverageSummary.platformLabel).toBe('macOS');
      expect(saved[1].coverageSummary.unit).toBe('pt');

      expect(html).toContain('<span class="plat-badge">macOS</span>');
      expect(html).toContain('(900×600pt)');
      expect(html).not.toContain('(900×600px)');
      expect(html).toContain('mobile rules N/A');
      expect(html).toContain('Not applicable');
      expect(html).toContain('does not claim complete defect coverage or accuracy');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it.each(['zh', 'en'] as const)(
    'surfaces atoms retention/truncation, optical measured/occluded/truncated, and escapes XSS in %s',
    async (lang: ReportLang) => {
      const viewport = { id: 'desktop', label: 'Desktop', width: 500, height: 320 };
      const p1 = makeButton('a1-pill-ok', 30, 40, 120, 32, {
        subKind: 'pill',
        isPillCandidate: true,
        text: 'Active',
        visualRect: makeRect(30, 40, 120, 32),
        visibleRect: makeRect(30, 40, 120, 32),
      });
      const p2 = makeButton('a2-pill-occ', 30, 90, 120, 32, {
        subKind: 'pill',
        isPillCandidate: true,
        text: 'Hidden',
        label: 'Occluded <script>alert("xss")</script>',
        hitRect: makeRect(26, 84, 128, 44),
      });
      const p3 = makeButton('a3-pill-cap', 30, 140, 120, 32, {
        subKind: 'pill',
        isPillCandidate: true,
        text: 'Capped',
      });
      const p4 = makeButton('z4-atom-trunc', 30, 190, 120, 32);

      const image = makePillImage(500, 320, [p1.rect, p2.rect, p3.rect]);
      const analysis = analyzeAtomsAndOptical({
        atoms: [p1, p2, p3, p4],
        viewport,
        platform: 'web',
        unit: 'px',
        lang,
        decodedScreenshot: image,
        opticalOcclusions: [makeRect(20, 85, 140, 42)],
        analyzerOptions: { maxAtoms: 3, lang },
        pillOpticalOptions: { maxPillsChecked: 1 },
      });

      const view: PageScanResult = {
        url: 'https://example.test/dashboard',
        title: 'Coverage Dashboard',
        platform: 'web',
        unit: 'px',
        viewport,
        analysis,
        screenshotPath: 'dashboard.png',
        scannedAt: '2026-12-14T00:00:00Z',
      };

      const dir = await mkdtemp(join(tmpdir(), `caliper-cov-${lang}-`));
      try {
        const files = await writeScanReportFiles([view], dir, { lang });
        expect(files.errors).toEqual([]);
        const [saved]: Array<{
          analysis: PageScanResult['analysis'];
          coverageSummary: ViewCoverageSummary;
        }> = JSON.parse(await readFile(files.reportJsonPath!, 'utf8'));
        const html = await readFile(files.reportHtmlPath!, 'utf8');

        expect(saved.analysis.coverage).toMatchObject({
          completeCoverageClaimed: false,
          atoms: { collected: 4, retained: 3, truncated: 1 },
          bounds: { withVisualRect: 1, withHitRect: 1, withVisibleRect: 1 },
          geometry: { railsExecuted: true, spacingExecuted: true, domRulesExecuted: true, truncated: true },
          optical: {
            executed: true,
            eligible: 3,
            skippedOccluded: 1,
            skippedTruncated: 1,
            evaluable: 1,
            evaluated: 1,
          },
        });
        expect(saved.coverageSummary).toMatchObject({
          lang,
          available: true,
          completeCoverageClaimed: false,
          atoms: { collected: 4, retained: 3, truncated: 1 },
          optical: {
            state: 'measured',
            executed: true,
            eligible: 3,
            evaluable: 1,
            evaluated: 1,
            skippedOccluded: 1,
            skippedTruncated: 1,
          },
          hasLimitations: true,
        });

        expect(html).not.toContain('<script>alert("xss")</script>');
        expect(html).toContain('Occluded &lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;');
        if (lang === 'en') {
          expect(html).toContain('3/4 retained (1 truncated)');
          expect(html).toContain('Executed · 1/1 measured (eligible 3, occluded 1, truncated 1)');
          expect(html).toContain('does not claim complete defect coverage or accuracy');
        } else {
          expect(html).toContain('保留 3/4（截断 1）');
          expect(html).toContain('已执行 · 实测 1/1（候选 3，遮挡跳过 1，截断跳过 1）');
          expect(html).toContain('不宣称完整缺陷覆盖或准确率');
        }
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    },
  );

  it('distinguishes optical not-run, executed-with-zero-eligible, and spacing-disabled from zero', () => {
    const viewport = { id: 'v1', label: 'V1', width: 400, height: 300 };
    const pill = makeButton('p1', 30, 40, 120, 32, { subKind: 'pill', isPillCandidate: true, text: 'Save' });
    const heading: VisualAtom = {
      id: 'h1',
      kind: 'heading',
      subKind: 'heading',
      tag: 'h1',
      label: 'Title',
      selector: 'h1',
      regionId: 'main',
      ancestorAtomIds: [],
      rect: makeRect(30, 40, 160, 28),
    };

    const noScreenshot: PageScanResult = {
      url: 'about:blank',
      title: 'No Screenshot',
      viewport,
      scannedAt: '2026-12-14T00:00:00Z',
      analysis: analyzeAtomsAndOptical({ atoms: [pill], viewport, lang: 'en' }),
    };
    const opticalDisabled: PageScanResult = {
      url: 'about:blank',
      title: 'Optical Disabled',
      viewport,
      scannedAt: '2026-12-14T00:00:00Z',
      analysis: analyzeAtomsAndOptical({
        atoms: [pill],
        viewport,
        lang: 'en',
        decodedScreenshot: createPixelImage(400, 300, [255, 255, 255, 255]),
        checkPillOptical: false,
        analyzerOptions: { enableSpacingRules: false, lang: 'en' },
      }),
    };
    const zeroEligible: PageScanResult = {
      url: 'about:blank',
      title: 'Zero Eligible',
      viewport,
      scannedAt: '2026-12-14T00:00:00Z',
      analysis: analyzeAtomsAndOptical({
        atoms: [heading],
        viewport,
        lang: 'en',
        decodedScreenshot: createPixelImage(400, 300, [255, 255, 255, 255]),
      }),
    };

    const sNoShot = summarizeViewCoverage(noScreenshot, 'en');
    expect(sNoShot.optical).toMatchObject({
      state: 'not-run',
      executed: false,
      disabledReason: 'no-screenshot',
      eligible: 1,
      evaluable: null,
      evaluated: null,
      skippedTruncated: null,
      insufficientEvidence: null,
    });

    const sDisabled = summarizeViewCoverage(opticalDisabled, 'en');
    expect(sDisabled.optical).toMatchObject({
      state: 'not-run',
      executed: false,
      disabledReason: 'optical-disabled',
      evaluable: null,
      evaluated: null,
    });
    expect(sDisabled.geometry.spacingExecuted).toBe(false);
    expect(sDisabled.geometry.domRulesExecuted).toBe(true);
    expect(sDisabled.safeArea.status).toBe('not-applicable');

    const sZero = summarizeViewCoverage(zeroEligible, 'en');
    expect(sZero.optical).toMatchObject({
      state: 'measured',
      executed: true,
      eligible: 0,
      evaluable: 0,
      evaluated: 0,
    });

    const html = buildHtmlReport([noScreenshot, opticalDisabled, zeroEligible], { lang: 'en' });
    const cards = html.split('<section class="card">').slice(1);
    expect(cards[0]).toContain('Not run (no screenshot)');
    expect(cards[1]).toContain('Not run (optical disabled)');
    expect(cards[1]).toContain('spacing not run');
    expect(cards[2]).toContain('Executed · 0 eligible controls');
    // Aggregate summary over not-run-only views keeps opticalEvaluated/Evaluable null.
    const aggNotRun = summarizeReportCoverage([noScreenshot, opticalDisabled], 'en');
    expect(aggNotRun.opticalEvaluated).toBeNull();
    expect(aggNotRun.opticalEvaluable).toBeNull();
    expect(aggNotRun.opticalNotRunViews).toBe(2);
  });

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

      // CLI/MCP compact summary inherits inferred-safe-area limitation & spacingMetrics provenance.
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
    // Simulate a legacy PageScanResult serialized before analysis.coverage existed.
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

      // Legacy view keeps coverage undefined (never fabricated) and summary counts null.
      expect(savedLegacy.analysis.coverage).toBeUndefined();
      expect(savedLegacy.coverageSummary).toMatchObject({
        available: false,
        completeCoverageClaimed: false,
        atoms: { collected: null, retained: null, truncated: null },
        safeArea: { applicable: null, status: 'unknown', hasInferredRisk: false },
        optical: { state: 'unknown', executed: null, evaluable: null, evaluated: null },
      });
      // Ordering, nullable unknown delta, measured delta, and human review preserved.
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

      // Mixed report aggregate explicitly tracks unknown legacy view separately.
      const mixedAgg = summarizeReportCoverage([legacyView, modernView], 'en');
      expect(mixedAgg.viewsWithCoverage).toBe(1);
      expect(mixedAgg.viewsWithoutCoverage).toBe(1);
      expect(mixedAgg.summaryLine).toContain('1/2 views (1 unknown)');

      // Legacy-only report aggregate keeps all totals null (never 0).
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

  it.each(['zh', 'en'] as const)(
    'excludes unexecuted optical occlusions from executed totals across mixed, all-not-run, legacy, and real-zero views in %s',
    async (lang: ReportLang) => {
      const viewport = { id: 'v-mix', label: 'Mixed', width: 500, height: 844 };
      const p0 = makeButton('p0', 30, 40, 120, 32, { subKind: 'pill', isPillCandidate: true, text: 'Save' });
      const p1 = makeButton('p1', 30, 100, 120, 32, { subKind: 'pill', isPillCandidate: true, text: 'Cancel' });
      const p2 = makeButton('p2', 30, 160, 120, 32, { subKind: 'pill', isPillCandidate: true, text: 'Delete' });
      const card: VisualAtom = {
        id: 'c1',
        kind: 'card',
        subKind: 'card',
        tag: 'section',
        label: 'Card',
        selector: '#c1',
        regionId: 'main',
        ancestorAtomIds: [],
        rect: makeRect(24, 40, 240, 120),
      };
      const image = makePillImage(500, 844, [p0.rect, p1.rect, p2.rect]);

      const noShotWithOcc: PageScanResult = {
        url: 'demo://no-shot-occ',
        title: 'No Screenshot Occluded',
        platform: 'web',
        unit: 'px',
        viewport,
        scannedAt: '2026-12-14T00:00:00Z',
        analysis: analyzeAtomsAndOptical({
          atoms: [p1],
          viewport,
          platform: 'web',
          lang,
          opticalOcclusions: [p1.rect],
        }),
      };
      const disabledWithOcc: PageScanResult = {
        url: 'demo://disabled-occ',
        title: 'Optical Disabled Occluded',
        platform: 'web',
        unit: 'px',
        viewport,
        scannedAt: '2026-12-14T00:00:00Z',
        analysis: analyzeAtomsAndOptical({
          atoms: [p1],
          viewport,
          platform: 'web',
          lang,
          decodedScreenshot: image,
          checkPillOptical: false,
          opticalOcclusions: [p1.rect],
        }),
      };
      const executedZeroEligible: PageScanResult = {
        url: 'demo://mac-zero-eligible',
        title: 'macOS Zero Eligible',
        platform: 'macos',
        viewport,
        scannedAt: '2026-12-14T00:00:00Z',
        analysis: analyzeAtomsAndOptical({
          atoms: [card],
          viewport,
          platform: 'macos',
          lang,
          decodedScreenshot: image,
        }),
      };
      const executedCapped: PageScanResult = {
        url: 'demo://ios-capped',
        title: 'iOS Capped With Safe Area',
        platform: 'ios',
        unit: 'pt',
        viewport,
        scannedAt: '2026-12-14T00:00:00Z',
        analysis: analyzeAtomsAndOptical({
          atoms: [p0, p1, p2],
          viewport,
          platform: 'ios',
          unit: 'pt',
          lang,
          decodedScreenshot: image,
          opticalOcclusions: [p1.rect],
          pillOpticalOptions: { maxPillsChecked: 1 },
          snapshotSafeArea: { source: 'window-insets', insets: { top: 47 } },
        }),
      };
      const { coverage: _drop, ...legacyNoCov } = noShotWithOcc.analysis;
      const legacyView: PageScanResult = {
        ...noShotWithOcc,
        url: 'demo://legacy',
        title: 'Legacy',
        analysis: legacyNoCov,
      };

      // Single not-run view preserves raw core coverage (0 since optical never ran), and summary keeps skippedOccluded null.
      expect(noShotWithOcc.analysis.coverage?.optical.skippedOccluded).toBe(0);
      const singleNotRun = summarizeViewCoverage(noShotWithOcc, lang);
      expect(singleNotRun.optical).toMatchObject({
        state: 'not-run',
        executed: false,
        disabledReason: 'no-screenshot',
        eligible: 1,
        evaluable: null,
        evaluated: null,
        skippedOccluded: null,
        skippedTruncated: null,
        insufficientEvidence: null,
        occludedAtoms: [],
      });

      // All-not-run report keeps every optical aggregate counter null (never 0 or unexecuted occlusion).
      const allNotRun = summarizeReportCoverage([noShotWithOcc, disabledWithOcc], lang);
      expect(allNotRun).toMatchObject({
        opticalExecutedViews: 0,
        opticalNotRunViews: 2,
        opticalUnknownViews: 0,
        opticalEvaluated: null,
        opticalEvaluable: null,
        opticalSkippedOccluded: null,
        opticalSkippedTruncated: null,
      });
      expect(allNotRun.summaryLine).not.toContain('occluded');
      expect(allNotRun.summaryLine).not.toContain('遮挡');

      // Legacy-only report keeps every optical aggregate counter null.
      const legacyOnly = summarizeReportCoverage([legacyView], lang);
      expect(legacyOnly).toMatchObject({
        opticalExecutedViews: 0,
        opticalNotRunViews: 0,
        opticalUnknownViews: 1,
        opticalEvaluated: null,
        opticalEvaluable: null,
        opticalSkippedOccluded: null,
        opticalSkippedTruncated: null,
      });

      // Real-zero executed view reports numeric 0s, distinct from null.
      const realZero = summarizeReportCoverage([executedZeroEligible], lang);
      expect(realZero).toMatchObject({
        opticalExecutedViews: 1,
        opticalNotRunViews: 0,
        opticalEvaluated: 0,
        opticalEvaluable: 0,
        opticalSkippedOccluded: 0,
        opticalSkippedTruncated: 0,
      });

      // Mixed no-screenshot (with occlusion) + executed zero-eligible: executed totals stay 0, not 1.
      const mixedZero = summarizeReportCoverage([noShotWithOcc, executedZeroEligible], lang);
      expect(mixedZero).toMatchObject({
        opticalExecutedViews: 1,
        opticalNotRunViews: 1,
        opticalEvaluated: 0,
        opticalEvaluable: 0,
        opticalSkippedOccluded: 0,
        opticalSkippedTruncated: 0,
      });
      expect(mixedZero.summaryLine).not.toContain('occluded');
      expect(mixedZero.summaryLine).not.toContain('遮挡跳过');

      // Full mix with real disk HTML/JSON: only executedCapped's 1 occlusion/1 truncation is counted,
      // while macOS keeps pt unit and iOS preserves mixed safe-area risk.
      const dir = await mkdtemp(join(tmpdir(), `caliper-mixed-opt-${lang}-`));
      try {
        const rows = [noShotWithOcc, executedZeroEligible, executedCapped, legacyView];
        const files = await writeScanReportFiles(rows, dir, { lang });
        expect(files.errors).toEqual([]);
        const saved: Array<{
          analysis: PageScanResult['analysis'];
          coverageSummary: ViewCoverageSummary;
        }> = JSON.parse(await readFile(files.reportJsonPath!, 'utf8'));
        const html = await readFile(files.reportHtmlPath!, 'utf8');

        const mixedFull = summarizeReportCoverage(rows, lang);
        expect(mixedFull).toMatchObject({
          opticalExecutedViews: 2,
          opticalNotRunViews: 1,
          opticalUnknownViews: 1,
          opticalEvaluated: 1,
          opticalEvaluable: 1,
          opticalSkippedOccluded: 1,
          opticalSkippedTruncated: 1,
          inferredSafeAreaViews: 1,
        });
        expect(saved[0].analysis.coverage?.optical.skippedOccluded).toBe(0);
        expect(saved[0].coverageSummary.optical.skippedOccluded).toBeNull();
        expect(saved[1].coverageSummary.platformLabel).toBe('macOS');
        expect(saved[1].coverageSummary.unit).toBe('pt');
        expect(saved[2].coverageSummary.safeArea.status).toBe('mixed');
        expect(saved[2].coverageSummary.safeArea.hasInferredRisk).toBe(true);
        expect(saved[3].coverageSummary.optical.state).toBe('unknown');

        expect(html).toContain(mixedFull.summaryLine);
        expect(html).toContain('(500×844pt)');
        expect(html).toContain('minmax(min(100%, 240px), 1fr)');
        expect(html).toContain('--warn: #92400e');
        expect(html).toContain('--warn: #fbbf24');
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    },
  );

  it.each(['zh', 'en'] as const)(
    'ignores historical unexecuted optical skippedOccluded=1 inputs in view and report summaries in %s',
    async (lang: ReportLang) => {
      const viewport = { id: 'v-hist', label: 'Historical', width: 500, height: 844 };
      const p1 = makeButton('p1', 30, 100, 120, 32, { subKind: 'pill', isPillCandidate: true, text: 'Cancel' });
      const card: VisualAtom = {
        id: 'c1',
        kind: 'card',
        subKind: 'card',
        tag: 'section',
        label: 'Card',
        selector: '#c1',
        regionId: 'main',
        ancestorAtomIds: [],
        rect: makeRect(24, 40, 240, 120),
      };
      const image = makePillImage(500, 844, [p1.rect]);

      const baseNoShot = analyzeAtomsAndOptical({
        atoms: [p1],
        viewport,
        platform: 'web',
        lang,
        opticalOcclusions: [p1.rect],
      });
      const historicalNotRunWithSkipped: PageScanResult = {
        url: 'demo://historical-not-run-occ',
        title: 'Historical Not-Run With SkippedOccluded',
        platform: 'web',
        unit: 'px',
        viewport,
        scannedAt: '2026-12-14T00:00:00Z',
        analysis: {
          ...baseNoShot,
          coverage: {
            ...baseNoShot.coverage!,
            optical: {
              ...baseNoShot.coverage!.optical,
              executed: false,
              disabledReason: 'no-screenshot',
              eligible: 1,
              evaluable: 0,
              evaluated: 0,
              skippedOccluded: 1,
              skippedTruncated: 0,
              insufficientEvidence: 0,
              occludedAtoms: [
                {
                  atomId: p1.id,
                  label: p1.label,
                  reason: 'occluded-full',
                  occludedRatio: 1,
                },
              ],
            },
          },
        },
      };
      const executedZeroEligible: PageScanResult = {
        url: 'demo://executed-zero-eligible',
        title: 'Executed Zero Eligible',
        platform: 'web',
        unit: 'px',
        viewport,
        scannedAt: '2026-12-14T00:00:00Z',
        analysis: analyzeAtomsAndOptical({
          atoms: [card],
          viewport,
          platform: 'web',
          lang,
          decodedScreenshot: image,
        }),
      };

      expect(historicalNotRunWithSkipped.analysis.coverage?.optical.skippedOccluded).toBe(1);

      const singleSummary = summarizeViewCoverage(historicalNotRunWithSkipped, lang);
      expect(singleSummary.optical).toMatchObject({
        state: 'not-run',
        executed: false,
        disabledReason: 'no-screenshot',
        eligible: 1,
        evaluable: null,
        evaluated: null,
        skippedOccluded: null,
        skippedTruncated: null,
        insufficientEvidence: null,
        occludedAtoms: [],
      });

      const historicalOnly = summarizeReportCoverage([historicalNotRunWithSkipped], lang);
      expect(historicalOnly).toMatchObject({
        opticalExecutedViews: 0,
        opticalNotRunViews: 1,
        opticalUnknownViews: 0,
        opticalEvaluated: null,
        opticalEvaluable: null,
        opticalSkippedOccluded: null,
        opticalSkippedTruncated: null,
      });
      expect(historicalOnly.summaryLine).not.toContain('occluded');
      expect(historicalOnly.summaryLine).not.toContain('遮挡');

      const mixedWithExecutedZero = summarizeReportCoverage(
        [historicalNotRunWithSkipped, executedZeroEligible],
        lang,
      );
      expect(mixedWithExecutedZero).toMatchObject({
        opticalExecutedViews: 1,
        opticalNotRunViews: 1,
        opticalUnknownViews: 0,
        opticalEvaluated: 0,
        opticalEvaluable: 0,
        opticalSkippedOccluded: 0,
        opticalSkippedTruncated: 0,
      });
      expect(mixedWithExecutedZero.summaryLine).not.toContain('occluded');
      expect(mixedWithExecutedZero.summaryLine).not.toContain('遮挡跳过');

      const dir = await mkdtemp(join(tmpdir(), `caliper-hist-opt-${lang}-`));
      try {
        const files = await writeScanReportFiles(
          [historicalNotRunWithSkipped, executedZeroEligible],
          dir,
          { lang },
        );
        expect(files.errors).toEqual([]);
        const saved: Array<{
          analysis: PageScanResult['analysis'];
          coverageSummary: ViewCoverageSummary;
        }> = JSON.parse(await readFile(files.reportJsonPath!, 'utf8'));
        const html = await readFile(files.reportHtmlPath!, 'utf8');

        expect(saved[0].analysis.coverage?.optical.skippedOccluded).toBe(1);
        expect(saved[0].coverageSummary.optical.skippedOccluded).toBeNull();
        expect(saved[0].coverageSummary.optical.occludedAtoms).toEqual([]);
        expect(html).toContain(mixedWithExecutedZero.summaryLine);
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    },
  );
});
