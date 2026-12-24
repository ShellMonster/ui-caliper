import { getComposedParent } from './composed.js';

export function parseCssRgba(color: string): [number, number, number, number] | null {
  if (!color || color === 'transparent') return [0, 0, 0, 0];
  const m = color.match(
    /rgba?\(\s*([\d.]+)\s*[,\s]\s*([\d.]+)\s*[,\s]\s*([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)/i,
  );
  if (!m) return null;
  const r = Number.parseFloat(m[1]);
  const g = Number.parseFloat(m[2]);
  const b = Number.parseFloat(m[3]);
  let a = 1;
  if (m[4] !== undefined) {
    a = m[4].endsWith('%') ? Number.parseFloat(m[4]) / 100 : Number.parseFloat(m[4]);
  }
  if (![r, g, b, a].every((v) => Number.isFinite(v))) return null;
  return [r, g, b, Math.max(0, Math.min(1, a))];
}

// CSS Color 4 exposes slash alpha even when RGB conversion is unavailable.
export function parseCssColorAlpha(color: string): number {
  const rgba = parseCssRgba(color);
  if (rgba) return rgba[3];
  const slash = color.match(/\/\s*([\d.]+)(%?)\s*\)$/);
  return slash ? Number(slash[1]) / (slash[2] ? 100 : 1) : 1;
}

export function isTransparentBg(bg: string): boolean {
  return parseCssColorAlpha(bg) < 0.02;
}

/** Layer-probe RGBA-only background transparency check (matches 064fb1a layer-browser-probe.ts). */
export function isTransparentRgbaBg(bg: string): boolean {
  if (!bg || bg === 'transparent' || bg === 'rgba(0, 0, 0, 0)') return true;
  const m = bg.match(
    /rgba?\(\s*[\d.]+\s*[,\s]\s*[\d.]+\s*[,\s]\s*[\d.]+(?:\s*[,/]\s*([\d.]+%?))?\s*\)/i,
  );
  if (!m || m[1] === undefined) return false;
  const a = m[1].endsWith('%') ? Number.parseFloat(m[1]) / 100 : Number.parseFloat(m[1]);
  return Number.isFinite(a) && a < 0.02;
}

export function rgbColorDist(
  a: [number, number, number],
  b: [number, number, number],
): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

export function relLum(r: number, g: number, b: number): number {
  const ch = (v: number): number => {
    const s = v / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * ch(r) + 0.7152 * ch(g) + 0.0722 * ch(b);
}

export function cssContrast(
  fg: [number, number, number],
  bg: [number, number, number],
): number {
  const l1 = relLum(fg[0], fg[1], fg[2]);
  const l2 = relLum(bg[0], bg[1], bg[2]);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

export function hasPaintedBorderSide(
  width: string | null | undefined,
  style: string | null | undefined,
  color: string | null | undefined,
  minAlpha = 0.05,
): boolean {
  if ((Number.parseFloat(width ?? '') || 0) < 0.5) return false;
  if (!style || style === 'none' || style === 'hidden') return false;
  const rgba = parseCssRgba(color ?? '');
  return !rgba || rgba[3] >= minAlpha;
}

export function hasFourVisibleBorders(
  style: CSSStyleDeclaration,
  minAlpha = 0.15,
): boolean {
  return (
    hasPaintedBorderSide(style.borderTopWidth, style.borderTopStyle, style.borderTopColor, minAlpha) &&
    hasPaintedBorderSide(style.borderRightWidth, style.borderRightStyle, style.borderRightColor, minAlpha) &&
    hasPaintedBorderSide(style.borderBottomWidth, style.borderBottomStyle, style.borderBottomColor, minAlpha) &&
    hasPaintedBorderSide(style.borderLeftWidth, style.borderLeftStyle, style.borderLeftColor, minAlpha)
  );
}

export function hasOpaqueBoxShadow(boxShadow: string | null | undefined): boolean {
  if (typeof boxShadow !== 'string') return false;
  const trimmed = boxShadow.trim();
  if (trimmed.length <= 4 || trimmed === 'none') return false;
  const layers = trimmed.split(/,(?![^(]*\))/);
  for (let i = 0; i < layers.length; i++) {
    const layer = layers[i].trim();
    if (!layer) continue;
    const rgbaMatch = /(?:rgba?|hsla?)\([^)]*\)/i.exec(layer);
    if (rgbaMatch) {
      const parsed = parseCssRgba(rgbaMatch[0]);
      if (!parsed || parsed[3] >= 0.05) return true;
      continue;
    }
    if (/\btransparent\b/i.test(layer)) continue;
    const hexMatch = /#([0-9a-f]{3,8})\b/i.exec(layer);
    if (hexMatch) {
      const h = hexMatch[1];
      if (h.length === 4 && h[3] === '0') continue;
      if (h.length === 8 && h.slice(6, 8) === '00') continue;
      return true;
    }
    return true;
  }
  return false;
}

export function hasVisualChrome(
  node: Element,
  getStyle: (el: Element) => CSSStyleDeclaration = (el) => window.getComputedStyle(el),
): boolean {
  const ns = getStyle(node);
  const hasBorder =
    hasPaintedBorderSide(ns.borderTopWidth, ns.borderTopStyle, ns.borderTopColor, 0.05) ||
    hasPaintedBorderSide(ns.borderBottomWidth, ns.borderBottomStyle, ns.borderBottomColor, 0.05) ||
    hasPaintedBorderSide(ns.borderLeftWidth, ns.borderLeftStyle, ns.borderLeftColor, 0.05) ||
    hasPaintedBorderSide(ns.borderRightWidth, ns.borderRightStyle, ns.borderRightColor, 0.05);
  const hasShadow = hasOpaqueBoxShadow(ns.boxShadow);
  return !isTransparentRgbaBg(ns.backgroundColor) || hasBorder || hasShadow;
}

export function resolveEffectiveOpaqueBg(
  el: Element | null,
  getStyle: (el: Element) => CSSStyleDeclaration = (node) => window.getComputedStyle(node),
): [number, number, number] {
  let cur: Element | null = el;
  while (cur && cur !== document.documentElement) {
    const rgba = parseCssRgba(getStyle(cur).backgroundColor);
    if (rgba && rgba[3] >= 0.85) return [rgba[0], rgba[1], rgba[2]];
    cur = getComposedParent(cur);
  }
  const docRgba = parseCssRgba(getStyle(document.documentElement).backgroundColor);
  if (docRgba && docRgba[3] >= 0.85) return [docRgba[0], docRgba[1], docRgba[2]];
  return [255, 255, 255];
}

export function hasRotation(tf: string): boolean {
  if (!tf || tf === 'none' || !tf.startsWith('matrix(')) return false;
  const nums = tf
    .slice(7, -1)
    .split(',')
    .map((v) => Number.parseFloat(v.trim()));
  return (
    nums.length === 6 &&
    nums.every((n) => Number.isFinite(n)) &&
    (Math.abs(nums[1]) > 1e-3 || Math.abs(nums[2]) > 1e-3)
  );
}
