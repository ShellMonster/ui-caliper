import { describe, expect, it } from 'vitest';
import {
  analyzeAtomsAndOptical,
  createPixelImage,
  encodePng,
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

  it('keeps multi-line Buttons out of single-line-only optical pill rules', () => {
    const density = 2;
    const xml = `<hierarchy rotation="0"><node class="android.widget.FrameLayout" bounds="[0,0][720,1280]">
      <node class="android.widget.Button" text="Wrapped Large Font Action Button Label" clickable="true" bounds="[32,200][688,352]"/>
      <node class="android.widget.Button" text="Line 1&#10;Line 2" clickable="true" bounds="[32,400][688,512]"/>
    </node></hierarchy>`;
    const parsed = parseAndroidUiAutomatorXml(xml, { density });
    expect(parsed.atoms).toHaveLength(2);
    expect(parsed.atoms.every((a) => a.isWrappedActionLink === true && a.isPillCandidate === undefined)).toBe(true);

    // Draw dark button surfaces with intentionally off-center white ink bars.
    // Single-line pill optical rules must skip both wrapped buttons.
    const img = createPixelImage(720, 1280, [245, 247, 250, 255]);
    paintRect(img, 32, 200, 656, 152, [25, 118, 210, 255]);
    paintRect(img, 60, 216, 420, 24, [255, 255, 255, 255]);
    paintRect(img, 32, 400, 656, 112, [25, 118, 210, 255]);
    paintRect(img, 60, 412, 320, 20, [255, 255, 255, 255]);

    const res = analyzeAtomsAndOptical({
      ...parsed,
      platform: 'android',
      rawScreenshotPng: encodePng(img),
      scaleFactor: density,
    });
    const opticalRules = res.findings.filter((f) =>
      f.rule === 'pill-text-vertical-offcenter' || f.rule === 'pill-text-horizontal-asymmetry',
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
      { text: 'Info', controlTag: 'icon-button', isPill: undefined },
    ]);

    const { findings } = analyzeAtomsAndOptical({ ...parsed, platform: 'android' });
    expect(findings.filter((f) => f.rule === 'touch-target-too-small')).toMatchObject([{
      subject: { text: 'Info' },
      deltaPx: -28,
      spacingMetrics: { unit: 'dp', measuredPx: 20, expectedPx: 48 },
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
      measuredPx: f.spacingMetrics?.measuredPx,
    }))).toEqual([
      { text: 'Min 12dp', measuredPx: 12 },
      { text: 'Small ImageButton', measuredPx: 20 },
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

  it('excludes hidden and disabled controls and keeps parent row when nested icon is disabled', () => {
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
    </node></hierarchy>`;
    const parsed = parseAndroidUiAutomatorXml(xml, { density: 3 });
    expect(parsed.atoms.map((a) => a.text)).toEqual(['Row With Disabled Icon']);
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
