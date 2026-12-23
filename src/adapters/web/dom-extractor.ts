import { validateBoxRect, validateViewportDimensions } from '../../core/geometry.js';
import type { VisualAtom } from '../../core/types/atom.js';
import type { AtomKind } from '../../core/types/base.js';
import type { BoxRect } from '../../core/types/bounds.js';
import type { ContainerOverflowSignal, DistortedImageSignal, OccludedControlSignal, PageDomMeta, TableColumnDriftSignal } from '../../core/types/signals.js';

export interface DomExtractOptions {
  /** Only extract atoms visible within viewport & clipping scroll ancestors +/- overscanPx. Default: true */
  readonly viewportOnly?: boolean;
  /** Overscan margin around viewport (px). Default: 120 */
  readonly overscanPx?: number;
  /** Hard cap on atoms returned. Default: 1200 */
  readonly maxAtoms?: number;
  /** Hard cap on DOM nodes visited. Default: 15000 */
  readonly maxDomNodesVisited?: number;
  /** Maximum visible rows sampled per <tbody> / [role="rowgroup"] / virtual list container. Default: 20 */
  readonly maxRowsPerTable?: number;
  /** Optional custom CSS selectors recognized as cards (appended to built-in cross-framework heuristics). */
  readonly cardSelectors?: readonly string[];
  /** Optional custom CSS selectors recognized as card headers. */
  readonly headerSelectors?: readonly string[];
  /** Restrict DOM extraction strictly to this container subtree (isolates overlays/dropdowns/tab-panels from underlying page). */
  readonly rootSelector?: string;
  /** Exclude visible modal/drawer/listbox/menu overlays and force extraction from `<main>`/`<body>` (used for base layer isolation). Default: false */
  readonly excludeOverlays?: boolean;
  /** Extract dropdown/menu option items (`[role="option"]`, `[role="menuitem*"]`, clickable `li`) as controls with pill optical checks. Default: false */
  readonly includeOverlayOptions?: boolean;
}

export interface DomExtractResult {
  readonly webTargets?: VisualAtom[];
  readonly webTargetsTruncated?: boolean;
  /** Present only when the pre-cull T1 budget stopped the scan. Probes include cached rays. */
  readonly webTargetBudget?: { readonly attempted: number; readonly probes: number };
  readonly viewport: { readonly width: number; readonly height: number };
  readonly atoms: VisualAtom[];
  readonly pageMeta?: PageDomMeta;
  /** Viewport logical rects of opaque fixed/sticky overlays occluding optical candidates on this layer. */
  readonly opticalOcclusions?: readonly BoxRect[];
  readonly stats: {
    readonly domNodesVisited: number;
    readonly prunedSubtrees: number;
    readonly tableRowsSampled: number;
    readonly virtualItemsSampled: number;
    readonly extractTimeMs: number;
  } & (SamplingEvidence | { readonly [K in keyof SamplingEvidence]?: never });
}

interface SamplingEvidence {
  readonly samplingTruncated?: boolean;
  /** Reaching the cap does not prove that another atom exists. */
  readonly budgetReached: boolean;
  readonly stopReason: 'complete' | 'max-atoms' | 'max-dom-nodes' | 'max-visibility-nodes';
  readonly candidatesSampled: number;
  readonly probedOpticalAtomIds: readonly string[];
  readonly supplementalNodesVisited: number;
  readonly supplementalBudgetReached: boolean;
  readonly signalNodesIndexed: number;
  readonly textNodesScanned: number;
  readonly clipScanned: number;
}
type CurrentDomExtractResult = DomExtractResult & { readonly stats: SamplingEvidence };

/** Transport is opt-in at the evaluate boundary. Scanner options keep their object result. */
export interface ExtractVisualAtomsOptions extends DomExtractOptions {
  readonly includeWebTargets?: boolean;
  readonly returnJsonString?: boolean;
}

export type ExtractedVisualAtomsResult = DomExtractResult;

// The wire format has no nullable fields. Optional properties may be absent (JSON) or
// explicitly undefined (Playwright objects), but null is never a measurement.
type Check = (value: unknown, path: string) => boolean;
const string: Check = value => typeof value === 'string';
const boolean: Check = value => typeof value === 'boolean';
const finite: Check = Number.isFinite;
const count: Check = value => Number.isSafeInteger(value) && (value as number) >= 0;
const oneOf = (...values: string[]): Check => value => typeof value === 'string' && values.includes(value);
const array = (check: Check, max: number, exact = false): Check => (value, path) => {
  if (!Array.isArray(value)) return false;
  if (value.length > max || (exact && value.length !== max)) {
    throw new RangeError(`${path}.length must be ${exact ? '' : 'at most '}${max}`);
  }
  for (let i = 0; i < value.length; i++) {
    if (!check(value[i], `${path}[${i}]`)) throw new TypeError(`Invalid ${path}[${i}]`);
  }
  return true;
};
const record = (required: Record<string, Check>, optional: Record<string, Check> = {}): Check => {
  const keys = Object.keys(required);
  return (value, path) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
    if (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null) return false;
    const obj = value as Record<string, unknown>;
    for (const key of keys) {
      if (!Object.hasOwn(obj, key) || !required[key](obj[key], `${path}.${key}`)) {
        throw new TypeError(`Invalid ${path}.${key}`);
      }
    }
    for (const key of Object.getOwnPropertyNames(obj)) {
      if (Object.hasOwn(required, key)) continue;
      if (!Object.hasOwn(optional, key) || (obj[key] !== undefined && !optional[key](obj[key], `${path}.${key}`))) {
        throw new TypeError(`Invalid ${path}.${key}`);
      }
    }
    return true;
  };
};
const edges = { left: finite, top: finite, right: finite, bottom: finite };
const boxFields = record({ ...edges, width: finite, height: finite, midX: finite, midY: finite });
const box: Check = (value, path) => {
  if (!boxFields(value, path)) return false;
  validateBoxRect(path, value as BoxRect);
  return true;
};
const rgb = array(finite, 3, true);
const side = oneOf('top', 'right', 'bottom', 'left');
const source = oneOf('dom-layout', 'dom-paint', 'accessibility-tree', 'native-view', 'window-insets',
  'pixel-refined', 'explicit-config', 'heuristic-default');
const atom = record({
  id: string, kind: oneOf('control', 'card', 'heading', 'table'), tag: string, label: string,
  selector: string, regionId: string, ancestorAtomIds: array(string, 5000), rect: box,
}, {
  subKind: oneOf('button', 'field', 'segmented', 'pill', 'card', 'heading', 'table', 'label', 'nav-link'),
  text: string, role: string, testId: string, navGroupId: string, directParentId: string, siblingContainerId: string, controlGroupId: string,
  columnGroupId: string, formId: string, embeddedInFieldId: string, embeddedInControlId: string,
  associatedControlId: string, compoundExemptIds: array(string, 5000), fixedOverlayGroupId: string,
  controlTag: string, tableCellId: string, clippedFocusEdge: side,
  borderRadiusPx: finite, topBorderRadiusPx: finite, bottomBorderRadiusPx: finite, bottomIndicatorPx: finite,
  wrappedLineCount: count, fontSizePx: finite, fontWeight: finite, visualBelowGapPx: finite, textRightPx: finite,
  precedingFlowTextSpanPx: finite,
  opticalOccludedRatio: value => typeof value === 'number' && value >= 0 && value <= 1,
  inCardHeader: boolean, inNavContainer: boolean, inAsideContainer: boolean, inPageHeader: boolean,
  isFloatingTool: boolean, isEdgeHandle: boolean, clipsOverflow: boolean, isUnpaintedOverlay: boolean, isMainWorkspaceCanvas: boolean,
  isPillCandidate: boolean, isWrappedActionLink: boolean, hasDistinctSurface: boolean, isRtl: boolean,
  inDockedSidePanel: boolean, isSideFixedEdgeTab: boolean, isFlushTabSegment: boolean,
  isRatingBadge: boolean, isTranslucentOverMedia: boolean, isGraphicControl: boolean,
  isBrandLogo: boolean, isActiveElement: boolean, hasFlushTopMedia: boolean, isFlushJoined: boolean,
  insideScrollWrapper: boolean, isPlaceholder: boolean, isDisabled: boolean, isInlineLink: boolean, isLeftAlignedContent: boolean,
  isVerticalStackControl: boolean, inTableCell: boolean, isCircularControl: boolean, inTableBodyCell: boolean,
  inStickyTableCell: boolean, isVerticallyStackedInCell: boolean, isRightAlignedText: boolean,
  wrapAxis: oneOf('horizontal', 'vertical'), isFlexStretched: boolean, hasLeadingIcon: boolean, hasTrailingIcon: boolean,
  floatingBadgeRects: array(box, 24), textLineRects: array(box, 12), clippedFocusContainerRect: box,
  orientedQuad: array(finite, 8, true), contentBounds: record(edges),
  iconTextHint: record({ icon: box, text: box, textColor: rgb }, {
    strokeColor: rgb, outlinedRect: record({ strokeWidthPx: finite, fillColor: rgb }),
  }),
  visualRect: box, hitRect: box, visibleRect: box,
  boundsEvidence: record({}, { layout: source, visual: source, hit: source, visible: source }),
});
const pageSignals = record({}, {
  horizontalOverflowPx: finite, horizontalOverflowSelector: string, horizontalOverflowLabel: string,
  horizontalOverflowRect: box, hasDockedSidebar: boolean, scopedToModal: boolean, watermarksIsolated: count, separatorRects: array(box, 64),
  tableColumnDrifts: array(record({
    tableSelector: string, tableLabel: string, columnIndex: count, headerLabel: string, headerRect: box,
    cellRect: box, leftDeltaPx: finite, rightDeltaPx: finite,
  }), 72),
  distortedImages: array(record({
    selector: string, label: string, rect: box, naturalWidth: finite, naturalHeight: finite, renderedWidth: finite,
    renderedHeight: finite, broken: boolean, aspectRatioFactor: finite,
  }), 40),
  containerOverflows: array(record({
    kind: oneOf('text-protrusion', 'row-protrusion', 'silent-clip'), containerSelector: string,
    containerLabel: string, containerRect: box, offenderSelector: string, offenderLabel: string,
    offenderRect: box, direction: side, overflowPx: finite,
  }), 40),
  occludedControls: array(record({
    occluderSelector: string, occluderLabel: string, occluderRect: box, occludedSelector: string,
    occludedLabel: string, occludedRect: box, overlapRect: box, overlapDepthPx: finite,
    reason: oneOf('sticky-header', 'fixed-overlay', 'stacking-context'),
  }), 12),
});
const boundedCount = (max: number): Check => (value, path) => count(value, path) && (value as number) <= max;
const baseStats = {
  domNodesVisited: boundedCount(100000), prunedSubtrees: boundedCount(100512),
  tableRowsSampled: boundedCount(100000), virtualItemsSampled: boundedCount(100000),
  extractTimeMs: (value: unknown) => typeof value === 'number' && Number.isFinite(value) && value >= 0,
};
const legacyStats = record(baseStats);
const currentStats = record({
  ...baseStats, budgetReached: boolean,
  stopReason: oneOf('complete', 'max-atoms', 'max-dom-nodes', 'max-visibility-nodes'),
  candidatesSampled: boundedCount(5000), supplementalNodesVisited: boundedCount(512),
  signalNodesIndexed: boundedCount(100512), textNodesScanned: boundedCount(180), clipScanned: boundedCount(120),
  supplementalBudgetReached: boolean, probedOpticalAtomIds: array(string, 120),
}, { samplingTruncated: boolean });
// The self-contained browser collector mirrors these wire limits.
const MAX_TARGET_ATTEMPTS = 2048;
const MAX_TARGET_PROBES = 2560;
const extractedResult = record({
  viewport: record({ width: count, height: count }),
  stats: (value, path) => {
    // Only the complete five-field legacy shape lacks sampling evidence. Never
    // fill in a stop reason or infer which atoms were probed from an old view.
    const legacy = value && typeof value === 'object' &&
      Object.keys(value).every(key => Object.hasOwn(baseStats, key));
    return (legacy ? legacyStats : currentStats)(value, path);
  },
  atoms: array(atom, 5000),
}, {
  webTargets: array(atom, MAX_TARGET_ATTEMPTS), webTargetsTruncated: boolean,
  webTargetBudget: record({ attempted: boundedCount(MAX_TARGET_ATTEMPTS), probes: boundedCount(MAX_TARGET_PROBES) }),
  pageMeta: pageSignals, opticalOcclusions: array(box, 64),
});

/** Node-side boundary for both structured and string evaluate results. */
export function unpackExtractedVisualAtomsResult(raw: ExtractedVisualAtomsResult | string): ExtractedVisualAtomsResult {
  const result: ExtractedVisualAtomsResult = typeof raw === 'string' ? JSON.parse(raw) : raw;
  if (!result || !Array.isArray(result.atoms)) throw new TypeError('Invalid DOM extraction atoms');
  if (result.atoms.length > 5000) throw new RangeError('atoms.length exceeds 5000');
  const stats = result.stats;
  if (stats?.candidatesSampled !== undefined && stats.candidatesSampled < result.atoms.length) {
    throw new RangeError('stats.candidatesSampled is less than atoms.length');
  }
  validateViewportDimensions(result.viewport);
  if (!extractedResult(result, 'result')) throw new TypeError('Invalid DOM extraction result');
  const visited = stats.domNodesVisited + (stats.supplementalNodesVisited ?? 0);
  if (stats.prunedSubtrees > visited) throw new RangeError('stats.prunedSubtrees exceeds visited nodes');
  if (stats.tableRowsSampled + stats.virtualItemsSampled > stats.domNodesVisited) {
    throw new RangeError('stats.tableRowsSampled + stats.virtualItemsSampled exceeds stats.domNodesVisited');
  }
  const ids = new Set(result.atoms.map(item => item.id));
  if (ids.size !== result.atoms.length) throw new TypeError('Duplicate atoms[].id');
  const targets = result.webTargets;
  if (targets || result.webTargetsTruncated || result.webTargetBudget) {
    // The T1 index shares the primary walk and maxAtoms, never supplemental visits.
    // A completed visual walk only puts a lower bound on the configured cap.
    // Truncation requires an additional indexed target beyond that cap.
    if (!targets) throw new TypeError('webTargetsTruncated requires webTargets');
    const indexed = Math.min(stats.signalNodesIndexed ?? stats.domNodesVisited, stats.domNodesVisited);
    const limit = stats.stopReason === 'max-atoms' ? stats.candidatesSampled : 5000;
    if (targets.length > indexed || targets.length > limit) {
      throw new RangeError('webTargets.length exceeds indexed nodes or maxAtoms');
    }
    if (result.webTargetBudget) {
      const { attempted, probes } = result.webTargetBudget;
      // A miss consumes all five rays. The next target must exist and either
      // the attempt cap was reached or fewer than five probes remained.
      const minProbes = (attempted - targets.length) * 5 + targets.length;
      if (!result.webTargetsTruncated || stats.stopReason === undefined || attempted < targets.length || attempted >= indexed ||
          targets.length >= limit || probes < minProbes || probes > attempted * 5 ||
          (attempted < MAX_TARGET_ATTEMPTS && probes + 5 <= MAX_TARGET_PROBES)) {
        throw new TypeError('Inconsistent webTargetBudget and target sampling counts');
      }
    } else if (result.webTargetsTruncated && (!targets.length || targets.length >= indexed ||
        (stats.stopReason === 'max-atoms' ? targets.length !== limit : targets.length <= (stats.candidatesSampled ?? 0)))) {
      throw new TypeError('Inconsistent webTargetsTruncated and target sampling counts');
    }
    const targetIds = new Set<string>();
    for (const target of targets) {
      if (!target.id.trim() || targetIds.has(target.id)) throw new TypeError('Empty or duplicate webTargets[].id');
      targetIds.add(target.id);
      // The wire box validator already checks finiteness and geometric consistency.
      for (const r of [target.rect, target.hitRect, target.visibleRect, target.visualRect]) {
        if (r && (r.width <= 0 || r.height <= 0 || r.left >= r.right || r.top >= r.bottom)) {
          throw new RangeError('webTargets[] bounds must have positive area');
        }
      }
    }
  }
  if (stats.stopReason === undefined) return result;
  // An explicitly scoped root can contribute one atom outside the descendant index.
  if (stats.candidatesSampled > stats.signalNodesIndexed + 1 || stats.candidatesSampled > stats.domNodesVisited + 1) {
    throw new RangeError('stats.candidatesSampled exceeds indexed or visited nodes');
  }
  if (stats.signalNodesIndexed + stats.prunedSubtrees > visited) {
    throw new RangeError('stats.signalNodesIndexed + stats.prunedSubtrees exceeds visited nodes');
  }
  if (stats.clipScanned > stats.signalNodesIndexed) throw new RangeError('stats.clipScanned exceeds stats.signalNodesIndexed');
  if (stats.budgetReached !== (stats.stopReason !== 'complete') ||
      (!stats.budgetReached && stats.supplementalNodesVisited > 0)) {
    throw new TypeError('Inconsistent stats.budgetReached, stats.stopReason or stats.supplementalNodesVisited');
  }
  // The caller's configured limits are not on the wire. Enforce the minimum
  // possible trigger for each reason and the priority of the hard limits.
  if ((stats.stopReason === 'max-atoms' && stats.candidatesSampled === 0) ||
      (stats.stopReason !== 'max-atoms' && stats.candidatesSampled === 5000)) {
    throw new TypeError('Inconsistent stats.stopReason and stats.candidatesSampled');
  }
  if ((stats.stopReason === 'max-dom-nodes' && stats.domNodesVisited < 100) ||
      (stats.domNodesVisited === 100000 && stats.stopReason !== 'max-dom-nodes' && stats.stopReason !== 'max-atoms')) {
    throw new TypeError('Inconsistent stats.stopReason and stats.domNodesVisited');
  }
  // At least one deferred parent and 256 descendant visits must have occurred
  // before the visibility cap can win over the main atom/node budgets.
  if (stats.stopReason === 'max-visibility-nodes' &&
      (stats.domNodesVisited < 257 || stats.supplementalNodesVisited !== 0)) {
    throw new TypeError('Inconsistent stats.stopReason, stats.domNodesVisited or stats.supplementalNodesVisited');
  }
  if (stats.supplementalBudgetReached && stats.supplementalNodesVisited !== 512) {
    throw new TypeError('Inconsistent stats.supplementalBudgetReached');
  }
  const probed = stats.probedOpticalAtomIds;
  if (new Set(probed).size !== probed.length || probed.some(id => !ids.has(id))) {
    throw new TypeError('Invalid stats.probedOpticalAtomIds');
  }
  return result;
}

/**
 * Self-contained, framework-agnostic browser Visual Atom Extractor.
 *
 * Performance & Virtual-List Guardrails:
 *   - Caches `getBoundingClientRect()` & `getComputedStyle()` per node via WeakMaps (no duplicate reads).
 *   - `TreeWalker` with `FILTER_REJECT` prunes hidden subtrees (`display:none`, `hidden`, `<svg>`, etc.) in O(1).
 *   - Computes true ancestor overflow-clipping intersection (`overflow: auto/scroll/hidden/clip`) so elements
 *     scrolled out of an inner scroll container are rejected even if inside window bounds.
 *   - Caps sampled visible rows in BOTH tables (`tr`, `[role="row"]`) AND div-based virtual lists
 *     (`[role="listitem"]`, `[role="option"]`, or `transform: translateY` virtualized rows).
 *   - Cross-framework card/region detection: works on React/AntD/MUI/Vue/shadcn/plain HTML without requiring `data-slot`.
 */
// Playwright infers the last overload for unqualified evaluate calls. Pass
// extractVisualAtomsInBrowser<true> to carry the literal wire type through evaluate.
export function extractVisualAtomsInBrowser<T extends boolean>(
  options: ExtractVisualAtomsOptions & { returnJsonString: T },
): T extends true ? string : CurrentDomExtractResult;
export function extractVisualAtomsInBrowser(options: DomExtractOptions & { returnJsonString?: false }): CurrentDomExtractResult;
export function extractVisualAtomsInBrowser(options: ExtractVisualAtomsOptions): CurrentDomExtractResult | string;
export function extractVisualAtomsInBrowser(options?: DomExtractOptions & { returnJsonString?: false }): CurrentDomExtractResult;
export function extractVisualAtomsInBrowser(options: ExtractVisualAtomsOptions = {}): CurrentDomExtractResult | string {
  // Phase 1 — read-only viewport, caches and root. Passing anonymous helpers as arguments
  // prevents tsx/esbuild keepNames from injecting free __name references into evaluate.
  const { local } = { local<T>(fn: T): T { return fn; } };
  const start = performance.now();
  const viewportOnly = options.viewportOnly ?? true;
  const overscanPx = options.overscanPx ?? 120;
  const limit = local((value: number | undefined, fallback: number, min: number, max: number) => {
    if (value === undefined) return fallback;
    if (!Number.isFinite(value)) throw new RangeError('DOM extraction limits must be finite');
    return Math.min(max, Math.max(min, Math.floor(value)));
  });
  const maxAtoms = limit(options.maxAtoms, 1200, 1, 5000);
  const maxDomNodesVisited = limit(options.maxDomNodesVisited, 15000, 100, 100000);
  const maxRowsPerTable = limit(options.maxRowsPerTable, 20, 1, 200);
  const customCardSelectors = options.cardSelectors ?? [];
  const customHeaderSelectors = options.headerSelectors ?? [];
  const rootSelector = options.rootSelector;
  const excludeOverlays = options.excludeOverlays ?? false;
  const includeOverlayOptions = options.includeOverlayOptions ?? false;

  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const minY = -overscanPx;
  const maxY = vh + overscanPx;
  const minX = -overscanPx;
  const maxX = vw + overscanPx;

  const round2 = local((n: number) => Math.round(n * 100) / 100);

  const finish = local((result: CurrentDomExtractResult) => {
    if (options.returnJsonString !== true) return result;
    return JSON.stringify(result, (key, value) => {
      // Optional undefined properties are omitted. Reject bad measurements before
      // stringify can silently turn them into null (including values in tuples).
      if (typeof value === 'number' && !Number.isFinite(value)) {
        throw new RangeError(`Non-finite DOM measurement: ${key}`);
      }
      return value;
    });
  });

  const rectCache = new WeakMap<Element, DOMRect>();
  const styleCache = new WeakMap<Element, CSSStyleDeclaration>();

  const getRect = local((el: Element): DOMRect => {
    let r = rectCache.get(el);
    if (!r) {
      r = el.getBoundingClientRect();
      rectCache.set(el, r);
    }
    return r;
  });

  const beforeCache = new WeakMap<Element, CSSStyleDeclaration>();
  const afterCache = new WeakMap<Element, CSSStyleDeclaration>();
  const getStyle = local((el: Element, pseudo?: '::before' | '::after'): CSSStyleDeclaration => {
    const cache = pseudo === '::before' ? beforeCache : pseudo === '::after' ? afterCache : styleCache;
    let style = cache.get(el);
    if (!style) {
      style = window.getComputedStyle(el, pseudo);
      cache.set(el, style);
    }
    return style;
  });

  const toBoxRect = local((r: DOMRect): BoxRect => ({
    left: round2(r.left),
    top: round2(r.top),
    right: round2(r.right),
    bottom: round2(r.bottom),
    width: round2(r.width),
    height: round2(r.height),
    midX: round2(r.left + r.width / 2),
    midY: round2(r.top + r.height / 2),
  }));

  const SKIP_TAGS = new Set([
    'SCRIPT',
    'STYLE',
    'NOSCRIPT',
    'TEMPLATE',
    'SVG',
    'PATH',
    'META',
    'LINK',
    'HEAD',
    'IFRAME',
    'CANVAS',
  ]);

  const EXPLICIT_CARD_SELECTOR = [
    '[data-slot="card"]',
    '.ant-card',
    '.MuiCard-root',
    '.MuiPaper-root',
    '.el-card',
    ...customCardSelectors,
  ].join(', ');

  const SEMANTIC_CARD_SELECTOR = 'article, fieldset, [role="region"]';

  const DEFAULT_HEADER_SELECTOR = [
    '[data-slot="card-header"]',
    '.ant-card-head',
    '.MuiCardHeader-root',
    '.el-card__header',
    'header',
    ...customHeaderSelectors,
  ].join(', ');

  const parseCssRgba = local((color: string): [number, number, number, number] | null => {
    if (!color || color === 'transparent') return [0, 0, 0, 0];
    const m = color.match(
      /rgba?\(\s*([\d.]+)\s*[,\s]\s*([\d.]+)\s*[,\s]\s*([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)/i,
    );
    if (!m) return null;
    const r = Number.parseFloat(m[1]);
    const g = Number.parseFloat(m[2]);
    const b = Number.parseFloat(m[3]);
    let a = 1;
    if (m[4] !== undefined) {
      a = m[4].endsWith('%') ? Number.parseFloat(m[4]) / 100 : Number.parseFloat(m[4]);
    }
    if (![r, g, b, a].every((v) => Number.isFinite(v))) return null;
    return [r, g, b, Math.max(0, Math.min(1, a))];
  });

  // CSS Color 4 exposes slash alpha even when RGB conversion is unavailable.
  const parseCssColorAlpha = local((color: string): number => {
    const rgba = parseCssRgba(color);
    if (rgba) return rgba[3];
    const slash = color.match(/\/\s*([\d.]+)(%?)\s*\)$/);
    return slash ? Number(slash[1]) / (slash[2] ? 100 : 1) : 1;
  });

  const isTransparentBg = local((bg: string): boolean => parseCssColorAlpha(bg) < 0.02);

  const rgbColorDist = local((a: [number, number, number], b: [number, number, number]): number =>
    Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]));

  const relLum = local((r: number, g: number, b: number): number => {
    const ch = local((v: number) => {
      const s = v / 255;
      return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * ch(r) + 0.7152 * ch(g) + 0.0722 * ch(b);
  });

  const cssContrast = local((fg: [number, number, number], bg: [number, number, number]): number => {
    const l1 = relLum(fg[0], fg[1], fg[2]);
    const l2 = relLum(bg[0], bg[1], bg[2]);
    return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
  });

  const MAX_SHADOW_DEPTH = 6;
  const MAX_COMPOSED_HOPS = 48;
  const getComposedParent = local((el: Element): HTMLElement | null => {
    const assignedSlot = (el as HTMLElement & { assignedSlot?: HTMLSlotElement | null }).assignedSlot;
    if (assignedSlot instanceof HTMLElement) return assignedSlot;
    if (el.parentElement) return el.parentElement;
    const root = el.getRootNode();
    if (root instanceof ShadowRoot && root.host instanceof HTMLElement) {
      return root.host;
    }
    return null;
  });
  const getComposedClosest = local((el: Element, selector: string): HTMLElement | null => {
    let cur: Element | null = el;
    let hops = 0;
    while (cur && hops < MAX_COMPOSED_HOPS) {
      if (cur instanceof HTMLElement && cur.matches(selector)) return cur;
      cur = getComposedParent(cur);
      hops++;
    }
    if (cur) {
      const fallback = cur.closest(selector);
      if (fallback instanceof HTMLElement) return fallback;
    }
    return null;
  });
  const isComposedDescendantOrSame = local((ancestor: Element, node: Element): boolean => {
    if (ancestor === node) return true;
    let cur: Element | null = node;
    let hops = 0;
    while (cur && hops < MAX_COMPOSED_HOPS) {
      if (cur === ancestor) return true;
      cur = getComposedParent(cur);
      hops++;
    }
    return cur ? ancestor.contains(cur) : false;
  });
  const getDeepActiveElement = local((): Element | null => {
    let active: Element | null = document.activeElement;
    let depth = 0;
    while (active && active.shadowRoot && active.shadowRoot.activeElement && depth < MAX_SHADOW_DEPTH) {
      active = active.shadowRoot.activeElement;
      depth++;
    }
    return active;
  });

  const resolveEffectiveOpaqueBg = local((el: Element | null): [number, number, number] => {
    let cur: Element | null = el;
    while (cur && cur !== document.documentElement) {
      const rgba = parseCssRgba(getStyle(cur).backgroundColor);
      if (rgba && rgba[3] >= 0.85) return [rgba[0], rgba[1], rgba[2]];
      cur = getComposedParent(cur);
    }
    const docRgba = parseCssRgba(getStyle(document.documentElement).backgroundColor);
    if (docRgba && docRgba[3] >= 0.85) return [docRgba[0], docRgba[1], docRgba[2]];
    return [255, 255, 255];
  });

  // W2.2: Per-table cached sticky column occlusion pane bounds (O(cols) once per scrollable table)
  interface StickyPaneBounds {
    readonly leftMaxRight: number;
    readonly rightMinLeft: number;
    readonly hasSticky: boolean;
  }
  const stickyPaneCache = new WeakMap<Element, StickyPaneBounds>();
  const getTableStickyPaneBounds = local((tbl: Element): StickyPaneBounds => {
    const cached = stickyPaneCache.get(tbl);
    if (cached) return cached;
    let scrollEl: Element | null = tbl;
    let hasHorizScroll = false;
    let depth = 0;
    while (scrollEl && scrollEl !== document.documentElement && depth < 5) {
      const ss = getStyle(scrollEl);
      if (
        (ss.overflowX === 'auto' ||
          ss.overflowX === 'scroll' ||
          ss.overflowX === 'hidden' ||
          ss.overflowX === 'clip') &&
        scrollEl.scrollWidth > scrollEl.clientWidth + 2
      ) {
        hasHorizScroll = true;
        break;
      }
      scrollEl = scrollEl.parentElement;
      depth++;
    }
    if (!hasHorizScroll || !scrollEl) {
      const empty: StickyPaneBounds = {
        leftMaxRight: Number.NEGATIVE_INFINITY,
        rightMinLeft: Number.POSITIVE_INFINITY,
        hasSticky: false,
      };
      stickyPaneCache.set(tbl, empty);
      return empty;
    }
    const scrollRect = getRect(scrollEl);
    const scrollMidX = (scrollRect.left + scrollRect.right) / 2;
    let leftMaxRight = Number.NEGATIVE_INFINITY;
    let rightMinLeft = Number.POSITIVE_INFINITY;
    let hasSticky = false;
    const probeRows: Element[] = [];
    const headRow = tbl.querySelector('thead tr') ?? tbl.querySelector('tr, [role="row"]');
    if (headRow) probeRows.push(headRow);
    const bodyRows = Array.from(tbl.querySelectorAll('tbody tr, [role="row"]')).slice(0, 6);
    for (const br of bodyRows) {
      if (br === headRow) continue;
      if (getRect(br).height >= 8) {
        probeRows.push(br);
        break;
      }
    }
    for (const row of probeRows) {
      const cells = Array.from(row.children).slice(0, 32);
      for (const cell of cells) {
        const cs = getStyle(cell);
        if (cs.position !== 'sticky') continue;
        if (cs.display === 'none' || cs.visibility === 'hidden' || Number.parseFloat(cs.opacity) < 0.2) {
          continue;
        }
        if (isTransparentBg(cs.backgroundColor)) continue;
        const cr = getRect(cell);
        if (cr.width < 8 || cr.height < 8) continue;
        // H2: Only explicitly horizontally pinned sticky cells (`left` or `right` !== 'auto')
        // form horizontal occlusion panes; pure vertical sticky headers (`top: 0`, `left/right: auto`) MUST be excluded.
        const hasLeftPin = cs.left !== 'auto' && Number.isFinite(Number.parseFloat(cs.left));
        const hasRightPin = cs.right !== 'auto' && Number.isFinite(Number.parseFloat(cs.right));
        if (!hasLeftPin && !hasRightPin) continue;
        const isLeftSticky = hasLeftPin && (!hasRightPin || cr.left + cr.width / 2 < scrollMidX);
        const isRightSticky = hasRightPin && (!hasLeftPin || cr.left + cr.width / 2 >= scrollMidX);
        if (isLeftSticky && cr.right > leftMaxRight) {
          leftMaxRight = cr.right;
          hasSticky = true;
        } else if (isRightSticky && cr.left < rightMinLeft) {
          rightMinLeft = cr.left;
          hasSticky = true;
        }
      }
    }
    const bounds: StickyPaneBounds = { leftMaxRight, rightMinLeft, hasSticky };
    stickyPaneCache.set(tbl, bounds);
    return bounds;
  });

  // Match initial layer discovery: an out-of-flow surface escapes overflow
  // between itself and its containing block, including for its in-flow children.
  // Note: CSSOM `offsetParent` returns static `document.body` as a legacy fallback
  // even when the true containing block is the initial containing block (viewport).
  const clippingParent = local((node: HTMLElement): HTMLElement | null => {
    if (node.matches(':modal, :popover-open')) return null;
    const pos = getStyle(node).position;
    if (pos !== 'fixed' && pos !== 'absolute') return getComposedParent(node);
    const op = node.offsetParent as HTMLElement | null;
    if (op === document.body && getStyle(op).position === 'static') return null;
    return op;
  });

  const rootDocStyle = getStyle(document.documentElement);
  const bodyOverflowPropagatesToViewport =
    rootDocStyle.overflowX === 'visible' && rootDocStyle.overflowY === 'visible';

  // Visual atoms keep their overscan and 2px threshold. Pointer targets and
  // thin painted edges need the positive-area intersection with the viewport.
  const clipVisibleBox = local((el: HTMLElement, exact: boolean, r = getRect(el)): boolean | BoxRect => {
    let left = exact ? Math.max(0, r.left) : viewportOnly ? Math.max(minX, r.left) : r.left;
    let top = exact ? Math.max(0, r.top) : viewportOnly ? Math.max(minY, r.top) : r.top;
    let right = exact ? Math.min(vw, r.right) : viewportOnly ? Math.min(maxX, r.right) : r.right;
    let bottom = exact ? Math.min(vh, r.bottom) : viewportOnly ? Math.min(maxY, r.bottom) : r.bottom;
    const minSize = exact ? Number.MIN_VALUE : 2;
    if (right - left < minSize || bottom - top < minSize) return false;

    let parent = clippingParent(el);
    while (parent && parent !== document.documentElement) {
      if (parent === document.body && bodyOverflowPropagatesToViewport) {
        parent = clippingParent(parent);
        continue;
      }
      const ps = getStyle(parent);
      // SVG viewports can be inline and have no HTML offsetWidth/offsetHeight.
      // Clip foreignObject content in viewport pixels using the rendered box.
      const svgViewport = parent instanceof SVGSVGElement || parent instanceof SVGForeignObjectElement;
      if ((svgViewport || (ps.display !== 'contents' && ps.display !== 'inline')) &&
          /(hidden|clip|auto|scroll)/.test(`${ps.overflowX} ${ps.overflowY}`)) {
        const pr = getRect(parent);
        if (/(hidden|clip|auto|scroll)/.test(ps.overflowX)) {
          const scale = pr.width / (parent.offsetWidth || 1);
          const clipLeft = svgViewport ? pr.left : pr.left + parent.clientLeft * scale;
          left = Math.max(left, clipLeft);
          right = Math.min(right, svgViewport ? pr.right : clipLeft + parent.clientWidth * scale);
        }
        if (/(hidden|clip|auto|scroll)/.test(ps.overflowY)) {
          const scale = pr.height / (parent.offsetHeight || 1);
          const clipTop = svgViewport ? pr.top : pr.top + parent.clientTop * scale;
          top = Math.max(top, clipTop);
          bottom = Math.min(bottom, svgViewport ? pr.bottom : clipTop + parent.clientHeight * scale);
        }
        if (right - left < minSize || bottom - top < minSize) return false;
      }
      parent = clippingParent(parent);
    }

    // W2.2: Subtract opaque sticky pinned columns from the visible horizontal window of non-sticky cells
    const cellEl = el.closest('td, th, [role="cell"], [role="gridcell"]');
    if (cellEl && getStyle(cellEl).position !== 'sticky') {
      const tbl = cellEl.closest('table, [role="grid"]');
      if (tbl) {
        const pane = getTableStickyPaneBounds(tbl);
        if (pane.hasSticky) {
          if (pane.leftMaxRight > left) left = pane.leftMaxRight;
          if (pane.rightMinLeft < right) right = pane.rightMinLeft;
          if (right - left < minSize) return false;
        }
      }
    }
    if (!exact) return true;
    return { left, top, right, bottom, width: right - left, height: bottom - top,
      midX: (left + right) / 2, midY: (top + bottom) / 2 };
  });
  const isVisibleWithinClippingAncestors = local((el: HTMLElement) => clipVisibleBox(el, false) === true);

  const minVisibleOpacity = 0.05;
  const isVisibleGridNode = local((node: HTMLElement): boolean => {
    const style = getStyle(node);
    return !node.hidden && node.getAttribute('aria-hidden') !== 'true' &&
      style.display !== 'none' && style.visibility === 'visible' &&
      Number.parseFloat(style.opacity) >= minVisibleOpacity;
  });

  // Below the normal card width, require a substantial tile and a same-row peer.
  // Inspect only adjacent columns, either direct grid items or one padded wrapper deep.
  const isNarrowGridItem = local((el: HTMLElement, rect: DOMRect): boolean => {
    if (
      rect.width < Math.max(100, vw * 0.3) || rect.width > vw * 0.5 ||
      rect.height < 96 || el.childElementCount < 2 ||
      el.closest('nav, [role="navigation"]')
    ) return false;

    let column = el;
    const parent = el.parentElement;
    if (parent && parent.childElementCount === 1 && !detectedCardSet.has(parent)) {
      column = parent;
    }
    const row = column.parentElement;
    if (!row) return false;
    const layout = getStyle(row);
    if (
      layout.display !== 'grid' && layout.display !== 'inline-grid' &&
      !((layout.display === 'flex' || layout.display === 'inline-flex') && layout.flexDirection.startsWith('row'))
    ) return false;
    return [column.previousElementSibling, column.nextElementSibling].some((sibling) => {
      if (!(sibling instanceof HTMLElement)) return false;
      const peer = column === el ? sibling : sibling.firstElementChild;
      if (!(peer instanceof HTMLElement) || peer.childElementCount < 2) return false;
      const other = getRect(peer);
      // Opacity is not inherited. Check the wrapper too, but clip the tile itself.
      return (
        Math.abs(other.width - rect.width) <= 8 && other.height >= 96 &&
        Math.abs(other.top - rect.top) <= 16 && Math.abs(other.left - rect.left) >= rect.width * 0.75 &&
        isVisibleGridNode(peer) && (peer === sibling || isVisibleGridNode(sibling)) &&
        isVisibleWithinClippingAncestors(peer)
      );
    });
  });

  // Every visited sibling (including pruned ones) contributes to :nth-of-type.
  // Index only the traversed prefix, never materialize parent.children per atom.
  const siblingPosition = new WeakMap<Element, number>();
  const siblingCounts = new WeakMap<Node, Map<string, number>>();
  const indexSibling = local((el: Element) => {
    const parent = el.parentNode;
    if (!parent) return;
    let counts = siblingCounts.get(parent);
    if (!counts) {
      counts = new Map();
      siblingCounts.set(parent, counts);
    }
    // CSS :nth-of-type uses the expanded name, also for direct shadow children.
    const key = `${el.namespaceURI}|${el.localName}`;
    const position = (counts.get(key) ?? 0) + 1;
    counts.set(key, position);
    siblingPosition.set(el, position);
  });
  const selectorPosition = local((el: Element) => {
    const indexed = siblingPosition.get(el);
    if (indexed !== undefined && indexed > 1) return indexed;
    if (el.matches(':only-of-type')) return 0;
    if (indexed !== undefined) return indexed;
    // An explicit root and its ancestors are outside the walker. Resolve their
    // address separately, without retaining sibling arrays or reading styles.
    let position = 1;
    let sibling = el.previousElementSibling;
    for (let i = 0; sibling && i < 100000; i++, sibling = sibling.previousElementSibling) {
      if (sibling.namespaceURI === el.namespaceURI && sibling.localName === el.localName) position++;
    }
    if (sibling) return 0;
    siblingPosition.set(el, position);
    return position;
  });
  const buildSelector = local((el: HTMLElement): string => {
    const testId = el.getAttribute('data-testid');
    if (testId) return `[data-testid="${testId}"]`;
    if (el.id) return `#${el.id}`;
    const aria = el.getAttribute('aria-label');
    if (aria) return `${el.tagName.toLowerCase()}[aria-label="${aria.slice(0, 40)}"]`;
    const parts: string[] = [];
    let cur: HTMLElement | null = el;
    let depth = 0;
    while (cur && cur !== document.body && depth < 4) {
      const tag = cur.localName;
      const idx = selectorPosition(cur);
      const part = idx ? `${tag}:nth-of-type(${idx})` : tag;
      const parent: HTMLElement | null = cur.parentElement;
      if (!parent) {
        const root = cur.getRootNode();
        if (root instanceof ShadowRoot && root.host instanceof HTMLElement) {
          parts.unshift(`>>> ${part}`);
          cur = root.host;
          depth++;
          continue;
        }
        parts.unshift(part);
        break;
      }
      parts.unshift(part);
      cur = parent;
      depth++;
    }
    return parts.join(' > ');
  });

  const buildLabel = local((el: HTMLElement, buttonContent?: { text: string; complete: boolean }): string => {
    const tag = el.tagName.toLowerCase();
    const aria = el.getAttribute('aria-label');
    if (aria) return `${tag} "${aria.slice(0, 32)}"`;
    const placeholder = el.getAttribute('placeholder');
    if (placeholder) return `${tag} [${placeholder.slice(0, 28)}]`;
    // Preserve hidden diagnostic names, but don't rescan the subtree after hitting a limit.
    const name = buttonContent?.text || (buttonContent?.complete === false ? '' : el.textContent);
    const text = (name ?? '').replace(/\s+/g, ' ').trim().slice(0, 28);
    return text ? `${tag} "${text}"` : tag;
  });

  const pageNotices = new Set<HTMLElement>();
  const pageWidth = document.documentElement.clientWidth;
  // A classic scrollbar narrows the layout viewport, but 100vw still reaches innerWidth.
  const spansPage = local((rect: DOMRect): boolean =>
    Math.abs(rect.left) <= 1 && (Math.abs(rect.right - pageWidth) <= 1 || Math.abs(rect.right - vw) <= 1));

  const isPageNotice = local((el: HTMLElement, rect: DOMRect, style: CSSStyleDeclaration): boolean => {
    // A flat region at the document edge can be part of the page header. Keep framed
    // surfaces, nested content and positioned overlays eligible for card analysis.
    if (
      !el.matches('div[role="region"], section[role="region"]') ||
      Math.abs(rect.top + window.scrollY) > 1 ||
      !spansPage(rect) ||
      (style.position !== 'static' && style.position !== 'relative') ||
      style.borderRadius !== '0px' ||
      (style.outlineStyle !== 'none' && Number.parseFloat(style.outlineWidth) > 0 && !isTransparentBg(style.outlineColor)) ||
      (Number.parseFloat(style.borderTopWidth) > 0 && !isTransparentBg(style.borderTopColor)) ||
      (Number.parseFloat(style.borderBottomWidth) > 0 && !isTransparentBg(style.borderBottomColor)) ||
      (Number.parseFloat(style.borderLeftWidth) > 0 && !isTransparentBg(style.borderLeftColor)) ||
      (Number.parseFloat(style.borderRightWidth) > 0 && !isTransparentBg(style.borderRightColor))
    ) return false;
    const parent = el.parentElement;
    if (
      parent !== document.body &&
      (!parent?.matches('body > div:not([role])') || detectedCardSet.has(parent))
    ) return false;

    // Allow visually hidden skip links between the notice and the full-width landmark.
    let next = el.nextElementSibling;
    for (let i = 0; next && i < 4; i++, next = next.nextElementSibling) {
      const bar = getRect(next);
      if (bar.width <= 1 || bar.height <= 1) continue;
      if (!next.matches('header, [role="banner"]')) {
        if (!next.matches('nav, [role="navigation"]')) return false;
        // Inside a wrapper, a full-width nav can be local pagination. Require a page landmark after it.
        if (parent !== document.body && !next.nextElementSibling?.matches('main, [role="main"]')) return false;
      }
      const barStyle = getStyle(next);
      return (
        spansPage(bar) &&
        Math.abs(bar.top - rect.bottom) <= 1 &&
        barStyle.visibility === 'visible' &&
        Number.parseFloat(barStyle.opacity) >= 0.2
      );
    }
    return false;
  });

  const hasSimilarSiblingCard = local((el: HTMLElement, rect: DOMRect): boolean => {
    if (rect.width >= vw * 0.85 || rect.height < 64) return false;
    let itemNode: HTMLElement = el;
    const directParent = el.parentElement;
    if (
      directParent &&
      directParent !== document.body &&
      directParent.childElementCount === 1 &&
      !detectedCardSet.has(directParent)
    ) {
      itemNode = directParent;
    }
    const listParent = itemNode.parentElement;
    if (!listParent || listParent === document.body || listParent.childElementCount < 2) return false;
    const children = listParent.children;
    const limit = Math.min(children.length, 24);
    let matches = 0;
    for (let i = 0; i < limit; i++) {
      const sib = children[i];
      if (!(sib instanceof HTMLElement) || sib === itemNode) continue;
      const peer = itemNode === el ? sib : sib.firstElementChild;
      if (!(peer instanceof HTMLElement) || peer === el) continue;
      if (!isVisibleGridNode(peer)) continue;
      if (peer !== sib && !isVisibleGridNode(sib)) continue;
      const pr = getRect(peer);
      if (pr.width < 120 || pr.height < 64) continue;
      if (
        Math.abs(pr.width - rect.width) <= Math.max(16, rect.width * 0.12) &&
        Math.max(pr.height, rect.height) / Math.min(pr.height, rect.height) <= 1.65 &&
        isVisibleWithinClippingAncestors(peer)
      ) {
        matches++;
        if (matches >= 1) return true;
      }
    }
    return false;
  });

  const looksLikeVisualCard = local((el: HTMLElement, rect: DOMRect, style: CSSStyleDeclaration): boolean => {
    // W2-F6: Exclude interactive form/dropdown/combobox/button controls so single-line selectors
    // (e.g. region dropdowns with role="combobox" or wrapping <select>/<input>) are never misclassified as cards.
    if (
      el.tagName === 'SELECT' ||
      el.tagName === 'INPUT' ||
      el.tagName === 'BUTTON' ||
      el.tagName === 'TEXTAREA'
    ) {
      return false;
    }
    const cardRole = el.getAttribute('role');
    if (
      cardRole === 'combobox' ||
      cardRole === 'listbox' ||
      cardRole === 'button' ||
      cardRole === 'searchbox' ||
      cardRole === 'textbox' ||
      cardRole === 'group' ||
      cardRole === 'tablist' ||
      cardRole === 'menu' ||
      cardRole === 'menubar' ||
      cardRole === 'option'
    ) {
      return false;
    }
    if (el.hasAttribute('aria-haspopup') || (el.hasAttribute('aria-expanded') && rect.height <= 64)) {
      return false;
    }

    if (rect.width < 160 && !isNarrowGridItem(el, rect)) return false;
    // A scaled-down region may still clip a full-size action in layout space.
    const short = rect.height < 40;
    if (short && (cardRole !== 'region' || el.offsetHeight < 40)) return false;
    if (rect.width >= vw * 0.96 && rect.height >= vh * 0.9) return false;
    if (el.matches(EXPLICIT_CARD_SELECTOR)) return !short;
    const hasSideVisibleBorder = local((side: 'Top' | 'Bottom' | 'Left' | 'Right'): boolean =>
      (Number.parseFloat(style[`border${side}Width`]) || 0) >= 1 &&
      style[`border${side}Style`] !== 'none' &&
      !isTransparentBg(style[`border${side}Color`]));
    const hasBorder =
      (Number.parseFloat(style.borderTopWidth) || 0) >= 1 &&
      (Number.parseFloat(style.borderBottomWidth) || 0) >= 1 &&
      style.borderTopStyle !== 'none';
    const hasAllFourVisibleBorders =
      hasSideVisibleBorder('Top') &&
      hasSideVisibleBorder('Bottom') &&
      hasSideVisibleBorder('Left') &&
      hasSideVisibleBorder('Right');
    const hasShadow = style.boxShadow !== 'none' && style.boxShadow.length > 4;
    const hasBg = !isTransparentBg(style.backgroundColor);
    // Semantic <article>/<fieldset>/[role="region"] must carry visible card chrome (bg, border, or shadow)
    // so transparent borderless list rows (e.g. `<ul><li><article class="item">`) aren't misclassified as cards.
    if (el.matches(SEMANTIC_CARD_SELECTOR)) {
      if (hasBg && !hasShadow && isPageNotice(el, rect, style)) {
        pageNotices.add(el);
        return false;
      }
      if (
        rect.height <= 56 &&
        rect.width < vw * 0.9 &&
        el.querySelector('select, input:not([type="hidden"]), [role="combobox"]')
      ) {
        return false;
      }
      return !short && (hasBg || hasBorder || hasAllFourVisibleBorders || hasShadow);
    }
    if (
      rect.height <= 56 &&
      rect.width < vw * 0.9 &&
      el.querySelector('select, input:not([type="hidden"]), [role="combobox"]')
    ) {
      return false;
    }
    if (
      el.tagName !== 'DIV' &&
      el.tagName !== 'SECTION' &&
      el.tagName !== 'MAIN'
    ) {
      return false;
    }
    // Generic visual card heuristic for frameworks without semantic card attributes:
    // 1) Rounded box with visible border or elevation shadow and distinct surface background
    const tlR = Number.parseFloat(style.borderTopLeftRadius) || 0;
    const trR = Number.parseFloat(style.borderTopRightRadius) || 0;
    const blR = Number.parseFloat(style.borderBottomLeftRadius) || 0;
    const brR = Number.parseFloat(style.borderBottomRightRadius) || 0;
    const maxRadius = Math.max(tlR, trR, blR, brR);
    if (maxRadius >= 4 && (hasBorder || hasShadow) && hasBg) {
      // Exclude narrow short wrappers (keep wide single-line notice/alert cards >= 200x40)
      if (rect.height < 56 && rect.width < 200) return false;
      // Require at least 2 child elements (or 1 child for wide distinct bordered/shadowed cards)
      return (
        el.children.length >= 2 ||
        (el.children.length >= 1 && rect.width >= 220 && (hasBorder || hasShadow))
      );
    }
    // 2) W2-F0a: Flat color-contrast sibling grid card (including border-radius: 0, e.g. news/product tiles)
    if (
      hasBg &&
      rect.width >= 140 &&
      rect.height >= 64 &&
      el.children.length >= 1 &&
      !el.closest('header, nav, [role="navigation"]')
    ) {
      const bgRgba = parseCssRgba(style.backgroundColor);
      if (bgRgba && bgRgba[3] >= 0.85) {
        const parentBg = resolveEffectiveOpaqueBg(el.parentElement);
        if (
          rgbColorDist([bgRgba[0], bgRgba[1], bgRgba[2]], parentBg) >= 10 &&
          hasSimilarSiblingCard(el, rect)
        ) {
          return true;
        }
      }
    }
    // 3) W2-F0b: Transparent-background callout/announcement card with all 4 visible solid borders
    if (
      !hasBg &&
      hasAllFourVisibleBorders &&
      rect.height >= 48 &&
      rect.height <= 420 &&
      rect.width >= 180 &&
      rect.width < vw * 0.92 &&
      !el.closest('header, nav, [role="navigation"]') &&
      (el.children.length >= 1 || (el.textContent ?? '').trim().length >= 16)
    ) {
      return true;
    }
    return false;
  });

  const looksLikeVisualPill = local((
    el: HTMLElement,
    rect: DOMRect,
    style: CSSStyleDeclaration,
  ): boolean => {
    // When a badge/ribbon has a CSS rotation/skew transform, evaluate pill size bounds
    // using unrotated local dimensions (`offsetWidth × offsetHeight`) so AABB inflation
    // does not drop a rotated 140×28 corner ribbon.
    let effW = rect.width;
    let effH = rect.height;
    const tf = style.transform;
    if (tf && tf !== 'none' && tf.startsWith('matrix(')) {
      const nums = tf
        .slice(7, -1)
        .split(',')
        .map((v) => Number.parseFloat(v.trim()));
      if (
        nums.length === 6 &&
        nums.every((n) => Number.isFinite(n)) &&
        (Math.abs(nums[1]) > 1e-4 || Math.abs(nums[2]) > 1e-4)
      ) {
        if (el.offsetWidth >= 1 && el.offsetHeight >= 1) {
          effW = el.offsetWidth;
          effH = el.offsetHeight;
        }
      }
    }
    if (effH < 18 || effH > 44 || effW < 28 || effW > 260) return false;
    if (el.tagName !== 'SPAN' && el.tagName !== 'DIV' && el.tagName !== 'A' && el.tagName !== 'LABEL') {
      return false;
    }
    const radius = Number.parseFloat(style.borderTopLeftRadius) || 0;
    if (radius < Math.min(4, effH * 0.2)) return false;
    const hasBorder =
      (Number.parseFloat(style.borderTopWidth) || 0) >= 1 &&
      (Number.parseFloat(style.borderBottomWidth) || 0) >= 1 &&
      style.borderTopStyle !== 'none' &&
      !isTransparentBg(style.borderTopColor);
    const hasBg =
      !isTransparentBg(style.backgroundColor) &&
      !matchesSolidBackdrop(el, rect, style.backgroundColor);
    const hasShadow = style.boxShadow !== 'none' && style.boxShadow.length > 4;
    if (!hasBorder && !hasBg && !hasShadow) return false;
    const rawText = (el.textContent ?? '').replace(/\s+/g, ' ').trim();
    if (!rawText || rawText.length > 24) return false;
    // Exclude circular/square 1-2 char avatar or monogram badges (e.g. "AK", "N") from control/pill checks
    if (Math.abs(effW - effH) <= 2 && radius >= effH * 0.35 && rawText.length <= 2) {
      return false;
    }
    // Exclude containers that wrap inputs or multiple nested controls (including segmented link/tab toggles)
    if (el.querySelector('input, select, textarea, button')) return false;
    if (el.querySelectorAll('a[href], [role="tab"], [role="radio"]').length >= 2) return false;
    return true;
  });

  const isWrappedActionLink = local((el: HTMLElement, rect: DOMRect, style: CSSStyleDeclaration): boolean => {
    if (
      rect.height <= 44 || rect.height > 88 || rect.width < 56 || rect.width > 320 ||
      !el.matches('a[href]:not([role]), [role="link"]') || el.getAttribute('aria-disabled') === 'true' ||
      style.display === 'inline' || style.textAlign !== 'center' ||
      Math.min(Number.parseFloat(style.paddingLeft), Number.parseFloat(style.paddingRight)) < 6 ||
      Math.min(Number.parseFloat(style.paddingTop), Number.parseFloat(style.paddingBottom)) < 3
    ) return false;

    // A single short label, not a linked panel or a stack of title and description.
    const label = el.firstElementChild;
    if (
      el.childElementCount > 1 ||
      (label && (label.childElementCount > 0 || !label.matches('span, strong, em, b'))) ||
      el.parentElement?.closest('a[href], button, [role="button"], [role="link"]')
    ) return false;

    const backdrop = resolveEffectiveOpaqueBg(el.parentElement);
    const visiblePaint = local((color: string): boolean => {
      const rgba = parseCssRgba(color);
      return !!rgba && rgba[3] * rgbColorDist([rgba[0], rgba[1], rgba[2]], backdrop) >= 6;
    });
    const outlined =
      [style.borderTopWidth, style.borderRightWidth, style.borderBottomWidth, style.borderLeftWidth]
        .every((w) => Number.parseFloat(w) > 0) &&
      [style.borderTopColor, style.borderRightColor, style.borderBottomColor, style.borderLeftColor]
        .every(visiblePaint);
    return (outlined || visiblePaint(style.backgroundColor)) && countTextLines(el) === 2;
  });

  const isSegmentedTrack = local((el: HTMLElement, rect: DOMRect): boolean => {
    if (rect.height < 24 || rect.height > 46 || rect.width < 48) return false;
    if (el.matches('[role="toolbar"], [role="menubar"]')) return false;
    if (el.getAttribute('data-segmented-control') === 'true') return true;
    const style = getStyle(el);
    const hasBorder =
      (Number.parseFloat(style.borderTopWidth) || 0) >= 1 &&
      (Number.parseFloat(style.borderBottomWidth) || 0) >= 1 &&
      style.borderTopStyle !== 'none' &&
      !isTransparentBg(style.borderTopColor);
    const hasBg =
      !isTransparentBg(style.backgroundColor) &&
      !matchesSolidBackdrop(el, rect, style.backgroundColor);
    const hasShadow = style.boxShadow !== 'none' && style.boxShadow.length > 4;
    if (!hasBorder && !hasBg && !hasShadow) return false;

    const children = Array.from(el.children) as HTMLElement[];
    if (children.length < 2) return false;

    // 1. Semantic role="group" with aria-pressed toggle buttons (gap <= 6px)
    if (el.getAttribute('role') === 'group') {
      const pressedBtns = children.filter(
        (c) => c.tagName === 'BUTTON' && c.hasAttribute('aria-pressed'),
      );
      if (pressedBtns.length >= 2 && pressedBtns.length === children.length) {
        const sortedRects = pressedBtns.map((c) => getRect(c)).sort((a, b) => a.left - b.left);
        let tight = true;
        for (let i = 1; i < sortedRects.length; i++) {
          if (sortedRects[i].left - sortedRects[i - 1].right > 6) {
            tight = false;
            break;
          }
        }
        if (tight) return true;
      }
    }

    // Tiling alone also matches independent commands. Require a selection
    // relationship or one filled option against an otherwise bare track.
    const hasSelection = local((rounded: boolean) => {
      if (el.matches('[role="tablist"], [role="radiogroup"]')) return true;
      if (children.every(c => c.matches('[aria-pressed], [aria-selected], [aria-checked]'))) return true;
      let active = false;
      for (const child of children) {
        const cs = getStyle(child);
        if (isTransparentBg(cs.backgroundColor) || cs.backgroundColor === style.backgroundColor) continue;
        if (active || (rounded && Number.parseFloat(cs.borderTopLeftRadius) < 4)) return false;
        active = true;
      }
      return active;
    });

    // Wide tracks need evidence that the options tile the surface, unlike a toolbar.
    const tilesTrack = local(() => {
      if (children.length > 12 || el.closest('header, nav, [role="navigation"]')) return false;
      const widths = children.map(c => getRect(c).width);
      return widths.every(w => w > 0) &&
        widths.reduce((sum, w) => sum + w, 0) >= rect.width * 0.9;
    });

    // 2. Structural bordered/clipped horizontal button group (e.g. Week | Month | Year)
    const clips =
      style.overflowX === 'hidden' ||
      style.overflowX === 'clip' ||
      style.overflowY === 'hidden' ||
      style.overflowY === 'clip';
    const radius = Number.parseFloat(style.borderTopLeftRadius) || 0;
    if ((hasBorder || clips) && (clips || radius >= 4) && (rect.width <= 480 || tilesTrack())) {
      if (children.every((c) => c.tagName === 'BUTTON')) {
        const sortedRects = children.map((c) => getRect(c)).sort((a, b) => a.left - b.left);
        let allSameRowTight = true;
        for (let i = 1; i < sortedRects.length; i++) {
          const gapX = sortedRects[i].left - sortedRects[i - 1].right;
          const vDiff = Math.abs(sortedRects[i].top - sortedRects[0].top);
          if (gapX < -2 || gapX > 2 || vDiff > 4) {
            allSameRowTight = false;
            break;
          }
        }
        if (allSameRowTight && hasSelection(false)) return true;
      }

      // 3. Compact bordered quantity stepper (`- 1 +`: button + short value + button inside bordered pill/box)
      if (
        hasBorder &&
        rect.width <= 180 &&
        rect.height <= 42 &&
        children.length === 3 &&
        children[0].tagName === 'BUTTON' &&
        children[2].tagName === 'BUTTON' &&
        children[1].tagName !== 'BUTTON' &&
        ((children[1].textContent ?? '').trim().length <= 6)
      ) {
        return true;
      }
    }

    // 4. W4-7: Rounded segmented link/button toggle capsule (e.g. `MEN / WOMEN` switch where an outer
    // pill track holds 2..5 tight horizontal `<a>`/`<button>` options and one active option carries a distinct pill fill).
    if (
      (hasBorder || hasBg) &&
      radius >= 6 &&
      (rect.width <= 320 || tilesTrack()) &&
      children.length >= 2 &&
      children.length <= 5 &&
      !el.closest('header, nav, [role="navigation"]') &&
      children.every((c) => c.tagName === 'A' || c.tagName === 'BUTTON')
    ) {
      const sortedRects = children.map((c) => getRect(c)).sort((a, b) => a.left - b.left);
      let allTight = true;
      for (let i = 1; i < sortedRects.length; i++) {
        const gapX = sortedRects[i].left - sortedRects[i - 1].right;
        const vDiff = Math.abs(sortedRects[i].top - sortedRects[0].top);
        if (gapX < -2 || gapX > 12 || vDiff > 6) {
          allTight = false;
          break;
        }
      }
      if (allTight && hasSelection(true)) return true;
    }

    return false;
  });

  // Resolve extraction root: explicit `rootSelector` isolates a single layer; otherwise pick topmost modal/drawer or <main>/<body>
  let rootScope: HTMLElement | null = null;
  let hasExplicitRoot = false;
  if (rootSelector) {
    hasExplicitRoot = true;
    try {
      rootScope = document.querySelector<HTMLElement>(rootSelector);
    } catch {
      rootScope = null;
    }
    if (!rootScope) {
      return finish({
        viewport: { width: vw, height: vh },
        atoms: [],
        stats: {
          domNodesVisited: 0,
          prunedSubtrees: 0,
          tableRowsSampled: 0,
          virtualItemsSampled: 0,
          budgetReached: false, stopReason: 'complete', probedOpticalAtomIds: [],
          candidatesSampled: 0, supplementalNodesVisited: 0, supplementalBudgetReached: false,
          signalNodesIndexed: 0, textNodesScanned: 0, clipScanned: 0,
          extractTimeMs: round2(performance.now() - start),
        },
      });
    }
  }

  const OVERLAY_PRUNE_SELECTOR =
    '[role="dialog"]:not([data-toast-item]), [role="alertdialog"]:not([data-toast-item]), [data-drawer-stack-layer="true"], [role="listbox"], [role="menu"]';

  const hasBlockingModalBackdrop = local((dialogEl: HTMLElement): boolean => {
    const mainEl = document.querySelector<HTMLElement>('main, [role="main"]');
    if (mainEl && (mainEl.hasAttribute('inert') || mainEl.getAttribute('aria-hidden') === 'true')) {
      return true;
    }
    if (typeof document.elementsFromPoint !== 'function') return false;
    const dr = getRect(dialogEl);
    const probes: Array<[number, number]> = [
      [Math.max(4, Math.round(vw * 0.05)), Math.max(4, Math.round(vh * 0.05))],
      [Math.min(vw - 4, Math.round(vw * 0.95)), Math.min(vh - 4, Math.round(vh * 0.95))],
      [Math.max(4, Math.round(vw * 0.05)), Math.min(vh - 4, Math.round(vh * 0.95))],
      [Math.min(vw - 4, Math.round(vw * 0.95)), Math.max(4, Math.round(vh * 0.05))],
    ];
    const APP_LANDMARK_SEL =
      'main, header, nav, footer, aside, article, section, [role="main"], [role="navigation"], [role="banner"], [role="contentinfo"]';
    const APP_INTERACTIVE_SEL =
      'a[href], button, input, select, textarea, [role="button"], [role="link"]';
    for (const [px, py] of probes) {
      if (px >= dr.left && px <= dr.right && py >= dr.top && py <= dr.bottom) continue;
      const hits = document.elementsFromPoint(px, py);
      const maxWalk = Math.min(hits.length, 8);
      for (let hi = 0; hi < maxWalk; hi++) {
        const hit = hits[hi];
        if (!(hit instanceof HTMLElement)) continue;
        if (hit === document.body || hit === document.documentElement) break;
        // Never mistake a fullscreen <main> / landmark app container for a modal backdrop scrim.
        if (hit.matches(APP_LANDMARK_SEL)) continue;
        const ts = getStyle(hit);
        const tr = getRect(hit);
        if (
          ts.position === 'fixed' &&
          tr.width >= vw * 0.8 &&
          tr.height >= vh * 0.8
        ) {
          const bg = parseCssRgba(ts.backgroundColor);
          const hasScrimPaint =
            (bg !== null && bg[3] >= 0.08) ||
            (ts.backdropFilter !== 'none' && ts.backdropFilter !== '');
          if (hit.contains(dialogEl)) {
            // Dedicated fullscreen modal wrapper enclosing dialogEl (must not be the app shell
            // hosting non-dialog landmarks or interactive app controls outside dialogEl).
            // Landmarks inside dialogEl itself (e.g. modal <header>/<section>/<footer>) are valid.
            const landmarks = hit.querySelectorAll(APP_LANDMARK_SEL);
            let hasForeignLandmark = false;
            for (let li = 0; li < Math.min(landmarks.length, 24); li++) {
              if (!dialogEl.contains(landmarks[li])) {
                hasForeignLandmark = true;
                break;
              }
            }
            if (hasForeignLandmark) continue;
            const interactives = hit.querySelectorAll(APP_INTERACTIVE_SEL);
            let hasForeignInteractive = false;
            for (let ii = 0; ii < Math.min(interactives.length, 24); ii++) {
              if (!dialogEl.contains(interactives[ii])) {
                hasForeignInteractive = true;
                break;
              }
            }
            if (!hasForeignInteractive && (hasScrimPaint || ts.pointerEvents !== 'none')) {
              return true;
            }
          } else if (hasScrimPaint) {
            // Dedicated overlay backdrop scrim (empty of non-dialog app content / landmarks).
            if (
              (hit.textContent ?? '').trim().length === 0 &&
              hit.querySelector(APP_LANDMARK_SEL) === null &&
              hit.querySelector(APP_INTERACTIVE_SEL) === null
            ) {
              return true;
            }
          }
        }
      }
    }
    return false;
  });
  const matchesNativeModal = local((el: HTMLElement): boolean => {
    try {
      return el.matches(':modal');
    } catch {
      return false;
    }
  });
  const isTopmostActiveModal = local((el: HTMLElement): boolean => {
    if (typeof document.elementsFromPoint !== 'function') return true;
    const r = getRect(el);
    const vL = Math.max(0, r.left);
    const vT = Math.max(0, r.top);
    const vR = Math.min(vw, r.right);
    const vB = Math.min(vh, r.bottom);
    if (vR <= vL || vB <= vT) return false;
    const pts: Array<[number, number]> = [
      [(vL + vR) / 2, (vT + vB) / 2],
      [vL + (vR - vL) * 0.2, vT + (vB - vT) * 0.2],
      [vR - (vR - vL) * 0.2, vB - (vB - vT) * 0.2],
    ];
    for (const [px, py] of pts) {
      const hits = document.elementsFromPoint(px, py);
      for (let hi = 0; hi < hits.length; hi++) {
        const hitModal = hits[hi].closest('dialog:modal');
        if (hitModal) {
          // For nested showModal() dialogs, only credit hits whose nearest :modal ancestor is `el` itself.
          if (hitModal === el) return true;
          break;
        }
      }
    }
    return false;
  });
  const isModalRootOverlay = local((el: HTMLElement): boolean => {
    if (el.hasAttribute('data-drawer-stack-layer')) return true;
    if (matchesNativeModal(el)) {
      // Only the topmost active top-layer `:modal` receives pointer hits; inert lower or outer
      // nested modals behind it do not. Isolate uniformly regardless of text vs icon content.
      return isTopmostActiveModal(el);
    }
    const ariaModal = el.getAttribute('aria-modal');
    if (ariaModal === 'false') {
      // Explicit non-modal dialogs (`aria-modal="false"`) must NEVER hijack rootScope.
      return false;
    }
    const r = getRect(el);
    const visW = Math.min(vw, r.right) - Math.max(0, r.left);
    const visH = Math.min(vh, r.bottom) - Math.max(0, r.top);
    const isBlockingFootprint = visW * visH >= vw * vh * 0.55;
    if (isBlockingFootprint) return true;
    const isEdgeBanner =
      (r.bottom >= vh - 40 && r.top >= vh * 0.45 && r.height <= vh * 0.5) ||
      (r.top <= 40 && r.bottom <= vh * 0.45 && r.height <= vh * 0.45);
    const isAriaModal = ariaModal === 'true';
    if (!isAriaModal) {
      // Non-modal corner/bottom/top cookie banners without aria-modal must NEVER hijack rootScope.
      return false;
    }
    if (hasBlockingModalBackdrop(el)) return true;
    if (isEdgeBanner) return false;
    const isCenteredModal =
      Math.abs((r.left + r.right) / 2 - vw / 2) <= vw * 0.18 &&
      Math.abs((r.top + r.bottom) / 2 - vh / 2) <= vh * 0.25 &&
      r.height >= 120;
    return isCenteredModal;
  });

  let scopedToModal = false;
  if (rootScope) {
    // Explicit `rootSelector` targeting an active modal (e.g. during `exploreLayers: true`)
    // marks `scopedToModal` consistently with default single-layer modal scoping.
    scopedToModal =
      rootScope !== document.body &&
      rootScope !== document.documentElement &&
      rootScope.matches(
        '[data-drawer-stack-layer="true"], dialog:modal:not([data-toast-item]), [role="dialog"]:not([data-toast-item]), [role="alertdialog"]:not([data-toast-item])',
      ) &&
      isModalRootOverlay(rootScope);
  } else {
    if (excludeOverlays) {
      rootScope = document.body;
    } else {
      const overlays = Array.from(
        document.querySelectorAll<HTMLElement>(
          '[data-drawer-stack-layer="true"], dialog:modal:not([data-toast-item]), [role="dialog"]:not([data-toast-item]), [role="alertdialog"]:not([data-toast-item])',
        ),
      )
        .filter((el) => {
          if (el.hidden || el.getAttribute('aria-hidden') === 'true' || el.hasAttribute('inert')) {
            return false;
          }
          const r = getRect(el);
          if (r.width < 10 || r.height < 10) return false;
          // Reject off-screen closed drawers/dialogs (e.g. translateX(100%) parked at left >= vw)
          const visW = Math.min(vw, r.right) - Math.max(0, r.left);
          const visH = Math.min(vh, r.bottom) - Math.max(0, r.top);
          if (visW < 10 || visH < 10) return false;
          const s = getStyle(el);
          if (
            !(
              s.display !== 'none' &&
              s.visibility !== 'hidden' &&
              s.pointerEvents !== 'none' &&
              Number.parseFloat(s.opacity) >= 0.05 &&
              isVisibleWithinClippingAncestors(el)
            )
          ) {
            return false;
          }
          return isModalRootOverlay(el);
        })
        .sort((a, b) => {
          const ma = matchesNativeModal(a) ? 1 : 0;
          const mb = matchesNativeModal(b) ? 1 : 0;
          if (ma !== mb) return ma - mb;
          const za = Number.parseInt(getStyle(a).zIndex, 10) || 0;
          const zb = Number.parseInt(getStyle(b).zIndex, 10) || 0;
          return za - zb;
        });

      rootScope = overlays.length > 0 ? overlays[overlays.length - 1] : document.body;
      scopedToModal = overlays.length > 0;
    }
  }

  const detectedCardSet = new Set<HTMLElement>();
  // Notices bound their contents like cards, but never create card atoms for spacing or padding rules.
  const isContentContainer = local((el: HTMLElement): boolean => detectedCardSet.has(el) || pageNotices.has(el));

  // Only collapse an exact match against a known solid backing. Gradients, compositing
  // and unknown layers cannot establish that the button has no independent surface.
  const matchesSolidBackdrop = local((el: Element, box: DOMRect, color: string): boolean => {
    if (parseCssRgba(color)?.[3] !== 1) return false;
    let parent = el.parentElement;
    for (let depth = 0; parent && depth < 12; depth++, parent = parent.parentElement) {
      const style = getStyle(parent);
      if (style.display === 'contents') continue;
      if (style.backgroundImage !== 'none') return false;
      if (isTransparentBg(style.backgroundColor)) continue;
      if (
        style.backgroundColor !== color || style.visibility !== 'visible' ||
        !['border-box', 'padding-box', 'content-box'].includes(style.backgroundClip) ||
        style.clip !== 'auto' || style.clipPath !== 'none' || style.maskImage !== 'none' ||
        style.transform !== 'none' || style.rotate !== 'none' || style.scale !== 'none' ||
        style.display === 'inline'
      ) return false;

      // Stay inside the border even for border-box: the border itself can obscure the fill.
      // Rounded ancestors still provide solid backing when `box` sits clear of the corner arcs.
      const r = getRect(parent);
      const inset = local((side: 'Left' | 'Right' | 'Top' | 'Bottom') =>
        Number.parseFloat(style[`border${side}Width`]) +
        (style.backgroundClip === 'content-box' ? Number.parseFloat(style[`padding${side}`]) : 0));
      const innerL = r.left + inset('Left');
      const innerR = r.right - inset('Right');
      const innerT = r.top + inset('Top');
      const innerB = r.bottom - inset('Bottom');
      if (innerL > box.left || innerR < box.right || innerT > box.top || innerB < box.bottom) {
        return false;
      }
      if (style.borderRadius !== '0px') {
        const tlR = Number.parseFloat(style.borderTopLeftRadius) || 0;
        const trR = Number.parseFloat(style.borderTopRightRadius) || 0;
        const blR = Number.parseFloat(style.borderBottomLeftRadius) || 0;
        const brR = Number.parseFloat(style.borderBottomRightRadius) || 0;
        if (
          (tlR > 0 && box.left < innerL + tlR && box.top < innerT + tlR) ||
          (trR > 0 && box.right > innerR - trR && box.top < innerT + trR) ||
          (blR > 0 && box.left < innerL + blR && box.bottom > innerB - blR) ||
          (brR > 0 && box.right > innerR - brR && box.bottom > innerB - brR)
        ) {
          return false;
        }
      }
      return true;
    }
    return false;
  });

  // Recognizes truly painted CSS background-image values while rejecting fully transparent
  // gradients like `linear-gradient(rgba(0, 0, 0, 0), rgba(0, 0, 0, 0))` (e.g. Discourse header buttons).
  const hasVisibleBgImage = local((bgImg: string): boolean => {
    if (!bgImg || bgImg === 'none') return false;
    if (/^(\s*none\s*)(,\s*none\s*)*$/i.test(bgImg)) return false;
    if (bgImg.includes('url(')) return true;
    if (bgImg.includes('gradient(')) {
      const colorMatches = bgImg.match(/rgba?\([^)]+\)/gi);
      if (!colorMatches || colorMatches.length === 0) return true;
      return colorMatches.some((c) => {
        const rgba = parseCssRgba(c);
        return rgba !== null && rgba[3] >= 0.05;
      });
    }
    return true;
  });

  // A single, explicitly small, non-repeating edge image can be an arrow or glyph.
  // Leave full-bleed, tiled, multi-layer and unknown-size images as surface evidence.
  const buttonBackgroundIcon = local((style: CSSStyleDeclaration, rect: DOMRect): 'left' | 'right' | undefined => {
    if (!style.backgroundImage.startsWith('url(') || style.backgroundRepeat !== 'no-repeat') return;
    const size = /^(\d+(?:\.\d+)?)px (\d+(?:\.\d+)?)px$/.exec(style.backgroundSize);
    if (!size) return;
    const w = Number(size[1]);
    const h = Number(size[2]);
    if (w < 4 || h < 4 || w > Math.min(32, rect.width * 0.5) || h > Math.min(32, rect.height * 0.8)) return;
    const pos = style.backgroundPositionX;
    if (pos === '100%') return 'right';
    if (pos === '0%') return 'left';
    const rightOffset = /^calc\(100% - ([\d.]+)px\)$/.exec(pos);
    const inset = Number.parseFloat(rightOffset?.[1] ?? pos);
    if ((rightOffset || pos.endsWith('px')) && inset >= 0 && inset + w / 2 <= rect.width * 0.35) {
      return rightOffset ? 'right' : 'left';
    }
  });

  // Chromium only applies overflow-clip-margin when both axes compute to clip.
  const buttonClipMargin = local((style: CSSStyleDeclaration) =>
    style.overflowX === 'clip' && style.overflowY === 'clip' ? style.overflowClipMargin : '0px');

  // Unified visually-hidden / screen-reader-only (`sr-only`) element detector (W3-2 / W4-5).
  // Does not check `visibility: hidden` so callers can handle inheritable visibility overrides per CSS spec.
  const isZeroClipRect = local((clipStr: string): boolean => {
    if (!clipStr || clipStr === 'auto') return false;
    const m = /^rect\(\s*([\d.-]+)(?:px)?\s*,\s*([\d.-]+)(?:px)?\s*,\s*([\d.-]+)(?:px)?\s*,\s*([\d.-]+)(?:px)?\s*\)$/i.exec(
      clipStr.trim(),
    );
    if (!m) return false;
    const t = Number.parseFloat(m[1]);
    const r = Number.parseFloat(m[2]);
    const b = Number.parseFloat(m[3]);
    const l = Number.parseFloat(m[4]);
    return [t, r, b, l].every(Number.isFinite) && (r - l <= 2 || b - t <= 2);
  });

  const isSrOnlyHidden = local((
    el: Element,
    style: CSSStyleDeclaration = getStyle(el),
    inInstance = false,
    effectiveOpacity?: string,
  ): boolean => {
    if (style.display === 'contents') return false;
    const opStr = effectiveOpacity ?? style.opacity;
    if (
      (el instanceof HTMLElement && el.hidden) ||
      style.display === 'none' ||
      (style.contentVisibility === 'hidden' && style.display !== 'inline') ||
      Number.parseFloat(opStr) < minVisibleOpacity ||
      /^inset\(\s*(?:50|100)%/.test(style.clipPath.trim()) ||
      ((style.position === 'absolute' || style.position === 'fixed') && isZeroClipRect(style.clip))
    ) {
      return true;
    }
    if (inInstance || !/hidden|clip/.test(`${style.overflowX} ${style.overflowY}`)) return false;
    const r = getRect(el);
    return r.width <= 1.5 && r.height <= 1.5 && buttonClipMargin(style) === '0px';
  });

  // W4-5: Detect visually hidden or unexpanded/collapsed panel ancestors (aria-hidden, inert,
  // max-height: 0, zero-size clipping wrapper, scale(0), or sr-only) for Probes B & C.
  const isHiddenOrInCollapsedAncestor = local((el: HTMLElement): boolean => {
    let cur: HTMLElement | null = el;
    let depth = 0;
    while (cur && cur !== document.documentElement && depth < 16) {
      if (
        cur.hidden ||
        cur.getAttribute('aria-hidden') === 'true' ||
        cur.hasAttribute('inert')
      ) {
        return true;
      }
      const cs = getStyle(cur);
      if (
        cs.display === 'none' ||
        (cur === el && cs.visibility === 'hidden') ||
        Number.parseFloat(cs.opacity) < minVisibleOpacity ||
        isSrOnlyHidden(cur, cs)
      ) {
        return true;
      }
      if (cs.maxHeight && cs.maxHeight !== 'none' && cs.maxHeight.endsWith('px')) {
        const mh = Number.parseFloat(cs.maxHeight);
        if (Number.isFinite(mh) && mh <= 1) return true;
      }
      const tf = cs.transform;
      if (tf && tf !== 'none' && tf.startsWith('matrix(')) {
        const nums = tf
          .slice(7, -1)
          .split(',')
          .map((v) => Number.parseFloat(v.trim()));
        if (
          nums.length === 6 &&
          nums.every(Number.isFinite) &&
          ((Math.abs(nums[0]) < 1e-4 && Math.abs(nums[1]) < 1e-4) ||
            (Math.abs(nums[2]) < 1e-4 && Math.abs(nums[3]) < 1e-4))
        ) {
          return true;
        }
      }
      if (cur !== el && cs.display !== 'contents' && cs.display !== 'inline') {
        const cr = getRect(cur);
        if (
          (/(hidden|clip)/.test(cs.overflowY) && cr.height <= 2) ||
          (/(hidden|clip)/.test(cs.overflowX) && cr.width <= 2)
        ) {
          return true;
        }
      }
      if (cur === rootScope || cur === document.body) break;
      cur = getComposedParent(cur);
      depth++;
    }
    return false;
  });

  const isTextNodeVisuallyHidden = local((node: Node, stopAt: Element): boolean => {
    let cur = node.parentElement;
    if (!cur) return true;
    if (getStyle(cur).visibility === 'hidden') return true;
    while (cur && cur !== stopAt) {
      if (isSrOnlyHidden(cur)) return true;
      cur = cur.parentElement;
    }
    return false;
  });

  // Only prune effects that descendants cannot override. In particular, visibility
  // and text fill must be checked on the element actually painting each run.
  const hidesButtonSubtree = local((el: Element, style: CSSStyleDeclaration, inInstance: boolean, opacity: string): boolean => {
    if (style.display === 'contents') return false;
    if (Number(opacity) === 0) return true;
    return isSrOnlyHidden(el, style, inInstance, opacity);
  });

  type SvgPaint = Pick<CSSStyleDeclaration,
    'color' | 'visibility' | 'opacity' | 'fill' | 'fillOpacity' | 'stroke' | 'strokeOpacity' | 'strokeWidth'>;
  // Only rank single compounds of type, ID, class and simple attributes. The
  // length cap keeps each count below 256, so the three fields cannot overlap.
  const svgSpecificity = local((selector: string): number | null => {
    if (selector.length > 256 || !/^(?:\*|[\w-]+)?(?:[.#][\w-]+|\[[\w-]+(?:="[\w-]*")?\])*$/.test(selector)) return null;
    const ids = selector.match(/#/g)?.length ?? 0;
    const classes = selector.match(/[.\[]/g)?.length ?? 0;
    return (ids * 256 + classes) * 256 + Number(/^[\w-]/.test(selector));
  });
  type SvgRule = { style: CSSStyleDeclaration; specificity: number | null };
  const svgRuleCache = new WeakMap<SVGElement, SvgRule[]>();
  const svgRules = local((el: SVGElement): SvgRule[] => {
    const cached = svgRuleCache.get(el);
    if (cached) return cached;
    const matches: SvgRule[] = [];
    svgRuleCache.set(el, matches);
    const root = el.getRootNode();
    if (!(root instanceof Document || root instanceof ShadowRoot)) return matches;
    const sheets = root.styleSheets;
    let remaining = 128;
    for (let i = sheets.length - 1; i >= Math.max(0, sheets.length - 4) && remaining > 0; i--) {
      const sheet = sheets[i];
      if (sheet.disabled || (sheet.media.length && !matchMedia(sheet.media.mediaText).matches)) continue;
      try {
        if (sheet.href && new URL(sheet.href, document.baseURI).origin !== location.origin) continue;
        const rules = sheet.cssRules;
        for (let j = rules.length - 1; j >= 0 && remaining-- > 0; j--) {
          const rule = rules[j];
          if (!(rule instanceof CSSStyleRule)) continue;
          const s = rule.style;
          if (!(s.color || s.fill || s.stroke || s.visibility || s.opacity ||
                s.fillOpacity || s.strokeOpacity || s.strokeWidth)) continue;
          const selector = rule.selectorText;
          if (el.matches(selector)) matches.push({ style: s, specificity: svgSpecificity(selector) });
        }
      } catch {
        // Cross-origin rules and namespaced selectors may be inaccessible.
      }
    }
    return matches;
  });

  const svgDeclaration = local((el: SVGElement, key: keyof SvgPaint, attr: string): string => {
    const inline = el.style[key];
    if (el.style.getPropertyPriority(attr)) return inline;
    const rules = svgRules(el).filter(rule => rule.style[key]);
    const important = rules.filter(rule => rule.style.getPropertyPriority(attr));
    if (inline && !important.length) return inline;
    const candidates = important.length ? important : rules;
    if (!candidates.length) return el.getAttribute(attr) ?? '';
    // Computed values on the definition lose inherit/currentColor. Rules arrive
    // in reverse source order, so keep the first match on a specificity tie.
    const first = candidates[0].style[key];
    if (candidates.every(rule => rule.style[key] === first)) return first;
    let best = -1;
    let value = first;
    for (const { style, specificity } of candidates) {
      if (specificity === null) return getStyle(el)[key];
      if (specificity > best) {
        best = specificity;
        value = style[key];
      }
    }
    return value;
  });

  const svgPaint = local((el: SVGElement, style: CSSStyleDeclaration, inherited?: SvgPaint, inInstance = false): SvgPaint => {
    const parent = inInstance && el.parentElement ? getStyle(el.parentElement) : null;
    const value = local((key: keyof SvgPaint, attr: string = key) => {
      const computed = style[key];
      const mayUseColor = (key === 'fill' || key === 'stroke') && computed === style.color;
      const mayInherit = inInstance && inherited && computed === parent?.[key] && computed !== inherited[key];
      if (!mayUseColor && !mayInherit) return computed;

      const declared = inInstance || el instanceof SVGUseElement
        ? svgDeclaration(el, key, attr) : el.style[key] || el.getAttribute(attr) || '';
      const variable = /^var\((--[\w-]+)\)$/.exec(declared);
      const specified = (variable ? style.getPropertyValue(variable[1]) : declared).trim().toLowerCase();
      // A presentation attribute or inline keyword can be overridden by CSS.
      // Rebind it only if the source computation agrees with that keyword.
      if (mayUseColor && specified === 'currentcolor') return 'currentcolor';
      const inherits = specified === 'inherit' || (key === 'color' && specified === 'currentcolor') ||
        (key !== 'opacity' && (!specified || specified === 'unset'));
      if (!inherits || !inherited) return computed;
      if (mayUseColor && inherited[key] === 'currentcolor') return 'currentcolor';
      return mayInherit ? inherited[key] : computed;
    });
    return {
      color: value('color'), opacity: value('opacity'),
      visibility: value('visibility'), fill: value('fill'), fillOpacity: value('fillOpacity', 'fill-opacity'),
      stroke: value('stroke'), strokeOpacity: value('strokeOpacity', 'stroke-opacity'),
      strokeWidth: value('strokeWidth', 'stroke-width'),
    };
  });

  const svgInk = local((paint: SvgPaint) => {
    const visible = local((value: string, opacity: string) => {
      const color = value === 'currentcolor' ? paint.color : value;
      return color !== 'none' && Number(opacity) > 0 && !isTransparentBg(color) ? color : undefined;
    });
    return {
      fill: visible(paint.fill, paint.fillOpacity),
      stroke: Number.parseFloat(paint.strokeWidth) > 0 ? visible(paint.stroke, paint.strokeOpacity) : undefined,
    };
  });

  const paintsGlyphs = local((
    el: Element, style: CSSStyleDeclaration, clippedBackground: boolean, paint: SvgPaint,
  ): boolean => {
    if (el instanceof SVGElement) {
      if (!(el instanceof SVGTextContentElement)) return false;
      const { fill, stroke } = svgInk(paint);
      return !!(fill || stroke);
    }
    return clippedBackground ||
      parseCssRgba(style.webkitTextFillColor || style.color)?.[3] !== 0 ||
      (Number.parseFloat(style.webkitTextStrokeWidth) > 0 && parseCssRgba(style.webkitTextStrokeColor)?.[3] !== 0) ||
      style.textShadow !== 'none';
  });

  type SvgInstance = { projection: DOMMatrix | null; viewport: SVGSVGElement | null; host: SVGUseElement };
  const svgMatrices = new WeakMap<SVGGraphicsElement, DOMMatrix | null>();
  const svgTextBoxes = new WeakMap<SVGTextContentElement, DOMRect>();
  const screenMatrix = local((el: SVGGraphicsElement): DOMMatrix | null => {
    const cached = svgMatrices.get(el);
    if (cached !== undefined) return cached;
    const matrix = el.getScreenCTM();
    const result = matrix && DOMMatrix.fromMatrix(matrix);
    svgMatrices.set(el, result);
    return result;
  });

  // Replace the definition parent's coordinate system with the host's. The
  // browser includes transforms in the CTM, but applies use x/y separately.
  const useProjection = local((use: SVGUseElement, target: SVGElement, outer?: SvgInstance): DOMMatrix | null => {
    if (!(target.parentElement instanceof SVGGraphicsElement) ||
        (target.matches('symbol, svg') && target.hasAttribute('viewBox'))) return null;
    const host = screenMatrix(use);
    const source = screenMatrix(target.parentElement);
    if (!host || !source || (outer && !outer.projection)) return null;
    const style = getStyle(use);
    const offset = local((axis: 'x' | 'y') => {
      const length = style.getPropertyValue(axis);
      return length.endsWith('px') ? Number.parseFloat(length) : use[axis].animVal.value;
    });
    const matrix = outer?.projection ? outer.projection.multiply(host) : host;
    return matrix.translate(offset('x'), offset('y')).multiply(source.inverse());
  });

  const iconSelector = 'svg, img, i, [data-icon], span';
  type TextClip = Pick<DOMRect, 'left' | 'right' | 'top' | 'bottom'>;
  const textClips = new WeakMap<HTMLElement, TextClip>();
  const buttonTextRects = new WeakMap<Node, DOMRectList>();
  const unclipped = { left: -Infinity, right: Infinity, top: -Infinity, bottom: Infinity };
  // Include the text owner itself. Out-of-flow labels can escape clipping
  // wrappers between them and their containing block.
  const textClip = local((el: HTMLElement, depth = 0): TextClip => {
    const cached = textClips.get(el);
    if (cached) return cached;
    if (depth > 32 || el === document.documentElement) return unclipped;
    const style = getStyle(el);
    const parent = style.position === 'absolute' || style.position === 'fixed' ? el.offsetParent : el.parentElement;
    let clip = parent instanceof HTMLElement ? textClip(parent, depth + 1) : unclipped;
    const x = style.overflowX !== 'visible';
    const y = style.overflowY !== 'visible';
    if ((x || y) && style.display !== 'contents' && style.display !== 'inline') {
      const r = getRect(el);
      const { offsetWidth, offsetHeight } = el;
      const sx = offsetWidth ? r.width / offsetWidth : 1;
      const sy = offsetHeight ? r.height / offsetHeight : 1;
      let left: number, right: number, top: number, bottom: number;
      const margin = buttonClipMargin(style);
      if (margin && margin !== '0px') {
        // Computed values are a length, a reference box, or both. Expand
        // this box in local CSS pixels before intersecting ancestor clips.
        const [box, length] = margin.split(' ');
        const outset = Number.parseFloat(length ?? box) || 0;
        const inset = local((side: 'Left' | 'Right' | 'Top' | 'Bottom') =>
          (box === 'border-box' ? 0 : Number.parseFloat(style[`border${side}Width`])) +
          (box === 'content-box' ? Number.parseFloat(style[`padding${side}`]) : 0) - outset);
        left = r.left + inset('Left') * sx;
        right = r.right - inset('Right') * sx;
        top = r.top + inset('Top') * sy;
        bottom = r.bottom - inset('Bottom') * sy;
      } else {
        left = r.left + el.clientLeft * sx;
        top = r.top + el.clientTop * sy;
        right = left + el.clientWidth * sx;
        bottom = top + el.clientHeight * sy;
      }
      clip = {
        left: x ? Math.max(clip.left, left) : clip.left,
        right: x ? Math.min(clip.right, right) : clip.right,
        top: y ? Math.max(clip.top, top) : clip.top,
        bottom: y ? Math.min(clip.bottom, bottom) : clip.bottom,
      };
    }
    textClips.set(el, clip);
    return clip;
  });
  // Restrict contact checks to one shape and one visible HTML run. Use the
  // browser's instance bounds for sprites, including viewBox and local scales.
  type ButtonShape = { host: SVGGraphicsElement; paint: SvgPaint };
  const buttonInkHint = local((
    button: HTMLElement, box: DOMRect, { host: shape, paint }: ButtonShape, node: Text,
  ): VisualAtom['iconTextHint'] => {
    const owner = node.parentElement;
    const fragments = buttonTextRects.get(node);
    if (!(owner instanceof HTMLElement) || fragments?.length !== 1) return;
    const label = fragments[0];
    const mark = getRect(shape);
    if (mark.width < 4 || mark.width > 32 || mark.height < 4 || mark.height > 32 ||
        label.width < 4 || label.bottom <= mark.top || label.top >= mark.bottom ||
        label.left > mark.right + 2 || mark.left > label.right + 2) return;
    const style = getStyle(owner);
    const color = parseCssRgba(style.webkitTextFillColor || style.color);
    if (!color || color[3] !== 1 || style.textShadow !== 'none' ||
        Number.parseFloat(style.webkitTextStrokeWidth) > 0) return;

    // Unknown clipping effects or a partly clipped run can move the visible
    // boundary away from its geometric edge. Keep ordinary text analysis intact.
    const intact = local((el: Element, r: DOMRect) => {
      const inside = local((c: TextClip) =>
        r.left >= c.left && r.right <= c.right && r.top >= c.top && r.bottom <= c.bottom);
      if (!inside(box)) return false;
      let parent: Element | null = el;
      let checkedClip = false;
      for (let depth = 0; parent && depth <= 32; depth++, parent = parent.parentElement) {
        const s = getStyle(parent);
        if (s.opacity !== '1' || s.clipPath !== 'none' || s.clip !== 'auto' ||
            s.maskImage !== 'none' || s.filter !== 'none' || s.mixBlendMode !== 'normal') return false;
        if (parent instanceof SVGSVGElement && s.overflow !== 'visible' && !inside(getRect(parent))) return false;
        if (!checkedClip && parent instanceof HTMLElement) {
          if (!inside(textClip(parent))) return false;
          checkedClip = true;
        }
        if (parent === button) return true;
      }
      return false;
    });
    if (paint.opacity !== '1' || !intact(shape, mark) || !intact(owner, label)) return;
    // The use host supplies geometry, but the referenced shape supplies the paint.
    const { fill, stroke } = svgInk(paint);
    const textColor: [number, number, number] = [color[0], color[1], color[2]];
    const hint = { icon: toBoxRect(mark), text: toBoxRect(label), textColor };
    if (fill && paint.fillOpacity !== '1') return;
    if (!stroke) return hint;
    const outline = parseCssRgba(stroke);
    if (!outline || outline[3] !== 1 || paint.strokeOpacity !== '1') return;
    const strokeColor: [number, number, number] = [outline[0], outline[1], outline[2]];
    const distance = rgbColorDist(strokeColor, textColor);
    if (fill) {
      const interior = parseCssRgba(fill);
      if (!interior || interior[3] !== 1) return;
      const fillColor: [number, number, number] = [interior[0], interior[1], interior[2]];
      if (rgbColorDist(fillColor, textColor) < 80) return;
      // Only direct rects have a known, bounded horizontal stroke extent.
      // A use host's transform need not include the symbol's internal scale.
      if (distance === 0 && shape instanceof SVGRectElement) {
        const matrix = screenMatrix(shape);
        const s = getStyle(shape);
        if (!matrix?.is2D || matrix.b || matrix.c || !paint.strokeWidth.endsWith('px') ||
            s.vectorEffect !== 'none' || s.strokeDasharray !== 'none' ||
            s.markerStart !== 'none' || s.markerMid !== 'none' || s.markerEnd !== 'none') return;
        const strokeWidthPx = Number.parseFloat(paint.strokeWidth) * Math.abs(matrix.a);
        if (!(strokeWidthPx > 0 && strokeWidthPx < hint.icon.width)) return;
        return { ...hint, strokeColor, outlinedRect: { strokeWidthPx, fillColor } };
      }
    }
    if (distance < 80) return;
    return { ...hint, strokeColor };
  });

  const readButtonContent = local((button: HTMLElement, box: DOMRect, badges: readonly Element[]) => {
    const textNodes: Text[] = [];
    const icons: Element[] = [];
    let text = '';
    let remaining = 256;
    let runs = 0;
    let shape: ButtonShape | undefined;
    let shapes = 0;
    let range: Range | undefined;
    const references = new Set<Element>();
    const overlapsButton = local((r: DOMRect) => r.width > 0 && r.height > 0 &&
      r.right > box.left && r.left < box.right && r.bottom > box.top && r.top < box.bottom);
    const visibleSvgBox = local((r: DOMRect, viewport: SVGSVGElement | null): boolean => {
      if (!overlapsButton(r)) return false;
      if (!viewport) return true;
      const clip = getRect(viewport);
      const style = getStyle(viewport);
      return (style.overflowX === 'visible' || (r.right > clip.left && r.left < clip.right)) &&
        (style.overflowY === 'visible' || (r.bottom > clip.top && r.top < clip.bottom));
    });
    const visibleSvgText = local((el: SVGTextContentElement, instance?: SvgInstance): boolean => {
      if (!instance) return visibleSvgBox(getRect(el), el.ownerSVGElement);
      // A use box can include unrelated visible shapes. Project only this
      // text's local box, retaining the host evidence if layout is unavailable.
      const source = screenMatrix(el);
      if (!source || !instance.projection) return true;
      const m = instance.projection.multiply(source);
      if (!Number.isFinite(m.a)) return true;
      let local = svgTextBoxes.get(el);
      if (!local) {
        local = el.getBBox();
        svgTextBoxes.set(el, local);
      }
      if (!local.width || !local.height) return true;
      const { x, y, width, height } = local;
      const center = m.transformPoint({ x: x + width / 2, y: y + height / 2 });
      const w = Math.abs(m.a * width) + Math.abs(m.c * height);
      const h = Math.abs(m.b * width) + Math.abs(m.d * height);
      return visibleSvgBox(new DOMRect(center.x - w / 2, center.y - h / 2, w, h), instance.viewport);
    });
    // Bound all DOM work separately from the 32 meaningful text runs. Walk direct
    // children so rejected subtrees (including SVG paths and metadata) cost one visit.
    const visit = local((
      el: Element, depth: number, clippedBackground: boolean, positioned = false,
      inherited?: SvgPaint, instance?: SvgInstance,
    ): boolean => {
      if (depth > 32) return false;
      if (el instanceof SVGElement) {
        if (!(el instanceof SVGGeometryElement) && !(el instanceof SVGTextContentElement) &&
            !el.matches('svg, g, a, switch, foreignObject, use') &&
            !(el instanceof SVGSymbolElement && references.has(el))) return true;
      } else if (SKIP_TAGS.has(el.tagName)) return true;
      const style = getStyle(el);
      const paint = el instanceof SVGElement ? svgPaint(el, style, inherited, !!instance) : style;
      if (hidesButtonSubtree(el, style, !!instance, paint.opacity)) return true;
      if (el instanceof SVGGeometryElement) {
        const { fill, stroke } = svgInk(paint);
        if (paint.visibility === 'visible' && (fill || stroke)) {
          shape = { host: instance?.host ?? el, paint };
          shapes++;
        }
        return true;
      }
      if (el instanceof SVGUseElement) {
        // Only the outer instance has layout. Resolve fragments in this tree only;
        // never load external sprites or expand cycles and repeated uses unboundedly.
        if (!instance && !visibleSvgBox(getRect(el), el.ownerSVGElement)) return true;
        const href = el.href.animVal;
        if (!href.startsWith('#')) return false;
        const root = el.getRootNode();
        if (!(root instanceof Document || root instanceof ShadowRoot)) return false;
        const target = root.getElementById(href.slice(1));
        if (!(target instanceof SVGElement) || references.has(target)) return true;
        if (--remaining < 0) return false;
        references.add(target);
        const complete = visit(target, depth + 1, clippedBackground, false, paint, {
          host: instance?.host ?? el,
          projection: useProjection(el, target, instance), viewport: instance ? instance.viewport : el.ownerSVGElement,
        });
        references.delete(target);
        return complete;
      }
      const visible = paint.visibility === 'visible';
      const runsBefore = runs;
      const checkPosition = positioned || (el !== button && (style.position === 'absolute' || style.position === 'fixed'));
      const clipped = clippedBackground || (
        style.display !== 'contents' && style.backgroundClip.includes('text') &&
        (style.backgroundImage !== 'none' || !isTransparentBg(style.backgroundColor))
      );
      for (let node = el.firstChild; node; node = node.nextSibling) {
        if (--remaining < 0) return false;
        if (node instanceof Element) {
          if (!badges.includes(node) && !visit(node, depth + 1, clipped, checkPosition, paint, instance)) return false;
        } else if (node instanceof Text && visible && paintsGlyphs(el, style, clipped, paint)) {
          if (!node.data.trim()) {
            if (text) text += ' ';
            continue;
          }
          if (el instanceof SVGTextContentElement) {
            if (!visibleSvgText(el, instance)) continue;
          } else if (!instance && el instanceof HTMLElement) {
            // A union box can bridge two invisible lines. Keep the whole run
            // for wrap and contrast checks if even one fragment is partly visible.
            const clip = textClip(el);
            range ??= document.createRange();
            range.selectNodeContents(node);
            const fragments = range.getClientRects();
            let seen = false;
            for (let i = 0; i < fragments.length; i++) {
              if (i >= 32) return false;
              const r = fragments[i];
              if (Math.max(box.left, clip.left, r.left) < Math.min(box.right, clip.right, r.right) &&
                  Math.max(box.top, clip.top, r.top) < Math.min(box.bottom, clip.bottom, r.bottom)) {
                seen = true;
                break;
              }
            }
            if (!seen) continue;
            if (runs < 16 && fragments.length <= 32) buttonTextRects.set(node, fragments);
          }
          if (++runs > 32) return false;
          // A Range on a definition would measure the source instead of this instance.
          if (!instance) textNodes.push(node);
          text += node.data;
        }
      }
      if (el !== button && !instance && visible && icons.length < 8 && el.matches(iconSelector) &&
          (!checkPosition || overlapsButton(getRect(el))) &&
          (!(el instanceof SVGSVGElement) || runs === runsBefore)) icons.push(el);
      return true;
    });
    const complete = visit(button, 0, false);
    const iconTextHint = complete && shapes === 1 && shape && runs === 1 && textNodes.length === 1
      ? buttonInkHint(button, box, shape, textNodes[0]) : undefined;
    return { text: text.replace(/\s+/g, ' ').trim(), textNodes, icons, complete, iconTextHint };
  });

  // Measure rendered text lines inside short single-line controls via read-only Range.getClientRects().
  // Groups text rects per nearest block-formatting container so intentional stacked title + subtitle
  // rich options (`<span style="display:block">Title</span><span style="display:block">Meta</span>`)
  // are NOT misclassified as unexpected text wrapping, while any single inline run wrapping onto 2+ lines IS caught.
  const countTextLines = local((el: HTMLElement, buttonContent?: ReturnType<typeof readButtonContent>): number | undefined => {
    const raw = buttonContent?.text ?? (el.textContent ?? '').replace(/\s+/g, ' ').trim();
    if (!raw || raw.length > 32) return undefined;
    try {
      const range = document.createRange();
      const lineTopsByBlock = new Map<Element, number[]>();
      const tw = buttonContent ? undefined : document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      for (let i = 0; i < 16; i++) {
        const node = buttonContent ? buttonContent.textNodes[i] : tw?.nextNode();
        if (!node) break;
        if (node.nodeValue?.trim()) {
          // W3-2: Filter visually hidden `sr-only` / `clip: rect(0,0,0,0)` / `1px×1px overflow:hidden`
          // text nodes so screen-reader-only descriptions never cause false `control-unexpected-wrap`.
          if (!buttonContent && isTextNodeVisuallyHidden(node, el)) continue;
          let blockOwner: Element = el;
          let cur = node.parentElement;
          while (cur && cur !== el) {
            const disp = getStyle(cur).display;
            if (disp !== 'inline' && disp !== 'contents') {
              blockOwner = cur;
              break;
            }
            cur = cur.parentElement;
          }
          const lineTops = lineTopsByBlock.get(blockOwner) ?? [];
          let rects = buttonContent ? buttonTextRects.get(node) : undefined;
          if (!rects) {
            range.selectNodeContents(node);
            rects = range.getClientRects();
          }
          for (let j = 0; j < rects.length; j++) {
            const r = rects[j];
            if (r.width < 2 || r.height < 4) continue;
            if (!lineTops.some((t) => Math.abs(t - r.top) <= 4)) {
              lineTops.push(r.top);
            }
          }
          lineTopsByBlock.set(blockOwner, lineTops);
        }
      }
      let maxLines = 1;
      for (const tops of lineTopsByBlock.values()) {
        if (tops.length > maxLines) maxLines = tops.length;
      }
      return maxLines > 1 ? maxLines : undefined;
    } catch {
      return undefined;
    }
  });


  // Phase 2 — one bounded walk, including open shadow trees. Index visible non-atoms
  // too: a clipped paragraph need not contribute a rail. After the atom/node cap,
  // only continue indexing for a small, separately accounted page-signal budget.
  const sampleDom = local((rootScope: HTMLElement) => {
    const signalNodes: HTMLElement[] = [];
    const targetNodes: HTMLElement[] | undefined = options.includeWebTargets ? [] : undefined;
    let targetOnlyCount = 0;
    const traversable = new WeakSet<Element>();
    const supplementalLimit = 512;
    let supplementalNodesVisited = 0;
    let supplementalBudgetReached = false;
    const detectedSegmentedSet = new Set<HTMLElement>();
    const detectedOptionSet = new Set<HTMLElement>();

    let domNodesVisited = 0;
    let prunedSubtrees = 0;
    let tableRowsSampled = 0;
    let virtualItemsSampled = 0;
    let samplingTruncated = false;
    const rowGroupCounts = new WeakMap<Element, number>();
    const virtualGroupCounts = new WeakMap<Element, number>();
    const candidateElements: Array<{
      el: HTMLElement;
      kind: AtomKind;
      subKind: VisualAtom['subKind'];
      isPillCandidate?: boolean;
      isWrappedActionLink?: boolean;
      hasDistinctSurface?: boolean;
      borderRadiusPx?: number;
      topBorderRadiusPx?: number;
      bottomBorderRadiusPx?: number;
      isFlushJoined?: boolean;
      isCircularControl?: boolean;
      isGraphicControl?: boolean;
      controlTag?: string;
      inputBtnText?: string;
      buttonContent?: ReturnType<typeof readButtonContent>;
      backgroundIcon?: 'left' | 'right';
      floatingBadgeRects?: readonly BoxRect[];
      rect: BoxRect;
    }> = [];
    const seenAtomElements = new Set<HTMLElement>();
    const separatorRects: BoxRect[] = [];
    const MAX_SEPARATORS = 64;

    const maybeRecordSeparator = local((el: HTMLElement): boolean => {
      if (separatorRects.length >= MAX_SEPARATORS) return false;
      const isSemanticSep = el.tagName === 'HR' || el.getAttribute('role') === 'separator';
      const rawTxt = (el.textContent ?? '').replace(/\s+/g, ' ').trim();
      const isInteractiveTag = el.matches('a, button, input, select, textarea, label, h1, h2, h3, h4, h5, h6');
      const isCandidateLabeledDivider =
        !isSemanticSep &&
        !isInteractiveTag &&
        rawTxt.length > 0 &&
        rawTxt.length <= 12 &&
        el.children.length <= 3 &&
        !el.querySelector('a, button, input, select, textarea');

      // A section can be both a content container and a divider. Record only its
      // painted edge and continue normal extraction for the section itself.
      if (!isSemanticSep && !isInteractiveTag && el.children.length > 0) {
        const css = getStyle(el);
        const thickness = Number.parseFloat(css.borderBottomWidth);
        if (thickness >= 0.5 && thickness <= 3 && css.borderBottomStyle !== 'none' &&
            css.borderTopStyle === 'none' && css.borderLeftStyle === 'none' &&
            css.borderRightStyle === 'none' && !isTransparentBg(css.borderBottomColor) &&
            css.visibility === 'visible' && Number(css.opacity) >= minVisibleOpacity) {
          const box = getRect(el);
          if (box.width >= 60) {
            // A transformed bounding box need not end at the painted bottom edge.
            let node: HTMLElement | null = el;
            for (let depth = 0; node && depth < MAX_COMPOSED_HOPS; depth++) {
              const cs = getStyle(node);
              if (cs.transform !== 'none' || cs.rotate !== 'none' || cs.scale !== 'none') return false;
              node = getComposedParent(node);
            }
            if (node) return false;
            const edge = new DOMRect(box.left, box.bottom - thickness, box.width, thickness);
            const visible = clipVisibleBox(el, true, edge);
            if (typeof visible === 'object') separatorRects.push(visible);
            return false;
          }
        }
      }
      if (!isSemanticSep && !isCandidateLabeledDivider) {
        if (el.children.length > 0 || rawTxt.length > 0) return false;
      }
      const style = getStyle(el);
      if (
        style.display === 'none' ||
        style.visibility === 'hidden' ||
        Number.parseFloat(style.opacity) < minVisibleOpacity
      ) {
        return false;
      }
      const rect = getRect(el);
      if (viewportOnly && (rect.bottom < minY || rect.top > maxY || rect.right < minX || rect.left > maxX)) {
        return false;
      }
      const parentEl = getComposedParent(el);
      const parentVisible =
        !parentEl ||
        parentEl === document.documentElement ||
        parentEl === document.body ||
        isVisibleWithinClippingAncestors(parentEl);
      if (!parentVisible) return false;

      // W3-5: Detect labeled horizontal text dividers such as `─── or ───` (flex + ::before/::after
      // horizontal rules, child thin bars/<hr>, or centered border-top/border-bottom divider wrappers).
      if (isCandidateLabeledDivider) {
        if (rect.width < 60 || rect.height < 8 || rect.height > 40) return false;
        const isHorizPseudoRule = local((target: Element, pseudo: '::before' | '::after', minW = 12): boolean => {
          const ps = getStyle(target, pseudo);
          if (ps.content === 'none' || ps.content === 'normal') return false;
          const ph = Number.parseFloat(ps.height) || 0;
          const pw = Number.parseFloat(ps.width) || 0;
          const hasLineBorder =
            ((Number.parseFloat(ps.borderTopWidth) || 0) >= 0.5 &&
              ps.borderTopStyle !== 'none' &&
              !isTransparentBg(ps.borderTopColor)) ||
            ((Number.parseFloat(ps.borderBottomWidth) || 0) >= 0.5 &&
              ps.borderBottomStyle !== 'none' &&
              !isTransparentBg(ps.borderBottomColor));
          const hasLineBg = !isTransparentBg(ps.backgroundColor) && ph >= 0.5 && ph <= 4;
          return (hasLineBg || (hasLineBorder && ph <= 4)) && (pw >= minW || (minW <= 12 && (Number.parseFloat(ps.flexGrow) || 0) > 0));
        });
        const fullSpanW = Math.max(48, rect.width * 0.7);
        const hasPseudoPair =
          (isHorizPseudoRule(el, '::before') && isHorizPseudoRule(el, '::after')) ||
          isHorizPseudoRule(el, '::before', fullSpanW) ||
          isHorizPseudoRule(el, '::after', fullSpanW) ||
          (el.children.length === 1 &&
            ((isHorizPseudoRule(el.children[0], '::before') && isHorizPseudoRule(el.children[0], '::after')) ||
              isHorizPseudoRule(el.children[0], '::before', fullSpanW) ||
              isHorizPseudoRule(el.children[0], '::after', fullSpanW)));
        let childThinLines = 0;
        for (let ci = 0; ci < el.children.length; ci++) {
          const ch = el.children[ci] as HTMLElement;
          if (ch.tagName === 'HR' || ch.getAttribute('role') === 'separator') {
            childThinLines += 2;
            break;
          }
          const cs = getStyle(ch);
          const cr = getRect(ch);
          if (cr.height >= 0.5 && cr.height <= 4 && cr.width >= 16) {
            const chHasBg = !isTransparentBg(cs.backgroundColor);
            const chHasBorder =
              ((Number.parseFloat(cs.borderTopWidth) || 0) >= 0.5 &&
                cs.borderTopStyle !== 'none' &&
                !isTransparentBg(cs.borderTopColor)) ||
              ((Number.parseFloat(cs.borderBottomWidth) || 0) >= 0.5 &&
                cs.borderBottomStyle !== 'none' &&
                !isTransparentBg(cs.borderBottomColor));
            if (chHasBg || chHasBorder) childThinLines++;
          }
        }
        const hasSingleEdgeBorder =
          el.children.length <= 1 &&
          (style.textAlign === 'center' ||
            style.justifyContent === 'center' ||
            style.display === 'flex' ||
            style.display === 'inline-flex') &&
          (((Number.parseFloat(style.borderTopWidth) || 0) >= 0.5 &&
            style.borderTopStyle !== 'none' &&
            !isTransparentBg(style.borderTopColor)) !==
            ((Number.parseFloat(style.borderBottomWidth) || 0) >= 0.5 &&
              style.borderBottomStyle !== 'none' &&
              !isTransparentBg(style.borderBottomColor)));
        if (hasPseudoPair || childThinLines >= 2 || hasSingleEdgeBorder) {
          separatorRects.push(toBoxRect(rect));
          return true;
        }
        return false;
      }

      const isHorizLine = rect.height >= 0.5 && rect.height <= 4 && rect.width >= 20;
      const isVertLine = rect.width >= 0.5 && rect.width <= 4 && rect.height >= 10 && rect.height <= 72;
      if (isSemanticSep) {
        if ((rect.width >= 1 && rect.height >= 0.5) && (isHorizLine || isVertLine || (rect.width >= 20 && rect.height <= 16) || (rect.height >= 10 && rect.width <= 16))) {
          separatorRects.push(toBoxRect(rect));
          return true;
        }
        return false;
      }
      if (!isHorizLine && !isVertLine) return false;
      const hasBg = !isTransparentBg(style.backgroundColor);
      const hasBorder = (['Top', 'Bottom', 'Left', 'Right'] as const).some(
        (side) =>
          (Number.parseFloat(style[`border${side}Width`]) || 0) >= 0.5 &&
          style[`border${side}Style`] !== 'none' &&
          !isTransparentBg(style[`border${side}Color`]),
      );
      if (!hasBg && !hasBorder) return false;
      separatorRects.push(toBoxRect(rect));
      return true;
    });

    // When `rootScope` is an explicit outer Popup wrapper (e.g. Base UI `<Popup>`, Radix popper
    // content wrapper, `.ant-select-dropdown`, `.MuiPopover-paper`) rather than `<body>`/dialog/menu/tabpanel,
    // allow its own in-flow `[role="listbox"]` or `[role="menu"]` child while still pruning nested overlays.
    const rootIsOuterPopupShell =
      hasExplicitRoot &&
      rootScope !== document.body &&
      rootScope !== document.documentElement &&
      !rootScope.matches(OVERLAY_PRUNE_SELECTOR) &&
      rootScope.getAttribute('role') !== 'tabpanel';

    // When isolating an explicit overlay container (dropdown/menu/popover/dialog/tab-panel),
    // record the container surface itself as a card ONLY if it has a visible surface (not a transparent layout tabpanel).
    if (
      hasExplicitRoot &&
      rootScope !== document.body &&
      rootScope !== document.documentElement &&
      rootScope.tagName !== 'MAIN'
    ) {
      const rootRect = getRect(rootScope);
      const rootStyle = getStyle(rootScope);
      const rootHasBorder =
        ((Number.parseFloat(rootStyle.borderTopWidth) || 0) >= 1 && rootStyle.borderTopStyle !== 'none') ||
        ((Number.parseFloat(rootStyle.borderBottomWidth) || 0) >= 1 && rootStyle.borderBottomStyle !== 'none');
      const rootHasShadow = rootStyle.boxShadow !== 'none' && rootStyle.boxShadow.length > 4;
      let rootHasDistinctSurface = !isTransparentBg(rootStyle.backgroundColor) || rootHasBorder || rootHasShadow;
      // W2.3: Inline flow submenus inside <aside>/<nav> with no border/shadow and matching ancestor bg
      // do not form an independent floating surface (eliminates false `surface-boundary-invisible` while keeping padding checks).
      if (
        rootHasDistinctSurface &&
        !rootHasBorder &&
        !rootHasShadow &&
        (rootStyle.position === 'static' || rootStyle.position === 'relative') &&
        Boolean(rootScope.closest('aside, nav, [role="navigation"], [role="complementary"]'))
      ) {
        const rootBg = parseCssRgba(rootStyle.backgroundColor);
        if (rootBg && rootBg[3] >= 0.85) {
          const ancBg = resolveEffectiveOpaqueBg(rootScope.parentElement);
          if (rgbColorDist([rootBg[0], rootBg[1], rootBg[2]], ancBg) < 6) {
            rootHasDistinctSurface = false;
          }
        }
      }
      const isTransparentTabPanel =
        rootScope.getAttribute('role') === 'tabpanel' && !rootHasDistinctSurface;
      if (
        !isTransparentTabPanel &&
        rootStyle.display !== 'none' &&
        rootStyle.visibility !== 'hidden' &&
        Number.parseFloat(rootStyle.opacity) >= 0.05 &&
        rootRect.width >= 60 &&
        rootRect.height >= 24 &&
        !(rootRect.width >= vw * 0.96 && rootRect.height >= vh * 0.9)
      ) {
        detectedCardSet.add(rootScope);
        seenAtomElements.add(rootScope);
        candidateElements.push({
          el: rootScope,
          kind: 'card',
          subKind: 'card',
          hasDistinctSurface: rootHasDistinctSurface,
          rect: toBoxRect(rootRect),
        });
      }
    }

    // Probe C measures exposed boxes and text in the main walk. Ancestor scroll
    // extents also include pseudo-elements and virtual spacers, even through cards.
    // DOMRect and Range use viewport pixels. client/offset/scroll metrics use
    // rounded layout pixels, before CSS zoom and ancestor transforms.
    const noticeAxis = local((
      start: number, end: number, size: number, clientStart: number, clientSize: number,
      startBorder: string, endBorder: string,
    ) => {
      const scale = size > 0 ? (end - start) / size : 1;
      const before = Number.parseFloat(startBorder) || 0;
      const after = Number.parseFloat(endBorder) || 0;
      // Prefer fractional borders unless a scrollbar gutter also takes up space.
      const gutter = size - clientSize > before + after + 1;
      return {
        scale,
        start: start + (gutter ? clientStart : before) * scale,
        end: end - (gutter ? size - clientStart - clientSize : after) * scale,
      };
    });
    const createNoticeScope = local((el: HTMLElement) => {
      const r = getRect(el);
      const s = getStyle(el);
      const edges = {
        x: noticeAxis(r.left, r.right, el.offsetWidth, el.clientLeft, el.clientWidth, s.borderLeftWidth, s.borderRightWidth),
        y: noticeAxis(r.top, r.bottom, el.offsetHeight, el.clientTop, el.clientHeight, s.borderTopWidth, s.borderBottomWidth),
        right: -Infinity,
        bottom: -Infinity,
        controls: { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity },
        nodeBudget: maxDomNodesVisited,
        textBudget: 120,
      };
      const zoom = el.currentCSSZoom || 1;
      return { edges, exposeX: true, exposeY: true, measureContent: true, zoom, transformY: edges.y.scale / zoom };
    });
    const noticeContent = new WeakMap<HTMLElement, ReturnType<typeof createNoticeScope>>();
    const parentNoticeScope = local((el: HTMLElement) => {
      if (getStyle(el).position === 'fixed') return;
      const parent = clippingParent(el);
      return parent && noticeContent.get(parent);
    });
    const trackNoticeContent = local((el: HTMLElement) => {
      const isNotice = pageNotices.has(el);
      const scope = isNotice ? createNoticeScope(el) : parentNoticeScope(el);
      if (!scope) return;
      const { edges } = scope;
      let { exposeX, exposeY } = scope;
      const style = getStyle(el);
      if (isNotice) {
        if (!/(hidden|clip)/.test(`${style.overflowX} ${style.overflowY}`)) return;
        if (el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight) edges.textBudget = 0;
      }
      // Collection membership follows DOM ancestry even when an absolute spacer
      // escapes its parent's clipping. Only classified controls count inside it.
      const domParent = el.parentElement && noticeContent.get(el.parentElement);
      const measureContent = isNotice ||
        (domParent?.measureContent === true && !el.matches('table, [role="list"], [role="listbox"]'));
      if (!isNotice && style.display !== 'contents') {
        // A scrollport exposes its own box, but only passes through descendants
        // on axes with visible overflow. Tables have their own probe.
        const visibleX = style.display === 'inline' || style.overflowX === 'visible';
        const visibleY = style.display === 'inline' || style.overflowY === 'visible';
        if (measureContent && (seenAtomElements.has(el) || !el.childElementCount || !visibleX || !visibleY)) {
          const rect = getRect(el);
          if (exposeX && style.pointerEvents !== 'none') edges.right = Math.max(edges.right, rect.right);
          if (exposeY) edges.bottom = Math.max(edges.bottom, rect.bottom);
        }
        exposeX &&= visibleX;
        exposeY &&= visibleY;
        if (!exposeX && !exposeY) return;
      }
      // Zoom affects line layout; transforms apply after the browser splits the
      // leading. Carry them separately, even through zero-height wrappers.
      let { zoom, transformY } = scope;
      if (!isNotice && measureContent && exposeY && edges.textBudget > 0 && style.display !== 'contents') {
        zoom = el.currentCSSZoom || zoom;
        // Non-replaced inline boxes do not apply CSS transforms.
        if (style.display !== 'inline') {
          if (style.transform !== 'none') transformY *= Math.abs(new DOMMatrixReadOnly(style.transform).m22);
          if (style.scale && style.scale !== 'none') {
            const [x, y = x] = style.scale.split(' ');
            transformY *= Math.abs(Number(y));
          }
        }
      }
      noticeContent.set(el, { edges, exposeX, exposeY, measureContent, zoom, transformY });
      if (!measureContent) return;
      let lineHeight: number | undefined;
      for (let node = el.firstChild; node && edges.nodeBudget > 0 && edges.textBudget > 0; node = node.nextSibling) {
        edges.nodeBudget--;
        if (node.nodeType !== Node.TEXT_NODE || !node.nodeValue?.trim()) continue;
        edges.textBudget--;
        const range = document.createRange();
        range.selectNodeContents(node);
        const lines = range.getClientRects();
        // currentCSSZoom can represent 0.7 as 0.699999988. Stabilize the
        // zoomed line height before rounding down the first half of leading.
        lineHeight ??= round2((Number.parseFloat(style.lineHeight) || 0) * zoom);
        // Range measures glyph runs without CSS leading. Start at the final
        // fragment so a long wrapped paragraph retains its full bottom edge.
        for (let i = lines.length - 1; i >= 0 && edges.textBudget > 0; i--, edges.textBudget--) {
          const rect = lines[i];
          if (rect.width < 1 || rect.height < 1) continue;
          if (exposeX && style.pointerEvents !== 'none') edges.right = Math.max(edges.right, rect.right);
          // Range is already transformed. Split leading in layout pixels and
          // project only the missing bottom half back into viewport pixels.
          if (exposeY && transformY > 0) {
            const leading = Math.max(0, lineHeight - Math.round(rect.height / transformY));
            edges.bottom = Math.max(edges.bottom, rect.bottom + (leading - Math.floor(leading / 2)) * transformY);
          }
        }
      }
    });


    // Reversible visibility is lower priority than visible siblings. Revisit
    // these branches once, within both the shared caps and a small sub-budget.
    const deferred: Array<{ el: Element; shadowDepth: number }> = [];
    const visibilityLimit = 256;
    let checkingVisibility = false;
    let visibilityNodes = 0;
    let visibilityBudgetReached = false;
    const stopReason = local((): SamplingEvidence['stopReason'] =>
      candidateElements.length >= maxAtoms ? 'max-atoms' :
      domNodesVisited >= maxDomNodesVisited ? 'max-dom-nodes' :
      visibilityBudgetReached ? 'max-visibility-nodes' : 'complete');
    let supplementing = false;
    const claimVisit = local(() => {
      if (checkingVisibility && visibilityNodes >= visibilityLimit) {
        visibilityBudgetReached = true;
        return false;
      }
      if (checkingVisibility) visibilityNodes++;
      supplementing = stopReason() !== 'complete';
      if (supplementing) {
        // FILTER_REJECT would still visit every remaining sibling in nextNode().
        if (supplementalNodesVisited >= supplementalLimit) {
          supplementalBudgetReached = true;
          return false;
        }
        supplementalNodesVisited++;
      } else {
        domNodesVisited++;
      }
      return true;
    });

    const roles = /^(button|link|checkbox|radio|switch|tab|option|menuitem(?:checkbox|radio)?|combobox|textbox|searchbox|slider|spinbutton|listbox|treeitem|scrollbar)$/i;
    const indexTarget = local((el: HTMLElement, targetOnly = false) => {
      if (!targetNodes || supplementing) return false;
      if (!el.matches('button, a[href], input:not([type="hidden"]), select, textarea, summary') &&
          !roles.test(el.getAttribute('role')?.trim() ?? '')) return false;
      targetNodes.push(el);
      if (targetOnly) targetOnlyCount++;
      return true;
    });

    // The normal walker and SVG shortcuts must agree on layer boundaries.
    const shouldExcludeOverlay = local((el: Element): boolean => {
      if (!excludeOverlays || el === rootScope) return false;
      if (el.hasAttribute('data-lrp-overlay-shell') || el.hasAttribute('data-lrp-initial-overlay-idx')) return true;
      if (!el.matches(OVERLAY_PRUNE_SELECTOR) || el.hasAttribute('data-lrp-inline-list')) return false;
      // An explicit popup shell can own an unmarked, in-flow list.
      if (!rootIsOuterPopupShell || !el.matches('[role="listbox"], [role="menu"]')) return true;
      const pos = getStyle(el).position;
      if (pos !== 'static' && pos !== 'relative') return true;
      let parent = getComposedParent(el);
      while (parent && parent !== rootScope) {
        if (parent.matches('[role="listbox"], [role="menu"]')) return true;
        parent = getComposedParent(parent);
      }
      return false;
    });

    // A lazy namespace collection jumps directly to HTML islands. Never
    // materialize the SVG descendants or run the walker over graphical nodes.
    let svgDepth = 0;
    const visitSvgHtml = local((svg: SVGSVGElement, shadowDepth: number): void => {
      if (svgDepth >= MAX_SHADOW_DEPTH) return;
      const islands = svg.getElementsByTagNameNS(svg.namespaceURI, 'foreignObject');
      let i = 0;
      while (!supplementalBudgetReached && !visibilityBudgetReached) {
        const island = islands.item(i++);
        if (!island || !claimVisit()) break;
        if (!island.firstElementChild) continue;
        // The collection is in tree order. Skip the contiguous descendant
        // range before the next claim: the nested SVG walk owns those visits.
        i += island.getElementsByTagNameNS(svg.namespaceURI, 'foreignObject').length;
        let ancestor: Element | null = island;
        for (let depth = 0; ancestor && depth < MAX_COMPOSED_HOPS; depth++) {
          if (ancestor !== svg && shouldExcludeOverlay(ancestor)) break;
          if (ancestor.matches('[hidden], [aria-hidden="true"], [data-spatial-redline-layer], [data-layout-ignore]')) break;
          const style = getStyle(ancestor);
          if (style.display === 'none' || Number.parseFloat(style.opacity) < minVisibleOpacity) break;
          if (ancestor === svg) {
            if (!checkingVisibility && getStyle(island).visibility === 'hidden') {
              deferred.push({ el: island, shadowDepth });
            } else {
              svgDepth++;
              walkRoot(island, shadowDepth);
              svgDepth--;
            }
            break;
          }
          ancestor = ancestor.parentElement;
        }
      }
    });
    const createElementWalker = local((scopeRoot: Node, shadowDepth: number) =>
      document.createTreeWalker(scopeRoot, NodeFilter.SHOW_ELEMENT, {
        acceptNode(node) {
          if (!claimVisit()) return NodeFilter.FILTER_ACCEPT;
          const el = node as HTMLElement;
          indexSibling(el);
          if (SKIP_TAGS.has(el.localName.toUpperCase()) && !(el instanceof SVGSVGElement)) {
            prunedSubtrees++;
            return NodeFilter.FILTER_REJECT;
          }
          if (el.hidden || el.getAttribute('aria-hidden') === 'true') {
            if (!supplementing && !el.hidden && el instanceof HTMLElement) maybeRecordSeparator(el);
            prunedSubtrees++;
            return NodeFilter.FILTER_REJECT;
          }
          if (el.hasAttribute('data-spatial-redline-layer') || el.hasAttribute('data-layout-ignore')) {
            prunedSubtrees++;
            return NodeFilter.FILTER_REJECT;
          }
          if (
            el !== rootScope &&
            el.parentElement?.shadowRoot &&
            !(el as HTMLElement & { assignedSlot?: HTMLSlotElement | null }).assignedSlot
          ) {
            prunedSubtrees++;
            return NodeFilter.FILTER_REJECT;
          }
          if (shouldExcludeOverlay(el)) {
            prunedSubtrees++;
            return NodeFilter.FILTER_REJECT;
          }
          if (el instanceof SVGSVGElement) {
            visitSvgHtml(el, shadowDepth);
            prunedSubtrees++;
            return NodeFilter.FILTER_REJECT;
          }
          const rect = getRect(el);
          const style = getStyle(el);

          if (
            style.display === 'none' ||
            Number.parseFloat(style.opacity) < minVisibleOpacity
          ) {
            prunedSubtrees++;
            return NodeFilter.FILTER_REJECT;
          }

          if (style.visibility === 'hidden') {
            traversable.add(el);
            if (!checkingVisibility) {
              if (el.firstElementChild || el.shadowRoot?.firstElementChild) deferred.push({ el, shadowDepth });
              return NodeFilter.FILTER_REJECT;
            }
            return el.shadowRoot ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
          }
          if (rect.width < 2 && rect.height < 2) {
            const indexed = targetNodes && rect.width > 0 && rect.height > 0 && indexTarget(el, true);
            // A zero-size positioning context can paint out-of-flow children.
            // Accept hosts for shadow descent only, never as signal/atom boxes.
            if (style.display === 'contents' || el.shadowRoot ||
                style.overflowX === 'visible' || style.overflowY === 'visible') {
              traversable.add(el);
              if (style.display === 'contents' && !supplementing && pageNotices.size) trackNoticeContent(el);
              return el.shadowRoot ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
            }
            if (!indexed) prunedSubtrees++;
            return NodeFilter.FILTER_REJECT;
          }

        // W2.2 / H4: Prune ONLY transient fixed-position lightweight toast bubbles;
        // NEVER prune persistent fixed error banners or permission bars inside <form>/<main>/dialog/error-summary
        // or generic `role="alert"` banners lacking explicit transient toast semantics.
        const ariaRole = el.getAttribute('role');
        const ariaLive = el.getAttribute('aria-live');
        if (
          el !== rootScope &&
          (ariaRole === 'status' ||
            ariaRole === 'alert' ||
            ariaLive === 'polite' ||
            ariaLive === 'assertive') &&
          rect.height <= 120 &&
          rect.width < vw * 0.6 &&
          !el.closest('form, main, [role="dialog"], [role="alertdialog"], article, fieldset') &&
          !el.querySelector(
            'form, input, select, textarea, [data-error-summary], [class*="error-summary" i], [class*="form-error" i], [class*="validation-summary" i]',
          )
        ) {
          let fixedHost: HTMLElement | null = null;
          if (style.position === 'fixed') {
            fixedHost = el;
          } else if (el.parentElement && getStyle(el.parentElement).position === 'fixed') {
            fixedHost = el.parentElement;
          } else if (
            el.parentElement?.parentElement &&
            getStyle(el.parentElement.parentElement).position === 'fixed'
          ) {
            fixedHost = el.parentElement.parentElement;
          }
          if (
            fixedHost &&
            !fixedHost.closest('form, main, [role="dialog"], [role="alertdialog"], article, fieldset') &&
            !fixedHost.querySelector(
              'form, input, select, textarea, [data-error-summary], [class*="error-summary" i], [class*="form-error" i], [class*="validation-summary" i]',
            )
          ) {
            const elCls = typeof el.className === 'string' ? el.className : '';
            const hostCls = typeof fixedHost.className === 'string' ? fixedHost.className : '';
            const semanticTokens = `${el.id} ${elCls} ${fixedHost.id} ${hostCls}`;
            const isErrorSummaryBanner =
              el.hasAttribute('data-error-summary') ||
              /(error[-_]?summary|form[-_]?error|permission[-_]?banner|alert[-_]?banner|validation[-_]?summary)/i.test(
                semanticTokens,
              );
            const hasToastSemantics =
              el.hasAttribute('data-toast-item') ||
              el.hasAttribute('data-sonner-toast') ||
              el.hasAttribute('data-radix-toast') ||
              fixedHost.hasAttribute('data-toast-container') ||
              /(toast|snackbar|notistack|ant-message|ant-notification|el-message|el-notification|MuiSnackbar|notification-notice|sonner)/i.test(
                semanticTokens,
              );
            const isAlertRole = ariaRole === 'alert' || ariaLive === 'assertive';
            const isViewportEdgeTransientStatus =
              !isAlertRole &&
              rect.height <= 80 &&
              rect.width <= Math.min(vw * 0.45, 420) &&
              (rect.top <= 80 || rect.bottom >= vh - 80) &&
              !el.querySelector('button, a[href], [role="button"]');
            if (!isErrorSummaryBanner && (hasToastSemantics || isViewportEdgeTransientStatus)) {
              prunedSubtrees++;
              return NodeFilter.FILTER_REJECT;
            }
          }
        }

        // Prune clipping containers completely outside viewport
        if (
          viewportOnly &&
          (rect.bottom < minY || rect.top > maxY || rect.right < minX || rect.left > maxX) &&
          /(hidden|clip|auto|scroll)/.test(`${style.overflowX} ${style.overflowY}`)
        ) {
          prunedSubtrees++;
          return NodeFilter.FILTER_REJECT;
        }

        // Cap sampled rows in tables (`tr`, `[role="row"]`)
        const role = el.getAttribute('role');
        if (el.tagName === 'TR' || role === 'row') {
          const group = el.parentElement;
          if (group) {
            if (!isVisibleWithinClippingAncestors(el)) {
              if (!targetNodes || !indexTarget(el, true)) prunedSubtrees++;
              return NodeFilter.FILTER_REJECT;
            }
            const count = rowGroupCounts.get(group) ?? 0;
            if (count >= maxRowsPerTable) {
              samplingTruncated = true;
              prunedSubtrees++;
              return NodeFilter.FILTER_REJECT;
            }
            rowGroupCounts.set(group, count + 1);
            if (!supplementing) tableRowsSampled++;
          }
        } else if (
          role === 'listitem' ||
          role === 'option' ||
          (style.position === 'absolute' &&
            style.transform !== 'none' &&
            el.parentElement !== null &&
            el.parentElement.children.length > maxRowsPerTable)
        ) {
          // Cap div-based virtual list items (`@tanstack/react-virtual`, `react-window`, `[role="list"]`)
          const group = el.parentElement;
          if (group) {
            if (!isVisibleWithinClippingAncestors(el)) {
              if (!targetNodes || !indexTarget(el, true)) prunedSubtrees++;
              return NodeFilter.FILTER_REJECT;
            }
            const count = virtualGroupCounts.get(group) ?? 0;
            if (count >= maxRowsPerTable) {
              samplingTruncated = true;
              prunedSubtrees++;
              return NodeFilter.FILTER_REJECT;
            }
            virtualGroupCounts.set(group, count + 1);
            if (!supplementing) virtualItemsSampled++;
          }
        }

        traversable.add(el);
        signalNodes.push(el);
        if (targetNodes) indexTarget(el);
        return NodeFilter.FILTER_ACCEPT;
      },
    }));

    const navLists = new Map<Element, HTMLElement[]>();
    const navItemSelector = 'li, [role="listitem"]';

    const isInlineOption = local((el: HTMLElement): boolean => {
      const list = el.closest('[data-lrp-inline-list]');
      if (!list) return false;
      // Composite menus may keep DOM focus on the list instead of the item.
      return el.matches('a[href], button, [tabindex]') ||
        (el.id !== '' && list.getAttribute('aria-activedescendant') === el.id);
    });

    const classifyAndRecord = local((el: HTMLElement) => {
      if (maybeRecordSeparator(el)) return;
      const rect = getRect(el);
      const style = getStyle(el);
      if (!isVisibleWithinClippingAncestors(el)) return;

      if (el.matches(navItemSelector) && el.parentElement && el.closest('nav, [role="navigation"]')) {
        const siblings = navLists.get(el.parentElement) ?? [];
        siblings.push(el);
        navLists.set(el.parentElement, siblings);
      }

      // 1. Segmented control outer track (generic role="group" with pressed buttons or data-segmented-control)
      if (isSegmentedTrack(el, rect)) {
        detectedSegmentedSet.add(el);
        if (!seenAtomElements.has(el)) {
          seenAtomElements.add(el);
          candidateElements.push({ el, kind: 'control', subKind: 'segmented', rect: toBoxRect(rect) });
        }
        return;
      }

      // 2. Cards (cross-framework semantic selectors + visual bordered/shadowed card heuristic)
      if (looksLikeVisualCard(el, rect, style)) {
        detectedCardSet.add(el);
        if (!seenAtomElements.has(el)) {
          seenAtomElements.add(el);
          const tlR = Number.parseFloat(style.borderTopLeftRadius) || 0;
          const trR = Number.parseFloat(style.borderTopRightRadius) || 0;
          const blR = Number.parseFloat(style.borderBottomLeftRadius) || 0;
          const brR = Number.parseFloat(style.borderBottomRightRadius) || 0;
          const maxRadius = round2(Math.max(tlR, trR, blR, brR));
          const topRadius = round2(Math.max(tlR, trR));
          const bottomRadius = round2(Math.max(blR, brR));
          const hasVisibleBorder =
            ((Number.parseFloat(style.borderTopWidth) || 0) >= 1 && style.borderTopStyle !== 'none') ||
            ((Number.parseFloat(style.borderBottomWidth) || 0) >= 1 && style.borderBottomStyle !== 'none');
          const hasShadow = style.boxShadow !== 'none' && style.boxShadow.length > 4;
          const hasDistinctSurface = !isTransparentBg(style.backgroundColor) || hasVisibleBorder || hasShadow;
          // M11: Only explicit `data-flush-joined="true"` sets `isFlushJoined`; automatic complementary
          // flush-join verification uses `topBorderRadiusPx`, `bottomBorderRadiusPx`, and `directParentId` in spacing-rules.ts.
          const isFlushJoined = el.getAttribute('data-flush-joined') === 'true';
          candidateElements.push({
            el,
            kind: 'card',
            subKind: 'card',
            hasDistinctSurface,
            borderRadiusPx: maxRadius,
            topBorderRadiusPx: topRadius,
            bottomBorderRadiusPx: bottomRadius,
            isFlushJoined: isFlushJoined || undefined,
            rect: toBoxRect(rect),
          });
        }
        return;
      }

      // 3. Headings (W2-F0: allow hero H1-H3 up to 220px tall while rejecting long body paragraphs & block wrappers)
      if (el.tagName === 'H1' || el.tagName === 'H2' || el.tagName === 'H3') {
        if (
          rect.width >= 20 &&
          rect.height >= 14 &&
          rect.height <= 220 &&
          !seenAtomElements.has(el) &&
          !el.querySelector('article, section, table, form, ul, ol, nav')
        ) {
          const hText = (el.textContent ?? '').replace(/\s+/g, ' ').trim();
          if (hText.length >= 1 && hText.length <= 120) {
            seenAtomElements.add(el);
            candidateElements.push({ el, kind: 'heading', subKind: 'heading', rect: toBoxRect(rect) });
          }
        }
        return;
      }

      // 4. Tables
      if (el.tagName === 'TABLE' || el.getAttribute('role') === 'grid') {
        if (rect.width >= 160 && rect.height >= 48 && !seenAtomElements.has(el)) {
          seenAtomElements.add(el);
          candidateElements.push({ el, kind: 'table', subKind: 'table', rect: toBoxRect(rect) });
        }
        return;
      }

      // 5. Interactive controls, wrapped action links and visual pill/badge chips
      // Skip any descendant already covered by a recognized overlay option/menuitem container
      // (prevents duplicate extraction for patterns like `[role="option"] > button` or `[role="menuitem"] > span`).
      if (detectedOptionSet.size > 0) {
        let optAncestor = el.parentElement;
        while (optAncestor && optAncestor !== rootScope) {
          if (detectedOptionSet.has(optAncestor)) return;
          optAncestor = optAncestor.parentElement;
        }
      }

      const role = el.getAttribute('role');
      const isOptionRole =
        (role === 'option' ||
          role === 'menuitem' ||
          role === 'menuitemradio' ||
          role === 'menuitemcheckbox') &&
        (includeOverlayOptions || isInlineOption(el));
      const isOverlayMenuLi =
        includeOverlayOptions &&
        el.tagName === 'LI' &&
        !isOptionRole &&
        rect.height >= 18 &&
        rect.height <= 64 &&
        rect.width >= 24 &&
        !el.querySelector(
          'button, input, select, textarea, a, [role="option"], [role="menuitem"], [role="menuitemradio"], [role="menuitemcheckbox"]',
        ) &&
        (style.cursor === 'pointer' ||
          el.hasAttribute('tabindex') ||
          el.hasAttribute('data-value') ||
          Boolean(el.closest('[role="listbox"], [role="menu"], ul, ol')));

      if (isOptionRole || isOverlayMenuLi) {
        if (rect.height < 18 || rect.height > 64 || rect.width < 24 || seenAtomElements.has(el)) {
          return;
        }
        const optText = (el.textContent ?? '').replace(/\s+/g, ' ').trim();
        const isOptionPill =
          optText.length > 0 && optText.length <= 36 && rect.height <= 56 && rect.width <= 420;
        detectedOptionSet.add(el);
        seenAtomElements.add(el);
        const optRadius = round2(Number.parseFloat(style.borderTopLeftRadius) || 0);
        candidateElements.push({
          el,
          kind: 'control',
          subKind: 'button',
          isPillCandidate: isOptionPill || undefined,
          borderRadiusPx: optRadius || undefined,
          controlTag: 'option',
          rect: toBoxRect(rect),
        });
        return;
      }

      const inputType =
        el.tagName === 'INPUT' ? (el.getAttribute('type') ?? 'text').toLowerCase() : '';
      // W2-F10: Classify <input type="submit"|"button"|"reset"|"image"> as buttons rather than input fields
      const isInputButton =
        el.tagName === 'INPUT' &&
        (inputType === 'submit' ||
          inputType === 'button' ||
          inputType === 'reset' ||
          inputType === 'image');
      const isButton = (el.tagName === 'BUTTON' || role === 'button' || isInputButton) && role !== 'tab';
      const isInput =
        (el.tagName === 'INPUT' &&
          !isInputButton &&
          inputType !== 'hidden' &&
          inputType !== 'checkbox' &&
          inputType !== 'radio') ||
        role === 'textbox' ||
        role === 'searchbox';
      const isSelectOrCombo = el.tagName === 'SELECT' || role === 'combobox';

      if (!isButton && !isInput && !isSelectOrCombo) {
        if (isWrappedActionLink(el, rect, style) && !seenAtomElements.has(el)) {
          // Match single-line action peers on rails, but keep the confirmed two-line layout.
          seenAtomElements.add(el);
          if (el.firstElementChild instanceof HTMLElement) seenAtomElements.add(el.firstElementChild);
          candidateElements.push({
            el, kind: 'control', subKind: 'pill', controlTag: 'link', isWrappedActionLink: true,
            hasDistinctSurface: true, rect: toBoxRect(rect),
          });
          return;
        }
        if (looksLikeVisualPill(el, rect, style) && !seenAtomElements.has(el)) {
          // Avoid duplicating a pill span inside an already-recorded button/segmented/overlay option control
          let p = el.parentElement;
          while (p && p !== rootScope) {
            const pRole = p.getAttribute('role');
            if (
              seenAtomElements.has(p) &&
              (p.tagName === 'BUTTON' ||
                p.tagName === 'LI' ||
                pRole === 'option' ||
                pRole === 'menuitem' ||
                pRole === 'menuitemradio' ||
                pRole === 'menuitemcheckbox' ||
                detectedSegmentedSet.has(p))
            ) {
              return;
            }
            p = p.parentElement;
          }
          seenAtomElements.add(el);
          const pillRadius = round2(Number.parseFloat(style.borderTopLeftRadius) || 0);
          const pillHasBorder =
            (Number.parseFloat(style.borderTopWidth) || 0) >= 1 &&
            (Number.parseFloat(style.borderBottomWidth) || 0) >= 1 &&
            style.borderTopStyle !== 'none' &&
            !isTransparentBg(style.borderTopColor);
          const pillHasBg =
            (!isTransparentBg(style.backgroundColor) &&
              !matchesSolidBackdrop(el, rect, style.backgroundColor)) ||
            hasVisibleBgImage(style.backgroundImage);
          const pillHasShadow = style.boxShadow !== 'none' && style.boxShadow.length > 4;
          candidateElements.push({
            el,
            kind: 'control',
            subKind: 'pill',
            isPillCandidate: true,
            hasDistinctSurface: pillHasBorder || pillHasBg || pillHasShadow,
            borderRadiusPx: pillRadius || undefined,
            controlTag: 'pill',
            rect: toBoxRect(rect),
          });
          return;
        }
        // W2-F0: Single-line short top-bar navigation links inside <header>/<nav>/[role="navigation"],
        // OR structurally aligned horizontal top-bar link rows (>= 4 short links on one row within top 140px
        // on portals that build top navbars with <div>/<ul> instead of semantic <header>/<nav>).
        // Participates in same-row Y alignment, container/viewport right-edge clipping, and pixel WCAG contrast
        // while skipping wall-centering, sibling-gap wrapping noise, and cross-region X rails.
        const isStructuralTopNavLink = local((): boolean => {
          if (rect.top < -4 || rect.top > 140) return false;
          if (el.closest('main, article, section, aside')) return false;
          const container =
            el.parentElement?.tagName === 'LI' && el.parentElement.parentElement
              ? el.parentElement.parentElement
              : el.parentElement;
          if (!container || container === document.body || container === document.documentElement) return false;
          const kids = container.children;
          if (kids.length < 4 || kids.length > 32) return false;
          let alignedShortLinks = 0;
          for (let ki = 0; ki < kids.length; ki++) {
            const ch = kids[ki];
            const link =
              ch.tagName === 'A'
                ? (ch as HTMLElement)
                : ch.tagName === 'LI' && ch.firstElementChild?.tagName === 'A'
                  ? (ch.firstElementChild as HTMLElement)
                  : null;
            if (!link || !link.hasAttribute('href')) continue;
            const lr = getRect(link);
            if (lr.width < 14 || lr.width > 180 || lr.height < 12 || lr.height > 90) continue;
            if (Math.abs(lr.top - rect.top) > 8) continue;
            const lt = (link.textContent ?? '').replace(/\s+/g, ' ').trim();
            if (lt.length >= 1 && lt.length <= 20) alignedShortLinks++;
          }
          return alignedShortLinks >= 4;
        });
        if (
          el.tagName === 'A' &&
          el.hasAttribute('href') &&
          !seenAtomElements.has(el) &&
          rect.height >= 12 &&
          rect.height <= 90 &&
          rect.width >= 16 &&
          rect.width <= 220 &&
          rect.top >= -4 &&
          rect.top <= Math.min(240, vh * 0.35) &&
          !el.closest(
            'h1, h2, h3, footer, [role="contentinfo"], [role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], article, table, p',
          ) &&
          (Boolean(el.closest('header, nav, [role="navigation"]')) || isStructuralTopNavLink()) &&
          !el.querySelector('section, article, ul, ol, table, h1, h2, h3, p, button, input, select')
        ) {
          const navLinkText = (el.textContent ?? '').replace(/\s+/g, ' ').trim();
          if (navLinkText.length >= 1 && navLinkText.length <= 24) {
            let insideRecordedCtrl = false;
            let anc = el.parentElement;
            while (anc && anc !== rootScope) {
              if (seenAtomElements.has(anc)) {
                const ancRole = anc.getAttribute('role');
                if (
                  anc.tagName === 'BUTTON' ||
                  anc.tagName === 'A' ||
                  ancRole === 'button' ||
                  ancRole === 'option' ||
                  ancRole === 'menuitem' ||
                  detectedSegmentedSet.has(anc)
                ) {
                  insideRecordedCtrl = true;
                  break;
                }
              }
              anc = anc.parentElement;
            }
            if (!insideRecordedCtrl && (countTextLines(el) ?? 1) <= 1) {
              let navRadius = round2(Number.parseFloat(style.borderTopLeftRadius) || 0);
              if (navRadius === 0) {
                const pseudoBefore = getStyle(el, '::before');
                if (pseudoBefore.content !== 'none' && pseudoBefore.content !== 'normal') {
                  navRadius = round2(Number.parseFloat(pseudoBefore.borderTopLeftRadius) || 0);
                }
                if (navRadius === 0 && el.children.length === 1) {
                  const onlyCh = el.children[0] as HTMLElement;
                  const chR = getRect(onlyCh);
                  if (chR.width >= rect.width * 0.8 && chR.height >= rect.height * 0.8) {
                    navRadius = round2(Number.parseFloat(getStyle(onlyCh).borderTopLeftRadius) || 0);
                  }
                }
              }
              seenAtomElements.add(el);
              candidateElements.push({
                el,
                kind: 'control',
                subKind: 'nav-link',
                hasDistinctSurface: false,
                borderRadiusPx: navRadius || undefined,
                controlTag: 'nav-link',
                rect: toBoxRect(rect),
              });
              return;
            }
          }
        }
        // Form <label> elements (not wrapping an input/button, single-line height up to 56px)
        if (
          el.tagName === 'LABEL' &&
          !seenAtomElements.has(el) &&
          rect.height >= 14 &&
          rect.height <= 56 &&
          rect.width >= 16 &&
          rect.width <= 320 &&
          !el.querySelector('input, select, textarea, button')
        ) {
          const lblText = (el.textContent ?? '').replace(/\s+/g, ' ').trim();
          if (lblText.length >= 1 && lblText.length <= 36) {
            seenAtomElements.add(el);
            candidateElements.push({
              el,
              kind: 'control',
              subKind: 'label',
              controlTag: 'label',
              rect: toBoxRect(rect),
            });
          }
        }
        return;
      }

      // Skip inner buttons belonging to an already-recognized segmented track or embedded inside an input shell
      if (isButton) {
        let p = el.parentElement;
        while (p && p !== rootScope) {
          if (detectedSegmentedSet.has(p)) return;
          p = p.parentElement;
        }
        // Only skip small utility icon buttons (clear X, chevron, calendar trigger <= 32px wide)
        // embedded directly inside a bordered input shell (e.g. Combobox / DatePicker / NumberField).
        if (rect.width <= 32 && el.parentElement) {
          const shell = el.parentElement.closest('div, [role="group"]');
          if (shell && shell !== rootScope) {
            const ss = getStyle(shell);
            const sr = getRect(shell);
            const shellHasBorder =
              (Number.parseFloat(ss.borderTopWidth) || 0) > 0 &&
              (Number.parseFloat(ss.borderBottomWidth) || 0) > 0 &&
              ss.borderTopStyle !== 'none';
            if (shellHasBorder && sr.height <= 46 && shell.querySelector('input:not([type="hidden"])')) {
              return;
            }
          }
        }
      }

      // W1.1: Climb from borderless inner <input> to its visual field wrapper (AntD affix-wrapper / RangePicker,
      // MUI OutlinedInput / DateRangePicker, Element Plus el-input__wrapper / el-date-editor, Combobox, NumberField).
      // Supports up to 3 ancestor levels and both single-input and composite multi-input (2..4 inputs) shells.
      let visualEl: HTMLElement = el;
      let visualRect: DOMRect = rect;
      if (isInput) {
        const hasBorder =
          (Number.parseFloat(style.borderTopWidth) || 0) > 0 &&
          (Number.parseFloat(style.borderBottomWidth) || 0) > 0 &&
          style.borderTopStyle !== 'none';
        const hasInputBg = !isTransparentBg(style.backgroundColor);
        if (!hasBorder && !hasInputBg) {
          let anc: HTMLElement | null = el.parentElement;
          let climbDepth = 0;
          while (
            anc &&
            anc !== rootScope &&
            anc !== document.body &&
            anc !== document.documentElement &&
            climbDepth < 3
          ) {
            climbDepth++;
            if (
              isContentContainer(anc) ||
              anc.tagName === 'FORM' ||
              anc.tagName === 'SECTION' ||
              anc.tagName === 'MAIN' ||
              anc.tagName === 'ARTICLE' ||
              anc.tagName === 'TD' ||
              anc.tagName === 'TH' ||
              anc.tagName === 'NAV'
            ) {
              break;
            }
            const ps = getStyle(anc);
            const pr = getRect(anc);
            const ancHasBorder =
              ((Number.parseFloat(ps.borderTopWidth) || 0) >= 0.5 && ps.borderTopStyle !== 'none') ||
              ((Number.parseFloat(ps.borderBottomWidth) || 0) >= 0.5 && ps.borderBottomStyle !== 'none');
            const ancHasBg = !isTransparentBg(ps.backgroundColor);
            const ancHasShadow = ps.boxShadow !== 'none' && ps.boxShadow.length > 4;
            const ancHasChrome = ancHasBorder || ancHasBg || ancHasShadow;
            if (ancHasChrome && pr.height >= 24 && pr.height <= 72) {
              const visibleInputs = Array.from(
                anc.querySelectorAll<HTMLInputElement>('input:not([type="hidden"])'),
              ).filter((inp) => {
                if (inp.hidden || inp.getAttribute('aria-hidden') === 'true') return false;
                const is = getStyle(inp);
                return is.display !== 'none' && is.visibility !== 'hidden';
              });
              const hasBlockContent = Boolean(anc.querySelector('table, h1, h2, h3, nav, ul, ol'));
              const ancHasFourBorders =
                (Number.parseFloat(ps.borderTopWidth) || 0) >= 0.5 &&
                ps.borderTopStyle !== 'none' &&
                (Number.parseFloat(ps.borderBottomWidth) || 0) >= 0.5 &&
                ps.borderBottomStyle !== 'none' &&
                (Number.parseFloat(ps.borderLeftWidth) || 0) >= 0.5 &&
                ps.borderLeftStyle !== 'none' &&
                (Number.parseFloat(ps.borderRightWidth) || 0) >= 0.5 &&
                ps.borderRightStyle !== 'none';
              const nestedActionControls = Array.from(
                anc.querySelectorAll<HTMLElement>('button, a, [role="button"], [role="tab"]'),
              );
              const hasWideButton = nestedActionControls.some((b) => {
                if (b === el || b.hidden || b.getAttribute('aria-hidden') === 'true') return false;
                const bs = getStyle(b);
                if (bs.display === 'none' || bs.visibility === 'hidden') return false;
                return getRect(b).width > 32;
              });
              if (visibleInputs.length === 1 && !hasBlockContent && !hasWideButton) {
                const singleWidthOk =
                  pr.width <= Math.max(rect.width * 2.5, rect.width + 160) ||
                  (rect.width < 40 && ancHasFourBorders && pr.width <= Math.min(vw * 0.9, 960));
                if (singleWidthOk) {
                  visualEl = anc;
                  visualRect = pr;
                  break;
                }
              } else if (
                visibleInputs.length >= 2 &&
                visibleInputs.length <= 4 &&
                !hasBlockContent &&
                !hasWideButton &&
                pr.width <= 520
              ) {
                let minInpTop = Number.POSITIVE_INFINITY;
                let maxInpTop = Number.NEGATIVE_INFINITY;
                let sumInputWidths = 0;
                let allInputsBorderless = true;
                for (const inp of visibleInputs) {
                  const is = getStyle(inp);
                  const ir = getRect(inp);
                  const hasFourBorders =
                    (Number.parseFloat(is.borderTopWidth) || 0) >= 0.5 &&
                    is.borderTopStyle !== 'none' &&
                    (Number.parseFloat(is.borderBottomWidth) || 0) >= 0.5 &&
                    is.borderBottomStyle !== 'none' &&
                    (Number.parseFloat(is.borderLeftWidth) || 0) >= 0.5 &&
                    is.borderLeftStyle !== 'none' &&
                    (Number.parseFloat(is.borderRightWidth) || 0) >= 0.5 &&
                    is.borderRightStyle !== 'none';
                  if (hasFourBorders) {
                    allInputsBorderless = false;
                    break;
                  }
                  if (ir.top < minInpTop) minInpTop = ir.top;
                  if (ir.top > maxInpTop) maxInpTop = ir.top;
                  sumInputWidths += ir.width;
                }
                if (
                  allInputsBorderless &&
                  maxInpTop - minInpTop <= 6 &&
                  pr.width <= Math.max(sumInputWidths * 1.8, sumInputWidths + 160)
                ) {
                  visualEl = anc;
                  visualRect = pr;
                  break;
                }
              }
            }
            anc = anc.parentElement;
          }
        }
      }

      if (visualRect.height < 20 || visualRect.height > (isButton ? 88 : 72) || visualRect.width < 24) return;
      if (seenAtomElements.has(visualEl)) return;

      // Detect absolute/fixed floating corner badges or counters (e.g. unread count `6` at `-right-0.5 -top-0.5`)
      // inside buttons so they neither misclassify icon buttons as text pills nor skew optical centering.
      const floatingBadgeEls: HTMLElement[] = [];
      const floatingBadgeRects: BoxRect[] = [];
      if (isButton) {
        const desc = document.createTreeWalker(visualEl, NodeFilter.SHOW_ELEMENT);
        const maxBadgeW = Math.min(38, Math.max(20, visualRect.width * 0.72));
        const maxBadgeH = Math.min(22, Math.max(18, visualRect.height * 0.72));
        for (let bi = 0; bi < 24; bi++) {
          const ch = desc.nextNode();
          if (!ch) break;
          if (!(ch instanceof HTMLElement) || SKIP_TAGS.has(ch.tagName)) continue;
          if (ch.hidden) continue;
          if (floatingBadgeEls.some((pb) => pb.contains(ch))) continue;
          const cs = getStyle(ch);
          if (
            cs.display === 'none' ||
            cs.visibility === 'hidden' ||
            Number.parseFloat(cs.opacity) < 0.05
          ) {
            continue;
          }
          if (cs.position !== 'absolute' && cs.position !== 'fixed') continue;
          const br = getRect(ch);
          if (br.width < 3 || br.height < 3) continue;
          if (br.width > maxBadgeW || br.height > maxBadgeH || br.height >= visualRect.height - 4) {
            continue;
          }
          const badgeText = (ch.textContent ?? '').replace(/\s+/g, ' ').trim();
          if (badgeText.length > 4) continue;
          const badgeMidX = br.left + br.width / 2;
          const badgeMidY = br.top + br.height / 2;
          const nearTopCorner =
            br.top <= visualRect.top + 4 && badgeMidY <= visualRect.top + visualRect.height * 0.36;
          const nearBottomCorner =
            br.bottom >= visualRect.bottom - 4 &&
            badgeMidY >= visualRect.top + visualRect.height * 0.64;
          const nearLeftCorner =
            br.left <= visualRect.left + 4 && badgeMidX <= visualRect.left + visualRect.width * 0.38;
          const nearRightCorner =
            br.right >= visualRect.right - 4 &&
            badgeMidX >= visualRect.left + visualRect.width * 0.62;
          const isCornerAnchored =
            (nearTopCorner || nearBottomCorner) && (nearLeftCorner || nearRightCorner);
          const protrudes =
            br.right > visualRect.right + 0.5 ||
            br.left < visualRect.left - 0.5 ||
            br.top < visualRect.top - 0.5 ||
            br.bottom > visualRect.bottom + 0.5;
          const badgeCls = typeof ch.className === 'string' ? ch.className : '';
          const badgeDataSlot = ch.getAttribute('data-slot') ?? '';
          const badgeSemanticTokens = `${ch.id} ${badgeCls} ${badgeDataSlot} ${ch.getAttribute('aria-label') ?? ''}`;
          const hasExplicitBadgeSemantics =
            ch.hasAttribute('data-badge') ||
            /(^|[\s_-])(badge|dot|count|counter|indicator|unread|notif|notification|ping)([\s_-]|$)/i.test(
              badgeSemanticTokens,
            );
          const badgeHasDistinctBg = !isTransparentBg(cs.backgroundColor);
          const minBadgeDim = Math.min(br.width, br.height);
          const rawBadgeRadius = cs.borderTopLeftRadius || '';
          const badgeRadiusPx = Number.parseFloat(rawBadgeRadius) || 0;
          const badgeIsPillOrDot =
            badgeRadiusPx >= minBadgeDim * 0.4 ||
            (rawBadgeRadius.endsWith('%') && badgeRadiusPx >= 45);
          const badgeIsNumericCount = /^[+]?\d{1,3}\+?$/.test(badgeText);
          const badgeContainsSvg = ch.querySelector('svg') !== null;
          const hasBadgeVisualOrContentCue =
            (badgeIsNumericCount && (badgeHasDistinctBg || badgeIsPillOrDot)) ||
            (badgeHasDistinctBg && badgeIsPillOrDot && !badgeContainsSvg);
          if (
            (hasExplicitBadgeSemantics && (isCornerAnchored || protrudes)) ||
            (isCornerAnchored && hasBadgeVisualOrContentCue)
          ) {
            floatingBadgeEls.push(ch);
            floatingBadgeRects.push(toBoxRect(br));
          }
        }
      }

      const buttonContent =
        isButton && !isInputButton ? readButtonContent(visualEl, visualRect, floatingBadgeEls) : undefined;
      const rawInputBtnVal = isInputButton
        ? ((visualEl as HTMLInputElement).value ?? '').replace(/\s+/g, ' ').trim()
        : '';
      const hasExplicitEmptyInputVal = isInputButton && visualEl.hasAttribute('value') && rawInputBtnVal.length === 0;
      const inputBtnText = isInputButton
        ? rawInputBtnVal ||
          (hasExplicitEmptyInputVal || inputType === 'image'
            ? ''
            : inputType === 'reset'
              ? 'Reset'
              : inputType === 'submit'
                ? 'Submit'
                : '')
        : '';
      const btnText = isInputButton ? inputBtnText : (buttonContent?.text ?? '');
      const isSwitch = role === 'switch';
      const ctrlStyle = getStyle(visualEl);
      const hasSideBorder = local((side: 'Top' | 'Bottom' | 'Left' | 'Right'): boolean =>
        Number.parseFloat(ctrlStyle[`border${side}Width`]) >= 0.5 &&
        ctrlStyle[`border${side}Style`] !== 'none' &&
        (!isButton || ctrlStyle.borderImageSource !== 'none' || !isTransparentBg(ctrlStyle[`border${side}Color`])));
      const ctrlHasBorder = isButton
        ? (['Top', 'Bottom', 'Left', 'Right'] as const).some(hasSideBorder)
        : hasSideBorder('Top') && hasSideBorder('Bottom');
      const backgroundIcon = isButton ? buttonBackgroundIcon(ctrlStyle, visualRect) : undefined;
      const ctrlHasBg =
        (!isTransparentBg(ctrlStyle.backgroundColor) &&
          !matchesSolidBackdrop(visualEl, visualRect, ctrlStyle.backgroundColor)) ||
        (hasVisibleBgImage(ctrlStyle.backgroundImage) && !backgroundIcon);
      const ctrlHasShadow = ctrlStyle.boxShadow !== 'none' && ctrlStyle.boxShadow.length > 4;
      const ctrlHasVisibleChrome = ctrlHasBorder || ctrlHasBg || ctrlHasShadow;

      // W3-2: Skip visually invisible native overlay controls (`opacity < 0.05`, or `<select>` / `<input type="file">`
      // with completely transparent background, no border/shadow, and transparent text painted as an invisible hit layer over a custom <label>).
      const isNativeOverlayControl =
        el.tagName === 'SELECT' || (el.tagName === 'INPUT' && inputType === 'file');
      if (isNativeOverlayControl) {
        if (Number.parseFloat(ctrlStyle.opacity) < minVisibleOpacity) return;
        const textAlpha = parseCssRgba(ctrlStyle.color)?.[3] ?? 1;
        if (!ctrlHasVisibleChrome && textAlpha < minVisibleOpacity) return;
      }

      // W2-F10: Empty-value <input type="submit"|"image"> painted with a graphic/background icon
      // on a visible surface is evaluated as a graphical button against WCAG 3.0:1 UI contrast.
      const isGraphicInputButton =
        isInputButton &&
        btnText.length === 0 &&
        (ctrlStyle.backgroundImage !== 'none' || inputType === 'image');

      // Decorative geometric/box-drawing/block/symbol-only button text (e.g. `▩`, `■`) with zero
      // Unicode letters/numbers and excluding Braille carries no readable text glyphs.
      const isDecorativeSymbolText =
        btnText.length > 0 &&
        !/[\p{L}\p{N}]/u.test(btnText) &&
        /^[\s\u2500-\u25FF\u2600-\u27BF\u2B00-\u2BFF]+$/u.test(btnText);
      const isButtonPill =
        isButton &&
        !isSwitch &&
        (((btnText.length > 0 && btnText.length <= 32 && !isDecorativeSymbolText) || isGraphicInputButton)) &&
        visualRect.height <= 52 &&
        visualRect.width <= 320;
      const ctrlRadius = round2(Number.parseFloat(ctrlStyle.borderTopLeftRadius) || 0);
      // W2.1: Detect circular/round controls (avatars / circular icon triggers)
      const minCtrlDim = Math.min(visualRect.width, visualRect.height);
      const isCircularControl =
        Math.abs(visualRect.width - visualRect.height) <= 3 &&
        minCtrlDim >= 18 &&
        (ctrlRadius >= minCtrlDim * 0.45 ||
          (ctrlStyle.borderTopLeftRadius.endsWith('%') &&
            Number.parseFloat(ctrlStyle.borderTopLeftRadius) >= 45));
      // W2-F3: Also recognize icon-only SVG buttons when readButtonContent returned `complete === false`
      // (e.g. external SVG sprite `<use href="/icons.svg#search">`) with zero DOM textContent,
      // as well as decorative geometric-symbol-only or textless tile buttons.
      const isIconOnlySvgButton =
        isButton &&
        !isInputButton &&
        (isDecorativeSymbolText ||
          (btnText.length === 0 &&
            (buttonContent?.complete === true ||
              (visualEl.textContent ?? '').replace(/\s+/g, ' ').trim().length === 0)));
      const ctrlTag = isSwitch
        ? 'switch'
        : isButton
          ? isGraphicInputButton
            ? 'button'
            : isIconOnlySvgButton || (buttonContent?.complete && isCircularControl && btnText.length <= 2) || (isInputButton && btnText.length === 0)
              ? 'icon-button'
              : 'button'
          : el.tagName === 'SELECT'
            ? 'select'
            : el.tagName === 'INPUT'
              ? 'input'
              : role === 'combobox'
                ? 'combobox'
                : 'field';

      seenAtomElements.add(visualEl);
      candidateElements.push({
        el: visualEl,
        kind: 'control',
        subKind: isButton ? 'button' : 'field',
        isPillCandidate: isButtonPill || undefined,
        hasDistinctSurface: ctrlHasVisibleChrome,
        borderRadiusPx: ctrlRadius || undefined,
        isCircularControl: isCircularControl || undefined,
        isGraphicControl: isGraphicInputButton || undefined,
        controlTag: ctrlTag,
        inputBtnText: inputBtnText || undefined,
        buttonContent,
        backgroundIcon,
        floatingBadgeRects: floatingBadgeRects.length > 0 ? floatingBadgeRects : undefined,
        rect: toBoxRect(visualRect),
      });
    });

    // W3-8: Bounded recursive open ShadowRoot traversal sharing `maxDomNodesVisited` and `maxAtoms`.
    const visitedRoots = new WeakSet<Node>();
    const walkRoot = local((scopeRoot: Node, shadowDepth: number): void => {
      if (visitedRoots.has(scopeRoot)) return;
      visitedRoots.add(scopeRoot);
      const w = createElementWalker(scopeRoot, shadowDepth);
      let current = w.nextNode();
      while (current && !supplementalBudgetReached && !visibilityBudgetReached) {
        const el = current as HTMLElement;
        // Hosts accepted solely for shadow descent are absent from the index.
        if (!supplementing && signalNodes.at(-1) === el) {
          classifyAndRecord(el);
          if (pageNotices.size) trackNoticeContent(el);
        }
        if (el.shadowRoot && shadowDepth < MAX_SHADOW_DEPTH) {
          walkRoot(el.shadowRoot, shadowDepth + 1);
        }
        if (supplementalBudgetReached || visibilityBudgetReached) break;
        current = w.nextNode();
      }
    });
    if (rootScope.shadowRoot) walkRoot(rootScope.shadowRoot, 1);
    if (!supplementalBudgetReached) walkRoot(rootScope, 0);
    checkingVisibility = true;
    for (const { el, shadowDepth } of deferred) {
      if (supplementalBudgetReached || visibilityBudgetReached) break;
      if (el.shadowRoot && shadowDepth < MAX_SHADOW_DEPTH) walkRoot(el.shadowRoot, shadowDepth + 1);
      if (!supplementalBudgetReached && !visibilityBudgetReached) walkRoot(el, shadowDepth);
    }

    // Selection is limited to the walk's index. No unbounded NodeLists or fresh
    // style reads just to find the first few matching rows, images or bars.
    const select = local(<T extends HTMLElement = HTMLElement>(selector: string, limit: number, within?: Element) => {
      const matches: T[] = [];
      for (const el of signalNodes) {
        if (within && !within.contains(el)) continue;
        if (el.matches(selector)) matches.push(el as T);
        if (matches.length >= limit) break;
      }
      return matches;
    });
    return {
      candidateElements, navLists, navItemSelector, separatorRects, noticeContent, parentNoticeScope,
      select, traversable, signalNodes, targetNodes,
      stats: {
        domNodesVisited, prunedSubtrees, tableRowsSampled, virtualItemsSampled, samplingTruncated,
        stopReason: stopReason(), budgetReached: stopReason() !== 'complete',
        candidatesSampled: candidateElements.length, supplementalNodesVisited, supplementalBudgetReached,
        signalNodesIndexed: signalNodes.length + targetOnlyCount,
      },
    };
  });
  type Sample = ReturnType<typeof sampleDom>;

  // Phase 3 — cull backfaces before assigning stable IDs. Reuse the same ray
  // cache for foreground masks, fixed overlays and later page-level probes.
  const resolveVisibility = local((sample: Sample, rootScope: HTMLElement) => {
    let { candidateElements } = sample;
    const probedOpticalAtomIds: string[] = [];
    const hitElementsCache = new Map<string, Element[]>();
    const getHitElementsAt = local((x: number, y: number, precise = false): Element[] => {
      if (typeof document.elementsFromPoint !== 'function') return [];
      const qx = precise ? x : Math.round(x);
      const qy = precise ? y : Math.round(y);
      const key = `${qx},${qy}`;
      const cached = hitElementsCache.get(key);
      if (cached) return cached;
      const rawHits = document.elementsFromPoint(qx, qy);
      const hits: Element[] = [];
      const seenHits = new Set<Element>();
      const appendHits = local((list: readonly Element[], depth: number) => {
        for (let i = 0; i < list.length; i++) {
          if (precise && hits.length >= 32) break;
          const h = list[i];
          if (seenHits.has(h)) continue;
          seenHits.add(h);
          if (
            depth < MAX_SHADOW_DEPTH &&
            h.shadowRoot &&
            typeof h.shadowRoot.elementsFromPoint === 'function'
          ) {
            const innerHits = h.shadowRoot.elementsFromPoint(qx, qy);
            appendHits(innerHits, depth + 1);
          }
          hits.push(h);
        }
      });
      appendHits(rawHits, 0);
      // T1 runs after all visual probes. Reuse repeated pointer rays without
      // accumulating five lists for every covered target in a dense sample.
      if (!precise || hitElementsCache.size < 5000) hitElementsCache.set(key, hits);
      return hits;
    });

    if (typeof document.elementsFromPoint === 'function' && candidateElements.length > 0 && vw > 0 && vh > 0) {
      const isPointBackfaceOccluded = local((
        candEl: HTMLElement,
        candArea: number,
        visL: number,
        visT: number,
        visR: number,
        visB: number,
        px: number,
        py: number,
      ): boolean => {
        const hits = getHitElementsAt(px, py);
        if (hits.length === 0) return false;
        for (let hi = 0; hi < hits.length; hi++) {
          const h = hits[hi];
          if (isComposedDescendantOrSame(candEl, h) || isComposedDescendantOrSame(h, candEl)) return false;
          if (hasExplicitRoot && !isComposedDescendantOrSame(rootScope, h)) continue;
          if (excludeOverlays && getComposedClosest(h, OVERLAY_PRUNE_SELECTOR)) continue;
          const hs = getStyle(h);
          if (hs.display === 'none' || hs.visibility === 'hidden') continue;
          if (Number.parseFloat(hs.opacity) < 0.9) continue;
          const bg = parseCssRgba(hs.backgroundColor);
          const isOpaqueSurface = Boolean(
            (bg && bg[3] >= 0.9) ||
              h.tagName === 'IMG' ||
              h.tagName === 'VIDEO' ||
              h.tagName === 'CANVAS',
          );
          if (!isOpaqueSurface) continue;
          const hr = getRect(h);
          if (hs.position === 'sticky' || hs.position === 'fixed') {
            continue;
          }
          if (hr.width < 160 || hr.height < 120) continue;
          const coversVisibleBox =
            hr.left <= visL + 1 &&
            hr.right >= visR - 1 &&
            hr.top <= visT + 1 &&
            hr.bottom >= visB - 1;
          if (!coversVisibleBox) continue;
          const hitArea = hr.width * hr.height;
          if (hitArea < candArea * 1.4 && !(hr.width >= vw * 0.5 && hr.height >= vh * 0.4)) {
            continue;
          }
          let translucentAnc = false;
          let anc = h.parentElement;
          let depth = 0;
          while (anc && anc !== document.documentElement && depth < 6) {
            if (Number.parseFloat(getStyle(anc).opacity) < 0.9) {
              translucentAnc = true;
              break;
            }
            anc = anc.parentElement;
            depth++;
          }
          if (translucentAnc) continue;
          return true;
        }
        return false;
      });

      const visibleCandidates: typeof candidateElements = [];
      for (let ci = 0; ci < candidateElements.length; ci++) {
        const cand = candidateElements[ci];
        const visL = Math.max(0, cand.rect.left);
        const visT = Math.max(0, cand.rect.top);
        const visR = Math.min(vw, cand.rect.right);
        const visB = Math.min(vh, cand.rect.bottom);
        const visW = visR - visL;
        const visH = visB - visT;
        if (visW < 4 || visH < 4) {
          visibleCandidates.push(cand);
          continue;
        }
        const candArea = Math.max(1, cand.rect.width * cand.rect.height);
        const midX = Math.max(1, Math.min(vw - 1, (visL + visR) / 2));
        const midY = Math.max(1, Math.min(vh - 1, (visT + visB) / 2));
        if (!isPointBackfaceOccluded(cand.el, candArea, visL, visT, visR, visB, midX, midY)) {
          visibleCandidates.push(cand);
          continue;
        }
        const leftX = Math.max(1, Math.min(vw - 1, visL + Math.min(8, visW * 0.2)));
        const rightX = Math.max(1, Math.min(vw - 1, visR - Math.min(8, visW * 0.2)));
        let fullyOccluded =
          isPointBackfaceOccluded(cand.el, candArea, visL, visT, visR, visB, leftX, midY) &&
          isPointBackfaceOccluded(cand.el, candArea, visL, visT, visR, visB, rightX, midY);
        if (fullyOccluded && visH >= 48) {
          const topY = Math.max(1, Math.min(vh - 1, visT + Math.min(8, visH * 0.2)));
          const botY = Math.max(1, Math.min(vh - 1, visB - Math.min(8, visH * 0.2)));
          fullyOccluded =
            isPointBackfaceOccluded(cand.el, candArea, visL, visT, visR, visB, midX, topY) &&
            isPointBackfaceOccluded(cand.el, candArea, visL, visT, visR, visB, midX, botY);
        }
        if (!fullyOccluded) {
          visibleCandidates.push(cand);
        }
      }
      candidateElements = visibleCandidates;
    }
    const elToAtomId = new WeakMap<HTMLElement, string>();
    candidateElements.forEach((item, idx) => elToAtomId.set(item.el, `A-${idx + 1}`));

    // W2-F4: Fast bounded 2D ray-cast optical occlusion probe (`document.elementsFromPoint`)
    // Captures opaque floating `position: fixed` / `sticky` overlays (e.g. fundraiser popups,
    // cookie banners, floating bars — regardless of height) covering optical control/card candidates
    // so pixel optical measurement cleanly skips them and records `coverage.optical.skippedOccluded`.
    const opticalOcclusions: BoxRect[] = [];
    const opticalOccludedRatioByEl = new WeakMap<HTMLElement, number>();
    const MAX_WEB_OPTICAL_OCCLUSIONS = 64;
    if (
      typeof document.elementsFromPoint === 'function' &&
      candidateElements.length > 0 &&
      vw > 0 &&
      vh > 0
    ) {
      const isCandidateOpticalProbe = local((c: (typeof candidateElements)[number]): boolean => {
        if (c.kind === 'card') {
          return c.hasDistinctSurface === true && c.rect.width >= 120 && c.rect.height >= 60;
        }
        if (
          c.isWrappedActionLink ||
          c.controlTag === 'switch' ||
          c.controlTag === 'icon-button'
        ) {
          return false;
        }
        if (c.isPillCandidate) {
          return (
            c.rect.height >= 14 &&
            c.rect.height <= 72 &&
            c.rect.width >= 20 &&
            c.rect.width <= 420
          );
        }
        if (c.kind !== 'control') return false;
        if (c.subKind === 'field') {
          return (
            c.rect.height >= 18 &&
            c.rect.height <= 72 &&
            c.rect.width >= 40 &&
            c.rect.width <= 960
          );
        }
        if (c.subKind === 'nav-link') {
          return (
            c.rect.height >= 12 &&
            c.rect.height <= 90 &&
            c.rect.width >= 16 &&
            c.rect.width <= 260
          );
        }
        if (c.subKind !== 'button' && c.subKind !== 'pill') return false;
        return (
          c.rect.height >= 16 &&
          c.rect.height <= 64 &&
          c.rect.width >= 28 &&
          c.rect.width <= 360
        );
      });
      const opticalCandidates = candidateElements.filter(isCandidateOpticalProbe);
      const seenOccKeys = new Set<string>();
      const probeLimit = Math.min(opticalCandidates.length, 120);

      const findForegroundOccluder = local((
        candEl: HTMLElement,
        px: number,
        py: number,
      ): { el: HTMLElement; rect: DOMRect } | null => {
        const hits = getHitElementsAt(px, py);
        if (hits.length === 0) return null;
        for (let hi = 0; hi < hits.length; hi++) {
          const h = hits[hi];
          if (isComposedDescendantOrSame(candEl, h) || isComposedDescendantOrSame(h, candEl)) return null;
          if (hasExplicitRoot && !isComposedDescendantOrSame(rootScope, h)) continue;
          if (excludeOverlays && getComposedClosest(h, OVERLAY_PRUNE_SELECTOR)) continue;
          if (!(h instanceof HTMLElement)) continue;
          const hs = getStyle(h);
          if (hs.display === 'none' || hs.visibility === 'hidden' || hs.pointerEvents === 'none') continue;
          if (Number.parseFloat(hs.opacity) < 0.2) continue;
          // Walk up from `h` (without crossing `candEl` or common ancestor) to find the opaque
          // fixed/sticky or elevated overlay panel painting over `candEl`.
          let occ: HTMLElement | null = h;
          let depth = 0;
          let bestPanel: HTMLElement | null = null;
          while (occ && occ !== document.body && occ !== document.documentElement && depth < 10) {
            if (isComposedDescendantOrSame(occ, candEl) || isComposedDescendantOrSame(candEl, occ)) break;
            const os = getStyle(occ);
            const hasOpaquePaint =
              !isTransparentBg(os.backgroundColor) ||
              hasVisibleBgImage(os.backgroundImage) ||
              occ.tagName === 'IMG' ||
              occ.tagName === 'VIDEO' ||
              occ.tagName === 'CANVAS' ||
              occ.tagName === 'IFRAME';
            const isFloatingLayer = os.position === 'fixed' || os.position === 'sticky';
            if (isFloatingLayer && hasOpaquePaint && Number.parseFloat(os.opacity) >= 0.2) {
              bestPanel = occ;
              break;
            }
            if (!bestPanel && hasOpaquePaint && os.zIndex !== 'auto' && (Number.parseInt(os.zIndex, 10) || 0) > 0) {
              bestPanel = occ;
            }
            occ = getComposedParent(occ);
            depth++;
          }
          if (bestPanel) {
            const br = getRect(bestPanel);
            if (br.width >= 32 && br.height >= 20) {
              return { el: bestPanel, rect: br };
            }
          }
        }
        return null;
      });

      for (let oi = 0; oi < probeLimit; oi++) {
        const cand = opticalCandidates[oi];
        const visL = Math.max(0, cand.rect.left);
        const visT = Math.max(0, cand.rect.top);
        const visR = Math.min(vw, cand.rect.right);
        const visB = Math.min(vh, cand.rect.bottom);
        const visW = visR - visL;
        const visH = visB - visT;
        if (visW < 4 || visH < 4) continue;
        const midX = Math.max(1, Math.min(vw - 1, (visL + visR) / 2));
        const midY = Math.max(1, Math.min(vh - 1, (visT + visB) / 2));
        const dx = Math.min(10, visW * 0.25);
        const dy = Math.min(4, Math.max(1, visH * 0.15));
        probedOpticalAtomIds.push(elToAtomId.get(cand.el)!);
        let hitOcc = findForegroundOccluder(cand.el, midX, midY);
        if (!hitOcc && visW >= 24) {
          hitOcc =
            findForegroundOccluder(cand.el, Math.max(1, Math.min(vw - 1, visL + dx)), midY) ??
            findForegroundOccluder(cand.el, Math.max(1, Math.min(vw - 1, visR - dx)), midY);
        }
        // Also probe near top & bottom edges to catch sticky footers/headers covering the lower or upper half
        if (!hitOcc && visH >= 14) {
          hitOcc =
            findForegroundOccluder(cand.el, midX, Math.max(1, Math.min(vh - 1, visB - dy))) ??
            findForegroundOccluder(cand.el, midX, Math.max(1, Math.min(vh - 1, visT + dy)));
        }
        if (!hitOcc) continue;

        const interL = Math.max(visL, hitOcc.rect.left);
        const interT = Math.max(visT, hitOcc.rect.top);
        const interR = Math.min(visR, hitOcc.rect.right);
        const interB = Math.min(visB, hitOcc.rect.bottom);
        const interW = interR - interL;
        const interH = interB - interT;
        if (interW < 2 || interH < 2) continue;
        const occRatio = (interW * interH) / Math.max(1, visW * visH);
        if (occRatio < 0.05) continue;

        // Check whether pushing `interRect` into shared `opticalOcclusions` would collaterally mask
        // a foreground optical candidate sitting INSIDE `hitOcc.el`.
        const hasCollateralForeground = opticalCandidates.some((other) => {
          if (other === cand || !isComposedDescendantOrSame(hitOcc!.el, other.el)) return false;
          const ox = Math.min(other.rect.right, interR) - Math.max(other.rect.left, interL);
          const oy = Math.min(other.rect.bottom, interB) - Math.max(other.rect.top, interT);
          if (ox <= 0 || oy <= 0) return false;
          if (other.el === hitOcc!.el) {
            return (ox * oy) / Math.max(1, other.rect.width * other.rect.height) >= 0.05;
          }
          return true;
        });
        if (!hasCollateralForeground && opticalOcclusions.length < MAX_WEB_OPTICAL_OCCLUSIONS) {
          const key = `${Math.round(interL)}|${Math.round(interT)}|${Math.round(interR)}|${Math.round(interB)}`;
          if (!seenOccKeys.has(key)) {
            seenOccKeys.add(key);
            opticalOcclusions.push({
              left: round2(interL),
              top: round2(interT),
              right: round2(interR),
              bottom: round2(interB),
              width: round2(interW),
              height: round2(interH),
              midX: round2((interL + interR) / 2),
              midY: round2((interT + interB) / 2),
            });
          }
        } else {
          opticalOccludedRatioByEl.set(cand.el, Math.min(1, round2(occRatio)));
        }
      }
    }

    // W3-5: Capture currently focused element (piercing open ShadowRoots) for `isActiveElement`.
    const deepActiveEl = getDeepActiveElement();

    // W4-2: Detect non-`<dialog>` fixed overlay banners (Cookie/Consent top/bottom bars) and
    // fullscreen onboarding/modal overlays so their subtree is isolated from base-page collisions,
    // Y-rails, and main card padding comparisons without exempting corner chat launchers or FAB collisions.
    const fixedOverlayRootCache = new WeakMap<Element, HTMLElement | null>();
    const fixedOverlayGroupIds = new WeakMap<HTMLElement, string>();
    const fixedOverlayRootSet = new Set<HTMLElement>();
    let nextFixedOverlayNum = 1;
    let hasFullscreenFixedScrim = false;
    let minFullscreenScrimZ = Number.POSITIVE_INFINITY;

    if (!hasExplicitRoot && vw > 0 && vh > 0) {
      const scrimProbe = sample.select('body > div, body > section, body > aside, [style*="fixed"]', 64);
      for (const el of scrimProbe) {
        if (el.hidden || el.getAttribute('aria-hidden') === 'true') continue;
        if (el.matches('header, nav, main, [role="banner"], [role="navigation"], [role="main"]')) continue;
        const s = getStyle(el);
        if (s.position !== 'fixed' || s.display === 'none' || s.visibility === 'hidden') continue;
        if (Number.parseFloat(s.opacity) < 0.1) continue;
        const r = getRect(el);
        if (r.width >= vw * 0.85 && r.height >= vh * 0.85 && r.left <= vw * 0.08 && r.top <= vh * 0.08) {
          const bg = parseCssRgba(s.backgroundColor);
          const hasScrimPaint = (bg !== null && bg[3] >= 0.15) || (s.backdropFilter !== 'none' && s.backdropFilter !== '');
          if (hasScrimPaint && !el.querySelector('main, [role="main"]')) {
            hasFullscreenFixedScrim = true;
            const z = Number.parseInt(s.zIndex, 10) || 0;
            if (z < minFullscreenScrimZ) minFullscreenScrimZ = z;
          }
        }
      }
    }

    const hasOpaqueSelfOrInnerSurface = local((el: HTMLElement, rect: DOMRect, style: CSSStyleDeclaration): boolean => {
      const bg = parseCssRgba(style.backgroundColor);
      if (bg && bg[3] >= 0.7) return true;
      if (style.backgroundImage !== 'none' && style.backgroundImage.includes('gradient(')) return true;
      const kids = el.children;
      const limit = Math.min(kids.length, 4);
      for (let i = 0; i < limit; i++) {
        const ch = kids[i] as HTMLElement;
        if (SKIP_TAGS.has(ch.tagName) || ch.hidden) continue;
        const cs = getStyle(ch);
        const cbg = parseCssRgba(cs.backgroundColor);
        if (cbg && cbg[3] >= 0.7) {
          const cr = getRect(ch);
          if (cr.width >= rect.width * 0.8 && cr.height >= rect.height * 0.7) return true;
        }
      }
      return false;
    });

    const isNonDialogFixedOverlayRoot = local((el: HTMLElement): boolean => {
      if (hasExplicitRoot || el === rootScope || el === document.body || el === document.documentElement) {
        return false;
      }
      if (
        el.matches(
          'header, nav, main, article, button, a, input, select, textarea, [role="banner"], [role="navigation"], [role="main"], [role="button"]',
        )
      ) {
        return false;
      }
      const s = getStyle(el);
      if (
        s.display === 'none' ||
        s.visibility === 'hidden' ||
        Number.parseFloat(s.opacity) < 0.1
      ) {
        return false;
      }
      const z = Number.parseInt(s.zIndex, 10) || 0;

      // Pattern C: Isolate floating portals (non-modal role="dialog"/"alertdialog", open popovers,
      // and position:absolute/fixed [role="listbox"]/[role="menu"] dropdown portals or high-z-index
      // detached popover bubbles) from base-page collisions, rails, and cross-popover card comparisons.
      const isFloatingPos = s.position === 'fixed' || s.position === 'absolute';
      let isOpenPopover = false;
      try {
        isOpenPopover = el.matches(':popover-open');
      } catch {
        isOpenPopover = false;
      }
      if (isOpenPopover) return true;
      if (el.matches('[role="dialog"]:not([data-toast-item]), [role="alertdialog"]:not([data-toast-item])')) {
        return isFloatingPos || z >= 10;
      }
      if (el.matches('[role="listbox"], [role="menu"]')) {
        if (isFloatingPos) return true;
        // Portal wrapper around listbox/menu (e.g. AntD Select dropdown mounted under body)
        let anc = getComposedParent(el);
        for (let d = 0; anc && anc !== document.body && d < 6; d++, anc = getComposedParent(anc)) {
          if (anc.matches('main, nav, header, footer, aside, [role="navigation"], [role="main"], [role="complementary"]')) {
            break;
          }
          const as = getStyle(anc);
          if (as.position === 'fixed' || as.position === 'absolute') return true;
        }
        return false;
      }
      if (
        s.position === 'absolute' &&
        z >= 10 &&
        !el.closest('main, nav, header, footer, aside, [role="navigation"], [role="main"], [role="complementary"]')
      ) {
        const rAbs = getRect(el);
        if (
          rAbs.width >= 60 &&
          rAbs.height >= 32 &&
          el.querySelector('[role="listbox"], [role="menu"], [role="option"], [role="menuitem"]') !== null
        ) {
          return true;
        }
        // Detached high-z-index floating popover/promo portal mounted directly on the viewport/body
        // (never arbitrary position:absolute children inside a local position:relative container).
        const isBodyLevelPortal =
          el.parentElement === document.body ||
          el.offsetParent === document.body ||
          el.offsetParent === document.documentElement;
        if (
          isBodyLevelPortal &&
          z >= 100 &&
          rAbs.width >= 140 &&
          rAbs.width <= Math.min(560, vw * 0.8) &&
          rAbs.height >= 48 &&
          rAbs.height <= vh * 0.7 &&
          hasOpaqueSelfOrInnerSurface(el, rAbs, s) &&
          el.querySelector('button, a[href], [role="button"], input') !== null
        ) {
          return true;
        }
      }
      if (el.matches(OVERLAY_PRUNE_SELECTOR)) return false;
      if (s.position !== 'fixed') {
        return false;
      }
      const r = getRect(el);
      if (r.width < 120 || r.height < 32) return false;
      const primaryNav = el.querySelector('nav, [role="navigation"]');
      if (primaryNav && primaryNav.querySelectorAll('a[href]').length >= 4) return false;
      const interactiveCount = el.querySelectorAll('button, a[href], [role="button"], input').length;
      if (interactiveCount === 0) return false;
      const textLen = (el.textContent ?? '').replace(/\s+/g, ' ').trim().length;

      // Pattern A: Top/bottom non-nav fixed banner (e.g. Cookie / Consent / Privacy bar)
      const nearBottom = r.bottom >= vh - 48 && r.top >= vh * 0.45;
      const nearTop = r.top <= 48 && r.bottom <= vh * 0.45;
      const horizCenteredOrSpanning =
        Math.abs(r.left - (vw - r.right)) <= Math.max(48, vw * 0.12);
      if (
        !el.querySelector('main, [role="main"]') &&
        (nearBottom || nearTop) &&
        (z >= 10 || (nearBottom && z >= 1)) &&
        r.width >= vw * 0.6 &&
        r.width >= 280 &&
        horizCenteredOrSpanning &&
        r.height <= vh * 0.45 &&
        (interactiveCount >= 2 || textLen >= 24) &&
        hasOpaqueSelfOrInnerSurface(el, r, s)
      ) {
        return true;
      }

      // Pattern B1: Fullscreen onboarding / announcement backdrop overlay without role="dialog"
      // Allow splash overlays that nest an internal `<main>` when `z >= 10` and real page content exists outside `el`.
      const isFullscreenCover =
        r.width >= vw * 0.85 && r.height >= vh * 0.85 && r.left <= vw * 0.08 && r.top <= vh * 0.08;
      const isRealPageRootMain =
        Boolean(el.querySelector('main, [role="main"]')) &&
        !(z >= 10 && document.body.children.length >= 2 && document.documentElement.scrollHeight > vh * 1.2);
      if (isFullscreenCover && z >= 1 && !isRealPageRootMain) {
        const bg = parseCssRgba(s.backgroundColor);
        const hasBackdrop =
          (bg !== null && bg[3] >= 0.2) ||
          (s.backdropFilter !== 'none' && s.backdropFilter !== '') ||
          hasOpaqueSelfOrInnerSurface(el, r, s);
        if (hasBackdrop) return true;
      }

      // Pattern B2: Centered modal card paired with a separate fullscreen fixed scrim
      if (
        !el.querySelector('main, [role="main"]') &&
        hasFullscreenFixedScrim &&
        z >= minFullscreenScrimZ &&
        r.width >= 200 &&
        r.height >= 120 &&
        r.width <= vw * 0.96 &&
        r.height <= vh * 0.92 &&
        Math.abs(r.left - (vw - r.right)) <= Math.max(48, vw * 0.15) &&
        hasOpaqueSelfOrInnerSurface(el, r, s)
      ) {
        return true;
      }

      return false;
    });

    const getFixedOverlayRoot = local((el: HTMLElement): HTMLElement | null => {
      if (hasExplicitRoot) return null;
      const cached = fixedOverlayRootCache.get(el);
      if (cached !== undefined) return cached;
      let cur: HTMLElement | null = el;
      const chain: HTMLElement[] = [];
      let found: HTMLElement | null = null;
      let depth = 0;
      while (cur && cur !== document.body && cur !== document.documentElement && depth < 16) {
        const c = fixedOverlayRootCache.get(cur);
        if (c !== undefined) {
          found = c;
          break;
        }
        chain.push(cur);
        if (isNonDialogFixedOverlayRoot(cur)) {
          found = cur;
          fixedOverlayRootSet.add(cur);
          break;
        }
        cur = getComposedParent(cur);
        depth++;
      }
      for (const node of chain) {
        fixedOverlayRootCache.set(node, found);
      }
      return found;
    });

    const getFixedOverlayGroupId = local((el: HTMLElement): string | undefined => {
      const root = getFixedOverlayRoot(el);
      if (!root) return undefined;
      let id = fixedOverlayGroupIds.get(root);
      if (!id) {
        id = `fov-${nextFixedOverlayNum++}`;
        fixedOverlayGroupIds.set(root, id);
      }
      return id;
    });


    return {
      candidateElements, elToAtomId, getHitElementsAt, opticalOcclusions, probedOpticalAtomIds,
      opticalOccludedRatioByEl, deepActiveEl, fixedOverlayRootSet, getFixedOverlayGroupId,
    };
  });
  type Visibility = ReturnType<typeof resolveVisibility>;

  // Phase 4 — derive relationships only among surviving candidates, then project atoms.
  const projectAtoms = local((sample: Sample, visibility: Visibility, rootScope: HTMLElement) => {
    const { navLists, navItemSelector } = sample;
    const { candidateElements, elToAtomId, getHitElementsAt, opticalOccludedRatioByEl,
      deepActiveEl, getFixedOverlayGroupId } = visibility;
    // Assign regionIds using BOTH semantic landmarks and visually-detected cards (Shadow DOM composed)
    const regionIds = new WeakMap<Element, string>();
    let nextRegionNum = 1;
    const getRegionId = local((el: HTMLElement): string => {
      const tableRow = getComposedClosest(el, 'tr, [role="row"]');
      let regionEl: Element | null = tableRow;
      if (!regionEl) {
        let cur = getComposedParent(el);
        while (cur && cur !== rootScope) {
          if (
            isContentContainer(cur) ||
            cur.matches(
              '[role="dialog"]:not([data-toast-item]), [role="alertdialog"]:not([data-toast-item]), [data-drawer-stack-layer="true"], section, header, aside, nav',
            )
          ) {
            regionEl = cur;
            break;
          }
          cur = getComposedParent(cur);
        }
      }
      const resolved = regionEl ?? rootScope;
      let id = regionIds.get(resolved);
      if (!id) {
        id = `reg-${nextRegionNum++}`;
        regionIds.set(resolved, id);
      }
      return id;
    });

    // Table cell ID cache (W3.3), direct parent ID cache (M11), control group ID (W3-1/W3-6),
    // multi-column layout branch ID (W3-5), and body contrast baseline (W1.4)
    const tableCellIds = new WeakMap<Element, string>();
    let nextTableCellNum = 1;
    const getTableCellId = local((cell: Element): string => {
      let cid = tableCellIds.get(cell);
      if (!cid) {
        cid = `cell-${nextTableCellNum++}`;
        tableCellIds.set(cell, cid);
      }
      return cid;
    });
    const directParentIds = new WeakMap<Element, string>();
    let nextDirectParentNum = 1;
    const getDirectParentId = local((parent: Element | null): string | undefined => {
      if (!parent) return undefined;
      let pid = directParentIds.get(parent);
      if (!pid) {
        pid = `par-${nextDirectParentNum++}`;
        directParentIds.set(parent, pid);
      }
      return pid;
    });
    const controlGroupIds = new WeakMap<Element, string>();
    let nextControlGroupNum = 1;
    const assignControlGroupId = local((container: Element | null): string | undefined => {
      if (!container) return undefined;
      let gid = controlGroupIds.get(container);
      if (!gid) {
        gid = `grp-${nextControlGroupNum++}`;
        controlGroupIds.set(container, gid);
      }
      return gid;
    });
    const getControlGroupId = local((el: HTMLElement): string | undefined => {
      let cur = getComposedParent(el);
      let depth = 0;
      while (cur && cur !== rootScope && cur !== document.body && cur !== document.documentElement && depth < 4) {
        if (getStyle(cur).display === 'contents') {
          cur = getComposedParent(cur);
          depth++;
          continue;
        }
        if (
          cur.children.length >= 2 ||
          cur.tagName === 'UL' ||
          cur.tagName === 'OL' ||
          cur.tagName === 'NAV' ||
          cur.tagName === 'FIELDSET' ||
          cur.tagName === 'FORM' ||
          isContentContainer(cur)
        ) {
          return assignControlGroupId(cur);
        }
        cur = getComposedParent(cur);
        depth++;
      }
      return assignControlGroupId(cur ?? el.parentElement);
    });
    const columnGroupIds = new WeakMap<Element, string>();
    let nextColumnGroupNum = 1;
    const assignColumnGroupId = local((col: Element): string => {
      let cid = columnGroupIds.get(col);
      if (!cid) {
        cid = `col-${nextColumnGroupNum++}`;
        columnGroupIds.set(col, cid);
      }
      return cid;
    });
    const columnGroupCache = new WeakMap<Element, Element | null>();
    const getColumnGroupId = local((el: HTMLElement): string | undefined => {
      if (getComposedClosest(el, 'header, nav, [role="banner"], [role="navigation"]')) return undefined;
      let cur = getComposedParent(el);
      let depth = 0;
      while (cur && cur !== rootScope && cur !== document.body && cur !== document.documentElement && depth < 6) {
        const cached = columnGroupCache.get(cur);
        if (cached !== undefined) {
          return cached ? assignColumnGroupId(cached) : undefined;
        }
        const parent = getComposedParent(cur);
        if (parent && parent !== document.documentElement && parent.children.length >= 2) {
          const ps = getStyle(parent);
          const isMultiColParent =
            ps.display === 'grid' ||
            ps.display === 'inline-grid' ||
            ((ps.display === 'flex' || ps.display === 'inline-flex') &&
              ps.flexDirection !== 'column' &&
              ps.flexDirection !== 'column-reverse');
          if (isMultiColParent) {
            const cr = getRect(cur);
            if (cr.height >= 160 && cr.width >= 160 && cr.width < vw * 0.85) {
              let sideBySideTallCols = 0;
              const kids = parent.children;
              const limit = Math.min(kids.length, 8);
              for (let ki = 0; ki < limit; ki++) {
                const sib = kids[ki] as HTMLElement;
                if (sib === cur || SKIP_TAGS.has(sib.tagName) || sib.hidden) continue;
                const ss = getStyle(sib);
                if (ss.display === 'none' || ss.visibility === 'hidden' || Number.parseFloat(ss.opacity) < minVisibleOpacity) {
                  continue;
                }
                const sr = getRect(sib);
                if (sr.height >= 160 && sr.width >= 160) {
                  const vOv = Math.min(cr.bottom, sr.bottom) - Math.max(cr.top, sr.top);
                  const hOv = Math.min(cr.right, sr.right) - Math.max(cr.left, sr.left);
                  if (vOv >= 80 && hOv <= 8) {
                    sideBySideTallCols++;
                    break;
                  }
                }
              }
              if (sideBySideTallCols >= 1) {
                columnGroupCache.set(cur, cur);
                return assignColumnGroupId(cur);
              }
            }
          }
        }
        cur = parent;
        depth++;
      }
      return undefined;
    });
    const formIds = new WeakMap<Element, string>();
    let nextFormNum = 1;
    const getFormId = local((el: HTMLElement): string | undefined => {
      const form = getComposedClosest(el, 'form');
      if (!form) return undefined;
      let fid = formIds.get(form);
      if (!fid) {
        fid = `form-${nextFormNum++}`;
        formIds.set(form, fid);
      }
      return fid;
    });
    const bodyColorRgba = parseCssRgba(getStyle(document.body).color);
    const bodyBaseBgRgb = resolveEffectiveOpaqueBg(document.body);
    const bodyTextContrast = bodyColorRgba
      ? cssContrast([bodyColorRgba[0], bodyColorRgba[1], bodyColorRgba[2]], bodyBaseBgRgb)
      : 12;

    // W1.4 / H8: Cross-framework muted achromatic placeholder text detector (never matches saturated action buttons!).
    // Scans up to 8 visible non-icon text nodes instead of exiting on the first node, and requires
    // at least one muted placeholder node with ZERO filled high-contrast value text nodes.
    const hasMutedPlaceholderText = local((hostEl: HTMLElement): boolean => {
      if (hostEl.hasAttribute('data-placeholder') || Boolean(hostEl.querySelector('[data-placeholder]'))) {
        return true;
      }
      const bgRgb = resolveEffectiveOpaqueBg(hostEl);
      const tw = document.createTreeWalker(hostEl, NodeFilter.SHOW_TEXT);
      let tn = tw.nextNode();
      let checked = 0;
      let sawMutedPlaceholder = false;
      let sawSubstantiveNormalText = false;
      while (tn && checked < 8) {
        const val = tn.nodeValue?.trim() ?? '';
        // Skip whitespace and pure symbol / icon-font / punctuation characters (e.g. "▾", "×", "🔍", PUA glyphs)
        if (val.length > 0 && /[a-zA-Z0-9\u4e00-\u9fff]/.test(val)) {
          const pEl = tn.parentElement;
          if (pEl && !SKIP_TAGS.has(pEl.tagName)) {
            let hiddenOrIcon = false;
            let cur: HTMLElement | null = pEl;
            while (cur && cur !== hostEl) {
              if (
                cur.hidden ||
                cur.getAttribute('aria-hidden') === 'true' ||
                cur.getAttribute('role') === 'img'
              ) {
                hiddenOrIcon = true;
                break;
              }
              cur = cur.parentElement;
            }
            if (!hiddenOrIcon) {
              const ps = getStyle(pEl);
              if (ps.display !== 'none' && ps.visibility !== 'hidden') {
                const pr = getRect(pEl);
                if (pr.width >= 2 && pr.height >= 2) {
                  checked++;
                  const op = Number.parseFloat(ps.opacity);
                  let isMuted = Number.isFinite(op) && op < 0.65;
                  if (!isMuted) {
                    const fgRgba = parseCssRgba(ps.color);
                    if (fgRgba) {
                      if (fgRgba[3] <= 0.45) {
                        isMuted = true;
                      } else {
                        const a = fgRgba[3];
                        const effR = fgRgba[0] * a + bgRgb[0] * (1 - a);
                        const effG = fgRgba[1] * a + bgRgb[1] * (1 - a);
                        const effB = fgRgba[2] * a + bgRgb[2] * (1 - a);
                        const chroma = Math.max(effR, effG, effB) - Math.min(effR, effG, effB);
                        const contrast = cssContrast([effR, effG, effB], bgRgb);
                        if (chroma <= 18 && contrast < 2.6 && contrast < bodyTextContrast * 0.65) {
                          isMuted = true;
                        }
                      }
                    }
                  }
                  if (isMuted) {
                    sawMutedPlaceholder = true;
                  } else {
                    sawSubstantiveNormalText = true;
                  }
                }
              }
            }
          }
        }
        tn = tw.nextNode();
      }
      return sawMutedPlaceholder && !sawSubstantiveNormalText;
    });

    // Read-only static check for interactive buttons/fields flush (<= 2px) against an overflow:hidden/clip ancestor
    const detectClippedFocus = local((
      el: HTMLElement,
      rect: BoxRect,
    ): { edge: 'top' | 'bottom' | 'left' | 'right'; containerRect: BoxRect } | undefined => {
      if (el.closest('[role="listbox"], [role="menu"]')) return undefined;
      let cur = el.parentElement;
      let depth = 0;
      while (cur && cur !== document.body && cur !== document.documentElement && depth < 4) {
        depth++;
        const ps = getStyle(cur);
        const clipsX = ps.overflowX === 'hidden' || ps.overflowX === 'clip';
        const clipsY = ps.overflowY === 'hidden' || ps.overflowY === 'clip';
        if (clipsX || clipsY) {
          const pr = getRect(cur);
          const padTop = rect.top - pr.top;
          const padBottom = pr.bottom - rect.bottom;
          const padLeft = rect.left - pr.left;
          const padRight = pr.right - rect.right;
          if (clipsY && padTop >= -4 && padTop <= 1.5 && pr.height < rect.height + 16) {
            return { edge: 'top', containerRect: toBoxRect(pr) };
          }
          if (clipsY && padBottom >= -4 && padBottom <= 1.5 && pr.height < rect.height + 16) {
            return { edge: 'bottom', containerRect: toBoxRect(pr) };
          }
          if (clipsX && padLeft >= -4 && padLeft <= 1.5 && pr.width < rect.width + 16) {
            return { edge: 'left', containerRect: toBoxRect(pr) };
          }
          if (clipsX && padRight >= -4 && padRight <= 1.5 && pr.width < rect.width + 16) {
            return { edge: 'right', containerRect: toBoxRect(pr) };
          }
        }
        cur = cur.parentElement;
      }
      return undefined;
    });

    // Use rendered order, including visible list items without a control atom.
    // Only split a single row here. Wrapped lists keep their container identity.
    const navGroups = new WeakMap<Element, Element>();
    if (navLists.size) {
      const represented = new Set(candidateElements.filter(c => c.kind === 'control')
        .map(c => c.el.closest(navItemSelector)));
      for (const [list, items] of navLists) {
        let top = -Infinity;
        let bottom = Infinity;
        for (const el of items) {
          const r = getRect(el);
          top = Math.max(top, r.top);
          bottom = Math.min(bottom, r.bottom);
        }
        if (top >= bottom) continue;
        let group = list;
        for (const el of items.sort((a, b) => getRect(a).left - getRect(b).left)) {
          if (!represented.has(el)) group = el;
          else navGroups.set(el, group);
        }
      }
    }

    const fieldCandidatesByForm = new Map<Element, Array<(typeof candidateElements)[number]>>();
    const fieldCandidatesByParent = new Map<Element, Array<(typeof candidateElements)[number]>>();
    candidateElements.forEach((item, idx) => {
      if (item.kind === 'control' && item.subKind === 'field') {
        const fEl = item.el.closest('form');
        if (fEl) {
          const list = fieldCandidatesByForm.get(fEl) ?? [];
          list.push(item);
          fieldCandidatesByForm.set(fEl, list);
        }
        if (item.el.parentElement) {
          const pList = fieldCandidatesByParent.get(item.el.parentElement) ?? [];
          pList.push(item);
          fieldCandidatesByParent.set(item.el.parentElement, pList);
        }
      }
    });

    // W3-7 / W4-3: Detect (1) trailing embedded close/stepper buttons inside wide pill/date controls,
    // (2) compact `⇄` swap buttons centered on the seam between two adjacent wide form fields/triggers,
    // and (3) `<label>` elements bound to a control via `for`/wrapping or floating-label top-border straddle.
    const embeddedInControlIdByEl = new WeakMap<HTMLElement, string>();
    const hasEmbeddedCloseBtnSet = new WeakSet<HTMLElement>();
    const compoundExemptIdsByEl = new WeakMap<HTMLElement, string[]>();
    const associatedControlIdByEl = new WeakMap<HTMLElement, string>();
    {
      const sharesCloseAncestor = local((a: HTMLElement, b: HTMLElement, maxDepth = 3): boolean => {
        const aAncs = new Set<HTMLElement>();
        let ca = getComposedParent(a);
        for (let d = 0; ca && d < maxDepth; d++, ca = getComposedParent(ca)) aAncs.add(ca);
        let cb = getComposedParent(b);
        for (let d = 0; cb && d < maxDepth; d++, cb = getComposedParent(cb)) {
          if (aAncs.has(cb)) return true;
        }
        return false;
      });
      const widePillHosts = candidateElements.filter(
        (c) =>
          c.kind === 'control' &&
          (c.subKind === 'button' || c.subKind === 'pill') &&
          c.rect.width >= 96 &&
          c.rect.height <= 64,
      );
      const wideFormPeers = candidateElements.filter(
        (c) =>
          c.kind === 'control' &&
          (c.subKind === 'field' || c.subKind === 'button') &&
          c.rect.width >= 100 &&
          c.rect.height <= 72,
      );
      if (widePillHosts.length > 0) {
        for (const item of candidateElements) {
          if (
            item.kind !== 'control' ||
            item.subKind !== 'button' ||
            item.rect.width > 40 ||
            item.rect.height > 40
          ) {
            continue;
          }
          const closeText = (
            item.inputBtnText ??
            item.buttonContent?.text ??
            (item.el.textContent ?? '').replace(/\s+/g, ' ').trim()
          ).trim();
          const closeMeta = `${item.el.getAttribute('aria-label') ?? ''} ${item.el.getAttribute('title') ?? ''} ${closeText}`;
          const hasCloseSemantics =
            /\b(close|dismiss|hide|clear|remove)\b/i.test(closeMeta) || /^[×✕✖xX]$/.test(closeText);
          const hasStepperSemantics =
            /\b(prev|previous|next|decrement|increment|earlier|later|day)\b/i.test(closeMeta) ||
            /^[<>‹›←→+\-−]$/.test(closeText);
          const isCompactIconBtn = item.controlTag === 'icon-button' || closeText.length <= 2;
          if (!hasCloseSemantics && !hasStepperSemantics && !isCompactIconBtn) continue;

          for (const host of widePillHosts) {
            if (host.el === item.el) continue;
            if (host.rect.width < item.rect.width * 3) continue;
            if (item.rect.height > host.rect.height + 2) continue;
            const insideHost =
              item.rect.left >= host.rect.left - 2 &&
              item.rect.right <= host.rect.right + 2 &&
              item.rect.top >= host.rect.top - 2 &&
              item.rect.bottom <= host.rect.bottom + 2;
            if (!insideHost) continue;
            const trailingReach = hasStepperSemantics || (isCompactIconBtn && item.rect.width <= 32) ? 84 : 24;
            const nearTrailingEdge =
              item.rect.right >= host.rect.right - trailingReach && item.rect.left >= host.rect.midX;
            if (!nearTrailingEdge) continue;
            if (!sharesCloseAncestor(item.el, host.el, hasStepperSemantics ? 6 : 3)) continue;
            const hostId = elToAtomId.get(host.el);
            if (hostId) {
              embeddedInControlIdByEl.set(item.el, hostId);
              if (hasCloseSemantics) hasEmbeddedCloseBtnSet.add(host.el);
              break;
            }
          }
        }
      }

      // W4-3: Compact `⇄` swap button bridging the seam between two adjacent wide origin/destination controls
      if (wideFormPeers.length >= 2) {
        for (const item of candidateElements) {
          if (
            item.kind !== 'control' ||
            item.subKind !== 'button' ||
            item.rect.width > 44 ||
            item.rect.height > 44
          ) {
            continue;
          }
          const btnText = (
            item.inputBtnText ??
            item.buttonContent?.text ??
            (item.el.textContent ?? '').replace(/\s+/g, ' ').trim()
          ).trim();
          const isCompactSwapShape =
            item.controlTag === 'icon-button' || item.isCircularControl === true || btnText.length <= 2;
          if (!isCompactSwapShape) continue;

          const overlappingPeers: Array<(typeof wideFormPeers)[number]> = [];
          for (const peer of wideFormPeers) {
            if (peer.el === item.el) continue;
            const ox = Math.min(item.rect.right, peer.rect.right) - Math.max(item.rect.left, peer.rect.left);
            const oy = Math.min(item.rect.bottom, peer.rect.bottom) - Math.max(item.rect.top, peer.rect.top);
            if (ox < 2 || oy < 2) continue;
            const sameForm =
              item.el.closest('form') !== null && item.el.closest('form') === peer.el.closest('form');
            if (!sameForm && !sharesCloseAncestor(item.el, peer.el, 6)) continue;
            overlappingPeers.push(peer);
          }
          if (overlappingPeers.length >= 2) {
            const exemptSet = new Set<string>();
            for (let a = 0; a < overlappingPeers.length; a++) {
              for (let b = a + 1; b < overlappingPeers.length; b++) {
                const pa = overlappingPeers[a];
                const pb = overlappingPeers[b];
                const [leftP, rightP] = pa.rect.left <= pb.rect.left ? [pa, pb] : [pb, pa];
                const hSeamGap = rightP.rect.left - leftP.rect.right;
                const isHorizSeam =
                  Math.abs(leftP.rect.top - rightP.rect.top) <= 8 &&
                  hSeamGap >= -4 &&
                  hSeamGap <= 28 &&
                  Math.abs(item.rect.midX - (leftP.rect.right + rightP.rect.left) / 2) <= 18;
                const [topP, botP] = pa.rect.top <= pb.rect.top ? [pa, pb] : [pb, pa];
                const vSeamGap = botP.rect.top - topP.rect.bottom;
                const isVertSeam =
                  Math.abs(topP.rect.left - botP.rect.left) <= 12 &&
                  vSeamGap >= -4 &&
                  vSeamGap <= 28 &&
                  Math.abs(item.rect.midY - (topP.rect.bottom + botP.rect.top) / 2) <= 18;
                if (isHorizSeam || isVertSeam) {
                  const idA = elToAtomId.get(pa.el);
                  const idB = elToAtomId.get(pb.el);
                  if (idA) exemptSet.add(idA);
                  if (idB) exemptSet.add(idB);
                }
              }
            }
            if (exemptSet.size >= 2) {
              compoundExemptIdsByEl.set(item.el, Array.from(exemptSet));
            }
          }
        }
      }

      // W4-3: Resolve associated control for `<label>` via `for`/`.control` or Material floating-label notch
      for (const item of candidateElements) {
        if (item.subKind !== 'label' || item.el.tagName !== 'LABEL') continue;
        const lblEl = item.el as HTMLLabelElement;
        let targetEl: Element | null = lblEl.control;
        if (!targetEl) {
          const forId = lblEl.getAttribute('for');
          if (forId) {
            const root = lblEl.getRootNode();
            if (root instanceof Document || root instanceof ShadowRoot) {
              targetEl = root.getElementById(forId);
            }
          }
        }
        if (targetEl instanceof HTMLElement) {
          let cur: HTMLElement | null = targetEl;
          for (let d = 0; cur && d < 4; d++, cur = getComposedParent(cur)) {
            const tid = elToAtomId.get(cur);
            if (tid && cur !== item.el) {
              associatedControlIdByEl.set(item.el, tid);
              break;
            }
          }
        }
        if (!associatedControlIdByEl.has(item.el)) {
          for (const peer of candidateElements) {
            if (peer.el === item.el) continue;
            if (peer.kind !== 'control' || (peer.subKind !== 'field' && peer.subKind !== 'button')) continue;
            const ox = Math.min(item.rect.right, peer.rect.right) - Math.max(item.rect.left, peer.rect.left);
            const oy = Math.min(item.rect.bottom, peer.rect.bottom) - Math.max(item.rect.top, peer.rect.top);
            if (ox < 2 || oy < 2) continue;
            if (!sharesCloseAncestor(item.el, peer.el, 6)) continue;
            const interArea = ox * oy;
            const unionArea =
              item.rect.width * item.rect.height + peer.rect.width * peer.rect.height - interArea;
            const isHighIoUOverlay = unionArea > 0 && interArea / unionArea >= 0.7;
            const isFloatingTopBorderLabel =
              item.rect.height <= 28 &&
              item.rect.top < peer.rect.top + 4 &&
              item.rect.bottom > peer.rect.top &&
              item.rect.bottom <= peer.rect.top + 20 &&
              item.rect.left >= peer.rect.left - 2 &&
              item.rect.right <= peer.rect.right + 2;
            if (isHighIoUOverlay || isFloatingTopBorderLabel) {
              const pid = elToAtomId.get(peer.el);
              if (pid) {
                associatedControlIdByEl.set(item.el, pid);
                break;
              }
            }
          }
        }
      }
    }

    const atoms: VisualAtom[] = candidateElements.map((item, idx) => {
      let cachedHasVisibleKbd: boolean | undefined;
      const getHasVisibleKbd = local((): boolean => {
        if (cachedHasVisibleKbd !== undefined) return cachedHasVisibleKbd;
        const kbd = item.el.querySelector<HTMLElement>('kbd');
        if (!kbd || kbd.hidden) {
          cachedHasVisibleKbd = false;
          return false;
        }
        const ks = getStyle(kbd);
        if (
          ks.display === 'none' ||
          ks.visibility === 'hidden' ||
          Number.parseFloat(ks.opacity) < 0.05
        ) {
          cachedHasVisibleKbd = false;
          return false;
        }
        const kr = getRect(kbd);
        cachedHasVisibleKbd = kr.width >= 6 && kr.height >= 8;
        return cachedHasVisibleKbd;
      });
      const ancestorAtomIds: string[] = [];
      let insideScrollWrapper = false;
      let sawScrollBetween = false;
      let sawHorizScroll = false;
      let parent = getComposedParent(item.el);
      while (parent && parent !== document.documentElement) {
        const ps = getStyle(parent);
        const isHorizScrollable = ps.overflowX === 'auto' || ps.overflowX === 'scroll';
        const isScrollableParent =
          isHorizScrollable || ps.overflowY === 'auto' || ps.overflowY === 'scroll';
        if (isHorizScrollable) {
          sawHorizScroll = true;
        }
        if (isScrollableParent) {
          sawScrollBetween = true;
        }
        const ancId = elToAtomId.get(parent);
        if (ancId) {
          ancestorAtomIds.push(ancId);
          if (sawScrollBetween) insideScrollWrapper = true;
        }
        parent = getComposedParent(parent);
      }
      if (item.subKind === 'nav-link' && sawHorizScroll) {
        insideScrollWrapper = true;
      }
      const rawText = (
        item.inputBtnText ??
        item.buttonContent?.text ??
        (item.el.textContent ?? '').replace(/\s+/g, ' ').trim()
      ).slice(0, 48);
      const st = getStyle(item.el);
      const fontSizeNum = Number.parseFloat(st.fontSize);
      const fontWeightNum = Number.parseInt(st.fontWeight, 10);
      const checkWrap =
        item.kind === 'control' &&
        !item.isWrappedActionLink &&
        (item.subKind === 'button' || item.subKind === 'pill') &&
        item.el.tagName !== 'INPUT' &&
        item.el.tagName !== 'SELECT';
      const focusClip =
        item.kind === 'control' && (item.subKind === 'button' || item.subKind === 'field')
          ? detectClippedFocus(item.el, item.rect)
          : undefined;

      // Detect intentional non-centered alignment, top-level app header chrome, and main workspace canvas
      const nav = getComposedClosest(item.el, 'nav, [role="navigation"], [role="toolbar"]');
      const inNavContainer = Boolean(nav);
      const navItem = nav && item.kind === 'control' ? item.el.closest(navItemSelector) : null;
      const navGroup = navItem && nav?.contains(navItem)
        ? navGroups.get(navItem) ?? navItem.parentElement
        : nav;
      const asideEl = getComposedClosest(item.el, 'aside, [role="complementary"]') as HTMLElement | null;
      const inAsideContainer = Boolean(asideEl);
      let inPageHeader: boolean | undefined;
      const closestPageHeader = getComposedClosest(item.el, 'header, [role="banner"]');
      if (
        closestPageHeader &&
        !closestPageHeader.closest('main, article, section, fieldset, [role="dialog"], [role="alertdialog"]')
      ) {
        let headerInsideContainer = false;
        let hp = closestPageHeader.parentElement;
        while (hp && hp !== rootScope && hp !== document.body && hp !== document.documentElement) {
          if (isContentContainer(hp)) {
            headerInsideContainer = true;
            break;
          }
          hp = hp.parentElement;
        }
        if (!headerInsideContainer) {
          const hr = getRect(closestPageHeader);
          if (hr.top <= 24 && hr.height <= 96) {
            inPageHeader = true;
          }
        }
      }
      let isMainWorkspaceCanvas: boolean | undefined;
      if (item.kind === 'card' && !inPageHeader && !inAsideContainer) {
        const isMainEl = item.el.tagName === 'MAIN' || item.el.getAttribute('role') === 'main';
        const insideOrWrapsMain =
          isMainEl ||
          Boolean(item.el.closest('main, [role="main"]')) ||
          Boolean(item.el.querySelector(':scope > main, :scope > [role="main"]'));
        if (
          isMainEl ||
          (insideOrWrapsMain && item.rect.height >= vh * 0.55 && item.rect.width >= vw * 0.5)
        ) {
          isMainWorkspaceCanvas = true;
        }
      }
      let isLeftAlignedContent: boolean | undefined;
      let isVerticalStackControl: boolean | undefined;
      if (item.kind === 'control' && item.subKind === 'button') {
        const disp = st.display;
        const isFlex = disp === 'flex' || disp === 'inline-flex';
        if (isFlex && (st.flexDirection === 'column' || st.flexDirection === 'column-reverse')) {
          isVerticalStackControl = true;
        }
        if (
          isFlex &&
          !isVerticalStackControl &&
          (st.justifyContent === 'flex-start' ||
            st.justifyContent === 'start' ||
            st.justifyContent === 'left' ||
            st.justifyContent === 'space-between')
        ) {
          isLeftAlignedContent = true;
        }
        if (
          (!isFlex || st.justifyContent === 'normal') &&
          (st.textAlign === 'left' ||
            st.textAlign === 'start' ||
            st.textAlign === 'right' ||
            st.textAlign === 'end')
        ) {
          isLeftAlignedContent = true;
        }
        // W1.6: Flex-stretched inner text child (`flex-grow > 0` or full inner width) with non-center textAlign
        if (!isLeftAlignedContent && isFlex && !isVerticalStackControl) {
          const padL = Number.parseFloat(st.paddingLeft) || 0;
          const padR = Number.parseFloat(st.paddingRight) || 0;
          const innerW = item.rect.width - padL - padR;
          let checked = 0;
          for (let ci = 0; ci < item.el.children.length && checked < 4; ci++) {
            const ch = item.el.children[ci] as HTMLElement;
            if (SKIP_TAGS.has(ch.tagName) || ch.hidden) continue;
            const cs = getStyle(ch);
            if (cs.display === 'none' || cs.visibility === 'hidden') continue;
            checked++;
            const chText = (ch.textContent ?? '').replace(/\s+/g, ' ').trim();
            if (!chText) continue;
            const chRect = getRect(ch);
            const isStretched =
              (Number.parseFloat(cs.flexGrow) || 0) > 0 ||
              (innerW > 0 && chRect.width >= innerW - 4);
            if (
              isStretched &&
              (cs.textAlign === 'left' ||
                cs.textAlign === 'start' ||
                cs.textAlign === 'right' ||
                cs.textAlign === 'end')
            ) {
              isLeftAlignedContent = true;
              break;
            }
          }
        }
        // W1.6 / W4-7: Selector/picker/dropdown trigger button (`aria-haspopup` / `aria-expanded` / `combobox`)
        // whose rendered text hugs left padding (including `display: flex; justify-content: normal` where CSS
        // Flexbox packs items to flex-start even though `<button>` UA default has `text-align: center`).
        if (
          !isLeftAlignedContent &&
          !isVerticalStackControl &&
          (item.el.hasAttribute('aria-haspopup') ||
            item.el.hasAttribute('aria-expanded') ||
            item.el.getAttribute('role') === 'combobox') &&
          (st.textAlign === 'left' ||
            st.textAlign === 'start' ||
            (isFlex && st.justifyContent === 'normal'))
        ) {
          const padL = Number.parseFloat(st.paddingLeft) || 0;
          const padR = Number.parseFloat(st.paddingRight) || 0;
          try {
            const tw = document.createTreeWalker(item.el, NodeFilter.SHOW_TEXT);
            const rng = document.createRange();
            let tLeft = Number.POSITIVE_INFINITY;
            let tRight = Number.NEGATIVE_INFINITY;
            let tn = tw.nextNode();
            let visited = 0;
            while (tn && visited < 8) {
              visited++;
              if (tn.nodeValue && tn.nodeValue.trim().length > 0 && !isTextNodeVisuallyHidden(tn, item.el)) {
                rng.selectNodeContents(tn);
                const tr = rng.getBoundingClientRect();
                if (tr.width > 0 && tr.height > 0) {
                  if (tr.left < tLeft) tLeft = tr.left;
                  if (tr.right > tRight) tRight = tr.right;
                }
              }
              tn = tw.nextNode();
            }
            if (
              Number.isFinite(tLeft) &&
              Number.isFinite(tRight) &&
              tLeft - item.rect.left <= padL + 28 &&
              item.rect.right - tRight >= padR + 16
            ) {
              isLeftAlignedContent = true;
            }
          } catch {
            // Ignore range errors
          }
        }
        // Split/shortcut trigger controls (e.g. search bar buttons with `<kbd>⌘K</kbd>`, `/` keycap,
        // or a flex child pushed right via `margin-left: auto`) intentionally separate left text and
        // right shortcut badge rather than centering a single label.
        if (!isLeftAlignedContent && !isVerticalStackControl && getHasVisibleKbd()) {
          isLeftAlignedContent = true;
        }
        if (!isLeftAlignedContent && !isVerticalStackControl) {
          // Check direct children (or 1-level inner wrapper span/div, e.g. Primer/MUI/AntD button wrappers)
          // for split left-label + right-badge/keycap flex layouts (`justify-content: space-between` or >=16px split gap).
          const splitHosts: HTMLElement[] = [item.el];
          if (item.el.children.length === 1) {
            const onlyChild = item.el.children[0] as HTMLElement;
            if (!SKIP_TAGS.has(onlyChild.tagName) && !onlyChild.hidden) {
              splitHosts.push(onlyChild);
              if (onlyChild.children.length === 1) {
                const grand = onlyChild.children[0] as HTMLElement;
                if (!SKIP_TAGS.has(grand.tagName) && !grand.hidden) {
                  splitHosts.push(grand);
                }
              }
            }
          }
          for (const host of splitHosts) {
            const hs = getStyle(host);
            const hostFlex = hs.display === 'flex' || hs.display === 'inline-flex';
            if (hostFlex && hs.justifyContent === 'space-between') {
              isLeftAlignedContent = true;
              break;
            }
            if (host.children.length >= 2) {
              let prevRight = Number.NEGATIVE_INFINITY;
              for (let ci = 0; ci < Math.min(host.children.length, 6); ci++) {
                const ch = host.children[ci] as HTMLElement;
                if (SKIP_TAGS.has(ch.tagName) || ch.hidden) continue;
                const cs = getStyle(ch);
                if (cs.display === 'none' || cs.visibility === 'hidden') continue;
                const cr = getRect(ch);
                if (cr.width < 2 || cr.height < 2) continue;
                if (
                  Number.isFinite(prevRight) &&
                  cr.left - prevRight >= 16 &&
                  cr.right >= item.rect.right - 20
                ) {
                  isLeftAlignedContent = true;
                  break;
                }
                prevRight = Math.max(prevRight, cr.right);
              }
              if (isLeftAlignedContent) break;
            }
          }
          // Also recognize wide search-bar trigger buttons (`Search...` + `/` or shortcut hint) as non-centered
          if (
            !isLeftAlignedContent &&
            item.hasDistinctSurface === true &&
            item.rect.width >= 140 &&
            item.rect.height <= 48 &&
            /^(search|quick search|open search|find|搜索|查找)/i.test(
              `${rawText} ${item.el.getAttribute('aria-label') ?? ''}`.trim(),
            )
          ) {
            isLeftAlignedContent = true;
          }
        }
        // Preserve explicit centering on menuitem/option/treeitem buttons so optical horizontal
        // asymmetry checks still fire when authors intentionally center them with skewed padding.
        if (
          isLeftAlignedContent === undefined &&
          !isVerticalStackControl &&
          st.textAlign === 'center' &&
          (!isFlex || st.justifyContent === 'center') &&
          item.el.matches('[role="option"], [role="menuitem"], [role="menuitemradio"], [role="menuitemcheckbox"], [role="treeitem"]')
        ) {
          isLeftAlignedContent = false;
        }
      } else if (item.kind === 'control' && item.subKind === 'pill') {
        // Block/flex sidebar or navigation links (`<nav><a>`, `<aside><a>`), left-aligned menu/list
        // options/treeitems, and compound pills with a leading nested badge (e.g. `[ [NEW] Zod 4.6 → ]`)
        // intentionally align content asymmetrically rather than centering a plain single text run.
        const disp = st.display;
        const isFlex = disp === 'flex' || disp === 'inline-flex';
        const inMenuOrOptionRole =
          item.el.matches('[role="option"], [role="menuitem"], [role="menuitemradio"], [role="menuitemcheckbox"], [role="treeitem"]') ||
          Boolean(
            getComposedClosest(
              item.el,
              '[role="listbox"], [role="menu"], [role="menubar"], [role="tree"], [role="option"], [role="menuitem"], [role="treeitem"]',
            ),
          );
        const explicitlyCentered =
          st.textAlign === 'center' && (!isFlex || st.justifyContent === 'center');
        if (isFlex && st.justifyContent === 'space-between') {
          isLeftAlignedContent = true;
        } else if (getHasVisibleKbd()) {
          isLeftAlignedContent = true;
        } else if (inMenuOrOptionRole) {
          isLeftAlignedContent = !explicitlyCentered;
        } else if (
          (inNavContainer || inAsideContainer) &&
          (disp === 'block' || disp === 'flex') &&
          st.justifyContent !== 'center' &&
          st.textAlign !== 'center'
        ) {
          isLeftAlignedContent = true;
        }
      } else if (
        item.kind === 'card' &&
        item.el.matches('[role="menu"], [role="tree"]') &&
        Boolean(item.el.parentElement?.closest('[role="menu"], [role="menubar"], [role="tree"]'))
      ) {
        isLeftAlignedContent = true;
      }

      // Detect table cells and multi-column horizontal row containers so column items aren't confused
      // with standalone centered blocks inside an enclosing card. Also separate real table body cells
      // (`inTableBodyCell`, `inStickyTableCell`, `tableCellId`, `isVerticallyStackedInCell`) for W2.2/W3.1/W3.2/W3.3.
      let inTableCell: boolean | undefined;
      let inTableBodyCell: boolean | undefined;
      let inStickyTableCell: boolean | undefined;
      let tableCellId: string | undefined;
      let isVerticallyStackedInCell: boolean | undefined;
      const closestCell = item.el.closest('td, th, [role="cell"], [role="gridcell"]') as HTMLElement | null;
      if (closestCell) {
        inTableCell = true;
        tableCellId = getTableCellId(closestCell);
        const cellTag = closestCell.tagName;
        const cellRole = closestCell.getAttribute('role');
        const isBodyCell = cellTag === 'TD' || cellRole === 'cell' || cellRole === 'gridcell';
        if (isBodyCell) {
          inTableBodyCell = true;
        }
        const cellStyle = getStyle(closestCell);
        if (
          cellStyle.position === 'sticky' &&
          ((cellStyle.left !== 'auto' && Number.isFinite(Number.parseFloat(cellStyle.left))) ||
            (cellStyle.right !== 'auto' && Number.isFinite(Number.parseFloat(cellStyle.right))))
        ) {
          inStickyTableCell = true;
        }
        // W3.2: Detect vertically stacked multi-line content in the same table body cell (e.g. Name button + ID subtitle)
        if (isBodyCell && item.kind === 'control') {
          try {
            const tw = document.createTreeWalker(closestCell, NodeFilter.SHOW_TEXT);
            const rng = document.createRange();
            let tn = tw.nextNode();
            let scanned = 0;
            while (tn && scanned < 16) {
              scanned++;
              if (tn.nodeValue && tn.nodeValue.trim().length > 0 && !item.el.contains(tn)) {
                const pEl = tn.parentElement;
                if (pEl && !SKIP_TAGS.has(pEl.tagName)) {
                  const ps = getStyle(pEl);
                  if (ps.display !== 'none' && ps.visibility !== 'hidden') {
                    rng.selectNodeContents(tn);
                    const tr = rng.getBoundingClientRect();
                    if (tr.width >= 4 && tr.height >= 4) {
                      const hOv = Math.min(item.rect.right, tr.right) - Math.max(item.rect.left, tr.left);
                      const isAboveOrBelow =
                        tr.top >= item.rect.bottom - 2 || tr.bottom <= item.rect.top + 2;
                      if (hOv > 4 && isAboveOrBelow) {
                        isVerticallyStackedInCell = true;
                        break;
                      }
                    }
                  }
                }
              }
              tn = tw.nextNode();
            }
          } catch {
            // Ignore range errors
          }
        }
      } else if ((item.kind === 'heading' || item.kind === 'control') && ancestorAtomIds.length > 0) {
        let curP = item.el.parentElement;
        let steps = 0;
        while (curP && curP !== rootScope && !isContentContainer(curP) && steps < 3) {
          steps++;
          const ps = getStyle(curP);
          const isRowLayout =
            ps.display === 'grid' ||
            ps.display === 'inline-grid' ||
            ((ps.display === 'flex' || ps.display === 'inline-flex') &&
              ps.flexDirection !== 'column' &&
              ps.flexDirection !== 'column-reverse');
          if (isRowLayout && curP.children.length >= 2) {
            const sibRects: DOMRect[] = [];
            const maxSib = Math.min(curP.children.length, 8);
            for (let si = 0; si < maxSib; si++) {
              const sib = curP.children[si] as HTMLElement;
              if (SKIP_TAGS.has(sib.tagName) || sib.hidden) continue;
              const sr = getRect(sib);
              if (sr.width >= 4 && sr.height >= 4) sibRects.push(sr);
            }
            if (sibRects.length >= 2) {
              sibRects.sort((a, b) => a.left - b.left);
              // At least two children sit side-by-side horizontally on overlapping Y bands
              for (let si = 1; si < sibRects.length; si++) {
                const prevR = sibRects[si - 1];
                const nextR = sibRects[si];
                const yOv = Math.min(prevR.bottom, nextR.bottom) - Math.max(prevR.top, nextR.top);
                if (nextR.left >= prevR.right - 2 && yOv > 4) {
                  inTableCell = true;
                  break;
                }
              }
            }
          }
          if (inTableCell) break;
          curP = curP.parentElement;
        }
      }

      // Detect cards whose height is stretched by their flex/grid parent (e.g. `flex: 1` in a column
      // stack or `align-items: stretch` in a multi-item grid/flex row) so extra bottom slack isn't flagged as asymmetric padding.
      let isFlexStretched: boolean | undefined;
      if (item.kind === 'card' && item.el.parentElement) {
        const pEl = item.el.parentElement;
        const ps = getStyle(pEl);
        const isColFlex =
          (ps.display === 'flex' || ps.display === 'inline-flex') &&
          (ps.flexDirection === 'column' || ps.flexDirection === 'column-reverse');
        const isGridOrRowFlex =
          ps.display === 'grid' ||
          ps.display === 'inline-grid' ||
          ((ps.display === 'flex' || ps.display === 'inline-flex') && !isColFlex);
        if (isColFlex && (Number.parseFloat(st.flexGrow) || 0) > 0) {
          isFlexStretched = true;
        } else if (
          isGridOrRowFlex &&
          pEl.children.length >= 2 &&
          (st.alignSelf === 'stretch' ||
            (st.alignSelf === 'auto' &&
              (ps.alignItems === 'stretch' || ps.alignItems === 'normal')))
        ) {
          isFlexStretched = true;
        }
      }

      // W1.4: Detect placeholder-only state across native inputs, RangePickers, ARIA combobox/selects,
      // and field-like popup/dialog selector trigger buttons so WCAG 4.5:1 targets actual text/controls
      // while strictly preserving saturated low-contrast action buttons (e.g. red danger links).
      let isPlaceholder: boolean | undefined;
      if (item.subKind === 'field') {
        const rawInputs =
          item.el.tagName === 'INPUT' || item.el.tagName === 'TEXTAREA'
            ? [item.el as HTMLInputElement | HTMLTextAreaElement]
            : Array.from(
                item.el.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(
                  'input:not([type="hidden"]), textarea',
                ),
              );
        const visibleInputs = rawInputs.filter((inp) => {
          if (inp.hidden || inp.getAttribute('aria-hidden') === 'true') return false;
          const is = getStyle(inp);
          return is.display !== 'none' && is.visibility !== 'hidden';
        });
        if (
          visibleInputs.length > 0 &&
          visibleInputs.every((inp) => (inp.value ?? '').trim() === '') &&
          (visibleInputs.some((inp) => Boolean(inp.getAttribute('placeholder'))) ||
            item.el.tagName === 'INPUT' ||
            item.el.tagName === 'TEXTAREA' ||
            (item.el.textContent ?? '').replace(/\s+/g, ' ').trim().length === 0)
        ) {
          isPlaceholder = true;
        } else if (
          item.el.hasAttribute('data-placeholder') ||
          Boolean(item.el.querySelector('[data-placeholder]'))
        ) {
          isPlaceholder = true;
        } else {
          const selectEl =
            item.el.tagName === 'SELECT'
              ? (item.el as HTMLSelectElement)
              : item.el.querySelector<HTMLSelectElement>('select');
          const hasComboboxRole =
            item.el.getAttribute('role') === 'combobox' ||
            Boolean(item.el.querySelector('[role="combobox"]'));
          const allInputsEmpty =
            visibleInputs.length === 0 || visibleInputs.every((inp) => (inp.value ?? '').trim() === '');
          const selectEmpty = !selectEl || !selectEl.value;
          if (
            (hasComboboxRole || Boolean(selectEl) || visibleInputs.length > 0) &&
            allInputsEmpty &&
            selectEmpty &&
            hasMutedPlaceholderText(item.el)
          ) {
            isPlaceholder = true;
          }
        }
      } else if (item.subKind === 'button' || item.subKind === 'pill') {
        const hp = (item.el.getAttribute('aria-haspopup') ?? '').toLowerCase();
        const hasPopupSelectSemantics =
          hp === 'dialog' ||
          hp === 'listbox' ||
          hp === 'tree' ||
          hp === 'grid' ||
          item.el.getAttribute('role') === 'combobox';
        const searchHintText = `${rawText} ${item.el.getAttribute('aria-label') ?? ''}`.trim();
        const isSearchBarTrigger =
          item.hasDistinctSurface === true &&
          item.rect.width >= 100 &&
          item.rect.height >= 24 &&
          item.rect.height <= 48 &&
          (getHasVisibleKbd() ||
            /^(search|quick search|open search|find|type\s+\/|搜索|查找)/i.test(searchHintText));
        if (
          hasPopupSelectSemantics &&
          item.hasDistinctSurface === true &&
          isLeftAlignedContent === true &&
          item.rect.width >= 100 &&
          item.rect.height >= 24 &&
          item.rect.height <= 48 &&
          hasMutedPlaceholderText(item.el)
        ) {
          isPlaceholder = true;
        } else if (isSearchBarTrigger) {
          // Search-modal / command-palette trigger buttons visually mimic an empty search input with
          // muted gray placeholder text (e.g. "Quick search ⌘K", "Open Search Modal"). Inspect visible
          // text nodes inside the trigger (including CSS Color 4 `/ alpha` syntax like `oklab(... / 0.5)`)
          // and only exempt achromatic muted placeholder copy on neutral surfaces, never colored action buttons.
          const bgRgb = resolveEffectiveOpaqueBg(item.el);
          const bgChroma = Math.max(bgRgb[0], bgRgb[1], bgRgb[2]) - Math.min(bgRgb[0], bgRgb[1], bgRgb[2]);
          let isMutedSearchPrompt = hasMutedPlaceholderText(item.el);
          if (!isMutedSearchPrompt && bgChroma <= 28) {
            const checkMutedColor = local((colorStr: string): boolean => {
              const alpha = parseCssColorAlpha(colorStr);
              if (alpha <= 0.72) return true;
              const fgRgba = parseCssRgba(colorStr);
              if (!fgRgba) return false;
              const a = fgRgba[3];
              const effR = fgRgba[0] * a + bgRgb[0] * (1 - a);
              const effG = fgRgba[1] * a + bgRgb[1] * (1 - a);
              const effB = fgRgba[2] * a + bgRgb[2] * (1 - a);
              const chroma = Math.max(effR, effG, effB) - Math.min(effR, effG, effB);
              const contrast = cssContrast([effR, effG, effB], bgRgb);
              return chroma <= 28 && contrast >= 2.5 && contrast < 4.5 && contrast < bodyTextContrast * 0.85;
            });
            if (checkMutedColor(st.color)) {
              isMutedSearchPrompt = true;
            } else {
              const tw = document.createTreeWalker(item.el, NodeFilter.SHOW_TEXT);
              let tn = tw.nextNode();
              let scanned = 0;
              while (tn && scanned < 8) {
                const val = tn.nodeValue?.trim() ?? '';
                if (val.length > 0 && /[a-zA-Z0-9\u4e00-\u9fff]/.test(val)) {
                  const pEl = tn.parentElement;
                  if (pEl && !SKIP_TAGS.has(pEl.tagName) && !pEl.closest('kbd')) {
                    scanned++;
                    if (checkMutedColor(getStyle(pEl).color)) {
                      isMutedSearchPrompt = true;
                      break;
                    }
                  }
                }
                tn = tw.nextNode();
              }
            }
          }
          if (isMutedSearchPrompt) {
            isPlaceholder = true;
          }
        }
      }

      // Detect explicit right-alignment on labels, pills, buttons, and headings (either self or
      // enclosing cell/flex/grid container) so right-aligned variable-width columns don't false-fire x-rail-left-drift.
      // Also capture exact visual right edge of rendered text inside right-aligned <label> elements.
      let isRightAlignedText: boolean | undefined;
      let textRightPx: number | undefined;
      if (
        item.subKind === 'label' ||
        item.subKind === 'pill' ||
        item.subKind === 'button' ||
        item.kind === 'heading'
      ) {
        const isSelfFlexRight =
          (st.display === 'flex' || st.display === 'inline-flex') &&
          (st.justifyContent === 'flex-end' ||
            st.justifyContent === 'end' ||
            st.justifyContent === 'right');
        const isSelfGridRight = st.justifySelf === 'end' || st.justifySelf === 'right';
        let isParentRightAligned = false;
        let overflowsParentRight = false;
        let p = item.el.parentElement;
        let pDepth = 0;
        while (p && p !== rootScope && p !== document.body && pDepth < 2) {
          pDepth++;
          if (p.tagName === 'TR' || p.getAttribute('role') === 'row' || isContentContainer(p)) {
            break;
          }
          const ps = getStyle(p);
          const pr = getRect(p);
          const padR =
            (Number.parseFloat(ps.paddingRight) || 0) +
            (Number.parseFloat(ps.borderRightWidth) || 0);
          const parentInnerRight = pr.right - padR;
          if (
            ps.display !== 'inline' &&
            ps.display !== 'contents' &&
            pr.width >= 8 &&
            item.rect.right > parentInnerRight + 0.5
          ) {
            overflowsParentRight = true;
            break;
          }
          const pIsFlexRow =
            (ps.display === 'flex' || ps.display === 'inline-flex') &&
            ps.flexDirection !== 'column' &&
            ps.flexDirection !== 'column-reverse';
          const pIsFlexCol =
            (ps.display === 'flex' || ps.display === 'inline-flex') &&
            (ps.flexDirection === 'column' || ps.flexDirection === 'column-reverse');
          const pIsGrid = ps.display === 'grid' || ps.display === 'inline-grid';
          if (
            (pIsFlexRow &&
              (ps.justifyContent === 'flex-end' ||
                ps.justifyContent === 'end' ||
                ps.justifyContent === 'right')) ||
            (pIsFlexCol && (ps.alignItems === 'flex-end' || ps.alignItems === 'end')) ||
            (pIsGrid && (ps.justifyItems === 'end' || ps.justifyItems === 'right')) ||
            ps.textAlign === 'right' ||
            ps.textAlign === 'end'
          ) {
            const rightGap = parentInnerRight - item.rect.right;
            if (rightGap >= -0.5 && rightGap <= 8) {
              isParentRightAligned = true;
              break;
            }
          }
          p = p.parentElement;
        }
        const hasExplicitTextAlignRight = st.textAlign === 'right' || st.textAlign === 'end';
        if (
          !overflowsParentRight &&
          (isSelfFlexRight ||
            isSelfGridRight ||
            isParentRightAligned ||
            ((item.subKind === 'label' || item.subKind === 'pill' || item.kind === 'heading') &&
              hasExplicitTextAlignRight))
        ) {
          isRightAlignedText = true;
        }
        if (item.subKind === 'label' && isRightAlignedText) {
          try {
            const rng = document.createRange();
            rng.selectNodeContents(item.el);
            const tr = rng.getBoundingClientRect();
            if (tr.width > 1 && tr.right <= item.rect.right + 1) {
              textRightPx = round2(tr.right);
            }
          } catch {
            // Ignore range errors
          }
        }
      }

      // W3.4 / W3-3 / W4-8: Measure nearest visible visual block, non-atom metadata, or SVG/color-bar
      // status strip directly below a heading.
      let visualBelowGapPx: number | undefined;
      if (item.kind === 'heading') {
        let curNode: HTMLElement | null = item.el;
        let climb = 0;
        let bestGap = Number.POSITIVE_INFINITY;
        const NON_VISUAL_SKIP = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'META', 'LINK', 'HEAD']);
        const hasPaintedChildStrip = local((container: Element): boolean => {
          if (container.children.length < 2) return false;
          const scan = Math.min(container.children.length, 16);
          let paintedBars = 0;
          for (let bi = 0; bi < scan; bi++) {
            const ch = container.children[bi];
            const tagU = ch.tagName.toUpperCase();
            if (NON_VISUAL_SKIP.has(tagU)) continue;
            const cs = getStyle(ch);
            if (cs.display === 'none' || cs.visibility === 'hidden' || Number.parseFloat(cs.opacity) < 0.05) {
              continue;
            }
            const cr = getRect(ch);
            if (cr.width >= 2 && cr.height >= 6 && (!isTransparentBg(cs.backgroundColor) || tagU === 'SVG' || tagU === 'CANVAS')) {
              paintedBars++;
              if (paintedBars >= 2) return true;
            }
          }
          return false;
        });
        const checkCandidateBelow = local((cand: Element) => {
          const tagU = cand.tagName.toUpperCase();
          if (NON_VISUAL_SKIP.has(tagU) || (cand instanceof HTMLElement && cand.hidden) || cand.getAttribute('aria-hidden') === 'true') {
            return false;
          }
          const ss = getStyle(cand);
          if (
            ss.display === 'none' ||
            ss.visibility === 'hidden' ||
            Number.parseFloat(ss.opacity) < 0.05
          ) {
            return false;
          }
          const sr = getRect(cand);
          if (sr.width < 6 || sr.height < 6) return false;
          const hOv = Math.min(item.rect.right, sr.right) - Math.max(item.rect.left, sr.left);
          const minW = Math.min(item.rect.width, sr.width);
          const isGraphicStrip = tagU === 'SVG' || tagU === 'CANVAS' || tagU === 'IMG';
          const hasVisualSubstance =
            isGraphicStrip ||
            cand.matches(
              '[role="tablist"], nav, p, ul, ol, table, form, section, article, button, input, time, small, span',
            ) ||
            !isTransparentBg(ss.backgroundColor) ||
            (Number.parseFloat(ss.borderTopWidth) || 0) >= 1 ||
            (Number.parseFloat(ss.borderBottomWidth) || 0) >= 1 ||
            (cand.textContent ?? '').trim().length > 0 ||
            cand.querySelector('img, svg, canvas, input, button, [role="tab"]') !== null ||
            hasPaintedChildStrip(cand);
          if (hasVisualSubstance && minW > 0 && hOv >= minW * 0.25) {
            if (sr.top >= item.rect.bottom - 4) {
              const gap = round2(Math.max(0, sr.top - item.rect.bottom));
              if (gap < bestGap) bestGap = gap;
              return true;
            }
            // If a sibling wrapper spans both alongside and below the heading, check its direct visible children
            if (sr.bottom > item.rect.bottom + 6 && cand.children.length > 0) {
              const cLimit = Math.min(cand.children.length, 6);
              for (let ci = 0; ci < cLimit; ci++) {
                const ch = cand.children[ci];
                const chTag = ch.tagName.toUpperCase();
                if (NON_VISUAL_SKIP.has(chTag) || (ch instanceof HTMLElement && ch.hidden)) continue;
                const cs = getStyle(ch);
                if (cs.display === 'none' || cs.visibility === 'hidden' || Number.parseFloat(cs.opacity) < 0.05) {
                  continue;
                }
                const cr = getRect(ch);
                const chOv = Math.min(item.rect.right, cr.right) - Math.max(item.rect.left, cr.left);
                const chMinW = Math.min(item.rect.width, cr.width);
                if (
                  cr.width >= 6 &&
                  cr.height >= 6 &&
                  chMinW > 0 &&
                  chOv >= chMinW * 0.25 &&
                  cr.top >= item.rect.bottom - 4 &&
                  (chTag === 'SVG' ||
                    chTag === 'CANVAS' ||
                    chTag === 'IMG' ||
                    (ch.textContent ?? '').trim().length > 0 ||
                    ch.querySelector('img, svg, canvas, button, input') !== null ||
                    hasPaintedChildStrip(ch))
                ) {
                  const gap = round2(Math.max(0, cr.top - item.rect.bottom));
                  if (gap < bestGap) bestGap = gap;
                  return true;
                }
              }
            }
          }
          return false;
        });
        while (curNode && curNode !== rootScope && curNode !== document.body && climb <= 3) {
          let sibNode: ChildNode | null = curNode.nextSibling;
          let scanned = 0;
          while (sibNode && scanned < 10) {
            scanned++;
            if (sibNode instanceof Element) {
              if (checkCandidateBelow(sibNode)) break;
            } else if (sibNode.nodeType === Node.TEXT_NODE && sibNode.nodeValue?.trim()) {
              try {
                const rng = document.createRange();
                rng.selectNodeContents(sibNode);
                const tr = rng.getBoundingClientRect();
                const hOv = Math.min(item.rect.right, tr.right) - Math.max(item.rect.left, tr.left);
                const minW = Math.min(item.rect.width, tr.width);
                if (tr.width >= 6 && tr.height >= 6 && minW > 0 && hOv >= minW * 0.25 && tr.top >= item.rect.bottom - 4) {
                  const gap = round2(Math.max(0, tr.top - item.rect.bottom));
                  if (gap < bestGap) bestGap = gap;
                  break;
                }
              } catch {
                // Ignore range errors
              }
            }
            sibNode = sibNode.nextSibling;
          }
          if (Number.isFinite(bestGap)) break;
          if (
            curNode.tagName === 'LI' ||
            curNode.tagName === 'TR' ||
            curNode.tagName === 'ARTICLE' ||
            isContentContainer(curNode)
          ) {
            break;
          }
          curNode = getComposedParent(curNode);
          climb++;
        }
        if (Number.isFinite(bestGap)) {
          visualBelowGapPx = bestGap;
        }
      }

      // True inner content bounding box inside a card (includes non-atom paragraphs/rows/lists & bare text nodes)
      // W2.4: Penetrates flush full-width Header Bar / Footer Bar padding so styled strip headers don't report 1px top padding.
      // W3-4: Detects full-bleed top cover media (>= 85% card width, top <= 2px), accounts for `ul`/`ol` outside
      // list-marker indent, and covers multi-line bare text nodes via `Range.getClientRects()`.
      let contentBounds:
        | { readonly left: number; readonly top: number; readonly right: number; readonly bottom: number }
        | undefined;
      let hasFlushTopMedia = false;
      if (item.kind === 'card' && (item.el.children.length > 0 || (item.el.textContent ?? '').trim().length > 0)) {
        const cardBorderL = Number.parseFloat(st.borderLeftWidth) || 0;
        const cardBorderR = Number.parseFloat(st.borderRightWidth) || 0;
        const cardBorderT = Number.parseFloat(st.borderTopWidth) || 0;
        const cardBorderB = Number.parseFloat(st.borderBottomWidth) || 0;
        const cardBgRgba = parseCssRgba(st.backgroundColor);

        const validDirectChildren: Array<{ el: HTMLElement; rect: DOMRect; style: CSSStyleDeclaration }> = [];
        const children = item.el.children;
        const maxDirect = Math.min(children.length, 40);
        for (let ci = 0; ci < maxDirect; ci++) {
          const ch = children[ci] as HTMLElement;
          if (SKIP_TAGS.has(ch.tagName) || ch.hidden) continue;
          const cs = getStyle(ch);
          if (
            cs.display === 'none' ||
            cs.visibility === 'hidden' ||
            cs.position === 'absolute' ||
            cs.position === 'fixed'
          ) {
            continue;
          }
          const cr = getRect(ch);
          if (cr.width < 2 || cr.height < 2) continue;
          // Skip out-of-bounds overflowing children from padding calculation
          if (
            cr.left < item.rect.left - 2 ||
            cr.right > item.rect.right + 2 ||
            cr.top < item.rect.top - 2 ||
            cr.bottom > item.rect.bottom + 2
          ) {
            continue;
          }
          validDirectChildren.push({ el: ch, rect: cr, style: cs });
        }

        const measureBarInnerBounds = local((barEl: HTMLElement) => {
          let minL = Number.POSITIVE_INFINITY;
          let minT = Number.POSITIVE_INFINITY;
          let maxR = Number.NEGATIVE_INFINITY;
          let maxB = Number.NEGATIVE_INFINITY;
          const bCh = barEl.children;
          const bMax = Math.min(bCh.length, 16);
          for (let bi = 0; bi < bMax; bi++) {
            const inner = bCh[bi] as HTMLElement;
            if (SKIP_TAGS.has(inner.tagName) || inner.hidden) continue;
            const is = getStyle(inner);
            if (is.display === 'none' || is.visibility === 'hidden') continue;
            const ir = getRect(inner);
            if (ir.width < 2 || ir.height < 2) continue;
            if (ir.left < minL) minL = ir.left;
            if (ir.top < minT) minT = ir.top;
            if (ir.right > maxR) maxR = ir.right;
            if (ir.bottom > maxB) maxB = ir.bottom;
          }
          return { minL, minT, maxR, maxB };
        });

        let cMinL = Number.POSITIVE_INFINITY;
        let cMinT = Number.POSITIVE_INFINITY;
        let cMaxR = Number.NEGATIVE_INFINITY;
        let cMaxB = Number.NEGATIVE_INFINITY;
        let foundChild = false;

        // Compute raw outer vertical padding before header/footer penetration so cards composed purely
        // of flush full-width bands (e.g. flush header + flush table/body/footer where both top & bottom
        // are flush) aren't asymmetrically penetrated on only one side.
        let rawMinT = Number.POSITIVE_INFINITY;
        let rawMaxB = Number.NEGATIVE_INFINITY;
        for (const vc of validDirectChildren) {
          if (vc.rect.top < rawMinT) rawMinT = vc.rect.top;
          if (vc.rect.bottom > rawMaxB) rawMaxB = vc.rect.bottom;
        }
        const rawPadTop = Number.isFinite(rawMinT) ? rawMinT - item.rect.top : 0;
        const rawPadBottom = Number.isFinite(rawMaxB) ? item.rect.bottom - rawMaxB : 0;

        // W3-4a: Check for full-bleed top cover media (`img`/`picture`/`video` or background-image cover
        // spanning >= 85% of card width and flush within <= 2px of card top border), even when wrapped in <figure>/<a>.
        const topMediaCandidates = item.el.querySelectorAll<HTMLElement>('img, picture, video');
        const maxMediaProbe = Math.min(topMediaCandidates.length, 4);
        for (let mi = 0; mi < maxMediaProbe; mi++) {
          const med = topMediaCandidates[mi];
          if (med.hidden) continue;
          const ms = getStyle(med);
          if (ms.display === 'none' || ms.visibility === 'hidden' || Number.parseFloat(ms.opacity) < minVisibleOpacity) {
            continue;
          }
          const mr = getRect(med);
          if (
            mr.height >= 36 &&
            mr.width >= item.rect.width * 0.85 &&
            mr.top - item.rect.top >= -2 &&
            mr.top - item.rect.top <= cardBorderT + 2
          ) {
            hasFlushTopMedia = true;
            break;
          }
        }

        for (let vi = 0; vi < validDirectChildren.length; vi++) {
          const { el: ch, rect: cr, style: cs } = validDirectChildren[vi];
          let effL = cr.left;
          let effT = cr.top;
          let effR = cr.right;
          let effB = cr.bottom;

          // W3-4b: Account for outside list markers (`ul`/`ol` with `list-style-position: outside` and visible
          // marker) which reserve ~1em on the start side of the list without disturbing symmetric cards.
          // Unwrap up to 3 single-child wrapper containers (e.g. card > div > div > ul).
          let listEl: HTMLElement | null = ch;
          for (let uw = 0; uw < 3 && listEl && listEl.tagName !== 'UL' && listEl.tagName !== 'OL'; uw++) {
            listEl =
              listEl.children.length === 1 && listEl.firstElementChild instanceof HTMLElement
                ? listEl.firstElementChild
                : null;
          }
          if (listEl && listEl.tagName !== 'UL' && listEl.tagName !== 'OL') {
            listEl = null;
          }
          if (listEl) {
            const firstLi = listEl.querySelector<HTMLElement>(':scope > li');
            if (firstLi && !firstLi.hidden) {
              const liStyle = getStyle(firstLi);
              if (
                liStyle.display !== 'none' &&
                liStyle.visibility !== 'hidden' &&
                liStyle.listStyleType !== 'none' &&
                liStyle.listStylePosition === 'outside'
              ) {
                const liRect = getRect(firstLi);
                if (liRect.width >= 4 && liRect.height >= 4) {
                  const liFont = Number.parseFloat(liStyle.fontSize) || 14;
                  const markerSlot = Math.min(20, Math.max(12, liFont * 1.15));
                  if (liStyle.direction === 'rtl') {
                    const rawStartPad = item.rect.right - cardBorderR - effR;
                    const rawEndPad = effL - (item.rect.left + cardBorderL);
                    const excess = Math.max(0, rawStartPad - rawEndPad);
                    const shift = Math.min(excess, markerSlot);
                    effR = Math.min(item.rect.right - cardBorderR, Math.max(effR + shift, liRect.right + markerSlot));
                  } else {
                    const rawStartPad = effL - (item.rect.left + cardBorderL);
                    const rawEndPad = item.rect.right - cardBorderR - effR;
                    const excess = Math.max(0, rawStartPad - rawEndPad);
                    const shift = Math.min(excess, markerSlot);
                    effL = Math.max(item.rect.left + cardBorderL, Math.min(effL - shift, liRect.left - markerSlot));
                  }
                }
              }
            }
          }

          const isFullWidthBar =
            cr.left <= item.rect.left + cardBorderL + 2 &&
            cr.right >= item.rect.right - cardBorderR - 2;
          const chBgRgba = parseCssRgba(cs.backgroundColor);
          const hasDistinctBarBg =
            chBgRgba !== null &&
            chBgRgba[3] >= 0.05 &&
            (!cardBgRgba ||
              cardBgRgba[3] < 0.05 ||
              rgbColorDist(
                [chBgRgba[0], chBgRgba[1], chBgRgba[2]],
                [cardBgRgba[0], cardBgRgba[1], cardBgRgba[2]],
              ) >= 6);

          // Flush full-width Header Bar at top of card (penetrate when bottom of card has real padding)
          if (
            vi === 0 &&
            rawPadBottom >= 8 &&
            (isFullWidthBar || cr.width >= item.rect.width * 0.85) &&
            cr.top - item.rect.top <= cardBorderT + 2
          ) {
            const isTopCoverMedia =
              (ch.tagName === 'IMG' ||
                ch.tagName === 'PICTURE' ||
                ch.tagName === 'VIDEO' ||
                ch.tagName === 'FIGURE' ||
                cs.backgroundImage.includes('url(') ||
                ((ch.querySelector('img, picture, video') !== null) &&
                  (ch.textContent ?? '').replace(/\s+/g, ' ').trim().length === 0)) &&
              cr.height >= 36;
            if (isTopCoverMedia) {
              hasFlushTopMedia = true;
            }
            const hasBottomDivider =
              (Number.parseFloat(cs.borderBottomWidth) || 0) >= 1 && cs.borderBottomStyle !== 'none';
            const isFlushHeader =
              isFullWidthBar && (ch.matches(DEFAULT_HEADER_SELECTOR) || hasDistinctBarBg || hasBottomDivider);
            if (isFlushHeader) {
              const padT = Number.parseFloat(cs.paddingTop) || 0;
              const padL = Number.parseFloat(cs.paddingLeft) || 0;
              const padR = Number.parseFloat(cs.paddingRight) || 0;
              const inner = measureBarInnerBounds(ch);
              effT = Math.max(cr.top + padT, Number.isFinite(inner.minT) ? inner.minT : cr.top + padT);
              effL = Math.max(cr.left + padL, Number.isFinite(inner.minL) ? inner.minL : cr.left + padL);
              effR = Math.min(cr.right - padR, Number.isFinite(inner.maxR) ? inner.maxR : cr.right - padR);
            }
          }

          // Flush full-width Footer Bar at bottom of card (penetrate when top of card has real padding)
          if (
            vi === validDirectChildren.length - 1 &&
            validDirectChildren.length >= 2 &&
            rawPadTop >= 8 &&
            isFullWidthBar &&
            item.rect.bottom - cr.bottom <= cardBorderB + 2
          ) {
            const padB = Number.parseFloat(cs.paddingBottom) || 0;
            const hasTopDivider =
              (Number.parseFloat(cs.borderTopWidth) || 0) >= 1 && cs.borderTopStyle !== 'none';
            const isFlushFooter = ch.tagName === 'FOOTER' || hasDistinctBarBg || hasTopDivider;
            if (isFlushFooter) {
              const padL = Number.parseFloat(cs.paddingLeft) || 0;
              const padR = Number.parseFloat(cs.paddingRight) || 0;
              const inner = measureBarInnerBounds(ch);
              effB = Math.min(cr.bottom - padB, Number.isFinite(inner.maxB) ? inner.maxB : cr.bottom - padB);
              effL = Math.max(cr.left + padL, Number.isFinite(inner.minL) ? inner.minL : cr.left + padL);
              effR = Math.min(cr.right - padR, Number.isFinite(inner.maxR) ? inner.maxR : cr.right - padR);
            }
          }

          if (effL < cMinL) cMinL = effL;
          if (effT < cMinT) cMinT = effT;
          if (effR > cMaxR) cMaxR = effR;
          if (effB > cMaxB) cMaxB = effB;
          foundChild = true;
        }

        // W3-4c: Cover visible direct-child bare text nodes inside the card via `Range.getClientRects()` so
        // multi-line callouts (e.g. `<div><strong>Warning!</strong> bare second line...</div>`) accurately
        // include their bottom-most text line without distorting nested block-child form cards.
        try {
          let rng: Range | undefined;
          let tScanned = 0;
          for (let node = item.el.firstChild; node && tScanned < 16; node = node.nextSibling) {
            if (node.nodeType === Node.TEXT_NODE && node.nodeValue && node.nodeValue.trim().length > 0) {
              tScanned++;
              rng ??= document.createRange();
              rng.selectNodeContents(node);
              const rects = rng.getClientRects();
              const maxRects = Math.min(rects.length, 16);
              for (let ri = 0; ri < maxRects; ri++) {
                const tr = rects[ri];
                if (tr.width < 2 || tr.height < 4) continue;
                if (
                  tr.left < item.rect.left - 2 ||
                  tr.right > item.rect.right + 2 ||
                  tr.top < item.rect.top - 2 ||
                  tr.bottom > item.rect.bottom + 2
                ) {
                  continue;
                }
                if (tr.left < cMinL) cMinL = tr.left;
                if (tr.top < cMinT) cMinT = tr.top;
                if (tr.right > cMaxR) cMaxR = tr.right;
                if (tr.bottom > cMaxB) cMaxB = tr.bottom;
                foundChild = true;
              }
            }
          }
        } catch {
          // Ignore range errors
        }

        if (foundChild && cMaxR > cMinL && cMaxB > cMinT) {
          contentBounds = {
            left: round2(cMinL),
            top: round2(cMinT),
            right: round2(cMaxR),
            bottom: round2(cMaxB),
          };
        }
      }

      // Extract DOM icon presence prior for fields, buttons & pills so pixel optical analysis never splits
      // a plain text control's first glyph into a fake leading icon and recognizes single-sided icon chips.
      let hasLeadingIcon: boolean | undefined;
      let hasTrailingIcon: boolean | undefined;
      if (
        item.kind === 'control' &&
        (item.subKind === 'field' ||
          item.subKind === 'button' ||
          item.subKind === 'pill' ||
          item.subKind === 'nav-link')
      ) {
        let foundLeftIcon = item.backgroundIcon === 'left';
        let foundRightIcon = item.backgroundIcon === 'right';
        if (item.buttonContent?.text && !isVerticalStackControl) {
          for (const pseudo of ['::before', '::after'] as const) {
            const ps = getStyle(item.el, pseudo);
            if (
              ps.content !== '""' ||
              ps.display === 'none' ||
              ps.visibility === 'hidden' ||
              Number(ps.opacity) === 0 ||
              (ps.backgroundImage === 'none' && ps.maskImage === 'none')
            ) continue;
            const w = Number.parseFloat(ps.width);
            const h = Number.parseFloat(ps.height);
            if (!(w >= 4 && w <= 32 && h >= 4 && h <= 32)) continue;
            const reversed = (st.direction === 'rtl') !== (st.flexDirection === 'row-reverse');
            const left = ps.position === 'absolute'
              ? Number.parseFloat(ps.left) + w / 2 < item.rect.width / 2
              : (pseudo === '::before') !== reversed;
            if (left) foundLeftIcon = true;
            else foundRightIcon = true;
          }
        }
        const iconSearchRoot =
          item.subKind === 'field' &&
          item.el.tagName === 'INPUT' &&
          item.el.parentElement &&
          item.el.parentElement !== rootScope &&
          getRect(item.el.parentElement).width <= item.rect.width + 24 &&
          getRect(item.el.parentElement).height <= item.rect.height + 16
            ? item.el.parentElement
            : item.el;
        const iconNodes = item.buttonContent?.icons ?? iconSearchRoot.querySelectorAll<Element>(iconSelector);
        const maxIconScan = Math.min(iconNodes.length, 8);
        for (let ii = 0; ii < maxIconScan; ii++) {
          const ic = iconNodes[ii];
          if (ic === item.el) continue;
          const icStyle = getStyle(ic);
          if (
            (icStyle.position === 'absolute' || icStyle.position === 'fixed') &&
            item.floatingBadgeRects &&
            item.floatingBadgeRects.length > 0
          ) {
            continue;
          }
          const tag = ic.tagName.toUpperCase();
          if (tag === 'SPAN') {
            const icText = (ic.textContent ?? '').trim();
            const icR = getRect(ic);
            const icS = icStyle;
            // Only treat small empty/dot/single-symbol decorative spans as icons (not normal text spans)
            const isDecorSpan =
              icR.width >= 4 &&
              icR.width <= 24 &&
              icR.height >= 4 &&
              icR.height <= 24 &&
              (icText.length === 0 || (icText.length === 1 && !/[a-zA-Z0-9\u4e00-\u9fff]/.test(icText))) &&
              (!isTransparentBg(icS.backgroundColor) ||
                (Number.parseFloat(icS.borderTopWidth) || 0) >= 1 ||
                icText.length === 1);
            if (!isDecorSpan) continue;
          }
          const ir = getRect(ic);
          if (ir.width < 4 || ir.height < 4 || ir.width > 32 || ir.height > 32) continue;
          const icMidX = ir.left + ir.width / 2;
          if (icMidX <= item.rect.left + Math.min(44, item.rect.width * 0.35)) {
            foundLeftIcon = true;
          } else if (icMidX >= item.rect.right - Math.min(44, item.rect.width * 0.35)) {
            foundRightIcon = true;
          }
        }
        if (item.subKind === 'field') {
          const bgImg = st.backgroundImage;
          if (bgImg && bgImg !== 'none' && bgImg.includes('url(')) {
            const posX = st.backgroundPositionX ?? '';
            if (posX.includes('100%') || posX.includes('right') || (Number.parseFloat(posX) > item.rect.width * 0.5)) {
              foundRightIcon = true;
            } else {
              foundLeftIcon = true;
            }
          }
          if (item.controlTag === 'select') {
            foundRightIcon = true;
          }
        }
        // Compound pills with a leading nested rounded badge (e.g. `[ [NEW] Zod 4.6 -> ]`) carry
        // internal left padding inside the nested badge that optically balances tighter outer left padding.
        if (
          (item.subKind === 'pill' || item.subKind === 'button') &&
          item.el.children.length >= 1 &&
          item.rect.width >= 60
        ) {
          const checkLimit = Math.min(item.el.children.length, 4);
          for (let bi = 0; bi < checkLimit; bi++) {
            const bEl = item.el.children[bi] as HTMLElement;
            if (SKIP_TAGS.has(bEl.tagName) || bEl.hidden) continue;
            const bs = getStyle(bEl);
            if (bs.display === 'none' || bs.visibility === 'hidden') continue;
            const br = getRect(bEl);
            if (br.width < 12 || br.height < 10) continue;
            const bRadius = Number.parseFloat(bs.borderTopLeftRadius) || 0;
            const bHasDistinctBg =
              !isTransparentBg(bs.backgroundColor) && bs.backgroundColor !== st.backgroundColor;
            if (
              bHasDistinctBg &&
              bRadius >= 4 &&
              br.left - item.rect.left <= 14 &&
              br.right < item.rect.right - 20 &&
              br.width <= item.rect.width * 0.45 &&
              br.height < item.rect.height - 1
            ) {
              foundLeftIcon = true;
              isLeftAlignedContent = true;
              break;
            }
          }
        }
        hasLeadingIcon = foundLeftIcon;
        hasTrailingIcon = foundRightIcon;
      }

      // Extract exact 4-vertex oriented bounding quad when CSS `transform` introduces rotation or skew,
      // enabling narrow-phase OBB + SAT collision testing without AABB inflation false positives.
      let orientedQuad:
        | readonly [number, number, number, number, number, number, number, number]
        | undefined;
      const tf = st.transform;
      if (tf && tf !== 'none' && tf.startsWith('matrix(')) {
        const nums = tf
          .slice(7, -1)
          .split(',')
          .map((v) => Number.parseFloat(v.trim()));
        if (nums.length === 6 && nums.every((n) => Number.isFinite(n))) {
          const [a, b, c, d] = nums;
          if (Math.abs(b) > 1e-4 || Math.abs(c) > 1e-4) {
            const hw = (item.el.offsetWidth || item.rect.width) / 2;
            const hh = (item.el.offsetHeight || item.rect.height) / 2;
            if (hw >= 1 && hh >= 1) {
              const cx = item.rect.midX;
              const cy = item.rect.midY;
              orientedQuad = [
                round2(cx + a * -hw + c * -hh),
                round2(cy + b * -hw + d * -hh),
                round2(cx + a * hw + c * -hh),
                round2(cy + b * hw + d * -hh),
                round2(cx + a * hw + c * hh),
                round2(cy + b * hw + d * hh),
                round2(cx + a * -hw + c * hh),
                round2(cy + b * -hw + d * hh),
              ];
            }
          }
        }
      }

      // Even an empty button can paint a resize handle without children or generated content.
      const isUnpaintedOverlay =
        (st.position === 'absolute' || st.position === 'fixed') &&
        item.el.matches('button:empty') && st.resize === 'none' &&
        parseCssRgba(st.backgroundColor)?.[3] === 0 &&
        st.backgroundImage === 'none' && st.boxShadow === 'none' &&
        st.borderWidth === '0px' && st.borderImageSource === 'none' &&
        st.outlineStyle === 'none' && st.filter === 'none' && st.backdropFilter === 'none' &&
        st.content === 'normal' && !st.display.includes('list-item') &&
        getStyle(item.el, '::before').content === 'none' &&
        getStyle(item.el, '::after').content === 'none';

      // Detect disabled controls (native `disabled`, `aria-disabled="true"`, disabled `<fieldset>`,
      // or non-interactive reduced-opacity disabled chips/buttons) per WCAG 1.4.3 inactive UI exemption.
      let isDisabled: boolean | undefined;
      if (item.kind === 'control') {
        if (
          Boolean((item.el as HTMLButtonElement | HTMLInputElement).disabled) ||
          item.el.hasAttribute('disabled') ||
          item.el.getAttribute('aria-disabled') === 'true' ||
          Boolean(item.el.closest('[aria-disabled="true"], fieldset[disabled]'))
        ) {
          isDisabled = true;
        } else if (st.pointerEvents === 'none') {
          let effOp = 1;
          let curOpEl: HTMLElement | null = item.el;
          for (let oi = 0; oi < 4 && curOpEl && curOpEl !== document.documentElement; oi++) {
            const opVal = Number.parseFloat(getStyle(curOpEl).opacity);
            if (Number.isFinite(opVal)) effOp *= opVal;
            curOpEl = curOpEl.parentElement;
          }
          if (effOp <= 0.6) {
            isDisabled = true;
          }
        }
      }

      // Detect compact fixed-position floating tools / FABs (either directly `position: fixed` or
      // inside a compact `position: fixed` ancestor <= 4 levels up, excluding headers, navs, and overlays),
      // and strictly O(1) edge-straddling `<aside>` collapse handles (`isEdgeHandle`, excluded only from
      // flow Y-rails and NEVER from `element-overlap`).
      let isFloatingTool: boolean | undefined;
      let isEdgeHandle: boolean | undefined;
      if (
        item.kind === 'control' &&
        !closestPageHeader &&
        !inPageHeader &&
        !inNavContainer &&
        item.rect.width <= 200 &&
        item.rect.height <= 88
      ) {
        if (
          st.position === 'absolute' &&
          item.subKind === 'button' &&
          item.controlTag === 'icon-button' &&
          !isUnpaintedOverlay &&
          item.hasDistinctSurface === true &&
          asideEl !== null &&
          item.rect.width <= 40 &&
          item.rect.height <= 40 &&
          !item.el.closest('form, table, [role="grid"], [role="toolbar"]')
        ) {
          const asideRect = getRect(asideEl);
          const straddlesRightBoundary =
            item.rect.right >= asideRect.right - 6 && item.rect.left <= asideRect.right + 6;
          const straddlesLeftBoundary =
            item.rect.left <= asideRect.left + 6 && item.rect.right >= asideRect.left - 6;
          if (straddlesRightBoundary || straddlesLeftBoundary) {
            isEdgeHandle = true;
          }
        }
        let curFixed: HTMLElement | null = item.el;
        let fixedDepth = 0;
        while (
          !isFloatingTool &&
          curFixed &&
          curFixed !== rootScope &&
          curFixed !== document.body &&
          curFixed !== document.documentElement &&
          fixedDepth <= 4
        ) {
          const fs = getStyle(curFixed);
          if (fs.position === 'fixed') {
            if (
              !curFixed.matches(OVERLAY_PRUNE_SELECTOR) &&
              !curFixed.matches(
                'header, nav, footer, aside, [role="banner"], [role="navigation"], [role="contentinfo"]',
              )
            ) {
              const fr = getRect(curFixed);
              if (
                fr.width <= Math.min(260, vw * 0.45) &&
                fr.height <= Math.min(260, vh * 0.45)
              ) {
                isFloatingTool = true;
              }
            }
            break;
          }
          curFixed = curFixed.parentElement;
          fixedDepth++;
        }
      }

      // W2-F1a / W4-3: Recognize compact icon/submit/clear/stepper buttons cleanly inset inside a
      // same-form or same-parent `<input>`/searchbox left/right inner edge zone (without colliding with
      // center input text) so compound search bars do not false-flag `element-overlap`.
      let embeddedInFieldId: string | undefined;
      if (
        item.kind === 'control' &&
        item.subKind === 'button' &&
        item.rect.width <= 60 &&
        item.rect.height <= 56 &&
        (item.controlTag === 'icon-button' ||
          item.isGraphicControl === true ||
          item.el.tagName === 'INPUT' ||
          rawText.length <= 3 ||
          (item.rect.width <= 44 && item.rect.height <= 44))
      ) {
        const formEl = item.el.closest('form');
        const peerFields: Array<(typeof candidateElements)[number]> = [];
        if (formEl) {
          const fl = fieldCandidatesByForm.get(formEl);
          if (fl) peerFields.push(...fl);
        }
        if (item.el.parentElement) {
          const pl = fieldCandidatesByParent.get(item.el.parentElement);
          if (pl) {
            for (const pf of pl) {
              if (!peerFields.includes(pf)) peerFields.push(pf);
            }
          }
        }
        if (item.el.parentElement?.parentElement) {
          const gpl = fieldCandidatesByParent.get(item.el.parentElement.parentElement);
          if (gpl) {
            for (const pf of gpl) {
              if (!peerFields.includes(pf)) peerFields.push(pf);
            }
          }
        }
        for (const fieldCand of peerFields) {
          if (fieldCand.el === item.el) continue;
          const fr = fieldCand.rect;
          const ox = Math.min(item.rect.right, fr.right) - Math.max(item.rect.left, fr.left);
          const oy = Math.min(item.rect.bottom, fr.bottom) - Math.max(item.rect.top, fr.top);
          if (ox < 2 || oy < 2) continue;
          // Vertically sits within the input's height band (allowing small border/shadow offsets)
          if (item.rect.top < fr.top - 6 || item.rect.bottom > fr.bottom + 6) continue;
          const inputEl =
            fieldCand.el.tagName === 'INPUT'
              ? fieldCand.el
              : fieldCand.el.querySelector<HTMLElement>('input:not([type="hidden"]), [role="searchbox"]');
          if (!inputEl) continue;
          const inpRect = getRect(inputEl);
          const inpStyle = getStyle(inputEl);
          const padL = Number.parseFloat(inpStyle.paddingLeft) || 0;
          const padR = Number.parseFloat(inpStyle.paddingRight) || 0;
          const minPadNeed = Math.min(20, item.rect.width * 0.55);
          const inRightPadding =
            padR >= minPadNeed && item.rect.left >= inpRect.right - padR - 4;
          const inLeftPadding =
            padL >= minPadNeed && item.rect.right <= inpRect.left + padL + 4;
          const outsideInnerInput =
            inputEl !== fieldCand.el &&
            (item.rect.left >= inpRect.right - 2 || item.rect.right <= inpRect.left + 2);
          const inputVal =
            inputEl instanceof HTMLInputElement || inputEl instanceof HTMLTextAreaElement
              ? (inputEl.value ?? '').trim()
              : '';
          const hugsFieldEdgeZone =
            inputVal.length === 0 &&
            item.rect.width <= 48 &&
            item.rect.width <= fr.width * 0.28 &&
            ((item.rect.right >= fr.right - 16 && item.rect.left >= fr.right - 64) ||
              (item.rect.left <= fr.left + 16 && item.rect.right <= fr.left + 64));
          if (inRightPadding || inLeftPadding || outsideInnerInput || hugsFieldEdgeZone) {
            embeddedInFieldId = elToAtomId.get(fieldCand.el);
            break;
          }
        }
      }

      // W2-F1b / W4-3: Extract tight visible text line rects for headings AND surfaceless two-row
      // nav-links so narrow-phase `element-overlap` only flags true glyph collisions rather than empty padding boxes.
      let textLineRects: BoxRect[] | undefined;
      if (
        item.kind === 'heading' ||
        (item.subKind === 'nav-link' && item.hasDistinctSurface === false)
      ) {
        try {
          const lines: Array<{ left: number; top: number; right: number; bottom: number }> = [];
          const tw = document.createTreeWalker(item.el, NodeFilter.SHOW_TEXT);
          const rng = document.createRange();
          let tn = tw.nextNode();
          let tnCount = 0;
          while (tn && tnCount < 16) {
            if (tn.nodeValue && tn.nodeValue.trim().length > 0) {
              const pEl = tn.parentElement;
              if (pEl && !SKIP_TAGS.has(pEl.tagName) && !isTextNodeVisuallyHidden(tn, item.el)) {
                const ps = getStyle(pEl);
                if (ps.display !== 'none' && ps.visibility !== 'hidden') {
                  tnCount++;
                  rng.selectNodeContents(tn);
                  const rects = rng.getClientRects();
                  const maxRects = Math.min(rects.length, 24);
                  for (let ri = 0; ri < maxRects; ri++) {
                    const rr = rects[ri];
                    if (rr.width < 1 || rr.height < 2) continue;
                    const existing = lines.find(
                      (ln) => Math.abs(ln.top - rr.top) <= 4 && Math.abs(ln.bottom - rr.bottom) <= 6,
                    );
                    if (existing) {
                      if (rr.left < existing.left) existing.left = rr.left;
                      if (rr.top < existing.top) existing.top = rr.top;
                      if (rr.right > existing.right) existing.right = rr.right;
                      if (rr.bottom > existing.bottom) existing.bottom = rr.bottom;
                    } else if (lines.length < 12) {
                      lines.push({ left: rr.left, top: rr.top, right: rr.right, bottom: rr.bottom });
                    }
                  }
                }
              }
            }
            tn = tw.nextNode();
          }
          if (lines.length > 0) {
            textLineRects = lines.map((ln) => {
              const l = round2(ln.left);
              const t = round2(ln.top);
              const r = round2(ln.right);
              const b = round2(ln.bottom);
              const w = round2(Math.max(0, r - l));
              const h = round2(Math.max(0, b - t));
              return {
                left: l,
                top: t,
                right: r,
                bottom: b,
                width: w,
                height: h,
                midX: round2(l + w / 2),
                midY: round2(t + h / 2),
              };
            });
          }
        } catch {
          // Ignore range errors
        }
      } else if (
        item.kind === 'control' &&
        item.controlTag === 'icon-button' &&
        item.hasDistinctSurface === false &&
        !hasVisibleBgImage(st.backgroundImage)
      ) {
        // For transparent borderless icon buttons whose painted glyph lives inside child icon
        // node(s) (e.g. a 15x15 icon centered inside a 40x40 hit box), record tight child bounds
        // so narrow-phase `element-overlap` verifies real icon collisions rather than empty hit slop.
        // Never shrink when `::before` or `::after` itself paints a visible fill/border/shadow/glyph.
        const isVisibleCssColor = local((rawColor: string): boolean => {
          const c = rawColor.trim().toLowerCase();
          if (!c || c === 'none' || c === 'transparent') return false;
          const rgba = parseCssRgba(c);
          if (rgba !== null) return rgba[3] > 0.02;
          // CSS Color 4 slash-alpha syntax (e.g. `color(srgb 0 0 0 / 0)`, `oklch(50% 0.1 30 / 0%)`, `hsl(0 0% 0% / 0)`)
          const slashAlpha = /\/\s*([+-]?(?:\d+\.?\d*|\.\d+))(%?)\s*\)$/.exec(c);
          if (slashAlpha) {
            const num = Number.parseFloat(slashAlpha[1]);
            const alpha = slashAlpha[2] === '%' ? num / 100 : num;
            return Number.isFinite(alpha) && alpha > 0.02;
          }
          if (/^#[0-9a-f]{4}$/.test(c)) {
            return parseInt(c[4] + c[4], 16) / 255 > 0.02;
          }
          if (/^#[0-9a-f]{8}$/.test(c)) {
            return parseInt(c.slice(7, 9), 16) / 255 > 0.02;
          }
          return true;
        });
        const splitTopLevelCommas = local((raw: string): string[] => {
          const parts: string[] = [];
          let depth = 0;
          let start = 0;
          for (let i = 0; i < raw.length; i++) {
            const ch = raw[i];
            if (ch === '(') depth++;
            else if (ch === ')' && depth > 0) depth--;
            else if (ch === ',' && depth === 0) {
              const seg = raw.slice(start, i).trim();
              if (seg) parts.push(seg);
              start = i + 1;
            }
          }
          const tail = raw.slice(start).trim();
          if (tail) parts.push(tail);
          return parts;
        });
        const isPaintedPseudo = local((ps: CSSStyleDeclaration): boolean => {
          if (
            ps.content === 'none' ||
            ps.content === 'normal' ||
            ps.display === 'none' ||
            ps.visibility === 'hidden' ||
            Number.parseFloat(ps.opacity) < 0.05
          ) {
            return false;
          }
          if (ps.content !== '""' && ps.content !== "''" && ps.content !== '') return true;
          const hasSideBorder = local((width: string, style: string, color: string): boolean => {
            if ((Number.parseFloat(width) || 0) < 0.5 || style === 'none' || style === 'hidden') {
              return false;
            }
            return isVisibleCssColor(color);
          });
          const hasPseudoBorder =
            hasSideBorder(ps.borderTopWidth, ps.borderTopStyle, ps.borderTopColor) ||
            hasSideBorder(ps.borderRightWidth, ps.borderRightStyle, ps.borderRightColor) ||
            hasSideBorder(ps.borderBottomWidth, ps.borderBottomStyle, ps.borderBottomColor) ||
            hasSideBorder(ps.borderLeftWidth, ps.borderLeftStyle, ps.borderLeftColor);
          const hasVisibleShadow = local((shadow: string): boolean => {
            if (!shadow || shadow === 'none') return false;
            const layers = splitTopLevelCommas(shadow);
            for (let li = 0; li < layers.length; li++) {
              const layer = layers[li];
              // Extract balanced color function(s) if present in this shadow layer
              let foundFunc = false;
              let funcVisible = false;
              const fnRe = /(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color(?:-mix)?)\(/gi;
              let m = fnRe.exec(layer);
              while (m) {
                foundFunc = true;
                let depth = 1;
                let end = m.index + m[0].length;
                while (end < layer.length && depth > 0) {
                  if (layer[end] === '(') depth++;
                  else if (layer[end] === ')') depth--;
                  end++;
                }
                if (isVisibleCssColor(layer.slice(m.index, end))) {
                  funcVisible = true;
                  break;
                }
                fnRe.lastIndex = end;
                m = fnRe.exec(layer);
              }
              if (foundFunc) {
                if (funcVisible) return true;
                continue;
              }
              // Non-functional shadow color (hex / named / omitted -> currentColor)
              const tokens = layer.split(/\s+/).filter(
                (t) =>
                  t.length > 0 &&
                  t.toLowerCase() !== 'inset' &&
                  !/^[+-]?(?:\d+\.?\d*|\.\d+)(?:px|em|rem|%)?$/i.test(t),
              );
              if (tokens.length === 0) {
                if (isVisibleCssColor(ps.color)) return true;
              } else if (tokens.some((t) => isVisibleCssColor(t))) {
                return true;
              }
            }
            return false;
          });
          return (
            isVisibleCssColor(ps.backgroundColor) ||
            hasVisibleBgImage(ps.backgroundImage) ||
            hasPseudoBorder ||
            hasVisibleShadow(ps.boxShadow)
          );
        });
        const hasSelfPseudoPaint =
          isPaintedPseudo(getStyle(item.el, '::before')) ||
          isPaintedPseudo(getStyle(item.el, '::after'));
        if (!hasSelfPseudoPaint && item.el.children.length > 0 && item.el.children.length <= 6) {
          const childRects: BoxRect[] = [];
          let hasOpaqueInner = true;
          for (let ci = 0; ci < item.el.children.length; ci++) {
            const ch = item.el.children[ci] as Element;
            if (ch instanceof HTMLElement && ch.hidden) continue;
            const cs = getStyle(ch);
            if (cs.display === 'none' || cs.visibility === 'hidden' || Number.parseFloat(cs.opacity) < 0.05) {
              continue;
            }
            const cr = getRect(ch);
            if (cr.width < 2 || cr.height < 2) continue;
            if (cr.width > item.rect.width + 2 || cr.height > item.rect.height + 2) {
              hasOpaqueInner = false;
              break;
            }
            const l = round2(cr.left);
            const t = round2(cr.top);
            const r = round2(cr.right);
            const b = round2(cr.bottom);
            const w = round2(Math.max(0, r - l));
            const h = round2(Math.max(0, b - t));
            if (w >= 2 && h >= 2) {
              childRects.push({
                left: l,
                top: t,
                right: r,
                bottom: b,
                width: w,
                height: h,
                midX: round2(l + w / 2),
                midY: round2(t + h / 2),
              });
            }
          }
          if (hasOpaqueInner && childRects.length > 0) {
            textLineRects = childRects;
          }
        }
      }

      // W3-7: Apply trailing-action-slot & trailing-icon priors for dismissible notification pills hosting
      // an embedded sibling close button, and detect pure-SVG brand logo links inside `<header>`/`<nav>`.
      const embeddedInControlId = embeddedInControlIdByEl.get(item.el);
      if (hasEmbeddedCloseBtnSet.has(item.el)) {
        hasTrailingIcon = true;
        isLeftAlignedContent = true;
      }
      let isBrandLogo: boolean | undefined;
      if (
        item.el.tagName === 'A' &&
        (inNavContainer || inPageHeader || Boolean(getComposedClosest(item.el, 'header, nav, [role="banner"], [role="navigation"]'))) &&
        item.el.querySelector('svg') !== null
      ) {
        let hasVisibleHtmlText = false;
        const tw = document.createTreeWalker(item.el, NodeFilter.SHOW_TEXT);
        let tn = tw.nextNode();
        let scanned = 0;
        while (tn && scanned < 16) {
          if (tn.nodeValue && tn.nodeValue.trim().length > 0) {
            const pEl = tn.parentElement;
            if (pEl && !(pEl instanceof SVGElement) && !pEl.closest('svg') && !isTextNodeVisuallyHidden(tn, item.el)) {
              hasVisibleHtmlText = true;
              break;
            }
          }
          scanned++;
          tn = tw.nextNode();
        }
        if (!hasVisibleHtmlText) {
          isBrandLogo = true;
        }
      }

      const isActiveElement =
        item.kind === 'control' &&
        deepActiveEl !== null &&
        (item.el === deepActiveEl || isComposedDescendantOrSame(item.el, deepActiveEl))
          ? true
          : undefined;
      const isRtl = st.direction === 'rtl' ? true : undefined;
      const fixedOverlayGroupId = getFixedOverlayGroupId(item.el);
      const associatedControlId = associatedControlIdByEl.get(item.el);
      const compoundExemptIds = compoundExemptIdsByEl.get(item.el);

      // W4-6: Detect full-height docked workbench side panel items (with >= 8px inner edge padding)
      // and side-fixed/sticky vertical quick-access edge tabs.
      let inDockedSidePanel: boolean | undefined;
      let isSideFixedEdgeTab: boolean | undefined;
      const isFlushLeftEdge = item.rect.left >= 0 && item.rect.left <= 2;
      const isFlushRightEdge = vw - item.rect.right >= 0 && vw - item.rect.right <= 2;
      if (isFlushLeftEdge || isFlushRightEdge) {
        const innerEdgePad = isFlushLeftEdge
          ? Number.parseFloat(st.paddingLeft) || 0
          : Number.parseFloat(st.paddingRight) || 0;
        let hasSafeInnerEdgePad = innerEdgePad >= 8;
        if (!hasSafeInnerEdgePad && item.kind === 'control' && item.el.tagName !== 'INPUT') {
          try {
            const rng = document.createRange();
            rng.selectNodeContents(item.el);
            const tr = rng.getBoundingClientRect();
            if (tr.width >= 4 && tr.height >= 4) {
              const textDist = isFlushLeftEdge ? tr.left - item.rect.left : item.rect.right - tr.right;
              if (textDist >= 8) hasSafeInnerEdgePad = true;
            }
          } catch {
            // Ignore range errors
          }
        }
        if (hasSafeInnerEdgePad) {
          let curPane = getComposedParent(item.el);
          for (let pd = 0; curPane && curPane !== document.body && curPane !== document.documentElement && pd < 6; pd++) {
            const pr = getRect(curPane);
            const dockedSameSide = isFlushLeftEdge ? pr.left <= 2 : vw - pr.right <= 2;
            if (
              dockedSameSide &&
              pr.height >= vh * 0.55 &&
              pr.width <= Math.min(420, vw * 0.72) &&
              pr.width < vw - 80
            ) {
              const ps = getStyle(curPane);
              const isSemanticAside =
                curPane.tagName === 'ASIDE' || curPane.getAttribute('role') === 'complementary';
              const isFixedOrScrollPane =
                ps.position === 'fixed' ||
                ps.position === 'sticky' ||
                /(auto|scroll|hidden|clip)/.test(ps.overflowY);
              let hasSideBySideTallSibling = false;
              const paneParent = getComposedParent(curPane);
              if (paneParent && paneParent.children.length >= 2) {
                const lim = Math.min(paneParent.children.length, 8);
                for (let si = 0; si < lim; si++) {
                  const sib = paneParent.children[si] as HTMLElement;
                  if (sib === curPane || SKIP_TAGS.has(sib.tagName) || sib.hidden) continue;
                  const sr = getRect(sib);
                  const hOv = Math.min(pr.right, sr.right) - Math.max(pr.left, sr.left);
                  if (sr.height >= vh * 0.45 && sr.width >= 100 && hOv <= 8) {
                    hasSideBySideTallSibling = true;
                    break;
                  }
                }
              }
              if (isSemanticAside || hasSideBySideTallSibling || isFixedOrScrollPane) {
                inDockedSidePanel = true;
                break;
              }
            }
            curPane = getComposedParent(curPane);
          }
        }
        if (
          item.kind === 'control' &&
          item.subKind !== 'field' &&
          !inPageHeader &&
          item.rect.width <= 180 &&
          item.rect.height <= 120
        ) {
          let curFix: HTMLElement | null = item.el;
          for (let fd = 0; curFix && curFix !== document.body && curFix !== document.documentElement && fd <= 8; fd++) {
            if (curFix.matches('header, [role="banner"]')) break;
            const fs = getStyle(curFix);
            const fz = Number.parseInt(fs.zIndex, 10) || 0;
            const fr = getRect(curFix);
            const isElevatedSideDock =
              fs.position === 'absolute' &&
              fz >= 10 &&
              fr.width <= 180 &&
              (isFlushLeftEdge ? fr.left <= 2 : vw - fr.right <= 2);
            if (fs.position === 'fixed' || fs.position === 'sticky' || isElevatedSideDock) {
              isSideFixedEdgeTab = true;
              break;
            }
            curFix = getComposedParent(curFix);
          }
        }
      }

      // W4-7: Detect flush zero-gap horizontal Tab / segmented button groups with squared meeting seams,
      // and thick decorative bottom accent indicator bars (`border-bottom >= 3px`).
      let isFlushTabSegment: boolean | undefined;
      let bottomIndicatorPx: number | undefined;
      if (item.kind === 'control' && (item.subKind === 'button' || item.subKind === 'pill')) {
        const elRole = item.el.getAttribute('role');
        if (
          elRole === 'tab' ||
          Boolean(item.el.closest('[role="tablist"], [role="radiogroup"]'))
        ) {
          isFlushTabSegment = true;
        } else {
          const tlR = Number.parseFloat(st.borderTopLeftRadius) || 0;
          const trR = Number.parseFloat(st.borderTopRightRadius) || 0;
          const blR = Number.parseFloat(st.borderBottomLeftRadius) || 0;
          const brR = Number.parseFloat(st.borderBottomRightRadius) || 0;
          const leftSquared = tlR < 1 && blR < 1;
          const rightSquared = trR < 1 && brR < 1;
          if (leftSquared || rightSquared) {
            let touchCount = 0;
            let joinedOuterRounded = false;
            let hasActiveHint =
              item.el.hasAttribute('aria-pressed') ||
              item.el.hasAttribute('aria-selected') ||
              item.el.hasAttribute('aria-current');
            for (let pi = 0; pi < candidateElements.length; pi++) {
              const peer = candidateElements[pi];
              if (peer.el === item.el || peer.kind !== 'control') continue;
              if (peer.subKind !== 'button' && peer.subKind !== 'pill') continue;
              if (
                Math.abs(peer.rect.top - item.rect.top) > 2 ||
                Math.abs(peer.rect.height - item.rect.height) > 2
              ) {
                continue;
              }
              const gapRight = peer.rect.left - item.rect.right;
              const gapLeft = item.rect.left - peer.rect.right;
              // Require true 0px flush seam (`<= 0.5px`), preserving 1px crowded-button gaps as real defects.
              const touchesOnRight = rightSquared && gapRight >= -1.5 && gapRight <= 0.5;
              const touchesOnLeft = leftSquared && gapLeft >= -1.5 && gapLeft <= 0.5;
              if (!touchesOnRight && !touchesOnLeft) continue;
              const ps = getStyle(peer.el);
              const pTl = Number.parseFloat(ps.borderTopLeftRadius) || 0;
              const pTr = Number.parseFloat(ps.borderTopRightRadius) || 0;
              const pBl = Number.parseFloat(ps.borderBottomLeftRadius) || 0;
              const pBr = Number.parseFloat(ps.borderBottomRightRadius) || 0;
              const peerMeetingSquared = touchesOnRight ? pTl < 1 && pBl < 1 : pTr < 1 && pBr < 1;
              if (!peerMeetingSquared) continue;
              // Verify shared parent within 2 levels (e.g. `div > div > button` or `nav > button`)
              const p1 = getComposedParent(item.el);
              const p2 = getComposedParent(peer.el);
              const gp1 = p1 ? getComposedParent(p1) : null;
              const gp2 = p2 ? getComposedParent(p2) : null;
              if (p1 !== p2 && gp1 !== gp2 && p1 !== gp2 && gp1 !== p2) continue;
              touchCount++;
              if (
                (touchesOnRight && (tlR >= 2 || blR >= 2 || pTr >= 2 || pBr >= 2)) ||
                (touchesOnLeft && (trR >= 2 || brR >= 2 || pTl >= 2 || pBl >= 2))
              ) {
                joinedOuterRounded = true;
              }
              if (
                peer.el.hasAttribute('aria-pressed') ||
                peer.el.hasAttribute('aria-selected') ||
                peer.el.hasAttribute('aria-current')
              ) {
                hasActiveHint = true;
              }
            }
            // Flush tab bar (`>= 3` flush-touching items) OR joined rounded segmented toggle (`Standard | Expanded`)
            // OR explicit active-tab semantics on a 0px-flush pair
            if (touchCount >= 2 || joinedOuterRounded || (touchCount >= 1 && hasActiveHint)) {
              isFlushTabSegment = true;
            } else if (touchCount === 1 && leftSquared && rightSquared) {
              // End tab of a >= 3-item 0px-flush squared tab strip: verify a chain of >= 3 flush items
              const rowPeers = candidateElements
                .filter(
                  (peer) =>
                    peer.kind === 'control' &&
                    (peer.subKind === 'button' || peer.subKind === 'pill') &&
                    Math.abs(peer.rect.top - item.rect.top) <= 2 &&
                    Math.abs(peer.rect.height - item.rect.height) <= 2,
                )
                .sort((a, b) => a.rect.left - b.rect.left);
              if (rowPeers.length >= 3) {
                let flushLinks = 0;
                for (let ri = 1; ri < rowPeers.length; ri++) {
                  const g = rowPeers[ri].rect.left - rowPeers[ri - 1].rect.right;
                  if (g >= -1.5 && g <= 0.5) flushLinks++;
                }
                if (flushLinks >= 2) isFlushTabSegment = true;
              }
            }
          }
        }

        const bbw = Number.parseFloat(st.borderBottomWidth) || 0;
        const btw = Number.parseFloat(st.borderTopWidth) || 0;
        if (
          bbw >= 3 &&
          bbw <= 10 &&
          st.borderBottomStyle !== 'none' &&
          !isTransparentBg(st.borderBottomColor) &&
          bbw - btw >= 2
        ) {
          bottomIndicatorPx = round2(bbw);
        } else {
          // Also detect absolute ::after/::before or empty bottom child color indicator bar (3..8px tall)
          for (const pseudo of ['::after', '::before'] as const) {
            const ps = getStyle(item.el, pseudo);
            if (ps.content === 'none' || ps.content === 'normal') continue;
            const ph = Number.parseFloat(ps.height) || 0;
            const pw = Number.parseFloat(ps.width) || 0;
            if (
              ps.position === 'absolute' &&
              ph >= 3 &&
              ph <= 8 &&
              (pw >= item.rect.width * 0.65 || (ps.left === '0px' && ps.right === '0px')) &&
              ps.bottom === '0px' &&
              !isTransparentBg(ps.backgroundColor)
            ) {
              bottomIndicatorPx = round2(ph);
              break;
            }
          }
          if (bottomIndicatorPx === undefined && item.el.lastElementChild instanceof HTMLElement) {
            const lc = item.el.lastElementChild;
            const lcs = getStyle(lc);
            const lcr = getRect(lc);
            if (
              lcr.height >= 3 &&
              lcr.height <= 8 &&
              lcr.width >= item.rect.width * 0.65 &&
              Math.abs(lcr.bottom - item.rect.bottom) <= 2 &&
              (lc.textContent ?? '').trim().length === 0 &&
              !isTransparentBg(lcs.backgroundColor)
            ) {
              bottomIndicatorPx = round2(lcr.height);
            }
          }
        }
      }

      // W4-9: Detect star-rating badges (`>= 3` repeated compact SVGs, multi-star SVG, or `>= 3` star glyphs)
      // and semi-transparent controls overlaid directly on `<canvas>` / map / media backdrops.
      let isRatingBadge: boolean | undefined;
      if (item.kind === 'control' && (item.subKind === 'button' || item.subKind === 'pill')) {
        const starGlyphCount = ((item.el.textContent ?? '').match(/[★☆⭐✭✮✯✰]/g) ?? []).length;
        if (starGlyphCount >= 3) {
          isRatingBadge = true;
        } else {
          const svgs = Array.from(item.el.querySelectorAll('svg')).slice(0, 12);
          const compactSvgs: DOMRect[] = [];
          for (const svg of svgs) {
            const sr = getRect(svg);
            if (sr.width >= 6 && sr.width <= 28 && sr.height >= 6 && sr.height <= 28) {
              compactSvgs.push(sr);
            } else if (sr.height >= 8 && sr.height <= 28 && sr.width >= sr.height * 2.5) {
              const shapes = Array.from(svg.querySelectorAll('path, polygon, use'));
              if (shapes.length >= 3) {
                isRatingBadge = true;
                break;
              }
              // Single-path multi-star rating SVG (e.g. 5 star subpaths in one `<path d="m... m... m...">`)
              let subpathCount = 0;
              for (const sh of shapes) {
                const d = sh.getAttribute('d');
                if (d) {
                  const mCount = (d.match(/[Mm]/g) ?? []).length;
                  if (mCount > subpathCount) subpathCount = mCount;
                }
              }
              if (subpathCount >= 3) {
                isRatingBadge = true;
                break;
              }
            }
          }
          if (!isRatingBadge && compactSvgs.length >= 3) {
            let minW = Number.POSITIVE_INFINITY;
            let maxW = 0;
            let minH = Number.POSITIVE_INFINITY;
            let maxH = 0;
            let minT = Number.POSITIVE_INFINITY;
            let maxT = 0;
            for (const sr of compactSvgs) {
              if (sr.width < minW) minW = sr.width;
              if (sr.width > maxW) maxW = sr.width;
              if (sr.height < minH) minH = sr.height;
              if (sr.height > maxH) maxH = sr.height;
              if (sr.top < minT) minT = sr.top;
              if (sr.top > maxT) maxT = sr.top;
            }
            if (maxW - minW <= 3 && maxH - minH <= 3 && maxT - minT <= 4) {
              isRatingBadge = true;
            }
          }
        }
      }

      let isTranslucentOverMedia: boolean | undefined;
      if (
        item.kind === 'control' &&
        (item.subKind === 'button' || item.subKind === 'pill' || item.subKind === 'field') &&
        typeof document.elementsFromPoint === 'function'
      ) {
        const alpha = parseCssColorAlpha(st.backgroundColor);
        const selfOp = Number.parseFloat(st.opacity);
        const isSemiTransparent =
          alpha < 0.85 || (Number.isFinite(selfOp) && selfOp < 0.85);
        if (isSemiTransparent) {
          const hitX = Math.max(1, Math.min(vw - 1, item.rect.midX));
          const hitY = Math.max(1, Math.min(vh - 1, item.rect.midY));
          const hits = getHitElementsAt(hitX, hitY);
          let passedSelf = false;
          for (let hi = 0; hi < hits.length; hi++) {
            const h = hits[hi];
            if (isComposedDescendantOrSame(item.el, h)) {
              passedSelf = true;
              continue;
            }
            if (!passedSelf) continue;
            if (h === document.body || h === document.documentElement) break;
            const tagU = h.tagName.toUpperCase();
            if (tagU === 'CANVAS' || tagU === 'VIDEO') {
              isTranslucentOverMedia = true;
              break;
            }
            const hr = getRect(h);
            if (tagU === 'IMG' && hr.width >= 120 && hr.height >= 120) {
              isTranslucentOverMedia = true;
              break;
            }
            const hs = getStyle(h);
            if (hr.width >= 160 && hr.height >= 160 && hs.backgroundImage.includes('url(')) {
              isTranslucentOverMedia = true;
              break;
            }
            // Stop if an opaque solid ancestor sits between the translucent control and any background media
            const hbg = parseCssRgba(hs.backgroundColor);
            if (hbg && hbg[3] >= 0.85 && !hs.backgroundImage.includes('url(')) {
              break;
            }
          }
        }
      }

      let layoutParent = item.kind === 'control' ? getComposedParent(item.el) : null;
      for (let depth = 0; layoutParent && depth < 4; depth++) {
        const lpStyle = getStyle(layoutParent);
        if (lpStyle.display === 'contents') {
          layoutParent = getComposedParent(layoutParent);
          continue;
        }
        // Never climb past an out-of-flow absolute/fixed shell into an outer flex-wrap container.
        if (lpStyle.position === 'absolute' || lpStyle.position === 'fixed') {
          break;
        }
        // Climb single-control wrappers (e.g. `.ant-space-item` / `.ant-form-item`) to detect an
        // enclosing wrapping flex filter toolbar.
        if (
          depth < 3 &&
          !(lpStyle.display.endsWith('flex') && lpStyle.flexWrap !== 'nowrap') &&
          layoutParent.children.length <= 2 &&
          !isContentContainer(layoutParent) &&
          layoutParent !== rootScope &&
          layoutParent !== document.body
        ) {
          const lpr = getRect(layoutParent);
          if (lpr.width <= item.rect.width + 64 && lpr.height <= item.rect.height + 36) {
            layoutParent = getComposedParent(layoutParent);
            continue;
          }
        }
        break;
      }
      const layout = layoutParent && getStyle(layoutParent);
      // A row follows the inline axis. Direction and reverse change ordering only.
      let wrapAxis: VisualAtom['wrapAxis'];
      if (layout?.display.endsWith('flex') && layout.flexWrap !== 'nowrap' &&
          st.position !== 'absolute' && st.position !== 'fixed') {
        const verticalInline = /^(vertical|sideways)-/.test(layout.writingMode);
        wrapAxis = layout.flexDirection.startsWith('row') === verticalInline ? 'horizontal' : 'vertical';
      }
      // Measure the horizontal span occupied by preceding non-atom text/metadata siblings on the
      // same visual row (e.g. `[26k views] [158 likes] [Dislike]`) so `rails.ts` can exempt rows
      // whose preceding text actually varies in width while still flagging drift on uniform-width rows.
      let precedingFlowTextSpanPx: number | undefined;
      if (
        item.kind === 'control' &&
        (item.subKind === 'button' || item.subKind === 'pill') &&
        !inTableCell &&
        !inNavContainer &&
        !inPageHeader &&
        st.position !== 'absolute' &&
        st.position !== 'fixed'
      ) {
        let rowItem: HTMLElement = item.el;
        let rowContainer = rowItem.parentElement;
        if (
          rowContainer &&
          rowContainer.tagName === 'LI' &&
          rowContainer.parentElement &&
          rowContainer.children.length <= 2
        ) {
          rowItem = rowContainer;
          rowContainer = rowContainer.parentElement;
        }
        if (rowContainer && rowContainer !== rootScope && rowContainer !== document.body) {
          const rcs = getStyle(rowContainer);
          const isHorizRow =
            rcs.display === 'flex' ||
            rcs.display === 'inline-flex' ||
            rcs.display === 'block' ||
            rcs.display === 'inline-block';
          if (isHorizRow && rcs.flexDirection !== 'column' && rcs.flexDirection !== 'column-reverse') {
            const rcRect = getRect(rowContainer);
            let maxPrevRight = Number.NEGATIVE_INFINITY;
            let prevEl = rowItem.previousElementSibling;
            let checked = 0;
            while (prevEl && checked < 6) {
              checked++;
              if (prevEl instanceof HTMLElement && !SKIP_TAGS.has(prevEl.tagName) && !prevEl.hidden) {
                const ps = getStyle(prevEl);
                if (ps.display !== 'none' && ps.visibility !== 'hidden' && ps.position !== 'absolute' && ps.position !== 'fixed') {
                  const pr = getRect(prevEl);
                  const vOv = Math.min(pr.bottom, item.rect.bottom) - Math.max(pr.top, item.rect.top);
                  const minH = Math.min(pr.height, item.rect.height);
                  if (
                    minH > 0 &&
                    vOv >= minH * 0.45 &&
                    pr.right <= item.rect.left + 2 &&
                    pr.width >= 12 &&
                    prevEl.tagName !== 'LABEL' &&
                    !elToAtomId.has(prevEl) &&
                    prevEl.querySelector('button, input, select, textarea') === null &&
                    (prevEl.textContent ?? '').trim().length > 0
                  ) {
                    if (pr.right > maxPrevRight) maxPrevRight = pr.right;
                  }
                }
              }
              prevEl = prevEl.previousElementSibling;
            }
            if (Number.isFinite(maxPrevRight) && maxPrevRight > rcRect.left) {
              precedingFlowTextSpanPx = round2(maxPrevRight - rcRect.left);
            }
          }
        }
      }
      const clipsOverflow =
        item.kind === 'control' &&
        (st.overflowX === 'hidden' ||
          st.overflowX === 'clip' ||
          st.overflowY === 'hidden' ||
          st.overflowY === 'clip')
          ? true
          : undefined;
      const directParentEl = item.kind === 'card' ? getComposedParent(item.el) : null;
      const directParentId = directParentEl ? getDirectParentId(directParentEl) : undefined;
      let siblingContainerId: string | undefined;
      if (directParentEl) {
        // Climb single-child non-atom layout wrappers (e.g. `<li><article>`) so cards in a shared
        // list/feed keep sibling-gap comparisons while preserving exact `directParentId` for flush-join.
        let sibParent: HTMLElement | null = directParentEl;
        for (let depth = 0; sibParent && depth < 3; depth++) {
          if (
            sibParent === rootScope ||
            sibParent === document.body ||
            sibParent.children.length !== 1 ||
            elToAtomId.has(sibParent)
          ) {
            break;
          }
          const nextParent = getComposedParent(sibParent);
          if (!nextParent || nextParent === document.documentElement) break;
          sibParent = nextParent;
        }
        if (sibParent && sibParent !== directParentEl) {
          siblingContainerId = getDirectParentId(sibParent);
        }
      }
      // Record clipped visibleRect for optical controls partially clipped by a scroll/clip ancestor or viewport edge
      let visibleRect: BoxRect | undefined;
      if (
        item.kind === 'control' &&
        (item.subKind === 'field' || item.subKind === 'button' || item.subKind === 'pill')
      ) {
        const clipped = clipVisibleBox(item.el, true);
        if (
          typeof clipped !== 'boolean' &&
          (clipped.top > item.rect.top + 1 ||
            clipped.bottom < item.rect.bottom - 1 ||
            clipped.left > item.rect.left + 1 ||
            clipped.right < item.rect.right - 1)
        ) {
          visibleRect = clipped;
        }
      }
      const controlGroupId = item.kind === 'control' ? getControlGroupId(item.el) : undefined;
      const columnGroupId = item.kind === 'control' ? getColumnGroupId(item.el) : undefined;
      const formId =
        item.kind === 'control' || item.kind === 'heading' ? getFormId(item.el) : undefined;
      const opticalOccludedRatio = opticalOccludedRatioByEl.get(item.el);
      const resolvedLabel =
        item.inputBtnText && !item.el.getAttribute('aria-label')
          ? `${item.el.tagName.toLowerCase()} "${item.inputBtnText.slice(0, 28)}"`
          : buildLabel(item.el, item.buttonContent);

      return {
        id: `A-${idx + 1}`,
        kind: item.kind,
        subKind: item.subKind,
        tag: item.el.tagName.toLowerCase(),
        label: resolvedLabel,
        text: rawText || undefined,
        selector: buildSelector(item.el),
        testId: item.el.getAttribute('data-testid') ?? undefined,
        role: item.el.getAttribute('role')?.trim().toLowerCase() || undefined,
        regionId: getRegionId(item.el),
        ancestorAtomIds,
        inCardHeader: Boolean(getComposedClosest(item.el, DEFAULT_HEADER_SELECTOR)),
        inNavContainer: inNavContainer || undefined,
        navGroupId: item.kind === 'control' ? getDirectParentId(navGroup) : undefined,
        inAsideContainer: inAsideContainer || undefined,
        inPageHeader: inPageHeader || undefined,
        isFloatingTool,
        isEdgeHandle,
        clipsOverflow,
        isUnpaintedOverlay: isUnpaintedOverlay || undefined,
        isMainWorkspaceCanvas: isMainWorkspaceCanvas || undefined,
        floatingBadgeRects: item.floatingBadgeRects,
        isPillCandidate: item.isPillCandidate,
        isWrappedActionLink: item.isWrappedActionLink,
        hasDistinctSurface: item.hasDistinctSurface,
        borderRadiusPx: item.borderRadiusPx,
        topBorderRadiusPx: item.topBorderRadiusPx,
        bottomBorderRadiusPx: item.bottomBorderRadiusPx,
        directParentId,
        siblingContainerId,
        controlGroupId,
        wrapAxis,
        precedingFlowTextSpanPx,
        columnGroupId,
        formId,
        embeddedInFieldId,
        embeddedInControlId,
        associatedControlId,
        compoundExemptIds,
        isRtl,
        fixedOverlayGroupId,
        inDockedSidePanel,
        isSideFixedEdgeTab,
        isFlushTabSegment,
        bottomIndicatorPx,
        isRatingBadge,
        isTranslucentOverMedia,
        textLineRects,
        isGraphicControl: item.isGraphicControl,
        isBrandLogo,
        isActiveElement,
        opticalOccludedRatio,
        hasFlushTopMedia: hasFlushTopMedia || undefined,
        isFlushJoined: item.isFlushJoined,
        wrappedLineCount: checkWrap ? countTextLines(item.el, item.buttonContent) : undefined,
        fontSizePx: Number.isFinite(fontSizeNum) ? round2(fontSizeNum) : undefined,
        fontWeight: Number.isFinite(fontWeightNum) ? fontWeightNum : undefined,
        clippedFocusEdge: focusClip?.edge,
        clippedFocusContainerRect: focusClip?.containerRect,
        insideScrollWrapper: insideScrollWrapper || undefined,
        controlTag: item.controlTag,
        isPlaceholder,
        isDisabled,
        isLeftAlignedContent,
        isVerticalStackControl,
        inTableCell,
        isCircularControl: item.isCircularControl,
        inTableBodyCell,
        inStickyTableCell,
        tableCellId,
        isVerticallyStackedInCell,
        visualBelowGapPx,
        isRightAlignedText,
        isFlexStretched,
        hasLeadingIcon,
        hasTrailingIcon,
        iconTextHint: item.buttonContent?.iconTextHint,
        orientedQuad,
        textRightPx,
        contentBounds,
        rect: item.rect,
        ...(visibleRect ? { visibleRect } : {}),
      };
    });

    return atoms;
  });

  // Phase 5 — page signals use the bounded element index and independent text budgets.
  const collectPageSignals = local((sample: Sample, visibility: Visibility, atoms: VisualAtom[], rootScope: HTMLElement) => {
    const { select, signalNodes, traversable, noticeContent, parentNoticeScope, separatorRects } = sample;
    const { candidateElements, fixedOverlayRootSet, getFixedOverlayGroupId, getHitElementsAt } = visibility;
    // Collect read-only page-level DOM geometry signals (base page only)
    let pageMeta: PageDomMeta | undefined;
    if (!hasExplicitRoot) {
      const scrollW = document.documentElement.scrollWidth;
      const rawHorizOverflow = round2(Math.max(0, scrollW - vw));
      let horizontalOverflowPx: number | undefined;
      let horizontalOverflowSelector: string | undefined;
      let horizontalOverflowLabel: string | undefined;
      let horizontalOverflowRect: BoxRect | undefined;

      if (rawHorizOverflow > 1.5) {
        horizontalOverflowPx = rawHorizOverflow;
        let maxRight = vw + 1.5;
        const allEls = signalNodes;
        const scanCap = Math.min(allEls.length, 250);
        for (let i = 0; i < scanCap; i++) {
          const el = allEls[i];
          if (SKIP_TAGS.has(el.tagName)) continue;
          const s = getStyle(el);
          if (s.display === 'none' || s.visibility === 'hidden') continue;
          const r = getRect(el);
          if (r.width < 4 || r.height < 4) continue;
          if (r.right > maxRight && r.top < vh && r.bottom > 0) {
            maxRight = r.right;
            horizontalOverflowSelector = buildSelector(el);
            horizontalOverflowLabel = buildLabel(el);
            horizontalOverflowRect = toBoxRect(r);
          }
        }
      }

      // Table <th> vs first visible <td> column alignment (up to 4 tables × 12 cols)
      // Checks BOTH outer cell boxes (split-header / colgroup drift) AND same-alignment inner content edges (th vs td padding drift).
      const tableColumnDrifts: TableColumnDriftSignal[] = [];
      const tables = select<HTMLTableElement>('table', 6);
      const normAlign = local((align: string): 'left' | 'right' | 'center' => {
        if (align === 'right' || align === 'end') return 'right';
        if (align === 'center') return 'center';
        return 'left';
      });
      // Wider rows are ineligible for drift comparison. A thirteenth cell
      // suffices to distinguish them without copying unbounded HTMLCollections.
      const rowCells = local((row: Element) => {
        const cells: HTMLTableCellElement[] = [];
        let child = row.firstElementChild;
        for (let i = 0; child && i < 64 && cells.length < 13; i++, child = child.nextElementSibling) {
          if (child instanceof HTMLTableCellElement) cells.push(child);
        }
        return cells;
      });
      const findFirstVisibleDataRow = local((
        tbl: HTMLTableElement,
        headerRow: Element | null,
      ): Element | null => {
        const headerCells = headerRow ? rowCells(headerRow) : [];
        const tbodyRows = select('tbody > tr', 10, tbl);
        const candidates = tbodyRows.length > 0 ? tbodyRows : select('tr', 10, tbl);
        for (const row of candidates) {
          if (row === headerRow) continue;
          const rowEl = row as HTMLElement;
          if (rowEl.hidden || rowEl.getAttribute('aria-hidden') === 'true') continue;
          const rs = getStyle(rowEl);
          if (
            rs.display === 'none' ||
            rs.visibility === 'hidden' ||
            Number.parseFloat(rs.opacity) < 0.05
          ) {
            continue;
          }
          // W1.3: Skip 0px/tiny measure rows (e.g. ant-table-measure-row, virtual spacer rows)
          if (getRect(rowEl).height < 8) continue;
          const cells = rowCells(rowEl);
          if (cells.length === 0) continue;
          // Skip full-width empty/loading state colspan rows
          if (cells.length === 1 && cells[0].colSpan > 1) continue;
          if (headerCells.length > 0 && cells.length !== headerCells.length) continue;
          return rowEl;
        }
        return null;
      });

      const findHorizScrollAncestor = local((el: Element): Element | null => {
        let cur: Element | null = el;
        let depth = 0;
        while (cur && cur !== document.documentElement && depth < 6) {
          const cs = getStyle(cur);
          if (
            (cs.overflowX === 'auto' ||
              cs.overflowX === 'scroll' ||
              cs.overflowX === 'hidden' ||
              cs.overflowX === 'clip') &&
            cur.scrollWidth > cur.clientWidth + 2
          ) {
            return cur;
          }
          cur = cur.parentElement;
          depth++;
        }
        return null;
      });

      const isHorizStickyCell = local((st: CSSStyleDeclaration): boolean =>
        st.position === 'sticky' &&
        ((st.left !== 'auto' && Number.isFinite(Number.parseFloat(st.left))) ||
          (st.right !== 'auto' && Number.isFinite(Number.parseFloat(st.right)))));

      const compareTableRows = local((
        tbl: HTMLTableElement,
        headerRow: Element,
        bodyRow: Element,
      ) => {
        const ths = rowCells(headerRow);
        const tds = rowCells(bodyRow);
        if (ths.length === 0 || ths.length !== tds.length || ths.length > 12) return;
        if (ths.some((c) => c.colSpan > 1) || tds.some((c) => c.colSpan > 1)) return;

        const headerScrollEl = findHorizScrollAncestor(headerRow);
        const bodyScrollEl = findHorizScrollAncestor(bodyRow);
        const hasHorizScroll = Boolean(headerScrollEl || bodyScrollEl || findHorizScrollAncestor(tbl));
        const hasSeparateScrollContainers = headerScrollEl !== bodyScrollEl;
        const expectedScrollShift = hasSeparateScrollContainers
          ? (headerScrollEl?.scrollLeft ?? 0) - (bodyScrollEl?.scrollLeft ?? 0)
          : 0;
        const tblSel = buildSelector(tbl);
        const tblLabel = buildLabel(tbl);
        const pendingPaddingDrifts: Array<{
          readonly signal: TableColumnDriftSignal;
          readonly signedDelta: number;
        }> = [];
        for (let ci = 0; ci < ths.length; ci++) {
          const hr = getRect(ths[ci]);
          const cr = getRect(tds[ci]);
          // W1.3: Require both width >= 8 AND height >= 8
          if (hr.width < 8 || cr.width < 8 || hr.height < 8 || cr.height < 8) continue;
          // Both header and data cell must be visible within table scroll viewport
          if (
            !isVisibleWithinClippingAncestors(ths[ci]) ||
            !isVisibleWithinClippingAncestors(tds[ci])
          ) {
            continue;
          }
          const hs = getStyle(ths[ci]);
          const cs = getStyle(tds[ci]);
          const hHorizSticky = isHorizStickyCell(hs);
          const cHorizSticky = isHorizStickyCell(cs);
          // H3: Only exempt horizontally sticky columns (`position: sticky` with explicit `left`/`right !== 'auto'`)
          // or split header/body tables whose cell shift matches the exact `scrollLeft` delta (<= 2px).
          // Genuine split-header column misalignment (e.g. 41px shift on a 50px col) MUST still report!
          if (hHorizSticky !== cHorizSticky) continue;
          if (hasHorizScroll && hHorizSticky && cHorizSticky) continue;
          if (
            hasSeparateScrollContainers &&
            Math.abs(expectedScrollShift) > 0.5 &&
            Math.abs((cr.left - hr.left) - expectedScrollShift) <= 2
          ) {
            continue;
          }

          const leftDeltaPx = round2(cr.left - hr.left);
          const rightDeltaPx = round2(cr.right - hr.right);
          const boxMaxDelta = Math.max(Math.abs(leftDeltaPx), Math.abs(rightDeltaPx));
          const headerLabel =
            (ths[ci].textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 24) || `col-${ci + 1}`;

          if (boxMaxDelta >= 2) {
            // Real border-box column misalignment (split header / colgroup / sticky drift) always reports.
            tableColumnDrifts.push({
              tableSelector: tblSel,
              tableLabel: tblLabel,
              columnIndex: ci,
              headerLabel,
              headerRect: toBoxRect(hr),
              cellRect: toBoxRect(cr),
              leftDeltaPx,
              rightDeltaPx,
            });
            continue;
          }

          // W4-4: When border-boxes align (`<= 1.5px`), skip cells containing `<svg>`/`<canvas>` sparkline charts
          // and defer inner-padding checks so uniform table-wide `th` vs `td` padding offsets are filtered out
          // while preserving genuine single-column padding anomalies.
          if (Math.abs(leftDeltaPx) <= 1.5 && Math.abs(rightDeltaPx) <= 1.5) {
            if (tds[ci].querySelector('svg, canvas') !== null) continue;
            const hAlign = normAlign(hs.textAlign);
            const cAlign = normAlign(cs.textAlign);
            if (hAlign === cAlign && hAlign === 'left') {
              const hPadL = (Number.parseFloat(hs.paddingLeft) || 0) + (Number.parseFloat(hs.borderLeftWidth) || 0);
              const cPadL = (Number.parseFloat(cs.paddingLeft) || 0) + (Number.parseFloat(cs.borderLeftWidth) || 0);
              const innerLeftDelta = round2((cr.left + cPadL) - (hr.left + hPadL));
              if (Math.abs(innerLeftDelta) >= 3) {
                pendingPaddingDrifts.push({
                  signedDelta: innerLeftDelta,
                  signal: {
                    tableSelector: tblSel,
                    tableLabel: tblLabel,
                    columnIndex: ci,
                    headerLabel,
                    headerRect: toBoxRect(hr),
                    cellRect: toBoxRect(cr),
                    leftDeltaPx: innerLeftDelta,
                    rightDeltaPx: 0,
                  },
                });
              }
            } else if (hAlign === cAlign && hAlign === 'right') {
              const hPadR = (Number.parseFloat(hs.paddingRight) || 0) + (Number.parseFloat(hs.borderRightWidth) || 0);
              const cPadR = (Number.parseFloat(cs.paddingRight) || 0) + (Number.parseFloat(cs.borderRightWidth) || 0);
              const innerRightDelta = round2((cr.right - cPadR) - (hr.right - hPadR));
              if (Math.abs(innerRightDelta) >= 3) {
                pendingPaddingDrifts.push({
                  signedDelta: innerRightDelta,
                  signal: {
                    tableSelector: tblSel,
                    tableLabel: tblLabel,
                    columnIndex: ci,
                    headerLabel,
                    headerRect: toBoxRect(hr),
                    cellRect: toBoxRect(cr),
                    leftDeltaPx: 0,
                    rightDeltaPx: innerRightDelta,
                  },
                });
              }
            }
          }
        }

        if (pendingPaddingDrifts.length > 0) {
          for (let pi = 0; pi < pendingPaddingDrifts.length; pi++) {
            const item = pendingPaddingDrifts[pi];
            let matchingCols = 0;
            for (let pj = 0; pj < pendingPaddingDrifts.length; pj++) {
              if (Math.abs(pendingPaddingDrifts[pj].signedDelta - item.signedDelta) <= 1) {
                matchingCols++;
              }
            }
            // Uniform table-wide constant padding offset across >= 2 columns is intentional styling, not column drift
            if (matchingCols >= 2) continue;
            tableColumnDrifts.push(item.signal);
          }
        }
      });

      for (let ti = 0; ti < tables.length; ti++) {
        const tbl = tables[ti];
        const tr = getRect(tbl);
        if (tr.width < 120 || tr.height < 24 || !isVisibleWithinClippingAncestors(tbl)) continue;
        const headerRow = select('thead tr', 1, tbl)[0] ?? select('tr', 1, tbl)[0] ?? null;
        const bodyRow = findFirstVisibleDataRow(tbl, headerRow);
        if (headerRow && bodyRow && headerRow !== bodyRow) {
          compareTableRows(tbl, headerRow, bodyRow);
        } else if (headerRow && !bodyRow && ti + 1 < tables.length) {
          // Split-header pattern: separate header-only <table> directly above body-only <table>
          const nextTbl = tables[ti + 1];
          const nextRect = getRect(nextTbl);
          const nextBodyRow = findFirstVisibleDataRow(nextTbl, null);
          if (
            nextBodyRow &&
            !select('thead tr', 1, nextTbl).length &&
            nextRect.top >= tr.bottom - 2 &&
            nextRect.top <= tr.bottom + 8 &&
            isVisibleWithinClippingAncestors(nextTbl)
          ) {
            compareTableRows(nextTbl, headerRow, nextBodyRow);
          }
        }
      }

      // Visible <img> broken / aspect-ratio distortion check (up to 40 images)
      // W3-7: Verify style/ancestor opacity, real viewport intersection, non-lazy offscreen guard,
      // and top-layer opaque occlusion before flagging `0×0` broken images (eliminates phantom broken
      // hero/carousel fallback images while preserving real distortion & visible broken images).
      const distortedImages: DistortedImageSignal[] = [];
      const imgs = select<HTMLImageElement>('img', 40);
      for (const imgEl of imgs) {
        if (imgEl.hidden || imgEl.getAttribute('aria-hidden') === 'true') continue;
        let imgHiddenByStyle = false;
        let curImgAnc: HTMLElement | null = imgEl;
        for (let d = 0; curImgAnc && curImgAnc !== document.documentElement && d < 6; d++) {
          if (curImgAnc.hidden) {
            imgHiddenByStyle = true;
            break;
          }
          const cs = getStyle(curImgAnc);
          if (cs.display === 'none' || (curImgAnc === imgEl && cs.visibility === 'hidden') || Number.parseFloat(cs.opacity) < minVisibleOpacity) {
            imgHiddenByStyle = true;
            break;
          }
          curImgAnc = getComposedParent(curImgAnc);
        }
        if (imgHiddenByStyle) continue;
        const ir = getRect(imgEl);
        if (ir.width < 20 || ir.height < 20 || !isVisibleWithinClippingAncestors(imgEl)) continue;
        const isBroken = imgEl.complete && imgEl.naturalWidth === 0;
        if (isBroken) {
          const rawImgSrc = (imgEl.currentSrc || imgEl.getAttribute('src') || '').trim();
          if (!rawImgSrc) continue;
          const visL = Math.max(0, ir.left);
          const visT = Math.max(0, ir.top);
          const visR = Math.min(vw, ir.right);
          const visB = Math.min(vh, ir.bottom);
          const visW = visR - visL;
          const visH = visB - visT;
          if (visW < 8 || visH < 8) continue;
          const imgMidX = ir.left + ir.width / 2;
          const imgMidY = ir.top + ir.height / 2;
          if (
            imgEl.loading === 'lazy' &&
            (visW < 24 || visH < 24 || imgMidX < 0 || imgMidX > vw || imgMidY < 0 || imgMidY > vh)
          ) {
            continue;
          }
          // Check if an opaque loaded image / video / canvas / surface completely occludes this 0x0 <img>
          if (typeof document.elementsFromPoint === 'function') {
            const isPointCoveredByOpaque = local((px: number, py: number): boolean => {
              const hits = getHitElementsAt(px, py);
              for (let hi = 0; hi < hits.length; hi++) {
                const h = hits[hi];
                if (isComposedDescendantOrSame(imgEl, h) || isComposedDescendantOrSame(h, imgEl)) {
                  return false;
                }
                const hs = getStyle(h);
                if (hs.display === 'none' || hs.visibility === 'hidden' || Number.parseFloat(hs.opacity) < 0.85) {
                  continue;
                }
                if (h.tagName === 'IMG' && (h as HTMLImageElement).naturalWidth > 0) return true;
                if (h.tagName === 'VIDEO' || h.tagName === 'CANVAS') return true;
                const bg = parseCssRgba(hs.backgroundColor);
                if ((bg && bg[3] >= 0.85) || hs.backgroundImage.includes('url(')) return true;
              }
              return false;
            });
            const cx = Math.max(1, Math.min(vw - 1, (visL + visR) / 2));
            const cy = Math.max(1, Math.min(vh - 1, (visT + visB) / 2));
            const dx = Math.min(16, visW * 0.25);
            if (
              isPointCoveredByOpaque(cx, cy) &&
              isPointCoveredByOpaque(Math.max(1, Math.min(vw - 1, visL + dx)), cy) &&
              isPointCoveredByOpaque(Math.max(1, Math.min(vw - 1, visR - dx)), cy)
            ) {
              continue;
            }
          }
          distortedImages.push({
            selector: buildSelector(imgEl),
            label: buildLabel(imgEl),
            rect: toBoxRect(ir),
            naturalWidth: 0,
            naturalHeight: 0,
            renderedWidth: round2(ir.width),
            renderedHeight: round2(ir.height),
            broken: true,
            aspectRatioFactor: 0,
          });
          continue;
        }
        if (imgEl.naturalWidth > 0 && imgEl.naturalHeight > 0) {
          const is = getStyle(imgEl);
          const fit = is.objectFit;
          // object-fit: cover / contain / scale-down / none preserve aspect ratio
          if (fit === 'cover' || fit === 'contain' || fit === 'scale-down' || fit === 'none') {
            continue;
          }
          // W2-F5: SVG <img> defaults to preserveAspectRatio="xMidYMid meet" (letterboxes cleanly
          // inside a square/differently proportioned box without stretching distortion).
          const imgSrc = (imgEl.currentSrc || imgEl.src || '').trim().toLowerCase();
          const imgPath = imgSrc.split(/[?#]/, 1)[0];
          if (imgSrc.startsWith('data:image/svg+xml') || imgPath.endsWith('.svg')) {
            continue;
          }
          const natRatio = imgEl.naturalWidth / imgEl.naturalHeight;
          const renRatio = ir.width / ir.height;
          const factor = round2(Math.max(natRatio / renRatio, renRatio / natRatio));
          if (factor >= 1.18) {
            distortedImages.push({
              selector: buildSelector(imgEl),
              label: buildLabel(imgEl),
              rect: toBoxRect(ir),
              naturalWidth: imgEl.naturalWidth,
              naturalHeight: imgEl.naturalHeight,
              renderedWidth: round2(ir.width),
              renderedHeight: round2(ir.height),
              broken: false,
              aspectRatioFactor: factor,
            });
          }
        }
      }

      // Detect docked full-height left/right sidebar (`<aside>`/`<nav>`) so whole-viewport L/R margin
      // symmetry is not falsely enforced on asymmetric sidebar + main-content app shells.
      let hasDockedSidebar = false;
      const sidebarCandidates = select('aside, nav[aria-label], [role="navigation"]', 12);
      for (const sb of sidebarCandidates) {
        if (sb.hidden || sb.getAttribute('aria-hidden') === 'true') continue;
        const ss = getStyle(sb);
        if (ss.display === 'none' || ss.visibility === 'hidden' || Number.parseFloat(ss.opacity) < 0.05) continue;
        const sr = getRect(sb);
        if (
          sr.height >= vh * 0.6 &&
          sr.width >= 140 &&
          sr.width <= vw * 0.35 &&
          (sr.left <= 4 || sr.right >= vw - 4)
        ) {
          hasDockedSidebar = true;
          break;
        }
      }

      // 2D Ray-Casting Occlusion Probe (`document.elementsFromPoint`):
      // Detects visible controls/headings covered by a `position: sticky` or `position: fixed` bar.
      const occludedControls: OccludedControlSignal[] = [];
      const stickyFixedBars: Array<{ el: HTMLElement; rect: DOMRect; reason: 'sticky-header' | 'fixed-overlay' }> = [];
      const barCandidates = select('header, nav, [role="banner"], body > div, main > div', 40);
      for (const bc of barCandidates) {
        if (stickyFixedBars.length >= 6) break;
        if (bc.hidden || bc.getAttribute('aria-hidden') === 'true') continue;
        if (bc.matches(OVERLAY_PRUNE_SELECTOR)) continue;
        // W4-2: Do not treat isolated non-dialog fixed Cookie/Consent banners or fullscreen onboarding
        // overlays as sticky-header occluders of underlying base-page controls.
        if (fixedOverlayRootSet.has(bc) || getFixedOverlayGroupId(bc) !== undefined) continue;
        const bs = getStyle(bc);
        if (bs.position !== 'sticky' && bs.position !== 'fixed') continue;
        if (bs.display === 'none' || bs.visibility === 'hidden' || bs.pointerEvents === 'none') continue;
        if (Number.parseFloat(bs.opacity) < 0.2 || isTransparentBg(bs.backgroundColor)) continue;
        const br = getRect(bc);
        if (br.width < vw * 0.3 || br.height < 24 || br.height > vh * 0.25) continue;
        if (br.bottom <= 0 || br.top >= vh) continue;
        stickyFixedBars.push({
          el: bc,
          rect: br,
          reason: bs.position === 'sticky' ? 'sticky-header' : 'fixed-overlay',
        });
      }

      if (stickyFixedBars.length > 0 && typeof document.elementsFromPoint === 'function') {
        let probed = 0;
        for (let i = 0; i < candidateElements.length && probed < 30 && occludedControls.length < 12; i++) {
          const cand = candidateElements[i];
          if (cand.kind !== 'control' && cand.kind !== 'heading') continue;
          // W4-8: For headings (e.g. VuePress `#hash` anchor headings with large transparent `padding-top`
          // and negative `margin-top`), compare occlusion against the actual rendered `textLineRects` union
          // instead of the transparent border-box.
          let r = cand.rect;
          const candAtomLines = cand.kind === 'heading' ? atoms[i]?.textLineRects : undefined;
          if (candAtomLines && candAtomLines.length > 0) {
            let tL = Number.POSITIVE_INFINITY;
            let tT = Number.POSITIVE_INFINITY;
            let tR = Number.NEGATIVE_INFINITY;
            let tB = Number.NEGATIVE_INFINITY;
            for (let li = 0; li < candAtomLines.length; li++) {
              const ln = candAtomLines[li];
              if (ln.left < tL) tL = ln.left;
              if (ln.top < tT) tT = ln.top;
              if (ln.right > tR) tR = ln.right;
              if (ln.bottom > tB) tB = ln.bottom;
            }
            if (tR > tL && tB > tT) {
              const w = round2(tR - tL);
              const h = round2(tB - tT);
              r = {
                left: round2(tL),
                top: round2(tT),
                right: round2(tR),
                bottom: round2(tB),
                width: w,
                height: h,
                midX: round2(tL + w / 2),
                midY: round2(tT + h / 2),
              };
            }
          }
          for (const bar of stickyFixedBars) {
            if (isComposedDescendantOrSame(bar.el, cand.el) || isComposedDescendantOrSame(cand.el, bar.el)) continue;
            const ox = Math.min(r.right, bar.rect.right) - Math.max(r.left, bar.rect.left);
            const oy = Math.min(r.bottom, bar.rect.bottom) - Math.max(r.top, bar.rect.top);
            if (ox < 4 || oy < 4) continue;
            probed++;
            const interL = Math.max(r.left, bar.rect.left);
            const interT = Math.max(r.top, bar.rect.top);
            const interR = Math.min(r.right, bar.rect.right);
            const interB = Math.min(r.bottom, bar.rect.bottom);
            const hitX = Math.max(1, Math.min(vw - 1, (interL + interR) / 2));
            const hitY = Math.max(1, Math.min(vh - 1, (interT + interB) / 2));
            const hits = getHitElementsAt(hitX, hitY);
            if (hits.length > 0) {
              const topHit = hits[0];
              if (
                isComposedDescendantOrSame(bar.el, topHit) &&
                !isComposedDescendantOrSame(cand.el, topHit)
              ) {
                occludedControls.push({
                  occluderSelector: buildSelector(bar.el),
                  occluderLabel: buildLabel(bar.el),
                  occluderRect: toBoxRect(bar.rect),
                  occludedSelector: buildSelector(cand.el),
                  occludedLabel: buildLabel(cand.el),
                  occludedRect: r,
                  overlapRect: {
                    left: round2(interL),
                    top: round2(interT),
                    right: round2(interR),
                    bottom: round2(interB),
                    width: round2(ox),
                    height: round2(oy),
                    midX: round2((interL + interR) / 2),
                    midY: round2((interT + interB) / 2),
                  },
                  overlapDepthPx: round2(Math.min(ox, oy)),
                  reason: bar.reason,
                });
              }
            }
            break;
          }
        }
      }

      if (
        horizontalOverflowPx !== undefined ||
        hasDockedSidebar ||
        tableColumnDrifts.length > 0 ||
        distortedImages.length > 0 ||
        occludedControls.length > 0
      ) {
        pageMeta = {
          horizontalOverflowPx,
          horizontalOverflowSelector,
          horizontalOverflowLabel,
          horizontalOverflowRect,
          hasDockedSidebar: hasDockedSidebar || undefined,
          tableColumnDrifts: tableColumnDrifts.length > 0 ? tableColumnDrifts : undefined,
          distortedImages: distortedImages.length > 0 ? distortedImages : undefined,
          occludedControls: occludedControls.length > 0 ? occludedControls : undefined,
        };
      }
    }

    // Container text protrusion, table/list row protrusion, and silent hard-clipping (applies to BOTH base page & overlays)
    const containerOverflows: ContainerOverflowSignal[] = [];
    const MAX_CONTAINER_OVERFLOWS = 40;
    const seenOvPair = new Set<string>();

    const hasScrollableAncestorBetween = local((
      el: HTMLElement,
      stopAt: HTMLElement,
      axis: 'x' | 'y',
    ): boolean => {
      let cur = el.parentElement;
      while (cur && cur !== stopAt && cur !== document.documentElement) {
        const s = getStyle(cur);
        const ov = axis === 'x' ? s.overflowX : s.overflowY;
        if (ov === 'auto' || ov === 'scroll' || ov === 'hidden' || ov === 'clip') {
          return true;
        }
        cur = cur.parentElement;
      }
      return false;
    });

    const findEnclosingContainer = local((el: HTMLElement): HTMLElement | null => {
      let cur = el.parentElement;
      while (cur && cur !== rootScope && cur !== document.documentElement) {
        if (isContentContainer(cur)) return cur;
        cur = cur.parentElement;
      }
      return isContentContainer(rootScope) ? rootScope : null;
    });

    const recordOverflow = local((sig: ContainerOverflowSignal) => {
      if (containerOverflows.length >= MAX_CONTAINER_OVERFLOWS) return;
      const key = `${sig.kind}|${sig.containerSelector}|${sig.offenderSelector}|${sig.direction}`;
      if (seenOvPair.has(key)) return;
      seenOvPair.add(key);
      containerOverflows.push(sig);
    });

    // Probe A: Table / grid row protrusion past <table> or enclosing non-scrolling container
    const reportedTableRight = new WeakMap<Element, number>();
    const ovTables = select('table, [role="grid"]', 4);
    for (const tbl of ovTables) {
      if (containerOverflows.length >= MAX_CONTAINER_OVERFLOWS) break;
      if (!isVisibleWithinClippingAncestors(tbl)) continue;
      const tblRect = getRect(tbl);
      if (tblRect.width < 80 || tblRect.height < 24) continue;
      const tblStyle = getStyle(tbl);
      const tblSel = buildSelector(tbl);
      const tblLabel = buildLabel(tbl);

      const container = findEnclosingContainer(tbl);
      const scrollBlockedX = container
        ? hasScrollableAncestorBetween(tbl, container, 'x') ||
          getStyle(container).overflowX === 'auto' ||
          getStyle(container).overflowX === 'scroll'
        : true;
      const bounds = container && !scrollBlockedX ? getRect(container) : null;
      const containerSelector = container && bounds ? buildSelector(container) : '';
      const containerLabel = container && bounds ? buildLabel(container) : '';

      // Check if table itself extends beyond non-scrolling container
      if (container && bounds) {
        const tblOverflow = round2(tblRect.right - bounds.right);
        if (tblOverflow > 2.5) {
          if (pageNotices.has(container)) reportedTableRight.set(tbl, round2(tblRect.right));
          recordOverflow({
            kind: 'row-protrusion',
            containerSelector,
            containerLabel,
            containerRect: toBoxRect(bounds),
            offenderSelector: tblSel,
            offenderLabel: tblLabel,
            offenderRect: toBoxRect(tblRect),
            direction: 'right',
            overflowPx: tblOverflow,
          });
        }
      }

      const rows = select('tr, [role="row"]', maxRowsPerTable, tbl);
      for (const row of rows) {
        if (containerOverflows.length >= MAX_CONTAINER_OVERFLOWS) break;
        const rr = getRect(row);
        if (rr.width < 10 || rr.height < 10) continue;
        if (tblStyle.overflowX !== 'auto' && tblStyle.overflowX !== 'scroll') {
          const rowOverTbl = round2(rr.right - tblRect.right);
          if (rowOverTbl > 2.5) {
            recordOverflow({
              kind: 'row-protrusion',
              containerSelector: tblSel,
              containerLabel: tblLabel,
              containerRect: toBoxRect(tblRect),
              offenderSelector: buildSelector(row),
              offenderLabel: buildLabel(row),
              offenderRect: toBoxRect(rr),
              direction: 'right',
              overflowPx: rowOverTbl,
            });
          }
        }
        if (container && bounds) {
          const rowOverflow = round2(rr.right - bounds.right);
          if (rowOverflow > 2.5 && tblRect.right <= bounds.right + 2.5) {
            recordOverflow({
              kind: 'row-protrusion',
              containerSelector,
              containerLabel,
              containerRect: toBoxRect(bounds),
              offenderSelector: buildSelector(row),
              offenderLabel: buildLabel(row),
              offenderRect: toBoxRect(rr),
              direction: 'right',
              overflowPx: rowOverflow,
            });
          }
        }
      }
    }

    // Measure the classified visual controls, including composite field shells.
    // A control's own overflow only clips its descendants, not its border box.
    if (pageNotices.size) {
      for (const { kind, el, rect } of candidateElements) {
        if (kind !== 'control') continue;
        const scope = parentNoticeScope(el);
        if (!scope) continue;
        const { controls } = scope.edges;
        if (scope.exposeX) {
          controls.left = Math.min(controls.left, rect.left);
          // Probe A already reports a control flush with a protruding table edge.
          const table = el.closest('table, [role="grid"]');
          if (!table || reportedTableRight.get(table) !== rect.right) {
            controls.right = Math.max(controls.right, rect.right);
          }
        }
        if (scope.exposeY) {
          controls.top = Math.min(controls.top, rect.top);
          controls.bottom = Math.max(controls.bottom, rect.bottom);
        }
      }
    }

    // Probe B: Plain text nodes visibly protruding outside a content container, section, or table cell
    const textBoxes: HTMLElement[] = [];
    const textBoxSet = new Set<HTMLElement>();
    const addTextBox = local((el: HTMLElement) => {
      if (textBoxes.length >= 90 || textBoxSet.has(el)) return;
      if (!isVisibleWithinClippingAncestors(el)) return;
      textBoxSet.add(el);
      textBoxes.push(el);
    });
    for (const containers of [pageNotices, detectedCardSet]) {
      for (const box of containers) {
        if (textBoxes.length >= 30) break;
        addTextBox(box);
      }
    }
    const semanticBlocks = select(
      '[data-slot="card"], article, section, [role="region"], .ant-card, .MuiCard-root, .el-card', 30,
    );
    for (const blk of semanticBlocks) {
      if (textBoxes.length >= 50) break;
      const br = getRect(blk);
      if (br.width >= 80 && br.height >= 24 && br.width < vw * 0.96) {
        addTextBox(blk);
      }
    }
    for (const tbl of ovTables) {
      const cells = select('td, th, [role="cell"], [role="columnheader"]', 24, tbl);
      for (const cell of cells) {
        addTextBox(cell);
      }
    }

    // Limit filter invocations as well as measured text. A text-only walker would
    // descend through every display:none subtree before yielding the next node.
    const boundedText = local((box: HTMLElement, limit: number) => {
      let visited = 0;
      const walker = document.createTreeWalker(box, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
        acceptNode(node) {
          if (++visited > limit) return NodeFilter.FILTER_ACCEPT;
          if (node.nodeType === Node.TEXT_NODE) return NodeFilter.FILTER_ACCEPT;
          return traversable.has(node as Element) ? NodeFilter.FILTER_SKIP : NodeFilter.FILTER_REJECT;
        },
      });
      return () => {
        const node = walker.nextNode();
        return visited > limit ? null : node;
      };
    });
    let totalTextNodesScanned = 0;
    for (const box of textBoxes) {
      if (containerOverflows.length >= MAX_CONTAINER_OVERFLOWS || totalTextNodesScanned >= 180) break;
      const bs = getStyle(box);
      const checkRight = bs.overflowX === 'visible';
      const checkBottom = bs.overflowY === 'visible';
      if (!checkRight && !checkBottom) continue;

      const br = getRect(box);
      if (br.width < 24 || br.height < 14) continue;
      const boxSel = buildSelector(box);
      const boxLabel = buildLabel(box);
      const boxRect = toBoxRect(br);

      const nextText = boundedText(box, 256);
      let tNode = nextText();
      let perBoxScanned = 0;
      const range = document.createRange();

      while (tNode && perBoxScanned < 32 && totalTextNodesScanned < 180) {
        const val = tNode.nodeValue?.trim() ?? '';
        if (val.length >= 2) {
          perBoxScanned++;
          totalTextNodesScanned++;
          const parentEl = tNode.parentElement;
          if (
            parentEl &&
            !SKIP_TAGS.has(parentEl.tagName) &&
            !isHiddenOrInCollapsedAncestor(parentEl) &&
            isVisibleWithinClippingAncestors(parentEl)
          ) {
            const ps = getStyle(parentEl);
            if (ps.display !== 'none' && ps.visibility !== 'hidden') {
              // Out-of-flow positioned descendants (e.g. absolute onboarding tooltips/hints hanging below
              // an overflow:visible toolbar) are deliberately positioned outside their positioning context,
              // not overflowing flow text.
              let isOutOfFlowInsideBox = false;
              let posAnc: HTMLElement | null = parentEl;
              for (let pd = 0; posAnc && posAnc !== box && pd < 8; pd++, posAnc = posAnc.parentElement) {
                const pas = getStyle(posAnc);
                if (pas.position === 'absolute' || pas.position === 'fixed') {
                  isOutOfFlowInsideBox = true;
                  break;
                }
              }
              if (isOutOfFlowInsideBox) {
                tNode = nextText();
                continue;
              }
              try {
                range.selectNodeContents(tNode);
                const tr = range.getBoundingClientRect();
                if (tr.width >= 4 && tr.height >= 4) {
                  const overR = round2(tr.right - br.right);
                  const overB = round2(tr.bottom - br.bottom);
                  if (checkRight && overR > 2.5 && !hasScrollableAncestorBetween(parentEl, box, 'x')) {
                    // Also check parentEl itself doesn't clip/scroll its own text
                    if (ps.overflowX === 'visible') {
                      recordOverflow({
                        kind: 'text-protrusion',
                        containerSelector: boxSel,
                        containerLabel: boxLabel,
                        containerRect: boxRect,
                        offenderSelector: buildSelector(parentEl),
                        offenderLabel: buildLabel(parentEl),
                        offenderRect: toBoxRect(tr),
                        direction: 'right',
                        overflowPx: overR,
                      });
                    }
                  } else if (checkBottom && overB > 3 && !hasScrollableAncestorBetween(parentEl, box, 'y')) {
                    if (ps.overflowY === 'visible') {
                      recordOverflow({
                        kind: 'text-protrusion',
                        containerSelector: boxSel,
                        containerLabel: boxLabel,
                        containerRect: boxRect,
                        offenderSelector: buildSelector(parentEl),
                        offenderLabel: buildLabel(parentEl),
                        offenderRect: toBoxRect(tr),
                        direction: 'bottom',
                        overflowPx: overB,
                      });
                    }
                  }
                }
              } catch {
                // Ignore range errors on detached/special text nodes
              }
            }
          }
        }
        tNode = nextText();
      }
    }

    // Probe C: Silent hard-clipping (`overflow: hidden|clip` WITHOUT `text-overflow: ellipsis` or `-webkit-line-clamp`)
    let clipScanned = 0;
    for (const el of signalNodes) {
      if (containerOverflows.length >= MAX_CONTAINER_OVERFLOWS || clipScanned >= 120) break;
      // Use only already-cached CSS to shortlist clipping boxes. Thousands of
      // ordinary spans must not starve a real clipped label further down the page.
      const s = styleCache.get(el)!;
      const clipsX = s.overflowX === 'hidden' || s.overflowX === 'clip';
      const clipsY = s.overflowY === 'hidden' || s.overflowY === 'clip';
      if (!clipsX && !clipsY) continue;
      if (!el.matches('td, th, [role="cell"], [role="columnheader"], p, span, div, section[role="region"], li, a, h1, h2, h3')) continue;
      if (el.tagName === 'SECTION' && !pageNotices.has(el)) continue;
      if (SKIP_TAGS.has(el.tagName)) continue;
      if (el.getAttribute('role') === 'list' || el.getAttribute('role') === 'listbox') continue;
      const r = getRect(el);
      // Exempt sr-only / collapsed / tiny decorative boxes
      if (r.width < 24 || r.height < 16) continue;
      // W2-F2c: In viewport-only mode, require actual intersection with the real viewport [0, vw] x [0, vh]
      // so below-the-fold overscan nodes do not leak uncroppable (`crop: null`) silent-clip findings.
      if (viewportOnly && (r.bottom <= 0 || r.top >= vh || r.right <= 0 || r.left >= vw)) continue;
      // Only inspect leaf text elements, table cells, or content containers (avoid virtual-list/carousel wrappers)
      const isCell = el.tagName === 'TD' || el.tagName === 'TH' || el.getAttribute('role') === 'cell';
      const isNotice = pageNotices.has(el);
      if (!isNotice) {
        const isCard = detectedCardSet.has(el);
        const isLeafText =
          el.children.length === 0 ||
          (el.children.length <= 3 && !el.querySelector('div, section, article, table, ul, ol, button, input'));
        if (!isCell && !isCard && !isLeafText) continue;
        if (isCard && el.querySelector('[role="list"], [role="listbox"], table')) continue;
        if ((el.textContent ?? '').replace(/\s+/g, ' ').trim().length < 2) continue;
      }

      // W4-5: Reuse unified `isSrOnlyHidden` / `isHiddenOrInCollapsedAncestor` so screen-reader-only
      // skip links and collapsed hidden accordion/dropdown panels are pruned before silent-clip checks.
      if (isHiddenOrInCollapsedAncestor(el)) continue;
      // Classic CSS image-replacement / offscreen text-indent pattern (e.g. phpBB `text-indent: 999px; overflow: hidden`)
      const selfTextIndent = Number.parseFloat(s.textIndent) || 0;
      if (
        Math.abs(selfTextIndent) >= Math.max(r.width * 2, 500) &&
        (s.overflowX === 'hidden' || s.overflowX === 'clip')
      ) {
        continue;
      }

      if (!isVisibleWithinClippingAncestors(el)) continue;
      // W4-5: Prune out-of-flow visually hidden skip links parked behind opaque content (`z-index < 0`
      // or completely occluded in `elementsFromPoint` at center).
      if (el.tagName === 'A' && (s.position === 'absolute' || s.position === 'fixed')) {
        const z = Number.parseInt(s.zIndex, 10);
        if (Number.isFinite(z) && z < 0) continue;
        if (typeof document.elementsFromPoint === 'function') {
          const cx = Math.max(1, Math.min(vw - 1, r.left + r.width / 2));
          const cy = Math.max(1, Math.min(vh - 1, r.top + r.height / 2));
          const hits = getHitElementsAt(cx, cy);
          if (
            hits.length > 0 &&
            !isComposedDescendantOrSame(el, hits[0]) &&
            !isComposedDescendantOrSame(hits[0], el)
          ) {
            const topS = getStyle(hits[0]);
            const topBg = parseCssRgba(topS.backgroundColor);
            if (
              (topBg && topBg[3] >= 0.85) ||
              hits[0].tagName === 'IMG' ||
              hits[0].tagName === 'CANVAS' ||
              hits[0].closest('table, [role="grid"], header, nav') !== null
            ) {
              continue;
            }
          }
        }
      }

      // Charge only visible boxes that reach the actual clip probe.
      clipScanned++;
      const styleRecord = s as unknown as Record<string, string>;
      const webkitLineClampVal = Number.parseInt(styleRecord.webkitLineClamp ?? '0', 10);
      const stdLineClampVal = Number.parseInt(styleRecord.lineClamp ?? '0', 10);
      const hasLineClamp =
        (Number.isFinite(webkitLineClampVal) && webkitLineClampVal > 0) ||
        (Number.isFinite(stdLineClampVal) && stdLineClampVal > 0);
      const hasEllipsis = s.textOverflow === 'ellipsis';
      // W2-F2b: Exempt intentional CSS fade-out truncation via `mask-image` / `-webkit-mask-image`
      // gradient (on self or immediate parent) or an absolute bottom/right gradient fade pseudo-overlay.
      const hasGradientMask = local((stObj: CSSStyleDeclaration): boolean => {
        const rec = stObj as unknown as Record<string, string>;
        const mi = (stObj.maskImage ?? '').toLowerCase();
        const wmi = (rec.webkitMaskImage ?? '').toLowerCase();
        return mi.includes('gradient(') || wmi.includes('gradient(');
      });
      const hasFadePseudo = local((pseudo: '::after' | '::before'): boolean => {
        const ps = getStyle(el, pseudo);
        return (
          ps.content !== 'none' &&
          ps.content !== 'normal' &&
          ps.position === 'absolute' &&
          (ps.backgroundImage.toLowerCase().includes('gradient(') || hasGradientMask(ps))
        );
      });
      const hasIntentionalFadeMask =
        hasGradientMask(s) ||
        (el.parentElement !== null && hasGradientMask(getStyle(el.parentElement))) ||
        hasFadePseudo('::after') ||
        hasFadePseudo('::before');

      if (hasLineClamp || hasIntentionalFadeMask) continue;
      const recordClip = local((direction: ContainerOverflowSignal['direction'], overflowPx: number) => {
        const boxRect = toBoxRect(r);
        const sel = buildSelector(el);
        const lbl = buildLabel(el);
        recordOverflow({
          kind: 'silent-clip',
          containerSelector: sel,
          containerLabel: lbl,
          containerRect: boxRect,
          offenderSelector: sel,
          offenderLabel: lbl,
          offenderRect: boxRect,
          direction,
          overflowPx,
        });
      });
      const overW = round2(el.scrollWidth - el.clientWidth);
      const overH = round2(el.scrollHeight - el.clientHeight);
      if (isNotice) {
        const edges = noticeContent.get(el)?.edges;
        if (!edges) continue;
        // Scroll extents bound text/decorative evidence only. Negative margins
        // can clip controls without increasing either scroll dimension.
        const { controls, x, y } = edges;
        const controlRight = round2(controls.right - x.end);
        const controlBottom = round2(controls.bottom - y.end);
        const controlLeft = round2(x.start - controls.left);
        const controlTop = round2(y.start - controls.top);
        const textRight = round2(Math.min(overW * x.scale, edges.right - x.end));
        const textBottom = round2(Math.min(overH * y.scale, edges.bottom - y.end));
        if (clipsX && !hasEllipsis && (controlRight > 1.5 || textRight > 2.5)) {
          recordClip('right', Math.max(controlRight, textRight));
        }
        if (clipsY && (controlBottom > 1.5 || textBottom > 4.5)) {
          recordClip('bottom', Math.max(controlBottom, textBottom));
        }
        if (clipsX && controlLeft > 1.5) recordClip('left', controlLeft);
        if (clipsY && controlTop > 1.5) recordClip('top', controlTop);
        continue;
      }
      const checkRight = clipsX && overW > 2.5 && !hasEllipsis;
      const checkBottom = clipsY && overH > 4.5 && el.tagName !== 'SPAN';
      if (!checkRight && !checkBottom) continue;

      // Shared real text/child Range measurement for both horizontal & vertical clip verification
      // so a false-positive right decorative pseudo-element never shadows a genuine bottom text clip,
      // and intentional descendant `text-overflow: ellipsis` / `-webkit-line-clamp` / `sr-only` text
      // inside a clipping wrapper (e.g. `<td>` wrapping an ellipsis `<span>`) is not misread as hard clipping.
      const hasDescendantEllipsisOrClamp = local((
        node: HTMLElement,
        stopAt: HTMLElement,
        axis: 'x' | 'y',
        stopRect: DOMRect,
      ): boolean => {
        let cur: HTMLElement | null = node;
        for (let d = 0; cur && cur !== stopAt && d < 6; d++, cur = cur.parentElement) {
          const cs = getStyle(cur);
          const cr = getRect(cur);
          // Only treat a descendant ellipsis/clamp/scroll box as intentional truncation when the
          // descendant box itself fits inside `stopAt` (never when a wider inner ellipsis box is
          // being hard-clipped by a narrower ancestor).
          if (axis === 'x' && cr.right > stopRect.right + 1.5) continue;
          if (axis === 'y' && cr.bottom > stopRect.bottom + 1.5) continue;
          const rec = cs as unknown as Record<string, string>;
          const wlc = Number.parseInt(rec.webkitLineClamp ?? '0', 10);
          const slc = Number.parseInt(rec.lineClamp ?? '0', 10);
          if ((Number.isFinite(wlc) && wlc > 0) || (Number.isFinite(slc) && slc > 0)) return true;
          if (axis === 'x') {
            if (
              (cs.textOverflow === 'ellipsis' &&
                (cs.overflowX === 'hidden' || cs.overflowX === 'clip') &&
                cur.scrollWidth > cur.clientWidth + 1) ||
              cs.overflowX === 'auto' ||
              cs.overflowX === 'scroll'
            ) {
              return true;
            }
          } else if (cs.overflowY === 'auto' || cs.overflowY === 'scroll') {
            return true;
          }
        }
        return false;
      });
      const offscreenIndentFloor = Math.max(r.width * 2, 500);
      let maxContentRight = Number.NEGATIVE_INFINITY;
      let maxContentBottom = Number.NEGATIVE_INFINITY;
      let measuredRight = false;
      let measuredBottom = false;
      let skippedIntentionalClipRight = false;
      let skippedIntentionalClipBottom = false;
      try {
        const nextText = boundedText(el, 96);
        const rng = document.createRange();
        let tn = nextText();
        let tCount = 0;
        while (tn && tCount < 12) {
          if (tn.nodeValue && tn.nodeValue.trim().length > 0) {
            tCount++;
            const pEl = tn.parentElement;
            if (pEl && !SKIP_TAGS.has(pEl.tagName)) {
              const ps = getStyle(pEl);
              const isOffscreenIndent =
                Math.abs(Number.parseFloat(ps.textIndent) || 0) >= offscreenIndentFloor &&
                (clipsX || ps.overflowX === 'hidden' || ps.overflowX === 'clip');
              if (
                ps.display !== 'none' &&
                ps.visibility !== 'hidden' &&
                ps.pointerEvents !== 'none' &&
                !isTextNodeVisuallyHidden(tn, el) &&
                !isSrOnlyHidden(pEl, ps) &&
                !isOffscreenIndent
              ) {
                rng.selectNodeContents(tn);
                if (checkRight) {
                  if (hasDescendantEllipsisOrClamp(pEl, el, 'x', r)) {
                    skippedIntentionalClipRight = true;
                  } else {
                    const tr = rng.getBoundingClientRect();
                    if (tr.width >= 1 && tr.height >= 1) {
                      if (tr.right > maxContentRight) maxContentRight = tr.right;
                      measuredRight = true;
                    }
                  }
                }
                if (checkBottom) {
                  if (hasDescendantEllipsisOrClamp(pEl, el, 'y', r)) {
                    skippedIntentionalClipBottom = true;
                  } else {
                    const rects = rng.getClientRects();
                    const maxRects = Math.min(rects.length, 24);
                    for (let ri = 0; ri < maxRects; ri++) {
                      const tr = rects[ri];
                      if (tr.width >= 1 && tr.height >= 1) {
                        if (tr.bottom > maxContentBottom) maxContentBottom = tr.bottom;
                        measuredBottom = true;
                      }
                    }
                  }
                }
              } else {
                skippedIntentionalClipRight = true;
                skippedIntentionalClipBottom = true;
              }
            }
          }
          tn = nextText();
        }
      } catch {
        // Ignore range errors
      }
      const maxDirectCh = Math.min(el.children.length, 12);
      for (let ci = 0; ci < maxDirectCh; ci++) {
        const ch = el.children[ci] as HTMLElement;
        if (!traversable.has(ch)) continue;
        const cs = getStyle(ch);
        const isChildOffscreenIndent =
          Math.abs(Number.parseFloat(cs.textIndent) || 0) >= offscreenIndentFloor &&
          (clipsX || cs.overflowX === 'hidden' || cs.overflowX === 'clip');
        if (
          cs.display === 'none' ||
          cs.visibility === 'hidden' ||
          cs.pointerEvents === 'none' ||
          isSrOnlyHidden(ch, cs) ||
          isChildOffscreenIndent
        ) {
          continue;
        }
        const cr = getRect(ch);
        if (cr.width >= 1 && cr.height >= 1) {
          if (checkRight) {
            const childFitsWithinEl = cr.right <= r.right + 1.5;
            const childTruncatesOwnText =
              childFitsWithinEl &&
              ((cs.textOverflow === 'ellipsis' &&
                (cs.overflowX === 'hidden' || cs.overflowX === 'clip') &&
                ch.scrollWidth > ch.clientWidth + 1) ||
                cs.overflowX === 'auto' ||
                cs.overflowX === 'scroll' ||
                (skippedIntentionalClipRight && ch.scrollWidth > ch.clientWidth + 2));
            const chRight = childTruncatesOwnText
              ? cr.right
              : Math.max(cr.right, cr.left + ch.scrollWidth);
            if (chRight > maxContentRight) maxContentRight = chRight;
            measuredRight = true;
          }
          if (checkBottom && ch.matches('img, svg, canvas, video, button, input, select')) {
            if (cr.bottom > maxContentBottom) maxContentBottom = cr.bottom;
            measuredBottom = true;
          }
        }
      }

      const afterStyle = getStyle(el, '::after');
      const beforeStyle = getStyle(el, '::before');
      const hasDecorPseudo =
        (afterStyle.content !== 'none' &&
          afterStyle.content !== 'normal' &&
          afterStyle.content !== '' &&
          afterStyle.position === 'absolute' &&
          afterStyle.pointerEvents === 'none') ||
        (beforeStyle.content !== 'none' &&
          beforeStyle.content !== 'normal' &&
          beforeStyle.content !== '' &&
          beforeStyle.position === 'absolute' &&
          beforeStyle.pointerEvents === 'none');

      let recordedRightClip = false;
      if (checkRight) {
        const borderR = Number.parseFloat(s.borderRightWidth) || 0;
        const padR = Number.parseFloat(s.paddingRight) || 0;
        const innerRightLimit = r.right - borderR - padR;
        const realOverflow = measuredRight ? round2(maxContentRight - innerRightLimit) : overW;
        const isFalseClip =
          (!measuredRight && skippedIntentionalClipRight) ||
          (measuredRight && realOverflow <= 1.5) ||
          (hasDecorPseudo && (!measuredRight || realOverflow <= 1.5));

        if (!isFalseClip) {
          const reportedOver =
            hasDecorPseudo && measuredRight ? round2(Math.min(overW, realOverflow)) : overW;
          if (reportedOver > 2.5) {
            recordClip('right', reportedOver);
            recordedRightClip = true;
          }
        }
      }
      if (!recordedRightClip && checkBottom) {
        const borderB = Number.parseFloat(s.borderBottomWidth) || 0;
        const innerBottomLimit = r.bottom - borderB;
        const realOverflow = measuredBottom ? round2(maxContentBottom - innerBottomLimit) : overH;
        const isFalseClip =
          (!measuredBottom && skippedIntentionalClipBottom) ||
          (measuredBottom && realOverflow <= 1.5) ||
          (hasDecorPseudo && (!measuredBottom || realOverflow <= 1.5));

        if (!isFalseClip) {
          const reportedOver =
            hasDecorPseudo && measuredBottom ? round2(Math.min(overH, realOverflow)) : overH;
          if (reportedOver > 2.5) recordClip('bottom', reportedOver);
        }
      }
    }

    // Probe D (W2-F0 B2): Top-bar navigation links partially clipped past their enclosing header/nav
    // container right edge (`overflow-x: hidden|clip`, or tiny accidental `overflow-x: auto` overflow
    // <= 24px that silently slices the last nav item like "Login" -> "Logi" without a carousel).
    // Viewport-edge clipping of non-scrollable nav links is reported once by spacing-rules.ts Rule 3c.
    for (let i = 0; i < candidateElements.length; i++) {
      if (containerOverflows.length >= MAX_CONTAINER_OVERFLOWS) break;
      const item = candidateElements[i];
      if (item.subKind !== 'nav-link') continue;
      const isScrollableNav = atoms[i]?.insideScrollWrapper === true;
      let anc = item.el.parentElement;
      let depth = 0;
      while (anc && anc !== document.documentElement && depth < 6) {
        depth++;
        const as = getStyle(anc);
        const isHardClip = as.overflowX === 'hidden' || as.overflowX === 'clip';
        const isTinyAccidentalAutoOverflow =
          (as.overflowX === 'auto' || as.overflowX === 'scroll') &&
          anc.scrollWidth > anc.clientWidth + 2 &&
          anc.scrollWidth - anc.clientWidth <= 24;
        if (isHardClip || isTinyAccidentalAutoOverflow) {
          const ar = getRect(anc);
          const scale = ar.width / (anc.offsetWidth || 1);
          const clipRight = ar.left + anc.clientLeft * scale + anc.clientWidth * scale;
          if (item.rect.left < clipRight - 4 && item.rect.right > clipRight + 2) {
            // Avoid duplicate reporting with spacing-rules.ts Rule 3c when clipping occurs at viewport right edge.
            if (!isTinyAccidentalAutoOverflow && !isScrollableNav && clipRight >= vw - 1) {
              break;
            }
            recordOverflow({
              kind: 'silent-clip',
              containerSelector: buildSelector(anc),
              containerLabel: buildLabel(anc),
              containerRect: toBoxRect(ar),
              offenderSelector: buildSelector(item.el),
              offenderLabel: buildLabel(item.el),
              offenderRect: item.rect,
              direction: 'right',
              overflowPx: round2(item.rect.right - clipRight),
            });
            break;
          }
        }
        anc = anc.parentElement;
      }
    }

    if (containerOverflows.length > 0 || separatorRects.length > 0 || scopedToModal) {
      pageMeta = {
        ...pageMeta,
        ...(containerOverflows.length > 0 ? { containerOverflows } : {}),
        ...(separatorRects.length > 0 ? { separatorRects } : {}),
        ...(scopedToModal ? { scopedToModal: true } : {}),
      };
    }

    return { pageMeta, textNodesScanned: totalTextNodesScanned, clipScanned };
  });

  // T1 needs small targets intentionally absent from the visual rail sample.
  // Read only the existing bounded index, after completing all T0 projections.
  const collectWebTargets = local((sample: Sample, visibility: Visibility) => {
    const webTargets: VisualAtom[] = [];
    const ids = new WeakMap<HTMLElement, string>();
    const inlineLink = local((el: HTMLElement) => {
      if (getStyle(el).display !== 'inline') return false;
      let node: HTMLElement | null = el;
      for (let depth = 0; node && depth < 5; depth++, node = node.parentElement) {
        if (node.parentElement?.matches('p, [role="paragraph"]')) return true;
        if (node !== el && getStyle(node).display !== 'inline') break;
        for (const sibling of [node.previousSibling, node.nextSibling]) {
          if (sibling?.nodeType === Node.TEXT_NODE && sibling.textContent?.trim()) return true;
        }
      }
      return false;
    });
    const maxTargetAttempts = 2048;
    const maxTargetProbes = 2560;
    const webTargetBudget = { attempted: 0, probes: 0 };
    // The first pointer hit accounts for browser-imposed inertness (including
    // stacked showModal dialogs). Probe edges too when the center is covered.
    const canHit = local((el: HTMLElement, r: BoxRect) => {
      const hit = local((x: number, y: number) => {
        webTargetBudget.probes++;
        const hits = visibility.getHitElementsAt(x, y, true);
        for (let i = 0; i < Math.min(hits.length, 32); i++) {
          const h = hits[i];
          if (isComposedDescendantOrSame(el, h)) return true;
          if (hasExplicitRoot && !isComposedDescendantOrSame(rootScope, h)) continue;
          const overlay = excludeOverlays && getComposedClosest(h, OVERLAY_PRUNE_SELECTOR);
          if (overlay && !isComposedDescendantOrSame(overlay, el)) continue;
          return false;
        }
        return false;
      });
      if (hit(r.midX, r.midY)) return true;
      const dx = Math.min(0.5, r.width / 4);
      const dy = Math.min(0.5, r.height / 4);
      return hit(r.left + dx, r.midY) || hit(r.right - dx, r.midY) ||
        hit(r.midX, r.top + dy) || hit(r.midX, r.bottom - dy);
    });
    const layers = new Map<HTMLElement, string>();
    const targetLayer = local((el: HTMLElement) => {
      // Only a floating list or its popup shell creates a separate surface.
      // Ignore absolute menu items and stop looking for a shell at landmarks.
      let inList = false;
      let node: HTMLElement | null = el;
      for (let depth = 0; node && node !== document.body && depth < MAX_COMPOSED_HOPS;
           depth++, node = getComposedParent(node)) {
        if (node.matches('dialog[open], dialog:modal, :popover-open, [role="dialog"], [role="alertdialog"]')) return node;
        if (node.matches('[role="menu"], [role="listbox"]')) inList = true;
        else if (inList && node.matches('main, nav, header, footer, aside, [role="navigation"], [role="main"], [role="complementary"]')) {
          inList = false;
        }
        if (!inList) continue;
        const pos = getStyle(node).position;
        if (pos === 'fixed' || pos === 'absolute' ||
            node.matches('[data-lrp-overlay-shell], [data-floating-popup="true"], [data-radix-popper-content-wrapper]')) return node;
      }
      return null;
    });
    for (const el of sample.targetNodes ?? []) {
      const role = el.getAttribute('role')?.trim().toLowerCase();
      if (el.matches(':disabled, [disabled]') || getComposedClosest(el, '[aria-disabled="true"], [inert]')) continue;
      const style = getStyle(el);
      if (style.pointerEvents === 'none' || style.visibility !== 'visible' ||
          ((el.tagName === 'A' || role === 'link') && inlineLink(el))) continue;
      const rect = clipVisibleBox(el, true);
      if (typeof rect === 'boolean') continue;
      // Preserve viewport/scroll-clipped targets in `webTargets` so they remain in the neighbor
      // geometry set for spacing checks; attach unclipped `hitRect` + `visibleRect` so
      // `target-guidelines.ts` skips only extreme clipped slivers as subjects.
      const rawRect = getRect(el);
      const hitRect: BoxRect | undefined =
        rawRect.width > 0 &&
        rawRect.height > 0 &&
        (rawRect.width - rect.width > 1e-4 || rawRect.height - rect.height > 1e-4)
          ? {
              left: rawRect.left,
              top: rawRect.top,
              right: rawRect.right,
              bottom: rawRect.bottom,
              width: rawRect.right - rawRect.left,
              height: rawRect.bottom - rawRect.top,
              midX: (rawRect.left + rawRect.right) / 2,
              midY: (rawRect.top + rawRect.bottom) / 2,
            }
          : undefined;
      if (webTargets.length >= maxAtoms) return { webTargets, webTargetsTruncated: true };
      // Reserve a full center + four edge probes before starting each attempt.
      // Hidden controls must consume the same budget as surviving targets.
      if (webTargetBudget.attempted >= maxTargetAttempts || webTargetBudget.probes + 5 > maxTargetProbes) {
        return { webTargets, webTargetsTruncated: true, webTargetBudget };
      }
      webTargetBudget.attempted++;
      if (!canHit(el, rect)) continue;
      const layer = targetLayer(el);
      let fixedOverlayGroupId = visibility.getFixedOverlayGroupId(el);
      if (layer) {
        if (!layers.has(layer)) layers.set(layer, 'surface-' + layers.size);
        fixedOverlayGroupId = layers.get(layer) + '/' + (fixedOverlayGroupId ?? '');
      }
      const ancestorAtomIds: string[] = [];
      let parent = getComposedParent(el);
      for (let depth = 0; parent && depth < MAX_COMPOSED_HOPS; depth++, parent = getComposedParent(parent)) {
        const id = ids.get(parent);
        if (id) ancestorAtomIds.push(id);
      }
      const id = visibility.elToAtomId.get(el) ?? 'W-' + (webTargets.length + 1);
      ids.set(el, id);
      webTargets.push({
        id,
        kind: 'control',
        tag: el.tagName,
        role,
        label: '',
        regionId: '',
        selector: buildSelector(el),
        ancestorAtomIds,
        rect,
        ...(hitRect ? { hitRect, visibleRect: rect } : {}),
        fixedOverlayGroupId,
      });
    }
    return { webTargets };
  });

  // Phase 6 — preserve the pre-cull budget and report actual, post-cull probe IDs.
  const sample = sampleDom(rootScope);
  const visibility = resolveVisibility(sample, rootScope);
  const atoms = projectAtoms(sample, visibility, rootScope);
  const { pageMeta, textNodesScanned, clipScanned } = collectPageSignals(sample, visibility, atoms, rootScope);
  const { opticalOcclusions, probedOpticalAtomIds } = visibility;
  return finish({
    viewport: { width: vw, height: vh },
    atoms,
    ...(options.includeWebTargets ? collectWebTargets(sample, visibility) : {}),
    pageMeta,
    ...(opticalOcclusions.length > 0 ? { opticalOcclusions } : {}),
    stats: {
      ...sample.stats, probedOpticalAtomIds, textNodesScanned, clipScanned,
      extractTimeMs: round2(performance.now() - start),
    },
  });
}
