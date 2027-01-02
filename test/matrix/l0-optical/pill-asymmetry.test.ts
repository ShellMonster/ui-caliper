import { describe, expect, it } from 'vitest';
import { parseAndroidUiAutomatorXml } from '../../../src/adapters/android/extract.js';
import { parseIosAccessibilityTree } from '../../../src/adapters/ios/extract.js';
import { adaptMacOSCaptureResponse } from '../../../src/adapters/macos/mapper/snapshot.js';
import { analyzeAtomsAndOptical } from '../../../src/core/pipeline.js';
import { analyzeCaptureSnapshot } from '../../../src/runtime/node-pipeline.js';
import {
  box,
  expectOpticalEvaluated,
  makeControlAtom,
  makeMacNode,
  PixelCanvas,
  type RgbTuple,
  unwrapMacSnapshot,
  wrapMacCapture,
} from './_helpers.js';

const PAGE_BG: RgbTuple = [240, 244, 248];
const PILL_FILL: RgbTuple = [255, 255, 255];
const PILL_BORDER: RgbTuple = [186, 196, 208];
const INK: RgbTuple = [24, 30, 42];

function drawPillWithText(
  canvas: PixelCanvas,
  rect: ReturnType<typeof box>,
  textLeftOffset: number,
  textTopOffset: number,
  textW: number,
  textH: number,
  options: {
    readonly bordered?: boolean;
    readonly fill?: RgbTuple;
    readonly radius?: number;
    readonly descenderTail?: boolean;
  } = {},
): void {
  const fill = options.fill ?? PILL_FILL;
  const radius = options.radius ?? 10;
  if (options.bordered !== false) {
    canvas.fillRoundedRect(rect.left, rect.top, rect.width, rect.height, radius, fill, {
      color: PILL_BORDER,
      width: 1,
    });
  } else {
    canvas.fillRoundedRect(rect.left, rect.top, rect.width, rect.height, radius, fill);
  }
  canvas.drawTextBand(
    rect.left + textLeftOffset,
    rect.top + textTopOffset,
    textW,
    textH,
    INK,
    { descenderTail: options.descenderTail },
  );
}

describe('L0 Optical Matrix — pill vertical/horizontal asymmetry & group padding drift', () => {
  it('checks pill-text-vertical-asymmetry knife-edge (θ ± ε), Latin descenders (gjpqy), and short numeric badges (12 / v2.4)', () => {
    const canvas = new PixelCanvas(640, 220, 2, PAGE_BG);
    // Compact unbordered solid pills so vRatio >= 0.32 holds on BOTH θ - ε and θ + ε, isolating minAsymmetry=1.5!
    const solidFill: RgbTuple = [214, 224, 236];

    // 1. Normal text θ - ε: height=17, inkTop=3.0, inkBot=15.0 -> topGap=3.0, bottomGap=2.0, asym=+1.0 (< 1.5),
    //    vRatio=1.0/3.0=0.333 (>= 0.32), ascender+x-height body puts inkCentroidOffsetY >= 1.2 (>= 0.75) -> ONLY minAsymmetry=1.5 blocks it!
    const rPass = box(20, 24, 110, 17);
    canvas.fillRoundedRect(rPass.left, rPass.top, rPass.width, rPass.height, 4, solidFill);
    canvas.fillRect(rPass.left + 22, rPass.top + 3, 10, 2, INK);
    canvas.fillRect(rPass.left + 22, rPass.top + 5, 66, 10, INK);

    // 2. Normal text θ + ε: height=18, topGap=4.0, bottomGap=2.0 -> asym=+2.0 (>= 1.5), vRatio=0.50 (>= 0.32), centroid=+1.0 (>= 0.75) -> FAIL (warn)
    const rFail = box(150, 24, 110, 18);
    drawPillWithText(canvas, rFail, 22, 4, 66, 12, { bordered: false, fill: solidFill, radius: 4 });

    // 3. Latin descenders ("gjpqy"): height=20, topGap=5.0, bottomGap=3.0 -> asym=+2.0 (< 2.5 descender threshold), vRatio=0.40 (>= 0.32) -> PASS
    const rDescPass = box(280, 24, 110, 20);
    drawPillWithText(canvas, rDescPass, 22, 5, 66, 12, { bordered: false, fill: solidFill, radius: 4 });

    // 4. Latin descenders ("gjpqy"): height=20, topGap=5.5, bottomGap=2.5 -> asym=+3.0 (>= 2.5), vRatio=0.545 (>= 0.32) -> FAIL
    const rDescFail = box(410, 24, 110, 20);
    drawPillWithText(canvas, rDescFail, 22, 5.5, 66, 12, { bordered: false, fill: solidFill, radius: 4 });

    // 5. Short numeric pill "v2.4": topGap=8, bottomGap=10 (|asym|=2, centroid offset -1.0 < 1.5) -> PASS
    const rNumPass = box(20, 90, 72, 32);
    drawPillWithText(canvas, rNumPass, 16, 8, 40, 14, { radius: 14 });

    // 6. Short numeric pill "12": topGap=12, bottomGap=6 (asym=+6, centroid offset +3.0 >= 1.5) -> FAIL
    const rNumFail = box(120, 90, 72, 32);
    drawPillWithText(canvas, rNumFail, 16, 12, 40, 14, { radius: 14 });

    const atoms = [
      makeControlAtom('v-pass', rPass, { text: 'Confirm', controlTag: 'pill', subKind: 'pill', controlGroupId: 'g-1' }),
      makeControlAtom('v-fail', rFail, { text: 'Confirm', controlTag: 'pill', subKind: 'pill', controlGroupId: 'g-2' }),
      makeControlAtom('desc-pass', rDescPass, { text: 'Apply query', controlTag: 'pill', subKind: 'pill', controlGroupId: 'g-3' }),
      makeControlAtom('desc-fail', rDescFail, { text: 'Apply query', controlTag: 'pill', subKind: 'pill', controlGroupId: 'g-4' }),
      makeControlAtom('num-pass', rNumPass, { text: 'v2.4', controlTag: 'pill', subKind: 'pill', controlGroupId: 'g-5' }),
      makeControlAtom('num-fail', rNumFail, { text: '12', controlTag: 'pill', subKind: 'pill', controlGroupId: 'g-6' }),
    ];

    const res = analyzeAtomsAndOptical({
      atoms,
      viewport: { width: 640, height: 220 },
      platform: 'web',
      unit: 'px',
      scaleFactor: 2,
      decodedScreenshot: canvas.image,
      lang: 'en',
    });
    expectOpticalEvaluated(res, 6);
    const vFindings = res.findings.filter((f) => f.rule === 'pill-text-vertical-asymmetry');
    expect(vFindings.map((f) => f.subject.id).sort()).toEqual(['desc-fail', 'num-fail', 'v-fail']);
    const vf = vFindings.find((f) => f.subject.id === 'v-fail')!;
    expect(vf.deltaPx).toBe(2);
    expect(vf.severity).toBe('warn');
    const nf = vFindings.find((f) => f.subject.id === 'num-fail')!;
    expect(nf.deltaPx).toBe(6);
    expect(nf.severity).toBe('error');
  });

  it('skips wall-centering rules for surfaceless ghost buttons while still checking pixel contrast', () => {
    const canvas = new PixelCanvas(420, 220, 2, PAGE_BG);
    const rGhost = box(32, 32, 120, 36);
    // No distinct wall painted — text sits directly on PAGE_BG, off-center vertically & horizontally, with low contrast
    canvas.drawTextBand(rGhost.left + 8, rGhost.top + 18, 64, 12, [156, 164, 174]);

    const ghostAtom = makeControlAtom('ghost-btn', rGhost, {
      text: 'Learn More',
      hasDistinctSurface: false,
      isPillCandidate: true,
    });
    const res = analyzeAtomsAndOptical({
      atoms: [ghostAtom],
      viewport: { width: 420, height: 220 },
      platform: 'web',
      unit: 'px',
      scaleFactor: 2,
      decodedScreenshot: canvas.image,
      lang: 'en',
    });
    expectOpticalEvaluated(res, 1);
    expect(res.findings.filter((f) => f.rule === 'pill-text-vertical-asymmetry')).toHaveLength(0);
    expect(res.findings.filter((f) => f.rule === 'pill-text-horizontal-asymmetry')).toHaveLength(0);
    expect(res.findings.filter((f) => f.rule === 'low-contrast-text').map((f) => f.subject.id)).toEqual([
      'ghost-btn',
    ]);
  });

  it('checks pill-text-horizontal-asymmetry knife-edge and enforces mutual exclusion with pixel content-clipped-or-overflow', () => {
    const canvas = new PixelCanvas(560, 220, 2, PAGE_BG);

    // Compact horizontal gaps so hRatio >= 0.22 holds on BOTH θ - ε and θ + ε, isolating minHorizAsymmetry=2.5!
    const solidFill: RgbTuple = [214, 224, 236];

    // 1. Horizontal θ - ε: width=100, textW=86, leftGap=8, rightGap=6 -> hAsym=+2.0 (< 2.5), hRatio=2/8=0.25 (>= 0.22) -> PASS
    const rPass = box(20, 32, 100, 34);
    drawPillWithText(canvas, rPass, 8, 11, 86, 12, { bordered: false, fill: solidFill, radius: 6 });

    // 2. Horizontal θ + ε: width=100, textW=86, leftGap=8.5, rightGap=5.5 -> hAsym=+3.0 (>= 2.5), hRatio=3/8.5=0.353 (>= 0.22) -> FAIL (warn)
    const rFail = box(150, 32, 100, 34);
    drawPillWithText(canvas, rFail, 8.5, 11, 86, 12, { bordered: false, fill: solidFill, radius: 6 });

    // 3. Pixel-clipped right edge: leftGap=16, rightGap=0.5 <= 1.2 -> ONLY content-clipped-or-overflow, NOT horizontal asymmetry!
    const rClipped = box(280, 32, 120, 34);
    drawPillWithText(canvas, rClipped, 16, 11, 103.5, 12, { bordered: false });

    const atoms = [
      makeControlAtom('h-pass', rPass, { text: 'Cancel', controlGroupId: 'hg-1' }),
      makeControlAtom('h-fail', rFail, { text: 'Submit', controlGroupId: 'hg-2' }),
      makeControlAtom('h-clipped', rClipped, { text: 'Long Truncated Label', controlGroupId: 'hg-3' }),
    ];

    const res = analyzeAtomsAndOptical({
      atoms,
      viewport: { width: 560, height: 220 },
      platform: 'web',
      unit: 'px',
      scaleFactor: 2,
      decodedScreenshot: canvas.image,
      lang: 'en',
    });
    expectOpticalEvaluated(res, 3);
    const hFindings = res.findings.filter((f) => f.rule === 'pill-text-horizontal-asymmetry');
    expect(hFindings).toHaveLength(1);
    expect(hFindings[0].subject.id).toBe('h-fail');
    expect(hFindings[0].deltaPx).toBe(3);
    expect(hFindings[0].severity).toBe('warn');

    const clipFindings = res.findings.filter((f) => f.rule === 'content-clipped-or-overflow');
    expect(clipFindings).toHaveLength(1);
    expect(clipFindings[0].subject.id).toBe('h-clipped');
  });

  it('exempts macOS AXPopUpButton native trailing chevron / left-aligned layout from horizontal asymmetry', async () => {
    const vw = 460;
    const vh = 220;
    const scale = 2;
    const canvas = new PixelCanvas(vw, vh, scale, PAGE_BG);

    // 1. Native macOS AXPopUpButton (field category): left-aligned label + right-docked disclosure arrow
    const popupRect = box(24, 36, 180, 32);
    canvas.fillRoundedRect(popupRect.left, popupRect.top, popupRect.width, popupRect.height, 6, PILL_FILL, {
      color: PILL_BORDER,
      width: 1,
    });
    canvas.drawTextBand(popupRect.left + 12, popupRect.top + 10, 68, 12, INK);
    // Native trailing chevron indicator on far right
    canvas.fillRect(popupRect.right - 16, popupRect.top + 11, 8, 10, [68, 76, 90]);

    // 2. Ordinary centered AXButton with genuine horizontal asymmetry (MUST still fail as anti-regression)
    const badBtnRect = box(232, 36, 140, 32);
    drawPillWithText(canvas, badBtnRect, 34, 10, 86, 12);

    const adapted = adaptMacOSCaptureResponse(
      wrapMacCapture(vw, vh, scale, [
        makeMacNode('popup-region', 'AXPopUpButton', 'field', popupRect, { title: 'US West' }),
        makeMacNode('btn-shifted', 'AXButton', 'button', badBtnRect, { title: 'Continue' }),
      ]),
      { screenshotPng: canvas.toPng() },
    );
    const res = await analyzeCaptureSnapshot(unwrapMacSnapshot(adapted));
    expectOpticalEvaluated(res.analysis, 2);
    const hFindings = res.analysis.findings.filter((f) => f.rule === 'pill-text-horizontal-asymmetry');
    expect(hFindings).toHaveLength(1);
    expect(hFindings[0].subject.id).toBe('macos-btn-shifted');
  });

  it('detects pill-group-text-padding-drift using default groupDriftMin=1.5 with θ ± ε knife-edge, deduplicates single-pill, and runs on Android/iOS', async () => {
    const scale = 2;
    const vw = 560;
    const vh = 220;
    const canvas = new PixelCanvas(vw, vh, scale, PAGE_BG);

    // Tall sibling pills (height 48, text height 12 -> centered topGap=18, bottomGap=18) under 100% DEFAULT options:
    // - pill-anchor: topGap=18, bottomGap=18 (asym=0) -> anchor
    // - pill-pass-drift (θ - ε): topGap=19, bottomGap=17 (vRatio=2/19=0.105 < 0.32; topDelta=+1.0 < 1.5 default) -> PASS
    // - pill-fail-drift (θ + ε): topGap=20, bottomGap=16 (vRatio=4/20=0.20 < 0.32; topDelta=+2.0 >= 1.5 default) -> group drift FAIL!
    // - pill-severe: topGap=22, bottomGap=14 (vRatio=8/22=0.364 >= 0.32) -> single-pill FAIL; group drift MUST deduplicate!
    const r1 = box(16, 40, 120, 48);
    const r2 = box(150, 40, 120, 48);
    const r3 = box(284, 40, 120, 48);
    const r4 = box(418, 40, 120, 48);
    drawPillWithText(canvas, r1, 24, 18, 72, 12);
    drawPillWithText(canvas, r2, 24, 19, 72, 12);
    drawPillWithText(canvas, r3, 24, 20, 72, 12);
    drawPillWithText(canvas, r4, 24, 22, 72, 12);

    const webRes = analyzeAtomsAndOptical({
      atoms: [
        makeControlAtom('pill-anchor', r1, { text: 'Overview', subKind: 'pill', controlTag: 'pill', controlGroupId: 'tabs' }),
        makeControlAtom('pill-pass-drift', r2, { text: 'Reports', subKind: 'pill', controlTag: 'pill', controlGroupId: 'tabs' }),
        makeControlAtom('pill-fail-drift', r3, { text: 'Metrics', subKind: 'pill', controlTag: 'pill', controlGroupId: 'tabs' }),
        makeControlAtom('pill-severe', r4, { text: 'Settings', subKind: 'pill', controlTag: 'pill', controlGroupId: 'tabs' }),
      ],
      viewport: { width: vw, height: vh },
      platform: 'web',
      unit: 'px',
      scaleFactor: scale,
      decodedScreenshot: canvas.image,
      lang: 'en',
    });
    expectOpticalEvaluated(webRes, 4);
    expect(webRes.findings.filter((f) => f.rule === 'pill-text-vertical-asymmetry').map((f) => f.subject.id)).toEqual([
      'pill-severe',
    ]);
    const groupFindings = webRes.findings.filter((f) => f.rule === 'pill-group-text-padding-drift');
    expect(groupFindings).toHaveLength(1);
    expect(groupFindings[0].subject.id).toBe('pill-fail-drift');
    expect(groupFindings[0].anchor.id).toBe('pill-anchor');
    expect(groupFindings[0].deltaPx).toBe(4);

    // Native Android & iOS verification under default options (no custom pillOpticalOptions)
    const png = canvas.toPng();
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<hierarchy rotation="0">
  <node index="0" class="android.widget.FrameLayout" package="com.matrix.demo" bounds="[0,0][${vw * scale},${vh * scale}]">
    <node index="0" class="com.google.android.material.chip.Chip" resource-id="com.matrix.demo:id/chip_a" text="Overview" clickable="true" enabled="true" bounds="[${r1.left * scale},${r1.top * scale}][${r1.right * scale},${r1.bottom * scale}]"/>
    <node index="1" class="com.google.android.material.chip.Chip" resource-id="com.matrix.demo:id/chip_ok" text="Reports" clickable="true" enabled="true" bounds="[${r2.left * scale},${r2.top * scale}][${r2.right * scale},${r2.bottom * scale}]"/>
    <node index="2" class="com.google.android.material.chip.Chip" resource-id="com.matrix.demo:id/chip_b" text="Metrics" clickable="true" enabled="true" bounds="[${r3.left * scale},${r3.top * scale}][${r3.right * scale},${r3.bottom * scale}]"/>
  </node>
</hierarchy>`;
    const andParsed = parseAndroidUiAutomatorXml(xml, { density: scale, screenWidthPx: vw * scale, screenHeightPx: vh * scale });
    const andRes = await analyzeCaptureSnapshot({
      platform: 'android',
      unit: 'dp',
      scaleFactor: scale,
      target: 'android://matrix/pills',
      title: 'Android Pills',
      viewport: { id: 'and', label: 'Android', width: vw, height: vh },
      atoms: andParsed.atoms,
      rawScreenshotPng: png,
    });
    expectOpticalEvaluated(andRes.analysis, 3);
    const andGroup = andRes.analysis.findings.filter((f) => f.rule === 'pill-group-text-padding-drift');
    expect(andGroup).toHaveLength(1);
    expect(andGroup[0].subject.selector).toContain('chip_b');

    const iosParsed = parseIosAccessibilityTree(
      {
        type: 'XCUIElementTypeApplication',
        name: 'MatrixApp',
        visible: true,
        enabled: true,
        frame: { x: 0, y: 0, width: vw, height: vh },
        children: [
          { type: 'XCUIElementTypeButton', name: 'ios_chip_a', label: 'Overview', visible: true, enabled: true, frame: { x: r1.left, y: r1.top, width: r1.width, height: r1.height } },
          { type: 'XCUIElementTypeButton', name: 'ios_chip_ok', label: 'Reports', visible: true, enabled: true, frame: { x: r2.left, y: r2.top, width: r2.width, height: r2.height } },
          { type: 'XCUIElementTypeButton', name: 'ios_chip_b', label: 'Metrics', visible: true, enabled: true, frame: { x: r3.left, y: r3.top, width: r3.width, height: r3.height } },
        ],
      },
      { screenWidthPt: vw, screenHeightPt: vh, scaleFactor: scale },
    );
    const iosRes = await analyzeCaptureSnapshot({
      platform: 'ios',
      unit: 'pt',
      scaleFactor: scale,
      target: 'ios://matrix/pills',
      title: 'iOS Pills',
      viewport: { id: 'ios', label: 'iOS', width: vw, height: vh },
      atoms: iosParsed.atoms,
      rawScreenshotPng: png,
    });
    expectOpticalEvaluated(iosRes.analysis, 3);
    const iosGroup = iosRes.analysis.findings.filter((f) => f.rule === 'pill-group-text-padding-drift');
    expect(iosGroup).toHaveLength(1);
    expect(iosGroup[0].subject.selector).toContain('ios_chip_b');
  });
});
