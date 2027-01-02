import {
  apcaContrastLc, blendLinearOver, linearToSrgbChannel, relativeLuminance,
  rgbaToLinear, wcagContrastRatio, type LinearRgba,
} from './color-math.js';
import {
  compileLinearGradient, compileOuterShadow, compileRadialGradient, compileSpecularLip,
  compileWatermark, evalCompiledLinearGradient, evalCompiledRadialGradient, evalOuterShadowAlpha,
  hitWatermarkStripe, isInsideSpecularLip, shapeGlyphAaCoverage,
  type CompiledLinearGradient, type CompiledOuterShadow, type CompiledRadialGradient,
  type CompiledSpecularLip, type CompiledWatermark,
} from './effects.js';
import { GLYPH_TEMPLATES, type GlyphTemplateDescriptor } from './glyphs.js';
import {
  EXTENDED_GLYPH_TEMPLATES, type ExtendedGlyphTemplateDescriptor, type NormalizedPoint,
} from './glyphs-extended.js';
import { encodeRgbaToPng } from './png-encode.js';
import type {
  AnalyticalBox, CornerRadii, DarkGlareStickerSpec, GlyphGroundTruth, GlyphRunSpec,
  GlyphTemplateId, RgbColor, RoundedBoxSpec, ScrimOverlaySpec, SynthRenderOutput, SynthSceneSpec,
} from './types.js';

export const ALL_GLYPH_TEMPLATES: Readonly<
  Record<GlyphTemplateId, GlyphTemplateDescriptor | ExtendedGlyphTemplateDescriptor>
> = {
  ...GLYPH_TEMPLATES,
  ...EXTENDED_GLYPH_TEMPLATES,
};

function normalizeRadii(r: number | CornerRadii | undefined, w: number, h: number): CornerRadii {
  const maxR = Math.min(w, h) / 2;
  if (r === undefined) return { tl: 0, tr: 0, br: 0, bl: 0 };
  if (typeof r === 'number') {
    const clamped = Math.max(0, Math.min(maxR, r));
    return { tl: clamped, tr: clamped, br: clamped, bl: clamped };
  }
  return {
    tl: Math.max(0, Math.min(maxR, r.tl)),
    tr: Math.max(0, Math.min(maxR, r.tr)),
    br: Math.max(0, Math.min(maxR, r.br)),
    bl: Math.max(0, Math.min(maxR, r.bl)),
  };
}

/**
 * Exact 4-corner rounded rectangle Euclidean Signed Distance Function.
 * Negative inside the shape, 0 on boundary, positive outside.
 */
export function sdRoundedBoxCorners(
  px: number,
  py: number,
  x: number,
  y: number,
  w: number,
  h: number,
  radii: CornerRadii,
): number {
  const cx = x + w / 2;
  const cy = y + h / 2;
  const dx = px - cx;
  const dy = py - cy;
  const r =
    dx >= 0
      ? dy >= 0
        ? radii.br
        : radii.tr
      : dy >= 0
        ? radii.bl
        : radii.tl;
  const qx = Math.abs(dx) - (w / 2 - r);
  const qy = Math.abs(dy) - (h / 2 - r);
  const outDist = Math.hypot(Math.max(qx, 0), Math.max(qy, 0));
  const inDist = Math.min(Math.max(qx, qy), 0);
  return outDist + inDist - r;
}

interface CompiledBox {
  readonly spec: RoundedBoxSpec;
  readonly radii: CornerRadii;
  readonly fillLin?: LinearRgba;
  readonly linearGrad?: CompiledLinearGradient;
  readonly radialGrad?: CompiledRadialGradient;
  readonly outerShadow?: CompiledOuterShadow;
  readonly shadowPad: number;
  readonly specularLip?: CompiledSpecularLip;
  readonly strokeLin?: LinearRgba;
  readonly strokeW: number;
}

interface CompiledGlyph {
  readonly id: string;
  readonly spec: GlyphRunSpec;
  readonly colorLin: LinearRgba;
  readonly hitTest: (u: number, v: number) => boolean;
  readonly hasEnclosedCavityHalo: boolean;
  readonly hasDescender: boolean;
  readonly isShortNumericBadge: boolean;
  readonly cavityCentersNorm?: readonly NormalizedPoint[];
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  mass: number;
  sumX: number;
  sumY: number;
  bgLinR: number;
  bgLinG: number;
  bgLinB: number;
  fgLinR: number;
  fgLinG: number;
  fgLinB: number;
}

interface CompiledScrim {
  readonly spec: ScrimOverlaySpec;
  readonly colorLin?: LinearRgba;
  readonly linearGrad?: CompiledLinearGradient;
}

interface CompiledGlare {
  readonly spec: DarkGlareStickerSpec;
  readonly radii: CornerRadii;
  readonly fillLin: LinearRgba;
  readonly glowLin?: LinearRgba;
  readonly glowRadius: number;
}

function makeAnalyticalBox(minX: number, minY: number, maxX: number, maxY: number): AnalyticalBox {
  const width = Math.max(0, maxX - minX);
  const height = Math.max(0, maxY - minY);
  return {
    left: minX,
    top: minY,
    right: maxX,
    bottom: maxY,
    width,
    height,
    midX: minX + width / 2,
    midY: minY + height / 2,
  };
}

/**
 * Renders a scene using independent 8x8 SSAA (64 subsamples/pixel) in linear sRGB light,
 * encoding a lossless PNG and simultaneously computing analytical Ground-Truth metrics.
 */
export function renderSynthScene(scene: SynthSceneSpec): SynthRenderOutput {
  const { width, height } = scene;
  const ssaa = Math.max(1, Math.min(8, Math.floor(scene.ssaaFactor ?? 8)));
  const aaGamma = scene.aaGamma ?? 2.2;
  const useGammaShaping = Math.abs(aaGamma - 2.2) > 1e-4;
  const invSsaa = 1 / ssaa;
  const totalSamples = ssaa * ssaa;
  const sampleWeight = 1 / totalSamples;

  const bgLin = rgbaToLinear(scene.background);

  const boxes: CompiledBox[] = (scene.boxes ?? []).map((spec) => {
    const outerShadow = spec.outerShadow ? compileOuterShadow(spec.outerShadow) : undefined;
    const shadowPad = outerShadow
      ? Math.ceil(outerShadow.blur * 1.5 + Math.abs(outerShadow.spread) + 2)
      : 0;
    return {
      spec,
      radii: normalizeRadii(spec.radii, spec.width, spec.height),
      fillLin: spec.fill ? rgbaToLinear(spec.fill) : undefined,
      linearGrad: spec.gradient ? compileLinearGradient(spec.gradient) : undefined,
      radialGrad: spec.radialGradient ? compileRadialGradient(spec.radialGradient) : undefined,
      outerShadow,
      shadowPad,
      specularLip: spec.specularLip ? compileSpecularLip(spec.specularLip) : undefined,
      strokeLin: spec.stroke ? rgbaToLinear(spec.stroke.color) : undefined,
      strokeW: spec.stroke?.width ?? 0,
    };
  });

  const glyphs: CompiledGlyph[] = (scene.glyphs ?? []).map((spec, idx) => {
    const desc = ALL_GLYPH_TEMPLATES[spec.template];
    const isShortNumeric =
      'isShortNumericBadge' in desc ? desc.isShortNumericBadge : spec.template === '12';
    const cavityCentersNorm =
      'enclosedCavityCenters' in desc ? desc.enclosedCavityCenters : undefined;
    return {
      id: spec.id ?? `glyph-${idx}`,
      spec,
      colorLin: rgbaToLinear(spec.color),
      hitTest: desc.hitTest,
      hasEnclosedCavityHalo: desc.hasEnclosedCavityHalo,
      hasDescender: desc.hasDescender,
      isShortNumericBadge: isShortNumeric,
      cavityCentersNorm,
      minX: Infinity,
      minY: Infinity,
      maxX: -Infinity,
      maxY: -Infinity,
      mass: 0,
      sumX: 0,
      sumY: 0,
      bgLinR: 0,
      bgLinG: 0,
      bgLinB: 0,
      fgLinR: 0,
      fgLinG: 0,
      fgLinB: 0,
    };
  });

  const scrims: CompiledScrim[] = (scene.scrims ?? []).map((spec) => ({
    spec,
    colorLin: spec.color ? rgbaToLinear(spec.color) : undefined,
    linearGrad: spec.gradient ? compileLinearGradient(spec.gradient) : undefined,
  }));

  const glares: CompiledGlare[] = (scene.glareStickers ?? []).map((spec) => ({
    spec,
    radii: normalizeRadii(spec.radii, spec.width, spec.height),
    fillLin: rgbaToLinear(spec.fill),
    glowLin: spec.glowColor ? rgbaToLinear(spec.glowColor) : undefined,
    glowRadius: spec.glowRadius ?? 0,
  }));

  const watermark: CompiledWatermark | undefined = scene.watermark
    ? compileWatermark(scene.watermark)
    : undefined;

  const rgba = new Uint8ClampedArray(width * height * 4);

  for (let py = 0; py < height; py++) {
    for (let px = 0; px < width; px++) {
      let accR = 0, accG = 0, accB = 0, accA = 0;
      let bgAccR = 0, bgAccG = 0, bgAccB = 0, bgAccA = 0;
      let fgAccR = 0, fgAccG = 0, fgAccB = 0, fgAccA = 0;
      let glyphHitCount = 0;

      for (let sy = 0; sy < ssaa; sy++) {
        const y = py + (sy + 0.5) * invSsaa;
        for (let sx = 0; sx < ssaa; sx++) {
          const x = px + (sx + 0.5) * invSsaa;
          let col: LinearRgba = bgLin;

          // 1. Rounded boxes (outer shadow -> fill / gradient -> specular lip -> stroke wall)
          for (let bi = 0; bi < boxes.length; bi++) {
            const b = boxes[bi];
            const s = b.spec;
            if (b.outerShadow) {
              const sh = b.outerShadow;
              const sx0 = s.x + sh.offsetX;
              const sy0 = s.y + sh.offsetY;
              const pad = b.shadowPad;
              if (
                x >= sx0 - pad &&
                x <= sx0 + s.width + pad &&
                y >= sy0 - pad &&
                y <= sy0 + s.height + pad
              ) {
                const sd =
                  sdRoundedBoxCorners(x, y, sx0, sy0, s.width, s.height, b.radii) - sh.spread;
                const shAlpha = evalOuterShadowAlpha(sd, sh.blur, sh.colorLin.a);
                if (shAlpha > 1e-4) {
                  col = blendLinearOver(col, {
                    r: sh.colorLin.r,
                    g: sh.colorLin.g,
                    b: sh.colorLin.b,
                    a: shAlpha,
                  });
                }
              }
            }
            if (x < s.x || x > s.x + s.width || y < s.y || y > s.y + s.height) continue;
            const d = sdRoundedBoxCorners(x, y, s.x, s.y, s.width, s.height, b.radii);
            if (d <= 0) {
              if (b.linearGrad) {
                col = blendLinearOver(
                  col,
                  evalCompiledLinearGradient(b.linearGrad, x, y, s.x, s.y, s.width, s.height),
                );
              } else if (b.fillLin) {
                col = blendLinearOver(col, b.fillLin);
              }
              if (b.radialGrad) {
                col = blendLinearOver(
                  col,
                  evalCompiledRadialGradient(b.radialGrad, x, y, s.x, s.y, s.width, s.height),
                );
              }
              if (
                b.specularLip &&
                isInsideSpecularLip(b.specularLip, x, y, s.x, s.y, s.width, s.height, b.strokeW)
              ) {
                col = blendLinearOver(col, b.specularLip.colorLin);
              }
              if (b.strokeLin && b.strokeW > 0 && d >= -b.strokeW) {
                col = blendLinearOver(col, b.strokeLin);
              }
            }
          }

          // 2. Dark glare stickers (soft outer glow + solid sticker body)
          for (let gi = 0; gi < glares.length; gi++) {
            const gl = glares[gi];
            const s = gl.spec;
            const pad = gl.glowRadius;
            if (
              x < s.x - pad ||
              x > s.x + s.width + pad ||
              y < s.y - pad ||
              y > s.y + s.height + pad
            ) {
              continue;
            }
            const d = sdRoundedBoxCorners(x, y, s.x, s.y, s.width, s.height, gl.radii);
            if (d <= 0) {
              col = blendLinearOver(col, gl.fillLin);
            } else if (gl.glowLin && pad > 0 && d < pad) {
              const falloff = (1 - d / pad) ** 2;
              col = blendLinearOver(col, { ...gl.glowLin, a: gl.glowLin.a * falloff });
            }
          }

          // 3. Semi-transparent scrim overlays applied under glyphs (hero scrims)
          for (let si = 0; si < scrims.length; si++) {
            const sc = scrims[si];
            const s = sc.spec;
            if (x < s.x || x > s.x + s.width || y < s.y || y > s.y + s.height) continue;
            if (sc.linearGrad) {
              col = blendLinearOver(
                col,
                evalCompiledLinearGradient(sc.linearGrad, x, y, s.x, s.y, s.width, s.height),
              );
            } else if (sc.colorLin) {
              col = blendLinearOver(col, sc.colorLin);
            }
          }

          const bgBeforeGlyphSample = col;
          let sampleHitGlyph = false;

          // 4. Parametric glyph ink runs (records exact background & foreground ground truth)
          for (let ti = 0; ti < glyphs.length; ti++) {
            const g = glyphs[ti];
            const s = g.spec;
            if (x < s.x || x > s.x + s.width || y < s.y || y > s.y + s.height) continue;
            const u = (x - s.x) / s.width;
            const v = (y - s.y) / s.height;
            if (g.hitTest(u, v)) {
              const bgBeforeGlyph = col;
              const blended = blendLinearOver(bgBeforeGlyph, g.colorLin);
              col = blended;
              sampleHitGlyph = true;
              const w = g.colorLin.a * sampleWeight;
              g.mass += w;
              g.sumX += x * w;
              g.sumY += y * w;
              if (x < g.minX) g.minX = x;
              if (y < g.minY) g.minY = y;
              if (x > g.maxX) g.maxX = x;
              if (y > g.maxY) g.maxY = y;
              g.bgLinR += bgBeforeGlyph.r * w;
              g.bgLinG += bgBeforeGlyph.g * w;
              g.bgLinB += bgBeforeGlyph.b * w;
              g.fgLinR += blended.r * w;
              g.fgLinG += blended.g * w;
              g.fgLinB += blended.b * w;
            }
          }

          // 5. Optional diagonal low-opacity periodic watermark overlay (drawn over surface & text)
          if (watermark && hitWatermarkStripe(watermark, x, y)) {
            col = blendLinearOver(col, watermark.colorLin);
          }

          if (useGammaShaping) {
            bgAccR += bgBeforeGlyphSample.r;
            bgAccG += bgBeforeGlyphSample.g;
            bgAccB += bgBeforeGlyphSample.b;
            bgAccA += bgBeforeGlyphSample.a;
            if (sampleHitGlyph) {
              glyphHitCount++;
              fgAccR += col.r;
              fgAccG += col.g;
              fgAccB += col.b;
              fgAccA += col.a;
            }
          }

          accR += col.r;
          accG += col.g;
          accB += col.b;
          accA += col.a;
        }
      }

      let outR = accR * sampleWeight, outG = accG * sampleWeight;
      let outB = accB * sampleWeight, outA = accA * sampleWeight;

      // Cross-OS AA gamma shaping: thickens fractional anti-aliased glyph edges (e.g. CoreText 1.8)
      // without disturbing solid background or solid glyph core pixels.
      if (useGammaShaping && glyphHitCount > 0 && glyphHitCount < totalSamples) {
        const shapedCov = shapeGlyphAaCoverage(glyphHitCount / totalSamples, aaGamma);
        const bgR = bgAccR * sampleWeight, bgG = bgAccG * sampleWeight;
        const bgB = bgAccB * sampleWeight, bgA = bgAccA * sampleWeight;
        const invHits = 1 / glyphHitCount;
        outR = bgR + (fgAccR * invHits - bgR) * shapedCov;
        outG = bgG + (fgAccG * invHits - bgG) * shapedCov;
        outB = bgB + (fgAccB * invHits - bgB) * shapedCov;
        outA = bgA + (fgAccA * invHits - bgA) * shapedCov;
      }

      const idx = (py * width + px) * 4;
      rgba[idx] = linearToSrgbChannel(outR);
      rgba[idx + 1] = linearToSrgbChannel(outG);
      rgba[idx + 2] = linearToSrgbChannel(outB);
      rgba[idx + 3] = Math.max(0, Math.min(255, Math.round(outA * 255)));
    }
  }

  const boxById = new Map<string, RoundedBoxSpec>();
  for (const b of boxes) {
    if (b.spec.id) boxById.set(b.spec.id, b.spec);
  }
  const primaryBox = boxes[0]?.spec;

  const glyphReports: GlyphGroundTruth[] = [];
  let totalMass = 0;
  let totalSumX = 0;
  let totalSumY = 0;
  let gMinX = Infinity;
  let gMinY = Infinity;
  let gMaxX = -Infinity;
  let gMaxY = -Infinity;

  for (const g of glyphs) {
    if (g.mass <= 0) continue;
    const cx = g.sumX / g.mass;
    const cy = g.sumY / g.mass;
    const refBox = (g.spec.containerBoxId ? boxById.get(g.spec.containerBoxId) : undefined) ?? primaryBox;
    const refMidX = refBox ? refBox.x + refBox.width / 2 : g.spec.x + g.spec.width / 2;
    const refMidY = refBox ? refBox.y + refBox.height / 2 : g.spec.y + g.spec.height / 2;

    const fgRgb: RgbColor = [
      linearToSrgbChannel(g.fgLinR / g.mass),
      linearToSrgbChannel(g.fgLinG / g.mass),
      linearToSrgbChannel(g.fgLinB / g.mass),
    ];
    const bgRgb: RgbColor = [
      linearToSrgbChannel(g.bgLinR / g.mass),
      linearToSrgbChannel(g.bgLinG / g.mass),
      linearToSrgbChannel(g.bgLinB / g.mass),
    ];
    const boxArea = Math.max(1e-6, g.spec.width * g.spec.height);
    const fillDensity = Math.max(0, Math.min(1, g.mass / Math.max(1e-6, g.colorLin.a * boxArea)));
    const enclosedCavityCenters = g.cavityCentersNorm?.map((pt) => ({
      x: g.spec.x + pt.u * g.spec.width,
      y: g.spec.y + pt.v * g.spec.height,
    }));

    glyphReports.push({
      id: g.id,
      template: g.spec.template,
      inkBounds: makeAnalyticalBox(g.minX, g.minY, g.maxX, g.maxY),
      inkCentroid: { x: cx, y: cy },
      centroidOffsetX: cx - refMidX,
      centroidOffsetY: cy - refMidY,
      foregroundRgb: fgRgb,
      backgroundRgb: bgRgb,
      relativeLuminanceFg: relativeLuminance(fgRgb),
      relativeLuminanceBg: relativeLuminance(bgRgb),
      wcagContrastRatio: wcagContrastRatio(fgRgb, bgRgb),
      apcaLc: apcaContrastLc(fgRgb, bgRgb),
      hasEnclosedCavityHalo: g.hasEnclosedCavityHalo,
      hasDescender: g.hasDescender,
      isShortNumericBadge: g.isShortNumericBadge,
      fillDensity,
      ...(enclosedCavityCenters ? { enclosedCavityCenters } : {}),
    });

    totalMass += g.mass;
    totalSumX += g.sumX;
    totalSumY += g.sumY;
    if (g.minX < gMinX) gMinX = g.minX;
    if (g.minY < gMinY) gMinY = g.minY;
    if (g.maxX > gMaxX) gMaxX = g.maxX;
    if (g.maxY > gMaxY) gMaxY = g.maxY;
  }

  const primaryGlyph = glyphReports[0] ?? null;
  const inkBounds = totalMass > 0 ? makeAnalyticalBox(gMinX, gMinY, gMaxX, gMaxY) : null;
  const inkCentroid = totalMass > 0 ? { x: totalSumX / totalMass, y: totalSumY / totalMass } : null;
  const centroidOffsetY =
    inkCentroid && primaryBox ? inkCentroid.y - (primaryBox.y + primaryBox.height / 2) : null;

  return {
    width,
    height,
    rgba,
    png: encodeRgbaToPng(width, height, rgba),
    groundTruth: {
      width,
      height,
      ssaaFactor: ssaa,
      aaGamma,
      inkBounds,
      inkCentroid,
      centroidOffsetY,
      relativeLuminanceFg: primaryGlyph ? primaryGlyph.relativeLuminanceFg : null,
      relativeLuminanceBg: primaryGlyph ? primaryGlyph.relativeLuminanceBg : null,
      wcagContrastRatio: primaryGlyph ? primaryGlyph.wcagContrastRatio : null,
      apcaLc: primaryGlyph ? primaryGlyph.apcaLc : null,
      hasEnclosedCavityHalo: glyphReports.some((r) => r.hasEnclosedCavityHalo),
      glyphs: glyphReports,
    },
  };
}
