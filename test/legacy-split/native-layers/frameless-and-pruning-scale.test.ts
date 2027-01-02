import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadAndroidDumpSnapshots } from '../../../src/adapters/android/offline.js';
import { loadIosDumpSnapshots } from '../../../src/adapters/ios/offline.js';
import { computeSharedFrameOpticalOcclusions } from '../../../src/adapters/native-layer-occlusions.js';
import { createPixelImage, encodePng } from '../../../src/core/png-codec.js';
import type { BoxRect } from '../../../src/core/types/bounds.js';
import { box, rectContains, rectsIntersect, withTempDir } from './_helpers.js';

describe('Regression guards: plain peer Android windows and frameless overlay gap preservation', () => {
  it('does not infer occlusion between two same-size plain Android FrameLayouts in either XML order, while protecting explicit overlay windows', async () => {
    await withTempDir(async (dir) => {
      const density = 2.625;
      const frameA = `<node class="android.widget.FrameLayout" bounds="[0,0][1050,1680]" text="" clickable="false"><node class="android.widget.Button" bounds="[105,105][483,210]" text="clear" clickable="true"/></node>`;
      const frameB = `<node class="android.widget.FrameLayout" bounds="[0,0][1050,1680]" text="" clickable="false"><node class="android.widget.Button" bounds="[105,756][483,861]" text="Other" clickable="true"/></node>`;

      const png = encodePng(createPixelImage(1050, 1680, [255, 255, 255, 255]));
      const pngPath = resolve(dir, 'peer.png');
      await writeFile(pngPath, png);

      for (const [name, xml] of [
        ['a-first', `<hierarchy>${frameA}${frameB}</hierarchy>`],
        ['b-first', `<hierarchy>${frameB}${frameA}</hierarchy>`],
      ] as const) {
        const treePath = resolve(dir, `${name}.xml`);
        await writeFile(treePath, xml, 'utf8');
        const snaps = await loadAndroidDumpSnapshots({
          treePath,
          screenshotPath: pngPath,
          density,
        });
        expect(snaps).toHaveLength(2);
        expect(snaps[0].opticalOcclusions).toBeUndefined();
        expect(snaps[1].opticalOcclusions).toBeUndefined();
      }

      const explicitDialogXml = `<hierarchy>${frameA}<node class="androidx.appcompat.app.AlertDialog" bounds="[42,389][620,809]" text="" clickable="false"><node class="android.widget.Button" bounds="[105,420][483,525]" text="Confirm" clickable="true"/></node></hierarchy>`;
      const dialogPath = resolve(dir, 'explicit-dialog.xml');
      await writeFile(dialogPath, explicitDialogXml, 'utf8');
      const dialogSnaps = await loadAndroidDumpSnapshots({
        treePath: dialogPath,
        screenshotPath: pngPath,
        density,
      });
      expect(dialogSnaps).toHaveLength(2);
      expect(dialogSnaps[0].opticalOcclusions).toEqual([box(16, 148.19, 220.19, 160)]);
      expect(dialogSnaps[1].opticalOcclusions).toBeUndefined();

      const wrappedDialogXml = `<hierarchy>${frameA}<node class="android.widget.FrameLayout" bounds="[0,0][1050,1680]" text="" clickable="false"><node class="androidx.appcompat.app.AlertDialog" bounds="[42,389][620,809]" text="" clickable="false"><node class="android.widget.Button" bounds="[105,420][483,525]" text="Confirm" clickable="true"/></node></node></hierarchy>`;
      const wrappedPath = resolve(dir, 'wrapped-dialog.xml');
      await writeFile(wrappedPath, wrappedDialogXml, 'utf8');
      const wrappedSnaps = await loadAndroidDumpSnapshots({
        treePath: wrappedPath,
        screenshotPath: pngPath,
        density,
      });
      expect(wrappedSnaps).toHaveLength(3);
      expect(wrappedSnaps[0].opticalOcclusions).toEqual([box(16, 148.19, 220.19, 160)]);
      expect(wrappedSnaps[1].opticalOcclusions).toEqual([box(16, 148.19, 220.19, 160)]);
      expect(wrappedSnaps[2].opticalOcclusions).toBeUndefined();
      const clearAtom = wrappedSnaps[0].atoms.find((a) => a.text === 'clear')!;
      expect(wrappedSnaps[0].opticalOcclusions!.some((r) => rectsIntersect(r, clearAtom.rect))).toBe(false);
    });
  });

  it('preserves base controls in the unobserved gap of a frameless iOS Popover while occluding atoms directly under popover controls', async () => {
    await withTempDir(async (dir) => {
      const scaleFactor = 2.5;
      const baseChildren = [
        { type: 'XCUIElementTypeButton', frame: { x: 40, y: 40, width: 144, height: 40 }, label: 'underTop', children: [] },
        { type: 'XCUIElementTypeButton', frame: { x: 40, y: 160, width: 144, height: 40 }, label: 'behind', children: [] },
        { type: 'XCUIElementTypeButton', frame: { x: 40, y: 288, width: 144, height: 40 }, label: 'underBottom', children: [] },
      ];
      const popoverChildren = [
        { type: 'XCUIElementTypeButton', frame: { x: 40, y: 40, width: 144, height: 40 }, label: 'clear', children: [] },
        { type: 'XCUIElementTypeButton', frame: { x: 40, y: 288, width: 144, height: 40 }, label: 'partial', children: [] },
      ];

      const png = encodePng(createPixelImage(1000, 1600, [255, 255, 255, 255]));
      const pngPath = resolve(dir, 'gap.png');
      await writeFile(pngPath, png);

      const framelessTree = {
        type: 'XCUIElementTypeApplication',
        frame: { x: 0, y: 0, width: 400, height: 640 },
        label: '',
        children: [
          ...baseChildren,
          { type: 'XCUIElementTypePopover', label: '', children: popoverChildren },
        ],
      };
      const framelessPath = resolve(dir, 'frameless.json');
      await writeFile(framelessPath, JSON.stringify(framelessTree), 'utf8');
      const [framelessBase, framelessPop] = await loadIosDumpSnapshots({
        treePath: framelessPath,
        screenshotPath: pngPath,
        scaleFactor,
      });

      expect(framelessBase.opticalOcclusions).toEqual([
        box(40, 40, 144, 40),
        box(40, 288, 144, 40),
      ]);
      expect(framelessPop.opticalOcclusions).toBeUndefined();

      const behindAtom = framelessBase.atoms.find((a) => a.text === 'behind')!;
      const underTopAtom = framelessBase.atoms.find((a) => a.text === 'underTop')!;
      const underBottomAtom = framelessBase.atoms.find((a) => a.text === 'underBottom')!;
      expect(framelessBase.opticalOcclusions!.some((r) => rectsIntersect(r, behindAtom.rect))).toBe(false);
      expect(framelessBase.opticalOcclusions!.some((r) => rectContains(r, underTopAtom.rect))).toBe(true);
      expect(framelessBase.opticalOcclusions!.some((r) => rectContains(r, underBottomAtom.rect))).toBe(true);

      const framedTree = {
        type: 'XCUIElementTypeApplication',
        frame: { x: 0, y: 0, width: 400, height: 640 },
        label: '',
        children: [
          ...baseChildren,
          {
            type: 'XCUIElementTypePopover',
            frame: { x: 24, y: 32, width: 176, height: 304 },
            label: '',
            children: popoverChildren,
          },
        ],
      };
      const framedPath = resolve(dir, 'framed.json');
      await writeFile(framedPath, JSON.stringify(framedTree), 'utf8');
      const [framedBase] = await loadIosDumpSnapshots({
        treePath: framedPath,
        screenshotPath: pngPath,
        scaleFactor,
      });
      expect(framedBase.opticalOcclusions).toEqual([box(24, 32, 176, 304)]);
      expect(rectContains(framedBase.opticalOcclusions![0], behindAtom.rect)).toBe(true);
    });
  });

  it('keeps individual atom rects without bridging gaps in computeSharedFrameOpticalOcclusions for frameless overlays on any platform', () => {
    const atomA = {
      id: 'A-1',
      kind: 'control' as const,
      tag: 'Button',
      label: 'Top',
      selector: 'Button[text="Top"]',
      regionId: 'reg-root',
      ancestorAtomIds: [],
      inCardHeader: false,
      rect: box(40, 40, 144, 40),
    };
    const atomB = {
      id: 'A-2',
      kind: 'control' as const,
      tag: 'Button',
      label: 'Bottom',
      selector: 'Button[text="Bottom"]',
      regionId: 'reg-root',
      ancestorAtomIds: [],
      inCardHeader: false,
      rect: box(40, 288, 144, 40),
    };

    const occlusions = computeSharedFrameOpticalOcclusions(
      [
        { parentLayerIndex: null, role: 'base', atoms: [] },
        { parentLayerIndex: null, role: 'window', surfaceRect: undefined, atoms: [atomA, atomB] },
      ],
      { width: 400, height: 640 },
      true,
    );

    expect(occlusions[0]).toEqual([box(40, 40, 144, 40), box(40, 288, 144, 40)]);
    expect(occlusions[1]).toBeUndefined();
  });
});

describe('Bounded occlusion pruning & sibling-layer scalability', () => {
  function makeAtom(id: string, rect: BoxRect) {
    return {
      id,
      kind: 'control' as const,
      tag: 'Button',
      label: id,
      selector: `Button[id="${id}"]`,
      regionId: 'reg-root',
      ancestorAtomIds: [],
      inCardHeader: false,
      rect,
    };
  }

  it('prunes exact duplicates, subsumed rects, and concentric nested rects while preserving disjoint rects and gaps', () => {
    const outer = box(20, 20, 200, 200);
    const inner = box(40, 40, 80, 60);
    const disjoint = box(260, 20, 100, 80);

    const small = computeSharedFrameOpticalOcclusions(
      [
        { parentLayerIndex: null, role: 'base', atoms: [] },
        {
          parentLayerIndex: 0,
          role: 'embedded',
          atoms: [
            makeAtom('a1', outer),
            makeAtom('a1-dup', box(20, 20, 200, 200)),
            makeAtom('a2-sub', inner),
            makeAtom('a3-disjoint', disjoint),
            makeAtom('a3-dup', box(260, 20, 100, 80)),
          ],
        },
      ],
      { width: 400, height: 640 },
      true,
    );
    expect(small[0]).toEqual([outer, disjoint]);
    expect(small[1]).toBeUndefined();
    expect(small[0]!.some((r) => rectsIntersect(r, box(230, 40, 20, 20)))).toBe(false);

    const concentricAtoms = Array.from({ length: 120 }, (_, i) =>
      makeAtom(`c-${i}`, box(10 + i, 10 + i, 360 - 2 * i, 360 - 2 * i)),
    );
    const concentric = computeSharedFrameOpticalOcclusions(
      [
        { parentLayerIndex: null, role: 'base', atoms: [] },
        { parentLayerIndex: 0, role: 'embedded', atoms: concentricAtoms },
      ],
      { width: 400, height: 640 },
      true,
    );
    expect(concentric[0]).toEqual([box(10, 10, 360, 360)]);
  });

  it('handles 512-atom frameless iOS popover via public adapter without dropping disjoint rects or bridging gaps', async () => {
    await withTempDir(async (dir) => {
      const children = Array.from({ length: 512 }, (_, i) => ({
        type: 'XCUIElementTypeButton',
        frame: { x: (i % 16) * 28, y: Math.floor(i / 16) * 20, width: 24, height: 18 },
        label: String(i),
        children: [],
      }));
      children.push(
        { type: 'XCUIElementTypeButton', frame: { x: 0, y: 0, width: 24, height: 18 }, label: 'dup-0', children: [] },
        { type: 'XCUIElementTypeButton', frame: { x: 0, y: 1, width: 24, height: 16 }, label: 'sub-0', children: [] },
      );

      const tree = {
        type: 'XCUIElementTypeApplication',
        frame: { x: 0, y: 0, width: 480, height: 680 },
        label: '',
        children: [
          { type: 'XCUIElementTypeButton', frame: { x: 25, y: 0, width: 2, height: 18 }, label: 'GapControl', children: [] },
          { type: 'XCUIElementTypePopover', label: '', children },
        ],
      };

      const png = encodePng(createPixelImage(1200, 1700, [255, 255, 255, 255]));
      const treePath = resolve(dir, 'list-512.json');
      const pngPath = resolve(dir, 'list-512.png');
      await writeFile(treePath, JSON.stringify(tree), 'utf8');
      await writeFile(pngPath, png);

      const [baseSnap, popSnap] = await loadIosDumpSnapshots({
        treePath,
        screenshotPath: pngPath,
        scaleFactor: 2.5,
        splitDetectedLayers: true,
      });

      expect(popSnap.atoms).toHaveLength(514);
      expect(baseSnap.opticalOcclusions).toHaveLength(512);
      expect(popSnap.opticalOcclusions).toBeUndefined();
      expect(baseSnap.opticalOcclusions!.some((r) => rectsIntersect(r, box(25, 0, 2, 18)))).toBe(false);
    });
  });

  it('bounds pruning work on large rect groups (2000 grid, 1200 single-column list, 1200 dense staircase) without dropping occlusion evidence', () => {
    const vp = { width: 4000, height: 4000 };

    const gridAtoms = Array.from({ length: 2000 }, (_, i) =>
      makeAtom(`g-${i}`, box((i % 40) * 25, Math.floor(i / 40) * 20, 22, 18)),
    );
    for (let i = 0; i < 40; i++) {
      gridAtoms.push(makeAtom(`g-dup-${i}`, gridAtoms[i].rect));
      gridAtoms.push(makeAtom(`g-sub-${i}`, box(gridAtoms[i].rect.left + 1, gridAtoms[i].rect.top + 1, 18, 14)));
    }
    const gridOut = computeSharedFrameOpticalOcclusions(
      [
        { parentLayerIndex: null, role: 'base', atoms: [] },
        { parentLayerIndex: 0, role: 'embedded', atoms: gridAtoms },
      ],
      vp,
      true,
    );
    expect(gridOut[0]).toHaveLength(2000);
    expect(gridOut[1]).toBeUndefined();

    const vlistAtoms = Array.from({ length: 1200 }, (_, i) =>
      makeAtom(`v-${i}`, box(16, i * 3, 360, 2.5)),
    );
    const vlistOut = computeSharedFrameOpticalOcclusions(
      [
        { parentLayerIndex: null, role: 'base', atoms: [] },
        { parentLayerIndex: 0, role: 'embedded', atoms: vlistAtoms },
      ],
      vp,
      true,
    );
    expect(vlistOut[0]).toHaveLength(1200);

    const staircaseAtoms = Array.from({ length: 1200 }, (_, i) =>
      makeAtom(`s-${i}`, box(i * 0.5, i * 0.5, 1000, 1000)),
    );
    const staircaseOut = computeSharedFrameOpticalOcclusions(
      [
        { parentLayerIndex: null, role: 'base', atoms: [] },
        { parentLayerIndex: 0, role: 'embedded', atoms: staircaseAtoms },
      ],
      vp,
      true,
    );
    expect(staircaseOut[0]).toHaveLength(1200);
  });

  it('avoids repeated sibling-layer traversal across 500 sibling embedded layers and 64 window layers', () => {
    const vp = { width: 4000, height: 4000 };
    const nodes: Array<{
      parentLayerIndex: number | null;
      role: 'base' | 'embedded' | 'window' | 'peer-window';
      surfaceRect?: BoxRect;
      atoms: readonly ReturnType<typeof makeAtom>[];
    }> = [{ parentLayerIndex: null, role: 'base', atoms: [] }];

    for (let i = 0; i < 500; i++) {
      nodes.push({
        parentLayerIndex: 0,
        role: 'embedded',
        surfaceRect: box((i % 25) * 30, Math.floor(i / 25) * 30, 24, 24),
        atoms: [],
      });
    }
    for (let i = 0; i < 64; i++) {
      nodes.push({
        parentLayerIndex: null,
        role: 'window',
        surfaceRect: box(1000 + (i % 8) * 40, Math.floor(i / 8) * 40, 32, 32),
        atoms: [],
      });
    }

    const out = computeSharedFrameOpticalOcclusions(nodes, vp, true);
    expect(out).toHaveLength(565);
    expect(out[0]).toHaveLength(564);
    expect(out[1]).toHaveLength(64);
    expect(out[250]).toHaveLength(64);
    expect(out[500]).toHaveLength(64);
    expect(out[1]).toEqual(out[500]);
    expect(out[501]).toBeUndefined();
    expect(out[564]).toBeUndefined();
  });
});
