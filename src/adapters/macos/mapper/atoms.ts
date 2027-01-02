import { round2 } from '../../../core/geometry.js';
import type { VisualAtom } from '../../../core/types/atom.js';
import type { AtomKind } from '../../../core/types/base.js';
import type { BoxRect } from '../../../core/types/bounds.js';
import type { ContainerOverflowSignal, PageDomMeta } from '../../../core/types/signals.js';
import type { TypographySample } from '../../../core/types/typography.js';
import {
  findOccludedSiblingIndices,
  isThinNativeSeparator,
  MAX_NATIVE_SEPARATOR_RECTS,
  NativeTypographyCollector,
} from '../../native-typography.js';
import {
  getParserRedactedNodeCount,
  hasUnredactedMacOSNodeContent,
  shouldRedactMacOSNode,
} from '../protocol/ax.js';
import { validateClippedLocalPtAgainstWindow } from '../protocol/target.js';
import {
  MAX_MACOS_ATOMS,
  MacOSCaptureAdapterError,
  type MacOSAdaptOptions,
  type MacOSAXNodeSnapshot,
  type MacOSCaptureResponse,
  type MacOSClippedEdgeOverflow,
  type MacOSClippedNodeEvidence,
  type MacOSWindowMetadata,
} from '../types.js';

const CLIP_OVERFLOW_TOLERANCE_PT = 0.5;

function validateIntOption(
  name: string,
  value: number | undefined,
  min: number,
  max: number,
  fallback: number,
): number {
  if (value === undefined) return fallback;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
    throw new RangeError(`${name} must be an integer in [${min}, ${max}], got ${String(value)}`);
  }
  return value;
}

function shortRole(role: string): string {
  return role.startsWith('AX') && role.length > 2 ? role.slice(2) : role;
}

function buildSelector(node: MacOSAXNodeSnapshot): string {
  const base = node.subrole ? `${node.role}.${node.subrole}` : node.role;
  if (node.identifier && node.identifier.trim().length > 0) {
    return `${base}#${node.identifier.trim()}`;
  }
  return `${base}[id="${node.id}"]`;
}

function resolveSafeNodeText(
  node: MacOSAXNodeSnapshot,
  redactInputValues: boolean,
): {
  readonly text: string | undefined;
  readonly shouldRedact: boolean;
  readonly adapterRedacted: boolean;
} {
  const shouldRedact = shouldRedactMacOSNode(node, redactInputValues);
  if (shouldRedact) {
    return {
      text: undefined,
      shouldRedact: true,
      adapterRedacted: hasUnredactedMacOSNodeContent(node),
    };
  }

  const title = node.title?.trim() ?? '';
  const label = node.label?.trim() ?? '';
  if (title.length > 0) {
    return { text: title, shouldRedact: false, adapterRedacted: false };
  }
  if (label.length > 0) {
    return { text: label, shouldRedact: false, adapterRedacted: false };
  }
  const rawValue = node.value?.trim() ?? '';
  if (rawValue.length > 0) {
    return { text: rawValue, shouldRedact: false, adapterRedacted: false };
  }
  return { text: undefined, shouldRedact: false, adapterRedacted: false };
}

function buildDisplayLabel(node: MacOSAXNodeSnapshot, safeText: string | undefined): string {
  const tag = shortRole(node.role);
  if (safeText && safeText.length > 0) {
    return `${tag}(${safeText.slice(0, 64)})`;
  }
  if (node.identifier && node.identifier.trim().length > 0) {
    return `${tag}(#${node.identifier.trim().slice(0, 48)})`;
  }
  return `${tag}(${node.id})`;
}

function computeWindowOverflowEdges(
  frameLocalPt: BoxRect,
  windowFrameLocalPt: BoxRect,
): MacOSClippedEdgeOverflow[] {
  const edges: MacOSClippedEdgeOverflow[] = [];
  const leftOver = round2(windowFrameLocalPt.left - frameLocalPt.left);
  const rightOver = round2(frameLocalPt.right - windowFrameLocalPt.right);
  const topOver = round2(windowFrameLocalPt.top - frameLocalPt.top);
  const bottomOver = round2(frameLocalPt.bottom - windowFrameLocalPt.bottom);

  if (leftOver > CLIP_OVERFLOW_TOLERANCE_PT) {
    edges.push({ direction: 'left', overflowPx: leftOver });
  }
  if (rightOver > CLIP_OVERFLOW_TOLERANCE_PT) {
    edges.push({ direction: 'right', overflowPx: rightOver });
  }
  if (topOver > CLIP_OVERFLOW_TOLERANCE_PT) {
    edges.push({ direction: 'top', overflowPx: topOver });
  }
  if (bottomOver > CLIP_OVERFLOW_TOLERANCE_PT) {
    edges.push({ direction: 'bottom', overflowPx: bottomOver });
  }
  return edges;
}

function mapControlTag(node: MacOSAXNodeSnapshot): string {
  switch (node.role) {
    case 'AXPopUpButton':
    case 'AXMenuButton':
      return 'select';
    case 'AXCheckBox':
      return 'checkbox';
    case 'AXRadioButton':
      return 'radio';
    case 'AXLink':
      return 'link';
    case 'AXButton':
    case 'AXDisclosureTriangle':
      return 'button';
    case 'AXTextArea':
      return 'textarea';
    case 'AXComboBox':
      return 'combobox';
    case 'AXSearchField':
      return 'search';
    case 'AXSlider':
    case 'AXIncrementor':
      return 'slider';
    case 'AXTextField':
    case 'AXSecureTextField':
      return node.subrole === 'AXSearchField' ? 'search' : 'input';
    case 'AXSegmentedControl':
    case 'AXRadioGroup':
      return 'segmented';
    case 'AXRow':
      return 'row';
    case 'AXStaticText':
      return 'text';
    default:
      return shortRole(node.role).toLowerCase();
  }
}

function isSidebarListContainer(node: MacOSAXNodeSnapshot, window: MacOSWindowMetadata): boolean {
  if (node.roleCategory !== 'list' && node.role !== 'AXOutline' && node.role !== 'AXList') {
    return false;
  }
  const rect = node.clippedLocalPt;
  const contentHeight = Math.max(1, window.contentRectLocalPt.height);
  const nearLeft = rect.left <= 32;
  const nearRight = window.frameLocalPt.right - rect.right <= 32;
  const reasonableWidth =
    rect.width >= 100 && rect.width <= Math.min(360, window.frameLocalPt.width * 0.45);
  const tallEnough = rect.height >= contentHeight * 0.45;
  return (nearLeft || nearRight) && reasonableWidth && tallEnough;
}

function classifyAtomMapping(
  node: MacOSAXNodeSnapshot,
  inListContainer: boolean,
  hasInteractiveDescendant: boolean,
): {
  readonly kind: AtomKind;
  readonly subKind: VisualAtom['subKind'];
  readonly controlTag?: string;
  readonly hasDistinctSurface?: boolean;
  readonly isLeftAlignedContent?: boolean;
} | null {
  switch (node.roleCategory) {
    case 'window':
    case 'titlebar':
    case 'toolbar':
    case 'navigation':
    case 'list':
    case 'overlay':
    case 'image':
    case 'other':
      return null;
    case 'table':
      return {
        kind: 'table',
        subKind: 'table',
        hasDistinctSurface: true,
      };
    case 'card':
      return {
        kind: 'card',
        subKind: 'card',
        hasDistinctSurface: true,
      };
    case 'heading':
      return {
        kind: 'heading',
        subKind: 'heading',
      };
    case 'button':
      return {
        kind: 'control',
        subKind: 'button',
        controlTag: mapControlTag(node),
        hasDistinctSurface:
          node.role === 'AXButton' ||
          node.role === 'AXPopUpButton' ||
          node.role === 'AXMenuButton',
      };
    case 'field':
      return {
        kind: 'control',
        subKind: 'field',
        controlTag: mapControlTag(node),
        hasDistinctSurface: true,
        isLeftAlignedContent: true,
      };
    case 'segmented':
      return {
        kind: 'control',
        subKind: 'segmented',
        controlTag: 'segmented',
        hasDistinctSurface: true,
      };
    case 'text':
      // Plain non-interactive AXStaticText belongs strictly in the typographySamples sidecar,
      // never polluting VisualAtom[] rails or triggering atom truncation.
      return null;
    case 'container': {
      if (
        node.role === 'AXRow' &&
        inListContainer &&
        !hasInteractiveDescendant &&
        Boolean(node.title?.trim() || node.label?.trim() || node.identifier?.trim())
      ) {
        return {
          kind: 'control',
          subKind: 'button',
          controlTag: 'row',
          isLeftAlignedContent: true,
        };
      }
      return null;
    }
  }
}

const MAX_BUTTON_GRAPHIC_INSPECT_NODES = 128;

function isVisibleButtonChildTextRect(
  child: MacOSAXNodeSnapshot,
  buttonRect: BoxRect,
  geometryRectMode: 'clipped' | 'unclipped',
): boolean {
  const childRect = geometryRectMode === 'unclipped' ? child.frameLocalPt : child.clippedLocalPt;
  if (
    childRect.width <= 1 ||
    childRect.height <= 1 ||
    child.clippedLocalPt.width <= 1 ||
    child.clippedLocalPt.height <= 1
  ) {
    return false;
  }
  const ix = Math.min(childRect.right, buttonRect.right) - Math.max(childRect.left, buttonRect.left);
  const iy = Math.min(childRect.bottom, buttonRect.bottom) - Math.max(childRect.top, buttonRect.top);
  return ix >= 2 && iy >= 2;
}

function inspectMacOSButtonGraphicContent(
  node: MacOSAXNodeSnapshot,
  buttonRect: BoxRect,
  geometryRectMode: 'clipped' | 'unclipped',
  redactInputValues: boolean,
): {
  readonly hasImage: boolean;
  readonly hasVisibleTextChild: boolean;
  readonly visibleText: string | undefined;
  readonly truncated: boolean;
} {
  let hasImage = false;
  let hasVisibleTextChild = false;
  let visibleText: string | undefined;
  let remaining = MAX_BUTTON_GRAPHIC_INSPECT_NODES;
  let truncated = false;
  const visit = (children: readonly MacOSAXNodeSnapshot[]): void => {
    const occludedIndices = findOccludedSiblingIndices(
      children.map((child) => ({
        rect: geometryRectMode === 'unclipped' ? child.frameLocalPt : child.clippedLocalPt,
        visible: true,
        opaque: child.isOpaque === true,
      })),
    );
    for (let i = 0; i < children.length; i++) {
      if (hasVisibleTextChild) return;
      if (remaining <= 0) {
        truncated = true;
        return;
      }
      remaining--;
      if (occludedIndices.has(i)) continue;
      const child = children[i];
      if (shouldRedactMacOSNode(child, redactInputValues)) {
        continue;
      }
      if (
        child.roleCategory === 'button' ||
        child.roleCategory === 'field' ||
        child.roleCategory === 'segmented'
      ) {
        continue;
      }
      if (child.role === 'AXImage' || child.roleCategory === 'image') {
        hasImage = true;
      } else if (child.role === 'AXStaticText' || child.roleCategory === 'text') {
        // Strictly use rendered text (`title` / `value`), never accessibility-only `label` (`AXDescription`).
        const text = (child.title?.trim() ?? '') || (child.value?.trim() ?? '');
        if (text.length > 0 && isVisibleButtonChildTextRect(child, buttonRect, geometryRectMode)) {
          hasVisibleTextChild = true;
          visibleText = text;
          return;
        }
      }
      if (child.children.length > 0) {
        visit(child.children);
      }
    }
  };
  visit(node.children);
  return { hasImage, hasVisibleTextChild, visibleText, truncated };
}

function hasDirectInteractiveChild(node: MacOSAXNodeSnapshot): boolean {
  for (const child of node.children) {
    if (
      child.roleCategory === 'button' ||
      child.roleCategory === 'field' ||
      child.roleCategory === 'segmented' ||
      child.roleCategory === 'heading'
    ) {
      return true;
    }
    if (hasDirectInteractiveChild(child)) {
      return true;
    }
  }
  return false;
}

interface WalkContext {
  readonly regionId: string;
  readonly fixedOverlayGroupId?: string;
  readonly ancestorAtomIds: readonly string[];
  readonly directParentId: string;
  readonly inPageHeader: boolean;
  readonly inNavContainer: boolean;
  readonly inAsideContainer: boolean;
  readonly inListContainer: boolean;
  readonly insideInteractiveOwner: boolean;
}

/**
 * Extracts `VisualAtom[]`, clipped-node evidence, and `PageDomMeta` from a validated Protocol 1.0.0 response.
 */
export function extractMacOSAtoms(
  response: MacOSCaptureResponse,
  options: Omit<MacOSAdaptOptions, 'screenshotPng' | 'target'> = {},
): {
  readonly atoms: VisualAtom[];
  readonly typographySamples: readonly TypographySample[];
  readonly typographyTruncated: boolean;
  readonly clippedNodes: MacOSClippedNodeEvidence[];
  readonly pageMeta: PageDomMeta;
  readonly adapterRedactedNodeCount: number;
  readonly adapterAtomsTruncated: boolean;
  readonly rowsTruncated: boolean;
  readonly virtualItemsSampled: number;
} {
  if (!response.window || !response.root) {
    throw new MacOSCaptureAdapterError(
      'invalid_payload',
      'Cannot extract atoms from a response without window metadata and AX root node',
    );
  }

  const geometryRectMode = options.geometryRectMode ?? 'clipped';
  if (geometryRectMode !== 'clipped' && geometryRectMode !== 'unclipped') {
    throw new RangeError(
      `geometryRectMode must be "clipped" or "unclipped", got "${String(geometryRectMode)}"`,
    );
  }
  const maxRowsPerList = validateIntOption('maxRowsPerList', options.maxRowsPerList, 1, 500, 20);
  const maxAtoms = validateIntOption('maxAtoms', options.maxAtoms, 1, MAX_MACOS_ATOMS, 1200);
  const redactInputValues = options.redactInputValues ?? true;

  const window = response.window;
  const atoms: VisualAtom[] = [];
  const typography = new NativeTypographyCollector();
  const separatorRects: BoxRect[] = [];
  const clippedNodes: MacOSClippedNodeEvidence[] = [];
  const containerOverflows: ContainerOverflowSignal[] = [];
  const seenNodeIds = new Set<string>();
  let adapterRedactedNodeCount = getParserRedactedNodeCount(response);
  let adapterAtomsTruncated = false;
  let rowsTruncated = false;
  let virtualItemsSampled = 0;
  let hasDockedSidebar = false;

  const windowSelector = `${window.role}#window-${window.windowId}`;
  const windowLabel = window.title.trim() || `Window ${window.windowId}`;

  const walk = (node: MacOSAXNodeSnapshot, ctx: WalkContext): void => {
    if (!node.id || node.id.trim().length === 0) {
      throw new MacOSCaptureAdapterError('invalid_payload', 'AX node id must be non-empty');
    }
    if (seenNodeIds.has(node.id)) {
      throw new MacOSCaptureAdapterError(
        'invalid_payload',
        `Duplicate AX node id "${node.id}" in macOS capture tree`,
      );
    }
    seenNodeIds.add(node.id);

    validateClippedLocalPtAgainstWindow(
      node.frameLocalPt,
      node.clippedLocalPt,
      window.frameLocalPt,
      `root(${node.id})`,
    );

    const isSidebar = isSidebarListContainer(node, window);
    if (isSidebar) {
      hasDockedSidebar = true;
    }

    const nextInPageHeader =
      ctx.inPageHeader || node.inTitlebar || node.roleCategory === 'titlebar';
    const nextInNavContainer =
      ctx.inNavContainer ||
      node.inToolbar ||
      node.inNavigation ||
      node.roleCategory === 'toolbar' ||
      node.roleCategory === 'navigation';
    const nextInAsideContainer = ctx.inAsideContainer || isSidebar;
    const isListNode =
      node.roleCategory === 'list' || node.role === 'AXList' || node.role === 'AXOutline';
    const nextInListContainer = ctx.inListContainer || isListNode;

    let nextRegionId = ctx.regionId;
    if (node.roleCategory === 'titlebar') {
      nextRegionId = 'region-titlebar';
    } else if (node.roleCategory === 'toolbar') {
      nextRegionId = 'region-toolbar';
    } else if (node.roleCategory === 'navigation') {
      nextRegionId = `region-nav-${node.id}`;
    } else if (isSidebar) {
      nextRegionId = `region-sidebar-${node.id}`;
    } else if (node.roleCategory === 'overlay') {
      nextRegionId = `region-overlay-${node.id}`;
    }
    const nextFixedOverlayGroupId =
      node.roleCategory === 'overlay'
        ? `macos-overlay-${node.id}`
        : ctx.fixedOverlayGroupId;

    const {
      text: safeText,
      shouldRedact,
      adapterRedacted,
    } = resolveSafeNodeText(node, redactInputValues);
    if (adapterRedacted) {
      adapterRedactedNodeCount += 1;
    }

    const selector = buildSelector(node);
    const displayLabel = buildDisplayLabel(node, safeText);

    if (node.roleCategory !== 'window') {
      const overflowEdges = computeWindowOverflowEdges(node.frameLocalPt, window.frameLocalPt);
      const clippedByGeometry =
        overflowEdges.length > 0 &&
        (node.clippedLocalPt.width < node.frameLocalPt.width - 0.5 ||
          node.clippedLocalPt.height < node.frameLocalPt.height - 0.5);
      if ((node.isClippedByWindow || clippedByGeometry) && overflowEdges.length > 0) {
        clippedNodes.push({
          nodeId: node.id,
          role: node.role,
          label: displayLabel,
          frameLocalPt: node.frameLocalPt,
          clippedLocalPt: node.clippedLocalPt,
          overflowEdges,
        });
        for (const edge of overflowEdges) {
          containerOverflows.push({
            kind: 'silent-clip',
            containerSelector: windowSelector,
            containerLabel: windowLabel,
            containerRect: window.frameLocalPt,
            offenderSelector: selector,
            offenderLabel: displayLabel,
            offenderRect: node.clippedLocalPt,
            direction: edge.direction,
            overflowPx: edge.overflowPx,
          });
        }
      }
    }

    const rect = geometryRectMode === 'unclipped' ? node.frameLocalPt : node.clippedLocalPt;
    const hasPositiveArea = rect.width > 0 && rect.height > 0;
    const isSplitter = node.role === 'AXSplitter';
    if (hasPositiveArea && (isSplitter || isThinNativeSeparator(rect, Boolean(safeText)))) {
      if (separatorRects.length < MAX_NATIVE_SEPARATOR_RECTS) {
        separatorRects.push(rect);
      }
    }
    const mapping =
      hasPositiveArea && !isSplitter && !(ctx.insideInteractiveOwner && node.roleCategory === 'text')
        ? classifyAtomMapping(
            node,
            ctx.inListContainer,
            shouldRedact ? false : hasDirectInteractiveChild(node),
          )
        : null;

    let nextAncestors = ctx.ancestorAtomIds;
    let nextInsideInteractiveOwner = ctx.insideInteractiveOwner;
    let emittedAtomId: string | undefined;
    let emittedControlTag: string | undefined = mapping?.controlTag;
    let emittedIsGraphicControl = false;
    const visualRect = node.visualFrameLocalPt ?? undefined;
    const typo = !shouldRedact && node.typography ? node.typography : undefined;

    if (isSplitter && hasPositiveArea && atoms.length < maxAtoms) {
      atoms.push({
        id: `macos-${node.id}`,
        kind: 'control',
        subKind: 'button',
        tag: shortRole(node.role),
        label: displayLabel,
        selector,
        ...(node.identifier ? { testId: node.identifier } : {}),
        regionId: nextRegionId,
        ...(nextFixedOverlayGroupId ? { fixedOverlayGroupId: nextFixedOverlayGroupId } : {}),
        ancestorAtomIds: ctx.ancestorAtomIds,
        directParentId: ctx.directParentId,
        isEdgeHandle: true,
        rect,
      });
    } else if (mapping) {
      if (atoms.length < maxAtoms) {
        const atomId = `macos-${node.id}`;
        emittedAtomId = atomId;
        const isClippedRect =
          node.clippedLocalPt.width < node.frameLocalPt.width - 0.5 ||
          node.clippedLocalPt.height < node.frameLocalPt.height - 0.5;
        const isMacButtonLike =
          node.role === 'AXButton' || node.role === 'AXPopUpButton';
        const rawHelp =
          typeof (node as { readonly help?: unknown }).help === 'string'
            ? ((node as { readonly help?: string }).help ?? '').trim()
            : '';
        const hasMacAccessibleName = Boolean(
          (node.title?.trim() ?? '') || (node.label?.trim() ?? '') || rawHelp,
        );
        const buttonGraphic =
          isMacButtonLike && !shouldRedact
            ? inspectMacOSButtonGraphicContent(node, rect, geometryRectMode, redactInputValues)
            : undefined;
        const hasSubtreeVisibleText = buttonGraphic?.hasVisibleTextChild === true;
        const subtreeInspectionTruncated = buttonGraphic?.truncated === true;
        const buttonOwnVisibleText = shouldRedact
          ? undefined
          : (node.title?.trim() || node.value?.trim() || undefined);
        const effectiveAtomText = isMacButtonLike
          ? buttonOwnVisibleText ?? buttonGraphic?.visibleText
          : safeText;
        const isNamelessMacIcon =
          isMacButtonLike &&
          !hasMacAccessibleName &&
          !(safeText && safeText.trim().length > 0) &&
          !hasSubtreeVisibleText &&
          !subtreeInspectionTruncated;
        const isImageOnlyMacButton =
          node.role === 'AXButton' &&
          buttonGraphic?.hasImage === true &&
          !hasSubtreeVisibleText &&
          !subtreeInspectionTruncated &&
          rect.width <= 64 &&
          rect.height <= 64 &&
          rect.width <= rect.height * 1.6;
        const isMacIconButton = isNamelessMacIcon || isImageOnlyMacButton;
        const effectiveControlTag = isMacIconButton ? 'icon-button' : mapping.controlTag;
        emittedControlTag = effectiveControlTag;
        emittedIsGraphicControl = isMacIconButton;
        const isMacCircularIcon =
          isMacIconButton &&
          rect.width <= 64 &&
          rect.height <= 64 &&
          Math.abs(rect.width - rect.height) <= 4;
        const macAccessibleNameState: 'present' | 'empty' | 'unknown' | undefined =
          isMacButtonLike
            ? shouldRedact || node.valueRedacted || !node.enabled
              ? 'unknown'
              : hasMacAccessibleName || hasSubtreeVisibleText
                ? 'present'
                : isMacIconButton
                  ? 'empty'
                  : 'present'
            : undefined;
        const atom: VisualAtom = {
          id: atomId,
          kind: mapping.kind,
          subKind: mapping.subKind,
          tag: shortRole(node.role),
          label: displayLabel,
          ...(effectiveAtomText !== undefined ? { text: effectiveAtomText } : {}),
          selector,
          ...(node.identifier ? { testId: node.identifier } : {}),
          regionId: nextRegionId,
          ...(nextFixedOverlayGroupId ? { fixedOverlayGroupId: nextFixedOverlayGroupId } : {}),
          ancestorAtomIds: ctx.ancestorAtomIds,
          directParentId: ctx.directParentId,
          ...(nextInPageHeader ? { inPageHeader: true } : {}),
          ...(nextInNavContainer ? { inNavContainer: true } : {}),
          ...(nextInAsideContainer ? { inAsideContainer: true } : {}),
          ...(ctx.inListContainer && mapping.kind === 'control' ? { insideScrollWrapper: true } : {}),
          ...(node.focused ? { isActiveElement: true } : {}),
          ...(effectiveControlTag ? { controlTag: effectiveControlTag } : {}),
          ...(isMacIconButton ? { isGraphicControl: true } : {}),
          ...(isMacCircularIcon ? { isCircularControl: true } : {}),
          ...(macAccessibleNameState !== undefined
            ? { accessibleNameState: macAccessibleNameState }
            : {}),
          ...(mapping.hasDistinctSurface !== undefined
            ? { hasDistinctSurface: mapping.hasDistinctSurface }
            : {}),
          ...(mapping.isLeftAlignedContent ? { isLeftAlignedContent: true } : {}),
          ...(mapping.kind === 'control' && !node.enabled ? { isDisabled: true } : {}),
          ...(typo ? { fontSizePx: typo.fontSize } : {}),
          ...(typo?.fontWeight !== undefined ? { fontWeight: typo.fontWeight } : {}),
          ...(typo?.lineHeight !== undefined ? { lineHeightPx: typo.lineHeight } : {}),
          ...(typo?.lineCount !== undefined ? { lineCount: typo.lineCount } : {}),
          rect,
          ...(isClippedRect ? { hitRect: node.frameLocalPt } : {}),
          ...(visualRect ? { visualRect } : {}),
          ...(isClippedRect ? { visibleRect: node.clippedLocalPt } : {}),
          ...(visualRect || isClippedRect
            ? {
                boundsEvidence: {
                  layout: 'accessibility-tree',
                  ...(isClippedRect ? { hit: 'accessibility-tree', visible: 'accessibility-tree' } : {}),
                  ...(visualRect ? { visual: 'accessibility-tree' } : {}),
                },
              }
            : {}),
        };
        atoms.push(atom);
        nextAncestors = [...ctx.ancestorAtomIds, atomId];
        if (mapping.kind === 'control' && mapping.subKind !== 'label') {
          nextInsideInteractiveOwner = true;
        }
      } else {
        adapterAtomsTruncated = true;
      }
    }

    if (typo && hasPositiveArea && (safeText || mapping?.subKind === 'field')) {
      typography.push({
        typography: typo,
        source: 'ax-attributed',
        unit: 'pt',
        atomId: emittedAtomId,
        rect,
        visualRect,
        visibleRect:
          node.clippedLocalPt.width < node.frameLocalPt.width - 0.5 ||
          node.clippedLocalPt.height < node.frameLocalPt.height - 0.5
            ? node.clippedLocalPt
            : undefined,
        selector,
        label: safeText ?? displayLabel,
        tag: shortRole(node.role),
        regionId: nextRegionId,
        ...(nextFixedOverlayGroupId ? { fixedOverlayGroupId: nextFixedOverlayGroupId } : {}),
        groupContainerId: ctx.directParentId,
        subKind: mapping?.subKind,
        controlTag: emittedControlTag,
        inNavContainer: nextInNavContainer,
        inAsideContainer: nextInAsideContainer,
        inOverlay: Boolean(nextFixedOverlayGroupId),
        inCard: ctx.ancestorAtomIds.length > 0,
        inCardHeader: nextInPageHeader,
        hasDistinctSurface: mapping?.hasDistinctSurface ?? (visualRect ? true : undefined),
        isSelected: node.selected === true,
        isDisabled: !node.enabled,
        ...(emittedIsGraphicControl ? { isGraphicControl: true } : {}),
      });
    }

    if (shouldRedact) {
      return;
    }

    const childCtx: WalkContext = {
      regionId: nextRegionId,
      ...(nextFixedOverlayGroupId ? { fixedOverlayGroupId: nextFixedOverlayGroupId } : {}),
      ancestorAtomIds: nextAncestors,
      directParentId: node.id,
      inPageHeader: nextInPageHeader,
      inNavContainer: nextInNavContainer,
      inAsideContainer: nextInAsideContainer,
      inListContainer: nextInListContainer,
      insideInteractiveOwner: nextInsideInteractiveOwner,
    };

    let sampledRows = 0;
    const occludedIndices = findOccludedSiblingIndices(
      node.children.map((child) => ({
        rect: geometryRectMode === 'unclipped' ? child.frameLocalPt : child.clippedLocalPt,
        visible: true,
        opaque: child.isOpaque === true,
      })),
    );
    for (let i = 0; i < node.children.length; i++) {
      if (occludedIndices.has(i)) continue;
      const child = node.children[i];
      if (isListNode && (child.role === 'AXRow' || child.role === 'AXCell')) {
        if (sampledRows >= maxRowsPerList) {
          rowsTruncated = true;
          continue;
        }
        sampledRows += 1;
        virtualItemsSampled += 1;
      }
      walk(child, childCtx);
    }
  };

  walk(response.root, {
    regionId: 'region-content',
    ancestorAtomIds: [],
    directParentId: response.root.id,
    inPageHeader: false,
    inNavContainer: false,
    inAsideContainer: false,
    inListContainer: false,
    insideInteractiveOwner: false,
  });

  const pageMeta: PageDomMeta = {
    ...(hasDockedSidebar ? { hasDockedSidebar: true } : {}),
    ...(containerOverflows.length > 0 ? { containerOverflows } : {}),
    ...(separatorRects.length > 0 ? { separatorRects } : {}),
  };

  return {
    atoms,
    typographySamples: typography.samples,
    typographyTruncated: typography.truncated,
    clippedNodes,
    pageMeta,
    adapterRedactedNodeCount,
    adapterAtomsTruncated,
    rowsTruncated,
    virtualItemsSampled,
  };
}
