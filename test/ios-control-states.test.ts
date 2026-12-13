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
          // Disabled tall Button -> must NOT be extracted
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
    expect(parsed.atoms.map((a) => [a.kind, a.text])).toEqual([['control', 'Edit']]);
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
});
