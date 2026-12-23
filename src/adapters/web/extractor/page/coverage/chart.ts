import type { BoxRect } from '../../../../../core/types/bounds.js';
import type { Witness } from '../../../../../core/types/paint.js';
import { intersectsViewport } from '../../../page-shared/clip.js';
import { round2, toBoxRect } from '../../../page-shared/realm.js';
import type { ElementReadCache } from '../../../page-shared/rect-style.js';
import {
  buildRealmSelector,
  getComposedParentInRealm,
  getEffectiveClipRectInRealm,
  getEffectiveOpacity,
  intersectBoxRectsInRealm,
  isDisabledOrInertInRealm,
  MAX_PLOT_WITNESSES_GLOBAL,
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

  // Bounded SVG text check (reads only `<text>` labels, never walks `<path>`).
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

  let textScanTruncated = false;

  // Fast bounded native textContent scan on container ensures empty-state text (e.g. `<strong>No Data</strong>`
  // after 125 spacer `<i>` nodes) is NEVER missed due to tree-walker node caps!
  const containerAllText = (container.textContent ?? '').slice(0, 16384);
  if (EMPTY_TEXT_RE.test(containerAllText)) {
    hasEmptyState = true;
  }

  // Bounded text-node walk inside container for numeric ticks, legend, and visible empty-state overlays.
  const textWalker = doc.createTreeWalker(container, 4 /* SHOW_TEXT */);
  let tNode = textWalker.nextNode();
  let tScanned = 0;
  while (tNode) {
    if (tScanned >= 120) {
      textScanTruncated = true;
      break;
    }
    tScanned++;
    const parentEl = tNode.parentElement;
    if (parentEl && !surface.contains(parentEl) && parentEl !== surface) {
      if (getEffectiveOpacity(parentEl, cache.getStyle) >= 0.05) {
        const txt = safeTrim(tNode.nodeValue);
        if (txt.length > 0) {
          if (EMPTY_TEXT_RE.test(txt)) {
            hasEmptyState = true;
          } else if (isNumericOrAxisTick(txt)) {
            domTicks++;
            const r = cache.getRect(parentEl);
            if (r.width > 0 && r.height > 0 && exclude.length < 16) {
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

  // Use 0px inset when ticks live outside the canvas (DOM/explicit) so edge-row data series (e.g. y=1)
  // are 100% covered! Use modest inset only for internal SVG axis labels.
  const insetX = axis === 'svg' ? Math.min(16, Math.max(4, Math.round(surfaceRect.width * 0.04))) : 0;
  const insetY = axis === 'svg' ? Math.min(14, Math.max(4, Math.round(surfaceRect.height * 0.05))) : 0;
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

    budget.plotCount++;
    witnesses.push({
      kind: 'plot',
      frameId,
      subject: {
        id: budget.nextWitnessId('W-plot'),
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

  return { witnesses, truncated };
}
