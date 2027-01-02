import { describe, expect, it } from 'vitest';
import { parseAndroidUiAutomatorXml } from '../../../src/adapters/android/extract.js';
import { parseIosAccessibilityTree } from '../../../src/adapters/ios/extract.js';
import { analyzeAtomsAndOptical } from '../../../src/core/pipeline.js';
import type { VisualAtom } from '../../../src/core/types/atom.js';
import type { LayoutSpec } from '../../../src/core/types/l2/spec.js';
import { analyzeCaptureSnapshot } from '../../../src/runtime/node-pipeline.js';
import {
  box,
  expectL0Unpolluted,
  guidelineItemsOf,
  makeNormalConfidenceFillerAtoms,
  makeTargetAtom,
} from './_helpers.js';

function makeMainCard(left: number, right: number, top = 120, height = 240, id = 'main-body'): VisualAtom {
  return {
    id,
    kind: 'card',
    subKind: 'card',
    tag: 'main',
    role: 'main',
    label: 'main body',
    selector: 'main',
    regionId: 'main',
    ancestorAtomIds: [],
    hasDistinctSurface: true,
    rect: box(left, top, right - left, height),
  };
}

describe('L1 Guidelines Matrix — Android & iOS (margins, spacing, typography & T2 RTL suppression)', () => {
  it('checks Android compact-body-margin (<600dp knife-edge 15.9dp vs 16.0dp, >=600dp skip) & T2 passing spec LTR/RTL physical edge suppression', () => {
    const fillers = makeNormalConfidenceFillerAtoms(20);
    // Viewport 390dp compact: left=12dp, right=378dp (right margin 12dp) -> both sides < 16dp
    const bodyTight = makeMainCard(12, 378);
    const bodyKnifeFail = makeMainCard(15.9, 374.1);
    const bodyKnifePass = makeMainCard(16, 374);

    const baseOff = analyzeAtomsAndOptical({
      atoms: [...fillers, bodyTight],
      viewport: { width: 390, height: 844 },
      platform: 'android',
      unit: 'dp',
      analyzerOptions: { guidelines: 'off' },
      lang: 'en',
    });
    const resFail = analyzeAtomsAndOptical({
      atoms: [...fillers, bodyTight],
      viewport: { width: 390, height: 844 },
      platform: 'android',
      unit: 'dp',
      analyzerOptions: { guidelines: 'auto' },
      lang: 'en',
    });
    expectL0Unpolluted(baseOff, resFail);
    const mItems = guidelineItemsOf(resFail, 'compact-body-margin');
    expect(mItems).toHaveLength(1);
    expect(mItems[0].reviewSides).toEqual(['start', 'end']);
    expect(mItems[0].measured).toEqual({ start: 12, end: 12 });

    // Knife-edge: 15.9dp fails, 16.0dp passes
    const res159 = analyzeAtomsAndOptical({
      atoms: [...fillers, bodyKnifeFail],
      viewport: { width: 390, height: 844 },
      platform: 'android',
      unit: 'dp',
      analyzerOptions: { guidelines: 'auto' },
      lang: 'en',
    });
    expect(res159.guidelines?.items.filter((i) => i.id === 'compact-body-margin')).toHaveLength(1);

    const res160 = analyzeAtomsAndOptical({
      atoms: [...fillers, bodyKnifePass],
      viewport: { width: 390, height: 844 },
      platform: 'android',
      unit: 'dp',
      analyzerOptions: { guidelines: 'auto' },
      lang: 'en',
    });
    expect(res160.guidelines?.state).toBe('measured');
    expect(res160.guidelines?.items.filter((i) => i.id === 'compact-body-margin')).toHaveLength(0);

    // Non-compact width (>= 600dp) skips with `non-compact-width`
    const resTablet = analyzeAtomsAndOptical({
      atoms: [...fillers, makeMainCard(12, 688)],
      viewport: { width: 700, height: 900 },
      platform: 'android',
      unit: 'dp',
      analyzerOptions: { guidelines: 'auto' },
      lang: 'en',
    });
    expect(resTablet.guidelines?.ruleSkips).toContainEqual({
      ruleId: 'compact-body-margin',
      skipReason: 'non-compact-width',
    });

    // T2 passing spec selective suppression (LTR): spec allows startMin: 12 on LTR -> suppresses physical left (`start`), keeps `end` reviewed!
    const ltrStartSpec: LayoutSpec = {
      version: 2,
      rules: [
        {
          id: 'allow-12dp-start',
          platform: 'android',
          scope: 'main',
          reference: 'contentPane',
          direction: 'ltr',
          pageMargin: { unit: 'dp', startMin: 12 },
        },
      ],
    };
    const ltrSuppressed = analyzeAtomsAndOptical({
      atoms: [...fillers, bodyTight],
      viewport: { width: 390, height: 844 },
      platform: 'android',
      unit: 'dp',
      analyzerOptions: { guidelines: 'auto', direction: 'ltr', layoutSpec: ltrStartSpec },
      lang: 'en',
    });
    expect(ltrSuppressed.specViolations).toEqual([]);
    const ltrItems = guidelineItemsOf(ltrSuppressed, 'compact-body-margin');
    expect(ltrItems).toHaveLength(1);
    expect(ltrItems[0].reviewSides).toEqual(['end']);

    // T2 passing spec selective suppression (RTL mirrored):
    // Body has left=10dp (RTL end), right margin=12dp (RTL start).
    // Passing spec covers RTL start (physical right >= 12dp) -> MUST suppress ONLY RTL `start` (physical right) and keep RTL `end` (physical left = 10dp) reviewed!
    const rtlBody = makeMainCard(10, 378);
    const rtlStartSpec: LayoutSpec = {
      version: 2,
      rules: [
        {
          id: 'rtl-allow-start-12dp',
          platform: 'android',
          scope: 'main',
          reference: 'contentPane',
          direction: 'rtl',
          pageMargin: { unit: 'dp', startMin: 12 },
        },
      ],
    };
    const rtlSuppressed = analyzeAtomsAndOptical({
      atoms: [...fillers, rtlBody],
      viewport: { width: 390, height: 844 },
      platform: 'android',
      unit: 'dp',
      analyzerOptions: { guidelines: 'auto', direction: 'rtl', layoutSpec: rtlStartSpec },
      lang: 'en',
    });
    expect(rtlSuppressed.specViolations).toEqual([]);
    const rtlItems = guidelineItemsOf(rtlSuppressed, 'compact-body-margin');
    expect(rtlItems).toHaveLength(1);
    expect(rtlItems[0].direction).toBe('rtl');
    expect(rtlItems[0].reviewSides).toEqual(['end']);

    // Failing T2 spec MUST NOT suppress T1!
    const failingSpec: LayoutSpec = {
      version: 2,
      rules: [
        {
          id: 'strict-20dp',
          platform: 'android',
          scope: 'main',
          reference: 'contentPane',
          pageMargin: { unit: 'dp', startMin: 20, endMin: 20 },
        },
      ],
    };
    const notSuppressed = analyzeAtomsAndOptical({
      atoms: [...fillers, bodyTight],
      viewport: { width: 390, height: 844 },
      platform: 'android',
      unit: 'dp',
      analyzerOptions: { guidelines: 'auto', layoutSpec: failingSpec },
      lang: 'en',
    });
    expect(notSuppressed.specViolations).toHaveLength(1);
    expect(guidelineItemsOf(notSuppressed, 'compact-body-margin')[0].reviewSides).toEqual([
      'start',
      'end',
    ]);
  });

  it('checks android-touch-target-spacing (positive gap <8dp vs 8dp pass vs 0dp touching/overlapping exclusion & measured-hit requirement)', () => {
    const fillers = makeNormalConfidenceFillerAtoms(20);
    const mkMeasuredHit = (id: string, left: number, top: number, w = 48, h = 48): VisualAtom =>
      makeTargetAtom(id, box(left, top, w, h), {
        hitRect: box(left, top, w, h),
        boundsEvidence: { layout: 'accessibility-tree', hit: 'native-view' },
      });

    // Pair 1 (TP knife-edge): positive gap = 7.8dp < 8dp -> MUST emit item
    const p1a = mkMeasuredHit('sp-fail-a', 20, 120);
    const p1b = mkMeasuredHit('sp-fail-b', 75.8, 120);

    // Pair 2 (Hard-Negative knife-edge): exact gap = 8.0dp -> PASS
    const p2a = mkMeasuredHit('sp-ok-a', 20, 200);
    const p2b = mkMeasuredHit('sp-ok-b', 76, 200);

    // Pair 3 (Hard-Negative isolation): touching (0dp) & overlapping (-4dp) -> EXCLUDED from L1 spacing (belongs to L0 overlap/crowding!)
    const p3a = mkMeasuredHit('touch-a', 20, 280);
    const p3b = mkMeasuredHit('touch-b', 68, 280); // gap = 0
    const p4a = mkMeasuredHit('ov-a', 20, 360);
    const p4b = mkMeasuredHit('ov-b', 64, 360); // overlap 4dp

    const atoms = [...fillers, p1a, p1b, p2a, p2b, p3a, p3b, p4a, p4b];
    const baseOff = analyzeAtomsAndOptical({
      atoms,
      viewport: { width: 390, height: 844 },
      platform: 'android',
      unit: 'dp',
      analyzerOptions: { guidelines: 'off' },
      lang: 'en',
    });
    const withL1 = analyzeAtomsAndOptical({
      atoms,
      viewport: { width: 390, height: 844 },
      platform: 'android',
      unit: 'dp',
      analyzerOptions: { guidelines: 'auto' },
      lang: 'en',
    });
    expectL0Unpolluted(baseOff, withL1);

    const spItems = guidelineItemsOf(withL1, 'android-touch-target-spacing');
    expect(spItems).toHaveLength(1);
    expect([...spItems[0].atomIds].sort()).toEqual(['sp-fail-a', 'sp-fail-b']);
    expect((spItems[0].measured as { gap: number }).gap).toBeCloseTo(7.8, 3);

    // Unmeasured layout-only targets MUST skip with `missing-measured-hit-rect`
    const unmeasured = analyzeAtomsAndOptical({
      atoms: [...fillers, makeTargetAtom('u1', box(20, 120, 48, 48)), makeTargetAtom('u2', box(72, 120, 48, 48))],
      viewport: { width: 390, height: 844 },
      platform: 'android',
      unit: 'dp',
      analyzerOptions: { guidelines: 'auto' },
      lang: 'en',
    });
    expect(unmeasured.guidelines?.ruleSkips).toContainEqual({
      ruleId: 'android-touch-target-spacing',
      skipReason: 'missing-measured-hit-rect',
    });
  });

  it('checks material3-typography-minimum on Android via parseAndroidUiAutomatorXml + analyzeCaptureSnapshot', async () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<hierarchy rotation="0">
  <node index="0" class="android.widget.LinearLayout" package="com.matrix.m3" bounds="[0,0][1170,2532]">
    <node index="0" class="android.widget.TextView" resource-id="com.matrix.m3:id/m3_low" text="Tiny caption" font-size="10.5" bounds="[48,120][540,180]"/>
    <node index="1" class="android.widget.TextView" resource-id="com.matrix.m3:id/m3_ok" text="Valid caption" font-size="11" bounds="[48,210][540,270]"/>
  </node>
</hierarchy>`;
    const parsed = parseAndroidUiAutomatorXml(xml, { density: 3, screenWidthPx: 1170, screenHeightPx: 2532 });
    const snap = {
      platform: 'android' as const,
      unit: 'dp' as const,
      scaleFactor: 3,
      target: 'android://matrix/m3-typo',
      title: 'M3 Typo',
      viewport: { id: 'and', label: 'Android', width: 390, height: 844 },
      atoms: [...makeNormalConfidenceFillerAtoms(20), ...parsed.atoms],
      typographySamples: parsed.typographySamples,
    };
    const offRes = await analyzeCaptureSnapshot(snap, { analyzerOptions: { guidelines: 'off' } });
    const onRes = await analyzeCaptureSnapshot(snap, { analyzerOptions: { guidelines: 'auto' } });
    expectL0Unpolluted(offRes.analysis, onRes.analysis);

    const m3Items = guidelineItemsOf(onRes.analysis, 'material3-typography-minimum');
    expect(m3Items).toHaveLength(1);
    expect(m3Items[0].selectors?.[0]).toContain('m3_low');
    expect(m3Items[0].referenceValue).toBe(11);
  });

  it('checks iOS ios-layout-margins (guide override, missing-guide skip, RTL T2 suppression) & ios-hig-typography-minimum', async () => {
    const fillers = makeNormalConfidenceFillerAtoms(20);
    const body = makeMainCard(12, 378);

    // 1. Missing layoutMargins guide with no typography/surface controls -> entire L1 skips with `missing-layout-margins-guide`
    const bareFillers = fillers.map(({ fontSizePx: _fs, ...rest }) => rest);
    const missingGuide = analyzeAtomsAndOptical({
      atoms: [...bareFillers, body],
      viewport: { width: 390, height: 844 },
      platform: 'ios',
      unit: 'pt',
      analyzerOptions: { guidelines: 'ios-hig' },
      lang: 'en',
    });
    expect(missingGuide.guidelines?.state).toBe('skipped');
    expect(missingGuide.guidelines?.skipReason).toBe('missing-layout-margins-guide');
    expect(missingGuide.guidelines?.ruleSkips).toContainEqual({
      ruleId: 'ios-layout-margins',
      skipReason: 'missing-layout-margins-guide',
    });

    // 2. Supplied layoutMargins (16pt) + analyzerOptions.layoutMargins priority over snapshot layoutMargins
    const baseOff = analyzeAtomsAndOptical({
      atoms: [...fillers, body],
      layoutMargins: { left: 20, right: 20, source: 'layout-margins-guide' },
      viewport: { width: 390, height: 844 },
      platform: 'ios',
      unit: 'pt',
      analyzerOptions: { guidelines: 'off' },
      lang: 'en',
    });
    const withOverride = analyzeAtomsAndOptical({
      atoms: [...fillers, body],
      layoutMargins: { left: 20, right: 20, source: 'layout-margins-guide' },
      viewport: { width: 390, height: 844 },
      platform: 'ios',
      unit: 'pt',
      analyzerOptions: {
        guidelines: 'auto',
        layoutMargins: { left: 16, right: 16, source: 'explicit' },
      },
      lang: 'en',
    });
    expectL0Unpolluted(baseOff, withOverride);
    const iosMarginItems = guidelineItemsOf(withOverride, 'ios-layout-margins');
    expect(iosMarginItems).toHaveLength(1);
    expect(iosMarginItems[0].guideSource).toBe('explicit');
    expect(iosMarginItems[0].reviewSides).toEqual(['start', 'end']);

    // 3. Knife-edge pass when body margins equal supplied 16pt guide
    const passGuide = analyzeAtomsAndOptical({
      atoms: [...fillers, makeMainCard(16, 374)],
      layoutMargins: { left: 16, right: 16, source: 'layout-margins-guide' },
      viewport: { width: 390, height: 844 },
      platform: 'ios',
      unit: 'pt',
      analyzerOptions: { guidelines: 'auto' },
      lang: 'en',
    });
    expect(passGuide.guidelines?.state).toBe('measured');
    expect(passGuide.guidelines?.items.filter((i) => i.id === 'ios-layout-margins')).toHaveLength(0);

    // 3b. iOS RTL T2 passing spec suppresses physical right (`start` in RTL) while retaining physical left (`end` in RTL)
    const iosRtlBody = makeMainCard(10, 378); // left=10pt (RTL end), right margin=12pt (RTL start)
    const iosRtlSpec: LayoutSpec = {
      version: 2,
      rules: [
        {
          id: 'ios-rtl-start-12pt',
          platform: 'ios',
          scope: 'main',
          reference: 'contentPane',
          direction: 'rtl',
          pageMargin: { unit: 'pt', startMin: 12 },
        },
      ],
    };
    const iosRtlRes = analyzeAtomsAndOptical({
      atoms: [...fillers, iosRtlBody],
      layoutMargins: { left: 16, right: 16, source: 'layout-margins-guide' },
      viewport: { width: 390, height: 844 },
      platform: 'ios',
      unit: 'pt',
      analyzerOptions: { guidelines: 'auto', direction: 'rtl', layoutSpec: iosRtlSpec },
      lang: 'en',
    });
    expect(iosRtlRes.specViolations).toEqual([]);
    const iosRtlItems = guidelineItemsOf(iosRtlRes, 'ios-layout-margins');
    expect(iosRtlItems).toHaveLength(1);
    expect(iosRtlItems[0].direction).toBe('rtl');
    expect(iosRtlItems[0].reviewSides).toEqual(['end']);

    // 4. ios-hig-typography-minimum via parseIosAccessibilityTree + analyzeCaptureSnapshot (10.5pt fail vs 11pt pass)
    const iosParsed = parseIosAccessibilityTree(
      {
        type: 'XCUIElementTypeApplication',
        name: 'HigApp',
        visible: true,
        enabled: true,
        frame: { x: 0, y: 0, width: 390, height: 844 },
        children: [
          { type: 'XCUIElementTypeStaticText', name: 'ios_tiny', label: 'Small label', visible: true, enabled: true, frame: { x: 20, y: 120, width: 120, height: 16 }, typography: { fontSize: 10.5 } },
          { type: 'XCUIElementTypeStaticText', name: 'ios_ok', label: 'Valid label', visible: true, enabled: true, frame: { x: 20, y: 150, width: 120, height: 18 }, typography: { fontSize: 11 } },
        ],
      },
      { screenWidthPt: 390, screenHeightPt: 844, scaleFactor: 3, layoutMargins: { left: 16, right: 16, source: 'layout-margins-guide' } },
    );
    const snap = {
      platform: 'ios' as const,
      unit: 'pt' as const,
      scaleFactor: 3,
      target: 'ios://matrix/hig-typo',
      title: 'iOS HIG Typo',
      viewport: { id: 'ios', label: 'iOS', width: 390, height: 844 },
      atoms: [...fillers, makeMainCard(16, 374), ...iosParsed.atoms],
      typographySamples: iosParsed.typographySamples,
      layoutMargins: iosParsed.layoutMargins,
    };
    const iosOff = await analyzeCaptureSnapshot(snap, { analyzerOptions: { guidelines: 'off' } });
    const iosOn = await analyzeCaptureSnapshot(snap, { analyzerOptions: { guidelines: 'auto' } });
    expectL0Unpolluted(iosOff.analysis, iosOn.analysis);

    const higTypo = guidelineItemsOf(iosOn.analysis, 'ios-hig-typography-minimum');
    expect(higTypo).toHaveLength(1);
    expect(higTypo[0].selectors?.[0]).toContain('ios_tiny');
    expect(higTypo[0].referenceValue).toBe(11);
  });
});
