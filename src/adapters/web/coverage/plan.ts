import { parseViewportSpec, VIEWPORT_PRESETS } from '../../../core/geometry.js';
import {
  MAX_OBSERVATIONS_PER_TARGET,
  normalizeCoverageFolds,
  validateColorSchemeOption,
  validateConsentModeOption,
  validateCoverageModeOption,
  validateReadOnlyCdpConflicts,
  type CanonicalColorScheme,
  type CanonicalConsentMode,
  type CanonicalCoverageMode,
} from '../../../core/options-validation.js';
import type { ViewportPreset } from '../../../core/types/base.js';
import { validateLocalCdpUrl } from '../../../core/url-sanitize.js';

export type CoverageMode = CanonicalCoverageMode;
export type CoverageColorScheme = CanonicalColorScheme;
export type CoverageConsentMode = CanonicalConsentMode;

export { MAX_OBSERVATIONS_PER_TARGET };

const MOBILE_PRESET_IDS = new Set(['iphone-15', 'pixel-8']);

export interface PlanCoverageInput {
  readonly urls: readonly string[];
  readonly viewports?: readonly (string | ViewportPreset)[];
  readonly coverageMode?: CoverageMode;
  readonly folds?: number;
  readonly fullPage?: boolean;
  readonly colorScheme?: CoverageColorScheme;
  readonly cdpUrl?: string;
  readonly storageState?: string;
  readonly sharedSession?: boolean;
  readonly consentMode?: CoverageConsentMode;
  readonly allowServiceWorkers?: boolean;
  readonly mobileEmulation?: boolean;
  readonly exploreLayers?: boolean;
  readonly maxLayersPerPage?: number;
  readonly focusProbe?: boolean;
  readonly responsiveSweep?: boolean;
  readonly themeSwitchProbe?: boolean;
  readonly maxObservations?: number;
}

export interface PlannedObservation {
  readonly ordinal: number;
  readonly urlIndex: number;
  readonly viewportIndex: number;
  readonly url: string;
  readonly scheme: 'light' | 'dark';
  readonly viewport: ViewportPreset;
  readonly fold: number;
  readonly totalFolds: number;
  readonly mobileEmulation: boolean;
  readonly layerSlots: number;
}

export interface PlannedTargetGroup {
  readonly urlIndex: number;
  readonly viewportIndex: number;
  readonly url: string;
  readonly scheme: 'light' | 'dark';
  readonly viewport: ViewportPreset;
  readonly mobileEmulation: boolean;
  readonly folds: readonly PlannedObservation[];
}

/**
 * Groups consecutive planned fold observations belonging to the same plan target instance
 * without ever collapsing duplicate URLs or duplicate viewports or discarding per-fold `layerSlots`.
 */
export function groupPlannedObservations(
  plan: CoverageExecutionPlan,
): readonly PlannedTargetGroup[] {
  const groups: Array<{
    readonly urlIndex: number;
    readonly viewportIndex: number;
    readonly url: string;
    readonly scheme: 'light' | 'dark';
    readonly viewport: ViewportPreset;
    readonly mobileEmulation: boolean;
    readonly folds: PlannedObservation[];
  }> = [];
  for (const obs of plan.observations) {
    const prev = groups.length > 0 ? groups[groups.length - 1] : undefined;
    const sameInstance =
      prev !== undefined &&
      obs.fold > 0 &&
      obs.fold === prev.folds.length &&
      prev.urlIndex === obs.urlIndex &&
      prev.viewportIndex === obs.viewportIndex &&
      prev.url === obs.url &&
      prev.scheme === obs.scheme &&
      prev.viewport.id === obs.viewport.id &&
      prev.viewport.width === obs.viewport.width &&
      prev.viewport.height === obs.viewport.height;
    if (sameInstance) {
      prev.folds.push(obs);
    } else {
      groups.push({
        urlIndex: obs.urlIndex,
        viewportIndex: obs.viewportIndex,
        url: obs.url,
        scheme: obs.scheme,
        viewport: obs.viewport,
        mobileEmulation: obs.mobileEmulation,
        folds: [obs],
      });
    }
  }
  return groups;
}

export interface CoverageExecutionPlan {
  readonly coverageMode: CoverageMode;
  readonly consentMode: CoverageConsentMode;
  readonly cdpUrl?: string;
  readonly storageState?: string;
  readonly folds: number;
  readonly schemes: readonly ('light' | 'dark')[];
  readonly maxObservations: number;
  readonly totalPlanned: number;
  readonly totalReservedSlots: number;
  readonly truncated: boolean;
  readonly observations: readonly PlannedObservation[];
}

function resolveViewport(vp: string | ViewportPreset): ViewportPreset {
  if (typeof vp === 'string') {
    const preset = VIEWPORT_PRESETS[vp];
    if (preset) return preset;
    const parsed = parseViewportSpec(vp);
    if (parsed.length !== 1) {
      throw new RangeError(`Expected single viewport spec in planCoverage, got "${vp}"`);
    }
    return parsed[0];
  }
  if (
    !vp ||
    typeof vp.width !== 'number' ||
    typeof vp.height !== 'number' ||
    !Number.isFinite(vp.width) ||
    !Number.isFinite(vp.height)
  ) {
    throw new RangeError('Invalid ViewportPreset in planCoverage');
  }
  return vp;
}

function validateCdpUrl(raw: string): string {
  validateLocalCdpUrl(raw);
  return raw;
}

/**
 * Resolves mobile emulation policy:
 * - Explicit `mobileEmulation` boolean ALWAYS takes precedence.
 * - In `enhanced` mode, known mobile presets (`iphone-15`, `pixel-8`) auto-enable emulation.
 * - In `standard` mode, narrow desktops, or responsive sweep, never auto-switches UA.
 */
export function resolveMobileEmulationForPreset(
  preset: ViewportPreset,
  coverageMode: CoverageMode,
  explicitMobileEmulation?: boolean,
  isResponsiveSweep = false,
): boolean {
  if (!MOBILE_PRESET_IDS.has(preset.id)) return false;
  if (explicitMobileEmulation !== undefined) return explicitMobileEmulation;
  if (isResponsiveSweep) return false;
  return coverageMode === 'enhanced';
}

/**
 * Deterministic Track B1 coverage planner (`planCoverage`).
 * - Exact ordering: `scheme -> width -> fold -> layer`.
 * - `--full-page` or `--folds > 1` enters `enhanced` coverageMode unless caller explicitly pins `standard`.
 * - Mutual exclusions: `--folds` vs `--full-page`; `--cdp-url` vs mutating/multi-fold/sweep options.
 * - Hard `<= 32` observations-per-target cap accounting for BOTH folds AND reserved `layerSlots`!
 */
export function planCoverage(input: PlanCoverageInput): CoverageExecutionPlan {
  if (!Array.isArray(input.urls) || input.urls.length === 0) {
    throw new RangeError('planCoverage requires at least one URL');
  }

  const { folds } = normalizeCoverageFolds(input.folds, input.fullPage);

  // `--full-page` or `--folds > 1` explicitly enters enhanced mode
  // unless caller explicitly passed `coverageMode: 'standard'`.
  const validatedCoverageMode = validateCoverageModeOption(input.coverageMode);
  const coverageMode: CoverageMode =
    validatedCoverageMode ?? (input.fullPage || folds > 1 ? 'enhanced' : 'standard');
  const consentMode: CoverageConsentMode =
    validateConsentModeOption(input.consentMode) ?? 'isolate';

  const colorScheme: CoverageColorScheme =
    validateColorSchemeOption(input.colorScheme) ?? 'light';
  const schemes: readonly ('light' | 'dark')[] =
    colorScheme === 'both' ? ['light', 'dark'] : [colorScheme];

  if (input.mobileEmulation !== undefined && typeof input.mobileEmulation !== 'boolean') {
    throw new TypeError(
      `mobileEmulation must be a boolean, got ${typeof input.mobileEmulation}`,
    );
  }
  if (input.cdpUrl !== undefined && (typeof input.cdpUrl !== 'string' || !input.cdpUrl.trim())) {
    throw new RangeError('cdpUrl must be a non-empty string');
  }
  const cdpUrl = input.cdpUrl !== undefined ? validateCdpUrl(input.cdpUrl) : undefined;
  validateReadOnlyCdpConflicts({
    cdpUrl,
    storageState: input.storageState,
    sharedSession: input.sharedSession,
    allowServiceWorkers: input.allowServiceWorkers,
    folds,
    fullPage: input.fullPage === true,
    colorScheme: input.colorScheme,
    explicitViewports: input.viewports !== undefined && input.viewports.length > 0,
    consentMode,
    exploreLayers: input.exploreLayers,
    focusProbe: input.focusProbe,
    responsiveSweep: input.responsiveSweep,
    themeSwitchProbe: input.themeSwitchProbe,
  });

  const maxObservations = input.maxObservations ?? MAX_OBSERVATIONS_PER_TARGET;
  if (
    !Number.isInteger(maxObservations) ||
    maxObservations < 1 ||
    maxObservations > MAX_OBSERVATIONS_PER_TARGET
  ) {
    throw new RangeError(`maxObservations must be an integer in 1..${MAX_OBSERVATIONS_PER_TARGET}`);
  }

  const hasExplicitViewports = input.viewports !== undefined && input.viewports.length > 0;
  const viewports = (
    hasExplicitViewports
      ? input.viewports!
      : cdpUrl
        ? ['13inch']
        : ['13inch', '27inch-1080p']
  ).map(resolveViewport);

  if (input.maxLayersPerPage !== undefined) {
    if (
      typeof input.maxLayersPerPage !== 'number' ||
      !Number.isFinite(input.maxLayersPerPage) ||
      !Number.isInteger(input.maxLayersPerPage) ||
      input.maxLayersPerPage < 1 ||
      input.maxLayersPerPage > MAX_OBSERVATIONS_PER_TARGET
    ) {
      throw new RangeError(
        `maxLayersPerPage must be a finite integer in 1..${MAX_OBSERVATIONS_PER_TARGET}`,
      );
    }
  }
  const requestedLayerSlots = input.exploreLayers ? (input.maxLayersPerPage ?? 6) : 1;

  const observations: PlannedObservation[] = [];
  let truncated = false;
  let globalOrdinal = 0;
  let totalReservedSlots = 0;

  for (let urlIndex = 0; urlIndex < input.urls.length; urlIndex++) {
    const url = input.urls[urlIndex];
    if (cdpUrl && totalReservedSlots >= maxObservations) {
      truncated = true;
      break;
    }
    let targetSlotsUsed = 0;
    // Overlay layer exploration only executes on fold 0; subsequent folds consume 1 slot each.
    const slotsPerViewportScheme = requestedLayerSlots + Math.max(0, folds - 1);
    const targetDemand = schemes.length * viewports.length * slotsPerViewportScheme;
    if (targetDemand > maxObservations) {
      truncated = true;
    }

    // Exact contract order: scheme -> width -> fold -> layer
    for (const scheme of schemes) {
      for (let viewportIndex = 0; viewportIndex < viewports.length; viewportIndex++) {
        const vp = viewports[viewportIndex];
        const mobileEmulation = resolveMobileEmulationForPreset(
          vp,
          coverageMode,
          input.mobileEmulation,
          Boolean(input.responsiveSweep),
        );
        for (let fold = 0; fold < folds; fold++) {
          const remainingSlots = maxObservations - targetSlotsUsed;
          if (remainingSlots <= 0) {
            truncated = true;
            break;
          }
          const foldRequestedSlots = fold === 0 ? requestedLayerSlots : 1;
          const grantedLayerSlots = Math.min(foldRequestedSlots, remainingSlots);
          if (grantedLayerSlots < foldRequestedSlots) {
            truncated = true;
          }
          observations.push({
            ordinal: globalOrdinal++,
            urlIndex,
            viewportIndex,
            url,
            scheme,
            viewport: vp,
            fold,
            totalFolds: folds,
            mobileEmulation,
            layerSlots: grantedLayerSlots,
          });
          targetSlotsUsed += grantedLayerSlots;
          totalReservedSlots += grantedLayerSlots;
        }
        if (targetSlotsUsed >= maxObservations) break;
      }
      if (targetSlotsUsed >= maxObservations) break;
    }
  }

  return {
    coverageMode,
    consentMode,
    ...(cdpUrl ? { cdpUrl } : {}),
    ...(input.storageState ? { storageState: input.storageState } : {}),
    folds,
    schemes,
    maxObservations,
    totalPlanned: observations.length,
    totalReservedSlots,
    truncated,
    observations,
  };
}
