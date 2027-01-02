import { deflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { analyzePillOpticalAlignment } from '../../../src/core/optical/analyze.js';
import {
  createPixelImage,
  cropPixelImage,
  decodePng,
  encodePng,
} from '../../../src/core/png-codec.js';
import type { VisualAtom } from '../../../src/core/types/atom.js';
import { drawSyntheticPill, fillRect, makePillAtom, makeRawChunk } from './_helpers.js';

describe('zero-dependency PNG codec', () => {
  it('round-trips RGBA images cleanly and clamps crop rectangles safely', () => {
    const img = createPixelImage(40, 30, [245, 247, 250, 255]);
    fillRect(img, 5, 6, 12, 10, [220, 38, 38, 255]);

    const encoded = encodePng(img);
    const decoded = decodePng(encoded);
    expect(decoded.width).toBe(40);
    expect(decoded.height).toBe(30);
    expect(decoded.data).toEqual(img.data);

    const cropped = cropPixelImage(decoded, { x: 5, y: 6, width: 12, height: 10 });
    expect(cropped.width).toBe(12);
    expect(cropped.height).toBe(10);
    expect(cropped.data[0]).toBe(220);
    expect(cropped.data[1]).toBe(38);
    expect(cropped.data[2]).toBe(38);
  });

  it('supports Grayscale and RGB tRNS transparency, rejects corrupt CRC, and blocks OOM PNG dimensions', () => {
    const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

    const ihdrGray = Buffer.from([0, 0, 0, 2, 0, 0, 0, 1, 8, 0, 0, 0, 0]);
    const trnsGray = Buffer.from([0, 42]);
    const idatGray = deflateSync(Buffer.from([0, 42, 200]));
    const grayPng = Buffer.concat([
      sig,
      makeRawChunk('IHDR', ihdrGray),
      makeRawChunk('tRNS', trnsGray),
      makeRawChunk('IDAT', idatGray),
      makeRawChunk('IEND', Buffer.alloc(0)),
    ]);
    const decodedGray = decodePng(grayPng);
    expect(decodedGray.data[3]).toBe(0);
    expect(decodedGray.data[7]).toBe(255);

    const ihdrRgb = Buffer.from([0, 0, 0, 2, 0, 0, 0, 1, 8, 2, 0, 0, 0]);
    const trnsRgb = Buffer.from([0, 10, 0, 20, 0, 30]);
    const idatRgb = deflateSync(Buffer.from([0, 10, 20, 30, 10, 20, 31]));
    const rgbPng = Buffer.concat([
      sig,
      makeRawChunk('IHDR', ihdrRgb),
      makeRawChunk('tRNS', trnsRgb),
      makeRawChunk('IDAT', idatRgb),
      makeRawChunk('IEND', Buffer.alloc(0)),
    ]);
    const decodedRgb = decodePng(rgbPng);
    expect(decodedRgb.data[3]).toBe(0);
    expect(decodedRgb.data[7]).toBe(255);

    const badCrcPng = Buffer.from(rgbPng);
    badCrcPng[badCrcPng.length - 1] ^= 0xff;
    expect(() => decodePng(badCrcPng)).toThrow(/CRC mismatch/i);

    expect(() => createPixelImage(10_000, 10_000)).toThrow(RangeError);
    const hugeIhdr = Buffer.alloc(13);
    hugeIhdr.writeUInt32BE(16_384, 0);
    hugeIhdr.writeUInt32BE(16_384, 4);
    hugeIhdr[8] = 8;
    hugeIhdr[9] = 6;
    const hugePng = Buffer.concat([
      sig,
      makeRawChunk('IHDR', hugeIhdr),
      makeRawChunk('IDAT', deflateSync(Buffer.from([0]))),
      makeRawChunk('IEND', Buffer.alloc(0)),
    ]);
    expect(() => decodePng(hugePng)).toThrow(RangeError);
  });
});

describe('pill optical vertical text spacing analyzer (Web / iOS / Android)', () => {
  it('detects uneven top/bottom ink gaps, refines expanded iOS 44pt hit-slop, separates icons, and protects descenders', () => {
    const scale = 2;
    const img = createPixelImage(390 * scale, 320 * scale, [255, 255, 255, 255]);

    drawSyntheticPill(img, scale, { left: 20, top: 20, width: 100, height: 28 }, { topGap: 7, bottomGap: 7 });
    const balancedAtom = makePillAtom('balanced', 20, 20, 100, 28, '全部商品');

    drawSyntheticPill(img, scale, { left: 140, top: 20, width: 100, height: 28 }, { topGap: 10, bottomGap: 4 });
    const shiftedDownAtom = makePillAtom('shifted-down', 140, 20, 100, 28, '热销推荐');

    drawSyntheticPill(img, scale, { left: 20, top: 89, width: 110, height: 26 }, { topGap: 3, bottomGap: 8 });
    const hitSlopAtom = makePillAtom('ios-hitslop', 20, 80, 110, 44, '立即抢购', 'reg-2');

    drawSyntheticPill(
      img,
      scale,
      { left: 150, top: 89, width: 120, height: 28 },
      { topGap: 10, bottomGap: 4 },
      { leadingIcon: true },
    );
    const iconPillAtom = makePillAtom('icon-pill', 150, 89, 120, 28, '收藏夹', 'reg-2');

    drawSyntheticPill(img, scale, { left: 20, top: 160, width: 100, height: 28 }, { topGap: 7.9, bottomGap: 6.1 });
    const descenderAtom = makePillAtom('descender', 20, 160, 100, 28, 'Apply', 'reg-3');

    const res = analyzePillOpticalAlignment(
      [balancedAtom, shiftedDownAtom, hitSlopAtom, iconPillAtom, descenderAtom],
      img,
      scale,
      'pt',
    );

    const asymFindings = res.findings.filter((f) => f.rule === 'pill-text-vertical-asymmetry');
    const flaggedIds = asymFindings.map((f) => f.subject.id);

    expect(flaggedIds).not.toContain('balanced');
    expect(flaggedIds).not.toContain('descender');
    expect(flaggedIds).toContain('shifted-down');
    expect(flaggedIds).toContain('ios-hitslop');
    expect(flaggedIds).toContain('icon-pill');

    const fDown = asymFindings.find((f) => f.subject.id === 'shifted-down');
    expect(fDown).toBeDefined();
    expect(fDown!.severity).toBe('error');
    expect(fDown!.opticalMetrics).toBeDefined();
    expect(fDown!.opticalMetrics!.topGap).toBeCloseTo(10, 0);
    expect(fDown!.opticalMetrics!.bottomGap).toBeCloseTo(4, 0);
    expect(fDown!.opticalMetrics!.asymmetry).toBeGreaterThanOrEqual(5.5);

    const fHit = asymFindings.find((f) => f.subject.id === 'ios-hitslop');
    expect(fHit).toBeDefined();
    expect(fHit!.opticalMetrics).toBeDefined();
    expect(fHit!.opticalMetrics!.pillRect.height).toBeCloseTo(26, 0);
    expect(fHit!.opticalMetrics!.asymmetry).toBeLessThanOrEqual(-4.5);
  });

  it('catches sibling pill vertical text padding drift across the same visual row', () => {
    const scale = 2;
    const img = createPixelImage(360 * scale, 120 * scale, [255, 255, 255, 255]);

    drawSyntheticPill(img, scale, { left: 20, top: 24, width: 90, height: 26 }, { topGap: 6, bottomGap: 6 });
    drawSyntheticPill(img, scale, { left: 124, top: 24, width: 90, height: 26 }, { topGap: 7.8, bottomGap: 5.8 });

    const a = makePillAtom('pill-a', 20, 24, 90, 26, '最新');
    const b = makePillAtom('pill-b', 124, 24, 90, 26, '最热');

    const res = analyzePillOpticalAlignment([a, b], img, scale, 'dp', {
      minAsymmetry: 3.0,
      groupDriftMin: 1.5,
    });

    const groupDrifts = res.findings.filter((f) => f.rule === 'pill-group-text-padding-drift');
    expect(groupDrifts).toHaveLength(1);
    expect(groupDrifts[0].subject.id).toBe('pill-b');
    expect(groupDrifts[0].anchor.id).toBe('pill-a');
  });

  it('detects pill horizontal asymmetry, icon-text misalignment, icon-text gap drift, pure-bordered field optical & inset drift, and pixel clipping', () => {
    const scale = 2;
    const img = createPixelImage(440 * scale, 420 * scale, [255, 255, 255, 255]);

    const drawCustomIconPill = (
      box: { left: number; top: number; width: number; height: number },
      cfg: {
        leftPad: number;
        rightPad: number;
        topGap: number;
        bottomGap: number;
        iconOffsetY?: number;
        iconGap?: number;
      },
    ) => {
      const pillBg: readonly [number, number, number, number] = [226, 238, 255, 255];
      const ink: readonly [number, number, number, number] = [15, 23, 42, 255];
      fillRect(img, box.left * scale, box.top * scale, box.width * scale, box.height * scale, pillBg);
      const iconSize = 10;
      const iconLeft = box.left + cfg.leftPad;
      const iconTop = box.top + (box.height - iconSize) / 2 + (cfg.iconOffsetY ?? 0);
      fillRect(img, iconLeft * scale, iconTop * scale, iconSize * scale, iconSize * scale, ink);

      const textLeft = iconLeft + iconSize + (cfg.iconGap ?? 6);
      const textRight = box.left + box.width - cfg.rightPad;
      const inkTop = box.top + cfg.topGap;
      const inkH = Math.max(2, box.height - cfg.topGap - cfg.bottomGap);
      const availW = Math.max(12, textRight - textLeft);
      const charCount = 4;
      const gap = 2;
      const charW = Math.max(2, (availW - gap * (charCount - 1)) / charCount);
      for (let i = 0; i < charCount; i++) {
        fillRect(img, (textLeft + i * (charW + gap)) * scale, inkTop * scale, charW * scale, inkH * scale, ink);
      }
    };

    const drawBorderedWhiteField = (
      box: { left: number; top: number; width: number; height: number },
      cfg: { textLeftInset: number; topGap: number; bottomGap: number; textW?: number },
    ) => {
      const border: readonly [number, number, number, number] = [148, 163, 184, 255];
      const white: readonly [number, number, number, number] = [255, 255, 255, 255];
      const ink: readonly [number, number, number, number] = [15, 23, 42, 255];
      fillRect(img, box.left * scale, box.top * scale, box.width * scale, box.height * scale, border);
      fillRect(img, (box.left + 1) * scale, (box.top + 1) * scale, (box.width - 2) * scale, (box.height - 2) * scale, white);
      const inkTop = box.top + cfg.topGap;
      const inkH = Math.max(2, box.height - cfg.topGap - cfg.bottomGap);
      const textW = cfg.textW ?? 80;
      const charCount = 5;
      const gap = 2;
      const charW = Math.max(3, (textW - gap * (charCount - 1)) / charCount);
      for (let i = 0; i < charCount; i++) {
        fillRect(img, (box.left + cfg.textLeftInset + i * (charW + gap)) * scale, inkTop * scale, charW * scale, inkH * scale, ink);
      }
    };

    drawSyntheticPill(img, scale, { left: 20, top: 20, width: 110, height: 28 }, { topGap: 8, bottomGap: 8, leftPad: 24, rightPad: 8 });
    const horizBad = makePillAtom('horiz-bad', 20, 20, 110, 28, '偏右胶囊', 'reg-h');

    drawCustomIconPill({ left: 150, top: 20, width: 110, height: 28 }, { leftPad: 12, rightPad: 12, topGap: 9, bottomGap: 9, iconOffsetY: 0, iconGap: 6 });
    const iconBalanced = makePillAtom('icon-ok-1', 150, 20, 110, 28, '收藏', 'reg-icon');

    drawCustomIconPill({ left: 280, top: 20, width: 110, height: 28 }, { leftPad: 12, rightPad: 12, topGap: 9, bottomGap: 9, iconOffsetY: -4, iconGap: 6 });
    const iconMisalign = makePillAtom('icon-misalign', 280, 20, 110, 28, '置顶', 'reg-icon');

    drawCustomIconPill({ left: 150, top: 64, width: 118, height: 28 }, { leftPad: 12, rightPad: 12, topGap: 9, bottomGap: 9, iconOffsetY: 0, iconGap: 14 });
    const iconWideGap = makePillAtom('icon-wide-gap', 150, 64, 118, 28, '分享', 'reg-icon');

    drawSyntheticPill(img, scale, { left: 20, top: 64, width: 110, height: 28 }, { topGap: 8, bottomGap: 8, leftPad: 14, rightPad: 0.5 });
    const clippedPill = makePillAtom('clipped-right', 20, 64, 110, 28, '超长文字裁切', 'reg-clip');

    drawBorderedWhiteField({ left: 20, top: 140, width: 240, height: 34 }, { textLeftInset: 12, topGap: 11, bottomGap: 11 });
    drawBorderedWhiteField({ left: 20, top: 190, width: 240, height: 34 }, { textLeftInset: 12, topGap: 16, bottomGap: 6 });
    drawBorderedWhiteField({ left: 20, top: 240, width: 240, height: 34 }, { textLeftInset: 20, topGap: 11, bottomGap: 11 });

    const makeFieldAtom = (id: string, top: number, label: string): VisualAtom => ({
      id,
      kind: 'control',
      subKind: 'field',
      tag: 'input',
      label: `input "${label}"`,
      text: label,
      selector: `#${id}`,
      regionId: 'reg-form',
      ancestorAtomIds: [],
      rect: { left: 20, top, right: 260, bottom: top + 34, width: 240, height: 34, midX: 140, midY: top + 17 },
    });

    const f1 = makeFieldAtom('field-1', 140, '姓名');
    const f2 = makeFieldAtom('field-2', 190, '手机号');
    const f3 = makeFieldAtom('field-3', 240, '联系地址');

    const res = analyzePillOpticalAlignment(
      [horizBad, iconBalanced, iconMisalign, iconWideGap, clippedPill, f1, f2, f3],
      img,
      scale,
      'px',
    );

    const hAsym = res.findings.filter((f) => f.rule === 'pill-text-horizontal-asymmetry');
    expect(hAsym.map((f) => f.subject.id)).toContain('horiz-bad');
    expect(hAsym.some((f) => f.subject.id === 'icon-ok-1')).toBe(false);
    expect(hAsym.some((f) => f.subject.id === 'clipped-right')).toBe(false);

    const iconMis = res.findings.filter((f) => f.rule === 'icon-text-misalign');
    expect(iconMis.map((f) => f.subject.id)).toContain('icon-misalign');
    expect(iconMis.some((f) => f.subject.id === 'icon-ok-1')).toBe(false);

    const iconGaps = res.findings.filter((f) => f.rule === 'icon-text-gap-drift');
    expect(iconGaps.map((f) => f.subject.id)).toContain('icon-wide-gap');

    const fieldV = res.findings.filter((f) => f.rule === 'field-text-optical-drift');
    expect(fieldV.map((f) => f.subject.id)).toEqual(['field-2']);

    const fieldInset = res.findings.filter((f) => f.rule === 'field-group-text-inset-drift');
    expect(fieldInset.map((f) => f.subject.id)).toEqual(['field-3']);

    const pixelClip = res.findings.filter((f) => f.rule === 'content-clipped-or-overflow');
    expect(pixelClip.map((f) => f.subject.id)).toContain('clipped-right');

    expect(() =>
      analyzePillOpticalAlignment([horizBad], img, scale, 'px', { minHorizAsymmetry: Number.NaN }),
    ).toThrow(RangeError);
    expect(() =>
      analyzePillOpticalAlignment([horizBad], img, scale, 'px', { minIconTextMisalign: -1 }),
    ).toThrow(RangeError);
  });
});
