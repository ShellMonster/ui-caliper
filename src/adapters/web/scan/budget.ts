import type { Page } from 'playwright';
import type { CropPlanOptions } from '../../../core/crops.js';
import {
  MAX_VIEWPORT_HEIGHT,
  MAX_VIEWPORT_WIDTH,
  MIN_VIEWPORT_HEIGHT,
  MIN_VIEWPORT_WIDTH,
  validateViewportDimensions,
} from '../../../core/geometry.js';
import { validatePopoverLayerRuleOptions } from '../../../core/layer-rules.js';
import {
  normalizePillOpticalOptions,
  type PillOpticalOptions,
} from '../../../core/optical/primitives.js';
import { normalizeRailOptions } from '../../../core/rails/canonical.js';
import { VALID_LAYER_KINDS, type LayerKind, type ReportLang, type ViewportPreset } from '../../../core/types/base.js';
import type { AnalyzerOptions } from '../../../core/types/config.js';
import type { ScanView, WebScanTimings } from '../../../core/types/scan.js';
import type { protectNativeInputs, ProtectedInput } from '../../../runtime/report-writer.js';
import {
  DEFAULT_MAX_ATOMS,
  DEFAULT_MAX_DOM_NODES,
  DEFAULT_MAX_ROWS_PER_TABLE,
  HARD_MAX_ATOMS,
  HARD_MAX_DOM_NODES,
  HARD_MAX_ROWS_PER_TABLE,
  MIN_DOM_NODES,
} from '../extractor/wire/limits.js';
import type { DomExtractOptions } from '../extractor/wire/types.js';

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
  /** Allow Service Workers in Playwright browser contexts (e.g. local MSW mock apps). Default: false (`serviceWorkers: 'block'`). */
  readonly allowServiceWorkers?: boolean;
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
  /** Enable opt-in extended Web L0 checks (sibling-text-occluded, empty-chart-canvas, token-mid-break, sticky-column-mid-clip, glued double-V buttons, borderless action-link contrast). Default: false */
  readonly extendedChecks?: boolean;
  /** Coverage runtime mode: `'standard'` (default) or `'enhanced'` (quiescence, consent, folds, pixel fallback, auto mobile emulation for phone presets). */
  readonly coverageMode?: 'standard' | 'enhanced';
  /** Number of viewport folds to traverse (1..8, default 1). Mutually exclusive with `fullPage`. Values > 1 enter enhanced mode. */
  readonly folds?: number;
  /** Multi-fold preset equivalent to `folds: 5` (enters enhanced mode). Mutually exclusive with `folds`. */
  readonly fullPage?: boolean;
  /** Color scheme to evaluate in isolated BrowserContext(s): `'light' | 'dark' | 'both'`. */
  readonly colorScheme?: 'light' | 'dark' | 'both';
  /** Read-only local Chromium CDP endpoint (`127.0.0.1` or `localhost`). Strictly read-only & mutually exclusive with mutating options. */
  readonly cdpUrl?: string;
  /** Local Playwright storageState JSON file path (bounded O_NOFOLLOW protected input). Never exposed in MCP. */
  readonly storageState?: string;
  /** Consent banner handling in enhanced mode: `'isolate'` (default, zero clicks) or `'dismiss'` (reject-only safe clicker on owned pages). */
  readonly consentMode?: 'isolate' | 'dismiss';
  /** Hard observation cap per target (1..32, default 32). */
  readonly maxObservations?: number;
  /** Per-target deadline budget in ms (1000..120000, default 25000). */
  readonly budgetMs?: number;
  /** Enable Optical v2 enrichment (APCA Lc experimental ref + Halo P15 + 2D icon centroid). Never replaces WCAG ratio/pass/severity. */
  readonly opticalV2?: boolean;
  /** Enable read-only CDP `:focus-visible` A/B/A' probe on owned Chromium (<= 12 candidates). */
  readonly focusProbe?: boolean;
  /** Enable single-page responsive width sweep (`1440..320` + `@media` ±1 up to 12 widths). Mutually exclusive with `folds > 1`, `exploreLayers`, `cdpUrl`. */
  readonly responsiveSweep?: boolean;
  /** Enable live same-page light↔dark theme-switch regression probe (`A -> B -> A'`). Mutually exclusive with `cdpUrl`. */
  readonly themeSwitchProbe?: boolean;
  /** Attach deterministic CSS root-cause attribution (9 patterns, zero auto-writes) after finding ID assignment. */
  readonly rootCause?: boolean;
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

export interface OpenPageOptions
  extends Pick<
    ScanTargetOptions,
    | 'extractOptions'
    | 'analyzerOptions'
    | 'checkPillOptical'
    | 'pillOpticalOptions'
    | 'extendedChecks'
    | 'coverageMode'
    | 'opticalV2'
    | 'rootCause'
    | 'isolateWatermarks'
    | 'cropOptions'
    | 'showGlobalRails'
    | 'lang'
    | 'captureScreenshots'
  > {
  screenshotPath?: string;
  cropsDir?: string;
  cropFilePrefix?: string;
}

export interface ScanBudget {
  readonly remaining: () => number;
  readonly totalMs?: number;
  readonly signal: AbortSignal;
  readonly cancelled: Promise<never>;
  readonly checkOutputPath?: Awaited<ReturnType<typeof protectNativeInputs>>;
}

export function withinBudget<T>(budget: ScanBudget | undefined, start: () => Promise<T>): Promise<T> {
  if (!budget) return start();
  budget.remaining();
  return Promise.race([start(), budget.cancelled]);
}

export function newTimings(): WebScanTimings {
  return {
    navigationMs: 0,
    waitMs: 0,
    extractionMs: 0,
    imageMs: 0,
    coreMs: 0,
    renderSaveMs: 0,
    reloadCount: 0,
    totalMs: 0,
  };
}

export async function timed<T>(
  timings: WebScanTimings,
  key: Exclude<keyof WebScanTimings, 'reloadCount' | 'totalMs'>,
  run: () => T | Promise<T>,
): Promise<T> {
  const start = performance.now();
  try {
    return await run();
  } finally {
    timings[key] += performance.now() - start;
  }
}

export function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

export function validateLayerOptions(options: {
  readonly exploreLayers?: boolean;
  readonly maxLayersPerPage?: number;
  readonly layerInteractions?: readonly LayerInteractionStep[];
}): number {
  if (options.exploreLayers !== undefined && typeof options.exploreLayers !== 'boolean') {
    throw new TypeError(`exploreLayers must be a boolean, got ${typeof options.exploreLayers}`);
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
          throw new RangeError(
            `layerInteractions[${i}].surfaceSelector must be a non-empty string`,
          );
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

export function validateViewport(vp: ViewportPreset): void {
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

export interface TargetDeadlineController {
  readonly budget: ScanBudget;
  readonly isExpired: () => boolean;
  readonly setPhase: (phase: ScanView['phase']) => void;
  readonly getPhase: () => ScanView['phase'];
  readonly bindCloseOnExpire: (fn: () => void) => void;
  readonly dispose: () => void;
}

export function createTargetDeadline(
  navTimeoutMs: number,
  started: number,
  checkOutputPath?: ScanBudget['checkOutputPath'],
): TargetDeadlineController {
  let phase: ScanView['phase'] = 'setup';
  const controller = new AbortController();
  let expired = false;
  let onExpireClose: (() => void) | undefined;
  let rejectCallback: (reason: Error) => void;
  const cancellation = new Promise<never>((_, reject) => {
    rejectCallback = reject;
  });
  cancellation.catch(() => {});

  const timeoutError = () => new Error(`Timed out after ${navTimeoutMs}ms during ${phase}`);
  const expire = () => {
    if (expired) return;
    expired = true;
    clearTimeout(deadline);
    controller.abort(timeoutError());
    onExpireClose?.();
    rejectCallback(controller.signal.reason);
  };
  const deadline = setTimeout(expire, navTimeoutMs);
  const remaining = () => {
    const ms = Math.ceil(started + navTimeoutMs - performance.now());
    if (ms <= 0) expire();
    controller.signal.throwIfAborted();
    return ms;
  };

  return {
    budget: {
      signal: controller.signal,
      remaining,
      totalMs: navTimeoutMs,
      cancelled: cancellation,
      checkOutputPath,
    },
    isExpired: () => expired,
    setPhase: (next) => {
      phase = next;
    },
    getPhase: () => phase,
    bindCloseOnExpire: (fn) => {
      onExpireClose = fn;
    },
    dispose: () => {
      clearTimeout(deadline);
    },
  };
}

const DEFAULT_NORMALIZED_RAILS = normalizeRailOptions({});
const DEFAULT_NORMALIZED_OPTICAL = normalizePillOpticalOptions({});
const DEFAULT_NORMALIZED_POPOVER = validatePopoverLayerRuleOptions(undefined);

function diffNormalizedRecord<T extends object>(
  current: T,
  defaults: T,
  ignoreKeys: ReadonlySet<string>,
): Record<string, unknown> | undefined {
  const diff: Record<string, unknown> = {};
  for (const key of Object.keys(defaults).sort()) {
    if (ignoreKeys.has(key)) continue;
    const curVal = (current as Record<string, unknown>)[key];
    const defVal = (defaults as Record<string, unknown>)[key];
    if (curVal !== defVal) diff[key] = curVal;
  }
  return Object.keys(diff).length > 0 ? diff : undefined;
}

const IGNORE_LANG_KEY = new Set<string>(['lang']);

function clampExtractLimit(raw: number | undefined, fallback: number, min: number, max: number): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(raw)));
}

function normalizeEffectiveExtractOptions(
  extractOpts?: OpenPageOptions['extractOptions'],
): Record<string, unknown> | undefined {
  if (!extractOpts) return undefined;
  const out: Record<string, unknown> = {};
  if (extractOpts.viewportOnly === false) out.viewportOnly = false;
  if (
    typeof extractOpts.overscanPx === 'number' &&
    Number.isFinite(extractOpts.overscanPx) &&
    extractOpts.overscanPx !== 120
  ) {
    out.overscanPx = extractOpts.overscanPx;
  }
  const maxAtoms = clampExtractLimit(extractOpts.maxAtoms, DEFAULT_MAX_ATOMS, 1, HARD_MAX_ATOMS);
  if (maxAtoms !== DEFAULT_MAX_ATOMS) out.maxAtoms = maxAtoms;
  const maxDomNodesVisited = clampExtractLimit(
    extractOpts.maxDomNodesVisited,
    DEFAULT_MAX_DOM_NODES,
    MIN_DOM_NODES,
    HARD_MAX_DOM_NODES,
  );
  if (maxDomNodesVisited !== DEFAULT_MAX_DOM_NODES) out.maxDomNodesVisited = maxDomNodesVisited;
  const maxRowsPerTable = clampExtractLimit(
    extractOpts.maxRowsPerTable,
    DEFAULT_MAX_ROWS_PER_TABLE,
    1,
    HARD_MAX_ROWS_PER_TABLE,
  );
  if (maxRowsPerTable !== DEFAULT_MAX_ROWS_PER_TABLE) out.maxRowsPerTable = maxRowsPerTable;
  if (Array.isArray(extractOpts.cardSelectors) && extractOpts.cardSelectors.length > 0) {
    out.cardSelectors = [...extractOpts.cardSelectors];
  }
  if (Array.isArray(extractOpts.headerSelectors) && extractOpts.headerSelectors.length > 0) {
    out.headerSelectors = [...extractOpts.headerSelectors];
  }
  if (typeof extractOpts.rootSelector === 'string' && extractOpts.rootSelector.trim().length > 0) {
    out.rootSelector = extractOpts.rootSelector;
  }
  if (extractOpts.excludeOverlays === true) out.excludeOverlays = true;
  if (extractOpts.includeOverlayOptions === true) out.includeOverlayOptions = true;
  return Object.keys(out).length > 0 ? out : undefined;
}

/**
 * Computes canonical non-default L0 analyzer, optical, and DOM extraction threshold overrides for
 * `ViewProvenance.effectiveConfig.l0Thresholds` & `configurationKey` using the
 * exact core SSOT normalizers (`normalizeRailOptions`, `normalizePillOpticalOptions`,
 * `validatePopoverLayerRuleOptions`).
 */
export function normalizeEffectiveL0Thresholds(
  opts: OpenPageOptions['analyzerOptions'],
  pillOpticalOpts?: OpenPageOptions['pillOpticalOptions'],
  extractOpts?: OpenPageOptions['extractOptions'],
): Readonly<Record<string, unknown>> | undefined {
  const out: Record<string, unknown> = {};
  if (opts) {
    if (opts.direction && opts.direction !== 'ltr') out.direction = opts.direction;
    if (opts.contentPane) {
      out.contentPane = {
        left: opts.contentPane.left,
        top: opts.contentPane.top,
        right: opts.contentPane.right,
        bottom: opts.contentPane.bottom,
      };
    }
    const railDiff = diffNormalizedRecord(
      normalizeRailOptions(opts),
      DEFAULT_NORMALIZED_RAILS,
      IGNORE_LANG_KEY,
    );
    if (railDiff) Object.assign(out, railDiff);
    if (typeof opts.minTouchTargetPx === 'number' && Number.isFinite(opts.minTouchTargetPx)) {
      out.minTouchTargetPx = opts.minTouchTargetPx;
    }
    if (opts.safeAreaInsets) {
      const sa: Record<string, number> = {};
      for (const side of ['top', 'right', 'bottom', 'left'] as const) {
        const v = opts.safeAreaInsets[side];
        if (typeof v === 'number' && Number.isFinite(v)) sa[side] = v;
      }
      if (Object.keys(sa).length > 0) out.safeAreaInsets = sa;
    }
    if (opts.enableSpacingRules === false) out.enableSpacingRules = false;
    if (opts.enableDomRules === false) out.enableDomRules = false;
    if (opts.popoverRules) {
      const popDiff = diffNormalizedRecord(
        validatePopoverLayerRuleOptions(opts.popoverRules),
        DEFAULT_NORMALIZED_POPOVER,
        IGNORE_LANG_KEY,
      );
      if (popDiff) out.popoverRules = popDiff;
    }
  }
  if (pillOpticalOpts) {
    const optDiff = diffNormalizedRecord(
      normalizePillOpticalOptions(pillOpticalOpts),
      DEFAULT_NORMALIZED_OPTICAL,
      IGNORE_LANG_KEY,
    );
    if (optDiff) out.pillOptical = optDiff;
  }
  const extractDiff = normalizeEffectiveExtractOptions(extractOpts);
  if (extractDiff) out.extract = extractDiff;
  return Object.keys(out).length > 0 ? out : undefined;
}
