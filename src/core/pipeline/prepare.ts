import { validateAtomBoundsEvidence } from '../evidence/bounds.js';
import { defaultUnitForPlatform, validatePlatformKind } from '../evidence/confidence.js';
import {
  createOpticalOcclusionIndex,
  validateOpticalOcclusionOverflow,
  type OpticalOcclusionIndex,
} from '../evidence/occlusion.js';
import { validateSafeAreaInsets, validateSnapshotSafeArea } from '../evidence/safe-area.js';
import { validateViewportDimensions } from '../geometry.js';
import { validateLayoutMargins } from '../guidelines.js';
import { normalizeReportLang } from '../i18n.js';
import type { PillOpticalOptions } from '../optical/primitives.js';
import { retainCanonicalAtoms } from '../order.js';
import type { PixelImage } from '../png-codec.js';
import type { SpacingRuleOptions } from '../rules/spacing/context.js';
import type { VisualAtom } from '../types/atom.js';
import type { CoordUnit, PlatformKind, ReportLang } from '../types/base.js';
import type { BoxRect, LayoutMargins, SafeAreaInsets, SnapshotSafeArea } from '../types/bounds.js';
import type { AnalyzerOptions } from '../types/config.js';
import type { ObservationStats } from '../types/observation.js';
import type { OpticalOcclusionOverflow } from '../types/paint.js';
import type { LayerMeta } from '../types/scope.js';
import type { PageDomMeta } from '../types/signals.js';

export interface CoreAtomAnalysisInput {
  readonly layoutMargins?: LayoutMargins;
  /** Separately sampled DOM targets, including controls below the visual atom size threshold. */
  readonly webTargets?: readonly VisualAtom[];
  readonly webTargetsTruncated?: boolean;
  readonly atoms: readonly VisualAtom[];
  readonly viewport: { readonly width: number; readonly height: number };
  readonly platform?: PlatformKind;
  readonly unit?: CoordUnit;
  readonly scaleFactor?: number;
  readonly layer?: LayerMeta;
  readonly pageMeta?: PageDomMeta;
  /** Measured or adapter-supplied safe-area insets from `CaptureSnapshot.safeArea` (lower priority than explicit config). */
  readonly snapshotSafeArea?: SnapshotSafeArea;
  /** Same-layer viewport logical rects occluding this layer's screenshot pixels. */
  readonly opticalOcclusions?: readonly BoxRect[];
  /**
   * Conservative per-layer fallback signal emitted by native adapters when generated occlusion
   * masks exceed `MAX_OPTICAL_OCCLUSIONS`: skips pixel sampling and pixel overlap suppression
   * for this layer while preserving geometry checks.
   */
  readonly opticalOcclusionOverflow?: OpticalOcclusionOverflow;
  readonly lang?: ReportLang;
  readonly stats?: Partial<ObservationStats>;
  readonly decodedScreenshot?: PixelImage;
  readonly analyzerOptions?: AnalyzerOptions;
  readonly spacingOptions?: SpacingRuleOptions;
  readonly checkPillOptical?: boolean;
  readonly pillOpticalOptions?: PillOpticalOptions;
}

export function mergeSafeAreaInsets(
  base?: SafeAreaInsets,
  override?: SafeAreaInsets,
): SafeAreaInsets | undefined {
  if (!base && !override) return undefined;
  return {
    ...(base?.top !== undefined ? { top: base.top } : {}),
    ...(base?.bottom !== undefined ? { bottom: base.bottom } : {}),
    ...(base?.left !== undefined ? { left: base.left } : {}),
    ...(base?.right !== undefined ? { right: base.right } : {}),
    ...(override?.top !== undefined ? { top: override.top } : {}),
    ...(override?.bottom !== undefined ? { bottom: override.bottom } : {}),
    ...(override?.left !== undefined ? { left: override.left } : {}),
    ...(override?.right !== undefined ? { right: override.right } : {}),
  };
}

export interface PreparedPipelineContext {
  readonly input: CoreAtomAnalysisInput;
  readonly platform: PlatformKind;
  readonly unit: CoordUnit;
  readonly lang: ReportLang;
  readonly scaleFactor: number;
  readonly occlusionIndex: OpticalOcclusionIndex;
  readonly opticalOcclusionOverflow?: OpticalOcclusionOverflow;
  readonly hasLayoutHints: boolean;
  readonly samplingTruncated?: boolean;
  readonly stats: Omit<Partial<ObservationStats>, 'samplingTruncated'>;
  readonly preRetainedAtoms?: readonly VisualAtom[];
}

/**
 * Validates all top-level pipeline inputs once and computes canonical pre-retained atoms.
 */
export function preparePipelineInput(input: CoreAtomAnalysisInput): PreparedPipelineContext {
  validateViewportDimensions(input.viewport);
  if (input.platform !== undefined) {
    validatePlatformKind(input.platform);
  }
  if (input.spacingOptions?.platform !== undefined) {
    validatePlatformKind(input.spacingOptions.platform);
  }
  if (
    input.platform !== undefined &&
    input.spacingOptions?.platform !== undefined &&
    input.platform !== input.spacingOptions.platform
  ) {
    throw new RangeError(
      `Conflicting platform: input.platform ('${input.platform}') does not match spacingOptions.platform ('${input.spacingOptions.platform}')`,
    );
  }
  const platform: PlatformKind = input.platform ?? input.spacingOptions?.platform ?? 'web';
  validatePlatformKind(platform);
  const unit = input.unit ?? defaultUnitForPlatform(platform);
  const lang: ReportLang = normalizeReportLang(input.lang ?? input.analyzerOptions?.lang);
  const scaleFactor = input.scaleFactor ?? 1;
  if (
    typeof scaleFactor !== 'number' ||
    !Number.isFinite(scaleFactor) ||
    scaleFactor <= 0 ||
    scaleFactor > 10
  ) {
    throw new RangeError(
      `scaleFactor must be a finite number in (0, 10], got ${String(scaleFactor)}`,
    );
  }
  validateSafeAreaInsets('analyzerOptions.safeAreaInsets', input.analyzerOptions?.safeAreaInsets);
  validateSafeAreaInsets('spacingOptions.safeAreaInsets', input.spacingOptions?.safeAreaInsets);
  if (input.layoutMargins !== undefined) validateLayoutMargins(input.layoutMargins);
  if (input.analyzerOptions?.layoutMargins !== undefined) {
    validateLayoutMargins(input.analyzerOptions.layoutMargins);
  }
  validateSnapshotSafeArea(input.snapshotSafeArea);
  validateSnapshotSafeArea(input.spacingOptions?.snapshotSafeArea);
  const occlusionIndex = createOpticalOcclusionIndex(input.opticalOcclusions);
  const opticalOcclusionOverflow = validateOpticalOcclusionOverflow(
    input.opticalOcclusionOverflow,
    input.opticalOcclusions,
  );
  if (!Array.isArray(input.atoms)) {
    throw new TypeError('atoms must be an array of VisualAtom');
  }
  let hasLayoutHints = false;
  for (const atom of input.atoms) {
    validateAtomBoundsEvidence(atom);
    if (atom.role !== undefined || atom.horizontalScroll !== undefined) hasLayoutHints = true;
  }

  const { samplingTruncated, ...stats } = input.stats ?? {};
  const rawMaxAtoms = input.analyzerOptions?.maxAtoms ?? 1200;
  const preRetainedAtoms =
    typeof rawMaxAtoms === 'number' &&
    Number.isFinite(rawMaxAtoms) &&
    rawMaxAtoms >= 1 &&
    rawMaxAtoms <= 5000
      ? retainCanonicalAtoms(input.atoms, Math.floor(rawMaxAtoms))
      : undefined;

  return {
    input,
    platform,
    unit,
    lang,
    scaleFactor,
    occlusionIndex,
    opticalOcclusionOverflow,
    hasLayoutHints,
    samplingTruncated,
    stats,
    preRetainedAtoms,
  };
}
