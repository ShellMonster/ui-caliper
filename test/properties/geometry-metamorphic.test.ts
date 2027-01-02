import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  adaptMacOSCaptureResponse,
  analyzeAtomsAndOptical,
  analyzePillOpticalAlignment,
  analyzeRailGrid,
  analyzeSpacingAndGeometry,
  measurePillOpticalInImage,
  parseAndroidUiAutomatorXml,
  parseLayoutSpec,
  parseMacOSCaptureResponse,
} from '../../src/index.js';
import { round2 } from '../../src/core/geometry.js';
import type { VisualAtom } from '../../src/core/types/atom.js';
import type { SpecViolation } from '../../src/core/types/l2/spec.js';
import {
  box,
  makeAtom,
  mirrorBoxX,
  renderSyntheticPillImage,
  translateBox,
} from './harness.js';

const REPO_ROOT = resolve(__dirname, '../..');

function shiftAtoms(atoms: readonly VisualAtom[], dx: number, dy: number): VisualAtom[] {
  return atoms.map((a) => ({
    ...a,
    rect: translateBox(a.rect, dx, dy),
    ...(a.visualRect ? { visualRect: translateBox(a.visualRect, dx, dy) } : {}),
    ...(a.visibleRect ? { visibleRect: translateBox(a.visibleRect, dx, dy) } : {}),
    ...(a.hitRect ? { hitRect: translateBox(a.hitRect, dx, dy) } : {}),
  }));
}

function mirrorAtomsX(atoms: readonly VisualAtom[], viewportWidth: number): VisualAtom[] {
  return atoms.map((a) => ({
    ...a,
    rect: mirrorBoxX(a.rect, viewportWidth),
    ...(a.visualRect ? { visualRect: mirrorBoxX(a.visualRect, viewportWidth) } : {}),
    ...(a.visibleRect ? { visibleRect: mirrorBoxX(a.visibleRect, viewportWidth) } : {}),
    ...(a.hitRect ? { hitRect: mirrorBoxX(a.hitRect, viewportWidth) } : {}),
  }));
}

describe('L-B.2 Translation, Mirror/RTL Duality & DPR Quantization Bounds', () => {
  it('preserves rail & spacing deltas under global translations in [-3840, +3840] including negative coordinates', () => {
    const baseAtoms: VisualAtom[] = [
      makeAtom('a1', 100, 100, 120, 36, { directParentId: 'col', controlGroupId: 'col' }),
      makeAtom('a2', 100, 152, 120, 36, { directParentId: 'col', controlGroupId: 'col' }),
      makeAtom('a3', 105, 204, 120, 36, { directParentId: 'col', controlGroupId: 'col' }),
      makeAtom('r1', 300, 100, 90, 36, { directParentId: 'row', controlGroupId: 'row' }),
      makeAtom('r2', 402, 100, 90, 36, { directParentId: 'row', controlGroupId: 'row' }),
      makeAtom('r3', 504, 100, 90, 36, { directParentId: 'row', controlGroupId: 'row' }),
      makeAtom('r4', 618, 100, 90, 36, { directParentId: 'row', controlGroupId: 'row' }),
    ];

    const viewport = { width: 1280, height: 800 };
    const baseRail = analyzeRailGrid(baseAtoms, viewport);
    const baseSpacing = analyzeSpacingAndGeometry(baseAtoms, viewport, { platform: 'web' });
    const baseGapFindings = baseSpacing.findings.filter((f) => f.rule === 'sibling-gap-inconsistent');
    expect(baseRail.findings.length).toBeGreaterThan(0);
    expect(baseGapFindings.length).toBeGreaterThan(0);

    const railSig = (res: ReturnType<typeof analyzeRailGrid>) =>
      res.findings.map((f) => [f.rule, f.subject.id, f.anchor.id, round2(f.deltaPx)]).sort();
    const gapSig = (res: ReturnType<typeof analyzeSpacingAndGeometry>) =>
      res.findings
        .filter((f) => f.rule === 'sibling-gap-inconsistent')
        .map((f) => [f.subject.id, f.anchor.id, round2(f.deltaPx)])
        .sort();

    const expectedRail = railSig(baseRail);
    const expectedGap = gapSig(baseSpacing);

    const offsets: ReadonlyArray<readonly [number, number]> = [
      [-3840, -1080],
      [-1920, -400],
      [-250, 180],
      [0, 0],
      [640, 320],
      [2560, 1440],
      [3840, 2160],
    ];
    for (const [dx, dy] of offsets) {
      const shifted = shiftAtoms(baseAtoms, dx, dy);
      const rail = analyzeRailGrid(shifted, viewport);
      const spacing = analyzeSpacingAndGeometry(shifted, viewport, { platform: 'web' });
      expect(railSig(rail)).toEqual(expectedRail);
      expect(gapSig(spacing)).toEqual(expectedGap);
    }
  });

  it('normalizes macOS multi-display negative global coordinates identically to positive-display coordinates', () => {
    const rawNeg = JSON.parse(
      readFileSync(
        join(REPO_ROOT, 'test/fixtures/macos-capture/multi-display-negative-coords.json'),
        'utf8',
      ),
    );
    const parsedNeg = parseMacOSCaptureResponse(rawNeg);
    const adaptedNeg = adaptMacOSCaptureResponse(parsedNeg);
    expect(adaptedNeg.ok).toBe(true);
    if (!adaptedNeg.ok) throw adaptedNeg.error;
    expect(adaptedNeg.snapshot.atoms.length).toBeGreaterThan(0);

    // Shift display + window + all node frameGlobalPt by +3840 on X and +1080 on Y
    const dx = 3840;
    const dy = 1080;
    const shiftGlobalRect = (r: Record<string, number>) => ({
      ...r,
      left: r.left + dx,
      right: r.right + dx,
      midX: r.midX + dx,
      top: r.top + dy,
      bottom: r.bottom + dy,
      midY: r.midY + dy,
    });
    const shiftNode = (n: Record<string, unknown>): Record<string, unknown> => ({
      ...n,
      ...(n.frameGlobalPt ? { frameGlobalPt: shiftGlobalRect(n.frameGlobalPt as Record<string, number>) } : {}),
      children: Array.isArray(n.children)
        ? (n.children as Record<string, unknown>[]).map(shiftNode)
        : [],
    });
    const rawPos = {
      ...rawNeg,
      display: {
        ...rawNeg.display,
        boundsGlobalPt: shiftGlobalRect(rawNeg.display.boundsGlobalPt),
        visibleBoundsGlobalPt: shiftGlobalRect(rawNeg.display.visibleBoundsGlobalPt),
      },
      displays: rawNeg.displays.map((d: Record<string, unknown>) => ({
        ...d,
        boundsGlobalPt: shiftGlobalRect(d.boundsGlobalPt as Record<string, number>),
        visibleBoundsGlobalPt: shiftGlobalRect(d.visibleBoundsGlobalPt as Record<string, number>),
      })),
      window: {
        ...rawNeg.window,
        frameGlobalPt: shiftGlobalRect(rawNeg.window.frameGlobalPt),
        ...(rawNeg.window.coordinateSpace
          ? {
              coordinateSpace: {
                ...rawNeg.window.coordinateSpace,
                globalOriginPt: {
                  x: rawNeg.window.coordinateSpace.globalOriginPt.x + dx,
                  y: rawNeg.window.coordinateSpace.globalOriginPt.y + dy,
                },
              },
            }
          : {}),
      },
      root: shiftNode(rawNeg.root),
    };
    const adaptedPos = adaptMacOSCaptureResponse(parseMacOSCaptureResponse(rawPos));
    expect(adaptedPos.ok).toBe(true);
    if (!adaptedPos.ok) throw adaptedPos.error;
    expect(adaptedPos.snapshot.atoms.map((a) => [a.id, a.rect])).toEqual(
      adaptedNeg.snapshot.atoms.map((a) => [a.id, a.rect]),
    );
  });

  it('satisfies horizontal mirror duality (left<->right rules & negated deltaPx) and ltr<->rtl logical margin duality', () => {
    const W = 1200;
    const viewport = { width: W, height: 800 };

    // Left-aligned column with 1 element shifted +4px right; mirrored becomes right-aligned column shifted -4px left
    const ltrAtoms: VisualAtom[] = [
      makeAtom('m1', 80, 80, 140, 36, { directParentId: 'grp', controlGroupId: 'grp' }),
      makeAtom('m2', 80, 132, 160, 36, { directParentId: 'grp', controlGroupId: 'grp' }),
      makeAtom('m3', 80, 184, 180, 36, { directParentId: 'grp', controlGroupId: 'grp' }),
      makeAtom('m4', 84, 236, 150, 36, { directParentId: 'grp', controlGroupId: 'grp' }),
    ];
    const rtlAtoms = mirrorAtomsX(ltrAtoms, W);

    const ltrRail = analyzeRailGrid(ltrAtoms, viewport);
    const rtlRail = analyzeRailGrid(rtlAtoms, viewport);

    const ltrLeft = ltrRail.findings.find(
      (f) => f.rule === 'x-rail-left-drift' && f.subject.id === 'm4',
    );
    const rtlRight = rtlRail.findings.find(
      (f) => f.rule === 'x-rail-right-drift' && f.subject.id === 'm4',
    );
    expect(ltrLeft).toBeDefined();
    expect(rtlRight).toBeDefined();
    expect(ltrLeft!.deltaPx).toBe(4);
    expect(rtlRight!.deltaPx).toBe(-4);

    // L2 LayoutSpec logical start/end margin duality under ltr <-> rtl mirror
    const spec = parseLayoutSpec({
      version: 2,
      rules: [
        {
          id: 'body-margin',
          platform: 'web',
          scope: { testId: 'body-pane' },
          reference: 'viewport',
          pageMargin: {
            unit: 'px',
            startMin: 24,
            startMax: 28,
            endMin: 46,
            endMax: 50,
          },
        },
      ],
    });
    // LTR: left=10 (start fails: 10 vs [24,28]), right=1152 (end=48 passes)
    // Provide >= 4 atoms so extractionConfidence is 'normal' and a unique scoped body-pane card
    const ltrBody = [
      makeAtom('b0', 10, 80, 1142, 320, {
        kind: 'card',
        subKind: undefined,
        tag: 'main',
        testId: 'body-pane',
      }),
      makeAtom('b1', 26, 120, 400, 40, {
        kind: 'heading',
        subKind: undefined,
        tag: 'h1',
        ancestorAtomIds: ['b0'],
      }),
      makeAtom('b2', 26, 180, 200, 40, { kind: 'control', ancestorAtomIds: ['b0'] }),
      makeAtom('b3', 26, 240, 200, 40, { kind: 'control', ancestorAtomIds: ['b0'] }),
    ];
    const rtlBody = mirrorAtomsX(ltrBody, W);

    const ltrRes = analyzeAtomsAndOptical({
      atoms: ltrBody,
      viewport,
      platform: 'web',
      unit: 'px',
      pageMeta: { direction: 'ltr' },
      analyzerOptions: { layoutSpec: spec },
    });
    const rtlRes = analyzeAtomsAndOptical({
      atoms: rtlBody,
      viewport,
      platform: 'web',
      unit: 'px',
      pageMeta: { direction: 'rtl' },
      analyzerOptions: { layoutSpec: spec },
    });

    const ltrViol = ltrRes.specViolations ?? [];
    const rtlViol = rtlRes.specViolations ?? [];
    expect(ltrViol.length).toBeGreaterThan(0);
    expect(rtlViol.length).toBe(ltrViol.length);
    for (let i = 0; i < ltrViol.length; i++) {
      const lv = ltrViol[i];
      const rv = rtlViol[i];
      expect(rv.ruleId).toBe(lv.ruleId);
      expect(lv.basis).toBe('project-spec');
      expect(rv.basis).toBe('project-spec');
      const lSpec = lv as SpecViolation;
      const rSpec = rv as SpecViolation;
      expect(round2(rSpec.delta.start)).toBe(round2(lSpec.delta.start));
      expect(round2(rSpec.delta.end)).toBe(round2(lSpec.delta.end));
    }
  });

  it('bounds optical ink measurement error and Android dp scaling error across DPR/scaleFactors {1, 1.25, 1.5, 2, 2.625, 3}', () => {
    const scales = [1, 1.25, 1.5, 2, 2.625, 3] as const;
    const pillRect = box(40, 40, 160, 40);
    // Exact logical ink box: topGap=8, bottomGap=14 (asymmetry = 6)
    const inkRect = box(60, 48, 120, 18);
    const expectedTopGap = 8;
    const expectedBottomGap = 14;
    const expectedAsym = expectedTopGap - expectedBottomGap; // signed: topGap - bottomGap = -6

    for (const scaleFactor of scales) {
      const img = renderSyntheticPillImage({
        widthLogical: 260,
        heightLogical: 140,
        scaleFactor,
        pillRect,
        inkRect,
      });
      const atom = makeAtom('pill-1', 40, 40, 160, 40, {
        text: 'Submit',
        fontSizePx: 14,
        hasDistinctSurface: true,
        borderRadiusPx: 0,
      });
      const measured = measurePillOpticalInImage(atom, img, scaleFactor, 'px', {
        bgDiffThreshold: 12,
        inkDiffThreshold: 18,
      });
      expect(measured).not.toBeNull();
      // Analytical quantization bound: pixel grid rounding at both ends <= 1.5 / scaleFactor + 0.1
      const bound = 1.5 / scaleFactor + 0.1;
      expect(Math.abs(measured!.topGap - expectedTopGap)).toBeLessThanOrEqual(bound);
      expect(Math.abs(measured!.bottomGap - expectedBottomGap)).toBeLessThanOrEqual(bound);
      expect(Math.abs(measured!.asymmetry - expectedAsym)).toBeLessThanOrEqual(bound * 1.5);

      const optical = analyzePillOpticalAlignment([atom], img, scaleFactor, 'px');
      expect(optical.findings.some((f) => f.rule === 'pill-text-vertical-asymmetry')).toBe(true);
    }

    // Android XML pixel-to-dp conversion quantization across the same densities
    const logicalLeft = 24;
    const logicalTop = 120;
    const logicalWidth = 180;
    const logicalHeight = 48;
    for (const density of scales) {
      const screenW = Math.round(412 * density);
      const screenH = Math.round(915 * density);
      const x1 = Math.round(logicalLeft * density);
      const y1 = Math.round(logicalTop * density);
      const x2 = Math.round((logicalLeft + logicalWidth) * density);
      const y2 = Math.round((logicalTop + logicalHeight) * density);
      const xml = `<hierarchy rotation="0"><node class="android.widget.FrameLayout" bounds="[0,0][${screenW},${screenH}]"><node class="android.widget.Button" text="Action" clickable="true" enabled="true" resource-id="com.example:id/btn_go" bounds="[${x1},${y1}][${x2},${y2}]"/></node></hierarchy>`;
      const parsed = parseAndroidUiAutomatorXml(xml, {
        density,
        screenWidthPx: screenW,
        screenHeightPx: screenH,
      });
      const btn = parsed.atoms.find((a) => a.testId === 'com.example:id/btn_go');
      expect(btn).toBeDefined();
      const dpBound = 1 / density + 0.05;
      expect(Math.abs(btn!.rect.left - logicalLeft)).toBeLessThanOrEqual(dpBound);
      expect(Math.abs(btn!.rect.width - logicalWidth)).toBeLessThanOrEqual(dpBound);
      expect(Math.abs(btn!.rect.height - logicalHeight)).toBeLessThanOrEqual(dpBound);
    }
  });
});
