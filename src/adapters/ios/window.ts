import { round2 } from '../../core/geometry.js';
import type { VisualAtom } from '../../core/types/atom.js';
import type { LayerKind } from '../../core/types/base.js';
import type { BoxRect, SnapshotSafeArea } from '../../core/types/bounds.js';
import {
  applyNativeElementBounds,
  normalizeNativeCaptureMeasurements,
  resolveNativeSafeArea,
  type NativeCaptureMeasurements,
} from '../native-bounds-evidence.js';
import { MAX_TREE_NODES, type NormalizedIosNode } from './types.js';

export function shortIosType(rawType: string): string {
  return rawType.replace(/^XCUIElementType/, '');
}

export function isIosNoiseType(shortType: string): boolean {
  return /^(StatusBar|Keyboard|Key|TouchBar|MenuBar)$/i.test(shortType);
}

export function isIosListContainer(shortType: string): boolean {
  return /^(Table|CollectionView|Outline)$/i.test(shortType);
}

export function isIosClipContainer(shortType: string): boolean {
  return /^(ScrollView|Table|CollectionView|Outline|WebView)$/i.test(shortType);
}

/**
 * Extracts verifiable top safe-area inset from a visible full-width `XCUIElementTypeStatusBar`
 * anchored at the top edge. Never guesses notches, home indicators, keyboards, NavigationBar,
 * TabBar, Toolbar, or floating bars.
 */
export function extractIosSafeAreaFromRoots(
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

export function isIosRegionBoundary(shortType: string): boolean {
  return /^(NavigationBar|TabBar|Toolbar|Sheet|Alert|Popover|Dialog|Cell)$/i.test(shortType);
}

export function isIosNavContainer(shortType: string): boolean {
  return /^(NavigationBar|TabBar|Toolbar)$/i.test(shortType);
}

const IOS_CONTROL_NODE_RE =
  /^(Button|TextField|SecureTextField|SearchField|SegmentedControl|Switch|Slider|Link|MenuItem|MenuButton|PopUpButton|Stepper|PickerWheel)$/i;

export function isIosControlNode(shortType: string): boolean {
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

export function resolveWrappedDynamicTypeButtonText(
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
    const estimatedWrappedLines = Math.ceil(
      (estimateWeightedTextLength(visibleText) * 28) / innerWidth,
    );
    if (estimatedWrappedLines < minExpectedLines) {
      return null;
    }
  }
  return visibleText;
}

export function detectIosOverlayKind(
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

export function inferIosViewportFromBaseRoots(
  roots: readonly NormalizedIosNode[],
): { readonly vw: number; readonly vh: number } {
  type ViewportCand = { readonly vw: number; readonly vh: number; readonly area: number };
  const best: {
    app: ViewportCand | null;
    win: ViewportCand | null;
    fallback: ViewportCand | null;
  } = {
    app: null,
    win: null,
    fallback: null,
  };

  // Strict total order: larger area first, then lexicographic (vw, vh) so root order never flips ties.
  const isBetter = (next: ViewportCand, cur: ViewportCand | null): boolean =>
    cur === null ||
    next.area > cur.area ||
    (next.area === cur.area &&
      (next.vw > cur.vw || (next.vw === cur.vw && next.vh > cur.vh)));

  const consider = (node: NormalizedIosNode): void => {
    const f = node.frame;
    if (!f) return;
    const vw = f.x + f.width;
    const vh = f.y + f.height;
    const area = f.width * f.height;
    if (vw <= 0 || vh <= 0 || area <= 0) return;
    const cand: ViewportCand = { vw, vh, area };
    const st = shortIosType(node.type);
    if (/^Application$/i.test(st)) {
      if (isBetter(cand, best.app)) best.app = cand;
    } else if (/^Window$/i.test(st)) {
      if (isBetter(cand, best.win)) best.win = cand;
    } else if (isBetter(cand, best.fallback)) {
      best.fallback = cand;
    }
  };

  const scan = (nodes: readonly NormalizedIosNode[]): void => {
    for (const n of nodes) {
      const shortType = shortIosType(n.type);
      if (!n.visible || isIosNoiseType(shortType) || detectIosOverlayKind(n)) continue;
      if (n.frame) {
        consider(n);
      } else if (n.children.length > 0) {
        scan(n.children);
      }
    }
  };

  scan(roots);
  const chosen = best.app ?? best.win ?? best.fallback;
  return chosen ? { vw: chosen.vw, vh: chosen.vh } : { vw: 0, vh: 0 };
}

export function applyIosNativeMeasurements(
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
