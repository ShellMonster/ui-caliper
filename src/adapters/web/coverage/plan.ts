import { parseViewportSpec, VIEWPORT_PRESETS } from '../../../core/geometry.js';
import type { ViewportPreset } from '../../../core/types/base.js';

export type CoverageMode = 'legacy' | 'enhanced';
export type CoverageColorScheme = 'light' | 'dark' | 'both';
export type CoverageConsentMode = 'isolate' | 'dismiss';

export const MAX_OBSERVATIONS_PER_TARGET = 32;
export const FULL_PAGE_DEFAULT_FOLDS = 5;
export const MAX_ALLOWED_FOLDS = 8;

const MOBILE_PRESET_IDS = new Set(['iphone-15', 'pixel-8']);
const LOCAL_CDP_HOSTS = new Set(['127.0.0.1', 'localhost']);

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
  readonly mobileEmulation?: boolean;
  readonly exploreLayers?: boolean;
  readonly maxLayersPerPage?: number;
  readonly focusProbe?: boolean;
  readonly responsiveSweep?: boolean;
  readonly maxObservations?: number;
}

export interface PlannedObservation {
  readonly ordinal: number;
  readonly url: string;
  readonly scheme: 'light' | 'dark';
  readonly viewport: ViewportPreset;
  readonly fold: number;
  readonly totalFolds: number;
  readonly mobileEmulation: boolean;
  readonly layerSlots: number;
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
    return preset ?? parseViewportSpec(vp);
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
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new RangeError('cdpUrl must be a valid local URL');
  }
  if (u.protocol !== 'http:' && u.protocol !== 'ws:') {
    throw new RangeError('cdpUrl must use http: or ws: protocol');
  }
  if (u.username || u.password) {
    throw new RangeError('cdpUrl must not contain credentials');
  }
  if (!LOCAL_CDP_HOSTS.has(u.hostname.toLowerCase())) {
    throw new RangeError('cdpUrl must point to a local loopback host (127.0.0.1 or localhost)');
  }
  return raw;
}

/**
 * Resolves mobile emulation policy:
 * - Explicit `mobileEmulation` boolean ALWAYS takes precedence.
 * - In `enhanced` mode, known mobile presets (`iphone-15`, `pixel-8`) auto-enable emulation.
 * - In `legacy` mode, narrow desktops, or responsive sweep, never auto-switches UA.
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
 * - `--full-page` or `--folds > 1` enters `enhanced` coverageMode unless caller explicitly pins `legacy`.
 * - Mutual exclusions: `--folds` vs `--full-page`; `--cdp-url` vs mutating/multi-fold/sweep options.
 * - Hard `<= 32` observations-per-target cap accounting for BOTH folds AND reserved `layerSlots`!
 */
export function planCoverage(input: PlanCoverageInput): CoverageExecutionPlan {
  if (!Array.isArray(input.urls) || input.urls.length === 0) {
    throw new RangeError('planCoverage requires at least one URL');
  }

  if (input.folds !== undefined && input.fullPage === true) {
    throw new RangeError('folds and fullPage are mutually exclusive');
  }
  if (input.folds !== undefined) {
    if (!Number.isInteger(input.folds) || input.folds < 1 || input.folds > MAX_ALLOWED_FOLDS) {
      throw new RangeError(`folds must be an integer in 1..${MAX_ALLOWED_FOLDS}`);
    }
  }
  const folds = input.fullPage ? FULL_PAGE_DEFAULT_FOLDS : (input.folds ?? 1);

  // Per contract §8 Step C3: `--full-page` or `--folds > 1` explicitly enters enhanced mode
  // unless caller explicitly passed `coverageMode: 'legacy'`.
  const coverageMode: CoverageMode =
    input.coverageMode ?? (input.fullPage || folds > 1 ? 'enhanced' : 'legacy');
  const consentMode: CoverageConsentMode = input.consentMode ?? 'isolate';

  const colorScheme: CoverageColorScheme = input.colorScheme ?? 'light';
  const schemes: readonly ('light' | 'dark')[] =
    colorScheme === 'both' ? ['light', 'dark'] : [colorScheme];

  const cdpUrl = input.cdpUrl ? validateCdpUrl(input.cdpUrl) : undefined;
  if (cdpUrl) {
    const conflicts: string[] = [];
    if (input.storageState) conflicts.push('storageState');
    if (input.sharedSession) conflicts.push('sharedSession');
    if (folds > 1 || input.fullPage) conflicts.push('folds/fullPage');
    if (input.colorScheme !== undefined) conflicts.push(`colorScheme=${input.colorScheme}`);
    if (input.viewports !== undefined && input.viewports.length > 0) conflicts.push('viewports');
    if (consentMode === 'dismiss') conflicts.push('consentMode=dismiss');
    if (input.exploreLayers) conflicts.push('exploreLayers');
    if (input.focusProbe) conflicts.push('focusProbe');
    if (input.responsiveSweep) conflicts.push('responsiveSweep');
    if (conflicts.length > 0) {
      throw new RangeError(`cdpUrl cannot be combined with ${conflicts.join(', ')}`);
    }
  }

  const maxObservations = input.maxObservations ?? MAX_OBSERVATIONS_PER_TARGET;
  if (
    !Number.isInteger(maxObservations) ||
    maxObservations < 1 ||
    maxObservations > MAX_OBSERVATIONS_PER_TARGET
  ) {
    throw new RangeError(`maxObservations must be an integer in 1..${MAX_OBSERVATIONS_PER_TARGET}`);
  }

  const rawViewports = input.viewports && input.viewports.length > 0 ? input.viewports : ['13inch'];
  const viewports = rawViewports
    .map(resolveViewport)
    .sort((a, b) => b.width - a.width || b.height - a.height);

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

  for (const url of input.urls) {
    let targetSlotsUsed = 0;
    const targetDemand = schemes.length * viewports.length * folds * requestedLayerSlots;
    if (targetDemand > maxObservations) {
      truncated = true;
    }

    // Exact contract order: scheme -> width -> fold -> layer
    for (const scheme of schemes) {
      for (const vp of viewports) {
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
          const grantedLayerSlots = Math.min(requestedLayerSlots, remainingSlots);
          if (grantedLayerSlots < requestedLayerSlots) {
            truncated = true;
          }
          observations.push({
            ordinal: globalOrdinal++,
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
