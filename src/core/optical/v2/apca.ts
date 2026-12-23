import { clamp, round2 } from '../../geometry.js';
import { pickLang } from '../../i18n.js';
import type { ReportLang } from '../../types/base.js';
import type { Rgb } from '../primitives.js';

/**
 * Pure TypeScript implementation of APCA-W3 0.0.98G-4g perceptual lightness contrast.
 * Preserves sign: positive Lc = dark text on light background (BoW),
 * negative Lc = light text on dark background (WoB).
 *
 * Strictly advisory/experimental — NEVER mutates T0 WCAG 2.2 pass/fail or severity.
 */
export const APCA_ALGORITHM_VERSION = '0.0.98G-4g' as const;

const MAIN_TRC = 2.4;
const SR_CO = 0.2126729;
const SG_CO = 0.7151522;
const SB_CO = 0.072175;

const BLK_THRS = 0.022;
const BLK_CLMP = 1.414;
const DELTA_Y_MIN = 0.0005;

const NORM_BG = 0.56;
const NORM_TXT = 0.57;
const SCALE_BOW = 1.14;
const LO_BOW_OFFSET = 0.027;

const REV_BG = 0.65;
const REV_TXT = 0.62;
const SCALE_WOB = 1.14;
const LO_WOB_OFFSET = 0.027;

const LO_CLIP = 0.1;

/**
 * Structural equivalent of L1 `FocusReadabilityReferenceItem` for `apca-readability`.
 * Defined locally in tier 0 to preserve strict tier isolation (zero core/types/l1 imports).
 */
export interface ApcaReadabilityReferenceItem {
  readonly autoFix: false;
  readonly affectsScore: false;
  readonly affectsGate: false;
  readonly id: 'apca-readability';
  readonly level: 'info';
  readonly basis: 'platform-recommendation';
  readonly action: 'review';
  readonly source: string;
  readonly message: string;
  readonly atomIds: readonly string[];
  readonly limitations: readonly string[];
  readonly measured: Readonly<{
    readonly lc: number;
    readonly ratio?: number;
  }>;
}

export interface ApcaReferenceInput {
  readonly atomId?: string;
  readonly label: string;
  readonly lc: number;
  readonly wcagRatio?: number;
  readonly fontSizePx?: number;
  readonly fontWeight?: number;
  readonly lang?: ReportLang;
}

/** Converts 8-bit sRGB [0..255] to APCA 0.0.98G-4g screen luminance Y. */
export function srgbToApcaY(rgb: Rgb): number {
  const r = clamp(rgb[0], 0, 255) / 255;
  const g = clamp(rgb[1], 0, 255) / 255;
  const b = clamp(rgb[2], 0, 255) / 255;
  return (
    Math.pow(r, MAIN_TRC) * SR_CO +
    Math.pow(g, MAIN_TRC) * SG_CO +
    Math.pow(b, MAIN_TRC) * SB_CO
  );
}

function softClampBlack(y: number): number {
  if (y <= 0) return Math.pow(BLK_THRS, BLK_CLMP);
  return y > BLK_THRS ? y : y + Math.pow(BLK_THRS - y, BLK_CLMP);
}

/**
 * Computes signed APCA 0.0.98G-4g lightness contrast (Lc in roughly [-108, +106]).
 * Returns 0 when |bgY - txtY| < 0.0005 or |SAPC| < 0.1.
 */
export function apcaContrastLc(textRgb: Rgb, bgRgb: Rgb): number {
  const txtY = softClampBlack(srgbToApcaY(textRgb));
  const bgY = softClampBlack(srgbToApcaY(bgRgb));

  if (Math.abs(bgY - txtY) < DELTA_Y_MIN) {
    return 0;
  }

  if (bgY > txtY) {
    const sapc = (Math.pow(bgY, NORM_BG) - Math.pow(txtY, NORM_TXT)) * SCALE_BOW;
    if (sapc < LO_CLIP) return 0;
    return (sapc - LO_BOW_OFFSET) * 100;
  }

  const sapc = (Math.pow(bgY, REV_BG) - Math.pow(txtY, REV_TXT)) * SCALE_WOB;
  if (sapc > -LO_CLIP) return 0;
  return (sapc + LO_WOB_OFFSET) * 100;
}

/**
 * Conservative APCA Bronze-level minimum |Lc| lookup for informational reference.
 * Large or bold text requires lower |Lc| than small body copy.
 */
export function apcaRecommendedMinAbsLc(fontSizePx = 14, fontWeight = 400): number {
  const bold = fontWeight >= 700;
  if (fontSizePx >= 24 || (bold && fontSizePx >= 18.67)) return 45;
  if (fontSizePx >= 18 || (bold && fontSizePx >= 16)) return 60;
  return 75;
}

/**
 * Builds an experimental T1 informational `apca-readability` reference item
 * when |Lc| falls below the reference threshold, or returns `null` when adequate.
 * Never affects T0 gridScore, severity, or `--fail-on-finding` gate.
 */
export function buildApcaReadabilityReferenceItem(
  input: ApcaReferenceInput,
): ApcaReadabilityReferenceItem | null {
  if (!Number.isFinite(input.lc)) return null;
  const minAbsLc = apcaRecommendedMinAbsLc(input.fontSizePx, input.fontWeight);
  const absLc = Math.abs(input.lc);
  if (absLc >= minAbsLc) return null;

  const lang: ReportLang = input.lang === 'en' ? 'en' : 'zh';
  const roundedLc = round2(input.lc);
  const polarityZh = input.lc < 0 ? '暗底浅字' : '浅底深字';
  const polarityEn = input.lc < 0 ? 'light-on-dark' : 'dark-on-light';

  return {
    autoFix: false,
    affectsScore: false,
    affectsGate: false,
    id: 'apca-readability',
    level: 'info',
    basis: 'platform-recommendation',
    action: 'review',
    source: `APCA-W3 ${APCA_ALGORITHM_VERSION} (experimental readability reference, non-normative)`,
    message: pickLang(
      lang,
      `[实验参考] ${input.label} 的 APCA 感知对比度为 Lc ${roundedLc}（${polarityZh}），低于参考值 |Lc| >= ${minAbsLc}（不影响 T0 WCAG 判定）`,
      `[Experimental reference] ${input.label} measured APCA Lc ${roundedLc} (${polarityEn}), below reference |Lc| >= ${minAbsLc} (does not alter T0 WCAG result)`,
    ),
    atomIds: input.atomId ? [input.atomId] : [],
    limitations: ['experimental-apca-non-normative'],
    measured: {
      lc: roundedLc,
      ...(input.wcagRatio !== undefined && Number.isFinite(input.wcagRatio)
        ? { ratio: round2(input.wcagRatio) }
        : {}),
    },
  };
}
