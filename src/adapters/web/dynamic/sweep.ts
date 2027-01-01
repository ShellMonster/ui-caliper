import { randomUUID } from 'node:crypto';
import type { Page } from 'playwright';
import {
  buildResponsiveSweepWidths,
  detectSweepCrushesInTriple,
  detectSweepFractures,
  detectSweepNarrowDegradations,
  detectSweepTypographyScaling,
  MAX_ADJACENT_SWEEP_SUMMARIES,
  MAX_SWEEP_ATOM_SUMMARIES,
  MAX_SWEEP_COLLISION_PAIRS,
  MAX_SWEEP_WIDTHS,
  SlidingSweepWindow,
  type ResponsiveSweepAnalysis,
  type SweepAtomSummary,
  type SweepCollisionPair,
  type SweepNarrowDegradation,
  type SweepNonMonotonicCrush,
  type SweepScalarMetrics,
  type SweepTypographyTrackWidth,
  type SweepWidthSummary,
} from '../../../core/dynamic/sweep.js';
import { compareCanonicalStrings } from '../../../core/order.js';
import { analyzeAtomsAndOptical } from '../../../core/pipeline.js';
import { buildSpatialIndex } from '../../../core/spatial-index.js';
import type { VisualAtom } from '../../../core/types/atom.js';
import type { ReportLang } from '../../../core/types/base.js';
import type { AnalyzerOptions } from '../../../core/types/config.js';
import type { TypographySample } from '../../../core/types/typography.js';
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

interface SweepOverflowProbeInput {
  readonly selector: string;
  readonly isRtl: boolean;
}

interface SweepOverflowProbeEntry {
  readonly isEllipsisTruncated: boolean;
  readonly ellipsisOverflowPx: number;
  readonly rightClipOverflowPx: number;
  readonly hasHorizontalScrollAncestor: boolean;
}

interface SweepOverflowProbeResult {
  readonly actualLayoutWidth: number;
  readonly entries: readonly SweepOverflowProbeEntry[];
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

function collectCollisionPairs(
  retainedEntries: readonly { readonly atom: VisualAtom; readonly identity: string }[],
): { readonly pairs: SweepCollisionPair[]; readonly truncated: boolean } {
  const leafEntries = retainedEntries.filter(
    (e) => e.atom.kind === 'control' || e.atom.kind === 'heading',
  );
  if (leafEntries.length < 2) return { pairs: [], truncated: false };

  const spatial = buildSpatialIndex(
    leafEntries.map((entry, idx) => ({
      minX: entry.atom.rect.left,
      minY: entry.atom.rect.top,
      maxX: entry.atom.rect.right,
      maxY: entry.atom.rect.bottom,
      orderKey: idx,
      value: idx,
    })),
  );

  const pairs: SweepCollisionPair[] = [];
  const seenPairKeys = new Set<string>();
  let truncated = false;

  for (let i = 0; i < leafEntries.length; i++) {
    const a = leafEntries[i];
    const r = a.atom.rect;
    const hits = spatial.queryRect(r.left, r.top, r.right, r.bottom);
    for (const j of hits) {
      if (j <= i) continue;
      const b = leafEntries[j];
      if ((a.atom.fixedOverlayGroupId ?? '') !== (b.atom.fixedOverlayGroupId ?? '')) continue;
      if (
        a.atom.ancestorAtomIds.includes(b.atom.id) ||
        b.atom.ancestorAtomIds.includes(a.atom.id)
      ) {
        continue;
      }
      const ovW = Math.min(a.atom.rect.right, b.atom.rect.right) - Math.max(a.atom.rect.left, b.atom.rect.left);
      const ovH = Math.min(a.atom.rect.bottom, b.atom.rect.bottom) - Math.max(a.atom.rect.top, b.atom.rect.top);
      if (ovW <= 1 || ovH <= 1) continue;

      const [idA, idB, selectorA, selectorB] =
        compareCanonicalStrings(a.identity, b.identity) <= 0
          ? [a.identity, b.identity, a.atom.selector, b.atom.selector]
          : [b.identity, a.identity, b.atom.selector, a.atom.selector];
      const pk = `${idA}\0${idB}`;
      if (seenPairKeys.has(pk)) continue;
      seenPairKeys.add(pk);
      if (pairs.length >= MAX_SWEEP_COLLISION_PAIRS) {
        truncated = true;
        return { pairs, truncated };
      }
      pairs.push({ idA, idB, selectorA, selectorB });
    }
  }

  return { pairs, truncated };
}

/**
 * Self-contained read-only browser probe measuring real Range ellipsis overflow and hard
 * right/left-edge clipping for at most 128 sweep elements (zero DOM mutation, zero extra shots).
 */
function probeSweepElementOverflowsInBrowser(
  targets: readonly SweepOverflowProbeInput[],
): SweepOverflowProbeResult {
  const actualLayoutWidth =
    Math.round(document.documentElement?.clientWidth || window.innerWidth || 0);
  const vw = actualLayoutWidth || window.innerWidth || 0;
  const entries: SweepOverflowProbeEntry[] = [];

  for (let i = 0; i < targets.length; i++) {
    const t = targets[i];
    let el: Element | null = null;
    try {
      const matches = document.querySelectorAll(t.selector);
      if (matches.length === 1) el = matches[0];
    } catch {
      el = null;
    }
    if (!el) {
      entries.push({
        isEllipsisTruncated: false,
        ellipsisOverflowPx: 0,
        rightClipOverflowPx: 0,
        hasHorizontalScrollAncestor: false,
      });
      continue;
    }

    let isEllipsisTruncated = false;
    let ellipsisOverflowPx = 0;
    let hasHorizontalScrollAncestor = false;
    let minClipRight = vw;
    let maxClipLeft = 0;

    // Inspect self and up to 8 descendant spans for real nowrap+ellipsis Range overflow.
    const checkEllipsisCandidates: Element[] = [el];
    if (el.children.length > 0) {
      const spans = el.querySelectorAll('span');
      for (let si = 0; si < Math.min(spans.length, 8); si++) {
        checkEllipsisCandidates.push(spans[si]);
      }
    }
    for (const cand of checkEllipsisCandidates) {
      const cs = getComputedStyle(cand);
      const clipsX = cs.overflowX === 'hidden' || cs.overflowX === 'clip';
      if (
        cs.whiteSpace === 'nowrap' &&
        cs.textOverflow === 'ellipsis' &&
        clipsX &&
        cand.scrollWidth > cand.clientWidth + 1
      ) {
        const padL = Number.parseFloat(cs.paddingLeft) || 0;
        const padR = Number.parseFloat(cs.paddingRight) || 0;
        const bL = Number.parseFloat(cs.borderLeftWidth) || 0;
        const bR = Number.parseFloat(cs.borderRightWidth) || 0;
        const cr = cand.getBoundingClientRect();
        const contentW = Math.max(0, cr.width - padL - padR - bL - bR);
        let textW = 0;
        try {
          const tw = document.createTreeWalker(cand, NodeFilter.SHOW_TEXT);
          const rng = document.createRange();
          let node = tw.nextNode();
          let count = 0;
          while (node && count < 12) {
            const val = node.nodeValue ?? '';
            if (val.trim().length > 0) {
              count++;
              rng.selectNodeContents(node);
              textW += rng.getBoundingClientRect().width;
            }
            node = tw.nextNode();
          }
        } catch {
          textW = 0;
        }
        const rangeOver = textW - contentW;
        if (rangeOver > 0.5) {
          isEllipsisTruncated = true;
          ellipsisOverflowPx = Math.max(ellipsisOverflowPx, Math.round(rangeOver * 100) / 100);
          break;
        }
      }
    }

    // Walk ancestors for scrollable horizontal containers vs hard clipping bounds.
    let anc: Element | null = el.parentElement;
    let depth = 0;
    while (anc && anc !== document.documentElement && depth < 16) {
      depth++;
      const as = getComputedStyle(anc);
      if (
        (as.overflowX === 'auto' || as.overflowX === 'scroll') &&
        anc.scrollWidth > anc.clientWidth + 1
      ) {
        hasHorizontalScrollAncestor = true;
        break;
      }
      if (as.overflowX === 'hidden' || as.overflowX === 'clip') {
        const ar = anc.getBoundingClientRect();
        if (ar.width > 0) {
          minClipRight = Math.min(minClipRight, ar.right);
          maxClipLeft = Math.max(maxClipLeft, ar.left);
        }
      }
      anc = anc.parentElement;
    }

    let rightClipOverflowPx = 0;
    if (!hasHorizontalScrollAncestor && !isEllipsisTruncated) {
      const er = el.getBoundingClientRect();
      const es = getComputedStyle(el);
      const selfClipsX = es.overflowX === 'hidden' || es.overflowX === 'clip';
      if (t.isRtl) {
        const boxOver = maxClipLeft - er.left;
        if (boxOver > rightClipOverflowPx) rightClipOverflowPx = boxOver;
      } else {
        const boxOver = er.right - minClipRight;
        if (boxOver > rightClipOverflowPx) rightClipOverflowPx = boxOver;
      }
      if (selfClipsX && es.textOverflow !== 'ellipsis' && el.scrollWidth > el.clientWidth + 1) {
        const padL = Number.parseFloat(es.paddingLeft) || 0;
        const padR = Number.parseFloat(es.paddingRight) || 0;
        const bL = Number.parseFloat(es.borderLeftWidth) || 0;
        const bR = Number.parseFloat(es.borderRightWidth) || 0;
        const contentW = Math.max(0, er.width - padL - padR - bL - bR);
        let textW = 0;
        try {
          const tw = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
          const rng = document.createRange();
          let node = tw.nextNode();
          let count = 0;
          while (node && count < 12) {
            const val = node.nodeValue ?? '';
            if (val.trim().length > 0) {
              count++;
              rng.selectNodeContents(node);
              textW += rng.getBoundingClientRect().width;
            }
            node = tw.nextNode();
          }
        } catch {
          textW = 0;
        }
        const textOver = Math.max(el.scrollWidth - el.clientWidth, textW - contentW);
        if (textOver > rightClipOverflowPx) rightClipOverflowPx = textOver;
      }
      rightClipOverflowPx = Math.max(0, Math.round(rightClipOverflowPx * 100) / 100);
    }

    entries.push({
      isEllipsisTruncated,
      ellipsisOverflowPx,
      rightClipOverflowPx,
      hasHorizontalScrollAncestor,
    });
  }

  return { actualLayoutWidth, entries };
}

/**
 * Single-page reload-free Responsive Sweep runner.
 *
 * Reuses a single exclusive Playwright Page, extracts `@media` ±1px critical widths,
 * resizes descending across at most 12 deduplicated widths, runs bounded geometry analysis
 * at each width, maintains a 3-slot sliding window of adjacent summaries, detects narrow
 * per-object degradations (covering the narrowest breakpoint) and cross-breakpoint typography
 * trajectories, and restores the original viewport size inside `finally`.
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
  const skippedWidths: number[] = [];
  const scalingTracks: SweepTypographyTrackWidth[] = [];
  const crushes: SweepNonMonotonicCrush[] = [];
  const degradations: SweepNarrowDegradation[] = [];
  const seenCrushes = new Set<string>();
  const seenDegradations = new Set<string>();
  const sweepSessionId = randomUUID();
  let anyTruncated = false;

  try {
    for (const width of plannedWidths) {
      try {
        await page.setViewportSize({ width, height: fixedHeight });
      } catch {
        skippedWidths.push(width);
        continue;
      }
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
        ...(extracted.typographySamples !== undefined
          ? { typographySamples: extracted.typographySamples }
          : {}),
        ...(extracted.typographyTruncated !== undefined
          ? { typographyTruncated: extracted.typographyTruncated }
          : {}),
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

      // Map measured typography samples by atomId in O(N) with zero extra DOM queries.
      const sampleByAtomId = new Map<string, TypographySample>();
      for (const s of extracted.typographySamples ?? []) {
        if (s.atomId && !sampleByAtomId.has(s.atomId)) sampleByAtomId.set(s.atomId, s);
      }

      // Detect identity collisions across ALL eligible atoms BEFORE truncating to 128!
      const eligible: { readonly atom: VisualAtom; readonly identity: string }[] = [];
      const idCounts = new Map<string, number>();
      for (let i = 0; i < extracted.atoms.length; i++) {
        const a = extracted.atoms[i];
        if (a.kind !== 'card' && a.kind !== 'control' && a.kind !== 'heading') continue;
        const identity = buildSweepAtomIdentity(a);
        eligible.push({ atom: a, identity });
        idCounts.set(identity, (idCounts.get(identity) ?? 0) + 1);
      }
      const ambiguousIds: string[] = [];
      for (const [id, cnt] of idCounts) {
        if (cnt > 1) ambiguousIds.push(id);
      }
      const ambiguousSet = new Set(ambiguousIds);

      const retainedEntries = eligible
        .filter((e) => !ambiguousSet.has(e.identity))
        .slice(0, MAX_SWEEP_ATOM_SUMMARIES);
      let widthTruncated =
        Boolean(extracted.budgets?.truncated) ||
        Boolean(extracted.typographyTruncated) ||
        eligible.length - ambiguousIds.length > MAX_SWEEP_ATOM_SUMMARIES;

      const collisionRes = collectCollisionPairs(retainedEntries);
      if (collisionRes.truncated) widthTruncated = true;

      const probeInputs: SweepOverflowProbeInput[] = retainedEntries.map((e) => ({
        selector: e.atom.selector,
        isRtl: e.atom.isRtl === true,
      }));
      const probeRes = await page.evaluate(probeSweepElementOverflowsInBrowser, probeInputs);

      const atomSummaries: SweepAtomSummary[] = retainedEntries.map((entry, idx) => {
        const a = entry.atom;
        const sample = sampleByAtomId.get(a.id);
        const fontSizePx = sample?.fontSize ?? a.fontSizePx;
        const wrappedLines = sample?.lineCount ?? a.wrappedLineCount;
        const probe = probeRes.entries[idx];
        const isHeroLike =
          (a.kind === 'heading' && a.headingLevel === 1 && a.rect.top < fixedHeight * 0.65 && (fontSizePx ?? 0) >= 28) ||
          (sample?.role === 'page-title' && a.rect.top < fixedHeight * 0.65 && (fontSizePx ?? 0) >= 28);
        return {
          identity: entry.identity,
          selector: a.selector,
          kind: a.kind,
          rect: a.rect,
          ...(fontSizePx !== undefined ? { fontSizePx } : {}),
          ...(sample?.role ? { role: sample.role } : {}),
          ...(wrappedLines !== undefined ? { wrappedLines } : {}),
          ...(isHeroLike ? { isHeroLike: true } : {}),
          ...(a.isRtl ? { isRtl: true } : {}),
          ...(probe?.isEllipsisTruncated ? { isEllipsisTruncated: true } : {}),
          ...(probe && probe.ellipsisOverflowPx > 0 ? { ellipsisOverflowPx: probe.ellipsisOverflowPx } : {}),
          ...(probe && probe.rightClipOverflowPx > 0 ? { rightClipOverflowPx: probe.rightClipOverflowPx } : {}),
          ...(probe?.hasHorizontalScrollAncestor ? { hasHorizontalScrollAncestor: true } : {}),
        };
      });

      if (widthTruncated) anyTruncated = true;

      const scalarMetrics: SweepScalarMetrics = {
        width,
        height: fixedHeight,
        plannedWidth: width,
        actualLayoutWidth: probeRes.actualLayoutWidth,
        ...(widthTruncated ? { truncated: true } : {}),
        findingCount: core.findings.length,
        overflowFindingCount,
        collisionFindingCount,
        horizontalOverflowPx,
        gridScore: core.metrics.gridScore,
      };
      widthMetrics.push(scalarMetrics);

      scalingTracks.push({
        width,
        ...(ambiguousIds.length > 0 ? { ambiguousIds } : {}),
        atoms: atomSummaries.map((s) => ({
          identity: s.identity,
          selector: s.selector,
          ...(s.role ? { role: s.role } : {}),
          ...(s.fontSizePx !== undefined ? { fontSizePx: s.fontSizePx } : {}),
          ...(s.isHeroLike ? { isHeroLike: true } : {}),
        })),
      });

      const summary: SweepWidthSummary = {
        ...scalarMetrics,
        atoms: atomSummaries,
        ...(ambiguousIds.length > 0 ? { ambiguousIds } : {}),
        ...(collisionRes.pairs.length > 0 ? { collisionPairs: collisionRes.pairs } : {}),
      };

      const windowSlice = slidingWindow.push(summary);
      if (windowSlice.length >= 2) {
        const prev = windowSlice[windowSlice.length - 2];
        const curr = windowSlice[windowSlice.length - 1];
        degradations.push(
          ...detectSweepNarrowDegradations(prev, curr, seenDegradations, lang),
        );
      }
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
  const typographyScaling = detectSweepTypographyScaling(scalingTracks, lang);

  const analysis: ResponsiveSweepAnalysis = {
    widthsEvaluated: widthMetrics.map((m) => m.width),
    ...(skippedWidths.length > 0 ? { skippedWidths } : {}),
    ...(anyTruncated ? { truncated: true } : {}),
    fractures,
    crushes,
    degradations,
    typographyScaling,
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
