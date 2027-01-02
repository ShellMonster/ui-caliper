import type { BoxRect } from './bounds.js';

export type TypographySource = 'css-computed' | 'ax-attributed' | 'native-bridge';

export type TypographyUnit = 'px' | 'pt' | 'dp' | 'sp';

export type TextScriptKind = 'cjk' | 'latin' | 'mixed' | 'other';

export const TYPOGRAPHY_SEMANTIC_ROLES = [
  'page-title',
  'dialog-title',
  'section-heading',
  'card-title',
  'nav-item',
  'segmented-tab',
  'button-solid',
  'button-ghost',
  'menu-option',
  'form-label',
  'field-value',
  'table-header',
  'list-primary',
  'caption-meta',
  'body-prose',
  'excluded-decorative',
] as const;

export type TypographySemanticRole = (typeof TYPOGRAPHY_SEMANTIC_ROLES)[number];

export interface TypographySample {
  readonly sampleId: string;
  readonly atomId?: string;
  readonly source: TypographySource;
  readonly unit: TypographyUnit;
  readonly fontScale?: number;
  readonly fontSize: number;
  readonly fontWeight?: number;
  readonly lineHeight?: number;
  readonly textColorRgb?: readonly [number, number, number];
  readonly lineCount?: number;
  readonly firstLineBaseline?: number;
  readonly lineRects?: readonly BoxRect[];
  readonly rect: BoxRect;
  readonly visualRect?: BoxRect;
  readonly visibleRect?: BoxRect;
  readonly selector: string;
  readonly label: string;
  readonly regionId?: string;
  /** Canonical ancestor/self scope tokens resolved from declared `LayoutSpec` scopes. */
  readonly scopeTokens?: readonly string[];
  readonly fixedOverlayGroupId?: string;
  readonly groupContainerId?: string;
  readonly containerWidth?: number;
  readonly role: TypographySemanticRole;
  readonly slotIndex?: number;
  readonly script: TextScriptKind;
  readonly hasDistinctSurface?: boolean;
  readonly isSelected?: boolean;
  readonly isPlaceholder?: boolean;
  readonly isDisabled?: boolean;
  readonly isFootnote?: boolean;
  readonly headingLevel?: 1 | 2 | 3 | 4 | 5 | 6;
  readonly isEyebrowCandidate?: boolean;
  readonly dynamicScaleLocked?: boolean;
  readonly ambiguousMixedStyle?: boolean;
  readonly leadingIconHeight?: number;
  readonly skipReason?: string;
}

export type TypographyDisabledReason = 'missing-typography-telemetry' | 'no-visible-text';

export interface TypographyCoverage {
  readonly state: 'measured' | 'not-run';
  readonly disabledReason?: TypographyDisabledReason;
  readonly samplesCollected: number;
  readonly samplesRetained: number;
  readonly truncated: boolean;
  readonly rolesCovered: readonly TypographySemanticRole[];
}

/** Shared optional typography telemetry input reserved for native adapters (Android/iOS/macOS). */
export interface NativeTypographyMeasurement {
  readonly fontSize: number;
  readonly fontWeight?: number;
  readonly lineHeight?: number;
  readonly textColorHex?: string;
  readonly lineCount?: number;
  readonly dynamicScaleLocked?: boolean;
}
