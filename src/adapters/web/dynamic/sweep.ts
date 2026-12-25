import { randomUUID } from 'node:crypto';
import type { Page } from 'playwright';
import {
  buildResponsiveSweepWidths,
  detectSweepCrushesInTriple,
  detectSweepFractures,
  MAX_ADJACENT_SWEEP_SUMMARIES,
  MAX_SWEEP_WIDTHS,
  SlidingSweepWindow,
  type ResponsiveSweepAnalysis,
  type SweepAtomSummary,
  type SweepNonMonotonicCrush,
  type SweepScalarMetrics,
  type SweepWidthSummary,
} from '../../../core/dynamic/sweep.js';
import { analyzeAtomsAndOptical } from '../../../core/pipeline.js';
import type { ReportLang } from '../../../core/types/base.js';
import type { AnalyzerOptions } from '../../../core/types/config.js';
import { decodeDomExtractResult } from '../extractor/wire/decode.js';
import {
  decodeDynamic,
  type DynamicCollectOptions,
  type DynamicCollectResult,
} from '../extractor/wire/dynamic/decode.js';
import { collectDynamic } from '../programs/collectDynamic.js';
import { extractVisualAtomsInBrowser } from '../programs/extractVisualAtomsInBrowser.js';
import { waitAnimationFramesInBrowser } from '../programs/waitAnimationFramesInBrowser.js';

export interface RunResponsiveSweepOptions {
  /** Fixed viewport height across all sweep widths. Default: current viewport height or 900. */
  readonly height?: number;
  /** Optional custom width ladder override (defaults to standard 7 widths + `@media ±1px`). */
  readonly baseWidths?: readonly number[];
  /** Hard cap on sweep widths evaluated (1..12, default 12). */
  readonly maxWidths?: number;
  /** Extra settle wait after each viewport resize in ms (default 50). */
  readonly settleMs?: number;
  /** Optional analyzer options passed to geometry analysis at each width. */
  readonly analyzerOptions?: AnalyzerOptions;
  readonly lang?: ReportLang;
  /**
   * Optional `collectDynamic` browser function override (defaults to the linked `collectDynamic` program).
   */
  readonly collectDynamicFn?: (opts?: DynamicCollectOptions) => DynamicCollectResult;
}

export interface ResponsiveSweepRunResult {
  readonly analysis: ResponsiveSweepAnalysis;
  /** Strictly bounded to at most 3 adjacent full summaries (never retains all 12 widths' atom lists). */
  readonly summaries: readonly SweepWidthSummary[];
  /** Lightweight scalar-only metrics per evaluated width (zero atom arrays). */
  readonly widthMetrics: readonly SweepScalarMetrics[];
  readonly mediaWidthsDiscovered: readonly number[];
  readonly mediaTruncated: boolean;
  readonly skippedCrossOriginSheets: number;
  /** Sliding window snapshot confirming at most 3 adjacent summaries retained. */
  readonly trailingWindowSize: number;
}

function buildSweepAtomIdentity(atom: {
  domNodeId?: string;
  testId?: string;
  selector: string;
  kind: string;
  regionId?: string;
  text?: string;
  label?: string;
}): string {
  // `domNodeId` is resolved in-browser against the full DOM root (including hidden `display:none`
  // siblings) with priority: root-unique `id` -> root-unique `data-testid` -> persistent WeakMap Element ID.
  if (atom.domNodeId) return `${atom.kind}:${atom.domNodeId}`;
  if (atom.testId) return `test:${atom.testId}`;
  if (atom.selector.startsWith('#') && !atom.selector.includes(' ')) {
    return `${atom.kind}:${atom.selector}`;
  }
  const normText = (atom.text ?? atom.label ?? '').replace(/\s+/g, ' ').trim().slice(0, 48);
  const region = atom.regionId ?? '';
  return normText
    ? `${atom.kind}:${region}:${atom.selector}:${normText}`
    : `${atom.kind}:${region}:${atom.selector}`;
}

/**
 * Single-page reload-free Responsive Sweep runner.
 *
 * Reuses a single exclusive Playwright Page, extracts `@media` ±1px critical widths,
 * resizes descending across at most 12 deduplicated widths, runs bounded geometry analysis
 * at each width, maintains a 3-slot sliding window of adjacent summaries, and restores the
 * original viewport size inside `finally`.
 */
export async function runResponsiveSweep(
  page: Page,
  options: RunResponsiveSweepOptions = {},
): Promise<ResponsiveSweepRunResult> {
  const originalViewport = page.viewportSize() ?? { width: 1280, height: 800 };
  const fixedHeight = options.height ?? originalViewport.height;
  const maxWidths = Math.max(
    1,
    Math.min(MAX_SWEEP_WIDTHS, Math.floor(options.maxWidths ?? MAX_SWEEP_WIDTHS)),
  );
  const hasExplicitSettle = options.settleMs !== undefined;
  const settleMs = Math.max(0, Math.min(2000, Math.floor(options.settleMs ?? 80)));
  const lang: ReportLang = options.lang === 'en' ? 'en' : 'zh';

  // 1. Discover same-origin `@media` critical widths once without reloading
  const collectFn = options.collectDynamicFn ?? collectDynamic;
  const rawDynamic = await page.evaluate(collectFn, {
    includeStyles: false,
    includeLandmarks: false,
    includeMediaQueries: true,
  });
  const decoded = decodeDynamic(rawDynamic);
  const mediaFacts = decoded.mediaQueries ?? {
    criticalWidths: [],
    sheetsScanned: 0,
    skippedCrossOriginSheets: 0,
    rulesScanned: 0,
    truncated: false,
  };

  const plannedWidths = buildResponsiveSweepWidths(mediaFacts.criticalWidths, {
    maxWidths,
    baseWidths: options.baseWidths,
  });

  const slidingWindow = new SlidingSweepWindow();
  const widthMetrics: SweepScalarMetrics[] = [];
  const crushes: SweepNonMonotonicCrush[] = [];
  const seenCrushes = new Set<string>();
  const sweepSessionId = randomUUID();

  try {
    for (const width of plannedWidths) {
      await page.setViewportSize({ width, height: fixedHeight });
      await page.evaluate(waitAnimationFramesInBrowser, {
        frames: 2,
        ...(hasExplicitSettle ? {} : { settleTransitionsMs: 260 }),
      });
      if (settleMs > 0) {
        await page.waitForTimeout(settleMs);
      }
      if (!hasExplicitSettle) {
        await page.evaluate(waitAnimationFramesInBrowser, {
          frames: 1,
          settleTransitionsMs: 220,
        });
      }

      const rawExtract = await page.evaluate(extractVisualAtomsInBrowser<true>, {
        returnJsonString: true as const,
        includeWebTargets: false,
        sweepSessionId,
      });
      const extracted = decodeDomExtractResult(rawExtract);

      const core = analyzeAtomsAndOptical({
        atoms: extracted.atoms,
        viewport: extracted.viewport,
        platform: 'web',
        unit: 'px',
        scaleFactor: 1,
        pageMeta: extracted.pageMeta,
        lang,
        stats: extracted.stats,
        analyzerOptions: options.analyzerOptions,
        checkPillOptical: false,
      });

      let overflowFindingCount = 0;
      let collisionFindingCount = 0;
      for (const f of core.findings) {
        if (
          f.rule === 'horizontal-page-overflow' ||
          f.rule === 'responsive-stretch-overflow' ||
          f.rule === 'content-clipped-or-overflow' ||
          f.rule === 'viewport-edge-flush'
        ) {
          overflowFindingCount++;
        } else if (
          f.rule === 'element-overlap' ||
          f.rule === 'block-gap-collapsed' ||
          f.rule === 'element-crowded'
        ) {
          collisionFindingCount++;
        }
      }

      const horizontalOverflowPx = Math.max(0, extracted.pageMeta?.horizontalOverflowPx ?? 0);

      const scalarMetrics: SweepScalarMetrics = {
        width,
        height: fixedHeight,
        findingCount: core.findings.length,
        overflowFindingCount,
        collisionFindingCount,
        horizontalOverflowPx,
        gridScore: core.metrics.gridScore,
      };
      widthMetrics.push(scalarMetrics);

      // Keep bounded atom summaries (at most 128 primary controls/cards) ONLY inside the 3-slot sliding window
      const atomSummaries: SweepAtomSummary[] = [];
      for (let i = 0; i < extracted.atoms.length && atomSummaries.length < 128; i++) {
        const a = extracted.atoms[i];
        if (a.kind !== 'card' && a.kind !== 'control') continue;
        atomSummaries.push({
          identity: buildSweepAtomIdentity(a),
          selector: a.selector,
          kind: a.kind,
          rect: a.rect,
        });
      }

      const summary: SweepWidthSummary = {
        ...scalarMetrics,
        atoms: atomSummaries,
      };

      const windowSlice = slidingWindow.push(summary);
      if (windowSlice.length === MAX_ADJACENT_SWEEP_SUMMARIES) {
        crushes.push(
          ...detectSweepCrushesInTriple(
            windowSlice[0],
            windowSlice[1],
            windowSlice[2],
            seenCrushes,
            lang,
          ),
        );
      }
    }
  } finally {
    await page.setViewportSize(originalViewport).catch(() => {});
    await page.evaluate(waitAnimationFramesInBrowser, { frames: 1 }).catch(() => {});
  }

  const fractures = detectSweepFractures(widthMetrics, lang);
  const analysis: ResponsiveSweepAnalysis = {
    widthsEvaluated: widthMetrics.map((m) => m.width),
    fractures,
    crushes,
    affectsScore: false,
    affectsGate: false,
  };

  const retainedSummaries = [...slidingWindow.current()];

  return {
    analysis,
    summaries: retainedSummaries,
    widthMetrics,
    mediaWidthsDiscovered: mediaFacts.criticalWidths,
    mediaTruncated: mediaFacts.truncated,
    skippedCrossOriginSheets: mediaFacts.skippedCrossOriginSheets,
    trailingWindowSize: retainedSummaries.length,
  };
}
