import type { ExtendedRailGridAnalysis, RailGridAnalysis } from './analysis.js';
import type { CoordUnit, DeviceInfo, PlatformKind, ViewportPreset } from './base.js';
import type { AdvisoryMode083, SurfaceOption } from './config.js';
import type { ProbeVerdict } from './l0/extensions.js';
import type { FindingCropArtifact } from './l0/finding.js';
import type { ObservationKey } from './observation.js';
import type { LayerMeta } from './scope.js';

export interface ViewProvenance {
  readonly reportSchemaVersion: 2;
  readonly configurationKey: string;
  readonly detectorVersion: string;
  readonly planKey: string;
  readonly planned: number;
  readonly ordinal: number;
  readonly complete: boolean;
  readonly key: ObservationKey;
  readonly effectiveConfig?: Readonly<{
    readonly extendedChecks: boolean;
    readonly advisories: AdvisoryMode083;
    readonly surface?: SurfaceOption;
    readonly checkPillOptical: boolean;
    readonly guidelines: string;
    readonly gridStepPx?: number;
    readonly exploreLayers: boolean;
  }>;
}

export interface PageScanResult {
  readonly url: string;
  readonly title: string;
  readonly platform?: PlatformKind;
  readonly unit?: CoordUnit;
  readonly scaleFactor?: number;
  readonly deviceInfo?: DeviceInfo;
  readonly layer?: LayerMeta;
  readonly viewport: ViewportPreset;
  readonly analysis: RailGridAnalysis;
  /** Geometry is available, but reliable pixel sampling was unavailable. */
  readonly opticalSkipReason?: 'backdrop' | 'layer-isolation-failed' | 'pixel-limit-exceeded' | 'screenshot-failed';
  readonly screenshotPath?: string;
  readonly crops?: readonly FindingCropArtifact[];
  readonly error?: string;
  readonly scannedAt: string;
}

export interface WebScanTimings {
  navigationMs: number;
  waitMs: number;
  extractionMs: number;
  imageMs: number;
  coreMs: number;
  renderSaveMs: number;
  reloadCount: number;
  totalMs: number;
}

export interface LayerAttempt {
  readonly label: string;
  readonly triggerSelector: string;
  readonly status: 'succeeded' | 'failed' | 'skipped';
  readonly error?: string;
  readonly recovery?: 'restored' | 'reloaded' | 'failed';
}

/** The report can also describe Web capture failures outside the core analysis. */
export interface ScanView extends PageScanResult {
  readonly httpStatus?: number;
  readonly redirectedFrom?: string;
  readonly authRedirectWarning?: string;
  readonly phase?: 'setup' | 'navigation' | 'readiness' | 'extraction' | 'analysis' | 'layers' | 'complete';
  readonly timings?: WebScanTimings;
  readonly layerAttempts?: readonly LayerAttempt[];
  readonly imageErrors?: readonly string[];
  /** Present only when 0.8.3+ extended checks or L3 advisories are enabled. */
  readonly provenance?: ViewProvenance;
  /** Present only when extended checks produce per-target witness verdicts (for diffScanFindings). */
  readonly probeVerdicts?: readonly ProbeVerdict[];
}

/** Scan view returned when `extendedChecks: true` enables 0.8.3 additive L0 rules (46 rules). */
export interface ExtendedScanView extends Omit<ScanView, 'analysis'> {
  readonly analysis: ExtendedRailGridAnalysis;
}
