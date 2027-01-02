import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  analyzeAtomsAndOptical,
  buildHtmlReport,
  createPixelImage,
  writeScanReportFiles,
  type BoxRect,
  type PageScanResult,
  type ReportLang,
  type VisualAtom,
} from '../../../src/index.js';
import type { ViewCoverageSummary } from '../../../src/report/coverage/format.js';
import { summarizeReportCoverage } from '../../../src/report/coverage/report.js';
import { summarizeViewCoverage } from '../../../src/report/coverage/view.js';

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
      expect(saved[0].analysis.coverage).toBeDefined();
      expect(saved[0].analysis.coverage!.geometry.mobileRulesApplicable).toBe(false);
      expect(saved[0].analysis.coverage!.safeArea.status).toBe('not-applicable');
      expect(saved[0].coverageSummary).toMatchObject({
        platformLabel: 'macOS',
        unit: 'pt',
        available: true,
        completeCoverageClaimed: false,
        safeArea: { applicable: false, status: 'not-applicable', hasInferredRisk: false },
      });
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

    const aggNotRun = summarizeReportCoverage([noScreenshot, opticalDisabled], 'en');
    expect(aggNotRun.opticalEvaluated).toBeNull();
    expect(aggNotRun.opticalEvaluable).toBeNull();
    expect(aggNotRun.opticalNotRunViews).toBe(2);
  });
});
