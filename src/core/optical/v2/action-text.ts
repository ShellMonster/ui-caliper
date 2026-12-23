import {
  clamp,
  intersectBoxRects,
  makeBoxRect,
  round2,
  wcagContrastRatio,
} from '../../geometry.js';
import { pickLang } from '../../i18n.js';
import type { PixelImage } from '../../png-codec.js';
import type { VisualAtom } from '../../types/atom.js';
import type { CoordUnit, ReportLang } from '../../types/base.js';
import type { BoxRect } from '../../types/bounds.js';
import type {
  ExtendedLayoutFinding,
  OpticalV2Metrics,
  ProbeVerdict,
} from '../../types/l0/extensions.js';
import type { ExtractedPageContext } from '../../types/observation.js';
import type { Witness } from '../../types/paint.js';
import {
  LARGE_TEXT_CONTRAST,
  NORMAL_TEXT_CONTRAST,
  reportedContrastRatio,
} from '../contrast-wcag.js';
import {
  extractRawText,
  isInBadgeMask,
  medianRgb,
  rgbAt,
  rgbDist,
  type BadgeMask,
  type Rgb,
} from '../primitives.js';

export const ACTION_TEXT_BIN_COUNT = 28;
const DEFAULT_MAX_ACTION_WITNESSES = 48;

export type ActionWitness = Extract<Witness, { readonly kind: 'action' }>;

export interface ActionTextEvalOptions {
  readonly lang?: ReportLang;
  readonly unit?: CoordUnit;
  readonly inkDiffThreshold?: number;
  /** Optional 0.8.4 APCA enrichment callback (omitted in 0.8.3 slice). */
  readonly computeApcaLc?: (fg: Rgb, bg: Rgb) => number;
  /** Optional 0.8.4 Halo Annulus enrichment callback (omitted in 0.8.3 slice). */
  readonly computeHaloContrast?: (
    img: PixelImage,
    roi: BoxRect,
    scaleFactor: number,
    distantBg: Rgb,
    excludeMasks?: readonly BadgeMask[],
  ) => number | undefined;
  /** Expected observation frameId; witnesses from a different frame are marked unverified. */
  readonly expectedFrameId?: string;
  /** Foreground occlusion masks in logical coordinates; multi-mask union coverage >= 10% marks unverified. */
  readonly occlusionMasks?: readonly BoxRect[];
  /** Optional physical-pixel exclusion rects (icons, adjacent badges); masked pixels are skipped. */
  readonly excludeMasks?: readonly BadgeMask[];
}

export interface ActionLineMeasurement {
  readonly lineIndex: number;
  readonly lineRect: BoxRect;
  /** Tight pixel-measured glyph ink bounding box (never inflated to full Range width). */
  readonly measuredInkRect?: BoxRect;
  readonly bgRgb: Rgb;
  readonly fgRgb?: Rgb;
  readonly wcagRatio?: number;
  readonly reportedWcagRatio?: number;
  readonly apcaLc?: number;
  readonly haloContrastRatio?: number;
  readonly validBins: number;
  readonly state: 'passed' | 'failed' | 'unverified';
  readonly reason?: string;
}

export interface ActionWitnessEvaluation {
  readonly witness: ActionWitness;
  readonly verdict: ProbeVerdict;
  readonly lines: readonly ActionLineMeasurement[];
  readonly finding?: ExtendedLayoutFinding;
  readonly worstApcaLc?: number;
  readonly worstWcagRatio?: number;
}

export interface ActionSliceRunResult {
  readonly findings: readonly ExtendedLayoutFinding[];
  readonly probeVerdicts: readonly ProbeVerdict[];
  readonly actionEvaluations: readonly ActionWitnessEvaluation[];
  readonly truncated: boolean;
}

export function minimumActionContrastRatio(
  fontSizePx: number,
  fontWeight: number,
  unit: CoordUnit,
): number {
  const points = fontWeight >= 700 ? 14 : 18;
  const thresholdSize = unit === 'px' ? (points * 96) / 72 : points;
  return fontSizePx >= thresholdSize ? LARGE_TEXT_CONTRAST : NORMAL_TEXT_CONTRAST;
}

/**
 * Sanity guard for borderless nav-link ink rectangles (e.g. dark-bg white text on
 * `edu-nankai`, `edu-nthu`) where dark outer chrome or anti-aliased edges can cause
 * pixel-refined ink bounds to collapse to ~5px.
 */
export function sanitizeBorderlessNavLinkInkRect(
  atom: Pick<
    VisualAtom,
    'subKind' | 'hasDistinctSurface' | 'rect' | 'textLineRects' | 'fontSizePx' | 'text' | 'label'
  >,
  candidateInkRect: BoxRect,
): Readonly<{ readonly inkRect: BoxRect; readonly collapsedFallbackApplied: boolean }> {
  if (atom.subKind !== 'nav-link' || atom.hasDistinctSurface === true) {
    return { inkRect: candidateInkRect, collapsedFallbackApplied: false };
  }

  const fontSize = atom.fontSizePx && atom.fontSizePx > 0 ? atom.fontSizePx : 14;
  const rawText = extractRawText(atom as VisualAtom);
  const textLen = rawText.length;
  const minExpectedW = Math.max(8, textLen >= 2 ? fontSize * 0.9 : fontSize * 0.6);
  const minExpectedH = Math.max(7, fontSize * 0.45);

  const lineUnion =
    atom.textLineRects && atom.textLineRects.length > 0
      ? (() => {
          let left = Number.POSITIVE_INFINITY;
          let top = Number.POSITIVE_INFINITY;
          let right = Number.NEGATIVE_INFINITY;
          let bottom = Number.NEGATIVE_INFINITY;
          for (const lr of atom.textLineRects) {
            if (lr.width <= 0 || lr.height <= 0) continue;
            if (lr.left < left) left = lr.left;
            if (lr.top < top) top = lr.top;
            if (lr.right > right) right = lr.right;
            if (lr.bottom > bottom) bottom = lr.bottom;
          }
          return Number.isFinite(left) && right > left && bottom > top
            ? makeBoxRect(
                clamp(left, atom.rect.left, atom.rect.right),
                clamp(top, atom.rect.top, atom.rect.bottom),
                clamp(right, atom.rect.left, atom.rect.right),
                clamp(bottom, atom.rect.top, atom.rect.bottom),
              )
            : null;
        })()
      : null;

  const expectedRefW = lineUnion ? lineUnion.width : atom.rect.width;
  const collapsedW =
    candidateInkRect.width < minExpectedW ||
    (expectedRefW >= 24 && candidateInkRect.width < expectedRefW * 0.25);
  const collapsedH = candidateInkRect.height < minExpectedH;

  if (!collapsedW && !collapsedH) {
    return { inkRect: candidateInkRect, collapsedFallbackApplied: false };
  }

  if (lineUnion && lineUnion.width >= minExpectedW && lineUnion.height >= minExpectedH) {
    return { inkRect: lineUnion, collapsedFallbackApplied: true };
  }

  const fallbackH = Math.min(atom.rect.height, Math.max(minExpectedH, fontSize * 1.1));
  const top = clamp(atom.rect.midY - fallbackH / 2, atom.rect.top, atom.rect.bottom);
  const bottom = clamp(top + fallbackH, top + 1, atom.rect.bottom);
  const insetX = Math.min(4, Math.max(0, (atom.rect.width - minExpectedW) / 2));
  return {
    inkRect: makeBoxRect(atom.rect.left + insetX, top, atom.rect.right - insetX, bottom),
    collapsedFallbackApplied: true,
  };
}

/**
 * Exact 2D sweep-line union coverage ratio in [0..1] of `masks` over `rect`.
 * Catches tiled multi-mask full-line occlusion (e.g. 16 contiguous 5x20 tiles over 80x20).
 */
export function computeUnionMaskCoverageRatio(
  rect: BoxRect,
  masks: readonly BoxRect[] | undefined,
): number {
  if (!masks || masks.length === 0) return 0;
  const area = rect.width * rect.height;
  if (area <= 0) return 0;

  const clipped: BoxRect[] = [];
  for (let i = 0; i < masks.length; i++) {
    const inter = intersectBoxRects(rect, masks[i]);
    if (inter && inter.width > 0 && inter.height > 0) {
      clipped.push(inter);
    }
  }
  if (clipped.length === 0) return 0;

  const xs = new Set<number>();
  for (const r of clipped) {
    xs.add(r.left);
    xs.add(r.right);
  }
  const sortedX = [...xs].sort((a, b) => a - b);
  let coveredArea = 0;
  for (let i = 0; i + 1 < sortedX.length; i++) {
    const x0 = sortedX[i];
    const x1 = sortedX[i + 1];
    if (x1 <= x0) continue;
    const intervals: Array<[number, number]> = [];
    for (const r of clipped) {
      if (r.left <= x0 && r.right >= x1) {
        intervals.push([r.top, r.bottom]);
      }
    }
    if (intervals.length === 0) continue;
    intervals.sort((a, b) => a[0] - b[0]);
    let curStart = intervals[0][0];
    let curEnd = intervals[0][1];
    let coveredY = 0;
    for (let j = 1; j < intervals.length; j++) {
      if (intervals[j][0] <= curEnd) {
        curEnd = Math.max(curEnd, intervals[j][1]);
      } else {
        coveredY += curEnd - curStart;
        curStart = intervals[j][0];
        curEnd = intervals[j][1];
      }
    }
    coveredY += curEnd - curStart;
    coveredArea += (x1 - x0) * coveredY;
  }

  return clamp(coveredArea / area, 0, 1);
}

/**
 * Estimates the local painted backdrop strictly INSIDE the clamped text line ROI,
 * skipping any physical pixels covered by `excludeMasks`.
 */
function estimateLineInteriorBackground(
  img: PixelImage,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  excludeMasks?: readonly BadgeMask[],
): Rgb | null {
  const samples: Rgb[] = [];
  const buckets = new Map<number, { count: number; samples: Rgb[] }>();
  const hasMasks = Boolean(excludeMasks && excludeMasks.length > 0);

  const addSample = (x: number, y: number) => {
    if (hasMasks && isInBadgeMask(excludeMasks!, x, y)) return;
    const rgb = rgbAt(img, x, y);
    samples.push(rgb);
    const key = ((rgb[0] >> 3) << 10) | ((rgb[1] >> 3) << 5) | (rgb[2] >> 3);
    const entry = buckets.get(key);
    if (entry) {
      entry.count++;
      entry.samples.push(rgb);
    } else {
      buckets.set(key, { count: 1, samples: [rgb] });
    }
  };

  const w = x1 - x0;
  const h = y1 - y0;
  const stepX = Math.max(1, Math.floor(w / 24));
  const stepY = Math.max(1, Math.floor(h / 12));

  for (let y = y0; y < y1; y += stepY) {
    for (let x = x0; x < x1; x += stepX) {
      addSample(x, y);
    }
  }
  for (let x = x0; x < x1; x += stepX) {
    addSample(x, y0);
    addSample(x, y1 - 1);
  }

  if (samples.length < 4) return null;

  let bestBucket: { count: number; samples: Rgb[] } | null = null;
  for (const bucket of buckets.values()) {
    if (!bestBucket || bucket.count > bestBucket.count) {
      bestBucket = bucket;
    }
  }

  if (!bestBucket) return null;
  const modeSeed = medianRgb(bestBucket.samples);
  const cluster = samples.filter((rgb) => rgbDist(rgb, modeSeed) <= 18);
  return medianRgb(cluster.length > 0 ? cluster : bestBucket.samples);
}

function evaluateSingleActionLine(
  lineRect: BoxRect,
  subjectRect: BoxRect,
  lineIndex: number,
  img: PixelImage,
  scaleFactor: number,
  minWcag: number,
  opts: {
    readonly inkDiffThreshold: number;
    readonly computeApcaLc?: (fg: Rgb, bg: Rgb) => number;
    readonly computeHaloContrast?: ActionTextEvalOptions['computeHaloContrast'];
    readonly occlusionMasks?: readonly BoxRect[];
    readonly excludeMasks?: readonly BadgeMask[];
  },
): ActionLineMeasurement {
  const s = scaleFactor;
  if (
    lineRect.width <= 0 ||
    lineRect.height <= 0 ||
    lineRect.left < 0 ||
    lineRect.top < 0 ||
    lineRect.right * s > img.width + 0.5 ||
    lineRect.bottom * s > img.height + 0.5
  ) {
    return {
      lineIndex,
      lineRect,
      bgRgb: [255, 255, 255],
      validBins: 0,
      state: 'unverified',
      reason: 'line-out-of-bounds',
    };
  }

  if (computeUnionMaskCoverageRatio(lineRect, opts.occlusionMasks) >= 0.1) {
    return {
      lineIndex,
      lineRect,
      bgRgb: [255, 255, 255],
      validBins: 0,
      state: 'unverified',
      reason: 'occluded',
    };
  }

  // Also check combined union coverage of physical `excludeMasks` over the line
  if (opts.excludeMasks && opts.excludeMasks.length > 0) {
    const logicalExcludes = opts.excludeMasks
      .filter((m) => m.x1 > m.x0 && m.y1 > m.y0)
      .map((m) => makeBoxRect(m.x0 / s, m.y0 / s, m.x1 / s, m.y1 / s));
    if (computeUnionMaskCoverageRatio(lineRect, logicalExcludes) >= 0.85) {
      return {
        lineIndex,
        lineRect,
        bgRgb: [255, 255, 255],
        validBins: 0,
        state: 'unverified',
        reason: 'excluded-by-mask',
      };
    }
  }

  const clampedLine = intersectBoxRects(lineRect, subjectRect) ?? lineRect;
  const x0 = clamp(Math.floor(clampedLine.left * s), 0, img.width - 1);
  const y0 = clamp(Math.floor(clampedLine.top * s), 0, img.height - 1);
  const x1 = clamp(Math.ceil(clampedLine.right * s), x0 + 1, img.width);
  const y1 = clamp(Math.ceil(clampedLine.bottom * s), y0 + 1, img.height);
  const lineW = x1 - x0;
  const lineH = y1 - y0;
  if (lineW < 3 || lineH < 4) {
    return {
      lineIndex,
      lineRect,
      bgRgb: [255, 255, 255],
      validBins: 0,
      state: 'unverified',
      reason: 'line-too-small',
    };
  }

  // Combine physical excludeMasks and DPR-scaled logical occlusionMasks so masked pixels
  // NEVER enter background estimation or foreground contrast peak selection (even when < 10%!).
  const combinedMasks: BadgeMask[] = [];
  if (opts.excludeMasks) {
    for (let i = 0; i < opts.excludeMasks.length; i++) combinedMasks.push(opts.excludeMasks[i]);
  }
  if (opts.occlusionMasks) {
    for (let i = 0; i < opts.occlusionMasks.length; i++) {
      const m = opts.occlusionMasks[i];
      if (m.width > 0 && m.height > 0) {
        combinedMasks.push({
          x0: Math.floor(m.left * s),
          y0: Math.floor(m.top * s),
          x1: Math.ceil(m.right * s),
          y1: Math.ceil(m.bottom * s),
        });
      }
    }
  }
  const activeMasks = combinedMasks.length > 0 ? combinedMasks : undefined;

  const underlineTrim = lineH >= Math.round(10 * s) ? Math.max(1, Math.floor(lineH * 0.14)) : 0;
  const glyphY1 = Math.max(y0 + 3, y1 - underlineTrim);

  const bgRgb = estimateLineInteriorBackground(img, x0, y0, x1, y1, activeMasks);
  if (!bgRgb) {
    return {
      lineIndex,
      lineRect,
      bgRgb: [255, 255, 255],
      validBins: 0,
      state: 'unverified',
      reason: 'excluded-by-mask',
    };
  }

  const hasMasks = Boolean(activeMasks && activeMasks.length > 0);
  const binPeaks: Array<{ dist: number; rgb: Rgb } | undefined> = new Array(ACTION_TEXT_BIN_COUNT);
  let sampleCount = 0;
  let inkMinX = Number.POSITIVE_INFINITY;
  let inkMaxX = Number.NEGATIVE_INFINITY;
  let inkMinY = Number.POSITIVE_INFINITY;
  let inkMaxY = Number.NEGATIVE_INFINITY;

  for (let y = y0; y < glyphY1; y++) {
    for (let x = x0; x < x1; x++) {
      if (hasMasks && isInBadgeMask(activeMasks!, x, y)) continue;
      const rgb = rgbAt(img, x, y);
      const dist = rgbDist(rgb, bgRgb);
      if (dist < opts.inkDiffThreshold) continue;
      sampleCount++;
      if (x < inkMinX) inkMinX = x;
      if (x + 1 > inkMaxX) inkMaxX = x + 1;
      if (y < inkMinY) inkMinY = y;
      if (y + 1 > inkMaxY) inkMaxY = y + 1;

      const b = clamp(
        Math.floor(((x - x0) * ACTION_TEXT_BIN_COUNT) / lineW),
        0,
        ACTION_TEXT_BIN_COUNT - 1,
      );
      const cur = binPeaks[b];
      if (!cur || dist > cur.dist) {
        binPeaks[b] = { dist, rgb };
      }
    }
  }

  const peaks = binPeaks.filter((p): p is { dist: number; rgb: Rgb } => p !== undefined);
  if (sampleCount < 4 || peaks.length === 0 || !Number.isFinite(inkMinX)) {
    return {
      lineIndex,
      lineRect,
      bgRgb,
      validBins: peaks.length,
      state: 'unverified',
      reason: 'insufficient-ink',
    };
  }

  const measuredInkRect = makeBoxRect(inkMinX / s, inkMinY / s, inkMaxX / s, inkMaxY / s);

  const fgMedian = medianRgb(peaks.map((p) => p.rgb));
  const supported = peaks.filter((p) => rgbDist(p.rgb, fgMedian) <= 32);

  let rawRatio: number | undefined;
  let fgRgb: Rgb = fgMedian;
  if (supported.length * 3 >= peaks.length * 2) {
    fgRgb = medianRgb(supported.map((p) => p.rgb));
    rawRatio = wcagContrastRatio(fgRgb, bgRgb);
  } else {
    let bestRatio = 0;
    let bestRgb: Rgb = fgMedian;
    for (const p of peaks) {
      const r = wcagContrastRatio(p.rgb, bgRgb);
      if (r > bestRatio) {
        bestRatio = r;
        bestRgb = p.rgb;
      }
    }
    if (bestRatio < minWcag) {
      rawRatio = bestRatio;
      fgRgb = bestRgb;
    }
  }

  if (rawRatio === undefined || rawRatio <= 1.05) {
    return {
      lineIndex,
      lineRect,
      measuredInkRect,
      bgRgb,
      validBins: peaks.length,
      state: 'unverified',
      reason: 'low-bin-consensus',
    };
  }

  const apcaLc = opts.computeApcaLc ? round2(opts.computeApcaLc(fgRgb, bgRgb)) : undefined;
  const rawHalo = opts.computeHaloContrast
    ? opts.computeHaloContrast(img, measuredInkRect, s, bgRgb, activeMasks)
    : undefined;

  const reported = reportedContrastRatio(rawRatio);
  const state: 'passed' | 'failed' = rawRatio >= minWcag ? 'passed' : 'failed';

  return {
    lineIndex,
    lineRect,
    measuredInkRect,
    bgRgb,
    fgRgb,
    wcagRatio: rawRatio,
    reportedWcagRatio: reported,
    apcaLc,
    haloContrastRatio: rawHalo !== undefined ? reportedContrastRatio(rawHalo) : undefined,
    validBins: peaks.length,
    state,
  };
}

function buildSyntheticActionSubject(witness: ActionWitness): VisualAtom {
  const label = witness.subject.label ?? '';
  return {
    id: witness.subject.atomId ?? witness.subject.id,
    kind: 'control',
    subKind: 'button',
    tag: 'a',
    label,
    ...(label ? { text: label } : {}),
    selector: witness.subject.selector,
    regionId: witness.subject.container || 'main',
    ancestorAtomIds: [],
    hasDistinctSurface: witness.wall,
    fontSizePx: witness.size,
    fontWeight: witness.weight,
    isDisabled: !witness.enabled,
    textLineRects: witness.lines,
    rect: witness.subject.rect,
  };
}

/**
 * Evaluates a single borderless interactive action witness against decoded pixels.
 */
export function evaluateActionTextWitness(
  witness: ActionWitness,
  img: PixelImage | undefined,
  scaleFactor = 1,
  options: ActionTextEvalOptions = {},
): ActionWitnessEvaluation {
  const lang: ReportLang = options.lang === 'en' ? 'en' : 'zh';
  const unit: CoordUnit = options.unit ?? 'px';
  const inkDiffThreshold = options.inkDiffThreshold ?? 14;

  if (!witness.enabled) {
    return {
      witness,
      lines: [],
      verdict: {
        subject: witness.subject,
        rule: 'low-contrast-text',
        state: 'unverified',
        reason: 'disabled',
      },
    };
  }
  if (options.expectedFrameId !== undefined && witness.frameId !== options.expectedFrameId) {
    return {
      witness,
      lines: [],
      verdict: {
        subject: witness.subject,
        rule: 'low-contrast-text',
        state: 'unverified',
        reason: 'frame-mismatch',
      },
    };
  }
  if (!img) {
    return {
      witness,
      lines: [],
      verdict: {
        subject: witness.subject,
        rule: 'low-contrast-text',
        state: 'unverified',
        reason: 'no-screenshot',
      },
    };
  }
  if (witness.lines.length === 0) {
    return {
      witness,
      lines: [],
      verdict: {
        subject: witness.subject,
        rule: 'low-contrast-text',
        state: 'unverified',
        reason: 'no-text-lines',
      },
    };
  }
  if (computeUnionMaskCoverageRatio(witness.subject.rect, options.occlusionMasks) >= 0.1) {
    return {
      witness,
      lines: [],
      verdict: {
        subject: witness.subject,
        rule: 'low-contrast-text',
        state: 'unverified',
        reason: 'occluded',
      },
    };
  }

  const minWcag = minimumActionContrastRatio(witness.size, witness.weight, unit);
  const lineResults = witness.lines.map((lineRect, idx) =>
    evaluateSingleActionLine(lineRect, witness.subject.rect, idx, img, scaleFactor, minWcag, {
      inkDiffThreshold,
      computeApcaLc: options.computeApcaLc,
      computeHaloContrast: options.computeHaloContrast,
      occlusionMasks: options.occlusionMasks,
      excludeMasks: options.excludeMasks,
    }),
  );

  const failedLines = lineResults.filter((l) => l.state === 'failed');
  const unverifiedLines = lineResults.filter((l) => l.state === 'unverified');

  const measuredApca = lineResults
    .map((l) => l.apcaLc)
    .filter((v): v is number => v !== undefined);
  const worstApcaLc =
    measuredApca.length > 0
      ? measuredApca.reduce((acc, cur) => (Math.abs(cur) < Math.abs(acc) ? cur : acc))
      : undefined;

  const measuredWcag = lineResults
    .map((l) => l.wcagRatio)
    .filter((v): v is number => v !== undefined);
  const worstWcagRatio = measuredWcag.length > 0 ? Math.min(...measuredWcag) : undefined;

  if (failedLines.length > 0) {
    let worst = failedLines[0];
    for (let i = 1; i < failedLines.length; i++) {
      if ((failedLines[i].wcagRatio ?? 99) < (worst.wcagRatio ?? 99)) {
        worst = failedLines[i];
      }
    }
    const rawRatio = worst.wcagRatio!;
    const reported = worst.reportedWcagRatio ?? reportedContrastRatio(rawRatio);
    const subjectAtom = buildSyntheticActionSubject(witness);
    const rect = witness.subject.rect;
    const inkRect = worst.measuredInkRect ?? worst.lineRect;
    const opticalMetrics: OpticalV2Metrics = {
      pillRect: rect,
      inkRect,
      topGap: round2(Math.max(0, inkRect.top - rect.top)),
      bottomGap: round2(Math.max(0, rect.bottom - inkRect.bottom)),
      asymmetry: 0,
      leftGap: round2(Math.max(0, inkRect.left - rect.left)),
      rightGap: round2(Math.max(0, rect.right - inkRect.right)),
      horizontalAsymmetry: 0,
      textLeftInset: round2(Math.max(0, inkRect.left - rect.left)),
      hasDescender: false,
      contrastRatio: reported,
      hasPixelSurface: witness.wall,
      unit,
      ...(worst.apcaLc !== undefined ? { apcaLc: worst.apcaLc } : {}),
      ...(worst.haloContrastRatio !== undefined
        ? { haloContrastRatio: worst.haloContrastRatio }
        : {}),
    };

    const finding: ExtendedLayoutFinding = {
      id: `OPT2-ACT-${witness.subject.id}`,
      rule: 'low-contrast-text',
      axis: 'optical',
      severity: rawRatio < LARGE_TEXT_CONTRAST ? 'error' : 'warn',
      subject: subjectAtom,
      anchor: subjectAtom,
      deltaPx: round2(reported - minWcag),
      crossRegion: false,
      opticalMetrics,
      witnessId: witness.subject.id,
      evidence: {
        measurement: 'pixels',
        limitations: [],
      },
      message: pickLang(
        lang,
        `无边框操作文字对比度不足：${witness.subject.selector} 实测 WCAG 对比度 ${reported}:1，低于 AA 标准 ${minWcag}:1`,
        `Low borderless action text contrast: ${witness.subject.selector} measured WCAG ${reported}:1, below AA minimum ${minWcag}:1`,
      ),
    };

    return {
      witness,
      lines: lineResults,
      finding,
      worstApcaLc,
      worstWcagRatio,
      verdict: {
        subject: witness.subject,
        rule: 'low-contrast-text',
        state: 'failed',
        reason: `wcag-${reported}-below-${minWcag}`,
      },
    };
  }

  if (unverifiedLines.length > 0) {
    return {
      witness,
      lines: lineResults,
      worstApcaLc,
      worstWcagRatio,
      verdict: {
        subject: witness.subject,
        rule: 'low-contrast-text',
        state: 'unverified',
        reason: unverifiedLines[0].reason ?? 'partial-line-unverified',
      },
    };
  }

  return {
    witness,
    lines: lineResults,
    worstApcaLc,
    worstWcagRatio,
    verdict: {
      subject: witness.subject,
      rule: 'low-contrast-text',
      state: 'passed',
    },
  };
}

/**
 * 0.8.3 acceptance slice: evaluates borderless interactive `action` witnesses only
 * (zero experimental APCA / Halo / centroid dependencies) with honest truncation propagation.
 */
export function runActionTextSlice083(
  context: ExtractedPageContext,
  screenshot: PixelImage | undefined,
  options: {
    readonly lang?: ReportLang;
    readonly unit?: CoordUnit;
    readonly scaleFactor?: number;
    readonly maxActionWitnesses?: number;
  } = {},
): ActionSliceRunResult {
  const lang: ReportLang = options.lang === 'en' ? 'en' : 'zh';
  const unit: CoordUnit = options.unit ?? context.unit;
  const scaleFactor = options.scaleFactor ?? context.scaleFactor;
  const maxActions = Math.max(
    1,
    Math.min(256, Math.floor(options.maxActionWitnesses ?? DEFAULT_MAX_ACTION_WITNESSES)),
  );

  let truncated =
    (context.witnesses.state === 'measured' && context.witnesses.truncated === true) ||
    (context.masks.state === 'measured' && context.masks.truncated === true);

  const occlusionMasks = context.masks.state === 'measured' ? context.masks.data : undefined;
  const findings: ExtendedLayoutFinding[] = [];
  const probeVerdicts: ProbeVerdict[] = [];
  const actionEvaluations: ActionWitnessEvaluation[] = [];

  if (context.witnesses.state === 'measured') {
    const actionWitnesses = context.witnesses.data.filter(
      (w): w is ActionWitness => w.kind === 'action',
    );
    if (actionWitnesses.length > maxActions) {
      truncated = true;
    }
    const bounded = actionWitnesses.slice(0, maxActions);
    for (const witness of bounded) {
      const evaluated = evaluateActionTextWitness(witness, screenshot, scaleFactor, {
        lang,
        unit,
        expectedFrameId: context.frameId,
        occlusionMasks,
      });
      actionEvaluations.push(evaluated);
      probeVerdicts.push(evaluated.verdict);
      if (evaluated.finding) findings.push(evaluated.finding);
    }
  }

  return {
    findings,
    probeVerdicts,
    actionEvaluations,
    truncated,
  };
}
