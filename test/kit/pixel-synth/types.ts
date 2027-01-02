export type RgbColor = readonly [number, number, number];
export type RgbaColor = readonly [number, number, number, number];

export interface CornerRadii {
  readonly tl: number;
  readonly tr: number;
  readonly br: number;
  readonly bl: number;
}

export interface LinearGradientSpec {
  /** Angle in degrees (0 = left-to-right, 90 = top-to-bottom). */
  readonly angleDeg: number;
  readonly from: RgbaColor;
  readonly to: RgbaColor;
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
  readonly stroke?: {
    readonly color: RgbaColor;
    readonly width: number;
  };
}

export type GlyphTemplateId = 'HE' | 'xoe' | 'gjpqy' | '12' | 'cjk' | 'play-icon';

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
  readonly boxes?: readonly RoundedBoxSpec[];
  readonly glyphs?: readonly GlyphRunSpec[];
  readonly scrims?: readonly ScrimOverlaySpec[];
  readonly glareStickers?: readonly DarkGlareStickerSpec[];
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
}

export interface SynthGroundTruth {
  readonly width: number;
  readonly height: number;
  readonly ssaaFactor: number;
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
