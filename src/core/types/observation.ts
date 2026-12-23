import type { VisualAtom } from './atom.js';
import type { CoordUnit, DeviceInfo, PlatformKind, ViewportPreset } from './base.js';
import type { BoxRect, LayoutMargins, SnapshotSafeArea } from './bounds.js';
import type { Witness } from './paint.js';
import type { LayerMeta, ObservationScope } from './scope.js';
import type { PageDomMeta } from './signals.js';

/** Tier-neutral adapter extraction budget metadata (safe for all diagnostic tiers). */
export interface ExtractionBudget {
  /** Adapter dropped rows or atoms before core analysis. Sample counts alone do not imply loss. */
  readonly samplingTruncated?: boolean;
  /** Adapter-reported stop condition. Absence means the adapter did not report it. */
  readonly stopReason?: string;
  /** Reaching a sampling cap alone does not establish how many atoms were omitted. */
  readonly budgetReached?: boolean;
}

/** Tier-neutral bounded query counter shared by extraction and analysis stages. */
export interface CandidateCounts {
  readonly limit: number;
  readonly truncatedQueries: number;
  readonly examined: number;
}

/** Tier-neutral truncation diagnostics without referencing L0 rule enums. */
export interface ObservationTruncationDiagnostics {
  readonly atoms?: {
    readonly limit: number;
    readonly total: number;
    readonly retained: number;
  };
  /** Totals over reported stages. The aggregate limit is the largest cap that truncated. */
  readonly candidates?: CandidateCounts & {
    /** Bounded member scans, including visits before an early match. */
    readonly railMembers?: CandidateCounts;
    /** Candidate comparisons and capacity evictions, excluding geometric expiry. */
    readonly activeWindow?: CandidateCounts;
    readonly spacing?: CandidateCounts;
    /** Label searches stopped by either form budget. Examined counts field candidates only. */
    readonly form?: CandidateCounts;
    /** Index visits including pruned nodes. Its truncated queries are a subset of form.truncatedQueries. */
    readonly formNodes?: CandidateCounts;
    readonly gridSkipped?: number;
  };
  readonly findings?: {
    readonly limit: number;
    readonly attempted: number;
    /** Known discarded findings by rule ID, excluding unexamined candidates. */
    readonly droppedByRule?: Partial<Record<string, number>>;
    readonly retained: number;
  };
}

/** Tier-neutral extraction & analysis stats contract (safe for L0/L1/L2/L3). */
export interface ObservationStats extends ExtractionBudget {
  /** Run-local IDs checked by the adapter for foreground occlusion. */
  readonly probedOpticalAtomIds?: readonly string[];
  readonly domNodesVisited?: number;
  readonly prunedSubtrees?: number;
  readonly tableRowsSampled?: number;
  readonly virtualItemsSampled?: number;
  readonly atomsExtracted: number;
  readonly xRailCount: number;
  readonly yRailCount: number;
  readonly extractTimeMs?: number;
  readonly analysisTimeMs: number;
  /** Number of fullscreen tiled/rotated watermark overlays temporarily isolated during optical screenshot capture. */
  readonly watermarksIsolated?: number;
  readonly truncation?: ObservationTruncationDiagnostics;
  readonly gridCandidates?: number;
  readonly gridItemsChecked?: number;
}

/**
 * Platform-agnostic raw snapshot produced by any Web / iOS / Android / macOS capture adapter.
 */
export interface CaptureSnapshot {
  readonly layoutMargins?: LayoutMargins;
  readonly platform: PlatformKind;
  readonly unit: CoordUnit;
  readonly scaleFactor: number;
  /** Physical display bounds before rounding the logical viewport for reporting. */
  readonly screenSizePx?: { readonly width: number; readonly height: number };
  readonly target: string;
  readonly title: string;
  readonly viewport: ViewportPreset;
  readonly atoms: readonly VisualAtom[];
  readonly layer?: LayerMeta;
  readonly pageMeta?: PageDomMeta;
  /** Measured or adapter-supplied safe-area insets in logical units with explicit provenance. */
  readonly safeArea?: SnapshotSafeArea;
  /**
   * Same-layer viewport logical rectangles of foreground overlays/sheets/popovers that occlude
   * this layer's screenshot pixels. Controls intersecting these rectangles skip untrustworthy
   * optical judgments while preserving geometry and collision checks.
   */
  readonly opticalOcclusions?: readonly BoxRect[];
  readonly rawScreenshotPng?: Buffer;
  readonly stats?: Partial<ObservationStats>;
  readonly deviceInfo?: DeviceInfo;
}

/** Private Step B tri-state observation wrapper (not re-exported from root SDK until Step C). */
export type ReadState<T> =
  | Readonly<{ state: 'measured'; data: T; truncated: boolean }>
  | Readonly<{ state: 'not-run'; reason: string }>
  | Readonly<{ state: 'unknown' }>;

/** Private Step B observation key (not re-exported from root SDK until Step C). */
export interface ObservationKey {
  readonly ordinal: number;
  readonly requested: string;
  readonly effective: string;
  readonly platform: PlatformKind;
  readonly profile: string;
  readonly width: number;
  readonly height: number;
  readonly scheme: 'light' | 'dark' | 'no-preference';
  readonly motion: 'reduce' | 'no-preference';
  readonly step: number;
  readonly fold: number;
  readonly scrollX: number;
  readonly scrollY: number;
  readonly layerPath: readonly string[];
}

/** Private Step B per-atom structural fact (not re-exported from root SDK until Step C). */
export interface AtomFact {
  readonly scope: string;
  readonly id: string;
  readonly identity?: string;
  readonly role: 'subject' | 'mask-only' | 'subject-and-mask';
  readonly headingLevel?: number;
  readonly multiline?: boolean;
  readonly unclippedTarget?: BoxRect;
}

/** Private Step B unscorable page classification (not re-exported from root SDK until Step C). */
export type UnscorableReason =
  | 'blocked-bot-defense'
  | 'auth-wall'
  | 'consent-wall'
  | 'cross-origin-iframe'
  | 'canvas-only'
  | 'webgl-scene'
  | 'blank-paint'
  | 'unhydrated-spa-shell'
  | 'empty-document'
  | 'zero-visible-atoms';

/** Private Step B read-only observation context shared across tracks (not re-exported from root SDK until Step C). */
export interface ExtractedPageContext<StyleFacts = unknown, WorkspaceFacts = unknown> {
  readonly key: ObservationKey;
  readonly generation: number;
  readonly frameId: string;
  readonly unit: CoordUnit;
  readonly scaleFactor: number;
  readonly scopes: readonly ObservationScope[];
  readonly layer?: LayerMeta;
  readonly atoms: readonly VisualAtom[];
  readonly facts: readonly AtomFact[];
  readonly targets: ReadState<readonly VisualAtom[]>;
  readonly masks: ReadState<readonly BoxRect[]>;
  readonly witnesses: ReadState<readonly Witness[]>;
  readonly styles: ReadState<StyleFacts>;
  readonly workspace: ReadState<WorkspaceFacts>;
  readonly pageMeta?: PageDomMeta;
  readonly safeArea?: SnapshotSafeArea;
  readonly margins?: LayoutMargins;
  readonly stats: Readonly<Partial<ObservationStats>>;
}
