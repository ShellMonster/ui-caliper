import type { BoxRect } from '../../../../../core/types/bounds.js';
import type { Witness } from '../../../../../core/types/paint.js';
import { intersectsViewport } from '../../../page-shared/clip.js';
import { round2, toBoxRect } from '../../../page-shared/realm.js';
import type { ElementReadCache } from '../../../page-shared/rect-style.js';
import { MAX_PLOT_EXCLUDE_BOXES } from '../../wire/limits.js';
import {
  buildRealmSelector,
  getComposedParentInRealm,
  getEffectiveClipRectInRealm,
  getEffectiveOpacity,
  intersectBoxRectsInRealm,
  isDisabledOrInertInRealm,
  MAX_PLOT_WITNESSES_GLOBAL,
  parseCssPx,
  safeIncludes,
  safeLower,
  safeTrim,
  type ScopeDomIndex,
  type SharedCoverageBudget,
} from './safe-proto.js';

export const MAX_PLOT_WITNESSES = MAX_PLOT_WITNESSES_GLOBAL;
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
  readonly domIndex: ScopeDomIndex;
  readonly budget: SharedCoverageBudget;
  readonly maxWitnesses?: number;
}

export interface CollectChartResult {
  readonly witnesses: readonly PlotWitness[];
  readonly truncated: boolean;
}

const NUMERIC_TICK_RE = /^[-+]?[$¥€£]?\d+(?:[.,]\d+)?[%kKmMbB]?$/;
const DATE_TICK_RE = /^(?:\d{4}[-/]\d{1,2}(?:[-/]\d{1,2})?|\d{1,2}[-/]\d{1,2}|\d{1,2}:\d{2})$/;
const EMPTY_TEXT_RE = /(?:no data|no results|empty|暂无数据|无数据|暂无记录|loading|加载中)/i;
const NON_VISUAL_TEXT_TAGS = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE']);
const MAX_CHART_TEXT_NODES_VISITED = 1000;
const MAX_CHART_MEANINGFUL_TEXT_NODES = 120;

function isChartTextHidden(el: Element, boundary: Element, cache: ElementReadCache): boolean {
  let cur: Element | null = el;
  let hops = 0;
  while (cur && hops < 24) {
    hops++;
    if (NON_VISUAL_TEXT_TAGS.has(cur.tagName)) return true;
    if (cur.hasAttribute('hidden') || cur.getAttribute('aria-hidden') === 'true') return true;
    const cs = cache.getStyle(cur);
    if (cs.display === 'none' || cs.visibility === 'hidden' || cs.visibility === 'collapse') {
      return true;
    }
    if (cur === boundary) break;
    cur = getComposedParentInRealm(cur);
  }
  return getEffectiveOpacity(el, cache.getStyle) < 0.05;
}

function isNumericOrAxisTick(text: string): boolean {
  const t = safeTrim(text);
  if (t.length === 0 || t.length > 16) return false;
  return NUMERIC_TICK_RE.test(t) || DATE_TICK_RE.test(t);
}

function findChartContainer(surface: Element, root: Element): Element {
  let cur: Element | null = getComposedParentInRealm(surface);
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
    cur = getComposedParentInRealm(cur);
  }
  return best;
}

function isHiddenOrBusy(el: Element, cache: ElementReadCache): boolean {
  if (isDisabledOrInertInRealm(el)) return true;
  if (getEffectiveOpacity(el, cache.getStyle) < 0.05) return true;
  let cur: Element | null = el;
  let hops = 0;
  while (cur && hops < 16) {
    hops++;
    if (cur.getAttribute('aria-busy') === 'true') return true;
    cur = getComposedParentInRealm(cur);
  }
  return false;
}

function inspectChartMetadata(
  container: Element,
  surface: Element,
  surfaceRect: BoxRect,
  doc: Document,
  cache: ElementReadCache,
): {
  ticks: number;
  legend: boolean;
  axis: 'dom' | 'svg' | 'raster-confirmed' | 'explicit';
  empty: 'yes' | 'no' | 'unknown';
  plot: BoxRect;
  exclude: BoxRect[];
  textScanTruncated: boolean;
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

  // Bounded SVG text check (reads only visible `<text>` labels, never walks `<path>`).
  if (surface.tagName === 'svg' || surface.tagName === 'SVG') {
    const svgTexts = surface.querySelectorAll('text');
    const limit = Math.min(svgTexts.length, 64);
    for (let i = 0; i < limit; i++) {
      const t = svgTexts[i];
      if (isChartTextHidden(t, surface, cache)) continue;
      const txt = safeTrim(t.textContent);
      if (EMPTY_TEXT_RE.test(txt)) hasEmptyState = true;
      else if (isNumericOrAxisTick(txt)) {
        svgTicks++;
        const r = cache.getRect(t);
        if (r.width > 0 && r.height > 0 && exclude.length < MAX_PLOT_EXCLUDE_BOXES) {
          exclude.push(toBoxRect(r));
        }
      }
    }
  }

  let textScanTruncated = false;

  // Walk VISIBLE text nodes ONLY (explicitly skipping `<script>`, `<style>`, `<noscript>`,
  // `<template>`, `[hidden]`, `[aria-hidden="true"]`, `display:none`, `visibility:hidden`, `opacity:0`).
  // Whitespace-only spacer nodes (e.g. 125 `<i> </i>` nodes) do not consume the meaningful-text budget
  // while total visited nodes remain strictly bounded at `MAX_CHART_TEXT_NODES_VISITED`.
  const textWalker = doc.createTreeWalker(container, 4 /* SHOW_TEXT */);
  let tNode = textWalker.nextNode();
  let totalVisited = 0;
  let meaningfulScanned = 0;
  while (tNode) {
    if (totalVisited >= MAX_CHART_TEXT_NODES_VISITED || meaningfulScanned >= MAX_CHART_MEANINGFUL_TEXT_NODES) {
      textScanTruncated = true;
      break;
    }
    totalVisited++;
    const parentEl = tNode.parentElement;
    if (parentEl && !surface.contains(parentEl) && parentEl !== surface) {
      const txt = safeTrim(tNode.nodeValue);
      if (txt.length > 0 && !isChartTextHidden(parentEl, container, cache)) {
        meaningfulScanned++;
        if (EMPTY_TEXT_RE.test(txt)) {
          hasEmptyState = true;
        } else if (isNumericOrAxisTick(txt)) {
          domTicks++;
          const r = cache.getRect(parentEl);
          if (r.width > 0 && r.height > 0 && exclude.length < MAX_PLOT_EXCLUDE_BOXES) {
            exclude.push(toBoxRect(r));
          }
        } else if (
          parentEl.getAttribute('data-legend') !== null ||
          safeIncludes(safeLower(parentEl.getAttribute('aria-label')), 'legend') ||
          (parentEl.tagName === 'LI' && txt.length <= 32)
        ) {
          legend = true;
        }
      }
    }
    tNode = textWalker.nextNode();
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

  // Subtract CSS border + padding from surface border-box without cropping `<canvas>` data rows!
  // Outer 1px perimeter border frames are distinguished geometrically in `inspectChartPlotPixels`,
  // preserving edge-row series at `y = 0` and `y = 1` (including subpixel canvas origins).
  const surfaceStyle = cache.getStyle(surface);
  const bl = parseCssPx(surfaceStyle.borderLeftWidth);
  const bt = parseCssPx(surfaceStyle.borderTopWidth);
  const br = parseCssPx(surfaceStyle.borderRightWidth);
  const bb = parseCssPx(surfaceStyle.borderBottomWidth);
  const pl = parseCssPx(surfaceStyle.paddingLeft);
  const pt = parseCssPx(surfaceStyle.paddingTop);
  const pr = parseCssPx(surfaceStyle.paddingRight);
  const pb = parseCssPx(surfaceStyle.paddingBottom);
  const contentL = surfaceRect.left + bl + pl;
  const contentT = surfaceRect.top + bt + pt;
  const contentR = Math.max(contentL + 1, surfaceRect.right - br - pr);
  const contentB = Math.max(contentT + 1, surfaceRect.bottom - bb - pb);
  const contentW = contentR - contentL;
  const contentH = contentB - contentT;

  const insetX = axis === 'svg' ? Math.min(16, Math.max(4, Math.round(contentW * 0.04))) : 0;
  const insetY = axis === 'svg' ? Math.min(14, Math.max(4, Math.round(contentH * 0.05))) : 0;
  const pL = round2(contentL + insetX);
  const pT = round2(contentT + insetY);
  const pR = round2(Math.max(pL + 1, contentR - insetX));
  const pB = round2(Math.max(pT + 1, contentB - insetY));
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

  const empty: 'yes' | 'no' | 'unknown' = hasEmptyState
    ? 'yes'
    : hasLoading || textScanTruncated
      ? 'unknown'
      : 'no';

  return { ticks, legend, axis, empty, plot, exclude, textScanTruncated };
}

/**
 * Collects bounded `plot` witnesses for `empty-chart-canvas` using the shared `ScopeDomIndex`
 * and `SharedCoverageBudget`.
 */
export function collectChartWitnesses(options: CollectChartOptions): CollectChartResult {
  const { root, doc, vw, vh, scopeId, frameId, cache, domIndex, budget } = options;
  const maxWitnesses = Math.min(MAX_PLOT_WITNESSES, Math.max(1, options.maxWitnesses ?? MAX_PLOT_WITNESSES));

  const witnesses: PlotWitness[] = [];
  let truncated = false;

  for (let i = 0; i < domIndex.surfaces.length; i++) {
    const surface = domIndex.surfaces[i];
    if (budget.plotCount >= maxWitnesses) {
      truncated = true;
      break;
    }
    if (isHiddenOrBusy(surface, cache)) continue;

    const rawRect = cache.getRect(surface);
    if (rawRect.width < MIN_PLOT_WIDTH || rawRect.height < MIN_PLOT_HEIGHT) continue;
    if (!intersectsViewport(rawRect.left, rawRect.top, rawRect.right, rawRect.bottom, vw, vh)) continue;

    const surfaceRect = toBoxRect(rawRect);
    // Verify canvas is NOT clipped by an overflow ancestor or viewport (off-clip ink cannot be inspected!).
    const effectiveClip = getEffectiveClipRectInRealm(surface, vw, vh, cache);
    const visibleSurface = intersectBoxRectsInRealm(surfaceRect, effectiveClip);
    if (
      !visibleSurface ||
      visibleSurface.width < surfaceRect.width - 2 ||
      visibleSurface.height < surfaceRect.height - 2
    ) {
      continue;
    }

    const container = findChartContainer(surface, root);
    const meta = inspectChartMetadata(container, surface, surfaceRect, doc, cache);
    if (meta.textScanTruncated) truncated = true;

    if (meta.plot.width < MIN_PLOT_WIDTH || meta.plot.height < MIN_PLOT_HEIGHT) continue;
    if (meta.ticks < 2 && !meta.legend && meta.axis !== 'explicit') continue;

    const beforeStrTrunc = budget.stringTruncated;
    const containerSel = buildRealmSelector(container, budget);
    const surfaceSel = buildRealmSelector(surface, budget);
    if (budget.stringTruncated && !beforeStrTrunc) truncated = true;
    budget.plotCount++;
    witnesses.push({
      kind: 'plot',
      frameId,
      subject: {
        id: budget.nextWitnessId('W-plot'),
        scope: scopeId,
        container: containerSel,
        selector: surfaceSel,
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

  return { witnesses, truncated };
}
