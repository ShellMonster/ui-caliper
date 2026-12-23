import type { VisualAtom } from './atom.js';
import type { CoordUnit, DeviceInfo, PlatformKind, ViewportPreset } from './base.js';
import type { BoxRect, LayoutMargins, SnapshotSafeArea } from './bounds.js';
import type { PerfStats } from './l0/metrics.js';
import type { Witness } from './paint.js';
import type { LayerMeta, ObservationScope } from './scope.js';
import type { PageDomMeta } from './signals.js';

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
  readonly stats?: Partial<PerfStats>;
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
  readonly stats: Readonly<Partial<PerfStats>>;
}
