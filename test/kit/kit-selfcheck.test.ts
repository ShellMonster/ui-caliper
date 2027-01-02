import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseAndroidUiAutomatorXml } from '../../src/adapters/android/extract.js';
import { parseAndroidLayersFromXml } from '../../src/adapters/android/layers.js';
import { parseIosAccessibilityTree } from '../../src/adapters/ios/extract.js';
import { parseIosLayersFromTree } from '../../src/adapters/ios/layers.js';
import { buildMacOSSnapshot, parseMacOSCaptureResponse } from '../../src/adapters/macos/index.js';
import { readOwnDataProp } from '../../src/adapters/native-typography.js';
import { analyzeLayerAnchorRules } from '../../src/core/layer-rules.js';
import { analyzeAtomsAndOptical } from '../../src/core/pipeline.js';
import { decodePng } from '../../src/core/png-codec.js';
import type { VisualAtom } from '../../src/core/types/atom.js';
import type { LayoutFinding } from '../../src/core/types/l0/finding.js';
import { UI_CALIPER_VERSION } from '../../src/core/version.js';
import {
  ALL_LOOKALIKE_IDS,
  apcaContrastLc,
  assertLookalikeFaultContract,
  buildLookalikePair,
  compileSceneAllPlatforms,
  createDeterministicRng,
  expectCleanWithExecutionProof,
  expectFindingContract,
  expectTierIsolation,
  renderControlPillPng,
  renderSynthScene,
  shuffleDeterministic,
  wcagContrastRatio,
  withInheritedProp,
  withThrowingGetter,
  type SceneElement,
  type ScenePlatform,
  type SceneSpec,
} from './index.js';
import { buildMacOSCapturePayload } from './native-builders/index.js';
import { makeAtom as makePrimitiveAtom } from './primitives/atom.js';
import { makeProvenance } from './primitives/provenance.js';
import { box } from './primitives/rect.js';
import { makeTypographySample } from './primitives/typography.js';

function collectAllSceneIds(scene: SceneSpec): Set<string> {
  const ids = new Set<string>();
  const walk = (els: readonly SceneElement[]) => {
    for (const el of els) {
      ids.add(el.id);
      if (el.children) walk(el.children);
      if (el.shadow?.innerElements) walk(el.shadow.innerElements);
      if (el.table?.rows) {
        for (const row of el.table.rows) for (const cell of row) ids.add(cell.id);
      }
    }
  };
  walk(scene.elements);
  for (const layer of scene.layers ?? []) {
    ids.add(layer.id);
    walk(layer.children);
  }
  return ids;
}

function makeAtom(id: string, left: number, top: number, width = 100, height = 36): VisualAtom {
  return makePrimitiveAtom({ id, rect: box(left, top, width, height), selector: `button#${id}`, testId: id });
}

function analyzeNativeScene(scene: SceneSpec, platform: Exclude<ScenePlatform, 'web'>) {
  const bundle = compileSceneAllPlatforms(scene);
  if (platform === 'ios') {
    const parsed = parseIosAccessibilityTree(bundle.iosJson);
    const analysis = analyzeAtomsAndOptical({
      atoms: parsed.atoms,
      viewport: parsed.viewport,
      platform: 'ios',
      unit: 'pt',
      scaleFactor: scene.scaleFactor ?? 3,
      snapshotSafeArea: parsed.safeArea,
      typographySamples: parsed.typographySamples,
    });
    const layers = parseIosLayersFromTree(bundle.iosJson);
    const layerFindings = layers.flatMap((l) =>
      l.layer.kind === 'base'
        ? []
        : analyzeLayerAnchorRules(l.layer, parsed.viewport, 'pt').findings,
    );
    return { atoms: parsed.atoms, analysis, layerFindings };
  }
  if (platform === 'android') {
    const density = scene.scaleFactor ?? 2.625;
    const parsed = parseAndroidUiAutomatorXml(bundle.androidXml, { density });
    const analysis = analyzeAtomsAndOptical({
      atoms: parsed.atoms,
      viewport: parsed.viewport,
      platform: 'android',
      unit: 'dp',
      scaleFactor: density,
      snapshotSafeArea: parsed.safeArea,
      typographySamples: parsed.typographySamples,
    });
    const layers = parseAndroidLayersFromXml(bundle.androidXml, { density });
    const layerFindings = layers.flatMap((l) =>
      l.layer.kind === 'base'
        ? []
        : analyzeLayerAnchorRules(l.layer, parsed.viewport, 'dp').findings,
    );
    return { atoms: parsed.atoms, analysis, layerFindings };
  }
  const macRes = parseMacOSCaptureResponse(bundle.macosJson);
  const snap = buildMacOSSnapshot(macRes);
  const analysis = analyzeAtomsAndOptical({
    atoms: snap.atoms,
    viewport: snap.viewport,
    platform: 'macos',
    unit: 'pt',
    scaleFactor: snap.scaleFactor,
    pageMeta: snap.pageMeta,
    typographySamples: snap.typographySamples,
  });
  return { atoms: snap.atoms, analysis, layerFindings: [] as LayoutFinding[] };
}

describe('test/kit SSOT self-check suite', () => {
  describe('1. Four-platform Scene DSL & border-box fidelity', () => {
    it('compiles deterministically, deducts parent borderWidth on Web, preserves Shadow+Slot, and parses cleanly on all 4 platforms', () => {
      const hn04 = buildLookalikePair('HN-04', { platform: 'web' });
      const webHtml = compileSceneAllPlatforms(hn04.clean).webHtml;
      // #notice-card has 1px border => child at cardX+20, cardY+20 must be positioned at left:19px;top:19px inside padding-box
      expect(webHtml).toContain('id="card-title"');
      expect(webHtml).toContain('left:19px;top:19px;width:180px;height:24px');

      const hn10 = buildLookalikePair('HN-10', { platform: 'web' });
      expect(hn10.expectedCleanAtomIds).toEqual(['shadow-btn-1', 'shadow-btn-2', 'shadow-light-action']);
      const hn10Html = compileSceneAllPlatforms(hn10.clean).webHtml;
      expect(hn10Html).toContain('shadow-btn-1');
      expect(hn10Html).toContain('shadow-btn-2');
      expect(hn10Html).toContain('id="shadow-light-action"');

      const hn15 = buildLookalikePair('HN-15', { platform: 'macos' });
      const b1 = compileSceneAllPlatforms(hn15.clean);
      const b2 = compileSceneAllPlatforms(hn15.clean);
      expect(b1.webHtml).toBe(b2.webHtml);
      expect(b1.iosJson).toBe(b2.iosJson);
      expect(b1.androidXml).toBe(b2.androidXml);
      expect(b1.macosJson).toBe(b2.macosJson);
      const mac = parseMacOSCaptureResponse(b1.macosJson);
      expect(mac.schemaVersion).toBe('1.0.0');
      expect(mac.window?.frameGlobalPt.left).toBe(-1440);
    });
  });

  describe('2. All 16 Hard-Negative Lookalikes (HN-01..HN-16): real E2E clean 0-FP + fault detection', () => {
    it('proves 0-FP with 100% unique target capture on clean and real defect detection on adjacentFault across iOS, Android, and macOS', () => {
      expect(ALL_LOOKALIKE_IDS).toHaveLength(16);
      const nativePlatforms: readonly Exclude<ScenePlatform, 'web'>[] = ['ios', 'android', 'macos'];

      for (const id of ALL_LOOKALIKE_IDS) {
        for (const platform of nativePlatforms) {
          const pair = buildLookalikePair(id, { platform, faultDeltaPx: 8 });
          expect(pair.clean.id).not.toBe(pair.adjacentFault.id);
          expect(pair.expectedCleanAtomIds.length).toBeGreaterThan(0);
          expect(collectAllSceneIds(pair.clean).has(pair.faultMeta.targetId), `${id}/${platform} clean target`).toBe(true);
          expect(collectAllSceneIds(pair.adjacentFault).has(pair.faultMeta.targetId), `${id}/${platform} fault target`).toBe(true);

          // 1) Clean MUST uniquely capture every expectedCleanAtomId AND produce 0 L0 findings!
          const cleanRun = analyzeNativeScene(pair.clean, platform);
          expectCleanWithExecutionProof(
            { analysis: cleanRun.analysis, atoms: cleanRun.atoms },
            { expectedTargets: pair.expectedCleanAtomIds },
          );
          expect(cleanRun.layerFindings, `${id}/${platform} clean layerFindings`).toEqual([]);

          // 2) adjacentFault MUST satisfy exact causal rule, axis, subject & anchor contract on all 48 native combinations!
          const faultRun = analyzeNativeScene(pair.adjacentFault, platform);
          const allFaultFindings = [...faultRun.analysis.findings, ...faultRun.layerFindings];
          assertLookalikeFaultContract(allFaultFindings, pair.faultMeta, `${id}/${platform}`);
        }
      }

      // Falsification proofs: unrelated rule, wrong/prefix-colliding subject, wrong anchor, wrong axis, or empty contract MUST throw
      const hn01 = buildLookalikePair('HN-01', { platform: 'ios', faultDeltaPx: 8 });
      const fakeBase: LayoutFinding = {
        id: 'F-fake',
        rule: 'x-rail-left-drift',
        axis: 'x',
        severity: 'warn',
        subject: makeAtom('cal-day-10', 48, 40),
        anchor: makeAtom('cal-day-17', 40, 80),
        deltaPx: 8,
        crossRegion: false,
        message: 'synthetic',
      };
      expect(() =>
        assertLookalikeFaultContract([{ ...fakeBase, rule: 'image-aspect-distortion' }], hn01.faultMeta, 'unrelated-rule'),
      ).toThrow(/fault contract unsatisfied/);
      expect(() =>
        assertLookalikeFaultContract([{ ...fakeBase, subject: makeAtom('cal-day-1', 48, 40) }], hn01.faultMeta, 'prefix-subject'),
      ).toThrow(/fault contract unsatisfied/);
      expect(() =>
        assertLookalikeFaultContract([{ ...fakeBase, anchor: makeAtom('cal-day-99', 40, 80) }], hn01.faultMeta, 'wrong-anchor'),
      ).toThrow(/fault contract unsatisfied/);
      expect(() =>
        assertLookalikeFaultContract([{ ...fakeBase, axis: 'spacing' }], hn01.faultMeta, 'wrong-axis'),
      ).toThrow(/fault contract unsatisfied/);
      expect(() =>
        assertLookalikeFaultContract([fakeBase], { ...hn01.faultMeta, expectedFaultRules: [] }, 'empty-rules'),
      ).toThrow(/expectedFaultRules must be non-empty/);
      expect(() =>
        assertLookalikeFaultContract([fakeBase], { ...hn01.faultMeta, expectedFaultSubjectIds: [] }, 'empty-subjects'),
      ).toThrow(/expectedFaultSubjectIds must be non-empty/);

      // Verify Web HTML retains all expectedCleanAtomIds for every prototype too (completing 64/64 clean capture proof)
      for (const id of ALL_LOOKALIKE_IDS) {
        const pair = buildLookalikePair(id, { platform: 'web', faultDeltaPx: 8 });
        const html = compileSceneAllPlatforms(pair.clean).webHtml;
        for (const targetId of pair.expectedCleanAtomIds) {
          expect(html, `${id} web HTML missing ${targetId}`).toContain(targetId);
        }
      }
    });
  });

  describe('3. Independent 8x8 SSAA Pixel Synthesizer', () => {
    it('maintains strict zero-import independence from src/ production modules', () => {
      const synthDir = resolve(__dirname, 'pixel-synth');
      const files = readdirSync(synthDir).filter((f) => f.endsWith('.ts'));
      expect(files.length).toBeGreaterThanOrEqual(5);
      for (const file of files) {
        const srcText = readFileSync(join(synthDir, file), 'utf8');
        expect(srcText, `${file} must never import production src/`).not.toMatch(/from\s+['"][^'"]*src\//);
      }
    });

    it('computes exact WCAG/APCA math, SSAA corners, glyph centroids, default >=200px viewport, and lossless PNG bytes', () => {
      expect(wcagContrastRatio([0, 0, 0], [255, 255, 255])).toBeCloseTo(21, 6);
      expect(wcagContrastRatio([255, 255, 255], [255, 255, 255])).toBeCloseTo(1, 6);
      expect(apcaContrastLc([0, 0, 0], [255, 255, 255])).toBeGreaterThan(100);
      expect(apcaContrastLc([255, 255, 255], [0, 0, 0])).toBeLessThan(-100);

      const defaultOut = renderControlPillPng({
        fill: [15, 23, 42, 1],
        template: 'HE',
        textColor: [255, 255, 255, 1],
        ssaaFactor: 4,
      });
      expect(defaultOut.width).toBeGreaterThanOrEqual(200);
      expect(defaultOut.height).toBeGreaterThanOrEqual(200);

      const heOut = renderControlPillPng({
        canvasWidth: 160,
        canvasHeight: 64,
        boxWidth: 112,
        boxHeight: 36,
        radii: { tl: 18, tr: 18, br: 8, bl: 8 },
        fill: [15, 23, 42, 1],
        stroke: { color: [148, 163, 184, 1], width: 1.5 },
        template: 'HE',
        textColor: [255, 255, 255, 1],
      });
      expect(heOut.groundTruth.ssaaFactor).toBe(8);
      expect(heOut.groundTruth.hasEnclosedCavityHalo).toBe(false);
      expect(Math.abs(heOut.groundTruth.centroidOffsetY ?? 99)).toBeLessThan(0.5);

      const decoded = decodePng(heOut.png);
      expect(Buffer.compare(Buffer.from(decoded.data), Buffer.from(heOut.rgba))).toBe(0);

      const boxLeft = Math.floor((160 - 112) / 2);
      const boxTop = Math.floor((64 - 36) / 2);
      let aaPixels = 0;
      for (let y = boxTop; y < boxTop + 18; y++) {
        for (let x = boxLeft; x < boxLeft + 18; x++) {
          const r = decoded.data[(y * 160 + x) * 4];
          if (r > 25 && r < 240) aaPixels++;
        }
      }
      expect(aaPixels).toBeGreaterThan(10);

      const descOut = renderControlPillPng({
        canvasWidth: 160,
        canvasHeight: 64,
        fill: [255, 255, 255, 1],
        template: 'gjpqy',
        textColor: [15, 23, 42, 1],
      });
      expect(descOut.groundTruth.hasEnclosedCavityHalo).toBe(true);
      expect(descOut.groundTruth.centroidOffsetY!).toBeGreaterThan(heOut.groundTruth.centroidOffsetY! + 0.5);

      for (const [template, expectHalo] of [['xoe', true], ['cjk', true], ['12', false]] as const) {
        const out = renderControlPillPng({
          canvasWidth: 120,
          canvasHeight: 56,
          fill: [255, 255, 255, 1],
          template,
          textColor: [15, 23, 42, 1],
          ssaaFactor: 4,
        });
        expect(out.groundTruth.hasEnclosedCavityHalo).toBe(expectHalo);
      }

      const playOut = renderControlPillPng({
        canvasWidth: 100,
        canvasHeight: 60,
        boxWidth: 40,
        boxHeight: 40,
        textWidth: 24,
        textHeight: 24,
        fill: [15, 23, 42, 1],
        template: 'play-icon',
        textColor: [255, 255, 255, 1],
      });
      expect(playOut.groundTruth.glyphs[0].centroidOffsetX).toBeLessThan(-1);

      const noScrim = renderSynthScene({
        width: 120,
        height: 60,
        ssaaFactor: 4,
        background: [230, 230, 230, 1],
        glyphs: [{ id: 'g', template: 'HE', x: 30, y: 18, width: 60, height: 24, color: [255, 255, 255, 1] }],
      });
      const withScrim = renderSynthScene({
        width: 120,
        height: 60,
        ssaaFactor: 4,
        background: [230, 230, 230, 1],
        scrims: [
          { x: 0, y: 0, width: 120, height: 60, gradient: { angleDeg: 90, from: [15, 23, 42, 0.7], to: [15, 23, 42, 0.92] } },
        ],
        glareStickers: [
          { x: 4, y: 4, width: 14, height: 14, radii: 7, fill: [255, 255, 255, 1], glowColor: [255, 255, 255, 0.4], glowRadius: 3 },
        ],
        glyphs: [{ id: 'g', template: 'HE', x: 30, y: 18, width: 60, height: 24, color: [255, 255, 255, 1] }],
      });
      expect(noScrim.groundTruth.wcagContrastRatio!).toBeLessThan(1.5);
      expect(withScrim.groundTruth.wcagContrastRatio!).toBeGreaterThan(4.5);
    });

    it('renders extended multi-script/icon glyphs, effects, specular lips, shadows, watermarks, and CoreText/FreeType aaGamma', () => {
      // Unrounded WCAG 4.5:1 precision & APCA polarity asymmetry
      const failWcag = wcagContrastRatio([121, 118, 119], [255, 255, 255]);
      const passWcag = wcagContrastRatio([121, 117, 121], [255, 255, 255]);
      expect(failWcag).toBeGreaterThan(4.49);
      expect(failWcag).toBeLessThan(4.5);
      expect(passWcag).toBeGreaterThan(4.5);
      const bowLc = apcaContrastLc([40, 40, 40], [220, 220, 220]);
      const wobLc = apcaContrastLc([220, 220, 220], [40, 40, 40]);
      expect(bowLc).toBeGreaterThan(60);
      expect(wobLc).toBeLessThan(-60);
      expect(Math.abs(bowLc)).not.toBeCloseTo(Math.abs(wobLc), 1);

      // Extended templates: O80B cavity coords, short numeric badge, dense vs sparse CJK, eccentric icons
      const o80b = renderControlPillPng({
        canvasWidth: 160, canvasHeight: 60, fill: [255, 255, 255, 1],
        template: 'O80B', textColor: [15, 23, 42, 1], ssaaFactor: 4,
      });
      expect(o80b.groundTruth.hasEnclosedCavityHalo).toBe(true);
      expect(o80b.groundTruth.glyphs[0].enclosedCavityCenters?.length).toBeGreaterThanOrEqual(6);

      const v24 = renderControlPillPng({
        canvasWidth: 120, canvasHeight: 52, fill: [15, 23, 42, 1],
        template: 'v2.4', textColor: [255, 255, 255, 1], ssaaFactor: 4,
      });
      expect(v24.groundTruth.glyphs[0].isShortNumericBadge).toBe(true);

      const cjkDense = renderControlPillPng({
        canvasWidth: 140, canvasHeight: 56, fill: [255, 255, 255, 1],
        template: 'cjk-dense', textColor: [15, 23, 42, 1], ssaaFactor: 4,
      });
      const cjkSparse = renderControlPillPng({
        canvasWidth: 140, canvasHeight: 56, fill: [255, 255, 255, 1],
        template: 'cjk-sparse', textColor: [15, 23, 42, 1], ssaaFactor: 4,
      });
      expect(cjkDense.groundTruth.glyphs[0].fillDensity).toBeGreaterThan(
        cjkSparse.groundTruth.glyphs[0].fillDensity * 1.5,
      );

      for (const tpl of ['99+', 'Ágjp', 'arabic-rtl', 'play-triangle', 'search-magnifier', 'bell-dot'] as const) {
        const out = renderControlPillPng({
          canvasWidth: 120, canvasHeight: 56, boxWidth: 44, boxHeight: 44, textWidth: 26, textHeight: 26,
          fill: [255, 255, 255, 1], template: tpl, textColor: [15, 23, 42, 1], ssaaFactor: 4,
        });
        expect(out.groundTruth.glyphs).toHaveLength(1);
        expect(out.groundTruth.glyphs[0].fillDensity).toBeGreaterThan(0.05);
      }

      // CoreText aaGamma=1.8 thickens fractional dark-on-light glyph fringes relative to FreeType aaGamma=2.2
      const ft = renderControlPillPng({
        canvasWidth: 120, canvasHeight: 56, fill: [255, 255, 255, 1],
        template: 'play-triangle', textColor: [15, 23, 42, 1], ssaaFactor: 4, aaGamma: 2.2,
      });
      const ct = renderControlPillPng({
        canvasWidth: 120, canvasHeight: 56, fill: [255, 255, 255, 1],
        template: 'play-triangle', textColor: [15, 23, 42, 1], ssaaFactor: 4, aaGamma: 1.8,
      });
      let darkerInCoreText = 0;
      for (let i = 0; i < ft.rgba.length; i += 4) {
        if (ct.rgba[i] < ft.rgba[i]) darkerInCoreText++;
      }
      expect(darkerInCoreText).toBeGreaterThan(8);

      // Soft outer shadow, specular lip, multi-stop & radial gradients, and diagonal watermark
      const fx = renderSynthScene({
        width: 140, height: 80, ssaaFactor: 4, background: [248, 250, 252, 1],
        watermark: { angleDeg: 35, periodPx: 14, stripeWidthPx: 2, color: [15, 23, 42, 0.07] },
        boxes: [{
          id: 'fx-card', x: 20, y: 16, width: 100, height: 48, radii: 8,
          gradient: {
            angleDeg: 0, from: [255, 255, 255, 1], to: [241, 245, 249, 1],
            stops: [{ offset: 0, color: [255, 255, 255, 1] }, { offset: 0.5, color: [248, 250, 252, 1] }, { offset: 1, color: [226, 232, 240, 1] }],
          },
          radialGradient: { cx: 0.5, cy: 0.5, radius: 0.5, stops: [{ offset: 0, color: [59, 130, 246, 0.1] }, { offset: 1, color: [59, 130, 246, 0] }] },
          outerShadow: { offsetY: 2, blur: 10, color: [15, 23, 42, 0.12] },
          specularLip: { heightPx: 1, side: 'top', color: [255, 255, 255, 0.85] },
        }],
        glyphs: [{ id: 'g', template: 'HE', x: 40, y: 30, width: 60, height: 20, color: [15, 23, 42, 1], containerBoxId: 'fx-card' }],
      });
      expect(fx.groundTruth.aaGamma).toBe(2.2);
      expect(fx.groundTruth.wcagContrastRatio!).toBeGreaterThan(10);
      // Verify outer shadow actually darkened pixels below the card bottom (y=65)
      expect(fx.rgba[(66 * 140 + 70) * 4]).toBeLessThan(248);
    });
  });

  describe('4. Strong Contracts & Determinism / Hostile Trap Toolkit', () => {
    it('blocks prefix collisions (cal-day-1 vs cal-day-10, A-1 vs A-10) and wide-tolerance sign reversals', () => {
      const day10: VisualAtom = {
        ...makeAtom('A-10', 46, 40),
        selector: 'button#cal-day-10',
        testId: 'cal-day-10',
      };
      const anchor = makeAtom('A-2', 40, 96);
      const finding: LayoutFinding = {
        id: 'F1',
        rule: 'x-rail-left-drift',
        axis: 'x',
        severity: 'warn',
        subject: day10,
        anchor,
        deltaPx: 2,
        crossRegion: false,
        message: 'cal-day-10 drifted +2px',
      };

      expectFindingContract([finding], {
        rule: 'x-rail-left-drift',
        subject: 'cal-day-10',
        anchor: 'A-2',
        signedDelta: 2,
        tolerance: 0.5,
      });

      // B1.1: Prefix collision regressions MUST throw!
      expect(() =>
        expectFindingContract([finding], { rule: 'x-rail-left-drift', subject: 'cal-day-1', signedDelta: 2 }),
      ).toThrow(/subject mismatch/);
      expect(() =>
        expectFindingContract([finding], { rule: 'x-rail-left-drift', subject: { id: 'A-1' }, signedDelta: 2 }),
      ).toThrow(/subject mismatch/);
      expect(() =>
        expectFindingContract([finding], { rule: 'x-rail-left-drift', subject: { testId: 'cal-day-1' }, signedDelta: 2 }),
      ).toThrow(/subject mismatch/);

      // B1.2: Wide tolerance MUST STILL reject opposite sign (+2 vs -2 with tolerance: 5)!
      expect(() =>
        expectFindingContract([finding], {
          rule: 'x-rail-left-drift',
          subject: 'cal-day-10',
          signedDelta: -2,
          tolerance: 5,
        }),
      ).toThrow(/sign mismatch/);

      // Extra finding rejected by default
      expect(() =>
        expectFindingContract([finding, { ...finding, id: 'F2', subject: anchor }], {
          rule: 'x-rail-left-drift',
          subject: 'cal-day-10',
          signedDelta: 2,
        }),
      ).toThrow(/unexpected extra finding/);
    });

    it('rejects vacuous empty 0-FP, skipped optical checks, truncation, and L0 tier mutations', () => {
      const cleanResult = analyzeAtomsAndOptical({
        atoms: [makeAtom('a1', 40, 40), makeAtom('a2', 40, 92)],
        viewport: { width: 800, height: 600 },
        platform: 'web',
        unit: 'px',
      });
      expectCleanWithExecutionProof(cleanResult, { expectedTargets: ['a1', 'a2'] });

      const emptyResult = analyzeAtomsAndOptical({
        atoms: [],
        viewport: { width: 800, height: 600 },
        platform: 'web',
        unit: 'px',
      });
      expect(() => expectCleanWithExecutionProof(emptyResult, { expectedTargets: ['a1'] })).toThrow(
        /Refusing vacuous 0-FP/,
      );
      expect(() =>
        expectCleanWithExecutionProof(cleanResult, { expectedTargets: ['a1', 'a2'], requireOpticalExecuted: true }),
      ).toThrow(/optical check did not execute/);

      const atoms = [makeAtom('b1', 40, 40), makeAtom('b2', 46, 92)];
      const base = analyzeAtomsAndOptical({ atoms, viewport: { width: 800, height: 600 }, platform: 'web', unit: 'px' });
      const ext = analyzeAtomsAndOptical({
        atoms,
        viewport: { width: 800, height: 600 },
        platform: 'web',
        unit: 'px',
        analyzerOptions: { guidelines: 'auto', advisories: 'all' },
      });
      expectTierIsolation(base, ext, { requirePopulatedChannels: ['guidelines', 'advisories'] });
      expect(() =>
        expectTierIsolation(base, { ...ext, metrics: { ...ext.metrics, gridScore: ext.metrics.gridScore - 1 } }),
      ).toThrow(/gridScore changed/);
    });

    it('provides deterministic RNG, non-mutating shuffle, and isolated hostile getter/prototype traps', () => {
      const r1 = createDeterministicRng('caliper-seed-42');
      const r2 = createDeterministicRng('caliper-seed-42');
      expect(Array.from({ length: 8 }, () => r1.nextInt(1, 1000))).toEqual(
        Array.from({ length: 8 }, () => r2.nextInt(1, 1000)),
      );
      const src = [1, 2, 3, 4, 5, 6];
      expect(shuffleDeterministic(src, 99)).toEqual(shuffleDeterministic(src, 99));
      expect(src).toEqual([1, 2, 3, 4, 5, 6]);

      const trapObj = withThrowingGetter({ ok: 1 }, 'boom', 'kaboom');
      expect(() => (trapObj as Record<string, unknown>).boom).toThrow(/kaboom/);
      expect(readOwnDataProp(trapObj as Record<string, unknown>, 'boom')).toBeUndefined();
      const inheritedObj = withInheritedProp({ own: 'yes' }, 'evil', 'inherited');
      expect(readOwnDataProp(inheritedObj as Record<string, unknown>, 'evil')).toBeUndefined();
      expect(({} as Record<string, unknown>).evil).toBeUndefined();

      // Primitives & native-builders SSOT invariants: raw negative box, no fabricated optional facts, UI_CALIPER_VERSION, displays & titlebar consistency
      expect(box(10, 20, -5, 30)).toEqual({ left: 10, top: 20, right: 5, bottom: 50, width: -5, height: 30, midX: 7.5, midY: 35 });
      const bareAtom = makePrimitiveAtom({ id: 'bare', rect: box(0, 0, 80, 32) });
      expect(bareAtom.hasDistinctSurface).toBeUndefined();
      expect(bareAtom.fontSizePx).toBeUndefined();
      expect(makeTypographySample({ sampleId: 'ts1', role: 'body-prose', fontSize: 14, rect: box(0, 0, 100, 20) }).hasDistinctSurface).toBeUndefined();
      expect(makeProvenance().detectorVersion).toBe(UI_CALIPER_VERSION);
      const macPayload = parseMacOSCaptureResponse(buildMacOSCapturePayload({ children: [] }));
      expect(macPayload.displays).toHaveLength(1);
      expect(macPayload.window!.contentRectLocalPt.top).toBeGreaterThanOrEqual(macPayload.window!.titlebarHeightPt);
    });
  });
});
