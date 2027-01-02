import { readFileSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  analyzeAtomsAndOptical,
  parseAndroidLayersFromXml,
  parseAndroidUiAutomatorXml,
  parseIosAccessibilityTree,
  parseIosLayersFromTree,
  scanMobileTarget,
} from '../../../src/index.js';
import type { BoxRect } from '../../../src/index.js';
import {
  box,
  expectExactFindings,
  fixturesDir,
  readFixture,
  shiftIosSubtree,
  shiftXmlBoundsList,
  type ExpectedFinding,
} from './_helpers.js';

describe('4. RTL, CJK+EN long text, and large font', () => {
  it('Android validates right-aligned RTL rails and left-edge menu overflow with bilingual 60 dp controls', () => {
    const density = 3;
    const xml = readFixture('rtl-long-text-large-font.android.xml');
    const [base, menu] = parseAndroidLayersFromXml(xml, { density });

    expect(base.atoms.filter(a => a.inNavContainer).map(a => a.text)).toEqual([
      'إعدادات الحساب — 账户安全',
      'رجوع',
    ]);
    expect(menu.layer.kind).toBe('menu');
    expect(menu.layer.anchor).toBeDefined();
    expect(menu.layer.anchor!.surfaceRect).toEqual(box(16, 402, 160, 108));

    const cleanBase = analyzeAtomsAndOptical({ ...base, platform: 'android' });
    const cleanMenu = analyzeAtomsAndOptical({ ...menu, platform: 'android' });
    expectExactFindings(cleanBase.findings, []);
    expectExactFindings(cleanMenu.findings, []);

    const driftXml = shiftXmlBoundsList(xml, ['[168,588][1032,768]'], -18, 0);
    const [driftBase] = parseAndroidLayersFromXml(driftXml, { density });
    const driftRes = analyzeAtomsAndOptical({ ...driftBase, platform: 'android' });
    expectExactFindings(driftRes.findings, [
      {
        rule: 'x-rail-right-drift',
        axis: 'x',
        subject: { text: '导出中文与英文混合报表 Export Bilingual Report' },
        anchor: { text: 'رجوع' },
        deltaPx: -6,
      },
    ]);

    const overflowXml = shiftXmlBoundsList(
      xml,
      ['[48,1206][528,1530]', '[60,1224][516,1368]', '[60,1380][516,1524]'],
      -78,
      0,
    );
    const [, overflowMenu] = parseAndroidLayersFromXml(overflowXml, { density });
    expect(overflowMenu.layer.anchor).toBeDefined();
    expect(overflowMenu.layer.anchor!.surfaceRect).toEqual(box(-10, 402, 160, 108));
    expect(overflowMenu.atoms.map(a => a.rect.left)).toEqual([-6, -6]);
    const overflowRes = analyzeAtomsAndOptical({ ...overflowMenu, platform: 'android' });
    expectExactFindings(overflowRes.findings, [
      {
        rule: 'popover-viewport-overflow',
        axis: 'spacing',
        deltaPx: 10,
        spacingMetrics: { direction: 'left', unit: 'dp', measuredPx: 10 },
      },
    ]);
  });

  it('iOS validates right-aligned RTL rails and left-edge menu overflow with bilingual 60 pt controls', () => {
    const raw = readFixture('rtl-long-text-large-font.ios.wda.json');
    const [base, menu] = parseIosLayersFromTree(raw);

    expect(base.atoms.filter(a => a.inNavContainer).map(a => a.text)).toEqual([
      'إعدادات الحساب — 账户安全',
      'رجوع',
    ]);
    expect(menu.layer.kind).toBe('menu');
    expect(menu.layer.anchor).toBeDefined();
    expect(menu.layer.anchor!.surfaceRect).toEqual(box(16, 406, 160, 108));

    const cleanBase = analyzeAtomsAndOptical({ ...base, platform: 'ios' });
    const cleanMenu = analyzeAtomsAndOptical({ ...menu, platform: 'ios' });
    expectExactFindings(cleanBase.findings, []);
    expectExactFindings(cleanMenu.findings, []);

    const driftTree = JSON.parse(raw);
    shiftIosSubtree(driftTree.value.children[2], -6, 0);
    const [driftBase] = parseIosLayersFromTree(driftTree);
    const driftRes = analyzeAtomsAndOptical({ ...driftBase, platform: 'ios' });
    expectExactFindings(driftRes.findings, [
      {
        rule: 'x-rail-right-drift',
        axis: 'x',
        subject: { text: '导出中文与英文混合报表 Export Bilingual Report' },
        anchor: { text: 'رجوع' },
        deltaPx: -6,
      },
    ]);

    const overflowTree = JSON.parse(raw);
    shiftIosSubtree(overflowTree.value.children[5], -26, 0);
    const [, overflowMenu] = parseIosLayersFromTree(overflowTree);
    expect(overflowMenu.layer.anchor).toBeDefined();
    expect(overflowMenu.layer.anchor!.surfaceRect).toEqual(box(-10, 406, 160, 108));
    expect(overflowMenu.atoms.map(a => a.rect.left)).toEqual([-6, -6]);
    const overflowRes = analyzeAtomsAndOptical({ ...overflowMenu, platform: 'ios' });
    expectExactFindings(overflowRes.findings, [
      {
        rule: 'popover-viewport-overflow',
        axis: 'spacing',
        deltaPx: 10,
        spacingMetrics: { direction: 'left', unit: 'pt', measuredPx: 10 },
      },
    ]);
  });
});

describe('5. Scroll recycling and duplicate offline frames', () => {
  it('Android prunes off-screen rows, caps RecyclerView sampling, keeps duplicate resource-ids, and replays duplicate frames cleanly', async () => {
    const density = 2;
    const treePath = join(fixturesDir, 'scroll-recycled-list.android.xml');
    const xml = readFileSync(treePath, 'utf8');
    const parsed = parseAndroidUiAutomatorXml(xml, { density });

    expect(parsed.stats.virtualItemsSampled).toBe(19);
    expect(parsed.stats.prunedSubtrees).toBeGreaterThanOrEqual(5);
    expect(parsed.atoms).toHaveLength(19);
    expect(new Set(parsed.atoms.map(a => a.id)).size).toBe(19);
    expect(new Set(parsed.atoms.map(a => a.regionId)).size).toBe(19);
    expect(parsed.atoms.every(a => a.testId === 'sample:id/row_btn')).toBe(true);

    const { results: [frameA, frameB] } = await scanMobileTarget({
      platform: 'android',
      treePath,
      density,
      extraLayers: [{ treePath, kind: 'tab-panel', label: 'duplicate-frame' }],
    });
    expect(frameA.layer).toBeDefined();
    expect(frameA.layer!.kind).toBe('base');
    expect(frameB.layer).toBeDefined();
    expect(frameB.layer!.label).toBe('duplicate-frame');
    expect(frameB.layer!.kind).toBe('tab-panel');
    expect(frameB.analysis.decisions.map(d => d.rect)).toEqual(frameA.analysis.decisions.map(d => d.rect));
    expectExactFindings(frameA.analysis.findings, []);
    expectExactFindings(frameB.analysis.findings, []);

    const faultXml = xml.replaceAll('[32,320][1048,416]', '[32,292][1048,388]');
    const fault = analyzeAtomsAndOptical({
      ...parseAndroidUiAutomatorXml(faultXml, { density }),
      platform: 'android',
    });
    expectExactFindings(fault.findings, [
      {
        rule: 'element-overlap',
        axis: 'spacing',
        anchor: { text: 'Row 2' },
        subject: { text: 'Row 3' },
        deltaPx: 6,
        spacingMetrics: { unit: 'dp', highlightRect: { top: 146, height: 6 } },
      },
    ]);
  });

  it('iOS prunes off-screen cells, caps CollectionView sampling, keeps duplicate AXUniqueIds, and replays duplicate frames cleanly', async () => {
    const treePath = join(fixturesDir, 'scroll-recycled-list.ios.idb.json');
    const raw = readFileSync(treePath, 'utf8');
    const parsed = parseIosAccessibilityTree(raw);

    expect(parsed.stats.virtualItemsSampled).toBe(19);
    expect(parsed.stats.prunedSubtrees).toBeGreaterThanOrEqual(5);
    expect(parsed.atoms).toHaveLength(19);
    expect(new Set(parsed.atoms.map(a => a.id)).size).toBe(19);
    expect(new Set(parsed.atoms.map(a => a.regionId)).size).toBe(19);
    expect(parsed.atoms.every(a => a.testId === 'row_btn')).toBe(true);

    const { results: [frameA, frameB] } = await scanMobileTarget({
      platform: 'ios',
      treePath,
      scaleFactor: 3,
      extraLayers: [{ treePath, kind: 'tab-panel', label: 'duplicate-frame' }],
    });
    expect(frameA.layer).toBeDefined();
    expect(frameA.layer!.kind).toBe('base');
    expect(frameB.layer).toBeDefined();
    expect(frameB.layer!.label).toBe('duplicate-frame');
    expect(frameB.layer!.kind).toBe('tab-panel');
    expect(frameB.analysis.decisions.map(d => d.rect)).toEqual(frameA.analysis.decisions.map(d => d.rect));
    expectExactFindings(frameA.analysis.findings, []);
    expectExactFindings(frameB.analysis.findings, []);

    const faultTree = JSON.parse(raw);
    shiftIosSubtree(faultTree[0].children[0].children[3], 0, -14);
    const fault = analyzeAtomsAndOptical({
      ...parseIosAccessibilityTree(faultTree),
      platform: 'ios',
    });
    expectExactFindings(fault.findings, [
      {
        rule: 'element-overlap',
        axis: 'spacing',
        anchor: { text: 'Row 2' },
        subject: { text: 'Row 3' },
        deltaPx: 6,
        spacingMetrics: { unit: 'pt', highlightRect: { top: 146, height: 6 } },
      },
    ]);
  });
});

describe('6. Soft keyboard pruning and nested/anchored overlays', () => {
  it('Android prunes IME keyboard window, isolates Sheet > PopupMenu layers, and validates anchored popover faults', async () => {
    const density = 3;
    const xml = readFixture('keyboard-and-overlays.android.xml');
    const layers = parseAndroidLayersFromXml(xml, { density });

    expect(layers.map(l => l.layer.kind)).toEqual(['base', 'sheet', 'menu']);
    expect(layers.map(l => l.atoms.map(a => a.text))).toEqual([
      ['Message', 'Send'],
      ['Attach Photo'],
      ['Camera', 'Gallery'],
    ]);
    for (const layer of layers) {
      const res = analyzeAtomsAndOptical({ ...layer, platform: 'android' });
      expectExactFindings(res.findings, []);
    }

    const dir = await mkdtemp(join(tmpdir(), 'caliper-android-overlay-'));
    try {
      const basePath = join(dir, 'base.xml');
      const cleanMenuPath = join(dir, 'menu-clean.xml');
      const driftMenuPath = join(dir, 'menu-drift.xml');
      const overlapMenuPath = join(dir, 'menu-overlap.xml');
      const overflowMenuPath = join(dir, 'menu-overflow.xml');

      await writeFile(basePath, `<hierarchy><node class="android.widget.FrameLayout" bounds="[0,0][1080,2400]">
        <node class="android.widget.Button" text="Trigger" clickable="true" bounds="[48,552][336,696]"/>
      </node></hierarchy>`);
      const makeMenu = (leftDp: number, topDp: number, widthDp: number, heightDp: number) =>
        `<hierarchy><node class="android.widget.FrameLayout" bounds="[0,0][1080,2400]">
          <node class="android.widget.PopupMenu" bounds="[${leftDp * 3},${topDp * 3},${(leftDp + widthDp) * 3},${(topDp + heightDp) * 3}]">
            <node class="android.widget.Button" text="Item" clickable="true" bounds="[${(leftDp + 4) * 3},${(topDp + 4) * 3},${(leftDp + widthDp - 4) * 3},${(topDp + 52) * 3}]"/>
          </node></node></hierarchy>`.replace(/\[(-?\d+),(-?\d+),(-?\d+),(-?\d+)\]/g, '[$1,$2][$3,$4]');

      await writeFile(cleanMenuPath, makeMenu(16, 238, 160, 120));
      await writeFile(driftMenuPath, makeMenu(21, 238, 160, 120));
      await writeFile(overlapMenuPath, makeMenu(16, 224, 160, 120));
      await writeFile(overflowMenuPath, makeMenu(16, 694, 160, 120));

      const triggerRect = box(16, 184, 96, 48);
      const { results } = await scanMobileTarget({
        platform: 'android',
        treePath: basePath,
        density,
        extraLayers: [
          { treePath: cleanMenuPath, kind: 'menu', label: 'clean', triggerRect },
          { treePath: driftMenuPath, kind: 'menu', label: 'drift', triggerRect },
          { treePath: overlapMenuPath, kind: 'menu', label: 'overlap', triggerRect },
          { treePath: overflowMenuPath, kind: 'menu', label: 'overflow', triggerRect },
        ],
      });

      expect(results).toHaveLength(5);
      expect(results[0].layer).toBeDefined();
      expect(results[0].layer!.kind).toBe('base');
      expectExactFindings(results[0].analysis.findings, []);
      expect(results.slice(1).map(r => r.layer?.label)).toEqual(['clean', 'drift', 'overlap', 'overflow']);

      const byLabel = new Map(results.slice(1).map(r => [r.layer?.label, r]));
      const expectedOverlays: readonly {
        label: string;
        surfaceRect: BoxRect;
        findings: readonly ExpectedFinding[];
      }[] = [
        { label: 'clean', surfaceRect: box(16, 238, 160, 120), findings: [] },
        { label: 'drift', surfaceRect: box(21, 238, 160, 120), findings: [{ rule: 'popover-anchor-misalign', axis: 'x', deltaPx: 5 }] },
        {
          label: 'overlap',
          surfaceRect: box(16, 224, 160, 120),
          findings: [{ rule: 'popover-anchor-gap', axis: 'spacing', deltaPx: 8, spacingMetrics: { kind: 'overlap', direction: 'vertical', unit: 'dp' } }],
        },
        {
          label: 'overflow',
          surfaceRect: box(16, 694, 160, 120),
          findings: [{ rule: 'popover-viewport-overflow', axis: 'spacing', deltaPx: 14, spacingMetrics: { direction: 'bottom', unit: 'dp' } }],
        },
      ];

      for (const spec of expectedOverlays) {
        const res = byLabel.get(spec.label);
        expect(res).toBeDefined();
        expect(res!.layer).toBeDefined();
        expect(res!.layer!.kind).toBe('menu');
        expect(res!.layer!.label).toBe(spec.label);
        expect(res!.layer!.anchor).toBeDefined();
        expect(res!.layer!.anchor!.triggerRect).toEqual(triggerRect);
        expect(res!.layer!.anchor!.surfaceRect).toEqual(spec.surfaceRect);
        expectExactFindings(res!.analysis.findings, spec.findings);
      }
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('iOS prunes Keyboard, deduplicates structural Popover wrapper, isolates Sheet > Popover, and validates anchored faults', async () => {
    const raw = readFixture('keyboard-and-overlays.ios.wda.json');
    const layers = parseIosLayersFromTree(raw);

    expect(layers.map(l => l.layer.kind)).toEqual(['base', 'sheet', 'popover']);
    expect(layers.map(l => l.atoms.map(a => a.text))).toEqual([
      ['Message', 'Send'],
      ['Attach Photo'],
      ['Camera', 'Gallery'],
    ]);
    for (const layer of layers) {
      const res = analyzeAtomsAndOptical({ ...layer, platform: 'ios' });
      expectExactFindings(res.findings, []);
    }

    const dir = await mkdtemp(join(tmpdir(), 'caliper-ios-overlay-'));
    try {
      const basePath = join(dir, 'base.json');
      const cleanMenuPath = join(dir, 'menu-clean.json');
      const driftMenuPath = join(dir, 'menu-drift.json');
      const overlapMenuPath = join(dir, 'menu-overlap.json');
      const overflowMenuPath = join(dir, 'menu-overflow.json');

      await writeFile(basePath, JSON.stringify({
        value: {
          type: 'Window', rect: { x: 0, y: 0, width: 393, height: 852 },
          children: [{ type: 'Button', label: 'Trigger', rect: { x: 16, y: 184, width: 96, height: 48 } }],
        },
      }));
      const makeMenu = (x: number, y: number, w: number, h: number) => JSON.stringify({
        value: {
          type: 'Window', rect: { x: 0, y: 0, width: 393, height: 852 },
          children: [{
            type: 'Menu', label: 'Menu', rect: { x, y, width: w, height: h },
            children: [{ type: 'MenuItem', label: 'Item', rect: { x: x + 4, y: y + 4, width: w - 8, height: 48 } }],
          }],
        },
      });

      await writeFile(cleanMenuPath, makeMenu(16, 238, 160, 120));
      await writeFile(driftMenuPath, makeMenu(21, 238, 160, 120));
      await writeFile(overlapMenuPath, makeMenu(16, 224, 160, 120));
      await writeFile(overflowMenuPath, makeMenu(16, 746, 160, 120));

      const triggerRect = box(16, 184, 96, 48);
      const { results } = await scanMobileTarget({
        platform: 'ios',
        treePath: basePath,
        scaleFactor: 3,
        extraLayers: [
          { treePath: cleanMenuPath, kind: 'menu', label: 'clean', triggerRect },
          { treePath: driftMenuPath, kind: 'menu', label: 'drift', triggerRect },
          { treePath: overlapMenuPath, kind: 'menu', label: 'overlap', triggerRect },
          { treePath: overflowMenuPath, kind: 'menu', label: 'overflow', triggerRect },
        ],
      });

      expect(results).toHaveLength(5);
      expect(results[0].layer).toBeDefined();
      expect(results[0].layer!.kind).toBe('base');
      expectExactFindings(results[0].analysis.findings, []);
      expect(results.slice(1).map(r => r.layer?.label)).toEqual(['clean', 'drift', 'overlap', 'overflow']);

      const byLabel = new Map(results.slice(1).map(r => [r.layer?.label, r]));
      const expectedOverlays: readonly {
        label: string;
        surfaceRect: BoxRect;
        findings: readonly ExpectedFinding[];
      }[] = [
        { label: 'clean', surfaceRect: box(16, 238, 160, 120), findings: [] },
        { label: 'drift', surfaceRect: box(21, 238, 160, 120), findings: [{ rule: 'popover-anchor-misalign', axis: 'x', deltaPx: 5 }] },
        {
          label: 'overlap',
          surfaceRect: box(16, 224, 160, 120),
          findings: [{ rule: 'popover-anchor-gap', axis: 'spacing', deltaPx: 8, spacingMetrics: { kind: 'overlap', direction: 'vertical', unit: 'pt' } }],
        },
        {
          label: 'overflow',
          surfaceRect: box(16, 746, 160, 120),
          findings: [{ rule: 'popover-viewport-overflow', axis: 'spacing', deltaPx: 14, spacingMetrics: { direction: 'bottom', unit: 'pt' } }],
        },
      ];

      for (const spec of expectedOverlays) {
        const res = byLabel.get(spec.label);
        expect(res).toBeDefined();
        expect(res!.layer).toBeDefined();
        expect(res!.layer!.kind).toBe('menu');
        expect(res!.layer!.label).toBe(spec.label);
        expect(res!.layer!.anchor).toBeDefined();
        expect(res!.layer!.anchor!.triggerRect).toEqual(triggerRect);
        expect(res!.layer!.anchor!.surfaceRect).toEqual(spec.surfaceRect);
        expectExactFindings(res!.analysis.findings, spec.findings);
      }
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
