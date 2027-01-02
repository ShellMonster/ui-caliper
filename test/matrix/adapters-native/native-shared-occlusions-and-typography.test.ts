import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { scanMobileTarget } from '../../../src/adapters/mobile.js';
import { makeLogicalBoxRect } from '../../../src/adapters/native-bounds-evidence.js';
import {
  computeSharedFrameOpticalOcclusionPlan,
  isNativeBackdropCoverageRect,
  MAX_SIBLING_BACKDROP_PROPAGATION_BUDGET,
  MIN_VISIBLE_BACKDROP_ALPHA,
  type NativeLayerOcclusionNode,
} from '../../../src/adapters/native-layer-occlusions.js';
import {
  findOccludedSiblingIndices,
  NativeTypographyCollector,
  parseNativeTypographyObject,
  readOwnDataProp,
} from '../../../src/adapters/native-typography.js';
import { MAX_OPTICAL_OCCLUSIONS } from '../../../src/core/evidence/occlusion.js';
import { analyzeAtomsAndOptical } from '../../../src/core/pipeline.js';
import { encodePng } from '../../../src/core/png-codec.js';
import { MAX_TYPOGRAPHY_SAMPLES } from '../../../src/core/typography-roles.js';
import type { VisualAtom } from '../../../src/core/types/atom.js';
import type { BoxRect } from '../../../src/core/types/bounds.js';

function makeSolidPixelImage(width: number, height: number) {
  const data = new Uint8ClampedArray(width * height * 4);
  data.fill(255);
  return { width, height, data };
}

function makeButtonAtom(
  id: string,
  left: number,
  top: number,
  width: number,
  height: number,
): VisualAtom {
  return {
    id,
    kind: 'control',
    subKind: 'button',
    tag: 'Button',
    label: `Btn ${id}`,
    selector: `Button#${id}`,
    regionId: 'main',
    ancestorAtomIds: [],
    hasDistinctSurface: true,
    rect: makeLogicalBoxRect(left, top, left + width, top + height),
  };
}

function makeDisjointRects(count: number): BoxRect[] {
  const rects: BoxRect[] = [];
  for (let i = 0; i < count; i++) {
    const col = i % 20;
    const row = Math.floor(i / 20);
    const left = 10 + col * 18;
    const top = 10 + row * 18;
    rects.push(makeLogicalBoxRect(left, top, left + 10, top + 10));
  }
  return rects;
}

describe('native-shared: computeSharedFrameOpticalOcclusionPlan 255/256/257 boundary, sibling budget & discrete popover masks', () => {
  it('evaluates optical at 255 and 256 occlusions, and conservatively degrades at 257 with occlusion-limit-exceeded while preserving 100% of L0 geometry findings', () => {
    expect(MAX_OPTICAL_OCCLUSIONS).toBe(256);

    const viewport = { width: 400, height: 800 };
    const decodedScreenshot = makeSolidPixelImage(400, 800);

    // Base atoms contain a clear deliberate geometry fault: btn-b drifted +6px on X rail
    const baseAtoms: VisualAtom[] = [
      makeButtonAtom('btn-a', 24, 600, 120, 40),
      makeButtonAtom('btn-b', 30, 652, 120, 40), // +6px X-left drift vs rail at x=24
      makeButtonAtom('btn-c', 24, 704, 120, 40),
    ];

    for (const count of [255, 256, 257] as const) {
      const overlayAtoms = makeDisjointRects(count).map((r, i) =>
        makeButtonAtom(`ov-${i}`, r.left, r.top, r.width, r.height),
      );
      const nodes: NativeLayerOcclusionNode[] = [
        { parentLayerIndex: null, role: 'base', atoms: baseAtoms },
        { parentLayerIndex: 0, role: 'embedded', atoms: overlayAtoms },
      ];
      const plan = computeSharedFrameOpticalOcclusionPlan(nodes, viewport, true);
      expect(plan.occlusionsByLayer[0]?.length).toBe(count);

      if (count <= 256) {
        const analysis = analyzeAtomsAndOptical({
          atoms: baseAtoms,
          viewport,
          platform: 'ios',
          scaleFactor: 1,
          decodedScreenshot,
          opticalOcclusions: plan.occlusionsByLayer[0],
          checkPillOptical: true,
        });
        const xDrift = analysis.findings.find(
          (f) => f.rule === 'x-rail-left-drift' && f.subject.id === 'btn-b',
        );
        expect(xDrift).toBeDefined();
        expect(xDrift!.deltaPx).toBe(6);
        expect(analysis.coverage).toBeDefined();
        expect(analysis.coverage!.optical.executed).toBe(true);
        expect(analysis.coverage!.optical.disabledReason).toBeUndefined();
      } else {
        // Passing >256 raw occlusions directly throws RangeError
        expect(() =>
          analyzeAtomsAndOptical({
            atoms: baseAtoms,
            viewport,
            platform: 'ios',
            scaleFactor: 1,
            decodedScreenshot,
            opticalOcclusions: plan.occlusionsByLayer[0],
            checkPillOptical: true,
          }),
        ).toThrow(RangeError);

        // Conservative fallback via opticalOcclusionOverflow degrades optical to not-run while preserving 100% of L0 geometry findings
        const degraded = analyzeAtomsAndOptical({
          atoms: baseAtoms,
          viewport,
          platform: 'ios',
          scaleFactor: 1,
          decodedScreenshot,
          opticalOcclusionOverflow: { count: 257, limit: 256, scope: 'layer' },
          checkPillOptical: true,
        });
        const xDrift = degraded.findings.find(
          (f) => f.rule === 'x-rail-left-drift' && f.subject.id === 'btn-b',
        );
        expect(xDrift).toBeDefined();
        expect(xDrift!.deltaPx).toBe(6);
        expect(degraded.coverage).toBeDefined();
        expect(degraded.coverage!.optical.executed).toBe(false);
        expect(degraded.coverage!.optical.disabledReason).toBe('occlusion-limit-exceeded');
        expect(degraded.coverage!.optical.occlusionCount).toBe(257);
        expect(degraded.coverage!.optical.occlusionLimit).toBe(256);
      }
    }
  });

  it('triggers siblingBackdropPropagationTruncated and overflowByLayer when staggered sibling backdrops exceed MAX_SIBLING_BACKDROP_PROPAGATION_BUDGET', () => {
    expect(MAX_SIBLING_BACKDROP_PROPAGATION_BUDGET).toBe(256);
    const viewport = { width: 1000, height: 1000 };

    // 25 staggered sibling modals, each adding 2 distinct non-mergeable backdrop rects -> suffix sum exceeds 256 refs
    const nodes: NativeLayerOcclusionNode[] = [
      { parentLayerIndex: null, role: 'base', atoms: [] },
    ];
    for (let i = 0; i < 25; i++) {
      const x1 = 10 + i * 35;
      const y1 = 10 + i * 35;
      nodes.push({
        parentLayerIndex: 0,
        role: 'embedded',
        siblingDrawOrder: { parentKey: 'shared-host', childIndex: i },
        backdropRects: [
          makeLogicalBoxRect(x1, y1, x1 + 12, y1 + 12),
          makeLogicalBoxRect(x1 + 15, y1 + 15, x1 + 27, y1 + 27),
        ],
        atoms: [],
      });
    }

    const plan = computeSharedFrameOpticalOcclusionPlan(nodes, viewport, true);
    expect(plan.siblingBackdropPropagationTruncated).toBe(true);
    // Earliest sibling layer (index 1) must be conservatively degraded to overflowByLayer
    expect(plan.overflowByLayer[1]).toBeDefined();
    expect(plan.overflowByLayer[1]!.limit).toBe(MAX_SIBLING_BACKDROP_PROPAGATION_BUDGET);
    expect(plan.overflowByLayer[1]!.scope).toBe('sibling-propagation');
    expect(plan.occlusionsByLayer[1]).toBeUndefined();
  });

  it('keeps discrete control masks for transparent frameless Popovers without bridging gaps over underlying base buttons', () => {
    const viewport = { width: 400, height: 800 };
    const baseGapBtn = makeButtonAtom('base-in-gap', 120, 200, 100, 40);
    // Frameless popover (surfaceRect undefined) has two controls above and below the base button
    const topPopBtn = makeButtonAtom('pop-top', 100, 100, 140, 36);
    const botPopBtn = makeButtonAtom('pop-bot', 100, 300, 140, 36);

    const plan = computeSharedFrameOpticalOcclusionPlan(
      [
        { parentLayerIndex: null, role: 'base', atoms: [baseGapBtn] },
        { parentLayerIndex: 0, role: 'embedded', atoms: [topPopBtn, botPopBtn] },
      ],
      viewport,
      true,
    );

    const masks = plan.occlusionsByLayer[0];
    expect(masks).toBeDefined();
    expect(masks!.length).toBe(2);

    // Confirm ZERO mask rectangle intersects the underlying base button inside the gap (y: 200..240)
    const intersectsGapBtn = masks!.some(
      (m) =>
        m.right > baseGapBtn.rect.left &&
        m.left < baseGapBtn.rect.right &&
        m.bottom > baseGapBtn.rect.top &&
        m.top < baseGapBtn.rect.bottom,
    );
    expect(intersectsGapBtn).toBe(false);

    // MIN_VISIBLE_BACKDROP_ALPHA & isNativeBackdropCoverageRect threshold knife-edges
    expect(MIN_VISIBLE_BACKDROP_ALPHA).toBe(0.05);
    const vp100 = { width: 100, height: 100 };
    expect(isNativeBackdropCoverageRect(makeLogicalBoxRect(0, 0, 100, 100), { width: 0, height: 100 }, true)).toBe(false);
    expect(isNativeBackdropCoverageRect(makeLogicalBoxRect(0, 0, 100, 100), { width: 100, height: 0 }, true)).toBe(false);
    // Explicit fill: areaRatio >= 0.5 (0.50 via 50x100 passes; 0.48 fails) & widthRatio >= 0.85 && heightRatio >= 0.5 (85x50 passes -> area 0.425)
    expect(isNativeBackdropCoverageRect(makeLogicalBoxRect(0, 0, 50, 100), vp100, true)).toBe(true);
    expect(isNativeBackdropCoverageRect(makeLogicalBoxRect(0, 0, 85, 50), vp100, true)).toBe(true);
    expect(isNativeBackdropCoverageRect(makeLogicalBoxRect(0, 0, 100, 48), vp100, true)).toBe(false);
    expect(isNativeBackdropCoverageRect(makeLogicalBoxRect(0, 0, 80, 65), vp100, true)).toBe(true); // 0.52 area
    // No explicit fill: widthRatio >= 0.85 && heightRatio >= 0.85
    expect(isNativeBackdropCoverageRect(makeLogicalBoxRect(0, 0, 85, 85), vp100, false)).toBe(true);
    expect(isNativeBackdropCoverageRect(makeLogicalBoxRect(0, 0, 84, 85), vp100, false)).toBe(false);
  });

  it('auto-degrades >256 overlay occlusions through real scanMobileTarget offline tree + PNG pipeline with occlusion-limit-exceeded and 100% L0 geometry preserved (kills M25)', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'caliper-mob-occ-'));
    try {
      const vw = 400;
      const vh = 800;
      // 257 disjoint visible PopupDecorView overlay windows/atoms so base layer gets 257 optical occlusions
      const overlayWindowsXml = makeDisjointRects(257)
        .map(
          (r, i) =>
            `<node class="android.widget.PopupWindow$PopupDecorView" package="com.demo.occ" visible-to-user="true" bounds="[${Math.round(r.left)},${Math.round(r.top)}][${Math.round(r.right)},${Math.round(r.bottom)}]">` +
            `<node class="android.widget.Button" resource-id="com.demo.occ:id/ov_${i}" text="O${i}" clickable="true" visible-to-user="true" bounds="[${Math.round(r.left)},${Math.round(r.top)}][${Math.round(r.right)},${Math.round(r.bottom)}]" />` +
            `</node>`,
        )
        .join('\n');

      const xml = `
        <hierarchy>
          <node class="android.widget.FrameLayout" package="com.demo.occ" bounds="[0,0][${vw},${vh}]">
            <node class="android.widget.Button" resource-id="com.demo.occ:id/base_a" text="Alpha" clickable="true" bounds="[24,600][144,648]" />
            <node class="android.widget.Button" resource-id="com.demo.occ:id/base_b" text="Beta" clickable="true" bounds="[30,660][150,708]" />
            <node class="android.widget.Button" resource-id="com.demo.occ:id/base_c" text="Gamma" clickable="true" bounds="[24,720][144,768]" />
          </node>
          ${overlayWindowsXml}
        </hierarchy>
      `;

      const treePath = join(dir, 'tree.xml');
      const pngPath = join(dir, 'screen.png');
      writeFileSync(treePath, xml, 'utf8');
      writeFileSync(
        pngPath,
        encodePng({ width: vw, height: vh, data: new Uint8ClampedArray(vw * vh * 4).fill(255) }),
      );

      const scan = await scanMobileTarget({
        platform: 'android',
        treePath,
        screenshotPath: pngPath,
        density: 1,
        splitDetectedLayers: true,
        checkPillOptical: true,
        captureScreenshots: 'never',
        captureCrops: false,
      });

      const baseView = scan.results[0];
      expect(baseView).toBeDefined();
      expect(baseView.analysis.coverage).toBeDefined();
      expect(baseView.analysis.coverage!.optical.executed).toBe(false);
      expect(baseView.analysis.coverage!.optical.disabledReason).toBe('occlusion-limit-exceeded');
      expect(baseView.analysis.coverage!.optical.occlusionCount).toBe(257);
      expect(baseView.analysis.coverage!.optical.occlusionLimit).toBe(256);

      // L0 geometry fault on base_b (+6dp X-left drift) MUST still be detected!
      const xDrift = baseView.analysis.findings.find(
        (f) => f.rule === 'x-rail-left-drift' && f.subject.testId === 'com.demo.occ:id/base_b',
      );
      expect(xDrift).toBeDefined();
      expect(xDrift!.deltaPx).toBe(6);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('native-shared: NativeTypographyCollector 512 cap, readOwnDataProp getter immunity & sibling occlusion', () => {
  it('caps NativeTypographyCollector at MAX_TYPOGRAPHY_SAMPLES (512) and sets truncated = true on the 513th sample', () => {
    expect(MAX_TYPOGRAPHY_SAMPLES).toBe(512);
    const collector = new NativeTypographyCollector();

    for (let i = 0; i < MAX_TYPOGRAPHY_SAMPLES; i++) {
      collector.push({
        typography: { fontSize: 16, fontWeight: 400, lineHeight: 22 },
        source: 'native-bridge',
        unit: 'dp',
        rect: makeLogicalBoxRect(16, 16 + i * 24, 200, 36 + i * 24),
        selector: `TextView#t${i}`,
        label: `Item ${i}`,
        tag: 'TextView',
      });
    }
    expect(collector.samples.length).toBe(MAX_TYPOGRAPHY_SAMPLES);
    expect(collector.truncated).toBe(false);

    // 513th sample trips truncated without growing array
    collector.push({
      typography: { fontSize: 16 },
      source: 'native-bridge',
      unit: 'dp',
      rect: makeLogicalBoxRect(16, 14000, 200, 14020),
      selector: 'TextView#overflow',
      label: 'Overflow item',
      tag: 'TextView',
    });
    expect(collector.samples.length).toBe(MAX_TYPOGRAPHY_SAMPLES);
    expect(collector.truncated).toBe(true);
  });

  it('guarantees zero getter invocations in readOwnDataProp and parseNativeTypographyObject', () => {
    let getterHits = 0;
    const trap: Record<string, unknown> = {};
    Object.defineProperty(trap, 'fontSize', {
      enumerable: true,
      configurable: true,
      get() {
        getterHits += 1;
        return 18;
      },
    });
    Object.defineProperty(trap, 'fontWeight', {
      enumerable: true,
      configurable: true,
      get() {
        getterHits += 1;
        return 700;
      },
    });

    expect(readOwnDataProp(trap, 'fontSize')).toBeUndefined();
    expect(parseNativeTypographyObject(trap, 1)).toBeUndefined();

    // Inherited prototype property must also be ignored
    const protoParent = { fontSize: 20 };
    const child = Object.create(protoParent) as Record<string, unknown>;
    expect(readOwnDataProp(child, 'fontSize')).toBeUndefined();
    expect(parseNativeTypographyObject(child, 1)).toBeUndefined();

    expect(getterHits).toBe(0);
  });

  it('prunes earlier siblings fully covered (>=99%) by later opaque siblings while preserving 96% partial overlap and translucent overlays', () => {
    const targetRect = makeLogicalBoxRect(20, 20, 120, 60); // 100x40 = 4000 area
    // 96% overlap (width 96 out of 100) must NOT prune
    const partial96Rect = makeLogicalBoxRect(20, 20, 116, 60);
    // 100% full cover
    const fullCoverRect = makeLogicalBoxRect(20, 20, 120, 60);

    // Case A: Later opaque sibling covers 100% -> earlier sibling pruned
    const occludedA = findOccludedSiblingIndices([
      { rect: targetRect, opaque: false, visible: true, drawOrder: 1 },
      { rect: fullCoverRect, opaque: true, visible: true, drawOrder: 2 },
    ]);
    expect(occludedA.has(0)).toBe(true);
    expect(occludedA.has(1)).toBe(false);

    // Case B: Later sibling is translucent (opaque: false) -> earlier sibling NOT pruned
    const occludedB = findOccludedSiblingIndices([
      { rect: targetRect, opaque: false, visible: true, drawOrder: 1 },
      { rect: fullCoverRect, opaque: false, visible: true, drawOrder: 2 },
    ]);
    expect(occludedB.size).toBe(0);

    // Case C: Later opaque sibling covers only 96% -> earlier sibling NOT pruned
    const occludedC = findOccludedSiblingIndices([
      { rect: targetRect, opaque: false, visible: true, drawOrder: 1 },
      { rect: partial96Rect, opaque: true, visible: true, drawOrder: 2 },
    ]);
    expect(occludedC.size).toBe(0);

    // Case D: Opaque sibling has LOWER drawOrder despite appearing later in array -> NOT pruned
    const occludedD = findOccludedSiblingIndices([
      { rect: targetRect, opaque: false, visible: true, drawOrder: 5 },
      { rect: fullCoverRect, opaque: true, visible: true, drawOrder: 2 },
    ]);
    expect(occludedD.size).toBe(0);
  });
});
