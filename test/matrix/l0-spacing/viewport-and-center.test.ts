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

const MOBILE_VP = { width: 390, height: 844 } as const;

describe('L0 Spacing Matrix — viewport-margin-asymmetry, viewport-edge-flush & container-center-drift', () => {
  describe('Q1 TP-Canonical (exact subject, anchor, axis, severity, signed deltaPx)', () => {
    it('locks viewport-margin-asymmetry negative (error) and positive (warn) contracts', () => {
      // left=16, right=366 in 390 -> leftMargin=16, rightMargin=24 -> delta=-8 (error)
      const neg = analyzeSpacingAndGeometry(
        [makeAtom('main-card', box(16, 100, 350, 140), { kind: 'card' })],
        MOBILE_VP,
      );
      const fNeg = expectExactFinding(neg.findings, {
        rule: 'viewport-margin-asymmetry',
        subjectId: 'main-card',
        anchorId: 'main-card',
        axis: 'spacing',
        severity: 'error',
        deltaPx: -8,
      });
      expect(fNeg.spacingMetrics).toMatchObject({ kind: 'margin', measuredPx: 24, expectedPx: 16 });

      // left=20, right=374 in 390 -> leftMargin=20, rightMargin=16 -> delta=+4 (warn)
      const pos = analyzeSpacingAndGeometry(
        [makeAtom('main-card', box(20, 100, 354, 140), { kind: 'card' })],
        MOBILE_VP,
      );
      expectExactFinding(pos.findings, {
        rule: 'viewport-margin-asymmetry',
        subjectId: 'main-card',
        anchorId: 'main-card',
        axis: 'spacing',
        severity: 'warn',
        deltaPx: 4,
      });
    });

    it('locks viewport-edge-flush on left and right viewport edges', () => {
      const leftFlush = analyzeSpacingAndGeometry(
        [makeAtom('card-l', box(0, 100, 260, 120), { kind: 'card' })],
        MOBILE_VP,
      );
      const fL = expectExactFinding(leftFlush.findings, {
        rule: 'viewport-edge-flush',
        subjectId: 'card-l',
        anchorId: 'card-l',
        axis: 'spacing',
        severity: 'warn',
        deltaPx: 0,
      });
      expect(fL.spacingMetrics).toMatchObject({ kind: 'margin', direction: 'left', measuredPx: 0, expectedPx: 8 });

      const rightFlush = analyzeSpacingAndGeometry(
        [makeAtom('card-r', box(129, 100, 260, 120), { kind: 'card' })],
        MOBILE_VP,
      );
      const fR = expectExactFinding(rightFlush.findings, {
        rule: 'viewport-edge-flush',
        subjectId: 'card-r',
        anchorId: 'card-r',
        axis: 'spacing',
        severity: 'warn',
        deltaPx: 1,
      });
      expect(fR.spacingMetrics).toMatchObject({ kind: 'margin', direction: 'right', measuredPx: 1, expectedPx: 8 });
    });

    it('locks container-center-drift positive (warn) and negative (error) contracts', () => {
      // Card [40..440] midX=240; CTA width=160 -> centered left=160; shifted +5 -> left=165 (midX=245)
      const pos = analyzeSpacingAndGeometry(
        [
          makeAtom('hero', box(40, 80, 400, 200), { kind: 'card' }),
          makeAtom('cta', box(165, 160, 160, 40), { ancestorAtomIds: ['hero'] }),
        ],
        DESKTOP_VP,
      );
      expectExactFinding(pos.findings, {
        rule: 'container-center-drift',
        subjectId: 'cta',
        anchorId: 'hero',
        axis: 'x',
        severity: 'warn',
        deltaPx: 5,
      });

      const neg = analyzeSpacingAndGeometry(
        [
          makeAtom('hero', box(40, 80, 400, 200), { kind: 'card' }),
          makeAtom('cta', box(152, 160, 160, 40), { ancestorAtomIds: ['hero'] }),
        ],
        DESKTOP_VP,
      );
      expectExactFinding(neg.findings, {
        rule: 'container-center-drift',
        subjectId: 'cta',
        anchorId: 'hero',
        axis: 'x',
        severity: 'error',
        deltaPx: -8,
      });
    });
  });

  describe('Q2 Knife-Edge (θ ± ε)', () => {
    it.each([
      { label: 'margin diff 2.49px (clean)', diff: 2.49, expectSev: null },
      { label: 'margin diff 2.5px (exact warn)', diff: 2.5, expectSev: 'warn' as const },
      { label: 'margin diff 5.99px (upper warn)', diff: 5.99, expectSev: 'warn' as const },
      { label: 'margin diff 6.0px (exact error)', diff: 6.0, expectSev: 'error' as const },
      { label: 'margin diff 20.0px (exact max)', diff: 20.0, expectSev: 'error' as const },
      { label: 'margin diff 20.01px (beyond max)', diff: 20.01, expectSev: null },
    ])('viewport-margin-asymmetry boundary: $label', ({ diff, expectSev }) => {
      // leftMargin=10+diff, rightMargin=10 -> width = 390 - (20+diff)
      const res = analyzeSpacingAndGeometry(
        [makeAtom('c', box(10 + diff, 100, 390 - 20 - diff, 120), { kind: 'card' })],
        MOBILE_VP,
      );
      const hits = res.findings.filter((f) => f.rule === 'viewport-margin-asymmetry');
      if (expectSev) {
        expectExactFinding(res.findings, {
          rule: 'viewport-margin-asymmetry',
          subjectId: 'c',
          axis: 'spacing',
          severity: expectSev,
          deltaPx: diff,
        });
      } else {
        expect(hits).toHaveLength(0);
      }
    });

    it.each([
      { label: 'edge dist 1.5px at vw=320 (TP)', dist: 1.5, vw: 320, expectHit: true },
      { label: 'edge dist 1.51px at vw=320 (clean)', dist: 1.51, vw: 320, expectHit: false },
      { label: 'edge dist 0px at vw=319 (below 320 gate)', dist: 0, vw: 319, expectHit: false },
    ])('viewport-edge-flush boundary: $label', ({ dist, vw, expectHit }) => {
      const res = analyzeSpacingAndGeometry(
        [makeAtom('c', box(dist, 100, 200, 120), { kind: 'card' })],
        { width: vw, height: 640 },
      );
      const hits = res.findings.filter((f) => f.rule === 'viewport-edge-flush');
      if (expectHit) {
        expectExactFinding(res.findings, {
          rule: 'viewport-edge-flush',
          subjectId: 'c',
          axis: 'spacing',
          severity: 'warn',
          deltaPx: dist,
        });
      } else {
        expect(hits).toHaveLength(0);
      }
    });

    it.each([
      { label: 'center drift 2.99px (clean)', drift: 2.99, parentW: 400, childW: 160, expectSev: null },
      { label: 'center drift 3.0px (exact warn)', drift: 3.0, parentW: 400, childW: 160, expectSev: 'warn' as const },
      { label: 'center drift 5.99px (upper warn)', drift: 5.99, parentW: 400, childW: 160, expectSev: 'warn' as const },
      { label: 'center drift 6.0px (exact error)', drift: 6.0, parentW: 400, childW: 160, expectSev: 'error' as const },
      { label: 'center drift 20.0px in 400px (exact max)', drift: 20.0, parentW: 400, childW: 160, expectSev: 'error' as const },
      { label: 'center drift 20.01px in 400px (beyond max)', drift: 20.01, parentW: 400, childW: 160, expectSev: null },
      { label: 'ratio 0.08 in 200px (drift=16 TP)', drift: 16.0, parentW: 200, childW: 100, expectSev: 'error' as const },
      { label: 'ratio >0.08 in 200px (drift=16.5 clean)', drift: 16.5, parentW: 200, childW: 100, expectSev: null },
      { label: 'leftMargin <24px (clean)', drift: 5.0, parentW: 200, childW: 146, expectSev: null },
    ])('container-center-drift boundary: $label', ({ drift, parentW, childW, expectSev }) => {
      const pLeft = 40;
      const pMidX = pLeft + parentW / 2;
      const cLeft = pMidX - childW / 2 + drift;
      const res = analyzeSpacingAndGeometry(
        [
          makeAtom('card', box(pLeft, 80, parentW, 180), { kind: 'card' }),
          makeAtom('btn', box(cLeft, 150, childW, 36), { ancestorAtomIds: ['card'] }),
        ],
        DESKTOP_VP,
      );
      const hits = res.findings.filter((f) => f.rule === 'container-center-drift');
      if (expectSev) {
        expectExactFinding(res.findings, {
          rule: 'container-center-drift',
          subjectId: 'btn',
          anchorId: 'card',
          axis: 'x',
          severity: expectSev,
          deltaPx: drift,
        });
      } else {
        expect(hits).toHaveLength(0);
      }
    });
  });

  describe('Q3 Hard-Negative Lookalikes + Adjacent TP Counterexamples', () => {
    it('exempts docked sidebar & surfaceless icon visualRect symmetry from viewport-margin-asymmetry', () => {
      // leftMargin=72 <= 80, rightMargin=56 <= 80, absDiff=16 <= 20 -> inside active margin window
      const sidebarAtom = makeAtom('main-c', box(72, 100, 1152, 300), { kind: 'card' });
      const withSidebar = analyzeSpacingAndGeometry([sidebarAtom], DESKTOP_VP, {
        hasDockedSidebar: true,
      });
      expect(withSidebar.findings.filter((f) => f.rule === 'viewport-margin-asymmetry')).toHaveLength(0);
      // Adjacent TP counterexample: identical card without docked sidebar -> fires +16 error
      const withoutSidebar = analyzeSpacingAndGeometry([sidebarAtom], DESKTOP_VP, {
        hasDockedSidebar: false,
      });
      expectExactFinding(withoutSidebar.findings, {
        rule: 'viewport-margin-asymmetry',
        subjectId: 'main-c',
        anchorId: 'main-c',
        axis: 'spacing',
        severity: 'error',
        deltaPx: 16,
      });

      // Surfaceless 48x48 icon hit boxes whose painted visualRect sits symmetrically at 16px from both edges
      const symIcons = analyzeSpacingAndGeometry(
        [
          makeAtom('ic-l', box(4, 100, 48, 48), {
            hasDistinctSurface: false,
            controlTag: 'icon-button',
            visualRect: box(16, 112, 24, 24),
          }),
          makeAtom('ic-r', box(330, 100, 48, 48), {
            hasDistinctSurface: false,
            controlTag: 'icon-button',
            visualRect: box(350, 112, 24, 24),
          }),
        ],
        MOBILE_VP,
      );
      expect(symIcons.findings.filter((f) => f.rule === 'viewport-margin-asymmetry')).toHaveLength(0);

      // Adjacent TP counterexample: asymmetric visualRect (left=16, rightMargin=24 -> delta=-8) -> TP!
      const asymIcons = analyzeSpacingAndGeometry(
        [
          makeAtom('ic-l', box(4, 100, 48, 48), {
            hasDistinctSurface: false,
            controlTag: 'icon-button',
            visualRect: box(16, 112, 24, 24),
          }),
          makeAtom('ic-r', box(330, 100, 48, 48), {
            hasDistinctSurface: false,
            controlTag: 'icon-button',
            visualRect: box(342, 112, 24, 24),
          }),
        ],
        MOBILE_VP,
      );
      expectExactFinding(asymIcons.findings, {
        rule: 'viewport-margin-asymmetry',
        subjectId: 'ic-r',
        anchorId: 'ic-l',
        axis: 'spacing',
        severity: 'error',
        deltaPx: -8,
      });
    });

    it('exempts drawer/sheet layers, full-bleed banners, symmetric carousel arrows, and docked panels from viewport-edge-flush', () => {
      // 1. Drawer layer
      expect(
        analyzeSpacingAndGeometry(
          [makeAtom('drawer-c', box(0, 80, 260, 200), { kind: 'card' })],
          MOBILE_VP,
          { layerKind: 'drawer' },
        ).findings.filter((f) => f.rule === 'viewport-edge-flush'),
      ).toHaveLength(0);

      // 2. Full-bleed banner (width >= 95% vw) & symmetric edge carousel controls & docked side panel
      const cleanEdgeCases = analyzeSpacingAndGeometry(
        [
          makeAtom('banner', box(0, 40, 1280, 120), { kind: 'card' }),
          makeAtom('prev-btn', box(0, 240, 40, 48), { subKind: 'button', controlTag: 'icon-button', text: '‹' }),
          makeAtom('next-btn', box(1240, 240, 40, 48), { subKind: 'button', controlTag: 'icon-button', text: '›' }),
          makeAtom('docked', box(0, 180, 240, 560), { kind: 'card', inDockedSidePanel: true }),
        ],
        DESKTOP_VP,
      );
      expect(cleanEdgeCases.findings.filter((f) => f.rule === 'viewport-edge-flush')).toHaveLength(0);
    });

    it('exempts multi-item rows, 3-item left-aligned columns, and form-aligned columns from container-center-drift', () => {
      // 1. Child inside center-drift candidate window (midX=246 vs parent 240 -> drift=+6) sharing row with sibling -> 0 FP
      const card = makeAtom('card', box(40, 80, 400, 180), { kind: 'card' });
      const centeredDrifted = makeAtom('b1', box(166, 140, 160, 36), { ancestorAtomIds: ['card'] });
      const rowPeer = makeAtom('b2', box(340, 140, 40, 36), { ancestorAtomIds: ['card'] });
      const sharedRow = analyzeSpacingAndGeometry([card, centeredDrifted, rowPeer], DESKTOP_VP);
      expect(sharedRow.findings.filter((f) => f.rule === 'container-center-drift')).toHaveLength(0);
      // Adjacent TP counterexample: removing the same-row peer exposes b1's +6px center drift
      const soleRow = analyzeSpacingAndGeometry([card, centeredDrifted], DESKTOP_VP);
      expectExactFinding(soleRow.findings, {
        rule: 'container-center-drift',
        subjectId: 'b1',
        anchorId: 'card',
        axis: 'x',
        severity: 'error',
        deltaPx: 6,
      });

      // 2. Left-aligned column of 3 stacked controls -> 0 FP
      const leftCol = analyzeSpacingAndGeometry(
        [
          makeAtom('card', box(40, 80, 400, 260), { kind: 'card' }),
          makeAtom('c1', box(168, 100, 160, 36), { ancestorAtomIds: ['card'] }),
          makeAtom('c2', box(168, 152, 160, 36), { ancestorAtomIds: ['card'] }),
          makeAtom('c3', box(168, 204, 160, 36), { ancestorAtomIds: ['card'] }),
        ],
        DESKTOP_VP,
      );
      expect(leftCol.findings.filter((f) => f.rule === 'container-center-drift')).toHaveLength(0);

      // 3. Form parent with 2 aligned stacked controls -> 0 FP
      const formCol = analyzeSpacingAndGeometry(
        [
          makeAtom('form', box(40, 80, 400, 220), { kind: 'card', tag: 'form' }),
          makeAtom('f1', box(168, 110, 160, 36), { subKind: 'field', ancestorAtomIds: ['form'] }),
          makeAtom('f2', box(168, 166, 160, 36), { subKind: 'field', ancestorAtomIds: ['form'] }),
        ],
        DESKTOP_VP,
      );
      expect(formCol.findings.filter((f) => f.rule === 'container-center-drift')).toHaveLength(0);
    });
  });

  describe('Q4 Multi-Platform Native Adapter Pipelines (Android / iOS / macOS)', () => {
    it('detects margin-asymmetry, edge-flush & center-drift via Android parseAndroidUiAutomatorXml', () => {
      const xml = wrapAndroidHierarchy(
        `<node index="0" text="" resource-id="com.demo:id/card_asym" class="androidx.cardview.widget.CardView" package="com.demo" content-desc="" clickable="false" enabled="true" bounds="${androidBounds(16, 100, 350, 160)}">
           <node index="0" text="Continue" resource-id="com.demo:id/cta" class="android.widget.Button" package="com.demo" content-desc="" clickable="true" enabled="true" bounds="${androidBounds(129, 156, 140, 48)}" />
         </node>
         <node index="1" text="" resource-id="com.demo:id/card_flush" class="androidx.cardview.widget.CardView" package="com.demo" content-desc="" clickable="false" enabled="true" bounds="${androidBounds(0, 300, 160, 100)}" />`,
      );
      const parsed = parseAndroidUiAutomatorXml(xml, { density: 3 });
      expect(parsed.atoms.length).toBeGreaterThanOrEqual(3);
      const res = analyzeSpacingAndGeometry(parsed.atoms, parsed.viewport, { platform: 'android', unit: 'dp' });
      // card_asym: left=16, right=366 in 390 -> rightMargin=24, delta=-8; card_asym midX=191, cta midX=199 -> +8
      expectExactFinding(res.findings, {
        rule: 'viewport-margin-asymmetry',
        axis: 'spacing',
        severity: 'error',
        deltaPx: -8,
      });
      expectExactFinding(res.findings, {
        rule: 'viewport-edge-flush',
        axis: 'spacing',
        severity: 'warn',
        deltaPx: 0,
      });
      expectExactFinding(res.findings, {
        rule: 'container-center-drift',
        axis: 'x',
        severity: 'error',
        deltaPx: 8,
      });
    });

    it('detects margin-asymmetry, edge-flush & center-drift via iOS parseIosAccessibilityTree', () => {
      const parsed = parseIosAccessibilityTree(
        wrapIosApp([
          {
            type: 'XCUIElementTypeGroup',
            name: 'hero_card',
            frame: { x: 16, y: 120, width: 353, height: 180 },
            children: [
              { type: 'XCUIElementTypeStaticText', name: 'sub', label: 'Info', frame: { x: 32, y: 136, width: 100, height: 20 } },
              { type: 'XCUIElementTypeButton', name: 'cta', label: 'Continue', frame: { x: 130.5, y: 200, width: 140, height: 44 } },
            ],
          },
          {
            type: 'XCUIElementTypeButton',
            name: 'flush_btn',
            label: 'Flush',
            frame: { x: 0, y: 340, width: 140, height: 44 },
          },
        ]),
      );
      expect(parsed.atoms.length).toBeGreaterThanOrEqual(3);
      const res = analyzeSpacingAndGeometry(parsed.atoms, parsed.viewport, { platform: 'ios', unit: 'pt' });
      // hero_card [16..369] in 393 -> left=16, right=24 -> -8; hero midX=192.5, cta midX=200.5 -> +8
      expectExactFinding(res.findings, {
        rule: 'viewport-margin-asymmetry',
        axis: 'spacing',
        severity: 'error',
        deltaPx: -8,
      });
      expectExactFinding(res.findings, {
        rule: 'viewport-edge-flush',
        axis: 'spacing',
        severity: 'warn',
        deltaPx: 0,
      });
      expectExactFinding(res.findings, {
        rule: 'container-center-drift',
        axis: 'x',
        severity: 'error',
        deltaPx: 8,
      });
    });

    it('detects margin-asymmetry, edge-flush & center-drift via macOS extractMacOSAtoms and suppresses margin asymmetry when sidebar is docked', () => {
      const mac = extractMacOSAtoms(
        buildMacCaptureResponse([
          {
            id: 'main-panel',
            role: 'AXGroup',
            roleCategory: 'card',
            identifier: 'main-panel',
            frame: box(24, 80, 944, 240),
            children: [
              { id: 'cta', role: 'AXButton', roleCategory: 'button', title: 'Continue', frame: box(424, 180, 160, 32) },
            ],
          },
          { id: 'flush-panel', role: 'AXGroup', roleCategory: 'card', identifier: 'flush-panel', frame: box(0, 360, 300, 120) },
        ]),
      );
      // main-panel [24..968] in 1000 -> left=24, right=32 -> -8; midX=496, cta [424..584] midX=504 -> +8
      const res = analyzeSpacingAndGeometry(mac.atoms, { width: 1000, height: 700 }, {
        platform: 'macos',
        unit: 'pt',
        hasDockedSidebar: mac.pageMeta.hasDockedSidebar,
      });
      expectExactFinding(res.findings, {
        rule: 'viewport-margin-asymmetry',
        subjectId: 'macos-main-panel',
        axis: 'spacing',
        severity: 'error',
        deltaPx: -8,
      });
      expectExactFinding(res.findings, {
        rule: 'viewport-edge-flush',
        subjectId: 'macos-flush-panel',
        axis: 'spacing',
        severity: 'warn',
        deltaPx: 0,
      });
      expectExactFinding(res.findings, {
        rule: 'container-center-drift',
        subjectId: 'macos-cta',
        anchorId: 'macos-main-panel',
        axis: 'x',
        severity: 'error',
        deltaPx: 8,
      });

      // With docked AXOutline sidebar -> pageMeta.hasDockedSidebar === true -> suppresses viewport-margin-asymmetry
      // content-panel sits at leftMargin=72, rightMargin=56 (absDiff=16 <= 20, inside active rule window)
      const macSidebar = extractMacOSAtoms(
        buildMacCaptureResponse([
          { id: 'sb', role: 'AXOutline', roleCategory: 'list', frame: box(0, 28, 100, 672) },
          { id: 'content-panel', role: 'AXGroup', roleCategory: 'card', frame: box(72, 80, 872, 240) },
        ]),
      );
      expect(macSidebar.pageMeta.hasDockedSidebar).toBe(true);
      expect(macSidebar.atoms.filter((a) => a.id === 'macos-content-panel' && a.kind === 'card')).toHaveLength(1);
      const resSb = analyzeSpacingAndGeometry(macSidebar.atoms, { width: 1000, height: 700 }, {
        platform: 'macos',
        unit: 'pt',
        hasDockedSidebar: macSidebar.pageMeta.hasDockedSidebar,
      });
      expect(resSb.findings.filter((f) => f.rule === 'viewport-margin-asymmetry')).toHaveLength(0);
      // Adjacent TP counterexample: same macOS atoms with hasDockedSidebar=false -> fires +16 error
      const resNoSb = analyzeSpacingAndGeometry(macSidebar.atoms, { width: 1000, height: 700 }, {
        platform: 'macos',
        unit: 'pt',
        hasDockedSidebar: false,
      });
      expectExactFinding(resNoSb.findings, {
        rule: 'viewport-margin-asymmetry',
        subjectId: 'macos-content-panel',
        anchorId: 'macos-content-panel',
        axis: 'spacing',
        severity: 'error',
        deltaPx: 16,
      });
    });
  });
});
