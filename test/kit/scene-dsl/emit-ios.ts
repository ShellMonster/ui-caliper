import type { LayoutMargins } from '../../../src/core/types/bounds.js';
import {
  roundCoord,
  type RectInput,
  type SceneElement,
  type SceneLayer,
  type SceneSpec,
} from './types.js';

export interface IosEmittedFrame {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface IosEmittedNode {
  readonly type: string;
  readonly name: string;
  readonly label?: string;
  readonly value?: string;
  readonly bundleId?: string;
  readonly isVisible: boolean;
  readonly isEnabled: boolean;
  readonly isSelected?: boolean;
  readonly hasFocus?: boolean;
  readonly isOpaque?: boolean;
  readonly backgroundColor?: string;
  readonly alpha?: number;
  readonly frame: IosEmittedFrame;
  readonly visualFrame?: IosEmittedFrame;
  readonly typography?: {
    readonly fontSize: number;
    readonly fontWeight?: number;
    readonly lineHeight?: number;
    readonly lineCount?: number;
    readonly textColorRgb?: readonly [number, number, number];
    readonly fontScale?: number;
    readonly dynamicScaleLocked?: boolean;
  };
  readonly children: readonly IosEmittedNode[];
}

export interface IosEmittedPayload {
  readonly layoutMargins?: LayoutMargins;
  readonly value: IosEmittedNode;
}

function toIosFrame(rect: RectInput): IosEmittedFrame {
  return {
    x: roundCoord(rect.x),
    y: roundCoord(rect.y),
    width: roundCoord(Math.max(1, rect.width)),
    height: roundCoord(Math.max(1, rect.height)),
  };
}

function mapElementType(el: SceneElement): string {
  switch (el.kind) {
    case 'header':
      return 'XCUIElementTypeNavigationBar';
    case 'nav':
      return 'XCUIElementTypeTabBar';
    case 'toolbar':
      return 'XCUIElementTypeToolbar';
    case 'card':
      return 'XCUIElementTypeGroup';
    case 'heading':
    case 'text':
    case 'pill':
      return 'XCUIElementTypeStaticText';
    case 'button':
    case 'icon-button':
    case 'ghost-button':
      return 'XCUIElementTypeButton';
    case 'field':
    case 'compound-field':
      return 'XCUIElementTypeTextField';
    case 'segmented':
      return 'XCUIElementTypeSegmentedControl';
    case 'toggle':
      return 'XCUIElementTypeSwitch';
    case 'table':
      return 'XCUIElementTypeTable';
    case 'list':
      return el.virtualList ? 'XCUIElementTypeCollectionView' : 'XCUIElementTypeTable';
    case 'graphic':
      return 'XCUIElementTypeImage';
    case 'separator':
    case 'container':
    case 'aside':
    case 'form':
    case 'shadow-host':
      return 'XCUIElementTypeOther';
  }
}

function mapLayerType(kind: SceneLayer['kind']): string {
  switch (kind) {
    case 'sheet':
      return 'XCUIElementTypeSheet';
    case 'popover':
    case 'dropdown':
    case 'menu':
      return 'XCUIElementTypePopover';
    case 'modal':
    case 'dialog':
      return 'XCUIElementTypeAlert';
  }
}

function emitElementNode(el: SceneElement): IosEmittedNode {
  const frameRect = el.hitRect ?? el.rect;
  const children: IosEmittedNode[] = (el.children ?? []).map(emitElementNode);

  if (el.kind === 'card' && children.length < 2) {
    // iOS parser requires Cell/Group to have >= 2 children to classify as card
    const pad = Math.min(8, Math.floor(frameRect.height / 4));
    children.push({
      type: 'XCUIElementTypeStaticText',
      name: `${el.id}-content`,
      label: el.text ?? el.label ?? el.id,
      isVisible: true,
      isEnabled: true,
      frame: toIosFrame({
        x: frameRect.x + pad,
        y: frameRect.y + pad,
        width: Math.max(24, frameRect.width - pad * 2),
        height: Math.max(16, Math.min(20, frameRect.height - pad * 2)),
      }),
      children: [],
    });
    if (children.length < 2) {
      children.push({
        type: 'XCUIElementTypeOther',
        name: `${el.id}-body`,
        isVisible: true,
        isEnabled: true,
        frame: toIosFrame({
          x: frameRect.x + pad,
          y: frameRect.y + pad + 20,
          width: Math.max(24, frameRect.width - pad * 2),
          height: Math.max(8, frameRect.height - pad * 2 - 20),
        }),
        children: [],
      });
    }
  }

  if (el.kind === 'icon-button') {
    children.push({
      type: 'XCUIElementTypeImage',
      name: `${el.id}-glyph`,
      isVisible: true,
      isEnabled: true,
      frame: toIosFrame({
        x: frameRect.x + Math.max(2, frameRect.width / 4),
        y: frameRect.y + Math.max(2, frameRect.height / 4),
        width: Math.max(8, frameRect.width / 2),
        height: Math.max(8, frameRect.height / 2),
      }),
      children: [],
    });
  }

  if (el.kind === 'table' && el.table) {
    const headerH = el.table.headerHeight ?? 36;
    const rowH = el.table.rowHeight ?? 40;
    el.table.rows.forEach((row, ri) => {
      const rowY = frameRect.y + headerH + ri * rowH;
      const cellNodes: IosEmittedNode[] = [];
      let curX = frameRect.x;
      row.forEach((cell, ci) => {
        const colW = el.table!.columns[ci]?.width ?? 100;
        cellNodes.push({
          type: 'XCUIElementTypeStaticText',
          name: cell.pill ? `pill-${cell.id}` : cell.id,
          label: cell.text,
          isVisible: true,
          isEnabled: true,
          frame: toIosFrame({
            x: curX + 8,
            y: rowY + 8,
            width: Math.max(24, cell.pillWidth ?? colW - 16),
            height: Math.max(16, Math.min(24, rowH - 16)),
          }),
          children: [],
        });
        curX += colW;
      });
      children.push({
        type: 'XCUIElementTypeCell',
        name: `${el.id}-row-${ri}`,
        isVisible: true,
        isEnabled: true,
        frame: toIosFrame({ x: frameRect.x, y: rowY, width: frameRect.width, height: rowH }),
        children: cellNodes,
      });
    });
  }

  const label = el.text ?? el.label ?? el.aria?.label ?? '';
  const name = el.kind === 'pill' && !/(pill|chip|tag|badge)/i.test(el.id) ? `pill-${el.id}` : el.id;
  const typ = el.typography;

  return {
    type: mapElementType(el),
    name,
    ...(label ? { label } : {}),
    ...(el.kind === 'field' || el.kind === 'compound-field'
      ? { value: el.compoundField?.value ?? el.text ?? '' }
      : {}),
    isVisible: el.state?.visible !== false,
    isEnabled: el.state?.enabled !== false,
    ...(el.state?.selected !== undefined ? { isSelected: el.state.selected } : {}),
    ...(el.state?.focused !== undefined ? { hasFocus: el.state.focused } : {}),
    ...(el.surface?.opaque ? { isOpaque: true } : {}),
    ...(el.surface?.backgroundColor ? { backgroundColor: el.surface.backgroundColor } : {}),
    ...(el.surface?.alpha !== undefined ? { alpha: el.surface.alpha } : {}),
    frame: toIosFrame(frameRect),
    ...(el.visualRect ? { visualFrame: toIosFrame(el.visualRect) } : {}),
    ...(typ
      ? {
          typography: {
            fontSize: typ.fontSize,
            ...(typ.fontWeight !== undefined ? { fontWeight: typ.fontWeight } : {}),
            ...(typ.lineHeight !== undefined ? { lineHeight: typ.lineHeight } : {}),
            ...(typ.lineCount !== undefined ? { lineCount: typ.lineCount } : {}),
            ...(typ.textColorRgb ? { textColorRgb: typ.textColorRgb } : {}),
            ...(typ.fontScale !== undefined ? { fontScale: typ.fontScale } : {}),
            ...(typ.dynamicScaleLocked !== undefined
              ? { dynamicScaleLocked: typ.dynamicScaleLocked }
              : {}),
          },
        }
      : {}),
    children,
  };
}

function emitLayerNode(layer: SceneLayer): IosEmittedNode {
  return {
    type: mapLayerType(layer.kind),
    name: layer.id,
    ...(layer.title ? { label: layer.title } : {}),
    isVisible: true,
    isEnabled: true,
    isOpaque: true,
    ...(layer.surface?.backgroundColor ? { backgroundColor: layer.surface.backgroundColor } : {}),
    frame: toIosFrame(layer.rect),
    children: layer.children.map(emitElementNode),
  };
}

/** Deterministically compiles a `SceneSpec` to an iOS Accessibility JSON payload. */
export function emitIosAccessibilityTree(scene: SceneSpec): IosEmittedPayload {
  const rootChildren: IosEmittedNode[] = [];

  if (scene.safeArea?.top && scene.safeArea.top >= 4) {
    rootChildren.push({
      type: 'XCUIElementTypeStatusBar',
      name: 'status-bar',
      isVisible: true,
      isEnabled: true,
      frame: toIosFrame({ x: 0, y: 0, width: scene.viewport.width, height: scene.safeArea.top }),
      children: [],
    });
  }

  for (const el of scene.elements) {
    rootChildren.push(emitElementNode(el));
  }
  for (const layer of scene.layers ?? []) {
    rootChildren.push(emitLayerNode(layer));
  }

  const root: IosEmittedNode = {
    type: 'XCUIElementTypeApplication',
    name: scene.id,
    label: scene.title,
    bundleId: scene.bundleId ?? `com.uicaliper.kit.${scene.id.replace(/[^a-zA-Z0-9.-]/g, '_')}`,
    isVisible: true,
    isEnabled: true,
    frame: toIosFrame({ x: 0, y: 0, width: scene.viewport.width, height: scene.viewport.height }),
    children: rootChildren,
  };

  return {
    ...(scene.layoutMargins ? { layoutMargins: scene.layoutMargins } : {}),
    value: root,
  };
}

export function emitIosAccessibilityJson(scene: SceneSpec): string {
  return JSON.stringify(emitIosAccessibilityTree(scene), null, 2);
}
