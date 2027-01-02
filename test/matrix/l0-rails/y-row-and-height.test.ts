import { describe, expect, it } from 'vitest';
import { parseAndroidUiAutomatorXml } from '../../../src/adapters/android/extract.js';
import { parseIosAccessibilityTree } from '../../../src/adapters/ios/extract.js';
import { extractMacOSAtoms } from '../../../src/adapters/macos/index.js';
import { analyzeRailGrid } from '../../../src/core/rails/analyze.js';
import {
  androidBounds,
  box,
  buildMacCaptureResponse,
  DESKTOP_VP,
  expectExactFinding,
  makeAtom,
  wrapAndroidHierarchy,
  wrapIosApp,
} from './_fixtures.js';

describe('L0 Rails Matrix — y-rail-row-misalign & row-height-inconsistent', () => {
  describe('Q1 TP-Canonical (exact subject, anchor, axis, severity, signed deltaPx, dual Y-edge tracking)', () => {
    it('locks y-rail-row-misalign (+4px and -3px) and independent bottom/midY edge decisions', () => {
      const pos = analyzeRailGrid(
        [
          makeAtom('b0', box(40, 100, 100, 36)),
          makeAtom('b1', box(160, 100, 100, 36)),
          makeAtom('b2', box(280, 104, 100, 36)),
        ],
        DESKTOP_VP,
      );
      expectExactFinding(pos.findings, {
        rule: 'y-rail-row-misalign',
        subjectId: 'b2',
        anchorId: 'b1',
        axis: 'y',
        severity: 'error',
        deltaPx: 4,
        railIdPrefix: 'YB-',
      });
      const d = pos.decisions.find((x) => x.atomId === 'b2')!;
      expect(d.edges.bottom).toMatchObject({ status: 'off_rail', deltaPx: 4 });
      expect(d.edges.bottom?.targetRailId?.startsWith('YB-')).toBe(true);
      expect(d.edges.midY).toMatchObject({ status: 'off_rail', deltaPx: 4 });
      expect(d.edges.midY?.targetRailId?.startsWith('YM-')).toBe(true);

      const neg = analyzeRailGrid(
        [
          makeAtom('b0', box(40, 100, 100, 36)),
          makeAtom('b1', box(160, 100, 100, 36)),
          makeAtom('b2', box(280, 97, 100, 36)),
        ],
        DESKTOP_VP,
      );
      expectExactFinding(neg.findings, {
        rule: 'y-rail-row-misalign',
        subjectId: 'b2',
        anchorId: 'b1',
        axis: 'y',
        severity: 'error',
        deltaPx: -3,
      });
    });

    it('locks row-height-inconsistent across same-row field & button (+4px and -4px, midY aligned)', () => {
      // Field height 36 (top=100, midY=118), Button height 40 (top=98, midY=118) -> only height finding
      const taller = analyzeRailGrid(
        [
          makeAtom('fld', box(40, 100, 200, 36), { subKind: 'field', tag: 'input' }),
          makeAtom('btn', box(256, 98, 100, 40), { subKind: 'button', tag: 'button' }),
        ],
        DESKTOP_VP,
      );
      expectExactFinding(taller.findings, {
        rule: 'row-height-inconsistent',
        subjectId: 'btn',
        anchorId: 'fld',
        axis: 'size',
        severity: 'warn',
        deltaPx: 4,
      });
      expect(taller.findings.filter((f) => f.rule === 'y-rail-row-misalign')).toHaveLength(0);

      const shorter = analyzeRailGrid(
        [
          makeAtom('fld', box(40, 98, 200, 40), { subKind: 'field', tag: 'input' }),
          makeAtom('btn', box(256, 100, 100, 36), { subKind: 'button', tag: 'button' }),
        ],
        DESKTOP_VP,
      );
      expectExactFinding(shorter.findings, {
        rule: 'row-height-inconsistent',
        subjectId: 'btn',
        anchorId: 'fld',
        axis: 'size',
        severity: 'warn',
        deltaPx: -4,
      });
    });
  });

  describe('Q2 Knife-Edge (θ ± ε)', () => {
    it.each([
      { label: 'dy=1.5px (within alignTolerancePx)', dy: 1.5, expectHit: false },
      { label: 'dy=1.99px (below nearMissMinPx=2)', dy: 1.99, expectHit: false },
      { label: 'dy=2.0px (exact lower threshold)', dy: 2.0, expectHit: true },
      { label: 'dy=14.0px (exact yCaptureRadiusPx=14)', dy: 14.0, expectHit: true },
      { label: 'dy=14.01px (beyond yCaptureRadiusPx=14)', dy: 14.01, expectHit: false },
    ])('y-rail-row-misalign vertical boundary: $label', ({ dy, expectHit }) => {
      const res = analyzeRailGrid(
        [
          makeAtom('a', box(40, 100, 100, 36)),
          makeAtom('b', box(160, 100 + dy, 100, 36)),
        ],
        DESKTOP_VP,
      );
      const hits = res.findings.filter((f) => f.rule === 'y-rail-row-misalign');
      if (expectHit) {
        expectExactFinding(res.findings, {
          rule: 'y-rail-row-misalign',
          subjectId: 'b',
          anchorId: 'a',
          axis: 'y',
          severity: 'error',
          deltaPx: dy,
        });
      } else {
        expect(hits).toHaveLength(0);
      }
    });

    it('enforces y-rail-row-misalign horizontal gap cap (520 TP vs 521 0 FP)', () => {
      const hit = analyzeRailGrid(
        [makeAtom('a', box(40, 100, 100, 36)), makeAtom('b', box(660, 104, 100, 36))],
        DESKTOP_VP,
      );
      expectExactFinding(hit.findings, {
        rule: 'y-rail-row-misalign',
        subjectId: 'b',
        anchorId: 'a',
        axis: 'y',
        severity: 'error',
        deltaPx: 4,
      });

      const miss = analyzeRailGrid(
        [makeAtom('a', box(40, 100, 100, 36)), makeAtom('b', box(661, 104, 100, 36))],
        DESKTOP_VP,
      );
      expect(miss.findings.filter((f) => f.rule === 'y-rail-row-misalign')).toHaveLength(0);
    });

    it.each([
      { label: 'dh=2.49px (below heightNearMissMinPx=2.5)', dh: 2.49, expectHit: false },
      { label: 'dh=2.5px (exact lower threshold)', dh: 2.5, expectHit: true },
      { label: 'dh=10.0px (exact heightNearMissMaxPx=10)', dh: 10.0, expectHit: true },
      { label: 'dh=10.01px (beyond heightNearMissMaxPx=10)', dh: 10.01, expectHit: false },
    ])('row-height-inconsistent delta boundary: $label', ({ dh, expectHit }) => {
      const res = analyzeRailGrid(
        [
          makeAtom('a', box(40, 100, 100, 36)),
          makeAtom('b', box(160, 100 - dh / 2, 100, 36 + dh)),
        ],
        DESKTOP_VP,
      );
      const hits = res.findings.filter((f) => f.rule === 'row-height-inconsistent');
      if (expectHit) {
        expectExactFinding(res.findings, {
          rule: 'row-height-inconsistent',
          subjectId: 'b',
          anchorId: 'a',
          axis: 'size',
          severity: 'warn',
          deltaPx: dh,
        });
      } else {
        expect(hits).toHaveLength(0);
      }
    });

    it('enforces maxHeightCompareGapPx (140 vs 141 for field-button; 200 vs 201 for button-button)', () => {
      const fbHit = analyzeRailGrid(
        [
          makeAtom('f', box(40, 100, 160, 36), { subKind: 'field' }),
          makeAtom('b', box(340, 98, 100, 40), { subKind: 'button' }), // gapX = 140
        ],
        DESKTOP_VP,
      );
      expect(fbHit.findings.filter((f) => f.rule === 'row-height-inconsistent')).toHaveLength(1);

      const fbMiss = analyzeRailGrid(
        [
          makeAtom('f', box(40, 100, 160, 36), { subKind: 'field' }),
          makeAtom('b', box(341, 98, 100, 40), { subKind: 'button' }), // gapX = 141
        ],
        DESKTOP_VP,
      );
      expect(fbMiss.findings.filter((f) => f.rule === 'row-height-inconsistent')).toHaveLength(0);

      const bbHit = analyzeRailGrid(
        [
          makeAtom('b1', box(40, 100, 100, 36)),
          makeAtom('b2', box(340, 98, 100, 40)), // gapX = 200
        ],
        DESKTOP_VP,
      );
      expect(bbHit.findings.filter((f) => f.rule === 'row-height-inconsistent')).toHaveLength(1);

      const bbMiss = analyzeRailGrid(
        [
          makeAtom('b1', box(40, 100, 100, 36)),
          makeAtom('b2', box(341, 98, 100, 40)), // gapX = 201
        ],
        DESKTOP_VP,
      );
      expect(bbMiss.findings.filter((f) => f.rule === 'row-height-inconsistent')).toHaveLength(0);
    });
  });

  describe('Q3 Hard-Negative Lookalikes + Adjacent TP Counterexamples', () => {
    it('exempts centered circular button & embedded compact stepper vs wide button, while catching real peer icon-button height drift', () => {
      // 1. Centered circular button (32x32) beside narrow 56x38 rectangular button (widthRatio=1.75 < 2.0,
      // same directParentId, no icon-button tag -> isolated strictly to isCircularVsNonCircularCentered)
      const circAtom = makeAtom('circ', box(40, 103, 32, 32), {
        subKind: 'button',
        isCircularControl: true,
        directParentId: 'row-1',
      });
      const rectAtom = makeAtom('rect', box(88, 100, 56, 38), {
        subKind: 'button',
        directParentId: 'row-1',
      });
      const circVsRect = analyzeRailGrid([circAtom, rectAtom], DESKTOP_VP);
      expect(circVsRect.metrics.totalAtoms).toBe(2);
      expect(circVsRect.findings.filter((f) => f.rule === 'row-height-inconsistent')).toHaveLength(0);
      // Adjacent TP counterexample: identical geometry with isCircularControl=false -> fires +6px warn
      const nonCircVsRect = analyzeRailGrid([{ ...circAtom, isCircularControl: false }, rectAtom], DESKTOP_VP);
      expectExactFinding(nonCircVsRect.findings, {
        rule: 'row-height-inconsistent',
        subjectId: 'rect',
        anchorId: 'circ',
        axis: 'size',
        severity: 'warn',
        deltaPx: 6,
      });

      // 2. Embedded compact stepper icon (32x32, different directParentId, widthRatio >= 1.5) beside 38px action button -> 0 FP
      const embeddedStepper = analyzeRailGrid(
        [
          makeAtom('step', box(40, 103, 32, 32), {
            subKind: 'button',
            controlTag: 'icon-button',
            directParentId: 'stepper-wrap',
          }),
          makeAtom('act', box(88, 100, 56, 38), {
            subKind: 'button',
            directParentId: 'toolbar-wrap',
          }),
        ],
        DESKTOP_VP,
      );
      expect(embeddedStepper.metrics.totalAtoms).toBe(2);
      expect(
        embeddedStepper.findings.filter((f) => f.rule === 'row-height-inconsistent'),
      ).toHaveLength(0);

      // 3. Adjacent TP counterexample: two peer icon-buttons with real 4px height mismatch (32 vs 36) -> TP!
      const peerIcons = analyzeRailGrid(
        [
          makeAtom('ic1', box(40, 102, 32, 32), { subKind: 'button', controlTag: 'icon-button' }),
          makeAtom('ic2', box(84, 100, 36, 36), { subKind: 'button', controlTag: 'icon-button' }),
        ],
        DESKTOP_VP,
      );
      expectExactFinding(peerIcons.findings, {
        rule: 'row-height-inconsistent',
        subjectId: 'ic2',
        anchorId: 'ic1',
        axis: 'size',
        severity: 'warn',
        deltaPx: 4,
      });
    });

    it('isolates segmented/pill/nav-link/wrapped-group/header-chrome/stacked-table-cell lookalikes', () => {
      // 1. Segmented control vs button & pill vs button -> 0 FP
      const familyMix = analyzeRailGrid(
        [
          makeAtom('seg', box(40, 100, 140, 36), { subKind: 'segmented' }),
          makeAtom('btn', box(196, 98, 100, 40), { subKind: 'button' }),
          makeAtom('pil', box(312, 102, 70, 32), { subKind: 'pill', controlTag: 'pill' }),
        ],
        DESKTOP_VP,
      );
      expect(familyMix.metrics.totalAtoms).toBe(3);
      expect(familyMix.findings.filter((f) => f.rule === 'row-height-inconsistent')).toHaveLength(0);

      // Adjacent TP counterexample: two pills with 4px height diff -> TP!
      const peerPills = analyzeRailGrid(
        [
          makeAtom('p1', box(40, 102, 72, 28), { subKind: 'pill', controlTag: 'pill' }),
          makeAtom('p2', box(124, 100, 72, 32), { subKind: 'pill', controlTag: 'pill' }),
        ],
        DESKTOP_VP,
      );
      expectExactFinding(peerPills.findings, {
        rule: 'row-height-inconsistent',
        subjectId: 'p2',
        anchorId: 'p1',
        axis: 'size',
        severity: 'warn',
        deltaPx: 4,
      });

      // 2. Different controlGroupId with wrapAxis -> 0 FP
      const wrappedGroups = analyzeRailGrid(
        [
          makeAtom('g1', box(40, 100, 90, 36), { controlGroupId: 'grp-a', wrapAxis: 'horizontal' }),
          makeAtom('g2', box(146, 98, 90, 40), { controlGroupId: 'grp-b' }),
        ],
        DESKTOP_VP,
      );
      expect(
        wrappedGroups.findings.filter((f) => f.rule === 'row-height-inconsistent'),
      ).toHaveLength(0);

      // 3. Cross-cell vertically stacked table cell vs adjacent column button -> 0 y-rail-row-misalign FP
      const stackedCell = analyzeRailGrid(
        [
          makeAtom('name-btn', box(40, 100, 120, 28), {
            tableCellId: 'td-1',
            inTableBodyCell: true,
            isVerticallyStackedInCell: true,
          }),
          makeAtom('act-btn', box(220, 106, 80, 28), {
            tableCellId: 'td-2',
            inTableBodyCell: true,
          }),
        ],
        DESKTOP_VP,
      );
      expect(stackedCell.findings.filter((f) => f.rule === 'y-rail-row-misalign')).toHaveLength(0);

      // 4. Borderless header chrome controls (centered) -> 0 height FP
      const headerChrome = analyzeRailGrid(
        [
          makeAtom('h1', box(40, 18, 70, 28), {
            hasDistinctSurface: false,
            inPageHeader: true,
          }),
          makeAtom('h2', box(126, 16, 70, 32), {
            hasDistinctSurface: false,
            inPageHeader: true,
          }),
        ],
        DESKTOP_VP,
      );
      expect(
        headerChrome.findings.filter((f) => f.rule === 'row-height-inconsistent'),
      ).toHaveLength(0);
    });
  });

  describe('Q4 Multi-Platform Native Adapter Pipelines (Android / iOS / macOS)', () => {
    it('detects row misalign & height inconsistency via Android parseAndroidUiAutomatorXml', () => {
      const xml = wrapAndroidHierarchy(
        `<node index="0" text="Search" resource-id="com.demo:id/q" class="android.widget.EditText" package="com.demo" content-desc="" clickable="true" enabled="true" bounds="${androidBounds(16, 100, 200, 48)}" />
         <node index="1" text="Go" resource-id="com.demo:id/go" class="android.widget.Button" package="com.demo" content-desc="" clickable="true" enabled="true" bounds="${androidBounds(228, 104, 100, 52)}" />`,
      );
      const parsed = parseAndroidUiAutomatorXml(xml, { density: 3 });
      expect(parsed.atoms.filter((a) => a.kind === 'control')).toHaveLength(2);
      const res = analyzeRailGrid(parsed.atoms, parsed.viewport);
      expectExactFinding(res.findings, {
        rule: 'y-rail-row-misalign',
        axis: 'y',
        severity: 'error',
        deltaPx: 8,
      });
      expectExactFinding(res.findings, {
        rule: 'row-height-inconsistent',
        axis: 'size',
        severity: 'warn',
        deltaPx: 4,
      });
    });

    it('detects row misalign & height inconsistency via iOS parseIosAccessibilityTree', () => {
      const parsed = parseIosAccessibilityTree(
        wrapIosApp([
          { type: 'XCUIElementTypeTextField', name: 'q', label: 'Search', frame: { x: 16, y: 120, width: 200, height: 44 } },
          { type: 'XCUIElementTypeButton', name: 'go', label: 'Submit', frame: { x: 228, y: 124, width: 100, height: 48 } },
        ]),
      );
      expect(parsed.atoms.filter((a) => a.kind === 'control')).toHaveLength(2);
      const res = analyzeRailGrid(parsed.atoms, parsed.viewport);
      expectExactFinding(res.findings, {
        rule: 'y-rail-row-misalign',
        axis: 'y',
        severity: 'error',
        deltaPx: 8,
      });
      expectExactFinding(res.findings, {
        rule: 'row-height-inconsistent',
        axis: 'size',
        severity: 'warn',
        deltaPx: 4,
      });
    });

    it('detects row misalign & height inconsistency via macOS extractMacOSAtoms', () => {
      const mac = extractMacOSAtoms(
        buildMacCaptureResponse([
          { id: 'f1', role: 'AXTextField', roleCategory: 'field', identifier: 'search', frame: box(40, 100, 220, 32) },
          { id: 'b1', role: 'AXButton', roleCategory: 'button', title: 'Apply', identifier: 'apply', frame: box(276, 104, 90, 36) },
        ]),
      );
      expect(mac.atoms.filter((a) => a.kind === 'control')).toHaveLength(2);
      const res = analyzeRailGrid(mac.atoms, { width: 1000, height: 700 });
      expectExactFinding(res.findings, {
        rule: 'y-rail-row-misalign',
        subjectId: 'macos-b1',
        anchorId: 'macos-f1',
        axis: 'y',
        severity: 'error',
        deltaPx: 8,
      });
      expectExactFinding(res.findings, {
        rule: 'row-height-inconsistent',
        subjectId: 'macos-b1',
        anchorId: 'macos-f1',
        axis: 'size',
        severity: 'warn',
        deltaPx: 4,
      });
    });
  });
});
