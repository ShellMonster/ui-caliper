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
import { analyzeAtomsAndOptical084 } from '../../../core/pipeline.js';
import type { ReportLang } from '../../../core/types/base.js';
import type { AnalyzerOptions084 } from '../../../core/types/config.js';
import { unpackExtractedVisualAtomsResult } from '../extractor/wire/decode.js';
import {
  decodeDynamic,
  type DynamicCollectOptions,
  type DynamicCollectResult,
} from '../extractor/wire/dynamic/decode.js';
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
  readonly analyzerOptions?: AnalyzerOptions084;
  readonly lang?: ReportLang;
  /**
   * Optional compiled `collectDynamic` browser function (injected from linked program in Step C
   * or `compileTestBrowserEntry` in tests). Falls back to reading media widths cleanly when omitted.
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

/**
 * Strictly self-contained browser callback with ZERO nested named functions or variable-assigned
 * arrows so `tsx` / esbuild `keepNames` never injects `__name(...)` references inside the body.
 */
function defaultMediaExtractorInPage(): DynamicCollectResult {
  const MAX_SHEETS = 32;
  const MAX_RULES = 2000;
  const MAX_DEPTH = 4;
  const MAX_BREAKPOINTS = 64;
  const MEDIA_INITIAL_FONT_SIZE_PX = 16;

  const widths = new Set<number>();
  let sheetsScanned = 0;
  let skippedCrossOriginSheets = 0;
  let rulesScanned = 0;
  let truncated = false;

  const pendingTexts: string[] = [];
  const sheets = document.styleSheets;
  if (sheets.length > MAX_SHEETS) truncated = true;
  const sheetCount = Math.min(sheets.length, MAX_SHEETS);
  const base = document.baseURI || document.location?.href || 'about:blank';
  const docOrigin = document.location?.origin;

  for (let i = 0; i < sheetCount; i++) {
    const sheet = sheets[i];
    if (!sheet || sheet.disabled) continue;
    const href = sheet.href;
    let sameOrigin = true;
    if (href) {
      try {
        const parsed = new URL(href, base);
        sameOrigin = Boolean(docOrigin && docOrigin !== 'null' && parsed.origin === docOrigin);
      } catch {
        sameOrigin = false;
      }
    }
    if (!sameOrigin) {
      skippedCrossOriginSheets++;
      continue;
    }
    if (sheet.media?.mediaText) pendingTexts.push(sheet.media.mediaText);
    try {
      const rootRules = sheet.cssRules;
      sheetsScanned++;
      if (rootRules) {
        const stack: Array<{ readonly list: CSSRuleList; readonly depth: number }> = [
          { list: rootRules, depth: 0 },
        ];
        while (stack.length > 0) {
          const item = stack.pop()!;
          if (item.depth > MAX_DEPTH) {
            truncated = true;
            continue;
          }
          const rules = item.list;
          for (let j = 0; j < rules.length; j++) {
            if (rulesScanned >= MAX_RULES) {
              truncated = true;
              break;
            }
            rulesScanned++;
            const r = rules[j];
            if (!r) continue;
            if (r.type === 4) {
              const mr = r as CSSMediaRule;
              const text = mr.conditionText ?? mr.media?.mediaText ?? '';
              if (text) pendingTexts.push(text);
              try {
                if (mr.cssRules && mr.cssRules.length > 0) {
                  stack.push({ list: mr.cssRules, depth: item.depth + 1 });
                }
              } catch {
                // Ignore inaccessible nested rules
              }
            } else if ('cssRules' in r) {
              try {
                const nested = (r as CSSGroupingRule).cssRules;
                if (nested && nested.length > 0) {
                  stack.push({ list: nested, depth: item.depth + 1 });
                }
              } catch {
                // Ignore inaccessible grouping rules
              }
            }
          }
          if (rulesScanned >= MAX_RULES) break;
        }
      }
    } catch {
      skippedCrossOriginSheets++;
    }
  }

  for (let t = 0; t < pendingTexts.length; t++) {
    const text = pendingTexts[t];
    const matches: Array<{ readonly raw: number; readonly unit: string; readonly delta: -1 | 1 }> = [];
    const classicRe = /\(\s*(min-width|max-width)\s*:\s*([0-9]+(?:\.[0-9]+)?)\s*(px|em|rem)\s*\)/gi;
    let m: RegExpExecArray | null;
    while ((m = classicRe.exec(text)) !== null) {
      matches.push({
        raw: Number(m[2]),
        unit: m[3].toLowerCase(),
        delta: m[1].toLowerCase() === 'min-width' ? -1 : 1,
      });
    }
    const rangeRightRe = /\bwidth\s*(>=|<=|>|<)\s*([0-9]+(?:\.[0-9]+)?)\s*(px|em|rem)\b/gi;
    while ((m = rangeRightRe.exec(text)) !== null) {
      matches.push({
        raw: Number(m[2]),
        unit: m[3].toLowerCase(),
        delta: m[1] === '>=' || m[1] === '<' ? -1 : 1,
      });
    }
    const rangeLeftRe = /\b([0-9]+(?:\.[0-9]+)?)\s*(px|em|rem)\s*(<=|>=|<|>)\s*width\b/gi;
    while ((m = rangeLeftRe.exec(text)) !== null) {
      matches.push({
        raw: Number(m[1]),
        unit: m[2].toLowerCase(),
        delta: m[3] === '<=' || m[3] === '>' ? -1 : 1,
      });
    }
    for (let k = 0; k < matches.length; k++) {
      const entry = matches[k];
      if (!Number.isFinite(entry.raw) || entry.raw <= 0) continue;
      let px: number | null = null;
      if (entry.unit === 'px') px = Math.round(entry.raw);
      else if (entry.unit === 'em' || entry.unit === 'rem') {
        px = Math.round(entry.raw * MEDIA_INITIAL_FONT_SIZE_PX);
      }
      if (px === null) continue;
      if (px >= 200 && px <= 3840) widths.add(px);
      const adj = px + entry.delta;
      if (adj >= 200 && adj <= 3840) widths.add(adj);
    }
  }

  const sortedDesc = [...widths].sort((a, b) => b - a);
  if (sortedDesc.length > MAX_BREAKPOINTS) truncated = true;
  return {
    wireVersion: 2,
    mediaQueries: {
      criticalWidths: sortedDesc.slice(0, MAX_BREAKPOINTS),
      sheetsScanned,
      skippedCrossOriginSheets,
      rulesScanned,
      truncated,
    },
  };
}

function buildSweepAtomIdentity(atom: {
  testId?: string;
  selector: string;
  kind: string;
}): string {
  return atom.testId ? `test:${atom.testId}` : `${atom.kind}:${atom.selector}`;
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
  const settleMs = Math.max(0, Math.min(2000, Math.floor(options.settleMs ?? 50)));
  const lang: ReportLang = options.lang === 'en' ? 'en' : 'zh';

  // 1. Discover same-origin `@media` critical widths once without reloading
  const rawDynamic = options.collectDynamicFn
    ? await page.evaluate(options.collectDynamicFn, {
        includeStyles: false,
        includeLandmarks: false,
        includeMediaQueries: true,
      })
    : await page.evaluate(defaultMediaExtractorInPage);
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

  try {
    for (const width of plannedWidths) {
      await page.setViewportSize({ width, height: fixedHeight });
      await page.evaluate(waitAnimationFramesInBrowser, { frames: 2 });
      if (settleMs > 0) {
        await page.waitForTimeout(settleMs);
      }

      const rawExtract = await page.evaluate(extractVisualAtomsInBrowser<true>, {
        returnJsonString: true as const,
        includeWebTargets: false,
      });
      const extracted = unpackExtractedVisualAtomsResult(rawExtract);

      const core = analyzeAtomsAndOptical084({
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
