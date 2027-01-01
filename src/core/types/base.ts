export type PlatformKind = 'web' | 'ios' | 'android' | 'macos';

export type ReportLang = 'zh' | 'en';

export type CoordUnit = 'px' | 'pt' | 'dp';

export const LAYER_KINDS = [
  'base',
  'dropdown',
  'menu',
  'popover',
  'dialog',
  'drawer',
  'sheet',
  'tab-panel',
] as const;

export type LayerKind = (typeof LAYER_KINDS)[number];

export const VALID_LAYER_KINDS: ReadonlySet<LayerKind> = new Set(LAYER_KINDS);

export type AtomKind = 'control' | 'card' | 'heading' | 'table';

export type ExtractionConfidence = 'normal' | 'low-coverage' | 'unscorable';

export type Axis = 'x' | 'y';

export type EdgeType = 'left' | 'right' | 'top' | 'bottom' | 'midY';

export type FindingAxis = Axis | 'size' | 'optical' | 'spacing';

export type LayoutDirection = 'ltr' | 'rtl';

export interface ViewportPreset {
  readonly id: string;
  readonly label: string;
  readonly width: number;
  readonly height: number;
}

export interface DeviceInfo {
  readonly id?: string;
  readonly name?: string;
  readonly packageName?: string;
  readonly bundleId?: string;
  readonly appName?: string;
  readonly osVersion?: string;
  readonly driver?: string;
  readonly screenshotError?: string;
}
