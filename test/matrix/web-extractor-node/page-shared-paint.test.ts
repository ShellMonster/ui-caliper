import { describe, expect, it } from 'vitest';
import {
  cssContrast,
  hasFourVisibleBorders,
  hasOpaqueBoxShadow,
  hasPaintedBorderSide,
  hasPerceptibleControlSurface,
  hasRotation,
  hasVisualChrome,
  isTransparentBg,
  isTransparentRgbaBg,
  parseCssColorAlpha,
  parseCssRgba,
  relLum,
  resolveEffectiveOpaqueBg,
  resolveUniformOpaqueTextStyle,
  rgbColorDist,
} from '../../../src/adapters/web/page-shared/paint.js';
import { makeRect, makeStyle, MockDocument, MockText, withMockDom } from './_helpers.js';

describe('page-shared/paint: RGBA parsing, alpha, distance, luminance, contrast', () => {
  it('parses rgb/rgba comma and slash syntaxes, clamps alpha, and rejects malformed strings', () => {
    expect(parseCssRgba('')).toEqual([0, 0, 0, 0]);
    expect(parseCssRgba('transparent')).toEqual([0, 0, 0, 0]);
    expect(parseCssRgba('rgb(10, 20, 30)')).toEqual([10, 20, 30, 1]);
    expect(parseCssRgba('rgba(10, 20, 30, 0.4)')).toEqual([10, 20, 30, 0.4]);
    expect(parseCssRgba('rgb(10 20 30 / 25%)')).toEqual([10, 20, 30, 0.25]);
    expect(parseCssRgba('rgba(10, 20, 30, 1.8)')).toEqual([10, 20, 30, 1]);
    expect(parseCssRgba('rgba(10, 20, 30, 0%)')).toEqual([10, 20, 30, 0]);
    expect(parseCssRgba('oklch(0.6 0.15 240 / 0.5)')).toBeNull();
    expect(parseCssRgba('rgb(10, 20, .)')).toBeNull();
  });

  it('extracts CSS Color 4 slash alpha and enforces 0.02 knife-edge transparency thresholds', () => {
    expect(parseCssColorAlpha('oklch(0.7 0.1 120 / 0.35)')).toBeCloseTo(0.35, 6);
    expect(parseCssColorAlpha('oklab(0.5 0.1 -0.1 / 40%)')).toBeCloseTo(0.4, 6);
    expect(parseCssColorAlpha('color(display-p3 1 0 0)')).toBe(1);
    expect(isTransparentBg('rgba(255, 0, 0, 0.019)')).toBe(true);
    expect(isTransparentBg('rgba(255, 0, 0, 0.02)')).toBe(false);
    expect(isTransparentBg('oklch(0.6 0.2 30 / 1%)')).toBe(true);
    expect(isTransparentBg('oklch(0.6 0.2 30 / 3%)')).toBe(false);

    expect(isTransparentRgbaBg('')).toBe(true);
    expect(isTransparentRgbaBg('transparent')).toBe(true);
    expect(isTransparentRgbaBg('rgba(0, 0, 0, 0)')).toBe(true);
    expect(isTransparentRgbaBg('rgba(20, 30, 40, 0.019)')).toBe(true);
    expect(isTransparentRgbaBg('rgba(20, 30, 40, 0.02)')).toBe(false);
    expect(isTransparentRgbaBg('rgba(20, 30, 40, 1.5%)')).toBe(true);
    expect(isTransparentRgbaBg('rgba(20, 30, 40, 2.5%)')).toBe(false);
    expect(isTransparentRgbaBg('rgb(20, 30, 40)')).toBe(false);
    expect(isTransparentRgbaBg('oklch(0.5 0.1 200 / 0)')).toBe(false);
  });

  it('computes Euclidean RGB distance, WCAG relative luminance piecewise curve, and contrast ratio', () => {
    expect(rgbColorDist([0, 0, 0], [3, 4, 12])).toBeCloseTo(13, 6);
    expect(rgbColorDist([100, 150, 200], [100, 150, 200])).toBe(0);
    // Low channel uses linear segment (<= 0.04045 => s/12.92), high channel uses gamma 2.4
    expect(relLum(0, 0, 0)).toBe(0);
    expect(relLum(10, 10, 10)).toBeCloseTo(10 / 255 / 12.92, 6);
    expect(relLum(255, 255, 255)).toBeCloseTo(1, 6);
    expect(cssContrast([0, 0, 0], [255, 255, 255])).toBeCloseTo(21, 5);
    expect(cssContrast([255, 255, 255], [0, 0, 0])).toBeCloseTo(21, 5);
    expect(cssContrast([128, 128, 128], [128, 128, 128])).toBeCloseTo(1, 6);
  });
});

describe('page-shared/paint: borders, shadows, visual chrome, rotation', () => {
  it('evaluates hasPaintedBorderSide and hasFourVisibleBorders at exact width and alpha boundaries', () => {
    expect(hasPaintedBorderSide('0.49px', 'solid', 'rgb(0, 0, 0)')).toBe(false);
    expect(hasPaintedBorderSide('0.5px', 'solid', 'rgb(0, 0, 0)')).toBe(true);
    expect(hasPaintedBorderSide('1px', 'none', 'rgb(0, 0, 0)')).toBe(false);
    expect(hasPaintedBorderSide('1px', 'hidden', 'rgb(0, 0, 0)')).toBe(false);
    expect(hasPaintedBorderSide('1px', null, 'rgb(0, 0, 0)')).toBe(false);
    expect(hasPaintedBorderSide('1px', 'solid', 'rgba(0, 0, 0, 0.049)', 0.05)).toBe(false);
    expect(hasPaintedBorderSide('1px', 'solid', 'rgba(0, 0, 0, 0.05)', 0.05)).toBe(true);
    expect(hasPaintedBorderSide('1px', 'solid', 'oklch(0.5 0.1 200)')).toBe(true);

    const fourOk = makeStyle({
      borderTopWidth: '1px', borderRightWidth: '1px', borderBottomWidth: '1px', borderLeftWidth: '1px',
      borderTopStyle: 'solid', borderRightStyle: 'solid', borderBottomStyle: 'solid', borderLeftStyle: 'solid',
      borderTopColor: 'rgba(0, 0, 0, 0.15)', borderRightColor: 'rgba(0, 0, 0, 0.15)',
      borderBottomColor: 'rgba(0, 0, 0, 0.15)', borderLeftColor: 'rgba(0, 0, 0, 0.15)',
    });
    expect(hasFourVisibleBorders(fourOk)).toBe(true);

    const belowDefaultAlpha = makeStyle({
      borderTopWidth: '1px', borderRightWidth: '1px', borderBottomWidth: '1px', borderLeftWidth: '1px',
      borderTopStyle: 'solid', borderRightStyle: 'solid', borderBottomStyle: 'solid', borderLeftStyle: 'solid',
      borderTopColor: 'rgba(0, 0, 0, 0.14)', borderRightColor: 'rgba(0, 0, 0, 0.2)',
      borderBottomColor: 'rgba(0, 0, 0, 0.2)', borderLeftColor: 'rgba(0, 0, 0, 0.2)',
    });
    expect(hasFourVisibleBorders(belowDefaultAlpha)).toBe(false);
    expect(hasFourVisibleBorders(belowDefaultAlpha, 0.1)).toBe(true);
  });

  it('parses multi-layer box-shadow opacity across rgba, transparent keyword, and 4/8-digit hex', () => {
    expect(hasOpaqueBoxShadow(null)).toBe(false);
    expect(hasOpaqueBoxShadow('none')).toBe(false);
    expect(hasOpaqueBoxShadow('abcd')).toBe(false);
    expect(hasOpaqueBoxShadow('0 1px 2px rgba(0, 0, 0, 0.049)')).toBe(false);
    expect(hasOpaqueBoxShadow('0 1px 2px rgba(0, 0, 0, 0.05)')).toBe(true);
    expect(hasOpaqueBoxShadow('0 0 0 1px transparent, 0 2px 4px rgba(0, 0, 0, 0.04)')).toBe(false);
    expect(hasOpaqueBoxShadow('0 0 0 1px transparent, 0 2px 4px rgba(0, 0, 0, 0.12)')).toBe(true);
    expect(hasOpaqueBoxShadow('0 1px 2px #0000')).toBe(false);
    expect(hasOpaqueBoxShadow('0 1px 2px #00000000')).toBe(false);
    expect(hasOpaqueBoxShadow('0 1px 2px #00000022')).toBe(true);
    expect(hasOpaqueBoxShadow('0 1px 2px #000f')).toBe(true);
    expect(hasOpaqueBoxShadow('0 1px 2px black')).toBe(true);
    expect(hasOpaqueBoxShadow('0 1px 2px hsl(0, 0%, 0%)')).toBe(true);
  });

  it('detects visual chrome on any single border side, opaque bg, or box-shadow', () => {
    const doc = new MockDocument();
    const cache = doc.makeCache();
    const bare = doc.el('div');
    const bgOnly = doc.el('div', { style: { backgroundColor: 'rgb(240, 240, 240)' } });
    const leftOnly = doc.el('div', {
      style: { borderLeftWidth: '1px', borderLeftStyle: 'solid', borderLeftColor: 'rgba(0,0,0,0.2)' },
    });
    const shadowOnly = doc.el('div', { style: { boxShadow: '0 2px 6px rgba(0, 0, 0, 0.2)' } });
    expect(hasVisualChrome(bare as unknown as Element, cache.getStyle)).toBe(false);
    expect(hasVisualChrome(bgOnly as unknown as Element, cache.getStyle)).toBe(true);
    expect(hasVisualChrome(leftOnly as unknown as Element, cache.getStyle)).toBe(true);
    expect(hasVisualChrome(shadowOnly as unknown as Element, cache.getStyle)).toBe(true);
  });

  it('detects CSS 2D matrix rotation strictly above 1e-3 skew threshold', () => {
    expect(hasRotation('')).toBe(false);
    expect(hasRotation('none')).toBe(false);
    expect(hasRotation('matrix(1, 0, 0, 1, 10, 20)')).toBe(false);
    expect(hasRotation('matrix(1, 0.0009, -0.0009, 1, 0, 0)')).toBe(false);
    expect(hasRotation('matrix(1, 0.0011, 0, 1, 0, 0)')).toBe(true);
    expect(hasRotation('matrix(1, 0, -0.002, 1, 0, 0)')).toBe(true);
    expect(hasRotation('matrix(1, 0, 0, 1, 0)')).toBe(false);
    expect(hasRotation('matrix3d(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1)')).toBe(false);
  });
});

describe('page-shared/paint: resolveEffectiveOpaqueBg and hasPerceptibleControlSurface', () => {
  it('resolves first >= 0.85 opaque ancestor background, shadow host, documentElement, or white fallback', () => {
    const doc = new MockDocument();
    const cache = doc.makeCache();
    doc.documentElement.styleObj = makeStyle({ backgroundColor: 'rgb(15, 23, 42)' });
    const outer = doc.el('div', { style: { backgroundColor: 'rgba(10, 20, 30, 0.85)' } });
    const mid = doc.el('div', { style: { backgroundColor: 'rgba(200, 100, 50, 0.84)' } });
    const leaf = doc.el('span', { style: { backgroundColor: 'transparent' } });
    doc.body.append(outer);
    outer.append(mid);
    mid.append(leaf);

    withMockDom(doc, () => {
      expect(resolveEffectiveOpaqueBg(leaf as unknown as Element, cache.getStyle)).toEqual([10, 20, 30]);
      // When outer becomes semi-transparent, falls back to documentElement
      outer.styleObj = makeStyle({ backgroundColor: 'rgba(10, 20, 30, 0.5)' });
      expect(resolveEffectiveOpaqueBg(leaf as unknown as Element, cache.getStyle)).toEqual([15, 23, 42]);
      // When documentElement is also transparent, falls back to pure white
      doc.documentElement.styleObj = makeStyle({ backgroundColor: 'rgba(0, 0, 0, 0)' });
      expect(resolveEffectiveOpaqueBg(leaf as unknown as Element, cache.getStyle)).toEqual([255, 255, 255]);
    });
  });

  it('evaluates hasPerceptibleControlSurface across borders, gradients, backdrop geometry, and Color 4', () => {
    const doc = new MockDocument();
    const cache = doc.makeCache();
    doc.body.styleObj = makeStyle({ backgroundColor: 'rgb(255, 255, 255)' });

    const topOnlyBtn = doc.el('button', {
      rect: makeRect(20, 20, 100, 32),
      style: { borderTopWidth: '1px', borderTopStyle: 'solid', borderTopColor: 'rgb(0, 0, 0)' },
    });
    const bothTB = doc.el('input', {
      rect: makeRect(20, 60, 100, 32),
      style: {
        borderTopWidth: '1px', borderTopStyle: 'solid', borderTopColor: 'rgb(0, 0, 0)',
        borderBottomWidth: '1px', borderBottomStyle: 'solid', borderBottomColor: 'rgb(0, 0, 0)',
      },
    });
    const faintBg = doc.el('button', {
      rect: makeRect(20, 100, 100, 32),
      // On white 255,255,255: rgb(252, 252, 252) has dist = sqrt(27) = 5.19 < 8
      style: { backgroundColor: 'rgb(252, 252, 252)' },
    });
    const distinctBg = doc.el('button', {
      rect: makeRect(20, 140, 100, 32),
      // On white 255,255,255: rgb(249, 249, 249) has dist = sqrt(108) = 10.39 >= 8
      style: { backgroundColor: 'rgb(249, 249, 249)' },
    });
    const transparentGrad = doc.el('div', {
      rect: makeRect(20, 180, 100, 32),
      style: { backgroundImage: 'linear-gradient(rgba(0,0,0,0), rgba(0,0,0,0.04))' },
    });
    const visibleGrad = doc.el('div', {
      rect: makeRect(20, 220, 100, 32),
      style: { backgroundImage: 'linear-gradient(rgba(0,0,0,0), rgba(0,0,0,0.05))' },
    });
    const urlBg = doc.el('div', {
      rect: makeRect(20, 260, 100, 32),
      style: { backgroundImage: 'url(sprite.png)' },
    });
    const noneMultiBg = doc.el('div', {
      rect: makeRect(20, 300, 100, 32),
      style: { backgroundImage: 'none, none' },
    });
    const color4Visible = doc.el('div', {
      rect: makeRect(20, 340, 100, 32),
      style: { backgroundColor: 'oklch(0.6 0.15 240 / 0.1)' },
    });
    const color4Faint = doc.el('div', {
      rect: makeRect(20, 380, 100, 32),
      style: { backgroundColor: 'oklch(0.6 0.15 240 / 0.04)' },
    });
    doc.body.append(topOnlyBtn, bothTB, faintBg, distinctBg, transparentGrad, visibleGrad, urlBg, noneMultiBg, color4Visible, color4Faint);

    withMockDom(doc, () => {
      expect(hasPerceptibleControlSurface(topOnlyBtn as unknown as Element, topOnlyBtn.styleObj, cache.getStyle)).toBe(true);
      expect(hasPerceptibleControlSurface(topOnlyBtn as unknown as Element, topOnlyBtn.styleObj, cache.getStyle, { requireTopAndBottomBorders: true })).toBe(false);
      expect(hasPerceptibleControlSurface(bothTB as unknown as Element, bothTB.styleObj, cache.getStyle, { requireTopAndBottomBorders: true })).toBe(true);
      expect(hasPerceptibleControlSurface(faintBg as unknown as Element, faintBg.styleObj, cache.getStyle, { getRect: cache.getRect })).toBe(false);
      expect(hasPerceptibleControlSurface(distinctBg as unknown as Element, distinctBg.styleObj, cache.getStyle, { getRect: cache.getRect })).toBe(true);
      expect(hasPerceptibleControlSurface(transparentGrad as unknown as Element, transparentGrad.styleObj, cache.getStyle)).toBe(false);
      expect(hasPerceptibleControlSurface(visibleGrad as unknown as Element, visibleGrad.styleObj, cache.getStyle)).toBe(true);
      expect(hasPerceptibleControlSurface(urlBg as unknown as Element, urlBg.styleObj, cache.getStyle)).toBe(true);
      expect(hasPerceptibleControlSurface(urlBg as unknown as Element, urlBg.styleObj, cache.getStyle, { ignoreBackgroundImage: true })).toBe(false);
      expect(hasPerceptibleControlSurface(noneMultiBg as unknown as Element, noneMultiBg.styleObj, cache.getStyle)).toBe(false);
      expect(hasPerceptibleControlSurface(color4Visible as unknown as Element, color4Visible.styleObj, cache.getStyle)).toBe(true);
      expect(hasPerceptibleControlSurface(color4Faint as unknown as Element, color4Faint.styleObj, cache.getStyle)).toBe(false);
    });
  });

  it('rejects non-covering, rounded-corner-clipped, transformed, or bg-image ancestor backdrops', () => {
    const doc = new MockDocument();
    const cache = doc.makeCache();
    doc.body.styleObj = makeStyle({ backgroundColor: 'rgb(255, 255, 255)' });

    // Ancestor has dark bg matching button, but does not geometrically cover button (too narrow)
    const narrowAnc = doc.el('div', {
      rect: makeRect(50, 20, 40, 40),
      style: { backgroundColor: 'rgb(20, 20, 20)' },
    });
    const darkBtn = doc.el('button', {
      rect: makeRect(20, 20, 120, 32),
      style: { backgroundColor: 'rgb(20, 20, 20)' },
    });
    narrowAnc.append(darkBtn);

    // Ancestor has large border-radius clipping button top-left corner -> backdrop rejected, falls through to white body
    const roundedAnc = doc.el('div', {
      rect: makeRect(20, 100, 120, 40),
      style: { backgroundColor: 'rgb(30, 30, 30)', borderRadius: '20px' },
    });
    const squareChild = doc.el('button', {
      rect: makeRect(20, 100, 120, 40),
      style: { backgroundColor: 'rgb(30, 30, 30)', borderRadius: '0px' },
    });
    roundedAnc.append(squareChild);

    // Ancestor with background-image causes resolveCoveringOpaqueBackdrop to return null -> perceptible=true
    const imgAnc = doc.el('div', {
      rect: makeRect(20, 160, 200, 60),
      style: { backgroundImage: 'url(hero.jpg)' },
    });
    const whiteBtnOnImg = doc.el('button', {
      rect: makeRect(30, 170, 100, 32),
      style: { backgroundColor: 'rgb(255, 255, 255)' },
    });
    imgAnc.append(whiteBtnOnImg);

    // Ancestor with transform/clip-path/content-box padding does not cover matching child -> falls through to white
    const transformedAnc = doc.el('div', {
      rect: makeRect(20, 240, 200, 60),
      style: { backgroundColor: 'rgb(40, 40, 40)', transform: 'translateX(4px)' },
    });
    const childInTransformed = doc.el('button', {
      rect: makeRect(30, 250, 100, 32),
      style: { backgroundColor: 'rgb(40, 40, 40)' },
    });
    transformedAnc.append(childInTransformed);

    // Solid covering ancestor matches child color -> NOT perceptible
    const coveringAnc = doc.el('div', {
      rect: makeRect(20, 320, 200, 60),
      style: { backgroundColor: 'rgb(40, 40, 40)' },
    });
    const blendedChild = doc.el('button', {
      rect: makeRect(30, 330, 100, 32),
      style: { backgroundColor: 'rgb(40, 40, 40)' },
    });
    coveringAnc.append(blendedChild);

    doc.body.append(narrowAnc, roundedAnc, imgAnc, transformedAnc, coveringAnc);

    withMockDom(doc, () => {
      expect(hasPerceptibleControlSurface(darkBtn as unknown as Element, darkBtn.styleObj, cache.getStyle, { getRect: cache.getRect })).toBe(true);
      expect(hasPerceptibleControlSurface(squareChild as unknown as Element, squareChild.styleObj, cache.getStyle, { getRect: cache.getRect })).toBe(true);
      expect(hasPerceptibleControlSurface(whiteBtnOnImg as unknown as Element, whiteBtnOnImg.styleObj, cache.getStyle, { getRect: cache.getRect })).toBe(true);
      expect(hasPerceptibleControlSurface(childInTransformed as unknown as Element, childInTransformed.styleObj, cache.getStyle, { getRect: cache.getRect })).toBe(true);
      expect(hasPerceptibleControlSurface(blendedChild as unknown as Element, blendedChild.styleObj, cache.getStyle, { getRect: cache.getRect })).toBe(false);
    });
  });
});

describe('page-shared/paint: resolveUniformOpaqueTextStyle (Item 687 Phase A #15 64-hop SSOT)', () => {
  it('resolves uniform opaque text color, solid cssBgRgb, and dominant font metrics across spans', () => {
    const doc = new MockDocument();
    const cache = doc.makeCache();
    doc.body.styleObj = makeStyle({ backgroundColor: 'rgb(255, 255, 255)' });
    const btn = doc.el('button', {
      style: { color: 'rgb(30, 64, 175)', backgroundColor: 'rgb(239, 246, 255)', fontSize: '14px', fontWeight: '500' },
    });
    const iconSpan = doc.el('span', {
      text: 'OK',
      style: { color: 'rgb(30, 64, 175)', fontSize: '12px', fontWeight: 'bold' },
    });
    const mainSpan = doc.el('span', {
      text: 'Submit Order Now',
      style: { color: 'rgb(30, 64, 175)', fontSize: '16px', fontWeight: '600' },
    });
    btn.append(iconSpan, mainSpan);
    doc.body.append(btn);

    const res = resolveUniformOpaqueTextStyle(btn as unknown as Element, btn.styleObj, cache.getStyle);
    expect(res).toEqual({
      textColorRgb: [30, 64, 175],
      cssBgRgb: [239, 246, 255],
      textFontSizePx: 16,
      textFontWeight: 600,
      minFontSizePx: 12,
      maxFontSizePx: 16,
      minFontWeight: 600,
      maxFontWeight: 700,
    });
  });

  it('enforces exact 64-hop ancestor limit: 64th hop succeeds, 65th hop fails closed to {}', () => {
    const buildChain = (extraWrappers: number) => {
      const doc = new MockDocument();
      const cache = doc.makeCache();
      doc.documentElement.styleObj = makeStyle({ backgroundColor: 'rgb(248, 250, 252)' });
      doc.body.styleObj = makeStyle({ backgroundColor: 'rgba(0, 0, 0, 0)' });
      let cur = doc.body;
      for (let i = 0; i < extraWrappers; i++) {
        const next = doc.el('div', { style: { backgroundColor: 'rgba(0, 0, 0, 0)' } });
        cur.append(next);
        cur = next;
      }
      const leaf = doc.el('span', {
        text: 'Deep Label',
        style: { color: 'rgb(15, 23, 42)', fontSize: '14px', fontWeight: '400' },
      });
      cur.append(leaf);
      return { leaf, cache };
    };

    // Total nodes walked from leaf to html inclusive = 1 (leaf) + extraWrappers + 1 (body) + 1 (html)
    // At extraWrappers = 61 => 64 nodes (hops 0..63 < 64) => SUCCEEDS
    const at64 = buildChain(61);
    const ok = resolveUniformOpaqueTextStyle(at64.leaf as unknown as Element, at64.leaf.styleObj, at64.cache.getStyle);
    expect(ok.textColorRgb).toEqual([15, 23, 42]);
    expect(ok.cssBgRgb).toEqual([248, 250, 252]);

    // At extraWrappers = 62 => 65 nodes (65th node hits hops === 64 >= 64) => FAILS CLOSED
    const at65 = buildChain(62);
    const cut = resolveUniformOpaqueTextStyle(at65.leaf as unknown as Element, at65.leaf.styleObj, at65.cache.getStyle);
    expect(cut).toEqual({});
  });

  it('fails closed on conflicting span colors, alpha < 0.99, opacity < 0.99, filter, blend, bg-image, or clip-text', () => {
    const doc = new MockDocument();
    const cache = doc.makeCache();
    doc.body.styleObj = makeStyle({ backgroundColor: 'rgb(255, 255, 255)' });

    const twoColor = doc.el('button');
    twoColor.append(
      doc.el('span', { text: 'A', style: { color: 'rgb(0, 0, 0)' } }),
      doc.el('span', { text: 'B', style: { color: 'rgb(1, 0, 0)' } }),
    );
    const semiColor = doc.el('span', { text: 'Fade', style: { color: 'rgba(0, 0, 0, 0.98)' } });
    const opacityAnc = doc.el('div', { style: { opacity: '0.98' } });
    const opacityLeaf = doc.el('span', { text: 'Dim', style: { color: 'rgb(0, 0, 0)' } });
    opacityAnc.append(opacityLeaf);

    const filterAnc = doc.el('div', { style: { filter: 'blur(1px)' } });
    const filterLeaf = doc.el('span', { text: 'Blur', style: { color: 'rgb(0, 0, 0)' } });
    filterAnc.append(filterLeaf);

    const blendAnc = doc.el('div', { style: { mixBlendMode: 'multiply' } });
    const blendLeaf = doc.el('span', { text: 'Blend', style: { color: 'rgb(0, 0, 0)' } });
    blendAnc.append(blendLeaf);

    const clipText = doc.el('span', { text: 'Grad', style: { color: 'rgb(0, 0, 0)', backgroundClip: 'text' } });
    const bgImg = doc.el('span', { text: 'Img', style: { color: 'rgb(0, 0, 0)', backgroundImage: 'url(a.png)' } });
    const translucentLayer = doc.el('div', { style: { backgroundColor: 'rgba(0, 0, 0, 0.25)' } });
    const overTranslucent = doc.el('span', { text: 'Glass', style: { color: 'rgb(10, 10, 10)' } });
    translucentLayer.append(overTranslucent);

    const fillOverride = doc.el('span', {
      text: 'Webkit',
      style: { color: 'rgb(0, 0, 0)', webkitTextFillColor: 'rgb(220, 38, 38)' },
    });

    doc.body.append(twoColor, semiColor, opacityAnc, filterAnc, blendAnc, clipText, bgImg, translucentLayer, fillOverride);

    expect(resolveUniformOpaqueTextStyle(twoColor as unknown as Element, twoColor.styleObj, cache.getStyle)).toEqual({});
    expect(resolveUniformOpaqueTextStyle(semiColor as unknown as Element, semiColor.styleObj, cache.getStyle)).toEqual({});
    expect(resolveUniformOpaqueTextStyle(opacityLeaf as unknown as Element, opacityLeaf.styleObj, cache.getStyle)).toEqual({});
    expect(resolveUniformOpaqueTextStyle(filterLeaf as unknown as Element, filterLeaf.styleObj, cache.getStyle)).toEqual({});
    expect(resolveUniformOpaqueTextStyle(blendLeaf as unknown as Element, blendLeaf.styleObj, cache.getStyle)).toEqual({});
    expect(resolveUniformOpaqueTextStyle(clipText as unknown as Element, clipText.styleObj, cache.getStyle)).toEqual({});
    expect(resolveUniformOpaqueTextStyle(bgImg as unknown as Element, bgImg.styleObj, cache.getStyle)).toEqual({});

    // Translucent layer omits cssBgRgb (ambiguous) but keeps exact textColorRgb
    const glassRes = resolveUniformOpaqueTextStyle(overTranslucent as unknown as Element, overTranslucent.styleObj, cache.getStyle);
    expect(glassRes.textColorRgb).toEqual([10, 10, 10]);
    expect(glassRes.cssBgRgb).toBeUndefined();

    // webkitTextFillColor takes precedence over color
    const wkRes = resolveUniformOpaqueTextStyle(fillOverride as unknown as Element, fillOverride.styleObj, cache.getStyle);
    expect(wkRes.textColorRgb).toEqual([220, 38, 38]);
    expect(wkRes.cssBgRgb).toEqual([255, 255, 255]);
  });

  it('enforces explicit textNodes > 32 cap and 64-step TreeWalker cap cleanly', () => {
    const doc = new MockDocument();
    const cache = doc.makeCache();
    doc.body.styleObj = makeStyle({ backgroundColor: 'rgb(255, 255, 255)' });
    const host = doc.el('div', { style: { color: 'rgb(17, 24, 39)' } });
    doc.body.append(host);

    const manyTextNodes: MockText[] = [];
    for (let i = 0; i < 33; i++) {
      const t = new MockText(`w${i}`);
      host.append(t);
      manyTextNodes.push(t);
    }
    expect(
      resolveUniformOpaqueTextStyle(host as unknown as Element, host.styleObj, cache.getStyle, {
        textNodes: manyTextNodes as unknown as Text[],
      }),
    ).toEqual({});

    // 32 text nodes still passes
    const ok32 = resolveUniformOpaqueTextStyle(host as unknown as Element, host.styleObj, cache.getStyle, {
      textNodes: manyTextNodes.slice(0, 32) as unknown as Text[],
    });
    expect(ok32.textColorRgb).toEqual([17, 24, 39]);

    // TreeWalker with 65 whitespace nodes exceeds MAX_TEXT_STYLE_WALK_STEPS (64) -> fails closed
    const crowded = doc.el('div', { style: { color: 'rgb(17, 24, 39)' } });
    doc.body.append(crowded);
    for (let i = 0; i < 65; i++) crowded.append(new MockText(' '));
    expect(resolveUniformOpaqueTextStyle(crowded as unknown as Element, crowded.styleObj, cache.getStyle)).toEqual({});

    // skipTreeWalk with no textNodes returns {}
    expect(
      resolveUniformOpaqueTextStyle(host as unknown as Element, host.styleObj, cache.getStyle, { skipTreeWalk: true }),
    ).toEqual({});
  });
});
