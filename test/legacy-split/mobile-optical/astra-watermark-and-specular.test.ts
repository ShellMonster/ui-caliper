import { describe, expect, it } from 'vitest';
import { analyzePillOpticalAlignment } from '../../../src/core/optical/analyze.js';
import { createPixelImage } from '../../../src/core/png-codec.js';
import type { VisualAtom } from '../../../src/core/types/atom.js';
import { drawSyntheticPill, fillRect, makePillAtom } from './_helpers.js';

describe('Astra optical regressions: peak-adaptive watermark cancellation, mixed contrast, specular lip & DPR', () => {
  it('W1.2/W1.5/W2.3: peak-adaptive ink threshold cancels 7% diagonal watermarks, preserves TP4/TP10/TP11, exempts right-docked suffix icons, and skips inline non-surface menus', () => {
    const scale = 2;
    const img = createPixelImage(420 * scale, 300 * scale, [255, 255, 255, 255]);

    const drawWatermarkStripes = (left: number, top: number, width: number, height: number) => {
      const x0 = Math.round(left * scale);
      const y0 = Math.round(top * scale);
      const x1 = Math.round((left + width) * scale);
      const y1 = Math.round((top + height) * scale);
      for (let py = y0; py < y1; py++) {
        for (let px = x0; px < x1; px++) {
          if ((px + py) % 14 < 2) {
            const idx = (py * img.width + px) * 4;
            img.data[idx] = 237;
            img.data[idx + 1] = 237;
            img.data[idx + 2] = 237;
            img.data[idx + 3] = 255;
          }
        }
      }
    };

    fillRect(img, 20 * scale, 20 * scale, 160 * scale, 32 * scale, [217, 217, 217, 255]);
    fillRect(img, 21 * scale, 21 * scale, 158 * scale, 30 * scale, [255, 255, 255, 255]);
    drawWatermarkStripes(22, 22, 156, 28);
    for (let i = 0; i < 5; i++) {
      fillRect(img, (32 + i * 12) * scale, 30 * scale, 8 * scale, 12 * scale, [20, 20, 20, 255]);
    }
    const cleanWmField: VisualAtom = {
      ...makePillAtom('wm-field', 20, 20, 160, 32, '搜索关键词', 'reg-wm'),
      subKind: 'field',
      hasDistinctSurface: true,
    };

    fillRect(img, 200 * scale, 20 * scale, 160 * scale, 32 * scale, [217, 217, 217, 255]);
    fillRect(img, 201 * scale, 21 * scale, 158 * scale, 30 * scale, [255, 255, 255, 255]);
    drawWatermarkStripes(202, 22, 156, 28);
    for (let i = 0; i < 5; i++) {
      fillRect(img, (212 + i * 12) * scale, 34.5 * scale, 8 * scale, 12 * scale, [20, 20, 20, 255]);
    }
    const tp10Field: VisualAtom = {
      ...makePillAtom('tp10-field', 200, 20, 160, 32, '偏下输入', 'reg-wm'),
      subKind: 'field',
      hasDistinctSurface: true,
    };

    drawSyntheticPill(
      img,
      scale,
      { left: 20, top: 76, width: 74, height: 24 },
      { topGap: 6, bottomGap: 6, leftPad: 8, rightPad: 20 },
      { pillBg: [255, 241, 240, 255], inkColor: [180, 35, 24, 255] },
    );
    const tp4Pill: VisualAtom = {
      ...makePillAtom('tp4-pill', 20, 76, 74, 24, '已拒绝', 'reg-tp4'),
      hasDistinctSurface: true,
    };

    drawSyntheticPill(
      img,
      scale,
      { left: 120, top: 76, width: 56, height: 24 },
      { topGap: 6, bottomGap: 6, leftPad: 10, rightPad: 10 },
      { pillBg: [255, 255, 255, 255], inkColor: [255, 118, 118, 255] },
    );
    const tp11RedBtn: VisualAtom = {
      ...makePillAtom('tp11-red-btn', 120, 76, 56, 24, '删除', 'reg-tp11'),
      subKind: 'button',
      hasDistinctSurface: false,
    };

    const drawFieldWithRightArrow = (left: number, top: number, textChars: number) => {
      fillRect(img, left * scale, top * scale, 140 * scale, 32 * scale, [217, 217, 217, 255]);
      fillRect(img, (left + 1) * scale, (top + 1) * scale, 138 * scale, 30 * scale, [255, 255, 255, 255]);
      for (let i = 0; i < textChars; i++) {
        fillRect(img, (left + 12 + i * 10) * scale, (top + 10) * scale, 7 * scale, 12 * scale, [20, 20, 20, 255]);
      }
      fillRect(img, (left + 118) * scale, (top + 11) * scale, 10 * scale, 10 * scale, [60, 60, 60, 255]);
    };
    drawFieldWithRightArrow(20, 126, 4);
    drawFieldWithRightArrow(180, 126, 6);
    const suffixFieldA: VisualAtom = {
      ...makePillAtom('suf-field-a', 20, 126, 140, 32, '全部状态', 'reg-suf'),
      subKind: 'field',
      hasDistinctSurface: true,
      hasLeadingIcon: false,
      hasTrailingIcon: true,
    };
    const suffixFieldB: VisualAtom = {
      ...makePillAtom('suf-field-b', 180, 126, 140, 32, '全部渠道类型', 'reg-suf'),
      subKind: 'field',
      hasDistinctSurface: true,
      hasLeadingIcon: false,
      hasTrailingIcon: true,
    };

    const drawBtnWithLeftIcon = (left: number, top: number, iconGap: number) => {
      fillRect(img, left * scale, top * scale, 120 * scale, 32 * scale, [226, 238, 255, 255]);
      fillRect(img, (left + 14) * scale, (top + 11) * scale, 10 * scale, 10 * scale, [15, 23, 42, 255]);
      const textStart = left + 24 + iconGap;
      for (let i = 0; i < 4; i++) {
        fillRect(img, (textStart + i * 10) * scale, (top + 10) * scale, 7 * scale, 12 * scale, [15, 23, 42, 255]);
      }
    };
    drawBtnWithLeftIcon(20, 176, 6);
    drawBtnWithLeftIcon(160, 176, 14);
    const leadBtnA: VisualAtom = {
      ...makePillAtom('lead-btn-a', 20, 176, 120, 32, '导出', 'reg-lead'),
      subKind: 'button',
      hasDistinctSurface: true,
      hasLeadingIcon: true,
      hasTrailingIcon: false,
    };
    const leadBtnB: VisualAtom = {
      ...makePillAtom('lead-btn-b', 160, 176, 120, 32, '刷新', 'reg-lead'),
      subKind: 'button',
      hasDistinctSurface: true,
      hasLeadingIcon: true,
      hasTrailingIcon: false,
    };

    const inlineMenuCard: VisualAtom = {
      id: 'inline-menu-ul',
      kind: 'card',
      subKind: 'card',
      tag: 'ul',
      label: 'ul "子菜单"',
      selector: 'aside ul[role="menu"]',
      regionId: 'aside',
      ancestorAtomIds: [],
      hasDistinctSurface: false,
      inAsideContainer: true,
      rect: { left: 20, top: 224, right: 200, bottom: 294, width: 180, height: 70, midX: 110, midY: 259 },
    };

    const res = analyzePillOpticalAlignment(
      [
        cleanWmField,
        tp10Field,
        tp4Pill,
        tp11RedBtn,
        suffixFieldA,
        suffixFieldB,
        leadBtnA,
        leadBtnB,
        inlineMenuCard,
      ],
      img,
      scale,
      'px',
    );

    expect(res.findings.filter((f) => f.subject.id === 'wm-field')).toHaveLength(0);
    expect(res.findings.some((f) => f.rule === 'field-text-optical-drift' && f.subject.id === 'tp10-field')).toBe(true);
    expect(res.findings.some((f) => f.rule === 'pill-text-horizontal-asymmetry' && f.subject.id === 'tp4-pill')).toBe(true);
    expect(res.findings.some((f) => f.rule === 'low-contrast-text' && f.subject.id === 'tp11-red-btn')).toBe(true);
    expect(
      res.findings.filter(
        (f) => f.rule === 'icon-text-gap-drift' && (f.subject.id === 'suf-field-a' || f.subject.id === 'suf-field-b'),
      ),
    ).toHaveLength(0);
    expect(res.findings.some((f) => f.rule === 'icon-text-gap-drift' && f.subject.id === 'lead-btn-b')).toBe(true);
    expect(res.findings.some((f) => f.rule === 'surface-boundary-invisible' && f.subject.id === 'inline-menu-ul')).toBe(false);
  });

  it('M9 regression: dark icon + low-contrast text (dist ~40) still detects low-contrast-text and exact text geometry', () => {
    const scale = 2;
    const img = createPixelImage(360 * scale, 160 * scale, [255, 255, 255, 255]);

    fillRect(img, 20 * scale, 20 * scale, 140 * scale, 32 * scale, [217, 217, 217, 255]);
    fillRect(img, 21 * scale, 21 * scale, 138 * scale, 30 * scale, [255, 255, 255, 255]);
    fillRect(img, 30 * scale, 31 * scale, 10 * scale, 10 * scale, [20, 20, 20, 255]);
    for (let i = 0; i < 5; i++) {
      fillRect(img, (48 + i * 12) * scale, 30 * scale, 8 * scale, 12 * scale, [232, 232, 232, 255]);
    }
    const leadMixedBtn: VisualAtom = {
      ...makePillAtom('mixed-lead-btn', 20, 20, 140, 32, '低对比度按钮', 'reg-m9'),
      subKind: 'button',
      hasDistinctSurface: true,
      hasLeadingIcon: true,
      hasTrailingIcon: false,
    };

    fillRect(img, 180 * scale, 20 * scale, 140 * scale, 32 * scale, [217, 217, 217, 255]);
    fillRect(img, 181 * scale, 21 * scale, 138 * scale, 30 * scale, [255, 255, 255, 255]);
    for (let i = 0; i < 5; i++) {
      fillRect(img, (192 + i * 12) * scale, 30 * scale, 8 * scale, 12 * scale, [232, 232, 232, 255]);
    }
    fillRect(img, 298 * scale, 31 * scale, 10 * scale, 10 * scale, [20, 20, 20, 255]);
    const trailMixedField: VisualAtom = {
      ...makePillAtom('mixed-trail-field', 180, 20, 140, 32, '低对比度输入', 'reg-m9'),
      subKind: 'field',
      hasDistinctSurface: true,
      hasLeadingIcon: false,
      hasTrailingIcon: true,
    };

    const res = analyzePillOpticalAlignment([leadMixedBtn, trailMixedField], img, scale, 'px');
    const leadLow = res.findings.find(
      (f) => f.rule === 'low-contrast-text' && f.subject.id === 'mixed-lead-btn',
    );
    const trailLow = res.findings.find(
      (f) => f.rule === 'low-contrast-text' && f.subject.id === 'mixed-trail-field',
    );
    expect(leadLow).toBeDefined();
    expect(leadLow!.opticalMetrics).toBeDefined();
    expect(leadLow!.opticalMetrics!.contrastRatio).toBeLessThan(2);
    expect(leadLow!.opticalMetrics!.inkRect.left).toBeGreaterThanOrEqual(45);
    expect(leadLow!.opticalMetrics!.iconRect).toBeDefined();

    expect(trailLow).toBeDefined();
    expect(trailLow!.opticalMetrics).toBeDefined();
    expect(trailLow!.opticalMetrics!.contrastRatio).toBeLessThan(2);
    expect(trailLow!.opticalMetrics!.inkRect.right).toBeLessThanOrEqual(260);
    expect(trailLow!.opticalMetrics!.iconRect).toBeDefined();
  });

  it('ignores 1px decorative top specular lip (inset 0 1px 0) and floating corner badges while preserving genuine top clipping, low contrast, and off-center text', () => {
    const scale = 2;
    const img = createPixelImage(520 * scale, 220 * scale, [255, 255, 255, 255]);

    const indigo: readonly [number, number, number, number] = [79, 70, 229, 255];
    const specularLip: readonly [number, number, number, number] = [118, 111, 235, 255];
    const white: readonly [number, number, number, number] = [255, 255, 255, 255];
    const faintTextOnIndigo: readonly [number, number, number, number] = [112, 105, 234, 255];

    fillRect(img, 20 * scale, 20 * scale, 160 * scale, 32 * scale, indigo);
    fillRect(img, 21 * scale, 21 * scale, 158 * scale, 1 * scale, specularLip);
    for (let i = 0; i < 6; i++) {
      fillRect(img, (53 + i * 16) * scale, 30 * scale, 14 * scale, 12 * scale, white);
    }
    const specularBtn: VisualAtom = {
      ...makePillAtom('specular-primary', 20, 20, 160, 32, '保存邮箱配置', 'reg-spec'),
      subKind: 'button',
      hasDistinctSurface: true,
      borderRadiusPx: 6,
    };

    fillRect(img, 200 * scale, 20 * scale, 160 * scale, 32 * scale, indigo);
    for (let i = 0; i < 5; i++) {
      fillRect(img, (224 + i * 22) * scale, 20.5 * scale, 14 * scale, 12 * scale, white);
    }
    const genuinelyClippedBtn: VisualAtom = {
      ...makePillAtom('real-clipped-top', 200, 20, 160, 32, '撞顶按钮', 'reg-spec'),
      subKind: 'button',
      hasDistinctSurface: true,
      borderRadiusPx: 6,
    };

    fillRect(img, 20 * scale, 80 * scale, 160 * scale, 32 * scale, indigo);
    for (let i = 0; i < 5; i++) {
      fillRect(img, (44 + i * 22) * scale, 90 * scale, 14 * scale, 12 * scale, faintTextOnIndigo);
    }
    const realLowContrastBtn: VisualAtom = {
      ...makePillAtom('real-low-contrast', 20, 80, 160, 32, '低对比主按钮', 'reg-spec'),
      subKind: 'button',
      hasDistinctSurface: true,
      borderRadiusPx: 6,
    };

    fillRect(img, 200 * scale, 80 * scale, 100 * scale, 32 * scale, [241, 245, 249, 255]);
    for (let i = 0; i < 3; i++) {
      fillRect(img, (224 + i * 18) * scale, 90 * scale, 16 * scale, 12 * scale, [15, 23, 42, 255]);
    }
    fillRect(img, 288 * scale, 78 * scale, 14 * scale, 14 * scale, [220, 38, 38, 255]);
    const badgedCenteredBtn: VisualAtom = {
      ...makePillAtom('badged-centered', 200, 80, 100, 32, '提醒', 'reg-badge'),
      subKind: 'button',
      hasDistinctSurface: true,
      borderRadiusPx: 6,
      floatingBadgeRects: [
        { left: 288, top: 78, right: 302, bottom: 92, width: 14, height: 14, midX: 295, midY: 85 },
      ],
    };

    fillRect(img, 320 * scale, 80 * scale, 100 * scale, 32 * scale, [241, 245, 249, 255]);
    for (let i = 0; i < 3; i++) {
      fillRect(img, (326 + i * 18) * scale, 90 * scale, 16 * scale, 12 * scale, [15, 23, 42, 255]);
    }
    fillRect(img, 408 * scale, 78 * scale, 14 * scale, 14 * scale, [220, 38, 38, 255]);
    const badgedOffCenterBtn: VisualAtom = {
      ...makePillAtom('badged-offcenter', 320, 80, 100, 32, '提醒', 'reg-badge'),
      subKind: 'button',
      hasDistinctSurface: true,
      borderRadiusPx: 6,
      floatingBadgeRects: [
        { left: 408, top: 78, right: 422, bottom: 92, width: 14, height: 14, midX: 415, midY: 85 },
      ],
    };

    const res = analyzePillOpticalAlignment(
      [specularBtn, genuinelyClippedBtn, realLowContrastBtn, badgedCenteredBtn, badgedOffCenterBtn],
      img,
      scale,
      'px',
    );

    expect(res.findings.filter((f) => f.subject.id === 'specular-primary')).toHaveLength(0);
    const specMeas = res.measurements.find((m) => m.atom.id === 'specular-primary');
    expect(specMeas).toBeDefined();
    expect(specMeas!.metrics.topGap).toBeCloseTo(10, 0);
    expect(specMeas!.metrics.bottomGap).toBeCloseTo(10, 0);
    expect(specMeas!.metrics.contrastRatio).toBeGreaterThan(5.5);

    expect(res.findings.some((f) => f.subject.id === 'real-clipped-top' && f.rule === 'content-clipped-or-overflow')).toBe(true);
    expect(res.findings.some((f) => f.subject.id === 'real-low-contrast' && f.rule === 'low-contrast-text')).toBe(true);
    expect(res.findings.filter((f) => f.subject.id === 'badged-centered')).toHaveLength(0);
    expect(res.findings.some((f) => f.subject.id === 'badged-offcenter' && f.rule === 'pill-text-horizontal-asymmetry')).toBe(true);
  });

  it('handles 1x and 3x DPR specular-lip stripping without hiding rounded-corner edge clipping, and catches thin-stroke 11-12px low-contrast gray text across 1x/2x/3x DPR', () => {
    const indigo: readonly [number, number, number, number] = [79, 70, 229, 255];
    const specularLip: readonly [number, number, number, number] = [118, 111, 235, 255];
    const white: readonly [number, number, number, number] = [255, 255, 255, 255];
    const grayLowContrast: readonly [number, number, number, number] = [187, 187, 187, 255];
    const subtleBorder: readonly [number, number, number, number] = [226, 232, 240, 255];

    for (const scale of [1, 3]) {
      const img = createPixelImage(420 * scale, 120 * scale, [255, 255, 255, 255]);

      fillRect(img, 20 * scale, 20 * scale, 160 * scale, 32 * scale, indigo);
      fillRect(img, 21 * scale, 21 * scale, 158 * scale, 1 * scale, specularLip);
      for (let i = 0; i < 6; i++) {
        fillRect(img, (53 + i * 16) * scale, 30 * scale, 14 * scale, 12 * scale, white);
      }
      const specularBtn: VisualAtom = {
        ...makePillAtom(`spec-${scale}x`, 20, 20, 160, 32, '保存配置', `reg-${scale}`),
        subKind: 'button',
        hasDistinctSurface: true,
        borderRadiusPx: 6,
      };

      fillRect(img, 210 * scale, 20 * scale, 160 * scale, 32 * scale, indigo);
      fillRect(img, 211 * scale, 21 * scale, 158 * scale, 1 * scale, specularLip);
      for (let i = 0; i < 5; i++) {
        fillRect(img, (236 + i * 22) * scale, 21 * scale, 14 * scale, 14 * scale, white);
      }
      const clippedRoundedBtn: VisualAtom = {
        ...makePillAtom(`clipped-${scale}x`, 210, 20, 160, 32, '撞边文字', `reg-${scale}`),
        subKind: 'button',
        hasDistinctSurface: true,
        borderRadiusPx: 6,
      };

      const res = analyzePillOpticalAlignment([specularBtn, clippedRoundedBtn], img, scale, 'px');
      expect(res.findings.filter((f) => f.subject.id === `spec-${scale}x`)).toHaveLength(0);
      const specM = res.measurements.find((m) => m.atom.id === `spec-${scale}x`);
      expect(specM).toBeDefined();
      expect(specM!.metrics.contrastRatio).toBeGreaterThan(5.5);
      expect(Math.abs(specM!.metrics.topGap - specM!.metrics.bottomGap)).toBeLessThanOrEqual(1);
      expect(res.findings.some((f) => f.subject.id === `clipped-${scale}x` && f.rule === 'content-clipped-or-overflow')).toBe(true);
    }

    for (const scale of [1, 2, 3]) {
      const img = createPixelImage(220 * scale, 90 * scale, [248, 250, 252, 255]);
      fillRect(img, 20 * scale, 20 * scale, 140 * scale, 28 * scale, subtleBorder);
      fillRect(img, 21 * scale, 21 * scale, 138 * scale, 26 * scale, white);
      for (let i = 0; i < 6; i++) {
        const gx = 54 + i * 12;
        const gy = 29;
        fillRect(img, gx * scale, gy * scale, 1 * scale, 10 * scale, grayLowContrast);
        fillRect(img, (gx + 6) * scale, gy * scale, 1 * scale, 10 * scale, grayLowContrast);
        fillRect(img, gx * scale, (gy + 5) * scale, 7 * scale, 1 * scale, grayLowContrast);
      }
      const thinGrayBtn: VisualAtom = {
        ...makePillAtom(`thin-gray-${scale}x`, 20, 20, 140, 28, '浅灰细字', `reg-thin-${scale}`),
        subKind: 'button',
        hasDistinctSurface: true,
        borderRadiusPx: 6,
      };
      const res = analyzePillOpticalAlignment([thinGrayBtn], img, scale, 'px');
      const low = res.findings.find(
        (f) => f.subject.id === `thin-gray-${scale}x` && f.rule === 'low-contrast-text',
      );
      expect(low).toBeDefined();
      expect(low!.opticalMetrics).toBeDefined();
      expect(low!.opticalMetrics!.contrastRatio).toBeLessThan(2.5);
    }
  });
});
