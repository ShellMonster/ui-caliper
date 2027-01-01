import type { ReportLang } from '../../core/types/base.js';
import type { SnapshotSafeArea } from '../../core/types/bounds.js';
import type { VisualAtom } from '../../core/types/atom.js';
import type { CaptureSnapshot } from '../../core/types/analysis.js';
import type { LayerMeta } from '../../core/types/scope.js';
import type { PageDomMeta } from '../../core/types/signals.js';
import type { TypographySample } from '../../core/types/typography.js';
import type { NativeCaptureMeasurements } from '../native-bounds-evidence.js';
import {
  DEFAULT_MAX_NATIVE_TREE_BYTES,
  DEFAULT_MAX_NATIVE_TREE_DEPTH,
  DEFAULT_MAX_NATIVE_TREE_NODES,
  validateOptionalPositive,
  type BoundedXmlNode,
} from '../native-xml-scanner.js';

export const MAX_ANDROID_TREE_BYTES = DEFAULT_MAX_NATIVE_TREE_BYTES;
export const MAX_TREE_DEPTH = DEFAULT_MAX_NATIVE_TREE_DEPTH;
export const MAX_TREE_NODES = DEFAULT_MAX_NATIVE_TREE_NODES;

export interface AndroidParseOptions {
  /** Display density multiplier (e.g. 2.625 for 420dpi, 3 for xxhdpi). Default: 3 */
  readonly density?: number;
  /** Physical screen width in pixels (inferred from root node or screenshot if omitted). */
  readonly screenWidthPx?: number;
  /** Physical screen height in pixels (inferred from root node or screenshot if omitted). */
  readonly screenHeightPx?: number;
  /** Cap sampled rows per RecyclerView / ListView. Default: 20 */
  readonly maxRowsPerList?: number;
  /** Hard cap on extracted atoms. Default: 1200 */
  readonly maxAtoms?: number;
  /** Report language for generated base layer labels (`'zh'` default or `'en'`). */
  readonly lang?: ReportLang;
  /** Optional caller-supplied native window insets or per-element view bounds measurements. */
  readonly nativeMeasurements?: NativeCaptureMeasurements;
}

export interface AndroidParseResult {
  readonly viewport: { readonly width: number; readonly height: number };
  readonly screenSizePx: NonNullable<CaptureSnapshot['screenSizePx']>;
  readonly density: number;
  readonly packageName?: string;
  readonly atoms: VisualAtom[];
  /** Sidecar nameless clickable icon targets for L1 `icon-control-accessible-name` only (never enters VisualAtom[] / L0). */
  readonly unlabeledIconTargets?: readonly VisualAtom[];
  readonly unlabeledIconTargetsTruncated?: number;
  readonly typographySamples?: readonly TypographySample[];
  readonly typographyTruncated?: boolean;
  readonly pageMeta?: PageDomMeta;
  readonly safeArea?: SnapshotSafeArea;
  readonly stats: {
    readonly domNodesVisited: number;
    readonly prunedSubtrees: number;
    readonly virtualItemsSampled: number;
    readonly samplingTruncated?: boolean;
    readonly extractTimeMs: number;
  };
}

export interface AndroidLayerParseResult extends AndroidParseResult {
  readonly layer: LayerMeta;
}

export interface AndroidCaptureOptions {
  /** Target ADB device serial (optional when only one device/emulator is connected). */
  readonly serial?: string;
  /** Override screen density instead of querying `adb shell wm density`. */
  readonly density?: number;
  /** Command timeout in ms (1000..120000). Default: 15000 */
  readonly timeoutMs?: number;
  /** Custom parse options. */
  readonly parseOptions?: Omit<AndroidParseOptions, 'density' | 'screenWidthPx' | 'screenHeightPx'>;
  /** Optional caller-supplied native window insets or per-element view bounds measurements. */
  readonly nativeMeasurements?: NativeCaptureMeasurements;
}

export type AndroidXmlNode = BoundedXmlNode;
export type AndroidHeaderContext = 'none' | 'explicit' | 'inferred';

export { validateOptionalPositive };
