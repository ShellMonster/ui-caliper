import { describe, expect, it } from 'vitest';
import { parseIosLayersFromTree } from '../../../src/adapters/ios/layers.js';
import { analyzeLayerAnchorRules } from '../../../src/core/layer-rules.js';
import type { LayerKind } from '../../../src/core/types/base.js';
import type { BoxRect } from '../../../src/core/types/bounds.js';
import type { LayerMeta } from '../../../src/core/types/scope.js';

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

function makeLayer(
  kind: LayerKind,
  surfaceRect: BoxRect,
  triggerRect?: BoxRect,
  label = '城市选择',
): LayerMeta {
  return {
    id: 'layer-1',
    kind,
    label,
    index: 1,
    anchor: {
      surfaceRect,
      triggerRect,
      triggerLabel: '触发按钮',
      triggerSelector: '#trigger',
    },
  };
}

describe('Native structural wrappers & composite Select shell anchor regressions', () => {
  it('skips same-frame structural iOS Popover wrappers while still splitting genuine smaller nested popovers', () => {
    const IOS_STRUCTURAL_WRAPPER_TREE = {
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
          type: 'XCUIElementTypePopover',
          name: 'OuterPopover',
          label: '外层浮层',
          rect: { x: 24, y: 180, width: 240, height: 220 },
          children: [
            {
              type: 'XCUIElementTypePopover',
              name: 'InnerWrapperPopover',
              label: '结构壳浮层',
              rect: { x: 26, y: 182, width: 236, height: 216 },
              children: [
                {
                  type: 'XCUIElementTypeButton',
                  name: 'outerOpt',
                  label: '外层选项',
                  enabled: true,
                  rect: { x: 36, y: 196, width: 160, height: 44 },
                },
              ],
            },
          ],
        },
      ],
    };

    const twoLayers = parseIosLayersFromTree(IOS_STRUCTURAL_WRAPPER_TREE);
    expect(twoLayers).toHaveLength(2);
    expect(twoLayers.map((l) => l.layer.kind)).toEqual(['base', 'popover']);
    expect(twoLayers[0].atoms.map((a) => a.text)).toEqual(['主页按钮']);
    expect(twoLayers[1].atoms.map((a) => a.text)).toEqual(['外层选项']);

    const IOS_WRAPPER_PLUS_REAL_NESTED = {
      ...IOS_STRUCTURAL_WRAPPER_TREE,
      children: [
        IOS_STRUCTURAL_WRAPPER_TREE.children[0],
        {
          type: 'XCUIElementTypePopover',
          name: 'OuterPopover',
          label: '外层浮层',
          rect: { x: 24, y: 180, width: 240, height: 260 },
          children: [
            {
              type: 'XCUIElementTypePopover',
              name: 'InnerWrapperPopover',
              label: '结构壳浮层',
              rect: { x: 24, y: 180, width: 240, height: 260 },
              children: [
                {
                  type: 'XCUIElementTypeButton',
                  name: 'outerOpt',
                  label: '外层选项',
                  enabled: true,
                  rect: { x: 36, y: 196, width: 160, height: 44 },
                },
                {
                  type: 'XCUIElementTypePopover',
                  name: 'RealNestedPopover',
                  label: '真正内层浮层',
                  rect: { x: 60, y: 260, width: 160, height: 120 },
                  children: [
                    {
                      type: 'XCUIElementTypeMenuItem',
                      name: 'nestedItem',
                      label: '内层子项',
                      rect: { x: 68, y: 272, width: 144, height: 44 },
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
    };

    const threeLayers = parseIosLayersFromTree(IOS_WRAPPER_PLUS_REAL_NESTED);
    expect(threeLayers).toHaveLength(3);
    expect(threeLayers.map((l) => l.layer.label)).toEqual(['主页面', '外层浮层', '真正内层浮层']);
    expect(threeLayers[0].atoms.map((a) => a.text)).toEqual(['主页按钮']);
    expect(threeLayers[1].atoms.map((a) => a.text)).toEqual(['外层选项']);
    expect(threeLayers[2].atoms.map((a) => a.text)).toEqual(['内层子项']);
  });

  it('W1.1 regression: composite Combobox outer shell triggerRect produces 0 popover-anchor-misalign while genuine 5px drift still flags', () => {
    const vp = { width: 1280, height: 800 };
    const outerShellTrigger = box(200, 100, 160, 32);
    const alignedDropdown = box(200, 136, 160, 180);
    expect(
      analyzeLayerAnchorRules(makeLayer('dropdown', alignedDropdown, outerShellTrigger, '状态选择'), vp, 'px')
        .findings,
    ).toHaveLength(0);

    const driftedDropdown = box(205, 136, 160, 180);
    const driftRes = analyzeLayerAnchorRules(
      makeLayer('dropdown', driftedDropdown, outerShellTrigger, '状态选择'),
      vp,
      'px',
    );
    expect(driftRes.findings).toHaveLength(1);
    expect(driftRes.findings[0].rule).toBe('popover-anchor-misalign');
    expect(driftRes.findings[0].deltaPx).toBe(5);
  });

  it('H1 regression: wide (>520px) 3-level Select shell triggerRect eliminates +9px suffix midX drift while keeping genuine 6px drift', () => {
    const vp = { width: 1440, height: 900 };
    const wideShellTrigger = box(512, 200, 620, 32);
    const alignedDropdown = box(512, 236, 620, 180);
    expect(
      analyzeLayerAnchorRules(makeLayer('dropdown', alignedDropdown, wideShellTrigger, '选择应用'), vp, 'px')
        .findings,
    ).toHaveLength(0);

    const driftedDropdown = box(518, 236, 620, 180);
    const driftRes = analyzeLayerAnchorRules(
      makeLayer('dropdown', driftedDropdown, wideShellTrigger, '选择应用'),
      vp,
      'px',
    );
    expect(driftRes.findings).toHaveLength(1);
    expect(driftRes.findings[0].rule).toBe('popover-anchor-misalign');
    expect(driftRes.findings[0].deltaPx).toBe(6);
  });

  it('exempts intentional alignItemWithTrigger Select dropdowns while still flagging non-Select overlaps, partial collisions, and horizontal drift', () => {
    const vp = { width: 1280, height: 800 };
    const trigger = box(520, 220, 168, 32);

    const itemAlignedSurf = box(520, 188, 168, 140);
    const alignedLayer: LayerMeta = {
      id: 'layer-select',
      kind: 'dropdown',
      label: '选择假期余额年度',
      index: 1,
      anchor: {
        surfaceRect: itemAlignedSurf,
        triggerRect: trigger,
        triggerLabel: '选择假期余额年度',
        triggerSelector: '#year-select',
        alignedWithTriggerItem: true,
      },
    };
    expect(analyzeLayerAnchorRules(alignedLayer, vp, 'px').findings).toHaveLength(0);

    const popoverOverlap: LayerMeta = { ...alignedLayer, kind: 'popover', label: '日期弹层' };
    const popRes = analyzeLayerAnchorRules(popoverOverlap, vp, 'px');
    expect(popRes.findings.some((f) => f.rule === 'popover-anchor-gap' && f.severity === 'error')).toBe(
      true,
    );

    const partialCrash: LayerMeta = {
      ...alignedLayer,
      anchor: { ...alignedLayer.anchor!, surfaceRect: box(520, 236, 168, 140) },
    };
    const partialRes = analyzeLayerAnchorRules(partialCrash, vp, 'px');
    expect(
      partialRes.findings.some((f) => f.rule === 'popover-anchor-gap' && f.severity === 'error'),
    ).toBe(true);

    const accidentalOverlap: LayerMeta = {
      ...alignedLayer,
      anchor: { ...alignedLayer.anchor!, alignedWithTriggerItem: false },
    };
    const accRes = analyzeLayerAnchorRules(accidentalOverlap, vp, 'px');
    expect(accRes.findings.some((f) => f.rule === 'popover-anchor-gap' && f.severity === 'error')).toBe(
      true,
    );

    const driftedSelect: LayerMeta = {
      ...alignedLayer,
      anchor: { ...alignedLayer.anchor!, surfaceRect: box(526, 188, 168, 140) },
    };
    const driftRes = analyzeLayerAnchorRules(driftedSelect, vp, 'px');
    expect(driftRes.findings.map((f) => f.rule)).toEqual(['popover-anchor-misalign']);
    expect(driftRes.findings[0].deltaPx).toBe(6);

    expect(() =>
      analyzeLayerAnchorRules(
        {
          ...alignedLayer,
          anchor: {
            ...alignedLayer.anchor!,
            alignedWithTriggerItem: 'yes' as unknown as boolean,
          },
        },
        vp,
        'px',
      ),
    ).toThrow(TypeError);
  });
});
