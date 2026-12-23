import type { VisualAtom } from '../../src/core/types/atom.js';
import type { CoordUnit, PlatformKind } from '../../src/core/types/base.js';
import type { BoxRect } from '../../src/core/types/bounds.js';
import type {
  ExtractedPageContext,
  ObservationKey,
} from '../../src/core/types/observation.js';
import type { PaintRef, PixelDemand, Witness } from '../../src/core/types/paint.js';
import type { ObservationScope } from '../../src/core/types/scope.js';

export {
  compileTestBrowserEntry,
  type CompiledTestBrowserEntry,
} from './browser-test-compiler.js';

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

/** Frozen Step B fixture: frameless low-contrast action link witness (B1 -> B2 contract). */
export function makeFrozenActionFixture(): Readonly<{
  readonly context: ExtractedPageContext;
  readonly witness: Extract<Witness, { readonly kind: 'action' }>;
  readonly demand: PixelDemand;
}> {
  const rect = makeBoxRect(640, 120, 68, 28);
  const line = makeBoxRect(648, 126, 52, 16);
  const subject = makeFrozenPaintRef('W-action-1', rect, {
    container: 'row-actions',
    selector: 'tr:nth-child(1) a.action-delete',
  });
  const witness: Extract<Witness, { readonly kind: 'action' }> = deepFreeze({
    kind: 'action',
    subject,
    frameId: 'frame:0',
    lines: [line],
    size: 14,
    weight: 400,
    wall: false,
    enabled: true,
  });
  const context = makeFrozenPageContext({
    witnesses: { state: 'measured', data: [witness], truncated: false },
  });
  return deepFreeze({
    context,
    witness,
    demand: makeDefaultPixelDemand({ action: true }),
  });
}

/** Frozen Step B fixture: sibling text occluded behind opaque sibling image (B1 contract). */
export function makeFrozenCoverFixture(): Readonly<{
  readonly context: ExtractedPageContext;
  readonly witness: Extract<Witness, { readonly kind: 'cover' }>;
}> {
  const tagRect = makeBoxRect(28, 28, 44, 20);
  const thumbRect = makeBoxRect(20, 20, 320, 190);
  const subject = makeFrozenPaintRef('W-cover-tag', tagRect, {
    container: 'card-1',
    selector: 'article.media-card > span.tag',
  });
  const front = makeFrozenPaintRef('W-cover-img', thumbRect, {
    container: 'card-1',
    selector: 'article.media-card > img.thumb',
    atomId: 'A-thumb-1',
  });
  const witness: Extract<Witness, { readonly kind: 'cover' }> = deepFreeze({
    kind: 'cover',
    subject,
    front,
    frameId: 'frame:0',
    lines: [makeBoxRect(32, 30, 36, 16)],
    overlap: tagRect,
    rays: 5,
    sameFront: 5,
    opaque: 'solid',
  });
  const context = makeFrozenPageContext({
    atoms: [
      makeFrozenAtom('A-thumb-1', thumbRect, {
        kind: 'card',
        subKind: undefined,
        tag: 'img',
        selector: front.selector,
      }),
    ],
    witnesses: { state: 'measured', data: [witness], truncated: false },
  });
  return deepFreeze({ context, witness });
}

/** Frozen Step B fixture: empty chart plot canvas with axes and legend (B1 contract). */
export function makeFrozenPlotFixture(): Readonly<{
  readonly context: ExtractedPageContext;
  readonly witness: Extract<Witness, { readonly kind: 'plot' }>;
  readonly demand: PixelDemand;
}> {
  const canvasRect = makeBoxRect(40, 160, 640, 260);
  const plotRect = makeBoxRect(90, 190, 560, 190);
  const subject = makeFrozenPaintRef('W-plot-1', canvasRect, {
    container: 'chart-card',
    selector: '#daily-trend canvas',
  });
  const witness: Extract<Witness, { readonly kind: 'plot' }> = deepFreeze({
    kind: 'plot',
    subject,
    frameId: 'frame:0',
    plot: plotRect,
    ticks: 5,
    legend: true,
    axis: 'dom',
    empty: 'no',
    exclude: [makeBoxRect(90, 376, 560, 4)],
  });
  const context = makeFrozenPageContext({
    witnesses: { state: 'measured', data: [witness], truncated: false },
  });
  return deepFreeze({
    context,
    witness,
    demand: makeDefaultPixelDemand({ chart: true }),
  });
}

/** Frozen Step B fixture: mid-token ISO date break across two rendered lines (B1 contract). */
export function makeFrozenBreakFixture(): Readonly<{
  readonly context: ExtractedPageContext;
  readonly witness: Extract<Witness, { readonly kind: 'break' }>;
}> {
  const cellRect = makeBoxRect(240, 200, 72, 40);
  const subject = makeFrozenPaintRef('W-break-1', cellRect, {
    container: 'table-1',
    selector: 'td.date-col',
  });
  const witness: Extract<Witness, { readonly kind: 'break' }> = deepFreeze({
    kind: 'break',
    subject,
    frameId: 'frame:0',
    token: 'date',
    length: 10,
    offset: 8,
    lines: [makeBoxRect(244, 204, 62, 16), makeBoxRect(244, 222, 18, 16)],
  });
  const context = makeFrozenPageContext({
    witnesses: { state: 'measured', data: [witness], truncated: false },
  });
  return deepFreeze({ context, witness });
}

/** Frozen Step B fixture: right-pinned sticky column clipping adjacent header text (B1 contract). */
export function makeFrozenPinFixture(): Readonly<{
  readonly context: ExtractedPageContext;
  readonly witness: Extract<Witness, { readonly kind: 'pin' }>;
}> {
  const headerRect = makeBoxRect(1140, 96, 84, 36);
  const pinRect = makeBoxRect(1180, 96, 120, 36);
  const subject = makeFrozenPaintRef('W-pin-header', headerRect, {
    container: 'table-1',
    selector: 'th.col-threshold',
  });
  const pin = makeFrozenPaintRef('W-pin-actions', pinRect, {
    container: 'table-1',
    selector: 'th.col-actions',
  });
  const witness: Extract<Witness, { readonly kind: 'pin' }> = deepFreeze({
    kind: 'pin',
    subject,
    pin,
    frameId: 'frame:0',
    side: 'right',
    run: makeBoxRect(1152, 106, 56, 16),
    cut: makeBoxRect(1180, 106, 28, 16),
    scroll: 0,
    extent: 280,
  });
  const context = makeFrozenPageContext({
    witnesses: { state: 'measured', data: [witness], truncated: false },
  });
  return deepFreeze({ context, witness });
}
