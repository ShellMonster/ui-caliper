import { randomUUID } from 'node:crypto';
import { lstat, mkdir, rename, stat, unlink, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { chromium, devices, type Browser, type BrowserContext, type JSHandle, type Page, type Request } from 'playwright';
import {
  isOpticalCardCandidate,
  isOpticalControlCandidate,
} from '../../core/capture-evidence.js';
import { planFindingCrops, type CropPlanOptions } from '../../core/crops.js';
import {
  MAX_VIEWPORT_HEIGHT,
  MAX_VIEWPORT_WIDTH,
  MIN_VIEWPORT_HEIGHT,
  MIN_VIEWPORT_WIDTH,
  round2,
  validateViewportDimensions,
  VIEWPORT_PRESETS,
} from '../../core/geometry.js';
import { normalizeReportLang, pickLang } from '../../core/i18n.js';
import { validatePopoverLayerRuleOptions } from '../../core/layer-rules.js';
import {
  extractVisualAtomsInBrowser,
  unpackExtractedVisualAtomsResult,
  type DomExtractResult,
  type DomExtractOptions,
} from './dom-extractor.js';
import {
  runLayerBrowserProbe,
  type DiscoveredInitialOverlay,
  type DiscoveredLayerTrigger,
  type LayerProbeCommand,
  type LayerStateSnapshot,
  type LocatedLayerSurface,
  type TabProbe,
} from './layer-browser-probe.js';
import {
  isolateOtherOverlaySurfacesInBrowser,
  isolateWatermarkOverlaysInBrowser,
  restoreLayerPixelShieldBestEffort,
  restoreWatermarkOverlaysInBrowser,
  type LayerPixelIsolationPlan,
} from './pixel-shields.js';
import type { PillOpticalOptions } from '../../core/pill-optical.js';
import { analyzeAtomsAndOptical } from '../../core/pipeline.js';
import { MAX_PNG_PIXELS, MAX_PNG_DIMENSION, decodePng, type PixelImage } from '../../core/png-codec.js';
import { buildOverlayDto } from '../../core/rails.js';
import {
  attachCropPathsToAnalysis,
  buildCropArtifact,
  sanitizeArtifactSlug,
} from '../../runtime/node-pipeline.js';
import {
  protectNativeInputs,
  type ProtectedInput,
  writeNativeReports,
  writeScanReportFiles,
} from '../../runtime/report-writer.js';
import {
  clearRailCanvasOverlayInBrowser,
  renderRailCanvasOverlayInBrowser,
} from './redline-overlay.js';
import type { RailGridAnalysis } from '../../core/types/analysis.js';
import type { VisualAtom } from '../../core/types/atom.js';
import { VALID_LAYER_KINDS, type LayerKind, type ReportLang, type ViewportPreset } from '../../core/types/base.js';
import type { BoxRect } from '../../core/types/bounds.js';
import type { AnalyzerOptions } from '../../core/types/config.js';
import type { LayerAttempt, ScanView, WebScanTimings } from '../../core/types/scan.js';
import type { FindingCropArtifact } from '../../core/types/l0/finding.js';
import type { LayerMeta } from '../../core/types/scope.js';

export { VIEWPORT_PRESETS };

export interface LayerInteractionStep {
  readonly label: string;
  readonly triggerSelector: string;
  readonly surfaceSelector?: string;
  readonly kind?: LayerKind;
  readonly closeKey?: string;
}

export interface ScanTargetOptions {
  readonly urls: readonly string[];
  readonly viewports?: readonly ViewportPreset[];
  readonly outDir?: string;
  /** Additional read-only inputs (such as the CLI layout spec), including filesystem aliases. */
  readonly protectedInputPaths?: readonly ProtectedInput[];
  readonly captureScreenshots?: 'always' | 'on-finding' | 'never';
  /** Capture zoomed local redline crops around each finding. Default: true (when captureScreenshots !== 'never') */
  readonly captureCrops?: boolean;
  readonly cropOptions?: CropPlanOptions;
  readonly showGlobalRails?: boolean;
  readonly waitAfterLoadMs?: number;
  readonly readySelector?: string;
  readonly waitForReady?: (page: Page, url: string) => Promise<void>;
  readonly waitForFonts?: boolean;
  readonly allowHttpErrorStatus?: boolean;
  /** Reuse a page serially. Defaults to true when localStorageInit is supplied. */
  readonly sharedSession?: boolean;
  /** Maximum independent pages in flight (1..4). */
  readonly concurrency?: number;
  /** Enable touch, mobile layout and mobile Chromium UA on phone presets. */
  readonly mobileEmulation?: boolean;
  /** Per URL and viewport deadline in ms (1000..120000). Default: 25000 */
  readonly timeoutMs?: number;
  readonly localStorageInit?: Record<string, string>;
  readonly extractOptions?: DomExtractOptions;
  readonly analyzerOptions?: AnalyzerOptions;
  /** Report & diagnostic message language (`'zh'` default or `'en'`). */
  readonly lang?: ReportLang;
  /** Measure optical vertical text spacing inside pills/chips/buttons via rendered pixels. Default: true */
  readonly checkPillOptical?: boolean;
  readonly pillOpticalOptions?: PillOpticalOptions;
  /** Temporarily isolate fullscreen `pointer-events: none` tiled watermark overlays during optical screenshot capture via non-mutating `<style>` injection. Default: true */
  readonly isolateWatermarks?: boolean;
  /** Automatically discover and safely expand visible dropdowns, menus, and inactive tabs as isolated layers. Default: false */
  readonly exploreLayers?: boolean;
  /** Hard cap on explored/interactive layers per page (1..20). Default: 6 */
  readonly maxLayersPerPage?: number;
  /** Declarative interaction steps to open dialogs, drawers, popovers, or dropdowns as isolated layers. */
  readonly layerInteractions?: readonly LayerInteractionStep[];
  readonly beforeScan?: (page: Page, url: string) => Promise<void>;
}

function validateLayerOptions(options: {
  readonly exploreLayers?: boolean;
  readonly maxLayersPerPage?: number;
  readonly layerInteractions?: readonly LayerInteractionStep[];
}): number {
  if (options.exploreLayers !== undefined && typeof options.exploreLayers !== 'boolean') {
    throw new TypeError(
      `exploreLayers must be a boolean, got ${typeof options.exploreLayers}`,
    );
  }
  const maxLayers = options.maxLayersPerPage ?? 6;
  if (
    typeof maxLayers !== 'number' ||
    !Number.isInteger(maxLayers) ||
    maxLayers < 1 ||
    maxLayers > 20
  ) {
    throw new RangeError(
      `maxLayersPerPage must be an integer in [1, 20], got ${String(options.maxLayersPerPage)}`,
    );
  }
  if (options.layerInteractions !== undefined) {
    if (!Array.isArray(options.layerInteractions)) {
      throw new TypeError('layerInteractions must be an array');
    }
    if (options.layerInteractions.length > 20) {
      throw new RangeError(
        `layerInteractions length must be <= 20, got ${options.layerInteractions.length}`,
      );
    }
    for (let i = 0; i < options.layerInteractions.length; i++) {
      const step = options.layerInteractions[i];
      if (!step || typeof step !== 'object') {
        throw new TypeError(`layerInteractions[${i}] must be a non-null object`);
      }
      if (typeof step.label !== 'string') {
        throw new TypeError(`layerInteractions[${i}].label must be a string`);
      }
      if (!step.label.trim()) {
        throw new RangeError(`layerInteractions[${i}].label must be a non-empty string`);
      }
      if (typeof step.triggerSelector !== 'string') {
        throw new TypeError(`layerInteractions[${i}].triggerSelector must be a string`);
      }
      if (!step.triggerSelector.trim()) {
        throw new RangeError(`layerInteractions[${i}].triggerSelector must be a non-empty string`);
      }
      if (step.surfaceSelector !== undefined) {
        if (typeof step.surfaceSelector !== 'string') {
          throw new TypeError(`layerInteractions[${i}].surfaceSelector must be a string`);
        }
        if (!step.surfaceSelector.trim()) {
          throw new RangeError(`layerInteractions[${i}].surfaceSelector must be a non-empty string`);
        }
      }
      if (step.kind !== undefined && !VALID_LAYER_KINDS.has(step.kind)) {
        throw new RangeError(
          `layerInteractions[${i}].kind must be a valid LayerKind, got ${String(step.kind)}`,
        );
      }
      if (step.closeKey !== undefined) {
        if (typeof step.closeKey !== 'string') {
          throw new TypeError(`layerInteractions[${i}].closeKey must be a string`);
        }
        if (!step.closeKey.trim()) {
          throw new RangeError(`layerInteractions[${i}].closeKey must be a non-empty string`);
        }
      }
    }
  }
  return maxLayers;
}

function validateViewport(vp: ViewportPreset): void {
  if (!Number.isInteger(vp.width) || !Number.isInteger(vp.height)) {
    throw new RangeError(
      `Invalid viewport "${vp.id}": width must be ${MIN_VIEWPORT_WIDTH}..${MAX_VIEWPORT_WIDTH} and height must be ${MIN_VIEWPORT_HEIGHT}..${MAX_VIEWPORT_HEIGHT} (got ${vp.width}x${vp.height})`,
    );
  }
  try {
    validateViewportDimensions(vp);
  } catch {
    throw new RangeError(
      `Invalid viewport "${vp.id}": width must be ${MIN_VIEWPORT_WIDTH}..${MAX_VIEWPORT_WIDTH} and height must be ${MIN_VIEWPORT_HEIGHT}..${MAX_VIEWPORT_HEIGHT} (got ${vp.width}x${vp.height})`,
    );
  }
}

function waitAnimationFramesInBrowser(args: { readonly frames: number }): Promise<void> {
  return new Promise((resolveFrame) => {
    let remaining = Math.max(1, args.frames);
    const step = () => {
      remaining--;
      if (remaining <= 0) resolveFrame();
      else requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  });
}

// Compatibility shim for tsx / esbuild `keepNames: true` injecting `__name(fn, "name")`
// inside functions serialized into Chromium via `page.evaluate(...)`.
// Passed as a raw string so bundlers/transpilers never rewrite the shim itself.
const BROWSER_EVAL_SHIM =
  'if (typeof globalThis.__name !== "function") { globalThis.__name = function(target, value) { try { Object.defineProperty(target, "name", { value: value, configurable: true }); } catch {} return target; }; }';

async function ensureBrowserEvalShim(page: Page): Promise<void> {
  await page.evaluate(BROWSER_EVAL_SHIM);
}

interface ScanBudget {
  readonly remaining: () => number;
  readonly signal: AbortSignal;
  readonly cancelled: Promise<never>;
  readonly checkOutputPath?: Awaited<ReturnType<typeof protectNativeInputs>>;
}

function withinBudget<T>(budget: ScanBudget | undefined, start: () => Promise<T>): Promise<T> {
  if (!budget) return start();
  budget.remaining();
  return Promise.race([start(), budget.cancelled]);
}

async function capturePng(page: Page, budget?: ScanBudget, clip?: FindingCropArtifact['clip']) {
  return withinBudget(budget, () => page.screenshot({ type: 'png', clip, timeout: budget?.remaining() }));
}

// Never give Playwright a path: a late screenshot must not publish an artifact.
// Only publish a complete regular file. The random sibling also avoids opening a
// FIFO or following a symlink swapped into the destination after the check.
async function savePng(path: string, data: Buffer, budget?: ScanBudget): Promise<void> {
  await withinBudget(budget, async () => {
    await mkdir(dirname(path), { recursive: true });
    budget?.remaining();
    const temp = `${path}.${randomUUID()}.tmp`;
    try {
      await writeFile(temp, data, { flag: 'wx', signal: budget?.signal });
      // The exclusive temporary file cannot alias an input. Check the destination
      // immediately before publication, after the asynchronous PNG write.
      const existing = await lstat(path, { bigint: true }).catch(err => {
        if (err.code !== 'ENOENT') throw err;
        return undefined;
      });
      if (existing && budget?.checkOutputPath) {
        await budget.checkOutputPath(path, existing.isSymbolicLink() ? await stat(path, { bigint: true }) : existing);
      }
      if (existing && !existing.isFile()) throw new Error(`Not a regular file: ${path}`);
      budget?.remaining();
      await rename(temp, path);
      if (budget?.signal.aborted) await unlink(path).catch(() => {});
    } catch (err) {
      await unlink(temp).catch(() => {});
      throw err;
    }
  });
}

async function captureOverlayScreenshot(
  page: Page,
  analysis: RailGridAnalysis,
  screenshotPath: string,
  showGlobalRails: boolean,
  layer?: LayerMeta,
  budget?: ScanBudget,
): Promise<void> {
  await ensureBrowserEvalShim(page);
  const dto = buildOverlayDto(analysis, undefined, 'px', layer);
  try {
    await page.evaluate(renderRailCanvasOverlayInBrowser, {
      dto,
      options: { showGlobalRails, showHud: true },
    });
    await page.evaluate(waitAnimationFramesInBrowser, { frames: 1 });
    await savePng(screenshotPath, await capturePng(page, budget), budget);
  } finally {
    await page.evaluate(clearRailCanvasOverlayInBrowser, {}).catch(() => {});
  }
}

async function captureFindingCrops(
  page: Page,
  analysis: RailGridAnalysis,
  cropsDir: string,
  filePrefix: string,
  imageErrors: string[],
  cropOptions?: CropPlanOptions,
  layer?: LayerMeta,
  lang: ReportLang = 'zh',
  budget?: ScanBudget,
): Promise<{ crops: FindingCropArtifact[]; findingToCropPath: Map<string, string> }> {
  const planned = planFindingCrops(analysis.findings, analysis.viewport, cropOptions);
  if (planned.length === 0) {
    return { crops: [], findingToCropPath: new Map() };
  }

  await withinBudget(budget, () => mkdir(cropsDir, { recursive: true }));
  const crops: FindingCropArtifact[] = [];
  const findingToCropPath = new Map<string, string>();

  for (const item of planned) {
    const primaryRule = item.findings[0]?.rule ?? 'finding';
    const shotPath = resolve(cropsDir, `${filePrefix}_${item.id.toLowerCase()}_${primaryRule}.png`);
    const dto = buildOverlayDto(analysis, item.findings, 'px', layer);

    try {
      await page.evaluate(renderRailCanvasOverlayInBrowser, {
        dto,
        options: {
          showGlobalRails: false,
          showHud: false,
          focusClip: item.clip,
        },
      });
      await page.evaluate(waitAnimationFramesInBrowser, { frames: 1 });
      await savePng(shotPath, await capturePng(page, budget, item.clip), budget);
    } catch (err) {
      imageErrors.push(`crop ${item.id}: ${errorText(err)}`);
      if (budget?.signal.aborted || page.isClosed()) break;
      continue;
    } finally {
      await page.evaluate(clearRailCanvasOverlayInBrowser, {}).catch(() => {});
    }

    const artifact = buildCropArtifact(item, shotPath, lang);
    for (const fid of artifact.findingIds) {
      findingToCropPath.set(fid, shotPath);
    }

    crops.push(artifact);
  }

  return { crops, findingToCropPath };
}

let nextWatermarkShieldSeq = 0;
let nextLayerPixelShieldSeq = 0;

function hasOpticalTargets(atoms: readonly VisualAtom[]): VisualAtom[] {
  return atoms.filter((a) => isOpticalControlCandidate(a) || isOpticalCardCandidate(a));
}

async function captureDecodedForOpticalIfNeeded(
  page: Page,
  atoms: readonly VisualAtom[],
  viewportWidth: number,
  checkPillOptical: boolean,
  isolateWatermarks = true,
  layerPixelIsolation?: LayerPixelIsolationPlan,
  fallbackScaleFactor = 1,
  budget?: ScanBudget,
): Promise<{
  decodedScreenshot?: PixelImage;
  scaleFactor: number;
  watermarksIsolated: number;
  opticalSkipReason?: ScanView['opticalSkipReason'];
}> {
  if (!checkPillOptical) return { scaleFactor: fallbackScaleFactor, watermarksIsolated: 0 };
  const candidates = hasOpticalTargets(atoms);
  if (!candidates.length) return { scaleFactor: fallbackScaleFactor, watermarksIsolated: 0 };

  const shieldId = `lrp-wm-${++nextWatermarkShieldSeq}-${Date.now()}`;
  const layerShieldId = `lrp-layer-pixel-${++nextLayerPixelShieldSeq}-${Date.now()}`;
  let watermarksIsolated = 0;
  let attemptedIsolation = false;
  let layerShieldNeedsCleanup = false;
  try {
    // Verify sibling coverage after any watermark shield has taken effect.
    if (isolateWatermarks) {
      attemptedIsolation = true;
      const res = await page
        .evaluate(isolateWatermarkOverlaysInBrowser, { shieldId })
        .catch(() => ({ isolatedCount: 0 }));
      watermarksIsolated = res.isolatedCount;
      if (watermarksIsolated > 0) {
        await page.evaluate(waitAnimationFramesInBrowser, { frames: 1 }).catch(() => {});
      }
    }
    if (layerPixelIsolation && layerPixelIsolation.knownSurfaceSelectors.length > 0) {
      const outcome = await page
        .evaluate(isolateOtherOverlaySurfacesInBrowser, {
          shieldId: layerShieldId,
          probes: candidates.slice(0, 65).map(({ selector, rect }) => ({ selector, rect })),
          knownSurfaceSelectors: layerPixelIsolation.knownSurfaceSelectors,
          currentSurfaceSelector: layerPixelIsolation.currentSurfaceSelector,
        })
        .catch(() => 'layer-isolation-failed' as const);
      layerShieldNeedsCleanup = outcome !== 'none' && outcome !== 'backdrop';
      if (outcome === 'backdrop' || outcome === 'layer-isolation-failed') {
        return { scaleFactor: fallbackScaleFactor, watermarksIsolated, opticalSkipReason: outcome };
      }
    }
    const rawPng = await capturePng(page, budget);
    const decodedScreenshot = decodePng(rawPng);
    const scaleFactor =
      viewportWidth > 0 ? round2(decodedScreenshot.width / viewportWidth) : fallbackScaleFactor;
    return { decodedScreenshot, scaleFactor, watermarksIsolated };
  } finally {
    if (attemptedIsolation) {
      await page.evaluate(restoreWatermarkOverlaysInBrowser, { shieldId }).catch(() => {});
      if (watermarksIsolated > 0) {
        await page.evaluate(waitAnimationFramesInBrowser, { frames: 1 }).catch(() => {});
      }
    }
    if (layerShieldNeedsCleanup) {
      await restoreLayerPixelShieldBestEffort(page, layerShieldId);
      await page.evaluate(waitAnimationFramesInBrowser, { frames: 1 }).catch(() => {});
    }
  }
}

function newTimings(): WebScanTimings {
  return { navigationMs: 0, waitMs: 0, extractionMs: 0, imageMs: 0, coreMs: 0, renderSaveMs: 0, reloadCount: 0, totalMs: 0 };
}

async function timed<T>(timings: WebScanTimings, key: Exclude<keyof WebScanTimings, 'reloadCount' | 'totalMs'>, run: () => T | Promise<T>): Promise<T> {
  const start = performance.now();
  try {
    return await run();
  } finally {
    timings[key] += performance.now() - start;
  }
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

interface OpenPageOptions extends Pick<ScanTargetOptions,
  'extractOptions' | 'analyzerOptions' | 'checkPillOptical' | 'pillOpticalOptions' |
  'isolateWatermarks' | 'cropOptions' | 'showGlobalRails' | 'lang' | 'captureScreenshots'> {
  screenshotPath?: string;
  cropsDir?: string;
  cropFilePrefix?: string;
}

async function extractView(page: Page, options: DomExtractOptions | undefined, profile: AnalyzerOptions['guidelines']): Promise<DomExtractResult> {
  const raw = await page.evaluate(extractVisualAtomsInBrowser<true>, {
    ...options, returnJsonString: true as const, includeWebTargets: profile === 'auto' || profile === 'web-wcag',
  });
  return unpackExtractedVisualAtomsResult(raw);
}

async function measureView(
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
  const tooLarge = physicalWidth * physicalHeight > MAX_PNG_PIXELS ||
    Math.max(physicalWidth, physicalHeight) > MAX_PNG_DIMENSION;
  const checkPillOptical = options.checkPillOptical ?? true;
  const imageErrors: string[] = [];
  const lang = normalizeReportLang(options.lang ?? options.analyzerOptions?.lang);
  const { decodedScreenshot, scaleFactor, watermarksIsolated, opticalSkipReason } =
    await timed(timings, 'imageMs', async (): Promise<Awaited<ReturnType<typeof captureDecodedForOpticalIfNeeded>>> => {
      if (tooLarge) {
        return { scaleFactor: dpr, watermarksIsolated: 0,
          opticalSkipReason: checkPillOptical ? 'pixel-limit-exceeded' : undefined };
      }
      try {
        return await captureDecodedForOpticalIfNeeded(page, extracted.atoms, width,
          checkPillOptical, options.isolateWatermarks, isolation, dpr, budget);
      } catch (err) {
        imageErrors.push(`optical: ${errorText(err)}`);
        return { scaleFactor: dpr, watermarksIsolated: 0, opticalSkipReason: 'screenshot-failed' };
      }
    });

  let analysis = await timed(timings, 'coreMs', () => analyzeAtomsAndOptical({
    atoms: extracted.atoms,
    webTargets: extracted.webTargets, webTargetsTruncated: extracted.webTargetsTruncated,
    viewport: extracted.viewport,
    platform: 'web',
    unit: 'px',
    scaleFactor,
    layer,
    pageMeta: watermarksIsolated ? { ...extracted.pageMeta, watermarksIsolated } : extracted.pageMeta,
    opticalOcclusions: extracted.opticalOcclusions,
    lang,
    stats: { ...extracted.stats, watermarksIsolated },
    decodedScreenshot,
    analyzerOptions: options.analyzerOptions,
    checkPillOptical,
    pillOpticalOptions: options.pillOpticalOptions,
  }));

  let screenshotPath: string | undefined;
  let crops: FindingCropArtifact[] | undefined;
  const hasFindings = analysis.findings.length > 0;
  await timed(timings, 'renderSaveMs', async () => {
    const saveOverview = options.screenshotPath && (options.captureScreenshots !== 'on-finding' || hasFindings);
    if (tooLarge) {
      if (saveOverview || (options.cropsDir && hasFindings)) {
        imageErrors.push(`image size exceeds capture limit: ${physicalWidth}x${physicalHeight}`);
      }
      return;
    }
    if (saveOverview && options.screenshotPath) {
      try {
        budget?.remaining();
        await captureOverlayScreenshot(page, analysis, options.screenshotPath, options.showGlobalRails ?? true, layer, budget);
        screenshotPath = options.screenshotPath;
      } catch (err) {
        imageErrors.push(`overview: ${errorText(err)}`);
      }
    }
    if (options.cropsDir && hasFindings) {
      try {
        const captured = await captureFindingCrops(page, analysis, options.cropsDir,
          options.cropFilePrefix ?? viewport.id, imageErrors, options.cropOptions, layer, lang, budget);
        crops = captured.crops;
        analysis = attachCropPathsToAnalysis(analysis, captured.findingToCropPath);
      } catch (err) {
        imageErrors.push(`crops: ${errorText(err)}`);
      }
    }
  });
  const title = await page.title().catch(() => '');
  if (budget?.signal.aborted && !imageErrors.length) imageErrors.push(errorText(budget.signal.reason));
  return {
    url: page.url(), title, platform: 'web', unit: 'px',
    phase: budget?.signal.aborted ? 'analysis' : 'complete', timings, scaleFactor, viewport, analysis, layer, opticalSkipReason,
    screenshotPath, crops, scannedAt: new Date().toISOString(),
    ...(imageErrors.length ? { imageErrors } : {}),
  };
}

export async function analyzeOpenPage(
  page: Page,
  viewport: ViewportPreset,
  options: OpenPageOptions = {},
): Promise<ScanView> {
  validateViewport(viewport);
  if (options.isolateWatermarks !== undefined && typeof options.isolateWatermarks !== 'boolean') {
    throw new TypeError(`isolateWatermarks must be a boolean, got ${typeof options.isolateWatermarks}`);
  }
  const start = performance.now();
  const timings = newTimings();
  await ensureBrowserEvalShim(page);
  const dpr = await page.evaluate(() => window.devicePixelRatio || 1);
  const extracted = await timed(timings, 'extractionMs', () =>
    extractView(page, options.extractOptions, options.analyzerOptions?.guidelines));
  const view = await measureView(page, viewport, extracted, options, timings, dpr);
  timings.totalMs = performance.now() - start;
  return view;
}

function createEmptyAnalysis(viewport: ViewportPreset): RailGridAnalysis {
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

type NodeLayerProbeCommand =
  | Exclude<LayerProbeCommand, { readonly op: 'read-state' }>
  | {
      readonly op: 'read-state';
      readonly explicit: readonly string[];
      readonly tabTrigger?: string;
      readonly probe?: JSHandle<TabProbe>;
    };

function evalLayerProbe<T>(page: Page, cmd: NodeLayerProbeCommand): Promise<T> {
  // Playwright unwraps nested JSHandles inside plain object arguments automatically.
  return page.evaluate(runLayerBrowserProbe as (arg: unknown) => T, cmd as unknown);
}

// Single-frame color separation assumes the same glyph coverage in every RGB channel.
export function launchScanBrowser(checkPillOptical = true): Promise<Browser> {
  return chromium.launch({ headless: true, args: checkPillOptical ? ['--disable-lcd-text'] : [] });
}

interface MainDocument {
  url: string;
  httpStatus?: number;
  failure?: string;
}

function isBrowserErrorPage(url: string): boolean {
  return /^(?:chrome-error:|edge-error:|about:(?:neterror|certerror|blocked)(?:[?#]|$))/i.test(url);
}

// Only a main-frame commit consumes a response. In particular, a 204/205 reload
// leaves the old document alive, even if its next event is a same-URL hash change.
function trackMainDocument(page: Page): MainDocument {
  const document: MainDocument = { url: page.url() };
  let pending: Request | undefined;
  let status: number | undefined;
  page.on('request', request => {
    if (!request.isNavigationRequest() || request.frame() !== page.mainFrame()) return;
    pending = request;
    status = undefined;
  });
  page.on('response', response => {
    if (response.request() !== pending) return;
    const code = response.status();
    if (code === 204 || code === 205 || code === 304) {
      pending = undefined;
      return;
    }
    status = code;
  });
  page.on('requestfailed', request => {
    if (request !== pending) return;
    pending = undefined;
    const reason = request.failure()?.errorText;
    if (reason === 'net::ERR_ABORTED') return; // Superseded navigation or download.
    document.url = request.url();
    document.httpStatus = undefined;
    document.failure = `Navigation failed for ${request.url()}: ${reason ?? 'network error'}`;
  });
  page.on('framenavigated', frame => {
    if (frame !== page.mainFrame()) return;
    document.url = frame.url();
    if (isBrowserErrorPage(document.url)) {
      document.httpStatus = undefined;
      document.failure ??= `Navigation failed: browser error page ${document.url}`;
    } else if (!/^https?:/i.test(document.url)) {
      document.httpStatus = undefined;
      document.failure = undefined;
    } else if (pending && status !== undefined && pending.url().split('#')[0] === document.url.split('#')[0]) {
      document.httpStatus = status;
      document.failure = undefined;
    } else {
      return; // Fragment or history change, no new document.
    }
    pending = undefined;
  });
  return document;
}

function documentFailure(document: MainDocument, allowHttpErrorStatus?: boolean): string | undefined {
  if (document.failure) return document.failure;
  if (!/^https?:/i.test(document.url)) return;
  const code = document.httpStatus;
  if (code === undefined) return 'Missing HTTP response';
  if (!allowHttpErrorStatus && (code < 200 || code >= 400)) return `HTTP ${code} loading page`;
}

const DOCS_OR_CONTENT_PREFIX_RE =
  /^\/(?:docs?|documentation|guide|guides|blog|reference|learn|tutorial|tutorials|examples|changelog|wiki|help|faq)(?:\/|$)/i;
const AUTH_REDIRECT_PATH_RE =
  /(?:(?:^|\/)(?:login|log-in|log_in|signin|sign-in|sign_in|authorize)(?:\/[^/]*)?$|(?:^|\/)(?:auth|sso|oauth2?|connect|openid-connect)\/(?:v\d+\/)?(?:login|log-in|signin|sign-in|authorize|authenticate|auth|saml|oidc|callback)\/?$|^\/(?:auth|authenticate|sso|oauth2?)\/?$)/i;

function normalizeRouteTarget(url: URL): {
  readonly pathname: string;
  readonly hashPath: string;
  readonly key: string;
} {
  const pathname = url.pathname || '/';
  const hashPath = url.hash.startsWith('#/') ? url.hash.slice(1).split('?')[0] : '';
  return { pathname, hashPath, key: `${pathname}${hashPath}` };
}

function isAuthPath(path: string): boolean {
  if (!path || DOCS_OR_CONTENT_PREFIX_RE.test(path)) return false;
  return AUTH_REDIRECT_PATH_RE.test(path);
}

function isAuthRoute(url: URL): boolean {
  const { pathname, hashPath } = normalizeRouteTarget(url);
  if (hashPath) {
    return isAuthPath(hashPath) || (pathname !== '/' && isAuthPath(pathname));
  }
  return isAuthPath(pathname);
}

export function detectAuthRedirect(
  requestedUrl: string,
  finalUrl: string,
  lang: ReportLang = 'zh',
): { readonly redirectedFrom: string; readonly authRedirectWarning: string } | undefined {
  let req: URL;
  let fin: URL;
  try {
    req = new URL(requestedUrl);
    fin = new URL(finalUrl);
  } catch {
    return undefined;
  }
  const reqNorm = normalizeRouteTarget(req);
  const finNorm = normalizeRouteTarget(fin);
  if (reqNorm.key === finNorm.key) return undefined;
  if (isAuthRoute(req)) return undefined;
  if (!isAuthRoute(fin)) return undefined;
  const authRedirectWarning = pickLang(
    lang,
    `目标页面发生登录/鉴权重定向：请求 ${requestedUrl} 实际落至 ${finalUrl}（当前扫描结果为登录页而非目标业务页，请注入会话后复扫）`,
    `Auth/login redirect detected: requested ${requestedUrl} landed on ${finalUrl} (scanned login page instead of target route; supply an authenticated session to scan the target page)`,
  );
  return { redirectedFrom: requestedUrl, authRedirectWarning };
}

export async function scanUrls(options: ScanTargetOptions): Promise<{
  results: ScanView[];
  reportJsonPath?: string;
  reportHtmlPath?: string;
  reportWriteErrors?: readonly string[];
}> {
  if (!options.urls || options.urls.length === 0) {
    throw new RangeError('scanUrls requires at least one URL');
  }
  const waitMs = options.waitAfterLoadMs ?? 0;
  if (typeof waitMs !== 'number' || !Number.isFinite(waitMs) || waitMs < 0 || waitMs > 60_000) {
    throw new RangeError(
      `waitAfterLoadMs must be a finite number in [0, 60000], got ${String(waitMs)}`,
    );
  }
  const navTimeoutMs = options.timeoutMs ?? 25_000;
  if (
    typeof navTimeoutMs !== 'number' ||
    !Number.isFinite(navTimeoutMs) ||
    navTimeoutMs < 1_000 ||
    navTimeoutMs > 120_000
  ) {
    throw new RangeError(
      `timeoutMs must be a finite number in [1000, 120000], got ${String(navTimeoutMs)}`,
    );
  }
  const resolvedLang = normalizeReportLang(options.lang ?? options.analyzerOptions?.lang);
  if (options.isolateWatermarks !== undefined && typeof options.isolateWatermarks !== 'boolean') {
    throw new TypeError(
      `isolateWatermarks must be a boolean, got ${typeof options.isolateWatermarks}`,
    );
  }
  const maxLayersPerPage = validateLayerOptions({
    exploreLayers: options.exploreLayers,
    maxLayersPerPage: options.maxLayersPerPage,
    layerInteractions: options.layerInteractions,
  });
  validatePopoverLayerRuleOptions(options.analyzerOptions?.popoverRules);

  const exploreLayers = options.exploreLayers ?? false;
  const layerInteractions = options.layerInteractions ?? [];
  const multiLayerEnabled = exploreLayers || layerInteractions.length > 0;

  const viewports =
    options.viewports && options.viewports.length > 0
      ? options.viewports
      : [VIEWPORT_PRESETS['13inch'], VIEWPORT_PRESETS['27inch-1080p']];
  for (const vp of viewports) validateViewport(vp);

  const captureMode = options.captureScreenshots ?? 'on-finding';
  const captureCropsEnabled = (options.captureCrops ?? true) && captureMode !== 'never';
  const outDir = options.outDir ? resolve(options.outDir) : undefined;
  const protectedErrors: string[] = [];
  const protect = outDir && options.protectedInputPaths?.length
    ? await protectNativeInputs(options.protectedInputPaths) : undefined;
  const checkOutputPath: typeof protect = protect && (async (path, file) => {
    try {
      await protect(path, file);
    } catch (err) {
      protectedErrors.push(errorText(err));
      throw err;
    }
  });
  const shotsDir = outDir ? resolve(outDir, 'screenshots') : undefined;
  const cropsDir = shotsDir ? resolve(shotsDir, 'crops') : undefined;
  const concurrency = options.concurrency === undefined ? 1 : options.concurrency;
  if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 4) {
    throw new RangeError('concurrency must be an integer in [1, 4]');
  }
  for (const key of ['allowHttpErrorStatus', 'waitForFonts', 'sharedSession', 'mobileEmulation'] as const) {
    if (options[key] !== undefined && typeof options[key] !== 'boolean') {
      throw new TypeError(`${key} must be a boolean`);
    }
  }
  if (options.readySelector !== undefined &&
      (typeof options.readySelector !== 'string' || !options.readySelector.trim())) {
    throw new TypeError('readySelector must be a non-empty string');
  }
  if (options.waitForReady !== undefined && typeof options.waitForReady !== 'function') {
    throw new TypeError('waitForReady must be a function');
  }
  const shared = options.sharedSession ?? !!options.localStorageInit;
  const results: ScanView[] = [];
  let reportJsonPath: string | undefined;
  let reportHtmlPath: string | undefined;
  let reportWriteErrors: readonly string[] | undefined;

  const browser = await launchScanBrowser(options.checkPillOptical);
  try {
    // Touch/UA settings are immutable within a context. Share only within the same profile.
    const sessions = new Map<boolean, Page>();
    const documents = new WeakMap<Page, MainDocument>();
    // Filesystem rename cannot be cancelled once submitted. Its destination must
    // never be reused by a later scan, including scans in another process.
    const scanId = randomUUID();
    const scanTarget = async (vp: ViewportPreset, url: string, ordinal: number) => {
      const results: ScanView[] = [];
      const attempts: LayerAttempt[] = [];
      const initialFailures: LayerAttempt[] = [];
      const timings = newTimings();
      const started = performance.now();
      const mobile = !!options.mobileEmulation && (vp.id === 'iphone-15' || vp.id === 'pixel-8');
      let context: BrowserContext | undefined;
      let current: MainDocument | undefined;
      let phase: ScanView['phase'] = 'setup';
      const controller = new AbortController();
      let expired = false;
      let rejectCallback: (reason: Error) => void;
      const cancellation = new Promise<never>((_, reject) => { rejectCallback = reject; });
      // A page close cancels pending browser operations, including rAF, probes and screenshots.
      // SDK callbacks can also await non-browser work, so race them against the same deadline.
      const timeoutError = () => new Error(`Timed out after ${navTimeoutMs}ms during ${phase}`);
      const expire = () => {
        if (expired) return;
        expired = true;
        controller.abort(timeoutError());
        if (context) void context.close().catch(() => {});
        rejectCallback(controller.signal.reason);
      };
      const deadline = setTimeout(expire, navTimeoutMs);
      cancellation.catch(() => {});
      const remaining = () => {
        const ms = Math.ceil(started + navTimeoutMs - performance.now());
        if (ms <= 0) expire();
        controller.signal.throwIfAborted();
        return ms;
      };
      const budget = { signal: controller.signal, remaining, cancelled: cancellation, checkOutputPath };
      try {
        let session = sessions.get(mobile);
        if (!session || session.isClosed()) {
          context = await browser.newContext({
            viewport: { width: vp.width, height: vp.height },
            deviceScaleFactor: 2,
            serviceWorkers: 'block',
            ...(mobile ? { isMobile: true, hasTouch: true, userAgent: devices['Pixel 8'].userAgent } : {}),
          });
          remaining();
          await context.addInitScript(BROWSER_EVAL_SHIM);
          if (options.localStorageInit && Object.keys(options.localStorageInit).length > 0) {
            await context.addInitScript((entries: Record<string, string>) => {
              for (const [k, v] of Object.entries(entries)) window.localStorage.setItem(k, v);
            }, options.localStorageInit);
          }
          session = await context.newPage();
          documents.set(session, trackMainDocument(session));
          if (shared) sessions.set(mobile, session);
        } else {
          context = session.context();
          await session.setViewportSize({ width: vp.width, height: vp.height });
        }
        const page = session;
        const main = documents.get(page)!;
        const verifyDocument = () => {
          const failure = documentFailure(main, options.allowHttpErrorStatus);
          if (failure) throw new Error(failure);
        };
        const loadBaselinePage = async () => {
          remaining();
          phase = 'navigation';
          current = undefined;
          await timed(timings, 'navigationMs', () =>
            page.goto(url, { waitUntil: 'domcontentloaded', timeout: remaining() }));
          // Keep the live event state through readiness, even if the context is
          // closed by the deadline before the next explicit verification.
          current = main;
          verifyDocument();
          phase = 'readiness';
          await timed(timings, 'waitMs', async () => {
            if (!options.readySelector && !options.waitForReady) {
              await page.waitForLoadState('networkidle', { timeout: Math.min(5000, remaining()) })
                .catch(err => { if (err.name !== 'TimeoutError') throw err; });
            }
            remaining();
            if (options.beforeScan) await Promise.race([options.beforeScan(page, url), cancellation]);
            if (options.readySelector) {
              await page.locator(options.readySelector).first().waitFor({ state: 'visible', timeout: remaining() });
            }
            if (options.waitForReady) await Promise.race([options.waitForReady(page, url), cancellation]);
            if (waitMs > 0) await page.waitForTimeout(waitMs);
            await ensureBrowserEvalShim(page);
            if (options.waitForFonts) {
              await page.evaluate(async ({ ms }) => {
                let timer: number | undefined;
                try {
                  await Promise.race([document.fonts.ready, new Promise<never>((_, reject) => {
                    timer = window.setTimeout(() => reject(new Error('Timed out waiting for fonts')), ms);
                  })]);
                } finally {
                  window.clearTimeout(timer);
                }
              }, { ms: Math.min(1500, remaining()) });
            }
            await page.evaluate(waitAnimationFramesInBrowser, { frames: 2 });
          });
          verifyDocument();
        };
        await loadBaselinePage();
        phase = 'extraction';
        const baseLayer: LayerMeta | undefined = multiLayerEnabled
          ? {
              id: 'layer-0',
              kind: 'base',
              label: pickLang(resolvedLang, '主页面', 'Base Page'),
              index: 0,
            }
          : undefined;

        // Discover any initially visible overlays before base optical analysis so a modal backdrop
        // scrim covering the viewport doesn't contaminate base-layer pixel contrast/surface readings.
        let initialOverlays: DiscoveredInitialOverlay[] = multiLayerEnabled
          ? await evalLayerProbe<DiscoveredInitialOverlay[]>(page, {
              op: 'discover-initial-overlays',
              maxOverlays: maxLayersPerPage,
            })
          : [];
        const knownLayerSurfaceSelectors = new Set<string>(
          multiLayerEnabled
            ? [
                '[data-lrp-overlay-shell]',
                ...initialOverlays.map((overlay) => overlay.selector),
              ]
            : [],
        );

        // In multi-layer mode, strictly exclude initially visible overlays from the base layer
        // so underlying main page elements are preserved and overlays are analyzed in isolated layers.
        const baseExtractOptions: DomExtractOptions = {
          ...options.extractOptions,
          excludeOverlays: multiLayerEnabled
            ? true
            : options.extractOptions?.excludeOverlays,
        };
        const extractBase = () => timed(timings, 'extractionMs', () => {
          verifyDocument();
          return extractView(page, baseExtractOptions, options.analyzerOptions?.guidelines);
        });
        let extracted = await extractBase();

        // SPA cold-start hydration guard: when the initial pass yields 0 atoms on a scripted
        // page (e.g. CSR Vue/React app still mounting after networkidle), retry with bounded
        // stepped backoff (<= ~2.2s total) so an unhydrated shell isn't falsely scored 100/100.
        if (extracted.atoms.length === 0) {
          const hasScripts = await page
            .evaluate('document.scripts.length > 0')
            .catch(() => false);
          if (hasScripts) {
            for (const delayMs of [400, 700, 1100]) {
              await timed(timings, 'waitMs', () => page.waitForTimeout(delayMs));
              await ensureBrowserEvalShim(page);
              await page.evaluate(waitAnimationFramesInBrowser, { frames: 1 });
              extracted = await extractBase();
              if (extracted.atoms.length > 0) {
                if (multiLayerEnabled && initialOverlays.length === 0) {
                  initialOverlays = await evalLayerProbe<DiscoveredInitialOverlay[]>(page, {
                    op: 'discover-initial-overlays',
                    maxOverlays: maxLayersPerPage,
                  });
                  for (const overlay of initialOverlays) {
                    knownLayerSurfaceSelectors.add(overlay.selector);
                  }
                }
                break;
              }
            }
          }
        }

        verifyDocument();
        phase = 'analysis';
        const filePrefix = `${sanitizeArtifactSlug(vp.id)}_${ordinal}_${sanitizeArtifactSlug(url)}_${scanId}`;
        const viewOptions = (prefix: string): OpenPageOptions => ({
          ...options,
          screenshotPath: shotsDir && captureMode !== 'never' ? resolve(shotsDir, `${prefix}.png`) : undefined,
          cropsDir: captureCropsEnabled ? cropsDir : undefined,
          cropFilePrefix: prefix,
        });
        const base = await measureView(page, vp, extracted, viewOptions(filePrefix), timings, 2, baseLayer,
          multiLayerEnabled ? { knownSurfaceSelectors: Array.from(knownLayerSurfaceSelectors) } : undefined, budget);
        if (!expired && !page.isClosed()) verifyDocument();
        const authRedirect = detectAuthRedirect(url, main.url, resolvedLang);
        results.push({ ...base, url: main.url, httpStatus: main.httpStatus, ...authRedirect });
        if (expired) return results;
        phase = 'layers';

        // Multi-layer exploration: initial visible overlays + declarative interactions + recursive safe discovery
        if (multiLayerEnabled) {
          const MAX_NESTING_DEPTH = 3;
          let layerIndex = 1;
          let exploredLayers = 0;
          let triggerBatchSeq = 0;
          const visitedTriggerKeys = new Set<string>();
          // A reload loses all probe attributes. Verify page state using the site's own
          // controls and surfaces, then rebuild the initial layer markers before resuming.
          const explicit = layerInteractions.flatMap(step => step.surfaceSelector ? [step.surfaceSelector] : []);
          const readState = (
            probe?: JSHandle<TabProbe>,
            tabTrigger?: string,
          ): Promise<LayerStateSnapshot> =>
            evalLayerProbe<LayerStateSnapshot>(page, {
              op: 'read-state',
              explicit,
              probe,
              tabTrigger,
            });
          type LayerState = LayerStateSnapshot;
          const mismatch = (a: LayerState, b: LayerState) => {
            if (a.url !== b.url) return 'page URL changed';
            if (a.selection !== b.selection) return 'selected tabs changed';
            if (a.controls !== b.controls) return 'controls or expanded state changed';
            if (a.surfaces !== b.surfaces) return 'visible surfaces changed';
          };
          const baseline = await readState();
          let baselineVerified = true;
          const reloadAndVerify = async () => {
            remaining();
            timings.reloadCount++;
            await loadBaselinePage();
            phase = 'layers';
            const restored = await readState();
            const reason = mismatch(restored, baseline);
            if (reason) throw new Error(reason + ' after reload');
            if (baseline.ambiguous || restored.ambiguous) throw new Error('Ambiguous tab identity after reload');
            await evalLayerProbe<DiscoveredInitialOverlay[]>(page, {
              op: 'discover-initial-overlays',
              maxOverlays: maxLayersPerPage,
            });
          };

          const analyzeAndRecordLayer = async (
            surfaceSelector: string,
            layerMeta: LayerMeta,
          ): Promise<void> => {
            const start = performance.now();
            const layerTimings = newTimings();
            const layerExtract = await timed(layerTimings, 'extractionMs', () => extractView(page, {
              ...options.extractOptions,
              rootSelector: surfaceSelector,
              excludeOverlays: true,
              includeOverlayOptions: layerMeta.kind !== 'tab-panel',
            }, options.analyzerOptions?.guidelines));
            const view = await measureView(page, vp, layerExtract, viewOptions(`${filePrefix}_${layerMeta.id}`),
              layerTimings, 2, layerMeta, {
                knownSurfaceSelectors: Array.from(knownLayerSurfaceSelectors),
                currentSurfaceSelector: surfaceSelector,
              }, budget);
            layerTimings.totalMs = performance.now() - start;
            results.push({ ...view, url: base.url, title: base.title, httpStatus: main.httpStatus });
          };

          type ResolvedLayerTask = {
            readonly attempt?: { error?: string };
            readonly label: string;
            readonly clickSelector: string;
            readonly displaySelector: string;
            readonly visitKey?: string;
            readonly explicitSurfaceSelector?: string;
            readonly expectedKind: LayerKind;
            readonly closeKey?: string;
            readonly initialTriggerRect?: BoxRect;
          };

          const restoreLayerAndVerify = async (
            task: ResolvedLayerTask,
            surfaceSelector: string | undefined,
            depth: number,
            before: LayerState,
            probe: JSHandle<TabProbe>,
          ): Promise<boolean> => {
            // A failed restore must escape every enclosing layer's catch/finally.
            baselineVerified = false;
            try {
              // Navigation invalidates the handle, even for a same-URL replacement.
              const currentState = () => readState(probe).catch(() => undefined);
              const current = await currentState();
              if (task.expectedKind === 'tab-panel') {
                const canRestore = current?.url === before.url && current.canRestore;
                if (canRestore && task.visitKey) {
                  const target = await probe.getProperty('restoreTarget');
                  try {
                    await target.asElement()?.click({ timeout: Math.min(1500, remaining()) }).catch(() => {});
                  } finally {
                    await target.dispose();
                  }
                  await page.evaluate(waitAnimationFramesInBrowser, { frames: 1 });
                } else if (canRestore && task.closeKey && current.triggerFocused) {
                  // Only an explicit key may act on the still-focused original trigger.
                  await page.keyboard.press(task.closeKey).catch(() => {});
                  await page.evaluate(waitAnimationFramesInBrowser, { frames: 1 });
                }
              } else if (current?.url === before.url) {
                await page.keyboard.press(task.closeKey ?? 'Escape').catch(() => {});
                await page.evaluate(waitAnimationFramesInBrowser, { frames: 1 });
                if (
                  surfaceSelector &&
                  (await evalLayerProbe<boolean>(page, {
                    op: 'is-surface-visible',
                    surfaceSelector,
                  }))
                ) {
                  const afterKey = await currentState();
                  if (afterKey?.url === before.url && afterKey.selection === before.selection) {
                    await page.locator(task.clickSelector).first().click({ timeout: Math.min(1500, remaining()) }).catch(() => {});
                    await page.evaluate(waitAnimationFramesInBrowser, { frames: 1 });
                  }
                }
              }

              // Never dismiss by coordinates. A vanished surface alone does not
              // prove the original tab and expanded controls were restored.
              const stillOpen =
                surfaceSelector &&
                (await evalLayerProbe<boolean>(page, {
                  op: 'is-surface-visible',
                  surfaceSelector,
                }));
              const restored = await currentState();
              const reload = Boolean(stillOpen || !restored || mismatch(restored, before));
              if (reload) await reloadAndVerify();
              else await evalLayerProbe<void>(page, { op: 'cleanup', depth });
              baselineVerified = true;
              return reload;
            } catch (err) {
              throw new Error(`Layer recovery failed: ${err instanceof Error ? err.message : String(err)}`);
            }
          };

          const executeLayerTask = async (
            task: ResolvedLayerTask,
            depth: number,
          ): Promise<boolean> => {
            if (exploredLayers >= maxLayersPerPage) return false;
            if (task.visitKey) visitedTriggerKeys.add(task.visitKey);

            baselineVerified = false;
            const probe = await page.evaluateHandle((): TabProbe => ({}));
            try {
              return await runWithProbe(task, depth, probe);
            } finally {
              await probe.dispose();
            }
          };

          const runWithProbe = async (
            task: ResolvedLayerTask,
            depth: number,
            probe: JSHandle<TabProbe>,
          ): Promise<boolean> => {
            const trackTab = task.expectedKind === 'tab-panel' && (task.visitKey || task.closeKey);
            const before = await readState(probe, trackTab ? task.clickSelector : undefined);
            baselineVerified = true;
            let openedSurfaceSelector: string | undefined;
            let recoveredBaseline = false;

            try {
              const pre = await evalLayerProbe<{ triggerRect?: BoxRect }>(page, {
                op: 'mark-preexisting',
                triggerSelector: task.clickSelector,
                depth,
              });
              await page.locator(task.clickSelector).first().click({ timeout: Math.min(3000, remaining()) });
              await page.waitForTimeout(100);
              await page.evaluate(waitAnimationFramesInBrowser, { frames: 2 });

              const located = await evalLayerProbe<LocatedLayerSurface>(page, {
                op: 'locate-surface',
                triggerSelector: task.clickSelector,
                explicitSurfaceSelector: task.explicitSurfaceSelector,
                expectedKind: task.expectedKind,
                depth,
              });

              if (located.found && located.surfaceSelector && located.surfaceRect) {
                openedSurfaceSelector = located.surfaceSelector;
                const resolvedKind = located.detectedKind ?? task.expectedKind;
                const layerId = `layer-${layerIndex}`;
                const layerMeta: LayerMeta = {
                  id: layerId,
                  kind: resolvedKind,
                  label: task.label,
                  index: layerIndex,
                  anchor: {
                    surfaceRect: located.surfaceRect,
                    triggerRect:
                      located.triggerRect ?? pre.triggerRect ?? task.initialTriggerRect,
                    triggerLabel: task.label,
                    triggerSelector: task.displaySelector,
                    zIndex: located.zIndex,
                    alignedWithTriggerItem: located.alignedWithTriggerItem,
                  },
                };
                layerIndex++;
                exploredLayers++;
                knownLayerSurfaceSelectors.add(located.surfaceSelector);

                await analyzeAndRecordLayer(located.surfaceSelector, layerMeta);

                // Nested overlay exploration while the current surface stays open (LIFO close on unwind)
                if (
                  exploreLayers &&
                  depth + 1 < MAX_NESTING_DEPTH &&
                  exploredLayers < maxLayersPerPage
                ) {
                  const nestedRecovered = await discoverAndExploreInScope(
                    located.surfaceSelector,
                    depth + 1,
                  );
                  if (nestedRecovered) {
                    recoveredBaseline = true;
                    openedSurfaceSelector = undefined;
                  }
                }
              } else if (task.attempt) {
                task.attempt.error = task.explicitSurfaceSelector
                  ? `No visible layer matched ${task.explicitSurfaceSelector}`
                  : 'No matching layer surface appeared';
              }
            } catch (err) {
              if (expired || !baselineVerified) throw err;
              if (task.attempt) task.attempt.error = errorText(err);
              // Single layer failure must not block remaining layers
            } finally {
              if (!expired && baselineVerified && !recoveredBaseline) {
                recoveredBaseline = await restoreLayerAndVerify(
                  task,
                  openedSurfaceSelector,
                  depth,
                  before,
                  probe,
                );
              }
            }

            return recoveredBaseline;
          };

          const discoverAndExploreInScope = async (
            scopeSelector: string | null,
            depth: number,
            excludeSelectors: readonly string[] = [],
          ): Promise<boolean> => {
            let anyRecovered = false;
            while (exploredLayers < maxLayersPerPage && depth < MAX_NESTING_DEPTH) {
              const remaining = maxLayersPerPage - exploredLayers;
              const uidPrefix = `d${depth}b${triggerBatchSeq++}`;
              const discovered = await evalLayerProbe<DiscoveredLayerTrigger[]>(page, {
                op: 'discover-safe-triggers',
                maxTriggers: remaining,
                scopeSelector,
                excludeSelectors,
                alreadyVisitedKeys: Array.from(visitedTriggerKeys),
                uidPrefix,
              });
              if (discovered.length === 0) break;

              let reloadedMidLoop = false;
              for (const trig of discovered) {
                if (exploredLayers >= maxLayersPerPage) break;
                const recovered = await executeLayerTask(
                  {
                    label: trig.label,
                    clickSelector: trig.clickSelector,
                    displaySelector: trig.displaySelector,
                    visitKey: trig.visitKey,
                    expectedKind: trig.kind,
                    initialTriggerRect: trig.triggerRect,
                  },
                  depth,
                );
                if (recovered) {
                  anyRecovered = true;
                  reloadedMidLoop = true;
                  // Baseline page reloaded: re-discover fresh DOM handles at depth 0 (or unwind nested scope)
                  break;
                }
              }

              if (!reloadedMidLoop || scopeSelector !== null) {
                break;
              }
            }
            return anyRecovered;
          };

          try {
            // 1. Scan any overlays that were ALREADY visible on initial page load as isolated layers
            for (const initial of initialOverlays) {
              if (exploredLayers >= maxLayersPerPage) break;
              try {
                // Earlier exploration may have scrolled, dismissed or moved this shell.
                const [ov] = await evalLayerProbe<DiscoveredInitialOverlay[]>(page, {
                  op: 'discover-initial-overlays',
                  maxOverlays: maxLayersPerPage,
                  recheck: initial,
                });
                if (!ov) continue;
                const layerId = `layer-${layerIndex}`;
                const layerMeta: LayerMeta = {
                  id: layerId,
                  kind: ov.kind,
                  label: ov.label,
                  index: layerIndex,
                  anchor: {
                    surfaceRect: ov.surfaceRect,
                    zIndex: ov.zIndex,
                  },
                };
                layerIndex++;
                exploredLayers++;
                await analyzeAndRecordLayer(ov.selector, layerMeta);

                if (exploreLayers && exploredLayers < maxLayersPerPage) {
                  await discoverAndExploreInScope(ov.selector, 1);
                }
              } catch (err) {
                if (expired || !baselineVerified) throw err;
                initialFailures.push({
                  label: initial.label, triggerSelector: initial.selector, status: 'failed',
                  error: `Initial ${initial.kind} layer failed: ${errorText(err)}`,
                });
              }
            }

            // 2. Run explicit declarative `layerInteractions`
            for (const step of layerInteractions) {
              const { label, triggerSelector } = step;
              if (exploredLayers >= maxLayersPerPage) {
                attempts.push({ label, triggerSelector, status: 'skipped', error: 'Layer limit reached' });
                continue;
              }
              const attempt: { error?: string } = {};
              try {
                const reloaded = await executeLayerTask({
                  attempt, label: label.trim(), clickSelector: triggerSelector, displaySelector: triggerSelector,
                  explicitSurfaceSelector: step.surfaceSelector, expectedKind: step.kind ?? 'popover',
                  closeKey: step.closeKey,
                }, 0);
                remaining();
                attempts.push({ label, triggerSelector, error: attempt.error,
                  status: attempt.error ? 'failed' : 'succeeded', recovery: reloaded ? 'reloaded' : 'restored' });
              } catch (err) {
                attempts.push({ label, triggerSelector, status: 'failed', recovery: 'failed',
                  error: attempt.error ?? errorText(err) });
                throw err;
              }
            }

            // 3. Auto-discover remaining safe top-level triggers (and nested overlays inside them)
            if (exploreLayers && exploredLayers < maxLayersPerPage) {
              await discoverAndExploreInScope(
                null,
                0,
                layerInteractions.map((s) => s.triggerSelector),
              );
            }
          } finally {
            await evalLayerProbe<void>(page, { op: 'cleanup', clearAll: true }).catch(() => {});
          }
        }
      } catch (err) {
        if (shared) sessions.delete(mobile);
        const message = errorText(expired ? controller.signal.reason : err);
        const failure = current && documentFailure(current, options.allowHttpErrorStatus);
        results.push({
          url: current?.url ?? url, title: '', platform: 'web', unit: 'px', viewport: vp,
          phase, httpStatus: current?.httpStatus, timings,
          analysis: createEmptyAnalysis(vp),
          error: failure && !message.includes(failure) ? `${failure}. ${message}` : message,
          scannedAt: new Date().toISOString(),
        });
      } finally {
        clearTimeout(deadline);
        for (const { label, triggerSelector } of layerInteractions.slice(attempts.length)) {
          attempts.push({ label, triggerSelector, status: 'skipped', error: 'Scan stopped before interaction' });
        }
        // Initial surfaces do not consume explicit interaction slots.
        if (initialFailures.length || attempts.length) {
          results[0] = { ...results[0], layerAttempts: [...initialFailures, ...attempts] };
        }
        if (expired) sessions.delete(mobile);
        if (!shared || !sessions.has(mobile)) await context?.close().catch(() => {});
        timings.totalMs = performance.now() - started;
      }
      return results;
    };

    // Bound simultaneous DPR=2 frame area as well as page count. Oversized views run alone.
    let batch: Promise<ScanView[]>[] = [];
    let pixels = 0;
    let ordinal = 0;
    const flush = async () => {
      for (const views of await Promise.all(batch)) results.push(...views);
      batch = [];
      pixels = 0;
    };
    for (const vp of viewports) {
      const cost = vp.width * vp.height * 4;
      for (const url of options.urls) {
        if (batch.length && (shared || batch.length >= concurrency || pixels + cost > MAX_PNG_PIXELS)) {
          await flush();
        }
        batch.push(scanTarget(vp, url, ++ordinal));
        pixels += cost;
      }
    }
    await flush();
  } finally {
    // Nested cleanup: browser.close() errors MUST NEVER prevent report persistence
    try {
      await browser?.close();
    } catch {
      // Ignore close error so report persistence still executes
    } finally {
      if (outDir && results.length > 0) {
        const lang = options.lang ?? options.analyzerOptions?.lang;
        if (protect) {
          // Pin the destination descriptor before testing identity and truncating.
          ({ reportJsonPath, reportHtmlPath, reportWriteErrors } =
            await writeNativeReports(results, outDir, lang, protect, protectedErrors));
        } else {
          const written = await writeScanReportFiles(results, outDir, { lang });
          reportJsonPath = written.reportJsonPath;
          reportHtmlPath = written.reportHtmlPath;
          if (written.errors.length > 0) reportWriteErrors = written.errors;
        }
      }
    }
  }

  return {
    results,
    reportJsonPath,
    reportHtmlPath,
    reportWriteErrors,
  };
}
