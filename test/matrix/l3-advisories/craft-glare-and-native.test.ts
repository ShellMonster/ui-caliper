import { describe, expect, it } from 'vitest';
import { parseAndroidUiAutomatorXml } from '../../../src/adapters/android/extract.js';
import { parseIosAccessibilityTree } from '../../../src/adapters/ios/extract.js';
import { adaptMacOSCaptureResponse } from '../../../src/adapters/macos/mapper/snapshot.js';
import { evaluateLayoutCraftAdvisories } from '../../../src/core/advisories/craft-layout.js';
import { analyzeDarkSurfaceGlare } from '../../../src/core/optical/dark-surface-glare.js';
import { analyzeAtomsAndOptical } from '../../../src/core/pipeline.js';
import { encodePng, type PixelImage } from '../../../src/core/png-codec.js';
import type { VisualAtom } from '../../../src/core/types/atom.js';
import type { BoxRect } from '../../../src/core/types/bounds.js';
import { analyzeCaptureSnapshot } from '../../../src/runtime/node-pipeline.js';
import { compileSceneAllPlatforms, type SceneSpec } from '../../kit/scene-dsl/index.js';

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

function makeIconAtom(id: string, rect: BoxRect): VisualAtom {
  return {
    id,
    kind: 'control',
    subKind: 'button',
    tag: 'button',
    controlTag: 'icon-button',
    label: id,
    text: '',
    selector: `#${id}`,
    regionId: 'main',
    directParentId: 'toolbar',
    ancestorAtomIds: [],
    hasDistinctSurface: true,
    isGraphicControl: true,
    rect,
  };
}

/**
 * Renders a dark canvas containing a rounded colorful portrait/photo avatar with:
 * - A >= 225 logical sq px continuous white highlight core (26x26 -> eroded 20x20 = 400 sq px, brightRatio ~0.215 >= 0.20)
 * - Natural colorful/midtone pixels >= 45% of ROI (~78%)
 * - Colorful non-white outer border (borderBrightRatio = 0 < 0.72), OR optional white sticker border (borderBrightRatio = 1.0)
 */
function makeDarkCanvasWithPhotoAvatar(
  width: number,
  height: number,
  avatarRect: BoxRect,
  withWhiteStickerBorder = false,
): PixelImage {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    data[i * 4] = 14;
    data[i * 4 + 1] = 17;
    data[i * 4 + 2] = 24;
    data[i * 4 + 3] = 255;
  }

  const x0 = Math.floor(avatarRect.left);
  const y0 = Math.floor(avatarRect.top);
  const w = Math.floor(avatarRect.width);
  const h = Math.floor(avatarRect.height);

  for (let ly = 0; ly < h; ly++) {
    for (let lx = 0; lx < w; lx++) {
      const idx = ((y0 + ly) * width + (x0 + lx)) * 4;
      const onBorder = lx < 3 || lx >= w - 3 || ly < 3 || ly >= h - 3;
      const inWhiteCore = lx >= 15 && lx < 41 && ly >= 10 && ly < 36; // 26x26 = 676 px (eroded core 20x20 = 400 >= 225)

      if (inWhiteCore || (withWhiteStickerBorder && onBorder)) {
        data[idx] = 252;
        data[idx + 1] = 252;
        data[idx + 2] = 252;
      } else if (ly < h / 2) {
        // Vibrant sky blue: maxC=196, minC=56, diff=140 (> 22% of maxC) -> colorfulOrMidtone
        data[idx] = 56;
        data[idx + 1] = 138;
        data[idx + 2] = 196;
      } else {
        // Warm portrait tone: maxC=214, minC=112, diff=102 (> 22% of maxC) -> colorfulOrMidtone
        data[idx] = 214;
        data[idx + 1] = 146;
        data[idx + 2] = 112;
      }
      data[idx + 3] = 255;
    }
  }
  return { width, height, data };
}

function makeDarkCanvasWithSticker(width: number, height: number, stickerRect: BoxRect): PixelImage {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    data[i * 4] = 12;
    data[i * 4 + 1] = 15;
    data[i * 4 + 2] = 22;
    data[i * 4 + 3] = 255;
  }
  for (let y = Math.floor(stickerRect.top); y < Math.ceil(stickerRect.bottom); y++) {
    for (let x = Math.floor(stickerRect.left); x < Math.ceil(stickerRect.right); x++) {
      const idx = (y * width + x) * 4;
      data[idx] = 252;
      data[idx + 1] = 252;
      data[idx + 2] = 252;
      data[idx + 3] = 255;
    }
  }
  return { width, height, data };
}

describe('L3 #095 dark-icon-glare-patch — rounded colorful photo/portrait avatar 0 FP (kills W2-M16)', () => {
  it('exempts colorful portrait/photo avatar with bright core >= 225sq px & colorful border while catching white-bordered sticker', () => {
    const avatarRect = box(80, 80, 56, 56);
    const avatarAtom = makeIconAtom('photo-avatar', avatarRect);

    // 1. Natural colorful portrait/photo avatar (colorfulOrMidtone ~78% >= 45%, borderBrightRatio = 0 < 0.72) -> 0 FP!
    // Unconditional precondition: state === 'measured' && roisEvaluated === 1
    const photoImg = makeDarkCanvasWithPhotoAvatar(240, 240, avatarRect, false);
    const photoGlare = analyzeDarkSurfaceGlare({
      screenshot: photoImg,
      atoms: [avatarAtom],
      viewport: { width: 240, height: 240 },
      scaleFactor: 1,
    });
    expect(photoGlare.state).toBe('measured');
    expect(photoGlare.roisEvaluated).toBe(1);
    expect(photoGlare.patches).toEqual([]);

    const photoCraft = evaluateLayoutCraftAdvisories({ darkSurfaceGlare: photoGlare });
    expect(photoCraft.items.some((i) => i.id === 'dark-icon-glare-patch')).toBe(false);

    // 2. Same avatar wrapped in a flat white sticker border (borderBrightRatio = 1.0 >= 0.72) -> MUST fire!
    const stickerFramedImg = makeDarkCanvasWithPhotoAvatar(240, 240, avatarRect, true);
    const framedGlare = analyzeDarkSurfaceGlare({
      screenshot: stickerFramedImg,
      atoms: [avatarAtom],
      viewport: { width: 240, height: 240 },
      scaleFactor: 1,
    });
    expect(framedGlare.state).toBe('measured');
    expect(framedGlare.roisEvaluated).toBe(1);
    expect(framedGlare.patches).toHaveLength(1);
    expect(framedGlare.patches[0].atomId).toBe('photo-avatar');

    const framedCraft = evaluateLayoutCraftAdvisories({ darkSurfaceGlare: framedGlare });
    expect(framedCraft.items.some((i) => i.id === 'dark-icon-glare-patch')).toBe(true);
  });
});

describe('L3 craft native 3-platform parsers — #090/#091/#093/#095 genuinely evaluated on Android, iOS & macOS', () => {
  it('evaluates type-scale-sprawl, workspace heading/body imbalance, vertical-rhythm-gap-outlier & dark-icon-glare-patch across Android/iOS/macOS', async () => {
    const fontSteps = [12, 13, 14, 14, 15, 16, 17.5, 19, 21, 24, 14, 14];
    const cardTops = [340, 406, 472, 562, 628]; // h=58 (>=56 iOS card min) -> gaps [8, 8, 32, 8] (MAD outlier!)
    const iconRect = { x: 320, y: 24, width: 44, height: 44 };

    const scene: SceneSpec = {
      id: 'l3-native-craft-full',
      title: 'L3 Native Craft Full',
      viewport: { width: 400, height: 720 },
      elements: [
        {
          id: 'page-title',
          kind: 'heading',
          rect: { x: 20, y: 20, width: 280, height: 44 },
          text: 'Workspace Overview Title',
          aria: { level: 1 },
          typography: { fontSize: 56, fontWeight: 700 },
        },
        ...fontSteps.map((fs, i) => ({
          id: `txt-${i}`,
          kind: 'text' as const,
          rect: { x: 20, y: 74 + i * 21, width: 280, height: 18 },
          // >28 chars so native adapters classify as body-prose instead of caption-meta
          text: `Workspace prose telemetry paragraph line number ${i}`,
          typography: { fontSize: fs },
        })),
        {
          id: 'card-stack',
          kind: 'container',
          rect: { x: 20, y: 332, width: 340, height: 360 },
          children: cardTops.map((top, i) => ({
            id: `stack-card-${i}`,
            kind: 'card' as const,
            rect: { x: 20, y: top, width: 320, height: 58 },
            text: `Row Card ${i}`,
            surface: { backgroundColor: '#1e293b', borderColor: '#334155', borderWidth: 1, distinct: true },
            children: [
              {
                id: `card-a-${i}`,
                kind: 'text' as const,
                rect: { x: 32, y: top + 8, width: 200, height: 18 },
                text: `Metric ${i}`,
                typography: { fontSize: 14 },
              },
              {
                id: `card-b-${i}`,
                kind: 'text' as const,
                rect: { x: 32, y: top + 30, width: 200, height: 18 },
                text: `Status ${i}`,
                typography: { fontSize: 12 },
              },
            ],
          })),
        },
        {
          id: 'native-sticker',
          kind: 'icon-button',
          rect: iconRect,
          surface: { backgroundColor: '#ffffff', distinct: true },
        },
      ],
    };

    const bundle = compileSceneAllPlatforms(scene, { androidDensity: 2 });
    const darkImg1x = makeDarkCanvasWithSticker(400, 720, box(iconRect.x, iconRect.y, iconRect.width, iconRect.height));
    const darkImg2x = makeDarkCanvasWithSticker(
      800,
      1440,
      box(iconRect.x * 2, iconRect.y * 2, iconRect.width * 2, iconRect.height * 2),
    );

    const assertNativeCraftEvaluated = (
      platformLabel: string,
      advisories: ReturnType<typeof analyzeAtomsAndOptical>['advisories'],
      expectHeadingImbalance: boolean,
    ) => {
      expect(advisories?.state, `${platformLabel} advisories state`).toBe('measured');
      const skipIds = new Set((advisories!.ruleSkips ?? []).map((s) => s.id));
      expect(skipIds.has('type-scale-sprawl'), `${platformLabel} #090 must be evaluated`).toBe(false);
      expect(skipIds.has('vertical-rhythm-gap-outlier'), `${platformLabel} #093 must be evaluated`).toBe(false);
      expect(skipIds.has('dark-icon-glare-patch'), `${platformLabel} #095 must be evaluated`).toBe(false);

      const firedIds = new Set(advisories!.items.map((i) => ('id' in i ? i.id : '')));
      expect(firedIds.has('type-scale-sprawl'), `${platformLabel} #090 fired`).toBe(true);
      expect(firedIds.has('vertical-rhythm-gap-outlier'), `${platformLabel} #093 fired`).toBe(true);
      expect(firedIds.has('dark-icon-glare-patch'), `${platformLabel} #095 fired`).toBe(true);
      if (expectHeadingImbalance) {
        expect(skipIds.has('workspace-heading-body-scale-imbalance'), `${platformLabel} #091 must be evaluated`).toBe(false);
        expect(firedIds.has('workspace-heading-body-scale-imbalance'), `${platformLabel} #091 fired`).toBe(true);
      } else {
        expect(
          firedIds.has('workspace-heading-body-scale-imbalance'),
          `${platformLabel} #091 must not fire without promoted page-title role`,
        ).toBe(false);
      }
    };

    const promoteTitleRole = (samples: readonly NonNullable<typeof andParsed.typographySamples>[number][] | undefined) =>
      (samples ?? []).map((s) =>
        s.label === 'Workspace Overview Title' ? { ...s, role: 'page-title' as const } : s,
      );

    // 1. Android UIAutomator XML parser (raw -> #090/#093/#095 evaluated & fired; with page-title role -> #091 also fired)
    const andParsed = parseAndroidUiAutomatorXml(bundle.androidXml, {
      screenWidthPx: 800,
      screenHeightPx: 1440,
      density: 2,
    });
    const andRawRes = analyzeAtomsAndOptical({
      atoms: andParsed.atoms,
      viewport: andParsed.viewport,
      platform: 'android',
      unit: 'dp',
      scaleFactor: 2,
      decodedScreenshot: darkImg2x,
      typographySamples: andParsed.typographySamples,
      analyzerOptions: { advisories: 'craft', surface: 'app-workspace' },
    });
    assertNativeCraftEvaluated('android-raw', andRawRes.advisories, false);
    const andFullRes = analyzeAtomsAndOptical({
      atoms: andParsed.atoms,
      viewport: andParsed.viewport,
      platform: 'android',
      unit: 'dp',
      scaleFactor: 2,
      decodedScreenshot: darkImg2x,
      typographySamples: promoteTitleRole(andParsed.typographySamples),
      analyzerOptions: { advisories: 'craft', surface: 'app-workspace' },
    });
    assertNativeCraftEvaluated('android-full', andFullRes.advisories, true);

    // 2. iOS Accessibility Tree parser
    const iosParsed = parseIosAccessibilityTree(bundle.iosTree, { screenWidthPt: 400, screenHeightPt: 720 });
    const iosRawRes = analyzeAtomsAndOptical({
      atoms: iosParsed.atoms,
      viewport: iosParsed.viewport,
      platform: 'ios',
      unit: 'pt',
      scaleFactor: 1,
      decodedScreenshot: darkImg1x,
      typographySamples: iosParsed.typographySamples,
      analyzerOptions: { advisories: 'craft', surface: 'app-workspace' },
    });
    assertNativeCraftEvaluated('ios-raw', iosRawRes.advisories, false);
    const iosFullRes = analyzeAtomsAndOptical({
      atoms: iosParsed.atoms,
      viewport: iosParsed.viewport,
      platform: 'ios',
      unit: 'pt',
      scaleFactor: 1,
      decodedScreenshot: darkImg1x,
      typographySamples: promoteTitleRole(iosParsed.typographySamples),
      analyzerOptions: { advisories: 'craft', surface: 'app-workspace' },
    });
    assertNativeCraftEvaluated('ios-full', iosFullRes.advisories, true);

    // 3. macOS Capture Snapshot parser (real 2x Retina PNG buffer decoded through node-pipeline)
    const macAdapted = adaptMacOSCaptureResponse(bundle.macosCapture);
    expect(macAdapted.ok).toBe(true);
    if (!macAdapted.ok) throw new Error(macAdapted.error.message);
    const macSnapWithPng = {
      ...macAdapted.snapshot,
      rawScreenshotPng: encodePng(darkImg2x),
    };
    const macRawRes = await analyzeCaptureSnapshot(macSnapWithPng, {
      analyzerOptions: { advisories: 'craft', surface: 'app-workspace' },
      checkPillOptical: true,
    });
    assertNativeCraftEvaluated('macos-raw', macRawRes.analysis.advisories, false);
    const macFullRes = await analyzeCaptureSnapshot(
      {
        ...macSnapWithPng,
        typographySamples: promoteTitleRole(macAdapted.snapshot.typographySamples),
      },
      {
        analyzerOptions: { advisories: 'craft', surface: 'app-workspace' },
        checkPillOptical: true,
      },
    );
    assertNativeCraftEvaluated('macos-full', macFullRes.analysis.advisories, true);
  });
});
