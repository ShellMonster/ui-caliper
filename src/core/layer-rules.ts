import { normalizeReportLang, pickLang } from './i18n.js';
import { validateViewportDimensions } from './rails.js';
import type {
  BoxRect,
  CoordUnit,
  LayerKind,
  LayerMeta,
  LayoutFinding,
  PopoverLayerRuleOptions,
  ReportLang,
  VisualAtom,
} from './types.js';

export interface NormalizedPopoverLayerRuleOptions {
  readonly alignTolerancePx: number;
  readonly nearMissMinPx: number;
  readonly maxAlignDriftPx: number;
  readonly minAnchorGapPx: number;
  readonly maxAnchorGapPx: number;
  readonly overflowTolerancePx: number;
}

export interface LayerRuleAnalysisResult {
  readonly findings: readonly LayoutFinding[];
  readonly analysisTimeMs: number;
}

const DEFAULT_POPOVER_OPTIONS: NormalizedPopoverLayerRuleOptions = {
  alignTolerancePx: 1.5,
  nearMissMinPx: 2,
  maxAlignDriftPx: 16,
  minAnchorGapPx: 1,
  maxAnchorGapPx: 24,
  overflowTolerancePx: 1.5,
};

const MAX_DETACHED_GAP_CHECK_PX = 80;

const ANCHORED_LAYER_KINDS: ReadonlySet<LayerKind> = new Set([
  'dropdown',
  'menu',
  'popover',
]);

const VALID_LAYER_KINDS: ReadonlySet<LayerKind> = new Set([
  'base',
  'dropdown',
  'menu',
  'popover',
  'dialog',
  'drawer',
  'sheet',
  'tab-panel',
]);

const BOX_GEOMETRY_TOLERANCE = 0.25;

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function makeBoxRect(left: number, top: number, right: number, bottom: number): BoxRect {
  const l = round2(left);
  const t = round2(top);
  const r = round2(Math.max(left, right));
  const b = round2(Math.max(top, bottom));
  const w = round2(r - l);
  const h = round2(b - t);
  return {
    left: l,
    top: t,
    right: r,
    bottom: b,
    width: w,
    height: h,
    midX: round2(l + w / 2),
    midY: round2(t + h / 2),
  };
}

function validateRange(
  name: string,
  value: number | undefined,
  fallback: number,
  min: number,
  max: number,
): number {
  if (value === undefined) return fallback;
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) {
    throw new RangeError(
      `PopoverLayerRuleOptions.${name} must be a finite number in [${min}, ${max}], got ${String(value)}`,
    );
  }
  return value;
}

/**
 * Validates that a `BoxRect` contains finite, geometrically consistent coordinates.
 */
export function validateBoxRect(name: string, rect: BoxRect): void {
  if (!rect || typeof rect !== 'object') {
    throw new RangeError(`${name} must be a valid BoxRect object`);
  }
  const fields: ReadonlyArray<keyof BoxRect> = [
    'left',
    'top',
    'right',
    'bottom',
    'width',
    'height',
    'midX',
    'midY',
  ];
  for (const key of fields) {
    const val = rect[key];
    if (typeof val !== 'number' || !Number.isFinite(val)) {
      throw new RangeError(`${name}.${key} must be a finite number, got ${String(val)}`);
    }
  }
  if (rect.width < 0 || rect.height < 0) {
    throw new RangeError(
      `${name} width and height must be non-negative, got ${rect.width}x${rect.height}`,
    );
  }
  if (rect.right < rect.left - 0.01 || rect.bottom < rect.top - 0.01) {
    throw new RangeError(
      `${name} has inverted bounds: left=${rect.left}, right=${rect.right}, top=${rect.top}, bottom=${rect.bottom}`,
    );
  }
  const expectedWidth = rect.right - rect.left;
  const expectedHeight = rect.bottom - rect.top;
  const expectedMidX = rect.left + rect.width / 2;
  const expectedMidY = rect.top + rect.height / 2;
  if (Math.abs(rect.width - expectedWidth) > BOX_GEOMETRY_TOLERANCE) {
    throw new RangeError(
      `${name} width (${rect.width}) is inconsistent with right - left (${round2(expectedWidth)})`,
    );
  }
  if (Math.abs(rect.height - expectedHeight) > BOX_GEOMETRY_TOLERANCE) {
    throw new RangeError(
      `${name} height (${rect.height}) is inconsistent with bottom - top (${round2(expectedHeight)})`,
    );
  }
  if (Math.abs(rect.midX - expectedMidX) > BOX_GEOMETRY_TOLERANCE) {
    throw new RangeError(
      `${name} midX (${rect.midX}) is inconsistent with left + width / 2 (${round2(expectedMidX)})`,
    );
  }
  if (Math.abs(rect.midY - expectedMidY) > BOX_GEOMETRY_TOLERANCE) {
    throw new RangeError(
      `${name} midY (${rect.midY}) is inconsistent with top + height / 2 (${round2(expectedMidY)})`,
    );
  }
}

/**
 * Validates and normalizes `PopoverLayerRuleOptions`, throwing `RangeError` on any invalid bound.
 */
export function validatePopoverLayerRuleOptions(
  userOptions?: PopoverLayerRuleOptions,
): NormalizedPopoverLayerRuleOptions {
  if (!userOptions) return DEFAULT_POPOVER_OPTIONS;

  const alignTolerancePx = validateRange(
    'alignTolerancePx',
    userOptions.alignTolerancePx,
    DEFAULT_POPOVER_OPTIONS.alignTolerancePx,
    0,
    10,
  );
  const nearMissMinPx = validateRange(
    'nearMissMinPx',
    userOptions.nearMissMinPx,
    DEFAULT_POPOVER_OPTIONS.nearMissMinPx,
    0.5,
    30,
  );
  const maxAlignDriftPx = validateRange(
    'maxAlignDriftPx',
    userOptions.maxAlignDriftPx,
    Math.max(DEFAULT_POPOVER_OPTIONS.maxAlignDriftPx, nearMissMinPx),
    nearMissMinPx,
    80,
  );
  const minAnchorGapPx = validateRange(
    'minAnchorGapPx',
    userOptions.minAnchorGapPx,
    DEFAULT_POPOVER_OPTIONS.minAnchorGapPx,
    0,
    32,
  );
  const maxAnchorGapPx = validateRange(
    'maxAnchorGapPx',
    userOptions.maxAnchorGapPx,
    Math.max(DEFAULT_POPOVER_OPTIONS.maxAnchorGapPx, minAnchorGapPx),
    minAnchorGapPx,
    MAX_DETACHED_GAP_CHECK_PX,
  );
  const overflowTolerancePx = validateRange(
    'overflowTolerancePx',
    userOptions.overflowTolerancePx,
    DEFAULT_POPOVER_OPTIONS.overflowTolerancePx,
    0,
    20,
  );

  return {
    alignTolerancePx,
    nearMissMinPx,
    maxAlignDriftPx,
    minAnchorGapPx,
    maxAnchorGapPx,
    overflowTolerancePx,
  };
}

function buildSurfaceAtom(layer: LayerMeta, rect: BoxRect): VisualAtom {
  return {
    id: `LAYER-SURFACE-${layer.id}`,
    kind: 'card',
    subKind: 'card',
    tag: layer.kind,
    label: `${layer.kind} "${layer.label}"`,
    selector: `[data-layer="${layer.id}"]`,
    regionId: `layer-${layer.id}`,
    ancestorAtomIds: [],
    rect,
  };
}

function buildTriggerAtom(layer: LayerMeta, rect: BoxRect): VisualAtom {
  const anchor = layer.anchor!;
  return {
    id: `LAYER-TRIGGER-${layer.id}`,
    kind: 'control',
    subKind: 'button',
    tag: 'trigger',
    label: anchor.triggerLabel || `trigger "${layer.label}"`,
    selector: anchor.triggerSelector || `[data-layer-trigger="${layer.id}"]`,
    regionId: 'layer-base',
    ancestorAtomIds: [],
    rect,
  };
}

function buildViewportAtom(viewport: { readonly width: number; readonly height: number }): VisualAtom {
  return {
    id: 'LAYER-VIEWPORT',
    kind: 'card',
    subKind: 'card',
    tag: 'viewport',
    label: `viewport ${viewport.width}×${viewport.height}`,
    selector: 'viewport',
    regionId: 'viewport',
    ancestorAtomIds: [],
    rect: makeBoxRect(0, 0, viewport.width, viewport.height),
  };
}

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

/**
 * Pure platform-agnostic cross-layer geometry engine.
 *
 * Evaluates:
 *   1. `popover-viewport-overflow` — any overlay layer with `anchor.surfaceRect` clipped past viewport edges.
 *   2. `popover-anchor-misalign` — anchored `dropdown` / `menu` / `popover` near-miss edge drift vs its trigger.
 *   3. `popover-anchor-gap` — anchored `dropdown` / `menu` / `popover` overlapping, flush-stuck, or detached too far from its trigger.
 */
export function analyzeLayerAnchorRules(
  layer: LayerMeta | undefined,
  viewport: { readonly width: number; readonly height: number },
  unit: CoordUnit = 'px',
  options?: PopoverLayerRuleOptions,
  lang?: ReportLang,
): LayerRuleAnalysisResult {
  validateViewportDimensions(viewport);
  const opts = validatePopoverLayerRuleOptions(options);
  const resolvedLang = normalizeReportLang(lang);
  const startTime = performance.now();

  if (!layer) {
    return { findings: [], analysisTimeMs: round2(performance.now() - startTime) };
  }

  if (typeof layer.id !== 'string' || !layer.id.trim()) {
    throw new RangeError(`LayerMeta.id must be a non-empty string, got ${String(layer.id)}`);
  }
  if (typeof layer.label !== 'string' || !layer.label.trim()) {
    throw new RangeError(`LayerMeta.label must be a non-empty string, got ${String(layer.label)}`);
  }
  if (!VALID_LAYER_KINDS.has(layer.kind)) {
    throw new RangeError(`LayerMeta.kind must be a valid LayerKind, got ${String(layer.kind)}`);
  }
  if (!Number.isInteger(layer.index) || layer.index < 0) {
    throw new RangeError(`LayerMeta.index must be a non-negative integer, got ${String(layer.index)}`);
  }

  const anchor = layer.anchor;
  if (!anchor) {
    return { findings: [], analysisTimeMs: round2(performance.now() - startTime) };
  }

  validateBoxRect('LayerMeta.anchor.surfaceRect', anchor.surfaceRect);
  if (anchor.triggerRect) {
    validateBoxRect('LayerMeta.anchor.triggerRect', anchor.triggerRect);
  }
  if (anchor.zIndex !== undefined && (typeof anchor.zIndex !== 'number' || !Number.isFinite(anchor.zIndex))) {
    throw new RangeError(`LayerMeta.anchor.zIndex must be a finite number, got ${String(anchor.zIndex)}`);
  }
  if (
    anchor.alignedWithTriggerItem !== undefined &&
    typeof anchor.alignedWithTriggerItem !== 'boolean'
  ) {
    throw new TypeError(
      `LayerMeta.anchor.alignedWithTriggerItem must be a boolean, got ${typeof anchor.alignedWithTriggerItem}`,
    );
  }

  const findings: LayoutFinding[] = [];
  const surface = anchor.surfaceRect;
  const surfaceAtom = buildSurfaceAtom(layer, surface);
  let nextId = 1;

  // ---------------------------------------------------------------------------
  // Rule 1: `popover-viewport-overflow` (applies to ALL layers with surfaceRect)
  // ---------------------------------------------------------------------------
  const overflowEdges: Array<{
    readonly dir: 'left' | 'top' | 'right' | 'bottom';
    readonly cn: string;
    readonly amount: number;
  }> = [];

  const leftOver = round2(-surface.left);
  const topOver = round2(-surface.top);
  const rightOver = round2(surface.right - viewport.width);
  const bottomOver = round2(surface.bottom - viewport.height);

  if (leftOver > opts.overflowTolerancePx) {
    overflowEdges.push({ dir: 'left', cn: '左侧', amount: leftOver });
  }
  if (topOver > opts.overflowTolerancePx) {
    overflowEdges.push({ dir: 'top', cn: '顶部', amount: topOver });
  }
  if (rightOver > opts.overflowTolerancePx) {
    overflowEdges.push({ dir: 'right', cn: '右侧', amount: rightOver });
  }
  // Tab panels are in-flow document sections that naturally scroll vertically below the fold;
  // check horizontal/top clipping on tab-panels while checking all 4 edges on floating overlays.
  if (layer.kind !== 'tab-panel' && bottomOver > opts.overflowTolerancePx) {
    overflowEdges.push({ dir: 'bottom', cn: '底部', amount: bottomOver });
  }

  if (overflowEdges.length > 0) {
    overflowEdges.sort((a, b) => b.amount - a.amount);
    const primary = overflowEdges[0];
    const visLeft = clamp(surface.left, 0, viewport.width);
    const visRight = clamp(surface.right, 0, viewport.width);
    const visTop = clamp(surface.top, 0, viewport.height);
    const visBottom = clamp(surface.bottom, 0, viewport.height);
    const bandThickness = Math.min(20, Math.max(4, primary.amount));

    let highlightRect: BoxRect;
    if (primary.dir === 'right') {
      highlightRect = makeBoxRect(
        Math.max(0, viewport.width - bandThickness),
        visTop,
        viewport.width,
        Math.max(visTop + 4, visBottom),
      );
    } else if (primary.dir === 'left') {
      highlightRect = makeBoxRect(
        0,
        visTop,
        Math.min(viewport.width, bandThickness),
        Math.max(visTop + 4, visBottom),
      );
    } else if (primary.dir === 'bottom') {
      highlightRect = makeBoxRect(
        visLeft,
        Math.max(0, viewport.height - bandThickness),
        Math.max(visLeft + 4, visRight),
        viewport.height,
      );
    } else {
      highlightRect = makeBoxRect(
        visLeft,
        0,
        Math.max(visLeft + 4, visRight),
        Math.min(viewport.height, bandThickness),
      );
    }

    const detailZh = overflowEdges.map((e) => `${e.cn}超出 ${e.amount}${unit}`).join('、');
    const detailEn = overflowEdges.map((e) => `${e.dir} by ${e.amount}${unit}`).join(', ');
    findings.push({
      id: `L-${nextId++}`,
      rule: 'popover-viewport-overflow',
      axis: 'spacing',
      severity: 'error',
      subject: surfaceAtom,
      anchor: buildViewportAtom(viewport),
      deltaPx: primary.amount,
      crossRegion: false,
      message: pickLang(
        resolvedLang,
        `浮层 "${layer.label}" 超出视口边界：${detailZh}`,
        `Overlay "${layer.label}" overflows viewport: ${detailEn}`,
      ),
      spacingMetrics: {
        kind: 'overflow',
        direction: primary.dir,
        measuredPx: primary.amount,
        expectedPx: 0,
        highlightRect,
        unit,
      },
    });
  }

  // ---------------------------------------------------------------------------
  // Rules 2 & 3: Anchored popover rules (ONLY dropdown / menu / popover + triggerRect)
  // Dialog, drawer, sheet, and tab-panel intentionally skip anchor align/gap checks.
  // ---------------------------------------------------------------------------
  if (!ANCHORED_LAYER_KINDS.has(layer.kind) || !anchor.triggerRect) {
    return { findings, analysisTimeMs: round2(performance.now() - startTime) };
  }

  const trigger = anchor.triggerRect;
  const triggerAtom = buildTriggerAtom(layer, trigger);

  const overlapW = Math.min(surface.right, trigger.right) - Math.max(surface.left, trigger.left);
  const overlapH = Math.min(surface.bottom, trigger.bottom) - Math.max(surface.top, trigger.top);

  const vGapSigned =
    surface.top >= trigger.bottom
      ? surface.top - trigger.bottom
      : trigger.top >= surface.bottom
        ? trigger.top - surface.bottom
        : -overlapH;
  const hGapSigned =
    surface.left >= trigger.right
      ? surface.left - trigger.right
      : trigger.left >= surface.right
        ? trigger.left - surface.right
        : -overlapW;

  // Intentional `alignItemWithTrigger` overlay Select (Base UI Select, Radix `position="item-aligned"`,
  // macOS `NSPopUpButton`): only applies to `dropdown` layers with explicit item-alignment signal
  // whose popup cleanly covers the trigger vertically (no partial edge crash) and aligns horizontally.
  const isIntentionalItemAlignedSelect =
    layer.kind === 'dropdown' &&
    anchor.alignedWithTriggerItem === true &&
    overlapW >= 4 &&
    overlapH >= 2 &&
    surface.top <= trigger.top + 4 &&
    surface.bottom >= trigger.bottom - 4 &&
    overlapW >= Math.min(surface.width, trigger.width) * 0.85 &&
    surface.width >= trigger.width * 0.8 &&
    surface.width <= Math.max(trigger.width * 1.8, trigger.width + 96) &&
    (Math.abs(surface.left - trigger.left) <= 12 ||
      Math.abs(surface.right - trigger.right) <= 12 ||
      Math.abs(surface.midX - trigger.midX) <= 12);

  let isHorizontalPlacement: boolean;
  if (isIntentionalItemAlignedSelect) {
    isHorizontalPlacement = false;
  } else if (hGapSigned >= 0 && vGapSigned < 0) {
    isHorizontalPlacement = true;
  } else if (vGapSigned >= 0 && hGapSigned < 0) {
    isHorizontalPlacement = false;
  } else if (hGapSigned >= 0 && vGapSigned >= 0) {
    isHorizontalPlacement =
      hGapSigned > vGapSigned &&
      Math.abs(surface.midX - trigger.midX) > Math.abs(surface.midY - trigger.midY);
  } else {
    isHorizontalPlacement = overlapH > overlapW;
  }

  // Rule 2: `popover-anchor-misalign`
  const alignCandidates = isHorizontalPlacement
    ? [
        { cn: '顶边', en: 'top edge', diff: surface.top - trigger.top, railCoord: trigger.top },
        { cn: '底边', en: 'bottom edge', diff: surface.bottom - trigger.bottom, railCoord: trigger.bottom },
        { cn: '垂直中线', en: 'vertical center', diff: surface.midY - trigger.midY, railCoord: trigger.midY },
      ]
    : [
        { cn: '左缘', en: 'left edge', diff: surface.left - trigger.left, railCoord: trigger.left },
        { cn: '右缘', en: 'right edge', diff: surface.right - trigger.right, railCoord: trigger.right },
        { cn: '水平中线', en: 'horizontal center', diff: surface.midX - trigger.midX, railCoord: trigger.midX },
      ];

  let bestCandidate = alignCandidates[0];
  for (let i = 1; i < alignCandidates.length; i++) {
    if (Math.abs(alignCandidates[i].diff) < Math.abs(bestCandidate.diff)) {
      bestCandidate = alignCandidates[i];
    }
  }

  const absAlignDiff = Math.abs(bestCandidate.diff);
  if (
    absAlignDiff > opts.alignTolerancePx &&
    absAlignDiff >= opts.nearMissMinPx &&
    absAlignDiff <= opts.maxAlignDriftPx
  ) {
    const signedDiff = round2(bestCandidate.diff);
    findings.push({
      id: `L-${nextId++}`,
      rule: 'popover-anchor-misalign',
      axis: isHorizontalPlacement ? 'y' : 'x',
      severity: absAlignDiff >= 4 ? 'error' : 'warn',
      subject: surfaceAtom,
      anchor: triggerAtom,
      railCoord: round2(bestCandidate.railCoord),
      deltaPx: signedDiff,
      crossRegion: true,
      message: pickLang(
        resolvedLang,
        `浮层 "${layer.label}" 与触发器${bestCandidate.cn}差一点对齐：偏差 ${signedDiff > 0 ? `+${signedDiff}` : signedDiff}${unit}（参考线 ${round2(bestCandidate.railCoord)}${unit}）`,
        `Popover "${layer.label}" ${bestCandidate.en} drifts ${signedDiff > 0 ? `+${signedDiff}` : signedDiff}${unit} from trigger reference (${round2(bestCandidate.railCoord)}${unit})`,
      ),
    });
  }

  // Rule 3: `popover-anchor-gap`
  if (overlapW >= 4 && overlapH >= 2) {
    if (!isIntentionalItemAlignedSelect) {
      const interRect = makeBoxRect(
        Math.max(surface.left, trigger.left),
        Math.max(surface.top, trigger.top),
        Math.min(surface.right, trigger.right),
        Math.min(surface.bottom, trigger.bottom),
      );
      const overlapDepth = round2(isHorizontalPlacement ? overlapW : overlapH);
      findings.push({
        id: `L-${nextId++}`,
        rule: 'popover-anchor-gap',
        axis: 'spacing',
        severity: 'error',
        subject: surfaceAtom,
        anchor: triggerAtom,
        deltaPx: overlapDepth,
        crossRegion: true,
        message: pickLang(
          resolvedLang,
          `浮层 "${layer.label}" 遮挡触发器：交叠 ${round2(overlapW)}×${round2(overlapH)}${unit}`,
          `Popover "${layer.label}" overlaps its trigger by ${round2(overlapW)}×${round2(overlapH)}${unit}`,
        ),
        spacingMetrics: {
          kind: 'overlap',
          direction: isHorizontalPlacement ? 'horizontal' : 'vertical',
          measuredPx: overlapDepth,
          expectedPx: opts.minAnchorGapPx,
          highlightRect: interRect,
          unit,
        },
      });
    }
  } else {
    const rawGap = isHorizontalPlacement ? hGapSigned : vGapSigned;
    const gap = round2(Math.max(0, rawGap));

    const buildGapBand = (): BoxRect => {
      if (isHorizontalPlacement) {
        const y1 = Math.max(surface.top, trigger.top);
        const y2 = Math.min(surface.bottom, trigger.bottom);
        const bandTop = y2 > y1 + 2 ? y1 : Math.min(surface.top, trigger.top);
        const bandBottom = y2 > y1 + 2 ? y2 : Math.max(surface.bottom, trigger.bottom);
        if (surface.left >= trigger.right) {
          const xStart = trigger.right;
          const xEnd = Math.max(surface.left, xStart + 2);
          return makeBoxRect(xStart, bandTop, xEnd, bandBottom);
        }
        const xStart = Math.min(surface.right, trigger.left - 2);
        return makeBoxRect(xStart, bandTop, trigger.left, bandBottom);
      }

      const x1 = Math.max(surface.left, trigger.left);
      const x2 = Math.min(surface.right, trigger.right);
      const bandLeft = x2 > x1 + 2 ? x1 : trigger.left;
      const bandRight = x2 > x1 + 2 ? x2 : trigger.right;
      if (surface.top >= trigger.bottom) {
        const yStart = trigger.bottom;
        const yEnd = Math.max(surface.top, yStart + 2);
        return makeBoxRect(bandLeft, yStart, bandRight, yEnd);
      }
      const yStart = Math.min(surface.bottom, trigger.top - 2);
      return makeBoxRect(bandLeft, yStart, bandRight, trigger.top);
    };

    if (gap < opts.minAnchorGapPx) {
      findings.push({
        id: `L-${nextId++}`,
        rule: 'popover-anchor-gap',
        axis: 'spacing',
        severity: 'warn',
        subject: surfaceAtom,
        anchor: triggerAtom,
        deltaPx: round2(gap - opts.minAnchorGapPx),
        crossRegion: true,
        message: pickLang(
          resolvedLang,
          `浮层 "${layer.label}" 与触发器贴死无呼吸间隙：实测间距 ${gap}${unit} < ${opts.minAnchorGapPx}${unit}`,
          `Popover "${layer.label}" sits flush against trigger: gap ${gap}${unit} < ${opts.minAnchorGapPx}${unit}`,
        ),
        spacingMetrics: {
          kind: 'gap',
          direction: isHorizontalPlacement ? 'horizontal' : 'vertical',
          measuredPx: gap,
          expectedPx: opts.minAnchorGapPx,
          highlightRect: buildGapBand(),
          unit,
        },
      });
    } else if (gap > opts.maxAnchorGapPx && gap <= MAX_DETACHED_GAP_CHECK_PX) {
      findings.push({
        id: `L-${nextId++}`,
        rule: 'popover-anchor-gap',
        axis: 'spacing',
        severity: 'warn',
        subject: surfaceAtom,
        anchor: triggerAtom,
        deltaPx: round2(gap - opts.maxAnchorGapPx),
        crossRegion: true,
        message: pickLang(
          resolvedLang,
          `浮层 "${layer.label}" 与触发器间距过大：实测间距 ${gap}${unit} > ${opts.maxAnchorGapPx}${unit}`,
          `Popover "${layer.label}" floats too far from trigger: gap ${gap}${unit} > ${opts.maxAnchorGapPx}${unit}`,
        ),
        spacingMetrics: {
          kind: 'gap',
          direction: isHorizontalPlacement ? 'horizontal' : 'vertical',
          measuredPx: gap,
          expectedPx: opts.maxAnchorGapPx,
          highlightRect: buildGapBand(),
          unit,
        },
      });
    }
  }

  return {
    findings,
    analysisTimeMs: round2(performance.now() - startTime),
  };
}
