import { MIN_VIEWPORT_WIDTH, MAX_VIEWPORT_WIDTH, round2 } from '../geometry.js';
import { pickLang } from '../i18n.js';
import type { ReportLang } from '../types/base.js';
import {
  buildUniqueSweepAtomIndex,
  detectSweepNarrowDegradations,
  detectSweepTypographyScaling,
  MAX_SWEEP_ATOM_SUMMARIES,
  MAX_SWEEP_COLLISION_PAIRS,
  SWEEP_TRUNCATION_ROLES,
  type CrossBreakpointTypographyFinding,
  type SweepAtomSummary,
  type SweepCollisionPair,
  type SweepNarrowDegradation,
  type SweepScalarMetrics,
  type SweepTypographyTrackAtom,
  type SweepTypographyTrackWidth,
  type SweepWidthSummary,
} from './sweep-diagnostics.js';

export {
  detectSweepNarrowDegradations,
  detectSweepTypographyScaling,
  MAX_SWEEP_ATOM_SUMMARIES,
  MAX_SWEEP_COLLISION_PAIRS,
  SWEEP_TRUNCATION_ROLES,
};
export type {
  CrossBreakpointTypographyFinding,
  SweepAtomSummary,
  SweepCollisionPair,
  SweepNarrowDegradation,
  SweepScalarMetrics,
  SweepTypographyTrackAtom,
  SweepTypographyTrackWidth,
  SweepWidthSummary,
};

export const STANDARD_SWEEP_WIDTHS: readonly number[] = [1440, 1280, 1024, 768, 430, 375, 320];
export const MAX_SWEEP_WIDTHS = 12;
export const MAX_ADJACENT_SWEEP_SUMMARIES = 3;

export interface SweepSmallRangeFracture {
  readonly kind: 'small-range-fracture';
  readonly affectsScore: false;
  readonly affectsGate: false;
  readonly affectedWidth: number;
  readonly widerCleanWidth: number;
  readonly narrowerCleanWidth: number;
  readonly overflowFindingCount: number;
  readonly collisionFindingCount: number;
  readonly horizontalOverflowPx: number;
  readonly findingDelta: number;
  readonly message: string;
}

export interface SweepNonMonotonicCrush {
  readonly kind: 'non-monotonic-crush';
  readonly affectsScore: false;
  readonly affectsGate: false;
  readonly identity: string;
  readonly selector: string;
  readonly crushedAtWidth: number;
  readonly widerWidth: number;
  readonly narrowerWidth: number;
  readonly widthAtWider: number;
  readonly widthAtCrushed: number;
  readonly widthAtNarrower: number;
  readonly message: string;
}

export interface ResponsiveSweepAnalysis {
  readonly widthsEvaluated: readonly number[];
  readonly skippedWidths?: readonly number[];
  readonly truncated?: boolean;
  readonly fractures: readonly SweepSmallRangeFracture[];
  readonly crushes: readonly SweepNonMonotonicCrush[];
  readonly degradations?: readonly SweepNarrowDegradation[];
  readonly typographyScaling?: readonly CrossBreakpointTypographyFinding[];
  readonly affectsScore: false;
  readonly affectsGate: false;
}

/**
 * Plans deduplicated descending viewport widths for single-page responsive sweep:
 * merges the 7 standard widths with same-origin `@media` ±1px critical widths,
 * capped at 12 widths (preserving standard ladder anchors first).
 */
export function buildResponsiveSweepWidths(
  mediaCriticalWidths: readonly number[] = [],
  options: { readonly maxWidths?: number; readonly baseWidths?: readonly number[] } = {},
): readonly number[] {
  const maxWidths = Math.max(
    1,
    Math.min(MAX_SWEEP_WIDTHS, Math.floor(options.maxWidths ?? MAX_SWEEP_WIDTHS)),
  );
  const base = (options.baseWidths ?? STANDARD_SWEEP_WIDTHS).filter(
    (w) => Number.isInteger(w) && w >= MIN_VIEWPORT_WIDTH && w <= MAX_VIEWPORT_WIDTH,
  );
  const selected = new Set<number>(base.slice(0, maxWidths));

  // Deduplicate and filter critical widths, preferring distinct breakpoints spaced >= 2px apart
  // before filling adjacent ±1px pairs up to maxWidths.
  const extras = [...new Set(mediaCriticalWidths)]
    .filter(
      (w) =>
        Number.isInteger(w) &&
        w >= MIN_VIEWPORT_WIDTH &&
        w <= MAX_VIEWPORT_WIDTH &&
        !selected.has(w),
    )
    .sort((a, b) => b - a);

  for (const w of extras) {
    if (selected.size >= maxWidths) break;
    selected.add(w);
  }

  return [...selected].sort((a, b) => b - a);
}

/**
 * Sliding window keeping at most 3 adjacent bounded sweep summaries in memory
 * (prevents holding full DOM/analysis payloads across all 12 widths).
 */
export class SlidingSweepWindow {
  private readonly buffer: SweepWidthSummary[] = [];

  push(summary: SweepWidthSummary): readonly SweepWidthSummary[] {
    this.buffer.push(summary);
    while (this.buffer.length > MAX_ADJACENT_SWEEP_SUMMARIES) {
      this.buffer.shift();
    }
    return this.buffer;
  }

  current(): readonly SweepWidthSummary[] {
    return this.buffer;
  }

  clear(): void {
    this.buffer.length = 0;
  }
}

function isSeverityElevated(s: SweepScalarMetrics): boolean {
  return (
    s.horizontalOverflowPx >= 4 ||
    s.overflowFindingCount > 0 ||
    s.collisionFindingCount > 0
  );
}

function isCleanNeighbor(s: SweepScalarMetrics): boolean {
  return (
    s.horizontalOverflowPx < 2 &&
    s.overflowFindingCount === 0 &&
    s.collisionFindingCount === 0
  );
}

/**
 * Evaluates small-range fractures strictly from lightweight scalar metrics (no retained atom arrays).
 */
export function detectSweepFractures(
  metrics: readonly SweepScalarMetrics[],
  lang: ReportLang = 'zh',
): readonly SweepSmallRangeFracture[] {
  const ordered = [...metrics].sort((a, b) => b.width - a.width);
  const fractures: SweepSmallRangeFracture[] = [];

  for (let i = 1; i < ordered.length - 1; i++) {
    const mid = ordered[i];
    if (!isSeverityElevated(mid)) continue;

    let widerClean: SweepScalarMetrics | undefined;
    for (let w = i - 1; w >= 0; w--) {
      if (isCleanNeighbor(ordered[w])) {
        widerClean = ordered[w];
        break;
      }
    }
    let narrowerClean: SweepScalarMetrics | undefined;
    for (let n = i + 1; n < ordered.length; n++) {
      if (isCleanNeighbor(ordered[n])) {
        narrowerClean = ordered[n];
        break;
      }
    }

    if (widerClean && narrowerClean) {
      const findingDelta = Math.max(
        0,
        mid.findingCount - Math.max(widerClean.findingCount, narrowerClean.findingCount),
      );
      fractures.push({
        kind: 'small-range-fracture',
        affectsScore: false,
        affectsGate: false,
        affectedWidth: mid.width,
        widerCleanWidth: widerClean.width,
        narrowerCleanWidth: narrowerClean.width,
        overflowFindingCount: mid.overflowFindingCount,
        collisionFindingCount: mid.collisionFindingCount,
        horizontalOverflowPx: round2(mid.horizontalOverflowPx),
        findingDelta,
        message: pickLang(
          lang,
          `响应式中段断裂：${mid.width}px 出现布局溢出/碰撞（横向溢出 ${round2(mid.horizontalOverflowPx)}px，溢出告警 ${mid.overflowFindingCount}，碰撞告警 ${mid.collisionFindingCount}），但在更宽 ${widerClean.width}px 与更窄 ${narrowerClean.width}px 下均正常`,
          `Small-range responsive fracture at ${mid.width}px (horizontal overflow ${round2(mid.horizontalOverflowPx)}px, overflow findings ${mid.overflowFindingCount}, collision findings ${mid.collisionFindingCount}) while both ${widerClean.width}px and ${narrowerClean.width}px are clean`,
        ),
      });
    }
  }

  return fractures;
}

/**
 * Evaluates non-monotonic crushes on a single descending 3-width adjacent sliding window
 * `(wider, mid, narrower)` so callers never need to retain more than 3 full summaries in memory.
 * Skips any identity that occurs more than once within any of the 3 widths to prevent
 * cross-matching distinct controls that share a generic truncated selector.
 */
export function detectSweepCrushesInTriple(
  wider: SweepWidthSummary,
  mid: SweepWidthSummary,
  narrower: SweepWidthSummary,
  seenCrushes: Set<string>,
  lang: ReportLang = 'zh',
): readonly SweepNonMonotonicCrush[] {
  const [wSum, mSum, nSum] = [wider, mid, narrower].sort((a, b) => b.width - a.width);
  if (!(wSum.width > mSum.width && mSum.width > nSum.width)) return [];

  const crushes: SweepNonMonotonicCrush[] = [];
  const widerIdx = buildUniqueSweepAtomIndex(wSum);
  const midIdx = buildUniqueSweepAtomIndex(mSum);
  const narrowerIdx = buildUniqueSweepAtomIndex(nSum);

  for (const m of midIdx.unique.values()) {
    if (widerIdx.ambiguous.has(m.identity) || narrowerIdx.ambiguous.has(m.identity)) continue;
    const wAtom = widerIdx.unique.get(m.identity);
    const nAtom = narrowerIdx.unique.get(m.identity);
    if (!wAtom || !nAtom) continue;
    if (wAtom.kind !== m.kind || nAtom.kind !== m.kind) continue;

    const wW = wAtom.rect.width;
    const mW = m.rect.width;
    const nW = nAtom.rect.width;
    if (wW >= 80 && mW > 0 && mW < wW * 0.55 && nW - mW >= 40 && mW < nW * 0.7) {
      const key = `${m.identity}@${mSum.width}`;
      if (seenCrushes.has(key)) continue;
      seenCrushes.add(key);
      crushes.push({
        kind: 'non-monotonic-crush',
        affectsScore: false,
        affectsGate: false,
        identity: m.identity,
        selector: m.selector,
        crushedAtWidth: mSum.width,
        widerWidth: wSum.width,
        narrowerWidth: nSum.width,
        widthAtWider: round2(wW),
        widthAtCrushed: round2(mW),
        widthAtNarrower: round2(nW),
        message: pickLang(
          lang,
          `非单调挤压：${m.selector} 在 ${mSum.width}px 被压窄至 ${round2(mW)}px（${wSum.width}px 为 ${round2(wW)}px，更窄 ${nSum.width}px 反弹至 ${round2(nW)}px）`,
          `Non-monotonic crush: ${m.selector} narrowed to ${round2(mW)}px at ${mSum.width}px (${round2(wW)}px at ${wSum.width}px, rebounded to ${round2(nW)}px at ${nSum.width}px)`,
        ),
      });
    }
  }

  return crushes;
}

/**
 * RLG-Lite analyzer over descending responsive sweep summaries:
 * - Detects small-range fractures (defect at an intermediate width missed by both wider and narrower clean widths).
 * - Detects non-monotonic element crush (element shrinks sharply at an intermediate breakpoint, then widens at a narrower breakpoint).
 */
export function analyzeResponsiveSweep(
  summaries: readonly SweepWidthSummary[],
  lang: ReportLang = 'zh',
): ResponsiveSweepAnalysis {
  const ordered = [...summaries].sort((a, b) => b.width - a.width);
  const fractures = detectSweepFractures(ordered, lang);
  const crushes: SweepNonMonotonicCrush[] = [];
  const seenCrushes = new Set<string>();
  const degradations: SweepNarrowDegradation[] = [];
  const seenDegradations = new Set<string>();

  for (let i = 1; i < ordered.length - 1; i++) {
    crushes.push(
      ...detectSweepCrushesInTriple(ordered[i - 1], ordered[i], ordered[i + 1], seenCrushes, lang),
    );
  }

  for (let i = 0; i < ordered.length - 1; i++) {
    degradations.push(
      ...detectSweepNarrowDegradations(ordered[i], ordered[i + 1], seenDegradations, lang),
    );
  }

  const typographyScaling = detectSweepTypographyScaling(ordered, lang);
  const anyTruncated = ordered.some((s) => s.truncated === true);

  return {
    widthsEvaluated: ordered.map((s) => s.width),
    ...(anyTruncated ? { truncated: true } : {}),
    fractures,
    crushes,
    degradations,
    typographyScaling,
    affectsScore: false,
    affectsGate: false,
  };
}
