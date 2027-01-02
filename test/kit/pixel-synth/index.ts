import { renderSynthScene } from './renderer.js';
import type {
  CornerRadii,
  GlyphTemplateId,
  LinearGradientSpec,
  RgbaColor,
  SynthRenderOutput,
} from './types.js';

export * from './types.js';
export {
  srgbChannelToLinear,
  linearToSrgbChannel,
  rgbaToLinear,
  linearToSrgb,
  blendLinearOver,
  lerpLinearRgba,
  relativeLuminance,
  wcagContrastRatio,
  apcaContrastLc,
} from './color-math.js';
export type { LinearRgba } from './color-math.js';
export { GLYPH_TEMPLATES } from './glyphs.js';
export type { GlyphTemplateDescriptor } from './glyphs.js';
export { encodeRgbaToPng } from './png-encode.js';
export { sdRoundedBoxCorners, renderSynthScene } from './renderer.js';

export interface ControlPillSynthOptions {
  readonly canvasWidth?: number;
  readonly canvasHeight?: number;
  readonly canvasBg?: RgbaColor;
  readonly boxX?: number;
  readonly boxY?: number;
  readonly boxWidth?: number;
  readonly boxHeight?: number;
  readonly radii?: number | CornerRadii;
  readonly fill?: RgbaColor;
  readonly gradient?: LinearGradientSpec;
  readonly stroke?: { readonly color: RgbaColor; readonly width: number };
  readonly template: GlyphTemplateId;
  readonly textColor: RgbaColor;
  readonly textWidth?: number;
  readonly textHeight?: number;
  readonly textOffsetX?: number;
  readonly textOffsetY?: number;
  readonly ssaaFactor?: number;
}

/**
 * Convenience builder that renders a single rounded control/pill with centered (or offset)
 * parametric glyphs and returns both lossless PNG bytes and analytical Ground-Truth.
 */
export function renderControlPillPng(options: ControlPillSynthOptions): SynthRenderOutput {
  const canvasWidth = options.canvasWidth ?? 240;
  const canvasHeight = options.canvasHeight ?? 200;
  const boxWidth = options.boxWidth ?? 120;
  const boxHeight = options.boxHeight ?? 36;
  const boxX = options.boxX ?? Math.floor((canvasWidth - boxWidth) / 2);
  const boxY = options.boxY ?? Math.floor((canvasHeight - boxHeight) / 2);
  const textWidth = options.textWidth ?? Math.floor(boxWidth * 0.55);
  const textHeight = options.textHeight ?? Math.floor(boxHeight * 0.5);
  const textX = boxX + (boxWidth - textWidth) / 2 + (options.textOffsetX ?? 0);
  const textY = boxY + (boxHeight - textHeight) / 2 + (options.textOffsetY ?? 0);

  return renderSynthScene({
    width: canvasWidth,
    height: canvasHeight,
    background: options.canvasBg ?? [255, 255, 255, 1],
    ssaaFactor: options.ssaaFactor ?? 8,
    boxes: [
      {
        id: 'primary-control',
        x: boxX,
        y: boxY,
        width: boxWidth,
        height: boxHeight,
        radii: options.radii ?? boxHeight / 2,
        fill: options.fill,
        gradient: options.gradient,
        stroke: options.stroke,
      },
    ],
    glyphs: [
      {
        id: 'primary-glyph',
        template: options.template,
        x: textX,
        y: textY,
        width: textWidth,
        height: textHeight,
        color: options.textColor,
        containerBoxId: 'primary-control',
      },
    ],
  });
}
