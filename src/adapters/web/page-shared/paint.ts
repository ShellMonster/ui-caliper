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

function hasPerceptibleBgImage(bgImg: string | null | undefined): boolean {
  if (!bgImg || bgImg === 'none') return false;
  if (/^(\s*none\s*)(,\s*none\s*)*$/i.test(bgImg)) return false;
  if (bgImg.includes('url(')) return true;
  if (bgImg.includes('gradient(')) {
    const colorMatches = bgImg.match(/rgba?\([^)]+\)/gi);
    if (!colorMatches || colorMatches.length === 0) return true;
    return colorMatches.some((c) => {
      const rgba = parseCssRgba(c);
      return rgba !== null && rgba[3] >= 0.05;
    });
  }
  return true;
}

function resolveCoveringOpaqueBackdrop(
  el: Element,
  elStyle: CSSStyleDeclaration,
  getStyle: (node: Element) => CSSStyleDeclaration,
  getRect?: (node: Element) => DOMRect,
): [number, number, number] | null {
  const readRect = (node: Element): DOMRect | null => {
    if (getRect) return getRect(node);
    return typeof node.getBoundingClientRect === 'function' ? node.getBoundingClientRect() : null;
  };
  const box = readRect(el);
  const checkGeom = box !== null && (box.width > 0 || box.height > 0);
  const elTlR = Number.parseFloat(elStyle.borderTopLeftRadius) || 0;
  const elTrR = Number.parseFloat(elStyle.borderTopRightRadius) || 0;
  const elBlR = Number.parseFloat(elStyle.borderBottomLeftRadius) || 0;
  const elBrR = Number.parseFloat(elStyle.borderBottomRightRadius) || 0;
  const doc = el.ownerDocument ?? document;
  let cur = getComposedParent(el);
  let hops = 0;
  while (cur && cur !== doc.documentElement && hops < 24) {
    hops++;
    const cs = getStyle(cur);
    if (cs.display === 'contents' || cs.visibility !== 'visible') {
      cur = getComposedParent(cur);
      continue;
    }
    if (cs.backgroundImage !== 'none' && hasPerceptibleBgImage(cs.backgroundImage)) {
      return null;
    }
    const rgba = parseCssRgba(cs.backgroundColor);
    if (!rgba || rgba[3] < 0.85) {
      cur = getComposedParent(cur);
      continue;
    }
    if (cur !== doc.body) {
      const validClip =
        cs.backgroundClip === 'border-box' ||
        cs.backgroundClip === 'padding-box' ||
        cs.backgroundClip === 'content-box';
      if (
        !validClip ||
        cs.clip !== 'auto' ||
        cs.clipPath !== 'none' ||
        cs.maskImage !== 'none' ||
        cs.transform !== 'none' ||
        cs.rotate !== 'none' ||
        cs.scale !== 'none' ||
        cs.display === 'inline'
      ) {
        cur = getComposedParent(cur);
        continue;
      }
      if (checkGeom && box) {
        const r = readRect(cur);
        if (r) {
          const inset = (side: 'Left' | 'Right' | 'Top' | 'Bottom') =>
            (Number.parseFloat(cs[`border${side}Width`]) || 0) +
            (cs.backgroundClip === 'content-box'
              ? Number.parseFloat(cs[`padding${side}`]) || 0
              : 0);
          const innerL = r.left + inset('Left');
          const innerR = r.right - inset('Right');
          const innerT = r.top + inset('Top');
          const innerB = r.bottom - inset('Bottom');
          if (
            innerL > box.left + 0.5 ||
            innerR < box.right - 0.5 ||
            innerT > box.top + 0.5 ||
            innerB < box.bottom - 0.5
          ) {
            cur = getComposedParent(cur);
            continue;
          }
          if (cs.borderRadius && cs.borderRadius !== '0px') {
            const tlR = Number.parseFloat(cs.borderTopLeftRadius) || 0;
            const trR = Number.parseFloat(cs.borderTopRightRadius) || 0;
            const blR = Number.parseFloat(cs.borderBottomLeftRadius) || 0;
            const brR = Number.parseFloat(cs.borderBottomRightRadius) || 0;
            if (
              (tlR > elTlR && box.left < innerL + tlR && box.top < innerT + tlR) ||
              (trR > elTrR && box.right > innerR - trR && box.top < innerT + trR) ||
              (blR > elBlR && box.left < innerL + blR && box.bottom > innerB - blR) ||
              (brR > elBrR && box.right > innerR - brR && box.bottom > innerB - brR)
            ) {
              cur = getComposedParent(cur);
              continue;
            }
          }
        }
      }
    }
    return [rgba[0], rgba[1], rgba[2]];
  }
  const docRgba = parseCssRgba(getStyle(doc.documentElement).backgroundColor);
  if (docRgba && docRgba[3] >= 0.85) return [docRgba[0], docRgba[1], docRgba[2]];
  return [255, 255, 255];
}

export function hasPerceptibleControlSurface(
  el: Element,
  style: CSSStyleDeclaration,
  getStyle: (node: Element) => CSSStyleDeclaration = (node) => window.getComputedStyle(node),
  options?: {
    readonly ignoreBackgroundImage?: boolean;
    readonly requireTopAndBottomBorders?: boolean;
    readonly getRect?: (node: Element) => DOMRect;
  },
): boolean {
  const hasTop = hasPaintedBorderSide(
    style.borderTopWidth,
    style.borderTopStyle,
    style.borderTopColor,
    0.05,
  );
  const hasBottom = hasPaintedBorderSide(
    style.borderBottomWidth,
    style.borderBottomStyle,
    style.borderBottomColor,
    0.05,
  );
  if (options?.requireTopAndBottomBorders) {
    if (hasTop && hasBottom) return true;
  } else if (
    hasTop ||
    hasBottom ||
    hasPaintedBorderSide(style.borderRightWidth, style.borderRightStyle, style.borderRightColor, 0.05) ||
    hasPaintedBorderSide(style.borderLeftWidth, style.borderLeftStyle, style.borderLeftColor, 0.05)
  ) {
    return true;
  }
  if (hasOpaqueBoxShadow(style.boxShadow)) return true;
  if (!options?.ignoreBackgroundImage && hasPerceptibleBgImage(style.backgroundImage)) return true;
  const bg = parseCssRgba(style.backgroundColor);
  if (bg) {
    if (bg[3] >= 0.05) {
      const parentBg = resolveCoveringOpaqueBackdrop(el, style, getStyle, options?.getRect);
      if (!parentBg) return true;
      const a = bg[3];
      const comp: [number, number, number] = [
        Math.round(bg[0] * a + parentBg[0] * (1 - a)),
        Math.round(bg[1] * a + parentBg[1] * (1 - a)),
        Math.round(bg[2] * a + parentBg[2] * (1 - a)),
      ];
      if (rgbColorDist(comp, parentBg) >= 8) return true;
    }
  } else if (style.backgroundColor && parseCssColorAlpha(style.backgroundColor) >= 0.05) {
    // Non-sRGB CSS Color 4 backgrounds (oklab/oklch/lab/lch/color(...)) with perceptible alpha.
    return true;
  }
  return false;
}

export interface UniformOpaqueTextStyleResult {
  readonly textColorRgb?: readonly [number, number, number];
  readonly cssBgRgb?: readonly [number, number, number];
  readonly textFontSizePx?: number;
  readonly textFontWeight?: number;
  readonly minFontSizePx?: number;
  readonly maxFontSizePx?: number;
  readonly minFontWeight?: number;
  readonly maxFontWeight?: number;
}

const MAX_TEXT_STYLE_WALK_STEPS = 64;
const MAX_TEXT_STYLE_ANCESTOR_HOPS = 64;

/**
 * Shared 64-hop opaque text-style SSOT used by both `project/atom.ts` and `coverage/action.ts`.
 * Fails closed (`{}`) whenever any visible text host or ancestor up through `<html>` has
 * semi-transparent color, inconsistent multi-span colors, `background-clip: text`, `opacity < 0.99`,
 * `filter !== 'none'`, `mix-blend-mode !== 'normal'`, or a `background-image` before/on the first
 * opaque solid background.
 */
export function resolveUniformOpaqueTextStyle(
  el: Element,
  st: CSSStyleDeclaration,
  getStyle: (node: Element, pseudo?: '::before' | '::after') => CSSStyleDeclaration,
  options?: {
    readonly textNodes?: readonly Text[];
    readonly skipTreeWalk?: boolean;
  },
): UniformOpaqueTextStyleResult {
  const hosts: Element[] = [];
  const hostCharCounts = new Map<Element, number>();
  const textNodes = options?.textNodes;
  if (textNodes && textNodes.length > 0) {
    if (textNodes.length > 32) return {};
    for (let i = 0; i < textNodes.length; i++) {
      const parent = textNodes[i].parentElement;
      if (!parent) continue;
      if (!hosts.includes(parent)) hosts.push(parent);
      const len = (textNodes[i].nodeValue ?? '').trim().length;
      hostCharCounts.set(parent, (hostCharCounts.get(parent) ?? 0) + len);
    }
  } else if (!options?.skipTreeWalk && el.tagName !== 'INPUT' && el.tagName !== 'SELECT') {
    const doc = el.ownerDocument;
    if (doc && typeof doc.createTreeWalker === 'function') {
      const tw = doc.createTreeWalker(el, 4 /* NodeFilter.SHOW_TEXT */);
      let seen = 0;
      let steps = 0;
      let walkExceeded = false;
      while (steps < MAX_TEXT_STYLE_WALK_STEPS) {
        steps++;
        const node = tw.nextNode();
        if (!node) break;
        if (steps === MAX_TEXT_STYLE_WALK_STEPS) {
          walkExceeded = true;
          break;
        }
        const trimmed = (node.nodeValue ?? '').trim();
        if (trimmed.length > 0) {
          seen++;
          if (seen > 32) return {};
          const p = node.parentElement;
          if (p) {
            const ps = p === el ? st : getStyle(p);
            if (ps.display !== 'none' && ps.visibility !== 'hidden') {
              if (!hosts.includes(p)) hosts.push(p);
              hostCharCounts.set(p, (hostCharCounts.get(p) ?? 0) + trimmed.length);
            }
          }
        }
      }
      if (walkExceeded) return {};
    }
    if (hosts.length === 0) hosts.push(el);
  }
  if (hosts.length === 0) return {};
  if (st.backgroundImage && st.backgroundImage !== 'none') return {};

  let agreedRgb: readonly [number, number, number] | undefined;
  let agreedCssBgRgb: readonly [number, number, number] | undefined;
  let sawAnyCssBg = false;
  let cssBgAmbiguous = false;
  let dominantChars = -1;
  let dominantFontSize: number | undefined;
  let dominantFontWeight: number | undefined;
  let minSeenFontSize = Number.POSITIVE_INFINITY;
  let maxSeenFontSize = 0;
  let minSeenFontWeight = Number.POSITIVE_INFINITY;
  let maxSeenFontWeight = 0;
  const checkedVisualAncestors = new Set<Element>();

  for (let i = 0; i < hosts.length; i++) {
    const host = hosts[i];
    const hs = host === el ? st : getStyle(host);
    if (hs.backgroundClip.includes('text')) return {};
    if (hs.backgroundImage && hs.backgroundImage !== 'none') return {};
    const fillStr = (hs as CSSStyleDeclaration & { webkitTextFillColor?: string }).webkitTextFillColor;
    const rgba = parseCssRgba(fillStr && fillStr !== hs.color ? fillStr : hs.color);
    if (!rgba || rgba[3] < 0.99) return {};
    const rgb: readonly [number, number, number] = [
      Math.round(rgba[0]),
      Math.round(rgba[1]),
      Math.round(rgba[2]),
    ];
    if (!agreedRgb) {
      agreedRgb = rgb;
    } else if (agreedRgb[0] !== rgb[0] || agreedRgb[1] !== rgb[1] || agreedRgb[2] !== rgb[2]) {
      return {};
    }
    const fs = Number.parseFloat(hs.fontSize);
    const rawFw = Number.parseInt(hs.fontWeight, 10);
    const fw = Number.isFinite(rawFw) ? rawFw : hs.fontWeight === 'bold' ? 700 : Number.NaN;
    if (Number.isFinite(fw) && fw >= 100 && fw <= 1000) {
      if (fw < minSeenFontWeight) minSeenFontWeight = fw;
      if (fw > maxSeenFontWeight) maxSeenFontWeight = fw;
    }
    if (Number.isFinite(fs) && fs > 0) {
      if (fs < minSeenFontSize) minSeenFontSize = fs;
      if (fs > maxSeenFontSize) maxSeenFontSize = fs;
      const weightChars = hostCharCounts.get(host) ?? 0;
      if (weightChars > dominantChars || dominantFontSize === undefined) {
        dominantChars = weightChars;
        dominantFontSize = fs;
        dominantFontWeight = Number.isFinite(fw) ? fw : undefined;
      }
    } else if (dominantFontWeight === undefined && Number.isFinite(fw)) {
      dominantFontWeight = fw;
    }

    let cur: Element | null = host;
    let hops = 0;
    let hitOpaqueBg = false;
    let sawTranslucentBg = false;
    let hostCssBg: readonly [number, number, number] | undefined;
    while (cur) {
      if (hops >= MAX_TEXT_STYLE_ANCESTOR_HOPS) return {};
      const cs = cur === el ? st : getStyle(cur);
      if (!hitOpaqueBg) {
        if (cs.backgroundImage && cs.backgroundImage !== 'none') return {};
        if (cs.backdropFilter && cs.backdropFilter !== 'none') sawTranslucentBg = true;
        const bgRgba = parseCssRgba(cs.backgroundColor);
        if (bgRgba && bgRgba[3] >= 0.99) {
          hitOpaqueBg = true;
          if (!sawTranslucentBg) {
            hostCssBg = [Math.round(bgRgba[0]), Math.round(bgRgba[1]), Math.round(bgRgba[2])];
          }
        } else if (bgRgba && bgRgba[3] > 0.01) {
          sawTranslucentBg = true;
        }
      }
      if (!checkedVisualAncestors.has(cur)) {
        const op = Number.parseFloat(cs.opacity);
        if (Number.isFinite(op) && op < 0.99) return {};
        if (cs.mixBlendMode && cs.mixBlendMode !== 'normal') return {};
        if (cs.filter && cs.filter !== 'none') return {};
        checkedVisualAncestors.add(cur);
      } else if (hitOpaqueBg) {
        break;
      }
      cur = getComposedParent(cur);
      hops++;
    }
    if (hostCssBg) {
      if (!sawAnyCssBg) {
        sawAnyCssBg = true;
        agreedCssBgRgb = hostCssBg;
      } else if (
        agreedCssBgRgb &&
        (agreedCssBgRgb[0] !== hostCssBg[0] ||
          agreedCssBgRgb[1] !== hostCssBg[1] ||
          agreedCssBgRgb[2] !== hostCssBg[2])
      ) {
        return {};
      }
    } else if (sawTranslucentBg) {
      cssBgAmbiguous = true;
    }
  }
  if (!agreedRgb) return {};

  return {
    textColorRgb: agreedRgb,
    ...(agreedCssBgRgb && !cssBgAmbiguous ? { cssBgRgb: agreedCssBgRgb } : {}),
    ...(dominantFontSize !== undefined && (maxSeenFontSize - minSeenFontSize <= 0.5 || dominantChars > 0)
      ? { textFontSizePx: dominantFontSize }
      : Number.isFinite(minSeenFontSize)
        ? { textFontSizePx: minSeenFontSize }
        : {}),
    ...(dominantFontWeight !== undefined ? { textFontWeight: dominantFontWeight } : {}),
    ...(Number.isFinite(minSeenFontSize) ? { minFontSizePx: minSeenFontSize } : {}),
    ...(maxSeenFontSize > 0 ? { maxFontSizePx: maxSeenFontSize } : {}),
    ...(Number.isFinite(minSeenFontWeight) ? { minFontWeight: minSeenFontWeight } : {}),
    ...(maxSeenFontWeight > 0 ? { maxFontWeight: maxSeenFontWeight } : {}),
  };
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
