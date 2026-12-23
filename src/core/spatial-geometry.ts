import type { BoxRect } from './types/bounds.js';

/**
 * 4-vertex 2D oriented bounding quad: `[x0, y0, x1, y1, x2, y2, x3, y3]` in clockwise or counter-clockwise order.
 */
export type OrientedQuad = readonly [
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
];

/**
 * Exact 2D Euclidean Signed Distance Field (Inigo Quilez `sdRoundedBox`) for a rounded rectangle.
 *
 * Returns:
 *  - `< 0` inside the rounded shape (`-d` is exact Euclidean distance to the nearest wall or corner arc)
 *  - `0` on the boundary
 *  - `> 0` outside the rounded shape (e.g. clipped rounded corner triangle)
 */
export function sdRoundedBox(
  px: number,
  py: number,
  cx: number,
  cy: number,
  hx: number,
  hy: number,
  radius: number,
): number {
  const rr = Math.max(0, Math.min(radius, hx, hy));
  const qx = Math.abs(px - cx) - hx + rr;
  const qy = Math.abs(py - cy) - hy + rr;
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - rr;
}

export function rectToOrientedQuad(rect: BoxRect): OrientedQuad {
  return [
    rect.left,
    rect.top,
    rect.right,
    rect.top,
    rect.right,
    rect.bottom,
    rect.left,
    rect.bottom,
  ];
}

export interface ObbIntersectionResult {
  readonly intersects: boolean;
  /** Minimum Translation Vector (MTV) penetration depth in logical px/pt/dp (0 when separated). */
  readonly penetrationDepth: number;
}

/**
 * Narrow-phase 2D Separating Axis Theorem (SAT) intersection test for convex 4-vertex quads (OBB / skewed boxes).
 *
 * When neither element carries a CSS rotation/skew (`orientedQuad`), falls back immediately to O(1) AABB overlap.
 * Eliminates false-positive collisions caused by inflated axis-aligned `getBoundingClientRect()` boxes on
 * CSS `transform: rotate(...)` / `skew(...)` elements (e.g. angled chart labels, corner ribbons, tilted badges).
 */
export function obbIntersects(
  rectA: BoxRect,
  quadA: OrientedQuad | undefined,
  rectB: BoxRect,
  quadB: OrientedQuad | undefined,
): ObbIntersectionResult {
  // Fast broad-phase AABB rejection
  const ox = Math.min(rectA.right, rectB.right) - Math.max(rectA.left, rectB.left);
  const oy = Math.min(rectA.bottom, rectB.bottom) - Math.max(rectA.top, rectB.top);
  if (ox <= 0 || oy <= 0) {
    return { intersects: false, penetrationDepth: 0 };
  }

  // Axis-aligned fast path (zero overhead when neither element is rotated/skewed)
  if (!quadA && !quadB) {
    return { intersects: true, penetrationDepth: Math.min(ox, oy) };
  }

  const qa = quadA ?? rectToOrientedQuad(rectA);
  const qb = quadB ?? rectToOrientedQuad(rectB);

  let minOverlap = Number.POSITIVE_INFINITY;

  const testQuadAxes = (q: OrientedQuad): boolean => {
    for (let i = 0; i < 4; i++) {
      const x1 = q[i * 2];
      const y1 = q[i * 2 + 1];
      const next = (i + 1) & 3;
      const x2 = q[next * 2];
      const y2 = q[next * 2 + 1];
      const ex = x2 - x1;
      const ey = y2 - y1;
      const len = Math.hypot(ex, ey);
      if (len < 1e-6) continue;
      // Unit normal perpendicular to edge
      const nx = -ey / len;
      const ny = ex / len;

      let minA = Number.POSITIVE_INFINITY;
      let maxA = Number.NEGATIVE_INFINITY;
      let minB = Number.POSITIVE_INFINITY;
      let maxB = Number.NEGATIVE_INFINITY;

      for (let v = 0; v < 4; v++) {
        const pA = qa[v * 2] * nx + qa[v * 2 + 1] * ny;
        if (pA < minA) minA = pA;
        if (pA > maxA) maxA = pA;
        const pB = qb[v * 2] * nx + qb[v * 2 + 1] * ny;
        if (pB < minB) minB = pB;
        if (pB > maxB) maxB = pB;
      }

      const overlap = Math.min(maxA, maxB) - Math.max(minA, minB);
      if (overlap <= 0) {
        return false; // Separating axis found -> guaranteed disjoint!
      }
      if (overlap < minOverlap) {
        minOverlap = overlap;
      }
    }
    return true;
  };

  if (!testQuadAxes(qa) || !testQuadAxes(qb)) {
    return { intersects: false, penetrationDepth: 0 };
  }

  return {
    intersects: true,
    penetrationDepth: Number.isFinite(minOverlap) ? Math.round(minOverlap * 100) / 100 : 0,
  };
}
