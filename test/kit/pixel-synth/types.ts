export type RgbColor = readonly [number, number, number];
export type RgbaColor = readonly [number, number, number, number];

export interface CornerRadii {
  readonly tl: number;
  readonly tr: number;
  readonly br: number;
  readonly bl: number;
}

export interface GradientStop {
  /** Normalized stop position in [0, 1]. */
  readonly offset: number;
  readonly color: RgbaColor;
}

export interface LinearGradientSpec {
  /** Angle in degrees (0 = left-to-right, 90 = top-to-bottom). */
  readonly angleDeg: number;
  readonly from: RgbaColor;
  readonly to: RgbaColor;
  /** Optional multi-stop list overriding `from`/`to` when >= 2 stops are provided. */
  readonly stops?: readonly GradientStop[];
}

export interface RadialGradientSpec {
  /** Normalized center X in [0, 1] relative to box width. */
  readonly cx: number;
  /** Normalized center Y in [0, 1] relative to box height. */
  readonly cy: number;
  /** Normalized radius relative to box dimensions (e.g. 0.5 = half box). */
  readonly radius: number;
  readonly stops: readonly GradientStop[];
}

export interface OuterShadowSpec {
  readonly offsetX?: number;
  readonly offsetY?: number;
  /** Analytical Gaussian blur radius in logical/pixel units matching canvas coordinates. */
  readonly blur: number;
  readonly spread?: number;
  readonly color: RgbaColor;
}

export interface SpecularLipSpec {
  /** Inner lip thickness in canvas pixels (e.g. 1 at 1x, 2 at 2x, 3 at 3x). */
  readonly heightPx?: number;
  readonly color: RgbaColor;
  readonly side?: 'top' | 'bottom' | 'left' | 'right';
}

export interface WatermarkPatternSpec {
  /** Stripe angle in degrees (default 35). */
  readonly angleDeg?: number;
  /** Repeating period in canvas pixels. */
  readonly periodPx: number;
  /** Stripe thickness in canvas pixels. */
  readonly stripeWidthPx: number;
  /** Low-opacity watermark color (e.g. 5%-9% alpha). */
  readonly color: RgbaColor;
}

export interface RoundedBoxSpec {
  readonly id?: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly radii?: number | CornerRadii;
  readonly fill?: RgbaColor;
  readonly gradient?: LinearGradientSpec;
  readonly radialGradient?: RadialGradientSpec;
  readonly outerShadow?: OuterShadowSpec;
  readonly specularLip?: SpecularLipSpec;
  readonly stroke?: {
    readonly color: RgbaColor;
    readonly width: number;
  };
}

export type BaseGlyphTemplateId = 'HE' | 'xoe' | 'gjpqy' | '12' | 'cjk' | 'play-icon';

export type GlyphTemplateId =
  | BaseGlyphTemplateId
  | 'O80B'
  | 'v2.4'
  | '99+'
  | 'Ágjp'
  | 'cjk-dense'
  | 'cjk-sparse'
  | 'arabic-rtl'
  | 'play-triangle'
  | 'search-magnifier'
  | 'bell-dot';

export interface GlyphRunSpec {
  readonly id?: string;
  readonly template: GlyphTemplateId;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly color: RgbaColor;
  /** Optional reference container box for centroidOffsetY ground-truth calculation. */
  readonly containerBoxId?: string;
}

export interface ScrimOverlaySpec {
  readonly id?: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly color?: RgbaColor;
  readonly gradient?: LinearGradientSpec;
}

export interface DarkGlareStickerSpec {
  readonly id?: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly radii?: number | CornerRadii;
  readonly fill: RgbaColor;
  readonly glowColor?: RgbaColor;
  readonly glowRadius?: number;
}

export interface SynthSceneSpec {
  readonly width: number;
  readonly height: number;
  readonly background: RgbaColor;
  /** Subsamples per pixel axis (default 8 => 8x8 = 64 SSAA samples/pixel). */
  readonly ssaaFactor?: number;
  /** Cross-OS anti-aliasing gamma curve (default 2.2 FreeType/sRGB; 1.8 models macOS CoreText). */
  readonly aaGamma?: number;
  readonly boxes?: readonly RoundedBoxSpec[];
  readonly glyphs?: readonly GlyphRunSpec[];
  readonly scrims?: readonly ScrimOverlaySpec[];
  readonly glareStickers?: readonly DarkGlareStickerSpec[];
  /** Optional diagonal low-opacity periodic watermark rendered across the canvas. */
  readonly watermark?: WatermarkPatternSpec;
}

export interface AnalyticalBox {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly width: number;
  readonly height: number;
  readonly midX: number;
  readonly midY: number;
}

export interface GlyphGroundTruth {
  readonly id: string;
  readonly template: GlyphTemplateId;
  readonly inkBounds: AnalyticalBox;
  readonly inkCentroid: { readonly x: number; readonly y: number };
  readonly centroidOffsetX: number;
  readonly centroidOffsetY: number;
  readonly foregroundRgb: RgbColor;
  readonly backgroundRgb: RgbColor;
  readonly relativeLuminanceFg: number;
  readonly relativeLuminanceBg: number;
  /** Exact unrounded WCAG 2.1 contrast ratio in [1, 21]. */
  readonly wcagContrastRatio: number;
  /** Signed APCA W3 0.0.98G-4g Lc value (+ dark-on-light, - light-on-dark). */
  readonly apcaLc: number;
  readonly hasEnclosedCavityHalo: boolean;
  readonly hasDescender: boolean;
  readonly isShortNumericBadge: boolean;
  /** Ratio of solid glyph ink area to nominal glyph bounding box area in [0, 1]. */
  readonly fillDensity: number;
  /** Canvas-space coordinates of enclosed background cavities inside glyph counters, if any. */
  readonly enclosedCavityCenters?: readonly { readonly x: number; readonly y: number }[];
}

export interface SynthGroundTruth {
  readonly width: number;
  readonly height: number;
  readonly ssaaFactor: number;
  readonly aaGamma: number;
  readonly inkBounds: AnalyticalBox | null;
  readonly inkCentroid: { readonly x: number; readonly y: number } | null;
  /** Signed vertical centroid offset relative to the primary box center (positive = lower). */
  readonly centroidOffsetY: number | null;
  readonly relativeLuminanceFg: number | null;
  readonly relativeLuminanceBg: number | null;
  readonly wcagContrastRatio: number | null;
  readonly apcaLc: number | null;
  readonly hasEnclosedCavityHalo: boolean;
  readonly glyphs: readonly GlyphGroundTruth[];
}

export interface SynthRenderOutput {
  readonly width: number;
  readonly height: number;
  /** Tightly packed RGBA8888 pixels. */
  readonly rgba: Uint8ClampedArray;
  /** Lossless encoded PNG bytes. */
  readonly png: Buffer;
  readonly groundTruth: SynthGroundTruth;
}
