import { readFileSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  analyzeAtomsAndOptical,
  createPixelImage,
  encodePng,
  loadAndroidDumpSnapshots,
  loadIosDumpSnapshots,
  parseAndroidLayersFromXml,
  parseAndroidUiAutomatorXml,
  parseIosAccessibilityTree,
  parseIosLayersFromTree,
} from '../../../src/index.js';
import {
  box,
  escapeXmlAttr,
  expectExactFindings,
  fixturesDir,
  readFixture,
  shiftIosSubtree,
  shiftXmlBoundsList,
} from './_helpers.js';

describe('7. Portrait and landscape orientation', () => {
  it('Android preserves landscape viewport, exempts Toolbar in top safe area, and catches bottom overflow and content safe-area intrusion', () => {
    const density = 2.625;
    const xml = readFixture('landscape-split.android.xml');
    const [base, menu] = parseAndroidLayersFromXml(xml, { density });

    expect(base.viewport).toEqual({ width: 914.29, height: 411.43 });
    expect(menu.viewport).toEqual(base.viewport);
    expect(menu.layer.anchor).toBeDefined();
    expect(menu.layer.anchor!.surfaceRect).toEqual(box(720, 240, 176, 144));

    const safeArea = { top: 32, bottom: 20 };
    expect(base.atoms.map(a => ({ text: a.text, inNavContainer: Boolean(a.inNavContainer) }))).toEqual([
      { text: 'Back', inNavContainer: true },
      { text: 'Overview', inNavContainer: false },
      { text: 'Details', inNavContainer: false },
    ]);
    const backAtom = base.atoms.find(a => a.text === 'Back')!;
    expect(backAtom.rect.top).toBeLessThan(safeArea.top);

    const cleanBase = analyzeAtomsAndOptical({ ...base, platform: 'android', spacingOptions: { safeAreaInsets: safeArea } });
    const cleanMenu = analyzeAtomsAndOptical({ ...menu, platform: 'android', spacingOptions: { safeAreaInsets: safeArea } });
    expectExactFindings(cleanBase.findings, []);
    expectExactFindings(cleanMenu.findings, []);

    const overflowXml = shiftXmlBoundsList(
      xml,
      ['[1890,630][2352,1008]', '[1911,651][2331,777]', '[1911,819][2331,945]'],
      0,
      93,
    );
    const [, overflowMenu] = parseAndroidLayersFromXml(overflowXml, { density });
    expect(overflowMenu.layer.anchor).toBeDefined();
    expect(overflowMenu.layer.anchor!.surfaceRect.bottom).toBeCloseTo(419.43, 2);
    expect(overflowMenu.atoms.map(a => a.rect.top)).toEqual([283.43, 347.43]);
    const overflowRes = analyzeAtomsAndOptical({ ...overflowMenu, platform: 'android' });
    expectExactFindings(overflowRes.findings, [
      {
        rule: 'popover-viewport-overflow',
        axis: 'spacing',
        deltaPx: 8,
        spacingMetrics: { direction: 'bottom', unit: 'dp', measuredPx: 8 },
      },
    ]);

    const safeXml = shiftXmlBoundsList(xml, ['[504,210][924,336]'], 0, -168);
    const [safeBase] = parseAndroidLayersFromXml(safeXml, { density });
    const safeRes = analyzeAtomsAndOptical({ ...safeBase, platform: 'android', spacingOptions: { safeAreaInsets: safeArea } });
    expectExactFindings(safeRes.findings, [
      {
        rule: 'safe-area-violation',
        axis: 'spacing',
        subject: { text: 'Details' },
        anchor: { text: 'Details' },
        deltaPx: -16,
        spacingMetrics: { direction: 'top', safeAreaLineY: 32, unit: 'dp' },
      },
    ]);
  });

  it('iOS preserves landscape viewport, exempts NavigationBar in top safe area, and catches bottom overflow and content safe-area intrusion', () => {
    const raw = readFixture('landscape-split.ios.wda.json');
    const [base, menu] = parseIosLayersFromTree(raw);

    expect(base.viewport).toEqual({ width: 852, height: 393 });
    expect(menu.viewport).toEqual(base.viewport);
    expect(menu.layer.anchor).toBeDefined();
    expect(menu.layer.anchor!.surfaceRect).toEqual(box(660, 220, 176, 144));

    const safeArea = { top: 32, bottom: 21 };
    expect(base.atoms.map(a => ({ text: a.text, inNavContainer: Boolean(a.inNavContainer) }))).toEqual([
      { text: 'Back', inNavContainer: true },
      { text: 'Overview', inNavContainer: false },
      { text: 'Details', inNavContainer: false },
    ]);
    const backAtom = base.atoms.find(a => a.text === 'Back')!;
    expect(backAtom.rect.top).toBeLessThan(safeArea.top);

    const cleanBase = analyzeAtomsAndOptical({ ...base, platform: 'ios', spacingOptions: { safeAreaInsets: safeArea } });
    const cleanMenu = analyzeAtomsAndOptical({ ...menu, platform: 'ios', spacingOptions: { safeAreaInsets: safeArea } });
    expectExactFindings(cleanBase.findings, []);
    expectExactFindings(cleanMenu.findings, []);

    const overflowTree = JSON.parse(raw);
    shiftIosSubtree(overflowTree.value.children[3], 0, 37);
    const [, overflowMenu] = parseIosLayersFromTree(overflowTree);
    expect(overflowMenu.layer.anchor).toBeDefined();
    expect(overflowMenu.layer.anchor!.surfaceRect).toEqual(box(660, 257, 176, 144));
    expect(overflowMenu.atoms.map(a => a.rect.top)).toEqual([269, 333]);
    const overflowRes = analyzeAtomsAndOptical({ ...overflowMenu, platform: 'ios' });
    expectExactFindings(overflowRes.findings, [
      {
        rule: 'popover-viewport-overflow',
        axis: 'spacing',
        deltaPx: 8,
        spacingMetrics: { direction: 'bottom', unit: 'pt', measuredPx: 8 },
      },
    ]);

    const safeTree = JSON.parse(raw);
    shiftIosSubtree(safeTree.value.children[2], 0, -64);
    const [safeBase] = parseIosLayersFromTree(safeTree);
    const safeRes = analyzeAtomsAndOptical({ ...safeBase, platform: 'ios', spacingOptions: { safeAreaInsets: safeArea } });
    expectExactFindings(safeRes.findings, [
      {
        rule: 'safe-area-violation',
        axis: 'spacing',
        subject: { text: 'Details' },
        anchor: { text: 'Details' },
        deltaPx: -16,
        spacingMetrics: { direction: 'top', safeAreaLineY: 32, unit: 'pt' },
      },
    ]);
  });
});

describe('8. Non-integer densities and scale factors', () => {
  it('Android preserves exact 2.75x (440 dpi) dp coordinates with matching PNG and catches 48 dp touch-target boundary violation', async () => {
    const density = 2.75;
    const treePath = join(fixturesDir, 'fractional-density.android.xml');
    const dir = await mkdtemp(join(tmpdir(), 'caliper-android-frac-'));
    try {
      const screenshotPath = join(dir, 'screen.png');
      await writeFile(screenshotPath, encodePng(createPixelImage(1080, 2400)));
      const [snap] = await loadAndroidDumpSnapshots({ treePath, screenshotPath, density });

      expect(snap.unit).toBe('dp');
      expect(snap.scaleFactor).toBe(2.75);
      expect(snap.screenSizePx).toEqual({ width: 1080, height: 2400 });
      expect(snap.atoms.map(a => ({ text: a.text, w: a.rect.width, h: a.rect.height }))).toEqual([
        { text: 'Primary', w: 120, h: 48 },
        { text: 'Secondary', w: 120, h: 48 },
      ]);

      const clean = analyzeAtomsAndOptical({ ...snap, platform: 'android' });
      expectExactFindings(clean.findings, []);

      const xml = readFileSync(treePath, 'utf8').replace('[418,330][748,462]', '[418,330][748,440]');
      const fault = analyzeAtomsAndOptical({
        ...parseAndroidUiAutomatorXml(xml, { density }),
        platform: 'android',
      });
      expectExactFindings(fault.findings, [
        {
          rule: 'touch-target-too-small',
          axis: 'size',
          subject: { text: 'Secondary', rect: { height: 40 } },
          anchor: { text: 'Secondary' },
          deltaPx: -8,
          spacingMetrics: { unit: 'dp', evidenceSource: 'accessibility-tree', expectedPx: 48 },
        },
        {
          rule: 'row-height-inconsistent',
          axis: 'size',
          subject: { text: 'Secondary' },
          anchor: { text: 'Primary' },
          deltaPx: -8,
        },
        {
          rule: 'y-rail-row-misalign',
          axis: 'y',
          subject: { text: 'Secondary' },
          anchor: { text: 'Primary' },
          deltaPx: -8,
        },
      ]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('iOS infers non-integer 2.61x PNG scale without altering fractional pt coordinates and catches 44 pt touch-target violation', async () => {
    const treePath = join(fixturesDir, 'fractional-scale.ios.idb.json');
    const dir = await mkdtemp(join(tmpdir(), 'caliper-ios-frac-'));
    try {
      const screenshotPath = join(dir, 'screen.png');
      await writeFile(screenshotPath, encodePng(createPixelImage(1080, 1920)));
      const [snap] = await loadIosDumpSnapshots({ treePath, screenshotPath });

      expect(snap.unit).toBe('pt');
      expect(snap.scaleFactor).toBe(2.61);
      expect(snap.atoms.map(a => ({ text: a.text, left: a.rect.left, top: a.rect.top, h: a.rect.height }))).toEqual([
        { text: 'Primary', left: 16.33, top: 120.67, h: 44 },
        { text: 'Secondary', left: 152.33, top: 120.67, h: 44 },
      ]);

      const clean = analyzeAtomsAndOptical({ ...snap, platform: 'ios' });
      expectExactFindings(clean.findings, []);

      const faultTree = JSON.parse(readFileSync(treePath, 'utf8'));
      faultTree[0].children[1].frame.height = 36;
      const fault = analyzeAtomsAndOptical({
        ...parseIosAccessibilityTree(faultTree),
        platform: 'ios',
      });
      expectExactFindings(fault.findings, [
        {
          rule: 'touch-target-too-small',
          axis: 'size',
          subject: { text: 'Secondary', rect: { height: 36 } },
          anchor: { text: 'Secondary' },
          deltaPx: -8,
          spacingMetrics: { unit: 'pt', evidenceSource: 'accessibility-tree', expectedPx: 44 },
        },
        {
          rule: 'row-height-inconsistent',
          axis: 'size',
          subject: { text: 'Secondary' },
          anchor: { text: 'Primary' },
          deltaPx: -8,
        },
        {
          rule: 'y-rail-row-misalign',
          axis: 'y',
          subject: { text: 'Secondary' },
          anchor: { text: 'Primary' },
          deltaPx: -8,
        },
      ]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe('Integrated adapter regressions (previously gated GAP-1 through GAP-4)', () => {
  it('GAP-1 (Android): 76 dp non-square large-font wrapped Button is extracted and catches 10 dp overlap', () => {
    const xml = `<hierarchy rotation="0"><node class="android.widget.FrameLayout" bounds="[0,0][1080,2400]">
      <node class="android.widget.Button" text="确认提交超大字号双语操作按钮 Confirm Large Font Action" clickable="true" bounds="[48,360][1032,588]"/>
      <node class="android.widget.Button" text="次要操作按钮 Secondary Action" clickable="true" bounds="[48,558][1032,702]"/>
    </node></hierarchy>`;
    const parsed = parseAndroidUiAutomatorXml(xml, { density: 3 });
    expect(parsed.atoms).toHaveLength(2);
    const { findings } = analyzeAtomsAndOptical({ ...parsed, platform: 'android' });
    expectExactFindings(findings, [
      { rule: 'element-overlap', axis: 'spacing', deltaPx: 10, spacingMetrics: { unit: 'dp' } },
    ]);
  });

  it('GAP-1 (iOS): 76 pt Dynamic Type wrapped Button is extracted and catches 10 pt overlap', () => {
    const tree = {
      value: {
        type: 'XCUIElementTypeWindow',
        rect: { x: 0, y: 0, width: 393, height: 852 },
        children: [
          {
            type: 'XCUIElementTypeButton',
            label: '确认提交超大字号双语操作按钮 Confirm Large Font Action',
            rect: { x: 16, y: 120, width: 361, height: 76 },
          },
          {
            type: 'XCUIElementTypeButton',
            label: '次要操作按钮 Secondary Action',
            rect: { x: 16, y: 186, width: 361, height: 48 },
          },
        ],
      },
    };
    const parsed = parseIosAccessibilityTree(tree);
    expect(parsed.atoms).toHaveLength(2);
    const { findings } = analyzeAtomsAndOptical({ ...parsed, platform: 'ios' });
    expectExactFindings(findings, [
      { rule: 'element-overlap', axis: 'spacing', deltaPx: 10, spacingMetrics: { unit: 'pt' } },
    ]);
  });

  it('GAP-2 (Android): full-bleed Compose clickable ViewGroup (> 94% vw) is extracted and catches 8 dp overlap', () => {
    const xml = `<hierarchy rotation="0"><node class="android.widget.FrameLayout" bounds="[0,0][1080,2400]">
      <node class="android.view.ViewGroup" clickable="true" bounds="[0,360][1080,504]">
        <node class="android.widget.TextView" text="Full-Bleed Row 1" clickable="false" bounds="[48,396][600,468]"/>
      </node>
      <node class="android.view.ViewGroup" clickable="true" bounds="[0,480][1080,624]">
        <node class="android.widget.TextView" text="Full-Bleed Row 2" clickable="false" bounds="[48,516][600,588]"/>
      </node>
    </node></hierarchy>`;
    const parsed = parseAndroidUiAutomatorXml(xml, { density: 3 });
    expect(parsed.atoms.map(a => a.text)).toEqual(['Full-Bleed Row 1', 'Full-Bleed Row 2']);
    const { findings } = analyzeAtomsAndOptical({ ...parsed, platform: 'android' });
    expect(findings.filter(f => f.rule === 'element-overlap')).toMatchObject([{
      deltaPx: 8,
      spacingMetrics: { unit: 'dp' },
    }]);
  });

  it('GAP-3a (Android): long localized Toolbar heading (> 40 chars) in valid escaped XML is extracted', () => {
    const longTitle = 'Account Security & Two-Factor Authentication — 账户安全与双重验证';
    const shortTitle = 'Account Security & 2FA Settings';
    const makeToolbarXml = (title: string) => `<hierarchy rotation="1"><node class="android.widget.FrameLayout" bounds="[0,0][2400,1080]">
      <node class="androidx.appcompat.widget.Toolbar" bounds="[0,0][2400,168]">
        <node class="android.widget.TextView" text="${escapeXmlAttr(title)}" bounds="[48,36][1200,132]"/>
      </node>
    </node></hierarchy>`;

    expect(parseAndroidUiAutomatorXml(makeToolbarXml(shortTitle), { density: 3 }).atoms.map(a => a.kind)).toEqual(['heading']);
    const parsed = parseAndroidUiAutomatorXml(makeToolbarXml(longTitle), { density: 3 });
    expect(parsed.atoms.map(a => a.kind)).toEqual(['heading']);
  });

  it('GAP-3b (iOS char cap): NavigationBar heading > 36 chars within legal <= 260 pt width is extracted', () => {
    const longTitleWithinWidth = 'Account Security & Two-Factor Settings — 账户安全';
    const shortTitleWithinWidth = 'Account Security & 2FA';
    const makeNavTree = (label: string) => ({
      value: {
        type: 'XCUIElementTypeWindow',
        rect: { x: 0, y: 0, width: 852, height: 393 },
        children: [{
          type: 'XCUIElementTypeNavigationBar',
          rect: { x: 0, y: 0, width: 852, height: 52 },
          children: [{
            type: 'XCUIElementTypeStaticText',
            label,
            rect: { x: 16, y: 12, width: 240, height: 28 },
          }],
        }],
      },
    });

    expect(parseIosAccessibilityTree(makeNavTree(shortTitleWithinWidth)).atoms.map(a => a.kind)).toEqual(['heading']);
    const parsed = parseIosAccessibilityTree(makeNavTree(longTitleWithinWidth));
    expect(parsed.atoms.map(a => a.kind)).toEqual(['heading']);
  });

  it('GAP-3c (iOS width cap): NavigationBar heading > 260 pt width within legal <= 36 chars is extracted', () => {
    const shortTitle = 'Account Security & 2FA';
    const makeNavTree = (width: number) => ({
      value: {
        type: 'XCUIElementTypeWindow',
        rect: { x: 0, y: 0, width: 852, height: 393 },
        children: [{
          type: 'XCUIElementTypeNavigationBar',
          rect: { x: 0, y: 0, width: 852, height: 52 },
          children: [{
            type: 'XCUIElementTypeStaticText',
            label: shortTitle,
            rect: { x: 16, y: 12, width, height: 28 },
          }],
        }],
      },
    });

    expect(parseIosAccessibilityTree(makeNavTree(260)).atoms.map(a => a.kind)).toEqual(['heading']);
    const parsed = parseIosAccessibilityTree(makeNavTree(320));
    expect(parsed.atoms.map(a => a.kind)).toEqual(['heading']);
  });

  it('GAP-4 (Android): declared clickable 20x20 dp ImageView inside clickable ViewGroup catches -28 dp declared-bounds risk', () => {
    const makeRowXml = (iconClickable: boolean) => `<hierarchy rotation="0"><node class="android.widget.FrameLayout" bounds="[0,0][1080,2400]">
      <node class="android.view.ViewGroup" clickable="true" bounds="[48,360][1032,504]">
        <node class="android.widget.TextView" text="Notifications" clickable="false" bounds="[72,396][540,468]"/>
        <node class="android.widget.ImageView" content-desc="Info" clickable="${iconClickable}" bounds="[936,402][996,462]"/>
      </node>
    </node></hierarchy>`;

    const parentDelegated = parseAndroidUiAutomatorXml(makeRowXml(false), { density: 3 });
    expect(parentDelegated.atoms.map(a => a.text)).toEqual(['Notifications']);
    expectExactFindings(analyzeAtomsAndOptical({ ...parentDelegated, platform: 'android' }).findings, []);

    const childClickable = parseAndroidUiAutomatorXml(makeRowXml(true), { density: 3 });
    expect(childClickable.atoms.map(a => a.text)).toContain('Info');
    const { findings } = analyzeAtomsAndOptical({ ...childClickable, platform: 'android' });
    expectExactFindings(findings, [
      {
        rule: 'touch-target-too-small',
        axis: 'size',
        subject: { text: 'Info', rect: { height: 20 } },
        anchor: { text: 'Info' },
        deltaPx: -28,
        spacingMetrics: { unit: 'dp', evidenceSource: 'accessibility-tree', expectedPx: 48 },
      },
    ]);
  });
});
