import { existsSync, readFileSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseAndroidLayersFromXml } from '../../../src/adapters/android/layers.js';
import { parseIosLayersFromTree } from '../../../src/adapters/ios/layers.js';
import { scanMobileTarget } from '../../../src/adapters/mobile.js';
import { analyzeAtomsAndOptical } from '../../../src/core/pipeline.js';
import type { BoxRect } from '../../../src/core/types/bounds.js';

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

describe('Android & iOS multi-layer isolation & mobile multi-frame merging', () => {
  const ANDROID_MULTI_WINDOW_XML = `<?xml version='1.0' encoding='UTF-8' standalone='yes' ?>
<hierarchy rotation="0">
  <node index="0" class="android.widget.FrameLayout" package="com.demo.app" bounds="[0,0][1080,2400]" visible-to-user="true">
    <node index="0" class="android.widget.Button" text="城市选择" resource-id="com.demo.app:id/city_btn" clickable="true" bounds="[60,300][540,444]" visible-to-user="true" />
    <node index="1" class="android.widget.Button" text="底层按钮A" resource-id="com.demo.app:id/base_a" clickable="true" bounds="[60,480][540,624]" visible-to-user="true" />
    <node index="2" class="android.widget.Button" text="底层按钮B" resource-id="com.demo.app:id/base_b" clickable="true" bounds="[60,660][540,804]" visible-to-user="true" />
  </node>
  <node index="1" class="android.widget.PopupWindow$PopupDecorView" package="com.demo.app" content-desc="城市下拉列表" bounds="[60,456][540,900]" visible-to-user="true">
    <node index="0" class="android.widget.DropDownListView" bounds="[60,456][540,900]" visible-to-user="true">
      <node index="0" class="android.widget.CheckedTextView" text="北京" bounds="[72,468][528,600]" visible-to-user="true" />
      <node index="1" class="android.widget.CheckedTextView" text="上海" bounds="[72,612][528,744]" visible-to-user="true" />
      <node index="2" class="android.widget.CheckedTextView" text="深圳" bounds="[72,756][528,888]" visible-to-user="true" />
    </node>
  </node>
</hierarchy>`;

  const IOS_POPOVER_TREE = {
    type: 'XCUIElementTypeApplication',
    name: 'DemoApp',
    rect: { x: 0, y: 0, width: 393, height: 852 },
    children: [
      {
        type: 'XCUIElementTypeButton',
        name: 'triggerBtn',
        label: '筛选菜单',
        enabled: true,
        rect: { x: 24, y: 120, width: 160, height: 44 },
      },
      {
        type: 'XCUIElementTypeButton',
        name: 'baseUnderlyingBtn',
        label: '底层操作',
        enabled: true,
        rect: { x: 24, y: 180, width: 160, height: 44 },
      },
      {
        type: 'XCUIElementTypePopover',
        name: 'FilterPopover',
        label: '筛选浮层',
        rect: { x: 24, y: 170, width: 180, height: 160 },
        children: [
          {
            type: 'XCUIElementTypeMenuItem',
            name: 'opt1',
            label: '全部状态',
            rect: { x: 32, y: 178, width: 164, height: 44 },
          },
          {
            type: 'XCUIElementTypeMenuItem',
            name: 'opt2',
            label: '仅看异常',
            rect: { x: 32, y: 230, width: 164, height: 44 },
          },
        ],
      },
    ],
  };

  it('splits Android PopupWindow/DropDownListView into isolated layers with zero cross-layer element-overlap', () => {
    const layers = parseAndroidLayersFromXml(ANDROID_MULTI_WINDOW_XML, { density: 3 });
    expect(layers).toHaveLength(2);
    expect(layers[0].layer.kind).toBe('base');
    expect(layers[0].atoms.map((a) => a.text)).toEqual(['城市选择', '底层按钮A', '底层按钮B']);
    expect(layers[1].layer.kind).toBe('dropdown');
    expect(layers[1].layer.anchor).toBeDefined();
    expect(layers[1].layer.anchor!.surfaceRect).toBeDefined();
    expect(layers[1].atoms.map((a) => a.text)).toEqual(['北京', '上海', '深圳']);

    for (const l of layers) {
      const analysis = analyzeAtomsAndOptical({
        atoms: l.atoms,
        viewport: l.viewport,
        platform: 'android',
        unit: 'dp',
        layer: l.layer,
      });
      expect(analysis.findings.filter((f) => f.rule === 'element-overlap')).toHaveLength(0);
    }
  });

  it('splits iOS XCUIElementTypePopover/Menu into isolated layers with zero cross-layer element-overlap', () => {
    const layers = parseIosLayersFromTree(IOS_POPOVER_TREE);
    expect(layers).toHaveLength(2);
    expect(layers[0].layer.kind).toBe('base');
    expect(layers[0].atoms.map((a) => a.text)).toEqual(['筛选菜单', '底层操作']);
    expect(layers[1].layer.kind).toBe('popover');
    expect(layers[1].layer.anchor).toBeDefined();
    expect(layers[1].layer.anchor!.surfaceRect).toEqual(box(24, 170, 180, 160));
    expect(layers[1].atoms.map((a) => a.text)).toEqual(['全部状态', '仅看异常']);

    for (const l of layers) {
      const analysis = analyzeAtomsAndOptical({
        atoms: l.atoms,
        viewport: l.viewport,
        platform: 'ios',
        unit: 'pt',
        layer: l.layer,
      });
      expect(analysis.findings.filter((f) => f.rule === 'element-overlap')).toHaveLength(0);
    }
  });

  it('supports scanMobileTarget splitDetectedLayers and extraLayers merged into one report', async () => {
    const tmp = await mkdtemp(resolve(tmpdir(), 'lrp-mobile-layers-'));
    try {
      const basePath = resolve(tmp, 'base.xml');
      const popupPath = resolve(tmp, 'popup.xml');
      const outDir = resolve(tmp, 'out');
      await writeFile(basePath, ANDROID_MULTI_WINDOW_XML, 'utf8');
      await writeFile(
        popupPath,
        `<?xml version='1.0' encoding='UTF-8' standalone='yes' ?>
<hierarchy rotation="0">
  <node index="0" class="android.widget.PopupWindow$PopupDecorView" package="com.demo.app" bounds="[78,456][558,900]" visible-to-user="true">
    <node index="0" class="android.widget.CheckedTextView" text="杭州" bounds="[90,468][546,600]" visible-to-user="true" />
  </node>
</hierarchy>`,
        'utf8',
      );

      const { results, reportHtmlPath } = await scanMobileTarget({
        platform: 'android',
        treePath: basePath,
        density: 3,
        outDir,
        splitDetectedLayers: true,
        extraLayers: [
          {
            treePath: popupPath,
            label: '离线城市下拉',
            kind: 'dropdown',
            triggerRect: box(20, 100, 160, 48),
          },
        ],
      });

      expect(results).toHaveLength(3);
      expect(results[0].layer).toBeDefined();
      expect(results[0].layer!.kind).toBe('base');
      expect(results[1].layer).toBeDefined();
      expect(results[1].layer!.kind).toBe('dropdown');
      expect(results[2].layer).toBeDefined();
      expect(results[2].layer!.kind).toBe('dropdown');
      expect(results[2].analysis.findings.map((f) => f.rule)).toContain('popover-anchor-misalign');
      expect(reportHtmlPath).toBeDefined();
      expect(existsSync(reportHtmlPath!)).toBe(true);
      const html = readFileSync(reportHtmlPath!, 'utf8');
      expect(html).toContain('离线城市下拉');
    } finally {
      await rm(tmp, { recursive: true, force: true });
    }
  });

  it('splits nested Android & iOS overlays into 3 disjoint layers (base + outer + inner) with zero duplicate atoms', () => {
    const ANDROID_NESTED_XML = `<?xml version='1.0' encoding='UTF-8' ?>
<hierarchy rotation="0">
  <node index="0" class="android.widget.FrameLayout" package="com.demo.app" bounds="[0,0][1080,2400]" visible-to-user="true">
    <node index="0" class="android.widget.Button" text="主页按钮" bounds="[60,300][420,444]" visible-to-user="true" clickable="true" />
    <node index="1" class="androidx.appcompat.app.AlertDialog" content-desc="外层弹窗" bounds="[90,480][990,1800]" visible-to-user="true">
      <node index="0" class="android.widget.Button" text="弹窗按钮" bounds="[150,540][510,684]" visible-to-user="true" clickable="true" />
      <node index="1" class="android.widget.DropDownListView" content-desc="内层下拉" bounds="[150,720][690,1140]" visible-to-user="true">
        <node index="0" class="android.widget.CheckedTextView" text="内层选项一" bounds="[162,732][678,864]" visible-to-user="true" />
        <node index="1" class="android.widget.CheckedTextView" text="内层选项二" bounds="[162,876][678,1008]" visible-to-user="true" />
      </node>
    </node>
  </node>
</hierarchy>`;

    const androidLayers = parseAndroidLayersFromXml(ANDROID_NESTED_XML, { density: 3 });
    expect(androidLayers).toHaveLength(3);
    expect(androidLayers.map((l) => l.layer.kind)).toEqual(['base', 'dialog', 'dropdown']);
    expect(androidLayers[0].atoms.map((a) => a.text)).toEqual(['主页按钮']);
    expect(androidLayers[1].atoms.map((a) => a.text)).toEqual(['弹窗按钮']);
    expect(androidLayers[2].atoms.map((a) => a.text)).toEqual(['内层选项一', '内层选项二']);

    const IOS_NESTED_TREE = {
      type: 'XCUIElementTypeApplication',
      name: 'DemoApp',
      rect: { x: 0, y: 0, width: 393, height: 852 },
      children: [
        {
          type: 'XCUIElementTypeButton',
          name: 'baseBtn',
          label: '主页按钮',
          enabled: true,
          rect: { x: 20, y: 120, width: 140, height: 44 },
        },
        {
          type: 'XCUIElementTypeSheet',
          name: 'OuterSheet',
          label: '外层底部抽屉',
          rect: { x: 0, y: 360, width: 393, height: 492 },
          children: [
            {
              type: 'XCUIElementTypeButton',
              name: 'sheetBtn',
              label: '抽屉内按钮',
              enabled: true,
              rect: { x: 24, y: 400, width: 160, height: 44 },
            },
            {
              type: 'XCUIElementTypeMenu',
              name: 'InnerMenu',
              label: '内层菜单',
              rect: { x: 24, y: 452, width: 180, height: 120 },
              children: [
                {
                  type: 'XCUIElementTypeMenuItem',
                  name: 'inner1',
                  label: '子项A',
                  rect: { x: 32, y: 460, width: 164, height: 44 },
                },
                {
                  type: 'XCUIElementTypeMenuItem',
                  name: 'inner2',
                  label: '子项B',
                  rect: { x: 32, y: 512, width: 164, height: 44 },
                },
              ],
            },
          ],
        },
      ],
    };

    const iosLayers = parseIosLayersFromTree(IOS_NESTED_TREE);
    expect(iosLayers).toHaveLength(3);
    expect(iosLayers.map((l) => l.layer.kind)).toEqual(['base', 'sheet', 'menu']);
    expect(iosLayers[0].atoms.map((a) => a.text)).toEqual(['主页按钮']);
    expect(iosLayers[1].atoms.map((a) => a.text)).toEqual(['抽屉内按钮']);
    expect(iosLayers[2].atoms.map((a) => a.text)).toEqual(['子项A', '子项B']);
  });

  it('prevents overflowing native Android/iOS overlay windows from inflating viewport and catches popover-viewport-overflow', () => {
    const ANDROID_OVERFLOW_XML = `<?xml version='1.0' encoding='UTF-8' ?>
<hierarchy rotation="0">
  <node index="0" class="android.widget.FrameLayout" package="com.demo.app" bounds="[0,0][1080,2400]" visible-to-user="true">
    <node index="0" class="android.widget.Button" text="主页按钮" bounds="[60,300][420,444]" visible-to-user="true" clickable="true" />
  </node>
  <node index="1" class="android.widget.PopupWindow$PopupDecorView" package="com.demo.app" content-desc="越界弹窗" bounds="[60,2100][540,2520]" visible-to-user="true">
    <node index="0" class="android.widget.CheckedTextView" text="底部选项" bounds="[72,2120][528,2252]" visible-to-user="true" />
  </node>
</hierarchy>`;

    const androidLayers = parseAndroidLayersFromXml(ANDROID_OVERFLOW_XML, { density: 3 });
    expect(androidLayers).toHaveLength(2);
    expect(androidLayers[1].viewport).toEqual({ width: 360, height: 800 });
    const androidPopupAnalysis = analyzeAtomsAndOptical({
      atoms: androidLayers[1].atoms,
      viewport: androidLayers[1].viewport,
      platform: 'android',
      unit: 'dp',
      layer: androidLayers[1].layer,
    });
    const androidOverflow = androidPopupAnalysis.findings.find(
      (f) => f.rule === 'popover-viewport-overflow',
    );
    expect(androidOverflow).toBeDefined();
    expect(androidOverflow!.spacingMetrics).toBeDefined();
    expect(androidOverflow!.spacingMetrics!.direction).toBe('bottom');
    expect(androidOverflow!.deltaPx).toBe(40);

    const IOS_OVERFLOW_TREE = [
      {
        type: 'XCUIElementTypeApplication',
        name: 'DemoApp',
        rect: { x: 0, y: 0, width: 393, height: 852 },
        children: [
          {
            type: 'XCUIElementTypeButton',
            name: 'baseBtn',
            label: '主页按钮',
            enabled: true,
            rect: { x: 20, y: 120, width: 140, height: 44 },
          },
        ],
      },
      {
        type: 'XCUIElementTypePopover',
        name: 'OverflowPopover',
        label: '越界浮层',
        rect: { x: 260, y: 740, width: 180, height: 160 },
        children: [
          {
            type: 'XCUIElementTypeMenuItem',
            name: 'm1',
            label: '菜单项',
            rect: { x: 268, y: 748, width: 120, height: 44 },
          },
        ],
      },
    ];

    const iosLayers = parseIosLayersFromTree(IOS_OVERFLOW_TREE);
    expect(iosLayers).toHaveLength(2);
    expect(iosLayers[1].viewport).toEqual({ width: 393, height: 852 });
    const iosPopupAnalysis = analyzeAtomsAndOptical({
      atoms: iosLayers[1].atoms,
      viewport: iosLayers[1].viewport,
      platform: 'ios',
      unit: 'pt',
      layer: iosLayers[1].layer,
    });
    const iosOverflow = iosPopupAnalysis.findings.find(
      (f) => f.rule === 'popover-viewport-overflow',
    );
    expect(iosOverflow).toBeDefined();
    expect(iosOverflow!.deltaPx).toBe(48);
  });
});
