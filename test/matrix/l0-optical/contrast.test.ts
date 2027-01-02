import { describe, expect, it } from 'vitest';
import { parseAndroidUiAutomatorXml } from '../../../src/adapters/android/extract.js';
import { parseIosAccessibilityTree } from '../../../src/adapters/ios/extract.js';
import { adaptMacOSCaptureResponse } from '../../../src/adapters/macos/mapper/snapshot.js';
import { runOpticalV2 } from '../../../src/core/optical/v2/run.js';
import { analyzeAtomsAndOptical } from '../../../src/core/pipeline.js';
import { analyzeCaptureSnapshot } from '../../../src/runtime/node-pipeline.js';
import {
  box,
  expectOpticalEvaluated,
  independentWcagContrast,
  makeControlAtom,
  makeDocContext,
  makeMacNode,
  PixelCanvas,
  type RgbTuple,
  unwrapMacSnapshot,
  wrapMacCapture,
} from './_helpers.js';

const PAGE_BG: RgbTuple = [226, 232, 240];
const WHITE_PILL_BG: RgbTuple = [245, 245, 245];
const PURE_WHITE: RgbTuple = [255, 255, 255];
const BORDER_GRAY: RgbTuple = [180, 188, 198];

// Independent WCAG 2.1 verification of exact knife-edge RGB pairs:
// On [245, 245, 245]:
//   [112, 113, 112] -> 4.4952:1 (raw < 4.5, naive round2 === 4.50 -> MUST fail and report 4.49!)
//   [111, 113, 115] -> 4.4947:1 (raw < 4.5 -> MUST fail and report 4.49!)
//   [111, 113, 113] -> 4.5042:1 (raw >= 4.5 -> MUST pass!)
// On [255, 255, 255]:
//   [135, 135, 135] -> 3.5924:1 (passes large text >= 3:1, fails normal text < 4.5:1)
//   [149, 149, 149] -> 2.9953:1 (raw < 3.0 -> MUST fail large text and report 2.99, never 3!)
//   [148, 149, 149] -> 3.0034:1 (raw >= 3.0 -> MUST pass large text!)
const FAIL_4495_ON_245: RgbTuple = [112, 113, 112];
const FAIL_4494_ON_245: RgbTuple = [111, 113, 115];
const PASS_4504_ON_245: RgbTuple = [111, 113, 113];
const MID_359_ON_255: RgbTuple = [135, 135, 135];
const FAIL_2995_ON_255: RgbTuple = [149, 149, 149];
const PASS_3003_ON_255: RgbTuple = [148, 149, 149];

function runSinglePillContrast(params: {
  readonly id: string;
  readonly fg: RgbTuple;
  readonly bg: RgbTuple;
  readonly fontSizePx: number;
  readonly fontWeight: number;
  readonly platform?: 'web' | 'android' | 'ios' | 'macos';
  readonly unit?: 'px' | 'dp' | 'pt';
  readonly scale?: number;
  readonly border?: RgbTuple;
}) {
  const scale = params.scale ?? 2;
  const canvas = new PixelCanvas(420, 220, scale, PAGE_BG);
  const rect = box(32, 32, 140, 36);
  canvas.fillRoundedRect(
    rect.left,
    rect.top,
    rect.width,
    rect.height,
    8,
    params.bg,
    params.border ? { color: params.border, width: 1 } : undefined,
  );
  canvas.drawTextBand(rect.left + 20, rect.top + 11, 100, 14, params.fg);

  const atom = makeControlAtom(params.id, rect, {
    text: 'Submit Action',
    fontSizePx: params.fontSizePx,
    fontWeight: params.fontWeight,
  });

  return analyzeAtomsAndOptical({
    atoms: [atom],
    viewport: { width: 420, height: 220 },
    platform: params.platform ?? 'web',
    unit: params.unit ?? 'px',
    scaleFactor: scale,
    decodedScreenshot: canvas.image,
    stats: { probedOpticalAtomIds: [atom.id] },
    lang: 'en',
  });
}

describe('L0 Optical Matrix — low-contrast-text', () => {
  it('verifies unrounded WCAG 2.1 knife-edge 4.494/4.495 (fails without rounding up to 4.50) vs 4.504 (passes)', () => {
    expect(independentWcagContrast(FAIL_4494_ON_245, WHITE_PILL_BG)).toBeLessThan(4.5);
    expect(independentWcagContrast(FAIL_4494_ON_245, WHITE_PILL_BG)).toBeGreaterThan(4.49);
    expect(independentWcagContrast(FAIL_4495_ON_245, WHITE_PILL_BG)).toBeLessThan(4.5);
    expect(independentWcagContrast(FAIL_4495_ON_245, WHITE_PILL_BG)).toBeGreaterThan(4.495);
    expect(independentWcagContrast(PASS_4504_ON_245, WHITE_PILL_BG)).toBeGreaterThan(4.5);

    const fail4494 = runSinglePillContrast({
      id: 'btn-4494',
      fg: FAIL_4494_ON_245,
      bg: WHITE_PILL_BG,
      fontSizePx: 14,
      fontWeight: 400,
    });
    expectOpticalEvaluated(fail4494, 1);
    const f4494 = fail4494.findings.filter((f) => f.rule === 'low-contrast-text');
    expect(f4494).toHaveLength(1);
    expect(f4494[0].subject.id).toBe('btn-4494');
    expect(f4494[0].severity).toBe('warn');
    expect(f4494[0].opticalMetrics?.contrastRatio).toBe(4.49);
    expect(f4494[0].deltaPx).toBe(-0.01);
    expect(fail4494.coverage?.optical.contrastPassedAtomIds).toEqual([]);

    // 4.4952 would naively round to 4.50; must still fail and clamp display to 4.49
    const fail4495 = runSinglePillContrast({
      id: 'btn-4495',
      fg: FAIL_4495_ON_245,
      bg: WHITE_PILL_BG,
      fontSizePx: 14,
      fontWeight: 400,
    });
    expectOpticalEvaluated(fail4495, 1);
    const f4495 = fail4495.findings.filter((f) => f.rule === 'low-contrast-text');
    expect(f4495).toHaveLength(1);
    expect(f4495[0].opticalMetrics?.contrastRatio).toBe(4.49);
    expect(f4495[0].message).toContain('measured WCAG 4.49:1');
    expect(f4495[0].message).not.toContain('measured WCAG 4.5');
    expect(fail4495.coverage?.optical.contrastPassedAtomIds).toEqual([]);

    const pass4504 = runSinglePillContrast({
      id: 'btn-4504',
      fg: PASS_4504_ON_245,
      bg: WHITE_PILL_BG,
      fontSizePx: 14,
      fontWeight: 400,
    });
    expectOpticalEvaluated(pass4504, 1);
    expect(pass4504.findings.filter((f) => f.rule === 'low-contrast-text')).toHaveLength(0);
    expect(pass4504.coverage?.optical.contrastPassedAtomIds).toEqual(['btn-4504']);
  });

  it('enforces exact large-text conversion thresholds on Web (23.9/24.0@400, 18.60/18.67@700) and Native (17.9/18.0@400, 13.9/14.0@700)', () => {
    expect(independentWcagContrast(MID_359_ON_255, PURE_WHITE)).toBeGreaterThan(3.5);
    expect(independentWcagContrast(MID_359_ON_255, PURE_WHITE)).toBeLessThan(4.5);

    const cases: ReadonlyArray<{
      readonly id: string;
      readonly platform: 'web' | 'android' | 'ios' | 'macos';
      readonly unit: 'px' | 'dp' | 'pt';
      readonly fontSizePx: number;
      readonly fontWeight: number;
      readonly shouldFail: boolean;
    }> = [
      { id: 'web-reg-below', platform: 'web', unit: 'px', fontSizePx: 23.9, fontWeight: 400, shouldFail: true },
      { id: 'web-reg-at', platform: 'web', unit: 'px', fontSizePx: 24.0, fontWeight: 400, shouldFail: false },
      { id: 'web-bold-below', platform: 'web', unit: 'px', fontSizePx: 18.6, fontWeight: 700, shouldFail: true },
      { id: 'web-bold-at', platform: 'web', unit: 'px', fontSizePx: 18.67, fontWeight: 700, shouldFail: false },
      { id: 'and-reg-below', platform: 'android', unit: 'dp', fontSizePx: 17.9, fontWeight: 400, shouldFail: true },
      { id: 'and-reg-at', platform: 'android', unit: 'dp', fontSizePx: 18.0, fontWeight: 400, shouldFail: false },
      { id: 'ios-bold-below', platform: 'ios', unit: 'pt', fontSizePx: 13.9, fontWeight: 700, shouldFail: true },
      { id: 'ios-bold-at', platform: 'ios', unit: 'pt', fontSizePx: 14.0, fontWeight: 700, shouldFail: false },
      { id: 'mac-bold-below', platform: 'macos', unit: 'pt', fontSizePx: 13.9, fontWeight: 700, shouldFail: true },
      { id: 'mac-bold-at', platform: 'macos', unit: 'pt', fontSizePx: 14.0, fontWeight: 700, shouldFail: false },
    ];

    for (const c of cases) {
      const res = runSinglePillContrast({
        id: c.id,
        fg: MID_359_ON_255,
        bg: PURE_WHITE,
        border: BORDER_GRAY,
        fontSizePx: c.fontSizePx,
        fontWeight: c.fontWeight,
        platform: c.platform,
        unit: c.unit,
      });
      expectOpticalEvaluated(res, 1);
      const contrastFindings = res.findings.filter((f) => f.rule === 'low-contrast-text');
      expect(contrastFindings).toHaveLength(c.shouldFail ? 1 : 0);
      expect(res.coverage?.optical.contrastPassedAtomIds).toEqual(c.shouldFail ? [] : [c.id]);
    }

    // Large text 3.00:1 unrounded knife-edge (2.995 fails with error & displays 2.99, 3.003 passes)
    const largeFail = runSinglePillContrast({
      id: 'large-2995',
      fg: FAIL_2995_ON_255,
      bg: PURE_WHITE,
      border: BORDER_GRAY,
      fontSizePx: 24,
      fontWeight: 400,
    });
    expectOpticalEvaluated(largeFail, 1);
    const lf = largeFail.findings.filter((f) => f.rule === 'low-contrast-text');
    expect(lf).toHaveLength(1);
    expect(lf[0].severity).toBe('error');
    expect(lf[0].opticalMetrics?.contrastRatio).toBe(2.99);

    const largePass = runSinglePillContrast({
      id: 'large-3003',
      fg: PASS_3003_ON_255,
      bg: PURE_WHITE,
      border: BORDER_GRAY,
      fontSizePx: 24,
      fontWeight: 400,
    });
    expectOpticalEvaluated(largePass, 1);
    expect(largePass.findings.filter((f) => f.rule === 'low-contrast-text')).toHaveLength(0);
    expect(largePass.coverage?.optical.contrastPassedAtomIds).toEqual(['large-3003']);
  });

  it('refuses contrastPassedAtomIds when foreground color consensus across horizontal bins is < 2/3 (5/8 bins)', () => {
    const canvas = new PixelCanvas(420, 220, 2, PAGE_BG);
    const rect = box(32, 32, 160, 36);
    canvas.fillRoundedRect(rect.left, rect.top, rect.width, rect.height, 8, PURE_WHITE, {
      color: BORDER_GRAY,
      width: 1,
    });

    // 8 discrete 6px strokes with 6px gaps (span 90px, 2 bins per stroke -> 10 dark bins + 6 bright bins = 10/16 = 5/8 < 2/3)
    const darkPassing: RgbTuple = [24, 28, 36];
    const brightBlue: RgbTuple = [0, 175, 255];
    expect(independentWcagContrast(darkPassing, PURE_WHITE)).toBeGreaterThan(12);
    expect(independentWcagContrast(brightBlue, PURE_WHITE)).toBeLessThan(3);

    for (let seg = 0; seg < 8; seg++) {
      const segColor = seg < 5 ? darkPassing : brightBlue;
      canvas.fillRect(rect.left + 35 + seg * 12, rect.top + 11, 6, 14, segColor);
    }

    const mixedAtom = makeControlAtom('mixed-5-of-8', rect, { text: 'Status Badge' });
    const mixedRes = analyzeAtomsAndOptical({
      atoms: [mixedAtom],
      viewport: { width: 420, height: 220 },
      platform: 'web',
      unit: 'px',
      scaleFactor: 2,
      decodedScreenshot: canvas.image,
      stats: { probedOpticalAtomIds: ['mixed-5-of-8'] },
      lang: 'en',
    });
    expectOpticalEvaluated(mixedRes, 1);
    // Consensus < 2/3 AND max peak passes -> MUST NOT fabricate contrastPassedAtomIds!
    expect(mixedRes.coverage?.optical.contrastPassedAtomIds).toEqual([]);
    expect(mixedRes.findings.filter((f) => f.rule === 'low-contrast-text')).toHaveLength(0);

    // When consensus < 2/3 AND ALL peaks fail (< 4.5:1), must still report low-contrast-text conservatively
    const failCanvas = new PixelCanvas(420, 220, 2, PAGE_BG);
    failCanvas.fillRoundedRect(rect.left, rect.top, rect.width, rect.height, 8, PURE_WHITE, {
      color: BORDER_GRAY,
      width: 1,
    });
    const weakWarm: RgbTuple = [205, 130, 110];
    const weakCool: RgbTuple = [120, 175, 220];
    expect(independentWcagContrast(weakWarm, PURE_WHITE)).toBeLessThan(3);
    expect(independentWcagContrast(weakCool, PURE_WHITE)).toBeLessThan(3);
    for (let seg = 0; seg < 8; seg++) {
      failCanvas.fillRect(rect.left + 24 + seg * 14, rect.top + 11, 14, 14, seg < 5 ? weakWarm : weakCool);
    }
    const allFailRes = analyzeAtomsAndOptical({
      atoms: [makeControlAtom('mixed-all-fail', rect, { text: 'Weak Multi' })],
      viewport: { width: 420, height: 220 },
      platform: 'web',
      unit: 'px',
      scaleFactor: 2,
      decodedScreenshot: failCanvas.image,
      stats: { probedOpticalAtomIds: ['mixed-all-fail'] },
      lang: 'en',
    });
    expectOpticalEvaluated(allFailRes, 1);
    const allFailFindings = allFailRes.findings.filter((f) => f.rule === 'low-contrast-text');
    expect(allFailFindings).toHaveLength(1);
    expect(allFailFindings[0].subject.id).toBe('mixed-all-fail');
    expect(allFailRes.coverage?.optical.contrastPassedAtomIds).toEqual([]);
  });

  it('prevents Halo Lc=0 false positives on enclosed counter glyphs (O/8/0) under Optical v2', () => {
    const canvas = new PixelCanvas(420, 220, 2, PAGE_BG);
    const rect = box(32, 32, 160, 40);
    canvas.fillRoundedRect(rect.left, rect.top, rect.width, rect.height, 8, PURE_WHITE, {
      color: BORDER_GRAY,
      width: 1,
    });
    // Render crisp high-contrast hollow glyphs ("O80O80") with pure white counters inside dark rings
    const inkDark: RgbTuple = [18, 24, 38];
    canvas.drawHollowGlyphRow(rect.left + 22, rect.top + 11, 6, 16, 18, 4, 3, inkDark, PURE_WHITE, true);

    const atom = makeControlAtom('btn-hollow-o80', rect, { text: 'O80O80', fontSizePx: 16 });
    const baseRes = analyzeAtomsAndOptical({
      atoms: [atom],
      viewport: { width: 420, height: 220 },
      platform: 'web',
      unit: 'px',
      scaleFactor: 2,
      decodedScreenshot: canvas.image,
      opticalV2: true,
      stats: { probedOpticalAtomIds: [atom.id] },
      lang: 'en',
    });
    expectOpticalEvaluated(baseRes, 1);
    expect(baseRes.findings.filter((f) => f.rule === 'low-contrast-text')).toHaveLength(0);
    expect(baseRes.coverage?.optical.contrastPassedAtomIds).toEqual(['btn-hollow-o80']);

    // Verify Optical v2 Halo + APCA enrichment directly: enclosed counters must NOT produce Lc=0 or ratio ~1
    const ctx = makeDocContext(420, 220, 2);
    const v2 = runOpticalV2({
      context: ctx,
      screenshot: canvas.image,
      baseMeasurements: [
        {
          atom,
          metrics: {
            pillRect: rect,
            inkRect: box(rect.left + 22, rect.top + 11, 116, 18),
            topGap: 11,
            bottomGap: 11,
            asymmetry: 0,
            leftGap: 22,
            rightGap: 22,
            horizontalAsymmetry: 0,
            textLeftInset: 22,
            hasDescender: false,
            contrastRatio: 15.1,
            unit: 'px',
          },
          measuredFgRgb: inkDark,
          measuredBgRgb: PURE_WHITE,
        },
      ],
      options: { lang: 'en', unit: 'px', scaleFactor: 2, enableApca: true, enableHalo: true },
    });
    expect(v2.enrichedMeasurements).toHaveLength(1);
    expect(Math.abs(v2.enrichedMeasurements[0].metrics.apcaLc ?? 0)).toBeGreaterThan(80);
    expect(v2.enrichedMeasurements[0].metrics.haloContrastRatio ?? 0).toBeGreaterThan(10);
  });

  it('catches low-contrast gradient scrim patches and evaluates dark-mode polarity accurately', () => {
    // 1. Gradient scrim: pale gray patch behind pale gray text inside a bordered white button -> TP
    const gradCanvas = new PixelCanvas(420, 220, 2, PAGE_BG);
    const r1 = box(24, 32, 160, 40);
    gradCanvas.fillRoundedRect(r1.left, r1.top, r1.width, r1.height, 8, PURE_WHITE, {
      color: BORDER_GRAY,
      width: 1,
    });
    gradCanvas.fillLinearGradientH(r1.left + 18, r1.top + 8, 124, 24, [215, 222, 232], [202, 212, 226]);
    const paleText: RgbTuple = [155, 162, 172];
    gradCanvas.drawTextBand(r1.left + 26, r1.top + 13, 108, 14, paleText);

    // 2. Dark scrim protecting white text -> Hard-Negative pass
    const r2 = box(216, 32, 160, 40);
    gradCanvas.fillRoundedRect(r2.left, r2.top, r2.width, r2.height, 8, [26, 32, 44]);
    gradCanvas.fillLinearGradientH(r2.left + 12, r2.top + 6, 136, 28, [18, 24, 38], [32, 40, 56]);
    gradCanvas.drawTextBand(r2.left + 26, r2.top + 13, 108, 14, [248, 250, 252]);

    const gradRes = analyzeAtomsAndOptical({
      atoms: [
        makeControlAtom('scrim-fail', r1, { text: 'Promo Banner' }),
        makeControlAtom('scrim-pass', r2, { text: 'Hero Action' }),
      ],
      viewport: { width: 420, height: 220 },
      platform: 'web',
      unit: 'px',
      scaleFactor: 2,
      decodedScreenshot: gradCanvas.image,
      stats: { probedOpticalAtomIds: ['scrim-fail', 'scrim-pass'] },
      lang: 'en',
    });
    expectOpticalEvaluated(gradRes, 2);
    const gf = gradRes.findings.filter((f) => f.rule === 'low-contrast-text');
    expect(gf).toHaveLength(1);
    expect(gf[0].subject.id).toBe('scrim-fail');
    expect(gradRes.coverage?.optical.contrastPassedAtomIds).toEqual(['scrim-pass']);

    // 3. Dark mode polarity: crisp light text passes, dim slate text fails
    const darkCanvas = new PixelCanvas(420, 220, 2, [12, 15, 22]);
    const darkSurface: RgbTuple = [30, 36, 48];
    darkCanvas.fillRoundedRect(r1.left, r1.top, r1.width, r1.height, 8, darkSurface);
    darkCanvas.drawTextBand(r1.left + 26, r1.top + 13, 108, 14, [82, 90, 104]); // ~2.2:1 fail
    darkCanvas.fillRoundedRect(r2.left, r2.top, r2.width, r2.height, 8, darkSurface);
    darkCanvas.drawTextBand(r2.left + 26, r2.top + 13, 108, 14, [236, 240, 248]); // >12:1 pass

    const darkRes = analyzeAtomsAndOptical({
      atoms: [
        makeControlAtom('dark-fail', r1, { text: 'Muted CTA' }),
        makeControlAtom('dark-pass', r2, { text: 'Bright CTA' }),
      ],
      viewport: { width: 420, height: 220 },
      platform: 'web',
      unit: 'px',
      scaleFactor: 2,
      decodedScreenshot: darkCanvas.image,
      stats: { probedOpticalAtomIds: ['dark-fail', 'dark-pass'] },
      lang: 'en',
    });
    expectOpticalEvaluated(darkRes, 2);
    expect(darkRes.findings.filter((f) => f.rule === 'low-contrast-text').map((f) => f.subject.id)).toEqual([
      'dark-fail',
    ]);
    expect(darkRes.coverage?.optical.contrastPassedAtomIds).toEqual(['dark-pass']);
  });

  it('maps low-contrast-text accurately through Android, iOS, and macOS native snapshot entrypoints', async () => {
    const scale = 2;
    const vw = 390;
    const vh = 240;
    const canvas = new PixelCanvas(vw, vh, scale, PAGE_BG);
    const badRect = box(24, 60, 150, 40);
    const goodRect = box(206, 60, 150, 40);
    canvas.fillRoundedRect(badRect.left, badRect.top, badRect.width, badRect.height, 8, WHITE_PILL_BG);
    canvas.drawTextBand(badRect.left + 24, badRect.top + 13, 102, 14, FAIL_4494_ON_245);
    canvas.fillRoundedRect(goodRect.left, goodRect.top, goodRect.width, goodRect.height, 8, WHITE_PILL_BG);
    canvas.drawTextBand(goodRect.left + 24, goodRect.top + 13, 102, 14, [24, 30, 40]);
    const png = canvas.toPng();

    // 1. Android UIAutomator XML -> analyzeCaptureSnapshot
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<hierarchy rotation="0">
  <node index="0" class="android.widget.FrameLayout" package="com.matrix.demo" bounds="[0,0][${vw * scale},${vh * scale}]">
    <node index="0" class="android.widget.Button" resource-id="com.matrix.demo:id/btn_low" text="Low Contrast" clickable="true" enabled="true" font-size="14" bounds="[${badRect.left * scale},${badRect.top * scale}][${badRect.right * scale},${badRect.bottom * scale}]"/>
    <node index="1" class="android.widget.Button" resource-id="com.matrix.demo:id/btn_high" text="High Contrast" clickable="true" enabled="true" font-size="14" bounds="[${goodRect.left * scale},${goodRect.top * scale}][${goodRect.right * scale},${goodRect.bottom * scale}]"/>
  </node>
</hierarchy>`;
    const androidParsed = parseAndroidUiAutomatorXml(xml, { density: scale, screenWidthPx: vw * scale, screenHeightPx: vh * scale });
    const androidRes = await analyzeCaptureSnapshot({
      platform: 'android',
      unit: 'dp',
      scaleFactor: scale,
      target: 'android://matrix/contrast',
      title: 'Android Contrast',
      viewport: { id: 'and', label: 'Android', width: vw, height: vh },
      atoms: androidParsed.atoms,
      rawScreenshotPng: png,
    });
    expectOpticalEvaluated(androidRes.analysis, 2);
    const andContrast = androidRes.analysis.findings.filter((f) => f.rule === 'low-contrast-text');
    expect(andContrast).toHaveLength(1);
    expect(andContrast[0].subject.selector).toContain('btn_low');
    expect(andContrast[0].opticalMetrics?.contrastRatio).toBe(4.49);

    // 2. iOS Accessibility Tree -> analyzeCaptureSnapshot
    const iosTree = {
      type: 'XCUIElementTypeApplication',
      name: 'MatrixApp',
      visible: true,
      enabled: true,
      frame: { x: 0, y: 0, width: vw, height: vh },
      children: [
        {
          type: 'XCUIElementTypeButton',
          name: 'ios_btn_low',
          label: 'Low Contrast',
          visible: true,
          enabled: true,
          frame: { x: badRect.left, y: badRect.top, width: badRect.width, height: badRect.height },
          typography: { fontSize: 14 },
        },
        {
          type: 'XCUIElementTypeButton',
          name: 'ios_btn_high',
          label: 'High Contrast',
          visible: true,
          enabled: true,
          frame: { x: goodRect.left, y: goodRect.top, width: goodRect.width, height: goodRect.height },
          typography: { fontSize: 14 },
        },
      ],
    };
    const iosParsed = parseIosAccessibilityTree(iosTree, { screenWidthPt: vw, screenHeightPt: vh, scaleFactor: scale });
    const iosRes = await analyzeCaptureSnapshot({
      platform: 'ios',
      unit: 'pt',
      scaleFactor: scale,
      target: 'ios://matrix/contrast',
      title: 'iOS Contrast',
      viewport: { id: 'ios', label: 'iOS', width: vw, height: vh },
      atoms: iosParsed.atoms,
      rawScreenshotPng: png,
    });
    expectOpticalEvaluated(iosRes.analysis, 2);
    const iosContrast = iosRes.analysis.findings.filter((f) => f.rule === 'low-contrast-text');
    expect(iosContrast).toHaveLength(1);
    expect(iosContrast[0].subject.selector).toContain('ios_btn_low');
    expect(iosContrast[0].opticalMetrics?.contrastRatio).toBe(4.49);

    // 3. macOS AX Capture -> adaptMacOSCaptureResponse -> analyzeCaptureSnapshot
    const macAdapted = adaptMacOSCaptureResponse(
      wrapMacCapture(vw, vh, scale, [
        makeMacNode('mac-low', 'AXButton', 'button', badRect, { title: 'Low Contrast', typography: { fontSize: 14 } }),
        makeMacNode('mac-high', 'AXButton', 'button', goodRect, { title: 'High Contrast', typography: { fontSize: 14 } }),
      ]),
      { screenshotPng: png },
    );
    const macRes = await analyzeCaptureSnapshot(unwrapMacSnapshot(macAdapted));
    expectOpticalEvaluated(macRes.analysis, 2);
    const macContrast = macRes.analysis.findings.filter((f) => f.rule === 'low-contrast-text');
    expect(macContrast).toHaveLength(1);
    expect(macContrast[0].subject.id).toBe('macos-mac-low');
    expect(macContrast[0].opticalMetrics?.contrastRatio).toBe(4.49);
  });
});
