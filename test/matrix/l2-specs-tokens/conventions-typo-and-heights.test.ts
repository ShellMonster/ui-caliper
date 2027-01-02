import { describe, expect, it } from 'vitest';
import { parseAndroidUiAutomatorXml } from '../../../src/adapters/android/extract.js';
import { parseIosAccessibilityTree } from '../../../src/adapters/ios/extract.js';
import { adaptMacOSCaptureResponse } from '../../../src/adapters/macos/mapper/snapshot.js';
import { analyzeAtomsAndOptical } from '../../../src/core/pipeline.js';
import { evaluateTokensV2 } from '../../../src/core/tokens/v2/evaluate.js';
import type { VisualAtom } from '../../../src/core/types/atom.js';
import type { BoxRect } from '../../../src/core/types/bounds.js';
import type { LayoutSpec } from '../../../src/core/types/l2/spec.js';
import type { TypographySample } from '../../../src/core/types/typography.js';
import { analyzeCaptureSnapshot } from '../../../src/runtime/node-pipeline.js';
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

function makeTypoSample(
  id: string,
  role: TypographySample['role'],
  fontSize: number,
  rect: BoxRect,
  overrides: Partial<TypographySample> = {},
): TypographySample {
  return {
    sampleId: id,
    atomId: id,
    source: 'css-computed',
    unit: 'px',
    fontSize,
    rect,
    selector: `#${id}`,
    label: id,
    regionId: 'main',
    role,
    script: 'latin',
    hasDistinctSurface: role === 'button-solid' || role === 'field-value' || role === 'segmented-tab',
    ...overrides,
  };
}

function makeControlAtom(id: string, rect: BoxRect, overrides: Partial<VisualAtom> = {}): VisualAtom {
  return {
    id,
    kind: 'control',
    subKind: 'button',
    tag: 'button',
    controlTag: 'button',
    label: id,
    text: id,
    selector: `#${id}`,
    regionId: 'main',
    directParentId: 'form-1',
    ancestorAtomIds: [],
    hasDistinctSurface: true,
    fontSizePx: 14,
    rect,
    ...overrides,
  };
}

describe('L2 #068 typographyRoles & #069 controlHeights — knife-edge, hit vs visual height & native parity', () => {
  it('evaluates typographyRoles size/weight/lineHeightRatio, issues fontSize proof on pass and revokes on fail', () => {
    const spec: LayoutSpec = {
      version: 2,
      rules: [],
      conventions: {
        typographyRoles: [
          {
            id: 'typo-body',
            role: 'body-prose',
            allowedFontSizes: [14, 16],
            allowedFontWeights: [400, 500],
            minLineHeightRatio: 1.4,
            maxLineHeightRatio: 1.8,
            tolerance: 0.25,
          },
        ],
      },
    };

    const res = evaluateTokensV2({
      spec,
      platform: 'web',
      unit: 'px',
      viewportWidth: 1280,
      viewKey: 'v-typo',
      scopeId: 'all',
      typographySamples: [
        makeTypoSample('p-ok', 'body-prose', 16.25, box(24, 100, 400, 48), {
          fontWeight: 400,
          lineHeight: 24,
        }),
        makeTypoSample('p-bad-size', 'body-prose', 16.26, box(24, 160, 400, 48), {
          fontWeight: 700,
          lineHeight: 20,
        }),
        makeTypoSample('p-mixed', 'body-prose', 30, box(24, 220, 400, 48), {
          ambiguousMixedStyle: true,
        }),
      ],
    });

    expect(res.violations.filter((v) => v.atomIds.includes('p-ok'))).toEqual([]);
    expect(res.violations.filter((v) => v.atomIds.includes('p-mixed'))).toEqual([]);
    const badMetrics = res.violations
      .filter((v) => v.atomIds.includes('p-bad-size'))
      .map((v) => v.metric)
      .sort();
    expect(badMetrics).toEqual(['fontSize', 'fontWeight', 'lineHeightRatio']);

    expect(res.passedProofs).toEqual([
      {
        viewKey: 'v-typo',
        scopeId: 'all',
        ruleId: 'typo-body',
        atomIds: ['p-ok'],
        state: 'passed',
        fact: 'fontSize',
        value: 16,
      },
    ]);
  });

  it('separates visualRect height from outer transparent hitRect height (HN-15) in controlHeights', () => {
    const spec: LayoutSpec = {
      version: 2,
      rules: [],
      conventions: {
        controlHeights: [
          {
            id: 'ch-btn',
            role: 'button-solid',
            allowedVisualHeights: [28, 36],
            tolerance: 0.5,
          },
          {
            id: 'ch-field',
            role: 'field',
            minVisualHeight: 32,
            maxVisualHeight: 40,
            tolerance: 0.5,
          },
        ],
      },
    };

    const iosHitBtn = makeControlAtom('btn-ios-hit', box(24, 100, 120, 44), {
      visualRect: box(24, 108, 120, 28),
    });
    const badBtn = makeControlAtom('btn-bad', box(24, 160, 120, 36.6));
    const badField = makeControlAtom('fld-short', box(24, 220, 200, 31.4), {
      subKind: 'field',
      controlTag: 'input',
    });

    const res = evaluateTokensV2({
      spec,
      platform: 'ios',
      unit: 'pt',
      viewportWidth: 390,
      viewKey: 'v-ch',
      scopeId: 'all',
      retainedAtoms: [iosHitBtn, badBtn, badField],
    });

    expect(res.violations.map((v) => `${v.ruleId}:${v.atomIds[0]}`).sort()).toEqual([
      'ch-btn:btn-bad',
      'ch-field:fld-short',
    ]);
    expect(res.passedProofs).toEqual([
      {
        viewKey: 'v-ch',
        scopeId: 'all',
        ruleId: 'ch-btn',
        atomIds: ['btn-ios-hit'],
        state: 'passed',
        fact: 'controlHeight',
        value: 28,
      },
    ]);
  });

  it('evaluates controlHeights via real Android, iOS, and macOS native parsers', async () => {
    const scene: SceneSpec = {
      id: 'l2-native-control-heights',
      title: 'L2 Native Control Heights',
      viewport: { width: 420, height: 700 },
      elements: [
        {
          id: 'btn-ok',
          kind: 'button',
          rect: { x: 24, y: 80, width: 140, height: 36 },
          label: 'Apply',
          typography: { fontSize: 14 },
          surface: { backgroundColor: '#2563eb', distinct: true },
        },
        {
          id: 'btn-tall',
          kind: 'button',
          rect: { x: 24, y: 140, width: 140, height: 52 },
          label: 'Submit',
          typography: { fontSize: 14 },
          surface: { backgroundColor: '#2563eb', distinct: true },
        },
      ],
    };
    const bundle = compileSceneAllPlatforms(scene, { androidDensity: 2 });

    const makeSpec = (platform: 'android' | 'ios' | 'macos', unit: 'dp' | 'pt'): LayoutSpec => ({
      version: 2,
      rules: [],
      conventions: {
        controlHeights: [
          { id: `${platform}-ch`, platform, role: 'button-solid', allowedVisualHeights: [36], tolerance: 1, unit },
        ],
      },
    });

    const andParsed = parseAndroidUiAutomatorXml(bundle.androidXml, {
      screenWidthPx: scene.viewport.width * 2,
      screenHeightPx: scene.viewport.height * 2,
      density: 2,
    });
    const andRes = analyzeAtomsAndOptical({
      atoms: andParsed.atoms,
      viewport: andParsed.viewport,
      platform: 'android',
      unit: 'dp',
      typographySamples: andParsed.typographySamples,
      analyzerOptions: { layoutSpec: makeSpec('android', 'dp') },
    });
    expect(andRes.specViolations).toHaveLength(1);
    expect(andRes.specViolations![0]).toMatchObject({ ruleId: 'android-ch', expected: 36, measured: 52 });
    const andTok = evaluateTokensV2({
      spec: makeSpec('android', 'dp'),
      platform: 'android',
      unit: 'dp',
      viewportWidth: andParsed.viewport.width,
      viewKey: 'and-v',
      scopeId: 'all',
      retainedAtoms: andParsed.atoms,
      typographySamples: andParsed.typographySamples,
    });
    expect(andTok.passedProofs.some((p) => p.fact === 'controlHeight' && p.ruleId === 'android-ch')).toBe(true);

    const iosParsed = parseIosAccessibilityTree(bundle.iosTree, {
      screenWidthPt: scene.viewport.width,
      screenHeightPt: scene.viewport.height,
    });
    const iosRes = analyzeAtomsAndOptical({
      atoms: iosParsed.atoms,
      viewport: iosParsed.viewport,
      platform: 'ios',
      unit: 'pt',
      typographySamples: iosParsed.typographySamples,
      analyzerOptions: { layoutSpec: makeSpec('ios', 'pt') },
    });
    expect(iosRes.specViolations).toHaveLength(1);
    expect(iosRes.specViolations![0]).toMatchObject({ ruleId: 'ios-ch', expected: 36, measured: 52 });

    const macAdapted = adaptMacOSCaptureResponse(bundle.macosCapture);
    expect(macAdapted.ok).toBe(true);
    if (!macAdapted.ok) throw new Error(macAdapted.error.message);
    const macRes = await analyzeCaptureSnapshot(macAdapted.snapshot, {
      analyzerOptions: { layoutSpec: makeSpec('macos', 'pt') },
      checkPillOptical: false,
    });
    expect(macRes.analysis.specViolations).toHaveLength(1);
    expect(macRes.analysis.specViolations![0]).toMatchObject({ ruleId: 'macos-ch', expected: 36, measured: 52 });
  });
});
