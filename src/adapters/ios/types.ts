import { round2 } from '../../core/geometry.js';
import type { PixelImage } from '../../core/png-codec.js';
import type { VisualAtom } from '../../core/types/atom.js';
import type { ReportLang } from '../../core/types/base.js';
import type { BoxRect, LayoutMargins, SnapshotSafeArea } from '../../core/types/bounds.js';
import type { PageDomMeta } from '../../core/types/signals.js';
import type { TypographySample } from '../../core/types/typography.js';
import type { LayerMeta } from '../../core/types/scope.js';
import type { NativeCaptureMeasurements } from '../native-bounds-evidence.js';
import type { ParsedNativeTypography } from '../native-typography.js';
import {
  DEFAULT_MAX_NATIVE_TREE_BYTES,
  DEFAULT_MAX_NATIVE_TREE_DEPTH,
  DEFAULT_MAX_NATIVE_TREE_NODES,
  validateOptionalPositive,
} from '../native-xml-scanner.js';

export const MAX_IOS_TREE_BYTES = DEFAULT_MAX_NATIVE_TREE_BYTES;
export const MAX_TREE_DEPTH = DEFAULT_MAX_NATIVE_TREE_DEPTH;
export const MAX_TREE_NODES = DEFAULT_MAX_NATIVE_TREE_NODES;

export interface IosParseOptions {
  /** Logical screen width in pt (inferred from root/Application node if omitted). */
  readonly screenWidthPt?: number;
  /** Logical screen height in pt (inferred from root/Application node if omitted). */
  readonly screenHeightPt?: number;
  /** Cap sampled rows/cells per Table / CollectionView / ScrollView list. Default: 20 */
  readonly maxRowsPerList?: number;
  /** Hard cap on extracted atoms. Default: 1200 */
  readonly maxAtoms?: number;
  /** Optional display scale factor used only when `nativeMeasurements.units === 'physical'`. Default: 3 */
  readonly scaleFactor?: number;
  /** Report language for generated base layer labels (`'zh'` default or `'en'`). */
  readonly lang?: ReportLang;
  /** Optional caller-supplied native window insets or per-element view bounds measurements. */
  readonly nativeMeasurements?: NativeCaptureMeasurements;
  readonly layoutMargins?: LayoutMargins;
}

export interface IosParseResult {
  readonly layoutMargins?: LayoutMargins;
  readonly viewport: { readonly width: number; readonly height: number };
  readonly bundleId?: string;
  readonly atoms: VisualAtom[];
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

export interface IosLayerParseResult extends IosParseResult {
  readonly layer: LayerMeta;
}

export interface IosCaptureOptions {
  /** Simulator UDID, physical device UDID, or 'booted'. Default: 'booted' */
  readonly udid?: string;
  /** Preferred accessibility tree driver: 'auto' | 'wda' | 'idb'. Default: 'auto' */
  readonly driver?: 'auto' | 'wda' | 'idb';
  /** WebDriverAgent base URL when using WDA driver. Default: 'http://127.0.0.1:8100' */
  readonly wdaUrl?: string;
  /** Command / HTTP timeout in ms (1000..120000). Default: 15000 */
  readonly timeoutMs?: number;
  /** Custom parse options. */
  readonly parseOptions?: Omit<IosParseOptions, 'screenWidthPt' | 'screenHeightPt'>;
  /** Optional caller-supplied native window insets or per-element view bounds measurements. */
  readonly nativeMeasurements?: NativeCaptureMeasurements;
  readonly layoutMargins?: LayoutMargins;
  /** Optional dependency injection hooks for testing screenshot/tree drivers without real hardware. */
  readonly _hooks?: {
    readonly fetchWdaTree?: (wdaUrl: string, timeoutMs: number) => Promise<string>;
    readonly fetchWdaScreenshot?: (wdaUrl: string, timeoutMs: number) => Promise<Buffer>;
    readonly fetchIdbTree?: (udid: string, timeoutMs: number) => Promise<string>;
    readonly captureIdbScreenshot?: (udid: string, timeoutMs: number) => Promise<Buffer>;
    readonly captureSimctlScreenshot?: (udid: string, timeoutMs: number) => Promise<Buffer>;
    readonly isSimulatorUdid?: (udid: string, timeoutMs: number) => Promise<boolean>;
  };
}

export interface NormalizedIosNode {
  readonly type: string;
  readonly name: string;
  readonly label: string;
  readonly value: string;
  readonly bundleId?: string;
  readonly visible: boolean;
  readonly enabled: boolean;
  readonly selected?: boolean;
  readonly focused?: boolean;
  readonly isOpaque?: boolean;
  readonly backgroundAlpha?: number;
  readonly nodeAlpha?: number;
  readonly typography?: ParsedNativeTypography;
  readonly visualFrame?: BoxRect;
  readonly frame: {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
  } | null;
  readonly children: NormalizedIosNode[];
  /** Number of descendant subtrees pruned under this node during JSON depth/node normalization. */
  readonly prunedDescendants?: number;
}

export { validateOptionalPositive };

export function toBoxRect(f: { x: number; y: number; width: number; height: number }): BoxRect {
  const left = round2(f.x);
  const top = round2(f.y);
  const width = round2(f.width);
  const height = round2(f.height);
  return {
    left,
    top,
    right: round2(left + width),
    bottom: round2(top + height),
    width,
    height,
    midX: round2(left + width / 2),
    midY: round2(top + height / 2),
  };
}

export function screenshotScale(
  image: PixelImage,
  viewportWidth: number,
  explicitScale?: number,
): number {
  const scale = explicitScale ?? round2(image.width / viewportWidth);
  if (!Number.isFinite(scale) || scale <= 0 || scale > 10) {
    throw new RangeError(
      `Invalid screenshot scaleFactor ${scale} for ${image.width}px / ${viewportWidth}pt (expected (0, 10])`,
    );
  }
  return scale;
}
