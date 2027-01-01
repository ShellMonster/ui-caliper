import type { CrossViewObservation } from '../advisories/types.js';
import type { PixelFallbackProjection } from '../coverage/render-evidence.js';
import type { RailGridAnalysis } from './analysis.js';
import type { CoordUnit, DeviceInfo, PlatformKind, ViewportPreset } from './base.js';
import type { SurfaceOption } from './config.js';
import type { ProbeVerdict } from './l0/extensions.js';
import type { FindingCropArtifact } from './l0/finding.js';
import type { AdvisoryProfile } from './l3/advisory.js';
import type { ObservationKey, ReadState, UnscorableReason } from './observation.js';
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
  /** One-way SHA-256 hex digest of normalized full requested/effective URLs (including query) for comparability without leaking tokens. */
  readonly urlFingerprint?: string;
  /** One-way SHA-256 hex digest of session/auth partition (storageState/localStorageInit/cookies; zero raw token values). */
  readonly sessionFingerprint?: string;
  readonly effectiveConfig?: Readonly<{
    readonly extendedChecks: boolean;
    readonly coverageMode?: 'standard' | 'enhanced';
    readonly folds?: number;
    readonly colorScheme?: 'light' | 'dark' | 'both';
    readonly consentMode?: 'isolate' | 'dismiss';
    readonly allowServiceWorkers?: boolean;
    readonly mobileEmulation?: boolean;
    readonly opticalV2?: boolean;
    readonly focusProbe?: boolean;
    readonly responsiveSweep?: boolean;
    readonly themeSwitchProbe?: boolean;
    readonly rootCause?: boolean;
    readonly advisories: AdvisoryProfile;
    readonly surface?: SurfaceOption;
    readonly checkPillOptical: boolean;
    readonly guidelines: string;
    readonly gridStepPx?: number;
    readonly l0Thresholds?: Readonly<Record<string, unknown>>;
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
  /** Per-target witness verdicts produced by extended checks and column-control-height rules (for diffScanFindings). */
  readonly probeVerdicts?: readonly ProbeVerdict[];
  /** Cross-view consistency observations (action bars and/or 11D typography) collected for offline `caliper consistency`. */
  readonly consistencyObservations?: readonly CrossViewObservation[];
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
  /** Bounded, secret-redacted runtime diagnostic hint emitted when 0 atoms are extracted alongside page/SW errors. */
  readonly extractionDiagnosticHint?: string;
  readonly phase?: 'setup' | 'navigation' | 'readiness' | 'extraction' | 'analysis' | 'layers' | 'complete';
  readonly timings?: WebScanTimings;
  readonly layerAttempts?: readonly LayerAttempt[];
  readonly imageErrors?: readonly string[];
  /** Structured v2 configuration, slot, and session-partition provenance for comparability & diffing. */
  readonly provenance?: ViewProvenance;
  /** Present only in enhanced coverage mode when a view is classified as unscorable. */
  readonly unscorableReason?: UnscorableReason;
  readonly foldIndex?: number;
  readonly totalFolds?: number;
  readonly scrollY?: number;
  readonly colorScheme?: 'light' | 'dark';
  readonly pixelFallback?: ReadState<PixelFallbackProjection>;
}
