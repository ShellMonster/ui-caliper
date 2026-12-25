import { intersectBoxRects, makeBoxRect } from './geometry.js';
import type { BoxRect } from './types/bounds.js';

export interface Point2D {
  readonly x: number;
  readonly y: number;
}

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

function quadToPoints(q: OrientedQuad): Point2D[] {
  return [
    { x: q[0], y: q[1] },
    { x: q[2], y: q[3] },
    { x: q[4], y: q[5] },
    { x: q[6], y: q[7] },
  ];
}

function clipPolygonHalfPlane(
  poly: readonly Point2D[],
  inside: (p: Point2D) => boolean,
  intersect: (a: Point2D, b: Point2D) => Point2D,
): Point2D[] {
  const n = poly.length;
  if (n === 0) return [];
  const out: Point2D[] = [];
  let prev = poly[n - 1];
  let prevIn = inside(prev);
  for (let i = 0; i < n; i++) {
    const cur = poly[i];
    const curIn = inside(cur);
    if (curIn) {
      if (!prevIn) out.push(intersect(prev, cur));
      out.push(cur);
    } else if (prevIn) {
      out.push(intersect(prev, cur));
    }
    prev = cur;
    prevIn = curIn;
  }
  return out;
}

/**
 * Sutherland–Hodgman convex polygon clipping against an axis-aligned clip rectangle.
 * Returns `[]` when the clipped polygon is empty or degenerate (`< 3` vertices or near-zero area).
 */
export function clipConvexPolygonToRect(
  points: readonly Point2D[],
  clip: BoxRect,
): Point2D[] {
  let poly: Point2D[] = [...points];
  // x >= clip.left
  poly = clipPolygonHalfPlane(
    poly,
    (p) => p.x >= clip.left,
    (a, b) => {
      const t = (clip.left - a.x) / (b.x - a.x);
      return { x: clip.left, y: a.y + t * (b.y - a.y) };
    },
  );
  if (poly.length < 3) return [];
  // x <= clip.right
  poly = clipPolygonHalfPlane(
    poly,
    (p) => p.x <= clip.right,
    (a, b) => {
      const t = (clip.right - a.x) / (b.x - a.x);
      return { x: clip.right, y: a.y + t * (b.y - a.y) };
    },
  );
  if (poly.length < 3) return [];
  // y >= clip.top
  poly = clipPolygonHalfPlane(
    poly,
    (p) => p.y >= clip.top,
    (a, b) => {
      const t = (clip.top - a.y) / (b.y - a.y);
      return { x: a.x + t * (b.x - a.x), y: clip.top };
    },
  );
  if (poly.length < 3) return [];
  // y <= clip.bottom
  poly = clipPolygonHalfPlane(
    poly,
    (p) => p.y <= clip.bottom,
    (a, b) => {
      const t = (clip.bottom - a.y) / (b.y - a.y);
      return { x: a.x + t * (b.x - a.x), y: clip.bottom };
    },
  );
  if (poly.length < 3) return [];

  let area2 = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    area2 += a.x * b.y - b.x * a.y;
  }
  return Math.abs(area2) > 1e-6 ? poly : [];
}

function polygonBounds(poly: readonly Point2D[]): BoxRect {
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i];
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  return makeBoxRect(minX, minY, maxX, maxY);
}

/**
 * General 2D Separating Axis Theorem (SAT) intersection test for two convex polygons.
 */
export function convexPolygonsIntersect(
  polyA: readonly Point2D[],
  polyB: readonly Point2D[],
): ObbIntersectionResult {
  if (polyA.length < 3 || polyB.length < 3) {
    return { intersects: false, penetrationDepth: 0 };
  }
  let minOverlap = Number.POSITIVE_INFINITY;
  const testAxes = (poly: readonly Point2D[]): boolean => {
    const n = poly.length;
    for (let i = 0; i < n; i++) {
      const p1 = poly[i];
      const p2 = poly[(i + 1) % n];
      const ex = p2.x - p1.x;
      const ey = p2.y - p1.y;
      const len = Math.hypot(ex, ey);
      if (len < 1e-6) continue;
      const nx = -ey / len;
      const ny = ex / len;

      let minA = Number.POSITIVE_INFINITY;
      let maxA = Number.NEGATIVE_INFINITY;
      for (let v = 0; v < polyA.length; v++) {
        const proj = polyA[v].x * nx + polyA[v].y * ny;
        if (proj < minA) minA = proj;
        if (proj > maxA) maxA = proj;
      }
      let minB = Number.POSITIVE_INFINITY;
      let maxB = Number.NEGATIVE_INFINITY;
      for (let v = 0; v < polyB.length; v++) {
        const proj = polyB[v].x * nx + polyB[v].y * ny;
        if (proj < minB) minB = proj;
        if (proj > maxB) maxB = proj;
      }

      const overlap = Math.min(maxA, maxB) - Math.max(minA, minB);
      if (overlap <= 0) return false;
      if (overlap < minOverlap) minOverlap = overlap;
    }
    return true;
  };

  if (!testAxes(polyA) || !testAxes(polyB)) {
    return { intersects: false, penetrationDepth: 0 };
  }
  return {
    intersects: true,
    penetrationDepth: Number.isFinite(minOverlap) ? Math.round(minOverlap * 100) / 100 : 0,
  };
}

/**
 * Visible-clip-aware SAT intersection test: clips each rotated/skewed `orientedQuad` against
 * its optional `visibleRect` using Sutherland–Hodgman before running convex-polygon SAT.
 */
export function clippedObbIntersects(
  rectA: BoxRect,
  quadA: OrientedQuad | undefined,
  clipA: BoxRect | undefined,
  rectB: BoxRect,
  quadB: OrientedQuad | undefined,
  clipB: BoxRect | undefined,
): ObbIntersectionResult & { readonly overlapRect?: BoxRect } {
  const effA = clipA ?? rectA;
  const effB = clipB ?? rectB;
  if (!quadA && !quadB) {
    const inter = intersectBoxRects(effA, effB);
    if (!inter) return { intersects: false, penetrationDepth: 0 };
    return {
      intersects: true,
      penetrationDepth: Math.min(inter.width, inter.height),
      overlapRect: inter,
    };
  }

  let polyA = quadToPoints(quadA ?? rectToOrientedQuad(effA));
  if (quadA && clipA) {
    polyA = clipConvexPolygonToRect(polyA, clipA);
    if (polyA.length < 3) return { intersects: false, penetrationDepth: 0 };
  }
  let polyB = quadToPoints(quadB ?? rectToOrientedQuad(effB));
  if (quadB && clipB) {
    polyB = clipConvexPolygonToRect(polyB, clipB);
    if (polyB.length < 3) return { intersects: false, penetrationDepth: 0 };
  }

  const aabbA = polygonBounds(polyA);
  const aabbB = polygonBounds(polyB);
  const overlapRect = intersectBoxRects(aabbA, aabbB);
  if (!overlapRect) {
    return { intersects: false, penetrationDepth: 0 };
  }
  const sat = convexPolygonsIntersect(polyA, polyB);
  if (!sat.intersects) return sat;
  return {
    intersects: true,
    penetrationDepth: sat.penetrationDepth,
    overlapRect,
  };
}
