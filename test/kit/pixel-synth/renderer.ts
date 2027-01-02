import {
  apcaContrastLc,
  blendLinearOver,
  lerpLinearRgba,
  linearToSrgbChannel,
  relativeLuminance,
  rgbaToLinear,
  wcagContrastRatio,
  type LinearRgba,
} from './color-math.js';
import { GLYPH_TEMPLATES } from './glyphs.js';
import { encodeRgbaToPng } from './png-encode.js';
import type {
  AnalyticalBox,
  CornerRadii,
  DarkGlareStickerSpec,
  GlyphGroundTruth,
  GlyphRunSpec,
  LinearGradientSpec,
  RgbColor,
  RoundedBoxSpec,
  ScrimOverlaySpec,
  SynthRenderOutput,
  SynthSceneSpec,
} from './types.js';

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

function evalGradient(
  grad: LinearGradientSpec,
  px: number,
  py: number,
  x: number,
  y: number,
  w: number,
  h: number,
): LinearRgba {
  const rad = (grad.angleDeg * Math.PI) / 180;
  const ux = Math.cos(rad);
  const uy = Math.sin(rad);
  const nx = w > 0 ? (px - x) / w - 0.5 : 0;
  const ny = h > 0 ? (py - y) / h - 0.5 : 0;
  const proj = nx * ux + ny * uy;
  const halfExtent = Math.abs(ux) * 0.5 + Math.abs(uy) * 0.5;
  const t = halfExtent > 1e-9 ? (proj + halfExtent) / (2 * halfExtent) : 0.5;
  return lerpLinearRgba(rgbaToLinear(grad.from), rgbaToLinear(grad.to), t);
}

interface CompiledBox {
  readonly spec: RoundedBoxSpec;
  readonly radii: CornerRadii;
  readonly fillLin?: LinearRgba;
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
  const invSsaa = 1 / ssaa;
  const sampleWeight = 1 / (ssaa * ssaa);

  const bgLin = rgbaToLinear(scene.background);

  const boxes: CompiledBox[] = (scene.boxes ?? []).map((spec) => ({
    spec,
    radii: normalizeRadii(spec.radii, spec.width, spec.height),
    fillLin: spec.fill ? rgbaToLinear(spec.fill) : undefined,
    strokeLin: spec.stroke ? rgbaToLinear(spec.stroke.color) : undefined,
    strokeW: spec.stroke?.width ?? 0,
  }));

  const glyphs: CompiledGlyph[] = (scene.glyphs ?? []).map((spec, idx) => {
    const desc = GLYPH_TEMPLATES[spec.template];
    return {
      id: spec.id ?? `glyph-${idx}`,
      spec,
      colorLin: rgbaToLinear(spec.color),
      hitTest: desc.hitTest,
      hasEnclosedCavityHalo: desc.hasEnclosedCavityHalo,
      hasDescender: desc.hasDescender,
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
  }));

  const glares: CompiledGlare[] = (scene.glareStickers ?? []).map((spec) => ({
    spec,
    radii: normalizeRadii(spec.radii, spec.width, spec.height),
    fillLin: rgbaToLinear(spec.fill),
    glowLin: spec.glowColor ? rgbaToLinear(spec.glowColor) : undefined,
    glowRadius: spec.glowRadius ?? 0,
  }));

  const rgba = new Uint8ClampedArray(width * height * 4);

  for (let py = 0; py < height; py++) {
    for (let px = 0; px < width; px++) {
      let accR = 0;
      let accG = 0;
      let accB = 0;
      let accA = 0;

      for (let sy = 0; sy < ssaa; sy++) {
        const y = py + (sy + 0.5) * invSsaa;
        for (let sx = 0; sx < ssaa; sx++) {
          const x = px + (sx + 0.5) * invSsaa;
          let col: LinearRgba = bgLin;

          // 1. Rounded boxes (fill / gradient + stroke wall)
          for (let bi = 0; bi < boxes.length; bi++) {
            const b = boxes[bi];
            const s = b.spec;
            if (x < s.x || x > s.x + s.width || y < s.y || y > s.y + s.height) continue;
            const d = sdRoundedBoxCorners(x, y, s.x, s.y, s.width, s.height, b.radii);
            if (d <= 0) {
              if (s.gradient) {
                col = blendLinearOver(col, evalGradient(s.gradient, x, y, s.x, s.y, s.width, s.height));
              } else if (b.fillLin) {
                col = blendLinearOver(col, b.fillLin);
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
            if (s.gradient) {
              col = blendLinearOver(col, evalGradient(s.gradient, x, y, s.x, s.y, s.width, s.height));
            } else if (sc.colorLin) {
              col = blendLinearOver(col, sc.colorLin);
            }
          }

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

          accR += col.r;
          accG += col.g;
          accB += col.b;
          accA += col.a;
        }
      }

      const idx = (py * width + px) * 4;
      rgba[idx] = linearToSrgbChannel(accR * sampleWeight);
      rgba[idx + 1] = linearToSrgbChannel(accG * sampleWeight);
      rgba[idx + 2] = linearToSrgbChannel(accB * sampleWeight);
      rgba[idx + 3] = Math.max(0, Math.min(255, Math.round(accA * sampleWeight * 255)));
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
