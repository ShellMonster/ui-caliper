import { round2 } from '../../core/geometry.js';
import type { VisualAtom } from '../../core/types/atom.js';
import type { AtomKind } from '../../core/types/base.js';
import type { BoxRect } from '../../core/types/bounds.js';
import type { PageDomMeta } from '../../core/types/signals.js';
import type { TypographySample } from '../../core/types/typography.js';
import {
  applyNativeElementBounds,
  computeClippedVisibleRect,
  intersectClipBounds,
  isFullyClippedByBounds,
  normalizeNativeCaptureMeasurements,
  resolveNativeSafeArea,
  type ClipBounds,
} from '../native-bounds-evidence.js';
import {
  findOccludedSiblingIndices,
  isThinNativeSeparator,
  MAX_NATIVE_SEPARATOR_RECTS,
  NativeTypographyCollector,
} from '../native-typography.js';
import { normalizeIosInput } from './json.js';
import {
  toBoxRect,
  validateOptionalPositive,
  type IosParseOptions,
  type IosParseResult,
  type NormalizedIosNode,
} from './types.js';
import {
  extractIosSafeAreaFromRoots,
  inferIosViewportFromBaseRoots,
  isIosClipContainer,
  isIosControlNode,
  isIosListContainer,
  isIosNavContainer,
  isIosNoiseType,
  isIosRegionBoundary,
  resolveWrappedDynamicTypeButtonText,
  shortIosType,
} from './window.js';

export function extractIosSubtreeAtoms(
  roots: readonly NormalizedIosNode[],
  params: {
    readonly vw: number;
    readonly vh: number;
    readonly maxRowsPerList: number;
    readonly maxAtoms: number;
    readonly inOverlayLayer: boolean;
    readonly skipOverlayRoots?: ReadonlySet<NormalizedIosNode>;
    readonly allowRootNode?: NormalizedIosNode;
  },
): {
  readonly atoms: VisualAtom[];
  readonly typographySamples: readonly TypographySample[];
  readonly typographyTruncated: boolean;
  readonly separatorRects: readonly BoxRect[];
  readonly domNodesVisited: number;
  readonly prunedSubtrees: number;
  readonly virtualItemsSampled: number;
  readonly samplingTruncated: boolean;
} {
  const { vw, vh, maxRowsPerList, maxAtoms, inOverlayLayer, skipOverlayRoots, allowRootNode } =
    params;
  let domNodesVisited = 0;
  let prunedSubtrees = 0;
  let virtualItemsSampled = 0;
  let samplingTruncated = false;
  let nextRegionId = 1;
  let nextAtomId = 1;
  const atoms: VisualAtom[] = [];
  const typography = new NativeTypographyCollector();
  const separatorRects: BoxRect[] = [];

  const walk = (
    node: NormalizedIosNode,
    path: string,
    currentRegionId: string,
    ancestorAtomIds: readonly string[],
    inHeader: boolean,
    inNavContainer: boolean,
    inControl: boolean,
    parentIsList: boolean,
    listChildIndex: number,
    clipBounds: ClipBounds | null,
    inScrollWrapper = false,
  ) => {
    if (atoms.length >= maxAtoms) {
      samplingTruncated = true;
      return;
    }
    if (!clipBounds) {
      prunedSubtrees++;
      return;
    }
    if (node !== allowRootNode && skipOverlayRoots?.has(node)) {
      prunedSubtrees++;
      return;
    }
    domNodesVisited++;

    const shortType = shortIosType(node.type);
    if (!node.visible || isIosNoiseType(shortType)) {
      prunedSubtrees++;
      return;
    }

    const frame = node.frame;
    if (frame) {
      if (
        frame.x + frame.width <= 0 ||
        frame.y + frame.height <= 0 ||
        frame.x >= vw ||
        frame.y >= vh ||
        frame.width < 2 ||
        frame.height < 2
      ) {
        if (
          frame.x + frame.width > 0 &&
          frame.y + frame.height > 0 &&
          frame.x < vw &&
          frame.y < vh &&
          frame.width > 0 &&
          frame.height > 0
        ) {
          const r = toBoxRect(frame);
          if (isThinNativeSeparator(r, Boolean(node.label || node.value || node.name)) && separatorRects.length < MAX_NATIVE_SEPARATOR_RECTS) {
            separatorRects.push(r);
          }
        }
        prunedSubtrees++;
        return;
      }
    }

    if (parentIsList) {
      if (listChildIndex >= maxRowsPerList) {
        samplingTruncated = true;
        prunedSubtrees++;
        return;
      }
      virtualItemsSampled++;
    }

    const isFullscreenToolbar =
      /^Toolbar$/i.test(shortType) && Boolean(frame && frame.height > Math.min(180, vh * 0.35));
    const isHeaderNode =
      inHeader || (/^(NavigationBar|Toolbar)$/i.test(shortType) && !isFullscreenToolbar);
    const isNavNode = inNavContainer || (isIosNavContainer(shortType) && !isFullscreenToolbar);
    let regionId = currentRegionId;
    if (parentIsList || (isIosRegionBoundary(shortType) && !isFullscreenToolbar)) {
      regionId = `reg-${nextRegionId++}`;
    }

    let kind: AtomKind | null = null;
    let subKind: VisualAtom['subKind'];
    let controlTag: VisualAtom['controlTag'];
    let isPillCandidate = false;
    let isWrappedActionLink = false;
    let isGraphicControl = false;
    let accessibleNameState: 'present' | 'empty' | 'unknown' | undefined;
    let isCircularControl = false;
    let hasLeadingIcon = false;
    let emittedAtomId: string | undefined;

    let displayText = node.label || node.value || node.name;
    let nodeRect: BoxRect | undefined;
    const isToggleType = /^(Switch|Toggle|CheckBox|RadioButton)$/i.test(shortType);
    if (frame) {
      const rect = toBoxRect(frame);
      nodeRect = rect;
      if (isThinNativeSeparator(rect, Boolean(displayText))) {
        if (separatorRects.length < MAX_NATIVE_SEPARATOR_RECTS) separatorRects.push(rect);
        prunedSubtrees++;
        return;
      }
      const isSafeAreaSliver = rect.height <= 8 && (rect.top < 20 || rect.bottom > vh - 20);
      if (!isSafeAreaSliver) {
        if (isToggleType && rect.width >= 12 && rect.height >= 12 && rect.height <= 72) {
          kind = 'control';
          subKind = 'button';
          controlTag = /CheckBox/i.test(shortType) ? 'checkbox' : /RadioButton/i.test(shortType) ? 'radio' : 'switch';
          isGraphicControl = true;
          isCircularControl = true;
        } else if (/^SegmentedControl$/i.test(shortType) && rect.height >= 24 && rect.height <= 56) {
          kind = 'control';
          subKind = 'segmented';
        } else if (
          /^(TextField|SecureTextField|SearchField)$/i.test(shortType) &&
          rect.height >= 24 &&
          rect.height <= 64 &&
          rect.width >= 48
        ) {
          kind = 'control';
          subKind = 'field';
        } else if (
          /^(PopUpButton|Picker|PickerWheel)$/i.test(shortType) &&
          rect.height >= 20 &&
          rect.height <= 68 &&
          rect.width >= 24
        ) {
          kind = 'control';
          subKind = 'button';
          controlTag = 'select';
        } else if (
          inOverlayLayer &&
          /^(MenuItem|MenuButton)$/i.test(shortType) &&
          rect.height >= 16 &&
          rect.height <= 68 &&
          rect.width >= 24
        ) {
          kind = 'control';
          subKind = 'button';
          isPillCandidate = Boolean(displayText) && rect.height <= 56;
        } else if (/^Button$/i.test(shortType)) {
          if (rect.height >= 16 && rect.height <= 68 && rect.width >= 24) {
            const hasExplicitNewline = /[\r\n]/.test(displayText);
            const hasChildImg = node.children.some((c) => /^Image$/i.test(shortIosType(c.type)));
            const hasChildTxt = node.children.some((c) => /^StaticText$/i.test(shortIosType(c.type)));
            if (hasChildImg && hasChildTxt) hasLeadingIcon = true;
            const hasAnyAccessibleName = Boolean(
              node.label.trim() || node.name.trim() || node.value.trim(),
            );
            const textlessIcon =
              (hasChildImg && !hasChildTxt) ||
              (!hasAnyAccessibleName && !hasChildTxt && rect.width <= 64 && rect.height <= 64);
            kind = 'control';
            if (textlessIcon) {
              subKind = 'button';
              controlTag = 'icon-button';
              isGraphicControl = true;
              isCircularControl = Math.abs(rect.width - rect.height) <= 4;
              accessibleNameState =
                !node.enabled || inControl
                  ? 'unknown'
                  : hasAnyAccessibleName
                    ? 'present'
                    : 'empty';
            } else {
              subKind = rect.height <= 36 && !hasExplicitNewline ? 'pill' : 'button';
              isPillCandidate = Boolean(displayText) && rect.height <= 56 && !hasExplicitNewline;
              isWrappedActionLink = hasExplicitNewline;
            }
          } else {
            const wrappedText = resolveWrappedDynamicTypeButtonText(node, rect, vw, vh);
            if (wrappedText !== null) {
              kind = 'control';
              subKind = 'button';
              displayText = wrappedText;
              isWrappedActionLink = true;
            }
          }
        } else if (
          /^(Cell|Group)$/i.test(shortType) &&
          rect.width >= 120 &&
          rect.height >= 56 &&
          !(rect.width >= vw * 0.98 && rect.height >= vh * 0.9) &&
          node.children.length >= 2
        ) {
          kind = 'card';
          subKind = 'card';
        } else if (/^StaticText$/i.test(shortType) && !inControl && displayText.length > 0) {
          if (
            isHeaderNode &&
            displayText.length <= 160 &&
            rect.height >= 14 &&
            rect.height <= 96 &&
            rect.width >= 24 &&
            rect.width <= vw
          ) {
            kind = 'heading';
            subKind = 'heading';
          } else if (
            !isHeaderNode &&
            /(pill|chip|tag|badge)/i.test(node.name) &&
            displayText.length <= 36 &&
            rect.height >= 16 &&
            rect.height <= 44 &&
            rect.width >= 24 &&
            rect.width <= 260
          ) {
            kind = 'control';
            subKind = 'pill';
            isPillCandidate = true;
          }
        }
      }

      const selectorForNode = node.name
        ? `${shortType}#${node.name}`
        : displayText
          ? `${shortType}[label="${displayText.slice(0, 32)}"]`
          : path;
      const visibleRectForTypo = computeClippedVisibleRect(rect, clipBounds);
      const directParentId = path.slice(0, Math.max(0, path.lastIndexOf('/'))) || 'root';
      // Single source of truth for atom & TypographySample surface evidence (prevents L0/L1/L3 contradiction).
      const hasDistinctSurface: boolean | undefined =
        node.isOpaque || kind === 'card' || subKind === 'field' || subKind === 'segmented'
          ? true
          : undefined;
      if (kind) {
        if (isFullyClippedByBounds(rect, clipBounds)) {
          prunedSubtrees++;
        } else {
          const atomId = `A-${nextAtomId++}`;
          emittedAtomId = atomId;
          const label = displayText ? `${shortType} "${displayText.slice(0, 28)}"` : shortType;

          atoms.push({
            id: atomId,
            kind,
            subKind,
            controlTag,
            tag: shortType,
            label,
            text: displayText || undefined,
            selector: selectorForNode,
            testId: node.name || undefined,
            regionId,
            directParentId,
            ancestorAtomIds: [...ancestorAtomIds],
            ...(inScrollWrapper && kind === 'control' ? { insideScrollWrapper: true } : {}),
            ...(node.focused ? { isActiveElement: true } : {}),
            ...(isGraphicControl ? { isGraphicControl: true } : {}),
            ...(accessibleNameState !== undefined ? { accessibleNameState } : {}),
            ...(isCircularControl ? { isCircularControl: true } : {}),
            ...(hasLeadingIcon ? { hasLeadingIcon: true } : {}),
            ...(hasDistinctSurface !== undefined ? { hasDistinctSurface } : {}),
            ...(node.typography ? { fontSizePx: node.typography.fontSize } : {}),
            ...(node.typography?.fontWeight !== undefined ? { fontWeight: node.typography.fontWeight } : {}),
            ...(node.typography?.lineHeight !== undefined ? { lineHeightPx: node.typography.lineHeight } : {}),
            ...(node.typography?.lineCount !== undefined ? { lineCount: node.typography.lineCount } : {}),
            inCardHeader: isHeaderNode,
            inNavContainer: isNavNode || undefined,
            isPillCandidate: isPillCandidate && !isGraphicControl ? true : undefined,
            isWrappedActionLink: isWrappedActionLink || undefined,
            ...(kind === 'control' && !node.enabled ? { isDisabled: true } : {}),
            rect,
            ...(node.visualFrame ? { visualRect: node.visualFrame } : {}),
            ...(visibleRectForTypo ? { visibleRect: visibleRectForTypo } : {}),
            boundsEvidence: {
              layout: 'accessibility-tree',
              ...(node.visualFrame ? { visual: 'accessibility-tree' } : {}),
              ...(visibleRectForTypo ? { visible: 'accessibility-tree' } : {}),
            },
          });
          ancestorAtomIds = [...ancestorAtomIds, atomId];
        }
      }
      if (node.typography && !isFullyClippedByBounds(rect, clipBounds) && (displayText || subKind === 'field')) {
        typography.push({
          typography: node.typography,
          source: 'native-bridge',
          unit: 'pt',
          atomId: emittedAtomId,
          rect,
          visualRect: node.visualFrame,
          visibleRect: visibleRectForTypo,
          selector: selectorForNode,
          label: displayText || shortType,
          tag: shortType,
          regionId,
          groupContainerId: path.slice(0, Math.max(0, path.lastIndexOf('/'))) || 'root',
          subKind,
          controlTag,
          inNavContainer: isNavNode,
          inOverlay: inOverlayLayer,
          inCard: ancestorAtomIds.length > 0,
          inCardHeader: isHeaderNode,
          hasDistinctSurface,
          isSelected: node.selected,
          isDisabled: !node.enabled,
          isGraphicControl,
        });
      }
    }

    const thisIsList = isIosListContainer(shortType);
    const thisIsScrollView = /^ScrollView$/i.test(shortType);
    const nextInScrollWrapper = inScrollWrapper || thisIsList || thisIsScrollView;
    const nextInControl = inControl || kind === 'control' || isIosControlNode(shortType);
    const childClipBounds =
      nodeRect && isIosClipContainer(shortType) && clipBounds
        ? intersectClipBounds(clipBounds, nodeRect)
        : clipBounds;
    const occludedIndices = findOccludedSiblingIndices(
      node.children.map((child) => ({
        rect: child.frame ? toBoxRect(child.frame) : undefined,
        visible: child.visible,
        opaque: child.isOpaque === true,
      })),
    );
    prunedSubtrees += occludedIndices.size;
    let scrollCellIndex = 0;
    for (let i = 0; i < node.children.length; i++) {
      if (atoms.length >= maxAtoms) {
        samplingTruncated = true;
        break;
      }
      if (occludedIndices.has(i)) continue;
      const child = node.children[i];
      const childIsScrollCell = thisIsScrollView && /^Cell$/i.test(shortIosType(child.type));
      const childParentIsList = thisIsList || childIsScrollCell;
      const childListIndex = thisIsList ? i : childIsScrollCell ? scrollCellIndex++ : 0;
      walk(
        child,
        `${path}/${shortType}[${i}]`,
        regionId,
        ancestorAtomIds,
        isHeaderNode,
        isNavNode,
        nextInControl,
        childParentIsList,
        childListIndex,
        childClipBounds,
        nextInScrollWrapper,
      );
    }
  };

  const viewportClip: ClipBounds = { left: 0, top: 0, right: vw, bottom: vh };
  for (let i = 0; i < roots.length; i++) {
    walk(roots[i], `/${i}`, 'reg-root', [], false, false, false, false, 0, viewportClip);
  }

  return {
    atoms,
    typographySamples: typography.samples,
    typographyTruncated: typography.truncated,
    separatorRects,
    domNodesVisited,
    prunedSubtrees,
    virtualItemsSampled,
    samplingTruncated,
  };
}

export interface PreparedIosParseContext {
  readonly start: number;
  readonly maxRowsPerList: number;
  readonly maxAtoms: number;
  readonly scaleFactor: number;
  readonly normalizedMeasurements: ReturnType<typeof normalizeNativeCaptureMeasurements>;
  readonly roots: readonly NormalizedIosNode[];
  readonly bundleId: string | undefined;
  readonly layoutMargins: ReturnType<typeof normalizeIosInput>['layoutMargins'];
  readonly parsePrunedSubtrees: number;
  readonly parseTruncated: boolean;
  readonly vw: number;
  readonly vh: number;
}

/** Shared iOS option validation + root normalization + viewport inference for `extract.ts` and `layers.ts`. */
export function prepareIosParseContext(
  rawTree: unknown,
  options: IosParseOptions = {},
): PreparedIosParseContext {
  const start = performance.now();
  const optVw = validateOptionalPositive(
    'IosParseOptions.screenWidthPt',
    options.screenWidthPt,
    100,
    16_384,
  );
  const optVh = validateOptionalPositive(
    'IosParseOptions.screenHeightPt',
    options.screenHeightPt,
    100,
    16_384,
  );
  const maxRowsPerList = Math.floor(
    validateOptionalPositive('IosParseOptions.maxRowsPerList', options.maxRowsPerList, 1, 200) ??
      20,
  );
  const maxAtoms = Math.floor(
    validateOptionalPositive('IosParseOptions.maxAtoms', options.maxAtoms, 1, 5000) ?? 1200,
  );
  const scaleFactor =
    validateOptionalPositive('IosParseOptions.scaleFactor', options.scaleFactor, 0.5, 10) ?? 3;
  const normalizedMeasurements = normalizeNativeCaptureMeasurements(
    options.nativeMeasurements,
    scaleFactor,
  );

  const {
    roots,
    layoutMargins,
    prunedSubtrees: parsePrunedSubtrees,
    truncated: parseTruncated,
  } = normalizeIosInput(rawTree, options.layoutMargins);
  const inferred = optVw && optVh ? { vw: optVw, vh: optVh } : inferIosViewportFromBaseRoots(roots);
  let vw = optVw ?? inferred.vw;
  let vh = optVh ?? inferred.vh;
  if (vw <= 0) vw = 393;
  if (vh <= 0) vh = 852;

  const bundleId = (() => {
    const walkFind = (nodes: readonly NormalizedIosNode[], depth: number): string | undefined => {
      if (depth > 4) return undefined;
      for (const n of nodes) {
        if (n.bundleId) return n.bundleId;
        const found = walkFind(n.children, depth + 1);
        if (found) return found;
      }
      return undefined;
    };
    return walkFind(roots, 0);
  })();

  return {
    start,
    maxRowsPerList,
    maxAtoms,
    scaleFactor,
    normalizedMeasurements,
    roots,
    bundleId,
    layoutMargins,
    parsePrunedSubtrees,
    parseTruncated,
    vw,
    vh,
  };
}

/**
 * Pure parser converting iOS Accessibility trees into logical-pt `VisualAtom[]`.
 */
export function parseIosAccessibilityTree(
  rawTree: unknown,
  options: IosParseOptions = {},
): IosParseResult {
  const {
    start,
    maxRowsPerList,
    maxAtoms,
    scaleFactor,
    normalizedMeasurements,
    roots,
    bundleId,
    layoutMargins,
    parsePrunedSubtrees,
    parseTruncated,
    vw,
    vh,
  } = prepareIosParseContext(rawTree, options);

  const extracted = extractIosSubtreeAtoms(roots, {
    vw,
    vh,
    maxRowsPerList,
    maxAtoms,
    inOverlayLayer: false,
  });
  const atoms = applyNativeElementBounds(extracted.atoms, normalizedMeasurements?.elementBounds);
  const safeArea = resolveNativeSafeArea(
    normalizedMeasurements?.windowSafeAreaInsets,
    extractIosSafeAreaFromRoots(roots, vw, vh),
  );

  const pageMeta: PageDomMeta | undefined =
    extracted.separatorRects.length > 0 ? { separatorRects: extracted.separatorRects } : undefined;
  return {
    viewport: { width: round2(vw), height: round2(vh) },
    ...(bundleId ? { bundleId } : {}),
    atoms,
    ...(extracted.typographySamples.length > 0 ? { typographySamples: extracted.typographySamples } : {}),
    ...(extracted.typographyTruncated ? { typographyTruncated: true } : {}),
    ...(pageMeta ? { pageMeta } : {}),
    ...(layoutMargins && { layoutMargins }),
    ...(safeArea ? { safeArea } : {}),
    stats: {
      domNodesVisited: extracted.domNodesVisited,
      prunedSubtrees: extracted.prunedSubtrees + parsePrunedSubtrees,
      virtualItemsSampled: extracted.virtualItemsSampled,
      samplingTruncated: extracted.samplingTruncated || parseTruncated,
      extractTimeMs: round2(performance.now() - start),
    },
  };
}
