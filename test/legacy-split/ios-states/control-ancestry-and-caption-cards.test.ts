import { describe, expect, it } from 'vitest';
import {
  analyzeAtomsAndOptical,
  parseIosAccessibilityTree,
} from '../../../src/index.js';

describe('iOS control recognition: control ancestry & centered child StaticText buttons', () => {
  it('propagates real control ancestry so unextracted/disabled NavigationBar & Toolbar Buttons never promote inner StaticText to heading', () => {
    const navTitle = 'Account Security & Billing Preferences Overview';

    for (const barType of ['XCUIElementTypeNavigationBar', 'XCUIElementTypeToolbar'] as const) {
      for (const [btnHeight, enabled] of [
        [36, false],
        [111, true],
        [124, true],
        [168, true],
        [221, true],
      ] as const) {
        const tree = {
          value: {
            type: 'XCUIElementTypeWindow',
            rect: { x: 0, y: 0, width: 402, height: 874 },
            children: [
              {
                type: barType,
                rect: { x: 0, y: 60, width: 402, height: Math.max(48, btnHeight + 12) },
                children: [
                  {
                    type: 'XCUIElementTypeButton',
                    name: 'nav_back',
                    label: 'Back',
                    enabled,
                    rect: { x: 16, y: 66, width: 370, height: btnHeight },
                    children: [
                      {
                        type: 'XCUIElementTypeOther',
                        rect: { x: 24, y: 70, width: 130, height: 28 },
                        children: [
                          {
                            type: 'XCUIElementTypeStaticText',
                            label: 'Back',
                            rect: { x: 28, y: 72, width: 120, height: 24 },
                          },
                        ],
                      },
                    ],
                  },
                ],
              },
            ],
          },
        };

        const parsed = parseIosAccessibilityTree(tree);
        if (!enabled) {
          expect(parsed.atoms.map((a) => [a.kind, a.text, a.isDisabled])).toEqual([
            ['control', 'Back', true],
          ]);
        } else {
          expect(parsed.atoms).toEqual([]);
        }
      }
    }

    const buildMixedNavTree = (doneX: number) => ({
      value: {
        type: 'XCUIElementTypeWindow',
        rect: { x: 0, y: 0, width: 402, height: 874 },
        children: [
          {
            type: 'XCUIElementTypeNavigationBar',
            rect: { x: 0, y: 54, width: 402, height: 96 },
            children: [
              {
                type: 'XCUIElementTypeButton',
                name: 'disabled_back',
                label: 'Back',
                enabled: false,
                rect: { x: 16, y: 66, width: 64, height: 36 },
                children: [
                  {
                    type: 'XCUIElementTypeStaticText',
                    label: 'Back',
                    rect: { x: 28, y: 72, width: 40, height: 24 },
                  },
                ],
              },
              {
                type: 'XCUIElementTypeSearchField',
                name: 'tall_search',
                label: 'Search',
                rect: { x: 16, y: 108, width: 370, height: 72 },
                children: [
                  {
                    type: 'XCUIElementTypeStaticText',
                    label: 'Search settings',
                    rect: { x: 28, y: 124, width: 160, height: 24 },
                  },
                ],
              },
              {
                type: 'XCUIElementTypeStaticText',
                label: navTitle,
                rect: { x: 88, y: 72, width: 220, height: 24 },
              },
              {
                type: 'XCUIElementTypeButton',
                name: 'nav_done',
                label: 'Done',
                rect: { x: doneX, y: 66, width: 64, height: 36 },
              },
            ],
          },
        ],
      },
    });

    const cleanMixed = parseIosAccessibilityTree(buildMixedNavTree(322));
    expect(cleanMixed.atoms.map((a) => [a.kind, a.text, a.isDisabled])).toEqual([
      ['control', 'Back', true],
      ['heading', navTitle, undefined],
      ['control', 'Done', undefined],
    ]);
    expect(
      analyzeAtomsAndOptical({ ...cleanMixed, platform: 'ios', unit: 'pt' }).findings.filter(
        (f) => f.rule === 'element-overlap',
      ),
    ).toEqual([]);

    const collidingMixed = parseIosAccessibilityTree(buildMixedNavTree(298));
    expect(
      analyzeAtomsAndOptical({ ...collidingMixed, platform: 'ios', unit: 'pt' }).findings.filter(
        (f) => f.rule === 'element-overlap',
      ),
    ).toMatchObject([{ deltaPx: 10, spacingMetrics: { unit: 'pt' } }]);
  });

  it('retains legitimate 111/124/168pt buttons with smaller centered child StaticText and catches overlap while still rejecting caption-strip cards', () => {
    const cases = [
      { height: 111, childHeight: 36, label: 'Continue to Checkout' },
      { height: 124, childHeight: 48, label: 'Confirm multi-line large font action request' },
      { height: 168, childHeight: 64, label: 'Confirm multi-line large font action request' },
    ] as const;

    for (const c of cases) {
      const childTop = 100 + (c.height - c.childHeight) / 2;
      const buildTree = (overlapPt: number) => ({
        value: {
          type: 'XCUIElementTypeWindow',
          rect: { x: 0, y: 0, width: 402, height: 874 },
          children: [
            {
              type: 'XCUIElementTypeButton',
              name: `cta_${c.height}`,
              label: c.label,
              rect: { x: 16, y: 100, width: 370, height: c.height },
              children: [
                {
                  type: 'XCUIElementTypeStaticText',
                  label: c.label,
                  rect: { x: 30, y: childTop, width: 342, height: c.childHeight },
                },
              ],
            },
            {
              type: 'XCUIElementTypeButton',
              name: 'cta_cancel',
              label: 'Cancel',
              rect: { x: 16, y: 100 + c.height - overlapPt, width: 370, height: 48 },
            },
          ],
        },
      });

      const cleanParsed = parseIosAccessibilityTree(buildTree(-16));
      expect(cleanParsed.atoms.map((a) => [a.kind, a.subKind, a.selector])).toEqual([
        ['control', 'button', `Button#cta_${c.height}`],
        ['control', 'button', 'Button#cta_cancel'],
      ]);
      expect(cleanParsed.atoms[0].isWrappedActionLink).toBe(true);
      expect(
        analyzeAtomsAndOptical({ ...cleanParsed, platform: 'ios', unit: 'pt' }).findings.filter(
          (f) => f.rule === 'element-overlap',
        ),
      ).toEqual([]);

      const collidingParsed = parseIosAccessibilityTree(buildTree(10));
      expect(
        analyzeAtomsAndOptical({ ...collidingParsed, platform: 'ios', unit: 'pt' }).findings.filter(
          (f) => f.rule === 'element-overlap',
        ),
      ).toMatchObject([{ deltaPx: 10, spacingMetrics: { unit: 'pt' } }]);
    }

    const cardCounterexamples = {
      value: {
        type: 'XCUIElementTypeWindow',
        rect: { x: 0, y: 0, width: 402, height: 874 },
        children: [
          {
            type: 'XCUIElementTypeButton',
            name: 'bottom_caption_card',
            label: 'Confirm multi-line large font action request',
            rect: { x: 16, y: 100, width: 370, height: 168 },
            children: [
              {
                type: 'XCUIElementTypeStaticText',
                label: 'Confirm multi-line large font action request',
                rect: { x: 24, y: 210, width: 350, height: 48 },
              },
            ],
          },
          {
            type: 'XCUIElementTypeButton',
            name: 'tiny_centered_caption_card',
            label: 'Confirm multi-line large font action request',
            rect: { x: 16, y: 300, width: 370, height: 168 },
            children: [
              {
                type: 'XCUIElementTypeStaticText',
                label: 'Confirm multi-line large font action request',
                rect: { x: 24, y: 372, width: 350, height: 24 },
              },
            ],
          },
        ],
      },
    };
    expect(parseIosAccessibilityTree(cardCounterexamples).atoms).toEqual([]);
  });
});
