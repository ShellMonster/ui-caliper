import { execFile } from 'node:child_process';
import { createReadStream } from 'node:fs';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { promisify } from 'node:util';
import { validateLayoutMargins } from '../../core/guidelines.js';
import { round2 } from '../../core/geometry.js';
import { normalizeReportLang, pickLang } from '../../core/i18n.js';
import { decodePng, framePixels, MAX_PNG_INPUT_BYTES, type PixelImage } from '../../core/png-codec.js';
import type { VisualAtom } from '../../core/types/atom.js';
import type { AtomKind, LayerKind, ReportLang } from '../../core/types/base.js';
import type { BoxRect, LayoutMargins, SnapshotSafeArea } from '../../core/types/bounds.js';
import type { CaptureSnapshot } from '../../core/types/observation.js';
import type { LayerMeta } from '../../core/types/scope.js';
import {
  computeSharedFrameOpticalOcclusions,
  type NativeLayerOcclusionNode,
} from '../native-layer-occlusions.js';
import {
  applyNativeElementBounds,
  applyNativeElementBoundsAcrossLayers,
  computeClippedVisibleRect,
  intersectClipBounds,
  isFullyClippedByBounds,
  normalizeNativeCaptureMeasurements,
  resolveNativeSafeArea,
  type ClipBounds,
  type NativeCaptureMeasurements,
} from '../native-bounds-evidence.js';

import {
  DEFAULT_MAX_NATIVE_TREE_BYTES,
  DEFAULT_MAX_NATIVE_TREE_DEPTH,
  DEFAULT_MAX_NATIVE_TREE_NODES,
  readBoundedFileBuffer,
  scanBoundedXmlTree,
  type BoundedXmlNode,
} from '../native-xml-scanner.js';

const execFileAsync = promisify(execFile);

export const MAX_IOS_TREE_BYTES = DEFAULT_MAX_NATIVE_TREE_BYTES;
const MAX_TREE_DEPTH = DEFAULT_MAX_NATIVE_TREE_DEPTH;
const MAX_TREE_NODES = DEFAULT_MAX_NATIVE_TREE_NODES;

export interface IosParseOptions {
  /** Logical screen width in pt (inferred from root/Application node if omitted). */
  readonly screenWidthPt?: number;
  /** Logical screen height in pt (inferred from root/Application node if omitted). */
  readonly screenHeightPt?: number;
  /** Cap sampled rows/cells per Table / CollectionView / ScrollView list. Default: 20 */
  readonly maxRowsPerList?: number;
  /** Hard cap on extracted atoms. Default: 1200 */
  readonly maxAtoms?: number;
  /** Optional display scale factor used only when `nativeMeasurements.units === 'physical'`. Default: 3 */
  readonly scaleFactor?: number;
  /** Report language for generated base layer labels (`'zh'` default or `'en'`). */
  readonly lang?: ReportLang;
  /** Optional caller-supplied native window insets or per-element view bounds measurements. */
  readonly nativeMeasurements?: NativeCaptureMeasurements;
  readonly layoutMargins?: LayoutMargins;
}

export interface IosParseResult {
  readonly layoutMargins?: LayoutMargins;
  readonly viewport: { readonly width: number; readonly height: number };
  readonly atoms: VisualAtom[];
  readonly safeArea?: SnapshotSafeArea;
  readonly stats: {
    readonly domNodesVisited: number;
    readonly prunedSubtrees: number;
    readonly virtualItemsSampled: number;
    readonly samplingTruncated?: boolean;
    readonly extractTimeMs: number;
  };
}

export interface IosLayerParseResult extends IosParseResult {
  readonly layer: LayerMeta;
}

export interface IosCaptureOptions {
  /** Simulator UDID, physical device UDID, or 'booted'. Default: 'booted' */
  readonly udid?: string;
  /** Preferred accessibility tree driver: 'auto' | 'wda' | 'idb'. Default: 'auto' */
  readonly driver?: 'auto' | 'wda' | 'idb';
  /** WebDriverAgent base URL when using WDA driver. Default: 'http://127.0.0.1:8100' */
  readonly wdaUrl?: string;
  /** Command / HTTP timeout in ms (1000..120000). Default: 15000 */
  readonly timeoutMs?: number;
  /** Custom parse options. */
  readonly parseOptions?: Omit<IosParseOptions, 'screenWidthPt' | 'screenHeightPt'>;
  /** Optional caller-supplied native window insets or per-element view bounds measurements. */
  readonly nativeMeasurements?: NativeCaptureMeasurements;
  readonly layoutMargins?: LayoutMargins;
  /** Optional dependency injection hooks for testing screenshot/tree drivers without real hardware. */
  readonly _hooks?: {
    readonly fetchWdaTree?: (wdaUrl: string, timeoutMs: number) => Promise<string>;
    readonly fetchWdaScreenshot?: (wdaUrl: string, timeoutMs: number) => Promise<Buffer>;
    readonly fetchIdbTree?: (udid: string, timeoutMs: number) => Promise<string>;
    readonly captureIdbScreenshot?: (udid: string, timeoutMs: number) => Promise<Buffer>;
    readonly captureSimctlScreenshot?: (udid: string, timeoutMs: number) => Promise<Buffer>;
    readonly isSimulatorUdid?: (udid: string, timeoutMs: number) => Promise<boolean>;
  };
}

interface NormalizedIosNode {
  readonly type: string;
  readonly name: string;
  readonly label: string;
  readonly value: string;
  readonly visible: boolean;
  readonly enabled: boolean;
  readonly frame: { readonly x: number; readonly y: number; readonly width: number; readonly height: number } | null;
  readonly children: NormalizedIosNode[];
}

function validateOptionalPositive(
  name: string,
  val: number | undefined,
  min: number,
  max: number,
): number | undefined {
  if (val === undefined) return undefined;
  if (typeof val !== 'number' || !Number.isFinite(val) || val < min || val > max) {
    throw new RangeError(`${name} must be a finite number in [${min}, ${max}], got ${String(val)}`);
  }
  return val;
}

function toBoxRect(f: { x: number; y: number; width: number; height: number }): BoxRect {
  const left = round2(f.x);
  const top = round2(f.y);
  const width = round2(f.width);
  const height = round2(f.height);
  return {
    left,
    top,
    right: round2(left + width),
    bottom: round2(top + height),
    width,
    height,
    midX: round2(left + width / 2),
    midY: round2(top + height / 2),
  };
}

function parseXmlBooleanAttr(value: string | undefined, defaultValue: boolean): boolean {
  if (value === undefined) return defaultValue;
  const normalized = value.trim().toLowerCase();
  if (normalized === 'false' || normalized === '0' || normalized === 'no') return false;
  if (normalized === 'true' || normalized === '1' || normalized === 'yes') return true;
  return defaultValue;
}

const IOS_XML_WRAPPERS = new Set(['AppiumAUT']);

function mapXmlNodeToIos(xmlNode: BoundedXmlNode): NormalizedIosNode {
  const attrs = xmlNode.attrs;
  const x = Number(attrs.x);
  const y = Number(attrs.y);
  const w = Number(attrs.width);
  const h = Number(attrs.height);
  const frame =
    Number.isFinite(x) &&
    Number.isFinite(y) &&
    Number.isFinite(w) &&
    Number.isFinite(h) &&
    w > 0 &&
    h > 0
      ? { x, y, width: w, height: h }
      : null;

  return {
    type: attrs.type ?? xmlNode.tag,
    name: (attrs.name ?? attrs.identifier ?? '').trim(),
    label: (attrs.label ?? '').trim(),
    value: (attrs.value ?? '').trim(),
    visible:
      parseXmlBooleanAttr(attrs.visible, true) && parseXmlBooleanAttr(attrs.isVisible, true),
    enabled:
      parseXmlBooleanAttr(attrs.enabled, true) && parseXmlBooleanAttr(attrs.isEnabled, true),
    frame,
    children: xmlNode.children.map(mapXmlNodeToIos),
  };
}

/**
 * Bounded XML scanner for WDA / XCUITest XML source.
 * Delegates to the shared bounded XML scanner (`scanBoundedXmlTree`).
 */
function parseWdaXml(xml: string): NormalizedIosNode[] {
  return scanBoundedXmlTree(xml, {
    label: 'iOS',
    maxBytes: MAX_IOS_TREE_BYTES,
    maxNodes: MAX_TREE_NODES,
    maxDepth: MAX_TREE_DEPTH,
    wrapperTags: IOS_XML_WRAPPERS,
  }).map(mapXmlNodeToIos);
}

function extractFrameFromJson(
  obj: Record<string, unknown>,
): { x: number; y: number; width: number; height: number } | null {
  const candidate = (obj.rect ?? obj.frame ?? obj.bounds) as Record<string, unknown> | undefined;
  if (candidate && typeof candidate === 'object') {
    const x = Number(candidate.x ?? candidate.left);
    const y = Number(candidate.y ?? candidate.top);
    const width = Number(
      candidate.width ??
        (candidate.right !== undefined && candidate.left !== undefined
          ? Number(candidate.right) - Number(candidate.left)
          : NaN),
    );
    const height = Number(
      candidate.height ??
        (candidate.bottom !== undefined && candidate.top !== undefined
          ? Number(candidate.bottom) - Number(candidate.top)
          : NaN),
    );
    if (
      Number.isFinite(x) &&
      Number.isFinite(y) &&
      Number.isFinite(width) &&
      Number.isFinite(height) &&
      width > 0 &&
      height > 0
    ) {
      return { x, y, width, height };
    }
  }
  return null;
}

function normalizeJsonNode(
  raw: unknown,
  state: { count: number },
  depth: number,
): NormalizedIosNode | null {
  if (!raw || typeof raw !== 'object') return null;
  if (depth >= MAX_TREE_DEPTH || state.count >= MAX_TREE_NODES) return null;
  state.count++;

  const obj = raw as Record<string, unknown>;
  const rawType = String(obj.type ?? obj.role ?? obj.className ?? 'Other');
  const rawChildren = Array.isArray(obj.children)
    ? obj.children
    : Array.isArray(obj.elements)
      ? obj.elements
      : [];
  const children: NormalizedIosNode[] = [];
  for (const c of rawChildren) {
    if (state.count >= MAX_TREE_NODES) break;
    const norm = normalizeJsonNode(c, state, depth + 1);
    if (norm) children.push(norm);
  }

  const visVal = obj.isVisible ?? obj.visible;
  const visible =
    visVal === undefined
      ? true
      : visVal === true || visVal === 1 || visVal === '1' || visVal === 'true';

  const enabledVal = obj.isEnabled ?? obj.enabled;
  const enabled =
    enabledVal === undefined
      ? true
      : enabledVal === true || enabledVal === 1 || enabledVal === '1' || enabledVal === 'true';

  const name = String(obj.AXUniqueId ?? obj.identifier ?? obj.name ?? '').trim();
  const label = String(obj.AXLabel ?? obj.label ?? obj.title ?? '').trim();
  const value = String(obj.AXValue ?? obj.value ?? '').trim();

  return {
    type: rawType,
    name,
    label,
    value,
    visible,
    enabled,
    frame: extractFrameFromJson(obj),
    children,
  };
}

function normalizeIosInput(raw: unknown, margins?: LayoutMargins): { roots: NormalizedIosNode[]; layoutMargins?: LayoutMargins } {
  if (margins !== undefined) validateLayoutMargins(margins);
  const result = (roots: NormalizedIosNode[]) => ({ roots, layoutMargins: margins });
  if (typeof raw === 'string') {
    if (Buffer.byteLength(raw, 'utf8') > MAX_IOS_TREE_BYTES) {
      throw new RangeError(`iOS tree payload exceeds size limit ${MAX_IOS_TREE_BYTES} bytes`);
    }
    const trimmed = raw.trim();
    if (!trimmed) return result([]);
    if (trimmed.startsWith('<')) {
      return result(parseWdaXml(trimmed));
    }
    return normalizeIosInput(JSON.parse(trimmed), margins);
  }
  const state = { count: 0 };
  if (Array.isArray(raw)) {
    const out: NormalizedIosNode[] = [];
    for (const item of raw) {
      if (state.count >= MAX_TREE_NODES) break;
      const n = normalizeJsonNode(item, state, 0);
      if (n) out.push(n);
    }
    return result(out);
  }
  if (raw && typeof raw === 'object') {
    const obj = raw as Record<string, unknown>;
    if (obj.layoutMargins !== undefined) {
      validateLayoutMargins(obj.layoutMargins);
      margins ??= obj.layoutMargins;
    }
    if (obj.value && typeof obj.value === 'object') {
      return normalizeIosInput(obj.value, margins);
    }
    const single = normalizeJsonNode(obj, state, 0);
    return result(single ? [single] : []);
  }
  return result([]);
}

function shortIosType(rawType: string): string {
  return rawType.replace(/^XCUIElementType/, '');
}

function isIosNoiseType(shortType: string): boolean {
  return /^(StatusBar|Keyboard|Key|TouchBar|MenuBar)$/i.test(shortType);
}

function isIosListContainer(shortType: string): boolean {
  return /^(Table|CollectionView|Outline)$/i.test(shortType);
}

function isIosClipContainer(shortType: string): boolean {
  return /^(ScrollView|Table|CollectionView|Outline|WebView)$/i.test(shortType);
}

/**
 * Extracts verifiable top safe-area inset from a visible full-width `XCUIElementTypeStatusBar`
 * anchored at the top edge. Never guesses notches, home indicators, keyboards, NavigationBar,
 * TabBar, Toolbar, or floating bars.
 */
function extractIosSafeAreaFromRoots(
  roots: readonly NormalizedIosNode[],
  vw: number,
  vh: number,
): SnapshotSafeArea | undefined {
  if (vw <= 0 || vh <= 0) return undefined;
  let top: number | undefined;
  let visited = 0;

  const inspect = (node: NormalizedIosNode) => {
    if (visited >= MAX_TREE_NODES) return;
    visited++;
    if (!node.visible) return;

    const shortType = shortIosType(node.type);
    if (/^StatusBar$/i.test(shortType) && node.frame) {
      const f = node.frame;
      const visLeft = Math.max(0, f.x);
      const visTop = Math.max(0, f.y);
      const visRight = Math.min(vw, f.x + f.width);
      const visBottom = Math.min(vh, f.y + f.height);
      const visibleSpanW = visRight - visLeft;
      const visibleSpanH = visBottom - visTop;
      const bottom = round2(visBottom);
      if (
        visibleSpanW > 0 &&
        visibleSpanH > 0 &&
        f.y <= 1.5 &&
        visTop <= 1.5 &&
        visibleSpanW >= vw * 0.6 &&
        bottom >= 4 &&
        bottom <= 200 &&
        bottom <= vh * 0.25
      ) {
        top = top === undefined ? bottom : Math.max(top, bottom);
      }
      return;
    }
    if (isIosNoiseType(shortType)) return;

    for (const child of node.children) {
      inspect(child);
    }
  };

  for (const root of roots) {
    inspect(root);
  }

  if (top === undefined) return undefined;
  return {
    insets: { top },
    source: 'accessibility-tree',
  };
}

function isIosRegionBoundary(shortType: string): boolean {
  return /^(NavigationBar|TabBar|Toolbar|Sheet|Alert|Popover|Dialog|Cell)$/i.test(shortType);
}

function isIosNavContainer(shortType: string): boolean {
  return /^(NavigationBar|TabBar|Toolbar)$/i.test(shortType);
}

const IOS_CONTROL_NODE_RE =
  /^(Button|TextField|SecureTextField|SearchField|SegmentedControl|Switch|Slider|Link|MenuItem|MenuButton|PopUpButton|Stepper|PickerWheel)$/i;

function isIosControlNode(shortType: string): boolean {
  return IOS_CONTROL_NODE_RE.test(shortType);
}

const IOS_WRAPPED_BUTTON_DISALLOWED_CHILD_RE =
  /^(Button|TextField|SecureTextField|SearchField|SegmentedControl|Switch|Slider|Link|MenuItem|MenuButton|PopUpButton|Stepper|PickerWheel|Cell|Group|Table|CollectionView|Outline)$/i;

const IOS_WIDE_CHAR_RE =
  /[\u1100-\u115F\u2E80-\uA4CF\uAC00-\uD7A3\uF900-\uFAFF\uFE10-\uFE6F\uFF00-\uFF60\uFFE0-\uFFE6]/;

function estimateWeightedTextLength(text: string): number {
  let weight = 0;
  for (const ch of text) {
    if (/\s/.test(ch)) {
      weight += 0.5;
    } else if (IOS_WIDE_CHAR_RE.test(ch)) {
      weight += 1.7;
    } else {
      weight += 1;
    }
  }
  return weight;
}

function inspectWrappedButtonChildren(
  node: NormalizedIosNode,
  parentRect: BoxRect,
): {
  readonly hasNestedInteractiveOrContainer: boolean;
  readonly hasLargeImage: boolean;
  readonly visibleStaticTextCount: number;
  readonly soleStaticText: string;
  readonly soleStaticTextFrame: { readonly y: number; readonly height: number } | null;
} {
  let visibleStaticTextCount = 0;
  let soleStaticText = '';
  let soleStaticTextFrame: { readonly y: number; readonly height: number } | null = null;
  let hasNestedInteractiveOrContainer = false;
  let hasLargeImage = false;

  const visit = (children: readonly NormalizedIosNode[]) => {
    for (const child of children) {
      if (hasNestedInteractiveOrContainer || hasLargeImage) return;
      const st = shortIosType(child.type);
      if (!child.visible || isIosNoiseType(st)) continue;
      if (IOS_WRAPPED_BUTTON_DISALLOWED_CHILD_RE.test(st)) {
        hasNestedInteractiveOrContainer = true;
        return;
      }
      if (/^Image$/i.test(st) && child.frame) {
        const imgW = child.frame.width;
        const imgH = child.frame.height;
        if (
          Math.max(imgW, imgH) > 64 ||
          imgH > parentRect.height * 0.45 ||
          imgW * imgH > parentRect.width * parentRect.height * 0.25
        ) {
          hasLargeImage = true;
          return;
        }
      }
      if (/^StaticText$/i.test(st)) {
        visibleStaticTextCount++;
        const text = child.label || child.value;
        if (visibleStaticTextCount === 1) {
          if (text) soleStaticText = text;
          if (child.frame && child.frame.height > 0) {
            soleStaticTextFrame = { y: child.frame.y, height: child.frame.height };
          }
        }
      }
      if (child.children.length > 0) {
        visit(child.children);
      }
    }
  };

  visit(node.children);
  return {
    hasNestedInteractiveOrContainer,
    hasLargeImage,
    visibleStaticTextCount,
    soleStaticText,
    soleStaticTextFrame,
  };
}

function resolveWrappedDynamicTypeButtonText(
  node: NormalizedIosNode,
  rect: BoxRect,
  vw: number,
  vh: number,
): string | null {
  const maxWrappedHeightPt = Math.min(220, vh * 0.35);
  if (rect.height <= 68 || rect.height > maxWrappedHeightPt || rect.width < 48) {
    return null;
  }
  if (rect.width >= vw * 0.95 && rect.height >= vh * 0.25) {
    return null;
  }
  const childInfo = inspectWrappedButtonChildren(node, rect);
  if (
    childInfo.hasNestedInteractiveOrContainer ||
    childInfo.hasLargeImage ||
    childInfo.visibleStaticTextCount > 1
  ) {
    return null;
  }
  const visibleText = (node.label || node.value || childInfo.soleStaticText).trim();
  if (visibleText.length === 0) {
    return null;
  }
  if (rect.height > 110 && childInfo.soleStaticTextFrame !== null) {
    const childHeight = childInfo.soleStaticTextFrame.height;
    const childMidY = childInfo.soleStaticTextFrame.y + childHeight / 2;
    const centerOffsetRatio = Math.abs(childMidY - rect.midY) / rect.height;
    if (
      childHeight < rect.height * 0.25 ||
      (childHeight < rect.height * 0.45 && centerOffsetRatio > 0.18)
    ) {
      return null;
    }
  }
  if (rect.height > 120 && !/[\r\n]/.test(visibleText)) {
    const innerWidth = Math.max(24, rect.width - 28);
    const minExpectedLines = Math.max(2, Math.ceil((rect.height - 28) / 56));
    const estimatedWrappedLines = Math.ceil((estimateWeightedTextLength(visibleText) * 28) / innerWidth);
    if (estimatedWrappedLines < minExpectedLines) {
      return null;
    }
  }
  return visibleText;
}

function detectIosOverlayKind(
  node: NormalizedIosNode,
): { readonly kind: LayerKind; readonly label: string } | null {
  const shortType = shortIosType(node.type);
  const label = node.label || node.name || shortType;
  if (/^Popover$/i.test(shortType)) {
    return { kind: 'popover', label };
  }
  if (/^Menu$/i.test(shortType)) {
    return { kind: 'menu', label };
  }
  if (/^Sheet$/i.test(shortType)) {
    return { kind: 'sheet', label };
  }
  if (/^(Alert|Dialog)$/i.test(shortType)) {
    return { kind: 'dialog', label };
  }
  return null;
}

function extractIosSubtreeAtoms(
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
  readonly domNodesVisited: number;
  readonly prunedSubtrees: number;
  readonly virtualItemsSampled: number;
  readonly samplingTruncated: boolean;
} {
  const { vw, vh, maxRowsPerList, maxAtoms, inOverlayLayer, skipOverlayRoots, allowRootNode } = params;
  let domNodesVisited = 0;
  let prunedSubtrees = 0;
  let virtualItemsSampled = 0;
  let samplingTruncated = false;
  let nextRegionId = 1;
  let nextAtomId = 1;
  const atoms: VisualAtom[] = [];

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
  ) => {
    if (atoms.length >= maxAtoms) { samplingTruncated = true; return; }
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
      /^Toolbar$/i.test(shortType) &&
      Boolean(frame && frame.height > Math.min(180, vh * 0.35));
    const isHeaderNode = inHeader || (/^(NavigationBar|Toolbar)$/i.test(shortType) && !isFullscreenToolbar);
    const isNavNode = inNavContainer || (isIosNavContainer(shortType) && !isFullscreenToolbar);
    let regionId = currentRegionId;
    if (parentIsList || (isIosRegionBoundary(shortType) && !isFullscreenToolbar)) {
      regionId = `reg-${nextRegionId++}`;
    }

    let kind: AtomKind | null = null;
    let subKind: VisualAtom['subKind'];
    let isPillCandidate = false;
    let isWrappedActionLink = false;

    let displayText = node.label || node.value || node.name;
    let nodeRect: BoxRect | undefined;
    if (frame) {
      const rect = toBoxRect(frame);
      nodeRect = rect;
      const isSafeAreaSliver = rect.height <= 8 && (rect.top < 20 || rect.bottom > vh - 20);
      if (!isSafeAreaSliver) {
        if (/^SegmentedControl$/i.test(shortType) && rect.height >= 24 && rect.height <= 56) {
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
          inOverlayLayer &&
          /^(MenuItem|MenuButton|PopUpButton)$/i.test(shortType) &&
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
            kind = 'control';
            subKind = rect.height <= 36 && !hasExplicitNewline ? 'pill' : 'button';
            isPillCandidate = Boolean(displayText) && rect.height <= 56 && !hasExplicitNewline;
            isWrappedActionLink = hasExplicitNewline;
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

      if (kind) {
        if (isFullyClippedByBounds(rect, clipBounds)) {
          prunedSubtrees++;
        } else {
          const atomId = `A-${nextAtomId++}`;
          const selector = node.name
            ? `${shortType}#${node.name}`
            : displayText
              ? `${shortType}[label="${displayText.slice(0, 32)}"]`
              : path;
          const label = displayText ? `${shortType} "${displayText.slice(0, 28)}"` : shortType;
          const visibleRect = computeClippedVisibleRect(rect, clipBounds);

          atoms.push({
            id: atomId,
            kind,
            subKind,
            tag: shortType,
            label,
            text: displayText || undefined,
            selector,
            testId: node.name || undefined,
            regionId,
            ancestorAtomIds: [...ancestorAtomIds],
            inCardHeader: isHeaderNode,
            inNavContainer: isNavNode || undefined,
            isPillCandidate: isPillCandidate || undefined,
            isWrappedActionLink: isWrappedActionLink || undefined,
            ...(kind === 'control' && !node.enabled ? { isDisabled: true } : {}),
            rect,
            ...(visibleRect ? { visibleRect } : {}),
            boundsEvidence: {
              layout: 'accessibility-tree',
              ...(visibleRect ? { visible: 'accessibility-tree' } : {}),
            },
          });
          ancestorAtomIds = [...ancestorAtomIds, atomId];
        }
      }
    }

    const thisIsList = isIosListContainer(shortType);
    const nextInControl = inControl || kind === 'control' || isIosControlNode(shortType);
    const childClipBounds =
      nodeRect && isIosClipContainer(shortType) && clipBounds
        ? intersectClipBounds(clipBounds, nodeRect)
        : clipBounds;
    for (let i = 0; i < node.children.length; i++) {
      if (atoms.length >= maxAtoms) { samplingTruncated = true; break; }
      walk(
        node.children[i],
        `${path}/${shortType}[${i}]`,
        regionId,
        ancestorAtomIds,
        isHeaderNode,
        isNavNode,
        nextInControl,
        thisIsList,
        i,
        childClipBounds,
      );
    }
  };

  const viewportClip: ClipBounds = { left: 0, top: 0, right: vw, bottom: vh };
  for (let i = 0; i < roots.length; i++) {
    walk(roots[i], `/${i}`, 'reg-root', [], false, false, false, false, 0, viewportClip);
  }

  return { atoms, domNodesVisited, prunedSubtrees, virtualItemsSampled, samplingTruncated };
}

function inferIosViewportFromBaseRoots(
  roots: readonly NormalizedIosNode[],
): { readonly vw: number; readonly vh: number } {
  let vw = 0;
  let vh = 0;
  const scan = (nodes: readonly NormalizedIosNode[]) => {
    for (const n of nodes) {
      if (!n.visible || detectIosOverlayKind(n)) continue;
      if (n.frame) {
        vw = Math.max(vw, n.frame.x + n.frame.width);
        vh = Math.max(vh, n.frame.y + n.frame.height);
        return;
      }
      if (vw <= 0 || vh <= 0) scan(n.children);
      if (vw > 0 && vh > 0) return;
    }
  };
  scan(roots);
  return { vw, vh };
}

function applyIosNativeMeasurements(
  atoms: readonly VisualAtom[],
  treeSafeArea: SnapshotSafeArea | undefined,
  nativeMeasurements: NativeCaptureMeasurements | undefined,
  scaleFactor: number,
): { readonly atoms: VisualAtom[]; readonly safeArea?: SnapshotSafeArea } {
  const normalized = normalizeNativeCaptureMeasurements(nativeMeasurements, scaleFactor);
  return {
    atoms: applyNativeElementBounds(atoms, normalized?.elementBounds),
    safeArea: resolveNativeSafeArea(normalized?.windowSafeAreaInsets, treeSafeArea),
  };
}

/**
 * Pure parser converting iOS Accessibility trees (WDA JSON, WDA XML, `idb ui describe-all` JSON,
 * or generic XCUITest JSON snapshots) into logical-pt `VisualAtom[]`.
 */
export function parseIosAccessibilityTree(
  rawTree: unknown,
  options: IosParseOptions = {},
): IosParseResult {
  const start = performance.now();
  const optVw = validateOptionalPositive('IosParseOptions.screenWidthPt', options.screenWidthPt, 100, 16_384);
  const optVh = validateOptionalPositive('IosParseOptions.screenHeightPt', options.screenHeightPt, 100, 16_384);
  const maxRowsPerList = Math.floor(
    validateOptionalPositive('IosParseOptions.maxRowsPerList', options.maxRowsPerList, 1, 200) ?? 20,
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

  const { roots, layoutMargins } = normalizeIosInput(rawTree, options.layoutMargins);
  const inferred = optVw && optVh ? { vw: optVw, vh: optVh } : inferIosViewportFromBaseRoots(roots);
  let vw = optVw ?? inferred.vw;
  let vh = optVh ?? inferred.vh;
  if (vw <= 0) vw = 393;
  if (vh <= 0) vh = 852;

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

  return {
    viewport: { width: round2(vw), height: round2(vh) },
    atoms,
    ...(layoutMargins && { layoutMargins }),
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

interface IosParsedLayersBundle {
  readonly layers: IosLayerParseResult[];
  readonly occlusionNodes: readonly NativeLayerOcclusionNode[];
}

function parseIosLayersWithRelations(
  rawTree: unknown,
  options: IosParseOptions = {},
): IosParsedLayersBundle {
  const start = performance.now();
  const optVw = validateOptionalPositive('IosParseOptions.screenWidthPt', options.screenWidthPt, 100, 16_384);
  const optVh = validateOptionalPositive('IosParseOptions.screenHeightPt', options.screenHeightPt, 100, 16_384);
  const maxRowsPerList = Math.floor(
    validateOptionalPositive('IosParseOptions.maxRowsPerList', options.maxRowsPerList, 1, 200) ?? 20,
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

  const { roots, layoutMargins } = normalizeIosInput(rawTree, options.layoutMargins);
  const inferred = optVw && optVh ? { vw: optVw, vh: optVh } : inferIosViewportFromBaseRoots(roots);
  let vw = optVw ?? inferred.vw;
  let vh = optVh ?? inferred.vh;
  if (vw <= 0) vw = 393;
  if (vh <= 0) vh = 852;

  interface FoundOverlay {
    readonly node: NormalizedIosNode;
    readonly kind: LayerKind;
    readonly label: string;
    readonly surfaceRect?: BoxRect;
    readonly parentOverlay: NormalizedIosNode | null;
  }

  const overlays: FoundOverlay[] = [];
  const overlayNodeSet = new Set<NormalizedIosNode>();

  const isStructuralIosOverlayWrapper = (
    parent: NormalizedIosNode | null,
    child: NormalizedIosNode,
  ): boolean => {
    if (!parent || !parent.frame || !child.frame) return false;
    const pLeft = parent.frame.x;
    const pTop = parent.frame.y;
    const pRight = parent.frame.x + parent.frame.width;
    const pBottom = parent.frame.y + parent.frame.height;
    const cLeft = child.frame.x;
    const cTop = child.frame.y;
    const cRight = child.frame.x + child.frame.width;
    const cBottom = child.frame.y + child.frame.height;
    return (
      Math.abs(pLeft - cLeft) <= 4 &&
      Math.abs(pTop - cTop) <= 4 &&
      Math.abs(pRight - cRight) <= 4 &&
      Math.abs(pBottom - cBottom) <= 4
    );
  };

  const collectOverlays = (
    node: NormalizedIosNode,
    enclosingOverlay: NormalizedIosNode | null,
  ) => {
    if (!node.visible || isIosNoiseType(shortIosType(node.type))) return;
    let currentEnclosing = enclosingOverlay;
    const detected = detectIosOverlayKind(node);
    if (
      detected &&
      !overlayNodeSet.has(node) &&
      !isStructuralIosOverlayWrapper(enclosingOverlay, node)
    ) {
      overlayNodeSet.add(node);
      overlays.push({
        node,
        kind: detected.kind,
        label: detected.label,
        surfaceRect: node.frame ? toBoxRect(node.frame) : undefined,
        parentOverlay: enclosingOverlay,
      });
      currentEnclosing = node;
    }
    // Continue recursing to split genuine nested overlays (e.g. Sheet > Popover, Popover > smaller Popover/Menu)
    for (const c of node.children) {
      collectOverlays(c, currentEnclosing);
    }
  };

  for (const r of roots) {
    collectOverlays(r, null);
  }

  const baseExtracted = extractIosSubtreeAtoms(roots, {
    vw,
    vh,
    maxRowsPerList,
    maxAtoms,
    inOverlayLayer: false,
    skipOverlayRoots: overlayNodeSet,
  });

  const safeArea = resolveNativeSafeArea(
    normalizedMeasurements?.windowSafeAreaInsets,
    extractIosSafeAreaFromRoots(roots, vw, vh),
  );
  const baseExtractTimeMs = round2(performance.now() - start);
  const overlayExtractions = overlays.map((ov) => {
    const ovStart = performance.now();
    const extracted = extractIosSubtreeAtoms([ov.node], {
      vw,
      vh,
      maxRowsPerList,
      maxAtoms,
      inOverlayLayer: true,
      skipOverlayRoots: overlayNodeSet,
      allowRootNode: ov.node,
    });
    return {
      ov,
      extracted,
      extractTimeMs: round2(performance.now() - ovStart),
    };
  });

  const matchedLayerAtoms = applyNativeElementBoundsAcrossLayers(
    [baseExtracted.atoms, ...overlayExtractions.map((item) => item.extracted.atoms)],
    normalizedMeasurements?.elementBounds,
  );

  const results: IosLayerParseResult[] = [
    {
      viewport: { width: round2(vw), height: round2(vh) },
      atoms: matchedLayerAtoms[0],
      ...(layoutMargins && { layoutMargins }),
      ...(safeArea ? { safeArea } : {}),
      stats: {
        domNodesVisited: baseExtracted.domNodesVisited,
        prunedSubtrees: baseExtracted.prunedSubtrees,
        virtualItemsSampled: baseExtracted.virtualItemsSampled,
        samplingTruncated: baseExtracted.samplingTruncated,
        extractTimeMs: baseExtractTimeMs,
      },
      layer: {
        id: 'layer-0',
        kind: 'base',
        label: pickLang(normalizeReportLang(options.lang), '主页面', 'Base Page'),
        index: 0,
      },
    },
  ];

  const overlayNodeToLayerIndex = new Map<NormalizedIosNode, number>();
  for (let i = 0; i < overlays.length; i++) {
    overlayNodeToLayerIndex.set(overlays[i].node, i + 1);
  }

  const occlusionNodes: NativeLayerOcclusionNode[] = [
    {
      parentLayerIndex: null,
      role: 'base',
      atoms: matchedLayerAtoms[0],
    },
  ];

  for (let i = 0; i < overlayExtractions.length; i++) {
    const { ov, extracted: ovExtracted, extractTimeMs } = overlayExtractions[i];
    const layerIndex = i + 1;
    results.push({
      viewport: { width: round2(vw), height: round2(vh) },
      atoms: matchedLayerAtoms[layerIndex],
      ...(safeArea ? { safeArea } : {}),
      stats: {
        domNodesVisited: ovExtracted.domNodesVisited,
        prunedSubtrees: ovExtracted.prunedSubtrees,
        virtualItemsSampled: ovExtracted.virtualItemsSampled,
        samplingTruncated: ovExtracted.samplingTruncated,
        extractTimeMs,
      },
      layer: {
        id: `layer-${layerIndex}`,
        kind: ov.kind,
        label: ov.label,
        index: layerIndex,
        anchor: ov.surfaceRect ? { surfaceRect: ov.surfaceRect } : undefined,
      },
    });
    occlusionNodes.push({
      parentLayerIndex: ov.parentOverlay
        ? (overlayNodeToLayerIndex.get(ov.parentOverlay) ?? 0)
        : 0,
      role: 'embedded',
      surfaceRect: ov.surfaceRect,
      atoms: matchedLayerAtoms[layerIndex],
    });
  }

  return { layers: results, occlusionNodes };
}

/**
 * Splits an iOS Accessibility tree into isolated base + overlay layers
 * (`XCUIElementTypePopover`, `Menu`, `Sheet`, `Alert`) so overlay items never collide with base controls.
 */
export function parseIosLayersFromTree(
  rawTree: unknown,
  options: IosParseOptions = {},
): IosLayerParseResult[] {
  return parseIosLayersWithRelations(rawTree, options).layers;
}

function screenshotScale(image: PixelImage, viewportWidth: number, explicitScale?: number): number {
  const scale = explicitScale ?? round2(image.width / viewportWidth);
  if (!Number.isFinite(scale) || scale <= 0 || scale > 10) {
    throw new RangeError(
      `Invalid screenshot scaleFactor ${scale} for ${image.width}px / ${viewportWidth}pt (expected (0, 10])`,
    );
  }
  return scale;
}

/**
 * Loads an iOS capture snapshot from exported WDA/idb tree JSON/XML + screenshot PNG files
 * with upfront file-size and numeric parameter validation.
 */
export async function loadIosDumpSnapshot(options: {
  readonly treePath: string;
  readonly screenshotPath?: string;
  readonly scaleFactor?: number;
  readonly targetLabel?: string;
  readonly parseOptions?: Omit<IosParseOptions, 'screenWidthPt' | 'screenHeightPt'>;
  readonly nativeMeasurements?: NativeCaptureMeasurements;
  readonly layoutMargins?: LayoutMargins;
}): Promise<CaptureSnapshot> {
  const [snapshot] = await loadIosDumpSnapshots({
    ...options,
    splitDetectedLayers: false,
  });
  return snapshot;
}

/**
 * Loads an iOS dump as one or more layer-isolated `CaptureSnapshot`s when `splitDetectedLayers` is true.
 */
export async function loadIosDumpSnapshots(options: {
  readonly treePath: string;
  readonly screenshotPath?: string;
  readonly scaleFactor?: number;
  readonly screenWidthPt?: number;
  readonly screenHeightPt?: number;
  readonly targetLabel?: string;
  readonly splitDetectedLayers?: boolean;
  readonly parseOptions?: Omit<IosParseOptions, 'screenWidthPt' | 'screenHeightPt'>;
  readonly nativeMeasurements?: NativeCaptureMeasurements;
  readonly layoutMargins?: LayoutMargins;
}): Promise<CaptureSnapshot[]> {
  const validatedTopScale = validateOptionalPositive(
    options.splitDetectedLayers === false
      ? 'loadIosDumpSnapshot.scaleFactor'
      : 'loadIosDumpSnapshots.scaleFactor',
    options.scaleFactor,
    0.5,
    10,
  );
  const validatedParseScale = validateOptionalPositive(
    'IosParseOptions.scaleFactor',
    options.parseOptions?.scaleFactor,
    0.5,
    10,
  );
  const explicitScale = validatedTopScale ?? validatedParseScale;

  const rawTree = (
    await readBoundedFileBuffer(options.treePath, MAX_IOS_TREE_BYTES, 'iOS tree file')
  ).toString('utf8');

  let rawScreenshotPng: Buffer | undefined;
  if (options.screenshotPath) {
    rawScreenshotPng = await readBoundedFileBuffer(
      options.screenshotPath,
      MAX_PNG_INPUT_BYTES,
      'iOS screenshot file',
    );
  }

  const img = rawScreenshotPng ? decodePng(rawScreenshotPng) : undefined;
  if (rawScreenshotPng && img) framePixels(options)?.set(rawScreenshotPng, img);

  const nativeMeasurements =
    options.nativeMeasurements ?? options.parseOptions?.nativeMeasurements;
  const target = options.targetLabel ?? `ios://dump/${options.treePath.split('/').pop() ?? 'tree.json'}`;

  if (options.splitDetectedLayers === false) {
    const parsed = parseIosAccessibilityTree(rawTree, {
      ...options.parseOptions,
      ...(options.layoutMargins !== undefined && { layoutMargins: options.layoutMargins }),
      screenWidthPt: options.screenWidthPt,
      screenHeightPt: options.screenHeightPt,
      nativeMeasurements: undefined,
    });

    const scaleFactor = img ? screenshotScale(img, parsed.viewport.width, explicitScale) : explicitScale ?? 3;
    const applied = applyIosNativeMeasurements(
      parsed.atoms,
      parsed.safeArea,
      nativeMeasurements,
      scaleFactor,
    );

    return [
      {
        platform: 'ios',
        unit: 'pt',
        scaleFactor,
        target,
        title: `iOS (${parsed.viewport.width}×${parsed.viewport.height}pt @${scaleFactor}x)`,
        viewport: {
          id: `ios-${Math.round(parsed.viewport.width)}x${Math.round(parsed.viewport.height)}`,
          label: `iOS (${Math.round(parsed.viewport.width)}×${Math.round(parsed.viewport.height)}pt)`,
          width: Math.round(parsed.viewport.width),
          height: Math.round(parsed.viewport.height),
        },
        atoms: applied.atoms,
        ...(applied.safeArea ? { safeArea: applied.safeArea } : {}),
        rawScreenshotPng,
        ...(parsed.layoutMargins && { layoutMargins: parsed.layoutMargins }),
        stats: parsed.stats,
        deviceInfo: { driver: 'ios-dump' },
      },
    ];
  }

  const { layers, occlusionNodes } = parseIosLayersWithRelations(rawTree, {
    ...options.parseOptions,
    ...(options.layoutMargins !== undefined && { layoutMargins: options.layoutMargins }),
    screenWidthPt: options.screenWidthPt,
    screenHeightPt: options.screenHeightPt,
    nativeMeasurements: undefined,
  });
  const baseViewport = layers[0]?.viewport ?? { width: 393, height: 852 };
  const scaleFactor = img ? screenshotScale(img, baseViewport.width, explicitScale) : explicitScale ?? 3;
  const normalizedMeasurements = normalizeNativeCaptureMeasurements(
    nativeMeasurements,
    scaleFactor,
  );
  const matchedLayerAtoms = applyNativeElementBoundsAcrossLayers(
    layers.map((layer) => layer.atoms),
    normalizedMeasurements?.elementBounds,
  );

  const hasMultipleLayers = layers.length > 1;
  const occlusionsByLayer = computeSharedFrameOpticalOcclusions(
    occlusionNodes.map((node, idx) => ({
      ...node,
      atoms: matchedLayerAtoms[idx] ?? node.atoms,
    })),
    baseViewport,
    rawScreenshotPng !== undefined,
  );

  return layers.map((parsed, idx) => {
    const opticalOcclusions = occlusionsByLayer[idx];
    const safeArea = resolveNativeSafeArea(
      normalizedMeasurements?.windowSafeAreaInsets,
      parsed.safeArea,
    );
    return {
      platform: 'ios',
      unit: 'pt',
      scaleFactor,
      target,
      title: `iOS (${parsed.viewport.width}×${parsed.viewport.height}pt @${scaleFactor}x)`,
      viewport: {
        id: `ios-${Math.round(parsed.viewport.width)}x${Math.round(parsed.viewport.height)}`,
        label: `iOS (${Math.round(parsed.viewport.width)}×${Math.round(parsed.viewport.height)}pt)`,
        width: Math.round(parsed.viewport.width),
        height: Math.round(parsed.viewport.height),
      },
      atoms: matchedLayerAtoms[idx],
      layer: hasMultipleLayers ? parsed.layer : undefined,
      ...(safeArea ? { safeArea } : {}),
      ...(opticalOcclusions ? { opticalOcclusions } : {}),
      rawScreenshotPng,
      ...(parsed.layoutMargins && { layoutMargins: parsed.layoutMargins }),
      stats: parsed.stats,
      deviceInfo: { driver: 'ios-dump' },
    };
  });
}

async function readBoundedStream(
  chunks: AsyncIterable<Uint8Array>,
  limit: number,
  label: string,
): Promise<Buffer> {
  const parts: Buffer[] = [];
  let size = 0;
  // Coalesce tiny network chunks so even one-byte chunks keep bounded metadata.
  const blockSize = 256 * 1024;
  for await (const chunk of chunks) {
    if (chunk.length > limit - size) throw new RangeError(`${label} exceeds limit ${limit} bytes`);
    let offset = 0;
    while (offset < chunk.length) {
      const used = size % blockSize;
      if (used === 0) parts.push(Buffer.allocUnsafe(Math.min(blockSize, limit - size)));
      const count = Math.min(blockSize - used, chunk.length - offset);
      parts[parts.length - 1].set(chunk.subarray(offset, offset + count), used);
      size += count;
      offset += count;
    }
  }
  return Buffer.concat(parts, size);
}

async function readWdaResponse(url: string, timeoutMs: number, limit: number, label: string) {
  const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok || !res.body || Number(res.headers.get('content-length')) > limit) {
    await res.body?.cancel().catch(() => {});
    if (!res.ok) throw new Error(`${label} HTTP ${res.status}`);
    if (!res.body) throw new Error(`${label} empty response`);
    throw new RangeError(`${label} exceeds limit ${limit} bytes`);
  }
  const reader = res.body.getReader();
  async function* chunks() {
    while (true) {
      const { done, value } = await reader.read();
      if (done) return;
      yield value;
    }
  }
  try {
    return await readBoundedStream(chunks(), limit, label);
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

async function fetchWdaTree(wdaUrl: string, timeoutMs: number): Promise<string> {
  const base = wdaUrl.replace(/\/+$/, '');
  const tree = await readWdaResponse(`${base}/source?format=json`, timeoutMs, MAX_IOS_TREE_BYTES, 'WDA /source');
  return tree.toString('utf8');
}

async function fetchWdaScreenshot(wdaUrl: string, timeoutMs: number): Promise<Buffer> {
  const base = wdaUrl.replace(/\/+$/, '');
  const maxBase64 = 4 * Math.ceil(MAX_PNG_INPUT_BYTES / 3);
  // Allow bounded JSON envelope metadata independently of the decoded PNG limit.
  const body = await readWdaResponse(`${base}/screenshot`, timeoutMs, maxBase64 + 65536, 'WDA /screenshot');
  const payload = JSON.parse(body.toString('utf8')) as { value?: string };
  if (typeof payload?.value !== 'string' || !payload.value) {
    throw new Error('WDA /screenshot empty base64 payload');
  }
  if (payload.value.length > maxBase64 || Buffer.byteLength(payload.value, 'base64') > MAX_PNG_INPUT_BYTES) {
    throw new RangeError(`WDA /screenshot exceeds limit ${MAX_PNG_INPUT_BYTES} bytes`);
  }
  return Buffer.from(payload.value, 'base64');
}

async function captureSimctlScreenshot(udid: string, timeoutMs: number): Promise<Buffer> {
  const { stdout } = await execFileAsync(
    'xcrun',
    ['simctl', 'io', udid, 'screenshot', '--type=png', '-'],
    { timeout: timeoutMs, maxBuffer: 40 * 1024 * 1024, encoding: 'buffer' },
  );
  return stdout;
}

async function isSimulatorUdid(udid: string, timeoutMs: number): Promise<boolean> {
  if (udid === 'booted') return true;
  try {
    const { stdout } = await execFileAsync('xcrun', ['simctl', 'list', 'devices', '-j'], {
      timeout: Math.min(timeoutMs, 5_000),
      maxBuffer: 10 * 1024 * 1024,
      encoding: 'utf8',
    });
    return stdout.includes(`"${udid}"`);
  } catch {
    return false;
  }
}

async function captureIdbScreenshot(udid: string, timeoutMs: number): Promise<Buffer> {
  const tmpDir = await mkdtemp(resolve(tmpdir(), 'lrp-idb-shot-'));
  const outFile = resolve(tmpDir, 'screen.png');
  try {
    const args =
      udid && udid !== 'booted'
        ? ['screenshot', '--udid', udid, outFile]
        : ['screenshot', outFile];
    await execFileAsync('idb', args, { timeout: timeoutMs });
    const { size } = await stat(outFile);
    if (size > MAX_PNG_INPUT_BYTES) {
      throw new RangeError(`idb screenshot exceeds limit ${MAX_PNG_INPUT_BYTES} bytes`);
    }
    return await readBoundedStream(createReadStream(outFile), MAX_PNG_INPUT_BYTES, 'idb screenshot');
  } finally {
    await rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  }
}

async function fetchIdbTree(udid: string, timeoutMs: number): Promise<string> {
  const args =
    udid && udid !== 'booted'
      ? ['ui', 'describe-all', '--udid', udid]
      : ['ui', 'describe-all'];
  const { stdout } = await execFileAsync('idb', args, {
    timeout: timeoutMs,
    maxBuffer: MAX_IOS_TREE_BYTES,
    encoding: 'buffer',
  });
  return stdout.toString('utf8');
}

/**
 * Live iOS Simulator / Physical Device capture adapter via WebDriverAgent (WDA) or `idb`.
 * Matches screenshot capture to the active driver (and only falls back to `simctl` for simulators),
 * preserving the already-extracted accessibility tree even if screenshot capture fails.
 */
export async function captureIosDevice(
  options: IosCaptureOptions = {},
): Promise<CaptureSnapshot> {
  const snaps = await captureIosDeviceSnapshots({ ...options, splitDetectedLayers: false });
  return snaps[0];
}

/**
 * Live iOS capture returning isolated layer snapshots when Popover / Menu / Sheet / Alert overlays are detected.
 */
export async function captureIosDeviceSnapshots(
  options: IosCaptureOptions & { readonly splitDetectedLayers?: boolean } = {},
): Promise<CaptureSnapshot[]> {
  const udid = options.udid ?? 'booted';
  const driver = options.driver ?? 'auto';
  const wdaUrl = options.wdaUrl ?? 'http://127.0.0.1:8100';
  const timeoutMs =
    validateOptionalPositive('IosCaptureOptions.timeoutMs', options.timeoutMs, 1000, 120_000) ?? 15_000;

  const hooks = options._hooks;
  const getWdaTree = hooks?.fetchWdaTree ?? fetchWdaTree;
  const getWdaShot = hooks?.fetchWdaScreenshot ?? fetchWdaScreenshot;
  const getIdbTree = hooks?.fetchIdbTree ?? fetchIdbTree;
  const getIdbShot = hooks?.captureIdbScreenshot ?? captureIdbScreenshot;
  const getSimctlShot = hooks?.captureSimctlScreenshot ?? captureSimctlScreenshot;
  const checkIsSim = hooks?.isSimulatorUdid ?? isSimulatorUdid;

  let rawTree = '';
  let usedDriver: 'wda' | 'idb' | '' = '';
  const errors: string[] = [];

  if (driver === 'auto' || driver === 'wda') {
    try {
      rawTree = await getWdaTree(wdaUrl, Math.min(timeoutMs, 6_000));
      usedDriver = 'wda';
    } catch (err) {
      errors.push(`WDA(${wdaUrl}): ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  if (!rawTree && (driver === 'auto' || driver === 'idb')) {
    try {
      rawTree = await getIdbTree(udid, timeoutMs);
      usedDriver = 'idb';
    } catch (err) {
      errors.push(`idb: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  if (!rawTree || !usedDriver) {
    throw new Error(
      `Unable to extract iOS accessibility tree (${errors.join(' | ')}). ` +
        `Start WebDriverAgent on ${wdaUrl}, install Meta idb (\`brew install idb-companion && pip install fb-idb\`), ` +
        `or pass exported files via \`--tree <file> --screenshot <png>\`.`,
    );
  }

  const nativeMeasurements =
    options.nativeMeasurements ?? options.parseOptions?.nativeMeasurements;
  const validatedParseScale = validateOptionalPositive(
    'IosParseOptions.scaleFactor',
    options.parseOptions?.scaleFactor,
    0.5,
    10,
  );

  // Resolve the viewport from the tree first. A PNG can be structurally valid
  // yet imply a scale the analysis pipeline cannot use.
  const captureFrame = async (viewportWidth: number) => {
    const errors: string[] = [];
    const attempt = async (source: string, getPng: () => Promise<Buffer>) => {
      try {
        const rawScreenshotPng = await getPng();
        const img = decodePng(rawScreenshotPng);
        const scaleFactor = screenshotScale(img, viewportWidth, validatedParseScale);
        framePixels(options)?.set(rawScreenshotPng, img);
        return { rawScreenshotPng, scaleFactor };
      } catch (err) {
        errors.push(`${source} screenshot: ${err instanceof Error ? err.message : String(err)}`);
        return undefined;
      }
    };
    let shot = await attempt(usedDriver, () => usedDriver === 'wda'
      ? getWdaShot(wdaUrl, timeoutMs)
      : getIdbShot(udid, timeoutMs));
    if (!shot && await checkIsSim(udid, timeoutMs).catch(() => false)) {
      shot = await attempt('simctl', () => getSimctlShot(udid, timeoutMs));
      if (shot) errors.push('using simctl screenshot fallback');
    }
    return {
      rawScreenshotPng: shot?.rawScreenshotPng,
      scaleFactor: shot?.scaleFactor ?? validatedParseScale ?? 3,
      deviceInfo: {
        id: udid,
        driver: usedDriver,
        screenshotError: errors.length ? errors.join(' | ') : undefined,
      },
    };
  };

  if (options.splitDetectedLayers === false) {
    const parsed = parseIosAccessibilityTree(rawTree, {
      ...options.parseOptions,
      ...(options.layoutMargins !== undefined && { layoutMargins: options.layoutMargins }),
      nativeMeasurements: undefined,
    });
    const { rawScreenshotPng, scaleFactor, deviceInfo } = await captureFrame(parsed.viewport.width);
    const applied = applyIosNativeMeasurements(
      parsed.atoms,
      parsed.safeArea,
      nativeMeasurements,
      scaleFactor,
    );
    return [
      {
        platform: 'ios',
        unit: 'pt',
        scaleFactor,
        target: `ios://${udid}`,
        title: `iOS ${udid} (${parsed.viewport.width}×${parsed.viewport.height}pt)`,
        viewport: {
          id: `ios-${Math.round(parsed.viewport.width)}x${Math.round(parsed.viewport.height)}`,
          label: `iOS (${Math.round(parsed.viewport.width)}×${Math.round(parsed.viewport.height)}pt)`,
          width: Math.round(parsed.viewport.width),
          height: Math.round(parsed.viewport.height),
        },
        atoms: applied.atoms,
        ...(applied.safeArea ? { safeArea: applied.safeArea } : {}),
        rawScreenshotPng,
        ...(parsed.layoutMargins && { layoutMargins: parsed.layoutMargins }),
        stats: parsed.stats,
        deviceInfo,
      },
    ];
  }

  const { layers, occlusionNodes } = parseIosLayersWithRelations(rawTree, {
    ...options.parseOptions,
    ...(options.layoutMargins !== undefined && { layoutMargins: options.layoutMargins }),
    nativeMeasurements: undefined,
  });
  const baseViewport = layers[0]?.viewport ?? { width: 393, height: 852 };
  const { rawScreenshotPng, scaleFactor, deviceInfo } = await captureFrame(baseViewport.width);
  const normalizedMeasurements = normalizeNativeCaptureMeasurements(
    nativeMeasurements,
    scaleFactor,
  );
  const matchedLayerAtoms = applyNativeElementBoundsAcrossLayers(
    layers.map((layer) => layer.atoms),
    normalizedMeasurements?.elementBounds,
  );
  const hasMultipleLayers = layers.length > 1;
  const occlusionsByLayer = computeSharedFrameOpticalOcclusions(
    occlusionNodes.map((node, idx) => ({
      ...node,
      atoms: matchedLayerAtoms[idx] ?? node.atoms,
    })),
    baseViewport,
    rawScreenshotPng !== undefined,
  );

  return layers.map((parsed, idx) => {
    const opticalOcclusions = occlusionsByLayer[idx];
    const safeArea = resolveNativeSafeArea(
      normalizedMeasurements?.windowSafeAreaInsets,
      parsed.safeArea,
    );
    return {
      platform: 'ios',
      unit: 'pt',
      scaleFactor,
      target: `ios://${udid}`,
      title: `iOS ${udid} (${parsed.viewport.width}×${parsed.viewport.height}pt)`,
      viewport: {
        id: `ios-${Math.round(parsed.viewport.width)}x${Math.round(parsed.viewport.height)}`,
        label: `iOS (${Math.round(parsed.viewport.width)}×${Math.round(parsed.viewport.height)}pt)`,
        width: Math.round(parsed.viewport.width),
        height: Math.round(parsed.viewport.height),
      },
      atoms: matchedLayerAtoms[idx],
      layer: hasMultipleLayers ? parsed.layer : undefined,
      ...(safeArea ? { safeArea } : {}),
      ...(opticalOcclusions ? { opticalOcclusions } : {}),
      rawScreenshotPng,
      ...(parsed.layoutMargins && { layoutMargins: parsed.layoutMargins }),
      stats: parsed.stats,
      deviceInfo,
    };
  });
}
