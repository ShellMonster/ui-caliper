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
  isExplicitlyOpaqueNativeColor,
  isThinNativeSeparator,
  MAX_NATIVE_SEPARATOR_RECTS,
  NativeTypographyCollector,
  ownStringAttr,
  parseAndroidTypographyAttrs,
  parseNativeAlpha,
} from '../native-typography.js';
import {
  bottomNavDestinations,
  collectDescendantText,
  isAndroidClipContainer,
  isAndroidInteractiveContainerNode,
  isAndroidNavContainer,
  isAndroidTextPillControl,
  isHorizontalRecycler,
  isInferredTopAppBar,
  isListContainerClass,
  isQualifiedAndroidHeading,
  isRegionContainerClass,
  isStructuralWrapperClass,
  isSystemNoiseNode,
  isTitleResId,
  parseBounds,
  shortClassName,
  toDpBoxRect,
} from './geometry.js';
import { parseUiAutomatorXmlTree } from './parse.js';
import {
  validateOptionalPositive,
  type AndroidHeaderContext,
  type AndroidParseOptions,
  type AndroidParseResult,
  type AndroidXmlNode,
} from './types.js';
import { extractAndroidPackageName, extractAndroidSafeAreaFromRoots, findMainAndroidRoot } from './window.js';

export function extractAndroidSubtreeAtoms(
  roots: readonly AndroidXmlNode[],
  params: {
    readonly density: number; readonly screenW: number; readonly screenH: number;
    readonly vw: number; readonly vh: number; readonly maxRowsPerList: number;
    readonly maxAtoms: number; readonly inOverlayLayer: boolean;
    readonly skipOverlayRoots?: ReadonlySet<AndroidXmlNode>; readonly allowRootNode?: AndroidXmlNode;
  },
): {
  readonly atoms: VisualAtom[];
  readonly unlabeledIconTargets: readonly VisualAtom[];
  readonly unlabeledIconTargetsTruncated: number;
  readonly typographySamples: readonly TypographySample[];
  readonly typographyTruncated: boolean;
  readonly separatorRects: readonly BoxRect[];
  readonly domNodesVisited: number; readonly prunedSubtrees: number;
  readonly virtualItemsSampled: number; readonly samplingTruncated: boolean;
} {
  interface InferredHeaderFrame {
    hasQualifiedHeading: boolean;
    readonly inferredHeaderAtomIndices: number[];
    readonly inferredNavAtomIndices: number[];
  }
  const { density, screenW, screenH, vw, vh, maxRowsPerList, maxAtoms, inOverlayLayer, skipOverlayRoots, allowRootNode } = params;
  let domNodesVisited = 0;
  let prunedSubtrees = 0;
  let virtualItemsSampled = 0;
  let samplingTruncated = false;
  let nextRegionId = 1;
  let nextAtomId = 1;
  const atoms: VisualAtom[] = [];
  const unlabeledIconTargets: VisualAtom[] = [];
  let unlabeledIconTargetsTruncated = 0;
  const pushUnlabeledIcon = (cls: string, nodePath: string, resId: string, regionId: string, anc: readonly string[], rect: BoxRect) => {
    if (unlabeledIconTargets.length >= 256) { unlabeledIconTargetsTruncated++; return; }
    const selector = resId ? `${cls}#${resId.split('/').pop() ?? resId}` : nodePath;
    unlabeledIconTargets.push({
      id: `A-ICON-${unlabeledIconTargets.length + 1}`, kind: 'control', subKind: 'button', controlTag: 'icon-button',
      tag: cls, label: cls, selector, testId: resId || undefined, regionId, ancestorAtomIds: [...anc],
      isGraphicControl: true, accessibleNameState: 'empty', rect,
    });
  };
  const typography = new NativeTypographyCollector();
  const separatorRects: BoxRect[] = [];
  const walk = (
    node: AndroidXmlNode, path: string, currentRegionId: string, ancestorAtomIds: readonly string[],
    headerContext: AndroidHeaderContext, inExplicitNav: boolean, parentIsList: boolean, listChildIndex: number,
    clipBounds: ClipBounds | null, isDestination = false, inInteractiveControl = false, inScrollContainer = false,
    activeInferredHeaderFrame?: InferredHeaderFrame, activeInferredNavFrame?: InferredHeaderFrame, horizontalScroll = false,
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

    const attrs = node.attrs;
    if (attrs['visible-to-user'] === 'false' || isSystemNoiseNode(attrs)) {
      prunedSubtrees++;
      return;
    }

    const rawBounds = parseBounds(attrs.bounds);
    if (!rawBounds) {
      prunedSubtrees++;
      return;
    }

    if (
      rawBounds.right <= 0 ||
      rawBounds.bottom <= 0 ||
      rawBounds.left >= screenW ||
      rawBounds.top >= screenH
    ) {
      prunedSubtrees++;
      return;
    }

    if (parentIsList) {
      if (listChildIndex >= maxRowsPerList) {
        samplingTruncated = true;
        prunedSubtrees++;
        return;
      }
      virtualItemsSampled++;
    }

    const rect = toDpBoxRect(rawBounds, density);
    if (rect.width < 2 || rect.height < 2) {
      const earlyText = Boolean((attrs.text ?? '').trim() || (attrs['content-desc'] ?? '').trim());
      if (isThinNativeSeparator(rect, earlyText) && separatorRects.length < MAX_NATIVE_SEPARATOR_RECTS) {
        separatorRects.push(rect);
      }
      prunedSubtrees++;
      return;
    }

    const fullCls = attrs.class ?? '';
    const cls = shortClassName(fullCls);
    const resId = attrs['resource-id'] ?? '';
    const text = (attrs.text ?? '').trim();
    const contentDesc = (attrs['content-desc'] ?? '').trim();
    const clickable = attrs.clickable === 'true';
    const enabled = attrs.enabled !== 'false';
    const widthPx = rawBounds.right - rawBounds.left;
    const heightPx = rawBounds.bottom - rawBounds.top;
    const isOwnNavContainer = isAndroidNavContainer(cls, resId, node.children.length);
    const nextInExplicitNav = inExplicitNav || isOwnNavContainer;
    const isExplicitHeaderClass = /(Toolbar|ActionBar|AppBarLayout)/i.test(cls);
    const stopsHeaderPropagation =
      isListContainerClass(cls) ||
      /(ScrollView|NestedScrollView|CardView|MaterialCardView)/i.test(cls);
    const inheritedHeaderContext: AndroidHeaderContext = stopsHeaderPropagation
      ? 'none'
      : headerContext;
    const isInferredHeaderBar =
      inheritedHeaderContext === 'none' &&
      !isExplicitHeaderClass &&
      isInferredTopAppBar(
        node,
        cls,
        resId,
        rect,
        vw,
        vh,
        density,
        screenW,
        screenH,
        inOverlayLayer,
        inScrollContainer,
        inInteractiveControl,
        skipOverlayRoots,
      );
    const nextHeaderContext: AndroidHeaderContext = isExplicitHeaderClass
      ? 'explicit'
      : isInferredHeaderBar
        ? 'inferred'
        : inheritedHeaderContext;
    const isHeaderNode = nextHeaderContext !== 'none';
    const ownInferredFrame: InferredHeaderFrame | undefined = isInferredHeaderBar
      ? {
          hasQualifiedHeading: false,
          inferredHeaderAtomIndices: [],
          inferredNavAtomIndices: [],
        }
      : undefined;
    const nextInferredHeaderFrame: InferredHeaderFrame | undefined =
      nextHeaderContext === 'inferred'
        ? (ownInferredFrame ?? activeInferredHeaderFrame)
        : undefined;
    const nextInferredNavFrame: InferredHeaderFrame | undefined = nextInExplicitNav
      ? undefined
      : (ownInferredFrame ?? activeInferredNavFrame);
    const isNavNode = nextInExplicitNav || nextInferredNavFrame !== undefined;

    let regionId = currentRegionId;
    if (parentIsList || isRegionContainerClass(cls, resId) || isInferredHeaderBar) {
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
    let isLeftAlignedContent = false;
    let isolateChildRegion = false;
    let resolvedText = text || contentDesc;

    const isCardNode =
      /(CardView|MaterialCardView)/i.test(cls) ||
      (/card/i.test(resId) && node.children.length >= 2);
    const isToggleWidget = /(Switch|CheckBox|RadioButton|ToggleButton|CompoundButton)$/i.test(cls);
    const isSegmentedNode =
      /(TabLayout|ChipGroup|MaterialButtonToggleGroup|Segmented)/i.test(cls) &&
      rect.height >= 24 &&
      rect.height <= 60;
    const isSpinnerWidget = /(?:Spinner)$/i.test(cls);
    const isFieldNode = /(EditText|AutoCompleteTextView|SearchAutoComplete)/i.test(cls);
    const isChipNode = /(Chip)/i.test(cls) && !/(ChipGroup)/i.test(cls);
    const isImageButtonNode = /(ImageButton)/i.test(cls) && !isSegmentedNode;
    const isButtonNode = /(Button|ImageButton)/i.test(cls) && !isSegmentedNode && !isToggleWidget;
    const isImageIconNode = /(ImageView)/i.test(cls) && !isButtonNode;
    const isCheckedTextNode = /(CheckedTextView|MenuItemView|ActionMenuItemView)/i.test(cls);
    const isTextNode =
      /(TextView)/i.test(cls) && !isButtonNode && !isFieldNode && !isChipNode && !isCheckedTextNode && !isToggleWidget && !isSpinnerWidget;

    if (isThinNativeSeparator(rect, Boolean(resolvedText))) {
      if (separatorRects.length < MAX_NATIVE_SEPARATOR_RECTS) {
        separatorRects.push(rect);
      }
      prunedSubtrees++;
      return;
    }

    if (isSpinnerWidget && rect.width >= 24 && rect.height >= 20 && rect.height <= 72) {
      kind = 'control';
      subKind = 'button';
      controlTag = 'select';
    } else if (isToggleWidget && rect.width >= 12 && rect.height >= 12 && rect.height <= 72) {
      kind = 'control';
      subKind = 'button';
      controlTag = /CheckBox/i.test(cls) ? 'checkbox' : /RadioButton/i.test(cls) ? 'radio' : 'switch';
      isGraphicControl = true;
      isCircularControl = true;
    } else if (isSegmentedNode) {
      kind = 'control';
      subKind = 'segmented';
    } else if (
      isCardNode &&
      rect.width >= 120 &&
      rect.height >= 56 &&
      !(rect.width >= vw * 0.98 && rect.height >= vh * 0.9)
    ) {
      kind = 'card';
      subKind = 'card';
    } else if (isFieldNode && rect.height >= 24 && rect.height <= 68 && rect.width >= 48) {
      kind = 'control';
      subKind = 'field';
    } else if (isChipNode && rect.height >= 16 && rect.height <= 56 && rect.width >= 24) {
      kind = 'control';
      subKind = 'pill';
      isPillCandidate = true;
    } else if (isButtonNode) {
      const buttonText =
        resolvedText || (node.children.length > 0 ? collectDescendantText(node).text : '');
      const isStandardButton =
        heightPx >= 18 * density &&
        widthPx >= 24 * density &&
        (heightPx <= 68 * density || (clickable && widthPx === heightPx && heightPx <= 80 * density));
      const isMultilineTextButton =
        !isImageButtonNode &&
        Boolean(buttonText) &&
        widthPx >= 24 * density &&
        heightPx > 68 * density &&
        heightPx <= 120 * density &&
        rect.height <= vh * 0.4;
      const isSmallIconButton =
        isImageButtonNode && clickable && Boolean(buttonText) &&
        rect.width >= 12 && rect.height >= 12 && rect.width <= 64 && rect.height <= 64 &&
        Math.max(rect.width, rect.height) / Math.min(rect.width, rect.height) <= 2.5;

      if (isStandardButton || isMultilineTextButton || isSmallIconButton) {
        kind = 'control';
        subKind = 'button';
        resolvedText = buttonText;
        const hasVisibleText = text.length > 0 || (node.children.length > 0 && Boolean(collectDescendantText(node).text));
        if ((isImageButtonNode && !hasVisibleText) || (isSmallIconButton && !isStandardButton)) {
          if (isSmallIconButton && !isStandardButton) controlTag = 'icon-button';
          isGraphicControl = true;
          isCircularControl = Math.abs(rect.width - rect.height) <= 4;
          accessibleNameState = !enabled ? 'unknown' : buttonText.trim().length > 0 ? 'present' : 'empty';
        } else if (isMultilineTextButton || /[\r\n]/.test(resolvedText)) {
          isWrappedActionLink = true;
        } else {
          isPillCandidate = Boolean(resolvedText) && rect.height <= 56;
        }
      } else if (
        isImageButtonNode && clickable && enabled && !inInteractiveControl && buttonText.length === 0 && node.children.length === 0 &&
        rect.width >= 16 && rect.height >= 16 && rect.width <= 64 && rect.height <= 64 &&
        Math.max(rect.width, rect.height) / Math.min(rect.width, rect.height) <= 2.5
      ) {
        pushUnlabeledIcon(cls, path, resId, regionId, ancestorAtomIds, rect);
      }
    } else if (
      isImageIconNode && clickable && enabled && resolvedText.length > 0 &&
      rect.width >= 12 && rect.height >= 12 && rect.width <= 64 && rect.height <= 64 &&
      Math.max(rect.width, rect.height) / Math.min(rect.width, rect.height) <= 2.5
    ) {
      kind = 'control';
      subKind = 'button';
      controlTag = 'icon-button';
      accessibleNameState = 'present';
    } else if (
      isImageIconNode && clickable && enabled && !inInteractiveControl && resolvedText.length === 0 && node.children.length === 0 &&
      rect.width >= 16 && rect.height >= 16 && rect.width <= 64 && rect.height <= 64 &&
      Math.max(rect.width, rect.height) / Math.min(rect.width, rect.height) <= 2.5
    ) {
      pushUnlabeledIcon(cls, path, resId, regionId, ancestorAtomIds, rect);
    } else if (
      inOverlayLayer &&
      isCheckedTextNode &&
      rect.height >= 18 &&
      rect.height <= 72 &&
      rect.width >= 24
    ) {
      kind = 'control';
      subKind = 'button';
      isPillCandidate = Boolean(resolvedText) && rect.height <= 56;
    } else if (
      inOverlayLayer &&
      isTextNode &&
      resolvedText.length > 0 &&
      resolvedText.length <= 48 &&
      rect.height >= 18 &&
      rect.height <= 68 &&
      rect.width >= 24 &&
      !isTitleResId(resId)
    ) {
      kind = 'control';
      subKind = 'button';
      isPillCandidate = rect.height <= 56;
    } else if (
      enabled &&
      (clickable || (isNavNode && attrs.selected === 'true' && attrs.focusable === 'true')) &&
      ((rect.height >= 18 &&
        rect.height <= (isNavNode ? 64 : 60) &&
        rect.width >= 28 &&
        rect.width <= vw * 0.94) ||
        (clickable &&
          !isStructuralWrapperClass(cls) &&
          widthPx <= screenW &&
          rect.width > vw * 0.94 &&
          rect.height >= 28 &&
          rect.height <= 64))
    ) {
      const isFullBleed = rect.width > vw * 0.94;
      const descInfo =
        node.children.length > 0
          ? collectDescendantText(node, density, rect)
          : {
              text: '',
              ownText: '',
              descendantCount: 0,
              hasNestedInteractive: false,
              hasNestedNonIconInteractive: false,
              nestedCompactIconCount: 0,
            };
      const isHostWithStandaloneIcons =
        clickable &&
        !isStructuralWrapperClass(cls) &&
        !isCardNode &&
        descInfo.hasNestedInteractive &&
        !descInfo.hasNestedNonIconInteractive &&
        descInfo.nestedCompactIconCount > 0 &&
        Boolean(resolvedText || descInfo.ownText);
      if (
        (!descInfo.hasNestedInteractive || isHostWithStandaloneIcons) &&
        (!isFullBleed || descInfo.descendantCount <= 12)
      ) {
        resolvedText =
          resolvedText || (isHostWithStandaloneIcons ? descInfo.ownText : descInfo.text);
        if (resolvedText) {
          kind = 'control';
          isolateChildRegion = isHostWithStandaloneIcons;
          if (!isDestination) subKind = rect.height <= 40 ? 'pill' : 'button';
          const hasChildImg = node.children.some((c) => /ImageView/i.test(shortClassName(c.attrs.class)));
          const hasChildTxt = node.children.some((c) => /TextView/i.test(shortClassName(c.attrs.class)));
          if (hasChildImg && hasChildTxt) {
            hasLeadingIcon = true;
            if (rect.width >= 100) isLeftAlignedContent = true;
          }
          if (/[\r\n]/.test(resolvedText)) {
            isWrappedActionLink = true;
          } else {
            isPillCandidate =
              !isFullBleed && !isHostWithStandaloneIcons && (isDestination || rect.height <= 56);
          }
        }
      }
    } else if (isAndroidTextPillControl(cls, resId, text, rect)) {
      kind = 'control';
      subKind = 'pill';
      isPillCandidate = true;
    } else if (
      isQualifiedAndroidHeading(
        cls,
        resId,
        text,
        rect,
        nextHeaderContext,
        inInteractiveControl,
        clickable,
      )
    ) {
      kind = 'heading';
      subKind = 'heading';
    }

    const parsedVisualRaw = parseBounds(ownStringAttr(attrs, 'visual-bounds'));
    const visualRect = parsedVisualRaw ? toDpBoxRect(parsedVisualRaw, density) : undefined;
    const parsedTypo = parseAndroidTypographyAttrs(attrs, density);
    const visibleRectForTypo = computeClippedVisibleRect(rect, clipBounds);
    const directParentId = path.slice(0, Math.max(0, path.lastIndexOf('/'))) || 'root';
    const selectorForNode = resId
      ? `${cls}#${resId.split('/').pop() ?? resId}`
      : resolvedText
        ? `${cls}[text="${resolvedText.slice(0, 32)}"]`
        : path;
    const nodeAlpha = parseNativeAlpha(ownStringAttr(attrs, 'alpha'));
    const hasBgSurface =
      nodeAlpha >= 1 &&
      (ownStringAttr(attrs, 'opaque') === 'true' ||
        ownStringAttr(attrs, 'is-opaque') === 'true' ||
        isExplicitlyOpaqueNativeColor(ownStringAttr(attrs, 'background-color')));
    const explicitDistinctSurface =
      hasBgSurface || kind === 'card' || subKind === 'field' || subKind === 'segmented'
        ? true
        : ownStringAttr(attrs, 'has-distinct-surface') === 'false'
          ? false
          : undefined;

    let emittedAtomId: string | undefined;
    let nextAncestors = ancestorAtomIds;
    if (kind) {
      if (isFullyClippedByBounds(rect, clipBounds)) {
        prunedSubtrees++;
      } else {
        const atomId = `A-${nextAtomId++}`;
        emittedAtomId = atomId;
        const selector = selectorForNode;
        const label = resolvedText ? `${cls} "${resolvedText.slice(0, 28)}"` : cls;
        const visibleRect = visibleRectForTypo;

        const atomIndex = atoms.length;
        atoms.push({
          id: atomId,
          kind,
          subKind,
          controlTag,
          tag: cls,
          label,
          text: resolvedText || undefined,
          selector,
          testId: resId || undefined,
          regionId,
          directParentId,
          ancestorAtomIds: [...ancestorAtomIds],
          ...(horizontalScroll ? { horizontalScroll: true } : {}),
          ...(inScrollContainer && kind === 'control' ? { insideScrollWrapper: true } : {}),
          ...(attrs.focused === 'true' ? { isActiveElement: true } : {}),
          ...(isGraphicControl ? { isGraphicControl: true } : {}),
          ...(accessibleNameState !== undefined ? { accessibleNameState } : {}),
          ...(isCircularControl ? { isCircularControl: true } : {}),
          ...(hasLeadingIcon ? { hasLeadingIcon: true } : {}),
          ...(isLeftAlignedContent ? { isLeftAlignedContent: true } : {}),
          ...(explicitDistinctSurface !== undefined ? { hasDistinctSurface: explicitDistinctSurface } : {}),
          ...(parsedTypo ? { fontSizePx: parsedTypo.fontSize } : {}),
          ...(parsedTypo?.fontWeight !== undefined ? { fontWeight: parsedTypo.fontWeight } : {}),
          ...(parsedTypo?.lineHeight !== undefined ? { lineHeightPx: parsedTypo.lineHeight } : {}),
          ...(parsedTypo?.lineCount !== undefined ? { lineCount: parsedTypo.lineCount } : {}),
          inCardHeader: isHeaderNode,
          inNavContainer: isNavNode || undefined,
          isPillCandidate: isPillCandidate && !isGraphicControl ? true : undefined,
          isWrappedActionLink: isWrappedActionLink || undefined,
          ...(kind === 'control' && !enabled ? { isDisabled: true } : {}),
          rect,
          ...(visualRect ? { visualRect } : {}),
          ...(visibleRect ? { visibleRect } : {}),
          boundsEvidence: {
            layout: 'accessibility-tree',
            ...(visualRect ? { visual: 'accessibility-tree' } : {}),
            ...(visibleRect ? { visible: 'accessibility-tree' } : {}),
          },
        });
        if (nextInferredHeaderFrame) {
          if (kind === 'heading') {
            nextInferredHeaderFrame.hasQualifiedHeading = true;
          }
          nextInferredHeaderFrame.inferredHeaderAtomIndices.push(atomIndex);
        }
        if (nextInferredNavFrame) {
          nextInferredNavFrame.inferredNavAtomIndices.push(atomIndex);
        }
        nextAncestors = [...ancestorAtomIds, atomId];
      }
    }

    if (parsedTypo && !isFullyClippedByBounds(rect, clipBounds) && (resolvedText || subKind === 'field')) {
      typography.push({
        typography: parsedTypo,
        source: 'native-bridge',
        unit: 'dp',
        atomId: emittedAtomId,
        rect,
        visualRect,
        visibleRect: visibleRectForTypo,
        selector: selectorForNode,
        label: resolvedText || cls,
        tag: cls,
        regionId,
        groupContainerId: path.slice(0, Math.max(0, path.lastIndexOf('/'))) || 'root',
        subKind,
        controlTag,
        inNavContainer: isNavNode,
        inOverlay: inOverlayLayer,
        inCard: ancestorAtomIds.length > 0,
        inCardHeader: isHeaderNode,
        hasDistinctSurface: explicitDistinctSurface,
        isSelected: attrs.selected === 'true',
        isDisabled: !enabled,
        isGraphicControl,
      });
    }

    const thisIsList = isListContainerClass(cls);
    const childHorizontalScroll =
      horizontalScroll ||
      /HorizontalScrollView|ViewPager|LazyRow/i.test(cls) ||
      (/RecyclerView/i.test(cls) && isHorizontalRecycler(node));
    const childClipBounds =
      isAndroidClipContainer(cls, attrs.scrollable) && clipBounds
        ? intersectClipBounds(clipBounds, rect)
        : clipBounds;
    const nextInScrollContainer =
      inScrollContainer ||
      attrs.scrollable === 'true' ||
      thisIsList ||
      /(ScrollView|NestedScrollView|HorizontalScrollView)/i.test(cls);
    const childRegionId = isolateChildRegion ? `reg-${nextRegionId++}` : regionId;
    const nextInInteractiveControl =
      inInteractiveControl ||
      kind === 'control' ||
      isAndroidInteractiveContainerNode(cls, rect, clickable, isCardNode);
    const destinations =
      isNavNode && !isHeaderNode && !inOverlayLayer
        ? bottomNavDestinations(node.children, density, screenW, screenH)
        : undefined;
    // Generic O(N log N) spatial-indexed occlusion pruning respecting Android `drawing-order` and `alpha === 1`
    const occludedIndices = findOccludedSiblingIndices(
      node.children.map((child, idx) => {
        const ca = child.attrs;
        const cb = parseBounds(ownStringAttr(ca, 'bounds'));
        const rawOrder = ownStringAttr(ca, 'drawing-order');
        const drawOrder = rawOrder !== undefined && /^\d+$/.test(rawOrder.trim()) ? Number(rawOrder.trim()) : idx;
        const childAlpha = parseNativeAlpha(ownStringAttr(ca, 'alpha'));
        const bgColor = ownStringAttr(ca, 'background-color');
        const bgBlocksOpaque = bgColor !== undefined && !isExplicitlyOpaqueNativeColor(bgColor);
        return {
          rect: cb ? toDpBoxRect(cb, density) : undefined,
          visible: ownStringAttr(ca, 'visible-to-user') !== 'false',
          drawOrder,
          opaque:
            childAlpha >= 1 &&
            !bgBlocksOpaque &&
            (ownStringAttr(ca, 'opaque') === 'true' ||
              ownStringAttr(ca, 'is-opaque') === 'true' ||
              isExplicitlyOpaqueNativeColor(bgColor)),
        };
      }),
    );
    prunedSubtrees += occludedIndices.size;
    for (let i = 0; i < node.children.length; i++) {
      if (atoms.length >= maxAtoms) {
        samplingTruncated = true;
        break;
      }
      if (occludedIndices.has(i)) continue;
      const child = node.children[i];
      walk(
        child,
        `${path}/${cls}[${i}]`,
        childRegionId,
        nextAncestors,
        nextHeaderContext,
        nextInExplicitNav,
        thisIsList,
        i,
        childClipBounds,
        destinations?.has(child),
        nextInInteractiveControl,
        nextInScrollContainer,
        nextInferredHeaderFrame,
        nextInferredNavFrame,
        childHorizontalScroll,
      );
    }
    if (ownInferredFrame && !ownInferredFrame.hasQualifiedHeading) {
      for (const idx of ownInferredFrame.inferredHeaderAtomIndices) {
        if (atoms[idx].inCardHeader) {
          atoms[idx] = {
            ...atoms[idx],
            inCardHeader: false,
          };
        }
      }
      for (const idx of ownInferredFrame.inferredNavAtomIndices) {
        if (atoms[idx].inNavContainer) {
          atoms[idx] = {
            ...atoms[idx],
            inNavContainer: undefined,
          };
        }
      }
    }
  };

  const viewportClip: ClipBounds = { left: 0, top: 0, right: vw, bottom: vh };
  for (let i = 0; i < roots.length; i++) {
    walk(roots[i], `/${i}`, 'reg-root', [], 'none', false, false, 0, viewportClip);
  }

  return {
    atoms, unlabeledIconTargets, unlabeledIconTargetsTruncated, typographySamples: typography.samples,
    typographyTruncated: typography.truncated, separatorRects, domNodesVisited, prunedSubtrees, virtualItemsSampled, samplingTruncated,
  };
}

export interface PreparedAndroidParseContext {
  readonly start: number;
  readonly density: number;
  readonly maxRowsPerList: number;
  readonly maxAtoms: number;
  readonly normalizedMeasurements: ReturnType<typeof normalizeNativeCaptureMeasurements>;
  readonly rawRoots: readonly AndroidXmlNode[];
  readonly roots: readonly AndroidXmlNode[];
  readonly mainRoot: AndroidXmlNode | undefined;
  readonly packageName: string | undefined;
  readonly screenW: number;
  readonly screenH: number;
  readonly vw: number;
  readonly vh: number;
}

/** Shared Android option validation + XML parse + viewport inference for `extract.ts` and `layers.ts`. */
export function prepareAndroidParseContext(
  xml: string,
  options: AndroidParseOptions = {},
  filterSystemNoise = false,
): PreparedAndroidParseContext {
  const start = performance.now();
  const density =
    validateOptionalPositive('AndroidParseOptions.density', options.density, 0.25, 20) ?? 3;
  const optScreenW = validateOptionalPositive(
    'AndroidParseOptions.screenWidthPx',
    options.screenWidthPx,
    100,
    16_384,
  );
  const optScreenH = validateOptionalPositive(
    'AndroidParseOptions.screenHeightPx',
    options.screenHeightPx,
    100,
    16_384,
  );
  const maxRowsPerList = Math.floor(
    validateOptionalPositive('AndroidParseOptions.maxRowsPerList', options.maxRowsPerList, 1, 200) ??
      20,
  );
  const maxAtoms = Math.floor(
    validateOptionalPositive('AndroidParseOptions.maxAtoms', options.maxAtoms, 1, 5000) ?? 1200,
  );
  const normalizedMeasurements = normalizeNativeCaptureMeasurements(
    options.nativeMeasurements,
    density,
  );

  const rawRoots = parseUiAutomatorXmlTree(xml);
  const roots = filterSystemNoise
    ? rawRoots.filter(
        (r) => r.attrs['visible-to-user'] !== 'false' && !isSystemNoiseNode(r.attrs),
      )
    : rawRoots;
  const mainRoot = findMainAndroidRoot(roots, optScreenW, optScreenH);
  const packageName = extractAndroidPackageName(mainRoot, roots);
  let screenW = optScreenW ?? 0;
  let screenH = optScreenH ?? 0;
  if (screenW <= 0 || screenH <= 0) {
    const b = parseBounds(mainRoot?.attrs.bounds);
    if (b) {
      screenW ||= b.right;
      screenH ||= b.bottom;
    }
  }
  if (screenW <= 0) screenW = Math.round(390 * density);
  if (screenH <= 0) screenH = Math.round(844 * density);

  const vw = round2(screenW / density);
  const vh = round2(screenH / density);

  return {
    start,
    density,
    maxRowsPerList,
    maxAtoms,
    normalizedMeasurements,
    rawRoots,
    roots, mainRoot, packageName, screenW, screenH, vw, vh,
  };
}

/**
 * Pure parser turning Android `uiautomator dump` XML into logical-dp `VisualAtom[]`.
 */
export function parseAndroidUiAutomatorXml(
  xml: string,
  options: AndroidParseOptions = {},
): AndroidParseResult {
  const { start, density, maxRowsPerList, maxAtoms, normalizedMeasurements, roots, packageName, screenW, screenH, vw, vh } = prepareAndroidParseContext(xml, options, false);

  const extracted = extractAndroidSubtreeAtoms(roots, {
    density,
    screenW,
    screenH,
    vw,
    vh,
    maxRowsPerList,
    maxAtoms,
    inOverlayLayer: false,
  });
  const atoms = applyNativeElementBounds(extracted.atoms, normalizedMeasurements?.elementBounds);
  const safeArea = resolveNativeSafeArea(
    normalizedMeasurements?.windowSafeAreaInsets,
    extractAndroidSafeAreaFromRoots(roots, screenW, screenH, density),
  );

  const pageMeta: PageDomMeta | undefined =
    extracted.separatorRects.length > 0 ? { separatorRects: extracted.separatorRects } : undefined;
  return {
    viewport: { width: vw, height: vh },
    screenSizePx: { width: screenW, height: screenH },
    density,
    ...(packageName ? { packageName } : {}),
    atoms,
    ...(extracted.unlabeledIconTargets.length > 0 ? { unlabeledIconTargets: extracted.unlabeledIconTargets } : {}),
    ...(extracted.unlabeledIconTargetsTruncated > 0 ? { unlabeledIconTargetsTruncated: extracted.unlabeledIconTargetsTruncated } : {}),
    ...(extracted.typographySamples.length > 0 ? { typographySamples: extracted.typographySamples } : {}),
    ...(extracted.typographyTruncated ? { typographyTruncated: true } : {}),
    ...(pageMeta ? { pageMeta } : {}),
    ...(safeArea ? { safeArea } : {}),
    stats: {
      domNodesVisited: extracted.domNodesVisited,
      prunedSubtrees: extracted.prunedSubtrees,
      virtualItemsSampled: extracted.virtualItemsSampled,
      samplingTruncated: extracted.samplingTruncated,
      extractTimeMs: round2(performance.now() - start),
    },
  };
}
