import { describe, expect, it } from 'vitest';
import { parseAndroidUiAutomatorXml } from '../../../src/adapters/android/extract.js';
import { parseIosAccessibilityTree } from '../../../src/adapters/ios/extract.js';
import { adaptMacOSCaptureResponse } from '../../../src/adapters/macos/mapper/snapshot.js';
import { analyzeAtomsAndOptical } from '../../../src/core/pipeline.js';
import type { VisualAtom } from '../../../src/core/types/atom.js';
import type { ProbeVerdict } from '../../../src/core/types/l0/extensions.js';
import { analyzeCaptureSnapshot } from '../../../src/runtime/node-pipeline.js';
import {
  box,
  expectTypographyMeasured,
  makeAtomFromSample,
  makeMacTypoNode,
  makeTypographySample,
  unwrapMacTypoSnapshot,
  wrapMacTypoCapture,
} from './_helpers.js';

describe('L0 Typography Matrix — text-line-box-cramped & column-control-height-inconsistent', () => {
  it('checks text-line-box-cramped: display >=24u (<0.90F vs >=0.90F), body-prose 24/22 TP, and circular dot vs square 16x16 "OK"', () => {
    const samples = [
      // 1. Display heading >= 24u (32px) θ - ε: leading 28.9px (0.903x >= 0.90x) -> Hard-Negative PASS
      //    (tight enough that mutating 0.90 -> 0.94 yields deficit 30.08 - 28.9 = 1.18 >= 1.0 and fails immediately!)
      makeTypographySample('disp-ok', 'page-title', 32, box(24, 20, 360, 60), {
        lineHeight: 28.9,
        lineCount: 2,
        label: 'Modern Display Heading Title',
      }),
      // 2. Display heading >= 24u (32px) θ + ε: leading 27.5px (0.859x < 0.90x, deficit 1.3 >= 1.0) -> TP (error)
      makeTypographySample('disp-cramped', 'page-title', 32, box(24, 96, 360, 56), {
        lineHeight: 27.5,
        lineCount: 2,
        label: 'Overlapping Display Heading Title',
      }),
      // 3. Regular body-prose at 24px / lineHeight 22px (NOT display heading -> requires 1.05 * 24 = 25.2) -> MUST FAIL!
      makeTypographySample('prose-24-22', 'body-prose', 24, box(24, 168, 360, 46), {
        lineHeight: 22,
        lineCount: 2,
        label: 'Large lead paragraph text that must keep comfortable leading between lines.',
      }),
      // 4. Single-line boxed control θ - ε: 14px in 16.2px box (>= 1.15 * 14 = 16.1) -> PASS
      makeTypographySample('ctrl-ok', 'button-solid', 14, box(24, 236, 120, 16.2), {
        lineCount: 1,
        label: 'Save',
      }),
      // 5. Single-line boxed control θ + ε: 14px in 15.4px box (< 16.1) -> FAIL (warn)
      makeTypographySample('ctrl-cramped', 'button-solid', 14, box(160, 236, 120, 15.4), {
        lineCount: 1,
        label: 'Save',
      }),
      // 6. Circular single-char indicator dot (14x14, label "3") -> Hard-Negative PASS
      makeTypographySample('dot-circular', 'button-solid', 13, box(300, 236, 14, 14), {
        lineCount: 1,
        label: '3',
      }),
      // 7. Square 16x16 control with 2-char label "OK" (not circular, label length 2 > 1) -> MUST FAIL!
      makeTypographySample('sq-ok-16', 'button-solid', 15, box(330, 236, 16, 16), {
        lineCount: 1,
        label: 'OK',
      }),
    ];

    const atoms = samples.map((s) =>
      makeAtomFromSample(
        s,
        s.sampleId === 'dot-circular'
          ? { isCircularControl: true, borderRadiusPx: 7 }
          : s.sampleId === 'sq-ok-16'
            ? { isCircularControl: false, borderRadiusPx: 2 }
            : {},
      ),
    );

    const verdicts: ProbeVerdict[] = [];
    const res = analyzeAtomsAndOptical({
      atoms,
      typographySamples: samples,
      viewport: { width: 640, height: 320 },
      platform: 'web',
      unit: 'px',
      probeVerdictsOut: verdicts,
      lang: 'en',
    });
    expectTypographyMeasured(res, samples.length);
    const cramped = res.findings.filter((f) => f.rule === 'text-line-box-cramped');
    expect(cramped.map((f) => f.subject.id).sort()).toEqual([
      'ctrl-cramped',
      'disp-cramped',
      'prose-24-22',
      'sq-ok-16',
    ]);
    expect(cramped.find((f) => f.subject.id === 'disp-cramped')?.severity).toBe('error');
    expect(cramped.find((f) => f.subject.id === 'prose-24-22')?.deltaPx).toBe(-3.2);
    expect(cramped.find((f) => f.subject.id === 'ctrl-cramped')?.severity).toBe('warn');
    expect(verdicts.some((v) => v.rule === 'text-line-box-cramped' && v.state === 'passed' && v.subject.id === 'disp-ok')).toBe(true);
    expect(verdicts.some((v) => v.rule === 'text-line-box-cramped' && v.state === 'passed' && v.subject.id === 'ctrl-ok')).toBe(true);
  });

  it('fills native 3-platform coverage (Android, iOS, macOS) for text-line-box-cramped via native parsers', async () => {
    // 1. Android UIAutomator XML -> parseAndroidUiAutomatorXml -> analyzeCaptureSnapshot
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<hierarchy rotation="0">
  <node index="0" class="android.widget.LinearLayout" package="com.matrix.typo" bounds="[0,0][1170,2532]">
    <node index="0" class="android.widget.TextView" resource-id="com.matrix.typo:id/tv_cramped" text="Multi-line body paragraph with overly tight leading on Android." font-size="16" line-height="15" line-count="3" bounds="[48,120][1080,260]"/>
    <node index="1" class="android.widget.TextView" resource-id="com.matrix.typo:id/tv_ok" text="Multi-line body paragraph with healthy comfortable leading on Android." font-size="16" line-height="24" line-count="3" bounds="[48,300][1080,480]"/>
  </node>
</hierarchy>`;
    const andParsed = parseAndroidUiAutomatorXml(xml, { density: 3, screenWidthPx: 1170, screenHeightPx: 2532 });
    const andRes = await analyzeCaptureSnapshot({
      platform: 'android',
      unit: 'dp',
      scaleFactor: 3,
      target: 'android://matrix/line-box',
      title: 'Android LineBox',
      viewport: { id: 'and', label: 'Android', width: 390, height: 844 },
      atoms: andParsed.atoms,
      typographySamples: andParsed.typographySamples,
    });
    expectTypographyMeasured(andRes.analysis, 2);
    const andCramped = andRes.analysis.findings.filter((f) => f.rule === 'text-line-box-cramped');
    expect(andCramped).toHaveLength(1);
    expect(andCramped[0].subject.selector).toContain('tv_cramped');
    expect(andCramped[0].typographyMetrics?.unit).toBe('dp');

    // 2. iOS Accessibility Tree -> parseIosAccessibilityTree -> analyzeCaptureSnapshot
    const iosParsed = parseIosAccessibilityTree(
      {
        type: 'XCUIElementTypeApplication',
        name: 'TypoApp',
        visible: true,
        enabled: true,
        frame: { x: 0, y: 0, width: 390, height: 844 },
        children: [
          {
            type: 'XCUIElementTypeStaticText',
            name: 'ios_prose_bad',
            label: 'Multi-line iOS paragraph whose line height is visibly cramped.',
            visible: true,
            enabled: true,
            frame: { x: 16, y: 60, width: 340, height: 48 },
            typography: { fontSize: 16, lineHeight: 15, lineCount: 3 },
          },
          {
            type: 'XCUIElementTypeStaticText',
            name: 'ios_prose_ok',
            label: 'Multi-line iOS paragraph whose line height is comfortable.',
            visible: true,
            enabled: true,
            frame: { x: 16, y: 140, width: 340, height: 72 },
            typography: { fontSize: 16, lineHeight: 24, lineCount: 3 },
          },
        ],
      },
      { screenWidthPt: 390, screenHeightPt: 844, scaleFactor: 3 },
    );
    const iosRes = await analyzeCaptureSnapshot({
      platform: 'ios',
      unit: 'pt',
      scaleFactor: 3,
      target: 'ios://matrix/line-box',
      title: 'iOS LineBox',
      viewport: { id: 'ios', label: 'iOS', width: 390, height: 844 },
      atoms: iosParsed.atoms,
      typographySamples: iosParsed.typographySamples,
    });
    expectTypographyMeasured(iosRes.analysis, 2);
    const iosCramped = iosRes.analysis.findings.filter((f) => f.rule === 'text-line-box-cramped');
    expect(iosCramped).toHaveLength(1);
    expect(iosCramped[0].subject.selector).toContain('ios_prose_bad');
    expect(iosCramped[0].typographyMetrics?.unit).toBe('pt');

    // 3. macOS AX Capture -> adaptMacOSCaptureResponse -> analyzeCaptureSnapshot
    const macAdapted = adaptMacOSCaptureResponse(
      wrapMacTypoCapture(800, 600, [
        makeMacTypoNode('mac-txt-bad', 'AXStaticText', 'text', box(24, 40, 360, 44), {
          value: 'Multi-line macOS paragraph with cramped line spacing.',
          typography: { fontSize: 16, lineHeight: 15, lineCount: 3 },
        }),
        makeMacTypoNode('mac-txt-ok', 'AXStaticText', 'text', box(24, 120, 360, 68), {
          value: 'Multi-line macOS paragraph with comfortable line spacing.',
          typography: { fontSize: 16, lineHeight: 24, lineCount: 3 },
        }),
      ]),
    );
    const macRes = await analyzeCaptureSnapshot(unwrapMacTypoSnapshot(macAdapted));
    expectTypographyMeasured(macRes.analysis, 2);
    const macCramped = macRes.analysis.findings.filter((f) => f.rule === 'text-line-box-cramped');
    expect(macCramped).toHaveLength(1);
    expect(macCramped[0].subject.selector).toContain('mac-txt-bad');
    expect(macCramped[0].typographyMetrics?.unit).toBe('pt');
  });

  it('checks column-control-height-inconsistent: role="button" div/a TP vs calendar div & logo link Hard-Negative, θ ± ε, and visualHeight vs hitHeight', () => {
    const mkColAtom = (
      id: string,
      top: number,
      height: number,
      overrides: Partial<VisualAtom> = {},
    ): VisualAtom => ({
      id,
      kind: 'control',
      subKind: 'button',
      tag: 'button',
      label: `button "${id}"`,
      text: id,
      selector: `#${id}`,
      regionId: 'main',
      directParentId: overrides.directParentId ?? 'col-1',
      ancestorAtomIds: [],
      hasDistinctSurface: true,
      fontSizePx: 14,
      rect: box(overrides.rect?.left ?? 24, top, overrides.rect?.width ?? 160, height),
      ...overrides,
    });

    const atoms: VisualAtom[] = [
      // 1. TP-Canonical: <div role="button"> & <a role="button"> in col-aria (36, 36, 36, 44 -> +8 error)
      mkColAtom('aria-1', 20, 36, { tag: 'div', role: 'button', directParentId: 'col-aria', rect: box(20, 20, 140, 36) }),
      mkColAtom('aria-2', 68, 36, { tag: 'a', role: 'button', directParentId: 'col-aria', rect: box(20, 68, 140, 36) }),
      mkColAtom('aria-3', 116, 36, { tag: 'div', role: 'button', directParentId: 'col-aria', rect: box(20, 116, 140, 36) }),
      mkColAtom('aria-4', 164, 44, { tag: 'a', role: 'button', directParentId: 'col-aria', rect: box(20, 164, 140, 44) }),

      // 2. Hard-Negative: plain calendar <div> blocks (no control subKind/role) and plain <a> / brand logo links -> 0 FP!
      mkColAtom('cal-1', 20, 32, { tag: 'div', subKind: undefined, controlTag: undefined, role: undefined, directParentId: 'col-cal', rect: box(180, 20, 140, 32) }),
      mkColAtom('cal-2', 64, 32, { tag: 'div', subKind: undefined, controlTag: undefined, role: undefined, directParentId: 'col-cal', rect: box(180, 64, 140, 32) }),
      mkColAtom('cal-3', 108, 60, { tag: 'div', subKind: undefined, controlTag: undefined, role: undefined, directParentId: 'col-cal', rect: box(180, 108, 140, 60) }),
      mkColAtom('logo-1', 20, 32, { tag: 'a', role: undefined, isBrandLogo: true, directParentId: 'col-link', rect: box(340, 20, 140, 32) }),
      mkColAtom('logo-2', 64, 32, { tag: 'a', role: undefined, directParentId: 'col-link', rect: box(340, 64, 140, 32) }),
      mkColAtom('logo-3', 108, 48, { tag: 'a', role: undefined, directParentId: 'col-link', rect: box(340, 108, 140, 48) }),

      // 3a. θ - ε isolating MIN_HEIGHT_DRIFT=4 (24, 24, 24, 27.5 -> delta=+3.5 < 4, ratio=1.146 >= 1.12) -> PASS
      mkColAtom('tol-1', 240, 24, { directParentId: 'col-tol', rect: box(20, 240, 140, 24) }),
      mkColAtom('tol-2', 276, 24, { directParentId: 'col-tol', rect: box(20, 276, 140, 24) }),
      mkColAtom('tol-3', 312, 24, { directParentId: 'col-tol', rect: box(20, 312, 140, 24) }),
      mkColAtom('tol-4', 348, 27.5, { directParentId: 'col-tol', rect: box(20, 348, 140, 27.5) }),

      // 3b. θ + ε isolating MIN_HEIGHT_DRIFT=4 (32, 32, 32, 36.5 -> delta=+4.5 >= 4, ratio=1.141 >= 1.12) -> FAIL (warn)
      mkColAtom('knife-1', 20, 32, { directParentId: 'col-knife', rect: box(500, 20, 120, 32) }),
      mkColAtom('knife-2', 64, 32, { directParentId: 'col-knife', rect: box(500, 64, 120, 32) }),
      mkColAtom('knife-3', 108, 32, { directParentId: 'col-knife', rect: box(500, 108, 120, 32) }),
      mkColAtom('knife-4', 152, 36.5, { directParentId: 'col-knife', rect: box(500, 152, 120, 36.5) }),

      // 4. visualHeight vs hitHeight separation:
      // 4a. Same visualHeight (36) despite expanded hitRect (48) -> 0 FP!
      mkColAtom('vis-ok-1', 240, 36, { directParentId: 'col-vis-ok', rect: box(180, 240, 140, 36), visualRect: box(180, 240, 140, 36), hitRect: box(180, 234, 140, 48) }),
      mkColAtom('vis-ok-2', 292, 36, { directParentId: 'col-vis-ok', rect: box(180, 292, 140, 36), visualRect: box(180, 292, 140, 36), hitRect: box(180, 292, 140, 36) }),
      mkColAtom('vis-ok-3', 344, 36, { directParentId: 'col-vis-ok', rect: box(180, 344, 140, 36), visualRect: box(180, 344, 140, 36), hitRect: box(180, 344, 140, 36) }),

      // 4b. Same layout rect (44) but visualRect height drifts (40, 40, 32 -> -8 error) -> MUST FAIL!
      mkColAtom('vis-bad-1', 240, 44, { directParentId: 'col-vis-bad', rect: box(340, 240, 140, 44), visualRect: box(340, 242, 140, 40) }),
      mkColAtom('vis-bad-2', 296, 44, { directParentId: 'col-vis-bad', rect: box(340, 296, 140, 44), visualRect: box(340, 298, 140, 40) }),
      mkColAtom('vis-bad-3', 352, 44, { directParentId: 'col-vis-bad', rect: box(340, 352, 140, 44), visualRect: box(340, 358, 140, 32) }),
    ];

    const verdicts: ProbeVerdict[] = [];
    const res = analyzeAtomsAndOptical({
      atoms,
      viewport: { width: 640, height: 480 },
      platform: 'web',
      unit: 'px',
      probeVerdictsOut: verdicts,
      lang: 'en',
    });
    const colFindings = res.findings.filter((f) => f.rule === 'column-control-height-inconsistent');
    expect(colFindings.map((f) => [f.subject.id, f.deltaPx, f.severity]).sort((a, b) => String(a[0]).localeCompare(String(b[0])))).toEqual([
      ['aria-4', 8, 'error'],
      ['knife-4', 4.5, 'warn'],
      ['vis-bad-3', -8, 'error'],
    ]);
    expect(verdicts.some((v) => v.rule === 'column-control-height-inconsistent' && v.state === 'passed' && v.subject.id === 'tol-4')).toBe(true);
    expect(verdicts.some((v) => v.rule === 'column-control-height-inconsistent' && v.state === 'passed' && v.subject.id === 'vis-ok-1')).toBe(true);
  });

  it('fills iOS, macOS, and Android native adapter coverage for column-control-height-inconsistent', async () => {
    // 1. iOS stacked TextFields (40, 40, 40, 32 -> -8pt)
    const iosParsed = parseIosAccessibilityTree(
      {
        type: 'XCUIElementTypeApplication',
        name: 'TypoApp',
        visible: true,
        enabled: true,
        frame: { x: 0, y: 0, width: 390, height: 844 },
        children: [
          { type: 'XCUIElementTypeTextField', name: 'ios_f1', value: 'First', visible: true, enabled: true, frame: { x: 24, y: 80, width: 240, height: 40 } },
          { type: 'XCUIElementTypeTextField', name: 'ios_f2', value: 'Second', visible: true, enabled: true, frame: { x: 24, y: 132, width: 240, height: 40 } },
          { type: 'XCUIElementTypeTextField', name: 'ios_f3', value: 'Third', visible: true, enabled: true, frame: { x: 24, y: 184, width: 240, height: 40 } },
          { type: 'XCUIElementTypeTextField', name: 'ios_f4', value: 'Fourth', visible: true, enabled: true, frame: { x: 24, y: 236, width: 240, height: 32 } },
        ],
      },
      { screenWidthPt: 390, screenHeightPt: 844, scaleFactor: 3 },
    );
    const iosRes = await analyzeCaptureSnapshot({
      platform: 'ios',
      unit: 'pt',
      scaleFactor: 3,
      target: 'ios://matrix/col-height',
      title: 'iOS Column Height',
      viewport: { id: 'ios', label: 'iOS', width: 390, height: 844 },
      atoms: iosParsed.atoms,
    });
    const iosCol = iosRes.analysis.findings.filter((f) => f.rule === 'column-control-height-inconsistent');
    expect(iosCol).toHaveLength(1);
    expect(iosCol[0].subject.selector).toContain('ios_f4');
    expect(iosCol[0].deltaPx).toBe(-8);

    // 2. macOS stacked AXTextFields (28, 28, 28, 36 -> +8pt)
    const macAdapted = adaptMacOSCaptureResponse(
      wrapMacTypoCapture(800, 600, [
        makeMacTypoNode('m-f1', 'AXTextField', 'field', box(24, 40, 220, 28), { label: 'Host' }),
        makeMacTypoNode('m-f2', 'AXTextField', 'field', box(24, 80, 220, 28), { label: 'Port' }),
        makeMacTypoNode('m-f3', 'AXTextField', 'field', box(24, 120, 220, 28), { label: 'User' }),
        makeMacTypoNode('m-f4', 'AXTextField', 'field', box(24, 160, 220, 36), { label: 'Path' }),
      ]),
    );
    const macRes = await analyzeCaptureSnapshot(unwrapMacTypoSnapshot(macAdapted));
    const macCol = macRes.analysis.findings.filter((f) => f.rule === 'column-control-height-inconsistent');
    expect(macCol).toHaveLength(1);
    expect(macCol[0].subject.id).toBe('macos-m-f4');
    expect(macCol[0].deltaPx).toBe(8);

    // 3. Android stacked EditTexts (44, 44, 44, 34 -> -10dp)
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<hierarchy rotation="0">
  <node index="0" class="android.widget.LinearLayout" package="com.matrix.typo" bounds="[0,0][1170,2532]">
    <node index="0" class="android.widget.EditText" resource-id="com.matrix.typo:id/et1" text="Host" enabled="true" bounds="[72,120][720,252]"/>
    <node index="1" class="android.widget.EditText" resource-id="com.matrix.typo:id/et2" text="Port" enabled="true" bounds="[72,288][720,420]"/>
    <node index="2" class="android.widget.EditText" resource-id="com.matrix.typo:id/et3" text="User" enabled="true" bounds="[72,456][720,588]"/>
    <node index="3" class="android.widget.EditText" resource-id="com.matrix.typo:id/et4" text="Path" enabled="true" bounds="[72,624][720,726]"/>
  </node>
</hierarchy>`;
    const andParsed = parseAndroidUiAutomatorXml(xml, { density: 3, screenWidthPx: 1170, screenHeightPx: 2532 });
    const andRes = await analyzeCaptureSnapshot({
      platform: 'android',
      unit: 'dp',
      scaleFactor: 3,
      target: 'android://matrix/col-height',
      title: 'Android Column Height',
      viewport: { id: 'and', label: 'Android', width: 390, height: 844 },
      atoms: andParsed.atoms,
    });
    const andCol = andRes.analysis.findings.filter((f) => f.rule === 'column-control-height-inconsistent');
    expect(andCol).toHaveLength(1);
    expect(andCol[0].subject.selector).toContain('et4');
    expect(andCol[0].deltaPx).toBe(-10);
  });
});
