import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium, type Browser, type JSHandle, type Page } from 'playwright';
import { planFindingCrops, type CropPlanOptions } from '../../core/crops.js';
import { VIEWPORT_PRESETS } from '../../core/geometry.js';
import { normalizeReportLang, pickLang } from '../../core/i18n.js';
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
import {
  VALID_LAYER_KINDS,
  type AnalyzerOptions,
  type BoxRect,
  type FindingCropArtifact,
  type LayerKind,
  type LayerMeta,
  type LayoutFinding,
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
      summary: item.findings.map((f) => f.message).join(lang === 'en' ? '; ' : '；'),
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

let nextWatermarkShieldSeq = 0;

/**
 * Strictly self-contained browser helper (W1.2 / H5 / H6 / H7):
 * Detects fullscreen `pointer-events: none` tiled/rotated watermark overlays without mutating
 * any attribute or inline style on watermark DOM nodes (defeating anti-tamper `MutationObserver`s),
 * injects a structural-path `<style data-lrp-wm-shield="<shieldId>">` into `<head>` (and matching
 * open shadowRoots), and registers every injected `<style>` node reference under
 * `window.__lrpWmShields[args.shieldId]` for exact O(k) cleanup without a secondary DOM scan.
 */
function isolateWatermarkOverlaysInBrowser(args: {
  readonly shieldId: string;
}): { readonly isolatedCount: number } {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  if (vw < 100 || vh < 100) return { isolatedCount: 0 };

  const SKIP_TAGS = new Set([
    'HTML',
    'HEAD',
    'BODY',
    'STYLE',
    'SCRIPT',
    'LINK',
    'META',
    'NOSCRIPT',
    'TEMPLATE',
    'TITLE',
  ]);

  // Leaf/SVG-internal/table-text tags that never host fullscreen watermark overlays or shadow roots
  // (custom elements always contain '-' so they are never in this set).
  const SKIP_LEAF_STYLE_TAGS = new Set([
    'PATH',
    'G',
    'CIRCLE',
    'ELLIPSE',
    'RECT',
    'LINE',
    'POLYLINE',
    'POLYGON',
    'DEFS',
    'CLIPPATH',
    'MASK',
    'USE',
    'SYMBOL',
    'LINEARGRADIENT',
    'RADIALGRADIENT',
    'STOP',
    'TEXT',
    'TSPAN',
    'OPTION',
    'OPTGROUP',
    'COL',
    'COLGROUP',
    'BR',
    'HR',
    'WBR',
    'INPUT',
    'BUTTON',
    'A',
    'IMG',
    'LABEL',
    'TH',
    'TD',
    'TR',
    'THEAD',
    'TBODY',
    'TFOOT',
    'P',
    'H1',
    'H2',
    'H3',
    'H4',
    'H5',
    'H6',
    'LI',
    'UL',
    'OL',
    'CODE',
    'PRE',
    'B',
    'I',
    'EM',
    'STRONG',
    'SMALL',
    'TEXTAREA',
    'SELECT',
  ]);

  const WM_SEMANTIC_RE = /(watermark|water[-_]?mark|\bwm[-_]|anti[-_]?leak|水印)/i;

  const isTransparentBg = (bg: string): boolean => {
    if (!bg || bg === 'transparent' || bg === 'rgba(0, 0, 0, 0)') return true;
    const m = bg.match(
      /rgba?\(\s*[\d.]+\s*[,\s]\s*[\d.]+\s*[,\s]\s*[\d.]+(?:\s*[,/]\s*([\d.]+%?))?\s*\)/i,
    );
    if (!m) return false;
    if (m[1] === undefined) return false;
    const a = m[1].endsWith('%') ? Number.parseFloat(m[1]) / 100 : Number.parseFloat(m[1]);
    return Number.isFinite(a) && a < 0.01;
  };

  const hasRotation = (tf: string): boolean => {
    if (!tf || tf === 'none' || !tf.startsWith('matrix(')) return false;
    const nums = tf
      .slice(7, -1)
      .split(',')
      .map((v) => Number.parseFloat(v.trim()));
    return (
      nums.length === 6 &&
      nums.every((n) => Number.isFinite(n)) &&
      (Math.abs(nums[1]) > 1e-3 || Math.abs(nums[2]) > 1e-3)
    );
  };

  const hasWatermarkSemanticClue = (el: Element): boolean => {
    const checkEl = (node: Element | null): boolean => {
      if (!node) return false;
      const cls =
        typeof (node as HTMLElement).className === 'string'
          ? (node as HTMLElement).className
          : node.getAttribute('class') ?? '';
      const id = node.id ?? '';
      const aria = node.getAttribute('aria-label') ?? '';
      if (WM_SEMANTIC_RE.test(`${id} ${cls} ${aria}`)) return true;
      const attrs = node.attributes;
      for (let ai = 0; ai < attrs.length; ai++) {
        const a = attrs[ai];
        if (a.name.startsWith('data-') && WM_SEMANTIC_RE.test(`${a.name} ${a.value}`)) {
          return true;
        }
      }
      return false;
    };
    return checkEl(el) || checkEl(el.parentElement);
  };

  const buildStructuralPath = (el: Element, root: Document | ShadowRoot): string => {
    const parts: string[] = [];
    let cur: Element | null = el;
    while (cur && cur !== document.documentElement) {
      const tag = cur.tagName.toLowerCase();
      const parent: Element | null = cur.parentElement;
      if (!parent) {
        if (cur.parentNode === root && root instanceof ShadowRoot) {
          const sibs = Array.from(root.children);
          const idx = sibs.indexOf(cur) + 1;
          parts.unshift(`:host > ${tag}:nth-child(${idx})`);
        } else {
          parts.unshift(tag);
        }
        break;
      }
      const sibs = Array.from(parent.children);
      const idx = sibs.indexOf(cur) + 1;
      parts.unshift(`${tag}:nth-child(${idx})`);
      cur = parent;
    }
    if (root === document && parts.length > 0 && parts[0] !== 'html') {
      parts.unshift('html');
    }
    return parts.join(' > ');
  };

  const selectorsByRoot = new Map<Document | ShadowRoot, string[]>();
  const matchedSet = new Set<Element>();
  let totalScanned = 0;
  const MAX_SCAN = 30000;

  const scanRoot = (root: Document | ShadowRoot) => {
    const all = root.querySelectorAll('*');
    for (let i = 0; i < all.length && totalScanned < MAX_SCAN; i++) {
      const el = all[i];
      const upperTag = el.tagName.toUpperCase();
      if (SKIP_TAGS.has(upperTag)) continue;
      if (el.hasAttribute('data-spatial-redline-layer')) continue;

      if (el instanceof HTMLElement && el.shadowRoot) {
        scanRoot(el.shadowRoot);
      }

      if (SKIP_LEAF_STYLE_TAGS.has(upperTag)) continue;
      totalScanned++;

      const style = window.getComputedStyle(el);
      if (
        style.display === 'none' ||
        style.visibility === 'hidden' ||
        Number.parseFloat(style.opacity) < 0.005
      ) {
        continue;
      }
      // 1. Must be non-interactive pointer-events: none
      if (style.pointerEvents !== 'none') continue;
      // 2. Must be positioned overlay in foreground stacking (never negative z-index page background)
      if (style.position !== 'fixed' && style.position !== 'absolute') continue;
      const zVal = Number.parseInt(style.zIndex, 10);
      if (Number.isFinite(zVal) && zVal < 0) continue;
      const isForeground =
        (Number.isFinite(zVal) && zVal >= 1) ||
        ((style.zIndex === 'auto' || zVal === 0) &&
          (style.position === 'fixed' || el.previousElementSibling !== null));
      if (!isForeground) continue;

      // 3. Must cover at least 50% width AND 50% height of viewport
      const rect = el.getBoundingClientRect();
      if (rect.width < vw * 0.5 || rect.height < vh * 0.5) continue;

      // 4. Transparent background (alpha === 0; excludes modal scrims & opaque page backdrops)
      //    and zero interactive/semantic content descendants
      if (!isTransparentBg(style.backgroundColor)) continue;
      if (
        el.querySelector(
          'a, button, input, select, textarea, table, h1, h2, h3, [role="button"], [role="dialog"]',
        ) !== null
      ) {
        continue;
      }

      // 5. Watermark carrier signature (H6):
      //    (a) tiled CSS backgroundImage (e.g. AntD <Watermark> data-URL repeat div),
      //    (b) <svg> with <pattern> OR >= 6 repeated low-opacity/rotated <text> watermark nodes,
      //    (c) <canvas> with explicit watermark semantic clue (never hides arbitrary chart/guide canvas!),
      //    or (d) >= 12 low-opacity rotated repeated DOM nodes.
      const bgRepTokens = (style.backgroundRepeat || '').split(/[\s,]+/);
      const isTiledBg =
        Boolean(style.backgroundImage) &&
        style.backgroundImage !== 'none' &&
        bgRepTokens.some((tok) => tok === 'repeat' || tok === 'repeat-x' || tok === 'repeat-y');

      let isWatermarkSvg = false;
      if (!isTiledBg && upperTag === 'SVG') {
        if (el.querySelector('pattern') !== null) {
          isWatermarkSvg = true;
        } else {
          const svgTexts = el.querySelectorAll('text');
          if (svgTexts.length >= 6) {
            const svgOp = Number.parseFloat(style.opacity);
            const baseOp = Number.isFinite(svgOp) ? svgOp : 1;
            const textCounts = new Map<string, number>();
            let wmTextCount = 0;
            const cap = Math.min(svgTexts.length, 60);
            for (let ti = 0; ti < cap; ti++) {
              const tNode = svgTexts[ti];
              const ts = window.getComputedStyle(tNode);
              const tOp = Number.parseFloat(ts.opacity);
              const fillOp = Number.parseFloat(ts.fillOpacity);
              const effOp =
                baseOp *
                (Number.isFinite(tOp) ? tOp : 1) *
                (Number.isFinite(fillOp) ? fillOp : 1);
              const attrTf = tNode.getAttribute('transform') ?? '';
              const isRotated = hasRotation(ts.transform) || /rotate\s*\(/i.test(attrTf);
              if (effOp <= 0.35 || isRotated) {
                wmTextCount++;
                const txt = (tNode.textContent ?? '').replace(/\s+/g, ' ').trim();
                if (txt) {
                  textCounts.set(txt, (textCounts.get(txt) ?? 0) + 1);
                }
              }
            }
            let maxRepeat = 0;
            for (const c of textCounts.values()) {
              if (c > maxRepeat) maxRepeat = c;
            }
            if (wmTextCount >= 6 && maxRepeat >= 4) {
              isWatermarkSvg = true;
            }
          }
        }
      }

      const isWatermarkCanvas =
        !isTiledBg &&
        upperTag === 'CANVAS' &&
        Number.isFinite(zVal) &&
        zVal >= 10 &&
        hasWatermarkSemanticClue(el);

      let isRotatedTextGrid = false;
      if (
        !isTiledBg &&
        !isWatermarkSvg &&
        !isWatermarkCanvas &&
        upperTag !== 'SVG' &&
        el.childElementCount >= 4
      ) {
        const containerOp = Number.parseFloat(style.opacity);
        const candidates = el.querySelectorAll('*');
        let rotatedLowOpCount = 0;
        const textCounts = new Map<string, number>();
        const limit = Math.min(candidates.length, 60);
        for (let ci = 0; ci < limit; ci++) {
          const ch = candidates[ci];
          if (ch.namespaceURI === 'http://www.w3.org/2000/svg') continue;
          if (ch.childElementCount > 0) continue;
          const txt = (ch.textContent ?? '').replace(/\s+/g, ' ').trim();
          if (!txt) continue;
          const cs = window.getComputedStyle(ch);
          const chOp = Number.parseFloat(cs.opacity);
          const effOp =
            (Number.isFinite(containerOp) ? containerOp : 1) *
            (Number.isFinite(chOp) ? chOp : 1);
          if (cs.pointerEvents === 'none' && effOp <= 0.3 && hasRotation(cs.transform)) {
            rotatedLowOpCount++;
            const nextCnt = (textCounts.get(txt) ?? 0) + 1;
            textCounts.set(txt, nextCnt);
            if (rotatedLowOpCount >= 12 && nextCnt >= 4) {
              isRotatedTextGrid = true;
              break;
            }
          }
        }
      }

      if (!isTiledBg && !isWatermarkSvg && !isWatermarkCanvas && !isRotatedTextGrid) continue;
      if (matchedSet.has(el)) continue;

      const selector = buildStructuralPath(el, root);
      if (!selector) continue;
      matchedSet.add(el);
      const list = selectorsByRoot.get(root) ?? [];
      list.push(selector);
      selectorsByRoot.set(root, list);
    }
  };

  scanRoot(document);

  const injectedStyles: HTMLStyleElement[] = [];
  const win = window as unknown as {
    __lrpWmShields?: Record<string, HTMLStyleElement[]>;
  };
  let isolatedCount = 0;
  try {
    for (const [root, selectors] of selectorsByRoot) {
      if (selectors.length === 0) continue;
      if (!win.__lrpWmShields) win.__lrpWmShields = {};
      if (!win.__lrpWmShields[args.shieldId]) {
        win.__lrpWmShields[args.shieldId] = injectedStyles;
      }
      const styleEl = document.createElement('style');
      styleEl.setAttribute('data-lrp-wm-shield', args.shieldId);
      styleEl.textContent = `${selectors.join(',\n')} {\n  opacity: 0 !important;\n  visibility: hidden !important;\n  background-image: none !important;\n}`;
      if (root === document) {
        (document.head ?? document.documentElement).appendChild(styleEl);
      } else {
        root.appendChild(styleEl);
      }
      injectedStyles.push(styleEl);
      isolatedCount += selectors.length;
    }
  } catch (err) {
    for (const styleEl of injectedStyles) {
      if (styleEl && styleEl.parentNode) {
        styleEl.remove();
      }
    }
    if (win.__lrpWmShields) {
      delete win.__lrpWmShields[args.shieldId];
    }
    throw err;
  }

  return { isolatedCount };
}

/**
 * Strictly self-contained browser helper (W1.2 / H5 / H7):
 * Removes ONLY the exact `<style>` node references registered for `args.shieldId`
 * (zero DOM tree rescan, handles arbitrarily deep shadowRoots past 5000 nodes,
 * and never deletes any pre-existing page `<style>` elements).
 */
function restoreWatermarkOverlaysInBrowser(args: { readonly shieldId: string }): void {
  const win = window as unknown as {
    __lrpWmShields?: Record<string, HTMLStyleElement[]>;
  };
  const styles = win.__lrpWmShields?.[args.shieldId];
  if (Array.isArray(styles)) {
    for (const styleEl of styles) {
      if (styleEl && styleEl.parentNode) {
        styleEl.remove();
      }
    }
    delete win.__lrpWmShields![args.shieldId];
  }
}

let nextLayerPixelShieldSeq = 0;

interface ScrimCandidate {
  mask: Element;
  pseudo?: string;
  bounds?: DOMRect;
}

interface LayerPixelIsolationPlan {
  readonly knownSurfaceSelectors: readonly string[];
  readonly currentSurfaceSelector?: string;
}

/**
 * Strictly self-contained browser helper:
 * hides only known overlay surfaces that are outside the current layer ancestry for optical
 * screenshot capture. It uses structural selectors in a temporary stylesheet so existing DOM
 * attributes and inline styles remain untouched.
 */
async function isolateOtherOverlaySurfacesInBrowser(args: {
  readonly shieldId: string;
  readonly probes: readonly Pick<VisualAtom, 'selector' | 'rect'>[];
  readonly knownSurfaceSelectors: readonly string[];
  readonly currentSurfaceSelector?: string;
}): Promise<'none' | 'isolated' | 'backdrop' | 'layer-isolation-failed'> {
  const currentSurface = args.currentSurfaceSelector
    ? document.querySelector<HTMLElement>(args.currentSurfaceSelector)
    : null;
  if (args.currentSurfaceSelector && !currentSurface) return 'layer-isolation-failed';
  const SKIP_TAGS = new Set(['HTML', 'HEAD', 'BODY']);

  const buildStructuralPath = (el: Element): string => {
    const parts: string[] = [];
    let current: Element | null = el;
    while (current && current !== document.documentElement) {
      const parent: Element | null = current.parentElement;
      const tag = current.tagName.toLowerCase();
      if (!parent) {
        parts.unshift(tag);
        break;
      }
      const siblings = Array.from(parent.children);
      const index = siblings.indexOf(current) + 1;
      parts.unshift(`${tag}:nth-child(${index})`);
      current = parent;
    }
    if (parts.length > 0 && parts[0] !== 'html') {
      parts.unshift('html');
    }
    return parts.join(' > ');
  };

  const targets = new Set<Element>();
  for (const selector of args.knownSurfaceSelectors) {
    if (!selector || typeof selector !== 'string') continue;
    let matched: NodeListOf<Element>;
    try {
      matched = document.querySelectorAll(selector);
    } catch {
      continue;
    }
    for (const element of matched) {
      if (SKIP_TAGS.has(element.tagName)) continue;
      if (currentSurface && (element === currentSurface || element.contains(currentSurface))) {
        continue;
      }
      // Hiding a shell cannot remove a sibling, ancestor or native ::backdrop.
      if (element.getAttribute('data-lrp-overlay-shell') === 'backdrop') return 'backdrop';
      targets.add(element);
    }
  }

  // A shared portal can host surfaces on both sides of the same scrim. Compare
  // actual paint order at this frame's controls, including native top-layer content.
  const masks = (window as Window & { __lrpScrims?: ScrimCandidate[] }).__lrpScrims;
  if (masks?.length) {
    if (masks.length > 32) return 'backdrop';
    const remaining = masks.filter(({ mask, pseudo }) => {
      if (!mask.isConnected) return false;
      const style = getComputedStyle(mask, pseudo);
      if (style.visibility === 'hidden' || style.opacity === '0') return false;
      const shell = mask.closest('[data-lrp-overlay-shell]');
      return !shell || !targets.has(shell);
    }).map(({ mask, pseudo, bounds }) => ({ mask, pseudo, bounds: bounds ?? mask.getBoundingClientRect() }));
    if (remaining.length && args.probes.length > 64) return 'backdrop';
    // Chromium reports both a pseudo-box and its host as the same element.
    // For the synchronous hit test, exclude a competing host box and enable
    // click-through scrims. Restore normal hit testing before any screenshot.
    const rules: string[] = [];
    const paintedHosts = new Set(remaining.filter(item => !item.pseudo).map(item => item.mask));
    for (const { mask, pseudo } of remaining) {
      if (!pseudo) continue;
      const path = buildStructuralPath(mask);
      const box = mask.getBoundingClientRect();
      const competingHost = !paintedHosts.has(mask) && getComputedStyle(mask).pointerEvents !== 'none' &&
          args.probes.some(({ rect }) => rect.midX >= box.left && rect.midX < box.right &&
            rect.midY >= box.top && rect.midY < box.bottom);
      if (competingHost) {
        rules.push(`${path} { pointer-events: none !important; }`,
          `${path} > * { pointer-events: auto !important; }`);
      }
      if (competingHost || getComputedStyle(mask, pseudo).pointerEvents === 'none') {
        rules.push(`${path}${pseudo} { pointer-events: auto !important; }`);
      }
    }
    const probeStyle = rules.length ? document.createElement('style') : null;
    try {
      if (probeStyle) {
        probeStyle.textContent = rules.join('\n');
        (document.head ?? document.documentElement).appendChild(probeStyle);
        if (remaining.some(({ mask, pseudo }) => pseudo &&
          getComputedStyle(mask, pseudo).pointerEvents === 'none')) return 'backdrop';
      }
      for (const { selector, rect } of args.probes) {
        const overlapping = remaining.filter(({ bounds: r }) =>
          r.right > rect.left && r.left < rect.right && r.bottom > rect.top && r.top < rect.bottom);
        if (!overlapping.length) continue;
        const stack = document.elementsFromPoint(rect.midX, rect.midY);
        // Missing hits (including pointer-events:none), partial coverage and
        // ambiguous selectors cannot establish that the pixels are unobscured.
        if (stack.length > 256) return 'backdrop';
        const hits = stack.filter(node => node.matches(selector));
        if (hits.length !== 1) return 'backdrop';
        const controlIndex = stack.indexOf(hits[0]);
        for (const { mask, pseudo } of overlapping) {
          // Chromium returns the originating element at the pseudo-box's paint
          // position, even for display:contents or a descendant control.
          if (!pseudo && mask.contains(hits[0])) continue;
          // A missing mask has index -1 and also fails closed.
          if (stack.indexOf(mask) < controlIndex) return 'backdrop';
        }
      }
    } finally {
      probeStyle?.remove();
    }
  }

  if (targets.size === 0) return 'none';

  const selectors = Array.from(targets, buildStructuralPath).filter(Boolean);
  const win = window as unknown as {
    __lrpLayerPixelShields?: Record<string, HTMLStyleElement[]>;
  };
  const injectedStyles: HTMLStyleElement[] = [];
  try {
    if (!win.__lrpLayerPixelShields) win.__lrpLayerPixelShields = {};
    win.__lrpLayerPixelShields[args.shieldId] = injectedStyles;
    const styleEl = document.createElement('style');
    styleEl.setAttribute('data-lrp-layer-pixel-shield', args.shieldId);
    styleEl.textContent = `${selectors.join(',\n')} {
  visibility: hidden !important;
  opacity: 0 !important;
  pointer-events: none !important;
}`;
    (document.head ?? document.documentElement).appendChild(styleEl);
    injectedStyles.push(styleEl);
  } catch (err) {
    for (const styleEl of injectedStyles) {
      styleEl.remove();
    }
    if (win.__lrpLayerPixelShields) {
      delete win.__lrpLayerPixelShields[args.shieldId];
    }
    throw err;
  }

  // CSP can reject a connected style without throwing. Opacity also covers descendants
  // that explicitly override inherited visibility.
  await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
  for (const target of targets) {
    const style = getComputedStyle(target);
    if (style.visibility !== 'hidden' || style.opacity !== '0') return 'layer-isolation-failed';
  }
  return 'isolated';
}

/**
 * Strictly self-contained browser helper:
 * removes only the exact temporary stylesheet registered for a layer pixel shield.
 */
function restoreOtherOverlaySurfacesInBrowser(args: { readonly shieldId: string }): void {
  const win = window as unknown as {
    __lrpLayerPixelShields?: Record<string, HTMLStyleElement[]>;
  };
  const styles = win.__lrpLayerPixelShields?.[args.shieldId];
  if (!Array.isArray(styles)) return;
  for (const styleEl of styles) {
    if (styleEl && styleEl.parentNode) {
      styleEl.remove();
    }
  }
  delete win.__lrpLayerPixelShields![args.shieldId];
}

async function restoreLayerPixelShieldBestEffort(
  page: Page,
  shieldId: string,
): Promise<void> {
  let primaryRestoreFailed = false;
  try {
    await page.evaluate(restoreOtherOverlaySurfacesInBrowser, { shieldId });
  } catch {
    primaryRestoreFailed = true;
  }

  if (primaryRestoreFailed) {
    await page
      .locator('style[data-lrp-layer-pixel-shield]')
      .evaluateAll((styles, targetShieldId) => {
        const win = window as unknown as {
          __lrpLayerPixelShields?: Record<string, HTMLStyleElement[]>;
        };
        for (const styleEl of styles) {
          if (styleEl.getAttribute('data-lrp-layer-pixel-shield') === targetShieldId) {
            styleEl.remove();
          }
        }
        if (win.__lrpLayerPixelShields) {
          delete win.__lrpLayerPixelShields[targetShieldId];
        }
      }, shieldId)
      .catch(() => {});
  }
}

async function captureDecodedForOpticalIfNeeded(
  page: Page,
  atoms: readonly VisualAtom[],
  viewportWidth: number,
  checkPillOptical: boolean,
  isolateWatermarks = true,
  layerPixelIsolation?: LayerPixelIsolationPlan,
): Promise<{
  decodedScreenshot?: PixelImage;
  scaleFactor: number;
  watermarksIsolated: number;
  opticalSkipReason?: PageScanResult['opticalSkipReason'];
}> {
  if (!checkPillOptical) return { scaleFactor: 1, watermarksIsolated: 0 };
  const candidates = atoms.filter(
    (a) =>
      a.isPillCandidate ||
      (a.kind === 'card' && a.hasDistinctSurface === true) ||
      (a.kind === 'control' &&
        (a.subKind === 'button' ||
          a.subKind === 'pill' ||
          a.subKind === 'segmented' ||
          a.subKind === 'field' ||
          a.subKind === 'nav-link')),
  );
  if (!candidates.length) return { scaleFactor: 1, watermarksIsolated: 0 };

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
      const outcome = await page.evaluate(isolateOtherOverlaySurfacesInBrowser, {
        shieldId: layerShieldId,
        probes: candidates.slice(0, 65).map(({ selector, rect }) => ({ selector, rect })),
        knownSurfaceSelectors: layerPixelIsolation.knownSurfaceSelectors,
        currentSurfaceSelector: layerPixelIsolation.currentSurfaceSelector,
      }).catch(() => 'layer-isolation-failed' as const);
      layerShieldNeedsCleanup = outcome !== 'none' && outcome !== 'backdrop';
      if (outcome === 'backdrop' || outcome === 'layer-isolation-failed') {
        return { scaleFactor: 1, watermarksIsolated, opticalSkipReason: outcome };
      }
    }
    const rawPng = await page.screenshot({ type: 'png' });
    const decodedScreenshot = decodePng(rawPng);
    const scaleFactor = viewportWidth > 0 ? decodedScreenshot.width / viewportWidth : 1;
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
  const { decodedScreenshot, scaleFactor, watermarksIsolated } =
    await captureDecodedForOpticalIfNeeded(
      page,
      extracted.atoms,
      extracted.viewport.width,
      checkPillOptical,
      isolateWatermarks,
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

interface DiscoveredInitialOverlay {
  readonly selector: string;
  readonly surfaceRect: BoxRect;
  readonly zIndex?: number;
  readonly kind: LayerKind;
  readonly label: string;
}

interface DiscoveredLayerTrigger {
  readonly clickSelector: string;
  readonly displaySelector: string;
  readonly visitKey: string;
  readonly label: string;
  readonly kind: LayerKind;
  readonly triggerRect: BoxRect;
}

interface LocatedLayerSurface {
  readonly found: boolean;
  readonly surfaceSelector?: string;
  readonly surfaceRect?: BoxRect;
  readonly triggerRect?: BoxRect;
  readonly zIndex?: number;
  readonly detectedKind?: LayerKind;
  readonly alignedWithTriggerItem?: boolean;
}

/**
 * Self-contained browser helper: discovers overlays that are ALREADY visible on initial page load
 * (`dialog`, `drawer`, `listbox`, `menu`) so they are scanned as isolated layers while `base` stays clean.
 */
function discoverInitialVisibleOverlaysInBrowser(args: {
  readonly maxOverlays: number;
  readonly recheck?: DiscoveredInitialOverlay;
}): DiscoveredInitialOverlay[] {
  const round2 = (n: number) => Math.round(n * 100) / 100;

  const OVERLAY_SEL = [
    'dialog[open]:not([data-toast-item])',
    // A native popover may just be the portal for a semantic popup list.
    '[popover]:popover-open:not(:has([role="menu"], [role="listbox"]))',
    '[role="dialog"]:not([data-toast-item])', '[role="alertdialog"]:not([data-toast-item])',
    '[data-drawer-stack-layer="true"]', '[role="listbox"]', '[role="menu"]',
  ].join(', ');

  const inTopLayer = (node: HTMLElement) => node.matches(':modal, :popover-open');
  const clippingParent = (node: HTMLElement): HTMLElement | null => {
    if (inTopLayer(node)) return null;
    const pos = window.getComputedStyle(node).position;
    // Chromium resolves the containing block, including transformed fixed ancestors.
    // Intervening DOM parents can affect opacity but cannot clip out-of-flow boxes.
    return pos === 'fixed' || pos === 'absolute'
      ? node.offsetParent as HTMLElement | null
      : node.parentElement;
  };

  const visible = Array.from(
    document.querySelectorAll<HTMLElement>(args.recheck?.selector ?? OVERLAY_SEL),
  )
    .filter((el) => {
      if (el.hidden || el.getAttribute('aria-hidden') === 'true') return false;
      if (el.closest('[hidden], [aria-hidden="true"], [data-layout-ignore]')) return false;
      const s = window.getComputedStyle(el);
      if (s.display === 'none' || s.visibility === 'hidden') return false;
      let opacity = 1;
      for (let node: HTMLElement | null = el; node; node = node.parentElement) {
        opacity *= Number.parseFloat(window.getComputedStyle(node).opacity);
        if (opacity < 0.05) return false;
        if (inTopLayer(node)) break;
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
    if (role === 'dialog' || role === 'alertdialog' || el.tagName === 'DIALOG') return 'dialog';
    return 'popover';
  };

  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const intersectsViewport = (left: number, top: number, right: number, bottom: number): boolean =>
    Math.min(right, vw) > Math.max(left, 0) && Math.min(bottom, vh) > Math.max(top, 0);
  const isTransparentBg = (bg: string): boolean => {
    if (!bg || bg === 'transparent' || bg === 'rgba(0, 0, 0, 0)') return true;
    const m = bg.match(
      /rgba?\(\s*[\d.]+\s*[,\s]\s*[\d.]+\s*[,\s]\s*[\d.]+(?:\s*[,/]\s*([\d.]+%?))?\s*\)/i,
    );
    if (!m || m[1] === undefined) return false;
    const a = m[1].endsWith('%') ? Number.parseFloat(m[1]) / 100 : Number.parseFloat(m[1]);
    return Number.isFinite(a) && a < 0.02;
  };
  const hasVisualChrome = (node: HTMLElement): boolean => {
    const ns = window.getComputedStyle(node);
    const hasBorder =
      ((Number.parseFloat(ns.borderTopWidth) || 0) >= 0.5 && ns.borderTopStyle !== 'none') ||
      ((Number.parseFloat(ns.borderBottomWidth) || 0) >= 0.5 && ns.borderBottomStyle !== 'none') ||
      ((Number.parseFloat(ns.borderLeftWidth) || 0) >= 0.5 && ns.borderLeftStyle !== 'none') ||
      ((Number.parseFloat(ns.borderRightWidth) || 0) >= 0.5 && ns.borderRightStyle !== 'none');
    const hasShadow = ns.boxShadow !== 'none' && ns.boxShadow.length > 4;
    return !isTransparentBg(ns.backgroundColor) || hasBorder || hasShadow;
  };
  const resolveVisibleSurface = (
    el: HTMLElement,
    findPopupShell: boolean,
  ): { surfaceEl: HTMLElement; rect: BoxRect } | null => {
    let surfaceEl = el;
    if (findPopupShell) {
      const STOP_TAGS = new Set([
        'BODY',
        'HTML',
        'MAIN',
        'SECTION',
        'ARTICLE',
        'FORM',
        'ASIDE',
        'NAV',
        'HEADER',
        'FOOTER',
        'TABLE',
        'UL',
        'OL',
      ]);
      let child = el;
      let anc = el.parentElement;
      let depth = 0;
      while (anc && depth < 4) {
        depth++;
        // Never replace a positioned surface with an unrelated outer scroll box.
        const pos = window.getComputedStyle(child).position;
        if (pos === 'fixed' || pos === 'absolute' || inTopLayer(child)) break;
        if (STOP_TAGS.has(anc.tagName)) break;
        if (anc.matches('[role="dialog"], [role="alertdialog"], dialog[open]')) break;
        const pr = anc.getBoundingClientRect();
        if (pr.width < 16 || pr.height < 16) break;
        if (pr.width >= vw * 0.92 && pr.height >= vh * 0.92) break;
        if (anc.querySelector('main, nav, header, footer, table, [role="tablist"]')) break;
        const ps = window.getComputedStyle(anc);
        const curR = surfaceEl.getBoundingClientRect();
        const clipsY =
          /(auto|scroll|hidden|clip)/.test(ps.overflowY) && pr.height < curR.height - 2;
        const clipsX =
          /(auto|scroll|hidden|clip)/.test(ps.overflowX) && pr.width < curR.width - 2;
        const tightWidth = pr.width <= Math.max(curR.width + 64, curR.width * 1.35);
        if ((clipsY || clipsX) && tightWidth) {
          surfaceEl = anc;
          if (hasVisualChrome(anc)) break;
        } else if (
          !hasVisualChrome(surfaceEl) &&
          hasVisualChrome(anc) &&
          tightWidth &&
          pr.width >= curR.width - 2 &&
          pr.height <= curR.height + 100
        ) {
          const parentPos = anc.parentElement
            ? window.getComputedStyle(anc.parentElement).position
            : '';
          const isFloating =
            ps.position === 'fixed' ||
            ps.position === 'absolute' ||
            parentPos === 'fixed' ||
            parentPos === 'absolute' ||
            anc.hasAttribute('data-floating-popup') ||
            anc.hasAttribute('data-radix-popper-content-wrapper') ||
            anc.hasAttribute('data-popup-open') ||
            anc.hasAttribute('data-open');
          if (isFloating) {
            surfaceEl = anc;
            break;
          }
        }
        child = anc;
        anc = anc.parentElement;
      }
    }
    const baseR = surfaceEl.getBoundingClientRect();
    let visL = baseR.left;
    let visT = baseR.top;
    let visR = baseR.right;
    let visB = baseR.bottom;
    let clipAnc = clippingParent(surfaceEl);
    while (clipAnc && clipAnc !== document.body && clipAnc !== document.documentElement) {
      const cs = window.getComputedStyle(clipAnc);
      const clipsX = /(auto|scroll|hidden|clip)/.test(cs.overflowX);
      const clipsY = /(auto|scroll|hidden|clip)/.test(cs.overflowY);
      if ((clipsX || clipsY) && cs.display !== 'contents' && cs.display !== 'inline') {
        // Overflow clips at the client box. A border can be visible even when
        // the entire scrollport has collapsed. Keep the bounds in viewport units.
        const cr = clipAnc.getBoundingClientRect();
        if (clipsX) {
          const scale = cr.width / (clipAnc.offsetWidth || 1);
          const left = cr.left + clipAnc.clientLeft * scale;
          visL = Math.max(visL, left);
          visR = Math.min(visR, left + clipAnc.clientWidth * scale);
        }
        if (clipsY) {
          const scale = cr.height / (clipAnc.offsetHeight || 1);
          const top = cr.top + clipAnc.clientTop * scale;
          visT = Math.max(visT, top);
          visB = Math.min(visB, top + clipAnc.clientHeight * scale);
        }
      }
      clipAnc = clippingParent(clipAnc);
    }
    // Test viewport intersection without clamping the measurement: the overhanging
    // edges are exactly what the core viewport-overflow rule needs.
    if (intersectsViewport(visL, visT, visR, visB)) {
      const w = visR - visL;
      const h = visB - visT;
      return {
        surfaceEl,
        rect: {
          left: round2(visL),
          top: round2(visT),
          right: round2(visR),
          bottom: round2(visB),
          width: round2(w),
          height: round2(h),
          midX: round2(visL + w / 2),
          midY: round2(visT + h / 2),
        },
      };
    }
    return null;
  };
  if (args.recheck) {
    const current = visible[0] && resolveVisibleSurface(visible[0], false);
    return current ? [{ ...args.recheck, surfaceRect: current.rect }] : [];
  }

  // An ARIA role alone doesn't distinguish a popup from a permanent list.
  const expandedIds = new Set<string>();
  const expandedLabels = new Set<string>();
  for (const trigger of document.querySelectorAll('[aria-expanded="true"]')) {
    for (const id of (trigger.getAttribute('aria-controls') ?? '').split(/\s+/)) {
      if (id) expandedIds.add(id);
    }
    // ARIA true is a menu hint only for an already expanded, labelled surface.
    // It never grants permission to click the trigger during exploration.
    if (trigger.id && trigger.matches(
      '[aria-haspopup="menu"], [aria-haspopup="true"], [aria-haspopup="listbox"], [role="combobox"]',
    )) {
      expandedLabels.add(trigger.id);
    }
  }
  const popupContext = [
    '[popover]:popover-open', '[data-state="open"]', '[data-popup-open="true"]',
    '[data-floating-popup="true"]', '[data-radix-popper-content-wrapper]',
    '[role="dialog"]', '[role="alertdialog"]', '[data-drawer-stack-layer="true"]',
  ].join(', ');
  const isPopupList = (el: HTMLElement): boolean => {
    // Walk through structural portal wrappers, but don't inherit positioning from
    // a page landmark. An expanded trigger can label either the list or its shell.
    let positioned = false;
    let positionedSubmenu = false;
    for (let node: HTMLElement | null = el; node && node !== document.body; node = node.parentElement) {
      if (expandedIds.has(node.id) || node.matches(popupContext)) return true;
      const labels = node.getAttribute('aria-labelledby');
      if (labels && labels.split(/\s+/).some(id => expandedLabels.has(id))) return true;
      if (node.matches('nav, [role="navigation"]')) {
        // Positioning alone on a navigation's main list is common. A submenu
        // positioned inside a menu item is independent of the navigation bar.
        return positionedSubmenu;
      }
      if (positioned && node.matches('[role="menubar"], [role="menuitem"], [role="menu"]')) {
        positionedSubmenu = true;
      }
      if (node.matches('aside, main, header, footer, [role="complementary"]')) break;
      const pos = window.getComputedStyle(node).position;
      if (pos === 'fixed' || pos === 'absolute') positioned = true;
    }
    if (positioned) return true;
    // Preserve independent padding checks for standalone command groups in an
    // in-flow aside. Fixed sidebars and navigation links stay in the page.
    const parent = el.parentElement;
    return Boolean(
      parent?.matches('aside, [role="complementary"]') &&
      window.getComputedStyle(parent).position === 'static' &&
      el.querySelector(':scope > [role="menuitem"]') &&
      !el.querySelector('a[href], [aria-current], [role="link"]'),
    );
  };
  const paintsBackground = (style: CSSStyleDeclaration): boolean => {
    if (!isTransparentBg(style.backgroundColor)) return true;
    const image = style.backgroundImage;
    if (/^none(?:,\s*none)*$/.test(image)) return false;
    // Only accept a single gradient with proven zero-alpha stops. The general
    // background tolerance would also accept faint but visible colors.
    const gradient = image.match(/^(?:repeating-)?(?:linear|radial|conic)-gradient\((.*)\)$/);
    if (!gradient) return true;
    let stops = 0;
    const geometry = gradient[1].replace(/rgba\(\d+, \d+, \d+, 0\)/g, () => {
      stops++;
      return ' ';
    });
    // Computed directions, shapes, positions and hints may remain. Any other
    // color, nested function or additional image layer is still a possible mask.
    return stops < 2 || geometry.split(/[\s,]+/).some(token => token &&
      !/^(?:to|from|at|left|right|top|bottom|center|circle|ellipse|(?:closest|farthest)-(?:side|corner))$/.test(token) &&
      !/^[+-]?\d+(?:\.\d+)?(?:%|px|deg|rad|grad|turn)?$/.test(token));
  };
  // Pseudo-elements have no DOMRect. Only infer coverage from a generated,
  // untransformed fixed box with resolved pixel dimensions and offsets.
  const scrims: ScrimCandidate[] = [];
  (window as Window & { __lrpScrims?: ScrimCandidate[] }).__lrpScrims = scrims;
  const checkedPseudoHosts = new WeakSet<Element>();
  const collectPseudoBackdrops = (host: Element): void => {
    if (checkedPseudoHosts.has(host) || scrims.length > 32) return;
    checkedPseudoHosts.add(host);
    for (const pseudo of ['::before', '::after']) {
      const s = getComputedStyle(host, pseudo);
      if (s.content === 'none' || s.content === 'normal' || s.display === 'none' ||
          s.position !== 'fixed' || s.visibility !== 'visible' || s.opacity === '0' ||
          s.transform !== 'none' || s.translate !== 'none' || s.scale !== 'none' ||
          !paintsBackground(s)) continue;
      const px = (value: string) => value.endsWith('px') ? Number.parseFloat(value) : NaN;
      const x = px(s.left) + px(s.marginLeft);
      const y = px(s.top) + px(s.marginTop);
      const bounds = new DOMRect(x, y, px(s.width), px(s.height));
      if (Math.min(bounds.right, vw) - Math.max(x, 0) >= vw * 0.85 &&
          Math.min(bounds.bottom, vh) - Math.max(y, 0) >= vh * 0.85 &&
          (getComputedStyle(host).display === 'contents' || host.checkVisibility({ opacityProperty: true }))) {
        scrims.push({ mask: host, pseudo, bounds });
      }
    }
  };
  const isBackdrop = (node: Element): boolean => {
    const style = getComputedStyle(node);
    if ((style.position !== 'fixed' && style.position !== 'absolute') ||
        style.visibility !== 'visible' || style.opacity === '0' ||
        // Gradients and other image layers paint independently of background-color.
        !paintsBackground(style)) return false;
    const r = node.getBoundingClientRect();
    return Math.min(r.right, vw) - Math.max(r.left, 0) >= vw * 0.85 &&
      Math.min(r.bottom, vh) - Math.max(r.top, 0) >= vh * 0.85;
  };
  // Do not mutate candidates: a tiled watermark may watch its own attributes.
  const checkedHosts = new WeakSet<Element>();
  const hasBackdrop = (surface: HTMLElement): boolean => {
    let parent = surface.parentElement;
    for (let depth = 0; parent && depth < 3; depth++, parent = parent.parentElement) {
      if (parent.childElementCount > 256) return true;
      if (!checkedHosts.has(parent)) {
        checkedHosts.add(parent);
        collectPseudoBackdrops(parent);
        for (const child of parent.children) {
          if (scrims.length > 32) break;
          if (child.matches(OVERLAY_SEL)) continue;
          collectPseudoBackdrops(child);
          if (isBackdrop(child)) scrims.push({ mask: child });
        }
      }
      if (parent === document.body || parent === document.documentElement) break;
      if (isBackdrop(parent)) return true;
    }
    return false;
  };

  document
    .querySelectorAll('[data-lrp-initial-overlay-idx], [data-lrp-overlay-shell], [data-lrp-inline-list]')
    .forEach((node) => {
      node.removeAttribute('data-lrp-initial-overlay-idx');
      node.removeAttribute('data-lrp-overlay-shell');
      node.removeAttribute('data-lrp-inline-list');
    });

  const out: DiscoveredInitialOverlay[] = [];
  const seenSurfaceEls = new Set<Element>();
  let markerIdx = 0;
  for (let i = 0; i < visible.length; i++) {
    const el = visible[i];
    const kind = inferKind(el);
    const inline = (kind === 'menu' || kind === 'dropdown') && !isPopupList(el);
    const resolvedSurf = resolveVisibleSurface(
      el, !inline && (kind === 'dropdown' || kind === 'menu' || kind === 'popover'),
    );
    if (!resolvedSurf) continue;
    if (inline) {
      el.setAttribute('data-lrp-inline-list', '1');
      continue;
    }
    if (seenSurfaceEls.has(resolvedSurf.surfaceEl)) continue;
    seenSurfaceEls.add(resolvedSurf.surfaceEl);
    // Mark every resolved initial overlay shell (even non-role outer wrappers) so base-layer and
    // parent-layer extraction with `excludeOverlays: true` strictly prunes it for disjoint layers.
    // Keep risk on every shell, including those beyond the analysis budget.
    const backdrop = hasBackdrop(resolvedSurf.surfaceEl) ||
      el.matches(':modal') || el.getAttribute('aria-modal') === 'true';
    resolvedSurf.surfaceEl.setAttribute('data-lrp-overlay-shell', backdrop ? 'backdrop' : '1');
    if (out.length >= args.maxOverlays) continue;
    const idx = markerIdx++;
    resolvedSurf.surfaceEl.setAttribute('data-lrp-initial-overlay-idx', String(idx));
    const ariaLabel = (el.getAttribute('aria-label') ?? '').trim();
    const labelledBy = (el.getAttribute('aria-labelledby') ?? '').trim();
    const labelledText = labelledBy
      ? (document.getElementById(labelledBy.split(/\s+/)[0])?.textContent ?? '').replace(/\s+/g, ' ').trim()
      : '';
    const headingText = (el.querySelector('h1, h2, h3, [role="heading"]')?.textContent ?? '')
      .replace(/\s+/g, ' ')
      .trim();
    const label = (ariaLabel || labelledText || headingText || kind).slice(0, 40);
    const parsedZ = Number.parseInt(window.getComputedStyle(resolvedSurf.surfaceEl).zIndex, 10);
    const parentZ = resolvedSurf.surfaceEl.parentElement
      ? Number.parseInt(window.getComputedStyle(resolvedSurf.surfaceEl.parentElement).zIndex, 10)
      : Number.NaN;
    const effectiveZ = Number.isFinite(parsedZ)
      ? parsedZ
      : Number.isFinite(parentZ)
        ? parentZ
        : undefined;
    out.push({
      selector: `[data-lrp-initial-overlay-idx="${idx}"]`,
      surfaceRect: resolvedSurf.rect,
      zIndex: effectiveZ,
      kind,
      label,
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
    if (haspopup === 'true') continue;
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
    const normalizedVisitSelector = displaySelector
      .replace(/:r[0-9a-z]+:/gi, ':r<id>:')
      .replace(/(^|[-_:#])([a-z0-9]{7,12})(?=$|[-_:.#[\]])/gi, (full, sep, token) =>
        (/[a-z]/i.test(token) && /\d/.test(token)) ||
        (token.length >= 8 && /^[a-z]+$/.test(token) && /[bcdfghjklmnpqrstvwxz]{4,}/.test(token))
          ? `${sep}<dyn-id>`
          : full,
      );
    const label = (ariaLabel || text || el.getAttribute('placeholder') || el.tagName.toLowerCase()).slice(0, 40);
    const visitKey = `${normalizedVisitSelector}::${label}`;
    if (visitedSet.has(visitKey)) continue;

    const uid = `${args.uidPrefix}-${out.length}`;
    el.setAttribute('data-lrp-trigger-uid', uid);

    // W1.1 / H1: Climb from borderless inner trigger (e.g. `<input role="combobox">`) to its visual shell,
    // aligned with `dom-extractor.ts`: requires 1 <= visibleInputs <= 4, borderless inputs, same visual row,
    // no block content or wide action buttons, and no 520px cap on single-input form selects.
    const resolveVisualTriggerRect = (trigEl: HTMLElement): DOMRect => {
      const r = trigEl.getBoundingClientRect();
      const st = window.getComputedStyle(trigEl);
      const isTransparent = (bg: string): boolean => {
        if (!bg || bg === 'transparent' || bg === 'rgba(0, 0, 0, 0)') return true;
        const m = bg.match(
          /rgba?\(\s*[\d.]+\s*[,\s]\s*[\d.]+\s*[,\s]\s*[\d.]+(?:\s*[,/]\s*([\d.]+%?))?\s*\)/i,
        );
        if (!m || m[1] === undefined) return false;
        const a = m[1].endsWith('%') ? Number.parseFloat(m[1]) / 100 : Number.parseFloat(m[1]);
        return Number.isFinite(a) && a < 0.02;
      };
      const hasBorder =
        (Number.parseFloat(st.borderTopWidth) || 0) >= 0.5 &&
        (Number.parseFloat(st.borderBottomWidth) || 0) >= 0.5 &&
        st.borderTopStyle !== 'none' &&
        st.borderBottomStyle !== 'none';
      const hasBg = !isTransparent(st.backgroundColor);
      const isEmbeddedCompactListboxTrigger =
        trigEl.tagName === 'BUTTON' &&
        r.width <= 32 &&
        (trigEl.getAttribute('aria-haspopup') ?? '').toLowerCase() === 'listbox';
      if (
        hasBorder ||
        hasBg ||
        (trigEl.tagName !== 'INPUT' &&
          trigEl.getAttribute('role') !== 'combobox' &&
          !isEmbeddedCompactListboxTrigger)
      ) {
        return r;
      }
      let anc = trigEl.parentElement;
      let depth = 0;
      while (anc && anc !== document.body && anc !== document.documentElement && depth < 3) {
        depth++;
        const tag = anc.tagName;
        if (
          tag === 'FORM' ||
          tag === 'SECTION' ||
          tag === 'MAIN' ||
          tag === 'ARTICLE' ||
          tag === 'TD' ||
          tag === 'TH' ||
          tag === 'NAV' ||
          tag === 'HEADER' ||
          tag === 'ASIDE' ||
          tag === 'FOOTER' ||
          tag === 'TABLE'
        ) {
          break;
        }
        const ps = window.getComputedStyle(anc);
        const pr = anc.getBoundingClientRect();
        const ancHasBorder =
          ((Number.parseFloat(ps.borderTopWidth) || 0) >= 0.5 && ps.borderTopStyle !== 'none') ||
          ((Number.parseFloat(ps.borderBottomWidth) || 0) >= 0.5 && ps.borderBottomStyle !== 'none');
        const ancHasFourBorders =
          (Number.parseFloat(ps.borderTopWidth) || 0) >= 0.5 &&
          ps.borderTopStyle !== 'none' &&
          (Number.parseFloat(ps.borderBottomWidth) || 0) >= 0.5 &&
          ps.borderBottomStyle !== 'none' &&
          (Number.parseFloat(ps.borderLeftWidth) || 0) >= 0.5 &&
          ps.borderLeftStyle !== 'none' &&
          (Number.parseFloat(ps.borderRightWidth) || 0) >= 0.5 &&
          ps.borderRightStyle !== 'none';
        const ancHasBg = !isTransparent(ps.backgroundColor);
        const ancHasShadow = ps.boxShadow !== 'none' && ps.boxShadow.length > 4;
        if (
          (ancHasBorder || ancHasBg || ancHasShadow) &&
          pr.height >= 24 &&
          pr.height <= 56 &&
          pr.width >= r.width &&
          r.left >= pr.left - 2 &&
          r.right <= pr.right + 2 &&
          r.top >= pr.top - 2 &&
          r.bottom <= pr.bottom + 2
        ) {
          const hasBlockContent = Boolean(
            anc.querySelector('table, h1, h2, h3, nav, ul, ol, label, p, fieldset'),
          );
          const nestedActionControls = Array.from(
            anc.querySelectorAll<HTMLElement>('button, a, [role="button"], [role="tab"]'),
          );
          const hasWideButton = nestedActionControls.some((b) => {
            if (b === trigEl || b.hidden || b.getAttribute('aria-hidden') === 'true') return false;
            const bs = window.getComputedStyle(b);
            if (bs.display === 'none' || bs.visibility === 'hidden') return false;
            return b.getBoundingClientRect().width > 32;
          });
          const visibleInputs = Array.from(
            anc.querySelectorAll<HTMLInputElement>('input:not([type="hidden"])'),
          ).filter((inp) => {
            if (inp.hidden || inp.getAttribute('aria-hidden') === 'true') return false;
            const is = window.getComputedStyle(inp);
            return is.display !== 'none' && is.visibility !== 'hidden';
          });
          let hasExternalLabelText = false;
          if (!hasBlockContent && !hasWideButton && visibleInputs.length === 1) {
            const desc = anc.querySelectorAll<HTMLElement>('*');
            const cap = Math.min(desc.length, 32);
            for (let di = 0; di < cap; di++) {
              const node = desc[di];
              if (
                node === trigEl ||
                node.contains(trigEl) ||
                trigEl.contains(node) ||
                node.hidden ||
                node.getAttribute('aria-hidden') === 'true'
              ) {
                continue;
              }
              let directText = '';
              for (const cn of Array.from(node.childNodes)) {
                if (cn.nodeType === Node.TEXT_NODE && cn.textContent) {
                  directText += cn.textContent;
                }
              }
              const trimmed = directText.replace(/\s+/g, ' ').trim();
              if (trimmed.length < 2 || !/[A-Za-z0-9\u4e00-\u9fff]/.test(trimmed)) continue;
              const ns = window.getComputedStyle(node);
              if (ns.display === 'none' || ns.visibility === 'hidden') continue;
              const nr = node.getBoundingClientRect();
              if (nr.width < 1 || nr.height < 1) continue;
              const separatedH =
                (nr.right <= r.left - 4 || nr.left >= r.right + 4) && nr.width >= 24;
              const separatedV = nr.bottom <= r.top - 2 || nr.top >= r.bottom + 2;
              if (separatedH || separatedV) {
                hasExternalLabelText = true;
                break;
              }
            }
          }
          if (
            !hasBlockContent &&
            !hasWideButton &&
            !hasExternalLabelText &&
            visibleInputs.length >= 1 &&
            visibleInputs.length <= 4
          ) {
            let minInpTop = Number.POSITIVE_INFINITY;
            let maxInpTop = Number.NEGATIVE_INFINITY;
            let sumInputWidths = 0;
            let allInputsBorderless = true;
            for (const inp of visibleInputs) {
              const is = window.getComputedStyle(inp);
              const ir = inp.getBoundingClientRect();
              const hasFourBorders =
                (Number.parseFloat(is.borderTopWidth) || 0) >= 0.5 &&
                is.borderTopStyle !== 'none' &&
                (Number.parseFloat(is.borderBottomWidth) || 0) >= 0.5 &&
                is.borderBottomStyle !== 'none' &&
                (Number.parseFloat(is.borderLeftWidth) || 0) >= 0.5 &&
                is.borderLeftStyle !== 'none' &&
                (Number.parseFloat(is.borderRightWidth) || 0) >= 0.5 &&
                is.borderRightStyle !== 'none';
              if (hasFourBorders) {
                allInputsBorderless = false;
                break;
              }
              if (ir.top < minInpTop) minInpTop = ir.top;
              if (ir.top > maxInpTop) maxInpTop = ir.top;
              sumInputWidths += ir.width;
            }
            if (allInputsBorderless) {
              if (visibleInputs.length === 1) {
                const singleWidthOk =
                  pr.width <= Math.max(r.width * 2.5, r.width + 160) ||
                  (r.width < 40 && ancHasFourBorders && pr.width <= Math.min(window.innerWidth * 0.9, 960));
                if (singleWidthOk) return pr;
              } else if (
                pr.width <= 520 &&
                maxInpTop - minInpTop <= 6 &&
                pr.width <= Math.max(sumInputWidths * 1.8, sumInputWidths + 160)
              ) {
                return pr;
              }
            }
          }
        }
        anc = anc.parentElement;
      }
      return r;
    };

    out.push({
      clickSelector: `[data-lrp-trigger-uid="${uid}"]`,
      displaySelector,
      visitKey,
      label,
      kind,
      triggerRect: toBox(resolveVisualTriggerRect(el)),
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

  const resolveVisualTriggerRect = (trigEl: HTMLElement): DOMRect => {
    const r = trigEl.getBoundingClientRect();
    const st = window.getComputedStyle(trigEl);
    const isTransparent = (bg: string): boolean => {
      if (!bg || bg === 'transparent' || bg === 'rgba(0, 0, 0, 0)') return true;
      const m = bg.match(
        /rgba?\(\s*[\d.]+\s*[,\s]\s*[\d.]+\s*[,\s]\s*[\d.]+(?:\s*[,/]\s*([\d.]+%?))?\s*\)/i,
      );
      if (!m || m[1] === undefined) return false;
      const a = m[1].endsWith('%') ? Number.parseFloat(m[1]) / 100 : Number.parseFloat(m[1]);
      return Number.isFinite(a) && a < 0.02;
    };
    const hasBorder =
      (Number.parseFloat(st.borderTopWidth) || 0) >= 0.5 &&
      (Number.parseFloat(st.borderBottomWidth) || 0) >= 0.5 &&
      st.borderTopStyle !== 'none' &&
      st.borderBottomStyle !== 'none';
    const hasBg = !isTransparent(st.backgroundColor);
    const isEmbeddedCompactListboxTrigger =
      trigEl.tagName === 'BUTTON' &&
      r.width <= 32 &&
      (trigEl.getAttribute('aria-haspopup') ?? '').toLowerCase() === 'listbox';
    if (
      hasBorder ||
      hasBg ||
      (trigEl.tagName !== 'INPUT' &&
        trigEl.getAttribute('role') !== 'combobox' &&
        !isEmbeddedCompactListboxTrigger)
    ) {
      return r;
    }
    let anc = trigEl.parentElement;
    let depth = 0;
    while (anc && anc !== document.body && anc !== document.documentElement && depth < 3) {
      depth++;
      const tag = anc.tagName;
      if (
        tag === 'FORM' ||
        tag === 'SECTION' ||
        tag === 'MAIN' ||
        tag === 'ARTICLE' ||
        tag === 'TD' ||
        tag === 'TH' ||
        tag === 'NAV' ||
        tag === 'HEADER' ||
        tag === 'ASIDE' ||
        tag === 'FOOTER' ||
        tag === 'TABLE'
      ) {
        break;
      }
      const ps = window.getComputedStyle(anc);
      const pr = anc.getBoundingClientRect();
      const ancHasBorder =
        ((Number.parseFloat(ps.borderTopWidth) || 0) >= 0.5 && ps.borderTopStyle !== 'none') ||
        ((Number.parseFloat(ps.borderBottomWidth) || 0) >= 0.5 && ps.borderBottomStyle !== 'none');
      const ancHasFourBorders =
        (Number.parseFloat(ps.borderTopWidth) || 0) >= 0.5 &&
        ps.borderTopStyle !== 'none' &&
        (Number.parseFloat(ps.borderBottomWidth) || 0) >= 0.5 &&
        ps.borderBottomStyle !== 'none' &&
        (Number.parseFloat(ps.borderLeftWidth) || 0) >= 0.5 &&
        ps.borderLeftStyle !== 'none' &&
        (Number.parseFloat(ps.borderRightWidth) || 0) >= 0.5 &&
        ps.borderRightStyle !== 'none';
      const ancHasBg = !isTransparent(ps.backgroundColor);
      const ancHasShadow = ps.boxShadow !== 'none' && ps.boxShadow.length > 4;
      if (
        (ancHasBorder || ancHasBg || ancHasShadow) &&
        pr.height >= 24 &&
        pr.height <= 56 &&
        pr.width >= r.width &&
        r.left >= pr.left - 2 &&
        r.right <= pr.right + 2 &&
        r.top >= pr.top - 2 &&
        r.bottom <= pr.bottom + 2
      ) {
        const hasBlockContent = Boolean(
          anc.querySelector('table, h1, h2, h3, nav, ul, ol, label, p, fieldset'),
        );
        const nestedActionControls = Array.from(
          anc.querySelectorAll<HTMLElement>('button, a, [role="button"], [role="tab"]'),
        );
        const hasWideButton = nestedActionControls.some((b) => {
          if (b === trigEl || b.hidden || b.getAttribute('aria-hidden') === 'true') return false;
          const bs = window.getComputedStyle(b);
          if (bs.display === 'none' || bs.visibility === 'hidden') return false;
          return b.getBoundingClientRect().width > 32;
        });
        const visibleInputs = Array.from(
          anc.querySelectorAll<HTMLInputElement>('input:not([type="hidden"])'),
        ).filter((inp) => {
          if (inp.hidden || inp.getAttribute('aria-hidden') === 'true') return false;
          const is = window.getComputedStyle(inp);
          return is.display !== 'none' && is.visibility !== 'hidden';
        });
        let hasExternalLabelText = false;
        if (!hasBlockContent && !hasWideButton && visibleInputs.length === 1) {
          const desc = anc.querySelectorAll<HTMLElement>('*');
          const cap = Math.min(desc.length, 32);
          for (let di = 0; di < cap; di++) {
            const node = desc[di];
            if (
              node === trigEl ||
              node.contains(trigEl) ||
              trigEl.contains(node) ||
              node.hidden ||
              node.getAttribute('aria-hidden') === 'true'
            ) {
              continue;
            }
            let directText = '';
            for (const cn of Array.from(node.childNodes)) {
              if (cn.nodeType === Node.TEXT_NODE && cn.textContent) {
                directText += cn.textContent;
              }
            }
            const trimmed = directText.replace(/\s+/g, ' ').trim();
            if (trimmed.length < 2 || !/[A-Za-z0-9\u4e00-\u9fff]/.test(trimmed)) continue;
            const ns = window.getComputedStyle(node);
            if (ns.display === 'none' || ns.visibility === 'hidden') continue;
            const nr = node.getBoundingClientRect();
            if (nr.width < 1 || nr.height < 1) continue;
            const separatedH =
              (nr.right <= r.left - 4 || nr.left >= r.right + 4) && nr.width >= 24;
            const separatedV = nr.bottom <= r.top - 2 || nr.top >= r.bottom + 2;
            if (separatedH || separatedV) {
              hasExternalLabelText = true;
              break;
            }
          }
        }
        if (
          !hasBlockContent &&
          !hasWideButton &&
          !hasExternalLabelText &&
          visibleInputs.length >= 1 &&
          visibleInputs.length <= 4
        ) {
          let minInpTop = Number.POSITIVE_INFINITY;
          let maxInpTop = Number.NEGATIVE_INFINITY;
          let sumInputWidths = 0;
          let allInputsBorderless = true;
          for (const inp of visibleInputs) {
            const is = window.getComputedStyle(inp);
            const ir = inp.getBoundingClientRect();
            const hasFourBorders =
              (Number.parseFloat(is.borderTopWidth) || 0) >= 0.5 &&
              is.borderTopStyle !== 'none' &&
              (Number.parseFloat(is.borderBottomWidth) || 0) >= 0.5 &&
              is.borderBottomStyle !== 'none' &&
              (Number.parseFloat(is.borderLeftWidth) || 0) >= 0.5 &&
              is.borderLeftStyle !== 'none' &&
              (Number.parseFloat(is.borderRightWidth) || 0) >= 0.5 &&
              is.borderRightStyle !== 'none';
            if (hasFourBorders) {
              allInputsBorderless = false;
              break;
            }
            if (ir.top < minInpTop) minInpTop = ir.top;
            if (ir.top > maxInpTop) maxInpTop = ir.top;
            sumInputWidths += ir.width;
          }
          if (allInputsBorderless) {
            if (visibleInputs.length === 1) {
              const singleWidthOk =
                pr.width <= Math.max(r.width * 2.5, r.width + 160) ||
                (r.width < 40 && ancHasFourBorders && pr.width <= Math.min(window.innerWidth * 0.9, 960));
              if (singleWidthOk) return pr;
            } else if (
              pr.width <= 520 &&
              maxInpTop - minInpTop <= 6 &&
              pr.width <= Math.max(sumInputWidths * 1.8, sumInputWidths + 160)
            ) {
              return pr;
            }
          }
        }
      }
      anc = anc.parentElement;
    }
    return r;
  };

  let triggerRect: BoxRect | undefined;
  try {
    const trig = document.querySelector<HTMLElement>(args.triggerSelector);
    if (trig) {
      trig.setAttribute('data-lrp-visited', '1');
      const r = resolveVisualTriggerRect(trig);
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

  const resolveVisualTriggerRect = (trigEl: HTMLElement): DOMRect => {
    const r = trigEl.getBoundingClientRect();
    const st = window.getComputedStyle(trigEl);
    const isTransparent = (bg: string): boolean => {
      if (!bg || bg === 'transparent' || bg === 'rgba(0, 0, 0, 0)') return true;
      const m = bg.match(
        /rgba?\(\s*[\d.]+\s*[,\s]\s*[\d.]+\s*[,\s]\s*[\d.]+(?:\s*[,/]\s*([\d.]+%?))?\s*\)/i,
      );
      if (!m || m[1] === undefined) return false;
      const a = m[1].endsWith('%') ? Number.parseFloat(m[1]) / 100 : Number.parseFloat(m[1]);
      return Number.isFinite(a) && a < 0.02;
    };
    const hasBorder =
      (Number.parseFloat(st.borderTopWidth) || 0) >= 0.5 &&
      (Number.parseFloat(st.borderBottomWidth) || 0) >= 0.5 &&
      st.borderTopStyle !== 'none' &&
      st.borderBottomStyle !== 'none';
    const hasBg = !isTransparent(st.backgroundColor);
    const isEmbeddedCompactListboxTrigger =
      trigEl.tagName === 'BUTTON' &&
      r.width <= 32 &&
      (trigEl.getAttribute('aria-haspopup') ?? '').toLowerCase() === 'listbox';
    if (
      hasBorder ||
      hasBg ||
      (trigEl.tagName !== 'INPUT' &&
        trigEl.getAttribute('role') !== 'combobox' &&
        !isEmbeddedCompactListboxTrigger)
    ) {
      return r;
    }
    let anc = trigEl.parentElement;
    let depth = 0;
    while (anc && anc !== document.body && anc !== document.documentElement && depth < 3) {
      depth++;
      const tag = anc.tagName;
      if (
        tag === 'FORM' ||
        tag === 'SECTION' ||
        tag === 'MAIN' ||
        tag === 'ARTICLE' ||
        tag === 'TD' ||
        tag === 'TH' ||
        tag === 'NAV' ||
        tag === 'HEADER' ||
        tag === 'ASIDE' ||
        tag === 'FOOTER' ||
        tag === 'TABLE'
      ) {
        break;
      }
      const ps = window.getComputedStyle(anc);
      const pr = anc.getBoundingClientRect();
      const ancHasBorder =
        ((Number.parseFloat(ps.borderTopWidth) || 0) >= 0.5 && ps.borderTopStyle !== 'none') ||
        ((Number.parseFloat(ps.borderBottomWidth) || 0) >= 0.5 && ps.borderBottomStyle !== 'none');
      const ancHasFourBorders =
        (Number.parseFloat(ps.borderTopWidth) || 0) >= 0.5 &&
        ps.borderTopStyle !== 'none' &&
        (Number.parseFloat(ps.borderBottomWidth) || 0) >= 0.5 &&
        ps.borderBottomStyle !== 'none' &&
        (Number.parseFloat(ps.borderLeftWidth) || 0) >= 0.5 &&
        ps.borderLeftStyle !== 'none' &&
        (Number.parseFloat(ps.borderRightWidth) || 0) >= 0.5 &&
        ps.borderRightStyle !== 'none';
      const ancHasBg = !isTransparent(ps.backgroundColor);
      const ancHasShadow = ps.boxShadow !== 'none' && ps.boxShadow.length > 4;
      if (
        (ancHasBorder || ancHasBg || ancHasShadow) &&
        pr.height >= 24 &&
        pr.height <= 56 &&
        pr.width >= r.width &&
        r.left >= pr.left - 2 &&
        r.right <= pr.right + 2 &&
        r.top >= pr.top - 2 &&
        r.bottom <= pr.bottom + 2
      ) {
        const hasBlockContent = Boolean(
          anc.querySelector('table, h1, h2, h3, nav, ul, ol, label, p, fieldset'),
        );
        const nestedActionControls = Array.from(
          anc.querySelectorAll<HTMLElement>('button, a, [role="button"], [role="tab"]'),
        );
        const hasWideButton = nestedActionControls.some((b) => {
          if (b === trigEl || b.hidden || b.getAttribute('aria-hidden') === 'true') return false;
          const bs = window.getComputedStyle(b);
          if (bs.display === 'none' || bs.visibility === 'hidden') return false;
          return b.getBoundingClientRect().width > 32;
        });
        const visibleInputs = Array.from(
          anc.querySelectorAll<HTMLInputElement>('input:not([type="hidden"])'),
        ).filter((inp) => {
          if (inp.hidden || inp.getAttribute('aria-hidden') === 'true') return false;
          const is = window.getComputedStyle(inp);
          return is.display !== 'none' && is.visibility !== 'hidden';
        });
        let hasExternalLabelText = false;
        if (!hasBlockContent && !hasWideButton && visibleInputs.length === 1) {
          const desc = anc.querySelectorAll<HTMLElement>('*');
          const cap = Math.min(desc.length, 32);
          for (let di = 0; di < cap; di++) {
            const node = desc[di];
            if (
              node === trigEl ||
              node.contains(trigEl) ||
              trigEl.contains(node) ||
              node.hidden ||
              node.getAttribute('aria-hidden') === 'true'
            ) {
              continue;
            }
            let directText = '';
            for (const cn of Array.from(node.childNodes)) {
              if (cn.nodeType === Node.TEXT_NODE && cn.textContent) {
                directText += cn.textContent;
              }
            }
            const trimmed = directText.replace(/\s+/g, ' ').trim();
            if (trimmed.length < 2 || !/[A-Za-z0-9\u4e00-\u9fff]/.test(trimmed)) continue;
            const ns = window.getComputedStyle(node);
            if (ns.display === 'none' || ns.visibility === 'hidden') continue;
            const nr = node.getBoundingClientRect();
            if (nr.width < 1 || nr.height < 1) continue;
            const separatedH =
              (nr.right <= r.left - 4 || nr.left >= r.right + 4) && nr.width >= 24;
            const separatedV = nr.bottom <= r.top - 2 || nr.top >= r.bottom + 2;
            if (separatedH || separatedV) {
              hasExternalLabelText = true;
              break;
            }
          }
        }
        if (
          !hasBlockContent &&
          !hasWideButton &&
          !hasExternalLabelText &&
          visibleInputs.length >= 1 &&
          visibleInputs.length <= 4
        ) {
          let minInpTop = Number.POSITIVE_INFINITY;
          let maxInpTop = Number.NEGATIVE_INFINITY;
          let sumInputWidths = 0;
          let allInputsBorderless = true;
          for (const inp of visibleInputs) {
            const is = window.getComputedStyle(inp);
            const ir = inp.getBoundingClientRect();
            const hasFourBorders =
              (Number.parseFloat(is.borderTopWidth) || 0) >= 0.5 &&
              is.borderTopStyle !== 'none' &&
              (Number.parseFloat(is.borderBottomWidth) || 0) >= 0.5 &&
              is.borderBottomStyle !== 'none' &&
              (Number.parseFloat(is.borderLeftWidth) || 0) >= 0.5 &&
              is.borderLeftStyle !== 'none' &&
              (Number.parseFloat(is.borderRightWidth) || 0) >= 0.5 &&
              is.borderRightStyle !== 'none';
            if (hasFourBorders) {
              allInputsBorderless = false;
              break;
            }
            if (ir.top < minInpTop) minInpTop = ir.top;
            if (ir.top > maxInpTop) maxInpTop = ir.top;
            sumInputWidths += ir.width;
          }
          if (allInputsBorderless) {
            if (visibleInputs.length === 1) {
              const singleWidthOk =
                pr.width <= Math.max(r.width * 2.5, r.width + 160) ||
                (r.width < 40 && ancHasFourBorders && pr.width <= Math.min(window.innerWidth * 0.9, 960));
              if (singleWidthOk) return pr;
            } else if (
              pr.width <= 520 &&
              maxInpTop - minInpTop <= 6 &&
              pr.width <= Math.max(sumInputWidths * 1.8, sumInputWidths + 160)
            ) {
              return pr;
            }
          }
        }
      }
      anc = anc.parentElement;
    }
    return r;
  };

  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const isTransparentSurfaceBg = (bg: string): boolean => {
    if (!bg || bg === 'transparent' || bg === 'rgba(0, 0, 0, 0)') return true;
    const m = bg.match(
      /rgba?\(\s*[\d.]+\s*[,\s]\s*[\d.]+\s*[,\s]\s*[\d.]+(?:\s*[,/]\s*([\d.]+%?))?\s*\)/i,
    );
    if (!m || m[1] === undefined) return false;
    const a = m[1].endsWith('%') ? Number.parseFloat(m[1]) / 100 : Number.parseFloat(m[1]);
    return Number.isFinite(a) && a < 0.02;
  };
  const hasSurfaceChrome = (node: HTMLElement): boolean => {
    const ns = window.getComputedStyle(node);
    const hasBorder =
      ((Number.parseFloat(ns.borderTopWidth) || 0) >= 0.5 && ns.borderTopStyle !== 'none') ||
      ((Number.parseFloat(ns.borderBottomWidth) || 0) >= 0.5 && ns.borderBottomStyle !== 'none') ||
      ((Number.parseFloat(ns.borderLeftWidth) || 0) >= 0.5 && ns.borderLeftStyle !== 'none') ||
      ((Number.parseFloat(ns.borderRightWidth) || 0) >= 0.5 && ns.borderRightStyle !== 'none');
    const hasShadow = ns.boxShadow !== 'none' && ns.boxShadow.length > 4;
    return !isTransparentSurfaceBg(ns.backgroundColor) || hasBorder || hasShadow;
  };

  const detectedKind = inferKind(matched, args.expectedKind);

  // Resolve the actual visible visual popup surface when `matched` is an inner scrolling/chromeless
  // `role="listbox"` or `role="menu"` wrapped inside a bounded clipping Popup shell (e.g. Base UI
  // `<Popup class="max-h-64 overflow-y-auto">` or Radix `<Content>`/`<Viewport>`), and intersect
  // with any intermediate non-viewport clipping scroll ancestors so unclipped scroll content height
  // never falsely triggers `popover-viewport-overflow` or inflated `popover-anchor-gap`.
  let surfaceEl: HTMLElement = matched;
  if (
    !args.explicitSurfaceSelector &&
    (detectedKind === 'dropdown' || detectedKind === 'menu' || detectedKind === 'popover')
  ) {
    const STOP_TAGS = new Set([
      'BODY',
      'HTML',
      'MAIN',
      'SECTION',
      'ARTICLE',
      'FORM',
      'ASIDE',
      'NAV',
      'HEADER',
      'FOOTER',
      'TABLE',
      'UL',
      'OL',
    ]);
    let anc = matched.parentElement;
    let climbDepth = 0;
    while (anc && climbDepth < 4) {
      climbDepth++;
      if (STOP_TAGS.has(anc.tagName)) break;
      if (anc.matches('[role="dialog"], [role="alertdialog"], dialog[open]')) break;
      if (triggerEl && anc.contains(triggerEl)) break;
      const pr = anc.getBoundingClientRect();
      if (pr.width < 16 || pr.height < 16) break;
      if (pr.width >= vw * 0.92 && pr.height >= vh * 0.92) break;
      if (anc.querySelector('main, nav, header, footer, table, [role="tablist"]')) break;
      const ps = window.getComputedStyle(anc);
      const curR = surfaceEl.getBoundingClientRect();
      const clipsY =
        /(auto|scroll|hidden|clip)/.test(ps.overflowY) && pr.height < curR.height - 2;
      const clipsX =
        /(auto|scroll|hidden|clip)/.test(ps.overflowX) && pr.width < curR.width - 2;
      const tightWidth = pr.width <= Math.max(curR.width + 64, curR.width * 1.35);
      if ((clipsY || clipsX) && tightWidth) {
        surfaceEl = anc;
        if (hasSurfaceChrome(anc)) break;
      } else if (
        !hasSurfaceChrome(surfaceEl) &&
        hasSurfaceChrome(anc) &&
        tightWidth &&
        pr.width >= curR.width - 2 &&
        pr.height <= curR.height + 100
      ) {
        const parentPos = anc.parentElement
          ? window.getComputedStyle(anc.parentElement).position
          : '';
        const isFloating =
          ps.position === 'fixed' ||
          ps.position === 'absolute' ||
          parentPos === 'fixed' ||
          parentPos === 'absolute' ||
          anc.hasAttribute('data-floating-popup') ||
          anc.hasAttribute('data-radix-popper-content-wrapper') ||
          anc.hasAttribute('data-popup-open') ||
          anc.hasAttribute('data-open');
        if (isFloating) {
          surfaceEl = anc;
          break;
        }
      }
      anc = anc.parentElement;
    }
  }

  const baseSurfRect = surfaceEl.getBoundingClientRect();
  let visL = baseSurfRect.left;
  let visT = baseSurfRect.top;
  let visR = baseSurfRect.right;
  let visB = baseSurfRect.bottom;
  let clipAnc = surfaceEl.parentElement;
  while (clipAnc && clipAnc !== document.body && clipAnc !== document.documentElement) {
    const cs = window.getComputedStyle(clipAnc);
    const clipsX = /(auto|scroll|hidden|clip)/.test(cs.overflowX);
    const clipsY = /(auto|scroll|hidden|clip)/.test(cs.overflowY);
    if (clipsX || clipsY) {
      const cr = clipAnc.getBoundingClientRect();
      if (cr.width >= 16 && cr.height >= 16 && !(cr.width >= vw * 0.95 && cr.height >= vh * 0.95)) {
        if (clipsX && cr.width < vw * 0.95) {
          visL = Math.max(visL, cr.left);
          visR = Math.min(visR, cr.right);
        }
        if (clipsY && cr.height < vh * 0.95) {
          visT = Math.max(visT, cr.top);
          visB = Math.min(visB, cr.bottom);
        }
      }
    }
    clipAnc = clipAnc.parentElement;
  }
  const surfaceRect: BoxRect =
    visR - visL >= 4 && visB - visT >= 4
      ? {
          left: round2(visL),
          top: round2(visT),
          right: round2(visR),
          bottom: round2(visB),
          width: round2(visR - visL),
          height: round2(visB - visT),
          midX: round2(visL + (visR - visL) / 2),
          midY: round2(visT + (visB - visT) / 2),
        }
      : toBox(baseSurfRect);

  surfaceEl.setAttribute(surfAttr, '1');
  const style = window.getComputedStyle(surfaceEl);
  const parsedZ = Number.parseInt(style.zIndex, 10);
  const parentZ = surfaceEl.parentElement
    ? Number.parseInt(window.getComputedStyle(surfaceEl.parentElement).zIndex, 10)
    : Number.NaN;
  const effectiveZ = Number.isFinite(parsedZ)
    ? parsedZ
    : Number.isFinite(parentZ)
      ? parentZ
      : undefined;
  const triggerRect = triggerEl
    ? (() => {
        const r = resolveVisualTriggerRect(triggerEl);
        return r.width > 0 && r.height > 0 ? toBox(r) : undefined;
      })()
    : undefined;

  // Detect intentional `alignItemWithTrigger` overlay Select menus (e.g. Base UI Select,
  // Radix `position="item-aligned"`, macOS NSPopUpButton): non-input Select trigger whose
  // opened listbox positions its selected/matching option directly over the trigger rect.
  let alignedWithTriggerItem: boolean | undefined;
  if (detectedKind === 'dropdown' && triggerEl && triggerRect) {
    const isInputTrigger =
      triggerEl.tagName === 'INPUT' ||
      triggerEl.tagName === 'TEXTAREA' ||
      Boolean(triggerEl.querySelector('input:not([type="hidden"]), textarea'));
    const ovW =
      Math.min(surfaceRect.right, triggerRect.right) - Math.max(surfaceRect.left, triggerRect.left);
    const ovH =
      Math.min(surfaceRect.bottom, triggerRect.bottom) - Math.max(surfaceRect.top, triggerRect.top);
    if (
      !isInputTrigger &&
      ovW >= Math.min(surfaceRect.width, triggerRect.width) * 0.8 &&
      ovH >= triggerRect.height - 6 &&
      surfaceRect.top <= triggerRect.top + 4 &&
      surfaceRect.bottom >= triggerRect.bottom - 4
    ) {
      const normTxt = (s: string) => s.replace(/\s+/g, ' ').trim();
      const triggerText = normTxt(triggerEl.textContent ?? '');
      const options = Array.from(surfaceEl.querySelectorAll<HTMLElement>('[role="option"]')).slice(
        0,
        60,
      );
      for (const opt of options) {
        if (opt.hidden || opt.getAttribute('aria-hidden') === 'true') continue;
        const os = window.getComputedStyle(opt);
        if (os.display === 'none' || os.visibility === 'hidden') continue;
        const or = opt.getBoundingClientRect();
        if (or.width < 12 || or.height < 12) continue;
        const optMidY = or.top + or.height / 2;
        const optOvW = Math.min(or.right, triggerRect.right) - Math.max(or.left, triggerRect.left);
        const verticallyAligned =
          Math.abs(optMidY - triggerRect.midY) <= 10 &&
          or.top >= triggerRect.top - 10 &&
          or.bottom <= triggerRect.bottom + 10;
        const horizontallyAligned = optOvW >= Math.min(or.width, triggerRect.width) * 0.6;
        if (!verticallyAligned || !horizontallyAligned) continue;
        const isSelectedOpt =
          opt.getAttribute('aria-selected') === 'true' ||
          opt.hasAttribute('data-selected') ||
          opt.getAttribute('data-state') === 'checked';
        const optText = normTxt(opt.textContent ?? '');
        const textMatches =
          triggerText.length > 0 &&
          optText.length > 0 &&
          (optText === triggerText || optText.startsWith(triggerText) || triggerText.startsWith(optText));
        if (isSelectedOpt || textMatches) {
          alignedWithTriggerItem = true;
          break;
        }
      }
    }
  }

  return {
    found: true,
    surfaceSelector: `[${surfAttr}="1"]`,
    surfaceRect,
    triggerRect,
    zIndex: effectiveZ,
    detectedKind,
    alignedWithTriggerItem,
  };
}

// Kept in the current document by a Playwright handle. Cloned attributes and
// changes in traversal order cannot transfer a group's identity to another node.
interface TabProbe {
  nodes?: Map<Element, number>;
  original?: {
    group: Element;
    key: string;
    tab: Element;
    trigger: Element;
    tabKey: string;
    triggerKey: string;
  };
  restoreTarget?: Element;
}

function readLayerStateInBrowser(args: {
  readonly explicit: readonly string[];
  readonly tabTrigger?: string;
  readonly probe?: TabProbe;
}) {
  const limit = 512;
  const bounded = (value: string | null) => {
    if (value && value.length > 1024) throw new Error('Layer state identity too long');
    return value;
  };
  const normalizeDynamicId = (value: string | null): string | null => {
    if (!value) return value;
    // Normalize per-mount ephemeral framework IDs (e.g. React `:r0:`, Radix `radix-:r1a:`,
    // Mantine `mantine-xcr5ndlru-tab-docs`) while preserving static semantic IDs (`Orders`, `panel`, `summary`).
    return value
      .replace(/:r[0-9a-z]+:/gi, ':r<id>:')
      .replace(/(^|[-_:])([a-z0-9]{7,12})(?=$|[-_:])/gi, (full, sep, token) => {
        if (
          (/[a-z]/i.test(token) && /\d/.test(token)) ||
          (token.length >= 8 && /^[a-z]+$/.test(token) && /[bcdfghjklmnpqrstvwxz]{4,}/.test(token))
        ) {
          return `${sep}<dyn-id>`;
        }
        return full;
      });
  };
  const describe = (el: Element) => [
    el.tagName,
    normalizeDynamicId(el.id || null),
    el.getAttribute('role'),
    el.getAttribute('aria-label'),
    normalizeDynamicId(el.getAttribute('aria-labelledby')),
    normalizeDynamicId(el.getAttribute('aria-controls')),
    el.getAttribute('data-testid'),
  ].map(bounded);
  const candidates = document.querySelectorAll(
    '[role="menu"], [role="listbox"], [role="dialog"], [role="alertdialog"], ' +
    'dialog[open], :popover-open, [data-drawer-stack-layer="true"], ' +
    '[data-radix-popper-content-wrapper], .ant-select-dropdown, .el-select-dropdown, .MuiPopover-paper',
  );
  const tabs = document.querySelectorAll('[role="tab"]');
  const controls = document.querySelectorAll(
    '[aria-expanded="true"], [aria-haspopup="menu"], [aria-haspopup="listbox"], [role="combobox"], [aria-controls]',
  );
  if (tabs.length + controls.length + candidates.length > limit) throw new Error('Layer state limit exceeded');
  const surfaces = new Set(candidates);
  for (const selector of args.explicit) {
    let matches: NodeListOf<Element>;
    try {
      matches = document.querySelectorAll(selector);
    } catch {
      continue; // Ignore invalid optional selectors just as surface discovery does.
    }
    if (matches.length > limit) throw new Error('Layer state limit exceeded');
    matches.forEach(el => surfaces.add(el));
    if (tabs.length + controls.length + surfaces.size > limit) throw new Error('Layer state limit exceeded');
  }

  const { probe } = args;
  let trigger: Element | null = null;
  if (args.tabTrigger) {
    try {
      trigger = document.querySelector(args.tabTrigger);
    } catch {
      // A non-CSS interaction selector cannot establish a tab identity here.
    }
  }
  const groups = new Map<Element, Element[]>();
  for (const tab of tabs) {
    const group = tab.closest('[role="tablist"]') ?? tab.parentElement!;
    if (!groups.has(group)) groups.set(group, []);
    groups.get(group)!.push(tab);
  }

  const selection: string[] = [];
  const groupKeys = new Set<string>();
  let ambiguous = false;
  if (probe) {
    probe.restoreTarget = undefined;
    if (!probe.nodes) {
      const nodes = new Set<Element>(tabs);
      for (const group of groups.keys()) {
        nodes.add(group);
        if (group.parentElement) nodes.add(group.parentElement);
      }
      probe.nodes = new Map(Array.from(nodes, (node, i) => [node, i]));
    }
  }
  for (const [group, members] of groups) {
    const owner = group.parentElement?.closest('[id], [aria-label], [aria-labelledby], [data-testid]') ?? null;
    const keys = members.map(tab => JSON.stringify([
      describe(tab), bounded(tab.getAttribute('aria-haspopup')),
      bounded(tab.textContent)?.replace(/\s+/g, ' ').trim(),
    ]));
    const key = JSON.stringify([
      probe?.nodes?.get(group), group.parentElement && probe?.nodes?.get(group.parentElement),
      owner && describe(owner), describe(group), [...keys].sort(),
    ]);
    const active = members.flatMap((tab, i) => tab.getAttribute('aria-selected') === 'true' ? [i] : []);
    // Only the same document can distinguish otherwise identical groups or
    // buttons. Never use the selection itself or DOM order to break a tie.
    const duplicates = new Set(keys).size !== keys.length;
    if (groupKeys.has(key) || duplicates) ambiguous = true;
    groupKeys.add(key);
    selection.push(JSON.stringify([
      key, active.map(i => [keys[i], duplicates && probe?.nodes?.get(members[i])]),
    ]));

    if (probe && trigger && members.includes(trigger)) {
      if (active.length > 1) throw new Error('Ambiguous active tab in target group');
      if (active.length && members[active[0]] !== trigger) {
        probe.original = {
          group, key, tab: members[active[0]], trigger,
          tabKey: keys[active[0]], triggerKey: keys[members.indexOf(trigger)],
        };
      }
      continue;
    }
    const original = probe?.original;
    if (!probe || !original || original.group !== group || original.key !== key || active.length !== 1) continue;
    // A framework may replace the buttons inside the surviving list. Only
    // accept an unambiguous replacement there, never a moved or repurposed node.
    const resolve = (node: Element, identity: string) => {
      const index = members.indexOf(node);
      if (index >= 0) return keys[index] === identity ? node : undefined;
      const match = keys.indexOf(identity);
      if (node.isConnected || match < 0 || keys.lastIndexOf(identity) !== match) return;
      const replacement = members[match];
      if (!probe.nodes?.has(replacement)) return replacement;
    };
    const target = resolve(original.tab, original.tabKey);
    if (target?.getAttribute('aria-selected') === 'false' &&
        members[active[0]] === resolve(original.trigger, original.triggerKey)) {
      probe.restoreTarget = target;
    }
  }
  const visible = Array.from(surfaces).filter(el => {
    if (el.closest('[hidden], [aria-hidden="true"]')) return false;
    if (!el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  });
  return {
    url: location.href,
    selection: JSON.stringify(selection.sort()),
    ambiguous,
    controls: JSON.stringify(Array.from(controls, el => [
      describe(el), el.getAttribute('aria-expanded') === 'true',
      bounded(el.textContent)?.replace(/\s+/g, ' ').trim(),
    ])),
    surfaces: JSON.stringify(visible.map(describe)),
    canRestore: Boolean(probe?.restoreTarget),
    triggerFocused: probe?.original?.trigger === document.activeElement,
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
  if (args.clearAll) {
    delete (window as Window & { __lrpScrims?: ScrimCandidate[] }).__lrpScrims;
    const attrs = [
      'data-lrp-trigger-uid',
      'data-lrp-visited',
      'data-lrp-initial-overlay-idx',
      'data-lrp-overlay-shell',
      'data-lrp-inline-list',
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
            ? await page.evaluate(discoverInitialVisibleOverlaysInBrowser, {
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
                    initialOverlays = await page.evaluate(discoverInitialVisibleOverlaysInBrowser, {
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
              resolvedLang,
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
            opticalSkipReason,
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
            // A reload loses all probe attributes. Verify page state using the site's own
            // controls and surfaces, then rebuild the initial layer markers before resuming.
            const explicit = layerInteractions.flatMap(step => step.surfaceSelector ? [step.surfaceSelector] : []);
            const readState = (probe?: JSHandle<TabProbe>, tabTrigger?: string) =>
              page.evaluate(readLayerStateInBrowser, { explicit, probe, tabTrigger });
            type LayerState = Awaited<ReturnType<typeof readState>>;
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
              await page.evaluate(discoverInitialVisibleOverlaysInBrowser, { maxOverlays: maxLayersPerPage });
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

              results.push({
                url: finalUrl,
                title: pageTitle,
                platform: 'web',
                unit: 'px',
                scaleFactor: 2,
                layer: layerMeta,
                viewport: vp,
                analysis: layerAnalysis,
                opticalSkipReason: layerSkipReason,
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
                  if (surfaceSelector && await page.evaluate(isSurfaceVisibleInBrowser, { surfaceSelector })) {
                    const afterKey = await currentState();
                    if (afterKey?.url === before.url && afterKey.selection === before.selection) {
                      await page.locator(task.clickSelector).first().click({ timeout: 1500 }).catch(() => {});
                      await page.evaluate(waitAnimationFramesInBrowser, { frames: 1 });
                    }
                  }
                }

                // Never dismiss by coordinates. A vanished surface alone does not
                // prove the original tab and expanded controls were restored.
                const stillOpen = surfaceSelector && await page.evaluate(isSurfaceVisibleInBrowser, { surfaceSelector });
                const restored = await currentState();
                const reload = Boolean(stillOpen || !restored || mismatch(restored, before));
                if (reload) await reloadAndVerify();
                else await page.evaluate(cleanupLayerProbeAttributesInBrowser, { depth });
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
                  const [ov] = await page.evaluate(discoverInitialVisibleOverlaysInBrowser, {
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
