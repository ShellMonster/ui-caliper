import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  analyzeAtomsAndOptical,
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

describe('report capture evidence — unexecuted optical occlusion exclusions', () => {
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

      expect(noShotWithOcc.analysis.coverage).toBeDefined();
      expect(noShotWithOcc.analysis.coverage!.optical.skippedOccluded).toBe(0);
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

      const realZero = summarizeReportCoverage([executedZeroEligible], lang);
      expect(realZero).toMatchObject({
        opticalExecutedViews: 1,
        opticalNotRunViews: 0,
        opticalEvaluated: 0,
        opticalEvaluable: 0,
        opticalSkippedOccluded: 0,
        opticalSkippedTruncated: 0,
      });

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
        expect(saved[0].analysis.coverage).toBeDefined();
        expect(saved[0].analysis.coverage!.optical.skippedOccluded).toBe(0);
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

      expect(historicalNotRunWithSkipped.analysis.coverage).toBeDefined();
      expect(historicalNotRunWithSkipped.analysis.coverage!.optical.skippedOccluded).toBe(1);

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

        expect(saved[0].analysis.coverage).toBeDefined();
        expect(saved[0].analysis.coverage!.optical.skippedOccluded).toBe(1);
        expect(saved[0].coverageSummary.optical.skippedOccluded).toBeNull();
        expect(saved[0].coverageSummary.optical.occludedAtoms).toEqual([]);
        expect(html).toContain(mixedWithExecutedZero.summaryLine);
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    },
  );
});
