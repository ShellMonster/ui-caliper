import type { BoxRect } from '../../../../../core/types/bounds.js';
import type { Witness } from '../../../../../core/types/paint.js';
import { intersectsViewport } from '../../../page-shared/clip.js';
import { getComposedParent } from '../../../page-shared/composed.js';
import { round2, toBoxRect } from '../../../page-shared/realm.js';
import type { ElementReadCache } from '../../../page-shared/rect-style.js';
import { buildRealmSelector, safeIncludes, safeLower, safeTrim } from './safe-proto.js';

export const MAX_PLOT_WITNESSES = 8;
const MIN_PLOT_WIDTH = 120;
const MIN_PLOT_HEIGHT = 60;

export type PlotWitness = Extract<Witness, { readonly kind: 'plot' }>;

export interface CollectChartOptions {
  readonly root: Element;
  readonly doc: Document;
  readonly vw: number;
  readonly vh: number;
  readonly scopeId: string;
  readonly frameId: string;
  readonly cache: ElementReadCache;
  readonly maxWitnesses?: number;
}

export interface CollectChartResult {
  readonly witnesses: readonly PlotWitness[];
  readonly truncated: boolean;
}

const NUMERIC_TICK_RE = /^[-+]?[$¥€£]?\d+(?:[.,]\d+)?[%kKmMbB]?$/;
const DATE_TICK_RE = /^(?:\d{4}[-/]\d{1,2}(?:[-/]\d{1,2})?|\d{1,2}[-/]\d{1,2}|\d{1,2}:\d{2})$/;
const EMPTY_TEXT_RE = /(?:no data|no results|empty|暂无数据|无数据|暂无记录|loading|加载中)/i;

function isNumericOrAxisTick(text: string): boolean {
  const t = safeTrim(text);
  if (t.length === 0 || t.length > 16) return false;
  return NUMERIC_TICK_RE.test(t) || DATE_TICK_RE.test(t);
}

function findChartContainer(surface: Element, root: Element): Element {
  let cur: Element | null = getComposedParent(surface);
  let best: Element = cur ?? surface;
  let hops = 0;
  while (cur && hops < 4 && cur !== root) {
    hops++;
    const role = safeLower(cur.getAttribute('role'));
    const tag = cur.tagName;
    if (
      role === 'figure' ||
      role === 'img' ||
      role === 'region' ||
      tag === 'FIGURE' ||
      tag === 'SECTION' ||
      tag === 'ARTICLE' ||
      cur.hasAttribute('data-chart') ||
      cur.hasAttribute('data-plot')
    ) {
      best = cur;
      break;
    }
    best = cur;
    cur = getComposedParent(cur);
  }
  return best;
}

function isHiddenOrBusy(el: Element, cache: ElementReadCache): boolean {
  let cur: Element | null = el;
  let hops = 0;
  while (cur && hops < 16) {
    hops++;
    if (cur.hasAttribute('hidden') || cur.getAttribute('aria-hidden') === 'true') return true;
    if (cur.getAttribute('aria-busy') === 'true') return true;
    const style = cache.getStyle(cur);
    if (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse') {
      return true;
    }
    const op = Number.parseFloat(style.opacity);
    if (Number.isFinite(op) && op < 0.05) return true;
    cur = getComposedParent(cur);
  }
  return false;
}

function inspectChartMetadata(
  container: Element,
  surface: Element,
  surfaceRect: BoxRect,
  cache: ElementReadCache,
): {
  ticks: number;
  legend: boolean;
  axis: 'dom' | 'svg' | 'raster-confirmed' | 'explicit';
  empty: 'yes' | 'no' | 'unknown';
  plot: BoxRect;
  exclude: BoxRect[];
} {
  let domTicks = 0;
  let svgTicks = 0;
  let legend = false;
  let hasEmptyState = false;
  let hasLoading = false;
  const exclude: BoxRect[] = [];

  if (container.querySelector('[role="progressbar"], [aria-busy="true"]')) {
    hasLoading = true;
  }

  // Bounded SVG text check (reads only `<text>` labels at bounded count, never walks `<path>`).
  if (surface.tagName === 'svg' || surface.tagName === 'SVG') {
    const svgTexts = surface.querySelectorAll('text');
    const limit = Math.min(svgTexts.length, 64);
    for (let i = 0; i < limit; i++) {
      const t = svgTexts[i];
      const txt = safeTrim(t.textContent);
      if (EMPTY_TEXT_RE.test(txt)) hasEmptyState = true;
      else if (isNumericOrAxisTick(txt)) {
        svgTicks++;
        const r = cache.getRect(t);
        if (r.width > 0 && r.height > 0 && exclude.length < 16) {
          exclude.push(toBoxRect(r));
        }
      }
    }
  }

  // Bounded DOM sibling metadata scan inside container (ticks, legend, empty-state text).
  const domNodes = container.querySelectorAll('span, div, li, p, figcaption, [role="list"], [role="listitem"]');
  const domLimit = Math.min(domNodes.length, 80);
  for (let i = 0; i < domLimit; i++) {
    const el = domNodes[i];
    if (el === surface || surface.contains(el)) continue;
    const style = cache.getStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden') continue;
    // Only consider leaf-ish text nodes to avoid duplicating ancestor text.
    let directText = '';
    for (let c = el.firstChild; c; c = c.nextSibling) {
      if (c.nodeType === 3) directText += c.nodeValue ?? '';
    }
    const txt = safeTrim(directText);
    if (!txt) continue;

    if (EMPTY_TEXT_RE.test(txt)) {
      hasEmptyState = true;
    } else if (isNumericOrAxisTick(txt)) {
      domTicks++;
      const r = cache.getRect(el);
      if (r.width > 0 && r.height > 0 && exclude.length < 16) {
        exclude.push(toBoxRect(r));
      }
    } else if (el.getAttribute('data-legend') !== null || safeIncludes(safeLower(el.getAttribute('aria-label')), 'legend')) {
      legend = true;
    } else if (el.tagName === 'LI' && txt.length <= 32) {
      legend = true;
    }
  }

  if (container.querySelector('[data-chart-legend], [role="list"][aria-label*="legend" i]')) {
    legend = true;
  }

  const explicitPlot = container.hasAttribute('data-chart-plot') || surface.hasAttribute('data-chart-plot');
  const ticks = domTicks + svgTicks;
  const axis: 'dom' | 'svg' | 'raster-confirmed' | 'explicit' = explicitPlot
    ? 'explicit'
    : domTicks > 0
      ? 'dom'
      : svgTicks > 0
        ? 'svg'
        : 'raster-confirmed';

  // Inner plot inset trims outer axis margins when no explicit plot element is provided.
  const insetX = Math.min(24, Math.max(8, Math.round(surfaceRect.width * 0.06)));
  const insetY = Math.min(20, Math.max(8, Math.round(surfaceRect.height * 0.08)));
  const pL = round2(surfaceRect.left + insetX);
  const pT = round2(surfaceRect.top + insetY);
  const pR = round2(Math.max(pL + 1, surfaceRect.right - insetX));
  const pB = round2(Math.max(pT + 1, surfaceRect.bottom - insetY));
  const plot: BoxRect = {
    left: pL,
    top: pT,
    right: pR,
    bottom: pB,
    width: round2(pR - pL),
    height: round2(pB - pT),
    midX: round2((pL + pR) / 2),
    midY: round2((pT + pB) / 2),
  };

  const empty: 'yes' | 'no' | 'unknown' = hasEmptyState ? 'yes' : hasLoading ? 'unknown' : 'no';

  return { ticks, legend, axis, empty, plot, exclude };
}

/**
 * Collects bounded `plot` witnesses for `empty-chart-canvas`.
 * Never inspects library internals or full SVG `<path>` subtrees.
 */
export function collectChartWitnesses(options: CollectChartOptions): CollectChartResult {
  const { root, doc, vw, vh, scopeId, frameId, cache } = options;
  const maxWitnesses = Math.min(MAX_PLOT_WITNESSES, Math.max(1, options.maxWitnesses ?? MAX_PLOT_WITNESSES));

  const witnesses: PlotWitness[] = [];
  let truncated = false;

  const candidates = root.querySelectorAll('canvas, svg');
  for (let i = 0; i < candidates.length; i++) {
    const surface = candidates[i];
    if (witnesses.length >= maxWitnesses) {
      truncated = true;
      break;
    }
    if (isHiddenOrBusy(surface, cache)) continue;

    const rawRect = cache.getRect(surface);
    if (rawRect.width < MIN_PLOT_WIDTH || rawRect.height < MIN_PLOT_HEIGHT) continue;
    if (!intersectsViewport(rawRect.left, rawRect.top, rawRect.right, rawRect.bottom, vw, vh)) continue;

    const surfaceRect = toBoxRect(rawRect);
    const container = findChartContainer(surface, root);
    const meta = inspectChartMetadata(container, surface, surfaceRect, cache);

    if (meta.plot.width < MIN_PLOT_WIDTH || meta.plot.height < MIN_PLOT_HEIGHT) continue;
    // Require structural chart evidence (ticks, legend, or explicit marker) so generic icons/hero canvases are ignored.
    if (meta.ticks < 2 && !meta.legend && meta.axis !== 'explicit') continue;

    const idx = witnesses.length + 1;
    witnesses.push({
      kind: 'plot',
      frameId,
      subject: {
        id: `W-plot-${idx}`,
        scope: scopeId,
        container: buildRealmSelector(container),
        selector: buildRealmSelector(surface),
        rect: surfaceRect,
      },
      plot: meta.plot,
      ticks: meta.ticks,
      legend: meta.legend,
      axis: meta.axis,
      empty: meta.empty,
      exclude: meta.exclude,
    });
  }

  void doc;
  return { witnesses, truncated };
}
