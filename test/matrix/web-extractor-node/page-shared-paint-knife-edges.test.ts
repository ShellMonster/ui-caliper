import { describe, expect, it } from 'vitest';
import {
  hasOpaqueBoxShadow,
  hasPerceptibleControlSurface,
  hasRotation,
  relLum,
  resolveEffectiveOpaqueBg,
  resolveUniformOpaqueTextStyle,
} from '../../../src/adapters/web/page-shared/paint.js';
import { makeRect, MockDocument, MockText, withMockDom } from './_helpers.js';

describe('page-shared/paint knife-edges: sRGB, backdrop geometry, alpha/dist thresholds, text style, and rotation', () => {
  it('locks sRGB linearization 0.04045 threshold, box-shadow length 5 & empty layer, and html 0.85 bg edge', () => {
    // s = 10.31475 / 255 = 0.04045 uses linear branch (diff vs power branch is 2.3e-9 -> precision 9 separates them)
    expect(relLum(10.31475, 10.31475, 10.31475)).toBeCloseTo(0.04045 / 12.92, 9);
    const s11 = 11 / 255;
    expect(relLum(11, 11, 11)).toBeCloseTo(((s11 + 0.055) / 1.055) ** 2.4, 8);

    // Box-shadow exact length 5 ('0 0 0') passes (> 4), while trailing empty layer after transparent stays false
    expect(hasOpaqueBoxShadow('0 0 0')).toBe(true);
    expect(hasOpaqueBoxShadow('0 0 1px rgba(0,0,0,0), ')).toBe(false);

    // resolveEffectiveOpaqueBg on documentElement at exact 0.85 vs 0.84
    const docOk = new MockDocument();
    docOk.documentElement.styleObj.backgroundColor = 'rgba(10, 20, 30, 0.85)';
    const leafOk = docOk.el('div');
    docOk.body.append(leafOk);
    withMockDom(docOk, () => {
      expect(resolveEffectiveOpaqueBg(leafOk as unknown as Element, docOk.makeCache().getStyle)).toEqual([10, 20, 30]);
    });

    const docLow = new MockDocument();
    docLow.documentElement.styleObj.backgroundColor = 'rgba(10, 20, 30, 0.84)';
    const leafLow = docLow.el('div');
    docLow.body.append(leafLow);
    withMockDom(docLow, () => {
      expect(resolveEffectiveOpaqueBg(leafLow as unknown as Element, docLow.makeCache().getStyle)).toEqual([255, 255, 255]);
    });
  });

  it('locks url()+transparent-gradient, 0.05 gradient/alpha, rgbColorDist 8, Color 4 alpha, and 24-hop backdrop cap', () => {
    const doc = new MockDocument();
    const cache = doc.makeCache();

    // Shadow-only surface (no border, no bg, no bgImage)
    const shadowOnly = doc.el('button', {
      rect: makeRect(10, 10, 80, 32),
      style: { boxShadow: '0 2px 4px rgba(0, 0, 0, 0.4)' },
    });
    // Combined url() + transparent gradient still counts as perceptible via url() guard
    const urlPlusGrad = doc.el('button', {
      rect: makeRect(10, 50, 80, 32),
      style: { backgroundImage: 'url(a.png), linear-gradient(rgba(0,0,0,0), rgba(0,0,0,0))' },
    });
    // Transparent gradient just under 0.05 alpha (0.049) is NOT perceptible, 0.05 IS perceptible
    const gradLow = doc.el('button', {
      rect: makeRect(10, 90, 80, 32),
      style: { backgroundImage: 'linear-gradient(rgba(0,0,0,0.049), rgba(0,0,0,0.049))' },
    });
    const gradExact = doc.el('button', {
      rect: makeRect(10, 130, 80, 32),
      style: { backgroundImage: 'linear-gradient(rgba(0,0,0,0.05), rgba(0,0,0,0.05))' },
    });
    // Solid fill alpha 0.049 vs 0.05 on white backdrop (composited dist > 8 if entered)
    const alphaLow = doc.el('button', {
      rect: makeRect(10, 170, 80, 32),
      style: { backgroundColor: 'rgba(0, 0, 0, 0.049)' },
    });
    const alphaExact = doc.el('button', {
      rect: makeRect(10, 210, 80, 32),
      style: { backgroundColor: 'rgba(0, 0, 0, 0.05)' },
    });
    // rgbColorDist exact 8.0 vs 7.87 (kills 8->7 and >= -> >) vs 8.12 (kills 8->9)
    const distExact8 = doc.el('button', {
      rect: makeRect(10, 250, 80, 32),
      style: { backgroundColor: 'rgb(247, 255, 255)' }, // dist = 8.0
    });
    const distBelow8 = doc.el('button', {
      rect: makeRect(10, 290, 80, 32),
      style: { backgroundColor: 'rgb(248, 252, 253)' }, // sqrt(49+9+4)=7.874 < 8
    });
    const distJustAbove8 = doc.el('button', {
      rect: makeRect(10, 330, 80, 32),
      style: { backgroundColor: 'rgb(250, 250, 251)' }, // sqrt(25+25+16)=8.124 >= 8, < 9
    });
    // CSS Color 4 non-sRGB alpha 0.049 vs 0.05
    const c4Low = doc.el('button', {
      rect: makeRect(10, 370, 80, 32),
      style: { backgroundColor: 'oklch(0.5 0.1 200 / 0.049)' },
    });
    const c4Exact = doc.el('button', {
      rect: makeRect(10, 410, 80, 32),
      style: { backgroundColor: 'oklch(0.5 0.1 200 / 0.05)' },
    });

    doc.body.append(
      shadowOnly, urlPlusGrad, gradLow, gradExact,
      alphaLow, alphaExact, distExact8, distBelow8, distJustAbove8, c4Low, c4Exact,
    );

    withMockDom(doc, () => {
      const opts = { getRect: cache.getRect };
      const check = (node: unknown) =>
        hasPerceptibleControlSurface(node as Element, cache.getStyle(node as Element), cache.getStyle, opts);
      expect(check(shadowOnly)).toBe(true);
      expect(check(urlPlusGrad)).toBe(true);
      expect(check(gradLow)).toBe(false);
      expect(check(gradExact)).toBe(true);
      expect(check(alphaLow)).toBe(false);
      expect(check(alphaExact)).toBe(true);
      expect(check(distExact8)).toBe(true);
      expect(check(distBelow8)).toBe(false);
      expect(check(distJustAbove8)).toBe(true);
      expect(check(c4Low)).toBe(false);
      expect(check(c4Exact)).toBe(true);
    });

    // 24-hop cap in resolveCoveringOpaqueBackdrop (24 hops reaches dark ancestor => blends => false; 25 hops misses => white => true)
    const testHopDepth = (hops: number) => {
      const d = new MockDocument();
      const dark = d.el('div', { rect: makeRect(0, 0, 200, 200), style: { backgroundColor: 'rgb(20, 20, 20)' } });
      let cur = dark;
      for (let i = 1; i < hops; i++) {
        const w = d.el('div', { rect: makeRect(0, 0, 200, 200) });
        cur.append(w);
        cur = w;
      }
      const btn = d.el('button', { rect: makeRect(20, 20, 80, 32), style: { backgroundColor: 'rgb(20, 20, 20)' } });
      cur.append(btn);
      d.body.append(dark);
      const c = d.makeCache();
      return withMockDom(d, () =>
        hasPerceptibleControlSurface(btn as unknown as Element, c.getStyle(btn as unknown as Element), c.getStyle, { getRect: c.getRect }),
      );
    };
    expect(testHopDepth(24)).toBe(false);
    expect(testHopDepth(25)).toBe(true);
  });

  it('locks backdrop 0.85 alpha, zero-dim checkGeom, 4-side 0.5px protrusion, and 4-corner border-radius arcs', () => {
    const checkSurface = (
      parentStyle: Record<string, string>,
      parentRect: DOMRect,
      btnRect: DOMRect,
      btnStyle: Record<string, string> = {},
      htmlBg?: string,
    ): boolean => {
      const d = new MockDocument();
      if (htmlBg) d.documentElement.styleObj.backgroundColor = htmlBg;
      const parent = d.el('div', { rect: parentRect, style: { backgroundColor: 'rgb(20, 20, 20)', ...parentStyle } });
      const btn = d.el('button', { rect: btnRect, style: { backgroundColor: 'rgb(20, 20, 20)', ...btnStyle } });
      parent.append(btn);
      d.body.append(parent);
      const c = d.makeCache();
      return withMockDom(d, () =>
        hasPerceptibleControlSurface(btn as unknown as Element, c.getStyle(btn as unknown as Element), c.getStyle, { getRect: c.getRect }),
      );
    };

    // Parent alpha 0.85 (covered -> false) vs 0.84 (skipped -> white -> true)
    expect(checkSurface({ backgroundColor: 'rgba(20, 20, 20, 0.85)' }, makeRect(0, 0, 200, 200), makeRect(20, 20, 80, 32))).toBe(false);
    expect(checkSurface({ backgroundColor: 'rgba(20, 20, 20, 0.84)' }, makeRect(0, 0, 200, 200), makeRect(20, 20, 80, 32))).toBe(true);

    // Fallback to documentElement at 0.85 vs 0.84
    expect(checkSurface({ backgroundColor: 'rgba(0,0,0,0)' }, makeRect(0, 0, 200, 200), makeRect(20, 20, 80, 32), {}, 'rgba(20, 20, 20, 0.85)')).toBe(false);
    expect(checkSurface({ backgroundColor: 'rgba(0,0,0,0)' }, makeRect(0, 0, 200, 200), makeRect(20, 20, 80, 32), {}, 'rgba(20, 20, 20, 0.84)')).toBe(true);

    // checkGeom: 0x0 skips geom check (smaller parent still covers -> false); 0x10 and 10x0 run geom check (smaller parent fails -> true)
    expect(checkSurface({}, makeRect(50, 50, 10, 10), makeRect(0, 0, 0, 0))).toBe(false);
    expect(checkSurface({}, makeRect(50, 50, 10, 10), makeRect(0, 0, 0, 10))).toBe(true);
    expect(checkSurface({}, makeRect(50, 50, 10, 10), makeRect(0, 0, 10, 0))).toBe(true);

    // Exact 0.5px protrusion on each of Left/Right/Top/Bottom is covered (false); 0.6px protrusion breaks coverage (true)
    const pRect = makeRect(100, 100, 100, 100); // inner [100..200] x [100..200]
    expect(checkSurface({}, pRect, makeRect(99.5, 110, 80, 30))).toBe(false); // innerL === box.left + 0.5
    expect(checkSurface({}, pRect, makeRect(99.4, 110, 80, 30))).toBe(true);
    expect(checkSurface({}, pRect, makeRect(120.5, 110, 80, 30))).toBe(false); // innerR === box.right - 0.5
    expect(checkSurface({}, pRect, makeRect(120.6, 110, 80, 30))).toBe(true);
    expect(checkSurface({}, pRect, makeRect(110, 99.5, 80, 30))).toBe(false); // innerT === box.top + 0.5
    expect(checkSurface({}, pRect, makeRect(110, 99.4, 80, 30))).toBe(true);
    expect(checkSurface({}, pRect, makeRect(110, 170.5, 80, 30))).toBe(false); // innerB === box.bottom - 0.5
    expect(checkSurface({}, pRect, makeRect(110, 170.6, 80, 30))).toBe(true);

    // 4-corner borderRadius arcs: parent R=16 on [100..200]x[100..200]
    const rad = {
      borderRadius: '16px',
      borderTopLeftRadius: '16px',
      borderTopRightRadius: '16px',
      borderBottomLeftRadius: '16px',
      borderBottomRightRadius: '16px',
    };
    // Matching child radius (16px) at every corner is still covered (false) -> kills > -> >= on all 4 corners!
    expect(checkSurface(rad, pRect, makeRect(100, 100, 100, 100), rad)).toBe(false);

    // Top-left corner: exact x=116 or y=116 covered (false); inside (115, 115) exposed (true)
    expect(checkSurface(rad, pRect, makeRect(116, 100, 40, 40))).toBe(false);
    expect(checkSurface(rad, pRect, makeRect(100, 116, 40, 40))).toBe(false);
    expect(checkSurface(rad, pRect, makeRect(115, 115, 40, 40))).toBe(true);

    // Top-right corner: exact right=184 or top=116 covered (false); inside (right=185, top=115) exposed (true)
    expect(checkSurface(rad, pRect, makeRect(144, 100, 40, 40))).toBe(false);
    expect(checkSurface(rad, pRect, makeRect(160, 116, 40, 40))).toBe(false);
    expect(checkSurface(rad, pRect, makeRect(145, 115, 40, 40))).toBe(true);

    // Bottom-left corner: exact left=116 or bottom=184 covered (false); inside (left=115, bottom=185) exposed (true)
    expect(checkSurface(rad, pRect, makeRect(116, 160, 40, 40))).toBe(false);
    expect(checkSurface(rad, pRect, makeRect(100, 144, 40, 40))).toBe(false);
    expect(checkSurface(rad, pRect, makeRect(115, 145, 40, 40))).toBe(true);

    // Bottom-right corner: exact right=184 or bottom=184 covered (false); inside (right=185, bottom=185) exposed (true)
    expect(checkSurface(rad, pRect, makeRect(144, 160, 40, 40))).toBe(false);
    expect(checkSurface(rad, pRect, makeRect(160, 144, 40, 40))).toBe(false);
    expect(checkSurface(rad, pRect, makeRect(145, 145, 40, 40))).toBe(true);
  });

  it('locks resolveUniformOpaqueTextStyle walk limits, 32-node caps, bg-image/alpha/opacity edges, font bounds, and hasRotation', () => {
    const doc = new MockDocument();
    const cache = doc.makeCache();

    const resolve = (node: unknown, opts?: Parameters<typeof resolveUniformOpaqueTextStyle>[3], g = cache.getStyle) =>
      resolveUniformOpaqueTextStyle(node as Element, g(node as Element), g, opts);

    // 1. skipTreeWalk -> empty hosts -> {}; explicit empty textNodes: [] falls through to TreeWalker (kills textNodes.length >= 0!)
    const emptyEl = doc.el('div', { style: { color: 'rgb(10, 10, 10)' } });
    const fallbackEl = doc.el('div', { text: 'Fallback', style: { color: 'rgb(10, 10, 10)', backgroundColor: 'rgb(255, 255, 255)' } });
    doc.body.append(emptyEl, fallbackEl);
    expect(resolve(emptyEl, { skipTreeWalk: true })).toEqual({});
    expect(resolve(fallbackEl, { textNodes: [] }).textColorRgb).toEqual([10, 10, 10]);

    // 2. Explicit options.textNodes exact length 32 succeeds vs 33 fails closed
    const host32 = doc.el('div', { style: { color: 'rgba(10, 10, 10, 0.99)', fontSize: '14px', fontWeight: '400', backgroundColor: 'rgba(250, 250, 250, 0.99)', opacity: '0.99' } });
    const nodes32 = Array.from({ length: 32 }, () => {
      const t = new MockText('a');
      host32.append(t);
      return t as unknown as Text;
    });
    doc.body.append(host32);
    const r32 = resolve(host32, { textNodes: nodes32 });
    expect(r32.textColorRgb).toEqual([10, 10, 10]);
    expect(r32.cssBgRgb).toEqual([250, 250, 250]);
    const nodes33 = [...nodes32, new MockText('b') as unknown as Text];
    expect(resolve(host32, { textNodes: nodes33 })).toEqual({});

    // 3. TreeWalker exact 63 text nodes (32 non-empty + 31 whitespace) succeeds; 33 non-empty fails; 64 nodes fails
    const walkOk = doc.el('div', { style: { color: 'rgb(0, 0, 0)' } });
    for (let i = 0; i < 31; i++) walkOk.append(new MockText('   '));
    for (let i = 0; i < 32; i++) walkOk.append(new MockText('x'));
    doc.body.append(walkOk);
    expect(resolve(walkOk).textColorRgb).toEqual([0, 0, 0]);

    // 64th text node (even whitespace) triggers walkExceeded at steps === 64
    walkOk.append(new MockText('   '));
    expect(resolve(walkOk)).toEqual({});

    // 33 non-empty text nodes (33 < 64 steps) triggers seen > 32
    const seen33 = doc.el('div', { style: { color: 'rgb(0, 0, 0)' } });
    for (let i = 0; i < 33; i++) seen33.append(new MockText('x'));
    doc.body.append(seen33);
    expect(resolve(seen33)).toEqual({});

    // 4. Outer element has backgroundImage while inner span has opaque bg -> outer L390 guard catches it!
    const outerImg = doc.el('div', { style: { backgroundImage: 'linear-gradient(#000, #fff)' } });
    const innerOpaque = doc.el('span', { text: 'Hi', style: { color: 'rgb(0, 0, 0)', backgroundColor: 'rgb(255, 255, 255)' } });
    outerImg.append(innerOpaque);
    doc.body.append(outerImg);
    expect(resolve(outerImg)).toEqual({});

    // 5. Ancestor above transparent host has backgroundImage -> L452 guard catches it!
    const ancImg = doc.el('div', { style: { backgroundImage: 'url(bg.png)' } });
    const childTrans = doc.el('span', { text: 'Hi', style: { color: 'rgb(0, 0, 0)' } });
    ancImg.append(childTrans);
    doc.body.append(ancImg);
    expect(resolve(childTrans)).toEqual({});

    // 6. Translucent ancestor alpha 0.01 (not ambiguous) vs 0.012 (ambiguous) vs 0.95 (<0.99 ambiguous)
    const testAncAlpha = (alpha: string) => {
      const d = new MockDocument();
      const outer = d.el('div', { style: { backgroundColor: 'rgb(240, 240, 240)' } });
      const mid = d.el('div', { style: { backgroundColor: `rgba(0, 0, 0, ${alpha})` } });
      const leaf = d.el('span', { text: 'Hi', style: { color: 'rgb(0, 0, 0)' } });
      mid.append(leaf);
      outer.append(mid);
      d.body.append(outer);
      return resolve(leaf, undefined, d.makeCache().getStyle).cssBgRgb;
    };
    expect(testAncAlpha('0.01')).toEqual([240, 240, 240]);
    expect(testAncAlpha('0.0105')).toBeUndefined(); // >0.01, <0.011 kills 0.01->0.011!
    expect(testAncAlpha('0.95')).toBeUndefined();

    // 7. Two spans with disagreeing opaque backgrounds -> returns {}
    const splitBg = doc.el('div');
    splitBg.append(
      doc.el('span', { text: 'A', style: { color: 'rgb(0, 0, 0)', backgroundColor: 'rgb(255, 255, 255)' } }),
      doc.el('span', { text: 'B', style: { color: 'rgb(0, 0, 0)', backgroundColor: 'rgb(240, 240, 240)' } }),
    );
    doc.body.append(splitBg);
    expect(resolve(splitBg)).toEqual({});

    // 8. Font weight bounds [100..1000] & tie-break & fontSize diff <= 0.5 with dominantChars=0
    const fwBox = doc.el('div');
    const s1 = doc.el('span', { text: 'ab', style: { color: 'rgb(0,0,0)', fontSize: '16px', fontWeight: '100' } });
    const s2 = doc.el('span', { text: 'cd', style: { color: 'rgb(0,0,0)', fontSize: '12px', fontWeight: '1000' } });
    const s3 = doc.el('span', { text: 'e', style: { color: 'rgb(0,0,0)', fontSize: '14px', fontWeight: '95' } });
    const s4 = doc.el('span', { text: 'f', style: { color: 'rgb(0,0,0)', fontSize: '14px', fontWeight: '1050' } });
    fwBox.append(s1, s2, s3, s4);
    doc.body.append(fwBox);
    const rFw = resolve(fwBox);
    expect(rFw.minFontWeight).toBe(100);
    expect(rFw.maxFontWeight).toBe(1000);
    expect(rFw.textFontSizePx).toBe(16); // equal 2-char tie keeps first span (s1)

    // 950 / 105 kill 1000->900 and 100->110
    const fwMid = doc.el('div');
    fwMid.append(
      doc.el('span', { text: 'a', style: { color: 'rgb(0,0,0)', fontSize: '14px', fontWeight: '105' } }),
      doc.el('span', { text: 'b', style: { color: 'rgb(0,0,0)', fontSize: '14px', fontWeight: '950' } }),
    );
    doc.body.append(fwMid);
    const rMid = resolve(fwMid);
    expect(rMid.minFontWeight).toBe(105);
    expect(rMid.maxFontWeight).toBe(950);

    // Zero fontSize & invalid fontWeight omits maxFontSizePx/maxFontWeight; whitespace-only textNodes test <= 0.5 diff
    const zeroFont = doc.el('div', { text: 'x', style: { color: 'rgb(0,0,0)', fontSize: '0px', fontWeight: 'weird' } });
    doc.body.append(zeroFont);
    const rZero = resolve(zeroFont);
    expect(rZero.maxFontSizePx).toBeUndefined();
    expect(rZero.maxFontWeight).toBeUndefined();

    const makeDiffTest = (fs2: string) => {
      const box = doc.el('div');
      const a = doc.el('span', { style: { color: 'rgb(0,0,0)', fontSize: '16px', fontWeight: '400' } });
      const b = doc.el('span', { style: { color: 'rgb(0,0,0)', fontSize: fs2, fontWeight: '400' } });
      const ta = new MockText('   ');
      const tb = new MockText('   ');
      a.append(ta);
      b.append(tb);
      box.append(a, b);
      doc.body.append(box);
      return resolve(box, { textNodes: [ta as unknown as Text, tb as unknown as Text] }).textFontSizePx;
    };
    expect(makeDiffTest('15.5px')).toBe(16); // diff === 0.5 <= 0.5 -> dominant (16)
    expect(makeDiffTest('15.53px')).toBe(16); // diff 0.47 (kills 0.5->0.45)
    expect(makeDiffTest('15.47px')).toBe(15.47); // diff 0.53 (kills 0.5->0.55 & dominantChars >= 0)

    // 9. hasRotation 1e-3 exact boundary + non-matrix prefix guard
    expect(hasRotation('rotatX(1, 1, 0, 1, 0, 0)')).toBe(false);
    expect(hasRotation('matrix(1, 0.001, 0, 1, 0, 0)')).toBe(false);
    expect(hasRotation('matrix(1, 0.00105, 0, 1, 0, 0)')).toBe(true);
    expect(hasRotation('matrix(1, 0, 0.001, 1, 0, 0)')).toBe(false);
    expect(hasRotation('matrix(1, 0, 0.00105, 1, 0, 0)')).toBe(true);
  });
});
