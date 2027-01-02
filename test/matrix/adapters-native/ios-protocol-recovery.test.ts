import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseIosAccessibilityTree } from '../../../src/adapters/ios/extract.js';
import { parseIosLayersWithRelations } from '../../../src/adapters/ios/layers.js';
import { loadIosDumpSnapshot } from '../../../src/adapters/ios/offline.js';
import { makeLogicalBoxRect } from '../../../src/adapters/native-bounds-evidence.js';
import { analyzeAtomsAndOptical } from '../../../src/core/pipeline.js';
import { encodePng } from '../../../src/core/png-codec.js';

describe('iOS protocol recovery: WDA JSON / WDA XML / idb parity, nested popover dedupe, hitRect vs visualRect, non-integer scaleFactor & Dynamic Type wrapped buttons', () => {
  it('aligns WDA JSON, WDA XML, and idb JSON array protocols field-for-field on the same scene', () => {
    const wdaJson = {
      value: {
        type: 'XCUIElementTypeApplication',
        name: 'ShopApp',
        bundleId: 'com.demo.shop',
        rect: { x: 0, y: 0, width: 393, height: 852 },
        children: [
          {
            type: 'XCUIElementTypeButton',
            name: 'btn_primary',
            label: 'Checkout',
            isVisible: true,
            isEnabled: true,
            rect: { x: 16, y: 120, width: 160, height: 44 },
          },
          {
            type: 'XCUIElementTypeTextField',
            name: 'input_promo',
            label: 'Promo Code',
            isVisible: true,
            isEnabled: true,
            rect: { x: 16, y: 180, width: 361, height: 44 },
          },
        ],
      },
    };

    const wdaXml = `
      <AppiumAUT>
        <XCUIElementTypeApplication type="XCUIElementTypeApplication" name="ShopApp" bundleId="com.demo.shop" x="0" y="0" width="393" height="852" visible="true" enabled="true">
          <XCUIElementTypeButton type="XCUIElementTypeButton" name="btn_primary" label="Checkout" x="16" y="120" width="160" height="44" visible="true" enabled="true" />
          <XCUIElementTypeTextField type="XCUIElementTypeTextField" name="input_promo" label="Promo Code" x="16" y="180" width="361" height="44" visible="true" enabled="true" />
        </XCUIElementTypeApplication>
      </AppiumAUT>
    `;

    const idbArray = [
      {
        type: 'Application',
        AXUniqueId: 'ShopApp',
        bundleId: 'com.demo.shop',
        frame: { x: 0, y: 0, width: 393, height: 852 },
        children: [
          {
            type: 'Button',
            AXUniqueId: 'btn_primary',
            AXLabel: 'Checkout',
            enabled: true,
            frame: { x: 16, y: 120, width: 160, height: 44 },
          },
          {
            type: 'TextField',
            AXUniqueId: 'input_promo',
            AXLabel: 'Promo Code',
            enabled: true,
            frame: { x: 16, y: 180, width: 361, height: 44 },
          },
        ],
      },
    ];

    const fromWdaJson = parseIosAccessibilityTree(wdaJson);
    const fromWdaXml = parseIosAccessibilityTree(wdaXml);
    const fromIdb = parseIosAccessibilityTree(idbArray);

    const project = (res: ReturnType<typeof parseIosAccessibilityTree>) =>
      res.atoms.map((a) => ({
        kind: a.kind,
        subKind: a.subKind,
        testId: a.testId,
        text: a.text,
        rect: a.rect,
      }));

    expect(fromWdaJson.viewport).toEqual({ width: 393, height: 852 });
    expect(fromWdaXml.viewport).toEqual({ width: 393, height: 852 });
    expect(fromIdb.viewport).toEqual({ width: 393, height: 852 });

    expect(project(fromWdaXml)).toEqual(project(fromWdaJson));
    expect(project(fromIdb)).toEqual(project(fromWdaJson));
    expect(fromWdaJson.atoms.length).toBe(2);
  });

  it('deduplicates co-extensive nested XCUIElementTypePopover structural shells into a single overlay layer', () => {
    const tree = {
      type: 'XCUIElementTypeApplication',
      rect: { x: 0, y: 0, width: 393, height: 852 },
      children: [
        {
          type: 'XCUIElementTypeButton',
          name: 'base_trigger',
          label: 'Options',
          rect: { x: 20, y: 100, width: 120, height: 44 },
        },
        {
          type: 'XCUIElementTypePopover',
          name: 'outer_pop',
          rect: { x: 20, y: 152, width: 220, height: 140 },
          children: [
            {
              type: 'XCUIElementTypePopover',
              name: 'inner_pop_shell',
              rect: { x: 21, y: 153, width: 218, height: 138 },
              children: [
                {
                  type: 'XCUIElementTypeButton',
                  name: 'pop_opt_1',
                  label: 'Duplicate',
                  rect: { x: 30, y: 164, width: 196, height: 44 },
                },
                {
                  type: 'XCUIElementTypeButton',
                  name: 'pop_opt_2',
                  label: 'Archive',
                  rect: { x: 30, y: 216, width: 196, height: 44 },
                },
              ],
            },
          ],
        },
      ],
    };

    const { layers } = parseIosLayersWithRelations(tree);
    expect(layers.length).toBe(2);
    expect(layers[0].layer.kind).toBe('base');
    expect(layers[0].atoms.map((a) => a.testId)).toEqual(['base_trigger']);
    expect(layers[1].layer.kind).toBe('popover');
    expect(layers[1].atoms.map((a) => a.testId)).toEqual(['pop_opt_1', 'pop_opt_2']);
  });

  it('separates 44x44pt hitRect wrapping a 28pt visual capsule and passes touch-target-too-small + inline-control-visual-height-range', () => {
    const tree = {
      type: 'XCUIElementTypeApplication',
      rect: { x: 0, y: 0, width: 393, height: 852 },
      children: [
        {
          type: 'XCUIElementTypeButton',
          name: 'compact_pill',
          label: 'Filter',
          rect: { x: 16, y: 140, width: 88, height: 44 },
          visualFrame: { x: 16, y: 148, width: 88, height: 28 },
          typography: { fontSize: 14, lineHeight: 18 },
        },
      ],
    };

    const parsed = parseIosAccessibilityTree(tree, {
      nativeMeasurements: {
        units: 'logical',
        elementBounds: [
          {
            match: { testId: 'compact_pill' },
            hitRect: makeLogicalBoxRect(16, 140, 104, 184),
            visualRect: makeLogicalBoxRect(16, 148, 104, 176),
            source: 'native-view',
          },
        ],
      },
    });

    const pill = parsed.atoms.find((a) => a.testId === 'compact_pill');
    expect(pill).toBeDefined();
    expect(pill!.hitRect?.height).toBe(44);
    expect(pill!.visualRect?.height).toBe(28);

    const analysis = analyzeAtomsAndOptical({
      atoms: parsed.atoms,
      viewport: parsed.viewport,
      platform: 'ios',
      scaleFactor: 3,
      typographySamples: parsed.typographySamples,
      checkPillOptical: false,
      analyzerOptions: { guidelines: 'ios-hig' },
    });

    // 44pt hitRect meets iOS 44x44pt touch target rule -> zero touch-target-too-small findings
    expect(analysis.findings.filter((f) => f.rule === 'touch-target-too-small')).toEqual([]);
    // 28pt visual capsule inside 44pt hit area -> zero inline-control-visual-height-range items
    const visualHeightItems = (analysis.guidelines?.items ?? []).filter(
      (i) => i.id === 'inline-control-visual-height-range',
    );
    expect(visualHeightItems).toEqual([]);
  });

  it('infers non-integer scaleFactor from PNG dimensions (Display Zoom / Plus scaling) and exempts Dynamic Type multiline buttons from single-line pill optical while keeping overlap detection', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'caliper-ios-scale-'));
    try {
      // Viewport 414x896pt with zoomed physical PNG 1125x2436 -> scaleFactor = round2(1125/414) = 2.72
      const tree = {
        type: 'XCUIElementTypeApplication',
        rect: { x: 0, y: 0, width: 414, height: 896 },
        children: [
          {
            type: 'XCUIElementTypeButton',
            name: 'dyn_type_multiline',
            label: 'Continue with your existing subscription plan now',
            rect: { x: 20, y: 120, width: 220, height: 92 },
            children: [
              {
                type: 'XCUIElementTypeStaticText',
                label: 'Continue with your existing subscription plan now',
                rect: { x: 32, y: 132, width: 196, height: 68 },
              },
            ],
          },
          {
            type: 'XCUIElementTypeButton',
            name: 'overlapping_peer',
            label: 'Overlap',
            rect: { x: 180, y: 170, width: 140, height: 44 },
          },
        ],
      };

      const treePath = join(dir, 'tree.json');
      const pngPath = join(dir, 'zoomed.png');
      writeFileSync(treePath, JSON.stringify(tree), 'utf8');
      // 1125 x 2436 PNG (fill white)
      const zoomedPng = encodePng({
        width: 1125,
        height: 2436,
        data: new Uint8ClampedArray(1125 * 2436 * 4).fill(255),
      });
      writeFileSync(pngPath, zoomedPng);

      const snapshot = await loadIosDumpSnapshot({ treePath, screenshotPath: pngPath });
      expect(snapshot.scaleFactor).toBe(2.72);

      const multilineBtn = snapshot.atoms.find((a) => a.testId === 'dyn_type_multiline');
      expect(multilineBtn).toBeDefined();
      // Dynamic Type wrapped button must be exempted from single-line pill centering (isPillCandidate !== true)
      expect(multilineBtn!.isPillCandidate).not.toBe(true);

      // Yet element-overlap between multilineBtn and overlapping_peer MUST still fire!
      const analysis = analyzeAtomsAndOptical({
        atoms: snapshot.atoms,
        viewport: snapshot.viewport,
        platform: 'ios',
        scaleFactor: snapshot.scaleFactor,
        checkPillOptical: false,
      });
      const overlap = analysis.findings.find((f) => f.rule === 'element-overlap');
      expect(overlap).toBeDefined();
      const involved = [overlap!.subject.testId, overlap!.anchor.testId].sort();
      expect(involved).toEqual(['dyn_type_multiline', 'overlapping_peer']);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
