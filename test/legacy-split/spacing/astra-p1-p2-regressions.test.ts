import { describe, expect, it } from 'vitest';
import { parseAndroidUiAutomatorXml } from '../../../src/adapters/android/extract.js';
import { parseIosAccessibilityTree } from '../../../src/adapters/ios/extract.js';
import { analyzeAtomsAndOptical } from '../../../src/core/pipeline.js';
import { analyzeRailGrid } from '../../../src/core/rails/analyze.js';
import { analyzeSpacingAndGeometry } from '../../../src/core/rules/spacing/analyze.js';
import type { VisualAtom } from '../../../src/core/types/atom.js';

function atom(
  id: string,
  left: number,
  top: number,
  width: number,
  height: number,
  overrides: Partial<VisualAtom> = {},
): VisualAtom {
  return {
    ...overrides,
    id,
    kind: overrides.kind ?? 'control',
    subKind: overrides.subKind ?? 'button',
    tag: overrides.tag ?? 'button',
    label: overrides.label ?? `button "${id}"`,
    text: overrides.text,
    selector: overrides.selector ?? `#${id}`,
    regionId: overrides.regionId ?? 'reg-1',
    ancestorAtomIds: overrides.ancestorAtomIds ?? [],
    inCardHeader: overrides.inCardHeader ?? false,
    isPillCandidate: overrides.isPillCandidate,
    rect: {
      left,
      top,
      right: left + width,
      bottom: top + height,
      width,
      height,
      midX: left + width / 2,
      midY: top + height / 2,
    },
  };
}

describe('Astra review P1 & P2 regression suite', () => {
  it('P1-1: detects cross-region element-overlap and element-crowded via global bounded sweep-line', () => {
    const atoms: VisualAtom[] = [
      atom('cross-ov-a', 40, 80, 120, 36, { regionId: 'card-left' }),
      atom('cross-ov-b', 140, 88, 120, 36, { regionId: 'card-right' }),
      atom('cross-cr-a', 40, 180, 90, 32, { subKind: 'button', regionId: 'toolbar-1' }),
      atom('cross-cr-b', 131, 180, 90, 32, { subKind: 'button', regionId: 'toolbar-2' }),
    ];

    const res = analyzeSpacingAndGeometry(atoms, { width: 1280, height: 800 });
    const overlaps = res.findings.filter((f) => f.rule === 'element-overlap');
    const crowded = res.findings.filter((f) => f.rule === 'element-crowded');

    expect(overlaps).toHaveLength(1);
    expect(overlaps[0].crossRegion).toBe(true);
    expect([overlaps[0].subject.id, overlaps[0].anchor.id].sort()).toEqual(['cross-ov-a', 'cross-ov-b']);

    expect(crowded).toHaveLength(1);
    expect(crowded[0].crossRegion).toBe(true);
    expect(crowded[0].subject.id).toBe('cross-cr-b');
    expect(crowded[0].anchor.id).toBe('cross-cr-a');
  });

  it('P1-2: excludes iOS NavigationBar and Android BottomNavigationView/TabLayout descendants from safe-area-violation', () => {
    const iosAtoms: VisualAtom[] = [
      atom('ios-nav', 0, 0, 393, 91, { kind: 'card', subKind: 'card', tag: 'NavigationBar' }),
      atom('ios-nav-back', 12, 20, 44, 44, { tag: 'Button', ancestorAtomIds: ['ios-nav'] }),
      atom('ios-nav-tiny', 320, 20, 28, 28, { tag: 'Button', ancestorAtomIds: ['ios-nav'] }),
      atom('ios-body-bad', 140, 20, 60, 44, { tag: 'Button' }),
    ];
    const iosRes = analyzeSpacingAndGeometry(iosAtoms, { width: 393, height: 852 }, { platform: 'ios', unit: 'pt' });
    expect(iosRes.findings.filter((f) => f.rule === 'safe-area-violation').map((f) => f.subject.id)).toEqual(['ios-body-bad']);
    expect(iosRes.findings.filter((f) => f.rule === 'touch-target-too-small').map((f) => f.subject.id)).toEqual(['ios-nav-tiny']);

    const androidAtoms: VisualAtom[] = [
      atom('and-tabs', 0, 0, 360, 56, { kind: 'card', subKind: 'card', tag: 'TabLayout' }),
      atom('and-tab-btn', 16, 8, 80, 48, { tag: 'Button', ancestorAtomIds: ['and-tabs'] }),
      atom('and-bnav', 0, 744, 360, 56, { kind: 'card', subKind: 'card', tag: 'BottomNavigationView' }),
      atom('and-bnav-home', 20, 750, 60, 48, { tag: 'Button', ancestorAtomIds: ['and-bnav'] }),
      atom('and-body-bad', 180, 750, 80, 48, { tag: 'Button' }),
    ];
    const andRes = analyzeSpacingAndGeometry(androidAtoms, { width: 360, height: 800 }, { platform: 'android', unit: 'dp' });
    expect(andRes.findings.filter((f) => f.rule === 'safe-area-violation').map((f) => f.subject.id)).toEqual(['and-body-bad']);
  });

  it('P1-3: does not false-flag card-padding-inconsistent on nested symmetric cards (outer 24px / inner 16px)', () => {
    const nestedCards: VisualAtom[] = [
      atom('outer-card', 100, 60, 448, 220, { kind: 'card', subKind: 'card', tag: 'div', regionId: 'root' }),
      atom('inner-card', 124, 84, 400, 172, { kind: 'card', subKind: 'card', tag: 'div', regionId: 'r-outer', ancestorAtomIds: ['outer-card'] }),
      atom('inner-field', 140, 100, 368, 140, { subKind: 'field', tag: 'input', regionId: 'r-inner', ancestorAtomIds: ['outer-card', 'inner-card'] }),
    ];

    const res = analyzeSpacingAndGeometry(nestedCards, { width: 1280, height: 800 });
    expect(res.findings.filter((f) => f.rule === 'card-padding-inconsistent')).toHaveLength(0);
    expect(res.findings.filter((f) => f.rule === 'card-padding-asymmetry')).toHaveLength(0);
  });

  it('P1-4: enforces unified [200..7680] x [200..4320] viewport bounds across all public analysis entrypoints', () => {
    const a = [atom('a', 40, 40, 80, 32)];
    const invalidViewports = [
      { width: 1, height: 1 },
      { width: 199, height: 800 },
      { width: 8000, height: 4000 },
      { width: 1280, height: 4321 },
      { width: Number.NaN, height: 800 },
      { width: 1280, height: Number.POSITIVE_INFINITY },
    ];

    for (const vp of invalidViewports) {
      expect(() => analyzeRailGrid(a, vp)).toThrow(RangeError);
      expect(() => analyzeSpacingAndGeometry(a, vp)).toThrow(RangeError);
      expect(() => analyzeAtomsAndOptical({ atoms: a, viewport: vp })).toThrow(RangeError);
    }
  });

  it('P2-5: checks spacing-off-grid on 2-element pairs (11px gap under gridStepPx: 8) without false sibling-gap-inconsistent', () => {
    const twoButtons: VisualAtom[] = [
      atom('pair-1', 40, 60, 80, 32),
      atom('pair-2', 131, 60, 80, 32),
    ];

    const res = analyzeSpacingAndGeometry(twoButtons, { width: 1280, height: 800 }, { gridStepPx: 8 });
    const offGrid = res.findings.filter((f) => f.rule === 'spacing-off-grid');
    expect(offGrid).toHaveLength(1);
    expect(offGrid[0].spacingMetrics).toBeDefined();
    expect(offGrid[0].spacingMetrics!.measuredPx).toBe(11);
    expect(offGrid[0].spacingMetrics!.expectedPx).toBe(8);
    expect(res.findings.filter((f) => f.rule === 'sibling-gap-inconsistent')).toHaveLength(0);
  });

  it('P2-6: preserves zero-gap segments so [0, 0, 8] and [0, 8] field chains catch sibling-gap-inconsistent', () => {
    const fourFields: VisualAtom[] = [
      atom('zf-1', 40, 40, 240, 32, { subKind: 'field', tag: 'input' }),
      atom('zf-2', 40, 72, 240, 32, { subKind: 'field', tag: 'input' }),
      atom('zf-3', 40, 104, 240, 32, { subKind: 'field', tag: 'input' }),
      atom('zf-4', 40, 144, 240, 32, { subKind: 'field', tag: 'input' }),
    ];
    const res4 = analyzeSpacingAndGeometry(fourFields, { width: 1280, height: 800 });
    const gap4 = res4.findings.filter((f) => f.rule === 'sibling-gap-inconsistent');
    expect(gap4).toHaveLength(1);
    expect(gap4[0].subject.id).toBe('zf-4');
    expect(gap4[0].deltaPx).toBe(8);

    const threeFields: VisualAtom[] = [
      atom('hf-1', 40, 200, 100, 32, { subKind: 'field', tag: 'input' }),
      atom('hf-2', 140, 200, 100, 32, { subKind: 'field', tag: 'input' }),
      atom('hf-3', 248, 200, 100, 32, { subKind: 'field', tag: 'input' }),
    ];
    const res3 = analyzeSpacingAndGeometry(threeFields, { width: 1280, height: 800 });
    const gap3 = res3.findings.filter((f) => f.rule === 'sibling-gap-inconsistent');
    expect(gap3).toHaveLength(1);
    expect(gap3[0].subject.id).toBe('hf-3');
    expect(gap3[0].deltaPx).toBe(4);
  });

  it('P1-1 re-review repro: preserves tall height=1000 control across 70+ active fillers (both separate-X and same-bucket) to catch element-overlap', () => {
    const tall = atom('tall-ctrl', 40, 20, 100, 1000, { regionId: 'r-tall' });
    const fillersA: VisualAtom[] = Array.from({ length: 70 }, (_, i) =>
      atom(`filler-a-${i}`, 200 + i * 14, 22 + i, 10, 960, { regionId: `r-fill-${i}` }),
    );
    const targetA = atom('target-a', 60, 820, 100, 40, { regionId: 'r-target' });

    const resA = analyzeSpacingAndGeometry([tall, ...fillersA, targetA], { width: 1280, height: 1200 });
    const ovA = resA.findings.filter(
      (f) => f.rule === 'element-overlap' && [f.subject.id, f.anchor.id].sort().join('|') === 'tall-ctrl|target-a',
    );
    expect(ovA).toHaveLength(1);
    expect(ovA[0].crossRegion).toBe(true);

    const tallB = atom('tall-b', 4, 20, 20, 1000, { regionId: 'r-tall-b' });
    const fillersB: VisualAtom[] = Array.from({ length: 70 }, (_, i) =>
      atom(`filler-b-${i}`, 28 + i * 1.85, 22 + i, 1.5, 450 + i, { regionId: `r-fb-${i}` }),
    );
    const targetB = atom('target-b', 10, 880, 16, 40, { regionId: 'r-target-b' });

    const resB = analyzeSpacingAndGeometry([tallB, ...fillersB, targetB], { width: 1280, height: 1200 });
    const ovB = resB.findings.filter(
      (f) => f.rule === 'element-overlap' && [f.subject.id, f.anchor.id].sort().join('|') === 'tall-b|target-b',
    );
    expect(ovB).toHaveLength(1);
  });

  it('P1-2 re-review repro: real Android BottomNavigationView/Toolbar XML & iOS NavigationBar/TabBar WDA JSON do not false-flag safe-area-violation', () => {
    const androidXml = `<?xml version='1.0' encoding='UTF-8'?>
<hierarchy rotation="0">
  <node package="com.demo.app" class="android.widget.FrameLayout" bounds="[0,0][1080,2400]" visible-to-user="true">
    <node package="com.demo.app" class="androidx.appcompat.widget.Toolbar" resource-id="com.demo.app:id/top_toolbar" bounds="[0,0][1080,168]" visible-to-user="true">
      <node package="com.demo.app" class="android.widget.ImageButton" resource-id="com.demo.app:id/nav_back" content-desc="返回" bounds="[24,18][168,162]" clickable="true" visible-to-user="true" />
    </node>
    <node package="com.demo.app" class="android.widget.LinearLayout" bounds="[0,168][1080,2400]" visible-to-user="true">
      <node package="com.demo.app" class="android.widget.Button" resource-id="com.demo.app:id/body_intruder" text="正文越界按钮" bounds="[60,2250][480,2394]" clickable="true" visible-to-user="true" />
    </node>
    <node package="com.demo.app" class="com.google.android.material.bottomnavigation.BottomNavigationView" resource-id="com.demo.app:id/bottom_nav" bounds="[0,2232][1080,2400]" visible-to-user="true">
      <node package="com.demo.app" class="android.widget.Button" resource-id="com.demo.app:id/tab_home" text="首页" bounds="[60,2244][300,2388]" clickable="true" visible-to-user="true" />
      <node package="com.demo.app" class="android.widget.Button" resource-id="com.demo.app:id/tab_me" text="我的" bounds="[720,2244][960,2388]" clickable="true" visible-to-user="true" />
    </node>
  </node>
</hierarchy>`;

    const parsedAndroid = parseAndroidUiAutomatorXml(androidXml, {
      density: 3,
      screenWidthPx: 1080,
      screenHeightPx: 2400,
    });
    const navHome = parsedAndroid.atoms.find((a) => a.selector.includes('tab_home'))!;
    const navBack = parsedAndroid.atoms.find((a) => a.selector.includes('nav_back'))!;
    const bodyIntruder = parsedAndroid.atoms.find((a) => a.selector.includes('body_intruder'))!;
    expect(navHome.inNavContainer).toBe(true);
    expect(navBack.inNavContainer).toBe(true);
    expect(bodyIntruder.inNavContainer).toBeUndefined();

    const androidSpacing = analyzeSpacingAndGeometry(parsedAndroid.atoms, parsedAndroid.viewport, {
      platform: 'android',
      unit: 'dp',
    });
    expect(androidSpacing.findings.filter((f) => f.rule === 'safe-area-violation').map((f) => f.subject.selector)).toEqual([
      'Button#body_intruder',
    ]);

    const iosWdaJson = {
      value: {
        type: 'XCUIElementTypeApplication',
        name: 'ShopApp',
        rect: { x: 0, y: 0, width: 393, height: 852 },
        isVisible: true,
        children: [
          {
            type: 'XCUIElementTypeNavigationBar',
            name: 'TopNav',
            rect: { x: 0, y: 0, width: 393, height: 91 },
            isVisible: true,
            children: [
              {
                type: 'XCUIElementTypeButton',
                name: 'navBackBtn',
                label: '返回',
                rect: { x: 12, y: 20, width: 44, height: 44 },
                isVisible: true,
                isEnabled: true,
              },
            ],
          },
          {
            type: 'XCUIElementTypeOther',
            rect: { x: 0, y: 0, width: 393, height: 852 },
            isVisible: true,
            children: [
              {
                type: 'XCUIElementTypeButton',
                name: 'bodyTopIntruder',
                label: '正文侵入顶部',
                rect: { x: 120, y: 24, width: 140, height: 44 },
                isVisible: true,
                isEnabled: true,
              },
            ],
          },
          {
            type: 'XCUIElementTypeTabBar',
            name: 'MainTabBar',
            rect: { x: 0, y: 769, width: 393, height: 83 },
            isVisible: true,
            children: [
              {
                type: 'XCUIElementTypeButton',
                name: 'tabHomeBtn',
                label: '首页',
                rect: { x: 24, y: 794, width: 60, height: 48 },
                isVisible: true,
                isEnabled: true,
              },
            ],
          },
        ],
      },
    };

    const parsedIos = parseIosAccessibilityTree(iosWdaJson);
    const iosNavBtn = parsedIos.atoms.find((a) => a.selector.includes('navBackBtn'))!;
    const iosTabBtn = parsedIos.atoms.find((a) => a.selector.includes('tabHomeBtn'))!;
    const iosBodyBtn = parsedIos.atoms.find((a) => a.selector.includes('bodyTopIntruder'))!;
    expect(iosNavBtn.inNavContainer).toBe(true);
    expect(iosTabBtn.inNavContainer).toBe(true);
    expect(iosBodyBtn.inNavContainer).toBeUndefined();

    const iosSpacing = analyzeSpacingAndGeometry(parsedIos.atoms, parsedIos.viewport, {
      platform: 'ios',
      unit: 'pt',
    });
    expect(iosSpacing.findings.filter((f) => f.rule === 'safe-area-violation').map((f) => f.subject.selector)).toEqual([
      'Button#bodyTopIntruder',
    ]);
  });

  it('exempts borderless transparent nav text buttons from element-crowded and isolates aside mini-cards from main card padding', () => {
    const atoms: VisualAtom[] = [
      atom('nav-a', 100, 12, 92, 36, { subKind: 'button', inNavContainer: true, hasDistinctSurface: false, regionId: 'nav' }),
      atom('nav-b', 192, 12, 96, 36, { subKind: 'button', inNavContainer: true, hasDistinctSurface: false, regionId: 'nav' }),
      atom('cta-a', 600, 12, 92, 36, { subKind: 'button', hasDistinctSurface: true, regionId: 'actions' }),
      atom('cta-b', 692, 12, 92, 36, { subKind: 'button', hasDistinctSurface: true, regionId: 'actions' }),
      atom('aside-card', 16, 120, 208, 120, { kind: 'card', subKind: 'card', inAsideContainer: true, regionId: 'aside' }),
      atom('aside-inner', 28, 132, 184, 96, { subKind: 'button', ancestorAtomIds: ['aside-card'], regionId: 'aside-card' }),
      atom('main-card-1', 280, 120, 280, 140, { kind: 'card', subKind: 'card', regionId: 'main' }),
      atom('main-inner-1', 304, 144, 232, 92, { subKind: 'button', ancestorAtomIds: ['main-card-1'], regionId: 'main-card-1' }),
      atom('main-card-2', 584, 120, 280, 140, { kind: 'card', subKind: 'card', regionId: 'main' }),
      atom('main-inner-2', 608, 144, 232, 92, { subKind: 'button', ancestorAtomIds: ['main-card-2'], regionId: 'main-card-2' }),
    ];

    const res = analyzeSpacingAndGeometry(atoms, { width: 1280, height: 800 });
    expect(res.findings.filter((f) => f.rule === 'element-crowded').map((f) => f.subject.id)).toEqual(['cta-b']);
    expect(res.findings.filter((f) => f.rule === 'card-padding-inconsistent')).toHaveLength(0);
  });
});
