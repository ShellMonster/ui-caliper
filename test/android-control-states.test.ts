import { describe, expect, it } from 'vitest';
import {
  analyzeAtomsAndOptical,
  createPixelImage,
  parseAndroidUiAutomatorXml,
} from '../src/index.js';
import type { PixelImage } from '../src/index.js';

function paintRect(
  img: PixelImage,
  x: number,
  y: number,
  w: number,
  h: number,
  rgba: readonly [number, number, number, number],
): void {
  const x0 = Math.max(0, Math.floor(x));
  const y0 = Math.max(0, Math.floor(y));
  const x1 = Math.min(img.width, Math.ceil(x + w));
  const y1 = Math.min(img.height, Math.ceil(y + h));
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

describe('Android control state recognition — GAP-1: multi-line large-font Button', () => {
  it('extracts 76 dp multi-line large-font Button and detects 10 dp overlap', () => {
    const xml = `<hierarchy rotation="0"><node class="android.widget.FrameLayout" bounds="[0,0][1080,2400]">
      <node class="android.widget.Button" text="确认提交超大字号双语操作按钮 Confirm Large Font Action" clickable="true" bounds="[48,360][1032,588]"/>
      <node class="android.widget.Button" text="次要操作按钮 Secondary Action" clickable="true" bounds="[48,558][1032,702]"/>
    </node></hierarchy>`;
    const parsed = parseAndroidUiAutomatorXml(xml, { density: 3 });
    expect(parsed.atoms).toHaveLength(2);
    expect(parsed.atoms[0]).toMatchObject({
      kind: 'control',
      subKind: 'button',
      isPillCandidate: undefined,
      isWrappedActionLink: true,
    });
    expect(parsed.atoms[1]).toMatchObject({
      kind: 'control',
      subKind: 'button',
      isPillCandidate: true,
      isWrappedActionLink: undefined,
    });

    const { findings } = analyzeAtomsAndOptical({ ...parsed, platform: 'android' });
    expect(findings.filter((f) => f.rule === 'element-overlap')).toMatchObject([{
      deltaPx: 10,
      spacingMetrics: { unit: 'dp' },
    }]);
  });

  it('verifies +8 dp vertical asymmetry on single-line Button while exempting multi-line Buttons via decodedScreenshot', () => {
    const density = 1;
    const drawButton = (img: PixelImage, yTop: number, height: number, twoBandInk: boolean) => {
      paintRect(img, 16, yTop, 120, height, [226, 238, 255, 255]);
      // Paint glyph-like dark ink blocks shifted toward the bottom:
      // for height=34, ink y=[yTop+14, yTop+28) => topPad=14, bottomPad=6 => +8 dp vertical asymmetry.
      for (let gx = 32; gx < 104; gx += 18) {
        paintRect(img, gx, yTop + 14, 12, 14, [15, 23, 42, 255]);
        if (twoBandInk) {
          paintRect(img, gx, yTop + 38, 12, 14, [15, 23, 42, 255]);
        }
      }
    };

    // 1. Positive control: single-line Button with off-center ink triggers real +8 dp vertical asymmetry.
    const singleXml = `<hierarchy rotation="0"><node class="android.widget.FrameLayout" bounds="[0,0][360,800]">
      <node class="android.widget.Button" text="Save" clickable="true" bounds="[16,100][136,134]"/>
    </node></hierarchy>`;
    const singleParsed = parseAndroidUiAutomatorXml(singleXml, { density });
    expect(singleParsed.atoms).toHaveLength(1);
    expect(singleParsed.atoms[0]).toMatchObject({
      kind: 'control',
      subKind: 'button',
      isPillCandidate: true,
      isWrappedActionLink: undefined,
    });
    const singleImg = createPixelImage(360, 800, [255, 255, 255, 255]);
    drawButton(singleImg, 100, 34, false);
    const singleRes = analyzeAtomsAndOptical({
      ...singleParsed,
      platform: 'android',
      decodedScreenshot: singleImg,
      scaleFactor: density,
    });
    expect(
      singleRes.findings.filter((f) => f.rule === 'pill-text-vertical-asymmetry'),
    ).toMatchObject([
      {
        rule: 'pill-text-vertical-asymmetry',
        subject: { text: 'Save' },
        deltaPx: 8,
      },
    ]);

    // 2. Multi-line exemption: 76 dp wrapped Button and explicit-newline Button both skip single-line optical rules.
    const multiXml = `<hierarchy rotation="0"><node class="android.widget.FrameLayout" bounds="[0,0][360,800]">
      <node class="android.widget.Button" text="Wrapped Large Font Action Button Label" clickable="true" bounds="[16,100][136,176]"/>
      <node class="android.widget.Button" text="Line 1&#10;Line 2" clickable="true" bounds="[16,240][136,274]"/>
    </node></hierarchy>`;
    const multiParsed = parseAndroidUiAutomatorXml(multiXml, { density });
    expect(multiParsed.atoms).toHaveLength(2);
    expect(
      multiParsed.atoms.every(
        (a) => a.isWrappedActionLink === true && a.isPillCandidate === undefined,
      ),
    ).toBe(true);
    const multiImg = createPixelImage(360, 800, [255, 255, 255, 255]);
    drawButton(multiImg, 100, 76, true);
    drawButton(multiImg, 240, 34, false);
    const multiRes = analyzeAtomsAndOptical({
      ...multiParsed,
      platform: 'android',
      decodedScreenshot: multiImg,
      scaleFactor: density,
    });
    const opticalRules = multiRes.findings.filter(
      (f) =>
        f.rule === 'pill-text-vertical-asymmetry' ||
        f.rule === 'pill-text-horizontal-asymmetry',
    );
    expect(opticalRules).toEqual([]);
  });

  it('enforces multi-line Button height cap and role/text evidence', () => {
    const xml = `<hierarchy rotation="0"><node class="android.widget.FrameLayout" bounds="[0,0][1080,2400]">
      <node class="android.widget.Button" text="Exact 120 dp boundary" clickable="true" bounds="[48,120][1032,480]"/>
      <node class="android.widget.Button" text="Oversized 124 dp banner" clickable="true" bounds="[48,540][1032,912]"/>
      <node class="android.widget.Button" text="" clickable="true" bounds="[48,960][1032,1188]"/>
      <node class="android.widget.ImageButton" content-desc="Tall image button" clickable="true" bounds="[48,1240][1032,1468]"/>
    </node></hierarchy>`;
    const parsed = parseAndroidUiAutomatorXml(xml, { density: 3 });
    expect(parsed.atoms.map((a) => a.text)).toEqual(['Exact 120 dp boundary']);
  });
});

describe('Android control state recognition — GAP-2: full-bleed Compose clickable ViewGroup', () => {
  it('extracts full-bleed Compose clickable ViewGroup (> 94% vw) and detects 8 dp overlap', () => {
    const xml = `<hierarchy rotation="0"><node class="android.widget.FrameLayout" bounds="[0,0][1080,2400]">
      <node class="android.view.ViewGroup" clickable="true" bounds="[0,360][1080,504]">
        <node class="android.widget.TextView" text="Full-Bleed Row 1" clickable="false" bounds="[48,396][600,468]"/>
      </node>
      <node class="android.view.ViewGroup" clickable="true" bounds="[0,480][1080,624]">
        <node class="android.widget.TextView" text="Full-Bleed Row 2" clickable="false" bounds="[48,516][600,588]"/>
      </node>
    </node></hierarchy>`;
    const parsed = parseAndroidUiAutomatorXml(xml, { density: 3 });
    expect(parsed.atoms.map((a) => a.text)).toEqual(['Full-Bleed Row 1', 'Full-Bleed Row 2']);
    expect(parsed.atoms.every((a) => a.isPillCandidate === undefined)).toBe(true);

    const { findings } = analyzeAtomsAndOptical({ ...parsed, platform: 'android' });
    expect(findings.filter((f) => f.rule === 'element-overlap')).toMatchObject([{
      deltaPx: 8,
      spacingMetrics: { unit: 'dp' },
    }]);
  });

  it('produces no overlap findings for clean full-bleed Compose rows and rejects structural shells', () => {
    const deepChildren = Array.from({ length: 13 }, (_, idx) =>
      `<node class="android.widget.TextView" text="Leaf ${idx}" clickable="false" bounds="[48,1200][300,1240]"/>`,
    ).join('');
    const xml = `<hierarchy rotation="0"><node class="android.widget.FrameLayout" bounds="[0,0][1080,2400]">
      <node class="android.view.ViewGroup" clickable="true" bounds="[0,360][1080,504]">
        <node class="android.widget.TextView" text="Clean Row 1" clickable="false" bounds="[48,396][600,468]"/>
      </node>
      <node class="android.view.ViewGroup" clickable="true" bounds="[0,528][1080,720]">
        <node class="android.widget.TextView" text="Boundary 64 dp Row" clickable="false" bounds="[48,564][600,684]"/>
      </node>
      <node class="android.view.ViewGroup" clickable="true" bounds="[0,744][1080,948]">
        <node class="android.widget.TextView" text="Too Tall 68 dp Container" clickable="false" bounds="[48,780][600,852]"/>
      </node>
      <node class="android.view.ViewGroup" clickable="true" bounds="[0,960][1080,1032]">
        <node class="android.widget.TextView" text="Too Thin 24 dp Strip" clickable="false" bounds="[48,966][600,1026]"/>
      </node>
      <node class="android.view.ViewGroup" clickable="true" bounds="[0,1050][1080,1194]"/>
      <node class="android.widget.ScrollView" clickable="true" bounds="[0,1200][1080,1344]">
        <node class="android.widget.TextView" text="Scroll Structural Shell" clickable="false" bounds="[48,1236][600,1308]"/>
      </node>
      <node class="android.view.ViewGroup" clickable="true" bounds="[0,1368][1080,1512]">${deepChildren}</node>
      <node class="android.view.ViewGroup" clickable="true" bounds="[0,1536][1080,1680]">
        <node class="android.widget.TextView" text="Row With Nested Button" clickable="false" bounds="[48,1572][540,1644]"/>
        <node class="android.widget.Button" text="Action" clickable="true" bounds="[720,1536][1032,1680]"/>
      </node>
    </node></hierarchy>`;
    const parsed = parseAndroidUiAutomatorXml(xml, { density: 3 });
    expect(parsed.atoms.map((a) => a.text)).toEqual([
      'Clean Row 1',
      'Boundary 64 dp Row',
      'Action',
    ]);
    const { findings } = analyzeAtomsAndOptical({ ...parsed, platform: 'android' });
    expect(findings.filter((f) => f.rule === 'element-overlap' || f.rule === 'touch-target-too-small')).toEqual([]);
  });
});

describe('Android control state recognition — GAP-3: long localized Toolbar heading', () => {
  it('extracts long localized Toolbar heading (> 40 chars) and 2-line wrapped Toolbar title', () => {
    const longTitle = 'Account Security & Two-Factor Authentication — 账户安全与双重验证';
    const twoLineTitle = 'Organization Billing, Invoices, Tax Certificates & Regional Compliance Settings';
    const xml = `<hierarchy rotation="1"><node class="android.widget.FrameLayout" bounds="[0,0][2400,1080]">
      <node class="androidx.appcompat.widget.Toolbar" bounds="[0,0][2400,192]">
        <node class="android.widget.TextView" text="${longTitle}" bounds="[48,36][1200,132]"/>
        <node class="android.widget.TextView" text="${twoLineTitle}" bounds="[1248,0][2352,192]"/>
      </node>
    </node></hierarchy>`;
    const parsed = parseAndroidUiAutomatorXml(xml, { density: 3 });
    expect(parsed.atoms.map((a) => ({ kind: a.kind, text: a.text, inNav: a.inNavContainer }))).toEqual([
      { kind: 'heading', text: longTitle, inNav: true },
      { kind: 'heading', text: twoLineTitle, inNav: true },
    ]);
  });

  it('rejects ordinary long body text, Toolbar subtitles, and over-limit Toolbar paragraphs', () => {
    const exact120 = 'A'.repeat(120);
    const over121 = 'B'.repeat(121);
    const xml = `<hierarchy rotation="0"><node class="android.widget.FrameLayout" bounds="[0,0][1080,2400]">
      <node class="androidx.appcompat.widget.Toolbar" bounds="[0,0][1080,420]">
        <node class="android.widget.TextView" text="${exact120}" bounds="[48,18][1032,114]"/>
        <node class="android.widget.TextView" text="${over121}" bounds="[48,120][1032,216]"/>
        <node class="android.widget.TextView" resource-id="app:id/toolbar_subtitle" text="Secondary subtitle text in toolbar" bounds="[48,222][1032,294]"/>
        <node class="android.widget.TextView" text="Too Tall 68 dp Header Text" bounds="[48,200][1032,404]"/>
      </node>
      <node class="android.widget.TextView" text="Ordinary long body paragraph text outside any toolbar or heading container" bounds="[48,480][1032,576]"/>
      <node class="android.widget.TextView" resource-id="app:id/section_title" text="Short Section Title" bounds="[48,600][600,684]"/>
      <node class="android.widget.TextView" resource-id="app:id/article_title" text="Over forty characters section title outside any toolbar container" bounds="[48,700][1032,784]"/>
    </node></hierarchy>`;
    const parsed = parseAndroidUiAutomatorXml(xml, { density: 3 });
    expect(parsed.atoms.map((a) => ({ kind: a.kind, text: a.text }))).toEqual([
      { kind: 'heading', text: exact120 },
      { kind: 'heading', text: 'Short Section Title' },
    ]);
  });

  it('keeps package-qualified title resource-ids (e.g. bodyfit:id/title) and detects 10 dp overlap, while rejecting toolbar status text and nested clickable labels', () => {
    // 1. Package name containing "body" must not exclude entry name "title", preserving 10 dp overlap with Done.
    const overlapXml = `<hierarchy rotation="0"><node class="android.widget.FrameLayout" bounds="[0,0][360,800]">
      <node class="android.widget.Toolbar" bounds="[0,100][360,148]">
        <node class="android.widget.TextView" resource-id="com.example.bodyfit:id/title" text="Account" bounds="[30,108][200,140]"/>
        <node class="android.widget.Button" text="Done" clickable="true" bounds="[190,100][245,148]"/>
      </node>
    </node></hierarchy>`;
    const overlapParsed = parseAndroidUiAutomatorXml(overlapXml, { density: 1 });
    expect(overlapParsed.atoms.map((a) => ({ kind: a.kind, text: a.text }))).toEqual([
      { kind: 'heading', text: 'Account' },
      { kind: 'control', text: 'Done' },
    ]);
    const overlapAnalysis = analyzeAtomsAndOptical({ ...overlapParsed, platform: 'android' });
    expect(overlapAnalysis.findings.filter((f) => f.rule === 'element-overlap')).toMatchObject([
      {
        subject: { text: 'Account' },
        deltaPx: 10,
        spacingMetrics: { unit: 'dp' },
      },
    ]);

    // 2. Ordinary long status text in Toolbar (non-title resource-id) must not become a heading.
    const statusXml = `<hierarchy rotation="0"><node class="android.widget.FrameLayout" bounds="[0,0][360,800]">
      <node class="android.widget.Toolbar" bounds="[0,100][360,148]">
        <node class="android.widget.TextView" resource-id="app:id/last_updated" text="Last updated yesterday by the workspace administrator" bounds="[30,108][300,140]"/>
      </node>
    </node></hierarchy>`;
    expect(parseAndroidUiAutomatorXml(statusXml, { density: 1 }).atoms).toEqual([]);

    // 3. Long TextView inside a clickable control in Toolbar must not also be extracted as a heading.
    const nestedControlXml = `<hierarchy rotation="0"><node class="android.widget.FrameLayout" bounds="[0,0][360,800]">
      <node class="android.widget.Toolbar" bounds="[0,100][360,148]">
        <node class="android.widget.FrameLayout" clickable="true" bounds="[16,100][344,148]">
          <node class="android.widget.TextView" text="Click to change your workspace and notification settings" bounds="[30,108][300,140]"/>
        </node>
      </node>
    </node></hierarchy>`;
    const nestedParsed = parseAndroidUiAutomatorXml(nestedControlXml, { density: 1 });
    expect(nestedParsed.atoms.map((a) => ({ kind: a.kind, text: a.text }))).toEqual([
      { kind: 'control', text: 'Click to change your workspace and notification settings' },
    ]);
  });

  it('preserves ordinary short Toolbar titles with arbitrary resource-ids and detects 10 dp overlap with Done', () => {
    for (const resId of [
      'app:id/screen_name',
      'app:id/top_label',
      'app:id/tv_main',
      'app:id/abc123',
      'com.example.bodyfit:id/title',
      '',
    ]) {
      const resIdAttr = resId ? ` resource-id="${resId}"` : '';
      const xml = `<hierarchy rotation="0"><node class="android.widget.FrameLayout" bounds="[0,0][360,800]">
        <node class="android.widget.Toolbar" bounds="[0,100][360,148]">
          <node class="android.widget.TextView"${resIdAttr} text="Account" bounds="[30,108][200,140]"/>
          <node class="android.widget.Button" text="Done" clickable="true" bounds="[190,100][245,148]"/>
        </node>
      </node></hierarchy>`;
      const parsed = parseAndroidUiAutomatorXml(xml, { density: 1 });
      expect(parsed.atoms.map((a) => ({ kind: a.kind, text: a.text }))).toEqual([
        { kind: 'heading', text: 'Account' },
        { kind: 'control', text: 'Done' },
      ]);
      const { findings } = analyzeAtomsAndOptical({ ...parsed, platform: 'android' });
      expect(findings.filter((f) => f.rule === 'element-overlap')).toMatchObject([
        {
          subject: { text: 'Account' },
          deltaPx: 10,
          spacingMetrics: { unit: 'dp' },
        },
      ]);
    }
  });
});

describe('Android control state recognition — GAP-4: independently clickable ImageView touch-target risk', () => {
  it('flags AX-bounds touch-target-too-small risk on 20x20 dp independently clickable ImageView', () => {
    const xml = `<hierarchy rotation="0"><node class="android.widget.FrameLayout" bounds="[0,0][1080,2400]">
      <node class="android.view.ViewGroup" clickable="true" bounds="[48,360][1032,504]">
        <node class="android.widget.TextView" text="Notifications" clickable="false" bounds="[72,396][540,468]"/>
        <node class="android.widget.ImageView" content-desc="Info" clickable="true" bounds="[936,402][996,462]"/>
      </node>
    </node></hierarchy>`;
    const parsed = parseAndroidUiAutomatorXml(xml, { density: 3 });
    expect(parsed.atoms.map((a) => ({ text: a.text, controlTag: a.controlTag, isPill: a.isPillCandidate }))).toEqual([
      { text: 'Notifications', controlTag: undefined, isPill: undefined },
      { text: 'Info', controlTag: 'icon-button', isPill: undefined },
    ]);
    expect(parsed.atoms[1].ancestorAtomIds).toEqual([parsed.atoms[0].id]);
    expect(parsed.atoms[1].regionId).not.toBe(parsed.atoms[0].regionId);

    const { findings } = analyzeAtomsAndOptical({ ...parsed, platform: 'android' });
    expect(findings.filter((f) => f.rule === 'element-overlap' || f.rule === 'element-crowded')).toEqual([]);
    expect(findings.filter((f) => f.rule === 'touch-target-too-small')).toMatchObject([{
      subject: { text: 'Info', rect: { width: 20, height: 20 } },
      deltaPx: -28,
      spacingMetrics: { unit: 'dp', evidenceSource: 'accessibility-tree', expectedPx: 48 },
    }]);
  });

  it('distinguishes parent hit target with decorative child from independent clickable icon actions', () => {
    const xml = `<hierarchy rotation="0"><node class="android.widget.FrameLayout" bounds="[0,0][1080,2400]">
      <node class="android.view.ViewGroup" clickable="true" bounds="[48,360][1032,504]">
        <node class="android.widget.TextView" text="Notifications" clickable="false" bounds="[72,396][540,468]"/>
        <node class="android.widget.ImageView" content-desc="Decorative Chevron" clickable="false" bounds="[936,402][996,462]"/>
      </node>
    </node></hierarchy>`;
    const parsed = parseAndroidUiAutomatorXml(xml, { density: 3 });
    expect(parsed.atoms.map((a) => a.text)).toEqual(['Notifications']);

    const { findings } = analyzeAtomsAndOptical({ ...parsed, platform: 'android' });
    expect(findings.filter((f) => f.rule === 'touch-target-too-small')).toEqual([]);
  });

  it('enforces size, aspect-ratio, and label boundaries for clickable ImageView and ImageButton', () => {
    const xml = `<hierarchy rotation="0"><node class="android.widget.FrameLayout" bounds="[0,0][1080,2400]">
      <node class="android.widget.ImageView" content-desc="Min 12dp" clickable="true" bounds="[48,200][84,236]"/>
      <node class="android.widget.ImageView" content-desc="Too small 10dp" clickable="true" bounds="[120,200][150,230]"/>
      <node class="android.widget.ImageView" content-desc="Accessible 48dp" clickable="true" bounds="[200,200][344,344]"/>
      <node class="android.widget.ImageView" content-desc="Photo 80dp" clickable="true" bounds="[400,200][640,440]"/>
      <node class="android.widget.ImageView" content-desc="Thin Strip" clickable="true" bounds="[48,500][228,536]"/>
      <node class="android.widget.ImageView" clickable="true" bounds="[48,600][108,660]"/>
      <node class="android.widget.ImageButton" content-desc="Small ImageButton" clickable="true" bounds="[200,600][260,660]"/>
    </node></hierarchy>`;
    const parsed = parseAndroidUiAutomatorXml(xml, { density: 3 });
    expect(parsed.atoms.map((a) => a.text)).toEqual([
      'Min 12dp',
      'Accessible 48dp',
      undefined, // nameless clickable 20dp ImageView is now retained with accessibleNameState: 'empty'
      'Small ImageButton',
    ]);
    expect(parsed.atoms[2]?.accessibleNameState).toBe('empty');

    const { findings } = analyzeAtomsAndOptical({ ...parsed, platform: 'android' });
    expect(findings.filter((f) => f.rule === 'touch-target-too-small').map((f) => ({
      text: f.subject.text,
      layoutSize: Math.min(f.subject.rect.width, f.subject.rect.height),
    }))).toEqual([
      { text: 'Min 12dp', layoutSize: 12 },
      { text: undefined, layoutSize: 20 },
      { text: 'Small ImageButton', layoutSize: 20 },
    ]);
  });
});

describe('Android control state recognition — RTL, fractional density, nesting/nav, hidden/disabled, and scroll', () => {
  it('handles RTL Toolbar long title, right-aligned wrapped Button, and full-bleed row', () => {
    const rtlTitle = 'إعدادات الأمان والمصادقة الثنائية المتقدمة — 账户安全与双重验证设置';
    const xml = `<hierarchy rotation="0"><node class="android.widget.FrameLayout" bounds="[0,0][1080,2400]">
      <node class="androidx.appcompat.widget.Toolbar" bounds="[0,72][1080,240]">
        <node class="android.widget.TextView" text="${rtlTitle}" bounds="[180,108][1032,204]"/>
        <node class="android.widget.ImageView" content-desc="رجوع" clickable="true" bounds="[48,126][108,186]"/>
      </node>
      <node class="android.widget.Button" text="تأكيد حفظ الإعدادات الأمنية المتقدمة Confirm Security Settings" clickable="true" bounds="[96,360][1032,588]"/>
      <node class="android.widget.Button" text="إلغاء Cancel" clickable="true" bounds="[96,636][1008,780]"/>
      <node class="android.view.ViewGroup" clickable="true" bounds="[0,840][1080,984]">
        <node class="android.widget.TextView" text="سجل النشاط الكامل" clickable="false" bounds="[480,876][1032,948]"/>
      </node>
    </node></hierarchy>`;
    const parsed = parseAndroidUiAutomatorXml(xml, { density: 3 });
    expect(parsed.atoms.map((a) => ({ kind: a.kind, text: a.text, inNav: a.inNavContainer }))).toEqual([
      { kind: 'heading', text: rtlTitle, inNav: true },
      { kind: 'control', text: 'رجوع', inNav: true },
      { kind: 'control', text: 'تأكيد حفظ الإعدادات الأمنية المتقدمة Confirm Security Settings', inNav: undefined },
      { kind: 'control', text: 'إلغاء Cancel', inNav: undefined },
      { kind: 'control', text: 'سجل النشاط الكامل', inNav: undefined },
    ]);

    const { findings } = analyzeAtomsAndOptical({ ...parsed, platform: 'android' });
    // Toolbar icon is exempt from safe-area-violation, but still flagged for 20dp touch target risk.
    expect(findings.filter((f) => f.rule === 'safe-area-violation')).toEqual([]);
    expect(findings.filter((f) => f.rule === 'touch-target-too-small').map((f) => f.subject.text)).toEqual(['رجوع']);
    // Right-edge drift (-8 dp) between the two RTL buttons is caught.
    expect(findings.filter((f) => f.rule === 'x-rail-right-drift')).toMatchObject([{
      subject: { text: 'إلغاء Cancel' },
      deltaPx: -8,
    }]);
  });

  it('preserves accuracy across fractional densities (2.625 and 2.75)', () => {
    // 1080x2400 @ 2.75 => vw = 392.73 dp, vh = 872.73 dp
    const density = 2.75;
    const xml = `<hierarchy rotation="0"><node class="android.widget.FrameLayout" bounds="[0,0][1080,2400]">
      <node class="android.view.ViewGroup" clickable="true" bounds="[0,330][1080,462]">
        <node class="android.widget.TextView" text="Fractional Full-Bleed" clickable="false" bounds="[44,363][600,429]"/>
      </node>
      <node class="android.widget.Button" text="Fractional 76dp Wrapped Button" clickable="true" bounds="[44,506][1036,715]"/>
      <node class="android.widget.ImageView" content-desc="Fractional Info" clickable="true" bounds="[968,770][1023,825]"/>
    </node></hierarchy>`;
    const parsed = parseAndroidUiAutomatorXml(xml, { density });
    expect(parsed.atoms.map((a) => ({ text: a.text, w: a.rect.width, h: a.rect.height }))).toEqual([
      { text: 'Fractional Full-Bleed', w: 392.73, h: 48 },
      { text: 'Fractional 76dp Wrapped Button', w: 360.73, h: 76 },
      { text: 'Fractional Info', w: 20, h: 20 },
    ]);
  });

  it('excludes hidden and inert disabled container controls, retains semantic disabled buttons/fields with isDisabled=true, and keeps parent row when nested icon is disabled', () => {
    const xml = `<hierarchy rotation="0"><node class="android.widget.FrameLayout" bounds="[0,0][1080,2400]">
      <node class="android.widget.Button" text="Hidden Wrapped" clickable="true" visible-to-user="false" bounds="[48,120][1032,348]"/>
      <node class="android.widget.Button" text="Disabled Wrapped" clickable="true" enabled="false" bounds="[48,360][1032,588]"/>
      <node class="android.view.ViewGroup" clickable="true" enabled="false" bounds="[0,600][1080,744]">
        <node class="android.widget.TextView" text="Disabled Full-Bleed" clickable="false" bounds="[48,636][600,708]"/>
      </node>
      <node class="android.widget.ImageView" content-desc="Disabled Icon" clickable="true" enabled="false" bounds="[48,760][108,820]"/>
      <node class="android.view.ViewGroup" clickable="true" bounds="[48,860][1032,1004]">
        <node class="android.widget.TextView" text="Row With Disabled Icon" clickable="false" bounds="[72,896][540,968]"/>
        <node class="android.widget.ImageView" content-desc="Disabled Info" clickable="true" enabled="false" bounds="[936,902][996,962]"/>
      </node>
      <node class="android.widget.FrameLayout" clickable="true" bounds="[0,1040][1080,1184]">
        <node class="android.widget.EditText" text="Email" enabled="false" bounds="[48,1040][1032,1184]"/>
      </node>
    </node></hierarchy>`;
    const parsed = parseAndroidUiAutomatorXml(xml, { density: 3 });
    expect(parsed.atoms.map((a) => ({ text: a.text, subKind: a.subKind, isDisabled: a.isDisabled }))).toEqual([
      { text: 'Disabled Wrapped', subKind: 'button', isDisabled: true },
      { text: 'Row With Disabled Icon', subKind: 'button', isDisabled: undefined },
      { text: 'Email', subKind: 'field', isDisabled: true },
    ]);
  });

  it('prunes off-screen rows and enforces maxRowsPerList for full-bleed rows inside RecyclerView', () => {
    const rows = [
      // Off-screen above
      `<node class="android.view.ViewGroup" clickable="true" bounds="[0,-144][1080,0]">
        <node class="android.widget.TextView" text="Offscreen Top" clickable="false" bounds="[48,-108][600,-36]"/>
      </node>`,
      // 6 visible rows inside RecyclerView (capped at maxRowsPerList: 4)
      ...Array.from({ length: 6 }, (_, idx) => {
        const top = 120 + idx * 156;
        const bottom = top + 144;
        return `<node class="android.view.ViewGroup" clickable="true" bounds="[0,${top}][1080,${bottom}]">
          <node class="android.widget.TextView" text="Scroll Row ${idx + 1}" clickable="false" bounds="[48,${top + 36}][600,${bottom - 36}]"/>
        </node>`;
      }),
    ].join('');
    const xml = `<hierarchy rotation="0"><node class="android.widget.FrameLayout" bounds="[0,0][1080,2400]">
      <node class="androidx.recyclerview.widget.RecyclerView" bounds="[0,120][1080,2400]">${rows}</node>
    </node></hierarchy>`;
    const parsed = parseAndroidUiAutomatorXml(xml, { density: 3, maxRowsPerList: 4 });
    // Index 0 is off-screen (pruned before virtualItemsSampled), indices 1..3 are sampled (3 rows), indices 4..6 hit cap.
    expect(parsed.atoms.map((a) => a.text)).toEqual([
      'Scroll Row 1',
      'Scroll Row 2',
      'Scroll Row 3',
    ]);
    expect(parsed.stats.virtualItemsSampled).toBe(3);
  });
});

describe('Android ViewGroup top app bar joint-evidence recovery (Fix 1)', () => {
  it('recovers long title heading and nav exemption when Toolbar reports android.view.ViewGroup', () => {
    const longTitle = 'Account Security Preferences and Regional Compliance Overview';
    for (const resId of [
      'com.example.demo:id/main_toolbar',
      'com.example.demo:id/app_bar',
      'com.example.demo:id/top_bar',
      'com.example.demo:id/header_bar',
      'com.example.demo:id/topAppBar',
    ]) {
      const xml = `<hierarchy rotation="0"><node class="android.widget.FrameLayout" bounds="[0,0][1125,2436]">
        <node class="android.widget.LinearLayout" bounds="[0,63][1125,2373]">
          <node class="android.view.ViewGroup" resource-id="${resId}" bounds="[0,63][1125,210]">
            <node class="android.widget.TextView" text="${longTitle}" bounds="[42,112][1041,161]"/>
          </node>
          <node class="android.widget.ScrollView" bounds="[0,210][1125,2373]">
            <node class="android.widget.Button" text="Continue" clickable="true" bounds="[42,300][1083,426]"/>
          </node>
        </node>
      </node></hierarchy>`;
      const parsed = parseAndroidUiAutomatorXml(xml, {
        density: 2.625,
        screenWidthPx: 1125,
        screenHeightPx: 2436,
      });
      expect(parsed.atoms[0]).toMatchObject({
        kind: 'heading',
        subKind: 'heading',
        text: longTitle,
        inNavContainer: true,
        inCardHeader: true,
      });
      const { findings } = analyzeAtomsAndOptical({ ...parsed, platform: 'android' });
      expect(findings.filter((f) => f.rule === 'safe-area-violation')).toEqual([]);
    }
  });

  it('does not promote or exempt ordinary body text, package-name matches, scrolled bars, or subtitle-only bars', () => {
    const xml = `<hierarchy rotation="0"><node class="android.widget.FrameLayout" bounds="[0,0][1080,2400]">
      <node class="android.view.ViewGroup" resource-id="com.example.toolbarapp:id/intro_section" bounds="[0,24][1080,192]">
        <node class="android.widget.TextView" text="Ordinary introductory body copy that happens to sit near the top of the screen" bounds="[48,48][1032,120]"/>
        <node class="android.widget.Button" text="Top Intruder" clickable="true" bounds="[48,24][360,168]"/>
      </node>
      <node class="android.view.ViewGroup" resource-id="com.example.demo:id/header_bar" bounds="[0,60][1080,228]">
        <node class="android.widget.TextView" resource-id="com.example.demo:id/body_text" text="Body text inside a top bar without any title child" bounds="[48,96][1032,168]"/>
      </node>
      <node class="android.widget.ScrollView" bounds="[0,240][1080,2200]">
        <node class="android.view.ViewGroup" resource-id="com.example.demo:id/section_toolbar" bounds="[0,240][1080,408]">
          <node class="android.widget.TextView" text="Scrolled section label over forty characters inside ScrollView" bounds="[48,288][1032,360]"/>
        </node>
      </node>
    </node></hierarchy>`;
    const parsed = parseAndroidUiAutomatorXml(xml, { density: 3 });
    expect(parsed.atoms.filter((a) => a.kind === 'heading')).toEqual([]);
    const topBtn = parsed.atoms.find((a) => a.text === 'Top Intruder');
    expect(topBtn?.inNavContainer).toBeUndefined();
    const { findings } = analyzeAtomsAndOptical({ ...parsed, platform: 'android' });
    expect(findings.filter((f) => f.rule === 'safe-area-violation')).toHaveLength(1);
  });

  it('does not infer nav exemption for promo_header_bar with ordinary non-title IDs across 18/20/24 dp short text', () => {
    for (const [resId, text, heightPx] of [
      ['com.demo:id/offer_message', 'Ends today', 56], // 18.67 dp
      ['com.demo:id/offer_message', 'Ends today', 60], // 20 dp
      ['com.demo:id/offer_message', 'Ends today', 72], // 24 dp
      ['com.demo:id/status_message', 'Offline', 56], // 18.67 dp
      ['com.demo:id/status_message', 'Offline', 72], // 24 dp
    ] as const) {
      const xml = `<hierarchy rotation="0"><node class="android.widget.FrameLayout" bounds="[0,0][1080,2400]">
        <node class="android.widget.LinearLayout" bounds="[0,0][1080,2400]">
          <node class="android.view.ViewGroup" resource-id="com.demo:id/promo_header_bar" bounds="[0,24][1080,192]">
            <node class="android.widget.TextView" resource-id="${resId}" text="${text}" bounds="[48,48][620,${48 + heightPx}]"/>
            <node class="android.widget.Button" text="Open" clickable="true" bounds="[700,24][1060,168]"/>
          </node>
        </node>
      </node></hierarchy>`;
      const parsed = parseAndroidUiAutomatorXml(xml, { density: 3 });
      expect(parsed.atoms.filter((a) => a.kind === 'heading')).toEqual([]);
      const openBtn = parsed.atoms.find((a) => a.text === 'Open');
      expect(openBtn?.inNavContainer).toBeUndefined();
      const { findings } = analyzeAtomsAndOptical({ ...parsed, platform: 'android' });
      expect(findings.filter((f) => f.rule === 'safe-area-violation')).toMatchObject([
        {
          subject: { text: 'Open' },
          deltaPx: -16,
          spacingMetrics: { unit: 'dp' },
        },
      ]);
    }
  });

  it('does not infer nav exemption under interactive ancestors or when no qualified heading is emitted', () => {
    // 1. Clickable ancestor wrapping header_bar blocks both inference and heading extraction.
    const interactiveAncestorXml = `<hierarchy rotation="0"><node class="android.widget.FrameLayout" bounds="[0,0][1080,2400]">
      <node class="android.widget.LinearLayout" clickable="true" bounds="[0,0][1080,2400]">
        <node class="android.view.ViewGroup" resource-id="com.demo:id/header_bar" bounds="[0,24][1080,192]">
          <node class="android.widget.TextView" text="Account Security Preferences and Regional Compliance Overview" bounds="[48,48][620,120]"/>
          <node class="android.widget.Button" text="Open" clickable="true" bounds="[700,24][1060,168]"/>
        </node>
      </node>
    </node></hierarchy>`;
    const ancestorParsed = parseAndroidUiAutomatorXml(interactiveAncestorXml, { density: 3 });
    expect(ancestorParsed.atoms.filter((a) => a.kind === 'heading')).toEqual([]);
    expect(ancestorParsed.atoms.find((a) => a.text === 'Open')?.inNavContainer).toBeUndefined();
    expect(
      analyzeAtomsAndOptical({ ...ancestorParsed, platform: 'android' }).findings.filter(
        (f) => f.rule === 'safe-area-violation',
      ),
    ).toMatchObject([{ subject: { text: 'Open' }, deltaPx: -16 }]);

    // 2. Pill-classified title_badge emits a control pill instead of a heading -> no inferred nav exemption.
    const pillTitleXml = `<hierarchy rotation="0"><node class="android.widget.FrameLayout" bounds="[0,0][1080,2400]">
      <node class="android.view.ViewGroup" resource-id="com.demo:id/header_bar" bounds="[0,24][1080,192]">
        <node class="android.widget.TextView" resource-id="com.demo:id/title_badge" text="New" bounds="[48,48][240,120]"/>
        <node class="android.widget.Button" text="Open" clickable="true" bounds="[700,24][1060,168]"/>
      </node>
    </node></hierarchy>`;
    const pillParsed = parseAndroidUiAutomatorXml(pillTitleXml, { density: 3 });
    expect(pillParsed.atoms.filter((a) => a.kind === 'heading')).toEqual([]);
    expect(pillParsed.atoms.find((a) => a.text === 'Open')?.inNavContainer).toBeUndefined();
    expect(
      analyzeAtomsAndOptical({ ...pillParsed, platform: 'android' }).findings.filter(
        (f) => f.rule === 'safe-area-violation' && f.subject.text === 'Open',
      ),
    ).toMatchObject([{ deltaPx: -16 }]);

    // 3. Text inside a CardView child inside header_bar stops header propagation -> no heading, no exemption.
    const cardChildXml = `<hierarchy rotation="0"><node class="android.widget.FrameLayout" bounds="[0,0][1080,2400]">
      <node class="android.view.ViewGroup" resource-id="com.demo:id/header_bar" bounds="[0,24][1080,192]">
        <node class="androidx.cardview.widget.CardView" bounds="[24,36][660,180]">
          <node class="android.widget.TextView" text="Account Security Preferences and Regional Compliance Overview" bounds="[48,48][620,120]"/>
        </node>
        <node class="android.widget.Button" text="Open" clickable="true" bounds="[700,24][1060,168]"/>
      </node>
    </node></hierarchy>`;
    const cardParsed = parseAndroidUiAutomatorXml(cardChildXml, { density: 3 });
    expect(cardParsed.atoms.filter((a) => a.kind === 'heading')).toEqual([]);
    expect(cardParsed.atoms.find((a) => a.text === 'Open')?.inNavContainer).toBeUndefined();

    // 4. Truncation before emitting the heading atom revokes inferred nav exemption on prior bar controls.
    const truncatedXml = `<hierarchy rotation="0"><node class="android.widget.FrameLayout" bounds="[0,0][1080,2400]">
      <node class="android.view.ViewGroup" resource-id="com.demo:id/header_bar" bounds="[0,24][1080,192]">
        <node class="android.widget.Button" text="Open" clickable="true" bounds="[700,24][1060,168]"/>
        <node class="android.widget.TextView" text="Account Security Preferences and Regional Compliance Overview" bounds="[48,48][620,120]"/>
      </node>
    </node></hierarchy>`;
    const truncatedParsed = parseAndroidUiAutomatorXml(truncatedXml, { density: 3, maxAtoms: 1 });
    expect(truncatedParsed.atoms.filter((a) => a.kind === 'heading')).toEqual([]);
    expect(truncatedParsed.atoms.find((a) => a.text === 'Open')?.inNavContainer).toBeUndefined();
    expect(
      analyzeAtomsAndOptical({ ...truncatedParsed, platform: 'android' }).findings.filter(
        (f) => f.rule === 'safe-area-violation',
      ),
    ).toMatchObject([{ subject: { text: 'Open' }, deltaPx: -16 }]);
  });

  it('preserves nested Toolbar nav/header flags under maxAtoms 1/2/normal without false -16 dp safe-area-violation', () => {
    const nestedToolbarXml = `<hierarchy><node class="android.widget.FrameLayout" bounds="[0,0][1080,2400]"><node class="android.view.ViewGroup" resource-id="header_bar" bounds="[0,24][1080,192]"><node class="android.widget.Toolbar" resource-id="" bounds="[0,24][1080,192]"><node class="android.widget.Button" text="Open" clickable="true" bounds="[700,24][1060,168]"/><node class="android.widget.TextView" text="Account Security Preferences and Regional Compliance Overview" bounds="[48,48][620,120]"/></node></node></node></hierarchy>`;

    for (const maxAtoms of [1, 2, undefined] as const) {
      const parsed = parseAndroidUiAutomatorXml(
        nestedToolbarXml,
        maxAtoms === undefined ? { density: 3 } : { density: 3, maxAtoms },
      );
      if (maxAtoms === 1) {
        expect(parsed.atoms.map((a) => [a.kind, a.inNavContainer, a.inCardHeader])).toEqual([
          ['control', true, true],
        ]);
      } else {
        expect(parsed.atoms.map((a) => [a.kind, a.inNavContainer, a.inCardHeader])).toEqual([
          ['control', true, true],
          ['heading', true, true],
        ]);
      }
      const { findings } = analyzeAtomsAndOptical({ ...parsed, platform: 'android' });
      expect(findings.filter((f) => f.rule === 'safe-area-violation')).toEqual([]);
    }
  });

  it('does not borrow a nested Toolbar title to exempt an ordinary sibling button across orders and maxAtoms 1/2/normal', () => {
    const toolbarMarkup = `<node class="android.widget.Toolbar" bounds="[0,24][680,192]">
      <node class="android.widget.Button" text="Nav Action" clickable="true" bounds="[480,24][660,168]"/>
      <node class="android.widget.TextView" text="Account Security Preferences and Regional Compliance Overview" bounds="[48,48][460,120]"/>
    </node>`;
    const ordinaryBtnMarkup = `<node class="android.widget.Button" text="Ordinary" clickable="true" bounds="[700,24][1060,168]"/>`;

    const orders = [
      {
        name: 'ordinary-before-toolbar',
        xml: `<hierarchy rotation="0"><node class="android.widget.FrameLayout" bounds="[0,0][1080,2400]">
          <node class="android.view.ViewGroup" resource-id="com.demo:id/header_bar" bounds="[0,24][1080,192]">
            ${ordinaryBtnMarkup}
            ${toolbarMarkup}
          </node>
        </node></hierarchy>`,
      },
      {
        name: 'toolbar-before-ordinary',
        xml: `<hierarchy rotation="0"><node class="android.widget.FrameLayout" bounds="[0,0][1080,2400]">
          <node class="android.view.ViewGroup" resource-id="com.demo:id/header_bar" bounds="[0,24][1080,192]">
            ${toolbarMarkup}
            ${ordinaryBtnMarkup}
          </node>
        </node></hierarchy>`,
      },
    ] as const;

    for (const { xml } of orders) {
      for (const maxAtoms of [1, 2, undefined] as const) {
        const parsed = parseAndroidUiAutomatorXml(
          xml,
          maxAtoms === undefined ? { density: 3 } : { density: 3, maxAtoms },
        );
        const navBtn = parsed.atoms.find((a) => a.text === 'Nav Action');
        const heading = parsed.atoms.find((a) => a.kind === 'heading');
        const ordinaryBtn = parsed.atoms.find((a) => a.text === 'Ordinary');

        if (navBtn) {
          expect([navBtn.inNavContainer, navBtn.inCardHeader]).toEqual([true, true]);
        }
        if (heading) {
          expect([heading.inNavContainer, heading.inCardHeader]).toEqual([true, true]);
        }
        if (ordinaryBtn) {
          expect([ordinaryBtn.inNavContainer, ordinaryBtn.inCardHeader]).toEqual([undefined, false]);
        }

        const safeFindings = analyzeAtomsAndOptical({ ...parsed, platform: 'android' }).findings.filter(
          (f) => f.rule === 'safe-area-violation',
        );
        if (ordinaryBtn) {
          expect(safeFindings).toMatchObject([{ subject: { text: 'Ordinary' }, deltaPx: -16 }]);
        } else {
          expect(safeFindings).toEqual([]);
        }
      }
    }
  });

  it('revokes only the current inferred header contribution while preserving nested explicit containers, own nav marks, and ancestor nav marks', () => {
    // 1. Outer header_bar has its own direct title plus a nested Toolbar and an ordinary sibling button.
    const mixedOwnTitleXml = `<hierarchy rotation="0"><node class="android.widget.FrameLayout" bounds="[0,0][1080,2400]">
      <node class="android.view.ViewGroup" resource-id="com.demo:id/header_bar" bounds="[0,24][1080,192]">
        <node class="android.widget.Toolbar" bounds="[0,24][420,192]">
          <node class="android.widget.Button" text="Nav Action" clickable="true" bounds="[24,24][180,168]"/>
          <node class="android.widget.TextView" text="Nested Bar Title" bounds="[192,48][400,120]"/>
        </node>
        <node class="android.widget.Button" text="Ordinary" clickable="true" bounds="[440,24][620,168]"/>
        <node class="android.widget.TextView" text="Outer Header Own Direct Title" bounds="[640,48][1056,120]"/>
      </node>
    </node></hierarchy>`;

    // maxAtoms: 1 -> Nav Action keeps explicit Toolbar flags.
    const cut1 = parseAndroidUiAutomatorXml(mixedOwnTitleXml, { density: 3, maxAtoms: 1 });
    expect(cut1.atoms.map((a) => [a.text, a.inNavContainer, a.inCardHeader])).toEqual([
      ['Nav Action', true, true],
    ]);
    expect(
      analyzeAtomsAndOptical({ ...cut1, platform: 'android' }).findings.filter(
        (f) => f.rule === 'safe-area-violation',
      ),
    ).toEqual([]);

    // maxAtoms: 3 -> Nested Bar Title does not satisfy outer inferred header_bar, so Ordinary is rolled back while Toolbar atoms stay intact.
    const cut3 = parseAndroidUiAutomatorXml(mixedOwnTitleXml, { density: 3, maxAtoms: 3 });
    expect(cut3.atoms.map((a) => [a.text, a.inNavContainer, a.inCardHeader])).toEqual([
      ['Nav Action', true, true],
      ['Nested Bar Title', true, true],
      ['Ordinary', undefined, false],
    ]);
    expect(
      analyzeAtomsAndOptical({ ...cut3, platform: 'android' }).findings.filter(
        (f) => f.rule === 'safe-area-violation',
      ),
    ).toMatchObject([{ subject: { text: 'Ordinary' }, deltaPx: -16 }]);

    // 2. Own nav mark (TabLayout) inside inferred header_bar keeps inNavContainer when truncated before own title.
    const ownNavMarkXml = `<hierarchy rotation="0"><node class="android.widget.FrameLayout" bounds="[0,0][1080,2400]">
      <node class="android.view.ViewGroup" resource-id="com.demo:id/header_bar" bounds="[0,24][1080,192]">
        <node class="com.google.android.material.tabs.TabLayout" bounds="[24,24][420,144]"/>
        <node class="android.widget.TextView" text="Outer Header Own Direct Title" bounds="[440,48][1056,120]"/>
      </node>
    </node></hierarchy>`;
    const ownNavCut = parseAndroidUiAutomatorXml(ownNavMarkXml, { density: 3, maxAtoms: 1 });
    expect(ownNavCut.atoms.map((a) => [a.subKind, a.inNavContainer, a.inCardHeader])).toEqual([
      ['segmented', true, false],
    ]);
    expect(
      analyzeAtomsAndOptical({ ...ownNavCut, platform: 'android' }).findings.filter(
        (f) => f.rule === 'safe-area-violation',
      ),
    ).toEqual([]);

    // 3. Existing ancestor nav mark (navigation_bar > header_bar) keeps inNavContainer when truncated before own title.
    const ancestorNavXml = `<hierarchy rotation="0"><node class="android.widget.FrameLayout" bounds="[0,0][1080,2400]">
      <node class="android.view.ViewGroup" resource-id="com.demo:id/navigation_bar" bounds="[0,24][1080,192]">
        <node class="android.view.ViewGroup" resource-id="com.demo:id/header_bar" bounds="[0,24][1080,192]">
          <node class="android.widget.Button" text="Open" clickable="true" bounds="[700,24][1060,168]"/>
          <node class="android.widget.TextView" text="Outer Header Own Direct Title" bounds="[48,48][620,120]"/>
        </node>
      </node>
    </node></hierarchy>`;
    const ancestorNavCut = parseAndroidUiAutomatorXml(ancestorNavXml, { density: 3, maxAtoms: 1 });
    expect(ancestorNavCut.atoms.map((a) => [a.text, a.inNavContainer, a.inCardHeader])).toEqual([
      ['Open', true, false],
    ]);
    expect(
      analyzeAtomsAndOptical({ ...ancestorNavCut, platform: 'android' }).findings.filter(
        (f) => f.rule === 'safe-area-violation',
      ),
    ).toEqual([]);
  });

  it('recovers Android 14 ViewGroup top bar titles across toolbar_title, title, and no-id while isolating nested Toolbar and rejecting non-top-bar leaf toolbar IDs', () => {
    const reconstructedTitle = 'Workspace Security Settings and Bilingual Audit View';
    expect(reconstructedTitle).toHaveLength(52);

    // 1. Android 14 reconstructed ViewGroup top bar: TextView#toolbar_title, ordinary title, and no-id (exact 52-char text & real bounds).
    for (const titleResId of [
      'io.uicaliper.fixture.layoutvalidation:id/toolbar_title',
      'io.uicaliper.fixture.layoutvalidation:id/title',
      '',
    ]) {
      const xml = `<hierarchy rotation="0">
        <node class="android.widget.FrameLayout" bounds="[0,0][1125,2436]">
          <node class="android.widget.LinearLayout" bounds="[0,0][1125,2373]">
            <node resource-id="android:id/content" class="android.widget.FrameLayout" bounds="[0,63][1125,2373]">
              <node class="android.widget.LinearLayout" bounds="[0,63][1125,2373]">
                <node resource-id="io.uicaliper.fixture.layoutvalidation:id/fixture_toolbar" class="android.view.ViewGroup" bounds="[0,63][1125,210]">
                  <node text="${reconstructedTitle}" resource-id="${titleResId}" class="android.widget.TextView" bounds="[42,112][1041,161]"/>
                </node>
                <node class="android.widget.ScrollView" bounds="[0,210][1125,2373]">
                  <node class="android.widget.Button" text="Continue" clickable="true" bounds="[42,300][1083,426]"/>
                </node>
              </node>
            </node>
          </node>
        </node>
      </hierarchy>`;
      const parsed = parseAndroidUiAutomatorXml(xml, {
        density: 2.625,
        screenWidthPx: 1125,
        screenHeightPx: 2436,
      });
      const headings = parsed.atoms.filter((a) => a.kind === 'heading');
      expect(headings).toMatchObject([
        {
          kind: 'heading',
          subKind: 'heading',
          text: reconstructedTitle,
          inNavContainer: true,
          inCardHeader: true,
        },
      ]);
      const { findings } = analyzeAtomsAndOptical({ ...parsed, platform: 'android' });
      expect(findings.filter((f) => f.rule === 'safe-area-violation')).toEqual([]);
    }

    // 2. Nested explicit Toolbar with TextView#toolbar_title stays isolated from outer inferred header_bar.
    const nestedExplicitToolbarXml = `<hierarchy rotation="0">
      <node class="android.widget.FrameLayout" bounds="[0,0][1080,2400]">
        <node class="android.view.ViewGroup" resource-id="com.demo:id/header_bar" bounds="[0,24][1080,192]">
          <node class="android.widget.Button" text="Ordinary" clickable="true" bounds="[700,24][1060,168]"/>
          <node class="android.widget.Toolbar" bounds="[0,24][680,192]">
            <node class="android.widget.TextView" resource-id="com.demo:id/toolbar_title" text="${reconstructedTitle}" bounds="[48,48][620,120]"/>
          </node>
        </node>
      </node>
    </hierarchy>`;
    const nestedParsed = parseAndroidUiAutomatorXml(nestedExplicitToolbarXml, { density: 3 });
    expect(nestedParsed.atoms.map((a) => [a.kind, a.text, a.inNavContainer, a.inCardHeader])).toEqual([
      ['control', 'Ordinary', undefined, false],
      ['heading', reconstructedTitle, true, true],
    ]);
    expect(
      analyzeAtomsAndOptical({ ...nestedParsed, platform: 'android' }).findings.filter(
        (f) => f.rule === 'safe-area-violation',
      ),
    ).toMatchObject([{ subject: { text: 'Ordinary' }, deltaPx: -16 }]);

    // 3. Counterexample: non-top-bar ordinary leaf text/button with toolbar-containing ID must NOT get nav exemption or heading promotion.
    const nonTopBarXml = `<hierarchy rotation="0">
      <node class="android.widget.FrameLayout" bounds="[0,0][1080,2400]">
        <node class="android.widget.LinearLayout" bounds="[0,0][1080,2400]">
          <node class="android.widget.TextView" resource-id="com.demo:id/toolbar_title" text="Short Title" bounds="[48,24][420,96]"/>
          <node class="android.widget.Button" resource-id="com.demo:id/toolbar_action" text="Top Action" clickable="true" bounds="[460,24][760,168]"/>
          <node class="android.widget.TextView" resource-id="com.demo:id/toolbar_title" text="${reconstructedTitle}" bounds="[48,240][1032,312]"/>
        </node>
      </node>
    </hierarchy>`;
    const nonTopParsed = parseAndroidUiAutomatorXml(nonTopBarXml, { density: 3 });
    expect(nonTopParsed.atoms.map((a) => [a.kind, a.text, a.inNavContainer, a.inCardHeader])).toEqual([
      ['heading', 'Short Title', undefined, false],
      ['control', 'Top Action', undefined, false],
    ]);
    const nonTopSafeFindings = analyzeAtomsAndOptical({ ...nonTopParsed, platform: 'android' }).findings.filter(
      (f) => f.rule === 'safe-area-violation',
    );
    expect(nonTopSafeFindings.map((f) => [f.subject.text, f.deltaPx])).toEqual([
      ['Top Action', -16],
    ]);
  });
});

describe('Android clickable host row with standalone clickable icon (Fix 2)', () => {
  const buildColumnXml = (hostShiftPx = 0, parentDelShiftPx = 0, iconClickable = true) => `<hierarchy rotation="0">
    <node class="android.widget.FrameLayout" bounds="[0,0][1125,2436]">
      <node class="android.widget.LinearLayout" bounds="[0,63][1125,2373]">
        <node class="android.view.ViewGroup" resource-id="com.demo.app:id/top_toolbar" bounds="[0,63][1125,210]">
          <node class="android.widget.TextView" resource-id="com.demo.app:id/toolbar_title" text="Workspace Security Settings and Bilingual Audit View" bounds="[42,112][1041,161]"/>
        </node>
        <node class="android.widget.ScrollView" bounds="[0,210][1125,2373]">
          <node class="android.widget.LinearLayout" bounds="[0,210][1125,2373]">
            <node class="android.widget.LinearLayout" resource-id="com.demo.app:id/row_full" clickable="true" bounds="[0,995][1125,1132]">
              <node class="android.widget.TextView" text="Full-width clickable action row" clickable="false" bounds="[42,1037][1083,1090]"/>
            </node>
            <node class="android.widget.LinearLayout" resource-id="com.demo.app:id/row_host" clickable="true" bounds="[42,${1228 + hostShiftPx}][1083,${1365 + hostShiftPx}]">
              <node class="android.widget.TextView" text="Host row with standalone small icon" clickable="false" bounds="[79,${1272 + hostShiftPx}][993,${1321 + hostShiftPx}]"/>
              <node class="android.widget.ImageView" resource-id="com.demo.app:id/row_info_icon" content-desc="Row info" clickable="${iconClickable}" bounds="[993,${1270 + hostShiftPx}][1046,${1323 + hostShiftPx}]"/>
            </node>
            <node class="android.widget.LinearLayout" resource-id="com.demo.app:id/row_delegated" clickable="true" bounds="[42,${1461 + parentDelShiftPx}][1083,${1598 + parentDelShiftPx}]">
              <node class="android.widget.TextView" text="Parent-delegated row with icon" clickable="false" bounds="[79,${1505 + parentDelShiftPx}][993,${1554 + parentDelShiftPx}]"/>
              <node class="android.widget.ImageView" resource-id="com.demo.app:id/row_chevron" content-desc="Chevron" clickable="false" bounds="[993,${1503 + parentDelShiftPx}][1046,${1556 + parentDelShiftPx}]"/>
            </node>
            <node class="android.widget.Button" resource-id="com.demo.app:id/row_baseline" text="Baseline Action" clickable="true" bounds="[42,1694][1083,1820]"/>
          </node>
        </node>
      </node>
    </node>
  </hierarchy>`;

  it('preserves host row and standalone icon without false sibling-gap or parent-child overlap findings', () => {
    const parsed = parseAndroidUiAutomatorXml(buildColumnXml(0, 0), {
      density: 2.625,
      screenWidthPx: 1125,
      screenHeightPx: 2436,
    });
    const host = parsed.atoms.find((a) => a.text === 'Host row with standalone small icon')!;
    const icon = parsed.atoms.find((a) => a.text === 'Row info')!;
    const full = parsed.atoms.find((a) => a.text === 'Full-width clickable action row')!;
    const delegated = parsed.atoms.find((a) => a.text === 'Parent-delegated row with icon')!;

    expect(host).toBeDefined();
    expect(icon).toBeDefined();
    expect(parsed.atoms.find((a) => a.text === 'Chevron')).toBeUndefined();
    expect(host.regionId).toBe(full.regionId);
    expect(host.regionId).toBe(delegated.regionId);
    expect(icon.ancestorAtomIds).toEqual([host.id]);
    expect(icon.regionId).not.toBe(host.regionId);

    const { findings } = analyzeAtomsAndOptical({ ...parsed, platform: 'android' });
    expect(findings.map((f) => ({ rule: f.rule, subject: f.subject.text }))).toEqual([
      { rule: 'touch-target-too-small', subject: 'Row info' },
    ]);
  });

  it('still catches real injected vertical sibling-gap inconsistency on host row siblings', () => {
    // Shift delegated row down by 32 px (~12.19 dp) to create a real vertical spacing fault.
    const parsed = parseAndroidUiAutomatorXml(buildColumnXml(0, 32), {
      density: 2.625,
      screenWidthPx: 1125,
      screenHeightPx: 2436,
    });
    const { findings } = analyzeAtomsAndOptical({ ...parsed, platform: 'android' });
    expect(findings.some((f) => f.rule === 'sibling-gap-inconsistent')).toBe(true);
    expect(findings.some((f) => f.rule === 'touch-target-too-small' && f.subject.text === 'Row info')).toBe(true);
  });

  it('catches real horizontal sibling-gap inconsistency among multiple standalone icons inside the same host row', () => {
    const xml = `<hierarchy rotation="0"><node class="android.widget.FrameLayout" bounds="[0,0][1080,2400]">
      <node class="android.widget.LinearLayout" clickable="true" bounds="[48,360][1032,504]">
        <node class="android.widget.TextView" text="Row with three actions" clickable="false" bounds="[72,396][520,468]"/>
        <node class="android.widget.ImageView" content-desc="Pin" clickable="true" bounds="[600,402][660,462]"/>
        <node class="android.widget.ImageView" content-desc="Share" clickable="true" bounds="[684,402][744,462]"/>
        <node class="android.widget.ImageView" content-desc="More" clickable="true" bounds="[804,402][864,462]"/>
      </node>
    </node></hierarchy>`;
    const parsed = parseAndroidUiAutomatorXml(xml, { density: 3 });
    const host = parsed.atoms.find((a) => a.text === 'Row with three actions')!;
    const icons = parsed.atoms.filter((a) => a.controlTag === 'icon-button');
    expect(icons).toHaveLength(3);
    expect(new Set(icons.map((i) => i.regionId)).size).toBe(1);
    expect(icons.every((i) => i.ancestorAtomIds.includes(host.id))).toBe(true);

    const { findings } = analyzeAtomsAndOptical({ ...parsed, platform: 'android' });
    expect(findings.filter((f) => f.rule === 'element-overlap')).toEqual([]);
    expect(findings.filter((f) => f.rule === 'sibling-gap-inconsistent')).toHaveLength(1);
  });

  it('rejects non-independent clickable wrapper shells around standalone icons', () => {
    const xml = `<hierarchy rotation="0"><node class="android.widget.FrameLayout" bounds="[0,0][1080,2400]">
      <node class="android.widget.FrameLayout" clickable="true" bounds="[900,360][1044,504]">
        <node class="android.widget.ImageView" content-desc="Wrapped Info" clickable="true" bounds="[942,402][1002,462]"/>
      </node>
      <node class="android.widget.FrameLayout" content-desc="Tight Wrapper" clickable="true" bounds="[900,540][1044,684]">
        <node class="android.widget.ImageView" content-desc="Tight Info" clickable="true" bounds="[942,582][1002,642]"/>
      </node>
    </node></hierarchy>`;
    const parsed = parseAndroidUiAutomatorXml(xml, { density: 3 });
    expect(parsed.atoms.map((a) => a.text)).toEqual(['Wrapped Info', 'Tight Info']);
  });

  it('preserves exact spacing deltas and -27.81 dp small-icon finding across all 6 clickable toggle x 0/+21/-21 px states without parent-child collision', () => {
    for (const iconClickable of [true, false]) {
      for (const shiftPx of [0, 21, -21] as const) {
        const parsed = parseAndroidUiAutomatorXml(buildColumnXml(shiftPx, 0, iconClickable), {
          density: 2.625,
          screenWidthPx: 1125,
          screenHeightPx: 2436,
        });
        const { findings } = analyzeAtomsAndOptical({ ...parsed, platform: 'android' });
        expect(
          findings.filter((f) => f.rule === 'element-overlap' || f.rule === 'element-crowded'),
        ).toEqual([]);

        const gapFindings = findings
          .filter((f) => f.rule === 'sibling-gap-inconsistent')
          .map((f) => ({
            subject: f.subject.selector.split('#').pop(),
            measuredPx: f.spacingMetrics?.measuredPx,
            expectedPx: f.spacingMetrics?.expectedPx,
            deltaPx: f.deltaPx,
          }));
        if (shiftPx === 0) {
          expect(gapFindings).toEqual([]);
        } else if (shiftPx === 21) {
          expect(gapFindings).toEqual([
            { subject: 'row_host', measuredPx: 44.57, expectedPx: 36.57, deltaPx: 8 },
            { subject: 'row_delegated', measuredPx: 28.57, expectedPx: 36.57, deltaPx: -8 },
          ]);
        } else {
          expect(gapFindings).toEqual([
            { subject: 'row_host', measuredPx: 28.57, expectedPx: 36.57, deltaPx: -8 },
            { subject: 'row_delegated', measuredPx: 44.57, expectedPx: 36.57, deltaPx: 8 },
          ]);
        }

        const touchFindings = findings
          .filter((f) => f.rule === 'touch-target-too-small')
          .map((f) => ({
            subject: f.subject.selector.split('#').pop(),
            layoutSize: Math.min(f.subject.rect.width, f.subject.rect.height),
            expectedPx: f.spacingMetrics?.expectedPx,
            deltaPx: f.deltaPx,
          }));
        expect(touchFindings).toEqual(
          iconClickable
            ? [{ subject: 'row_info_icon', layoutSize: 20.19, expectedPx: 48, deltaPx: -27.81 }]
            : [],
        );
      }
    }
  });
});
