import type { Page } from 'playwright';
import { normalizeReportLang } from '../../../core/i18n.js';
import { analyzeAtomsAndOptical } from '../../../core/pipeline.js';
import { MAX_PNG_DIMENSION, MAX_PNG_PIXELS } from '../../../core/png-codec.js';
import type { RailGridAnalysis } from '../../../core/types/analysis.js';
import type { ViewportPreset } from '../../../core/types/base.js';
import type { AnalyzerOptions } from '../../../core/types/config.js';
import type { ProbeVerdict } from '../../../core/types/l0/extensions.js';
import type { FindingCropArtifact } from '../../../core/types/l0/finding.js';
import type { ExtractedPageContext } from '../../../core/types/observation.js';
import type { ScanView, ViewProvenance, WebScanTimings } from '../../../core/types/scan.js';
import type { LayerMeta } from '../../../core/types/scope.js';
import { attachCropPathsToAnalysis } from '../../../runtime/node-pipeline.js';
import {
  decodeExtendedExtractResult,
  type DecodedExtendedExtractResult,
} from '../extractor/wire/decode-extended.js';
import { unpackExtractedVisualAtomsResult } from '../extractor/wire/decode.js';
import type {
  DomExtractOptions,
  DomExtractResult,
  ExtractVisualAtomsV2Options,
} from '../extractor/wire/types.js';
import type { LayerPixelIsolationPlan } from '../pixel-shields.js';
import { extractVisualAtomsInBrowser } from '../programs/extractVisualAtomsInBrowser.js';
import { captureFindingCrops, captureOverlayScreenshot } from './artifacts.js';
import { errorText, timed, type OpenPageOptions, type ScanBudget } from './budget.js';
import {
  captureDecodedForOpticalIfNeeded,
  computePixelDemand,
  needsCleanPixelCapture,
} from './images.js';

export interface ExtractViewV2Flags {
  readonly extendedChecks?: boolean;
  readonly advisories?: AnalyzerOptions['advisories'];
}

export interface ExtractedViewBundle {
  readonly capture: DomExtractResult;
  readonly extended?: DecodedExtendedExtractResult;
}

export async function extractView(
  page: Page,
  options: DomExtractOptions | undefined,
  profile: AnalyzerOptions['guidelines'],
  v2Flags?: ExtractViewV2Flags,
): Promise<ExtractedViewBundle> {
  const includeCoverage = v2Flags?.extendedChecks === true;
  const includeWorkspace = v2Flags?.advisories === 'craft';
  if (!includeCoverage && !includeWorkspace) {
    const raw = await page.evaluate(extractVisualAtomsInBrowser<true>, {
      ...options,
      returnJsonString: true as const,
      includeWebTargets: profile === 'auto' || profile === 'web-wcag',
    });
    return { capture: unpackExtractedVisualAtomsResult(raw) };
  }

  const extractV2Json: (
    opts: ExtractVisualAtomsV2Options & { readonly returnJsonString: true },
  ) => string = extractVisualAtomsInBrowser;

  const raw = await page.evaluate(extractV2Json, {
    ...options,
    wireVersion: 2 as const,
    returnJsonString: true as const,
    includeWebTargets: profile === 'auto' || profile === 'web-wcag',
    includeCoverage,
    includeWorkspace,
  });
  if (!includeCoverage && includeWorkspace) {
    try {
      const extended = decodeExtendedExtractResult(raw);
      return { capture: extended.capture, extended };
    } catch {
      // Optional L3 craft evidence must never drop L0 capture/atoms or crash a craft-only scan.
      const parsed: unknown = typeof raw === 'string' ? JSON.parse(raw) : raw;
      if (
        parsed &&
        typeof parsed === 'object' &&
        !Array.isArray(parsed) &&
        (parsed as Record<string, unknown>).wireVersion === 2 &&
        typeof (parsed as Record<string, unknown>).capture === 'object' &&
        (parsed as Record<string, unknown>).capture !== null &&
        !Array.isArray((parsed as Record<string, unknown>).capture)
      ) {
        const capture = unpackExtractedVisualAtomsResult(
          (parsed as { readonly capture: DomExtractResult }).capture,
        );
        return { capture };
      }
      throw new RangeError('Invalid v2 wire envelope in craft-only extraction');
    }
  }
  const extended = decodeExtendedExtractResult(raw);
  return { capture: extended.capture, extended };
}

function buildViewProvenance(
  options: OpenPageOptions,
  extendedChecks: boolean,
  advisoriesMode: 'off' | 'craft',
  checkPillOptical: boolean,
  exploreLayers: boolean,
  observationKey: ExtractedPageContext['key'],
  complete: boolean,
): ViewProvenance {
  const effectiveConfig = {
    extendedChecks,
    advisories: advisoriesMode,
    ...(options.analyzerOptions?.surface ? { surface: options.analyzerOptions.surface } : {}),
    checkPillOptical,
    guidelines: options.analyzerOptions?.guidelines ?? 'off',
    ...(options.analyzerOptions?.gridStepPx !== undefined
      ? { gridStepPx: options.analyzerOptions.gridStepPx }
      : {}),
    exploreLayers,
  };
  const configurationKey = JSON.stringify(effectiveConfig);
  return {
    reportSchemaVersion: 2,
    detectorVersion: '0.8.3',
    configurationKey,
    planKey: `${observationKey.platform}:${observationKey.profile}:${observationKey.width}x${observationKey.height}`,
    planned: 1,
    ordinal: observationKey.ordinal,
    complete,
    key: observationKey,
    effectiveConfig,
  };
}

export async function measureView(
  page: Page,
  viewport: ViewportPreset,
  extractedBundle: ExtractedViewBundle,
  options: OpenPageOptions,
  timings: WebScanTimings,
  dpr: number,
  layer?: LayerMeta,
  isolation?: LayerPixelIsolationPlan,
  budget?: ScanBudget,
): Promise<ScanView> {
  const extracted = extractedBundle.capture;
  const extended = extractedBundle.extended;
  const { width, height } = extracted.viewport;
  const physicalWidth = Math.ceil(width * dpr);
  const physicalHeight = Math.ceil(height * dpr);
  const tooLarge =
    physicalWidth * physicalHeight > MAX_PNG_PIXELS ||
    Math.max(physicalWidth, physicalHeight) > MAX_PNG_DIMENSION;
  const checkPillOptical = options.checkPillOptical ?? true;
  const extendedChecks = options.extendedChecks === true;
  const advisoriesMode = options.analyzerOptions?.advisories ?? 'off';
  const pixelDemand = computePixelDemand({
    atoms: extracted.atoms,
    checkPillOptical,
    extendedChecks,
    witnesses: extended?.witnesses,
  });
  const extraProbes =
    extendedChecks && extended
      ? extended.witnesses
          .filter((w) => w.kind === 'action' || w.kind === 'plot')
          .map((w) => ({ selector: w.subject.selector, rect: w.subject.rect }))
      : undefined;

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
          opticalSkipReason: needsCleanPixelCapture(pixelDemand) ? 'pixel-limit-exceeded' : undefined,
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
          pixelDemand,
          extraProbes,
        );
      } catch (err) {
        imageErrors.push(`optical: ${errorText(err)}`);
        return { scaleFactor: dpr, watermarksIsolated: 0, opticalSkipReason: 'screenshot-failed' };
      }
    },
  );

  const pageUrl = page.url();
  const pageMeta = watermarksIsolated
    ? { ...extracted.pageMeta, watermarksIsolated }
    : extracted.pageMeta;
  const mergedStats = { ...extracted.stats, watermarksIsolated };

  const observationKey: ExtractedPageContext['key'] = {
    ordinal: 1,
    requested: pageUrl,
    effective: pageUrl,
    platform: 'web',
    profile: viewport.id,
    width: extracted.viewport.width,
    height: extracted.viewport.height,
    scheme: 'no-preference',
    motion: 'no-preference',
    step: 0,
    fold: 0,
    scrollX: 0,
    scrollY: 0,
    layerPath: layer ? [layer.id] : [],
  };

  const extendedContext: ExtractedPageContext | undefined =
    extendedChecks && extended
      ? {
          key: observationKey,
          generation: 1,
          frameId: extended.frameId,
          unit: 'px',
          scaleFactor,
          scopes: extended.scopes,
          layer,
          atoms: extracted.atoms,
          facts: extended.facts,
          targets: extracted.webTargets
            ? {
                state: 'measured',
                data: extracted.webTargets,
                truncated: Boolean(extracted.webTargetsTruncated),
              }
            : { state: 'not-run', reason: 'guidelines-off' },
          masks: {
            state: 'measured',
            data: extracted.opticalOcclusions ?? [],
            truncated: false,
          },
          witnesses: {
            state: 'measured',
            data: extended.witnesses,
            truncated: extended.budgets.truncated,
          },
          styles: { state: 'not-run', reason: 'not-requested' },
          workspace: extended.workspace
            ? {
                state: 'measured',
                data: extended.workspace,
                truncated: extended.workspace.truncated,
              }
            : { state: 'not-run', reason: 'advisories-off' },
          pageMeta,
          stats: mergedStats,
        }
      : undefined;

  const probeVerdictsOut: ProbeVerdict[] | undefined = extendedChecks ? [] : undefined;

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
      pageMeta,
      opticalOcclusions: extracted.opticalOcclusions,
      lang,
      stats: mergedStats,
      decodedScreenshot,
      analyzerOptions: options.analyzerOptions,
      checkPillOptical,
      pillOpticalOptions: options.pillOpticalOptions,
      ...(extendedChecks
        ? {
            extendedChecks: true,
            extendedContext,
            buttonCorners: extended?.buttonCorners,
            probeVerdictsOut,
          }
        : {}),
      ...(advisoriesMode === 'craft' ? { workspaceFacts: extended?.workspace } : {}),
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
  const provenance =
    extendedChecks || advisoriesMode === 'craft'
      ? buildViewProvenance(
          options,
          extendedChecks,
          advisoriesMode,
          checkPillOptical,
          Boolean(layer),
          observationKey,
          !budget?.signal.aborted && imageErrors.length === 0,
        )
      : undefined;

  return {
    url: pageUrl,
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
    ...(provenance ? { provenance } : {}),
    ...(probeVerdictsOut ? { probeVerdicts: probeVerdictsOut } : {}),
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
