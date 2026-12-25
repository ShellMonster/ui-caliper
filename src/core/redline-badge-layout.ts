/**
 * Pure deterministic multi-column collision-avoiding badge placement for redline overlays.
 * Searches outward across the full `[minX..maxX]` horizontal span (plus exact obstacle
 * edges for flush multi-row packing) and exact 1D vertical intervals. When a dense cluster
 * in a shallow crop cannot fit all full labels without overlap, callers can retry with
 * `compactRedlineBadgeLabel` (e.g. `F-1 (+2px)`) or ID-only labels for zero-overlap layout.
 */

export interface PlacedBadgeRect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

export interface PlacedBadgeResult extends PlacedBadgeRect {
  readonly overlapped: boolean;
}

const MAX_BADGE_X_COLUMNS = 48;

/**
 * Shortens verbose overlay badge labels (e.g. `F-1 element-crowded (+2px)` -> `F-1 (+2px)`)
 * while preserving the finding ID and primary numeric delta when a shallow crop cannot fit
 * full labels without overlap.
 */
export function compactRedlineBadgeLabel(fullLabel: string, fallbackId: string): string {
  const trimmed = fullLabel.trim();
  const idMatch = /^([A-Z]+-\d+)\b/.exec(trimmed);
  const id = idMatch ? idMatch[1] : fallbackId.trim() || trimmed.split(/\s+/)[0] || '';
  const parenDelta = /\([^)]+\)\s*$/.exec(trimmed)?.[0]?.trim();
  if (parenDelta) {
    const compact = `${id} ${parenDelta}`;
    if (compact.length < trimmed.length) return compact;
  }
  const metricTail = /(?:[+-]?\d+(?:\.\d+)?(?:px|pt|dp|x|:1|%))\s*$/i.exec(trimmed)?.[0]?.trim();
  if (metricTail) {
    const compact = `${id} ${metricTail}`;
    if (compact.length < trimmed.length) return compact;
  }
  return id || trimmed;
}

export function placeRedlineBadge(params: {
  readonly anchorX: number;
  readonly anchorTop: number;
  readonly anchorBottom: number;
  readonly badgeW: number;
  readonly badgeH: number;
  readonly minX: number;
  readonly maxX: number;
  readonly minY: number;
  readonly maxY: number;
  readonly gap: number;
  readonly placed: readonly PlacedBadgeRect[];
}): PlacedBadgeResult {
  const { anchorX, anchorTop, anchorBottom, badgeW, badgeH, minX, maxX, minY, maxY, gap, placed } =
    params;
  const clampX = (x: number) => Math.max(minX, Math.min(maxX, x));
  const clampY = (y: number) => Math.max(minY, Math.min(maxY, y));
  const baseBx = clampX(anchorX);
  const stepX = Math.max(12, badgeW + gap);
  const pad = Math.max(1, Math.round(gap * 0.5));

  const overlapArea = (cx: number, cy: number, margin: number): number => {
    let total = 0;
    for (let i = 0; i < placed.length; i++) {
      const p = placed[i];
      const ox = Math.min(cx + badgeW + margin, p.x + p.w) - Math.max(cx - margin, p.x);
      const oy = Math.min(cy + badgeH + margin, p.y + p.h) - Math.max(cy - margin, p.y);
      if (ox > 0 && oy > 0) total += ox * oy;
    }
    return total;
  };
  const overlapsAnchor = (cy: number): boolean => cy < anchorBottom && cy + badgeH > anchorTop;

  const rawAbove = anchorTop - badgeH - gap;
  const rawBelow = anchorBottom + gap;

  const xCols: number[] = [];
  const seenX = new Set<number>();
  const addX = (x: number) => {
    if (xCols.length >= MAX_BADGE_X_COLUMNS) return;
    const cx = clampX(x);
    if (!seenX.has(cx)) {
      seenX.add(cx);
      xCols.push(cx);
    }
  };
  addX(baseBx);
  for (let pi = 0; pi < placed.length && xCols.length < MAX_BADGE_X_COLUMNS; pi++) {
    const p = placed[pi];
    addX(p.x);
    addX(p.x + p.w + gap);
    addX(p.x + p.w + pad);
    addX(p.x + p.w);
    addX(p.x - badgeW - gap);
    addX(p.x - badgeW - pad);
    addX(p.x - badgeW);
  }
  const maxSteps = Math.max(
    2,
    Math.ceil(Math.max(maxX - baseBx, baseBx - minX) / stepX) + 1,
  );
  for (let k = 1; k <= maxSteps && xCols.length < MAX_BADGE_X_COLUMNS; k++) {
    addX(baseBx + stepX * k);
    addX(baseBx - stepX * k);
  }
  addX(minX);
  addX(maxX);

  const candidates: Array<readonly [number, number]> = [];
  for (let xi = 0; xi < xCols.length; xi++) {
    const cx = xCols[xi];
    const seenY = new Set<number>();
    const ys: number[] = [];
    const addY = (y: number) => {
      const cy = clampY(y);
      if (!seenY.has(cy)) {
        seenY.add(cy);
        ys.push(cy);
      }
    };
    addY(rawAbove);
    addY(rawBelow);
    addY(minY);
    addY(maxY);
    for (let pi = 0; pi < placed.length; pi++) {
      const p = placed[pi];
      if (cx + badgeW + pad <= p.x || cx - pad >= p.x + p.w) continue;
      addY(p.y - badgeH - gap);
      addY(p.y + p.h + gap);
      addY(p.y - badgeH - pad);
      addY(p.y + p.h + pad);
      addY(p.y - badgeH);
      addY(p.y + p.h);
    }
    ys.sort((a, b) => {
      const oa = overlapsAnchor(a) ? 1 : 0;
      const ob = overlapsAnchor(b) ? 1 : 0;
      if (oa !== ob) return oa - ob;
      const da = Math.min(Math.abs(a - rawAbove), Math.abs(a - rawBelow));
      const db = Math.min(Math.abs(b - rawAbove), Math.abs(b - rawBelow));
      return da - db || a - b;
    });
    for (let yi = 0; yi < ys.length; yi++) candidates.push([cx, ys[yi]]);
  }

  for (let i = 0; i < candidates.length; i++) {
    const [cx, cy] = candidates[i];
    if (overlapArea(cx, cy, pad) === 0) return { x: cx, y: cy, w: badgeW, h: badgeH, overlapped: false };
  }
  for (let i = 0; i < candidates.length; i++) {
    const [cx, cy] = candidates[i];
    if (overlapArea(cx, cy, 0) === 0) return { x: cx, y: cy, w: badgeW, h: badgeH, overlapped: false };
  }
  let bestX = baseBx;
  let bestY = clampY(rawAbove);
  let bestArea = Number.POSITIVE_INFINITY;
  for (let i = 0; i < candidates.length; i++) {
    const [cx, cy] = candidates[i];
    const area = overlapArea(cx, cy, 0);
    if (area < bestArea) {
      bestArea = area;
      bestX = cx;
      bestY = cy;
    }
  }
  return { x: bestX, y: bestY, w: badgeW, h: badgeH, overlapped: bestArea > 0 };
}

export interface BadgeLayoutSpec<T> {
  readonly id: string;
  readonly fullLabel: string;
  readonly anchorX: number;
  readonly anchorTop: number;
  readonly anchorBottom: number;
  readonly meta: T;
}

export interface BadgeLayoutTier {
  readonly labelMode: 'full' | 'compact' | 'id';
  readonly marginX: number;
  readonly marginY: number;
  readonly gap: number;
  readonly padX: number;
  readonly padY: number;
  readonly fontScale: number;
  readonly measure: (label: string, maxW: number) => {
    readonly fittedLabel: string;
    readonly w: number;
    readonly h: number;
  };
}

export interface LaidOutBadge<T> {
  readonly rect: PlacedBadgeRect;
  readonly label: string;
  readonly padX: number;
  readonly padY: number;
  readonly fontScale: number;
  readonly meta: T;
}

/**
 * Multi-tier zero-overlap badge layout: attempts full labels first (with shallow-clip
 * margin relaxation), then automatically compacts labels (`F-1 (+2px)`) or ID-only (`F-1`)
 * only if the preceding tier cannot fit all badges without overlap.
 */
export function layoutRedlineBadges<T>(params: {
  readonly items: readonly BadgeLayoutSpec<T>[];
  readonly clipLeft: number;
  readonly clipTop: number;
  readonly clipRight: number;
  readonly clipBottom: number;
  readonly fixedObstacles: readonly PlacedBadgeRect[];
  readonly tiers: readonly BadgeLayoutTier[];
}): readonly LaidOutBadge<T>[] {
  const { items, clipLeft, clipTop, clipRight, clipBottom, fixedObstacles, tiers } = params;
  if (items.length === 0 || tiers.length === 0) return [];

  let bestResult: LaidOutBadge<T>[] = [];
  let bestOverlapCount = Number.POSITIVE_INFINITY;

  for (let ti = 0; ti < tiers.length; ti++) {
    const tier = tiers[ti];
    const placed: PlacedBadgeRect[] = [...fixedObstacles];
    const laidOut: LaidOutBadge<T>[] = [];
    let overlapCount = 0;
    const maxBadgeW = Math.max(24, Math.floor(clipRight - clipLeft - tier.marginX * 2));

    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      const rawLabel =
        tier.labelMode === 'full'
          ? item.fullLabel
          : tier.labelMode === 'compact'
            ? compactRedlineBadgeLabel(item.fullLabel, item.id)
            : item.id;
      const measured = tier.measure(rawLabel, maxBadgeW);
      const res = placeRedlineBadge({
        anchorX: item.anchorX,
        anchorTop: item.anchorTop,
        anchorBottom: item.anchorBottom,
        badgeW: measured.w,
        badgeH: measured.h,
        minX: clipLeft + tier.marginX,
        maxX: Math.max(clipLeft + tier.marginX, clipRight - measured.w - tier.marginX),
        minY: clipTop + tier.marginY,
        maxY: Math.max(clipTop + tier.marginY, clipBottom - measured.h - tier.marginY),
        gap: tier.gap,
        placed,
      });
      if (res.overlapped) overlapCount++;
      placed.push(res);
      laidOut.push({
        rect: res,
        label: measured.fittedLabel,
        padX: tier.padX,
        padY: tier.padY,
        fontScale: tier.fontScale,
        meta: item.meta,
      });
    }

    if (overlapCount === 0) return laidOut;
    if (overlapCount < bestOverlapCount) {
      bestOverlapCount = overlapCount;
      bestResult = laidOut;
    }
  }

  return bestResult;
}
