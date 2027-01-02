import type { BoxRect } from '../../../src/core/types/bounds.js';

/**
 * Independent stateless `BoxRect` constructor for tests.
 * Intentionally does NOT call production `makeBoxRect` and does NOT clamp, round,
 * or sanitize negative/non-finite dimensions so boundary tests can pass raw inputs.
 */
export function box(left: number, top: number, width: number, height: number): BoxRect {
  return {
    left,
    top,
    right: left + width,
    bottom: top + height,
    width,
    height,
    midX: left + width / 2,
    midY: top + height / 2,
  };
}

/** Pure translation helper preserving width/height without rounding or clamping. */
export function shiftBox(rect: BoxRect, dx: number, dy: number): BoxRect {
  return box(rect.left + dx, rect.top + dy, rect.width, rect.height);
}
