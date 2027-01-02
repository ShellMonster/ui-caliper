import { describe, expect, it } from 'vitest';
import {
  analyzeAtomsAndOptical,
  createPixelImage,
  parseAndroidUiAutomatorXml,
} from '../../../src/index.js';
import type { PixelImage } from '../../../src/index.js';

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

    const statusXml = `<hierarchy rotation="0"><node class="android.widget.FrameLayout" bounds="[0,0][360,800]">
      <node class="android.widget.Toolbar" bounds="[0,100][360,148]">
        <node class="android.widget.TextView" resource-id="app:id/last_updated" text="Last updated yesterday by the workspace administrator" bounds="[30,108][300,140]"/>
      </node>
    </node></hierarchy>`;
    expect(parseAndroidUiAutomatorXml(statusXml, { density: 1 }).atoms).toEqual([]);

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
      'Small ImageButton',
    ]);

    const { findings } = analyzeAtomsAndOptical({ ...parsed, platform: 'android' });
    expect(findings.filter((f) => f.rule === 'touch-target-too-small').map((f) => ({
      text: f.subject.text,
      layoutSize: Math.min(f.subject.rect.width, f.subject.rect.height),
    }))).toEqual([
      { text: 'Min 12dp', layoutSize: 12 },
      { text: 'Small ImageButton', layoutSize: 20 },
    ]);
  });
});
