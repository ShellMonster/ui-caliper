import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  adaptMacOSCaptureResponse,
  buildMacOSSnapshot,
  extractMacOSAtoms,
  MacOSCaptureAdapterError,
  parseMacOSCaptureResponse,
} from '../../../src/adapters/macos/index.js';
import { analyzePillOpticalAlignment } from '../../../src/core/optical/analyze.js';
import { analyzeAtomsAndOptical } from '../../../src/core/pipeline.js';
import { createPixelImage, decodePng, encodePng } from '../../../src/core/png-codec.js';

const FIXTURE_DIR = resolve(process.cwd(), 'test/fixtures/macos-capture');

async function readFixtureText(name: string): Promise<string> {
  return readFile(join(FIXTURE_DIR, name), 'utf8');
}

function makeSolidPng(width: number, height: number): Buffer {
  return encodePng(createPixelImage(width, height, [245, 246, 248, 255]));
}

describe('macOS capture adapter — clipped geometry & negative coordinates', () => {
  it('rejects duplicate AX node IDs and out-of-window or inconsistent clippedLocalPt while preserving negative coords and partial clipping', async () => {
    const base = JSON.parse(await readFixtureText('retina-window-full.json')) as {
      window: Record<string, unknown>;
      root: { children: Array<Record<string, unknown>> };
    };

    // Duplicate node ID in tree
    const dup = structuredClone(base);
    dup.root.children.push(structuredClone(dup.root.children[2]!));
    expect(() => parseMacOSCaptureResponse(dup)).toThrowError(MacOSCaptureAdapterError);
    const dupAdapted = adaptMacOSCaptureResponse(dup);
    expect(dupAdapted.ok).toBe(false);
    if (dupAdapted.ok) throw new Error('expected duplicate node ID failure');
    expect(dupAdapted.error.code).toBe('invalid_payload');

    // Direct extractMacOSAtoms also rejects duplicate node IDs
    const parsedValid = parseMacOSCaptureResponse(base);
    const craftedDup = {
      ...parsedValid,
      root: {
        ...parsedValid.root!,
        children: [...parsedValid.root!.children, parsedValid.root!.children[2]!],
      },
    };
    expect(() => extractMacOSAtoms(craftedDup)).toThrowError(MacOSCaptureAdapterError);

    // Out-of-window clippedLocalPt (negative left/right outside [0, 720])
    const outside = structuredClone(base);
    outside.root.children[2]!.clippedLocalPt = {
      left: -90,
      right: -10,
      width: 80,
      midX: -50,
      top: 20,
      bottom: 40,
      height: 20,
      midY: 30,
    };
    const outsideAdapted = adaptMacOSCaptureResponse(outside);
    expect(outsideAdapted.ok).toBe(false);
    if (outsideAdapted.ok) throw new Error('expected out-of-window clippedLocalPt failure');
    expect(outsideAdapted.error.code).toBe('invalid_payload');

    // Inconsistent clippedLocalPt (inside window, but does not match frameLocalPt ∩ window.frameLocalPt)
    const inconsistent = structuredClone(base);
    inconsistent.root.children[2]!.clippedLocalPt = {
      left: 10,
      right: 90,
      width: 80,
      midX: 50,
      top: 20,
      bottom: 40,
      height: 20,
      midY: 30,
    };
    const inconsistentAdapted = adaptMacOSCaptureResponse(inconsistent);
    expect(inconsistentAdapted.ok).toBe(false);
    if (inconsistentAdapted.ok) throw new Error('expected inconsistent clippedLocalPt failure');
    expect(inconsistentAdapted.error.code).toBe('invalid_payload');

    // Legitimate partial clipping across left edge (negative unclipped frameLocalPt.left, valid clippedLocalPt.left = 0)
    const partialLeft = structuredClone(base);
    const toolbar = partialLeft.root.children[1] as { children: Array<Record<string, unknown>> };
    const btn = toolbar.children[0]!;
    btn.frameGlobalPt = {
      left: 100,
      right: 172,
      width: 72,
      midX: 136,
      top: 116,
      bottom: 144,
      height: 28,
      midY: 130,
    };
    btn.frameLocalPt = {
      left: -20,
      right: 52,
      width: 72,
      midX: 16,
      top: 36,
      bottom: 64,
      height: 28,
      midY: 50,
    };
    btn.clippedLocalPt = {
      left: 0,
      right: 52,
      width: 52,
      midX: 26,
      top: 36,
      bottom: 64,
      height: 28,
      midY: 50,
    };
    btn.isClippedByWindow = true;
    const partialRes = adaptMacOSCaptureResponse(partialLeft);
    expect(partialRes.ok).toBe(true);
    if (!partialRes.ok) throw new Error('expected partial left clipping to succeed');
    expect(partialRes.snapshot.macos.clippedNodes).toHaveLength(1);
    expect(partialRes.snapshot.macos.clippedNodes[0]!.overflowEdges).toEqual([
      { direction: 'left', overflowPx: 20 },
    ]);
  });

  it('accepts legitimate 0.05/0.06/0.07pt clipped intersections on both axes without rejecting the window or faking optical ink, while rejecting 0pt, empty, negative, out-of-bounds, and inconsistent rects', async () => {
    const base = JSON.parse(await readFixtureText('retina-window-full.json')) as {
      window: {
        frameGlobalPt: { left: number; top: number; right: number; bottom: number; width: number; height: number };
        frameLocalPt: { left: number; top: number; right: number; bottom: number; width: number; height: number };
      };
      root: { children: Array<Record<string, unknown>> };
    };
    const winGlobal = base.window.frameGlobalPt;
    const winLocal = base.window.frameLocalPt;
    const png2x = makeSolidPng(1440, 920);
    const decoded2x = decodePng(png2x);

    const round2 = (n: number): number => {
      const r = Math.round(n * 100) / 100;
      return Object.is(r, -0) ? 0 : r;
    };
    const makeRect = (left: number, top: number, width: number, height: number) => {
      const l = round2(left);
      const t = round2(top);
      const w = round2(width);
      const h = round2(height);
      return {
        left: l,
        top: t,
        right: round2(l + w),
        bottom: round2(t + h),
        width: w,
        height: h,
        midX: round2(l + w / 2),
        midY: round2(t + h / 2),
      };
    };

    const buildEdgeButtonPayload = (axis: 'x-right' | 'x-left' | 'y-bottom' | 'y-top', visiblePt: number) => {
      const cloned = structuredClone(base);
      const btnW = 50;
      const btnH = 22;
      const localLeft =
        axis === 'x-right'
          ? winLocal.right - visiblePt
          : axis === 'x-left'
            ? winLocal.left - (btnW - visiblePt)
            : 120;
      const localTop =
        axis === 'y-bottom'
          ? winLocal.bottom - visiblePt
          : axis === 'y-top'
            ? winLocal.top - (btnH - visiblePt)
            : 120;
      const frameLocalPt = makeRect(localLeft, localTop, btnW, btnH);
      const frameGlobalPt = makeRect(winGlobal.left + localLeft, winGlobal.top + localTop, btnW, btnH);
      const clipLeft = Math.max(frameLocalPt.left, winLocal.left);
      const clipTop = Math.max(frameLocalPt.top, winLocal.top);
      const clipRight = Math.min(frameLocalPt.right, winLocal.right);
      const clipBottom = Math.min(frameLocalPt.bottom, winLocal.bottom);
      const clippedLocalPt = makeRect(
        clipLeft,
        clipTop,
        Math.max(0, clipRight - clipLeft),
        Math.max(0, clipBottom - clipTop),
      );
      cloned.root.children.push({
        id: `ax-sliver-${axis}-${visiblePt}`,
        parentId: 'ax-1',
        depth: 1,
        role: 'AXButton',
        subrole: null,
        roleCategory: 'button',
        title: 'Edge Action',
        label: 'Edge Action',
        identifier: `edge-btn-${axis}`,
        value: null,
        valueRedacted: false,
        enabled: true,
        focused: false,
        inTitlebar: false,
        inToolbar: false,
        inNavigation: false,
        isClippedByWindow: true,
        frameGlobalPt,
        frameLocalPt,
        clippedLocalPt,
        children: [],
      });
      return cloned;
    };

    const axes = ['x-right', 'x-left', 'y-bottom', 'y-top'] as const;
    const slivers = [0.05, 0.06, 0.07] as const;
    expect(axes).toHaveLength(4);
    for (const axis of axes) {
      for (const visiblePt of slivers) {
        const payload = buildEdgeButtonPayload(axis, visiblePt);
        const parsed = parseMacOSCaptureResponse(payload);
        const adapted = adaptMacOSCaptureResponse(payload, { screenshotPng: png2x });
        expect(adapted.ok, `${axis} ${visiblePt}pt should be accepted`).toBe(true);
        if (!adapted.ok) throw new Error(`${axis} ${visiblePt}pt unexpectedly failed`);

        expect(adapted.snapshot.atoms.some((a) => a.text === 'Refresh')).toBe(true);
        const sliverAtom = adapted.snapshot.atoms.find((a) => a.testId === `edge-btn-${axis}`);
        expect(sliverAtom).toBeDefined();
        if (axis === 'x-right' || axis === 'x-left') {
          expect(sliverAtom!.rect.width).toBeCloseTo(visiblePt, 2);
          expect(sliverAtom!.rect.height).toBe(22);
        } else {
          expect(sliverAtom!.rect.width).toBe(50);
          expect(sliverAtom!.rect.height).toBeCloseTo(visiblePt, 2);
        }
        expect(adapted.snapshot.macos.clippedNodes.some((n) => n.nodeId === `ax-sliver-${axis}-${visiblePt}`)).toBe(true);

        const directSnapshot = buildMacOSSnapshot(parsed, { screenshotPng: png2x });
        expect(directSnapshot.atoms.some((a) => a.testId === `edge-btn-${axis}`)).toBe(true);

        const analysis = analyzeAtomsAndOptical({
          atoms: adapted.snapshot.atoms,
          viewport: adapted.snapshot.viewport,
          platform: adapted.snapshot.platform,
          unit: adapted.snapshot.unit,
          scaleFactor: adapted.snapshot.scaleFactor,
          pageMeta: adapted.snapshot.pageMeta,
          decodedScreenshot: decoded2x,
          checkPillOptical: true,
        });
        expect(
          analysis.findings.some((f) => f.axis === 'optical' && f.subject.id === sliverAtom!.id),
        ).toBe(false);
        const directOptical = analyzePillOpticalAlignment(
          [sliverAtom!],
          decoded2x,
          adapted.snapshot.scaleFactor,
          adapted.snapshot.unit,
        );
        expect(directOptical.measurements).toHaveLength(0);
      }

      const zeroPayload = buildEdgeButtonPayload(axis, 0);
      expect(() => parseMacOSCaptureResponse(zeroPayload)).toThrowError(MacOSCaptureAdapterError);
      const zeroAdapted = adaptMacOSCaptureResponse(zeroPayload);
      expect(zeroAdapted.ok).toBe(false);
      if (zeroAdapted.ok) throw new Error(`${axis} 0pt unexpectedly succeeded`);
      expect(zeroAdapted.error.code).toBe('invalid_payload');
    }

    const emptyClip = buildEdgeButtonPayload('x-right', 0.05);
    const emptyClipNode = emptyClip.root.children[emptyClip.root.children.length - 1]!;
    emptyClipNode.clippedLocalPt = makeRect(winLocal.right, 120, 0, 22);
    expect(() => parseMacOSCaptureResponse(emptyClip)).toThrowError(MacOSCaptureAdapterError);

    const outsideSliver = buildEdgeButtonPayload('x-right', 0.05);
    const outsideSliverNode = outsideSliver.root.children[outsideSliver.root.children.length - 1]!;
    outsideSliverNode.clippedLocalPt = makeRect(winLocal.right, 120, 0.05, 22);
    expect(() => parseMacOSCaptureResponse(outsideSliver)).toThrowError(MacOSCaptureAdapterError);

    const inverted = buildEdgeButtonPayload('x-right', 0.05);
    const invertedNode = inverted.root.children[inverted.root.children.length - 1]!;
    invertedNode.clippedLocalPt = {
      left: 720,
      right: 719.99,
      width: 0,
      midX: 720,
      top: 120,
      bottom: 142,
      height: 22,
      midY: 131,
    };
    expect(() => parseMacOSCaptureResponse(inverted)).toThrowError(MacOSCaptureAdapterError);

    const validParsed = parseMacOSCaptureResponse(buildEdgeButtonPayload('x-right', 0.05));
    const targetChild = validParsed.root!.children[validParsed.root!.children.length - 1]!;

    const directNegative = {
      ...validParsed,
      root: {
        ...validParsed.root!,
        children: [
          ...validParsed.root!.children.slice(0, -1),
          {
            ...targetChild,
            clippedLocalPt: { ...targetChild.clippedLocalPt, width: -0.05 },
          },
        ],
      },
    };
    expect(() => extractMacOSAtoms(directNegative)).toThrowError(MacOSCaptureAdapterError);

    const directInconsistent = {
      ...validParsed,
      root: {
        ...validParsed.root!,
        children: [
          ...validParsed.root!.children.slice(0, -1),
          {
            ...targetChild,
            clippedLocalPt: { ...targetChild.clippedLocalPt, midX: 500 },
          },
        ],
      },
    };
    expect(() => extractMacOSAtoms(directInconsistent)).toThrowError(MacOSCaptureAdapterError);
  });
});
