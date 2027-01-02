import { describe, expect, it } from 'vitest';
import {
  analyzeAtomsAndOptical,
  createPixelImage,
  parseIosAccessibilityTree,
} from '../../../src/index.js';
import type { PixelImage } from '../../../src/index.js';

function fillRect(
  img: PixelImage,
  x: number,
  y: number,
  w: number,
  h: number,
  rgba: readonly [number, number, number, number],
): void {
  const x0 = Math.max(0, Math.round(x));
  const y0 = Math.max(0, Math.round(y));
  const x1 = Math.min(img.width, Math.round(x + w));
  const y1 = Math.min(img.height, Math.round(y + h));
  for (let py = y0; py < y1; py++) {
    for (let px = x0; px < x1; px++) {
      const idx = (py * img.width + px) * 4;
      img.data[idx] = rgba[0];
      img.data[idx + 1] = rgba[1];
      img.data[idx + 2] = rgba[2];
      img.data[idx + 3] = rgba[3];
    }
  }
}

function drawButtonWithTwoLines(
  img: PixelImage,
  scale: number,
  box: { left: number; top: number; width: number; height: number },
): void {
  fillRect(img, box.left * scale, box.top * scale, box.width * scale, box.height * scale, [37, 99, 235, 255]);
  for (let i = 0; i < 10; i++) {
    fillRect(img, (box.left + 20 + i * 24) * scale, (box.top + 8) * scale, 16 * scale, 16 * scale, [255, 255, 255, 255]);
  }
  for (let i = 0; i < 6; i++) {
    fillRect(img, (box.left + 20 + i * 24) * scale, (box.top + 38) * scale, 16 * scale, 16 * scale, [255, 255, 255, 255]);
  }
}

describe('iOS control recognition: iPhone 17 Dynamic Type, RTL & fullscreen Toolbar regressions', () => {
  it('reconstructs iPhone 17 (402x874pt @3x) 168pt Dynamic Type wrapped buttons: clean baseline vs +8pt drift and 10pt overlap', async () => {
    const buildTree = (fault: boolean) => ({
      value: {
        type: 'XCUIElementTypeWindow',
        rect: { x: 0, y: 0, width: 402, height: 874 },
        children: [
          {
            type: 'XCUIElementTypeButton',
            name: 'action_primary',
            label: 'Confirm multi-line large font action request',
            rect: { x: 16, y: 226.3, width: 370, height: 168.0 },
            children: [
              {
                type: 'XCUIElementTypeStaticText',
                label: 'Confirm multi-line large font action request',
                rect: { x: 30, y: 238.3, width: 342, height: 144.0 },
              },
            ],
          },
          {
            type: 'XCUIElementTypeButton',
            name: 'action_secondary',
            label: 'Export detailed accessibility layout summary',
            rect: fault
              ? { x: 24, y: 406.3, width: 362, height: 168.0 }
              : { x: 16, y: 406.3, width: 370, height: 168.0 },
            children: [
              {
                type: 'XCUIElementTypeStaticText',
                label: 'Export detailed accessibility layout summary',
                rect: fault
                  ? { x: 38, y: 418.3, width: 334, height: 144.0 }
                  : { x: 30, y: 418.3, width: 342, height: 144.0 },
              },
            ],
          },
          {
            type: 'XCUIElementTypeButton',
            name: 'action_tertiary',
            label: 'Review wrapped secondary confirmation step',
            rect: fault
              ? { x: 16, y: 564.3, width: 370, height: 168.0 }
              : { x: 16, y: 586.3, width: 370, height: 168.0 },
            children: [
              {
                type: 'XCUIElementTypeStaticText',
                label: 'Review wrapped secondary confirmation step',
                rect: fault
                  ? { x: 30, y: 576.3, width: 342, height: 144.0 }
                  : { x: 30, y: 598.3, width: 342, height: 144.0 },
              },
            ],
          },
        ],
      },
    });

    const cleanParsed = parseIosAccessibilityTree(buildTree(false));
    expect(cleanParsed.viewport).toEqual({ width: 402, height: 874 });
    expect(cleanParsed.atoms).toHaveLength(3);
    expect(cleanParsed.atoms.every((a) => a.kind === 'control' && a.subKind === 'button')).toBe(true);
    expect(cleanParsed.atoms.every((a) => a.isWrappedActionLink === true && a.isPillCandidate === undefined)).toBe(true);

    const cleanResult = analyzeAtomsAndOptical({ ...cleanParsed, platform: 'ios', unit: 'pt' });
    expect(cleanResult.findings.filter((f) => f.rule === 'x-rail-left-drift')).toEqual([]);
    expect(cleanResult.findings.filter((f) => f.rule === 'element-overlap')).toEqual([]);

    const faultParsed = parseIosAccessibilityTree(buildTree(true));
    expect(faultParsed.atoms).toHaveLength(3);
    const faultResult = analyzeAtomsAndOptical({ ...faultParsed, platform: 'ios', unit: 'pt' });

    expect(faultResult.findings.filter((f) => f.rule === 'x-rail-left-drift')).toMatchObject([
      {
        subject: { selector: 'Button#action_secondary' },
        deltaPx: 8,
      },
    ]);
    expect(faultResult.findings.filter((f) => f.rule === 'element-overlap')).toMatchObject([
      {
        deltaPx: 10,
        spacingMetrics: { unit: 'pt' },
      },
    ]);

    const scale = 3;
    const img = createPixelImage(402 * scale, 874 * scale, [255, 255, 255, 255]);
    drawButtonWithTwoLines(img, scale, { left: 16, top: 226.3, width: 370, height: 168.0 });
    const opticalResult = analyzeAtomsAndOptical({
      ...cleanParsed,
      decodedScreenshot: img,
      scaleFactor: scale,
      platform: 'ios',
      unit: 'pt',
    });
    expect(
      opticalResult.findings.filter((f) =>
        [
          'pill-text-vertical-asymmetry',
          'pill-text-horizontal-asymmetry',
          'pill-group-text-padding-drift',
        ].includes(f.rule),
      ),
    ).toEqual([]);
  });

  it('reconstructs iPhone 17 (402x874pt) 87.7pt RTL bilingual buttons and catches -6pt right-edge drift', () => {
    const buildRtlTree = (fault: boolean) => ({
      value: {
        type: 'XCUIElementTypeWindow',
        rect: { x: 0, y: 0, width: 402, height: 874 },
        children: [
          {
            type: 'XCUIElementTypeButton',
            name: 'rtl_act_primary',
            label: 'تأكيد الطلب — 确认提交双语长文本订单 Confirm',
            rect: { x: 50, y: 226.3, width: 336, height: 87.7 },
          },
          {
            type: 'XCUIElementTypeButton',
            name: 'rtl_act_secondary',
            label: 'تصدير التقرير — 导出中英文混合报表 Export',
            rect: fault
              ? { x: 68, y: 328.0, width: 312, height: 87.7 }
              : { x: 74, y: 328.0, width: 312, height: 87.7 },
          },
          {
            type: 'XCUIElementTypeTextField',
            name: 'rtl_input_address',
            label: '',
            value: 'عنوان الشحن / 收件地址',
            rect: { x: 74, y: 432.7, width: 312, height: 42.0 },
          },
          {
            type: 'XCUIElementTypeButton',
            name: 'rtl_act_more',
            label: 'المزيد',
            rect: { x: 16, y: 491.7, width: 96, height: 48.0 },
          },
        ],
      },
    });

    const cleanParsed = parseIosAccessibilityTree(buildRtlTree(false));
    expect(cleanParsed.atoms).toHaveLength(4);
    expect(cleanParsed.atoms[0].isWrappedActionLink).toBe(true);
    expect(cleanParsed.atoms[1].isWrappedActionLink).toBe(true);
    expect(cleanParsed.atoms[2].subKind).toBe('field');

    const cleanResult = analyzeAtomsAndOptical({ ...cleanParsed, platform: 'ios', unit: 'pt' });
    expect(cleanResult.findings.filter((f) => f.rule === 'x-rail-right-drift')).toEqual([]);

    const faultParsed = parseIosAccessibilityTree(buildRtlTree(true));
    const faultResult = analyzeAtomsAndOptical({ ...faultParsed, platform: 'ios', unit: 'pt' });
    const rightDrifts = faultResult.findings.filter((f) => f.rule === 'x-rail-right-drift');
    expect(rightDrifts).toMatchObject([
      {
        subject: { selector: 'Button#rtl_act_secondary' },
        deltaPx: -6,
      },
    ]);
  });

  it('reconstructs iPhone 17 (402x874pt) 47-char 284.7pt NavigationBar title and preserves full AX text while checking geometry', () => {
    const longTitle = 'Account Security & Billing Preferences Overview';
    expect(longTitle.length).toBe(47);

    const buildNavTree = (actionX: number) => ({
      value: {
        type: 'XCUIElementTypeWindow',
        rect: { x: 0, y: 0, width: 402, height: 874 },
        children: [
          {
            type: 'XCUIElementTypeNavigationBar',
            name: longTitle,
            rect: { x: 0, y: 54, width: 402, height: 44 },
            children: [
              {
                type: 'XCUIElementTypeStaticText',
                name: '',
                label: longTitle,
                rect: { x: 16.0, y: 73.7, width: 284.7, height: 20.7 },
              },
              {
                type: 'XCUIElementTypeButton',
                name: 'nav_trailing_btn',
                label: 'Done',
                rect: { x: actionX, y: 66.0, width: 65.3, height: 36.0 },
              },
            ],
          },
        ],
      },
    });

    const cleanParsed = parseIosAccessibilityTree(buildNavTree(316.7));
    expect(cleanParsed.atoms.map((a) => [a.kind, a.text, a.rect.width])).toEqual([
      ['heading', longTitle, 284.7],
      ['control', 'Done', 65.3],
    ]);
    expect(cleanParsed.atoms[0].text).toBe(longTitle);
    expect(cleanParsed.atoms[0].inCardHeader).toBe(true);
    expect(cleanParsed.atoms[0].inNavContainer).toBe(true);

    const cleanResult = analyzeAtomsAndOptical({ ...cleanParsed, platform: 'ios', unit: 'pt' });
    expect(cleanResult.findings.filter((f) => f.rule === 'element-overlap')).toEqual([]);

    const collidingParsed = parseIosAccessibilityTree(buildNavTree(290.7));
    const collidingResult = analyzeAtomsAndOptical({ ...collidingParsed, platform: 'ios', unit: 'pt' });
    expect(collidingResult.findings.filter((f) => f.rule === 'element-overlap')).toMatchObject([
      {
        deltaPx: 10,
        spacingMetrics: { unit: 'pt' },
      },
    ]);
  });

  it('prevents regressions on fullscreen iOS Toolbar containers, tall promotional/hero-image cards, and sparse-label tiles at 402x874pt', () => {
    const tree = {
      value: {
        type: 'XCUIElementTypeWindow',
        rect: { x: 0, y: 0, width: 402, height: 874 },
        children: [
          {
            type: 'XCUIElementTypeToolbar',
            rect: { x: 0, y: 0, width: 402, height: 874 },
            children: [
              {
                type: 'XCUIElementTypeStaticText',
                label: 'Ordinary body paragraph inside fullscreen toolbar wrapper',
                rect: { x: 16, y: 240, width: 370, height: 24 },
              },
              {
                type: 'XCUIElementTypeButton',
                name: 'floating_done',
                label: 'Done',
                rect: { x: 316.7, y: 66.0, width: 65.3, height: 36.0 },
              },
            ],
          },
          {
            type: 'XCUIElementTypeButton',
            name: 'promo_short_label',
            label: 'Summer Sale',
            rect: { x: 16, y: 280, width: 370, height: 168 },
          },
          {
            type: 'XCUIElementTypeButton',
            name: 'promo_hero_image',
            label: 'Explore new workspace templates and automation guides',
            rect: { x: 16, y: 460, width: 370, height: 168 },
            children: [
              {
                type: 'XCUIElementTypeImage',
                rect: { x: 24, y: 468, width: 120, height: 100 },
              },
              {
                type: 'XCUIElementTypeStaticText',
                label: 'Explore new workspace templates and automation guides',
                rect: { x: 156, y: 480, width: 220, height: 120 },
              },
            ],
          },
          {
            type: 'XCUIElementTypeButton',
            name: 'promo_caption_only',
            label: 'Confirm multi-line large font action request',
            rect: { x: 16, y: 640, width: 370, height: 168 },
            children: [
              {
                type: 'XCUIElementTypeStaticText',
                label: 'Confirm multi-line large font action request',
                rect: { x: 24, y: 760, width: 350, height: 28 },
              },
            ],
          },
          {
            type: 'XCUIElementTypeButton',
            name: 'giant_card_240',
            label: 'Confirm multi-line large font action request with extra explanation text spanning many words',
            rect: { x: 16, y: 600, width: 370, height: 240 },
          },
        ],
      },
    };

    const parsed = parseIosAccessibilityTree(tree);
    expect(parsed.atoms.map((a) => [a.kind, a.selector, a.inNavContainer])).toEqual([
      ['control', 'Button#floating_done', undefined],
    ]);
  });
});
