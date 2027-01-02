import { describe, expect, it } from 'vitest';
import {
  analyzeAtomsAndOptical,
  parseAndroidUiAutomatorXml,
} from '../../../src/index.js';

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
    expect(findings.filter((f) => f.rule === 'safe-area-violation')).toEqual([]);
    expect(findings.filter((f) => f.rule === 'touch-target-too-small').map((f) => f.subject.text)).toEqual(['رجوع']);
    expect(findings.filter((f) => f.rule === 'x-rail-right-drift')).toMatchObject([{
      subject: { text: 'إلغاء Cancel' },
      deltaPx: -8,
    }]);
  });

  it('preserves accuracy across fractional densities (2.625 and 2.75)', () => {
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
      `<node class="android.view.ViewGroup" clickable="true" bounds="[0,-144][1080,0]">
        <node class="android.widget.TextView" text="Offscreen Top" clickable="false" bounds="[48,-108][600,-36]"/>
      </node>`,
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
    expect(topBtn).toBeDefined();
    expect(topBtn!.inNavContainer).toBeUndefined();
    const { findings } = analyzeAtomsAndOptical({ ...parsed, platform: 'android' });
    expect(findings.filter((f) => f.rule === 'safe-area-violation')).toHaveLength(1);
  });

  it('does not infer nav exemption for promo_header_bar with ordinary non-title IDs across 18/20/24 dp short text', () => {
    for (const [resId, text, heightPx] of [
      ['com.demo:id/offer_message', 'Ends today', 56],
      ['com.demo:id/offer_message', 'Ends today', 60],
      ['com.demo:id/offer_message', 'Ends today', 72],
      ['com.demo:id/status_message', 'Offline', 56],
      ['com.demo:id/status_message', 'Offline', 72],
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
      expect(openBtn).toBeDefined();
      expect(openBtn!.inNavContainer).toBeUndefined();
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
    const ancestorOpen = ancestorParsed.atoms.find((a) => a.text === 'Open');
    expect(ancestorOpen).toBeDefined();
    expect(ancestorOpen!.inNavContainer).toBeUndefined();
    expect(
      analyzeAtomsAndOptical({ ...ancestorParsed, platform: 'android' }).findings.filter(
        (f) => f.rule === 'safe-area-violation',
      ),
    ).toMatchObject([{ subject: { text: 'Open' }, deltaPx: -16 }]);

    const pillTitleXml = `<hierarchy rotation="0"><node class="android.widget.FrameLayout" bounds="[0,0][1080,2400]">
      <node class="android.view.ViewGroup" resource-id="com.demo:id/header_bar" bounds="[0,24][1080,192]">
        <node class="android.widget.TextView" resource-id="com.demo:id/title_badge" text="New" bounds="[48,48][240,120]"/>
        <node class="android.widget.Button" text="Open" clickable="true" bounds="[700,24][1060,168]"/>
      </node>
    </node></hierarchy>`;
    const pillParsed = parseAndroidUiAutomatorXml(pillTitleXml, { density: 3 });
    expect(pillParsed.atoms.filter((a) => a.kind === 'heading')).toEqual([]);
    const pillOpen = pillParsed.atoms.find((a) => a.text === 'Open');
    expect(pillOpen).toBeDefined();
    expect(pillOpen!.inNavContainer).toBeUndefined();
    expect(
      analyzeAtomsAndOptical({ ...pillParsed, platform: 'android' }).findings.filter(
        (f) => f.rule === 'safe-area-violation' && f.subject.text === 'Open',
      ),
    ).toMatchObject([{ deltaPx: -16 }]);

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
    const cardOpen = cardParsed.atoms.find((a) => a.text === 'Open');
    expect(cardOpen).toBeDefined();
    expect(cardOpen!.inNavContainer).toBeUndefined();

    const truncatedXml = `<hierarchy rotation="0"><node class="android.widget.FrameLayout" bounds="[0,0][1080,2400]">
      <node class="android.view.ViewGroup" resource-id="com.demo:id/header_bar" bounds="[0,24][1080,192]">
        <node class="android.widget.Button" text="Open" clickable="true" bounds="[700,24][1060,168]"/>
        <node class="android.widget.TextView" text="Account Security Preferences and Regional Compliance Overview" bounds="[48,48][620,120]"/>
      </node>
    </node></hierarchy>`;
    const truncatedParsed = parseAndroidUiAutomatorXml(truncatedXml, { density: 3, maxAtoms: 1 });
    expect(truncatedParsed.atoms.filter((a) => a.kind === 'heading')).toEqual([]);
    const truncatedOpen = truncatedParsed.atoms.find((a) => a.text === 'Open');
    expect(truncatedOpen).toBeDefined();
    expect(truncatedOpen!.inNavContainer).toBeUndefined();
    expect(
      analyzeAtomsAndOptical({ ...truncatedParsed, platform: 'android' }).findings.filter(
        (f) => f.rule === 'safe-area-violation',
      ),
    ).toMatchObject([{ subject: { text: 'Open' }, deltaPx: -16 }]);
  });

  it('preserves nested Toolbar nav/header flags under maxAtoms 1/2/normal without false -16 dp safe-area-violation', () => {
    const nestedToolbarXml = `<hierarchy><node class="android.widget.FrameLayout" bounds="[0,0][1080,2400]"><node class="android.view.ViewGroup" resource-id="header_bar" bounds="[0,24][1080,192]"><node class="android.widget.Toolbar" resource-id="" bounds="[0,24][1080,192]"><node class="android.widget.Button" text="Open" clickable="true" bounds="[700,24][1060,168]"/><node class="android.widget.TextView" text="Account Security Preferences and Regional Compliance Overview" bounds="[48,48][620,120]"/></node></node></node></hierarchy>`;

    for (const [maxAtoms, expectedAtoms] of [
      [1, [['control', true, true]]],
      [2, [['control', true, true], ['heading', true, true]]],
      [undefined, [['control', true, true], ['heading', true, true]]],
    ] as const) {
      const parsed = parseAndroidUiAutomatorXml(
        nestedToolbarXml,
        maxAtoms === undefined ? { density: 3 } : { density: 3, maxAtoms },
      );
      expect(parsed.atoms.map((a) => [a.kind, a.inNavContainer, a.inCardHeader])).toEqual(expectedAtoms);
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
    const ordinaryFirstXml = `<hierarchy rotation="0"><node class="android.widget.FrameLayout" bounds="[0,0][1080,2400]">
      <node class="android.view.ViewGroup" resource-id="com.demo:id/header_bar" bounds="[0,24][1080,192]">
        ${ordinaryBtnMarkup}${toolbarMarkup}
      </node></node></hierarchy>`;
    const toolbarFirstXml = `<hierarchy rotation="0"><node class="android.widget.FrameLayout" bounds="[0,0][1080,2400]">
      <node class="android.view.ViewGroup" resource-id="com.demo:id/header_bar" bounds="[0,24][1080,192]">
        ${toolbarMarkup}${ordinaryBtnMarkup}
      </node></node></hierarchy>`;
    const headingText = 'Account Security Preferences and Regional Compliance Overview';
    const cases = [
      { xml: ordinaryFirstXml, maxAtoms: 1, expectAtoms: [['Ordinary', 'control', undefined, false]], expectSafe: true },
      { xml: ordinaryFirstXml, maxAtoms: 2, expectAtoms: [['Ordinary', 'control', undefined, false], ['Nav Action', 'control', true, true]], expectSafe: true },
      { xml: ordinaryFirstXml, maxAtoms: undefined, expectAtoms: [['Ordinary', 'control', undefined, false], ['Nav Action', 'control', true, true], [headingText, 'heading', true, true]], expectSafe: true },
      { xml: toolbarFirstXml, maxAtoms: 1, expectAtoms: [['Nav Action', 'control', true, true]], expectSafe: false },
      { xml: toolbarFirstXml, maxAtoms: 2, expectAtoms: [['Nav Action', 'control', true, true], [headingText, 'heading', true, true]], expectSafe: false },
      { xml: toolbarFirstXml, maxAtoms: undefined, expectAtoms: [['Nav Action', 'control', true, true], [headingText, 'heading', true, true], ['Ordinary', 'control', undefined, false]], expectSafe: true },
    ] as const;

    for (const c of cases) {
      const parsed = parseAndroidUiAutomatorXml(
        c.xml,
        c.maxAtoms === undefined ? { density: 3 } : { density: 3, maxAtoms: c.maxAtoms },
      );
      expect(parsed.atoms.map((a) => [a.text, a.kind, a.inNavContainer, a.inCardHeader])).toEqual(c.expectAtoms);
      const safeFindings = analyzeAtomsAndOptical({ ...parsed, platform: 'android' }).findings.filter(
        (f) => f.rule === 'safe-area-violation',
      );
      expect(safeFindings.map((f) => ({ text: f.subject.text, deltaPx: f.deltaPx }))).toEqual(
        c.expectSafe ? [{ text: 'Ordinary', deltaPx: -16 }] : [],
      );
    }
  });

  it('revokes only the current inferred header contribution while preserving nested explicit containers, own nav marks, and ancestor nav marks', () => {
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

    const cut1 = parseAndroidUiAutomatorXml(mixedOwnTitleXml, { density: 3, maxAtoms: 1 });
    expect(cut1.atoms.map((a) => [a.text, a.inNavContainer, a.inCardHeader])).toEqual([
      ['Nav Action', true, true],
    ]);
    expect(
      analyzeAtomsAndOptical({ ...cut1, platform: 'android' }).findings.filter((f) => f.rule === 'safe-area-violation'),
    ).toEqual([]);

    const cut3 = parseAndroidUiAutomatorXml(mixedOwnTitleXml, { density: 3, maxAtoms: 3 });
    expect(cut3.atoms.map((a) => [a.text, a.inNavContainer, a.inCardHeader])).toEqual([
      ['Nav Action', true, true],
      ['Nested Bar Title', true, true],
      ['Ordinary', undefined, false],
    ]);
    expect(
      analyzeAtomsAndOptical({ ...cut3, platform: 'android' }).findings.filter((f) => f.rule === 'safe-area-violation'),
    ).toMatchObject([{ subject: { text: 'Ordinary' }, deltaPx: -16 }]);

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
      analyzeAtomsAndOptical({ ...ownNavCut, platform: 'android' }).findings.filter((f) => f.rule === 'safe-area-violation'),
    ).toEqual([]);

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
      analyzeAtomsAndOptical({ ...ancestorNavCut, platform: 'android' }).findings.filter((f) => f.rule === 'safe-area-violation'),
    ).toEqual([]);
  });

  it('recovers Android 14 ViewGroup top bar titles across toolbar_title, title, and no-id while isolating nested Toolbar and rejecting non-top-bar leaf toolbar IDs', () => {
    const reconstructedTitle = 'Workspace Security Settings and Bilingual Audit View';
    expect(reconstructedTitle).toHaveLength(52);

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
