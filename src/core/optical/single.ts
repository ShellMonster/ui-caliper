import { round2, wcagContrastRatio } from '../geometry.js';
import { pickLang } from '../i18n.js';
import type { VisualAtom } from '../types/atom.js';
import type { CoordUnit } from '../types/base.js';
import type { LayoutFinding, OpticalTextMetrics } from '../types/l0/finding.js';
import { LARGE_TEXT_CONTRAST, minimumContrastRatio } from './contrast-wcag.js';
import {
  classifyTextDescenders,
  extractRawText,
  isDecorativeSymbolOnly,
  type NormalizedPillOpticalOptions,
  type Rgb,
} from './primitives.js';

const CJK_CHAR_RE = /[\u4e00-\u9fff\u3400-\u4dbf\u3040-\u30ff\uac00-\ud7af]/;

/**
 * Verifies whether a thin-stroke small CJK text control's low pixel contrast is solely caused
 * by anti-aliasing blending against a verified uniform solid background.
 * Never bypasses gradients, noisy/photo backgrounds, mismatched CSS/pixel colors, or genuinely
 * low-contrast CSS color pairs.
 */
function isThinStrokeCjkAaVerifiedPass(
  atom: VisualAtom,
  rawAtomText: string,
  measuredFgRgb: Rgb | undefined,
  measuredBgRgb: Rgb | undefined,
  bgUniformSolid: boolean | undefined,
  minWcag: number,
): boolean {
  if (!bgUniformSolid || !atom.textColorRgb || !measuredFgRgb || !measuredBgRgb) return false;
  if ((atom.fontSizePx ?? 14) > 14 || (atom.fontWeight ?? 400) > 500) return false;
  if (!CJK_CHAR_RE.test(rawAtomText)) return false;
  if (wcagContrastRatio(atom.textColorRgb, measuredBgRgb) < minWcag) return false;

  const vr = atom.textColorRgb[0] - measuredBgRgb[0];
  const vg = atom.textColorRgb[1] - measuredBgRgb[1];
  const vb = atom.textColorRgb[2] - measuredBgRgb[2];
  const vLenSq = vr * vr + vg * vg + vb * vb;
  if (vLenSq < 400) return false;
  const ur = measuredFgRgb[0] - measuredBgRgb[0];
  const ug = measuredFgRgb[1] - measuredBgRgb[1];
  const ub = measuredFgRgb[2] - measuredBgRgb[2];
  const t = (ur * vr + ug * vg + ub * vb) / vLenSq;
  if (t < 0.22 || t > 1.08) return false;
  const tc = Math.max(0, Math.min(1, t));
  const projR = measuredBgRgb[0] + tc * vr;
  const projG = measuredBgRgb[1] + tc * vg;
  const projB = measuredBgRgb[2] + tc * vb;
  const perpDist = Math.hypot(
    measuredFgRgb[0] - projR,
    measuredFgRgb[1] - projG,
    measuredFgRgb[2] - projB,
  );
  return perpDist <= 28;
}

export interface SinglePillEvalContext {
  readonly atom: VisualAtom;
  readonly metrics: OpticalTextMetrics;
  readonly contrast?: { readonly raw: number; readonly reported: number };
  readonly measuredFgRgb?: Rgb;
  readonly measuredBgRgb?: Rgb;
  readonly bgUniformSolid?: boolean;
  readonly unit: CoordUnit;
  readonly opts: NormalizedPillOpticalOptions;
  readonly findings: LayoutFinding[];
  readonly contrastPassedAtomIds: string[];
  readonly asymmetricAtomIds: Set<string>;
  readonly clippedOverflowAtomIds: Set<string>;
}

/**
 * Evaluates all single-control optical rules for a measured atom:
 *  - pixel-side `content-clipped-or-overflow`
 *  - `low-contrast-text` (+ `contrastPassedAtomIds`)
 *  - `field-text-optical-drift` / `pill-text-vertical-asymmetry` / `pill-text-horizontal-asymmetry`
 *  - `icon-text-contact` & `icon-text-misalign`
 */
export function evaluateSinglePillFindings(ctx: SinglePillEvalContext): void {
  const {
    atom,
    metrics,
    contrast,
    measuredFgRgb,
    measuredBgRgb,
    bgUniformSolid,
    unit,
    opts,
    findings,
    contrastPassedAtomIds,
    asymmetricAtomIds,
    clippedOverflowAtomIds,
  } = ctx;
  const { lang } = opts;

  const isField = atom.subKind === 'field';
  const textDescInfo = classifyTextDescenders(extractRawText(atom));
  const hasVisibleWall =
    atom.hasDistinctSurface !== false &&
    metrics.hasPixelSurface !== false &&
    atom.isTranslucentOverMedia !== true &&
    atom.subKind !== 'nav-link' &&
    atom.isGraphicControl !== true;

  // -----------------------------------------------------------------------
  // Pixel-side Rule 8: `content-clipped-or-overflow`
  // -----------------------------------------------------------------------
  const hClippedRight =
    hasVisibleWall &&
    metrics.rightGap <= 1.2 &&
    metrics.leftGap >= 5 &&
    metrics.inkRect.width >= metrics.pillRect.width * 0.4;
  const hClippedLeft =
    hasVisibleWall &&
    metrics.leftGap <= 1.2 &&
    metrics.rightGap >= 5 &&
    metrics.inkRect.width >= metrics.pillRect.width * 0.4;
  const vClippedBottom =
    hasVisibleWall &&
    metrics.bottomGap <= 1.0 &&
    metrics.topGap >= 5 &&
    metrics.inkRect.height >= metrics.pillRect.height * 0.35;
  const vClippedTop =
    hasVisibleWall &&
    metrics.topGap <= 1.0 &&
    metrics.bottomGap >= 5 &&
    metrics.inkRect.height >= metrics.pillRect.height * 0.35;

  if (hClippedRight || hClippedLeft || vClippedBottom || vClippedTop) {
    clippedOverflowAtomIds.add(atom.id);
    const sideDesc = hClippedRight
      ? pickLang(
          lang,
          `右侧贴边裁切（右留白 ${metrics.rightGap}${unit} vs 左留白 ${metrics.leftGap}${unit}）`,
          `right edge flush/clipped (right gap ${metrics.rightGap}${unit} vs left gap ${metrics.leftGap}${unit})`,
        )
      : hClippedLeft
        ? pickLang(
            lang,
            `左侧贴边裁切（左留白 ${metrics.leftGap}${unit} vs 右留白 ${metrics.rightGap}${unit}）`,
            `left edge flush/clipped (left gap ${metrics.leftGap}${unit} vs right gap ${metrics.rightGap}${unit})`,
          )
        : vClippedBottom
          ? pickLang(
              lang,
              `底部贴边裁切（下留白 ${metrics.bottomGap}${unit} vs 上留白 ${metrics.topGap}${unit}）`,
              `bottom edge flush/clipped (bottom gap ${metrics.bottomGap}${unit} vs top gap ${metrics.topGap}${unit})`,
            )
          : pickLang(
              lang,
              `顶部贴边裁切（上留白 ${metrics.topGap}${unit} vs 下留白 ${metrics.bottomGap}${unit}）`,
              `top edge flush/clipped (top gap ${metrics.topGap}${unit} vs bottom gap ${metrics.bottomGap}${unit})`,
            );
    const minGap = hClippedRight
      ? metrics.rightGap
      : hClippedLeft
        ? metrics.leftGap
        : vClippedBottom
          ? metrics.bottomGap
          : metrics.topGap;
    findings.push({
      id: `OPT-${findings.length + 1}`,
      rule: 'content-clipped-or-overflow',
      axis: 'optical',
      severity: minGap <= 0.6 ? 'error' : 'warn',
      subject: atom,
      anchor: atom,
      deltaPx: round2(minGap),
      crossRegion: false,
      opticalMetrics: metrics,
      message: pickLang(
        lang,
        `${atom.label} 内部文字疑似被容器裁切或贴边溢出：${sideDesc}`,
        `Glyph ink clipped or flush against container wall in ${atom.label}: ${sideDesc}`,
      ),
    });
  }

  // -----------------------------------------------------------------------
  // P2: `low-contrast-text` (Real-pixel WCAG 2.2 contrast ratio check)
  // -----------------------------------------------------------------------
  const rawAtomText = extractRawText(atom);
  const hasVisibleTextForContrast =
    atom.isGraphicControl === true ||
    !(rawAtomText.length > 0 && isDecorativeSymbolOnly(rawAtomText));
  if (
    opts.checkContrast &&
    hasVisibleTextForContrast &&
    !atom.isPlaceholder &&
    !atom.isDisabled &&
    !atom.isBrandLogo &&
    !atom.isRatingBadge &&
    contrast &&
    contrast.raw > 1.05
  ) {
    const minWcag = minimumContrastRatio(atom, unit);
    if (contrast.raw >= minWcag) {
      contrastPassedAtomIds.push(atom.id);
    } else if (
      !isThinStrokeCjkAaVerifiedPass(
        atom,
        rawAtomText,
        measuredFgRgb,
        measuredBgRgb,
        bgUniformSolid,
        minWcag,
      )
    ) {
      findings.push({
        id: `OPT-${findings.length + 1}`,
        rule: 'low-contrast-text',
        axis: 'optical',
        severity: contrast.raw < LARGE_TEXT_CONTRAST ? 'error' : 'warn',
        subject: atom,
        anchor: atom,
        deltaPx: round2(contrast.reported - minWcag),
        crossRegion: false,
        opticalMetrics: metrics,
        message: pickLang(
          lang,
          `真实像素文字对比度不足：${atom.label} 实测 WCAG 对比度 ${metrics.contrastRatio}:1，低于 AA 标准 ${minWcag}:1`,
          `Low pixel text contrast: ${atom.label} measured WCAG ${metrics.contrastRatio}:1, below AA minimum ${minWcag}:1`,
        ),
      });
    }
  }

  // -----------------------------------------------------------------------
  // Vertical & horizontal optical checks: pills/buttons vs input fields
  // -----------------------------------------------------------------------
  const absAsym = Math.abs(metrics.asymmetry);
  const maxVGap = Math.max(metrics.topGap, metrics.bottomGap, 1);
  const vRatio = absAsym / maxVGap;

  if (isField && hasVisibleWall) {
    const allDescenderFieldExtra =
      textDescInfo.isAllDescenderShort && metrics.asymmetry > 0 && metrics.bottomGap >= 2
        ? Math.min(7.5, Math.max(4.0, (atom.fontSizePx ?? 14) * 0.45))
        : 0;
    const arabicFieldExtra = textDescInfo.hasArabicPersian && metrics.asymmetry > 0 ? 1.2 : 0;
    const fieldThreshold =
      (metrics.hasDescender ? opts.minFieldAsymmetryWithDescender : opts.minFieldAsymmetry) +
      Math.max(allDescenderFieldExtra, arabicFieldExtra);
    if (absAsym >= fieldThreshold && vRatio >= 0.35 && !clippedOverflowAtomIds.has(atom.id)) {
      const direction = metrics.asymmetry > 0 ? '偏下' : '偏上';
      const dirEn = metrics.asymmetry > 0 ? 'text sits low' : 'text sits high';
      findings.push({
        id: `OPT-${findings.length + 1}`,
        rule: 'field-text-optical-drift',
        axis: 'optical',
        severity: absAsym >= 5 ? 'error' : 'warn',
        subject: atom,
        anchor: atom,
        deltaPx: metrics.asymmetry,
        crossRegion: false,
        opticalMetrics: metrics,
        message: pickLang(
          lang,
          `输入框内文字视觉上下偏位：${atom.label} 上留白 ${metrics.topGap}${unit} vs 下留白 ${metrics.bottomGap}${unit}（差 ${round2(absAsym)}${unit}，文字${direction}）`,
          `Input field text vertical optical drift: ${atom.label} top ${metrics.topGap}${unit} vs bottom ${metrics.bottomGap}${unit} (Δ ${round2(absAsym)}${unit}, ${dirEn})`,
        ),
      });
    }
  } else if (!atom.isVerticalStackControl && hasVisibleWall) {
    const allDescenderPillExtra =
      textDescInfo.isAllDescenderShort && metrics.asymmetry > 0 && metrics.bottomGap >= 2
        ? Math.min(6.5, Math.max(3.5, (atom.fontSizePx ?? 14) * 0.4))
        : 0;
    const arabicPillExtra = textDescInfo.hasArabicPersian && metrics.asymmetry > 0 ? 1.2 : 0;
    const threshold =
      (metrics.hasDescender ? opts.minAsymmetryWithDescender : opts.minAsymmetry) +
      Math.max(allDescenderPillExtra, arabicPillExtra);
    const shortNumericBadge =
      atom.controlTag === 'pill' &&
      atom.text &&
      /^(?=.*[0-9])[a-z0-9.]{2,5}$/i.test(atom.text) &&
      Math.min(metrics.topGap, metrics.bottomGap) >= 3;
    const baseCentroidShift = metrics.hasDescender
      ? Math.max(1.25, threshold * 0.5)
      : Math.max(0.75, threshold * 0.45);
    const minCentroidShift = shortNumericBadge ? Math.max(baseCentroidShift, 1.5) : baseCentroidShift;
    const centroidConfirmed =
      metrics.inkCentroidOffsetY === undefined ||
      Math.abs(metrics.inkCentroidOffsetY) >= minCentroidShift;
    if (absAsym >= threshold && vRatio >= opts.minAsymmetryRatio && centroidConfirmed) {
      asymmetricAtomIds.add(atom.id);
      const direction = metrics.asymmetry > 0 ? '偏下' : '偏上';
      const dirEn = metrics.asymmetry > 0 ? 'text sits low' : 'text sits high';
      const severity: 'error' | 'warn' = absAsym >= 3.5 ? 'error' : 'warn';
      findings.push({
        id: `OPT-${findings.length + 1}`,
        rule: 'pill-text-vertical-asymmetry',
        axis: 'optical',
        severity,
        subject: atom,
        anchor: atom,
        deltaPx: metrics.asymmetry,
        crossRegion: false,
        opticalMetrics: metrics,
        message: pickLang(
          lang,
          `${atom.label} 胶囊内文字视觉上下间距不均：上留白 ${metrics.topGap}${unit} vs 下留白 ${metrics.bottomGap}${unit}（差 ${round2(absAsym)}${unit}，文字${direction}）`,
          `Pill ${atom.label} vertical optical ink asymmetry: top ${metrics.topGap}${unit} vs bottom ${metrics.bottomGap}${unit} (Δ ${round2(absAsym)}${unit}, ${dirEn})`,
        ),
      });
    }

    // Rule 4: `pill-text-horizontal-asymmetry`
    const isLeftAlignedRole =
      atom.isLeftAlignedContent !== false &&
      (atom.controlTag === 'option' ||
        atom.role === 'option' ||
        atom.role === 'menuitem' ||
        atom.role === 'menuitemradio' ||
        atom.role === 'menuitemcheckbox' ||
        atom.role === 'treeitem');
    const isLeftAlignedWideRowBtn =
      isLeftAlignedRole ||
      atom.isLeftAlignedContent === true ||
      (metrics.pillRect.width >= 180 &&
        metrics.rightGap > metrics.pillRect.width * 0.35 &&
        metrics.leftGap <= 24);
    if (!clippedOverflowAtomIds.has(atom.id) && !isLeftAlignedWideRowBtn && !atom.isRatingBadge) {
      const absH = Math.abs(metrics.horizontalAsymmetry);
      const maxHGap = Math.max(metrics.leftGap, metrics.rightGap, 1);
      const minHGap = Math.min(metrics.leftGap, metrics.rightGap);
      const hRatio = absH / maxHGap;
      const singleLeadingIcon =
        (atom.hasLeadingIcon === true && atom.hasTrailingIcon !== true) ||
        (atom.hasLeadingIcon === undefined &&
          atom.hasTrailingIcon === undefined &&
          metrics.iconPosition === 'left');
      const singleTrailingIcon =
        (atom.hasTrailingIcon === true && atom.hasLeadingIcon !== true) ||
        (atom.hasLeadingIcon === undefined &&
          atom.hasTrailingIcon === undefined &&
          metrics.iconPosition === 'right');
      const isIconSideOpticalCompensation =
        minHGap >= 5 &&
        ((singleLeadingIcon && metrics.horizontalAsymmetry < 0) ||
          (singleTrailingIcon && metrics.horizontalAsymmetry > 0));
      const effectiveMinHorizAsymmetry = isIconSideOpticalCompensation
        ? Math.max(opts.minHorizAsymmetry + 2.5, 5.5)
        : opts.minHorizAsymmetry;
      if (absH >= effectiveMinHorizAsymmetry && hRatio >= opts.minHorizAsymmetryRatio) {
        const direction = metrics.horizontalAsymmetry > 0 ? '偏右' : '偏左';
        const dirEn =
          metrics.horizontalAsymmetry > 0 ? 'content shifts right' : 'content shifts left';
        findings.push({
          id: `OPT-${findings.length + 1}`,
          rule: 'pill-text-horizontal-asymmetry',
          axis: 'optical',
          severity: absH >= 5 ? 'error' : 'warn',
          subject: atom,
          anchor: atom,
          deltaPx: metrics.horizontalAsymmetry,
          crossRegion: false,
          opticalMetrics: metrics,
          message: pickLang(
            lang,
            `${atom.label} 胶囊/按钮左右内边距不对称：左留白 ${metrics.leftGap}${unit} vs 右留白 ${metrics.rightGap}${unit}（差 ${round2(absH)}${unit}，整体内容${direction}）`,
            `Pill/button ${atom.label} horizontal optical asymmetry: left ${metrics.leftGap}${unit} vs right ${metrics.rightGap}${unit} (Δ ${round2(absH)}${unit}, ${dirEn})`,
          ),
        });
      }
    }
  }

  // Keep contact separate from group gap drift: fused runs are not spacing anchors.
  const rowGap = metrics.iconTextRowGap;
  if (rowGap !== undefined && rowGap <= 0) {
    findings.push({
      id: `OPT-${findings.length + 1}`,
      rule: 'icon-text-contact',
      axis: 'optical',
      severity: 'warn',
      subject: atom,
      anchor: atom,
      deltaPx: rowGap,
      crossRegion: false,
      opticalMetrics: metrics,
      message:
        rowGap < 0
          ? pickLang(
              lang,
              `${atom.label} 图标与文字墨迹疑似重叠约 ${-rowGap}${unit}`,
              `Likely icon and text ink overlap in ${atom.label} by about ${-rowGap}${unit}`,
            )
          : pickLang(
              lang,
              `${atom.label} 图标与文字墨迹紧贴，同一行未见空隙`,
              `Icon and text ink touch in ${atom.label} with no visible gap on the same row`,
            ),
    });
  }

  // Rule 5a: `icon-text-misalign`
  if (metrics.iconRect && metrics.iconTextMidYDelta !== undefined) {
    const absIconDelta = Math.abs(metrics.iconTextMidYDelta);
    const arabicIconExtra =
      textDescInfo.hasArabicPersian && metrics.iconTextMidYDelta > 0 ? 1.4 : 0;
    const iconThreshold =
      (metrics.hasDescender ? opts.minIconTextMisalignWithDescender : opts.minIconTextMisalign) +
      arabicIconExtra;
    if (absIconDelta >= iconThreshold) {
      const dir = metrics.iconTextMidYDelta > 0 ? '文字偏低' : '文字偏高';
      const dirEn = metrics.iconTextMidYDelta > 0 ? 'text sits lower' : 'text sits higher';
      findings.push({
        id: `OPT-${findings.length + 1}`,
        rule: 'icon-text-misalign',
        axis: 'optical',
        severity: absIconDelta >= 3.5 ? 'error' : 'warn',
        subject: atom,
        anchor: atom,
        deltaPx: metrics.iconTextMidYDelta,
        crossRegion: false,
        opticalMetrics: metrics,
        message: pickLang(
          lang,
          `图标与文字视觉中心未垂直对齐：${atom.label} 图标中心 ${metrics.iconRect.midY}${unit} vs 文字中心 ${metrics.inkRect.midY}${unit}（差 ${round2(absIconDelta)}${unit}，${dir}）`,
          `Icon and text optical centers misaligned in ${atom.label}: icon midY ${metrics.iconRect.midY}${unit} vs text midY ${metrics.inkRect.midY}${unit} (Δ ${round2(absIconDelta)}${unit}, ${dirEn})`,
        ),
      });
    }
  }
}
