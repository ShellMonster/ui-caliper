import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseAndroidUiAutomatorXml } from '../../src/adapters/android/extract.js';
import { parseIosAccessibilityTree } from '../../src/adapters/ios/extract.js';
import { buildMacOSSnapshot, parseMacOSCaptureResponse } from '../../src/adapters/macos/index.js';
import { readOwnDataProp } from '../../src/adapters/native-typography.js';
import { analyzeAtomsAndOptical } from '../../src/core/pipeline.js';
import { decodePng } from '../../src/core/png-codec.js';
import type { VisualAtom } from '../../src/core/types/atom.js';
import type { LayoutFinding } from '../../src/core/types/l0/finding.js';
import {
  ALL_LOOKALIKE_IDS,
  apcaContrastLc,
  buildAllLookalikePairs,
  buildLookalikePair,
  collectExpectedAtomIds,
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
  type SceneSpec,
} from './index.js';

function collectAllSceneElementIds(scene: SceneSpec): Set<string> {
  const ids = new Set<string>();
  const walk = (els: readonly SceneElement[]) => {
    for (const el of els) {
      ids.add(el.id);
      if (el.children) walk(el.children);
      if (el.shadow?.innerElements) walk(el.shadow.innerElements);
      if (el.segmentedItems) {
        for (const item of el.segmentedItems) ids.add(item.id);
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
  return {
    id,
    kind: 'control',
    subKind: 'button',
    tag: 'button',
    label: `button "${id}"`,
    selector: `#${id}`,
    testId: id,
    regionId: 'main',
    ancestorAtomIds: [],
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

describe('test/kit SSOT self-check suite', () => {
  describe('1. Four-platform Scene DSL', () => {
    const richScene: SceneSpec = {
      id: 'kit-four-platform-smoke',
      title: 'Four-Platform Smoke Scene',
      viewport: { width: 390, height: 844 },
      scaleFactor: 2.625,
      dir: 'rtl',
      windowOriginPt: { x: -1440, y: 32 },
      safeArea: { top: 44 },
      layoutMargins: { left: 16, right: 16, source: 'layout-margins-guide' },
      elements: [
        {
          id: 'top-header',
          kind: 'header',
          rect: { x: 0, y: 44, width: 390, height: 48 },
          children: [
            {
              id: 'page-heading',
              kind: 'heading',
              text: 'Account Settings',
              aria: { level: 1 },
              rect: { x: 16, y: 54, width: 200, height: 28 },
              typography: { fontSize: 20, fontWeight: 700, lineHeight: 28 },
              expectAtom: true,
            },
          ],
        },
        {
          id: 'profile-card',
          kind: 'card',
          rect: { x: 16, y: 112, width: 358, height: 180 },
          surface: { backgroundColor: '#ffffff', borderColor: '#e2e8f0', borderRadius: 12, opaque: true },
          expectAtom: true,
          children: [
            {
              id: 'email-field',
              kind: 'field',
              label: 'Email',
              text: 'qa@example.test',
              rect: { x: 32, y: 132, width: 326, height: 40 },
              surface: { backgroundColor: '#ffffff', borderColor: '#cbd5e1', borderRadius: 8, opaque: true },
              typography: { fontSize: 15, lineHeight: 20 },
              expectAtom: true,
            },
            {
              id: 'mode-segmented',
              kind: 'segmented',
              aria: { role: 'tablist', label: 'Mode' },
              rect: { x: 32, y: 184, width: 240, height: 36 },
              surface: { backgroundColor: '#f1f5f9', borderRadius: 8, opaque: true },
              segmentedItems: [
                { id: 'seg-a', label: 'Auto', selected: true },
                { id: 'seg-b', label: 'Manual', selected: false },
              ],
              expectAtom: true,
            },
            {
              id: 'save-btn',
              kind: 'button',
              text: 'Save Profile',
              rect: { x: 32, y: 232, width: 140, height: 44 },
              visualRect: { x: 36, y: 240, width: 132, height: 28 },
              surface: { backgroundColor: '#2563eb', borderRadius: 14, opaque: true },
              typography: { fontSize: 14, fontWeight: 600, color: '#ffffff', textColorRgb: [255, 255, 255] },
              expectAtom: true,
            },
          ],
        },
      ],
    };

    it('compiles deterministically and parses cleanly on Web, iOS, Android, and macOS with zero target loss', () => {
      const a = compileSceneAllPlatforms(richScene);
      const b = compileSceneAllPlatforms(richScene);
      expect(a.webHtml).toBe(b.webHtml);
      expect(a.iosJson).toBe(b.iosJson);
      expect(a.androidXml).toBe(b.androidXml);
      expect(a.macosJson).toBe(b.macosJson);

      const expectedIds = collectExpectedAtomIds(richScene);
      expect(expectedIds).toEqual(['page-heading', 'profile-card', 'email-field', 'mode-segmented', 'save-btn']);

      expect(a.webHtml).toContain('dir="rtl"');
      for (const id of expectedIds) expect(a.webHtml).toContain(`id="${id}"`);

      const iosParsed = parseIosAccessibilityTree(a.iosJson);
      expect(iosParsed.viewport).toEqual({ width: 390, height: 844 });
      expect(iosParsed.safeArea?.insets.top).toBe(44);
      expect(iosParsed.layoutMargins?.left).toBe(16);
      expect((iosParsed.typographySamples ?? []).length).toBeGreaterThanOrEqual(2);
      for (const id of expectedIds) {
        expect(
          iosParsed.atoms.some((atom) => atom.testId === id || atom.selector.includes(`#${id}`)),
          `iOS missing expected atom "${id}"`,
        ).toBe(true);
      }

      const androidParsed = parseAndroidUiAutomatorXml(a.androidXml, { density: 2.625 });
      expect(androidParsed.density).toBe(2.625);
      expect(androidParsed.safeArea?.insets.top).toBeCloseTo(44, 0);
      expect((androidParsed.typographySamples ?? []).length).toBeGreaterThanOrEqual(2);
      for (const id of expectedIds) {
        const norm = id.replace(/[^a-zA-Z0-9_]/g, '_');
        expect(
          androidParsed.atoms.some(
            (atom) => atom.selector.includes(norm) || (atom.testId ?? '').includes(norm),
          ),
          `Android missing expected atom "${id}"`,
        ).toBe(true);
      }

      const macParsed = parseMacOSCaptureResponse(a.macosJson);
      expect(macParsed.schemaVersion).toBe('1.0.0');
      expect(macParsed.window?.frameGlobalPt.left).toBe(-1440);
      const macSnap = buildMacOSSnapshot(macParsed);
      expect(macSnap.platform).toBe('macos');
      expect(macSnap.unit).toBe('pt');
      for (const id of expectedIds) {
        expect(
          macSnap.atoms.some((atom) => atom.testId === id || atom.selector.includes(`#${id}`)),
          `macOS missing expected atom "${id}"`,
        ).toBe(true);
      }
    });
  });

  describe('2. 16 Hard-Negative Lookalike Prototypes (HN-01..HN-16)', () => {
    it('generates all 16 clean + adjacentFault pairs with valid cross-platform native parses', () => {
      expect(ALL_LOOKALIKE_IDS).toHaveLength(16);
      const pairs = buildAllLookalikePairs({ platform: 'web', faultDeltaPx: 8 });
      expect(pairs).toHaveLength(16);

      for (const pair of pairs) {
        expect(pair.clean.id).not.toBe(pair.adjacentFault.id);
        expect(pair.expectedCleanAtomIds.length).toBeGreaterThan(0);

        const cleanIds = collectAllSceneElementIds(pair.clean);
        const faultIds = collectAllSceneElementIds(pair.adjacentFault);
        expect(cleanIds.has(pair.faultMeta.targetId), `${pair.id} clean missing target`).toBe(true);
        expect(faultIds.has(pair.faultMeta.targetId), `${pair.id} fault missing target`).toBe(true);

        const cleanBundle = compileSceneAllPlatforms(pair.clean);
        const faultBundle = compileSceneAllPlatforms(pair.adjacentFault);
        expect(cleanBundle.webHtml).not.toBe(faultBundle.webHtml);

        for (const [label, bundle, scene] of [
          ['clean', cleanBundle, pair.clean],
          ['fault', faultBundle, pair.adjacentFault],
        ] as const) {
          const ios = parseIosAccessibilityTree(bundle.iosJson);
          const android = parseAndroidUiAutomatorXml(bundle.androidXml, { density: scene.scaleFactor ?? 3 });
          const mac = buildMacOSSnapshot(parseMacOSCaptureResponse(bundle.macosJson));
          expect(ios.atoms.length, `${pair.id} iOS ${label}`).toBeGreaterThan(0);
          expect(android.atoms.length, `${pair.id} Android ${label}`).toBeGreaterThan(0);
          expect(mac.atoms.length, `${pair.id} macOS ${label}`).toBeGreaterThan(0);
        }
      }

      const shifted = buildLookalikePair('HN-15', {
        platform: 'android',
        offsetX: 12,
        offsetY: 20,
        faultDeltaPx: 10,
      });
      expect(shifted.clean.scaleFactor).toBe(2.625);
      expect(shifted.clean.elements[0].rect.x).toBe(36);
      expect(shifted.clean.elements[0].rect.y).toBe(84);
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

    it('computes exact unrounded WCAG contrast, APCA Lc, corner SSAA, glyph centroids, and lossless PNG bytes', () => {
      expect(wcagContrastRatio([0, 0, 0], [255, 255, 255])).toBeCloseTo(21, 6);
      expect(wcagContrastRatio([255, 255, 255], [255, 255, 255])).toBeCloseTo(1, 6);
      const midRatio = wcagContrastRatio([118, 118, 118], [255, 255, 255]);
      expect(midRatio).toBeGreaterThan(4.5);
      expect(midRatio).toBeLessThan(4.6);
      expect(apcaContrastLc([0, 0, 0], [255, 255, 255])).toBeGreaterThan(100);
      expect(apcaContrastLc([255, 255, 255], [0, 0, 0])).toBeLessThan(-100);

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
      expect(heOut.groundTruth.wcagContrastRatio).toBeGreaterThan(15);
      expect(heOut.groundTruth.apcaLc).toBeLessThan(-95);
      expect(heOut.groundTruth.hasEnclosedCavityHalo).toBe(false);
      expect(Math.abs(heOut.groundTruth.centroidOffsetY ?? 99)).toBeLessThan(0.5);

      const decoded = decodePng(heOut.png);
      expect(decoded.width).toBe(160);
      expect(decoded.height).toBe(64);
      expect(Buffer.compare(Buffer.from(decoded.data), Buffer.from(heOut.rgba))).toBe(0);

      const boxLeft = Math.floor((160 - 112) / 2);
      const boxTop = Math.floor((64 - 36) / 2);
      let intermediateCount = 0;
      for (let y = boxTop; y < boxTop + 18; y++) {
        for (let x = boxLeft; x < boxLeft + 18; x++) {
          const r = decoded.data[(y * 160 + x) * 4];
          if (r > 25 && r < 240) intermediateCount++;
        }
      }
      expect(intermediateCount).toBeGreaterThan(10);

      const descOut = renderControlPillPng({
        canvasWidth: 160,
        canvasHeight: 64,
        fill: [255, 255, 255, 1],
        template: 'gjpqy',
        textColor: [15, 23, 42, 1],
      });
      expect(descOut.groundTruth.hasEnclosedCavityHalo).toBe(true);
      expect(descOut.groundTruth.glyphs[0].hasDescender).toBe(true);
      expect(descOut.groundTruth.centroidOffsetY!).toBeGreaterThan(heOut.groundTruth.centroidOffsetY! + 0.5);

      for (const [template, expectHalo] of [
        ['xoe', true],
        ['cjk', true],
        ['12', false],
      ] as const) {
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
          {
            x: 0,
            y: 0,
            width: 120,
            height: 60,
            gradient: { angleDeg: 90, from: [15, 23, 42, 0.7], to: [15, 23, 42, 0.92] },
          },
        ],
        glareStickers: [
          {
            x: 4,
            y: 4,
            width: 14,
            height: 14,
            radii: 7,
            fill: [255, 255, 255, 1],
            glowColor: [255, 255, 255, 0.4],
            glowRadius: 3,
          },
        ],
        glyphs: [{ id: 'g', template: 'HE', x: 30, y: 18, width: 60, height: 24, color: [255, 255, 255, 1] }],
      });
      expect(noScrim.groundTruth.wcagContrastRatio!).toBeLessThan(1.5);
      expect(withScrim.groundTruth.wcagContrastRatio!).toBeGreaterThan(4.5);
      expect(withScrim.groundTruth.wcagContrastRatio!).toBeGreaterThan(
        noScrim.groundTruth.wcagContrastRatio! * 3,
      );
    });
  });

  describe('4. Strong Contracts & Determinism / Hostile Trap Toolkit', () => {
    it('expectFindingContract catches wrong subject, sign reversal, tolerance breach, and extra findings', () => {
      const sub = makeAtom('btn-save', 46, 40);
      const anc = makeAtom('btn-cancel', 40, 96);
      const finding: LayoutFinding = {
        id: 'F1',
        rule: 'x-rail-left-drift',
        axis: 'x',
        severity: 'warn',
        subject: sub,
        anchor: anc,
        deltaPx: 6,
        crossRegion: false,
        message: 'btn-save drifted +6px',
      };

      expectFindingContract([finding], {
        rule: 'x-rail-left-drift',
        subject: 'btn-save',
        anchor: 'btn-cancel',
        axis: 'x',
        severity: 'warn',
        signedDelta: 6,
        tolerance: 0.5,
      });

      expect(() =>
        expectFindingContract([finding], { rule: 'x-rail-left-drift', subject: 'btn-other', signedDelta: 6 }),
      ).toThrow(/subject mismatch/);

      expect(() =>
        expectFindingContract([finding], { rule: 'x-rail-left-drift', subject: 'btn-save', signedDelta: -6 }),
      ).toThrow(/sign mismatch/);

      expect(() =>
        expectFindingContract([finding, { ...finding, id: 'F2', subject: anc }], {
          rule: 'x-rail-left-drift',
          subject: 'btn-save',
          signedDelta: 6,
        }),
      ).toThrow(/unexpected extra finding/);
    });

    it('expectCleanWithExecutionProof rejects vacuous empty results, skipped optical checks, and truncation', () => {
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
        expectCleanWithExecutionProof(cleanResult, {
          expectedTargets: ['a1', 'a2'],
          requireOpticalExecuted: true,
        }),
      ).toThrow(/optical check did not execute/);

      const truncated = {
        ...cleanResult,
        coverage: {
          ...cleanResult.coverage!,
          geometry: { ...cleanResult.coverage!.geometry, truncated: true },
        },
      };
      expect(() => expectCleanWithExecutionProof(truncated, { expectedTargets: ['a1', 'a2'] })).toThrow(
        /truncated/,
      );
    });

    it('expectTierIsolation enforces strict L0 immutability across L1/L2/L3 extensions', () => {
      const atoms = [makeAtom('b1', 40, 40), makeAtom('b2', 46, 92)];
      const base = analyzeAtomsAndOptical({
        atoms,
        viewport: { width: 800, height: 600 },
        platform: 'web',
        unit: 'px',
      });
      const extended = analyzeAtomsAndOptical({
        atoms,
        viewport: { width: 800, height: 600 },
        platform: 'web',
        unit: 'px',
        analyzerOptions: { guidelines: 'auto', advisories: 'all' },
      });

      expectTierIsolation(base, extended, { requirePopulatedChannels: ['guidelines', 'advisories'] });

      const corrupted = {
        ...extended,
        metrics: { ...extended.metrics, gridScore: extended.metrics.gridScore - 1 },
      };
      expect(() => expectTierIsolation(base, corrupted)).toThrow(/gridScore changed/);
    });

    it('provides deterministic RNG, non-mutating shuffle, and isolated hostile traps', () => {
      const r1 = createDeterministicRng('caliper-seed-42');
      const r2 = createDeterministicRng('caliper-seed-42');
      expect(Array.from({ length: 8 }, () => r1.nextInt(1, 1000))).toEqual(
        Array.from({ length: 8 }, () => r2.nextInt(1, 1000)),
      );

      const src = [1, 2, 3, 4, 5, 6, 7, 8];
      expect(shuffleDeterministic(src, 99)).toEqual(shuffleDeterministic(src, 99));
      expect(src).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);

      const trapObj = withThrowingGetter({ ok: 1 }, 'boom', 'kaboom');
      expect(() => (trapObj as Record<string, unknown>).boom).toThrow(/kaboom/);
      expect(readOwnDataProp(trapObj as Record<string, unknown>, 'boom')).toBeUndefined();
      expect(readOwnDataProp(trapObj as Record<string, unknown>, 'ok')).toBe(1);

      const inheritedObj = withInheritedProp({ own: 'yes' }, 'evil', 'inherited');
      expect((inheritedObj as Record<string, unknown>).evil).toBe('inherited');
      expect(readOwnDataProp(inheritedObj as Record<string, unknown>, 'evil')).toBeUndefined();
      expect(({} as Record<string, unknown>).evil).toBeUndefined();

      const inheritedArr = withInheritedProp([10, 20], 'extra', 999);
      expect((inheritedArr as unknown as Record<string, unknown>).extra).toBe(999);
      expect(([] as unknown as Record<string, unknown>).extra).toBeUndefined();
    });
  });
});
