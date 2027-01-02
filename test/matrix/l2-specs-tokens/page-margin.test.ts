import { describe, expect, it } from 'vitest';
import { parseAndroidUiAutomatorXml } from '../../../src/adapters/android/extract.js';
import { parseIosAccessibilityTree } from '../../../src/adapters/ios/extract.js';
import { adaptMacOSCaptureResponse } from '../../../src/adapters/macos/mapper/snapshot.js';
import { analyzeAtomsAndOptical } from '../../../src/core/pipeline.js';
import type { VisualAtom } from '../../../src/core/types/atom.js';
import type { BoxRect } from '../../../src/core/types/bounds.js';
import type { GuidelineItem } from '../../../src/core/types/l1/guideline.js';
import type { LayoutSpec, SpecViolation } from '../../../src/core/types/l2/spec.js';
import { analyzeCaptureSnapshot } from '../../../src/runtime/node-pipeline.js';
import { expectTierIsolation } from '../../kit/contracts/index.js';
import { compileSceneAllPlatforms, type SceneSpec } from '../../kit/scene-dsl/index.js';

function box(left: number, top: number, width: number, height: number): BoxRect {
  return {
    left,
    top,
    right: left + width,
    bottom: top + height,
    width,
    height,
    midX: left + width / 2,
    midY: top + height / 2,
  };
}

function makeMainAtom(rect: BoxRect, overrides: Partial<VisualAtom> = {}): VisualAtom {
  return {
    id: 'main-content',
    kind: 'card',
    subKind: 'card',
    tag: 'main',
    role: 'main',
    label: 'Main content',
    selector: 'main',
    testId: 'main',
    regionId: 'main',
    ancestorAtomIds: [],
    rect,
    ...overrides,
  };
}

function makeNavFillers(count = 6): VisualAtom[] {
  return Array.from({ length: count }, (_, i) => ({
    id: `nav-btn-${i}`,
    kind: 'control' as const,
    subKind: 'button' as const,
    tag: 'button',
    label: `Nav ${i}`,
    text: `Nav ${i}`,
    selector: `#nav-btn-${i}`,
    regionId: 'header',
    inNavContainer: true,
    inPageHeader: true,
    ancestorAtomIds: [],
    hasDistinctSurface: false,
    fontSizePx: 14,
    rect: box(16 + i * 52, 8, 44, 32),
  }));
}

describe('L2 #063 rules[].pageMargin — logical edges, RTL override, safeContentPane & T1 suppression', () => {
  it('computes exact signed departures in LTR/RTL and honors rule-level direction override', () => {
    const viewport = { width: 400, height: 800 };
    const atoms = [...makeNavFillers(), makeMainAtom(box(12, 64, 368, 600))];

    const ltrSpec: LayoutSpec = {
      version: 2,
      rules: [
        {
          id: 'margin-ltr',
          platform: 'web',
          scope: 'main',
          reference: 'viewport',
          pageMargin: { startMin: 16, endMin: 16, unit: 'px', tolerance: 0.5 },
        },
      ],
    };
    const ltrBase = analyzeAtomsAndOptical({ atoms, viewport, platform: 'web', unit: 'px' });
    const ltrRes = analyzeAtomsAndOptical({
      atoms,
      viewport,
      platform: 'web',
      unit: 'px',
      analyzerOptions: { layoutSpec: ltrSpec, direction: 'ltr' },
    });
    expectTierIsolation(ltrBase, ltrRes, { requirePopulatedChannels: ['specViolations'] });

    const ltrViolations = (ltrRes.specViolations ?? []).filter(
      (v): v is SpecViolation => v.basis === 'project-spec',
    );
    expect(ltrViolations).toHaveLength(1);
    expect(ltrViolations[0]).toMatchObject({
      ruleId: 'margin-ltr',
      direction: 'ltr',
      measured: { start: 12, end: 20 },
      delta: { start: -4, end: 0 },
    });

    const rtlOverrideSpec: LayoutSpec = {
      version: 2,
      rules: [
        {
          id: 'margin-rtl-override',
          platform: 'web',
          scope: 'main',
          reference: 'viewport',
          direction: 'rtl',
          pageMargin: { startMin: 16, endMin: 16, unit: 'px', tolerance: 0.5 },
        },
      ],
    };
    const rtlRes = analyzeAtomsAndOptical({
      atoms,
      viewport,
      platform: 'web',
      unit: 'px',
      analyzerOptions: { layoutSpec: rtlOverrideSpec, direction: 'ltr' },
    });
    const rtlViolations = (rtlRes.specViolations ?? []).filter(
      (v): v is SpecViolation => v.basis === 'project-spec',
    );
    expect(rtlViolations).toHaveLength(1);
    expect(rtlViolations[0]).toMatchObject({
      ruleId: 'margin-rtl-override',
      direction: 'rtl',
      measured: { start: 20, end: 12 },
      delta: { start: 0, end: -4 },
    });
  });

  it('enforces knife-edge tolerance (theta - eps pass vs theta + eps fail)', () => {
    const viewport = { width: 400, height: 800 };
    const spec: LayoutSpec = {
      version: 2,
      rules: [
        {
          id: 'margin-knife',
          platform: 'web',
          scope: 'main',
          reference: 'viewport',
          pageMargin: { exact: 24, unit: 'px', tolerance: 1 },
        },
      ],
    };
    const passRes = analyzeAtomsAndOptical({
      atoms: [...makeNavFillers(), makeMainAtom(box(23, 64, 353, 600))],
      viewport,
      platform: 'web',
      unit: 'px',
      analyzerOptions: { layoutSpec: spec },
    });
    expect(passRes.specSkips ?? []).toEqual([]);
    expect(passRes.specViolations ?? []).toEqual([]);

    const failRes = analyzeAtomsAndOptical({
      atoms: [...makeNavFillers(), makeMainAtom(box(22.95, 64, 353.05, 600))],
      viewport,
      platform: 'web',
      unit: 'px',
      analyzerOptions: { layoutSpec: spec },
    });
    expect(failRes.specSkips ?? []).toEqual([]);
    expect(failRes.specViolations).toHaveLength(1);
    const v = failRes.specViolations![0] as SpecViolation;
    expect(v.ruleId).toBe('margin-knife');
    expect(v.delta.start).toBeCloseTo(-1.05, 3);
  });

  it('skips honestly on safeContentPane when constrained safeInsets edge is missing', () => {
    const viewport = { width: 390, height: 844 };
    const atoms = [...makeNavFillers(), makeMainAtom(box(20, 80, 350, 680))];
    const spec: LayoutSpec = {
      version: 2,
      rules: [
        {
          id: 'safe-margin',
          platform: 'ios',
          scope: 'main',
          reference: 'safeContentPane',
          pageMargin: { startMin: 16, endMin: 16, unit: 'pt', tolerance: 0.5 },
        },
      ],
    };

    const noInsets = analyzeAtomsAndOptical({
      atoms,
      viewport,
      platform: 'ios',
      unit: 'pt',
      analyzerOptions: { layoutSpec: spec },
    });
    expect(noInsets.specSkips).toContainEqual({
      ruleId: 'safe-margin',
      skipReason: 'unknown-safe-area',
    });
    expect(noInsets.specViolations ?? []).toEqual([]);

    const missingRight = analyzeAtomsAndOptical({
      atoms,
      viewport,
      platform: 'ios',
      unit: 'pt',
      snapshotSafeArea: { source: 'window-insets', insets: { left: 10, top: 44, bottom: 34 } },
      analyzerOptions: { layoutSpec: spec, direction: 'ltr' },
    });
    expect(missingRight.specSkips).toContainEqual({
      ruleId: 'safe-margin',
      skipReason: 'unknown-safe-area-right',
    });

    const missingLeft = analyzeAtomsAndOptical({
      atoms,
      viewport,
      platform: 'ios',
      unit: 'pt',
      snapshotSafeArea: { source: 'window-insets', insets: { right: 10, top: 44, bottom: 34 } },
      analyzerOptions: { layoutSpec: spec, direction: 'ltr' },
    });
    expect(missingLeft.specSkips).toContainEqual({
      ruleId: 'safe-margin',
      skipReason: 'unknown-safe-area-left',
    });
  });

  it('suppresses T1 compact-body-margin ONLY for passing covered physical edges (including RTL)', () => {
    const viewport = { width: 360, height: 800 };
    const atoms = [...makeNavFillers(), makeMainAtom(box(12, 80, 336, 600))];

    const t1Only = analyzeAtomsAndOptical({
      atoms,
      viewport,
      platform: 'android',
      unit: 'dp',
      analyzerOptions: { guidelines: 'material3', direction: 'rtl' },
    });
    expect(t1Only.guidelines?.state).toBe('measured');
    const baseItems = t1Only.guidelines!.items.filter(
      (i): i is GuidelineItem => i.id === 'compact-body-margin',
    );
    expect(baseItems).toHaveLength(1);
    expect(baseItems[0].reviewSides).toEqual(['start', 'end']);

    const partialSpec: LayoutSpec = {
      version: 2,
      rules: [
        {
          id: 'rtl-start-ok',
          platform: 'android',
          scope: 'main',
          reference: 'viewport',
          direction: 'rtl',
          pageMargin: { startMin: 12, unit: 'dp', tolerance: 0 },
        },
      ],
    };
    const suppressedRes = analyzeAtomsAndOptical({
      atoms,
      viewport,
      platform: 'android',
      unit: 'dp',
      analyzerOptions: { guidelines: 'material3', layoutSpec: partialSpec, direction: 'rtl' },
    });
    expect(suppressedRes.specViolations ?? []).toEqual([]);
    const remaining = suppressedRes.guidelines!.items.filter(
      (i): i is GuidelineItem => i.id === 'compact-body-margin',
    );
    expect(remaining).toHaveLength(1);
    expect(remaining[0].reviewSides).toEqual(['end']);

    const failingSpec: LayoutSpec = {
      version: 2,
      rules: [
        {
          id: 'rtl-start-fail',
          platform: 'android',
          scope: 'main',
          reference: 'viewport',
          direction: 'rtl',
          pageMargin: { startMin: 20, unit: 'dp', tolerance: 0 },
        },
      ],
    };
    const notSuppressed = analyzeAtomsAndOptical({
      atoms,
      viewport,
      platform: 'android',
      unit: 'dp',
      analyzerOptions: { guidelines: 'material3', layoutSpec: failingSpec, direction: 'rtl' },
    });
    expect(notSuppressed.specViolations).toHaveLength(1);
    const notSuppressedItems = notSuppressed.guidelines!.items.filter(
      (i): i is GuidelineItem => i.id === 'compact-body-margin',
    );
    expect(notSuppressedItems).toHaveLength(1);
    expect(notSuppressedItems[0].reviewSides).toEqual(['start', 'end']);
  });

  it('evaluates pageMargin through real Android, iOS, and macOS native parsers', async () => {
    const scene: SceneSpec = {
      id: 'l2-native-margin',
      title: 'L2 Native Margin',
      viewport: { width: 420, height: 760 },
      elements: [
        {
          id: 'main-box',
          kind: 'card',
          testId: 'main',
          rect: { x: 20, y: 80, width: 380, height: 220 },
          label: 'Body Card',
          surface: { backgroundColor: '#ffffff', borderColor: '#d1d5db', borderWidth: 1 },
          children: [
            {
              id: 'cta-1',
              kind: 'button',
              rect: { x: 16, y: 40, width: 140, height: 44 },
              label: 'Save',
              typography: { fontSize: 15 },
            },
          ],
        },
      ],
    };
    const bundle = compileSceneAllPlatforms(scene, { androidDensity: 2 });

    const androidParsed = parseAndroidUiAutomatorXml(bundle.androidXml, {
      screenWidthPx: scene.viewport.width * 2,
      screenHeightPx: scene.viewport.height * 2,
      density: 2,
    });
    const androidCard = androidParsed.atoms.find((a) => a.kind === 'card');
    expect(androidCard).toBeDefined();
    const andRes = analyzeAtomsAndOptical({
      atoms: androidParsed.atoms,
      viewport: androidParsed.viewport,
      platform: 'android',
      unit: 'dp',
      analyzerOptions: {
        layoutSpec: {
          version: 2,
          rules: [
            {
              id: 'and-margin',
              platform: 'android',
              scope: { selector: androidCard!.selector },
              reference: 'viewport',
              pageMargin: { exact: 24, unit: 'dp', tolerance: 0.5 },
            },
          ],
        },
      },
    });
    const andViol = (andRes.specViolations ?? []).find((v) => v.ruleId === 'and-margin') as SpecViolation;
    expect(andViol).toBeDefined();
    expect(andViol.measured).toEqual({ start: 20, end: 20 });
    expect(andViol.delta).toEqual({ start: -4, end: -4 });

    const iosParsed = parseIosAccessibilityTree(bundle.iosTree, {
      screenWidthPt: scene.viewport.width,
      screenHeightPt: scene.viewport.height,
    });
    const iosCard = iosParsed.atoms.find((a) => a.kind === 'card');
    expect(iosCard).toBeDefined();
    const iosRes = analyzeAtomsAndOptical({
      atoms: iosParsed.atoms,
      viewport: iosParsed.viewport,
      platform: 'ios',
      unit: 'pt',
      analyzerOptions: {
        layoutSpec: {
          version: 2,
          rules: [
            {
              id: 'ios-margin',
              platform: 'ios',
              scope: { selector: iosCard!.selector },
              reference: 'viewport',
              pageMargin: { exact: 20, unit: 'pt', tolerance: 0.5 },
            },
          ],
        },
      },
    });
    expect(iosRes.specSkips ?? []).toEqual([]);
    expect(iosRes.specViolations ?? []).toEqual([]);

    const macAdapted = adaptMacOSCaptureResponse(bundle.macosCapture);
    expect(macAdapted.ok).toBe(true);
    if (!macAdapted.ok) throw new Error(macAdapted.error.message);
    const macCard = macAdapted.snapshot.atoms.find((a) => a.kind === 'card');
    expect(macCard).toBeDefined();
    const macRes = await analyzeCaptureSnapshot(macAdapted.snapshot, {
      analyzerOptions: {
        layoutSpec: {
          version: 2,
          rules: [
            {
              id: 'mac-margin',
              platform: 'macos',
              scope: { selector: macCard!.selector },
              reference: 'viewport',
              pageMargin: { exact: 32, unit: 'pt', tolerance: 0.5 },
            },
          ],
        },
      },
      checkPillOptical: false,
    });
    const macViol = (macRes.analysis.specViolations ?? []).find((v) => v.ruleId === 'mac-margin') as SpecViolation;
    expect(macViol).toBeDefined();
    expect(macViol.measured).toEqual({ start: 20, end: 20 });
    expect(macViol.delta).toEqual({ start: -12, end: -12 });
  });
});
