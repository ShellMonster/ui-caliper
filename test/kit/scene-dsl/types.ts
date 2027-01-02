import type { BoxRect, LayoutMargins } from '../../../src/core/types/bounds.js';

export type ScenePlatform = 'web' | 'ios' | 'android' | 'macos';
export type SceneDir = 'ltr' | 'rtl';
export type SceneTheme = 'light' | 'dark';

export interface RectInput {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface SceneTypography {
  readonly fontSize: number;
  readonly fontWeight?: number;
  readonly lineHeight?: number;
  readonly lineCount?: number;
  readonly color?: string;
  readonly textColorRgb?: readonly [number, number, number];
  readonly fontFamily?: string;
  readonly firstLineBaseline?: number;
  readonly fontScale?: number;
  readonly dynamicScaleLocked?: boolean;
}

export interface SceneSurface {
  readonly backgroundColor?: string;
  readonly borderColor?: string;
  readonly borderWidth?: number;
  readonly borderRadius?: number;
  readonly topBorderRadius?: number;
  readonly bottomBorderRadius?: number;
  readonly boxShadow?: string;
  readonly opaque?: boolean;
  readonly alpha?: number;
  readonly distinct?: boolean;
}

export interface SceneElementState {
  readonly visible?: boolean;
  readonly enabled?: boolean;
  readonly selected?: boolean;
  readonly focused?: boolean;
  readonly checked?: boolean;
  readonly placeholder?: boolean;
  readonly active?: boolean;
}

export interface SceneAria {
  readonly role?: string;
  readonly label?: string;
  readonly level?: number;
  readonly expanded?: boolean;
  readonly controls?: string;
  readonly haspopup?: 'menu' | 'listbox' | 'dialog' | 'true';
  readonly modal?: boolean;
  readonly current?: string;
}

export interface SceneBackdrop {
  readonly id: string;
  readonly kind: 'image' | 'scrim' | 'watermark' | 'dark-canvas' | 'hero-media';
  readonly rect: RectInput;
  readonly background?: string;
  readonly text?: string;
  readonly pointerEventsNone?: boolean;
  readonly zIndex?: number;
}

export type SceneElementKind =
  | 'container'
  | 'header'
  | 'nav'
  | 'aside'
  | 'toolbar'
  | 'card'
  | 'heading'
  | 'text'
  | 'button'
  | 'icon-button'
  | 'ghost-button'
  | 'pill'
  | 'field'
  | 'compound-field'
  | 'segmented'
  | 'toggle'
  | 'table'
  | 'form'
  | 'list'
  | 'shadow-host'
  | 'graphic'
  | 'separator';

export interface SceneTableColumn {
  readonly id: string;
  readonly label: string;
  readonly width: number;
  readonly sticky?: 'left' | 'right';
  readonly align?: 'left' | 'center' | 'right';
}

export interface SceneTableCell {
  readonly id: string;
  readonly text: string;
  readonly pill?: boolean;
  readonly pillWidth?: number;
  readonly pillHeight?: number;
  readonly pillCenterOffsetX?: number;
  readonly align?: 'left' | 'center' | 'right';
  readonly expectAtom?: boolean;
}

export interface SceneTableSpec {
  readonly stickyHeader?: boolean;
  readonly rowHeight?: number;
  readonly headerHeight?: number;
  readonly columns: readonly SceneTableColumn[];
  readonly rows: readonly (readonly SceneTableCell[])[];
}

export interface SceneFormSpec {
  readonly layout?: 'stacked' | 'inline-right-label';
  readonly labelWidth?: number;
}

export interface SceneVirtualListSpec {
  readonly orientation?: 'vertical' | 'horizontal';
  readonly totalItems: number;
  readonly renderedCount?: number;
  readonly startIndex?: number;
  readonly itemHeight?: number;
  readonly itemGap?: number;
}

export interface SceneShadowSpec {
  readonly mode?: 'open';
  readonly slotContent?: string;
  readonly innerCss?: string;
  readonly innerElements?: readonly SceneElement[];
}

export interface SceneCompoundFieldSpec {
  readonly leadingIcon?: string;
  readonly trailingBadge?: string;
  readonly placeholder?: string;
  readonly value?: string;
}

export interface SceneElement {
  readonly id: string;
  readonly kind: SceneElementKind;
  readonly rect: RectInput;
  /** Optional painted visual rect distinct from layout/hit rect (e.g. 28pt pill inside 44pt hit area). */
  readonly visualRect?: RectInput;
  /** Optional interactive hit/touch target rect when expanded beyond visual rect. */
  readonly hitRect?: RectInput;
  readonly text?: string;
  readonly label?: string;
  readonly testId?: string;
  readonly dir?: SceneDir;
  readonly typography?: SceneTypography;
  readonly surface?: SceneSurface;
  readonly state?: SceneElementState;
  readonly aria?: SceneAria;
  readonly attrs?: Readonly<Record<string, string>>;
  readonly sticky?: 'top' | 'left' | 'right' | 'bottom';
  readonly cornerDismiss?: boolean;
  readonly leadingIcon?: boolean;
  readonly trailingIcon?: boolean;
  readonly horizontalScroll?: boolean;
  readonly overflowClip?: boolean;
  readonly zIndex?: number;
  readonly table?: SceneTableSpec;
  readonly form?: SceneFormSpec;
  readonly virtualList?: SceneVirtualListSpec;
  readonly shadow?: SceneShadowSpec;
  readonly compoundField?: SceneCompoundFieldSpec;
  readonly segmentedItems?: readonly {
    readonly id: string;
    readonly label: string;
    readonly selected?: boolean;
  }[];
  /** Explicit annotation: whether this element is expected to emit a VisualAtom across native parsers. */
  readonly expectAtom?: boolean;
  readonly children?: readonly SceneElement[];
}

export type SceneLayerKind = 'modal' | 'dialog' | 'popover' | 'dropdown' | 'menu' | 'sheet';

export interface SceneLayer {
  readonly id: string;
  readonly kind: SceneLayerKind;
  readonly rect: RectInput;
  readonly title?: string;
  readonly anchorId?: string;
  readonly flipDirection?: 'up' | 'down' | 'left' | 'right';
  readonly backdropOpaque?: boolean;
  readonly backdropColor?: string;
  readonly surface?: SceneSurface;
  readonly children: readonly SceneElement[];
}

export interface SceneSafeArea {
  readonly top?: number;
  readonly bottom?: number;
  readonly left?: number;
  readonly right?: number;
}

export interface SceneSpec {
  readonly id: string;
  readonly title: string;
  readonly viewport: { readonly width: number; readonly height: number };
  readonly scaleFactor?: number;
  readonly dir?: SceneDir;
  readonly theme?: SceneTheme;
  readonly backgroundColor?: string;
  /** Optional macOS global window origin (supports negative secondary-display coordinates). */
  readonly windowOriginPt?: { readonly x: number; readonly y: number };
  readonly safeArea?: SceneSafeArea;
  readonly layoutMargins?: LayoutMargins;
  readonly bundleId?: string;
  readonly packageName?: string;
  readonly backdrops?: readonly SceneBackdrop[];
  readonly elements: readonly SceneElement[];
  readonly layers?: readonly SceneLayer[];
  readonly metadata?: Readonly<Record<string, unknown>>;
}

export function roundCoord(value: number): number {
  return Math.round(value * 100) / 100;
}

export function rectToBoxRect(rect: RectInput): BoxRect {
  const left = roundCoord(rect.x);
  const top = roundCoord(rect.y);
  const width = roundCoord(Math.max(0, rect.width));
  const height = roundCoord(Math.max(0, rect.height));
  return {
    left,
    top,
    right: roundCoord(left + width),
    bottom: roundCoord(top + height),
    width,
    height,
    midX: roundCoord(left + width / 2),
    midY: roundCoord(top + height / 2),
  };
}

export function collectExpectedAtomIds(scene: SceneSpec): string[] {
  const ids: string[] = [];
  const visit = (nodes: readonly SceneElement[]) => {
    for (const node of nodes) {
      if (node.expectAtom) ids.push(node.id);
      if (node.shadow?.innerElements) visit(node.shadow.innerElements);
      if (node.table?.rows) {
        for (const row of node.table.rows) {
          for (const cell of row) {
            if (cell.expectAtom) ids.push(cell.id);
          }
        }
      }
      if (node.children) visit(node.children);
    }
  };
  visit(scene.elements);
  if (scene.layers) {
    for (const layer of scene.layers) {
      visit(layer.children);
    }
  }
  return ids;
}
