import { describe, expect, it } from 'vitest';
import { parseAndroidUiAutomatorXml } from '../../../src/adapters/android/extract.js';
import { parseIosAccessibilityTree } from '../../../src/adapters/ios/extract.js';
import { adaptMacOSCaptureResponse } from '../../../src/adapters/macos/mapper/snapshot.js';
import { analyzeAtomsAndOptical } from '../../../src/core/pipeline.js';
import { analyzeCaptureSnapshot } from '../../../src/runtime/node-pipeline.js';
import {
  box,
  expectOpticalEvaluated,
  makeCardAtom,
  makeControlAtom,
  makeMacNode,
  PixelCanvas,
  type RgbTuple,
  unwrapMacSnapshot,
  wrapMacCapture,
} from './_helpers.js';

const PAGE_BG: RgbTuple = [244, 246, 250];
const WHITE: RgbTuple = [255, 255, 255];
const FIELD_BORDER: RgbTuple = [178, 188, 202];
const TEXT_INK: RgbTuple = [26, 32, 44];
const ICON_INK: RgbTuple = [96, 108, 126];

function drawInputField(
  canvas: PixelCanvas,
  rect: ReturnType<typeof box>,
  insetLeft: number,
  topOffset: number,
  options: {
    readonly leadingIcon?: boolean;
    readonly textW?: number;
    readonly textH?: number;
    readonly bordered?: boolean;
    readonly fill?: RgbTuple;
  } = {},
): void {
  const fill = options.fill ?? WHITE;
  if (options.bordered === false) {
    canvas.fillRoundedRect(rect.left, rect.top, rect.width, rect.height, 4, fill);
  } else {
    canvas.fillRoundedRect(rect.left, rect.top, rect.width, rect.height, 6, fill, {
      color: FIELD_BORDER,
      width: 1,
    });
  }
  if (options.leadingIcon) {
    canvas.fillRect(rect.left + 12, rect.top + Math.round((rect.height - 14) / 2), 14, 14, ICON_INK);
  }
  canvas.drawTextBand(
    rect.left + insetLeft,
    rect.top + topOffset,
    options.textW ?? 96,
    options.textH ?? 12,
    TEXT_INK,
  );
}

describe('L0 Optical Matrix — field optical drift/inset & surface-boundary-invisible', () => {
  it('checks field-text-optical-drift knife-edge (θ ± ε), descender tolerance, and native Android/iOS/macOS fields', async () => {
    const scale = 2;
    const vw = 440;
    const vh = 220;
    const canvas = new PixelCanvas(vw, vh, scale, [224, 230, 238]);

    // Compact unbordered solid fields so vRatio >= 0.35 holds on BOTH θ - ε and θ + ε, isolating minFieldAsymmetry=2.0 & descender=2.8!
    // 1. θ - ε: height=18, textH=13.5, topGap=3.0, bottomGap=1.5 -> asym=+1.5 (< 2.0), vRatio=1.5/3.0=0.50 (>= 0.35) -> PASS
    const fPass = box(24, 24, 180, 18);
    drawInputField(canvas, fPass, 14, 3.0, { bordered: false, textH: 13.5 });

    // 2. θ + ε: height=20, textH=12.5, topGap=5.0, bottomGap=2.5 -> asym=+2.5 (>= 2.0), vRatio=2.5/5.0=0.50 (>= 0.35) -> FAIL (warn)
    const fFail = box(228, 24, 180, 20);
    drawInputField(canvas, fFail, 14, 5.0, { bordered: false, textH: 12.5 });

    // 3. Descender field ("query") θ - ε: height=20, textH=12.5, topGap=5.0, bottomGap=2.5 -> asym=+2.5 (< 2.8), vRatio=0.50 (>= 0.35) -> PASS
    const fDescPass = box(24, 72, 180, 20);
    drawInputField(canvas, fDescPass, 14, 5.0, { bordered: false, textH: 12.5 });

    // 4. Descender field ("query") θ + ε: height=20, textH=12.5, topGap=5.5, bottomGap=2.0 -> asym=+3.5 (>= 2.8), vRatio=0.636 (>= 0.35) -> FAIL
    const fDescFail = box(228, 72, 180, 20);
    drawInputField(canvas, fDescFail, 14, 5.5, { bordered: false, textH: 12.5 });

    // 5. Native 3-platform fields (height=36 >= 24 Android/iOS EditText/TextField minimum)
    const fNativeOk = box(24, 130, 180, 36);
    const fNativeBad = box(228, 130, 180, 36);
    drawInputField(canvas, fNativeOk, 14, 12.5);
    drawInputField(canvas, fNativeBad, 14, 15);

    const webRes = analyzeAtomsAndOptical({
      atoms: [
        makeControlAtom('field-pass', fPass, { subKind: 'field', controlTag: 'input', tag: 'input', text: 'Email' }),
        makeControlAtom('field-fail', fFail, { subKind: 'field', controlTag: 'input', tag: 'input', text: 'Email' }),
        makeControlAtom('field-desc-pass', fDescPass, { subKind: 'field', controlTag: 'input', tag: 'input', text: 'query' }),
        makeControlAtom('field-desc-fail', fDescFail, { subKind: 'field', controlTag: 'input', tag: 'input', text: 'query' }),
      ],
      viewport: { width: vw, height: vh },
      platform: 'web',
      unit: 'px',
      scaleFactor: scale,
      decodedScreenshot: canvas.image,
      lang: 'en',
    });
    expectOpticalEvaluated(webRes, 4);
    const fFindings = webRes.findings.filter((f) => f.rule === 'field-text-optical-drift');
    expect(fFindings.map((f) => f.subject.id).sort()).toEqual(['field-desc-fail', 'field-fail']);
    expect(fFindings.find((f) => f.subject.id === 'field-fail')?.deltaPx).toBe(2.5);
    expect(fFindings.find((f) => f.subject.id === 'field-fail')?.severity).toBe('warn');
    expect(fFindings.find((f) => f.subject.id === 'field-desc-fail')?.deltaPx).toBe(3.5);

    // Native Android, iOS, macOS field-text-optical-drift via capture snapshot
    const png = canvas.toPng();
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<hierarchy rotation="0">
  <node index="0" class="android.widget.FrameLayout" package="com.matrix.demo" bounds="[0,0][${vw * scale},${vh * scale}]">
    <node index="0" class="android.widget.EditText" resource-id="com.matrix.demo:id/et_ok" text="Name" enabled="true" bounds="[${fNativeOk.left * scale},${fNativeOk.top * scale}][${fNativeOk.right * scale},${fNativeOk.bottom * scale}]"/>
    <node index="1" class="android.widget.EditText" resource-id="com.matrix.demo:id/et_drift" text="Email" enabled="true" bounds="[${fNativeBad.left * scale},${fNativeBad.top * scale}][${fNativeBad.right * scale},${fNativeBad.bottom * scale}]"/>
  </node>
</hierarchy>`;
    const andRes = await analyzeCaptureSnapshot({
      platform: 'android',
      unit: 'dp',
      scaleFactor: scale,
      target: 'android://matrix/fields',
      title: 'Android Fields',
      viewport: { id: 'and', label: 'Android', width: vw, height: vh },
      atoms: parseAndroidUiAutomatorXml(xml, { density: scale, screenWidthPx: vw * scale, screenHeightPx: vh * scale }).atoms,
      rawScreenshotPng: png,
    });
    expectOpticalEvaluated(andRes.analysis, 2);
    expect(andRes.analysis.findings.filter((f) => f.rule === 'field-text-optical-drift').map((f) => f.subject.selector)).toEqual([
      'EditText#et_drift',
    ]);

    const iosParsed = parseIosAccessibilityTree(
      {
        type: 'XCUIElementTypeApplication',
        name: 'MatrixApp',
        visible: true,
        enabled: true,
        frame: { x: 0, y: 0, width: vw, height: vh },
        children: [
          { type: 'XCUIElementTypeTextField', name: 'tf_ok', value: 'Name', visible: true, enabled: true, frame: { x: fNativeOk.left, y: fNativeOk.top, width: fNativeOk.width, height: fNativeOk.height } },
          { type: 'XCUIElementTypeTextField', name: 'tf_drift', value: 'Email', visible: true, enabled: true, frame: { x: fNativeBad.left, y: fNativeBad.top, width: fNativeBad.width, height: fNativeBad.height } },
        ],
      },
      { screenWidthPt: vw, screenHeightPt: vh, scaleFactor: scale },
    );
    const iosRes = await analyzeCaptureSnapshot({
      platform: 'ios',
      unit: 'pt',
      scaleFactor: scale,
      target: 'ios://matrix/fields',
      title: 'iOS Fields',
      viewport: { id: 'ios', label: 'iOS', width: vw, height: vh },
      atoms: iosParsed.atoms,
      rawScreenshotPng: png,
    });
    expectOpticalEvaluated(iosRes.analysis, 2);
    expect(iosRes.analysis.findings.filter((f) => f.rule === 'field-text-optical-drift').map((f) => f.subject.selector)).toEqual([
      'TextField#tf_drift',
    ]);

    const macAdapted = adaptMacOSCaptureResponse(
      wrapMacCapture(vw, vh, scale, [
        makeMacNode('mac-tf-ok', 'AXTextField', 'field', fNativeOk, { label: 'Name' }),
        makeMacNode('mac-tf-drift', 'AXTextField', 'field', fNativeBad, { label: 'Email' }),
      ]),
      { screenshotPng: png },
    );
    const macRes = await analyzeCaptureSnapshot(unwrapMacSnapshot(macAdapted));
    expectOpticalEvaluated(macRes.analysis, 2);
    expect(macRes.analysis.findings.filter((f) => f.rule === 'field-text-optical-drift').map((f) => f.subject.id)).toEqual([
      'macos-mac-tf-drift',
    ]);
  });

  it('checks field-group-text-inset-drift knife-edge, isolates icon-prefixed search fields, and runs on iOS/macOS', async () => {
    const scale = 2;
    const vw = 460;
    const vh = 280;
    const canvas = new PixelCanvas(vw, vh, scale, PAGE_BG);

    // Column 1 (left=24): 3 plain inputs with insets 12, 12, 14.5 (+2.5 knife-edge drift >= 2.0 -> warn)
    // + 1 search field with leading icon (inset 34, isolated by controlTag='search' -> 0 FP!)
    const c1a = box(24, 20, 180, 36);
    const c1b = box(24, 68, 180, 36);
    const c1c = box(24, 116, 180, 36);
    const c1Search = box(24, 164, 180, 36);
    drawInputField(canvas, c1a, 12, 12);
    drawInputField(canvas, c1b, 12, 12);
    drawInputField(canvas, c1c, 14.5, 12);
    drawInputField(canvas, c1Search, 34, 12, { leadingIcon: true });

    // Column 2 (left=240): θ - ε with insets 12, 12, 13.5 (+1.5 < 2.0 -> PASS)
    const c2a = box(240, 20, 180, 36);
    const c2b = box(240, 68, 180, 36);
    const c2c = box(240, 116, 180, 36);
    drawInputField(canvas, c2a, 12, 12);
    drawInputField(canvas, c2b, 12, 12);
    drawInputField(canvas, c2c, 13.5, 12);

    const webRes = analyzeAtomsAndOptical({
      atoms: [
        makeControlAtom('col1-a', c1a, { subKind: 'field', controlTag: 'input', tag: 'input', text: 'First Name' }),
        makeControlAtom('col1-b', c1b, { subKind: 'field', controlTag: 'input', tag: 'input', text: 'Last Name' }),
        makeControlAtom('col1-c', c1c, { subKind: 'field', controlTag: 'input', tag: 'input', text: 'Address' }),
        makeControlAtom('col1-search', c1Search, { subKind: 'field', controlTag: 'search', tag: 'input', text: 'Search', hasLeadingIcon: true }),
        makeControlAtom('col2-a', c2a, { subKind: 'field', controlTag: 'input', tag: 'input', text: 'City' }),
        makeControlAtom('col2-b', c2b, { subKind: 'field', controlTag: 'input', tag: 'input', text: 'State' }),
        makeControlAtom('col2-c', c2c, { subKind: 'field', controlTag: 'input', tag: 'input', text: 'Zip' }),
      ],
      viewport: { width: vw, height: vh },
      platform: 'web',
      unit: 'px',
      scaleFactor: scale,
      decodedScreenshot: canvas.image,
      lang: 'en',
    });
    expectOpticalEvaluated(webRes, 7);
    const insetFindings = webRes.findings.filter((f) => f.rule === 'field-group-text-inset-drift');
    expect(insetFindings).toHaveLength(1);
    expect(insetFindings[0].subject.id).toBe('col1-c');
    expect(insetFindings[0].deltaPx).toBe(2.5);
    expect(insetFindings[0].severity).toBe('warn');

    // macOS native isolation: AXTextField (controlTag='input') vs AXSearchField (controlTag='search')
    const png = canvas.toPng();
    const macAdapted = adaptMacOSCaptureResponse(
      wrapMacCapture(vw, vh, scale, [
        makeMacNode('m-f1', 'AXTextField', 'field', c1a, { label: 'First Name' }),
        makeMacNode('m-f2', 'AXTextField', 'field', c1b, { label: 'Last Name' }),
        makeMacNode('m-f3', 'AXTextField', 'field', c1c, { label: 'Address' }),
        makeMacNode('m-search', 'AXSearchField', 'field', c1Search, { label: 'Search' }),
      ]),
      { screenshotPng: png },
    );
    const macRes = await analyzeCaptureSnapshot(unwrapMacSnapshot(macAdapted));
    expectOpticalEvaluated(macRes.analysis, 4);
    const macInsets = macRes.analysis.findings.filter((f) => f.rule === 'field-group-text-inset-drift');
    expect(macInsets).toHaveLength(1);
    expect(macInsets[0].subject.id).toBe('macos-m-f3');

    // iOS native stacked fields
    const iosParsed = parseIosAccessibilityTree(
      {
        type: 'XCUIElementTypeApplication',
        name: 'MatrixApp',
        visible: true,
        enabled: true,
        frame: { x: 0, y: 0, width: vw, height: vh },
        children: [
          { type: 'XCUIElementTypeTextField', name: 'ios_f1', value: 'First', visible: true, enabled: true, frame: { x: c1a.left, y: c1a.top, width: c1a.width, height: c1a.height } },
          { type: 'XCUIElementTypeTextField', name: 'ios_f2', value: 'Second', visible: true, enabled: true, frame: { x: c1b.left, y: c1b.top, width: c1b.width, height: c1b.height } },
          { type: 'XCUIElementTypeTextField', name: 'ios_f3', value: 'Third', visible: true, enabled: true, frame: { x: c1c.left, y: c1c.top, width: c1c.width, height: c1c.height } },
        ],
      },
      { screenWidthPt: vw, screenHeightPt: vh, scaleFactor: scale },
    );
    const iosRes = await analyzeCaptureSnapshot({
      platform: 'ios',
      unit: 'pt',
      scaleFactor: scale,
      target: 'ios://matrix/field-group',
      title: 'iOS Field Group',
      viewport: { id: 'ios', label: 'iOS', width: vw, height: vh },
      atoms: iosParsed.atoms,
      rawScreenshotPng: png,
    });
    expectOpticalEvaluated(iosRes.analysis, 3);
    expect(iosRes.analysis.findings.filter((f) => f.rule === 'field-group-text-inset-drift').map((f) => f.subject.selector)).toEqual([
      'TextField#ios_f3',
    ]);
  });

  it('checks surface-boundary-invisible: soft-shadow white card Hard-Negative vs melting boundary across Web + 3 native platforms', async () => {
    const scale = 2;
    const vw = 560;
    const vh = 260;
    // Uniform white backdrop with rendered header banner so screenshot passes non-uniformity guard
    const canvas = new PixelCanvas(vw, vh, scale, WHITE);
    canvas.fillRect(0, 0, vw, 32, [22, 30, 46]); // header bar provides real rendered variance

    // Card 1 (TP-Canonical): near-identical fill [253,253,253] on [255,255,255] with no border or shadow -> melts on 4/4 edges!
    const rMelted = box(24, 60, 156, 120);
    canvas.fillRect(rMelted.left, rMelted.top, rMelted.width, rMelted.height, [253, 253, 253]);

    // Card 2 (Hard-Negative): modern borderless white card elevated purely by a soft drop shadow
    const rShadow = box(202, 60, 156, 120);
    canvas.drawSoftDropShadow(rShadow.left, rShadow.top, rShadow.width, rShadow.height, 4, 1, 0.24);
    canvas.fillRect(rShadow.left, rShadow.top, rShadow.width, rShadow.height, WHITE);

    // Card 3 (Hard-Negative): crisp 1px visible border card
    const rBordered = box(380, 60, 156, 120);
    canvas.fillRoundedRect(rBordered.left, rBordered.top, rBordered.width, rBordered.height, 8, WHITE, {
      color: [204, 212, 224],
      width: 1,
    });

    const webRes = analyzeAtomsAndOptical({
      atoms: [
        makeCardAtom('card-melted', rMelted),
        makeCardAtom('card-shadow', rShadow),
        makeCardAtom('card-bordered', rBordered),
      ],
      viewport: { width: vw, height: vh },
      platform: 'web',
      unit: 'px',
      scaleFactor: scale,
      decodedScreenshot: canvas.image,
      lang: 'en',
    });
    expectOpticalEvaluated(webRes, 3);
    const surfFindings = webRes.findings.filter((f) => f.rule === 'surface-boundary-invisible');
    expect(surfFindings).toHaveLength(1);
    expect(surfFindings[0].subject.id).toBe('card-melted');
    expect(surfFindings[0].severity).toBe('warn');
    expect(surfFindings[0].spacingMetrics?.measuredPx).toBeLessThan(0.032);

    // Native 3-platform verification via Android CardView, iOS Group, macOS AXGroup card
    const png = canvas.toPng();
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<hierarchy rotation="0">
  <node index="0" class="android.widget.FrameLayout" package="com.matrix.demo" bounds="[0,0][${vw * scale},${vh * scale}]">
    <node index="0" class="androidx.cardview.widget.CardView" resource-id="com.matrix.demo:id/card_melted" bounds="[${rMelted.left * scale},${rMelted.top * scale}][${rMelted.right * scale},${rMelted.bottom * scale}]"/>
    <node index="1" class="androidx.cardview.widget.CardView" resource-id="com.matrix.demo:id/card_shadow" bounds="[${rShadow.left * scale},${rShadow.top * scale}][${rShadow.right * scale},${rShadow.bottom * scale}]"/>
  </node>
</hierarchy>`;
    const andRes = await analyzeCaptureSnapshot({
      platform: 'android',
      unit: 'dp',
      scaleFactor: scale,
      target: 'android://matrix/surface',
      title: 'Android Surface',
      viewport: { id: 'and', label: 'Android', width: vw, height: vh },
      atoms: parseAndroidUiAutomatorXml(xml, { density: scale, screenWidthPx: vw * scale, screenHeightPx: vh * scale }).atoms,
      rawScreenshotPng: png,
    });
    expectOpticalEvaluated(andRes.analysis, 2);
    expect(andRes.analysis.findings.filter((f) => f.rule === 'surface-boundary-invisible').map((f) => f.subject.selector)).toEqual([
      'CardView#card_melted',
    ]);

    const iosParsed = parseIosAccessibilityTree(
      {
        type: 'XCUIElementTypeApplication',
        name: 'MatrixApp',
        visible: true,
        enabled: true,
        frame: { x: 0, y: 0, width: vw, height: vh },
        children: [
          {
            type: 'XCUIElementTypeGroup',
            name: 'ios_card_melted',
            visible: true,
            enabled: true,
            frame: { x: rMelted.left, y: rMelted.top, width: rMelted.width, height: rMelted.height },
            children: [
              { type: 'XCUIElementTypeStaticText', name: 't1', label: 'A', visible: true, enabled: true, frame: { x: rMelted.left + 12, y: rMelted.top + 12, width: 40, height: 18 } },
              { type: 'XCUIElementTypeStaticText', name: 't2', label: 'B', visible: true, enabled: true, frame: { x: rMelted.left + 12, y: rMelted.top + 40, width: 40, height: 18 } },
            ],
          },
          {
            type: 'XCUIElementTypeGroup',
            name: 'ios_card_shadow',
            visible: true,
            enabled: true,
            frame: { x: rShadow.left, y: rShadow.top, width: rShadow.width, height: rShadow.height },
            children: [
              { type: 'XCUIElementTypeStaticText', name: 't3', label: 'C', visible: true, enabled: true, frame: { x: rShadow.left + 12, y: rShadow.top + 12, width: 40, height: 18 } },
              { type: 'XCUIElementTypeStaticText', name: 't4', label: 'D', visible: true, enabled: true, frame: { x: rShadow.left + 12, y: rShadow.top + 40, width: 40, height: 18 } },
            ],
          },
        ],
      },
      { screenWidthPt: vw, screenHeightPt: vh, scaleFactor: scale },
    );
    const iosRes = await analyzeCaptureSnapshot({
      platform: 'ios',
      unit: 'pt',
      scaleFactor: scale,
      target: 'ios://matrix/surface',
      title: 'iOS Surface',
      viewport: { id: 'ios', label: 'iOS', width: vw, height: vh },
      atoms: iosParsed.atoms,
      rawScreenshotPng: png,
    });
    expectOpticalEvaluated(iosRes.analysis, 2);
    expect(iosRes.analysis.findings.filter((f) => f.rule === 'surface-boundary-invisible').map((f) => f.subject.selector)).toEqual([
      'Group#ios_card_melted',
    ]);

    const macAdapted = adaptMacOSCaptureResponse(
      wrapMacCapture(vw, vh, scale, [
        makeMacNode('mac-card-melted', 'AXGroup', 'card', rMelted, { title: 'Melted Card' }),
        makeMacNode('mac-card-shadow', 'AXGroup', 'card', rShadow, { title: 'Shadow Card' }),
      ]),
      { screenshotPng: png },
    );
    const macRes = await analyzeCaptureSnapshot(unwrapMacSnapshot(macAdapted));
    expectOpticalEvaluated(macRes.analysis, 2);
    expect(macRes.analysis.findings.filter((f) => f.rule === 'surface-boundary-invisible').map((f) => f.subject.id)).toEqual([
      'macos-mac-card-melted',
    ]);
  });
});
