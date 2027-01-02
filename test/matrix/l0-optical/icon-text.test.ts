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
  makeControlAtom,
  makeDocContext,
  makeMacNode,
  PixelCanvas,
  type RgbTuple,
  unwrapMacSnapshot,
  wrapMacCapture,
} from './_helpers.js';

const PAGE_BG: RgbTuple = [242, 245, 249];
const BTN_BG: RgbTuple = [255, 255, 255];
const BTN_BORDER: RgbTuple = [190, 198, 210];
const ICON_BLUE: RgbTuple = [16, 110, 224];
const TEXT_DARK: RgbTuple = [26, 32, 44];

function drawIconButton(
  canvas: PixelCanvas,
  rect: ReturnType<typeof box>,
  spec: {
    readonly iconLeft: number;
    readonly iconTop: number;
    readonly iconW: number;
    readonly iconH: number;
    readonly textLeft: number;
    readonly textTop: number;
    readonly textW: number;
    readonly textH: number;
    readonly iconColor?: RgbTuple;
    readonly textColor?: RgbTuple;
    readonly aaFringeAlpha?: number;
  },
): void {
  canvas.fillRoundedRect(rect.left, rect.top, rect.width, rect.height, 8, BTN_BG, {
    color: BTN_BORDER,
    width: 1,
  });
  const ic = spec.iconColor ?? ICON_BLUE;
  const tc = spec.textColor ?? TEXT_DARK;
  canvas.fillRect(rect.left + spec.iconLeft, rect.top + spec.iconTop, spec.iconW, spec.iconH, ic);
  canvas.drawTextBand(rect.left + spec.textLeft, rect.top + spec.textTop, spec.textW, spec.textH, tc, {
    aaEdgeAlpha: spec.aaFringeAlpha,
  });
}

describe('L0 Optical Matrix — icon-text-misalign, icon-text-gap-drift & icon-text-contact', () => {
  it('checks icon-text-misalign knife-edge (θ ± ε), descender tolerance, and eccentric icon centroid (Optical v2)', () => {
    const canvas = new PixelCanvas(600, 220, 2, PAGE_BG);

    // 1. Non-descender ("Save") θ - ε: icon midY=18.0, text midY=19.5 -> |delta| = 1.5 < 1.8 -> PASS
    const rPass = box(20, 24, 126, 36);
    drawIconButton(canvas, rPass, { iconLeft: 14, iconTop: 11, iconW: 14, iconH: 14, textLeft: 36, textTop: 13.5, textW: 72, textH: 12 });

    // 2. Non-descender ("Send") θ + ε: icon midY=18.0, text midY=20.0 -> delta = +2.0 >= 1.8 -> FAIL
    const rFail = box(166, 24, 126, 36);
    drawIconButton(canvas, rFail, { iconLeft: 14, iconTop: 11, iconW: 14, iconH: 14, textLeft: 36, textTop: 14, textW: 72, textH: 12 });

    // 3. Descender text ("Apply"): |delta| = 2.5 < 2.6 descender threshold -> PASS (proves 2.0+ passes w/ descender)
    const rDescPass = box(312, 24, 126, 36);
    drawIconButton(canvas, rDescPass, { iconLeft: 14, iconTop: 11, iconW: 14, iconH: 14, textLeft: 36, textTop: 14.5, textW: 72, textH: 12 });

    // 4. Descender text ("Apply"): |delta| = 3.0 >= 2.6 -> FAIL
    const rDescFail = box(458, 24, 126, 36);
    drawIconButton(canvas, rDescFail, { iconLeft: 14, iconTop: 11, iconW: 14, iconH: 14, textLeft: 36, textTop: 15, textW: 72, textH: 12 });

    const atoms = [
      makeControlAtom('mis-pass', rPass, { text: 'Save', hasLeadingIcon: true, controlGroupId: 'm1' }),
      makeControlAtom('mis-fail', rFail, { text: 'Send', hasLeadingIcon: true, controlGroupId: 'm2' }),
      makeControlAtom('mis-desc-pass', rDescPass, { text: 'Apply', hasLeadingIcon: true, controlGroupId: 'm3' }),
      makeControlAtom('mis-desc-fail', rDescFail, { text: 'Apply', hasLeadingIcon: true, controlGroupId: 'm4' }),
    ];

    const res = analyzeAtomsAndOptical({
      atoms,
      viewport: { width: 600, height: 220 },
      platform: 'web',
      unit: 'px',
      scaleFactor: 2,
      decodedScreenshot: canvas.image,
      lang: 'en',
    });
    expectOpticalEvaluated(res, 4);
    const misFindings = res.findings.filter((f) => f.rule === 'icon-text-misalign');
    expect(misFindings.map((f) => f.subject.id).sort()).toEqual(['mis-desc-fail', 'mis-fail']);
    expect(misFindings.find((f) => f.subject.id === 'mis-fail')?.deltaPx).toBe(2);
    expect(misFindings.find((f) => f.subject.id === 'mis-desc-fail')?.deltaPx).toBe(3);

    // Optical v2 eccentric icon visual centroid: optically centered right-pointing play triangle `▶`
    // (geometric bbox shifted right so visual center of mass sits at container midX -> misaligned=false)
    // vs genuinely displaced triangle (both geometric & visual offset >= 1.8 -> misaligned=true)
    const triCanvas = new PixelCanvas(240, 220, 2, PAGE_BG);
    const cOpt = box(20, 20, 44, 44);
    const cBad = box(100, 20, 44, 44);
    triCanvas.fillRoundedRect(cOpt.left, cOpt.top, cOpt.width, cOpt.height, 4, BTN_BG, { color: BTN_BORDER, width: 1 });
    // Right triangle centroid is at x + w/3; to place centroid at midX (22), draw at left + 16 with w=18 -> centroid at 16+6=22
    triCanvas.drawRightTriangle(cOpt.left + 16, cOpt.top + 13, 18, 18, ICON_BLUE);

    triCanvas.fillRoundedRect(cBad.left, cBad.top, cBad.width, cBad.height, 4, BTN_BG, { color: BTN_BORDER, width: 1 });
    // Shifted too far right: left + 22, w=14 -> bbox center 29 (+7), visual centroid ~26.7 (+4.7)
    triCanvas.drawRightTriangle(cBad.left + 22, cBad.top + 13, 14, 18, ICON_BLUE);

    const optAtom = makeControlAtom('play-opt', cOpt, { isGraphicControl: true, text: 'Play' });
    const badAtom = makeControlAtom('play-bad', cBad, { isGraphicControl: true, text: 'Play' });
    const ctx = makeDocContext(240, 220, 2);
    const v2 = runOpticalV2({
      context: ctx,
      screenshot: triCanvas.image,
      baseMeasurements: [optAtom, badAtom].map((a) => ({
        atom: a,
        metrics: {
          pillRect: a.rect,
          inkRect: a.rect,
          topGap: 10,
          bottomGap: 10,
          asymmetry: 0,
          leftGap: 10,
          rightGap: 10,
          horizontalAsymmetry: 0,
          textLeftInset: 10,
          hasDescender: false,
          unit: 'px',
        },
      })),
      options: { lang: 'en', unit: 'px', scaleFactor: 2, enableApca: false, enableHalo: false, enableIconCentroid: true },
    });
    expect(v2.enrichedMeasurements).toHaveLength(2);
    expect(v2.enrichedMeasurements[0].iconCentroid?.misaligned).toBe(false);
    expect(v2.enrichedMeasurements[1].iconCentroid?.misaligned).toBe(true);
    expect(v2.enrichedMeasurements[1].iconCentroid?.misalignedX).toBe(true);
  });

  it('checks icon-text-gap-drift knife-edge (θ ± ε), shared icon slot Hard-Negative, and group isolation', () => {
    const canvas = new PixelCanvas(640, 220, 2, PAGE_BG);

    // Group A (θ + ε, same controlGroupId='grp-a'): gaps 6, 6, 8.5 -> outlier +2.5 >= 2.0 (warn)
    const a1 = box(20, 20, 128, 34);
    const a2 = box(164, 20, 128, 34);
    const a3 = box(308, 20, 128, 34);
    drawIconButton(canvas, a1, { iconLeft: 14, iconTop: 10, iconW: 14, iconH: 14, textLeft: 34, textTop: 11, textW: 68, textH: 12 });
    drawIconButton(canvas, a2, { iconLeft: 14, iconTop: 10, iconW: 14, iconH: 14, textLeft: 34, textTop: 11, textW: 68, textH: 12 });
    drawIconButton(canvas, a3, { iconLeft: 14, iconTop: 10, iconW: 14, iconH: 14, textLeft: 36.5, textTop: 11, textW: 68, textH: 12 });

    // Group B (θ - ε): gaps 6, 6, 7.5 -> delta = +1.5 < 2.0 -> PASS
    const b1 = box(20, 76, 128, 34);
    const b2 = box(164, 76, 128, 34);
    const b3 = box(308, 76, 128, 34);
    drawIconButton(canvas, b1, { iconLeft: 14, iconTop: 10, iconW: 14, iconH: 14, textLeft: 34, textTop: 11, textW: 68, textH: 12 });
    drawIconButton(canvas, b2, { iconLeft: 14, iconTop: 10, iconW: 14, iconH: 14, textLeft: 34, textTop: 11, textW: 68, textH: 12 });
    drawIconButton(canvas, b3, { iconLeft: 14, iconTop: 10, iconW: 14, iconH: 14, textLeft: 35.5, textTop: 11, textW: 68, textH: 12 });

    // Group C (Hard-Negative shared icon slot): icon centered at x=21 (width 18 vs 10 -> gaps 4 vs 8, med=6, diffFromMed=2.0 >= 2.0),
    // textLeft fixed at 34 -> genuinely executes sharesIconSlot(a, b) exemption -> 0 FP!
    const c1 = box(20, 132, 128, 34);
    const c2 = box(164, 132, 128, 34);
    drawIconButton(canvas, c1, { iconLeft: 12, iconTop: 8, iconW: 18, iconH: 18, textLeft: 34, textTop: 11, textW: 68, textH: 12 });
    drawIconButton(canvas, c2, { iconLeft: 16, iconTop: 12, iconW: 10, iconH: 10, textLeft: 34, textTop: 11, textW: 68, textH: 12 });

    const atoms = [
      makeControlAtom('ga-1', a1, { text: 'Inbox', hasLeadingIcon: true, controlGroupId: 'grp-a', fontSizePx: 14 }),
      makeControlAtom('ga-2', a2, { text: 'Drafts', hasLeadingIcon: true, controlGroupId: 'grp-a', fontSizePx: 14 }),
      makeControlAtom('ga-3', a3, { text: 'Archive', hasLeadingIcon: true, controlGroupId: 'grp-a', fontSizePx: 14 }),
      makeControlAtom('gb-1', b1, { text: 'Files', hasLeadingIcon: true, controlGroupId: 'grp-b', fontSizePx: 14 }),
      makeControlAtom('gb-2', b2, { text: 'Notes', hasLeadingIcon: true, controlGroupId: 'grp-b', fontSizePx: 14 }),
      makeControlAtom('gb-3', b3, { text: 'Tasks', hasLeadingIcon: true, controlGroupId: 'grp-b', fontSizePx: 14 }),
      makeControlAtom('gc-1', c1, { text: 'Home', hasLeadingIcon: true, controlGroupId: 'grp-c', fontSizePx: 14 }),
      makeControlAtom('gc-2', c2, { text: 'Star', hasLeadingIcon: true, controlGroupId: 'grp-c', fontSizePx: 14 }),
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
    expectOpticalEvaluated(res, 8);
    const gapFindings = res.findings.filter((f) => f.rule === 'icon-text-gap-drift');
    expect(gapFindings).toHaveLength(1);
    expect(gapFindings[0].subject.id).toBe('ga-3');
    expect(gapFindings[0].deltaPx).toBe(2.5);
    expect(gapFindings[0].severity).toBe('warn');
  });

  it('distinguishes anti-aliased closely adjacent ink (Hard-Negative) vs true touching (0) and overlapping (<0) icon-text-contact', () => {
    const scale = 2;
    const canvas = new PixelCanvas(560, 220, scale, PAGE_BG);

    // 1. Hard-Negative: 1.5 logical px (3 physical px) separation with subtle AA fringe (< minInk threshold 64)
    const rAaSafe = box(20, 32, 130, 34);
    canvas.fillRoundedRect(rAaSafe.left, rAaSafe.top, rAaSafe.width, rAaSafe.height, 8, BTN_BG, { color: BTN_BORDER, width: 1 });
    canvas.fillRect(rAaSafe.left + 16, rAaSafe.top + 10, 14, 14, ICON_BLUE);
    // Soft anti-aliased halo on text left edge (alpha 0.18 -> contrast delta ~42 < 64) leaving 1px clean gap
    canvas.drawTextBand(rAaSafe.left + 31.5, rAaSafe.top + 10, 68, 14, TEXT_DARK, { aaEdgeAlpha: 0.18 });

    // 2. TP-Canonical Touching: icon right = left+30, text left = left+30 -> gap === 0
    const rTouch = box(174, 32, 130, 34);
    canvas.fillRoundedRect(rTouch.left, rTouch.top, rTouch.width, rTouch.height, 8, BTN_BG, { color: BTN_BORDER, width: 1 });
    canvas.fillRect(rTouch.left + 16, rTouch.top + 10, 14, 14, ICON_BLUE);
    canvas.fillRect(rTouch.left + 30, rTouch.top + 10, 68, 14, TEXT_DARK);

    // 3. TP-Canonical Overlapping: icon right = left+30 (rows top+8..top+26), text stem penetrates 2 logical px (rows top+12..top+22)
    //    Bounded above and below by clean icon contour rows so penetration depth (-2px) is unambiguously resolved!
    const rOverlap = box(328, 32, 130, 34);
    canvas.fillRoundedRect(rOverlap.left, rOverlap.top, rOverlap.width, rOverlap.height, 8, BTN_BG, { color: BTN_BORDER, width: 1 });
    canvas.fillRect(rOverlap.left + 16, rOverlap.top + 8, 14, 18, ICON_BLUE);
    // Overlap strip on middle rows (rows top+12..top+22) blended 50/50 between ICON_BLUE and TEXT_DARK
    const blended: RgbTuple = [
      Math.round((ICON_BLUE[0] + TEXT_DARK[0]) / 2),
      Math.round((ICON_BLUE[1] + TEXT_DARK[1]) / 2),
      Math.round((ICON_BLUE[2] + TEXT_DARK[2]) / 2),
    ];
    canvas.fillRect(rOverlap.left + 28, rOverlap.top + 12, 2, 10, blended);
    canvas.fillRect(rOverlap.left + 30, rOverlap.top + 12, 68, 10, TEXT_DARK);

    const makeHint = (r: ReturnType<typeof box>, textOffset: number, iconTop = 10, iconH = 14) => ({
      icon: box(r.left + 16, r.top + iconTop, 14, iconH),
      text: box(r.left + textOffset, r.top + iconTop, 68, iconH),
      textColor: TEXT_DARK,
    });

    const atoms = [
      makeControlAtom('contact-aa-safe', rAaSafe, { text: 'Export', hasLeadingIcon: true, iconTextHint: makeHint(rAaSafe, 31.5) }),
      makeControlAtom('contact-touch', rTouch, { text: 'Export', hasLeadingIcon: true, iconTextHint: makeHint(rTouch, 30) }),
      makeControlAtom('contact-overlap', rOverlap, { text: 'Export', hasLeadingIcon: true, iconTextHint: makeHint(rOverlap, 28, 8, 18) }),
    ];

    const res = analyzeAtomsAndOptical({
      atoms,
      viewport: { width: 560, height: 220 },
      platform: 'web',
      unit: 'px',
      scaleFactor: scale,
      decodedScreenshot: canvas.image,
      lang: 'en',
    });
    expectOpticalEvaluated(res, 3);
    const contacts = res.findings
      .filter((f) => f.rule === 'icon-text-contact')
      .sort((a, b) => a.subject.id.localeCompare(b.subject.id));
    expect(contacts.map((f) => [f.subject.id, f.deltaPx])).toEqual([
      ['contact-overlap', -2],
      ['contact-touch', 0],
    ]);
    expect(contacts[0].message).toContain('overlap');
    expect(contacts[1].message).toContain('touch');
  });

  it('fills native 3-platform coverage (Android, iOS, macOS) for icon-text-misalign, icon-text-gap-drift, and icon-text-contact', async () => {
    const scale = 2;
    const vw = 460;
    const vh = 240;
    const canvas = new PixelCanvas(vw, vh, scale, PAGE_BG);

    // Three peer buttons in one row:
    // btn1: aligned icon+text, gap=6
    // btn2: aligned icon+text, gap=6
    // btn3: icon midY misaligned by +3 AND gap=10 (+4 drift from median 6)
    // btn4 (row 2): touching icon+text (gap=0)
    const r1 = box(20, 44, 130, 36);
    const r2 = box(164, 44, 130, 36);
    const r3 = box(308, 44, 130, 36);
    const r4 = box(20, 112, 130, 36);

    drawIconButton(canvas, r1, { iconLeft: 12, iconTop: 11, iconW: 14, iconH: 14, textLeft: 32, textTop: 12, textW: 66, textH: 12 });
    drawIconButton(canvas, r2, { iconLeft: 12, iconTop: 11, iconW: 14, iconH: 14, textLeft: 32, textTop: 12, textW: 66, textH: 12 });
    drawIconButton(canvas, r3, { iconLeft: 12, iconTop: 11, iconW: 14, iconH: 14, textLeft: 36, textTop: 15, textW: 66, textH: 12 });
    // Touching icon+text on r4
    canvas.fillRoundedRect(r4.left, r4.top, r4.width, r4.height, 8, BTN_BG, { color: BTN_BORDER, width: 1 });
    canvas.fillRect(r4.left + 12, r4.top + 11, 14, 14, ICON_BLUE);
    canvas.fillRect(r4.left + 26, r4.top + 11, 66, 14, TEXT_DARK);
    const png = canvas.toPng();

    const attachContactHint = <T extends { readonly id: string; readonly rect: ReturnType<typeof box> }>(
      atoms: readonly T[],
      matchSubstr: string,
    ) =>
      atoms.map((a) =>
        a.id.includes(matchSubstr) || (a as { selector?: string }).selector?.includes(matchSubstr)
          ? {
              ...a,
              hasLeadingIcon: true,
              iconTextHint: {
                icon: box(a.rect.left + 12, a.rect.top + 11, 14, 14),
                text: box(a.rect.left + 26, a.rect.top + 11, 66, 14),
                textColor: TEXT_DARK,
              },
            }
          : a,
      );

    // 1. Android UIAutomator XML
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<hierarchy rotation="0">
  <node index="0" class="android.widget.LinearLayout" package="com.matrix.demo" bounds="[0,0][${vw * scale},${vh * scale}]">
    <node index="0" class="android.widget.Button" resource-id="com.matrix.demo:id/ic_1" text="Share" clickable="true" enabled="true" bounds="[${r1.left * scale},${r1.top * scale}][${r1.right * scale},${r1.bottom * scale}]"/>
    <node index="1" class="android.widget.Button" resource-id="com.matrix.demo:id/ic_2" text="Print" clickable="true" enabled="true" bounds="[${r2.left * scale},${r2.top * scale}][${r2.right * scale},${r2.bottom * scale}]"/>
    <node index="2" class="android.widget.Button" resource-id="com.matrix.demo:id/ic_3" text="Edit" clickable="true" enabled="true" bounds="[${r3.left * scale},${r3.top * scale}][${r3.right * scale},${r3.bottom * scale}]"/>
    <node index="3" class="android.widget.Button" resource-id="com.matrix.demo:id/ic_touch" text="Save" clickable="true" enabled="true" bounds="[${r4.left * scale},${r4.top * scale}][${r4.right * scale},${r4.bottom * scale}]"/>
  </node>
</hierarchy>`;
    const andParsed = parseAndroidUiAutomatorXml(xml, { density: scale, screenWidthPx: vw * scale, screenHeightPx: vh * scale });
    const andRes = await analyzeCaptureSnapshot({
      platform: 'android',
      unit: 'dp',
      scaleFactor: scale,
      target: 'android://matrix/icon-text',
      title: 'Android IconText',
      viewport: { id: 'and', label: 'Android', width: vw, height: vh },
      atoms: attachContactHint(andParsed.atoms, 'ic_touch'),
      rawScreenshotPng: png,
    });
    expectOpticalEvaluated(andRes.analysis, 4);
    expect(andRes.analysis.findings.filter((f) => f.rule === 'icon-text-misalign').map((f) => f.subject.selector)).toEqual([
      'Button#ic_3',
    ]);
    expect(andRes.analysis.findings.filter((f) => f.rule === 'icon-text-gap-drift').map((f) => f.subject.selector)).toEqual([
      'Button#ic_3',
    ]);
    expect(andRes.analysis.findings.filter((f) => f.rule === 'icon-text-contact').map((f) => f.subject.selector)).toEqual([
      'Button#ic_touch',
    ]);

    // 2. iOS Accessibility Tree
    const iosParsed = parseIosAccessibilityTree(
      {
        type: 'XCUIElementTypeApplication',
        name: 'MatrixApp',
        visible: true,
        enabled: true,
        frame: { x: 0, y: 0, width: vw, height: vh },
        children: [
          { type: 'XCUIElementTypeButton', name: 'ios_ic_1', label: 'Share', visible: true, enabled: true, frame: { x: r1.left, y: r1.top, width: r1.width, height: r1.height } },
          { type: 'XCUIElementTypeButton', name: 'ios_ic_2', label: 'Print', visible: true, enabled: true, frame: { x: r2.left, y: r2.top, width: r2.width, height: r2.height } },
          { type: 'XCUIElementTypeButton', name: 'ios_ic_3', label: 'Edit', visible: true, enabled: true, frame: { x: r3.left, y: r3.top, width: r3.width, height: r3.height } },
          { type: 'XCUIElementTypeButton', name: 'ios_ic_touch', label: 'Save', visible: true, enabled: true, frame: { x: r4.left, y: r4.top, width: r4.width, height: r4.height } },
        ],
      },
      { screenWidthPt: vw, screenHeightPt: vh, scaleFactor: scale },
    );
    const iosRes = await analyzeCaptureSnapshot({
      platform: 'ios',
      unit: 'pt',
      scaleFactor: scale,
      target: 'ios://matrix/icon-text',
      title: 'iOS IconText',
      viewport: { id: 'ios', label: 'iOS', width: vw, height: vh },
      atoms: attachContactHint(iosParsed.atoms, 'ios_ic_touch'),
      rawScreenshotPng: png,
    });
    expectOpticalEvaluated(iosRes.analysis, 4);
    expect(iosRes.analysis.findings.filter((f) => f.rule === 'icon-text-misalign').map((f) => f.subject.selector)).toEqual([
      'Button#ios_ic_3',
    ]);
    expect(iosRes.analysis.findings.filter((f) => f.rule === 'icon-text-gap-drift').map((f) => f.subject.selector)).toEqual([
      'Button#ios_ic_3',
    ]);
    expect(iosRes.analysis.findings.filter((f) => f.rule === 'icon-text-contact').map((f) => f.subject.selector)).toEqual([
      'Button#ios_ic_touch',
    ]);

    // 3. macOS AX Capture
    const macAdapted = adaptMacOSCaptureResponse(
      wrapMacCapture(vw, vh, scale, [
        makeMacNode('mac-ic-1', 'AXButton', 'button', r1, { title: 'Share' }),
        makeMacNode('mac-ic-2', 'AXButton', 'button', r2, { title: 'Print' }),
        makeMacNode('mac-ic-3', 'AXButton', 'button', r3, { title: 'Edit' }),
        makeMacNode('mac-ic-touch', 'AXButton', 'button', r4, { title: 'Save' }),
      ]),
      { screenshotPng: png },
    );
    const macSnap = unwrapMacSnapshot(macAdapted);
    const macRes = await analyzeCaptureSnapshot({
      ...macSnap,
      atoms: attachContactHint(macSnap.atoms, 'mac-ic-touch'),
    });
    expectOpticalEvaluated(macRes.analysis, 4);
    expect(macRes.analysis.findings.filter((f) => f.rule === 'icon-text-misalign').map((f) => f.subject.id)).toEqual([
      'macos-mac-ic-3',
    ]);
    expect(macRes.analysis.findings.filter((f) => f.rule === 'icon-text-gap-drift').map((f) => f.subject.id)).toEqual([
      'macos-mac-ic-3',
    ]);
    expect(macRes.analysis.findings.filter((f) => f.rule === 'icon-text-contact').map((f) => f.subject.id)).toEqual([
      'macos-mac-ic-touch',
    ]);
  });
});
