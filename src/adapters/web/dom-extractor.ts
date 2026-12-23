import { validateBoxRect, validateViewportDimensions } from '../../core/geometry.js';
import type { BoxRect } from '../../core/types/bounds.js';
import type { ExtractedVisualAtomsResult } from './extractor/wire/types.js';
export type {
  CurrentDomExtractResult,
  DomExtractOptions,
  DomExtractResult,
  ExtractedVisualAtomsResult,
  ExtractorSignature,
  ExtractVisualAtomsOptions,
  SamplingEvidence,
} from './extractor/wire/types.js';
export { extractVisualAtomsInBrowser } from './programs/extractVisualAtomsInBrowser.js';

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
