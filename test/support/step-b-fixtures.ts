import type { VisualAtom } from '../../src/core/types/atom.js';
import type { CoordUnit, PlatformKind } from '../../src/core/types/base.js';
import type { BoxRect } from '../../src/core/types/bounds.js';
import type {
  ExtractedPageContext,
  ObservationKey,
} from '../../src/core/types/observation.js';
import type { PaintRef, PixelDemand } from '../../src/core/types/paint.js';
import type { ObservationScope } from '../../src/core/types/scope.js';

export function deepFreeze<T>(value: T): Readonly<T> {
  if (value && typeof value === 'object') {
    Object.freeze(value);
    for (const key of Object.keys(value as Record<string, unknown>)) {
      deepFreeze((value as Record<string, unknown>)[key]);
    }
  }
  return value;
}

export function makeBoxRect(
  left: number,
  top: number,
  width: number,
  height: number,
): BoxRect {
  return Object.freeze({
    left,
    top,
    right: left + width,
    bottom: top + height,
    width,
    height,
    midX: left + width / 2,
    midY: top + height / 2,
  });
}

export function makeFrozenAtom(
  id: string,
  rect: BoxRect,
  overrides: Partial<Omit<VisualAtom, 'id' | 'rect'>> = {},
): VisualAtom {
  return deepFreeze<VisualAtom>({
    id,
    kind: 'control',
    subKind: 'button',
    tag: 'button',
    label: `button "${id}"`,
    selector: `#${id}`,
    regionId: 'main',
    ancestorAtomIds: [],
    rect,
    ...overrides,
  });
}

export function makeFrozenPaintRef(
  id: string,
  rect: BoxRect,
  overrides: Partial<Omit<PaintRef, 'id' | 'rect'>> = {},
): PaintRef {
  return deepFreeze<PaintRef>({
    id,
    scope: 'doc:0',
    container: 'main',
    selector: `#${id}`,
    rect,
    ...overrides,
  });
}

export function makeFrozenObservationScope(
  id = 'doc:0',
  width = 1280,
  height = 800,
  overrides: Partial<ObservationScope> = {},
): ObservationScope {
  return deepFreeze<ObservationScope>({
    id,
    kind: 'document',
    compareGroup: 'main',
    transform: [1, 0, 0, 1, 0, 0],
    clip: makeBoxRect(0, 0, width, height),
    ...overrides,
  });
}

export function makeDefaultPixelDemand(
  overrides: Partial<PixelDemand> = {},
): PixelDemand {
  return Object.freeze({
    pill: true,
    action: false,
    chart: false,
    fallback: false,
    focus: false,
    artifacts: false,
    ...overrides,
  });
}

export function makeFrozenPageContext<StyleFacts = unknown, WorkspaceFacts = unknown>(
  overrides: Partial<ExtractedPageContext<StyleFacts, WorkspaceFacts>> & {
    readonly platform?: PlatformKind;
    readonly unit?: CoordUnit;
    readonly width?: number;
    readonly height?: number;
  } = {},
): ExtractedPageContext<StyleFacts, WorkspaceFacts> {
  const width = overrides.width ?? 1280;
  const height = overrides.height ?? 800;
  const platform = overrides.platform ?? 'web';
  const unit = overrides.unit ?? 'px';
  const key: ObservationKey = overrides.key ?? {
    ordinal: 0,
    requested: 'https://fixture.invalid/',
    effective: 'https://fixture.invalid/',
    platform,
    profile: '13inch',
    width,
    height,
    scheme: 'no-preference',
    motion: 'no-preference',
    step: 0,
    fold: 0,
    scrollX: 0,
    scrollY: 0,
    layerPath: ['base'],
  };
  return deepFreeze<ExtractedPageContext<StyleFacts, WorkspaceFacts>>({
    key,
    generation: overrides.generation ?? 1,
    frameId: overrides.frameId ?? 'frame:0',
    unit,
    scaleFactor: overrides.scaleFactor ?? 1,
    scopes: overrides.scopes ?? [makeFrozenObservationScope('doc:0', width, height)],
    layer: overrides.layer,
    atoms: overrides.atoms ?? [],
    facts: overrides.facts ?? [],
    targets: overrides.targets ?? { state: 'not-run', reason: 'disabled' },
    masks: overrides.masks ?? { state: 'measured', data: [], truncated: false },
    witnesses: overrides.witnesses ?? { state: 'not-run', reason: 'disabled' },
    styles: overrides.styles ?? { state: 'not-run', reason: 'disabled' },
    workspace: overrides.workspace ?? { state: 'not-run', reason: 'disabled' },
    pageMeta: overrides.pageMeta,
    safeArea: overrides.safeArea,
    margins: overrides.margins,
    stats: overrides.stats ?? {},
  });
}
