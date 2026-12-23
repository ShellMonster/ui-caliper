import type { FindingAxis, PlatformKind } from './types/base.js';

export const FINDING_RULES = [
  // 1. Sparse Pixel Rails & Dimension Alignment (6 rules)
  'x-rail-left-drift',
  'x-rail-right-drift',
  'y-rail-row-misalign',
  'y-rail-card-top-drift',
  'y-rail-card-bottom-drift',
  'row-height-inconsistent',
  // 2. Spacing, Block Breathing, Padding, Collisions, Grid & Mobile Guidelines (18 rules)
  'sibling-gap-inconsistent',
  'block-gap-collapsed',
  'heading-proximity-violation',
  'card-padding-asymmetry',
  'card-padding-vertical-asymmetry',
  'card-padding-inconsistent',
  'viewport-margin-asymmetry',
  'viewport-edge-flush',
  'element-overlap',
  'element-crowded',
  'content-clipped-or-overflow',
  'grid-column-width-drift',
  'container-center-drift',
  'form-label-control-misalign',
  'responsive-stretch-overflow',
  'safe-area-violation',
  'touch-target-too-small',
  'spacing-off-grid',
  // 3. Pixel-Ink Optical Centering, Real-Pixel Contrast & Surface Visibility (10 rules)
  'pill-text-vertical-asymmetry',
  'pill-group-text-padding-drift',
  'pill-text-horizontal-asymmetry',
  'icon-text-misalign',
  'icon-text-gap-drift',
  'icon-text-contact',
  'field-text-optical-drift',
  'field-group-text-inset-drift',
  'low-contrast-text',
  'surface-boundary-invisible',
  // 4. Web DOM Layout Integrity & Media Rules (5 rules)
  'control-unexpected-wrap',
  'horizontal-page-overflow',
  'table-header-cell-misalign',
  'image-aspect-distortion',
  'focus-ring-clipped',
  // 5. Multi-Layer Popover & Overlay Rules (3 rules)
  'popover-anchor-misalign',
  'popover-anchor-gap',
  'popover-viewport-overflow',
] as const;

export type FindingRule = (typeof FINDING_RULES)[number];

export type RuleDeltaKind =
  | 'unit'
  | 'area-unit'
  | 'contrast-ratio'
  | 'surface-luminance'
  | 'aspect-ratio'
  | 'line-count';

export type RuleEvidenceMeasurement = 'geometry' | 'pixels' | 'pixel-estimate' | 'none';

export type RuleLimitationKey =
  | 'offscreen-subject'
  | 'no-saved-screenshot'
  | 'static-focus'
  | 'unknown-clearance'
  | 'unverified-icon-overlap'
  | 'unverified-clipping'
  | 'layout-rect-fallback'
  | 'inferred-safe-area';

export interface RuleDescriptor {
  readonly rule: FindingRule;
  readonly axis: FindingAxis;
  readonly applicablePlatforms: readonly PlatformKind[];
  readonly deltaKind: RuleDeltaKind;
  /** Unit semantics for `spacingMetrics.measuredPx` when distinct from `deltaPx` (e.g. overlap area). */
  readonly spacingMeasuredUnitKind?: 'unit' | 'area-unit';
  readonly defaultMeasurement: RuleEvidenceMeasurement;
  readonly defaultLimitations: readonly RuleLimitationKey[];
  /** Suppress the redundant `spacing:` debug line in HTML when the diagnosis already displays its exact unit. */
  readonly hideSpacingNoteInHtml?: boolean;
}

const ALL_PLATFORMS: readonly PlatformKind[] = ['web', 'ios', 'android', 'macos'];
const MOBILE_PLATFORMS: readonly PlatformKind[] = ['ios', 'android'];
const DESKTOP_PLATFORMS: readonly PlatformKind[] = ['web', 'macos'];
const WEB_ONLY: readonly PlatformKind[] = ['web'];

function defineRule(descriptor: RuleDescriptor): RuleDescriptor {
  return descriptor;
}

export const RULE_CATALOG: Readonly<Record<FindingRule, RuleDescriptor>> = {
  // 1. Sparse Pixel Rails & Dimension Alignment
  'x-rail-left-drift': defineRule({
    rule: 'x-rail-left-drift',
    axis: 'x',
    applicablePlatforms: ALL_PLATFORMS,
    deltaKind: 'unit',
    defaultMeasurement: 'geometry',
    defaultLimitations: [],
  }),
  'x-rail-right-drift': defineRule({
    rule: 'x-rail-right-drift',
    axis: 'x',
    applicablePlatforms: ALL_PLATFORMS,
    deltaKind: 'unit',
    defaultMeasurement: 'geometry',
    defaultLimitations: [],
  }),
  'y-rail-row-misalign': defineRule({
    rule: 'y-rail-row-misalign',
    axis: 'y',
    applicablePlatforms: ALL_PLATFORMS,
    deltaKind: 'unit',
    defaultMeasurement: 'geometry',
    defaultLimitations: [],
  }),
  'y-rail-card-top-drift': defineRule({
    rule: 'y-rail-card-top-drift',
    axis: 'y',
    applicablePlatforms: ALL_PLATFORMS,
    deltaKind: 'unit',
    defaultMeasurement: 'geometry',
    defaultLimitations: [],
  }),
  'y-rail-card-bottom-drift': defineRule({
    rule: 'y-rail-card-bottom-drift',
    axis: 'y',
    applicablePlatforms: ALL_PLATFORMS,
    deltaKind: 'unit',
    defaultMeasurement: 'geometry',
    defaultLimitations: [],
  }),
  'row-height-inconsistent': defineRule({
    rule: 'row-height-inconsistent',
    axis: 'size',
    applicablePlatforms: ALL_PLATFORMS,
    deltaKind: 'unit',
    defaultMeasurement: 'geometry',
    defaultLimitations: [],
  }),

  // 2. Spacing, Block Breathing, Padding, Collisions, Grid & Mobile Guidelines
  'sibling-gap-inconsistent': defineRule({
    rule: 'sibling-gap-inconsistent',
    axis: 'spacing',
    applicablePlatforms: ALL_PLATFORMS,
    deltaKind: 'unit',
    defaultMeasurement: 'geometry',
    defaultLimitations: [],
  }),
  'block-gap-collapsed': defineRule({
    rule: 'block-gap-collapsed',
    axis: 'spacing',
    applicablePlatforms: ALL_PLATFORMS,
    deltaKind: 'unit',
    defaultMeasurement: 'geometry',
    defaultLimitations: [],
  }),
  'heading-proximity-violation': defineRule({
    rule: 'heading-proximity-violation',
    axis: 'spacing',
    applicablePlatforms: ALL_PLATFORMS,
    deltaKind: 'unit',
    defaultMeasurement: 'geometry',
    defaultLimitations: [],
  }),
  'card-padding-asymmetry': defineRule({
    rule: 'card-padding-asymmetry',
    axis: 'spacing',
    applicablePlatforms: ALL_PLATFORMS,
    deltaKind: 'unit',
    defaultMeasurement: 'geometry',
    defaultLimitations: [],
  }),
  'card-padding-vertical-asymmetry': defineRule({
    rule: 'card-padding-vertical-asymmetry',
    axis: 'spacing',
    applicablePlatforms: ALL_PLATFORMS,
    deltaKind: 'unit',
    defaultMeasurement: 'geometry',
    defaultLimitations: [],
  }),
  'card-padding-inconsistent': defineRule({
    rule: 'card-padding-inconsistent',
    axis: 'spacing',
    applicablePlatforms: ALL_PLATFORMS,
    deltaKind: 'unit',
    defaultMeasurement: 'geometry',
    defaultLimitations: [],
  }),
  'viewport-margin-asymmetry': defineRule({
    rule: 'viewport-margin-asymmetry',
    axis: 'spacing',
    applicablePlatforms: ALL_PLATFORMS,
    deltaKind: 'unit',
    defaultMeasurement: 'geometry',
    defaultLimitations: [],
  }),
  'viewport-edge-flush': defineRule({
    rule: 'viewport-edge-flush',
    axis: 'spacing',
    applicablePlatforms: ALL_PLATFORMS,
    deltaKind: 'unit',
    defaultMeasurement: 'geometry',
    defaultLimitations: [],
  }),
  'element-overlap': defineRule({
    rule: 'element-overlap',
    axis: 'spacing',
    applicablePlatforms: ALL_PLATFORMS,
    deltaKind: 'unit',
    spacingMeasuredUnitKind: 'area-unit',
    defaultMeasurement: 'geometry',
    defaultLimitations: [],
  }),
  'element-crowded': defineRule({
    rule: 'element-crowded',
    axis: 'spacing',
    applicablePlatforms: ALL_PLATFORMS,
    deltaKind: 'unit',
    defaultMeasurement: 'geometry',
    defaultLimitations: [],
  }),
  'content-clipped-or-overflow': defineRule({
    rule: 'content-clipped-or-overflow',
    axis: 'spacing',
    applicablePlatforms: ALL_PLATFORMS,
    deltaKind: 'unit',
    defaultMeasurement: 'geometry',
    defaultLimitations: ['unverified-clipping'],
  }),
  'grid-column-width-drift': defineRule({
    rule: 'grid-column-width-drift',
    axis: 'size',
    applicablePlatforms: ALL_PLATFORMS,
    deltaKind: 'unit',
    defaultMeasurement: 'geometry',
    defaultLimitations: [],
  }),
  'container-center-drift': defineRule({
    rule: 'container-center-drift',
    axis: 'x',
    applicablePlatforms: ALL_PLATFORMS,
    deltaKind: 'unit',
    defaultMeasurement: 'geometry',
    defaultLimitations: [],
  }),
  'form-label-control-misalign': defineRule({
    rule: 'form-label-control-misalign',
    axis: 'spacing',
    applicablePlatforms: ALL_PLATFORMS,
    deltaKind: 'unit',
    defaultMeasurement: 'geometry',
    defaultLimitations: [],
  }),
  'responsive-stretch-overflow': defineRule({
    rule: 'responsive-stretch-overflow',
    axis: 'size',
    applicablePlatforms: DESKTOP_PLATFORMS,
    deltaKind: 'unit',
    defaultMeasurement: 'geometry',
    defaultLimitations: [],
  }),
  'safe-area-violation': defineRule({
    rule: 'safe-area-violation',
    axis: 'spacing',
    applicablePlatforms: MOBILE_PLATFORMS,
    deltaKind: 'unit',
    defaultMeasurement: 'geometry',
    defaultLimitations: [],
  }),
  'touch-target-too-small': defineRule({
    rule: 'touch-target-too-small',
    axis: 'size',
    applicablePlatforms: MOBILE_PLATFORMS,
    deltaKind: 'unit',
    defaultMeasurement: 'geometry',
    defaultLimitations: [],
  }),
  'spacing-off-grid': defineRule({
    rule: 'spacing-off-grid',
    axis: 'spacing',
    applicablePlatforms: ALL_PLATFORMS,
    deltaKind: 'unit',
    defaultMeasurement: 'geometry',
    defaultLimitations: [],
  }),

  // 3. Pixel-Ink Optical Centering, Real-Pixel Contrast & Surface Visibility
  'pill-text-vertical-asymmetry': defineRule({
    rule: 'pill-text-vertical-asymmetry',
    axis: 'optical',
    applicablePlatforms: ALL_PLATFORMS,
    deltaKind: 'unit',
    defaultMeasurement: 'pixels',
    defaultLimitations: [],
  }),
  'pill-group-text-padding-drift': defineRule({
    rule: 'pill-group-text-padding-drift',
    axis: 'optical',
    applicablePlatforms: ALL_PLATFORMS,
    deltaKind: 'unit',
    defaultMeasurement: 'pixels',
    defaultLimitations: [],
  }),
  'pill-text-horizontal-asymmetry': defineRule({
    rule: 'pill-text-horizontal-asymmetry',
    axis: 'optical',
    applicablePlatforms: ALL_PLATFORMS,
    deltaKind: 'unit',
    defaultMeasurement: 'pixels',
    defaultLimitations: [],
  }),
  'icon-text-misalign': defineRule({
    rule: 'icon-text-misalign',
    axis: 'optical',
    applicablePlatforms: ALL_PLATFORMS,
    deltaKind: 'unit',
    defaultMeasurement: 'pixels',
    defaultLimitations: [],
  }),
  'icon-text-gap-drift': defineRule({
    rule: 'icon-text-gap-drift',
    axis: 'optical',
    applicablePlatforms: ALL_PLATFORMS,
    deltaKind: 'unit',
    defaultMeasurement: 'pixels',
    defaultLimitations: [],
  }),
  'icon-text-contact': defineRule({
    rule: 'icon-text-contact',
    axis: 'optical',
    applicablePlatforms: ALL_PLATFORMS,
    deltaKind: 'unit',
    defaultMeasurement: 'pixels',
    defaultLimitations: [],
  }),
  'field-text-optical-drift': defineRule({
    rule: 'field-text-optical-drift',
    axis: 'optical',
    applicablePlatforms: ALL_PLATFORMS,
    deltaKind: 'unit',
    defaultMeasurement: 'pixels',
    defaultLimitations: [],
  }),
  'field-group-text-inset-drift': defineRule({
    rule: 'field-group-text-inset-drift',
    axis: 'optical',
    applicablePlatforms: ALL_PLATFORMS,
    deltaKind: 'unit',
    defaultMeasurement: 'pixels',
    defaultLimitations: [],
  }),
  'low-contrast-text': defineRule({
    rule: 'low-contrast-text',
    axis: 'optical',
    applicablePlatforms: ALL_PLATFORMS,
    deltaKind: 'contrast-ratio',
    defaultMeasurement: 'pixels',
    defaultLimitations: [],
  }),
  'surface-boundary-invisible': defineRule({
    rule: 'surface-boundary-invisible',
    axis: 'optical',
    applicablePlatforms: ALL_PLATFORMS,
    deltaKind: 'surface-luminance',
    defaultMeasurement: 'pixels',
    defaultLimitations: [],
    hideSpacingNoteInHtml: true,
  }),

  // 4. Web DOM Layout Integrity & Media Rules
  'control-unexpected-wrap': defineRule({
    rule: 'control-unexpected-wrap',
    axis: 'size',
    applicablePlatforms: WEB_ONLY,
    deltaKind: 'line-count',
    defaultMeasurement: 'geometry',
    defaultLimitations: [],
    hideSpacingNoteInHtml: true,
  }),
  'horizontal-page-overflow': defineRule({
    rule: 'horizontal-page-overflow',
    axis: 'spacing',
    applicablePlatforms: WEB_ONLY,
    deltaKind: 'unit',
    defaultMeasurement: 'geometry',
    defaultLimitations: [],
  }),
  'table-header-cell-misalign': defineRule({
    rule: 'table-header-cell-misalign',
    axis: 'x',
    applicablePlatforms: WEB_ONLY,
    deltaKind: 'unit',
    defaultMeasurement: 'geometry',
    defaultLimitations: [],
  }),
  'image-aspect-distortion': defineRule({
    rule: 'image-aspect-distortion',
    axis: 'optical',
    applicablePlatforms: WEB_ONLY,
    deltaKind: 'aspect-ratio',
    defaultMeasurement: 'geometry',
    defaultLimitations: [],
    hideSpacingNoteInHtml: true,
  }),
  'focus-ring-clipped': defineRule({
    rule: 'focus-ring-clipped',
    axis: 'spacing',
    applicablePlatforms: WEB_ONLY,
    deltaKind: 'unit',
    defaultMeasurement: 'geometry',
    defaultLimitations: ['static-focus'],
    hideSpacingNoteInHtml: true,
  }),

  // 5. Multi-Layer Popover & Overlay Rules
  'popover-anchor-misalign': defineRule({
    rule: 'popover-anchor-misalign',
    axis: 'x',
    applicablePlatforms: ALL_PLATFORMS,
    deltaKind: 'unit',
    defaultMeasurement: 'geometry',
    defaultLimitations: [],
  }),
  'popover-anchor-gap': defineRule({
    rule: 'popover-anchor-gap',
    axis: 'spacing',
    applicablePlatforms: ALL_PLATFORMS,
    deltaKind: 'unit',
    defaultMeasurement: 'geometry',
    defaultLimitations: [],
  }),
  'popover-viewport-overflow': defineRule({
    rule: 'popover-viewport-overflow',
    axis: 'spacing',
    applicablePlatforms: ALL_PLATFORMS,
    deltaKind: 'unit',
    defaultMeasurement: 'geometry',
    defaultLimitations: [],
  }),
};
