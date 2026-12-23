import { existsSync, readFileSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { deflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { parseAndroidUiAutomatorXml } from '../src/adapters/android/extract.js';
import { loadAndroidDumpSnapshot } from '../src/adapters/android/offline.js';
import { captureIosDevice } from '../src/adapters/ios/drivers.js';
import { parseIosAccessibilityTree } from '../src/adapters/ios/extract.js';
import { loadIosDumpSnapshot } from '../src/adapters/ios/offline.js';
import { scanMobileTarget } from '../src/adapters/mobile.js';
import { handleMcpJsonRpc } from '../src/interfaces/mcp/handlers.js';
import { analyzeCaptureSnapshot } from '../src/runtime/node-pipeline.js';
import { drawRedlineOnPixelImage } from '../src/core/offscreen-redline.js';
import { analyzePillOpticalAlignment } from '../src/core/optical/analyze.js';
import { measurePillOpticalInImage } from '../src/core/optical/measure-pill.js';
import { writeScanReportFiles } from '../src/runtime/report-writer.js';
import {
  createPixelImage,
  cropPixelImage,
  decodePng,
  encodePng,
  type PixelImage,
} from '../src/core/png-codec.js';
import { analyzeRailGrid } from '../src/core/rails/analyze.js';
import { buildOverlayDto } from '../src/core/rails/overlay-dto.js';
import type { VisualAtom } from '../src/core/types/atom.js';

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

/**
 * Draws a crisp synthetic capsule pill (blue fill) with dark/white glyph blocks inside
 * at exact logical coordinates scaled by `scale`.
 */
function drawSyntheticPill(
  img: PixelImage,
  scale: number,
  pill: { left: number; top: number; width: number; height: number },
  textBlock: { topGap: number; bottomGap: number; leftPad?: number; rightPad?: number },
  opts: {
    pillBg?: readonly [number, number, number, number];
    inkColor?: readonly [number, number, number, number];
    leadingIcon?: boolean;
  } = {},
): void {
  const pillBg = opts.pillBg ?? [226, 238, 255, 255];
  const inkColor = opts.inkColor ?? [15, 23, 42, 255];
  const x = pill.left * scale;
  const y = pill.top * scale;
  const w = pill.width * scale;
  const h = pill.height * scale;
  fillRect(img, x, y, w, h, pillBg);

  const inkTop = (pill.top + textBlock.topGap) * scale;
  const inkBottom = (pill.top + pill.height - textBlock.bottomGap) * scale;
  const inkH = Math.max(2, inkBottom - inkTop);
  const leftPad = (textBlock.leftPad ?? 14) * scale;
  const rightPad = (textBlock.rightPad ?? 14) * scale;

  let textStartX = x + leftPad;
  if (opts.leadingIcon) {
    // Centered square icon on the left separated by a clear gap
    const iconSize = Math.round(10 * scale);
    const iconY = Math.round(y + (h - iconSize) / 2);
    fillRect(img, x + 8 * scale, iconY, iconSize, iconSize, inkColor);
    textStartX = x + 28 * scale;
  }

  // Draw 4 crisp character-like ink blocks (with 2pt letter spacing)
  const availW = Math.max(10 * scale, x + w - rightPad - textStartX);
  const charCount = 4;
  const gapPx = 2 * scale;
  const charW = Math.max(3 * scale, (availW - gapPx * (charCount - 1)) / charCount);
  for (let i = 0; i < charCount; i++) {
    fillRect(img, textStartX + i * (charW + gapPx), inkTop, charW, inkH, inkColor);
  }
}

function makePillAtom(
  id: string,
  left: number,
  top: number,
  width: number,
  height: number,
  text: string,
  regionId = 'reg-1',
): VisualAtom {
  return {
    id,
    kind: 'control',
    subKind: 'pill',
    tag: 'Chip',
    label: `Chip "${text}"`,
    text,
    selector: `Chip#${id}`,
    regionId,
    ancestorAtomIds: [],
    isPillCandidate: true,
    rect: {
      left,
      top,
      right: left + width,
      bottom: top + height,
      width,
      height,
      midX: left + width / 2,
      midY: top + height / 2,
    },
  };
}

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
});

describe('pill optical vertical text spacing analyzer (Web / iOS / Android)', () => {
  it('detects uneven top/bottom ink gaps, refines expanded iOS 44pt hit-slop, separates icons, and protects descenders', () => {
    const scale = 2;
    const img = createPixelImage(390 * scale, 320 * scale, [255, 255, 255, 255]);

    // 1. Balanced pill: topGap=7pt, bottomGap=7pt -> MUST NOT flag
    drawSyntheticPill(img, scale, { left: 20, top: 20, width: 100, height: 28 }, { topGap: 7, bottomGap: 7 });
    const balancedAtom = makePillAtom('balanced', 20, 20, 100, 28, '全部商品');

    // 2. Uneven pill (Android includeFontPadding style): topGap=10pt, bottomGap=4pt (diff +6pt) -> ERROR
    drawSyntheticPill(img, scale, { left: 140, top: 20, width: 100, height: 28 }, { topGap: 10, bottomGap: 4 });
    const shiftedDownAtom = makePillAtom('shifted-down', 140, 20, 100, 28, '热销推荐');

    // 3. Expanded iOS 44pt touch hit-slop wrapping a 26pt visual pill with text shifted UP (topGap=3pt, bottomGap=8pt)
    // AX frame is y=80..124 (44pt tall), visual pill sits at y=89..115 (26pt tall)
    drawSyntheticPill(img, scale, { left: 20, top: 89, width: 110, height: 26 }, { topGap: 3, bottomGap: 8 });
    const hitSlopAtom = makePillAtom('ios-hitslop', 20, 80, 110, 44, '立即抢购', 'reg-2');

    // 4. Pill with centered leading icon + shifted-down text -> icon separated, text shift caught!
    drawSyntheticPill(
      img,
      scale,
      { left: 150, top: 89, width: 120, height: 28 },
      { topGap: 10, bottomGap: 4 },
      { leadingIcon: true },
    );
    const iconPillAtom = makePillAtom('icon-pill', 150, 89, 120, 28, '收藏夹', 'reg-2');

    // 5. English text with descender ("Apply"): slight 1.8pt asymmetry stays within descender tolerance (2.5pt)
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

    const fDown = asymFindings.find((f) => f.subject.id === 'shifted-down')!;
    expect(fDown.severity).toBe('error');
    expect(fDown.opticalMetrics?.topGap).toBeCloseTo(10, 0);
    expect(fDown.opticalMetrics?.bottomGap).toBeCloseTo(4, 0);
    expect(fDown.opticalMetrics?.asymmetry).toBeGreaterThanOrEqual(5.5);

    const fHit = asymFindings.find((f) => f.subject.id === 'ios-hitslop')!;
    // Visual pill height must be refined to ~26pt, NOT the 44pt expanded AX hit box!
    expect(fHit.opticalMetrics?.pillRect.height).toBeCloseTo(26, 0);
    expect(fHit.opticalMetrics?.asymmetry).toBeLessThanOrEqual(-4.5);
  });

  it('catches sibling pill vertical text padding drift across the same visual row', () => {
    const scale = 2;
    const img = createPixelImage(360 * scale, 120 * scale, [255, 255, 255, 255]);

    // Pill A: top=6, bottom=6 (balanced)
    drawSyntheticPill(img, scale, { left: 20, top: 24, width: 90, height: 26 }, { topGap: 6, bottomGap: 6 });
    // Pill B: top=7.8, bottom=5.8 -> asymmetry 2.0, raise single threshold to 3.0 to isolate group drift rule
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
        fillRect(
          img,
          (textLeft + i * (charW + gap)) * scale,
          inkTop * scale,
          charW * scale,
          inkH * scale,
          ink,
        );
      }
    };

    const drawBorderedWhiteField = (
      box: { left: number; top: number; width: number; height: number },
      cfg: { textLeftInset: number; topGap: number; bottomGap: number; textW?: number },
    ) => {
      // Pure 1px gray border (#94a3b8) + white interior (#ffffff) on white page (#ffffff)
      const border: readonly [number, number, number, number] = [148, 163, 184, 255];
      const white: readonly [number, number, number, number] = [255, 255, 255, 255];
      const ink: readonly [number, number, number, number] = [15, 23, 42, 255];
      fillRect(img, box.left * scale, box.top * scale, box.width * scale, box.height * scale, border);
      fillRect(
        img,
        (box.left + 1) * scale,
        (box.top + 1) * scale,
        (box.width - 2) * scale,
        (box.height - 2) * scale,
        white,
      );
      const inkTop = box.top + cfg.topGap;
      const inkH = Math.max(2, box.height - cfg.topGap - cfg.bottomGap);
      const textW = cfg.textW ?? 80;
      const charCount = 5;
      const gap = 2;
      const charW = Math.max(3, (textW - gap * (charCount - 1)) / charCount);
      for (let i = 0; i < charCount; i++) {
        fillRect(
          img,
          (box.left + cfg.textLeftInset + i * (charW + gap)) * scale,
          inkTop * scale,
          charW * scale,
          inkH * scale,
          ink,
        );
      }
    };

    // 1. Rule 4: Horizontally asymmetric pill (leftPad=24, rightPad=8 -> diff +16)
    drawSyntheticPill(
      img,
      scale,
      { left: 20, top: 20, width: 110, height: 28 },
      { topGap: 8, bottomGap: 8, leftPad: 24, rightPad: 8 },
    );
    const horizBad = makePillAtom('horiz-bad', 20, 20, 110, 28, '偏右胶囊', 'reg-h');

    // 2. Rule 4 Negative Guard + Rule 5: Balanced pill with leading icon (overall left=12, right=12, icon centered!)
    drawCustomIconPill(
      { left: 150, top: 20, width: 110, height: 28 },
      { leftPad: 12, rightPad: 12, topGap: 9, bottomGap: 9, iconOffsetY: 0, iconGap: 6 },
    );
    const iconBalanced = makePillAtom('icon-ok-1', 150, 20, 110, 28, '收藏', 'reg-icon');

    // 3. Rule 5a: Icon shifted UP by 4pt relative to text -> icon-text-misalign
    drawCustomIconPill(
      { left: 280, top: 20, width: 110, height: 28 },
      { leftPad: 12, rightPad: 12, topGap: 9, bottomGap: 9, iconOffsetY: -4, iconGap: 6 },
    );
    const iconMisalign = makePillAtom('icon-misalign', 280, 20, 110, 28, '置顶', 'reg-icon');

    // 4. Rule 5b: Third icon pill in same region with wider icon-text gap (14pt vs 6pt median) -> icon-text-gap-drift
    drawCustomIconPill(
      { left: 150, top: 64, width: 118, height: 28 },
      { leftPad: 12, rightPad: 12, topGap: 9, bottomGap: 9, iconOffsetY: 0, iconGap: 14 },
    );
    const iconWideGap = makePillAtom('icon-wide-gap', 150, 64, 118, 28, '分享', 'reg-icon');

    // 5. Rule 8 (pixel-side): Text clipped against right wall (leftPad=14, rightPad=0.5)
    drawSyntheticPill(
      img,
      scale,
      { left: 20, top: 64, width: 110, height: 28 },
      { topGap: 8, bottomGap: 8, leftPad: 14, rightPad: 0.5 },
    );
    const clippedPill = makePillAtom('clipped-right', 20, 64, 110, 28, '超长文字裁切', 'reg-clip');

    // 6. Rule 6a & 6b: Three vertically stacked pure-bordered white input fields
    // Field 1: balanced (top=11, bot=11, inset=12)
    drawBorderedWhiteField({ left: 20, top: 140, width: 240, height: 34 }, { textLeftInset: 12, topGap: 11, bottomGap: 11 });
    // Field 2: balanced inset=12, vertically drifted text (top=16, bot=6 -> diff +10) -> field-text-optical-drift
    drawBorderedWhiteField({ left: 20, top: 190, width: 240, height: 34 }, { textLeftInset: 12, topGap: 16, bottomGap: 6 });
    // Field 3: outer left aligned at x=20, but inner text inset=20 (+8 vs median 12) -> field-group-text-inset-drift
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
      rect: {
        left: 20,
        top,
        right: 260,
        bottom: top + 34,
        width: 240,
        height: 34,
        midX: 140,
        midY: top + 17,
      },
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

    // Rule 4 checks
    const hAsym = res.findings.filter((f) => f.rule === 'pill-text-horizontal-asymmetry');
    expect(hAsym.map((f) => f.subject.id)).toContain('horiz-bad');
    expect(hAsym.some((f) => f.subject.id === 'icon-ok-1')).toBe(false);
    // Clipped pill must NOT be double-reported as horizontal asymmetry
    expect(hAsym.some((f) => f.subject.id === 'clipped-right')).toBe(false);

    // Rule 5 checks
    const iconMis = res.findings.filter((f) => f.rule === 'icon-text-misalign');
    expect(iconMis.map((f) => f.subject.id)).toContain('icon-misalign');
    expect(iconMis.some((f) => f.subject.id === 'icon-ok-1')).toBe(false);

    const iconGaps = res.findings.filter((f) => f.rule === 'icon-text-gap-drift');
    expect(iconGaps.map((f) => f.subject.id)).toContain('icon-wide-gap');

    // Rule 6 checks (pure-bordered white inputs!)
    const fieldV = res.findings.filter((f) => f.rule === 'field-text-optical-drift');
    expect(fieldV.map((f) => f.subject.id)).toEqual(['field-2']);

    const fieldInset = res.findings.filter((f) => f.rule === 'field-group-text-inset-drift');
    expect(fieldInset.map((f) => f.subject.id)).toEqual(['field-3']);

    // Rule 8 (pixel-side clipping)
    const pixelClip = res.findings.filter((f) => f.rule === 'content-clipped-or-overflow');
    expect(pixelClip.map((f) => f.subject.id)).toContain('clipped-right');

    // Validation: invalid PillOpticalOptions reject NaN/negative with RangeError
    expect(() =>
      analyzePillOpticalAlignment([horizBad], img, scale, 'px', { minHorizAsymmetry: Number.NaN }),
    ).toThrow(RangeError);
    expect(() =>
      analyzePillOpticalAlignment([horizBad], img, scale, 'px', { minIconTextMisalign: -1 }),
    ).toThrow(RangeError);
  });
});

describe('native Android UIAutomator adapter', () => {
  it('parses XML in physical px to logical dp, ignores systemui/invisible nodes, caps RecyclerView rows, and catches misalignments', () => {
    // 3x density (1080x2400px -> 360x800dp)
    const xml = `<?xml version='1.0' encoding='UTF-8' standalone='yes' ?>
<hierarchy rotation="0">
  <node index="0" package="com.android.systemui" class="android.widget.FrameLayout" bounds="[0,0][1080,90]" visible-to-user="true">
    <node index="0" package="com.android.systemui" class="android.widget.Button" text="Status" bounds="[30,15][180,75]" visible-to-user="true" />
  </node>
  <node index="1" package="com.example.shop" class="android.widget.FrameLayout" bounds="[0,0][1080,2400]" visible-to-user="true">
    <node index="0" package="com.example.shop" class="androidx.cardview.widget.CardView" resource-id="com.example.shop:id/filter_card" bounds="[48,180][1032,600]" visible-to-user="true">
      <node index="0" package="com.example.shop" class="android.widget.EditText" resource-id="com.example.shop:id/search_input" text="搜索" bounds="[96,240][696,360]" visible-to-user="true" />
      <node index="1" package="com.example.shop" class="android.widget.Button" resource-id="com.example.shop:id/search_btn" text="查询" bounds="[720,255][984,375]" clickable="true" visible-to-user="true" />
      <node index="2" package="com.example.shop" class="com.google.android.material.chip.Chip" resource-id="com.example.shop:id/chip_hot" text="热销" bounds="[96,420][336,504]" clickable="true" visible-to-user="true" />
      <node index="3" package="com.example.shop" class="android.widget.Button" text="隐藏按钮" bounds="[96,520][336,580]" visible-to-user="false" />
    </node>
    <node index="1" package="com.example.shop" class="androidx.recyclerview.widget.RecyclerView" bounds="[48,660][1032,2100]" visible-to-user="true">
      ${Array.from({ length: 30 }, (_, i) => `<node index="${i}" package="com.example.shop" class="android.widget.LinearLayout" bounds="[48,${660 + i * 120}][1032,${768 + i * 120}]" visible-to-user="true"><node index="0" package="com.example.shop" class="android.widget.Button" text="Item ${i}" bounds="[96,${678 + i * 120}][396,${750 + i * 120}]" clickable="true" visible-to-user="true" /></node>`).join('\n')}
    </node>
  </node>
</hierarchy>`;

    const parsed = parseAndroidUiAutomatorXml(xml, { density: 3, screenWidthPx: 1080, screenHeightPx: 2400 });
    expect(parsed.viewport).toEqual({ width: 360, height: 800 });
    expect(parsed.atoms.some((a) => a.label.includes('Status'))).toBe(false);
    expect(parsed.atoms.some((a) => a.label.includes('隐藏按钮'))).toBe(false);
    expect(parsed.stats.virtualItemsSampled).toBeLessThanOrEqual(20);

    const searchBtn = parsed.atoms.find((a) => a.selector.includes('search_btn'))!;
    expect(searchBtn.rect.top).toBe(85); // 255 / 3
    expect(searchBtn.rect.height).toBe(40); // 120 / 3

    const chip = parsed.atoms.find((a) => a.selector.includes('chip_hot'))!;
    expect(chip.subKind).toBe('pill');
    expect(chip.isPillCandidate).toBe(true);

    const analysis = analyzeRailGrid(parsed.atoms, parsed.viewport);
    expect(analysis.findings.some((f) => f.rule === 'y-rail-row-misalign')).toBe(true);
  });
});

describe('native iOS accessibility tree adapter (WDA JSON / WDA XML / idb JSON)', () => {
  it('parses WDA JSON, filters StatusBar/Keyboard, isolates NavigationBar/TabBar, and detects layout drift', () => {
    const wdaJson = {
      value: {
        type: 'XCUIElementTypeApplication',
        name: 'ShopApp',
        rect: { x: 0, y: 0, width: 393, height: 852 },
        isVisible: true,
        children: [
          {
            type: 'XCUIElementTypeStatusBar',
            rect: { x: 0, y: 0, width: 393, height: 54 },
            isVisible: true,
            children: [{ type: 'XCUIElementTypeButton', label: '9:41', rect: { x: 16, y: 12, width: 54, height: 24 }, isVisible: true }],
          },
          {
            type: 'XCUIElementTypeOther',
            rect: { x: 0, y: 54, width: 393, height: 700 },
            isVisible: true,
            children: [
              { type: 'XCUIElementTypeTextField', name: 'cityField', label: '城市', rect: { x: 16, y: 120, width: 240, height: 40 }, isVisible: true, isEnabled: true },
              { type: 'XCUIElementTypeButton', name: 'applyBtn', label: '套用', rect: { x: 268, y: 129, width: 109, height: 34 }, isVisible: true, isEnabled: true },
            ],
          },
          {
            type: 'XCUIElementTypeKeyboard',
            rect: { x: 0, y: 550, width: 393, height: 302 },
            isVisible: true,
            children: [{ type: 'XCUIElementTypeButton', label: 'A', rect: { x: 10, y: 560, width: 36, height: 42 }, isVisible: true }],
          },
        ],
      },
    };

    const parsed = parseIosAccessibilityTree(wdaJson);
    expect(parsed.viewport).toEqual({ width: 393, height: 852 });
    expect(parsed.atoms.some((a) => a.label.includes('9:41'))).toBe(false);
    expect(parsed.atoms.some((a) => a.label === 'Button "A"')).toBe(false);

    const analysis = analyzeRailGrid(parsed.atoms, parsed.viewport);
    const rules = analysis.findings.map((f) => f.rule);
    expect(rules).toContain('y-rail-row-misalign');
    expect(rules).toContain('row-height-inconsistent');
  });

  it('parses idb JSON array and WDA XML formats seamlessly', () => {
    const idbArray = [
      { type: 'Application', frame: { x: 0, y: 0, width: 390, height: 844 }, children: [] },
      { type: 'Button', AXUniqueId: 'pill_all', AXLabel: '全部', frame: { x: 16, y: 100, width: 72, height: 30 } },
      { type: 'Button', AXUniqueId: 'pill_vip', AXLabel: '会员', frame: { x: 96, y: 104, width: 72, height: 30 } },
    ];
    const fromIdb = parseIosAccessibilityTree(idbArray);
    expect(fromIdb.atoms).toHaveLength(2);
    expect(fromIdb.atoms[0].subKind).toBe('pill');
    expect(analyzeRailGrid(fromIdb.atoms, fromIdb.viewport).findings.some((f) => f.rule === 'y-rail-row-misalign')).toBe(true);

    const wdaXml = `<XCUIElementTypeApplication x="0" y="0" width="390" height="844" visible="true">
      <XCUIElementTypeTextField name="q" label="Search" x="16" y="80" width="220" height="36" visible="true" enabled="true" />
      <XCUIElementTypeButton name="go" label="Go" x="248" y="84" width="80" height="36" visible="true" enabled="true" />
    </XCUIElementTypeApplication>`;
    const fromXml = parseIosAccessibilityTree(wdaXml);
    expect(fromXml.atoms).toHaveLength(2);
    expect(analyzeRailGrid(fromXml.atoms, fromXml.viewport).findings.some((f) => f.rule === 'y-rail-row-misalign')).toBe(true);
  });
});

describe('end-to-end offline mobile pipeline + offscreen redline PNG + MCP', () => {
  it('runs Android offline dump through shared pipeline, renders redline/crop PNGs, HTML report, and MCP tool', async () => {
    const dir = await mkdtemp(resolve(tmpdir(), 'lrp-mobile-'));
    try {
      const density = 2;
      const img = createPixelImage(360 * density, 640 * density, [248, 250, 252, 255]);
      // Draw card + misaligned row + shifted pill text
      fillRect(img, 16 * density, 40 * density, 328 * density, 220 * density, [255, 255, 255, 255]);
      drawSyntheticPill(img, density, { left: 28, top: 64, width: 100, height: 28 }, { topGap: 10, bottomGap: 4 });
      drawSyntheticPill(img, density, { left: 140, top: 69, width: 100, height: 28 }, { topGap: 7, bottomGap: 7 });

      const shotPath = resolve(dir, 'android_screen.png');
      const xmlPath = resolve(dir, 'window_dump.xml');
      const outDir = resolve(dir, 'report-out');
      await writeFile(shotPath, encodePng(img));
      await writeFile(
        xmlPath,
        `<hierarchy><node package="com.demo" class="android.widget.FrameLayout" bounds="[0,0][720,1280]" visible-to-user="true">
          <node package="com.demo" class="androidx.cardview.widget.CardView" bounds="[32,80][688,520]" visible-to-user="true">
            <node package="com.demo" class="com.google.android.material.chip.Chip" resource-id="com.demo:id/chip_a" text="促销" bounds="[56,128][256,184]" clickable="true" visible-to-user="true" />
            <node package="com.demo" class="com.google.android.material.chip.Chip" resource-id="com.demo:id/chip_b" text="新品" bounds="[280,138][480,194]" clickable="true" visible-to-user="true" />
          </node>
        </node></hierarchy>`,
        'utf8',
      );

      const normalizedSnapshot = await loadAndroidDumpSnapshot({
        treePath: xmlPath,
        screenshotPath: shotPath,
        density,
      });
      const runtimeResult = await analyzeCaptureSnapshot(normalizedSnapshot, {
        outDir: resolve(dir, 'runtime-out'),
      });
      expect(runtimeResult.screenshotPath && existsSync(runtimeResult.screenshotPath)).toBe(true);
      expect(runtimeResult.crops && runtimeResult.crops.length).toBeGreaterThanOrEqual(1);

      const { results, reportJsonPath, reportHtmlPath } = await scanMobileTarget({
        platform: 'android',
        treePath: xmlPath,
        screenshotPath: shotPath,
        density,
        outDir,
      });

      expect(results).toHaveLength(1);
      const res = results[0];
      expect(res.platform).toBe('android');
      expect(res.unit).toBe('dp');

      const rules = res.analysis.findings.map((f) => f.rule);
      expect(rules).toContain('y-rail-row-misalign');
      expect(rules).toContain('pill-text-vertical-asymmetry');

      expect(res.screenshotPath && existsSync(res.screenshotPath)).toBe(true);
      expect(res.crops && res.crops.length).toBeGreaterThanOrEqual(1);
      // Verify rendered offscreen crop PNG is valid and contains vivid redline pixels (#dc2626)
      const cropBuf = readFileSync(res.crops![0].screenshotPath);
      const cropDecoded = decodePng(cropBuf);
      expect(cropDecoded.width).toBeGreaterThan(100);
      let hasRedPixel = false;
      for (let i = 0; i < cropDecoded.data.length; i += 4) {
        if (cropDecoded.data[i] === 220 && cropDecoded.data[i + 1] === 38 && cropDecoded.data[i + 2] === 38) {
          hasRedPixel = true;
          break;
        }
      }
      expect(hasRedPixel).toBe(true);

      expect(reportJsonPath && existsSync(reportJsonPath)).toBe(true);
      expect(reportHtmlPath && existsSync(reportHtmlPath)).toBe(true);
      const html = readFileSync(reportHtmlPath!, 'utf8');
      expect(html).toContain('>Android<');
      expect(html).toContain('optical: 上留白');

      // Verify MCP layout_probe_mobile_scan works end-to-end
      const list = await handleMcpJsonRpc({ jsonrpc: '2.0', id: 10, method: 'tools/list' });
      const toolNames = (list?.result as { tools: Array<{ name: string }> }).tools.map((t) => t.name);
      expect(toolNames).toContain('layout_probe_mobile_scan');

      const call = await handleMcpJsonRpc({
        jsonrpc: '2.0',
        id: 11,
        method: 'tools/call',
        params: {
          name: 'layout_probe_mobile_scan',
          arguments: {
            platform: 'android',
            treePath: xmlPath,
            screenshotPath: shotPath,
            density,
          },
        },
      });
      const text = (call?.result as { content: Array<{ text: string }> }).content[0].text;
      const parsedPayload = JSON.parse(text) as { views: Array<{ platform: string; findings: Array<{ rule: string }> }> };
      expect(parsedPayload.views[0].platform).toBe('android');
      expect(parsedPayload.views[0].findings.map((f) => f.rule)).toContain('pill-text-vertical-asymmetry');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

function crc32Raw(buf: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makeRawChunk(type: string, data: Buffer): Buffer {
  const chunk = Buffer.allocUnsafe(12 + data.length);
  chunk.writeUInt32BE(data.length, 0);
  chunk.write(type, 4, 4, 'ascii');
  data.copy(chunk, 8);
  chunk.writeUInt32BE(crc32Raw(chunk.subarray(4, 8 + data.length)), 8 + data.length);
  return chunk;
}

describe('security, validation & edge-case hardening (Astra review coverage)', () => {
  it('supports Grayscale and RGB tRNS transparency, rejects corrupt CRC, and blocks OOM PNG dimensions', () => {
    const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

    // 1. Grayscale (colorType=0, 8-bit) 2x1 PNG with tRNS gray=42 -> pixel 0 transparent, pixel 1 opaque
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

    // 2. RGB (colorType=2, 8-bit) 2x1 PNG with tRNS (10,20,30) -> pixel 0 transparent, pixel 1 opaque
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

    // 3. Corrupt CRC must throw
    const badCrcPng = Buffer.from(rgbPng);
    badCrcPng[badCrcPng.length - 1] ^= 0xff;
    expect(() => decodePng(badCrcPng)).toThrow(/CRC mismatch/i);

    // 4. OOM pixel count (> 40M pixels) rejected both in createPixelImage and decodePng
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

  it('rejects NaN, Infinity, and out-of-range viewport/scale/parse options across public entrypoints', async () => {
    expect(() => analyzeRailGrid([], { width: Number.NaN, height: 800 })).toThrow(RangeError);
    expect(() => analyzeRailGrid([], { width: 1280, height: -5 })).toThrow(RangeError);
    expect(() => parseAndroidUiAutomatorXml('<hierarchy/>', { density: Number.NaN })).toThrow(RangeError);
    expect(() => parseAndroidUiAutomatorXml('<hierarchy/>', { screenWidthPx: Number.NaN })).toThrow(RangeError);
    expect(() => parseIosAccessibilityTree([], { screenWidthPt: Number.NaN })).toThrow(RangeError);
    expect(() => parseIosAccessibilityTree([], { maxRowsPerList: Number.POSITIVE_INFINITY })).toThrow(RangeError);
    await expect(
      loadIosDumpSnapshot({ treePath: '/nonexistent.json', scaleFactor: Number.NaN }),
    ).rejects.toThrow(RangeError);

    const img = createPixelImage(40, 40, [255, 255, 255, 255]);
    const a = makePillAtom('p', 0, 0, 20, 20, 'OK');
    expect(() =>
      measurePillOpticalInImage(a, img, Number.NaN, 'px', { bgDiffThreshold: 16, inkDiffThreshold: 28 }),
    ).toThrow(RangeError);
  });

  it('handles deep Android Compose containers, single-quoted XML attrs, malformed closing tags, and deep nesting', () => {
    const composeXml = `<?xml version='1.0' encoding='UTF-8'?>
<hierarchy>
  <node package='com.compose.app' class='android.view.ViewGroup' bounds='[0,0][1080,2400]' visible-to-user='true'>
    <node package='com.compose.app' class='android.view.ViewGroup' clickable='true' bounds='[60,240][360,336]' visible-to-user='true'>
      <node package='com.compose.app' class='android.view.ViewGroup' bounds='[72,252][348,324]' visible-to-user='true'>
        <node package='com.compose.app' class='android.widget.TextView' text='深层胶囊' bounds='[90,264][330,312]' visible-to-user='true' />
      </node>
    </node>
  </node>
</hierarchy>`;
    const parsed = parseAndroidUiAutomatorXml(composeXml, { density: 3 });
    expect(parsed.atoms.some((a) => a.text === '深层胶囊' && a.isPillCandidate === true)).toBe(true);

    expect(() =>
      parseAndroidUiAutomatorXml(`<hierarchy><node bounds="[0,0][100,100]"></bad></hierarchy>`),
    ).toThrow(/Malformed Android XML/i);

    // 180-level deep nesting must not stack-overflow
    const deepXml = `<hierarchy>${'<node bounds="[0,0][300,300]" visible-to-user="true">'.repeat(180)}${'</node>'.repeat(180)}</hierarchy>`;
    expect(() => parseAndroidUiAutomatorXml(deepXml, { density: 1 })).not.toThrow();
  });

  it('uses idb screenshot on physical iOS devices without calling simctl, and preserves atoms if screenshot fails', async () => {
    const sampleIdbTree = JSON.stringify([
      { type: 'Application', frame: { x: 0, y: 0, width: 390, height: 844 }, children: [] },
      { type: 'Button', AXUniqueId: 'b1', AXLabel: '购买', frame: { x: 20, y: 120, width: 100, height: 36 } },
      { type: 'Button', AXUniqueId: 'b2', AXLabel: '加入', frame: { x: 132, y: 126, width: 100, height: 36 } },
    ]);

    let idbShotCalled = false;
    let simctlShotCalled = false;

    // Case 1: Physical device via idb succeeds with idb screenshot
    const imgBuf = encodePng(createPixelImage(780, 1688, [255, 255, 255, 255]));
    const snapOk = await captureIosDevice({
      udid: '00008120-PHYSICAL',
      driver: 'idb',
      _hooks: {
        fetchIdbTree: async () => sampleIdbTree,
        captureIdbScreenshot: async () => {
          idbShotCalled = true;
          return imgBuf;
        },
        captureSimctlScreenshot: async () => {
          simctlShotCalled = true;
          return imgBuf;
        },
        isSimulatorUdid: async () => false,
      },
    });
    expect(idbShotCalled).toBe(true);
    expect(simctlShotCalled).toBe(false);
    expect(snapOk.scaleFactor).toBe(2);
    expect(snapOk.atoms).toHaveLength(2);

    // Case 2: Physical device idb screenshot fails -> does NOT call simctl, preserves atoms & records error
    const snapPartial = await captureIosDevice({
      udid: '00008120-PHYSICAL',
      driver: 'idb',
      _hooks: {
        fetchIdbTree: async () => sampleIdbTree,
        captureIdbScreenshot: async () => {
          throw new Error('idb companion screenshot denied');
        },
        captureSimctlScreenshot: async () => {
          simctlShotCalled = true;
          return imgBuf;
        },
        isSimulatorUdid: async () => false,
      },
    });
    expect(simctlShotCalled).toBe(false);
    expect(snapPartial.rawScreenshotPng).toBeUndefined();
    expect(snapPartial.atoms).toHaveLength(2);
    expect(snapPartial.deviceInfo?.screenshotError).toContain('idb companion screenshot denied');
  });

  it('detects dark-mode pills, ignores viewport-clipped pills, handles Unicode badges safely, and reports report-write failures', async () => {
    const scale = 2;
    const img = createPixelImage(320 * scale, 240 * scale, [15, 23, 42, 255]); // dark mode background

    // Dark pill (#1e3a8a) with white text shifted down (top=10, bottom=4)
    drawSyntheticPill(
      img,
      scale,
      { left: 20, top: 20, width: 110, height: 28 },
      { topGap: 10, bottomGap: 4 },
      { pillBg: [30, 58, 138, 255], inkColor: [248, 250, 252, 255] },
    );
    const darkPill = makePillAtom('dark-pill', 20, 20, 110, 28, '深色胶囊');
    // Partially clipped pill hanging past bottom of viewport (230..258 > 240)
    const clippedPill = makePillAtom('clipped-pill', 20, 230, 110, 28, '半截胶囊');

    const res = analyzePillOpticalAlignment([darkPill, clippedPill], img, scale, 'pt');
    expect(res.findings.some((f) => f.subject.id === 'dark-pill')).toBe(true);
    expect(res.findings.some((f) => f.subject.id === 'clipped-pill')).toBe(false);

    // Offscreen redline with non-ASCII/emoji and narrow clip should truncate cleanly without throwing
    const fakeAnalysis = analyzeRailGrid([darkPill], { width: 320, height: 240 });
    const dto = buildOverlayDto(
      { ...fakeAnalysis, findings: res.findings },
      res.findings,
      'pt',
    );
    const painted = drawRedlineOnPixelImage(img, dto, {
      scaleFactor: scale,
      showGlobalRails: false,
      showHud: false,
      focusClip: { x: 10, y: 10, width: 140, height: 60 },
    });
    expect(painted.width).toBe(img.width);

    // Report persistence returns explicit errors when outDir is an existing regular file
    const dir = await mkdtemp(resolve(tmpdir(), 'lrp-err-'));
    try {
      const blockingFile = resolve(dir, 'not-a-dir');
      await writeFile(blockingFile, 'x', 'utf8');
      const writeRes = await writeScanReportFiles([], blockingFile);
      expect(writeRes.errors.length).toBeGreaterThan(0);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('W1.2/W1.5/W2.3: peak-adaptive ink threshold cancels 7% diagonal watermarks, preserves TP4/TP10/TP11, exempts right-docked suffix icons, and skips inline non-surface menus', () => {
    const scale = 2;
    const img = createPixelImage(420 * scale, 300 * scale, [255, 255, 255, 255]);

    // Helper: overlay 7% black diagonal watermark stripes (`rgb(237,237,237)`, rgbDist = 31.18 >= 28) across a box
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

    // 1. Clean centered white-bg field (160x32) with 1px border + centered dark text + 7% diagonal watermark -> 0 optical drift
    fillRect(img, 20 * scale, 20 * scale, 160 * scale, 32 * scale, [217, 217, 217, 255]);
    fillRect(img, 21 * scale, 21 * scale, 158 * scale, 30 * scale, [255, 255, 255, 255]);
    drawWatermarkStripes(22, 22, 156, 28);
    // Centered dark text: topGap=10, bottomGap=10 (height=12)
    for (let i = 0; i < 5; i++) {
      fillRect(img, (32 + i * 12) * scale, 30 * scale, 8 * scale, 12 * scale, [20, 20, 20, 255]);
    }
    const cleanWmField: VisualAtom = {
      ...makePillAtom('wm-field', 20, 20, 160, 32, '搜索关键词', 'reg-wm'),
      subKind: 'field',
      hasDistinctSurface: true,
    };

    // 2. TP10: Field with genuine downward vertical shift (topGap=14.5, bottomGap=5.5, asym=+9 > 4.5) under watermark -> MUST fire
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

    // 3. TP4: Status pill (74x24) with horizontal asymmetry (leftPad=8, rightPad=20) -> MUST fire pill-text-horizontal-asymmetry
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

    // 4. TP11: Low-contrast red danger text button (`rgb(255, 118, 118)` on white -> WCAG ~2.76:1) -> MUST fire low-contrast-text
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

    // 5. W1.5: Two fixed-width left-aligned fields with right-docked arrows (gaps 36px vs 56px) -> 0 icon-text-gap-drift;
    //    Two leading-icon buttons (gaps 6px vs 14px) -> MUST fire icon-text-gap-drift!
    const drawFieldWithRightArrow = (left: number, top: number, textChars: number) => {
      fillRect(img, left * scale, top * scale, 140 * scale, 32 * scale, [217, 217, 217, 255]);
      fillRect(img, (left + 1) * scale, (top + 1) * scale, 138 * scale, 30 * scale, [255, 255, 255, 255]);
      for (let i = 0; i < textChars; i++) {
        fillRect(img, (left + 12 + i * 10) * scale, (top + 10) * scale, 7 * scale, 12 * scale, [20, 20, 20, 255]);
      }
      // Right-docked suffix arrow 12px from right edge
      fillRect(img, (left + 118) * scale, (top + 11) * scale, 10 * scale, 10 * scale, [60, 60, 60, 255]);
    };
    drawFieldWithRightArrow(20, 126, 4); // right gap ~66px
    drawFieldWithRightArrow(180, 126, 6); // right gap ~46px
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

    // 6. W2.3: Inline menu card (`hasDistinctSurface: false`) on matching white bg -> 0 surface-boundary-invisible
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
    expect(
      res.findings.some((f) => f.rule === 'field-text-optical-drift' && f.subject.id === 'tp10-field'),
    ).toBe(true);
    expect(
      res.findings.some(
        (f) => f.rule === 'pill-text-horizontal-asymmetry' && f.subject.id === 'tp4-pill',
      ),
    ).toBe(true);
    expect(
      res.findings.some((f) => f.rule === 'low-contrast-text' && f.subject.id === 'tp11-red-btn'),
    ).toBe(true);
    expect(
      res.findings.filter(
        (f) =>
          f.rule === 'icon-text-gap-drift' &&
          (f.subject.id === 'suf-field-a' || f.subject.id === 'suf-field-b'),
      ),
    ).toHaveLength(0);
    expect(
      res.findings.some(
        (f) => f.rule === 'icon-text-gap-drift' && f.subject.id === 'lead-btn-b',
      ),
    ).toBe(true);
    expect(
      res.findings.some(
        (f) => f.rule === 'surface-boundary-invisible' && f.subject.id === 'inline-menu-ul',
      ),
    ).toBe(false);
  });

  it('M9 regression: dark icon + low-contrast text (dist ~40) still detects low-contrast-text and exact text geometry', () => {
    const scale = 2;
    const img = createPixelImage(360 * scale, 160 * scale, [255, 255, 255, 255]);

    // 1. Button (140x32) with dark leading icon [20,20,20] (dist ~407) + low-contrast gray text [232,232,232] (dist ~39.8, WCAG ~1.24:1)
    fillRect(img, 20 * scale, 20 * scale, 140 * scale, 32 * scale, [217, 217, 217, 255]);
    fillRect(img, 21 * scale, 21 * scale, 138 * scale, 30 * scale, [255, 255, 255, 255]);
    // Dark leading icon at x=30..40, y=31..41 (10x10)
    fillRect(img, 30 * scale, 31 * scale, 10 * scale, 10 * scale, [20, 20, 20, 255]);
    // Low-contrast text glyphs at x=48..108, y=30..42 (dist ~39.8 < global p95*0.28=60!)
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

    // 2. Field (140x32) with low-contrast text [232,232,232] + dark trailing icon [20,20,20]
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
    expect(leadLow?.opticalMetrics?.contrastRatio).toBeLessThan(2);
    // Exact geometry: text ink starts around x=48 (NOT collapsed onto dark icon x=30..40)
    expect(leadLow?.opticalMetrics?.inkRect.left).toBeGreaterThanOrEqual(45);
    expect(leadLow?.opticalMetrics?.iconRect).toBeDefined();

    expect(trailLow).toBeDefined();
    expect(trailLow?.opticalMetrics?.contrastRatio).toBeLessThan(2);
    expect(trailLow?.opticalMetrics?.inkRect.right).toBeLessThanOrEqual(260);
    expect(trailLow?.opticalMetrics?.iconRect).toBeDefined();
  });

  it('ignores 1px decorative top specular lip (inset 0 1px 0) and floating corner badges while preserving genuine top clipping, low contrast, and off-center text', () => {
    const scale = 2;
    const img = createPixelImage(520 * scale, 220 * scale, [255, 255, 255, 255]);

    const indigo: readonly [number, number, number, number] = [79, 70, 229, 255];
    const specularLip: readonly [number, number, number, number] = [118, 111, 235, 255]; // ~22% white over indigo (WCAG ~1.5:1)
    const white: readonly [number, number, number, number] = [255, 255, 255, 255];
    const faintTextOnIndigo: readonly [number, number, number, number] = [112, 105, 234, 255]; // genuinely low contrast ~1.4:1

    // 1. Positive (Specular Lip): 160x32 primary button with 1px inner top specular lip + centered white glyphs
    //    (Previously caused chained false positives: content-clipped-or-overflow, pill-text-vertical-asymmetry, and low-contrast-text 1.67:1)
    fillRect(img, 20 * scale, 20 * scale, 160 * scale, 32 * scale, indigo);
    // 1px specular lip at topGap = 1px (inside transparent 1px border) spanning full interior width
    fillRect(img, 21 * scale, 21 * scale, 158 * scale, 1 * scale, specularLip);
    // Centered white text glyphs (2px inter-char gap): width = 6*14 + 5*2 = 94 -> leftGap=33, rightGap=33, topGap=10, bottomGap=10
    for (let i = 0; i < 6; i++) {
      fillRect(img, (53 + i * 16) * scale, 30 * scale, 14 * scale, 12 * scale, white);
    }
    const specularBtn: VisualAtom = {
      ...makePillAtom('specular-primary', 20, 20, 160, 32, '保存邮箱配置', 'reg-spec'),
      subKind: 'button',
      hasDistinctSurface: true,
      borderRadiusPx: 6,
    };

    // 2. Negative A (Genuine Top Clipping): 160x32 button whose real white glyphs collide at topGap=0.5px (bottomGap=19.5px)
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

    // 3. Negative B (Genuine Low Contrast): 160x32 button with genuinely faint text across all glyph rows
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

    // 4. Positive (Floating Corner Badge): 100x32 button with centered text AND a red corner badge at top-right
    fillRect(img, 200 * scale, 80 * scale, 100 * scale, 32 * scale, [241, 245, 249, 255]);
    // Centered dark text (2px inter-char gap): width = 3*16 + 2*2 = 52 -> leftGap=24, rightGap=24, topGap=10, bottomGap=10
    for (let i = 0; i < 3; i++) {
      fillRect(img, (224 + i * 18) * scale, 90 * scale, 16 * scale, 12 * scale, [15, 23, 42, 255]);
    }
    // Red floating corner badge at top-right (288..302, 78..92)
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

    // 5. Negative C (Badged button whose actual text IS off-center left: leftGap=6 vs rightGap=42) -> MUST still flag!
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
      [
        specularBtn,
        genuinelyClippedBtn,
        realLowContrastBtn,
        badgedCenteredBtn,
        badgedOffCenterBtn,
      ],
      img,
      scale,
      'px',
    );

    // 1. Specular-lip primary button produces ZERO findings and accurate ~6.3+:1 contrast
    expect(res.findings.filter((f) => f.subject.id === 'specular-primary')).toHaveLength(0);
    const specMeas = res.measurements.find((m) => m.atom.id === 'specular-primary')!;
    expect(specMeas.metrics.topGap).toBeCloseTo(10, 0);
    expect(specMeas.metrics.bottomGap).toBeCloseTo(10, 0);
    expect(specMeas.metrics.contrastRatio).toBeGreaterThan(5.5);

    // 2. Genuine top-clipped text STILL triggers content-clipped-or-overflow + pill-text-vertical-asymmetry
    expect(
      res.findings.some(
        (f) => f.subject.id === 'real-clipped-top' && f.rule === 'content-clipped-or-overflow',
      ),
    ).toBe(true);

    // 3. Genuine low-contrast text STILL triggers low-contrast-text
    expect(
      res.findings.some(
        (f) => f.subject.id === 'real-low-contrast' && f.rule === 'low-contrast-text',
      ),
    ).toBe(true);

    // 4. Centered button with floating corner badge produces ZERO asymmetry findings
    expect(res.findings.filter((f) => f.subject.id === 'badged-centered')).toHaveLength(0);

    // 5. Off-center button with floating corner badge STILL catches pill-text-horizontal-asymmetry
    expect(
      res.findings.some(
        (f) =>
          f.subject.id === 'badged-offcenter' && f.rule === 'pill-text-horizontal-asymmetry',
      ),
    ).toBe(true);
  });

  it('handles 1x and 3x DPR specular-lip stripping without hiding rounded-corner edge clipping, and catches thin-stroke 11-12px low-contrast gray text across 1x/2x/3x DPR', () => {
    const indigo: readonly [number, number, number, number] = [79, 70, 229, 255];
    const specularLip: readonly [number, number, number, number] = [118, 111, 235, 255];
    const white: readonly [number, number, number, number] = [255, 255, 255, 255];
    const grayLowContrast: readonly [number, number, number, number] = [187, 187, 187, 255]; // #bbbbbb on #ffffff (~1.92:1)
    const subtleBorder: readonly [number, number, number, number] = [226, 232, 240, 255];

    for (const scale of [1, 3]) {
      const img = createPixelImage(420 * scale, 120 * scale, [255, 255, 255, 255]);

      // A. Positive: 160x32 rounded (r=6) primary button with 1px specular lip + centered white glyphs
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

      // B. Negative: 160x32 rounded (r=6) primary button with specular lip AND genuine glyph colliding top edge
      fillRect(img, 210 * scale, 20 * scale, 160 * scale, 32 * scale, indigo);
      fillRect(img, 211 * scale, 21 * scale, 158 * scale, 1 * scale, specularLip);
      // Tall/shifted white glyphs pushed up against the top rim (topGap = 1px, bottomGap = 17px)
      for (let i = 0; i < 5; i++) {
        fillRect(img, (236 + i * 22) * scale, 21 * scale, 14 * scale, 14 * scale, white);
      }
      const clippedRoundedBtn: VisualAtom = {
        ...makePillAtom(`clipped-${scale}x`, 210, 20, 160, 32, '撞边文字', `reg-${scale}`),
        subKind: 'button',
        hasDistinctSurface: true,
        borderRadiusPx: 6,
      };

      const res = analyzePillOpticalAlignment(
        [specularBtn, clippedRoundedBtn],
        img,
        scale,
        'px',
      );
      expect(res.findings.filter((f) => f.subject.id === `spec-${scale}x`)).toHaveLength(0);
      const specM = res.measurements.find((m) => m.atom.id === `spec-${scale}x`)!;
      expect(specM.metrics.contrastRatio).toBeGreaterThan(5.5);
      expect(Math.abs(specM.metrics.topGap - specM.metrics.bottomGap)).toBeLessThanOrEqual(1);

      expect(
        res.findings.some(
          (f) => f.subject.id === `clipped-${scale}x` && f.rule === 'content-clipped-or-overflow',
        ),
      ).toBe(true);
    }

    // C. Thin-stroke / small-font (11-12px, 1px stroke width) genuinely low-contrast #bbbbbb on #ffffff
    //    MUST trigger low-contrast-text across 1x, 2x, and 3x DPR!
    for (const scale of [1, 2, 3]) {
      const img = createPixelImage(220 * scale, 90 * scale, [248, 250, 252, 255]);
      // 140x28 white button with 1px subtle border
      fillRect(img, 20 * scale, 20 * scale, 140 * scale, 28 * scale, subtleBorder);
      fillRect(img, 21 * scale, 21 * scale, 138 * scale, 26 * scale, white);
      // Draw 6 thin 1px-stroke letter-like outlines ("H"-style stems + crossbar, 8x10 logical px) centered vertically
      for (let i = 0; i < 6; i++) {
        const gx = 54 + i * 12;
        const gy = 29;
        // Left & right 1px vertical stems + 1px horizontal crossbar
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
      expect(low!.opticalMetrics?.contrastRatio).toBeLessThan(2.5);
    }
  });
});
