import { describe, expect, it } from 'vitest';
import { parseAndroidUiAutomatorXml } from '../../../src/adapters/android/extract.js';
import { parseIosAccessibilityTree } from '../../../src/adapters/ios/extract.js';
import { extractMacOSAtoms } from '../../../src/adapters/macos/index.js';
import { analyzeSpacingAndGeometry } from '../../../src/core/rules/spacing/analyze.js';
import {
  androidBounds,
  box,
  buildMacCaptureResponse,
  DESKTOP_VP,
  expectExactFinding,
  makeAtom,
  wrapAndroidHierarchy,
  wrapIosApp,
} from '../l0-rails/_fixtures.js';

const IOS_NOTCH_VP = { width: 393, height: 852 } as const;
const ANDROID_VP = { width: 411.43, height: 914.29 } as const;

describe('L0 Spacing Matrix — safe-area-violation, touch-target-too-small & spacing-off-grid', () => {
  describe('Q1 TP-Canonical (exact subject, anchor, axis, severity, signed deltaPx & evidence)', () => {
    it('locks safe-area-violation across iOS notch top (47pt), Home Indicator bottom (34pt), and landscape left/right insets', () => {
      const ios = analyzeSpacingAndGeometry(
        [
          makeAtom('top-btn', box(24, 30, 120, 44)), // top=30 < 47 -> delta=-17
          makeAtom('bot-btn', box(24, 791, 120, 44)), // bottom=835 > 818 -> delta=+17
        ],
        IOS_NOTCH_VP,
        { platform: 'ios', unit: 'pt' },
      );
      expect(ios.resolvedSafeArea.status).toBe('inferred-default');
      const fTop = expectExactFinding(ios.findings, {
        rule: 'safe-area-violation',
        subjectId: 'top-btn',
        anchorId: 'top-btn',
        axis: 'spacing',
        severity: 'error',
        deltaPx: -17,
      });
      expect(fTop.spacingMetrics).toMatchObject({
        kind: 'safe-area',
        direction: 'top',
        measuredPx: 30,
        expectedPx: 47,
        evidenceSource: 'heuristic-default',
        isInferred: true,
      });
      const fBot = expectExactFinding(ios.findings, {
        rule: 'safe-area-violation',
        subjectId: 'bot-btn',
        anchorId: 'bot-btn',
        axis: 'spacing',
        severity: 'error',
        deltaPx: 17,
      });
      expect(fBot.spacingMetrics).toMatchObject({
        kind: 'safe-area',
        direction: 'bottom',
        measuredPx: 17,
        expectedPx: 34,
        isInferred: true,
      });

      // Landscape explicit left/right insets (confirmed: true, isInferred: false)
      const land = analyzeSpacingAndGeometry(
        [
          makeAtom('l-btn', box(32, 120, 100, 44)), // left=32 < 47 -> -15
          makeAtom('r-btn', box(715, 120, 100, 44)), // right=815 > 805 -> +10
        ],
        { width: 852, height: 393 },
        { platform: 'ios', unit: 'pt', safeAreaInsets: { top: 0, bottom: 21, left: 47, right: 47 } },
      );
      expect(land.resolvedSafeArea.status).toBe('configured');
      const fLeft = expectExactFinding(land.findings, {
        rule: 'safe-area-violation',
        subjectId: 'l-btn',
        axis: 'spacing',
        severity: 'error',
        deltaPx: -15,
      });
      expect(fLeft.spacingMetrics?.isInferred).toBe(false);
      expectExactFinding(land.findings, {
        rule: 'safe-area-violation',
        subjectId: 'r-btn',
        axis: 'spacing',
        severity: 'error',
        deltaPx: 10,
      });
    });

    it('locks touch-target-too-small on iOS (44pt) and Android (48dp) with hitRect precedence', () => {
      const ios = analyzeSpacingAndGeometry(
        [makeAtom('tiny', box(24, 120, 36, 36))],
        IOS_NOTCH_VP,
        { platform: 'ios', unit: 'pt' },
      );
      const fIos = expectExactFinding(ios.findings, {
        rule: 'touch-target-too-small',
        subjectId: 'tiny',
        anchorId: 'tiny',
        axis: 'size',
        severity: 'warn',
        deltaPx: -8,
      });
      // Layout-only fallback does NOT write measuredPx (reserved for measured hitRect)
      expect(fIos.spacingMetrics?.measuredPx).toBeUndefined();
      expect(fIos.spacingMetrics?.expectedPx).toBe(44);

      const and = analyzeSpacingAndGeometry(
        [
          makeAtom('measured-small', box(24, 120, 40, 40), {
            hitRect: box(24, 120, 40, 40),
            boundsEvidence: { layout: 'accessibility-tree', hit: 'accessibility-tree' },
          }),
        ],
        ANDROID_VP,
        { platform: 'android', unit: 'dp' },
      );
      const fAnd = expectExactFinding(and.findings, {
        rule: 'touch-target-too-small',
        subjectId: 'measured-small',
        axis: 'size',
        severity: 'warn',
        deltaPx: -8,
      });
      expect(fAnd.spacingMetrics).toMatchObject({ kind: 'touch-target', measuredPx: 40, expectedPx: 48 });
    });

    it('locks opt-in spacing-off-grid on 8px (Web/iOS) and 4dp (Android) grids for gaps & card padding', () => {
      const offGapAndPad = analyzeSpacingAndGeometry(
        [
          makeAtom('b1', box(40, 80, 100, 36)),
          makeAtom('b2', box(153, 80, 100, 36)), // gap = 13 -> nearest 16, delta = -3
          makeAtom('card', box(40, 160, 260, 120), { kind: 'card' }),
          makeAtom('in-c', box(58, 176, 224, 88), { ancestorAtomIds: ['card'] }), // padLeft=18 -> nearest 16, delta=+2
        ],
        DESKTOP_VP,
        { gridStepPx: 8 },
      );
      expectExactFinding(offGapAndPad.findings, {
        rule: 'spacing-off-grid',
        subjectId: 'b2',
        anchorId: 'b1',
        axis: 'spacing',
        severity: 'warn',
        deltaPx: -3,
      });
      const padOff = offGapAndPad.findings.filter(
        (f) => f.rule === 'spacing-off-grid' && f.subject.id === 'card',
      );
      expect(padOff.length).toBeGreaterThanOrEqual(1);
      expect(padOff[0]).toMatchObject({ axis: 'spacing', severity: 'warn', deltaPx: 2 });
    });
  });

  describe('Q2 Knife-Edge (θ ± ε)', () => {
    it.each([
      { label: 'iOS top=46.0 (inset 47 - 1.0 tolerance -> clean)', top: 46.0, expectHit: false },
      { label: 'iOS top=45.99 (inset 47 - 1.01 -> TP)', top: 45.99, expectHit: true },
    ])('safe-area-violation top boundary: $label', ({ top, expectHit }) => {
      const res = analyzeSpacingAndGeometry(
        [makeAtom('btn', box(24, top, 120, 44))],
        IOS_NOTCH_VP,
        { platform: 'ios', unit: 'pt' },
      );
      const hits = res.findings.filter((f) => f.rule === 'safe-area-violation');
      if (expectHit) {
        expectExactFinding(res.findings, {
          rule: 'safe-area-violation',
          subjectId: 'btn',
          axis: 'spacing',
          severity: 'error',
          deltaPx: -(47 - top),
        });
      } else {
        expect(hits).toHaveLength(0);
      }
    });

    it.each([
      { label: 'iOS 43.49pt (TP)', platform: 'ios' as const, size: 43.49, expectHit: true, expectedDelta: -0.51 },
      { label: 'iOS 43.5pt (within 0.5 tol -> clean)', platform: 'ios' as const, size: 43.5, expectHit: false, expectedDelta: 0 },
      { label: 'Android 47.49dp (TP)', platform: 'android' as const, size: 47.49, expectHit: true, expectedDelta: -0.51 },
      { label: 'Android 47.5dp (within 0.5 tol -> clean)', platform: 'android' as const, size: 47.5, expectHit: false, expectedDelta: 0 },
    ])('touch-target-too-small boundary: $label', ({ platform, size, expectHit, expectedDelta }) => {
      const res = analyzeSpacingAndGeometry(
        [makeAtom('btn', box(24, 120, size, size))],
        IOS_NOTCH_VP,
        { platform, unit: platform === 'ios' ? 'pt' : 'dp' },
      );
      const hits = res.findings.filter((f) => f.rule === 'touch-target-too-small');
      if (expectHit) {
        expectExactFinding(res.findings, {
          rule: 'touch-target-too-small',
          subjectId: 'btn',
          axis: 'size',
          severity: 'warn',
          deltaPx: expectedDelta,
        });
      } else {
        expect(hits).toHaveLength(0);
      }
    });

    it.each([
      { label: '8px grid gap=15.0 (|delta|=1.0 -> clean)', gap: 15.0, expectHit: false, expectedDelta: 0 },
      { label: '8px grid gap=14.99 (|delta|=1.01 -> TP)', gap: 14.99, expectHit: true, expectedDelta: -1.01 },
      { label: '8px grid gap=17.0 (|delta|=1.0 -> clean)', gap: 17.0, expectHit: false, expectedDelta: 0 },
      { label: '8px grid gap=17.01 (|delta|=1.01 -> TP)', gap: 17.01, expectHit: true, expectedDelta: 1.01 },
    ])('spacing-off-grid boundary (gridStepPx=8): $label', ({ gap, expectHit, expectedDelta }) => {
      const res = analyzeSpacingAndGeometry(
        [makeAtom('b1', box(40, 100, 100, 36)), makeAtom('b2', box(140 + gap, 100, 100, 36))],
        DESKTOP_VP,
        { gridStepPx: 8 },
      );
      const hits = res.findings.filter((f) => f.rule === 'spacing-off-grid');
      if (expectHit) {
        expectExactFinding(res.findings, {
          rule: 'spacing-off-grid',
          subjectId: 'b2',
          anchorId: 'b1',
          axis: 'spacing',
          severity: 'warn',
          deltaPx: expectedDelta,
        });
      } else {
        expect(hits).toHaveLength(0);
      }
    });
  });

  describe('Q3 Hard-Negative Lookalikes + Adjacent TP Counterexamples', () => {
    it('exempts nav subtrees & scroll-clipped bottom controls from safe-area-violation, and disables mobile rules on web/macos', () => {
      // 1. Inside NavigationBar / inNavContainer -> 0 safe-area-violation
      const navSafe = analyzeSpacingAndGeometry(
        [makeAtom('nav-back', box(16, 12, 44, 44), { inNavContainer: true })],
        IOS_NOTCH_VP,
        { platform: 'ios', unit: 'pt' },
      );
      expect(navSafe.findings.filter((f) => f.rule === 'safe-area-violation')).toHaveLength(0);

      // 2. Scroll-clipped bottom item peeking into home indicator -> 0 FP
      const scrollClipped = analyzeSpacingAndGeometry(
        [
          makeAtom('list-item', box(16, 800, 360, 48), {
            insideScrollWrapper: true,
            visibleRect: box(16, 800, 360, 18),
          }),
        ],
        IOS_NOTCH_VP,
        { platform: 'ios', unit: 'pt' },
      );
      expect(scrollClipped.findings.filter((f) => f.rule === 'safe-area-violation')).toHaveLength(0);

      // 3. Web & macOS -> resolvedSafeArea.status === 'not-applicable', 0 safe-area & 0 touch-target
      for (const desktop of ['web', 'macos'] as const) {
        const res = analyzeSpacingAndGeometry(
          [makeAtom('tiny-top', box(16, 4, 20, 20))],
          DESKTOP_VP,
          { platform: desktop, unit: desktop === 'macos' ? 'pt' : 'px' },
        );
        expect(res.resolvedSafeArea.status).toBe('not-applicable');
        expect(
          res.findings.filter(
            (f) => f.rule === 'safe-area-violation' || f.rule === 'touch-target-too-small',
          ),
        ).toHaveLength(0);
      }
    });

    it('exempts 28pt visual pill wrapped in 44x44pt hitRect & disabled controls from touch-target-too-small, and keeps spacing-off-grid off by default', () => {
      // 1. 28pt visual pill inside 44x44pt hitRect -> 0 FP; counterexample: 36x36pt hitRect -> TP!
      const goodHit = analyzeSpacingAndGeometry(
        [
          makeAtom('pill-ok', box(24, 120, 28, 28), {
            subKind: 'pill',
            visualRect: box(24, 120, 28, 28),
            hitRect: box(16, 112, 44, 44),
            boundsEvidence: { layout: 'accessibility-tree', hit: 'accessibility-tree', visual: 'accessibility-tree' },
          }),
        ],
        IOS_NOTCH_VP,
        { platform: 'ios', unit: 'pt' },
      );
      expect(goodHit.findings.filter((f) => f.rule === 'touch-target-too-small')).toHaveLength(0);

      const smallHit = analyzeSpacingAndGeometry(
        [
          makeAtom('pill-bad', box(24, 120, 28, 28), {
            subKind: 'pill',
            visualRect: box(24, 120, 28, 28),
            hitRect: box(20, 116, 36, 36),
            boundsEvidence: { layout: 'accessibility-tree', hit: 'accessibility-tree', visual: 'accessibility-tree' },
          }),
        ],
        IOS_NOTCH_VP,
        { platform: 'ios', unit: 'pt' },
      );
      expectExactFinding(smallHit.findings, {
        rule: 'touch-target-too-small',
        subjectId: 'pill-bad',
        axis: 'size',
        severity: 'warn',
        deltaPx: -8,
      });

      // 2. Disabled small control -> 0 touch-target FP
      const disabledRes = analyzeSpacingAndGeometry(
        [makeAtom('dis', box(24, 120, 28, 28), { isDisabled: true })],
        IOS_NOTCH_VP,
        { platform: 'ios', unit: 'pt' },
      );
      expect(disabledRes.findings.filter((f) => f.rule === 'touch-target-too-small')).toHaveLength(0);

      // 3. spacing-off-grid is opt-in (disabled when gridStepPx is undefined)
      const defaultOff = analyzeSpacingAndGeometry(
        [makeAtom('b1', box(40, 100, 100, 36)), makeAtom('b2', box(153, 100, 100, 36))],
        DESKTOP_VP,
      );
      expect(defaultOff.findings.filter((f) => f.rule === 'spacing-off-grid')).toHaveLength(0);
    });
  });

  describe('Q4 Multi-Platform Native Adapter Pipelines (Android 2.625x / iOS / macOS)', () => {
    it('verifies Android 2.625x density quantization (125px=47.62dp clean vs 124px=47.24dp TP), safe-area, and 4dp grid', () => {
      // At density=2.625: 125px -> 47.62dp (>= 47.5 clean); 124px -> 47.24dp (< 47.5 TP, shortfall -0.76dp)
      // Status bar [0,0][1080,63] -> 24dp safe area; button at top=16dp (42px) intrudes by -8dp
      const xml = `<?xml version="1.0" encoding="UTF-8"?>
<hierarchy rotation="0">
  <node index="0" text="" resource-id="com.demo:id/root" class="android.widget.FrameLayout" package="com.demo" content-desc="" clickable="false" enabled="true" bounds="[0,0][1080,2400]">
    <node index="0" text="OkTarget" resource-id="com.demo:id/ok_btn" class="android.widget.Button" package="com.demo" content-desc="" clickable="true" enabled="true" bounds="[42,300][167,425]" />
    <node index="1" text="SmallTarget" resource-id="com.demo:id/small_btn" class="android.widget.Button" package="com.demo" content-desc="" clickable="true" enabled="true" bounds="[204,300][328,424]" />
    <node index="2" text="Intrude" resource-id="com.demo:id/top_btn" class="android.widget.Button" package="com.demo" content-desc="" clickable="true" enabled="true" bounds="[42,42][200,168]" />
  </node>
</hierarchy>`;
      const parsed = parseAndroidUiAutomatorXml(xml, { density: 2.625 });
      expect(parsed.atoms).toHaveLength(3);
      const res = analyzeSpacingAndGeometry(parsed.atoms, parsed.viewport, {
        platform: 'android',
        unit: 'dp',
        gridStepPx: 4,
      });

      // Only small_btn (47.24dp) fires touch-target-too-small; ok_btn (47.62dp) passes!
      const touchHits = res.findings.filter((f) => f.rule === 'touch-target-too-small');
      expect(touchHits).toHaveLength(1);
      expect(touchHits[0].subject.testId).toBe('com.demo:id/small_btn');
      expect(Math.abs(touchHits[0].deltaPx - -0.76)).toBeLessThanOrEqual(0.05);

      // top_btn at 16dp < 24dp safe area -> -8dp intrusion
      expectExactFinding(res.findings, {
        rule: 'safe-area-violation',
        axis: 'spacing',
        severity: 'error',
        deltaPx: -8,
      });

      // Gap between ok_btn (right=63.62dp) and small_btn (left=77.71dp) = 14.09dp -> off 4dp grid (nearest 16, delta=-1.91)
      expect(res.findings.some((f) => f.rule === 'spacing-off-grid')).toBe(true);
    });

    it('verifies iOS notch safe-area, NavigationBar exemption, 44pt hitRect vs 28pt visualFrame, and 8pt grid via parseIosAccessibilityTree', () => {
      const parsed = parseIosAccessibilityTree(
        wrapIosApp([
          {
            type: 'XCUIElementTypeNavigationBar',
            name: 'nav',
            frame: { x: 0, y: 0, width: 393, height: 88 },
            children: [
              { type: 'XCUIElementTypeButton', name: 'back', label: 'Back', frame: { x: 16, y: 20, width: 44, height: 44 } },
            ],
          },
          { type: 'XCUIElementTypeButton', name: 'intrude_top', label: 'Top', frame: { x: 240, y: 30, width: 100, height: 44 } },
          {
            type: 'XCUIElementTypeButton',
            name: 'pill_44_hit',
            label: 'Tag',
            frame: { x: 16, y: 140, width: 44, height: 44 },
            visualFrame: box(24, 148, 28, 28),
          },
          { type: 'XCUIElementTypeButton', name: 'small_36', label: 'Go', frame: { x: 73, y: 140, width: 36, height: 36 } },
        ]),
      );
      const res = analyzeSpacingAndGeometry(parsed.atoms, parsed.viewport, {
        platform: 'ios',
        unit: 'pt',
        gridStepPx: 8,
      });

      // back inside NavigationBar is exempt; intrude_top fires safe-area-violation (-17pt)
      const safeHits = res.findings.filter((f) => f.rule === 'safe-area-violation');
      expect(safeHits).toHaveLength(1);
      expect(safeHits[0].subject.testId).toBe('intrude_top');
      expect(safeHits[0].deltaPx).toBe(-17);

      // pill_44_hit (44pt hit frame, 28pt visualFrame) is 0 FP; small_36 fires -8pt
      const touchHits = res.findings.filter((f) => f.rule === 'touch-target-too-small');
      expect(touchHits).toHaveLength(1);
      expect(touchHits[0].subject.testId).toBe('small_36');
      expect(touchHits[0].deltaPx).toBe(-8);

      // Gap between pill_44_hit (right=60) and small_36 (left=73) = 13pt -> off 8pt grid (-3pt)
      expectExactFinding(res.findings, {
        rule: 'spacing-off-grid',
        axis: 'spacing',
        severity: 'warn',
        deltaPx: -3,
      });
    });

    it('verifies macOS safe-area not-applicable, zero mobile touch findings, and active 8pt spacing-off-grid via extractMacOSAtoms', () => {
      const mac = extractMacOSAtoms(
        buildMacCaptureResponse([
          { id: 'b1', role: 'AXButton', roleCategory: 'button', title: 'A', frame: box(24, 12, 24, 24) },
          { id: 'b2', role: 'AXButton', roleCategory: 'button', title: 'B', frame: box(61, 12, 24, 24) }, // gap=13pt
        ]),
      );
      const res = analyzeSpacingAndGeometry(mac.atoms, { width: 1000, height: 700 }, {
        platform: 'macos',
        unit: 'pt',
        gridStepPx: 8,
      });
      expect(res.resolvedSafeArea.status).toBe('not-applicable');
      expect(res.findings.filter((f) => f.rule === 'safe-area-violation')).toHaveLength(0);
      expect(res.findings.filter((f) => f.rule === 'touch-target-too-small')).toHaveLength(0);
      expectExactFinding(res.findings, {
        rule: 'spacing-off-grid',
        subjectId: 'macos-b2',
        anchorId: 'macos-b1',
        axis: 'spacing',
        severity: 'warn',
        deltaPx: -3,
      });
    });
  });
});
