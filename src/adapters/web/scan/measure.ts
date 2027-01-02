import { createHash } from 'node:crypto';
import type { Page } from 'playwright';
import { buildNormalizedTemplateKey } from '../../../core/advisories/bh-consensus.js';
import { CaliperSession } from '../../../core/advisories/consistency.js';
import { buildCrossViewTypographyObservations } from '../../../core/advisories/consistency-typography.js';
import type { PixelFallbackProjection } from '../../../core/coverage/render-evidence.js';
import { mergeDynamicComparisonResults } from '../../../core/dynamic/compare.js';
import type { FocusProbeEvaluation } from '../../../core/dynamic/focus.js';
import type { LockShiftComparison } from '../../../core/dynamic/lock-shift.js';
import type { ResponsiveSweepAnalysis } from '../../../core/dynamic/sweep.js';
import type { ThemeSwitchComparison } from '../../../core/dynamic/theme-regression.js';
import { normalizeReportLang } from '../../../core/i18n.js';
import { validateAdvisoryProfileOption } from '../../../core/options-validation.js';
import { analyzeAtomsAndOptical } from '../../../core/pipeline.js';
import { mergeL1GuidelineReferences } from '../../../core/pipeline/assemble.js';
import { MAX_PNG_DIMENSION, MAX_PNG_PIXELS, type PixelImage } from '../../../core/png-codec.js';
import type { RailGridAnalysis } from '../../../core/types/analysis.js';
import type { ViewportPreset } from '../../../core/types/base.js';
import type { BoxRect } from '../../../core/types/bounds.js';
import type { AnalyzerOptions } from '../../../core/types/config.js';
import type { ProbeVerdict } from '../../../core/types/l0/extensions.js';
import type { FindingCropArtifact } from '../../../core/types/l0/finding.js';
import type { FocusReadabilityReferenceItem } from '../../../core/types/l1/focus.js';
import type { AdvisoryProfile } from '../../../core/types/l3/advisory.js';
import type { ExtractedPageContext, ReadState, UnscorableReason } from '../../../core/types/observation.js';
import type { ScanView, ViewProvenance, WebScanTimings } from '../../../core/types/scan.js';
import type { LayerMeta } from '../../../core/types/scope.js';
import { UI_CALIPER_VERSION } from '../../../core/version.js';
import { sanitizeRouteUrlForProvenance } from '../../../core/url-sanitize.js';
import { attachCropPathsToAnalysis } from '../../../runtime/node-pipeline.js';
import { computeSessionPartitionFingerprint } from '../coverage/session.js';
import { decodeDomExtractResult } from '../extractor/wire/decode.js';
import type { DomExtractOptions, DomExtractResult } from '../extractor/wire/types.js';
import type { LayerPixelIsolationPlan } from '../pixel-shields.js';
import { extractVisualAtomsInBrowser } from '../programs/extractVisualAtomsInBrowser.js';
import { captureFindingCrops, captureOverlayScreenshot } from './artifacts.js';
import {
  errorText,
  normalizeEffectiveL0Thresholds,
  timed,
  type OpenPageOptions,
  type ScanBudget,
} from './budget.js';
import {
  captureDecodedForOpticalIfNeeded,
  computePixelDemand,
  MIN_SCREENSHOT_BUDGET_MS,
  needsCleanPixelCapture,
} from './images.js';
import { evaluateZeroAtomFallback } from './zero-atom.js';

export interface PostBaselineDynamicResult {
  readonly focusEvaluations?: readonly FocusProbeEvaluation[];
  readonly focusReferences?: readonly FocusReadabilityReferenceItem[];
  readonly responsiveSweep?: ResponsiveSweepAnalysis;
  readonly themeSwitch?: ThemeSwitchComparison;
}

export interface ExtractViewV2Flags {
  readonly extendedChecks?: boolean;
  readonly coverageMode?: 'standard' | 'enhanced';
  readonly advisories?: AnalyzerOptions['advisories'];
  readonly layoutSpecVersion?: 2;
  readonly rootCause?: boolean;
  readonly opticalV2?: boolean;
}

export interface MeasureEnhancedMeta {
  readonly coverageMode?: 'standard' | 'enhanced';
  readonly foldIndex?: number;
  readonly totalFolds?: number;
  readonly scrollX?: number;
  readonly scrollY?: number;
  readonly colorScheme?: 'light' | 'dark';
  readonly requestedColorScheme?: 'light' | 'dark' | 'both';
  readonly consentMode?: 'isolate' | 'dismiss';
  readonly allowServiceWorkers?: boolean;
  readonly mobileEmulation?: boolean;
  readonly storageStateKeys?: readonly string[];
  readonly localStorageInitKeys?: readonly string[];
  readonly readOnlyCdp?: boolean;
  readonly ordinal?: number;
  readonly planned?: number;
  readonly complete?: boolean;
  readonly planKey?: string;
  readonly requestedUrl?: string;
  readonly httpStatus?: number;
  readonly redirectedFrom?: string;
  readonly hasConsentWall?: boolean;
  readonly extraOpticalOcclusions?: readonly BoxRect[];
  readonly focusEvaluations?: readonly FocusProbeEvaluation[];
  readonly focusReferences?: readonly FocusReadabilityReferenceItem[];
  readonly responsiveSweep?: ResponsiveSweepAnalysis;
  readonly themeSwitch?: ThemeSwitchComparison;
  readonly focusProbeEnabled?: boolean;
  readonly responsiveSweepEnabled?: boolean;
  readonly themeSwitchProbeEnabled?: boolean;
  readonly lockShift?: LockShiftComparison;
  readonly enableComparisons?: boolean;
  readonly forceProvenance?: boolean;
  /**
   * Optional dynamic probe callback executed strictly AFTER baseline DOM extraction,
   * clean optical screenshot capture, baseline analysis, and baseline redline/crop screenshots.
   */
  readonly runAfterBaselineCapture?: () => Promise<PostBaselineDynamicResult | undefined>;
  /** Optional read-only hook invoked before the decoded baseline screenshot buffer is released. */
  readonly onBaselineDecodedFrame?: (decodedScreenshot: PixelImage, scaleFactor: number) => void;
}

export async function extractView(
  page: Page,
  options: DomExtractOptions | undefined,
  profile: AnalyzerOptions['guidelines'],
  v2Flags?: ExtractViewV2Flags,
): Promise<DomExtractResult> {
  const includeCoverage =
    v2Flags?.extendedChecks === true ||
    v2Flags?.coverageMode === 'enhanced' ||
    v2Flags?.opticalV2 === true;
  const normalizedAdvisories = validateAdvisoryProfileOption(v2Flags?.advisories, 'advisories');
  const includeWorkspace =
    normalizedAdvisories === 'craft' ||
    normalizedAdvisories === 'ai-slop' ||
    normalizedAdvisories === 'all' ||
    v2Flags?.layoutSpecVersion === 2 ||
    v2Flags?.coverageMode === 'enhanced';
  const includeStyles =
    normalizedAdvisories === 'ai-slop' ||
    normalizedAdvisories === 'all' ||
    v2Flags?.layoutSpecVersion === 2;
  const includeDynamicStyles = v2Flags?.rootCause === true;

  const raw = await page.evaluate(extractVisualAtomsInBrowser<true>, {
    ...options,
    returnJsonString: true as const,
    includeWebTargets: profile === 'auto' || profile === 'web-wcag',
    ...(includeCoverage ? { includeCoverage: true } : {}),
    ...(includeWorkspace ? { includeWorkspace: true } : {}),
    ...(includeStyles ? { includeStyles: true } : {}),
    ...(includeDynamicStyles ? { includeDynamicStyles: true } : {}),
  });
  const allowOptionalStandardsFallback = includeWorkspace || includeStyles;
  const allowOptionalDynamicFallback = includeDynamicStyles;
  return decodeDomExtractResult(raw, {
    allowOptionalStandardsFallback,
    allowOptionalDynamicFallback,
  });
}

function normalizeUrlForFingerprint(rawUrl: string): string {
  try {
    const u = new URL(rawUrl);
    u.username = '';
    u.password = '';
    return u.href;
  } catch {
    return rawUrl.trim();
  }
}

export function computeUrlFingerprint(rawRequestedUrl: string, rawEffectiveUrl: string): string {
  return createHash('sha256')
    .update(
      JSON.stringify([
        normalizeUrlForFingerprint(rawRequestedUrl),
        normalizeUrlForFingerprint(rawEffectiveUrl),
      ]),
    )
    .digest('hex');
}

export function buildViewProvenance(
  options: OpenPageOptions,
  extendedChecks: boolean,
  advisoriesMode: AdvisoryProfile,
  checkPillOptical: boolean,
  exploreLayers: boolean,
  observationKey: ExtractedPageContext['key'],
  complete: boolean,
  urlFingerprint: string,
  sessionFingerprint: string,
  enhanced?: MeasureEnhancedMeta,
): ViewProvenance {
  const l0Thresholds = normalizeEffectiveL0Thresholds(
    options.analyzerOptions,
    options.pillOpticalOptions,
    options.extractOptions,
  );
  const effectiveConfig = {
    extendedChecks,
    ...(enhanced?.coverageMode ? { coverageMode: enhanced.coverageMode } : {}),
    ...(enhanced?.totalFolds && enhanced.totalFolds > 1 ? { folds: enhanced.totalFolds } : {}),
    ...(enhanced?.requestedColorScheme ? { colorScheme: enhanced.requestedColorScheme } : {}),
    ...(enhanced?.consentMode && enhanced.consentMode !== 'isolate'
      ? { consentMode: enhanced.consentMode }
      : {}),
    ...(enhanced?.allowServiceWorkers ? { allowServiceWorkers: true } : {}),
    mobileEmulation: Boolean(enhanced?.mobileEmulation),
    ...(options.opticalV2 ? { opticalV2: true } : {}),
    ...(enhanced?.focusProbeEnabled || enhanced?.focusEvaluations ? { focusProbe: true } : {}),
    ...(enhanced?.responsiveSweepEnabled || enhanced?.responsiveSweep
      ? { responsiveSweep: true }
      : {}),
    ...(enhanced?.themeSwitchProbeEnabled || enhanced?.themeSwitch
      ? { themeSwitchProbe: true }
      : {}),
    ...(options.rootCause ? { rootCause: true } : {}),
    advisories: advisoriesMode,
    ...(options.analyzerOptions?.surface ? { surface: options.analyzerOptions.surface } : {}),
    checkPillOptical,
    guidelines: options.analyzerOptions?.guidelines ?? 'off',
    ...(options.analyzerOptions?.gridStepPx !== undefined
      ? { gridStepPx: options.analyzerOptions.gridStepPx }
      : {}),
    ...(l0Thresholds ? { l0Thresholds } : {}),
    exploreLayers,
  };
  const configurationKey = JSON.stringify(effectiveConfig);
  return {
    reportSchemaVersion: 2,
    detectorVersion: UI_CALIPER_VERSION,
    configurationKey,
    urlFingerprint,
    sessionFingerprint,
    planKey:
      enhanced?.planKey ??
      `${observationKey.platform}:${observationKey.profile}:${observationKey.width}x${observationKey.height}`,
    planned: enhanced?.planned ?? 1,
    ordinal: enhanced?.ordinal ?? observationKey.ordinal,
    complete: enhanced?.complete !== undefined ? complete && enhanced.complete : complete,
    key: observationKey,
    effectiveConfig,
  };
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
  enhanced?: MeasureEnhancedMeta,
): Promise<ScanView> {
  const { width, height } = extracted.viewport;
  const physicalWidth = Math.ceil(width * dpr);
  const physicalHeight = Math.ceil(height * dpr);
  const tooLarge =
    physicalWidth * physicalHeight > MAX_PNG_PIXELS ||
    Math.max(physicalWidth, physicalHeight) > MAX_PNG_DIMENSION;
  const checkPillOptical = options.checkPillOptical ?? true;
  const extendedChecks = options.extendedChecks === true;
  const opticalV2 = options.opticalV2 === true;
  const rootCause = options.rootCause === true;
  const coverageMode = enhanced?.coverageMode ?? options.coverageMode ?? 'standard';
  const advisoriesMode: AdvisoryProfile =
    validateAdvisoryProfileOption(options.analyzerOptions?.advisories, 'advisories') ?? 'off';
  const wantPixelFallback =
    coverageMode === 'enhanced' && extracted.atoms.length === 0;

  const pixelDemand = computePixelDemand({
    atoms: extracted.atoms,
    checkPillOptical,
    extendedChecks,
    opticalV2,
    pixelFallback: wantPixelFallback,
    witnesses: extracted.witnesses,
  });
  const extraProbes =
    (extendedChecks || opticalV2) && extracted.witnesses
      ? extracted.witnesses
          .filter((w) => w.kind === 'action' || (extendedChecks && w.kind === 'plot'))
          .map((w) => ({ selector: w.subject.selector, rect: w.subject.rect }))
      : undefined;

  const imageErrors: string[] = [];
  const lang = normalizeReportLang(options.lang ?? options.analyzerOptions?.lang);
  const isolateWatermarks = enhanced?.readOnlyCdp ? false : options.isolateWatermarks;
  const effectiveIsolation = enhanced?.readOnlyCdp ? undefined : isolation;

  const opticalCapture = await timed(
    timings,
    'imageMs',
    async (): Promise<Awaited<ReturnType<typeof captureDecodedForOpticalIfNeeded>>> => {
      const needsOpticalCapture = needsCleanPixelCapture(pixelDemand);
      if (tooLarge) {
        return {
          scaleFactor: dpr,
          watermarksIsolated: 0,
          opticalSkipReason: needsOpticalCapture ? 'pixel-limit-exceeded' : undefined,
        };
      }
      if (needsOpticalCapture) {
        const rem = budget?.remaining();
        if (rem !== undefined && rem < MIN_SCREENSHOT_BUDGET_MS) {
          imageErrors.push(
            `optical: skipped (tight remaining budget ${rem}ms < ${MIN_SCREENSHOT_BUDGET_MS}ms)`,
          );
          return {
            scaleFactor: dpr,
            watermarksIsolated: 0,
            opticalSkipReason: 'screenshot-failed',
          };
        }
      }
      try {
        return await captureDecodedForOpticalIfNeeded(
          page,
          extracted.atoms,
          width,
          checkPillOptical,
          isolateWatermarks,
          effectiveIsolation,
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
  let decodedScreenshot = opticalCapture.decodedScreenshot;
  const { scaleFactor, watermarksIsolated, opticalSkipReason } = opticalCapture;

  const rawPageUrl = page.url();
  const safeRequestedUrl = sanitizeRouteUrlForProvenance(enhanced?.requestedUrl ?? rawPageUrl);
  const safeEffectiveUrl = sanitizeRouteUrlForProvenance(rawPageUrl);
  const pageUrl = safeEffectiveUrl;
  const urlFingerprint = computeUrlFingerprint(enhanced?.requestedUrl ?? rawPageUrl, rawPageUrl);
  const pageMeta = watermarksIsolated
    ? { ...extracted.pageMeta, watermarksIsolated }
    : extracted.pageMeta;
  const mergedStats = { ...extracted.stats, watermarksIsolated };

  const mergedOpticalOcclusions =
    enhanced?.extraOpticalOcclusions && enhanced.extraOpticalOcclusions.length > 0
      ? [...(extracted.opticalOcclusions ?? []), ...enhanced.extraOpticalOcclusions]
      : extracted.opticalOcclusions;

  let resolvedScrollX = enhanced?.scrollX;
  let resolvedScrollY = enhanced?.scrollY;
  if (resolvedScrollX === undefined || resolvedScrollY === undefined) {
    const scrollPos = await page
      .evaluate(() => ({
        x: Math.max(0, Math.round(window.scrollX || 0)),
        y: Math.max(0, Math.round(window.scrollY || 0)),
      }))
      .catch(() => ({ x: 0, y: 0 }));
    if (resolvedScrollX === undefined) resolvedScrollX = scrollPos.x;
    if (resolvedScrollY === undefined) resolvedScrollY = scrollPos.y;
  }

  const observationKey: ExtractedPageContext['key'] = {
    ordinal: enhanced?.ordinal ?? 1,
    requested: safeRequestedUrl,
    effective: safeEffectiveUrl,
    platform: 'web',
    profile: viewport.id,
    width: extracted.viewport.width,
    height: extracted.viewport.height,
    scheme: enhanced?.colorScheme ?? 'no-preference',
    motion: 'no-preference',
    step: 0,
    fold: enhanced?.foldIndex ?? 0,
    scrollX: resolvedScrollX,
    scrollY: resolvedScrollY,
    layerPath: layer ? [layer.id] : ['base'],
  };

  const hasExtendedTelemetry =
    extracted.scopes !== undefined &&
    extracted.witnesses !== undefined &&
    extracted.budgets !== undefined;
  const witnessesState: ExtractedPageContext['witnesses'] =
    extracted.witnesses !== undefined && extracted.budgets !== undefined
      ? ({
          state: 'measured',
          data: extracted.witnesses,
          truncated: extracted.budgets.truncated,
          ...(extracted.budgets.truncatedChannels.length > 0
            ? { truncatedChannels: extracted.budgets.truncatedChannels }
            : {}),
        } as ExtractedPageContext['witnesses'])
      : { state: 'not-run', reason: 'not-requested' };
  const extendedContext: ExtractedPageContext | undefined =
    (extendedChecks || opticalV2 || coverageMode === 'enhanced') && hasExtendedTelemetry
      ? {
          key: observationKey,
          generation: 1,
          frameId: extracted.frameId,
          unit: 'px',
          scaleFactor,
          scopes: extracted.scopes,
          layer,
          atoms: extracted.atoms,
          targets: extracted.webTargets
            ? {
                state: 'measured',
                data: extracted.webTargets,
                truncated: Boolean(extracted.webTargetsTruncated),
              }
            : { state: 'not-run', reason: 'guidelines-off' },
          masks: {
            state: 'measured',
            data: mergedOpticalOcclusions ?? [],
            truncated: false,
          },
          witnesses: witnessesState,
          styles: extracted.styles
            ? {
                state: 'measured',
                data: extracted.styles,
                truncated: extracted.styles.truncated,
              }
            : { state: 'not-run', reason: 'not-requested' },
          workspace: extracted.workspace
            ? {
                state: 'measured',
                data: extracted.workspace,
                truncated: extracted.workspace.truncated,
              }
            : { state: 'not-run', reason: 'advisories-off' },
          pageMeta,
          stats: mergedStats,
        }
      : undefined;

  const probeVerdictsOut: ProbeVerdict[] = [];

  const viewKey = `${safeEffectiveUrl}|${viewport.id}|${observationKey.scheme}|fold:${observationKey.fold}|${layer?.id ?? 'base'}`;
  const scopeId = extracted.scopes?.[0]?.id ?? 'doc:0';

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
      opticalOcclusions: mergedOpticalOcclusions,
      lang,
      stats: mergedStats,
      decodedScreenshot,
      analyzerOptions: options.analyzerOptions,
      checkPillOptical,
      pillOpticalOptions: options.pillOpticalOptions,
      ...(extendedChecks ? { extendedChecks: true } : {}),
      ...(opticalV2 ? { opticalV2: true } : {}),
      ...(rootCause ? { rootCause: true, dynamicStyles: extracted.dynamicStyles } : {}),
      ...(extendedContext ? { extendedContext } : {}),
      ...(extracted.coverage?.buttonCorners
        ? { buttonCorners: extracted.coverage.buttonCorners }
        : {}),
      ...(probeVerdictsOut ? { probeVerdictsOut } : {}),
      ...(extracted.workspace ? { workspaceFacts: extracted.workspace } : {}),
      ...(extracted.styles ? { styleFacts: extracted.styles } : {}),
      ...(enhanced?.lockShift ? { lockShift: enhanced.lockShift } : {}),
      ...(enhanced?.focusEvaluations ? { focusEvaluations: enhanced.focusEvaluations } : {}),
      ...(enhanced?.focusReferences ? { focusReferences: enhanced.focusReferences } : {}),
      ...(enhanced?.responsiveSweep ? { responsiveSweep: enhanced.responsiveSweep } : {}),
      ...(enhanced?.themeSwitch ? { themeSwitch: enhanced.themeSwitch } : {}),
      ...(enhanced?.enableComparisons ? { enableComparisons: true } : {}),
      ...(enhanced?.colorScheme ? { colorScheme: enhanced.colorScheme } : {}),
      ...(extracted.typographySamples !== undefined
        ? { typographySamples: extracted.typographySamples }
        : {}),
      ...(extracted.typographyTruncated !== undefined
        ? { typographyTruncated: extracted.typographyTruncated }
        : {}),
      viewKey,
      scopeId,
    }),
  );

  // 0-DOM pixel fallback & unscorable reason classification in enhanced mode
  let pixelFallback: ReadState<PixelFallbackProjection> | undefined;
  let unscorableReason: UnscorableReason | undefined;
  const title = await page.title().catch(() => '');

  if (coverageMode === 'enhanced' && extracted.atoms.length === 0) {
    const fbRes = await evaluateZeroAtomFallback({
      page,
      decodedScreenshot,
      opticalSkipReason,
      scaleFactor,
      atomCount: extracted.atoms.length,
      domNodesVisited: extracted.stats.domNodesVisited,
      httpStatus: enhanced?.httpStatus,
      title,
      redirectedFrom: enhanced?.redirectedFrom,
      safeEffectiveUrl,
      hasConsentWall: enhanced?.hasConsentWall,
    });
    pixelFallback = fbRes.pixelFallback;
    unscorableReason = fbRes.unscorableReason;
  }

  if (decodedScreenshot && enhanced?.onBaselineDecodedFrame) {
    enhanced.onBaselineDecodedFrame(decodedScreenshot, scaleFactor);
  }

  // Release full-frame decoded pixel buffer before running baseline screenshots or dynamic probes.
  decodedScreenshot = undefined;

  let screenshotPath: string | undefined;
  let crops: FindingCropArtifact[] | undefined;
  const hasFindings = analysis.findings.length > 0;
  await timed(timings, 'renderSaveMs', async () => {
    const saveOverview =
      options.screenshotPath &&
      !enhanced?.readOnlyCdp &&
      ((options.captureScreenshots ?? 'on-finding') !== 'on-finding' || hasFindings);
    if (tooLarge) {
      if (saveOverview || (options.cropsDir && hasFindings)) {
        imageErrors.push(`image size exceeds capture limit: ${physicalWidth}x${physicalHeight}`);
      }
      return;
    }
    const minShotBudgetMs = MIN_SCREENSHOT_BUDGET_MS;
    if (saveOverview && options.screenshotPath) {
      try {
        const rem = budget?.remaining();
        if (rem !== undefined && rem < minShotBudgetMs) {
          imageErrors.push(
            `overview: skipped (tight remaining budget ${rem}ms < ${minShotBudgetMs}ms)`,
          );
        } else {
          await captureOverlayScreenshot(
            page,
            analysis,
            options.screenshotPath,
            options.showGlobalRails ?? true,
            layer,
            budget,
          );
          screenshotPath = options.screenshotPath;
        }
      } catch (err) {
        imageErrors.push(`overview: ${errorText(err)}`);
      }
    }
    if (options.cropsDir && hasFindings && !enhanced?.readOnlyCdp) {
      try {
        const rem = budget?.remaining();
        if (rem !== undefined && rem < minShotBudgetMs) {
          imageErrors.push(
            `crops: skipped (tight remaining budget ${rem}ms < ${minShotBudgetMs}ms)`,
          );
        } else {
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
        }
      } catch (err) {
        imageErrors.push(`crops: ${errorText(err)}`);
      }
    }
  });
  if (budget?.signal.aborted && !imageErrors.length) {
    imageErrors.push(errorText(budget.signal.reason));
  }

  // Step 5–6: Execute dynamic probes AFTER clean baseline capture/screenshots and attach
  // comparisons + L1 references non-destructively without altering baseline findings or gridScore.
  let postDynamic: PostBaselineDynamicResult | undefined;
  if (enhanced?.runAfterBaselineCapture && !budget?.signal.aborted && !page.isClosed()) {
    postDynamic = await enhanced.runAfterBaselineCapture();
    if (postDynamic) {
      const nextComparisons =
        postDynamic.focusEvaluations !== undefined ||
        postDynamic.responsiveSweep !== undefined ||
        postDynamic.themeSwitch !== undefined
          ? mergeDynamicComparisonResults(analysis.comparisons, {
              focusEvaluations: postDynamic.focusEvaluations,
              responsiveSweep: postDynamic.responsiveSweep,
              themeSwitch: postDynamic.themeSwitch,
              lockShift: enhanced.lockShift,
            })
          : analysis.comparisons;
      const nextGuidelines =
        postDynamic.focusReferences && postDynamic.focusReferences.length > 0
          ? mergeL1GuidelineReferences(analysis.guidelines, 'web', postDynamic.focusReferences)
          : analysis.guidelines;
      if (nextComparisons !== analysis.comparisons || nextGuidelines !== analysis.guidelines) {
        analysis = {
          ...analysis,
          ...(nextComparisons ? { comparisons: nextComparisons } : {}),
          ...(nextGuidelines ? { guidelines: nextGuidelines } : {}),
        };
      }
    }
  }

  const effectiveEnhanced: MeasureEnhancedMeta | undefined = postDynamic
    ? {
        ...enhanced,
        ...(postDynamic.focusEvaluations ? { focusEvaluations: postDynamic.focusEvaluations } : {}),
        ...(postDynamic.focusReferences ? { focusReferences: postDynamic.focusReferences } : {}),
        ...(postDynamic.responsiveSweep ? { responsiveSweep: postDynamic.responsiveSweep } : {}),
        ...(postDynamic.themeSwitch ? { themeSwitch: postDynamic.themeSwitch } : {}),
      }
    : enhanced;

  const isEnhancedOrExtended =
    extendedChecks ||
    opticalV2 ||
    rootCause ||
    effectiveEnhanced?.focusProbeEnabled === true ||
    effectiveEnhanced?.responsiveSweepEnabled === true ||
    effectiveEnhanced?.themeSwitchProbeEnabled === true ||
    coverageMode === 'enhanced' ||
    advisoriesMode === 'craft' ||
    advisoriesMode === 'ai-slop' ||
    advisoriesMode === 'all' ||
    options.analyzerOptions?.layoutSpec?.version === 2 ||
    effectiveEnhanced?.forceProvenance === true ||
    effectiveEnhanced?.colorScheme !== undefined ||
    (effectiveEnhanced?.totalFolds !== undefined && effectiveEnhanced.totalFolds > 1) ||
    effectiveEnhanced?.focusEvaluations !== undefined ||
    effectiveEnhanced?.responsiveSweep !== undefined ||
    effectiveEnhanced?.themeSwitch !== undefined ||
    effectiveEnhanced?.readOnlyCdp === true;

  const sessionFingerprint = isEnhancedOrExtended
    ? await computeSessionPartitionFingerprint({
        page,
        rawPageUrl,
        readOnlyCdp: effectiveEnhanced?.readOnlyCdp,
        storageStateKeys: effectiveEnhanced?.storageStateKeys,
        localStorageInitKeys: effectiveEnhanced?.localStorageInitKeys,
      })
    : undefined;

  const isViewTruncated =
    Boolean(analysis.coverage?.geometry.truncated) ||
    Boolean(analysis.coverage?.atoms.truncated) ||
    Boolean(analysis.perf.truncation);
  const viewComplete = !budget?.signal.aborted && imageErrors.length === 0 && !isViewTruncated;

  const provenance =
    isEnhancedOrExtended && sessionFingerprint
      ? buildViewProvenance(
          options,
          extendedChecks,
          advisoriesMode,
          checkPillOptical,
          Boolean(layer),
          observationKey,
          viewComplete,
          urlFingerprint,
          sessionFingerprint,
          effectiveEnhanced,
        )
      : undefined;

  let consistencyObservations: ScanView['consistencyObservations'];
  const pageKey = (() => {
    try {
      const u = new URL(safeEffectiveUrl);
      return `${u.origin}${u.pathname}`;
    } catch {
      return safeEffectiveUrl;
    }
  })();
  const templateKey = buildNormalizedTemplateKey(pageKey, layer?.id ?? 'base');
  const sess = new CaliperSession();
  if (
    isEnhancedOrExtended &&
    extracted.workspace &&
    extracted.workspace.actionBars.length > 0
  ) {
    sess.recordFromWorkspaceFacts(
      {
        viewId: viewKey,
        pageKey,
        platform: 'web',
        viewportWidth: viewport.width,
        scheme: enhanced?.colorScheme ?? 'no-preference',
        templateKey,
        complete: !extracted.workspace.truncated && !budget?.signal.aborted,
      },
      extracted.workspace,
    );
  }
  if (extracted.typographySamples && extracted.typographySamples.length > 0) {
    const typoObs = buildCrossViewTypographyObservations({
      viewId: viewKey,
      pageKey,
      surfaceKey: layer?.id ?? 'base',
      templateKey,
      platform: 'web',
      unit: 'px',
      viewportWidth: viewport.width,
      scheme: enhanced?.colorScheme ?? 'no-preference',
      layerKind: layer?.kind ?? 'base',
      typographySamples: extracted.typographySamples,
      atoms: extracted.atoms,
      complete: !extracted.typographyTruncated && !budget?.signal.aborted,
    });
    for (const o of typoObs) sess.recordObservation(o);
  }
  const collectedObs = sess.getObservations();
  if (collectedObs.length > 0) consistencyObservations = collectedObs;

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
    ...(probeVerdictsOut && (extendedChecks || opticalV2 || probeVerdictsOut.length > 0)
      ? { probeVerdicts: probeVerdictsOut }
      : {}),
    ...(unscorableReason ? { unscorableReason } : {}),
    ...(enhanced?.totalFolds && enhanced.totalFolds > 1
      ? {
          foldIndex: enhanced.foldIndex ?? 0,
          totalFolds: enhanced.totalFolds,
          scrollY: enhanced.scrollY ?? 0,
        }
      : {}),
    ...(enhanced?.colorScheme ? { colorScheme: enhanced.colorScheme } : {}),
    ...(pixelFallback ? { pixelFallback } : {}),
    ...(consistencyObservations ? { consistencyObservations } : {}),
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
