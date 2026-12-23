import type { Page } from 'playwright';
import { normalizeReportLang } from '../../../core/i18n.js';
import { analyzeAtomsAndOptical } from '../../../core/pipeline.js';
import { MAX_PNG_DIMENSION, MAX_PNG_PIXELS } from '../../../core/png-codec.js';
import type { RailGridAnalysis } from '../../../core/types/analysis.js';
import type { ViewportPreset } from '../../../core/types/base.js';
import type { AnalyzerOptions } from '../../../core/types/config.js';
import type { FindingCropArtifact } from '../../../core/types/l0/finding.js';
import type { ScanView, WebScanTimings } from '../../../core/types/scan.js';
import type { LayerMeta } from '../../../core/types/scope.js';
import { attachCropPathsToAnalysis } from '../../../runtime/node-pipeline.js';
import { unpackExtractedVisualAtomsResult } from '../extractor/wire/decode.js';
import type { DomExtractOptions, DomExtractResult } from '../extractor/wire/types.js';
import type { LayerPixelIsolationPlan } from '../pixel-shields.js';
import { extractVisualAtomsInBrowser } from '../programs/extractVisualAtomsInBrowser.js';
import { captureFindingCrops, captureOverlayScreenshot } from './artifacts.js';
import { errorText, timed, type OpenPageOptions, type ScanBudget } from './budget.js';
import { captureDecodedForOpticalIfNeeded } from './images.js';

export async function extractView(
  page: Page,
  options: DomExtractOptions | undefined,
  profile: AnalyzerOptions['guidelines'],
): Promise<DomExtractResult> {
  const raw = await page.evaluate(extractVisualAtomsInBrowser<true>, {
    ...options,
    returnJsonString: true as const,
    includeWebTargets: profile === 'auto' || profile === 'web-wcag',
  });
  return unpackExtractedVisualAtomsResult(raw);
}

export async function measureView(
  page: Page,
  viewport: ViewportPreset,
  extracted: DomExtractResult,
  options: OpenPageOptions,
  timings: WebScanTimings,
  dpr: number,
  layer?: LayerMeta,
  isolation?: LayerPixelIsolationPlan,
  budget?: ScanBudget,
): Promise<ScanView> {
  const { width, height } = extracted.viewport;
  const physicalWidth = Math.ceil(width * dpr);
  const physicalHeight = Math.ceil(height * dpr);
  const tooLarge =
    physicalWidth * physicalHeight > MAX_PNG_PIXELS ||
    Math.max(physicalWidth, physicalHeight) > MAX_PNG_DIMENSION;
  const checkPillOptical = options.checkPillOptical ?? true;
  const imageErrors: string[] = [];
  const lang = normalizeReportLang(options.lang ?? options.analyzerOptions?.lang);
  const { decodedScreenshot, scaleFactor, watermarksIsolated, opticalSkipReason } = await timed(
    timings,
    'imageMs',
    async (): Promise<Awaited<ReturnType<typeof captureDecodedForOpticalIfNeeded>>> => {
      if (tooLarge) {
        return {
          scaleFactor: dpr,
          watermarksIsolated: 0,
          opticalSkipReason: checkPillOptical ? 'pixel-limit-exceeded' : undefined,
        };
      }
      try {
        return await captureDecodedForOpticalIfNeeded(
          page,
          extracted.atoms,
          width,
          checkPillOptical,
          options.isolateWatermarks,
          isolation,
          dpr,
          budget,
        );
      } catch (err) {
        imageErrors.push(`optical: ${errorText(err)}`);
        return { scaleFactor: dpr, watermarksIsolated: 0, opticalSkipReason: 'screenshot-failed' };
      }
    },
  );

  let analysis = await timed(timings, 'coreMs', () =>
    analyzeAtomsAndOptical({
      atoms: extracted.atoms,
      webTargets: extracted.webTargets,
      webTargetsTruncated: extracted.webTargetsTruncated,
      viewport: extracted.viewport,
      platform: 'web',
      unit: 'px',
      scaleFactor,
      layer,
      pageMeta: watermarksIsolated
        ? { ...extracted.pageMeta, watermarksIsolated }
        : extracted.pageMeta,
      opticalOcclusions: extracted.opticalOcclusions,
      lang,
      stats: { ...extracted.stats, watermarksIsolated },
      decodedScreenshot,
      analyzerOptions: options.analyzerOptions,
      checkPillOptical,
      pillOpticalOptions: options.pillOpticalOptions,
    }),
  );

  let screenshotPath: string | undefined;
  let crops: FindingCropArtifact[] | undefined;
  const hasFindings = analysis.findings.length > 0;
  await timed(timings, 'renderSaveMs', async () => {
    const saveOverview =
      options.screenshotPath && (options.captureScreenshots !== 'on-finding' || hasFindings);
    if (tooLarge) {
      if (saveOverview || (options.cropsDir && hasFindings)) {
        imageErrors.push(`image size exceeds capture limit: ${physicalWidth}x${physicalHeight}`);
      }
      return;
    }
    if (saveOverview && options.screenshotPath) {
      try {
        budget?.remaining();
        await captureOverlayScreenshot(
          page,
          analysis,
          options.screenshotPath,
          options.showGlobalRails ?? true,
          layer,
          budget,
        );
        screenshotPath = options.screenshotPath;
      } catch (err) {
        imageErrors.push(`overview: ${errorText(err)}`);
      }
    }
    if (options.cropsDir && hasFindings) {
      try {
        const captured = await captureFindingCrops(
          page,
          analysis,
          options.cropsDir,
          options.cropFilePrefix ?? viewport.id,
          imageErrors,
          options.cropOptions,
          layer,
          lang,
          budget,
        );
        crops = captured.crops;
        analysis = attachCropPathsToAnalysis(analysis, captured.findingToCropPath);
      } catch (err) {
        imageErrors.push(`crops: ${errorText(err)}`);
      }
    }
  });
  const title = await page.title().catch(() => '');
  if (budget?.signal.aborted && !imageErrors.length) {
    imageErrors.push(errorText(budget.signal.reason));
  }
  return {
    url: page.url(),
    title,
    platform: 'web',
    unit: 'px',
    phase: budget?.signal.aborted ? 'analysis' : 'complete',
    timings,
    scaleFactor,
    viewport,
    analysis,
    layer,
    opticalSkipReason,
    screenshotPath,
    crops,
    scannedAt: new Date().toISOString(),
    ...(imageErrors.length ? { imageErrors } : {}),
  };
}

export function createEmptyAnalysis(viewport: ViewportPreset): RailGridAnalysis {
  return {
    viewport: { width: viewport.width, height: viewport.height },
    xRails: [],
    yRails: [],
    decisions: [],
    findings: [],
    metrics: {
      totalAtoms: 0,
      totalXRails: 0,
      totalYRails: 0,
      strongXRails: 0,
      strongYRails: 0,
      alignedEdgeCount: 0,
      offRailEdgeCount: 0,
      newRailEdgeCount: 0,
      railCoverageRatio: 0,
      offRailRatio: 0,
      findingCount: 0,
      crossRegionFindingCount: 0,
      gridScore: 0,
    },
    perf: {
      atomsExtracted: 0,
      xRailCount: 0,
      yRailCount: 0,
      analysisTimeMs: 0,
    },
  };
}
