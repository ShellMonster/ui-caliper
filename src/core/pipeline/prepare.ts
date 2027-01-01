import type { StandardsStyleFacts, StandardsWorkspaceFacts } from '../advisories/types.js';
import type { StyleFactsIndex } from '../attribution/resolve.js';
import type { FocusProbeEvaluation } from '../dynamic/focus.js';
import type { LockShiftComparison } from '../dynamic/lock-shift.js';
import type { ResponsiveSweepAnalysis } from '../dynamic/sweep.js';
import type { ThemeSwitchComparison } from '../dynamic/theme-regression.js';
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
import {
  assertNoUnsupportedDeferredOptions,
  validateAdvisoryProfileOption,
  validateSurfaceOption,
} from '../options-validation.js';
import type { PillOpticalOptions } from '../optical/primitives.js';
import { retainCanonicalAtoms } from '../order.js';
import type { PixelImage } from '../png-codec.js';
import type { GluedButtonItem } from '../rules/coverage/glued-buttons.js';
import type { SpacingRuleOptions } from '../rules/spacing/context.js';
import type { VisualAtom } from '../types/atom.js';
import type { CoordUnit, PlatformKind, ReportLang } from '../types/base.js';
import type { BoxRect, LayoutMargins, SafeAreaInsets, SnapshotSafeArea } from '../types/bounds.js';
import type { AnalyzerOptions } from '../types/config.js';
import type { ProbeVerdict } from '../types/l0/extensions.js';
import type { PerfStats } from '../types/l0/metrics.js';
import type { FocusReadabilityReferenceItem } from '../types/l1/focus.js';
import type { ExtractedPageContext } from '../types/observation.js';
import type { OpticalOcclusionOverflow } from '../types/paint.js';
import type { LayerMeta } from '../types/scope.js';
import type { PageDomMeta } from '../types/signals.js';
import type { TypographySample } from '../types/typography.js';

export interface CoreAtomAnalysisInput {
  readonly layoutMargins?: LayoutMargins;
  /** Separately sampled DOM targets, including controls below the visual atom size threshold. */
  readonly webTargets?: readonly VisualAtom[];
  readonly webTargetsTruncated?: boolean;
  /** Sidecar nameless clickable icon targets evaluated only by L1 `icon-control-accessible-name` (never enters VisualAtom[] / L0). */
  readonly unlabeledIconTargets?: readonly VisualAtom[];
  readonly unlabeledIconTargetsTruncated?: number;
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
  readonly stats?: Partial<PerfStats>;
  readonly decodedScreenshot?: PixelImage;
  readonly analyzerOptions?: AnalyzerOptions;
  readonly spacingOptions?: SpacingRuleOptions;
  readonly checkPillOptical?: boolean;
  readonly pillOpticalOptions?: PillOpticalOptions;
  /** Opt-in extended L0 checks (4 coverage rules + borderless action-link contrast). Default: false */
  readonly extendedChecks?: boolean;
  /** Opt-in Optical v2 enrichment (APCA Lc experimental ref + Halo P15 + 2D icon centroid). Default: false */
  readonly opticalV2?: boolean;
  /** Opt-in deterministic CSS root-cause attribution attached after finding ID assignment. Default: false */
  readonly rootCause?: boolean;
  /** Opt-in non-scoring dynamic structural comparisons (heading inversion, grid hole, sweep, lock shift, focus). */
  readonly enableComparisons?: boolean;
  /** Read-only observation context supplied by Web adapter when `extendedChecks` / `opticalV2` is enabled. */
  readonly extendedContext?: ExtractedPageContext;
  /** Per-corner button radii facts supplied by Web adapter for glued double-V button checks. */
  readonly buttonCorners?: readonly GluedButtonItem[];
  /** Bounded workspace facts supplied by Web adapter when advisories or LayoutSpec conventions are enabled. */
  readonly workspaceFacts?: StandardsWorkspaceFacts;
  /** Bounded style telemetry supplied by Web adapter when `advisories === 'ai-slop'` or `LayoutSpec` designTokens are enabled. */
  readonly styleFacts?: StandardsStyleFacts;
  /** Bounded computed/authored CSS style index supplied by Web adapter when `rootCause: true`. */
  readonly dynamicStyles?: StyleFactsIndex;
  /** Pre-collected overlay scroll-lock shift comparison (from `exploreLayers` / lock-shift probe). */
  readonly lockShift?: LockShiftComparison;
  /** Pre-collected CDP `:focus-visible` probe evaluations. */
  readonly focusEvaluations?: readonly FocusProbeEvaluation[];
  /** Pre-collected L1 v2 focus reference items (WCAG 2.2 SC 2.4.11 / 2.4.13). */
  readonly focusReferences?: readonly FocusReadabilityReferenceItem[];
  /** Pre-collected responsive sweep analysis. */
  readonly responsiveSweep?: ResponsiveSweepAnalysis;
  /** Pre-collected live light↔dark theme-switch regression comparison. */
  readonly themeSwitch?: ThemeSwitchComparison;
  /** Active color scheme for L2 token set filtering (`light` | `dark` | `no-preference`). */
  readonly colorScheme?: 'light' | 'dark' | 'no-preference';
  /** View key and scope id used to scope L2 -> L3 `PassedSpecProof` exemptions. */
  readonly viewKey?: string;
  readonly scopeId?: string;
  /** Sidecar typography samples collected in the same bounded traversal. */
  readonly typographySamples?: readonly TypographySample[];
  readonly typographyTruncated?: boolean;
  /** Optional sink populated with per-target `ProbeVerdict`s when `extendedChecks` is enabled. */
  readonly probeVerdictsOut?: ProbeVerdict[];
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
  readonly stats: Omit<Partial<PerfStats>, 'samplingTruncated'>;
  readonly preRetainedAtoms?: readonly VisualAtom[];
}

/**
 * Validates all top-level pipeline inputs once and computes canonical pre-retained atoms.
 */
export function preparePipelineInput(input: CoreAtomAnalysisInput): PreparedPipelineContext {
  assertNoUnsupportedDeferredOptions(input, 'analyzeAtomsAndOptical input');
  assertNoUnsupportedDeferredOptions(input.analyzerOptions, 'analyzeAtomsAndOptical analyzerOptions');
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
  if (input.extendedChecks !== undefined && typeof input.extendedChecks !== 'boolean') {
    throw new TypeError(`extendedChecks must be a boolean, got ${typeof input.extendedChecks}`);
  }
  if (input.opticalV2 !== undefined && typeof input.opticalV2 !== 'boolean') {
    throw new TypeError(`opticalV2 must be a boolean, got ${typeof input.opticalV2}`);
  }
  if (input.rootCause !== undefined && typeof input.rootCause !== 'boolean') {
    throw new TypeError(`rootCause must be a boolean, got ${typeof input.rootCause}`);
  }
  if (input.enableComparisons !== undefined && typeof input.enableComparisons !== 'boolean') {
    throw new TypeError(`enableComparisons must be a boolean, got ${typeof input.enableComparisons}`);
  }
  const normalizedAdvisories = validateAdvisoryProfileOption(
    input.analyzerOptions?.advisories,
    'advisories',
  );
  validateSurfaceOption(input.analyzerOptions?.surface, 'surface');
  const normalizedInput: CoreAtomAnalysisInput =
    normalizedAdvisories !== undefined &&
    input.analyzerOptions &&
    normalizedAdvisories !== input.analyzerOptions.advisories
      ? {
          ...input,
          analyzerOptions: {
            ...input.analyzerOptions,
            advisories: normalizedAdvisories,
          },
        }
      : input;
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
    if (atom.role !== undefined || atom.horizontalScroll !== undefined) {
      hasLayoutHints = true;
    }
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
    input: normalizedInput,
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
