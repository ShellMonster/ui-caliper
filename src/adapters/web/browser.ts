import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium, type Browser, type Page } from 'playwright';
import { planFindingCrops, type CropPlanOptions } from '../../core/crops.js';
import { validatePopoverLayerRuleOptions } from '../../core/layer-rules.js';
import { extractVisualAtomsInBrowser, type DomExtractOptions } from './dom-extractor.js';
import type { PillOpticalOptions } from '../../core/pill-optical.js';
import { analyzeAtomsAndOptical } from '../../core/pipeline.js';
import { writeScanReportFiles } from '../../report/html-report.js';
import { decodePng, type PixelImage } from '../../core/png-codec.js';
import { buildOverlayDto } from '../../core/rails.js';
import {
  clearRailCanvasOverlayInBrowser,
  renderRailCanvasOverlayInBrowser,
} from './redline-overlay.js';
import type {
  AnalyzerOptions,
  BoxRect,
  FindingCropArtifact,
  LayerKind,
  LayerMeta,
  LayoutFinding,
  PageScanResult,
  RailGridAnalysis,
  ReportLang,
  ViewportPreset,
  VisualAtom,
} from '../../core/types.js';

export const VIEWPORT_PRESETS: Record<string, ViewportPreset> = {
  '13inch': { id: '13inch', label: '13 寸笔记本', width: 1280, height: 800 },
  '14inch': { id: '14inch', label: '14 寸办公本', width: 1440, height: 900 },
  '27inch-1080p': { id: '27inch-1080p', label: '27 寸 1080p', width: 1920, height: 1080 },
  '27inch-2k': { id: '27inch-2k', label: '27 寸 2K', width: 2560, height: 1440 },
  'iphone-15': { id: 'iphone-15', label: 'iPhone 15 (Web)', width: 393, height: 852 },
  'pixel-8': { id: 'pixel-8', label: 'Pixel 8 (Web)', width: 412, height: 915 },
};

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
  readonly localStorageInit?: Record<string, string>;
  readonly extractOptions?: DomExtractOptions;
  readonly analyzerOptions?: AnalyzerOptions;
  /** Report & diagnostic message language (`'zh'` default or `'en'`). */
  readonly lang?: ReportLang;
  /** Measure optical vertical text spacing inside pills/chips/buttons via rendered pixels. Default: true */
  readonly checkPillOptical?: boolean;
  readonly pillOpticalOptions?: PillOpticalOptions;
  /** Automatically discover and safely expand visible dropdowns, menus, and inactive tabs as isolated layers. Default: false */
  readonly exploreLayers?: boolean;
  /** Hard cap on explored/interactive layers per page (1..20). Default: 6 */
  readonly maxLayersPerPage?: number;
  /** Declarative interaction steps to open dialogs, drawers, popovers, or dropdowns as isolated layers. */
  readonly layerInteractions?: readonly LayerInteractionStep[];
  readonly beforeScan?: (page: Page, url: string) => Promise<void>;
}

const VALID_LAYER_KINDS: ReadonlySet<LayerKind> = new Set([
  'base',
  'dropdown',
  'menu',
  'popover',
  'dialog',
  'drawer',
  'sheet',
  'tab-panel',
]);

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
  if (
    !Number.isInteger(vp.width) ||
    !Number.isInteger(vp.height) ||
    vp.width < 200 ||
    vp.width > 7680 ||
    vp.height < 200 ||
    vp.height > 4320
  ) {
    throw new RangeError(
      `Invalid viewport "${vp.id}": width must be 200..7680 and height must be 200..4320 (got ${vp.width}x${vp.height})`,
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

async function captureOverlayScreenshot(
  page: Page,
  analysis: RailGridAnalysis,
  screenshotPath: string,
  showGlobalRails: boolean,
  layer?: LayerMeta,
): Promise<void> {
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

    const findingIds = item.findings.map((f) => f.id);
    for (const fid of findingIds) {
      findingToCropPath.set(fid, shotPath);
    }

    crops.push({
      id: item.id,
      findingIds,
      rules: Array.from(new Set(item.findings.map((f) => f.rule))),
      severity: item.severity,
      clip: item.clip,
      screenshotPath: shotPath,
      summary: item.findings.map((f) => f.message).join('；'),
    });
  }

  return { crops, findingToCropPath };
}

function attachCropPathsToAnalysis(
  analysis: RailGridAnalysis,
  findingToCropPath: Map<string, string>,
): RailGridAnalysis {
  if (findingToCropPath.size === 0) return analysis;
  const enrichedFindings: LayoutFinding[] = analysis.findings.map((f) => {
    const cropPath = findingToCropPath.get(f.id);
    return cropPath ? { ...f, cropScreenshotPath: cropPath } : f;
  });
  return { ...analysis, findings: enrichedFindings };
}

async function captureDecodedForOpticalIfNeeded(
  page: Page,
  atoms: readonly VisualAtom[],
  viewportWidth: number,
  checkPillOptical: boolean,
): Promise<{ decodedScreenshot?: PixelImage; scaleFactor: number }> {
  if (!checkPillOptical) return { scaleFactor: 1 };
  const hasCandidates = atoms.some(
    (a) =>
      a.isPillCandidate ||
      (a.kind === 'card' && a.hasDistinctSurface === true) ||
      (a.kind === 'control' &&
        (a.subKind === 'button' ||
          a.subKind === 'pill' ||
          a.subKind === 'segmented' ||
          a.subKind === 'field')),
  );
  if (!hasCandidates) return { scaleFactor: 1 };

  const rawPng = await page.screenshot({ type: 'png' });
  const decodedScreenshot = decodePng(rawPng);
  const scaleFactor = viewportWidth > 0 ? decodedScreenshot.width / viewportWidth : 1;
  return { decodedScreenshot, scaleFactor };
}

export async function analyzeOpenPage(
  page: Page,
  viewport: ViewportPreset,
  options: {
    extractOptions?: DomExtractOptions;
    analyzerOptions?: AnalyzerOptions;
    checkPillOptical?: boolean;
    pillOpticalOptions?: PillOpticalOptions;
    screenshotPath?: string;
    cropsDir?: string;
    cropFilePrefix?: string;
    cropOptions?: CropPlanOptions;
    showGlobalRails?: boolean;
  } = {},
): Promise<PageScanResult> {
  validateViewport(viewport);

  const extracted = await page.evaluate(extractVisualAtomsInBrowser, options.extractOptions ?? {});
  const checkPillOptical = options.checkPillOptical ?? true;
  const { decodedScreenshot, scaleFactor } = await captureDecodedForOpticalIfNeeded(
    page,
    extracted.atoms,
    extracted.viewport.width,
    checkPillOptical,
  );
  let analysis = analyzeAtomsAndOptical({
    atoms: extracted.atoms,
    viewport: extracted.viewport,
    platform: 'web',
    unit: 'px',
    scaleFactor,
    pageMeta: extracted.pageMeta,
    lang: options.analyzerOptions?.lang,
    stats: extracted.stats,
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
    );
    crops = captured.crops;
    analysis = attachCropPathsToAnalysis(analysis, captured.findingToCropPath);
  }

  return {
    url: page.url(),
    title: await page.title(),
    platform: 'web',
    unit: 'px',
    viewport,
    analysis,
    screenshotPath: savedShot,
    crops,
    scannedAt: new Date().toISOString(),
  };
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

interface OrigTabDescriptor {
  readonly uid: string;
  readonly stableSelector?: string;
  readonly text: string;
  readonly tabIndex: number;
}

interface DiscoveredInitialOverlay {
  readonly selector: string;
  readonly surfaceRect: BoxRect;
  readonly zIndex?: number;
  readonly kind: LayerKind;
  readonly label: string;
  readonly hasBackdropScrim?: boolean;
}

interface DiscoveredLayerTrigger {
  readonly clickSelector: string;
  readonly displaySelector: string;
  readonly visitKey: string;
  readonly label: string;
  readonly kind: LayerKind;
  readonly triggerRect: BoxRect;
  readonly origTab?: OrigTabDescriptor;
}

interface LocatedLayerSurface {
  readonly found: boolean;
  readonly surfaceSelector?: string;
  readonly surfaceRect?: BoxRect;
  readonly triggerRect?: BoxRect;
  readonly zIndex?: number;
  readonly detectedKind?: LayerKind;
}

/**
 * Self-contained browser helper: discovers overlays that are ALREADY visible on initial page load
 * (`dialog`, `drawer`, `listbox`, `menu`) so they are scanned as isolated layers while `base` stays clean.
 */
function discoverInitialVisibleOverlaysInBrowser(args: {
  readonly maxOverlays: number;
}): DiscoveredInitialOverlay[] {
  const round2 = (n: number) => Math.round(n * 100) / 100;
  const toBox = (r: DOMRect): BoxRect => ({
    left: round2(r.left),
    top: round2(r.top),
    right: round2(r.right),
    bottom: round2(r.bottom),
    width: round2(r.width),
    height: round2(r.height),
    midX: round2(r.left + r.width / 2),
    midY: round2(r.top + r.height / 2),
  });

  document.querySelectorAll('[data-lrp-initial-overlay-idx]').forEach((el) => {
    el.removeAttribute('data-lrp-initial-overlay-idx');
  });

  const OVERLAY_SEL =
    '[role="dialog"]:not([data-toast-item]), [role="alertdialog"]:not([data-toast-item]), [data-drawer-stack-layer="true"], [role="listbox"], [role="menu"]';

  const visible = Array.from(document.querySelectorAll<HTMLElement>(OVERLAY_SEL))
    .filter((el) => {
      if (el.hidden || el.getAttribute('aria-hidden') === 'true') return false;
      if (el.closest('[hidden], [aria-hidden="true"], [data-layout-ignore]')) return false;
      const s = window.getComputedStyle(el);
      if (
        s.display === 'none' ||
        s.visibility === 'hidden' ||
        Number.parseFloat(s.opacity) < 0.05
      ) {
        return false;
      }
      const r = el.getBoundingClientRect();
      return r.width >= 20 && r.height >= 16;
    })
    .sort((a, b) => {
      const za = Number.parseInt(window.getComputedStyle(a).zIndex, 10) || 0;
      const zb = Number.parseInt(window.getComputedStyle(b).zIndex, 10) || 0;
      return za - zb;
    });

  const inferKind = (el: HTMLElement): LayerKind => {
    const role = (el.getAttribute('role') ?? '').toLowerCase();
    if (role === 'listbox') return 'dropdown';
    if (role === 'menu') return 'menu';
    if (el.hasAttribute('data-drawer-stack-layer')) return 'drawer';
    const cls = typeof el.className === 'string' ? el.className : '';
    if (/drawer/i.test(cls)) return 'drawer';
    if (/sheet/i.test(cls)) return 'sheet';
    if (role === 'dialog' || role === 'alertdialog') return 'dialog';
    return 'popover';
  };

  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const hasVisibleFullViewportBackdrop = (el: HTMLElement): boolean => {
    const isTranslucentBg = (bg: string): boolean => {
      if (!bg || bg === 'transparent' || bg === 'rgba(0, 0, 0, 0)') return false;
      return true;
    };
    let p = el.parentElement;
    let depth = 0;
    while (p && p !== document.body && p !== document.documentElement && depth < 3) {
      depth++;
      const ps = window.getComputedStyle(p);
      const pr = p.getBoundingClientRect();
      if (
        (ps.position === 'fixed' || ps.position === 'absolute') &&
        pr.width >= vw * 0.85 &&
        pr.height >= vh * 0.85 &&
        isTranslucentBg(ps.backgroundColor)
      ) {
        return true;
      }
      p = p.parentElement;
    }
    return false;
  };

  const out: DiscoveredInitialOverlay[] = [];
  for (let i = 0; i < visible.length && out.length < args.maxOverlays; i++) {
    const el = visible[i];
    el.setAttribute('data-lrp-initial-overlay-idx', String(i));
    const kind = inferKind(el);
    const ariaLabel = (el.getAttribute('aria-label') ?? '').trim();
    const labelledBy = (el.getAttribute('aria-labelledby') ?? '').trim();
    const labelledText = labelledBy
      ? (document.getElementById(labelledBy.split(/\s+/)[0])?.textContent ?? '').replace(/\s+/g, ' ').trim()
      : '';
    const headingText = (el.querySelector('h1, h2, h3, [role="heading"]')?.textContent ?? '')
      .replace(/\s+/g, ' ')
      .trim();
    const label = (ariaLabel || labelledText || headingText || kind).slice(0, 40);
    const parsedZ = Number.parseInt(window.getComputedStyle(el).zIndex, 10);
    const hasBackdropScrim =
      kind === 'dialog' ||
      el.getAttribute('aria-modal') === 'true' ||
      hasVisibleFullViewportBackdrop(el);
    out.push({
      selector: `[data-lrp-initial-overlay-idx="${i}"]`,
      surfaceRect: toBox(el.getBoundingClientRect()),
      zIndex: Number.isFinite(parsedZ) ? parsedZ : undefined,
      kind,
      label,
      hasBackdropScrim: hasBackdropScrim || undefined,
    });
  }
  return out;
}

/**
 * Self-contained browser helper: discovers safe, visible read-only dropdown/menu/inactive-tab triggers
 * within an optional scope container (supporting nested overlay discovery), while strictly rejecting
 * generic `[aria-haspopup="true"]`, disabled controls, already-visited triggers, and destructive/mutating actions.
 */
function discoverSafeLayerTriggersInBrowser(args: {
  readonly maxTriggers: number;
  readonly scopeSelector?: string | null;
  readonly excludeSelectors: readonly string[];
  readonly alreadyVisitedKeys: readonly string[];
  readonly uidPrefix: string;
}): DiscoveredLayerTrigger[] {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const round2 = (n: number) => Math.round(n * 100) / 100;
  const toBox = (r: DOMRect): BoxRect => ({
    left: round2(r.left),
    top: round2(r.top),
    right: round2(r.right),
    bottom: round2(r.bottom),
    width: round2(r.width),
    height: round2(r.height),
    midX: round2(r.left + r.width / 2),
    midY: round2(r.top + r.height / 2),
  });

  const DANGEROUS_RE =
    /(删除|移除|清空|销毁|归档|重置|确认|应用|保存|发布|发送|提交|支付|付款|结账|结算|下单|退出|登出|注销|\bdelete\b|\bremove\b|\bdestroy\b|\barchive\b|\breset\b|\bapply\b|\bconfirm\b|\bpublish\b|\bsave\b|\bsend\b|\bsubmit\b|\bpay\b|\bpayment\b|\bcheckout\b|\blog[\s_-]*out\b|\bsign[\s_-]*out\b|\bsignout\b)/i;

  const visitedSet = new Set<string>(args.alreadyVisitedKeys);
  const excludedEls = new Set<Element>();
  for (const sel of args.excludeSelectors) {
    try {
      const found = document.querySelector(sel);
      if (found) excludedEls.add(found);
    } catch {
      // ignore invalid user selector
    }
  }

  let scopeRoot: ParentNode = document;
  let scopeEl: HTMLElement | null = null;
  if (args.scopeSelector) {
    try {
      scopeEl = document.querySelector<HTMLElement>(args.scopeSelector);
    } catch {
      scopeEl = null;
    }
    if (!scopeEl) return [];
    scopeRoot = scopeEl;
  }

  const isVisible = (el: HTMLElement): boolean => {
    if (el.hidden || el.getAttribute('aria-hidden') === 'true') return false;
    if (el.closest('[hidden], [aria-hidden="true"], [data-layout-ignore]')) return false;
    const s = window.getComputedStyle(el);
    if (
      s.display === 'none' ||
      s.visibility === 'hidden' ||
      s.pointerEvents === 'none' ||
      Number.parseFloat(s.opacity) < 0.05
    ) {
      return false;
    }
    const r = el.getBoundingClientRect();
    if (r.width < 8 || r.height < 8) return false;
    let left = Math.max(0, r.left);
    let top = Math.max(0, r.top);
    let right = Math.min(vw, r.right);
    let bottom = Math.min(vh, r.bottom);
    if (right - left < 4 || bottom - top < 4) return false;
    let p = el.parentElement;
    while (p && p !== document.documentElement) {
      const ps = window.getComputedStyle(p);
      if (/(hidden|clip|auto|scroll)/.test(`${ps.overflowX} ${ps.overflowY}`)) {
        const pr = p.getBoundingClientRect();
        if (/(hidden|clip|auto|scroll)/.test(ps.overflowX)) {
          left = Math.max(left, pr.left);
          right = Math.min(right, pr.right);
        }
        if (/(hidden|clip|auto|scroll)/.test(ps.overflowY)) {
          top = Math.max(top, pr.top);
          bottom = Math.min(bottom, pr.bottom);
        }
        if (right - left < 4 || bottom - top < 4) return false;
      }
      p = p.parentElement;
    }
    return true;
  };

  const buildDisplaySelector = (el: HTMLElement): string => {
    const testId = el.getAttribute('data-testid');
    if (testId) return `[data-testid="${testId}"]`;
    if (el.id) return `#${el.id}`;
    const aria = el.getAttribute('aria-label');
    if (aria) return `${el.tagName.toLowerCase()}[aria-label="${aria.slice(0, 40)}"]`;
    return el.tagName.toLowerCase();
  };

  const controlsListboxOrMenu = (el: HTMLElement): LayerKind | null => {
    const ctrlAttr = (el.getAttribute('aria-controls') ?? '').trim();
    if (!ctrlAttr) return null;
    for (const cid of ctrlAttr.split(/\s+/)) {
      const target = document.getElementById(cid);
      if (!target) continue;
      const tRole = (target.getAttribute('role') ?? '').toLowerCase();
      if (tRole === 'listbox') return 'dropdown';
      if (tRole === 'menu') return 'menu';
    }
    return null;
  };

  // Strictly read-only explicit semantic triggers (NO generic `[aria-haspopup="true"]`!)
  const candidates = Array.from(
    scopeRoot.querySelectorAll<HTMLElement>(
      '[role="combobox"], [aria-haspopup="listbox"], [aria-haspopup="menu"], [role="tab"][aria-selected="false"], [aria-controls]',
    ),
  );

  const out: DiscoveredLayerTrigger[] = [];
  for (const el of candidates) {
    if (out.length >= args.maxTriggers) break;
    if (el === scopeEl) continue;
    if (excludedEls.has(el)) continue;
    if (el.getAttribute('data-lrp-visited') === '1') continue;
    const closestInitOverlay = el.closest('[data-lrp-initial-overlay-idx]');
    if (closestInitOverlay && closestInitOverlay !== scopeEl) continue;
    if ((el as HTMLButtonElement).disabled || el.getAttribute('aria-disabled') === 'true') continue;
    if (!isVisible(el)) continue;

    const role = (el.getAttribute('role') ?? '').toLowerCase();
    const haspopup = (el.getAttribute('aria-haspopup') ?? '').toLowerCase();
    let kind: LayerKind | null = null;
    if (role === 'tab' && el.getAttribute('aria-selected') === 'false') {
      kind = 'tab-panel';
    } else if (haspopup === 'menu') {
      kind = 'menu';
    } else if (role === 'combobox' || haspopup === 'listbox') {
      kind = 'dropdown';
    } else {
      // Only accept `[aria-controls]` without explicit combobox/listbox/menu semantics when it
      // explicitly points to an existing `[role="listbox"]` or `[role="menu"]` (and NOT generic `aria-haspopup="true"`).
      if (haspopup === 'true') continue;
      kind = controlsListboxOrMenu(el);
    }
    if (!kind) continue;

    const text = (el.textContent ?? '').replace(/\s+/g, ' ').trim();
    const ariaLabel = (el.getAttribute('aria-label') ?? '').trim();
    const title = (el.getAttribute('title') ?? '').trim();
    const testId = (el.getAttribute('data-testid') ?? '').trim();
    const combined = `${text} ${ariaLabel} ${title} ${testId} ${el.id}`;
    if (DANGEROUS_RE.test(combined)) continue;

    const displaySelector = buildDisplaySelector(el);
    const label = (ariaLabel || text || el.getAttribute('placeholder') || el.tagName.toLowerCase()).slice(0, 40);
    const visitKey = `${displaySelector}::${label}`;
    if (visitedSet.has(visitKey)) continue;

    const uid = `${args.uidPrefix}-${out.length}`;
    el.setAttribute('data-lrp-trigger-uid', uid);

    let origTab: OrigTabDescriptor | undefined;
    if (role === 'tab') {
      const tablist = el.closest('[role="tablist"]') ?? el.parentElement;
      const allTabs = tablist ? Array.from(tablist.querySelectorAll<HTMLElement>('[role="tab"]')) : [];
      const activeTab = allTabs.find((t) => t.getAttribute('aria-selected') === 'true' && t !== el);
      if (activeTab) {
        const origUid = `tab-${uid}`;
        activeTab.setAttribute('data-lrp-orig-tab-uid', origUid);
        const activeTestId = activeTab.getAttribute('data-testid');
        const stableSelector = activeTestId
          ? `[data-testid="${activeTestId}"]`
          : activeTab.id
            ? `#${activeTab.id}`
            : undefined;
        origTab = {
          uid: origUid,
          stableSelector,
          text: (activeTab.textContent ?? '').replace(/\s+/g, ' ').trim(),
          tabIndex: allTabs.indexOf(activeTab),
        };
      }
    }

    out.push({
      clickSelector: `[data-lrp-trigger-uid="${uid}"]`,
      displaySelector,
      visitKey,
      label,
      kind,
      triggerRect: toBox(el.getBoundingClientRect()),
      origTab,
    });
  }

  return out;
}

/**
 * Self-contained browser helper: marks currently visible overlay/tabpanel elements at `depth`
 * before clicking a trigger, and marks the trigger itself as visited.
 */
function markPreexistingSurfacesInBrowser(args: {
  readonly triggerSelector: string;
  readonly depth: number;
}): { readonly triggerRect?: BoxRect } {
  const round2 = (n: number) => Math.round(n * 100) / 100;
  const toBox = (r: DOMRect): BoxRect => ({
    left: round2(r.left),
    top: round2(r.top),
    right: round2(r.right),
    bottom: round2(r.bottom),
    width: round2(r.width),
    height: round2(r.height),
    midX: round2(r.left + r.width / 2),
    midY: round2(r.top + r.height / 2),
  });

  const preAttr = `data-lrp-preexisting-d${args.depth}`;
  const surfAttr = `data-lrp-surface-d${args.depth}`;

  document.querySelectorAll(`[${preAttr}]`).forEach((el) => {
    el.removeAttribute(preAttr);
  });
  document.querySelectorAll(`[${surfAttr}]`).forEach((el) => {
    el.removeAttribute(surfAttr);
  });

  const SURFACE_SELECTOR = [
    '[role="listbox"]',
    '[role="menu"]',
    '[role="dialog"]:not([data-toast-item])',
    '[role="alertdialog"]:not([data-toast-item])',
    '[role="tabpanel"]',
    '[data-radix-popper-content-wrapper]',
    '.ant-select-dropdown',
    '.el-select-dropdown',
    '.MuiPopover-paper',
    '[data-drawer-stack-layer="true"]',
  ].join(', ');

  for (const el of Array.from(document.querySelectorAll<HTMLElement>(SURFACE_SELECTOR))) {
    if (el.hidden || el.getAttribute('aria-hidden') === 'true') continue;
    const s = window.getComputedStyle(el);
    const r = el.getBoundingClientRect();
    if (
      s.display !== 'none' &&
      s.visibility !== 'hidden' &&
      Number.parseFloat(s.opacity) >= 0.05 &&
      r.width >= 10 &&
      r.height >= 10
    ) {
      el.setAttribute(preAttr, '1');
    }
  }

  let triggerRect: BoxRect | undefined;
  try {
    const trig = document.querySelector<HTMLElement>(args.triggerSelector);
    if (trig) {
      trig.setAttribute('data-lrp-visited', '1');
      const r = trig.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) triggerRect = toBox(r);
    }
  } catch {
    // ignore
  }
  return { triggerRect };
}

/**
 * Self-contained browser helper: locates the newly opened/activated overlay or tabpanel surface
 * for the given nesting `depth` and tags it with `data-lrp-surface-d${depth}="1"`.
 */
function locateOpenedLayerSurfaceInBrowser(args: {
  readonly triggerSelector: string;
  readonly explicitSurfaceSelector?: string;
  readonly expectedKind: LayerKind;
  readonly depth: number;
}): LocatedLayerSurface {
  const round2 = (n: number) => Math.round(n * 100) / 100;
  const toBox = (r: DOMRect): BoxRect => ({
    left: round2(r.left),
    top: round2(r.top),
    right: round2(r.right),
    bottom: round2(r.bottom),
    width: round2(r.width),
    height: round2(r.height),
    midX: round2(r.left + r.width / 2),
    midY: round2(r.top + r.height / 2),
  });

  const preAttr = `data-lrp-preexisting-d${args.depth}`;
  const surfAttr = `data-lrp-surface-d${args.depth}`;

  const isVisibleSurface = (el: HTMLElement | null): el is HTMLElement => {
    if (!el) return false;
    if (el.hidden || el.getAttribute('aria-hidden') === 'true') return false;
    const s = window.getComputedStyle(el);
    if (
      s.display === 'none' ||
      s.visibility === 'hidden' ||
      Number.parseFloat(s.opacity) < 0.05
    ) {
      return false;
    }
    const r = el.getBoundingClientRect();
    return r.width >= 20 && r.height >= 16;
  };

  const inferKind = (el: HTMLElement, fallback: LayerKind): LayerKind => {
    const role = (el.getAttribute('role') ?? '').toLowerCase();
    if (role === 'listbox') return 'dropdown';
    if (role === 'menu') return 'menu';
    if (role === 'tabpanel') return 'tab-panel';
    if (role === 'dialog' || role === 'alertdialog') return 'dialog';
    if (el.hasAttribute('data-drawer-stack-layer')) return 'drawer';
    const cls = typeof el.className === 'string' ? el.className : '';
    if (/select-dropdown/i.test(cls)) return 'dropdown';
    if (/drawer/i.test(cls)) return 'drawer';
    if (/sheet/i.test(cls)) return 'sheet';
    return fallback;
  };

  let triggerEl: HTMLElement | null = null;
  try {
    triggerEl = document.querySelector<HTMLElement>(args.triggerSelector);
  } catch {
    triggerEl = null;
  }

  let matched: HTMLElement | null = null;

  if (args.explicitSurfaceSelector) {
    try {
      const candidate = document.querySelector<HTMLElement>(args.explicitSurfaceSelector);
      if (isVisibleSurface(candidate)) matched = candidate;
    } catch {
      // ignore invalid selector
    }
  }

  if (!matched && triggerEl) {
    const ctrlAttr = (triggerEl.getAttribute('aria-controls') ?? '').trim();
    if (ctrlAttr) {
      for (const cid of ctrlAttr.split(/\s+/)) {
        const target = document.getElementById(cid);
        if (isVisibleSurface(target) && !target.hasAttribute(preAttr)) {
          matched = target;
          break;
        }
      }
    }
  }

  if (!matched && args.expectedKind === 'tab-panel') {
    if (triggerEl?.id) {
      const labelled = document.querySelector<HTMLElement>(
        `[role="tabpanel"][aria-labelledby~="${triggerEl.id}"]`,
      );
      if (isVisibleSurface(labelled)) matched = labelled;
    }
    if (!matched) {
      const newPanels = Array.from(document.querySelectorAll<HTMLElement>('[role="tabpanel"]')).filter(
        (el) => !el.hasAttribute(preAttr) && isVisibleSurface(el),
      );
      if (newPanels.length > 0) matched = newPanels[newPanels.length - 1];
    }
  }

  if (!matched) {
    const OVERLAY_SELECTOR = [
      '[role="listbox"]',
      '[role="menu"]',
      '[role="dialog"]:not([data-toast-item])',
      '[role="alertdialog"]:not([data-toast-item])',
      '[data-radix-popper-content-wrapper]',
      '.ant-select-dropdown',
      '.el-select-dropdown',
      '.MuiPopover-paper',
      '[data-drawer-stack-layer="true"]',
    ].join(', ');

    const newOverlays = Array.from(document.querySelectorAll<HTMLElement>(OVERLAY_SELECTOR))
      .filter((el) => !el.hasAttribute(preAttr) && isVisibleSurface(el))
      .sort((a, b) => {
        const za = Number.parseInt(window.getComputedStyle(a).zIndex, 10) || 0;
        const zb = Number.parseInt(window.getComputedStyle(b).zIndex, 10) || 0;
        return za - zb;
      });
    if (newOverlays.length > 0) {
      matched = newOverlays[newOverlays.length - 1];
    }
  }

  if (!matched) {
    return { found: false };
  }

  matched.setAttribute(surfAttr, '1');
  const style = window.getComputedStyle(matched);
  const parsedZ = Number.parseInt(style.zIndex, 10);
  const triggerRect = triggerEl
    ? (() => {
        const r = triggerEl.getBoundingClientRect();
        return r.width > 0 && r.height > 0 ? toBox(r) : undefined;
      })()
    : undefined;

  return {
    found: true,
    surfaceSelector: `[${surfAttr}="1"]`,
    surfaceRect: toBox(matched.getBoundingClientRect()),
    triggerRect,
    zIndex: Number.isFinite(parsedZ) ? parsedZ : undefined,
    detectedKind: inferKind(matched, args.expectedKind),
  };
}

/**
 * Self-contained browser helper: checks whether a previously opened layer surface is still visible.
 */
function isSurfaceVisibleInBrowser(args: { readonly surfaceSelector: string }): boolean {
  let el: HTMLElement | null = null;
  try {
    el = document.querySelector<HTMLElement>(args.surfaceSelector);
  } catch {
    return false;
  }
  if (!el || !el.isConnected) return false;
  if (el.hidden || el.getAttribute('aria-hidden') === 'true') return false;
  if (el.closest('[hidden], [aria-hidden="true"]')) return false;
  const s = window.getComputedStyle(el);
  if (
    s.display === 'none' ||
    s.visibility === 'hidden' ||
    Number.parseFloat(s.opacity) < 0.05
  ) {
    return false;
  }
  const r = el.getBoundingClientRect();
  return r.width >= 10 && r.height >= 10;
}

/**
 * Self-contained browser helper: locates & verifies the original active tab for reliable restoration
 * even if React/Vue re-renders dropped temporary DOM attributes.
 */
function resolveOrigTabInBrowser(args: {
  readonly origTab: OrigTabDescriptor;
}): { readonly found: boolean; readonly selected: boolean; readonly selector?: string } {
  const { uid, stableSelector, text, tabIndex } = args.origTab;
  let el: HTMLElement | null = document.querySelector<HTMLElement>(`[data-lrp-orig-tab-uid="${uid}"]`);
  if (!el && stableSelector) {
    try {
      el = document.querySelector<HTMLElement>(stableSelector);
    } catch {
      el = null;
    }
  }
  if (!el) {
    const tabs = Array.from(document.querySelectorAll<HTMLElement>('[role="tab"]'));
    if (text) {
      el =
        tabs.find((t) => (t.textContent ?? '').replace(/\s+/g, ' ').trim() === text) ?? null;
    }
    if (!el && tabIndex >= 0 && tabIndex < tabs.length) {
      el = tabs[tabIndex];
    }
  }
  if (!el) return { found: false, selected: false };
  const selected = el.getAttribute('aria-selected') === 'true';
  el.setAttribute('data-lrp-restore-tab', '1');
  return { found: true, selected, selector: '[data-lrp-restore-tab="1"]' };
}

/**
 * Self-contained browser helper: clears depth-scoped or all temporary layer-exploration DOM attributes.
 */
function cleanupLayerProbeAttributesInBrowser(args: {
  readonly depth?: number;
  readonly clearAll?: boolean;
}): void {
  if (typeof args.depth === 'number') {
    const preAttr = `data-lrp-preexisting-d${args.depth}`;
    const surfAttr = `data-lrp-surface-d${args.depth}`;
    document.querySelectorAll(`[${preAttr}]`).forEach((el) => el.removeAttribute(preAttr));
    document.querySelectorAll(`[${surfAttr}]`).forEach((el) => el.removeAttribute(surfAttr));
  }
  document.querySelectorAll('[data-lrp-restore-tab]').forEach((el) => {
    el.removeAttribute('data-lrp-restore-tab');
  });
  if (args.clearAll) {
    const attrs = [
      'data-lrp-trigger-uid',
      'data-lrp-orig-tab-uid',
      'data-lrp-visited',
      'data-lrp-initial-overlay-idx',
      'data-lrp-preexisting-d0',
      'data-lrp-preexisting-d1',
      'data-lrp-preexisting-d2',
      'data-lrp-surface-d0',
      'data-lrp-surface-d1',
      'data-lrp-surface-d2',
    ];
    for (const attr of attrs) {
      document.querySelectorAll(`[${attr}]`).forEach((el) => el.removeAttribute(attr));
    }
  }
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
    browser = await chromium.launch({ headless: true });
    const context = await browser.newContext({
      viewport: { width: viewports[0].width, height: viewports[0].height },
      deviceScaleFactor: 2,
      serviceWorkers: 'block',
    });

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
          await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 25_000 });
          await page.waitForLoadState('networkidle', { timeout: 5_000 }).catch(() => {});
          if (options.beforeScan) {
            await options.beforeScan(page, url);
          }
          if (waitMs > 0) {
            await page.waitForTimeout(waitMs);
          }
          await page.evaluate(waitAnimationFramesInBrowser, { frames: 2 });
        };

        try {
          await loadBaselinePage();

          const baseLayer: LayerMeta | undefined = multiLayerEnabled
            ? { id: 'layer-0', kind: 'base', label: '主页面', index: 0 }
            : undefined;

          // Discover any initially visible overlays before base optical analysis so a modal backdrop
          // scrim covering the viewport doesn't contaminate base-layer pixel contrast/surface readings.
          const initialOverlays: DiscoveredInitialOverlay[] = multiLayerEnabled
            ? await page.evaluate(discoverInitialVisibleOverlaysInBrowser, {
                maxOverlays: maxLayersPerPage,
              })
            : [];
          const baseOccludedByBackdrop = initialOverlays.some((ov) => ov.hasBackdropScrim);

          // In multi-layer mode, strictly exclude initially visible overlays from the base layer
          // so underlying main page elements are preserved and overlays are analyzed in isolated layers.
          const extracted = await page.evaluate(extractVisualAtomsInBrowser, {
            ...options.extractOptions,
            excludeOverlays: multiLayerEnabled
              ? true
              : options.extractOptions?.excludeOverlays,
          });
          const checkPillOptical = options.checkPillOptical ?? true;
          const runBaseOptical = checkPillOptical && !baseOccludedByBackdrop;
          const { decodedScreenshot, scaleFactor } = await captureDecodedForOpticalIfNeeded(
            page,
            extracted.atoms,
            extracted.viewport.width,
            runBaseOptical,
          );
          let analysis = analyzeAtomsAndOptical({
            atoms: extracted.atoms,
            viewport: extracted.viewport,
            platform: 'web',
            unit: 'px',
            scaleFactor,
            layer: baseLayer,
            pageMeta: extracted.pageMeta,
            lang: options.lang ?? options.analyzerOptions?.lang,
            stats: extracted.stats,
            decodedScreenshot,
            analyzerOptions: options.analyzerOptions,
            checkPillOptical: runBaseOptical,
            pillOpticalOptions: options.pillOpticalOptions,
          });

          const slug = url
            .replace(/^https?:\/\//, '')
            .replace(/[^a-zA-Z0-9_-]+/g, '_')
            .slice(0, 48);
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
            );
            crops = captured.crops;
            analysis = attachCropPathsToAnalysis(analysis, captured.findingToCropPath);
          }

          results.push({
            url: finalUrl,
            title: pageTitle,
            platform: 'web',
            unit: 'px',
            scaleFactor: 2,
            layer: baseLayer,
            viewport: vp,
            analysis,
            screenshotPath,
            crops,
            scannedAt: new Date().toISOString(),
          });

          // Multi-layer exploration: initial visible overlays + declarative interactions + recursive safe discovery
          if (multiLayerEnabled) {
            const MAX_NESTING_DEPTH = 3;
            let layerIndex = 1;
            let exploredLayers = 0;
            let triggerBatchSeq = 0;
            const visitedTriggerKeys = new Set<string>();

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

              const { decodedScreenshot: layerDecoded, scaleFactor: layerScale } =
                await captureDecodedForOpticalIfNeeded(
                  page,
                  layerExtract.atoms,
                  layerExtract.viewport.width,
                  checkPillOptical,
                );

              let layerAnalysis = analyzeAtomsAndOptical({
                atoms: layerExtract.atoms,
                viewport: layerExtract.viewport,
                platform: 'web',
                unit: 'px',
                scaleFactor: layerScale,
                layer: layerMeta,
                pageMeta: layerExtract.pageMeta,
                lang: options.lang ?? options.analyzerOptions?.lang,
                stats: layerExtract.stats,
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
                );
                layerCrops = captured.crops;
                layerAnalysis = attachCropPathsToAnalysis(
                  layerAnalysis,
                  captured.findingToCropPath,
                );
              }

              results.push({
                url: finalUrl,
                title: pageTitle,
                platform: 'web',
                unit: 'px',
                scaleFactor: 2,
                layer: layerMeta,
                viewport: vp,
                analysis: layerAnalysis,
                screenshotPath: layerShotPath,
                crops: layerCrops,
                scannedAt: new Date().toISOString(),
              });
            };

            type ResolvedLayerTask = {
              readonly label: string;
              readonly clickSelector: string;
              readonly displaySelector: string;
              readonly visitKey?: string;
              readonly explicitSurfaceSelector?: string;
              readonly expectedKind: LayerKind;
              readonly closeKey: string;
              readonly origTab?: OrigTabDescriptor;
              readonly initialTriggerRect?: BoxRect;
            };

            const restoreLayerAndVerify = async (
              task: ResolvedLayerTask,
              surfaceSelector: string | undefined,
              depth: number,
            ): Promise<boolean> => {
              let recoveredBaseline = false;

              if (task.origTab) {
                let restored = false;
                const resolved = await page
                  .evaluate(resolveOrigTabInBrowser, { origTab: task.origTab })
                  .catch(() => ({ found: false, selected: false, selector: undefined }));
                if (resolved.found && resolved.selected) {
                  restored = true;
                } else if (resolved.found && resolved.selector) {
                  await page
                    .locator(resolved.selector)
                    .first()
                    .click({ timeout: 1500 })
                    .catch(() => {});
                  await page.evaluate(waitAnimationFramesInBrowser, { frames: 1 }).catch(() => {});
                  const afterCheck = await page
                    .evaluate(resolveOrigTabInBrowser, { origTab: task.origTab })
                    .catch(() => ({ found: false, selected: false }));
                  restored = afterCheck.selected;
                }
                if (!restored) {
                  await loadBaselinePage().catch(() => {});
                  recoveredBaseline = true;
                }
              } else {
                const checkStillOpen = async (): Promise<boolean> => {
                  if (!surfaceSelector) return false;
                  return await page
                    .evaluate(isSurfaceVisibleInBrowser, { surfaceSelector })
                    .catch(() => false);
                };

                // 1) Primary close via closeKey (default Escape)
                await page.keyboard.press(task.closeKey).catch(() => {});
                await page.evaluate(waitAnimationFramesInBrowser, { frames: 1 }).catch(() => {});

                // 2) Fallback: click trigger again to toggle off
                if (await checkStillOpen()) {
                  await page
                    .locator(task.clickSelector)
                    .first()
                    .click({ timeout: 1500 })
                    .catch(() => {});
                  await page.evaluate(waitAnimationFramesInBrowser, { frames: 1 }).catch(() => {});
                }

                // 3) Fallback: click safe viewport corner (1, 1) for click-outside dismissal
                if (await checkStillOpen()) {
                  await page.mouse.click(1, 1).catch(() => {});
                  await page.evaluate(waitAnimationFramesInBrowser, { frames: 1 }).catch(() => {});
                }

                // 4) Last resort: reload clean baseline page so stale overlay never pollutes subsequent layers
                if (await checkStillOpen()) {
                  await loadBaselinePage().catch(() => {});
                  recoveredBaseline = true;
                }
              }

              if (!recoveredBaseline) {
                await page
                  .evaluate(cleanupLayerProbeAttributesInBrowser, { depth })
                  .catch(() => {});
              }
              return recoveredBaseline;
            };

            const executeLayerTask = async (
              task: ResolvedLayerTask,
              depth: number,
            ): Promise<boolean> => {
              if (exploredLayers >= maxLayersPerPage) return false;
              if (task.visitKey) visitedTriggerKeys.add(task.visitKey);

              let openedSurfaceSelector: string | undefined;
              let recoveredBaseline = false;

              try {
                const pre = await page.evaluate(markPreexistingSurfacesInBrowser, {
                  triggerSelector: task.clickSelector,
                  depth,
                });
                await page.locator(task.clickSelector).first().click({ timeout: 3000 });
                await page.waitForTimeout(100);
                await page.evaluate(waitAnimationFramesInBrowser, { frames: 2 });

                const located = await page.evaluate(locateOpenedLayerSurfaceInBrowser, {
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
                    },
                  };
                  layerIndex++;
                  exploredLayers++;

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
              } catch {
                // Single layer failure must not block remaining layers
              } finally {
                if (!recoveredBaseline) {
                  recoveredBaseline = await restoreLayerAndVerify(
                    task,
                    openedSurfaceSelector,
                    depth,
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
                const discovered = await page.evaluate(discoverSafeLayerTriggersInBrowser, {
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
                      closeKey: 'Escape',
                      origTab: trig.origTab,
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
              for (const ov of initialOverlays) {
                if (exploredLayers >= maxLayersPerPage) break;
                try {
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
                } catch {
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
                    closeKey: step.closeKey ?? 'Escape',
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
              await page
                .evaluate(cleanupLayerProbeAttributesInBrowser, { clearAll: true })
                .catch(() => {});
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
