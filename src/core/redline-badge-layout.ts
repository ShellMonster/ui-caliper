/**
 * Pure deterministic multi-column collision-avoiding badge placement for redline overlays.
 * Searches outward across the full `[minX..maxX]` horizontal span (plus obstacle edges)
 * and exact 1D vertical intervals so clusters of 4-7+ badges in shallow crops or near a HUD
 * spread into free space with zero overlap.
 */

export interface PlacedBadgeRect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

const MAX_BADGE_X_COLUMNS = 32;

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
}): PlacedBadgeRect {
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
  const maxSteps = Math.max(
    2,
    Math.ceil(Math.max(maxX - baseBx, baseBx - minX) / stepX) + 1,
  );
  for (let k = 1; k <= maxSteps && xCols.length < MAX_BADGE_X_COLUMNS; k++) {
    addX(baseBx + stepX * k);
    addX(baseBx - stepX * k);
  }
  for (let pi = 0; pi < placed.length && xCols.length < MAX_BADGE_X_COLUMNS; pi++) {
    const p = placed[pi];
    addX(p.x + p.w + gap);
    addX(p.x - badgeW - gap);
  }
  addX(minX);
  addX(maxX);

  // Exact 1D interval slot search per X column: every free vertical slot in [minY, maxY]
  // is witnessed by {rawAbove, rawBelow, minY, maxY} or an obstacle edge +/- {gap, pad, 0}.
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
    addY(minY);
    addY(maxY);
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
    if (overlapArea(cx, cy, pad) === 0) return { x: cx, y: cy, w: badgeW, h: badgeH };
  }
  for (let i = 0; i < candidates.length; i++) {
    const [cx, cy] = candidates[i];
    if (overlapArea(cx, cy, 0) === 0) return { x: cx, y: cy, w: badgeW, h: badgeH };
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
  return { x: bestX, y: bestY, w: badgeW, h: badgeH };
}
