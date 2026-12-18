import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium, type Browser, type JSHandle, type Page } from 'playwright';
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
import { extractVisualAtomsInBrowser, type DomExtractOptions } from './dom-extractor.js';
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
import { writeScanReportFiles } from '../../report/html-report.js';
import { decodePng, type PixelImage } from '../../core/png-codec.js';
import { buildOverlayDto } from '../../core/rails.js';
import {
  attachCropPathsToAnalysis,
  buildCropArtifact,
  sanitizeArtifactSlug,
} from '../../runtime/node-pipeline.js';
import {
  clearRailCanvasOverlayInBrowser,
  renderRailCanvasOverlayInBrowser,
} from './redline-overlay.js';
import {
  VALID_LAYER_KINDS,
  type AnalyzerOptions,
  type BoxRect,
  type FindingCropArtifact,
  type LayerKind,
  type LayerMeta,
  type PageScanResult,
  type RailGridAnalysis,
  type ReportLang,
  type ViewportPreset,
  type VisualAtom,
} from '../../core/types.js';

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
  readonly captureScreenshots?: 'always' | 'on-finding' | 'never';
  /** Capture zoomed local redline crops around each finding. Default: true (when captureScreenshots !== 'never') */
  readonly captureCrops?: boolean;
  readonly cropOptions?: CropPlanOptions;
  readonly showGlobalRails?: boolean;
  readonly waitAfterLoadMs?: number;
  /** Navigation timeout in ms (1000..120000). Default: 25000 */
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

async function captureOverlayScreenshot(
  page: Page,
  analysis: RailGridAnalysis,
  screenshotPath: string,
  showGlobalRails: boolean,
  layer?: LayerMeta,
): Promise<void> {
  await ensureBrowserEvalShim(page);
  const dto = buildOverlayDto(analysis, undefined, 'px', layer);
  try {
    await page.evaluate(renderRailCanvasOverlayInBrowser, {
      dto,
      options: { showGlobalRails, showHud: true },
    });
    await page.evaluate(waitAnimationFramesInBrowser, { frames: 1 });
    await page.screenshot({ path: screenshotPath });
  } finally {
    await page.evaluate(clearRailCanvasOverlayInBrowser, {}).catch(() => {});
  }
}

async function captureFindingCrops(
  page: Page,
  analysis: RailGridAnalysis,
  cropsDir: string,
  filePrefix: string,
  cropOptions?: CropPlanOptions,
  layer?: LayerMeta,
  lang: ReportLang = 'zh',
): Promise<{ crops: FindingCropArtifact[]; findingToCropPath: Map<string, string> }> {
  const planned = planFindingCrops(analysis.findings, analysis.viewport, cropOptions);
  if (planned.length === 0) {
    return { crops: [], findingToCropPath: new Map() };
  }

  await mkdir(cropsDir, { recursive: true });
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
      await page.screenshot({
        path: shotPath,
        clip: item.clip,
      });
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

function buildWebPageScanResult(params: {
  readonly url: string;
  readonly title: string;
  readonly scaleFactor: number;
  readonly viewport: ViewportPreset;
  readonly analysis: RailGridAnalysis;
  readonly layer?: LayerMeta;
  readonly opticalSkipReason?: PageScanResult['opticalSkipReason'];
  readonly screenshotPath?: string;
  readonly crops?: readonly FindingCropArtifact[];
}): PageScanResult {
  return {
    url: params.url,
    title: params.title,
    platform: 'web',
    unit: 'px',
    scaleFactor: params.scaleFactor,
    ...(params.layer ? { layer: params.layer } : {}),
    viewport: params.viewport,
    analysis: params.analysis,
    ...(params.opticalSkipReason ? { opticalSkipReason: params.opticalSkipReason } : {}),
    screenshotPath: params.screenshotPath,
    crops: params.crops,
    scannedAt: new Date().toISOString(),
  };
}

async function captureDecodedForOpticalIfNeeded(
  page: Page,
  atoms: readonly VisualAtom[],
  viewportWidth: number,
  checkPillOptical: boolean,
  isolateWatermarks = true,
  layerPixelIsolation?: LayerPixelIsolationPlan,
  fallbackScaleFactor = 1,
): Promise<{
  decodedScreenshot?: PixelImage;
  scaleFactor: number;
  watermarksIsolated: number;
  opticalSkipReason?: PageScanResult['opticalSkipReason'];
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
    const rawPng = await page.screenshot({ type: 'png' });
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

export async function analyzeOpenPage(
  page: Page,
  viewport: ViewportPreset,
  options: {
    extractOptions?: DomExtractOptions;
    analyzerOptions?: AnalyzerOptions;
    checkPillOptical?: boolean;
    pillOpticalOptions?: PillOpticalOptions;
    isolateWatermarks?: boolean;
    screenshotPath?: string;
    cropsDir?: string;
    cropFilePrefix?: string;
    cropOptions?: CropPlanOptions;
    showGlobalRails?: boolean;
  } = {},
): Promise<PageScanResult> {
  validateViewport(viewport);
  if (options.isolateWatermarks !== undefined && typeof options.isolateWatermarks !== 'boolean') {
    throw new TypeError(
      `isolateWatermarks must be a boolean, got ${typeof options.isolateWatermarks}`,
    );
  }

  await ensureBrowserEvalShim(page);
  const extracted = await page.evaluate(extractVisualAtomsInBrowser, options.extractOptions ?? {});
  const checkPillOptical = options.checkPillOptical ?? true;
  const isolateWatermarks = options.isolateWatermarks ?? true;
  const fallbackScale = await page
    .evaluate(() => window.devicePixelRatio || 1)
    .catch(() => 1);
  const { decodedScreenshot, scaleFactor, watermarksIsolated } =
    await captureDecodedForOpticalIfNeeded(
      page,
      extracted.atoms,
      extracted.viewport.width,
      checkPillOptical,
      isolateWatermarks,
      undefined,
      fallbackScale,
    );
  const pageMeta =
    watermarksIsolated > 0
      ? { ...extracted.pageMeta, watermarksIsolated }
      : extracted.pageMeta;
  let analysis = analyzeAtomsAndOptical({
    atoms: extracted.atoms,
    viewport: extracted.viewport,
    platform: 'web',
    unit: 'px',
    scaleFactor,
    pageMeta,
    opticalOcclusions: extracted.opticalOcclusions,
    lang: options.analyzerOptions?.lang,
    stats: { ...extracted.stats, watermarksIsolated },
    decodedScreenshot,
    analyzerOptions: options.analyzerOptions,
    checkPillOptical,
    pillOpticalOptions: options.pillOpticalOptions,
  });

  let savedShot: string | undefined;
  if (options.screenshotPath) {
    await captureOverlayScreenshot(
      page,
      analysis,
      options.screenshotPath,
      options.showGlobalRails ?? true,
    );
    savedShot = options.screenshotPath;
  }

  let crops: FindingCropArtifact[] | undefined;
  if (options.cropsDir && analysis.findings.length > 0) {
    const captured = await captureFindingCrops(
      page,
      analysis,
      options.cropsDir,
      options.cropFilePrefix ?? viewport.id,
      options.cropOptions,
      undefined,
      normalizeReportLang(options.analyzerOptions?.lang),
    );
    crops = captured.crops;
    analysis = attachCropPathsToAnalysis(analysis, captured.findingToCropPath);
  }

  return buildWebPageScanResult({
    url: page.url(),
    title: await page.title(),
    scaleFactor,
    viewport,
    analysis,
    screenshotPath: savedShot,
    crops,
  });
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

export async function scanUrls(options: ScanTargetOptions): Promise<{
  results: PageScanResult[];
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
  const isolateWatermarks = options.isolateWatermarks ?? true;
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
  const shotsDir = outDir ? resolve(outDir, 'screenshots') : undefined;
  const cropsDir = shotsDir ? resolve(shotsDir, 'crops') : undefined;
  if (outDir) {
    await mkdir(outDir, { recursive: true });
    if (captureMode !== 'never' && shotsDir) {
      await mkdir(shotsDir, { recursive: true });
    }
  }

  let browser: Browser | undefined;
  const results: PageScanResult[] = [];
  let reportJsonPath: string | undefined;
  let reportHtmlPath: string | undefined;
  let reportWriteErrors: readonly string[] | undefined;

  try {
    browser = await launchScanBrowser(options.checkPillOptical);
    const context = await browser.newContext({
      viewport: { width: viewports[0].width, height: viewports[0].height },
      deviceScaleFactor: 2,
      serviceWorkers: 'block',
    });

    await context.addInitScript(BROWSER_EVAL_SHIM);

    if (options.localStorageInit && Object.keys(options.localStorageInit).length > 0) {
      await context.addInitScript((entries: Record<string, string>) => {
        for (const [k, v] of Object.entries(entries)) {
          window.localStorage.setItem(k, v);
        }
      }, options.localStorageInit);
    }

    const page = await context.newPage();

    for (const vp of viewports) {
      await page.setViewportSize({ width: vp.width, height: vp.height });

      for (let idx = 0; idx < options.urls.length; idx++) {
        const url = options.urls[idx];
        const loadBaselinePage = async () => {
          const response = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: navTimeoutMs });
          if (multiLayerEnabled && /^https?:/i.test(url.trim()) && !response?.ok()) {
            throw new Error(response ? `HTTP ${response.status()} loading page` : 'Missing HTTP response');
          }
          await page.waitForLoadState('networkidle', { timeout: 5_000 }).catch(() => {});
          if (options.beforeScan) {
            await options.beforeScan(page, url);
          }
          if (waitMs > 0) {
            await page.waitForTimeout(waitMs);
          }
          await ensureBrowserEvalShim(page);
          await page.evaluate(waitAnimationFramesInBrowser, { frames: 2 });
        };

        try {
          await loadBaselinePage();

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
          let extracted = await page.evaluate(extractVisualAtomsInBrowser, baseExtractOptions);

          // SPA cold-start hydration guard: when the initial pass yields 0 atoms on a scripted
          // page (e.g. CSR Vue/React app still mounting after networkidle), retry with bounded
          // stepped backoff (<= ~2.2s total) so an unhydrated shell isn't falsely scored 100/100.
          if (extracted.atoms.length === 0) {
            const hasScripts = await page
              .evaluate('document.scripts.length > 0')
              .catch(() => false);
            if (hasScripts) {
              for (const delayMs of [400, 700, 1100]) {
                await page.waitForTimeout(delayMs);
                await ensureBrowserEvalShim(page);
                await page.evaluate(waitAnimationFramesInBrowser, { frames: 1 });
                extracted = await page.evaluate(extractVisualAtomsInBrowser, baseExtractOptions);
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
          const checkPillOptical = options.checkPillOptical ?? true;
          const { decodedScreenshot, scaleFactor, watermarksIsolated, opticalSkipReason } =
            await captureDecodedForOpticalIfNeeded(
              page,
              extracted.atoms,
              extracted.viewport.width,
              checkPillOptical,
              isolateWatermarks,
              multiLayerEnabled
                ? { knownSurfaceSelectors: Array.from(knownLayerSurfaceSelectors) }
                : undefined,
              2,
            );
          const basePageMeta =
            watermarksIsolated > 0
              ? { ...extracted.pageMeta, watermarksIsolated }
              : extracted.pageMeta;
          let analysis = analyzeAtomsAndOptical({
            atoms: extracted.atoms,
            viewport: extracted.viewport,
            platform: 'web',
            unit: 'px',
            scaleFactor,
            layer: baseLayer,
            pageMeta: basePageMeta,
            opticalOcclusions: extracted.opticalOcclusions,
            lang: options.lang ?? options.analyzerOptions?.lang,
            stats: { ...extracted.stats, watermarksIsolated },
            decodedScreenshot,
            analyzerOptions: options.analyzerOptions,
            checkPillOptical,
            pillOpticalOptions: options.pillOpticalOptions,
          });

          const slug = sanitizeArtifactSlug(url);
          const filePrefix = `${vp.id}_${idx + 1}_${slug}`;
          const pageTitle = await page.title();
          const finalUrl = page.url();

          let screenshotPath: string | undefined;
          const shouldShoot =
            Boolean(shotsDir) &&
            (captureMode === 'always' ||
              (captureMode === 'on-finding' && analysis.findings.length > 0));

          if (shouldShoot && shotsDir) {
            screenshotPath = resolve(shotsDir, `${filePrefix}.png`);
            await captureOverlayScreenshot(
              page,
              analysis,
              screenshotPath,
              options.showGlobalRails ?? true,
              baseLayer,
            );
          }

          let crops: FindingCropArtifact[] | undefined;
          if (captureCropsEnabled && cropsDir && analysis.findings.length > 0) {
            const captured = await captureFindingCrops(
              page,
              analysis,
              cropsDir,
              filePrefix,
              options.cropOptions,
              baseLayer,
              resolvedLang,
            );
            crops = captured.crops;
            analysis = attachCropPathsToAnalysis(analysis, captured.findingToCropPath);
          }

          results.push(
            buildWebPageScanResult({
              url: finalUrl,
              title: pageTitle,
              scaleFactor,
              layer: baseLayer,
              viewport: vp,
              analysis,
              opticalSkipReason,
              screenshotPath,
              crops,
            }),
          );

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
              await loadBaselinePage();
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
              const layerExtract = await page.evaluate(extractVisualAtomsInBrowser, {
                ...options.extractOptions,
                rootSelector: surfaceSelector,
                excludeOverlays: true,
                includeOverlayOptions: layerMeta.kind !== 'tab-panel',
              });

              const {
                decodedScreenshot: layerDecoded,
                scaleFactor: layerScale,
                watermarksIsolated: layerWmIsolated,
                opticalSkipReason: layerSkipReason,
              } = await captureDecodedForOpticalIfNeeded(
                page,
                layerExtract.atoms,
                layerExtract.viewport.width,
                checkPillOptical,
                isolateWatermarks,
                {
                  knownSurfaceSelectors: Array.from(knownLayerSurfaceSelectors),
                  currentSurfaceSelector: surfaceSelector,
                },
                2,
              );
              const layerPageMeta =
                layerWmIsolated > 0
                  ? { ...layerExtract.pageMeta, watermarksIsolated: layerWmIsolated }
                  : layerExtract.pageMeta;

              let layerAnalysis = analyzeAtomsAndOptical({
                atoms: layerExtract.atoms,
                viewport: layerExtract.viewport,
                platform: 'web',
                unit: 'px',
                scaleFactor: layerScale,
                layer: layerMeta,
                pageMeta: layerPageMeta,
                opticalOcclusions: layerExtract.opticalOcclusions,
                lang: options.lang ?? options.analyzerOptions?.lang,
                stats: { ...layerExtract.stats, watermarksIsolated: layerWmIsolated },
                decodedScreenshot: layerDecoded,
                analyzerOptions: options.analyzerOptions,
                checkPillOptical,
                pillOpticalOptions: options.pillOpticalOptions,
              });

              const layerPrefix = `${filePrefix}_${layerMeta.id}`;
              let layerShotPath: string | undefined;
              const shouldShootLayer =
                Boolean(shotsDir) &&
                (captureMode === 'always' ||
                  (captureMode === 'on-finding' && layerAnalysis.findings.length > 0));
              if (shouldShootLayer && shotsDir) {
                layerShotPath = resolve(shotsDir, `${layerPrefix}.png`);
                await captureOverlayScreenshot(
                  page,
                  layerAnalysis,
                  layerShotPath,
                  options.showGlobalRails ?? true,
                  layerMeta,
                );
              }

              let layerCrops: FindingCropArtifact[] | undefined;
              if (captureCropsEnabled && cropsDir && layerAnalysis.findings.length > 0) {
                const captured = await captureFindingCrops(
                  page,
                  layerAnalysis,
                  cropsDir,
                  layerPrefix,
                  options.cropOptions,
                  layerMeta,
                  resolvedLang,
                );
                layerCrops = captured.crops;
                layerAnalysis = attachCropPathsToAnalysis(
                  layerAnalysis,
                  captured.findingToCropPath,
                );
              }

              results.push(
                buildWebPageScanResult({
                  url: finalUrl,
                  title: pageTitle,
                  scaleFactor: layerScale,
                  layer: layerMeta,
                  viewport: vp,
                  analysis: layerAnalysis,
                  opticalSkipReason: layerSkipReason,
                  screenshotPath: layerShotPath,
                  crops: layerCrops,
                }),
              );
            };

            type ResolvedLayerTask = {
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
                      await target.asElement()?.click({ timeout: 1500 }).catch(() => {});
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
                      await page.locator(task.clickSelector).first().click({ timeout: 1500 }).catch(() => {});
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
                await page.locator(task.clickSelector).first().click({ timeout: 3000 });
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
                }
              } catch (err) {
                if (!baselineVerified) throw err;
                // Single layer failure must not block remaining layers
              } finally {
                if (baselineVerified && !recoveredBaseline) {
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
                  if (!baselineVerified) throw err;
                  // Continue scanning remaining initial overlays / triggers
                }
              }

              // 2. Run explicit declarative `layerInteractions`
              for (const step of layerInteractions) {
                if (exploredLayers >= maxLayersPerPage) break;
                await executeLayerTask(
                  {
                    label: step.label.trim(),
                    clickSelector: step.triggerSelector,
                    displaySelector: step.triggerSelector,
                    explicitSurfaceSelector: step.surfaceSelector,
                    expectedKind: step.kind ?? 'popover',
                    closeKey: step.closeKey,
                  },
                  0,
                );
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
          results.push({
            url,
            title: '',
            platform: 'web',
            unit: 'px',
            viewport: vp,
            analysis: createEmptyAnalysis(vp),
            error: err instanceof Error ? err.message : String(err),
            scannedAt: new Date().toISOString(),
          });
        }
      }
    }
  } finally {
    // Nested cleanup: browser.close() errors MUST NEVER prevent report persistence
    try {
      await browser?.close();
    } catch {
      // Ignore close error so report persistence still executes
    } finally {
      if (outDir && results.length > 0) {
        const written = await writeScanReportFiles(results, outDir, {
          lang: options.lang ?? options.analyzerOptions?.lang,
        });
        reportJsonPath = written.reportJsonPath;
        reportHtmlPath = written.reportHtmlPath;
        if (written.errors.length > 0) {
          reportWriteErrors = written.errors;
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
