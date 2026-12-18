import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  analyzeAtomsAndOptical,
  createPixelImage,
  encodePng,
  loadIosDumpSnapshot,
  parseIosAccessibilityTree,
} from '../src/index.js';
import type { PixelImage } from '../src/index.js';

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
  // Two intentionally asymmetric lines of white ink (top gap 8pt, bottom gap 18pt)
  // to prove multiline wrapped buttons do NOT enter single-line optical checks.
  for (let i = 0; i < 10; i++) {
    fillRect(img, (box.left + 20 + i * 24) * scale, (box.top + 8) * scale, 16 * scale, 16 * scale, [255, 255, 255, 255]);
  }
  for (let i = 0; i < 6; i++) {
    fillRect(img, (box.left + 20 + i * 24) * scale, (box.top + 38) * scale, 16 * scale, 16 * scale, [255, 255, 255, 255]);
  }
}

function drawSingleLineShiftedPill(
  img: PixelImage,
  scale: number,
  box: { left: number; top: number; width: number; height: number },
): void {
  fillRect(img, box.left * scale, box.top * scale, box.width * scale, box.height * scale, [226, 238, 255, 255]);
  // Shifted down inside 34pt button: topGap=14pt, bottomGap=6pt -> asymmetry +8pt
  for (let i = 0; i < 4; i++) {
    fillRect(img, (box.left + 16 + i * 18) * scale, (box.top + 14) * scale, 12 * scale, 14 * scale, [15, 23, 42, 255]);
  }
}

describe('iOS control recognition: Dynamic Type wrapped buttons & long NavigationBar headings', () => {
  it('GAP-1 (WDA JSON, WDA XML, idb JSON): extracts 76pt Dynamic Type wrapped Button and catches 10pt overlap', () => {
    const wrappedLabel = '确认提交超大字号双语操作按钮 Confirm Large Font Action';
    const secondaryLabel = '次要操作按钮 Secondary Action';

    const wdaJson = {
      value: {
        type: 'XCUIElementTypeWindow',
        rect: { x: 0, y: 0, width: 393, height: 852 },
        children: [
          {
            type: 'XCUIElementTypeButton',
            label: wrappedLabel,
            rect: { x: 16, y: 120, width: 361, height: 76 },
          },
          {
            type: 'XCUIElementTypeButton',
            label: secondaryLabel,
            rect: { x: 16, y: 186, width: 361, height: 48 },
          },
        ],
      },
    };

    const wdaXml = `<XCUIElementTypeWindow x="0" y="0" width="393" height="852" visible="true">
      <XCUIElementTypeButton label="${wrappedLabel}" x="16" y="120" width="361" height="76" visible="true" enabled="true" />
      <XCUIElementTypeButton label="${secondaryLabel}" x="16" y="186" width="361" height="48" visible="true" enabled="true" />
    </XCUIElementTypeWindow>`;

    const idbJson = [
      {
        type: 'Application',
        role: 'AXApplication',
        frame: { x: 0, y: 0, width: 393, height: 852 },
        children: [
          {
            type: 'Button',
            role: 'AXButton',
            AXUniqueId: 'primary_cta',
            AXLabel: wrappedLabel,
            frame: { x: 16, y: 120, width: 361, height: 76 },
            children: [
              { type: 'Image', role: 'AXImage', frame: { x: 24, y: 142, width: 24, height: 24 } },
              { type: 'StaticText', role: 'AXStaticText', AXLabel: wrappedLabel, frame: { x: 56, y: 128, width: 305, height: 60 } },
            ],
          },
          {
            type: 'Button',
            role: 'AXButton',
            AXUniqueId: 'secondary_cta',
            AXLabel: secondaryLabel,
            frame: { x: 16, y: 186, width: 361, height: 48 },
          },
        ],
      },
    ];

    for (const payload of [wdaJson, wdaXml, idbJson]) {
      const parsed = parseIosAccessibilityTree(payload);
      expect(parsed.atoms).toHaveLength(2);
      expect(parsed.atoms[0].kind).toBe('control');
      expect(parsed.atoms[0].subKind).toBe('button');
      expect(parsed.atoms[0].isPillCandidate).toBeUndefined();
      expect(parsed.atoms[0].isWrappedActionLink).toBe(true);

      const { findings } = analyzeAtomsAndOptical({ ...parsed, platform: 'ios' });
      expect(findings.filter((f) => f.rule === 'element-overlap')).toMatchObject([
        {
          deltaPx: 10,
          spacingMetrics: { unit: 'pt' },
        },
      ]);
    }

    // Clean non-overlapping control: move secondary button below 196pt (y=212 -> 16pt gap)
    const cleanWdaJson = structuredClone(wdaJson);
    cleanWdaJson.value.children[1].rect.y = 212;
    const cleanParsed = parseIosAccessibilityTree(cleanWdaJson);
    expect(cleanParsed.atoms).toHaveLength(2);
    const cleanAnalysis = analyzeAtomsAndOptical({ ...cleanParsed, platform: 'ios' });
    expect(cleanAnalysis.findings.filter((f) => f.rule === 'element-overlap')).toEqual([]);
  });

  it('GAP-3 (WDA JSON, WDA XML, idb JSON): extracts long/wide NavigationBar & Toolbar headings and handles Back button cleanly', () => {
    const longTitle = 'Account Security & Two-Factor Authentication — 账户安全与双重验证';

    const wdaJson = {
      value: {
        type: 'XCUIElementTypeWindow',
        rect: { x: 0, y: 0, width: 852, height: 393 },
        children: [
          {
            type: 'XCUIElementTypeNavigationBar',
            rect: { x: 0, y: 0, width: 852, height: 52 },
            children: [
              {
                type: 'XCUIElementTypeButton',
                name: 'nav_back',
                label: 'Back',
                rect: { x: 8, y: 8, width: 64, height: 36 },
                children: [
                  {
                    type: 'XCUIElementTypeStaticText',
                    label: 'Back',
                    rect: { x: 24, y: 14, width: 40, height: 24 },
                  },
                ],
              },
              {
                type: 'XCUIElementTypeOther',
                rect: { x: 84, y: 8, width: 520, height: 36 },
                children: [
                  {
                    type: 'XCUIElementTypeStaticText',
                    label: longTitle,
                    rect: { x: 84, y: 12, width: 520, height: 28 },
                  },
                ],
              },
              {
                type: 'XCUIElementTypeButton',
                name: 'nav_save',
                label: 'Save',
                rect: { x: 780, y: 8, width: 56, height: 36 },
              },
            ],
          },
        ],
      },
    };

    const parsedJson = parseIosAccessibilityTree(wdaJson);
    expect(parsedJson.atoms.map((a) => [a.kind, a.text])).toEqual([
      ['control', 'Back'],
      ['heading', longTitle],
      ['control', 'Save'],
    ]);
    expect(parsedJson.atoms[1].inCardHeader).toBe(true);
    expect(parsedJson.atoms[1].inNavContainer).toBe(true);

    const cleanNav = analyzeAtomsAndOptical({ ...parsedJson, platform: 'ios' });
    expect(cleanNav.findings.filter((f) => f.rule === 'element-overlap')).toEqual([]);

    // Inject 10pt horizontal overlap between Back button (x=8..72) and long title (x=62..582)
    const collidingJson = structuredClone(wdaJson);
    collidingJson.value.children[0].children[1].children![0].rect.x = 62;
    const collidingParsed = parseIosAccessibilityTree(collidingJson);
    const collidingAnalysis = analyzeAtomsAndOptical({ ...collidingParsed, platform: 'ios' });
    expect(collidingAnalysis.findings.filter((f) => f.rule === 'element-overlap')).toMatchObject([
      {
        deltaPx: 10,
        spacingMetrics: { unit: 'pt' },
      },
    ]);

    // WDA XML & idb JSON (including Toolbar heading)
    const wdaXml = `<XCUIElementTypeWindow x="0" y="0" width="852" height="393" visible="true">
      <XCUIElementTypeToolbar x="0" y="0" width="852" height="52" visible="true">
        <XCUIElementTypeStaticText label="${longTitle}" x="16" y="12" width="380" height="28" visible="true" />
      </XCUIElementTypeToolbar>
    </XCUIElementTypeWindow>`;
    const parsedXml = parseIosAccessibilityTree(wdaXml);
    expect(parsedXml.atoms.map((a) => [a.kind, a.text])).toEqual([['heading', longTitle]]);

    const idbJson = [
      {
        type: 'Application',
        frame: { x: 0, y: 0, width: 852, height: 393 },
        children: [
          {
            type: 'NavigationBar',
            frame: { x: 0, y: 0, width: 852, height: 96 },
            children: [
              {
                type: 'StaticText',
                AXLabel: longTitle,
                frame: { x: 16, y: 44, width: 460, height: 42 },
              },
            ],
          },
        ],
      },
    ];
    const parsedIdb = parseIosAccessibilityTree(idbJson);
    expect(parsedIdb.atoms.map((a) => [a.kind, a.text])).toEqual([['heading', longTitle]]);
  });

  it('rejects large cards, ordinary body text, empty shells, invisible/disabled nodes, and nested duplicates', () => {
    const tree = {
      value: {
        type: 'XCUIElementTypeWindow',
        rect: { x: 0, y: 0, width: 393, height: 852 },
        children: [
          {
            type: 'XCUIElementTypeNavigationBar',
            rect: { x: 0, y: 0, width: 393, height: 52 },
            children: [
              // Empty shell inside NavigationBar -> must be ignored
              {
                type: 'XCUIElementTypeStaticText',
                label: '',
                value: '',
                name: '',
                rect: { x: 16, y: 12, width: 200, height: 28 },
              },
              // Invisible heading inside NavigationBar -> must be ignored
              {
                type: 'XCUIElementTypeStaticText',
                label: 'Hidden Nav Title',
                isVisible: false,
                rect: { x: 16, y: 12, width: 200, height: 28 },
              },
            ],
          },
          // Ordinary long body StaticText outside NavigationBar -> must NOT become heading/control
          {
            type: 'XCUIElementTypeStaticText',
            label: 'Account Security & Two-Factor Authentication — 普通正文说明段落内容',
            rect: { x: 16, y: 80, width: 340, height: 28 },
          },
          // Giant card-like Button (height 200 > 160) -> must NOT be extracted as control
          {
            type: 'XCUIElementTypeButton',
            label: 'Big Promotional Banner Card',
            rect: { x: 16, y: 120, width: 361, height: 200 },
          },
          // Composite card Button with multiple StaticText children -> must NOT be extracted as control
          {
            type: 'XCUIElementTypeButton',
            label: 'Order Summary',
            rect: { x: 16, y: 340, width: 361, height: 112 },
            children: [
              { type: 'XCUIElementTypeStaticText', label: 'Order #42', rect: { x: 28, y: 352, width: 200, height: 24 } },
              { type: 'XCUIElementTypeStaticText', label: 'Arriving tomorrow', rect: { x: 28, y: 384, width: 240, height: 20 } },
            ],
          },
          // Tall empty shell Button with only identifier -> must NOT be extracted
          {
            type: 'XCUIElementTypeButton',
            name: 'scrim_backdrop',
            label: '',
            value: '',
            rect: { x: 16, y: 470, width: 361, height: 96 },
          },
          // Disabled tall Button -> extracted as control with isDisabled: true for geometry coverage
          {
            type: 'XCUIElementTypeButton',
            label: 'Disabled Wrapped Action Button',
            isEnabled: false,
            rect: { x: 16, y: 580, width: 361, height: 76 },
          },
          // Invisible tall Button -> must NOT be extracted
          {
            type: 'XCUIElementTypeButton',
            label: 'Invisible Wrapped Action Button',
            isVisible: false,
            rect: { x: 16, y: 670, width: 361, height: 76 },
          },
          // Composite Button wrapping a real inner Button -> outer rejected, only inner extracted once
          {
            type: 'XCUIElementTypeButton',
            label: 'Outer Wrapper Card',
            rect: { x: 16, y: 670, width: 361, height: 100 },
            children: [
              {
                type: 'XCUIElementTypeButton',
                name: 'inner_edit',
                label: 'Edit',
                rect: { x: 280, y: 700, width: 80, height: 40 },
              },
            ],
          },
        ],
      },
    };

    const parsed = parseIosAccessibilityTree(tree);
    expect(parsed.atoms.map((a) => [a.kind, a.text, a.isDisabled])).toEqual([
      ['control', 'Disabled Wrapped Action Button', true],
      ['control', 'Edit', undefined],
    ]);
  });

  it('supports RTL layouts and fractional @3x logical coordinates', () => {
    const rtlTitle = 'إعدادات الأمان والمصادقة الثنائية لحساب المؤسسة بالكامل';
    const rtlPrimary = 'تأكيد إرسال الطلب بخط كبير متعدد الأسطر في النظام';
    const rtlSecondary = 'إلغاء الإجراء الحالي';

    const rtlTree = {
      value: {
        type: 'XCUIElementTypeWindow',
        rect: { x: 0, y: 0, width: 852, height: 393 },
        children: [
          {
            type: 'XCUIElementTypeNavigationBar',
            rect: { x: 0, y: 0, width: 852, height: 52 },
            children: [
              {
                type: 'XCUIElementTypeStaticText',
                label: rtlTitle,
                rect: { x: 220.333, y: 12.667, width: 540.333, height: 28.333 },
              },
              {
                type: 'XCUIElementTypeButton',
                label: 'رجوع',
                rect: { x: 780.667, y: 8.333, width: 63.333, height: 36.333 },
              },
            ],
          },
          {
            type: 'XCUIElementTypeButton',
            label: rtlPrimary,
            rect: { x: 16.333, y: 120.667, width: 360.333, height: 76.333 },
          },
          {
            type: 'XCUIElementTypeButton',
            label: rtlSecondary,
            rect: { x: 16.333, y: 187, width: 360.333, height: 48.333 },
          },
        ],
      },
    };

    const parsed = parseIosAccessibilityTree(rtlTree);
    expect(parsed.atoms.map((a) => a.kind)).toEqual(['heading', 'control', 'control', 'control']);
    expect(parsed.atoms[2].rect.height).toBe(76.33);
    expect(parsed.atoms[2].rect.bottom).toBe(197);

    const { findings } = analyzeAtomsAndOptical({ ...parsed, platform: 'ios' });
    expect(findings.filter((f) => f.rule === 'element-overlap')).toMatchObject([
      {
        deltaPx: 10,
        spacingMetrics: { unit: 'pt' },
      },
    ]);
  });

  it('excludes multiline wrapped buttons from single-line optical checks at @2x and @3x while preserving real single-line button optical detection', async () => {
    const dir = await mkdtemp(resolve(tmpdir(), 'ui-caliper-ios-states-'));
    try {
      for (const scale of [2, 3]) {
        const vw = 393;
        const vh = 852;
        const img = createPixelImage(vw * scale, vh * scale, [255, 255, 255, 255]);

        // 1. 76pt wrapped Dynamic Type button with intentionally asymmetric 2-line ink
        drawButtonWithTwoLines(img, scale, { left: 16, top: 120, width: 361, height: 76 });
        // 2. 60pt explicit-newline multiline button with asymmetric 2-line ink
        drawButtonWithTwoLines(img, scale, { left: 16, top: 220, width: 361, height: 60 });
        // 3. Normal single-line 34pt button with +8pt downward optical shift (positive control)
        drawSingleLineShiftedPill(img, scale, { left: 16, top: 320, width: 120, height: 34 });

        const tree = {
          value: {
            type: 'XCUIElementTypeWindow',
            rect: { x: 0, y: 0, width: vw, height: vh },
            children: [
              {
                type: 'XCUIElementTypeButton',
                name: 'wrapped_76pt',
                label: '确认提交超大字号双语操作按钮 Confirm Large Font Action',
                rect: { x: 16, y: 120, width: 361, height: 76 },
              },
              {
                type: 'XCUIElementTypeButton',
                name: 'explicit_newline_60pt',
                label: 'Line One\nLine Two',
                rect: { x: 16, y: 220, width: 361, height: 60 },
              },
              {
                type: 'XCUIElementTypeButton',
                name: 'single_line_pill',
                label: '立即提交',
                rect: { x: 16, y: 320, width: 120, height: 34 },
              },
            ],
          },
        };

        const treePath = resolve(dir, `tree-${scale}x.json`);
        const shotPath = resolve(dir, `shot-${scale}x.png`);
        await writeFile(treePath, JSON.stringify(tree), 'utf8');
        await writeFile(shotPath, encodePng(img));

        const snapshot = await loadIosDumpSnapshot({ treePath, screenshotPath: shotPath, scaleFactor: scale });
        expect(snapshot.scaleFactor).toBe(scale);
        expect(snapshot.atoms).toHaveLength(3);

        const result = analyzeAtomsAndOptical({
          atoms: snapshot.atoms,
          viewport: snapshot.viewport,
          decodedScreenshot: img,
          scaleFactor: scale,
          platform: 'ios',
          unit: 'pt',
        });

        const opticalSubjects = result.findings
          .filter((f) =>
            [
              'pill-text-vertical-asymmetry',
              'pill-text-horizontal-asymmetry',
              'pill-group-text-padding-drift',
            ].includes(f.rule),
          )
          .map((f) => f.subject.selector);

        expect(opticalSubjects).not.toContain('Button#wrapped_76pt');
        expect(opticalSubjects).not.toContain('Button#explicit_newline_60pt');
        expect(opticalSubjects).toContain('Button#single_line_pill');
      }
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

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

    // Clean baseline: all 3 wrapped 168pt buttons extracted once (child StaticText deduplicated), 0 drift/overlap
    const cleanParsed = parseIosAccessibilityTree(buildTree(false));
    expect(cleanParsed.viewport).toEqual({ width: 402, height: 874 });
    expect(cleanParsed.atoms).toHaveLength(3);
    expect(cleanParsed.atoms.every((a) => a.kind === 'control' && a.subKind === 'button')).toBe(true);
    expect(cleanParsed.atoms.every((a) => a.isWrappedActionLink === true && a.isPillCandidate === undefined)).toBe(true);

    const cleanResult = analyzeAtomsAndOptical({ ...cleanParsed, platform: 'ios', unit: 'pt' });
    expect(cleanResult.findings.filter((f) => f.rule === 'x-rail-left-drift')).toEqual([]);
    expect(cleanResult.findings.filter((f) => f.rule === 'element-overlap')).toEqual([]);

    // Fault: +8pt leading drift on action_secondary & 10pt vertical overlap between action_secondary and action_tertiary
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

    // @3x optical check: 168pt wrapped buttons do not trigger single-line optical asymmetry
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

    // Clean baseline: 16pt gap between title right (300.7) and trailing button left (316.7)
    const cleanParsed = parseIosAccessibilityTree(buildNavTree(316.7));
    expect(cleanParsed.atoms.map((a) => [a.kind, a.text, a.rect.width])).toEqual([
      ['heading', longTitle, 284.7],
      ['control', 'Done', 65.3],
    ]);
    // AX label stays full untruncated text even when UILabel visually ellipsizes; adapter preserves full text + measured rect.
    expect(cleanParsed.atoms[0].text).toBe(longTitle);
    expect(cleanParsed.atoms[0].inCardHeader).toBe(true);
    expect(cleanParsed.atoms[0].inNavContainer).toBe(true);

    const cleanResult = analyzeAtomsAndOptical({ ...cleanParsed, platform: 'ios', unit: 'pt' });
    expect(cleanResult.findings.filter((f) => f.rule === 'element-overlap')).toEqual([]);

    // Fault: trailing button overlaps title by 10pt (300.7 - 290.7)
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
          // iOS 27.2 fullscreen Toolbar (_UIFloatingBarContainerView) spanning full 402x874pt viewport
          {
            type: 'XCUIElementTypeToolbar',
            rect: { x: 0, y: 0, width: 402, height: 874 },
            children: [
              // Ordinary body text inside fullscreen Toolbar must NOT be promoted to heading
              {
                type: 'XCUIElementTypeStaticText',
                label: 'Ordinary body paragraph inside fullscreen toolbar wrapper',
                rect: { x: 16, y: 240, width: 370, height: 24 },
              },
              // Real bar button inside fullscreen Toolbar is still extracted, without false inNavContainer propagation
              {
                type: 'XCUIElementTypeButton',
                name: 'floating_done',
                label: 'Done',
                rect: { x: 316.7, y: 66.0, width: 65.3, height: 36.0 },
              },
            ],
          },
          // Tall promotional tile with short label (insufficient text to justify 168pt wrapped height)
          {
            type: 'XCUIElementTypeButton',
            name: 'promo_short_label',
            label: 'Summer Sale',
            rect: { x: 16, y: 280, width: 370, height: 168 },
          },
          // Tall hero-image card button with large media Image child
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
          // Tall card button whose sole StaticText occupies only a small caption strip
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
          // Over-height card button (> 220pt cap) even with long text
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

  it('propagates real control ancestry so unextracted/disabled NavigationBar & Toolbar Buttons never promote inner StaticText to heading', () => {
    const navTitle = 'Account Security & Billing Preferences Overview';

    for (const barType of ['XCUIElementTypeNavigationBar', 'XCUIElementTypeToolbar'] as const) {
      for (const [btnHeight, enabled] of [
        [36, false],
        [111, true],
        [124, true],
        [168, true],
        [221, true],
      ] as const) {
        const tree = {
          value: {
            type: 'XCUIElementTypeWindow',
            rect: { x: 0, y: 0, width: 402, height: 874 },
            children: [
              {
                type: barType,
                rect: { x: 0, y: 60, width: 402, height: Math.max(48, btnHeight + 12) },
                children: [
                  {
                    type: 'XCUIElementTypeButton',
                    name: 'nav_back',
                    label: 'Back',
                    enabled,
                    rect: { x: 16, y: 66, width: 370, height: btnHeight },
                    children: [
                      {
                        type: 'XCUIElementTypeOther',
                        rect: { x: 24, y: 70, width: 130, height: 28 },
                        children: [
                          {
                            type: 'XCUIElementTypeStaticText',
                            label: 'Back',
                            rect: { x: 28, y: 72, width: 120, height: 24 },
                          },
                        ],
                      },
                    ],
                  },
                ],
              },
            ],
          },
        };

        const parsed = parseIosAccessibilityTree(tree);
        if (!enabled) {
          expect(parsed.atoms.map((a) => [a.kind, a.text, a.isDisabled])).toEqual([
            ['control', 'Back', true],
          ]);
        } else {
          expect(parsed.atoms).toEqual([]);
        }
      }
    }

    // Sibling real NavigationBar title & enabled trailing button still extract cleanly and detect overlap,
    // even alongside a disabled Back button and an oversized SearchField whose inner StaticText must stay ignored.
    const buildMixedNavTree = (doneX: number) => ({
      value: {
        type: 'XCUIElementTypeWindow',
        rect: { x: 0, y: 0, width: 402, height: 874 },
        children: [
          {
            type: 'XCUIElementTypeNavigationBar',
            rect: { x: 0, y: 54, width: 402, height: 96 },
            children: [
              {
                type: 'XCUIElementTypeButton',
                name: 'disabled_back',
                label: 'Back',
                enabled: false,
                rect: { x: 16, y: 66, width: 64, height: 36 },
                children: [
                  {
                    type: 'XCUIElementTypeStaticText',
                    label: 'Back',
                    rect: { x: 28, y: 72, width: 40, height: 24 },
                  },
                ],
              },
              {
                type: 'XCUIElementTypeSearchField',
                name: 'tall_search',
                label: 'Search',
                rect: { x: 16, y: 108, width: 370, height: 72 },
                children: [
                  {
                    type: 'XCUIElementTypeStaticText',
                    label: 'Search settings',
                    rect: { x: 28, y: 124, width: 160, height: 24 },
                  },
                ],
              },
              {
                type: 'XCUIElementTypeStaticText',
                label: navTitle,
                rect: { x: 88, y: 72, width: 220, height: 24 },
              },
              {
                type: 'XCUIElementTypeButton',
                name: 'nav_done',
                label: 'Done',
                rect: { x: doneX, y: 66, width: 64, height: 36 },
              },
            ],
          },
        ],
      },
    });

    const cleanMixed = parseIosAccessibilityTree(buildMixedNavTree(322));
    expect(cleanMixed.atoms.map((a) => [a.kind, a.text, a.isDisabled])).toEqual([
      ['control', 'Back', true],
      ['heading', navTitle, undefined],
      ['control', 'Done', undefined],
    ]);
    expect(
      analyzeAtomsAndOptical({ ...cleanMixed, platform: 'ios', unit: 'pt' }).findings.filter(
        (f) => f.rule === 'element-overlap',
      ),
    ).toEqual([]);

    const collidingMixed = parseIosAccessibilityTree(buildMixedNavTree(298));
    expect(
      analyzeAtomsAndOptical({ ...collidingMixed, platform: 'ios', unit: 'pt' }).findings.filter(
        (f) => f.rule === 'element-overlap',
      ),
    ).toMatchObject([{ deltaPx: 10, spacingMetrics: { unit: 'pt' } }]);
  });

  it('retains legitimate 111/124/168pt buttons with smaller centered child StaticText and catches overlap while still rejecting caption-strip cards', () => {
    const cases = [
      { height: 111, childHeight: 36, label: 'Continue to Checkout' },
      { height: 124, childHeight: 48, label: 'Confirm multi-line large font action request' },
      { height: 168, childHeight: 64, label: 'Confirm multi-line large font action request' },
    ] as const;

    for (const c of cases) {
      const childTop = 100 + (c.height - c.childHeight) / 2;
      const buildTree = (overlapPt: number) => ({
        value: {
          type: 'XCUIElementTypeWindow',
          rect: { x: 0, y: 0, width: 402, height: 874 },
          children: [
            {
              type: 'XCUIElementTypeButton',
              name: `cta_${c.height}`,
              label: c.label,
              rect: { x: 16, y: 100, width: 370, height: c.height },
              children: [
                {
                  type: 'XCUIElementTypeStaticText',
                  label: c.label,
                  rect: { x: 30, y: childTop, width: 342, height: c.childHeight },
                },
              ],
            },
            {
              type: 'XCUIElementTypeButton',
              name: 'cta_cancel',
              label: 'Cancel',
              rect: { x: 16, y: 100 + c.height - overlapPt, width: 370, height: 48 },
            },
          ],
        },
      });

      const cleanParsed = parseIosAccessibilityTree(buildTree(-16));
      expect(cleanParsed.atoms.map((a) => [a.kind, a.subKind, a.selector])).toEqual([
        ['control', 'button', `Button#cta_${c.height}`],
        ['control', 'button', 'Button#cta_cancel'],
      ]);
      expect(cleanParsed.atoms[0].isWrappedActionLink).toBe(true);
      expect(
        analyzeAtomsAndOptical({ ...cleanParsed, platform: 'ios', unit: 'pt' }).findings.filter(
          (f) => f.rule === 'element-overlap',
        ),
      ).toEqual([]);

      const collidingParsed = parseIosAccessibilityTree(buildTree(10));
      expect(
        analyzeAtomsAndOptical({ ...collidingParsed, platform: 'ios', unit: 'pt' }).findings.filter(
          (f) => f.rule === 'element-overlap',
        ),
      ).toMatchObject([{ deltaPx: 10, spacingMetrics: { unit: 'pt' } }]);
    }

    // Negative counterexamples: off-center bottom caption strip & tiny centered caption in 168pt cards must remain rejected
    const cardCounterexamples = {
      value: {
        type: 'XCUIElementTypeWindow',
        rect: { x: 0, y: 0, width: 402, height: 874 },
        children: [
          {
            type: 'XCUIElementTypeButton',
            name: 'bottom_caption_card',
            label: 'Confirm multi-line large font action request',
            rect: { x: 16, y: 100, width: 370, height: 168 },
            children: [
              {
                type: 'XCUIElementTypeStaticText',
                label: 'Confirm multi-line large font action request',
                rect: { x: 24, y: 210, width: 350, height: 48 },
              },
            ],
          },
          {
            type: 'XCUIElementTypeButton',
            name: 'tiny_centered_caption_card',
            label: 'Confirm multi-line large font action request',
            rect: { x: 16, y: 300, width: 370, height: 168 },
            children: [
              {
                type: 'XCUIElementTypeStaticText',
                label: 'Confirm multi-line large font action request',
                rect: { x: 24, y: 372, width: 350, height: 24 },
              },
            ],
          },
        ],
      },
    };
    expect(parseIosAccessibilityTree(cardCounterexamples).atoms).toEqual([]);
  });
});
