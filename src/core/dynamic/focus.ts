import { clamp, intersectBoxRects, makeBoxRect, round2, wcagContrastRatio } from '../geometry.js';
import { pickLang } from '../i18n.js';
import type { PixelImage } from '../png-codec.js';
import type { VisualAtom } from '../types/atom.js';
import type { CoordUnit, ReportLang } from '../types/base.js';
import type { BoxRect } from '../types/bounds.js';
import type { ExtendedLayoutFinding } from '../types/l0/extensions.js';
import { rgbAt, rgbDist } from '../optical/primitives.js';

export const MAX_FOCUS_PROBE_CANDIDATES = 12;
export const MAX_FOCUS_PROBE_TOTAL_PIXELS = 4_000_000;
const FOCUS_DIFF_RGB_THRESHOLD = 18;
const FOCUS_APPEARANCE_MIN_CONTRAST = 3.0;
const MAX_MEDIAN_RESERVOIR = 8192;

/**
 * Structural equivalent of L1 `FocusReadabilityReferenceItem` for focus rules.
 * Defined locally in tier 0 to maintain strict tier isolation.
 */
export interface FocusReferenceItem {
  readonly autoFix: false;
  readonly affectsScore: false;
  readonly affectsGate: false;
  readonly id: 'focus-not-obscured' | 'focus-appearance';
  readonly level: 'info';
  readonly basis: 'platform-recommendation';
  readonly action: 'review';
  readonly source: string;
  readonly message: string;
  readonly atomIds: readonly string[];
  readonly limitations: readonly string[];
  readonly measured: Readonly<{
    readonly visibleFraction?: number;
    readonly areaCssPx2?: number;
    readonly requiredAreaCssPx2?: number;
    readonly ratio?: number;
  }>;
}

export interface FocusProbeCandidateInput {
  readonly selector: string;
  readonly atom?: VisualAtom;
  readonly targetRect: BoxRect;
  /** Logical clip rectangle of the captured PNG (origin of A / B / A' images). */
  readonly captureClip: BoxRect;
  /** Optional overflow:hidden/clip ancestor rect in logical viewport coordinates. */
  readonly clipAncestorRect?: BoxRect;
  /**
   * Optional symmetric outward focus indicator extent in CSS px (`outlineWidth + outlineOffset`).
   */
  readonly expectedOutwardRingPx?: number;
  /**
   * Optional directional outward focus indicator extents per side in CSS px (focus-added visible
   * outline + non-inset, non-transparent box-shadow delta). Takes precedence over `expectedOutwardRingPx`
   * so one-sided shadows (e.g. `0 4px 0 black`) only clip the protruding edge!
   */
  readonly expectedOutwardRingEdges?: Readonly<{
    readonly top: number;
    readonly right: number;
    readonly bottom: number;
    readonly left: number;
  }>;
  /** Optional foreground occlusion masks (sticky headers/footers/banners) in logical coordinates. */
  readonly occlusionMasks?: readonly BoxRect[];
  readonly scaleFactor: number;
  readonly unit?: CoordUnit;
  readonly lang?: ReportLang;
}

export interface FocusProbeImages {
  /** Baseline capture before forcing `:focus` / `:focus-visible`. */
  readonly before: PixelImage;
  /** Capture while `:focus` + `:focus-visible` pseudo-states are forced via CDP. */
  readonly focused: PixelImage;
  /** Baseline capture after clearing forced pseudo-states (must match `before`). */
  readonly after: PixelImage;
}

export interface FocusProbeEvaluation {
  readonly selector: string;
  readonly state: 'verified-clean' | 'clipped' | 'invalidated' | 'unverified';
  readonly reason?: string;
  readonly baselineDriftPixels: number;
  readonly baselineDriftRatio: number;
  readonly changedPixels: number;
  readonly changedAreaCssPx2: number;
  readonly highContrastAreaCssPx2: number;
  readonly requiredAreaCssPx2: number;
  readonly focusChangeContrastRatio?: number;
  readonly visibleFraction: number;
  readonly clippedEdges: readonly ('top' | 'right' | 'bottom' | 'left')[];
  readonly focusBounds?: BoxRect;
  readonly clipFinding?: ExtendedLayoutFinding;
  readonly referenceItems: readonly FocusReferenceItem[];
}

function computeVisibleFraction(targetRect: BoxRect, masks: readonly BoxRect[]): number {
  const area = targetRect.width * targetRect.height;
  if (area <= 0) return 0;
  if (masks.length === 0) return 1;

  const clipped: BoxRect[] = [];
  for (const m of masks) {
    const inter = intersectBoxRects(targetRect, m);
    if (inter && inter.width > 0 && inter.height > 0) {
      clipped.push(inter);
    }
  }
  if (clipped.length === 0) return 1;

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

  return clamp(1 - coveredArea / area, 0, 1);
}

function buildSyntheticFocusAtom(input: FocusProbeCandidateInput): VisualAtom {
  if (input.atom) return input.atom;
  return {
    id: `focus:${input.selector}`,
    kind: 'control',
    subKind: 'button',
    tag: 'button',
    label: `control "${input.selector}"`,
    selector: input.selector,
    regionId: 'main',
    ancestorAtomIds: [],
    rect: input.targetRect,
  };
}

/**
 * Pure pixel-diff evaluator for the CDP `:focus-visible` A → B → A' probe.
 *
 * Invariants:
 * 1. ANY non-zero A vs A' pixel diff invalidates `verified-clean` (`state: 'invalidated'`).
 * 2. Empty diff (A === B) is `unverified` — NEVER proves clipping or focus-appearance pass.
 * 3. Inset focus rings (`outline-offset: -2px`) and contained outward rings (e.g. 2px ring
 *    inside 2px padding) stay 0 FP; only rings strictly truncated by `clipAncestorRect` fire.
 * 4. Emits `focus-ring-clipped` with canonical `axis: 'spacing'` (matching `RULE_CATALOG`).
 * 5. Counts SC 2.4.13 high-contrast changed pixels EXACTLY across the entire focus region
 *    (zero 2,048-pixel early-stop bias).
 */
export function evaluateFocusProbePixels(
  input: FocusProbeCandidateInput,
  images: FocusProbeImages,
): FocusProbeEvaluation {
  const { before, focused, after } = images;
  const lang: ReportLang = input.lang === 'en' ? 'en' : 'zh';
  const unit: CoordUnit = input.unit ?? 'px';
  const s = input.scaleFactor;

  if (!Number.isFinite(s) || s <= 0 || s > 10) {
    throw new RangeError(`scaleFactor must be in (0, 10], got ${String(s)}`);
  }

  const requiredAreaCssPx2 = round2(4 * (input.targetRect.width + input.targetRect.height));
  const rawVisibleFraction = computeVisibleFraction(input.targetRect, input.occlusionMasks ?? []);
  const visibleFraction = round2(rawVisibleFraction);
  const referenceItems: FocusReferenceItem[] = [];
  const atomIds = input.atom ? [input.atom.id] : [];

  // SC 2.4.11 (AA): Focus Not Obscured (Minimum) — strictly 100% completely obscured (not 99% partial)
  if (rawVisibleFraction <= 1e-6) {
    referenceItems.push({
      autoFix: false,
      affectsScore: false,
      affectsGate: false,
      id: 'focus-not-obscured',
      level: 'info',
      basis: 'platform-recommendation',
      action: 'review',
      source: 'WCAG 2.2 SC 2.4.11 Focus Not Obscured (Minimum) — simulated CDP focus probe',
      message: pickLang(
        lang,
        `[模拟证据] 焦点目标 ${input.selector} 被固定/粘性遮挡层完全覆盖（可见占比 ${Math.round(visibleFraction * 100)}%）`,
        `[Simulated evidence] Focused target ${input.selector} is completely obscured by foreground masks (visible ${Math.round(visibleFraction * 100)}%)`,
      ),
      atomIds,
      limitations: ['simulated-cdp-force-pseudo-state'],
      measured: { visibleFraction },
    });
  }

  if (
    before.width !== focused.width ||
    before.height !== focused.height ||
    before.width !== after.width ||
    before.height !== after.height
  ) {
    return {
      selector: input.selector,
      state: 'invalidated',
      reason: 'frame-dimension-mismatch',
      baselineDriftPixels: 0,
      baselineDriftRatio: 1,
      changedPixels: 0,
      changedAreaCssPx2: 0,
      highContrastAreaCssPx2: 0,
      requiredAreaCssPx2,
      visibleFraction,
      clippedEdges: [],
      referenceItems,
    };
  }

  const totalPixels = Math.max(1, before.width * before.height);
  let baselineDriftPixels = 0;
  let changedPixels = 0;
  let highContrastChangedPixels = 0;
  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;

  let outwardChangedPixels = 0;
  // Deterministic strided reservoir for unbiased median contrast across the entire ring
  const contrastSamples: number[] = [];

  const tLeft = (input.targetRect.left - input.captureClip.left) * s;
  const tTop = (input.targetRect.top - input.captureClip.top) * s;
  const tRight = (input.targetRect.right - input.captureClip.left) * s;
  const tBottom = (input.targetRect.bottom - input.captureClip.top) * s;

  const clip = input.clipAncestorRect;
  const cLeft = clip ? (clip.left - input.captureClip.left) * s : Number.NEGATIVE_INFINITY;
  const cTop = clip ? (clip.top - input.captureClip.top) * s : Number.NEGATIVE_INFINITY;
  const cRight = clip ? (clip.right - input.captureClip.left) * s : Number.POSITIVE_INFINITY;
  const cBottom = clip ? (clip.bottom - input.captureClip.top) * s : Number.POSITIVE_INFINITY;

  const edgeMargin = Math.max(1, Math.round(1.5 * s));
  let outwardTop = 0;
  let outwardBottom = 0;
  let outwardLeft = 0;
  let outwardRight = 0;
  let flushClipTop = 0;
  let flushClipBottom = 0;
  let flushClipLeft = 0;
  let flushClipRight = 0;

  for (let y = 0; y < before.height; y++) {
    for (let x = 0; x < before.width; x++) {
      const aRgb = rgbAt(before, x, y);
      const aPrimeRgb = rgbAt(after, x, y);
      // Strict restoration check: ANY pixel difference between A and A' flags baseline drift!
      if (aRgb[0] !== aPrimeRgb[0] || aRgb[1] !== aPrimeRgb[1] || aRgb[2] !== aPrimeRgb[2]) {
        baselineDriftPixels++;
      }

      const bRgb = rgbAt(focused, x, y);
      const diffAB = rgbDist(aRgb, bRgb);
      if (diffAB > FOCUS_DIFF_RGB_THRESHOLD) {
        changedPixels++;
        if (x < minX) minX = x;
        if (x + 1 > maxX) maxX = x + 1;
        if (y < minY) minY = y;
        if (y + 1 > maxY) maxY = y + 1;

        // Exact full-region WCAG 2.2 SC 2.4.13 contrast accounting (no early stop!)
        const ratio = wcagContrastRatio(aRgb, bRgb);
        if (ratio >= FOCUS_APPEARANCE_MIN_CONTRAST) {
          highContrastChangedPixels++;
        }
        if (contrastSamples.length < MAX_MEDIAN_RESERVOIR) {
          contrastSamples.push(ratio);
        } else {
          // Deterministic Knuth-style slot replacement across full region
          const slot = (changedPixels * 2654435761) >>> 0;
          const idx = slot % changedPixels;
          if (idx < MAX_MEDIAN_RESERVOIR) {
            contrastSamples[idx] = ratio;
          }
        }

        const outsideTarget = x < tLeft || x >= tRight || y < tTop || y >= tBottom;
        if (outsideTarget) {
          outwardChangedPixels++;
          if (y < tTop) outwardTop++;
          if (y >= tBottom) outwardBottom++;
          if (x < tLeft) outwardLeft++;
          if (x >= tRight) outwardRight++;
        }

        if (clip) {
          if (Math.abs(y - cTop) <= edgeMargin && y >= cTop - 1) flushClipTop++;
          if (Math.abs(y - (cBottom - 1)) <= edgeMargin && y <= cBottom) flushClipBottom++;
          if (Math.abs(x - cLeft) <= edgeMargin && x >= cLeft - 1) flushClipLeft++;
          if (Math.abs(x - (cRight - 1)) <= edgeMargin && x <= cRight) flushClipRight++;
        }
      }
    }
  }

  const baselineDriftRatio = baselineDriftPixels / totalPixels;
  if (baselineDriftPixels > 0) {
    return {
      selector: input.selector,
      state: 'invalidated',
      reason: 'baseline-drift',
      baselineDriftPixels,
      baselineDriftRatio: round2(baselineDriftRatio),
      changedPixels,
      changedAreaCssPx2: round2(changedPixels / (s * s)),
      highContrastAreaCssPx2: round2(highContrastChangedPixels / (s * s)),
      requiredAreaCssPx2,
      visibleFraction,
      clippedEdges: [],
      referenceItems,
    };
  }

  const changedAreaCssPx2 = round2(changedPixels / (s * s));
  const highContrastAreaCssPx2 = round2(highContrastChangedPixels / (s * s));

  if (changedPixels < Math.max(4, Math.round(4 * s * s))) {
    referenceItems.push({
      autoFix: false,
      affectsScore: false,
      affectsGate: false,
      id: 'focus-appearance',
      level: 'info',
      basis: 'platform-recommendation',
      action: 'review',
      source: 'WCAG 2.2 SC 2.4.13 Focus Appearance — simulated CDP focus probe',
      message: pickLang(
        lang,
        `[模拟证据] 未检测到 ${input.selector} 在 :focus-visible 下的可见像素变化（变化面积 ${changedAreaCssPx2}px² < 参考最小周界面积 ${requiredAreaCssPx2}px²）`,
        `[Simulated evidence] No visible focus indicator pixel change detected on ${input.selector} (${changedAreaCssPx2}px² < required ${requiredAreaCssPx2}px²)`,
      ),
      atomIds,
      limitations: ['simulated-cdp-force-pseudo-state', 'empty-focus-diff'],
      measured: {
        areaCssPx2: changedAreaCssPx2,
        requiredAreaCssPx2,
      },
    });
    return {
      selector: input.selector,
      state: 'unverified',
      reason: 'empty-focus-diff',
      baselineDriftPixels,
      baselineDriftRatio: 0,
      changedPixels,
      changedAreaCssPx2,
      highContrastAreaCssPx2: 0,
      requiredAreaCssPx2,
      visibleFraction,
      clippedEdges: [],
      referenceItems,
    };
  }

  const focusBounds = makeBoxRect(
    input.captureClip.left + minX / s,
    input.captureClip.top + minY / s,
    input.captureClip.left + maxX / s,
    input.captureClip.top + maxY / s,
  );

  contrastSamples.sort((a, b) => a - b);
  const medianContrast =
    contrastSamples.length > 0
      ? contrastSamples[Math.floor(contrastSamples.length / 2)]
      : undefined;

  // SC 2.4.13 (AAA): Passes whenever pixels changing with >= 3:1 contrast cover >= 2x perimeter area
  // regardless of any additional low-contrast interior hover/focus tint.
  if (highContrastAreaCssPx2 < requiredAreaCssPx2) {
    referenceItems.push({
      autoFix: false,
      affectsScore: false,
      affectsGate: false,
      id: 'focus-appearance',
      level: 'info',
      basis: 'platform-recommendation',
      action: 'review',
      source: 'WCAG 2.2 SC 2.4.13 Focus Appearance — simulated CDP focus probe',
      message: pickLang(
        lang,
        `[模拟证据] ${input.selector} 焦点指示器有效面积 ${highContrastAreaCssPx2}px²（参考周界 ${requiredAreaCssPx2}px²，前后对比度 ${medianContrast !== undefined ? round2(medianContrast) : '—'}:1）`,
        `[Simulated evidence] Focus indicator on ${input.selector} measured ${highContrastAreaCssPx2}px² high-contrast area vs ${requiredAreaCssPx2}px² reference (contrast ${medianContrast !== undefined ? round2(medianContrast) : 'n/a'}:1)`,
      ),
      atomIds,
      limitations: ['simulated-cdp-force-pseudo-state'],
      measured: {
        areaCssPx2: highContrastAreaCssPx2,
        requiredAreaCssPx2,
        ...(medianContrast !== undefined ? { ratio: round2(medianContrast) } : {}),
      },
    });
  }

  // Real focus-ring clipping check:
  // 1. When computed `expectedOutwardRingPx` (outlineWidth + outlineOffset / outward shadow) is
  //    supplied, compare the ring's exact CSS outer bound against available clip clearance per side
  //    (tolerance 0.25px):
  //    - 1px ring in 1px top / 2px other padding -> 1.0 <= 1.25 -> 0 FP!
  //    - 2px ring in 2px padding -> 2.0 <= 2.25 -> 0 FP!
  //    - 3px ring in 2px padding -> 3.0 > 2.25 -> clipped on all 4 sides!
  //    - inset ring (`outline-offset: -3px`, expectedOutwardRingPx <= 0) -> 0 FP!
  // 2. When `expectedOutwardRingPx` is absent (pixel-only call), compare measured outward ring
  //    thickness asymmetrically across sides (`clearance < refRingThick - 0.5`), never conflating
  //    an intact 1px ring inside 1px padding with clipping.
  const clippedEdges: ('top' | 'right' | 'bottom' | 'left')[] = [];
  if (clip) {
    const clearanceTop = Math.max(0, input.targetRect.top - clip.top);
    const clearanceBottom = Math.max(0, clip.bottom - input.targetRect.bottom);
    const clearanceLeft = Math.max(0, input.targetRect.left - clip.left);
    const clearanceRight = Math.max(0, clip.right - input.targetRect.right);

    const expectedEdges =
      input.expectedOutwardRingEdges ??
      (typeof input.expectedOutwardRingPx === 'number' &&
      Number.isFinite(input.expectedOutwardRingPx)
        ? {
            top: Math.max(0, input.expectedOutwardRingPx),
            right: Math.max(0, input.expectedOutwardRingPx),
            bottom: Math.max(0, input.expectedOutwardRingPx),
            left: Math.max(0, input.expectedOutwardRingPx),
          }
        : undefined);

    if (expectedEdges) {
      const tol = 0.25;
      const topExt = Math.max(0, expectedEdges.top);
      const bottomExt = Math.max(0, expectedEdges.bottom);
      const leftExt = Math.max(0, expectedEdges.left);
      const rightExt = Math.max(0, expectedEdges.right);
      // Require positive per-side outward ring extent AND observed pixel change
      if (outwardChangedPixels > 0 || changedPixels > 0) {
        if (topExt > tol && topExt > clearanceTop + tol) clippedEdges.push('top');
        if (bottomExt > tol && bottomExt > clearanceBottom + tol) clippedEdges.push('bottom');
        if (leftExt > tol && leftExt > clearanceLeft + tol) clippedEdges.push('left');
        if (rightExt > tol && rightExt > clearanceRight + tol) clippedEdges.push('right');
      }
    } else if (outwardChangedPixels >= Math.max(8, Math.round(8 * s))) {
      const ringThickTop = Math.max(0, (tTop - minY) / s);
      const ringThickBottom = Math.max(0, (maxY - tBottom) / s);
      const ringThickLeft = Math.max(0, (tLeft - minX) / s);
      const ringThickRight = Math.max(0, (maxX - tRight) / s);
      const refRingThick = Math.max(ringThickTop, ringThickBottom, ringThickLeft, ringThickRight);

      const minFlush = Math.max(4, Math.round(4 * s));
      const minOtherOutward = Math.max(8, Math.round(8 * s));

      const isSideAsymmetricallyClipped = (
        clearance: number,
        flushCount: number,
        sideOutward: number,
        oppOutward: number,
      ): boolean =>
        refRingThick >= 1.5 &&
        clearance < refRingThick - 0.5 &&
        (flushCount >= minFlush ||
          (oppOutward >= minOtherOutward && sideOutward < oppOutward * 0.5));

      if (isSideAsymmetricallyClipped(clearanceTop, flushClipTop, outwardTop, outwardBottom)) {
        clippedEdges.push('top');
      }
      if (isSideAsymmetricallyClipped(clearanceBottom, flushClipBottom, outwardBottom, outwardTop)) {
        clippedEdges.push('bottom');
      }
      if (isSideAsymmetricallyClipped(clearanceLeft, flushClipLeft, outwardLeft, outwardRight)) {
        clippedEdges.push('left');
      }
      if (isSideAsymmetricallyClipped(clearanceRight, flushClipRight, outwardRight, outwardLeft)) {
        clippedEdges.push('right');
      }
    }
  }

  if (clippedEdges.length > 0 && clip) {
    const primaryEdge = clippedEdges[0];
    const clearance =
      primaryEdge === 'top'
        ? Math.max(0, round2(input.targetRect.top - clip.top))
        : primaryEdge === 'bottom'
          ? Math.max(0, round2(clip.bottom - input.targetRect.bottom))
          : primaryEdge === 'left'
            ? Math.max(0, round2(input.targetRect.left - clip.left))
            : Math.max(0, round2(clip.right - input.targetRect.right));
    const subjectAtom = buildSyntheticFocusAtom(input);

    const clipFinding: ExtendedLayoutFinding = {
      id: `DYN-FOCUS-${subjectAtom.id}`,
      rule: 'focus-ring-clipped',
      axis: 'spacing',
      severity: 'warn',
      subject: subjectAtom,
      anchor: subjectAtom,
      deltaPx: clearance,
      crossRegion: false,
      evidence: {
        measurement: 'pixels',
        limitations: [],
      },
      spacingMetrics: {
        kind: 'focus-clip',
        direction: primaryEdge,
        measuredPx: clearance,
        highlightRect: focusBounds,
        secondaryRect: clip,
        unit,
      },
      message: pickLang(
        lang,
        `实测焦点环在 ${clippedEdges.join('/')} 侧被裁剪容器截断（${input.selector} 距裁剪边界 ${clearance}${unit}）`,
        `Verified focus ring clipped on ${clippedEdges.join('/')} edge(s) by overflow container (${input.selector} clearance ${clearance}${unit})`,
      ),
    };

    return {
      selector: input.selector,
      state: 'clipped',
      baselineDriftPixels: 0,
      baselineDriftRatio: 0,
      changedPixels,
      changedAreaCssPx2,
      highContrastAreaCssPx2,
      requiredAreaCssPx2,
      focusChangeContrastRatio: medianContrast !== undefined ? round2(medianContrast) : undefined,
      visibleFraction,
      clippedEdges,
      focusBounds,
      clipFinding,
      referenceItems,
    };
  }

  return {
    selector: input.selector,
    state: 'verified-clean',
    baselineDriftPixels: 0,
    baselineDriftRatio: 0,
    changedPixels,
    changedAreaCssPx2,
    highContrastAreaCssPx2,
    requiredAreaCssPx2,
    focusChangeContrastRatio: medianContrast !== undefined ? round2(medianContrast) : undefined,
    visibleFraction,
    clippedEdges: [],
    focusBounds,
    referenceItems,
  };
}
