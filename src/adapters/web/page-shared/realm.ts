import type { BoxRect } from '../../../core/types/bounds.js';

export function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export function toBoxRect(r: DOMRect): BoxRect {
  return {
    left: round2(r.left),
    top: round2(r.top),
    right: round2(r.right),
    bottom: round2(r.bottom),
    width: round2(r.width),
    height: round2(r.height),
    midX: round2(r.left + r.width / 2),
    midY: round2(r.top + r.height / 2),
  };
}

export function getRealmWindow(node?: Node | null): Window {
  return node?.ownerDocument?.defaultView ?? window;
}
