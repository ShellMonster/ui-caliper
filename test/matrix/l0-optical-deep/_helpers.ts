import { makeBoxRect } from '../../../src/core/geometry.js';
import { analyzeAtomsAndOptical } from '../../../src/core/pipeline.js';
import type { PixelImage } from '../../../src/core/png-codec.js';
import type { VisualAtom } from '../../../src/core/types/atom.js';
import type { CoordUnit, PlatformKind } from '../../../src/core/types/base.js';
import type { BoxRect } from '../../../src/core/types/bounds.js';
import type { ExtractedPageContext } from '../../../src/core/types/observation.js';
import type { Witness } from '../../../src/core/types/paint.js';
import type { SynthRenderOutput } from '../../kit/pixel-synth/index.js';

export function rectOf(left: number, top: number, width: number, height: number): BoxRect {
  return makeBoxRect(left, top, left + width, top + height);
}

/**
 * Zero-copy view from pixel-synth RGBA output into PixelImage for sub-millisecond pure-Node tests.
 */
export function synthToPixelImage(out: SynthRenderOutput): PixelImage {
  return {
    width: out.width,
    height: out.height,
    data: out.rgba,
  };
}

export function makeOpticalControlAtom(
  id: string,
  rect: BoxRect,
  overrides: Partial<VisualAtom> = {},
): VisualAtom {
  const text = overrides.text ?? id;
  return {
    id,
    kind: 'control',
    subKind: 'button',
    tag: 'button',
    label: `button "${text}"`,
    text,
    selector: `#${id}`,
    regionId: 'main',
    ancestorAtomIds: [],
    hasDistinctSurface: true,
    isPillCandidate: true,
    fontSizePx: 14,
    fontWeight: 500,
    rect,
    ...overrides,
  };
}

export function makeOpticalCardAtom(
  id: string,
  rect: BoxRect,
  overrides: Partial<VisualAtom> = {},
): VisualAtom {
  return {
    id,
    kind: 'card',
    subKind: 'card',
    tag: 'section',
    label: `card "${id}"`,
    selector: `#${id}`,
    regionId: 'main',
    ancestorAtomIds: [],
    hasDistinctSurface: true,
    rect,
    ...overrides,
  };
}

export function makeOpticalContext(options: {
  readonly width: number;
  readonly height: number;
  readonly scaleFactor?: number;
  readonly unit?: CoordUnit;
  readonly platform?: PlatformKind;
  readonly frameId?: string;
  readonly atoms?: readonly VisualAtom[];
  readonly witnesses?: readonly Witness[];
  readonly witnessesTruncated?: boolean;
  readonly masks?: readonly BoxRect[];
  readonly masksTruncated?: boolean;
}): ExtractedPageContext {
  const scaleFactor = options.scaleFactor ?? 1;
  const unit = options.unit ?? 'px';
  const platform = options.platform ?? 'web';
  const frameId = options.frameId ?? 'doc:0';
  return {
    key: {
      ordinal: 0,
      requested: 'https://optical-deep.local/scene',
      effective: 'https://optical-deep.local/scene',
      platform,
      profile: 'desktop',
      width: options.width,
      height: options.height,
      scheme: 'light',
      motion: 'no-preference',
      step: 0,
      fold: 0,
      scrollX: 0,
      scrollY: 0,
      layerPath: ['base'],
    },
    generation: 1,
    frameId,
    unit,
    scaleFactor,
    scopes: [
      {
        id: frameId,
        kind: 'document',
        compareGroup: 'main',
        transform: [1, 0, 0, 1, 0, 0],
        clip: rectOf(0, 0, options.width, options.height),
      },
    ],
    atoms: options.atoms ?? [],
    targets: { state: 'not-run', reason: 'guidelines-off' },
    witnesses: {
      state: 'measured',
      data: options.witnesses ?? [],
      truncated: options.witnessesTruncated ?? false,
    },
    masks: {
      state: 'measured',
      data: options.masks ?? [],
      truncated: options.masksTruncated ?? false,
    },
    styles: { state: 'not-run', reason: 'optical-deep' },
    workspace: { state: 'not-run', reason: 'advisories-off' },
    stats: {},
  };
}

export function runOpticalPipeline(options: {
  readonly atoms: readonly VisualAtom[];
  readonly image: PixelImage;
  readonly viewport: { readonly width: number; readonly height: number };
  readonly scaleFactor?: number;
  readonly platform?: PlatformKind;
  readonly unit?: CoordUnit;
  readonly opticalV2?: boolean;
  readonly extendedContext?: ExtractedPageContext;
  readonly pillOpticalOptions?: Parameters<typeof analyzeAtomsAndOptical>[0]['pillOpticalOptions'];
}) {
  return analyzeAtomsAndOptical({
    atoms: options.atoms,
    viewport: options.viewport,
    platform: options.platform ?? 'web',
    unit: options.unit ?? 'px',
    scaleFactor: options.scaleFactor ?? 1,
    stats: { probedOpticalAtomIds: options.atoms.map((a) => a.id) },
    decodedScreenshot: options.image,
    checkPillOptical: true,
    ...(options.pillOpticalOptions ? { pillOpticalOptions: options.pillOpticalOptions } : {}),
    ...(options.opticalV2
      ? {
          opticalV2: true,
          extendedContext:
            options.extendedContext ??
            makeOpticalContext({
              width: options.viewport.width,
              height: options.viewport.height,
              scaleFactor: options.scaleFactor ?? 1,
              unit: options.unit ?? 'px',
              platform: options.platform ?? 'web',
              atoms: options.atoms,
            }),
        }
      : {}),
  });
}
