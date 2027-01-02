import type { BoxRect } from '../../../src/core/types/bounds.js';
import {
  MACOS_CAPTURE_SCHEMA_VERSION,
  MACOS_PLATFORM,
  MACOS_UNIT,
  type MacOSAXNodeSnapshot,
  type MacOSAXRoleCategory,
  type MacOSCaptureResponse,
  type MacOSDisplayMetadata,
} from '../../../src/adapters/macos/types.js';
import {
  rectToBoxRect,
  roundCoord,
  type RectInput,
  type SceneElement,
  type SceneLayer,
  type SceneSpec,
} from './types.js';

function clipRectToWindow(localRect: BoxRect, winRect: BoxRect): BoxRect | null {
  const left = roundCoord(Math.max(localRect.left, winRect.left));
  const top = roundCoord(Math.max(localRect.top, winRect.top));
  const right = roundCoord(Math.min(localRect.right, winRect.right));
  const bottom = roundCoord(Math.min(localRect.bottom, winRect.bottom));
  const width = roundCoord(right - left);
  const height = roundCoord(bottom - top);
  if (width <= 0.01 || height <= 0.01) return null;
  return {
    left,
    top,
    right,
    bottom,
    width,
    height,
    midX: roundCoord(left + width / 2),
    midY: roundCoord(top + height / 2),
  };
}

function offsetBoxRect(rect: BoxRect, origin: { x: number; y: number }): BoxRect {
  return rectToBoxRect({
    x: rect.left + origin.x,
    y: rect.top + origin.y,
    width: rect.width,
    height: rect.height,
  });
}

function mapMacRole(el: SceneElement): {
  readonly role: string;
  readonly subrole: string | null;
  readonly roleCategory: MacOSAXRoleCategory;
} {
  switch (el.kind) {
    case 'header':
      return { role: 'AXToolbar', subrole: null, roleCategory: 'titlebar' };
    case 'toolbar':
      return { role: 'AXToolbar', subrole: null, roleCategory: 'toolbar' };
    case 'nav':
      return { role: 'AXTabGroup', subrole: null, roleCategory: 'navigation' };
    case 'card':
      return { role: 'AXGroup', subrole: 'AXCard', roleCategory: 'card' };
    case 'heading':
      return { role: 'AXHeading', subrole: null, roleCategory: 'heading' };
    case 'text':
      return { role: 'AXStaticText', subrole: null, roleCategory: 'text' };
    case 'button':
    case 'icon-button':
    case 'ghost-button':
    case 'pill':
      return { role: 'AXButton', subrole: null, roleCategory: 'button' };
    case 'field':
    case 'compound-field':
      return { role: 'AXTextField', subrole: null, roleCategory: 'field' };
    case 'segmented':
      return { role: 'AXSegmentedControl', subrole: null, roleCategory: 'segmented' };
    case 'toggle':
      return { role: 'AXCheckBox', subrole: 'AXSwitch', roleCategory: 'button' };
    case 'table':
      return { role: 'AXTable', subrole: null, roleCategory: 'table' };
    case 'list':
      return { role: 'AXList', subrole: null, roleCategory: 'list' };
    case 'graphic':
      return { role: 'AXImage', subrole: null, roleCategory: 'image' };
    case 'separator':
      return { role: 'AXSplitter', subrole: null, roleCategory: 'other' };
    case 'aside':
      return { role: 'AXOutline', subrole: null, roleCategory: 'list' };
    case 'container':
    case 'form':
    case 'shadow-host':
      return { role: 'AXGroup', subrole: null, roleCategory: 'container' };
  }
}

interface EmitCounter {
  nodesVisited: number;
  nodesEmitted: number;
  prunedHiddenCount: number;
  prunedOffscreenCount: number;
  maxDepthReached: number;
}

function emitMacNode(
  el: SceneElement,
  parentId: string,
  depth: number,
  origin: { x: number; y: number },
  winLocal: BoxRect,
  ctx: { inTitlebar: boolean; inToolbar: boolean; inNavigation: boolean },
  counter: EmitCounter,
): MacOSAXNodeSnapshot | null {
  counter.nodesVisited++;
  if (el.state?.visible === false) {
    counter.prunedHiddenCount++;
    return null;
  }

  const rawRect: RectInput = el.hitRect ?? el.rect;
  const frameLocalPt = rectToBoxRect({
    x: rawRect.x,
    y: rawRect.y,
    width: Math.max(1, rawRect.width),
    height: Math.max(1, rawRect.height),
  });
  const clippedLocalPt = clipRectToWindow(frameLocalPt, winLocal);
  if (!clippedLocalPt) {
    counter.prunedOffscreenCount++;
    return null;
  }

  const { role, subrole, roleCategory } = mapMacRole(el);
  const inTitlebar = ctx.inTitlebar || roleCategory === 'titlebar';
  const inToolbar = ctx.inToolbar || roleCategory === 'toolbar';
  const inNavigation = ctx.inNavigation || roleCategory === 'navigation';
  const nextCtx = { inTitlebar, inToolbar, inNavigation };

  counter.nodesEmitted++;
  counter.maxDepthReached = Math.max(counter.maxDepthReached, depth);

  const children: MacOSAXNodeSnapshot[] = [];
  for (const shadowChild of el.shadow?.innerElements ?? []) {
    const built = emitMacNode(shadowChild, el.id, depth + 1, origin, winLocal, nextCtx, counter);
    if (built) children.push(built);
  }
  for (const child of el.children ?? []) {
    const built = emitMacNode(child, el.id, depth + 1, origin, winLocal, nextCtx, counter);
    if (built) children.push(built);
  }
  if (el.kind === 'table' && el.table) {
    const headerH = el.table.headerHeight ?? 36;
    const rowH = el.table.rowHeight ?? 40;
    el.table.rows.forEach((row, ri) => {
      const rowY = frameLocalPt.top + headerH + ri * rowH;
      let curX = frameLocalPt.left;
      row.forEach((cell, ci) => {
        const col = el.table!.columns[ci];
        const colW = col?.width ?? 100;
        const align = cell.align ?? col?.align ?? 'left';
        const pillW = Math.max(24, cell.pillWidth ?? colW - 16);
        const pillH = Math.max(18, Math.min(cell.pillHeight ?? 24, rowH - 8));
        const baseCellX =
          align === 'center'
            ? curX + (colW - pillW) / 2
            : align === 'right'
              ? curX + colW - pillW - 8
              : curX + 8;
        if (cell.pill || cell.expectAtom) {
          const synthetic: SceneElement = {
            id: cell.id,
            kind: 'pill',
            text: cell.text,
            rect: {
              x: baseCellX + (cell.pillCenterOffsetX ?? 0),
              y: rowY + (rowH - pillH) / 2,
              width: pillW,
              height: pillH,
            },
            surface: { backgroundColor: '#e0f2fe', opaque: true },
          };
          const built = emitMacNode(synthetic, el.id, depth + 1, origin, winLocal, nextCtx, counter);
          if (built) children.push(built);
        }
        curX += colW;
      });
    });
  }

  const isClippedByWindow =
    clippedLocalPt.width < frameLocalPt.width - 0.5 ||
    clippedLocalPt.height < frameLocalPt.height - 0.5;
  const isField = roleCategory === 'field';
  const safeLabel = isField ? null : (el.text ?? el.label ?? el.aria?.label ?? null);
  const visualFrameLocalPt = el.visualRect ? rectToBoxRect(el.visualRect) : null;
  const typ = !isField && el.typography ? el.typography : null;

  return {
    id: el.id,
    parentId,
    depth,
    role,
    subrole,
    roleCategory,
    title: safeLabel,
    label: safeLabel,
    identifier: el.testId ?? el.id,
    value: null,
    valueRedacted: isField,
    enabled: el.state?.enabled !== false,
    focused: Boolean(el.state?.focused),
    selected: el.state?.selected ?? null,
    frameGlobalPt: offsetBoxRect(frameLocalPt, origin),
    frameLocalPt,
    clippedLocalPt,
    ...(visualFrameLocalPt ? { visualFrameLocalPt } : {}),
    ...(typ
      ? {
          typography: {
            fontSize: typ.fontSize,
            ...(typ.fontWeight !== undefined ? { fontWeight: typ.fontWeight } : {}),
            ...(typ.lineHeight !== undefined ? { lineHeight: typ.lineHeight } : {}),
            ...(typ.lineCount !== undefined ? { lineCount: typ.lineCount } : {}),
            ...(typ.textColorRgb ? { textColorRgb: typ.textColorRgb } : {}),
          },
        }
      : {}),
    ...(el.surface?.opaque ? { isOpaque: true } : {}),
    isClippedByWindow,
    inTitlebar,
    inToolbar,
    inNavigation,
    children,
  };
}

function emitMacLayerNode(
  layer: SceneLayer,
  parentId: string,
  origin: { x: number; y: number },
  winLocal: BoxRect,
  counter: EmitCounter,
): MacOSAXNodeSnapshot | null {
  counter.nodesVisited++;
  const frameLocalPt = rectToBoxRect(layer.rect);
  const clippedLocalPt = clipRectToWindow(frameLocalPt, winLocal);
  if (!clippedLocalPt) {
    counter.prunedOffscreenCount++;
    return null;
  }
  counter.nodesEmitted++;
  counter.maxDepthReached = Math.max(counter.maxDepthReached, 1);

  const children: MacOSAXNodeSnapshot[] = [];
  for (const child of layer.children) {
    const built = emitMacNode(
      child,
      layer.id,
      2,
      origin,
      winLocal,
      { inTitlebar: false, inToolbar: false, inNavigation: false },
      counter,
    );
    if (built) children.push(built);
  }

  return {
    id: layer.id,
    parentId,
    depth: 1,
    role: layer.kind === 'sheet' ? 'AXSheet' : layer.kind === 'popover' ? 'AXPopover' : 'AXWindow',
    subrole: layer.kind === 'modal' || layer.kind === 'dialog' ? 'AXDialog' : null,
    roleCategory: 'overlay',
    title: layer.title ?? null,
    label: layer.title ?? layer.id,
    identifier: layer.id,
    value: null,
    valueRedacted: false,
    enabled: true,
    focused: true,
    selected: null,
    frameGlobalPt: offsetBoxRect(frameLocalPt, origin),
    frameLocalPt,
    clippedLocalPt,
    isOpaque: true,
    isClippedByWindow: false,
    inTitlebar: false,
    inToolbar: false,
    inNavigation: false,
    children,
  };
}

/** Deterministically compiles a `SceneSpec` to a macOS AX Protocol 1.0.0 `MacOSCaptureResponse`. */
export function emitMacOSCaptureResponse(scene: SceneSpec): MacOSCaptureResponse {
  const scaleFactor = scene.scaleFactor ?? 2;
  const origin = scene.windowOriginPt ?? { x: 100, y: 80 };
  const vw = scene.viewport.width;
  const vh = scene.viewport.height;
  const winLocal = rectToBoxRect({ x: 0, y: 0, width: vw, height: vh });
  const winGlobal = offsetBoxRect(winLocal, origin);
  const bundleId = scene.bundleId ?? `com.uicaliper.kit.${scene.id.replace(/[^a-zA-Z0-9.-]/g, '_')}`;
  const isSecondaryDisplay = origin.x < 0 || origin.y < 0;

  const mainDisplay: MacOSDisplayMetadata = {
    displayId: 1,
    boundsGlobalPt: rectToBoxRect({ x: 0, y: 0, width: 1728, height: 1117 }),
    visibleBoundsGlobalPt: rectToBoxRect({ x: 0, y: 37, width: 1728, height: 1080 }),
    backingScaleFactor: 2,
    isMain: true,
    physicalSizePx: { width: 3456, height: 2234 },
  };

  const activeDisplay: MacOSDisplayMetadata = isSecondaryDisplay
    ? {
        displayId: 2,
        boundsGlobalPt: rectToBoxRect({
          x: Math.min(origin.x, -1920),
          y: Math.min(origin.y, 0),
          width: Math.max(1920, vw + 200),
          height: Math.max(1080, vh + 200),
        }),
        visibleBoundsGlobalPt: rectToBoxRect({
          x: Math.min(origin.x, -1920),
          y: Math.min(origin.y, 0),
          width: Math.max(1920, vw + 200),
          height: Math.max(1080, vh + 200),
        }),
        backingScaleFactor: scaleFactor,
        isMain: false,
        physicalSizePx: {
          width: Math.round(Math.max(1920, vw + 200) * scaleFactor),
          height: Math.round(Math.max(1080, vh + 200) * scaleFactor),
        },
      }
    : mainDisplay;

  const counter: EmitCounter = {
    nodesVisited: 1,
    nodesEmitted: 1,
    prunedHiddenCount: 0,
    prunedOffscreenCount: 0,
    maxDepthReached: 0,
  };

  const rootChildren: MacOSAXNodeSnapshot[] = [];
  for (const el of scene.elements) {
    const built = emitMacNode(
      el,
      'win-root',
      1,
      origin,
      winLocal,
      { inTitlebar: false, inToolbar: false, inNavigation: false },
      counter,
    );
    if (built) rootChildren.push(built);
  }
  for (const layer of scene.layers ?? []) {
    const built = emitMacLayerNode(layer, 'win-root', origin, winLocal, counter);
    if (built) rootChildren.push(built);
  }

  const root: MacOSAXNodeSnapshot = {
    id: 'win-root',
    parentId: null,
    depth: 0,
    role: 'AXWindow',
    subrole: 'AXStandardWindow',
    roleCategory: 'window',
    title: scene.title,
    label: scene.title,
    identifier: scene.id,
    value: null,
    valueRedacted: false,
    enabled: true,
    focused: true,
    selected: null,
    frameGlobalPt: winGlobal,
    frameLocalPt: winLocal,
    clippedLocalPt: winLocal,
    isClippedByWindow: false,
    inTitlebar: false,
    inToolbar: false,
    inNavigation: false,
    children: rootChildren,
  };

  return {
    schemaVersion: MACOS_CAPTURE_SCHEMA_VERSION,
    platform: MACOS_PLATFORM,
    unit: MACOS_UNIT,
    status: 'ok',
    capturedAt: '2026-01-01T00:00:00.000Z',
    permissions: { accessibility: true, screenRecording: true },
    request: {
      pid: 4242,
      bundleId,
      windowId: 1001,
      windowTitle: scene.title,
      geometryOnly: true,
      screenshotOutPath: null,
      maxDepth: 64,
      maxNodes: 20_000,
      timeoutMs: 10_000,
      redactInputValues: true,
    },
    display: activeDisplay,
    displays: isSecondaryDisplay ? [mainDisplay, activeDisplay] : [mainDisplay],
    window: {
      windowId: 1001,
      pid: 4242,
      bundleId,
      appName: 'UiCaliperKitHost',
      title: scene.title,
      role: 'AXWindow',
      subrole: 'AXStandardWindow',
      isMain: true,
      isFocused: true,
      frameGlobalPt: winGlobal,
      frameLocalPt: winLocal,
      visibleFrameGlobalPt: winGlobal,
      visibleFrameLocalPt: winLocal,
      isClippedByDisplay: false,
      contentRectLocalPt: winLocal,
      titlebarHeightPt: 28,
      toolbarHeightPt: 0,
      coordinateSpace: {
        globalOriginPt: origin,
        localOriginPt: { x: 0, y: 0 },
        globalYAxis: 'down',
        scaleFactor,
      },
    },
    screenshot: {
      status: 'skipped_geometry_only',
      format: null,
      filePath: null,
      scaleFactor,
      logicalSizePt: { width: vw, height: vh },
      physicalSizePx: {
        width: Math.round(vw * scaleFactor),
        height: Math.round(vh * scaleFactor),
      },
      contentRectLocalPt: winLocal,
      failureReason: null,
    },
    root,
    stats: {
      nodesVisited: counter.nodesVisited,
      nodesEmitted: counter.nodesEmitted,
      prunedHiddenCount: counter.prunedHiddenCount,
      prunedOffscreenCount: counter.prunedOffscreenCount,
      prunedDepthCount: 0,
      prunedNodeCapCount: 0,
      redactedValueCount: 0,
      maxDepthReached: counter.maxDepthReached,
      truncated: false,
      truncationReason: null,
      elapsedMs: 1,
    },
    warnings: [],
    error: null,
  };
}

export function emitMacOSCaptureJson(scene: SceneSpec): string {
  return JSON.stringify(emitMacOSCaptureResponse(scene), null, 2);
}
