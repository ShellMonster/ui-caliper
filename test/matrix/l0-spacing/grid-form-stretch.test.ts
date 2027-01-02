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

const ULTRAWIDE_VP = { width: 1920, height: 1080 } as const;

function makeCardRow(widths: readonly number[], gap = 16) {
  const out = [];
  let x = 40;
  for (let i = 0; i < widths.length; i++) {
    out.push(makeAtom(`col-${i}`, box(x, 100, widths[i], 160), { kind: 'card' }));
    x += widths[i] + gap;
  }
  return out;
}

describe('L0 Spacing Matrix — grid-column-width-drift, form-label-control-misalign & responsive-stretch-overflow', () => {
  describe('Q1 TP-Canonical (exact subject, anchor, axis, severity, signed deltaPx)', () => {
    it('locks grid-column-width-drift across 3-card (+10 error) and 2-card (+5/-5 warn) rows', () => {
      const three = analyzeSpacingAndGeometry(makeCardRow([240, 240, 250]), DESKTOP_VP);
      const fThree = expectExactFinding(three.findings, {
        rule: 'grid-column-width-drift',
        subjectId: 'col-2',
        anchorId: 'col-0',
        axis: 'size',
        severity: 'error',
        deltaPx: 10,
      });
      expect(fThree.spacingMetrics).toMatchObject({ kind: 'width', measuredPx: 250, expectedPx: 240 });

      const twoNeg = analyzeSpacingAndGeometry(makeCardRow([240, 235]), DESKTOP_VP);
      expectExactFinding(twoNeg.findings, {
        rule: 'grid-column-width-drift',
        subjectId: 'col-1',
        anchorId: 'col-0',
        axis: 'size',
        severity: 'warn',
        deltaPx: -5,
      });
    });

    it('locks form-label-control-misalign across vertical midY, horizontal gap, RTL, and KV first-line alignment', () => {
      // 1. Vertical centerline drift (+4 warn, -6 error)
      const vWarn = analyzeSpacingAndGeometry(
        [
          makeAtom('lbl', box(40, 114, 90, 20), { subKind: 'label', tag: 'label' }), // midY=124
          makeAtom('fld', box(142, 102, 220, 36), { subKind: 'field', tag: 'input' }), // midY=120 -> delta=+4
        ],
        DESKTOP_VP,
      );
      expectExactFinding(vWarn.findings, {
        rule: 'form-label-control-misalign',
        subjectId: 'lbl',
        anchorId: 'fld',
        axis: 'y',
        severity: 'warn',
        deltaPx: 4,
      });

      const vErr = analyzeSpacingAndGeometry(
        [
          makeAtom('lbl', box(40, 104, 90, 20), { subKind: 'label', tag: 'label' }), // midY=114
          makeAtom('fld', box(142, 102, 220, 36), { subKind: 'field', tag: 'input' }), // midY=120 -> delta=-6
        ],
        DESKTOP_VP,
      );
      expectExactFinding(vErr.findings, {
        rule: 'form-label-control-misalign',
        subjectId: 'lbl',
        anchorId: 'fld',
        axis: 'y',
        severity: 'error',
        deltaPx: -6,
      });

      // 2. 3-row horizontal label-to-field gap inconsistency [12, 12, 18] -> delta=+6 (error)
      const gapDrift = analyzeSpacingAndGeometry(
        [
          makeAtom('l0', box(40, 88, 80, 20), { subKind: 'label' }),
          makeAtom('f0', box(132, 80, 220, 36), { subKind: 'field' }),
          makeAtom('l1', box(40, 144, 80, 20), { subKind: 'label' }),
          makeAtom('f1', box(132, 136, 220, 36), { subKind: 'field' }),
          makeAtom('l2', box(40, 200, 80, 20), { subKind: 'label' }),
          makeAtom('f2', box(138, 192, 220, 36), { subKind: 'field' }),
        ],
        DESKTOP_VP,
      );
      expectExactFinding(gapDrift.findings, {
        rule: 'form-label-control-misalign',
        subjectId: 'f2',
        anchorId: 'l2',
        axis: 'spacing',
        severity: 'error',
        deltaPx: 6,
      });

      // 3. RTL label on right of field with vertical drift
      const rtlDrift = analyzeSpacingAndGeometry(
        [
          makeAtom('rtl-fld', box(100, 100, 220, 36), { subKind: 'field', isRtl: true }), // midY=118
          makeAtom('rtl-lbl', box(332, 113, 80, 20), { subKind: 'label', isRtl: true }), // midY=123 -> +5
        ],
        DESKTOP_VP,
      );
      expectExactFinding(rtlDrift.findings, {
        rule: 'form-label-control-misalign',
        subjectId: 'rtl-lbl',
        anchorId: 'rtl-fld',
        axis: 'y',
        severity: 'error',
        deltaPx: 5,
      });

      // 4. Key-value row: top-aligned label (20px) beside tall chip/button (48px) -> midY delta=-14 (error)
      const kvDrift = analyzeSpacingAndGeometry(
        [
          makeAtom('kv-k', box(40, 100, 80, 20), { subKind: 'label' }), // midY=110
          makeAtom('kv-v', box(132, 100, 120, 48), { subKind: 'pill', controlTag: 'chip' }), // midY=124 -> -14
        ],
        DESKTOP_VP,
      );
      expectExactFinding(kvDrift.findings, {
        rule: 'form-label-control-misalign',
        subjectId: 'kv-k',
        anchorId: 'kv-v',
        axis: 'y',
        severity: 'error',
        deltaPx: -14,
      });
    });

    it('locks responsive-stretch-overflow on desktop web & macOS (excess = width - 960)', () => {
      const webStretch = analyzeSpacingAndGeometry(
        [makeAtom('wide-in', box(120, 100, 1440, 40), { subKind: 'field', tag: 'input' })],
        ULTRAWIDE_VP,
        { platform: 'web', unit: 'px' },
      );
      const fWeb = expectExactFinding(webStretch.findings, {
        rule: 'responsive-stretch-overflow',
        subjectId: 'wide-in',
        anchorId: 'wide-in',
        axis: 'size',
        severity: 'warn',
        deltaPx: 480,
      });
      expect(fWeb.spacingMetrics).toMatchObject({ kind: 'width', measuredPx: 1440, expectedPx: 960, unit: 'px' });
    });
  });

  describe('Q2 Knife-Edge (θ ± ε)', () => {
    it.each([
      { label: 'width diff 2.99px (clean)', diff: 2.99, baseW: 240, expectSev: null },
      { label: 'width diff 3.0px (exact warn)', diff: 3.0, baseW: 240, expectSev: 'warn' as const },
      { label: 'width diff 7.99px (upper warn)', diff: 7.99, baseW: 240, expectSev: 'warn' as const },
      { label: 'width diff 8.0px (exact error)', diff: 8.0, baseW: 240, expectSev: 'error' as const },
      { label: 'width diff 24.0px (exact max)', diff: 24.0, baseW: 240, expectSev: 'error' as const },
      { label: 'width diff 24.01px (beyond max)', diff: 24.01, baseW: 240, expectSev: null },
      { label: 'minW 119.9px (below 120px floor)', diff: 6.0, baseW: 119.9, expectSev: null },
      { label: 'minW 120px (at floor -> TP)', diff: 6.0, baseW: 120, expectSev: 'warn' as const },
      { label: 'ratio 1.20 (120 vs 144 -> TP error)', diff: 24.0, baseW: 120, expectSev: 'error' as const },
    ])('grid-column-width-drift boundary: $label', ({ diff, baseW, expectSev }) => {
      const res = analyzeSpacingAndGeometry(makeCardRow([baseW, baseW + diff]), DESKTOP_VP);
      const hits = res.findings.filter((f) => f.rule === 'grid-column-width-drift');
      if (expectSev) {
        expectExactFinding(res.findings, {
          rule: 'grid-column-width-drift',
          subjectId: 'col-1',
          anchorId: 'col-0',
          axis: 'size',
          severity: expectSev,
          deltaPx: diff,
        });
      } else {
        expect(hits).toHaveLength(0);
      }
    });

    it.each([
      { label: 'field midY 2.49px (clean)', dy: 2.49, isSwitch: false, expectSev: null },
      { label: 'field midY 2.5px (exact warn)', dy: 2.5, isSwitch: false, expectSev: 'warn' as const },
      { label: 'field midY 5.0px (exact error)', dy: 5.0, isSwitch: false, expectSev: 'error' as const },
      { label: 'field midY 14.0px (exact max)', dy: 14.0, isSwitch: false, expectSev: 'error' as const },
      { label: 'field midY 14.01px (beyond max)', dy: 14.01, isSwitch: false, expectSev: null },
      { label: 'switch midY 18.0px (switch max TP)', dy: 18.0, isSwitch: true, expectSev: 'error' as const },
      { label: 'switch midY 18.01px (beyond switch max)', dy: 18.01, isSwitch: true, expectSev: null },
    ])('form-label-control-misalign vertical boundary: $label', ({ dy, isSwitch, expectSev }) => {
      // ctl height=44 centered at midY=122 (top=100..144); lbl height=20 at top=112+dy -> midY=122+dy
      const adjusted = analyzeSpacingAndGeometry(
        [
          makeAtom('lbl', box(40, 112 + dy, 80, 20), { subKind: 'label' }),
          makeAtom('ctl', box(132, 100, isSwitch ? 48 : 220, 44), {
            subKind: isSwitch ? 'button' : 'field',
            controlTag: isSwitch ? 'switch' : undefined,
          }),
        ],
        DESKTOP_VP,
      );
      const hits = adjusted.findings.filter((f) => f.rule === 'form-label-control-misalign');
      if (expectSev) {
        expectExactFinding(adjusted.findings, {
          rule: 'form-label-control-misalign',
          subjectId: 'lbl',
          anchorId: 'ctl',
          axis: 'y',
          severity: expectSev,
          deltaPx: dy,
        });
      } else {
        expect(hits).toHaveLength(0);
      }
    });

    it.each([
      { label: 'vp=1599 (below 1600 gate)', vpW: 1599, fldW: 1200, fldH: 40, expectHit: false },
      { label: 'vp=1600, w=1200 (75% -> TP)', vpW: 1600, fldW: 1200, fldH: 40, expectHit: true },
      { label: 'vp=1600, w=1199.9 (below 1200)', vpW: 1600, fldW: 1199.9, fldH: 40, expectHit: false },
      { label: 'vp=2000, w=1439 (71.95% < 72%)', vpW: 2000, fldW: 1439, fldH: 40, expectHit: false },
      { label: 'vp=2000, w=1440 (exact 72% -> TP)', vpW: 2000, fldW: 1440, fldH: 40, expectHit: true },
      { label: 'h=56 (exact max height -> TP)', vpW: 1920, fldW: 1440, fldH: 56, expectHit: true },
      { label: 'h=56.1 (multiline/textarea -> clean)', vpW: 1920, fldW: 1440, fldH: 56.1, expectHit: false },
    ])('responsive-stretch-overflow boundary: $label', ({ vpW, fldW, fldH, expectHit }) => {
      const res = analyzeSpacingAndGeometry(
        [makeAtom('fld', box(80, 100, fldW, fldH), { subKind: 'field' })],
        { width: vpW, height: 1000 },
        { platform: 'web', unit: 'px' },
      );
      const hits = res.findings.filter((f) => f.rule === 'responsive-stretch-overflow');
      if (expectHit) {
        expectExactFinding(res.findings, {
          rule: 'responsive-stretch-overflow',
          subjectId: 'fld',
          axis: 'size',
          severity: 'warn',
          deltaPx: fldW - 960,
        });
      } else {
        expect(hits).toHaveLength(0);
      }
    });
  });

  describe('Q3 Hard-Negative Lookalikes + Adjacent TP Counterexamples', () => {
    it('exempts Bento / unequal CSS Grid columns (ratio > 1.25), wide-gap separated cards (> 120px), and different depths', () => {
      // 1. Bento 3-column unequal split [120, 136, 152]: per-card delta=±16 <= 24, blocked ONLY by maxW/minW=1.267 > 1.25
      expect(
        analyzeSpacingAndGeometry(makeCardRow([120, 136, 152]), DESKTOP_VP).findings.filter(
          (f) => f.rule === 'grid-column-width-drift',
        ),
      ).toHaveLength(0);
      // Adjacent TP counterexample: [120, 135, 150] has maxW/minW=1.25 <= 1.25 -> fires ±15 errors
      const ratioBoundary = analyzeSpacingAndGeometry(makeCardRow([120, 135, 150]), DESKTOP_VP);
      expectExactFinding(ratioBoundary.findings, {
        rule: 'grid-column-width-drift',
        subjectId: 'col-2',
        anchorId: 'col-1',
        axis: 'size',
        severity: 'error',
        deltaPx: 15,
      });

      // 2. Cards separated by gapX=140 (> 120) -> 0 FP
      expect(
        analyzeSpacingAndGeometry(makeCardRow([240, 248], 140), DESKTOP_VP).findings.filter(
          (f) => f.rule === 'grid-column-width-drift',
        ),
      ).toHaveLength(0);

      // 3. Top-stacked form label above input -> 0 form-label-control-misalign FP
      const topStacked = analyzeSpacingAndGeometry(
        [
          makeAtom('lbl', box(40, 76, 120, 20), { subKind: 'label' }),
          makeAtom('fld', box(40, 102, 260, 36), { subKind: 'field' }),
        ],
        DESKTOP_VP,
      );
      expect(topStacked.findings.filter((f) => f.rule === 'form-label-control-misalign')).toHaveLength(0);

      // 4. Separate formId columns -> 0 cross-form matching
      const diffForms = analyzeSpacingAndGeometry(
        [
          makeAtom('lbl', box(40, 114, 80, 20), { subKind: 'label', formId: 'form-a' }),
          makeAtom('fld', box(132, 100, 220, 36), { subKind: 'field', formId: 'form-b' }),
        ],
        DESKTOP_VP,
      );
      expect(diffForms.findings.filter((f) => f.rule === 'form-label-control-misalign')).toHaveLength(0);

      // 5. responsive-stretch-overflow is strictly desktop (web/macos), NEVER fires on ios/android even on wide tablet
      for (const mobilePlatform of ['ios', 'android'] as const) {
        const mobRes = analyzeSpacingAndGeometry(
          [makeAtom('fld', box(80, 100, 1440, 44), { subKind: 'field' })],
          ULTRAWIDE_VP,
          { platform: mobilePlatform, unit: mobilePlatform === 'ios' ? 'pt' : 'dp' },
        );
        expect(mobRes.findings.filter((f) => f.rule === 'responsive-stretch-overflow')).toHaveLength(0);
      }
    });
  });

  describe('Q4 Multi-Platform Native Adapter Pipelines (Android / iOS / macOS)', () => {
    it('detects grid-column-width-drift across iOS, macOS, and Android native pipelines', () => {
      // iOS: two side-by-side Group cards 170pt vs 178pt
      const ios = parseIosAccessibilityTree(
        wrapIosApp([
          {
            type: 'XCUIElementTypeGroup',
            name: 'col1',
            frame: { x: 16, y: 120, width: 170, height: 140 },
            children: [
              { type: 'XCUIElementTypeButton', name: 'a1', label: 'A', frame: { x: 28, y: 136, width: 100, height: 44 } },
              { type: 'XCUIElementTypeButton', name: 'a2', label: 'B', frame: { x: 28, y: 196, width: 100, height: 44 } },
            ],
          },
          {
            type: 'XCUIElementTypeGroup',
            name: 'col2',
            frame: { x: 198, y: 120, width: 178, height: 140 },
            children: [
              { type: 'XCUIElementTypeButton', name: 'b1', label: 'C', frame: { x: 210, y: 136, width: 100, height: 44 } },
              { type: 'XCUIElementTypeButton', name: 'b2', label: 'D', frame: { x: 210, y: 196, width: 100, height: 44 } },
            ],
          },
        ]),
      );
      expect(ios.atoms.filter((a) => a.kind === 'card')).toHaveLength(2);
      const iosRes = analyzeSpacingAndGeometry(ios.atoms, ios.viewport, { platform: 'ios', unit: 'pt' });
      expectExactFinding(iosRes.findings, {
        rule: 'grid-column-width-drift',
        axis: 'size',
        severity: 'error',
        deltaPx: 8,
      });

      // macOS: two side-by-side cards 300pt vs 308pt + ultrawide AXTextField stretch (1440pt on 1800pt window)
      const mac = extractMacOSAtoms(
        buildMacCaptureResponse(
          [
            { id: 'c1', role: 'AXGroup', roleCategory: 'card', frame: box(40, 80, 300, 140) },
            { id: 'c2', role: 'AXGroup', roleCategory: 'card', frame: box(360, 80, 308, 140) },
            { id: 'wide-tf', role: 'AXTextField', roleCategory: 'field', identifier: 'wide-tf', frame: box(80, 280, 1440, 36) },
          ],
          1800,
          1000,
        ),
      );
      const macRes = analyzeSpacingAndGeometry(mac.atoms, { width: 1800, height: 1000 }, {
        platform: 'macos',
        unit: 'pt',
      });
      expectExactFinding(macRes.findings, {
        rule: 'grid-column-width-drift',
        subjectId: 'macos-c2',
        anchorId: 'macos-c1',
        axis: 'size',
        severity: 'error',
        deltaPx: 8,
      });
      expectExactFinding(macRes.findings, {
        rule: 'responsive-stretch-overflow',
        subjectId: 'macos-wide-tf',
        anchorId: 'macos-wide-tf',
        axis: 'size',
        severity: 'warn',
        deltaPx: 480,
      });

      // Android: CardView extraction + shared grid region width drift
      const xml = wrapAndroidHierarchy(
        `<node index="0" text="" resource-id="com.demo:id/c1" class="androidx.cardview.widget.CardView" package="com.demo" content-desc="" clickable="false" enabled="true" bounds="${androidBounds(16, 120, 170, 140)}" />
         <node index="1" text="" resource-id="com.demo:id/c2" class="androidx.cardview.widget.CardView" package="com.demo" content-desc="" clickable="false" enabled="true" bounds="${androidBounds(198, 120, 176, 140)}" />`,
      );
      const andParsed = parseAndroidUiAutomatorXml(xml, { density: 3 });
      const cards = andParsed.atoms.filter((a) => a.kind === 'card');
      expect(cards).toHaveLength(2);
      const shared = andParsed.atoms.map((a) => (a.kind === 'card' ? { ...a, regionId: 'grid' } : a));
      const andRes = analyzeSpacingAndGeometry(shared, andParsed.viewport, { platform: 'android', unit: 'dp' });
      expectExactFinding(andRes.findings, {
        rule: 'grid-column-width-drift',
        axis: 'size',
        severity: 'warn',
        deltaPx: 6,
      });
    });
  });
});
