import { resolve } from 'node:path';
import { round2 } from '../../core/geometry.js';
import { decodePng, framePixels, MAX_PNG_INPUT_BYTES, type PixelImage } from '../../core/png-codec.js';
import { readBoundedFileBuffer } from '../native-xml-scanner.js';
import type { VisualAtom } from '../../core/types/atom.js';
import type { AtomKind, DeviceInfo } from '../../core/types/base.js';
import type { BoxRect } from '../../core/types/bounds.js';
import type { PerfStats } from '../../core/types/l0/metrics.js';
import type { ContainerOverflowSignal, PageDomMeta } from '../../core/types/signals.js';
import {
  getParserRedactedNodeCount,
  hasUnredactedMacOSNodeContent,
  parseMacOSCaptureResponse,
  redactMacOSAXNodeTree,
  shouldRedactMacOSNode,
  validateClippedLocalPtAgainstWindow,
} from './protocol.js';
import {
  MACOS_CAPTURE_SCHEMA_VERSION,
  MACOS_PLATFORM,
  MACOS_UNIT,
  MAX_MACOS_ATOMS,
  MAX_MACOS_CAPTURE_BYTES,
  MacOSCaptureAdapterError,
  type MacOSAdaptOptions,
  type MacOSAdaptResult,
  type MacOSAXNodeSnapshot,
  type MacOSCaptureResponse,
  type MacOSCaptureSnapshot,
  type MacOSClippedEdgeOverflow,
  type MacOSClippedNodeEvidence,
  type MacOSOfflineLoadOptions,
  type MacOSWindowMetadata,
} from './types.js';

const CLIP_OVERFLOW_TOLERANCE_PT = 0.5;
const PHYSICAL_PIXEL_ROUNDING_TOLERANCE_PX = 2;
const LOGICAL_SIZE_TOLERANCE_PT = 0.5;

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

function buildDisplayLabel(
  node: MacOSAXNodeSnapshot,
  safeText: string | undefined,
): string {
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

function isSidebarListContainer(
  node: MacOSAXNodeSnapshot,
  window: MacOSWindowMetadata,
): boolean {
  if (node.roleCategory !== 'list' && node.role !== 'AXOutline' && node.role !== 'AXList') {
    return false;
  }
  const rect = node.clippedLocalPt;
  const contentHeight = Math.max(1, window.contentRectLocalPt.height);
  const nearLeft = rect.left <= 32;
  const nearRight = window.frameLocalPt.right - rect.right <= 32;
  const reasonableWidth = rect.width >= 100 && rect.width <= Math.min(360, window.frameLocalPt.width * 0.45);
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
        hasDistinctSurface: node.role === 'AXButton' || node.role === 'AXPopUpButton' || node.role === 'AXMenuButton',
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
    case 'text': {
      const hasText = Boolean(node.title?.trim() || node.label?.trim() || (!node.valueRedacted && node.value?.trim()));
      if (!hasText) return null;
      return {
        kind: 'control',
        subKind: 'label',
        controlTag: 'text',
        isLeftAlignedContent: true,
      };
    }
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

export interface ValidatedMacOSScreenshot {
  readonly decoded: PixelImage;
  readonly scaleFactor: number;
  readonly screenSizePx: { readonly width: number; readonly height: number };
}

function assertPhysicalPixelsMatchScale(
  widthPx: number,
  heightPx: number,
  window: MacOSWindowMetadata,
  expectedScale: number,
  sourceLabel: string,
  scaleLabel: string,
): void {
  const expectedW = window.frameLocalPt.width * expectedScale;
  const expectedH = window.frameLocalPt.height * expectedScale;
  if (
    Math.abs(widthPx - expectedW) > PHYSICAL_PIXEL_ROUNDING_TOLERANCE_PX ||
    Math.abs(heightPx - expectedH) > PHYSICAL_PIXEL_ROUNDING_TOLERANCE_PX
  ) {
    throw new MacOSCaptureAdapterError(
      'screenshot_dimension_mismatch',
      `${sourceLabel} dimensions ${widthPx}x${heightPx}px do not match ${scaleLabel} (${expectedScale}x on ${window.frameLocalPt.width}x${window.frameLocalPt.height}pt -> expected ~${Math.round(expectedW)}x${Math.round(expectedH)}px)`,
      {
        details: {
          actualWidth: String(widthPx),
          actualHeight: String(heightPx),
          expectedWidth: String(Math.round(expectedW)),
          expectedHeight: String(Math.round(expectedH)),
          expectedScale: String(expectedScale),
        },
      },
    );
  }
}

function validateScreenshotMetadataAgainstWindow(
  response: MacOSCaptureResponse,
  window: MacOSWindowMetadata,
): void {
  const windowScale = window.coordinateSpace.scaleFactor;
  const logicalSize = response.screenshot.logicalSizePt;
  if (logicalSize) {
    if (
      Math.abs(logicalSize.width - window.frameLocalPt.width) > LOGICAL_SIZE_TOLERANCE_PT ||
      Math.abs(logicalSize.height - window.frameLocalPt.height) > LOGICAL_SIZE_TOLERANCE_PT
    ) {
      throw new MacOSCaptureAdapterError(
        'screenshot_dimension_mismatch',
        `Screenshot logicalSizePt ${logicalSize.width}x${logicalSize.height}pt does not match window frameLocalPt ${window.frameLocalPt.width}x${window.frameLocalPt.height}pt`,
        {
          details: {
            screenshotWidthPt: String(logicalSize.width),
            screenshotHeightPt: String(logicalSize.height),
            windowWidthPt: String(window.frameLocalPt.width),
            windowHeightPt: String(window.frameLocalPt.height),
          },
        },
      );
    }
  }

  const declaredPx = response.screenshot.physicalSizePx;
  if (declaredPx) {
    assertPhysicalPixelsMatchScale(
      declaredPx.width,
      declaredPx.height,
      window,
      windowScale,
      'Screenshot metadata physicalSizePx',
      'window coordinateSpace.scaleFactor',
    );
  }

  const declaredScale = response.screenshot.scaleFactor;
  if (declaredScale !== null) {
    const scaledW = Math.round(window.frameLocalPt.width * declaredScale);
    const scaledH = Math.round(window.frameLocalPt.height * declaredScale);
    assertPhysicalPixelsMatchScale(
      scaledW,
      scaledH,
      window,
      windowScale,
      'Screenshot metadata scaleFactor',
      'window coordinateSpace.scaleFactor',
    );
  }
}

/**
 * Validates an explicitly caller-supplied PNG buffer against the macOS window's logical pt bounds,
 * `window.coordinateSpace.scaleFactor`, and any declared screenshot physical dimensions in the protocol payload.
 */
export function validateExplicitMacOSScreenshotPng(
  pngBuffer: Buffer,
  response: MacOSCaptureResponse,
): ValidatedMacOSScreenshot {
  if (!Buffer.isBuffer(pngBuffer) || pngBuffer.byteLength === 0) {
    throw new MacOSCaptureAdapterError(
      'invalid_screenshot_png',
      'Explicit screenshot PNG buffer must be a non-empty Buffer',
    );
  }
  if (pngBuffer.byteLength > MAX_PNG_INPUT_BYTES) {
    throw new MacOSCaptureAdapterError(
      'invalid_screenshot_png',
      `Explicit screenshot PNG size ${pngBuffer.byteLength} bytes exceeds limit ${MAX_PNG_INPUT_BYTES} bytes`,
    );
  }

  let decoded: PixelImage;
  try {
    decoded = decodePng(pngBuffer);
  } catch (err) {
    throw new MacOSCaptureAdapterError(
      'invalid_screenshot_png',
      `Failed to decode explicit screenshot PNG: ${err instanceof Error ? err.message : String(err)}`,
      { cause: err },
    );
  }

  const window = response.window;
  if (!window) {
    throw new MacOSCaptureAdapterError(
      'invalid_payload',
      'Cannot validate screenshot PNG without window metadata',
    );
  }

  validateScreenshotMetadataAgainstWindow(response, window);

  const declaredPx = response.screenshot.physicalSizePx;
  if (
    declaredPx &&
    (decoded.width !== declaredPx.width || decoded.height !== declaredPx.height)
  ) {
    throw new MacOSCaptureAdapterError(
      'screenshot_dimension_mismatch',
      `Explicit PNG dimensions ${decoded.width}x${decoded.height}px do not match capture metadata ${declaredPx.width}x${declaredPx.height}px`,
      {
        details: {
          actualWidth: String(decoded.width),
          actualHeight: String(decoded.height),
          expectedWidth: String(declaredPx.width),
          expectedHeight: String(declaredPx.height),
        },
      },
    );
  }

  const logicalW = window.frameLocalPt.width;
  const logicalH = window.frameLocalPt.height;
  const scaleX = decoded.width / logicalW;
  const scaleY = decoded.height / logicalH;

  if (!Number.isFinite(scaleX) || !Number.isFinite(scaleY) || scaleX <= 0 || scaleX > 10 || scaleY <= 0 || scaleY > 10) {
    throw new MacOSCaptureAdapterError(
      'screenshot_dimension_mismatch',
      `Derived PNG scale (${round2(scaleX)}x, ${round2(scaleY)}x) is outside valid range (0, 10]`,
    );
  }

  const windowScale = window.coordinateSpace.scaleFactor;
  assertPhysicalPixelsMatchScale(
    decoded.width,
    decoded.height,
    window,
    windowScale,
    'Explicit PNG',
    'window coordinateSpace.scaleFactor',
  );

  if (response.screenshot.scaleFactor !== null) {
    assertPhysicalPixelsMatchScale(
      decoded.width,
      decoded.height,
      window,
      response.screenshot.scaleFactor,
      'Explicit PNG',
      'screenshot.scaleFactor',
    );
  }

  return {
    decoded,
    scaleFactor: round2(scaleX),
    screenSizePx: { width: decoded.width, height: decoded.height },
  };
}

interface WalkContext {
  readonly regionId: string;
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
    throw new RangeError(`geometryRectMode must be "clipped" or "unclipped", got "${String(geometryRectMode)}"`);
  }
  const maxRowsPerList = validateIntOption('maxRowsPerList', options.maxRowsPerList, 1, 500, 20);
  const maxAtoms = validateIntOption('maxAtoms', options.maxAtoms, 1, MAX_MACOS_ATOMS, 1200);
  const redactInputValues = options.redactInputValues ?? true;

  const window = response.window;
  const atoms: VisualAtom[] = [];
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

    const nextInPageHeader = ctx.inPageHeader || node.inTitlebar || node.roleCategory === 'titlebar';
    const nextInNavContainer =
      ctx.inNavContainer ||
      node.inToolbar ||
      node.inNavigation ||
      node.roleCategory === 'toolbar' ||
      node.roleCategory === 'navigation';
    const nextInAsideContainer = ctx.inAsideContainer || isSidebar;
    const isListNode = node.roleCategory === 'list' || node.role === 'AXList' || node.role === 'AXOutline';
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

    if (node.isClippedByWindow && node.roleCategory !== 'window') {
      const overflowEdges = computeWindowOverflowEdges(node.frameLocalPt, window.frameLocalPt);
      if (overflowEdges.length > 0) {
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
    const mapping =
      hasPositiveArea && !(ctx.insideInteractiveOwner && node.roleCategory === 'text')
        ? classifyAtomMapping(
            node,
            ctx.inListContainer,
            shouldRedact ? false : hasDirectInteractiveChild(node),
          )
        : null;

    let nextAncestors = ctx.ancestorAtomIds;
    let nextInsideInteractiveOwner = ctx.insideInteractiveOwner;

    if (mapping) {
      if (atoms.length < maxAtoms) {
        const atomId = `macos-${node.id}`;
        const atom: VisualAtom = {
          id: atomId,
          kind: mapping.kind,
          subKind: mapping.subKind,
          tag: shortRole(node.role),
          label: displayLabel,
          ...(safeText !== undefined ? { text: safeText } : {}),
          selector,
          ...(node.identifier ? { testId: node.identifier } : {}),
          regionId: nextRegionId,
          ancestorAtomIds: ctx.ancestorAtomIds,
          directParentId: ctx.directParentId,
          ...(nextInPageHeader ? { inPageHeader: true } : {}),
          ...(nextInNavContainer ? { inNavContainer: true } : {}),
          ...(nextInAsideContainer ? { inAsideContainer: true } : {}),
          ...(mapping.controlTag ? { controlTag: mapping.controlTag } : {}),
          ...(mapping.hasDistinctSurface !== undefined
            ? { hasDistinctSurface: mapping.hasDistinctSurface }
            : {}),
          ...(mapping.isLeftAlignedContent ? { isLeftAlignedContent: true } : {}),
          ...(mapping.kind === 'control' && !node.enabled ? { isDisabled: true } : {}),
          rect,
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

    // Never traverse descendants of redacted inputs so child AXStaticText/AXHeading values cannot leak
    if (shouldRedact) {
      return;
    }

    const childCtx: WalkContext = {
      regionId: nextRegionId,
      ancestorAtomIds: nextAncestors,
      directParentId: node.id,
      inPageHeader: nextInPageHeader,
      inNavContainer: nextInNavContainer,
      inAsideContainer: nextInAsideContainer,
      inListContainer: nextInListContainer,
      insideInteractiveOwner: nextInsideInteractiveOwner,
    };

    let sampledRows = 0;
    for (const child of node.children) {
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
  };

  return {
    atoms,
    clippedNodes,
    pageMeta,
    adapterRedactedNodeCount,
    adapterAtomsTruncated,
    rowsTruncated,
    virtualItemsSampled,
  };
}

/**
 * Converts a validated Protocol 1.0.0 `MacOSCaptureResponse` into a single-window `MacOSCaptureSnapshot`.
 * Throws `MacOSCaptureAdapterError` on `status === 'error'` or invalid explicit PNG input.
 */
export function buildMacOSSnapshot(
  response: MacOSCaptureResponse,
  options: MacOSAdaptOptions = {},
): MacOSCaptureSnapshot {
  const redactInputValues = options.redactInputValues ?? true;
  const sanitizedForError = (): MacOSCaptureResponse => {
    if (!response.root) return response;
    const { node } = redactMacOSAXNodeTree(response.root, redactInputValues);
    return node === response.root ? response : { ...response, root: node };
  };

  if (response.status === 'error') {
    const err = response.error;
    throw new MacOSCaptureAdapterError(
      err?.code ?? 'capture_error_response',
      err?.message ?? 'macOS capture helper returned error status',
      {
        details: err?.details ?? undefined,
        captureResponse: sanitizedForError(),
      },
    );
  }

  if (!response.window || !response.root || !response.stats) {
    throw new MacOSCaptureAdapterError(
      'invalid_payload',
      `macOS capture response with status "${response.status}" is missing window, root, or stats`,
      { captureResponse: sanitizedForError() },
    );
  }

  const window = response.window;
  const stats = response.stats;

  let validatedPng: ValidatedMacOSScreenshot | undefined;
  if (options.screenshotPng !== undefined) {
    validatedPng = validateExplicitMacOSScreenshotPng(options.screenshotPng, response);
    framePixels(options)?.set(options.screenshotPng, validatedPng.decoded);
  } else {
    validateScreenshotMetadataAgainstWindow(response, window);
  }

  const extracted = extractMacOSAtoms(response, options);

  const scaleFactor =
    validatedPng?.scaleFactor ??
    response.screenshot.scaleFactor ??
    window.coordinateSpace.scaleFactor ??
    response.display?.backingScaleFactor ??
    1;

  const screenSizePx =
    validatedPng?.screenSizePx ??
    (response.screenshot.physicalSizePx
      ? {
          width: response.screenshot.physicalSizePx.width,
          height: response.screenshot.physicalSizePx.height,
        }
      : undefined);

  const viewportWidth = Math.round(window.frameLocalPt.width);
  const viewportHeight = Math.round(window.frameLocalPt.height);
  const windowLabel = window.title.trim() || window.appName?.trim() || `Window ${window.windowId}`;

  const target =
    options.target ??
    `macos://${window.bundleId ?? `pid-${window.pid}`}/window/${window.windowId}`;

  const screenshotError =
    response.screenshot.failureReason ??
    (response.status === 'degraded'
      ? `Screenshot unavailable (${response.screenshot.status})`
      : undefined);

  const deviceInfo: DeviceInfo = {
    id: `${window.pid}:${window.windowId}`,
    name: window.appName ?? window.bundleId ?? undefined,
    driver: 'macos-ax-screencapturekit',
    ...(screenshotError ? { screenshotError } : {}),
  };

  const prunedSubtrees =
    stats.prunedHiddenCount +
    stats.prunedOffscreenCount +
    stats.prunedDepthCount +
    stats.prunedNodeCapCount;

  const perfStats: Partial<PerfStats> = {
    domNodesVisited: stats.nodesVisited,
    samplingTruncated: stats.truncated || extracted.adapterAtomsTruncated || extracted.rowsTruncated,
    prunedSubtrees,
    ...(extracted.virtualItemsSampled > 0
      ? { virtualItemsSampled: extracted.virtualItemsSampled }
      : {}),
    atomsExtracted: extracted.atoms.length,
    extractTimeMs: stats.elapsedMs,
  };

  return {
    platform: MACOS_PLATFORM,
    unit: MACOS_UNIT,
    scaleFactor,
    ...(screenSizePx ? { screenSizePx } : {}),
    target,
    title: windowLabel,
    viewport: {
      id: `macos-window-${window.windowId}`,
      label: `${windowLabel} (${viewportWidth}×${viewportHeight}pt)`,
      width: viewportWidth,
      height: viewportHeight,
    },
    atoms: extracted.atoms,
    ...(extracted.pageMeta.hasDockedSidebar || extracted.pageMeta.containerOverflows
      ? { pageMeta: extracted.pageMeta }
      : {}),
    ...(validatedPng ? { rawScreenshotPng: options.screenshotPng } : {}),
    stats: perfStats,
    deviceInfo,
    macos: {
      schemaVersion: MACOS_CAPTURE_SCHEMA_VERSION,
      status: response.status,
      capturedAt: response.capturedAt,
      permissions: response.permissions,
      display: response.display,
      displays: response.displays,
      window,
      screenshot: response.screenshot,
      screenshotValidated: Boolean(validatedPng),
      truncation: {
        truncated: stats.truncated,
        ...(stats.truncationReason ? { reason: stats.truncationReason } : {}),
        nodesVisited: stats.nodesVisited,
        nodesEmitted: stats.nodesEmitted,
        prunedHiddenCount: stats.prunedHiddenCount,
        prunedOffscreenCount: stats.prunedOffscreenCount,
        prunedDepthCount: stats.prunedDepthCount,
        prunedNodeCapCount: stats.prunedNodeCapCount,
        maxDepthReached: stats.maxDepthReached,
        adapterAtomsTruncated: extracted.adapterAtomsTruncated,
      },
      privacy: {
        redactInputValuesRequested: response.request.redactInputValues,
        redactedValueCount: stats.redactedValueCount,
        adapterRedactedNodeCount: extracted.adapterRedactedNodeCount,
      },
      clippedNodes: extracted.clippedNodes,
      warnings: response.warnings,
    },
  };
}

/**
 * Non-throwing convenience wrapper for SDK / CLI / MCP callers.
 * Parses (if raw string/Buffer/unknown) and adapts into a discriminated `MacOSAdaptResult`.
 */
export function adaptMacOSCaptureResponse(
  input: string | Buffer | MacOSCaptureResponse | unknown,
  options: MacOSAdaptOptions & { readonly parseOptions?: { readonly maxBytes?: number; readonly maxDepth?: number; readonly maxNodes?: number; readonly redactInputValues?: boolean } } = {},
): MacOSAdaptResult {
  const redactInputValues =
    options.redactInputValues ?? options.parseOptions?.redactInputValues ?? true;
  let response: MacOSCaptureResponse | undefined;
  try {
    response = parseMacOSCaptureResponse(input, {
      ...options.parseOptions,
      redactInputValues,
    });
    const snapshot = buildMacOSSnapshot(response, {
      ...options,
      redactInputValues,
    });
    return {
      ok: true,
      degraded: response.status === 'degraded',
      snapshot,
      response,
    };
  } catch (err) {
    const adapterErr =
      err instanceof MacOSCaptureAdapterError
        ? err
        : new MacOSCaptureAdapterError(
            'invalid_payload',
            err instanceof Error ? err.message : String(err),
            { captureResponse: response, cause: err },
          );
    return {
      ok: false,
      error: adapterErr,
      response: adapterErr.captureResponse ?? response,
      permissions: (adapterErr.captureResponse ?? response)?.permissions,
      warnings: (adapterErr.captureResponse ?? response)?.warnings ?? [],
    };
  }
}

/**
 * Offline macOS snapshot loader.
 * Reads `captureJsonPath` (bounded to 20MB) and ONLY reads `screenshotPath` when explicitly supplied by the caller.
 * `screenshot.filePath` embedded inside the JSON is treated as untrusted metadata and is never opened.
 */
export async function loadMacOSOfflineSnapshot(
  options: MacOSOfflineLoadOptions,
): Promise<MacOSCaptureSnapshot> {
  const jsonPath = resolve(options.captureJsonPath);
  const maxBytes = options.parseOptions?.maxBytes ?? MAX_MACOS_CAPTURE_BYTES;
  let rawJson: string;
  try {
    rawJson = (
      await readBoundedFileBuffer(jsonPath, maxBytes, 'macOS capture JSON file', {
        allowEmpty: true,
      })
    ).toString('utf8');
  } catch (err) {
    if (err instanceof RangeError) {
      throw new MacOSCaptureAdapterError('payload_too_large', err.message);
    }
    throw err;
  }
  const redactInputValues =
    options.redactInputValues ?? options.parseOptions?.redactInputValues ?? true;
  const response = parseMacOSCaptureResponse(rawJson, {
    ...options.parseOptions,
    redactInputValues,
  });

  let screenshotPng: Buffer | undefined;
  if (options.screenshotPath !== undefined) {
    const pngPath = resolve(options.screenshotPath);
    try {
      screenshotPng = await readBoundedFileBuffer(
        pngPath,
        MAX_PNG_INPUT_BYTES,
        'Explicit screenshot PNG file',
      );
    } catch (err) {
      if (err instanceof RangeError) {
        throw new MacOSCaptureAdapterError('invalid_screenshot_png', err.message);
      }
      throw err;
    }
  }

  return buildMacOSSnapshot(response, {
    ...options,
    screenshotPng,
  });
}
